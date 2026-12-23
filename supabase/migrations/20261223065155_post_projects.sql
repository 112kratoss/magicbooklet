-- Projects (owner, 2026-12-23): a post of several creations made for a longer work. Up to 50 of
-- its creator's own creations, the shots, in play order, each with an optional title, under an
-- optional final cut: one uploaded picture or clip, the edit made from them.
--
-- A project is a post of several (20261222231551) in every other respect. Each shot is a
-- post_media row that names its creation and holds the post's own copy of the file, so its
-- previews, feed copies, public copies, remixes, moderation and deletion are what they were.
--
-- What changes:
--   - posts.is_project, for a profile's Projects filter;
--   - post_media.project_role and post_media.shot_title. The role is null on every other post's
--     rows, and it is what lets a row stand past the fifth place;
--   - the same room in post_resource_purchase_media. Every unlock copies the post's media rows
--     there, a free one too, and its own five-item check would have refused the unlock;
--   - save_post_project, the one writer of a project's rows;
--   - the order feed copies are made in (claim_media_rendition_repairs): a project's shots last.
--
-- Grants: posts, post_media and post_resource_purchase_media are service-layer tables
-- (20260726071722, 20260806130000). No client role holds a privilege on them and nothing is
-- granted on them here.

BEGIN;

-- Brief locks on tables the routes write: a pass holding one makes this wait at most five seconds.
SET LOCAL lock_timeout = '5s';

-- Safe to run twice, like every statement below: the file's own COMMIT can end the transaction
-- the release runs it in, so a history write that failed after it would send the file again.
ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS is_project boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN public.posts.is_project IS
  'A project: its media rows carry a project_role. Set by save_post_project and by nothing else.';

CREATE INDEX IF NOT EXISTS posts_user_projects_idx
  ON public.posts (user_id, created_at DESC)
  WHERE is_project;

ALTER TABLE public.post_media
  ADD COLUMN IF NOT EXISTS project_role text,
  ADD COLUMN IF NOT EXISTS shot_title text;

COMMENT ON COLUMN public.post_media.project_role IS
  'On a project: final_cut for the uploaded edit, shot for one of the creations it was made from. Null on every other post.';
COMMENT ON COLUMN public.post_media.shot_title IS
  'The name a project''s creator gave the shot. Null where none was given and on every other post.';

-- The checks are replaced by definition, not by name: the first ones were never named.
DO $$
DECLARE
  v_constraint record;
BEGIN
  FOR v_constraint IN
    SELECT conrelid::regclass AS table_name, conname
    FROM pg_catalog.pg_constraint
    WHERE contype = 'c'
      AND conrelid IN ('public.post_media'::regclass, 'public.post_resource_purchase_media'::regclass)
      AND pg_catalog.pg_get_constraintdef(oid) ~ '(sort_order|project_role|shot_title)'
  LOOP
    EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', v_constraint.table_name, v_constraint.conname);
  END LOOP;
END;
$$;

-- Five items a post, as before. A project's rows may stand past that; how many it holds is
-- save_post_project's to say, which parks the rows it reorders at 100 and up for a moment.
ALTER TABLE public.post_media
  ADD CONSTRAINT post_media_sort_order_check
    CHECK (sort_order >= 0 AND (sort_order < 5 OR (project_role IS NOT NULL AND sort_order < 200))),
  ADD CONSTRAINT post_media_project_role_check
    CHECK (project_role IS NULL OR project_role IN ('final_cut', 'shot')),
  ADD CONSTRAINT post_media_final_cut_is_uploaded_check
    CHECK (project_role IS DISTINCT FROM 'final_cut' OR generation_id IS NULL),
  ADD CONSTRAINT post_media_shot_title_check
    CHECK (shot_title IS NULL OR (project_role IS NOT DISTINCT FROM 'shot' AND char_length(shot_title) BETWEEN 1 AND 80));

ALTER TABLE public.post_resource_purchase_media
  ADD CONSTRAINT post_resource_purchase_media_sort_order_check
    CHECK (sort_order >= 0 AND sort_order <= 50);

