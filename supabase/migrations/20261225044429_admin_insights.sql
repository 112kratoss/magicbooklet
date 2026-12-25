-- The admin console's Insights page (owner, 2026-12-25: "find is there anything
-- that we can add to improve our admin panel if so do that").
--
-- 1. admin_own_accounts: the accounts the team uses itself. Their test runs were
--    a large part of every count, so the console leaves them out of Insights and
--    can leave them out of its lists.
-- 2. admin_money_orders: what counts as an order for money, paid or not, said
--    once. admin_list_users can now find who opened a checkout and never paid.
-- 3. admin_insights, admin_new_account_steps, admin_model_usage and
--    admin_feature_usage: a span of time against the one before it.
-- 4. admin_app_error_groups: the errors the app reported, one row per fault.
-- 5. Two functions of other pages say what the console could not: why a job's last
--    run was skipped, and that an operator agrees with a block the guard made.
--
-- As on the Users page, everything is counted over a person: an account and the
-- guests linked to it (profiles.merged_into_user_id). Days are India's, where the
-- operator is, as everywhere else in the console.

-- The table's foreign keys lock auth.users, which is written all day: wait at most five
-- seconds for it and fail rather than queue every sign-in behind this file. A plain SET,
-- reset at the end, as in 20261221204218: SET LOCAL does nothing outside a transaction.
SET lock_timeout = '5s';

-- ─── Our own accounts ───────────────────────────────────────────────────────

CREATE TABLE public.admin_own_accounts (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  marked_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  created_at timestamp with time zone NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX admin_own_accounts_marked_by_idx ON public.admin_own_accounts (marked_by);

ALTER TABLE public.admin_own_accounts ENABLE ROW LEVEL SECURITY;

-- A mark is made or taken off, never edited: a new table is born with every grant.
REVOKE ALL ON TABLE public.admin_own_accounts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON TABLE public.admin_own_accounts TO service_role;

COMMENT ON TABLE public.admin_own_accounts IS
  'Accounts the team uses itself, marked from /admin. They are left out of Insights. Service role only.';

-- The people who are ours, each by its account's id: the marked ones, and the
-- official account, which always is. A mark belongs to the person: a test phone
-- marked while it was a guest stays ours once it signs in, and so does everything
-- else on the account it signed in to.
CREATE FUNCTION public.admin_list_own_accounts()
RETURNS TABLE (user_id uuid, is_official boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  WITH official AS (
    SELECT public.support_official_account_id() AS id
  )
  SELECT official.id, true
  FROM official
  WHERE official.id IS NOT NULL
  UNION ALL
  SELECT DISTINCT coalesce(profile.merged_into_user_id, profile.id), false
  FROM public.admin_own_accounts AS own
  JOIN public.profiles AS profile ON profile.id = own.user_id
  WHERE coalesce(profile.merged_into_user_id, profile.id) IS DISTINCT FROM (SELECT official.id FROM official);
$function$;

REVOKE ALL ON FUNCTION public.admin_list_own_accounts() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_own_accounts() TO service_role;

-- Whether a post or a creation is by one of ours. Each takes a row of its table,
-- so the Data API reads it as a column in a filter, as it does admin_on_show. It
-- costs a lookup for each row it is asked of, so it says admin_list_own_accounts's
-- rule itself rather than calling it, and a function that counts joins instead.
CREATE FUNCTION public.admin_is_own(post public.posts)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    WHERE profile.id = post.user_id
      AND (
        EXISTS (
          SELECT 1
          FROM public.admin_own_accounts AS own
          WHERE own.user_id = coalesce(profile.merged_into_user_id, profile.id)
        )
        OR EXISTS (
          SELECT 1
          FROM public.profiles AS guest
          JOIN public.admin_own_accounts AS own ON own.user_id = guest.id
          WHERE guest.merged_into_user_id = coalesce(profile.merged_into_user_id, profile.id)
        )
        OR coalesce(profile.merged_into_user_id, profile.id) = public.support_official_account_id()
      )
  );
$function$;

REVOKE ALL ON FUNCTION public.admin_is_own(public.posts) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_is_own(public.posts) TO service_role;

CREATE FUNCTION public.admin_is_own(generation public.generations)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles AS profile
    WHERE profile.id = generation.user_id
      AND (
        EXISTS (
          SELECT 1
          FROM public.admin_own_accounts AS own
          WHERE own.user_id = coalesce(profile.merged_into_user_id, profile.id)
        )
        OR EXISTS (
          SELECT 1
          FROM public.profiles AS guest
          JOIN public.admin_own_accounts AS own ON own.user_id = guest.id
          WHERE guest.merged_into_user_id = coalesce(profile.merged_into_user_id, profile.id)
        )
        OR coalesce(profile.merged_into_user_id, profile.id) = public.support_official_account_id()
      )
  );
$function$;

REVOKE ALL ON FUNCTION public.admin_is_own(public.generations) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_is_own(public.generations) TO service_role;

-- ─── Orders for money ───────────────────────────────────────────────────────

