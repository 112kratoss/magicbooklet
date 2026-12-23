(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode } & Record<string, unknown>;

const state = vi.hoisted(() => ({
  api: { listGenerations: vi.fn() },
  refreshHead: vi.fn(async () => undefined),
  dismissKeyboard: vi.fn(),
  back: null as null | (() => void),
  /** The sheet's exit is playing: put away, and still drawn. */
  isLeaving: false,
}));

vi.mock('react-native', () => ({
  ActivityIndicator: (props: MockProps) => React.createElement('spinner', props),
  FlatList: ({ data, renderItem, keyExtractor, ListEmptyComponent, ListFooterComponent, ...props }: MockProps & {
    data: unknown[]; renderItem: (row: { item: unknown; index: number }) => React.ReactNode; keyExtractor: (item: unknown) => string; ListEmptyComponent: React.ReactNode; ListFooterComponent: React.ReactNode;
  }) => React.createElement(
    'list',
    props,
    data.length > 0 ? data.map((item, index) => React.createElement(React.Fragment, { key: keyExtractor(item) }, renderItem({ item, index }))) : ListEmptyComponent,
    ListFooterComponent,
  ),
  Keyboard: { dismiss: state.dismissKeyboard },
  Platform: { OS: 'ios' },
  Pressable: ({ children, ...props }: MockProps) => React.createElement('pressable', props, children),
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1, scale: 3 }),
}));
vi.mock('lucide-react-native', () => ({ ImageIcon: () => null, Layers: () => null, Play: () => null }));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }) }));
vi.mock('@/components/overlay-host', () => ({ Overlay: ({ visible, children }: MockProps) => (visible ? React.createElement('overlay', null, children) : null) }));
vi.mock('@/components/sheet-chrome', () => ({
  SheetBackdrop: (props: MockProps) => React.createElement('backdrop', props),
  SheetGrabber: () => null,
  SheetPanel: ({ children, ...props }: MockProps) => React.createElement('panel', props, children),
  sheetMotion: () => ({ backdrop: {}, panel: {} }),
  useSheetDismissDrag: () => ({ contentPanHandlers: {}, panHandlers: {}, scrollProps: {} }),
  useSheetPresentation: ({ visible }: { visible: boolean }) => ({ rendered: visible || state.isLeaving, onPanelLayout: () => undefined }),
}));
vi.mock('@/components/media-preview', () => ({ StableMediaImage: (props: MockProps) => React.createElement('picture', props) }));
vi.mock('@/components/ui', () => {
  const host = (tag: string) => ({ children, ...props }: MockProps) => React.createElement(tag, props, children);
  return { AppText: host('app-text'), IconButton: host('icon-button'), PrimaryButton: host('primary-button'), SecondaryButton: host('secondary-button'), SegmentedControl: host('segments') };
});
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ api: state.api, user: { id: 'creator-1' } }) }));
vi.mock('@/lib/haptics', () => ({ haptic: { select: vi.fn() } }));
vi.mock('@/lib/motion', () => ({ useReducedMotion: () => false }));
vi.mock('@/lib/platform-glyphs', () => ({ CloseGlyph: 'close' }));
vi.mock('@/lib/profile-library-head', () => ({ refreshProfileLibraryHead: state.refreshHead }));
vi.mock('@/lib/use-hardware-back', () => ({ useHardwareBack: (_on: boolean, back: () => void) => { state.back = back; } }));

import { PostTogetherBar, PostTogetherTileMark } from '@/components/post-together';
import { ProjectShotPicker } from '@/components/project-shot-picker';
import { PROJECT_WORDS } from '@/lib/post-project-policy/post-project-policy';

/** Choosing creations for a project (owner, 2026-12-23): in the library, and in the project's own sheet. */

const generation = (index: number, over: Record<string, unknown> = {}) => ({
  id: `creation-${index}`,
  title: `Creation ${index}`,
  prompt: 'The words',
  category: 'video',
  status: 'succeeded',
  model: 'kling-4.5',
  created_at: `2026-12-${String(23 - (index % 20)).padStart(2, '0')}T00:00:00Z`,
  output_url: `https://cdn.example/${index}.mp4`,
  outputs: [{ url: `https://cdn.example/${index}.mp4`, mediaKind: 'video' }],
  ...over,
});
const page = (generations: unknown[]) => ({ success: true, generations, pagination: { hasMore: false, nextCursor: null } });

