import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

const cacheMocks = vi.hoisted(() => ({
  SHOWCASE_FEED_CACHE_TAG: 'showcase-feed:v2',
  invalidateShowcaseFeedCache: vi.fn(),
  invalidateShowcaseFeedAndRefreshEveryPage: vi.fn(),
}));

const moderationOpsMocks = vi.hoisted(() => ({
  listOpenModerationReports: vi.fn(),
  resolvePostReport: vi.fn(),
  resolveSubjectReport: vi.fn(),
  applyPostModerationAction: vi.fn(),
}));

vi.mock('@/lib/showcase-feed-cache', () => cacheMocks);
vi.mock('@/lib/moderation-ops', () => moderationOpsMocks);

import {
  applyAdminCreationModeration,
  applyAdminCreationPostHides,
  applyAdminPostModeration,
  applyAdminPostReportDecision,
  applyAdminSubjectReportDecision,
} from '@/lib/admin-moderation-service';

const REPORT_ID = '10000000-0000-4000-8000-000000000001';
const POST_ID = '20000000-0000-4000-8000-000000000002';
const REVIEWER_ID = '30000000-0000-4000-8000-000000000003';

// The service only forwards to moderation-ops; no Supabase call is made here.
const client = {} as unknown as SupabaseClient;

function postResolution(overrides: Record<string, unknown> = {}) {
  return {
    status: 'taken_down',
    reportId: REPORT_ID,
    postId: POST_ID,
    reportStatus: 'reviewed',
    reviewedAt: '2026-08-05T03:00:00.000Z',
    reviewedBy: REVIEWER_ID,
    resolutionAction: 'take_down',
    ...overrides,
  };
}

describe('applyAdminPostReportDecision', () => {
  beforeEach(() => {
    cacheMocks.invalidateShowcaseFeedCache.mockClear();
    moderationOpsMocks.resolvePostReport.mockReset();
    moderationOpsMocks.resolveSubjectReport.mockReset();
  });

  it('invalidates the showcase feed after a take-down so cached pages stop serving it', async () => {
    moderationOpsMocks.resolvePostReport.mockResolvedValue(postResolution());

    const result = await applyAdminPostReportDecision(client, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'take_down',
      resolutionNote: '  Confirmed policy violation.  ',
    });

    expect(moderationOpsMocks.resolvePostReport).toHaveBeenCalledWith(client, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'take_down',
      resolutionNote: 'Confirmed policy violation.',
    });
    expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('taken_down');
  });

  // A retried take-down re-sweeps storage in moderation-ops, so it must
  // re-invalidate too -- the first attempt may have failed after the RPC.
  it('invalidates when an already-resolved report was itself a take-down', async () => {
    moderationOpsMocks.resolvePostReport.mockResolvedValue(postResolution({
      status: 'already_resolved',
      resolutionAction: 'take_down',
    }));

    await applyAdminPostReportDecision(client, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'take_down',
      resolutionNote: 'Retrying after a partial failure.',
    });

    expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
  });

  it('leaves the feed cache alone when a report is dismissed', async () => {
    moderationOpsMocks.resolvePostReport.mockResolvedValue(postResolution({
      status: 'dismissed',
      resolutionAction: 'dismiss',
    }));

    await applyAdminPostReportDecision(client, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'dismiss',
      resolutionNote: 'Report was not actionable.',
    });

    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
  });

  it('does not invalidate when an already-resolved report was a dismissal', async () => {
    moderationOpsMocks.resolvePostReport.mockResolvedValue(postResolution({
      status: 'already_resolved',
      resolutionAction: 'dismiss',
    }));

    await applyAdminPostReportDecision(client, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'take_down',
      resolutionNote: 'Someone else already dismissed this.',
    });

    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
  });

  // The take-down commits before its media cleanup, which can fail after it
  // (and refuses on every retry for media outside the post's scope).
  it('invalidates when a take-down fails after its commit, and passes the error on', async () => {
    const failure = new Error('Refusing to revoke a taken-down media path outside the reported post scope.');
    moderationOpsMocks.resolvePostReport.mockRejectedValue(failure);

    await expect(applyAdminPostReportDecision(client, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'take_down',
      resolutionNote: 'Confirmed policy violation.',
    })).rejects.toBe(failure);

    expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
  });

  it('keeps the moderation error when the invalidation after it throws too', async () => {
    const failure = new Error('Failed to delete taken-down post media from storage.');
    moderationOpsMocks.resolvePostReport.mockRejectedValue(failure);
    cacheMocks.invalidateShowcaseFeedCache.mockImplementationOnce(() => { throw new Error('no request store'); });

    await expect(applyAdminPostReportDecision(client, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'take_down',
      resolutionNote: 'Confirmed policy violation.',
    })).rejects.toBe(failure);
  });

  it('leaves the cache alone when a dismissal fails, as when one succeeds', async () => {
    moderationOpsMocks.resolvePostReport.mockRejectedValue(new Error('Failed to resolve post report'));

    await expect(applyAdminPostReportDecision(client, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'dismiss',
      resolutionNote: 'Report was not actionable.',
    })).rejects.toThrow('Failed to resolve post report');

    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
  });

  it('requires a resolution note before touching the moderation core', async () => {
    await expect(applyAdminPostReportDecision(client, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'take_down',
      resolutionNote: '   ',
    })).rejects.toThrow('A resolution note is required.');

    expect(moderationOpsMocks.resolvePostReport).not.toHaveBeenCalled();
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
  });
});

