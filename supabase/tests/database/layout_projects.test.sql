-- Layout Studio storage: the owner reads their layouts, revisions and exports under RLS and no
-- client role writes them; the service role writes only through the layout functions; a save
-- needs the version its caller saw; saves by one actor inside the window share a revision, and
-- the first row, a restore and another actor's change never do; the history is pruned by count
-- and by bytes with the newest kept; an export names a version the layout has reached; and the
-- account's deletion takes all of it. Also: a create's key makes one layout however often it is
-- sent; a save that landed and is sent again is answered as saved; doc_bytes is the measure the
-- server counts; an account's histories are cut to its byte budget; and a revision, an export and
-- an export's files belong to the layout's account by the tables' own rules; and a clip has one
-- record, however often it is recorded.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(134);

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

select ok(not has_function_privilege('authenticated', 'public.create_layout_project(uuid, uuid, text, jsonb, jsonb, text, integer, bigint)', 'EXECUTE'), 'authenticated cannot call create_layout_project');
select ok(not has_function_privilege('authenticated', 'public.save_layout_project(uuid, uuid, integer, text, jsonb, jsonb, text, text, integer, integer, bigint, bigint)', 'EXECUTE'), 'authenticated cannot call save_layout_project');
select ok(not has_function_privilege('authenticated', 'public.record_layout_export(uuid, uuid, integer, text, text, numeric, integer, text, integer, integer, integer, text, text, bigint, text, text, integer)', 'EXECUTE'), 'authenticated cannot call record_layout_export');
select ok(not has_function_privilege('anon', 'public.save_layout_project(uuid, uuid, integer, text, jsonb, jsonb, text, text, integer, integer, bigint, bigint)', 'EXECUTE'), 'anon cannot call save_layout_project');
select ok(not has_function_privilege('anon', 'public.create_layout_project(uuid, uuid, text, jsonb, jsonb, text, integer, bigint)', 'EXECUTE'), 'anon cannot call create_layout_project');
select ok(not has_function_privilege('anon', 'public.record_layout_export(uuid, uuid, integer, text, text, numeric, integer, text, integer, integer, integer, text, text, bigint, text, text, integer)', 'EXECUTE'), 'anon cannot call record_layout_export');
select ok(not has_function_privilege('authenticated', 'public.fit_layout_account_bytes(uuid, bigint)', 'EXECUTE'), 'authenticated cannot run the account''s byte pass');
select ok(not has_function_privilege('service_role', 'public.fit_layout_account_bytes(uuid, bigint)', 'EXECUTE'), 'nor can the service role: it is the two functions'' own');
select ok(not has_function_privilege('authenticated', 'public.delete_layout_project(uuid, uuid)', 'EXECUTE'), 'authenticated cannot call delete_layout_project');
select ok(not has_function_privilege('anon', 'public.delete_layout_project(uuid, uuid)', 'EXECUTE'), 'nor can anon');
select ok(has_function_privilege('service_role', 'public.delete_layout_project(uuid, uuid)', 'EXECUTE'), 'the service role deletes');
select ok(has_function_privilege('service_role', 'public.create_layout_project(uuid, uuid, text, jsonb, jsonb, text, integer, bigint)', 'EXECUTE'), 'the service role creates');
select ok(has_function_privilege('service_role', 'public.save_layout_project(uuid, uuid, integer, text, jsonb, jsonb, text, text, integer, integer, bigint, bigint)', 'EXECUTE'), 'the service role saves');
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
  '1a100000-0000-4000-8000-000000000001', null, 'Jetty at dusk',
  '{"name":"Jetty at dusk","version":1,"scenes":[]}'::jsonb, '{"scenes":0}'::jsonb, 'user', 2, 100000000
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
select set_config('layout_test.second_made', public.create_layout_project(
  '1a100000-0000-4000-8000-000000000001', null, 'Second', '{"name":"Second"}'::jsonb, '{}'::jsonb, 'user', 2, 100000000
)::text, true);
select set_config('layout_test.second', current_setting('layout_test.second_made')::jsonb ->> 'id', true);
select is(current_setting('layout_test.second_made')::jsonb ->> 'status', 'created', 'a second layout fits a limit of two');
select is(
  public.create_layout_project('1a100000-0000-4000-8000-000000000001', null, 'Third', '{"name":"Third"}'::jsonb, '{}'::jsonb, 'user', 2, 100000000) ->> 'status',
  'limit',
  'a third is refused at the limit'
);
select is(
  (select count(*)::int from public.layout_projects where user_id = '1a100000-0000-4000-8000-000000000001'),
  2,
  'and writes nothing'
);
select throws_ok(
  $$select public.create_layout_project('1a200000-0000-4000-8000-000000000002', null, 'A title', '{"name":"Another name"}'::jsonb, '{}'::jsonb, 'user', 5, 100000000)$$,
  '23514',
  null,
  'a title that is not the document''s name is refused'
);
select throws_ok(
  $$select public.create_layout_project('1a200000-0000-4000-8000-000000000002', null, 'A list', '["a"]'::jsonb, '{}'::jsonb, 'user', 5, 100000000)$$,
  '23514',
  null,
  'a document that is not an object is refused'
);

