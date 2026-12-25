begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(82);

-- Who may call, and how.
create temp table console_functions(signature text) on commit drop;
insert into console_functions values
  ('public.admin_list_own_accounts()'),
  ('public.admin_is_own(public.posts)'),
  ('public.admin_is_own(public.generations)'),
  ('public.admin_money_orders()'),
  ('public.admin_generation_model_counts(timestamptz,uuid[],boolean)'),
  ('public.admin_generation_failure_groups(timestamptz,integer,boolean)'),
  ('public.admin_insights(timestamptz,timestamptz,boolean)'),
  ('public.admin_new_account_steps(timestamptz,timestamptz,boolean)'),
  ('public.admin_model_usage(timestamptz,timestamptz,boolean)'),
  ('public.admin_feature_usage(timestamptz,timestamptz,boolean)'),
  ('public.admin_message_shape(text)'),
  ('public.admin_app_error_groups(timestamptz,integer)');
select is(
  (select count(*) from console_functions where has_function_privilege('anon',signature,'EXECUTE') or has_function_privilege('authenticated',signature,'EXECUTE')),
  0::bigint, 'no visitor or signed-in client can call any of it'
);
select is(
  (select count(*) from console_functions where has_function_privilege('service_role',signature,'EXECUTE')),
  12::bigint, 'the console can call all of it'
);
select ok(
  (select proconfig @> array['plan_cache_mode=force_custom_plan'] from pg_proc where oid='public.admin_list_users(text,text,text,text,text,text,timestamptz,text,integer,integer)'::regprocedure),
  'the Users list is planned for what each call asks, or it stops answering once there are thousands of accounts'
);
select ok(not has_table_privilege('authenticated','public.admin_own_accounts','SELECT'), 'a signed-in client cannot read which accounts are ours');
select ok(not has_table_privilege('anon','public.admin_own_accounts','SELECT'), 'nor can anyone signed out');
select ok(
  has_table_privilege('service_role','public.admin_own_accounts','INSERT') and has_table_privilege('service_role','public.admin_own_accounts','DELETE'),
  'the console marks an account and takes the mark off'
);
select ok(not has_table_privilege('service_role','public.admin_own_accounts','UPDATE'), 'a mark is never edited');

-- The week read is 10 March 10:00 to 17 March 10:00, India time.
-- maya:   joined in it in the app, after making something as a guest. Posts, and came back.
-- ben:    joined on its last evening on the web, opened a checkout and left it.
-- olga:   an old account: made something the week before, and paid this week.
-- tester: ours, marked. Its guest posted.
-- ada:    the official account, ours without a mark.
insert into auth.users(id,email,aud,role,is_anonymous,created_at) values
  ('c7a10001-0000-4000-8000-000000000001','insights-maya@audit.invalid','authenticated','authenticated',false,'2026-03-11T09:00:00+05:30'),
  ('c7a10002-0000-4000-8000-000000000002',null,'authenticated','authenticated',true,'2026-03-11T08:00:00+05:30'),
  ('c7a10003-0000-4000-8000-000000000003','insights-ben@audit.invalid','authenticated','authenticated',false,'2026-03-16T23:00:00+05:30'),
  ('c7a10004-0000-4000-8000-000000000004','insights-olga@audit.invalid','authenticated','authenticated',false,'2026-01-02T12:00:00+05:30'),
  ('c7a10005-0000-4000-8000-000000000005','insights-tester@audit.invalid','authenticated','authenticated',false,'2026-03-12T12:00:00+05:30'),
  ('c7a10006-0000-4000-8000-000000000006',null,'authenticated','authenticated',true,'2026-03-12T11:00:00+05:30'),
  ('c7a10007-0000-4000-8000-000000000007','insights-ada@audit.invalid','authenticated','authenticated',false,'2026-01-01T12:00:00+05:30');
update public.profiles set created_at='2026-03-11T09:00:00+05:30', username='insights-maya' where id='c7a10001-0000-4000-8000-000000000001';
update public.profiles set created_at='2026-03-11T08:00:00+05:30', credits=0, promotional_credits=0, identity_state='merged', merged_at='2026-03-11T09:00:00+05:30', merged_into_user_id='c7a10001-0000-4000-8000-000000000001' where id='c7a10002-0000-4000-8000-000000000002';
update public.profiles set created_at='2026-03-16T23:00:00+05:30', username='insights-ben' where id='c7a10003-0000-4000-8000-000000000003';
update public.profiles set created_at='2026-01-02T12:00:00+05:30', username='insights-olga' where id='c7a10004-0000-4000-8000-000000000004';
update public.profiles set created_at='2026-03-12T12:00:00+05:30', username='insights-tester' where id='c7a10005-0000-4000-8000-000000000005';
update public.profiles set created_at='2026-03-12T11:00:00+05:30', credits=0, promotional_credits=0, identity_state='merged', merged_at='2026-03-12T12:00:00+05:30', merged_into_user_id='c7a10005-0000-4000-8000-000000000005' where id='c7a10006-0000-4000-8000-000000000006';
update public.profiles set created_at='2026-01-01T12:00:00+05:30', username='magicbooklet' where id='c7a10007-0000-4000-8000-000000000007';