describe('applyAdminSubjectReportDecision', () => {
  beforeEach(() => {
    cacheMocks.invalidateShowcaseFeedCache.mockClear();
    moderationOpsMocks.resolveSubjectReport.mockReset();
  });

  it('requires a resolution note', async () => {
    await expect(applyAdminSubjectReportDecision(client, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'resolve',
      resolutionNote: '',
    })).rejects.toThrow('A resolution note is required.');

    expect(moderationOpsMocks.resolveSubjectReport).not.toHaveBeenCalled();
  });

  it('forwards a trimmed note to the moderation core', async () => {
    moderationOpsMocks.resolveSubjectReport.mockResolvedValue({
      status: 'resolved',
      reportId: REPORT_ID,
      reviewedAt: '2026-08-05T03:00:00.000Z',
      reviewedBy: REVIEWER_ID,
      targetType: 'comment',
      commentId: null,
      commentStatus: 'removed',
      commentRemoved: true,
    });

    await applyAdminSubjectReportDecision(client, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'resolve',
      resolutionNote: '  Removed the comment.  ',
    });

    expect(moderationOpsMocks.resolveSubjectReport).toHaveBeenCalledWith(client, {
      reportId: REPORT_ID,
      reviewerId: REVIEWER_ID,
      action: 'resolve',
      resolutionNote: 'Removed the comment.',
    });
  });
});


