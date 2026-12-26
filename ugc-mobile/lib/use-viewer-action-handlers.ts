import { useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useRef } from 'react';
import { AccessibilityInfo, Linking, Platform, Share } from 'react-native';

import type { createApiClient, MagicbookletApiClient } from '@/lib/api-client';
import { useAuth } from '@/lib/auth';
import { creationShareLinkSheetInput, shareCreationByLink } from '@/lib/creation-share-link';
import { env } from '@/lib/env';
import { shareLinkContent } from '@/lib/share-sheet-content';
import { openSignUpSheet } from './join-navigation';
import { showActionSheet } from '@/lib/action-sheet';
import { setCachedCreatorProfileBlocked } from '@/lib/creator-profile-view-model';
import { showConfirmDialog, showErrorDialog, showMessageDialog } from '@/lib/dialog';
import { isAmbiguousGenerationStartFailure } from '@/lib/generation-attempts';
import {
  previewFinishBody,
  SEEDANCE_PREVIEW_WORDS,
  seedanceFinishOptionLabel,
  seedancePreviewClosesInLabel,
  type SeedancePreviewFinishOption,
} from '@/lib/seedance-preview/seedance-preview';
import { haptic } from '@/lib/haptics';
import { creatorSeesSaverFields } from '@/lib/saver-notice';
import type { ImmersiveSourceData } from '@/lib/immersive-preview-source-data';
import { immersiveViewerHref, type ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import {
  archivePost as runArchivePost,
  changePostVisibility,
  deletePost as runDeletePost,
  pickPostVisibility,
  resolveLinkedLifecyclePost,
  restorePost as runRestorePost,
  toPostLifecyclePost,
  type PostLifecyclePost,
} from '@/lib/post-lifecycle';
import type { OwnerPostsResponse } from '@/lib/types';
import { takeOffHomeShelf } from '@/lib/home-shelf-cache';
import { adjustProfileStats, creationStatsDelta, invalidateProfileStats } from '@/lib/profile-stats';
import { invalidateActiveGenerations } from '@/lib/active-generations';
import { creatorFollowStateQueryKey } from '@/lib/use-creator-follow';
import {
  buildShareUrl,
  getDeleteCreationConfirmation,
  getViewerSafetyActions,
  getViewerShareSourceSurface,
  isViewerOwnGeneration,
} from '@/lib/viewer-actions';
import {
  applyGenerationArchiveToCaches,
  patchPostVisibilityInCaches,
  refreshViewerMediaCaches,
  removeGenerationFromCaches,
} from '@/lib/viewer-media-cache';
import type { ShowcaseFeedLaneChange } from '@/lib/showcase-feed-lane-refresh';

/**
 * What a screen hands the viewer's actions for one item: the parts of an action
 * that belong to the screen (opening comments or details, sharing, leaving the
 * reel after a delete) rather than to the item.
 */
export interface ViewerActionCallbacks {
  onComments?: () => void;
  onDetails: () => void;
  onHideCreator?: () => void;
  onNotInterested?: () => void;
  onRecreate: () => void;
  /**
   * The screen's own Save, where it has one: the reel's is optimistic and
   * tells the ranker. Without it the row saves through the API and refreshes
   * every cache that shows the item.
   */
  onSave?: (item: ImmersivePreviewItem) => void;
  onShare: () => void;
  /** The item was deleted, with the id it had: the screen moves on from it. */
  onDeleted?: (id: string) => void;
  /**
   * A block went through, and the screen takes the creator's posts out of what
   * it shows and of the feed lanes: the reel, which then moves on to the next
   * post by someone else. Without it, a block refreshes every cache instead.
   */
  onBlocked?: (userId: string) => void;
  /** A report about the post went through: the reel takes the post out and moves on, as the web's does. */
  onReported?: (item: ImmersivePreviewItem) => void;
  onUnlockRemix?: () => void;
  onSourceRefresh: () => void;
  /**
   * An action that keeps the person waiting on the server, with the menu already put away: called
   * with its id as it starts and with null as the server answers, so the screen can show the wait
   * (the Creations card greys its buttons and spins Publish while Share link makes its post).
   */
  onPending?: (action: string | null) => void;
  /**
   * Where sign-in comes back to when a signed-out reader picks an action that
   * needs an account (Report, Block): the screen showing this item. Without
   * it, sign-in ends on Home and the reader has lost the post.
   */
  authReturnTo?: string;
}

/**
 * The actions a viewer item offers and what each one does, shared by the two
 * places they are drawn: the native menu on the item's ••• (`components/
 * viewer-actions-menu.tsx`) and `ViewerActionSheet`, its fallback where native
 * menus are missing. `onClose` is the sheet's: it runs before every action.
 */
type PostReportReason = Parameters<ReturnType<typeof createApiClient>['reportPost']>[1]['reason'];

const POST_REPORT_REASONS: Array<{ label: string; value: PostReportReason; aboutRecipe?: boolean }> = [
  { label: 'Spam', value: 'spam' },
  { label: 'Stolen content', value: 'stolen_content' },
  { label: 'Misleading recipe', value: 'misleading_unlock', aboutRecipe: true },
  { label: 'Unsafe content', value: 'unsafe_content' },
  { label: 'Payment issue', value: 'payment_issue', aboutRecipe: true },
  { label: 'Something else', value: 'other' },
];

/**
 * Archive or restore one creation: asked first, then the server, then the row
 * changed in the pages already loaded (`applyGenerationArchiveToCaches`). The
 * ••• and a profile card's own Restore both come through here. A refusal says
 * what the server said: it refuses a template's output and a creation
 * moderation took down, and "Please try again" told neither.
 */
export async function changeGenerationArchive({
  api,
  queryClient,
  userId,
  item,
  archive,
}: {
  api: Pick<MagicbookletApiClient, 'archiveGeneration' | 'restoreGeneration' | 'listGenerations' | 'listOwnerPosts' | 'getSavedMedia'>;
  queryClient: QueryClient;
  userId: string | undefined;
  item: Pick<ImmersivePreviewItem, 'id' | 'archivedAt' | 'availability' | 'runStatus'>;
  archive: boolean;
}): Promise<'done' | 'cancelled' | 'failed'> {
  const confirmed = await showConfirmDialog(archive
    ? { title: 'Archive creation', message: 'You can restore it later from your profile.', confirmLabel: 'Archive', destructive: true }
    : { title: 'Restore creation', message: 'Return this item to your active media?', confirmLabel: 'Restore' });
  if (!confirmed) return 'cancelled';
  try {
    await (archive ? api.archiveGeneration(item.id) : api.restoreGeneration(item.id));
  } catch (error) {
    haptic.error();
    showErrorDialog(archive ? 'Could not archive creation' : 'Could not restore creation', error);
    return 'failed';
  }
  const archivedAt = archive ? new Date().toISOString() : null;
  // A library member moves between Active and Archived; a failed run leaves
  // Failed when archived and returns when restored, and is counted in no
  // Archived total.
  adjustProfileStats(queryClient, userId, creationStatsDelta(item, { ...item, archivedAt }));
  await applyGenerationArchiveToCaches({
    api,
    queryClient,
    userId,
    generationId: item.id,
    archivedAt,
  });
  return 'done';
}

/**
 * Report a generated result to the safety team: asked first, then filed. The
 * reel's ••• and the creator's result card both come through here, so a report
 * from either reaches moderation the same way. `details` says where it was
 * filed from; the server knows both places as the generation viewer.
 */
export async function reportGenerationOutput({
  api,
  generationId,
  details,
}: {
  api: Pick<MagicbookletApiClient, 'reportGeneration'>;
  generationId: string;
  details: string;
}): Promise<'reported' | 'cancelled' | 'failed'> {
  const confirmed = await showConfirmDialog({
    title: 'Report offensive AI output?',
    message: 'Send this generated result to the safety team so the model and provider output can be reviewed.',
    confirmLabel: 'Report AI output',
    destructive: true,
  });
  if (!confirmed) return 'cancelled';
  try {
    await api.reportGeneration(generationId, {
      reason: 'offensive_ai_output',
      sourceSurface: 'generation-viewer',
      details,
    });
  } catch (error) {
    haptic.error();
    showErrorDialog('Could not report AI output', error);
    return 'failed';
  }
  haptic.success();
  showMessageDialog({
    title: 'Report received',
    message: 'Thank you. The generated output was sent to the safety team.',
  });
  return 'reported';
}

export function useViewerActionHandlers({
  item,
  onClose,
  onComments,
  onDetails,
  onHideCreator,
  onNotInterested,
  onRecreate,
  onSave,
  onShare,
  onDeleted,
  onBlocked,
  onReported,
  onUnlockRemix,
  onSourceRefresh,
  onPending,
  authReturnTo,
}: ViewerActionCallbacks & { item: ImmersivePreviewItem; onClose?: () => void }) {
  const { api, user, isGuest, identityUserId, updateCredits } = useAuth();
  // Whose library and caches these are: a guest's own creations are its
  // library too (02-1), keyed by its identity, as an account's are by its id.
  const viewerId = user?.id ?? (isGuest ? identityUserId ?? undefined : undefined);
  const queryClient = useQueryClient();
  const actions = [
    ...item.availableActions,
    ...(onNotInterested ? ['not-interested'] : []),
    ...(onHideCreator ? ['hide-creator'] : []),
    ...getViewerSafetyActions(item, viewerId),
  ];

  // What the action changed in the feed lanes goes with it: the lanes are
  // written to, never read again (`showcase-feed-lane-refresh.ts`).
  const refreshMedia = async (feedChange?: ShowcaseFeedLaneChange) => {
    if (feedChange) {
      await refreshViewerMediaCaches(queryClient, viewerId, feedChange);
    } else {
      await refreshViewerMediaCaches(queryClient, viewerId);
    }
    onSourceRefresh();
  };

  const removeDeletedPostFromCaches = (postId: string) => {
    const removeFromOwnerPosts = (data: OwnerPostsResponse | undefined): OwnerPostsResponse | undefined =>
      data ? { ...data, posts: data.posts.filter((post) => post.id !== postId) } : data;
    const removeFromOwnerPostPages = (
      data: InfiniteData<OwnerPostsResponse> | undefined
    ): InfiniteData<OwnerPostsResponse> | undefined => (
      data
        ? { ...data, pages: data.pages.map((page) => removeFromOwnerPosts(page) ?? page) }
        : data
    );
    const removeFromSource = (data: ImmersiveSourceData | undefined): ImmersiveSourceData | undefined =>
      data?.ownerPosts
        ? { ...data, ownerPosts: data.ownerPosts.filter((post) => post.id !== postId) }
        : data;

    queryClient.setQueryData<InfiniteData<OwnerPostsResponse>>(['profile-owner-posts', viewerId], removeFromOwnerPostPages);
    queryClient.setQueriesData<ImmersiveSourceData>({ queryKey: ['immersive-preview-source'] }, removeFromSource);
  };

  // The owner-post record the policy reasons about: its own visibility and
  // recipe for a post item, the linked post's for a creation item.
  const lifecyclePost = toPostLifecyclePost({
    id: item.id,
    visibility: item.visibility,
    archivedAt: item.archivedAt,
    bundle: item.ownerPostBundle ?? null,
  });
  const deletePost = async () => {
    const outcome = await runDeletePost({ api, post: lifecyclePost });
    if (outcome !== 'done') return;
    removeDeletedPostFromCaches(item.id);
    adjustProfileStats(queryClient, viewerId, item.archivedAt ? { archivedPosts: -1 } : { posts: -1 });
    await refreshMedia({ removedPostId: item.id });
    onDeleted?.(item.id);
  };

  // The screen moves on first, from the list it is showing; then the creation
  // leaves every cache, so nothing that lists it draws it again.
  const deleteCreation = async () => {
    const confirmed = await showConfirmDialog({ ...getDeleteCreationConfirmation(item), destructive: true });
    if (!confirmed) return;
    try {
      await api.deleteGeneration(item.id);
    } catch (error) {
      haptic.error();
      showErrorDialog('Could not delete creation', error);
      return;
    }
    haptic.success();
    onDeleted?.(item.id);
    removeGenerationFromCaches(queryClient, viewerId, item.id);
    adjustProfileStats(queryClient, viewerId, creationStatsDelta(item, null));
    await invalidateProfileStats(queryClient, viewerId);
  };

  // "Share link" on a creation with no post (owner, 2026-12-02): one press makes
  // a post of it shared by link and hands the link to the share sheet. The
  // screen is told of the wait (`onPending`) while the post is made, and the
  // sheet opens as soon as it is: the library's read, which brings the card's
  // Link only, the visibility menu and Share, starts first and goes on under the
  // sheet (it took seconds on a device, with nothing on screen). A share sheet
  // put away is no failure: the post is made and its link is on the card.
  const sharingLinkRef = useRef(false);
  const shareCreationLink = async () => {
    if (sharingLinkRef.current) return;
    sharingLinkRef.current = true;
    // The screen is told the wait is over once, whichever way the link's making ends.
    let waiting = true;
    const endWait = () => {
      if (!waiting) return;
      waiting = false;
      onPending?.(null);
    };
    onPending?.('share-link');
    const makeAndShare = async () => {
      let shared: Awaited<ReturnType<typeof shareCreationByLink>> | null = null;
      await shareCreationByLink({ api, generationId: item.id, titleSource: item.postTitleSource })
        .then((made) => { shared = made; })
        .catch((error: unknown) => {
          haptic.error();
          showErrorDialog('Could not make a link', error);
        });
      endWait();
      const made = shared as Awaited<ReturnType<typeof shareCreationByLink>> | null;
      if (!made) return;
      haptic.success();
      // A read that fails leaves the card as it was, and the next read brings the post.
      const refreshed = Promise.resolve(refreshMedia())
        .then(() => invalidateProfileStats(queryClient, viewerId))
        .catch(() => null);
      const url = buildShareUrl(env.siteUrl, made.showcasePath, getViewerShareSourceSurface(item.source));
      const sheet = Share.share(shareLinkContent(creationShareLinkSheetInput(url), Platform.OS)).catch(() => null);
      // The guard holds until the card reads posted as well as until the sheet is answered: let go
      // before the read, and a second press asked for a second Share link of a creation that by
      // then had its post.
      await Promise.all([refreshed, sheet]);
    };
    // Whatever throws on the way (a link that cannot be built, a share sheet that will not open),
    // the wait ends and the guard lets go: left held, Share link did nothing until the screen was
    // mounted again. (Not try…finally, which React Compiler skips the whole hook for.)
    await makeAndShare().catch(() => null);
    endWait();
    sharingLinkRef.current = false;
  };

  // "Make final" on a preview (`lib/seedance-preview/`, owner 2026-12-16): the screen waits while
  // the offer's prices load, then the person picks one of its resolutions in the app's action
  // sheet. Each choice keeps its key until the server has answered for certain, so pressing it
  // again after a lost answer replays the same start and cannot charge for a second finish.
  // (No try…finally: React Compiler skips the whole hook for it.)
  const finishingRef = useRef(false);
  const finishKeysRef = useRef(new Map<string, string>());
  const startFinish = async (option: SeedancePreviewFinishOption) => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    const keyName = `${item.id}:${option.resolution}`;
    const key = finishKeysRef.current.get(keyName)
      ?? `finish:${Date.now().toString(36)}:${Math.random().toString(36).slice(2)}`;
    finishKeysRef.current.set(keyName, key);
    onPending?.('make-final');
    const failure = await api.startSeedancePreviewFinish(
      item.id,
      { resolution: option.resolution, expectedCostCredits: option.costCredits },
      key,
    ).then((started) => {
      // The hold moved the balance, and the tab bar's ring counts the new run, as after any start.
      if (typeof started?.remainingCredits === 'number') updateCredits(started.remainingCredits);
      invalidateActiveGenerations(queryClient, identityUserId);
      return null;
    }, (error: unknown) => ({ error }));
    onPending?.(null);
    finishingRef.current = false;
    if (!failure) {
      finishKeysRef.current.delete(keyName);
      haptic.success();
      showMessageDialog({ title: SEEDANCE_PREVIEW_WORDS.finishHeading, message: SEEDANCE_PREVIEW_WORDS.started });
      await Promise.resolve(refreshMedia())
        .then(() => invalidateProfileStats(queryClient, viewerId))
        .catch(() => null);
      return;
    }
    haptic.error();
    if (isAmbiguousGenerationStartFailure(failure.error)) {
      showMessageDialog({ title: SEEDANCE_PREVIEW_WORDS.finishHeading, message: SEEDANCE_PREVIEW_WORDS.unconfirmed });
      return;
    }
    // A refusal is final for this key: the next press asks again with a new one.
    finishKeysRef.current.delete(keyName);
    showErrorDialog(SEEDANCE_PREVIEW_WORDS.startFailed, failure.error);
  };
  const offerFinish = async () => {
    if (finishingRef.current) return;
    onPending?.('make-final');
    const offer = await api.getSeedancePreviewFinish(item.id).catch((error: unknown) => {
      haptic.error();
      showErrorDialog(SEEDANCE_PREVIEW_WORDS.loadFailed, error);
      return null;
    });
    onPending?.(null);
    if (!offer) return;
    if (offer.state !== 'open' || offer.options.length === 0) {
      showMessageDialog({
        title: SEEDANCE_PREVIEW_WORDS.finishHeading,
        message: offer.state === 'not-ready' ? SEEDANCE_PREVIEW_WORDS.notReady : SEEDANCE_PREVIEW_WORDS.closed,
      });
      return;
    }
    const closesAt = offer.closesAt ? Date.parse(offer.closesAt) : Number.NaN;
    const closesIn = Number.isFinite(closesAt) ? seedancePreviewClosesInLabel(closesAt) : null;
    const body = previewFinishBody(item.details?.model);
    showActionSheet({
      title: SEEDANCE_PREVIEW_WORDS.finishHeading,
      message: closesIn ? `${body} ${closesIn}.` : body,
      actions: offer.options.map((option) => ({
        label: seedanceFinishOptionLabel(option),
        onPress: () => void startFinish(option),
      })),
    });
  };

  const updateVisibility = async (post: PostLifecyclePost, visibility: 'public' | 'unlisted' | 'private') => {
    const outcome = await changePostVisibility({ api, post, visibility });
    if (outcome === 'done') {
      // Written into the caches first: until the reads below land, the card and the post page
      // would say the old visibility and hold the old link, and Share goes by the link.
      patchPostVisibilityInCaches(queryClient, viewerId, post.id, visibility);
      // Public again, it is found by the next read the reader asks for.
      await refreshMedia(visibility === 'public' ? undefined : { removedPostId: post.id });
    }
  };

  const handleAction = (action: string) => {
    onClose?.();

    const requireSignedIn = () => {
      if (user) return true;
      router.push((authReturnTo ? { pathname: '/auth', params: { returnTo: authReturnTo } } : '/auth') as never);
      return false;
    };

    if (action === 'save' || action === 'unsave') {
      // Saving is an account's (the server refuses a guest's save), so a guest
      // is asked to sign up here (the sign-up sheet, owner 2026-11-08) rather
      // than sent to a refusal that read "Could not update media" (02-9).
      if (!user) {
        openSignUpSheet(router, authReturnTo);
        return;
      }
      if (onSave) {
        onSave(item);
        return;
      }
      // A bookmark is reversible in place: nothing to confirm, like the web.
      const shouldSave = action === 'save';
      // Decided at the tap (`lib/saver-notice.ts`).
      const saverFields = creatorSeesSaverFields(user?.id, shouldSave);
      void (async () => {
        try {
          const saved = item.showcasePostId
            ? await api.saveShowcasePost(item.showcasePostId, {
              shouldSave,
              sourceSurface: item.source === 'profile-saved' ? 'mobile-profile-saved' : 'mobile-viewer-actions',
              ...saverFields,
            })
            : null;
          await refreshMedia(item.showcasePostId && saved
            ? { saveState: { postId: item.showcasePostId, isSaved: saved.isSaved, saveCount: saved.saveCount } }
            : undefined);
        } catch {
          haptic.error();
          showMessageDialog({ title: 'Could not update media', message: 'Please try again.' });
        }
      })();
      return;
    }
    if (action === 'archive') {
      if (item.sourceType === 'owner-post') {
        void runArchivePost({ api, post: lifecyclePost }).then(async (outcome) => {
          if (outcome !== 'done') return;
          adjustProfileStats(queryClient, viewerId, { posts: -1, archivedPosts: 1 });
          await refreshMedia({ removedPostId: item.id });
        });
        return;
      }
      void changeGenerationArchive({ api, queryClient, userId: viewerId, item, archive: true });
      return;
    }
    if (action === 'restore') {
      if (item.sourceType === 'owner-post') {
        void runRestorePost({ api, post: lifecyclePost }).then(async (outcome) => {
          if (outcome !== 'done') return;
          adjustProfileStats(queryClient, viewerId, { posts: 1, archivedPosts: -1 });
          await refreshMedia();
        });
        return;
      }
      void changeGenerationArchive({ api, queryClient, userId: viewerId, item, archive: false });
      return;
    }
    if (action === 'delete-post') {
      void deletePost();
      return;
    }
    if (action === 'delete-creation' && item.sourceType === 'generation') {
      void deleteCreation();
      return;
    }
    if (action === 'make-final' && item.sourceType === 'generation') {
      void offerFinish();
      return;
    }
    if (action === 'open-run' && item.templateRun?.runId) {
      router.push(`/template-runs/${encodeURIComponent(item.templateRun.runId)}` as never);
      return;
    }
    if (action === 'publish') {
      router.push({ pathname: '/post/new', params: { generationId: item.id } } as never);
      return;
    }
    if (action === 'share-link' && item.sourceType === 'generation') {
      // A post is an account's: a guest is asked to sign up, as for Save.
      if (!user) {
        openSignUpSheet(router, authReturnTo);
        return;
      }
      void shareCreationLink();
      return;
    }
    if (action === 'edit-post') {
      router.push({ pathname: '/post/new', params: { postId: item.id } } as never);
      return;
    }
    if (action === 'view-linked' && item.linkedPostId) {
      router.push(immersiveViewerHref({ source: 'profile-posts', initialId: item.linkedPostId }) as never);
      return;
    }
    if (action === 'edit-linked-resources' && item.linkedPostId) {
      router.push({ pathname: '/post/new', params: { postId: item.linkedPostId, focus: 'resources' } } as never);
      return;
    }
    if (action === 'change-linked-visibility' && item.linkedPostId) {
      // Read the linked post first when its details never loaded: whether the
      // change needs a confirmation depends on its bundle.
      void resolveLinkedLifecyclePost({ api, item }).then((post) => {
        if (post) pickPostVisibility(post.visibility, (next) => void updateVisibility(post, next));
      });
      return;
    }
    if (action === 'change-visibility') {
      pickPostVisibility(lifecyclePost.visibility, (next) => void updateVisibility(lifecyclePost, next));
      return;
    }
    // A post made elsewhere has one Remix, its recipe's link out, and the screen knows which it is.
    if (action === 'recreate' || action === 'platform-remix') {
      onRecreate();
      return;
    }
    if (action === 'unlock-remix') {
      onUnlockRemix?.();
      return;
    }
    if (action === 'comment') {
      onComments?.();
      return;
    }
    if (action === 'share') {
      onShare();
      return;
    }
    if (action === 'download') {
      const mediaUrl = item.mediaItems[0]?.url ?? item.mediaUrl;
      if (mediaUrl) {
        void Linking.openURL(mediaUrl);
      } else {
        showMessageDialog({
          title: 'No media file',
          message: 'This item does not have an openable media file.',
        });
      }
      return;
    }
    if (action === 'not-interested') {
      onNotInterested?.();
      return;
    }
    if (action === 'hide-creator') {
      onHideCreator?.();
      return;
    }
    if (action === 'report-content' && item.showcasePostId) {
      if (!requireSignedIn()) return;
      const postId = item.showcasePostId;
      // The recipe's own id (`post_resource_bundles.id`), so a report about
      // it reaches moderation with the recipe it concerns, as the web's does.
      const bundleId = item.details?.unlock?.resourceId;
      // The delivery the reel's impression went to, so the ranker hears the
      // report against the same delivery. A post read on its own has none.
      const deliveryId = item.recommendation?.deliveryId;
      // The web post page's reasons, so a stolen-work or misleading-recipe
      // report reaches moderation filed as one. The two about a recipe are
      // offered only on a post that has one.
      showActionSheet({
        title: 'Why are you reporting this?',
        message: 'Choose the closest reason so the moderation team can review it correctly.',
        actions: POST_REPORT_REASONS.filter((reason) => bundleId || !reason.aboutRecipe).map((reason) => ({
          label: reason.label,
          onPress: () => {
            void (async () => {
              try {
                await api.reportPost(postId, {
                  reason: reason.value,
                  details: 'Reported from the mobile Showcase viewer.',
                  ...(reason.aboutRecipe && bundleId ? { bundleId } : {}),
                  ...(deliveryId ? { deliveryId } : {}),
                });
                haptic.success();
                onReported?.(item);
                takeOffHomeShelf(queryClient, { postId });
                showMessageDialog({
                  title: 'Report received',
                  message: 'Thank you. Our moderation team will review this content.',
                });
              } catch (error) {
                haptic.error();
                showErrorDialog('Could not report content', error);
              }
            })();
          },
        })),
      });
      return;
    }
    if (action === 'report-user' && item.creatorId) {
      if (!requireSignedIn()) return;
      void showConfirmDialog({
        title: 'Report user?',
        message: `Magic Booklet will review ${item.creatorLabel} for unsafe or abusive behavior.`,
        confirmLabel: 'Report user',
        destructive: true,
      }).then(async (confirmed) => {
        if (!confirmed) return;
        try {
          await api.reportUser(item.creatorId!, {
            // The reason the web files a creator under from its feed, Explore
            // and reel (`src/lib/moderation-client.ts`), so moderators see one.
            reason: 'harassment',
            sourceSurface: 'showcase-reel',
            details: item.showcasePostId ? `Reported from post ${item.showcasePostId}.` : undefined,
          });
          haptic.success();
          showMessageDialog({
            title: 'Report received',
            message: 'Thank you. Our moderation team will review this user.',
          });
        } catch (error) {
          haptic.error();
          showErrorDialog('Could not report user', error);
        }
      });
      return;
    }
    if (action === 'block-user' && item.creatorId) {
      if (!requireSignedIn()) return;
      const creatorId = item.creatorId;
      void showConfirmDialog({
        title: `Block ${item.creatorLabel}?`,
        message: 'Their posts will be hidden, and neither of you will be able to follow the other.',
        confirmLabel: 'Block user',
        destructive: true,
      }).then(async (confirmed) => {
        if (!confirmed) return;
        try {
          await api.blockUser(creatorId);
        } catch (error) {
          haptic.error();
          showErrorDialog('Could not block user', error);
          return;
        }
        // Each cached page of the creator becomes what the server now answers
        // for them, "You blocked @x", written rather than read again:
        // invalidating every creator's grid refetched each of their loaded
        // pages (audit 02-8). A block ends both follows, so the reel's Follow
        // must not remember one.
        setCachedCreatorProfileBlocked(queryClient, creatorId);
        queryClient.setQueryData(creatorFollowStateQueryKey(creatorId), { following: false });
        if (!onBlocked) {
          // A screen that takes no posts out itself (the text post page) still
          // refreshes every cache that may show the creator, and the feed
          // lanes lose the creator's posts where they stand.
          await refreshMedia({ blockedCreatorId: creatorId });
          return;
        }
        // The reel takes the creator's posts out of itself and the feed lanes
        // and moves on, as Explore's tile and the web reel do. Refreshing every
        // feed instead re-ranked the lanes behind the reel as new sessions
        // (audit 02-4), so only what a block changes is read again: the
        // reader's Saved list and its count, which leave out a blocked
        // creator's posts.
        onBlocked(creatorId);
        // Home's shelf lets the creator's cards go too; nothing is read again for it.
        takeOffHomeShelf(queryClient, { creatorId });
        haptic.success();
        void AccessibilityInfo.announceForAccessibility(`${item.creatorLabel} blocked.`);
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: ['profile-saved-media', viewerId] }),
          invalidateProfileStats(queryClient, viewerId),
        ]);
      });
      return;
    }
    if (action === 'report-ai-output' && item.generationId) {
      // A guest may report what its own runs made, the one report the server
      // takes from a guest (02-2); anything else still asks for an account.
      if (!(isGuest && isViewerOwnGeneration(item, viewerId)) && !requireSignedIn()) return;
      void reportGenerationOutput({
        api,
        generationId: item.generationId,
        details: 'Reported from the mobile generated-media viewer.',
      });
      return;
    }
    // A project's shots lead its details page.
    if (action === 'view-details' || action === 'view-shots') {
      onDetails();
    }
  };

  return { actions, handleAction, lifecyclePost, updateVisibility };
}
