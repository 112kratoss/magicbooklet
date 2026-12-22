import { randomUUID } from 'node:crypto';
import { Client, type QueryResult } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { settleHeldAiUsageLedger, startHeldAiUsageLedger } from '@/lib/ai-usage-ledger';

/**
 * What a held charge promises only where two sessions meet (20261222092416): each case holds a row
 * open in one connection until another is seen waiting for it. pgTAP runs a file in one
 * transaction, so `ai_usage_held_charges.test.sql` cannot ask these. The last case is one the unit
 * tests cannot ask, which have no Postgres to refuse a reply.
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

  it('sees the first message\'s hold in a second one sent at the same moment, and gives it no short hold beside it', async () => {
    const [first, second] = [await connect(), await connect()];
    await first.query('begin');
    const started = await hold(first, 60);
    expect(started).toMatchObject({ status: 'started', cost: 60, remaining_credits: 40 });
    const { answer: secondHold } = await waiting(second, (client) => hold(client, 60));
    await first.query('commit');

    // Sized by the 100 both began with, it would hold 60 of the 40 that are left; by the 40, it
    // would run in full for whatever the first one leaves out.
    expect(await secondHold).toEqual({ value: { status: 'pending_elsewhere', remaining_credits: 40, credit_shortfall: 20 } });
    expect(await balanceOf(userId)).toEqual({ credits: 40, promotional: 0 });

    // Both pay all they used: the second once the first has settled.
    expect(await settle(first, started.event_id, 3)).toMatchObject({ charged_credits: 3, remaining_credits: 97 });
    const again = await hold(second, 60);
    expect(await settle(second, again.event_id, 55)).toMatchObject({ held_credits: 60, charged_credits: 55, remaining_credits: 42 });
  });

  it('gives no short hold beside a render whose start or refund it had to wait for', async () => {
    const render = async (client: Client, cost: number) => answerOf(
      await client.query("select public.start_generation($1, $2, 'model-v', 'p', 'video', 5, null, null, '{}'::jsonb, null) answer", [userId, cost]),
    );
    const refuse = (client: Client, id: unknown) => client.query("select public.settle_generation_start_failed($1, 'refused')", [id]);

    const [creator, messenger] = [await connect(), await connect()];
    await creator.query('begin');
    const started = await render(creator, 99);
    const { answer: beside } = await waiting(messenger, (client) => hold(client, 60));
    await creator.query('commit');
    expect(await beside).toEqual({ value: { status: 'pending_elsewhere', remaining_credits: 1, credit_shortfall: 59 } });

    await creator.query('begin');
    await refuse(creator, started.generation_id);
    const { answer: after } = await waiting(messenger, (client) => hold(client, 60));
    await creator.query('commit');
    expect(await after).toEqual({ value: expect.objectContaining({ status: 'started', cost: 60, remaining_credits: 40 }) });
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

  it('is settled or refunded, never both, when the sweep of old charges meets the settle', async () => {
    const started = await hold(db, 60);
    const [blocker, sweep, settler] = [await connect(), await connect(), await connect()];
    const refund = async (client: Client) => answerOf(
      await client.query("select public.settle_ai_usage_event($1, 'refunded', null, null, 'stale') answer", [started.event_id]),
    );
    // The refund locks the charge and then the account, the settle the account and then the charge.
    // With the refund first in line for the charge, each ends up holding what the other needs.
    await blocker.query('begin');
    await blocker.query('select 1 from public.ai_usage_events where id = $1 for update', [started.event_id]);
    const { answer: refunded } = await waiting(sweep, refund);
    const { answer: settled } = await waiting(settler, (client) => settle(client, started.event_id, 7));
    await blocker.query('commit');

    // Postgres undoes one of the two, whichever finds the deadlock first, and the other goes through.
    const answers = [await refunded, await settled];
    const undone = answers.filter((answer) => 'error' in answer);
    expect(undone).toEqual([{ error: expect.objectContaining({ code: '40P01' }) }]);
    const settleWon = 'error' in answers[0];
    const balance = settleWon ? 93 : 100;
    expect(await balanceOf(userId)).toEqual({ credits: balance, promotional: 0 });

    // The one undone is asked again, as its caller does, and finds the charge ended.
    if (settleWon) {
      expect(await refund(sweep)).toMatchObject({ status: 'transition_conflict', current_status: 'succeeded' });
      expect(await settle(settler, started.event_id, 7)).toMatchObject({ status: 'already_succeeded', charged_credits: 7 });
    } else {
      expect(await settle(settler, started.event_id, 7)).toMatchObject({ status: 'transition_conflict', refunded: true });
      expect(await refund(sweep)).toMatchObject({ status: 'already_refunded' });
    }
    expect(await balanceOf(userId)).toEqual({ credits: balance, promotional: 0 });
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

  it('makes a guest\'s short hold up from the account they are linked to while the settle waits', async () => {
    await db.query('update public.profiles set credits = 5, promotional_credits = 0 where id = $1', [guestId]);
    const started = await hold(db, 50, { user: guestId });
    expect(started).toMatchObject({ cost: 5, remaining_credits: 0 });
    const [linker, settler] = [await connect(), await connect()];
    await linker.query('begin');
    expect(answerOf(await linker.query("select public.merge_guest_account($1, $2, 'web') answer", [guestId, userId]))).toMatchObject({ status: 'merged' });
    const { answer: settled } = await waiting(settler, (client) => settle(client, started.event_id, 30));
    await linker.query('commit');

    expect(await settled).toEqual({ value: expect.objectContaining({ status: 'succeeded', held_credits: 5, charged_credits: 30, returned_credits: 0, remaining_credits: 75 }) });
    expect(await balanceOf(userId)).toEqual({ credits: 75, promotional: 0 });
    expect(await balanceOf(guestId)).toEqual({ credits: 0, promotional: 0 });
  });

  it('charges for a reply that Postgres refuses as it stands', async () => {
    // The API's way in: PostgREST hands the call's arguments over as one JSON text, by name.
    const rpc = async (fn: string, args: Record<string, unknown>) => {
      const { rows: [{ columns, named }] } = await db.query(
        `select string_agg(format('%I %s', name, type::regtype), ', ') columns, string_agg(format('%1$I := body.%1$I', name), ', ') named
         from pg_proc, unnest(proargnames, proargtypes::oid[]) as parameter(name, type)
         where pronamespace = 'public'::regnamespace and proname = $1`, [fn],
      );
      try {
        const { rows: [{ answer }] } = await db.query(
          `select public.${fn}(${named}) answer from json_to_record($1::json) as body(${columns})`, [JSON.stringify(args)],
        );
        return { data: answer, error: null };
      } catch (error) {
        return { data: null, error };
      }
    };
    const started = await startHeldAiUsageLedger({ rpc } as never, {
      userId, maxCost: 60, feature: 'layout_assistant', provider: 'kie', model: 'model-a', medium: null, inputPrompt: 'p', idempotencyKey: randomUUID(),
    });
    if (started.idempotentReplay) throw new Error('A new key starts a hold.');
    const reply = { outputText: `a\0${'😀'.repeat(2600)}`, responsePayload: { reply: 'cut \ud83d', 'k\0ey': ['\0'] } };

    expect(await rpc('settle_held_ai_usage_event', {
      p_event_id: started.eventId, p_actual_cost: 7, p_output_text: reply.outputText, p_response_payload: reply.responsePayload,
    })).toMatchObject({ data: null, error: { code: expect.stringMatching(/^22P0[25]$/) } });
    await expect(settleHeldAiUsageLedger({ rpc } as never, started, { actualCost: 7, ...reply })).resolves.toMatchObject({
      status: 'succeeded', chargedCredits: 7, remainingCredits: 93,
    });
    expect((await db.query('select output_text, response_payload from public.ai_usage_events where id = $1', [started.eventId])).rows).toEqual([
      { output_text: `a${'😀'.repeat(2499)}`, response_payload: { reply: 'cut ', key: [''] } },
    ]);
  });
});