-- A create's key: sent twice, it makes one layout, and the second answer is the first's layout.
select set_config('layout_test.keyed', public.create_layout_project(
  '1a100000-0000-4000-8000-000000000001', '5e500000-0000-4000-8000-000000000005',
  'Keyed', '{"name":"Keyed","n":1}'::jsonb, '{"scenes":1}'::jsonb, 'user', 3, 100000000
)::text, true);
select is(current_setting('layout_test.keyed')::jsonb ->> 'status', 'created', 'a create with a key makes a layout');
select is(
  public.create_layout_project(
    '1a100000-0000-4000-8000-000000000001', '5e500000-0000-4000-8000-000000000005',
    'Keyed again', '{"name":"Keyed again","n":2}'::jsonb, '{}'::jsonb, 'user', 3, 100000000
  ) - 'created_at' - 'updated_at',
  pg_catalog.jsonb_build_object(
    'status', 'exists', 'id', current_setting('layout_test.keyed')::jsonb ->> 'id', 'title', 'Keyed',
    'doc', '{"name":"Keyed","n":1}'::jsonb, 'doc_version', 1, 'summary', '{"scenes":1}'::jsonb
  ),
  'the same key again answers the layout it made, as it is stored, whatever the second request carried'
);
select is(
  (select count(*)::int from public.layout_projects where user_id = '1a100000-0000-4000-8000-000000000001'),
  3,
  'and makes no second layout, though the account is now at its limit of three'
);
select is(
  (select count(*)::int from public.layout_project_revisions
   where project_id = (current_setting('layout_test.keyed')::jsonb ->> 'id')::uuid),
  1,
  'nor a second first revision'
);
select is(
  public.create_layout_project(
    '1a100000-0000-4000-8000-000000000001', '5e600000-0000-4000-8000-000000000006',
    'Fourth', '{"name":"Fourth"}'::jsonb, '{}'::jsonb, 'user', 3, 100000000
  ) ->> 'status',
  'limit',
  'another key is a new layout, and is refused at the limit'
);
select is(
  public.create_layout_project(
    '1a200000-0000-4000-8000-000000000002', '5e500000-0000-4000-8000-000000000005',
    'Theirs, same key', '{"name":"Theirs, same key"}'::jsonb, '{}'::jsonb, 'user', 3, 100000000
  ) ->> 'status',
  'created',
  'a key is its account''s own: another account''s create with the same key makes its own layout'
);
-- Back to the two layouts the rest of this file counts.
delete from public.layout_projects
where create_key = '5e500000-0000-4000-8000-000000000005';

