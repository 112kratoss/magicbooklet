-- Anime Studio takes an end frame beside the start frame, and films scenes of 30 and 45 seconds
-- (owner, 2026-12-22). Kling 4.5 Preview films 3 to 45 seconds, and takes an end frame only
-- together with a start frame (docs/model-api-references/kling-4-5-preview.md), so the table
-- holds the same rule.
--
-- Runs made before this keep their length and have no end frame. The table's grants stay as they
-- are: the service role's alone.

BEGIN;

-- The column and the checks take a brief ACCESS EXCLUSIVE lock: a pass holding the table makes
-- this wait at most five seconds rather than queue the routes behind it.
SET LOCAL lock_timeout = '5s';

-- Safe to run twice: the file's own COMMIT can end the transaction the release runs it in, so a
-- history write that failed after it would send the file again.
ALTER TABLE public.anime_studio_runs
  ADD COLUMN IF NOT EXISTS given_end_frame jsonb;

ALTER TABLE public.anime_studio_runs
  DROP CONSTRAINT IF EXISTS anime_studio_runs_duration_seconds_check,
  DROP CONSTRAINT IF EXISTS anime_studio_runs_end_frame_check;

ALTER TABLE public.anime_studio_runs
  ADD CONSTRAINT anime_studio_runs_duration_seconds_check
    CHECK (duration_seconds IN (5, 10, 15, 30, 45)),
  ADD CONSTRAINT anime_studio_runs_end_frame_check
    CHECK (given_end_frame IS NULL OR given_frame IS NOT NULL);

COMMENT ON COLUMN public.anime_studio_runs.given_end_frame IS
  'The person''s own end frame ({url, storagePath}), which the clip ends on. Only ever beside a start frame: the model refuses one alone.';

COMMIT;
