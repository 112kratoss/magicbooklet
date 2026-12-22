-- A charge held at its start and settled for what was used.
--
-- The Layout Studio assistant is charged by what a message used at the provider (owner,
-- 2026-12-22), and that is known only once the provider has answered. Every charge in this ledger
-- so far takes a fixed amount at the start and is then kept or refunded whole. This adds a second
-- kind: a start that holds an amount, and a settle that charges what was used and gives the rest
-- back in the same transaction.
--
-- THE ROW. max_credits is the most the request may be charged, as its start was told. held_credits is
-- what the start took: that much, or the whole balance where the balance was smaller. Both are null
-- on a fixed charge. cost is the money the row has out: the hold while it is pending, the charge once
-- it has settled. returned_credits is what the settle gave back, 0 where it charged the hold or more.
-- A CHECK keeps them in step. Because cost is the money out, a whole refund needs nothing new:
-- settle_ai_usage_event gives cost back, on a held row the whole hold, whether the message failed or
-- the sweep of charges left pending finds it (src/lib/stale-ai-usage-refunds.ts).
--
-- A SHORT HOLD is for someone who has no more: "pay what you have, never below zero" is the one
-- shortfall the owner accepted. Credits that are out on something that may still be refunded are not
-- spent, and parked there they made a message all but free. Two rules close that, and each reaches
-- what the other cannot:
--   * The start gives no hold below the maximum while another charge or a render of the account's,
--     begun in the last 60 minutes, is pending (pending_elsewhere). That refund could land after the
--     message had settled. The answer says how many more credits would let the message through now.
--     A balance under 1 is short of credits whatever else is running, and is told so instead.
--   * The settle charges what a short hold does not cover from what the balance has by then, for
--     credits that came while the message ran.
-- What is left:
--   * Credits that come after a short hold and are out again when it settles.
--   * The refund of something that hung for longer than those 60 minutes. A render the provider never
--     finishes is refunded only after 24 hours, and one whose file cannot be stored later still. For
--     all that time a person with a short balance would have every message refused, for a fault of
--     ours that nobody can plan. What it can cost is bounded: the settle takes what the balance has,
--     and the caller limits how often a message is sent.
--
-- WHAT DOES NOT CHANGE. start_ai_usage_event, settle_ai_usage_event, refund_ai_usage_event and the
-- promotional triggers are not touched, so a fixed charge (the prompt enhancer, the workflow
-- assistant and blueprint, Anime Studio's writer) runs the statements it ran before.
--
-- PROMOTIONAL CREDITS are a subset of the balance that cannot buy a creator's recipe. A charge
-- spends them first, and the trigger that gives them back fires only on a whole refund. A part
-- refund of the balance alone would give promotional credits back as purchased ones, so the settle
-- moves both. The balance always ends where charging that amount at the start would have left it. Its
-- promotional share does too, unless something else was spent or came in while the message ran: the
-- hold had the promotional credits, so another charge took purchased ones, and what the settle gives
-- back is promotional again. The whole refund of a fixed charge does the same.
--
-- WHAT A CALLER MUST KNOW.
--   * The hold leaves the balance while the message runs. Until it settles, every reader of the
--     balance sees the hold as spent: a render the rest does not cover is refused as short of
--     credits, and a second message whose maximum it does not cover as pending_elsewhere, or as
--     short of credits where nothing is left.
--   * A message settles within its route's own time limit, far inside the ten minutes after which
--     the sweep refunds a pending charge whole. Settled after that, it is a transition_conflict
--     and charges nothing.
--   * What the provider used above p_max_cost is the house's to bear, so that must be a true worst
--     case. No figure the provider names can charge more.
-- The ledger takes whole credits. Turning the provider's figure into them (adding up a message's
-- calls, the markup, rounding up once, at least 1) is the caller's, and so is what a message costs
-- when the provider names no figure: a settle with no amount is refused.
--
-- READERS. A hold is not a price. The credit history (and the lifetime spend an operator reads,
-- which sums it) and the 24-hour cost report count a held charge once it has settled, at what it
-- charged. Both functions are otherwise the ones of 20261220184521 and 20260809200000. Two others
-- still count a running hold as cost: get_user_ai_usage_cost_total, which nothing calls, and the
-- credit figures of the backend health report (src/lib/backend-health.ts), which no alert reads and
-- which count one refunded whole as well.

BEGIN;

-- ai_usage_events is written on every paid AI press. A lock that cannot be had in five seconds
-- fails the release rather than queue those writes behind it.
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.ai_usage_events
  ADD COLUMN max_credits integer,
  ADD COLUMN held_credits integer,
  ADD COLUMN returned_credits integer,
  -- It also stops settle_ai_usage_event from marking a held row succeeded, which would keep the
  -- whole hold as the charge: that leaves returned_credits null, which a settled hold may not.
  -- NOT VALID: validate_ai_usage_held_charges.sql checks the rows already here, outside this lock.
  ADD CONSTRAINT ai_usage_events_held_credits_check CHECK (
    CASE
      WHEN held_credits IS NULL THEN max_credits IS NULL AND returned_credits IS NULL
      WHEN max_credits IS NULL OR held_credits NOT BETWEEN 1 AND max_credits THEN false
      WHEN status = 'succeeded' THEN
        returned_credits IS NOT NULL
        AND returned_credits = greatest(held_credits - cost, 0)
        AND cost BETWEEN 0 AND max_credits
      ELSE returned_credits IS NULL AND cost = held_credits
    END
  ) NOT VALID;

