-- Multi-creation posts (owner, 2026-12-22): a post that holds 2 to 5 of its creator's own
-- creations. Each of its media rows names the creation it was copied from.
--
-- The post is a gallery post in every other respect: its files are the post's own copies under
-- private-posts/<post id>/, made at publish, so the previews, feed renditions, teasers, public
-- copies and deletion queues that serve an uploaded gallery serve it unchanged, and nothing here
-- touches the creation's own post, its public derivative or generations.is_public. A creation may
-- sit in several posts, and in a post of its own as well.
--
-- posts.generation_id stays null on such a post. What tells it from an uploaded gallery is a
-- media row with a generation_id.
--
-- Grants: post_media is a service-layer table (20260726071722). No client role holds a privilege
-- on it, and the service role's table grant covers the new column, so nothing is granted here.

BEGIN;

-- The column and its foreign key take brief locks on post_media and generations: a pass holding
-- either makes this wait at most five seconds rather than queue the routes behind it.
SET LOCAL lock_timeout = '5s';

-- Safe to run twice: the file's own COMMIT can end the transaction the release runs it in, so a
-- history write that failed after it would send the file again.
--
-- ON DELETE SET NULL: the row's file is the post's own copy, so a creation deleted by its creator
-- leaves the post its media, as a single creation's post keeps its copy
-- (20261030151942). The row then reads as plain gallery media: no label and no Remix.
ALTER TABLE public.post_media
  ADD COLUMN IF NOT EXISTS generation_id uuid
    REFERENCES public.generations(id) ON DELETE SET NULL;

COMMENT ON COLUMN public.post_media.generation_id IS
  'The creation this media row was copied from, on a multi-creation post. Null on every other row. Written by the service role at publish and never by a client; cleared when the creation is deleted.';

-- A creation sits in one post once.
CREATE UNIQUE INDEX IF NOT EXISTS post_media_post_generation_key
  ON public.post_media (post_id, generation_id)
  WHERE generation_id IS NOT NULL;

-- "Which posts hold this creation": the remix gate's lookup, the publish checks, and the foreign
-- key's own scan when a creation is deleted.
CREATE INDEX IF NOT EXISTS post_media_generation_id_idx
  ON public.post_media (generation_id)
  WHERE generation_id IS NOT NULL;

COMMIT;
