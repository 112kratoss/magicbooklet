import { FlashList, type FlashListRef, type ViewToken } from '@shopify/flash-list';
import { useIsFocused } from '@/lib/navigation-hooks';
import { useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { Stack, router } from 'expo-router';
import { ChevronRight, Clapperboard, ExternalLink, Globe, Heart, ImageIcon, Layers3, Lock, MapPin, MoreVertical, Pencil, Play, Repeat2 } from 'lucide-react-native';
import { createElement, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, Linking, Platform, Pressable, Share, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { PostViewCountChip, TILE_VIEW_COUNT_INSET, tileViewCountClearance, withSpokenViewCount } from '@/components/post-view-count';
import { ProjectChip, withSpokenProject } from '@/components/project-chip';
import { ShowcaseMediaPreview } from '@/components/showcase-media-preview';
import { TEXT_POST_PLATE_FEATURE_LINE_HEIGHT, TextPostPlate } from '@/components/text-post-plate';
import { buildTextPostPlate, textPostPlateBodyLines, textPostPlateUnderCaption } from '@/lib/text-post-plate-view-model';
import { FeedLoadMoreErrorFooter } from '@/components/feed-pagination-footer';
import { NativeMenu } from '@/components/native-menu';
import { AppText, IconButton, iconButtonMenuTrigger, PrimaryButton, SecondaryButton, SegmentedControl, StatusBlock, ToggleButton } from '@/components/ui';
import { showActionSheet } from '@/lib/action-sheet';
import { displaySourceToolLabel } from '@/lib/app-source-tool';
import { mergeRefreshedFirstPage, type ProfilePageAdapter } from '@/lib/profile-media-refresh';
import { FEED_NEXT_PAGE_RUNWAY_SCREENS, nextFeedPageRequestDelay } from '@/lib/feed-pagination';
import { actionSheetFromMenu, menuAction, type NativeMenuModel } from '@/lib/native-menu';
import { showConfirmDialog, showErrorDialog, showMessageDialog } from '@/lib/dialog';
import { haptic } from '@/lib/haptics';
import { takeOffHomeShelf } from '@/lib/home-shelf-cache';
import { useAuth } from '@/lib/auth';
import { openSignUpSheet } from '@/lib/join-navigation';
import { UNBLOCK_CONFIRM_MESSAGE, blockedUsersQueryKey, withoutBlockedUser } from '@/lib/blocked-users-view-model';
import {
  creatorInitial,
  creatorProfileLoadErrorCopy,
  creatorProfileSocialLinks,
  creatorProfileTabItems,
  creatorProfileTabs,
  creatorProjectsToCome,
  flattenCreatorProfilePages,
  setCachedCreatorProfileBlocked,
  type CreatorProfileTab,
} from '@/lib/creator-profile-view-model';
import { creatorProfileOpening } from '@/lib/creator-profile-opening';
import {
  CREATOR_PROFILE_PAGE_SIZE,
  creatorProfileGridQueryKey,
  creatorProfileGridQueryOptions,
} from '@/lib/use-creator-reel-source';
import type { ImmersiveSourceData } from '@/lib/immersive-preview-source-data';
import { invalidateProfileStats } from '@/lib/profile-stats';
import { removeShowcaseFeedItems, removeShowcaseFeedItemsFromInfiniteData } from '@/lib/showcase-feed-events';
import { creatorFollowStateQueryKey } from '@/lib/use-creator-follow';
import { useAskAgainAfterCooldown } from '@/lib/use-next-feed-page-request';
import { useScrollWithinContent } from '@/lib/use-scroll-within-content';
import { env } from '@/lib/env';
import { formatCompactCount } from '@/lib/home-view-model';
import { MediaZoomSourceView, MediaZoomSurface, useMediaZoomSource } from '@/components/media-zoom';
import { CREATOR_GRID_GAP, CREATOR_TILE_PICTURE_ASPECT, creatorCellHeightAtWidth, creatorGridLayout } from '@/lib/profile-grid-layout';
import { READABLE_COLUMN_MAX_WIDTH, readableColumnMaxWidth } from '@/lib/window-class';
import { installKeyedMasonryLayouts, keyedGridData } from '@/lib/keyed-masonry-layouts';
import { useKeyedMasonryPlace } from '@/lib/use-keyed-masonry-place';
import { mediaItemAspectRatio, showcaseMediaZoomPreview } from '@/lib/media-zoom-transition';
import { projectOfMedia } from '@/lib/post-project-policy/post-project-policy';
import { buildImmersiveShowcaseItems, showcaseFeedItemOpenHref } from '@/lib/immersive-preview-view-model';
import { isAppleZoomAvailable } from '@/lib/apple-zoom-available';
import { BackGlyph, ShareGlyph } from '@/lib/platform-glyphs';
import { resolvedBottomInset, resolvedTopInset } from '@/lib/safe-area';
import { getShowcaseMediaPreviewUrl, getShowcasePlaybackUrl, getShowcasePreviewMediaItems, hasShowcasePreviewMedia, hasShowcaseVideoWithoutPreview } from '@/lib/showcase-media';
import { ReturnedVideoCornerMark } from '@/components/returned-video-corner-mark';
import { ReturnedVideoPreview } from '@/components/returned-video-preview';
import { isAnyReturnedVideoPlaying, restReturnedVideos, subscribeToReturnedVideoPlaying } from '@/lib/returned-video-rest';
import { SHOWCASE_MEDIA_DOTS_BOTTOM, SHOWCASE_MEDIA_DOTS_HEIGHT } from '@/lib/showcase-media-dots';
import { shareLinkContent } from '@/lib/share-sheet-content';
import { getShowcasePostDisplayText, isTextOnlyShowcasePost } from '@/lib/showcase-display';
import { createShowcaseFeedViewerQueryKey, createShowcasePostQueryKey } from '@/lib/showcase-feed-query';
import { CreatorProfileSkeleton, SkeletonBone } from '@/components/skeleton';
import { hexWithAlpha } from '@/lib/eased-fade';
import { accentColor, appTheme, mediaColors, themes } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { postViewCountLabels, viewCountLabels, VIEW_COUNT_TOTAL_LABEL } from '@/lib/view-count/view-count';
import type { CreatorProfileResponse, CreatorProfileStats, ShowcaseFeedItem, ShowcaseFeedResponse } from '@/lib/types';
import { buildShareUrl } from '@/lib/viewer-actions';
import { useContentFrame, useScreenSideInsets } from '@/lib/use-content-frame';
import { formatUnlockCreditPrice } from '@/lib/pricing';
import type { AppleZoomOpen } from '@/lib/apple-zoom';


/** How a creator page's pages carry their posts, for the first-page merge. */
const CREATOR_PROFILE_PAGES: ProfilePageAdapter<CreatorProfileResponse, ShowcaseFeedItem> = {
  items: (page) => page.items,
  withItems: (page, items) => ({ ...page, items }),
  hasMore: (page) => Boolean(page.pageInfo.hasMore),
  orderKey: (item) => {
    const parsed = item.createdAt ? Date.parse(item.createdAt) : Number.NaN;
    return Number.isFinite(parsed) ? parsed : 0;
  },
};
const LOAD_MORE_COOLDOWN_MS = 800;
/** A grid tile's picture is 4:5 across the tile, over a caption block at least this tall (`CreatorPostTile`). */
const TILE_PICTURE_ASPECT = CREATOR_TILE_PICTURE_ASPECT;
/** Where a text tile's writing starts when a recipe chip sits in its top corner. */
const TEXT_PLATE_TOP_UNDER_CHIP = 44;
const TILE_CAPTION_MIN_HEIGHT = 92;
/** FlashList's own place keeping, off: the page keeps its reader's place (`gridItems`). One object, so the prop never changes. */
const KEEPS_OWN_PLACE = { disabled: true } as const;

// Rules 3 and 4 of lib/keyed-masonry-layouts.ts keep the grid's place through a
// fold, an unfold, a turn or a change of density, and when posts arrive or
// leave. Metro evaluates a module only when it is first used, so the patch is
// installed with this screen, not left to Explore's first visit.
installKeyedMasonryLayouts();

type CreatorTool = CreatorProfileStats['toolsUsed'][number];
type CreatorListItem =
  | { kind: 'header'; key: 'header' }
  | { kind: 'tabs'; key: 'tabs' }
  | { kind: 'post'; key: string; item: ShowcaseFeedItem }
  | { kind: 'tool'; key: string; tool: CreatorTool }
  | { kind: 'empty'; key: 'empty'; tab: CreatorProfileTab }
  | { kind: 'blocked'; key: 'blocked' }
  | { kind: 'placeholder'; key: string; index: number };

/** What a tab with nothing in it says. */
const EMPTY_TABS: Record<CreatorProfileTab, { icon: typeof Lock; title: string; body: string }> = {
  creations: { icon: ImageIcon, title: 'No posts yet', body: 'Published creator work will appear here.' },
  projects: { icon: Clapperboard, title: 'No projects yet', body: 'Finished work, with every shot it was made of, will appear here.' },
  unlocks: { icon: Lock, title: 'No recipes yet', body: 'Reusable prompts, files, notes, and remix access will appear here.' },
  tools: { icon: Layers3, title: 'No tagged tools yet', body: 'Tools will appear when this creator tags where a post was made.' },
};

/**
 * The page before its first read lands, drawn from a post of the creator's:
 * the header, under the key it keeps once the page is read, so it is filled
 * in rather than drawn again, and tile-shaped stand-ins until the posts come.
 */
function openingListItems(columns: number): CreatorListItem[] {
  // Three rows of stand-ins: six in a phone's two columns.
  return [
    { kind: 'header', key: 'header' },
    ...Array.from({ length: columns * 3 }, (_, index) => ({ kind: 'placeholder' as const, key: `placeholder:${index}`, index })),
  ];
}

export function CreatorProfileScreen({
  initialTab = 'creations',
  username,
}: {
  initialTab?: CreatorProfileTab;
  username: string;
}) {
  const theme = useAppTheme();
  const { api, identityUserId, user } = useAuth();
  const queryClient = useQueryClient();
  const isFocused = useIsFocused();
  const previousFocusRef = useRef(isFocused);
  // A block made from a screen pushed over this one (a post's page) turns the
  // cached grid into the one "You blocked" page; without this the page came
  // back scrolled past the end of it, drawn empty (Android).
  const listRef = useRef<FlashListRef<CreatorListItem>>(null);
  const keepScrollWithinContent = useScrollWithinContent(listRef, isFocused);
  const insets = useSafeAreaInsets();
  const topInset = resolvedTopInset(insets.top);
  // Where UIKit's zoom runs, the page draws its own bar; see `CreatorTopBar`.
  const ownBar = isAppleZoomAvailable();
  // The page stands inside the window's side insets (W8: the iPhone Duo's 84pt
  // column on the right, a camera cutout turned to a side) and lays out in the
  // room between them; its ground runs under them. A phone upright has none.
  // Beside the rail or the sidebar its room is the one beside them, which
  // keeps clear of the insets itself (W7, `components/pushed-screen-shell.tsx`).
  const sides = useScreenSideInsets();
  const { width, windowClass } = useContentFrame();
  const [activeTab, setActiveTab] = useState<CreatorProfileTab>(initialTab);
  const [activeVideoItemId, setActiveVideoItemId] = useState<string | null>(null);
  // One clip moves on the grid at a time: while a clip a closing reel handed
  // back plays on in its tile, a tile with no poster does not start its own
  // (max review of PR 1057, finding 11; lib/returned-video-rest.ts).
  const returnedClipPlaying = useSyncExternalStore(subscribeToReturnedVideoPlaying, isAnyReturnedVideoPlaying);
  const gridClipItemId = isFocused && !returnedClipPlaying ? activeVideoItemId : null;
  const [followError, setFollowError] = useState<string | null>(null);
  const [unblocking, setUnblocking] = useState(false);
  const loadingMoreRef = useRef(false);
  const lastLoadMoreAtRef = useRef(0);
  const lastLoadMorePageCountRef = useRef<number | null>(null);
  // The latest render's request, which a request the gate put off asks with
  // as its cooldown ends (`requestNextPage`).
  const requestNextPageRef = useRef<() => void>(() => undefined);
  const { askAgainIn, cancel: cancelAskAgain } = useAskAgainAfterCooldown(requestNextPageRef);
  const bottomInset = resolvedBottomInset(insets.bottom);
  // Two columns on a phone's page, as always; more across a wider window, each
  // tile about a phone's (`lib/profile-grid-layout.ts`). The reader's place is
  // kept by the page's own offset, as Explore's is (`gridItems` below), not by
  // FlashList's `maintainVisibleContentPosition`, which this list turns off: on
  // Android a change of density sent it to the top or past the end.
  const { columns, listPadding: horizontalPadding, tileWidth, listMaxWidth, frameInset } = creatorGridLayout(width, windowClass);
  // The header's card, the tabs and the rows across the page stand in the
  // grid's frame, their edges on the tiles' outer edges: one frame for both, as
  // the web's page holds them (W7). A phone's page draws them as it always has.
  const framed = (node: ReactElement) => (frameInset === 0 ? node : (
    <View style={{ paddingHorizontal: frameInset }}>{node}</View>
  ));
  // A page that cannot be drawn says so in the readable column of a wider window.
  const readableWidth = readableColumnMaxWidth(width, windowClass);
  const queryKey = useMemo(() => creatorProfileGridQueryKey(username), [username]);
  // The reel opened on this page reads the same query, so the page size and
  // the key come from one place: two sizes would leave a gap at a refetch.
  const profileQuery = useInfiniteQuery({
    ...creatorProfileGridQueryOptions(api, username),
    enabled: Boolean(username),
  });
  const data = profileQuery.data?.pages[0];
  const hasPage = Boolean(data);
  // Who they are, as a post of theirs the app already holds names them: the
  // header is drawn from it while the first read, which a touch on their avatar
  // or handle started (`creatorProfilePress`), is on its way. Looked for only
  // while the page holds nothing of its own: a page read before draws itself,
  // and the look goes through every post the app holds (review of #679).
  const opening = useMemo(
    () => (hasPage ? null : creatorProfileOpening(queryClient, username)),
    [hasPage, queryClient, username],
  );
  const headerProfile = data?.profile ?? (profileQuery.isLoading ? opening : null);
  const items = useMemo(() => flattenCreatorProfilePages(profileQuery.data?.pages), [profileQuery.data?.pages]);
  const profilePageCount = profileQuery.data?.pages.length ?? 0;
  const currentTabItems = useMemo(() => creatorProfileTabItems(items, activeTab), [activeTab, items]);
  const projectsToCome = activeTab === 'projects'
    ? creatorProjectsToCome(data?.stats, currentTabItems.length, Boolean(profileQuery.hasNextPage))
    : 0;
  // Stand-ins for them while the pages they are on are read.
  const projectStandIns = profileQuery.isFetchNextPageError ? 0 : Math.min(projectsToCome, columns * 2);
  const socialLinks = useMemo(() => data ? creatorProfileSocialLinks(data.profile) : [], [data]);
  const blockedByViewer = Boolean(data?.viewer.blockedByViewer);
  const listItems = useMemo<CreatorListItem[]>(() => {
    // Not read yet: the tabs, their counts and the posts wait for the read.
    if (!hasPage) return openingListItems(columns);
    // Someone the viewer blocked: who they are and the way to undo it, and
    // none of their work (the server sends none).
    if (blockedByViewer) return [{ kind: 'header', key: 'header' }, { kind: 'blocked', key: 'blocked' }];

    const content: CreatorListItem[] = activeTab === 'tools'
      ? (data?.stats?.toolsUsed ?? []).map((tool) => ({ kind: 'tool', key: `tool:${tool.slug}`, tool }))
      : [
        ...currentTabItems.map((item) => ({ kind: 'post' as const, key: `post:${item.id}`, item })),
        ...Array.from({ length: projectStandIns }, (_, index) => ({ kind: 'placeholder' as const, key: `placeholder:${index}`, index })),
      ];

    return [
      { kind: 'header', key: 'header' },
      { kind: 'tabs', key: 'tabs' },
      // Not while the page some are on could not be read: the list ends with another try at it.
      ...(content.length > 0 || projectsToCome > 0 ? content : [{ kind: 'empty', key: 'empty', tab: activeTab } as const]),
    ];
  }, [activeTab, blockedByViewer, columns, currentTabItems, data?.stats?.toolsUsed, hasPage, projectStandIns, projectsToCome]);
  // Named as this tab's posts: when posts arrive or leave above the screen,
  // the list follows the reader's post, and a fold, an unfold, a turn or a
  // change of density brings the reader back to it, each cell drawn before
  // the change estimated at the new width by the page's own tile
  // (lib/keyed-masonry-layouts.ts, rules 3 and 4). Another tab is another feed.
  const gridItems = useMemo(
    () => keyedGridData(listItems, `creator:${username}:${activeTab}`, creatorCellHeightAtWidth),
    [activeTab, listItems, username],
  );
  const gridPlace = useKeyedMasonryPlace(listRef, gridItems, width);
  const handleContentSizeChange = useCallback((contentWidth: number, contentHeight: number) => {
    keepScrollWithinContent(contentWidth, contentHeight);
    gridPlace.onContentSizeChange();
  }, [gridPlace, keepScrollWithinContent]);

  // Coming back to the screen, or following, refreshes the first page and
  // merges it over the cached pages (the profile dashboard's pattern, audit
  // C7). Invalidating the whole list refetched every loaded page in sequence,
  // and trimming to page 1 would collapse the grid under a reader who opened
  // a post from deep in it.
  const refreshFirstPage = useCallback(async () => {
    try {
      const fresh = await api.getCreatorProfile(username, { limit: CREATOR_PROFILE_PAGE_SIZE, offset: 0 });
      queryClient.setQueryData<InfiniteData<CreatorProfileResponse, number>>(queryKey, (current) => (
        mergeRefreshedFirstPage(current, fresh, 0, CREATOR_PROFILE_PAGES)
      ));
    } catch {
      // The cached pages stand; pull-to-refresh retries.
    }
  }, [api, queryClient, queryKey, username]);

  useEffect(() => {
    if (isFocused && !previousFocusRef.current) {
      void refreshFirstPage();
    }
    previousFocusRef.current = isFocused;
  }, [isFocused, refreshFirstPage]);

  useEffect(() => {
    setActiveVideoItemId(null);
    loadingMoreRef.current = false;
    lastLoadMoreAtRef.current = 0;
    lastLoadMorePageCountRef.current = null;
    cancelAskAgain();
  }, [activeTab, cancelAskAgain, username]);

  const followMutation = useMutation({
    mutationFn: (following: boolean) => api.setCreatorFollowing(data?.profile.id ?? '', following),
    onMutate: async (following) => {
      setFollowError(null);
      await queryClient.cancelQueries({ queryKey });
      const previous = queryClient.getQueryData<InfiniteData<CreatorProfileResponse>>(queryKey);
      queryClient.setQueryData<InfiniteData<CreatorProfileResponse>>(queryKey, (current) => current ? {
        ...current,
        pages: current.pages.map((page) => ({
          ...page,
          viewer: { ...page.viewer, isFollowing: following },
        })),
      } : current);
      return { previous };
    },
    onSuccess: (result, following) => {
      // The reel keeps its own answer for this creator (`useCreatorFollow`),
      // and agrees with this button without asking again.
      if (data) queryClient.setQueryData(creatorFollowStateQueryKey(data.profile.id), { following: result?.following ?? following });
    },
    onError: (_error, _following, context) => {
      if (context?.previous) queryClient.setQueryData(queryKey, context.previous);
      setFollowError('Could not update follow. Your previous state was restored.');
    },
    onSettled: () => {
      void refreshFirstPage();
    },
  });

  const handleFollowPress = () => {
    if (!data) return;
    if (!user) {
      openSignUpSheet(router, `/creators/${encodeURIComponent(data.profile.username)}`);
      return;
    }
    if (!data.viewer.isOwner) followMutation.mutate(!data.viewer.isFollowing);
  };

  const handleShareProfile = async () => {
    if (!data) return;
    const url = buildShareUrl(
      env.siteUrl,
      `/creators/${encodeURIComponent(data.profile.username)}`,
      'creator-profile'
    );
    const result = await Share.share(shareLinkContent(
      { title: data.profile.displayName, text: `${data.profile.displayName} on Magic Booklet`, url },
      Platform.OS
    ));
    if (result.action !== Share.sharedAction) return;
    await api
      .shareCreatorProfile(data.profile.username, { sourceSurface: 'creator-profile' })
      .catch(() => null);
  };

  const requireSafetySignIn = () => {
    if (!data) return false;
    if (user) return true;
    router.push({
      pathname: '/auth',
      params: { returnTo: `/creators/${encodeURIComponent(data.profile.username)}` },
    } as never);
    return false;
  };

  const handleReportUser = () => {
    if (!data || data.viewer.isOwner || !requireSafetySignIn()) return;
    void showConfirmDialog({
      title: 'Report user?',
      message: `Magic Booklet will review @${data.profile.username} for unsafe or abusive behavior.`,
      confirmLabel: 'Report user',
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      try {
        await api.reportUser(data.profile.id, {
          reason: 'unsafe_content',
          sourceSurface: 'creator-profile',
          details: `Reported from @${data.profile.username}'s mobile creator profile.`,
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
  };

  const handleBlockUser = () => {
    if (!data || data.viewer.isOwner || !requireSafetySignIn()) return;
    const creator = data.profile;
    void showConfirmDialog({
      title: `Block @${creator.username}?`,
      message: 'Their posts will be hidden, and neither of you will be able to follow the other.',
      confirmLabel: 'Block user',
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      try {
        await api.blockUser(creator.id);
      } catch (error) {
        haptic.error();
        showErrorDialog('Could not block user', error);
        return;
      }
      leaveBlockedCreator(creator);
      // After the page has moved on, as its other caches are: Home's shelf
      // lets the creator's cards go too.
      takeOffHomeShelf(queryClient, { creatorId: creator.id });
    });
  };

  /**
   * The block went through, so the page leaves at once, as the web's does.
   * It used to wait for every feed lane to refetch first, with nothing on
   * screen to say the tap had landed, and the reader then met lanes re-ranked
   * as new sessions (audit 02-4). Now the caches let the creator go
   * synchronously, as the reel's block does, and only what the server counts
   * differently after a block (the Saved list and its total) is read again,
   * behind the move.
   */
  const leaveBlockedCreator = (creator: CreatorProfileResponse['profile']) => {
    const target = { creatorId: creator.id };
    queryClient.setQueriesData<InfiniteData<ShowcaseFeedResponse>>(
      { queryKey: createShowcaseFeedViewerQueryKey(identityUserId) },
      (current) => removeShowcaseFeedItemsFromInfiniteData(current, target),
    );
    queryClient.setQueriesData<ImmersiveSourceData>(
      { queryKey: ['immersive-preview-source'] },
      // `undefined` leaves a reel source without their posts as it was, its age included.
      (source) => (source?.showcaseItems?.some((item) => item.creator.id === creator.id)
        ? { ...source, showcaseItems: removeShowcaseFeedItems(source.showcaseItems, target) }
        : undefined),
    );
    setCachedCreatorProfileBlocked(queryClient, creator.id);
    // A block ends both follows; the reel's Follow must not remember one.
    queryClient.setQueryData(creatorFollowStateQueryKey(creator.id), { following: false });
    router.replace('/(tabs)/showcase' as never);
    haptic.success();
    AccessibilityInfo.announceForAccessibility(`@${creator.username} blocked.`);
    void queryClient.invalidateQueries({ queryKey: ['profile-saved-media', user?.id] });
    void invalidateProfileStats(queryClient, user?.id);
  };

  /**
   * Unblock from the page itself, as the web's panel does, with the question
   * Settings → Blocked users asks. The page is then read again, so their posts
   * and Follow come back under the reader. The feed lanes are only marked
   * stale: refetching each of them now would re-rank them behind the reader.
   */
  const handleUnblockUser = () => {
    if (!data?.viewer.blockedByViewer || unblocking) return;
    const creator = data.profile;
    void showConfirmDialog({
      title: `Unblock @${creator.username}?`,
      message: UNBLOCK_CONFIRM_MESSAGE,
      confirmLabel: 'Unblock',
    }).then(async (confirmed) => {
      if (!confirmed) return;
      setUnblocking(true);
      try {
        await api.unblockUser(creator.id);
      } catch (error) {
        setUnblocking(false);
        haptic.error();
        showErrorDialog('Could not unblock', error);
        return;
      }
      haptic.success();
      AccessibilityInfo.announceForAccessibility(`@${creator.username} unblocked.`);
      queryClient.setQueryData<Awaited<ReturnType<typeof api.listBlockedUsers>>>(
        blockedUsersQueryKey(user?.id),
        (current) => withoutBlockedUser(current, creator.id),
      );
      void queryClient.invalidateQueries({ queryKey: ['showcase-feed'], refetchType: 'none' });
      void queryClient.invalidateQueries({ queryKey: ['profile-saved-media', user?.id] });
      void invalidateProfileStats(queryClient, user?.id);
      const reloaded = await profileQuery.refetch();
      // A page that could not be read again must not go on saying "You
      // blocked": it starts over, and says what failed with a way to retry.
      if (reloaded.isError) await queryClient.resetQueries({ queryKey, exact: true });
      setUnblocking(false);
    });
  };

  /**
   * Report and Block used to sit in the header as two permanently mounted,
   * danger-tinted, full-width buttons -- the loudest pair of controls on a
   * stranger's profile, louder than the work the profile exists to show, and
   * louder than Share, which is the one people actually reach for. Layout:
   * "make essential information easy to find by giving it sufficient space ...
   * don't obscure it by crowding it with nonessential details. You can make
   * secondary information available in other parts of the window."
   *
   * They keep a control of their own (they must stay reachable), one tap deeper,
   * through the sheet N2 built for exactly this: `showActionSheet` sorts
   * destructive entries to the top and puts Cancel at the bottom, so neither
   * ordering is this screen's to get wrong.
   */
  const safetyMenu: NativeMenuModel = {
    quickActions: [],
    sections: [{
      id: 'safety',
      items: [
        menuAction({ id: 'report-user', label: 'Report user', systemImage: 'exclamationmark.shield', destructive: true, onSelect: handleReportUser }),
        // Someone already blocked is unblocked from the page's own panel.
        ...(blockedByViewer ? [] : [menuAction({ id: 'block-user', label: 'Block user', systemImage: 'nosign', destructive: true, onSelect: handleBlockUser })]),
      ],
    }],
  };
  // Where native menus are missing, the ⋮ opens the same rows as an action
  // sheet, titled with the handle they act on.
  const handleSafetyOptions = () => {
    if (!data || data.viewer.isOwner) return;
    showActionSheet(actionSheetFromMenu(`@${data.profile.username}`, safetyMenu));
  };

  const openProfileItem = (item: ShowcaseFeedItem, zoom: AppleZoomOpen | null = null) => {
    queryClient.setQueryData(createShowcasePostQueryKey(item.id, user?.id), { success: true, item });
    router.push(showcaseFeedItemOpenHref({
      item,
      source: 'creator-profile',
      // The name this grid's pages are kept under, so the reel opens on them
      // and on no other creator's (`['creator-profile', 'infinite', username]`).
      creatorUsername: username,
      zoom,
    }) as never);
  };

  // Asked two screens from the end (`FEED_NEXT_PAGE_RUNWAY_SCREENS`), so a page
  // can land inside the gate's cooldown with the grid still that near its end:
  // FlashList asks as it lands, is refused, and asks no more until its data
  // changes. A request refused only for the cooldown is asked again as it ends.
  const projectsAskedAtRef = useRef(0);
  const requestNextPage = useCallback(() => {
    cancelAskAgain();
    // Nothing more can come to Tools, nor to Projects once all of them are here.
    if (activeTab === 'tools' || (activeTab === 'projects' && projectsToCome === 0)) return;
    projectsAskedAtRef.current = currentTabItems.length;
    const now = Date.now();
    const wait = nextFeedPageRequestDelay({
      cooldownMs: LOAD_MORE_COOLDOWN_MS,
      hasNextPage: profileQuery.hasNextPage,
      isBusy: profileQuery.isFetching,
      isRequestInFlight: loadingMoreRef.current,
      lastRequestedAt: lastLoadMoreAtRef.current,
      lastRequestedPageCount: lastLoadMorePageCountRef.current,
      now,
      pageCount: profilePageCount,
    });
    if (wait === null) return;
    if (wait > 0) {
      askAgainIn(wait);
      return;
    }

    loadingMoreRef.current = true;
    lastLoadMoreAtRef.current = now;
    lastLoadMorePageCountRef.current = profilePageCount;
    void profileQuery.fetchNextPage().finally(() => {
      loadingMoreRef.current = false;
    });
  }, [activeTab, askAgainIn, cancelAskAgain, currentTabItems.length, profilePageCount, profileQuery, projectsToCome]);
  useEffect(() => {
    requestNextPageRef.current = requestNextPage;
  }, [requestNextPage]);
  // A page of posts with no project among them changes nothing on this list, which then asks for
  // no more by itself: the tab reads on until one has come.
  const isReadingPages = profileQuery.isFetching || profileQuery.isFetchNextPageError;
  useEffect(() => {
    if (projectsToCome === 0 || isReadingPages) return;
    if (currentTabItems.length === 0 || currentTabItems.length === projectsAskedAtRef.current) requestNextPageRef.current();
  }, [currentTabItems.length, isReadingPages, profilePageCount, projectsToCome]);

  const retryNextPage = useCallback(() => {
    lastLoadMorePageCountRef.current = null;
    lastLoadMoreAtRef.current = 0;
    requestNextPage();
  }, [requestNextPage]);

  // Decoupled from query fetch state: on iOS a programmatic `refreshing` drags
  // the list down and can strand it there, so only a refresh the user asked
  // for may engage the control (see the note in app/(tabs)/showcase.tsx).
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const handleRefresh = () => {
    haptic.light();
    setPullRefreshing(true);
    lastLoadMorePageCountRef.current = null;
    lastLoadMoreAtRef.current = 0;
    cancelAskAgain();
    queryClient.setQueryData<InfiniteData<CreatorProfileResponse>>(queryKey, (current) => {
      if (!current?.pages.length) return current;
      return { pages: current.pages.slice(0, 1), pageParams: current.pageParams.slice(0, 1) };
    });
    void profileQuery.refetch().finally(() => setPullRefreshing(false));
  };

  const onViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: Array<ViewToken<CreatorListItem>> }) => {
    const nextActiveVideo = viewableItems.find((token) =>
      token.isViewable && token.item?.kind === 'post' && hasShowcaseVideoWithoutPreview(token.item.item)
    );
    setActiveVideoItemId(nextActiveVideo?.item?.kind === 'post' ? nextActiveVideo.item.item.id : null);
  }, []);
  const viewabilityConfig = useMemo(() => ({ itemVisiblePercentThreshold: 55, minimumViewTime: 160 }), []);

  // No post of theirs is held (a typed link, a search result): nothing to draw yet.
  if (profileQuery.isLoading && !headerProfile) {
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.background, paddingLeft: sides.left, paddingRight: sides.right }}>
        <Stack.Screen options={{ title: 'Creator' }} />
        {ownBar ? <CreatorTopBar topInset={topInset} /> : null}
        <CreatorProfileSkeleton columns={columns} />
      </View>
    );
  }

  if (!headerProfile) {
    // The body used to print `error.message` -- whatever the API happened to
    // say, in the API's words, to someone who cannot act on it. Feedback:
    // "show people when a command can't be carried out and help them
    // understand why", which means copy that names the situation and a control
    // that moves them on: a missing creator is not retryable, so it offers
    // Explore instead of a Retry that would fail the same way.
    const failure = creatorProfileLoadErrorCopy(profileQuery.error);
    const notFound = !failure.canRetry;
    return (
      <View style={{ flex: 1, backgroundColor: theme.colors.background, paddingLeft: sides.left, paddingRight: sides.right }}>
        <Stack.Screen options={{ title: 'Creator' }} />
        {ownBar ? <CreatorTopBar topInset={topInset} /> : null}
        <View style={{ flex: 1, paddingTop: 16, paddingHorizontal: 16, gap: appTheme.spacing.gap, ...(readableWidth === null ? null : { width: '100%', maxWidth: readableWidth + 32, alignSelf: 'center' }) }}>
        <StatusBlock
          tone={notFound ? 'neutral' : 'danger'}
          title={failure.title}
          body={failure.body}
        />
        <SecondaryButton
          label={notFound ? 'Go to Explore' : 'Try again'}
          onPress={notFound
            ? () => router.replace('/(tabs)/showcase' as never)
            : () => void profileQuery.refetch()}
        />
        </View>
      </View>
    );
  }

  const tilePictureHeight = Math.round(tileWidth * TILE_PICTURE_ASPECT);
  const renderItem = ({ item }: { item: CreatorListItem }) => {
    if (item.kind === 'header') {
      return (
        <View style={{ paddingBottom: 14 }}>
          {framed(<CreatorHeader
            data={data ?? null}
            followError={followError}
            isFollowLoading={followMutation.isPending}
            onEditProfile={() => router.push('/edit-profile' as never)}
            onFollowPress={handleFollowPress}
            onSafetyOptions={handleSafetyOptions}
            profile={headerProfile}
            safetyMenu={safetyMenu}
            onShareProfile={handleShareProfile}
            socialLinks={socialLinks}
          />)}
        </View>
      );
    }
    if (item.kind === 'placeholder') {
      // The first stand-in tells a screen reader the posts are coming; the bones
      // themselves are hidden. A label in every state: Android keeps one set back
      // to undefined (hig-accessibility-label-states), and FlashList reuses cells.
      const announces = item.index === 0;
      return (
        <View
          accessible={announces}
          accessibilityRole={announces ? 'progressbar' : undefined}
          accessibilityLabel={announces ? 'Loading posts' : ''}
          style={{ paddingHorizontal: CREATOR_GRID_GAP / 2, paddingBottom: CREATOR_GRID_GAP }}
        >
          <SkeletonBone width={tileWidth} height={tilePictureHeight + TILE_CAPTION_MIN_HEIGHT} radius={appTheme.radii.lg} />
        </View>
      );
    }
    if (item.kind === 'tabs') {
      if (!data) return null;
      return (
        <View style={{ backgroundColor: theme.colors.background, paddingBottom: 12 }}>
          {framed(<CreatorTabs activeTab={activeTab} data={data} onChange={setActiveTab} />)}
        </View>
      );
    }
    if (item.kind === 'tool') {
      return framed(<CreatorToolRow tool={item.tool} />);
    }
    if (item.kind === 'blocked') {
      return framed(<CreatorBlockedPanel onUnblock={handleUnblockUser} unblocking={unblocking} username={headerProfile.username} />);
    }
    if (item.kind === 'empty') {
      return framed(
        <EmptyState
          icon={createElement(EMPTY_TABS[item.tab].icon, { size: appTheme.icon.hero, color: theme.colors.faint })}
          title={EMPTY_TABS[item.tab].title}
          body={EMPTY_TABS[item.tab].body}
        />
      );
    }

    return (
      <View style={{ paddingHorizontal: CREATOR_GRID_GAP / 2, paddingBottom: CREATOR_GRID_GAP }}>
        <CreatorPostTile
          activeVideoPreview={gridClipItemId === item.item.id}
          item={item.item}
          onPress={(zoom) => openProfileItem(item.item, zoom)}
          width={tileWidth}
        />
      </View>
    );
  };

  return (
    // Tiles on this profile are what the reel grows out of and returns to.
    <MediaZoomSurface>
    <View style={{ flex: 1, backgroundColor: theme.colors.background, paddingLeft: sides.left, paddingRight: sides.right }}>
      {/* The bar says what the view is, not who it contains: a username has no
          length bound, the profile header already prints the display name, and a
          title that changes as the query lands flickers on every open. */}
      <Stack.Screen options={{ title: 'Creator' }} />
      {ownBar ? <CreatorTopBar topInset={topInset} /> : null}
      <FlashList
        keyboardShouldPersistTaps="never"
        ref={listRef}
        data={gridItems}
        drawDistance={900}
        extraData={`${activeTab}:${gridClipItemId ?? ''}`}
        getItemType={(item) => item.kind}
        keyExtractor={(item) => item.key}
        // The place is the page's to keep (`gridItems`): FlashList's own
        // correction moved through a view a million points down the content,
        // which a change of density on Android moved by thousands of points.
        maintainVisibleContentPosition={KEEPS_OWN_PLACE}
        numColumns={columns}
        onContentSizeChange={handleContentSizeChange}
        onScroll={(event) => gridPlace.onScroll(event.nativeEvent.contentOffset.y)}
        onScrollBeginDrag={() => {
          gridPlace.onScrollBeginDrag();
          // The clip a reel handed back to a tile rests where it is.
          restReturnedVideos();
        }}
        onEndReached={requestNextPage}
        // Two screens of runway: a third of one ran out under a fling on the
        // profile grid (feel audit 2026-11-27).
        onEndReachedThreshold={FEED_NEXT_PAGE_RUNWAY_SCREENS}
        onRefresh={handleRefresh}
        onViewableItemsChanged={onViewableItemsChanged}
        overrideItemLayout={(layout, item) => {
          if (item.kind !== 'post' && item.kind !== 'placeholder') layout.span = columns;
        }}
        refreshing={pullRefreshing}
        renderItem={renderItem}
        showsVerticalScrollIndicator={false}
        // The tabs stick; a blocked creator's page has none, nor a page not read yet.
        stickyHeaderIndices={blockedByViewer || !hasPage ? undefined : [1]}
        viewabilityConfig={viewabilityConfig}
        style={{ flex: 1, width: '100%', maxWidth: listMaxWidth ?? undefined, alignSelf: 'center', backgroundColor: theme.colors.background }}
        contentContainerStyle={{
          paddingTop: 12,
          paddingHorizontal: horizontalPadding,
          paddingBottom: bottomInset + 36,
        }}
        ListFooterComponent={
          profileQuery.isFetchingNextPage ? (
            <View style={{ minHeight: 72, alignItems: 'center', justifyContent: 'center' }}>
              <ActivityIndicator color={theme.colors.image} />
            </View>
          ) : profileQuery.isFetchNextPageError ? (
            <FeedLoadMoreErrorFooter onRetry={retryNextPage} />
          ) : null
        }
      />
    </View>
    </MediaZoomSurface>
  );
}

function leaveCreatorProfile() {
  if (router.canGoBack()) {
    router.back();
    return;
  }
  router.replace('/(tabs)/showcase' as never);
}

/**
 * The creator page draws its own bar where UIKit's zoom runs (iOS 18,
 * lib/apple-zoom.ts), not the navigator's. The reel this page opens hides the
 * navigator's bar, and UIKit re-lays out a page for a bar coming back only
 * when the zoom's transition ends — up to a second after the close has landed
 * (react-native-screens shows the bar with `setNavigationBarHidden:animated:`,
 * and lays an opaque bar's page out beneath it through
 * `edgesForExtendedLayout`). So the page came back 54 pt too high, under the
 * bar, and dropped into place a second later. A bar of the page's own is laid
 * out once. Drawn as the navigator's is: the title centred, and Back a glass
 * circle on the leading edge (a bare chevron where there is no Liquid Glass).
 */
function CreatorTopBar({ topInset }: { topInset: number }) {
  const theme = useAppTheme();
  const [glassAvailable] = useState(() => isLiquidGlassAvailable() && isGlassEffectAPIAvailable());
  const [reduceTransparency, setReduceTransparency] = useState(false);
  useEffect(() => {
    if (!glassAvailable) return;
    let mounted = true;
    void AccessibilityInfo.isReduceTransparencyEnabled().then((enabled) => {
      if (mounted) setReduceTransparency(enabled);
    });
    const subscription = AccessibilityInfo.addEventListener('reduceTransparencyChanged', setReduceTransparency);
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, [glassAvailable]);
  // Plain: where the glass is drawn it is the button's circle, and elsewhere the
  // bar is, as for the native header's own Back.
  const backSize = appTheme.touch.default;
  const back = <IconButton icon={BackGlyph} label="Go back" variant="plain" onPress={leaveCreatorProfile} />;
  return (
    <View style={{ paddingTop: topInset, paddingBottom: 10, backgroundColor: theme.colors.background }}>
      <View style={{ height: backSize, justifyContent: 'center' }}>
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          maxFontSizeMultiplier={appTheme.typeScale.title}
          style={{ marginHorizontal: 72, textAlign: 'center', color: theme.colors.text, fontSize: 17, fontWeight: '700' }}
        >
          Creator
        </Text>
        <View style={{ position: 'absolute', left: 16, top: 0 }}>
          {glassAvailable && !reduceTransparency ? (
            <GlassView glassEffectStyle="regular" colorScheme={theme.scheme} isInteractive // expo-glass-effect hands this radius to UIKit as given, without React Native's clamp, so it is the exact half.
              style={{ width: backSize, height: backSize, borderRadius: backSize / 2 }}>
              {back}
            </GlassView>
          ) : back}
        </View>
      </View>
    </View>
  );
}

function CreatorHeader({
  data,
  followError,
  isFollowLoading,
  onEditProfile,
  onFollowPress,
  onSafetyOptions,
  profile,
  safetyMenu,
  onShareProfile,
  socialLinks,
}: {
  /**
   * The page as read. Null while its first read is on its way, when the header
   * draws `profile` and nothing that waits on the read: whether the page is the
   * reader's own, whether they follow or blocked it, its counts.
   */
  data: CreatorProfileResponse | null;
  followError: string | null;
  isFollowLoading: boolean;
  onEditProfile: () => void;
  onFollowPress: () => void;
  onSafetyOptions: () => void;
  /** Who they are: the page's own profile, or before it is read, the one a post of theirs gives (`creatorProfileOpening`). */
  profile: CreatorProfileResponse['profile'];
  /** The ⋮ menu (`lib/native-menu.ts`); `onSafetyOptions` opens the sheet where native menus are missing. */
  safetyMenu: NativeMenuModel;
  onShareProfile: () => void;
  socialLinks: Array<{ label: string; url: string }>;
}) {
  const theme = useAppTheme();
  const initial = creatorInitial(profile);

  return (
    <View style={{ overflow: 'hidden', borderRadius: appTheme.radii.xl, borderCurve: 'continuous', borderWidth: 1, borderColor: theme.colors.borderSubtle, backgroundColor: theme.colors.panel }}>
      <View style={{ height: 136, backgroundColor: theme.colors.panelSoft }}>
        {profile.coverUrl ? (
          <Image source={{ uri: profile.coverUrl }} contentFit="cover" style={{ position: 'absolute', inset: 0 }} />
        ) : (
          <View style={{ position: 'absolute', inset: 0, backgroundColor: theme.colors.panelSoft }} />
        )}
        {profile.coverUrl ? <LinearGradient colors={[hexWithAlpha(mediaColors.mediaGround, 0.04), hexWithAlpha(mediaColors.mediaGround, 0.9)]} style={{ position: 'absolute', inset: 0 }} /> : null}
      </View>

      <View style={{ padding: 16, paddingTop: 0, gap: 14 }}>
        {/* Where the actions do not fit beside the avatar (on a 360dp phone, or at large text
            sizes) they take the next line, under it, rather than run off the card. */}
        <View style={{ marginTop: -42, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: 10 }}>
          <CreatorAvatar avatarUrl={profile.avatarUrl} initial={initial} size={86} />
          {data ? (
            <View style={{ flexDirection: 'row', gap: 8, flexShrink: 0 }}>
              {data.viewer.isOwner ? (
                <EditProfileButton onPress={onEditProfile} />
              ) : data.viewer.blockedByViewer ? null : (
                <FollowButton following={data.viewer.isFollowing} loading={isFollowLoading} onPress={onFollowPress} />
              )}
              <IconButton icon={ShareGlyph} label="Share profile" onPress={onShareProfile} />
              {!data.viewer.isOwner ? (
                <NativeMenu
                  model={safetyMenu}
                  accessibilityLabel="More options"
                  trigger={iconButtonMenuTrigger(theme.colors)}
                  onFallbackPress={onSafetyOptions}
                  renderButton={(onPress) => (
                    <IconButton icon={MoreVertical} label="More options" onPress={onPress} />
                  )}
                />
              ) : null}
            </View>
          ) : null}
        </View>

        <View style={{ gap: 6 }}>
          <Text selectable numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.74} style={{ color: theme.colors.text, fontSize: 29, lineHeight: 34, fontWeight: '800' }}>
            {profile.displayName}
          </Text>
          <Text selectable numberOfLines={1} style={{ color: theme.colors.primary, ...appTheme.type.bodySm, fontWeight: '700' }}>@{profile.username}</Text>
          {profile.location ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <MapPin size={14} color={theme.colors.muted} />
              <Text selectable numberOfLines={1} style={{ color: theme.colors.muted, ...appTheme.type.caption }}>{profile.location}</Text>
            </View>
          ) : null}
          {/* A card across a wide page keeps the bio to a readable line, as the web's does. */}
          {profile.bio ? <Text selectable style={{ color: theme.colors.textSecondary, ...appTheme.type.bodySm, maxWidth: READABLE_COLUMN_MAX_WIDTH }}>{profile.bio}</Text> : null}
          {followError ? <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.danger, ...appTheme.type.caption }}>{followError}</Text> : null}
        </View>

        {socialLinks.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {socialLinks.map((link) => <SocialChip key={link.label} label={link.label} url={link.url} />)}
          </View>
        ) : null}

        {data?.stats ? <CreatorStats stats={data.stats} /> : null}
      </View>
    </View>
  );
}

