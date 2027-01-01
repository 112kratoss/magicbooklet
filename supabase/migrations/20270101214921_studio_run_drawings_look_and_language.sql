-- Five columns of a studio run (owner, 2026-12-30: "the first thing is to create the character sheets", and "we only
-- need to create additional images of the scenery"; 2027-01-02: "for the language we can give the option to which one").
--
-- drawings: the pictures a template draws before it films, in place of a first frame: a sheet of each main character
-- and an empty picture of each place. They are drawn one after another, and the one being drawn is still named in
-- frame_generation_id, so the wake after a settled generation finds the run as it did.
-- started_generation_id: the picture or the film under way, which names no row: deleting a creation clears the two
-- links to it, and the run then took it for one never started, and made and charged it again.
-- look: which of the template's looks the person chose; null in a template with none, and in a run whose client
-- sent none.
-- language: which language its characters speak; null in a template with no choice, and in a run whose client sent
-- none, which goes by what it is made from as it did before the choice.
-- film_check: what a look at the finished film against what it was made from found; null where nobody looks. It is
-- kept for the operators, and nothing is made again because of it.
--
-- The table's grants stay as they are: the service role's alone.

BEGIN;

-- As in 20261227094904: wait at most five seconds for the table rather than queue the routes behind it.
SET LOCAL lock_timeout = '5s';

-- Safe to run twice, as that file is.
ALTER TABLE public.anime_studio_runs
  ADD COLUMN IF NOT EXISTS drawings jsonb,
  ADD COLUMN IF NOT EXISTS started_generation_id uuid,
  ADD COLUMN IF NOT EXISTS look text,
  ADD COLUMN IF NOT EXISTS language text,
  ADD COLUMN IF NOT EXISTS film_check jsonb;

ALTER TABLE public.anime_studio_runs
  DROP CONSTRAINT IF EXISTS anime_studio_runs_drawings_check,
  DROP CONSTRAINT IF EXISTS anime_studio_runs_look_check,
  DROP CONSTRAINT IF EXISTS anime_studio_runs_language_check,
  DROP CONSTRAINT IF EXISTS anime_studio_runs_film_check_check;
ALTER TABLE public.anime_studio_runs
  -- Null until the first is asked for. No template draws more than a handful.
  ADD CONSTRAINT anime_studio_runs_drawings_check
    CHECK (
      drawings IS NULL
      OR CASE WHEN jsonb_typeof(drawings) = 'array'
        THEN jsonb_array_length(drawings) BETWEEN 1 AND 12
        ELSE false
      END
    ),
  ADD CONSTRAINT anime_studio_runs_look_check
    CHECK (look IS NULL OR look ~ '^[a-z0-9-]{1,40}$'),
  ADD CONSTRAINT anime_studio_runs_language_check
    CHECK (language IS NULL OR language ~ '^[a-z]{2,3}$'),
  ADD CONSTRAINT anime_studio_runs_film_check_check
    CHECK (
      film_check IS NULL
      OR CASE WHEN jsonb_typeof(film_check) = 'object'
        THEN coalesce(film_check ->> 'status', '') IN ('pending', 'checked', 'given_up')
        ELSE false
      END
    );

-- The films still to be looked at: a handful at any time, of a table that keeps every run.
CREATE INDEX IF NOT EXISTS anime_studio_runs_film_check_pending_idx
  ON public.anime_studio_runs (updated_at)
  WHERE (film_check ->> 'status') = 'pending';

COMMENT ON COLUMN public.anime_studio_runs.drawings IS
  'The pictures drawn before the film ([{handle, generationId, refusals, breaks}]), in the order they are drawn; generationId is null for one not made yet or left out.';
COMMENT ON COLUMN public.anime_studio_runs.started_generation_id IS
  'The picture or the film under way; null between two of them. It is no reference on purpose: it outlives the creation, which is how a run knows that its owner deleted it.';
COMMENT ON COLUMN public.anime_studio_runs.look IS
  'The look the person chose, by the template''s own name for it.';
COMMENT ON COLUMN public.anime_studio_runs.language IS
  'The language the person chose for what its characters say, by its ISO 639 code; null when their client gave no choice.';
COMMENT ON COLUMN public.anime_studio_runs.film_check IS
  'The finished film looked at against what it was made from ({status, tries, ...what was found}). For operators: nothing is made again because of it.';

COMMIT;