-- Bytes. doc_bytes is octet_length(doc::text). The server counts the same bytes before it calls:
-- layout-projects.test.ts holds layoutDocBytes to this number for this document, which has the
-- cases where jsonb's text is not the JSON that was sent (a space after each : and ,, and
-- numbers written with no exponent).
select is(
  pg_catalog.octet_length(
    '{"name":"Bytes","tiny":5e-324,"sin":1.2246467991473532e-16,"big":1e21,"neg":-2.5e-7,"list":[0,1,0,-1.5,true,false,null],"text":"\u00e9\ud83d\ude00\"\\\n","nested":{"a":{},"b":[]}}'::jsonb::text
  ),
  545,
  'jsonb writes the hard-case document in the bytes the server counts for it'
);
select throws_ok(
  $$select public.create_layout_project(
      '1a200000-0000-4000-8000-000000000002', null, 'Big',
      pg_catalog.jsonb_build_object('name', 'Big', 'pad', pg_catalog.repeat('x', 3000000)), '{}'::jsonb, 'user', 5, 100000000)$$,
  '23514',
  null,
  'a document over the tables'' own cap is refused by their check'
);
select is(
  (select doc_bytes from public.layout_projects where id = current_setting('layout_test.id')::uuid),
  pg_catalog.octet_length('{"name":"Jetty at dusk","version":1,"scenes":[]}'::jsonb::text),
  'a layout''s doc_bytes is the length of its document as jsonb writes it'
);

-- Saving: the version the caller saw, or nothing changes.
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 7,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":2}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000
  ) - 'updated_at',
  '{"status":"conflict","doc_version":1}'::jsonb,
  'a save that names a version the layout is not at is a conflict, and says where the layout is'
);
select is(
  public.save_layout_project(
    '1a200000-0000-4000-8000-000000000002', current_setting('layout_test.id')::uuid, 1,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":2}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000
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
    'Jetty at dusk', '{"name":"Jetty at dusk","n":2}'::jsonb, '{"scenes":1}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000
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
    'Jetty at dusk', '{"name":"Jetty at dusk","n":3}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000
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
    'Jetty at dusk', '{"name":"Jetty at dusk","n":4}'::jsonb, '{}'::jsonb, 'assistant', 'save', 0, 50, 32000000, 100000000
  ) ->> 'coalesced',
  'false',
  'an assistant''s save is a revision of its own'
);
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 4,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":5}'::jsonb, '{}'::jsonb, 'assistant', 'save', 0, 50, 32000000, 100000000
  ) ->> 'coalesced',
  'false',
  'and so is its next one'
);
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 5,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":6}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000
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
    'Jetty at dusk', '{"name":"Jetty at dusk","n":7}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000
  ) ->> 'coalesced',
  'false',
  'a save after the window opens a new revision'
);

-- A restore is a row of its own, and the save after it does not join it.
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 7,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":2}'::jsonb, '{}'::jsonb, 'user', 'restore', 300, 50, 32000000, 100000000
  ) ->> 'coalesced',
  'false',
  'a restore is a revision of its own, even inside the window'
);
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 8,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":8}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000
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
      'Jetty at dusk', '{"name":"Jetty at dusk"}'::jsonb, '{}'::jsonb, 'user', 'create', 300, 50, 32000000, 100000000)$$,
  'P0001',
  null,
  'a save cannot claim to be the layout''s first revision'
);
select throws_ok(
  $$select public.save_layout_project(
      '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 9,
      'Jetty at dusk', '{"name":"Jetty at dusk"}'::jsonb, '{}'::jsonb, 'visitor', 'save', 0, 50, 32000000, 100000000)$$,
  '23514',
  null,
  'nor be made by an actor the history does not know'
);