let client: QueryClient;
let tree: renderer.ReactTestRenderer;
const all = (type: string) => tree.root.findAll((node) => String(node.type) === type);
const picks = () => all('pressable').filter((node) => node.props.testID === 'project-pick');
const button = () => all('primary-button')[0]!;
const words = () => all('app-text').map((node) => [node.props.children].flat().join(''));
const settle = () => act(async () => { for (let turn = 0; turn < 8; turn += 1) await Promise.resolve(); await new Promise((resolve) => setTimeout(resolve, 0)); });

describe('the library’s bar', () => {
  const on = { onCancel: vi.fn(), onPost: vi.fn(), onProject: vi.fn() };
  const draw = (count: number) => { act(() => { tree = renderer.create(<PostTogetherBar count={count} bottom={80} {...on} />); }); };
  const ways = () => all('pressable').map((node) => node.props.testID).filter(Boolean);
  afterEach(() => { act(() => tree.unmount()); vi.clearAllMocks(); });

  it('offers what the number chosen can become', () => {
    for (const [count, expected] of [
      [0, []],
      [1, ['make-project']],
      [2, ['post-together-continue', 'make-project']],
      [5, ['post-together-continue', 'make-project']],
      // A post holds five, a project fifty.
      [6, ['make-project']],
      [50, ['make-project']],
    ] as const) {
      draw(count);
      expect(ways(), `${count} chosen`).toEqual(expected);
      act(() => tree.unmount());
    }
    draw(6);
    act(() => { all('pressable').find((node) => node.props.testID === 'make-project')!.props.onPress(); });
    expect(on.onProject).toHaveBeenCalledTimes(1);
    expect(on.onPost).not.toHaveBeenCalled();
  });
});

describe('a tile’s mark', () => {
  const draw = (mark: React.ComponentProps<typeof PostTogetherTileMark>) => {
    act(() => { tree = renderer.create(<PostTogetherTileMark {...mark} />); });
    const drawn = { rings: all('view').filter((node) => node.props.style?.width === 28).length, says: all('text').map((node) => node.props.children) };
    act(() => tree.unmount());
    return drawn;
  };

  // Seen on the simulator, 2026-12-23: an empty ring asked for a press the tile refuses.
  it('has a ring where it can be pressed, a number once it is, and only the reason where it cannot', () => {
    expect(draw({ position: null, blocked: false })).toEqual({ rings: 1, says: [] });
    expect(draw({ position: 3, blocked: false })).toEqual({ rings: 1, says: [3] });
    expect(draw({ position: null, blocked: true, refusal: 'In this project' })).toEqual({ rings: 0, says: ['In this project'] });
    // Full: the ring stays, faint, since taking another out opens it again.
    expect(draw({ position: null, blocked: true })).toEqual({ rings: 1, says: [] });
  });
});

