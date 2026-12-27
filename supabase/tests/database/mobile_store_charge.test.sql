begin;
create extension if not exists pgtap with schema extensions;
set local search_path=public,extensions;
select no_plan();

insert into auth.users(id,email,aud,role,created_at) values
('e85e0003-0000-4000-8000-000000000001','store-charge@example.invalid','authenticated','authenticated',now()),
('e85e0003-0000-4000-8000-000000000002','store-charge-other@example.invalid','authenticated','authenticated',now());

create function pg_temp.charge(p_order text) returns text language sql as $$
  select concat_ws(' ', coalesce(store_reported_price::text,'-'), coalesce(store_reported_currency,'-'), coalesce(store_country_code,'-'))
  from public.mobile_store_transactions where external_order_id=p_order
$$;

-- The app's sync settles first, with no price; the webhook then finds it processed.
select is(public.complete_mobile_purchase('e85e0003-0000-4000-8000-000000000001',null,'magicbooklet.credits.creator','app_store','charge_1','mobile_app_store_charge_1','mobile_app_store_charge_1')->>'status','completed','the app settles the purchase first');
select is(public.complete_mobile_purchase('e85e0003-0000-4000-8000-000000000001',null,'magicbooklet.credits.creator','app_store','charge_1','mobile_app_store_charge_1','mobile_app_store_charge_1',19.99,'USD')->>'status','already_processed','the webhook finds it settled');
select is(pg_temp.charge('mobile_app_store_charge_1'),'- - -','settling alone drops the price the webhook carried');

select is(public.record_mobile_store_charge('mobile_app_store_charge_1','e85e0003-0000-4000-8000-000000000002','magicbooklet.credits.creator',19.99,'USD','US'),false,'another account''s event records nothing');
select is(public.record_mobile_store_charge('mobile_app_store_charge_1','e85e0003-0000-4000-8000-000000000001','magicbooklet.credits.starter',19.99,'USD','US'),false,'another product''s event records nothing');
select is(public.record_mobile_store_charge('mobile_app_store_charge_missing','e85e0003-0000-4000-8000-000000000001','magicbooklet.credits.creator',19.99,'USD','US'),false,'a purchase not on file records nothing');
select is(pg_temp.charge('mobile_app_store_charge_1'),'- - -','none of them touched the purchase');

select is(public.record_mobile_store_charge('mobile_app_store_charge_1','e85e0003-0000-4000-8000-000000000001','magicbooklet.credits.creator',19.99,'USD','US'),true,'the charge is recorded after the fact');
select is(pg_temp.charge('mobile_app_store_charge_1'),'19.9900 USD US','price, currency and country are all kept');
select is(public.record_mobile_store_charge('mobile_app_store_charge_1','e85e0003-0000-4000-8000-000000000001','magicbooklet.credits.creator',1,'INR','IN'),false,'a later event records nothing');
select is(pg_temp.charge('mobile_app_store_charge_1'),'19.9900 USD US','and changes nothing');

-- The webhook settles first: the price is on file and only the country is missing.
select is(public.complete_mobile_purchase('e85e0003-0000-4000-8000-000000000001',null,'magicbooklet.credits.starter','play_store','charge_2','mobile_play_store_charge_2','mobile_play_store_charge_2',415,'INR')->>'status','completed','the webhook settles the purchase first');
select is(public.record_mobile_store_charge('mobile_play_store_charge_2','e85e0003-0000-4000-8000-000000000001','magicbooklet.credits.starter',999,'USD','IN'),true,'the country is added');
select is(pg_temp.charge('mobile_play_store_charge_2'),'415.0000 INR IN','beside the price already there');

