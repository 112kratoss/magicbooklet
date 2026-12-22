-- Anime Studio's engine makes more than one template (src/lib/studio-recipes.ts). A run says which
-- template it is of, and may be made from pictures the person gave: a character to put in a scene,
-- the pages of a comic. Runs made before this are Anime Studio's and have no such pictures.
--
-- Nothing here names a template beyond Anime Studio, so the next one needs no migration. The table's
-- grants stay as they are: the service role's alone.

BEGIN;

-- The columns and the checks take a brief ACCESS EXCLUSIVE lock: a pass holding the table makes
-- this wait at most five seconds rather than queue the routes behind it.
SET LOCAL lock_timeout = '5s';

-- Safe to run twice: the file's own COMMIT can end the transaction the release runs it in, so a
-- history write that failed after it would send the file again.
ALTER TABLE public.anime_studio_runs
  ADD COLUMN IF NOT EXISTS template text NOT NULL DEFAULT 'anime-studio',
  ADD COLUMN IF NOT EXISTS given_pictures jsonb;

ALTER TABLE public.anime_studio_runs
  DROP CONSTRAINT IF EXISTS anime_studio_runs_template_check,
  DROP CONSTRAINT IF EXISTS anime_studio_runs_given_pictures_check,
  DROP CONSTRAINT IF EXISTS anime_studio_runs_idea_check,
  DROP CONSTRAINT IF EXISTS anime_studio_runs_failure_reason_check;

ALTER TABLE public.anime_studio_runs
  -- Words joined by hyphens, never a list of names.
  ADD CONSTRAINT anime_studio_runs_template_check
    CHECK (char_length(template) <= 64 AND template ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  -- One picture at least when there are any, and no more than an image model takes as references.
  ADD CONSTRAINT anime_studio_runs_given_pictures_check
    CHECK (
      given_pictures IS NULL
      OR CASE WHEN jsonb_typeof(given_pictures) = 'array'
        THEN jsonb_array_length(given_pictures) BETWEEN 1 AND 16
        ELSE false
      END
    ),
  -- A run is written from an idea, from pictures or from both, never from nothing.
  ADD CONSTRAINT anime_studio_runs_idea_check
    CHECK (char_length(idea) <= 400 AND (idea <> '' OR given_pictures IS NOT NULL)),
  -- `input:<reason>` is a writer that turned the pictures down; its words are the template's.
  ADD CONSTRAINT anime_studio_runs_failure_reason_check
    CHECK (
      failure_reason IN ('refused', 'writer', 'provider', 'priceChanged')
      OR failure_reason ~ '^input:[a-z0-9-]{1,40}$'
    );

COMMENT ON COLUMN public.anime_studio_runs.template IS
  'The template the run is of, by its recipe''s id (src/lib/studio-recipes.ts).';
COMMENT ON COLUMN public.anime_studio_runs.given_pictures IS
  'The pictures the person gave to write and draw from, in their order ([{url, storagePath}]). Not the start and end frames, which the film is made from as they are.';

COMMIT;
