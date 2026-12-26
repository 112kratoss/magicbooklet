(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(global as unknown as { requestAnimationFrame: (callback: (time: number) => void) => number })
  .requestAnimationFrame = (callback) => {
    callback(0);
    return 1;
  };
(global as unknown as { cancelAnimationFrame: (handle: number) => void }).cancelAnimationFrame = () => undefined;

import { QueryClient, QueryClientProvider, type InfiniteData, type QueryKey } from '@tanstack/react-query';
import React from 'react';
import { AccessibilityInfo, Share } from 'react-native';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The reel screen rendered over a real query cache, with the native parts
 * (slides, players, the zoom, sheets) as doubles. What it hands each item's
 * actions (`callbacksFor`), the list it draws and the post it tells its zoom
 * the reader is on are what these tests read. The actions run through the
 * real `useViewerActionHandlers`, as the ••• menu and its sheet run them.
 */

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

// One router object for every render: a new one per render hangs these suites.
const routerState = vi.hoisted(() => ({
  params: {} as Record<string, string>,
  back: vi.fn(),
  canGoBack: vi.fn(() => true),
  push: vi.fn(),
  replace: vi.fn(),
  setParams: vi.fn(),
}));

const platformState = vi.hoisted(() => ({ os: 'ios' as 'ios' | 'android' }));
// Whether iOS 26's glass is there, which gives the reel the navigation bar's own Back and Mute.
const glassState = vi.hoisted(() => ({ available: false }));

// One object for every render, as the real context provides.
const authState = vi.hoisted(() => ({
  api: {
    blockUser: vi.fn(),
    deleteGeneration: vi.fn(),
    getCreatorFollowState: vi.fn(async (_creatorId: string) => ({ following: false })),
    getCreatorProfile: vi.fn(),
    getMarketplaceResourceDetail: vi.fn(),
    listGenerations: vi.fn(),
    listOwnerPosts: vi.fn(async () => ({ success: true, posts: [], pageInfo: { hasMore: false, nextOffset: null } })),
    getProfile: vi.fn(() => new Promise<never>(() => undefined)),
    getShowcaseFeed: vi.fn(),
    getShowcasePost: vi.fn(),
    // The remix's source, read beside the start for the creator the tap opens.
    getRemixSourceBundle: vi.fn(() => Promise.resolve({})),
    saveShowcasePost: vi.fn(),
    recordShowcaseFeedEvent: vi.fn((_request: { eventType: string; deliveryId?: string; postId?: string }) => Promise.resolve()),
    shareShowcasePost: vi.fn((_postId: string, _options: { sourceSurface: string }) => Promise.resolve()),
    unlockFreeBundle: vi.fn(),
    undoFeedFeedback: vi.fn((_request: { feedbackType: string; postId?: string; creatorId?: string }) => (
      Promise.resolve({ ok: true, removed: true })
    )),
  },
  identityUserId: 'viewer-1' as string | null,
  user: { id: 'viewer-1', email: 'viewer@example.com' } as { id: string; email: string } | null,
}));

const dialogs = vi.hoisted(() => ({
  confirm: vi.fn(),
  error: vi.fn(),
  message: vi.fn(),
}));

// The notice module stands in as an account that has already been told,
// unless a case hands the tap to the real one.
const saverNotice = vi.hoisted(() => {
  const state = {
    real: null as null | typeof import('@/lib/saver-notice'),
    useReal: false,
    fields: vi.fn((accountId: string | null | undefined, shouldSave: boolean): { creatorSeesSaver?: true; saverNotYetTold?: true } => {
      if (state.useReal) return state.real!.creatorSeesSaverFields(accountId, shouldSave);
      return accountId && shouldSave ? { creatorSeesSaver: true as const } : {};
    }),
  };
  return state;
});

// What the screen hands its actions menu and its zoom stage, render by render.
const screenState = vi.hoisted(() => ({
  callbacksFor: null as null | ((item: unknown) => Record<string, unknown>),
  zoomOptions: null as null | { activeItemId: string | null; activePost: unknown },
  /** How many times the screen has drawn: its zoom stage is asked once a draw. */
  renders: 0,
  zoom: {
    chromeDrawn: false,
    dismiss: vi.fn(),
    drawn: false,
    landed: false,
    lentVideo: null,
    opened: true,
    reportChromeDrawn: vi.fn(),
    reportNeighbourDrawn: vi.fn(),
  },
}));

const passThrough = vi.hoisted(() => ({ children }: { children?: unknown }) => children ?? null);
const nothing = vi.hoisted(() => () => null);

// The stack the reel's route is in, which a close takes that route out of,
// and every say the reel has had over Android's navigation bar.
const stackState = vi.hoisted(() => ({
  state: undefined as undefined | { key: string; index: number; routes: { key: string }[] },
  dispatch: vi.fn(),
}));
const systemBars = vi.hoisted(() => ({ surfaces: [] as (string | null)[] }));

vi.mock('expo-router', () => ({
  router: routerState,
  // Its options are what the tests read of the navigation bar.
  Stack: { Screen: (props: MockProps) => React.createElement('stack-screen', props) },
  useLocalSearchParams: () => routerState.params,
  // What the reel decides the bar's Back by: the navigator's own answer.
  useCanGoBack: () => routerState.canGoBack(),
  // The reel listens to its own transitions (its iOS ground), and its close
  // reads the stack it is in and takes its own route out of it.
  useNavigation: () => ({
    addListener: () => () => undefined,
    isFocused: () => true,
    getState: () => stackState.state,
    dispatch: stackState.dispatch,
  }),
}));

// Its style is what the tests read of the status bar.
vi.mock('expo-status-bar', () => ({ StatusBar: (props: MockProps) => React.createElement('status-bar', props) }));
// The reel asks it whether iOS 26's glass is there (its navigation bar's Back).
vi.mock('expo-glass-effect', () => ({ isLiquidGlassAvailable: () => glassState.available }));

// The reel's own route, whose key its forced sign-in return is given under.
const reelRoute = vi.hoisted(() => ({ key: 'viewer-route', name: 'viewer' }));

vi.mock('@/lib/navigation-hooks', () => ({ useIsFocused: () => true, useRoute: () => reelRoute }));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }),
}));

vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: vi.fn(), announceForAccessibilityWithOptions: vi.fn() },
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Animated: { View: passThrough, Value: class { setValue() {} } },
  AppState: { currentState: 'active', addEventListener: () => ({ remove: () => undefined }) },
  Easing: { bezier: () => (value: number) => value, out: (value: unknown) => value, ease: (value: number) => value },
  FlatList: (props: MockProps) => React.createElement('flat-list', props),
  Linking: { openURL: vi.fn() },
  Platform: {
    get OS() {
      return platformState.os;
    },
    Version: 0,
    select: (options: Record<string, unknown>) => options[platformState.os] ?? options.default,
  },
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  Share: {
    dismissedAction: 'dismissedAction',
    share: vi.fn(),
    sharedAction: 'sharedAction',
  },
  StatusBar: { currentHeight: 0 },
  StyleSheet: { absoluteFill: {}, absoluteFillObject: {}, create: (styles: unknown) => styles, hairlineWidth: 1 },
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));

vi.mock('lucide-react-native', () => ({
  AudioLines: nothing,
  ImageOff: nothing,
  Play: nothing,
  Volume2: nothing,
  VolumeX: nothing,
}));

vi.mock('@/components/viewer-actions-menu', () => ({
  ViewerActionsMenuProvider: ({ callbacksFor, children }: { callbacksFor: (item: unknown) => Record<string, unknown>; children?: unknown }) => {
    screenState.callbacksFor = callbacksFor;
    return children ?? null;
  },
}));

vi.mock('@/components/media-zoom', () => ({
  MediaZoomCarriedPicture: nothing,
  MediaZoomChrome: passThrough,
  MediaZoomStage: passThrough,
  mediaZoomLentVideoFor: () => null,
  peekOpeningPost: () => null,
  peekOpeningPreview: () => null,
  useMediaZoomLanded: () => true,
  useMediaZoomLentVideo: () => null,
  useMediaZoomOpened: () => true,
  useMediaZoomPaintReport: () => () => undefined,
  useMediaZoomReclaims: () => 0,
  useMediaZoomStage: (options: { activeItemId: string | null; activePost: unknown }) => {
    screenState.zoomOptions = options;
    screenState.renders += 1;
    return screenState.zoom;
  },
  useMediaZoomUncovering: () => false,
}));

vi.mock('@/components/apple-zoom', () => ({
  AppleZoomTarget: nothing,
  useAppleZoomRetarget: () => undefined,
  useAppleZoomSourceId: () => null,
}));
vi.mock('@/components/apple-zoom-progress', () => ({ AppleZoomTopControlsCue: nothing }));
vi.mock('@/components/app-scheme-scope', () => ({ AppSchemeScope: passThrough }));
vi.mock('@/components/audio-creation-player', () => ({ AudioCreationPlayer: nothing }));
vi.mock('@/components/comments-sheet', () => ({ CommentsSheet: nothing }));
vi.mock('@/components/double-tap-pressable', () => ({ DoubleTapPressable: passThrough }));
vi.mock('@/components/feed-media-frame', () => ({ FeedMediaFrame: nothing }));
// Its props are what the tests read: the notice it shows, and its Undo.
vi.mock('@/components/feed-undo-notice', () => ({
  FeedUndoNotice: (props: MockProps) => React.createElement('feed-undo-notice', props),
}));
vi.mock('@/components/letterbox-bands', () => ({ LetterboxBands: nothing }));
vi.mock('@/components/post-details-page', () => ({ PostDetailsPage: nothing }));
vi.mock('@/components/reel-chrome', () => ({ IconShadow: passThrough, ReelSlideChrome: nothing }));
vi.mock('@/components/top-scrim', () => ({ TopScrim: nothing }));
vi.mock('@/components/ui', () => ({ SecondaryButton: nothing, StatusBlock: nothing }));
vi.mock('@/components/unlock-remix-prompt', () => ({ UnlockRemixPrompt: nothing }));
vi.mock('@/components/viewer-action-sheet', () => ({ ViewerActionSheet: nothing }));
// Its props are what the tests read: which controls show, and what they say.
vi.mock('@/components/viewer-top-control', () => ({
  ViewerTopControl: ({ children: _children, ...props }: MockProps) => React.createElement('viewer-top-control', props),
}));
vi.mock('@/components/zoom-post-chrome', () => ({ ZoomPostChrome: nothing }));

vi.mock('@/lib/auth', () => ({ useAuth: () => authState }));
vi.mock('@/lib/env', () => ({ env: { siteUrl: 'https://magicbooklet.com' } }));
vi.mock('@/lib/dialog', () => ({
  showConfirmDialog: dialogs.confirm,
  showErrorDialog: dialogs.error,
  showMessageDialog: dialogs.message,
}));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: vi.fn(async () => null), setItem: vi.fn(async () => undefined), removeItem: vi.fn(async () => undefined) },
}));
vi.mock('@/lib/saver-notice', async (importOriginal) => {
  saverNotice.real = await importOriginal<typeof import('@/lib/saver-notice')>();
  return { creatorSeesSaverFields: saverNotice.fields };
});
vi.mock('@/lib/action-sheet', () => ({ showActionSheet: vi.fn() }));
vi.mock('@/lib/haptics', () => ({
  haptic: { error: vi.fn(), light: vi.fn(), select: vi.fn(), soft: vi.fn(), success: vi.fn() },
}));
vi.mock('@/lib/feed-event-queue', () => ({
  enqueueShowcaseFeedEvent: vi.fn(() => Promise.resolve()),
  flushShowcaseFeedEvents: vi.fn(() => Promise.resolve()),
  isBatchedShowcaseFeedEventType: (eventType: string) => (
    ['impression', 'open', 'dwell', 'media_progress', 'quick_skip', 'resource_open'].includes(eventType)
  ),
}));
vi.mock('@/lib/post-lifecycle', () => ({
  archivePost: vi.fn(),
  changePostVisibility: vi.fn(),
  deletePost: vi.fn(),
  pickPostVisibility: vi.fn(),
  resolveLinkedLifecyclePost: vi.fn(),
  restorePost: vi.fn(),
  toPostLifecyclePost: (post: unknown) => post,
}));
vi.mock('@/lib/use-profile-library-source', () => ({
  isProfileLibrarySource: (source: string) => source === 'profile-creations' || source === 'profile-posts',
  useProfileLibrarySource: () => ({
    fetchNextPage: vi.fn(),
    hasNextPage: false,
    isError: false,
    isFetching: false,
    isFetchingNextPage: false,
    isLoading: false,
    items: null,
    refetch: vi.fn(),
    retrySelection: vi.fn(),
    selection: 'none',
  }),
}));
vi.mock('@/lib/media-zoom-transition', () => ({
  IOS_BACK_FLIES_PICTURE: false,
  mediaItemAspectRatio: () => null,
  mediaRectInScreen: () => ({ x: 0, y: 0, width: 390, height: 844 }),
  showcaseMediaZoomPreview: () => null,
  showcaseViewerMediaPicture: () => null,
  zoomCloseItemId: (originItemId: string | null | undefined, activeItemId: string | null, originTileThere: boolean) => (
    originItemId && originTileThere ? originItemId : activeItemId
  ),
}));
vi.mock('@/lib/viewer-playback-handoff', () => ({
  createViewerPlaybackHandoff: () => ({ handoff: vi.fn(), playerFor: vi.fn(), setAutoplayAllowed: vi.fn() }),
}));
vi.mock('@/lib/video-player-loans', () => ({ isVideoPlayerHandedBack: () => false }));
vi.mock('@/lib/use-viewer-video-player', () => ({ useViewerVideoPlayer: () => null }));
vi.mock('@/lib/use-decoded-image-aspect-ratio', () => ({ useDecodedImageAspectRatio: () => null }));
vi.mock('@/lib/use-media-source', () => ({ useMediaSource: () => null }));
vi.mock('@/lib/use-video-load-deadline', () => ({ useVideoLoadDeadline: () => undefined }));
vi.mock('@/lib/video-playback-continuity', () => ({ restoreVideoPlayback: vi.fn() }));
vi.mock('@/lib/reel-backdrop', () => ({ useReelBackdrop: () => undefined }));
vi.mock('@/lib/viewer-audio', () => ({
  hydrateViewerAudioMuted: vi.fn(() => Promise.resolve()),
  isViewerAudioMuted: () => true,
  toggleViewerAudioMuted: vi.fn(),
  useViewerAudioMuted: () => true,
}));
vi.mock('@/lib/viewer-refresh-indicator', () => ({ useViewerRefreshSpinner: () => false }));
vi.mock('@/lib/platform-glyphs', () => ({ BackGlyph: nothing }));
vi.mock('@/lib/use-creator-follow', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/use-creator-follow')>()),
  useCreatorFollow: () => ({}),
}));
vi.mock('@/lib/use-hardware-back', () => ({ useHardwareBack: () => undefined }));
vi.mock('@/lib/motion', () => ({ useReducedMotion: () => false }));
vi.mock('@/lib/system-bars', () => ({
  useNavigationBarSurface: (surface: string | null) => { systemBars.surfaces.push(surface); },
}));
vi.mock('@/lib/theme-context', () => ({
  ThemeScope: passThrough,
  useAppTheme: () => ({ colors: { primary: '#ff6b5a' } }),
}));
vi.mock('@/lib/safe-area', () => ({
  resolvedBottomInset: (inset: number) => inset,
  resolvedTopInset: (inset: number) => inset,
}));
vi.mock('@/lib/use-screen-leaving', () => ({ useScreenLeaving: () => false, listenToTransition: () => () => undefined }));
vi.mock('@/lib/use-viewer-playback-gate', () => ({ useViewerPlaybackGate: () => ({}) }));
vi.mock('@/lib/use-stable-signed-url', () => ({ useStableSignedUrl: (url: unknown) => url }));
vi.mock('@/lib/unlock-cache', () => ({ refreshUnlockedBundleCaches: vi.fn() }));
vi.mock('@/lib/remix-start', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/remix-start')>(),
  startShowcaseRemix: vi.fn(),
}));

