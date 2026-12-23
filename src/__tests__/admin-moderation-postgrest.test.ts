import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { Client } from 'pg';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN_SESSION_COOKIE, createAdminSessionToken, deriveAdminCredentialVersion } from '@/lib/admin-session-token';
import { insertAdminSession } from '@/lib/admin-session-store';
import { postAdminPostReportDecision, postAdminSubjectReportDecision, postAdminPostModeration } from '@/lib/admin-moderation-route-adapter-service';
import { postAdminGenerationModeration, postAdminContactTriage } from '@/lib/admin-content-moderation-route-adapter-service';
import { postAdminUserSanction } from '@/lib/admin-user-sanction-route-adapter-service';
import { invalidateShowcaseFeedAndRefreshEveryPage } from '@/lib/showcase-feed-cache';

vi.mock('@/lib/showcase-feed-cache', () => ({
  // Read at import by the creator's delete service, which one case below runs.
  SHOWCASE_FEED_CACHE_TAG: 'showcase-feed:v2',
  invalidateShowcaseFeedCache: vi.fn(),
  // A restore drops the post's not-found and refreshes every other page in the background.
  invalidateShowcaseFeedAndRefreshEveryPage: vi.fn(),
}));
const configPath = process.env.AUDIT_STORAGE_CONFIG, connectionString = process.env.SUPABASE_TEST_DB_URL;
const routes = [
  { path: '/api/admin/moderation/post-reports', handler: postAdminPostReportDecision },
  { path: '/api/admin/moderation/subject-reports', handler: postAdminSubjectReportDecision },
  { path: '/api/admin/moderation/posts', handler: postAdminPostModeration },
  { path: '/api/admin/moderation/generations', handler: postAdminGenerationModeration },
  { path: '/api/admin/contact', handler: postAdminContactTriage },
  { path: '/api/admin/users/sanctions', handler: postAdminUserSanction },
];