describe('applyAdminPostModeration', () => {
  const moderationResult = (overrides: Record<string, unknown> = {}) => ({
    status: 'applied',
    actionId: '40000000-0000-4000-8000-000000000004',
    postId: POST_ID,
    action: 'hide',
    postReviewStatus: 'hidden',
    postReviewStatusBefore: 'visible',
    mediaRevocationRequired: false,
    resolvedReportCount: 0,
    affectedBundleCount: 0,
    affectedAssetCount: 0,
    error: null,
    ...overrides,
  });

  beforeEach(() => {
    cacheMocks.invalidateShowcaseFeedCache.mockClear();
    cacheMocks.invalidateShowcaseFeedAndRefreshEveryPage.mockClear();
    moderationOpsMocks.applyPostModerationAction.mockReset();
  });

  it('invalidates when a take-down fails after its commit, and passes the error on', async () => {
    const failure = new Error('Failed to delete taken-down post media from storage.');
    moderationOpsMocks.applyPostModerationAction.mockRejectedValue(failure);

    await expect(applyAdminPostModeration(client, {
      postId: POST_ID,
      reviewerId: REVIEWER_ID,
      action: 'take_down',
      reason: 'policy 4.2',
      idempotencyKey: 'key-failed-cleanup',
    })).rejects.toBe(failure);

    expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
  });

  it('refuses an action with no rationale before touching the database', async () => {
    await expect(applyAdminPostModeration(client, {
      postId: POST_ID,
      reviewerId: REVIEWER_ID,
      action: 'hide',
      reason: '   ',
      idempotencyKey: 'key-1',
    })).rejects.toThrow('A reason is required.');

    expect(moderationOpsMocks.applyPostModerationAction).not.toHaveBeenCalled();
  });

  it.each(['hide', 'take_down'] as const)(
    'expires the feed and every cached page at once after a %s, a removal',
    async (action) => {
      moderationOpsMocks.applyPostModerationAction.mockResolvedValue(moderationResult({ action }));

      await applyAdminPostModeration(client, {
        postId: POST_ID,
        reviewerId: REVIEWER_ID,
        action,
        reason: 'policy 4.2',
        idempotencyKey: `key-${action}`,
      });

      expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
      expect(cacheMocks.invalidateShowcaseFeedAndRefreshEveryPage).not.toHaveBeenCalled();
    },
  );

  // A restore removes nothing: the operator undoing a mistake sees the post
  // at once on its own page (a not-found since the hide), and every other
  // page catches up in the background.
  it('drops the restored post\'s not-found at once and refreshes every other page in the background', async () => {
    moderationOpsMocks.applyPostModerationAction.mockResolvedValue(moderationResult({
      action: 'restore',
      postReviewStatus: 'visible',
      postReviewStatusBefore: 'hidden',
    }));

    await applyAdminPostModeration(client, {
      postId: POST_ID,
      reviewerId: REVIEWER_ID,
      action: 'restore',
      reason: 'policy 4.2',
      idempotencyKey: 'key-restore',
    });

    // The console's client here reads nothing: the creation's address is left
    // to the background refresh every page gets.
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshEveryPage.mock.calls).toEqual([[{ postIds: [POST_ID] }]]);
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
  });

  // Review, 2026-11-17: a legacy link opens the post at its creation's id, a
  // page of its own that may hold a not-found since the hide too.
  it('drops the not-found at the restored post\'s creation address at once as well', async () => {
    moderationOpsMocks.applyPostModerationAction.mockResolvedValue(moderationResult({
      action: 'restore',
      postReviewStatus: 'visible',
      postReviewStatusBefore: 'hidden',
    }));
    const reads: Array<{ table: string; columns: string; filter: [string, unknown] }> = [];
    const readingClient = {
      from: (table: string) => ({
        select: (columns: string) => ({
          eq: (column: string, value: unknown) => ({
            maybeSingle: async () => {
              reads.push({ table, columns, filter: [column, value] });
              return { data: { generation_id: 'gen-1' }, error: null };
            },
          }),
        }),
      }),
    } as unknown as SupabaseClient;

    await applyAdminPostModeration(readingClient, {
      postId: POST_ID,
      reviewerId: REVIEWER_ID,
      action: 'restore',
      reason: 'policy 4.2',
      idempotencyKey: 'key-restore-creation',
    });

    expect(reads).toEqual([{ table: 'posts', columns: 'generation_id', filter: ['id', POST_ID] }]);
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshEveryPage.mock.calls).toEqual([[{ postIds: [POST_ID, 'gen-1'] }]]);
  });

  it('re-invalidates on a replayed action, matching the re-sweep moderation-ops performs', async () => {
    moderationOpsMocks.applyPostModerationAction.mockResolvedValue(
      moderationResult({ status: 'already_applied' }),
    );

    await applyAdminPostModeration(client, {
      postId: POST_ID,
      reviewerId: REVIEWER_ID,
      action: 'take_down',
      reason: 'policy 4.2',
      idempotencyKey: 'key-replay',
    });

    expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
  });

  it.each(['not_found', 'invalid', 'not_restorable'] as const)(
    'does not invalidate the feed when the action was rejected (%s)',
    async (status) => {
      moderationOpsMocks.applyPostModerationAction.mockResolvedValue(moderationResult({ status }));

      await applyAdminPostModeration(client, {
        postId: POST_ID,
        reviewerId: REVIEWER_ID,
        action: 'restore',
        reason: 'policy 4.2',
        idempotencyKey: `key-${status}`,
      });

      expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
      expect(cacheMocks.invalidateShowcaseFeedAndRefreshEveryPage).not.toHaveBeenCalled();
    },
  );

  it('forwards the trimmed reason and the caller\'s idempotency key unchanged', async () => {
    moderationOpsMocks.applyPostModerationAction.mockResolvedValue(moderationResult());

    await applyAdminPostModeration(client, {
      postId: POST_ID,
      reviewerId: REVIEWER_ID,
      action: 'hide',
      reason: '  policy 4.2  ',
      idempotencyKey: 'key-stable',
    });

    expect(moderationOpsMocks.applyPostModerationAction).toHaveBeenCalledWith(client, {
      postId: POST_ID,
      reviewerId: REVIEWER_ID,
      action: 'hide',
      reason: 'policy 4.2',
      idempotencyKey: 'key-stable',
    });
  });
});

