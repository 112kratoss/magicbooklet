-- A start saves the whole prompt, up to the most a prompt box takes (20,480
-- characters, GENERATION_PROMPT_CEILING), so reusing a creation brings back all
-- of it. Until 2026-12-28 it kept the first 5,000.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

insert into auth.users (id, email, aud, role, created_at)
values ('c9000001-0000-4000-8000-000000000001', 'whole-prompt@example.invalid', 'authenticated', 'authenticated', now());
update public.profiles set credits = 1000, promotional_credits = 0
where id = 'c9000001-0000-4000-8000-000000000001';

create function pg_temp.saved_prompt(p_model text) returns text language sql as $$
  select prompt from public.generations
  where user_id = 'c9000001-0000-4000-8000-000000000001' and model = p_model
$$;
-- A prompt of so many characters, the last eight its ending.
create function pg_temp.long_prompt(p_length integer) returns text language sql as $$
  select rpad('', p_length - 8, 'a slow push in, then a hard cut. ') || ' THE END'
$$;

select is(
  public.start_generation('c9000001-0000-4000-8000-000000000001', 10, 'happywan', pg_temp.long_prompt(6008), 'video', 15, null, null, '{}'::jsonb, null)->>'status',
  'started',
  'a start with a prompt past 5,000 characters starts'
);
select is(pg_temp.saved_prompt('happywan'), pg_temp.long_prompt(6008), 'and its prompt is saved whole, ending included');

select public.start_generation('c9000001-0000-4000-8000-000000000001', 10, 'seedance-2-5', pg_temp.long_prompt(20480), 'video', 15, null, null, '{}'::jsonb, null);
select is(pg_temp.saved_prompt('seedance-2-5'), pg_temp.long_prompt(20480), 'as is the longest a prompt box takes');

select public.start_generation('c9000001-0000-4000-8000-000000000001', 10, 'kling-4.5-preview', repeat('絵', 20480), 'video', 15, null, null, '{}'::jsonb, null);
select is(char_length(pg_temp.saved_prompt('kling-4.5-preview')), 20480, 'counted in characters, not bytes');

select public.start_generation('c9000001-0000-4000-8000-000000000001', 10, 'nano-banana-2', repeat('x', 30000), 'image', null, null, null, '{}'::jsonb, null);
select is(char_length(pg_temp.saved_prompt('nano-banana-2')), 20480, 'a row still never holds more than that');

select public.start_generation('c9000001-0000-4000-8000-000000000001', 10, 'veo-3.1', '', 'video', 8, null, null, '{}'::jsonb, null);
select is(pg_temp.saved_prompt('veo-3.1'), null, 'and an empty prompt is still none');

select * from finish();
rollback;
