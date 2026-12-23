-- Projects (20261223065155): up to 50 of a creator's own creations under an optional final cut, in
-- one post. The five-item cap still holds for every other post, save_post_project is the one
-- writer of a project's rows, and an unlock has room for all of them.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(89);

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
create function pg_temp.save(items jsonb, base jsonb default null, post integer default 1, owner integer default 1, patch jsonb default '{}')
returns void language sql as $$
  select public.save_post_project(
    ('ad300000-0000-4000-8000-00000000000' || post)::uuid,
    ('ad10000' || owner || '-0000-4000-8000-000000000001')::uuid, items, base, patch)
$$;
-- The project as it is read and checked, which a save is made from, and as it is sent back unchanged.
create function pg_temp.read() returns jsonb language sql as $$
  select jsonb_build_object('visibility', visibility, 'title', title, 'description', description, 'body', body, 'items', (
    select jsonb_agg(jsonb_build_object('id', media.id, 'title', media.shot_title) order by media.sort_order)
    from public.post_media as media where media.post_id = project.id))
  from public.posts as project where id = 'ad300000-0000-4000-8000-000000000001'
$$;
create function pg_temp.unchanged() returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('id', id, 'projectRole', project_role, 'shotTitle', shot_title) order by sort_order)
  from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001'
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

-- A new project, on a post that still names an address from before its files were its own.
update public.posts set output_url = 'https://example.invalid/old.jpg' where id = 'ad300000-0000-4000-8000-000000000001';
select lives_ok($$select pg_temp.save(jsonb_build_array(pg_temp.final_cut(), pg_temp.shot(1, ' The beach '), pg_temp.shot(2), pg_temp.shot(3)))$$, 'a project is written whole');
select is(pg_temp.stands(), 'final-cut-1 shot-1:The beach shot-2 shot-3', 'in order, its titles trimmed');
select is((select is_project from public.posts where id = 'ad300000-0000-4000-8000-000000000001'), true, 'the post is a project');
select is((select category || ' ' || showcase_asset_path || ' ' || coalesce(output_url, 'and no other address') from public.posts where id = 'ad300000-0000-4000-8000-000000000001'),
  'image private-posts/ad300000-0000-4000-8000-000000000001/final-cut-1/film.jpg and no other address', 'its cover is the final cut');
select is((select string_agg(rendition_status, ' ' order by sort_order) from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001'),
  'skipped pending pending pending', 'a clip waits for its feed copy and a picture for none');
select is((select is_project from public.posts where id = 'ad300000-0000-4000-8000-000000000002'), false, 'no other post is');

create temp table before_edit as select id, media_key, generation_id from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001';
create temp table read_before_edit as select pg_temp.read() as base;
-- What the sweeps have made of a shot by then.
update public.post_media set
  preview_storage_path = 'private-posts/ad300000-0000-4000-8000-000000000001/shot-1/1.preview.webp', preview_status = 'ready',
  rendition_storage_path = 'private-posts/ad300000-0000-4000-8000-000000000001/shot-1/1.rendition.mp4', rendition_status = 'ready'
where post_id = 'ad300000-0000-4000-8000-000000000001' and media_key = 'shot-1';

-- An edit: the final cut goes, two shots swap, one is renamed, one leaves and one arrives.
select lives_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('shot-3'), pg_temp.kept('shot-1', 'The spar'), pg_temp.shot(4)
    || '{"previewStoragePath":"private-posts/ad300000-0000-4000-8000-000000000001/shot-4/4.preview.webp","previewStatus":"failed","displayStoragePath":"private-posts/ad300000-0000-4000-8000-000000000001/shot-4/4.display.webp",
      "previewThumbhash":"hash","previewAttemptCount":2,"previewError":"too dark","previewGeneratedAt":"2026-12-23T10:00:00Z","durationSeconds":7.5}'),
  (select base from read_before_edit), patch => '{"title":"Renamed","body":"The story.","post_format":"mixed"}')$$, 'a project is edited whole');
select is((select title || ' | ' || body || ' | ' || post_format from public.posts where id = 'ad300000-0000-4000-8000-000000000001'),
  'Renamed | The story. | mixed', 'its words with it');