function CreatorStats({ stats }: { stats: CreatorProfileStats }) {
  const theme = useAppTheme();
  // "Saves" is the web's label too (decision D10): saves of this creator's posts.
  // Views sit beside Posts, as on the web's header (post view counts): the
  // creator's posts' views summed, in the shared rule's figure, and no column
  // at all while there are none.
  const views = viewCountLabels(stats.totalViews);
  const rows: Array<{ label: string; value: string; spoken?: string }> = [
    { label: 'Posts', value: formatCompactCount(stats.publicCreations) },
    ...(views ? [{ label: VIEW_COUNT_TOTAL_LABEL, value: views.compact, spoken: views.spoken }] : []),
    { label: 'Saves', value: formatCompactCount(stats.totalSaves) },
    { label: 'Remixes', value: formatCompactCount(stats.totalRemixes) },
    { label: 'Recipes', value: formatCompactCount(stats.unlocks) },
  ];

  return (
    <View style={{ flexDirection: 'row', borderTopWidth: 1, borderTopColor: theme.colors.borderSubtle, paddingTop: 14 }}>
      {rows.map((stat, index) => (
        <View
          key={stat.label}
          // A figure like "1.2K" is read as the whole number it stands for.
          accessible={Boolean(stat.spoken)}
          accessibilityLabel={stat.spoken}
          style={{ flex: 1, minWidth: 0, alignItems: 'center', gap: 3, borderLeftWidth: index ? 1 : 0, borderLeftColor: theme.colors.borderSubtle, paddingHorizontal: 2 }}
        >
          {/* One line whatever the text size: five columns share the width, and a
              figure like "123.4K" broke in two at the largest sizes (review of #929). */}
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6} style={{ color: theme.colors.text, fontSize: 18, lineHeight: 22, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{stat.value}</Text>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7} style={{ color: theme.colors.muted, ...appTheme.type.caption }}>{stat.label}</Text>
        </View>
      ))}
    </View>
  );
}

