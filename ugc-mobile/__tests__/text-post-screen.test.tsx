// Define React Native development globals for react-test-renderer.
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import { Share } from 'react-native';
import renderer from 'react-test-renderer';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ApiError } from '@/lib/api-client';
import { CREATOR_PROFILE_PRESS_DELAY_MS, setCreatorProfilePreparer } from '@/lib/creator-profile-opening';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import type { NsfwReveal } from '@/lib/use-nsfw-reveal';
import { projectQueryKey } from '@/lib/use-project-shots';
import type { ViewerActionCallbacks } from '@/lib/use-viewer-action-handlers';
import { answerRemixLinkLead, useRemixLinkLead } from '@/lib/remix-link-state';
import { getViewerSafetyActions } from '@/lib/viewer-actions';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;
type QueryResult = { data: unknown; isError: boolean; error: unknown; refetch: () => unknown };

const mocks = vi.hoisted(() => ({
  platform: { OS: 'ios' },
  dismissKeyboard: vi.fn(),
  router: { push: vi.fn(), replace: vi.fn(), back: vi.fn(), canGoBack: vi.fn(() => true), setParams: vi.fn() },
  params: { id: 'post-1' } as Record<string, string | undefined>,
  auth: {
    api: {
      getShowcasePost: vi.fn(),
      getOwnerPost: vi.fn(),
      getProfile: vi.fn(),
      shareShowcasePost: vi.fn(),
      recordShareVisit: vi.fn(),
      resolveShowcasePost: vi.fn(),
      revealNsfwPost: vi.fn(),
    },
    user: { id: 'viewer-1' } as { id: string } | null,
    identityUserId: 'viewer-1' as string | null,
    isLoading: false,
  },
  showcasePost: { data: undefined, isError: false, error: null, refetch: vi.fn() } as {
    data: unknown;
    isError: boolean;
    error: unknown;
    refetch: () => unknown;
  },
  // The owner's read of their own post (`api.getOwnerPost`), from Profile.
  ownerPost: { data: undefined, isError: false, error: null, refetch: vi.fn() } as {
    data: unknown;
    isError: boolean;
    error: unknown;
    refetch: () => unknown;
  },
  // The legacy-id resolver's read (`api.resolveShowcasePost`).
  resolvedPost: { data: undefined, isError: false, error: null, refetch: vi.fn() } as {
    data: unknown;
    isError: boolean;
    error: unknown;
    refetch: () => unknown;
  },
  queryOptions: [] as Array<{ queryKey: readonly unknown[]; enabled?: boolean; queryFn?: () => unknown }>,
  saveOptions: { current: null as { sourceSurface?: string; authReturnTo?: string } | null },
  callbacksFor: { current: null as ((item: ImmersivePreviewItem) => ViewerActionCallbacks) | null },
  // The shared link's invite (`lib/use-invite-share-capture.ts`): what the page hands it.
  inviteShareCapture: vi.fn(),
  // The post's view (post view counts): the app in front, and what the page reports.
  appState: { currentState: 'active', addEventListener: vi.fn(() => ({ remove: vi.fn() })) },
  reportPostView: vi.fn(() => true),
  queryClient: { getQueryData: vi.fn(), setQueryData: vi.fn() },
}));

vi.mock('react-native', () => {
  const FlatList = React.forwardRef(function FlatList(
    { data, renderItem, keyExtractor, ...props }: {
      data: string[];
      renderItem: (info: { item: string; index: number }) => React.ReactNode;
      keyExtractor: (item: string) => string;
      // What a tap and a drag do with the keyboard up: the props the pager is pinned by.
      horizontal?: boolean;
      keyboardShouldPersistTaps?: string;
      keyboardDismissMode?: string;
    },
    _ref: React.ForwardedRef<unknown>
  ) {
    return React.createElement(
      'flat-list',
      props,
      data.map((page, index) => React.createElement(React.Fragment, { key: keyExtractor(page) }, renderItem({ item: page, index })))
    );
  });
  // The pager's scroll drives the back arrow's slide (`backShift`); here it only has to exist.
  class AnimatedValue {
    interpolate() { return this; }
  }
  return {
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  AppState: mocks.appState,
  Animated: {
    Value: AnimatedValue,
    event: () => () => undefined,
    FlatList,
    View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  },
  FlatList,
  Keyboard: { dismiss: mocks.dismissKeyboard },
  Platform: mocks.platform,
  Pressable: ({ children, style: _style, ...props }: MockProps) => React.createElement('pressable', props, children),
  Share: { share: vi.fn(), sharedAction: 'sharedAction' },
  StatusBar: { currentHeight: 0 },
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => ({ width: 400, height: 800 }),
  };
});

vi.mock('lucide-react-native', () => {
  const icon = (name: string) => (props: MockProps) => React.createElement(`${name}-icon`, props);
  return {
    ArrowLeft: icon('arrow-left'),
    ChevronLeft: icon('chevron-left'),
    Eye: icon('eye'),
    FileText: icon('file'),
    Heart: icon('heart'),
    MessageCircle: icon('message'),
    MoreVertical: icon('more'),
    Repeat2: icon('repeat'),
    Share: icon('share'),
    Share2: icon('share'),
    X: icon('x'),
  };
});

vi.mock('expo-router', () => ({
  Redirect: (props: MockProps) => React.createElement('redirect', props),
  router: mocks.router,
  Stack: { Screen: () => null },
  useLocalSearchParams: () => mocks.params,
}));

vi.mock('@/lib/navigation-hooks', () => ({ useIsFocused: () => true }));
vi.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

