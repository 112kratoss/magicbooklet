import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import { createStoredRows, databaseError } from '@/__tests__/fixtures/stored-rows';
import {
  hidePostsShowingRemovedCreation,
  listPostsShowingSameCreations,
  type PostModerationActionResult,
} from '@/lib/moderation-ops';

/**
 * The second review of PR 1156, finding 1. An operator's removal marks the creation, which is
 * what takes a single creation's post off every read. A post of several creations shows its own
 * copy of the creation's file and its free recipe holds the creation's exact prompt, and no read
 * of such a post asked its creations' state: the removed picture stayed on show in it, and its
 * prompt stayed on offer. The removal now hides every such post that is on show.
 */

const REMOVED = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const OTHER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SHOWN = 'dddddddd-dddd-4ddd-8ddd-dddddddddd01';
const BY_LINK = 'dddddddd-dddd-4ddd-8ddd-dddddddddd02';
const PRIVATE = 'dddddddd-dddd-4ddd-8ddd-dddddddddd03';
const ARCHIVED = 'dddddddd-dddd-4ddd-8ddd-dddddddddd04';
const HIDDEN = 'dddddddd-dddd-4ddd-8ddd-dddddddddd05';
const UNRELATED = 'dddddddd-dddd-4ddd-8ddd-dddddddddd06';
const OWN_POST = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const REVIEWER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const REMOVED_AT = '2026-12-23T01:00:00.000Z';

const post = (id: string, overrides: Record<string, unknown> = {}) => (
  { id, generation_id: null, visibility: 'public', archived_at: null, review_status: 'visible', ...overrides }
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
    ],
    posts: [
      post(SHOWN),
      post(BY_LINK, { visibility: 'unlisted' }),
      post(PRIVATE, { visibility: 'private' }),
      post(ARCHIVED, { archived_at: '2026-12-20T00:00:00Z' }),
      post(HIDDEN, { review_status: 'hidden' }),
      post(UNRELATED),
      post(OWN_POST, { generation_id: REMOVED }),
    ],
    ...overrides,
  } as never);
}

function hideAction() {
  return vi.fn(async (_client: SupabaseClient, options: { postId: string }): Promise<PostModerationActionResult> => ({
    status: 'applied',
    actionId: `action-${options.postId}`,
    postId: options.postId,
    action: 'hide',
    postReviewStatus: 'hidden',
    postReviewStatusBefore: 'visible',
    mediaRevocationRequired: false,
    resolvedReportCount: 0,
    affectedBundleCount: 0,
    affectedAssetCount: 0,
    error: null,
  }));
}

describe('hidePostsShowingRemovedCreation', () => {
  const ask = (stored: ReturnType<typeof createStoredRows>, apply = hideAction(), generationId = REMOVED) => (
    hidePostsShowingRemovedCreation(
      stored.client as unknown as SupabaseClient,
      { generationId, reviewerId: REVIEWER, reason: 'Depicts a real person without consent.' },
      apply,
    ).then((hidden) => ({ hidden, apply }))
  );

  it('hides each post of several that has the removed creation on show, public or by link', async () => {
    const { hidden, apply } = await ask(rows());
    expect(hidden.sort()).toEqual([SHOWN, BY_LINK].sort());
    expect(apply).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenCalledWith(expect.anything(), {
      postId: SHOWN,
      reviewerId: REVIEWER,
      action: 'hide',
      reason: 'Shows a creation removed by moderation. Depicts a real person without consent.',
      idempotencyKey: `creation-removal:${REMOVED}:${REMOVED_AT}:${SHOWN}`,
    });
  });

  it('leaves alone a post nobody is shown (private, archived, already hidden) and one that does not hold it', async () => {
    const { apply } = await ask(rows());
    const asked = apply.mock.calls.map(([, options]) => options.postId);
    for (const untouched of [PRIVATE, ARCHIVED, HIDDEN, UNRELATED, OWN_POST]) expect(asked).not.toContain(untouched);
  });

  it('does nothing for a creation that is not removed', async () => {
    const { hidden, apply } = await ask(rows(), hideAction(), OTHER);
    expect(hidden).toEqual([]);
    expect(apply).not.toHaveBeenCalled();
  });

  it('keys each hide by the removal, so a retry hides nothing twice and a later removal hides again', async () => {
    const first = await ask(rows());
    const later = await ask(rows({ generations: [{ id: REMOVED, moderation_removed_at: '2026-12-25T00:00:00.000Z' }] }));
    const keyOf = (apply: ReturnType<typeof hideAction>) => apply.mock.calls.map(([, options]) => (options as unknown as { idempotencyKey: string }).idempotencyKey).sort();
    expect(keyOf(first.apply)).toEqual(keyOf((await ask(rows())).apply));
    expect(keyOf(later.apply)).not.toEqual(keyOf(first.apply));
  });

  it('keeps a long reason inside what the audit row takes', async () => {
    const apply = hideAction();
    await hidePostsShowingRemovedCreation(
      rows().client as unknown as SupabaseClient,
      { generationId: REMOVED, reviewerId: REVIEWER, reason: 'x'.repeat(1000) },
      apply,
    );
    expect((apply.mock.calls[0]?.[1] as unknown as { reason: string }).reason.length).toBeLessThanOrEqual(1000);
  });

  it('throws when it cannot read, or cannot hide, so the operator is told and tries again', async () => {
    await expect(ask(rows({ post_media: databaseError('57014', 'canceling statement due to statement timeout') }))).rejects.toBeTruthy();
    const failing = vi.fn(async () => { throw new Error('rpc failed'); });
    await expect(ask(rows(), failing as never)).rejects.toThrow('rpc failed');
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
