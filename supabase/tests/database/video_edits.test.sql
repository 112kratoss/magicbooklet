-- The video editor's edits: the owner reads theirs under RLS and no client role writes; the service
-- role writes only through the two functions; a save needs the version its page saw; a create and a
-- save sent twice write once; the size the table holds is the one the server counts; an account has
-- its limit; and the account's deletion takes them.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(43);

select ok((select relrowsecurity from pg_class where oid = 'public.video_edits'::regclass), 'video_edits has row-level security enabled');
select is(
  (select count(*)::int from pg_policy
   where polrelid = 'public.video_edits'::regclass and polname = 'authenticated_identity_active' and not polpermissive),
  1,
  'it carries the identity-state restrictive policy'
);
select has_index('public', 'video_edits', 'video_edits_user_updated_idx', 'the creator''s list is indexed by account and change time');

select ok(has_table_privilege('authenticated', 'public.video_edits', 'SELECT'), 'authenticated may read edits (RLS narrows it to their own)');
select ok(not has_table_privilege('authenticated', 'public.video_edits', 'INSERT'), 'authenticated cannot create a row');
select ok(not has_table_privilege('authenticated', 'public.video_edits', 'UPDATE'), 'authenticated cannot change a row');
select ok(not has_table_privilege('authenticated', 'public.video_edits', 'DELETE'), 'authenticated cannot delete a row');
select ok(not has_table_privilege('anon', 'public.video_edits', 'SELECT'), 'anon cannot read edits');
select ok(has_table_privilege('service_role', 'public.video_edits', 'SELECT'), 'the service role reads');
select ok(has_table_privilege('service_role', 'public.video_edits', 'DELETE'), 'the service role deletes');
select ok(not has_table_privilege('service_role', 'public.video_edits', 'INSERT'), 'it creates only through the function');
select ok(not has_table_privilege('service_role', 'public.video_edits', 'UPDATE'), 'it saves only through the function');
select ok(not has_table_privilege('service_role', 'public.video_edits', 'TRUNCATE'), 'it cannot empty the table');

select ok(not has_function_privilege('authenticated', 'public.create_video_edit(uuid, uuid, text, jsonb, jsonb, integer)', 'EXECUTE'), 'authenticated cannot call create_video_edit');
select ok(not has_function_privilege('anon', 'public.create_video_edit(uuid, uuid, text, jsonb, jsonb, integer)', 'EXECUTE'), 'nor can anon');
select ok(not has_function_privilege('authenticated', 'public.save_video_edit(uuid, uuid, integer, text, jsonb, jsonb)', 'EXECUTE'), 'authenticated cannot call save_video_edit');
select ok(not has_function_privilege('anon', 'public.save_video_edit(uuid, uuid, integer, text, jsonb, jsonb)', 'EXECUTE'), 'nor can anon');
select ok(has_function_privilege('service_role', 'public.create_video_edit(uuid, uuid, text, jsonb, jsonb, integer)', 'EXECUTE'), 'the service role creates');
select ok(has_function_privilege('service_role', 'public.save_video_edit(uuid, uuid, integer, text, jsonb, jsonb)', 'EXECUTE'), 'the service role saves');

-- created_at is explicit: auth.users has no default for it.
insert into auth.users (id, email, aud, role, is_anonymous, created_at, updated_at, raw_app_meta_data, raw_user_meta_data) values
  ('7e100000-0000-4000-8000-000000000001'::uuid, 'edit-owner@example.invalid', 'authenticated', 'authenticated', false,
   timezone('utc'::text, now()), timezone('utc'::text, now()), '{}'::jsonb, '{}'::jsonb),
  ('7e200000-0000-4000-8000-000000000002'::uuid, 'edit-other@example.invalid', 'authenticated', 'authenticated', false,
   timezone('utc'::text, now()), timezone('utc'::text, now()), '{}'::jsonb, '{}'::jsonb);

-- Creating, up to the account's limit. An answer is kept in a setting, which every role here can read.
select set_config('edit_test.made', public.create_video_edit(
  '7e100000-0000-4000-8000-000000000001', '7ec00000-0000-4000-8000-00000000000c', 'Rooftop chase',
  '{"name":"Rooftop chase","v":1,"shots":[]}'::jsonb, '{"shots":0}'::jsonb, 2
)::text, true);
select set_config('edit_test.id', current_setting('edit_test.made')::jsonb ->> 'id', true);
select is(current_setting('edit_test.made')::jsonb ->> 'status', 'created', 'an edit is created');
select is((current_setting('edit_test.made')::jsonb ->> 'doc_version')::int, 1, 'at version 1');
select is(
  (select doc_bytes from public.video_edits where id = current_setting('edit_test.id')::uuid),
  (select octet_length(doc::text) from public.video_edits where id = current_setting('edit_test.id')::uuid),
  'its size is the measure the server counts'
);