select is(
  (select concat_ws(' ', preview_status, rendition_status, split_part(rendition_storage_path, '/', 4)) from public.post_media
    where post_id = 'ad300000-0000-4000-8000-000000000001' and media_key = 'shot-1'),
  'ready ready 1.rendition.mp4', 'a kept shot keeps its preview and its feed copy');
select is(
  (select concat_ws(' ', width, height, round(duration_seconds, 1), original_name, content_type, split_part(preview_storage_path, '/', 4), split_part(display_storage_path, '/', 4),
      preview_status, preview_attempt_count, preview_error, preview_thumbhash, preview_generated_at at time zone 'utc')
    from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001' and media_key = 'shot-4'),
  '1280 720 7.5 4.mp4 video/mp4 4.preview.webp 4.display.webp failed 2 too dark hash 2026-12-23 10:00:00', 'and a new one comes with its own');
select is(pg_temp.stands(), 'shot-3 shot-1:The spar shot-4', 'the shots stand as sent');
select is((select string_agg(sort_order::text, ' ' order by sort_order) from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001'), '0 1 2', 'with no gap and nothing parked');
select is(
  (select count(*)::integer from before_edit join public.post_media as media using (id, media_key, generation_id)), 2,
  'a kept shot keeps its row');
select is((select count(*)::integer from public.post_media_object_cleanup where storage_path like 'private-posts/ad300000-0000-4000-8000-000000000001/%'), 2,
  'the files of what left are queued');
select is((select category || ' ' || showcase_asset_path from public.posts where id = 'ad300000-0000-4000-8000-000000000001'),
  'video private-posts/ad300000-0000-4000-8000-000000000001/shot-3/3.mp4', 'with no final cut the first shot is the cover');

-- An editor that read the project before that edit, or read less, or other names and another order.
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('shot-3')), (select base from read_before_edit))$$,
  'P0001', 'PROJECT_CHANGED', 'a save made from an older read is refused');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('shot-3')), jsonb_set(pg_temp.read(), '{items}', jsonb_build_array(pg_temp.read()->'items'->0)))$$,
  'P0001', 'PROJECT_CHANGED', 'so is one that never saw a shot');
select throws_ok($$select pg_temp.save(pg_temp.unchanged(), jsonb_set(pg_temp.read(), '{items,1,title}', '"The beach"'))$$,
  'P0001', 'PROJECT_CHANGED', 'one that read a shot under its old name');
select throws_ok($$select pg_temp.save(pg_temp.unchanged(), jsonb_set(pg_temp.read(), '{items}',
    jsonb_build_array(pg_temp.read()->'items'->1, pg_temp.read()->'items'->0, pg_temp.read()->'items'->2)))$$,
  'P0001', 'PROJECT_CHANGED', 'and one that read them in another order');
select throws_ok($$select pg_temp.save(jsonb_build_array((select jsonb_build_object('id', id, 'projectRole', 'shot') from before_edit where media_key = 'shot-2')))$$,
  'P0001', 'PROJECT_CHANGED', 'a shot already gone is not kept');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('shot-3'), pg_temp.kept('shot-3')))$$,
  'P0001', 'PROJECT_CHANGED', 'a shot is kept once');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('shot-3') || '{"projectRole":"final_cut"}', pg_temp.kept('shot-1')))$$,
  'P0001', 'PROJECT_CHANGED', 'and as what it is');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('shot-3'),
    (select jsonb_build_object('id', id, 'projectRole', 'shot') from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000002')))$$,
  'P0001', 'PROJECT_CHANGED', 'another post''s item is not its own');
insert into public.posts (id, user_id, visibility, category, source_kind, post_format, title, showcase_asset_path, is_project)
values ('ad300000-0000-4000-8000-000000000006', 'ad100001-0000-4000-8000-000000000001', 'private', 'image', 'magicbooklet', 'media', 'Another project',
  'private-posts/ad300000-0000-4000-8000-000000000006/0/a.jpg', true);
