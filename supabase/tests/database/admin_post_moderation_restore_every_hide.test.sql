-- A post's restore puts back what every hide since its last restore moved
-- (20270101232642_post_restore_republishes_every_hide.sql).
--
-- A hide drafts the post's published recipe and unlists its marketplace
-- listing, and writes their ids on its audit row. A second hide, on a post that
-- is already hidden, finds nothing on offer and writes two empty lists. The
-- restore used to read the latest hide alone, so after two hides it put nothing
-- back: the post was on show again with its recipe a draft and its listing
-- unlisted, and nothing told the operator or the creator.
--
-- And what a post may offer is asked as it stands when it is restored: one that
-- went private or into the archive while it was hidden comes back on show to
-- whoever may see it, with nothing on offer, and its restore never fails for it.
--
-- Every call below runs in this file's one transaction, where now() never
-- moves. The audit rows are still in the order they were applied because the
-- function reads each row's time from the clock, once it holds the post's lock.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(71);

-- ─── Fixtures ───────────────────────────────────────────────────────────────

insert into auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data, created_at)
values
  ('a9e10001-0000-4000-8000-000000000001'::uuid, 'restore-hides-creator@example.invalid',
   'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, timezone('utc'::text, now())),
  ('a9e10003-0000-4000-8000-000000000003'::uuid, 'restore-hides-leaving@example.invalid',
   'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, timezone('utc'::text, now())),
  ('a9e10002-0000-4000-8000-000000000002'::uuid, 'restore-hides-operator@example.invalid',
   'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, timezone('utc'::text, now()));

update public.profiles
set username = 'restorehidescreator', display_name = 'Restore Hides Creator'
where id = 'a9e10001-0000-4000-8000-000000000001'::uuid;
update public.profiles
set username = 'restorehidesleaving', display_name = 'Restore Hides Leaving'
where id = 'a9e10003-0000-4000-8000-000000000003'::uuid;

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
   'public', 'text', 'external', 'text', 'Changed while hidden fixture post', 'A body long enough to read as real public content.'),
  -- 7: goes private while it is hidden.
  ('b9e10007-0000-4000-8000-000000000007'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Gone private fixture post', 'A body long enough to read as real public content.'),
  -- 8: is archived while it is hidden.
  ('b9e10008-0000-4000-8000-000000000008'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Archived fixture post', 'A body long enough to read as real public content.'),
  -- 9: its recipe is retired while it is hidden.
  ('b9e10009-0000-4000-8000-000000000009'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Retired recipe fixture post', 'A body long enough to read as real public content.'),
  -- 10: becomes link-only while it is hidden.
  ('b9e10010-0000-4000-8000-000000000010'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Link only fixture post', 'A body long enough to read as real public content.'),
  -- 11: its account asks to be deleted while it is hidden.
  ('b9e10011-0000-4000-8000-000000000011'::uuid, 'a9e10003-0000-4000-8000-000000000003'::uuid,
   'public', 'text', 'external', 'text', 'Leaving account fixture post', 'A body long enough to read as real public content.'),
  -- 12: hidden once, and private when it is restored.
  ('b9e10012-0000-4000-8000-000000000012'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Hidden once fixture post', 'A body long enough to read as real public content.'),
  -- 13: restored twice before, its recipe a draft since.
  ('b9e10013-0000-4000-8000-000000000013'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Restored twice fixture post', 'A body long enough to read as real public content.'),
  -- 14: its listing is moved to another post while it is hidden.
  ('b9e10014-0000-4000-8000-000000000014'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Moved listing fixture post', 'A body long enough to read as real public content.'),
  -- 15: has an open report, and another post is restored between.
  ('b9e10015-0000-4000-8000-000000000015'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Reported fixture post', 'A body long enough to read as real public content.'),
  -- 16: has no recipe and no listing of its own.
  ('b9e10016-0000-4000-8000-000000000016'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'public', 'text', 'external', 'text', 'Other fixture post', 'A body long enough to read as real public content.');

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
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10007-0000-4000-8000-000000000007'::uuid, 'b9e10007-0000-4000-8000-000000000007'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Gone private fixture post',
   'On offer before the first hide.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10008-0000-4000-8000-000000000008'::uuid, 'b9e10008-0000-4000-8000-000000000008'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Archived fixture post',
   'On offer before the first hide.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10009-0000-4000-8000-000000000009'::uuid, 'b9e10009-0000-4000-8000-000000000009'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Retired recipe fixture post',
   'On offer before the first hide.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10010-0000-4000-8000-000000000010'::uuid, 'b9e10010-0000-4000-8000-000000000010'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Link only fixture post',
   'On offer before the first hide.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10011-0000-4000-8000-000000000011'::uuid, 'b9e10011-0000-4000-8000-000000000011'::uuid,
   'a9e10003-0000-4000-8000-000000000003'::uuid, 'paid', 'published', 'Leaving account fixture post',
   'On offer before the first hide.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10012-0000-4000-8000-000000000012'::uuid, 'b9e10012-0000-4000-8000-000000000012'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Hidden once fixture post',
   'On offer before the first hide.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10013-0000-4000-8000-000000000013'::uuid, 'b9e10013-0000-4000-8000-000000000013'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Restored twice fixture post',
   'On offer before the first hide.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10014-0000-4000-8000-000000000014'::uuid, 'b9e10014-0000-4000-8000-000000000014'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Moved listing fixture post',
   'On offer before the first hide.', 'A preview long enough to satisfy the marketplace quality gate.',
   'A prompt that is long enough to count as a real resource.', 500),
  ('c9e10015-0000-4000-8000-000000000015'::uuid, 'b9e10015-0000-4000-8000-000000000015'::uuid,
   'a9e10001-0000-4000-8000-000000000001'::uuid, 'paid', 'published', 'Reported fixture post',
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
   'b9e10006-0000-4000-8000-000000000006'::uuid, 'prompt_pack', 'Changed while hidden listing', 500, 'active'),
  ('d9e10007-0000-4000-8000-000000000007'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10007-0000-4000-8000-000000000007'::uuid, 'prompt_pack', 'Gone private listing', 500, 'active'),
  ('d9e10008-0000-4000-8000-000000000008'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10008-0000-4000-8000-000000000008'::uuid, 'prompt_pack', 'Archived listing', 500, 'active'),
  ('d9e10009-0000-4000-8000-000000000009'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10009-0000-4000-8000-000000000009'::uuid, 'prompt_pack', 'Retired recipe listing', 500, 'active'),
  ('d9e10010-0000-4000-8000-000000000010'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10010-0000-4000-8000-000000000010'::uuid, 'prompt_pack', 'Link only listing', 500, 'active'),
  ('d9e10011-0000-4000-8000-000000000011'::uuid, 'a9e10003-0000-4000-8000-000000000003'::uuid,
   'b9e10011-0000-4000-8000-000000000011'::uuid, 'prompt_pack', 'Leaving account listing', 500, 'active'),
  ('d9e10012-0000-4000-8000-000000000012'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10012-0000-4000-8000-000000000012'::uuid, 'prompt_pack', 'Hidden once listing', 500, 'active'),
  ('d9e10013-0000-4000-8000-000000000013'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10013-0000-4000-8000-000000000013'::uuid, 'prompt_pack', 'Restored twice listing', 500, 'active'),
  ('d9e10014-0000-4000-8000-000000000014'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10014-0000-4000-8000-000000000014'::uuid, 'prompt_pack', 'Moved listing listing', 500, 'active'),
  ('d9e10015-0000-4000-8000-000000000015'::uuid, 'a9e10001-0000-4000-8000-000000000001'::uuid,
   'b9e10015-0000-4000-8000-000000000015'::uuid, 'prompt_pack', 'Reported listing', 500, 'active');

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

-- A restore in one line: its answer, then the post, its recipe and its listing as
-- they read afterwards, then how many recipes and listings its own row records.
create function pg_temp.restored(p_post_id uuid, p_key text)
returns text
language plpgsql
as $$
declare
  v_answer jsonb := pg_temp.moderate(p_post_id, 'restore', p_key);
begin
  return concat_ws(' | ',
    v_answer ->> 'status',
    pg_temp.post_status(p_post_id),
    'recipe ' || coalesce(pg_temp.recipe(p_post_id), 'none'),
    'listing ' || coalesce(pg_temp.listing(p_post_id), 'none'),
    'recorded ' || cardinality(pg_temp.recorded_recipes(p_key)) || '+' || cardinality(pg_temp.recorded_listings(p_key))
  );
end;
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

-- ─── What the post may offer as it stands ──────────────────────────────────────

-- Each of these was hidden twice, and something about the post changed before its
-- restore. The post always comes back; what it may not offer does not.

do $$ begin
  perform pg_temp.moderate('b9e10007-0000-4000-8000-000000000007'::uuid, 'hide', 'restore-hides-7-hide-a');
  perform pg_temp.moderate('b9e10007-0000-4000-8000-000000000007'::uuid, 'hide', 'restore-hides-7-hide-b');
end $$;
update public.posts set visibility = 'private' where id = 'b9e10007-0000-4000-8000-000000000007'::uuid;
select is(
  pg_temp.restored('b9e10007-0000-4000-8000-000000000007'::uuid, 'restore-hides-7-restore'),
  'applied | visible | recipe draft | listing unlisted | recorded 0+0',
  'a post that went private while hidden is restored, with nothing put on offer'
);
update public.posts set visibility = 'public' where id = 'b9e10007-0000-4000-8000-000000000007'::uuid;
select is(pg_temp.recipe('b9e10007-0000-4000-8000-000000000007'::uuid), 'published', 'and its recipe is back on offer once its creator makes it public again');

do $$ begin
  perform pg_temp.moderate('b9e10008-0000-4000-8000-000000000008'::uuid, 'hide', 'restore-hides-8-hide-a');
  perform pg_temp.moderate('b9e10008-0000-4000-8000-000000000008'::uuid, 'hide', 'restore-hides-8-hide-b');
end $$;
update public.posts set archived_at = timezone('utc'::text, now()) where id = 'b9e10008-0000-4000-8000-000000000008'::uuid;
select is(
  pg_temp.restored('b9e10008-0000-4000-8000-000000000008'::uuid, 'restore-hides-8-restore'),
  'applied | visible | recipe draft | listing unlisted | recorded 0+0',
  'a post archived while hidden is restored, with nothing put on offer'
);
update public.posts set archived_at = null where id = 'b9e10008-0000-4000-8000-000000000008'::uuid;
select is(pg_temp.recipe('b9e10008-0000-4000-8000-000000000008'::uuid), 'published', 'and its recipe is back on offer once it is out of the archive');

do $$ begin
  perform pg_temp.moderate('b9e10009-0000-4000-8000-000000000009'::uuid, 'hide', 'restore-hides-9-hide-a');
  perform pg_temp.moderate('b9e10009-0000-4000-8000-000000000009'::uuid, 'hide', 'restore-hides-9-hide-b');
end $$;
update public.post_resource_bundles set retired_at = timezone('utc'::text, now()) where id = 'c9e10009-0000-4000-8000-000000000009'::uuid;
select is(
  pg_temp.restored('b9e10009-0000-4000-8000-000000000009'::uuid, 'restore-hides-9-restore'),
  'applied | visible | recipe draft | listing unlisted | recorded 0+0',
  'a recipe retired while the post was hidden stays off, and its listing with it'
);
select isnt(
  (select retired_at from public.post_resource_bundles where id = 'c9e10009-0000-4000-8000-000000000009'::uuid),
  null,
  'and it still reads retired'
);

do $$ begin
  perform pg_temp.moderate('b9e10010-0000-4000-8000-000000000010'::uuid, 'hide', 'restore-hides-10-hide-a');
  perform pg_temp.moderate('b9e10010-0000-4000-8000-000000000010'::uuid, 'hide', 'restore-hides-10-hide-b');
end $$;
update public.posts set visibility = 'unlisted' where id = 'b9e10010-0000-4000-8000-000000000010'::uuid;
select is(
  pg_temp.restored('b9e10010-0000-4000-8000-000000000010'::uuid, 'restore-hides-10-restore'),
  'applied | visible | recipe published | listing unlisted | recorded 1+0',
  'a post shared by link gets its recipe back, and no listing'
);

do $$ begin
  perform pg_temp.moderate('b9e10011-0000-4000-8000-000000000011'::uuid, 'hide', 'restore-hides-11-hide-a');
  perform pg_temp.moderate('b9e10011-0000-4000-8000-000000000011'::uuid, 'hide', 'restore-hides-11-hide-b');
end $$;
insert into public.account_deletion_jobs (user_id) values ('a9e10003-0000-4000-8000-000000000003'::uuid);
select is(
  pg_temp.restored('b9e10011-0000-4000-8000-000000000011'::uuid, 'restore-hides-11-restore'),
  'applied | visible | recipe draft | listing unlisted | recorded 0+0',
  'a post of an account being deleted is restored, with nothing put on offer'
);

-- The same after one hide, which failed before two hides did.
do $$ begin
  perform pg_temp.moderate('b9e10012-0000-4000-8000-000000000012'::uuid, 'hide', 'restore-hides-12-hide-a');
end $$;
update public.posts set visibility = 'private' where id = 'b9e10012-0000-4000-8000-000000000012'::uuid;
select is(
  pg_temp.restored('b9e10012-0000-4000-8000-000000000012'::uuid, 'restore-hides-12-restore'),
  'applied | visible | recipe draft | listing unlisted | recorded 0+0',
  'one hide of a post that went private does not keep it from being restored'
);

do $$ begin
  perform pg_temp.moderate('b9e10014-0000-4000-8000-000000000014'::uuid, 'hide', 'restore-hides-14-hide-a');
  perform pg_temp.moderate('b9e10014-0000-4000-8000-000000000014'::uuid, 'hide', 'restore-hides-14-hide-b');
end $$;
update public.marketplace_assets set post_id = 'b9e10016-0000-4000-8000-000000000016'::uuid where id = 'd9e10014-0000-4000-8000-000000000014'::uuid;
select is(
  pg_temp.restored('b9e10014-0000-4000-8000-000000000014'::uuid, 'restore-hides-14-restore'),
  'applied | visible | recipe published | listing none | recorded 1+0',
  'a listing moved to another post is not this restore''s to put back'
);
select is(pg_temp.listing('b9e10016-0000-4000-8000-000000000016'::uuid), 'unlisted', 'and it stays unlisted where it is');

-- ─── The post's own last restore, and no other ─────────────────────────────────

-- Two restores lie behind this one, and the hide between them recorded a recipe its
-- creator has drafted since.
do $$ begin
  perform pg_temp.moderate('b9e10013-0000-4000-8000-000000000013'::uuid, 'hide', 'restore-hides-13-hide-a');
end $$;
select is(
  pg_temp.restored('b9e10013-0000-4000-8000-000000000013'::uuid, 'restore-hides-13-restore-a'),
  'applied | visible | recipe published | listing active | recorded 1+1',
  'a first restore puts both back'
);
do $$ begin
  perform pg_temp.moderate('b9e10013-0000-4000-8000-000000000013'::uuid, 'hide', 'restore-hides-13-hide-b');
end $$;
select is(
  pg_temp.restored('b9e10013-0000-4000-8000-000000000013'::uuid, 'restore-hides-13-restore-b'),
  'applied | visible | recipe published | listing active | recorded 1+1',
  'a second restore puts both back'
);
update public.post_resource_bundles set status = 'draft' where id = 'c9e10013-0000-4000-8000-000000000013'::uuid;
update public.marketplace_assets set status = 'unlisted' where id = 'd9e10013-0000-4000-8000-000000000013'::uuid;
do $$ begin
  perform pg_temp.moderate('b9e10013-0000-4000-8000-000000000013'::uuid, 'hide', 'restore-hides-13-hide-c');
end $$;

-- Another post is restored between this one's hides and its restore.
insert into public.post_reports (post_id, reason, status) values ('b9e10015-0000-4000-8000-000000000015'::uuid, 'other', 'open');
do $$ begin
  perform pg_temp.moderate('b9e10015-0000-4000-8000-000000000015'::uuid, 'hide', 'restore-hides-15-hide-a');
  perform pg_temp.moderate('b9e10015-0000-4000-8000-000000000015'::uuid, 'hide', 'restore-hides-15-hide-b');
end $$;
select is(
  pg_temp.restored('b9e10013-0000-4000-8000-000000000013'::uuid, 'restore-hides-13-restore-c'),
  'applied | visible | recipe draft | listing unlisted | recorded 0+0',
  'hides from before the latest of a post''s restores put nothing back'
);
select is(
  pg_temp.restored('b9e10015-0000-4000-8000-000000000015'::uuid, 'restore-hides-15-restore'),
  'applied | flagged | recipe published | listing active | recorded 1+1',
  'another post''s restore is not this post''s, and a post with an open report comes back flagged'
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
