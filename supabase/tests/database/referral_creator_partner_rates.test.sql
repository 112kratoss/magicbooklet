-- Creator partners (20261216115516): who may reach the log, what an operator's
-- decision accepts, what settlement pays a partner and their friend, what a
-- reversal takes back after the partnership ends, and what the dashboard says.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
SET LOCAL search_path = public, extensions;
SELECT plan(32);

-- ─── Who may reach it ───────────────────────────────────────────────────────

SELECT ok((SELECT relrowsecurity FROM pg_class WHERE oid = 'public.referral_partner_rates'::regclass), 'the partner log has RLS');
SELECT ok(NOT has_table_privilege('anon', 'public.referral_partner_rates', 'SELECT,INSERT,UPDATE,DELETE'), 'anonymous access denied');
SELECT ok(NOT has_table_privilege('authenticated', 'public.referral_partner_rates', 'SELECT,INSERT,UPDATE,DELETE'), 'authenticated access denied');
SELECT ok(has_table_privilege('service_role', 'public.referral_partner_rates', 'SELECT') AND has_table_privilege('service_role', 'public.referral_partner_rates', 'INSERT'), 'the service reads and appends the log');
SELECT ok(NOT has_table_privilege('service_role', 'public.referral_partner_rates', 'UPDATE,DELETE'), 'the service cannot rewrite the log');
SELECT ok(
  NOT has_function_privilege('anon', f, 'EXECUTE') AND NOT has_function_privilege('authenticated', f, 'EXECUTE') AND has_function_privilege('service_role', f, 'EXECUTE'),
  f || ' is the service''s alone'
) FROM unnest(ARRAY[
  'public.set_referral_partner_rate(uuid,integer,text,uuid)',
  'public.referral_partner_inviter_bps(uuid,timestamptz)'
]) AS f;

-- ─── Fixtures ───────────────────────────────────────────────────────────────
-- a1 invites. f1 is a1's new friend. e1 is the operator. b1 is an unrelated
-- account. c9 is a guest session.

INSERT INTO auth.users (id, email, aud, role, raw_app_meta_data, raw_user_meta_data, is_anonymous, created_at)
SELECT
  ('c1000000-0000-4000-8000-0000000000' || suffix)::uuid,
  CASE WHEN suffix = 'c9' THEN NULL ELSE 'partner-' || suffix || '@example.invalid' END,
  'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb,
  suffix = 'c9',
  CASE WHEN suffix = 'f1' THEN now() ELSE now() - interval '10 days' END
FROM unnest(ARRAY['a1', 'f1', 'e1', 'b1', 'c9']) AS suffix;

CREATE TEMP TABLE partner_code AS
SELECT (public.ensure_referral_code('c1000000-0000-4000-8000-0000000000a1') ->> 'code') AS code;

SELECT is(
  public.claim_referral_visit(
    'c1000000-0000-4000-8000-0000000000f1',
    (public.create_referral_visit((SELECT code FROM partner_code), 'web', NULL, NULL, repeat('d', 64), NULL, repeat('1', 64)) ->> 'visit_token')::uuid
  ) ->> 'status',
  'claimed',
  'the friend is a1''s invite'
);

-- ─── The operator's decision ───────────────────────────────────────────────

SELECT is(public.set_referral_partner_rate('c1000000-0000-4000-8000-0000000000a1', 6000, 'more than half', 'c1000000-0000-4000-8000-0000000000e1') ->> 'status', 'invalid', 'a rate above half of a top-up is refused');
SELECT is(public.set_referral_partner_rate('c1000000-0000-4000-8000-0000000000a1', 2000, 'no', 'c1000000-0000-4000-8000-0000000000e1') ->> 'status', 'invalid', 'a decision without a reason is refused');
SELECT is(public.set_referral_partner_rate('c1000000-0000-4000-8000-0000000000a1', 2000, 'creator partner', NULL) ->> 'status', 'invalid', 'a decision without a reviewer is refused');
SELECT is(public.set_referral_partner_rate('c1000000-0000-4000-8000-0000000000c9', 2000, 'creator partner', 'c1000000-0000-4000-8000-0000000000e1') ->> 'status', 'invalid', 'a guest session cannot be a partner');
SELECT is(public.set_referral_partner_rate('c1000000-0000-4000-8000-0000000000ff', 2000, 'creator partner', 'c1000000-0000-4000-8000-0000000000e1') ->> 'status', 'not_found', 'an unknown account is not found');
SELECT is(public.set_referral_partner_rate('c1000000-0000-4000-8000-0000000000a1', NULL, 'never was one', 'c1000000-0000-4000-8000-0000000000e1') ->> 'status', 'unchanged', 'ending a partnership that never began changes nothing');
SELECT is((SELECT count(*)::int FROM public.referral_partner_rates), 0, 'no refusal wrote to the log');

SELECT is(public.set_referral_partner_rate('c1000000-0000-4000-8000-0000000000a1', 2000, 'creator with a large audience', 'c1000000-0000-4000-8000-0000000000e1') ->> 'status', 'updated', 'an operator makes a1 a partner');
SELECT is(public.set_referral_partner_rate('c1000000-0000-4000-8000-0000000000a1', 2000, 'submitted twice', 'c1000000-0000-4000-8000-0000000000e1') ->> 'status', 'unchanged', 'a second submit of the same decision changes nothing');
SELECT is(
  (SELECT reviewer_id::text || ' ' || reason FROM public.referral_partner_rates),
  'c1000000-0000-4000-8000-0000000000e1 creator with a large audience',
  'the log names who decided and why'
);

