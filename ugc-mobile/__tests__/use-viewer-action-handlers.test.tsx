(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';

const mocks = vi.hoisted(() => ({
  router: { push: vi.fn() },
  announce: vi.fn(),
  share: vi.fn(),
  showActionSheet: vi.fn(),
  showConfirmDialog: vi.fn(),
  showErrorDialog: vi.fn(),
  showMessageDialog: vi.fn(),
  creatorSeesSaverFields: vi.fn(),
  auth: {
    user: { id: 'viewer-1' } as { id: string } | null,
    // A guest holds an identity and no account: `user` stays null for it.
    isGuest: false,
    identityUserId: 'viewer-1' as string | null,
    api: {
      reportPost: vi.fn(),
      reportUser: vi.fn(),
      reportGeneration: vi.fn(),
      blockUser: vi.fn(),
      saveShowcasePost: vi.fn(),
      archiveGeneration: vi.fn(),
      restoreGeneration: vi.fn(),
      deleteGeneration: vi.fn(),
      publishGeneration: vi.fn(),
      updatePost: vi.fn(),
    },
  },
  queryClient: { setQueryData: vi.fn(), setQueriesData: vi.fn(), invalidateQueries: vi.fn() },
}));

vi.mock('expo-router', () => ({ router: mocks.router }));
vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: mocks.announce },
  Linking: { openURL: vi.fn() },
  Platform: { OS: 'ios' },
  Share: { share: mocks.share, sharedAction: 'sharedAction' },
}));
vi.mock('@/lib/env', () => ({ env: { siteUrl: 'https://magicbooklet.com/' } }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => mocks.queryClient }));
vi.mock('@/lib/auth', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/action-sheet', () => ({ showActionSheet: mocks.showActionSheet }));
vi.mock('@/lib/dialog', () => ({
  showConfirmDialog: mocks.showConfirmDialog,
  showErrorDialog: mocks.showErrorDialog,
  showMessageDialog: mocks.showMessageDialog,
}));
vi.mock('@/lib/saver-notice', () => ({ creatorSeesSaverFields: mocks.creatorSeesSaverFields }));
vi.mock('@/lib/haptics', () => ({ haptic: { error: vi.fn(), light: vi.fn(), select: vi.fn(), success: vi.fn() } }));
vi.mock('@/lib/viewer-media-cache', () => ({
  applyGenerationArchiveToCaches: vi.fn(async () => undefined),
  patchPostVisibilityInCaches: vi.fn(),
  refreshViewerMediaCaches: vi.fn(async () => undefined),
  removeGenerationFromCaches: vi.fn(),
}));

import { haptic } from '@/lib/haptics';
import type { CreatorProfileResponse } from '@/lib/types';
import {
  applyGenerationArchiveToCaches,
  patchPostVisibilityInCaches,
  refreshViewerMediaCaches,
  removeGenerationFromCaches,
} from '@/lib/viewer-media-cache';
import { useViewerActionHandlers, type ViewerActionCallbacks } from '@/lib/use-viewer-action-handlers';

function postItem(overrides: Partial<ImmersivePreviewItem> = {}): ImmersivePreviewItem {
  return {
    id: 'post-1',
    source: 'showcase-feed',
    sourceType: 'showcase',
    title: 'Neon alley',
    displayText: 'Neon alley',
    mediaItems: [],
    mediaUrl: null,
    creatorLabel: '@maya',
    creatorId: 'creator-1',
    creatorUsername: 'maya',
    showcasePostId: 'post-1',
    generationId: null,
    ownerPostId: null,
    linkedPostId: null,
    visibility: 'public',
    archivedAt: null,
    availableActions: ['save', 'comment', 'share', 'view-details'],
    details: {
      title: 'Neon alley',
      prompt: '',
      body: '',
      categoryLabel: 'Image',
      sourceLabel: 'Showcase',
      creatorLabel: '@maya',
      creatorAvatar: null,
      saveCount: 0,
      remixCount: 0,
      unlock: null,
    },
    ...overrides,
  } as unknown as ImmersivePreviewItem;
}

/** A post with a recipe: its unlock carries the bundle's own id. */
function postWithRecipe() {
  const item = postItem();
  return postItem({
    details: {
      ...item.details!,
      unlock: {
        resourceId: 'bundle-1',
        postId: 'post-1',
        title: 'Neon alley',
        accessMode: 'paid',
        priceLabel: '900 credits',
        previewText: null,
        resourceKinds: ['prompt'],
        allowRemix: false,
      },
    },
  });
}

const trees: renderer.ReactTestRenderer[] = [];

function mountHandlers(item: ImmersivePreviewItem, callbacks: Partial<ViewerActionCallbacks> = {}) {
  let handlers!: ReturnType<typeof useViewerActionHandlers>;
  function Probe() {
    handlers = useViewerActionHandlers({
      item,
      onDetails: vi.fn(),
      onRecreate: vi.fn(),
      onShare: vi.fn(),
      onSourceRefresh: vi.fn(),
      ...callbacks,
    });
    return null;
  }
  act(() => { trees.push(renderer.create(React.createElement(Probe))); });
  return handlers;
}

function reportReasons() {
  const request = mocks.showActionSheet.mock.calls.at(-1)?.[0] as { actions: Array<{ label: string; onPress: () => void }> };
  return request.actions;
}

function pickReason(label: string) {
  const reason = reportReasons().find((action) => action.label === label);
  if (!reason) throw new Error(`No "${label}" reason`);
  reason.onPress();
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.user = { id: 'viewer-1' };
  mocks.auth.isGuest = false;
  mocks.auth.identityUserId = 'viewer-1';
});

afterEach(() => {
  act(() => { for (const tree of trees.splice(0)) tree.unmount(); });
});

describe('Remix link', () => {
  it('hands the one Remix of a post made elsewhere to the screen, which knows where it goes', () => {
    const onRecreate = vi.fn();
    mountHandlers(postItem({ availableActions: ['save', 'platform-remix', 'view-details'] }), { onRecreate }).handleAction('platform-remix');
    expect(onRecreate).toHaveBeenCalledTimes(1);
    expect(mocks.router.push).not.toHaveBeenCalled();
  });
});

