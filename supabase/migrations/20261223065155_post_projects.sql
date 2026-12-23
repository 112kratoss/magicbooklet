-- Projects (owner, 2026-12-23): a post of several creations made for a longer work. Up to 50 of
-- its creator's own creations, the shots, in play order, each with an optional title, under an
-- optional final cut: one uploaded picture or clip, the edit made from them.
--
-- A project is a post of several (20261222231551) in every other respect. Each shot is a
-- post_media row that names its creation and holds the post's own copy of the file, so its
-- previews, feed copies, public copies, remixes, moderation and deletion are what they were.
--
-- What changes:
--   - posts.is_project, for a profile's Projects filter, and posts.first_shown_at: a project is
--     dated the day it is first shown, not the day it was begun;
--   - post_media.project_role and post_media.shot_title. The role is null on every other post's
--     rows, and it is what lets a row stand past the fifth place;
--   - the same room in post_resource_purchase_media. Every unlock copies the post's media rows
--     there, a free one too, and its own five-item check would have refused the unlock;
--   - save_post_project, the one writer of a project's rows;
--   - what the holders of a recipe keep of a creation an operator removes. A shot can leave a
--     project, which no item of another post can, and the holders keep the version they took with
--     it: hiding the posts that show the creation no longer reaches them;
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
  ADD COLUMN IF NOT EXISTS is_project boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS first_shown_at timestamptz;

COMMENT ON COLUMN public.posts.is_project IS
  'A project: its media rows carry a project_role. Set by save_post_project and by nothing else.';
