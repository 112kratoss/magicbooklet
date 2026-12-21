-- Anime Studio runs are the service role's alone, a start replays by its key, a lease is whole,
-- and a run stopped for credits always knows where it picks up again.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(8);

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

select * from finish();
rollback;
