-- Multi-creation posts (20261222231551): a post's media rows name the creations they were copied
-- from. A creation may sit in several posts and in a post of its own, sits in one post once, and
-- leaves the post its media when it is deleted. No client role reads or writes the column.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(12);

select has_column('public', 'post_media', 'generation_id', 'a media row can name its creation');
select col_type_is('public', 'post_media', 'generation_id', 'uuid', 'the creation is named by id');
select col_is_null('public', 'post_media', 'generation_id', 'every other media row names none');

select is(
  (
    select confdeltype::text
    from pg_catalog.pg_constraint
    where conrelid = 'public.post_media'::regclass
      and confrelid = 'public.generations'::regclass
      and contype = 'f'
  ),
  'n',
  'a deleted creation clears the row''s link and keeps the row'
);

select has_index('public', 'post_media', 'post_media_post_generation_key', 'a creation sits in one post once');
select index_is_unique('public', 'post_media', 'post_media_post_generation_key', 'that index is unique');
select has_index('public', 'post_media', 'post_media_generation_id_idx', 'the posts that hold a creation are found by index');

select is(
  (
    select count(*)::integer
    from information_schema.column_privileges
    where table_schema = 'public'
      and table_name = 'post_media'
      and column_name = 'generation_id'
      and grantee in ('anon', 'authenticated')
  ),
  0,
  'no client role holds a privilege on the column'
);

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data, created_at)
values (
  'ac100000-0000-4000-8000-000000000001'::uuid, 'creation-items-owner@example.invalid',
  'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, now() - interval '30 days'
);

insert into public.generations (id, user_id, prediction_id, status, cost, category, model, output_url, is_public)
select
  ('ac200000-0000-4000-8000-00000000000' || n)::uuid,
  'ac100000-0000-4000-8000-000000000001'::uuid,
  'creation-items-' || n, 'succeeded', 1, 'image', 'test',
  'generated_images/ac100000-0000-4000-8000-000000000001/' || n || '.jpg',
  false
from generate_series(1, 2) as n;

-- As the publish writes such a post: no creation of its own, and its cover the post's own copy.
insert into public.posts (id, user_id, visibility, category, source_kind, post_format, title, showcase_asset_path)
select
  ('ac300000-0000-4000-8000-00000000000' || n)::uuid,
  'ac100000-0000-4000-8000-000000000001'::uuid,
  'private', 'image', 'magicbooklet', 'media', 'Group ' || n,
  'private-posts/ac300000-0000-4000-8000-00000000000' || n || '/0/1.jpg'
from generate_series(1, 2) as n;

-- One creation in two posts, each beside another.
select lives_ok(
  $$insert into public.post_media (post_id, media_key, storage_path, media_kind, content_type, original_name, sort_order, generation_id)
    values
      ('ac300000-0000-4000-8000-000000000001', 'media-1', 'private-posts/ac300000-0000-4000-8000-000000000001/0/1.jpg', 'image', 'image/jpeg', '1.jpg', 0, 'ac200000-0000-4000-8000-000000000001'),
      ('ac300000-0000-4000-8000-000000000001', 'media-2', 'private-posts/ac300000-0000-4000-8000-000000000001/1/2.jpg', 'image', 'image/jpeg', '2.jpg', 1, 'ac200000-0000-4000-8000-000000000002'),
      ('ac300000-0000-4000-8000-000000000002', 'media-1', 'private-posts/ac300000-0000-4000-8000-000000000002/0/1.jpg', 'image', 'image/jpeg', '1.jpg', 0, 'ac200000-0000-4000-8000-000000000001'),
      ('ac300000-0000-4000-8000-000000000002', 'media-2', 'private-posts/ac300000-0000-4000-8000-000000000002/1/2.jpg', 'image', 'image/jpeg', '2.jpg', 1, 'ac200000-0000-4000-8000-000000000002')$$,
  'a creation sits in several posts'
);

select throws_ok(
  $$insert into public.post_media (post_id, media_key, storage_path, media_kind, content_type, original_name, sort_order, generation_id)
    values ('ac300000-0000-4000-8000-000000000001', 'media-3', 'private-posts/ac300000-0000-4000-8000-000000000001/2/1.jpg', 'image', 'image/jpeg', '1.jpg', 2, 'ac200000-0000-4000-8000-000000000001')$$,
  '23505',
  null,
  'and in one post once'
);

delete from public.generations where id = 'ac200000-0000-4000-8000-000000000001'::uuid;

select is(
  (select count(*)::integer from public.post_media where post_id in ('ac300000-0000-4000-8000-000000000001', 'ac300000-0000-4000-8000-000000000002')),
  4,
  'deleting a creation leaves each post its media rows'
);

select is(
  (select count(generation_id)::integer from public.post_media where post_id in ('ac300000-0000-4000-8000-000000000001', 'ac300000-0000-4000-8000-000000000002')),
  2,
  'and only the deleted creation''s rows lose their link'
);

select * from finish();
rollback;
