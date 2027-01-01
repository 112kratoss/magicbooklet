-- A template's idea may be a whole brief (2026-12-27). At 400 characters the first long one was cut
-- in the middle of its rules, by the field and by the server, and nobody was told. The clients now
-- count, the server refuses one that is over, and this holds the same number, which is the most the
-- film's model takes in a prompt
-- (ANIME_STUDIO_IDEA_MAX_CHARS, ugc-mobile/lib/anime-studio-policy).
--
-- The rule only widens: every run there is keeps its idea, and the build before this one, which sends
-- 400 at most, goes on working. The table's grants stay as they are: the service role's alone.

BEGIN;

-- The check takes a brief ACCESS EXCLUSIVE lock: a pass holding the table makes this wait at most
-- five seconds rather than queue the routes behind it.
SET LOCAL lock_timeout = '5s';

-- Safe to run twice: the file's own COMMIT can end the transaction the release runs it in, so a
-- history write that failed after it would send the file again.
ALTER TABLE public.anime_studio_runs
  DROP CONSTRAINT IF EXISTS anime_studio_runs_idea_check;

ALTER TABLE public.anime_studio_runs
  -- A run is written from an idea, from pictures or from both, never from nothing.
  ADD CONSTRAINT anime_studio_runs_idea_check
    CHECK (char_length(idea) <= 20000 AND (idea <> '' OR given_pictures IS NOT NULL));

COMMIT;
