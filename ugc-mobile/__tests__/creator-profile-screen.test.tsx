// Define React Native development globals for react-test-renderer.
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { QueryClient, QueryClientProvider, type InfiniteData } from '@tanstack/react-query';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { Share } from 'react-native';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api-client';
import { UNBLOCK_CONFIRM_MESSAGE } from '@/lib/blocked-users-view-model';
import type { ImmersiveSourceData } from '@/lib/immersive-preview-source-data';
import type { NativeMenuAction, NativeMenuModel } from '@/lib/native-menu';
import type { CreatorProfileResponse, ShowcaseFeedItem, ShowcaseFeedResponse } from '@/lib/types';
import { creatorCellHeightAtWidth } from '@/lib/profile-grid-layout';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

const mocks = vi.hoisted(() => ({
  // The reader's text size (`useWindowDimensions().fontScale`).
  fontScale: 1,
  // The window's width: a phone's unless a test unfolds it.
  width: 390,
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), canGoBack: vi.fn(() => true) },
  api: {
    getCreatorProfile: vi.fn(),
    blockUser: vi.fn(),
    unblockUser: vi.fn(),
    setCreatorFollowing: vi.fn(),
    reportUser: vi.fn(),
    shareCreatorProfile: vi.fn(),
    listBlockedUsers: vi.fn(),
  },
  user: { id: 'viewer-1' } as { id: string } | null,
  confirm: vi.fn(async (_request: { title: string; message: string; confirmLabel: string; destructive?: boolean }) => true),
  errorDialog: vi.fn(),
  announce: vi.fn(),
  haptic: { success: vi.fn(), error: vi.fn(), light: vi.fn(), select: vi.fn() },
  list: {
    stickyHeaderIndices: undefined as number[] | undefined,
    numColumns: undefined as number | undefined,
    style: undefined as Record<string, unknown> | undefined,
    overrideItemLayout: undefined as ((layout: { span?: number }, item: { kind: string }) => void) | undefined,
    data: undefined as unknown[] | undefined,
    maintainVisibleContentPosition: undefined as unknown,
    onScroll: undefined as ((event: { nativeEvent: { contentOffset: { y: number } } }) => void) | undefined,
    onScrollBeginDrag: undefined as (() => void) | undefined,
    onContentSizeChange: undefined as ((width: number, height: number) => void) | undefined,
  },
  // The grid's own place-keeping (`lib/use-keyed-masonry-place.ts`), as the page drives it.
  place: { onScroll: vi.fn(), onScrollBeginDrag: vi.fn(), onContentSizeChange: vi.fn(), owe: vi.fn(), oweResize: vi.fn(), stop: vi.fn() },
  keyedGridData: vi.fn((data: unknown[]) => data),
  /** Whether the reel opens and closes by UIKit's zoom here (lib/apple-zoom-available.ts). */
  /** Each picture as it mounts: a header drawn again would mount its avatar again. */
  imageMounts: [] as string[],
}));

vi.mock('react-native', () => ({
  AccessibilityInfo: {
    announceForAccessibility: mocks.announce,
    isReduceTransparencyEnabled: vi.fn(async () => false),
    addEventListener: vi.fn(() => ({ remove: vi.fn() })),
  },
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Linking: { openURL: vi.fn() },
  Platform: { OS: 'ios', Version: '18.0', select: (options: Record<string, unknown>) => options.ios ?? options.default },
  Pressable: ({ children, style: _style, ...props }: MockProps) => React.createElement('pressable', props, children),
  Share: { share: vi.fn(), sharedAction: 'sharedAction' },
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => ({ width: mocks.width, height: 844, scale: 3, fontScale: mocks.fontScale }),
}));

vi.mock('lucide-react-native', () => {
  const icon = (name: string) => (props: MockProps) => React.createElement(`${name}-icon`, props);
  return {
    ChevronRight: icon('chevron-right'),
    ExternalLink: icon('external-link'),
    Eye: icon('eye'),
    FileText: icon('file-text'),
    Globe: icon('globe'),
    Clapperboard: icon('clapperboard'),
    Heart: icon('heart'),
    ImageIcon: icon('image'),
    Layers: icon('layers'),
    Layers3: icon('layers'),
    Lock: icon('lock'),
    MapPin: icon('map-pin'),
    MoreVertical: icon('more'),
    Pencil: icon('pencil'),
    Play: icon('play'),
    Repeat2: icon('repeat'),
    UserCheck: icon('user-check'),
    UserPlus: icon('user-plus'),
  };
});

// The list draws every row it is given, in order, and keeps what it was told
// to pin.
vi.mock('@shopify/flash-list', () => ({
  FlashList: (props: {
    data: unknown[];
    keyExtractor: (item: unknown) => string;
    renderItem: (info: { item: unknown; index: number }) => React.ReactNode;
    ListFooterComponent?: React.ReactNode;
    stickyHeaderIndices?: number[];
    onEndReached?: () => void;
    onEndReachedThreshold?: number;
    numColumns?: number;
    style?: Record<string, unknown>;
    overrideItemLayout?: (layout: { span?: number }, item: { kind: string }) => void;
    maintainVisibleContentPosition?: unknown;
    onScroll?: (event: { nativeEvent: { contentOffset: { y: number } } }) => void;
    onScrollBeginDrag?: () => void;
    onContentSizeChange?: (width: number, height: number) => void;
  }) => {
    mocks.list.data = props.data;
    mocks.list.maintainVisibleContentPosition = props.maintainVisibleContentPosition;
    mocks.list.onScroll = props.onScroll;
    mocks.list.onScrollBeginDrag = props.onScrollBeginDrag;
    mocks.list.onContentSizeChange = props.onContentSizeChange;
    mocks.list.stickyHeaderIndices = props.stickyHeaderIndices;
    mocks.list.numColumns = props.numColumns;
    mocks.list.style = props.style;
    mocks.list.overrideItemLayout = props.overrideItemLayout;
    return React.createElement(
      'flash-list',
      { onEndReached: props.onEndReached, onEndReachedThreshold: props.onEndReachedThreshold },
      props.data.map((item, index) => React.createElement(React.Fragment, { key: props.keyExtractor(item) }, props.renderItem({ item, index }))),
      props.ListFooterComponent ?? null,
    );
  },
}));

vi.mock('@/lib/navigation-hooks', () => ({ useIsFocused: () => true }));
vi.mock('@/lib/keyed-masonry-layouts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/keyed-masonry-layouts')>()),
  keyedGridData: mocks.keyedGridData,
}));
const useKeyedMasonryPlace = vi.hoisted(() => vi.fn((..._args: unknown[]) => mocks.place));
vi.mock('@/lib/use-keyed-masonry-place', () => ({ useKeyedMasonryPlace }));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock('expo-router', () => ({ Stack: { Screen: () => null }, router: mocks.router }));
vi.mock('expo-glass-effect', () => ({
  GlassView: ({ children }: MockProps) => React.createElement('glass-view', null, children),
  isGlassEffectAPIAvailable: () => false,
  isLiquidGlassAvailable: () => false,
}));
vi.mock('expo-linear-gradient', () => ({
  LinearGradient: (props: MockProps) => React.createElement('linear-gradient', props),
}));
vi.mock('expo-image', () => ({
  Image: (props: MockProps) => {
    React.useEffect(() => {
      mocks.imageMounts.push(String((props.source as { uri?: string } | undefined)?.uri));
    }, []);
    return React.createElement('image', props);
  },
}));