insert into public.admin_own_accounts(user_id,marked_by) values ('c7a10005-0000-4000-8000-000000000005','c7a10007-0000-4000-8000-000000000007');

insert into public.generations(id,user_id,status,model,cost,refunded,error_message,created_at,completed_at,category) values
  ('c7a20001-0000-4000-8000-000000000001','c7a10002-0000-4000-8000-000000000002','succeeded','insights-model',8,false,null,'2026-03-11T08:30:00+05:30','2026-03-11T08:30:40+05:30','image'),
  -- 20:00 on the 12th in London, already the 13th in India.
  ('c7a20002-0000-4000-8000-000000000002','c7a10001-0000-4000-8000-000000000001','failed','insights-model',20,true,'Refused','2026-03-12T20:00:00Z','2026-03-12T20:01:00Z','video'),
  ('c7a20003-0000-4000-8000-000000000003','c7a10004-0000-4000-8000-000000000004','succeeded','insights-model',12,false,null,'2026-03-05T12:00:00+05:30','2026-03-05T12:01:00+05:30','image'),
  -- Before the week before, and at the very end of the week: neither is in either.
  ('c7a20004-0000-4000-8000-000000000004','c7a10004-0000-4000-8000-000000000004','succeeded','insights-model',12,false,null,'2026-03-03T09:59:00+05:30',null,'image'),
  ('c7a20005-0000-4000-8000-000000000005','c7a10004-0000-4000-8000-000000000004','succeeded','insights-model',12,false,null,'2026-03-17T10:00:00+05:30',null,'image'),
  ('c7a20006-0000-4000-8000-000000000006','c7a10007-0000-4000-8000-000000000007','failed','insights-model',500,false,'Refused','2026-03-12T12:00:00+05:30',null,'video'),
  ('c7a20007-0000-4000-8000-000000000007','c7a10005-0000-4000-8000-000000000005','succeeded','insights-other-model',30,false,null,'2026-03-12T13:00:00+05:30',null,'video');
-- One that olga made in the week and has since deleted.
insert into public.generations(id,user_id,status,model,cost,refunded,created_at,category) values
  ('c7a20008-0000-4000-8000-000000000008','c7a10004-0000-4000-8000-000000000004','succeeded','insights-model',5,false,'2026-03-14T12:00:00+05:30','image');
delete from public.generations where id='c7a20008-0000-4000-8000-000000000008';

insert into public.posts(id,user_id,visibility,category,post_format,title,body,source_kind,created_at) values
  ('c7a30001-0000-4000-8000-000000000001','c7a10001-0000-4000-8000-000000000001','public','text','text','One','Words','external','2026-03-13T12:00:00+05:30'),
  ('c7a30002-0000-4000-8000-000000000002','c7a10004-0000-4000-8000-000000000004','private','text','text','Two','Words','external','2026-03-13T12:00:00+05:30'),
  ('c7a30003-0000-4000-8000-000000000003','c7a10006-0000-4000-8000-000000000006','public','text','text','Three','Words','external','2026-03-13T12:00:00+05:30');

insert into public.onboarding_events(client_event_id,installation_id,user_id,flow_version,platform,event_name,occurred_at,created_at) values
  ('c7a40001-0000-4000-8000-000000000001','fid_'||repeat('a1',32),'c7a10001-0000-4000-8000-000000000001',1,'ios','app_opened','2026-03-11T09:00:00+05:30','2026-03-11T09:00:00+05:30'),
  ('c7a40002-0000-4000-8000-000000000002','fid_'||repeat('b2',32),'c7a10003-0000-4000-8000-000000000003',1,'web','app_opened','2026-03-16T23:00:00+05:30','2026-03-16T23:00:00+05:30');

insert into public.credit_grant_programs(program_key,display_name,amount,promotional_amount) values ('insights_program','Insights',25,25);
insert into public.credit_grants(user_id,program_key,amount,promotional_amount,source_surface,credits_balance_after,promotional_credits_balance_after,claimed_at) values
  ('c7a10002-0000-4000-8000-000000000002','insights_program',25,25,'mobile',25,25,'2026-03-11T08:10:00+05:30'),
  ('c7a10003-0000-4000-8000-000000000003','insights_program',25,25,'web',25,25,'2026-03-16T23:01:00+05:30');

