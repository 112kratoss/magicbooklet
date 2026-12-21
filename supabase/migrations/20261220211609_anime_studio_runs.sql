-- Anime Studio (docs/plans/anime-studio-plan-2026-12-21.md): one idea in, a finished anime clip
-- out. A run writes its scene, draws a first frame when one is needed, films it on Kling 4.5
-- Preview and, when the provider refuses a try, rewrites the scene and films again, at most twice.
--
-- One row per run, and the run's lease lives on the row: the server claims a due run with a
-- conditional update (locked_at empty or stale), drives it one step, and lets it go. The frame and
-- the film are ordinary generations, charged, refunded and stored by the existing pipeline; the
-- row only names them. The writer's charge is an ai_usage_events row, named in writer_charge.
--
-- Service role only: the API routes read a run for its owner after verifying who asks, so nothing
-- is given to anon or authenticated.

CREATE TABLE IF NOT EXISTS public.anime_studio_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  -- A UUID the client makes once per run and sends on every retry of its start.
  idempotency_key uuid NOT NULL,
  idea text NOT NULL CHECK (char_length(idea) BETWEEN 1 AND 400),
  duration_seconds integer NOT NULL CHECK (duration_seconds IN (5, 10, 15)),
  quality text NOT NULL CHECK (quality IN ('480p', '1080p')),
  -- The client that started it: the generations follow that client's content rules.
  surface text NOT NULL CHECK (surface IN ('web', 'app')),
  -- The person's own start frame, as the generation start takes an input ({url, storagePath}).
  given_frame jsonb,
  -- The prompt check refused the idea; the writer made a version without sexual content.
  idea_refused boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'writing'
    CHECK (status IN ('writing', 'drawing', 'filming', 'succeeded', 'failed', 'needs_credits')),
  -- Where a run that stopped for credits picks up again.
  resume_status text CHECK (resume_status IN ('writing', 'drawing', 'filming')),
  -- The writer's answer: cast, scene, frame prompt and the Kling brief.
  scene jsonb,
  draws_frame boolean,
  frame_generation_id uuid REFERENCES public.generations(id) ON DELETE SET NULL,
  video_generation_id uuid REFERENCES public.generations(id) ON DELETE SET NULL,
  -- Tries of each step, which key each start's idempotency.
  write_try integer NOT NULL DEFAULT 0 CHECK (write_try >= 0),
  frame_try integer NOT NULL DEFAULT 0 CHECK (frame_try >= 0),
  video_try integer NOT NULL DEFAULT 0 CHECK (video_try >= 0),
  rewrites_used integer NOT NULL DEFAULT 0 CHECK (rewrites_used BETWEEN 0 AND 2),
  resends_used integer NOT NULL DEFAULT 0 CHECK (resends_used >= 0),
  pending_rewrite jsonb,
  changes jsonb NOT NULL DEFAULT '{}'::jsonb,
  -- The price the person was shown, and its parts ({writer, frame, video, catalogRevision}):
  -- a step never starts above its part, and the run never charges above the whole.
  quoted_credits integer NOT NULL CHECK (quoted_credits >= 0),
  quote jsonb NOT NULL DEFAULT '{}'::jsonb,
  writer_charge jsonb,
  failure_reason text CHECK (failure_reason IN ('refused', 'writer', 'provider', 'priceChanged')),
  -- When the provider first turned a start away: the run gives up on a start busy for too long.
  busy_since timestamptz,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_at timestamptz,
  locked_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  CONSTRAINT anime_studio_runs_idempotency_key UNIQUE (user_id, idempotency_key),
  CONSTRAINT anime_studio_runs_lock_pair_check CHECK (
    (locked_at IS NULL AND locked_by IS NULL)
    OR (locked_at IS NOT NULL AND locked_by IS NOT NULL AND btrim(locked_by) <> '')
  ),
  CONSTRAINT anime_studio_runs_resume_check CHECK (
    (status = 'needs_credits') = (resume_status IS NOT NULL)
  )
);

-- The worker's scan: runs still moving, by when they are due.
CREATE INDEX IF NOT EXISTS anime_studio_runs_due_idx
  ON public.anime_studio_runs (next_attempt_at)
  WHERE status IN ('writing', 'drawing', 'filming');
-- A person's runs, newest first.
CREATE INDEX IF NOT EXISTS anime_studio_runs_user_idx
  ON public.anime_studio_runs (user_id, created_at DESC);
-- The foreign keys' own lookups when a generation is deleted.
CREATE INDEX IF NOT EXISTS anime_studio_runs_frame_generation_idx
  ON public.anime_studio_runs (frame_generation_id) WHERE frame_generation_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS anime_studio_runs_video_generation_idx
  ON public.anime_studio_runs (video_generation_id) WHERE video_generation_id IS NOT NULL;

ALTER TABLE public.anime_studio_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.anime_studio_runs FROM PUBLIC;
REVOKE ALL ON public.anime_studio_runs FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.anime_studio_runs TO service_role;

-- A frame or a film that settles makes its run due at once, so the webhook's drain (and anything
-- else that drives due runs) takes the next step within seconds instead of at the next poll.
-- A render counts as settled once its file is stored, so a stored output wakes the run too.
CREATE OR REPLACE FUNCTION public.wake_anime_studio_runs_after_generation_settled()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
BEGIN
  UPDATE public.anime_studio_runs
  SET next_attempt_at = now()
  WHERE status IN ('drawing', 'filming')
    AND (frame_generation_id = NEW.id OR video_generation_id = NEW.id)
    AND next_attempt_at > now();
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.wake_anime_studio_runs_after_generation_settled() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.wake_anime_studio_runs_after_generation_settled() FROM anon, authenticated;

DROP TRIGGER IF EXISTS generations_wake_anime_studio_runs ON public.generations;
CREATE TRIGGER generations_wake_anime_studio_runs
AFTER UPDATE OF status, output_url ON public.generations
FOR EACH ROW
WHEN (
  NEW.status IN ('succeeded', 'failed')
  AND (NEW.status IS DISTINCT FROM OLD.status OR NEW.output_url IS DISTINCT FROM OLD.output_url)
)
EXECUTE FUNCTION public.wake_anime_studio_runs_after_generation_settled();