import ImmersivePreviewViewerScreen from '@/app/viewer';
import type { FeedUndoNoticeModel } from '@/components/feed-undo-notice';
import { focusedRouteReturnPath } from '@/lib/auth-navigation';
import { haptic } from '@/lib/haptics';
import { immersiveViewerReturnPath, type ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { buildImmersiveSlidePages } from '@/lib/immersive-slide-pages';
import { REMIX_LAUNCH_PARAM, findRemixLaunch, startShowcaseRemix } from '@/lib/remix-start';
import {
  filterAnonymousSessionShowcaseFeedItems,
  resetAnonymousShowcaseFeedRemovalsForTests,
  resetFeedFeedbackRequestsForTests,
} from '@/lib/showcase-feed-events';
import { serializeShowcaseFeedLane, showcaseFeedLaneQueryOptions } from '@/lib/showcase-feed-lane';
import { answerRemixLinkLead, useRemixLinkLead } from '@/lib/remix-link-state';
import type { CreatorProfileResponse, ShowcaseFeedItem, ShowcaseFeedResponse } from '@/lib/types';
import { creatorFollowStateQueryKey } from '@/lib/use-creator-follow';
import { useViewerActionHandlers } from '@/lib/use-viewer-action-handlers';
import { slidePageKey } from '@/lib/viewer-position';

const LANE = { sort: 'for-you' } as const;
const maya = { id: 'creator-maya', username: 'maya' };
const luna = { id: 'creator-luna', username: 'luna' };
const nova = { id: 'creator-nova', username: 'nova' };

function feedItem(id: string, creator: { id: string; username: string }, deliveryId: string): ShowcaseFeedItem {
  return {
    id,
    mediaUrl: `https://cdn.example.com/${id}.jpg`,
    mediaKind: 'image',
    model: 'manual',
    title: `Post ${id}`,
    prompt: '',
    body: '',
    category: 'image',
    postFormat: 'media',
    saveCount: 0,
    remixCount: 0,
    commentCount: 0,
    createdAt: '2026-10-01T10:00:00.000Z',
    creator: { id: creator.id, username: creator.username, name: creator.username, avatar: null },
    generationId: null,
    asset: null,
    canRemix: false,
    recommendation: { deliveryId, position: 0, algorithmVersion: 'for-you-rules-v4' },
  } as ShowcaseFeedItem;
}

/** Luna's two posts sit between Maya's and Nova's; the reel opens on Luna's first. */
const lanePosts = () => [
  feedItem('post-a', maya, 'delivery-a'),
  feedItem('post-b', luna, 'delivery-b'),
  feedItem('post-c', luna, 'delivery-c'),
  feedItem('post-d', nova, 'delivery-d'),
];

let queryClient: QueryClient;
const trees: renderer.ReactTestRenderer[] = [];

function seedLane(identity: string | null, items: ShowcaseFeedItem[]): QueryKey {
  const { queryKey } = showcaseFeedLaneQueryOptions(authState.api as never, LANE, identity);
  queryClient.setQueryData<InfiniteData<ShowcaseFeedResponse>>(queryKey, {
    pages: [{
      items,
      feedSessionId: 'session-1',
      algorithmVersion: 'for-you-rules-v4',
      nextCursor: null,
      pageInfo: { hasMore: false, nextOffset: null },
    }],
    pageParams: [{ offset: 0 }],
  });
  return queryKey;
}

function laneIds(queryKey: QueryKey) {
  return queryClient.getQueryData<InfiniteData<ShowcaseFeedResponse>>(queryKey)?.pages
    .flatMap((page) => page.items.map((item) => item.id));
}

/** Lets the cache's notifications and the screen's renders land. */
async function settle() {
  await act(async () => {
    for (let round = 0; round < 3; round += 1) {
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  });
}

/** The route a lane's tile opens: the reel reads and pages that lane. */
const LANE_ROUTE = { source: 'showcase-feed', lane: serializeShowcaseFeedLane(LANE) };

async function renderReel(initialId = 'post-b', route: Record<string, string> = LANE_ROUTE) {
  routerState.params = { ...route, initialId };
  let tree!: renderer.ReactTestRenderer;
  act(() => {
    tree = renderer.create(
      <QueryClientProvider client={queryClient}>
        <ImmersivePreviewViewerScreen />
      </QueryClientProvider>
    );
  });
  trees.push(tree);
  await settle();
  return tree;
}

function reelIds(tree: renderer.ReactTestRenderer) {
  return (tree.root.findByType('flat-list' as never).props.data as ImmersivePreviewItem[]).map((item) => item.id);
}

/** A flick that comes to rest on the page at `index`, as the list reports it. */
async function swipeTo(tree: renderer.ReactTestRenderer, index: number) {
  const list = tree.root.findByType('flat-list' as never).props;
  act(() => {
    list.onMomentumScrollEnd({ nativeEvent: { contentOffset: { y: list.getItemLayout(null, index).offset } } });
  });
  await settle();
}

const activeId = () => screenState.zoomOptions?.activeItemId ?? null;
const activeItem = () => screenState.zoomOptions?.activePost as ImmersivePreviewItem;

/** The item's ••• actions as the menu runs them: the real handlers over the screen's callbacks. */
function actionsFor(item: ImmersivePreviewItem) {
  let handlers!: ReturnType<typeof useViewerActionHandlers>;
  function Probe() {
    handlers = useViewerActionHandlers({ item, ...screenState.callbacksFor!(item) } as never);
    return null;
  }
  act(() => {
    trees.push(renderer.create(
      <QueryClientProvider client={queryClient}>
        <Probe />
      </QueryClientProvider>
    ));
  });
  return handlers;
}

const sentEventTypes = () => authState.api.recordShowcaseFeedEvent.mock.calls.map(([request]) => request.eventType);

type UndoNoticeProps = { notice: FeedUndoNoticeModel | null; onDismiss: (id: string) => void; bottomOffset: number };
const undoNoticeProps = (tree: renderer.ReactTestRenderer) => (
  tree.root.findByType('feed-undo-notice' as never).props as UndoNoticeProps
);

/** Undo pressed on the notice showing, as the notice runs it: the choice, then its own dismissal. */
async function pressUndo(tree: renderer.ReactTestRenderer) {
  const { notice, onDismiss } = undoNoticeProps(tree);
  expect(notice).not.toBeNull();
  await act(async () => {
    notice!.onUndo();
    onDismiss(notice!.id);
  });
  await settle();
}

async function chooseNotInterested() {
  await act(async () => {
    (screenState.callbacksFor!(activeItem()).onNotInterested as () => void)();
  });
  await settle();
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((settleWith, failWith) => {
    resolve = settleWith;
    reject = failWith;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
  platformState.os = 'ios';
  authState.user = { id: 'viewer-1', email: 'viewer@example.com' };
  authState.identityUserId = 'viewer-1';
  routerState.canGoBack.mockReturnValue(true);
  // A post looked up on its own is not found, unless a test says otherwise.
  authState.api.getShowcasePost.mockRejectedValue(Object.assign(new Error('Post not found.'), { status: 404 }));
  // Choices are sent and taken back, unless a test says otherwise.
  authState.api.recordShowcaseFeedEvent.mockReset().mockImplementation(() => Promise.resolve());
  authState.api.undoFeedFeedback.mockReset().mockImplementation(() => Promise.resolve({ ok: true, removed: true }));
  screenState.callbacksFor = null;
  screenState.zoomOptions = null;
  stackState.state = undefined;
  systemBars.surfaces.length = 0;
});

afterEach(() => {
  act(() => {
    for (const tree of trees.splice(0)) tree.unmount();
  });
  queryClient.clear();
  resetAnonymousShowcaseFeedRemovalsForTests();
  resetFeedFeedbackRequestsForTests();
});

describe('Block user from the reel', () => {
  // It used to refresh every feed and close the reel: Home's and Explore's
  // loaded pages were read again behind it as new ranked sessions (audit 02-4).
  it('stays open on the next post by someone else, takes the creator out of the reel and its lane, and reads no lane again', async () => {
    const laneKey = seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    expect(activeId()).toBe('post-b');
    expect(reelIds(tree)).toEqual(['post-a', 'post-b', 'post-c', 'post-d']);

    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    dialogs.confirm.mockResolvedValue(true);
    authState.api.blockUser.mockResolvedValue({ success: true });
    // The post the reel was opened on leaves its lane. The lane source does
    // not ask for it again: a post the lane held and the reader took out stays
    // out (`useShowcaseLaneSource`).
    const actions = actionsFor(activeItem());
    expect(actions.actions).toContain('block-user');

    await act(async () => {
      actions.handleAction('block-user');
    });
    await settle();

    expect(authState.api.blockUser).toHaveBeenCalledWith('creator-luna');
    // Luna's next post is skipped too: the reader lands on Nova's.
    expect(activeId()).toBe('post-d');
    expect(authState.api.getShowcasePost).not.toHaveBeenCalled();
    expect(reelIds(tree)).toEqual(['post-a', 'post-d']);
    // The grid behind the reel reads the same pages, without Luna's posts.
    expect(laneIds(laneKey)).toEqual(['post-a', 'post-d']);
    // No creator's grid is read again: Luna's cached pages say she is blocked
    // instead (audit 02-8), and only the Saved list and its count are read.
    const invalidated = invalidate.mock.calls.map(([filters]) => filters?.queryKey);
    // Home's shelf is marked stale (no read); the Saved list and its count are read again.
    expect(invalidated).toEqual([['home-shelf'], ['profile-saved-media', 'viewer-1'], ['profile', 'viewer-1']]);
    expect(authState.api.getShowcaseFeed).not.toHaveBeenCalled();
    expect(screenState.zoom.dismiss).not.toHaveBeenCalled();
    expect(routerState.back).not.toHaveBeenCalled();
    expect(dialogs.error).not.toHaveBeenCalled();
  });

  it('leaves the reel when every post in it was by the blocked creator', async () => {
    seedLane('viewer-1', [feedItem('post-b', luna, 'delivery-b'), feedItem('post-c', luna, 'delivery-c')]);
    await renderReel('post-b');

    dialogs.confirm.mockResolvedValue(true);
    authState.api.blockUser.mockResolvedValue({ success: true });
    const actions = actionsFor(activeItem());
    await act(async () => {
      actions.handleAction('block-user');
    });
    await settle();

    expect(routerState.back).toHaveBeenCalledTimes(1);
    expect(screenState.zoom.dismiss).not.toHaveBeenCalled();
  });
});

describe("the reel's Share", () => {
  // Android's share intent answers "shared" whether or not anything was sent
  // (`invite.tsx`), so only iOS can count a share (audit 04-4).
  it.each([
    ['android', 'sharedAction', false],
    ['ios', 'sharedAction', true],
    ['ios', 'dismissedAction', false],
  ] as const)('on %s, a sheet that answers %s counts a share: %s', async (os, action, counted) => {
    platformState.os = os;
    seedLane('viewer-1', lanePosts());
    await renderReel('post-b');
    vi.mocked(Share.share).mockResolvedValueOnce({ action: Share[action] } as never);

    await act(async () => {
      (screenState.callbacksFor!(activeItem()).onShare as () => void)();
    });
    await settle();

    // The link goes out once: iOS gets it alone (a message as well would be a
    // second item), Android gets it in the message, which is all it sends
    // (owner's report, 2026-11-14: Copy pasted it twice).
    const link = expect.stringContaining('/showcase/post-b');
    expect(Share.share).toHaveBeenCalledWith(os === 'ios'
      ? { url: link }
      : { title: expect.any(String), message: link });
    expect(authState.api.shareShowcasePost.mock.calls).toEqual(
      counted ? [['post-b', { sourceSurface: 'showcase-reel' }]] : []
    );
    expect(sentEventTypes().filter((type) => type === 'share')).toHaveLength(counted ? 1 : 0);
  });

  it('counts nothing and throws nothing when the sheet fails to open', async () => {
    seedLane('viewer-1', lanePosts());
    await renderReel('post-b');
    vi.mocked(Share.share).mockRejectedValueOnce(new Error('No activity found to handle Intent'));

    await act(async () => {
      (screenState.callbacksFor!(activeItem()).onShare as () => void)();
    });
    await settle();

    expect(authState.api.shareShowcasePost).not.toHaveBeenCalled();
    expect(sentEventTypes()).not.toContain('share');
  });
});

describe("a guest's reel", () => {
  // The grids key a guest's lanes by the guest's identity (audit 04-3); a reel
  // keyed by the registered id read the installation's lane instead, missed the
  // grid's pages and asked for a page of its own.
  it("reads the grid's own pages under the guest's identity, and takes a dismissed post out of them", async () => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
    const laneKey = seedLane('guest-1', lanePosts());
    const tree = await renderReel('post-b');

    expect(activeId()).toBe('post-b');
    expect(reelIds(tree)).toEqual(['post-a', 'post-b', 'post-c', 'post-d']);
    expect(authState.api.getShowcaseFeed).not.toHaveBeenCalled();

    await act(async () => {
      (screenState.callbacksFor!(activeItem()).onNotInterested as () => void)();
    });
    await settle();

    expect(activeId()).toBe('post-c');
    expect(laneIds(laneKey)).toEqual(['post-a', 'post-c', 'post-d']);
    expect(sentEventTypes()).toContain('not_interested');
  });
});

// Review of #979: on Android a drag's start can give the slides it may bring in
// their chrome (lib/reel-slide-build.ts), a state change. It reads and writes
// nothing: a request made or answered mid-swipe cost Android its snap.
describe("a drag's start in a reel with posts either side", () => {
  it('asks the server for nothing on Android', async () => {
    platformState.os = 'android';
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    const apiCalls = () => Object.values(authState.api)
      .reduce((sum, fn) => sum + ((fn as { mock?: { calls: unknown[] } }).mock?.calls.length ?? 0), 0);
    const before = apiCalls();

    act(() => {
      tree.root.findByType('flat-list' as never).props.onScrollBeginDrag?.({ nativeEvent: { contentOffset: { x: 0, y: 844 } } });
    });
    await settle();

    expect(apiCalls()).toBe(before);
    expect(reelIds(tree)).toEqual(['post-a', 'post-b', 'post-c', 'post-d']);
    expect(activeId()).toBe('post-b');
  });
});

// Re-review of #979, on Android: the reel builds each neighbour a step at a
// time (160 ms apart) while it is still, so no swipe builds a whole slide as it
// moves. Android's events are replayed in the order React Native 0.83's
// ReactScrollView sends them (checked on the Pixel 9a).
describe('the steps a reel builds while it is still, on Android', () => {
  const PAGE = 844;
  type SlideProps = { build: string; onLeaveWindow?: (itemId: string) => void; onSidewaysScroll?: (event: string) => void };
  type ListProps = {
    data: ImmersivePreviewItem[];
    renderItem: (info: { item: ImmersivePreviewItem; index: number }) => React.ReactElement<SlideProps>;
    onScrollBeginDrag: (event: unknown) => void;
    onScrollEndDrag?: (event: unknown) => void;
    onMomentumScrollBegin: (event: unknown) => void;
    onMomentumScrollEnd: (event: unknown) => void;
  };
  const listOf = (tree: renderer.ReactTestRenderer) => tree.root.findByType('flat-list' as never).props as ListProps;
  /** The reel `page` pages down, as the list's events say it. */
  const at = (page: number) => ({ nativeEvent: { contentOffset: { x: 0, y: PAGE * page } } });
  const slide = (tree: renderer.ReactTestRenderer, id: string) => {
    const list = listOf(tree);
    const index = list.data.findIndex((item) => item.id === id);
    return list.renderItem({ item: list.data[index], index }).props;
  };
  const send = (tree: renderer.ReactTestRenderer, handler: Exclude<keyof ListProps, 'data' | 'renderItem'>, event: unknown) => {
    act(() => {
      listOf(tree)[handler]?.(event);
    });
  };
  const wait = (ms: number) => act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
  /** Waits for every step at rest: the reel opens with its neighbours as shells. */
  async function builtWhole(tree: renderer.ReactTestRenderer, ...ids: string[]) {
    for (let waited = 0; waited < 4000 && !ids.every((id) => slide(tree, id).build === 'full'); waited += 50) await wait(50);
    for (const id of ids) expect(slide(tree, id).build).toBe('full');
  }

  beforeEach(() => {
    platformState.os = 'android';
    // Landed with its own rail drawn: the reel may build its neighbours.
    screenState.zoom.landed = true;
    screenState.zoom.chromeDrawn = true;
  });

  afterEach(() => {
    screenState.zoom.landed = false;
    screenState.zoom.chromeDrawn = false;
  });

  // A drag begun after the last swipe stopped but before Android's stillness
  // check had finished does not stop that check: with the finger then held
  // still, it sends its momentum end mid-drag.
  it('builds nothing while a finger is on the reel, a momentum end mid-drag included', async () => {
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');

    send(tree, 'onScrollBeginDrag', at(1));
    expect(slide(tree, 'post-c').build).toBe('chrome');
    send(tree, 'onMomentumScrollEnd', at(1));
    await wait(450);
    expect(slide(tree, 'post-c').build).toBe('chrome');

    // Let go: a momentum begin, and its end once the reel is still.
    send(tree, 'onScrollEndDrag', at(1));
    send(tree, 'onMomentumScrollBegin', at(1));
    send(tree, 'onMomentumScrollEnd', at(1));
    await wait(450);
    expect(slide(tree, 'post-c').build).not.toBe('chrome');
  }, 10000);

  // Back from Details scrolls a slide's pages from code, and a page taken
  // mid-snap sends its momentum end with the finger down (review of #981):
  // either way the steps wait until that list is let go and still.
  it('builds nothing while a sideways list moves, nor while a finger holds one', async () => {
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    const pages = (event: string) => act(() => {
      slide(tree, 'post-b').onSidewaysScroll?.(event);
    });

    pages('dragBegan');
    pages('momentumEnded');
    await wait(450);
    expect(slide(tree, 'post-c').build).toBe('shell');

    pages('dragEnded');
    pages('momentumBegan');
    await wait(450);
    expect(slide(tree, 'post-c').build).toBe('shell');

    pages('momentumEnded');
    await wait(450);
    expect(slide(tree, 'post-c').build).not.toBe('shell');
  }, 10000);

  // A drag begun before the last swipe's settle had passed the half-page mark
  // read the page in view as the post it had left, and a long drag could bring
  // in the post after next without its rail and caption.
  it('gives the post after next its chrome when a drag begins between two pages', async () => {
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    expect(slide(tree, 'post-d').build).toBe('shell');

    send(tree, 'onScrollBeginDrag', at(1.4));

    expect(slide(tree, 'post-d').build).toBe('chrome');
  });

  // A quick back-and-forth brought a slide back whole, mid-swipe, from a record
  // the next rest had not yet cleared (emulator, 2026-11-30).
  it('forgets what a slide built once it leaves the window', async () => {
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    await builtWhole(tree, 'post-a', 'post-c');

    await swipeTo(tree, 2);
    expect(slide(tree, 'post-a').build).toBe('full');
    act(() => {
      slide(tree, 'post-a').onLeaveWindow?.('post-a');
    });

    expect(slide(tree, 'post-a').build).toBe('shell');
  }, 10000);

  // Every momentum end drew the whole reel again, even with nothing left to build.
  it('draws nothing again when a swipe springs back with nothing left to build', async () => {
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    await builtWhole(tree, 'post-a', 'post-c');
    const before = screenState.renders;

    send(tree, 'onScrollBeginDrag', at(1));
    send(tree, 'onScrollEndDrag', at(1.2));
    send(tree, 'onMomentumScrollBegin', at(1.2));
    send(tree, 'onMomentumScrollEnd', at(1));
    await settle();

    expect(screenState.renders).toBe(before);
  }, 10000);
});

// A guest can generate, so the reel's Recreate opens a guest's own creation in
// the creator, as it does an account's; anyone else's post still asks the guest
// to sign in first.
describe("the reel's Recreate for a guest", () => {
  const creation = (id: string) => ({
    id,
    output_url: `https://cdn.example.com/${id}.png`,
    status: 'succeeded',
    created_at: '2026-10-01T10:00:00.000Z',
    model: 'image-model',
    category: 'image',
    title: `Creation ${id}`,
    prompt: 'A product still',
  });
  const recreateActive = () => act(async () => {
    (screenState.callbacksFor!(activeItem()).onRecreate as () => void)();
  });

  beforeEach(() => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
  });

  it('opens its own creation in the creator, with no sign-in first', async () => {
    authState.api.listGenerations.mockResolvedValue({ generations: [creation('gen-a'), creation('gen-b')] });
    await renderReel('gen-b', { source: 'studio-creations' });
    expect(activeId()).toBe('gen-b');

    await recreateActive();

    expect(routerState.push).toHaveBeenCalledTimes(1);
    expect(routerState.push.mock.calls[0][0]).toMatch(/^\/create\/image\?remix=gen-b&prompt=A\+product\+still&/);
  });

  it('asks it to sign in before recreating a post from the feed', async () => {
    seedLane('guest-1', lanePosts());
    await renderReel('post-b');

    await recreateActive();

    expect(routerState.push).toHaveBeenCalledTimes(1);
    expect(routerState.push.mock.calls[0][0]).toMatchObject({ pathname: '/join', params: { returnTo: expect.any(String) } });
  });

  it('asks a device with no identity at all to sign in, even for a creation', async () => {
    authState.identityUserId = null;
    authState.api.listGenerations.mockResolvedValue({ generations: [creation('gen-b')] });
    await renderReel('gen-b', { source: 'studio-creations' });

    await recreateActive();

    expect(routerState.push.mock.calls[0][0]).toMatchObject({ pathname: '/join' });
  });
});

// The reel's Remix opens the creator on its post, with the row above the
// prompt naming it (poster, title, creator). Home's Remix builds the same link
// through the same `showcaseRemixCreateHref`.
describe("the reel's Remix", () => {
  it('names its post in the creator it opens', async () => {
    vi.mocked(startShowcaseRemix).mockResolvedValueOnce({
      kind: 'started',
      response: { success: true, redirectTo: '/create-image?remix=gen-b&remixPost=post-b' },
      claimedFreeUnlock: false,
    });
    // The row's picture is the post's poster, never its full-size original.
    const poster = {
      id: 'post-b:media', url: 'https://cdn.example.com/post-b.jpg', previewUrl: 'https://cdn.example.com/post-b-poster.webp',
      mediaKind: 'image' as const, contentType: null, originalName: null, width: null, height: null, durationSeconds: null, sortOrder: 0,
    };
    seedLane('viewer-1', lanePosts().map((post) => (
      post.id === 'post-b' ? { ...post, generationId: 'gen-b', canRemix: true, mediaItems: [poster] } : post
    )));
    await renderReel('post-b');

    await act(async () => {
      (screenState.callbacksFor!(activeItem()).onRecreate as () => void)();
    });
    await settle();

    expect(routerState.push).toHaveBeenCalledTimes(1);
    const url = new URL(routerState.push.mock.calls[0][0] as string, 'https://magicbooklet.test');
    expect({ pathname: url.pathname, params: Object.fromEntries(url.searchParams) }).toEqual({
      pathname: '/create/image',
      params: {
        remix: 'gen-b',
        remixPost: 'post-b',
        sourceTitle: 'Post post-b',
        sourceCreator: '@luna',
        sourceThumbnail: 'https://cdn.example.com/post-b-poster.webp',
        // The tap's launch, which the creator waits on for the start's answer.
        [REMIX_LAUNCH_PARAM]: expect.any(String),
      },
    });
  });

  // The creator opened only once the start answered: 0.75 to 1 s on the Pixel 9a
  // against production, up to 4 s (2026-11-03). It now opens at the tap, and the
  // answer confirms it there (`openShowcaseRemix`).
  it('opens the creator at the tap, while the start is still out', async () => {
    const started = deferred<Awaited<ReturnType<typeof startShowcaseRemix>>>();
    vi.mocked(startShowcaseRemix).mockReturnValueOnce(started.promise);
    seedLane('viewer-1', lanePosts().map((post) => (
      post.id === 'post-b' ? { ...post, generationId: 'gen-b', canRemix: true } : post
    )));
    await renderReel('post-b');

    await act(async () => {
      (screenState.callbacksFor!(activeItem()).onRecreate as () => void)();
    });

    expect(routerState.push).toHaveBeenCalledTimes(1);
    const url = new URL(routerState.push.mock.calls[0][0] as string, 'https://magicbooklet.test');
    expect([url.pathname, url.searchParams.get('remix'), url.searchParams.get('remixPost')]).toEqual(['/create/image', 'gen-b', 'post-b']);
    expect(startShowcaseRemix).toHaveBeenCalledWith(expect.objectContaining({
      postId: 'post-b',
      claimFreeUnlock: false,
      onSourceReadable: expect.any(Function),
    }));
    const launch = findRemixLaunch(url.searchParams.get(REMIX_LAUNCH_PARAM), { generationId: 'gen-b', postId: 'post-b' });
    expect(launch?.answer).toBeNull();

    await act(async () => {
      started.resolve({ kind: 'started', response: { success: true, redirectTo: '/create-image?remix=gen-b&remixPost=post-b' }, claimedFreeUnlock: false });
    });
    await settle();

    expect(launch?.answer).toEqual({ kind: 'confirmed' });
    expect(routerState.push).toHaveBeenCalledTimes(1);
  });

  // The unlock sheet is the reel's own Modal, which iOS presents from the reel's
  // screen: under the creator there is none to present it from.
  it('offers an unlock the slide did not know of once the creator it opened has gone', async () => {
    vi.mocked(startShowcaseRemix).mockResolvedValueOnce({ kind: 'unlock-required' });
    seedLane('viewer-1', lanePosts().map((post) => (
      post.id === 'post-b'
        ? {
            ...post,
            generationId: 'gen-b',
            canRemix: true,
            asset: { id: 'bundle-b', postId: 'post-b', title: 'Recipe', accessMode: 'paid', priceUsdCents: 300, previewText: '', allowRemix: true },
          }
        : post
    )));
    const tree = await renderReel('post-b');
    const unlockSheet = () => tree.root.find((node) => node.type === nothing && 'onUnlocked' in node.props).props;

    let leave = () => undefined as void;
    await act(async () => {
      (screenState.callbacksFor!(activeItem()).onRecreate as () => void)();
      // The creator the tap opened, listening for the answer.
      const pushed = new URL(routerState.push.mock.calls[0][0] as string, 'https://magicbooklet.test');
      leave = findRemixLaunch(pushed.searchParams.get(REMIX_LAUNCH_PARAM), { generationId: 'gen-b', postId: 'post-b' })!.subscribe(() => undefined);
    });
    await settle();
    expect(unlockSheet().visible).toBe(false);

    await act(async () => { leave(); });
    await settle();
    expect(unlockSheet().visible).toBe(true);
    expect(dialogs.error).not.toHaveBeenCalled();
  });
});

// The Remix of media made on another platform is its recipe's link out (owner, 2026-12-24).
describe("the reel's Remix of a post made elsewhere", () => {
  const PICTURES = ['one', 'two'].map((key, index) => ({
    id: key, mediaKey: key, url: `https://cdn.example.com/${key}.jpg`, mediaKind: 'image' as const, contentType: null,
    originalName: null, width: 800, height: 1000, durationSeconds: null, sortOrder: index,
  }));
  const linkTo = (url: string, keys: string[] = []) => ({
    id: 'link', type: 'remix_link', title: 'Remix link', externalUrl: url, sortOrder: 0,
    scope: keys.length > 0 ? { kind: 'media', mediaKeys: keys } : { kind: 'all' },
  });
  const previewOf = (link: ReturnType<typeof linkTo>) => ({
    itemPreviews: [{ id: link.id, type: link.type, title: link.title, scope: link.scope }], itemCounts: { remix_link: 1 },
  });
  const seed = (link: ReturnType<typeof linkTo>, asset: Record<string, unknown> = {}) => seedLane(authState.identityUserId, lanePosts().map((post) => (
    post.id === 'post-b'
      ? {
          ...post,
          remixCapability: 'unsupported',
          mediaItems: PICTURES,
          asset: {
            id: 'bundle-b', postId: 'post-b', title: 'Recipe', accessMode: 'free', priceUsdCents: 0, previewText: '', allowRemix: false,
            resourceKinds: ['link'], lockedPreview: previewOf(link), itemCounts: { remix_link: 1 }, ...asset,
          },
        } as unknown as ShowcaseFeedItem
      : post
  )));
  const readsAs = (link: ReturnType<typeof linkTo>, over: Record<string, unknown> = {}) => {
    authState.api.getMarketplaceResourceDetail.mockResolvedValue({
      bundle: {
        id: 'bundle-b', status: 'published', title: 'Recipe', accessMode: 'free', priceUsdCents: 0, resourceKinds: ['link'],
        viewerCanAccess: true, viewerIsOwner: false, viewerHasPurchased: true, purchasedRevision: null,
        resources: { items: [link], sections: [] }, lockedPreview: previewOf(link), ...over,
      },
    });
  };
  const pressRow = async () => {
    await act(async () => { (screenState.callbacksFor!(activeItem()).onRecreate as () => void)(); });
    await settle();
  };
  const unlockSheet = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => node.type === nothing && 'onUnlocked' in node.props).props;
  /** The asking the post's Details page has to answer, taken back once read. */
  const ledTo = () => {
    let at = 0;
    function Probe() {
      at = useRemixLinkLead('post-b');
      return null;
    }
    act(() => { trees.push(renderer.create(<Probe />)); });
    const asked = at;
    act(() => { answerRemixLinkLead(asked); });
    return asked > 0;
  };

  beforeEach(() => {
    authState.api.getMarketplaceResourceDetail.mockReset();
    authState.api.unlockFreeBundle.mockReset();
    dialogs.confirm.mockResolvedValue(false);
  });

  it('asks before it leaves for the link of a recipe the reader has', async () => {
    const link = linkTo('https://higgsfield.ai/share/made-up-id');
    seed(link, { viewerHasUnlocked: true });
    readsAs(link);
    await renderReel('post-b');
    await pressRow();
    expect(dialogs.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Remix on Higgsfield?' }));
    expect(startShowcaseRemix).not.toHaveBeenCalled();
    expect(routerState.push).not.toHaveBeenCalled();
  });

  // Review of #1209: the row knew no picture, and sold the whole recipe on one with no link.
  it('sells nothing from a picture the link is not for, and says so', async () => {
    seed(linkTo('https://higgsfield.ai/share/made-up-id', ['two']), { accessMode: 'paid', priceUsdCents: 900 });
    const tree = await renderReel('post-b');
    await pressRow();
    expect(dialogs.message).toHaveBeenCalledWith(expect.objectContaining({ title: 'No remix link here' }));
    expect(unlockSheet(tree).visible).toBe(false);
    expect(authState.api.getMarketplaceResourceDetail).not.toHaveBeenCalled();
  });

  it('offers a paid recipe on its sheet, and claims nothing', async () => {
    const link = linkTo('https://higgsfield.ai/share/made-up-id');
    seed(link, { accessMode: 'paid', priceUsdCents: 900 });
    readsAs(link, { accessMode: 'paid', priceUsdCents: 900, viewerCanAccess: false, viewerHasPurchased: false, resources: null });
    const tree = await renderReel('post-b');
    await pressRow();
    expect(unlockSheet(tree).visible).toBe(true);
    expect(authState.api.unlockFreeBundle).not.toHaveBeenCalled();

    // Paid for, with a read that is a moment behind: it says so, and is never offered again.
    await act(async () => { unlockSheet(tree).onClose(); });
    await act(async () => { await unlockSheet(tree).onUnlocked(activeItem()); });
    await settle();
    expect(unlockSheet(tree).visible).toBe(false);
    expect(dialogs.error).toHaveBeenCalledTimes(1);

    // Then on to the link, by the item in hand, which still says it is for sale.
    readsAs(link);
    queryClient.removeQueries({ queryKey: ['post-resource-bundle'] });
    await act(async () => { await unlockSheet(tree).onUnlocked(activeItem()); });
    await settle();
    expect(dialogs.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Remix on Higgsfield?' }));
    expect(authState.api.unlockFreeBundle).not.toHaveBeenCalled();
  });

  it('opens the sheet at the price it has just read, not the list\'s', async () => {
    const link = linkTo('https://higgsfield.ai/share/made-up-id');
    seed(link, { accessMode: 'paid', priceUsdCents: 1200 });
    readsAs(link, { accessMode: 'paid', priceUsdCents: 900, viewerCanAccess: false, viewerHasPurchased: false, resources: null });
    const tree = await renderReel('post-b');
    expect(unlockSheet(tree).priceNow).toBeNull();
    await pressRow();
    expect(unlockSheet(tree)).toMatchObject({ visible: true, priceNow: 900 });
  });

  it('opens the link of the picture in view, on a post where it is for that one alone', async () => {
    const link = linkTo('https://higgsfield.ai/share/made-up-id', ['one']);
    seed(link, { viewerHasUnlocked: true });
    readsAs(link);
    const tree = await renderReel('post-b');
    await pressRow();
    expect(dialogs.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Remix on Higgsfield?' }));

    // Turned to the other picture before the answer came: nothing is asked about the first.
    dialogs.confirm.mockClear();
    queryClient.removeQueries({ queryKey: ['post-resource-bundle'] });
    const read = await authState.api.getMarketplaceResourceDetail();
    const answer = deferred<unknown>();
    authState.api.getMarketplaceResourceDetail.mockReturnValueOnce(answer.promise);
    await act(async () => { (screenState.callbacksFor!(activeItem()).onRecreate as () => void)(); });
    const list = tree.root.findByType('flat-list' as never).props as {
      renderItem: (info: { item: ImmersivePreviewItem; index: number }) => React.ReactElement<{ onPageChange: (itemId: string, pageKey: string) => void }>;
    };
    const pages = buildImmersiveSlidePages(activeItem());
    act(() => { list.renderItem({ item: activeItem(), index: 1 }).props.onPageChange('post-b', slidePageKey(pages[1])); });
    await act(async () => { answer.resolve(read); });
    await settle();
    expect(dialogs.confirm).not.toHaveBeenCalled();
  });

  it('asks a signed-out reader to join before a free recipe is taken, and brings them back', async () => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
    seed(linkTo('https://higgsfield.ai/share/made-up-id'));
    await renderReel('post-b');
    await pressRow();
    expect(routerState.push.mock.calls[0][0]).toMatchObject({ pathname: '/join', params: { returnTo: expect.any(String) } });
    expect(authState.api.unlockFreeBundle).not.toHaveBeenCalled();
  });

  it('leads to the recipe on the Details page for a link it will not name, and for a price the list did not have', async () => {
    const strange = linkTo('https://kling.ai-app.example.com/x');
    seed(strange, { viewerHasUnlocked: true });
    readsAs(strange);
    const reel = await renderReel('post-b');
    // The slide in view, as it hands the reel its way to the Details page.
    const list = reel.root.findByType('flat-list' as never).props as {
      renderItem: (info: { item: ImmersivePreviewItem; index: number }) => React.ReactElement<{ activeSlideRef: { current: unknown } }>;
    };
    const openDetails = vi.fn();
    list.renderItem({ item: activeItem(), index: 1 }).props.activeSlideRef.current = { openDetails, showMedia: vi.fn() };
    await pressRow();
    expect(dialogs.confirm).not.toHaveBeenCalled();
    expect(openDetails).toHaveBeenCalledTimes(1);
    expect(ledTo()).toBe(true);

    const priced = linkTo('https://higgsfield.ai/share/made-up-id');
    queryClient.clear();
    seed(priced);
    readsAs(priced, { accessMode: 'paid', priceUsdCents: 900, viewerCanAccess: false, viewerHasPurchased: false, resources: null });
    authState.api.unlockFreeBundle.mockRejectedValue(Object.assign(new Error('This recipe has a price now.'), { status: 400 }));
    const tree = await renderReel('post-b');
    await pressRow();
    expect(ledTo()).toBe(true);
    expect(unlockSheet(tree).visible).toBe(false);
    expect(dialogs.error).not.toHaveBeenCalled();
  });
});

// Product decision D7 (2026-10-14): Undo is a preference delete, offered for
// five seconds, and the post returns to the index it left.
describe('Undo after Not interested or Hide in the reel', () => {
  const ALL = ['post-a', 'post-b', 'post-c', 'post-d'];
  const postB = () => feedItem('post-b', luna, 'delivery-b');

  it('offers Undo above the safe area, and puts the post back at its index and the reel on it once the server took the choice back', async () => {
    const laneKey = seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    const undo = deferred<{ ok: boolean; removed: boolean }>();
    authState.api.undoFeedFeedback.mockReturnValueOnce(undo.promise);

    await chooseNotInterested();

    expect(activeId()).toBe('post-c');
    expect(reelIds(tree)).toEqual(['post-a', 'post-c', 'post-d']);
    const { notice, bottomOffset } = undoNoticeProps(tree);
    expect(notice).toMatchObject({ id: expect.stringMatching(/^showcase:/), message: 'Post hidden' });
    // Above the safe area (24 here), below the rail (which starts 96 above it).
    expect(bottomOffset).toBeGreaterThan(24);
    expect(bottomOffset).toBeLessThan(24 + 96);
    // The notice speaks for the choice; the reel announces nothing of its own.
    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();

    await pressUndo(tree);

    expect(authState.api.undoFeedFeedback.mock.calls).toEqual([[{ feedbackType: 'not_interested', postId: 'post-b' }]]);
    expect(undoNoticeProps(tree).notice).toBeNull();
    // Nothing comes back before the server has answered.
    expect(reelIds(tree)).toEqual(['post-a', 'post-c', 'post-d']);
    expect(laneIds(laneKey)).toEqual(['post-a', 'post-c', 'post-d']);
    expect(activeId()).toBe('post-c');

    await act(async () => {
      undo.resolve({ ok: true, removed: true });
    });
    await settle();

    expect(reelIds(tree)).toEqual(ALL);
    expect(laneIds(laneKey)).toEqual(ALL);
    expect(activeId()).toBe('post-b');
    expect(dialogs.message).not.toHaveBeenCalled();
    expect(haptic.error).not.toHaveBeenCalled();
    expect(routerState.back).not.toHaveBeenCalled();
    // A preference delete, not a feed event: the only event is the choice.
    expect(sentEventTypes()).toEqual(['not_interested']);
  });

  it("brings back every post Hide took, each at its index, and the reel to the one the reader was on", async () => {
    const laneKey = seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');

    await act(async () => {
      (screenState.callbacksFor!(activeItem()).onHideCreator as () => void)();
    });
    await settle();

    expect(activeId()).toBe('post-d');
    expect(reelIds(tree)).toEqual(['post-a', 'post-d']);
    expect(undoNoticeProps(tree).notice?.message).toBe('Creator hidden');

    await pressUndo(tree);

    expect(authState.api.undoFeedFeedback.mock.calls).toEqual([[{ feedbackType: 'hide_creator', creatorId: 'creator-luna' }]]);
    expect(reelIds(tree)).toEqual(ALL);
    expect(laneIds(laneKey)).toEqual(ALL);
    expect(activeId()).toBe('post-b');
  });

  it('keeps a page the lane loaded while the notice was up', async () => {
    const laneKey = seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');

    await chooseNotInterested();
    // The reader pages on under the notice: the lane's next page lands.
    act(() => {
      queryClient.setQueryData<InfiniteData<ShowcaseFeedResponse>>(laneKey, (data) => data && {
        pages: [...data.pages, { ...data.pages[0], items: [feedItem('post-e', nova, 'delivery-e')] }],
        pageParams: [...data.pageParams, { offset: 4 }],
      });
    });
    await settle();
    expect(reelIds(tree)).toEqual(['post-a', 'post-c', 'post-d', 'post-e']);

    await pressUndo(tree);

    expect(laneIds(laneKey)).toEqual([...ALL, 'post-e']);
    expect(reelIds(tree)).toEqual([...ALL, 'post-e']);
    expect(activeId()).toBe('post-b');
  });

  it('keeps the post hidden, and says so, when the server refuses the undo', async () => {
    const laneKey = seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    authState.api.undoFeedFeedback.mockRejectedValueOnce(new Error('Network request failed'));

    await chooseNotInterested();
    await pressUndo(tree);

    expect(reelIds(tree)).toEqual(['post-a', 'post-c', 'post-d']);
    expect(laneIds(laneKey)).toEqual(['post-a', 'post-c', 'post-d']);
    expect(activeId()).toBe('post-c');
    expect(haptic.error).toHaveBeenCalledTimes(1);
    expect(dialogs.message.mock.calls).toEqual([[{
      title: 'Couldn’t undo',
      message: 'The post is still hidden. Check your connection and try again.',
    }]]);
  });

  it('waits for its own choice to reach the server before taking it back', async () => {
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    const sent = deferred<void>();
    authState.api.recordShowcaseFeedEvent.mockImplementation((request) => (
      request.eventType === 'not_interested' ? sent.promise : Promise.resolve()
    ));

    await chooseNotInterested();
    await pressUndo(tree);
    // Sent first, the delete could land before the row it deletes.
    expect(authState.api.undoFeedFeedback).not.toHaveBeenCalled();

    await act(async () => {
      sent.resolve();
    });
    await settle();

    expect(authState.api.undoFeedFeedback).toHaveBeenCalledTimes(1);
    expect(reelIds(tree)).toEqual(ALL);
    expect(activeId()).toBe('post-b');
  });

  it('takes the notice down, puts the post back and says so when the choice fails to send', async () => {
    const laneKey = seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    authState.api.recordShowcaseFeedEvent.mockImplementation((request) => (
      request.eventType === 'not_interested' ? Promise.reject(new Error('Network request failed')) : Promise.resolve()
    ));

    await chooseNotInterested();

    expect(undoNoticeProps(tree).notice).toBeNull();
    expect(reelIds(tree)).toEqual(ALL);
    expect(laneIds(laneKey)).toEqual(ALL);
    expect(activeId()).toBe('post-b');
    expect(dialogs.message.mock.calls).toEqual([[{
      title: 'Couldn’t update your feed',
      message: 'The post was restored. Check your connection and try again.',
    }]]);
  });

  it('says one thing when the choice fails to send while its Undo waits for it', async () => {
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    const sent = deferred<void>();
    authState.api.recordShowcaseFeedEvent.mockImplementation((request) => (
      request.eventType === 'not_interested' ? sent.promise : Promise.resolve()
    ));
    authState.api.undoFeedFeedback.mockRejectedValueOnce(new Error('Network request failed'));

    await chooseNotInterested();
    await pressUndo(tree);
    await act(async () => {
      sent.reject(new Error('Network request failed'));
    });
    await settle();

    // A failed send may still have written the row, so the undo still goes out.
    expect(authState.api.undoFeedFeedback).toHaveBeenCalledTimes(1);
    // The failed send already put the post back and said so; "still hidden" would be wrong.
    expect(reelIds(tree)).toEqual(ALL);
    expect(activeId()).toBe('post-b');
    expect(dialogs.message.mock.calls.map(([options]) => options.title)).toEqual(['Couldn’t update your feed']);
    expect(haptic.error).not.toHaveBeenCalled();
  });

  it('sends nothing for a device with no session, and clears its memory of the removal', async () => {
    authState.user = null;
    authState.identityUserId = null;
    const laneKey = seedLane(null, lanePosts());
    const tree = await renderReel('post-b');

    await chooseNotInterested();
    expect(filterAnonymousSessionShowcaseFeedItems([postB()])).toEqual([]);
    expect(reelIds(tree)).toEqual(['post-a', 'post-c', 'post-d']);

    await pressUndo(tree);

    expect(authState.api.undoFeedFeedback).not.toHaveBeenCalled();
    expect(filterAnonymousSessionShowcaseFeedItems([postB()]).map((item) => item.id)).toEqual(['post-b']);
    expect(reelIds(tree)).toEqual(ALL);
    expect(laneIds(laneKey)).toEqual(ALL);
    expect(activeId()).toBe('post-b');
  });

  // D1: an app guest's anonymous session is a user to the feed; its choice is
  // stored under that id, so its Undo goes to the server too.
  it("takes a guest's choice back under the guest's session, and clears the device's memory once the server answered", async () => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
    const laneKey = seedLane('guest-1', lanePosts());
    const tree = await renderReel('post-b');
    const undo = deferred<{ ok: boolean; removed: boolean }>();
    authState.api.undoFeedFeedback.mockReturnValueOnce(undo.promise);

    await chooseNotInterested();
    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
    await pressUndo(tree);

    expect(authState.api.undoFeedFeedback.mock.calls).toEqual([[{ feedbackType: 'not_interested', postId: 'post-b' }]]);
    expect(filterAnonymousSessionShowcaseFeedItems([postB()])).toEqual([]);

    await act(async () => {
      undo.resolve({ ok: true, removed: true });
    });
    await settle();

    expect(filterAnonymousSessionShowcaseFeedItems([postB()]).map((item) => item.id)).toEqual(['post-b']);
    expect(reelIds(tree)).toEqual(ALL);
    expect(laneIds(laneKey)).toEqual(ALL);
    expect(activeId()).toBe('post-b');
  });

  it('leaves a reel the choice empties once it is sent, as before, with no Undo', async () => {
    seedLane('viewer-1', [feedItem('post-b', luna, 'delivery-b')]);
    const tree = await renderReel('post-b');

    await chooseNotInterested();

    expect(routerState.back).toHaveBeenCalledTimes(1);
    expect(screenState.zoom.dismiss).not.toHaveBeenCalled();
    expect(tree.root.findAllByType('feed-undo-notice' as never)).toHaveLength(0);
    expect(dialogs.message).not.toHaveBeenCalled();
  });

  it('drops a notice still showing when a later choice empties the reel; that earlier choice stands', async () => {
    const laneKey = seedLane('viewer-1', [feedItem('post-b', luna, 'delivery-b'), feedItem('post-d', nova, 'delivery-d')]);
    const tree = await renderReel('post-b');
    await chooseNotInterested();
    expect(activeId()).toBe('post-d');
    expect(undoNoticeProps(tree).notice?.message).toBe('Post hidden');

    // The second choice empties the reel, and fails to send: post-d comes back.
    authState.api.recordShowcaseFeedEvent.mockImplementation((request) => (
      request.postId === 'post-d' ? Promise.reject(new Error('Network request failed')) : Promise.resolve()
    ));
    await chooseNotInterested();

    expect(reelIds(tree)).toEqual(['post-d']);
    expect(laneIds(laneKey)).toEqual(['post-d']);
    expect(undoNoticeProps(tree).notice).toBeNull();
    expect(routerState.back).not.toHaveBeenCalled();
  });
});

describe('Delete creation from the reel', () => {
  const creation = (id: string) => ({
    id,
    output_url: `https://cdn.example.com/${id}.png`,
    status: 'succeeded',
    created_at: '2026-10-01T10:00:00.000Z',
    model: 'image-model',
    category: 'image',
    title: `Creation ${id}`,
    prompt: 'A product still',
  });

  /** A reel a creation's alert opens: the recent library window, around that creation. */
  async function renderCreationsReel(initialId: string, generations: Array<ReturnType<typeof creation>>) {
    authState.api.listGenerations.mockResolvedValue({ generations });
    routerState.params = { source: 'studio-creations', initialId };
    let tree!: renderer.ReactTestRenderer;
    act(() => {
      tree = renderer.create(
        <QueryClientProvider client={queryClient}>
          <ImmersivePreviewViewerScreen />
        </QueryClientProvider>
      );
    });
    trees.push(tree);
    await settle();
    return tree;
  }

  async function deleteActive() {
    dialogs.confirm.mockResolvedValue(true);
    authState.api.deleteGeneration.mockResolvedValue({ success: true, deleted: true, linkedPostRetained: false, message: '' });
    const actions = actionsFor(activeItem());
    expect(actions.actions).toContain('delete-creation');
    await act(async () => {
      actions.handleAction('delete-creation');
    });
    await settle();
  }

  // As a blocked creator's posts do: the reader moves on, the reel stays.
  it('moves on to the next creation and takes the deleted one out', async () => {
    const tree = await renderCreationsReel('gen-b', [creation('gen-a'), creation('gen-b'), creation('gen-c')]);
    expect(activeId()).toBe('gen-b');

    await deleteActive();

    expect(authState.api.deleteGeneration).toHaveBeenCalledWith('gen-b');
    expect(activeId()).toBe('gen-c');
    expect(reelIds(tree)).toEqual(['gen-a', 'gen-c']);
    expect(haptic.success).toHaveBeenCalledTimes(1);
    expect(routerState.back).not.toHaveBeenCalled();
    // A deleted creation used to send the reader to Profile's Posts.
    expect(routerState.replace).not.toHaveBeenCalled();
  });

  it('leaves the reel when the creation was all it held', async () => {
    await renderCreationsReel('gen-b', [creation('gen-b')]);

    await deleteActive();

    expect(routerState.back).toHaveBeenCalledTimes(1);
    expect(routerState.replace).not.toHaveBeenCalled();
  });
});

// Audit 02-6, 02-5, 02-8: a reel opened on a creator's page reads and pages
// the page's own grid, leaves for Explore after a Block, and reads no
// creator's grid again for a Block.
describe("a reel opened on a creator's page", () => {
  const CREATOR_ROUTE = { source: 'creator-profile', creatorUsername: 'luna' };
  const GRID_KEY = ['creator-profile', 'infinite', 'luna'] as const;
  const lunaPost = (id: string) => feedItem(id, luna, `unused-${id}`);

  function creatorPage(items: ShowcaseFeedItem[], { offset = 0, hasMore = false } = {}): CreatorProfileResponse {
    return {
      profile: {
        id: luna.id,
        username: luna.username,
        displayName: 'Luna',
        bio: null,
        avatarUrl: null,
        coverUrl: null,
        websiteUrl: null,
        twitterHandle: null,
        instagramHandle: null,
        tiktokHandle: null,
        location: null,
      },
      items,
      pageInfo: { hasMore, nextOffset: hasMore ? offset + 24 : null, nextLimit: null, limit: 24, offset },
      viewer: { isOwner: false, isFollowing: true, blockedByViewer: false },
    };
  }

  function seedGrid(pages: CreatorProfileResponse[]) {
    queryClient.setQueryData<InfiniteData<CreatorProfileResponse>>(GRID_KEY, {
      pages,
      pageParams: pages.map((page) => page.pageInfo.offset),
    });
  }

  const gridPages = () => queryClient.getQueryData<InfiniteData<CreatorProfileResponse>>(GRID_KEY)?.pages;
  const gridIds = () => gridPages()?.flatMap((page) => page.items.map((item) => item.id));
  const listProps = (tree: renderer.ReactTestRenderer) => tree.root.findByType('flat-list' as never).props as {
    onEndReached?: () => void;
    ListFooterComponent: React.ReactElement<{ state: string }> | null;
  };

  it("opens on the page's grid, in its order, and reads nothing of its own", async () => {
    seedGrid([creatorPage([lunaPost('luna-1'), lunaPost('luna-2'), lunaPost('luna-3')], { hasMore: true })]);
    const tree = await renderReel('luna-2', CREATOR_ROUTE);

    expect(activeId()).toBe('luna-2');
    expect(reelIds(tree)).toEqual(['luna-1', 'luna-2', 'luna-3']);
    // The 48-post window the reel used to read for itself.
    expect(authState.api.getCreatorProfile).not.toHaveBeenCalled();
    expect(authState.api.getShowcasePost).not.toHaveBeenCalled();
    // More pages to come: no closing slide yet.
    expect(listProps(tree).ListFooterComponent).toBeNull();
  });

  it("pages on from its last post through the grid's offsets, and closes at the grid's end", async () => {
    seedGrid([creatorPage([lunaPost('luna-1'), lunaPost('luna-2')], { hasMore: true })]);
    authState.api.getCreatorProfile.mockResolvedValueOnce(creatorPage([lunaPost('luna-3')], { offset: 24 }));
    const tree = await renderReel('luna-2', CREATOR_ROUTE);

    await act(async () => {
      listProps(tree).onEndReached!();
    });
    await settle();

    expect(authState.api.getCreatorProfile.mock.calls).toEqual([['luna', { limit: 24, offset: 24 }]]);
    expect(reelIds(tree)).toEqual(['luna-1', 'luna-2', 'luna-3']);
    // The page under the reel holds the same pages.
    expect(gridIds()).toEqual(['luna-1', 'luna-2', 'luna-3']);
    expect(listProps(tree).onEndReached).toBeUndefined();
    expect(listProps(tree).ListFooterComponent?.props.state).toBe('end');
    expect(activeId()).toBe('luna-2');
  });

  it("goes on to Explore after a Block, leaves the page saying who was blocked, and reads no creator's grid again", async () => {
    seedGrid([creatorPage([lunaPost('luna-1'), lunaPost('luna-2')], { hasMore: true })]);
    const laneKey = seedLane('viewer-1', lanePosts());
    queryClient.setQueryData(['creator-follow-state', luna.id], { following: true });
    await renderReel('luna-2', CREATOR_ROUTE);

    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    dialogs.confirm.mockResolvedValue(true);
    authState.api.blockUser.mockResolvedValue({ success: true });
    const actions = actionsFor(activeItem());
    await act(async () => {
      actions.handleAction('block-user');
    });
    await settle();

    expect(authState.api.blockUser).toHaveBeenCalledWith('creator-luna');
    // Back would have landed on the page of the person just blocked.
    expect(routerState.replace.mock.calls).toEqual([['/(tabs)/showcase']]);
    expect(routerState.back).not.toHaveBeenCalled();
    expect(screenState.zoom.dismiss).not.toHaveBeenCalled();
    // The page left behind says "You blocked @luna", from its cache.
    expect(gridPages()).toEqual([expect.objectContaining({
      items: [],
      viewer: expect.objectContaining({ blockedByViewer: true, isFollowing: false }),
      pageInfo: expect.objectContaining({ hasMore: false }),
    })]);
    expect(queryClient.getQueryData(['creator-follow-state', luna.id])).toEqual({ following: false });
    // Her posts leave the lanes too, and nothing is read again but the Saved list and its count.
    expect(laneIds(laneKey)).toEqual(['post-a', 'post-d']);
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey))
      .toEqual([['home-shelf'], ['profile-saved-media', 'viewer-1'], ['profile', 'viewer-1']]);
    expect(authState.api.getCreatorProfile).not.toHaveBeenCalled();
    expect(haptic.success).toHaveBeenCalledTimes(1);
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith('@luna blocked.');
  });

  it("fills the heart from the grid's pages, and the tile under the reel counts the save", async () => {
    seedGrid([creatorPage([lunaPost('luna-1'), lunaPost('luna-2')])]);
    authState.api.saveShowcasePost.mockResolvedValue({ success: true, isSaved: true, saveCount: 1, changed: true });
    await renderReel('luna-2', CREATOR_ROUTE);
    expect(activeItem().isSaved).toBe(false);

    await act(async () => {
      (screenState.callbacksFor!(activeItem()).onSave as (item: ImmersivePreviewItem) => void)(activeItem());
    });
    await settle();

    // Through the saver notice, for the signed-in account.
    expect(saverNotice.fields).toHaveBeenCalledWith('viewer-1', true);
    expect(authState.api.saveShowcasePost).toHaveBeenCalledWith('luna-2', {
      shouldSave: true,
      sourceSurface: 'mobile-viewer',
      creatorSeesSaver: true,
    });
    expect(activeItem()).toMatchObject({ id: 'luna-2', isSaved: true, saveCount: 1 });
    expect(gridPages()?.[0].items[1]).toMatchObject({ id: 'luna-2', isSaved: true, saveCount: 1 });
    expect(gridPages()?.[0].profile.id).toBe(luna.id);
  });

  it('sends a reel save by a viewer the notice is still telling as one the creator hears nothing of', async () => {
    seedGrid([creatorPage([lunaPost('luna-1'), lunaPost('luna-2')])]);
    authState.api.saveShowcasePost.mockResolvedValue({ success: true, isSaved: true, saveCount: 1, changed: true });
    saverNotice.fields.mockReturnValueOnce({ saverNotYetTold: true });
    await renderReel('luna-2', CREATOR_ROUTE);

    await act(async () => {
      (screenState.callbacksFor!(activeItem()).onSave as (item: ImmersivePreviewItem) => void)(activeItem());
    });
    await settle();

    expect(authState.api.saveShowcasePost).toHaveBeenCalledWith('luna-2', {
      shouldSave: true,
      sourceSurface: 'mobile-viewer',
      saverNotYetTold: true,
    });
  });

  it('counts a comment written in the reel on the post the grid holds', async () => {
    seedGrid([creatorPage([lunaPost('luna-1'), lunaPost('luna-2')])]);
    const tree = await renderReel('luna-2', CREATOR_ROUTE);
    const sheet = tree.root.find((node) => typeof node.props.onCommentCountChange === 'function');

    await act(async () => {
      (sheet.props.onCommentCountChange as (count: number) => void)(3);
    });
    await settle();

    expect(gridPages()?.[0].items[1]).toMatchObject({ id: 'luna-2', commentCount: 3 });
    expect(activeItem()).toMatchObject({ id: 'luna-2', commentCount: 3 });
  });

  it('takes a reported post out of the reel and the grid, so the next page does not bring it back', async () => {
    seedGrid([creatorPage([lunaPost('luna-1'), lunaPost('luna-2'), lunaPost('luna-3')], { hasMore: true })]);
    authState.api.getCreatorProfile.mockResolvedValueOnce(creatorPage([lunaPost('luna-4')], { offset: 24 }));
    const tree = await renderReel('luna-2', CREATOR_ROUTE);

    await act(async () => {
      (screenState.callbacksFor!(activeItem()).onReported as (item: ImmersivePreviewItem) => void)(activeItem());
    });
    await settle();

    expect(activeId()).toBe('luna-3');
    expect(reelIds(tree)).toEqual(['luna-1', 'luna-3']);
    expect(gridIds()).toEqual(['luna-1', 'luna-3']);

    await act(async () => {
      listProps(tree).onEndReached!();
    });
    await settle();

    expect(reelIds(tree)).toEqual(['luna-1', 'luna-3', 'luna-4']);
    expect(authState.api.getShowcasePost).not.toHaveBeenCalled();
    expect(routerState.back).not.toHaveBeenCalled();
  });
});

