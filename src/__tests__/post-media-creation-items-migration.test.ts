import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync('supabase/migrations/20261222231551_post_media_creation_items.sql', 'utf8');
/** The statements alone: the header's prose names things the statements must not do. */
const statements = sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');

describe('post media creation items migration', () => {
  it('adds the creation link to a media row, cleared when the creation is deleted', () => {
    expect(statements).toContain('ALTER TABLE public.post_media');
    expect(statements).toContain('ADD COLUMN IF NOT EXISTS generation_id uuid');
    expect(statements).toMatch(/REFERENCES public\.generations\(id\) ON DELETE SET NULL/);
  });

  it('lets a creation sit in a post once, and in several posts', () => {
    expect(statements).toMatch(
      /CREATE UNIQUE INDEX IF NOT EXISTS post_media_post_generation_key\s+ON public\.post_media \(post_id, generation_id\)\s+WHERE generation_id IS NOT NULL/,
    );
    // The lookup by creation is not unique: the owner's decision of 2026-12-22.
    expect(statements).toMatch(
      /CREATE INDEX IF NOT EXISTS post_media_generation_id_idx\s+ON public\.post_media \(generation_id\)\s+WHERE generation_id IS NOT NULL/,
    );
    expect(statements).not.toMatch(/CREATE UNIQUE INDEX[^;]*\(generation_id\)/);
  });

  it('grants nothing: post_media stays a service-layer table', () => {
    expect(statements).not.toMatch(/\bGRANT\b/i);
    expect(statements).not.toMatch(/\bPOLICY\b/i);
  });

  it('waits briefly for its locks and can be sent twice', () => {
    expect(statements).toContain("SET LOCAL lock_timeout = '5s'");
    expect(statements).toContain('BEGIN;');
    expect(statements).toContain('COMMIT;');
    expect(statements.match(/IF NOT EXISTS/g)).toHaveLength(3);
  });

  it('leaves the creation and its own post alone', () => {
    expect(statements).not.toContain('public.posts');
    expect(statements).not.toContain('is_public');
    expect(statements).not.toContain('showcase_asset_path');
  });
});
