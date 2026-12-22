-- Held charges (20261222092416_ai_usage_held_charges.sql): a start that holds the caller's worst
-- case, or the whole balance where that is smaller, and a settle that charges what was used and
-- gives the rest back.
--
-- The properties are asserted on balances and rows, through the real functions: no balance goes
-- below zero and no credit is held twice; credits parked on something that is refunded pay for the
-- message all the same; a charge never passes the start's maximum; a repeat moves nothing; the
-- promotional share ends where charging the used amount at the start leaves it; and the functions
-- that were there before still refund a held row whole. What takes two sessions is in
-- src/__tests__/ai-usage-held-charges-database.test.ts, what the credit history lists in
-- credit_history.test.sql, and what the cost report counts in backend_cost_aggregates.test.sql.

begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(92);

-- ─── Closed to clients ───────────────────────────────────────────────────────

select ok(not has_function_privilege('anon', 'public.start_held_ai_usage_event(uuid, integer, text, text, text, text, text, text)', 'EXECUTE'),
  'anonymous callers cannot start a held charge');
select ok(not has_function_privilege('authenticated', 'public.start_held_ai_usage_event(uuid, integer, text, text, text, text, text, text)', 'EXECUTE'),
  'a signed-in client cannot start one directly');
select ok(has_function_privilege('service_role', 'public.start_held_ai_usage_event(uuid, integer, text, text, text, text, text, text)', 'EXECUTE'),
  'the API starts one as the service role');
select ok(not has_function_privilege('anon', 'public.settle_held_ai_usage_event(uuid, integer, text, jsonb)', 'EXECUTE'),
  'anonymous callers cannot settle a held charge');
select ok(not has_function_privilege('authenticated', 'public.settle_held_ai_usage_event(uuid, integer, text, jsonb)', 'EXECUTE'),
  'a signed-in client cannot settle one directly');
select ok(has_function_privilege('service_role', 'public.settle_held_ai_usage_event(uuid, integer, text, jsonb)', 'EXECUTE'),
  'the API settles one as the service role');
select is(
  (select string_agg(proname || case when prosecdef then ' as its owner' else ' as its caller' end, ', ' order by proname)
   from pg_proc where pronamespace = 'public'::regnamespace and proname in ('start_held_ai_usage_event', 'settle_held_ai_usage_event')),
  'settle_held_ai_usage_event as its owner, start_held_ai_usage_event as its caller',
  'each runs with the rights of the function it stands beside');

-- ─── Fixtures ────────────────────────────────────────────────────────────────
--
-- e1d00001 has plenty, …02 is short, …03 has nothing, …04 owes. …05 holds charges and …06 is its
-- control, charged fixed amounts. …07 is a guest and …08 the account it links to. …09 has credits
-- out on something else, and …10 is another guest of its account.

insert into auth.users (id, email, aud, role, is_anonymous, created_at) values
  ('e1d00001-0000-4000-8000-000000000001', 'held-plenty@example.invalid', 'authenticated', 'authenticated', false, now()),
  ('e1d00002-0000-4000-8000-000000000002', 'held-short@example.invalid', 'authenticated', 'authenticated', false, now()),
  ('e1d00003-0000-4000-8000-000000000003', 'held-empty@example.invalid', 'authenticated', 'authenticated', false, now()),
  ('e1d00004-0000-4000-8000-000000000004', 'held-owes@example.invalid', 'authenticated', 'authenticated', false, now()),
  ('e1d00005-0000-4000-8000-000000000005', 'held-promotional@example.invalid', 'authenticated', 'authenticated', false, now()),
  ('e1d00006-0000-4000-8000-000000000006', 'held-control@example.invalid', 'authenticated', 'authenticated', false, now()),
  ('e1d00007-0000-4000-8000-000000000007', null, 'authenticated', 'authenticated', true, now()),
  ('e1d00008-0000-4000-8000-000000000008', 'held-account@example.invalid', 'authenticated', 'authenticated', false, now()),
  ('e1d00009-0000-4000-8000-000000000009', 'held-parked@example.invalid', 'authenticated', 'authenticated', false, now()),
  ('e1d00010-0000-4000-8000-000000000010', null, 'authenticated', 'authenticated', true, now());

update public.profiles set credits = 1000, promotional_credits = 0 where id = 'e1d00001-0000-4000-8000-000000000001';
update public.profiles set credits = 40, promotional_credits = 0 where id = 'e1d00002-0000-4000-8000-000000000002';
update public.profiles set credits = 0, promotional_credits = 0 where id = 'e1d00003-0000-4000-8000-000000000003';
update public.profiles set credits = -20, promotional_credits = 0 where id = 'e1d00004-0000-4000-8000-000000000004';

-- Every answer is kept by name, so each call is made once and the assertions read what it returned.
create temporary table calls (label text primary key, result jsonb not null) on commit drop;

create function pg_temp.event(p_label text) returns uuid language sql as $$
  select (result ->> 'event_id')::uuid from calls where label = p_label
