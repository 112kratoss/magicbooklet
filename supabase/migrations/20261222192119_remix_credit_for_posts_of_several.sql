-- A remix started through a post of several creations is credited to that post
-- (multi-creation posts, owner 2026-12-22; max review of PR 1156, finding 4).
--
-- Such a post links no creation itself (posts.generation_id is null): its media
-- rows name them (post_media.generation_id, 20261222163203). The remix credit
-- (20261105175340) and the remix ledger (20260830123000, last 20261202162302)
-- find a remix's post by posts.generation_id alone, and a run records only the
-- creation it came from. So a finished remix of a creation in such a post was
-- counted, announced and credited on the creation's own post where it had one,
-- and on no post where it had none: no "Remix of ... by", remix_count 0, no
-- alert to the creator, an empty remix list.
--
-- 1. generations.remix_source_post_id: the post a run was started through, when
--    that post holds the run's source as one of its creations. A plain reference
--    with no foreign key, as the credit's own three columns are (20261105175340):
--    a post deleted later leaves it, scans nothing and rewrites nothing. The
--    start writes it once, right after the run is made
--    (src/lib/generation-services.ts); a write that names a post which does not
--    hold the source, or is not shown, is stored as null.
-- 2. The same write records the run's credit from that post, where the source is
--    someone else's: the post, its creator and the chain's first creator, in the
--    three columns a post made from the run copies (copy_generation_remix_credit_to_post).
--    A run from the maker's own creation keeps the credit that creation carries.
-- 3. The remix ledger prefers that post to the creation's own: a finished remix
--    is counted on the post it was started through and its creator is told.
--    Every other run is found as before.
--
-- What does not change: a run with no remix_source_post_id, which is every run
-- made before this and every run not started through such a post. The functions
-- of 20261105175340 and the trigger generations_record_remix_credit are not
-- redefined: that trigger fires only for an update that names its own columns,
-- so the write of remix_source_post_id reaches the trigger below alone.
--
-- Deployment: applies before the code that writes the column; the app live
-- during the release writes nothing to it, so nothing changes for it.
--
-- Locks: ACCESS EXCLUSIVE on generations for the ADD COLUMN (nullable, no
-- default: catalog only, no rewrite, no scan) and SHARE ROW EXCLUSIVE for the
-- CREATE TRIGGER, both held to this file's commit, a few milliseconds. They wait
-- behind statements already running on generations for 5 s at most
-- (lock_timeout), after which the migration fails with nothing applied and the
-- release stops before any code is deployed. 20261105175340 took the same locks
-- on the same table for its three columns and its trigger.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.generations
  ADD COLUMN IF NOT EXISTS remix_source_post_id uuid;

COMMENT ON COLUMN public.generations.remix_source_post_id IS
  'The post of several creations this run was started through, which holds its source on a media row; no foreign key. Kept only where record_generation_remix_source_post found it so.';

