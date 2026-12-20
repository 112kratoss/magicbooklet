-- Layout Studio storage: the owner reads their layouts, revisions and exports under RLS and no
-- client role writes them; the service role writes only through the layout functions; a save
-- needs the version its caller saw; saves by one actor inside the window share a revision, and
-- the first row, a restore and another actor's change never do; the history is pruned by count
-- and by bytes with the newest kept; an export names a version the layout has reached; and the
-- account's deletion takes all of it.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(82);

-- Row-level security, the identity-state restriction and the indexes.
select ok((select relrowsecurity from pg_class where oid = 'public.layout_projects'::regclass), 'layout_projects has row-level security enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.layout_project_revisions'::regclass), 'layout_project_revisions has row-level security enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.layout_exports'::regclass), 'layout_exports has row-level security enabled');
select is(
  (select count(*)::int from pg_policy
   where polrelid in ('public.layout_projects'::regclass, 'public.layout_project_revisions'::regclass, 'public.layout_exports'::regclass)
     and polname = 'authenticated_identity_active' and not polpermissive),
  3,
  'each table carries the identity-state restrictive policy'
);
select has_index('public', 'layout_projects', 'layout_projects_user_updated_idx', 'the creator''s list is indexed by account and change time');
select has_index('public', 'layout_project_revisions', 'layout_project_revisions_version_key', 'a layout''s history is read newest first from its version key');
select has_index('public', 'layout_exports', 'layout_exports_project_created_idx', 'a layout''s exports are read newest first from an index');

-- Privileges: the owner reads; no client role writes; the service role reads, deletes a layout
-- and otherwise writes only through the functions.
select ok(has_table_privilege('authenticated', 'public.layout_projects', 'SELECT'), 'authenticated may read layouts (RLS narrows it to their own)');
select ok(not has_table_privilege('authenticated', 'public.layout_projects', 'INSERT'), 'authenticated cannot create a layout row');
select ok(not has_table_privilege('authenticated', 'public.layout_projects', 'UPDATE'), 'authenticated cannot change a layout row');
select ok(not has_table_privilege('authenticated', 'public.layout_projects', 'DELETE'), 'authenticated cannot delete a layout row');
select ok(has_table_privilege('authenticated', 'public.layout_project_revisions', 'SELECT'), 'authenticated may read revisions');
select ok(not has_table_privilege('authenticated', 'public.layout_project_revisions', 'INSERT'), 'authenticated cannot write a revision');
select ok(not has_table_privilege('authenticated', 'public.layout_project_revisions', 'UPDATE'), 'authenticated cannot change a revision');
select ok(not has_table_privilege('authenticated', 'public.layout_project_revisions', 'DELETE'), 'authenticated cannot delete a revision');
select ok(has_table_privilege('authenticated', 'public.layout_exports', 'SELECT'), 'authenticated may read exports');
select ok(not has_table_privilege('authenticated', 'public.layout_exports', 'INSERT'), 'authenticated cannot record an export');
select ok(not has_table_privilege('anon', 'public.layout_projects', 'SELECT'), 'anon cannot read layouts');
select ok(not has_table_privilege('anon', 'public.layout_project_revisions', 'SELECT'), 'anon cannot read revisions');
select ok(not has_table_privilege('anon', 'public.layout_exports', 'SELECT'), 'anon cannot read exports');
select ok(has_table_privilege('service_role', 'public.layout_projects', 'DELETE'), 'the service role deletes a layout');
select ok(not has_table_privilege('service_role', 'public.layout_projects', 'INSERT'), 'the service role creates a layout only through the function');
select ok(not has_table_privilege('service_role', 'public.layout_projects', 'UPDATE'), 'the service role saves a layout only through the function');
select ok(not has_table_privilege('service_role', 'public.layout_project_revisions', 'INSERT'), 'the service role writes history only through the functions');
select ok(not has_table_privilege('service_role', 'public.layout_project_revisions', 'UPDATE'), 'the service role cannot rewrite history');
select ok(not has_table_privilege('service_role', 'public.layout_project_revisions', 'DELETE'), 'the service role cannot delete history by hand');
select ok(not has_table_privilege('service_role', 'public.layout_exports', 'INSERT'), 'the service role records an export only through the function');