insert into public.post_media (id, post_id, media_key, storage_path, media_kind, sort_order, project_role)
values ('ad400000-0000-4000-8000-000000000001', 'ad300000-0000-4000-8000-000000000006', 'shot-1', 'private-posts/ad300000-0000-4000-8000-000000000006/0/a.jpg', 'image', 0, 'shot');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('shot-3'), '{"id":"ad400000-0000-4000-8000-000000000001","projectRole":"shot"}'::jsonb))$$,
  'P0001', 'PROJECT_CHANGED', 'nor is a shot of the creator''s other project');
select is(pg_temp.stands(), 'shot-3 shot-1:The spar shot-4', 'and a refused save changes nothing');
select is((select title from public.posts where id = 'ad300000-0000-4000-8000-000000000001'), 'Renamed', 'its words neither');

-- A change of the words alone, on a mature project a viewer has revealed.
create temp table rows_before as select id, xmin::text as version from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001';
update public.posts set is_nsfw = true where id = 'ad300000-0000-4000-8000-000000000001';
insert into public.nsfw_post_reveals (user_id, post_id, revision, expires_at)
select 'ad100002-0000-4000-8000-000000000001', id, nsfw_revision, now() + interval '1 day' from public.posts where id = 'ad300000-0000-4000-8000-000000000001';
select lives_ok($$select pg_temp.save(pg_temp.unchanged(), pg_temp.read(), patch => '{"title":"Named again"}')$$, 'the words are saved alone');
select is((select count(*)::integer from rows_before join public.post_media as media on media.id = rows_before.id and media.xmin::text = rows_before.version),
  3, 'no row of the project is written for them');
select is((select count(*)::integer from public.nsfw_post_reveals where post_id = 'ad300000-0000-4000-8000-000000000001'), 1, 'and it stays revealed');
update public.posts set is_nsfw = false where id = 'ad300000-0000-4000-8000-000000000001';

-- What a save answers is what the next one is based on.
create temp table answered as select media_ids from public.save_post_project(
  'ad300000-0000-4000-8000-000000000001', 'ad100001-0000-4000-8000-000000000001',
  jsonb_build_array(pg_temp.kept('shot-1', 'The spar'), pg_temp.kept('shot-4'), pg_temp.kept('shot-3')));