-- Writes a project whole: its items in order, its cover, and the recipe and fields that go with
-- them, in one transaction under the post's row lock.
--
-- p_items is the project as it should stand, first to last. An item with an id is a row the
-- project already has: it keeps everything but its place and its title, so its preview, feed copy
-- and public copies stay. An item without one is new and carries the row's fields. A row left out
-- is deleted, and post_media_private_cleanup queues its files.
--
-- p_base_ids is what the editor last read. Another save in between makes this one refuse
-- (PROJECT_CHANGED) rather than drop a shot its creator never saw. Raised as a plain exception,
-- never as a serialization failure (40001): PostgREST repeats a call that raises one, without end.
--
-- p_only_while_private is for a save whose new shots were not read as a post on show is, because
-- the project was private: one opened up in the meantime refuses it the same way.
--
-- Answers the project's media ids as they now stand, in order: what the next save is based on.
CREATE OR REPLACE FUNCTION public.save_post_project(
  p_post_id uuid,
  p_owner_user_id uuid,
  p_items jsonb,
  p_base_ids uuid[] DEFAULT NULL,
  p_post_patch jsonb DEFAULT '{}'::jsonb,
  p_has_bundle boolean DEFAULT false,
  p_bundle jsonb DEFAULT NULL,
  p_only_while_private boolean DEFAULT false
)
RETURNS TABLE(post_id uuid, visibility text, bundle_id uuid, bundle_status text, media_ids uuid[])
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_result record;
  v_total integer;
  v_final_cuts integer;
  v_shots integer;
  v_kept integer;
  v_known integer;
  v_visibility text;
