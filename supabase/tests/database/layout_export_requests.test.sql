-- An agent's request for a layout clip: the owner reads theirs under RLS and no client role writes
-- one; the service role writes only through the functions; a layout has one open request, and an
-- account a number a day; a studio's claim is a lease that lapses back to pending and ends with
-- the request's own time; a layout that moved on ends a request nobody took; and a request is
-- finished by the studio that claimed it, with a clip of the shot and version it asked for.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(72);

select ok((select relrowsecurity from pg_class where oid = 'public.layout_export_requests'::regclass), 'layout_export_requests has row-level security enabled');
select is(
  (select count(*)::int from pg_policy
   where polrelid = 'public.layout_export_requests'::regclass and polname = 'authenticated_identity_active' and not polpermissive),
  1,
  'it carries the identity-state restrictive policy'
);
select has_index('public', 'layout_export_requests', 'layout_export_requests_open_key', 'the open request is found by an index');

select ok(has_table_privilege('authenticated', 'public.layout_export_requests', 'SELECT'), 'authenticated may read requests (RLS narrows it to their own)');
select ok(not has_table_privilege('authenticated', 'public.layout_export_requests', 'INSERT'), 'authenticated cannot make a request row');
select ok(not has_table_privilege('authenticated', 'public.layout_export_requests', 'UPDATE'), 'authenticated cannot change a request row');
select ok(not has_table_privilege('authenticated', 'public.layout_export_requests', 'DELETE'), 'authenticated cannot delete a request row');
select ok(not has_table_privilege('anon', 'public.layout_export_requests', 'SELECT'), 'anon cannot read requests');
select ok(has_table_privilege('service_role', 'public.layout_export_requests', 'SELECT'), 'the service role reads');
select ok(not has_table_privilege('service_role', 'public.layout_export_requests', 'INSERT'), 'the service role makes a request only through the function');
select ok(not has_table_privilege('service_role', 'public.layout_export_requests', 'UPDATE'), 'the service role changes one only through the functions');
select ok(not has_table_privilege('service_role', 'public.layout_export_requests', 'DELETE'), 'the service role cannot delete one by hand');

select ok(has_function_privilege('service_role', 'public.request_layout_export(uuid, uuid, uuid, text, integer, text, text, integer, integer)', 'EXECUTE'), 'the service role asks');
select ok(has_function_privilege('service_role', 'public.read_layout_export_request(uuid, uuid)', 'EXECUTE'), 'the service role reads one settled');
select ok(has_function_privilege('service_role', 'public.claim_layout_export_request(uuid, uuid, uuid, uuid)', 'EXECUTE'), 'the service role claims');
select ok(has_function_privilege('service_role', 'public.finish_layout_export_request(uuid, uuid, uuid, uuid, uuid, text)', 'EXECUTE'), 'the service role finishes');
select ok(not has_function_privilege('service_role', 'public.settle_layout_export_request(uuid, integer)', 'EXECUTE'), 'settling is the functions'' own');
select ok(not has_function_privilege('authenticated', 'public.request_layout_export(uuid, uuid, uuid, text, integer, text, text, integer, integer)', 'EXECUTE'), 'authenticated cannot ask');
select ok(not has_function_privilege('authenticated', 'public.read_layout_export_request(uuid, uuid)', 'EXECUTE'), 'authenticated cannot settle by reading');
select ok(not has_function_privilege('authenticated', 'public.claim_layout_export_request(uuid, uuid, uuid, uuid)', 'EXECUTE'), 'authenticated cannot claim');
select ok(not has_function_privilege('authenticated', 'public.finish_layout_export_request(uuid, uuid, uuid, uuid, uuid, text)', 'EXECUTE'), 'authenticated cannot finish');
select ok(not has_function_privilege('anon', 'public.request_layout_export(uuid, uuid, uuid, text, integer, text, text, integer, integer)', 'EXECUTE'), 'anon cannot ask');

-- created_at is explicit: auth.users has no default for it.
insert into auth.users (id, email, aud, role, is_anonymous, created_at, updated_at, raw_app_meta_data, raw_user_meta_data) values
  ('1b100000-0000-4000-8000-000000000001'::uuid, 'layout-asker@example.invalid', 'authenticated', 'authenticated', false,
   timezone('utc'::text, now()), timezone('utc'::text, now()), '{}'::jsonb, '{}'::jsonb),
  ('1b200000-0000-4000-8000-000000000002'::uuid, 'layout-stranger@example.invalid', 'authenticated', 'authenticated', false,
   timezone('utc'::text, now()), timezone('utc'::text, now()), '{}'::jsonb, '{}'::jsonb);