select is((select media_ids from answered),
  (select array_agg(id order by sort_order) from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001'),
  'a save answers its rows as they stand, in order');
select is(
  (select concat_ws(' ', visibility_before, is_nsfw_before, visibility) from public.save_post_project(
    'ad300000-0000-4000-8000-000000000001', 'ad100001-0000-4000-8000-000000000001', pg_temp.unchanged(), pg_temp.read(), '{"is_nsfw":true}')),
  'private f private', 'and who saw the project, and uncovered, until it was written');
update public.posts set is_nsfw = false where id = 'ad300000-0000-4000-8000-000000000001';

-- A project is dated the day it is first shown, once.
create function pg_temp.dated(post integer default 1) returns text language sql as $$
  select concat_ws(' ', case when created_at = now() then 'now' else 'before' end, case when first_shown_at is null then 'never shown' else 'shown' end)
  from public.posts where id = ('ad300000-0000-4000-8000-00000000000' || post)::uuid
$$;
update public.posts set created_at = now() - interval '30 days' where id = 'ad300000-0000-4000-8000-000000000001';
select lives_ok($$select pg_temp.save(pg_temp.unchanged(), patch => '{"title":"Still private"}')$$, 'a private project is changed');
select is(pg_temp.dated(), 'before never shown', 'and keeps the day it was begun');
select lives_ok($$select pg_temp.save(pg_temp.unchanged(), patch => '{"visibility":"unlisted"}')$$, 'it is shared by link');
select is(pg_temp.dated(), 'now shown', 'and is as new as that');
update public.posts set created_at = now() - interval '3 days' where id = 'ad300000-0000-4000-8000-000000000001';
update public.posts set is_nsfw = true where id = 'ad300000-0000-4000-8000-000000000001';
select is(
  (select concat_ws(' ', visibility_before, is_nsfw_before, visibility) from public.save_post_project(
    'ad300000-0000-4000-8000-000000000001', 'ad100001-0000-4000-8000-000000000001', pg_temp.unchanged(), pg_temp.read(), '{"visibility":"private","is_nsfw":false}')),
  'unlisted t private', 'it is closed, and the save says who saw it until then, and that it was covered');
select lives_ok($$select pg_temp.save(pg_temp.unchanged(), patch => '{"visibility":"public"}')$$, 'and opened to everyone');
select is(pg_temp.dated(), 'before shown', 'which does not make it new again');

-- One opened to everyone in the archive is first shown by its restore, which writes the post alone.
insert into public.posts (id, user_id, visibility, category, source_kind, post_format, title, showcase_asset_path, is_project, created_at, archived_at)
select ('ad300000-0000-4000-8000-00000000000' || n)::uuid, 'ad100001-0000-4000-8000-000000000001', 'private', 'image', 'magicbooklet', 'media', 'In the archive',
  'private-posts/ad300000-0000-4000-8000-00000000000' || n || '/0/a.jpg', n = 7, now() - interval '30 days', now()
from generate_series(7, 8) as n;
update public.posts set visibility = 'public' where title = 'In the archive';
select is(pg_temp.dated(7), 'before never shown', 'a project made public in the archive is not shown yet');
update public.posts set archived_at = null where title = 'In the archive';
select is(pg_temp.dated(7), 'now shown', 'and is as new as its restore');
select is(pg_temp.dated(8), 'before never shown', 'no other post is dated by either');

-- A save was checked with the project as it was read, whatever of it the save changes.
create function pg_temp.save_after(change jsonb) returns void language sql as $$
  select pg_temp.save(pg_temp.unchanged(), pg_temp.read() || change)
$$;
select throws_ok($$select pg_temp.save_after('{"visibility":"private"}')$$, 'P0001', 'PROJECT_CHANGED', 'one opened up in the meantime refuses it');
select throws_ok($$select pg_temp.save_after('{"title":"Its old name"}')$$, 'P0001', 'PROJECT_CHANGED', 'so does one renamed');
select throws_ok($$select pg_temp.save_after('{"body":null}')$$, 'P0001', 'PROJECT_CHANGED', 'or told otherwise');
select throws_ok($$select pg_temp.save_after('{"description":"Its old one"}')$$, 'P0001', 'PROJECT_CHANGED', 'or described otherwise');
select lives_ok($$select pg_temp.save_after('{}')$$, 'one that stands as it was read takes it');

-- An operator removes a creation, or its creator deletes it, while a save copies its file.
update public.generations set moderation_removed_at = now() where id = 'ad200000-0000-4000-8000-000000000007';
select throws_ok($$select pg_temp.save(pg_temp.unchanged() || pg_temp.shot(7))$$, 'P0001', 'PROJECT_CREATION_REMOVED', 'a removed creation is not put in');
select throws_ok($$select pg_temp.save(pg_temp.unchanged() || pg_temp.shot(99))$$, 'P0001', 'PROJECT_CREATION_REMOVED', 'nor one that was deleted');
select is(pg_temp.stands(), 'shot-1:The spar shot-4 shot-3', 'and the project stands as it was');
update public.generations set moderation_removed_at = null where id = 'ad200000-0000-4000-8000-000000000007';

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
insert into public.posts (id, user_id, visibility, category, source_kind, post_format, title, showcase_asset_path, generation_id)
values ('ad300000-0000-4000-8000-000000000005', 'ad100001-0000-4000-8000-000000000001', 'private', 'video', 'magicbooklet', 'media', 'A creation''s own',
  'private-posts/ad300000-0000-4000-8000-000000000005/0/a.mp4', 'ad200000-0000-4000-8000-000000000051');
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.shot(5)), null, 5)$$, 'P0001', 'PROJECT_NOT_FOUND', 'a creation''s own post neither');
delete from public.generations where id = 'ad200000-0000-4000-8000-000000000051';
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.shot(5)), null, 5)$$, 'P0001', 'PROJECT_NOT_FOUND', 'nor once that creation is deleted');
update public.posts set tombstoned_at = now() where id = 'ad300000-0000-4000-8000-000000000003';
select throws_ok($$select pg_temp.save(jsonb_build_array(pg_temp.shot(5)), null, 3)$$, 'P0001', 'PROJECT_NOT_FOUND', 'nor a deleted one');