vi.mock('@/components/ui', async (importOriginal) => {
  // The real controls (`SegmentedControl` and the buttons): what the screen draws is what is pressed.
  const actual = await importOriginal<typeof import('@/components/ui')>();
  return {
    ...actual,
    AppText: ({ children, ...props }: MockProps) => React.createElement('app-text', props, children),
    PrimaryButton: (props: MockProps) => React.createElement('primary-button', props),
    SecondaryButton: (props: MockProps) => React.createElement('secondary-button', props),
    ToggleButton: (props: MockProps) => React.createElement('toggle-button', props),
    StatusBlock: (props: MockProps) => React.createElement('status-block', props),
  };
});
vi.mock('@/components/native-menu', () => ({
  NativeMenu: (props: MockProps) => React.createElement('native-menu', props),
}));
vi.mock('@/components/showcase-media-preview', () => ({
  ShowcaseMediaPreview: (props: MockProps) => React.createElement('showcase-media-preview', props),
}));
vi.mock('@/components/returned-video-preview', () => ({
  ReturnedVideoPreview: (props: MockProps) => React.createElement('returned-video-preview', props),
}));
vi.mock('@/components/feed-pagination-footer', () => ({
  FeedLoadMoreErrorFooter: (props: MockProps) => React.createElement('load-more-error', props),
}));
vi.mock('@/components/media-zoom', () => ({
  MediaZoomSourceView: ({ children }: MockProps) => React.createElement('zoom-source', null, children),
  MediaZoomSurface: ({ children }: MockProps) => React.createElement(React.Fragment, null, children),
  useMediaZoomSource: () => ({ capture: (open: (zoom: null) => void) => open(null), prepare: () => undefined }),
}));
vi.mock('@/components/skeleton', () => ({
  CreatorProfileSkeleton: (props: MockProps) => React.createElement('creator-profile-skeleton', props),
  SkeletonBone: (props: MockProps) => React.createElement('skeleton-bone', props),
}));

vi.mock('@/lib/auth', () => ({
  useAuth: () => ({ api: mocks.api, user: mocks.user, identityUserId: mocks.user?.id ?? null }),
}));
vi.mock('@/lib/dialog', () => ({
  showConfirmDialog: mocks.confirm,
  showErrorDialog: mocks.errorDialog,
  showMessageDialog: vi.fn(),
}));
vi.mock('@/lib/haptics', () => ({ haptic: mocks.haptic }));
vi.mock('@/lib/action-sheet', () => ({ showActionSheet: vi.fn() }));
vi.mock('@/lib/env', () => ({ env: { siteUrl: 'https://magicbooklet.test' } }));
vi.mock('@/lib/apple-zoom-available', () => ({ isAppleZoomAvailable: () => false }));
vi.mock('@/lib/platform-glyphs', () => ({ BackGlyph: () => null, ShareGlyph: () => null }));
vi.mock('@/lib/safe-area', () => ({
  resolvedBottomInset: (inset: number) => inset,
  resolvedTopInset: (inset: number) => inset,
}));
vi.mock('@/lib/media-zoom-transition', () => ({
  mediaItemAspectRatio: () => 1,
  showcaseMediaZoomPreview: () => null,
}));
vi.mock('@/lib/immersive-preview-view-model', () => ({
  buildImmersiveShowcaseItems: () => [],
  showcaseFeedItemOpenHref: () => '/viewer',
}));
vi.mock('@/lib/viewer-actions', () => ({
  buildShareUrl: (siteUrl: string, path: string, source: string) => `${siteUrl}${path}?s=${source}`,
}));

import { CreatorProfileScreen } from '@/components/creator-profile-screen';
import { AppShellContext } from '@/lib/app-shell-context';
import { appShellFor } from '@/lib/app-shell-layout';
import { CREATOR_GRID_GAP } from '@/lib/profile-grid-layout';
import { getReturnedVideoRests } from '@/lib/returned-video-rest';
import { SideInsetsContext } from '@/lib/side-insets-context';

function post(id: string, creatorId = 'creator-1'): ShowcaseFeedItem {
  return {
    id,
    mediaUrl: null,
    mediaKind: null,
    model: 'manual',
    title: `Post ${id}`,
    prompt: 'Prompt',
    body: 'Body',
    category: 'image',
    postFormat: 'media',
    saveCount: 0,
    remixCount: 0,
    commentCount: 0,
    createdAt: '2026-10-01T10:00:00.000Z',
    creator: { id: creatorId, username: creatorId === 'creator-1' ? 'luna' : 'nova', name: 'Creator', avatar: null },
    generationId: null,
    asset: null,
    canRemix: false,
  };
}

function creatorPage(overrides: Partial<CreatorProfileResponse> = {}): CreatorProfileResponse {
  return {
    profile: {
      id: 'creator-1',
      username: 'luna',
      displayName: 'Luna Studio',
      bio: null,
      avatarUrl: null,
      coverUrl: null,
      websiteUrl: null,
      twitterHandle: null,
      instagramHandle: null,
      tiktokHandle: null,
      location: null,
    },
    stats: { publicCreations: 2, totalSaves: 5, totalRemixes: 1, unlocks: 0, totalUnlockSales: 0, toolsUsed: [] },
    items: [post('post-1'), post('post-2')],
    pageInfo: { hasMore: false, nextLimit: null, nextOffset: null, limit: 24, offset: 0 },
    viewer: { isOwner: false, isFollowing: false, blockedByViewer: false },
    ...overrides,
  };
}

/** What the server answers for a creator the viewer blocked (WP2). */
const blockedPage = () => creatorPage({
  items: [],
  viewer: { isOwner: false, isFollowing: false, blockedByViewer: true },
});

const GRID_KEY = ['creator-profile', 'infinite', 'luna'] as const;

function newQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

function screen(queryClient: QueryClient, wrap: (node: React.ReactElement) => React.ReactElement = (node) => node) {
  return (
    <QueryClientProvider client={queryClient}>
      {wrap(<CreatorProfileScreen username="luna" />)}
    </QueryClientProvider>
  );
}

async function renderScreen(queryClient: QueryClient) {
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(screen(queryClient));
  });
  await settle();
  return tree;
}

/** React Query tells its observers on a zero timer; a few turns let a fetch land and draw. */
async function settle() {
  for (let turn = 0; turn < 4; turn += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

const byType = (tree: renderer.ReactTestRenderer, type: string) => tree.root.findAll((node) => String(node.type) === type);
const texts = (tree: renderer.ReactTestRenderer) => byType(tree, 'text').map((node) => [node.props.children].flat().join(''));
const tileLabels = (tree: renderer.ReactTestRenderer) => byType(tree, 'pressable')
  .map((node) => String(node.props.accessibilityLabel ?? ''))
  .filter((label) => label.startsWith('Open Post'));
const menuIds = (tree: renderer.ReactTestRenderer) => (byType(tree, 'native-menu')[0].props.model as NativeMenuModel)
  .sections.flatMap((section) => section.items.map((item) => item.id));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.fontScale = 1;
  mocks.width = 390;
  mocks.user = { id: 'viewer-1' };
  mocks.list.stickyHeaderIndices = undefined;
  mocks.imageMounts = [];
  mocks.confirm.mockResolvedValue(true);
  mocks.api.unblockUser.mockResolvedValue({ success: true, blocked: false });
  mocks.api.blockUser.mockResolvedValue({ success: true, blocked: true });
  mocks.api.setCreatorFollowing.mockResolvedValue({ following: true });
});

