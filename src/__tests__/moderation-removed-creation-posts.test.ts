import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { createStoredRows, databaseError } from '@/__tests__/fixtures/stored-rows';
import {
  creationOfRemovalHideKey,
  creationRemovalHideKey,
  creationRestoreKeyFor,
  loadCreationRemovalHides,
  pagedReadIsDone,
} from '@/lib/creation-removal-post-hides';
import {
  applyPostModerationAction,
  hidePostsShowingRemovedCreation,
  listPostsShowingSameCreations,
  restorePostsHiddenForCreation,
  type PostModerationActionResult,
} from '@/lib/moderation-ops';

/**
 * An operator's removal of a creation and the posts that hold it (second review of PR 1156,
 * finding 1; third review, findings 1, 2, 5, 8 and 10).
 *
 * A removal marks the creation and nothing else: no read of a post asks its creations' state, so
 * the creation's own post and every post of several that holds it kept showing the picture. The
 * removal now hides every post that holds the creation and is not already down, whatever its
 * state: one that is private or archived today cannot be shown later, by an edit that raced the
 * removal or after its creator deleted the removed creation.
 */

const REMOVED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SHOWN = 'dddddddd-dddd-4ddd-8ddd-dddddddddd01';
const BY_LINK = 'dddddddd-dddd-4ddd-8ddd-dddddddddd02';
const PRIVATE = 'dddddddd-dddd-4ddd-8ddd-dddddddddd03';
const ARCHIVED = 'dddddddd-dddd-4ddd-8ddd-dddddddddd04';
const HIDDEN = 'dddddddd-dddd-4ddd-8ddd-dddddddddd05';
const UNRELATED = 'dddddddd-dddd-4ddd-8ddd-dddddddddd06';
const FLAGGED = 'dddddddd-dddd-4ddd-8ddd-dddddddddd07';
const OWN_POST = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const REVIEWER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const REMOVED_AT = '2026-12-23T01:00:00.000Z';
/** Every post that holds the removed creation and is not already down. */
const TO_HIDE = [SHOWN, BY_LINK, PRIVATE, ARCHIVED, FLAGGED, OWN_POST];

const post = (id: string, overrides: Record<string, unknown> = {}) => (
  { id, generation_id: null, visibility: 'public', archived_at: null, review_status: 'visible', reviewed_at: null, ...overrides }
);

function rows(overrides: Record<string, unknown> = {}) {
  return createStoredRows({
    generations: [
      { id: REMOVED, moderation_removed_at: REMOVED_AT },
      { id: OTHER, moderation_removed_at: null },
    ],
    post_media: [
      { id: 'row-1', post_id: SHOWN, generation_id: REMOVED },
      { id: 'row-2', post_id: SHOWN, generation_id: OTHER },
      { id: 'row-3', post_id: BY_LINK, generation_id: REMOVED },
      { id: 'row-4', post_id: PRIVATE, generation_id: REMOVED },
      { id: 'row-5', post_id: ARCHIVED, generation_id: REMOVED },
      { id: 'row-6', post_id: HIDDEN, generation_id: REMOVED },
      { id: 'row-7', post_id: UNRELATED, generation_id: OTHER },
      { id: 'row-8', post_id: FLAGGED, generation_id: REMOVED },
    ],
    posts: [
      post(SHOWN),
      post(BY_LINK, { visibility: 'unlisted' }),
      post(PRIVATE, { visibility: 'private' }),
      post(ARCHIVED, { archived_at: '2026-12-20T00:00:00Z' }),
      post(HIDDEN, { review_status: 'hidden', reviewed_at: '2026-12-01T00:00:00Z' }),
      post(UNRELATED),
      post(FLAGGED, { review_status: 'flagged', reviewed_at: '2026-12-10T00:00:00Z' }),
      post(OWN_POST, { generation_id: REMOVED }),
    ],
    admin_post_moderation_actions: [],
    post_reports: [],
    ...overrides,
  } as never);
}

type Stored = ReturnType<typeof createStoredRows>;
type HideOutcome = 'applied' | 'already_applied' | 'invalid' | 'throws' | 'throws_after_hiding';

const answer = (postId: string, status: PostModerationActionResult['status']): PostModerationActionResult => ({
  status,
  actionId: `action-${postId}`,
  postId,
  action: 'hide',
  postReviewStatus: 'hidden',
  postReviewStatusBefore: 'visible',
  mediaRevocationRequired: false,
  resolvedReportCount: 0,
  affectedBundleCount: 0,
  affectedAssetCount: 0,
  error: null,
});

/**
 * The post's own hide, as the database leaves it: `applied` marks the stored post hidden. A post
 * named in `outcomes` answers otherwise: `already_applied` and `invalid` change nothing, `throws`
 * fails before the hide, and `throws_after_hiding` is the hide that stands whose queued public
 * copies were not all gone yet (`applyPostModerationAction` throws after its commit).
 */