vi.mock('@tanstack/react-query', () => ({
  useQuery: (options: { queryKey: readonly unknown[]; enabled?: boolean; queryFn?: () => unknown }): QueryResult => {
    mocks.queryOptions.push(options);
    return options.queryKey[0] === 'showcase-post'
      ? mocks.showcasePost
      : options.queryKey[0] === 'showcase-post-resolve'
        ? mocks.resolvedPost
        : options.queryKey[0] === 'owner-text-post'
          ? mocks.ownerPost
          : { data: undefined, isError: false, error: null, refetch: vi.fn() };
  },
  useQueryClient: () => mocks.queryClient,
}));

vi.mock('@/lib/auth', () => ({ useAuth: () => mocks.auth }));
vi.mock('@/lib/env', () => ({ env: { siteUrl: 'https://magicbooklet.test' } }));
vi.mock('@/lib/immersive-preview-source-data', () => ({
  readCachedImmersiveSourceData: () => undefined,
  readCachedProfile: () => undefined,
}));
vi.mock('@/lib/use-hardware-back', () => ({ useHardwareBack: () => undefined }));
vi.mock('@/lib/post-view-reporter', () => ({ reportPostView: mocks.reportPostView }));
// The hook reads the session and SecureStore; its own rules are tested in
// use-invite-share-capture.test.ts. Here: what the post page asks of it.
vi.mock('@/lib/use-invite-share-capture', () => ({ useInviteShareCapture: mocks.inviteShareCapture }));
vi.mock('@/lib/use-showcase-save-mutation', () => ({
  useShowcaseSaveMutation: (options: { sourceSurface?: string; authReturnTo?: string }) => {
    mocks.saveOptions.current = options;
    return { toggleSave: vi.fn(), isSaving: false };
  },
}));

vi.mock('@/components/comments-sheet', () => ({
  PostComments: React.forwardRef(function PostComments(
    { contentHeader, ...props }: MockProps & { contentHeader?: React.ReactNode },
    _ref: React.ForwardedRef<unknown>
  ) {
    return React.createElement('post-comments', props, contentHeader);
  }),
}));
vi.mock('@/components/ui', async (importOriginal) => {
  // The real controls (`SegmentedControl` and the buttons): what the screen draws is what is pressed.
  const actual = await importOriginal<typeof import('@/components/ui')>();
  return {
    ...actual,
    CreatorAvatar: (props: MockProps) => React.createElement('avatar', props),
  };
});
vi.mock('@/components/feed-card-shell', () => ({
  FeedCardAction: ({ label, onPress }: { label: string; onPress: () => void }) =>
    React.createElement('feed-card-action', { label, onPress }),
}));
vi.mock('@/components/nsfw-post-notice', () => ({
  NsfwPostNotice: (props: MockProps) => React.createElement('nsfw-post-notice', props),
}));
vi.mock('@/components/post-details-page', () => ({
  PostDetailsPage: (props: MockProps) => React.createElement('post-details-page', props),
}));
vi.mock('@/components/viewer-action-sheet', () => ({
  ViewerActionSheet: (props: MockProps) => React.createElement('viewer-action-sheet', props),
}));
vi.mock('@/components/viewer-actions-menu', () => ({
  ViewerActionsMenuProvider: ({ callbacksFor, children }: {
    callbacksFor: (item: ImmersivePreviewItem) => ViewerActionCallbacks;
    children: React.ReactNode;
  }) => {
    mocks.callbacksFor.current = callbacksFor;
    return children;
  },
  ViewerActionsMenu: ({ item, excludeActions, onFallbackPress, renderButton }: {
    item: ImmersivePreviewItem;
    excludeActions?: string[];
    onFallbackPress: () => void;
    renderButton: (onPress: () => void) => React.ReactNode;
  }) => React.createElement('viewer-actions-menu', { item, excludeActions }, renderButton(onFallbackPress)),
}));

import PostScreen from '../app/post/[id]';
import ShowcaseDetailScreen from '../app/showcase/[id]';

const NSFW_DESCRIPTION = 'This post is marked NSFW. Reveal it only if you are 18 or older and comfortable viewing mature content.';

/** A written post as the by-id read sends it. */
function textPost(overrides: Record<string, unknown> = {}) {
  return {
    id: 'post-1',
    title: 'Three hooks that keep working',
    prompt: '',
    body: 'Open with tension.',
    category: 'text',
    postFormat: 'text',
    mediaKind: null,
    mediaUrl: null,
    mediaItems: [],
    generationId: null,
    asset: null,
    canRemix: false,
    creator: { id: 'creator-1', username: 'maya', name: 'Maya', avatar: null },
    createdAt: '2026-10-12T09:00:00.000Z',
    saveCount: 2,
    remixCount: 0,
    commentCount: 3,
    isSaved: false,
    visibility: 'public',
    sourceTool: 'Magicbooklet',
    ...overrides,
  };
}

/** The same post as the server covers it for a viewer who has not revealed it. */
function coveredPost() {
  return textPost({
    title: 'Mature content',
    body: NSFW_DESCRIPTION,
    isNsfw: true,
    nsfwRevealed: false,
    remixCapability: 'none',
    remixTarget: null,
  });
}

function showPost(post: Record<string, unknown>) {
  mocks.showcasePost = { data: { success: true, item: post }, isError: false, error: null, refetch: vi.fn() };
}

function failPost(error: unknown) {
  mocks.showcasePost = { data: undefined, isError: true, error, refetch: vi.fn() };
}

function renderScreen() {
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => {
    tree = renderer.create(React.createElement(PostScreen));
  });
  return tree;
}

/** What the resolver answers: the post an id names, or nothing (its 404). */
function resolveTo(postId: string | null) {
  mocks.resolvedPost = postId
    ? { data: { success: true, postId }, isError: false, error: null, refetch: vi.fn() }
    : { data: undefined, isError: true, error: new ApiError('Post not found.', 404), refetch: vi.fn() };
}

/** The options of the latest render's resolver read. */
function resolverQuery() {
  return mocks.queryOptions.filter((options) => options.queryKey[0] === 'showcase-post-resolve').at(-1);
}

