-- A film of a video edit made by the server: no client role touches the table, and the service role
-- writes only through the functions; an account has one film on its way and a number a day; the edit is
-- copied as it was asked for; one run after another makes it, each going on from the last piece; a run
-- that is gone is followed by another, three times over, and may come back until another took
-- its place; it ends with a creation of its creator's, or with its edit, and counts for the day all the same.
begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(94);

select ok((select relrowsecurity from pg_class where oid = 'public.video_edit_film_requests'::regclass), 'the table has row-level security enabled');
select has_index('public', 'video_edit_film_requests', 'video_edit_film_requests_open_key', 'the one on its way is found by an index');
select ok(not has_table_privilege('authenticated', 'public.video_edit_film_requests', 'SELECT'), 'authenticated cannot read a request');
select ok(not has_table_privilege('authenticated', 'public.video_edit_film_requests', 'INSERT'), 'authenticated cannot make one');
select ok(not has_table_privilege('authenticated', 'public.video_edit_film_requests', 'UPDATE'), 'authenticated cannot change one');
select ok(not has_table_privilege('anon', 'public.video_edit_film_requests', 'SELECT'), 'anon cannot read one');
select ok(has_table_privilege('service_role', 'public.video_edit_film_requests', 'SELECT'), 'the service role reads');
select ok(not has_table_privilege('service_role', 'public.video_edit_film_requests', 'INSERT'), 'the service role makes one only through the function');
select ok(not has_table_privilege('service_role', 'public.video_edit_film_requests', 'UPDATE'), 'the service role changes one only through the functions');
select ok(not has_table_privilege('service_role', 'public.video_edit_film_requests', 'DELETE'), 'the service role cannot delete one by hand');

select ok(has_function_privilege('service_role', 'public.request_video_edit_film(uuid, uuid, uuid, integer, integer, integer, boolean, integer, integer)', 'EXECUTE'), 'the service role asks');
select ok(has_function_privilege('service_role', 'public.read_video_edit_film(uuid, uuid)', 'EXECUTE'), 'the service role reads one settled');
select ok(has_function_privilege('service_role', 'public.claim_video_edit_film(uuid, uuid, uuid, boolean)', 'EXECUTE'), 'the service role claims');
select ok(has_function_privilege('service_role', 'public.hand_on_video_edit_film(uuid, uuid, uuid, integer, text, integer, integer)', 'EXECUTE'), 'the service role hands on');
select ok(has_function_privilege('service_role', 'public.finish_video_edit_film(uuid, uuid, uuid, uuid, text)', 'EXECUTE'), 'the service role finishes');
select ok(not has_function_privilege('service_role', 'public.settle_video_edit_films(uuid)', 'EXECUTE'), 'settling is the functions'' own');
select ok(not has_function_privilege('authenticated', 'public.request_video_edit_film(uuid, uuid, uuid, integer, integer, integer, boolean, integer, integer)', 'EXECUTE'), 'authenticated cannot ask');
select ok(not has_function_privilege('authenticated', 'public.read_video_edit_film(uuid, uuid)', 'EXECUTE'), 'authenticated cannot settle by reading');
select ok(not has_function_privilege('authenticated', 'public.claim_video_edit_film(uuid, uuid, uuid, boolean)', 'EXECUTE'), 'authenticated cannot claim');
select ok(not has_function_privilege('authenticated', 'public.hand_on_video_edit_film(uuid, uuid, uuid, integer, text, integer, integer)', 'EXECUTE'), 'authenticated cannot hand on');
select ok(not has_function_privilege('anon', 'public.finish_video_edit_film(uuid, uuid, uuid, uuid, text)', 'EXECUTE'), 'anon cannot finish');

-- created_at is explicit: auth.users has no default for it.
insert into auth.users (id, email, aud, role, is_anonymous, created_at, updated_at, raw_app_meta_data, raw_user_meta_data) values
  ('1f100000-0000-4000-8000-000000000001'::uuid, 'film-asker@example.invalid', 'authenticated', 'authenticated', false,
   timezone('utc'::text, now()), timezone('utc'::text, now()), '{}'::jsonb, '{}'::jsonb),
  ('1f200000-0000-4000-8000-000000000002'::uuid, 'film-stranger@example.invalid', 'authenticated', 'authenticated', false,
   timezone('utc'::text, now()), timezone('utc'::text, now()), '{}'::jsonb, '{}'::jsonb);