-- Pruning: by count, then by bytes, the newest always kept, and the newest the creator made
-- (version 9 here: every save after it is an agent's).
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 9,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":9}'::jsonb, '{}'::jsonb, 'agent', 'save', 0, 3, 32000000, 100000000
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
    'Jetty at dusk', '{"name":"Jetty at dusk","n":10}'::jsonb, '{}'::jsonb, 'agent', 'save', 0, 50, 1, 100000000
  ) ->> 'status',
  'saved',
  'a save whose byte budget holds less than one document'
);
select is(
  (select array_agg(doc_version order by doc_version)
   from public.layout_project_revisions where project_id = current_setting('layout_test.id')::uuid),
  array[9, 11],
  'still keeps the newest revision and the newest the creator made, and only them'
);
-- An agent at work: more saves than the count holds, and the creator's last one is still there,
-- inside the count and not beside it.
select is(
  (select pg_catalog.string_agg(saved ->> 'status', ',' order by n)
   from (select n, public.save_layout_project(
           '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 10 + n,
           'Jetty at dusk', pg_catalog.jsonb_build_object('name', 'Jetty at dusk', 'n', 100 + n), '{}'::jsonb,
           'agent', 'save', 0, 3, 32000000, 100000000) as saved
         from pg_catalog.generate_series(1, 5) as n) made),
  'saved,saved,saved,saved,saved',
  'an agent saves five times where three revisions are kept'
);
select is(
  (select pg_catalog.array_agg(actor || ':' || doc_version || ':' || (doc ->> 'n') order by doc_version)
   from public.layout_project_revisions where project_id = current_setting('layout_test.id')::uuid),
  array['user:9:8', 'agent:15:104', 'agent:16:105'],
  'the creator''s newest revision is kept as they left it, and the agent''s oldest go instead'
);
-- Only the creator's: the assistant's and an agent's newest are kept by nothing but the limits.
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 16,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":11}'::jsonb, '{}'::jsonb, 'user', 'save', 0, 1, 32000000, 100000000
  ) ->> 'status',
  'saved',
  'the creator saves on top of the agent''s work'
);
select is(
  (select pg_catalog.array_agg(actor || ':' || doc_version order by doc_version)
   from public.layout_project_revisions where project_id = current_setting('layout_test.id')::uuid),
  array['user:17'],
  'and one revision is then both: the creator''s older one is not kept beside it, nor the agent''s newest'
);

-- Exports: of a version the layout has reached, the owner's own, the newest kept.
select is(
  public.record_layout_export(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 17,
    'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
    'uploads/1a100000-0000-4000-8000-000000000001/clip-1.mp4', 'video/mp4', 250000, null, null, 2
  ) ->> 'status',
  'recorded',
  'an export of the current version is recorded'
);
-- A clip has one record. Recorded again for the same layout (the first answer was lost), the
-- record it has is answered and nothing is written; for another layout it is refused.
select has_index('public', 'layout_exports', 'layout_exports_clip_path_key', 'a clip''s path is unique among exports');
select is(
  public.record_layout_export(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 17,
    'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
    'uploads/1a100000-0000-4000-8000-000000000001/clip-1.mp4', 'video/mp4', 250000, null, null, 2
  ) - 'export',
  '{"status":"recorded","replayed":true}'::jsonb,
  'the same clip recorded again for its layout is answered as recorded, and as a repeat'
);
select is(
  (select count(*)::int || ':' || pg_catalog.min(shot_id) from public.layout_exports
   where clip_path = 'uploads/1a100000-0000-4000-8000-000000000001/clip-1.mp4'),
  '1:sh1',
  'and there is still one record of it'
);
select is(
  public.record_layout_export(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.second')::uuid, 1,
    'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
    'uploads/1a100000-0000-4000-8000-000000000001/clip-1.mp4', 'video/mp4', 250000, null, null, 2
  ),
  '{"status":"clip_taken"}'::jsonb,
  'the same clip recorded for another layout is refused, and nothing is written'
);
select is(
  public.record_layout_export(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 18,
    'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
    'uploads/1a100000-0000-4000-8000-000000000001/clip-2.mp4', 'video/mp4', 250000, null, null, 2
  ) - 'export',
  '{"status":"version_unknown","doc_version":17}'::jsonb,
  'an export of a version the layout has not reached is refused'
);
select is(
  public.record_layout_export(
    '1a200000-0000-4000-8000-000000000002', current_setting('layout_test.id')::uuid, 17,
    'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
    'uploads/1a200000-0000-4000-8000-000000000002/clip-3.mp4', 'video/mp4', 250000, null, null, 2
  ) ->> 'status',
  'not_found',
  'another account cannot record an export of the layout'
);
select throws_ok(
  $$select public.record_layout_export(
      '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 17,
      'sc1', 'sh1', 8, 60, '16:9', 1280, 720, 192,
      'uploads/1a100000-0000-4000-8000-000000000001/clip-4.mp4', 'video/mp4', 250000, null, null, 2)$$,
  '23514',
  null,
  'a frame rate the engine does not have is refused'
);
select throws_ok(
  $$select public.record_layout_export(
      '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 17,
      'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
      'uploads/1a200000-0000-4000-8000-000000000002/clip-4.mp4', 'video/mp4', 250000, null, null, 2)$$,
  '23514',
  null,
  'a clip in another account''s upload folder is refused by the table, whatever called the function'
);
select throws_ok(
  $$select public.record_layout_export(
      '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 17,
      'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
      'uploads/1a100000-0000-4000-8000-000000000001/../1a200000-0000-4000-8000-000000000002/clip-4.mp4', 'video/mp4', 250000, null, null, 2)$$,
  '23514',
  null,
  'so is a path that steps out of the account''s own folder'
);
select throws_ok(
  $$select public.record_layout_export(
      '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 17,
      'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
      'uploads/1a100000-0000-4000-8000-000000000001/clip-4.mp4', 'video/mp4', 250000,
      'uploads/1a100000-0000-4000-8000-000000000001/first.png', 'generated/1a100000-0000-4000-8000-000000000001/last.png', 2)$$,
  '23514',
  null,
  'and a still outside the upload folder'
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
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 17,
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

-- A clip whose record goes between the insert that met it and the read that looks for it. An insert
-- that steps aside still fires its statement's triggers, so one that deletes the record after it
-- stands in for the other session.
select public.record_layout_export(
  '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.second')::uuid, 1,
  'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
  'uploads/1a100000-0000-4000-8000-000000000001/clip-race.mp4', 'video/mp4', 250000, null, null, 9
);
create function pg_temp.lose_the_record() returns trigger language plpgsql as $race$
begin
  delete from public.layout_exports where clip_path like '%/clip-race.mp4' and shot_id = 'sh1';
  return null;
