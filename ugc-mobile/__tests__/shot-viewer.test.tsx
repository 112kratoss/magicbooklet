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
  recipe: { bundle: null as unknown, unlock: null as unknown },
  remixShot: vi.fn(),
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
vi.mock('@/lib/use-bundle-unlock', () => ({ useBundleUnlock: () => ({ request: vi.fn(), isPending: false, shortfall: 0, priceLabel: null, shortfallMessage: null, error: null }) }));
vi.mock('@/lib/use-shot-remix', () => ({ useShotRemix: () => ({ remixShot: state.remixShot, startingId: null }) }));
vi.mock('@/lib/copy-to-clipboard', () => ({ copyToClipboard: vi.fn() }));

import { ShotViewer } from '@/components/shot-viewer';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import type { ShowcaseMediaItem } from '@/lib/types';

const POST = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const project = (over: Partial<ImmersivePreviewItem> = {}) => ({
  id: POST, showcasePostId: POST, source: 'showcase-feed', sourceType: 'showcase', title: 'King of Anime', remixAccess: 'open', ...over,
}) as ImmersivePreviewItem;
const shots = Array.from({ length: 5 }, (_, index) => ({
  id: `shot-${index + 1}`, mediaKey: `key-${index + 1}`, url: `https://cdn.example/${index + 1}.mp4`, mediaKind: 'video', width: 1920, height: 1080, projectRole: 'shot',
  ...(index === 1 ? { shotTitle: 'The arrival' } : {}),
  ...(index === 4 ? { creationDeleted: true } : { creation: { generationId: `g${index + 1}`, model: 'kling-4.5', modelLabel: 'Kling 4.5' } }),
}) as ShowcaseMediaItem);

let tree: renderer.ReactTestRenderer;
const onClose = vi.fn();
const onIndexChange = vi.fn();
function open(initialIndex: number, over: Partial<ImmersivePreviewItem> = {}) {
  act(() => { tree = renderer.create(<ShotViewer project={project(over)} shots={shots} initialIndex={initialIndex} onClose={onClose} onIndexChange={onIndexChange} />); });
}
const all = (type: string) => tree.root.findAll((node) => String(node.type) === type);
const place = () => all('view').find((node) => node.props.accessibilityRole === 'adjustable')!;
const land = (index: number) => act(() => { all('pager')[0]!.props.onMomentumScrollEnd({ nativeEvent: { contentOffset: { x: index * 390 } } }); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  state.window = { width: 390, height: 844, fontScale: 1, scale: 3 };
  state.recipe = { bundle: null, unlock: null };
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

  it('shares its own link, which a creator’s own private project has none of', () => {
    open(1);
    const share = () => act(() => { all('icon-button').find((node) => node.props.label === 'Share this shot')!.props.onPress(); });
    const link = `https://example.test/showcase/${POST}?shot=2&s=showcase-reel`;
    share();
    expect(state.share).toHaveBeenLastCalledWith({ url: link });
    // Android sends words, so the shot's name goes with its link.
    state.os = 'android';
    share();
    expect(JSON.stringify(state.share.mock.lastCall)).toContain('The arrival · King of Anime');
    expect(JSON.stringify(state.share.mock.lastCall)).toContain(link);
    act(() => tree.unmount());
    open(1, { sourceType: 'owner-post' });
    expect(all('icon-button').map((node) => node.props.label)).toEqual(['Back to the project']);
  });

  // Seen on the emulator in light, 2026-12-23: a page over it had a white clock on a light ground.
  it('leaves the system bars to the page over it: Remix opens the creator there', () => {
    open(0);
    expect(all('status-bar')).toHaveLength(1);
    expect(state.barSurface).toHaveBeenLastCalledWith('dark');
    state.isFocused = false;
    act(() => { tree.update(<ShotViewer project={project()} shots={shots} initialIndex={0} onClose={onClose} />); });
    expect(all('status-bar')).toHaveLength(0);
    expect(state.barSurface).toHaveBeenLastCalledWith(null);
  });

  it('stays on its shot through a change of the window’s width', () => {
    open(2);
    act(() => { vi.runAllTimers(); });
    state.window = { width: 700, height: 900, fontScale: 1, scale: 3 };
    act(() => { tree.update(<ShotViewer project={project()} shots={shots} initialIndex={2} onClose={onClose} onIndexChange={onIndexChange} />); });
    expect(state.scrollToOffset).toHaveBeenCalledWith({ offset: 1400, animated: false });
  });
});