BEGIN
  SELECT project.visibility INTO v_visibility
  FROM public.posts AS project
  WHERE project.id = p_post_id
    AND project.user_id = p_owner_user_id
    AND project.generation_id IS NULL
    AND project.deleted_generation_id IS NULL
    AND project.tombstoned_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;
  IF p_only_while_private AND v_visibility <> 'private' THEN
    RAISE EXCEPTION 'PROJECT_CHANGED' USING ERRCODE = 'P0001';
  END IF;

  -- A new post has no rows yet. One whose rows have no role is another kind of post.
  IF EXISTS (
    SELECT 1 FROM public.post_media AS media
    WHERE media.post_id = p_post_id AND media.project_role IS NULL
  ) THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'A project''s items must be an array.' USING ERRCODE = '22023';
  END IF;

  SELECT
    count(*),
    count(*) FILTER (WHERE item->>'projectRole' = 'final_cut'),
    count(*) FILTER (WHERE item->>'projectRole' = 'shot')
  INTO v_total, v_final_cuts, v_shots
  FROM jsonb_array_elements(p_items) AS items(item);
  IF v_total <> v_final_cuts + v_shots
    OR v_final_cuts > 1
    OR (v_final_cuts = 1 AND p_items->0->>'projectRole' <> 'final_cut') THEN
    RAISE EXCEPTION 'A project is its shots, with at most one final cut before them.' USING ERRCODE = '22023';
  END IF;
  IF v_shots < 1 OR v_shots > 50 THEN
    RAISE EXCEPTION 'A project holds 1 to 50 shots.' USING ERRCODE = '22023';
  END IF;

  IF p_base_ids IS NOT NULL AND (
    EXISTS (SELECT 1 FROM public.post_media AS media WHERE media.post_id = p_post_id AND media.id <> ALL (p_base_ids))
    OR EXISTS (
      SELECT 1 FROM unnest(p_base_ids) AS base(id)
      WHERE NOT EXISTS (SELECT 1 FROM public.post_media AS media WHERE media.id = base.id AND media.post_id = p_post_id)
    )
  ) THEN
    RAISE EXCEPTION 'PROJECT_CHANGED' USING ERRCODE = 'P0001';
  END IF;

  SELECT count(DISTINCT item->>'id') FILTER (WHERE item ? 'id'), count(*) FILTER (WHERE item ? 'id')
  INTO v_known, v_kept
  FROM jsonb_array_elements(p_items) AS items(item);
  IF v_known <> v_kept OR v_kept <> (
    SELECT count(*)
    FROM jsonb_array_elements(p_items) AS items(item)
    JOIN public.post_media AS media
      ON media.id::text = item->>'id'
      AND media.post_id = p_post_id
      AND media.project_role = item->>'projectRole'
    WHERE item ? 'id'
  ) THEN
    RAISE EXCEPTION 'PROJECT_CHANGED' USING ERRCODE = 'P0001';
  END IF;

  -- A new file never takes the name of one the project has or had until now: recipes and unlocks
  -- point at a media key.
  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) AS items(item)
    JOIN public.post_media AS media ON media.post_id = p_post_id AND media.media_key = item->>'mediaKey'
    WHERE NOT item ? 'id'
  ) THEN
    RAISE EXCEPTION 'New project files must use a new media key.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_result
  FROM public.update_post_with_resource_bundle(
    p_post_id, p_owner_user_id, coalesce(p_post_patch, '{}'::jsonb), p_has_bundle, p_bundle
  );

  DELETE FROM public.post_media AS media
  WHERE media.post_id = p_post_id
    AND NOT EXISTS (
      SELECT 1 FROM jsonb_array_elements(p_items) AS items(item)
      WHERE item->>'id' = media.id::text
    );

  -- Two steps, because the unique place (post_id, sort_order) is checked row by row: everything
  -- kept is parked out of the way, then set down where it goes.
  UPDATE public.post_media AS media
  SET sort_order = media.sort_order + 100
  WHERE media.post_id = p_post_id;

  UPDATE public.post_media AS media
  SET
    sort_order = placed.position,
    shot_title = placed.title,
    updated_at = timezone('utc'::text, now())
  FROM (
    SELECT
      item->>'id' AS id,
      (ordinality - 1)::integer AS position,
      CASE WHEN item->>'projectRole' = 'shot' THEN nullif(btrim(item->>'shotTitle'), '') END AS title
    FROM jsonb_array_elements(p_items) WITH ORDINALITY AS items(item, ordinality)
    WHERE item ? 'id'
  ) AS placed
  WHERE media.post_id = p_post_id
    AND media.id::text = placed.id;

  INSERT INTO public.post_media (
    post_id, media_key, project_role, shot_title, generation_id, sort_order,
    storage_path, media_kind, content_type, original_name, width, height, duration_seconds,
    preview_storage_path, preview_thumbhash, preview_status, preview_attempt_count, preview_error,
    preview_generated_at, display_storage_path, rendition_status
  )
  SELECT
    p_post_id,
    item->>'mediaKey',
    item->>'projectRole',
    CASE WHEN item->>'projectRole' = 'shot' THEN nullif(btrim(item->>'shotTitle'), '') END,
    nullif(item->>'generationId', '')::uuid,
    (ordinality - 1)::integer,
    nullif(btrim(item->>'storagePath'), ''),
    item->>'mediaKind',
    nullif(btrim(item->>'contentType'), ''),
    nullif(btrim(item->>'originalName'), ''),
    (item->>'width')::integer,
    (item->>'height')::integer,
    (item->>'durationSeconds')::numeric,
    nullif(btrim(item->>'previewStoragePath'), ''),
    nullif(btrim(item->>'previewThumbhash'), ''),
    coalesce(nullif(item->>'previewStatus', ''), 'pending'),
    coalesce((item->>'previewAttemptCount')::integer, 0),
    nullif(btrim(item->>'previewError'), ''),
    (item->>'previewGeneratedAt')::timestamptz,
    nullif(btrim(item->>'displayStoragePath'), ''),
    CASE WHEN item->>'mediaKind' = 'video' THEN 'pending' ELSE 'skipped' END
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS items(item, ordinality)
  WHERE NOT item ? 'id';

  UPDATE public.posts AS project
  SET
    is_project = true,
    showcase_asset_path = cover.storage_path,
    output_url = NULL,
    category = cover.media_kind,
    updated_at = timezone('utc'::text, now())
  FROM public.post_media AS cover
  WHERE project.id = p_post_id
    AND cover.post_id = p_post_id
    AND cover.sort_order = 0;

  RETURN QUERY
  SELECT
    v_result.post_id::uuid, v_result.visibility::text, v_result.bundle_id::uuid, v_result.bundle_status::text,
    ARRAY(SELECT media.id FROM public.post_media AS media WHERE media.post_id = p_post_id ORDER BY media.sort_order);
