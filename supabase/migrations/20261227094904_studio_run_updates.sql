-- What a studio run has told the person who started it, step by step (owner, 2026-12-27: "logs like
-- messages", in every template): when, and the words, oldest first. The server writes both, so new
-- words need no new app (src/lib/studio-run-updates.ts).
--
-- A run from before this has none, and its screens say its stage as they did. The table's grants stay
-- as they are: the service role's alone.

BEGIN;

-- The column and its check take a brief ACCESS EXCLUSIVE lock: a pass holding the table makes this
-- wait at most five seconds rather than queue the routes behind it.
SET LOCAL lock_timeout = '5s';

-- Safe to run twice: the file's own COMMIT can end the transaction the release runs it in, so a
-- history write that failed after it would send the file again.
ALTER TABLE public.anime_studio_runs
  ADD COLUMN IF NOT EXISTS updates jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.anime_studio_runs
  DROP CONSTRAINT IF EXISTS anime_studio_runs_updates_check;
ALTER TABLE public.anime_studio_runs
  -- The server keeps the latest 60 (STUDIO_UPDATES_KEPT).
  ADD CONSTRAINT anime_studio_runs_updates_check
    CHECK (
      CASE WHEN jsonb_typeof(updates) = 'array'
        THEN jsonb_array_length(updates) <= 60
        ELSE false
      END
    );

COMMENT ON COLUMN public.anime_studio_runs.updates IS
  'What the run has told its owner so far ([{at, text}]), oldest first.';

COMMIT;
