(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode; ref?: React.Ref<unknown> } & Record<string, unknown>;

const state = vi.hoisted(() => ({
  window: { width: 390, height: 844, fontScale: 1, scale: 3 },
  scrollToIndex: vi.fn(),
  scrollToOffset: vi.fn(),
  share: vi.fn(async () => ({ action: 'sharedAction' })),
  api: { shareShowcasePost: vi.fn(async () => null), recordShowcaseFeedEvent: vi.fn(async () => null) },
  recipe: { bundle: null as unknown, unlock: null as unknown, query: { isError: false, isFetching: false, refetch: vi.fn() } },
  requestRecipe: vi.fn(),
  remixShot: vi.fn(),
  onRemixStarted: undefined as undefined | (() => void),
  returnTo: '',
  isReduced: false,
  os: 'ios',
  isFocused: true,
  barSurface: vi.fn(),
}));

vi.mock('expo-status-bar', () => ({ StatusBar: (props: MockProps) => React.createElement('status-bar', props) }));
vi.mock('react-native', () => ({
  // The pages a real list mounts before it is scrolled: its first set, from its first index.
  FlatList: ({ ref, data, renderItem, initialScrollIndex, initialNumToRender, ...props }: MockProps & {
    data: { id: string }[]; renderItem: (row: { item: unknown; index: number }) => React.ReactNode; initialScrollIndex: number; initialNumToRender: number;
  }) => {
    React.useImperativeHandle(ref, () => ({ scrollToIndex: state.scrollToIndex, scrollToOffset: state.scrollToOffset }), []);
    const pages = data.map((item, index) => ({ item, index })).slice(initialScrollIndex, initialScrollIndex + initialNumToRender);
    return React.createElement('pager', props, pages.map((row) => React.createElement('page', { key: row.item.id, at: row.index }, renderItem(row))));
  },
  Platform: { get OS() { return state.os; } },
  ScrollView: ({ children, ...props }: MockProps) => React.createElement('scroll', props, children),
  Share: { share: state.share, sharedAction: 'sharedAction' },
  StyleSheet: { absoluteFill: {}, create: (styles: unknown) => styles },
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => state.window,
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }) }));
vi.mock('@/lib/use-content-frame', () => ({ useScreenSideInsets: () => ({ left: 0, right: 0 }) }));
vi.mock('@/lib/motion', () => ({ useReducedMotion: () => state.isReduced }));
vi.mock('@/lib/platform-glyphs', () => ({ BackGlyph: 'back', ShareGlyph: 'share' }));
vi.mock('@/lib/navigation-hooks', () => ({ useIsFocused: () => state.isFocused }));
vi.mock('@/lib/system-bars', () => ({ useNavigationBarSurface: state.barSurface }));
vi.mock('lucide-react-native', () => ({ Lock: 'lock', Repeat2: 'repeat' }));
vi.mock('@/components/media-preview', () => ({ StableMediaImage: (props: MockProps) => React.createElement('poster', props) }));
vi.mock('@/components/recoverable-video-preview', () => ({ RecoverableVideoPreview: (props: MockProps) => React.createElement('player', props) }));
vi.mock('@/components/source-tool-logo', () => ({ SourceToolLogo: (props: MockProps) => React.createElement('tool', props) }));
vi.mock('@/components/resource-prompt', () => ({ ResourcePrompt: (props: MockProps) => React.createElement('prompt', props) }));
vi.mock('@/components/ui', () => {
  const host = (tag: string) => ({ children, ...props }: MockProps) => React.createElement(tag, props, children);
  return { AppText: host('app-text'), IconButton: host('icon-button'), PrimaryButton: host('primary-button'), SecondaryButton: host('secondary-button') };
});
vi.mock('@/lib/env', () => ({ env: { siteUrl: 'https://example.test' } }));
vi.mock('@/lib/use-post-recipe', () => ({ usePostRecipe: () => state.recipe }));
vi.mock('@/lib/use-bundle-unlock', () => ({ useBundleUnlock: () => ({ request: state.requestRecipe, isPending: false, shortfall: 0, priceLabel: null, shortfallMessage: null, error: null }) }));
vi.mock('@/lib/use-shot-remix', () => ({ useShotRemix: (returnTo: string, onStarted?: () => void) => { state.onRemixStarted = onStarted; state.returnTo = returnTo; return { remixShot: state.remixShot, startingId: null }; } }));
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ api: state.api, user: { id: 'viewer-1' } }) }));
vi.mock('@/lib/copy-to-clipboard', () => ({ copyToClipboard: vi.fn() }));

