import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync('supabase/migrations/20261220211609_anime_studio_runs.sql', 'utf8');

// What the table does is proved against a real database by
// supabase/tests/database/anime_studio_runs.test.sql. These hold the text to what the service
// relies on: no client reaches a run, a start replays by its key, and a lease is all or nothing.
describe('anime studio runs migration', () => {
  it('keeps runs private to the service role, with RLS on', () => {
    expect(sql).toContain('ALTER TABLE public.anime_studio_runs ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('REVOKE ALL ON public.anime_studio_runs FROM anon, authenticated');
    expect(sql).toContain('GRANT SELECT, INSERT, UPDATE, DELETE ON public.anime_studio_runs TO service_role');
    expect(sql).not.toMatch(/GRANT[^;]*\bTO\b[^;]*\b(anon|authenticated|PUBLIC)\b/i);
  });

  it('makes a start idempotent per person and key', () => {
    expect(sql).toContain('CONSTRAINT anime_studio_runs_idempotency_key UNIQUE (user_id, idempotency_key)');
  });

  it('holds the choices to the shared policy\'s values', () => {
    expect(sql).toContain('CHECK (duration_seconds IN (5, 10, 15))');
    expect(sql).toContain("CHECK (quality IN ('480p', '1080p'))");
    expect(sql).toContain('CHECK (rewrites_used BETWEEN 0 AND 2)');
  });

  it('keeps a lease whole, and a credit stop resumable', () => {
    expect(sql).toContain('anime_studio_runs_lock_pair_check');
    expect(sql).toContain("(status = 'needs_credits') = (resume_status IS NOT NULL)");
  });

  it('lets a deleted generation go without deleting the run', () => {
    expect(sql).toMatch(/frame_generation_id uuid REFERENCES public\.generations\(id\) ON DELETE SET NULL/);
    expect(sql).toMatch(/video_generation_id uuid REFERENCES public\.generations\(id\) ON DELETE SET NULL/);
  });
});

describe('anime studio runs migration: the wake', () => {
  it('makes a run due when its frame or film settles, and lets no client call the wake', () => {
    expect(sql).toContain('CREATE TRIGGER generations_wake_anime_studio_runs');
    expect(sql).toContain('AFTER UPDATE OF status, output_url ON public.generations');
    expect(sql).toContain("NEW.status IN ('succeeded', 'failed')");
    expect(sql).toContain('(frame_generation_id = NEW.id OR video_generation_id = NEW.id)');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.wake_anime_studio_runs_after_generation_settled() FROM anon, authenticated');
  });
});