describe('Report content', () => {
  it('offers the two recipe reasons only on a post that has a recipe', () => {
    mountHandlers(postItem()).handleAction('report-content');
    expect(reportReasons().map((action) => action.label)).toEqual([
      'Spam',
      'Stolen content',
      'Unsafe content',
      'Something else',
    ]);

    mountHandlers(postWithRecipe()).handleAction('report-content');
    expect(reportReasons().map((action) => action.label)).toEqual([
      'Spam',
      'Stolen content',
      'Misleading recipe',
      'Unsafe content',
      'Payment issue',
      'Something else',
    ]);
  });

  it('names the recipe a recipe report is about', () => {
    mountHandlers(postWithRecipe()).handleAction('report-content');

    pickReason('Misleading recipe');
    expect(mocks.auth.api.reportPost).toHaveBeenLastCalledWith('post-1', {
      reason: 'misleading_unlock',
      details: 'Reported from the mobile Showcase viewer.',
      bundleId: 'bundle-1',
    });

    pickReason('Payment issue');
    expect(mocks.auth.api.reportPost).toHaveBeenLastCalledWith('post-1', {
      reason: 'payment_issue',
      details: 'Reported from the mobile Showcase viewer.',
      bundleId: 'bundle-1',
    });
  });

  it('files every other reason about the post alone', () => {
    mountHandlers(postWithRecipe()).handleAction('report-content');

    pickReason('Spam');
    expect(mocks.auth.api.reportPost).toHaveBeenLastCalledWith('post-1', {
      reason: 'spam',
      details: 'Reported from the mobile Showcase viewer.',
    });
  });

  // The server files the report as that delivery's `report` feed event: the
  // one the reel's impression went to.
  it('names the delivery the reel showed a ranked post under, and none for a post read on its own', () => {
    mountHandlers(postItem({
      recommendation: { deliveryId: '812', position: 3, algorithmVersion: 'for-you-rules-v4' },
    })).handleAction('report-content');
    pickReason('Spam');
    expect(mocks.auth.api.reportPost).toHaveBeenLastCalledWith('post-1', {
      reason: 'spam',
      details: 'Reported from the mobile Showcase viewer.',
      deliveryId: '812',
    });

    mountHandlers(postItem()).handleAction('report-content');
    pickReason('Spam');
    expect(mocks.auth.api.reportPost).toHaveBeenLastCalledWith('post-1', {
      reason: 'spam',
      details: 'Reported from the mobile Showcase viewer.',
    });
    expect(mocks.auth.api.reportPost.mock.calls.at(-1)?.[1]).not.toHaveProperty('deliveryId');
  });

  it('hands the reported post to the screen once the report is filed, so the reel moves on', async () => {
    const onReported = vi.fn();
    const item = postItem();
    mocks.auth.api.reportPost.mockResolvedValueOnce({ success: true });
    mountHandlers(item, { onReported }).handleAction('report-content');

    pickReason('Spam');
    await vi.waitFor(() => expect(onReported).toHaveBeenCalledWith(item));
    expect(mocks.showMessageDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'Report received' }));
  });

  it('keeps the post where it is when the report fails', async () => {
    const onReported = vi.fn();
    mocks.auth.api.reportPost.mockRejectedValueOnce(new Error('Network request failed'));
    mountHandlers(postItem(), { onReported }).handleAction('report-content');

    pickReason('Spam');
    await vi.waitFor(() => expect(mocks.showErrorDialog).toHaveBeenCalledWith('Could not report content', expect.any(Error)));
    expect(onReported).not.toHaveBeenCalled();
  });
});

describe('Save from the menu', () => {
  it("goes through the screen's own Save when it has one: no second request, no refresh of every feed", () => {
    const onSave = vi.fn();
    const item = postItem({ isSaved: false });
    const handlers = mountHandlers(item, { onSave });

    handlers.handleAction('save');
    handlers.handleAction('unsave');

    expect(onSave.mock.calls).toEqual([[item], [item]]);
    expect(mocks.auth.api.saveShowcasePost).not.toHaveBeenCalled();
    expect(refreshViewerMediaCaches).not.toHaveBeenCalled();
  });

  it('saves through the API where the screen has no Save of its own', async () => {
    mocks.auth.api.saveShowcasePost.mockResolvedValueOnce({ success: true, isSaved: true, saveCount: 1 });
    mocks.creatorSeesSaverFields.mockReturnValueOnce({ creatorSeesSaver: true });
    mountHandlers(postItem()).handleAction('save');

    await vi.waitFor(() => expect(refreshViewerMediaCaches).toHaveBeenCalledTimes(1));
    // The lanes take the answer as it came; none is read again for a save.
    expect(refreshViewerMediaCaches).toHaveBeenCalledWith(mocks.queryClient, 'viewer-1', {
      saveState: { postId: 'post-1', isSaved: true, saveCount: 1 },
    });
    // Through the saver notice, for the signed-in account, so the creator's
    // alert may name whoever saved: the request carries exactly what it gave.
    expect(mocks.creatorSeesSaverFields).toHaveBeenCalledWith('viewer-1', true);
    expect(mocks.auth.api.saveShowcasePost).toHaveBeenCalledWith('post-1', {
      shouldSave: true,
      sourceSurface: 'mobile-viewer-actions',
      creatorSeesSaver: true,
    });
  });

  it('keeps the creator out of a save made while the notice module is telling the viewer', async () => {
    mocks.auth.api.saveShowcasePost.mockResolvedValueOnce({ success: true, isSaved: true, saveCount: 1 });
    mocks.creatorSeesSaverFields.mockReturnValueOnce({ saverNotYetTold: true });
    mountHandlers(postItem()).handleAction('save');

    await vi.waitFor(() => expect(refreshViewerMediaCaches).toHaveBeenCalledTimes(1));
    expect(mocks.auth.api.saveShowcasePost).toHaveBeenCalledWith('post-1', {
      shouldSave: true,
      sourceSurface: 'mobile-viewer-actions',
      saverNotYetTold: true,
    });
  });

  it('decides what the save says about its saver at the tap, before the request leaves', () => {
    mocks.auth.api.saveShowcasePost.mockReturnValueOnce(new Promise(() => {}));
    mocks.creatorSeesSaverFields.mockReturnValueOnce({ saverNotYetTold: true });
    mountHandlers(postItem()).handleAction('save');

    // Asked in the same turn as the tap, not after anything the request waits on.
    expect(mocks.creatorSeesSaverFields).toHaveBeenCalledWith('viewer-1', true);
  });
});