select set_config('req.layout', public.create_layout_project(
  '1b100000-0000-4000-8000-000000000001', null, 'Jetty', '{"name":"Jetty"}'::jsonb, '{}'::jsonb, 'agent', 5, 100000000) ->> 'id', true);
select set_config('req.second', public.create_layout_project(
  '1b100000-0000-4000-8000-000000000001', null, 'Second', '{"name":"Second"}'::jsonb, '{}'::jsonb, 'agent', 5, 100000000) ->> 'id', true);

-- Shorthands for this file, gone with its transaction. A key and a token are named by a number.
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.layout() returns uuid language sql stable as $$ select current_setting('req.layout')::uuid $$;
create function pg_temp.ask(k int, v int, shot text default 'sh1', p uuid default pg_temp.layout(), per_day int default 20) returns jsonb language sql as $$
  select public.request_layout_export('1b100000-0000-4000-8000-000000000001', p, pg_temp.u(k), 'client-one', v, 'sc1', shot, per_day, 50) $$;
create function pg_temp.id(k int) returns uuid language sql stable as $$ select id from public.layout_export_requests where request_key = pg_temp.u(k) $$;
create function pg_temp.stands(k int) returns text language sql stable as $$
  select status || coalesce('/' || error_code, '') from public.layout_export_requests where request_key = pg_temp.u(k) $$;
create function pg_temp.look(k int) returns text language sql as $$
  select (a ->> 'status') || '/' || coalesce(a -> 'request' ->> 'status', '-') || '/' || coalesce(a -> 'request' ->> 'error_code', '-')
  from (select public.read_layout_export_request('1b100000-0000-4000-8000-000000000001', pg_temp.id(k)) as a) answer $$;
create function pg_temp.claim(k int, token int) returns text language sql as $$
  select public.claim_layout_export_request('1b100000-0000-4000-8000-000000000001', (select project_id from public.layout_export_requests where request_key = pg_temp.u(k)), pg_temp.id(k), pg_temp.u(token)) ->> 'status' $$;
create function pg_temp.finish(k int, token int, export uuid, why text default null) returns text language sql as $$
  select public.finish_layout_export_request('1b100000-0000-4000-8000-000000000001', (select project_id from public.layout_export_requests where request_key = pg_temp.u(k)), pg_temp.id(k), pg_temp.u(token), export, why) ->> 'status' $$;
create function pg_temp.clip(name text, v int, shot text default 'sh1', p uuid default pg_temp.layout()) returns uuid language sql as $$
  select (public.record_layout_export('1b100000-0000-4000-8000-000000000001', p, v, 'sc1', shot, 7, 24, '16:9', 1280, 720, 168,
    'uploads/1b100000-0000-4000-8000-000000000001/' || name || '.mp4', 'video/mp4', 1000, null, null, 20) -> 'export' ->> 'id')::uuid $$;
create function pg_temp.move_on(v int) returns text language sql as $$
  select public.save_layout_project('1b100000-0000-4000-8000-000000000001', pg_temp.layout(), v, 'Jetty', jsonb_build_object('name', 'Jetty', 'v', v), '{}'::jsonb, 'agent', 'save', 0, 50, 100000000, 100000000) ->> 'status' $$;