select ok(not has_function_privilege('authenticated', 'public.create_layout_project(uuid, text, jsonb, jsonb, text, integer)', 'EXECUTE'), 'authenticated cannot call create_layout_project');
select ok(not has_function_privilege('authenticated', 'public.save_layout_project(uuid, uuid, integer, text, jsonb, jsonb, text, text, integer, integer, bigint)', 'EXECUTE'), 'authenticated cannot call save_layout_project');
select ok(not has_function_privilege('authenticated', 'public.record_layout_export(uuid, uuid, integer, text, text, numeric, integer, text, integer, integer, integer, text, text, bigint, text, text, integer)', 'EXECUTE'), 'authenticated cannot call record_layout_export');
select ok(not has_function_privilege('anon', 'public.save_layout_project(uuid, uuid, integer, text, jsonb, jsonb, text, text, integer, integer, bigint)', 'EXECUTE'), 'anon cannot call save_layout_project');
select ok(has_function_privilege('service_role', 'public.create_layout_project(uuid, text, jsonb, jsonb, text, integer)', 'EXECUTE'), 'the service role creates');
select ok(has_function_privilege('service_role', 'public.save_layout_project(uuid, uuid, integer, text, jsonb, jsonb, text, text, integer, integer, bigint)', 'EXECUTE'), 'the service role saves');
select ok(has_function_privilege('service_role', 'public.record_layout_export(uuid, uuid, integer, text, text, numeric, integer, text, integer, integer, integer, text, text, bigint, text, text, integer)', 'EXECUTE'), 'the service role records exports');

-- created_at is explicit: auth.users has no default for it.
insert into auth.users (id, email, aud, role, is_anonymous, created_at, updated_at, raw_app_meta_data, raw_user_meta_data) values
  ('1a100000-0000-4000-8000-000000000001'::uuid, 'layout-owner@example.invalid', 'authenticated', 'authenticated', false,
   timezone('utc'::text, now()), timezone('utc'::text, now()), '{}'::jsonb, '{}'::jsonb),
  ('1a200000-0000-4000-8000-000000000002'::uuid, 'layout-other@example.invalid', 'authenticated', 'authenticated', false,
   timezone('utc'::text, now()), timezone('utc'::text, now()), '{}'::jsonb, '{}'::jsonb);

-- Creating: the layout and its first revision, up to the account's limit.
-- The answer is kept in a setting, which every role of this transaction can read.
select set_config('layout_test.made', public.create_layout_project(
  '1a100000-0000-4000-8000-000000000001', 'Jetty at dusk',
  '{"name":"Jetty at dusk","version":1,"scenes":[]}'::jsonb, '{"scenes":0}'::jsonb, 'user', 2
)::text, true);
select set_config('layout_test.id', current_setting('layout_test.made')::jsonb ->> 'id', true);

select is(current_setting('layout_test.made')::jsonb ->> 'status', 'created', 'a layout is created');
select is((current_setting('layout_test.made')::jsonb ->> 'doc_version')::int, 1, 'a new layout is at version 1');
select is(
  (select kind || '/' || actor || '/' || doc_version from public.layout_project_revisions
   where project_id = current_setting('layout_test.id')::uuid),
  'create/user/1',
  'its first revision is the layout as it was made'
);
select is(
  public.create_layout_project('1a100000-0000-4000-8000-000000000001', 'Second', '{"name":"Second"}'::jsonb, '{}'::jsonb, 'user', 2) ->> 'status',
  'created',
  'a second layout fits a limit of two'
);
select is(
  public.create_layout_project('1a100000-0000-4000-8000-000000000001', 'Third', '{"name":"Third"}'::jsonb, '{}'::jsonb, 'user', 2) ->> 'status',
  'limit',
  'a third is refused at the limit'
);
select is(
  (select count(*)::int from public.layout_projects where user_id = '1a100000-0000-4000-8000-000000000001'),
  2,
  'and writes nothing'
);
select throws_ok(
  $$select public.create_layout_project('1a200000-0000-4000-8000-000000000002', 'A title', '{"name":"Another name"}'::jsonb, '{}'::jsonb, 'user', 5)$$,
  '23514',
  null,
  'a title that is not the document''s name is refused'
);
select throws_ok(
  $$select public.create_layout_project('1a200000-0000-4000-8000-000000000002', 'A list', '["a"]'::jsonb, '{}'::jsonb, 'user', 5)$$,
  '23514',
  null,
  'a document that is not an object is refused'
);

-- Saving: the version the caller saw, or nothing changes.
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 7,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":2}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000
  ) - 'updated_at',
  '{"status":"conflict","doc_version":1}'::jsonb,
  'a save that names a version the layout is not at is a conflict, and says where the layout is'
);
select is(
  public.save_layout_project(
    '1a200000-0000-4000-8000-000000000002', current_setting('layout_test.id')::uuid, 1,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":2}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000
  ) ->> 'status',
  'not_found',
  'another account cannot save the layout'
);
select is(
  (select doc_version from public.layout_projects where id = current_setting('layout_test.id')::uuid),
  1,
  'neither changed it'
);