insert into public.generations (id, user_id, model, category, status, cost, prompt) values
  ('1f300000-0000-4000-8000-000000000001', '1f100000-0000-4000-8000-000000000001', 'edit-export', 'video', 'succeeded', 0, ''),
  ('1f300000-0000-4000-8000-000000000002', '1f200000-0000-4000-8000-000000000002', 'edit-export', 'video', 'succeeded', 0, '');

select set_config('film.edit', public.create_video_edit(
  '1f100000-0000-4000-8000-000000000001', null, 'Fight', '{"name":"Fight","shots":[1]}'::jsonb, '{}'::jsonb, 5) ->> 'id', true);
select set_config('film.second', public.create_video_edit(
  '1f100000-0000-4000-8000-000000000001', null, 'Second', '{"name":"Second"}'::jsonb, '{}'::jsonb, 5) ->> 'id', true);

-- Shorthands for this file, gone with its transaction. A key and a token are named by a number.
create function pg_temp.u(n int) returns uuid language sql immutable as $$ select ('00000000-0000-4000-8000-' || lpad(n::text, 12, '0'))::uuid $$;
create function pg_temp.me() returns uuid language sql immutable as $$ select '1f100000-0000-4000-8000-000000000001'::uuid $$;
create function pg_temp.edit() returns uuid language sql stable as $$ select current_setting('film.edit')::uuid $$;
create function pg_temp.ask(k int, v int default 1, side int default 1080, e uuid default pg_temp.edit(), per_day int default 20) returns jsonb language sql as $$
  select public.request_video_edit_film(pg_temp.me(), e, pg_temp.u(k), v, side, 24, true, per_day, 50) $$;
create function pg_temp.id(k int) returns uuid language sql stable as $$ select id from public.video_edit_film_requests where request_key = pg_temp.u(k) $$;
create function pg_temp.claim(k int, t int) returns jsonb language sql as $$ select public.claim_video_edit_film(pg_temp.me(), pg_temp.id(k), pg_temp.u(t)) $$;
create function pg_temp.still(k int, t int) returns text language sql as $$ select public.claim_video_edit_film(pg_temp.me(), pg_temp.id(k), pg_temp.u(t), true) ->> 'status' $$;
create function pg_temp.hand(k int, t int, came int, piece text, went int, total int default 30) returns text language sql as $$
  select public.hand_on_video_edit_film(pg_temp.me(), pg_temp.id(k), pg_temp.u(t), came, piece, went, total) ->> 'status' $$;
create function pg_temp.ends(k int, t int, film text, why text default null) returns text language sql as $$
  select public.finish_video_edit_film(pg_temp.me(), pg_temp.id(k), pg_temp.u(t), film::uuid, why) ->> 'status' $$;
create function pg_temp.stands(k int) returns text language sql stable as $$ select status || coalesce(' ' || error_code, '') from public.video_edit_film_requests where request_key = pg_temp.u(k) $$;
create function pg_temp.look(k int) returns text language sql as $$ select public.read_video_edit_film(pg_temp.me(), pg_temp.id(k)) -> 'request' ->> 'status' $$;

-- Asking.
select is(pg_temp.ask(1) ->> 'status', 'requested', 'a film is asked for');
select is(pg_temp.ask(1) ->> 'replayed', 'true', 'the same key again is the same request');
select is(pg_temp.ask(2) -> 'request' ->> 'id', pg_temp.id(1)::text, 'the same film under another key is the one on its way');
select is(pg_temp.ask(1, 1, 720) ->> 'status', 'key_reused', 'a key that asked for another film is refused');
select is(pg_temp.ask(3, 1, 720) ->> 'status', 'busy', 'another film waits its turn');
select is(pg_temp.ask(3, 1, 1080, current_setting('film.second')::uuid) ->> 'status', 'busy', 'one an account, whatever the edit');
select is(pg_temp.ask(4, 2) ->> 'status', 'version_moved', 'a version the edit is not at is refused');
select is(public.request_video_edit_film('1f200000-0000-4000-8000-000000000002', pg_temp.edit(), pg_temp.u(5), 1, 1080, 24, true, 20, 50) ->> 'status', 'not_found', 'another account''s edit is not found');
select ok(not (pg_temp.ask(1) -> 'request' ? 'doc'), 'the answer leaves the edit itself out');
select is((select doc ->> 'name' from public.video_edit_film_requests where id = pg_temp.id(1)), 'Fight', 'the edit is copied as it was asked for');
select throws_ok($$ select public.request_video_edit_film(pg_temp.me(), pg_temp.edit(), pg_temp.u(6), 1, 1080, 24, true, 20, 10) $$, 'P0001', null, 'the rows kept hold a whole day');