// Decision "blocked pairs on the creator page" (audit 02-1): the person who
// blocked a creator read "Creator not found" and had no way back from the page.
describe('the page of a creator the viewer blocked', () => {
  it('says so and offers Unblock, without their work or a Follow', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(blockedPage());
    const tree = await renderScreen(newQueryClient());

    // The web's panel says the same (`BlockedCreatorPanel.tsx`).
    expect(byType(tree, 'status-block').map((node) => [node.props.title, node.props.body])).toEqual([[
      'You blocked @luna',
      "You won't see their posts, and neither of you can follow the other.",
    ]]);
    expect(byType(tree, 'primary-button').map((node) => node.props.label)).toEqual(['Unblock']);
    // Who they are stays; their posts, the tabs over them and Follow do not.
    expect(texts(tree)).toContain('Luna Studio');
    expect(tileLabels(tree)).toEqual([]);
    expect(texts(tree)).not.toContain('Posts 2');
    expect(byType(tree, 'toggle-button')).toEqual([]);
    expect(mocks.list.stickyHeaderIndices).toBeUndefined();
    // Blocking again would do nothing; reporting them still matters.
    expect(menuIds(tree)).toEqual(['report-user']);
  });

  it('unblocks after asking, then reads the page again so their work comes back', async () => {
    let answerUnblock!: () => void;
    mocks.api.unblockUser.mockImplementation(() => new Promise((resolve) => {
      answerUnblock = () => resolve({ success: true, blocked: false });
    }));
    mocks.api.getCreatorProfile.mockResolvedValueOnce(blockedPage()).mockResolvedValue(creatorPage());
    const queryClient = newQueryClient();
    const blockedUser = (id: string) => ({ id, username: id, name: id, avatar: null, blockedAt: '2026-10-10T12:00:00.000Z' });
    queryClient.setQueryData(['blocked-users', 'viewer-1'], {
      success: true,
      blockedUsers: [blockedUser('creator-1'), blockedUser('creator-9')],
      hasMore: false,
    });
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries');
    const tree = await renderScreen(queryClient);

    await act(async () => {
      (byType(tree, 'primary-button')[0].props.onPress as () => void)();
    });
    expect(mocks.confirm).toHaveBeenCalledWith({
      title: 'Unblock @luna?',
      message: UNBLOCK_CONFIRM_MESSAGE,
      confirmLabel: 'Unblock',
    });
    expect(mocks.api.unblockUser).toHaveBeenCalledWith('creator-1');
    // The wait is narrated on the button, not left as a tap that did nothing.
    expect(byType(tree, 'primary-button')[0].props).toMatchObject({ loading: true, loadingLabel: 'Unblocking…' });

    await act(async () => answerUnblock());
    await settle();

    expect(mocks.api.getCreatorProfile).toHaveBeenCalledTimes(2);
    expect(mocks.api.getCreatorProfile).toHaveBeenLastCalledWith('luna', { limit: 24, offset: 0 });
    expect(byType(tree, 'status-block')).toEqual([]);
    expect(tileLabels(tree)).toEqual(['Open Post post-1', 'Open Post post-2']);
    expect(byType(tree, 'toggle-button').map((node) => [node.props.label, node.props.on])).toEqual([['Follow', false]]);
    expect(menuIds(tree)).toEqual(['report-user', 'block-user']);
    expect(mocks.haptic.success).toHaveBeenCalledTimes(1);
    expect(mocks.announce).toHaveBeenCalledWith('@luna unblocked.');
    // Settings → Blocked users opens without them.
    expect(queryClient.getQueryData<{ blockedUsers: Array<{ id: string }> }>(['blocked-users', 'viewer-1'])?.blockedUsers
      .map((blocked) => blocked.id)).toEqual(['creator-9']);
    // The lanes are marked stale, not read again (that re-ranks them).
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['showcase-feed'], refetchType: 'none' });
    expect(invalidate.mock.calls.filter(([filters]) => (filters?.queryKey as unknown[] | undefined)?.[0] === 'showcase-feed'))
      .toEqual([[{ queryKey: ['showcase-feed'], refetchType: 'none' }]]);
  });

  it('stays blocked, and says so, when the unblock is refused', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(blockedPage());
    const refusal = new ApiError('Could not unblock.', 500);
    mocks.api.unblockUser.mockRejectedValue(refusal);
    const tree = await renderScreen(newQueryClient());

    await act(async () => {
      (byType(tree, 'primary-button')[0].props.onPress as () => void)();
    });
    await settle();

    expect(mocks.errorDialog).toHaveBeenCalledWith('Could not unblock', refusal);
    expect(mocks.haptic.error).toHaveBeenCalledTimes(1);
    expect(byType(tree, 'status-block').map((node) => node.props.title)).toEqual(['You blocked @luna']);
    expect(byType(tree, 'primary-button')[0].props.loading).toBe(false);
    expect(mocks.api.getCreatorProfile).toHaveBeenCalledTimes(1);
  });

  it('asks nothing when the reader keeps the block', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(blockedPage());
    mocks.confirm.mockResolvedValue(false);
    const tree = await renderScreen(newQueryClient());

    await act(async () => {
      (byType(tree, 'primary-button')[0].props.onPress as () => void)();
    });

    expect(mocks.api.unblockUser).not.toHaveBeenCalled();
    expect(byType(tree, 'primary-button')[0].props.loading).toBe(false);
  });

  // Fast Refresh, or an <Activity> shown again, runs every effect once more over kept state.
  it('keeps the panel, and reads nothing again, after every effect runs again', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(blockedPage());
    const queryClient = newQueryClient();
    const inActivity = (mode: 'visible' | 'hidden') => screen(
      queryClient,
      (node) => <React.Activity mode={mode}>{node}</React.Activity>,
    );
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(inActivity('visible'));
    });
    await settle();

    await act(async () => { tree.update(inActivity('hidden')); });
    expect(tree.toJSON()).toBeNull();
    await act(async () => { tree.update(inActivity('visible')); });
    await settle();

    expect(byType(tree, 'status-block').map((node) => node.props.title)).toEqual(['You blocked @luna']);
    expect(mocks.api.getCreatorProfile).toHaveBeenCalledTimes(1);
  });
});

describe('a page that cannot be drawn', () => {
  // The creator blocked the viewer, or the handle is gone: the same answer.
  it('keeps "Creator not found" for a 404, with Explore as the way on', async () => {
    mocks.api.getCreatorProfile.mockRejectedValue(new ApiError('Creator not found.', 404));
    const tree = await renderScreen(newQueryClient());

    expect(byType(tree, 'status-block').map((node) => node.props.title)).toEqual(['Creator not found']);
    expect(byType(tree, 'secondary-button').map((node) => node.props.label)).toEqual(['Go to Explore']);
  });

  it('asks the reader to wait out a rate limit instead of checking their connection', async () => {
    mocks.api.getCreatorProfile.mockRejectedValue(new ApiError('Too many requests.', 429, { retryAfterSeconds: 30 }));
    const tree = await renderScreen(newQueryClient());

    expect(byType(tree, 'status-block').map((node) => node.props)).toEqual([expect.objectContaining({
      tone: 'danger',
      title: 'Could not load creator',
      body: 'Too many requests in a short time. Try again in 30 seconds.',
    })]);
    expect(byType(tree, 'secondary-button').map((node) => node.props.label)).toEqual(['Try again']);
  });
});