import { ShotViewer } from '@/components/shot-viewer';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import type { ShowcaseMediaItem } from '@/lib/types';

const POST = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const project = (over: Partial<ImmersivePreviewItem> = {}) => ({
  id: POST, showcasePostId: POST, source: 'showcase-feed', sourceType: 'showcase', title: 'King of Anime', remixAccess: 'open', canShare: true, sharePath: `/showcase/${POST}`, ...over,
}) as ImmersivePreviewItem;
const shots = Array.from({ length: 5 }, (_, index) => ({
  id: `shot-${index + 1}`, mediaKey: `key-${index + 1}`, url: `https://cdn.example/${index + 1}.mp4`, mediaKind: 'video', width: 1920, height: 1080, projectRole: 'shot',
  ...(index === 1 ? { shotTitle: 'The arrival' } : {}),
  ...(index === 4 ? { creationDeleted: true } : { creation: { generationId: `g${index + 1}`, model: 'kling-4.5', modelLabel: 'Kling 4.5' } }),
}) as ShowcaseMediaItem);

let tree: renderer.ReactTestRenderer;
const onClose = vi.fn();
const onIndexChange = vi.fn();
const viewer = (initialIndex: number, over: Partial<React.ComponentProps<typeof ShotViewer>> = {}) => (
  <ShotViewer project={project()} shots={shots} initialIndex={initialIndex} surface="showcase-reel" onClose={onClose} onIndexChange={onIndexChange} {...over} />
);
function open(initialIndex: number, over: Partial<ImmersivePreviewItem> = {}, props: Partial<React.ComponentProps<typeof ShotViewer>> = {}) {
  act(() => { tree = renderer.create(viewer(initialIndex, { project: project(over), ...props })); });
}
const remixes = () => all('primary-button').map((node) => node.props.label);
const offers = () => all('page').find((entry) => entry.props.at === 0)!.findAll((node) => String(node.type) === 'secondary-button');
/** The recipe as its read stands: not in yet, refused, or answered to someone with it or without. */
const recipe = (read: 'loading' | 'failed' | 'locked' | 'taken') => {
  state.recipe = {
    unlock: { postId: POST, resourceId: 'recipe-1', accessMode: 'free', priceLabel: 'Free' },
    bundle: read === 'loading' || read === 'failed' ? undefined : { viewerCanAccess: read === 'taken', resources: read === 'taken' ? { items: [] } : null },
    query: { isError: read === 'failed', isFetching: read === 'loading', refetch: vi.fn() },
  };
};
const all = (type: string) => tree.root.findAll((node) => String(node.type) === type);
const place = () => all('view').find((node) => node.props.accessibilityRole === 'adjustable')!;
const land = (index: number) => act(() => { all('pager')[0]!.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: index * 390 } } }); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  state.window = { width: 390, height: 844, fontScale: 1, scale: 3 };
  state.recipe = { bundle: null, unlock: null, query: { isError: false, isFetching: false, refetch: vi.fn() } };
  state.isReduced = false;
  state.os = 'ios';
  state.isFocused = true;
});
afterEach(() => { act(() => tree.unmount()); vi.useRealTimers(); });

