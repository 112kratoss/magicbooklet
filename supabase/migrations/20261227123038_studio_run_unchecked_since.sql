-- Since when our own safety check has not been able to read a picture of a studio run (review of PR 1222). It
-- shared busy_since with a full provider and a failed price read, so a run that had waited five minutes for
-- either ended at the first picture the check did not read, with its script and its frame made and charged.
--
-- The table's grants stay as they are: the service role's alone.

BEGIN;

-- As in 20261227094904: wait at most five seconds for the table rather than queue the routes behind it.
SET LOCAL lock_timeout = '5s';

-- Safe to run twice, as that file is.
ALTER TABLE public.anime_studio_runs
  ADD COLUMN IF NOT EXISTS unchecked_since timestamptz;

COMMENT ON COLUMN public.anime_studio_runs.unchecked_since IS
  'Since when our safety check has not read a picture of the run; null once it has.';

COMMIT;