function byType(tree: renderer.ReactTestRenderer, type: string) {
  return tree.root.findAll((node) => String(node.type) === type);
}

function pressable(tree: renderer.ReactTestRenderer, label: string) {
  return byType(tree, 'pressable').find((node) => node.props.accessibilityLabel === label);
}

function textValues(tree: renderer.ReactTestRenderer) {
  return byType(tree, 'text').flatMap((node) => (typeof node.props.children === 'string' ? [node.props.children] : []));
}

/** What the page hands the notice: the original it holds, and the way to it and back. */
const notice = (tree: renderer.ReactTestRenderer) => byType(tree, 'nsfw-post-notice')[0]!.props.reveal as NsfwReveal;

async function reveal(tree: renderer.ReactTestRenderer, item: unknown) {
  mocks.auth.api.revealNsfwPost.mockResolvedValue({ success: true, item });
  await renderer.act(() => notice(tree).show());
}

function actionLabels(tree: renderer.ReactTestRenderer) {
  return byType(tree, 'feed-card-action').map((node) => node.props.label as string);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.platform.OS = 'ios';
  mocks.params = { id: 'post-1' };
  mocks.auth.user = { id: 'viewer-1' };
  mocks.auth.identityUserId = 'viewer-1';
  mocks.auth.isLoading = false;
  mocks.appState.currentState = 'active';
  mocks.auth.api.recordShareVisit.mockResolvedValue({ success: true });
  mocks.saveOptions.current = null;
  mocks.callbacksFor.current = null;
  mocks.queryOptions = [];
  mocks.ownerPost = { data: undefined, isError: false, error: null, refetch: vi.fn() };
  showPost(textPost());
  // The resolver finds nothing unless a test says otherwise.
  resolveTo(null);
});

describe('a covered NSFW post', () => {
  it('keeps the byline and the actions menu, with the notice where the post would be', () => {
    showPost(coveredPost());
    const tree = renderScreen();

    expect(pressable(tree, 'Open @maya')).toBeDefined();
    expect(pressable(tree, 'More options for Mature content')).toBeDefined();
    expect(byType(tree, 'viewer-actions-menu')).toHaveLength(1);

    const notice = byType(tree, 'nsfw-post-notice');
    expect(notice).toHaveLength(1);
    expect(notice[0]!.props.postId).toBe('post-1');
    expect(notice[0]!.props.width).toBe(360);
    // The notice says what the post is; the page does not print the cover too.
    expect(textValues(tree)).not.toContain(NSFW_DESCRIPTION);
    expect(textValues(tree)).not.toContain('Mature content');
  });

  it('keeps save and share, and holds the thread back until the post is revealed', async () => {
    showPost(coveredPost());
    const tree = renderScreen();

    const comments = () => byType(tree, 'post-comments')[0]!;
    expect(comments().props.enabled).toBe(false);
    expect(comments().props.unavailableMessage).toBe('Comments appear once you reveal this post.');
    // Save and Share; no Comment for a thread it cannot open, no Details.
    expect(actionLabels(tree)).toEqual(['2', 'Share']);
    expect(byType(tree, 'viewer-actions-menu')[0]!.props.excludeActions).toEqual(['view-details', 'view-shots', 'comment']);
    expect(byType(tree, 'post-details-page')).toHaveLength(0);

    await reveal(tree, textPost({ isNsfw: true, nsfwRevealed: true }));

    expect(comments().props.enabled).toBe(true);
    expect(comments().props.unavailableMessage).toBeNull();
    expect(actionLabels(tree)).toEqual(['2', '3', 'Share', 'Details']);
    expect(byType(tree, 'viewer-actions-menu')[0]!.props.excludeActions).toEqual([]);

    // Hidden again (Hide, the ten-minute expiry, the app leaving the
    // foreground): the thread goes with the post.
    renderer.act(() => notice(tree).hide());
    expect(comments().props.enabled).toBe(false);
  });

  it('says the thread stays covered where the app cannot reveal the post', () => {
    mocks.platform.OS = 'android';
    showPost(coveredPost());
    const tree = renderScreen();

    expect(byType(tree, 'post-comments')[0]!.props.enabled).toBe(false);
    expect(byType(tree, 'post-comments')[0]!.props.unavailableMessage).toBe('Comments stay hidden on mature posts in this app.');
  });

  it('builds its menu from the cover, so Report and Block are on it', () => {
    showPost(coveredPost());
    const tree = renderScreen();

    const item = byType(tree, 'viewer-actions-menu')[0]!.props.item as ImmersivePreviewItem;
    expect(item.isNsfw).toBe(true);
    // The rows the menu adds for this item (`useViewerActionHandlers`).
    expect(getViewerSafetyActions(item, 'viewer-1')).toEqual(['report-content', 'report-user', 'block-user']);
    expect(item.availableActions).toEqual(expect.arrayContaining(['save', 'share']));
  });
});

