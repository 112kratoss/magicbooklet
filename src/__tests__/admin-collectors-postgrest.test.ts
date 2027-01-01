// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Client } from 'pg';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { collectAdminOverview } from '@/lib/admin-overview-service';
import { collectAdminRevenueReport } from '@/lib/admin-revenue-service';
import { collectAdminSystemSnapshot } from '@/lib/admin-system-service';
import { collectAdminActivity } from '@/lib/admin-activity-service';
import { countOpenContactMessages, listAdminContactMessages } from '@/lib/admin-contact-service';
import { listAdminFailureGroups, listAdminGenerations, listAdminModelCounts } from '@/lib/admin-generations-service';
import { collectAdminInsights } from '@/lib/admin-insights-service';
import { openAdminMedia } from '@/lib/admin-media-service';
import { listAdminOwnAccounts, setAdminOwnAccount } from '@/lib/admin-own-account-service';
import { listAdminPosts } from '@/lib/admin-posts-service';
import { searchAdminConsole } from '@/lib/admin-search-service';
import { getAdminUserDetail, searchAdminUsers } from '@/lib/admin-users-service';
import { collectBackendHealth } from '@/lib/backend-health';

const configPath = process.env.AUDIT_STORAGE_CONFIG;
const connectionString = process.env.SUPABASE_TEST_DB_URL;

/**
 * The local stack's gateway (Kong) now and then answers a PostgREST request with its own 502, "An
 * invalid response was received from the upstream server". Six runs of this job failed that way on
 * 2026-11-16 and 17, every time on the credit history: the one RPC, and so the one POST, among a
 * user detail's parallel GET reads. That fits a connection PostgREST had closed being handed to a
 * request, which the gateway sends again by itself only for a GET; the cause is not confirmed. So a
 * GET or an RPC (the RPCs these collectors call are all STABLE) that gets a 502 is sent once more:
 * a second 502 still fails the test, and a table write or an Auth request is never repeated.
 */
const throughGateway: typeof fetch = async (input, init) => {
  const response = await fetch(input, init);
  const { pathname } = new URL(String(input));
  const method = (init?.method ?? 'GET').toUpperCase();
  const read = method === 'GET' || method === 'HEAD' || pathname.startsWith('/rest/v1/rpc/');
  if (response.status !== 502 || !pathname.startsWith('/rest/v1/') || !read) return response;
  await response.body?.cancel();
  return fetch(input, init);
};

