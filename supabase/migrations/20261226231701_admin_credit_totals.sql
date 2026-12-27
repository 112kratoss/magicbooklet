-- The credits people hold, for the operator to weigh against the balance at Kie
-- that pays for spending them.
--
-- `profiles.credits` is the whole spendable balance (promotional credits are part
-- of it). A debt left by a refund counts as nothing: it does not shrink what
-- everyone else can spend.
--
-- `held_active` is the part with people last active since `p_active_since`, by the
-- Users list's own rule (admin_list_users.last_active_at): they joined, signed in,
-- opened the app, made or posted something. A guest linked to an account is that
-- account's person. The team's own accounts count: what they make is paid from the
-- same balance.
CREATE FUNCTION public.admin_credit_totals(p_active_since timestamp with time zone)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
  WITH held AS (
    SELECT coalesce(profile.merged_into_user_id, profile.id) AS person_id, sum(profile.credits) AS credits
    FROM public.profiles AS profile
    WHERE profile.credits > 0
    GROUP BY 1
  ),
  active AS (
    SELECT DISTINCT held.person_id
    FROM held
    JOIN public.profiles AS member ON coalesce(member.merged_into_user_id, member.id) = held.person_id
    JOIN auth.users AS account ON account.id = member.id
    WHERE member.created_at >= p_active_since
      OR account.last_sign_in_at >= p_active_since
      OR EXISTS (
        SELECT 1 FROM auth.sessions AS auth_session
        WHERE auth_session.user_id = member.id
          AND greatest(
            auth_session.created_at,
            auth_session.updated_at,
            auth_session.refreshed_at AT TIME ZONE 'UTC'
          ) >= p_active_since
      )
      OR EXISTS (
        SELECT 1 FROM public.generations AS generation
        WHERE generation.user_id = member.id AND generation.created_at >= p_active_since
      )
      OR EXISTS (
        SELECT 1 FROM public.posts AS post
        WHERE post.user_id = member.id AND post.created_at >= p_active_since
      )
  )
  SELECT jsonb_build_object(
    'held', coalesce(sum(held.credits), 0),
    'held_active', coalesce(sum(held.credits) FILTER (WHERE active.person_id IS NOT NULL), 0)
  )
  FROM held
  LEFT JOIN active ON active.person_id = held.person_id;
$function$;

REVOKE ALL ON FUNCTION public.admin_credit_totals(timestamp with time zone) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_credit_totals(timestamp with time zone) TO service_role;
