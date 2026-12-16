-- Creator partners (owner, 2026-12-16: "LETS GO WITH 20", "I approve in admin").
--
-- Invite & Earn pays an inviter the program's rate (5%) of every top-up a
-- friend makes. An operator can now make an account a creator partner from its
-- page in /admin/users, and a partner earns their own rate (20%) instead. The
-- friend's first-top-up bonus is not touched: it stays the program's.
--
-- 1. referral_partner_rates: an append-only log of the operator's decisions.
--    The newest row in force for an account is its rate; a row with no rate
--    ends the partnership. Nothing is ever updated, so the log is also the
--    trail of who decided what, when and why.
-- 2. referral_partner_inviter_bps(user, at): the rate in force at a moment.
-- 3. set_referral_partner_rate: the console's one way to write the log.
-- 4. settle_referral_purchase_rewards pays the partner rate in force when the
--    friend paid (or the program's, whichever is higher), and stores it on the
--    reward row as rate_bps. Every later reversal and restoration reads
--    rate_bps, so ending a partnership never changes a reward already paid.
-- 5. get_referral_dashboard tells a partner their own rate, so both clients'
--    Invite & Earn screens print 20% without a client change.

-- 1. The log ------------------------------------------------------------------

CREATE TABLE public.referral_partner_rates (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- A partnership is the account's configuration, not referral history (which
  -- detaches on account deletion): an account that is gone earns nothing.
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- NULL ends the partnership: the account is back on the program's rate.
  -- Capped at half of a top-up: a credit costs about half its price, so a
  -- higher rate would pay out more than a top-up brings in.
  inviter_reward_bps integer
    CONSTRAINT referral_partner_rates_bps_check CHECK (inviter_reward_bps BETWEEN 1 AND 5000),
  -- The operator who decided. A real auth user, as on the other admin trails.
  reviewer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  -- Written the way record_credit_purchase_success_timestamp writes a top-up's
  -- credit_purchase_succeeded_at, which settlement compares it with, so the two
  -- agree whatever the session's time zone; and at the moment of writing, not
  -- the transaction's start, so decisions are ordered as they were made.
  created_at timestamptz NOT NULL DEFAULT timezone('utc'::text, clock_timestamp())
);

CREATE INDEX referral_partner_rates_user_latest_idx
  ON public.referral_partner_rates (user_id, created_at DESC, id DESC);
CREATE INDEX referral_partner_rates_reviewer_idx
  ON public.referral_partner_rates (reviewer_id);

ALTER TABLE public.referral_partner_rates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.referral_partner_rates FROM PUBLIC, anon, authenticated;
-- Append-only: a new table is born with every privilege for service_role, so
-- it keeps reading and appending and nothing else. (An account's deletion still
-- removes its rows: a foreign key's cascade runs as the table's owner.)
REVOKE ALL ON public.referral_partner_rates FROM service_role;
GRANT SELECT, INSERT ON public.referral_partner_rates TO service_role;

COMMENT ON TABLE public.referral_partner_rates IS
  'Append-only log of creator-partner decisions. The newest row in force for an account is its Invite & Earn inviter rate; a NULL rate ends the partnership.';

-- 2. The rate in force at a moment ----------------------------------------------

CREATE FUNCTION public.referral_partner_inviter_bps(p_user_id uuid, p_at timestamptz)
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  SELECT rates.inviter_reward_bps
  FROM public.referral_partner_rates AS rates
  WHERE rates.user_id = p_user_id
    AND rates.created_at <= p_at
  ORDER BY rates.created_at DESC, rates.id DESC
  LIMIT 1
$$;

REVOKE ALL ON FUNCTION public.referral_partner_inviter_bps(uuid, timestamptz)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.referral_partner_inviter_bps(uuid, timestamptz)
  TO service_role;

-- 3. The operator's decision ------------------------------------------------------