COMMENT ON COLUMN public.posts.first_shown_at IS
  'When a project was first public or shared by link, out of the archive, which is what created_at says of it from then on. Null on every other post and on a project that was never shown.';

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
-- is deleted, and post_media_private_cleanup queues its files. Items that leave every row where it
-- is and as it is named write none: a change of the words alone covers nothing again for a viewer
-- who had revealed it (advance_nsfw_media_revision).
--
-- p_base is the project the save was made from and checked as: its rows in order, each as its id and
-- title, its words and who saw it. One that stands otherwise by now refuses the save
-- (PROJECT_CHANGED), whatever of it the save changes: another save can have moved a shot its creator
-- never saw move, or written words in private that this one would show unread. Its mature mark is not
-- part of that: a cover is put on without waiting for a save, and comes off only where a save says
-- so. Raised as plain exceptions, never as a serialization failure (40001): PostgREST repeats a call
-- that raises one, without end.
--
-- A creation an operator removed, or its creator deleted, while its file was being copied is refused
-- too (PROJECT_CREATION_REMOVED). The creations are locked for that before the post is, the order in
-- which a finished run counts itself on the post it was started from (record_completed_post_remix),
-- so a removal under way is waited for, or waits, and its pass over the posts finds this one.
--
-- Answers the project's media ids as they now stand, in order, and who saw it and whether it was
-- covered until this write: what it took out of view is told from the state it replaced, not from
-- what its caller read before the files were copied.
CREATE OR REPLACE FUNCTION public.save_post_project(
  p_post_id uuid,
  p_owner_user_id uuid,
  p_items jsonb,
  p_base jsonb DEFAULT NULL,
  p_post_patch jsonb DEFAULT '{}'::jsonb,
  p_has_bundle boolean DEFAULT false,
  p_bundle jsonb DEFAULT NULL
)
RETURNS TABLE(
  post_id uuid, visibility text, bundle_id uuid, bundle_status text, media_ids uuid[],
  visibility_before text, is_nsfw_before boolean
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_result record;
  v_before record;
  v_added uuid[];
  v_total integer;
  v_final_cuts integer;
  v_shots integer;
  v_kept integer;
  v_known integer;
  v_standing jsonb;
  v_next jsonb;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'A project''s items must be an array.' USING ERRCODE = '22023';
  END IF;

  SELECT array_agg((item->>'generationId')::uuid)
  INTO v_added
  FROM jsonb_array_elements(p_items) AS items(item)
  WHERE NOT item ? 'id' AND nullif(item->>'generationId', '') IS NOT NULL;
  PERFORM 1
  FROM public.generations AS creation
  WHERE creation.id = ANY (v_added)
  ORDER BY creation.id
  FOR SHARE;
  IF (SELECT count(DISTINCT id) FROM unnest(v_added) AS added(id)) <> (
    SELECT count(*) FROM public.generations AS creation
    WHERE creation.id = ANY (v_added) AND creation.moderation_removed_at IS NULL
  ) THEN
    RAISE EXCEPTION 'PROJECT_CREATION_REMOVED' USING ERRCODE = 'P0001';
  END IF;

  SELECT
    project.visibility,
    project.is_nsfw,
    jsonb_build_object(
      'visibility', project.visibility, 'title', project.title,
      'description', project.description, 'body', project.body
    ) AS words
  INTO v_before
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

  -- A new post has no rows yet. One whose rows have no role is another kind of post.
  IF EXISTS (
    SELECT 1 FROM public.post_media AS media
    WHERE media.post_id = p_post_id AND media.project_role IS NULL
  ) THEN
    RAISE EXCEPTION 'PROJECT_NOT_FOUND' USING ERRCODE = 'P0001';
  END IF;

  SELECT coalesce(
    jsonb_agg(jsonb_build_object('id', media.id, 'title', media.shot_title) ORDER BY media.sort_order),
    '[]'::jsonb
  )
  INTO v_standing
  FROM public.post_media AS media
  WHERE media.post_id = p_post_id;
  IF p_base IS NOT NULL AND p_base <> (v_before.words || jsonb_build_object('items', v_standing)) THEN
    RAISE EXCEPTION 'PROJECT_CHANGED' USING ERRCODE = 'P0001';
  END IF;

  SELECT
    count(*),
    count(*) FILTER (WHERE item->>'projectRole' = 'final_cut'),
    count(*) FILTER (WHERE item->>'projectRole' = 'shot'),
    jsonb_agg(jsonb_build_object(
      'id', item->>'id',
      'title', CASE WHEN item->>'projectRole' = 'shot' THEN nullif(btrim(item->>'shotTitle'), '') END
    ) ORDER BY ordinality)
  INTO v_total, v_final_cuts, v_shots, v_next
  FROM jsonb_array_elements(p_items) WITH ORDINALITY AS items(item, ordinality);
  IF v_total <> v_final_cuts + v_shots
    OR v_final_cuts > 1
    OR (v_final_cuts = 1 AND p_items->0->>'projectRole' <> 'final_cut') THEN
    RAISE EXCEPTION 'A project is its shots, with at most one final cut before them.' USING ERRCODE = '22023';
  END IF;
  IF v_shots < 1 OR v_shots > 50 THEN
    RAISE EXCEPTION 'A project holds 1 to 50 shots.' USING ERRCODE = '22023';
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

  IF v_next <> v_standing THEN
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
      SELECT item->>'id' AS id, item->>'title' AS title, (ordinality - 1)::integer AS position
      FROM jsonb_array_elements(v_next) WITH ORDINALITY AS items(item, ordinality)
      WHERE item->>'id' IS NOT NULL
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
      v_next->(ordinality - 1)::integer->>'title',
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
  END IF;

  RETURN QUERY
  SELECT
    v_result.post_id::uuid, v_result.visibility::text, v_result.bundle_id::uuid, v_result.bundle_status::text,
    ARRAY(SELECT media.id FROM public.post_media AS media WHERE media.post_id = p_post_id ORDER BY media.sort_order),
    v_before.visibility::text, v_before.is_nsfw;
END;
$$;

REVOKE ALL ON FUNCTION public.save_post_project(uuid, uuid, jsonb, jsonb, jsonb, boolean, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_post_project(uuid, uuid, jsonb, jsonb, jsonb, boolean, jsonb)
  TO service_role;

-- The feeds sort by created_at and weigh a post by its age, and a project is made in private over
-- days: shown at last, it would arrive as old as its first shot. Once, or closing and opening it
-- would put it first again. On the post and not in the save: one opened up while it is archived is
-- first shown by its restore, which writes the post alone.
CREATE OR REPLACE FUNCTION public.date_project_when_first_shown()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.first_shown_at := now();
  NEW.created_at := now();
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.date_project_when_first_shown() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS posts_date_project_when_first_shown ON public.posts;
CREATE TRIGGER posts_date_project_when_first_shown
  BEFORE UPDATE ON public.posts
  FOR EACH ROW
  WHEN (NEW.is_project AND NEW.first_shown_at IS NULL AND NEW.archived_at IS NULL AND NEW.visibility <> 'private')
  EXECUTE FUNCTION public.date_project_when_first_shown();

-- What the holder of a recipe keeps names the creation it came from, and says when an operator
-- removed that creation. Written on the row, so it still says so once the creator has deleted the
-- creation. The holder's reads leave such an item out (`purchased-proof-media.ts`), and its file is
-- refused below. A restore gives both back.
ALTER TABLE public.post_resource_purchase_media
  ADD COLUMN IF NOT EXISTS generation_id uuid REFERENCES public.generations(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS creation_removed_at timestamptz;

COMMENT ON COLUMN public.post_resource_purchase_media.generation_id IS
  'The creation this item of the holder''s version shows, on a post of several creations or a project. Null on every other post and once the creation is deleted.';
COMMENT ON COLUMN public.post_resource_purchase_media.creation_removed_at IS
  'When an operator removed that creation: the holder is no longer served this item, its prompt or its file. Null while it stands.';

CREATE INDEX IF NOT EXISTS post_resource_purchase_media_generation_idx
  ON public.post_resource_purchase_media (generation_id)
  WHERE generation_id IS NOT NULL;

UPDATE public.post_resource_purchase_media AS kept
SET generation_id = media.generation_id, creation_removed_at = creation.moderation_removed_at
FROM public.post_media AS media
JOIN public.generations AS creation ON creation.id = media.generation_id
WHERE media.id = kept.source_media_id
  AND kept.generation_id IS NULL;

CREATE OR REPLACE FUNCTION public.mark_purchase_media_of_removed_creation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.post_resource_purchase_media
  SET creation_removed_at = NEW.moderation_removed_at
  WHERE generation_id = NEW.id;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.mark_purchase_media_of_removed_creation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS generations_mark_purchase_media ON public.generations;
CREATE TRIGGER generations_mark_purchase_media
  AFTER UPDATE OF moderation_removed_at ON public.generations
  FOR EACH ROW
  WHEN (OLD.moderation_removed_at IS DISTINCT FROM NEW.moderation_removed_at)
  EXECUTE FUNCTION public.mark_purchase_media_of_removed_creation();

-- The definition of 20260806130000, with the creation of each item beside it.
CREATE OR REPLACE FUNCTION public.capture_post_resource_purchase_media()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_quoted_media jsonb;
BEGIN
  SELECT orders.quoted_media
  INTO v_quoted_media
  FROM public.post_resource_bundle_orders AS orders
  WHERE orders.id = NEW.order_id;

  -- Cash and free orders snapshot proof identity while holding the bundle lock.
  -- Prefer that quote over live post_media: the seller may have published a new
  -- revision or removed an old scoped output before payment completion.
  IF v_quoted_media IS NOT NULL THEN
    INSERT INTO public.post_resource_purchase_media (
      purchase_id,
      source_media_id,
      media_key,
      storage_path,
      external_url,
      preview_storage_path,
      rendition_storage_path,
      preview_thumbhash,
      media_kind,
      content_type,
      original_name,
      width,
      height,
      duration_seconds,
      sort_order,
      generation_id,
      creation_removed_at
    )
    SELECT
      NEW.id,
      nullif(item->>'source_media_id', '')::uuid,
      item->>'media_key',
      nullif(item->>'storage_path', ''),
      nullif(item->>'external_url', ''),
      nullif(item->>'preview_storage_path', ''),
      nullif(item->>'rendition_storage_path', ''),
      nullif(item->>'preview_thumbhash', ''),
      item->>'media_kind',
      nullif(item->>'content_type', ''),
      nullif(item->>'original_name', ''),
      nullif(item->>'width', '')::integer,
      nullif(item->>'height', '')::integer,
      nullif(item->>'duration_seconds', '')::numeric,
      (item->>'sort_order')::integer,
      creation.id,
      creation.moderation_removed_at
    FROM jsonb_array_elements(v_quoted_media) AS quoted(item)
    LEFT JOIN public.post_media AS media ON media.id = nullif(item->>'source_media_id', '')::uuid
    LEFT JOIN public.generations AS creation ON creation.id = media.generation_id
    ORDER BY (item->>'sort_order')::integer
    ON CONFLICT DO NOTHING;

    RETURN NEW;
  END IF;

  INSERT INTO public.post_resource_purchase_media (
    purchase_id,
    source_media_id,
    media_key,
    storage_path,
    external_url,
    preview_storage_path,
    rendition_storage_path,
    preview_thumbhash,
    media_kind,
    content_type,
    original_name,
    width,
    height,
    duration_seconds,
    sort_order,
    generation_id,
    creation_removed_at
  )
  SELECT
    NEW.id,
    media.id,
    media.media_key,
    media.storage_path,
    media.external_url,
    media.preview_storage_path,
    media.rendition_storage_path,
    media.preview_thumbhash,
    media.media_kind,
    media.content_type,
    media.original_name,
    media.width,
    media.height,
    media.duration_seconds,
    media.sort_order,
    creation.id,
    creation.moderation_removed_at
  FROM public.post_resource_bundles AS bundles
  JOIN public.post_media AS media ON media.post_id = bundles.post_id
  LEFT JOIN public.generations AS creation ON creation.id = media.generation_id
  WHERE bundles.id = NEW.bundle_id
  ORDER BY media.sort_order
  ON CONFLICT DO NOTHING;

  RETURN NEW;
END;
$$;

-- The definition of 20261030151942, with that mark asked of what a holder keeps.
CREATE OR REPLACE FUNCTION public.can_read_private_post_media(p_path text, p_viewer_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  select starts_with(p_path,'private-posts/') and (
    exists(select 1 from public.posts p join public.profiles owner on owner.id=p.user_id
      where (p.id=split_part(p_path,'/',2)::uuid or p.generation_id=split_part(p_path,'/',2)::uuid
        or p.deleted_generation_id=split_part(p_path,'/',2)::uuid)
      and owner.identity_state not in ('deleting','deleted','merged')
      and (p.showcase_asset_path=p_path or exists(select 1 from public.post_media m where m.post_id=p.id
        and p_path=any(array[m.storage_path,m.preview_storage_path,m.display_storage_path,m.rendition_storage_path,m.teaser_storage_path])))
      and (p.user_id=p_viewer_id or (p.visibility in ('public','unlisted') and p.archived_at is null
        and p.review_status='visible' and p.tombstoned_at is null
        and public.can_read_nsfw_post(p.id,p_viewer_id)
        and not exists(select 1 from public.user_blocks b where
          (b.blocker_user_id=p_viewer_id and b.blocked_user_id=p.user_id)
          or (b.blocker_user_id=p.user_id and b.blocked_user_id=p_viewer_id)))))
    or exists(select 1 from public.post_resource_purchase_media m
      join public.post_resource_bundle_purchases purchase on purchase.id=m.purchase_id
      left join public.post_resource_bundles bundle on bundle.id=purchase.bundle_id
      where purchase.buyer_user_id=p_viewer_id and purchase.moderation_retracted_at is null
        and m.creation_removed_at is null
        and (bundle.post_id is null or public.can_read_nsfw_post(bundle.post_id,p_viewer_id))
        and p_path=any(array[m.storage_path,m.preview_storage_path,m.rendition_storage_path])))
$$;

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
