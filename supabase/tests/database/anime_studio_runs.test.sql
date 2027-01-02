-- Anime Studio runs are the service role's alone, a start replays by its key, a lease is whole,
-- a run stopped for credits always knows where it picks up again, and an end frame never stands
-- without a start frame.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(28);

select ok(
  not has_table_privilege('anon', 'public.anime_studio_runs', 'SELECT'),
  'anon cannot read runs'
);
select ok(
  not has_table_privilege('authenticated', 'public.anime_studio_runs', 'SELECT'),
  'signed-in clients cannot read runs directly'
);
select ok(
  has_table_privilege('service_role', 'public.anime_studio_runs', 'UPDATE'),
  'the service role drives runs'
);

insert into auth.users (id, email, created_at)
values ('00000000-0000-4000-8000-00000000a501', 'anime-studio@example.test', now());

insert into public.anime_studio_runs (id, user_id, idempotency_key, idea, duration_seconds, quality, surface, quoted_credits)
values (
  '00000000-0000-4000-8000-00000000a511',
  '00000000-0000-4000-8000-00000000a501',
  '00000000-0000-4000-8000-00000000a521',
  'two rivals duel on a rooftop at sunset',
  10, '480p', 'web', 100
);

select throws_ok(
  $$insert into public.anime_studio_runs (user_id, idempotency_key, idea, duration_seconds, quality, surface, quoted_credits)
    values ('00000000-0000-4000-8000-00000000a501', '00000000-0000-4000-8000-00000000a521', 'again', 10, '480p', 'web', 100)$$,
  '23505',
  null,
  'a second start with the same key is refused'
);

select throws_ok(
  $$insert into public.anime_studio_runs (user_id, idempotency_key, idea, duration_seconds, quality, surface, quoted_credits)
    values ('00000000-0000-4000-8000-00000000a501', gen_random_uuid(), 'too long', 12, '480p', 'web', 100)$$,
  '23514',
  null,
  'a length the policy does not offer is refused'
);

select lives_ok(
  $$insert into public.anime_studio_runs (user_id, idempotency_key, idea, duration_seconds, quality, surface, quoted_credits)
    values ('00000000-0000-4000-8000-00000000a501', gen_random_uuid(), 'half a minute', 30, '480p', 'web', 276),
           ('00000000-0000-4000-8000-00000000a501', gen_random_uuid(), 'the longest', 45, '1080p', 'app', 1605)$$,
  'scenes of 30 and 45 seconds are kept'
);

select throws_ok(
  $$insert into public.anime_studio_runs (user_id, idempotency_key, idea, duration_seconds, quality, surface, quoted_credits, given_end_frame)
    values ('00000000-0000-4000-8000-00000000a501', gen_random_uuid(), 'an ending alone', 10, '480p', 'web', 90, '{"url":"https://example.test/end.png"}')$$,
  '23514',
  null,
  'an end frame without a start frame is refused'
);

select lives_ok(
  $$insert into public.anime_studio_runs (user_id, idempotency_key, idea, duration_seconds, quality, surface, quoted_credits, given_frame, given_end_frame)
    values ('00000000-0000-4000-8000-00000000a501', gen_random_uuid(), 'from one picture to another', 10, '480p', 'web', 90,
            '{"url":"https://example.test/start.png"}', '{"url":"https://example.test/end.png"}')$$,
  'an end frame beside a start frame is kept'
);

select throws_ok(
  $$update public.anime_studio_runs set locked_by = 'worker' where id = '00000000-0000-4000-8000-00000000a511'$$,
  '23514',
  null,
  'a lease needs both its time and its owner'
);

select throws_ok(
  $$update public.anime_studio_runs set status = 'needs_credits' where id = '00000000-0000-4000-8000-00000000a511'$$,
  '23514',
  null,
  'a credit stop must say where it resumes'
);

select lives_ok(
  $$update public.anime_studio_runs set status = 'needs_credits', resume_status = 'filming' where id = '00000000-0000-4000-8000-00000000a511'$$,
  'a credit stop with its resume point is kept'
);