describe('blocking from the page', () => {
  function laneWith(items: ShowcaseFeedItem[]): InfiniteData<ShowcaseFeedResponse> {
    return {
      pages: [{ items, pageInfo: { hasMore: false, nextOffset: null, limit: 12, offset: 0 } } as unknown as ShowcaseFeedResponse],
      pageParams: [{ offset: 0 }],
    };
  }

  // Audit 02-4: the page waited for every feed lane to refetch before it
  // moved, with nothing on screen to say the block had landed.
  it('moves to Explore before any cache is read again, with the creator already out of the lanes', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    const queryClient = newQueryClient();
    const laneKey = ['showcase-feed', 'infinite', 'viewer-1', { category: 'all', sort: 'for-you' }];
    queryClient.setQueryData(laneKey, laneWith([post('post-1'), post('other-1', 'creator-2')]));
    const sourceKey = ['immersive-preview-source', 'showcase-feed', 'viewer-1', 'other-1'];
    queryClient.setQueryData<ImmersiveSourceData>(sourceKey, { showcaseItems: [post('post-1'), post('other-1', 'creator-2')] });
    const untouchedSourceKey = ['immersive-preview-source', 'showcase-feed', 'viewer-1', 'other-2'];
    const untouchedSource: ImmersiveSourceData = { showcaseItems: [post('other-2', 'creator-2')] };
    queryClient.setQueryData(untouchedSourceKey, untouchedSource);
    // No invalidation ever settles: a page that waited on one would never move.
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries').mockImplementation(() => new Promise<void>(() => undefined));
    const tree = await renderScreen(queryClient);

    const blockAction = (byType(tree, 'native-menu')[0].props.model as NativeMenuModel).sections[0].items
      .find((item) => item.id === 'block-user') as NativeMenuAction;
    await act(async () => {
      blockAction.onSelect();
    });
    await settle();

    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'Block @luna?', confirmLabel: 'Block user' }));
    expect(mocks.api.blockUser).toHaveBeenCalledWith('creator-1');
    expect(mocks.router.replace).toHaveBeenCalledWith('/(tabs)/showcase');
    expect(mocks.haptic.success).toHaveBeenCalledTimes(1);
    expect(mocks.announce).toHaveBeenCalledWith('@luna blocked.');
    // Navigation came before any invalidation was even asked for, and only the
    // Saved list and its count are read again, behind the move.
    expect(mocks.router.replace.mock.invocationCallOrder[0]).toBeLessThan(invalidate.mock.invocationCallOrder[0]);
    expect(invalidate.mock.calls.map(([filters]) => filters?.queryKey)).toEqual([
      ['profile-saved-media', 'viewer-1'],
      ['profile', 'viewer-1'],
      // Home's shelf is marked stale after the move, its card already gone: no read.
      ['home-shelf'],
    ]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ['home-shelf'], refetchType: 'none' });
    // The lanes and the reel sources lose the creator's posts without a read.
    const lane = queryClient.getQueryData<InfiniteData<ShowcaseFeedResponse>>(laneKey);
    expect(lane?.pages.flatMap((lanePage) => lanePage.items.map((item) => item.id))).toEqual(['other-1']);
    expect(queryClient.getQueryData<ImmersiveSourceData>(sourceKey)?.showcaseItems?.map((item) => item.id)).toEqual(['other-1']);
    expect(queryClient.getQueryData(untouchedSourceKey)).toBe(untouchedSource);
    // The grid holds what the server now answers for them, and no Follow.
    const grid = queryClient.getQueryData<InfiniteData<CreatorProfileResponse>>(GRID_KEY);
    expect(grid?.pages).toHaveLength(1);
    expect(grid?.pages[0]).toMatchObject({ items: [], viewer: { blockedByViewer: true, isFollowing: false } });
    expect(queryClient.getQueryData(['creator-follow-state', 'creator-1'])).toEqual({ following: false });
    expect(mocks.api.getCreatorProfile).toHaveBeenCalledTimes(1);
  });

  it('stays on the page and says why when the block is refused', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    const refusal = new ApiError('Could not block.', 500);
    mocks.api.blockUser.mockRejectedValue(refusal);
    const tree = await renderScreen(newQueryClient());

    const blockAction = (byType(tree, 'native-menu')[0].props.model as NativeMenuModel).sections[0].items
      .find((item) => item.id === 'block-user') as NativeMenuAction;
    await act(async () => {
      blockAction.onSelect();
    });
    await settle();

    expect(mocks.errorDialog).toHaveBeenCalledWith('Could not block user', refusal);
    expect(mocks.router.replace).not.toHaveBeenCalled();
    expect(tileLabels(tree)).toEqual(['Open Post post-1', 'Open Post post-2']);
  });
});

describe('the grid by the window', () => {
  const span = (kind: string) => {
    const layout: { span?: number } = {};
    mocks.list.overrideItemLayout?.(layout, { kind });
    return layout.span;
  };
  const readableColumns = (tree: renderer.ReactTestRenderer) => byType(tree, 'view')
    .filter((node) => node.props.style?.maxWidth === 640);
  // What stands in the grid's frame: padded to the tiles' outer edges and nothing else.
  const framedRows = (tree: renderer.ReactTestRenderer) => byType(tree, 'view').filter((node) => {
    const style = node.props.style as Record<string, unknown> | undefined;
    return style !== undefined && !Array.isArray(style) && Object.keys(style).length === 1 && style.paddingHorizontal === CREATOR_GRID_GAP / 2;
  });
  async function renderBeside(queryClient: QueryClient, window: { width: number; height: number }) {
    mocks.width = window.width;
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(screen(queryClient, (node) => (
        <AppShellContext.Provider value={appShellFor(window)}>{node}</AppShellContext.Provider>
      )));
    });
    await settle();
    return tree;
  }

  it('draws a phone two columns on a page of 430 at most, the header across it', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    const tree = await renderScreen(newQueryClient());

    expect(mocks.list.numColumns).toBe(2);
    expect(mocks.list.style).toMatchObject({ maxWidth: 430, alignSelf: 'center' });
    expect(span('header')).toBe(2);
    expect(span('tabs')).toBe(2);
    expect(span('post')).toBeUndefined();
    expect(readableColumns(tree)).toHaveLength(0);
    expect(framedRows(tree)).toHaveLength(0);
  });

  it('spans an unfolded window with three columns, the header and tabs in the grid\'s frame', async () => {
    mocks.width = 701;
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    const tree = await renderScreen(newQueryClient());

    expect(mocks.list.numColumns).toBe(3);
    expect(mocks.list.style?.maxWidth).toBeUndefined();
    expect(span('header')).toBe(3);
    expect(span('tabs')).toBe(3);
    expect(span('post')).toBeUndefined();
    // The header's card and the tabs stand on the tiles' outer edges: one frame (W7).
    expect(readableColumns(tree)).toHaveLength(0);
    expect(framedRows(tree)).toHaveLength(2);
  });

  it('lays out the room beside the sidebar of a tablet held sideways, the card and the grid on one frame', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue({ ...creatorPage(), profile: { ...creatorPage().profile, bio: 'Makes moody portraits.' } });
    const tree = await renderBeside(newQueryClient(), { width: 1280, height: 800 });

    // 1,280 less the sidebar's 216: five columns, where the window would hold six.
    expect(mocks.list.numColumns).toBe(5);
    expect(mocks.list.style?.maxWidth).toBeUndefined();
    expect(readableColumns(tree)).toHaveLength(0);
    expect(framedRows(tree)).toHaveLength(2);
    // The bio keeps a readable line across the wide card.
    expect(byType(tree, 'text').find((node) => node.props.children === 'Makes moody portraits.')?.props.style)
      .toMatchObject({ maxWidth: 640 });
  });

  it('keeps the wider grid in a room under 600 beside the sidebar of a tablet held upright', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    await renderBeside(newQueryClient(), { width: 800, height: 1280 });

    // 800 less 216 is 584, a compact width, but the window is a tablet's: three columns, not a phone's two.
    expect(mocks.list.numColumns).toBe(3);
    expect(mocks.list.style?.maxWidth).toBeUndefined();
  });

  // C4 (2026-12-03): FlashList's own correction lost the reader's place on a
  // change of density (Android's Display size). The grid keeps it as Explore
  // keeps its own: by the list's offset, the correction off
  // (`flash-list-keyed-grid.test.ts`).
  it("keeps the reader's place by its own offset, with FlashList's correction off", async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    await renderScreen(newQueryClient());

    expect(mocks.list.maintainVisibleContentPosition).toEqual({ disabled: true });
    // The list's rows are named as this creator's grid, by its tab, with the
    // tiles' own estimate of their height at another width.
    expect(mocks.keyedGridData).toHaveBeenLastCalledWith(mocks.list.data, 'creator:luna:creations', creatorCellHeightAtWidth);
    expect(useKeyedMasonryPlace).toHaveBeenLastCalledWith(expect.anything(), mocks.list.data, 390);

    mocks.list.onScroll?.({ nativeEvent: { contentOffset: { y: 812 } } });
    expect(mocks.place.onScroll).toHaveBeenCalledWith(812);
    mocks.list.onScrollBeginDrag?.();
    expect(mocks.place.onScrollBeginDrag).toHaveBeenCalledTimes(1);
    mocks.list.onContentSizeChange?.(390, 4000);
    expect(mocks.place.onContentSizeChange).toHaveBeenCalledTimes(1);
  });

  it('follows the window it is drawn in: an unfold is a change of width the place hook is given', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    const queryClient = newQueryClient();
    const tree = await renderScreen(queryClient);
    mocks.width = 701;
    await act(async () => {
      tree.update(screen(queryClient));
    });
    expect(useKeyedMasonryPlace).toHaveBeenLastCalledWith(expect.anything(), mocks.list.data, 701);
  });
});