insert into public.transactions(user_id,razorpay_order_id,amount,credits,status,is_test,created_at) values
  ('c7a10003-0000-4000-8000-000000000003','insights-order-1',41500,500,'created',false,'2026-03-16T23:10:00+05:30'),
  ('c7a10004-0000-4000-8000-000000000004','insights-order-2',41500,500,'created',false,'2026-03-15T12:00:00+05:30'),
  ('c7a10004-0000-4000-8000-000000000004','insights-order-3',41500,500,'success',false,'2026-03-15T12:05:00+05:30'),
  ('c7a10004-0000-4000-8000-000000000004','insights-order-4',100,500,'success',true,'2026-03-15T12:06:00+05:30'),
  ('c7a10001-0000-4000-8000-000000000001','insights-order-5',41500,500,'refunded',false,'2026-02-01T12:00:00+05:30');

create temp view week as select * from public.admin_insights('2026-03-10T10:00:00+05:30','2026-03-17T10:00:00+05:30');
create temp view all_week as select * from public.admin_insights('2026-03-10T10:00:00+05:30','2026-03-17T10:00:00+05:30',true);
create temp view total as select * from week where day is null and not is_previous;
create temp view before as select * from week where day is null and is_previous;

select is((select count(*) from week where is_previous), 1::bigint, 'the span before is its total and no days');
select is((select array_agg(day order by day) from week where day is not null and new_accounts > 0), array['2026-03-11','2026-03-16']::date[], 'accounts by the day they joined');
select is((select new_accounts from total), 2::bigint, 'two accounts joined; a guest is not one');
select is((select array[new_accounts_app,new_accounts_web] from total), array[1,1]::bigint[], 'one started in the app, by its guest''s welcome credits, and one on the web');
select is((select active_accounts from total), 3::bigint, 'opening, making and keeping a post private are all activity');
select is((select active_accounts from before), 1::bigint, 'the week before had one');
select is((select makers from total), 2::bigint, 'a guest''s work is its account''s');
select is((select creations from total), 3::bigint, 'a deleted creation was still made');
select is((select failed_creations from total), 1::bigint, 'one failed');
select is((select credits_spent from total), 13::bigint, 'a refunded run cost nothing, a deleted one did');
select is((select creations from before), 1::bigint, 'the week before has its own, and nothing older');
select is((select public_posts from total), 1::bigint, 'a private post is not a public one');
select is((select posters from total), 1::bigint, 'by one person');
select is((select web_checkouts from total), 3::bigint, 'checkouts opened, test ones left out');
select is((select web_checkouts_paid from total), 1::bigint, 'one of them was paid');
select is((select app_purchases from total), 0::bigint, 'nothing was bought in the app');
select is((select failed_creations from week where day='2026-03-13'), 1::bigint, 'a day is India''s, not London''s');
select is((select coalesce(sum(failed_creations),0) from week where day='2026-03-12'), 0::numeric, 'so nothing failed on the 12th');
select is((select sum(creations) from week where day is not null), 3::numeric, 'the days hold every creation of the span');
select is((select creations from all_week where day is null and not is_previous), 5::bigint, 'with ours, their runs count');
select is((select new_accounts from all_week where day is null and not is_previous), 3::bigint, 'and so does the marked account');
select is((select public_posts from all_week where day is null and not is_previous), 2::bigint, 'and what its guest posted');

-- The store's own purchases, a sandbox one left out.
insert into public.mobile_purchase_intents(id,user_id,product_id,entitlement_type,amount_subunits,currency,credits,status,expires_at) values
  ('c7a50001-0000-4000-8000-000000000001','c7a10004-0000-4000-8000-000000000004','insights.pack','credits',166000,'INR',2000,'pending',now() + interval '1 day'),
  ('c7a50002-0000-4000-8000-000000000002','c7a10004-0000-4000-8000-000000000004','insights.pack','credits',166000,'INR',2000,'pending',now() + interval '1 day');
insert into public.mobile_store_transactions(provider,store_transaction_id,external_order_id,purchase_intent_id,user_id,product_id,entitlement_type,amount_subunits,currency,credits,status,created_at) values
  ('play_store','insights-store-1','mobile_insights_1','c7a50001-0000-4000-8000-000000000001','c7a10004-0000-4000-8000-000000000004','insights.pack','credits',166000,'INR',2000,'active','2026-03-14T12:00:00+05:30'),
  ('sandbox','insights-store-2','mobile_insights_2','c7a50002-0000-4000-8000-000000000002','c7a10004-0000-4000-8000-000000000004','insights.pack','credits',166000,'INR',2000,'active','2026-03-14T12:00:00+05:30');