-- Asking.
select set_config('req.a', pg_temp.ask(1, 1)::text, true);
select is(current_setting('req.a')::jsonb ->> 'status', 'requested', 'a request is made');
select is(current_setting('req.a')::jsonb -> 'request' ->> 'status', 'pending', 'and waits for a studio');
select is(current_setting('req.a')::jsonb -> 'request' ->> 'client_id', 'client-one', 'with whose it is');
select is(
  (select expires_at - created_at between interval '9 minutes 59 seconds' and interval '10 minutes 1 second' from public.layout_export_requests where id = pg_temp.id(1)),
  true,
  'for ten minutes'
);
select is(pg_temp.ask(1, 1) ->> 'replayed', 'true', 'the same key answers the request it made');
select is(pg_temp.ask(2, 1) -> 'request' ->> 'id', pg_temp.id(1)::text, 'another key for the same clip answers the open request');
select is(pg_temp.ask(1, 1, 'sh2') ->> 'status', 'key_reused', 'a key is of one clip');
select is(pg_temp.ask(3, 1, 'sh2') ->> 'status', 'busy', 'another shot waits for the open one');
select is(pg_temp.ask(4, 9) ->> 'status', 'version_moved', 'a version the layout is not at is refused');
select is((select count(*)::int from public.layout_export_requests), 1, 'none of those wrote a row');
select is(
  public.request_layout_export('1b200000-0000-4000-8000-000000000002', pg_temp.layout(), pg_temp.u(5), null, 1, 'sc1', 'sh1', 20, 50) ->> 'status',
  'not_found',
  'another account''s layout is not there'
);
select throws_ok(
  $$select public.request_layout_export('1b100000-0000-4000-8000-000000000001', pg_temp.layout(), pg_temp.u(6), null, 1, 'sc1', 'sh1', 20, 10)$$,
  'P0001', null, 'fewer rows kept than a day may make is refused'
);
select throws_ok(
  $$insert into public.layout_export_requests (project_id, user_id, request_key, doc_version, scene_id, shot_id, expires_at)
    values (current_setting('req.second')::uuid, '1b200000-0000-4000-8000-000000000002', pg_temp.u(7), 1, 'sc1', 'sh1', now())$$,
  '23503', null, 'a request belongs to its layout''s account by the table''s own rule'
);

-- The owner reads it, and nobody else does.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"1b100000-0000-4000-8000-000000000001","role":"authenticated"}', true);
select is((select count(*)::int from public.layout_export_requests), 1, 'the owner reads their request');
select set_config('request.jwt.claims', '{"sub":"1b200000-0000-4000-8000-000000000002","role":"authenticated"}', true);
select is((select count(*)::int from public.layout_export_requests), 0, 'another account reads none of it');
reset role;

-- Claiming: one studio, a lease it can renew.
select is(
  public.claim_layout_export_request('1b200000-0000-4000-8000-000000000002', pg_temp.layout(), pg_temp.id(1), pg_temp.u(90)) ->> 'status',
  'not_found', 'another account cannot claim it'
);
select is(pg_temp.claim(1, 91), 'claimed', 'a studio claims it');
select is(pg_temp.claim(1, 92), 'taken', 'a second studio does not');
update public.layout_export_requests set claimed_at = now() - interval '90 seconds' where id = pg_temp.id(1);
select is(pg_temp.claim(1, 91), 'claimed', 'the first claims again');
select ok((select claimed_at > now() - interval '30 seconds' from public.layout_export_requests where id = pg_temp.id(1)), 'which renews its lease');
update public.layout_export_requests set claimed_at = now() - interval '3 minutes' where id = pg_temp.id(1);
select is(pg_temp.look(1), 'read/pending/-', 'a lease that lapsed puts it back');
select is(pg_temp.claim(1, 92), 'claimed', 'and another studio may take it');
update public.layout_export_requests set created_at = now() - interval '31 minutes', expires_at = now() - interval '21 minutes' where id = pg_temp.id(1);
select is(pg_temp.look(1), 'read/claimed/-', 'a lease that holds outlives the ten minutes');
select is(pg_temp.claim(1, 92), 'settled', 'but is not renewed past thirty');
update public.layout_export_requests set claimed_at = now() - interval '3 minutes' where id = pg_temp.id(1);
select is(pg_temp.look(1), 'read/expired/editor_gone', 'and then ends as one whose studio went away');

-- Finishing.
select set_config('req.clip', pg_temp.clip('one', 1)::text, true);
select is(pg_temp.finish(1, 91, current_setting('req.clip')::uuid), 'not_claimed', 'a studio that lost its claim cannot finish it');
select is(pg_temp.finish(1, 92, pg_temp.clip('other-shot', 1, 'sh2')), 'export_mismatch', 'a clip of another shot is not the one asked for');
select is(pg_temp.finish(1, 92, current_setting('req.clip')::uuid), 'finished', 'a clip that comes late is still the clip');
select is(pg_temp.stands(1), 'done', 'and the request is done');
select is(pg_temp.finish(1, 92, current_setting('req.clip')::uuid), 'finished', 'a repeat of the finish is answered the same');
select is(pg_temp.finish(1, 92, null, 'stopped'), 'not_claimed', 'a request that is done does not fail after');
delete from public.layout_exports where id = current_setting('req.clip')::uuid;
select is((select status || '/' || coalesce(export_id::text, 'none') from public.layout_export_requests where id = pg_temp.id(1)), 'done/none', 'a pruned record leaves the request done, with no clip');