$$;
create function pg_temp.hold(p_label text, p_user_id uuid, p_max_cost integer, p_key text default null) returns void language sql as $$
  insert into calls select p_label, public.start_held_ai_usage_event(
    p_user_id, p_max_cost, 'layout_assistant', 'kie', 'model-a', 'text', 'lower the camera', p_key)
$$;
create function pg_temp.settle(p_label text, p_hold text, p_actual_cost integer, p_payload jsonb default '{"reply":"done"}') returns void language sql as $$
  insert into calls select p_label, public.settle_held_ai_usage_event(pg_temp.event(p_hold), p_actual_cost, 'done', p_payload)
$$;
-- The values of an answer's named fields, in the order named.
create function pg_temp.answer(p_label text, variadic p_fields text[]) returns text language sql as $$
  select string_agg(coalesce(result ->> field, '-'), ' ' order by position)
  from calls, unnest(p_fields) with ordinality as named(field, position)
  where label = p_label
$$;
create function pg_temp.balance(p_user_id uuid) returns text language sql as $$
  select credits || ' / ' || promotional_credits from public.profiles where id = p_user_id
$$;
create function pg_temp.usage_row(p_label text) returns text language sql as $$
  select concat_ws(' ', status, 'cost', cost, 'held', coalesce(held_credits::text, '-'), 'of', coalesce(max_credits::text, '-'), 'returned', coalesce(returned_credits::text, '-'))
  from public.ai_usage_events where id = pg_temp.event(p_label)
$$;
create function pg_temp.fund(p_user_id uuid, p_credits integer, p_promotional integer default 0) returns void language sql as $$
  update public.profiles set credits = p_credits, promotional_credits = p_promotional where id = p_user_id
$$;
-- A render of the account's, which takes its cost as it starts, and the provider's refusal of it.
create function pg_temp.render(p_label text, p_user_id uuid, p_cost integer) returns void language sql as $$
  insert into calls select p_label, public.start_generation(p_user_id, p_cost, 'model-v', 'p', 'video', 5, null, null, '{}'::jsonb, null)
$$;
create function pg_temp.render_refused(p_label text) returns text language sql as $$
  select public.settle_generation_start_failed((result ->> 'generation_id')::uuid, 'refused') ->> 'refunded' from calls where label = p_label
$$;

-- ─── The start holds the worst case, or the balance ──────────────────────────

select is(
  array[
    public.start_held_ai_usage_event('e1d00001-0000-4000-8000-000000000001', null, 'layout_assistant', 'kie', 'model-a', 'text', 'p', null) ->> 'status',
    public.start_held_ai_usage_event('e1d00001-0000-4000-8000-000000000001', 0, 'layout_assistant', 'kie', 'model-a', 'text', 'p', null) ->> 'status',
    public.start_held_ai_usage_event('e1d00001-0000-4000-8000-000000000001', -5, 'layout_assistant', 'kie', 'model-a', 'text', 'p', null) ->> 'status'
  ],
  array['invalid_cost', 'invalid_cost', 'invalid_cost'],
  'a worst case that is missing, zero or negative is refused'
);
select is(
  array[
    public.start_held_ai_usage_event('e1d000ff-0000-4000-8000-0000000000ff', 5, 'layout_assistant', 'kie', 'model-a', 'text', 'p', null) ->> 'status',
    public.start_held_ai_usage_event('e1d00001-0000-4000-8000-000000000001', 5, '  ', 'kie', 'model-a', 'text', 'p', null) ->> 'status',
    public.start_held_ai_usage_event('e1d00001-0000-4000-8000-000000000001', 5, 'layout_assistant', 'kie', 'model-a', 'text', 'p', 'not-a-sha256') ->> 'status'
  ],
  array['profile_not_found', 'invalid_request', 'invalid_idempotency_key'],
  'the start it hands on to refuses what it always did'
);
select is(pg_temp.balance('e1d00001-0000-4000-8000-000000000001'), '1000 / 0', 'no refused start moved the balance');

select pg_temp.hold('plenty', 'e1d00001-0000-4000-8000-000000000001', 250, repeat('a', 64));
select is(pg_temp.answer('plenty', 'status', 'cost', 'remaining_credits'), 'started 250 750',
  'a balance that covers the worst case has the worst case held');
select is(pg_temp.usage_row('plenty'), 'pending cost 250 held 250 of 250 returned -',
  'the row says what it holds, and that nothing has come back');
select is(pg_temp.balance('e1d00001-0000-4000-8000-000000000001'), '750 / 0', 'the hold is out of the balance');

select pg_temp.hold('short', 'e1d00002-0000-4000-8000-000000000002', 500, repeat('b', 64));
select is(pg_temp.answer('short', 'status', 'cost', 'remaining_credits'), 'started 40 0',
  'a balance below the worst case is held whole');
select is(pg_temp.usage_row('short'), 'pending cost 40 held 40 of 500 returned -', 'and the row says of how much');
select pg_temp.hold('short again', 'e1d00002-0000-4000-8000-000000000002', 500);
select is(pg_temp.answer('short again', 'status', 'remaining_credits', 'required_credits', 'event_id'), 'insufficient_credits 0 1 -',
  'a second message beside it, with nothing left to hold, is told that credits ran out');