-- The largest project there is.
select lives_ok($$select pg_temp.save((select jsonb_build_array(pg_temp.final_cut() || '{"mediaKey":"final-cut-2"}')
  || jsonb_agg(pg_temp.shot(n) || jsonb_build_object('mediaKey', 'full-' || n) order by n desc) from generate_series(1, 50) as n))$$, 'a final cut and 50 shots fit');
select lives_ok($$select pg_temp.save((select jsonb_agg(jsonb_build_object('id', id, 'projectRole', project_role) order by project_role, sort_order desc)
  from public.post_media where post_id = 'ad300000-0000-4000-8000-000000000001'))$$, 'and can be turned round');

-- A recipe, taken by someone, of a project a shot then leaves.
create function pg_temp.recipe() returns jsonb language sql as $$
  select jsonb_build_object('accessMode', 'free', 'summary', '', 'previewText', 'The recipe holds every shot''s exact prompt, and Remix comes with it.', 'priceUsdCents', 0,
    'resources', jsonb_build_object('allowRemix', true, 'sections', '[]'::jsonb, 'attachments', '[]'::jsonb, 'items', jsonb_agg(jsonb_build_object(
      'id', 'prompt-' || n, 'type', 'prompt', 'role', 'primary', 'title', 'Shot ' || n, 'textContent', 'The exact prompt of shot ' || n,
      'sortOrder', n, 'isPrimary', n = 9, 'scope', jsonb_build_object('kind', 'media', 'mediaKeys', jsonb_build_array('taken-' || n))))))
  from generate_series(9, 10) as n
$$;
select lives_ok($$select public.save_post_project(
    'ad300000-0000-4000-8000-000000000001', 'ad100001-0000-4000-8000-000000000001',
    (select jsonb_agg(pg_temp.shot(n) || jsonb_build_object('mediaKey', 'taken-' || n) order by n) from generate_series(9, 10) as n),
    pg_temp.read(), '{"visibility":"public"}', true, pg_temp.recipe())$$, 'shots and their recipe are saved in one write');
select is((select access_mode || ' ' || status || ' ' || jsonb_array_length(resource_items) from public.post_resource_bundles where post_id = 'ad300000-0000-4000-8000-000000000001'),
  'free published 2', 'the recipe is on offer with them');
select ok((select public.unlock_free_post_resource_bundle('ad100002-0000-4000-8000-000000000001', 'ad300000-0000-4000-8000-000000000001', 'free-order-projects', 'free-payment-projects')) is not null,
  'someone takes it');
create temp table held as
select kept.*
from public.post_resource_purchase_media as kept
join public.post_resource_bundle_purchases as purchase on purchase.id = kept.purchase_id
where purchase.buyer_user_id = 'ad100002-0000-4000-8000-000000000001';
select is((select array_agg(generation_id order by sort_order) from held),
  array['ad200000-0000-4000-8000-000000000009', 'ad200000-0000-4000-8000-000000000010']::uuid[], 'what they keep names the creations');
select lives_ok($$select pg_temp.save(jsonb_build_array(pg_temp.kept('taken-10')))$$, 'the first shot leaves the project');
create function pg_temp.holder_reads(n integer) returns boolean language sql as $$
  select public.can_read_private_post_media('private-posts/ad300000-0000-4000-8000-000000000001/shot-' || n || '/' || n || '.mp4', 'ad100002-0000-4000-8000-000000000001')
$$;
select ok(pg_temp.holder_reads(9), 'its file stays theirs');
update public.generations set moderation_removed_at = now() where id = 'ad200000-0000-4000-8000-000000000009';
select ok(not pg_temp.holder_reads(9), 'until an operator removes the creation');
select ok(pg_temp.holder_reads(10), 'which takes nothing else from them');
delete from public.generations where id = 'ad200000-0000-4000-8000-000000000009';
select ok(not pg_temp.holder_reads(9), 'and holds once its creator has deleted it');
update public.generations set moderation_removed_at = now() where id = 'ad200000-0000-4000-8000-000000000010';
update public.generations set moderation_removed_at = null where id = 'ad200000-0000-4000-8000-000000000010';
select ok(pg_temp.holder_reads(10), 'a creation put back is theirs again');