describe('a written post', () => {
  it('prints the post itself and offers its details page', () => {
    const tree = renderScreen();

    expect(byType(tree, 'nsfw-post-notice')).toHaveLength(0);
    expect(textValues(tree)).toContain('Three hooks that keep working');
    expect(byType(tree, 'post-comments')[0]!.props.enabled).toBe(true);
    expect(byType(tree, 'post-details-page')).toHaveLength(1);
    expect(byType(tree, 'viewer-actions-menu')[0]!.props.excludeActions).toEqual([]);
  });

  // Review of #679: never read for a scroll of the post that starts on the byline.
  it("reads the creator's page once the finger has rested on the byline, and opens it on the press", () => {
    const prepared: string[] = [];
    const removePreparer = setCreatorProfilePreparer((username) => prepared.push(username));
    mocks.router.push.mockClear();
    const tree = renderScreen();
    const byline = pressable(tree, 'Open @maya')!;

    expect(byline.props.unstable_pressDelay).toBe(CREATOR_PROFILE_PRESS_DELAY_MS);
    renderer.act(() => byline.props.onPressIn());
    expect(prepared).toEqual(['maya']);
    expect(mocks.router.push).not.toHaveBeenCalled();
    renderer.act(() => byline.props.onPress());
    expect(mocks.router.push).toHaveBeenCalledWith('/creators/maya');

    removePreparer();
  });

  it('answers a tap on the comment composer with its keyboard up, and puts the keyboard away as a swipe begins', () => {
    // At the default the pager spent Cancel reply's first tap on the keyboard (Pixel_9a, 2026-10-22).
    const pager = byType(renderScreen(), 'flat-list')[0]!;

    expect(pager.props.horizontal).toBe(true);
    expect(pager.props.keyboardShouldPersistTaps).toBe('handled');
    expect(pager.props.keyboardDismissMode).toBe('on-drag');
  });

  it('puts the keyboard away when it turns to the details page without a drag', () => {
    // Details, the ••• menu's View details and TalkBack's double tap move the pager with no drag.
    const tree = renderScreen();
    const details = byType(tree, 'feed-card-action').find((node) => node.props.label === 'Details');

    renderer.act(() => (details!.props.onPress as () => void)());
    expect(mocks.dismissKeyboard).toHaveBeenCalledTimes(1);

    mocks.dismissKeyboard.mockClear();
    const item = byType(tree, 'viewer-actions-menu')[0]!.props.item as ImmersivePreviewItem;
    renderer.act(() => mocks.callbacksFor.current!(item).onDetails!());
    expect(mocks.dismissKeyboard).toHaveBeenCalledTimes(1);
  });

  it("gives the creator Edit post on their own post, wherever it was opened from", () => {
    mocks.auth.user = { id: 'creator-1' };
    const own = renderScreen();
    expect((byType(own, 'viewer-actions-menu')[0]!.props.item as ImmersivePreviewItem).availableActions).toContain('edit-post');

    mocks.auth.user = { id: 'viewer-1' };
    const someoneElses = renderScreen();
    expect((byType(someoneElses, 'viewer-actions-menu')[0]!.props.item as ImmersivePreviewItem).availableActions)
      .not.toContain('edit-post');
  });

  it('brings sign-in back to this post from save, the menu, the thread and Unlock', () => {
    const tree = renderScreen();
    const item = byType(tree, 'viewer-actions-menu')[0]!.props.item as ImmersivePreviewItem;

    expect(mocks.saveOptions.current).toEqual({ sourceSurface: 'mobile-post-page', authReturnTo: '/post/post-1' });
    expect(mocks.callbacksFor.current?.(item).authReturnTo).toBe('/post/post-1');
    expect(byType(tree, 'post-comments')[0]!.props.authReturnTo).toBe('/post/post-1');
    expect(byType(tree, 'post-details-page')[0]!.props.authReturnTo).toBe('/post/post-1');
  });

  it('keeps the way the post was opened in that return path', () => {
    mocks.params = { id: 'post-1', source: 'profile-saved' };
    renderScreen();

    expect(mocks.saveOptions.current?.authReturnTo).toBe('/post/post-1?source=profile-saved');
  });

  it('names this page in the link it shares, as the click it records does', async () => {
    // Opened from Saved, the link used to say my-creations while the click said detail-page.
    vi.mocked(Share.share).mockResolvedValue({ action: Share.sharedAction });
    mocks.auth.api.shareShowcasePost.mockResolvedValue({ success: true });
    mocks.params = { id: 'post-1', source: 'profile-saved' };
    const tree = renderScreen();

    const share = byType(tree, 'feed-card-action').find((node) => node.props.label === 'Share')!;
    await renderer.act(async () => { (share.props.onPress as () => void)(); });

    await vi.waitFor(() => expect(mocks.auth.api.shareShowcasePost).toHaveBeenCalledWith('post-1', { sourceSurface: 'detail-page' }));
    expect(Share.share).toHaveBeenCalledWith(expect.objectContaining({
      url: 'https://magicbooklet.test/showcase/post-1?s=detail-page',
    }));
  });
});

describe('a post that does not load', () => {
  it('says a missing post is gone, with nothing to retry', () => {
    failPost(new ApiError('Post not found.', 404));
    const tree = renderScreen();

    expect(textValues(tree)).toContain("This post isn't available");
    expect(textValues(tree)).toContain('It may have been deleted or made private.');
    expect(pressable(tree, 'Try again')).toBeUndefined();
    expect(pressable(tree, 'Go back')).toBeDefined();
  });

  it('offers a retry for every other failure', () => {
    failPost(new ApiError('Could not reach Magicbooklet.', 0));
    const tree = renderScreen();

    expect(textValues(tree)).toContain("Couldn't load this post");
    expect(textValues(tree)).not.toContain("This post isn't available");
    renderer.act(() => { pressable(tree, 'Try again')!.props.onPress(); });
    expect(mocks.showcasePost.refetch).toHaveBeenCalledTimes(1);
  });

  it('treats a rate limit as a failure to retry, not a missing post', () => {
    failPost(new ApiError('Too many requests.', 429));
    const tree = renderScreen();

    expect(textValues(tree)).toContain("Couldn't load this post");
    expect(pressable(tree, 'Try again')).toBeDefined();
  });
});

