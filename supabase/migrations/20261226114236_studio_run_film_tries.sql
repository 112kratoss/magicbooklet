-- What became of each film a studio run finished or had refused (src/lib/film-refusal-memory.ts):
-- when, whether the film model refused it, and who was in it by the names they are known by, with
-- whether their face was to be seen. The next films of the last days' refused characters are staged
-- without their face. Only characters known from their own series are named: nobody real, and nobody
-- a person made up.
--
-- The table's grants stay as they are: the service role's alone.

BEGIN;

-- The column and its check take a brief ACCESS EXCLUSIVE lock: a pass holding the table makes this
-- wait at most five seconds rather than queue the routes behind it.
SET LOCAL lock_timeout = '5s';

-- Safe to run twice: the file's own COMMIT can end the transaction the release runs it in, so a
-- history write that failed after it would send the file again.
ALTER TABLE public.anime_studio_runs
  ADD COLUMN IF NOT EXISTS film_tries jsonb;

ALTER TABLE public.anime_studio_runs
  DROP CONSTRAINT IF EXISTS anime_studio_runs_film_tries_check;
ALTER TABLE public.anime_studio_runs
  -- Null until a film settles. A run films a handful of times at most.
  ADD CONSTRAINT anime_studio_runs_film_tries_check
    CHECK (
      film_tries IS NULL
      OR CASE WHEN jsonb_typeof(film_tries) = 'array'
        THEN jsonb_array_length(film_tries) BETWEEN 1 AND 20
        ELSE false
      END
    );

-- The writer's look back over the last days, the latest runs first.
CREATE INDEX IF NOT EXISTS anime_studio_runs_film_tries_idx
  ON public.anime_studio_runs (updated_at DESC)
  WHERE film_tries IS NOT NULL;

COMMENT ON COLUMN public.anime_studio_runs.film_tries IS
  'Each film the run finished or had refused ([{at, refused, characters: [{names, face}]}]), oldest first.';

COMMIT;