select pg_temp.hold('short repeated', 'e1d00002-0000-4000-8000-000000000002', 500, repeat('b', 64));
select is(pg_temp.answer('short repeated', 'status'), 'in_progress',
  'a repeat of the first one, with the whole balance on hold, is told it is running, not that credits ran out');
select is(pg_temp.balance('e1d00002-0000-4000-8000-000000000002'), '0 / 0', 'neither took the balance below zero');

select pg_temp.hold('empty', 'e1d00003-0000-4000-8000-000000000003', 500);
select pg_temp.hold('owes', 'e1d00004-0000-4000-8000-000000000004', 500);
select is(
  array[pg_temp.answer('empty', 'status', 'remaining_credits', 'required_credits'), pg_temp.answer('owes', 'status', 'remaining_credits', 'required_credits')],
  array['insufficient_credits 0 1', 'insufficient_credits -20 1'],
  'an empty balance and one in debt hold nothing, and are told of 1 credit rather than of the worst case');
select is(pg_temp.balance('e1d00004-0000-4000-8000-000000000004'), '-20 / 0', 'a debt is left as it was');
update public.profiles set credits = 1 where id = 'e1d00003-0000-4000-8000-000000000003';
select pg_temp.hold('last credit', 'e1d00003-0000-4000-8000-000000000003', 500);
select is(pg_temp.answer('last credit', 'status', 'cost', 'remaining_credits'), 'started 1 0', 'a last credit is enough to hold');

select pg_temp.hold('plenty repeated', 'e1d00001-0000-4000-8000-000000000001', 250, repeat('a', 64));
select is(pg_temp.answer('plenty repeated', 'status'), 'in_progress', 'a repeat of the key while the message runs says it is running');
select is(pg_temp.balance('e1d00001-0000-4000-8000-000000000001'), '750 / 0', 'and holds nothing more');

-- ─── The settle charges what was used ────────────────────────────────────────

select pg_temp.settle('no amount', 'plenty', null);
select pg_temp.settle('negative amount', 'plenty', -1);
select is(
  array[pg_temp.answer('no amount', 'status', 'settled'), pg_temp.answer('negative amount', 'status', 'settled')],
  array['invalid_request false', 'invalid_request false'],
  'a settle with no amount, or a negative one, is refused');
select is(pg_temp.usage_row('plenty'), 'pending cost 250 held 250 of 250 returned -', 'and is read neither as nothing nor as the whole hold');

select pg_temp.settle('settled', 'plenty', 3);
select is(
  pg_temp.answer('settled', 'status', 'settled', 'held_credits', 'charged_credits', 'returned_credits', 'remaining_credits'),
  'succeeded true 250 3 247 997',
  'the settle answers what was held, charged and returned, and the balance it leaves');
select is(pg_temp.usage_row('plenty'), 'succeeded cost 3 held 250 of 250 returned 247', 'the row says the same');
select is(pg_temp.balance('e1d00001-0000-4000-8000-000000000001'), '997 / 0', 'the rest of the hold is back in the balance');

select pg_temp.settle('settled again', 'plenty', 3, '{"reply":"another"}');
select pg_temp.settle('settled for more', 'plenty', 200, '{"reply":"another"}');
select is(
  array[
    pg_temp.answer('settled again', 'status', 'settled', 'held_credits', 'charged_credits', 'returned_credits', 'remaining_credits', 'response_payload'),
    pg_temp.answer('settled for more', 'status', 'settled', 'held_credits', 'charged_credits', 'returned_credits', 'remaining_credits', 'response_payload')
  ],
  array[
    'already_succeeded false 250 3 247 997 {"reply": "done"}',
    'already_succeeded false 250 3 247 997 {"reply": "done"}'
  ],
  'a repeat answers what the first one settled, whatever amount it names');
select is(pg_temp.balance('e1d00001-0000-4000-8000-000000000001'), '997 / 0', 'and gives nothing back twice');

select pg_temp.hold('message replayed', 'e1d00001-0000-4000-8000-000000000001', 250, repeat('a', 64));
select is(pg_temp.answer('message replayed', 'status', 'cost', 'remaining_credits', 'response_payload'), 'succeeded_replay 3 997 {"reply": "done"}',
  'a repeat of the key after it settled replays the answer and names the charge, not the hold');

select pg_temp.hold('used all', 'e1d00001-0000-4000-8000-000000000001', 100);
select pg_temp.settle('used all settled', 'used all', 100);
select is(pg_temp.answer('used all settled', 'charged_credits', 'returned_credits', 'remaining_credits'), '100 0 897',
  'a message that used exactly its hold is charged all of it');
select pg_temp.hold('used more', 'e1d00001-0000-4000-8000-000000000001', 100);
select pg_temp.settle('used more settled', 'used more', 4000);
select is(pg_temp.answer('used more settled', 'status', 'charged_credits', 'returned_credits', 'remaining_credits'), 'succeeded 100 0 797',
  'one whose figure is above the maximum is charged the maximum, though the balance has more');
