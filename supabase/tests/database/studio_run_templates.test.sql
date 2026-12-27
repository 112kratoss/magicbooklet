-- A run says which template it is of (Anime Studio when it says nothing, as the build before the
-- column does), may be made from pictures instead of words but never from neither, and keeps the
-- reason a template's writer turned its pictures down.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(18);

insert into auth.users (id, email, created_at)
values ('00000000-0000-4000-8000-00000000a601', 'studio-templates@example.test', now());

-- A run as the service inserts one, with the template, the idea and the pictures left to each test.
create function pg_temp.make_run(p_template text, p_idea text, p_pictures jsonb) returns uuid
language sql as $$
  insert into public.anime_studio_runs
    (user_id, idempotency_key, template, idea, duration_seconds, quality, surface, quoted_credits, given_pictures)
  values
    ('00000000-0000-4000-8000-00000000a601', gen_random_uuid(), p_template, p_idea, 10, '480p', 'web', 100, p_pictures)
  returning id
$$;

insert into public.anime_studio_runs (id, user_id, idempotency_key, idea, duration_seconds, quality, surface, quoted_credits)
values (
  '00000000-0000-4000-8000-00000000a611', '00000000-0000-4000-8000-00000000a601',
  '00000000-0000-4000-8000-00000000a621', 'a duel at sunset', 10, '480p', 'web', 100
);

select is(
  (select template from public.anime_studio_runs where id = '00000000-0000-4000-8000-00000000a611'),
  'anime-studio',
  'a run that names no template is Anime Studio''s'
);
select is(
  (select given_pictures from public.anime_studio_runs where id = '00000000-0000-4000-8000-00000000a611'),
  null::jsonb,
  'and has no pictures'
);

select lives_ok(
  $$select pg_temp.make_run('some-other-template', 'a character', null)$$,
  'a template added later needs no migration'
);
select throws_ok($$select pg_temp.make_run('Not A Name', 'a character', null)$$, '23514', null, 'a template is named by words and hyphens');
select throws_ok($$select pg_temp.make_run('', 'a character', null)$$, '23514', null, 'and never by nothing');
select throws_ok($$select pg_temp.make_run(repeat('a', 65), 'a character', null)$$, '23514', null, 'nor by more than 64 letters');

select lives_ok(
  $$select pg_temp.make_run('some-other-template', '', '[{"url":"https://example.test/1.png"},{"url":"https://example.test/2.png"}]')$$,
  'pictures alone make a run'
);
select throws_ok($$select pg_temp.make_run('some-other-template', '', null)$$, '23514', null, 'nothing at all does not');
select lives_ok($$select pg_temp.make_run('some-other-template', repeat('a', 20000), null)$$, 'an idea may be a whole brief');
select throws_ok($$select pg_temp.make_run('some-other-template', repeat('a', 20001), null)$$, '23514', null, 'and keeps its longest length');
select throws_ok($$select pg_temp.make_run('some-other-template', 'x', '[]')$$, '23514', null, 'an empty list is not pictures');
select throws_ok($$select pg_temp.make_run('some-other-template', 'x', '{"url":"https://example.test/1.png"}')$$, '23514', null, 'nor is one picture on its own');
select throws_ok($$select pg_temp.make_run('some-other-template', 'x', 'null')$$, '23514', null, 'nor is a JSON null');
select throws_ok(
  $$select pg_temp.make_run('some-other-template', 'x', (select jsonb_agg(jsonb_build_object('url', n)) from generate_series(1, 17) n))$$,
  '23514', null,
  'nor are more pictures than an image model takes'
);

select lives_ok(
  $$update public.anime_studio_runs set failure_reason = 'input:not-a-page' where id = '00000000-0000-4000-8000-00000000a611'$$,
  'a run keeps why its pictures were turned down'
);
select lives_ok(
  $$update public.anime_studio_runs set failure_reason = 'priceChanged' where id = '00000000-0000-4000-8000-00000000a611'$$,
  'and every reason it could end by before'
);
select throws_ok(
  $$update public.anime_studio_runs set failure_reason = 'anything else' where id = '00000000-0000-4000-8000-00000000a611'$$,
  '23514', null,
  'but no other text'
);
select ok(
  not has_table_privilege('anon', 'public.anime_studio_runs', 'SELECT')
  and not has_table_privilege('authenticated', 'public.anime_studio_runs', 'SELECT'),
  'runs are still the service role''s alone'
);

select * from finish();
rollback;