-- One run, and the next.
select is(public.claim_video_edit_film('1f200000-0000-4000-8000-000000000002', pg_temp.id(1), pg_temp.u(10)) ->> 'status', 'not_found', 'another account''s request is not found');
select is(pg_temp.claim(1, 10) -> 'request' -> 'doc' ->> 'name', 'Fight', 'a run takes it with the edit');
select is(pg_temp.claim(1, 11) ->> 'status', 'taken', 'and no other does');
select is(pg_temp.still(1, 10), 'claimed', 'it says that it is still at it');
select is((select tries::int from public.video_edit_film_requests where id = pg_temp.id(1)), 1, 'which is no new try');
select is(pg_temp.still(1, 11), 'taken', 'and nobody else says so for it');
select is(pg_temp.hand(1, 11, 0, 'x', 10), 'not_claimed', 'only the run that holds it hands it on');
select is(pg_temp.hand(1, 10, 5, 'x', 10), 'not_claimed', 'with a piece that begins where the last one ends');
select is(pg_temp.hand(1, 10, 0, 'one.mp4', 10), 'handed_on', 'a run hands it on with its piece');
select is((select status || ' ' || tries || ' ' || pictures_done || '/' || pictures || ' ' || array_to_string(pieces, ',') from public.video_edit_film_requests where id = pg_temp.id(1)), 'waiting 0 10/30 one.mp4', 'and it waits for the next, with how far it is');
select is(pg_temp.hand(1, 10, 0, 'one.mp4', 10), 'handed_on', 'said again, where the answer was lost, it is the same piece');
select is((select array_to_string(pieces, ',') from public.video_edit_film_requests where id = pg_temp.id(1)), 'one.mp4', 'which is there once');
select is(pg_temp.hand(1, 10, 10, 'late.mp4', 20), 'not_claimed', 'another piece of a run that handed it on is nobody''s');
select is(pg_temp.still(1, 10), 'taken', 'and its beat, heard late, does not take the request back');
select is(pg_temp.stands(1), 'waiting', 'from the next');
select is(pg_temp.claim(1, 12) -> 'request' ->> 'pictures_done', '10', 'which goes on from there');
select throws_ok($$ select pg_temp.hand(1, 12, 10, 'back.mp4', 10) $$, 'P0001', null, 'and never hands on less');

-- A run that Storage did not answer.
select is(pg_temp.hand(1, 12, 10, null, null, null), 'handed_on', 'a run gives the request back');
select is(pg_temp.hand(1, 12, 10, null, null, null), 'handed_on', 'said again, where the answer was lost, it is given back still');
select is((select status || ' ' || tries || ' ' || pictures_done || ' ' || array_to_string(pieces, ',') from public.video_edit_film_requests where id = pg_temp.id(1)), 'waiting 1 10 one.mp4', 'as it took it');
select is((pg_temp.claim(1, 12) -> 'request' ->> 'tries'), '2', 'and the next is one more try');

-- A run that is gone.
update public.video_edit_film_requests set claimed_at = now() - interval '3 minutes' where id = pg_temp.id(1);
select is(pg_temp.look(1), 'waiting', 'a run that said nothing for two minutes is followed by another');
select is(pg_temp.still(1, 12), 'claimed', 'unless it was only slow, and comes back first');
select is((select status || ' ' || tries from public.video_edit_film_requests where id = pg_temp.id(1)), 'making 2', 'to the same try');
update public.video_edit_film_requests set claimed_at = now() - interval '3 minutes' where id = pg_temp.id(1);
select is(pg_temp.claim(1, 13) ->> 'status', 'claimed', 'another takes it');
select is(pg_temp.hand(1, 12, 10, null, null, null), 'not_claimed', 'and the one before it gives back nothing');
select is(pg_temp.still(1, 12), 'taken', 'and then it is that one''s');
select is(pg_temp.ends(1, 12, '1f300000-0000-4000-8000-000000000001'), 'not_claimed', 'the one that was gone ends nothing');
update public.video_edit_film_requests set claimed_at = now() - interval '3 minutes', tries = 3 where id = pg_temp.id(1);
select is(pg_temp.look(1), 'failed', 'three in a row are enough');
select is(pg_temp.stands(1), 'failed maker_gone', 'and it says why');
select ok((select doc is null and ended_at is not null from public.video_edit_film_requests where id = pg_temp.id(1)), 'the copy of the edit is let go of');
select is(pg_temp.claim(1, 14) -> 'request' -> 'pieces' ->> 0, 'one.mp4', 'nobody takes one that is over, and whoever comes is told what it left');
select is(pg_temp.claim(1, 14) ->> 'status', 'over', 'since it is over');
select is(pg_temp.ends(1, 13, null, 'make_failed'), 'finished', 'a run that fails after that');
select is(pg_temp.stands(1), 'failed maker_gone', 'does not change what was said');