function CreatorTabs({ activeTab, data, onChange }: { activeTab: CreatorProfileTab; data: CreatorProfileResponse; onChange: (tab: CreatorProfileTab) => void }) {
  const counts: Record<CreatorProfileTab, number | null> = {
    creations: data.stats?.publicCreations ?? null,
    projects: data.stats?.projects ?? 0,
    unlocks: data.stats?.unlocks ?? null,
    tools: data.stats?.toolsUsed.length ?? null,
  };
  const { fontScale } = useWindowDimensions();
  const tabs = creatorProfileTabs(data.stats, activeTab);
  // Four tabs and their counts take a phone's whole width: each has the room its words need, and
  // larger text leaves the counts to be spoken.
  const isFull = tabs.length > 3;
  const options = tabs.map((tab) => {
    const count = counts[tab.id];
    const counted = count === null ? tab.label : `${tab.label} ${formatCompactCount(count)}`;
    return { value: tab.id, label: isFull && fontScale > 1.1 ? tab.label : counted, accessibilityLabel: counted };
  });

  return <SegmentedControl role="tab" fill={isFull ? 'by-content' : true} options={options} value={activeTab} onChange={onChange} />;
}

function CreatorPostTile({ activeVideoPreview, item, onPress, width }: { activeVideoPreview: boolean; item: ShowcaseFeedItem; onPress: (zoom: AppleZoomOpen | null) => void; width: number }) {
  const theme = useAppTheme();
  const isTextPost = isTextOnlyShowcasePost(item);
  const displayText = getShowcasePostDisplayText(item);
  const height = Math.round(width * TILE_PICTURE_ASPECT);
  const accent = accentColor(item.category === 'video' ? 'video' : item.category === 'text' ? 'motion' : 'image', theme.colors);
  const hasVideo = item.mediaKind === 'video' || item.category === 'video' || item.mediaItems?.some((mediaItem) => mediaItem.mediaKind === 'video');
  const tileMediaItems = getShowcasePreviewMediaItems(item);
  const project = projectOfMedia(tileMediaItems);
  // The picture is what opens: the reel grows out of this rectangle.
  const zoomSource = useMediaZoomSource({
    itemId: item.id,
    // The card clips its own top corners; the window matches them on the way out.
    radius: appTheme.radii.lg,
    // The media's own shape, not the tile's 4:5 crop of it.
    aspectRatio: mediaItemAspectRatio(tileMediaItems[0]),
    preview: showcaseMediaZoomPreview(tileMediaItems[0]),
    // The post as the reel lists it, so the window it grows in carries its rail
    // and caption from the first frame.
    post: buildImmersiveShowcaseItems('creator-profile', [item])[0] ?? null,
    enabled: !isTextPost && hasShowcasePreviewMedia(item),
  });
  const open = () => zoomSource.capture(onPress);
  // The stream the reel plays of this post, when its tile is one poster of a
  // clip: what a closing reel hands back (components/returned-video-preview.tsx).
  const cover = tileMediaItems[0];
  const returnedVideoUrl = !isTextPost && tileMediaItems.length === 1
    && cover?.mediaKind === 'video' && Boolean(getShowcaseMediaPreviewUrl(cover))
    ? getShowcasePlaybackUrl(cover)
    : null;
  // The post's views, bottom left on the picture (post view counts): none at 0.
  const viewLabels = postViewCountLabels(item);
  // Clear of a written post's last line at any text size, and above a
  // carousel's page dots, which a row of five reached (review of #929).
  const { fontScale } = useWindowDimensions();
  const viewCountClearance = tileViewCountClearance(fontScale);
  const showsPageDots = !isTextPost && hasShowcasePreviewMedia(item) && tileMediaItems.length > 1;
  const viewCountInset = showsPageDots
    ? SHOWCASE_MEDIA_DOTS_BOTTOM + SHOWCASE_MEDIA_DOTS_HEIGHT + 6
    : TILE_VIEW_COUNT_INSET;

  return (
    <Pressable accessibilityRole="button" accessibilityLabel={withSpokenViewCount(withSpokenProject(`Open ${item.title || 'creator post'}`, project), viewLabels)} onPress={open} onPressIn={zoomSource.prepare} style={({ pressed }) => ({ width, opacity: pressed ? appTheme.opacity.pressed : 1 })}>
      <View style={{ minHeight: height + TILE_CAPTION_MIN_HEIGHT, overflow: 'hidden', borderRadius: appTheme.radii.lg, borderCurve: 'continuous', borderWidth: 1, borderColor: theme.colors.borderSubtle, backgroundColor: theme.colors.panel }}>
        <MediaZoomSourceView source={zoomSource} style={{ width, height }}>
        <View style={{ height, backgroundColor: theme.colors.surfaceInset }}>
          {isTextPost ? (
            <TextPostPlate
              testID="creator-text-post-plate"
              // The caption under the frame names the post; the frame holds its writing.
              content={textPostPlateUnderCaption(buildTextPostPlate(item))}
              size="feature"
              // Whole lines only, starting clear of the recipe chip when there is one
              // (it sat on the tile's own glyph, which is gone: the plate says "text"),
              // and ending clear of the views' chip when there is one.
              paddingTop={item.asset ? TEXT_PLATE_TOP_UNDER_CHIP : undefined}
              paddingBottom={viewLabels ? viewCountClearance : undefined}
              bodyLines={textPostPlateBodyLines({
                height,
                paddingTop: item.asset ? TEXT_PLATE_TOP_UNDER_CHIP : 14,
                paddingBottom: viewLabels ? viewCountClearance : 14,
                titleHeight: 0,
                lineHeight: TEXT_POST_PLATE_FEATURE_LINE_HEIGHT,
              })}
            />
          ) : hasShowcasePreviewMedia(item) ? (
            <ShowcaseMediaPreview accent={accent} height={height} mediaItems={tileMediaItems} onPress={open} radius={0} recyclingKey={`creator-profile:${item.id}`} videoActivation={activeVideoPreview ? 'when-poster-missing' : 'never'} width={width} />
          ) : (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ImageIcon size={appTheme.icon.hero} color={theme.colors.faint} /></View>
          )}
          {/* A reel closing into this tile hands it the clip it was playing, and
              the tile carries on with it over its poster, as a Saved tile on
              Profile does: the poster is the clip's first frame, and the reel
              shrank into it from a later one. A tile with no poster plays the
              clip itself while it is the grid's clip (`when-poster-missing`),
              and takes nothing back: the reel's screen took the grid's focus,
              so its player had stopped and builds anew after the close (max
              review of PR 1057, finding 16; rare, left for a follow-up). */}
          {returnedVideoUrl ? <ReturnedVideoPreview key={item.id} url={returnedVideoUrl} /> : null}
          {hasVideo ? (
            <ReturnedVideoCornerMark>
              <View style={{ position: 'absolute', top: 8, right: 8, width: 30, height: 30, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: themes.dark.colors.overlay }}>
                <Play size={appTheme.icon.sm} color={mediaColors.onMedia} fill={mediaColors.onMedia} />
              </View>
            </ReturnedVideoCornerMark>
          ) : null}
          {/* The badges sit on the picture, so they keep the dark scheme's chip and accent whatever the phone uses. */}
          {item.asset ? (
            <View style={{ position: 'absolute', top: 8, left: 8, maxWidth: '72%', flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: appTheme.radii.pill, backgroundColor: themes.dark.colors.overlayStrong, paddingHorizontal: 8, paddingVertical: 5 }}>
              <Lock size={appTheme.icon.xs} color={themes.dark.colors.commerce} />
              <Text numberOfLines={1} style={{ color: themes.dark.colors.commerce, ...appTheme.type.caption, fontWeight: '700' }}>
                {item.asset.accessMode === 'free' ? 'Free' : formatUnlockCreditPrice(item.asset.priceUsdCents)}
              </Text>
            </View>
          ) : null}
          {viewLabels ? (
            <View pointerEvents="none" style={{ position: 'absolute', left: TILE_VIEW_COUNT_INSET, bottom: viewCountInset }}>
              <PostViewCountChip labels={viewLabels} />
            </View>
          ) : null}
          {project ? <ProjectChip project={project} countOnly style={{ position: 'absolute', right: TILE_VIEW_COUNT_INSET, bottom: viewCountInset }} /> : null}
        </View>
        </MediaZoomSourceView>

        <View style={{ minHeight: TILE_CAPTION_MIN_HEIGHT, padding: 10, gap: 6 }}>
          <Text numberOfLines={2} style={{ minHeight: 38, color: theme.colors.text, ...appTheme.type.bodySm, fontWeight: '700' }}>{item.title || displayText}</Text>
          <Text numberOfLines={1} style={{ minHeight: 15, color: theme.colors.faint, ...appTheme.type.caption }}>
            {item.sourceTool ? `Made with ${displaySourceToolLabel(item.sourceTool)}` : ' '}
          </Text>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
            <TileStat icon={<Heart size={appTheme.icon.xs} color={theme.colors.muted} />} label={formatCompactCount(item.saveCount)} />
            {/* Writing has nothing to remix, so its tile counts no remixes. */}
            {isTextPost ? null : (
              <TileStat icon={<Repeat2 size={appTheme.icon.xs} color={theme.colors.muted} />} label={formatCompactCount(item.remixCount)} />
            )}
          </View>
        </View>
      </View>
    </Pressable>
  );
}