select is((select app_purchases from total), 1::bigint, 'a store purchase counts, a sandbox one does not');

-- A deleted account leaves its orders behind, and they are still money. One of ours is still ours.
insert into public.transactions(user_id,razorpay_order_id,amount,credits,status,is_test,created_at) values
  (null,'insights-order-6',41500,500,'success',false,'2026-03-15T13:00:00+05:30'),
  ('c7a10005-0000-4000-8000-000000000005','insights-order-7',41500,500,'success',false,'2026-03-15T13:00:00+05:30');
select is((select array[web_checkouts,web_checkouts_paid] from total), array[4,2]::bigint[], 'a deleted buyer''s order counts, one of ours does not');
select is((select array[web_checkouts,web_checkouts_paid] from all_week where day is null and not is_previous), array[5,3]::bigint[], 'until ours are asked for');
select is((select active_accounts from total), 3::bigint, 'and nobody was active for it');

create temp view steps as select * from public.admin_new_account_steps('2026-03-10T10:00:00+05:30','2026-03-17T10:00:00+05:30');
select is((select joined from steps), 2::bigint, 'the same two accounts joined');
select is((select array[made,got_one] from steps), array[1,1]::bigint[], 'one made something, as a guest, and got it');
select is((select posted from steps), 1::bigint, 'and posted');
select is((select array[opened_checkout,paid] from steps), array[2,0]::bigint[], 'a refund is a checkout that was opened and not a sale');
select is((select had_later_day from steps), 2::bigint, 'both have had a day after the one they joined on');
select is((select came_back from steps), 1::bigint, 'one of them came back');
insert into public.post_comments(post_id,user_id,body,created_at) values ('c7a30001-0000-4000-8000-000000000001','c7a10003-0000-4000-8000-000000000003','Lovely','2026-03-18T12:00:00+05:30');
select is((select came_back from steps), 2::bigint, 'and so did one who only wrote a comment');
select is(
  (select had_later_day from public.admin_new_account_steps('2026-03-10T10:00:00+05:30','2026-03-16T23:59:00+05:30')),
  1::bigint, 'an account that joined today has had no later day'
);
select is(
  (select joined from public.admin_new_account_steps('2026-03-10T10:00:00+05:30','2026-03-17T10:00:00+05:30',true)),
  3::bigint, 'with ours, the marked account joined too'
);

create temp view models as select * from public.admin_model_usage('2026-03-10T10:00:00+05:30','2026-03-17T10:00:00+05:30');
select is((select array_agg(model) from models), array['insights-model'], 'a model only ours ran is left out');
select is((select array[runs,failed,people,credits_spent,runs_before] from models), array[2,1,1,8,1]::bigint[], 'runs, failures, people, credits, and the runs before');
select is((select typical_seconds from models), 40::double precision, 'how long a finished run took; a failed one says nothing');
select is(
  (select array[runs,failed,credits_spent] from public.admin_model_usage('2026-03-10T10:00:00+05:30','2026-03-17T10:00:00+05:30',true) where model='insights-model'),
  array[3,2,508]::bigint[], 'with ours, theirs count'
);

insert into public.follows(follower_id,following_id,created_at) values
  ('c7a10003-0000-4000-8000-000000000003','c7a10001-0000-4000-8000-000000000001','2026-03-16T23:30:00+05:30'),
  ('c7a10001-0000-4000-8000-000000000001','c7a10004-0000-4000-8000-000000000004','2026-03-06T12:00:00+05:30'),
  ('c7a10005-0000-4000-8000-000000000005','c7a10001-0000-4000-8000-000000000001','2026-03-13T12:00:00+05:30');
create temp view features as select * from public.admin_feature_usage('2026-03-10T10:00:00+05:30','2026-03-17T10:00:00+05:30');
select is((select count(*) from features), 14::bigint, 'a feature nobody used is a row all the same');
select is((select array[people,uses,uses_before] from features where feature='follows'), array[1,1,1]::bigint[], 'who used it, how often, and the span before');
select is((select feature from features limit 1), 'follows', 'the most used first');
select is((select sum(uses) from features where feature <> 'follows'), 0::numeric, 'and nothing for the rest');

-- A template's form that was only opened, one given up before it started, a creator's
-- own test, and one that ran. A one-tap template has no run but the creation.
insert into public.templates(id,name,creator_user_id,status,is_active) values
  ('c7a70001-0000-4000-8000-000000000001','Insights template','c7a10004-0000-4000-8000-000000000004','draft',true);
