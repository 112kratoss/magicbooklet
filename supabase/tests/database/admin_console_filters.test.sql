begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(45);

-- Who may call, and how.
select ok(not has_function_privilege('anon','public.admin_list_users(text,text,text,text,text,text,timestamptz,text,integer,integer)','EXECUTE'), 'anonymous cannot list people');
select ok(not has_function_privilege('authenticated','public.admin_list_users(text,text,text,text,text,text,timestamptz,text,integer,integer)','EXECUTE'), 'a signed-in client cannot list people');
select ok(has_function_privilege('service_role','public.admin_list_users(text,text,text,text,text,text,timestamptz,text,integer,integer)','EXECUTE'), 'the console''s service role can');
select ok(not has_function_privilege('authenticated','public.admin_generation_model_counts(timestamptz,uuid[])','EXECUTE'), 'a signed-in client cannot count models');
select ok(not has_function_privilege('authenticated','public.admin_generation_failure_groups(timestamptz,integer)','EXECUTE'), 'a signed-in client cannot read failures');
select ok(not has_table_privilege('authenticated','public.admin_media_views','SELECT'), 'a signed-in client cannot read the record of what was opened');
select ok(not has_table_privilege('anon','public.admin_media_views','SELECT'), 'nor can anyone signed out');
select ok(has_table_privilege('service_role','public.admin_media_views','INSERT'), 'the console can add to the record');
select ok(not has_table_privilege('service_role','public.admin_media_views','UPDATE'), 'and cannot change it');
select ok(not has_table_privilege('service_role','public.admin_media_views','DELETE'), 'or take from it');

select throws_ok($$select * from public.admin_list_users(p_activity => 'everything')$$, '22023', null, 'an activity it does not know is refused');
select throws_ok($$select * from public.admin_list_users(p_money => 'rich')$$, '22023', null, 'a money filter it does not know is refused');
select throws_ok($$select * from public.admin_list_users(p_state => 'odd')$$, '22023', null, 'a state it does not know is refused');
select throws_ok($$select * from public.admin_list_users(p_joined_on => 'fax')$$, '22023', null, 'a surface it does not know is refused');
select throws_ok($$select * from public.admin_list_users(p_sort => 'luck')$$, '22023', null, 'a sort it does not know is refused');

-- maker:  made things as a guest and as an account, posts, paid.
-- guest:  the maker's guest from before sign-up.
-- idle:   signed up and did nothing.
-- failer: every run failed. Suspended, and one of the runs is reported.
insert into auth.users(id,email,aud,role,is_anonymous,created_at,last_sign_in_at,banned_until) values
  ('b6f10001-0000-4000-8000-000000000001','filterprobe-maker@audit.invalid','authenticated','authenticated',false,now() - interval '40 days',now() - interval '1 hour',null),
  ('b6f10002-0000-4000-8000-000000000002',null,'authenticated','authenticated',true,now() - interval '41 days',null,null),
  ('b6f10003-0000-4000-8000-000000000003','filterprobe-idle@audit.invalid','authenticated','authenticated',false,now() - interval '2 days',null,null),
  ('b6f10004-0000-4000-8000-000000000004','someone-else@failer.invalid','authenticated','authenticated',false,now() - interval '1 day',null,now() + interval '1 day');
update public.profiles set username='filterprobe-maker', display_name='Filterprobe maker', credits=500, created_at=now() - interval '40 days' where id='b6f10001-0000-4000-8000-000000000001';
update public.profiles set display_name='Filterprobe guest', created_at=now() - interval '41 days', credits=0, promotional_credits=0, merged_into_user_id='b6f10001-0000-4000-8000-000000000001', merged_at=now() - interval '40 days', identity_state='merged' where id='b6f10002-0000-4000-8000-000000000002';
update public.profiles set username='filterprobe-idle', display_name='Filterprobe idle', credits=25, created_at=now() - interval '2 days' where id='b6f10003-0000-4000-8000-000000000003';
update public.profiles set username='filterprobe-failer', display_name='Filterprobe failer', credits=3, promotional_credits=3, created_at=now() - interval '1 day' where id='b6f10004-0000-4000-8000-000000000004';

insert into public.generations(id,user_id,status,model,cost,refunded,error_message,created_at,category) values
  ('b6f20001-0000-4000-8000-000000000001','b6f10002-0000-4000-8000-000000000002','succeeded','filterprobe-model',8,false,null,now() - interval '41 days','image'),
  ('b6f20002-0000-4000-8000-000000000002','b6f10001-0000-4000-8000-000000000001','succeeded','filterprobe-model',12,false,null,now() - interval '3 days','image'),
  ('b6f20003-0000-4000-8000-000000000003','b6f10001-0000-4000-8000-000000000001','failed','filterprobe-model',20,true,'Task 0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f took 31 seconds',now() - interval '2 days','video'),
  ('b6f20004-0000-4000-8000-000000000004','b6f10004-0000-4000-8000-000000000004','failed','filterprobe-model',20,true,'Task 9a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f took 7 seconds',now() - interval '3 hours','video');
insert into public.posts(id,user_id,visibility,category,post_format,title,body,source_kind,created_at) values
  ('b6f30001-0000-4000-8000-000000000001','b6f10001-0000-4000-8000-000000000001','public','text','text','One','Words','external',now() - interval '1 day'),
  ('b6f30002-0000-4000-8000-000000000002','b6f10003-0000-4000-8000-000000000003','private','text','text','Two','Words','external',now() - interval '1 day');