select pg_temp.hold('used nothing', 'e1d00001-0000-4000-8000-000000000001', 100);
select pg_temp.settle('used nothing settled', 'used nothing', 0);
select is(pg_temp.answer('used nothing settled', 'status', 'charged_credits', 'returned_credits', 'remaining_credits'), 'succeeded 0 100 797',
  'one that used nothing is charged nothing and still succeeded');

select is(
  array[
    public.settle_held_ai_usage_event('e1d0ffff-0000-4000-8000-00000000ffff', 1, null, null) ->> 'status',
    public.settle_held_ai_usage_event(null, 1, null, null) ->> 'status'
  ],
  array['not_found', 'invalid_request'],
  'a charge that does not exist cannot be settled');

-- ─── Credits parked on something else still pay ──────────────────────────────

select pg_temp.fund('e1d00009-0000-4000-8000-000000000009', 400, 40);
select pg_temp.render('render', 'e1d00009-0000-4000-8000-000000000009', 399);
select pg_temp.hold('beside a render', 'e1d00009-0000-4000-8000-000000000009', 400);
select is(pg_temp.answer('beside a render', 'status', 'remaining_credits', 'credit_shortfall', 'event_id'), 'pending_elsewhere 1 399 -',
  'no short hold beside a render, whose credits may come back, but how many more would let it through');
select is(pg_temp.balance('e1d00009-0000-4000-8000-000000000009'), '1 / 0', 'and the refusal takes nothing');
select is(pg_temp.render_refused('render'), 'true', 'fixture: the provider refuses the render, and its 399 are back');
select pg_temp.hold('after the render', 'e1d00009-0000-4000-8000-000000000009', 400);
select pg_temp.settle('after the render settled', 'after the render', 300);
select is(pg_temp.answer('after the render settled', 'held_credits', 'charged_credits', 'remaining_credits'), '400 300 100',
  'the parked case: the message waits for the render, and then pays all it used');

select pg_temp.fund('e1d00009-0000-4000-8000-000000000009', 401);
select pg_temp.hold('tab a', 'e1d00009-0000-4000-8000-000000000009', 400);
select pg_temp.hold('tab b too soon', 'e1d00009-0000-4000-8000-000000000009', 400);
select pg_temp.settle('tab a settled', 'tab a', 3);
select pg_temp.hold('tab b', 'e1d00009-0000-4000-8000-000000000009', 400, repeat('c', 64));
select pg_temp.settle('tab b settled', 'tab b', 300);
select is(
  array[pg_temp.answer('tab b too soon', 'status', 'credit_shortfall'), pg_temp.answer('tab a settled', 'charged_credits'), pg_temp.answer('tab b settled', 'charged_credits', 'remaining_credits')],
  array['pending_elsewhere 399', '3', '300 98'],
  'the two-tab case: the second message waits for the first, and both pay all they used');

-- What is pending is told by the render's status, cost and age, and by whose it is.
create function pg_temp.beside(p_render text, p_status text, p_cost integer, p_refunded boolean default false, p_age interval default '0') returns text language plpgsql as $$
declare v_answer text;
begin
  update public.generations set status = p_status, cost = p_cost, refunded = p_refunded, promotional_credits_used = 0, created_at = now() - p_age
  where id = (select (result ->> 'generation_id')::uuid from calls where label = p_render);
  v_answer := public.start_held_ai_usage_event('e1d00009-0000-4000-8000-000000000009', 400, 'layout_assistant', 'kie', 'model-a', 'text', 'p', null) ->> 'status';
  delete from public.ai_usage_events where user_id = 'e1d00009-0000-4000-8000-000000000009' and status = 'pending';
  perform pg_temp.fund('e1d00009-0000-4000-8000-000000000009', 30);
  return v_answer;
end;
$$;
select pg_temp.fund('e1d00009-0000-4000-8000-000000000009', 60);
select pg_temp.render('second render', 'e1d00009-0000-4000-8000-000000000009', 30);
select is(
  array[pg_temp.beside('second render', 'pending', 30), pg_temp.beside('second render', 'waiting', 30), pg_temp.beside('second render', 'processing', 30)],
  array['pending_elsewhere', 'pending_elsewhere', 'pending_elsewhere'],
  'a render is pending until it has succeeded or failed');
select is(
  array[pg_temp.beside('second render', 'succeeded', 30), pg_temp.beside('second render', 'failed', 30), pg_temp.beside('second render', 'processing', 0), pg_temp.beside('second render', 'processing', 30, true)],
  array['started', 'started', 'started', 'started'],
  'one that is over, that cost nothing or that is refunded already has nothing to give back');
select is(
  array[pg_temp.beside('second render', 'processing', 30, false, '59 minutes 59 seconds'), pg_temp.beside('second render', 'processing', 30, false, '60 minutes')],
  array['pending_elsewhere', 'started'],
  'one that began an hour ago or more is hung, and keeps nobody waiting');

insert into calls select 'free charge', public.start_ai_usage_event(
  'e1d00009-0000-4000-8000-000000000009', 0, 'prompt_enhancement', 'kie', 'model-a', 'text', 'p', null);