-- Every order that was to be paid with money, as the Revenue page counts them: no
-- test or sandbox purchase, no free or credit unlock, and the store's own row
-- rather than its mirror. A checkout that was opened and left is `unpaid`; money
-- that was taken and bought nothing, or was given back, is `returned`. The two
-- unlock tables write `failed` for that alone: a refund, or a second payment for
-- something the buyer already has.
CREATE FUNCTION public.admin_money_orders()
RETURNS TABLE (
  user_id uuid,
  created_at timestamp with time zone,
  outcome text,
  on_app boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT
    purchase.user_id,
    purchase.created_at,
    CASE WHEN purchase.status = 'success' THEN 'paid' WHEN purchase.status IN ('created', 'failed') THEN 'unpaid' ELSE 'returned' END,
    false
  FROM public.transactions AS purchase
  WHERE purchase.amount > 0
    AND NOT purchase.is_test
    AND purchase.mobile_product_id IS NULL
  UNION ALL
  SELECT
    purchase.user_id,
    purchase.created_at,
    CASE WHEN purchase.status = 'active' THEN 'paid' ELSE 'returned' END,
    true
  FROM public.mobile_store_transactions AS purchase
  WHERE purchase.amount_subunits > 0
    AND purchase.provider <> 'sandbox'
  UNION ALL
  SELECT
    purchase.buyer_user_id,
    purchase.created_at,
    CASE purchase.status WHEN 'paid' THEN 'paid' WHEN 'created' THEN 'unpaid' ELSE 'returned' END,
    false
  FROM public.post_resource_bundle_orders AS purchase
  WHERE purchase.amount_subunits > 0
    AND purchase.razorpay_order_id !~ '^(mobile_|credits_bundle_|credits_asset_)'
  UNION ALL
  SELECT
    purchase.buyer_user_id,
    purchase.created_at,
    CASE purchase.status WHEN 'paid' THEN 'paid' WHEN 'created' THEN 'unpaid' ELSE 'returned' END,
    false
  FROM public.marketplace_orders AS purchase
  WHERE purchase.amount_subunits > 0
    AND purchase.razorpay_order_id !~ '^(mobile_|credits_bundle_|credits_asset_)';
$function$;

REVOKE ALL ON FUNCTION public.admin_money_orders() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_money_orders() TO service_role;

-- Planned for each call's own values. On its sixth call plpgsql would settle on one
-- plan for any values, which expects one person to match and adds up everybody's work
-- again for each: with thousands of accounts, past the Data API's 8 seconds. A later
-- CREATE OR REPLACE drops the setting unless it repeats it.
CREATE OR REPLACE FUNCTION public.admin_list_users(
  p_term text DEFAULT NULL,
  p_kind text DEFAULT 'registered',
  p_activity text DEFAULT NULL,
  p_money text DEFAULT NULL,
  p_state text DEFAULT NULL,
  p_joined_on text DEFAULT NULL,
  p_joined_after timestamp with time zone DEFAULT NULL,
  p_sort text DEFAULT 'newest',
  p_limit integer DEFAULT 25,
  p_offset integer DEFAULT 0
)
RETURNS TABLE (
  id uuid,
  username text,
  display_name text,
  avatar_url text,
  email text,
  credits integer,
  promotional_credits integer,
  created_at timestamp with time zone,
  is_guest boolean,
  merged_into_user_id uuid,
  is_suspended boolean,
  joined_on text,
  has_paid boolean,
  generation_count bigint,
  failed_generation_count bigint,
  public_post_count bigint,
  creation_credits_spent bigint,
  open_report_count bigint,
  last_active_at timestamp with time zone,
  total_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
SET plan_cache_mode = force_custom_plan
AS $function$
#variable_conflict use_column
DECLARE
  -- People type a handle the way they see it, with its @.
  v_term text := left(nullif(ltrim(btrim(coalesce(p_term, '')), '@'), ''), 128);
  v_id uuid;
  v_pattern text;
  v_limit integer := least(greatest(coalesce(p_limit, 25), 1), 100);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
BEGIN
  IF p_kind IS NULL OR p_kind NOT IN ('registered', 'guests', 'all') THEN
    RAISE EXCEPTION 'admin_list_users kind must be registered, guests or all' USING ERRCODE = '22023';
  END IF;
  IF p_activity IS NOT NULL AND p_activity NOT IN ('made', 'none', 'posted', 'only_failed') THEN
    RAISE EXCEPTION 'admin_list_users activity must be made, none, posted or only_failed' USING ERRCODE = '22023';
  END IF;
  IF p_money IS NOT NULL AND p_money NOT IN ('paid', 'never_paid', 'unpaid_checkout', 'low_credits') THEN
    RAISE EXCEPTION 'admin_list_users money must be paid, never_paid, unpaid_checkout or low_credits' USING ERRCODE = '22023';
  END IF;
  IF p_state IS NOT NULL AND p_state NOT IN ('suspended', 'reported', 'own', 'others') THEN
    RAISE EXCEPTION 'admin_list_users state must be suspended, reported, own or others' USING ERRCODE = '22023';
  END IF;
  IF p_joined_on IS NOT NULL AND p_joined_on NOT IN ('app', 'web') THEN
    RAISE EXCEPTION 'admin_list_users joined_on must be app or web' USING ERRCODE = '22023';
  END IF;
  IF p_sort IS NULL OR p_sort NOT IN ('newest', 'active', 'generations', 'posts', 'spent', 'credits') THEN
    RAISE EXCEPTION 'admin_list_users sort is not one it knows' USING ERRCODE = '22023';
  END IF;

  IF v_term IS NOT NULL THEN
    IF v_term ~* '^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$' THEN
      v_id := v_term::uuid;
    ELSE
      v_pattern := '%' || replace(replace(replace(v_term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
    END IF;
  END IF;

  RETURN QUERY
  WITH matched AS (
    SELECT
      profile.id,
      profile.username,
      profile.display_name,
      profile.avatar_url,
      account.email::text AS email,
      profile.credits,
      profile.promotional_credits,
      profile.created_at,
      coalesce(account.is_anonymous, false) AS is_guest,
      profile.merged_into_user_id,
      coalesce(account.banned_until > now(), false) AS is_suspended,
      account.last_sign_in_at
    FROM public.profiles AS profile
    JOIN auth.users AS account ON account.id = profile.id
    WHERE (
        p_kind = 'all'
        OR (p_kind = 'registered' AND NOT coalesce(account.is_anonymous, false))
        OR (p_kind = 'guests' AND coalesce(account.is_anonymous, false))
      )
      AND (
        v_term IS NULL
        OR (v_id IS NOT NULL AND profile.id = v_id)
        OR (v_pattern IS NOT NULL AND (
          profile.username ILIKE v_pattern
          OR profile.display_name ILIKE v_pattern
          OR account.email ILIKE v_pattern
        ))
      )
      AND (p_joined_after IS NULL OR profile.created_at >= p_joined_after)
      AND (p_money IS DISTINCT FROM 'low_credits' OR profile.credits < 10)
      AND (p_state IS DISTINCT FROM 'suspended' OR coalesce(account.banned_until > now(), false))
      -- The team's accounts, or everyone else's. A linked guest is its account's.
      AND (
        p_state IS DISTINCT FROM 'own'
        OR coalesce(profile.merged_into_user_id, profile.id) IN (SELECT own.user_id FROM public.admin_list_own_accounts() AS own)
      )
      AND (
        p_state IS DISTINCT FROM 'others'
        OR coalesce(profile.merged_into_user_id, profile.id) NOT IN (SELECT own.user_id FROM public.admin_list_own_accounts() AS own)
      )
  ),
  -- Every identity whose work counts as the person's: their own, and the guests
  -- linked to them. A linked guest opened by itself still shows its own.
  members AS (
    SELECT matched.id AS person_id, matched.id AS user_id FROM matched
    UNION ALL
    SELECT matched.id, linked.id
    FROM matched
    JOIN public.profiles AS linked ON linked.merged_into_user_id = matched.id
  ),
  made AS (
    SELECT
      members.person_id,
      count(*) AS total,
      count(*) FILTER (WHERE generation.status = 'failed') AS failed,
      coalesce(sum(generation.cost) FILTER (
        WHERE generation.cost > 0 AND NOT coalesce(generation.refunded, false)
      ), 0)::bigint AS spent,
      max(generation.created_at) AS last_at
    FROM members
    JOIN public.generations AS generation ON generation.user_id = members.user_id
    GROUP BY members.person_id
  ),
  -- A deleted creation keeps its credit facts, and still says the person made something.
  deleted AS (
    SELECT
      members.person_id,
      count(*) AS total,
      coalesce(sum(audit.cost) FILTER (WHERE NOT audit.refunded), 0)::bigint AS spent
    FROM members
    JOIN public.generation_spend_audits AS audit ON audit.user_id = members.user_id
    GROUP BY members.person_id
  ),
  posted AS (
    SELECT
      members.person_id,
      -- A mature one counts: it is public, behind its cover.
      count(*) FILTER (
        WHERE post.visibility = 'public' AND post.review_status = 'visible'
          AND post.archived_at IS NULL AND post.tombstoned_at IS NULL
      ) AS public_total,
      max(post.created_at) AS last_at
    FROM members
    JOIN public.posts AS post ON post.user_id = members.user_id
    GROUP BY members.person_id
  ),
  sessions AS (
    SELECT
      members.person_id,
      max(greatest(
        auth_session.created_at,
        auth_session.updated_at,
        auth_session.refreshed_at AT TIME ZONE 'UTC'
      )) AS last_at
    FROM members
    JOIN auth.sessions AS auth_session ON auth_session.user_id = members.user_id
    GROUP BY members.person_id
  ),
  -- Where the welcome credits were claimed is the one record of where a person
  -- started; a person who never claimed them is neither.
  started AS (
    SELECT DISTINCT ON (members.person_id)
      members.person_id,
      CASE credit_grant.source_surface WHEN 'mobile' THEN 'app' ELSE 'web' END AS joined_on
    FROM members
    JOIN public.credit_grants AS credit_grant ON credit_grant.user_id = members.user_id
    WHERE credit_grant.source_surface IN ('mobile', 'web')
    ORDER BY members.person_id, credit_grant.claimed_at, credit_grant.id
  ),
  -- Real money only, as the Revenue page counts it.
  orders AS (
    SELECT
      members.person_id,
      bool_or(money_order.outcome = 'paid') AS has_paid,
      bool_or(money_order.outcome = 'returned') AS was_refunded,
      bool_or(money_order.outcome = 'unpaid') AS has_unpaid
    FROM members
    JOIN public.admin_money_orders() AS money_order ON money_order.user_id = members.user_id
    GROUP BY members.person_id
  ),
  -- Open reports about the person or anything of theirs. A report about a
  -- creation, comment or template names the thing, not the person.
  reports AS (
    SELECT target.person_id, count(*) AS total
    FROM (
      SELECT members.person_id
      FROM public.moderation_reports AS report
      LEFT JOIN public.generations AS generation ON generation.id = report.generation_id
      LEFT JOIN public.post_comments AS comment ON comment.id = report.comment_id
      LEFT JOIN public.templates AS template ON template.id = report.template_id
      JOIN members ON members.user_id = coalesce(
        report.reported_user_id, generation.user_id, comment.user_id, template.creator_user_id
      )
      WHERE report.status IN ('open', 'reviewing')
      UNION ALL
      SELECT members.person_id
      FROM public.post_reports AS report
      JOIN public.posts AS post ON post.id = report.post_id
      JOIN members ON members.user_id = post.user_id
      WHERE report.status = 'open'
    ) AS target
    GROUP BY target.person_id
  ),
  people AS (
    SELECT
      matched.id,
      matched.username,
      matched.display_name,
      matched.avatar_url,
      matched.email,
      matched.credits,
      matched.promotional_credits,
      matched.created_at,
      matched.is_guest,
      matched.merged_into_user_id,
      matched.is_suspended,
      started.joined_on,
      coalesce(orders.has_paid, false) AS has_paid,
      coalesce(orders.was_refunded, false) AS was_refunded,
      coalesce(orders.has_unpaid, false) AS has_unpaid,
      coalesce(made.total, 0) AS generation_count,
      coalesce(made.failed, 0) AS failed_generation_count,
      coalesce(posted.public_total, 0) AS public_post_count,
      coalesce(made.spent, 0) + coalesce(deleted.spent, 0) AS creation_credits_spent,
      coalesce(reports.total, 0) AS open_report_count,
      coalesce(deleted.total, 0) AS deleted_generation_count,
      greatest(
        matched.created_at, matched.last_sign_in_at, sessions.last_at, made.last_at, posted.last_at
      ) AS last_active_at
    FROM matched
    LEFT JOIN made ON made.person_id = matched.id
    LEFT JOIN deleted ON deleted.person_id = matched.id
    LEFT JOIN posted ON posted.person_id = matched.id
    LEFT JOIN sessions ON sessions.person_id = matched.id
    LEFT JOIN started ON started.person_id = matched.id
    LEFT JOIN orders ON orders.person_id = matched.id
    LEFT JOIN reports ON reports.person_id = matched.id
  )
  SELECT
    people.id,
    people.username,
    people.display_name,
    people.avatar_url,
    people.email,
    people.credits,
    people.promotional_credits,
    people.created_at,
    people.is_guest,
    people.merged_into_user_id,
    people.is_suspended,
    people.joined_on,
    people.has_paid,
    people.generation_count,
    people.failed_generation_count,
    people.public_post_count,
    people.creation_credits_spent,
    people.open_report_count,
    people.last_active_at,
    count(*) OVER () AS total_count
  FROM people
  WHERE (p_joined_on IS NULL OR people.joined_on = p_joined_on)
    AND (p_money IS DISTINCT FROM 'paid' OR people.has_paid)
    -- Whoever was given their money back did pay, though nothing they bought stands.
    AND (p_money IS NULL OR p_money NOT IN ('never_paid', 'unpaid_checkout') OR NOT (people.has_paid OR people.was_refunded))
    AND (p_money IS DISTINCT FROM 'unpaid_checkout' OR people.has_unpaid)
    AND (p_state IS DISTINCT FROM 'reported' OR people.open_report_count > 0)
    AND (
      p_activity IS NULL
      OR (p_activity = 'made' AND people.generation_count + people.deleted_generation_count > 0)
      OR (p_activity = 'none' AND people.generation_count + people.deleted_generation_count = 0)
      OR (p_activity = 'posted' AND people.public_post_count > 0)
      OR (p_activity = 'only_failed' AND people.generation_count > 0
        AND people.failed_generation_count = people.generation_count
        AND people.deleted_generation_count = 0)
    )
  ORDER BY
    CASE p_sort
      WHEN 'generations' THEN people.generation_count
      WHEN 'posts' THEN people.public_post_count
      WHEN 'spent' THEN people.creation_credits_spent
      WHEN 'credits' THEN people.credits
    END DESC NULLS LAST,
    CASE WHEN p_sort = 'active' THEN people.last_active_at END DESC NULLS LAST,
    people.created_at DESC,
    people.id DESC
  LIMIT v_limit
  OFFSET v_offset;
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_list_users(text, text, text, text, text, text, timestamp with time zone, text, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_users(text, text, text, text, text, text, timestamp with time zone, text, integer, integer)
  TO service_role;

-- ─── The Generations page can leave ours out ────────────────────────────────

-- Both keep the arguments the live build calls them by; the new one has a default.
-- They ask which accounts are ours once, where admin_is_own asks for every row.
DROP FUNCTION public.admin_generation_model_counts(timestamp with time zone, uuid[]);
CREATE FUNCTION public.admin_generation_model_counts(
  p_since timestamp with time zone DEFAULT NULL,
  p_user_ids uuid[] DEFAULT NULL,
  p_without_own boolean DEFAULT false
)
RETURNS TABLE (model text, total bigint, failed bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT
    generation.model,
    count(*) AS total,
    count(*) FILTER (WHERE generation.status = 'failed') AS failed
  FROM public.generations AS generation
  LEFT JOIN public.profiles AS profile ON profile.id = generation.user_id
  WHERE (p_since IS NULL OR generation.created_at >= p_since)
    AND (p_user_ids IS NULL OR generation.user_id = ANY (p_user_ids))
    AND (
      NOT p_without_own
      OR (coalesce(profile.merged_into_user_id, profile.id) IN (SELECT own.user_id FROM public.admin_list_own_accounts() AS own)) IS NOT TRUE
    )
  GROUP BY generation.model
  ORDER BY count(*) DESC, generation.model;
$function$;

REVOKE ALL ON FUNCTION public.admin_generation_model_counts(timestamp with time zone, uuid[], boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_generation_model_counts(timestamp with time zone, uuid[], boolean) TO service_role;

DROP FUNCTION public.admin_generation_failure_groups(timestamp with time zone, integer);
CREATE FUNCTION public.admin_generation_failure_groups(
  p_since timestamp with time zone DEFAULT NULL,
  p_limit integer DEFAULT 12,
  p_without_own boolean DEFAULT false
)
RETURNS TABLE (
  model text,
  reason text,
  failed bigint,
  people bigint,
  last_failed_at timestamp with time zone,
  total_groups bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT
    failure.model,
    failure.reason,
    count(*) AS failed,
    count(DISTINCT failure.person_id) AS people,
    max(failure.created_at) AS last_failed_at,
    count(*) OVER () AS total_groups
  FROM (
    SELECT
      generation.model,
      public.admin_failure_reason(generation) AS reason,
      coalesce(profile.merged_into_user_id, generation.user_id) AS person_id,
      generation.created_at
    FROM public.generations AS generation
    LEFT JOIN public.profiles AS profile ON profile.id = generation.user_id
    WHERE generation.status = 'failed'
      AND (p_since IS NULL OR generation.created_at >= p_since)
      AND (
        NOT p_without_own
        OR (coalesce(profile.merged_into_user_id, profile.id) IN (SELECT own.user_id FROM public.admin_list_own_accounts() AS own)) IS NOT TRUE
      )
  ) AS failure
  GROUP BY failure.model, failure.reason
  ORDER BY count(*) DESC, max(failure.created_at) DESC, failure.model, failure.reason
  LIMIT least(greatest(coalesce(p_limit, 12), 1), 50);
$function$;

REVOKE ALL ON FUNCTION public.admin_generation_failure_groups(timestamp with time zone, integer, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_generation_failure_groups(timestamp with time zone, integer, boolean) TO service_role;

-- ─── Insights ───────────────────────────────────────────────────────────────

-- What happened between two moments, by India day, and the same figures for the
-- span of equal length before it. A row without a day is its span's total: people
-- are counted once in it, so the days do not add up to it.
--
-- Somebody was active when they opened the app or the site, made or posted
-- something, or commented. Opening is recorded since app_opened (migration
-- 20261206164031), so before that only the rest counts.
CREATE FUNCTION public.admin_insights(
  p_since timestamp with time zone,
  p_until timestamp with time zone DEFAULT now(),
  p_include_own boolean DEFAULT false
)
RETURNS TABLE (
  is_previous boolean,
  day date,
  new_accounts bigint,
  new_accounts_app bigint,
  new_accounts_web bigint,
  active_accounts bigint,
  makers bigint,
  creations bigint,
  failed_creations bigint,
  credits_spent bigint,
  posters bigint,
  public_posts bigint,
  web_checkouts bigint,
  web_checkouts_paid bigint,
  app_purchases bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  WITH people AS (
    SELECT
      profile.id AS user_id,
      coalesce(profile.merged_into_user_id, profile.id) AS person_id,
      profile.created_at,
      NOT coalesce(account.is_anonymous, false) AS is_account
    FROM public.profiles AS profile
    -- The person's own sign-in, so a linked guest's work counts for an account.
    JOIN auth.users AS account ON account.id = coalesce(profile.merged_into_user_id, profile.id)
    WHERE p_include_own
      OR coalesce(profile.merged_into_user_id, profile.id) NOT IN (SELECT own.user_id FROM public.admin_list_own_accounts() AS own)
  ),
  -- Where the welcome credits were claimed is where a person started, as on the Users page.
  started AS (
    SELECT DISTINCT ON (people.person_id)
      people.person_id,
      credit_grant.source_surface
    FROM people
    JOIN public.credit_grants AS credit_grant ON credit_grant.user_id = people.user_id
    WHERE credit_grant.source_surface IN ('mobile', 'web')
    ORDER BY people.person_id, credit_grant.claimed_at, credit_grant.id
  ),
  happened AS (
    SELECT 'joined' AS what, people.person_id, true AS is_account, people.created_at AS at,
      started.source_surface AS detail, 0 AS credits
    FROM people
    LEFT JOIN started ON started.person_id = people.person_id
    WHERE people.is_account AND people.user_id = people.person_id
    UNION ALL
    SELECT 'made', people.person_id, people.is_account, generation.created_at, generation.status,
      CASE WHEN generation.cost > 0 AND NOT coalesce(generation.refunded, false) THEN generation.cost ELSE 0 END
    FROM public.generations AS generation
    JOIN people ON people.user_id = generation.user_id
    UNION ALL
    -- A creation its maker deleted was still made, and paid for.
    SELECT 'made', people.person_id, people.is_account, coalesce(audit.generation_created_at, audit.deleted_at), audit.status,
      CASE WHEN audit.refunded THEN 0 ELSE audit.cost END
    FROM public.generation_spend_audits AS audit
    JOIN people ON people.user_id = audit.user_id
    UNION ALL
    SELECT 'opened', people.person_id, people.is_account, event.created_at, NULL, 0
    FROM public.onboarding_events AS event
    JOIN people ON people.user_id = event.user_id
    WHERE event.event_name = 'app_opened'
      AND event.created_at >= p_since - (p_until - p_since)
    UNION ALL
    SELECT CASE
        WHEN post.visibility = 'public' AND post.review_status = 'visible'
          AND post.archived_at IS NULL AND post.tombstoned_at IS NULL THEN 'posted'
        ELSE 'kept a post'
      END, people.person_id, people.is_account, post.created_at, NULL, 0
    FROM public.posts AS post
    JOIN people ON people.user_id = post.user_id
    UNION ALL
    SELECT 'commented', people.person_id, people.is_account, comment.created_at, NULL, 0
    FROM public.post_comments AS comment
    JOIN people ON people.user_id = comment.user_id
    UNION ALL
    -- An order for credits, or an app purchase, stays when its buyer deletes the account
    -- and names nobody: it counts as money, as on the Revenue page, and as no person.
    -- (A recipe's or an asset's order goes with the account.)
    SELECT CASE WHEN money_order.on_app THEN 'bought in the app' ELSE 'opened a checkout' END,
      people.person_id, coalesce(people.is_account, false), money_order.created_at, money_order.outcome, 0
    FROM public.admin_money_orders() AS money_order
    LEFT JOIN people ON people.user_id = money_order.user_id
    WHERE people.user_id IS NOT NULL OR money_order.user_id IS NULL
  ),
  placed AS (
    SELECT
      happened.*,
      happened.at < p_since AS is_previous,
      (happened.at AT TIME ZONE 'Asia/Kolkata')::date AS day
    FROM happened
    WHERE happened.at >= p_since - (p_until - p_since)
      AND happened.at < p_until
  )
  SELECT
    placed.is_previous,
    placed.day,
    count(*) FILTER (WHERE placed.what = 'joined'),
    count(*) FILTER (WHERE placed.what = 'joined' AND placed.detail = 'mobile'),
    count(*) FILTER (WHERE placed.what = 'joined' AND placed.detail = 'web'),
    count(DISTINCT placed.person_id) FILTER (
      WHERE placed.is_account AND placed.what IN ('opened', 'made', 'posted', 'kept a post', 'commented')
    ),
    count(DISTINCT placed.person_id) FILTER (WHERE placed.what = 'made'),
    count(*) FILTER (WHERE placed.what = 'made'),
    count(*) FILTER (WHERE placed.what = 'made' AND placed.detail = 'failed'),
    coalesce(sum(placed.credits), 0)::bigint,
    count(DISTINCT placed.person_id) FILTER (WHERE placed.what = 'posted'),
    count(*) FILTER (WHERE placed.what = 'posted'),
    count(*) FILTER (WHERE placed.what = 'opened a checkout'),
    count(*) FILTER (WHERE placed.what = 'opened a checkout' AND placed.detail = 'paid'),
    count(*) FILTER (WHERE placed.what = 'bought in the app' AND placed.detail = 'paid')
  FROM placed
  GROUP BY GROUPING SETS ((placed.is_previous), (placed.is_previous, placed.day))
  HAVING grouping(placed.day) = 1 OR NOT placed.is_previous
  ORDER BY placed.is_previous, placed.day NULLS FIRST;
$function$;

REVOKE ALL ON FUNCTION public.admin_insights(timestamp with time zone, timestamp with time zone, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_insights(timestamp with time zone, timestamp with time zone, boolean) TO service_role;

-- How far the accounts that joined in a span have got so far: made something, got
-- one back, posted it, opened a checkout, paid. And how many came back on a later
-- day, out of those who have had one.
CREATE FUNCTION public.admin_new_account_steps(
  p_since timestamp with time zone,
  p_until timestamp with time zone DEFAULT now(),
  p_include_own boolean DEFAULT false
)
RETURNS TABLE (
  joined bigint,
  made bigint,
  got_one bigint,
  posted bigint,
  opened_checkout bigint,
  paid bigint,
  had_later_day bigint,
  came_back bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  WITH newcomers AS (
    SELECT
      profile.id AS person_id,
      (profile.created_at AT TIME ZONE 'Asia/Kolkata')::date AS joined_day
    FROM public.profiles AS profile
    JOIN auth.users AS account ON account.id = profile.id
    WHERE NOT coalesce(account.is_anonymous, false)
      AND profile.merged_into_user_id IS NULL
      AND profile.created_at >= p_since
      AND profile.created_at < p_until
      AND (p_include_own OR profile.id NOT IN (SELECT own.user_id FROM public.admin_list_own_accounts() AS own))
  ),
  members AS (
    SELECT newcomers.person_id, newcomers.joined_day, newcomers.person_id AS user_id FROM newcomers
    UNION ALL
    SELECT newcomers.person_id, newcomers.joined_day, guest.id
    FROM newcomers
    JOIN public.profiles AS guest ON guest.merged_into_user_id = newcomers.person_id
  ),
  did AS (
    SELECT members.person_id, members.joined_day, 'made' AS what, generation.status AS detail, generation.created_at AS at
    FROM members
    JOIN public.generations AS generation ON generation.user_id = members.user_id
    UNION ALL
    SELECT members.person_id, members.joined_day, 'made', audit.status, coalesce(audit.generation_created_at, audit.deleted_at)
    FROM members
    JOIN public.generation_spend_audits AS audit ON audit.user_id = members.user_id
    UNION ALL
    SELECT members.person_id, members.joined_day, CASE
        WHEN post.visibility = 'public' AND post.review_status = 'visible'
          AND post.archived_at IS NULL AND post.tombstoned_at IS NULL THEN 'posted'
        ELSE 'kept a post'
      END, NULL, post.created_at
    FROM members
    JOIN public.posts AS post ON post.user_id = members.user_id
    UNION ALL
    SELECT members.person_id, members.joined_day, 'opened', NULL, event.created_at
    FROM members
    JOIN public.onboarding_events AS event ON event.user_id = members.user_id
    WHERE event.event_name = 'app_opened'
    UNION ALL
    SELECT members.person_id, members.joined_day, 'commented', NULL, comment.created_at
    FROM members
    JOIN public.post_comments AS comment ON comment.user_id = members.user_id
    UNION ALL
    SELECT members.person_id, members.joined_day, 'ordered', money_order.outcome, money_order.created_at
    FROM members
    JOIN public.admin_money_orders() AS money_order ON money_order.user_id = members.user_id
  ),
  reached AS (
    SELECT
      did.person_id,
      bool_or(did.what = 'made') AS made,
      bool_or(did.what = 'made' AND did.detail IN ('succeeded', 'completed')) AS got_one,
      bool_or(did.what = 'posted') AS posted,
      bool_or(did.what = 'ordered') AS opened_checkout,
      bool_or(did.what = 'ordered' AND did.detail = 'paid') AS paid,
      bool_or((did.at AT TIME ZONE 'Asia/Kolkata')::date > did.joined_day) AS came_back
    FROM did
    GROUP BY did.person_id
  )
  SELECT
    count(*),
    count(*) FILTER (WHERE reached.made),
    count(*) FILTER (WHERE reached.got_one),
    count(*) FILTER (WHERE reached.posted),
    count(*) FILTER (WHERE reached.opened_checkout),
    count(*) FILTER (WHERE reached.paid),
    count(*) FILTER (WHERE newcomers.joined_day < (p_until AT TIME ZONE 'Asia/Kolkata')::date),
    count(*) FILTER (WHERE reached.came_back)
  FROM newcomers
  LEFT JOIN reached ON reached.person_id = newcomers.person_id;
$function$;

REVOKE ALL ON FUNCTION public.admin_new_account_steps(timestamp with time zone, timestamp with time zone, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_new_account_steps(timestamp with time zone, timestamp with time zone, boolean) TO service_role;

-- Which models ran, for how many people, how often they failed, what they cost and
-- how long a finished run took. Runs that are still there, as the Generations page
-- lists them, so its count for a model is this one.
CREATE FUNCTION public.admin_model_usage(
  p_since timestamp with time zone,
  p_until timestamp with time zone DEFAULT now(),
  p_include_own boolean DEFAULT false
)
RETURNS TABLE (
  model text,
  runs bigint,
  failed bigint,
  people bigint,
  credits_spent bigint,
  typical_seconds double precision,
  runs_before bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT
    generation.model,
    count(*) FILTER (WHERE generation.created_at >= p_since),
    count(*) FILTER (WHERE generation.created_at >= p_since AND generation.status = 'failed'),
    count(DISTINCT coalesce(profile.merged_into_user_id, generation.user_id)) FILTER (WHERE generation.created_at >= p_since),
    coalesce(sum(generation.cost) FILTER (
      WHERE generation.created_at >= p_since AND generation.cost > 0 AND NOT coalesce(generation.refunded, false)
    ), 0)::bigint,
    percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM generation.completed_at - generation.created_at)) FILTER (
      WHERE generation.created_at >= p_since
        AND generation.status IN ('succeeded', 'completed')
        AND generation.completed_at > generation.created_at
    ),
    count(*) FILTER (WHERE generation.created_at < p_since)
  FROM public.generations AS generation
  LEFT JOIN public.profiles AS profile ON profile.id = generation.user_id
  WHERE generation.created_at >= p_since - (p_until - p_since)
    AND generation.created_at < p_until
    AND (
      p_include_own
      OR (coalesce(profile.merged_into_user_id, profile.id) IN (SELECT own.user_id FROM public.admin_list_own_accounts() AS own)) IS NOT TRUE
    )
  GROUP BY generation.model
  HAVING count(*) FILTER (WHERE generation.created_at >= p_since) > 0
  ORDER BY 2 DESC, generation.model;
$function$;

REVOKE ALL ON FUNCTION public.admin_model_usage(timestamp with time zone, timestamp with time zone, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_model_usage(timestamp with time zone, timestamp with time zone, boolean) TO service_role;

-- What people use besides making something, by how many of them. One nobody used is
-- a row all the same: that is the one worth seeing.
CREATE FUNCTION public.admin_feature_usage(
  p_since timestamp with time zone,
  p_until timestamp with time zone DEFAULT now(),
  p_include_own boolean DEFAULT false
)
RETURNS TABLE (feature text, people bigint, uses bigint, uses_before bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  WITH features (feature) AS (
    VALUES ('templates'), ('studios'), ('enhance'), ('workflows'), ('layouts'), ('remixes'), ('recipes'),
      ('comments'), ('saves'), ('follows'), ('shares'), ('invites'), ('agents'), ('support')
  ),
  used AS (
    -- A canvas template writes its run as its form opens, so only one that was
    -- started is a use. A one-tap template's run is the creation itself.
    SELECT 'templates' AS feature, run.user_id, run.created_at AS at FROM public.template_runs AS run
    WHERE NOT run.is_test
      AND EXISTS (SELECT 1 FROM public.template_run_steps AS step WHERE step.run_id = run.id AND step.started_at IS NOT NULL)
    UNION ALL
    SELECT 'templates', generation.user_id, generation.created_at FROM public.generations AS generation
    WHERE generation.preset_version_id IS NOT NULL
    UNION ALL
    SELECT 'studios', run.user_id, run.created_at FROM public.anime_studio_runs AS run
    UNION ALL
    -- A studio run pays its writer under Enhance's name, and is counted above.
    SELECT 'enhance', usage.user_id, usage.created_at FROM public.ai_usage_events AS usage
    WHERE usage.feature = 'prompt_enhancement' AND usage.status = 'succeeded'
      AND usage.id::text NOT IN (
        SELECT run.writer_charge ->> 'eventId' FROM public.anime_studio_runs AS run
        WHERE run.writer_charge ->> 'eventId' IS NOT NULL
      )
    UNION ALL
    SELECT 'workflows', run.user_id, run.created_at FROM public.workflow_canvas_runs AS run
    UNION ALL
    SELECT 'layouts', project.user_id, project.created_at FROM public.layout_projects AS project
    UNION ALL
    SELECT 'remixes', remix.actor_user_id, remix.completed_at FROM public.completed_post_remixes AS remix
    UNION ALL
    SELECT 'recipes', purchase.buyer_user_id, purchase.created_at FROM public.post_resource_bundle_orders AS purchase
    WHERE purchase.status = 'paid'
    UNION ALL
    SELECT 'comments', comment.user_id, comment.created_at FROM public.post_comments AS comment
    UNION ALL
    SELECT 'saves', save.user_id, save.created_at FROM public.post_saves AS save
    UNION ALL
    SELECT 'follows', follow.follower_id, follow.created_at FROM public.follows AS follow
    UNION ALL
    SELECT 'shares', share.actor_user_id, share.created_at FROM public.post_share_events AS share
    WHERE share.event_type = 'share_click'
    UNION ALL
    SELECT 'invites', referral.inviter_user_id, referral.attributed_at FROM public.referral_attributions AS referral
    UNION ALL
    SELECT 'agents', call.user_id, call.created_at FROM public.agent_tool_calls AS call
    UNION ALL
    SELECT 'support', conversation.user_id, message.created_at
    FROM public.support_messages AS message
    JOIN public.support_conversations AS conversation ON conversation.id = message.conversation_id
    WHERE message.author = 'user'
  ),
  counted AS (
    SELECT
      used.feature,
      coalesce(profile.merged_into_user_id, profile.id) AS person_id,
      used.at < p_since AS is_previous
    FROM used
    LEFT JOIN public.profiles AS profile ON profile.id = used.user_id
    WHERE used.at >= p_since - (p_until - p_since)
      AND used.at < p_until
      AND (
        -- A use that is nobody's: a share by somebody not signed in, and the comments,
        -- shares and invites a deleted account leaves behind.
        used.user_id IS NULL
        OR p_include_own
        OR coalesce(profile.merged_into_user_id, profile.id) NOT IN (SELECT own.user_id FROM public.admin_list_own_accounts() AS own)
      )
  )
  SELECT
    features.feature,
    count(DISTINCT counted.person_id) FILTER (WHERE NOT counted.is_previous),
    count(*) FILTER (WHERE NOT counted.is_previous),
    count(*) FILTER (WHERE counted.is_previous)
  FROM features
  LEFT JOIN counted ON counted.feature = features.feature
  GROUP BY features.feature
  ORDER BY 2 DESC, 3 DESC, features.feature;
$function$;

REVOKE ALL ON FUNCTION public.admin_feature_usage(timestamp with time zone, timestamp with time zone, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_feature_usage(timestamp with time zone, timestamp with time zone, boolean) TO service_role;

-- ─── Errors the app reported ────────────────────────────────────────────────

-- The words a fault goes by: the same sentence whatever ids and numbers are in it.
-- admin_failure_reason said this for a generation's error; an app error wants it too.
CREATE FUNCTION public.admin_message_shape(p_message text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $function$
  SELECT left(
    regexp_replace(
      regexp_replace(
        coalesce(p_message, ''),
        '[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}', '[id]', 'g'
      ),
      '[0-9]+', '[n]', 'g'
    ),
    200
  );
$function$;

REVOKE ALL ON FUNCTION public.admin_message_shape(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_message_shape(text) TO service_role;

CREATE OR REPLACE FUNCTION public.admin_failure_reason(generation public.generations)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $function$
  SELECT public.admin_message_shape(generation.error_message);
$function$;

-- What the app reported since a moment (public.mobile_client_errors keeps 30 days),
-- one row per fault, with the latest report's details to look into it with.
CREATE FUNCTION public.admin_app_error_groups(
  p_since timestamp with time zone DEFAULT NULL,
  p_limit integer DEFAULT 20
)
RETURNS TABLE (
  message text,
  reports bigint,
  people bigint,
  crashed boolean,
  platforms text[],
  last_version text,
  last_route text,
  last_message text,
  last_stack text,
  last_seen_at timestamp with time zone,
  total_groups bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  SELECT
    report.shape,
    count(*),
    count(DISTINCT coalesce(profile.merged_into_user_id, report.user_id)),
    bool_or(report.fatal),
    array_agg(DISTINCT report.platform ORDER BY report.platform),
    (array_agg(report.app_version ORDER BY report.created_at DESC, report.id))[1],
    (array_agg(report.route ORDER BY report.created_at DESC, report.id))[1],
    (array_agg(report.message ORDER BY report.created_at DESC, report.id))[1],
    (array_agg(coalesce(report.stack, report.component_stack) ORDER BY report.created_at DESC, report.id))[1],
    max(report.created_at),
    count(*) OVER ()
  FROM (
    SELECT client_error.*, public.admin_message_shape(client_error.message) AS shape
    FROM public.mobile_client_errors AS client_error
    WHERE p_since IS NULL OR client_error.created_at >= p_since
  ) AS report
  LEFT JOIN public.profiles AS profile ON profile.id = report.user_id
  GROUP BY report.shape
  ORDER BY bool_or(report.fatal) DESC, count(*) DESC, max(report.created_at) DESC, report.shape
  LIMIT least(greatest(coalesce(p_limit, 20), 1), 50);
$function$;

REVOKE ALL ON FUNCTION public.admin_app_error_groups(timestamp with time zone, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_app_error_groups(timestamp with time zone, integer) TO service_role;

-- ─── Why a job's last run was skipped ───────────────────────────────────────

-- "Skipped" alone reads the same for a job with nothing to do and for one that
-- never gets its turn. The body is 20261006190707's with that one column more; a
-- new column needs a new function, and a caller that does not read it is not hurt.
DROP FUNCTION public.admin_job_run_summary(timestamp with time zone);
CREATE FUNCTION public.admin_job_run_summary(p_since timestamp with time zone)
RETURNS TABLE (
  job_name text,
  last_status text,
  last_skip_reason text,
  last_run_at timestamp with time zone,
  run_count bigint,
  failure_count bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  WITH recent AS MATERIALIZED (
    SELECT run.id, run.job_name, run.status, run.skip_reason, run.started_at
    FROM public.backend_job_runs AS run
    WHERE run.started_at >= p_since
  ), counts AS (
    SELECT recent.job_name, count(*) AS run_count,
      count(*) FILTER (WHERE recent.status = 'failed') AS failure_count
    FROM recent
    GROUP BY recent.job_name
  ), latest AS (
    SELECT DISTINCT ON (recent.job_name)
      recent.job_name, recent.status, recent.skip_reason, recent.started_at
    FROM recent
    ORDER BY recent.job_name, recent.started_at DESC, recent.id DESC
  )
  SELECT counts.job_name, latest.status, latest.skip_reason, latest.started_at, counts.run_count, counts.failure_count
  FROM counts
  JOIN latest USING (job_name)
  ORDER BY counts.job_name;
$function$;

REVOKE ALL ON FUNCTION public.admin_job_run_summary(timestamp with time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_job_run_summary(timestamp with time zone) TO service_role;

-- ─── An operator can keep a referral blocked ────────────────────────────────

-- The guard's own block was answered as `unchanged` when an operator blocked it
-- too, so agreeing with the guard left no trace and the referral waited for a look
-- for good. The body is 20261110070035's but for the one condition.
CREATE OR REPLACE FUNCTION public.set_referral_attribution_reward_state(
  p_attribution_id uuid,
  p_reward_state text,
  p_reason text,
  p_reviewer_id uuid
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_attribution public.referral_attributions%ROWTYPE;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
BEGIN
  IF p_attribution_id IS NULL OR p_reviewer_id IS NULL
     OR p_reward_state IS NULL OR p_reward_state NOT IN ('eligible', 'blocked') THEN
    RETURN jsonb_build_object('status', 'invalid', 'error', 'referral, state and reviewer are required');
  END IF;

  -- The trail is the only durable answer to "why did my friend's top-up pay
  -- nothing", so a decision without a reason is refused.
  IF v_reason IS NULL OR char_length(v_reason) < 3 OR char_length(v_reason) > 1000 THEN
    RETURN jsonb_build_object('status', 'invalid', 'error', 'a reason of 3 to 1000 characters is required');
  END IF;

  SELECT * INTO v_attribution
  FROM public.referral_attributions
  WHERE id = p_attribution_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  -- A double-submitted form lands here the second time. The guard's own block is
  -- nobody's decision yet, so blocking it is how an operator keeps it.
  IF v_attribution.reward_state = p_reward_state
     AND NOT (p_reward_state = 'blocked' AND v_attribution.reward_state_source = 'system') THEN
    RETURN jsonb_build_object('status', 'unchanged', 'reward_state', v_attribution.reward_state);
  END IF;

  UPDATE public.referral_attributions
  SET reward_state = p_reward_state,
      reward_state_reason = v_reason,
      reward_state_source = 'operator',
      reward_state_changed_at = now()
  WHERE id = p_attribution_id;

  INSERT INTO public.referral_review_events (attribution_id, action, source, reviewer_id, reason)
  VALUES (
    p_attribution_id,
    CASE WHEN p_reward_state = 'blocked' THEN 'block' ELSE 'unblock' END,
    'operator',
    p_reviewer_id,
    v_reason
  );

  RETURN jsonb_build_object('status', 'updated', 'reward_state', p_reward_state);
END;
$$;

REVOKE ALL ON FUNCTION public.set_referral_attribution_reward_state(uuid, text, text, uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_referral_attribution_reward_state(uuid, text, text, uuid)
  TO service_role;

RESET lock_timeout;