describe('a shared link', () => {
  // A shared URL carries `?s=<surface>`; in-app links never do, so its
  // presence is what makes an open a share visit, as on the web post page.
  it('records one share visit for the post it opened, with the surface the link carried', () => {
    mocks.params = { id: 'post-1', s: 'feed' };
    const tree = renderScreen();
    renderer.act(() => { tree.update(React.createElement(PostScreen)); });

    expect(mocks.auth.api.recordShareVisit).toHaveBeenCalledTimes(1);
    expect(mocks.auth.api.recordShareVisit).toHaveBeenCalledWith('post-1', 'feed');
  });

  it('sends a surface it does not know as the link carried it', () => {
    mocks.params = { id: 'post-1', s: 'a-surface-from-a-newer-app' };
    renderScreen();

    expect(mocks.auth.api.recordShareVisit).toHaveBeenCalledWith('post-1', 'a-surface-from-a-newer-app');
  });

  it('records the visit for a media post too, before handing it to the reel', () => {
    mocks.params = { id: 'post-2', s: 'showcase-reel' };
    showPost(textPost({
      id: 'post-2',
      postFormat: 'media',
      category: 'image',
      mediaKind: 'image',
      mediaUrl: 'https://cdn.example.test/post-2.webp',
    }));
    const tree = renderScreen();

    expect(byType(tree, 'redirect')).toHaveLength(1);
    expect(mocks.auth.api.recordShareVisit).toHaveBeenCalledWith('post-2', 'showcase-reel');
  });

  it('keeps the page as it is when the visit is refused', async () => {
    mocks.auth.api.recordShareVisit.mockRejectedValue(new ApiError('Only public creations can be shared', 404));
    mocks.params = { id: 'post-1', s: 'feed' };
    const tree = renderScreen();
    await renderer.act(async () => { await Promise.resolve(); });

    expect(textValues(tree)).toContain('Three hooks that keep working');
  });

  it('records nothing for an in-app open, a post that is not public, or the owner list', () => {
    renderScreen();
    expect(mocks.auth.api.recordShareVisit).not.toHaveBeenCalled();

    mocks.params = { id: 'post-1', s: 'feed' };
    showPost(textPost({ visibility: 'unlisted' }));
    renderScreen();
    expect(mocks.auth.api.recordShareVisit).not.toHaveBeenCalled();

    mocks.params = { id: 'post-1', s: 'feed', source: 'profile-posts' };
    showPost(textPost());
    renderScreen();
    expect(mocks.auth.api.recordShareVisit).not.toHaveBeenCalled();
  });

  it('is passed on by the showcase link the app opens', () => {
    mocks.params = { id: 'post-1', s: 'feed' };
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => { tree = renderer.create(React.createElement(ShowcaseDetailScreen)); });
    expect(byType(tree, 'redirect')[0]!.props.href).toBe('/post/post-1?s=feed');

    mocks.params = { id: 'post-1' };
    renderer.act(() => { tree = renderer.create(React.createElement(ShowcaseDetailScreen)); });
    expect(byType(tree, 'redirect')[0]!.props.href).toBe('/post/post-1');

    // A "Recipe unlocked" alert links the post's Details page at its recipe
    // (contracts/mobile-api-v1.json showcasePostRecipe); the post page reads both.
    mocks.params = { id: 'post-1', page: 'details', section: 'resources' };
    renderer.act(() => { tree = renderer.create(React.createElement(ShowcaseDetailScreen)); });
    expect(byType(tree, 'redirect')[0]!.props.href).toBe('/post/post-1?page=details&section=resources');

    // Any other page request is not a Details request and is dropped.
    mocks.params = { id: 'post-1', s: 'feed', page: 'other', section: 'resources' };
    renderer.act(() => { tree = renderer.create(React.createElement(ShowcaseDetailScreen)); });
    expect(byType(tree, 'redirect')[0]!.props.href).toBe('/post/post-1?s=feed');
  });

  it('keeps the sharer\'s invite on the way to the post page, and drops one that is not a code', () => {
    mocks.params = { id: 'post-1', s: 'feed', r: '30b5f916c7aa' };
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => { tree = renderer.create(React.createElement(ShowcaseDetailScreen)); });
    expect(byType(tree, 'redirect')[0]!.props.href).toBe('/post/post-1?s=feed&r=30b5f916c7aa');

    // A link written by hand in capitals is the same invite.
    mocks.params = { id: 'post-1', r: '30B5F916C7AA' };
    renderer.act(() => { tree = renderer.create(React.createElement(ShowcaseDetailScreen)); });
    expect(byType(tree, 'redirect')[0]!.props.href).toBe('/post/post-1?r=30b5f916c7aa');

    // With a Details request it stays ahead of the page and section.
    mocks.params = { id: 'post-1', s: 'feed', r: '30b5f916c7aa', page: 'details', section: 'resources' };
    renderer.act(() => { tree = renderer.create(React.createElement(ShowcaseDetailScreen)); });
    expect(byType(tree, 'redirect')[0]!.props.href)
      .toBe('/post/post-1?s=feed&r=30b5f916c7aa&page=details&section=resources');

    // Anything that could not be an invite code never reaches the post page.
    for (const r of ['short', '../admin', 'a b c d e f g h', '30b5f916c7aa&next=x']) {
      mocks.params = { id: 'post-1', s: 'feed', r };
      renderer.act(() => { tree = renderer.create(React.createElement(ShowcaseDetailScreen)); });
      expect(byType(tree, 'redirect')[0]!.props.href).toBe('/post/post-1?s=feed');
    }
  });

  it('hands the link\'s invite to the capture with the post\'s own web path', () => {
    mocks.params = { id: 'post-1', s: 'feed', r: '30b5f916c7aa' };
    renderScreen();
    expect(mocks.inviteShareCapture).toHaveBeenLastCalledWith('30b5f916c7aa', '/showcase/post-1');

    // An in-app open carries no invite; the hook is told so, not skipped.
    mocks.inviteShareCapture.mockClear();
    mocks.params = { id: 'post-1' };
    renderScreen();
    expect(mocks.inviteShareCapture).toHaveBeenLastCalledWith(undefined, '/showcase/post-1');
  });
});

