import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const read = (name: string) => fs.readFileSync(
  path.resolve(process.cwd(), 'supabase/migrations', name),
  'utf8',
);

const original = read('20260819030000_admin_post_moderation_actions.sql');
const migration = read('20261223062906_post_restore_republishes_every_hide.sql');

/** The function's statement in a migration, from its CREATE to the end of its body. */
function functionLines(sql: string): string[] {
  const start = sql.indexOf('CREATE OR REPLACE FUNCTION public.apply_admin_post_moderation(');
  const end = sql.indexOf('\n$$;', start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end).split('\n');
}

/** Whether `wanted` are all lines of `lines`, in that order (other lines may sit between them). */
function firstLineMissingInOrder(wanted: string[], lines: string[]): string | null {
  let at = 0;
  for (const line of wanted) {
    const found = lines.indexOf(line, at);
    if (found === -1) return line;
    at = found + 1;
  }
  return null;
}

const SINCE_THE_LAST_RESTORE = [
  '          WHERE removals.post_id = p_post_id',
  "            AND removals.action IN ('hide', 'take_down')",
  '            AND (',
  '              v_last_restore_id IS NULL',
  '              OR (removals.created_at, removals.id) > (v_last_restore_at, v_last_restore_id)',
  '            )',
].join('\n');

describe('post restore republishes every hide migration', () => {
  it('reads the post\'s last restore, newest first as every other reader of the audit rows does', () => {
    expect(migration).toContain([
      '    SELECT restores.created_at, restores.id',
      '    INTO v_last_restore_at, v_last_restore_id',
      '    FROM public.admin_post_moderation_actions AS restores',
      '    WHERE restores.post_id = p_post_id',
      "      AND restores.action = 'restore'",
      '    ORDER BY restores.created_at DESC, restores.id DESC',
      '    LIMIT 1;',
    ].join('\n'));
  });

  it('puts back the recipes of every hide since that restore, and only ones that still read a draft', () => {
    // The fault was the latest hide read alone: a hide of a post that is already
    // hidden records nothing, and the hide before it holds the lists.
    expect(migration).toContain([
      "      WHERE bundles.status = 'draft'",
      '        AND bundles.id IN (',
      '          SELECT unnest(removals.drafted_bundle_ids)',
      '          FROM public.admin_post_moderation_actions AS removals',
      SINCE_THE_LAST_RESTORE,
      '        )',
      '      RETURNING bundles.id',
    ].join('\n'));
    expect(migration).not.toContain('v_last_removal');
  });

  it('puts back the listings of every hide since that restore, and only ones that still read unlisted', () => {
    expect(migration).toContain([
      "      WHERE assets.status = 'unlisted'",
      '        AND assets.id IN (',
      '          SELECT unnest(removals.unlisted_asset_ids)',
      '          FROM public.admin_post_moderation_actions AS removals',
      SINCE_THE_LAST_RESTORE,
      '        )',
      '      RETURNING assets.id',
    ].join('\n'));
  });

  it('records on the restore\'s own row what that restore put back, not a copy of a hide\'s lists', () => {
    expect(migration).toContain(
      "SELECT coalesce(array_agg(id ORDER BY id), '{}'::uuid[]) INTO v_drafted FROM republished;",
    );
    expect(migration).toContain(
      "SELECT coalesce(array_agg(id ORDER BY id), '{}'::uuid[]) INTO v_unlisted FROM relisted;",
    );
    // The answer's two counts are still taken from those lists.
    expect(migration).toContain("'affected_bundle_count', coalesce(array_length(v_drafted, 1), 0)");
    expect(migration).toContain("'affected_asset_count', coalesce(array_length(v_unlisted, 1), 0)");
  });

  it('stamps each audit row from the clock once the post is locked, so one post\'s rows are in the order applied', () => {
    // now() is the transaction's start: a request that began first can be the
    // second to get the lock, and "since the last restore" would then misread.
    const lock = migration.indexOf('FROM public.posts\n  WHERE id = p_post_id\n  FOR UPDATE;');
    const stamp = migration.indexOf("v_recorded_at := timezone('utc'::text, clock_timestamp());");
    expect(lock).toBeGreaterThanOrEqual(0);
    expect(stamp).toBeGreaterThan(lock);
    expect(migration).toMatch(/idempotency_key,\n {4}created_at\n {2}\) VALUES \(/);
    expect(migration).toMatch(/v_key,\n {4}-- Changed \(3\)\.\n {4}v_recorded_at\n {2}\)/);
  });

  it('changes nothing else of the function', () => {
    // Every line of the function as first written, but for the restore's reading
    // of the hides and three lines the changes above replace, is still there in
    // the same order: the hide, the take-down, the refusals, the replay and the
    // answer.
    const before = functionLines(original);
    const from = before.indexOf('    -- Reverse exactly what the most recent removal moved, and nothing else.');
    const to = before.indexOf('  END IF;', from);
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);

    const replaced = new Set([
      '  v_last_removal public.admin_post_moderation_actions%ROWTYPE;',
      '    idempotency_key',
      '    v_key',
    ]);
    const kept = [...before.slice(0, from), ...before.slice(to)].filter((line) => !replaced.has(line));
    expect(kept.length).toBeGreaterThan(200);
    expect(firstLineMissingInOrder(kept, functionLines(migration))).toBeNull();
  });

  it('keeps the signature, the definer rights, the search path and the service-role-only grant', () => {
    expect(migration).toContain([
      'CREATE OR REPLACE FUNCTION public.apply_admin_post_moderation(',
      '  p_post_id uuid,',
      '  p_reviewer_id uuid,',
      '  p_action text,',
      '  p_reason text,',
      '  p_idempotency_key text',
      ')',
      'RETURNS jsonb',
      'LANGUAGE plpgsql',
      'SECURITY DEFINER',
      'SET search_path = public, pg_temp',
    ].join('\n'));
    expect(migration).toContain(
      'REVOKE ALL ON FUNCTION public.apply_admin_post_moderation(uuid, uuid, text, text, text)\n  FROM PUBLIC, anon, authenticated;',
    );
    expect(migration).toContain(
      'GRANT EXECUTE ON FUNCTION public.apply_admin_post_moderation(uuid, uuid, text, text, text)\n  TO service_role;',
    );
  });

  it('replaces one function and touches no table, index or stored row', () => {
    const statements = migration
      .split('\n')
      .filter((line) => !line.trimStart().startsWith('--'))
      .join('\n');
    expect(statements.match(/CREATE OR REPLACE FUNCTION/g)).toHaveLength(1);
    expect(statements).not.toMatch(/\b(ALTER|DROP|TRUNCATE|CREATE (TABLE|INDEX|UNIQUE INDEX|TRIGGER|POLICY))\b/);
    expect(statements).not.toMatch(/DELETE FROM/);
  });
});
