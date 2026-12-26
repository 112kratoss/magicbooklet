import { FlashList, type FlashListRef, type ListRenderItem, type ViewToken } from '@shopify/flash-list';
import { useInfiniteQuery, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useIsFocused, useScrollToTop } from '@/lib/navigation-hooks';
import { router, useLocalSearchParams } from 'expo-router';
import { Crown, Plus, Search } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react';
import { AccessibilityInfo, ActivityIndicator, Dimensions, Linking, Platform, Pressable, Share, Text, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { SetupReopen } from '@/components/setup-reopen';
import { FeedFeedbackSheet } from '@/components/feed-feedback-sheet';
import { FeedEndFooter, FeedLoadMoreErrorFooter } from '@/components/feed-pagination-footer';
import { FeedUndoNotice, type FeedUndoNoticeModel } from '@/components/feed-undo-notice';
import {
  createHomeCommentsCrossing,
  HomeCommentsPane,
  HomeRailSlot,
  type HomeCommentsCloseReason,
} from '@/components/home-comments-pane';
import { HomeContextRail } from '@/components/home-context-rail';
import { GuestMergeBanner } from '@/components/guest-merge-banner';
import { HomeFeedCardView } from '@/components/home-feed-card';
import { HomeShelf } from '@/components/home-shelf';
import { MediaZoomSurface } from '@/components/media-zoom';
import { NewPostsPill } from '@/components/new-posts-pill';
import { BookPullArea, RefreshBookChip, useBookPull } from '@/components/refresh-book';
import { WorkspaceSideMenu } from '@/components/workspace-side-menu';
import { WorkspaceSideMenuGlyph, WORKSPACE_SIDE_MENU_LABEL } from '@/components/workspace-side-menu-gesture-layer';
import { Reveal } from '@/components/reveal';
import { HomeFeedSkeleton } from '@/components/skeleton';
import { TopScrim } from '@/components/top-scrim';
import { SecondaryButton, StatusBlock } from '@/components/ui';
import { UnlockRemixPrompt } from '@/components/unlock-remix-prompt';
import { openSearchScreenFrom } from '@/lib/open-search-screen';
import { useAuth, useAuthSession } from '@/lib/auth';
import { checkFeedMediaAvailability, filterGoneFeedMedia, rememberGoneFeedMedia } from '@/lib/gone-feed-media';
import { openSignUpSheet, signUpNeededToCreate } from '@/lib/join-navigation';
import { useAutoplayPolicy } from '@/lib/autoplay-preference';
import { env } from '@/lib/env';
import { REMIX_NEEDS_WEB_BODY, REMIX_NEEDS_WEB_TITLE } from '@/lib/viewer-actions';
import { feedWindowPaginationPosition } from '@/lib/feed-page-window';
import { HOME_LANE_NEXT_PAGE_RUNWAY_SCREENS, nextFeedPageRequestDelay } from '@/lib/feed-pagination';
import {
  HOME_FEED_CHIPS,
  homeFeedEmptyState,
  buildHomeFeedCards,
  getHomeFeedCardOpenTarget,
  homeFeedCardViewTarget,
  type HomeFeedCard,
  type HomeFeedChipId,
} from '@/lib/home-feed-view-model';
import { isLaunchRefreshOut, keepRestoredPage } from '@/lib/launch-feed-refresh';
import { applyShowcaseFeedLaneChange } from '@/lib/showcase-feed-lane-refresh';
import { createHomeShelfInView } from '@/lib/home-shelf-auto-advance';
import { takeOffHomeShelf } from '@/lib/home-shelf-cache';
import { homeShelfGuestReturnTo, isHomeShelfInView, readHomeShelfItems } from '@/lib/home-shelf-view-model';
import { createHomeFeedPlaybackController } from '@/lib/home-feed-playback';
import { openedEventAtBlur, openedPostTap, type OpenedPostTap } from '@/lib/showcase-feed-activation';
import { listCellOnScreen } from '@/lib/showcase-video-placement';
import { feedMediaMaxHeight, homeColumnPlace, homeFeedColumn, homePanes } from '@/lib/readable-column';
import { homeCommentsPlace, homeFeedSnapshot, homeThreadPostLeftFeed, type HomeFeedSnapshot } from '@/lib/home-comments-pane';
import { useTabSelected } from '@/lib/use-tab-selected';
import { createFeedVideoActivationStore, FeedVideoActivationContext } from '@/lib/feed-video-activation';
import { useAppForeground } from '@/lib/app-foreground';
import { buildFeedFeedbackMenu, canHideFeedCreator, isOwnFeedPost } from '@/lib/feed-feedback-menu';
import { hideCreatorLabel } from '@/lib/hide-creator-label';
import { immersiveItemForCreation } from '@/lib/post-creations';
import { buildImmersiveShowcaseItems, immersiveViewerHref, textPostViewerHref } from '@/lib/immersive-preview-view-model';
import { feedReadMoreSection } from '@/lib/feed-read-more';
import type { PostDetailsSection } from '@/lib/post-details-view-model';
import type { NativeMenuModel } from '@/lib/native-menu';
import type { AppleZoomOpen } from '@/lib/apple-zoom';
import { SHOWCASE_DRAW_DISTANCE } from '@/lib/media-performance';
import { showConfirmDialog, showErrorDialog, showMessageDialog } from '@/lib/dialog';
import { haptic } from '@/lib/haptics';
import { MotionView, usePressMotion } from '@/lib/motion';
import { announceRecipeUnlocked } from '@/lib/recipe-unlocked-notice';
import { launchShowcaseRemix, showcaseRemixCreateHref, startShowcaseRemix } from '@/lib/remix-start';
import { resolvedBottomInset, resolvedTopInset } from '@/lib/safe-area';
import { shareLinkContent } from '@/lib/share-sheet-content';
import { getShowcaseRemixAccess } from '@/lib/showcase-remix-access';
import { useWorkspaceSideMenuState } from '@/lib/side-menu-host';
import { refreshUnlockedBundleCaches } from '@/lib/unlock-cache';
import {
  createFeedAttentionTracker,
  feedAttentionEventDetails,
  type FeedAttentionEvent,
} from '@/lib/feed-attention-view-model';
import { createPostViewLookSet, viewReportPostId, type PostViewLookSet } from '@/lib/post-view-look';
import { reportPostView } from '@/lib/post-view-reporter';
import { resourceOpenGate } from '@/lib/reel-feed-events';
import {
  SHOWCASE_DWELL_VIEWABILITY,
  SHOWCASE_PLAYBACK_VIEWABILITY,
  SHOWCASE_QUALIFIED_IMPRESSION_VIEWABILITY,
  buildShowcaseFeedEventRequest,
  canRecordShowcaseFeedEvent,
  feedFeedbackUndoMessage,
  filterAnonymousSessionShowcaseFeedItems,
  findShowcaseFeedItemPositions,
  forgetAnonymousShowcaseFeedRemoval,
  getQualifiedImpressionKey,
  rememberAnonymousShowcaseFeedRemoval,
  removeBlockedCreatorFromInfiniteData,
  removeShowcaseFeedItemsFromInfiniteData,
  restoreShowcaseFeedItemsToInfiniteData,
  trackFeedFeedbackRequest,
  undoFeedFeedback,
  type ShowcaseFeedEventDetails,
  type ShowcaseFeedFeedbackTarget,
  type ShowcaseFeedFeedbackType,
} from '@/lib/showcase-feed-events';
import {
  enqueueShowcaseFeedEvent,
  flushShowcaseFeedEvents,
  isBatchedShowcaseFeedEventType,
} from '@/lib/feed-event-queue';
import {
  createShowcaseFeedViewerQueryKey,
  createShowcasePostQueryKey,
  flattenShowcaseFeedPages,
  getShowcaseFeedSessionContext,
} from '@/lib/showcase-feed-query';
import { runLaneRefresh, type LaneRefreshInFlight } from '@/lib/feed-fresh-ranking';
import { serializeShowcaseFeedLane, showcaseFeedLaneQueryOptions } from '@/lib/showcase-feed-lane';
import { scheduleExploreReadAhead, startExploreReadAhead } from '@/lib/explore-read-ahead';
import {
  PERSISTED_HOME_FEED_CHIP_ID,
  cancelScheduledPersistHomeFeed,
  isPersistedHomeFeedData,
  schedulePersistHomeFeed,
} from '@/lib/persisted-home-feed';
import { cancelScheduledPersistHomeShelf, schedulePersistHomeShelf } from '@/lib/persisted-home-shelf';
import { formatCreditBalance } from '@/lib/pricing';
import { reportStartupMilestone } from '@/lib/startup-interactive';
import { useTabBarAmbientFeed } from '@/lib/tab-bar-ambient';
import { useAskAgainAfterCooldown } from '@/lib/use-next-feed-page-request';
import { tabContentBottomRoom } from '@/lib/app-shell-layout';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import type {
  ShowcaseFeedEventType,
  ShowcaseFeedItem,
  ShowcaseFeedResponse,
  ShowcaseMediaItem,
  ShowcasePostResponse,
} from '@/lib/types';
import { buildShareUrl } from '@/lib/viewer-actions';
import { useShowcaseSaveMutation } from '@/lib/use-showcase-save-mutation';
import { useActiveGenerationCount } from '@/lib/use-active-generations';
import { newPostsProbeCategory, newestFeedPostIn, useNewPostsProbe } from '@/lib/use-new-posts-probe';
import { homeLaneSwapRestoreOffset, homeLaneSwapScrollOffset } from '@/lib/home-lane-swap-scroll';
import { useScrollWithinContent } from '@/lib/use-scroll-within-content';
import { useAppShell } from '@/lib/use-content-frame';
import { useWelcomeOfferCredits } from '@/lib/welcome-offer';
import { welcomeFreeCreditsLabel, welcomeSignInLabel } from '@/lib/welcome-popup-policy/welcome-offer';

const LOAD_MORE_COOLDOWN_MS = 800;
// Only the cards that can be on screen when a lane first lands rise into
// place; everything past that mounts plain while scrolling.
const FEED_REVEAL_COUNT = 6;
// Where the top bar's row ends below the safe area: the list header's 10pt top
// padding and the row's 48pt. The "New posts" pill floats under it, clear of
// the row's controls while the list is at its top.
const HOME_TOP_BAR_BOTTOM = 10 + 48;

export function HomeDashboard() {
  const theme = useAppTheme();
  const {
    comments: requestedComments,
    replyTo: requestedReplyTo,
  } = useLocalSearchParams<{
    comments?: string | string[];
    replyTo?: string | string[];
  }>();
  // `user` gates the community actions on this screen (remix, save, follow).
  // The lanes are keyed by `identityUserId`, a guest's included: a guest minted
  // after the first request, or the next one after a sign-out, needs a page
  // ranked for it, since the server refuses events against another viewer's
  // feed session.
  const { user, identityUserId, api, credits, isLoading: isAuthLoading } = useAuth();
  // The session the cards' pictures load `/api/media` with (`useMediaSource`),
  // so asking why one failed gets the answer the picture got.
  const mediaAccessToken = useAuthSession()?.access_token ?? null;
  // The credits a signed-out visitor here may still be promised for signing up, or null.
  const welcomeCredits = useWelcomeOfferCredits();
  const queryClient = useQueryClient();
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  // Laid out in the room the navigation leaves the tab, not the window
  // (`lib/use-content-frame.tsx`).
  const shell = useAppShell();
  const { width, height: frameHeight, windowClass } = shell.frame;
  const topInset = resolvedTopInset(insets.top);
  // Under the top bar's row: where the "New posts" pill floats, and where
  // Android's refresh circle and the refresh book come to rest.
  const newPostsPillTop = topInset + HOME_TOP_BAR_BOTTOM + appTheme.spacing.compact;
  const bottomInset = resolvedBottomInset(insets.bottom);
  const tabBarRoom = tabContentBottomRoom(shell, bottomInset);
  // Home's column (`lib/readable-column.ts`): a phone's page as it has always
  // been drawn, and on a foldable or a tablet that same page centred in the
  // frame, its pictures no taller than most of the frame's height.
  const column = homeFeedColumn(width, windowClass);
  // Where the frame holds two panes (a tablet held sideways), the context rail
  // stands beside the column, the pair centred in the frame as on the web
  // (`homePanes`, W2 of the foldables and tablets plan). The column keeps its
  // width either way: it moves sideways and no card changes height.
  const panes = homePanes(width, frameHeight);
  // Whether the rail has a block to draw, as it last said: a rail with none is
  // not drawn, and the column is then centred as in one pane. Until it says,
  // it counts as drawn, so the column does not move when its blocks arrive.
  const [railDrawn, setRailDrawn] = useState(true);
  const railShown = panes.panes === 2 && railDrawn;
  // Whether the drawn rail lists the running runs, as it last said. Until it
  // does, the shelf keeps its renders line: nothing else on Home says a render
  // is going while the rail's library loads or has failed.
  const [railListsRunsSaid, setRailListsRuns] = useState(false);
  const railListsRuns = railShown && railListsRunsSaid;
  // The post whose thread is open, and the reply it was opened on (a sign-in's way back).
  const [commentsItem, setCommentsItem] = useState<ShowcaseFeedItem | null>(null);
  const [commentsReplyToId, setCommentsReplyToId] = useState<string | null>(null);
  // In two panes a post's comments open in the rail's place, beside the post
  // (`HomeCommentsPane`, W4 of the foldables and tablets plan); in one pane
  // they are the comments sheet, as on a phone.
  const commentsPanel = panes.panes === 2;
  const commentsBeside = commentsPanel && commentsItem !== null;
  // Whether the thread stands beside the feed, its exit included, as the pane
  // last said (`onPanelShowingChange`).
  const [commentsPanelShowing, setCommentsPanelShowing] = useState(false);
  // The thread's post as the cards read it: only beside the feed, so a phone's
  // cards are handed nothing new and never drawn again for a sheet.
  const openThreadId = commentsPanel ? commentsItem?.id ?? null : null;
  // The thread takes the rail's place, so the pair's place holds while it is
  // open or leaving, drawn rail or not: the column never moves as it opens,
  // and with no rail to draw it goes back to the middle only once the thread's
  // exit has ended, never across it.
  const threadHoldsPlace = commentsBeside || (commentsPanel && commentsPanelShowing);
  const place = homeColumnPlace(column, width, panes, railDrawn || threadHoldsPlace);
  // What floats over the feed floats over the column beside the rail or the thread.
  const columnBeside = railShown || threadHoldsPlace;
  // The value the rail and the thread cross on (`createHomeCommentsCrossing`).
  const [commentsCrossing] = useState(createHomeCommentsCrossing);
  const pageWidth = column.width;
  const isCompact = pageWidth < 390;
  const mediaMaxHeight = feedMediaMaxHeight(width, frameHeight, windowClass);
  const feedRef = useRef<FlashListRef<HomeFeedCard>>(null);
  useScrollToTop(feedRef);
  // A block or hide made from a screen pushed over Home takes posts out of its
  // lane; at the end of the feed it came back scrolled past what was left,
  // drawn empty (Android).
  const keepScrollWithinContent = useScrollWithinContent(feedRef, isFocused);
  // Swapping lanes mounts a new list, which starts at the top. These two carry
  // the reader's place across that remount (`lib/home-lane-swap-scroll.ts`):
  // where the filter row sits in the content, and where the next lane opens.
  const chipsTopRef = useRef(0);
  const laneRestoreRef = useRef<number | null>(null);
  const horizontalPadding = isCompact ? 15 : 18;
  const contentWidth = pageWidth - horizontalPadding * 2;
  // Everything in the column is padded from the frame's edges by these: the
  // page's own padding, plus the room beside the column (0 on a phone; the
  // margin that centres it in one pane; in two, the pair's margin on the left
  // and the gap, the rail and the margin on the right).
  const columnPaddingLeft = horizontalPadding + place.left;
  const columnPaddingRight = horizontalPadding + place.right;

  // Drawn by the root layout, beside the navigator (lib/side-menu-host.ts).
  const sideMenu = useWorkspaceSideMenuState();
  const [activeChipId, setActiveChipId] = useState<HomeFeedChipId>('for-you');
  // Playback lives outside React state: each tile subscribes to its own id,
  // so an election re-renders that tile and never this screen or the list.
  const [activationStore] = useState(() => createFeedVideoActivationStore());
  const [playbackController] = useState(() => createHomeFeedPlaybackController(activationStore));
  const foreground = useAppForeground();
  // Connected with how to tell whether the card a reel opened from is still
  // on screen: off it with no drag (the tab pressed again, the status bar
  // tapped), the card lets the playing slot go (lib/showcase-feed-activation.ts).
  useEffect(() => playbackController.connect({
    openedOnScreen: (itemId) => listCellOnScreen(feedRef.current, (card) => card.item.id === itemId),
  }), [playbackController]);
  // Autoplay previews (Settings → Playback): on mobile data under Wi-Fi only
  // the feed prepares no neighbour and hands the playing slot over only at rest.
  const autoplayPolicy = useAutoplayPolicy();
  useEffect(() => {
    playbackController.dispatch({
      type: 'policyChanged',
      electOnlyAtRest: autoplayPolicy.electOnlyAtRest,
      preparedLimit: autoplayPolicy.preparedLimit,
      shelfActiveLimit: autoplayPolicy.shelfActiveLimit,
    });
  }, [
    autoplayPolicy.electOnlyAtRest,
    autoplayPolicy.preparedLimit,
    autoplayPolicy.shelfActiveLimit,
    playbackController,
  ]);
  // The post a card has just opened, until Home loses the focus to its reel.
  const openedPostRef = useRef<OpenedPostTap | null>(null);
  useEffect(() => {
    if (!isFocused || !foreground) playbackController.dispatch({ type: 'stop' });
    if (isFocused) return;
    // The card the reader opened takes the playing slot now that its reel has
    // the focus: the reel closes into that card, and the clip carries on there
    // (`opened`, lib/showcase-feed-activation.ts). Not at the tap, where Home
    // still has the focus and the card would build a player under the reel.
    const opened = openedEventAtBlur(openedPostRef.current, Date.now());
    openedPostRef.current = null;
    if (opened) playbackController.dispatch(opened);
  }, [foreground, isFocused, playbackController]);
  // Home's shelf and its feed play at the same time. While the shelf is mostly
  // on screen, every clip card in the row's view (HomeShelf reports them) joins
  // the feed's viewable cards in one election, and each surface spends an
  // allowance of its own (`lib/media-performance.ts`): the shelf used to be the
  // only candidate while it was up, which is why a clip there silenced the card
  // below it and a card below silenced the shelf once it had gone. Once the
  // shelf has gone, or shows no clip, the feed's cards stand alone, exactly as
  // before. Where the shelf is gets read when the list comes to rest, never per
  // scroll frame.
  const shelfRef = useRef<View>(null);
  const feedItemsRef = useRef<ShowcaseFeedItem[]>([]);
  const feedViewableRef = useRef<ShowcaseFeedItem[]>([]);
  const shelfCandidatesRef = useRef<ShowcaseFeedItem[]>([]);
  const shelfInViewRef = useRef(true);
  // The same answer, for the shelf's own auto-advance: a store, so the row
  // alone re-renders when the shelf comes and goes and this dashboard does not
  // (`lib/home-shelf-auto-advance.ts`).
  const [shelfInView] = useState(createHomeShelfInView);
  // The controller picks the prepared players in card order, so it needs the
  // cards as the list shows them, after every page and refetch, and the
  // shelf's cards ahead of them: the shelf sits above the feed. So the feed's
  // first video is the nearest neighbour to prepare while the shelf plays, and
  // the shelf's players stay in the window once the reader has moved past it.
  const dispatchPlaybackItems = useCallback(() => {
    playbackController.dispatch({
      type: 'itemsChanged',
      items: [...shelfCandidatesRef.current, ...feedItemsRef.current],
    });
  }, [playbackController]);
  // Search is a screen pushed over Home (app/search.tsx): Home loses the
  // focus, which stops its playback above, as a post opened over it does.
  const dispatchPlaybackCandidates = useCallback(() => {
    const shelf = shelfInViewRef.current ? shelfCandidatesRef.current : [];
    playbackController.dispatch({
      type: 'viewableItemsChanged',
      items: [...shelf, ...feedViewableRef.current],
    });
  }, [playbackController]);
  // Synchronous on Fabric: a rest handler measures first, so the election at
  // rest already has the right candidates. A shelf measured at no size is out
  // of layout, not off screen, so that answer changes nothing.
  const measureShelf = useCallback(() => {
    shelfRef.current?.measureInWindow((_x, top, _width, height) => {
      if (!(height > 0)) return;
      const inView = isHomeShelfInView(top, height, Dimensions.get('window').height);
      shelfInView.set(inView);
      if (inView === shelfInViewRef.current) return;
      shelfInViewRef.current = inView;
      dispatchPlaybackCandidates();
    });
  }, [dispatchPlaybackCandidates, shelfInView]);
  // Back in front (a reel closed, the app came back): the shelf may have moved unseen.
  useEffect(() => {
    if (isFocused && foreground) measureShelf();
  }, [foreground, isFocused, measureShelf]);
  const onShelfPlaybackCandidatesChange = useCallback((candidates: ShowcaseFeedItem[]) => {
    shelfCandidatesRef.current = candidates;
    dispatchPlaybackItems();
    dispatchPlaybackCandidates();
  }, [dispatchPlaybackCandidates, dispatchPlaybackItems]);
  const [feedbackItem, setFeedbackItem] = useState<ShowcaseFeedItem | null>(null);
  // The remix request runs before we know where it lands, so the tapped card
  // owns the spinner until navigation takes over.
  const [remixingItemId, setRemixingItemId] = useState<string | null>(null);
  // The post whose paid unlock is being offered. It outlives `unlockRemixOpen`
  // so the sheet still has something to draw while it leaves.
  const [unlockRemixItem, setUnlockRemixItem] = useState<ShowcaseFeedItem | null>(null);
  const [unlockRemixOpen, setUnlockRemixOpen] = useState(false);
  // The last Not interested or Hide, offered back for five seconds. One at a
  // time: a new choice replaces the notice, and the one it replaces stands.
  const [undoNotice, setUndoNotice] = useState<FeedUndoNoticeModel | null>(null);

  const activeChip = HOME_FEED_CHIPS.find((chip) => chip.id === activeChipId) ?? HOME_FEED_CHIPS[0];
  const emptyState = homeFeedEmptyState(activeChip.id, Boolean(user));
  // The reel a card opens reads and pages these very pages (`lane` below).
  const laneQueryOptions = useMemo(
    () => showcaseFeedLaneQueryOptions(api, activeChip.filters, identityUserId),
    [activeChip, api, identityUserId]
  );
  const queryKey = laneQueryOptions.queryKey;
  const viewerFeedQueryKey = useMemo(() => createShowcaseFeedViewerQueryKey(identityUserId), [identityUserId]);

  // Kept warm for the side menu, which reads the profile under this key.
  useQuery({
    queryKey: ['profile', user?.id],
    enabled: Boolean(user),
    queryFn: () => api.getProfile(),
    staleTime: 1000 * 60 * 5,
  });


  const loadingMoreRef = useRef(false);
  const lastLoadMoreAtRef = useRef(0);
  const lastLoadMorePageCountRef = useRef<number | null>(null);
  // The latest render's request, which a request the gate put off asks with
  // as its cooldown ends (`requestNextPage`).
  const requestNextPageRef = useRef<() => void>(() => undefined);
  const { askAgainIn, cancel: cancelAskAgain } = useAskAgainAfterCooldown(requestNextPageRef);
  const qualifiedImpressionsRef = useRef(new Set<string>());
  const restoringCommentContextRef = useRef<string | null>(null);
  const feedEventRuntimeRef = useRef({
    api,
    isFocused,
    feedSessionId: null as string | null,
    algorithmVersion: null as string | null,
  });

  const recordFeedEvent = useCallback((
    item: ShowcaseFeedItem,
    eventType: ShowcaseFeedEventType,
    details: ShowcaseFeedEventDetails = {}
  ) => {
    if (!canRecordShowcaseFeedEvent({ postId: item.id, recommendation: item.recommendation }, eventType)) return;
    const runtime = feedEventRuntimeRef.current;
    const request = buildShowcaseFeedEventRequest(
      { postId: item.id, recommendation: item.recommendation },
      eventType,
      {
        feedSessionId: runtime.feedSessionId,
        algorithmVersion: item.recommendation?.algorithmVersion ?? runtime.algorithmVersion,
        // The same surface the web Home sends, so one feed reads as one in the
        // ranker's telemetry. The metadata tag stays for the old rows' sake.
        sourceSurface: 'feed',
      },
      { ...details, metadata: { ...(details.metadata ?? {}), surface: 'home-feed' } }
    );
    if (isBatchedShowcaseFeedEventType(eventType)) {
      void enqueueShowcaseFeedEvent(request);
    } else {
      void runtime.api.recordShowcaseFeedEvent(request).catch(() => null);
    }
  }, []);
  useEffect(() => {
    if (!isFocused) void flushShowcaseFeedEvents();
  }, [isFocused]);

  // How long each card was read and how far its inline video played, keyed by
  // delivery (`lib/feed-attention-view-model.ts`).
  const [attention] = useState(() => createFeedAttentionTracker<ShowcaseFeedItem>(
    (item) => item.recommendation?.deliveryId
  ));
  const recordAttention = useCallback((events: FeedAttentionEvent<ShowcaseFeedItem>[]) => {
    for (const event of events) {
      recordFeedEvent(event.target, event.eventType, feedAttentionEventDetails(event));
    }
  }, [recordFeedEvent]);
  // A card's resources (its recipe chip, the unlock sheet its Remix opens) are
  // reported opened once per delivery, through the gate the reel's Details and
  // unlock sheet share: the chip opens the reel on that very card.
  const recordResourceOpen = useCallback((item: ShowcaseFeedItem) => {
    if (resourceOpenGate.pass(item.recommendation?.deliveryId)) recordFeedEvent(item, 'resource_open');
  }, [recordFeedEvent]);
  // Where the cards at qualified visibility sit in the list, as last reported.
  // FlashList reports indexes, and only when they change: a refresh or a
  // removal that puts other posts at the same places says nothing, so the
  // cards on screen are read again from these whenever the data changes.
  const dwellIndexesRef = useRef<number[]>([]);
  // The views of the cards (post view counts, step 3), as the web's Home
  // reports them (`feed`): each card half on screen for a second while Home is
  // in front, read from the dwell's viewable set. A delivered card's impression
  // counts as its view too, but Recent files none and a lane's expired session
  // refuses them (review of #929); the server keeps one a person, post and day.
  const viewIdentityRef = useRef<string | null>(null);
  useEffect(() => {
    viewIdentityRef.current = isAuthLoading ? null : identityUserId;
  });
  // Made after render, as its reports read the identity's ref.
  const viewLooksRef = useRef<PostViewLookSet | null>(null);
  useEffect(() => {
    const looks = createPostViewLookSet({
      onLooked: (postId) => {
        reportPostView({ postId, surface: 'feed', identity: viewIdentityRef.current });
      },
    });
    viewLooksRef.current = looks;
    return () => {
      looks.dispose();
      if (viewLooksRef.current === looks) viewLooksRef.current = null;
    };
  }, []);
  useEffect(() => {
    viewLooksRef.current?.setForeground(isFocused && foreground);
    return () => viewLooksRef.current?.setForeground(false);
  }, [foreground, isFocused]);
  const setViewLookCards = useCallback((visibleCards: HomeFeedCard[]) => {
    viewLooksRef.current?.setOnScreen(visibleCards.flatMap((card) => {
      const postId = viewReportPostId(homeFeedCardViewTarget(card), { viewerIdentity: viewIdentityRef.current });
      return postId ? [postId] : [];
    }));
  }, []);
  // A stretch on screen counts only while Home is in front: focused (search
  // and posts are screens pushed over it), with the app in the foreground.
  // Leaving ends it, and the dwell goes then.
  useEffect(() => {
    recordAttention(attention.setActive(isFocused && foreground, Date.now()));
  }, [attention, foreground, isFocused, recordAttention]);
  useEffect(() => () => recordAttention(attention.setActive(false, Date.now())), [attention, recordAttention]);

  // Tints the dock from the card nearest it, and hands the neutral dock back
  // when this screen blurs so a tab with no media of its own inherits it.
  const reportAmbientMedia = useTabBarAmbientFeed(isFocused);

  const onPlaybackViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: Array<ViewToken<HomeFeedCard>> }) => {
    reportAmbientMedia({ viewableItems });
    feedViewableRef.current = viewableItems
      .filter((token) => token.isViewable && token.item)
      .map((token) => token.item.item);
    dispatchPlaybackCandidates();
    measureShelf();
  }, [dispatchPlaybackCandidates, measureShelf, reportAmbientMedia]);

  const onQualifiedViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: Array<ViewToken<HomeFeedCard>> }) => {
    if (!feedEventRuntimeRef.current.isFocused) return;
    for (const token of viewableItems) {
      if (!token.isViewable || !token.item) continue;
      const item = token.item.item;
      const key = getQualifiedImpressionKey(
        { postId: item.id, recommendation: item.recommendation },
        feedEventRuntimeRef.current.feedSessionId
      );
      if (qualifiedImpressionsRef.current.has(key)) continue;
      qualifiedImpressionsRef.current.add(key);
      recordFeedEvent(item, 'impression', {
        durationMs: SHOWCASE_QUALIFIED_IMPRESSION_VIEWABILITY.minimumViewTime,
        ...(typeof item.recommendation?.position !== 'number' && typeof token.index === 'number'
          ? { position: token.index }
          : {}),
        metadata: {
          visiblePercentThreshold: SHOWCASE_QUALIFIED_IMPRESSION_VIEWABILITY.itemVisiblePercentThreshold,
          qualification: 'viewability',
        },
      });
    }
  }, [recordFeedEvent]);

  const onDwellViewableItemsChanged = useCallback(({ viewableItems }: { viewableItems: Array<ViewToken<HomeFeedCard>> }) => {
    const visible = viewableItems.filter((token) => token.isViewable && token.item);
    dwellIndexesRef.current = visible
      .map((token) => token.index)
      .filter((index): index is number => typeof index === 'number');
    recordAttention(attention.setVisible(visible.map((token) => token.item.item), Date.now()));
    setViewLookCards(visible.map((token) => token.item));
  }, [attention, recordAttention, setViewLookCards]);

  // Built once from the first render's callbacks, which FlashList needs to stay
  // stable. State rather than a ref, which render may not read.
  const [viewabilityConfigCallbackPairs] = useState(() => [
    {
      viewabilityConfig: SHOWCASE_PLAYBACK_VIEWABILITY,
      onViewableItemsChanged: onPlaybackViewableItemsChanged,
    },
    {
      viewabilityConfig: SHOWCASE_QUALIFIED_IMPRESSION_VIEWABILITY,
      onViewableItemsChanged: onQualifiedViewableItemsChanged,
    },
    {
      viewabilityConfig: SHOWCASE_DWELL_VIEWABILITY,
      onViewableItemsChanged: onDwellViewableItemsChanged,
    },
  ]);

  // The lane is keyed by identity, and on a cold start the stored session lands a
  // moment after this screen mounts: a request made before it would be keyed to no
  // identity and repeated once the identity arrives, two fresh ranked sessions on
  // the server (11 of 38 fresh sessions had such a twin, 10-14 to 10-16). The
  // stored session is a local read, so waiting for auth to settle costs nothing.
  const feedQuery = useInfiniteQuery({ ...laneQueryOptions, enabled: !isAuthLoading });

  const feedSession = useMemo(
    () => getShowcaseFeedSessionContext(feedQuery.data?.pages),
    [feedQuery.data?.pages]
  );
  // Written after render, not during it. Its readers all run later: taps, and
  // the impression callback, which waits for a card to stay on screen a second.
  useEffect(() => {
    feedEventRuntimeRef.current = {
      api,
      isFocused,
      feedSessionId: feedSession.feedSessionId,
      algorithmVersion: feedSession.algorithmVersion,
    };
  }, [api, feedSession.algorithmVersion, feedSession.feedSessionId, isFocused]);

  const feedItems = useMemo(() => {
    // A post whose media was found gone for this viewer this launch stays out
    // of every page read afterwards (`lib/gone-feed-media.ts`).
    const flattened = filterGoneFeedMedia(flattenShowcaseFeedPages(feedQuery.data?.pages), identityUserId);
    return user ? flattened : filterAnonymousSessionShowcaseFeedItems(flattened);
  }, [feedQuery.data?.pages, identityUserId, user]);
  const feedPageCount = feedWindowPaginationPosition(feedQuery.data);
  const requestedCommentsPostId = (
    Array.isArray(requestedComments) ? requestedComments[0] : requestedComments
  )?.trim() || null;
  const requestedReplyToId = (
    Array.isArray(requestedReplyTo) ? requestedReplyTo[0] : requestedReplyTo
  )?.trim() || null;

  useEffect(() => {
    if (!requestedCommentsPostId) return;
    const restoreKey = `${requestedCommentsPostId}:${requestedReplyToId ?? ''}`;
    if (restoringCommentContextRef.current === restoreKey) return;
    restoringCommentContextRef.current = restoreKey;

    void (async () => {
      const cached = feedItems.find((item) => item.id === requestedCommentsPostId);
      const target = cached
        ?? (await api.getShowcasePost(requestedCommentsPostId).catch(() => null))?.item
        ?? null;
      if (!target) {
        restoringCommentContextRef.current = null;
        return;
      }
      setCommentsReplyToId(requestedReplyToId);
      setCommentsItem(target);
      router.setParams({ comments: undefined, replyTo: undefined } as never);
    })();
  }, [api, feedItems, requestedCommentsPostId, requestedReplyToId]);

  // Each card's comment control beside the feed, by post: where focus comes
  // back to when the reader closes the thread. A recycled cell's control
  // leaves the map only if it is still the one held for its post.
  const commentControlsRef = useRef(new Map<string, View>());
  const registerCommentControl = useCallback((postId: string, node: View | null) => {
    if (!node) return undefined;
    const controls = commentControlsRef.current;
    controls.set(postId, node);
    return () => {
      if (controls.get(postId) === node) controls.delete(postId);
    };
  }, []);

  const closeComments = (reason: HomeCommentsCloseReason) => {
    const postId = commentsItem?.id ?? null;
    setCommentsReplyToId(null);
    setCommentsItem(null);
    // The reader's own close beside the feed hands focus back to the control
    // that opened the thread. A sign-in asked for from the thread pushes a
    // screen that takes focus; the sheet's closes are as they always were.
    if (!commentsPanel || !postId || reason === 'thread') return;
    const control = commentControlsRef.current.get(postId);
    if (!control) return;
    try {
      AccessibilityInfo.sendAccessibilityEvent(control, 'focus');
    } catch {
      // No screen reader API here (a focused test): the control is still there.
    }
  };

  // Another tab chosen closes the thread beside the feed: Home comes back
  // without it. A screen pushed over Home (a post's page, a profile) leaves
  // the tab chosen, and the thread waits under it.
  const tabSelected = useTabSelected();
  useEffect(() => {
    if (tabSelected || !commentsPanel) return;
    setCommentsReplyToId(null);
    setCommentsItem(null);
  }, [commentsPanel, tabSelected]);

  // The thread's post leaving the feed's data closes it beside the feed:
  // deleted, hidden, its creator blocked. Another lane, a page loaded or a
  // read's answer (a refresh ranks the first page afresh) does not
  // (`homeThreadPostLeftFeed`).
  const feedSnapshot = useMemo(
    () => homeFeedSnapshot(queryKey, feedQuery.isFetching, feedQuery.data?.pages.length, feedItems),
    [feedItems, feedQuery.data?.pages.length, feedQuery.isFetching, queryKey],
  );
  const lastFeedSnapshotRef = useRef<HomeFeedSnapshot | null>(null);
  useEffect(() => {
    const before = lastFeedSnapshotRef.current;
    lastFeedSnapshotRef.current = feedSnapshot;
    if (!commentsPanel || !commentsItem) return;
    if (!homeThreadPostLeftFeed(before, feedSnapshot, commentsItem.id)) return;
    setCommentsReplyToId(null);
    setCommentsItem(null);
  }, [commentsItem, commentsPanel, feedSnapshot]);

  // With the viewer's id, so their own recipe reads "Your recipe" (`homeRecipeChip`).
  const cards = useMemo(() => buildHomeFeedCards(feedItems, undefined, user?.id ?? null), [feedItems, user?.id]);
  useEffect(() => {
    const visibleCards = dwellIndexesRef.current
      .map((index) => cards[index])
      .filter((card): card is HomeFeedCard => Boolean(card));
    recordAttention(attention.setVisible(visibleCards.map((card) => card.item), Date.now()));
    setViewLookCards(visibleCards);
  }, [attention, cards, recordAttention, setViewLookCards]);
  useEffect(() => {
    feedItemsRef.current = cards.map((card) => card.item);
    dispatchPlaybackItems();
  }, [cards, dispatchPlaybackItems]);
  // FlashList reports viewability by index, not by post: new posts landing on
  // the indices already on screen (a refresh, the network page replacing the
  // one restored at launch, a removed post) report nothing. Their impressions
  // would wait, and the election would hold a post that has gone, until the
  // next scroll. Recomputing reports the posts now there; a delivery already
  // impressed is not sent again (`qualifiedImpressionsRef`).
  useEffect(() => {
    if (cards.length) feedRef.current?.recomputeViewableItems();
  }, [cards]);
  const hasItems = cards.length > 0;
  const isFirstLoad = feedQuery.isLoading && !hasItems;
  // A lane reports its size several times as its first page lands, and each
  // report is a chance to put the reader back where the swap left them. The
  // rule holds out for a content tall enough to stand at, so the restore is
  // not spent on the skeleton (`lib/home-lane-swap-scroll.ts`).
  const onFeedContentSizeChange = useCallback((width: number, height: number) => {
    keepScrollWithinContent(width, height);
    const restore = homeLaneSwapRestoreOffset({
      target: laneRestoreRef.current,
      contentHeight: height,
      viewportHeight: feedRef.current?.getWindowSize?.().height ?? 0,
      laneSettled: !isFirstLoad,
    });
    if (restore === null) return;
    laneRestoreRef.current = null;
    feedRef.current?.scrollToOffset({ offset: restore, animated: false });
  }, [isFirstLoad, keepScrollWithinContent]);
  // Reported from the commit that first holds real posts, a frame or so before
  // they are drawn. FlashList's onLoad cannot stand in: it fires once, and on a
  // cold start that is for the empty list it draws while the page loads.
  const feedMilestone = hasItems
    ? 'home-content'
    : feedQuery.isError || feedQuery.isSuccess ? 'home-empty-or-error' : null;
  // Posts drawn from the page the last launch saved, or from this launch's own
  // request. The interactive mark carries which, so the two can be told apart.
  const feedSource = isPersistedHomeFeedData(feedQuery.dataUpdatedAt) ? 'persisted' : 'network';
  // The read this launch owes the saved page replaces it only while nobody has
  // touched Home. Once the reader has, the saved page's posts stay where they
  // are and the new ranking lands under them (`lib/launch-feed-refresh.ts`).
  const launchRefreshOut = isLaunchRefreshOut(feedQuery);
  const keepSavedPageAtTouch = () => {
    if (launchRefreshOut) keepRestoredPage(queryKey);
  };
  useEffect(() => {
    // Held until auth settles. Before then the lane on screen is the signed-out
    // one, under StartupCoordinator's cover, and a returning member's own lane
    // replaces it in the same commit that lifts the cover.
    if (!feedMilestone || isAuthLoading) return;
    reportStartupMilestone({
      milestone: feedMilestone,
      pathname: '/',
      details: feedMilestone === 'home-content' ? { feedSource } : undefined,
    });
  }, [feedMilestone, feedSource, isAuthLoading]);
  // Saves the lane a cold start lands on, once auth has settled whose lane it
  // is, so the next launch can draw it before the network answers. The other
  // lanes are a tap away and not worth the storage.
  useEffect(() => {
    if (isAuthLoading || activeChipId !== PERSISTED_HOME_FEED_CHIP_ID || !feedQuery.isSuccess) return;
    schedulePersistHomeFeed(queryClient, identityUserId);
  }, [activeChipId, feedQuery.dataUpdatedAt, feedQuery.isSuccess, identityUserId, isAuthLoading, queryClient]);
  // Explore's first page, ranked ahead once this page has landed and the app
  // is idle, with nothing written until Explore draws it
  // (`lib/explore-read-ahead.ts`). This runs again as Home refetches or comes
  // back into view, but the module asks once per identity per launch: these
  // reruns only matter for an identity that arrived since (a sign-in).
  useEffect(() => {
    if (isAuthLoading || !isFocused || !feedQuery.isSuccess || !identityUserId) return;
    return scheduleExploreReadAhead(() => {
      startExploreReadAhead({ api, identityUserId, queryClient });
    });
  }, [api, feedQuery.dataUpdatedAt, feedQuery.isSuccess, identityUserId, isAuthLoading, isFocused, queryClient]);
  // A save still waiting when home unmounts is dropped. An error boundary that
  // replaces home unmounts it too, and a page that failed to draw must not be
  // the one the next launch restores.
  useEffect(() => cancelScheduledPersistHomeFeed, []);
  // Bound to the viewer's own pull, never to an incidental refetch. On iOS,
  // `refreshing` flipping true without a drag behind it runs
  // RCTRefreshControl.beginRefreshingProgrammatically, which shifts the scroll
  // view down by the control's height from wherever it currently sits — and the
  // matching end only restores that offset when the list is already at the top.
  // Anywhere else the shift is kept, so every background refetch left the feed
  // permanently pushed down by another notch.
  const [pullRefreshing, setPullRefreshing] = useState(false);
  // The "New posts" tap's own refresh: the refresh book shows for it where the
  // pill was, with the control left out of it.
  const [pillRefreshing, setPillRefreshing] = useState(false);
  // "New posts" (product decision D2): a ranked lane is never refetched under
  // the reader on a return to the app. Back five minutes or more after the lane
  // was fetched, the server is asked whether it has a newer post, and the pill
  // offers the refresh; nothing is fetched into the lane before the tap. Recent
  // is unranked and keeps its own refetch.
  const newestHeld = newestFeedPostIn(feedQuery.data);
  const newPosts = useNewPostsProbe({
    api,
    category: newPostsProbeCategory(activeChip.filters.category),
    enabled: isFocused && activeChip.filters.sort !== 'recent',
    laneFetchedAt: feedQuery.dataUpdatedAt,
    newestKnownPublishedAt: newestHeld.publishedAt,
    newestKnownPostId: newestHeld.postId,
  });

  const { toggleSave } = useShowcaseSaveMutation();

  // The same count the tab bar's ring shows, from the shared in-flight check.
  // Home's own query counted a status that does not exist ('starting'), left
  // out 'pending', and re-read the library every minute while nothing ran.
  const activeGenerationCount = useActiveGenerationCount();

  // Home's "Make this" shelf. Keyed by identity: a member's answer carries
  // their own offers, a guest's or a signed-out one the creations alone, and a
  // guest asks with its token too, so what it took out of the feed stays off
  // the shelf. No placeholder from another identity: even its creations were
  // filtered by someone else's choices. The row keeps its height on bones meanwhile.
  const shelfQuery = useQuery({
    queryKey: ['home-shelf', identityUserId ?? 'signed-out'],
    queryFn: () => api.getHomeShelf(),
    enabled: !isAuthLoading,
    staleTime: 5 * 60 * 1000,
  });
  const shelfItems = useMemo(() => readHomeShelfItems(shelfQuery.data), [shelfQuery.data]);
  // Saved for the next launch under the identity it was asked for, after each
  // fetch and each card taken off (lib/persisted-home-shelf). A save still
  // waiting is dropped when the identity changes or Home unmounts: a sign-out
  // clears the copy, and a save armed under the member must not write it back.
  useEffect(() => {
    if (isAuthLoading || !shelfQuery.isSuccess) return;
    schedulePersistHomeShelf(queryClient, identityUserId);
    return cancelScheduledPersistHomeShelf;
  }, [identityUserId, isAuthLoading, queryClient, shelfQuery.dataUpdatedAt, shelfQuery.isSuccess]);

  // A page can land inside the gate's cooldown with the lane still within its
  // runway (`HOME_LANE_NEXT_PAGE_RUNWAY_SCREENS`):
  // FlashList asks as it lands, is refused, and asks no more until its data
  // changes. A request refused only for the cooldown is asked again as it ends.
  const requestNextPage = () => {
    cancelAskAgain();
    if (!isFocused) return;
    const now = Date.now();
    const wait = nextFeedPageRequestDelay({
      cooldownMs: LOAD_MORE_COOLDOWN_MS,
      hasNextPage: feedQuery.hasNextPage,
      isBusy: feedQuery.isFetching,
      isRequestInFlight: loadingMoreRef.current,
      lastRequestedAt: lastLoadMoreAtRef.current,
      lastRequestedPageCount: lastLoadMorePageCountRef.current,
      now,
      pageCount: feedPageCount,
    });
    if (wait === null) return;
    if (wait > 0) {
      askAgainIn(wait);
      return;
    }

    loadingMoreRef.current = true;
    lastLoadMoreAtRef.current = now;
    lastLoadMorePageCountRef.current = feedPageCount;
    void feedQuery.fetchNextPage().finally(() => {
      loadingMoreRef.current = false;
    });
  };
  useEffect(() => {
    requestNextPageRef.current = requestNextPage;
  });

  const requestPreviousPage = () => {
    if (!isFocused || !feedQuery.hasPreviousPage || feedQuery.isFetching || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    void feedQuery.fetchPreviousPage().then((result) => {
      if (!result.isFetchPreviousPageError) lastLoadMorePageCountRef.current = null;
    }).finally(() => { loadingMoreRef.current = false; });
  };

  const retryNextPage = () => {
    lastLoadMorePageCountRef.current = null;
    lastLoadMoreAtRef.current = 0;
    requestNextPage();
  };

  // The lane cut back to its first page and fetched again: what a pull to
  // refresh and the "New posts" pill both do.
  // Trimmed, reset and asked again in one tick, so the lane is busy from the
  // tap and no page of the old session can be asked meanwhile. A ranked page
  // one waits for the queued impressions inside its own read
  // (`showcaseFeedLaneQueryOptions`), as a lane switch's does.
  // The reader asked, so the first page is ranked afresh, one refresh at a
  // time (`runLaneRefresh` in lib/feed-fresh-ranking.ts).
  const laneRefreshRef = useRef<LaneRefreshInFlight['current']>(null);
  const refreshFirstPage = () => runLaneRefresh(laneRefreshRef, {
    filters: activeChip.filters,
    identityUserId,
    lanePages: feedQuery.data?.pages.length ?? 0,
    start: () => {
      lastLoadMorePageCountRef.current = null;
      lastLoadMoreAtRef.current = 0;
      cancelAskAgain();
      queryClient.setQueryData<InfiniteData<ShowcaseFeedResponse>>(queryKey, (current) => {
        if (!current?.pages.length) return current;
        return { pages: current.pages.slice(0, 1), pageParams: [{ offset: 0 }] };
      });
      return feedQuery.refetch();
    },
  });

  const handleRefresh = () => {
    haptic.light();
    setPullRefreshing(true);
    void shelfQuery.refetch();
    void refreshFirstPage().finally(() => setPullRefreshing(false));
  };

  // The pill's tap lands the reader on the lane's top and refreshes it there.
  // `pullRefreshing` stays out of it: no pull is behind this refresh, and a
  // control engaged without one shifts the list (see above).
  const showNewPosts = () => {
    haptic.light();
    newPosts.dismiss();
    feedRef.current?.scrollToOffset({ offset: 0, animated: false });
    setPillRefreshing(true);
    void refreshFirstPage().finally(() => setPillRefreshing(false));
  };

  // The pull to refresh, the book coming down with it (components/refresh-book.tsx).
  const pull = useBookPull({ refreshing: pullRefreshing, onRefresh: handleRefresh, contentTop: topInset, androidRestTop: newPostsPillTop });
  const attachPullScroll = pull.attachScroll;
  const attachFeed = useCallback((list: FlashListRef<HomeFeedCard> | null) => {
    feedRef.current = list;
    attachPullScroll(list?.getNativeScrollRef?.());
  }, [attachPullScroll]);

  const selectChip = (chipId: HomeFeedChipId) => {
    if (chipId === activeChipId) return;
    qualifiedImpressionsRef.current.clear();
    // The lane's list is replaced: its cards leave view here.
    dwellIndexesRef.current = [];
    recordAttention(attention.setVisible([], Date.now()));
    lastLoadMorePageCountRef.current = null;
    lastLoadMoreAtRef.current = 0;
    cancelAskAgain();
    feedViewableRef.current = [];
    // The lane's cards leave the election with them. The shelf's clips do not:
    // they sit above the filters and are nothing to do with which lane is being
    // read. A reset would publish an empty election, stop them, and the
    // re-election a frame later would start the same clips again from their
    // first second — which is what a swap used to do to the one that played.
    // So with the shelf up, the election is re-run on the shelf's cards alone
    // (the lane's are gone) rather than cleared.
    if (shelfInViewRef.current && shelfCandidatesRef.current.length) {
      dispatchPlaybackCandidates();
    } else {
      playbackController.dispatch({ type: 'reset' });
    }
    // Where the next lane opens: where the reader stands, never deeper than
    // the filter row, so the row does not move under the finger that pressed
    // it. The list is not remounted, so this takes effect in this frame and
    // the swap shows no intermediate position.
    const target = homeLaneSwapScrollOffset({
      offset: feedRef.current?.getAbsoluteLastScrollOffset?.() ?? 0,
      // The row's own `y` inside the header, which is also the offset that
      // brings it to rest just under the top scrim. Adding `topInset` would
      // be the offset that takes it to the very top of the window, under the
      // scrim where it is at its strongest, over the row the reader is using.
      chipsTop: chipsTopRef.current,
    });
    feedRef.current?.scrollToOffset({ offset: target, animated: false });
    // A lane with nothing cached draws its skeleton, and a list cannot hold an
    // offset its content has no room for. The skeleton is given the room
    // (`minHeight` below), and this is the second chance either way.
    laneRestoreRef.current = target || null;
    setActiveChipId(chipId);
  };

  const openPost = (item: ShowcaseFeedItem, zoom: AppleZoomOpen | null = null, initialPage?: 'details', initialSection?: PostDetailsSection) => {
    // The reel reads this very delivery from the lane and files its dwell as
    // the reader leaves the post. The server keeps a delivery's first dwell,
    // which would otherwise be the card's seconds before the tap, filed as
    // Home blurs.
    attention.handOff(item);
    openedPostRef.current = openedPostTap(item);
    queryClient.setQueryData<ShowcasePostResponse>(createShowcasePostQueryKey(item.id, user?.id), {
      success: true,
      item,
    });
    router.push(immersiveViewerHref({
      source: 'showcase-feed',
      initialId: item.id,
      initialPage,
      initialSection,
      feedSessionId: feedSession.feedSessionId,
      algorithmVersion: item.recommendation?.algorithmVersion ?? feedSession.algorithmVersion,
      // The reel reads this chip's lane and pages on through it, rather than a
      // For You session of its own.
      lane: serializeShowcaseFeedLane(activeChip.filters),
      zoom,
    }) as never);
  };

  /**
   * The immersive viewer is the showcase reel — a vertical swipe there pages
   * through other showcase posts — so a written post opens its own screen
   * rather than being dropped into a reel of other people's media.
   */
  const openCard = (card: HomeFeedCard, options: { comments?: boolean; initialPage?: 'details'; initialSection?: PostDetailsSection; zoom?: AppleZoomOpen | null; recordOpen?: boolean } = {}) => {
    // Every way into the post is an `open` but the recipe chip, which reports
    // its resources opening instead (`resource_open`, as the web defines it).
    if (options.recordOpen !== false) recordFeedEvent(card.item, 'open');
    if (getHomeFeedCardOpenTarget(card) === 'post') {
      // Seeded so the post screen paints from cache instead of refetching.
      queryClient.setQueryData<ShowcasePostResponse>(
        createShowcasePostQueryKey(card.item.id, user?.id),
        { success: true, item: card.item }
      );
      router.push(textPostViewerHref({
        comments: options.comments,
        // Comments written on the post's screen are credited to this delivery.
        deliveryId: card.item.recommendation?.deliveryId,
        // The note's own page already prints its text in full, so only the
        // recipe chip goes on to Details, where the recipe is (B-F6).
        ...(options.initialSection === 'resources' ? { initialPage: 'details' as const, initialSection: 'resources' as const } : {}),
        postId: card.item.id,
      }) as never);
      return;
    }
    openPost(card.item, options.zoom ?? null, options.initialPage, options.initialSection);
  };

  const openCreator = (item: ShowcaseFeedItem) => {
    const username = item.creator.username?.trim();
    if (!username) return;
    router.push(`/creators/${encodeURIComponent(username)}` as never);
  };

  const shareItem = async (item: ShowcaseFeedItem) => {
    const url = buildShareUrl(env.siteUrl, `/showcase/${item.id}`, 'feed');
    // A dismissed share sheet is not an error worth surfacing. `.catch` rather
    // than try…catch, which React Compiler cannot compile around the check below.
    const result = await Share.share(shareLinkContent({ title: item.title, url }, Platform.OS)).catch(() => null);
    // Android's share intent cannot report a dismissal (it answers "shared" either way), so only iOS counts a share.
    if (Platform.OS !== 'ios' || result?.action !== Share.sharedAction) return;
    void api.shareShowcasePost(item.id, { sourceSurface: 'feed' }).catch(() => null);
    recordFeedEvent(item, 'share');
  };

  const remixItem = (item: ShowcaseFeedItem, options: { unlocked?: boolean; generationId?: string } = {}) => {
    if (!user) {
      // The post page is where the Remix button lives, so land them on it
      // rather than the tab root they started from.
      openSignUpSheet(router, `/post/${item.id}`);
      return;
    }
    // Straight after the unlock sheet the loaded post still reads as locked;
    // it catches up on the refetch, so its answer is not asked a second time.
    const access = options.unlocked ? 'open' : getShowcaseRemixAccess(item);
    const openUnlockSheet = () => {
      // The sheet offers the post's unlock: its resources, opened.
      recordResourceOpen(item);
      setUnlockRemixItem(item);
      setUnlockRemixOpen(true);
    };
    if (access === 'paid-unlock') {
      // Credits are never spent by a tap in the feed. The sheet names the
      // price, and carries on into the editor once it is paid.
      openUnlockSheet();
      return;
    }
    // Read as the reel reads the post, so the creator opens as it does from the reel: the
    // same tool and prompt, and the row naming the source.
    // Of a post of several creations, the one the card had in view stands as the post's own.
    const creationMedia = options.generationId
      ? item.mediaItems?.find((media) => media.creation?.generationId === options.generationId) ?? null
      : null;
    const remixed = immersiveItemForCreation(buildImmersiveShowcaseItems('showcase-feed', [item])[0], creationMedia);
    // The creator opens now, on the link the start is expected to answer with, and the
    // answer then carries it on, sends it to its own link or closes it (`launchShowcaseRemix`).
    const remixLaunch = launchShowcaseRemix({ api, item: remixed, navigate: (href) => router.push(href as never) });
    const startRemix = async () => {
      const started = await startShowcaseRemix({
        api,
        postId: item.id,
        generationId: creationMedia?.creation?.generationId ?? null,
        claimFreeUnlock: access === 'free-unlock',
        onSourceReadable: remixLaunch.sourceReadable,
      });
      if (started.kind === 'unlock-required') {
        // This page was loaded before the creator put remix behind an unlock.
        if (item.asset) {
          // The sheet is this screen's, so it waits for the creator to be gone.
          await remixLaunch.close();
          openUnlockSheet();
          return;
        }
        void remixLaunch.close();
        // The lanes' copy of this one post is brought up to date, so its card
        // offers the recipe. Reading the lanes again for it re-ranked every
        // loaded page under the reader (`showcase-feed-lane-refresh.ts`).
        void api.getShowcasePost(item.id)
          .then((response) => {
            if (response?.item) applyShowcaseFeedLaneChange(queryClient, { refreshedPost: response.item });
          })
          .catch(() => null);
        showMessageDialog({
          title: 'Unlock needed',
          message: 'The creator has put this remix behind a recipe. Open the post to get it.',
        });
        return;
      }
      if (started.claimedFreeUnlock && item.asset) {
        // Not awaited: the editor opens now, and the feed learns that this
        // viewer holds the unlock behind it.
        void refreshUnlockedBundleCaches(queryClient, {
          postId: item.asset.postId || item.id,
          resourceId: item.asset.id,
        });
        // The recipe is theirs now, said as every unlock is (B-F9).
        announceRecipeUnlocked();
      }
      const result = started.response;
      recordFeedEvent(item, 'remix_start');
      const href = showcaseRemixCreateHref(remixed, result);
      if (href) {
        remixLaunch.land(href);
      } else if (result.redirectTo) {
        void remixLaunch.close();
        const webUrl = `${env.siteUrl}${result.redirectTo}`;
        void showConfirmDialog({
          title: REMIX_NEEDS_WEB_TITLE,
          message: REMIX_NEEDS_WEB_BODY,
          cancelLabel: 'Not now',
          confirmLabel: 'Open web',
        }).then((openWeb) => {
          if (openWeb) void Linking.openURL(webUrl);
        });
      } else {
        void remixLaunch.close();
        haptic.error();
        showMessageDialog({
          title: 'Could not start remix',
          message: 'This post cannot be opened in the creator tools right now.',
        });
      }
    };
    setRemixingItemId(item.id);
    // `.catch` and `.finally` rather than try…finally, which React Compiler
    // cannot compile.
    void startRemix()
      .catch((error) => {
        void remixLaunch.close();
        haptic.error();
        showErrorDialog('Could not start remix', error);
      })
      .finally(() => setRemixingItemId(null));
  };

  const dismissUndoNotice = (id: string) => setUndoNotice((current) => (current?.id === id ? null : current));

  // A card's picture would not load. When its media is gone for this viewer
  // (the post archived, made private, hidden or deleted since its page was
  // read), the card leaves every lane and the shelf quietly, as a feed drops a
  // post that is no longer there, and the media is remembered for this viewer
  // for the launch. Anything else leaves the card and the frame's Retry as they
  // are (`lib/gone-feed-media.ts`). No Undo and no event: the reader chose nothing.
  const removeCardWithGoneMedia = (item: ShowcaseFeedItem, mediaItem: ShowcaseMediaItem) => {
    // The viewer and lanes the question is asked for: an answer that comes back
    // after a sign-in or sign-out is theirs, not the next viewer's.
    const viewerId = identityUserId;
    const lanesKey = viewerFeedQueryKey;
    void checkFeedMediaAvailability(mediaItem.url, {
      apiBaseUrl: env.apiBaseUrl,
      storageBaseUrl: env.supabaseUrl,
      accessToken: mediaAccessToken,
    }).then((availability) => {
      if (availability !== 'gone') return;
      rememberGoneFeedMedia(mediaItem.url, viewerId);
      // Each lane keeps the time it was read. A removal is no fetch, and a lane
      // marked fresh would skip the refetch it is owed: the page restored at
      // launch, waiting for auth to settle, and the "New posts" offer.
      for (const [laneKey] of queryClient.getQueriesData<InfiniteData<ShowcaseFeedResponse>>({ queryKey: lanesKey })) {
        queryClient.setQueryData<InfiniteData<ShowcaseFeedResponse>>(
          laneKey,
          (current) => removeShowcaseFeedItemsFromInfiniteData(current, { postId: item.id }),
          { updatedAt: queryClient.getQueryState(laneKey)?.dataUpdatedAt },
        );
      }
      takeOffHomeShelf(queryClient, { postId: item.id });
    });
  };

  const applyFeedFeedback = (item: ShowcaseFeedItem | null, eventType: ShowcaseFeedFeedbackType) => {
    if (!item) return;
    if (eventType === 'hide_creator' && (!item.creator.id || item.creator.id === user?.id)) return;

    const target = eventType === 'hide_creator' ? { creatorId: item.creator.id } : { postId: item.id };
    const feedbackTarget: ShowcaseFeedFeedbackTarget = { ...target, feedbackType: eventType };
    const cachedFeeds = queryClient.getQueriesData<InfiniteData<ShowcaseFeedResponse>>({
      queryKey: viewerFeedQueryKey,
    });
    // Where each post sat in each lane, read before the removal: Undo puts it
    // back at the index it left (product decision D7).
    const positions = cachedFeeds.map(([cachedQueryKey, cachedData]) => (
      [cachedQueryKey, findShowcaseFeedItemPositions(cachedData, target)] as const
    ));

    if (!user) rememberAnonymousShowcaseFeedRemoval(target);

    setFeedbackItem(null);
    queryClient.setQueriesData<InfiniteData<ShowcaseFeedResponse>>(
      { queryKey: viewerFeedQueryKey },
      (current) => removeShowcaseFeedItemsFromInfiniteData(current, target)
    );
    takeOffHomeShelf(queryClient, target);

    const runtime = feedEventRuntimeRef.current;
    const request = buildShowcaseFeedEventRequest(
      { postId: item.id, recommendation: item.recommendation },
      eventType,
      {
        feedSessionId: runtime.feedSessionId,
        algorithmVersion: item.recommendation?.algorithmVersion ?? runtime.algorithmVersion,
        sourceSurface: 'feed',
      },
      { metadata: { surface: 'home-feed' } }
    );

    // Set once the choice itself has failed and its post is back: an Undo
    // waiting on it then has nothing left to say.
    const outcome = { failed: false };
    // Tracked so an Undo waits for this request, and announced by the notice
    // below rather than on success (VoiceOver would say the choice twice).
    void trackFeedFeedbackRequest(feedbackTarget, runtime.api.recordShowcaseFeedEvent(request))
      .catch(() => {
        outcome.failed = true;
        dismissUndoNotice(request.clientEventId);
        if (!user) forgetAnonymousShowcaseFeedRemoval(target);
        cachedFeeds.forEach(([cachedQueryKey, cachedData]) => {
          queryClient.setQueryData(cachedQueryKey, cachedData);
        });
        haptic.error();
        showMessageDialog({
          title: 'Couldn’t update your feed',
          message: 'The post was restored. Check your connection and try again.',
        });
      });

    setUndoNotice({
      id: request.clientEventId,
      message: feedFeedbackUndoMessage(eventType),
      // The post comes back only once the server has taken the choice back; a
      // device with no session takes back its own memory of it instead.
      onUndo: () => {
        void undoFeedFeedback(api, feedbackTarget, { hasSession: Boolean(identityUserId) })
          .then(() => {
            positions.forEach(([cachedQueryKey, lanePositions]) => {
              if (!lanePositions.length) return;
              queryClient.setQueryData<InfiniteData<ShowcaseFeedResponse>>(
                cachedQueryKey,
                (current) => restoreShowcaseFeedItemsToInfiniteData(current, lanePositions)
              );
            });
          })
          .catch(() => {
            if (outcome.failed) return;
            haptic.error();
            showMessageDialog({
              title: 'Couldn’t undo',
              message: eventType === 'hide_creator'
                ? 'The creator is still hidden. Check your connection and try again.'
                : 'The post is still hidden. Check your connection and try again.',
            });
          });
      },
    });
  };

  const requireModerationSignIn = () => {
    if (user) return true;
    setFeedbackItem(null);
    router.push({ pathname: '/auth', params: { returnTo: '/(tabs)/index' } } as never);
    return false;
  };

  const reportFeedbackContent = (item: ShowcaseFeedItem | null) => {
    if (!item || !requireModerationSignIn()) return;
    setFeedbackItem(null);
    void showConfirmDialog({
      title: 'Report content?',
      message: 'Magic Booklet will send this post to the moderation team for a safety review.',
      confirmLabel: 'Report content',
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      // The card's delivery, so the ranker hears the report. Built outside the try: React Compiler skips a
      // component with a conditional inside a try/catch.
      const deliveryId = item.recommendation?.deliveryId;
      const report = {
        reason: 'unsafe_content' as const,
        details: 'Reported from the mobile home feed.',
        ...(deliveryId ? { deliveryId } : {}),
      };
      try {
        await api.reportPost(item.id, report);
        queryClient.setQueriesData<InfiniteData<ShowcaseFeedResponse>>(
          { queryKey: viewerFeedQueryKey },
          (current) => removeShowcaseFeedItemsFromInfiniteData(current, { postId: item.id })
        );
        takeOffHomeShelf(queryClient, { postId: item.id });
        void AccessibilityInfo.announceForAccessibility('Content reported and removed from your feed.');
      } catch (error) {
        haptic.error();
        showErrorDialog('Could not report content', error);
      }
    });
  };

  const reportFeedbackUser = (item: ShowcaseFeedItem | null) => {
    if (!item?.creator.id || !requireModerationSignIn()) return;
    const creatorId = item.creator.id;
    setFeedbackItem(null);
    void showConfirmDialog({
      title: 'Report this creator?',
      message: 'Our moderation team will review their recent activity.',
      confirmLabel: 'Report user',
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      try {
        await api.reportUser(creatorId, { reason: 'harassment', sourceSurface: 'showcase' });
        void AccessibilityInfo.announceForAccessibility('Creator reported.');
      } catch (error) {
        haptic.error();
        showErrorDialog('Could not report user', error);
      }
    });
  };

  const blockFeedbackUser = (item: ShowcaseFeedItem | null) => {
    if (!item?.creator.id || !requireModerationSignIn()) return;
    const creatorId = item.creator.id;
    setFeedbackItem(null);
    void showConfirmDialog({
      title: 'Block this creator?',
      message: 'You will stop seeing their posts and neither of you can follow the other.',
      confirmLabel: 'Block',
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      try {
        await api.blockUser(creatorId);
        queryClient.setQueriesData<InfiniteData<ShowcaseFeedResponse>>(
          { queryKey: viewerFeedQueryKey },
          (current) => removeBlockedCreatorFromInfiniteData(current, creatorId)
        );
        takeOffHomeShelf(queryClient, { creatorId });
        void AccessibilityInfo.announceForAccessibility('Creator blocked.');
      } catch (error) {
        haptic.error();
        showErrorDialog('Could not block user', error);
      }
    });
  };

  // The menu each card's ⋮ opens (`lib/native-menu.ts`), acting on that card's
  // post. `FeedFeedbackSheet` below is the fallback for a build without native
  // menus, and acts on the post whose ⋮ opened it.
  const feedbackMenu = (item: ShowcaseFeedItem): NativeMenuModel => buildFeedFeedbackMenu({
    creator: item.creator,
    canHideCreator: canHideFeedCreator(item.creator.id, user?.id),
    viewerIsOwner: isOwnFeedPost(item.creator.id, user?.id),
    viewerKind: user ? 'member' : 'guest',
    onNotInterested: () => applyFeedFeedback(item, 'not_interested'),
    onHideCreator: () => applyFeedFeedback(item, 'hide_creator'),
    onReportContent: () => reportFeedbackContent(item),
    onReportUser: () => reportFeedbackUser(item),
    onBlockUser: () => blockFeedbackUser(item),
  });

  // The unlock sheet reads a post the way the reel lists it.
  const unlockRemixSheetItem = unlockRemixItem
    ? buildImmersiveShowcaseItems('showcase-feed', [unlockRemixItem])[0] ?? null
    : null;

  // Memoized by React Compiler on everything it reads. The hand-written
  // useCallback it replaces left out the handlers below, so a card could keep
  // calling an old `remixItem` (and the `user` inside it) until a listed value
  // happened to change.
  const renderCard: ListRenderItem<HomeFeedCard> = ({ item: card, index }) => (
    <Reveal index={index} enabled={index < FEED_REVEAL_COUNT} style={{ paddingLeft: columnPaddingLeft, paddingRight: columnPaddingRight }}>
      <HomeFeedCardView
        card={card}
        contentWidth={contentWidth}
        mediaMaxHeight={mediaMaxHeight}
        onOpen={(zoom) => openCard(card, { zoom })}
        onReadMore={() => openCard(card, {
          initialPage: 'details',
          initialSection: feedReadMoreSection(card.bodyText, card.item),
        })}
        onFeedbackOpen={() => setFeedbackItem(card.item)}
        feedbackMenu={feedbackMenu(card.item)}
        onCreatorOpen={() => openCreator(card.item)}
        onSave={() => toggleSave({
          postId: card.id,
          isSaved: card.isSaved,
          saveCount: card.item.saveCount,
          // The ranker hears the save as the reel reports its own.
          onSaved: (isSaved) => recordFeedEvent(card.item, isSaved ? 'save' : 'unsave'),
        })}
        onComments={() => {
          // Beside the feed the control is a toggle: its own post's thread
          // closes (focus is on the control already), another post's swaps in,
          // and a written post's opens there too, beside the post.
          if (commentsPanel) {
            setCommentsReplyToId(null);
            setCommentsItem(openThreadId === card.item.id ? null : card.item);
            return;
          }
          if (getHomeFeedCardOpenTarget(card) === 'post') {
            openCard(card, { comments: true });
            return;
          }
          setCommentsReplyToId(null);
          setCommentsItem(card.item);
        }}
        commentsOpen={commentsPanel ? openThreadId === card.item.id : undefined}
        onCommentControlRef={commentsPanel ? (node) => registerCommentControl(card.item.id, node) : undefined}
        onRemix={(generationId) => void remixItem(card.item, generationId ? { generationId } : {})}
        remixLoading={remixingItemId === card.item.id}
        // A project's shots lead its Details.
        onOpenShots={() => openCard(card, { initialPage: 'details' })}
        onShare={() => void shareItem(card.item)}
        onAssetPress={() => {
          recordResourceOpen(card.item);
          // Details leads with the recipe the chip names, as search opens it (B-F6).
          openCard(card, { initialPage: 'details', initialSection: 'resources', recordOpen: false });
        }}
        onVideoProgress={(progress, durationMs) => (
          recordAttention(attention.recordProgress(card.item, progress, durationMs))
        )}
        onMediaUnavailable={(mediaItem) => removeCardWithGoneMedia(card.item, mediaItem)}
      />
    </Reveal>
  );

  // What the list ends on: the next page's spinner, its Retry, or the lane's end.
  const feedFooter = feedQuery.isFetchingNextPage ? (
    <View style={{ paddingVertical: 20, alignItems: 'center' }}>
      <ActivityIndicator color={theme.colors.faint} />
    </View>
  ) : feedQuery.isFetchNextPageError ? (
    <FeedLoadMoreErrorFooter onRetry={retryNextPage} />
  ) : hasItems && !isFirstLoad && !pullRefreshing && feedQuery.hasNextPage === false ? (
    // A ranked lane stops at 60 posts; the list used to just end.
    <FeedEndFooter
      message={activeChipId === 'for-you' ? "You're all caught up." : `You've reached the end of ${activeChip.label}.`}
    />
  ) : null;

  return (
    // Tiles on this screen are what the reel grows out of and returns to.
    <FeedVideoActivationContext.Provider value={activationStore}>
    <MediaZoomSurface>
    <View style={{ flex: 1, backgroundColor: theme.colors.background }} onTouchStart={keepSavedPageAtTouch}>
      <BookPullArea pull={pull}>
      <FlashList
        // With the thread beside the feed its composer can hold the keyboard
        // while the feed is in reach: a tap on a card, a chip or another post's
        // comments acts, where the list would take it to put the keyboard away
        // (and would hold a touch on a player's controls, mobile-runtime.md).
        // A tap on the feed's own ground still puts it away. Elsewhere the feed
        // is under a sheet's scrim or holds no field: as it always was.
        keyboardShouldPersistTaps={commentsBeside ? 'handled' : 'never'}
        // Deliberately not keyed by the lane. Remounting the list gave each
        // lane a true native origin (c9ed4a46a), but it threw away the header
        // with it: the shelf above the filters is a way into the creators, not
        // feed content, and it was rebuilt — scrolled back to its first card,
        // its cycle restarted — every time a filter was pressed. Worse, the
        // new list painted at the top with an empty feed before anything could
        // put the reader back, which is the flicker a swap used to show.
        //
        // What that remount was for is done here instead, and said out loud:
        // `selectChip` puts the list at the offset the next lane opens at
        // rather than leaving it on the last one's (`lib/home-lane-swap-scroll.ts`).
        ref={attachFeed}
        data={cards}
        keyExtractor={(card) => card.id}
        renderItem={renderCard}
        getItemType={(card) => card.previewKind}
        drawDistance={SHOWCASE_DRAW_DISTANCE}
        maintainVisibleContentPosition={{ disabled: activeChip.filters.sort !== 'recent' }}
        onContentSizeChange={onFeedContentSizeChange}
        onStartReached={requestPreviousPage}
        onStartReachedThreshold={0.25}
        onEndReached={requestNextPage}
        // A third of a screen: every page the server hands out marks its posts
        // served, so a page read early would count against posts never seen
        // (`HOME_LANE_NEXT_PAGE_RUNWAY_SCREENS`).
        onEndReachedThreshold={HOME_LANE_NEXT_PAGE_RUNWAY_SCREENS}
        refreshControl={pull.refreshControl}
        showsVerticalScrollIndicator={false}
        onScrollBeginDrag={() => {
          // The reader has taken the list: wherever a pending swap meant to
          // put them is no longer where they want to be, and a lane's first
          // page landing a moment later must not pull them back to it.
          laneRestoreRef.current = null;
          playbackController.dispatch({ type: 'dragBegin' });
        }}
        onScrollEndDrag={(event) => {
          measureShelf();
          playbackController.dispatch({ type: 'dragEnd', velocityY: event.nativeEvent.velocity?.y });
        }}
        onMomentumScrollBegin={() => playbackController.dispatch({ type: 'momentumBegin' })}
        onMomentumScrollEnd={() => {
          measureShelf();
          playbackController.dispatch({ type: 'momentumEnd' });
        }}
        // iOS's status-bar tap scrolls to the top with no drag of its own.
        onScrollToTop={measureShelf}
        viewabilityConfigCallbackPairs={viewabilityConfigCallbackPairs}
        contentInsetAdjustmentBehavior="never"
        // Home cards end in real controls and resource banners. Reserve the
        // raised Create button as well as the pill so the last card can always
        // scroll completely above the navigation hit area.
        contentContainerStyle={{ paddingTop: topInset, paddingBottom: tabBarRoom.contentBottomPadding + 24 }}
        ListHeaderComponent={(
          <View style={{ gap: 18, paddingTop: 10, paddingBottom: 6 }}>
            <View style={{ paddingLeft: columnPaddingLeft, paddingRight: columnPaddingRight, gap: 12 }}>
              <HomeTopBar
                credits={credits}
                askToSignUp={signUpNeededToCreate({ credits, hasUser: Boolean(user) })}
                signUpInRail={railShown}
                welcomeCredits={welcomeCredits}
                menuInHeader={shell.navigation === 'dock'}
                onMenuPress={sideMenu.open}
                onSearchPress={(from) => openSearchScreenFrom(from, 'button')}
              />
              {/* What became of the guest credits a sign-in carried over, under
                  the balance it changed. It showed on Pricing alone, so a
                  restart before a visit there lost the only word that paid
                  credits had not arrived (02-8). Draws nothing without one. */}
              <GuestMergeBanner />
            </View>

            {/* Not flattened on Android: measureInWindow needs a real view.
                Held to the column on a wide window, as the web's shelf keeps
                to its column's margins from 40rem: the row is a phone's row,
                its cards scrolling within the column's content edges rather
                than out to the window's (`keepsToColumn`). */}
            <View ref={shelfRef} collapsable={false} onLayout={measureShelf} style={{ marginLeft: place.left, marginRight: place.right }}>
              <HomeShelf
                items={shelfItems}
                isLoading={shelfQuery.isPending}
                offerFreeToTry={!user && welcomeCredits !== null}
                signsInFirst={!user}
                horizontalPadding={horizontalPadding}
                contentWidth={contentWidth}
                keepsToColumn={windowClass !== 'compact'}
                // Once the rail's running rows say this, the shelf keeps its subtitle.
                activeRenders={railListsRuns ? 0 : activeGenerationCount}
                pendingId={remixingItemId}
                shelfInView={shelfInView}
                // One remix at a time: a second tap while the first is opening
                // would stack a second creator over it. A guest signs in first
                // and comes back to this remix's editor, as the web's card does,
                // rather than to the post.
                onMake={(creation) => {
                  if (remixingItemId) return;
                  if (!user) {
                    openSignUpSheet(router, homeShelfGuestReturnTo(creation));
                    return;
                  }
                  remixItem(creation.post);
                }}
                onPlaybackCandidatesChange={onShelfPlaybackCandidatesChange}
              />
            </View>

            {/* An unfinished creator setup opens once per app start; credits
                still to claim are offered by the popup, which the root layout
                mounts over Home and the screen a sign-up went back to
                (owner, 2026-11-09). */}
            <SetupReopen />

            {/* The header is the top of the content, so this `y` is already a
                content offset: the one that rests the row just under the top
                scrim, which is as deep as a lane swap ever scrolls
                (`lib/home-lane-swap-scroll.ts`). */}
            <View onLayout={(event) => { chipsTopRef.current = event.nativeEvent.layout.y; }}>
              <FeedChips
                activeChipId={activeChipId}
                paddingLeft={columnPaddingLeft}
                paddingRight={columnPaddingRight}
                onSelect={selectChip}
              />
            </View>
          </View>
        )}
        ListEmptyComponent={isFirstLoad ? (
          // A window's worth of room, so a lane still fetching its first page
          // can still hold the offset the swap put the list at: without it the
          // content collapses to the header, the list clamps to the top, and
          // the filter row the reader just pressed slides away from them.
          <View style={{ paddingLeft: columnPaddingLeft, paddingRight: columnPaddingRight, minHeight: frameHeight }}>
            <HomeFeedSkeleton width={contentWidth} />
          </View>
        ) : (
          <View style={{ paddingLeft: columnPaddingLeft, paddingRight: columnPaddingRight, paddingTop: 32 }}>
            {feedQuery.isError ? (
              <View style={{ gap: 12 }}>
                <StatusBlock
                  tone="danger"
                  title="Your feed is unavailable"
                  body="We could not load posts right now. Pull down to try again."
                />
                <SecondaryButton label="Retry" onPress={() => void feedQuery.refetch()} />
              </View>
            ) : (
              <View style={{ gap: 12 }}>
                <StatusBlock
                  tone="info"
                  title={emptyState.title}
                  body={emptyState.body}
                />
                <SecondaryButton
                  label={emptyState.actionLabel}
                  onPress={() => router.push('/post/new' as never)}
                />
              </View>
            )}
          </View>
        )}
        ListFooterComponent={feedFooter ? (
          // In the column like every other part of it: beside the rail the
          // frame's centre is 180pt right of the column's, under the rail.
          <View style={{ paddingLeft: columnPaddingLeft, paddingRight: columnPaddingRight }}>{feedFooter}</View>
        ) : null}
      />
      </BookPullArea>

      {/* The context rail: a pane of its own beside the column, after the feed
          in reading order. It scrolls by itself and stays in view; the feed's
          scroll, pull to refresh and scroll-to-top stay the column's. Mounted
          only in two panes, so a phone never runs its readers. */}
      {panes.panes === 2 ? (
        <HomeRailSlot
          crossing={commentsCrossing}
          place={{ left: panes.railLeft, width: panes.railWidth }}
          covered={commentsBeside}
        >
          <HomeContextRail
            topInset={topInset}
            bottomPadding={tabBarRoom.contentBottomPadding + 24}
            onDrawnChange={setRailDrawn}
            onListsRunsChange={setRailListsRuns}
          />
        </HomeRailSlot>
      ) : null}

      <TopScrim topInset={topInset} />

      {/* A post's comments. In two panes, in the rail's place beside the post,
          over the top scrim, which would shade its top: a pane of its own that
          does not scroll under the scrim as the feed does. In one pane, the
          comments sheet, hosted at the root (`Overlay`). One host for both,
          so a fold keeps the one thread and its draft. */}
      <HomeCommentsPane
        item={commentsItem}
        replyToId={commentsReplyToId}
        place={homeCommentsPlace(panes, topInset)}
        crossing={commentsCrossing}
        inFront={isFocused}
        onClose={closeComments}
        onPanelShowingChange={setCommentsPanelShowing}
      />

      {/* What floats over the feed floats over its column: the frame in one
          pane, as before, and the column beside a drawn rail. Always here, so
          the rail coming or going moves these and remounts none of them; at
          the stack height of the highest of them, so they stand over the rest
          of the screen as they did. */}
      <View
        pointerEvents="box-none"
        style={{
          position: 'absolute',
          top: 0,
          bottom: 0,
          left: columnBeside ? place.left : 0,
          right: columnBeside ? place.right : 0,
          zIndex: 10,
        }}
      >
        <RefreshBookChip
          refreshing={pullRefreshing || pillRefreshing}
          pull={pull}
          contentTop={topInset}
          androidRestTop={newPostsPillTop}
          top={pillRefreshing && !pullRefreshing ? newPostsPillTop : undefined}
        />

        <NewPostsPill
          visible={newPosts.hasNewer}
          onPress={showNewPosts}
          topOffset={newPostsPillTop}
        />

        <FeedUndoNotice
          notice={undoNotice}
          onDismiss={dismissUndoNotice}
          bottomOffset={tabBarRoom.contentBottomPadding}
        />
      </View>


      <FeedFeedbackSheet
        creatorLabel={feedbackItem?.creator.username || feedbackItem?.creator.name || 'this creator'}
        hideLabel={hideCreatorLabel(feedbackItem?.creator ?? {})}
        canHideCreator={canHideFeedCreator(feedbackItem?.creator.id, user?.id)}
        viewerIsOwner={isOwnFeedPost(feedbackItem?.creator.id, user?.id)}
        onBlockUser={() => blockFeedbackUser(feedbackItem)}
        onClose={() => setFeedbackItem(null)}
        onHideCreator={() => applyFeedFeedback(feedbackItem, 'hide_creator')}
        onNotInterested={() => applyFeedFeedback(feedbackItem, 'not_interested')}
        onReportContent={() => reportFeedbackContent(feedbackItem)}
        onReportUser={() => reportFeedbackUser(feedbackItem)}
        postTitle={feedbackItem?.title || 'this post'}
        viewerKind={user ? 'member' : 'guest'}
        visible={Boolean(feedbackItem)}
      />

      <UnlockRemixPrompt
        authReturnTo={unlockRemixItem ? `/post/${unlockRemixItem.id}` : undefined}
        bottomInset={bottomInset}
        item={unlockRemixSheetItem}
        onClose={() => setUnlockRemixOpen(false)}
        onUnlocked={() => {
          if (unlockRemixItem) remixItem(unlockRemixItem, { unlocked: true });
        }}
        visible={unlockRemixOpen}
      />

      {sideMenu.hosted ? null : (
        <WorkspaceSideMenu visible={sideMenu.ownMenuVisible} onClose={sideMenu.close} />
      )}
    </View>
    </MediaZoomSurface>
    </FeedVideoActivationContext.Provider>
  );
}