describe("the reel's save", () => {
  type SaveHandler = (item: ImmersivePreviewItem) => void;
  type SaveAnswer = { success: boolean; isSaved: boolean; saveCount: number; changed: boolean };

  const reelItem = (tree: renderer.ReactTestRenderer, id: string) => {
    const item = (tree.root.findByType('flat-list' as never).props.data as ImmersivePreviewItem[]).find((candidate) => candidate.id === id);
    expect(item).toBeDefined();
    return item!;
  };

  async function tapSave(tree: renderer.ReactTestRenderer, id: string) {
    await act(async () => {
      (screenState.callbacksFor!(reelItem(tree, id)).onSave as SaveHandler)(reelItem(tree, id));
    });
    await settle();
  }

  function answerEveryTap() {
    authState.api.saveShowcasePost.mockImplementation(async (_postId: string, options: { shouldSave: boolean }) => ({
      success: true,
      isSaved: options.shouldSave,
      saveCount: options.shouldSave ? 1 : 0,
      changed: true,
    }));
  }

  afterEach(() => {
    authState.api.saveShowcasePost.mockReset();
  });

  // Review finding #11: the saver notice a save brings up is read first.
  it('queues "Saved" and "Removed from saved" behind what VoiceOver is reading, on iOS', async () => {
    seedLane('viewer-1', lanePosts());
    answerEveryTap();
    const tree = await renderReel('post-b');

    await tapSave(tree, 'post-b');
    await tapSave(tree, 'post-b');

    expect(vi.mocked(AccessibilityInfo.announceForAccessibilityWithOptions).mock.calls).toEqual([
      ['Saved', { queue: true }],
      ['Removed from saved', { queue: true }],
    ]);
    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();
  });

  it('announces them as before on Android, which has no queue', async () => {
    platformState.os = 'android';
    seedLane('viewer-1', lanePosts());
    answerEveryTap();
    const tree = await renderReel('post-b');

    await tapSave(tree, 'post-b');
    await tapSave(tree, 'post-b');

    expect(vi.mocked(AccessibilityInfo.announceForAccessibility).mock.calls).toEqual([['Saved'], ['Removed from saved']]);
    expect(AccessibilityInfo.announceForAccessibilityWithOptions).not.toHaveBeenCalled();
  });

  // Review finding #21: decided at the tap, however long the request waits.
  describe('tapped while an earlier one is on the wire and the notice is up', () => {
    let unsubscribe = () => {};

    beforeEach(() => {
      saverNotice.useReal = true;
      // The root layout's bar, which draws the notice.
      unsubscribe = saverNotice.real!.subscribeToSaverNotice(() => {});
    });

    afterEach(() => {
      unsubscribe();
      saverNotice.real!.resetSaverNoticeForTests();
      saverNotice.useReal = false;
    });

    it('sends it telling the creator nothing after the notice was read, and the save tapped after that names the saver', async () => {
      const notice = saverNotice.real!;
      seedLane('viewer-1', lanePosts());
      const answers: Array<ReturnType<typeof deferred<SaveAnswer>>> = [];
      authState.api.saveShowcasePost.mockImplementation(() => {
        const answer = deferred<SaveAnswer>();
        answers.push(answer);
        return answer.promise;
      });
      const tree = await renderReel('post-b');

      await tapSave(tree, 'post-b');
      expect(notice.readSaverNotice()).toMatchObject({ accountId: 'viewer-1' });
      await tapSave(tree, 'post-c');
      // One request on the wire; the second waits behind it.
      expect(authState.api.saveShowcasePost).toHaveBeenCalledTimes(1);

      // OK on the notice while the second waits; then a third save.
      await act(async () => {
        notice.settleSaverNotice(notice.readSaverNotice()!.id, 'closed');
      });
      expect(notice.readSaverNotice()).toBeNull();
      await tapSave(tree, 'post-d');
      expect(authState.api.saveShowcasePost).toHaveBeenCalledTimes(1);

      await act(async () => {
        answers[0].resolve({ success: true, isSaved: true, saveCount: 1, changed: true });
      });
      await settle();
      await act(async () => {
        answers[1].resolve({ success: true, isSaved: true, saveCount: 1, changed: true });
      });
      await settle();

      expect(authState.api.saveShowcasePost.mock.calls).toEqual([
        ['post-b', { shouldSave: true, sourceSurface: 'mobile-viewer', saverNotYetTold: true }],
        ['post-c', { shouldSave: true, sourceSurface: 'mobile-viewer', saverNotYetTold: true }],
        ['post-d', { shouldSave: true, sourceSurface: 'mobile-viewer', creatorSeesSaver: true }],
      ]);
    });
  });
});

