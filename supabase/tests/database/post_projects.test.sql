-- Projects (20261223065155): up to 50 of a creator's own creations under an optional final cut, in
-- one post. The five-item cap still holds for every other post, save_post_project is the one
-- writer of a project's rows, and an unlock has room for all of them.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(49);

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data, created_at)
select
  ('ad10000' || n || '-0000-4000-8000-000000000001')::uuid, 'projects-' || n || '@example.invalid',
  'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, now() - interval '30 days'
from generate_series(1, 2) as n;

insert into public.generations (id, user_id, prediction_id, status, cost, category, model, output_url, is_public)
select
  ('ad200000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid,
  'ad100001-0000-4000-8000-000000000001'::uuid,
  'projects-' || n, 'succeeded', 1, 'video', 'test',
  'generated_videos/ad100001-0000-4000-8000-000000000001/' || n || '.mp4', false
from generate_series(1, 51) as n;

-- As the publish makes one: a private post with no rows yet. The second is an ordinary gallery.
insert into public.posts (id, user_id, visibility, category, source_kind, post_format, title, showcase_asset_path)
select
  ('ad300000-0000-4000-8000-00000000000' || n)::uuid, 'ad100001-0000-4000-8000-000000000001'::uuid,
  'private', 'image', 'magicbooklet', 'media', 'Project ' || n,
  'private-posts/ad300000-0000-4000-8000-00000000000' || n || '/0/a.jpg'
from generate_series(1, 3) as n;

insert into public.post_media (post_id, media_key, storage_path, media_kind, sort_order)
values ('ad300000-0000-4000-8000-000000000002', 'media-1', 'private-posts/ad300000-0000-4000-8000-000000000002/0/a.jpg', 'image', 0);

create function pg_temp.shot(n integer, title text default null) returns jsonb language sql as $$
  select jsonb_build_object(
    'projectRole', 'shot', 'mediaKey', 'shot-' || n, 'shotTitle', title,
    'generationId', 'ad200000-0000-4000-8000-' || lpad(n::text, 12, '0'),
    'storagePath', 'private-posts/ad300000-0000-4000-8000-000000000001/shot-' || n || '/' || n || '.mp4',
    'mediaKind', 'video', 'contentType', 'video/mp4', 'originalName', n || '.mp4', 'width', 1280, 'height', 720)
$$;
create function pg_temp.final_cut() returns jsonb language sql as $$
  select jsonb_build_object('projectRole', 'final_cut', 'mediaKey', 'final-cut-1', 'mediaKind', 'image',
    'storagePath', 'private-posts/ad300000-0000-4000-8000-000000000001/final-cut-1/film.jpg', 'contentType', 'image/jpeg')
$$;
create function pg_temp.kept(key text, title text default null) returns jsonb language sql as $$
  select jsonb_build_object('id', id, 'projectRole', project_role, 'shotTitle', title)
  from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001' and media_key = key
$$;
create function pg_temp.save(items jsonb, base uuid[] default null, post integer default 1, owner integer default 1)
returns void language sql as $$
  select public.save_post_project(
    ('ad300000-0000-4000-8000-00000000000' || post)::uuid,
    ('ad10000' || owner || '-0000-4000-8000-000000000001')::uuid, items, base)
$$;
create function pg_temp.stands() returns text language sql as $$
  select string_agg(media_key || coalesce(':' || shot_title, ''), ' ' order by sort_order)
  from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001'
$$;

-- The cap, on the table itself.
select throws_ok(
  $$insert into public.post_media (post_id, media_key, storage_path, media_kind, sort_order)
    values ('ad300000-0000-4000-8000-000000000002', 'media-6', 'private-posts/x/6.jpg', 'image', 5)$$,
  '23514', null, 'an ordinary post still ends at five items');
select throws_ok(
  $$insert into public.post_media (post_id, media_key, storage_path, media_kind, sort_order, shot_title)
    values ('ad300000-0000-4000-8000-000000000002', 'media-2', 'private-posts/x/2.jpg', 'image', 1, 'Named')$$,
  '23514', null, 'and names no shot');
select throws_ok(
  $$update public.post_media set project_role = 'poster' where media_key = 'media-1' and post_id = 'ad300000-0000-4000-8000-000000000002'$$,
  '23514', null, 'a role is one of the two');
select is(
  (select pg_get_constraintdef(oid) from pg_constraint where conname = 'post_resource_purchase_media_sort_order_check'),
  'CHECK (((sort_order >= 0) AND (sort_order <= 50)))', 'an unlock has room for a final cut and 50 shots');
select is(
  (select count(*)::integer from pg_constraint where contype = 'c'
    and conrelid in ('public.post_media'::regclass, 'public.post_resource_purchase_media'::regclass)
    and pg_get_constraintdef(oid) like '%sort_order%'),
  2, 'the first, unnamed checks are gone');

-- A new project.
select lives_ok($$select pg_temp.save(jsonb_build_array(pg_temp.final_cut(), pg_temp.shot(1, ' The beach '), pg_temp.shot(2), pg_temp.shot(3)))$$, 'a project is written whole');
select is(pg_temp.stands(), 'final-cut-1 shot-1:The beach shot-2 shot-3', 'in order, its titles trimmed');
select is((select is_project from public.posts where id = 'ad300000-0000-4000-8000-000000000001'), true, 'the post is a project');
select is((select category || ' ' || showcase_asset_path from public.posts where id = 'ad300000-0000-4000-8000-000000000001'),
  'image private-posts/ad300000-0000-4000-8000-000000000001/final-cut-1/film.jpg', 'its cover is the final cut');
select is((select string_agg(rendition_status, ' ' order by sort_order) from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001'),
  'skipped pending pending pending', 'a clip waits for its feed copy and a picture for none');
select is((select is_project from public.posts where id = 'ad300000-0000-4000-8000-000000000002'), false, 'no other post is');

create temp table before_edit as select id, media_key, generation_id from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001';

-- An edit: the final cut goes, two shots swap, one is renamed, one leaves and one arrives.
select lives_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('shot-3'), pg_temp.kept('shot-1', 'The spar'), pg_temp.shot(4)),
  (select array_agg(id) from before_edit))$$, 'a project is edited whole');
