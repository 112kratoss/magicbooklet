(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { AccessibilityInfo, Alert, Share } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { FeedVideoActivationStore } from '../lib/feed-video-activation';
import type { PlaybackNetwork } from '../lib/playback-metrics';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;
type SentEvent = { eventType: string; deliveryId?: string; durationMs?: number; clientEventId?: string };
type NewestAnswer = { newestPostId: string | null; newestPublishedAt: string | null };
type UndoAnswer = { ok: true; removed: boolean };

// One router object for every render: a new one per render hangs these suites.
const routerState = vi.hoisted(() => ({
  params: {},
  push: vi.fn(),
  setParams: vi.fn(),
}));

const platformState = vi.hoisted(() => ({ os: 'ios' as 'ios' | 'android' }));

const navState = vi.hoisted(() => ({
  focused: true,
  // Whether Home is the tab chosen: false once another tab is, still true under a pushed screen.
  tabSelected: true,
}));

// Home's thread pane has a suite of its own (home-comments-pane.test.tsx); here it
// is the props Home hands it, and how many times it was mounted.
const paneState = vi.hoisted(() => ({ mounts: 0 }));

const queryState = vi.hoisted(() => ({
  // `enabled` of every lane query the screen made, in render order.
  enabled: [] as Array<boolean | undefined>,
  pages: [] as Array<Record<string, unknown>>,
  // The lane's page params, where a test pages on: by default the one first page's.
  pageParams: null as Array<{ offset: number }> | null,
  // When the lane's pages were fetched (React Query's `dataUpdatedAt`).
  dataUpdatedAt: 1,
  // The lane's paging, as React Query reports it.
  hasNextPage: false,
  isFetching: false,
  fetchNextPage: vi.fn(() => Promise.resolve()),
  refetch: vi.fn(() => Promise.resolve()),
  // Every other query's refetch (the profile, the shelf), kept apart from the lane's.
  otherRefetch: vi.fn(() => Promise.resolve()),
  // The options of every other query the screen made, in render order.
  queries: [] as Array<{ queryKey: readonly unknown[]; queryFn?: () => unknown }>,
  // Whether the shelf's query reads as loaded (its save effect runs only then).
  shelfSuccess: false,
  client: {
    getQueriesData: vi.fn((): Array<[readonly unknown[], unknown]> => []),
    getQueryState: vi.fn((_key: readonly unknown[]) => undefined),
    invalidateQueries: vi.fn(() => Promise.resolve()),
    setQueriesData: vi.fn(),
    setQueryData: vi.fn(),
  },
}));

// One object for every render, as the real context provides.
const authState = vi.hoisted(() => ({
  api: {
    getShowcaseFeedNewest: vi.fn((_params?: { category?: string }): Promise<NewestAnswer> => (
      Promise.resolve({ newestPostId: null, newestPublishedAt: null })
    )),
    getShowcasePost: vi.fn(),
    getHomeShelf: vi.fn(),
    // The server answers with the post's own creation, which the card already names.
    remixShowcasePost: vi.fn((_postId: string) => Promise.resolve({
      success: true,
      redirectTo: '/create-video?remix=generation-post-1&remixPost=post-1',
      prefill: { prompt: 'A paper boat drifting slowly across a sunlit pond', settings: {} },
    })),
    // The remix's source, read beside the start for the creator the tap opens.
    getRemixSourceBundle: vi.fn((_generationId: string, _options?: { postId?: string | null }) => Promise.resolve({})),
    unlockFreeBundle: vi.fn(),
    recordShowcaseFeedEvent: vi.fn((_request: SentEvent) => Promise.resolve()),
    shareShowcasePost: vi.fn((_postId: string, _options: { sourceSurface: string }) => Promise.resolve()),
    prepareShowcaseFeedReadAhead: vi.fn((_params: Record<string, unknown>) => Promise.resolve({
      readAhead: null as { token: string; expiresInMs: number } | null,
    })),
    undoFeedFeedback: vi.fn((_body: Record<string, string>): Promise<UndoAnswer> => (
      Promise.resolve({ ok: true, removed: true })
    )),
  },
  credits: 0,
  identityUserId: 'viewer-1' as string | null,
  isLoading: false,
  // The session the cards' pictures read `/api/media` with.
  session: null as { access_token: string } | null,
  signOut: vi.fn(),
  user: { id: 'viewer-1' } as { id: string } | null,
}));

// Every attention tracker the screen makes, so a test can watch its hand-offs.
const trackers = vi.hoisted(() => [] as Array<{ handOff: (target: unknown) => void }>);

const tabBarAmbient = vi.hoisted(() => ({ report: vi.fn() }));

// AppState's foreground reports, as `subscribeToAppForeground` hands them on.
const foregroundState = vi.hoisted(() => ({ listeners: new Set<(foreground: boolean) => void>() }));

// The phone's network, as lib/playback-device.ts reports it: a store a test
// switches, so the screen re-renders the way it does on a real change.
const networkState = vi.hoisted(() => ({
  kind: 'wifi' as PlaybackNetwork,
  listeners: new Set<() => void>(),
}));

// Every playback store the screen makes, so a test can read what it plays and prepares.
const activationStores = vi.hoisted(() => [] as FeedVideoActivationStore[]);

vi.mock('@shopify/flash-list', () => ({
  FlashList: (props: MockProps) => React.createElement('flash-list', props),
}));

vi.mock('@tanstack/react-query', () => ({
  useInfiniteQuery: (options: { enabled?: boolean }) => (queryState.enabled.push(options.enabled), {
    data: { pages: queryState.pages, pageParams: queryState.pageParams ?? [{ offset: 0 }] },
    dataUpdatedAt: queryState.dataUpdatedAt,
    fetchNextPage: queryState.fetchNextPage,
    fetchPreviousPage: vi.fn(() => Promise.resolve()),
    hasNextPage: queryState.hasNextPage,
    hasPreviousPage: false,
    isError: false,
    isFetchNextPageError: false,
    isFetching: queryState.isFetching,
    isFetchingNextPage: false,
    isLoading: false,
    isSuccess: true,
    refetch: queryState.refetch,
  }),
  useQuery: (options: { queryKey: readonly unknown[]; queryFn?: () => unknown }) => (
    queryState.queries.push(options),
    {
      data: undefined,
      isPending: false,
      isSuccess: queryState.shelfSuccess && options.queryKey[0] === 'home-shelf',
      dataUpdatedAt: 1,
      refetch: queryState.otherRefetch,
    }
  ),
  useQueryClient: () => queryState.client,
}));

vi.mock('expo-router', () => ({
  router: routerState,
  useLocalSearchParams: () => routerState.params,
}));

vi.mock('@/lib/navigation-hooks', () => ({
  useIsFocused: () => navState.focused,
  useScrollToTop: vi.fn(),
}));

vi.mock('react-native', () => ({
  AccessibilityInfo: { announceForAccessibility: vi.fn(), sendAccessibilityEvent: vi.fn() },
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Alert: { alert: vi.fn() },
  Dimensions: { get: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }) },
  Linking: { openURL: vi.fn() },
  Platform: {
    get OS() {
      return platformState.os;
    },
    Version: 0,
    select: (options: Record<string, unknown>) => options[platformState.os] ?? options.default,
  },
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  RefreshControl: (props: MockProps) => React.createElement('refresh-control', props),
  Share: {
    dismissedAction: 'dismissedAction',
    share: vi.fn(),
    sharedAction: 'sharedAction',
  },
  StatusBar: { currentHeight: 0 },
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: 1 }),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
}));

vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 24, left: 0, right: 0 }),
}));

vi.mock('lucide-react-native', () => ({
  Crown: (props: MockProps) => React.createElement('crown-icon', props),
  Plus: (props: MockProps) => React.createElement('plus-icon', props),
  Search: (props: MockProps) => React.createElement('search-icon', props),
}));

// The shelf has a suite of its own (home-shelf.test.tsx); here it is the props
// the screen hands it.
vi.mock('@/components/setup-reopen', () => ({ SetupReopen: () => null }));
vi.mock('@/components/home-shelf', () => ({
  HomeShelf: (props: MockProps) => React.createElement('home-shelf', props),
}));

vi.mock('@/components/home-comments-pane', () => ({
  createHomeCommentsCrossing: () => ({ crossing: 'home' }),
  HomeRailSlot: ({ children, ...props }: MockProps) => React.createElement('home-rail-slot', props, children),
  HomeCommentsPane: (props: MockProps) => {
    React.useEffect(() => {
      paneState.mounts += 1;
    }, []);
    return React.createElement('home-comments-pane', props);
  },
}));

vi.mock('@/lib/use-tab-selected', () => ({ useTabSelected: () => navState.tabSelected }));

// The overlay, the pill and the notice have suites of their own; here they are
// the props the screen hands them.
vi.mock('@/components/explore-search-overlay', () => ({
  ExploreSearchOverlay: (props: MockProps) => React.createElement('explore-search-overlay', props),
}));

vi.mock('@/components/new-posts-pill', () => ({
  NewPostsPill: (props: MockProps) => React.createElement('new-posts-pill', props),
}));

vi.mock('@/components/feed-undo-notice', () => ({
  FeedUndoNotice: (props: MockProps) => React.createElement('feed-undo-notice', props),
}));

// The rail has a suite of its own (home-context-rail.test.tsx); here it is
// where Home mounts it and what Home does with its answer.
vi.mock('@/components/home-context-rail', () => ({
  HomeContextRail: (props: MockProps) => React.createElement('home-context-rail', props),
}));

vi.mock('@/components/feed-feedback-sheet', () => ({
  FeedFeedbackSheet: (props: MockProps) => React.createElement('feed-feedback-sheet', props),
}));

// What the banner says is its own suite's (it draws nothing without an outcome);
// here only where Home puts it.
vi.mock('@/components/guest-merge-banner', () => ({
  GuestMergeBanner: () => React.createElement('guest-merge-banner'),
}));

vi.mock('@/components/feed-pagination-footer', () => ({
  FeedEndFooter: (props: MockProps) => React.createElement('feed-end-footer', props),
  FeedLoadMoreErrorFooter: (props: MockProps) => React.createElement('feed-load-more-error-footer', props),
}));

// The card is drawn by the list; these tests call the handlers the screen hands it.
vi.mock('@/components/home-feed-card', () => ({
  HomeFeedCardView: (props: MockProps) => React.createElement('home-feed-card', props),
}));

vi.mock('@/components/media-zoom', () => ({
  MediaZoomSurface: ({ children }: MockProps) => React.createElement('media-zoom-surface', null, children),
}));

vi.mock('@/components/home-side-menu', () => ({
  HomeSideMenu: (props: MockProps) => React.createElement('home-side-menu', props),
}));

vi.mock('@/components/workspace-side-menu-gesture-layer', () => ({
  WORKSPACE_SIDE_MENU_LABEL: 'Open workspace menu',
  WorkspaceSideMenuGlyph: (props: MockProps) => React.createElement('workspace-side-menu-glyph', props),
}));


vi.mock('@/components/reveal', () => ({
  Reveal: ({ children, ...props }: MockProps) => React.createElement('reveal', props, children),
}));

vi.mock('@/components/skeleton', () => ({
  HomeFeedSkeleton: (props: MockProps) => React.createElement('home-feed-skeleton', props),
}));

vi.mock('@/components/top-scrim', () => ({
  TopScrim: (props: MockProps) => React.createElement('top-scrim', props),
}));

vi.mock('@/components/ui', () => ({
  SecondaryButton: (props: MockProps) => React.createElement('secondary-button', props),
  StatusBlock: (props: MockProps) => React.createElement('status-block', props),
}));

vi.mock('@/components/unlock-remix-prompt', () => ({
  UnlockRemixPrompt: (props: MockProps) => React.createElement('unlock-remix-prompt', props),
}));

vi.mock('@/lib/auth', () => ({
  useAuth: () => authState,
  useAuthSession: () => authState.session,
}));

// Every event goes straight to the API double, batched type or not.
vi.mock('@/lib/feed-event-queue', () => ({
  enqueueShowcaseFeedEvent: vi.fn(() => Promise.resolve()),
  flushShowcaseFeedEvents: vi.fn(() => Promise.resolve()),
  flushShowcaseFeedEventsBeforeRefresh: vi.fn(() => Promise.resolve()),
  isBatchedShowcaseFeedEventType: () => false,
}));

// The app's views of the cards (post view counts, step 3), as Home hands them on.
const postViewReports = vi.hoisted(() => vi.fn((_view: { postId: string; surface: string; identity: string | null }) => true));

vi.mock('@/lib/post-view-reporter', () => ({
  reportPostView: postViewReports,
}));

// The real rule for which read is the launch's; the keep itself is watched.
vi.mock('@/lib/launch-feed-refresh', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/launch-feed-refresh')>()),
  keepRestoredPage: vi.fn(),
}));

vi.mock('@/lib/persisted-home-feed', () => ({
  PERSISTED_HOME_FEED_CHIP_ID: 'for-you',
  cancelScheduledPersistHomeFeed: vi.fn(),
  isPersistedHomeFeedData: () => false,
  schedulePersistHomeFeed: vi.fn(),
}));

vi.mock('@/lib/persisted-home-shelf', () => ({
  cancelScheduledPersistHomeShelf: vi.fn(),
  schedulePersistHomeShelf: vi.fn(),
}));

// Explore's read-ahead, scheduled and started as Home asks for it.
const readAheadMocks = vi.hoisted(() => ({
  schedule: vi.fn((_start: () => void) => vi.fn()),
  start: vi.fn((_options: unknown): unknown => undefined),
  actual: null as typeof import('../lib/explore-read-ahead') | null,
}));

vi.mock('@/lib/explore-read-ahead', async (importOriginal) => {
  readAheadMocks.actual = await importOriginal<typeof import('../lib/explore-read-ahead')>();
  return {
    scheduleExploreReadAhead: readAheadMocks.schedule,
    startExploreReadAhead: readAheadMocks.start,
  };
});

vi.mock('@/lib/startup-interactive', () => ({
  reportStartupMilestone: vi.fn(),
}));

vi.mock('@/lib/use-showcase-save-mutation', () => ({
  useShowcaseSaveMutation: () => ({ toggleSave: vi.fn() }),
}));

// The viewer's runs in flight, which the renders row counts.
const activeGenerationState = vi.hoisted(() => ({ count: 0 }));

vi.mock('@/lib/use-active-generations', () => ({
  useActiveGenerationCount: () => activeGenerationState.count,
}));

vi.mock('@/lib/app-foreground', () => ({
  useAppForeground: () => true,
  subscribeToAppForeground: (listener: (foreground: boolean) => void) => {
    foregroundState.listeners.add(listener);
    return () => {
      foregroundState.listeners.delete(listener);
    };
  },
}));

// The autoplay preference's storage: nothing stored. The suite sets Wi-Fi only
// itself (`resetAutoplayPreferenceForTests('wifi')` in its beforeEach).
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: () => Promise.resolve(null),
    setItem: () => Promise.resolve(),
    removeItem: () => Promise.resolve(),
  },
}));

