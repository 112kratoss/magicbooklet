begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(14);

select ok(not has_function_privilege('anon','public.admin_credit_totals(timestamptz)','EXECUTE'), 'a visitor cannot read what people hold');
select ok(not has_function_privilege('authenticated','public.admin_credit_totals(timestamptz)','EXECUTE'), 'nor can a signed-in client');
select ok(has_function_privilege('service_role','public.admin_credit_totals(timestamptz)','EXECUTE'), 'the console can');
select ok((select proconfig @> array['search_path=pg_catalog, public'] from pg_proc where oid='public.admin_credit_totals(timestamptz)'::regprocedure), 'its search path is fixed');

-- Whatever the database already holds is taken off, so only the people below are counted.
create temp table before on commit drop as select public.admin_credit_totals('2026-03-10T00:00:00Z') as totals;
create function pg_temp.added() returns text language sql as $$
  select ((now_held->>'held')::bigint - (before.totals->>'held')::bigint) || ' ' || ((now_held->>'held_active')::bigint - (before.totals->>'held_active')::bigint)
  from before, public.admin_credit_totals('2026-03-10T00:00:00Z') as now_held
$$;

-- idle: joined and signed in long ago, and did nothing since.
insert into auth.users(id,email,aud,role,is_anonymous,created_at,last_sign_in_at)
select ('c8a1000' || n || '-0000-4000-8000-00000000000' || n)::uuid, 'credit-totals-' || n || '@audit.invalid', 'authenticated', 'authenticated', n in (6, 7), '2026-01-01T00:00:00Z', '2026-01-02T00:00:00Z'
from generate_series(1, 8) as n;
update public.profiles set created_at='2026-01-01T00:00:00Z', credits=0, promotional_credits=0 where id::text like 'c8a1000%';
select is(pg_temp.added(), '0 0', 'people with no credits add nothing');

update public.profiles set credits=1000 where id='c8a10001-0000-4000-8000-000000000001';
select is(pg_temp.added(), '1000 0', 'credits left with someone long gone are held, and not active');

update public.profiles set credits=100, promotional_credits=40 where id='c8a10002-0000-4000-8000-000000000002';
update auth.users set last_sign_in_at='2026-03-10T00:00:00Z' where id='c8a10002-0000-4000-8000-000000000002';
select is(pg_temp.added(), '1100 100', 'a sign-in makes them active, and promotional credits are part of the balance');

update public.profiles set credits=20 where id='c8a10003-0000-4000-8000-000000000003';
insert into auth.sessions(id,user_id,created_at,updated_at,refreshed_at) values
  ('c8a20003-0000-4000-8000-000000000003','c8a10003-0000-4000-8000-000000000003','2026-01-02T00:00:00Z','2026-01-02T00:00:00Z','2026-03-11 00:00:00');
select is(pg_temp.added(), '1120 120', 'so does opening the app on an old sign-in');

update public.profiles set credits=3 where id='c8a10004-0000-4000-8000-000000000004';
insert into public.generations(user_id,status,model,cost,category,created_at) values ('c8a10004-0000-4000-8000-000000000004','succeeded','credit-totals',1,'image','2026-03-12T00:00:00Z'),
  ('c8a10001-0000-4000-8000-000000000001','succeeded','credit-totals',1,'image','2026-03-09T23:59:59Z');
select is(pg_temp.added(), '1123 123', 'so does making something, but not the day before');

-- Someone's guest of old: what the guest did is the person's.
update public.profiles set credits=7 where id='c8a10005-0000-4000-8000-000000000005';
update public.profiles set identity_state='merged', merged_at='2026-01-03T00:00:00Z', merged_into_user_id='c8a10005-0000-4000-8000-000000000005' where id='c8a10006-0000-4000-8000-000000000006';
select is(pg_temp.added(), '1130 123', 'a linked guest who did nothing does not make its account active');
insert into public.generations(user_id,status,model,cost,category,created_at) values ('c8a10006-0000-4000-8000-000000000006','succeeded','credit-totals',1,'image','2026-03-12T00:00:00Z');
select is(pg_temp.added(), '1130 130', 'one who made something does');

update public.profiles set credits=2 where id='c8a10008-0000-4000-8000-000000000008';
insert into public.posts(user_id,visibility,category,post_format,title,body,source_kind,created_at) values ('c8a10008-0000-4000-8000-000000000008','private','text','text','Totals','Words','external','2026-03-12T00:00:00Z');
select is(pg_temp.added(), '1132 132', 'so does a post');

update public.profiles set credits=50000, created_at='2026-03-13T00:00:00Z' where id='c8a10007-0000-4000-8000-000000000007';
select is(pg_temp.added(), '51132 50132', 'a guest who just came counts too');

update public.profiles set credits=-400 where id='c8a10008-0000-4000-8000-000000000008';
select is(pg_temp.added(), '51130 50130', 'a debt takes nothing off what others hold');

select * from finish();
rollback;