// Third review of PR 1156, finding 3. A removal hides the posts that hold the creation, and a
// hidden post stays on the cached feeds and its own cached page until they are revalidated. The
// console's post hide expires them; the removal, which makes the same hides, expired nothing.
describe('applyAdminCreationModeration', () => {
  const CREATION_ID = '50000000-0000-4000-8000-000000000005';
  const options = { generationId: CREATION_ID, reviewerId: REVIEWER_ID, reason: 'policy 4.2', idempotencyKey: 'key-1' };
  const answering = (status: string, action: 'remove' | 'restore') => vi.fn(async () => ({
    status: status as 'applied', actionId: 'a1', action, error: null, hiddenPostIds: [POST_ID],
  }));

  beforeEach(() => {
    cacheMocks.invalidateShowcaseFeedCache.mockClear();
    cacheMocks.invalidateShowcaseFeedAndRefreshEveryPage.mockClear();
  });

  it('expires the cached pages after a removal, a repeated one included', async () => {
    for (const status of ['applied', 'already_applied']) {
      cacheMocks.invalidateShowcaseFeedCache.mockClear();
      const apply = answering(status, 'remove');
      const result = await applyAdminCreationModeration(client, { ...options, action: 'remove' }, apply);
      expect(apply).toHaveBeenCalledWith(client, { ...options, action: 'remove' });
      expect(result.hiddenPostIds).toEqual([POST_ID]);
      expect(cacheMocks.invalidateShowcaseFeedCache, status).toHaveBeenCalledTimes(1);
    }
  });

  it('expires them when a removal fails, since it may have hidden some posts first, and passes the error on', async () => {
    const failure = new Error('1 of 3 posts that hold the removed creation could not be hidden');
    const apply = vi.fn(async () => { throw failure; });
    await expect(applyAdminCreationModeration(client, { ...options, action: 'remove' }, apply)).rejects.toBe(failure);
    expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
  });

  it('expires nothing for a removal that was refused, or for a restore that brought no post back', async () => {
    await applyAdminCreationModeration(client, { ...options, action: 'remove' }, answering('invalid', 'remove'));
    await applyAdminCreationModeration(client, { ...options, action: 'remove' }, answering('not_found', 'remove'));
    await applyAdminCreationModeration(client, { ...options, action: 'restore' }, answering('applied', 'restore'));
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshEveryPage).not.toHaveBeenCalled();
  });

  // Fifth review, minor note 9: a pass over the posts that failed part-way may have brought back
  // posts the answer does not name; and a restore that was refused may have brought its own post
  // back and hidden it again.
  it('refreshes the pages when a restore’s posts could not all be gone over, and expires them when the restore was refused', async () => {
    const unchecked = vi.fn(async () => ({ status: 'applied' as const, actionId: 'a2', action: 'restore' as const, error: null, postsUnchecked: true as const }));
    await applyAdminCreationModeration(client, { ...options, action: 'restore' }, unchecked);
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshEveryPage).toHaveBeenCalledWith({ postIds: [CREATION_ID] });
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();

    const refused = vi.fn(async () => ({ status: 'invalid' as const, actionId: null, action: null, error: 'This creation was removed again after that restore was recorded.' }));
    await applyAdminCreationModeration(client, { ...options, action: 'restore' }, refused);
    expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
  });

  it('drops the not-founds of the posts a restore brought back, and of the creation’s own address', async () => {
    const apply = vi.fn(async () => ({ status: 'applied' as const, actionId: 'a2', action: 'restore' as const, error: null, restoredPostIds: [POST_ID] }));
    await applyAdminCreationModeration(client, { ...options, action: 'restore' }, apply);
    expect(cacheMocks.invalidateShowcaseFeedAndRefreshEveryPage).toHaveBeenCalledWith({ postIds: [POST_ID, CREATION_ID] });
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();
  });

  it('expires the cached pages when a restore fails too: its own post may have come back and gone again', async () => {
    const failing = vi.fn(async () => { throw new Error('rpc failed'); });
    await expect(applyAdminCreationModeration(client, { ...options, action: 'restore' }, failing)).rejects.toThrow('rpc failed');
    expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
  });

  it('expires the cached pages when its posts are gone over again and some were hidden, or the pass failed', async () => {
    const forPosts = { generationId: CREATION_ID, reviewerId: REVIEWER_ID, reason: 'policy 4.2' };
    const hid = vi.fn(async () => ({ status: 'applied' as const, actionId: null, action: null, error: null, hiddenPostIds: [POST_ID] }));
    expect((await applyAdminCreationPostHides(client, forPosts, hid)).hiddenPostIds).toEqual([POST_ID]);
    expect(hid).toHaveBeenCalledWith(client, forPosts);
    expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);

    cacheMocks.invalidateShowcaseFeedCache.mockClear();
    await applyAdminCreationPostHides(client, forPosts, vi.fn(async () => ({ status: 'applied' as const, actionId: null, action: null, error: null })));
    await applyAdminCreationPostHides(client, forPosts, vi.fn(async () => ({ status: 'invalid' as const, actionId: null, action: null, error: 'not removed' })));
    expect(cacheMocks.invalidateShowcaseFeedCache).not.toHaveBeenCalled();

    const failing = vi.fn(async () => { throw new Error('1 post that hold the removed creation could not be hidden'); });
    await expect(applyAdminCreationPostHides(client, forPosts, failing)).rejects.toThrow('could not be hidden');
    expect(cacheMocks.invalidateShowcaseFeedCache).toHaveBeenCalledTimes(1);
  });
});
