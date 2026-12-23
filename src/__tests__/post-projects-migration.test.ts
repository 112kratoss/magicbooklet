import { readFileSync } from 'node:fs';

import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { MAX_POST_MEDIA_ITEMS, MAX_PROJECT_MEDIA_ITEMS, type PostMediaPersistInput } from '@/lib/post-media';
import { savePostProjectAtomically } from '@/lib/post-resource-bundles-server';
import { PROJECT_MAX_SHOTS, PROJECT_MIN_SHOTS, SHOT_TITLE_MAX_LENGTH } from '../../ugc-mobile/lib/post-project-policy/post-project-policy';

vi.mock('server-only', () => ({}));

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

  // Every service suite stands in for the call, so one wrong name would pass all of them and fail
  // every real save.
  describe('and the server name the same things', () => {
    const save = statements.slice(statements.indexOf('FUNCTION public.save_post_project('), statements.indexOf('REVOKE ALL ON FUNCTION public.save_post_project'));
    const names = (text: string, pattern: RegExp) => [...new Set([...text.matchAll(pattern)].map((match) => match[1]!))].sort();
    /** A file put in the project, as the copiers answer it (`post-file-copies.ts`). */
    const added = {
      mediaKey: 'shot-1', storagePath: 'private-posts/p/shot-1/a.png', previewStoragePath: 'p', displayStoragePath: 'd', previewThumbhash: 't',
      previewStatus: 'ready', previewAttemptCount: 1, previewError: null, previewGeneratedAt: '2026-12-23T00:00:00Z', mediaKind: 'image',
      contentType: 'image/png', originalName: 'a.png', width: 1, height: 1, durationSeconds: null, sortOrder: 0, generationId: 'g',
    } satisfies PostMediaPersistInput;
    const call = async () => {
      const rpc = vi.fn(async () => ({
        data: [{ post_id: 'p', visibility: 'public', bundle_id: null, bundle_status: 'published', media_ids: ['a', 'b'], visibility_before: 'unlisted', is_nsfw_before: true }],
        error: null,
      }));
      const saved = await savePostProjectAtomically({
        supabase: { rpc } as unknown as SupabaseClient,
        postId: 'p',
        ownerUserId: 'o',
        items: [{ id: 'a', projectRole: 'final_cut', shotTitle: null }, { ...added, projectRole: 'shot', shotTitle: 'One' }],
        base: { items: [{ id: 'a', title: null }], visibility: 'public', title: 'Part one', description: null, body: null },
        patch: { title: 'Part 1' },
        bundle: { accessMode: 'free', resources: { items: [], allowRemix: true } } as never,
      });
      const [[name, args]] = rpc.mock.calls as unknown as [[string, Record<string, unknown>]];
      return { name, args, saved };
    };

    it('in the call', async () => {
      const { name, args } = await call();
      expect(name).toBe('save_post_project');
      expect(Object.keys(args).sort()).toEqual(names(save.slice(0, save.indexOf('RETURNS TABLE')), /\b(p_[a-z_]+)\s+(?:uuid|jsonb|boolean|text)/g));
      expect(args).toMatchObject({ p_has_bundle: true, p_post_patch: { title: 'Part 1' } });
      // Left out, each is the function's own default.
      expect(names(save, /\b(p_[a-z_]+) [a-z]+ DEFAULT/g)).toEqual(['p_base', 'p_bundle', 'p_has_bundle', 'p_post_patch']);
    });

    // One name off and no project could ever be saved again: it is compared whole.
    it('in the project a save was checked as', async () => {
      const { args } = await call();
      const [, words] = save.match(/jsonb_build_object\(([^)]+)\) AS words/)!;
      expect(Object.keys(args.p_base as object).sort()).toEqual([...names(words!, /'([a-z]+)', project\./g), 'items'].sort());
      expect(save).toContain("jsonb_build_object('items', v_standing)");
      expect(save).toContain("jsonb_build_object('id', media.id, 'title', media.shot_title)");
    });

    it('in an item', async () => {
      const read = names(save, /item->>?'([A-Za-z]+)'/g).filter((name) => name !== 'title');
      // Its place is the list's.
      expect(read).toEqual([...Object.keys(added).filter((name) => name !== 'sortOrder'), 'id', 'projectRole', 'shotTitle'].sort());
    });

    it('in the answer', async () => {
      expect((await call()).saved).toEqual({
        postId: 'p', visibility: 'public', bundleId: null, bundleStatus: 'published', mediaIds: ['a', 'b'], before: { visibility: 'unlisted', isNsfw: true },
      });
      const answered = save.slice(save.indexOf('RETURNS TABLE('), save.indexOf('LANGUAGE plpgsql'));
      expect(names(answered, /\b([a-z_]+) (?:uuid|text|boolean)/g)).toEqual(
        ['bundle_id', 'bundle_status', 'is_nsfw_before', 'media_ids', 'post_id', 'visibility', 'visibility_before'],
      );
    });
  });

  it('lets only the server write a project', () => {
    expect(statements).toMatch(/REVOKE ALL ON FUNCTION public\.save_post_project\([^)]*\)\s+FROM PUBLIC, anon, authenticated;/);
    expect(statements.match(/\bGRANT\b[^;]*;/g)).toEqual([
      expect.stringMatching(/GRANT EXECUTE ON FUNCTION public\.save_post_project\([^;]*TO service_role;/),
    ]);
    expect(statements).not.toMatch(/\bPOLICY\b/i);
  });

  // PostgREST repeats a call that raises a serialization failure, without end: an editor left open
  // in two places would have spun instead of being told.
  it('never reports a changed project as a serialization failure', () => {
    expect(statements).not.toContain('40001');
    expect(statements.match(/RAISE EXCEPTION 'PROJECT_CHANGED' USING ERRCODE = 'P0001'/g)).toHaveLength(2);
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
    expect(statements).not.toMatch(/CREATE (?:FUNCTION|VIEW)/);
    expect(statements).toMatch(/DROP TRIGGER IF EXISTS generations_mark_purchase_media[^;]*;\s+CREATE TRIGGER generations_mark_purchase_media/);
  });
});