describe('the header', () => {
  // Decision D10: the same stat labels on both clients.
  it('labels the counts Posts, Saves, Remixes and Recipes', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    const tree = await renderScreen(newQueryClient());

    expect(texts(tree).filter((text) => ['Posts', 'Saves', 'Saves received', 'Remixes', 'Recipes'].includes(text)))
      .toEqual(['Posts', 'Saves', 'Remixes', 'Recipes']);
    expect(texts(tree)).toContain('Posts 2');
  });

  // Post view counts (step 3): the creator's views beside Posts, as the web's
  // header draws them, and no column while there are none.
  it('adds Views after Posts, in the shared figure, spoken whole, and none at 0', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage({
      stats: { publicCreations: 2, totalSaves: 5, totalViews: 1290, totalRemixes: 1, unlocks: 0, totalUnlockSales: 0, toolsUsed: [] },
    }));
    const tree = await renderScreen(newQueryClient());
    expect(texts(tree).filter((text) => ['Posts', 'Views', 'Saves', 'Remixes', 'Recipes'].includes(text)))
      .toEqual(['Posts', 'Views', 'Saves', 'Remixes', 'Recipes']);
    expect(texts(tree)).toContain('1.3K');
    expect(byType(tree, 'view').some((node) => node.props.accessible && node.props.accessibilityLabel === '1,290 views')).toBe(true);

    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage({
      stats: { publicCreations: 2, totalSaves: 5, totalViews: 0, totalRemixes: 1, unlocks: 0, totalUnlockSales: 0, toolsUsed: [] },
    }));
    const none = await renderScreen(newQueryClient());
    expect(texts(none)).not.toContain('Views');
  });

  it("shares the creator's link alone on iOS, once (review of #801)", async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    vi.mocked(Share.share).mockResolvedValueOnce({ action: 'dismissedAction' } as never);
    const tree = await renderScreen(newQueryClient());

    const share = byType(tree, 'pressable').find((node) => node.props.accessibilityLabel === 'Share profile')!;
    await act(async () => { (share.props.onPress as () => void)(); });

    expect(Share.share).toHaveBeenCalledWith({ url: expect.stringMatching(/\/creators\/luna\?s=creator-profile$/) });
  });

  it('holds Follow while the change is on its way, so it cannot be sent twice', async () => {
    let answer!: (value: { following: boolean }) => void;
    mocks.api.setCreatorFollowing.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    const tree = await renderScreen(newQueryClient());

    const toggle = () => byType(tree, 'toggle-button')[0];
    expect(toggle().props).toMatchObject({ label: 'Follow', on: false, loading: false });
    await act(async () => {
      (toggle().props.onPress as () => void)();
    });
    await settle();
    // Following at once, waiting until the server answers.
    expect(toggle().props).toMatchObject({ label: 'Following', on: true, loading: true });

    await act(async () => answer({ following: true }));
    await settle();
    // Answered: free again (the page is then read anew, here from a stub that still says not following).
    expect(mocks.api.setCreatorFollowing).toHaveBeenCalledTimes(1);
    expect(toggle().props.loading).toBe(false);
  });

  // The reel keeps its own answer for a creator (`useCreatorFollow`), for five
  // minutes; a Follow pressed here must not leave it saying otherwise.
  it("hands a Follow pressed here to the reel's own record of it", async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    const queryClient = newQueryClient();
    queryClient.setQueryData(['creator-follow-state', 'creator-1'], { following: false });
    const tree = await renderScreen(queryClient);

    const follow = byType(tree, 'toggle-button').find((node) => node.props.label === 'Follow');
    await act(async () => {
      (follow!.props.onPress as () => void)();
    });
    await settle();

    expect(mocks.api.setCreatorFollowing).toHaveBeenCalledWith('creator-1', true);
    expect(queryClient.getQueryData(['creator-follow-state', 'creator-1'])).toEqual({ following: true });
  });
});