describe('Change visibility from the menu', () => {
  const ownPost = () => postItem({ source: 'profile-posts', sourceType: 'owner-post', ownerPostId: 'post-1', visibility: 'private' });

  it("writes the new visibility into the caches before the reads, so Share has the post's link at once", async () => {
    mocks.auth.api.updatePost.mockResolvedValueOnce({ success: true });
    mountHandlers(ownPost()).handleAction('change-visibility');
    pickReason('Anyone with the link');

    await vi.waitFor(() => expect(refreshViewerMediaCaches).toHaveBeenCalledTimes(1));
    expect(mocks.auth.api.updatePost).toHaveBeenCalledWith('post-1', { visibility: 'unlisted' });
    expect(patchPostVisibilityInCaches).toHaveBeenCalledTimes(1);
    expect(patchPostVisibilityInCaches).toHaveBeenCalledWith(mocks.queryClient, 'viewer-1', 'post-1', 'unlisted');
    expect(vi.mocked(patchPostVisibilityInCaches).mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(refreshViewerMediaCaches).mock.invocationCallOrder[0]);
  });

  it('writes nothing when the change is refused', async () => {
    mocks.auth.api.updatePost.mockRejectedValueOnce(new Error('Could not save.'));
    mountHandlers(ownPost()).handleAction('change-visibility');
    pickReason('Anyone with the link');

    await vi.waitFor(() => expect(mocks.showMessageDialog).toHaveBeenCalledTimes(1));
    expect(patchPostVisibilityInCaches).not.toHaveBeenCalled();
    expect(refreshViewerMediaCaches).not.toHaveBeenCalled();
  });
});

describe('rows with nowhere to go', () => {
  it('does nothing for the retired Open original post and Edit linked post rows', () => {
    const handlers = mountHandlers(postItem({ linkedPostId: 'post-9' }));
    handlers.handleAction('open-original');
    handlers.handleAction('edit-linked');
    expect(mocks.router.push).not.toHaveBeenCalled();
  });
});

describe('Report user', () => {
  it('files the creator under harassment, the reason the web files, and keeps the reel surface', async () => {
    mocks.showConfirmDialog.mockResolvedValue(true);
    mountHandlers(postItem()).handleAction('report-user');

    await vi.waitFor(() => expect(mocks.auth.api.reportUser).toHaveBeenCalledTimes(1));
    expect(mocks.auth.api.reportUser).toHaveBeenCalledWith('creator-1', {
      reason: 'harassment',
      sourceSurface: 'showcase-reel',
      details: 'Reported from post post-1.',
    });
  });
});