select pg_temp.ask(10, 1);
select pg_temp.claim(10, 93);
select is(pg_temp.finish(10, 93, null, 'stopped'), 'finished', 'the person stops one');
select is(pg_temp.stands(10), 'failed/stopped', 'and it says so');
select is(pg_temp.finish(10, 93, pg_temp.clip('after-stop', 1)), 'not_claimed', 'a clip sent after a stop is not taken');
select throws_ok(
  $$select public.finish_layout_export_request('1b100000-0000-4000-8000-000000000001', pg_temp.layout(), pg_temp.id(10), pg_temp.u(93), null, null)$$,
  'P0001', null, 'a finish says one of a clip and a reason'
);

-- Time and the layout moving on.
select pg_temp.ask(11, 1);
update public.layout_export_requests set expires_at = now() - interval '1 second' where id = pg_temp.id(11);
select is(pg_temp.claim(11, 94), 'settled', 'a request past its time cannot be claimed');
select is(pg_temp.stands(11), 'expired/no_editor', 'nobody took it');

select pg_temp.ask(12, 1);
select pg_temp.ask(13, 1, 'sh1', current_setting('req.second')::uuid);
select is(pg_temp.move_on(1), 'saved', 'the layout moves on');
select is(pg_temp.look(12), 'read/failed/layout_changed', 'a request of the version before it ends');
select is(pg_temp.stands(13), 'pending', 'and another layout''s does not');
select pg_temp.ask(14, 2);
select pg_temp.claim(14, 95);
select pg_temp.move_on(2);
select is(pg_temp.look(14), 'read/claimed/-', 'one a studio is drawing goes on');
select is(pg_temp.finish(14, 95, pg_temp.clip('drawn', 3)), 'export_mismatch', 'a clip of the later version is not the one asked for');
select is(pg_temp.finish(14, 95, pg_temp.clip('drawn-two', 2)), 'finished', 'the version asked for is');

-- The day's number, and the rows kept.
-- A day is a UTC day, and the six requests above are one day's only where midnight is not among them:
-- request 1 was put 31 minutes back, so in the first half hour of a day it was yesterday's (CI failed
-- on that at 00:10 and 00:29). An hour from now is never before today's midnight, whenever this runs.
update public.layout_export_requests set created_at = now() + interval '1 hour';
select is(pg_temp.ask(15, 3, 'sh1', pg_temp.layout(), 6) ->> 'status', 'limit', 'past the day''s number a request is refused');
update public.layout_export_requests set created_at = now() - interval '2 days' where id = pg_temp.id(1);
select is(pg_temp.ask(15, 3, 'sh1', pg_temp.layout(), 6) ->> 'status', 'requested', 'yesterday''s do not count');
select is(
  (select public.request_layout_export('1b100000-0000-4000-8000-000000000001', pg_temp.layout(), pg_temp.u(15), null, 3, 'sc1', 'sh1', 6, 6) ->> 'replayed'),
  'true', 'and the key still answers at the limit'
);
select pg_temp.claim(15, 96);
select pg_temp.finish(15, 96, null, 'export_failed');
update public.layout_export_requests set created_at = now() - interval '2 days';
select public.request_layout_export('1b100000-0000-4000-8000-000000000001', pg_temp.layout(), pg_temp.u(16), null, 3, 'sc1', 'sh1', 1, 1);
select is(
  (select string_agg(right(request_key::text, 2), ',' order by request_key) from public.layout_export_requests),
  '13,16', 'the settled rows past the cap go, and an open one stays'
);

-- The layout takes its requests with it.
delete from public.layout_projects where id = pg_temp.layout();
select is((select count(*)::int from public.layout_export_requests where project_id = pg_temp.layout()), 0, 'a deleted layout''s requests go with it');
select is(public.read_layout_export_request('1b100000-0000-4000-8000-000000000001', gen_random_uuid()) ->> 'status', 'not_found', 'a request that is not there is not found');

select * from finish();
rollback;