function hideAction(stored: Stored, outcomes: Record<string, HideOutcome> = {}) {
  return vi.fn(async (_client: SupabaseClient, options: { postId: string; idempotencyKey: string }): Promise<PostModerationActionResult> => {
    const outcome = outcomes[options.postId] ?? 'applied';
    if (outcome === 'throws') throw new Error('rpc failed');
    if (outcome === 'applied' || outcome === 'throws_after_hiding') {
      await stored.client.from('posts').update({ review_status: 'hidden', reviewed_at: '2026-12-23T01:00:05Z' }).eq('id', options.postId);
    }
    if (outcome === 'throws_after_hiding') throw new Error('Public copies of the hidden post\'s media are still queued for removal');
    return answer(options.postId, outcome === 'applied' ? 'applied' : outcome);
  });
}

describe('hidePostsShowingRemovedCreation', () => {
  const ask = (stored: Stored, outcomes: Record<string, HideOutcome> = {}, generationId = REMOVED) => {
    const apply = hideAction(stored, outcomes);
    return hidePostsShowingRemovedCreation(
      stored.client as unknown as SupabaseClient,
      { generationId, reviewerId: REVIEWER, reason: 'Depicts a real person without consent.' },
      apply as never,
    ).then((sweep) => ({ sweep, apply }));
  };
  const asked = (apply: ReturnType<typeof hideAction>) => apply.mock.calls.map(([, options]) => options.postId);

  it('hides every post that holds the removed creation: its own post and each post of several', async () => {
    const { sweep, apply } = await ask(rows());
    expect(sweep.creationRemoved).toBe(true);
    expect([...sweep.hiddenPostIds].sort()).toEqual([...TO_HIDE].sort());
    expect(apply).toHaveBeenCalledWith(expect.anything(), {
      postId: SHOWN,
      reviewerId: REVIEWER,
      action: 'hide',
      reason: 'Shows a creation removed by moderation. Depicts a real person without consent.',
      idempotencyKey: `creation-removal:${REMOVED}:${REMOVED_AT}:${SHOWN}:unreviewed`,
    });
  });

  it('hides the ones nobody is shown today too: private, archived, and flagged by an open report', async () => {
    const { apply } = await ask(rows());
    for (const postId of [PRIVATE, ARCHIVED, FLAGGED]) expect(asked(apply)).toContain(postId);
  });

  it('starts with the posts on show', async () => {
    const { apply } = await ask(rows());
    const order = asked(apply);
    const onShow = [SHOWN, BY_LINK, OWN_POST].map((postId) => order.indexOf(postId));
    const notOnShow = [PRIVATE, ARCHIVED, FLAGGED].map((postId) => order.indexOf(postId));
    expect(Math.max(...onShow)).toBeLessThan(Math.min(...notOnShow));
  });

  it('leaves alone a post already down and one that does not hold the creation', async () => {
    const { sweep, apply } = await ask(rows());
    for (const untouched of [HIDDEN, UNRELATED]) {
      expect(asked(apply)).not.toContain(untouched);
      expect(sweep.hiddenPostIds).not.toContain(untouched);
    }
  });

  it('does nothing for a creation that is not removed', async () => {
    const { sweep, apply } = await ask(rows(), {}, OTHER);
    expect(sweep).toEqual({ creationRemoved: false, hiddenPostIds: [] });
    expect(apply).not.toHaveBeenCalled();
  });

  it('tries every post when one hide fails, then throws for the posts still up', async () => {
    const stored = rows();
    const apply = hideAction(stored, { [SHOWN]: 'throws' });
    await expect(hidePostsShowingRemovedCreation(
      stored.client as unknown as SupabaseClient,
      { generationId: REMOVED, reviewerId: REVIEWER, reason: 'Depicts a real person without consent.' },
      apply as never,
    )).rejects.toThrow(/^1 post that holds the removed creation could not be hidden/);
    expect(asked(apply).sort()).toEqual([...TO_HIDE].sort());
  });

  it('counts a hide that stands as hidden though its public copies were still queued', async () => {
    const { sweep } = await ask(rows(), { [SHOWN]: 'throws_after_hiding' });
    expect(sweep.hiddenPostIds).toContain(SHOWN);
    expect(sweep.hiddenPostIds).toHaveLength(TO_HIDE.length);
  });

  it('reports a post as hidden only when it reads hidden: an answer that changed nothing throws', async () => {
    await expect(ask(rows(), { [BY_LINK]: 'already_applied' })).rejects.toThrow(/^1 post that holds the removed creation could not be hidden/);
    await expect(ask(rows(), { [BY_LINK]: 'invalid' })).rejects.toThrow(/^1 post that holds the removed creation could not be hidden/);
  });

  it('finishes on a second try: the posts the first hid are left, the rest are hidden', async () => {
    const stored = rows();
    await expect(ask(stored, { [SHOWN]: 'throws', [PRIVATE]: 'throws' })).rejects.toThrow(/^2 posts that hold the removed creation could not be hidden/);
    const { sweep, apply } = await ask(stored);
    expect(asked(apply).sort()).toEqual([SHOWN, PRIVATE].sort());
    expect([...sweep.hiddenPostIds].sort()).toEqual([SHOWN, PRIVATE].sort());
  });

  it('keys a hide by the removal and by the post’s last moderation action', async () => {
    const keysOf = (apply: ReturnType<typeof hideAction>) => Object.fromEntries(
      apply.mock.calls.map(([, options]) => [options.postId, options.idempotencyKey]),
    );
    const first = keysOf((await ask(rows())).apply);
    // The same removal asked twice at once reads the same posts: one key for each.
    expect(keysOf((await ask(rows())).apply)).toEqual(first);
    // A post an operator restored since the hide reads a later action, so it can be hidden again.
    expect(first[FLAGGED]).toBe(`creation-removal:${REMOVED}:${REMOVED_AT}:${FLAGGED}:2026-12-10T00:00:00Z`);
    // A later removal of the same creation is another removal.
    const later = keysOf((await ask(rows({ generations: [{ id: REMOVED, moderation_removed_at: '2026-12-25T00:00:00.000Z' }] }))).apply);
    expect(later[SHOWN]).not.toBe(first[SHOWN]);
  });

  it('reads a creation held by more posts than one page of rows', async () => {
    const many = Array.from({ length: 1205 }, (_, index) => `dddddddd-dddd-4ddd-8ddd-${String(index).padStart(12, '0')}`);
    const stored = rows({
      post_media: many.map((postId, index) => ({ id: `row-${index}`, post_id: postId, generation_id: REMOVED })),
      posts: many.map((postId) => post(postId)),
    });
    const { sweep } = await ask(stored);
    expect(sweep.hiddenPostIds).toHaveLength(1205);
  });

  it('keeps a long reason inside what the audit row takes', async () => {
    const { apply } = await ask(rows());
    const stored = rows();
    const long = hideAction(stored);
    await hidePostsShowingRemovedCreation(
      stored.client as unknown as SupabaseClient,
      { generationId: REMOVED, reviewerId: REVIEWER, reason: 'x'.repeat(1000) },
      long as never,
    );
    expect((long.mock.calls[0]?.[1] as unknown as { reason: string }).reason.length).toBeLessThanOrEqual(1000);
    expect(apply).toHaveBeenCalled();
  });

  it('throws when it cannot read the posts, so the operator is told and tries again', async () => {
    await expect(ask(rows({ post_media: databaseError('57014', 'canceling statement due to statement timeout') }))).rejects.toBeTruthy();
  });
});