insert into public.template_runs(id,template_id,user_id,graph_snapshot,graph_hash,output_node_id,output_kind,status,is_test,estimated_total_credits,estimated_remaining_credits,created_at)
select id::uuid,'c7a70001-0000-4000-8000-000000000001','c7a10003-0000-4000-8000-000000000003','{}',repeat('a',64),'output','image',status,is_test,10,10,'2026-03-16T23:20:00+05:30'
from (values
  ('c7a71001-0000-4000-8000-000000000001','collecting_inputs',false),
  ('c7a71002-0000-4000-8000-000000000002','cancelled',false),
  ('c7a71003-0000-4000-8000-000000000003','succeeded',true),
  ('c7a71004-0000-4000-8000-000000000004','failed',false)
) as run(id,status,is_test);
insert into public.template_run_steps(run_id,node_id,kind,media_kind,label,status,started_at)
select id::uuid,'node','generation','image','Picture',status,started_at::timestamptz
from (values
  ('c7a71001-0000-4000-8000-000000000001','queued',null),
  ('c7a71002-0000-4000-8000-000000000002','cancelled',null),
  ('c7a71003-0000-4000-8000-000000000003','succeeded','2026-03-16T23:21:00+05:30'),
  ('c7a71004-0000-4000-8000-000000000004','failed','2026-03-16T23:21:00+05:30')
) as step(id,status,started_at);
select is((select array[people,uses] from features where feature='templates'), array[1,1]::bigint[], 'a template is used once its run starts, whatever came of it');
insert into public.generation_presets(id,slug) values ('c7a72001-0000-4000-8000-000000000001','insights-one-tap');
insert into public.generation_preset_versions(id,preset_id,version,name,output_kind,boxes,model_kind,model_id,prompt,manifest_hash,verified_catalog_revision) values
  ('c7a72002-0000-4000-8000-000000000002','c7a72001-0000-4000-8000-000000000001',1,'One tap','image','[{"key":"photo"}]','image','insights-one-tap','p',repeat('a',64),'rev-1');
insert into public.generations(user_id,status,model,cost,refunded,created_at,category,preset_version_id) values
  ('c7a10004-0000-4000-8000-000000000004','succeeded','insights-one-tap',4,false,'2026-03-14T12:00:00+05:30','image','c7a72002-0000-4000-8000-000000000002');
select is((select array[people,uses] from features where feature='templates'), array[2,2]::bigint[], 'and a one-tap template by the creation it made');

-- Olga enhanced one prompt, and had a studio write a scene.
insert into public.ai_usage_events(id,user_id,feature,provider,model,status,created_at) values
  ('c7a73001-0000-4000-8000-000000000001','c7a10004-0000-4000-8000-000000000004','prompt_enhancement','kie','writer','succeeded','2026-03-14T12:00:00+05:30'),
  ('c7a73002-0000-4000-8000-000000000002','c7a10004-0000-4000-8000-000000000004','prompt_enhancement','kie','writer','succeeded','2026-03-14T13:00:00+05:30');
insert into public.anime_studio_runs(user_id,idempotency_key,idea,duration_seconds,quality,surface,quoted_credits,writer_charge,created_at) values
  ('c7a10004-0000-4000-8000-000000000004','c7a74001-0000-4000-8000-000000000001','two rivals duel on a rooftop',10,'480p','web',100,'{"eventId":"c7a73002-0000-4000-8000-000000000002"}','2026-03-14T13:00:00+05:30');
select is(
  (select array_agg(feature || ' ' || people || '/' || uses order by feature) from features where feature in ('enhance','studios')),
  array['enhance 1/1','studios 1/1'], 'a studio run''s own writer is not a prompt somebody enhanced'
);

insert into public.post_share_events(post_id,actor_user_id,event_type,source_surface,created_at) values
  ('c7a30001-0000-4000-8000-000000000001',null,'share_click','detail-page','2026-03-14T12:00:00+05:30'),
  ('c7a30001-0000-4000-8000-000000000001',null,'share_click','detail-page','2026-03-06T12:00:00+05:30'),
  ('c7a30001-0000-4000-8000-000000000001','c7a10003-0000-4000-8000-000000000003','share_click','detail-page','2026-03-16T23:30:00+05:30'),
  ('c7a30001-0000-4000-8000-000000000001','c7a10005-0000-4000-8000-000000000005','share_click','detail-page','2026-03-14T12:00:00+05:30');
select is((select array[people,uses,uses_before] from features where feature='shares'), array[1,2,1]::bigint[], 'a visitor''s share is one more time and nobody more, then as now');

