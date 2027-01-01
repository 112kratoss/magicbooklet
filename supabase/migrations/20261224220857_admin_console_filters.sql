-- The admin console's filters (owner, 2026-12-25: "more filters to the users,
-- to see generations, posts and so on").
--
-- 1. admin_list_users: the Users list with what each person has done, so it can
--    be narrowed and sorted by it. admin_search_users (20261114050722) stays for
--    the build that is live while this one deploys.
-- 2. admin_on_show: whether everyone can see a post or a creation now. Anything
--    else the console keeps covered until it is asked for.
-- 3. admin_failure_reason, admin_generation_model_counts and
--    admin_generation_failure_groups: which models ran, and why runs failed,
--    for the Generations page.
-- 4. admin_media_views: one row each time an operator opens something that is
--    not on show.
--
-- admin_on_show and admin_failure_reason take a row of their table, so the Data
-- API reads each as a column of it, in a select and in a filter alike.
--
-- A guest who signs up is linked to the account (profiles.merged_into_user_id)
-- and the work done as a guest keeps the guest's user_id for good, so everything
-- counted here is counted over a person: the account and the guests linked to it.
-- Counting the account's own id alone left out whatever was made before sign-up.

CREATE FUNCTION public.admin_list_users(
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
  IF p_money IS NOT NULL AND p_money NOT IN ('paid', 'never_paid', 'low_credits') THEN
    RAISE EXCEPTION 'admin_list_users money must be paid, never_paid or low_credits' USING ERRCODE = '22023';
  END IF;
  IF p_state IS NOT NULL AND p_state NOT IN ('suspended', 'reported') THEN
    RAISE EXCEPTION 'admin_list_users state must be suspended or reported' USING ERRCODE = '22023';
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
  -- Real money only, as the Revenue page counts it: no test or sandbox purchase,
  -- no free or credit unlock, and the store's own row rather than its mirror.
  paid AS (
    SELECT members.person_id
    FROM members
    WHERE EXISTS (
        SELECT 1 FROM public.transactions AS purchase
        WHERE purchase.user_id = members.user_id
          AND purchase.status = 'success'
          AND purchase.amount > 0
          AND NOT purchase.is_test
          AND purchase.mobile_product_id IS NULL
      )
      OR EXISTS (
        SELECT 1 FROM public.mobile_store_transactions AS purchase
        WHERE purchase.user_id = members.user_id
          AND purchase.status = 'active'
          AND purchase.amount_subunits > 0
          AND purchase.provider <> 'sandbox'
      )
      OR EXISTS (
        SELECT 1 FROM public.post_resource_bundle_orders AS purchase
        WHERE purchase.buyer_user_id = members.user_id
          AND purchase.status = 'paid'
          AND purchase.amount_subunits > 0
          AND purchase.razorpay_order_id !~ '^(mobile_|credits_bundle_|credits_asset_)'
      )
      OR EXISTS (
        SELECT 1 FROM public.marketplace_orders AS purchase
        WHERE purchase.buyer_user_id = members.user_id
          AND purchase.status = 'paid'
          AND purchase.amount_subunits > 0
          AND purchase.razorpay_order_id !~ '^(mobile_|credits_bundle_|credits_asset_)'
      )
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
      paid.person_id IS NOT NULL AS has_paid,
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
    LEFT JOIN paid ON paid.person_id = matched.id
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
    AND (p_money IS DISTINCT FROM 'never_paid' OR NOT people.has_paid)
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

-- Whether everyone can see this post now, uncovered.
CREATE FUNCTION public.admin_on_show(post public.posts)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $function$
  SELECT post.visibility = 'public'
    AND post.review_status = 'visible'
    AND post.archived_at IS NULL
    AND post.tombstoned_at IS NULL
    AND post.is_nsfw IS NOT TRUE;
$function$;

REVOKE ALL ON FUNCTION public.admin_on_show(public.posts) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_on_show(public.posts) TO service_role;

-- Whether everyone can see this creation now: a post on show holds it, as its
-- own or as one of several. Read from the posts rather than from
-- generations.is_public, which stays true while a post is held for review and is
-- never true for a creation that only a post of several shows.
CREATE FUNCTION public.admin_on_show(generation public.generations)
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = pg_catalog, public
AS $function$
  SELECT generation.archived_at IS NULL
    AND generation.moderation_removed_at IS NULL
    AND (
      EXISTS (
        SELECT 1
        FROM public.posts AS post
        WHERE post.generation_id = generation.id
          AND public.admin_on_show(post)
      )
      OR EXISTS (
        SELECT 1
        FROM public.post_media AS item
        JOIN public.posts AS post ON post.id = item.post_id
        WHERE item.generation_id = generation.id
          AND public.admin_on_show(post)
      )
    );
$function$;

REVOKE ALL ON FUNCTION public.admin_on_show(public.generations) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_on_show(public.generations) TO service_role;

-- Every model that has run since a moment, for everyone or for one person's
-- identities, with how its runs ended: the model filter's choices, and what a
-- failure count is out of. Runs that recorded no model are the null one.
CREATE FUNCTION public.admin_generation_model_counts(
  p_since timestamp with time zone DEFAULT NULL,
  p_user_ids uuid[] DEFAULT NULL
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
  WHERE (p_since IS NULL OR generation.created_at >= p_since)
    AND (p_user_ids IS NULL OR generation.user_id = ANY (p_user_ids))
  GROUP BY generation.model
  ORDER BY count(*) DESC, generation.model;
$function$;

REVOKE ALL ON FUNCTION public.admin_generation_model_counts(timestamp with time zone, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_generation_model_counts(timestamp with time zone, uuid[]) TO service_role;

-- Why a run failed, in the words its group goes by. A provider writes a request
-- id or a size into the same sentence each time, so ids and numbers are replaced
-- by [id] and [n]. Empty when no reason was recorded. The groups are counted by
-- this and the console lists one group's runs by it, so the two always agree.
CREATE FUNCTION public.admin_failure_reason(generation public.generations)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = pg_catalog, public
AS $function$
  SELECT left(
    regexp_replace(
      regexp_replace(
        coalesce(generation.error_message, ''),
        '[0-9a-fA-F]{8}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{4}-?[0-9a-fA-F]{12}', '[id]', 'g'
      ),
      '[0-9]+', '[n]', 'g'
    ),
    200
  );
$function$;

REVOKE ALL ON FUNCTION public.admin_failure_reason(public.generations) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_failure_reason(public.generations) TO service_role;

-- Failed runs since a moment, by model and reason.
CREATE FUNCTION public.admin_generation_failure_groups(
  p_since timestamp with time zone DEFAULT NULL,
  p_limit integer DEFAULT 12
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
  ) AS failure
  GROUP BY failure.model, failure.reason
  ORDER BY count(*) DESC, max(failure.created_at) DESC, failure.model, failure.reason
  LIMIT least(greatest(coalesce(p_limit, 12), 1), 50);
$function$;

REVOKE ALL ON FUNCTION public.admin_generation_failure_groups(timestamp with time zone, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_generation_failure_groups(timestamp with time zone, integer) TO service_role;

-- One row each time an operator opens something that is not on show. The
-- thing itself is named without a foreign key, so deleting it leaves the record
-- that it was opened.
CREATE TABLE public.admin_media_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reviewer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT,
  subject_type text NOT NULL CHECK (subject_type IN ('generation', 'post')),
  subject_id uuid NOT NULL,
  owner_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamp with time zone NOT NULL DEFAULT timezone('utc'::text, now())
);

CREATE INDEX admin_media_views_created_idx ON public.admin_media_views (created_at DESC, id DESC);
CREATE INDEX admin_media_views_reviewer_idx ON public.admin_media_views (reviewer_id);
CREATE INDEX admin_media_views_owner_idx ON public.admin_media_views (owner_user_id) WHERE owner_user_id IS NOT NULL;

ALTER TABLE public.admin_media_views ENABLE ROW LEVEL SECURITY;

-- Append-only: a new table is born with every grant, UPDATE and DELETE included.
REVOKE ALL ON TABLE public.admin_media_views FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.admin_media_views TO service_role;

COMMENT ON TABLE public.admin_media_views IS
  'Each time an operator opened a creation or post that is not on show from /admin. Append-only.';