describe('a shot, full screen', () => {
  // Seen on the simulator, 2026-12-23: opened at an offset the list mounted no neighbour until the
  // first swipe, whose first frames uncovered an empty page.
  it('stands between its neighbours, which are drawn once the screen has opened', () => {
    open(2);
    expect(all('page').map((page) => page.props.at)).toEqual([1, 2, 3]);
    expect(all('scroll')).toHaveLength(1);
    expect(all('pager')[0]!.props.contentOffset).toEqual({ x: 780, y: 0 });
    act(() => { vi.runAllTimers(); });
    expect(all('scroll')).toHaveLength(3);
    // One player, for the shot on screen.
    expect(all('player')).toHaveLength(1);
    act(() => tree.unmount());

    // The first shot has one after it, and the last one before it.
    open(0);
    expect(all('page').map((page) => page.props.at)).toEqual([0, 1, 2]);
    act(() => tree.unmount());
    open(9);
    expect(all('page').map((page) => page.props.at)).toEqual([3, 4]);
    expect(place().props.accessibilityLabel).toBe('Shot 5 of 5');
  });

  it('says where it is as it is swiped, and keeps the address on it', () => {
    open(1);
    act(() => { vi.runAllTimers(); });
    expect(place().props.accessibilityLabel).toBe('Shot 2 of 5');
    land(2);
    expect(place().props.accessibilityLabel).toBe('Shot 3 of 5');
    expect(onIndexChange).toHaveBeenCalledWith(2);

    act(() => { place().props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }); });
    expect(state.scrollToIndex).toHaveBeenCalledWith({ index: 3, animated: true });
    expect(place().props.accessibilityLabel).toBe('Shot 4 of 5');
    // Past the last there is nothing.
    land(4);
    act(() => { place().props.onAccessibilityAction({ nativeEvent: { actionName: 'increment' } }); });
    expect(state.scrollToIndex).toHaveBeenCalledTimes(1);
  });

  it('gives its own prompt and its own Remix, and none for a deleted creation', () => {
    state.recipe = {
      bundle: { resources: { items: [
        { type: 'prompt', textContent: 'The first words', scope: { kind: 'media', mediaKeys: ['key-1'] } },
        { type: 'prompt', textContent: 'The second words', scope: { kind: 'media', mediaKeys: ['key-2'] } },
      ] } },
      unlock: null,
      query: { isError: false, isFetching: false, refetch: vi.fn() },
    };
    open(1);
    act(() => { vi.runAllTimers(); });
    const page = all('page').find((entry) => entry.props.at === 1)!;
    expect(page.findAll((node) => String(node.type) === 'prompt').map((node) => node.props.text)).toEqual(['The second words']);
    const remix = all('primary-button');
    expect(remix.map((node) => node.props.label)).toEqual(['Remix with Kling 4.5']);
    act(() => { remix[0]!.props.onPress(); });
    expect(state.remixShot).toHaveBeenCalledWith(expect.objectContaining({ id: POST }), shots[1]);
    land(4);
    expect(all('primary-button')).toHaveLength(0);
  });

  const share = () => act(async () => { all('icon-button').find((node) => node.props.label === 'Share this shot')!.props.onPress(); });

  it('shares its own link, which a creator’s own private project has none of', async () => {
    open(1);
    const link = `https://example.test/showcase/${POST}?shot=2&s=showcase-reel`;
    await share();
    expect(state.share).toHaveBeenLastCalledWith({ url: link });
    // Android sends words, so the shot's name goes with its link.
    state.os = 'android';
    await share();
    expect(JSON.stringify(state.share.mock.lastCall)).toContain('The arrival · King of Anime');
    expect(JSON.stringify(state.share.mock.lastCall)).toContain(link);
    act(() => tree.unmount());
    open(1, { sourceType: 'owner-post', source: 'profile-posts', sharePath: null });
    expect(all('icon-button').map((node) => node.props.label)).toEqual(['Back to the project']);
    act(() => tree.unmount());
    // Their public one has a link, opened from Profile too (review of #1169, finding 16).
    open(1, { sourceType: 'owner-post', source: 'profile-posts' }, { surface: 'my-creations' });
    await share();
    expect(JSON.stringify(state.share.mock.lastCall)).toContain(`/showcase/${POST}?shot=2&s=my-creations`);
  });

  // Finding 12: a project's shares and remixes were counted nowhere, so it trended for none of them.
  it('counts a share and a started remix for the project, and for the feed that dealt it', async () => {
    open(1, {}, { deliveryId: '4711' });
    // Signing in on the way comes back to the same address, that feed with it.
    expect(state.returnTo).toBe(`/post/shots/${POST}?shot=2&delivery=4711&surface=showcase-reel`);
    await share();
    expect(state.api.shareShowcasePost.mock.calls).toEqual([[POST, { sourceSurface: 'showcase-reel' }]]);
    act(() => { state.onRemixStarted!(); });
    expect(state.api.recordShowcaseFeedEvent.mock.calls.map(([event]: unknown[]) => event)).toEqual(['share', 'remix_start'].map((eventType) => (
      expect.objectContaining({ postId: POST, deliveryId: '4711', eventType, sourceSurface: 'showcase-reel', clientEventId: expect.any(String) })
    )));
    act(() => tree.unmount());
    vi.clearAllMocks();

    // From a creator's page there was no feed, and the share is that page's, in its link too
    // (second look, finding 7). A sheet put away shared nothing, and Android cannot say.
    open(1, {}, { surface: 'creator-profile' });
    act(() => { state.onRemixStarted!(); });
    await share();
    expect(state.api.shareShowcasePost.mock.calls).toEqual([[POST, { sourceSurface: 'creator-profile' }]]);
    expect(JSON.stringify(state.share.mock.calls.at(-1))).toContain('s=creator-profile');
    expect(state.api.recordShowcaseFeedEvent).not.toHaveBeenCalled();
    expect(state.api.shareShowcasePost).toHaveBeenCalledOnce();
    state.share.mockResolvedValueOnce({ action: 'dismissedAction' });
    await share();
    state.os = 'android';
    await share();
    expect(state.api.shareShowcasePost).toHaveBeenCalledOnce();
  });

  // Finding 7: with its recipe taken, a mature project offered a Remix the server always refuses.
  it('offers Remix as the server does, whatever recipe its viewer has', () => {
    recipe('taken');
    for (const [over, offered] of [
      [{ remixAccess: 'open' }, true],
      [{ remixAccess: 'free-unlock' }, true],
      [{ remixAccess: null, isNsfw: true }, false],
      // The creator's own read says nothing of it: they make the shot again from their creation.
      [{ remixAccess: undefined, sourceType: 'owner-post' }, true],
    ] as [Partial<ImmersivePreviewItem>, boolean][]) {
      open(0, over);
      expect(remixes(), JSON.stringify(over)).toEqual(offered ? ['Remix with Kling 4.5'] : []);
      act(() => tree.unmount());
    }
    open(0);
  });

  // Finding 11: people who had the recipe, and its creator, were asked to take it while it was read.
  it('offers its exact prompt to someone known to be without the recipe', () => {
    for (const [read, expected] of [
      ['loading', []],
      ['taken', []],
      ['locked', ['See the exact prompt · Free']],
      ['failed', ['Could not read its prompt. Try again']],
    ] as const) {
      recipe(read);
      open(0);
      expect(offers().map((node) => node.props.label), read).toEqual(expected);
      act(() => { offers()[0]?.props.onPress(); });
      expect(state.requestRecipe).toHaveBeenCalledTimes(read === 'locked' || read === 'failed' ? 1 : 0);
      expect(state.recipe.query.refetch).toHaveBeenCalledTimes(read === 'failed' ? 1 : 0);
      act(() => tree.unmount());
    }
    open(0);
  });

  // Finding 6: shots taken out while the last one was watched brought down the screen.
  it('stays on its shot through a project read again, and on the last there is where that shot has gone', () => {
    open(3);
    act(() => { vi.runAllTimers(); });
    // One taken out before it: the same shot, a place earlier.
    act(() => { tree.update(viewer(3, { shots: shots.filter((shot) => shot.id !== 'shot-1') })); });
    expect(place().props.accessibilityLabel).toBe('Shot 3 of 4');
    expect(state.scrollToOffset).toHaveBeenLastCalledWith({ offset: 780, animated: false });
    expect(onIndexChange).toHaveBeenLastCalledWith(2);

    act(() => { tree.update(viewer(3, { shots: shots.slice(0, 2) })); });
    expect(place().props.accessibilityLabel).toBe('Shot 2 of 2');
    expect(state.scrollToOffset).toHaveBeenLastCalledWith({ offset: 390, animated: false });
    expect(remixes()).toEqual(['Remix with Kling 4.5']);

    // The same shots again move nothing.
    state.scrollToOffset.mockClear();
    act(() => { tree.update(viewer(3, { shots: [...shots.slice(0, 2)] })); });
    expect(state.scrollToOffset).not.toHaveBeenCalled();
  });

  // Seen on the emulator in light, 2026-12-23: a page over it had a white clock on a light ground.
  it('leaves the system bars to the page over it: Remix opens the creator there', () => {
    open(0);
    expect(all('status-bar')).toHaveLength(1);
    expect(state.barSurface).toHaveBeenLastCalledWith('dark');
    state.isFocused = false;
    act(() => { tree.update(viewer(0)); });
    expect(all('status-bar')).toHaveLength(0);
    expect(state.barSurface).toHaveBeenLastCalledWith(null);
  });

  it('stays on its shot through a change of the window’s width', () => {
    open(2);
    act(() => { vi.runAllTimers(); });
    state.window = { width: 700, height: 900, fontScale: 1, scale: 3 };
    act(() => { tree.update(viewer(2)); });
    expect(state.scrollToOffset).toHaveBeenCalledWith({ offset: 1400, animated: false });
  });
});