-- Everything else, once by olga and once by our tester, where the row also names someone who did not do it.
insert into public.workflow_canvases(id,user_id,graph) values
  ('c7a75001-0000-4000-8000-000000000001','c7a10004-0000-4000-8000-000000000004','{}'), ('c7a75002-0000-4000-8000-000000000002','c7a10005-0000-4000-8000-000000000005','{}');
insert into public.workflow_canvas_runs(canvas_id,user_id,start_node_id,mode,created_at) values
  ('c7a75001-0000-4000-8000-000000000001','c7a10004-0000-4000-8000-000000000004','node','node','2026-03-14T12:00:00+05:30'),
  ('c7a75002-0000-4000-8000-000000000002','c7a10005-0000-4000-8000-000000000005','node','node','2026-03-14T12:00:00+05:30');
insert into public.layout_projects(user_id,title,doc,doc_bytes,created_at) values
  ('c7a10004-0000-4000-8000-000000000004','Insights','{"name":"Insights"}',20,'2026-03-14T12:00:00+05:30'), ('c7a10005-0000-4000-8000-000000000005','Insights','{"name":"Insights"}',20,'2026-03-14T12:00:00+05:30');
insert into public.completed_post_remixes(generation_id,post_id,actor_user_id,completed_at) values
  ('c7a20005-0000-4000-8000-000000000005','c7a30001-0000-4000-8000-000000000001','c7a10004-0000-4000-8000-000000000004','2026-03-14T12:00:00+05:30'),
  ('c7a20007-0000-4000-8000-000000000007','c7a30001-0000-4000-8000-000000000001','c7a10005-0000-4000-8000-000000000005','2026-03-14T12:00:00+05:30');
insert into public.post_resource_bundle_orders(buyer_user_id,razorpay_order_id,amount_subunits,currency,status,created_at) values
  ('c7a10004-0000-4000-8000-000000000004','free_insights_1',0,'USD','paid','2026-03-14T12:00:00+05:30'), ('c7a10004-0000-4000-8000-000000000004','insights-recipe-refunded',100,'USD','failed','2026-03-14T12:00:00+05:30'), ('c7a10005-0000-4000-8000-000000000005','free_insights_2',0,'USD','paid','2026-03-14T12:00:00+05:30');
insert into public.post_comments(post_id,user_id,body,created_at) values
  ('c7a30001-0000-4000-8000-000000000001','c7a10004-0000-4000-8000-000000000004','Nice','2026-03-14T12:00:00+05:30'), ('c7a30001-0000-4000-8000-000000000001','c7a10005-0000-4000-8000-000000000005','Test','2026-03-14T12:00:00+05:30');
insert into public.post_saves(post_id,user_id,created_at) values
  ('c7a30001-0000-4000-8000-000000000001','c7a10004-0000-4000-8000-000000000004','2026-03-14T12:00:00+05:30'), ('c7a30001-0000-4000-8000-000000000001','c7a10005-0000-4000-8000-000000000005','2026-03-14T12:00:00+05:30');
insert into public.referral_codes(id,user_id,code) values
  ('c7a76001-0000-4000-8000-000000000001','c7a10004-0000-4000-8000-000000000004','insights01'), ('c7a76002-0000-4000-8000-000000000002','c7a10005-0000-4000-8000-000000000005','insights02');
insert into public.referral_visits(id,referral_code_id,program_id,inviter_user_id,channel,expires_at)
select visit.id::uuid, visit.code::uuid, program.id, visit.inviter::uuid, 'web', now() + interval '30 days'
from (select id from public.referral_programs where status='active' order by version desc limit 1) as program,
  (values ('c7a77001-0000-4000-8000-000000000001','c7a76001-0000-4000-8000-000000000001','c7a10004-0000-4000-8000-000000000004'),
    ('c7a77002-0000-4000-8000-000000000002','c7a76002-0000-4000-8000-000000000002','c7a10005-0000-4000-8000-000000000005')) as visit(id,code,inviter);
insert into public.referral_attributions(program_id,referral_visit_id,inviter_user_id,invitee_user_id,attributed_at)
select program_id, id, inviter_user_id, case inviter_user_id when 'c7a10004-0000-4000-8000-000000000004' then 'c7a10003-0000-4000-8000-000000000003' else 'c7a10001-0000-4000-8000-000000000001' end::uuid, '2026-03-14T12:00:00+05:30'
from public.referral_visits where id::text like 'c7a77%';
insert into public.agent_tool_calls(user_id,client_id,tool,ok,created_at) values
  ('c7a10004-0000-4000-8000-000000000004','insights','list_models',true,'2026-03-14T12:00:00+05:30'), ('c7a10005-0000-4000-8000-000000000005','insights','list_models',true,'2026-03-14T12:00:00+05:30');