end;
$race$;
create trigger layout_test_lose_the_record after insert on public.layout_exports
  for each statement execute function pg_temp.lose_the_record();
select is(
  (select (answer ->> 'status') || ':' || (answer -> 'export' ->> 'shot_id') || ':' || coalesce(answer ->> 'replayed', 'new')
   from (select public.record_layout_export(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 17,
    'sc1', 'sh9', 8, 24, '16:9', 1280, 720, 192,
    'uploads/1a100000-0000-4000-8000-000000000001/clip-race.mp4', 'video/mp4', 250000, null, null, 9
  ) as answer) made),
  'recorded:sh9:new',
  'a clip whose record went before it could be read is recorded, not said to be another layout''s'
);
-- And where another record takes its place every time, the call fails as one to send again.
create function pg_temp.keep_a_record() returns trigger language plpgsql as $race$
begin
  if pg_catalog.pg_trigger_depth() = 1 then
    delete from public.layout_exports where clip_path like '%/clip-race.mp4';
    insert into public.layout_exports
      (project_id, user_id, doc_version, scene_id, shot_id, duration_s, fps, aspect, width, height, frame_count, clip_path, clip_content_type, clip_bytes)
    values
      (current_setting('layout_test.second')::uuid, '1a100000-0000-4000-8000-000000000001', 1, 'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
       'uploads/1a100000-0000-4000-8000-000000000001/clip-race.mp4', 'video/mp4', 1);
  end if;
  return null;
end;
$race$;
create trigger layout_test_keep_a_record before insert on public.layout_exports
  for each statement execute function pg_temp.keep_a_record();
drop trigger layout_test_lose_the_record on public.layout_exports;
create function pg_temp.lose_it_again() returns trigger language plpgsql as $race$
begin
  if pg_catalog.pg_trigger_depth() = 1 then
    delete from public.layout_exports where clip_path like '%/clip-race.mp4';
  end if;
  return null;
end;
$race$;
create trigger layout_test_lose_it_again after insert on public.layout_exports
  for each statement execute function pg_temp.lose_it_again();
select throws_ok(
  $$select public.record_layout_export(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 17,
    'sc1', 'sh9', 8, 24, '16:9', 1280, 720, 192,
    'uploads/1a100000-0000-4000-8000-000000000001/clip-race.mp4', 'video/mp4', 250000, null, null, 9
  )$$,
  'LAY02',
  null,
  'and one that keeps losing the race fails as a call to send again'
);
drop trigger layout_test_keep_a_record on public.layout_exports;
drop trigger layout_test_lose_it_again on public.layout_exports;
delete from public.layout_exports where clip_path like '%/clip-race.mp4';