COMMENT ON COLUMN public.ai_usage_events.cost IS
  'The credits this row has out: what a fixed charge took; on a held one, the hold while it is pending and the charge once it has settled.';
COMMENT ON COLUMN public.ai_usage_events.max_credits IS
  'The most a held charge may cost, as its start was told (start_held_ai_usage_event). Null on a fixed charge.';
COMMENT ON COLUMN public.ai_usage_events.held_credits IS
  'What the start of a held charge took from the balance: max_credits, or the whole balance where that was smaller. Null on a fixed charge.';
COMMENT ON COLUMN public.ai_usage_events.returned_credits IS
  'What the settle of a held charge gave back (settle_held_ai_usage_event): held_credits less cost, or 0 where it charged more than was held. Null until it settles, and on one refunded whole.';

-- ─── The start ───────────────────────────────────────────────────────────────
--
-- Sizes the hold and leaves the rest to start_ai_usage_event: the request's checks, a repeat of its
-- key, the refusal of an empty balance, the deduction and the row. Its answer is that function's:
-- cost is the hold when it started one, and what the message was charged on a repeat of one that has
-- settled. The one answer of its own is pending_elsewhere (A SHORT HOLD, above).
CREATE OR REPLACE FUNCTION public.start_held_ai_usage_event(
  p_user_id uuid,
  p_max_cost integer,
  p_feature text,
  p_provider text,
  p_model text,
  p_medium text,
  p_input_prompt text,
  p_client_request_key_hash text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_credits integer;
  v_result jsonb;
BEGIN
  IF p_max_cost IS NULL OR p_max_cost < 1 THEN
    RETURN jsonb_build_object('status', 'invalid_cost');
  END IF;

  -- start_ai_usage_event's own lock, taken before the hold is sized: two messages at once cannot
  -- both be sized by the same credits.
  SELECT credits
  INTO v_credits
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;

  -- A repeat of a key is not a new hold: it goes on to the answer its first request has. An empty
  -- balance goes on as well, to be refused as short of credits.
  IF v_credits BETWEEN 1 AND p_max_cost - 1
     AND NOT EXISTS (
       SELECT 1
       FROM public.ai_usage_events
       WHERE user_id = p_user_id
         AND feature = p_feature
         AND client_request_key_hash = p_client_request_key_hash
     )
     AND (
       EXISTS (
         SELECT 1
         FROM public.ai_usage_events
         WHERE user_id IN (SELECT public.linked_account_ids(p_user_id))
           AND status = 'pending'
           AND cost > 0
           AND created_at > now() - interval '60 minutes'
       )
       OR EXISTS (
         SELECT 1
         FROM public.generations
         WHERE user_id IN (SELECT public.linked_account_ids(p_user_id))
           AND status IN ('pending', 'waiting', 'processing')
           AND NOT coalesce(refunded, false)
           AND cost > 0
           AND created_at > now() - interval '60 minutes'
       )
     ) THEN
    RETURN jsonb_build_object(
      'status', 'pending_elsewhere',
      'remaining_credits', v_credits,
      'credit_shortfall', p_max_cost - v_credits
    );
  END IF;

  -- With nothing to hold it asks for 1, which is refused as any price above the balance is.
  v_result := public.start_ai_usage_event(
    p_user_id,
    greatest(1, least(p_max_cost, coalesce(v_credits, 0))),
    p_feature,
    p_provider,
    p_model,
    p_medium,
    p_input_prompt,
    p_client_request_key_hash
  );

  IF v_result ->> 'status' = 'started' THEN
    UPDATE public.ai_usage_events
    SET held_credits = cost,
        max_credits = p_max_cost
    WHERE id = (v_result ->> 'event_id')::uuid;
  END IF;

  RETURN v_result;
END;
$function$;

COMMENT ON FUNCTION public.start_held_ai_usage_event(uuid, integer, text, text, text, text, text, text) IS
  'Starts a charge that holds the smaller of p_max_cost and the balance, never less than 1, for settle_held_ai_usage_event to settle. Refused as pending_elsewhere where a balance of 1 or more is below p_max_cost while another charge or a render of the account''s, begun in the last 60 minutes, is pending. Service role only.';

REVOKE ALL ON FUNCTION public.start_held_ai_usage_event(uuid, integer, text, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.start_held_ai_usage_event(uuid, integer, text, text, text, text, text, text) FROM anon;
REVOKE ALL ON FUNCTION public.start_held_ai_usage_event(uuid, integer, text, text, text, text, text, text) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.start_held_ai_usage_event(uuid, integer, text, text, text, text, text, text) TO service_role;

-- ─── The settle ──────────────────────────────────────────────────────────────
--
-- Success only: a message that failed is refunded whole by settle_ai_usage_event. A repeat answers
-- the figures on the row, whatever amount it names, and moves nothing.
CREATE OR REPLACE FUNCTION public.settle_held_ai_usage_event(
  p_event_id uuid,
  p_actual_cost integer,
  p_output_text text DEFAULT NULL,
  p_response_payload jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  v_event public.ai_usage_events%ROWTYPE;
  v_user_id uuid;
  v_account_id uuid;
  v_credits integer;
  v_promotional_credits integer;
  v_wanted integer;
  v_from_hold integer;
  v_from_balance integer;
  v_promotional_from_hold integer;
  v_promotional_from_balance integer;
BEGIN
  -- An amount that is missing is never read as 0, nor as the whole hold.
  IF p_event_id IS NULL OR p_actual_cost IS NULL OR p_actual_cost < 0 THEN
    RETURN jsonb_build_object('status', 'invalid_request', 'settled', false);
  END IF;

  -- The account, then the event: the order the start locks them in, so a repeat of the message's
  -- key waits for this instead of deadlocking with it. The event is read first without a lock, for
  -- whose account it is.
  SELECT user_id
  INTO v_user_id
  FROM public.ai_usage_events
  WHERE id = p_event_id;

  v_account_id := public.canonical_account_id(v_user_id);

  SELECT credits, promotional_credits
  INTO v_credits, v_promotional_credits
  FROM public.profiles
  WHERE id = v_account_id
  FOR UPDATE;

  -- A guest may have been linked to an account while this waited, and a link is never undone: the
  -- balance that pays is then the account's.
  IF public.canonical_account_id(v_user_id) <> v_account_id THEN
    v_account_id := public.canonical_account_id(v_user_id);

    SELECT credits, promotional_credits
    INTO v_credits, v_promotional_credits
    FROM public.profiles
    WHERE id = v_account_id
    FOR UPDATE;
  END IF;

  SELECT *
  INTO v_event
  FROM public.ai_usage_events
  WHERE id = p_event_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'status', 'not_found',
      'settled', false,
      'event_id', p_event_id
    );
  END IF;

  IF v_event.held_credits IS NULL THEN
    RETURN jsonb_build_object(
      'status', 'not_held',
      'settled', false,
      'event_id', v_event.id,
      'current_status', v_event.status
    );
  END IF;

  IF v_event.status = 'succeeded' THEN
    RETURN jsonb_build_object(
      'status', 'already_succeeded',
      'settled', false,
      'event_id', v_event.id,
      'max_credits', v_event.max_credits,
      'held_credits', v_event.held_credits,
      'charged_credits', v_event.cost,
      'returned_credits', v_event.returned_credits,
      'remaining_credits', v_credits,
      'response_payload', v_event.response_payload
    );
  END IF;

  IF v_event.status <> 'pending' OR coalesce(v_event.refunded, false) THEN
    RETURN jsonb_build_object(
      'status', 'transition_conflict',
      'settled', false,
      'event_id', v_event.id,
      'current_status', v_event.status,
      'refunded', coalesce(v_event.refunded, false)
    );
  END IF;

  -- From the hold first, and what a short one does not cover from the balance, down to 0. Each part
  -- spends its promotional credits first, as every charge does.
  v_wanted := least(p_actual_cost, v_event.max_credits);
  v_from_hold := least(v_wanted, v_event.held_credits);
  v_from_balance := greatest(least(v_wanted - v_event.held_credits, v_credits), 0);
  v_promotional_from_hold := least(v_event.promotional_credits_used, v_from_hold);
  v_promotional_from_balance := least(v_from_balance, greatest(v_promotional_credits, 0));

  UPDATE public.ai_usage_events
  SET status = 'succeeded',
      cost = v_from_hold + v_from_balance,
      returned_credits = held_credits - v_from_hold,
      promotional_credits_used = v_promotional_from_hold + v_promotional_from_balance,
      output_text = left(coalesce(p_output_text, ''), 5000),
      response_payload = p_response_payload,
      error_message = NULL,
      settled_at = now()
  WHERE id = v_event.id;

  UPDATE public.profiles
  SET credits = credits
        + (v_event.held_credits - v_from_hold)
        - v_from_balance,
      promotional_credits = promotional_credits
        + (v_event.promotional_credits_used - v_promotional_from_hold)
        - v_promotional_from_balance
  WHERE id = v_account_id
  RETURNING credits INTO v_credits;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile not found for AI usage event %', v_event.id;
  END IF;

  RETURN jsonb_build_object(
    'status', 'succeeded',
    'settled', true,
    'event_id', v_event.id,
    'max_credits', v_event.max_credits,
    'held_credits', v_event.held_credits,
    'charged_credits', v_from_hold + v_from_balance,
    'returned_credits', v_event.held_credits - v_from_hold,
    'remaining_credits', v_credits,
    'response_payload', p_response_payload
  );
END;
$function$;

COMMENT ON FUNCTION public.settle_held_ai_usage_event(uuid, integer, text, jsonb) IS
  'Settles a held charge for the credits used: from the hold, giving its rest back, and above a short hold from the balance, never below zero and never more than the start''s maximum. A repeat answers the same figures and moves nothing. Service role only.';

REVOKE ALL ON FUNCTION public.settle_held_ai_usage_event(uuid, integer, text, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.settle_held_ai_usage_event(uuid, integer, text, jsonb) FROM anon;
REVOKE ALL ON FUNCTION public.settle_held_ai_usage_event(uuid, integer, text, jsonb) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.settle_held_ai_usage_event(uuid, integer, text, jsonb) TO service_role;

-- ─── The credit history ──────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.list_credit_history(
  p_user_ids uuid[],
  p_before_occurred_at timestamp with time zone DEFAULT NULL,
  p_before_id text DEFAULT NULL,
  p_limit integer DEFAULT 31
)
RETURNS TABLE (
  entry_id text,
  kind text,
  amount integer,
  occurred_at timestamp with time zone,
  title text,
  detail text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
#variable_conflict use_column
BEGIN
  IF p_user_ids IS NULL
     OR cardinality(p_user_ids) = 0
     OR cardinality(p_user_ids) > 100
     OR array_position(p_user_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'list_credit_history needs 1 to 100 identity ids'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM unnest(p_user_ids) AS requested(user_id)
    WHERE requested.user_id <> p_user_ids[1]
      AND NOT EXISTS (
        SELECT 1
        FROM public.profiles AS linked
        WHERE linked.id = requested.user_id
          AND linked.merged_into_user_id = p_user_ids[1]
      )
  ) THEN
    RAISE EXCEPTION 'list_credit_history reads one identity and the guests linked to it'
      USING ERRCODE = '22023';
  END IF;

  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 101 THEN
    RAISE EXCEPTION 'list_credit_history limit must be 1 to 101'
      USING ERRCODE = '22023';
  END IF;

  IF (p_before_occurred_at IS NULL) <> (p_before_id IS NULL) THEN
    RAISE EXCEPTION 'list_credit_history cursor needs both its time and its id'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  WITH packs (mobile_product_id, credits, name) AS (
    -- contracts/credit-packs-v1.json; credit-history-migration.test.ts holds the two
    -- equal. A web order carries no product id, so its credits name the pack.
    VALUES
      ('magicbooklet.credits.starter', 500, 'Starter pack'),
      ('magicbooklet.credits.creator', 2000, 'Creator pack'),
      ('magicbooklet.credits.pro', 10000, 'Pro pack')
  ),
  purchases AS (
    SELECT
      t.id,
      t.credits,
      t.status,
      t.mobile_product_id,
      t.credit_purchase_succeeded_at,
      t.refunded_at,
      t.updated_at,
      coalesce(
        (SELECT p.name FROM packs AS p WHERE p.mobile_product_id = t.mobile_product_id),
        (SELECT p.name FROM packs AS p WHERE t.mobile_product_id IS NULL AND p.credits = t.credits),
        'Credit pack'
      ) AS pack_name
    FROM public.transactions AS t
    WHERE t.user_id = ANY (p_user_ids)
      AND t.credits > 0
  ),
  live_generations AS (
    SELECT
      g.id,
      g.cost,
      coalesce(g.refunded, false) AS refunded,
      g.created_at,
      g.completed_at,
      g.template_run_id,
      CASE
        WHEN g.creation_mode = 'motion' THEN 'motion'
        WHEN g.category IN ('image', 'video', 'audio') THEN g.category
      END AS medium
    FROM public.generations AS g
    WHERE g.user_id = ANY (p_user_ids)
      AND g.cost > 0
  ),
  deleted_generations AS (
    -- A deleted creation keeps its credit facts here (20260825130000), without its
    -- category or its refund time: the medium comes from the model catalog and the
    -- refund is placed at the creation's own time.
    SELECT
      a.generation_id,
      a.cost,
      a.refunded,
      coalesce(a.generation_created_at, a.deleted_at) AS created_at,
      m.kind AS medium
    FROM public.generation_spend_audits AS a
    LEFT JOIN public.generation_models AS m ON m.model_id = a.model
    WHERE a.user_id = ANY (p_user_ids)
      AND a.cost > 0
  ),
  generation_rows AS (
    SELECT
      'generation:' || g.id::text || ':charge' AS entry_id,
      'spend'::text AS kind,
      -g.cost AS amount,
      coalesce(g.created_at, g.completed_at) AS occurred_at,
      g.medium,
      false AS is_refund,
      CASE WHEN g.template_run_id IS NOT NULL THEN 'From a template' END AS detail
    FROM live_generations AS g
    UNION ALL
    SELECT
      'generation:' || g.id::text || ':refund',
      'refund',
      g.cost,
      coalesce(g.completed_at, g.created_at),
      g.medium,
      true,
      CASE WHEN g.template_run_id IS NOT NULL THEN 'From a template' END
    FROM live_generations AS g
    WHERE g.refunded
    UNION ALL
    SELECT
      'generation:' || d.generation_id::text || ':charge',
      'spend',
      -d.cost,
      d.created_at,
      d.medium,
      false,
      'Deleted creation'
    FROM deleted_generations AS d
    UNION ALL
    SELECT
      'generation:' || d.generation_id::text || ':refund',
      'refund',
      d.cost,
      d.created_at,
      d.medium,
      true,
      'Deleted creation'
    FROM deleted_generations AS d
    WHERE d.refunded
  ),
  entries AS (
    SELECT
      'purchase:' || pu.id::text AS entry_id,
      'purchase'::text AS kind,
      pu.credits AS amount,
      pu.credit_purchase_succeeded_at AS occurred_at,
      pu.pack_name AS title,
      CASE WHEN pu.mobile_product_id IS NULL THEN 'Bought on the web' ELSE 'Bought in the app' END AS detail
    FROM purchases AS pu
    WHERE pu.credit_purchase_succeeded_at IS NOT NULL

    UNION ALL
    -- Refunded before 2026-07-12, when refunds left no adjustment row. A refund
    -- after that date always leaves one, and a purchase refunded before its grant
    -- never has credit_purchase_succeeded_at.
    SELECT
      'purchase:' || pu.id::text || ':refund',
      'reversal',
      -pu.credits,
      coalesce(pu.refunded_at, pu.updated_at),
      'Purchase refunded',
      pu.pack_name
    FROM purchases AS pu
    WHERE pu.status = 'refunded'
      AND pu.credit_purchase_succeeded_at IS NOT NULL
      AND NOT EXISTS (
        SELECT 1
        FROM public.credit_purchase_adjustments AS a
        WHERE a.transaction_id = pu.id
          AND a.base_credit_delta <> 0
      )

    UNION ALL
    SELECT
      'purchase-adjustment:' || a.id::text,
      'reversal',
      a.base_credit_delta,
      a.created_at,
      CASE
        WHEN a.base_credit_delta > 0 THEN 'Purchase restored'
        WHEN a.reason ILIKE '%dispute%' THEN 'Payment disputed'
        ELSE 'Purchase refunded'
      END,
      pu.pack_name
    FROM public.credit_purchase_adjustments AS a
    JOIN purchases AS pu ON pu.id = a.transaction_id
    WHERE a.base_credit_delta <> 0

    UNION ALL
    SELECT
      'grant:' || cg.id::text,
      'grant',
      cg.amount,
      cg.claimed_at,
      CASE
        WHEN starts_with(cg.program_key, 'welcome_credits') THEN 'Welcome credits'
        ELSE coalesce(nullif(btrim(program.display_name), ''), 'Bonus credits')
      END,
      NULL::text
    FROM public.credit_grants AS cg
    LEFT JOIN public.credit_grant_programs AS program ON program.program_key = cg.program_key
    WHERE cg.user_id = ANY (p_user_ids)

    UNION ALL
    SELECT
      'referral:' || l.id::text,
      CASE WHEN l.entry_kind = 'reward_grant' THEN 'grant' ELSE 'reversal' END,
      l.credit_delta,
      l.created_at,
      CASE l.entry_kind
        WHEN 'reward_grant' THEN 'Referral reward'
        WHEN 'reward_reversal' THEN 'Referral reward reversed'
        ELSE 'Referral reward restored'
      END,
      -- The invite screens' own words for the two rewards (InviteClient.tsx).
      CASE r.kind
        WHEN 'invitee_first_purchase' THEN 'First top-up bonus'
        WHEN 'inviter_purchase' THEN 'Friend top-up reward'
      END
    FROM public.referral_credit_ledger AS l
    LEFT JOIN public.referral_rewards AS r ON r.id = l.reward_id
    WHERE l.user_id = ANY (p_user_ids)

    UNION ALL
    -- The operator's reason is an internal note and stays out of the list.
    SELECT
      'adjustment:' || x.id::text,
      'adjustment',
      x.credits_delta,
      x.created_at,
      'Adjustment',
      'Made by Magicbooklet support'
    FROM public.admin_credit_adjustments AS x
    WHERE x.user_id = ANY (p_user_ids)
      AND x.credits_delta <> 0

    UNION ALL
    SELECT
      gr.entry_id,
      gr.kind,
      gr.amount,
      gr.occurred_at,
      CASE
        WHEN gr.is_refund THEN 'Refund: failed ' || CASE gr.medium
          WHEN 'image' THEN 'image'
          WHEN 'video' THEN 'video'
          WHEN 'motion' THEN 'motion video'
          WHEN 'audio' THEN 'audio'
          ELSE 'generation'
        END
        ELSE CASE gr.medium
          WHEN 'image' THEN 'Image generation'
          WHEN 'video' THEN 'Video generation'
          WHEN 'motion' THEN 'Motion video'
          WHEN 'audio' THEN 'Audio generation'
          ELSE 'Generation'
        END
      END,
      gr.detail
    FROM generation_rows AS gr

    UNION ALL
    SELECT
      'ai-usage:' || e.id::text || ':charge',
      'spend',
      -e.cost,
      e.created_at,
      CASE e.feature
        WHEN 'prompt_enhancement' THEN 'Prompt enhancement'
        WHEN 'prompt_enhancement_advanced' THEN 'Advanced prompt enhancement'
        WHEN 'workflow_blueprint' THEN 'Workflow blueprint'
        WHEN 'workflow_assistant' THEN 'Workflow assistant'
        WHEN 'layout_assistant' THEN 'Layout Studio assistant'
        ELSE 'AI assist'
      END,
      NULL::text
    FROM public.ai_usage_events AS e
    WHERE e.user_id = ANY (p_user_ids)
      AND e.cost > 0
      -- A held charge is listed once it has settled, at what it charged (20261222).
      AND (e.held_credits IS NULL OR e.status = 'succeeded')

    UNION ALL
    SELECT
      'ai-usage:' || e.id::text || ':refund',
      'refund',
      e.cost,
      coalesce(e.settled_at, e.created_at),
      CASE
        -- The price above Fast's given back because Fast wrote the prompt the creator was given: the
        -- service's reason for that refund (ADVANCED_WRITER_NOT_USED_REFUND_REASON).
        WHEN e.feature = 'prompt_enhancement_advanced'
          AND e.error_message LIKE 'Advanced writer not used:%' THEN 'Refund: Advanced writer not used'
        ELSE 'Refund: failed ' || CASE e.feature
          WHEN 'prompt_enhancement' THEN 'prompt enhancement'
          WHEN 'prompt_enhancement_advanced' THEN 'Advanced prompt enhancement'
          WHEN 'workflow_blueprint' THEN 'workflow blueprint'
          WHEN 'workflow_assistant' THEN 'assistant reply'
          ELSE 'AI assist'
        END
      END,
      NULL::text
    FROM public.ai_usage_events AS e
    WHERE e.user_id = ANY (p_user_ids)
      AND e.cost > 0
      -- One refunded whole was never listed as a charge.
      AND e.held_credits IS NULL
      AND coalesce(e.refunded, false)

    UNION ALL
    -- Reservations held the legacy voice and sound generation paths (20260712123000).
    SELECT
      'reservation:' || c.id::text || ':charge',
      'spend',
      -c.credits,
      c.created_at,
      'Audio generation',
      NULL::text
    FROM public.creation_credit_reservations AS c
    WHERE c.user_id = ANY (p_user_ids)
      AND c.credits > 0

    UNION ALL
    SELECT
      'reservation:' || c.id::text || ':refund',
      'refund',
      c.credits,
      coalesce(c.refunded_at, c.created_at),
      'Refund: failed audio',
      NULL::text
    FROM public.creation_credit_reservations AS c
    WHERE c.user_id = ANY (p_user_ids)
      AND c.credits > 0
      AND c.status = 'refunded'

    UNION ALL
    -- A recipe paid in credits. Purchases copied from the legacy marketplace keep
    -- its 'credits_asset_' order reference and are listed here, once.
    SELECT
      'unlock:' || b.id::text,
      'spend',
      -b.price_usd_cents,
      b.created_at,
      'Recipe unlocked',
      nullif(btrim(b.post_title), '')
    FROM public.post_resource_bundle_purchases AS b
    JOIN public.post_resource_bundle_orders AS o ON o.id = b.order_id
    WHERE b.buyer_user_id = ANY (p_user_ids)
      AND b.price_usd_cents > 0
      AND (starts_with(o.razorpay_order_id, 'credits_bundle_')
        OR starts_with(o.razorpay_order_id, 'credits_asset_'))

    UNION ALL
    SELECT
      'marketplace-unlock:' || mp.id::text,
      'spend',
      -mp.price_usd_cents,
      mp.created_at,
      'Resource unlocked',
      nullif(btrim(asset.title), '')
    FROM public.marketplace_purchases AS mp
    JOIN public.marketplace_orders AS mo ON mo.id = mp.order_id
    LEFT JOIN public.marketplace_assets AS asset ON asset.id = mp.asset_id
    WHERE mp.buyer_user_id = ANY (p_user_ids)
      AND mp.price_usd_cents > 0
      AND starts_with(mo.razorpay_order_id, 'credits_asset_')
      AND NOT EXISTS (
        SELECT 1
        FROM public.post_resource_bundle_purchases AS copied
        WHERE copied.legacy_purchase_id = mp.id
      )
  )
  SELECT e.entry_id, e.kind, e.amount, e.occurred_at, e.title, e.detail
  FROM entries AS e
  -- A row with no time at all cannot be placed on the list or behind a cursor.
  WHERE e.occurred_at IS NOT NULL
    AND e.amount <> 0
    AND (
      p_before_occurred_at IS NULL
      OR e.occurred_at < p_before_occurred_at
      OR (e.occurred_at = p_before_occurred_at
        AND e.entry_id COLLATE "C" < p_before_id COLLATE "C")
    )
  ORDER BY e.occurred_at DESC, e.entry_id COLLATE "C" DESC
  LIMIT p_limit;
END;
$function$;

COMMENT ON FUNCTION public.list_credit_history(uuid[], timestamp with time zone, text, integer) IS
  'Credit history for an identity and the guests linked to it, newest first, keyset-paged on (occurred_at, entry_id). Service role only; GET /api/credits/history.';

REVOKE ALL ON FUNCTION public.list_credit_history(uuid[], timestamp with time zone, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_credit_history(uuid[], timestamp with time zone, text, integer) TO service_role;

-- ─── The 24-hour cost report ─────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.get_backend_cost_aggregates(
  p_since timestamptz,
  p_storage_buckets text[],
  p_slow_duration_ms integer DEFAULT 15000
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  WITH generation_rows AS (
    SELECT
      coalesce(rows.status, 'unknown') AS status,
      coalesce(rows.model, 'unknown') AS model,
      greatest(coalesce(rows.cost, 0), 0)::numeric AS cost,
      (rows.output_url IS NOT NULL AND rows.output_url <> '') AS has_output
    FROM public.generations rows
    WHERE rows.created_at >= p_since
  ),
  ai_usage_rows AS (
    SELECT
      coalesce(rows.feature, 'unknown') AS feature,
      coalesce(rows.status, 'unknown') AS status,
      -- A held charge counts once it has settled, at what it charged: chargedAiUsageCredits in
      -- backend-cost-report.ts.
      CASE
        WHEN rows.held_credits IS NOT NULL AND rows.status IS DISTINCT FROM 'succeeded' THEN 0
        ELSE greatest(coalesce(rows.cost, 0), 0)
      END::numeric AS cost
    FROM public.ai_usage_events rows
    WHERE rows.created_at >= p_since
  ),
  provider_rows AS (
    SELECT
      coalesce(rows.service_name, 'unknown') AS service_name,
      coalesce(rows.outcome, 'unknown') AS outcome,
      greatest(coalesce(rows.duration_ms, 0), 0)::bigint AS duration_ms,
      -- Unattributed rows are excluded from per-model counts rather than
      -- bucketed as 'unknown': a synthetic bucket would accumulate every
      -- payment, FX and push call and then trip the model alert thresholds.
      nullif(btrim(coalesce(rows.model_id, '')), '') AS model_id
    FROM public.provider_dependency_events rows
    WHERE rows.created_at >= p_since
  ),
  rate_limit_rows AS (
    SELECT
      coalesce(rows.scope, 'unknown') AS scope,
      round(greatest(coalesce(rows.request_count, 0), 0))::bigint AS request_count
    FROM public.backend_rate_limits rows
    WHERE rows.window_start >= p_since
  ),
  storage_rows AS (
    SELECT
      coalesce(rows.bucket_id, 'unknown') AS bucket_id,
      -- Mirrors getStorageObjectSize(): a non-object metadata payload, a
      -- missing size, or a size that is not a number contributes 0 rather than
      -- raising. JS accepts a numeric string here too, so this does.
      round(
        CASE
          WHEN jsonb_typeof(rows.metadata) <> 'object' THEN 0
          WHEN jsonb_typeof(rows.metadata -> 'size') = 'number'
            THEN greatest((rows.metadata ->> 'size')::numeric, 0)
          WHEN jsonb_typeof(rows.metadata -> 'size') = 'string'
            AND btrim(rows.metadata ->> 'size') ~ '^-?\d+(\.\d+)?$'
            THEN greatest((btrim(rows.metadata ->> 'size'))::numeric, 0)
          ELSE 0
        END
      )::bigint AS size_bytes
    FROM storage.objects rows
    WHERE rows.created_at >= p_since
      AND rows.bucket_id = ANY (coalesce(p_storage_buckets, ARRAY[]::text[]))
  )
  SELECT jsonb_build_object(
    'generations', jsonb_build_object(
      'rowCount', (SELECT count(*) FROM generation_rows),
      'recentCreditCost', (SELECT coalesce(sum(cost), 0) FROM generation_rows),
      'failedPaidCount', (SELECT count(*) FROM generation_rows WHERE status = 'failed' AND cost > 0),
      'failedPaidCreditCost', (SELECT coalesce(sum(cost), 0) FROM generation_rows WHERE status = 'failed' AND cost > 0),
      'completedOutputCount', (SELECT count(*) FROM generation_rows WHERE status IN ('succeeded', 'completed') AND has_output),
      'byStatus', (
        SELECT coalesce(jsonb_object_agg(grouped.status, grouped.cost), '{}'::jsonb)
        FROM (SELECT status, coalesce(sum(cost), 0) AS cost FROM generation_rows GROUP BY status) grouped
      ),
      'byModel', (
        SELECT coalesce(jsonb_object_agg(grouped.model, grouped.cost), '{}'::jsonb)
        FROM (SELECT model, coalesce(sum(cost), 0) AS cost FROM generation_rows GROUP BY model) grouped
      )
    ),
    'aiUsage', jsonb_build_object(
      'rowCount', (SELECT count(*) FROM ai_usage_rows),
      'recentCreditCost', (SELECT coalesce(sum(cost), 0) FROM ai_usage_rows),
      'failedCount', (SELECT count(*) FROM ai_usage_rows WHERE status = 'failed'),
      'byFeature', (
        SELECT coalesce(jsonb_object_agg(grouped.feature, grouped.cost), '{}'::jsonb)
        FROM (SELECT feature, coalesce(sum(cost), 0) AS cost FROM ai_usage_rows GROUP BY feature) grouped
      ),
      'byStatus', (
        SELECT coalesce(jsonb_object_agg(grouped.status, grouped.cost), '{}'::jsonb)
        FROM (SELECT status, coalesce(sum(cost), 0) AS cost FROM ai_usage_rows GROUP BY status) grouped
      )
    ),
    'providerDependencies', jsonb_build_object(
      'rowCount', (SELECT count(*) FROM provider_rows),
      'failedCount', (SELECT count(*) FROM provider_rows WHERE outcome <> 'success'),
      'slowCount', (SELECT count(*) FROM provider_rows WHERE duration_ms >= greatest(coalesce(p_slow_duration_ms, 0), 0)),
      'maxDurationMs', (SELECT coalesce(max(duration_ms), 0) FROM provider_rows),
      'byService', (
        SELECT coalesce(jsonb_object_agg(grouped.service_name, grouped.calls), '{}'::jsonb)
        FROM (SELECT service_name, count(*) AS calls FROM provider_rows GROUP BY service_name) grouped
      ),
      -- Filtered before grouping, not counted with FILTER: a service with no
      -- failures must be absent from this object, not present with 0.
      'failuresByService', (
        SELECT coalesce(jsonb_object_agg(grouped.service_name, grouped.calls), '{}'::jsonb)
        FROM (SELECT service_name, count(*) AS calls FROM provider_rows WHERE outcome <> 'success' GROUP BY service_name) grouped
      ),
      'timeoutsByService', (
        SELECT coalesce(jsonb_object_agg(grouped.service_name, grouped.calls), '{}'::jsonb)
        FROM (SELECT service_name, count(*) AS calls FROM provider_rows WHERE outcome = 'timeout' GROUP BY service_name) grouped
      ),
      'byModel', (
        SELECT coalesce(jsonb_object_agg(grouped.model_id, grouped.calls), '{}'::jsonb)
        FROM (SELECT model_id, count(*) AS calls FROM provider_rows WHERE model_id IS NOT NULL GROUP BY model_id) grouped
      ),
      'failuresByModel', (
        SELECT coalesce(jsonb_object_agg(grouped.model_id, grouped.calls), '{}'::jsonb)
        FROM (SELECT model_id, count(*) AS calls FROM provider_rows WHERE model_id IS NOT NULL AND outcome <> 'success' GROUP BY model_id) grouped
      ),
      'timeoutsByModel', (
        SELECT coalesce(jsonb_object_agg(grouped.model_id, grouped.calls), '{}'::jsonb)
        FROM (SELECT model_id, count(*) AS calls FROM provider_rows WHERE model_id IS NOT NULL AND outcome = 'timeout' GROUP BY model_id) grouped
      )
    ),
    'rateLimits', jsonb_build_object(
      'rowCount', (SELECT count(*) FROM rate_limit_rows),
      'totalRequests', (SELECT coalesce(sum(request_count), 0) FROM rate_limit_rows),
      'maxWindowRequestCount', (SELECT coalesce(max(request_count), 0) FROM rate_limit_rows),
      -- No quote/media-read split here on purpose: which scopes count as a
      -- media read is policy, it changes with the route surface, and it lives
      -- in `backend-cost-report.ts`. The caller sums these keys itself.
      'byScope', (
        SELECT coalesce(jsonb_object_agg(grouped.scope, grouped.requests), '{}'::jsonb)
        FROM (SELECT scope, coalesce(sum(request_count), 0) AS requests FROM rate_limit_rows GROUP BY scope) grouped
      )
    ),
    'storage', jsonb_build_object(
      'rowCount', (SELECT count(*) FROM storage_rows),
      'recentBytes', (SELECT coalesce(sum(size_bytes), 0) FROM storage_rows),
      'largestObjectBytes', (SELECT coalesce(max(size_bytes), 0) FROM storage_rows),
      'bytesByBucket', (
        SELECT coalesce(jsonb_object_agg(grouped.bucket_id, grouped.bytes), '{}'::jsonb)
        FROM (SELECT bucket_id, coalesce(sum(size_bytes), 0) AS bytes FROM storage_rows GROUP BY bucket_id) grouped
      ),
      'objectsByBucket', (
        SELECT coalesce(jsonb_object_agg(grouped.bucket_id, grouped.objects), '{}'::jsonb)
        FROM (SELECT bucket_id, count(*) AS objects FROM storage_rows GROUP BY bucket_id) grouped
      )
    )
  );
$function$;

COMMENT ON FUNCTION public.get_backend_cost_aggregates(timestamptz, text[], integer) IS
  'F15a: grouped cost/health arithmetic over the report window, computed in the database so the report stops sampling the first 5,000 rows per source. Arithmetic only -- budget thresholds and scope classification stay in backend-cost-report.ts.';

REVOKE ALL ON FUNCTION public.get_backend_cost_aggregates(timestamptz, text[], integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_backend_cost_aggregates(timestamptz, text[], integer) FROM anon;
REVOKE ALL ON FUNCTION public.get_backend_cost_aggregates(timestamptz, text[], integer) FROM authenticated;
GRANT EXECUTE ON FUNCTION public.get_backend_cost_aggregates(timestamptz, text[], integer) TO service_role;

COMMIT;