// iPhone simulator, 2026-11-03: a creator opened from a reel had slid in by
// about +400 ms and drew a skeleton until +1100–1750 ms.
// Owner, 2026-12-23: a project is a post, so it is among the creator's posts; the tab shows them alone.
describe('the Projects tab', () => {
  const project = (id: string) => ({
    ...post(id),
    mediaKind: 'video' as const,
    mediaUrl: 'https://cdn.example.test/cut.mp4',
    mediaItems: [{ id: `${id}-cut`, url: 'https://cdn.example.test/cut.mp4', mediaKind: 'video' as const, project: { shotCount: 24, hasFinalCut: true } }],
  }) as ShowcaseFeedItem;
  const stats = (projects?: number) => ({ publicCreations: 3, totalSaves: 0, totalRemixes: 0, unlocks: 0, totalUnlockSales: 0, toolsUsed: [], projects });
  const tab = (tree: renderer.ReactTestRenderer) => byType(tree, 'pressable').find((node) => String(node.props.accessibilityLabel ?? '').startsWith('Projects'));

  it('is there for a creator who has one, and shows their projects alone', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage({ stats: stats(1), items: [post('post-1'), project('film')] }));
    const tree = await renderScreen(newQueryClient());
    expect(tab(tree)).toBeDefined();
    await act(async () => { tab(tree)!.props.onPress(); });
    await settle();
    expect(tileLabels(tree)).toHaveLength(1);
    expect(tileLabels(tree)[0]).toContain('Post film');
  });

  // Equal quarters of a 360pt phone cut "Projects 2" and "Recipes 2" short (emulator, 2026-12-23).
  it('makes four, each with the room its words need; larger text leaves the counts to be spoken', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage({ stats: stats(2) }));
    const tabs = (tree: renderer.ReactTestRenderer) => byType(tree, 'pressable').filter((node) => node.props.accessibilityState?.selected !== undefined);
    const drawn = (tree: renderer.ReactTestRenderer) => tabs(tree).map((node) => node.findAll((child) => String(child.type) === 'text').map((child) => child.props.children).join(''));
    const fill = (tree: renderer.ReactTestRenderer) => tree.root.findAll((node) => node.props.role === 'tab' && Array.isArray(node.props.options))[0]!.props.fill;

    const tree = await renderScreen(newQueryClient());
    expect(drawn(tree)).toEqual(['Posts 3', 'Projects 2', 'Recipes 0', 'Tools 0']);
    expect(fill(tree)).toBe('by-content');
    act(() => tree.unmount());

    mocks.fontScale = 1.3;
    const larger = await renderScreen(newQueryClient());
    expect(drawn(larger)).toEqual(['Posts', 'Projects', 'Recipes', 'Tools']);
    expect(tabs(larger).map((node) => node.props.accessibilityLabel)).toEqual(['Posts 3', 'Projects 2', 'Recipes 0', 'Tools 0']);
    act(() => larger.unmount());

    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage({ stats: stats(0) }));
    const three = await renderScreen(newQueryClient());
    expect(drawn(three)).toEqual(['Posts 3', 'Recipes 0', 'Tools 0']);
    expect(fill(three)).toBe(true);
  });

  it('is not there without one, or on a server that does not count them', async () => {
    for (const given of [0, undefined]) {
      mocks.api.getCreatorProfile.mockResolvedValue(creatorPage({ stats: stats(given) }));
      expect(tab(await renderScreen(newQueryClient()))).toBeUndefined();
    }
  });

  it('reads on for one that is on a later page, and stops once all are here', async () => {
    mocks.api.getCreatorProfile.mockImplementation(async (_name: string, page?: { offset?: number }) => ((page?.offset ?? 0) > 0
      ? creatorPage({ stats: stats(1), items: [project('film')], pageInfo: { hasMore: true, nextLimit: 24, nextOffset: 48, limit: 24, offset: 24 } })
      : creatorPage({ stats: stats(1), pageInfo: { hasMore: true, nextLimit: 24, nextOffset: 24, limit: 24, offset: 0 } })));
    const tree = await renderScreen(newQueryClient());
    expect(mocks.api.getCreatorProfile).toHaveBeenCalledTimes(1);
    await act(async () => { tab(tree)!.props.onPress(); });
    await settle();
    expect(tileLabels(tree)).toHaveLength(1);
    expect(mocks.api.getCreatorProfile).toHaveBeenCalledTimes(2);
  });

  // Review of #1169, finding 14.
  it('never says there are none while the page they are on could not be read', async () => {
    mocks.api.getCreatorProfile.mockImplementation(async (_name: string, page?: { offset?: number }) => {
      if ((page?.offset ?? 0) > 0) throw new Error('offline');
      return creatorPage({ stats: stats(1), pageInfo: { hasMore: true, nextLimit: 24, nextOffset: 24, limit: 24, offset: 0 } });
    });
    const tree = await renderScreen(newQueryClient());
    await act(async () => { tab(tree)!.props.onPress(); });
    await settle();
    expect(mocks.api.getCreatorProfile).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(tree.toJSON())).not.toContain('No projects yet');
  });
});

describe('a page opened from a post of theirs', () => {
  const LANE_KEY = ['showcase-feed', 'infinite', 'viewer-1', { category: 'all', sort: 'for-you' }];

  /** One of luna's posts, as Home's lane holds it. */
  function lunaInLane(queryClient: QueryClient) {
    const item: ShowcaseFeedItem = {
      ...post('post-9'),
      creator: { id: 'creator-1', username: 'luna', name: 'Luna Studio', avatar: 'https://cdn.test/luna.jpg' },
    };
    queryClient.setQueryData<InfiniteData<ShowcaseFeedResponse>>(LANE_KEY, {
      pages: [{ items: [item], pageInfo: { hasMore: false, nextOffset: null, limit: 12, offset: 0 } } as unknown as ShowcaseFeedResponse],
      pageParams: [{ offset: 0 }],
    });
  }

  /** The page's read, held until the test lets it land or fail. */
  function heldRead() {
    const read = {} as { land: (page: CreatorProfileResponse) => void; fail: (error: unknown) => void };
    mocks.api.getCreatorProfile.mockImplementation(() => new Promise((resolve, reject) => {
      read.land = resolve;
      read.fail = reject;
    }));
    return read;
  }

  it('draws who they are from the first frame, and nothing the read has not said', async () => {
    const queryClient = newQueryClient();
    lunaInLane(queryClient);
    const read = heldRead();
    const tree = await renderScreen(queryClient);

    expect(byType(tree, 'creator-profile-skeleton')).toEqual([]);
    expect(texts(tree)).toEqual(expect.arrayContaining(['Luna Studio', '@luna']));
    expect(byType(tree, 'image').map((node) => node.props.source)).toEqual([{ uri: 'https://cdn.test/luna.jpg' }]);
    // Whose page it is, whether the reader follows it, its counts and its
    // tabs all wait for the read.
    expect(byType(tree, 'toggle-button')).toEqual([]);
    expect(byType(tree, 'native-menu')).toEqual([]);
    expect(byType(tree, 'pressable').map((node) => node.props.accessibilityLabel)).not.toContain('Share profile');
    expect(texts(tree).filter((text) => /^(Posts|Saves|Remixes|Recipes)/.test(text))).toEqual([]);
    expect(mocks.list.stickyHeaderIndices).toBeUndefined();
    // The grid's shape until the posts come, said once to a screen reader.
    expect(byType(tree, 'skeleton-bone')).toHaveLength(6);
    expect(byType(tree, 'view')
      .filter((node) => node.props.accessibilityRole === 'progressbar')
      .map((node) => node.props.accessibilityLabel)).toEqual(['Loading posts']);

    const profile = { ...creatorPage().profile, avatarUrl: 'https://cdn.test/luna.jpg', bio: 'Neon portraits' };
    await act(async () => read.land(creatorPage({ profile })));
    await settle();

    expect(byType(tree, 'skeleton-bone')).toEqual([]);
    expect(tileLabels(tree)).toEqual(['Open Post post-1', 'Open Post post-2']);
    expect(byType(tree, 'toggle-button').map((node) => [node.props.label, node.props.on])).toEqual([['Follow', false]]);
    expect(texts(tree)).toEqual(expect.arrayContaining(['Neon portraits', 'Posts 2', 'Saves']));
    expect(mocks.list.stickyHeaderIndices).toEqual([1]);
    // Filled in, not drawn again: the avatar mounted once.
    expect(mocks.imageMounts).toEqual(['https://cdn.test/luna.jpg']);
    expect(mocks.api.getCreatorProfile).toHaveBeenCalledTimes(1);
  });

  // Review of #679: the page looked through every cache of posts as it
  // mounted, its own grid held or not.
  describe('looking for a post of theirs', () => {
    /** The page's look through the posts the app holds: Home's and Explore's lanes come first. */
    const lookups = (findAll: { mock: { calls: unknown[][] } }) => findAll.mock.calls
      .filter(([filters]) => (filters as { queryKey?: unknown[] } | undefined)?.queryKey?.[0] === 'showcase-feed');

    it('does not, for a page it holds already', async () => {
      const queryClient = newQueryClient();
      lunaInLane(queryClient);
      queryClient.setQueryData(GRID_KEY, { pages: [creatorPage()], pageParams: [0] });
      const findAll = vi.spyOn(queryClient.getQueryCache(), 'findAll');
      const tree = await renderScreen(queryClient);

      expect(tileLabels(tree)).toEqual(['Open Post post-1', 'Open Post post-2']);
      expect(lookups(findAll)).toEqual([]);
    });

    it('does once for a page it is still reading, and not again once the read lands', async () => {
      const queryClient = newQueryClient();
      lunaInLane(queryClient);
      const read = heldRead();
      const findAll = vi.spyOn(queryClient.getQueryCache(), 'findAll');
      const tree = await renderScreen(queryClient);
      expect(texts(tree)).toContain('Luna Studio');
      expect(lookups(findAll)).toHaveLength(1);

      await act(async () => read.land(creatorPage()));
      await settle();

      expect(tileLabels(tree)).toEqual(['Open Post post-1', 'Open Post post-2']);
      expect(lookups(findAll)).toHaveLength(1);
    });
  });

  it('draws the skeleton, as before, for a creator the app holds no post of', async () => {
    heldRead();
    const tree = await renderScreen(newQueryClient());

    expect(byType(tree, 'creator-profile-skeleton')).toHaveLength(1);
    expect(byType(tree, 'creator-profile-skeleton')[0].props).toEqual({ columns: 2 });
    expect(texts(tree)).not.toContain('@luna');
  });

  it("draws an unfolded window's skeleton in the page's columns", async () => {
    mocks.width = 701;
    heldRead();
    const tree = await renderScreen(newQueryClient());

    expect(byType(tree, 'creator-profile-skeleton')[0].props).toEqual({ columns: 3 });
  });

  it('says what failed in place of the header it drew when the read fails', async () => {
    const queryClient = newQueryClient();
    lunaInLane(queryClient);
    const read = heldRead();
    const tree = await renderScreen(queryClient);
    expect(texts(tree)).toContain('Luna Studio');

    await act(async () => read.fail(new ApiError('Failed to fetch creator profile.', 500)));
    await settle();

    expect(byType(tree, 'status-block').map((node) => node.props.title)).toEqual(['Could not load creator']);
    expect(texts(tree)).not.toContain('Luna Studio');
  });
});