-- A revision's and an export's account is its layout's account, whatever writes the row.
select throws_ok(
  $$insert into public.layout_project_revisions (project_id, user_id, actor, kind, title, doc, doc_bytes, doc_version)
    values (current_setting('layout_test.id')::uuid, '1a200000-0000-4000-8000-000000000002', 'user', 'save', 'Not theirs', '{"name":"Not theirs"}', 21, 99)$$,
  '23503',
  null,
  'a revision cannot be filed under an account that does not own its layout'
);
select throws_ok(
  $$insert into public.layout_exports (project_id, user_id, doc_version, scene_id, shot_id, duration_s, fps, aspect, width, height, frame_count, clip_path, clip_content_type, clip_bytes)
    values (current_setting('layout_test.id')::uuid, '1a200000-0000-4000-8000-000000000002', 1, 'sc1', 'sh1', 8, 24, '16:9', 1280, 720, 192,
            'uploads/1a200000-0000-4000-8000-000000000002/clip.mp4', 'video/mp4', 1)$$,
  '23503',
  null,
  'nor an export'
);

-- A save that landed and is sent again (its answer was lost) is answered as saved, once.
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.second')::uuid, 1,
    'Second', '{"name":"Second","n":2}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000
  ) - 'updated_at' - 'revision_id',
  '{"status":"saved","doc_version":2,"coalesced":false}'::jsonb,
  'a save lands'
);
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.second')::uuid, 1,
    'Second', '{"n":2,"name":"Second"}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000
  ) - 'updated_at',
  pg_catalog.jsonb_build_object(
    'status', 'saved', 'doc_version', 2, 'coalesced', false, 'replayed', true,
    'revision_id', (select id from public.layout_project_revisions
                    where project_id = current_setting('layout_test.second')::uuid and doc_version = 2)
  ),
  'the same save again, from the version before, is answered as saved and names the revision it made'
);
select is(
  (select doc_version || ':' || (select pg_catalog.string_agg(r.kind || ':' || r.doc_version || ':' || r.save_count, ',' order by r.doc_version)
                                 from public.layout_project_revisions r where r.project_id = p.id)
   from public.layout_projects p where p.id = current_setting('layout_test.second')::uuid),
  '2:create:1:1,save:2:1',
  'and writes nothing: the layout is where the first one left it'
);
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.second')::uuid, 1,
    'Second', '{"name":"Second","n":3}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000
  ) - 'updated_at',
  '{"status":"conflict","doc_version":2}'::jsonb,
  'a different document from the version before is still a conflict'
);
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.second')::uuid, 1,
    'Second renamed', '{"name":"Second renamed","n":2}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000
  ) ->> 'status',
  'conflict',
  'and so is the same document under another title'
);

-- The window's edge: a revision opened exactly a window ago takes no more saves; one a second
-- younger does.
update public.layout_project_revisions
set created_at = now() - interval '300 seconds'
where project_id = current_setting('layout_test.second')::uuid and doc_version = 2;
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.second')::uuid, 2,
    'Second', '{"name":"Second","n":3}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000
  ) ->> 'coalesced',
  'false',
  'a save exactly a window after the revision opened starts a new one'
);
update public.layout_project_revisions
set created_at = now() - interval '299 seconds'
where project_id = current_setting('layout_test.second')::uuid and doc_version = 3;
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.second')::uuid, 3,
    'Second', '{"name":"Second","n":4}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000
  ) ->> 'coalesced',
  'true',
  'and a save a second inside the window joins it'
);