select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 1,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":2}'::jsonb, '{"scenes":1}'::jsonb, 'user', 'save', 300, 50, 32000000
  ) - 'updated_at' - 'revision_id',
  '{"status":"saved","doc_version":2,"coalesced":false}'::jsonb,
  'the first save after the layout was made is a revision of its own'
);
select is(
  (select doc ->> 'n' from public.layout_projects where id = current_setting('layout_test.id')::uuid),
  '2',
  'the document is stored'
);
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 2,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":3}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000
  ) - 'updated_at' - 'revision_id',
  '{"status":"saved","doc_version":3,"coalesced":true}'::jsonb,
  'the creator''s next save inside the window joins that revision'
);
select is(
  (select array_agg(kind || ':' || doc_version || ':' || save_count order by doc_version)
   from public.layout_project_revisions where project_id = current_setting('layout_test.id')::uuid),
  array['create:1:1', 'save:3:2'],
  'which now holds the newer document, at the newer version, and counts two saves'
);
select is(
  (select doc ->> 'n' from public.layout_project_revisions
   where project_id = current_setting('layout_test.id')::uuid and kind = 'save'),
  '3',
  'the joined revision holds the latest document'
);

-- The assistant's change is a row of its own (the server passes no window for it), and the
-- creator's save after it does not join the assistant's row.
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 3,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":4}'::jsonb, '{}'::jsonb, 'assistant', 'save', 0, 50, 32000000
  ) ->> 'coalesced',
  'false',
  'an assistant''s save is a revision of its own'
);
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 4,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":5}'::jsonb, '{}'::jsonb, 'assistant', 'save', 0, 50, 32000000
  ) ->> 'coalesced',
  'false',
  'and so is its next one'
);
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 5,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":6}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000
  ) ->> 'coalesced',
  'false',
  'the creator''s save after the assistant''s does not join the assistant''s revision'
);

-- The window is counted from the revision's first save: once it is over, a new revision opens.
update public.layout_project_revisions
set created_at = now() - interval '6 minutes'
where project_id = current_setting('layout_test.id')::uuid and doc_version = 6;
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 6,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":7}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000
  ) ->> 'coalesced',
  'false',
  'a save after the window opens a new revision'
);

-- A restore is a row of its own, and the save after it does not join it.
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 7,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":2}'::jsonb, '{}'::jsonb, 'user', 'restore', 300, 50, 32000000
  ) ->> 'coalesced',
  'false',
  'a restore is a revision of its own, even inside the window'
);
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 8,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":8}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000
  ) ->> 'coalesced',
  'false',
  'and the save after a restore does not join it'
);
select is(
  (select array_agg(kind || ':' || actor || ':' || doc_version order by doc_version)
   from public.layout_project_revisions where project_id = current_setting('layout_test.id')::uuid),
  array['create:user:1', 'save:user:3', 'save:assistant:4', 'save:assistant:5', 'save:user:6', 'save:user:7', 'restore:user:8', 'save:user:9'],
  'the history reads as it happened'
);
select throws_ok(
  $$select public.save_layout_project(
      '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 9,
      'Jetty at dusk', '{"name":"Jetty at dusk"}'::jsonb, '{}'::jsonb, 'user', 'create', 300, 50, 32000000)$$,
  'P0001',
  null,
  'a save cannot claim to be the layout''s first revision'
);
select throws_ok(
  $$select public.save_layout_project(
      '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 9,
      'Jetty at dusk', '{"name":"Jetty at dusk"}'::jsonb, '{}'::jsonb, 'visitor', 'save', 0, 50, 32000000)$$,
  '23514',
  null,
  'nor be made by an actor the history does not know'
);

-- Pruning: by count, then by bytes, the newest always kept.
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 9,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":9}'::jsonb, '{}'::jsonb, 'agent', 'save', 0, 3, 32000000
  ) ->> 'status',
  'saved',
  'a save that keeps three revisions'
);
select is(
  (select array_agg(doc_version order by doc_version)
   from public.layout_project_revisions where project_id = current_setting('layout_test.id')::uuid),
  array[8, 9, 10],
  'leaves the newest three'
);
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 10,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":10}'::jsonb, '{}'::jsonb, 'agent', 'save', 0, 50, 1
  ) ->> 'status',
  'saved',
  'a save whose byte budget holds less than one document'
);
select is(
  (select array_agg(doc_version order by doc_version)
   from public.layout_project_revisions where project_id = current_setting('layout_test.id')::uuid),
  array[11],
  'still keeps the newest revision, and only it'
);