-- One nobody came for.
select is(pg_temp.ask(20) -> 'left' ->> 0, 'one.mp4', 'another may be asked for then, and what the ended ones left is told once');
select is((select count(*)::int from public.video_edit_film_requests where pieces <> '{}'), 0, 'for no request names it after');
update public.video_edit_film_requests set waiting_since = now() - interval '11 minutes' where id = pg_temp.id(20);
select is(pg_temp.ask(21) ->> 'status' || coalesce(' ' || (pg_temp.ask(21) ->> 'replayed'), ''), 'requested true', 'one nobody came for stands in no one''s way');
select is(pg_temp.stands(20), 'failed not_begun', 'and says so');

-- The end.
select is(pg_temp.claim(21, 30) ->> 'status', 'claimed', 'a run takes the next');
select is(pg_temp.ends(21, 30, '1f300000-0000-4000-8000-000000000002'), 'film_mismatch', 'another account''s creation is not its film');
update public.video_edit_film_requests set claimed_at = now() - interval '3 minutes' where id = pg_temp.id(21);
select is(pg_temp.look(21), 'waiting', 'somebody looks while its run is slow');
select is(pg_temp.ends(21, 30, '1f300000-0000-4000-8000-000000000001'), 'finished', 'and it ends with its creation all the same');
select is(pg_temp.ends(21, 30, '1f300000-0000-4000-8000-000000000001'), 'finished', 'said twice it is the same end');
select is(pg_temp.ends(21, 30, null, 'make_failed'), 'not_claimed', 'and no failure after it');
select throws_ok($$ select public.finish_video_edit_film(pg_temp.me(), pg_temp.id(21), pg_temp.u(30), null, null) $$, 'P0001', null, 'an end is a film or a reason');

-- A day's number, and what goes with what.
select is(pg_temp.ask(40, 1, 1080, pg_temp.edit(), 3) ->> 'status', 'limit', 'a day has a number of films');
select is(pg_temp.ask(41) ->> 'status', 'requested', 'counted by the caller''s number');
select is(pg_temp.claim(41, 50) ->> 'status', 'claimed', 'a run takes it');
select is(pg_temp.ends(41, 50, null, 'file_missing'), 'finished', 'a run says why there is none');
delete from public.generations where id = '1f300000-0000-4000-8000-000000000001';
select is((select status || ' ' || coalesce(film_id::text, 'none') from public.video_edit_film_requests where id = pg_temp.id(21)), 'done none', 'a deleted creation leaves the request');

-- An edit that is deleted while its film is made.
select is(pg_temp.ask(60) ->> 'status', 'requested', 'one more');
select is(pg_temp.claim(60, 70) ->> 'status', 'claimed', 'is on its way');
select is(pg_temp.hand(60, 70, 0, 'six.mp4', 10), 'handed_on', 'with a piece made');
select is(pg_temp.claim(60, 71) ->> 'status', 'claimed', 'and a run at it');
delete from public.video_edits where id = pg_temp.edit();
select is(pg_temp.stands(60), 'failed edit_deleted', 'when its edit is deleted');
select ok((select doc is null and ended_at is not null and edit_id is null from public.video_edit_film_requests where id = pg_temp.id(60)), 'no copy of it is kept');
select is(pg_temp.still(60, 71), 'over', 'its run is told');
select is((select count(*)::int from public.video_edit_film_requests where user_id = pg_temp.me()), 5, 'the account''s requests stay');
select is(pg_temp.ask(61, 1, 1080, current_setting('film.second')::uuid, 5) ->> 'status', 'limit', 'and count for the day as they did');
select is(pg_temp.ask(61, 1, 1080, current_setting('film.second')::uuid) -> 'left' ->> 0, 'six.mp4', 'the next film is told of its piece');
delete from auth.users where id = pg_temp.me();
select is((select count(*)::int from public.video_edit_film_requests where user_id = pg_temp.me()), 0, 'a deleted account takes its requests with it');

select * from finish();
rollback;
