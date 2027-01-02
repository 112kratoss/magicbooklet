-- A post's restore puts back what every hide since its last restore moved.
--
-- The fault (sixth review of PR 1156, finding 3; on main since 20260819030000).
-- A hide drafts the post's published recipe and unlists its marketplace
-- listing, and writes their ids on its audit row (drafted_bundle_ids,
-- unlisted_asset_ids). A second hide, on a post that is already hidden, finds
-- nothing on offer and writes two empty lists. The restore read the latest
-- hide alone, so after two hides it put nothing back: the post was on show
-- again with its recipe a draft and its listing unlisted, and nothing told the
-- operator or the creator. Run on a local database on 2026-12-23: hide, hide,
-- restore ended with the recipe 'draft'.
--
-- This file replaces apply_admin_post_moderation. The body is 20260819030000's
-- with four things changed, each marked "Changed" below, and nothing else:
--
--   1. What a restore puts back: the recipes and listings recorded by every
--      hide written after the post's last restore, or by every hide when the
--      post was never restored. As before, only a recipe that still reads
--      'draft' and a listing that still reads 'unlisted' is touched, and a
--      hide from before the last restore puts nothing back: a recipe the
--      creator drafted themselves after that restore stays a draft. Nothing is
--      put back after a take-down, because that restore is still refused above.
--
--   2. What the restore's own audit row records: the recipes and listings this
--      restore itself put back, so that from here on drafted_bundle_ids and
--      unlisted_asset_ids mean what the table says of them, "the paid surfaces
--      this action actually moved". It used to copy the latest hide's lists, whether
--      or not anything was put back. affected_bundle_count and
--      affected_asset_count in the answer are counted from the same lists, so
--      the console's "N paid surfaces moved with it" is now true of a restore.
--      No restore reads another restore's lists.
--
--   3. When an audit row says it was written: at the moment the function holds
--      the post's row lock, read from the clock, in place of the column's
--      default, which is the start of the transaction. "Since the last
--      restore" is read from created_at, so the rows of one post have to be in
--      the order their actions were applied. A transaction that began first
--      can be the second to get the lock, and its row would then read as the
--      earlier one; and every call inside one transaction (the pgTAP file)
--      shares one start. referral_partner_rates.created_at is written from
--      the clock for the same reason (20261216115516). posts.reviewed_at and
--      the updated_at columns keep the transaction's start, as before.
--
--   4. What the post may offer as it stands when it is restored. A post can
--      change while it is hidden: its creator archives it, deletes it (a sold
--      one stays as a private tombstone), removes its recipe or asks for the
--      account's deletion, and a post of several that comes out of the archive
--      comes back private. The restore asked nothing of this. A private post's
--      recipe, or one of an account being deleted, is refused by the recipe's
--      own write rules, which failed the whole restore and left the post
--      hidden for good; an archived post's recipe, a retired one, and the
--      listing of a post shared by link were put on offer. After two hides the
--      fault above had hidden all of that by putting nothing back, so change 1
--      alone would have spread it (max review of this file's PR, findings 1
--      and 2). A restore now puts back a recipe only on a public or link-only
--      post that is not archived, unless its creator retired it, and a listing
--      only on a public one that holds no retired recipe. Those are the states
--      sync_post_resource_bundle_exposure (20261203195625) asks for. Its
--      listing gate is not asked: a restore does not grade a recipe, as it
--      never did, so one the creator saved below the gate while the post was
--      hidden is on offer again on the post. A recipe nobody holds is deleted
--      when its creator removes it, not retired, and the listing then comes
--      back without it, as it stays active on a post that was never hidden.
--
--      The post itself comes back in every one of these states. One moment is
--      left: an account deletion asked for while the restore is running can
--      still fail it, and the same restore sent again goes through.
--
--      A recipe left a draft because the post was private or archived is
--      published by that same trigger when the post is public or link-only
--      again (a public one if it passes the listing gate), unless the post is
--      hidden again first: that hide finds a draft and records nothing. A
--      listing comes back with it only where the recipe has been sold, as
--      after any archive.
--
-- Unchanged: the arguments, the keys of the answer, SECURITY DEFINER, the
-- search path, who may call it, the table, the hide and the take-down, the
-- idempotency replay and every refusal.
--
-- Not repaired: a post that was hidden twice and restored before this file.
-- Its restore is already written, so its earlier hides now lie before the last
-- restore. Its creator publishes the recipe again from the post's editor.
--
-- Locks: none on a table (one function replaced, a catalog write). The two
-- lookups a restore makes are served by
-- admin_post_moderation_actions_post_created_idx (post_id, created_at DESC).