-- Malformed halves cost only themselves.
select is(public.complete_mobile_purchase('e85e0003-0000-4000-8000-000000000001',null,'magicbooklet.credits.starter','play_store','charge_3','mobile_play_store_charge_3','mobile_play_store_charge_3')->>'status','completed','a third purchase settles');
select is(public.record_mobile_store_charge('mobile_play_store_charge_3','e85e0003-0000-4000-8000-000000000001','magicbooklet.credits.starter',-4.99,'USD','usa'),false,'a negative price and a bad country record nothing');
select is(public.record_mobile_store_charge('mobile_play_store_charge_3','e85e0003-0000-4000-8000-000000000001','magicbooklet.credits.starter',4.99,null,'CA'),true,'a price without its currency still leaves the country');
select is(pg_temp.charge('mobile_play_store_charge_3'),'- - CA','and is not kept itself');
select is(public.record_mobile_store_charge('mobile_play_store_charge_3','e85e0003-0000-4000-8000-000000000001','magicbooklet.credits.starter',6.99,'CAD'),true,'the price can follow later');
select is(pg_temp.charge('mobile_play_store_charge_3'),'6.9900 CAD CA','beside the country already there');

-- A test purchase, and one a promo code paid for, are no orders for money.
create function pg_temp.money() returns bigint language sql as $$
  select count(*) from public.admin_money_orders() where user_id='e85e0003-0000-4000-8000-000000000001' and on_app and outcome='paid'
$$;
select is(pg_temp.money(),3::bigint,'the three above are, with a store price or without one');
select is(public.complete_mobile_purchase('e85e0003-0000-4000-8000-000000000001',null,'magicbooklet.credits.starter','app_store','charge_4','mobile_app_store_charge_4','mobile_app_store_charge_4')->>'status','completed','a test purchase settles like any other');
select is(pg_temp.money(),4::bigint,'and passes for a sale until it is marked');
select is(public.record_mobile_store_charge('mobile_app_store_charge_4','e85e0003-0000-4000-8000-000000000001','magicbooklet.credits.starter',p_is_test=>true),true,'it is marked');
select is(pg_temp.money(),3::bigint,'and is no sale');
select is(public.record_mobile_store_charge('mobile_app_store_charge_4','e85e0003-0000-4000-8000-000000000001','magicbooklet.credits.starter',p_is_test=>true),false,'marking it again changes nothing');
select is(public.record_mobile_store_charge('mobile_app_store_charge_4','e85e0003-0000-4000-8000-000000000001','magicbooklet.credits.starter',4.99,'USD','US'),true,'its price can follow');
select ok((select is_test from public.mobile_store_transactions where external_order_id='mobile_app_store_charge_4'),'and it stays a test');
select is(public.complete_mobile_purchase('e85e0003-0000-4000-8000-000000000001',null,'magicbooklet.credits.starter','app_store','charge_5','mobile_app_store_charge_5','mobile_app_store_charge_5',0,'USD')->>'status','completed','a promo code settles');
select is(pg_temp.money(),3::bigint,'and is no sale either');
select is((select count(*) from public.mobile_store_transactions where user_id='e85e0003-0000-4000-8000-000000000001' and is_test),1::bigint,'nothing else was marked');

-- Evidence only: the settlement keeps the catalog's price, and no credits move.
select is((select string_agg(amount_subunits||' '||currency,', ' order by external_order_id) from public.mobile_store_transactions where user_id='e85e0003-0000-4000-8000-000000000001'),
  (select string_agg(i.amount_subunits||' '||i.currency,', ' order by t.external_order_id) from public.mobile_store_transactions t join public.mobile_purchase_intents i on i.id=t.purchase_intent_id where t.user_id='e85e0003-0000-4000-8000-000000000001'),'the settled amounts are unchanged');
select is((select credits from public.profiles where id='e85e0003-0000-4000-8000-000000000001'),
  (select sum(credits)::integer from public.mobile_store_transactions where user_id='e85e0003-0000-4000-8000-000000000001'),'only the settlements granted credits');

select ok(not has_function_privilege('anon','public.record_mobile_store_charge(text,uuid,text,numeric,text,text,boolean)','EXECUTE'),'anonymous cannot record a charge');
select ok(not has_function_privilege('authenticated','public.record_mobile_store_charge(text,uuid,text,numeric,text,text,boolean)','EXECUTE'),'a signed-in client cannot record a charge');
select ok(has_function_privilege('service_role','public.record_mobile_store_charge(text,uuid,text,numeric,text,text,boolean)','EXECUTE'),'the webhook can');

select * from finish();
rollback;