-- The account's byte budget. Two layouts with a history each, all the creator's but the last of
-- the first: the first at versions 17 and 18, the second at 1, 2 and 4. The first's 17 is the
-- oldest of all, and is the creator's newest of that layout.
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 17,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":12}'::jsonb, '{}'::jsonb, 'agent', 'save', 0, 50, 32000000, 100000000
  ) ->> 'status',
  'saved',
  'the first layout gains a second revision'
);
update public.layout_project_revisions set updated_at = now() - interval '3 hours'
where project_id = current_setting('layout_test.second')::uuid and doc_version = 1;
update public.layout_project_revisions set updated_at = now() - interval '2 hours'
where project_id = current_setting('layout_test.second')::uuid and doc_version = 2;
update public.layout_project_revisions set updated_at = now() - interval '4 hours'
where project_id = current_setting('layout_test.id')::uuid and doc_version = 17;
update public.layout_project_revisions set updated_at = now() - interval '1 hour'
where project_id = current_setting('layout_test.second')::uuid and doc_version = 4;
-- A budget that holds, to the byte, both documents, the newest revision of each, the newest the
-- creator made of each (first 17, second 4), and the most recent of the rest (second 2).
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.second')::uuid, 4,
    'Second', '{"name":"Second","n":5}'::jsonb, '{}'::jsonb, 'agent', 'save', 0, 50, 32000000,
    (select doc_bytes from public.layout_projects where id = current_setting('layout_test.id')::uuid)
    + 2 * pg_catalog.octet_length('{"name":"Second","n":5}'::jsonb::text)
    + (select pg_catalog.sum(doc_bytes) from public.layout_project_revisions
       where project_id = current_setting('layout_test.id')::uuid)
    + (select doc_bytes from public.layout_project_revisions
       where project_id = current_setting('layout_test.second')::uuid and doc_version = 4)
    + (select doc_bytes from public.layout_project_revisions
       where project_id = current_setting('layout_test.second')::uuid and doc_version = 2)
  ) ->> 'status',
  'saved',
  'a save into an account over its byte budget is taken'
);
select is(
  (select pg_catalog.string_agg(
            case when project_id = current_setting('layout_test.id')::uuid then 'first' else 'second' end || ':' || doc_version,
            ',' order by project_id = current_setting('layout_test.second')::uuid, doc_version)
   from public.layout_project_revisions where user_id = '1a100000-0000-4000-8000-000000000001'),
  'first:17,first:18,second:2,second:4,second:5',
  'and the account''s oldest revisions go, but not the creator''s newest of a layout, though it is the oldest of all'
);
-- One byte short of both documents with what is always kept of each: the history cannot be cut to
-- fit without taking a layout's newest revision or the creator's newest, so the save is refused.
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.second')::uuid, 5,
    'Second', '{"name":"Second","n":6}'::jsonb, '{}'::jsonb, 'agent', 'save', 0, 50, 32000000,
    (select doc_bytes from public.layout_projects where id = current_setting('layout_test.id')::uuid)
    + 2 * pg_catalog.octet_length('{"name":"Second","n":6}'::jsonb::text)
    + (select doc_bytes from public.layout_project_revisions
       where project_id = current_setting('layout_test.id')::uuid and doc_version = 18)
    + (select doc_bytes from public.layout_project_revisions
       where project_id = current_setting('layout_test.id')::uuid and doc_version = 17)
    + (select doc_bytes from public.layout_project_revisions
       where project_id = current_setting('layout_test.second')::uuid and doc_version = 4)
    - 1
  ) ->> 'status',
  'budget',
  'a save is refused when the documents with the revisions always kept would not fit the budget'
);
select is(
  (select (select doc_version from public.layout_projects where id = current_setting('layout_test.second')::uuid) || ' / ' ||
          pg_catalog.string_agg(
            case when project_id = current_setting('layout_test.id')::uuid then 'first' else 'second' end || ':' || doc_version,
            ',' order by project_id = current_setting('layout_test.second')::uuid, doc_version)
   from public.layout_project_revisions where user_id = '1a100000-0000-4000-8000-000000000001'),
  '5 / first:17,first:18,second:2,second:4,second:5',
  'and writes nothing and prunes nothing'
);
-- The creator saves over the agent's work in the first layout, with room for what is always kept
-- and no more: the agent's revision there was its newest, and nothing keeps it.
select is(
  public.save_layout_project(
    '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 18,
    'Jetty at dusk', '{"name":"Jetty at dusk","n":13}'::jsonb, '{}'::jsonb, 'user', 'save', 0, 50, 32000000,
    2 * pg_catalog.octet_length('{"name":"Jetty at dusk","n":13}'::jsonb::text)
    + (select doc_bytes from public.layout_projects where id = current_setting('layout_test.second')::uuid)
    + (select pg_catalog.sum(doc_bytes) from public.layout_project_revisions
       where project_id = current_setting('layout_test.second')::uuid and doc_version in (4, 5))
  ) ->> 'status',
  'saved',
  'a save fits when the account holds exactly what is always kept'
);
select is(
  (select pg_catalog.string_agg(
            case when project_id = current_setting('layout_test.id')::uuid then 'first' else 'second' end || ':' || actor || ':' || doc_version,
            ',' order by project_id = current_setting('layout_test.second')::uuid, doc_version)
   from public.layout_project_revisions where user_id = '1a100000-0000-4000-8000-000000000001'),
  'first:user:19,second:user:4,second:agent:5',
  'and only the creator''s newest is kept beside each layout''s newest, not an agent''s'
);
select is(
  public.create_layout_project(
    '1a100000-0000-4000-8000-000000000001', '5e700000-0000-4000-8000-000000000007',
    'No room', '{"name":"No room"}'::jsonb, '{}'::jsonb, 'user', 5, 10
  ) - 'bytes',
  '{"status":"budget","limit":10}'::jsonb,
  'a create is refused the same way'
);
select is(
  (select count(*)::int from public.layout_projects where user_id = '1a100000-0000-4000-8000-000000000001'),
  2,
  'and makes no layout'
);