END;
$$;

REVOKE ALL ON FUNCTION public.save_post_project(uuid, uuid, jsonb, uuid[], jsonb, boolean, jsonb, boolean)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_post_project(uuid, uuid, jsonb, uuid[], jsonb, boolean, jsonb, boolean)
  TO service_role;

-- The feed copies of a project's shots wait behind every other clip's. A feed plays only a
-- project's cover, and shows a clip as a still until its copy is made; on the project's own page a
-- shot plays from its file meanwhile. In plain arrival order a project of 50 clips would hold up,
-- for several passes of the sweep, its own cover and whatever is published after it.
--
-- The definition of 20261101090347, with the queue's order said once and that rule put before it.
CREATE OR REPLACE FUNCTION public.claim_media_rendition_repairs(
  p_limit integer,
  p_byte_budget bigint,
  p_locked_by text,
  p_lock_ttl_seconds integer DEFAULT 300,
  p_max_attempts integer DEFAULT 3
)
RETURNS TABLE(id uuid, storage_path text, content_type text, rendition_attempt_count integer, source_bytes bigint, teaser_storage_path text, duration_seconds numeric)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'storage', 'pg_temp'
AS $function$
BEGIN
  IF btrim(coalesce(p_locked_by, '')) = '' THEN RAISE EXCEPTION 'locked_by is required'; END IF;
  RETURN QUERY
  WITH candidate_pool AS (
    SELECT
      pm.id,
      coalesce((objects.metadata->>'size')::bigint, 0) AS source_bytes,
      row_number() OVER queue AS row_number,
      sum(coalesce((objects.metadata->>'size')::bigint, 0))
        OVER (queue ROWS UNBOUNDED PRECEDING) AS running_bytes
    FROM public.post_media AS pm
    LEFT JOIN storage.objects AS objects
      ON objects.bucket_id = CASE WHEN starts_with(pm.storage_path, 'private-posts/') THEN 'post_media' ELSE 'showcase_media' END AND objects.name = pm.storage_path
    WHERE pm.media_kind = 'video'
      AND pm.storage_path IS NOT NULL
      AND pm.rendition_attempt_count < greatest(p_max_attempts, 1)
      AND (
        pm.rendition_status IN ('pending', 'failed')
        OR (
          pm.rendition_status = 'processing'
          AND (pm.rendition_locked_at IS NULL OR pm.rendition_locked_at <= now() - make_interval(secs => greatest(p_lock_ttl_seconds, 1)))
        )
      )
    WINDOW queue AS (
      ORDER BY (pm.project_role = 'shot' AND pm.sort_order > 0) IS TRUE, pm.created_at, pm.id
    )
    ORDER BY row_number
    LIMIT least(greatest(p_limit, 1), 50)
  ), candidates AS (
    SELECT pm.id, pool.source_bytes, pool.row_number
    FROM public.post_media AS pm
    JOIN candidate_pool AS pool ON pool.id = pm.id
    WHERE pool.row_number = 1 OR pool.running_bytes <= greatest(p_byte_budget, 1)
    ORDER BY pool.row_number
    FOR UPDATE OF pm SKIP LOCKED
  ), claimed AS (
    UPDATE public.post_media AS pm
    SET rendition_status = 'processing',
        rendition_locked_at = now(),
        rendition_locked_by = p_locked_by,
        -- A rendition downloads the whole source before it encodes, so this is
        -- the claim whose unbudgeted retry costs the most.
        rendition_attempt_count = pm.rendition_attempt_count + 1
    FROM candidates
    WHERE pm.id = candidates.id
    RETURNING pm.id, pm.storage_path, pm.content_type, pm.rendition_attempt_count,
              candidates.source_bytes, pm.teaser_storage_path, pm.duration_seconds,
              candidates.row_number AS queue_position
  )
  SELECT claimed.id, claimed.storage_path, claimed.content_type, claimed.rendition_attempt_count,
         claimed.source_bytes, claimed.teaser_storage_path, claimed.duration_seconds
  FROM claimed
  ORDER BY claimed.queue_position;
END;
$function$;

COMMIT;