SELECT is((public.get_referral_dashboard('c1000000-0000-4000-8000-0000000000a1') -> 'offer' ->> 'inviterRewardBps')::int, 2000, 'a partner''s Invite & Earn says 20%');
SELECT is((public.get_referral_dashboard('c1000000-0000-4000-8000-0000000000b1') -> 'offer' ->> 'inviterRewardBps')::int, 500, 'everyone else''s says 5%');

-- ─── Settlement ─────────────────────────────────────────────────────────────
-- The partnership began an hour ago. One top-up was paid two hours ago, before
-- it; one thirty minutes ago, during it. Times are written the way the code
-- writes them (timezone('utc', ...), as the purchase trigger and the log do),
-- so the test holds in a session of any time zone.

UPDATE public.referral_partner_rates SET created_at = timezone('utc'::text, now()) - interval '1 hour';

INSERT INTO public.transactions (id, user_id, razorpay_order_id, amount, credits, status)
VALUES
  ('c1000000-0000-4000-8000-0000000001b0', 'c1000000-0000-4000-8000-0000000000f1', 'partner_order_before', 83000, 1000, 'created'),
  ('c1000000-0000-4000-8000-0000000001d0', 'c1000000-0000-4000-8000-0000000000f1', 'partner_order_during', 41500, 500, 'created');
UPDATE public.transactions SET status = 'success', credit_effect_applied = true
WHERE razorpay_order_id LIKE 'partner_order_%';
UPDATE public.transactions SET credit_purchase_succeeded_at = timezone('utc'::text, now()) - interval '2 hours'
WHERE razorpay_order_id = 'partner_order_before';
UPDATE public.transactions SET credit_purchase_succeeded_at = timezone('utc'::text, now()) - interval '30 minutes'
WHERE razorpay_order_id = 'partner_order_during';

SELECT is(public.settle_referral_purchase_rewards('c1000000-0000-4000-8000-0000000001b0') ->> 'status', 'settled', 'the top-up before the partnership settles');
SELECT is(
  (SELECT original_credits || '/' || rate_bps FROM public.referral_rewards WHERE transaction_id = 'c1000000-0000-4000-8000-0000000001b0' AND kind = 'inviter_purchase'),
  '50/500',
  'a top-up paid before the partnership pays the program''s 5%'
);
SELECT is(
  (SELECT original_credits || '/' || rate_bps FROM public.referral_rewards WHERE transaction_id = 'c1000000-0000-4000-8000-0000000001b0' AND kind = 'invitee_first_purchase'),
  '50/500',
  'the friend''s first-top-up bonus is the program''s'
);

SELECT is(public.settle_referral_purchase_rewards('c1000000-0000-4000-8000-0000000001d0') ->> 'status', 'settled', 'the top-up during the partnership settles');
SELECT is(
  (SELECT original_credits || '/' || rate_bps FROM public.referral_rewards WHERE transaction_id = 'c1000000-0000-4000-8000-0000000001d0' AND kind = 'inviter_purchase'),
  '100/2000',
  'a top-up paid during the partnership pays 20%'
);
SELECT is(
  (SELECT credit_delta FROM public.referral_credit_ledger WHERE transaction_id = 'c1000000-0000-4000-8000-0000000001d0'),
  100,
  'and the ledger credits the partner 20%'
);

-- ─── After the partnership ends ────────────────────────────────────────────

SELECT is(public.set_referral_partner_rate('c1000000-0000-4000-8000-0000000000a1', NULL, 'partnership ended', 'c1000000-0000-4000-8000-0000000000e1') ->> 'status', 'updated', 'an operator ends the partnership');
SELECT is((public.get_referral_dashboard('c1000000-0000-4000-8000-0000000000a1') -> 'offer' ->> 'inviterRewardBps')::int, 500, 'a1''s Invite & Earn says 5% again');
SELECT is((SELECT count(*)::int FROM public.referral_partner_rates WHERE user_id = 'c1000000-0000-4000-8000-0000000000a1'), 2, 'both decisions stay in the log');

-- Half the top-up paid during the partnership is refunded: the reward keeps
-- the rate it was paid at, so half of the 20% comes back, not 5%.
SELECT is(
  public.reconcile_referral_purchase_reward_adjustment('c1000000-0000-4000-8000-0000000001d0', 'reverse', 250, 'partner-refund-1', 'half refunded') ->> 'status',
  'reversed',
  'half of the partner-rate top-up is refunded'
);
SELECT is(
  (SELECT active_credits || '/' || reversed_credits FROM public.referral_rewards WHERE transaction_id = 'c1000000-0000-4000-8000-0000000001d0' AND kind = 'inviter_purchase'),
  '50/50',
  'the reversal takes back half of the 20% reward, at the rate it was paid'
);

-- A partner rate below the program's never pays less than everyone else.
SELECT public.set_referral_partner_rate('c1000000-0000-4000-8000-0000000000b1', 300, 'below the program', 'c1000000-0000-4000-8000-0000000000e1');
SELECT is((public.get_referral_dashboard('c1000000-0000-4000-8000-0000000000b1') -> 'offer' ->> 'inviterRewardBps')::int, 500, 'a partner rate below the program''s reads as the program''s');

SELECT * FROM finish();
ROLLBACK;