select is(pg_temp.stands(), 'shot-3 shot-1:The spar shot-4', 'the shots stand as sent');
select is((select string_agg(sort_order::text, ' ' order by sort_order) from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001'), '0 1 2', 'with no gap and nothing parked');
select is(
  (select count(*)::integer from before_edit join public.post_media as media using (id, media_key, generation_id)), 2,
  'a kept shot keeps its row');
select is((select count(*)::integer from public.post_media_object_cleanup where storage_path like 'private-posts/ad300000-0000-4000-8000-000000000001/%'), 2,
  'the files of what left are queued');
select is((select category || ' ' || showcase_asset_path from public.posts where id = 'ad300000-0000-4000-8000-000000000001'),
  'video private-posts/ad300000-0000-4000-8000-000000000001/shot-3/3.mp4', 'with no final cut the first shot is the cover');

-- An editor that read the project before that edit.
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('shot-3')), (select array_agg(id) from before_edit))$$,
  'P0001', 'PROJECT_CHANGED', 'a save made from an older read is refused');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('shot-3')), array[(pg_temp.kept('shot-3')->>'id')::uuid])$$,
  'P0001', 'PROJECT_CHANGED', 'so is one that never saw a shot');
select throws_ok($$select pg_temp.save(jsonb_build_array((select jsonb_build_object('id', id, 'projectRole', 'shot') from before_edit where media_key = 'shot-2')))$$,
  'P0001', 'PROJECT_CHANGED', 'and one that keeps a shot already gone');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('shot-3'), pg_temp.kept('shot-3')))$$,
  'P0001', 'PROJECT_CHANGED', 'a shot is kept once');