select pg_temp.hold('beside a free charge', 'e1d00009-0000-4000-8000-000000000009', 400);
select is(pg_temp.answer('beside a free charge', 'status', 'cost'), 'started 30', 'nor has a charge of nothing');
insert into calls select 'beside a free charge refunded', public.settle_ai_usage_event(pg_temp.event('beside a free charge'), 'refunded', null, null, 'x');
insert into calls select 'charge of 4', public.start_ai_usage_event(
  'e1d00009-0000-4000-8000-000000000009', 4, 'prompt_enhancement', 'kie', 'model-a', 'text', 'p', null);
select pg_temp.hold('beside a charge of 4', 'e1d00009-0000-4000-8000-000000000009', 400);
select is(pg_temp.answer('beside a charge of 4', 'status', 'remaining_credits', 'credit_shortfall'), 'pending_elsewhere 26 374', 'a fixed charge that is running has');
update public.ai_usage_events set created_at = now() - interval '59 minutes 59 seconds' where id = pg_temp.event('charge of 4');
select pg_temp.hold('beside a charge nearly an hour old', 'e1d00009-0000-4000-8000-000000000009', 400);
update public.ai_usage_events set created_at = now() - interval '60 minutes' where id = pg_temp.event('charge of 4');
select pg_temp.hold('beside a charge an hour old', 'e1d00009-0000-4000-8000-000000000009', 400);
select is(
  array[pg_temp.answer('beside a charge nearly an hour old', 'status'), pg_temp.answer('beside a charge an hour old', 'status', 'cost')],
  array['pending_elsewhere', 'started 26'], 'for as long as a render does');
insert into calls select 'beside a charge an hour old refunded', public.settle_ai_usage_event(pg_temp.event('beside a charge an hour old'), 'refunded', null, null, 'x');
insert into calls select 'charge of 4 refunded', public.settle_ai_usage_event(pg_temp.event('charge of 4'), 'refunded', null, null, 'x');

select pg_temp.hold('replayed beside a render', 'e1d00009-0000-4000-8000-000000000009', 400, repeat('c', 64));
select is(pg_temp.beside('second render', 'processing', 30), 'pending_elsewhere', 'fixture: a new message is refused again');
select pg_temp.hold('replayed beside a render again', 'e1d00009-0000-4000-8000-000000000009', 400, repeat('c', 64));
select is(
  array[pg_temp.answer('replayed beside a render', 'status', 'cost'), pg_temp.answer('replayed beside a render again', 'status', 'cost')],
  array['succeeded_replay 300', 'succeeded_replay 300'],
  'a repeat of an answered message is answered, whatever else is running');

select pg_temp.fund('e1d00009-0000-4000-8000-000000000009', 400);
select pg_temp.hold('covered beside a render', 'e1d00009-0000-4000-8000-000000000009', 400);
select is(pg_temp.answer('covered beside a render', 'status', 'cost'), 'started 400', 'a balance that covers the worst case is held beside anything');
select is(
  array[
    public.settle_ai_usage_event(pg_temp.event('covered beside a render'), 'refunded', null, null, 'x') ->> 'status',
    pg_temp.beside('second render', 'failed', 30)
  ],
  array['refunded', 'started'], 'fixture: nothing of the account''s own is pending any more');

select pg_temp.fund('e1d00010-0000-4000-8000-000000000010', 70);
select pg_temp.render('guest render', 'e1d00010-0000-4000-8000-000000000010', 50);
insert into calls select 'guest charge', public.start_ai_usage_event(
  'e1d00010-0000-4000-8000-000000000010', 5, 'prompt_enhancement', 'kie', 'model-a', 'text', 'p', null);
select pg_temp.hold('beside a stranger', 'e1d00009-0000-4000-8000-000000000009', 400);
insert into calls select 'stranger refunded', public.settle_ai_usage_event(pg_temp.event('beside a stranger'), 'refunded', null, null, 'x');
insert into calls select 'second guest linked', public.merge_guest_account(
  'e1d00010-0000-4000-8000-000000000010', 'e1d00009-0000-4000-8000-000000000009', 'web');
update public.generations set status = 'succeeded' where user_id = 'e1d00010-0000-4000-8000-000000000010';
select pg_temp.hold('beside a guest''s charge', 'e1d00009-0000-4000-8000-000000000009', 400);
update public.generations set status = 'processing' where user_id = 'e1d00010-0000-4000-8000-000000000010';
insert into calls select 'guest charge settled', public.settle_ai_usage_event(pg_temp.event('guest charge'), 'succeeded', 'done', null, null);
select pg_temp.hold('beside a guest''s render', 'e1d00009-0000-4000-8000-000000000009', 400);
select is(
  array[pg_temp.answer('beside a stranger', 'status'), pg_temp.answer('beside a guest''s charge', 'status', 'remaining_credits'), pg_temp.answer('beside a guest''s render', 'status', 'remaining_credits')],
  array['started', 'pending_elsewhere 45', 'pending_elsewhere 45'],
  'what another person has running does not count, and what a guest started before linking does');