function HomeTopBar({
  credits,
  askToSignUp,
  signUpInRail,
  welcomeCredits,
  menuInHeader,
  onMenuPress,
  onSearchPress,
}: {
  credits: number | null;
  /** A guest with nothing to spend: the balance becomes the way to sign up. */
  askToSignUp: boolean;
  /**
   * The context rail beside the column makes that ask (`HomeContextRail`): the
   * bar does not make it twice, and has no balance to show in its place.
   */
  signUpInRail: boolean;
  /** The credits that way in promises on this phone, or null for no promise (`lib/welcome-offer.ts`). */
  welcomeCredits: number | null;
  /**
   * The ☰ leads the row on the dock. Beside the rail or the sidebar the menu
   * is the navigation's, at its foot (`MagicSideRail`), and the header does
   * not offer it twice: the web hides its ☰ from 768px for the same reason.
   */
  menuInHeader: boolean;
  onMenuPress: () => void;
  /** Opens search out of the magnifier, which it is handed (lib/search-entrance.ts). */
  onSearchPress: (from: View | null) => void;
}) {
  const theme = useAppTheme();
  const searchControl = useRef<View>(null);
  return (
    <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      {menuInHeader ? (
        <TopBarControl
          accessibilityLabel={WORKSPACE_SIDE_MENU_LABEL}
          onPress={() => {
            haptic.select();
            onMenuPress();
          }}
          style={{ width: 48 }}
        >
          <WorkspaceSideMenuGlyph size={appTheme.icon.default} color={theme.colors.text} />
        </TopBarControl>
      ) : null}

      {/* The title slot is deliberately empty. Toolbars: "Don't title windows
          with your app name … it doesn't work well as a title", and Branding
          agrees — "people seldom need to be reminded which app they're using,
          and it's usually better to use the space to give people valuable
          information and controls." The brand still opens the app, on the
          onboarding and sign-in screens the chapter endorses. */}
      <View style={{ flex: 1, minWidth: 0 }} />

      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
        {/* Explore's search, a tap from the feed (product decision E1). The
            overlay focuses its field as it opens. */}
        <TopBarControl
          accessibilityLabel="Search creators, posts, and recipes"
          pressableRef={searchControl}
          onPress={() => {
            haptic.light();
            onSearchPress(searchControl.current);
          }}
          style={{ width: 48 }}
        >
          <Search size={appTheme.icon.default} color={theme.colors.text} />
        </TopBarControl>
        {askToSignUp && signUpInRail ? null : askToSignUp ? (
          // In place of a balance a guest does not have: the welcome credits,
          // and the sign-up sheet that gets them (owner, 2026-11-08). Only
          // "Sign in" once an account has signed in on this phone (owner,
          // 2026-11-09: "Any sign-in ends it"; `lib/welcome-promise.ts`).
          <TopBarControl
            accessibilityLabel={welcomeSignInLabel(welcomeCredits)}
            onPress={() => {
              haptic.light();
              openSignUpSheet(router, '/(tabs)');
            }}
            style={{ paddingHorizontal: 14 }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Crown size={appTheme.icon.sm} color={theme.colors.commerce} fill={`${theme.colors.commerce}33`} />
              <Text style={{ color: theme.colors.text, fontSize: 14, fontWeight: '700' }}>
                {welcomeCredits === null ? 'Sign in' : (
                  <>Sign in · <Text style={{ color: theme.colors.primary, fontWeight: '800' }}>{welcomeFreeCreditsLabel(welcomeCredits)}</Text></>
                )}
              </Text>
            </View>
          </TopBarControl>
        ) : (
        <TopBarControl
          accessibilityLabel="Open credits"
          onPress={() => {
            haptic.light();
            router.push('/pricing' as never);
          }}
          style={{ minWidth: 68, paddingHorizontal: 10 }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Crown size={appTheme.icon.sm} color={theme.colors.commerce} fill={`${theme.colors.commerce}33`} />
            {/* A dash until the balance has loaded: a 0 there reads as an empty
                balance to someone who has credits. */}
            <Text style={{ color: credits === null ? theme.colors.muted : theme.colors.text, fontSize: 14, fontWeight: '800', fontVariant: ['tabular-nums'] }}>{formatCreditBalance(credits)}</Text>
            <Plus size={14} color={theme.colors.primary} />
          </View>
        </TopBarControl>
        )}
      </View>
    </View>
  );
}

/** Round top-bar control: springs down under the thumb instead of dimming. */
function TopBarControl({
  accessibilityLabel,
  children,
  onPress,
  pressableRef,
  style,
}: {
  accessibilityLabel: string;
  children: ReactNode;
  onPress: () => void;
  /** The control's own view, for a press that needs to say where it was. */
  pressableRef?: Ref<View>;
  style?: ViewStyle;
}) {
  const theme = useAppTheme();
  const motion = usePressMotion(false, { scale: appTheme.motion.scale.pressedControl });

  return (
    <MotionView style={motion.animatedStyle}>
      <Pressable
        ref={pressableRef}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        onPress={onPress}
        onPressIn={motion.onPressIn}
        onPressOut={motion.onPressOut}
        style={[
          {
            height: 48,
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: appTheme.radii.pill,
            borderWidth: 1,
            borderColor: theme.colors.borderSubtle,
            backgroundColor: theme.colors.panel,
          },
          style,
        ]}
      >
        {children}
      </Pressable>
    </MotionView>
  );
}

function FeedChips({
  activeChipId,
  paddingLeft,
  paddingRight,
  onSelect,
}: {
  activeChipId: HomeFeedChipId;
  paddingLeft: number;
  paddingRight: number;
  onSelect: (chipId: HomeFeedChipId) => void;
}) {
  const theme = useAppTheme();
  return (
    <View style={{ flexDirection: 'row', gap: 18, paddingLeft, paddingRight }}>
      {HOME_FEED_CHIPS.map((chip) => {
        const active = chip.id === activeChipId;
        return (
          <Pressable
            key={chip.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={chip.label}
            onPress={() => onSelect(chip.id)}
            style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', gap: 6, opacity: pressed ? appTheme.opacity.pressed : 1 })}
          >
            <Text style={{ color: active ? theme.colors.text : theme.colors.faint, fontSize: 15, fontWeight: '800' }}>
              {chip.label}
            </Text>
            <View
              style={{
                height: 2,
                borderRadius: appTheme.radii.pill,
                backgroundColor: active ? theme.colors.primary : 'transparent',
              }}
            />
          </Pressable>
        );
      })}
    </View>
  );
}