describe.skipIf(!configPath || !connectionString)('admin collectors through real PostgREST and SQL', () => {
  let db: Client;
  let admin: SupabaseClient;
  let anon: SupabaseClient;
  let owner: string;
  let transactionIds: string[];
  let jobIds: string[];
  let catalogIds: string[];
  let otherUsers: string[];
  let postIds: string[];
  let generationIds: string[];
  let contactIds: string[];
  let walletOwnerIds: string[];
  let usageIds: string[];
  let dependencyIds: string[];
  const now = new Date();
  const snapshot = () => collectAdminOverview(admin, { now });

  const insert = async (options: { mobile?: boolean; sandbox?: boolean; status?: string; old?: boolean } = {}) => {
    const id = randomUUID();
    transactionIds.push(id);
    const createdAt = new Date(now.getTime() - (options.old ? 31 : 1) * 86400_000);
    await db.query('insert into public.transactions(id,user_id,razorpay_order_id,amount,credits,status,mobile_product_id,is_test,created_at) values($1,$2,$3,100,10,$4,$5,$6,$7)', [
      id, owner, 'audit-collector-' + id, options.status ?? 'success', options.mobile ? 'audit.credit.pack' : null, options.sandbox ?? false, createdAt,
    ]);
    return id;
  };
  const insertBulkOrders = async (count: number) => {
    const inserted = await db.query("insert into public.transactions(id,user_id,razorpay_order_id,amount,credits,status,is_test,created_at) select gen_random_uuid(),$1,$2||i,100,10,'success',false,$3 from generate_series(1,$4) i returning id", [owner, 'audit-collector-' + randomUUID(), new Date(now.getTime() - 1000), count]);
    transactionIds.push(...inserted.rows.map(row => row.id));
  };
  beforeAll(async () => {
    const config = JSON.parse(readFileSync(configPath!, 'utf8'));
    expect(['127.0.0.1', 'localhost']).toContain(new URL(config.API_URL).hostname);
    expect(['127.0.0.1', 'localhost']).toContain(new URL(connectionString!).hostname);
    const options = { auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: throughGateway } };
    admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, options);
    anon = createClient(config.API_URL, config.ANON_KEY, options);
    db = new Client({ connectionString, statement_timeout: 10000 });
    await db.connect();
  });
  beforeEach(async () => {
    transactionIds = [];
    jobIds = [];
    catalogIds = [];
    otherUsers = []; postIds = []; generationIds = []; contactIds = [];
    walletOwnerIds = [];
    usageIds = []; dependencyIds = [];
    const result = await admin.auth.admin.createUser({ email: 'collector-' + randomUUID() + '@audit.invalid', password: randomUUID(), email_confirm: true });
    expect(result.error).toBeNull();
    owner = result.data.user!.id;
  });
  afterEach(async () => {
    // Its reviewer is kept by the table's own rule, so the rows go before the account does.
    await db.query('delete from public.admin_media_views where reviewer_id=$1', [owner]);
    await db.query('delete from public.admin_own_accounts where marked_by=$1', [owner]);
    await db.query('delete from public.transactions where id=any($1::uuid[])', [transactionIds]);
    await db.query('delete from public.backend_job_runs where id=any($1::uuid[])', [jobIds]);
    await db.query('delete from public.generation_model_catalog_releases where id=any($1::uuid[])', [catalogIds]);
    await db.query('delete from public.contact_messages where id=any($1::uuid[])', [contactIds]);
    await db.query('delete from public.posts where id=any($1::uuid[])', [postIds]);
    await db.query('delete from public.generations where id=any($1::uuid[])', [generationIds]);
    // Deleting a post queues its files for removal. The files that share this database after this one
    // start from an empty queue (showcase-revocation-postgrest.test.ts).
    await db.query('delete from public.showcase_media_revocations where generation_id=any($1::uuid[])', [generationIds]);
    await db.query("delete from public.post_media_object_cleanup where split_part(storage_path,'/',2)=any($1::text[])", [postIds]);
    await db.query('delete from public.ai_usage_events where id=any($1::uuid[])', [usageIds]);
    await db.query('delete from public.provider_dependency_events where id=any($1::uuid[])', [dependencyIds]);
    await db.query('delete from public.creator_resource_wallets where user_id=any($1::uuid[])', [walletOwnerIds]);
    await db.query('delete from auth.users where id=any($1::uuid[])', [walletOwnerIds]);
    for (const id of otherUsers) expect((await admin.auth.admin.deleteUser(id)).error).toBeNull();
    expect((await admin.auth.admin.deleteUser(owner)).error).toBeNull();
    expect((await db.query('select id from public.transactions where id=any($1::uuid[])', [transactionIds])).rows).toEqual([]);
    expect((await db.query('select id from auth.users where id=$1', [owner])).rows).toEqual([]);
    expect((await db.query('select id from public.profiles where id=$1', [owner])).rows).toEqual([]);
    expect((await db.query('select id from public.backend_job_runs where id=any($1::uuid[])', [jobIds])).rows).toEqual([]);
    expect((await db.query('select id from public.generation_model_catalog_releases where id=any($1::uuid[])', [catalogIds])).rows).toEqual([]);
    for (const table of ['posts', 'generations', 'contact_messages']) {
      const ids = table === 'posts' ? postIds : table === 'generations' ? generationIds : contactIds;
      expect((await db.query(`select id from public.${table} where id=any($1::uuid[])`, [ids])).rows).toEqual([]);
    }
    expect((await db.query('select id from auth.users where id=any($1::uuid[])', [otherUsers])).rows).toEqual([]);
    expect((await db.query('select id from public.profiles where id=any($1::uuid[])', [otherUsers])).rows).toEqual([]);
    expect((await db.query('select id from auth.users where id=any($1::uuid[])', [walletOwnerIds])).rows).toEqual([]);
    expect((await db.query('select id from public.profiles where id=any($1::uuid[])', [walletOwnerIds])).rows).toEqual([]);
    expect((await db.query('select user_id from public.creator_resource_wallets where user_id=any($1::uuid[])', [walletOwnerIds])).rows).toEqual([]);
    expect((await db.query('select id from public.ai_usage_events where id=any($1::uuid[])', [usageIds])).rows).toEqual([]);
    expect((await db.query('select id from public.provider_dependency_events where id=any($1::uuid[])', [dependencyIds])).rows).toEqual([]);
  });
  afterAll(async () => { await db.end(); });

  it('excludes a successful mobile credit mirror from the Razorpay paid-order counter', async () => {
    const before = await snapshot();
    const revenueBefore = await collectAdminRevenueReport(admin, { now });
    const id = await insert({ mobile: true });
    const after = await snapshot();
    expect(after.dashboardError).toBeNull();
    const revenueAfter = await collectAdminRevenueReport(admin, { now });
    expect(revenueAfter.recentOrders.some(row => row.id === id)).toBe(false);
    expect(revenueAfter.rails.find(row => row.key === 'razorpay-credits')!.succeededCount)
      .toBe(revenueBefore.rails.find(row => row.key === 'razorpay-credits')!.succeededCount);
    expect(after.counters.paidOrders30d).toBe(before.counters.paidOrders30d);
  });
  it('counts only the genuine web rail in a mixed recent fixture', async () => {
    const before = await snapshot();
    await insert();
    await insert({ mobile: true });
    await insert({ mobile: true, sandbox: true });
    await insert({ sandbox: true });
    await insert({ status: 'created' });
    await insert({ status: 'failed' });
    await insert({ old: true });
    expect((await snapshot()).counters.paidOrders30d).toBe(before.counters.paidOrders30d + 1);
  });
  it.each([{ sandbox: true }, { status: 'created' }, { status: 'failed' }, { old: true }])('retains the existing exclusion for $sandbox $status $old', async options => {
    const before = await snapshot();
    await insert(options);
    expect((await snapshot()).counters.paidOrders30d).toBe(before.counters.paidOrders30d);
  });
  it('denies the population collector RPC to an anonymous API client', async () => {
    const result = await anon.rpc('admin_user_population_counts', { p_since: now.toISOString() });
    expect(result.error).not.toBeNull();
  });

  it('denies the credit totals to an anonymous API client', async () => {
    const result = await anon.rpc('admin_credit_totals', { p_active_since: now.toISOString() });
    expect(result.error).not.toBeNull();
  });

  it('reports all 1001 web orders within its 2000-row rail budget despite the API row cap', async () => {
    const before = await collectAdminRevenueReport(admin, { now });
    await insertBulkOrders(1001);
    const after = await collectAdminRevenueReport(admin, { now, orderOffset: 1000 });
    const web = (report: typeof before) => report.rails.find(row => row.key === 'razorpay-credits')!;
    expect(web(after).succeededCount).toBe(web(before).succeededCount + 1001);
    expect(after.orderTotal).toBe(before.orderTotal + 1001);
    expect(after.ordersTruncated).toBe(false);
    expect(after.orderOffset).toBe(1000);
    expect(after.recentOrders).toHaveLength(1);
  });

  it.each([1000, 2000, 2001])('reports the rail budget and truncation accurately for %i orders', async count => {
    await insertBulkOrders(count);
    const report = await collectAdminRevenueReport(admin, { now });
    expect(report.rails.find(row => row.key === 'razorpay-credits')!.succeededCount).toBe(Math.min(count, 2000));
    expect(report.orderTotal).toBe(Math.min(count, 2000));
    expect(report.ordersTruncated).toBe(count > 2000);
    expect(new Set(report.recentOrders.map(row => row.id)).size).toBe(report.recentOrders.length);
  });

  it('surfaces a second-page API outage instead of reporting the first page as a complete total', async () => {
    await insertBulkOrders(1001);
    const config = JSON.parse(readFileSync(configPath!, 'utf8'));
    const failing = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname === '/rest/v1/transactions' && url.searchParams.get('offset') === '1000') {
          return Response.json({ code: 'XX000', message: 'Isolated second-page outage' }, { status: 503 });
        }
        return throughGateway(input, init);
      } },
    });
    await expect(collectAdminRevenueReport(failing, { now })).rejects.toMatchObject({ message: 'Isolated second-page outage' });
  }, 20000); // The real SDK retries idempotent 503 requests with 1/2/4s backoff.

  it('includes a job failure after the API row cap in the 24-hour summary', async () => {
    const name = 'audit-collector-' + randomUUID();
    const inserted = await db.query("insert into public.backend_job_runs(job_name,route,request_id,lock_owner,status,started_at) select $1,'/audit/local',$1||i,$1,case when i=1001 then 'failed' else 'succeeded' end,$2::timestamptz-(1001-i)*interval '1 second' from generate_series(1,1001) i returning id", [name, new Date(now.getTime() - 1000)]);
    jobIds.push(...inserted.rows.map(row => row.id));
    const system = await collectAdminSystemSnapshot(admin, { now });
    expect(system.jobSummaries.find(row => row.jobName === name)).toMatchObject({
      runCount24h: 1001, failureCount24h: 1, lastStatus: 'failed',
    });
  });

  it('leaves the runs with nothing to do out of the recent ones, keeps a skip that gave no reason, and lists failures alone', async () => {
    const name = 'audit-skips-' + randomUUID();
    const runs = [
      ['skipped', null], ['skipped', 'no_due_jobs'], ['skipped', 'already_running'], ['failed', null], ['succeeded', null],
    ] as const;
    for (const [index, [status, reason]] of runs.entries()) {
      const id = randomUUID(); jobIds.push(id);
      await db.query("insert into public.backend_job_runs(id,job_name,route,request_id,lock_owner,status,skip_reason,started_at) values($1,$2,'/audit/local',$3,$2,$4,$5,$6)", [id, name, id, status, reason, new Date(now.getTime() + index)]);
    }
    const listed = async (view?: 'failed' | 'all') => (await collectAdminSystemSnapshot(admin, { now, runs: view })).recentRuns
      .filter(row => row.jobName === name).map(row => [row.status, row.skipReason]);
    const latestFirst = [...runs].reverse();
    expect(await listed()).toEqual(latestFirst.filter(([, reason]) => reason !== 'no_due_jobs'));
    expect(await listed('all')).toEqual(latestFirst);
    expect(await listed('failed')).toEqual([['failed', null]]);
  });

  it('denies the daily job summary RPC to an anonymous API client', async () => {
    expect((await anon.rpc('admin_job_run_summary', { p_since: now.toISOString() })).error).not.toBeNull();
  });

  it('keeps the active catalog visible after eleven newer shadow releases', async () => {
    const before = await collectAdminSystemSnapshot(admin, { now });
    expect(before.catalog.activeRevision).toBeTruthy();
    const inserted = await db.query("insert into public.generation_model_catalog_releases(id,schema_version,revision,status,defaults,created_at) select gen_random_uuid(),r.schema_version,$1||i,'shadow',r.defaults,$2::timestamptz+i*interval '1 millisecond' from public.generation_model_catalog_releases r cross join generate_series(1,11) i where r.revision=$3 returning id", ['audit-collector-' + randomUUID(), now, before.catalog.activeRevision]);
    expect(inserted.rows).toHaveLength(11);
    catalogIds.push(...inserted.rows.map(row => row.id));
    const after = await collectAdminSystemSnapshot(admin, { now });
    expect(after.catalog.releases).toHaveLength(10);
    expect(after.catalog.activeRevision).toBe(before.catalog.activeRevision);
    expect(after.catalog.activeStatus).toBe('active');
    expect(after.catalog.entryCount).toBe(before.catalog.entryCount);
  });

  it('keeps registered accounts and anonymous guests in separate overview counts', async () => {
    const before = await snapshot();
    const registered = await admin.auth.admin.createUser({ email: 'collector-' + randomUUID() + '@audit.invalid', password: randomUUID(), email_confirm: true });
    expect(registered.error).toBeNull(); otherUsers.push(registered.data.user!.id);
    const guest = await anon.auth.signInAnonymously();
    expect(guest.error).toBeNull(); otherUsers.push(guest.data.user!.id);
    const after = await snapshot();
    expect(after.counters.totalUsers).toBe(before.counters.totalUsers + 1);
    expect(after.counters.newUsers7d).toBe(before.counters.newUsers7d + 1);
    expect(after.counters.guestSessions).toBe(before.counters.guestSessions + 1);
    expect(after.counters.newGuestSessions7d).toBe(before.counters.newGuestSessions7d + 1);
    // Users & credits lists accounts by default; the guest is under Guests.
    const guestId = guest.data.user!.id;
    expect((await searchAdminUsers(admin, { term: guestId, kind: 'registered' })).users).toEqual([]);
    const asGuest = await searchAdminUsers(admin, { term: guestId, kind: 'guests' });
    expect(asGuest.users.map(row => [row.id, row.isGuest])).toEqual([[guestId, true]]);
    const asAccount = await searchAdminUsers(admin, { term: registered.data.user!.id });
    expect(asAccount.users.map(row => [row.id, row.isGuest])).toEqual([[registered.data.user!.id, false]]);
    await anon.auth.signOut();
  });

  type PostFixture = { visibility?: string; reviewStatus?: string; title?: string; body?: string; archived?: boolean; format?: 'text' | 'media'; creation?: string };
  /** `creation` makes it that creation's own post, a media one. */
  const insertPost = async (fixture: PostFixture = {}) => {
    const id = randomUUID(); postIds.push(id);
    const format = fixture.format ?? (fixture.creation ? 'media' : 'text');
    await db.query("insert into public.posts(id,user_id,visibility,category,source_kind,post_format,review_status,title,body,archived_at,created_at,showcase_asset_path,generation_id) values($1,$2,$3,'image','magicbooklet',$9,$4,$5,$6,$7,$8,$10,$11)", [
      id, owner, fixture.visibility ?? 'public', fixture.reviewStatus ?? 'visible', fixture.title ?? null, fixture.body ?? 'Local collector fixture', fixture.archived ? now : null, now, format,
      format === 'media' ? `showcase/${id}/first.mp4` : null, fixture.creation ?? null,
    ]);
    return id;
  };
  type GenerationFixture = { status?: string; archived?: boolean; removed?: boolean; prompt?: string; error?: string; model?: string | null; daysOld?: number; file?: string };
  const insertGeneration = async (fixture: GenerationFixture = {}) => {
    const id = randomUUID(); generationIds.push(id);
    await db.query("insert into public.generations(id,user_id,status,model,category,archived_at,moderation_removed_at,prompt,error_message,created_at,output_url) values($1,$2,$3,$4,'image',$5,$6,$7,$8,$9,$10)", [
      id, owner, fixture.status ?? 'succeeded', fixture.model === undefined ? 'audit-inert' : fixture.model,
      fixture.archived ? now : null, fixture.removed ? now : null, fixture.prompt ?? null, fixture.error ?? null, new Date(now.getTime() - (fixture.daysOld ?? 0) * 86400_000), fixture.file ?? null,
    ]);
    return id;
  };
  const ids = (rows: Array<{ id: string }>) => rows.map(row => row.id);

  it('pages equal-timestamp posts without duplicates and recovers an out-of-range page', async () => {
    const mine = { userIds: [owner] };
    for (const visibility of ['public', 'private', 'public']) await insertPost({ visibility });
    const first = await listAdminPosts(admin, { ...mine, limit: 2 });
    const second = await listAdminPosts(admin, { ...mine, limit: 2, offset: 2 });
    expect(first.total).toBe(3);
    expect(ids([...first.posts, ...second.posts])).toEqual([...postIds].sort().reverse());
    // Private is the creator's choice; hidden is moderation's, and a private post is not hidden.
    expect(ids((await listAdminPosts(admin, { ...mine, state: 'private' })).posts)).toEqual([postIds[1]]);
    expect((await listAdminPosts(admin, { ...mine, state: 'hidden' })).posts).toEqual([]);
    // PostgREST refuses a start past the total with a 416 and answers one exactly at it with an
    // empty page: the last row of a page two that was acted on leaves the operator at the second.
    for (const offset of [999, 3]) {
      const recovered = await listAdminPosts(admin, { ...mine, limit: 2, offset });
      expect(recovered.offset).toBe(0);
      expect(recovered.total).toBe(3);
      expect(ids(recovered.posts)).toEqual(ids(first.posts));
    }
    const hiddenId = await insertPost({ reviewStatus: 'hidden' });
    expect(ids((await listAdminPosts(admin, { ...mine, state: 'hidden' })).posts)).toEqual([hiddenId]);
    const archivedId = await insertPost({ archived: true });
    expect(ids((await listAdminPosts(admin, { ...mine, state: 'archived' })).posts)).toEqual([archivedId]);
    expect(ids((await listAdminPosts(admin, { ...mine, state: 'public' })).posts)).not.toContain(archivedId);
  });

  it('finds a post by the letters typed, and none by words its row keeps back', async () => {
    const mine = { userIds: [owner] };
    const marked = await insertPost({ title: '50% off, "soon" (v2) \\ a_b', body: 'Open words' });
    const plain = await insertPost({ title: '50 off soon v2 axb', body: 'Other words' });
    const kept = await insertPost({ visibility: 'private', title: 'Quiet title', body: 'Kept words' });
    await insertPost({ visibility: 'unlisted', title: 'Quiet title', body: 'Kept words' });
    await insertPost({ archived: true, title: 'Quiet title', body: 'Kept words' });
    // Its title is how the operator tells it apart; what it says is no longer read by everyone.
    const held = await insertPost({ reviewStatus: 'flagged', title: 'Held title', body: 'Kept words' });
    const find = async (term: string) => ids((await listAdminPosts(admin, { ...mine, term })).posts);
    expect(await find('50% off, "soon" (v2) \\ a_b')).toEqual([marked]);
    expect(await find('a_b')).toEqual([marked]);
    expect(await find('),visibility.eq.private')).toEqual([]);
    expect((await find('words')).sort()).toEqual([marked, plain].sort());
    expect(await find('Kept words')).toEqual([]);
    expect(await find('Quiet title')).toEqual([]);
    expect(await find('Held title')).toEqual([held]);
    expect(await find(kept)).toEqual([kept]);
    const covered = (await listAdminPosts(admin, { ...mine, state: 'private' })).posts;
    expect(covered.map(row => [row.title, row.titleCovered])).toEqual([[null, true]]);
  });

  it('draws a post by its first item, and one that is not on show without its picture', async () => {
    const shown = await insertPost({ format: 'media' });
    const kept = await insertPost({ format: 'media', visibility: 'private' });
    for (const [postId, folder] of [[shown, 'showcase'], [kept, 'private-posts']]) {
      await db.query("insert into public.post_media(post_id,media_kind,storage_path,preview_storage_path,sort_order) values($1,'image',$2,$3,1),($1,'video',$4,$5,0)", [
        postId, `${folder}/${postId}/second.png`, `${folder}/${postId}/second.webp`, `${folder}/${postId}/first.mp4`, `${folder}/${postId}/first.webp`,
      ]);
    }
    // A creation posted as Private stores no item: it is drawn from the creation.
    const creation = await insertGeneration({ file: `generated_images/${owner}/full.png` });
    const own = await insertPost({ creation, visibility: 'private' });
    const posts = (await listAdminPosts(admin, { userIds: [owner] })).posts;
    const thumb = (id: string) => posts.find(row => row.id === id)!.thumb;
    expect(thumb(shown)).toMatchObject({ state: 'shown', kind: 'video' });
    expect(thumb(shown).url).toContain(`/showcase/${shown}/first.webp`);
    expect(thumb(kept)).toEqual({ state: 'covered', kind: 'video', url: null, blur: null });
    expect(thumb(own)).toEqual({ state: 'covered', kind: 'image', url: null, blur: null });
  });

  it('lists every running generation and excludes older failures from daily counters', async () => {
    const before = await snapshot();
    for (const status of ['pending', 'processing', 'waiting', 'failed', 'succeeded']) await insertGeneration({ status });
    await insertGeneration({ status: 'failed', daysOld: 2 });
    const running = await listAdminGenerations(admin, { userIds: [owner], status: 'running' });
    expect(ids(running.generations).sort()).toEqual(generationIds.slice(0, 3).sort());
    const overview = await snapshot();
    expect(overview.counters.generations24h).toBe(before.counters.generations24h + 5);
    expect(overview.counters.failedGenerations24h).toBe(before.counters.failedGenerations24h + 1);
  });

  it('reads who can see a generation from the posts that hold it, and never finds a kept one by its prompt', async () => {
    const mine = { userIds: [owner] };
    const make = async (time: string, post: PostFixture | null, fixture: GenerationFixture = {}) => {
      const creation = await insertGeneration({ prompt: `A fox at ${time}`, ...fixture });
      if (post) await insertPost({ creation, ...post });
      return creation;
    };
    const shown = await make('noon', {});
    // One of several in a post: its own is_public never becomes true.
    const among = await make('dawn', null);
    const several = await insertPost({ format: 'media' });
    await db.query("insert into public.post_media(post_id,media_kind,storage_path,sort_order,generation_id,media_key) values($1,'image',$2,0,$3,'item-1')", [several, `showcase/${among}/first.webp`, among]);
    const kept = [
      await make('night', null), await make('dusk', { visibility: 'private' }), await make('one', { visibility: 'unlisted' }),
      // Restored with a report open: nobody can read the post, and the creation still calls itself public.
      await make('two', { reviewStatus: 'flagged' }), await make('three', { archived: true }), await make('four', null, { archived: true }),
    ];
    expect((await db.query('select is_public from public.generations where id=$1', [kept[3]])).rows).toEqual([{ is_public: true }]);
    const removed = await make('five', null, { removed: true });

    const reach = async (value: 'public' | 'private' | 'removed') => ids((await listAdminGenerations(admin, { ...mine, reach: value })).generations).sort();
    expect(await reach('public')).toEqual([shown, among].sort());
    expect(await reach('private')).toEqual([...kept].sort());
    expect(await reach('removed')).toEqual([removed]);
    const found = await listAdminGenerations(admin, { ...mine, term: 'fox' });
    expect(found.generations.map(row => row.prompt).sort()).toEqual(['A fox at dawn', 'A fox at noon']);
    const all = await listAdminGenerations(admin, mine);
    expect(all.generations.filter(row => !row.onShow).map(row => [row.prompt, row.thumb.state])).toEqual(Array(7).fill([null, 'covered']));
  });

  it('counts a failure reason and lists exactly the runs it counted', async () => {
    const model = 'audit-inert-' + randomUUID();
    const long = 'The provider said no. '.repeat(20);
    const errors = [
      `Task ${randomUUID()} took 31 seconds: 100% of a_b`, `Task ${randomUUID()} took 7 seconds: 100% of a_b`,
      'Task done: 100% of a_b', long, long + 'And more.', null, '',
      // One reason inside another, and marks the address or a pattern could read as its own.
      'Request failed with status 502', 'Request failed with status 502: Bad Gateway', 'none', '0', ' * "is", (required) ',
    ];
    for (const error of errors) await insertGeneration({ status: 'failed', model, error: error ?? undefined });
    await insertGeneration({ model });
    await insertGeneration({ status: 'failed', model: null, error: 'none' });
    const since = new Date(now.getTime() - 60_000).toISOString();
    const { groups } = await listAdminFailureGroups(admin, { since, limit: 50 });
    const mine = groups.filter(group => group.model === model);
    expect(mine.map(group => group.failed).sort()).toEqual([1, 1, 1, 1, 1, 1, 2, 2, 2]);
    const unnamed = groups.filter(group => group.model === null);
    expect(unnamed.map(group => group.reason)).toContain('none');
    for (const group of [...mine, ...unnamed]) {
      const listed = await listAdminGenerations(admin, { status: 'failed', since, model: group.model, reason: group.reason });
      expect([group.reason, listed.total]).toEqual([group.reason, group.failed]);
    }
    const counts = await listAdminModelCounts(admin, undefined, [owner]);
    expect(counts).toEqual([{ model, total: 13, failed: 12 }, { model: null, total: 1, failed: 1 }]);
  });

  // The mark, the lists' filter and the counts are three readings of one rule.
  it('leaves out what our own accounts made, in the lists, the counts and Insights alike', async () => {
    const model = 'audit-own-' + randomUUID();
    const guest = (await admin.auth.admin.createUser({ email: 'collector-' + randomUUID() + '@audit.invalid', password: randomUUID(), email_confirm: true })).data.user!.id;
    otherUsers.push(guest);
    await db.query("update public.profiles set merged_into_user_id=$2, merged_at=now(), identity_state='merged' where id=$1", [guest, owner]);
    for (const maker of [owner, guest]) {
      const id = randomUUID();
      generationIds.push(id);
      await db.query("insert into public.generations(id,user_id,status,model,cost,category,error_message,created_at) values($1,$2,'failed',$3,5,'image','Refused',$4)", [id, maker, model, new Date(now.getTime() - 60_000)]);
    }
    const post = await insertPost({ format: 'text' });
    const since = new Date(now.getTime() - 3600_000).toISOString();
    const read = async (withoutOwn: boolean) => ({
      listed: (await listAdminGenerations(admin, { model, withoutOwn })).total,
      counted: (await listAdminModelCounts(admin, since, undefined, withoutOwn)).find(row => row.model === model)?.total ?? 0,
      failed: (await listAdminFailureGroups(admin, { since, limit: 50, withoutOwn })).groups.find(group => group.model === model)?.failed ?? 0,
      posted: ids((await listAdminPosts(admin, { term: post, withoutOwn })).posts),
      insights: (await collectAdminInsights(admin, { includeOwn: !withoutOwn })).models.find(row => row.model === model)?.runs ?? 0,
    });
    const everyone = { listed: 2, counted: 2, failed: 2, posted: [post], insights: 2 };
    expect(await read(true)).toEqual(everyone);

    expect(await setAdminOwnAccount(admin, { userId: guest, reviewerId: owner, own: true })).toBe('linked_guest');
    for (let press = 0; press < 2; press += 1) expect(await setAdminOwnAccount(admin, { userId: owner, reviewerId: owner, own: true })).toBe('saved');
    expect((await listAdminOwnAccounts(admin)).filter(account => account.userId === owner)).toEqual([{ userId: owner, isOfficial: false }]);
    expect(await read(true)).toEqual({ listed: 0, counted: 0, failed: 0, posted: [], insights: 0 });
    expect(await read(false)).toEqual(everyone);
    expect((await searchAdminUsers(admin, { term: owner, state: 'own' })).total).toBe(1);
    expect((await searchAdminUsers(admin, { term: guest, state: 'others' })).total).toBe(0);

    expect(await setAdminOwnAccount(admin, { userId: owner, reviewerId: owner, own: false })).toBe('saved');
    expect(await read(true)).toEqual(everyone);
    expect(await setAdminOwnAccount(admin, { userId: randomUUID(), reviewerId: owner, own: true })).toBe('not_found');
  });

  it('writes the look at something kept from others before answering with it, and at nothing else', async () => {
    const kept = await insertGeneration({ prompt: 'A fox at night' });
    const shown = await insertGeneration({ prompt: 'A fox in snow' });
    await insertPost({ creation: shown });
    const post = await insertPost({ visibility: 'private', body: 'Kept words' });
    const views = async () => (await db.query('select subject_type,subject_id,owner_user_id from public.admin_media_views where reviewer_id=$1 order by created_at', [owner])).rows;
    expect(await openAdminMedia(admin, { subject: 'generation', id: shown, reviewerId: owner })).toMatchObject({ recorded: false, text: 'A fox in snow', media: [] });
    expect(await openAdminMedia(admin, { subject: 'generation', id: randomUUID(), reviewerId: owner })).toBeNull();
    expect(await views()).toEqual([]);
    expect(await openAdminMedia(admin, { subject: 'generation', id: kept, reviewerId: owner })).toMatchObject({ recorded: true, text: 'A fox at night', ownerUserId: owner });
    expect(await openAdminMedia(admin, { subject: 'post', id: post, reviewerId: owner })).toMatchObject({ recorded: true, text: 'Kept words' });
    expect(await views()).toEqual([
      { subject_type: 'generation', subject_id: kept, owner_user_id: owner },
      { subject_type: 'post', subject_id: post, owner_user_id: owner },
    ]);
    // An unknown operator cannot be recorded, so nothing is opened.
    await expect(openAdminMedia(admin, { subject: 'generation', id: kept, reviewerId: randomUUID() })).rejects.toMatchObject({ code: '23503' });
    const listed = (await collectAdminActivity(admin, { kind: 'media-view' })).entries.filter(row => row.reviewerId === owner);
    expect(listed).toHaveLength(2);
    // A page at a time, with the true total behind it.
    const pages = await Promise.all([0, 1].map(offset => collectAdminActivity(admin, { kind: 'media-view', pageSize: 1, offset })));
    expect(pages.flatMap(page => page.entries.map(row => row.id))).toEqual(listed.map(row => row.id));
    expect(pages[1].total).toBeGreaterThanOrEqual(2);
    expect((await collectAdminActivity(admin)).entries.filter(row => row.reviewerId === owner)).toEqual([]);
  });

  it('finds a person, a post and a generation from any page by an id', async () => {
    const post = await insertPost({ title: 'Kung fu cats' });
    const generation = await insertGeneration();
    expect((await searchAdminConsole(admin, owner)).people.map(hit => hit.href)).toEqual([`/admin/users/${owner}`]);
    expect((await searchAdminConsole(admin, post)).posts.map(hit => [hit.title, hit.href])).toEqual([['Kung fu cats', `/admin/posts?q=${post}`]]);
    expect((await searchAdminConsole(admin, generation)).generations.map(hit => hit.href)).toEqual([`/admin/generations?q=${generation}`]);
  });

  it('scopes a user search/detail and omits the mirrored mobile web ledger entry', async () => {
    const web = await insert();
    const mirror = await insert({ mobile: true });
    const search = await searchAdminUsers(admin, { term: owner });
    expect(search.total).toBe(1);
    expect(search.users.map(row => row.id)).toEqual([owner]);
    const detail = await getAdminUserDetail(admin, owner);
    expect(detail!.profile.id).toBe(owner);
    expect(detail!.email).toContain('@audit.invalid');
    expect(detail!.purchases.map(row => row.id)).toContain(web);
    expect(detail!.purchases.map(row => row.id)).not.toContain(mirror);
    expect(await getAdminUserDetail(admin, randomUUID())).toBeNull();
    await expect(getAdminUserDetail(admin, 'invalid-id')).rejects.toThrow('UUID');
  });

  it('keeps contact queue filters and the activity feed aligned with current triage state', async () => {
    contactIds.push(randomUUID(), randomUUID());
    const handledAt = new Date(now.getTime() - 1000);
    await db.query("insert into public.contact_messages(id,name,email,subject,message,handled_at,handled_by,handled_note) values($1,'Local fixture','fixture@audit.invalid','Open fixture','Open body',null,null,null),($2,'Local fixture','fixture@audit.invalid','Handled fixture','Handled body',$3,$4,'Fixture triage')", [contactIds[0], contactIds[1], handledAt, owner]);
    const open = await listAdminContactMessages(admin, { offset: 0, filter: 'open' });
    const handled = await listAdminContactMessages(admin, { offset: 0, filter: 'handled' });
    expect(open.messages.map(row => row.id)).toEqual([contactIds[0]]);
    expect(await countOpenContactMessages(admin)).toBe(1);
    expect(handled.messages.map(row => row.id)).toEqual([contactIds[1]]);
    expect(handled.messages[0].message).toBe('Handled body');
    const activity = await collectAdminActivity(admin);
    expect(activity.entries.find(row => row.id === 'contact-' + contactIds[1])).toMatchObject({ reviewerId: owner, rationale: 'Fixture triage' });
    expect(activity.entries.some(row => row.id === 'contact-' + contactIds[0])).toBe(false);
    await db.query('update public.contact_messages set handled_at=null,handled_by=null,handled_note=null where id=$1', [contactIds[1]]);
    expect((await collectAdminActivity(admin)).entries.some(row => row.id === 'contact-' + contactIds[1])).toBe(false);
  });

  it('does not expose private collector tables to an anonymous API client', async () => {
    for (const table of ['admin_credit_adjustments', 'admin_media_views', 'admin_own_accounts', 'admin_sessions', 'backend_job_runs', 'contact_messages']) {
      const result = await anon.from(table).select('*').limit(1);
      expect(result.error).not.toBeNull();
      expect(result.data ?? []).toEqual([]);
    }
  });

  it('denies the console’s lists of people and failures to an anonymous API client', async () => {
    for (const name of ['admin_list_users', 'admin_generation_model_counts', 'admin_generation_failure_groups', 'admin_list_own_accounts', 'admin_money_orders', 'admin_app_error_groups']) {
      expect((await anon.rpc(name)).error).not.toBeNull();
    }
    for (const name of ['admin_insights', 'admin_new_account_steps', 'admin_model_usage', 'admin_feature_usage']) {
      expect((await anon.rpc(name, { p_since: now.toISOString() })).error).not.toBeNull();
    }
  });

  it('reports creator wallet totals across the actual API row cap', async () => {
    const before = (await collectAdminRevenueReport(admin, { now })).creatorPayouts;
    // SQL identities serve only valid wallet foreign keys: no Auth sessions,
    // payment settlement, provider requests or real customer balance changes.
    const created = await db.query("insert into auth.users(id,email,created_at,updated_at,raw_app_meta_data,raw_user_meta_data,is_anonymous) select id,id::text||'@audit.invalid',now(),now(),'{\"provider\":\"email\",\"providers\":[\"email\"]}'::jsonb,jsonb_build_object('username','cw'||substring(replace(id::text,'-',''),1,20)),false from (select gen_random_uuid() id from generate_series(1,1001)) t returning id");
    walletOwnerIds.push(...created.rows.map(row => row.id));
    await db.query('insert into public.creator_resource_wallets(user_id,available_token_subunits,lifetime_earned_token_subunits) select id,1,1 from unnest($1::uuid[]) id', [walletOwnerIds]);
    const after = (await collectAdminRevenueReport(admin, { now })).creatorPayouts;
    expect(after).toEqual({
      walletCount: before.walletCount + 1001,
      availableTokenSubunits: before.availableTokenSubunits + 1001,
      lifetimeEarnedTokenSubunits: before.lifetimeEarnedTokenSubunits + 1001,
    });
  }, 20000);

  it('denies the all-wallet aggregate to an anonymous API client', async () => {
    expect((await anon.rpc('admin_creator_wallet_totals')).error).not.toBeNull();
  });

  it('surfaces an unavailable wallet aggregate instead of reporting zero money', async () => {
    const config = JSON.parse(readFileSync(configPath!, 'utf8'));
    const failing = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        if (new URL(String(input)).pathname === '/rest/v1/rpc/admin_creator_wallet_totals') {
          return Response.json({ code: 'XX000', message: 'Isolated wallet aggregate outage' }, { status: 503 });
        }
        return throughGateway(input, init);
      } },
    });
    await expect(collectAdminRevenueReport(failing, { now })).rejects.toMatchObject({ message: 'Isolated wallet aggregate outage' });
  });

  it.each([
    ['credit history', '/rest/v1/rpc/list_credit_history', ''],
    ['web purchases', '/rest/v1/transactions', ''],
    ['mobile purchases', '/rest/v1/mobile_store_transactions', ''],
    ['credit grants', '/rest/v1/credit_grants', ''],
    ['creator wallet', '/rest/v1/creator_resource_wallets', ''],
    ['row of the Users list', '/rest/v1/rpc/admin_list_users', ''],
    ['post count', '/rest/v1/posts', ''],
    ['recent generation count', '/rest/v1/generations', 'created_at'],
    ['follower count', '/rest/v1/follows', 'following_id'],
    ['following count', '/rest/v1/follows', 'follower_id'],
  ])('rejects a user detail when its %s read fails', async (_label, pathname, parameter) => {
    const config = JSON.parse(readFileSync(configPath!, 'utf8'));
    const failing = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        const url = new URL(String(input));
        if (url.pathname === pathname && (!parameter || url.searchParams.has(parameter))) {
          return Response.json({ code: '42501', message: 'Isolated user-detail read denied' }, { status: 403 });
        }
        return throughGateway(input, init);
      } },
    });
    // The credit history's own reader prefixes the database's words with its name.
    await expect(getAdminUserDetail(failing, owner)).rejects.toMatchObject({ message: expect.stringContaining('Isolated user-detail read denied') });
  });

  it('rejects a user detail when its authoritative Auth read fails', async () => {
    const config = JSON.parse(readFileSync(configPath!, 'utf8'));
    const failing = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        if (new URL(String(input)).pathname === '/auth/v1/admin/users/' + owner) {
          return Response.json({ code: 'unexpected_failure', msg: 'Isolated user Auth read failed' }, { status: 403 });
        }
        return throughGateway(input, init);
      } },
    });
    await expect(getAdminUserDetail(failing, owner)).rejects.toMatchObject({ message: 'Isolated user Auth read failed' });
  });

  it.each([
    { label: 'overview population', pathname: '/rest/v1/rpc/admin_user_population_counts', collect: collectAdminOverview },
    { label: 'overview credit totals', pathname: '/rest/v1/rpc/admin_credit_totals', collect: collectAdminOverview },
    { label: 'revenue rail', pathname: '/rest/v1/mobile_store_transactions', collect: collectAdminRevenueReport },
    { label: 'post list', pathname: '/rest/v1/posts', collect: listAdminPosts },
    { label: 'generation list', pathname: '/rest/v1/generations', collect: listAdminGenerations },
    { label: 'model count', pathname: '/rest/v1/rpc/admin_generation_model_counts', collect: listAdminModelCounts },
    { label: 'failure group', pathname: '/rest/v1/rpc/admin_generation_failure_groups', collect: listAdminFailureGroups },
    { label: 'system catalog entries', pathname: '/rest/v1/generation_model_catalog_entries', collect: collectAdminSystemSnapshot },
    { label: 'activity source', pathname: '/rest/v1/admin_user_sanctions', collect: collectAdminActivity },
    { label: 'user search', pathname: '/rest/v1/rpc/admin_list_users', collect: searchAdminUsers },
  ])('surfaces a partial $label failure instead of an empty collector result', async ({ pathname, collect }) => {
    const config = JSON.parse(readFileSync(configPath!, 'utf8'));
    const failing = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        if (new URL(String(input)).pathname === pathname) {
          return Response.json({ code: '42501', message: 'Isolated partial collector read denied' }, { status: 403 });
        }
        return throughGateway(input, init);
      } },
    });
    await expect(collect(failing)).rejects.toMatchObject({ message: 'Isolated partial collector read denied' });
  });

  it.each(['generations', 'ai_usage_events', 'provider_dependency_events'].flatMap(table =>
    [1000, 1001].map(count => ({ table, count })),
  ))('discloses a $table health window of $count rows across the API ceiling', async ({ table, count }) => {
    // A controlled clock isolates this window from any older local history.
    const fixtureNow = new Date(now.getTime() + 86400_000);
    if (table === 'generations') {
      const result = await db.query("insert into public.generations(id,user_id,status,model,category,cost,created_at) select gen_random_uuid(),$1,'succeeded','audit-inert','image',0,$2 from generate_series(1,$3) returning id", [owner, fixtureNow, count]);
      generationIds.push(...result.rows.map(row => row.id));
    } else if (table === 'ai_usage_events') {
      const result = await db.query("insert into public.ai_usage_events(id,user_id,feature,provider,model,cost,status,created_at) select gen_random_uuid(),$1,'audit-inert','inert','audit-inert',0,'succeeded',$2 from generate_series(1,$3) returning id", [owner, fixtureNow, count]);
      usageIds.push(...result.rows.map(row => row.id));
    } else {
      const result = await db.query("insert into public.provider_dependency_events(service_name,outcome,method,timeout_ms,duration_ms,status,created_at) select 'audit-inert','success','GET',1000,1,200,$1 from generate_series(1,$2) returning id", [fixtureNow, count]);
      dependencyIds.push(...result.rows.map(row => row.id));
    }
    const exact = await admin.from(table).select('id', { count: 'exact', head: true }).gte('created_at', fixtureNow.toISOString());
    expect(exact.error).toBeNull(); expect(exact.count).toBe(count);
    const health = await collectBackendHealth(admin, fixtureNow);
    const reported = table === 'generations' ? health.generations.recentCounts.succeeded
      : table === 'ai_usage_events' ? health.aiUsage.recentCounts.succeeded
        : health.providerDependencies.recentEventCount;
    expect(reported).toBe(1000);
    expect(health.issues.some(issue => issue.code === 'HEALTH_SAMPLE_TRUNCATED' && issue.message.includes(table))).toBe(count > 1000);
  });

  it('rejects a health sample whose exact count metadata is missing', async () => {
    const config = JSON.parse(readFileSync(configPath!, 'utf8'));
    const incomplete = createClient(config.API_URL, config.SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: async (input, init) => {
        const response = await throughGateway(input, init);
        const url = new URL(String(input));
        if (url.pathname === '/rest/v1/generations' && url.searchParams.get('select') === 'status,created_at,cost') {
          const headers = new Headers(response.headers);
          headers.delete('content-range');
          headers.delete('content-encoding'); headers.delete('content-length');
          return new Response(await response.arrayBuffer(), { status: response.status, headers });
        }
        return response;
      } },
    });
    await expect(collectBackendHealth(incomplete, now)).rejects.toThrow('Health sample count unavailable: generations');
  });
});
