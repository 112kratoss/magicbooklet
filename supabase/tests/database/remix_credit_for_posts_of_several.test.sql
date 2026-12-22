-- A remix started through a post of several creations is credited to that post
-- (20261222192119_remix_credit_for_posts_of_several.sql).
--
-- Such a post links no creation itself, so the credit and the remix ledger, which
-- look for posts.generation_id, found the creation's own post or none. The run
-- now records the post it was started through, and both prefer it.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(24);

select ok(
  (select bool_and(
       procedures.prosecdef
       and pg_catalog.pg_get_userbyid(procedures.proowner) = 'postgres'
       and procedures.proconfig @> array['search_path=public, pg_temp']
       and not has_function_privilege('authenticated', procedures.oid, 'EXECUTE')
       and not has_function_privilege('anon', procedures.oid, 'EXECUTE'))
   from pg_catalog.pg_proc as procedures
   where procedures.oid in (
     'public.remix_credit_from_item_post(uuid, uuid)'::regprocedure,
     'public.record_generation_remix_source_post()'::regprocedure,
     'public.record_completed_post_remix()'::regprocedure
   )),
  'the three functions keep a trusted owner, a fixed search path and no client grants'
);

-- ─── Fixture ─────────────────────────────────────────────────────────────────
-- O (…01) made GA, GB and GC. GC also has a public post of its own, PC. PG is O's
-- public post of several, holding all three; PP is a private one holding GA and
-- GB. R (…02) remixes.

insert into auth.users (
  id, email, aud, role, is_anonymous, raw_app_meta_data, raw_user_meta_data, created_at
) values
  ('d4a00000-0000-4000-8000-000000000001', 'several-owner@example.invalid',
   'authenticated', 'authenticated', false, '{}', '{}', now()),
  ('d4a00000-0000-4000-8000-000000000002', 'several-remixer@example.invalid',
   'authenticated', 'authenticated', false, '{}', '{}', now());

insert into public.generations (
  id, user_id, prediction_id, status, cost, category, model, output_url, is_public
) values
  ('d4b00000-0000-4000-8000-00000000000a', 'd4a00000-0000-4000-8000-000000000001',
   'several-source-a', 'succeeded', 1, 'image', 'test', 'https://example.invalid/several-a.png', false),
  ('d4b00000-0000-4000-8000-00000000000b', 'd4a00000-0000-4000-8000-000000000001',
   'several-source-b', 'succeeded', 1, 'image', 'test', 'https://example.invalid/several-b.png', false),
  ('d4b00000-0000-4000-8000-00000000000c', 'd4a00000-0000-4000-8000-000000000001',
   'several-source-c', 'succeeded', 1, 'image', 'test', 'https://example.invalid/several-c.png', true);

insert into public.posts (id, user_id, visibility, category, source_kind, generation_id, output_url) values
  ('d4c00000-0000-4000-8000-00000000000c', 'd4a00000-0000-4000-8000-000000000001', 'public', 'image',
   'magicbooklet', 'd4b00000-0000-4000-8000-00000000000c', 'https://example.invalid/several-c.png');
insert into public.posts (id, user_id, visibility, category, source_kind, post_format, title, showcase_asset_path) values
  ('d4c00000-0000-4000-8000-000000000001', 'd4a00000-0000-4000-8000-000000000001', 'public', 'image',
   'magicbooklet', 'media', 'Three takes', 'private-posts/d4c00000-0000-4000-8000-000000000001/0/a.png'),
  ('d4c00000-0000-4000-8000-000000000002', 'd4a00000-0000-4000-8000-000000000001', 'private', 'image',
   'magicbooklet', 'media', 'Two kept back', 'private-posts/d4c00000-0000-4000-8000-000000000002/0/a.png');
insert into public.post_media (post_id, media_key, storage_path, media_kind, content_type, original_name, sort_order, generation_id) values
  ('d4c00000-0000-4000-8000-000000000001', 'media-1', 'private-posts/d4c00000-0000-4000-8000-000000000001/0/a.png', 'image', 'image/png', 'a.png', 0, 'd4b00000-0000-4000-8000-00000000000a'),
  ('d4c00000-0000-4000-8000-000000000001', 'media-2', 'private-posts/d4c00000-0000-4000-8000-000000000001/1/b.png', 'image', 'image/png', 'b.png', 1, 'd4b00000-0000-4000-8000-00000000000b'),
  ('d4c00000-0000-4000-8000-000000000001', 'media-3', 'private-posts/d4c00000-0000-4000-8000-000000000001/2/c.png', 'image', 'image/png', 'c.png', 2, 'd4b00000-0000-4000-8000-00000000000c'),
  ('d4c00000-0000-4000-8000-000000000002', 'media-1', 'private-posts/d4c00000-0000-4000-8000-000000000002/0/a.png', 'image', 'image/png', 'a.png', 0, 'd4b00000-0000-4000-8000-00000000000a'),
  ('d4c00000-0000-4000-8000-000000000002', 'media-2', 'private-posts/d4c00000-0000-4000-8000-000000000002/1/b.png', 'image', 'image/png', 'b.png', 1, 'd4b00000-0000-4000-8000-00000000000b');