insert into public.transactions(user_id,razorpay_order_id,amount,credits,status) values
  ('b6f10001-0000-4000-8000-000000000001','filterprobe-order-1',41500,500,'success'),
  ('b6f10003-0000-4000-8000-000000000003','filterprobe-order-2',41500,500,'created');
insert into public.credit_grant_programs(program_key,display_name,amount,promotional_amount) values ('filterprobe_program','Filterprobe',25,25);
insert into public.credit_grants(user_id,program_key,amount,promotional_amount,source_surface,credits_balance_after,promotional_credits_balance_after) values
  ('b6f10002-0000-4000-8000-000000000002','filterprobe_program',25,25,'mobile',25,25),
  ('b6f10003-0000-4000-8000-000000000003','filterprobe_program',25,25,'web',25,25);
insert into public.moderation_reports(target_type,generation_id,reason,source_surface,status) values
  ('generation','b6f20004-0000-4000-8000-000000000004','offensive_ai_output','generation-viewer','open');

create temp view maker as select * from public.admin_list_users('b6f10001-0000-4000-8000-000000000001','all');
select is((select generation_count from maker), 3::bigint, 'an account counts what it made as a guest');
select is((select failed_generation_count from maker), 1::bigint, 'and how many of them failed');
select is((select creation_credits_spent from maker), 20::bigint, 'spending leaves refunded runs out');
select is((select public_post_count from maker), 1::bigint, 'public posts are counted');
select is((select has_paid from maker), true, 'a settled purchase is money');
select is((select joined_on from maker), 'app', 'the guest''s welcome credits say where the person started');
select is((select open_report_count from maker), 0::bigint, 'nobody reported the maker');
select ok((select last_active_at from maker) > now() - interval '2 hours', 'last active reads the sign-in');
select is(
  (select generation_count from public.admin_list_users('b6f10002-0000-4000-8000-000000000002','all')),
  1::bigint, 'the linked guest still shows its own'
);

create function pg_temp.found(p_activity text default null, p_money text default null, p_state text default null, p_joined_on text default null, p_joined_after timestamptz default null, p_sort text default 'newest')
returns text[] language sql as $$
  select array_agg(right(id::text, 1) order by position)
  from public.admin_list_users('filterprobe','registered',p_activity,p_money,p_state,p_joined_on,p_joined_after,p_sort,25,0) with ordinality as listed(id,username,display_name,avatar_url,email,credits,promotional_credits,created_at,is_guest,merged_into_user_id,is_suspended,joined_on,has_paid,generation_count,failed_generation_count,public_post_count,creation_credits_spent,open_report_count,last_active_at,total_count,position)
$$;
select is(pg_temp.found(), array['4','3','1'], 'newest first, guests left out');
select is(pg_temp.found(p_activity => 'made'), array['4','1'], 'made something');
select is(pg_temp.found(p_activity => 'none'), array['3'], 'never made anything');
select is(pg_temp.found(p_activity => 'posted'), array['1'], 'posted: a private post is not one');
select is(pg_temp.found(p_activity => 'only_failed'), array['4'], 'every run failed');
select is(pg_temp.found(p_money => 'paid'), array['1'], 'paid');
select is(pg_temp.found(p_money => 'never_paid'), array['4','3'], 'an unpaid checkout is not a payment');
select is(pg_temp.found(p_money => 'low_credits'), array['4'], 'nearly out of credits');
select is(pg_temp.found(p_state => 'suspended'), array['4'], 'suspended');
select is(pg_temp.found(p_state => 'reported'), array['4'], 'a report about a creation counts against whoever made it');
select is(pg_temp.found(p_joined_on => 'app'), array['1'], 'started in the app');
select is(pg_temp.found(p_joined_on => 'web'), array['3'], 'started on the web');
select is(pg_temp.found(p_joined_after => now() - interval '7 days'), array['4','3'], 'joined this week');
select is(pg_temp.found(p_sort => 'generations'), array['1','4','3'], 'most creations first');
select is(pg_temp.found(p_sort => 'active'), array['1','4','3'], 'last active first');
select is(
  (select array_agg(id::text) from public.admin_list_users('@failer.invalid')),
  array['b6f10004-0000-4000-8000-000000000004'], 'an email address finds its account'
);
select is(
  (select array_agg(total_count) from public.admin_list_users('filterprobe','registered',p_limit => 1)),
  array[3::bigint], 'the total counts every page'
);

select is(
  (select array[total, failed] from public.admin_generation_model_counts(now() - interval '10 days') where model='filterprobe-model'),
  array[3::bigint, 2::bigint], 'a model''s runs and failures since a moment'
);
select is(
  (select array[total, failed] from public.admin_generation_model_counts(null, array['b6f10001-0000-4000-8000-000000000001','b6f10002-0000-4000-8000-000000000002']::uuid[]) where model='filterprobe-model'),
  array[3::bigint, 1::bigint], 'or one person''s, their guest''s with them'
);
select is(
  (select array[reason, failed::text, people::text] from public.admin_generation_failure_groups(now() - interval '10 days', 50) where model='filterprobe-model'),
  array['Task [id] took [n] seconds', '2', '2'], 'the same failure is one group whatever its ids and numbers'
);

insert into public.admin_media_views(reviewer_id,subject_type,subject_id,owner_user_id)
  values ('b6f10001-0000-4000-8000-000000000001','generation','b6f20004-0000-4000-8000-000000000004','b6f10004-0000-4000-8000-000000000004');
delete from auth.users where id='b6f10004-0000-4000-8000-000000000004';
select is(
  (select owner_user_id from public.admin_media_views where subject_id='b6f20004-0000-4000-8000-000000000004'),
  null::uuid, 'deleting the account keeps the record and lets go of the person'
);

select * from finish();
rollback;