function CreatorToolRow({ tool }: { tool: CreatorTool }) {
  const theme = useAppTheme();
  // The stored name, read as the web's creator page reads it: the app's own is the product's name.
  const label = displaySourceToolLabel(tool.label);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`View posts made with ${label}`}
      onPress={() => router.push({ pathname: '/(tabs)/showcase', params: { tool: tool.slug } } as never)}
      style={({ pressed }) => ({ minHeight: 76, marginBottom: 10, borderRadius: appTheme.radii.lg, borderCurve: 'continuous', borderWidth: 1, borderColor: theme.colors.borderSubtle, backgroundColor: theme.colors.panel, padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: pressed ? appTheme.opacity.pressed : 1 })}
    >
      <View style={{ width: 42, height: 42, borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: `${theme.colors.image}22` }}>
        <Layers3 size={20} color={theme.colors.image} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: theme.colors.text, ...appTheme.type.cardTitle }}>{label}</Text>
        <Text numberOfLines={1} style={{ color: theme.colors.muted, ...appTheme.type.caption }}>{formatCompactCount(tool.count)} post{tool.count === 1 ? '' : 's'}</Text>
      </View>
      <ChevronRight size={appTheme.icon.default} color={theme.colors.faint} />
    </Pressable>
  );
}

function EditProfileButton({ onPress }: { onPress: () => void }) {
  return <PrimaryButton label="Edit" accessibilityLabel="Edit profile" icon={Pencil} onPress={onPress} />;
}

