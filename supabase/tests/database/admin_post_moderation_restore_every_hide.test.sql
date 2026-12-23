-- A post's restore puts back what every hide since its last restore moved
-- (20261223195847_post_restore_republishes_every_hide.sql).
--
-- A hide drafts the post's published recipe and unlists its marketplace
-- listing, and writes their ids on its audit row. A second hide, on a post that
-- is already hidden, finds nothing on offer and writes two empty lists. The
-- restore used to read the latest hide alone, so after two hides it put nothing
-- back: the post was on show again with its recipe a draft and its listing
-- unlisted, and nothing told the operator or the creator.
--
-- Every call below runs in this file's one transaction, where now() never
-- moves. The audit rows are still in the order they were applied because the
-- function reads each row's time from the clock, once it holds the post's lock.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(56);

-- ─── Fixtures ───────────────────────────────────────────────────────────────

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data, created_at)
values
  ('a9e10001-0000-4000-8000-000000000001'::uuid, 'restore-hides-creator@example.invalid',
   'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, timezone('utc'::text, now())),
  ('a9e10002-0000-4000-8000-000000000002'::uuid, 'restore-hides-operator@example.invalid',
   'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, timezone('utc'::text, now()));

update public.profiles
set username = 'restorehidescreator', display_name = 'Restore Hides Creator'
where id = 'a9e10001-0000-4000-8000-000000000001'::uuid;

insert into public.posts (id, user_id, visibility, category, source_kind, post_format, title, body)
values
  -- 1: hidden twice, restored once. The fault.
  ('b9e10001-0000-4000-8000-000000000001'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Hidden twice fixture post', 'A body long enough to read as real public content.'),
  -- 2: hidden, restored, hidden, restored.
  ('b9e10002-0000-4000-8000-000000000002'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Hidden again fixture post', 'A body long enough to read as real public content.'),
  -- 3: its creator had the recipe a draft and the listing unlisted before any hide.
  ('b9e10003-0000-4000-8000-000000000003'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Own draft fixture post', 'A body long enough to read as real public content.'),
  -- 4: its creator drafts the recipe after a restore, and it is hidden again.
  ('b9e10004-0000-4000-8000-000000000004'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Drafted later fixture post', 'A body long enough to read as real public content.'),
  -- 5: hidden, then taken down.
  ('b9e10005-0000-4000-8000-000000000005'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Taken down fixture post', 'A body long enough to read as real public content.'),
  -- 6: its creator changes the recipe and the listing while it is hidden.
  ('b9e10006-0000-4000-8000-000000000006'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Changed while hidden fixture post', 'A body long enough to read as real public content.');

insert into public.post_resource_bundles (
  id, post_id, owner_user_id, access_mode, status, title, summary, preview_text,
  prompt_text, price_usd_cents
)
values
  ('c9e10001-0000-4000-8000-000000000001'::uuid, 'b9e10001-0000-4000-8000-000000000001'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Hidden twice fixture post',
   'On offer before the first hide.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10002-0000-4000-8000-000000000002'::uuid, 'b9e10002-0000-4000-8000-000000000002'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Hidden again fixture post',
   'On offer before the first hide.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10003-0000-4000-8000-000000000003'::uuid, 'b9e10003-0000-4000-8000-000000000003'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'draft', 'Own draft fixture post',
   'A draft by its creator''s own choice.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10004-0000-4000-8000-000000000004'::uuid, 'b9e10004-0000-4000-8000-000000000004'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Drafted later fixture post',
   'On offer before the first hide.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10005-0000-4000-8000-000000000005'::uuid, 'b9e10005-0000-4000-8000-000000000005'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Taken down fixture post',
   'On offer before the hide.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10006-0000-4000-8000-000000000006'::uuid, 'b9e10006-0000-4000-8000-000000000006'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Changed while hidden fixture post',
   'On offer before the first hide.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500);

insert into public.marketplace_assets (id, seller_user_id, post_id, type, title, price_usd_cents, status)
values
  ('d9e10001-0000-4000-8000-000000000001'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10001-0000-4000-8000-000000000001'::uuid, 'prompt_pack', 'Hidden twice listing', 500, 'active'),
  ('d9e10002-0000-4000-8000-000000000002'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10002-0000-4000-8000-000000000002'::uuid, 'prompt_pack', 'Hidden again listing', 500, 'active'),
  ('d9e10003-0000-4000-8000-000000000003'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10003-0000-4000-8000-000000000003'::uuid, 'prompt_pack', 'Own draft listing', 500, 'unlisted'),
  ('d9e10004-0000-4000-8000-000000000004'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10004-0000-4000-8000-000000000004'::uuid, 'prompt_pack', 'Drafted later listing', 500, 'active'),
  ('d9e10005-0000-4000-8000-000000000005'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10005-0000-4000-8000-000000000005'::uuid, 'prompt_pack', 'Taken down listing', 500, 'active'),
  ('d9e10006-0000-4000-8000-000000000006'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10006-0000-4000-8000-000000000006'::uuid, 'prompt_pack', 'Changed while hidden listing', 500, 'active');

-- One moderation action on a fixture post, by the fixture operator.
create function pg_temp.moderate(p_post_id uuid, p_action text, p_key text)
returns jsonb
language sql
as $$
  select public.apply_admin_post_moderation(
    p_post_id,
    'a9e10002-0000-4000-8000-000000000002'::uuid,
    p_action,
    'Fixture moderation reason.',
    p_key
  );
$$;

create function pg_temp.post_status(p_post_id uuid)
returns text
language sql
as $$
  select review_status from public.posts where id = p_post_id;
$$;

create function pg_temp.recipe(p_post_id uuid)
returns text
language sql
as $$
  select status from public.post_resource_bundles where post_id = p_post_id;
$$;

create function pg_temp.listing(p_post_id uuid)
returns text
language sql
as $$
  select status from public.marketplace_assets where post_id = p_post_id;
$$;

-- The recipes and the listings an action's audit row says it moved.
create function pg_temp.recorded_recipes(p_key text)
returns uuid[]
language sql
as $$
  select drafted_bundle_ids from public.admin_post_moderation_actions where idempotency_key = p_key;
$$;

create function pg_temp.recorded_listings(p_key text)
returns uuid[]
language sql
as $$
  select unlisted_asset_ids from public.admin_post_moderation_actions where idempotency_key = p_key;
$$;

-- ─── Hidden twice, restored once ────────────────────────────────────────────

select is(
  pg_temp.moderate('b9e10001-0000-4000-8000-000000000001'::uuid, 'hide', 'restore-hides-1-hide-a') ->> 'status',
  'applied',
  'the first hide applies'
);
select is(pg_temp.recipe('b9e10001-0000-4000-8000-000000000001'::uuid), 'draft', 'the first hide drafts the recipe');
select is(pg_temp.listing('b9e10001-0000-4000-8000-000000000001'::uuid), 'unlisted', 'the first hide unlists the listing');
select is(
  pg_temp.recorded_recipes('restore-hides-1-hide-a'),
  array['c9e10001-0000-4000-8000-000000000001'::uuid],
  'the first hide records the recipe it drafted'
);
select is(
  pg_temp.recorded_listings('restore-hides-1-hide-a'),
  array['d9e10001-0000-4000-8000-000000000001'::uuid],
  'the first hide records the listing it unlisted'
);

select is(
  pg_temp.moderate('b9e10001-0000-4000-8000-000000000001'::uuid, 'hide', 'restore-hides-1-hide-b') ->> 'status',
  'applied',
  'a second hide, on a post already hidden, applies'
);
select is(
  pg_temp.recorded_recipes('restore-hides-1-hide-b'),
  '{}'::uuid[],
  'the second hide found no recipe on offer and records none'
);
select is(
  pg_temp.recorded_listings('restore-hides-1-hide-b'),
  '{}'::uuid[],
  'the second hide found no listing on offer and records none'
);

create temporary table restore_hides_answer on commit drop as
select pg_temp.moderate('b9e10001-0000-4000-8000-000000000001'::uuid, 'restore', 'restore-hides-1-restore') as answer;

select is((select answer ->> 'status' from restore_hides_answer), 'applied', 'the restore after two hides applies');
select is(pg_temp.post_status('b9e10001-0000-4000-8000-000000000001'::uuid), 'visible', 'the post is on show again');
select is(
  pg_temp.recipe('b9e10001-0000-4000-8000-000000000001'::uuid),
  'published',
  'the restore puts back the recipe the first hide drafted'
);
select is(
  pg_temp.listing('b9e10001-0000-4000-8000-000000000001'::uuid),
  'active',
  'the restore puts back the listing the first hide unlisted'
);
select is(
  pg_temp.recorded_recipes('restore-hides-1-restore'),
  array['c9e10001-0000-4000-8000-000000000001'::uuid],
  'the restore records the recipe it put back'
);
select is(
  pg_temp.recorded_listings('restore-hides-1-restore'),
  array['d9e10001-0000-4000-8000-000000000001'::uuid],
  'the restore records the listing it put back'
);
select is(
  (select (answer ->> 'affected_bundle_count')::integer from restore_hides_answer),
  1,
  'the restore answers one recipe moved'
);
select is(
  (select (answer ->> 'affected_asset_count')::integer from restore_hides_answer),
  1,
  'the restore answers one listing moved'
);

-- ─── Hidden, restored, hidden, restored ─────────────────────────────────────

select is(
  pg_temp.moderate('b9e10002-0000-4000-8000-000000000002'::uuid, 'hide', 'restore-hides-2-hide-a') ->> 'status',
  'applied',
  'a hide applies'
);
select is(
  pg_temp.moderate('b9e10002-0000-4000-8000-000000000002'::uuid, 'restore', 'restore-hides-2-restore-a') ->> 'status',
  'applied',
  'its restore applies'
);
select is(pg_temp.recipe('b9e10002-0000-4000-8000-000000000002'::uuid), 'published', 'one hide and one restore leave the recipe on offer');
select is(pg_temp.listing('b9e10002-0000-4000-8000-000000000002'::uuid), 'active', 'one hide and one restore leave the listing active');

select is(
  pg_temp.moderate('b9e10002-0000-4000-8000-000000000002'::uuid, 'hide', 'restore-hides-2-hide-b') ->> 'status',
  'applied',
  'a later hide applies'
);
select is(pg_temp.recipe('b9e10002-0000-4000-8000-000000000002'::uuid), 'draft', 'the later hide drafts the recipe again');
select is(
  pg_temp.recorded_recipes('restore-hides-2-hide-b'),
  array['c9e10002-0000-4000-8000-000000000002'::uuid],
  'the later hide records the recipe it drafted'
);
select is(
  pg_temp.moderate('b9e10002-0000-4000-8000-000000000002'::uuid, 'restore', 'restore-hides-2-restore-b') ->> 'status',
  'applied',
  'the later restore applies'
);
select is(pg_temp.recipe('b9e10002-0000-4000-8000-000000000002'::uuid), 'published', 'the later restore puts the recipe back');
select is(pg_temp.listing('b9e10002-0000-4000-8000-000000000002'::uuid), 'active', 'the later restore puts the listing back');
select is(
  (select array_agg(action order by created_at, id)
   from public.admin_post_moderation_actions
   where post_id = 'b9e10002-0000-4000-8000-000000000002'::uuid),
  array['hide', 'restore', 'hide', 'restore'],
  'the audit rows of one post read in the order they were applied, inside one transaction too'
);

-- ─── A recipe its creator had drafted before any hide ───────────────────────

select is(
  pg_temp.moderate('b9e10003-0000-4000-8000-000000000003'::uuid, 'hide', 'restore-hides-3-hide-a') ->> 'status',
  'applied',
  'a hide of a post with a draft recipe applies'
);
select is(
  pg_temp.recorded_recipes('restore-hides-3-hide-a'),
  '{}'::uuid[],
  'a hide records no recipe it did not draft itself'
);
select is(
  pg_temp.moderate('b9e10003-0000-4000-8000-000000000003'::uuid, 'hide', 'restore-hides-3-hide-b') ->> 'status',
  'applied',
  'a second hide of that post applies'
);

create temporary table restore_hides_own_draft_answer on commit drop as
select pg_temp.moderate('b9e10003-0000-4000-8000-000000000003'::uuid, 'restore', 'restore-hides-3-restore') as answer;

select is((select answer ->> 'status' from restore_hides_own_draft_answer), 'applied', 'its restore applies');
select is(pg_temp.post_status('b9e10003-0000-4000-8000-000000000003'::uuid), 'visible', 'that post is on show again');
select is(
  pg_temp.recipe('b9e10003-0000-4000-8000-000000000003'::uuid),
  'draft',
  'a recipe its creator drafted before the first hide stays a draft'
);
select is(
  pg_temp.listing('b9e10003-0000-4000-8000-000000000003'::uuid),
  'unlisted',
  'a listing its creator unlisted before the first hide stays unlisted'
);
select is(
  pg_temp.recorded_recipes('restore-hides-3-restore'),
  '{}'::uuid[],
  'a restore that put no recipe back records none'
);
select is(
  (select (answer ->> 'affected_bundle_count')::integer from restore_hides_own_draft_answer),
  0,
  'and answers no recipe moved'
);

-- ─── A recipe its creator drafts after a restore ────────────────────────────

select is(
  pg_temp.moderate('b9e10004-0000-4000-8000-000000000004'::uuid, 'hide', 'restore-hides-4-hide-a') ->> 'status',
  'applied',
  'a hide applies'
);
select is(
  pg_temp.moderate('b9e10004-0000-4000-8000-000000000004'::uuid, 'restore', 'restore-hides-4-restore-a') ->> 'status',
  'applied',
  'its restore applies'
);

-- The creator's own choice, made while the post is on show.
update public.post_resource_bundles set status = 'draft'
where id = 'c9e10004-0000-4000-8000-000000000004'::uuid;
update public.marketplace_assets set status = 'unlisted'
where id = 'd9e10004-0000-4000-8000-000000000004'::uuid;

select is(
  pg_temp.moderate('b9e10004-0000-4000-8000-000000000004'::uuid, 'hide', 'restore-hides-4-hide-b') ->> 'status',
  'applied',
  'a hide after the creator drafted the recipe applies'
);
select is(
  pg_temp.moderate('b9e10004-0000-4000-8000-000000000004'::uuid, 'restore', 'restore-hides-4-restore-b') ->> 'status',
  'applied',
  'its restore applies'
);
select is(
  pg_temp.recipe('b9e10004-0000-4000-8000-000000000004'::uuid),
  'draft',
  'a hide from before the last restore puts no recipe back'
);
select is(
  pg_temp.listing('b9e10004-0000-4000-8000-000000000004'::uuid),
  'unlisted',
  'a hide from before the last restore puts no listing back'
);

-- ─── What its creator changed while it was hidden ───────────────────────────

select is(
  pg_temp.moderate('b9e10006-0000-4000-8000-000000000006'::uuid, 'hide', 'restore-hides-6-hide-a') ->> 'status',
  'applied',
  'a hide applies'
);
select is(
  pg_temp.moderate('b9e10006-0000-4000-8000-000000000006'::uuid, 'hide', 'restore-hides-6-hide-b') ->> 'status',
  'applied',
  'a second hide applies'
);

-- The creator deletes the listing, and the recipe no longer reads a draft.
update public.marketplace_assets set status = 'deleted'
where id = 'd9e10006-0000-4000-8000-000000000006'::uuid;
update public.post_resource_bundles set status = 'published'
where id = 'c9e10006-0000-4000-8000-000000000006'::uuid;

select is(
  pg_temp.moderate('b9e10006-0000-4000-8000-000000000006'::uuid, 'restore', 'restore-hides-6-restore') ->> 'status',
  'applied',
  'its restore applies'
);
select is(
  pg_temp.listing('b9e10006-0000-4000-8000-000000000006'::uuid),
  'deleted',
  'a listing that no longer reads unlisted is left as its creator left it'
);
select is(
  pg_temp.recorded_listings('restore-hides-6-restore'),
  '{}'::uuid[],
  'and the restore does not record it as put back'
);
select is(pg_temp.recipe('b9e10006-0000-4000-8000-000000000006'::uuid), 'published', 'a recipe that no longer reads a draft is left alone');
select is(
  pg_temp.recorded_recipes('restore-hides-6-restore'),
  '{}'::uuid[],
  'and the restore does not record it as put back'
);

-- ─── Nothing after a take-down ──────────────────────────────────────────────

select is(
  pg_temp.moderate('b9e10005-0000-4000-8000-000000000005'::uuid, 'hide', 'restore-hides-5-hide') ->> 'status',
  'applied',
  'a hide applies'
);
select is(
  pg_temp.moderate('b9e10005-0000-4000-8000-000000000005'::uuid, 'take_down', 'restore-hides-5-take-down') ->> 'status',
  'applied',
  'a take-down of the hidden post applies'
);
select is(
  pg_temp.moderate('b9e10005-0000-4000-8000-000000000005'::uuid, 'restore', 'restore-hides-5-restore') ->> 'status',
  'not_restorable',
  'a taken-down post is still not restored'
);
select is(pg_temp.post_status('b9e10005-0000-4000-8000-000000000005'::uuid), 'hidden', 'it stays hidden');
select is(pg_temp.recipe('b9e10005-0000-4000-8000-000000000005'::uuid), 'draft', 'and its recipe stays a draft');

-- ─── Who may call it ────────────────────────────────────────────────────────

select ok(
  has_function_privilege('service_role', 'public.apply_admin_post_moderation(uuid, uuid, text, text, text)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.apply_admin_post_moderation(uuid, uuid, text, text, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.apply_admin_post_moderation(uuid, uuid, text, text, text)', 'EXECUTE'),
  'post moderation stays callable by the service role only'
);
select is(
  (select prosecdef and proconfig @> array['search_path=public, pg_temp']
   from pg_proc
   where oid = 'public.apply_admin_post_moderation(uuid, uuid, text, text, text)'::regprocedure),
  true,
  'and keeps its definer rights and its pinned search path'
);

select * from finish();

rollback;
