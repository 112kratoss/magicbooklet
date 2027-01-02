import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const read = (name: string) => fs.readFileSync(
  path.resolve(process.cwd(), 'supabase/migrations', name),
  'utf8',
);

const original = read('20260819030000_admin_post_moderation_actions.sql');
const migration = read('20270101232642_post_restore_republishes_every_hide.sql');

/** The function's statement in a migration, from its CREATE to the end of its body. */
function functionText(sql: string): string {
  const start = sql.indexOf('CREATE OR REPLACE FUNCTION public.apply_admin_post_moderation(');
  const end = sql.indexOf('\n$$;', start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return sql.slice(start, end + '\n$$;'.length);
}

/** `text` without the part from `from` up to the end of the branch it sits in, and that part. */
function cutToEndOfBranch(text: string, from: string): { rest: string; part: string } {
  const start = text.indexOf(from);
  const end = text.indexOf('\n  END IF;', start);
  expect(start).toBeGreaterThan(0);
  expect(end).toBeGreaterThan(start);
  return { rest: text.slice(0, start) + text.slice(end), part: text.slice(start, end) };
}

const RESTORE_PUTS_BACK = '    -- Changed (1). Reverse what every removal since the post\'s last restore';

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
      '      WHERE v_may_offer',
      '        AND bundles.post_id = p_post_id',
      "        AND bundles.status = 'draft'",
      '        AND bundles.retired_at IS NULL',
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
      '      WHERE v_may_list',
      '        AND assets.post_id = p_post_id',
      "        AND assets.status = 'unlisted'",
      '        AND NOT EXISTS (',
      '          SELECT 1',
      '          FROM public.post_resource_bundles AS retired',
      '          WHERE retired.post_id = p_post_id',
      '            AND retired.retired_at IS NOT NULL',
      '        )',
      '        AND assets.id IN (',
      '          SELECT unnest(removals.unlisted_asset_ids)',
      '          FROM public.admin_post_moderation_actions AS removals',
      SINCE_THE_LAST_RESTORE,
      '        )',
      '      RETURNING assets.id',
    ].join('\n'));
  });

  it('offers only what the post may offer as it stands, so a restore never fails for its recipe', () => {
    // A recipe's write rules refuse a private post and an account being deleted,
    // and the refusal used to take the whole restore with it.
    expect(migration).toContain([
      '    v_may_offer := v_post.archived_at IS NULL',
      "      AND v_post.visibility IN ('public', 'unlisted')",
      '      AND NOT public.is_account_deletion_requested(v_post.user_id);',
      "    v_may_list := v_may_offer AND v_post.visibility = 'public';",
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

  it('changes nothing else of the function, by a line taken out or a line put in', () => {
    // With the restore's reading of the hides cut out of both, and the lines the
    // changes add undone one by one, the two functions are the same text: the
    // hide, the take-down, the refusals, the replay, a restored post's own
    // status and the answer.
    const before = cutToEndOfBranch(
      functionText(original),
      '    -- Reverse exactly what the most recent removal moved, and nothing else.',
    );
    const after = cutToEndOfBranch(functionText(migration), RESTORE_PUTS_BACK);

    const undone: Array<[added: string, was: string]> = [
      [
        [
          "  -- Changed (3): this action's place in the post's history.",
          '  v_recorded_at timestamptz;',
          "  -- Changed (1): the post's last restore, when it has one.",
          '  v_last_restore_at timestamptz;',
          '  v_last_restore_id uuid;',
          '  -- Changed (4): what the post may offer as it stands.',
          '  v_may_offer boolean;',
          '  v_may_list boolean;',
          '',
        ].join('\n'),
        '',
      ],
      [
        [
          "  -- Changed (3). Read from the clock now that the post's lock is held, so the",
          '  -- audit rows of one post are in the order their actions were applied. The',
          '  -- restore below depends on that order.',
          "  v_recorded_at := timezone('utc'::text, clock_timestamp());",
          '',
          '',
        ].join('\n'),
        '',
      ],
      ['    idempotency_key,\n    created_at\n  ) VALUES (', '    idempotency_key\n  ) VALUES ('],
      ['    v_key,\n    -- Changed (3).\n    v_recorded_at\n  )', '    v_key\n  )'],
    ];
    let rest = after.rest;
    for (const [added, was] of undone) {
      expect(rest.split(added)).toHaveLength(2);
      rest = rest.replace(added, () => was);
    }
    const lastRemoval = '  v_last_removal public.admin_post_moderation_actions%ROWTYPE;\n';
    expect(before.rest).toContain(lastRemoval);
    expect(rest).toBe(before.rest.replace(lastRemoval, ''));

    // And the part cut out writes to the recipes and the listings, once each.
    const writes = after.part.split('\n').filter((line) => /\b(UPDATE|INSERT INTO|DELETE FROM) /.test(line));
    expect(writes.map((line) => line.trim())).toEqual([
      'UPDATE public.post_resource_bundles AS bundles',
      'UPDATE public.marketplace_assets AS assets',
    ]);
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

  it('holds that one function and its grant, and no other statement', () => {
    const beside = migration
      .replace(functionText(migration), () => '')
      .split('\n')
      .filter((line) => line.trim() !== '' && !line.startsWith('--'));
    expect(beside).toEqual([
      'REVOKE ALL ON FUNCTION public.apply_admin_post_moderation(uuid, uuid, text, text, text)',
      '  FROM PUBLIC, anon, authenticated;',
      'GRANT EXECUTE ON FUNCTION public.apply_admin_post_moderation(uuid, uuid, text, text, text)',
      '  TO service_role;',
    ]);
  });
});