select is(
  public.create_video_edit('7e100000-0000-4000-8000-000000000001', '7ec00000-0000-4000-8000-00000000000c', 'Again',
    '{"name":"Again"}'::jsonb, '{}'::jsonb, 2) - 'created_at' - 'updated_at',
  jsonb_build_object('status', 'exists', 'id', current_setting('edit_test.id'), 'title', 'Rooftop chase',
    'doc', '{"name":"Rooftop chase","v":1,"shots":[]}'::jsonb, 'doc_version', 1, 'summary', '{"shots":0}'::jsonb),
  'a create sent twice with one key answers the edit it made'
);
select is((select count(*)::int from public.video_edits where user_id = '7e100000-0000-4000-8000-000000000001'), 1, 'and makes no second one');
select is(
  public.create_video_edit('7e200000-0000-4000-8000-000000000002', '7ec00000-0000-4000-8000-00000000000c', 'Theirs', '{"name":"Theirs"}'::jsonb, '{}'::jsonb, 2) ->> 'status',
  'created', 'the same key of another account is that account''s own'
);
select is(
  public.create_video_edit('7e100000-0000-4000-8000-000000000001', null, 'Second', '{"name":"Second"}'::jsonb, '{}'::jsonb, 2) ->> 'status',
  'created', 'a second edit fits a limit of two'
);
select is(
  public.create_video_edit('7e100000-0000-4000-8000-000000000001', null, 'Third', '{"name":"Third"}'::jsonb, '{}'::jsonb, 2) ->> 'status',
  'limit', 'a third is refused at the limit'
);
select throws_ok(
  $$select public.create_video_edit('7e200000-0000-4000-8000-000000000002', null, 'A title', '{"name":"Another"}'::jsonb, '{}'::jsonb, 9)$$,
  '23514', null, 'a title that is not the document''s name is refused'
);
select throws_ok(
  $$select public.create_video_edit('7e200000-0000-4000-8000-000000000002', null, 'A list', '["a"]'::jsonb, '{}'::jsonb, 9)$$,
  '23514', null, 'a document that is not an object is refused'
);
select throws_ok(
  $$select public.create_video_edit('7e200000-0000-4000-8000-000000000002', null, 'Big', jsonb_build_object('name', 'Big', 'x', repeat('a', 250000)), '{}'::jsonb, 9)$$,
  '23514', null, 'a document over the table''s size is refused'
);

-- Saving.
select is(
  public.save_video_edit('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, 1, 'Chase', '{"name":"Chase","v":1}'::jsonb, '{"shots":2}'::jsonb) - 'created_at' - 'updated_at',
  '{"status":"saved","doc_version":2}'::jsonb, 'a save from the version its page saw is written'
);
select is((select title || '/' || (summary ->> 'shots') from public.video_edits where id = current_setting('edit_test.id')::uuid), 'Chase/2', 'title and summary with it');
select is(
  public.save_video_edit('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, 1, 'Chase', '{"v":1,"name":"Chase"}'::jsonb, '{"shots":2}'::jsonb) - 'created_at' - 'updated_at',
  '{"status":"saved","doc_version":2,"replayed":true}'::jsonb, 'the same save sent again is answered as saved'
);
select is((select doc_version from public.video_edits where id = current_setting('edit_test.id')::uuid), 2, 'and written once');
select is(
  public.save_video_edit('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, 1, 'Other', '{"name":"Other"}'::jsonb, '{}'::jsonb) - 'updated_at',
  '{"status":"conflict","doc_version":2}'::jsonb, 'another save from the version before is a conflict'
);
select is(
  public.save_video_edit('7e200000-0000-4000-8000-000000000002', current_setting('edit_test.id')::uuid, 2, 'Mine now', '{"name":"Mine now"}'::jsonb, '{}'::jsonb),
  '{"status":"not_found"}'::jsonb, 'another account''s edit is not found'
);
select is((select title from public.video_edits where id = current_setting('edit_test.id')::uuid), 'Chase', 'and not changed');

-- Reading as the people themselves.
select set_config('request.jwt.claims', '{"sub":"7e200000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;
select is((select array_agg(title order by title) from public.video_edits), array['Theirs'], 'an account reads its own edits and nobody else''s');
select throws_ok($$delete from public.video_edits$$, '42501', null, 'and deletes none by itself');
reset role;
set local role anon;
select throws_ok($$select 1 from public.video_edits$$, '42501', null, 'anon reads nothing');
reset role;

set local role service_role;
delete from public.video_edits where title = 'Second' and user_id = '7e100000-0000-4000-8000-000000000001';
reset role;
select is((select array_agg(title order by title) from public.video_edits where user_id = '7e100000-0000-4000-8000-000000000001'), array['Chase'], 'the service role deletes one');

delete from auth.users where id = '7e100000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.video_edits where user_id = '7e100000-0000-4000-8000-000000000001'), 0, 'an account''s deletion takes its edits');
select is((select count(*)::int from public.video_edits where user_id = '7e200000-0000-4000-8000-000000000002'), 1, 'and nobody else''s');

select * from finish();
rollback;