-- The owner reads their own rows and nobody else's, and writes nothing.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"1a100000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from public.layout_projects), 2, 'the owner reads their layouts');
select is((select count(*)::int from public.layout_project_revisions), 3, 'and their revisions');
select is((select count(*)::int from public.layout_exports), 2, 'and their exports');
select throws_ok(
  $$update public.layout_projects set title = 'Mine now'$$,
  '42501',
  null,
  'the owner cannot change a layout row past the server'
);
select throws_ok(
  $$select public.save_layout_project(
      '1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid, 19,
      'Jetty at dusk', '{"name":"Jetty at dusk"}'::jsonb, '{}'::jsonb, 'user', 'save', 300, 50, 32000000, 100000000)$$,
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

-- The service role deletes a layout, and its history and exports go with it. Deleting is under the
-- account's lock, which a create and a save take: seen here for an account that has taken it for
-- nothing else in this transaction.
select is(
  (select count(*)::int from pg_catalog.pg_locks l,
     (select pg_catalog.hashtextextended('layout_projects:1a300000-0000-4000-8000-000000000003', 0) as key) k
   where l.locktype = 'advisory' and l.pid = pg_catalog.pg_backend_pid()
     and l.classid::bigint = ((k.key >> 32) & 4294967295) and l.objid::bigint = (k.key & 4294967295)),
  0,
  'an account nobody has written for is not locked'
);
set local role service_role;
select is(
  public.delete_layout_project('1a300000-0000-4000-8000-000000000003', current_setting('layout_test.id')::uuid),
  '{"status":"not_found"}'::jsonb,
  'another account''s layout is not there to delete'
);
reset role;
select is(
  (select count(*)::int from pg_catalog.pg_locks l,
     (select pg_catalog.hashtextextended('layout_projects:1a300000-0000-4000-8000-000000000003', 0) as key) k
   where l.locktype = 'advisory' and l.pid = pg_catalog.pg_backend_pid()
     and l.classid::bigint = ((k.key >> 32) & 4294967295) and l.objid::bigint = (k.key & 4294967295)),
  1,
  'and the delete took its account''s lock'
);
select is(
  (select count(*)::int from public.layout_projects where id = current_setting('layout_test.id')::uuid),
  1,
  'the layout is still its owner''s'
);
set local role service_role;
select is(
  public.delete_layout_project('1a100000-0000-4000-8000-000000000001', current_setting('layout_test.id')::uuid),
  '{"status":"deleted"}'::jsonb,
  'its owner''s delete is answered'
);
reset role;
select is(
  (select count(*)::int from public.layout_project_revisions where project_id = current_setting('layout_test.id')::uuid)
  + (select count(*)::int from public.layout_exports where project_id = current_setting('layout_test.id')::uuid),
  0,
  'deleting a layout removes its revisions and exports'
);

-- Everything goes with its account.
select is(
  public.create_layout_project('1a200000-0000-4000-8000-000000000002', null, 'Theirs', '{"name":"Theirs"}'::jsonb, '{}'::jsonb, 'user', 5, 100000000) ->> 'status',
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