describe('listPostsShowingSameCreations', () => {
  const ask = (postId: string) => listPostsShowingSameCreations(rows().client as unknown as SupabaseClient, postId);

  it('names the posts of several on show that hold a hidden post’s creation', async () => {
    expect((await ask(OWN_POST)).sort()).toEqual([SHOWN, BY_LINK].sort());
  });

  it('names, for a post of several, the other posts on show with any of its creations', async () => {
    // SHOWN holds both creations: the removed one's other posts and the other one's.
    expect((await ask(SHOWN)).sort()).toEqual([BY_LINK, UNRELATED, OWN_POST].sort());
  });

  it('names none for a post with no creation', async () => {
    const stored = createStoredRows({
      generations: [],
      post_media: [{ id: 'row-1', post_id: SHOWN, generation_id: null }],
      posts: [post(SHOWN)],
    } as never);
    expect(await listPostsShowingSameCreations(stored.client as unknown as SupabaseClient, SHOWN)).toEqual([]);
  });
});

const removalKey = (postId: string, generationId = REMOVED) => (
  creationRemovalHideKey({ generationId, removedAt: REMOVED_AT, postId, reviewedAt: null })
);
const action = (id: string, postId: string, key: string, createdAt: string, kind = 'hide') => (
  { id, post_id: postId, action: kind, idempotency_key: key, created_at: createdAt }
);