-- ─── A remix of a creation the post holds, with no post of its own ──────────

insert into public.generations (id, user_id, prediction_id, status, cost, category, model, source_generation_id) values
  ('d4b00000-0000-4000-8000-000000000011', 'd4a00000-0000-4000-8000-000000000002',
   'several-remix-1', 'processing', 1, 'image', 'test', 'd4b00000-0000-4000-8000-00000000000a');
select results_eq(
  $$ select remix_source_post_id, remix_parent_post_id, remix_origin_user_id
     from public.generations where id = 'd4b00000-0000-4000-8000-000000000011' $$,
  $$ values (null::uuid, null::uuid, 'd4a00000-0000-4000-8000-000000000001'::uuid) $$,
  'a run names no post when it is made, and its first creator all the same'
);

update public.generations
set remix_source_post_id = 'd4c00000-0000-4000-8000-000000000001'
where id = 'd4b00000-0000-4000-8000-000000000011';
select results_eq(
  $$ select remix_source_post_id, remix_parent_post_id, remix_parent_user_id, remix_origin_user_id
     from public.generations where id = 'd4b00000-0000-4000-8000-000000000011' $$,
  $$ values ('d4c00000-0000-4000-8000-000000000001'::uuid, 'd4c00000-0000-4000-8000-000000000001'::uuid,
             'd4a00000-0000-4000-8000-000000000001'::uuid, 'd4a00000-0000-4000-8000-000000000001'::uuid) $$,
  'the start''s write of the post it came through makes that post the run''s credit'
);

update public.generations
set remix_source_post_id = 'd4c00000-0000-4000-8000-00000000000c'
where id = 'd4b00000-0000-4000-8000-000000000011';
select is(
  (select remix_source_post_id from public.generations where id = 'd4b00000-0000-4000-8000-000000000011'),
  'd4c00000-0000-4000-8000-000000000001'::uuid,
  'and it is written once: a later write keeps it'
);

update public.generations
set status = 'succeeded', output_url = 'https://example.invalid/several-remix-1.png'
where id = 'd4b00000-0000-4000-8000-000000000011';
select is(
  (select remix_count from public.posts where id = 'd4c00000-0000-4000-8000-000000000001'),
  1,
  'the finished remix is counted on the post of several'
);
select results_eq(
  $$ select post_id, actor_user_id, notification_eligible
     from public.completed_post_remixes
     where generation_id = 'd4b00000-0000-4000-8000-000000000011' $$,
  $$ values ('d4c00000-0000-4000-8000-000000000001'::uuid, 'd4a00000-0000-4000-8000-000000000002'::uuid, true) $$,
  'and is recorded for its creator''s alert'
);

update public.generations
set status = 'succeeded', output_url = 'https://example.invalid/several-remix-1.png'
where id = 'd4b00000-0000-4000-8000-000000000011';
select is(
  (select remix_count from public.posts where id = 'd4c00000-0000-4000-8000-000000000001'),
  1,
  'a replayed completion cannot count it twice'
);

insert into public.posts (id, user_id, visibility, category, source_kind, generation_id, output_url) values
  ('d4c00000-0000-4000-8000-000000000011', 'd4a00000-0000-4000-8000-000000000002', 'public', 'image',
   'magicbooklet', 'd4b00000-0000-4000-8000-000000000011', 'https://example.invalid/several-remix-1.png');
select results_eq(
  $$ select remix_parent_post_id, remix_parent_user_id, remix_origin_user_id
     from public.posts where id = 'd4c00000-0000-4000-8000-000000000011' $$,
  $$ values ('d4c00000-0000-4000-8000-000000000001'::uuid, 'd4a00000-0000-4000-8000-000000000001'::uuid,
             'd4a00000-0000-4000-8000-000000000001'::uuid) $$,
  'a post made from the remix carries "Remix of" the post of several'
);

-- ─── A creation that is in the post of several and has a post of its own ────

insert into public.generations (id, user_id, prediction_id, status, cost, category, model, source_generation_id) values
  ('d4b00000-0000-4000-8000-000000000012', 'd4a00000-0000-4000-8000-000000000002',
   'several-remix-2', 'processing', 1, 'image', 'test', 'd4b00000-0000-4000-8000-00000000000c'),
  ('d4b00000-0000-4000-8000-000000000013', 'd4a00000-0000-4000-8000-000000000002',
   'several-remix-3', 'processing', 1, 'image', 'test', 'd4b00000-0000-4000-8000-00000000000c');
