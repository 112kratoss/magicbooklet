-- The video editor's edits: the owner reads theirs under RLS and no client role writes; the service
-- role writes only through the two functions; a save needs the version its page saw; a create and a
-- save sent twice write once; the size the table holds is the one the server counts; an account has
-- its limit; a save puts by what it replaces once in half an hour, and a creator by name; and the
-- account's deletion takes them.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(86);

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
select ok(not has_function_privilege('authenticated', 'public.save_video_edit(uuid, uuid, integer, text, jsonb, jsonb, integer)', 'EXECUTE'), 'authenticated cannot call save_video_edit');
select ok(not has_function_privilege('anon', 'public.save_video_edit(uuid, uuid, integer, text, jsonb, jsonb, integer)', 'EXECUTE'), 'nor can anon');
select ok(has_function_privilege('service_role', 'public.create_video_edit(uuid, uuid, text, jsonb, jsonb, integer)', 'EXECUTE'), 'the service role creates');
select ok(has_function_privilege('service_role', 'public.save_video_edit(uuid, uuid, integer, text, jsonb, jsonb, integer)', 'EXECUTE'), 'the service role saves');

-- The versions of an edit, held as the edit is.
select ok((select relrowsecurity from pg_class where oid = 'public.video_edit_versions'::regclass), 'video_edit_versions has row-level security enabled');
select is(
  (select count(*)::int from pg_policy
   where polrelid = 'public.video_edit_versions'::regclass and polname = 'authenticated_identity_active' and not polpermissive),
  1,
  'it carries the identity-state restrictive policy'
);
select has_index('public', 'video_edit_versions', 'video_edit_versions_edit_as_of_idx', 'an edit''s versions are indexed by when they were');
select has_index('public', 'video_edit_versions', 'video_edit_versions_user_idx', 'and by account, for its deletion');
select ok(has_table_privilege('authenticated', 'public.video_edit_versions', 'SELECT'), 'authenticated may read versions (RLS narrows it to their own)');
select ok(not has_table_privilege('authenticated', 'public.video_edit_versions', 'INSERT, UPDATE, DELETE'), 'and writes none');
select ok(not has_table_privilege('anon', 'public.video_edit_versions', 'SELECT'), 'anon cannot read versions');
select ok(has_table_privilege('service_role', 'public.video_edit_versions', 'SELECT') and has_table_privilege('service_role', 'public.video_edit_versions', 'DELETE'), 'the service role reads and deletes');
select ok(not has_table_privilege('service_role', 'public.video_edit_versions', 'INSERT, UPDATE, TRUNCATE'), 'it puts one by only through the function');
select ok(not has_function_privilege('authenticated', 'public.keep_video_edit_version(uuid, uuid, text, integer)', 'EXECUTE'), 'authenticated cannot call keep_video_edit_version');
select ok(not has_function_privilege('anon', 'public.keep_video_edit_version(uuid, uuid, text, integer)', 'EXECUTE'), 'nor can anon');
select ok(has_function_privilege('service_role', 'public.keep_video_edit_version(uuid, uuid, text, integer)', 'EXECUTE'), 'the service role keeps');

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
  $$select public.create_video_edit('7e200000-0000-4000-8000-000000000002', null, 'Big', jsonb_build_object('name', 'Big', 'x', repeat('a', 500000)), '{}'::jsonb, 9)$$,
  '23514', null, 'a document over the table''s size is refused'
);