select lives_ok(
  $$update public.anime_studio_runs
    set film_tries = '[{"at":"2026-12-26T09:00:00Z","refused":true,"characters":[{"names":["Ren"],"face":true}]}]'
    where id = '00000000-0000-4000-8000-00000000a511'$$,
  'the films a run had refused are kept with it'
);

select throws_ok(
  $$update public.anime_studio_runs set film_tries = '{"refused":true}' where id = '00000000-0000-4000-8000-00000000a511'$$,
  '23514',
  null,
  'they are a list, or nothing'
);

select is(
  (select updates from public.anime_studio_runs where id = '00000000-0000-4000-8000-00000000a511'),
  '[]'::jsonb,
  'a run has told nobody anything until it does'
);

select lives_ok(
  $$update public.anime_studio_runs
    set updates = '[{"at":"2026-12-27T09:00:00Z","text":"Got your idea."}]'
    where id = '00000000-0000-4000-8000-00000000a511'$$,
  'what it tells the person is kept with it'
);

select throws_ok(
  $$update public.anime_studio_runs
    set updates = (select jsonb_agg(jsonb_build_object('at', n, 'text', 'x')) from generate_series(1, 61) as n)
    where id = '00000000-0000-4000-8000-00000000a511'$$,
  '23514',
  null,
  'and is no longer than the server keeps it'
);

select is(
  (select edit_if_refused from public.anime_studio_runs where id = '00000000-0000-4000-8000-00000000a511'),
  true,
  'a refused scene is edited and sent again unless the person says not'
);

-- The pictures drawn before the film, what is under way, the look and the language chosen, and the look at the film (20270101214921).
select is(
  (select row(drawings, started_generation_id, look, language, film_check)::text from public.anime_studio_runs where id = '00000000-0000-4000-8000-00000000a511'),
  '(,,,,)',
  'a run has drawn nothing, has nothing under way and has no look, no language and no look at its film until it says so'
);

select lives_ok(
  $$update public.anime_studio_runs
    set drawings = '[{"handle":"@sheet_1","generationId":null,"refusals":1}]', look = 'film-3d'
    where id = '00000000-0000-4000-8000-00000000a511'$$,
  'the pictures drawn before its film are kept with it, and the look they are drawn in'
);

select throws_ok(
  $$update public.anime_studio_runs set drawings = '{"handle":"@sheet_1"}' where id = '00000000-0000-4000-8000-00000000a511'$$,
  '23514',
  null,
  'as a list'
);

select throws_ok(
  $$update public.anime_studio_runs set drawings = '[]' where id = '00000000-0000-4000-8000-00000000a511'$$,
  '23514',
  null,
  'which is null, not empty, before the first'
);

select throws_ok(
  $$update public.anime_studio_runs set look = 'Not a name' where id = '00000000-0000-4000-8000-00000000a511'$$,
  '23514',
  null,
  'a look is one of a template''s own names'
);

select lives_ok(
  $$update public.anime_studio_runs
    set language = 'ja', film_check = '{"status":"pending","tries":0}'
    where id = '00000000-0000-4000-8000-00000000a511'$$,
  'the language its characters speak is kept with it, and that its film is still to be looked at'
);

select throws_ok(
  $$update public.anime_studio_runs set language = 'Japanese' where id = '00000000-0000-4000-8000-00000000a511'$$,
  '23514',
  null,
  'a language is kept by its code'
);

select lives_ok(
  $$update public.anime_studio_runs
    set film_check = '{"status":"checked","tries":1,"moments":[]}'
    where id = '00000000-0000-4000-8000-00000000a511'$$,
  'what was found of its film is kept'
);

select throws_ok(
  $$update public.anime_studio_runs set film_check = '{"status":"fine"}' where id = '00000000-0000-4000-8000-00000000a511'$$,
  '23514',
  null,
  'under a name the reader knows'
);

select throws_ok(
  $$update public.anime_studio_runs set film_check = '{}' where id = '00000000-0000-4000-8000-00000000a511'$$,
  '23514',
  null,
  'and never without one'
);

select throws_ok(
  $$update public.anime_studio_runs set film_check = '[]' where id = '00000000-0000-4000-8000-00000000a511'$$,
  '23514',
  null,
  'nor as a list'
);

select * from finish();
rollback;