-- Exports: of a version the layout has reached, the owner's own, the newest kept.
select is(
  public.record_layout_export(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 11,
    'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
    'uploads/1a100000-0000-4000-8000-000000000001/clip-1.mp4', 'video/mp4', 250000, null, null, 2
  ) ->> 'status',
  'recorded',
  'an export of the current version is recorded'
);
select is(
  public.record_layout_export(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 12,
    'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
    'uploads/1a100000-0000-4000-8000-000000000001/clip-2.mp4', 'video/mp4', 250000, null, null, 2
  ) - 'export',
  '{"status":"version_unknown","doc_version":11}'::jsonb,
  'an export of a version the layout has not reached is refused'
);
select is(
  public.record_layout_export(
    '1a200000-0000-4000-8000-000000000002', current_setting('layout_test.id')::uuid, 11,
    'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
    'uploads/1a200000-0000-4000-8000-000000000002/clip-3.mp4', 'video/mp4', 250000, null, null, 2
  ) ->> 'status',
  'not_found',
  'another account cannot record an export of the layout'
);
select throws_ok(
  $$select public.record_layout_export(
      '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 11,
      'sc1', 'sh1', 8, 60, '16:9', 1280, 720, 192,
      'uploads/1a100000-0000-4000-8000-000000000001/clip-4.mp4', 'video/mp4', 250000, null, null, 2)$$,
  '23514',
  null,
  'a frame rate the engine does not have is refused'
);
select is(
  public.record_layout_export(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 10,
    'sc1', 'sh2', 4.5, 30, '9:16', 720, 1280, 135,
    'uploads/1a100000-0000-4000-8000-000000000001/clip-5.webm', 'video/webm', 90000,
    'uploads/1a100000-0000-4000-8000-000000000001/first.png', 'uploads/1a100000-0000-4000-8000-000000000001/last.png', 2
  ) -> 'export' ->> 'shot_id',
  'sh2',
  'an export of an earlier version, with its stills, is recorded and answered whole'
);
select is(
  public.record_layout_export(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 11,
    'sc1', 'sh3', 8, 24, '16:9', 1280, 720, 192,
    'uploads/1a100000-0000-4000-8000-000000000001/clip-6.mp4', 'video/mp4', 250000, null, null, 2
  ) ->> 'status',
  'recorded',
  'a third export is recorded'
);
select is(
  (select count(*)::int from public.layout_exports where project_id = current_setting('layout_test.id')::uuid),
  2,
  'and the newest two are kept'
);

-- The owner reads their own rows and nobody else's, and writes nothing.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"1a100000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from public.layout_projects), 2, 'the owner reads their layouts');
select is((select count(*)::int from public.layout_project_revisions), 2, 'and their revisions');
select is((select count(*)::int from public.layout_exports), 2, 'and their exports');
select throws_ok(
  $$update public.layout_projects set title = 'Mine now'$$,
  '42501',
  null,
  'the owner cannot change a layout row past the server'
);
select throws_ok(
  $$select public.save_layout_project(
      '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 11,
      'Jetty at dusk', '{"name":"Jetty at dusk"}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000)$$,
  '42501',
  null,
  'nor call the save function'
);
select set_config('request.jwt.claims', '{"sub":"1a200000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is((select count(*)::int from public.layout_projects), 0, 'another account reads none of them');
select is((select count(*)::int from public.layout_project_revisions), 0, 'nor their revisions');
select is((select count(*)::int from public.layout_exports), 0, 'nor their exports');
reset role;

-- An account being deleted sees nothing through a token it still holds.
update public.profiles set identity_state = 'deleting' where id = '1a100000-0000-4000-8000-000000000001';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"1a100000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from public.layout_projects), 0, 'a deleting account reads none of its layouts');
-- Not set back: a deleting identity cannot be reactivated, and the transaction rolls back.
reset role;

-- The service role deletes a layout, and its history and exports go with it.
set local role service_role;
delete from public.layout_projects where id = current_setting('layout_test.id')::uuid;
reset role;
select is(
  (select count(*)::int from public.layout_project_revisions where project_id = current_setting('layout_test.id')::uuid)
  + (select count(*)::int from public.layout_exports where project_id = current_setting('layout_test.id')::uuid),
  0,
  'deleting a layout removes its revisions and exports'
);

-- Everything goes with its account.
select is(
  public.create_layout_project('1a200000-0000-4000-8000-000000000002', 'Theirs', '{"name":"Theirs"}'::jsonb, '{}'::jsonb, 'user', 5) ->> 'status',
  'created',
  'the other account makes a layout'
);
delete from auth.users where id = '1a200000-0000-4000-8000-000000000002';
select is(
  (select count(*)::int from public.layout_projects where user_id = '1a200000-0000-4000-8000-000000000002')
  + (select count(*)::int from public.layout_project_revisions where user_id = '1a200000-0000-4000-8000-000000000002'),
  0,
  'deleting the account removes its layouts and their history'
);

select * from finish();
rollback;