select is(
  (select remix_parent_post_id from public.generations where id = 'd4b00000-0000-4000-8000-000000000012'),
  'd4c00000-0000-4000-8000-00000000000c'::uuid,
  'a run made from it names the creation''s own post, as before'
);

update public.generations
set remix_source_post_id = 'd4c00000-0000-4000-8000-000000000001'
where id = 'd4b00000-0000-4000-8000-000000000012';
select is(
  (select remix_parent_post_id from public.generations where id = 'd4b00000-0000-4000-8000-000000000012'),
  'd4c00000-0000-4000-8000-000000000001'::uuid,
  'until the start says it came through the post of several'
);

update public.generations
set status = 'succeeded', output_url = 'https://example.invalid/several-remix.png'
where id in ('d4b00000-0000-4000-8000-000000000012', 'd4b00000-0000-4000-8000-000000000013');
select results_eq(
  $$ select generation_id, post_id from public.completed_post_remixes
     where generation_id in ('d4b00000-0000-4000-8000-000000000012', 'd4b00000-0000-4000-8000-000000000013')
     order by generation_id $$,
  $$ values ('d4b00000-0000-4000-8000-000000000012'::uuid, 'd4c00000-0000-4000-8000-000000000001'::uuid),
            ('d4b00000-0000-4000-8000-000000000013'::uuid, 'd4c00000-0000-4000-8000-00000000000c'::uuid) $$,
  'each finished remix is counted on the post it was started through'
);
select results_eq(
  $$ select id, remix_count from public.posts
     where id in ('d4c00000-0000-4000-8000-000000000001', 'd4c00000-0000-4000-8000-00000000000c')
     order by id $$,
  $$ values ('d4c00000-0000-4000-8000-000000000001'::uuid, 2),
            ('d4c00000-0000-4000-8000-00000000000c'::uuid, 1) $$,
  'and on that post alone'
);

-- ─── Posts a start cannot name ───────────────────────────────────────────────

insert into public.generations (id, user_id, prediction_id, status, cost, category, model, source_generation_id) values
  ('d4b00000-0000-4000-8000-000000000014', 'd4a00000-0000-4000-8000-000000000002',
   'several-remix-4', 'processing', 1, 'image', 'test', 'd4b00000-0000-4000-8000-00000000000a'),
  ('d4b00000-0000-4000-8000-000000000015', 'd4a00000-0000-4000-8000-000000000002',
   'several-remix-5', 'processing', 1, 'image', 'test', 'd4b00000-0000-4000-8000-00000000000a'),
  ('d4b00000-0000-4000-8000-000000000016', 'd4a00000-0000-4000-8000-000000000002',
   'several-remix-6', 'processing', 1, 'image', 'test', null);

update public.generations
set remix_source_post_id = 'd4c00000-0000-4000-8000-00000000000c'
where id = 'd4b00000-0000-4000-8000-000000000014';
select results_eq(
  $$ select remix_source_post_id, remix_parent_post_id from public.generations
     where id = 'd4b00000-0000-4000-8000-000000000014' $$,
  $$ values (null::uuid, null::uuid) $$,
  'a post that does not hold the source is not recorded'
);

update public.generations
set remix_source_post_id = 'd4c00000-0000-4000-8000-000000000002'
where id = 'd4b00000-0000-4000-8000-000000000015';
select results_eq(
  $$ select remix_source_post_id, remix_parent_post_id from public.generations
     where id = 'd4b00000-0000-4000-8000-000000000015' $$,
  $$ values (null::uuid, null::uuid) $$,
  'nor is one that is private'
);

update public.generations
set remix_source_post_id = 'd4c00000-0000-4000-8000-000000000001'
where id = 'd4b00000-0000-4000-8000-000000000016';
select is(
  (select remix_source_post_id from public.generations where id = 'd4b00000-0000-4000-8000-000000000016'),
  null,
  'nor any post, for a run that came from no creation'
);

update public.generations
set status = 'succeeded', output_url = 'https://example.invalid/several-remix.png'
where id in ('d4b00000-0000-4000-8000-000000000014', 'd4b00000-0000-4000-8000-000000000015');
select is(
  (select count(*)::integer from public.completed_post_remixes
   where generation_id in ('d4b00000-0000-4000-8000-000000000014', 'd4b00000-0000-4000-8000-000000000015')),
  0,
  'and their remixes are counted on no post, the source having none of its own'
);

-- ─── The creator's own run through their post ───────────────────────────────