insert into public.support_conversations(id,user_id) values
  ('c7a78001-0000-4000-8000-000000000001','c7a10004-0000-4000-8000-000000000004'), ('c7a78002-0000-4000-8000-000000000002','c7a10005-0000-4000-8000-000000000005');
insert into public.support_messages(conversation_id,author,body,created_at) values
  ('c7a78001-0000-4000-8000-000000000001','user','A question','2026-03-14T12:00:00+05:30'), ('c7a78001-0000-4000-8000-000000000001','staff','An answer','2026-03-14T12:00:00+05:30'),
  ('c7a78002-0000-4000-8000-000000000002','user','A test','2026-03-14T12:00:00+05:30');
select is(
  (select array_agg(feature || ' ' || people || '/' || uses order by feature) from features
    where feature in ('workflows','layouts','remixes','recipes','comments','saves','invites','agents','support')),
  array['agents 1/1','comments 1/1','invites 1/1','layouts 1/1','recipes 1/1','remixes 1/1','saves 1/1','support 1/1','workflows 1/1'],
  'each of the others counts what was done and who did it, and leaves ours out'
);

select is(
  (select array_agg(username || '/' || is_official order by username) from public.admin_list_own_accounts() join public.profiles on profiles.id = user_id where username like 'insights-%' or is_official),
  array['insights-tester/false','magicbooklet/true'], 'who is ours, and why'
);
-- Which rows are ours, as the lists ask it.
select is((select array_agg(right(id::text,1) order by id) from public.posts as post where id::text like 'c7a3%' and public.admin_is_own(post)), array['3'], 'a post by a marked account''s guest is ours');
select is((select array_agg(right(id::text,1) order by id) from public.generations as generation where id::text like 'c7a2%' and public.admin_is_own(generation)), array['6','7'], 'and so is a run by the official account or a marked one');

-- Maya's guest is marked, as a phone of ours is before it signs in: what it became is ours, and once.
insert into public.admin_own_accounts(user_id,marked_by) values ('c7a10002-0000-4000-8000-000000000002','c7a10007-0000-4000-8000-000000000007');
select is(
  (select array_agg(username order by username) from public.admin_list_own_accounts() join public.profiles on profiles.id = user_id where username like 'insights-%'),
  array['insights-maya','insights-tester'], 'a guest''s mark holds for the account it signed in to'
);
select is((select array_agg(right(id::text,1) order by id) from public.posts as post where id::text like 'c7a3%' and public.admin_is_own(post)), array['1','3'], 'that account''s posts are ours');
select is((select array_agg(right(id::text,1) order by id) from public.generations as generation where id::text like 'c7a2%' and public.admin_is_own(generation)), array['1','2','6','7'], 'and so are both their runs');
select is((select new_accounts from total), 1::bigint, 'it is left out of the figures');
insert into public.admin_own_accounts(user_id,marked_by) values ('c7a10001-0000-4000-8000-000000000001','c7a10007-0000-4000-8000-000000000007');
select is((select count(*) from public.admin_list_own_accounts() where user_id='c7a10001-0000-4000-8000-000000000001'), 1::bigint, 'an account marked twice over is one account');
delete from public.admin_own_accounts where user_id in ('c7a10001-0000-4000-8000-000000000001','c7a10002-0000-4000-8000-000000000002');
select is(
  (select array[total,failed] from public.admin_generation_model_counts('2026-03-10T10:00:00+05:30',null,true) where model='insights-model'),
  array[3,1]::bigint[], 'the Generations page counts models without them'
);
select is(
  (select array[total,failed] from public.admin_generation_model_counts(p_since => '2026-03-10T10:00:00+05:30', p_user_ids => null) where model='insights-model'),
  array[4,2]::bigint[], 'and with them for the build that does not ask'
);
select is(
  (select array[failed,people] from public.admin_generation_failure_groups('2026-03-10T10:00:00+05:30',50,true) where model='insights-model'),
  array[1,1]::bigint[], 'a failure group without them'
);
select is(
  (select array[failed,people] from public.admin_generation_failure_groups(p_since => '2026-03-10T10:00:00+05:30', p_limit => 50) where model='insights-model'),
  array[2,2]::bigint[], 'and with them'
);

-- Who opened a checkout and never paid.
select is(
  (select array_agg(username order by username) from public.admin_list_users('insights-','registered',p_money => 'unpaid_checkout')),
  array['insights-ben'], 'whoever paid in the end is not one, nor is someone given their money back'
);
-- What was sold for money before recipes, and the recipes: an order of either is
-- failed only once its money was taken, for a refund or for paying twice.
insert into public.marketplace_assets(id,seller_user_id,type,title,price_usd_cents,status) values
  ('c7a60001-0000-4000-8000-000000000001','c7a10004-0000-4000-8000-000000000004','prompt_pack','Insights presets',100,'active');