select is(pg_temp.stands(), 'shot-3 shot-1:The spar shot-4', 'and a refused save changes nothing');

-- What a save answers is what the next one is based on.
create temp table answered as select media_ids from public.save_post_project(
  'ad300000-0000-4000-8000-000000000001', 'ad100001-0000-4000-8000-000000000001',
  jsonb_build_array(pg_temp.kept('shot-1', 'The spar'), pg_temp.kept('shot-4'), pg_temp.kept('shot-3')));
select is((select media_ids from answered),
  (select array_agg(id order by sort_order) from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001'),
  'a save answers its rows as they stand, in order');

-- A save whose new shots were read as a private project's, against one opened up in the meantime.
create function pg_temp.save_while_private(p_items jsonb) returns uuid language sql as $$
  select post_id from public.save_post_project(
    'ad300000-0000-4000-8000-000000000001', 'ad100001-0000-4000-8000-000000000001', p_items, p_only_while_private => true)
$$;
update public.posts set visibility = 'private' where id = 'ad300000-0000-4000-8000-000000000001';
select lives_ok($$select pg_temp.save_while_private(jsonb_build_array(pg_temp.kept('shot-1', 'The spar'), pg_temp.kept('shot-4'), pg_temp.kept('shot-3')))$$,
  'a private project takes it');
update public.posts set visibility = 'unlisted' where id = 'ad300000-0000-4000-8000-000000000001';
select throws_ok($$select pg_temp.save_while_private(jsonb_build_array(pg_temp.kept('shot-4')))$$,
  'P0001', 'PROJECT_CHANGED', 'one shared by link does not');
update public.posts set visibility = 'public' where id = 'ad300000-0000-4000-8000-000000000001';
select throws_ok($$select pg_temp.save_while_private(jsonb_build_array(pg_temp.kept('shot-4')))$$,
  'P0001', 'PROJECT_CHANGED', 'nor a public one');
select is(pg_temp.stands(), 'shot-1:The spar shot-4 shot-3', 'and both stand as they were');

-- What a project is.
select throws_ok($$select pg_temp.save('[]'::jsonb)$$, '22023', null, 'never empty');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.final_cut()))$$, '22023', null, 'never a final cut alone');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.shot(5), pg_temp.final_cut()))$$, '22023', null, 'the final cut comes first');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.final_cut(), pg_temp.final_cut(), pg_temp.shot(5)))$$, '22023', null, 'and there is one');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.shot(5) - 'projectRole'))$$, '22023', null, 'every item says what it is');
select throws_ok($$select pg_temp.save((select jsonb_agg(pg_temp.shot(n)) from generate_series(1, 51) as n))$$, '22023', null, 'at most 50 shots');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.shot(5, repeat('a', 81))))$$, '23514', null, 'a title of 80 characters');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.final_cut() || jsonb_build_object('generationId', 'ad200000-0000-4000-8000-000000000005'), pg_temp.shot(6)))$$,
  '23514', null, 'a final cut is an upload, never a creation');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('shot-1'), pg_temp.shot(3)))$$, '22023', null, 'a new file takes a new key');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('shot-1'), pg_temp.shot(1) || '{"mediaKey":"shot-1b"}'))$$, '23505', null, 'a creation is in a project once');

-- Whose it is.
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.shot(5)), null, 2)$$, 'P0001', 'PROJECT_NOT_FOUND', 'an ordinary post is never made one');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.shot(5)), null, 1, 2)$$, 'P0001', 'PROJECT_NOT_FOUND', 'nobody else''s project is written');
update public.posts set tombstoned_at = now() where id = 'ad300000-0000-4000-8000-000000000003';
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.shot(5)), null, 3)$$, 'P0001', 'PROJECT_NOT_FOUND', 'nor a deleted one');

-- The largest project there is.
select lives_ok($$select pg_temp.save((select jsonb_build_array(pg_temp.final_cut() || '{"mediaKey":"final-cut-2"}')
  || jsonb_agg(pg_temp.shot(n) || jsonb_build_object('mediaKey', 'full-' || n) order by n desc) from generate_series(1, 50) as n))$$, 'a final cut and 50 shots fit');
