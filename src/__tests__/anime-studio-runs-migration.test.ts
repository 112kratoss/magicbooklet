import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { MANGA_MOST_DRAWINGS } from '@/lib/manga-drawings';
import { STUDIO_UPDATES_KEPT } from '@/lib/studio-run-updates';
import { ANIME_STUDIO_DURATIONS } from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';
import { MANGA_LANGUAGES, MANGA_LOOKS } from '../../ugc-mobile/lib/manga-to-anime-policy/manga-to-anime-policy';

const endFrameSql = readFileSync('supabase/migrations/20261222061736_anime_studio_end_frame_and_lengths.sql', 'utf8');
const filmTriesSql = readFileSync('supabase/migrations/20261226114236_studio_run_film_tries.sql', 'utf8');
const updatesSql = readFileSync('supabase/migrations/20261227094904_studio_run_updates.sql', 'utf8');
const editSql = readFileSync('supabase/migrations/20261227104937_studio_run_edit_if_refused.sql', 'utf8');
const uncheckedSql = readFileSync('supabase/migrations/20261227123038_studio_run_unchecked_since.sql', 'utf8');
const drawingsSql = readFileSync('supabase/migrations/20270101214921_studio_run_drawings_look_and_language.sql', 'utf8');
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
    // The newest file to write the check says which lengths a run may have.
    expect(endFrameSql).toContain(`CHECK (duration_seconds IN (${ANIME_STUDIO_DURATIONS.join(', ')}))`);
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

describe('anime studio end frame migration', () => {
  it('keeps an end frame only beside a start frame, as the model takes one', () => {
    expect(endFrameSql).toContain('ADD COLUMN IF NOT EXISTS given_end_frame jsonb');
    expect(endFrameSql).toContain('CHECK (given_end_frame IS NULL OR given_frame IS NOT NULL)');
  });

  it('can be sent twice, waits briefly for its lock and gives nobody new a way in', () => {
    for (const constraint of ['anime_studio_runs_duration_seconds_check', 'anime_studio_runs_end_frame_check']) {
      expect(endFrameSql.indexOf(`DROP CONSTRAINT IF EXISTS ${constraint}`)).toBeGreaterThan(-1);
      expect(endFrameSql.indexOf(`DROP CONSTRAINT IF EXISTS ${constraint}`)).toBeLessThan(endFrameSql.indexOf(`ADD CONSTRAINT ${constraint}`));
    }
    expect(endFrameSql).toContain("SET LOCAL lock_timeout = '5s'");
    expect(endFrameSql).not.toMatch(/^\s*(GRANT|CREATE POLICY)\b/im);
  });
});

describe('studio run film tries migration', () => {
  it('adds a list a run may be without, bounded, with the index the look back reads by', () => {
    expect(filmTriesSql).toMatch(/ADD COLUMN IF NOT EXISTS film_tries jsonb;/);
    expect(filmTriesSql).toContain('jsonb_array_length(film_tries) BETWEEN 1 AND 20');
    expect(filmTriesSql).toMatch(/ON public\.anime_studio_runs \(updated_at DESC\)\s+WHERE film_tries IS NOT NULL/);
  });

  it('can be sent twice, waits briefly for its lock and gives nobody new a way in', () => {
    expect(filmTriesSql.indexOf('DROP CONSTRAINT IF EXISTS anime_studio_runs_film_tries_check')).toBeLessThan(filmTriesSql.indexOf('ADD CONSTRAINT anime_studio_runs_film_tries_check'));
    expect(filmTriesSql).toContain("SET LOCAL lock_timeout = '5s'");
    expect(filmTriesSql).not.toMatch(/^\s*(GRANT|CREATE POLICY)\b/im);
  });
});

describe('studio run edit-if-refused migration', () => {
  it('leaves every run edited as it was unless the person says not, and can be sent twice', () => {
    expect(editSql).toMatch(/ADD COLUMN IF NOT EXISTS edit_if_refused boolean NOT NULL DEFAULT true;/);
    expect(editSql).toContain("SET LOCAL lock_timeout = '5s'");
    expect(editSql).not.toMatch(/^\s*(GRANT|CREATE POLICY)\b/im);
  });
});

describe('studio run unchecked-since migration', () => {
  it('gives an unread picture a clock of its own, empty for every run there is, and can be sent twice', () => {
    expect(uncheckedSql).toMatch(/ADD COLUMN IF NOT EXISTS unchecked_since timestamptz;/);
    expect(uncheckedSql).toContain("SET LOCAL lock_timeout = '5s'");
    expect(uncheckedSql).not.toMatch(/^\s*(GRANT|CREATE POLICY)\b/im);
  });
});

describe('studio run updates migration', () => {
  it('gives every run a list of messages, as long as the server keeps it, that can be sent twice', () => {
    expect(updatesSql).toMatch(/ADD COLUMN IF NOT EXISTS updates jsonb NOT NULL DEFAULT '\[\]'::jsonb;/);
    expect(updatesSql).toContain(`jsonb_array_length(updates) <= ${STUDIO_UPDATES_KEPT}`);
    expect(updatesSql.indexOf('DROP CONSTRAINT IF EXISTS anime_studio_runs_updates_check')).toBeLessThan(updatesSql.indexOf('ADD CONSTRAINT anime_studio_runs_updates_check'));
    expect(updatesSql).toContain("SET LOCAL lock_timeout = '5s'");
    expect(updatesSql).not.toMatch(/^\s*(GRANT|CREATE POLICY)\b/im);
  });
});

describe('studio run drawings, look and language migration', () => {
  it('has room for every drawing a template makes, takes a look by its own name, and gives no client anything', () => {
    const most = Number(/jsonb_array_length\(drawings\) BETWEEN 1 AND (\d+)/.exec(drawingsSql)?.[1]);
    expect(most).toBeGreaterThanOrEqual(MANGA_MOST_DRAWINGS.length + 1);
    const look = new RegExp(/look ~ '([^']+)'/.exec(drawingsSql)![1]);
    for (const { id } of MANGA_LOOKS) expect(id).toMatch(look);
    const language = new RegExp(/language ~ '([^']+)'/.exec(drawingsSql)![1]);
    for (const { id } of MANGA_LANGUAGES) expect(id).toMatch(language);
    expect(drawingsSql).toContain("SET LOCAL lock_timeout = '5s'");
    expect(drawingsSql).not.toMatch(/\bGRANT\b/);
  });

  it('leaves the wake as it was: the picture under way is still the run\'s frame generation', () => {
    expect(drawingsSql).not.toMatch(/TRIGGER|FUNCTION/);
  });

  it('keeps what is under way by its id alone, which outlives the creation when its owner deletes it', () => {
    expect(drawingsSql).toMatch(/ADD COLUMN IF NOT EXISTS started_generation_id uuid,/);
    expect(drawingsSql).not.toMatch(/REFERENCES/i);
  });

  it('finds the films still to be looked at without reading every run', () => {
    expect(drawingsSql).toMatch(/CREATE INDEX IF NOT EXISTS anime_studio_runs_film_check_pending_idx[\s\S]*WHERE \(film_check ->> 'status'\) = 'pending'/);
  });
});