// Owner, 2026-12-23: a project's shots have addresses of their own (`?shot=3`), as on the website.
describe('a link to a shot of a project', () => {
  const project = (over: Record<string, unknown> = {}) => textPost({
    category: 'video',
    postFormat: 'media',
    mediaKind: 'video',
    mediaUrl: 'https://cdn.example.test/cut.mp4',
    mediaItems: [{ id: 'cut', url: 'https://cdn.example.test/cut.mp4', mediaKind: 'video', project: { shotCount: 24, hasFinalCut: true } }],
    ...over,
  });
  const landing = () => {
    let tree!: renderer.ReactTestRenderer;
    renderer.act(() => { tree = renderer.create(React.createElement(ShowcaseDetailScreen)); });
    return byType(tree, 'redirect')[0]!.props.href;
  };

  it('keeps the shot, and what the link was shared with, on the way to the post page', () => {
    mocks.params = { id: 'post-1', shot: '3', s: 'showcase-reel', r: '30b5f916c7aa' };
    expect(landing()).toBe('/post/post-1?s=showcase-reel&r=30b5f916c7aa&shot=3');
    // The website's own link to all of them.
    mocks.params = { id: 'post-1', '#': 'shots' };
    expect(landing()).toBe('/post/post-1?page=details');
  });

  it('opens on that shot, and counts as a visit to the post', () => {
    mocks.params = { id: 'post-1', shot: '3', s: 'showcase-reel' };
    showPost(project());
    expect(byType(renderScreen(), 'redirect')[0]!.props.href).toBe('/post/shots/post-1?shot=3');
    expect(mocks.auth.api.recordShareVisit).toHaveBeenCalledWith('post-1', 'showcase-reel');
  });

  // Review of #1169, finding 18: the shot read it all again, behind a second spinner.
  it('hands that shot the project it has just read', () => {
    mocks.params = { id: 'post-1', shot: '1' };
    showPost(project({ projectShots: [{ id: 'shot-1', url: 'https://cdn.example.test/1.mp4', mediaKind: 'video' }] }));
    renderScreen();
    expect(mocks.queryClient.setQueryData).toHaveBeenCalledWith(
      projectQueryKey('post-1', 'viewer-1', false),
      expect.objectContaining({ showcasePostId: 'post-1', projectShots: [expect.objectContaining({ id: 'shot-1' })] }),
    );
  });

  it('opens the project itself for a shot it has not got, and a post that is no project', () => {
    for (const [shot, post] of [['25', project()], ['0', project()], ['x', project()], ['1', project({ mediaItems: [] })]] as const) {
      mocks.params = { id: 'post-1', shot };
      showPost(post);
      expect(byType(renderScreen(), 'redirect')[0]!.props.href).toMatchObject({ pathname: '/viewer' });
    }
  });
});

describe('an old link', () => {
  // Old links name a generation; the web's post page has always followed one
  // to its post (src/lib/public-posts.ts), and the app asks the same resolver.
  it('follows a generation id to its post, keeping the link\'s params', () => {
    mocks.params = { id: 'generation-1', s: 'feed' };
    failPost(new ApiError('Post not found.', 404));
    resolveTo('post-9');
    const tree = renderScreen();

    expect(mocks.router.replace).toHaveBeenCalledTimes(1);
    expect(mocks.router.replace).toHaveBeenCalledWith({ pathname: '/post/[id]', params: { id: 'post-9', s: 'feed' } });
    expect(textValues(tree)).not.toContain("This post isn't available");
    expect(byType(tree, 'activity-indicator')).toHaveLength(1);
  });

  it('asks the resolver only once the by-id read has said 404', async () => {
    mocks.params = { id: 'generation-1' };
    renderScreen();
    expect(resolverQuery()?.enabled).toBe(false);

    failPost(new ApiError('Could not reach Magicbooklet.', 0));
    renderScreen();
    expect(resolverQuery()?.enabled).toBe(false);

    failPost(new ApiError('Post not found.', 404));
    mocks.resolvedPost = { data: undefined, isError: false, error: null, refetch: vi.fn() };
    const tree = renderScreen();
    expect(resolverQuery()?.enabled).toBe(true);
    // Not answered yet: the page waits rather than saying the post is gone.
    expect(textValues(tree)).not.toContain("This post isn't available");
    expect(byType(tree, 'activity-indicator')).toHaveLength(1);

    mocks.auth.api.resolveShowcasePost.mockResolvedValue({ success: true, postId: 'post-9' });
    await expect(resolverQuery()?.queryFn?.()).resolves.toEqual({ success: true, postId: 'post-9' });
    expect(mocks.auth.api.resolveShowcasePost).toHaveBeenCalledWith('generation-1');
  });

  it('says the post is gone when the resolver finds nothing, or names the same post', () => {
    mocks.params = { id: 'generation-1' };
    failPost(new ApiError('Post not found.', 404));
    const gone = renderScreen();
    expect(textValues(gone)).toContain("This post isn't available");

    // A post id answers with itself: the by-id read hid it (a block), so the
    // page is not opened again.
    mocks.params = { id: 'post-1' };
    resolveTo('post-1');
    const same = renderScreen();
    expect(textValues(same)).toContain("This post isn't available");
    expect(mocks.router.replace).not.toHaveBeenCalled();
  });

  it("never asks about a post opened from the owner's own list", () => {
    mocks.params = { id: 'post-1', source: 'profile-posts' };
    renderScreen();

    expect(resolverQuery()?.enabled).toBe(false);
  });
});