-- Saving.
select is(
  public.save_video_edit('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, 1, 'Chase', '{"name":"Chase","v":1}'::jsonb, '{"shots":2}'::jsonb, 3) - 'created_at' - 'updated_at',
  '{"status":"saved","doc_version":2}'::jsonb, 'a save from the version its page saw is written'
);
select is((select title || '/' || (summary ->> 'shots') from public.video_edits where id = current_setting('edit_test.id')::uuid), 'Chase/2', 'title and summary with it');
select is(
  public.save_video_edit('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, 1, 'Chase', '{"v":1,"name":"Chase"}'::jsonb, '{"shots":2}'::jsonb, 3) - 'created_at' - 'updated_at',
  '{"status":"saved","doc_version":2,"replayed":true}'::jsonb, 'the same save sent again is answered as saved'
);
select is((select doc_version from public.video_edits where id = current_setting('edit_test.id')::uuid), 2, 'and written once');
select is(
  public.save_video_edit('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, 1, 'Other', '{"name":"Other"}'::jsonb, '{}'::jsonb, 3) - 'updated_at',
  '{"status":"conflict","doc_version":2}'::jsonb, 'another save from the version before is a conflict'
);
select is(
  public.save_video_edit('7e200000-0000-4000-8000-000000000002', current_setting('edit_test.id')::uuid, 2, 'Mine now', '{"name":"Mine now"}'::jsonb, '{}'::jsonb, 3),
  '{"status":"not_found"}'::jsonb, 'another account''s edit is not found'
);
select is((select title from public.video_edits where id = current_setting('edit_test.id')::uuid), 'Chase', 'and not changed');

-- Earlier versions. now() stands still through this file, so what is older is written back by hand.
create function pg_temp.save(p_version integer, p_words text) returns text language sql as $$
  select public.save_video_edit('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, p_version, 'Chase',
    jsonb_build_object('name', 'Chase', 'v', 1, 'words', p_words), '{"shots":2}'::jsonb, 3) ->> 'status';
$$;
create function pg_temp.kept() returns text[] language sql as $$
  select coalesce(array_agg(coalesce(title, '-') || ':' || coalesce(doc ->> 'words', '') order by as_of, created_at), array[]::text[])
  from public.video_edit_versions where edit_id = current_setting('edit_test.id')::uuid;
$$;
create function pg_temp.age(p_by interval) returns void language sql as $$
  update public.video_edit_versions set created_at = created_at - p_by, as_of = as_of - p_by where edit_id = current_setting('edit_test.id')::uuid;
  update public.video_edits set created_at = created_at - p_by, updated_at = updated_at - p_by where id = current_setting('edit_test.id')::uuid;
$$;

select is(pg_temp.kept(), array[]::text[], 'an edit just begun puts nothing by when it is saved');
select pg_temp.age('40 minutes');
select is(pg_temp.save(2, 'one'), 'saved', 'half an hour on it is saved');
select is(pg_temp.kept(), array['-:'], 'and what the save replaced is put by, without a name');
select is(
  (select row(summary ->> 'shots', user_id, as_of = now() - interval '40 minutes')::text from public.video_edit_versions where edit_id = current_setting('edit_test.id')::uuid),
  row('2', '7e100000-0000-4000-8000-000000000001'::uuid, true)::text,
  'with what the list says of it, its account, and when it was that way'
);
select is(pg_temp.save(3, 'two'), 'saved', 'a save a moment later');
select is(pg_temp.kept(), array['-:'], 'puts nothing more by');
select pg_temp.age('40 minutes');
select is(pg_temp.save(3, 'two'), 'saved', 'a save that is sent again');
select is(pg_temp.kept(), array['-:'], 'puts nothing by either');
select is(
  public.keep_video_edit_version('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, 'First cut', 3) - 'id' - 'as_of',
  '{"status":"kept","title":"First cut","summary":{"shots":2}}'::jsonb, 'one is put by with a name'
);
select is(pg_temp.kept(), array['-:', 'First cut:two'], 'beside the other');
select is(public.keep_video_edit_version('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, null, 3) ->> 'title', 'First cut', 'the same again is the one there is');
select is(public.keep_video_edit_version('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, 'Best', 3) ->> 'title', 'Best', 'and takes a new name');
select is(pg_temp.kept(), array['-:', 'Best:two'], 'once');
select pg_temp.age('40 minutes');
select pg_temp.save(4, 'three');
select pg_temp.age('40 minutes');
select pg_temp.save(5, 'four');
select is(pg_temp.kept(), array['-:', 'Best:two', '-:three'], 'with all three places taken');
select pg_temp.age('40 minutes');
select pg_temp.save(6, 'five');
select is(pg_temp.kept(), array['Best:two', '-:three', '-:four'], 'the oldest without a name goes when another comes');
update public.video_edit_versions set title = 'Named' where title is null;
select is(public.keep_video_edit_version('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, 'One more', 3) ->> 'status', 'limit', 'and none with a name does');
select pg_temp.age('40 minutes');
select is(pg_temp.save(7, 'six'), 'saved', 'a save goes on where there is no room for a version');
select is(array_length(pg_temp.kept(), 1), 3, 'and none is lost by it');
-- Looking through the versions: each is put in the edit and saved, and what is on the screen is put by before the next.
update public.video_edit_versions set title = null where title = 'Named';
select is(public.keep_video_edit_version('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, null, 3) ->> 'status', 'kept', 'what is on the screen is put by before the first is opened');
select is(pg_temp.kept(), array['Best:two', '-:four', '-:six'], 'in the place of the oldest without a name');
select is(pg_temp.save(8, 'four'), 'saved', 'an earlier version is put back');
select is(public.keep_video_edit_version('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, null, 3) ->> 'status', 'kept', 'and put by before another');
select is(pg_temp.save(9, 'two'), 'saved', 'the one with a name as well');
select is(public.keep_video_edit_version('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, null, 3) ->> 'title', 'Best', 'which is the one there is, and keeps its name');
select is(pg_temp.kept(), array['Best:two', '-:four', '-:six'], 'no copy is made of either, and none is pushed out');
select is(public.keep_video_edit_version('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, null, 1) ->> 'status', 'kept', 'also where there is no room for one more');
select is(
  public.keep_video_edit_version('7e200000-0000-4000-8000-000000000002', current_setting('edit_test.id')::uuid, 'Mine now', 3),
  '{"status":"not_found"}'::jsonb, 'another account''s edit is not found'
);
select throws_ok(
  $$select public.keep_video_edit_version('7e100000-0000-4000-8000-000000000001', current_setting('edit_test.id')::uuid, repeat('a', 61), 9)$$,
  '23514', null, 'a name too long is refused'
);

-- Reading as the people themselves.
select set_config('request.jwt.claims', '{"sub":"7e200000-0000-4000-8000-000000000002","role":"authenticated"}', true);
set local role authenticated;
select is((select array_agg(title order by title) from public.video_edits), array['Theirs'], 'an account reads its own edits and nobody else''s');
select throws_ok($$delete from public.video_edits$$, '42501', null, 'and deletes none by itself');
select is((select count(*)::int from public.video_edit_versions), 0, 'nor any version of another account''s edit');
reset role;
set local role anon;
select throws_ok($$select 1 from public.video_edits$$, '42501', null, 'anon reads nothing');
reset role;

set local role service_role;
delete from public.video_edits where title = 'Second' and user_id = '7e100000-0000-4000-8000-000000000001';
reset role;
select is((select array_agg(title order by title) from public.video_edits where user_id = '7e100000-0000-4000-8000-000000000001'), array['Chase'], 'the service role deletes one');

-- The server counts the same bytes before it calls: jsonb-doc-bytes.test.ts holds jsonbDocBytes to
-- this number for this document, which has the cases where jsonb's text is not the JSON that was
-- sent (a space after each : and ,, and numbers written with no exponent).
select is(
  pg_catalog.octet_length(
    '{"name":"Bytes","tiny":5e-324,"sin":1.2246467991473532e-16,"big":1e21,"neg":-2.5e-7,"list":[0,1,0,-1.5,true,false,null],"text":"\u00e9\ud83d\ude00\"\\\n","nested":{"a":{},"b":[]}}'::jsonb::text
  ),
  545,
  'jsonb writes the hard-case document in the bytes the server counts for it'
);

delete from auth.users where id = '7e100000-0000-4000-8000-000000000001';
select is((select count(*)::int from public.video_edits where user_id = '7e100000-0000-4000-8000-000000000001'), 0, 'an account''s deletion takes its edits');
select is((select count(*)::int from public.video_edit_versions), 0, 'and their versions');
select is((select count(*)::int from public.video_edits where user_id = '7e200000-0000-4000-8000-000000000002'), 1, 'and nobody else''s');

select * from finish();
rollback;