describe('the project’s own sheet', () => {
  const onAdd = vi.fn<(ids: string[]) => Promise<string | null>>();
  const onClose = vi.fn();
  const sheet = (over: Partial<React.ComponentProps<typeof ProjectShotPicker>> = {}) => (
    <QueryClientProvider client={client}>
      <ProjectShotPicker visible inProject={new Set(['creation-2'])} room={3} onAdd={onAdd} onClose={onClose} {...over} />
    </QueryClientProvider>
  );
  const open = async (over: Partial<React.ComponentProps<typeof ProjectShotPicker>> = {}) => {
    act(() => { tree = renderer.create(sheet(over)); });
    await settle();
  };

  beforeEach(() => {
    vi.clearAllMocks();
    state.isLeaving = false;
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    onAdd.mockResolvedValue(null);
    state.api.listGenerations.mockResolvedValue(page([1, 2, 3, 4, 5].map((index) => generation(index))));
  });
  afterEach(() => { act(() => tree.unmount()); client.clear(); });

  it('puts the keyboard away as it opens, and goes on the back button', async () => {
    await open();
    expect(state.dismissKeyboard).toHaveBeenCalled();
    state.back!();
    expect(onClose).toHaveBeenCalled();
  });

  it('adds what is pressed in the order it was pressed, and marks what the project has', async () => {
    await open();
    expect(picks()).toHaveLength(5);
    expect(picks()[1]!.props.accessibilityLabel).toContain(PROJECT_WORDS.alreadyIn);
    expect(picks()[1]!.props.accessibilityState.disabled).toBe(true);
    act(() => { picks()[1]!.props.onPress(); });
    expect(button().props.disabled).toBe(true);
    act(() => { picks()[3]!.props.onPress(); });
    act(() => { picks()[0]!.props.onPress(); });
    expect(picks()[0]!.props.accessibilityLabel).toContain('number 2');
    expect(button().props.label).toBe('Add 2 shots');
    expect(words()).toContain('Room for 1 more');
    await act(async () => { button().props.onPress(); });
    expect(onAdd).toHaveBeenCalledWith(['creation-4', 'creation-1']);
  });

  it('takes no more than the project has room for', async () => {
    await open({ room: 1 });
    act(() => { picks()[0]!.props.onPress(); });
    expect(words()).toContain(PROJECT_WORDS.selectFull);
    act(() => { picks()[2]!.props.onPress(); });
    expect(button().props.label).toBe('Add 1 shot');
    // The one chosen can still be taken out for another.
    act(() => { picks()[0]!.props.onPress(); });
    act(() => { picks()[2]!.props.onPress(); });
    await act(async () => { button().props.onPress(); });
    expect(onAdd).toHaveBeenCalledWith(['creation-3']);
  });

  it('says why a creation could not be added, and keeps what was chosen', async () => {
    onAdd.mockResolvedValue('Creation 1 could not be added.');
    await open();
    act(() => { picks()[0]!.props.onPress(); });
    await act(async () => { button().props.onPress(); });
    expect(words()).toContain('Creation 1 could not be added.');
    expect(button().props).toMatchObject({ label: 'Add 1 shot', loading: false });
  });

  // Review of #1169, finding 23: opened again before it had left, it still said "Adding…", over picks the project had.
  it('starts on nothing chosen each time it is opened, before the last one has left too', async () => {
    await open();
    act(() => { picks()[0]!.props.onPress(); });
    await act(async () => { button().props.onPress(); });
    state.isLeaving = true;
    act(() => { tree.update(sheet({ visible: false })); });
    // Put away, it leaves as it was: nothing in it changes on the way.
    expect(button().props).toMatchObject({ label: 'Add 1 shot', loading: true });
    act(() => { tree.update(sheet()); });
    await settle();
    expect(button().props).toMatchObject({ label: PROJECT_WORDS.addShots, loading: false, disabled: true });
    expect(words()).toContain('Room for 3 more');
  });

  // Finding 28: a spinner stood where the grid's places are known.
  it('holds the grid’s places while the first creations are read, and spins under the ones it has', async () => {
    let answer: (read: unknown) => void = () => undefined;
    state.api.listGenerations.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; })).mockImplementation(() => new Promise(() => undefined));
    await open();
    const places = () => all('view').filter((node) => node.props.accessibilityLabel === 'Loading media');
    expect(places()).toHaveLength(1);
    expect(all('spinner')).toHaveLength(0);
    await act(async () => { answer({ ...page([generation(1)]), pagination: { hasMore: true, nextCursor: 'next' } }); });
    await settle();
    expect(picks()).toHaveLength(1);
    expect(places()).toHaveLength(0);
    expect(all('spinner')).toHaveLength(1);
  });

  it('lists clips or pictures alone, and says when there are none', async () => {
    await open();
    const kinds = all('segments')[0]!;
    act(() => { (kinds.props.onChange as (kind: string) => void)('image'); });
    await settle();
    expect(picks()).toHaveLength(0);
    expect(words()).toContain(PROJECT_WORDS.noCreations);
    act(() => { (kinds.props.onChange as (kind: string) => void)('video'); });
    expect(picks()).toHaveLength(5);
  });

  it('offers another try where the library did not load', async () => {
    state.api.listGenerations.mockRejectedValueOnce(new Error('offline'));
    await open();
    expect(picks()).toHaveLength(0);
    await act(async () => { (all('secondary-button')[0]!.props.onPress as () => void)(); });
    await settle();
    expect(picks()).toHaveLength(5);
  });
});