/** Runs a frame's work at once, as the screen schedules its first turn to Details. */
function runFramesNow() {
  vi.stubGlobal('requestAnimationFrame', (frame: (time: number) => void) => {
    frame(0);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
}

function detailsPage(tree: renderer.ReactTestRenderer) {
  return byType(tree, 'post-details-page')[0];
}

// Audit B-F6: a text card's recipe chip opened the note, where the recipe was
// one more tap away behind Details.
describe('a link to the recipe', () => {
  beforeEach(() => {
    runFramesNow();
  });

  it('opens the Details page leading with the recipe', () => {
    mocks.params = { id: 'post-1', page: 'details', section: 'resources' };
    const tree = renderScreen();

    expect(detailsPage(tree)?.props).toMatchObject({ active: true, initialSection: 'resources' });
    // The page draws its own way back, so the post's arrow steps aside: it is
    // off the screen with the post page, out of a finger's and VoiceOver's reach.
    let arrowHolder = pressable(tree, 'Go back')?.parent ?? null;
    while (arrowHolder && arrowHolder.props.accessibilityElementsHidden === undefined) arrowHolder = arrowHolder.parent;
    expect(arrowHolder?.props).toMatchObject({
      pointerEvents: 'none',
      accessibilityElementsHidden: true,
      importantForAccessibility: 'no-hide-descendants',
    });
  });

  it('opens on the post as before without it', () => {
    const tree = renderScreen();

    expect(detailsPage(tree)?.props.active).toBe(false);
    expect(detailsPage(tree)?.props.initialSection).toBeUndefined();
    expect(pressable(tree, 'Go back')).toBeDefined();
  });

  it('hands a media post to the reel with the same request', () => {
    mocks.params = { id: 'post-1', page: 'details', section: 'resources' };
    showPost(textPost({ category: 'image', postFormat: 'media', mediaKind: 'image', mediaUrl: 'https://cdn.test/a.jpg' }));
    const tree = renderScreen();

    const redirect = byType(tree, 'redirect')[0];
    expect(redirect?.props.href).toMatchObject({
      pathname: '/viewer',
      params: expect.objectContaining({ initialId: 'post-1', initialPage: 'details', initialSection: 'resources' }),
    });
  });
});

// D4 (owner, 2026-10-27, "show after reveal") / audit B-F11: a covered post
// has no Details page, and the reveal drew title, body and media only, so a
// recipe on a mature post could not be reached at all.
describe('a revealed NSFW post with a recipe', () => {
  /** What the reveal answers with: the post itself, its recipe included. */
  function revealedPost() {
    return textPost({
      title: 'The original',
      body: 'What the creator wrote.',
      isNsfw: true,
      nsfwRevealed: true,
      asset: {
        id: 'asset-7',
        postId: 'post-1',
        title: 'Mature kit',
        accessMode: 'paid',
        priceUsdCents: 900,
        previewText: 'The prompt behind it.',
        allowRemix: false,
        resourceKinds: ['prompt'],
      },
    });
  }

  beforeEach(() => {
    runFramesNow();
    showPost(coveredPost());
  });

  it('offers Details once revealed, drawn from the revealed post and its recipe', async () => {
    const tree = renderScreen();
    expect(detailsPage(tree)).toBeUndefined();

    await reveal(tree, revealedPost());

    expect(actionLabels(tree)).toContain('Details');
    expect(byType(tree, 'viewer-actions-menu')[0]!.props.excludeActions).toEqual([]);
    const item = detailsPage(tree)!.props.item as ImmersivePreviewItem;
    expect(item.details?.unlock).toMatchObject({ resourceId: 'asset-7', accessMode: 'paid', priceLabel: '900 credits' });
  });

  it("opens Details at the recipe from the notice's own button", async () => {
    const tree = renderScreen();
    await reveal(tree, revealedPost());

    renderer.act(() => { (byType(tree, 'nsfw-post-notice')[0]!.props.onOpenRecipe as () => void)(); });
    expect(detailsPage(tree)?.props).toMatchObject({ active: true, initialSection: 'resources' });
  });

  // Review of #1209: the row was there and did nothing.
  it('leads from the Remix link row to the link on Details', async () => {
    const link = { id: 'l', type: 'remix_link', title: 'Remix link', scope: { kind: 'all' } };
    const post = revealedPost();
    const tree = renderScreen();
    await reveal(tree, {
      ...post,
      remixCapability: 'unsupported',
      asset: { ...(post.asset as unknown as object), resourceKinds: ['link'], itemCounts: { remix_link: 1 }, lockedPreview: { itemPreviews: [link], itemCounts: { remix_link: 1 } } },
    } as unknown as typeof post);
    const item = detailsPage(tree)!.props.item as ImmersivePreviewItem;
    expect(item.platformRemix).toMatchObject({ remixLinkCount: 1 });

    renderer.act(() => { mocks.callbacksFor.current!(item).onRecreate(); });
    expect(detailsPage(tree)?.props).toMatchObject({ active: true });
    let asked = 0;
    function Probe() {
      const at = useRemixLinkLead('post-1');
      React.useEffect(() => { asked = Math.max(asked, at); }, [at]);
      return null;
    }
    renderer.act(() => { renderer.create(<Probe />); });
    expect(asked).toBeGreaterThan(0);
    renderer.act(() => { answerRemixLinkLead(asked); });
  });

  it('takes Details away with the post when it is covered again', async () => {
    const tree = renderScreen();
    await reveal(tree, revealedPost());
    renderer.act(() => { (byType(tree, 'nsfw-post-notice')[0]!.props.onOpenRecipe as () => void)(); });

    renderer.act(() => notice(tree).hide());
    expect(detailsPage(tree)).toBeUndefined();
    expect(actionLabels(tree)).not.toContain('Details');
    expect(pressable(tree, 'Go back')).toBeDefined();
  });
});


// Post view counts (step 3): the page draws the post's views at the end of its
// row of actions, and reports its view once half the post has been on screen
// for a second while the app is in front.
describe("a written post's views", () => {
  /** Where the post is laid out at the head of the thread, and how far the thread is scrolled. */
  function lay(tree: renderer.ReactTestRenderer, { height, offset = 0 }: { height: number; offset?: number }) {
    const post = byType(tree, 'view').find((node) => typeof node.props.onLayout === 'function');
    const thread = byType(tree, 'post-comments')[0];
    renderer.act(() => {
      post?.props.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 400, height } } });
      thread.props.onListScroll({ offset, viewportHeight: 800 });
    });
  }

  function rowOrder(tree: renderer.ReactTestRenderer) {
    return tree.root
      .findAll((node) => String(node.type) === 'feed-card-action' || (String(node.type) === 'view' && node.props.testID === 'post-view-count'))
      .map((node) => (String(node.type) === 'view' ? 'views' : node.props.label as string));
  }

  it('ends the row with the views, right-aligned, as no button, with the whole number spoken', () => {
    showPost(textPost({ viewCount: 1234 }));
    const tree = renderScreen();
    // After every action: placed after Comment, it pushed Details alone onto a
    // second line on a 360pt phone; at the end, a full line puts it under the
    // actions on the right.
    expect(rowOrder(tree)).toEqual(['2', '3', 'Share', 'Details', 'views']);
    const count = byType(tree, 'view').find((node) => node.props.testID === 'post-view-count');
    expect(count?.props).toMatchObject({ accessible: true, accessibilityRole: 'text', accessibilityLabel: '1,234 views' });
    expect([count?.props.style].flat(2)).toContainEqual({ marginLeft: 'auto' });
    expect(count?.props.onPress).toBeUndefined();
    expect(textValues(tree)).toContain('1.2K');
  });

  it('draws none at 0, and none for a post that is not public', () => {
    showPost(textPost({ viewCount: 0 }));
    expect(rowOrder(renderScreen())).not.toContain('views');
    showPost(textPost({ viewCount: 12, visibility: 'unlisted' }));
    expect(rowOrder(renderScreen())).not.toContain('views');
  });

  it('reports the view a second after half the post is on screen, under the reader', () => {
    vi.useFakeTimers();
    try {
      const tree = renderScreen();
      lay(tree, { height: 600 });
      renderer.act(() => { vi.advanceTimersByTime(999); });
      expect(mocks.reportPostView).not.toHaveBeenCalled();
      renderer.act(() => { vi.advanceTimersByTime(1); });
      expect(mocks.reportPostView).toHaveBeenCalledWith({ postId: 'post-1', surface: 'post-page', identity: 'viewer-1' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports nothing while the thread holds the post off the screen', () => {
    vi.useFakeTimers();
    try {
      const tree = renderScreen();
      // Opened at the comments (a reply's alert): the post scrolled past.
      lay(tree, { height: 600, offset: 700 });
      renderer.act(() => { vi.advanceTimersByTime(5_000); });
      expect(mocks.reportPostView).not.toHaveBeenCalled();
      // Scrolled back up to it: a look, and its view.
      lay(tree, { height: 600, offset: 0 });
      renderer.act(() => { vi.advanceTimersByTime(1_000); });
      expect(mocks.reportPostView).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports none for the reader's own post, or one opened from the owner list", () => {
    vi.useFakeTimers();
    try {
      mocks.auth.identityUserId = 'creator-1';
      let tree = renderScreen();
      lay(tree, { height: 600 });
      renderer.act(() => { vi.advanceTimersByTime(5_000); });
      tree.unmount();

      // The owner's own copy, from their Profile (review of #929: this half
      // read no post before, so it could not fail).
      mocks.auth.identityUserId = 'viewer-1';
      mocks.params = { id: 'post-1', source: 'profile-posts' };
      mocks.ownerPost = {
        data: {
          success: true,
          post: {
            id: 'post-1',
            title: 'Three hooks that keep working',
            createdAt: '2026-10-12T09:00:00.000Z',
            visibility: 'public',
            mediaUrl: null,
            mediaKind: null,
            mediaItems: [],
            body: 'Open with tension.',
            category: 'text',
            postFormat: 'text',
            bundle: null,
            archivedAt: null,
            commentCount: 3,
            viewCount: 42,
          },
        },
        isError: false,
        error: null,
        refetch: vi.fn(),
      };
      tree = renderScreen();
      expect(textValues(tree)).toContain('Open with tension.');
      expect(textValues(tree)).toContain('42');
      lay(tree, { height: 600 });
      renderer.act(() => { vi.advanceTimersByTime(5_000); });
      expect(mocks.reportPostView).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('draws and reports nothing for a post from Saved until its read by id says it is public (review of #929)', () => {
    vi.useFakeTimers();
    try {
      // Saved's copy says nothing of the post's visibility; Saved lists unlisted posts too.
      mocks.params = { id: 'post-1', source: 'profile-saved' };
      showPost(textPost({ viewCount: 12, visibility: undefined }));
      let tree = renderScreen();
      expect(rowOrder(tree)).not.toContain('views');
      lay(tree, { height: 600 });
      renderer.act(() => { vi.advanceTimersByTime(5_000); });
      expect(mocks.reportPostView).not.toHaveBeenCalled();
      // The page reads the post by id at once rather than keeping Saved's copy for 45 s.
      expect(mocks.queryOptions.find((options) => options.queryKey[0] === 'showcase-post'))
        .toMatchObject({ initialDataUpdatedAt: 0 });
      tree.unmount();

      // The read says it is public: its views are drawn and its view reported.
      showPost(textPost({ viewCount: 12, visibility: 'public' }));
      tree = renderScreen();
      expect(rowOrder(tree)).toContain('views');
      lay(tree, { height: 600 });
      renderer.act(() => { vi.advanceTimersByTime(1_000); });
      expect(mocks.reportPostView).toHaveBeenCalledWith({ postId: 'post-1', surface: 'post-page', identity: 'viewer-1' });
    } finally {
      vi.useRealTimers();
    }
  });
});