-- One render of 5 stuck at the provider since this morning, 300 credits and a maximum of 400.
update public.generations set status = 'succeeded' where user_id = 'e1d00010-0000-4000-8000-000000000010';
select pg_temp.fund('e1d00009-0000-4000-8000-000000000009', 305);
select pg_temp.render('stuck render', 'e1d00009-0000-4000-8000-000000000009', 5);
update public.generations set status = 'processing', created_at = now() - interval '8 hours'
where id = (select (result ->> 'generation_id')::uuid from calls where label = 'stuck render');
select pg_temp.hold('beside a stuck render', 'e1d00009-0000-4000-8000-000000000009', 400);
select pg_temp.settle('beside a stuck render settled', 'beside a stuck render', 350);
select is(
  array[pg_temp.answer('beside a stuck render', 'status', 'cost'), pg_temp.answer('beside a stuck render settled', 'charged_credits', 'remaining_credits')],
  array['started 300', '300 0'],
  'a render stuck for hours locks nobody out: the message goes through, and pays all there is');
select is(pg_temp.render_refused('stuck render'), 'true', 'fixture: the render is given up on');

-- An empty balance beside a render of a minute ago.
select pg_temp.fund('e1d00009-0000-4000-8000-000000000009', 5);
select pg_temp.render('render of all there is', 'e1d00009-0000-4000-8000-000000000009', 5);
select pg_temp.hold('empty beside a render', 'e1d00009-0000-4000-8000-000000000009', 400);
select pg_temp.fund('e1d00009-0000-4000-8000-000000000009', -20);
select pg_temp.hold('in debt beside a render', 'e1d00009-0000-4000-8000-000000000009', 400);
select is(
  array[pg_temp.answer('empty beside a render', 'status', 'remaining_credits', 'required_credits'), pg_temp.answer('in debt beside a render', 'status', 'remaining_credits', 'required_credits')],
  array['insufficient_credits 0 1', 'insufficient_credits -20 1'],
  'an empty balance, or one in debt, is short of credits whatever else is running');
select is(pg_temp.render_refused('render of all there is'), 'true', 'fixture: nothing is pending again');

-- ─── A short hold is made up from what the balance has by then ───────────────

-- …05 holds with p_credits, credits arrive, and it settles; the answer's figures, the balance and the
-- promotional credits the row keeps.
create function pg_temp.short_hold(p_credits integer, p_max_cost integer, p_arrive integer, p_arrive_promotional integer, p_actual_cost integer)
returns text language plpgsql as $$
declare
  v_event uuid;
  v_settled jsonb;
begin
  perform pg_temp.fund('e1d00005-0000-4000-8000-000000000005', p_credits);
  v_event := (public.start_held_ai_usage_event('e1d00005-0000-4000-8000-000000000005', p_max_cost, 'layout_assistant', 'kie', 'model-a', 'text', 'p', null) ->> 'event_id')::uuid;
  update public.profiles set credits = credits + p_arrive, promotional_credits = promotional_credits + p_arrive_promotional
  where id = 'e1d00005-0000-4000-8000-000000000005';
  v_settled := public.settle_held_ai_usage_event(v_event, p_actual_cost, 'done', null);
  return concat_ws(' ', 'held', v_settled ->> 'held_credits', 'charged', v_settled ->> 'charged_credits', 'returned', v_settled ->> 'returned_credits',
    'left', pg_temp.balance('e1d00005-0000-4000-8000-000000000005'),
    'promotional', (select promotional_credits_used from public.ai_usage_events where id = v_event));
end;
$$;

select is(pg_temp.short_hold(1, 400, 399, 40, 300), 'held 1 charged 300 returned 0 left 100 / 0 promotional 40',
  'credits that are back when it settles pay for it in full, the promotional ones first');
select is(pg_temp.short_hold(1, 400, 50, 0, 300), 'held 1 charged 51 returned 0 left 0 / 0 promotional 0', 'down to nothing, never below');
select is(pg_temp.short_hold(1, 400, -20, 0, 300), 'held 1 charged 1 returned 0 left -20 / 0 promotional 0', 'and a balance in debt pays no more than the hold did');
select is(pg_temp.short_hold(1, 400, 5000, 0, 4000), 'held 1 charged 400 returned 0 left 4601 / 0 promotional 0', 'never more than the maximum its start was told');
select is(pg_temp.short_hold(90, 400, 500, 25, 60), 'held 90 charged 60 returned 30 left 530 / 25 promotional 0', 'a hold that covers what was used leaves the balance alone');
select is(pg_temp.short_hold(90, 400, 500, -30, 100), 'held 90 charged 100 returned 0 left 490 / -30 promotional 0', 'a promotional debt is not spent from');

-- ─── Fixed and held charges keep to their own settle ─────────────────────────

insert into calls select 'fixed', public.start_ai_usage_event(
  'e1d00001-0000-4000-8000-000000000001', 20, 'prompt_enhancement', 'kie', 'model-a', 'text', 'p', null);