vi.mock('@/lib/playback-device', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    networkState.listeners.add(listener);
    return () => {
      networkState.listeners.delete(listener);
    };
  };
  return { useNetworkKind: () => useSyncExternalStore(subscribe, () => networkState.kind) };
});

vi.mock('@/lib/feed-video-activation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/feed-video-activation')>();
  return {
    ...actual,
    createFeedVideoActivationStore: () => {
      const store = actual.createFeedVideoActivationStore();
      activationStores.push(store);
      return store;
    },
  };
});

vi.mock('@/lib/tab-bar-ambient', () => ({
  useTabBarAmbientFeed: () => tabBarAmbient.report,
}));

vi.mock('@/lib/motion', () => ({
  MotionView: ({ children, ...props }: MockProps) => React.createElement('motion-view', props, children),
  usePressMotion: () => ({ animatedStyle: {}, onPressIn: vi.fn(), onPressOut: vi.fn() }),
  useReducedMotion: () => false,
}));

vi.mock('@/lib/showcase-feed-lane', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/showcase-feed-lane')>();
  return { ...actual, showcaseFeedLaneQueryOptions: vi.fn(actual.showcaseFeedLaneQueryOptions) };
});

vi.mock('@/lib/showcase-feed-query', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/showcase-feed-query')>();
  return { ...actual, createShowcaseFeedViewerQueryKey: vi.fn(actual.createShowcaseFeedViewerQueryKey) };
});

vi.mock('@/lib/feed-attention-view-model', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/feed-attention-view-model')>();
  return {
    ...actual,
    createFeedAttentionTracker: <T,>(keyOf: (target: T) => string | null | undefined) => {
      const tracker = actual.createFeedAttentionTracker(keyOf);
      vi.spyOn(tracker, 'handOff');
      trackers.push(tracker as unknown as { handOff: (target: unknown) => void });
      return tracker;
    },
  };
});

import { HomeDashboard } from '../components/home-dashboard';
import { AppShellContext } from '../lib/app-shell-context';
import { appShellFor, type WindowSize } from '../lib/app-shell-layout';
import { keepWelcomeOffer, resetWelcomeOfferForTests } from '../lib/welcome-offer';
import { endWelcomePromise, resetWelcomePromiseForTests } from '../lib/welcome-promise';

// The phone's welcome-credit record is a module singleton: each test starts on a fresh launch.
afterEach(() => {
  resetWelcomePromiseForTests();
  resetWelcomeOfferForTests();
});
import { resetAutoplayPreferenceForTests } from '../lib/autoplay-preference';
import { resetGoneFeedMediaForTests } from '../lib/gone-feed-media';
import { haptic } from '../lib/haptics';
import { FEED_PREPARED_WINDOW_STEP_MS } from '../lib/media-performance';
import { keepRestoredPage } from '../lib/launch-feed-refresh';
import { schedulePersistHomeFeed } from '../lib/persisted-home-feed';
import { cancelScheduledPersistHomeShelf, schedulePersistHomeShelf } from '../lib/persisted-home-shelf';
import { REMIX_LAUNCH_PARAM, REMIX_UNLOCK_REQUIRED_CODE, findRemixLaunch, type RemixLaunch } from '../lib/remix-start';
import { dismissRecipeUnlockedNotice, readRecipeUnlockedNotice } from '../lib/recipe-unlocked-notice';
import {
  SHOWCASE_DWELL_VIEWABILITY,
  SHOWCASE_PLAYBACK_VIEWABILITY,
  filterAnonymousSessionShowcaseFeedItems,
  resetAnonymousShowcaseFeedRemovalsForTests,
  resetFeedFeedbackRequestsForTests,
} from '../lib/showcase-feed-events';
import { showcaseFeedLaneQueryOptions } from '../lib/showcase-feed-lane';
import { createShowcaseFeedViewerQueryKey } from '../lib/showcase-feed-query';
import { searchScreenOpener } from '../lib/open-search-screen';
import { isFreshRankingRequested, resetFreshRankingForTests } from '../lib/feed-fresh-ranking';

const T0 = Date.parse('2026-10-14T09:00:00.000Z');
let now = T0;

function mediaItem(id: string, deliveryId: string) {
  return {
    id,
    mediaUrl: `https://cdn.example.com/${id}.jpg`,
    mediaKind: 'image',
    mediaItems: [{
      id: `${id}:media`,
      url: `https://cdn.example.com/${id}.jpg`,
      previewUrl: `https://cdn.example.com/${id}.preview.webp`,
      gridReady: true,
      mediaKind: 'image',
      contentType: 'image/jpeg',
      originalName: null,
      width: 800,
      height: 1000,
      durationSeconds: null,
      sortOrder: 0,
    }],
    model: 'manual',
    title: `Post ${id}`,
    prompt: 'A prompt',
    body: '',
    category: 'image',
    postFormat: 'media',
    saveCount: 0,
    remixCount: 0,
    commentCount: 0,
    createdAt: '2026-10-13T09:00:00.000Z',
    creator: { id: `creator-${id}`, username: `creator${id}`, name: 'Creator', avatar: null },
    generationId: null,
    asset: null,
    canRemix: false,
    recommendation: { deliveryId, position: 0, algorithmVersion: 'for-you-rules-v4' },
  };
}

/** A post as the shelf sends it: made in the app, remix open, and no feed delivery. */
function shelfPost(id: string) {
  const { recommendation: _delivery, ...post } = videoItem(id, 'unused');
  return { ...post, generationId: `generation-${id}`, canRemix: true, remixCapability: 'public', remixTarget: 'video' };
}

function videoItem(id: string, deliveryId: string) {
  return {
    ...mediaItem(id, deliveryId),
    mediaUrl: `https://cdn.example.com/${id}.mp4`,
    mediaKind: 'video',
    category: 'video',
  };
}

function textItem(id: string, deliveryId: string) {
  return {
    ...mediaItem(id, deliveryId),
    mediaUrl: null,
    mediaKind: null,
    mediaItems: [],
    body: 'A written post.',
    category: 'text',
    postFormat: 'text',
  };
}

function page(items: unknown[]) {
  return {
    items,
    feedSessionId: 'session-1',
    algorithmVersion: 'for-you-rules-v4',
    pageInfo: { hasMore: false, nextOffset: null },
  };
}

function renderHome() {
  const list = { recomputeViewableItems: vi.fn(), scrollToOffset: vi.fn() };
  let tree: renderer.ReactTestRenderer | undefined;
  renderer.act(() => {
    tree = renderer.create(<HomeDashboard />, {
      createNodeMock: (element) => (String(element.type) === 'flash-list' ? list : null),
    });
  });
  return { tree: tree!, list };
}

/** Home in the tabs' shell at this window: beside the rail or the sidebar from 600pt (`appShellFor`). */
function homeElementIn(window: WindowSize) {
  return (
    <AppShellContext.Provider value={appShellFor(window)}>
      <HomeDashboard />
    </AppShellContext.Provider>
  );
}

function renderHomeIn(window: WindowSize) {
  const list = { recomputeViewableItems: vi.fn(), scrollToOffset: vi.fn() };
  let tree: renderer.ReactTestRenderer | undefined;
  renderer.act(() => {
    tree = renderer.create(homeElementIn(window), {
      createNodeMock: (element) => (String(element.type) === 'flash-list' ? list : null),
    });
  });
  return { tree: tree!, list };
}

function listProps(tree: renderer.ReactTestRenderer) {
  return tree.root.find((node) => String(node.type) === 'flash-list').props;
}

/** The props the screen hands a mocked child drawn as `type`. */
function hostProps(tree: renderer.ReactTestRenderer, type: string) {
  return tree.root.find((node) => String(node.type) === type).props;
}

/** The list header (top bar, rail and chips), drawn on its own so its controls can be pressed. */
/**
 * The list's header on its own. With `shelfBox`, the shelf's wrapper (the one
 * view not flattened) answers measureInWindow with the box as it stands then.
 */
function renderHeader(tree: renderer.ReactTestRenderer, shelfBox?: { top: number; height: number }) {
  let header: renderer.ReactTestRenderer | undefined;
  renderer.act(() => {
    header = renderer.create(listProps(tree).ListHeaderComponent as React.ReactElement, {
      createNodeMock: (element) => (shelfBox && (element.props as { collapsable?: boolean }).collapsable === false
        ? { measureInWindow: (done: (x: number, y: number, width: number, height: number) => void) => done(0, shelfBox.top, 390, shelfBox.height) }
        : null),
    });
  });
  return header!;
}

function press(root: renderer.ReactTestRenderer, label: string) {
  const control = root.root.find((node) => (
    String(node.type) === 'pressable' && node.props.accessibilityLabel === label
  ));
  renderer.act(() => control.props.onPress());
}

const settlePromises = () => new Promise((resolve) => setTimeout(resolve, 0));

