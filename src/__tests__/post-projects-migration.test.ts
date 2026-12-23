import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { MAX_POST_MEDIA_ITEMS, MAX_PROJECT_MEDIA_ITEMS } from '@/lib/post-media';
import { PROJECT_MAX_SHOTS, PROJECT_MIN_SHOTS, SHOT_TITLE_MAX_LENGTH } from '../../ugc-mobile/lib/post-project-policy/post-project-policy';

const sql = readFileSync('supabase/migrations/20261223065155_post_projects.sql', 'utf8');
/** The statements alone: the header's prose names things the statements must not do. */
const statements = sql.split('\n').filter((line) => !line.trimStart().startsWith('--')).join('\n');

describe('post projects migration', () => {
  it('holds the caps the composers and the server hold', () => {
    expect(statements).toContain(`IF v_shots < ${PROJECT_MIN_SHOTS} OR v_shots > ${PROJECT_MAX_SHOTS} THEN`);
    expect(statements).toContain(`char_length(shot_title) BETWEEN 1 AND ${SHOT_TITLE_MAX_LENGTH}`);
  });

  it('keeps every other post at five media items', () => {
    expect(statements).toContain(`sort_order < ${MAX_POST_MEDIA_ITEMS} OR (project_role IS NOT NULL`);
  });

  // Every unlock, a free one too, copies the post's media rows: five places there made a project's
  // recipe impossible to unlock.
  it('gives an unlock room for a whole project', () => {
    expect(statements).toMatch(new RegExp(
      `post_resource_purchase_media_sort_order_check\\s+CHECK \\(sort_order >= 0 AND sort_order <= ${MAX_PROJECT_MEDIA_ITEMS - 1}\\)`,
    ));
  });

  it('lets only the server write a project', () => {
    expect(statements).toMatch(/REVOKE ALL ON FUNCTION public\.save_post_project\([^)]*\[\][^)]*\)\s+FROM PUBLIC, anon, authenticated;/);
    expect(statements.match(/\bGRANT\b[^;]*;/g)).toEqual([
      expect.stringMatching(/GRANT EXECUTE ON FUNCTION public\.save_post_project\([^;]*TO service_role;/),
    ]);
    expect(statements).not.toMatch(/\bPOLICY\b/i);
  });

  // PostgREST repeats a call that raises a serialization failure, without end: an editor left open
  // in two places would have spun instead of being told.
  it('never reports a changed project as a serialization failure', () => {
    expect(statements).not.toContain('40001');
    expect(statements.match(/RAISE EXCEPTION 'PROJECT_CHANGED' USING ERRCODE = 'P0001'/g)).toHaveLength(3);
  });

  // The order itself is asserted by pgTAP (post_projects.test.sql). Nothing else about the claim,
  // which every other post's clips go through too, may change with it.
  it('puts a project’s shots behind every other clip in the feed-copy queue, and changes nothing else about it', () => {
    const claim = (text: string) => {
      const start = text.indexOf('CREATE OR REPLACE FUNCTION public.claim_media_rendition_repairs(');
      expect(start).toBeGreaterThan(-1);
      return text.slice(start, text.indexOf('$function$;', start))
        .replace(/--[^\n]*/g, '').replace(/\s+/g, ' ');
    };
    const before = claim(readFileSync('supabase/migrations/20261101090347_rendition_claim_returns_queue_order.sql', 'utf8'));
    const order = 'ORDER BY (pm.project_role = \'shot\' AND pm.sort_order > 0) IS TRUE, pm.created_at, pm.id';
    const now = claim(sql);
    expect(now).toContain(`WINDOW queue AS ( ${order} )`);
    expect(now
      .replace(`WINDOW queue AS ( ${order} ) ORDER BY row_number`, 'ORDER BY pm.created_at, pm.id')
      .replace('OVER queue AS', 'OVER (ORDER BY pm.created_at, pm.id) AS')
      .replace('OVER (queue ROWS', 'OVER (ORDER BY pm.created_at, pm.id ROWS')).toBe(before);
  });

  it('waits briefly for its locks and can be sent twice', () => {
    expect(statements).toContain("SET LOCAL lock_timeout = '5s'");
    expect(statements).toContain('BEGIN;');
    expect(statements).toContain('COMMIT;');
    expect(statements).not.toMatch(/ADD COLUMN (?!IF NOT EXISTS)/);
    expect(statements).not.toMatch(/CREATE INDEX (?!IF NOT EXISTS)/);
  });
});