describe('Block user', () => {
  const invalidatedKeys = () => mocks.queryClient.invalidateQueries.mock.calls
    .map(([filters]) => (filters as { queryKey: unknown[] }).queryKey);

  /** A page of a creator's grid, as the creator page caches it. */
  const gridPage = (creatorId: string): CreatorProfileResponse => ({
    profile: { id: creatorId, username: creatorId, displayName: creatorId } as CreatorProfileResponse['profile'],
    stats: undefined,
    items: [{ id: `${creatorId}-post` } as CreatorProfileResponse['items'][number]],
    pageInfo: { hasMore: true, nextLimit: 48, nextOffset: 24, limit: 24, offset: 0 },
    viewer: { isOwner: false, isFollowing: true, blockedByViewer: false },
  });

  /** What the block writes over every cached creator grid, applied to one. */
  function blockedGrid(creatorId: string) {
    const [filters, write] = mocks.queryClient.setQueriesData.mock.calls[0] as unknown as [
      { queryKey: unknown[] },
      (data: { pages: CreatorProfileResponse[]; pageParams: unknown[] } | undefined) => unknown,
    ];
    expect(filters).toEqual({ queryKey: ['creator-profile'] });
    return write({ pages: [gridPage(creatorId), gridPage(creatorId)], pageParams: [0, 24] });
  }

  // The reel used to refresh every feed and close: each lane behind it was read
  // again as a new ranked session, a reshuffle and dozens of deliveries served
  // that nobody saw (audit 02-4). The screen now takes the creator out itself.
  // Every creator's grid was read again too, page by page (audit 02-8): the
  // blocked creator's cached pages now say so instead.
  it('hands the creator to the screen, writes their grid as blocked, and reads again only the Saved list and count, never a lane or a grid', async () => {
    mocks.showConfirmDialog.mockResolvedValue(true);
    mocks.auth.api.blockUser.mockResolvedValueOnce({ success: true });
    const onBlocked = vi.fn();
    const onSourceRefresh = vi.fn();
    mountHandlers(postItem(), { onBlocked, onSourceRefresh }).handleAction('block-user');

    await vi.waitFor(() => expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledTimes(3));
    expect(mocks.auth.api.blockUser).toHaveBeenCalledWith('creator-1');
    expect(onBlocked.mock.calls).toEqual([['creator-1']]);
    expect(invalidatedKeys()).toEqual([
      ['home-shelf'],
      ['profile-saved-media', 'viewer-1'],
      ['profile', 'viewer-1'],
    ]);
    // Home's shelf is only marked stale: its card is taken out, nothing is read for it now.
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['home-shelf'], refetchType: 'none' });
    expect(invalidatedKeys().some((key) => ['showcase-feed', 'immersive-preview-source', 'creator-profile'].includes(key[0] as string))).toBe(false);
    expect(refreshViewerMediaCaches).not.toHaveBeenCalled();
    expect(onSourceRefresh).not.toHaveBeenCalled();
    // The creator's page, under a reel or later, says "You blocked": one page, no posts.
    expect(blockedGrid('creator-1')).toMatchObject({
      pages: [{ items: [], viewer: { blockedByViewer: true, isFollowing: false }, pageInfo: { hasMore: false } }],
      pageParams: [0],
    });
    // Another creator's grid is left as it was.
    expect(blockedGrid('creator-2')).toBeUndefined();
    // A block ends both follows; nothing is cut to its first page under a reader.
    expect(mocks.queryClient.setQueryData.mock.calls).toEqual([[['creator-follow-state', 'creator-1'], { following: false }]]);
    // The grid says so before the screen moves on, and the reads come after it.
    expect(mocks.queryClient.setQueriesData.mock.invocationCallOrder[0])
      .toBeLessThan(onBlocked.mock.invocationCallOrder[0]);
    expect(onBlocked.mock.invocationCallOrder[0])
      .toBeLessThan(mocks.queryClient.invalidateQueries.mock.invocationCallOrder[0]);
    expect(haptic.success).toHaveBeenCalledTimes(1);
    expect(mocks.announce).toHaveBeenCalledWith('@maya blocked.');
    expect(mocks.showErrorDialog).not.toHaveBeenCalled();
  });

  // The text post page offers Block with nowhere of its own to take the posts
  // out of, so it keeps the full refresh it had; the creator's grid says
  // "You blocked" there too.
  it('refreshes every cache, as before, on a screen that takes no posts out itself', async () => {
    mocks.showConfirmDialog.mockResolvedValue(true);
    mocks.auth.api.blockUser.mockResolvedValueOnce({ success: true });
    const onSourceRefresh = vi.fn();
    mountHandlers(postItem(), { onSourceRefresh }).handleAction('block-user');

    await vi.waitFor(() => expect(onSourceRefresh).toHaveBeenCalledTimes(1));
    // The feed lanes lose the creator's posts where they stand; none is read again.
    expect(refreshViewerMediaCaches).toHaveBeenCalledWith(mocks.queryClient, 'viewer-1', { blockedCreatorId: 'creator-1' });
    expect(mocks.queryClient.invalidateQueries).not.toHaveBeenCalled();
    expect(blockedGrid('creator-1')).toMatchObject({ pages: [{ items: [], viewer: { blockedByViewer: true } }] });
    expect(mocks.queryClient.setQueryData).toHaveBeenCalledWith(['creator-follow-state', 'creator-1'], { following: false });
  });

  it('leaves the reel and every cache alone when the block fails', async () => {
    mocks.showConfirmDialog.mockResolvedValue(true);
    mocks.auth.api.blockUser.mockRejectedValueOnce(new Error('Network request failed'));
    const onBlocked = vi.fn();
    mountHandlers(postItem(), { onBlocked }).handleAction('block-user');

    await vi.waitFor(() => expect(mocks.showErrorDialog).toHaveBeenCalledWith('Could not block user', expect.any(Error)));
    expect(onBlocked).not.toHaveBeenCalled();
    expect(mocks.queryClient.invalidateQueries).not.toHaveBeenCalled();
    expect(mocks.queryClient.setQueriesData).not.toHaveBeenCalled();
    expect(mocks.queryClient.setQueryData).not.toHaveBeenCalled();
    expect(refreshViewerMediaCaches).not.toHaveBeenCalled();
    expect(mocks.announce).not.toHaveBeenCalled();
  });

  it('blocks nobody when the reader backs out of the confirmation', async () => {
    mocks.showConfirmDialog.mockResolvedValue(false);
    const onBlocked = vi.fn();
    mountHandlers(postItem(), { onBlocked }).handleAction('block-user');

    await vi.waitFor(() => expect(mocks.showConfirmDialog).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(mocks.auth.api.blockUser).not.toHaveBeenCalled();
    expect(onBlocked).not.toHaveBeenCalled();
    expect(mocks.queryClient.invalidateQueries).not.toHaveBeenCalled();
  });
});

describe('a signed-out reader', () => {
  it('goes to sign in from Report and Block, and comes back to the screen the item is on', () => {
    mocks.auth.user = null;
    const handlers = mountHandlers(postItem(), { authReturnTo: '/post/post-1' });

    handlers.handleAction('report-content');
    handlers.handleAction('report-user');
    handlers.handleAction('block-user');

    const signIn = { pathname: '/auth', params: { returnTo: '/post/post-1' } };
    expect(mocks.router.push.mock.calls).toEqual([[signIn], [signIn], [signIn]]);
    expect(mocks.showActionSheet).not.toHaveBeenCalled();
    expect(mocks.showConfirmDialog).not.toHaveBeenCalled();
  });

  it('keeps the plain sign-in where the screen names no way back', () => {
    mocks.auth.user = null;
    mountHandlers(postItem()).handleAction('block-user');

    expect(mocks.router.push).toHaveBeenCalledWith('/auth');
  });
});

/** One of the owner's creations, as the Creations library lists it. */
function creationItem(overrides: Partial<ImmersivePreviewItem> = {}): ImmersivePreviewItem {
  return postItem({
    id: 'gen-1',
    source: 'profile-creations',
    sourceType: 'generation',
    creatorId: null,
    showcasePostId: null,
    generationId: 'gen-1',
    availability: 'available',
    availableActions: ['publish', 'recreate', 'archive', 'delete-creation', 'download', 'view-details'],
    ...overrides,
  });
}

