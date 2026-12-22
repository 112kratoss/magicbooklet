import { randomUUID } from 'node:crypto';
import { Client, type QueryResult } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * What a held charge promises only where two sessions meet (20261222092416): each case holds a row
 * open in one connection until another is seen waiting for it. pgTAP runs a file in one
 * transaction, so `ai_usage_held_charges.test.sql` cannot ask these.
 */
const connectionString = process.env.SUPABASE_TEST_DB_URL;

describe.skipIf(!connectionString)('held AI charges with actual row locks', () => {
  let db: Client;
  let sessions: Client[] = [];
  let userId: string;
  let guestId: string;

  const open = async () => {
    const client = new Client({ connectionString, statement_timeout: 10_000 });
    await client.connect();
    return client;
  };
  const connect = async () => {
    const client = await open();
    sessions.push(client);
    return client;
  };
  const answerOf = (result: QueryResult) => result.rows[0].answer as Record<string, unknown>;
  const hold = async (client: Client, maxCost: number, { key = null, user = userId }: { key?: string | null; user?: string } = {}) => answerOf(
    await client.query(
      "select public.start_held_ai_usage_event($1, $2, 'layout_assistant', 'kie', 'model-a', 'text', 'p', $3) answer",
      [user, maxCost, key],
    ),
  );
  const settle = async (client: Client, eventId: unknown, actualCost: number) => answerOf(
    await client.query("select public.settle_held_ai_usage_event($1, $2, 'done', '{}'::jsonb) answer", [eventId, actualCost]),
  );
  const balanceOf = async (id: string) => (await db.query(
    'select credits, promotional_credits promotional from public.profiles where id = $1', [id],
  )).rows[0];
  /**
   * Runs a call that has to wait for a row another session holds, and returns once it is waiting.
   * Its answer comes inside an object: returned bare, it would be waited for here.
   */
  const waiting = async <T>(client: Client, call: (client: Client) => Promise<T>) => {
    const { pid } = (await client.query('select pg_backend_pid() pid')).rows[0];
    const answer = call(client).then((value) => ({ value }), (error: Error) => ({ error }));
    await expect.poll(async () => (await db.query(
      "select count(*)::int waits from pg_stat_activity where pid = $1 and wait_event_type = 'Lock'", [pid],
    )).rows[0].waits, { timeout: 5_000, interval: 20 }).toBe(1);
    return { answer };
  };

  beforeAll(async () => {
    expect(['localhost', '127.0.0.1']).toContain(new URL(connectionString!).hostname);
    db = await open();
  });
  afterAll(async () => { await db?.end(); });
  beforeEach(async () => {
    [userId, guestId] = [randomUUID(), randomUUID()];
    await db.query(
      "insert into auth.users (id, email, aud, role, is_anonymous, created_at) values ($1, $2, 'authenticated', 'authenticated', false, now()), ($3, null, 'authenticated', 'authenticated', true, now())",
      [userId, `${userId}@example.invalid`, guestId],
    );
    await db.query('update public.profiles set credits = 100, promotional_credits = 0 where id = $1', [userId]);
    await db.query('update public.profiles set credits = 0, promotional_credits = 0 where id = $1', [guestId]);
  });
  afterEach(async () => {
    // Closing a session lets go of what a failed case left locked.
    await Promise.all(sessions.map((session) => session.end()));
    sessions = [];
    await db.query('delete from auth.users where id = any($1::uuid[])', [[userId, guestId]]);
  });

  it('sizes a second message by what the first one left, not by the balance both began with', async () => {
    const [first, second] = [await connect(), await connect()];
    await first.query('begin');
    expect(await hold(first, 60)).toMatchObject({ status: 'started', cost: 60, remaining_credits: 40 });
    const { answer: secondHold } = await waiting(second, (client) => hold(client, 60));
    await first.query('commit');

    expect(await secondHold).toEqual({ value: expect.objectContaining({ status: 'started', cost: 40, remaining_credits: 0 }) });
    expect(await balanceOf(userId)).toEqual({ credits: 0, promotional: 0 });
  });

  it('settles beside a repeat of the same key without a deadlock', async () => {
    const key = 'a'.repeat(64);
    const started = await hold(db, 60, { key });
    const [blocker, repeat, settler] = [await connect(), await connect(), await connect()];
    await blocker.query('begin');
    await blocker.query('select 1 from public.profiles where id = $1 for update', [userId]);
    // The repeat is first in line for the account and asks for the event next. A settle that held
    // the event while it waited for the account would leave each waiting for the other.
    const { answer: repeated } = await waiting(repeat, (client) => hold(client, 60, { key }));
    const { answer: settled } = await waiting(settler, (client) => settle(client, started.event_id, 7));
    await blocker.query('commit');

    expect(await repeated).toEqual({ value: expect.objectContaining({ status: 'in_progress' }) });
    expect(await settled).toEqual({ value: expect.objectContaining({ status: 'succeeded', charged_credits: 7, returned_credits: 53, remaining_credits: 93 }) });
  });

  it('charges once when two settles of one message meet', async () => {
    const started = await hold(db, 60);
    const [first, second] = [await connect(), await connect()];
    await first.query('begin');
    expect(await settle(first, started.event_id, 7)).toMatchObject({ status: 'succeeded', returned_credits: 53 });
    const { answer: again } = await waiting(second, (client) => settle(client, started.event_id, 20));
    await first.query('commit');

    expect(await again).toEqual({ value: expect.objectContaining({ status: 'already_succeeded', charged_credits: 7, returned_credits: 53, remaining_credits: 93 }) });
    expect(await balanceOf(userId)).toEqual({ credits: 93, promotional: 0 });
  });

  it('answers the account\'s balance when the guest is linked while the settle waits', async () => {
    await db.query('update public.profiles set credits = 80, promotional_credits = 30 where id = $1', [guestId]);
    const started = await hold(db, 50, { user: guestId });
    const [linker, settler] = [await connect(), await connect()];
    await linker.query('begin');
    expect(answerOf(await linker.query("select public.merge_guest_account($1, $2, 'mobile') answer", [guestId, userId]))).toMatchObject({ status: 'merged' });
    const { answer: settled } = await waiting(settler, (client) => settle(client, started.event_id, 10));
    await linker.query('commit');

    // The account's 100, the guest's 30 left over, and 40 of the hold, 20 of them promotional.
    expect(await settled).toEqual({ value: expect.objectContaining({ status: 'succeeded', charged_credits: 10, returned_credits: 40, remaining_credits: 170 }) });
    expect(await balanceOf(userId)).toEqual({ credits: 170, promotional: 20 });
    expect(await balanceOf(guestId)).toEqual({ credits: 0, promotional: 0 });
  });
});