// A shared link, a push or a deep link opens the post page (`app/post/[id].tsx`),
// which reads the post and sends a media post on here with no lane. The reel
// used to read that post again, beside a For you page, and draw nothing until
// both had answered; and that page served a dozen posts to everyone who opened
// a link, swiped on or not (archive/perf-loop-2026-11-24, app-static "New since" 1).
describe('a reel a link opened', () => {
  const LINK_ROUTE = { source: 'showcase-feed' };
  // The post as the post page read it on its own: no feed delivered it.
  const linkedPost = (): ShowcaseFeedItem => ({ ...feedItem('post-link', luna, 'unused'), recommendation: undefined });
  const forYouPage = (items: ShowcaseFeedItem[]) => ({
    items,
    feedSessionId: 'session-9',
    algorithmVersion: 'for-you-rules-v4',
    nextCursor: null,
    pageInfo: { hasMore: false, nextOffset: null },
  });
  const listProps = (tree: renderer.ReactTestRenderer) => tree.root.findByType('flat-list' as never).props as {
    ListFooterComponent: React.ReactElement<{ state: string; onRetry: () => void }> | null;
  };
  const footerState = (tree: renderer.ReactTestRenderer) => listProps(tree).ListFooterComponent?.props.state ?? null;

  /** What the post page leaves in the cache before it redirects. */
  function seedPostPageRead(item = linkedPost()) {
    queryClient.setQueryData(['showcase-post', item.id, 'viewer-1'], { success: true, item });
  }

  /** A swipe that comes back to rest on the post (too short to leave it). */
  async function swipeAndRest(tree: renderer.ReactTestRenderer) {
    await swipeTo(tree, 0);
  }

  it('draws the post the post page read at once, and asks the server for nothing', async () => {
    seedPostPageRead();
    const tree = await renderReel('post-link', LINK_ROUTE);

    expect(reelIds(tree)).toEqual(['post-link']);
    expect(activeId()).toBe('post-link');
    expect(authState.api.getShowcasePost).not.toHaveBeenCalled();
    expect(authState.api.getShowcaseFeed).not.toHaveBeenCalled();
    // A page to swipe to, which says it is loading until the reader gets there.
    expect(footerState(tree)).toBe('loading');
  });

  // Asked once the swipe is at rest, never as it starts: a request made, or
  // answered, while the list still moved cost Android its snap, and the first
  // swipe sprang back to the post (Pixel_9a, 2026-11-24).
  it("asks for one For you page once the reader's first swipe comes to rest, and keeps the post first", async () => {
    // Android, where a drag's start does anything at all (lib/reel-slide-build.ts).
    platformState.os = 'android';
    seedPostPageRead();
    authState.api.getShowcaseFeed.mockResolvedValue(forYouPage([feedItem('post-a', maya, 'delivery-a'), feedItem('post-d', nova, 'delivery-d')]));
    const tree = await renderReel('post-link', LINK_ROUTE);
    // A drag's start builds slides at most; it asks the server for nothing.
    act(() => {
      tree.root.findByType('flat-list' as never).props.onScrollBeginDrag?.({ nativeEvent: { contentOffset: { x: 0, y: 0 } } });
    });
    expect(authState.api.getShowcaseFeed).not.toHaveBeenCalled();

    await swipeAndRest(tree);
    await swipeAndRest(tree);

    expect(authState.api.getShowcaseFeed.mock.calls).toEqual([[{ limit: 12, sort: 'for-you' }]]);
    expect(authState.api.getShowcasePost).not.toHaveBeenCalled();
    expect(reelIds(tree)).toEqual(['post-link', 'post-a', 'post-d']);
    expect(activeId()).toBe('post-link');
    // The reel ends at its last post, as a reel opened from a link always has.
    expect(footerState(tree)).toBeNull();

    // The page's posts are counted in its session.
    await swipeTo(tree, 1);
    expect(activeId()).toBe('post-a');
  });

  it('puts a reader who reached the loading page on the first neighbour once it comes', async () => {
    seedPostPageRead();
    const page = deferred<ReturnType<typeof forYouPage>>();
    authState.api.getShowcaseFeed.mockReturnValue(page.promise);
    const tree = await renderReel('post-link', LINK_ROUTE);

    await swipeTo(tree, 1);
    expect(authState.api.getShowcaseFeed).toHaveBeenCalledTimes(1);
    expect(footerState(tree)).toBe('loading');

    await act(async () => {
      page.resolve(forYouPage([feedItem('post-a', maya, 'delivery-a')]));
    });
    await settle();

    expect(reelIds(tree)).toEqual(['post-link', 'post-a']);
    expect(activeId()).toBe('post-a');
  });

  it('says the page failed on the page itself, and asks again from its Try again', async () => {
    seedPostPageRead();
    authState.api.getShowcaseFeed.mockRejectedValueOnce(Object.assign(new Error('Network request failed'), { status: 0 }));
    authState.api.getShowcaseFeed.mockResolvedValueOnce(forYouPage([feedItem('post-a', maya, 'delivery-a')]));
    const tree = await renderReel('post-link', LINK_ROUTE);

    await swipeTo(tree, 1);
    expect(footerState(tree)).toBe('error');
    // A later swipe does not ask again by itself: the page offers its own retry.
    await swipeAndRest(tree);
    expect(authState.api.getShowcaseFeed).toHaveBeenCalledTimes(1);

    await act(async () => {
      listProps(tree).ListFooterComponent!.props.onRetry();
    });
    await settle();

    expect(authState.api.getShowcaseFeed).toHaveBeenCalledTimes(2);
    expect(reelIds(tree)).toEqual(['post-link', 'post-a']);
  });

  it("closes on the page's end when For you has nothing more", async () => {
    seedPostPageRead();
    authState.api.getShowcaseFeed.mockResolvedValue(forYouPage([{ ...linkedPost(), recommendation: { deliveryId: 'delivery-link', position: 0, algorithmVersion: 'for-you-rules-v4' } } as ShowcaseFeedItem]));
    const tree = await renderReel('post-link', LINK_ROUTE);

    await swipeAndRest(tree);

    expect(reelIds(tree)).toEqual(['post-link']);
    expect(footerState(tree)).toBe('end');
  });

  it('reads the post itself, and nothing more, when nothing has read it yet', async () => {
    authState.api.getShowcasePost.mockResolvedValue({ success: true, item: linkedPost() });
    const tree = await renderReel('post-link', LINK_ROUTE);

    expect(authState.api.getShowcasePost.mock.calls).toEqual([['post-link']]);
    expect(authState.api.getShowcaseFeed).not.toHaveBeenCalled();
    expect(reelIds(tree)).toEqual(['post-link']);
  });

  // Review of #919, 1: the route alone said "a linked post" even when the reel
  // opened on a whole list (the link opened again after its neighbours were
  // read, or a post the saved pages hold).
  it('opens on a list it already holds as a list: no loading page, no page read on a swipe', async () => {
    const kept = [linkedPost(), feedItem('post-a', maya, 'delivery-a'), feedItem('post-d', nova, 'delivery-d')];
    queryClient.setQueryData(
      ['immersive-preview-source', 'showcase-feed', 'viewer-1', 'post-link', '', '', false, ''],
      { showcaseItems: kept, feedSessionId: 'session-9', algorithmVersion: 'for-you-rules-v4' },
    );
    const tree = await renderReel('post-link', LINK_ROUTE);

    expect(reelIds(tree)).toEqual(['post-link', 'post-a', 'post-d']);
    expect(footerState(tree)).toBeNull();
    await swipeAndRest(tree);
    await swipeTo(tree, 1);
    expect(authState.api.getShowcaseFeed).not.toHaveBeenCalled();
    expect(reelIds(tree)).toEqual(['post-link', 'post-a', 'post-d']);
    expect(activeId()).toBe('post-a');
  });

  it('opens a post the saved pages hold on those pages, as before', async () => {
    queryClient.setQueryData(['profile-saved-media', 'viewer-1'], {
      pages: [{ items: [feedItem('post-s', maya, 'unused-s'), linkedPost()], nextCursor: null }],
      pageParams: [0],
    });
    const tree = await renderReel('post-link', LINK_ROUTE);

    expect(reelIds(tree)).toEqual(['post-s', 'post-link']);
    expect(footerState(tree)).toBeNull();
    await swipeAndRest(tree);
    expect(authState.api.getShowcaseFeed).not.toHaveBeenCalled();
  });

  it('reads a list it holds again as a list once it is old, never as the post alone', async () => {
    queryClient.setQueryData(
      ['immersive-preview-source', 'showcase-feed', 'viewer-1', 'post-link', '', '', false, ''],
      { showcaseItems: [linkedPost(), feedItem('post-a', maya, 'delivery-a')], feedSessionId: 'session-9', algorithmVersion: 'for-you-rules-v4' },
      { updatedAt: Date.now() - 60_000 },
    );
    authState.api.getShowcasePost.mockResolvedValue({ success: true, item: linkedPost() });
    authState.api.getShowcaseFeed.mockResolvedValue(forYouPage([feedItem('post-a', maya, 'delivery-a'), feedItem('post-d', nova, 'delivery-d')]));
    const tree = await renderReel('post-link', LINK_ROUTE);

    expect(authState.api.getShowcaseFeed).toHaveBeenCalledTimes(1);
    expect(reelIds(tree)).toEqual(['post-link', 'post-a', 'post-d']);
  });

  // Review of #919, 2: the read belongs to the source key it was asked for.
  it('starts a guest who signs in on the reel again from the post alone, reading no page until a swipe', async () => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
    queryClient.setQueryData(['showcase-post', 'post-link', undefined], { success: true, item: linkedPost() });
    authState.api.getShowcaseFeed.mockResolvedValue(forYouPage([feedItem('post-a', maya, 'delivery-a')]));
    authState.api.getShowcasePost.mockResolvedValue({ success: true, item: linkedPost() });
    const tree = await renderReel('post-link', LINK_ROUTE);
    await swipeAndRest(tree);
    expect(reelIds(tree)).toEqual(['post-link', 'post-a']);
    expect(authState.api.getShowcaseFeed).toHaveBeenCalledTimes(1);

    authState.user = { id: 'viewer-1', email: 'viewer@example.com' };
    authState.identityUserId = 'viewer-1';
    act(() => {
      tree.update(
        <QueryClientProvider client={queryClient}>
          <ImmersivePreviewViewerScreen />
        </QueryClientProvider>
      );
    });
    await settle();

    expect(reelIds(tree)).toEqual(['post-link']);
    expect(footerState(tree)).toBe('loading');
    expect(authState.api.getShowcaseFeed).toHaveBeenCalledTimes(1);
    await swipeAndRest(tree);
    expect(authState.api.getShowcaseFeed).toHaveBeenCalledTimes(2);
    expect(reelIds(tree)).toEqual(['post-link', 'post-a']);
  });

  // Review of #919, 3: the page's served copy of the post on screen carries its
  // delivery; the impression and the dwell go to it (since #902 the impression
  // is the view count too).
  it("files the post's impression and dwell under the delivery its neighbours' page served it with", async () => {
    seedPostPageRead();
    const served = { ...linkedPost(), recommendation: { deliveryId: 'delivery-link', position: 0, algorithmVersion: 'for-you-rules-v4' } } as ShowcaseFeedItem;
    authState.api.getShowcaseFeed.mockResolvedValue(forYouPage([served, feedItem('post-a', maya, 'delivery-a')]));
    const { enqueueShowcaseFeedEvent } = await import('@/lib/feed-event-queue');
    const tree = await renderReel('post-link', LINK_ROUTE);
    // Past the qualified impression's second, whose timer fires while the post
    // is still the post page's copy (no delivery, so nothing is filed then).
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 1100)); });
    await swipeAndRest(tree);
    await swipeTo(tree, 1);

    const filed = (enqueueShowcaseFeedEvent as unknown as { mock: { calls: Array<[{ eventType: string; deliveryId?: string; postId: string }]> } })
      .mock.calls.map(([request]) => request).filter((request) => request.postId === 'post-link');
    expect(filed.map((request) => [request.eventType, request.deliveryId])).toEqual([
      ['impression', 'delivery-link'],
      ['dwell', 'delivery-link'],
    ]);
  });

  it('keeps a reel opened from a lane to its lane, with no loading page of its own', async () => {
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    await swipeTo(tree, 2);
    expect(activeId()).toBe('post-c');
    expect(authState.api.getShowcaseFeed).not.toHaveBeenCalled();
  });
});