select is(pg_temp.usage_row('fixed'), 'pending cost 20 held - of - returned -', 'a fixed charge holds nothing');
select pg_temp.settle('fixed settled as held', 'fixed', 1);
select is(pg_temp.answer('fixed settled as held', 'status', 'settled', 'current_status'), 'not_held false pending',
  'the held settle does not take a fixed charge');
select is(pg_temp.usage_row('fixed'), 'pending cost 20 held - of - returned -', 'and leaves it as it was');
insert into calls select 'fixed settled', public.settle_ai_usage_event(pg_temp.event('fixed'), 'succeeded', 'done', '{}'::jsonb, null);
select is(pg_temp.answer('fixed settled', 'status', 'remaining_credits'), 'succeeded 777', 'its own settle keeps the whole of it, as before');

select pg_temp.hold('failed', 'e1d00001-0000-4000-8000-000000000001', 120);
select throws_ok(
  $$select public.settle_ai_usage_event(pg_temp.event('failed'), 'succeeded', 'done', '{}'::jsonb, null)$$,
  '23514', null,
  'the fixed settle cannot mark a held charge succeeded, which would keep the whole hold');
select is(pg_temp.usage_row('failed'), 'pending cost 120 held 120 of 120 returned -', 'and the hold is still there to settle or refund');

-- ─── A whole refund is what it was ───────────────────────────────────────────

insert into calls select 'failed refunded', public.settle_ai_usage_event(pg_temp.event('failed'), 'refunded', null, null, 'the provider failed');
select is(pg_temp.answer('failed refunded', 'status', 'remaining_credits'), 'refunded 777',
  'a message that failed, or that the sweep finds pending, gives the whole hold back');
select is(pg_temp.usage_row('failed'), 'refunded cost 120 held 120 of 120 returned -', 'the row is a refund, not a settled charge');
select pg_temp.settle('settled too late', 'failed', 3);
select is(pg_temp.answer('settled too late', 'status', 'settled', 'current_status', 'refunded'), 'transition_conflict false refunded true',
  'a settle after the refund charges nothing');
insert into calls select 'refunded too late', public.settle_ai_usage_event(pg_temp.event('plenty'), 'refunded', null, null, 'late');
select is(pg_temp.answer('refunded too late', 'status', 'settled', 'current_status'), 'transition_conflict false succeeded',
  'a refund after the settle gives nothing back');
select is(pg_temp.balance('e1d00001-0000-4000-8000-000000000001'), '777 / 0', 'neither moved the balance');

-- ─── Promotional credits end where a charge of the used amount leaves them ───
--
-- …05 holds p_max_cost and settles for p_actual_cost; …06 is charged what …05 was, at its start, by
-- the functions that were there before. Both begin with the same balance.

create function pg_temp.held_and_fixed(p_credits integer, p_promotional integer, p_max_cost integer, p_actual_cost integer)
returns text[] language plpgsql as $$
declare
  v_held jsonb;
  v_fixed jsonb;
begin
  update public.profiles set credits = p_credits, promotional_credits = p_promotional
  where id in ('e1d00005-0000-4000-8000-000000000005', 'e1d00006-0000-4000-8000-000000000006');
  v_held := public.start_held_ai_usage_event('e1d00005-0000-4000-8000-000000000005', p_max_cost, 'layout_assistant', 'kie', 'model-a', 'text', 'p', null);
  v_held := public.settle_held_ai_usage_event((v_held ->> 'event_id')::uuid, p_actual_cost, 'done', null);
  v_fixed := public.start_ai_usage_event('e1d00006-0000-4000-8000-000000000006', (v_held ->> 'charged_credits')::integer, 'layout_assistant', 'kie', 'model-a', 'text', 'p', null);
  perform public.settle_ai_usage_event((v_fixed ->> 'event_id')::uuid, 'succeeded', 'done', null, null);
  return array[pg_temp.balance('e1d00005-0000-4000-8000-000000000005'), pg_temp.balance('e1d00006-0000-4000-8000-000000000006')];
end;
$$;

select is(pg_temp.held_and_fixed(100, 60, 100, 3), array['97 / 57', '97 / 57'],
  'credits given back are promotional again, not purchased');
select is(
  (select promotional_credits_used from public.ai_usage_events
   where user_id = 'e1d00005-0000-4000-8000-000000000005' and cost = 3),
  3, 'the row keeps the promotional credits its charge spent');
select is(pg_temp.held_and_fixed(100, 60, 100, 60), array['40 / 0', '40 / 0'], 'a charge of exactly the promotional share spends all of it');
select is(pg_temp.held_and_fixed(100, 60, 100, 75), array['25 / 0', '25 / 0'], 'a charge beyond it spends purchased credits for the rest');
select is(pg_temp.held_and_fixed(100, 60, 500, 900), array['0 / 0', '0 / 0'], 'a charge of the whole hold gives neither back');
select is(pg_temp.held_and_fixed(100, 60, 30, 10), array['90 / 50', '90 / 50'], 'a hold within the promotional share returns only promotional credits');
select is(pg_temp.held_and_fixed(50, 80, 500, 10), array['40 / 70', '40 / 70'], 'a promotional share above the balance, as a clawback leaves it, keeps its excess');
select is(pg_temp.held_and_fixed(100, -20, 100, 10), array['90 / -20', '90 / -20'], 'a promotional debt is neither spent nor repaid');