describe('the hides a removal makes, told from a hide made by hand', () => {
  it('reads the creation back from the key, and none from a key made by hand', () => {
    expect(creationOfRemovalHideKey(removalKey(SHOWN))).toBe(REMOVED);
    expect(creationOfRemovalHideKey('0b9f3a52-6f0c-4f6e-9a55-3a3f6f1d2c11')).toBeNull();
    expect(creationOfRemovalHideKey('creation-removal:not-a-uuid')).toBeNull();
    expect(creationOfRemovalHideKey(null)).toBeNull();
  });

  it('goes by a post’s latest hide or take-down, whatever order the rows come in', async () => {
    const stored = createStoredRows({
      admin_post_moderation_actions: [
        action('a1', SHOWN, removalKey(SHOWN), '2026-12-23T01:00:05Z'),
        // Hidden for the removal, then taken down by hand: the hand's ruling is the latest.
        action('a3', BY_LINK, 'by-hand-2', '2026-12-23T02:00:00Z', 'take_down'),
        action('a2', BY_LINK, removalKey(BY_LINK), '2026-12-23T01:00:05Z'),
        // Hidden by hand, then restored, then hidden for the removal. A restore is no hide.
        action('a4', PRIVATE, 'by-hand-1', '2026-12-01T00:00:00Z'),
        action('a6', PRIVATE, 'restore-1', '2026-12-24T00:00:00Z', 'restore'),
        action('a5', PRIVATE, removalKey(PRIVATE), '2026-12-23T01:00:05Z'),
        action('a7', HIDDEN, 'by-hand-3', '2026-12-01T00:00:00Z'),
      ],
      post_reports: [],
    } as never);
    const hides = await loadCreationRemovalHides(stored.client as unknown as SupabaseClient, [SHOWN, BY_LINK, PRIVATE, HIDDEN, UNRELATED]);
    expect([...hides.keys()].sort()).toEqual([SHOWN, PRIVATE].sort());
    expect(hides.get(SHOWN)).toEqual({ generationId: REMOVED, hideKey: removalKey(SHOWN) });
  });

  // Fourth review of PR 1156, finding 3. A report's take-down writes no row of the audit table:
  // it marks the report. A post a removal hid first and a report then took down read as down for
  // the removal alone, so its other creations were free to be posted again.
  it('reads a report upheld on the post as a ruling on the post, though the removal hid it first', async () => {
    const stored = createStoredRows({
      admin_post_moderation_actions: [
        action('a1', SHOWN, removalKey(SHOWN), '2026-12-23T01:00:05Z'),
        action('a2', BY_LINK, removalKey(BY_LINK), '2026-12-23T01:00:05Z'),
      ],
      post_reports: [
        { id: 'r1', post_id: SHOWN, resolution_action: 'take_down' },
        // Dismissed, and still open: neither is a ruling on the post.
        { id: 'r2', post_id: BY_LINK, resolution_action: 'dismiss' },
        { id: 'r3', post_id: BY_LINK, resolution_action: null },
      ],
    } as never);
    const hides = await loadCreationRemovalHides(stored.client as unknown as SupabaseClient, [SHOWN, BY_LINK]);
    expect([...hides.keys()]).toEqual([BY_LINK]);
  });

  it('throws when the reports cannot be read: a guess would free a taken-down post’s creations', async () => {
    const stored = createStoredRows({
      admin_post_moderation_actions: [action('a1', SHOWN, removalKey(SHOWN), '2026-12-23T01:00:05Z')],
      post_reports: databaseError('57014', 'canceling statement due to statement timeout'),
    } as never);
    await expect(loadCreationRemovalHides(stored.client as unknown as SupabaseClient, [SHOWN])).rejects.toBeTruthy();
  });

  // Sixth review of PR 1156, minor note 5. A page shorter than the one asked for ended the read,
  // which is right only while the Data API's row cap is no lower than the page. Under a lower cap
  // the first page came back short and the rest was never read.
  describe('read a page at a time', () => {
    /** A Data API that answers at most `cap` rows a request, with the exact total when asked for it. */
    const capped = (tables: Record<string, Array<Record<string, unknown>>>, cap: number) => {
      const reads: string[] = [];
      const client = {
        from(table: string) {
          let rows = [...(tables[table] ?? [])];
          let from = 0;
          let to = Number.POSITIVE_INFINITY;
          let counted = false;
          const query = {
            select(_columns: string, options?: { count?: string }) { counted = options?.count === 'exact'; return query; },
            in(column: string, values: unknown[]) { rows = rows.filter((row) => values.includes(row[column])); return query; },
            eq(column: string, value: unknown) { rows = rows.filter((row) => row[column] === value); return query; },
            order() { return query; },
            range(start: number, end: number) { from = start; to = end; return query; },
            then(resolve: (value: { data: unknown; error: null; count: number | null }) => void) {
              reads.push(`${table}:${from}`);
              const page = rows.slice(from, Math.min(to + 1, from + cap));
              return Promise.resolve({ data: page, error: null, count: counted ? rows.length : null }).then(resolve);
            },
          };
          return query;
        },
      };
      return { client: client as unknown as SupabaseClient, reads };
    };

    it('reads to the end under a row cap lower than its page', async () => {
      const stored = capped({
        admin_post_moderation_actions: [
          // Oldest first, so that the removal's hide of SHOWN is on the last page.
          action('a1', SHOWN, 'by-hand-1', '2026-12-23T01:00:01Z'),
          action('a2', BY_LINK, removalKey(BY_LINK), '2026-12-23T01:00:02Z'),
          action('a3', PRIVATE, removalKey(PRIVATE), '2026-12-23T01:00:03Z'),
          action('a4', BY_LINK, 'by-hand-2', '2026-12-23T01:00:04Z'),
          action('a5', SHOWN, removalKey(SHOWN), '2026-12-23T01:00:05Z'),
        ],
        post_reports: [
          { id: 'r1', post_id: SHOWN, resolution_action: 'dismiss' },
          { id: 'r2', post_id: SHOWN, resolution_action: 'dismiss' },
          { id: 'r3', post_id: PRIVATE, resolution_action: 'take_down' },
        ],
      }, 2);
      const hides = await loadCreationRemovalHides(stored.client, [SHOWN, BY_LINK, PRIVATE]);
      // SHOWN's latest hide is the removal's (read on the third page); BY_LINK's is by hand; the
      // report upheld on PRIVATE is a ruling on the post.
      expect([...hides.keys()]).toEqual([SHOWN]);
      expect(stored.reads.filter((read) => read.startsWith('admin_post_moderation_actions'))).toEqual([
        'admin_post_moderation_actions:0', 'admin_post_moderation_actions:2', 'admin_post_moderation_actions:4',
      ]);
    });

    it('ends on the total, on an empty page, or on a short page where no total is told', () => {
      expect(pagedReadIsDone(2, 2, 5, 1000)).toBe(false);
      expect(pagedReadIsDone(1, 5, 5, 1000)).toBe(true);
      expect(pagedReadIsDone(0, 4, 5, 1000)).toBe(true);
      expect(pagedReadIsDone(1000, 1000, null, 1000)).toBe(false);
      expect(pagedReadIsDone(3, 3, undefined, 1000)).toBe(true);
    });
  });
});