describe('a recipe opened from search', () => {
  // The route the search row pushes (`components/explore-search-overlay.tsx`).
  const SEARCH_ROUTE = { source: 'showcase-feed', initialPage: 'details', initialSection: 'resources' };
  // A post read on its own: its recipe rides on it, and no feed delivered it.
  const recipePost = (): ShowcaseFeedItem => ({
    ...feedItem('post-recipe', luna, 'unused'),
    recommendation: undefined,
    asset: {
      id: 'bundle-1',
      postId: 'post-recipe',
      title: 'Dusk grade',
      accessMode: 'paid',
      priceUsdCents: 900,
      previewText: '',
      allowRemix: false,
      resourceKinds: ['prompt'],
    },
  });

  /** The props the reel draws an item's slide with, from the list's own `renderItem`. */
  function slideProps(tree: renderer.ReactTestRenderer, id: string) {
    const list = tree.root.findByType('flat-list' as never).props as {
      data: ImmersivePreviewItem[];
      renderItem: (info: { item: ImmersivePreviewItem; index: number }) => React.ReactElement<{ initialSection?: string; pageKey?: string }>;
    };
    const index = list.data.findIndex((item) => item.id === id);
    expect(index).toBeGreaterThan(-1);
    return list.renderItem({ item: list.data[index]!, index }).props;
  }

  beforeEach(() => {
    authState.api.getShowcasePost.mockResolvedValue({ success: true, item: recipePost() });
    authState.api.getShowcaseFeed.mockResolvedValue({
      items: [feedItem('post-a', maya, 'delivery-a')],
      feedSessionId: 'session-1',
      algorithmVersion: 'for-you-rules-v4',
      nextCursor: null,
      pageInfo: { hasMore: false, nextOffset: null },
    });
  });

  it("opens the post on its Details page with the resources first, and only that post's", async () => {
    const tree = await renderReel('post-recipe', SEARCH_ROUTE);

    expect(authState.api.getShowcasePost).toHaveBeenCalledWith('post-recipe');
    // The post alone, as from a link: For you is asked for once the reader swipes on.
    expect(reelIds(tree)).toEqual(['post-recipe']);
    expect(authState.api.getShowcaseFeed).not.toHaveBeenCalled();
    expect(activeId()).toBe('post-recipe');
    expect(activeItem().details?.unlock).toMatchObject({ resourceId: 'bundle-1', postId: 'post-recipe' });
    expect(slideProps(tree, 'post-recipe')).toMatchObject({ initialSection: 'resources', pageKey: 'details' });

    await swipeTo(tree, 0);
    expect(reelIds(tree)).toEqual(['post-recipe', 'post-a']);
    expect(slideProps(tree, 'post-recipe')).toMatchObject({ initialSection: 'resources', pageKey: 'details' });
    expect(slideProps(tree, 'post-a').initialSection).toBeUndefined();
  });

  // "Sign in to unlock" comes back through `dismissTo`, which swaps this
  // route's params for the return path's: the post, with no page or section.
  it("keeps the resources first through a guest's sign-in from the card", async () => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
    const tree = await renderReel('post-recipe', SEARCH_ROUTE);
    expect(slideProps(tree, 'post-recipe')).toMatchObject({ initialSection: 'resources', pageKey: 'details' });

    authState.user = { id: 'viewer-1', email: 'viewer@example.com' };
    authState.identityUserId = 'viewer-1';
    routerState.params = { source: 'showcase-feed', initialId: 'post-recipe' };
    act(() => {
      tree.update(
        <QueryClientProvider client={queryClient}>
          <ImmersivePreviewViewerScreen />
        </QueryClientProvider>
      );
    });
    await settle();

    expect(activeId()).toBe('post-recipe');
    expect(slideProps(tree, 'post-recipe')).toMatchObject({ initialSection: 'resources', pageKey: 'details' });
  });

  it('takes a section only with the Details page, and only one the page has', async () => {
    const withoutPage = await renderReel('post-recipe', { source: 'showcase-feed', initialSection: 'resources' });
    expect(slideProps(withoutPage, 'post-recipe').initialSection).toBeUndefined();
    expect(slideProps(withoutPage, 'post-recipe').pageKey).not.toBe('details');

    const unknown = await renderReel('post-recipe', { source: 'showcase-feed', initialPage: 'details', initialSection: 'comments' });
    expect(slideProps(unknown, 'post-recipe')).toMatchObject({ pageKey: 'details' });
    expect(slideProps(unknown, 'post-recipe').initialSection).toBeUndefined();
  });
});