-- The credit a remix of p_source_generation_id names when it was started through
-- p_post_id: that post, where it holds the source as one of its creations, is
-- shown (public, or shared by link, as 20261202162302 credits) and is the
-- source's maker's, or that of the account a guest maker linked to. No row for
-- any other post. The origin is worked out as remix_credit_from_source_post does.
CREATE OR REPLACE FUNCTION public.remix_credit_from_item_post(p_source_generation_id uuid, p_post_id uuid)
RETURNS TABLE (parent_post_id uuid, parent_user_id uuid, origin_user_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT p.id, p.user_id, coalesce(p.remix_origin_user_id, source.remix_origin_user_id, p.user_id)
  FROM public.generations AS source
  JOIN public.post_media AS item ON item.generation_id = source.id
  JOIN public.posts AS p ON p.id = item.post_id
  WHERE source.id = p_source_generation_id
    AND p.id = p_post_id
    AND p.generation_id IS NULL
    AND p.visibility IN ('public', 'unlisted')
    AND (
      p.user_id = source.user_id
      OR EXISTS (
        SELECT 1
        FROM public.profiles AS owner
        WHERE owner.id = source.user_id
          AND owner.merged_into_user_id = p.user_id
      )
    )
  LIMIT 1;
$$;
REVOKE ALL ON FUNCTION public.remix_credit_from_item_post(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remix_credit_from_item_post(uuid, uuid) TO service_role;

-- A write of remix_source_post_id. It is kept once written. A post that does not
-- hold the run's source, or is not shown, is stored as null and records nothing.
-- For a run from someone else's creation the post becomes the run's credit; a run
-- from the maker's own creation (or one made as a guest since linked to them)
-- keeps what that creation carries, as remix_credit_for_run decides it.
CREATE OR REPLACE FUNCTION public.record_generation_remix_source_post()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_credit record;
  v_source_user_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.remix_source_post_id IS NOT NULL THEN
    NEW.remix_source_post_id := OLD.remix_source_post_id;
    RETURN NEW;
  END IF;
  IF NEW.remix_source_post_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.source_generation_id IS NULL OR NEW.user_id IS NULL THEN
    NEW.remix_source_post_id := NULL;
    RETURN NEW;
  END IF;

  SELECT * INTO v_credit
  FROM public.remix_credit_from_item_post(NEW.source_generation_id, NEW.remix_source_post_id);
  IF NOT FOUND THEN
    NEW.remix_source_post_id := NULL;
    RETURN NEW;
  END IF;

  SELECT source.user_id INTO v_source_user_id
  FROM public.generations AS source
  WHERE source.id = NEW.source_generation_id;
  IF v_source_user_id IS NULL OR EXISTS (
    SELECT 1 FROM public.linked_account_ids(NEW.user_id) AS linked(id) WHERE linked.id = v_source_user_id
  ) THEN
    RETURN NEW;
  END IF;

  NEW.remix_parent_post_id := v_credit.parent_post_id;
  NEW.remix_parent_user_id := v_credit.parent_user_id;
  NEW.remix_origin_user_id := v_credit.origin_user_id;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.record_generation_remix_source_post() FROM PUBLIC, anon, authenticated;

-- After generations_record_remix_credit on an insert (triggers of one event fire
-- in name order), so a run inserted with the post is credited to it; an update
-- that names this column alone fires this trigger alone.
DROP TRIGGER IF EXISTS generations_record_remix_source_post ON public.generations;
CREATE TRIGGER generations_record_remix_source_post
BEFORE INSERT OR UPDATE OF remix_source_post_id
ON public.generations
FOR EACH ROW EXECUTE FUNCTION public.record_generation_remix_source_post();

-- The remix ledger. The body is 20261202162302's, asking first for the post the
-- run was started through: checked again here, against the rows as they are when
-- the run finishes (a post made private or deleted since is not counted on, and
-- the creation's own post is then asked as before).
CREATE OR REPLACE FUNCTION public.record_completed_post_remix()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  v_post_id uuid;
  v_inserted_id uuid;
BEGIN
  IF NEW.status <> 'succeeded' OR NEW.source_generation_id IS NULL
    OR nullif(trim(NEW.output_url), '') IS NULL THEN
    RETURN NEW;
  END IF;
  IF NEW.remix_source_post_id IS NOT NULL THEN
    SELECT credit.parent_post_id INTO v_post_id
    FROM public.remix_credit_from_item_post(NEW.source_generation_id, NEW.remix_source_post_id) AS credit
    WHERE NEW.user_id NOT IN (SELECT public.linked_account_ids(credit.parent_user_id));
  END IF;
  IF v_post_id IS NULL THEN
    SELECT p.id INTO v_post_id
    FROM public.posts p JOIN public.generations source ON source.id = p.generation_id
    WHERE p.generation_id = NEW.source_generation_id
      AND (
        p.user_id = source.user_id
        OR EXISTS (
          SELECT 1
          FROM public.profiles AS owner
          WHERE owner.id = source.user_id
            AND owner.merged_into_user_id = p.user_id
        )
      )
      AND p.visibility IN ('public', 'unlisted')
      AND NEW.user_id NOT IN (SELECT public.linked_account_ids(p.user_id));
  END IF;
  IF v_post_id IS NULL THEN RETURN NEW; END IF;

  INSERT INTO public.completed_post_remixes(generation_id, post_id, actor_user_id, completed_at)
  VALUES (NEW.id, v_post_id, NEW.user_id, coalesce(NEW.completed_at, now()))
  ON CONFLICT (generation_id) DO NOTHING
  RETURNING generation_id INTO v_inserted_id;
  IF v_inserted_id IS NOT NULL THEN
    UPDATE public.posts SET remix_count = remix_count + 1 WHERE id = v_post_id;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.record_completed_post_remix() FROM PUBLIC, anon, authenticated;

COMMIT;