update public.profiles set credits = 100, promotional_credits = 60 where id = 'e1d00005-0000-4000-8000-000000000005';
select pg_temp.hold('promotional', 'e1d00005-0000-4000-8000-000000000005', 100);
select is(pg_temp.balance('e1d00005-0000-4000-8000-000000000005'), '0 / 0', 'a hold takes the promotional share with it');
insert into calls select 'promotional refunded', public.settle_ai_usage_event(pg_temp.event('promotional'), 'refunded', null, null, 'the provider failed');
select is(pg_temp.balance('e1d00005-0000-4000-8000-000000000005'), '100 / 60', 'and a whole refund brings it back');

-- ─── A guest who signs up while a message runs ───────────────────────────────

update public.profiles set credits = 200, promotional_credits = 30 where id = 'e1d00007-0000-4000-8000-000000000007';
update public.profiles set credits = 50, promotional_credits = 20 where id = 'e1d00008-0000-4000-8000-000000000008';
select pg_temp.hold('guest', 'e1d00007-0000-4000-8000-000000000007', 120);
insert into calls select 'guest linked', public.merge_guest_account(
  'e1d00007-0000-4000-8000-000000000007', 'e1d00008-0000-4000-8000-000000000008', 'mobile');
select is(pg_temp.balance('e1d00008-0000-4000-8000-000000000008'), '130 / 20', 'fixture: the guest''s 80 left credits moved to the account');
select pg_temp.settle('guest settled', 'guest', 10);
select is(pg_temp.answer('guest settled', 'status', 'charged_credits', 'returned_credits', 'remaining_credits'), 'succeeded 10 110 240',
  'the settle answers the account''s balance, not the linked guest''s empty one');
select is(
  array[pg_temp.balance('e1d00008-0000-4000-8000-000000000008'), pg_temp.balance('e1d00007-0000-4000-8000-000000000007')],
  array['240 / 40', '0 / 0'],
  'the rest of the hold, promotional share included, reaches the account');

-- ─── The API's own rights are enough ─────────────────────────────────────────

set local role service_role;
select is(
  public.settle_held_ai_usage_event(
    (public.start_held_ai_usage_event('e1d00001-0000-4000-8000-000000000001', 5, 'layout_assistant', 'kie', 'model-a', 'text', 'p', null) ->> 'event_id')::uuid,
    2, 'done', null
  ) ->> 'returned_credits',
  '3', 'the service role holds and settles with the grants it has');
reset role;

-- ─── The row cannot say otherwise ────────────────────────────────────────────

create function pg_temp.row_of(p_status text, p_cost integer, p_max integer, p_held integer, p_returned integer) returns text language plpgsql as $$
begin
  insert into public.ai_usage_events (user_id, feature, provider, model, status, cost, max_credits, held_credits, returned_credits)
  values ('e1d00003-0000-4000-8000-000000000003', 'f', 'kie', 'm', p_status, p_cost, p_max, p_held, p_returned);
  return 'stored';
exception when check_violation then return 'refused';
end;
$$;

select is(
  array[pg_temp.row_of('pending', 5, 9, 5, null), pg_temp.row_of('succeeded', 3, 9, 5, 2), pg_temp.row_of('succeeded', 9, 9, 5, 0), pg_temp.row_of('refunded', 5, 9, 5, null), pg_temp.row_of('pending', 5, null, null, null)],
  array['stored', 'stored', 'stored', 'stored', 'stored'],
  'a running hold, one settled below or above it, one refunded and a fixed charge are rows');
select is(
  array[pg_temp.row_of('pending', 0, 9, 0, null), pg_temp.row_of('pending', 10, 9, 10, null), pg_temp.row_of('pending', 5, null, 5, null)],
  array['refused', 'refused', 'refused'], 'a hold is at least 1 and at most its maximum, which it names');
select is(
  array[pg_temp.row_of('pending', 4, 9, 5, null), pg_temp.row_of('pending', 5, 9, 5, 0), pg_temp.row_of('refunded', 5, 9, 5, 5)],
  array['refused', 'refused', 'refused'], 'until it settles it costs what it holds and has returned nothing');
select is(
  array[pg_temp.row_of('succeeded', 3, 9, 5, 3), pg_temp.row_of('succeeded', 9, 9, 5, -4), pg_temp.row_of('succeeded', 10, 9, 5, 0), pg_temp.row_of('succeeded', 5, 9, 5, null)],
  array['refused', 'refused', 'refused', 'refused'], 'a settled one says what it returned, and passed neither its figures nor its maximum');
select is(
  array[pg_temp.row_of('succeeded', 5, null, null, 3), pg_temp.row_of('pending', 5, 9, null, null)],
  array['refused', 'refused'], 'a fixed one has no maximum and returns nothing');
select ok((select convalidated from pg_constraint where conname = 'ai_usage_events_held_credits_check'),
  'the check was made of the rows that were there before it too');

select * from finish();
rollback;