// Post view counts (step 3): a tile draws its post's views bottom left, on the
// tiles' chip, and its button says them.
describe("a tile's views", () => {
  it('draws the views on the tile and says them in its label, and none at 0', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage({
      items: [{ ...post('post-1'), viewCount: 1234 }, { ...post('post-2'), viewCount: 0 }],
    }));
    const tree = await renderScreen(newQueryClient());

    expect(tileLabels(tree)).toEqual(['Open Post post-1, 1,234 views', 'Open Post post-2']);
    const chips = byType(tree, 'view').filter((node) => node.props.testID === 'post-view-count-chip');
    expect(chips).toHaveLength(1);
    expect(chips[0].props).toMatchObject({ pointerEvents: 'none', importantForAccessibility: 'no-hide-descendants' });
    expect(chips[0].findAll((node) => String(node.type) === 'text').map((node) => node.props.children)).toEqual(['1.2K']);
  });

  it("ends a written post's tile above its views, and keeps its full depth without them", async () => {
    const note = (id: string, viewCount: number) => ({
      ...post(id),
      category: 'text' as const,
      postFormat: 'text' as const,
      body: 'Open with a hard rim light. Then soften the fill until the face holds its shape.',
      viewCount,
    });
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage({ items: [note('note-1', 56), note('note-2', 0)] }));
    const tree = await renderScreen(newQueryClient());

    // The plate's padding at its foot: the chip's inset, its height and a gap; 14 without one.
    const plates = tree.root.findAll((node) => node.props.testID === 'creator-text-post-plate' && typeof node.props.bodyLines === 'number');
    expect(plates.map((plate) => plate.props.paddingBottom)).toEqual([38, undefined]);
    expect(plates[0].props.bodyLines).toBeLessThan(plates[1].props.bodyLines);
  });

  it('keeps the written tile clear of a chip grown with large text, whose figure stops at the controls’ cap (review of #929)', async () => {
    mocks.fontScale = 2;
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage({
      items: [{ ...post('note-1'), category: 'text' as const, postFormat: 'text' as const, body: 'Open with a hard rim light.', viewCount: 56 }],
    }));
    const tree = await renderScreen(newQueryClient());

    const chip = byType(tree, 'view').find((node) => node.props.testID === 'post-view-count-chip');
    const figure = chip!.findAll((node) => String(node.type) === 'text')[0];
    // 14pt lines at 1.6x at most, and 8 for the chip's own room.
    expect(figure.props.maxFontSizeMultiplier).toBe(1.6);
    expect(chip!.props.style).toMatchObject({ minHeight: 31 });
    const plate = tree.root.findAll((node) => node.props.testID === 'creator-text-post-plate' && typeof node.props.bodyLines === 'number')[0];
    // The inset, the grown chip and a gap.
    expect(plate.props.paddingBottom).toBe(8 + 31 + 8);
  });

  it('lifts the views above a carousel’s page dots, and leaves them at the corner on a single picture (review of #929)', async () => {
    const pictures = (id: string, count: number) => ({
      ...post(id),
      mediaUrl: `https://cdn.example.test/${id}-0.png`,
      mediaKind: 'image' as const,
      mediaItems: Array.from({ length: count }, (_, index) => ({
        id: `${id}:${index}`,
        url: `https://cdn.example.test/${id}-${index}.png`,
        previewUrl: `https://cdn.example.test/${id}-${index}.png`,
        mediaKind: 'image' as const,
        contentType: 'image/png',
        originalName: null,
        width: 400,
        height: 500,
        durationSeconds: null,
        sortOrder: index,
        gridReady: true,
      })),
      viewCount: 345,
    });
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage({ items: [pictures('five', 5), pictures('one', 1)] }));
    const tree = await renderScreen(newQueryClient());

    const placements = byType(tree, 'view')
      .filter((node) => node.findAll((child) => child.props.testID === 'post-view-count-chip').length > 0 && node.props.style?.position === 'absolute')
      .map((node) => node.props.style.bottom);
    // Dots 5 tall, 10 up, and a gap of 6; the corner's inset of 8 without them.
    expect(placements).toEqual([21, 8]);
  });
});