/** The app going to the background and coming back, as AppState reports it. */
async function returnToApp() {
  await renderer.act(async () => {
    for (const listener of [...foregroundState.listeners]) listener(false);
    for (const listener of [...foregroundState.listeners]) listener(true);
    await settlePromises();
  });
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

/** The handlers the screen gives the card at `index`, as the list would draw it. */
function cardAt(tree: renderer.ReactTestRenderer, index: number) {
  const props = listProps(tree);
  const cell = props.renderItem({ item: props.data[index], index, target: 'Cell' }) as React.ReactElement<{
    children: React.ReactElement<{
      onAssetPress: () => void;
      onFeedbackOpen: () => void;
      onOpen: (zoom: null) => void;
      onRemix: () => void;
      onShare: () => void;
    }>;
  }>;
  return cell.props.children.props;
}

/** A creator link as its route reads it. */
function creatorRoute(href: string) {
  const url = new URL(href, 'https://magicbooklet.test');
  return { pathname: url.pathname, params: Object.fromEntries(url.searchParams) };
}

/** The creator route the screen pushed, and the params that route reads, its tap's launch aside. */
function pushedCreatorRoute() {
  expect(routerState.push).toHaveBeenCalledTimes(1);
  const { pathname, params: { [REMIX_LAUNCH_PARAM]: _launch, ...params } } = creatorRoute(routerState.push.mock.calls[0][0] as string);
  return { pathname, params };
}

/** The launch the pushed creator link names, as the creator it opens finds it. */
function pushedLaunch() {
  const { params } = creatorRoute(routerState.push.mock.calls[0][0] as string);
  return findRemixLaunch(params[REMIX_LAUNCH_PARAM], { generationId: params.remix, postId: params.remixPost });
}

/** Where a remix of `shelfPost('post-1')` opens: its creation's link, and the row naming the post. */
const POST_1_REMIX_ROUTE = {
  pathname: '/create/video',
  params: {
    remix: 'generation-post-1',
    remixPost: 'post-1',
    sourceTitle: 'Post post-1',
    sourceCreator: '@creatorpost-1',
    sourceThumbnail: 'https://cdn.example.com/post-1.preview.webp',
  },
};

/** FlashList reporting these cards at one viewability config's threshold. */
function reportViewable(tree: renderer.ReactTestRenderer, config: unknown, indexes: number[]) {
  const props = listProps(tree);
  const pair = (props.viewabilityConfigCallbackPairs as Array<{
    viewabilityConfig: unknown;
    onViewableItemsChanged: (info: { viewableItems: unknown[]; changed: unknown[] }) => void;
  }>).find((candidate) => candidate.viewabilityConfig === config);
  renderer.act(() => pair!.onViewableItemsChanged({
    viewableItems: indexes.map((index) => ({ index, isViewable: true, item: props.data[index], key: props.data[index].id })),
    changed: [],
  }));
}

/** FlashList reporting these cards at the dwell's visibility (half on screen). */
function reportOnScreen(tree: renderer.ReactTestRenderer, indexes: number[]) {
  reportViewable(tree, SHOWCASE_DWELL_VIEWABILITY, indexes);
}

function sentEvents(): SentEvent[] {
  return authState.api.recordShowcaseFeedEvent.mock.calls.map(([request]) => ({
    eventType: request.eventType,
    deliveryId: request.deliveryId,
    durationMs: request.durationMs,
  }));
}

describe("Home's read-ahead of Explore", () => {
  beforeEach(() => {
    // One opener is shared by every entry (lib/open-search-screen.ts): each test opens afresh.
    searchScreenOpener.reset();
    vi.clearAllMocks();
    navState.focused = true;
    authState.isLoading = false;
    authState.identityUserId = 'viewer-1';
    queryState.pages = [];
    queryState.pageParams = null;
    queryState.dataUpdatedAt = 1;
  });

  it("schedules Explore's first page to be ranked ahead once its own page has landed, for this identity", () => {
    const { tree } = renderHome();

    expect(readAheadMocks.schedule).toHaveBeenCalledTimes(1);
    expect(readAheadMocks.start).not.toHaveBeenCalled();
    const [start] = readAheadMocks.schedule.mock.calls[0];
    start();
    expect(readAheadMocks.start).toHaveBeenCalledWith({
      api: authState.api,
      identityUserId: 'viewer-1',
      queryClient: queryState.client,
    });

    // Leaving Home cancels one not yet started.
    const cancel = readAheadMocks.schedule.mock.results[0].value;
    renderer.act(() => tree.unmount());
    expect(cancel).toHaveBeenCalled();
  });

  it('reads ahead once a launch, however often Home refetches or comes back into view', async () => {
    const actual = readAheadMocks.actual!;
    actual.resetExploreReadAheadForTests();
    actual.noteShowcaseFeedReadAheadSupport({ sort: 'for-you' }, { readAheadSupported: true });
    // Started at once, through the real module, each time Home schedules one.
    readAheadMocks.schedule.mockImplementation((start: () => void) => {
      start();
      return vi.fn();
    });
    readAheadMocks.start.mockImplementation((options) => (
      actual.startExploreReadAhead(options as Parameters<typeof actual.startExploreReadAhead>[0])
    ));
    try {
      const { tree } = renderHome();
      await renderer.act(async () => {});
      for (const change of [
        () => { queryState.dataUpdatedAt = 2; },
        () => { navState.focused = false; },
        () => { navState.focused = true; },
        () => { queryState.dataUpdatedAt = 3; },
      ]) {
        change();
        renderer.act(() => tree.update(<HomeDashboard />));
        await renderer.act(async () => {});
      }

      // Home did schedule again on each refetch and return; only the first asked.
      expect(readAheadMocks.schedule.mock.calls.length).toBeGreaterThan(1);
      expect(authState.api.prepareShowcaseFeedReadAhead).toHaveBeenCalledTimes(1);
      renderer.act(() => tree.unmount());
    } finally {
      readAheadMocks.schedule.mockImplementation(() => vi.fn());
      readAheadMocks.start.mockImplementation(() => undefined);
      actual.resetExploreReadAheadForTests();
    }
  });

  it.each([
    ['auth is still settling', () => { authState.isLoading = true; }],
    ['Home is not in front', () => { navState.focused = false; }],
    ['there is no identity yet', () => { authState.identityUserId = null; }],
  ])('schedules nothing while %s', (_case, arrange) => {
    arrange();
    const { tree } = renderHome();

    expect(readAheadMocks.schedule).not.toHaveBeenCalled();
    renderer.act(() => tree.unmount());
  });
});

describe('Home screen', () => {
  beforeEach(() => {
    // One opener is shared by every entry (lib/open-search-screen.ts): each test opens afresh.
    searchScreenOpener.reset();
    vi.clearAllMocks();
    trackers.length = 0;
    now = T0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    platformState.os = 'ios';
    navState.focused = true;
    navState.tabSelected = true;
    paneState.mounts = 0;
    routerState.params = {};
    authState.user = { id: 'viewer-1' };
    authState.identityUserId = 'viewer-1';
    authState.isLoading = false;
    queryState.enabled.length = 0;
    queryState.queries.length = 0;
    activeGenerationState.count = 0;
    queryState.pages = [];
    queryState.pageParams = null;
    queryState.dataUpdatedAt = 1;
    queryState.hasNextPage = false;
    queryState.isFetching = false;
    // Back to each double's own answer after a test that changed it.
    queryState.refetch.mockReset();
    queryState.otherRefetch.mockReset();
    queryState.otherRefetch.mockImplementation(() => Promise.resolve());
    queryState.client.getQueriesData.mockReset();
    authState.api.getShowcaseFeedNewest.mockReset();
    authState.api.recordShowcaseFeedEvent.mockReset();
    authState.api.undoFeedFeedback.mockReset();
    foregroundState.listeners.clear();
    networkState.kind = 'wifi';
    networkState.listeners.clear();
    activationStores.length = 0;
    resetAutoplayPreferenceForTests('wifi');
    resetAnonymousShowcaseFeedRemovalsForTests();
    resetFeedFeedbackRequestsForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  // Review of #929: a card was counted only through its impression, which
  // Recent never files and a lane's expired session refuses. Each card half on
  // screen for a second while Home is in front reports its view (`feed`), as
  // the web's Home does; the server keeps one a person, post and day.
  it('reports each card’s view after a second half on screen, delivered or not, and none of the reader’s own', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { recommendation: _delivery, ...undelivered } = mediaItem('b', 'unused');
    const own = { ...textItem('c', 'delivery-views-c'), creator: { id: 'viewer-1', username: 'viewer', name: 'Viewer', avatar: null } };
    queryState.pages = [page([mediaItem('a', 'delivery-views-a'), undelivered, own])];
    const { tree } = renderHome();
    reportOnScreen(tree, [0, 1, 2]);
    renderer.act(() => { vi.advanceTimersByTime(999); });
    expect(postViewReports).not.toHaveBeenCalled();
    renderer.act(() => { vi.advanceTimersByTime(1); });
    expect(postViewReports.mock.calls.map(([view]) => view)).toEqual([
      { postId: 'a', surface: 'feed', identity: 'viewer-1' },
      { postId: 'b', surface: 'feed', identity: 'viewer-1' },
    ]);

    // A card that leaves the screen before its second reports nothing.
    postViewReports.mockClear();
    reportOnScreen(tree, [1]);
    renderer.act(() => { vi.advanceTimersByTime(5_000); });
    expect(postViewReports).not.toHaveBeenCalled();

    // Home leaves the front: the looks end, and coming back needs a second again.
    navState.focused = false;
    renderer.act(() => tree.update(<HomeDashboard />));
    reportOnScreen(tree, [0, 1]);
    renderer.act(() => { vi.advanceTimersByTime(5_000); });
    expect(postViewReports).not.toHaveBeenCalled();
    navState.focused = true;
    renderer.act(() => tree.update(<HomeDashboard />));
    renderer.act(() => { vi.advanceTimersByTime(1_000); });
    expect(postViewReports.mock.calls.map(([view]) => view.postId).sort()).toEqual(['a', 'b']);

    renderer.act(() => tree.unmount());
  });

  // 2026-10-14 fix run (01-1): FlashList reports viewability by index, so a
  // refreshed page under a still viewport filed no impression for the posts
  // now on screen until they were scrolled away and back.
  it('asks the list to report what is on screen again when new posts land at the same places', () => {
    queryState.pages = [page([mediaItem('a', 'delivery-recompute-a')])];
    const { tree, list } = renderHome();

    // A render that leaves the posts alone has nothing new to report.
    list.recomputeViewableItems.mockClear();
    renderer.act(() => tree.update(<HomeDashboard />));
    expect(list.recomputeViewableItems).not.toHaveBeenCalled();

    // A pull to refresh's page: another post at the same index.
    queryState.pages = [page([mediaItem('b', 'delivery-recompute-b')])];
    renderer.act(() => tree.update(<HomeDashboard />));
    expect(list.recomputeViewableItems).toHaveBeenCalledTimes(1);

    renderer.act(() => tree.unmount());
  });

  // 04-5: the server keeps a delivery's first dwell. The reel opened on a
  // card's post reads the same delivery, so the card hands the post over and
  // the reel's dwell is the one kept.
  it('hands a media card’s post to the reel, so only the other cards file their dwell as Home blurs', () => {
    queryState.pages = [page([mediaItem('a', 'delivery-handoff-a'), textItem('b', 'delivery-handoff-b')])];
    const { tree } = renderHome();
    reportOnScreen(tree, [0, 1]);

    now = T0 + 4_000;
    renderer.act(() => cardAt(tree, 0).onOpen(null));
    expect(trackers.at(-1)!.handOff).toHaveBeenCalledTimes(1);
    expect(trackers.at(-1)!.handOff).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
    expect(routerState.push).toHaveBeenCalledWith(expect.objectContaining({ pathname: '/viewer' }));

    // The reel's push blurs Home.
    navState.focused = false;
    renderer.act(() => tree.update(<HomeDashboard />));
    expect(sentEvents()).toEqual([
      { eventType: 'open', deliveryId: 'delivery-handoff-a' },
      { eventType: 'dwell', deliveryId: 'delivery-handoff-b', durationMs: 4_000 },
    ]);

    renderer.act(() => tree.unmount());
  });

  it('keeps a text card’s dwell when it opens the post page, which records no attention of its own', () => {
    queryState.pages = [page([mediaItem('a', 'delivery-text-a'), textItem('b', 'delivery-text-b')])];
    const { tree } = renderHome();
    reportOnScreen(tree, [0, 1]);

    now = T0 + 4_000;
    renderer.act(() => cardAt(tree, 1).onOpen(null));
    expect(trackers.at(-1)!.handOff).not.toHaveBeenCalled();
    expect(routerState.push).toHaveBeenCalledTimes(1);
    expect(routerState.push).not.toHaveBeenCalledWith(expect.objectContaining({ pathname: '/viewer' }));

    navState.focused = false;
    renderer.act(() => tree.update(<HomeDashboard />));
    expect(sentEvents()).toEqual([
      { eventType: 'open', deliveryId: 'delivery-text-b' },
      { eventType: 'dwell', deliveryId: 'delivery-text-a', durationMs: 4_000 },
      { eventType: 'dwell', deliveryId: 'delivery-text-b', durationMs: 4_000 },
    ]);

    renderer.act(() => tree.unmount());
  });

  // 04-4: React Native's Share.share answers "shared" on Android whether or
  // not anything was shared, so only iOS's answer can count a share.
  it.each([
    ['android', 'sharedAction', false],
    ['ios', 'sharedAction', true],
    ['ios', 'dismissedAction', false],
  ] as const)('on %s, a share sheet answering %s counts a share: %s', async (os, action, counted) => {
    platformState.os = os;
    vi.mocked(Share.share).mockResolvedValue({ action });
    const deliveryId = `delivery-share-${os}-${action}`;
    queryState.pages = [page([mediaItem('a', deliveryId)])];
    const { tree } = renderHome();

    await renderer.act(async () => {
      cardAt(tree, 0).onShare();
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // The sheet opens either way.
    expect(Share.share).toHaveBeenCalledTimes(1);
    if (counted) {
      expect(authState.api.shareShowcasePost).toHaveBeenCalledWith('a', { sourceSurface: 'feed' });
      expect(sentEvents()).toEqual([{ eventType: 'share', deliveryId }]);
    } else {
      expect(authState.api.shareShowcasePost).not.toHaveBeenCalled();
      expect(sentEvents()).toEqual([]);
    }

    renderer.act(() => tree.unmount());
  });

  // 04-7: the recipe chip is the post's resources opening (`resource_open`),
  // as the web defines it, not a second way of opening the post.
  it('reports the recipe chip as the post’s resources opening only, and the card’s own tap as an open', () => {
    queryState.pages = [page([mediaItem('a', 'delivery-chip-a')])];
    const { tree } = renderHome();

    renderer.act(() => cardAt(tree, 0).onAssetPress());
    expect(sentEvents()).toEqual([{ eventType: 'resource_open', deliveryId: 'delivery-chip-a' }]);
    // It opens the reel on the post's Details, leading with the recipe (B-F6).
    expect(routerState.push).toHaveBeenCalledWith(expect.objectContaining({
      pathname: '/viewer',
      params: expect.objectContaining({ initialId: 'a', initialPage: 'details', initialSection: 'resources' }),
    }));

    renderer.act(() => cardAt(tree, 0).onOpen(null));
    expect(sentEvents().map((event) => event.eventType)).toEqual(['resource_open', 'open']);

    renderer.act(() => tree.unmount());
  });

  // B-F6: a text card's chip opened the note, where the recipe was behind Details.
  it('opens a text post\'s recipe chip on the post\'s Details page at the recipe', () => {
    queryState.pages = [page([textItem('b', 'delivery-chip-b')])];
    const { tree } = renderHome();

    renderer.act(() => cardAt(tree, 0).onAssetPress());
    expect(routerState.push).toHaveBeenCalledWith('/post/b?deliveryId=delivery-chip-b&page=details&section=resources');

    // The card's own tap still opens the note itself.
    routerState.push.mockClear();
    renderer.act(() => cardAt(tree, 0).onOpen(null));
    expect(routerState.push).toHaveBeenCalledWith('/post/b?deliveryId=delivery-chip-b');

    renderer.act(() => tree.unmount());
  });

  // 04-3: a guest is a viewer of its own. Its lane, the key its removals
  // reach and the page saved for the next launch are all its identity's.
  // A cold start: the stored session lands a moment after Home mounts. The lane is
  // keyed by identity, so a request made before it would be keyed to no identity
  // and made again for the identity, two fresh ranked sessions on the server.
  it('asks for its lane only once auth has settled whose lane it is', () => {
    authState.isLoading = true;
    authState.identityUserId = null;
    authState.user = null;
    const { tree } = renderHome();
    expect(queryState.enabled.length).toBeGreaterThan(0);
    expect(queryState.enabled.every((enabled) => enabled === false)).toBe(true);

    authState.isLoading = false;
    authState.identityUserId = 'viewer-1';
    authState.user = { id: 'viewer-1' };
    renderer.act(() => tree.update(<HomeDashboard />));
    expect(queryState.enabled.at(-1)).toBe(true);

    renderer.act(() => tree.unmount());
  });

  it('keys a guest’s lane, its cached feeds and its saved page by the guest’s identity', () => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
    queryState.pages = [page([mediaItem('a', 'delivery-guest-a')])];
    const { tree } = renderHome();

    expect(showcaseFeedLaneQueryOptions).toHaveBeenCalledWith(authState.api, { sort: 'for-you' }, 'guest-1');
    // Every key the screen builds is the guest's: none falls back to the
    // registered `user`, which a guest does not have.
    expect(new Set(vi.mocked(showcaseFeedLaneQueryOptions).mock.calls.map(([, , identity]) => identity)))
      .toEqual(new Set(['guest-1']));
    expect(new Set(vi.mocked(createShowcaseFeedViewerQueryKey).mock.calls.map(([identity]) => identity)))
      .toEqual(new Set(['guest-1']));
    expect(schedulePersistHomeFeed).toHaveBeenCalledWith(queryState.client, 'guest-1');

    renderer.act(() => tree.unmount());
  });

  // A sign-out clears the saved shelf; a save armed under the member's identity
  // must not fire after it and write their shelf back.
  it('saves the shelf under the identity, and drops a pending save when the identity changes', () => {
    queryState.shelfSuccess = true;
    try {
      authState.user = { id: 'member-1' };
      authState.identityUserId = 'member-1';
      queryState.pages = [page([mediaItem('a', 'delivery-shelf-save-a')])];
      vi.mocked(schedulePersistHomeShelf).mockClear();
      vi.mocked(cancelScheduledPersistHomeShelf).mockClear();
      const { tree } = renderHome();

      expect(schedulePersistHomeShelf).toHaveBeenLastCalledWith(queryState.client, 'member-1');
      const armedAt = vi.mocked(schedulePersistHomeShelf).mock.invocationCallOrder.at(-1)!;

      authState.user = null;
      authState.identityUserId = 'guest-2';
      renderer.act(() => tree.update(<HomeDashboard />));

      const cancels = vi.mocked(cancelScheduledPersistHomeShelf).mock.invocationCallOrder;
      expect(cancels.some((order) => order > armedAt)).toBe(true);
      expect(schedulePersistHomeShelf).toHaveBeenLastCalledWith(queryState.client, 'guest-2');

      renderer.act(() => tree.unmount());
    } finally {
      queryState.shelfSuccess = false;
    }
  });

  // A guest's Not interested and Hide are kept under its uid (D1), and only its
  // token lets the server leave those creators and posts off the shelf too.
  it('asks for a guest’s shelf under its identity, with its token', async () => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
    authState.api.getHomeShelf.mockReset();
    authState.api.getHomeShelf.mockResolvedValue({ success: true, schemaVersion: 1, items: [] });
    const { tree } = renderHome();

    const shelf = queryState.queries.findLast((query) => query.queryKey[0] === 'home-shelf');
    expect(shelf?.queryKey).toEqual(['home-shelf', 'guest-1']);
    await shelf?.queryFn?.();
    expect(authState.api.getHomeShelf).toHaveBeenCalledTimes(1);
    // No `auth: false`: the client sends whatever session token it holds.
    expect(authState.api.getHomeShelf).toHaveBeenCalledWith();

    renderer.act(() => tree.unmount());
  });

  // Product decision D2 (2026-10-14): a ranked lane is never refetched under
  // the reader on a return to the app; a pill offers the newer posts instead.
  it('offers newer posts on a return five minutes after the lane was fetched, and fetches nothing into the lane', async () => {
    queryState.pages = [page([mediaItem('a', 'delivery-pill-a')])];
    queryState.dataUpdatedAt = T0 - 5 * 60_000;
    authState.api.getShowcaseFeedNewest.mockResolvedValue({
      newestPostId: 'fresh',
      newestPublishedAt: '2026-10-14T08:58:00.000Z',
    });
    const { tree } = renderHome();
    expect(hostProps(tree, 'new-posts-pill').visible).toBe(false);
    expect(authState.api.getShowcaseFeedNewest).not.toHaveBeenCalled();

    await returnToApp();

    // For You has no category: every post counts.
    expect(authState.api.getShowcaseFeedNewest).toHaveBeenCalledTimes(1);
    expect(authState.api.getShowcaseFeedNewest).toHaveBeenCalledWith({ category: 'all' });
    const pill = hostProps(tree, 'new-posts-pill');
    expect(pill.visible).toBe(true);
    // Below the top bar's row (10pt above it, 48pt tall), clear of its controls.
    expect(pill.topOffset).toBe(listProps(tree).contentContainerStyle.paddingTop + 10 + 48 + 8);
    expect(queryState.refetch).not.toHaveBeenCalled();
    expect(queryState.client.setQueryData).not.toHaveBeenCalled();

    renderer.act(() => tree.unmount());
  });

  // Owner, 2026-11-27: a cold start drew the saved page, and seconds later,
  // after a scroll or a post opened and closed, other posts stood in its place.
  describe('the read a launch owes the saved page', () => {
    beforeEach(() => {
      vi.mocked(keepRestoredPage).mockClear();
    });

    const touchHome = (tree: renderer.ReactTestRenderer) => {
      const touched = tree.root.findAll((node) => typeof node.props.onTouchStart === 'function')[0];
      renderer.act(() => touched.props.onTouchStart());
    };

    it('keeps the saved page from the first touch: its posts stay and the answer lands under them', () => {
      queryState.pages = [page([mediaItem('a', 'delivery-launch-a')])];
      // Fetched by the launch before this one, and being read again.
      queryState.dataUpdatedAt = 1;
      queryState.isFetching = true;
      const { tree } = renderHome();
      expect(vi.mocked(keepRestoredPage)).not.toHaveBeenCalled();

      touchHome(tree);

      const laneKey = vi.mocked(showcaseFeedLaneQueryOptions).mock.results.at(-1)!.value.queryKey;
      expect(vi.mocked(keepRestoredPage)).toHaveBeenCalledWith(laneKey);
      // Nothing is cancelled and nothing is offered: the read goes on, and the lane takes its answer.
      expect(hostProps(tree, 'new-posts-pill').visible).toBe(false);
      renderer.act(() => tree.unmount());
    });

    it('is the only read a touch speaks to: not a page read in this launch, nor a saved page at rest', () => {
      queryState.pages = [page([mediaItem('a', 'delivery-launch-b')])];
      // Later than this launch began, whatever clock the suite has set.
      queryState.dataUpdatedAt = Number.MAX_SAFE_INTEGER;
      queryState.isFetching = true;
      const refreshing = renderHome();
      touchHome(refreshing.tree);
      renderer.act(() => refreshing.tree.unmount());

      queryState.dataUpdatedAt = 1;
      queryState.isFetching = false;
      const resting = renderHome();
      touchHome(resting.tree);

      expect(vi.mocked(keepRestoredPage)).not.toHaveBeenCalled();
      renderer.act(() => resting.tree.unmount());
    });
  });

  it('takes the pill’s tap to the top, then cuts the lane to its first page and refetches it, with no refresh control', async () => {
    queryState.pages = [page([mediaItem('a', 'delivery-tap-a')])];
    queryState.dataUpdatedAt = T0 - 10 * 60_000;
    authState.api.getShowcaseFeedNewest.mockResolvedValue({
      newestPostId: 'fresh',
      newestPublishedAt: '2026-10-14T08:58:00.000Z',
    });
    const refetched = deferred<void>();
    queryState.refetch.mockImplementation(() => refetched.promise);
    const lightHaptic = vi.spyOn(haptic, 'light');
    const { tree, list } = renderHome();
    await returnToApp();
    expect(hostProps(tree, 'new-posts-pill').visible).toBe(true);

    renderer.act(() => hostProps(tree, 'new-posts-pill').onPress());

    expect(hostProps(tree, 'new-posts-pill').visible).toBe(false);
    expect(lightHaptic).toHaveBeenCalledTimes(1);
    expect(list.scrollToOffset).toHaveBeenCalledWith({ offset: 0, animated: false });
    const laneKey = vi.mocked(showcaseFeedLaneQueryOptions).mock.results.at(-1)!.value.queryKey;
    expect(queryState.client.setQueryData).toHaveBeenCalledTimes(1);
    const [trimmedKey, trim] = queryState.client.setQueryData.mock.calls[0] as [unknown, (current: unknown) => unknown];
    expect(trimmedKey).toEqual(laneKey);
    const firstPage = page([mediaItem('a', 'delivery-tap-a')]);
    expect(trim({ pages: [firstPage, page([mediaItem('b', 'delivery-tap-b')])], pageParams: [{ offset: 0 }, { offset: 1 }] }))
      .toEqual({ pages: [firstPage], pageParams: [{ offset: 0 }] });
    // Trimmed and asked again in the same tick. The wait for the queued
    // impressions belongs to the lane's own page one (`showcaseFeedLaneQueryOptions`).
    expect(queryState.refetch).toHaveBeenCalledTimes(1);
    expect(list.scrollToOffset.mock.invocationCallOrder[0]).toBeLessThan(queryState.refetch.mock.invocationCallOrder[0]);
    // No pull is behind this refresh: the control stays down while the page loads.
    expect(listProps(tree).refreshControl.props.refreshing).toBe(false);
    await renderer.act(async () => {
      refetched.resolve();
      await settlePromises();
    });
    expect(listProps(tree).refreshControl.props.refreshing).toBe(false);

    // A pull, by contrast, holds the control until its page has loaded.
    const pulled = deferred<void>();
    queryState.refetch.mockImplementation(() => pulled.promise);
    resetFreshRankingForTests();
    renderer.act(() => listProps(tree).refreshControl.props.onRefresh());
    expect(listProps(tree).refreshControl.props.refreshing).toBe(true);
    // And asks the server to rank the lane's first page anew, not serve the
    // ranking it made moments ago (the same posts came back).
    expect(isFreshRankingRequested({ sort: 'for-you' }, 'viewer-1')).toBe(true);
    resetFreshRankingForTests();
    await renderer.act(async () => {
      pulled.resolve();
      await settlePromises();
    });
    expect(listProps(tree).refreshControl.props.refreshing).toBe(false);

    renderer.act(() => tree.unmount());
  });

  // A third of a screen: a page the server hands out marks its posts served, so
  // a longer runway would count against posts the reader never reached.
  it('asks for the next page a third of a screen before the end of the lane', () => {
    const { tree } = renderHome();
    expect(listProps(tree).onEndReachedThreshold).toBe(0.32);
    renderer.act(() => tree.unmount());
  });

  // FlashList asks once as the list nears its end and again only when its data
  // changes. A page that lands inside the gate's cooldown with the lane still
  // within its runway was refused at that render and never asked for again.
  it('asks again, as the cooldown ends, for a page refused while one was landing', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    queryState.hasNextPage = true;
    queryState.pages = [page([mediaItem('a', 'delivery-runway-a')])];
    const { tree } = renderHome();
    const act = (work: () => void) => renderer.act(async () => { work(); });

    await act(() => listProps(tree).onEndReached());
    expect(queryState.fetchNextPage).toHaveBeenCalledTimes(1);

    // The page lands 300 ms on, the lane still within its runway: FlashList asks again.
    now += 300;
    queryState.pages = [...queryState.pages, page([mediaItem('b', 'delivery-runway-b')])];
    queryState.pageParams = [{ offset: 0 }, { offset: 1 }];
    await act(() => tree.update(<HomeDashboard />));
    await act(() => listProps(tree).onEndReached());
    expect(queryState.fetchNextPage).toHaveBeenCalledTimes(1);

    now += 499;
    await act(() => { vi.advanceTimersByTime(499); });
    expect(queryState.fetchNextPage).toHaveBeenCalledTimes(1);
    now += 1;
    await act(() => { vi.advanceTimersByTime(1); });
    expect(queryState.fetchNextPage).toHaveBeenCalledTimes(2);
    renderer.act(() => tree.unmount());
  });

  // Review follow-up 1: trimmed and with its load-more guards reset while it
  // waited for the queue, a short lane could fetch page 2 of the OLD session.
  it('asks for no page of the old session between the tap and the refetch', async () => {
    queryState.pages = [page([mediaItem('a', 'delivery-gap-a')])];
    queryState.dataUpdatedAt = T0 - 10 * 60_000;
    queryState.hasNextPage = true;
    authState.api.getShowcaseFeedNewest.mockResolvedValue({
      newestPostId: 'fresh',
      newestPublishedAt: '2026-10-14T08:58:00.000Z',
    });
    // React Query reports the lane busy from the moment its refetch starts.
    queryState.refetch.mockImplementation(() => {
      queryState.isFetching = true;
      return new Promise<void>(() => undefined);
    });
    const { tree } = renderHome();
    await returnToApp();

    renderer.act(() => hostProps(tree, 'new-posts-pill').onPress());
    renderer.act(() => listProps(tree).onEndReached());
    await renderer.act(async () => { await settlePromises(); });

    expect(queryState.refetch).toHaveBeenCalledTimes(1);
    expect(queryState.fetchNextPage).not.toHaveBeenCalled();
    renderer.act(() => tree.unmount());
  });

  it('asks about the lane on screen, and nothing for Recent, which keeps its own refetch', async () => {
    queryState.pages = [page([textItem('a', 'delivery-lanes-a')])];
    queryState.dataUpdatedAt = T0 - 6 * 60_000;
    const { tree } = renderHome();

    let header = renderHeader(tree);
    press(header, 'Notes');
    renderer.act(() => header.unmount());
    await returnToApp();
    expect(authState.api.getShowcaseFeedNewest).toHaveBeenCalledTimes(1);
    expect(authState.api.getShowcaseFeedNewest).toHaveBeenCalledWith({ category: 'text' });

    header = renderHeader(tree);
    press(header, 'Recent');
    renderer.act(() => header.unmount());
    await returnToApp();
    expect(authState.api.getShowcaseFeedNewest).toHaveBeenCalledTimes(1);
    expect(hostProps(tree, 'new-posts-pill').visible).toBe(false);

    renderer.act(() => tree.unmount());
  });

  // Product decision D7 (2026-10-14): Undo is a preference delete, sent once
  // the choice's own request has landed, and the post returns to its index.
  it('offers a Not interested back, and puts the post at its index once the server has taken the choice back', async () => {
    const items = [mediaItem('a', 'delivery-undo-a'), mediaItem('b', 'delivery-undo-b'), mediaItem('c', 'delivery-undo-c')];
    queryState.pages = [page(items)];
    const laneKey = ['showcase-feed', 'infinite', 'viewer-1', 'for-you'] as const;
    queryState.client.getQueriesData.mockReturnValue([
      [laneKey, { pages: [page(items)], pageParams: [{ offset: 0 }] }],
      [['showcase-feed', 'infinite', 'viewer-1', 'notes'], {
        pages: [page([textItem('t', 'delivery-undo-t')])],
        pageParams: [{ offset: 0 }],
      }],
    ]);
    const answer = deferred<UndoAnswer>();
    authState.api.undoFeedFeedback.mockImplementation(() => answer.promise);
    const { tree } = renderHome();

    renderer.act(() => cardAt(tree, 1).onFeedbackOpen());
    await renderer.act(async () => {
      hostProps(tree, 'feed-feedback-sheet').onNotInterested();
      await settlePromises();
    });

    expect(sentEvents()).toEqual([{ eventType: 'not_interested', deliveryId: 'delivery-undo-b' }]);
    // The lanes lose the post, and so does Home's shelf.
    expect(queryState.client.setQueriesData).toHaveBeenCalledTimes(2);
    expect(queryState.client.setQueriesData.mock.calls[1][0]).toEqual({ queryKey: ['home-shelf'] });
    const { clientEventId } = authState.api.recordShowcaseFeedEvent.mock.calls[0][0];
    const shown = hostProps(tree, 'feed-undo-notice');
    expect(shown.notice).toEqual({ id: clientEventId, message: 'Post hidden', onUndo: expect.any(Function) });
    // Above the tab bar and its raised Create button: the room the last card keeps, less its own 24pt.
    expect(shown.bottomOffset).toBe(listProps(tree).contentContainerStyle.paddingBottom - 24);
    // The notice announces the choice; the request's success adds nothing.
    expect(AccessibilityInfo.announceForAccessibility).not.toHaveBeenCalled();

    await renderer.act(async () => {
      shown.notice.onUndo();
      await settlePromises();
    });
    expect(authState.api.undoFeedFeedback).toHaveBeenCalledWith({ feedbackType: 'not_interested', postId: 'b' });
    // Nothing comes back before the server has answered.
    expect(queryState.client.setQueryData).not.toHaveBeenCalled();

    await renderer.act(async () => {
      answer.resolve({ ok: true, removed: true });
      await settlePromises();
    });
    // Only the lane that held the post changes, and the post is back where it was.
    expect(queryState.client.setQueryData).toHaveBeenCalledTimes(1);
    const [restoredKey, restore] = queryState.client.setQueryData.mock.calls[0] as [
      unknown,
      (current: unknown) => { pages: Array<{ items: Array<{ id: string }> }> },
    ];
    expect(restoredKey).toBe(laneKey);
    const withoutB = { pages: [page([items[0], items[2]])], pageParams: [{ offset: 0 }] };
    expect(restore(withoutB).pages[0].items.map((item) => item.id)).toEqual(['a', 'b', 'c']);
    // An Undo is no feed event: the choice stays in the facts.
    expect(sentEvents()).toHaveLength(1);

    renderer.act(() => tree.unmount());
  });

  // A post archived, made private or hidden since its page was read (or since
  // the launch whose first page was kept) has its media refused from then on.
  describe('a card whose picture would not load', () => {
    type FeedPages = { pages: Array<{ items: Array<{ id: string }> }>; pageParams: unknown[] };

    function answerMedia(status: number, body: unknown = {}) {
      vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), { status })));
    }

    // The lanes the screen's cache holds: For You, read at 111, and Notes, at 222.
    const forYouKey = [...createShowcaseFeedViewerQueryKey('viewer-1'), 'for-you'];
    const notesKey = [...createShowcaseFeedViewerQueryKey('viewer-1'), 'notes'];
    function holdLanes(items: unknown[]) {
      queryState.client.getQueriesData.mockReturnValue([
        [forYouKey, { pages: [page(items)], pageParams: [{ offset: 0 }] }],
        [notesKey, { pages: [page(items)], pageParams: [{ offset: 0 }] }],
      ]);
      queryState.client.getQueryState.mockImplementation((key: readonly unknown[]) => (
        (key === forYouKey ? { dataUpdatedAt: 111 } : key === notesKey ? { dataUpdatedAt: 222 } : undefined) as never
      ));
    }

    afterEach(() => {
      vi.unstubAllGlobals();
      resetGoneFeedMediaForTests();
      queryState.client.getQueryState.mockReset();
      queryState.client.getQueryState.mockImplementation(() => undefined);
    });

    function cardMediaFailed(tree: renderer.ReactTestRenderer, index: number, media: unknown) {
      return renderer.act(async () => {
        (cardAt(tree, index) as unknown as { onMediaUnavailable: (media: unknown) => void }).onMediaUnavailable(media);
        await settlePromises();
      });
    }

    it('takes the card out of every lane and the shelf, quietly, when its media is gone', async () => {
      const items = [mediaItem('a', 'delivery-gone-a'), mediaItem('b', 'delivery-gone-b')];
      queryState.pages = [page(items)];
      answerMedia(404, { error: 'Media not found' });
      holdLanes(items);
      const { tree } = renderHome();

      await cardMediaFailed(tree, 1, items[1].mediaItems[0]);

      // The failed address itself was asked, for one byte.
      expect(fetch).toHaveBeenCalledWith('https://cdn.example.com/b.jpg', expect.objectContaining({
        headers: expect.objectContaining({ Range: 'bytes=0-0' }),
      }));
      expect(queryState.client.getQueriesData).toHaveBeenCalledWith({ queryKey: createShowcaseFeedViewerQueryKey('viewer-1') });
      // Every lane loses the post and keeps the time it was read: a removal is
      // no fetch, so a restored or aging lane still gets the refetch it is owed.
      const laneCalls = queryState.client.setQueryData.mock.calls as unknown as Array<[unknown, (current: FeedPages) => FeedPages, { updatedAt?: number }]>;
      expect(laneCalls.map(([key, , options]) => [key, options])).toEqual([
        [forYouKey, { updatedAt: 111 }],
        [notesKey, { updatedAt: 222 }],
      ]);
      const lane = { pages: [page(items)], pageParams: [{ offset: 0 }] } as unknown as FeedPages;
      expect(laneCalls[0][1](lane).pages[0].items.map((item) => item.id)).toEqual(['a']);
      // The shelf, through its own removal.
      expect(queryState.client.setQueriesData).toHaveBeenCalledTimes(1);
      expect(queryState.client.setQueriesData.mock.calls[0][0]).toEqual({ queryKey: ['home-shelf'] });
      // The reader chose nothing: no feed event, no Undo.
      expect(sentEvents()).toEqual([]);
      expect(hostProps(tree, 'feed-undo-notice').notice).toBeNull();

      // A page read afterwards that still names the post keeps it out.
      queryState.pages = [page(items)];
      renderer.act(() => tree.update(<HomeDashboard />));
      expect(listProps(tree).data.map((card: { id: string }) => card.id)).toEqual(['a']);

      // Another viewer starts from nothing: whether a file is gone depends on who reads it.
      authState.identityUserId = 'viewer-2';
      authState.user = { id: 'viewer-2' };
      renderer.act(() => tree.update(<HomeDashboard />));
      expect(listProps(tree).data.map((card: { id: string }) => card.id)).toEqual(['a', 'b']);

      renderer.act(() => tree.unmount());
    });

    it('lets the post back when a later page brings it with other media', async () => {
      const items = [mediaItem('a', 'delivery-edit-a'), mediaItem('b', 'delivery-edit-b')];
      queryState.pages = [page(items)];
      answerMedia(404);
      holdLanes(items);
      const { tree } = renderHome();
      await cardMediaFailed(tree, 1, items[1].mediaItems[0]);

      const edited = mediaItem('b', 'delivery-edit-b2');
      edited.mediaItems[0].url = 'https://cdn.example.com/b-new.jpg';
      queryState.pages = [page([items[0], edited])];
      renderer.act(() => tree.update(<HomeDashboard />));

      expect(listProps(tree).data.map((card: { id: string }) => card.id)).toEqual(['a', 'b']);
      renderer.act(() => tree.unmount());
    });

    it.each([
      ['a busy server', 503, {}],
      ['a refused session', 401, {}],
      ['Storage timing out', 400, { statusCode: '544', error: 'DatabaseTimeout' }],
    ])('keeps the card, and the frame’s Retry, on %s', async (_case, status, body) => {
      const items = [mediaItem('a', 'delivery-keep-a'), mediaItem('b', 'delivery-keep-b')];
      queryState.pages = [page(items)];
      answerMedia(status, body);
      const { tree } = renderHome();

      await cardMediaFailed(tree, 1, items[1].mediaItems[0]);

      expect(fetch).toHaveBeenCalledTimes(1);
      expect(queryState.client.setQueriesData).not.toHaveBeenCalled();
      expect(queryState.client.setQueryData).not.toHaveBeenCalled();
      queryState.pages = [page(items)];
      renderer.act(() => tree.update(<HomeDashboard />));
      expect(listProps(tree).data.map((card: { id: string }) => card.id)).toEqual(['a', 'b']);
      renderer.act(() => tree.unmount());
    });

    it('asks the media route with the session the picture loaded it with', async () => {
      authState.session = { access_token: 'viewer-token' };
      const routed = mediaItem('b', 'delivery-routed-b');
      routed.mediaItems[0].url = '/api/media?bucket=post_media&path=private-posts%2Fb%2Fphoto.jpg';
      queryState.pages = [page([routed])];
      answerMedia(404);
      holdLanes([routed]);
      const { tree } = renderHome();

      try {
        await cardMediaFailed(tree, 0, routed.mediaItems[0]);
      } finally {
        authState.session = null;
      }

      const [url, init] = vi.mocked(fetch).mock.calls[0] as [string, RequestInit];
      expect(new URL(url).pathname).toBe('/api/media');
      expect(new URL(url).searchParams.get('path')).toBe('private-posts/b/photo.jpg');
      expect(init.headers).toEqual({ Authorization: 'Bearer viewer-token', Range: 'bytes=0-0' });
      expect(queryState.client.setQueryData).toHaveBeenCalledTimes(2);
      expect(queryState.client.setQueriesData).toHaveBeenCalledTimes(1);
      renderer.act(() => tree.unmount());
    });
  });

  it('keeps the creator hidden, and says so, when the Undo does not go through', async () => {
    const items = [mediaItem('a', 'delivery-undo-fail-a'), mediaItem('b', 'delivery-undo-fail-b')];
    queryState.pages = [page(items)];
    queryState.client.getQueriesData.mockReturnValue([
      [['showcase-feed', 'infinite', 'viewer-1', 'for-you'], { pages: [page(items)], pageParams: [{ offset: 0 }] }],
    ]);
    authState.api.undoFeedFeedback.mockRejectedValue(new Error('offline'));
    const errorHaptic = vi.spyOn(haptic, 'error');
    const { tree } = renderHome();

    renderer.act(() => cardAt(tree, 0).onFeedbackOpen());
    await renderer.act(async () => {
      hostProps(tree, 'feed-feedback-sheet').onHideCreator();
      await settlePromises();
    });
    const shown = hostProps(tree, 'feed-undo-notice');
    expect(shown.notice.message).toBe('Creator hidden');

    await renderer.act(async () => {
      shown.notice.onUndo();
      await settlePromises();
    });
    expect(authState.api.undoFeedFeedback).toHaveBeenCalledWith({ feedbackType: 'hide_creator', creatorId: 'creator-a' });
    expect(queryState.client.setQueryData).not.toHaveBeenCalled();
    expect(errorHaptic).toHaveBeenCalledTimes(1);
    expect(Alert.alert).toHaveBeenCalledWith(
      'Couldn’t undo',
      'The creator is still hidden. Check your connection and try again.',
    );

    renderer.act(() => tree.unmount());
  });

  it.each([
    ['a device with no session forgets the choice itself', null, false],
    ['a guest with a session asks the server', 'guest-1', true],
  ] as const)('undoes a guest’s choice where it is kept: %s', async (_case, identityUserId, asksServer) => {
    authState.user = null;
    authState.identityUserId = identityUserId;
    const items = [mediaItem('a', 'delivery-guest-undo-a'), mediaItem('b', 'delivery-guest-undo-b')];
    queryState.pages = [page(items)];
    queryState.client.getQueriesData.mockReturnValue([
      [['showcase-feed', 'infinite', identityUserId, 'for-you'], { pages: [page(items)], pageParams: [{ offset: 0 }] }],
    ]);
    const { tree } = renderHome();

    renderer.act(() => cardAt(tree, 1).onFeedbackOpen());
    await renderer.act(async () => {
      hostProps(tree, 'feed-feedback-sheet').onNotInterested();
      await settlePromises();
    });
    // The device hides the post from later pages too.
    expect(filterAnonymousSessionShowcaseFeedItems(items as never).map((item) => item.id)).toEqual(['a']);

    await renderer.act(async () => {
      hostProps(tree, 'feed-undo-notice').notice.onUndo();
      await settlePromises();
    });
    if (asksServer) {
      expect(authState.api.undoFeedFeedback).toHaveBeenCalledWith({ feedbackType: 'not_interested', postId: 'b' });
    } else {
      expect(authState.api.undoFeedFeedback).not.toHaveBeenCalled();
    }
    expect(filterAnonymousSessionShowcaseFeedItems(items as never).map((item) => item.id)).toEqual(['a', 'b']);
    expect(queryState.client.setQueryData).toHaveBeenCalledTimes(1);

    renderer.act(() => tree.unmount());
  });

  it('withdraws the notice when the choice itself fails, and an Undo waiting on it adds no second message', async () => {
    const items = [mediaItem('a', 'delivery-hide-fail-a'), mediaItem('b', 'delivery-hide-fail-b')];
    queryState.pages = [page(items)];
    const laneKey = ['showcase-feed', 'infinite', 'viewer-1', 'for-you'];
    const lane = { pages: [page(items)], pageParams: [{ offset: 0 }] };
    queryState.client.getQueriesData.mockReturnValue([[laneKey, lane]]);
    const sent = deferred<void>();
    authState.api.recordShowcaseFeedEvent.mockImplementation(() => sent.promise);
    authState.api.undoFeedFeedback.mockRejectedValue(new Error('offline'));
    const { tree } = renderHome();

    renderer.act(() => cardAt(tree, 1).onFeedbackOpen());
    renderer.act(() => hostProps(tree, 'feed-feedback-sheet').onNotInterested());
    // Undo while the choice is still on its way: it waits for that request.
    await renderer.act(async () => {
      hostProps(tree, 'feed-undo-notice').notice.onUndo();
      await settlePromises();
    });
    expect(authState.api.undoFeedFeedback).not.toHaveBeenCalled();

    await renderer.act(async () => {
      sent.reject(new Error('offline'));
      await settlePromises();
    });
    // The choice failed: the lane is put back from the copy taken before it, and the notice goes.
    expect(queryState.client.setQueryData).toHaveBeenCalledWith(laneKey, lane);
    expect(hostProps(tree, 'feed-undo-notice').notice).toBeNull();
    // The Undo still went, since a failed request may have written the row; its failure says nothing more.
    expect(authState.api.undoFeedFeedback).toHaveBeenCalledTimes(1);
    expect(Alert.alert).toHaveBeenCalledTimes(1);
    expect(Alert.alert).toHaveBeenCalledWith(
      'Couldn’t update your feed',
      'The post was restored. Check your connection and try again.',
    );

    renderer.act(() => tree.unmount());
  });

  // Product decision E1 (2026-10-14): Explore's search, a tap from Home.
  // Search is a screen pushed over Home (search UX audit 2026-11-13, finding 7).
  it('opens the search screen from the top bar, and counts no card as read while it covers Home', () => {
    queryState.pages = [page([mediaItem('a', 'delivery-search-a'), textItem('b', 'delivery-search-b')])];
    routerState.push.mockClear();
    const { tree } = renderHome();
    expect(tree.root.findAll((node) => String(node.type) === 'explore-search-overlay')).toHaveLength(0);
    reportOnScreen(tree, [0, 1]);

    now = T0 + 3_000;
    const header = renderHeader(tree);
    press(header, 'Search creators, posts, and recipes');
    expect(routerState.push).toHaveBeenCalledWith('/search');
    // The pushed screen takes the focus from Home: the stretch on screen ends.
    navState.focused = false;
    renderer.act(() => tree.update(<HomeDashboard />));
    expect(sentEvents()).toEqual([
      { eventType: 'dwell', deliveryId: 'delivery-search-a', durationMs: 3_000 },
      { eventType: 'dwell', deliveryId: 'delivery-search-b', durationMs: 3_000 },
    ]);
    // A minute spent searching is not read as a minute on either card.
    now = T0 + 60_000;
    renderer.act(() => tree.update(<HomeDashboard />));
    expect(sentEvents()).toHaveLength(2);

    navState.focused = true;
    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  // Product decision D3 (2026-10-14): Autoplay previews; Wi-Fi only was the
  // default until 2026-11-29, when Always took its place.
  it('prepares no neighbour video on mobile data under Wi-Fi only, and follows the network as it changes', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    networkState.kind = 'cellular';
    queryState.pages = [page(['a', 'b', 'c', 'd'].map((id) => videoItem(id, `delivery-video-${id}`)))];
    const { tree } = renderHome();
    const store = activationStores.at(-1)!;
    const settleWindow = () => renderer.act(() => {
      vi.advanceTimersByTime(FEED_PREPARED_WINDOW_STEP_MS * 8);
    });
    const switchNetwork = (kind: PlaybackNetwork) => renderer.act(() => {
      networkState.kind = kind;
      for (const listener of [...networkState.listeners]) listener();
    });

    // On mobile data the card in view plays and nothing loads ahead.
    reportViewable(tree, SHOWCASE_PLAYBACK_VIEWABILITY, [0]);
    settleWindow();
    expect(store.snapshot()).toEqual({ activeIds: ['a'], preparedIds: [] });

    // On Wi-Fi its neighbour is made ready, as before the setting.
    switchNetwork('wifi');
    settleWindow();
    expect(store.snapshot().activeIds).toEqual(['a']);
    expect(store.snapshot().preparedIds).toContain('b');

    // Back on mobile data the prepared players are let go.
    switchNetwork('cellular');
    settleWindow();
    expect(store.snapshot()).toEqual({ activeIds: ['a'], preparedIds: [] });

    renderer.act(() => tree.unmount());
  });

  it("gives Home's one clip to the shelf while it is on screen, and back to the feed once it has gone", () => {
    queryState.pages = [page([videoItem('a', 'delivery-video-a')])];
    const { tree } = renderHome();
    const store = activationStores.at(-1)!;
    // Where the shelf sits in the window, as measureInWindow reports it.
    const shelfBox = { top: 120, height: 270 };
    const header = renderHeader(tree, shelfBox);
    const restScroll = () => renderer.act(() => {
      listProps(tree).onScrollBeginDrag();
      listProps(tree).onScrollEndDrag({ nativeEvent: { velocity: { y: 0 } } });
    });

    // The feed's first video plays until the shelf puts up a clip card.
    reportViewable(tree, SHOWCASE_PLAYBACK_VIEWABILITY, [0]);
    expect(store.snapshot().activeIds).toEqual(['a']);

    // The shelf's card joins it rather than taking its place: each surface has
    // an allowance of its own, so both play at once.
    const shelfClip = { ...videoItem('post-1', 'delivery-shelf'), id: 'home-shelf:post-1' };
    renderer.act(() => hostProps(header, 'home-shelf').onPlaybackCandidatesChange([shelfClip]));
    expect(store.snapshot().activeIds.slice().sort()).toEqual(['a', 'home-shelf:post-1']);

    // Scrolled until most of the shelf is off screen: the feed's card alone.
    shelfBox.top = -200;
    restScroll();
    expect(store.snapshot().activeIds).toEqual(['a']);

    // Back at the top, but the row rests on cards without a clip: the feed keeps it.
    shelfBox.top = 120;
    renderer.act(() => hostProps(header, 'home-shelf').onPlaybackCandidatesChange([]));
    restScroll();
    expect(store.snapshot().activeIds).toEqual(['a']);

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  it("spends the feed's read-ahead on the shelf's clip, and keeps the shelf's player once it has gone", () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    queryState.pages = [page(['a', 'b', 'c'].map((id) => videoItem(id, `delivery-video-${id}`)))];
    const { tree } = renderHome();
    const store = activationStores.at(-1)!;
    const shelfBox = { top: 120, height: 270 };
    const header = renderHeader(tree, shelfBox);
    const settleWindow = () => renderer.act(() => {
      vi.advanceTimersByTime(FEED_PREPARED_WINDOW_STEP_MS * 8);
    });

    reportViewable(tree, SHOWCASE_PLAYBACK_VIEWABILITY, [0]);
    const shelfClip = { ...videoItem('post-1', 'delivery-shelf'), id: 'home-shelf:post-1' };
    renderer.act(() => hostProps(header, 'home-shelf').onPlaybackCandidatesChange([shelfClip]));
    settleWindow();
    // Both play, so the read-ahead shrinks to what the decoder ceiling leaves:
    // one neighbour, the video after the card the reader is on.
    expect(store.snapshot().activeIds.slice().sort()).toEqual(['a', 'home-shelf:post-1']);
    expect(store.snapshot().preparedIds).toEqual(['b']);

    shelfBox.top = -200;
    renderer.act(() => {
      listProps(tree).onScrollBeginDrag();
      listProps(tree).onScrollEndDrag({ nativeEvent: { velocity: { y: 0 } } });
    });
    settleWindow();
    // The feed's video takes the slot back, and the shelf's player stays one video away.
    expect(store.snapshot().activeIds).toEqual(['a']);
    expect(store.snapshot().preparedIds).toEqual(expect.arrayContaining(['home-shelf:post-1', 'b']));

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  it('keeps its clip elected under the search screen, to play again once Back returns to Home', () => {
    queryState.pages = [page([videoItem('a', 'delivery-video-a')])];
    const { tree } = renderHome();
    const store = activationStores.at(-1)!;
    const header = renderHeader(tree, { top: 120, height: 270 });
    renderer.act(() => hostProps(header, 'home-shelf').onPlaybackCandidatesChange([{ ...videoItem('post-1', 'delivery-shelf'), id: 'home-shelf:post-1' }]));
    expect(store.snapshot().activeIds).toEqual(['home-shelf:post-1']);

    // The search screen covers Home as a post does: Home loses the focus, and
    // the tile pauses itself for that (`FeedVideoPreview` streams only while
    // its screen is focused). The election stands, so coming back is a resume.
    press(header, 'Search creators, posts, and recipes');
    expect(routerState.push).toHaveBeenCalledWith('/search');
    navState.focused = false;
    renderer.act(() => tree.update(<HomeDashboard />));
    expect(store.snapshot().activeIds).toEqual(['home-shelf:post-1']);
    navState.focused = true;
    renderer.act(() => tree.update(<HomeDashboard />));
    expect(store.snapshot().activeIds).toEqual(['home-shelf:post-1']);

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  it('takes a shelf measured at no size for out of layout, and measures it again on coming back to the front', () => {
    queryState.pages = [page([videoItem('a', 'delivery-video-a')])];
    const { tree } = renderHome();
    const store = activationStores.at(-1)!;
    const shelfBox = { top: 120, height: 270 };
    const header = renderHeader(tree, shelfBox);
    reportViewable(tree, SHOWCASE_PLAYBACK_VIEWABILITY, [0]);
    renderer.act(() => hostProps(header, 'home-shelf').onPlaybackCandidatesChange([{ ...videoItem('post-1', 'delivery-shelf'), id: 'home-shelf:post-1' }]));
    expect(store.snapshot().activeIds.slice().sort()).toEqual(['a', 'home-shelf:post-1']);

    // Out of layout (as the tabs were under a reel on Android until 2026-11-28), a new viewability report measures nothing.
    navState.focused = false;
    renderer.act(() => tree.update(<HomeDashboard />));
    shelfBox.height = 0;
    shelfBox.top = 0;
    reportViewable(tree, SHOWCASE_PLAYBACK_VIEWABILITY, [0]);
    expect(store.snapshot().activeIds.slice().sort()).toEqual(['a', 'home-shelf:post-1']);
    shelfBox.height = 270;
    shelfBox.top = 120;
    navState.focused = true;
    renderer.act(() => tree.update(<HomeDashboard />));
    expect(store.snapshot().activeIds.slice().sort()).toEqual(['a', 'home-shelf:post-1']);

    // Out of view while away, with no scroll to say so: coming back measures it.
    navState.focused = false;
    renderer.act(() => tree.update(<HomeDashboard />));
    shelfBox.top = -200;
    navState.focused = true;
    renderer.act(() => tree.update(<HomeDashboard />));
    expect(store.snapshot().activeIds).toEqual(['a']);

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  it('measures the shelf before the election at rest, so a fling back to the top elects its clip too', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    queryState.pages = [page(['a', 'b', 'c', 'd'].map((id) => videoItem(id, `delivery-video-${id}`)))];
    const { tree } = renderHome();
    const store = activationStores.at(-1)!;
    const shelfBox = { top: 120, height: 270 };
    const header = renderHeader(tree, shelfBox);
    renderer.act(() => hostProps(header, 'home-shelf').onPlaybackCandidatesChange([{ ...videoItem('post-1', 'delivery-shelf'), id: 'home-shelf:post-1' }]));

    // Deep in the feed: the shelf is long gone and the fourth video plays.
    shelfBox.top = -2000;
    reportViewable(tree, SHOWCASE_PLAYBACK_VIEWABILITY, [3]);
    expect(store.snapshot().activeIds).toEqual(['d']);
    const shelfClipElected = vi.fn();
    const unsubscribe = store.subscribe('home-shelf:post-1', () => {
      if (store.activationOf('home-shelf:post-1') === 'visible') shelfClipElected();
    });

    // A fling back up: the first card comes into view while the shelf is still half off screen.
    renderer.act(() => {
      listProps(tree).onScrollBeginDrag();
      listProps(tree).onScrollEndDrag({ nativeEvent: { velocity: { y: -4 } } });
      listProps(tree).onMomentumScrollBegin();
    });
    shelfBox.top = -150;
    reportViewable(tree, SHOWCASE_PLAYBACK_VIEWABILITY, [0]);
    // Half off screen, the shelf is not in the election yet.
    expect(shelfClipElected).not.toHaveBeenCalled();
    // It comes to rest at the top, the shelf whole on screen.
    shelfBox.top = 120;
    renderer.act(() => listProps(tree).onMomentumScrollEnd());

    // The rest measures the shelf first, so its clip is in the election that
    // rest runs — not left out of it until the next report.
    expect(store.snapshot().activeIds.slice().sort()).toEqual(['a', 'home-shelf:post-1']);
    expect(shelfClipElected).toHaveBeenCalledTimes(1);
    unsubscribe();
    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  // 02-8: the merge outcome showed on Pricing alone, so a restart before a
  // visit there lost the only word that paid guest credits had not arrived.
  it.each([
    ['an account', { id: 'viewer-1' }, 'viewer-1'],
    ['a guest', null, 'guest-1'],
  ] as const)('draws the guest merge banner at the top of Home for %s, under the top bar', (_who, user, identityUserId) => {
    authState.user = user;
    authState.identityUserId = identityUserId;
    const { tree } = renderHome();
    const header = renderHeader(tree);

    const banners = header.root.findAll((node) => String(node.type) === 'guest-merge-banner');
    expect(banners).toHaveLength(1);
    // In the top bar's own block, right after the bar: the first thing under the balance.
    let block = banners[0].parent;
    while (block && String(block.type) !== 'view') block = block.parent;
    const [bar, ...rest] = block!.children as renderer.ReactTestInstance[];
    expect(bar.findAll((node) => node.props.accessibilityLabel === 'Search creators, posts, and recipes').length).toBeGreaterThan(0);
    expect(rest).toHaveLength(1);
    expect(rest[0].findAll((node) => String(node.type) === 'guest-merge-banner')).toHaveLength(1);

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  // 02-1: a guest's count used to open a Creations tab that only said "Sign in
  // to view your creations"; it now opens the guest's own creations. The count
  // lived on the workspace slide until the shelf replaced it, and now takes the
  // shelf's subtitle line (home-shelf.test.tsx presses it).
  it("hands a guest's renders in progress to the shelf", () => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
    activeGenerationState.count = 2;
    const { tree } = renderHome();
    const header = renderHeader(tree);

    expect(hostProps(header, 'home-shelf').activeRenders).toBe(2);

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  it('hands the shelf no renders while nothing is rendering', () => {
    activeGenerationState.count = 0;
    const { tree } = renderHome();
    const header = renderHeader(tree);

    expect(hostProps(header, 'home-shelf').activeRenders).toBe(0);

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  // The shelf's Make this is the feed's Remix: the same requests and the same
  // landing in the creator. A shelf post carries no feed delivery, so it files
  // no remix_start into the ranker's telemetry.
  it("runs the feed's remix for a shelf card", async () => {
    const { tree } = renderHome();
    const header = renderHeader(tree);
    const shelf = hostProps(header, 'home-shelf');
    expect(shelf.offerFreeToTry).toBe(false);

    await renderer.act(async () => {
      shelf.onMake({ id: 'post-1', post: shelfPost('post-1') });
      await settlePromises();
    });

    expect(authState.api.remixShowcasePost).toHaveBeenCalledWith('post-1');
    expect(authState.api.unlockFreeBundle).not.toHaveBeenCalled();
    expect(pushedCreatorRoute()).toEqual(POST_1_REMIX_ROUTE);
    expect(authState.api.recordShowcaseFeedEvent).not.toHaveBeenCalled();

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  // Owner, 2026-11-13: the shelf carries posts whose remix comes with a free recipe. The shelf's
  // read is the same for everyone, so it says the remix is behind the recipe; a member's tap takes
  // the recipe on its way and opens the remix, in the one tap, as a feed card's Remix does.
  it('takes a shelf card’s free recipe on the way and opens its remix, in the one tap', async () => {
    authState.api.unlockFreeBundle.mockResolvedValueOnce({ success: true });
    const { tree } = renderHome();
    const header = renderHeader(tree);
    const freeRecipePost = {
      ...shelfPost('post-1'),
      canRemix: false,
      remixCapability: 'unlock_required',
      asset: { id: 'recipe-1', postId: 'post-1', title: 'Recipe', accessMode: 'free', priceUsdCents: 0, previewText: '', allowRemix: true },
    };

    await renderer.act(async () => {
      hostProps(header, 'home-shelf').onMake({ id: 'post-1', post: freeRecipePost });
      await settlePromises();
    });

    expect(authState.api.unlockFreeBundle).toHaveBeenCalledWith('post-1');
    expect(authState.api.remixShowcasePost).toHaveBeenCalledWith('post-1');
    expect(authState.api.unlockFreeBundle.mock.invocationCallOrder[0])
      .toBeLessThan(authState.api.remixShowcasePost.mock.invocationCallOrder[0]);
    expect(pushedCreatorRoute()).toEqual(POST_1_REMIX_ROUTE);
    // Taken just now: the post's caches are patched and "Recipe unlocked" is said.
    expect(readRecipeUnlockedNotice()).not.toBeNull();
    expect(queryState.client.setQueriesData).toHaveBeenCalledWith({ queryKey: ['showcase-feed'] }, expect.any(Function));

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  // Review of #783: the shelf is read for no one, so its card says the recipe is still to take for
  // the post's creator and for a member who took it before. The server answers them
  // `alreadyPurchased`; the tap opens the remix and says nothing was unlocked.
  it('says no recipe was unlocked when a shelf card’s viewer held it already or owns the post', async () => {
    authState.api.unlockFreeBundle.mockResolvedValueOnce({ success: true, alreadyPurchased: true });
    const notice = readRecipeUnlockedNotice();
    if (notice) dismissRecipeUnlockedNotice(notice.id);
    const { tree } = renderHome();
    const header = renderHeader(tree);
    const freeRecipePost = {
      ...shelfPost('post-1'),
      canRemix: false,
      remixCapability: 'unlock_required',
      asset: { id: 'recipe-1', postId: 'post-1', title: 'Recipe', accessMode: 'free', priceUsdCents: 0, previewText: '', allowRemix: true },
    };
    queryState.client.setQueriesData.mockClear();

    await renderer.act(async () => {
      hostProps(header, 'home-shelf').onMake({ id: 'post-1', post: freeRecipePost });
      await settlePromises();
    });

    expect(authState.api.remixShowcasePost).toHaveBeenCalledWith('post-1');
    expect(pushedCreatorRoute()).toEqual(POST_1_REMIX_ROUTE);
    expect(readRecipeUnlockedNotice()).toBeNull();
    expect(queryState.client.setQueriesData).not.toHaveBeenCalledWith({ queryKey: ['showcase-feed'] }, expect.any(Function));

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  // A card's Remix names its post in the creator's row above the prompt
  // (poster, title, creator), as the reel's Remix does. Until 2026-11-01 the
  // card sent none of them and the creator read "Source creation".
  // Where the server's link cannot be mapped, Home falls back as the reel does
  // (one shared builder): the post's own tool, Motion for a motion post, and
  // the server's prompt, still under the row naming the post. The creator the
  // tap opened gives way to that link.
  it("falls back to the post's own tool and the server's prompt, as the reel does", async () => {
    authState.api.remixShowcasePost.mockImplementationOnce(() => Promise.resolve({
      success: true,
      redirectTo: '/somewhere-else',
      prefill: { prompt: 'A paper boat at dusk', settings: {} },
    }));
    queryState.pages = [page([{
      ...shelfPost('post-1'),
      creationMode: 'motion',
      recommendation: { deliveryId: 'delivery-remix', position: 0, algorithmVersion: 'for-you-rules-v4' },
    }])];
    const { tree } = renderHome();

    let launch: RemixLaunch | null = null;
    await renderer.act(async () => {
      cardAt(tree, 0).onRemix();
      launch = pushedLaunch();
      await settlePromises();
    });

    expect(pushedCreatorRoute()).toEqual({
      pathname: '/create/motion',
      params: { ...POST_1_REMIX_ROUTE.params },
    });
    const answer = launch!.answer;
    expect(answer?.kind).toBe('replaced');
    expect(creatorRoute((answer as { href: string }).href)).toEqual({
      pathname: '/create/motion',
      params: {
        prompt: 'A paper boat at dusk',
        remixPost: 'post-1',
        sourceTitle: 'Post post-1',
        sourceCreator: '@creatorpost-1',
        sourceThumbnail: 'https://cdn.example.com/post-1.preview.webp',
      },
    });

    renderer.act(() => tree.unmount());
  });

  // The tap opened nothing until the start answered: 0.75 to 1 s on the Pixel 9a
  // against production, and up to 4 s (2026-11-03). The creator now opens at the
  // tap, with the source read beside the start, and the answer confirms it.
  it('opens the creator at the tap, while the start is still out', async () => {
    const answered = deferred<{ success: boolean; redirectTo: string; prefill: { prompt: string; settings: {} } }>();
    authState.api.remixShowcasePost.mockImplementationOnce(() => answered.promise);
    queryState.pages = [page([{
      ...shelfPost('post-1'),
      recommendation: { deliveryId: 'delivery-remix', position: 0, algorithmVersion: 'for-you-rules-v4' },
    }])];
    const { tree } = renderHome();

    await renderer.act(async () => {
      cardAt(tree, 0).onRemix();
      await settlePromises();
    });

    expect(pushedCreatorRoute()).toEqual(POST_1_REMIX_ROUTE);
    expect(authState.api.remixShowcasePost).toHaveBeenCalledWith('post-1');
    expect(authState.api.getRemixSourceBundle).toHaveBeenCalledWith('generation-post-1', { postId: 'post-1' });
    const launch = pushedLaunch();
    expect(launch).toMatchObject({ answer: null, modelId: 'manual' });

    await renderer.act(async () => {
      answered.resolve({ success: true, redirectTo: '/create-video?remix=generation-post-1&remixPost=post-1', prefill: { prompt: '', settings: {} } });
      await settlePromises();
    });
    expect(launch!.answer).toEqual({ kind: 'confirmed' });
    expect(routerState.push).toHaveBeenCalledTimes(1);

    renderer.act(() => tree.unmount());
  });

  it('closes the creator it opened when the start is refused, and says why', async () => {
    authState.api.remixShowcasePost.mockImplementationOnce(() => Promise.reject(Object.assign(new Error('Creation is private or not found'), { status: 404 })));
    queryState.pages = [page([{
      ...shelfPost('post-1'),
      recommendation: { deliveryId: 'delivery-remix', position: 0, algorithmVersion: 'for-you-rules-v4' },
    }])];
    const { tree } = renderHome();

    let launch: RemixLaunch | null = null;
    await renderer.act(async () => {
      cardAt(tree, 0).onRemix();
      launch = pushedLaunch();
      await settlePromises();
    });

    expect(pushedCreatorRoute()).toEqual(POST_1_REMIX_ROUTE);
    expect(launch!.answer).toEqual({ kind: 'closed' });
    expect(Alert.alert).toHaveBeenCalledWith('Could not start remix', 'Creation is private or not found');
    expect(authState.api.recordShowcaseFeedEvent).not.toHaveBeenCalled();

    renderer.act(() => tree.unmount());
  });

  // The unlock sheet is Home's own Modal, which iOS presents from Home's screen:
  // under the creator there is none to present it from, so it waits for the
  // creator to be gone.
  it('offers an unlock the page did not know of once the creator it opened has gone', async () => {
    const answered = deferred<never>();
    authState.api.remixShowcasePost.mockImplementationOnce(() => answered.promise);
    queryState.pages = [page([{
      ...shelfPost('post-1'),
      asset: { id: 'bundle-1', postId: 'post-1', title: 'Recipe', accessMode: 'paid', priceUsdCents: 300, previewText: '', allowRemix: true },
      recommendation: { deliveryId: 'delivery-remix', position: 0, algorithmVersion: 'for-you-rules-v4' },
    }])];
    const { tree } = renderHome();

    renderer.act(() => {
      cardAt(tree, 0).onRemix();
    });
    // The creator the tap opened, listening for the answer.
    const launch = pushedLaunch()!;
    const leave = launch.subscribe(() => undefined);

    await renderer.act(async () => {
      answered.reject(Object.assign(new Error('Unlock this post to remix it.'), { status: 403, code: REMIX_UNLOCK_REQUIRED_CODE }));
      await settlePromises();
    });
    expect(launch.answer).toEqual({ kind: 'closed' });
    expect(hostProps(tree, 'unlock-remix-prompt').visible).toBe(false);

    await renderer.act(async () => {
      leave();
      await settlePromises();
    });
    expect(hostProps(tree, 'unlock-remix-prompt').visible).toBe(true);
    expect(Alert.alert).not.toHaveBeenCalled();

    renderer.act(() => tree.unmount());
  });

  it("names the card's post in the creator its Remix opens", async () => {
    queryState.pages = [page([{
      ...shelfPost('post-1'),
      recommendation: { deliveryId: 'delivery-remix', position: 0, algorithmVersion: 'for-you-rules-v4' },
    }])];
    const { tree } = renderHome();

    await renderer.act(async () => {
      cardAt(tree, 0).onRemix();
      await settlePromises();
    });

    expect(authState.api.remixShowcasePost).toHaveBeenCalledWith('post-1');
    expect(pushedCreatorRoute()).toEqual(POST_1_REMIX_ROUTE);

    renderer.act(() => tree.unmount());
  });

  it('opens one remix at a time from the shelf', async () => {
    const opened = deferred<{ success: boolean; redirectTo: string; prefill: { prompt: string; settings: {} } }>();
    authState.api.remixShowcasePost.mockImplementationOnce(() => opened.promise);
    const { tree } = renderHome();
    let header = renderHeader(tree);

    renderer.act(() => {
      hostProps(header, 'home-shelf').onMake({ id: 'post-1', post: shelfPost('post-1') });
    });
    // The screen re-renders with the remix pending: the shelf is told, and a
    // second tap is not another request.
    renderer.act(() => header.unmount());
    header = renderHeader(tree);
    expect(hostProps(header, 'home-shelf').pendingId).toBe('post-1');
    renderer.act(() => {
      hostProps(header, 'home-shelf').onMake({ id: 'post-2', post: shelfPost('post-2') });
    });
    expect(authState.api.remixShowcasePost).toHaveBeenCalledTimes(1);

    await renderer.act(async () => {
      opened.resolve({ success: true, redirectTo: '/create-video?remix=generation-post-1&remixPost=post-1', prefill: { prompt: '', settings: {} } });
      await settlePromises();
    });
    expect(routerState.push).toHaveBeenCalledTimes(1);

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  it("sends a guest's Make this to sign in, and offers a guest the welcome credits", () => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
    const { tree } = renderHome();
    const header = renderHeader(tree);
    const shelf = hostProps(header, 'home-shelf');
    expect(shelf.offerFreeToTry).toBe(true);

    renderer.act(() => {
      shelf.onMake({ id: 'post-1', post: shelfPost('post-1') });
    });

    expect(authState.api.remixShowcasePost).not.toHaveBeenCalled();
    expect(routerState.push).toHaveBeenCalledWith({ pathname: '/join', params: { returnTo: '/post/post-1' } });

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  it('promises a guest the credits the server gives, and none while it gives none (owner 12-27)', () => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
    const { tree } = renderHome();
    renderer.act(() => {
      void keepWelcomeOffer({ credits: 60 });
    });
    let header = renderHeader(tree);
    expect(header.root.findAllByProps({ accessibilityLabel: 'Sign in for 60 free credits' }).length).toBeGreaterThan(0);
    expect(JSON.stringify(header.toJSON())).toContain('60 free credits');
    expect(hostProps(header, 'home-shelf').offerFreeToTry).toBe(true);
    renderer.act(() => header.unmount());

    renderer.act(() => {
      void keepWelcomeOffer({ credits: null });
    });
    header = renderHeader(tree);
    expect(header.root.findAllByProps({ accessibilityLabel: 'Sign in' }).length).toBeGreaterThan(0);
    expect(JSON.stringify(header.toJSON())).not.toContain('free credits');
    expect(hostProps(header, 'home-shelf').offerFreeToTry).toBe(false);

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  it('only asks a guest to sign in, with no free credits, once an account has signed in on this phone (owner 11-09)', () => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
    const { tree } = renderHome();
    let header = renderHeader(tree);
    expect(header.root.findAllByProps({ accessibilityLabel: 'Sign in for 25 free credits' }).length).toBeGreaterThan(0);
    renderer.act(() => header.unmount());

    renderer.act(() => {
      endWelcomePromise();
    });
    header = renderHeader(tree);
    expect(hostProps(header, 'home-shelf').offerFreeToTry).toBe(false);
    expect(header.root.findAllByProps({ accessibilityLabel: 'Sign in for 25 free credits' })).toHaveLength(0);
    expect(header.root.findAllByProps({ accessibilityLabel: 'Sign in' }).length).toBeGreaterThan(0);
    expect(JSON.stringify(header.toJSON())).not.toContain('25 free credits');

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  // Foldables and tablets plan, W3: beside the rail or the sidebar the menu is
  // the navigation's, at its foot (`MagicSideRail`), so the header does not
  // offer it a second time. A phone's dock keeps it in the header.
  it.each([
    ['the dock, a window under 600pt', { width: 599, height: 900 }, 1],
    ['the rail, at 701 × 841', { width: 701, height: 841 }, 0],
    ['the sidebar, at 1280 × 800', { width: 1280, height: 800 }, 0],
  ] as const)("offers the side menu from Home's header only on %s", (_where, window, menuButtons) => {
    const { tree } = renderHomeIn(window);
    const header = renderHeader(tree);
    const controls = (label: string) => header.root.findAll((node) => (
      String(node.type) === 'pressable' && node.props.accessibilityLabel === label
    ));

    expect(controls('Open workspace menu')).toHaveLength(menuButtons);
    // Search and the balance keep their place at the row's end either way.
    expect(controls('Search creators, posts, and recipes')).toHaveLength(1);
    expect(controls('Open credits')).toHaveLength(1);

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  // Foldables and tablets plan, W2: the context rail stands beside the column
  // where the frame holds two panes (`homePanes`). A phone and a one-pane frame
  // never mount it, so they never run its readers.
  it.each([
    ['a phone', { width: 411, height: 914 }, false],
    ['a phone held sideways', { width: 914, height: 411 }, false],
    ['an unfolded fold', { width: 701, height: 841 }, false],
    ['a tablet held upright', { width: 800, height: 1280 }, false],
    ['a tablet held sideways', { width: 1280, height: 800 }, true],
  ] as const)('mounts the context rail only in two panes: %s', (_where, window, mounted) => {
    const { tree } = renderHomeIn(window);

    expect(tree.root.findAll((node) => String(node.type) === 'home-context-rail')).toHaveLength(mounted ? 1 : 0);

    renderer.act(() => tree.unmount());
  });

  it("stands the column at the pair's left edge beside the rail, which takes the sign-up ask and the renders line", () => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
    activeGenerationState.count = 2;
    // 1280 beside the open sidebar: a frame of 1064, the pair 790 wide from 137.
    const { tree } = renderHomeIn({ width: 1280, height: 800 });
    const floating = () => tree.root.find((node) => String(node.type) === 'view' && (node.props.style as { zIndex?: number } | undefined)?.zIndex === 10).props.style;
    const rail = hostProps(tree, 'home-context-rail');
    expect(rail.bottomPadding).toBeGreaterThan(0);
    let header = renderHeader(tree);

    // The renders line stays in the column until the rail lists the running
    // runs: while its library loads, or after it failed, nothing else on Home
    // says a render is going (#1025's review, finding 5).
    expect(hostProps(header, 'home-shelf').activeRenders).toBe(2);
    renderer.act(() => header.unmount());
    renderer.act(() => rail.onListsRunsChange(true));
    header = renderHeader(tree);
    expect(hostProps(header, 'home-shelf').activeRenders).toBe(0);
    expect(header.root.findAllByProps({ accessibilityLabel: 'Sign in for 25 free credits' })).toHaveLength(0);
    // No balance in its place: a guest with nothing to spend has none.
    expect(header.root.findAllByProps({ accessibilityLabel: 'Open credits' })).toHaveLength(0);
    const shelfBox = header.root.find((node) => String(node.type) === 'view' && node.props.collapsable === false).props.style;
    expect(shelfBox).toEqual({ marginLeft: 137, marginRight: 497 });
    expect(floating()).toMatchObject({ left: 137, right: 497 });
    renderer.act(() => header.unmount());

    // A rail with nothing to draw: the column is centred as in one pane, and the
    // ask and the renders line come back to it.
    renderer.act(() => rail.onDrawnChange(false));
    header = renderHeader(tree);
    expect(hostProps(header, 'home-shelf').activeRenders).toBe(2);
    expect(header.root.findAllByProps({ accessibilityLabel: 'Sign in for 25 free credits' }).length).toBeGreaterThan(0);
    expect(header.root.find((node) => String(node.type) === 'view' && node.props.collapsable === false).props.style)
      .toEqual({ marginLeft: 317, marginRight: 317 });
    expect(floating()).toMatchObject({ left: 0, right: 0 });
    renderer.act(() => header.unmount());

    // The rail's last word is not kept past its pane: a frame turned to one pane
    // hands the line back to the shelf at once.
    renderer.act(() => rail.onDrawnChange(true));
    renderer.act(() => {
      tree.update(homeElementIn({ width: 800, height: 1280 }));
    });
    header = renderHeader(tree);
    expect(hostProps(header, 'home-shelf').activeRenders).toBe(2);

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  it('keeps a one-pane frame as it was: the column centred, the ask in the top bar, the floating pieces over the frame', () => {
    authState.user = null;
    authState.identityUserId = 'guest-1';
    // 800 wide upright beside the sidebar: a frame of 584, the column 77 in from each side.
    const { tree } = renderHomeIn({ width: 800, height: 1280 });
    const header = renderHeader(tree);

    expect(header.root.find((node) => String(node.type) === 'view' && node.props.collapsable === false).props.style)
      .toEqual({ marginLeft: 77, marginRight: 77 });
    expect(header.root.findAllByProps({ accessibilityLabel: 'Sign in for 25 free credits' }).length).toBeGreaterThan(0);
    expect(tree.root.find((node) => String(node.type) === 'view' && (node.props.style as { zIndex?: number } | undefined)?.zIndex === 10).props.style)
      .toMatchObject({ left: 0, right: 0 });

    renderer.act(() => header.unmount());
    renderer.act(() => tree.unmount());
  });

  // Foldables and tablets plan, W4: where the frame holds two panes, a post's
  // comments open in the rail's place beside the post, and stay the sheet
  // everywhere else. The pane's own suite is home-comments-pane.test.tsx.
  describe('comments beside the feed', () => {
    const WIDE = { width: 1280, height: 800 } as const;
    type CardComments = {
      onComments: () => void;
      commentsOpen?: boolean;
      onCommentControlRef?: (node: unknown) => void;
    };
    const card = (tree: renderer.ReactTestRenderer, index: number) => cardAt(tree, index) as unknown as CardComments;
    const pane = (tree: renderer.ReactTestRenderer) => hostProps(tree, 'home-comments-pane');
    const openedId = (tree: renderer.ReactTestRenderer) => (pane(tree).item as { id: string } | null)?.id ?? null;
    const floating = (tree: renderer.ReactTestRenderer) => tree.root.find((node) => (
      String(node.type) === 'view' && (node.props.style as { zIndex?: number } | undefined)?.zIndex === 10
    )).props.style;
    const shelfMargins = (tree: renderer.ReactTestRenderer) => {
      const header = renderHeader(tree);
      const margins = header.root.find((node) => String(node.type) === 'view' && node.props.collapsable === false).props.style;
      renderer.act(() => header.unmount());
      return margins;
    };
    const redraw = (tree: renderer.ReactTestRenderer, window: { width: number; height: number } = WIDE) => {
      renderer.act(() => tree.update(homeElementIn(window)));
    };

    it("opens a post's thread in the rail's place, the column and what floats over it staying where they stood", () => {
      queryState.pages = [page([mediaItem('post-1', 'delivery-1'), mediaItem('post-2', 'delivery-2')])];
      // 1280 beside the open sidebar: a frame of 1064, the pair 790 wide from 137.
      const { tree } = renderHomeIn(WIDE);
      const railTop = hostProps(tree, 'home-context-rail').topInset as number;
      expect(pane(tree)).toMatchObject({ item: null, place: { left: 591, width: 336, top: railTop + 10 }, inFront: true });
      expect(hostProps(tree, 'home-rail-slot')).toMatchObject({ covered: false, place: { left: 591, width: 336 } });
      expect(card(tree, 0).commentsOpen).toBe(false);

      renderer.act(() => card(tree, 0).onComments());

      expect(openedId(tree)).toBe('post-1');
      expect(pane(tree).replyToId).toBeNull();
      // The rail gives way under it; the thread's post is marked on its card.
      expect(hostProps(tree, 'home-rail-slot').covered).toBe(true);
      expect(card(tree, 0).commentsOpen).toBe(true);
      expect(card(tree, 1).commentsOpen).toBe(false);
      // Nothing of the feed moves: the column, its padding and what floats over it.
      expect(shelfMargins(tree)).toEqual({ marginLeft: 137, marginRight: 497 });
      expect(floating(tree)).toMatchObject({ left: 137, right: 497 });
      expect(routerState.push).not.toHaveBeenCalled();

      // Another post's comments swap in place; its own control closes them.
      renderer.act(() => card(tree, 1).onComments());
      expect(openedId(tree)).toBe('post-2');
      expect(card(tree, 0).commentsOpen).toBe(false);
      expect(card(tree, 1).commentsOpen).toBe(true);
      renderer.act(() => card(tree, 1).onComments());
      expect(openedId(tree)).toBeNull();
      expect(hostProps(tree, 'home-rail-slot').covered).toBe(false);
      expect(card(tree, 1).commentsOpen).toBe(false);
      expect(paneState.mounts).toBe(1);

      renderer.act(() => tree.unmount());
    });

    it("opens a written post's thread beside it too, where a phone opens the post's page", () => {
      queryState.pages = [page([textItem('post-1', 'delivery-1')])];
      const { tree } = renderHomeIn(WIDE);

      renderer.act(() => card(tree, 0).onComments());

      expect(openedId(tree)).toBe('post-1');
      expect(routerState.push).not.toHaveBeenCalled();

      renderer.act(() => tree.unmount());
    });

    it.each([
      ['a phone', { width: 390, height: 844 }],
      ['an unfolded fold', { width: 701, height: 841 }],
      ['a tablet held upright', { width: 800, height: 1280 }],
    ] as const)('keeps the sheet on %s, the cards as they were', (_where, window) => {
      queryState.pages = [page([mediaItem('post-1', 'delivery-1'), textItem('post-2', 'delivery-2')])];
      const { tree } = renderHomeIn(window);
      expect(tree.root.findAll((node) => String(node.type) === 'home-rail-slot')).toHaveLength(0);

      renderer.act(() => card(tree, 0).onComments());

      expect(openedId(tree)).toBe('post-1');
      expect(pane(tree).place).toBeNull();
      // Under the sheet's scrim the feed is out of reach: its taps as before.
      expect(listProps(tree).keyboardShouldPersistTaps).toBe('never');
      // The cards are handed nothing new on one pane.
      expect(card(tree, 0).commentsOpen).toBeUndefined();
      expect(card(tree, 0).onCommentControlRef).toBeUndefined();
      // The sheet closes as it always did.
      renderer.act(() => (pane(tree).onClose as (reason: string) => void)('thread'));
      expect(openedId(tree)).toBeNull();
      // A written post's comments open its page, as before.
      renderer.act(() => card(tree, 1).onComments());
      expect(openedId(tree)).toBeNull();
      expect(routerState.push).toHaveBeenCalledTimes(1);

      renderer.act(() => tree.unmount());
    });

    it("lets a tap on the feed act while the thread beside it may hold the keyboard", () => {
      queryState.pages = [page([mediaItem('post-1', 'delivery-1')])];
      const { tree } = renderHomeIn(WIDE);
      expect(listProps(tree).keyboardShouldPersistTaps).toBe('never');

      // The panel's composer can hold the keyboard with the feed in reach: a
      // tap on a card, a chip or another post's comments acts, where the list
      // would take it only to put the keyboard away.
      renderer.act(() => card(tree, 0).onComments());
      expect(listProps(tree).keyboardShouldPersistTaps).toBe('handled');
      // Turned to one pane, the same thread as the sheet, over the feed: as before.
      redraw(tree, { width: 800, height: 1280 });
      expect(listProps(tree).keyboardShouldPersistTaps).toBe('never');
      redraw(tree);
      expect(listProps(tree).keyboardShouldPersistTaps).toBe('handled');
      // Closed: as before.
      renderer.act(() => card(tree, 0).onComments());
      expect(listProps(tree).keyboardShouldPersistTaps).toBe('never');

      renderer.act(() => tree.unmount());
    });

    it("closes when Home's tab is left, and stays under a screen pushed over Home", () => {
      queryState.pages = [page([mediaItem('post-1', 'delivery-1')])];
      const { tree } = renderHomeIn(WIDE);
      renderer.act(() => card(tree, 0).onComments());

      // A post's page or a profile pushed over Home: Home is not in front, the thread waits.
      navState.focused = false;
      redraw(tree);
      expect(openedId(tree)).toBe('post-1');
      expect(pane(tree).inFront).toBe(false);
      navState.focused = true;
      redraw(tree);
      expect(pane(tree).inFront).toBe(true);

      // Another tab chosen: the thread closes, and Home comes back without it.
      navState.focused = false;
      navState.tabSelected = false;
      redraw(tree);
      expect(openedId(tree)).toBeNull();
      navState.focused = true;
      navState.tabSelected = true;
      redraw(tree);
      expect(openedId(tree)).toBeNull();

      renderer.act(() => tree.unmount());
    });

    it('closes when its post leaves the feed, and stays through a refresh, which ranks the lane afresh', () => {
      queryState.pages = [
        page([mediaItem('post-1', 'delivery-1'), mediaItem('post-2', 'delivery-2')]),
        page([mediaItem('post-3', 'delivery-3')]),
      ];
      const { tree } = renderHomeIn(WIDE);
      renderer.act(() => card(tree, 2).onComments());
      expect(openedId(tree)).toBe('post-3');

      // A refresh trims the lane to its first page, then reads that page afresh.
      queryState.pages = [page([mediaItem('post-1', 'delivery-1'), mediaItem('post-2', 'delivery-2')])];
      redraw(tree);
      expect(openedId(tree)).toBe('post-3');
      queryState.pages = [page([mediaItem('post-9', 'delivery-9'), mediaItem('post-1', 'delivery-1')])];
      redraw(tree);
      expect(openedId(tree)).toBe('post-3');

      // A pull whose answer holds the same posts less some and none new, the
      // thread's among those left out: a read's answer, not the post gone.
      renderer.act(() => card(tree, 0).onComments());
      expect(openedId(tree)).toBe('post-9');
      queryState.isFetching = true;
      redraw(tree);
      queryState.pages = [page([mediaItem('post-1', 'delivery-1')])];
      queryState.isFetching = false;
      redraw(tree);
      expect(openedId(tree)).toBe('post-9');

      // The open post deleted, hidden or its creator blocked: out of the pages in place.
      renderer.act(() => card(tree, 0).onComments());
      expect(openedId(tree)).toBe('post-1');
      queryState.pages = [page([])];
      redraw(tree);
      expect(openedId(tree)).toBeNull();

      renderer.act(() => tree.unmount());
    });

    it('stays through a lane switch to a lane already read, empty or holding only posts of this one', () => {
      queryState.pages = [page([mediaItem('post-1', 'delivery-1'), mediaItem('post-2', 'delivery-2')])];
      const { tree } = renderHomeIn(WIDE);
      renderer.act(() => card(tree, 1).onComments());
      expect(openedId(tree)).toBe('post-2');

      // A lane read before comes from the cache in the render the chip's press
      // makes, with as many pages as this one.
      const choose = (label: string, pages: typeof queryState.pages) => {
        queryState.pages = pages;
        const header = renderHeader(tree);
        press(header, label);
        renderer.act(() => header.unmount());
      };
      choose('Notes', [page([mediaItem('post-1', 'delivery-1')])]);
      expect(openedId(tree)).toBe('post-2');
      choose('Recipes', [page([])]);
      expect(openedId(tree)).toBe('post-2');
      choose('For You', [page([mediaItem('post-1', 'delivery-1'), mediaItem('post-2', 'delivery-2')])]);
      expect(openedId(tree)).toBe('post-2');

      // Within the lane, a removal still closes it.
      queryState.pages = [page([mediaItem('post-1', 'delivery-1')])];
      redraw(tree);
      expect(openedId(tree)).toBeNull();

      renderer.act(() => tree.unmount());
    });

    it("keeps a thread brought back from sign-in for a post the feed doesn't hold", async () => {
      queryState.pages = [page([mediaItem('post-1', 'delivery-1'), mediaItem('post-2', 'delivery-2')])];
      authState.api.getShowcasePost.mockResolvedValue({ item: mediaItem('post-7', 'delivery-7') });
      routerState.params = { comments: 'post-7', replyTo: 'comment-3' };
      const { tree } = renderHomeIn(WIDE);
      await renderer.act(async () => {
        await settlePromises();
      });
      expect(openedId(tree)).toBe('post-7');
      expect(pane(tree).replyToId).toBe('comment-3');

      queryState.pages = [page([mediaItem('post-1', 'delivery-1')])];
      redraw(tree);
      expect(openedId(tree)).toBe('post-7');

      renderer.act(() => tree.unmount());
    });

    it('hands focus back to the comment control when the reader closes the thread', () => {
      queryState.pages = [page([mediaItem('post-1', 'delivery-1')])];
      const { tree } = renderHomeIn(WIDE);
      const control = { control: 'post-1' };
      renderer.act(() => card(tree, 0).onCommentControlRef?.(control));
      const close = (reason: string) => renderer.act(() => (pane(tree).onClose as (why: string) => void)(reason));
      const focusEvents = vi.mocked(AccessibilityInfo.sendAccessibilityEvent);

      for (const reason of ['control', 'back']) {
        renderer.act(() => card(tree, 0).onComments());
        close(reason);
        expect(openedId(tree)).toBeNull();
        expect(focusEvents).toHaveBeenLastCalledWith(control, 'focus');
      }
      expect(focusEvents).toHaveBeenCalledTimes(2);

      // A sign-in asked for from the thread: focus belongs to the screen it pushes.
      renderer.act(() => card(tree, 0).onComments());
      close('thread');
      expect(openedId(tree)).toBeNull();
      expect(focusEvents).toHaveBeenCalledTimes(2);

      renderer.act(() => tree.unmount());
    });

    it("holds the pair's place while the thread is open or leaving, with no rail to draw", () => {
      queryState.pages = [page([mediaItem('post-1', 'delivery-1')])];
      const { tree } = renderHomeIn(WIDE);
      renderer.act(() => hostProps(tree, 'home-context-rail').onDrawnChange(false));
      expect(shelfMargins(tree)).toEqual({ marginLeft: 317, marginRight: 317 });
      const panelShowing = (showing: boolean) => renderer.act(() => (
        (pane(tree).onPanelShowingChange as (showing: boolean) => void)(showing)
      ));

      renderer.act(() => card(tree, 0).onComments());
      panelShowing(true);

      // The thread needs the rail's place: the pair stands as it does beside the rail.
      expect(shelfMargins(tree)).toEqual({ marginLeft: 137, marginRight: 497 });
      expect(floating(tree)).toMatchObject({ left: 137, right: 497 });

      // Closed, the thread plays its exit in that place: the column stays clear
      // of it until the pane says it has gone, then goes back to the middle.
      renderer.act(() => card(tree, 0).onComments());
      expect(openedId(tree)).toBeNull();
      expect(shelfMargins(tree)).toEqual({ marginLeft: 137, marginRight: 497 });
      expect(floating(tree)).toMatchObject({ left: 137, right: 497 });
      panelShowing(false);
      expect(shelfMargins(tree)).toEqual({ marginLeft: 317, marginRight: 317 });
      expect(floating(tree)).toMatchObject({ left: 0, right: 0 });

      renderer.act(() => tree.unmount());
    });

    it('keeps the thread, in the one pane it was opened in, through a fold and a turn', () => {
      queryState.pages = [page([mediaItem('post-1', 'delivery-1')])];
      const { tree } = renderHomeIn(WIDE);
      renderer.act(() => card(tree, 0).onComments());

      // A wider window: still two panes, the thread in the rail's place there.
      redraw(tree, { width: 1366, height: 1024 });
      expect(openedId(tree)).toBe('post-1');
      expect(pane(tree).place).not.toBeNull();
      // Turned upright: one pane, the same thread as the sheet.
      redraw(tree, { width: 800, height: 1280 });
      expect(openedId(tree)).toBe('post-1');
      expect(pane(tree).place).toBeNull();
      // And back.
      redraw(tree);
      expect(openedId(tree)).toBe('post-1');
      expect(pane(tree).place).toMatchObject({ left: 591, width: 336 });
      expect(paneState.mounts).toBe(1);

      renderer.act(() => tree.unmount());
    });
  });
});
