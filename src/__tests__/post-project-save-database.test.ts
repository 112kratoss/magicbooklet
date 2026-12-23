import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const connectionString = process.env.SUPABASE_TEST_DB_URL;

/**
 * `save_post_project` against another transaction still under way, which one connection cannot show:
 * its other rules are `supabase/tests/database/post_projects.test.sql`.
 */
describe.skipIf(!connectionString)('a project saved while something else changes it, with actual PostgreSQL', () => {
  let db: Client;
  let owner: string;
  let post: string;
  let creations: string[];
  const connect = async () => {
    const client = new Client({ connectionString, statement_timeout: 10000 });
    await client.connect();
    return client;
  };
  const added = (index: number) => ({
    projectRole: 'shot', mediaKey: `shot-${index}`, shotTitle: `Shot ${index}`, generationId: creations[index], mediaKind: 'image',
    storagePath: `private-posts/${post}/shot-${index}/${index}.png`,
  });
  const save = (client: Client, items: unknown[], base: Record<string, unknown> | null = null) => client.query(
    'select media_ids from public.save_post_project($1, $2, $3::jsonb, $4::jsonb)',
    [post, owner, JSON.stringify(items), base && JSON.stringify(base)],
  );
  const read = async () => (await db.query(
    'select id, shot_title as title, generation_id as creation from public.post_media where post_id = $1 order by sort_order', [post],
  )).rows as Array<{ id: string; title: string; creation: string }>;
  /** The project as an editor of its shots and one of its words both read it. */
  const checked = (stood: Array<{ id: string; title: string }>) => ({
    items: stood.map(({ id, title }) => ({ id, title })), visibility: 'private', title: 'Part 1', description: null, body: null,
  });
  const remove = (client: Client, creation: string) => client.query('update public.generations set moderation_removed_at = now() where id = $1', [creation]);

  /** Runs `second` while `first` has written and not yet committed, and says whether it had to wait for that. */
  async function during(first: (client: Client) => Promise<unknown>, second: (client: Client) => Promise<unknown>) {
    const [one, two] = [await connect(), await connect()];
    let pending: Promise<PromiseSettledResult<unknown>> | undefined;
    try {
      await one.query('begin');
      await first(one);
      const pid = (await two.query('select pg_backend_pid() pid')).rows[0].pid;
      let settled = false;
      pending = second(two).then((value) => ({ status: 'fulfilled' as const, value }), (reason) => ({ status: 'rejected' as const, reason }));
      void pending.then(() => { settled = true; });
      let waited = false;
      const deadline = Date.now() + 5000;
      while (!settled && !waited && Date.now() < deadline) {
        waited = (await db.query("select pid from pg_stat_activity where pid = $1 and wait_event_type = 'Lock'", [pid])).rows.length > 0;
        if (!waited) await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await one.query('commit');
      return { waited, outcome: await pending };
    } finally {
      await one.query('rollback');
      await pending;
      await Promise.all([one.end(), two.end()]);
    }
  }

  beforeAll(async () => {
    expect(['localhost', '127.0.0.1']).toContain(new URL(connectionString!).hostname);
    db = await connect();
  });
  afterAll(async () => { await db?.end(); });
  beforeEach(async () => {
    [owner, post] = [randomUUID(), randomUUID()];
    creations = [randomUUID(), randomUUID(), randomUUID()];
    await db.query("insert into auth.users(id, email, aud, role, created_at) values($1, $2, 'authenticated', 'authenticated', now())", [owner, `${owner}@example.invalid`]);
    for (const id of creations) {
      await db.query(
        "insert into public.generations(id, user_id, prediction_id, status, cost, category, model, output_url) values($1, $2, $3, 'succeeded', 1, 'image', 'test', $4)",
        [id, owner, `project-save-${id}`, `generated_images/${owner}/${id}.png`],
      );
    }
    await db.query(
      `insert into public.posts(id, user_id, visibility, category, source_kind, post_format, title, showcase_asset_path)
       values($1, $2, 'private', 'image', 'magicbooklet', 'media', 'Part 1', $3)`,
      [post, owner, `private-posts/${post}/shot-0/0.png`],
    );
    await save(db, [added(0), added(1)]);
  });
  afterEach(async () => {
    await db.query('delete from public.posts where id = $1', [post]);
    await db.query('delete from public.generations where id = any($1::uuid[])', [creations]);
    await db.query('delete from auth.users where id = $1', [owner]);
    await db.query("delete from public.post_media_object_cleanup where storage_path like 'private-posts/' || $1 || '/%'", [post]);
    expect((await db.query('select id from public.posts where user_id = $1', [owner])).rows).toEqual([]);
  });

  // Both editors read the same project. The second save's check of what it was made from has to see
  // what the first one writes: asked before the post was locked, it would have written over it.
  it('refuses the second of two saves made from one read', async () => {
    const stood = await read();
    const base = checked(stood);
    const renamed = (title: string) => stood.map(({ id }) => ({ id, projectRole: 'shot', shotTitle: title }));
    const { waited, outcome } = await during((client) => save(client, renamed('First'), base), (client) => save(client, renamed('Second'), base));
    expect(outcome).toMatchObject({ status: 'rejected', reason: { code: 'P0001', message: 'PROJECT_CHANGED' } });
    expect(waited).toBe(true);
    expect((await read()).map(({ title }) => title)).toEqual(['First', 'First']);
  });

  // Each was checked with the words the other had not written yet: neither may show the two together.
  it('refuses a save of the shots while its words are being changed', async () => {
    const stood = await read();
    const renamed = stood.map(({ id }) => ({ id, projectRole: 'shot', shotTitle: 'Second' }));
    const { waited, outcome } = await during(
      (client) => client.query("update public.posts set body = 'Written in private.' where id = $1", [post]),
      (client) => save(client, renamed, checked(stood)),
    );
    expect(outcome).toMatchObject({ status: 'rejected', reason: { code: 'P0001', message: 'PROJECT_CHANGED' } });
    expect(waited).toBe(true);
    expect((await read()).map(({ title }) => title)).toEqual(['Shot 0', 'Shot 1']);
  });

  // A take-down looks for the posts that show a creation once it has marked it: a save that did not
  // wait would add the shot behind that look.
  it('refuses a creation whose removal is under way', async () => {
    const stood = await read();
    const kept = stood.map(({ id, title }) => ({ id, projectRole: 'shot', shotTitle: title }));
    const { waited, outcome } = await during((client) => remove(client, creations[2]!), (client) => save(client, [...kept, added(2)]));
    expect(outcome).toMatchObject({ status: 'rejected', reason: { code: 'P0001', message: 'PROJECT_CREATION_REMOVED' } });
    expect(waited).toBe(true);
    expect((await read()).map(({ creation }) => creation)).toEqual([creations[0], creations[1]]);
  });

  it('holds up a removal until the shot is in the project, where it is found', async () => {
    const kept = (await read()).map(({ id, title }) => ({ id, projectRole: 'shot', shotTitle: title }));
    const { waited, outcome } = await during((client) => save(client, [...kept, added(2)]), (client) => remove(client, creations[2]!));
    expect(outcome).toMatchObject({ status: 'fulfilled' });
    expect(waited).toBe(true);
    expect((await read()).map(({ creation }) => creation)).toContain(creations[2]);
  });
});