describe("a clip's tile and the reel that closes into it", () => {
  // The owner, 2026-12-09: "opned one video and the press back and the video
  // resumes in small preview". The reel hands its player to the tile it shrinks
  // into, on both platforms, and a tile that is one poster of a clip carries on
  // with it (components/returned-video-preview.tsx) until the grid is dragged.
  const clip = (id: string, previewUrl: string | null): ShowcaseFeedItem => ({
    ...post(id),
    mediaUrl: `https://cdn.example.test/${id}.mp4`,
    mediaKind: 'video',
    category: 'video',
    mediaItems: [{
      id: `${id}:0`,
      url: `https://cdn.example.test/${id}.mp4`,
      renditionUrl: `https://cdn.example.test/${id}-720.mp4`,
      previewUrl,
      mediaKind: 'video',
      contentType: 'video/mp4',
      originalName: null,
      width: 720,
      height: 1280,
      durationSeconds: 5,
      sortOrder: 0,
      gridReady: true,
    }],
  });
  const returnedStreams = (tree: renderer.ReactTestRenderer) =>
    byType(tree, 'returned-video-preview').map((node) => node.props.url);

  // Without UIKit's zoom here (the mock says it is not available): Android's
  // reel hands its player back as well as an iPhone's.
  it('takes back the stream the reel plays, on a tile that is one poster of a clip', async () => {
    // A clip with no poster plays in its tile itself and takes its own player
    // back; a picture has no clip.
    const picture = { ...post('picture'), mediaUrl: 'https://cdn.example.test/picture.png', mediaKind: 'image' as const };
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage({
      items: [clip('poster', 'https://cdn.example.test/poster.jpg'), clip('bare', null), picture],
    }));
    const tree = await renderScreen(newQueryClient());

    expect(returnedStreams(tree)).toEqual(['https://cdn.example.test/poster-720.mp4']);
  });

  it('rests the clip a reel handed back when the grid is dragged', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    await renderScreen(newQueryClient());
    const before = getReturnedVideoRests();

    mocks.list.onScrollBeginDrag?.();

    expect(getReturnedVideoRests()).toBe(before + 1);
  });
});

describe('paging the grid', () => {
  const grid = (tree: renderer.ReactTestRenderer) => byType(tree, 'flash-list')[0].props;
  const pageAsks = () => mocks.api.getCreatorProfile.mock.calls
    .filter(([, options]) => ((options as { offset?: number } | undefined)?.offset ?? 0) > 0);

  // Two screens of runway so a fling never outruns the next page (feel audit
  // 2026-11-27: a third of a screen ran out under a fling on the S24).
  it('asks for the next page two screens before the end of the grid', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    const tree = await renderScreen(newQueryClient());
    expect(grid(tree).onEndReachedThreshold).toBe(2);
  });

  // FlashList asks once as the list nears its end and again only when its data
  // changes. A page that lands inside the gate's cooldown with the grid still
  // within its runway was refused at that render and never asked for again.
  it('asks again, as the cooldown ends, for a page refused while one was landing', async () => {
    let now = Date.parse('2026-11-27T10:00:00.000Z');
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => now);
    try {
      mocks.api.getCreatorProfile.mockImplementation(async (_username: string, options?: { offset?: number }) => {
        const offset = options?.offset ?? 0;
        return creatorPage({
          items: [post(`post-${offset + 1}`), post(`post-${offset + 2}`)],
          pageInfo: { hasMore: true, nextLimit: 24, nextOffset: offset + 24, limit: 24, offset },
        });
      });
      const tree = await renderScreen(newQueryClient());

      await act(async () => grid(tree).onEndReached());
      await settle();
      expect(pageAsks()).toHaveLength(1);

      // The page has landed, 10 ms short of the cooldown's end, with the grid
      // still within its runway: FlashList asks again, and the gate refuses.
      now += 790;
      await act(async () => grid(tree).onEndReached());
      await settle();
      expect(pageAsks()).toHaveLength(1);

      // The cooldown ends with nothing drawn again: the gate asks by itself.
      now += 10;
      await act(async () => {
        await vi.waitFor(() => expect(pageAsks()).toHaveLength(2), { timeout: 2000, interval: 5 });
      });
      await settle();
      expect(pageAsks()).toHaveLength(2);
    } finally {
      clock.mockRestore();
    }
  });
});

// The server passes a post's stored tool name through (`magicbooklet` for the
// app's own, capitalised on older posts), so the page reads it as the web's
// creator page does: the app's own tool is the product, in two words (#969).
describe('the tool a post was made with', () => {
  it("names the app's own tool as the product, whatever spelling the post stored, and any other tool as stored", async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage({
      items: [
        { ...post('post-1'), sourceTool: 'magicbooklet' },
        { ...post('post-2'), sourceTool: 'Kling 2.6' },
      ],
    }));
    const tree = await renderScreen(newQueryClient());

    expect(texts(tree)).toEqual(expect.arrayContaining(['Made with Magic Booklet', 'Made with Kling 2.6']));
    expect(texts(tree).join('\n')).not.toMatch(/magicbooklet/i);
  });

  it("lists the app's own tool under Tools by the product's name, and still opens Explore on its slug", async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage({
      stats: {
        publicCreations: 2, totalSaves: 5, totalRemixes: 1, unlocks: 0, totalUnlockSales: 0,
        toolsUsed: [{ slug: 'magicbooklet', label: 'Magicbooklet', count: 2 }],
      },
    }));
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(
        <QueryClientProvider client={newQueryClient()}>
          <CreatorProfileScreen username="luna" initialTab="tools" />
        </QueryClientProvider>,
      );
    });
    await settle();

    expect(texts(tree)).toContain('Magic Booklet');
    const row = tree.root.find((node) => String(node.type) === 'pressable'
      && node.props.accessibilityLabel === 'View posts made with Magic Booklet');
    act(() => {
      row.props.onPress();
    });
    expect(mocks.router.push).toHaveBeenCalledWith({ pathname: '/(tabs)/showcase', params: { tool: 'magicbooklet' } });
  });
});

// W8, and the review of #1032 (finding 3): the page's paddings were held by nothing.
describe("the creator page and the window's side insets", () => {
  const rootStyle = (tree: renderer.ReactTestRenderer) => {
    const roots = byType(tree, 'view').filter((node) => {
      const style = node.props.style as Record<string, unknown> | undefined;
      return style?.flex === 1 && style !== undefined && 'paddingRight' in style;
    });
    expect(roots.length).toBeGreaterThan(0);
    return roots[0].props.style as Record<string, unknown>;
  };

  async function renderInsideInsets(queryClient: QueryClient) {
    let tree!: renderer.ReactTestRenderer;
    await act(async () => {
      tree = renderer.create(screen(queryClient, (node) => (
        <SideInsetsContext.Provider value={{ left: 0, right: 84 }}>{node}</SideInsetsContext.Provider>
      )));
    });
    await settle();
    return tree;
  }

  it('stands the page inside them, and spans the window without them', async () => {
    mocks.api.getCreatorProfile.mockResolvedValue(creatorPage());
    expect(rootStyle(await renderScreen(newQueryClient()))).toMatchObject({ paddingLeft: 0, paddingRight: 0 });
    expect(rootStyle(await renderInsideInsets(newQueryClient()))).toMatchObject({ paddingLeft: 0, paddingRight: 84 });
  });

  it('stands a page that cannot be drawn inside them too', async () => {
    mocks.api.getCreatorProfile.mockRejectedValue(new ApiError('Creator not found.', 404));
    const tree = await renderInsideInsets(newQueryClient());
    expect(byType(tree, 'status-block').map((node) => node.props.title)).toEqual(['Creator not found']);
    expect(rootStyle(tree)).toMatchObject({ paddingLeft: 0, paddingRight: 84 });
  });
});