describe('the return a forced sign-in comes back to', () => {
  /** What a forced sign-in sends the person back to with this reel in front (`focusedRouteReturnPath`). */
  const forcedReturn = () => focusedRouteReturnPath({ index: 0, routes: [{ ...reelRoute, params: routerState.params }] });
  /** The reel on `initialId` in its lane, as its own sign-in prompts give it. */
  const laneReturnOn = (initialId: string) => immersiveViewerReturnPath({
    source: 'showcase-feed',
    initialId,
    feedSessionId: 'session-1',
    algorithmVersion: 'for-you-rules-v4',
    lane: LANE_ROUTE.lane,
  });

  // The route's `initialId` stays the post the reel opened on, so the reel
  // gives the post in front as its return (`useScreenReturn`).
  it("is the post the reader swiped to, and the route's own again once they are back on the one it opened on", async () => {
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    const routeReturn = forcedReturn();
    expect(routeReturn).toContain('initialId=post-b');

    await swipeTo(tree, 2);

    expect(activeId()).toBe('post-c');
    expect(forcedReturn()).toBe(laneReturnOn('post-c'));

    await swipeTo(tree, 1);

    expect(activeId()).toBe('post-b');
    expect(forcedReturn()).toBe(routeReturn);
  });

  it("is the route's own once the reel has gone", async () => {
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    const routeReturn = forcedReturn();
    await swipeTo(tree, 3);
    expect(forcedReturn()).toBe(laneReturnOn('post-d'));

    act(() => tree.unmount());

    expect(forcedReturn()).toBe(routeReturn);
  });

  // Audit C1: a post that did not load is shown as missing, never as the
  // first post the source sent instead, and signing in shows that again.
  it("stays the route's own while the reel says the post it opened on is missing", async () => {
    authState.api.getShowcaseFeed.mockResolvedValue({
      items: [feedItem('post-a', maya, 'delivery-a')],
      feedSessionId: 'session-1',
      algorithmVersion: 'for-you-rules-v4',
      nextCursor: null,
      pageInfo: { hasMore: false, nextOffset: null },
    });
    const tree = await renderReel('post-gone', { source: 'showcase-feed' });

    expect(tree.root.findAllByProps({ title: 'This isn’t available anymore' })).not.toHaveLength(0);
    expect(forcedReturn()).toBe('/viewer?source=showcase-feed&initialId=post-gone');
  });
});