describe.skipIf(!configPath || !connectionString)('admin moderation through actual authoritative sessions and PostgREST', () => {
  let db: Client, admin: SupabaseClient;
  let reviewerId: string, sessionId: string, token: string;
  let secret: string, passwordHash: string;
  let fixtureUsers: string[], postIds: string[], generationIds: string[], contactIds: string[], postReportIds: string[], subjectReportIds: string[];
  let expectedActions: { posts: number; generations: number; sanctions: number };
  const request = (path: string, raw: string, signed = true) => new Request('http://127.0.0.1' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(signed ? { Cookie: `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}` } : {}) }, body: raw,
  });
  beforeAll(async () => {
    const config = JSON.parse(readFileSync(configPath!, 'utf8'));
    expect(['localhost', '127.0.0.1']).toContain(new URL(config.API_URL).hostname); expect(['localhost', '127.0.0.1']).toContain(new URL(connectionString!).hostname);
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', config.API_URL); vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', config.ANON_KEY); vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', config.SERVICE_ROLE_KEY);
    secret = randomUUID()+randomUUID(); passwordHash = `scrypt.16384.8.1.c2FsdHNhbHRzYWx0c2E.${'A'.repeat(86)}`;
    vi.stubEnv('ADMIN_USERNAME', 'local-audit'); vi.stubEnv('ADMIN_PASSWORD_HASH', passwordHash); vi.stubEnv('ADMIN_SESSION_SECRET', secret);
    const originalFetch = globalThis.fetch;
    vi.spyOn(globalThis, 'fetch').mockImplementation((target, init) => {
      const url = new URL(target instanceof Request ? target.url : String(target));
      if (url.origin !== new URL(config.API_URL).origin) throw new Error('External network forbidden in local admin moderation controls');
      return originalFetch(target, init);
    });
    admin = createClient(config.API_URL, config.SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
    db = new Client({ connectionString, statement_timeout: 10000 }); await db.connect();
  });
  afterAll(async () => { await db?.end(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  beforeEach(async () => {
    fixtureUsers = []; postIds = []; generationIds = []; contactIds = []; postReportIds = []; subjectReportIds = [];
    expectedActions = {posts:0,generations:0,sanctions:0};
    const made = await admin.auth.admin.createUser({ email: `admin-moderation-audit-${randomUUID()}@example.invalid`, password: randomUUID()+'aZ7!', email_confirm: true });
    expect(made.error).toBeNull(); reviewerId = made.data.user!.id; fixtureUsers.push(reviewerId);
    await db.query('update public.profiles set credits=500,promotional_credits=0 where id=$1', [reviewerId]);
    vi.stubEnv('ADMIN_REVIEWER_USER_ID', reviewerId);
    sessionId = randomUUID(); const now = new Date();
    const credentialVersion = await deriveAdminCredentialVersion({ secret, passwordHash });
    await insertAdminSession(admin, { sessionId, subject: 'master', credentialVersion, createdAt: now, expiresAt: new Date(now.getTime()+3600000) });
    token = await createAdminSessionToken({ secret, sessionId, credentialVersion, issuedAt: now, ttlSeconds: 3600 });
  });
  afterEach(async () => {
    try {
      expect((await db.query('select credits,promotional_credits from public.profiles where id=any($1::uuid[])', [fixtureUsers])).rows).toEqual(fixtureUsers.map(() => ({ credits:500,promotional_credits:0 })));
      expect((await db.query('select id from public.ai_usage_events where user_id=any($1::uuid[])', [fixtureUsers])).rows).toEqual([]);
      expect((await db.query(`select
      (select count(*) from public.admin_post_moderation_actions where reviewer_id=$1)::int as posts,
      (select count(*) from public.admin_generation_moderation_actions where reviewer_id=$1)::int as generations,
      (select count(*) from public.admin_user_sanctions where reviewer_id=$1)::int as sanctions`, [reviewerId])).rows[0]).toEqual(expectedActions);
    } finally {
      await db.query('delete from public.post_reports where id=any($1::uuid[])', [postReportIds]);
      await db.query('delete from public.moderation_reports where id=any($1::uuid[])', [subjectReportIds]);
      for (const table of ['admin_post_moderation_actions','admin_generation_moderation_actions','admin_user_sanctions']) await db.query(`delete from public.${table} where reviewer_id=$1`, [reviewerId]);
      await db.query('delete from public.contact_messages where id=any($1::uuid[])', [contactIds]);
      // A post people unlocked is not hard-deleted while its unlocks stand.
      await db.query('delete from public.post_resource_bundle_purchases where bundle_id in (select id from public.post_resource_bundles where post_id=any($1::uuid[]))', [postIds]);
      await db.query('delete from public.post_resource_bundles where post_id=any($1::uuid[])', [postIds]);
      await db.query('delete from public.posts where id=any($1::uuid[])', [postIds]);
      await db.query('delete from public.generations where id=any($1::uuid[])', [generationIds]);
      await db.query('delete from public.admin_sessions where session_id=$1', [sessionId]);
      await db.query('delete from auth.users where id=any($1::uuid[])', [fixtureUsers]);
      await db.query('delete from public.backend_rate_limits where subject_key=any($1::text[])', [fixtureUsers]);
    }
    expect((await db.query(`select
      (select count(*) from auth.users where id=any($1::uuid[]))::int as users,
      (select count(*) from public.profiles where id=any($1::uuid[]))::int as profiles,
      (select count(*) from public.admin_sessions where session_id=$2)::int as sessions,
      (select count(*) from public.backend_rate_limits where subject_key=any($1::text[]))::int as rates,
      (select count(*) from public.posts where id=any($3::uuid[]))::int as posts,
      (select count(*) from public.generations where id=any($4::uuid[]))::int as generations,
      (select count(*) from public.contact_messages where id=any($5::uuid[]))::int as contacts,
      (select count(*) from public.post_reports where id=any($6::uuid[]))::int as post_reports,
      (select count(*) from public.moderation_reports where id=any($7::uuid[]))::int as subject_reports,
      (select count(*) from public.admin_post_moderation_actions where reviewer_id=$8)::int as post_actions,
      (select count(*) from public.admin_generation_moderation_actions where reviewer_id=$8)::int as generation_actions,
      (select count(*) from public.admin_user_sanctions where reviewer_id=$8)::int as sanctions,
      (select count(*) from public.ai_usage_events where user_id=any($1::uuid[]))::int as usage`, [fixtureUsers,sessionId,postIds,generationIds,contactIds,postReportIds,subjectReportIds,reviewerId])).rows[0])
      .toEqual({users:0,profiles:0,sessions:0,rates:0,posts:0,generations:0,contacts:0,post_reports:0,subject_reports:0,post_actions:0,generation_actions:0,sanctions:0,usage:0});
  });

  it.each(routes)('rejects null safely after real session admission: $path', async ({path,handler}) => {
    const response = await handler(request(path, 'null')); expect(response.status).toBe(400);
    expect(response.headers.get('cache-control')).toContain('no-store');
    const body = await response.json(); expect(body.error).not.toMatch(/Cannot read|TypeError|migration|undefined/i);
  });

  it.each(routes)('denies unsigned null before parsing or privileged mutation: $path', async ({path,handler}) => {
    const response = await handler(request(path, 'null', false)); expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it.each(routes.flatMap(route => ['[]', '42', '"invalid"', '{'].map(raw => ({ ...route, raw }))))('rejects invalid root $raw after real admission: $path', async ({path,handler,raw}) => {
    const response = await handler(request(path, raw)); expect(response.status).toBe(400);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect((await response.json()).error).not.toMatch(/Cannot read|TypeError|migration|undefined/i);
  });

  it.each(routes.flatMap(route => ['revoked', 'missing', 'expired'].map(state => ({ ...route, state }))))('denies $state authoritative session before null parsing: $path', async ({path,handler,state}) => {
    if (state === 'revoked') await db.query('update public.admin_sessions set revoked_at=greatest(created_at,now()) where session_id=$1', [sessionId]);
    else if (state === 'expired') await db.query("update public.admin_sessions set created_at=now()-interval '2 hours',expires_at=now()-interval '1 second' where session_id=$1", [sessionId]);
    else await db.query('delete from public.admin_sessions where session_id=$1', [sessionId]);
    const response = await handler(request(path, 'null')); expect(response.status).toBe(401);
    expect(response.headers.get('cache-control')).toContain('no-store');
  });

  it.each(routes)('preserves valid mutation, actor binding and duplicate behavior: $path', async ({path,handler}) => {
    const invoke = async (body: Record<string, unknown>) => {
      const response = await handler(request(path, JSON.stringify({ ...body, reviewerId: randomUUID() })));
      expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toContain('no-store'); return response.json();
    };
    if (path.endsWith('/contact')) {
      const id = randomUUID(); contactIds.push(id);
      await db.query("insert into public.contact_messages(id,name,email,subject,message) values($1,'Fixture','fixture@example.invalid','Fixture subject','Fixture body')", [id]);
      const row = async () => (await db.query('select handled_at,handled_by,handled_note from public.contact_messages where id=$1', [id])).rows[0];
      await invoke({ messageId:id,handled:true,note:'Fixture handled' }); const first = await row(); expect(first).toMatchObject({handled_by:reviewerId,handled_note:'Fixture handled'}); expect(first.handled_at).not.toBeNull();
      await invoke({ messageId:id,handled:true,note:'Duplicate note' }); expect(await row()).toEqual(first);
      await invoke({ messageId:id,handled:false }); expect(await row()).toEqual({handled_at:null,handled_by:null,handled_note:null});
    } else if (path.endsWith('/generations')) {
      const id = randomUUID(); generationIds.push(id); expectedActions.generations=2;
      await db.query("insert into public.generations(id,user_id,status,model,category,cost,is_public) values($1,$2,'succeeded','audit-inert','image',0,true)", [id,reviewerId]);
      // The posts that hold the creation (third review of PR 1156): its own post, a post of
      // several on show and one that is private. A removal hides all three, each by the post's
      // own moderation action, and the creation's restore brings all three back, each by its own.
      // Eight post actions: three hides, the own post's restore and second hide around a restore
      // that did not go through, and three restores.
      const ownPost = randomUUID(), groupPost = randomUUID(), privatePost = randomUUID(); postIds.push(ownPost, groupPost, privatePost); expectedActions.posts=8;
      const held = [ownPost, groupPost, privatePost].sort();
      const post = "insert into public.posts(id,user_id,generation_id,visibility,category,source_kind,review_status,post_format,title,body) values($1,$2,$3,$4,'text','external','visible','text','Fixture','Fixture body long enough for public text.')";
      await db.query(post, [ownPost,reviewerId,id,'public']); await db.query(post, [groupPost,reviewerId,null,'public']); await db.query(post, [privatePost,reviewerId,null,'private']);
      for (const postId of [groupPost, privatePost]) await db.query("insert into public.post_media(post_id,media_kind,storage_path,generation_id) values($1,'image',$2,$3)", [postId,`private-posts/${postId}/0/fixture.png`,id]);
      const reviewStatuses = async () => (await db.query('select review_status from public.posts where id=any($1::uuid[])', [held])).rows.map((row) => row.review_status);
      const body = {generationId:id,action:'remove',reason:'Fixture moderation',idempotencyKey:randomUUID()};
      const first = await invoke(body); expect(first).toMatchObject({status:'applied'}); expect([...first.hiddenPostIds].sort()).toEqual(held);
      expect(await reviewStatuses()).toEqual(['hidden','hidden','hidden']);
      // The same request again, and the creation's posts gone over again: nothing left to hide,
      // and no second removal recorded.
      const again = await invoke(body); expect(again).toMatchObject({status:'already_applied'}); expect(again.hiddenPostIds).toBeUndefined();
      // A removal with a new key for a creation that already stands removed is refused, hides nothing, and says where the action for that is.
      const anew = await handler(request(path, JSON.stringify({...body,idempotencyKey:randomUUID()}))); expect(anew.status).toBe(400); expect((await anew.json()).error).toMatch(/already removed by moderation\. Reload the page/);
      const goneOver = await invoke({generationId:id,action:'hide_posts',reason:'Fixture moderation'}); expect(goneOver).toMatchObject({status:'applied'}); expect(goneOver.hiddenPostIds).toBeUndefined();
      expect((await db.query("select count(*)::int as hides from public.admin_post_moderation_actions where post_id=any($1::uuid[]) and action='hide' and idempotency_key like 'creation-removal:'||$2||':%'", [held,id])).rows[0]).toEqual({hides:3});
      // A restore sent with the removal's key: the database answers that key as a removal already
      // made. Nothing is restored, and the own post that came back ahead of it is hidden again.
      const withRemovalKey = await handler(request(path, JSON.stringify({...body,action:'restore'}))); expect(withRemovalKey.status).toBe(400); expect((await withRemovalKey.json()).error).toMatch(/already recorded as a removal/);
      expect(await reviewStatuses()).toEqual(['hidden','hidden','hidden']);
      expect((await db.query('select moderation_removed_at is not null as removed from public.generations where id=$1', [id])).rows[0]).toEqual({removed:true});
      const removed = (await db.query('select moderation_removed_by,is_public from public.generations where id=$1', [id])).rows[0]; expect(removed).toEqual({moderation_removed_by:reviewerId,is_public:false});
      // A post is not restored while it holds the removed creation.
      const restorePost = (postId: string) => postAdminPostModeration(request('/api/admin/moderation/posts', JSON.stringify({postId,action:'restore',reason:'Fixture restore',idempotencyKey:randomUUID()})));
      const refused = await restorePost(groupPost); expect(refused.status).toBe(409); expect((await refused.json()).error).toMatch(/restore the creation/);
      // The creation's restore: its own post first (the database refuses to make a creation public
      // again while its own post is hidden), then the creation, then the rest.
      const restored = await invoke({...body,action:'restore',idempotencyKey:randomUUID()}); expect(restored).toMatchObject({status:'applied'}); expect([...restored.restoredPostIds].sort()).toEqual(held); expect(restored.postsStillHiddenIds).toBeUndefined();
      expect((await db.query('select moderation_removed_at,moderation_removed_by,is_public from public.generations where id=$1', [id])).rows[0]).toEqual({moderation_removed_at:null,moderation_removed_by:null,is_public:true});
      expect(await reviewStatuses()).toEqual(['visible','visible','visible']);
      expect((await db.query("select count(*)::int as restores from public.admin_post_moderation_actions where post_id=any($1::uuid[]) and action='restore' and idempotency_key like 'creation-restore:'||$2||':%'", [held,id])).rows[0]).toEqual({restores:4});
      // The removal replayed with its own key after the restore: the database answers the key as a removal already made, and the creation is not removed.
      const replayed = await handler(request(path, JSON.stringify(body))); expect(replayed.status).toBe(400); expect((await replayed.json()).error).toMatch(/restored again after that removal was recorded/);
      expect(await reviewStatuses()).toEqual(['visible','visible','visible']);
      expect((await db.query('select moderation_removed_at from public.generations where id=$1', [id])).rows[0]).toEqual({moderation_removed_at:null});
    } else if (path.endsWith('/sanctions')) {
      const made = await admin.auth.admin.createUser({email:`admin-moderation-audit-${randomUUID()}@example.invalid`,password:randomUUID()+'aZ7!',email_confirm:true}); expect(made.error).toBeNull(); const id=made.data.user!.id; fixtureUsers.push(id);
      await db.query('update public.profiles set credits=500,promotional_credits=0 where id=$1', [id]); expectedActions.sanctions=2;
      const body = {userId:id,action:'suspend',reason:'Fixture sanction',durationHours:24,idempotencyKey:randomUUID()};
      expect(await invoke(body)).toMatchObject({status:'applied'}); expect(await invoke(body)).toMatchObject({status:'already_applied'});
      expect((await db.query('select banned_until>now() as banned from auth.users where id=$1', [id])).rows[0].banned).toBe(true);
      await invoke({...body,action:'reinstate',idempotencyKey:randomUUID()}); expect((await db.query('select banned_until from auth.users where id=$1', [id])).rows[0].banned_until).toBeNull();
      expect((await db.query('select distinct reviewer_id from public.admin_user_sanctions where user_id=$1', [id])).rows).toEqual([{reviewer_id:reviewerId}]);
    } else if (path.endsWith('/subject-reports')) {
      const id=randomUUID(); subjectReportIds.push(id);
      const made = await admin.auth.admin.createUser({email:`admin-moderation-audit-${randomUUID()}@example.invalid`,password:randomUUID()+'aZ7!',email_confirm:true}); expect(made.error).toBeNull(); const targetId=made.data.user!.id; fixtureUsers.push(targetId);
      await db.query('update public.profiles set credits=500,promotional_credits=0 where id=$1', [targetId]);
      await db.query("insert into public.moderation_reports(id,reporter_user_id,target_type,reported_user_id,reason,source_surface) values($1,$2,'user',$3,'spam','creator-profile')", [id,reviewerId,targetId]);
      const body = {reportId:id,action:'dismiss',note:'Fixture dismissal'}; expect(await invoke(body)).toMatchObject({status:'dismissed'});
      const row = async () => (await db.query('select status,reviewed_at,reviewed_by,resolution_note from public.moderation_reports where id=$1', [id])).rows[0];
      const first=await row(); expect(first).toMatchObject({status:'dismissed',reviewed_by:reviewerId,resolution_note:'Fixture dismissal'});
      expect(await invoke(body)).toMatchObject({status:'already_resolved'}); expect(await row()).toEqual(first);
    } else {
      const id=randomUUID(); postIds.push(id);
      await db.query("insert into public.posts(id,user_id,visibility,category,source_kind,review_status,post_format,title,body) values($1,$2,'public','text','external','visible','text','Fixture','Fixture body long enough for public text.')", [id,reviewerId]);
      if (path.endsWith('/post-reports')) {
        const reportId=randomUUID(); postReportIds.push(reportId); await db.query("insert into public.post_reports(id,post_id,reporter_user_id,reason) values($1,$2,$3,'spam')", [reportId,id,reviewerId]);
        const body={reportId,action:'dismiss',note:'Fixture dismissal'}; expect(await invoke(body)).toMatchObject({status:'dismissed'});
        const row = async () => (await db.query('select status,reviewed_at,reviewed_by,resolution_note from public.post_reports where id=$1', [reportId])).rows[0];
        const first=await row(); expect(first).toMatchObject({status:'dismissed',reviewed_by:reviewerId,resolution_note:'Fixture dismissal'});
        expect(await invoke(body)).toMatchObject({status:'already_resolved'}); expect(await row()).toEqual(first);
      } else {
        expectedActions.posts=2; const body={postId:id,action:'hide',reason:'Fixture moderation',idempotencyKey:randomUUID()};
        await invoke(body); await invoke(body); expect((await db.query('select review_status,reviewed_by from public.posts where id=$1', [id])).rows[0]).toEqual({review_status:'hidden',reviewed_by:reviewerId});
        const refreshes = vi.mocked(invalidateShowcaseFeedAndRefreshEveryPage).mock.calls.length;
        await invoke({...body,action:'restore',idempotencyKey:randomUUID()}); expect((await db.query('select review_status from public.posts where id=$1', [id])).rows[0].review_status).toBe('visible');
        expect(vi.mocked(invalidateShowcaseFeedAndRefreshEveryPage).mock.calls.slice(refreshes)).toEqual([[{postIds:[id]}]]);
      }
    }
  });

  // Fourth review of PR 1156, finding 4, and the deadlock its fix had to avoid. The database does
  // not make a creation public again while its own post is hidden. A post that is down for the
  // removal alone comes back inside the creation's restore. One an operator has ruled on by hand
  // since does not, so that restore is refused in words; and the post's own restore is allowed
  // while its creation is removed, or the two refusals would leave the creation no way back.
  it('restores a removed creation whose own post an operator hid by hand since, once that post is restored', async () => {
    const send = async (handler: (request: Request) => Promise<Response>, path: string, body: Record<string, unknown>) => handler(request(path, JSON.stringify(body)));
    const id = randomUUID(), ownPost = randomUUID(); generationIds.push(id); postIds.push(ownPost); expectedActions = {posts:3,generations:2,sanctions:0};
    await db.query("insert into public.generations(id,user_id,status,model,category,cost,is_public) values($1,$2,'succeeded','audit-inert','image',0,true)", [id,reviewerId]);
    await db.query("insert into public.posts(id,user_id,generation_id,visibility,category,source_kind,review_status,post_format,title,body) values($1,$2,$3,'public','text','external','visible','text','Fixture','Fixture body long enough for public text.')", [ownPost,reviewerId,id]);
    const generations = '/api/admin/moderation/generations', posts = '/api/admin/moderation/posts';

    const removal = await send(postAdminGenerationModeration, generations, {generationId:id,action:'remove',reason:'Fixture moderation',idempotencyKey:randomUUID()});
    expect(removal.status).toBe(200); expect((await removal.json()).hiddenPostIds).toEqual([ownPost]);
    // The operator's own ruling on the post, after the removal hid it.
    expect((await send(postAdminPostModeration, posts, {postId:ownPost,action:'hide',reason:'Fixture hide by hand',idempotencyKey:randomUUID()})).status).toBe(200);

    const refused = await send(postAdminGenerationModeration, generations, {generationId:id,action:'restore',reason:'Fixture restore',idempotencyKey:randomUUID()});
    expect(refused.status).toBe(400); expect((await refused.json()).error).toMatch(/own post is down by a separate moderation decision/);
    expect((await db.query('select moderation_removed_at is not null as removed from public.generations where id=$1', [id])).rows[0]).toEqual({removed:true});
    expect((await db.query('select review_status from public.posts where id=$1', [ownPost])).rows[0]).toEqual({review_status:'hidden'});

    const postBack = await send(postAdminPostModeration, posts, {postId:ownPost,action:'restore',reason:'Fixture restore by hand',idempotencyKey:randomUUID()});
    expect(postBack.status).toBe(200); expect(await postBack.json()).toMatchObject({status:'applied',ownCreationRemoved:true});
    const restored = await send(postAdminGenerationModeration, generations, {generationId:id,action:'restore',reason:'Fixture restore',idempotencyKey:randomUUID()});
    expect(restored.status).toBe(200);
    expect((await db.query('select moderation_removed_at,is_public from public.generations where id=$1', [id])).rows[0]).toEqual({moderation_removed_at:null,is_public:true});
    expect((await db.query('select review_status from public.posts where id=$1', [ownPost])).rows[0]).toEqual({review_status:'visible'});
  });

  // Fourth review, finding 3, and the fifth's note on this test. A post of several hidden for one
  // creation's removal: a report upheld on it afterwards, by the report's own database function,
  // is a ruling on the post. It counts against the post's other creations and keeps the post down
  // when its creations are restored, while a post that is down for the removal alone comes back
  // once every creation it holds stands again.
  it('keeps down a post a report took down, and brings its sibling back once every creation it holds is restored', async () => {
    const send = async (body: Record<string, unknown>) => postAdminGenerationModeration(request('/api/admin/moderation/generations', JSON.stringify(body)));
    const first = randomUUID(), second = randomUUID(), reported = randomUUID(), other = randomUUID(), reportId = randomUUID();
    generationIds.push(first, second); postIds.push(reported, other); postReportIds.push(reportId);
    // Two hides and the sibling's restore; a removal and a restore for each creation.
    expectedActions = {posts:3,generations:4,sanctions:0};
    for (const id of [first, second]) await db.query("insert into public.generations(id,user_id,status,model,category,cost,is_public) values($1,$2,'succeeded','audit-inert','image',0,false)", [id,reviewerId]);
    for (const postId of [reported, other]) {
      await db.query("insert into public.posts(id,user_id,visibility,category,source_kind,review_status,post_format,title,body) values($1,$2,'public','text','external','visible','text','Fixture','Fixture body long enough for public text.')", [postId,reviewerId]);
      for (const [index, generationId] of [first, second].entries()) await db.query("insert into public.post_media(post_id,media_kind,storage_path,generation_id,sort_order) values($1,'image',$2,$3,$4)", [postId,`private-posts/${postId}/${index}/fixture.png`,generationId,index]);
    }
    await db.query("insert into public.post_reports(id,post_id,reporter_user_id,reason) values($1,$2,$3,'spam')", [reportId,reported,reviewerId]);
    const statusOf = async (postId: string) => (await db.query('select review_status from public.posts where id=$1', [postId])).rows[0].review_status;

    // The first creation is removed: both posts are hidden for it.
    const removal = await send({generationId:first,action:'remove',reason:'Fixture moderation',idempotencyKey:randomUUID()});
    expect(removal.status).toBe(200); expect([...(await removal.json()).hiddenPostIds].sort()).toEqual([reported, other].sort());
    const { loadCreationStandingElsewhere } = await import('@/lib/post-creation-items');
    expect((await loadCreationStandingElsewhere(admin, [second])).takenDown.has(second)).toBe(false);
    // The report on one of them is upheld, by the function the report route calls.
    const upheld = await admin.rpc('resolve_post_report_for_ops', {p_report_id:reportId,p_reviewer_id:reviewerId,p_action:'take_down',p_resolution_note:'Fixture take-down'});
    expect(upheld.error).toBeNull(); expect(upheld.data).toMatchObject({status:'taken_down'});
    expect((await loadCreationStandingElsewhere(admin, [second])).takenDown.has(second)).toBe(true);

    // The second creation is removed too (both posts are already down), then restored: the first
    // is still removed, so neither post comes back.
    expect((await send({generationId:second,action:'remove',reason:'Fixture moderation',idempotencyKey:randomUUID()})).status).toBe(200);
    const secondBack = await send({generationId:second,action:'restore',reason:'Fixture restore',idempotencyKey:randomUUID()});
    expect(secondBack.status).toBe(200);
    const afterSecond = await secondBack.json(); expect(afterSecond.restoredPostIds).toBeUndefined(); expect([...afterSecond.postsStillHiddenIds].sort()).toEqual([reported, other].sort());

    // The first is restored: the post that is down for its removal alone comes back, and the one
    // the report took down does not.
    const firstBack = await send({generationId:first,action:'restore',reason:'Fixture restore',idempotencyKey:randomUUID()});
    expect(firstBack.status).toBe(200);
    expect(await firstBack.json()).toMatchObject({restoredPostIds:[other],postsStillHiddenIds:[reported]});
    expect(await statusOf(other)).toBe('visible'); expect(await statusOf(reported)).toBe('hidden');
  });

  // Fifth review, finding 4. A creation an operator removed is not deleted while a post holds its
  // copy (the creator's delete refuses it), so a hide whose creation is gone was for a removal
  // that was undone first. Read as "removed, then deleted", it kept the post down for good.
  it('brings back a post hidden for a creation that was restored and then deleted, once its other creation is restored', async () => {
    const send = async (body: Record<string, unknown>) => postAdminGenerationModeration(request('/api/admin/moderation/generations', JSON.stringify(body)));
    const first = randomUUID(), second = randomUUID(), post = randomUUID();
    generationIds.push(first, second); postIds.push(post);
    // The deleted creation's audit rows go with it: only the second creation's two are counted.
    expectedActions = {posts:2,generations:2,sanctions:0};
    for (const id of [first, second]) await db.query("insert into public.generations(id,user_id,status,model,category,cost,is_public) values($1,$2,'succeeded','audit-inert','image',0,false)", [id,reviewerId]);
    await db.query("insert into public.posts(id,user_id,visibility,category,source_kind,review_status,post_format,title,body) values($1,$2,'public','text','external','visible','text','Fixture','Fixture body long enough for public text.')", [post,reviewerId]);
    for (const [index, generationId] of [first, second].entries()) await db.query("insert into public.post_media(post_id,media_kind,storage_path,generation_id,sort_order) values($1,'image',$2,$3,$4)", [post,`private-posts/${post}/${index}/fixture.png`,generationId,index]);
    const status = async () => (await db.query('select review_status from public.posts where id=$1', [post])).rows[0].review_status;

    expect((await send({generationId:first,action:'remove',reason:'Fixture moderation',idempotencyKey:randomUUID()})).status).toBe(200);
    expect((await send({generationId:second,action:'remove',reason:'Fixture moderation',idempotencyKey:randomUUID()})).status).toBe(200);
    // The first is restored: the post stays down for the second.
    const firstBack = await send({generationId:first,action:'restore',reason:'Fixture restore',idempotencyKey:randomUUID()});
    expect(firstBack.status).toBe(200); expect((await firstBack.json()).postsStillHiddenIds).toEqual([post]);
    expect(await status()).toBe('hidden');
    // Its creator deletes the first, which is theirs to delete now that it is restored.
    await db.query('delete from public.generations where id=$1', [first]);
    const secondBack = await send({generationId:second,action:'restore',reason:'Fixture restore',idempotencyKey:randomUUID()});
    expect(secondBack.status).toBe(200); expect(await secondBack.json()).toMatchObject({restoredPostIds:[post]});
    expect(await status()).toBe('visible');
  });

  // Fifth review, finding 1, through the creator's real delete. A post of several loses its link
  // to a creation when the creation is deleted and keeps its copy of the file. A second creation
  // of the post, removed while the post was already down, left no mark on the post: once its
  // creator deleted it, the post came back on show with the removed picture when the first was
  // restored. The delete is refused while a post holds the removed creation's copy.
  it('does not let a removed creation be deleted while a post holds its copy, so the post stays down', async () => {
    const send = async (body: Record<string, unknown>) => postAdminGenerationModeration(request('/api/admin/moderation/generations', JSON.stringify(body)));
    const { deleteOwnerGenerationForRoute } = await import('@/lib/generation-delete-service');
    const deleteAsCreator = (generationId: string) => deleteOwnerGenerationForRoute({
      createAdminSupabase: () => admin,
      createUserSupabase: () => admin,
      generationId,
      invalidateShowcaseFeedCache: vi.fn(),
      requireIdentity: (async () => ({ ok: true, identity: { userId: reviewerId } })) as never,
      request: new Request(`http://127.0.0.1/api/generations/${generationId}`, { method: 'DELETE' }),
    });
    const first = randomUUID(), second = randomUUID(), post = randomUUID();
    generationIds.push(first, second); postIds.push(post);
    // The post is deleted at the end and its audit rows go with it, as the second creation's do.
    expectedActions = {posts:0,generations:2,sanctions:0};
    for (const id of [first, second]) await db.query("insert into public.generations(id,user_id,status,model,category,cost,is_public) values($1,$2,'succeeded','audit-inert','image',0,false)", [id,reviewerId]);
    await db.query("insert into public.posts(id,user_id,visibility,category,source_kind,review_status,post_format,title,body) values($1,$2,'public','text','external','visible','text','Fixture','Fixture body long enough for public text.')", [post,reviewerId]);
    for (const [index, generationId] of [first, second].entries()) await db.query("insert into public.post_media(post_id,media_kind,storage_path,generation_id,sort_order) values($1,'image',$2,$3,$4)", [post,`private-posts/${post}/${index}/fixture.png`,generationId,index]);

    expect((await send({generationId:first,action:'remove',reason:'Fixture moderation',idempotencyKey:randomUUID()})).status).toBe(200);
    // The post is already down when the second is removed: that removal writes nothing on it.
    const secondRemoval = await send({generationId:second,action:'remove',reason:'Fixture moderation',idempotencyKey:randomUUID()});
    expect(secondRemoval.status).toBe(200); expect((await secondRemoval.json()).hiddenPostIds).toBeUndefined();

    expect(await deleteAsCreator(second)).toMatchObject({ok:false,status:409,body:{code:'CREATION_REMOVED_STILL_IN_POST'}});
    expect((await db.query('select count(*)::int as kept from public.generations where id=$1', [second])).rows[0]).toEqual({kept:1});

    const firstBack = await send({generationId:first,action:'restore',reason:'Fixture restore',idempotencyKey:randomUUID()});
    expect(firstBack.status).toBe(200); expect(await firstBack.json()).toMatchObject({postsStillHiddenIds:[post]});
    expect((await db.query('select review_status from public.posts where id=$1', [post])).rows[0]).toEqual({review_status:'hidden'});

    // With the post gone, the removed creation is its creator's to delete. The post goes by the
    // creator's own delete (sixth review, minor note 6): it is what the refusal sends them to.
    const { deleteOwnerPostForRoute } = await import('@/lib/post-delete-service');
    expect(await deleteOwnerPostForRoute({ adminSupabase: admin, ownerUserId: reviewerId, postId: post, removeQueuedPublicCopies: (async () => undefined) as never }))
      .toMatchObject({ok:true,body:{deleted:true}});
    expect((await db.query('select count(*)::int as kept from public.posts where id=$1', [post])).rows[0]).toEqual({kept:0});
    expect(await deleteAsCreator(second)).toMatchObject({ok:true,body:{deleted:true}});
    expect((await db.query('select count(*)::int as kept from public.generations where id=$1', [second])).rows[0]).toEqual({kept:0});
  });

  // Sixth review, finding 1. A post people unlocked is never deleted: the creator's delete leaves
  // a tombstone that still names its creations, and the database refuses the hard delete. So the
  // removed creation in it stays, and "Delete that post first" asked the creator, for good, for
  // what they had already done. The creation is still kept (letting it go would cut the link a
  // later restore of the tombstone depends on), and the refusal now says that it is kept.
  it('keeps a removed creation whose post is a tombstone people unlocked, and says so', async () => {
    const send = async (body: Record<string, unknown>) => postAdminGenerationModeration(request('/api/admin/moderation/generations', JSON.stringify(body)));
    const { deleteOwnerGenerationForRoute } = await import('@/lib/generation-delete-service');
    const { deleteOwnerPostForRoute } = await import('@/lib/post-delete-service');
    const deleteAsCreator = (generationId: string) => deleteOwnerGenerationForRoute({
      createAdminSupabase: () => admin,
      createUserSupabase: () => admin,
      generationId,
      invalidateShowcaseFeedCache: vi.fn(),
      requireIdentity: (async () => ({ ok: true, identity: { userId: reviewerId } })) as never,
      request: new Request(`http://127.0.0.1/api/generations/${generationId}`, { method: 'DELETE' }),
    });
    const deletePostAsCreator = (postId: string, forceDelete = false) => deleteOwnerPostForRoute({
      adminSupabase: admin, ownerUserId: reviewerId, postId, forceDelete, removeQueuedPublicCopies: (async () => undefined) as never,
    });
    const buyer = await admin.auth.admin.createUser({ email: `admin-moderation-audit-${randomUUID()}@example.invalid`, password: randomUUID()+'aZ7!', email_confirm: true });
    expect(buyer.error).toBeNull(); const buyerId = buyer.data.user!.id; fixtureUsers.push(buyerId);
    await db.query('update public.profiles set credits=500,promotional_credits=0 where id=$1', [buyerId]);

    const first = randomUUID(), second = randomUUID(), post = randomUUID(), bundle = randomUUID();
    generationIds.push(first, second); postIds.push(post);
    // The removal, and the one hide it made of the post, which stays as a tombstone.
    expectedActions = {posts:1,generations:1,sanctions:0};
    for (const id of [first, second]) await db.query("insert into public.generations(id,user_id,status,model,category,cost,is_public) values($1,$2,'succeeded','audit-inert','image',0,false)", [id,reviewerId]);
    await db.query("insert into public.posts(id,user_id,visibility,category,source_kind,review_status,post_format,title,body) values($1,$2,'public','text','external','visible','text','Fixture','Fixture body long enough for public text.')", [post,reviewerId]);
    for (const [index, generationId] of [first, second].entries()) await db.query("insert into public.post_media(post_id,media_kind,storage_path,generation_id,sort_order) values($1,'image',$2,$3,$4)", [post,`private-posts/${post}/${index}/fixture.png`,generationId,index]);
    await db.query("insert into public.post_resource_bundles(id,post_id,owner_user_id,access_mode,status,title,prompt_text) values($1,$2,$3,'free','published','Recipe','The exact prompt')", [bundle,post,reviewerId]);
    const unlock = await admin.rpc('unlock_free_post_resource_bundle', { p_buyer_user_id: buyerId, p_post_id: post, p_order_reference: `fixture-${randomUUID()}`, p_payment_reference: `fixture-${randomUUID()}` });
    expect(unlock.error).toBeNull();
    expect((await db.query('select count(*)::int as unlocks from public.post_resource_bundle_purchases where bundle_id=$1', [bundle])).rows[0]).toEqual({unlocks:1});

    const removal = await send({generationId:first,action:'remove',reason:'Fixture moderation',idempotencyKey:randomUUID()});
    expect(removal.status).toBe(200); expect((await removal.json()).hiddenPostIds).toEqual([post]);
    // While the post is one the creator can still delete, they are told to delete it.
    expect(await deleteAsCreator(first)).toMatchObject({ok:false,status:409,body:{code:'CREATION_REMOVED_STILL_IN_POST'}});

    // Their delete of an unlocked post asks first, then leaves a tombstone.
    expect(await deletePostAsCreator(post)).toMatchObject({ok:false,status:409});
    expect(await deletePostAsCreator(post, true)).toMatchObject({ok:true,body:{deleted:true,tombstoned:true}});
    expect((await db.query('select tombstoned_at is not null as tombstoned, review_status, visibility from public.posts where id=$1', [post])).rows[0])
      .toEqual({tombstoned:true,review_status:'hidden',visibility:'private'});
    expect((await db.query('select count(*)::int as linked from public.post_media where post_id=$1 and generation_id is not null', [post])).rows[0]).toEqual({linked:2});

    // Nothing is left for the creator to delete first, and the refusal no longer asks for it.
    expect(await deleteAsCreator(first)).toMatchObject({
      ok:false,status:409,
      body:{code:'CREATION_REMOVED_POST_KEPT',error:'This creation was removed by moderation and cannot be deleted: the post it is in is kept for the people who unlocked it.'},
    });
    expect((await db.query('select count(*)::int as kept from public.generations where id=$1', [first])).rows[0]).toEqual({kept:1});
    // A creation of the same post that is not removed is deleted as before.
    expect(await deleteAsCreator(second)).toMatchObject({ok:true,body:{deleted:true}});
    await db.query('delete from public.post_deletion_audits where owner_user_id=any($1::uuid[])', [fixtureUsers]).catch(() => undefined);
  });
});