/**
 * Follow is the prominent action; once followed it steps back to a supporting one, as one view.
 * Words alone: with a glyph the primary's Follow put Share and ⋮ under the avatar on a
 * 375pt iPhone, where the hand-built one fitted.
 */
function FollowButton({ following, loading, onPress }: { following: boolean; loading: boolean; onPress: () => void }) {
  return <ToggleButton on={following} label={following ? 'Following' : 'Follow'} loading={loading} onPress={onPress} />;
}

function SocialChip({ label, url }: { label: string; url: string }) {
  const theme = useAppTheme();
  return (
    <Pressable accessibilityRole="link" accessibilityLabel={`Open ${label}`} onPress={() => void Linking.openURL(url)} style={({ pressed }) => ({ minHeight: appTheme.touch.default, borderRadius: appTheme.radii.pill, borderWidth: 1, borderColor: theme.colors.border, backgroundColor: theme.colors.surface, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 11, opacity: pressed ? appTheme.opacity.pressed : 1 })}>
      {label === 'Website' ? <Globe size={14} color={theme.colors.text} /> : <ExternalLink size={14} color={theme.colors.text} />}
      <Text numberOfLines={1} style={{ color: theme.colors.text, ...appTheme.type.label }}>{label}</Text>
    </Pressable>
  );
}