/** A post whose media is a clip, so the reel draws a sound control for it. */
function clipItem(id: string, creator: { id: string; username: string }, deliveryId: string): ShowcaseFeedItem {
  return {
    ...feedItem(id, creator, deliveryId),
    mediaUrl: `https://cdn.example.com/${id}.mp4`,
    mediaKind: 'video',
    category: 'video',
  } as ShowcaseFeedItem;
}

/** The list partway through a swipe: the scroll events it sends while the finger moves it, before it comes to rest. */
function scrollTo(tree: renderer.ReactTestRenderer, pages: number) {
  const list = tree.root.findByType('flat-list' as never).props;
  act(() => {
    list.onScroll({ nativeEvent: { contentOffset: { y: list.getItemLayout(null, 1).offset * pages } } });
  });
}

// Owner, 2026-11-27: "having haptic on opening the media and swiping to other
// is not needed". On the S24 each page settling played a 110 ms buzz, as strong
// as a button press (Samsung plays `soft` as it plays `light`), 100–125 ms
// after the page had visibly landed (device feel audit, 2026-11-27).
describe("the reel's page turns", () => {
  it('play no haptic as a page settles, nor on reaching the end of the lane', async () => {
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');

    await swipeTo(tree, 2);
    expect(activeId()).toBe('post-c');
    // One page past the last post: the lane's closing slide.
    await swipeTo(tree, 4);
    await swipeTo(tree, 1);
    expect(activeId()).toBe('post-b');

    for (const play of Object.values(haptic)) expect(play).not.toHaveBeenCalled();
  });
});