select lives_ok($$select pg_temp.save((select jsonb_agg(jsonb_build_object('id', id, 'projectRole', project_role) order by project_role, sort_order desc)
  from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001'))$$, 'and can be turned round');

-- The feed copies: the cover's first, then whatever is published after the project, then its shots.
select lives_ok($$select pg_temp.save((select jsonb_build_array(pg_temp.final_cut() || '{"mediaKey":"final-cut-3","mediaKind":"video","contentType":"video/mp4"}')
  || jsonb_agg(pg_temp.shot(n) || jsonb_build_object('mediaKey', 'queued-' || n) order by n) from generate_series(1, 3) as n))$$, 'a cut and three shots are saved');
insert into public.posts (id, user_id, visibility, category, source_kind, post_format, showcase_asset_path)
values ('ad300000-0000-4000-8000-000000000004', 'ad100001-0000-4000-8000-000000000001', 'public', 'video', 'manual', 'media', 'private-posts/ad300000-0000-4000-8000-000000000004/later.mp4');
insert into public.post_media (post_id, media_key, storage_path, media_kind, content_type, sort_order, rendition_status, created_at)
values ('ad300000-0000-4000-8000-000000000004', 'later', 'private-posts/ad300000-0000-4000-8000-000000000004/later.mp4', 'video', 'video/mp4', 0, 'pending', now() + interval '1 minute');
create temp table claimed as
select media.media_key, claim.position
from public.claim_media_rendition_repairs(50, 268435456, 'projects-queue', 300, 3)
  with ordinality as claim(id, storage_path, content_type, rendition_attempt_count, source_bytes, teaser_storage_path, duration_seconds, position)
join public.post_media as media on media.id = claim.id
where media.post_id in ('ad300000-0000-4000-8000-000000000001', 'ad300000-0000-4000-8000-000000000004');
select is((select string_agg(media_key, ' ' order by position) filter (where media_key not like 'queued-%') from claimed),
  'final-cut-3 later', 'the cover and a later clip are handed over in the order they came');
select ok((select min(position) filter (where media_key like 'queued-%') > max(position) filter (where media_key not like 'queued-%') from claimed)
  and (select count(*) = 3 from claimed where media_key like 'queued-%'), 'and the project''s shots after both');
-- A shot that comes to lead the project moves up.
update public.post_media set rendition_status = 'pending', rendition_attempt_count = 0, rendition_locked_at = null, rendition_locked_by = null
where post_id in ('ad300000-0000-4000-8000-000000000001', 'ad300000-0000-4000-8000-000000000004');
select lives_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('queued-2'), pg_temp.kept('queued-1')))$$, 'the cut and a shot leave');
select is((
  select array_agg(media.media_key order by claim.position)
  from public.claim_media_rendition_repairs(50, 268435456, 'projects-queue-2', 300, 3)
    with ordinality as claim(id, storage_path, content_type, rendition_attempt_count, source_bytes, teaser_storage_path, duration_seconds, position)
  join public.post_media as media on media.id = claim.id
  where media.post_id in ('ad300000-0000-4000-8000-000000000001', 'ad300000-0000-4000-8000-000000000004')
), array['queued-2', 'later', 'queued-1'], 'the shot that leads now goes with the covers');

select ok(not has_function_privilege('anon', 'public.save_post_project(uuid, uuid, jsonb, uuid[], jsonb, boolean, jsonb, boolean)', 'execute')
  and not has_function_privilege('authenticated', 'public.save_post_project(uuid, uuid, jsonb, uuid[], jsonb, boolean, jsonb, boolean)', 'execute'),
  'no client role writes a project');
select ok(has_function_privilege('service_role', 'public.save_post_project(uuid, uuid, jsonb, uuid[], jsonb, boolean, jsonb, boolean)', 'execute'), 'the server does');

select * from finish();
rollback;
