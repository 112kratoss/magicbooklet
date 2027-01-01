(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';

type MockProps = { children?: React.ReactNode; style?: unknown } & Record<string, unknown>;

const windowState = vi.hoisted(() => ({ fontScale: 1 }));

vi.mock('react-native', () => ({
  ActivityIndicator: (props: MockProps) => React.createElement('activity-indicator', props),
  Pressable: ({ children, style, ...props }: MockProps) => React.createElement('pressable', {
    ...props,
    style: (style as (state: { pressed: boolean }) => unknown)({ pressed: false }),
    pressedStyle: (style as (state: { pressed: boolean }) => unknown)({ pressed: true }),
  }, children),
  StyleSheet: { hairlineWidth: 0.5 },
  View: ({ children, ...props }: MockProps) => React.createElement('view', props, children),
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 1, fontScale: windowState.fontScale }),
}));

vi.mock('lucide-react-native', () => ({
  Check: (props: MockProps) => React.createElement('check-icon', props),
  ChevronDown: (props: MockProps) => React.createElement('chevron-down', props),
  ChevronUp: (props: MockProps) => React.createElement('chevron-up', props),
}));

vi.mock('@/components/ui', () => ({
  AppText: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
}));

import { ModelList } from '../components/model-list';
import type { ModelCatalogSummary } from '../lib/model-catalog/protocol';
import { modelListSections } from '../lib/model-list-sections/model-list-sections';
import { themes } from '../lib/theme';

const summary = (id: string, displayName: string, sortOrder: number, extra: Partial<ModelCatalogSummary> = {}): ModelCatalogSummary => ({
  id, kind: 'video', displayName, description: `${displayName} in a line`, badge: null, recommended: sortOrder < 10_000, sortOrder, ...extra,
});
const MODELS = [
  summary('mini', 'Seedance 2 Mini', 10, { badge: 'Start here' }),
  summary('kling', 'Kling 4.5 Preview', 20, { badge: 'Anime' }),
  summary('magi', 'MAGI-2', 10_010, { badge: 'New' }),
  summary('omni', 'Gemini Omni Flash', 10_020),
  summary('old', 'Seedance 2', 20_010),
];

type Props = React.ComponentProps<typeof ModelList>;
function render(props: Partial<Props> = {}) {
  const all: Props = {
    sections: modelListSections(MODELS), selectedId: 'mini', pendingId: null, prices: {}, olderOpen: false, onToggleOlder: vi.fn(), onOlderLayout: vi.fn(), onPick: vi.fn(), ...props,
  };
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => { tree = renderer.create(<ModelList {...all} />); });
  return { tree, ...all };
}
const nodes = (root: renderer.ReactTestInstance, type: string) => root.findAll((node) => String(node.type) === type);
const texts = (root: renderer.ReactTestInstance) => nodes(root, 'text').map((node) => node.props.children as string);
const rowOf = (tree: renderer.ReactTestRenderer, name: string) => nodes(tree.root, 'pressable').find((node) => String(node.props.accessibilityLabel).startsWith(`${name}.`))!;
const fold = (tree: renderer.ReactTestRenderer) => nodes(tree.root, 'pressable').find((node) => String(node.props.accessibilityLabel).startsWith('Older versions'))!;
const bones = (root: renderer.ReactTestInstance) => root.findAll((node) => String(node.type) === 'view' && node.props.testID === 'model-row-price-pending');

afterEach(() => { windowState.fontScale = 1; });