insert into public.marketplace_orders(asset_id,buyer_user_id,razorpay_order_id,amount_subunits,currency,status,created_at) values
  ('c7a60001-0000-4000-8000-000000000001','c7a10001-0000-4000-8000-000000000001','insights-presets-1',8300,'INR','failed','2026-02-02T12:00:00+05:30');
insert into public.post_resource_bundle_orders(buyer_user_id,razorpay_order_id,amount_subunits,currency,status,created_at) values
  ('c7a10001-0000-4000-8000-000000000001','insights-recipe-1',8300,'INR','failed','2026-02-02T12:00:00+05:30');
select is(
  (select array_agg(username order by username) from public.admin_list_users('insights-','registered',p_money => 'unpaid_checkout')),
  array['insights-ben'], 'someone whose money was taken for an unlock did pay'
);
insert into public.marketplace_orders(asset_id,buyer_user_id,razorpay_order_id,amount_subunits,currency,status,created_at) values
  ('c7a60001-0000-4000-8000-000000000001','c7a10007-0000-4000-8000-000000000007','insights-presets-2',8300,'INR','created','2026-02-03T12:00:00+05:30'),
  ('c7a60001-0000-4000-8000-000000000001','c7a10001-0000-4000-8000-000000000001','insights-presets-3',8300,'INR','created','2026-02-03T12:00:00+05:30');
select is(
  (select array_agg(username order by username) from public.admin_list_users('insights-','registered',p_money => 'unpaid_checkout')),
  array['insights-ben','magicbooklet'], 'and one who opened a checkout for one and left it did not, unless they once paid and were refunded'
);
select is(
  (select array_agg(username order by username) from public.admin_list_users('insights-','registered',p_money => 'never_paid')),
  array['insights-ben','magicbooklet'], 'nor has someone given their money back never paid'
);
select is(
  (select array_agg(username order by username) from public.admin_list_users('insights-','registered',p_money => 'paid')),
  array['insights-olga','insights-tester'], 'paid still means money that stayed'
);
select is(
  (select array_agg(username order by username) from public.admin_list_users('insights-','registered',p_state => 'own')),
  array['insights-tester','magicbooklet'], 'the accounts marked as ours, and the official one without a mark'
);
select is(
  (select array_agg(username order by username) from public.admin_list_users('insights-','registered',p_state => 'others')),
  array['insights-ben','insights-maya','insights-olga'], 'and everyone else'
);
select is(
  (select count(*) from public.admin_list_users('c7a10006-0000-4000-8000-000000000006','all',p_state => 'others')),
  0::bigint, 'a guest of ours is not someone else'
);
select throws_ok($$select * from public.admin_list_users(p_money => 'rich')$$, '22023', null, 'a money filter it does not know is still refused');

-- Errors from the app.
insert into public.mobile_client_errors(user_id,platform,app_version,route,fatal,message,stack,component_stack,created_at) values
  ('c7a10001-0000-4000-8000-000000000001','ios','0.2.0','/home',false,'Request 41 to 0a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f failed','old stack',null,'2026-03-11T12:00:00+05:30'),
  ('c7a10002-0000-4000-8000-000000000002','android','0.2.1','/reel',false,'Request 7 to 9a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f failed',null,'new component stack','2026-03-12T12:00:00+05:30'),
  (null,'android','0.2.1',null,true,'Out of memory',null,null,'2026-03-10T12:00:00+05:30');
create temp view faults as select * from public.admin_app_error_groups('2026-03-10T10:00:00+05:30');
select is((select array_agg(message) from faults), array['Out of memory','Request [n] to [id] failed'], 'a crash first, and one fault is one row whatever its ids and numbers');
select is((select array[reports,people] from faults where message like 'Request%'), array[2,1]::bigint[], 'reported twice, by one person: a guest is its account');
select is((select platforms from faults where message like 'Request%'), array['android','ios'], 'on both platforms');
select is((select array[last_version,last_route,last_message,last_stack] from faults where message like 'Request%'), array['0.2.1','/reel','Request 7 to 9a1b2c3d-0a1b-4a1b-8a1b-0a1b2c3d4e5f failed','new component stack'], 'with the latest report''s details');
select is((select array[crashed::text,people::text] from faults where message='Out of memory'), array['true','0'], 'a crash before anyone signed in names nobody');
select is((select count(*) from public.admin_app_error_groups('2026-03-12T10:00:00+05:30')), 1::bigint, 'only what came in since the moment asked for');

select * from finish();
rollback;