// Audit 2026-11-27: after a swipe from a clip to a picture, the clip's sound
// control stood ~200 ms (S24) and at least 300 ms (iPhone, iOS 26) after the
// picture had landed; landing on a clip, its control came ~190 ms late (S24).
// It followed the post the reel had settled on, which moves only once the list
// has come to rest and the reel has drawn again, rather than the page the list
// hands playback to as that page takes over the screen.
describe("the reel's sound control", () => {
  /** Maya's picture, Luna's clip, Luna's picture, Nova's picture. */
  const mixedPosts = () => [
    feedItem('post-a', maya, 'delivery-a'),
    clipItem('post-b', luna, 'delivery-b'),
    feedItem('post-c', luna, 'delivery-c'),
    feedItem('post-d', nova, 'delivery-d'),
  ];

  /** What the sound control a reader can see and press says, or null when there is none. */
  function soundControl(tree: renderer.ReactTestRenderer) {
    const shown = tree.root.findAllByType('viewer-top-control' as never)
      .filter((control) => control.props.side === 'right' && !control.props.hidden);
    expect(shown.length).toBeLessThanOrEqual(1);
    return (shown[0]?.props.label as string | undefined) ?? null;
  }

  beforeEach(() => {
    // The reel's top controls are drawn once a zoom into it has landed.
    screenState.zoom.landed = true;
    screenState.zoom.drawn = true;
  });

  afterEach(() => {
    screenState.zoom.landed = false;
    screenState.zoom.drawn = false;
  });

  it('goes as a picture takes the screen over from a clip, before the swipe comes to rest', async () => {
    seedLane('viewer-1', mixedPosts());
    const tree = await renderReel('post-b');
    // The viewer's sound is off here (`useViewerAudioMuted`).
    expect(soundControl(tree)).toBe('Unmute video');

    scrollTo(tree, 1.4);
    expect(soundControl(tree)).toBe('Unmute video');
    // Past half way, where playback is handed to the picture's page.
    scrollTo(tree, 1.6);
    expect(soundControl(tree)).toBeNull();

    await swipeTo(tree, 2);
    expect(activeId()).toBe('post-c');
    expect(soundControl(tree)).toBeNull();
  });

  it('comes as a clip takes the screen over, and goes again when the swipe turns back', async () => {
    seedLane('viewer-1', mixedPosts());
    const tree = await renderReel('post-a');
    expect(soundControl(tree)).toBeNull();

    scrollTo(tree, 0.6);
    expect(soundControl(tree)).toBe('Unmute video');
    expect(activeId()).toBe('post-a');

    scrollTo(tree, 0.3);
    expect(soundControl(tree)).toBeNull();

    scrollTo(tree, 0.9);
    await swipeTo(tree, 1);
    expect(activeId()).toBe('post-b');
    expect(soundControl(tree)).toBe('Unmute video');
  });

  it('follows the post the reel moves the reader to without a swipe', async () => {
    seedLane('viewer-1', mixedPosts());
    const tree = await renderReel('post-b');
    expect(soundControl(tree)).toBe('Unmute video');

    // Not interested takes the clip out, and the reel moves on to Luna's picture.
    await chooseNotInterested();

    expect(activeId()).toBe('post-c');
    expect(soundControl(tree)).toBeNull();
  });

  describe('in the navigation bar (iOS 26)', () => {
    /** The bar's trailing items as the screen's options leave them: each Stack.Screen's laid over the one before. */
    function barSound(tree: renderer.ReactTestRenderer) {
      const options = tree.root.findAllByType('stack-screen' as never)
        .reduce<Record<string, unknown>>((merged, screen) => ({ ...merged, ...(screen.props.options as Record<string, unknown>) }), {});
      const items = (options.unstable_headerRightItems as ((props: unknown) => { accessibilityLabel?: string }[]) | undefined)
        ?.({ tintColor: '#ffffff', canGoBack: true }) ?? [];
      return items[0]?.accessibilityLabel ?? null;
    }

    beforeEach(() => {
      glassState.available = true;
    });

    afterEach(() => {
      glassState.available = false;
    });

    it('takes Mute out of the bar as a picture takes the screen over from a clip, and back as the clip does', async () => {
      seedLane('viewer-1', mixedPosts());
      const tree = await renderReel('post-b');
      expect(barSound(tree)).toBe('Unmute video');
      // The bar's own Mute, never a second one of the reel's.
      expect(soundControl(tree)).toBeNull();

      scrollTo(tree, 1.6);
      expect(barSound(tree)).toBeNull();

      scrollTo(tree, 1.2);
      expect(barSound(tree)).toBe('Unmute video');
    });
  });
});

// Audit 2026-11-27 (S24): landing on a post by a creator the reader follows,
// the pill read "Follow" for ~200 ms, was gone for ~150 ms, then read
// "Following". A slide asked whom the reader follows only once it was the one
// on screen, and drew "Follow" before then from the answer it did not have.
describe('whom the reader follows, for the posts beside the one on screen', () => {
  const askedFor = () => authState.api.getCreatorFollowState.mock.calls.map(([creatorId]) => creatorId);

  beforeEach(() => {
    // Neighbours are drawn once the reel has landed and drawn its own rail.
    screenState.zoom.landed = true;
    screenState.zoom.chromeDrawn = true;
    authState.api.getCreatorFollowState.mockImplementation(async (creatorId: string) => ({ following: creatorId === luna.id }));
  });

  afterEach(() => {
    screenState.zoom.landed = false;
    screenState.zoom.chromeDrawn = false;
  });

  it('is asked once a creator for the posts either side, before the reader swipes onto them', async () => {
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');

    // Maya's post above, Luna's below. Luna's own post on screen asks for itself.
    expect([...askedFor()].sort()).toEqual([luna.id, maya.id].sort());
    expect(queryClient.getQueryData(creatorFollowStateQueryKey(luna.id))).toEqual({ following: true });
    expect(queryClient.getQueryData(creatorFollowStateQueryKey(maya.id))).toEqual({ following: false });

    await swipeTo(tree, 2);

    // Nova's post is beside it now; Luna's answer is still fresh.
    expect([...askedFor()].sort()).toEqual([luna.id, maya.id, nova.id].sort());
  });

  it('is not asked before the reel has landed, nor for a signed-out reader', async () => {
    screenState.zoom.landed = false;
    seedLane('viewer-1', lanePosts());
    await renderReel('post-b');
    expect(askedFor()).toEqual([]);

    screenState.zoom.landed = true;
    authState.user = null;
    authState.identityUserId = 'guest-1';
    seedLane('guest-1', lanePosts());
    await renderReel('post-b');
    expect(askedFor()).toEqual([]);
  });

  it("is not asked about the reader's own posts", async () => {
    authState.user = { id: maya.id, email: 'maya@example.com' };
    authState.identityUserId = maya.id;
    seedLane(maya.id, lanePosts());
    await renderReel('post-b');

    expect(askedFor()).toEqual([luna.id]);
  });
});

/** What the reel handed its zoom stage: how it leaves, and what it is told as a close sets off. */
const zoomExits = () => screenState.zoomOptions as unknown as { onExit: () => void; onCloseStart?: () => void };

// Review of #947: an Android close keeps the reel's route until the picture
// has landed in its tile, up to half a second after Back. A screen pushed in
// that time (a forced sign-in, a notification opened) was on top when the
// close then went back: it popped that screen, and left the reel in front,
// out of sight and taking every touch, the app frozen.
describe("the reel's close leaves by its own route", () => {
  it('takes the reel out from under a screen pushed while it closed', async () => {
    seedLane('viewer-1', lanePosts());
    await renderReel('post-b');
    stackState.state = { key: 'root-stack', index: 2, routes: [{ key: 'tabs' }, { key: reelRoute.key }, { key: 'auth' }] };

    act(() => zoomExits().onExit());

    expect(stackState.dispatch).toHaveBeenCalledTimes(1);
    expect(stackState.dispatch).toHaveBeenCalledWith({ type: 'POP', payload: { count: 1 }, source: reelRoute.key, target: 'root-stack' });
    expect(routerState.back).not.toHaveBeenCalled();
  });

  it('goes back as before when it is in front, and does nothing once it is gone', async () => {
    seedLane('viewer-1', lanePosts());
    await renderReel('post-b');
    stackState.state = { key: 'root-stack', index: 1, routes: [{ key: 'tabs' }, { key: reelRoute.key }] };
    act(() => zoomExits().onExit());
    expect(routerState.back).toHaveBeenCalledTimes(1);
    expect(stackState.dispatch).not.toHaveBeenCalled();

    routerState.back.mockClear();
    stackState.state = { key: 'root-stack', index: 1, routes: [{ key: 'tabs' }, { key: 'creator-page' }] };
    act(() => zoomExits().onExit());
    expect(routerState.back).not.toHaveBeenCalled();
    expect(stackState.dispatch).not.toHaveBeenCalled();
  });
});

// Review of #947: the reel's light status bar and dark navigation bar stood
// until its route was removed, after the close had landed: in the light
// scheme, white icons over the light grid for ~300 ms.
describe("the reel's say over the system bars", () => {
  it('ends as its close sets off', async () => {
    seedLane('viewer-1', lanePosts());
    const tree = await renderReel('post-b');
    expect(tree.root.findAllByType('status-bar' as never).map((bar) => bar.props.style)).toEqual(['light']);
    expect(systemBars.surfaces.at(-1)).toBe('dark');

    expect(zoomExits().onCloseStart).toBeTypeOf('function');
    act(() => zoomExits().onCloseStart?.());

    expect(tree.root.findAllByType('status-bar' as never)).toHaveLength(0);
    expect(systemBars.surfaces.at(-1)).toBeNull();
  });
});