describe('Delete creation', () => {
  it('asks first, in red, and says nothing of a post when there is none', async () => {
    mocks.showConfirmDialog.mockResolvedValue(false);
    mountHandlers(creationItem()).handleAction('delete-creation');

    await vi.waitFor(() => expect(mocks.showConfirmDialog).toHaveBeenCalledWith({
      title: 'Delete this creation?',
      message: 'This can’t be undone.',
      confirmLabel: 'Delete',
      destructive: true,
    }));
    await Promise.resolve();
    expect(mocks.auth.api.deleteGeneration).not.toHaveBeenCalled();
    expect(removeGenerationFromCaches).not.toHaveBeenCalled();
  });

  it("says what becomes of the creation's post", async () => {
    mocks.showConfirmDialog.mockResolvedValue(false);
    mountHandlers(creationItem({ linkedPostId: 'post-9' })).handleAction('delete-creation');

    await vi.waitFor(() => expect(mocks.showConfirmDialog).toHaveBeenCalledWith(expect.objectContaining({
      message: 'This can’t be undone. Its post stays up, but remixes based on this creation may stop working.',
    })));
  });

  it('deletes it, tells the screen, then takes it out of every cache and the count', async () => {
    mocks.showConfirmDialog.mockResolvedValue(true);
    mocks.auth.api.deleteGeneration.mockResolvedValueOnce({ success: true, deleted: true, linkedPostRetained: false, message: '' });
    const onDeleted = vi.fn();
    const onSourceRefresh = vi.fn();
    mountHandlers(creationItem(), { onDeleted, onSourceRefresh }).handleAction('delete-creation');

    await vi.waitFor(() => expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['profile', 'viewer-1'] }));
    expect(mocks.auth.api.deleteGeneration).toHaveBeenCalledWith('gen-1');
    expect(onDeleted).toHaveBeenCalledWith('gen-1');
    expect(removeGenerationFromCaches).toHaveBeenCalledWith(mocks.queryClient, 'viewer-1', 'gen-1');
    expect(onDeleted.mock.invocationCallOrder[0])
      .toBeLessThan(vi.mocked(removeGenerationFromCaches).mock.invocationCallOrder[0]);
    expect(haptic.success).toHaveBeenCalledTimes(1);
    // The library's total moves by the one creation it counted.
    expect(mocks.queryClient.setQueryData).toHaveBeenCalledWith(['profile', 'viewer-1'], expect.any(Function));
    // Nothing is read again, and no library is cut to its first page.
    expect(refreshViewerMediaCaches).not.toHaveBeenCalled();
    expect(onSourceRefresh).not.toHaveBeenCalled();
  });

  it('leaves the counts alone for a run no total counts', async () => {
    mocks.showConfirmDialog.mockResolvedValue(true);
    mocks.auth.api.deleteGeneration.mockResolvedValueOnce({ success: true, deleted: true, linkedPostRetained: false, message: '' });
    // Finished with nothing to draw: neither a creation nor a failure.
    mountHandlers(creationItem({ availability: 'no-output', runStatus: 'succeeded', availableActions: ['delete-creation', 'view-details'] }))
      .handleAction('delete-creation');

    await vi.waitFor(() => expect(removeGenerationFromCaches).toHaveBeenCalledTimes(1));
    expect(mocks.queryClient.setQueryData).not.toHaveBeenCalled();
  });

  it('takes a deleted failure out of the Failed total the scope chip reads', async () => {
    mocks.showConfirmDialog.mockResolvedValue(true);
    mocks.auth.api.deleteGeneration.mockResolvedValueOnce({ success: true, deleted: true, linkedPostRetained: false, message: '' });
    mountHandlers(creationItem({
      availability: 'failed',
      runStatus: 'failed',
      availableActions: ['recreate', 'archive', 'delete-creation', 'view-details'],
    })).handleAction('delete-creation');

    await vi.waitFor(() => expect(mocks.queryClient.setQueryData).toHaveBeenCalledWith(['profile', 'viewer-1'], expect.any(Function)));
    const update = mocks.queryClient.setQueryData.mock.calls[0][1] as (profile: unknown) => { stats: Record<string, number> };
    expect(update({ stats: { creations: 6, failedCreations: 4, archivedCreations: 2, posts: 0, archivedPosts: 0, saved: 0 } }).stats)
      .toMatchObject({ creations: 6, failedCreations: 3, archivedCreations: 2 });
  });

  it("keeps everything as it was and says the server's reason when the delete is refused", async () => {
    mocks.showConfirmDialog.mockResolvedValue(true);
    const refused = new Error('Creation not found.');
    mocks.auth.api.deleteGeneration.mockRejectedValueOnce(refused);
    const onDeleted = vi.fn();
    mountHandlers(creationItem(), { onDeleted }).handleAction('delete-creation');

    await vi.waitFor(() => expect(mocks.showErrorDialog).toHaveBeenCalledWith('Could not delete creation', refused));
    expect(haptic.error).toHaveBeenCalledTimes(1);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(removeGenerationFromCaches).not.toHaveBeenCalled();
  });
});