// A removal that is undone. What its fix turned up on a real database: the database refuses to
// make a creation public again while its own post is hidden, and a post is not restored while it
// holds a removed creation, so the creation's restore brings the posts hidden for it back itself.
describe('restorePostsHiddenForCreation', () => {
  /** The creation as it reads once its restore stands, with the posts its removal left down. */
  const hiddenRows = (overrides: Record<string, unknown> = {}) => rows({
    generations: [{ id: REMOVED, moderation_removed_at: null }, { id: OTHER, moderation_removed_at: null }],
    posts: [
      post(SHOWN, { review_status: 'hidden' }),
      // Restored since by an operator: no longer down.
      post(BY_LINK, { visibility: 'unlisted' }),
      // Down, but by hand.
      post(HIDDEN, { review_status: 'hidden' }),
      post(OWN_POST, { generation_id: REMOVED, review_status: 'hidden' }),
      // Does not hold the creation.
      post(UNRELATED, { review_status: 'hidden' }),
    ],
    admin_post_moderation_actions: [
      action('a1', SHOWN, removalKey(SHOWN), '2026-12-23T01:00:05Z'),
      action('a2', BY_LINK, removalKey(BY_LINK), '2026-12-23T01:00:05Z'),
      action('a3', HIDDEN, 'by-hand-1', '2026-12-01T00:00:00Z'),
      action('a4', OWN_POST, removalKey(OWN_POST), '2026-12-23T01:00:05Z'),
      action('a5', UNRELATED, removalKey(UNRELATED, OTHER), '2026-12-23T01:00:05Z'),
    ],
    ...overrides,
  });
  const stillRemoved = { generations: [{ id: REMOVED, moderation_removed_at: REMOVED_AT }, { id: OTHER, moderation_removed_at: null }] };
  /** The post's own restore: `applied` marks the stored post visible, any other answer changes nothing. */
  const restoreAction = (stored: Stored, outcomes: Record<string, 'not_restorable' | 'throws'> = {}) => vi.fn(async (
    _client: SupabaseClient,
    options: { postId: string; idempotencyKey: string; action: string; reason: string; reviewerId: string },
  ): Promise<PostModerationActionResult> => {
    const outcome = outcomes[options.postId];
    if (outcome === 'throws') throw new Error('rpc failed');
    if (outcome === 'not_restorable') return { ...answer(options.postId, 'not_restorable'), action: null };
    await stored.client.from('posts').update({ review_status: 'visible' }).eq('id', options.postId);
    return { ...answer(options.postId, 'applied'), action: 'restore', postReviewStatus: 'visible' };
  });
  const ask = (stored: Stored, apply: ReturnType<typeof restoreAction>, ownPostOnly = false) => restorePostsHiddenForCreation(
    stored.client as unknown as SupabaseClient,
    { generationId: REMOVED, reviewerId: REVIEWER, reason: 'Removed by mistake.', ...(ownPostOnly ? { ownPostOnly } : {}) },
    apply as never,
  );

  it('brings back the posts hidden for the removal, and names the one taken down by hand as still hidden', async () => {
    const stored = hiddenRows();
    const apply = restoreAction(stored);
    const sweep = await ask(stored, apply);
    expect([...sweep.restoredPostIds].sort()).toEqual([SHOWN, OWN_POST].sort());
    // Down by hand, so not this pass's to bring back, and the operator is told it is still down
    // (fourth review, minor note 5). A post that does not hold the creation is not asked about.
    expect(sweep.stillHiddenPostIds).toEqual([HIDDEN]);
    expect(sweep.notBroughtBackPostIds).toEqual([]);
    expect(sweep.creationRemoved).toBe(false);
    expect(apply.mock.calls.map(([, options]) => options.postId).sort()).toEqual([SHOWN, OWN_POST].sort());
    expect(apply).toHaveBeenCalledWith(expect.anything(), {
      postId: SHOWN,
      reviewerId: REVIEWER,
      action: 'restore',
      reason: 'Hidden for a creation whose removal was undone. Removed by mistake.',
      idempotencyKey: creationRestoreKeyFor(removalKey(SHOWN)),
    }, {});
  });

  it('names a post it could not bring back as still hidden, and goes on to the next', async () => {
    const stored = hiddenRows();
    const sweep = await ask(stored, restoreAction(stored, { [SHOWN]: 'not_restorable' }));
    expect(sweep.restoredPostIds).toEqual([OWN_POST]);
    expect([...sweep.stillHiddenPostIds].sort()).toEqual([SHOWN, HIDDEN].sort());
    // What it tried and could not bring back, apart from what was never its to try.
    expect(sweep.notBroughtBackPostIds).toEqual([SHOWN]);
    const failing = hiddenRows();
    const afterThrow = await ask(failing, restoreAction(failing, { [OWN_POST]: 'throws' }));
    expect(afterThrow.restoredPostIds).toEqual([SHOWN]);
    expect([...afterThrow.stillHiddenPostIds].sort()).toEqual([HIDDEN, OWN_POST].sort());
    expect(afterThrow.notBroughtBackPostIds).toEqual([OWN_POST]);
  });

  // Fourth review, finding 1. The database answers a key it has seen with `already_applied`
  // whatever that key first did, so a restore sent with a removal's key, or replayed after the
  // creation was removed again, put the posts back on show beside a removed creation.
  it('brings nothing back while the creation reads removed, whatever its restore was answered', async () => {
    const stored = hiddenRows(stillRemoved);
    const apply = restoreAction(stored);
    expect(await ask(stored, apply)).toEqual({ restoredPostIds: [], stillHiddenPostIds: [], notBroughtBackPostIds: [], creationRemoved: true });
    expect(apply).not.toHaveBeenCalled();
  });

  it('brings back the creation’s own post alone ahead of the creation’s restore, as the one exception', async () => {
    const stored = hiddenRows(stillRemoved);
    const apply = restoreAction(stored);
    expect(await ask(stored, apply, true)).toEqual({ restoredPostIds: [OWN_POST], stillHiddenPostIds: [], notBroughtBackPostIds: [], creationRemoved: true });
    expect(apply).toHaveBeenCalledTimes(1);
    // Its audit row says what it is: the creation's restore may yet not go through.
    expect(apply).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      postId: OWN_POST,
      reason: "Brought back ahead of its creation's restore. Removed by mistake.",
    }), { creationBeingRestored: REMOVED });
  });

  it('brings nothing back ahead of a restore for a creation that is not removed', async () => {
    const stored = hiddenRows();
    const apply = restoreAction(stored);
    expect(await ask(stored, apply, true)).toEqual({ restoredPostIds: [], stillHiddenPostIds: [], notBroughtBackPostIds: [], creationRemoved: false });
    expect(apply).not.toHaveBeenCalled();
  });

  // Fourth review, finding 2, and what the fifth found in its fix (findings 1 and 4). A creation
  // an operator removed is not deleted while a post holds its copy (`generation-delete-service`),
  // so a hide whose creation is gone was made for a removal that was undone before the creation
  // was deleted. Read as "removed, then deleted", it kept the post down for good with a refusal
  // that was not true; and that reading never covered a post already down when the second
  // creation was removed, which is why the delete is what had to be refused.
  it('brings back a post whose hide was for a creation that was restored and then deleted', async () => {
    const DELETED = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const rpc = vi.fn(() => ({ status: 'applied', action: 'restore', post_id: SHOWN, post_review_status: 'visible' }));
    const stored = createStoredRows({
      generations: [{ id: REMOVED, moderation_removed_at: null }],
      post_media: [{ id: 'row-1', post_id: SHOWN, generation_id: REMOVED }, { id: 'row-2', post_id: SHOWN, generation_id: null }],
      posts: [post(SHOWN, { review_status: 'hidden' })],
      admin_post_moderation_actions: [action('a1', SHOWN, removalKey(SHOWN, DELETED), '2026-12-22T01:00:05Z')],
      post_reports: [],
    } as never, { apply_admin_post_moderation: rpc });
    // The post's real restore, so the rule is the one production applies.
    await restorePostsHiddenForCreation(
      stored.client as unknown as SupabaseClient,
      { generationId: REMOVED, reviewerId: REVIEWER, reason: 'Removed by mistake.' },
    );
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('brings back a post hidden for another creation’s removal once that creation is restored too', async () => {
    const rpc = vi.fn(() => ({ status: 'applied', action: 'restore', post_id: SHOWN, post_review_status: 'visible' }));
    const stored = (otherRemovedAt: string | null) => createStoredRows({
      generations: [{ id: REMOVED, moderation_removed_at: null }, { id: OTHER, moderation_removed_at: otherRemovedAt }],
      post_media: [{ id: 'row-1', post_id: SHOWN, generation_id: REMOVED }, { id: 'row-2', post_id: SHOWN, generation_id: OTHER }],
      posts: [post(SHOWN, { review_status: 'hidden' })],
      admin_post_moderation_actions: [action('a1', SHOWN, removalKey(SHOWN, OTHER), '2026-12-22T01:00:05Z')],
      post_reports: [],
    } as never, { apply_admin_post_moderation: rpc });
    const ofThisCreation = { generationId: REMOVED, reviewerId: REVIEWER, reason: 'Removed by mistake.' };
    // The other creation is still removed: the post stays down.
    await restorePostsHiddenForCreation(stored(REMOVED_AT).client as unknown as SupabaseClient, ofThisCreation);
    expect(rpc).not.toHaveBeenCalled();
    // Both stand: the post's own restore is asked.
    await restorePostsHiddenForCreation(stored(null).client as unknown as SupabaseClient, ofThisCreation);
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('counts a post its creator deleted during the pass as neither back nor still hidden', async () => {
    const stored = hiddenRows();
    const apply = vi.fn(async (_client: SupabaseClient, options: { postId: string }): Promise<PostModerationActionResult> => {
      // The post goes while its restore is under way.
      if (options.postId === SHOWN) await stored.client.from('posts').update({ id: UNRELATED.replace(/06$/, '99') }).eq('id', SHOWN);
      else await stored.client.from('posts').update({ review_status: 'visible' }).eq('id', options.postId);
      return { ...answer(options.postId, 'applied'), action: 'restore', postReviewStatus: 'visible' };
    });
    const sweep = await ask(stored, apply as never);
    expect(sweep.restoredPostIds).toEqual([OWN_POST]);
    expect(sweep.stillHiddenPostIds).toEqual([HIDDEN]);
  });

  it('keys each restore by the hide it undoes, so a later hide of the same post is undone again', () => {
    const first = creationRestoreKeyFor(removalKey(SHOWN));
    expect(first).toBe(`creation-restore:${REMOVED}:${REMOVED_AT}:${SHOWN}:unreviewed`);
    const later = creationRemovalHideKey({ generationId: REMOVED, removedAt: '2026-12-25T00:00:00.000Z', postId: SHOWN, reviewedAt: '2026-12-24T00:00:00Z' });
    expect(creationRestoreKeyFor(later)).not.toBe(first);
  });
});

describe('restoring a hidden post by hand', () => {
  const restore = (stored: Stored, postId: string, guards?: { creationBeingRestored?: string }) => applyPostModerationAction(
    stored.client as unknown as SupabaseClient,
    { postId, reviewerId: REVIEWER, action: 'restore', reason: 'Hidden by mistake.', idempotencyKey: `restore-${postId}` },
    guards,
  );
  const restoring = (postId: string) => vi.fn(() => ({ status: 'applied', action: 'restore', post_id: postId, post_review_status: 'visible' }));
  const stored = (tables: Record<string, unknown>, rpc: ReturnType<typeof restoring>) => createStoredRows({
    post_media: [],
    admin_post_moderation_actions: [],
    post_reports: [],
    ...tables,
  } as never, { apply_admin_post_moderation: rpc });
  const bothRemoved = [{ id: REMOVED, moderation_removed_at: REMOVED_AT }, { id: OTHER, moderation_removed_at: REMOVED_AT }];

  it('refuses a post of several while one of its creations is removed, and asks the database nothing', async () => {
    const rpc = restoring(SHOWN);
    const result = await restore(stored({
      generations: [{ id: REMOVED, moderation_removed_at: REMOVED_AT }, { id: OTHER, moderation_removed_at: null }],
      post_media: [{ id: 'row-1', post_id: SHOWN, generation_id: REMOVED }, { id: 'row-2', post_id: SHOWN, generation_id: OTHER }],
      posts: [post(SHOWN, { review_status: 'hidden' })],
    }, rpc), SHOWN);
    expect(result.status).toBe('not_restorable');
    expect(result.error).toMatch(/restore the creation, which brings its posts back/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('refuses the removed creation’s own post while it is down for that removal', async () => {
    const rpc = restoring(OWN_POST);
    const result = await restore(stored({
      generations: [{ id: REMOVED, moderation_removed_at: REMOVED_AT }],
      posts: [post(OWN_POST, { generation_id: REMOVED, review_status: 'hidden' })],
      admin_post_moderation_actions: [action('a1', OWN_POST, removalKey(OWN_POST), '2026-12-23T01:00:05Z')],
    }, rpc), OWN_POST);
    expect(result.status).toBe('not_restorable');
    expect(rpc).not.toHaveBeenCalled();
  });

  // The database does not make a creation public again while its own post is hidden, so a post an
  // operator hid by hand has to be able to come back before its removed creation can. Refused, the
  // two refusals would leave such a creation with no way back at all.
  it('lets a creation’s own post that was hidden by hand come back while the creation is removed, and says so', async () => {
    const rpc = restoring(OWN_POST);
    const result = await restore(stored({
      generations: [{ id: REMOVED, moderation_removed_at: REMOVED_AT }],
      posts: [post(OWN_POST, { generation_id: REMOVED, review_status: 'hidden' })],
      admin_post_moderation_actions: [action('a1', OWN_POST, 'by-hand-1', '2026-12-01T00:00:00Z')],
    }, rpc), OWN_POST);
    expect(result).toMatchObject({ status: 'applied', ownCreationRemoved: true });
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('restores a post whose hide was for a creation that is gone: that removal was undone first', async () => {
    const DELETED = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const rpc = restoring(SHOWN);
    const result = await restore(stored({
      generations: [{ id: OTHER, moderation_removed_at: null }],
      post_media: [{ id: 'row-1', post_id: SHOWN, generation_id: OTHER }, { id: 'row-2', post_id: SHOWN, generation_id: null }],
      posts: [post(SHOWN, { review_status: 'hidden' })],
      admin_post_moderation_actions: [action('a1', SHOWN, removalKey(SHOWN, DELETED), '2026-12-22T01:00:05Z')],
    }, rpc), SHOWN);
    expect(result.status).toBe('applied');
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('refuses a post that is down for a removal while that creation is still removed, though it no longer names it', async () => {
    // The link is gone from the media row, as for a post made before the creation was named
    // there; the hide's own record of the creation still holds.
    const rpc = restoring(SHOWN);
    const result = await restore(stored({
      generations: [{ id: REMOVED, moderation_removed_at: REMOVED_AT }],
      post_media: [{ id: 'row-1', post_id: SHOWN, generation_id: null }],
      posts: [post(SHOWN, { review_status: 'hidden' })],
      admin_post_moderation_actions: [action('a1', SHOWN, removalKey(SHOWN), '2026-12-23T01:00:05Z')],
    }, rpc), SHOWN);
    expect(result.status).toBe('not_restorable');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('lets the removed creation’s own post back as part of that creation’s restore, and no other removed creation’s', async () => {
    const rpc = restoring(OWN_POST);
    const rowsOf = stored({
      generations: bothRemoved,
      post_media: [{ id: 'row-1', post_id: SHOWN, generation_id: REMOVED }, { id: 'row-2', post_id: SHOWN, generation_id: OTHER }],
      posts: [post(OWN_POST, { generation_id: REMOVED, review_status: 'hidden' }), post(SHOWN, { review_status: 'hidden' })],
      admin_post_moderation_actions: [
        action('a1', OWN_POST, removalKey(OWN_POST), '2026-12-23T01:00:05Z'),
        action('a2', SHOWN, removalKey(SHOWN), '2026-12-23T01:00:05Z'),
      ],
    }, rpc);
    const own = await restore(rowsOf, OWN_POST, { creationBeingRestored: REMOVED });
    expect(own.status).toBe('applied');
    expect(own.ownCreationRemoved).toBeUndefined();
    // SHOWN also holds OTHER, which is still removed.
    expect((await restore(rowsOf, SHOWN, { creationBeingRestored: REMOVED })).status).toBe('not_restorable');
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('restores a post whose creations all stand', async () => {
    const rpc = restoring(UNRELATED);
    const result = await restore(stored({
      generations: [{ id: OTHER, moderation_removed_at: null }],
      post_media: [{ id: 'row-7', post_id: UNRELATED, generation_id: OTHER }],
      posts: [post(UNRELATED, { review_status: 'hidden' })],
    }, rpc), UNRELATED);
    expect(result.status).toBe('applied');
    expect(result.ownCreationRemoved).toBeUndefined();
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