insert into public.generations (id, user_id, prediction_id, status, cost, category, model, source_generation_id) values
  ('d4b00000-0000-4000-8000-000000000017', 'd4a00000-0000-4000-8000-000000000001',
   'several-own-run', 'processing', 1, 'image', 'test', 'd4b00000-0000-4000-8000-00000000000a');
update public.generations
set remix_source_post_id = 'd4c00000-0000-4000-8000-000000000001'
where id = 'd4b00000-0000-4000-8000-000000000017';
select results_eq(
  $$ select remix_source_post_id, remix_parent_post_id, remix_parent_user_id
     from public.generations where id = 'd4b00000-0000-4000-8000-000000000017' $$,
  $$ values ('d4c00000-0000-4000-8000-000000000001'::uuid, null::uuid, null::uuid) $$,
  'a creator''s own run keeps the credit its creation carries: their post is not its parent'
);
update public.generations
set status = 'succeeded', output_url = 'https://example.invalid/several-own.png'
where id = 'd4b00000-0000-4000-8000-000000000017';
select is(
  (select remix_count from public.posts where id = 'd4c00000-0000-4000-8000-000000000001'),
  2,
  'and is not counted as a remix of it'
);

-- ─── A run inserted with its post ────────────────────────────────────────────

insert into public.generations (
  id, user_id, prediction_id, status, cost, category, model, source_generation_id, remix_source_post_id
) values
  ('d4b00000-0000-4000-8000-000000000018', 'd4a00000-0000-4000-8000-000000000002',
   'several-remix-8', 'processing', 1, 'image', 'test', 'd4b00000-0000-4000-8000-00000000000b',
   'd4c00000-0000-4000-8000-000000000001'),
  ('d4b00000-0000-4000-8000-000000000019', 'd4a00000-0000-4000-8000-000000000002',
   'several-remix-9', 'processing', 1, 'image', 'test', 'd4b00000-0000-4000-8000-00000000000b',
   'd4c00000-0000-4000-8000-00000000000c');
select results_eq(
  $$ select id, remix_source_post_id, remix_parent_post_id from public.generations
     where id in ('d4b00000-0000-4000-8000-000000000018', 'd4b00000-0000-4000-8000-000000000019')
     order by id $$,
  $$ values ('d4b00000-0000-4000-8000-000000000018'::uuid, 'd4c00000-0000-4000-8000-000000000001'::uuid,
             'd4c00000-0000-4000-8000-000000000001'::uuid),
            ('d4b00000-0000-4000-8000-000000000019'::uuid, null::uuid, null::uuid) $$,
  'an insert that names the post is held to the same rule'
);

-- ─── The post is looked at again when the run finishes ──────────────────────

update public.posts set visibility = 'private' where id = 'd4c00000-0000-4000-8000-000000000001';
update public.generations
set status = 'succeeded', output_url = 'https://example.invalid/several-remix-8.png'
where id = 'd4b00000-0000-4000-8000-000000000018';
select is(
  (select count(*)::integer from public.completed_post_remixes
   where generation_id = 'd4b00000-0000-4000-8000-000000000018'),
  0,
  'a remix that finishes after its post was made private is not counted on it'
);
select is(
  (select remix_count from public.posts where id = 'd4c00000-0000-4000-8000-000000000001'),
  2,
  'so the post keeps its count'
);

-- ─── A creation in the post of several, remixed with no post named ──────────

update public.posts set visibility = 'unlisted' where id = 'd4c00000-0000-4000-8000-000000000001';
insert into public.generations (
  id, user_id, prediction_id, status, cost, category, model, source_generation_id, remix_source_post_id
) values
  ('d4b00000-0000-4000-8000-00000000001a', 'd4a00000-0000-4000-8000-000000000002',
   'several-remix-10', 'processing', 1, 'image', 'test', 'd4b00000-0000-4000-8000-00000000000b',
   'd4c00000-0000-4000-8000-000000000001');
select is(
  (select remix_parent_post_id from public.generations where id = 'd4b00000-0000-4000-8000-00000000001a'),
  'd4c00000-0000-4000-8000-000000000001'::uuid,
  'a post shared by link is credited as a public one is'
);
update public.generations
set status = 'succeeded', output_url = 'https://example.invalid/several-remix-10.png'
where id = 'd4b00000-0000-4000-8000-00000000001a';
select is(
  (select remix_count from public.posts where id = 'd4c00000-0000-4000-8000-000000000001'),
  3,
  'and counts the remix'
);

delete from public.generations where id = 'd4b00000-0000-4000-8000-00000000001a';
select is(
  (select remix_count from public.posts where id = 'd4c00000-0000-4000-8000-000000000001'),
  2,
  'a remix deleted later comes off the count, as on any post'
);

select * from finish();
rollback;