/**
 * Round, because the same person's avatar is round on the profile tab, on every
 * feed row and in the comments sheet. A rounded square here made one account
 * two shapes depending on which screen you reached it from.
 */
function CreatorAvatar({ avatarUrl, initial, size }: { avatarUrl: string | null; initial: string; size: number }) {
  const theme = useAppTheme();
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, padding: 3, backgroundColor: theme.colors.panel, borderWidth: 2, borderColor: theme.colors.primary }}>
      <View style={{ flex: 1, overflow: 'hidden', borderRadius: appTheme.radii.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.panelSoft }}>
        {avatarUrl ? <Image source={{ uri: avatarUrl }} contentFit="cover" style={{ position: 'absolute', inset: 0 }} /> : <Text selectable style={{ color: theme.colors.text, fontSize: 26, fontWeight: '800' }}>{initial}</Text>}
      </View>
    </View>
  );
}

function TileStat({ icon, label }: { icon: ReactNode; label: string }) {
  const theme = useAppTheme();
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>{icon}<Text style={{ color: theme.colors.muted, ...appTheme.type.caption, fontVariant: ['tabular-nums'] }}>{label}</Text></View>;
}

function EmptyState({ body, icon, title }: { body: string; icon: ReactNode; title: string }) {
  return (
    <View style={{ minHeight: 190, alignItems: 'center', justifyContent: 'center', padding: 18, gap: 8 }}>
      {icon}
      <AppText variant="cardTitle" style={{ textAlign: 'center' }}>{title}</AppText>
      <AppText variant="bodySm" color="muted" style={{ textAlign: 'center' }}>{body}</AppText>
    </View>
  );
}

/**
 * Under the header of someone the viewer blocked, in place of their work. It
 * used to read "Creator not found", which told the person who blocked them
 * that the account was gone, and the way back was three screens deep in
 * Settings.
 */
function CreatorBlockedPanel({ onUnblock, unblocking, username }: { onUnblock: () => void; unblocking: boolean; username: string }) {
  return (
    <View style={{ gap: appTheme.spacing.gap }}>
      <StatusBlock
        title={`You blocked @${username}`}
        body="You won't see their posts, and neither of you can follow the other."
      />
      <PrimaryButton
        label="Unblock"
        loading={unblocking}
        loadingLabel="Unblocking…"
        accessibilityHint={`Unblocks @${username}.`}
        onPress={onUnblock}
      />
    </View>
  );
}
