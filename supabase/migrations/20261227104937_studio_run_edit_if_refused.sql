-- Whether a studio run may edit its scene and send it again when it is refused: the person's own
-- choice, a tick box above the button that is on unless they take it off (owner, 2026-12-27).
--
-- Every run from before this, and every start by an app that does not know the box, has it on, which
-- is what the studio did until now. The table's grants stay as they are: the service role's alone.

BEGIN;

-- As in 20261227094904: wait at most five seconds for the table rather than queue the routes behind it.
SET LOCAL lock_timeout = '5s';

-- Safe to run twice, as that file is.
ALTER TABLE public.anime_studio_runs
  ADD COLUMN IF NOT EXISTS edit_if_refused boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN public.anime_studio_runs.edit_if_refused IS
  'Whether a refused scene is edited and sent again. False ends the run at its first refusal.';

COMMIT;