CREATE OR REPLACE FUNCTION public.apply_admin_post_moderation(
  p_post_id uuid,
  p_reviewer_id uuid,
  p_action text,
  p_reason text,
  p_idempotency_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_existing public.admin_post_moderation_actions%ROWTYPE;
  v_post public.posts%ROWTYPE;
  v_now timestamptz := timezone('utc'::text, now());
  -- Changed (3): this action's place in the post's history.
  v_recorded_at timestamptz;
  -- Changed (1): the post's last restore, when it has one.
  v_last_restore_at timestamptz;
  v_last_restore_id uuid;
  -- Changed (4): what the post may offer as it stands.
  v_may_offer boolean;
  v_may_list boolean;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_key text := btrim(coalesce(p_idempotency_key, ''));
  v_status_after text;
  v_drafted uuid[] := '{}'::uuid[];
  v_unlisted uuid[] := '{}'::uuid[];
  v_resolved_count integer := 0;
  v_open_reports integer := 0;
  v_media_revoked boolean := false;
  v_action_id uuid;
BEGIN
  IF p_post_id IS NULL OR p_reviewer_id IS NULL THEN
    RETURN jsonb_build_object('status', 'invalid', 'error', 'post and reviewer are required');
  END IF;

  IF p_action IS NULL OR p_action NOT IN ('hide', 'take_down', 'restore') THEN
    RETURN jsonb_build_object('status', 'invalid', 'error', 'unsupported moderation action');
  END IF;

  -- Mandatory rationale. The audit record is the only durable explanation of
  -- why content was removed, and an empty note makes an appeal unanswerable.
  IF char_length(v_reason) < 3 OR char_length(v_reason) > 1000 THEN
    RETURN jsonb_build_object('status', 'invalid', 'error', 'reason must be between 3 and 1000 characters');
  END IF;

  IF v_key = '' THEN
    RETURN jsonb_build_object('status', 'invalid', 'error', 'idempotency key is required');
  END IF;

  -- Replaying the same key returns the original outcome instead of applying a
  -- second action, so a retried request is safe.
  SELECT * INTO v_existing
  FROM public.admin_post_moderation_actions
  WHERE idempotency_key = v_key;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'status', 'already_applied',
      'action_id', v_existing.id,
      'post_id', v_existing.post_id,
      'action', v_existing.action,
      'post_review_status', v_existing.review_status_after,
      'media_revocation_required', v_existing.media_revocation_required,
      'resolved_report_count', v_existing.resolved_report_count
    );
  END IF;

  -- A real auth user is required so every decision has a durable operator id.
  PERFORM 1 FROM auth.users WHERE id = p_reviewer_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'invalid', 'error', 'reviewer not found');
  END IF;

  -- Serialize every decision for this post, matching the lock order
  -- `resolve_post_report_for_ops` takes, so a proactive action and a report
  -- resolution racing on the same post cannot deadlock or interleave.
  SELECT * INTO v_post
  FROM public.posts
  WHERE id = p_post_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  -- Changed (3). Read from the clock now that the post's lock is held, so the
  -- audit rows of one post are in the order their actions were applied. The
  -- restore below depends on that order.
  v_recorded_at := timezone('utc'::text, clock_timestamp());

  IF p_action IN ('hide', 'take_down') THEN
    v_status_after := 'hidden';
    v_media_revoked := (p_action = 'take_down');

    -- Deliberately not short-circuited when the post is already hidden:
    -- `hide` then `take_down` is the intended escalation path, and the second
    -- action must still record itself and still owe media revocation.
    UPDATE public.posts
    SET review_status = 'hidden',
        reviewed_at = v_now,
        reviewed_by = p_reviewer_id,
        updated_at = v_now
    WHERE id = p_post_id;

    WITH drafted AS (
      UPDATE public.post_resource_bundles
      SET status = 'draft',
          updated_at = v_now
      WHERE post_id = p_post_id
        AND status = 'published'
      RETURNING id
    )
    SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO v_drafted FROM drafted;

    WITH unlisted AS (
      UPDATE public.marketplace_assets
      SET status = 'unlisted',
          updated_at = v_now
      WHERE post_id = p_post_id
        AND status = 'active'
      RETURNING id
    )
    SELECT coalesce(array_agg(id), '{}'::uuid[]) INTO v_unlisted FROM unlisted;

    -- Only a take-down closes open reports, and deliberately so.
    --
    -- `hide` is provisional: the content is out of view, but the operator has
    -- not yet ruled on the report and the reporter is still owed a verdict, so
    -- the report stays in the queue.
    --
    -- This also keeps `post_reports.resolution_action = 'take_down'` meaning
    -- exactly one thing across the product: this post's public media was
    -- revoked. The `restore` branch below depends on that. When `hide` also
    -- wrote that value -- its only alternative, since the column's vocabulary
    -- is ('take_down', 'dismiss') -- hiding a *reported* post silently and
    -- permanently marked it unrestorable.
    IF p_action = 'take_down' THEN
      UPDATE public.post_reports
      SET status = 'reviewed',
          reviewed_at = v_now,
          reviewed_by = p_reviewer_id,
          resolution_action = 'take_down',
          resolution_note = v_reason,
          updated_at = v_now
      WHERE post_id = p_post_id
        AND status = 'open';

      GET DIAGNOSTICS v_resolved_count = ROW_COUNT;
    END IF;
  ELSE
    -- Restore. Refuse whenever this post's public media has already been
    -- destroyed, whether by this table's `take_down` or by a report resolution
    -- that ran the same revocation. Flipping `review_status` would otherwise
    -- return a post to the feed whose every media URL 404s.
    IF EXISTS (
      SELECT 1
      FROM public.admin_post_moderation_actions
      WHERE post_id = p_post_id
        AND media_revocation_required
      UNION ALL
      SELECT 1
      FROM public.post_reports
      WHERE post_id = p_post_id
        AND resolution_action = 'take_down'
    ) THEN
      RETURN jsonb_build_object(
        'status', 'not_restorable',
        'post_id', p_post_id,
        'error', 'this post had its public media revoked by a take-down and cannot be restored'
      );
    END IF;

    SELECT count(*) INTO v_open_reports
    FROM public.post_reports
    WHERE post_id = p_post_id
      AND status = 'open';

    -- A pending report flags the post rather than clearing it outright, which
    -- is the same rule the dismiss path in `resolve_post_report_for_ops` uses.
    v_status_after := CASE WHEN v_open_reports > 0 THEN 'flagged' ELSE 'visible' END;

    UPDATE public.posts
    SET review_status = v_status_after,
        reviewed_at = v_now,
        reviewed_by = p_reviewer_id,
        updated_at = v_now
    WHERE id = p_post_id;

    -- Changed (1). Reverse what every removal since the post's last restore
    -- moved, and nothing else. The latest removal alone is not enough: a hide
    -- of a post that is already hidden moved nothing and records nothing, and
    -- the hide before it is the one that holds the lists.
    SELECT restores.created_at, restores.id
    INTO v_last_restore_at, v_last_restore_id
    FROM public.admin_post_moderation_actions AS restores
    WHERE restores.post_id = p_post_id
      AND restores.action = 'restore'
    ORDER BY restores.created_at DESC, restores.id DESC
    LIMIT 1;

    -- Changed (4). A post that went private or into the archive while it was
    -- hidden offers nothing, nor does one whose account is being deleted (its
    -- recipe's own write rules would refuse, and the restore with them), and a
    -- listing needs a public post. The post's row is locked, so its visibility
    -- and its archive hold to the end of the transaction; an account deletion
    -- asked for after this read is not held back by that lock.
    v_may_offer := v_post.archived_at IS NULL
      AND v_post.visibility IN ('public', 'unlisted')
      AND NOT public.is_account_deletion_requested(v_post.user_id);
    v_may_list := v_may_offer AND v_post.visibility = 'public';

    -- Changed (2). What this restore itself puts back is what its own audit
    -- row records and what its answer counts.
    WITH republished AS (
      UPDATE public.post_resource_bundles AS bundles
      SET status = 'published',
          updated_at = v_now
      WHERE v_may_offer
        AND bundles.post_id = p_post_id
        AND bundles.status = 'draft'
        AND bundles.retired_at IS NULL
        AND bundles.id IN (
          SELECT unnest(removals.drafted_bundle_ids)
          FROM public.admin_post_moderation_actions AS removals
          WHERE removals.post_id = p_post_id
            AND removals.action IN ('hide', 'take_down')
            AND (
              v_last_restore_id IS NULL
              OR (removals.created_at, removals.id) > (v_last_restore_at, v_last_restore_id)
            )
        )
      RETURNING bundles.id
    )
    SELECT coalesce(array_agg(id ORDER BY id), '{}'::uuid[]) INTO v_drafted FROM republished;

    WITH relisted AS (
      UPDATE public.marketplace_assets AS assets
      SET status = 'active',
          updated_at = v_now
      WHERE v_may_list
        AND assets.post_id = p_post_id
        AND assets.status = 'unlisted'
        AND NOT EXISTS (
          SELECT 1
          FROM public.post_resource_bundles AS retired
          WHERE retired.post_id = p_post_id
            AND retired.retired_at IS NOT NULL
        )
        AND assets.id IN (
          SELECT unnest(removals.unlisted_asset_ids)
          FROM public.admin_post_moderation_actions AS removals
          WHERE removals.post_id = p_post_id
            AND removals.action IN ('hide', 'take_down')
            AND (
              v_last_restore_id IS NULL
              OR (removals.created_at, removals.id) > (v_last_restore_at, v_last_restore_id)
            )
        )
      RETURNING assets.id
    )
    SELECT coalesce(array_agg(id ORDER BY id), '{}'::uuid[]) INTO v_unlisted FROM relisted;
  END IF;

  INSERT INTO public.admin_post_moderation_actions (
    post_id,
    reviewer_id,
    action,
    reason,
    review_status_before,
    review_status_after,
    media_revocation_required,
    drafted_bundle_ids,
    unlisted_asset_ids,
    resolved_report_count,
    idempotency_key,
    created_at
  ) VALUES (
    p_post_id,
    p_reviewer_id,
    p_action,
    v_reason,
    v_post.review_status,
    v_status_after,
    v_media_revoked,
    v_drafted,
    v_unlisted,
    v_resolved_count,
    v_key,
    -- Changed (3).
    v_recorded_at
  )
  RETURNING id INTO v_action_id;

  RETURN jsonb_build_object(
    'status', 'applied',
    'action_id', v_action_id,
    'post_id', p_post_id,
    'action', p_action,
    'post_review_status', v_status_after,
    'post_review_status_before', v_post.review_status,
    'media_revocation_required', v_media_revoked,
    'resolved_report_count', v_resolved_count,
    'affected_bundle_count', coalesce(array_length(v_drafted, 1), 0),
    'affected_asset_count', coalesce(array_length(v_unlisted, 1), 0)
  );
END;
$$;

-- CREATE OR REPLACE keeps the function's grants. Stated again so this file
-- reads whole: the service role alone may call it.
REVOKE ALL ON FUNCTION public.apply_admin_post_moderation(uuid, uuid, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.apply_admin_post_moderation(uuid, uuid, text, text, text)
  TO service_role;