describe('the model list', () => {
  it('draws the parts in order under their headings, with the older versions behind a fold', () => {
    const onToggleOlder = vi.fn();
    const { tree } = render({ onToggleOlder, prices: null });

    expect(texts(tree.root)).toEqual([
      'Recommended', 'Seedance 2 Mini', 'Start here', 'Seedance 2 Mini in a line', 'Kling 4.5 Preview', 'Anime', 'Kling 4.5 Preview in a line',
      'More models, newest first', 'MAGI-2', 'New', 'MAGI-2 in a line', 'Gemini Omni Flash', 'Gemini Omni Flash in a line',
      'Older versions (1)',
    ]);
    expect(nodes(tree.root, 'text').filter((node) => node.props.accessibilityRole === 'header').map((node) => node.props.children))
      .toEqual(['Recommended', 'More models, newest first']);

    expect(fold(tree).props).toMatchObject({ accessibilityRole: 'button', accessibilityState: { expanded: false } });
    expect([nodes(fold(tree), 'chevron-down').length, nodes(fold(tree), 'chevron-up').length]).toEqual([1, 0]);
    renderer.act(() => fold(tree).props.onPress());
    expect(onToggleOlder).toHaveBeenCalledTimes(1);
  });

  it('shows the older versions under the fold once it is open, and turns its chevron', () => {
    const { tree } = render({ olderOpen: true });
    expect(texts(tree.root).slice(-3)).toEqual(['Older versions (1)', 'Seedance 2', 'Seedance 2 in a line']);
    expect(fold(tree).props.accessibilityState).toEqual({ expanded: true });
    expect([nodes(fold(tree), 'chevron-down').length, nodes(fold(tree), 'chevron-up').length]).toEqual([0, 1]);
  });

  it('tells where the older versions begin, and of no other part', () => {
    const { tree, onOlderLayout } = render({ olderOpen: true });
    const laidOut = nodes(tree.root, 'view').filter((node) => node.props.onLayout);
    expect(laidOut).toHaveLength(1);
    expect(texts(laidOut[0])[0]).toBe('Older versions (1)');
    laidOut[0].props.onLayout({ nativeEvent: { layout: { x: 0, y: 1240, width: 350, height: 120 } } });
    expect(onOlderLayout).toHaveBeenCalledExactlyOnceWith(1240);
  });

  it('draws a list with no parts, and a search\'s results, as rows alone', () => {
    const { tree } = render({ sections: [{ part: 'all', title: null, models: [MODELS[4], MODELS[0]] }], prices: null });
    expect(texts(tree.root)).toEqual(['Seedance 2', 'Seedance 2 in a line', 'Seedance 2 Mini', 'Start here', 'Seedance 2 Mini in a line']);
    expect(nodes(tree.root, 'pressable')).toHaveLength(2);
  });

  it('says each run\'s price and what it is for, with the tick on the model in use', () => {
    const { tree } = render({ prices: { mini: { status: 'ready', cost: 19, settings: '480P · 5s' }, kling: { status: 'ready', cost: 1, settings: '720P · 5s' } } });
    expect(texts(rowOf(tree, 'Seedance 2 Mini')).slice(-2)).toEqual(['19 credits', '480P · 5s']);
    expect(texts(rowOf(tree, 'Kling 4.5 Preview')).slice(-2)).toEqual(['1 credit', '720P · 5s']);
    expect(nodes(rowOf(tree, 'Seedance 2 Mini'), 'check-icon')).toHaveLength(1);
    expect(nodes(tree.root, 'check-icon')).toHaveLength(1);
    // The word takes the sheet's accent, as its tick does.
    const word = nodes(rowOf(tree, 'Seedance 2 Mini'), 'text').find((node) => node.props.children === 'Start here')!;
    expect(word.props.color).toBe('image');
    expect(nodes(tree.root, 'check-icon')[0].props.color).toBe(themes.dark.colors.image);

    expect(rowOf(tree, 'Seedance 2 Mini').props).toMatchObject({
      accessibilityRole: 'button',
      accessibilityLabel: 'Seedance 2 Mini. Start here. Seedance 2 Mini in a line. 19 credits, 480P · 5s.',
      accessibilityState: { selected: true, busy: false, disabled: false },
    });
  });

  it('keeps the room of a price on its way, and keeps it when the row turns out to have none', () => {
    const waiting = render();
    const row = rowOf(waiting.tree, 'MAGI-2');
    // The price and the settings under it, each in its own line's height.
    expect(bones(row).map((bone) => (bone.props.style as { height: number }).height)).toEqual([18, 17]);
    const room = (tree: renderer.ReactTestRenderer, name: string) => {
      const [, side] = rowOf(tree, name).children as renderer.ReactTestInstance[];
      return (nodes(side, 'view')[0].props.style as { minWidth?: number }).minWidth;
    };
    expect(room(waiting.tree, 'MAGI-2')).toBe(80);
    // The tick has its own beside it.
    expect(room(waiting.tree, 'Seedance 2 Mini')).toBe(100);

    for (const price of [{ status: 'unpriced' }, { status: 'failed' }, { status: 'ready', cost: 88, settings: '1080P · 5s' }] as const) {
      const { tree } = render({ prices: { magi: price } });
      expect(bones(rowOf(tree, 'MAGI-2'))).toHaveLength(0);
      expect(room(tree, 'MAGI-2')).toBe(80);
      expect(rowOf(tree, 'MAGI-2').props.disabled).toBe(false);
      expect(texts(rowOf(tree, 'MAGI-2'))).toHaveLength(price.status === 'ready' ? 5 : 3);
    }
  });

  it('grows that room with the text size, as far as the text grows', () => {
    const width = () => {
      const [, side] = rowOf(render().tree, 'MAGI-2').children as renderer.ReactTestInstance[];
      return (nodes(side, 'view')[0].props.style as { minWidth?: number }).minWidth;
    };
    windowState.fontScale = 1.35;
    expect(width()).toBeCloseTo(108);
    windowState.fontScale = 3;
    expect(width()).toBe(128);
  });

  it('says nothing of a price while no run can be priced, and keeps no room for one', () => {
    const { tree } = render({ prices: null });
    expect(bones(tree.root)).toHaveLength(0);
    const [, side] = rowOf(tree, 'MAGI-2').children as renderer.ReactTestInstance[];
    expect((nodes(side, 'view')[0].props.style as { minWidth?: number }).minWidth).toBeUndefined();
    expect(nodes(tree.root, 'check-icon')).toHaveLength(1);
  });

  it('turns the row whose details are loading, takes no other pick meanwhile, and hands a pick on by id', () => {
    const picked = render();
    renderer.act(() => rowOf(picked.tree, 'MAGI-2').props.onPress());
    expect(picked.onPick).toHaveBeenCalledWith('magi');

    const { tree } = render({ pendingId: 'magi' });
    expect(nodes(rowOf(tree, 'MAGI-2'), 'activity-indicator')).toHaveLength(1);
    expect(nodes(tree.root, 'activity-indicator')).toHaveLength(1);
    expect(rowOf(tree, 'MAGI-2').props.accessibilityState).toEqual({ selected: false, busy: true, disabled: true });
    expect(rowOf(tree, 'Gemini Omni Flash').props.disabled).toBe(true);
  });

  it('gives every press 44pt or more, an answer to the finger, and a name room to wrap rather than be cut', () => {
    const { tree } = render({ olderOpen: true });
    for (const press of nodes(tree.root, 'pressable')) {
      expect((press.props.style as { minHeight: number }).minHeight).toBeGreaterThanOrEqual(44);
      expect((press.props.pressedStyle as { opacity: number }).opacity).toBeLessThan(1);
    }
    expect(nodes(tree.root, 'text').every((node) => node.props.numberOfLines === undefined)).toBe(true);
    const [left] = rowOf(tree, 'Seedance 2 Mini').children as renderer.ReactTestInstance[];
    expect(nodes(left, 'view')[1].props.style).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' });
  });
});