describe('Archive and Restore of a creation', () => {
  it('writes the change into the loaded pages instead of cutting every library and reading the feeds again', async () => {
    mocks.showConfirmDialog.mockResolvedValue(true);
    mocks.auth.api.archiveGeneration.mockResolvedValueOnce({ success: true });
    const onSourceRefresh = vi.fn();
    mountHandlers(creationItem(), { onSourceRefresh }).handleAction('archive');

    await vi.waitFor(() => expect(applyGenerationArchiveToCaches).toHaveBeenCalledTimes(1));
    expect(mocks.auth.api.archiveGeneration).toHaveBeenCalledWith('gen-1');
    expect(applyGenerationArchiveToCaches).toHaveBeenCalledWith({
      api: mocks.auth.api,
      queryClient: mocks.queryClient,
      userId: 'viewer-1',
      generationId: 'gen-1',
      archivedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
    });
    expect(refreshViewerMediaCaches).not.toHaveBeenCalled();
    expect(onSourceRefresh).not.toHaveBeenCalled();
  });

  it('restores with no archive date', async () => {
    mocks.showConfirmDialog.mockResolvedValue(true);
    mocks.auth.api.restoreGeneration.mockResolvedValueOnce({ success: true });
    mountHandlers(creationItem({ archivedAt: '2026-10-01T00:00:00.000Z', availableActions: ['restore', 'delete-creation', 'view-details'] }))
      .handleAction('restore');

    await vi.waitFor(() => expect(applyGenerationArchiveToCaches).toHaveBeenCalledWith(expect.objectContaining({
      generationId: 'gen-1',
      archivedAt: null,
    })));
    expect(mocks.auth.api.restoreGeneration).toHaveBeenCalledWith('gen-1');
  });

  it('moves the scope totals the chips read: a creation to Archived, a failure out of Failed', async () => {
    const totals = { stats: { creations: 6, failedCreations: 4, archivedCreations: 2, posts: 0, archivedPosts: 0, saved: 0 } };
    const archiveAndRead = async (item: ImmersivePreviewItem) => {
      mocks.queryClient.setQueryData.mockClear();
      vi.mocked(applyGenerationArchiveToCaches).mockClear();
      mocks.showConfirmDialog.mockResolvedValue(true);
      mocks.auth.api.archiveGeneration.mockResolvedValueOnce({ success: true });
      mountHandlers(item).handleAction('archive');
      await vi.waitFor(() => expect(applyGenerationArchiveToCaches).toHaveBeenCalledTimes(1));
      const update = mocks.queryClient.setQueryData.mock.calls[0][1] as (profile: unknown) => { stats: Record<string, number> };
      return update(totals).stats;
    };

    await expect(archiveAndRead(creationItem())).resolves.toMatchObject({ creations: 5, archivedCreations: 3, failedCreations: 4 });
    await expect(archiveAndRead(creationItem({
      availability: 'failed',
      runStatus: 'failed',
      availableActions: ['recreate', 'archive', 'delete-creation', 'view-details'],
    }))).resolves.toMatchObject({ creations: 6, archivedCreations: 2, failedCreations: 3 });
  });

  // The app said "Could not update media / Please try again." to a refusal
  // the server explains (below the cut, audit 01).
  it("says the server's reason when it refuses", async () => {
    mocks.showConfirmDialog.mockResolvedValue(true);
    const refused = new Error('Creation not found.');
    mocks.auth.api.restoreGeneration.mockRejectedValueOnce(refused);
    mountHandlers(creationItem({ archivedAt: '2026-10-01T00:00:00.000Z' })).handleAction('restore');

    await vi.waitFor(() => expect(mocks.showErrorDialog).toHaveBeenCalledWith('Could not restore creation', refused));
    expect(applyGenerationArchiveToCaches).not.toHaveBeenCalled();
    expect(mocks.showMessageDialog).not.toHaveBeenCalled();
  });
});

describe("a template output's Open run", () => {
  it('opens the run that made it', () => {
    mountHandlers(creationItem({
      templateRun: { runId: 'run 7', endedAs: 'cancelled' },
      availableActions: ['open-run', 'download', 'view-details'],
    })).handleAction('open-run');

    expect(mocks.router.push).toHaveBeenCalledWith('/template-runs/run%207');
  });
});

/** A guest, as `useAuth` reports one: an identity, and no account. */
function asGuest(identityUserId = 'guest-1') {
  mocks.auth.user = null;
  mocks.auth.isGuest = true;
  mocks.auth.identityUserId = identityUserId;
}

// 02-9: `/api/showcase/save` is an account's. The post page's ⋮ Save sent a
// guest's save straight to the server, which refused it, and the guest read
// "Could not update media".
describe('Save from the menu, without an account', () => {
  it('asks a guest to sign up, back to the screen the item is on, and saves nothing', () => {
    asGuest();
    const onSave = vi.fn();
    const handlers = mountHandlers(postItem(), { onSave, authReturnTo: '/post/post-1' });

    handlers.handleAction('save');
    handlers.handleAction('unsave');

    const signIn = { pathname: '/join', params: { returnTo: '/post/post-1' } };
    expect(mocks.router.push.mock.calls).toEqual([[signIn], [signIn]]);
    expect(onSave).not.toHaveBeenCalled();
    expect(mocks.auth.api.saveShowcasePost).not.toHaveBeenCalled();
    expect(refreshViewerMediaCaches).not.toHaveBeenCalled();
  });

  it('asks a reader with no identity at all the same, where the screen has no Save of its own', () => {
    mocks.auth.user = null;
    mocks.auth.identityUserId = null;
    mountHandlers(postItem()).handleAction('save');

    expect(mocks.router.push).toHaveBeenCalledWith('/join');
    expect(mocks.auth.api.saveShowcasePost).not.toHaveBeenCalled();
  });
});