CREATE FUNCTION public.set_referral_partner_rate(
  p_user_id uuid,
  p_inviter_reward_bps integer,
  p_reason text,
  p_reviewer_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
  v_is_anonymous boolean;
  v_current integer;
BEGIN
  IF p_user_id IS NULL OR p_reviewer_id IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid', 'error', 'account and reviewer are required');
  END IF;

  IF p_inviter_reward_bps IS NOT NULL
     AND (p_inviter_reward_bps < 1 OR p_inviter_reward_bps > 5000) THEN
    RETURN jsonb_build_object('status', 'invalid', 'error', 'a partner rate is 1 to 5000 basis points');
  END IF;

  -- The log is the only durable answer to "why does this account earn 20%".
  IF v_reason IS NULL OR char_length(v_reason) < 3 OR char_length(v_reason) > 1000 THEN
    RETURN jsonb_build_object('status', 'invalid', 'error', 'a reason of 3 to 1000 characters is required');
  END IF;

  -- One decision at a time per account, so "unchanged" is read against the
  -- row the decision lands after.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('referral_partner_rate:' || p_user_id::text, 0)
  );

  SELECT users.is_anonymous INTO v_is_anonymous
  FROM auth.users AS users
  WHERE users.id = p_user_id;

  IF NOT FOUND OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_user_id) THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  -- A guest session invites nobody: Invite & Earn is for registered accounts.
  IF coalesce(v_is_anonymous, false) THEN
    RETURN jsonb_build_object('status', 'invalid', 'error', 'a guest session cannot be a creator partner');
  END IF;

  -- The newest decision, read after the lock and with no time limit: a
  -- decision that took the lock first is seen even if this transaction began
  -- earlier, so two decisions are never logged out of order.
  v_current := public.referral_partner_inviter_bps(p_user_id, 'infinity'::timestamptz);

  -- A double-submitted form lands here the second time.
  IF v_current IS NOT DISTINCT FROM p_inviter_reward_bps THEN
    RETURN jsonb_build_object('status', 'unchanged', 'inviter_reward_bps', v_current);
  END IF;

  INSERT INTO public.referral_partner_rates (user_id, inviter_reward_bps, reviewer_id, reason, created_at)
  VALUES (p_user_id, p_inviter_reward_bps, p_reviewer_id, v_reason, timezone('utc'::text, clock_timestamp()));

  RETURN jsonb_build_object('status', 'updated', 'inviter_reward_bps', p_inviter_reward_bps);
END;
$$;

REVOKE ALL ON FUNCTION public.set_referral_partner_rate(uuid, integer, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_referral_partner_rate(uuid, integer, text, uuid)
  TO service_role;

-- 4. Settlement ---------------------------------------------------------------------
--
-- Patched in place, as 20261007174934 and 20261110070035 patched it, so every
-- earlier change (the deleted-account rules, the abuse guard) is kept and a
-- diff shows these lines only. The inviter's rate is read once into a
-- variable, so the reward's original credits, its active credits and the
-- rate_bps it stores cannot come from two different reads.

DO $migration$
DECLARE
  definition text;
  rate_ref text := 'v_program.inviter_reward_bps';
  declare_anchor text := $anchor$  v_program public.referral_programs%ROWTYPE;
$anchor$;
  program_anchor text := $anchor$  WHERE id = v_attribution.program_id;
$anchor$;
  rate_lookup text := $lookup$
  -- A creator partner earns the rate an operator set for them that was in
  -- force when the friend paid, or the program's if that is higher; anyone
  -- else earns the program's. The friend's own bonus stays the program's.
  v_inviter_reward_bps := GREATEST(
    public.referral_partner_inviter_bps(
      v_attribution.inviter_user_id,
      v_transaction.credit_purchase_succeeded_at
    ),
    v_program.inviter_reward_bps
  );
$lookup$;
BEGIN
  SELECT pg_get_functiondef('public.settle_referral_purchase_rewards(uuid)'::regprocedure)
  INTO definition;

  -- The original credits, the active credits and the stored rate_bps.
  IF (length(definition) - length(replace(definition, rate_ref, ''))) / length(rate_ref) <> 3 THEN
    RAISE EXCEPTION 'Expected three reads of the inviter rate in settle_referral_purchase_rewards';
  END IF;
  definition := replace(definition, rate_ref, 'v_inviter_reward_bps');

  IF (length(definition) - length(replace(definition, declare_anchor, ''))) / length(declare_anchor) <> 1 THEN
    RAISE EXCEPTION 'Expected one program declaration in settle_referral_purchase_rewards';
  END IF;
  definition := replace(definition, declare_anchor, declare_anchor || '  v_inviter_reward_bps integer;
');

  IF (length(definition) - length(replace(definition, program_anchor, ''))) / length(program_anchor) <> 1 THEN
    RAISE EXCEPTION 'Expected one program lookup in settle_referral_purchase_rewards';
  END IF;
  definition := replace(definition, program_anchor, program_anchor || rate_lookup);

  EXECUTE definition;
END;
$migration$;

-- 5. The Invite & Earn dashboard ------------------------------------------------------

DO $migration$
DECLARE
  definition text;
  anchor text := $anchor$'inviterRewardBps', v_program.inviter_reward_bps,$anchor$;
  -- The newest decision: what the account earns on a top-up paid from now on.
  partner_rate text := $rate$'inviterRewardBps', GREATEST(
        public.referral_partner_inviter_bps(p_user_id, 'infinity'::timestamptz),
        v_program.inviter_reward_bps
      ),$rate$;
BEGIN
  SELECT pg_get_functiondef('public.get_referral_dashboard(uuid)'::regprocedure)
  INTO definition;
  IF (length(definition) - length(replace(definition, anchor, ''))) / length(anchor) <> 1 THEN
    RAISE EXCEPTION 'Expected one inviter rate in get_referral_dashboard';
  END IF;
  EXECUTE replace(definition, anchor, partner_rate);
END;
$migration$;