-- The feed copies: the cover's first, then whatever is published after the project, then its shots.
select lives_ok($$select pg_temp.save((select jsonb_build_array(pg_temp.final_cut() || '{"mediaKey":"final-cut-3","mediaKind":"video","contentType":"video/mp4"}')
  || jsonb_agg(pg_temp.shot(n) || jsonb_build_object('mediaKey', 'queued-' || n) order by n) from generate_series(1, 3) as n))$$, 'a cut and three shots are saved');
insert into public.posts (id, user_id, visibility, category, source_kind, post_format, showcase_asset_path)
values ('ad300000-0000-4000-8000-000000000004', 'ad100001-0000-4000-8000-000000000001', 'public', 'video', 'manual', 'media', 'private-posts/ad300000-0000-4000-8000-000000000004/later.mp4');
insert into public.post_media (post_id, media_key, storage_path, media_kind, content_type, sort_order, rendition_status, created_at)
values
  ('ad300000-0000-4000-8000-000000000004', 'later', 'private-posts/ad300000-0000-4000-8000-000000000004/later.mp4', 'video', 'video/mp4', 0, 'pending', now() + interval '1 minute'),
  ('ad300000-0000-4000-8000-000000000004', 'later-2', 'private-posts/ad300000-0000-4000-8000-000000000004/later-2.mp4', 'video', 'video/mp4', 1, 'pending', now() + interval '2 minutes');
create temp table claimed as
select media.media_key, claim.position
from public.claim_media_rendition_repairs(50, 268435456, 'projects-queue', 300, 3)
  with ordinality as claim(id, storage_path, content_type, rendition_attempt_count, source_bytes, teaser_storage_path, duration_seconds, position)
join public.post_media as media on media.id = claim.id
where media.post_id in ('ad300000-0000-4000-8000-000000000001', 'ad300000-0000-4000-8000-000000000004');
select is((select string_agg(media_key, ' ' order by position) filter (where media_key not like 'queued-%') from claimed),
  'final-cut-3 later later-2', 'the cover and a later post''s clips are handed over in the order they came');
select ok((select min(position) filter (where media_key like 'queued-%') > max(position) filter (where media_key not like 'queued-%') from claimed)
  and (select count(*) = 3 from claimed where media_key like 'queued-%'), 'and the project''s shots after them all');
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
), array['queued-2', 'later', 'later-2', 'queued-1'], 'the shot that leads now goes with the covers');

-- A pass takes what its budget holds in that order too: 100 bytes are two of these clips.
update public.post_media set rendition_status = case when post_id in ('ad300000-0000-4000-8000-000000000001', 'ad300000-0000-4000-8000-000000000004') then 'pending' else 'skipped' end,
  rendition_storage_path = null, rendition_attempt_count = 0, rendition_locked_at = null, rendition_locked_by = null;
insert into storage.objects (bucket_id, name, metadata)
select 'post_media', storage_path, '{"size": 40}'::jsonb from public.post_media
where post_id in ('ad300000-0000-4000-8000-000000000001', 'ad300000-0000-4000-8000-000000000004');
select is((
  select array_agg(media.media_key order by media.media_key)
  from public.claim_media_rendition_repairs(50, 100, 'projects-queue-3', 300, 3) as claim
  join public.post_media as media on media.id = claim.id
), array['later', 'queued-2'], 'and its bytes are counted in that order');

select ok(not has_function_privilege('anon', 'public.save_post_project(uuid, uuid, jsonb, jsonb, jsonb, boolean, jsonb)', 'execute')
  and not has_function_privilege('authenticated', 'public.save_post_project(uuid, uuid, jsonb, jsonb, jsonb, boolean, jsonb)', 'execute'),
  'no client role writes a project');
select ok(has_function_privilege('service_role', 'public.save_post_project(uuid, uuid, jsonb, jsonb, jsonb, boolean, jsonb)', 'execute'), 'the server does');

select * from finish();
rollback;