describe('Report AI output', () => {
  it("files an account's report after asking, and says it was received", async () => {
    mocks.showConfirmDialog.mockResolvedValue(true);
    mocks.auth.api.reportGeneration.mockResolvedValueOnce({ success: true });
    mountHandlers(creationItem()).handleAction('report-ai-output');

    await vi.waitFor(() => expect(mocks.showMessageDialog).toHaveBeenCalledWith({
      title: 'Report received',
      message: 'Thank you. The generated output was sent to the safety team.',
    }));
    expect(mocks.showConfirmDialog).toHaveBeenCalledWith(expect.objectContaining({
      title: 'Report offensive AI output?',
      confirmLabel: 'Report AI output',
      destructive: true,
    }));
    expect(mocks.auth.api.reportGeneration).toHaveBeenCalledWith('gen-1', {
      reason: 'offensive_ai_output',
      sourceSurface: 'generation-viewer',
      details: 'Reported from the mobile generated-media viewer.',
    });
    expect(haptic.success).toHaveBeenCalledTimes(1);
    expect(mocks.router.push).not.toHaveBeenCalled();
  });

  // 02-2: the server takes a guest's report of its own generation, and no other.
  it('lets a guest report its own creation without an account, and offers it the row', async () => {
    asGuest();
    mocks.showConfirmDialog.mockResolvedValue(true);
    mocks.auth.api.reportGeneration.mockResolvedValueOnce({ success: true });
    const handlers = mountHandlers(creationItem());

    expect(handlers.actions).toContain('report-ai-output');
    handlers.handleAction('report-ai-output');

    await vi.waitFor(() => expect(mocks.auth.api.reportGeneration).toHaveBeenCalledWith('gen-1', {
      reason: 'offensive_ai_output',
      sourceSurface: 'generation-viewer',
      details: 'Reported from the mobile generated-media viewer.',
    }));
    expect(mocks.router.push).not.toHaveBeenCalled();
    expect(haptic.success).toHaveBeenCalledTimes(1);
  });

  it('sends a guest to sign in for a generation that is not its own', () => {
    asGuest();
    // A post carries the id of the creation behind it, which is its creator's.
    mountHandlers(postItem({ generationId: 'gen-9' }), { authReturnTo: '/post/post-1' })
      .handleAction('report-ai-output');
    // A creation whose item names someone else as its creator.
    const other = mountHandlers(creationItem({ creatorId: 'creator-1' }));
    expect(other.actions).not.toContain('report-ai-output');
    other.handleAction('report-ai-output');

    expect(mocks.router.push.mock.calls).toEqual([
      [{ pathname: '/auth', params: { returnTo: '/post/post-1' } }],
      ['/auth'],
    ]);
    expect(mocks.showConfirmDialog).not.toHaveBeenCalled();
    expect(mocks.auth.api.reportGeneration).not.toHaveBeenCalled();
  });

  it('files nothing when the reader backs out of the confirmation', async () => {
    asGuest();
    mocks.showConfirmDialog.mockResolvedValue(false);
    mountHandlers(creationItem()).handleAction('report-ai-output');

    await vi.waitFor(() => expect(mocks.showConfirmDialog).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(mocks.auth.api.reportGeneration).not.toHaveBeenCalled();
    expect(mocks.showMessageDialog).not.toHaveBeenCalled();
  });

  it("says the server's reason when it refuses the report", async () => {
    mocks.showConfirmDialog.mockResolvedValue(true);
    const refused = new Error('Create an account to use this feature.');
    mocks.auth.api.reportGeneration.mockRejectedValueOnce(refused);
    mountHandlers(creationItem()).handleAction('report-ai-output');

    await vi.waitFor(() => expect(mocks.showErrorDialog).toHaveBeenCalledWith('Could not report AI output', refused));
    expect(haptic.error).toHaveBeenCalledTimes(1);
    expect(mocks.showMessageDialog).not.toHaveBeenCalled();
  });
});

// 02-1: a guest's creations are its library, keyed by its identity, so what
// it does to one of them reaches the pages its Profile grid shows.
describe("a guest's own creations", () => {
  it('leave the library its identity keys when deleted', async () => {
    asGuest('guest-1');
    mocks.showConfirmDialog.mockResolvedValue(true);
    mocks.auth.api.deleteGeneration.mockResolvedValueOnce({ success: true, deleted: true, linkedPostRetained: false, message: '' });
    mountHandlers(creationItem()).handleAction('delete-creation');

    await vi.waitFor(() => expect(removeGenerationFromCaches).toHaveBeenCalledWith(mocks.queryClient, 'guest-1', 'gen-1'));
    expect(mocks.router.push).not.toHaveBeenCalled();
  });
});

// Owner, 2026-12-02: a creation with no post is shared by link in one press.
describe('Share link on a creation with no post', () => {
  const titleSource = { title: null, prompt: 'A lighthouse on a cliff at dusk', model: 'nano-banana', category: 'image', creationMode: null };
  const answer = {
    success: true,
    postId: 'post-7',
    visibility: 'unlisted',
    showcasePath: '/showcase/post-7',
    ownerPath: null,
    resourceBundlePath: null,
  };

  it('makes a post shared by link, hands its link to the share sheet, and reads the library again', async () => {
    mocks.auth.api.publishGeneration.mockResolvedValueOnce(answer);
    mocks.share.mockResolvedValueOnce({ action: 'sharedAction' });
    const onSourceRefresh = vi.fn();
    mountHandlers(creationItem({ postTitleSource: titleSource }), { onSourceRefresh }).handleAction('share-link');

    await vi.waitFor(() => expect(onSourceRefresh).toHaveBeenCalledTimes(1));
    expect(mocks.auth.api.publishGeneration).toHaveBeenCalledWith({
      generationId: 'gen-1',
      visibility: 'unlisted',
      title: 'Lighthouse on a cliff at dusk',
      shareInputMediaForRemix: false,
      // Never over a post the creation already has.
      onlyIfUnposted: true,
    });
    // iOS is handed the link alone (`shareLinkContent`), named for where it was shared from.
    expect(mocks.share).toHaveBeenCalledWith({ url: 'https://magicbooklet.com/showcase/post-7?s=my-creations' });
    expect(refreshViewerMediaCaches).toHaveBeenCalledWith(mocks.queryClient, 'viewer-1');
    // The creation's card reads Link only before the share sheet is answered.
    expect(vi.mocked(refreshViewerMediaCaches).mock.invocationCallOrder[0])
      .toBeLessThan(mocks.share.mock.invocationCallOrder[0]);
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['profile', 'viewer-1'] });
    expect(mocks.showErrorDialog).not.toHaveBeenCalled();
  });

  it('asks once for two presses', async () => {
    let settle!: (value: typeof answer) => void;
    mocks.auth.api.publishGeneration.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
    mocks.share.mockResolvedValue({ action: 'dismissedAction' });
    const handlers = mountHandlers(creationItem({ postTitleSource: titleSource }));

    handlers.handleAction('share-link');
    handlers.handleAction('share-link');
    settle(answer);

    await vi.waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(1));
    expect(mocks.auth.api.publishGeneration).toHaveBeenCalledTimes(1);
  });

  // The library's read took seconds on a device, with the menu closed and nothing on screen:
  // the sheet opens as the publish answers, and the read goes on under it.
  it('opens the share sheet before the library read answers, and asks for no second link meanwhile', async () => {
    mocks.auth.api.publishGeneration.mockResolvedValueOnce(answer).mockResolvedValueOnce(answer);
    mocks.share.mockResolvedValueOnce({ action: 'sharedAction' }).mockResolvedValueOnce({ action: 'sharedAction' });
    let finishRead!: () => void;
    vi.mocked(refreshViewerMediaCaches).mockReturnValueOnce(new Promise<undefined>((resolve) => {
      finishRead = () => resolve(undefined);
    }));
    const onSourceRefresh = vi.fn();
    const handlers = mountHandlers(creationItem({ postTitleSource: titleSource }), { onSourceRefresh });

    handlers.handleAction('share-link');
    await vi.waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(1));
    expect(refreshViewerMediaCaches).toHaveBeenCalledTimes(1);
    expect(onSourceRefresh).not.toHaveBeenCalled();

    // The card does not read posted yet: a second press makes no second post.
    handlers.handleAction('share-link');
    await Promise.resolve();
    expect(mocks.auth.api.publishGeneration).toHaveBeenCalledTimes(1);

    finishRead();
    await vi.waitFor(() => expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledWith({ queryKey: ['profile', 'viewer-1'] }));
    expect(onSourceRefresh).toHaveBeenCalledTimes(1);
    // Both settled, the guard lets go.
    await new Promise((resolve) => setTimeout(resolve, 0));
    handlers.handleAction('share-link');
    await vi.waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(2));
    expect(mocks.auth.api.publishGeneration).toHaveBeenCalledTimes(2);
  });

  it('a library read that fails still opens the sheet and throws nothing', async () => {
    mocks.auth.api.publishGeneration.mockResolvedValueOnce(answer);
    mocks.share.mockResolvedValueOnce({ action: 'sharedAction' });
    vi.mocked(refreshViewerMediaCaches).mockRejectedValueOnce(new Error('Network request failed'));
    mountHandlers(creationItem({ postTitleSource: titleSource })).handleAction('share-link');

    await vi.waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mocks.showErrorDialog).not.toHaveBeenCalled();
  });

  it('says it is waiting while the link is made, and stops saying so when it is made', async () => {
    let settle!: (value: typeof answer) => void;
    mocks.auth.api.publishGeneration.mockReturnValueOnce(new Promise((resolve) => { settle = resolve; }));
    mocks.share.mockResolvedValueOnce({ action: 'sharedAction' });
    const onPending = vi.fn();
    mountHandlers(creationItem({ postTitleSource: titleSource }), { onPending }).handleAction('share-link');

    expect(onPending.mock.calls).toEqual([['share-link']]);
    settle(answer);
    await vi.waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(1));
    expect(onPending.mock.calls).toEqual([['share-link'], [null]]);
    // Cleared as the publish answered, before the sheet opened.
    expect(onPending.mock.invocationCallOrder[1]).toBeLessThan(mocks.share.mock.invocationCallOrder[0]);
  });

  it('stops saying it is waiting when no link could be made', async () => {
    mocks.auth.api.publishGeneration.mockRejectedValueOnce(new Error('This creation cannot be shared.'));
    const onPending = vi.fn();
    mountHandlers(creationItem({ postTitleSource: titleSource }), { onPending }).handleAction('share-link');

    await vi.waitFor(() => expect(mocks.showErrorDialog).toHaveBeenCalledTimes(1));
    expect(onPending.mock.calls).toEqual([['share-link'], [null]]);
  });

  // The guard and the wait were let go only on the paths that returned: a share sheet that threw
  // as it opened left Share link dead, and every card grey, until the screen was mounted again.
  it('lets go of the wait and the guard when the share sheet cannot open', async () => {
    mocks.auth.api.publishGeneration.mockResolvedValueOnce(answer).mockResolvedValueOnce(answer);
    mocks.share
      .mockImplementationOnce(() => { throw new Error('No share sheet.'); })
      .mockResolvedValueOnce({ action: 'sharedAction' });
    const onPending = vi.fn();
    const handlers = mountHandlers(creationItem({ postTitleSource: titleSource }), { onPending });

    handlers.handleAction('share-link');
    await vi.waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(onPending.mock.calls).toEqual([['share-link'], [null]]);

    handlers.handleAction('share-link');
    await vi.waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(2));
  });

  it("says the server's reason when no link was made, and opens no share sheet", async () => {
    const refused = new Error('This creation cannot be shared.');
    mocks.auth.api.publishGeneration.mockRejectedValueOnce(refused);
    mountHandlers(creationItem({ postTitleSource: titleSource })).handleAction('share-link');

    await vi.waitFor(() => expect(mocks.showErrorDialog).toHaveBeenCalledWith('Could not make a link', refused));
    expect(haptic.error).toHaveBeenCalledTimes(1);
    expect(mocks.share).not.toHaveBeenCalled();
    expect(refreshViewerMediaCaches).not.toHaveBeenCalled();
  });

  it('a dismissed share sheet is no error: the post is made and its link stays on the card', async () => {
    mocks.auth.api.publishGeneration.mockResolvedValueOnce(answer);
    mocks.share.mockRejectedValueOnce(new Error('User did not share'));
    const onSourceRefresh = vi.fn();
    mountHandlers(creationItem({ postTitleSource: titleSource }), { onSourceRefresh }).handleAction('share-link');

    await vi.waitFor(() => expect(mocks.share).toHaveBeenCalledTimes(1));
    await Promise.resolve();
    expect(mocks.showErrorDialog).not.toHaveBeenCalled();
    expect(onSourceRefresh).toHaveBeenCalledTimes(1);
  });

  it('asks a guest to sign up and makes no post', () => {
    asGuest();
    mountHandlers(creationItem({ postTitleSource: titleSource }), { authReturnTo: '/viewer' }).handleAction('share-link');

    expect(mocks.router.push).toHaveBeenCalledWith({ pathname: '/join', params: { returnTo: '/viewer' } });
    expect(mocks.auth.api.publishGeneration).not.toHaveBeenCalled();
  });
});
