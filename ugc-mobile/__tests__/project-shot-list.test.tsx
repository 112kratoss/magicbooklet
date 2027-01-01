(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ProjectDraftShot } from '@/lib/post-project-policy/project-draft';

type MockProps = { children?: React.ReactNode; ref?: React.Ref<unknown> } & Record<string, unknown>;
type Shared<T> = { get: () => T; set: (next: T) => void };

/**
 * A project's shots in the app's editor (owner, 2026-12-23). The drag is run for real here: the
 * shared values live from render to render, a set runs the reactions that read it, and the page's
 * frames are played by hand, so what the finger does is what the test does.
 */
const ui = vi.hoisted(() => ({
  frame: null as null | ((tick: { timeSincePreviousFrame: number | null }) => void),
  active: false,
  offset: { value: 0 },
  scrolls: [] as { y: number; animated: boolean }[],
  page: { pageY: 100, height: 600 },
  list: { pageY: 100, height: 0 },
  fields: new Map<string, { focus: () => void; setSelection: (start: number, end: number) => void }>(),
  os: 'ios',
  dismiss: vi.fn(),
  haptic: { select: vi.fn(), medium: vi.fn() },
  /** Counts the rows drawn: each draws the mark of what made it once. */
  drawnRows: 0,
}));

vi.mock('react-native-reanimated', async (importOriginal) => {
  const mock = await importOriginal<typeof import('./mocks/react-native-reanimated')>();
  const { useRef, useState } = await import('react');
  const make = <T,>(value: T): Shared<T> => ({ get: () => value, set: (next) => { value = next; } });
  return {
    ...mock,
    default: mock.default,
    useSharedValue: <T,>(value: T) => useState(() => make(value))[0],
    useAnimatedRef: () => useState(() => mock.useAnimatedRef())[0],
    useScrollOffset: () => useState(() => ({ get: () => ui.offset.value, set: (next: number) => { ui.offset.value = next; } }))[0],
    useFrameCallback: (callback: typeof ui.frame) => {
      ui.frame = callback;
      return useRef({ setActive: (active: boolean) => { ui.active = active; } }).current;
    },
    // The page's ref is made first, the list's second: the list is told by its height.
    measure: (ref: { current?: { list?: boolean } | null }) => (ref.current?.list ? ui.list : ui.page),
    scrollTo: (_ref: unknown, _x: number, y: number, animated: boolean) => { ui.scrolls.push({ y, animated }); },
  };
});
vi.mock('react-native', () => ({
  Keyboard: { dismiss: ui.dismiss },
  Platform: { get OS() { return ui.os; } },
  Text: ({ children, ...props }: MockProps) => React.createElement('text', props, children),
  TextInput: ({ ref, ...props }: MockProps) => {
    const name = String(props.accessibilityLabel);
    React.useImperativeHandle(ref, () => ({
      focus: () => ui.fields.get(name)?.focus(),
      setSelection: (start: number, end: number) => ui.fields.get(name)?.setSelection(start, end),
    }), [name]);
    return React.createElement('text-input', props);
  },
  View: ({ children, ref, ...props }: MockProps) => {
    React.useImperativeHandle(ref, () => ({ list: props.testID === 'project-shot-list' }), [props.testID]);
    return React.createElement('view', props, children);
  },
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1, scale: 3 }),
}));
vi.mock('@/components/media-preview', () => ({ StableMediaImage: (props: MockProps) => React.createElement('picture', props) }));
vi.mock('@/components/source-tool-logo', () => ({ SourceToolLogo: (props: MockProps) => { ui.drawnRows += 1; return React.createElement('tool', props); } }));
vi.mock('@/components/ui', () => ({ IconButton: (props: MockProps) => React.createElement('icon-button', props) }));
vi.mock('@/lib/haptics', () => ({ haptic: ui.haptic }));
import { ProjectShotList, useShotListPage } from '@/components/project-shot-list';

const shot = (key: string, title = '', over: Partial<ProjectDraftShot> = {}): ProjectDraftShot => ({
  key,
  mediaId: key,
  generationId: `generation-${key}`,
  title,
  mediaKind: 'video',
  previewUrl: `https://cdn.example/${key}.webp`,
  width: 1920,
  height: 1080,
  creation: { generationId: `generation-${key}`, model: 'kling-4.5', modelLabel: 'Kling 4.5' } as ProjectDraftShot['creation'],
  ...over,
});

const calls = { onMove: vi.fn(), onTitle: vi.fn(), onRemove: vi.fn(), onHeld: vi.fn() };

/** The page around the list, holding the shots as the editor does. */
function Page({ initial, disabled = false, reveal = null }: { initial: ProjectDraftShot[]; disabled?: boolean; reveal?: string | null }) {
  const page = useShotListPage();
  const [shots, setShots] = React.useState(initial);
  const onMove = React.useCallback((key: string, to: number) => {
    calls.onMove(key, to);
    setShots((current) => {
      const next = current.filter((candidate) => candidate.key !== key);
      next.splice(to, 0, current.find((candidate) => candidate.key === key)!);
      return next;
    });
  }, []);
  const onTitle = React.useCallback((key: string, title: string) => {
    calls.onTitle(key, title);
    setShots((current) => current.map((candidate) => (candidate.key === key ? { ...candidate, title } : candidate)));
  }, []);
  const onRemove = React.useCallback((key: string) => {
    calls.onRemove(key);
    setShots((current) => current.filter((candidate) => candidate.key !== key));
  }, []);
  return <ProjectShotList shots={shots} disabled={disabled} page={page} reveal={reveal} onMove={onMove} onTitle={onTitle} onRemove={onRemove} onHeld={calls.onHeld} />;
}

let tree: renderer.ReactTestRenderer;
const draw = (element: React.ReactElement) => { act(() => { tree = renderer.create(element); }); };
const all = (type: string) => tree.root.findAll((node) => String(node.type) === type);
const byTestId = (id: string) => tree.root.findAll((node) => typeof node.type === 'string' && node.props.testID === id);
/** The rows as they are read down the list: each one's number and title. */
const rows = () => byTestId('project-shot-row').map((row) => ({
  number: row.findAll((node) => String(node.type) === 'text').map((node) => node.props.children).find((text) => typeof text === 'number') as number,
  title: row.findAll((node) => String(node.type) === 'text-input')[0]!.props.value as string,
}));
const grips = () => byTestId('project-shot-grip');

type Pan = { callbacks: Record<'onBegin' | 'onUpdate' | 'onFinalize', (event?: { absoluteY: number; y: number }) => void>; config: Record<string, unknown[]> };
const pan = (index: number) => all('gesture-detector')[index]!.props.gesture as Pan;
/** The finger at `y` on the screen. A gesture is also told where in its own view that is: down the row, here. */
const fire = (index: number, name: keyof Pan['callbacks'], y = 0) => act(() => {
  pan(index).callbacks[name]({ absoluteY: y, y: y - ui.list.pageY - index * STEP });
});
const tick = (ms = 16) => act(() => { ui.frame?.({ timeSincePreviousFrame: ms }); });
/** A row and the gap under it, at the ordinary text size. */
const STEP = 84;

beforeEach(() => {
  vi.clearAllMocks();
  ui.offset.value = 0;
  ui.scrolls.length = 0;
  ui.active = false;
  ui.page = { pageY: 100, height: 600 };
  ui.list = { pageY: 100, height: 0 };
  ui.fields.clear();
  ui.os = 'ios';
  ui.drawnRows = 0;
});
afterEach(() => { act(() => tree.unmount()); });

describe('a shot in its row', () => {
  it('says its place, its name and what made it, and gives a deleted creation its words', () => {
    draw(<Page initial={[shot('a', 'The arrival'), shot('b', '', { creation: null, generationId: null, isDeleted: true })]} />);

    expect(rows()).toEqual([{ number: 1, title: 'The arrival' }, { number: 2, title: '' }]);
    expect(all('text-input').map((field) => field.props.accessibilityLabel)).toEqual(['Title of shot 1 of 2', 'Title of shot 2 of 2']);
    expect(all('icon-button').map((button) => button.props.label)).toEqual(['Remove The arrival', 'Remove Shot 2']);
    expect(all('tool').map((tool) => tool.props.label)).toEqual(['Kling 4.5']);
    expect(all('text').some((node) => node.props.children === 'Deleted creation')).toBe(true);
  });

  it('is written in, taken out, and goes on to the next title from the keyboard', () => {
    draw(<Page initial={[shot('a'), shot('b')]} />);
    const [first, last] = all('text-input');
    const focus = vi.fn();
    const setSelection = vi.fn();
    ui.fields.set('Title of shot 2 of 2', { focus, setSelection });

    act(() => { first!.props.onChangeText('The arrival'); });
    expect(calls.onTitle).toHaveBeenCalledWith('a', 'The arrival');

    expect([first!.props.returnKeyType, last!.props.returnKeyType]).toEqual(['next', 'done']);
    act(() => { first!.props.onSubmitEditing(); });
    expect(focus).toHaveBeenCalledOnce();
    expect(ui.dismiss).not.toHaveBeenCalled();
    act(() => { last!.props.onSubmitEditing(); });
    expect(ui.dismiss).toHaveBeenCalledOnce();
    // iOS shows the start of a long title and writes on from its end by itself.
    expect(first!.props.selection).toBeUndefined();
    expect(setSelection).not.toHaveBeenCalled();

    act(() => { all('icon-button')[1]!.props.onPress(); });
    expect(calls.onRemove).toHaveBeenCalledWith('b');
    expect(rows()).toEqual([{ number: 1, title: 'The arrival' }]);
  });

  // Review of #1169, finding 22: a letter drew fifty rows.
  it('draws its own row for a letter typed, and Next still goes by the list as it is', () => {
    draw(<Page initial={Array.from({ length: 50 }, (_, index) => shot(`s${index}`))} />);
    expect(ui.drawnRows).toBe(50);
    ui.drawnRows = 0;
    act(() => { all('text-input')[1]!.props.onChangeText('T'); });
    expect(ui.drawnRows).toBe(1);

    ui.os = 'android';
    const setSelection = vi.fn();
    ui.fields.set('Title of shot 2 of 50', { focus: () => undefined, setSelection });
    act(() => { all('text-input')[0]!.props.onSubmitEditing(); });
    expect(setSelection).toHaveBeenCalledWith(1, 1);
  });

  // Finding 25: 40 points, under the floor for a finger.
  it('has a title field a finger can find', () => {
    draw(<Page initial={[shot('a')]} />);
    expect(all('text-input')[0]!.props.style.height).toBeGreaterThanOrEqual(44);
  });

  // Android scrolls a field to the end of a title too long for it: "he crowd waits" (emulator, 2026-12-23).
  it('rests on the start of its title on Android, and Next goes on from the end of the next one', () => {
    ui.os = 'android';
    draw(<Page initial={[shot('a', 'The crowd waits'), shot('b', 'The parade')]} />);
    const field = () => all('text-input')[0]!;
    expect(field().props.selection).toEqual({ start: 0, end: 0 });
    act(() => { field().props.onFocus(); });
    expect(field().props.selection).toBeUndefined();

    const calledIn: string[] = [];
    ui.fields.set('Title of shot 2 of 2', { focus: () => calledIn.push('focus'), setSelection: (start, end) => calledIn.push(`${start}-${end}`) });
    act(() => { field().props.onSubmitEditing(); });
    expect(calledIn).toEqual(['focus', '10-10']);
    act(() => { field().props.onBlur(); });
    expect(field().props.selection).toEqual({ start: 0, end: 0 });
  });
});

describe('moving a shot with a finger', () => {
  const four = () => [shot('a', 'A'), shot('b', 'B'), shot('c', 'C'), shot('d', 'D')];

  it('numbers the rows as it passes them, and moves it once, where it is let go', () => {
    draw(<Page initial={four()} />);
    fire(0, 'onBegin', 150);
    expect(ui.haptic.medium).toHaveBeenCalledOnce();
    expect(ui.dismiss).toHaveBeenCalledOnce();
    expect(calls.onHeld).toHaveBeenLastCalledWith(true);
    expect(ui.active).toBe(true);

    fire(0, 'onUpdate', 150 + STEP);
    expect(rows()).toEqual([{ number: 2, title: 'A' }, { number: 1, title: 'B' }, { number: 3, title: 'C' }, { number: 4, title: 'D' }]);
    fire(0, 'onUpdate', 150 + STEP * 2);
    expect(rows().map(({ number }) => number)).toEqual([3, 1, 2, 4]);
    expect(ui.haptic.select).toHaveBeenCalledTimes(2);
    expect(calls.onMove).not.toHaveBeenCalled();

    fire(0, 'onFinalize');
    expect(calls.onMove.mock.calls).toEqual([['a', 2]]);
    expect(calls.onHeld).toHaveBeenLastCalledWith(false);
    expect(ui.active).toBe(false);
    expect(rows()).toEqual([{ number: 1, title: 'B' }, { number: 2, title: 'C' }, { number: 3, title: 'A' }, { number: 4, title: 'D' }]);
  });

  // Finding 13: the page ticked on, no other row could be moved and the back swipe stayed off.
  it('lets go of a shot taken out of the list by another finger', () => {
    draw(<Page initial={four()} />);
    fire(0, 'onBegin', 150);
    fire(0, 'onUpdate', 150 + STEP);
    act(() => { all('icon-button')[0]!.props.onPress(); });
    expect(rows()).toEqual([{ number: 1, title: 'B' }, { number: 2, title: 'C' }, { number: 3, title: 'D' }]);
    expect(calls.onHeld).toHaveBeenLastCalledWith(false);
    expect(ui.active).toBe(false);

    fire(0, 'onBegin', 150);
    fire(0, 'onUpdate', 150 + STEP);
    fire(0, 'onFinalize');
    expect(calls.onMove.mock.calls).toEqual([['b', 1]]);
  });

  // Finding 27: iOS draws a shadow in a pass of its own on every frame, and a held row moves on every one.
  it('casts no shadow while it is held', () => {
    draw(<Page initial={four()} />);
    fire(0, 'onBegin', 150);
    const row = byTestId('project-shot-row')[0]!;
    expect(row.findAll((node) => typeof node.type === 'string' && [node.props.style].flat().some((style: { boxShadow?: string } | undefined) => style?.boxShadow))).toEqual([]);
    fire(0, 'onFinalize');
  });

  it('changes nothing for a press, or a shot brought back to its place', () => {
    draw(<Page initial={four()} />);
    fire(1, 'onBegin', 200);
    fire(1, 'onFinalize');
    fire(1, 'onBegin', 200);
    fire(1, 'onUpdate', 200 + STEP);
    fire(1, 'onUpdate', 200);
    fire(1, 'onFinalize');

    expect(calls.onMove).not.toHaveBeenCalled();
    expect(rows().map(({ title }) => title)).toEqual(['A', 'B', 'C', 'D']);
  });

  it('holds one shot at a time: a second finger moves nothing', () => {
    draw(<Page initial={four()} />);
    fire(0, 'onBegin', 150);
    fire(2, 'onBegin', 320);
    fire(2, 'onUpdate', 320 + STEP * 2);
    fire(2, 'onFinalize');
    expect(rows().map(({ number }) => number)).toEqual([1, 2, 3, 4]);
    fire(0, 'onUpdate', 150 + STEP);
    fire(0, 'onFinalize');
    expect(calls.onMove.mock.calls).toEqual([['a', 1]]);
  });

  it('scrolls the page at its foot, the shot staying under the finger, and stops where the list ends', () => {
    draw(<Page initial={Array.from({ length: 20 }, (_, index) => shot(`s${index}`, `S${index}`))} />);
    fire(0, 'onBegin', 150);
    // Nothing moves while the finger is in the middle of the page.
    fire(0, 'onUpdate', 400);
    tick();
    expect(ui.scrolls).toEqual([]);
    expect(rows()[0]).toEqual({ number: 4, title: 'S0' });

    // At its foot (100 + 600): the page goes on under a finger that no longer moves.
    fire(0, 'onUpdate', 690);
    for (let count = 0; count < 20; count += 1) tick();
    expect(ui.scrolls.length).toBe(20);
    expect(ui.scrolls.every(({ animated }) => !animated)).toBe(true);
    const reached = rows()[0]!.number;
    expect(reached).toBe(Math.round((690 - 150 + ui.offset.value) / STEP) + 1);
    expect(reached).toBeGreaterThan(9);

    // The page shows 600 and goes on for hundreds more under the list, who can see it and the rest.
    // It went on to its own end, and the shot, which stops with the list, left the finger.
    for (let count = 0; count < 200; count += 1) tick(40);
    expect(ui.offset.value).toBe(20 * STEP - 8 + 8 - 600);
    expect(rows()[0]!.number).toBe(20);
    const settled = ui.scrolls.length;
    tick();
    expect(ui.scrolls.length).toBe(settled);
    fire(0, 'onFinalize');
    expect(calls.onMove).toHaveBeenCalledWith('s0', 19);
  });

  it('scrolls the page at its head, and stops where the list begins', () => {
    // The list begins 500 down the page, under the words and the cut, and row 12 stands 108 down the screen's page.
    ui.offset.value = 1400;
    ui.list = { pageY: 100 + 500 - 1400, height: 0 };
    draw(<Page initial={Array.from({ length: 20 }, (_, index) => shot(`s${index}`, `S${index}`))} />);
    fire(12, 'onBegin', 240);
    fire(12, 'onUpdate', 110);
    for (let count = 0; count < 200; count += 1) tick(40);
    expect(ui.offset.value).toBe(500 - 8);
    fire(12, 'onFinalize');
    expect(calls.onMove).toHaveBeenCalledWith('s12', 0);
  });

  it('leaves the page alone where the whole list is in sight', () => {
    draw(<Page initial={four()} />);
    fire(0, 'onBegin', 150);
    fire(0, 'onUpdate', 690);
    for (let count = 0; count < 20; count += 1) tick();
    fire(0, 'onUpdate', 105);
    for (let count = 0; count < 20; count += 1) tick();
    expect(ui.scrolls).toEqual([]);
  });

  it('takes no shot while the project is saved, nor a project’s only one', () => {
    draw(<Page initial={four()} disabled />);
    expect(pan(0).config.enabled).toEqual([false]);
    expect(all('text-input')[0]!.props.editable).toBe(false);
    act(() => tree.unmount());
    draw(<Page initial={[shot('a', 'A')]} />);
    expect(pan(0).config.enabled).toEqual([false]);
    expect(grips()[0]!.props.accessibilityActions).toEqual([]);
  });
});

describe('moving a shot with a screen reader', () => {
  it('names the grip, says the place, and moves it by its actions', () => {
    draw(<Page initial={[shot('a', 'A'), shot('b', 'B'), shot('c', 'C')]} />);
    const grip = () => grips().find((node) => node.props.accessibilityLabel === 'Move B')!;
    expect(grip().props.accessibilityRole).toBe('adjustable');
    expect(grip().props.accessibilityValue).toEqual({ text: 'Shot 2 of 3' });

    const act_ = (actionName: string) => act(() => { grip().props.onAccessibilityAction({ nativeEvent: { actionName } }); });
    act_('increment');
    expect(calls.onMove).toHaveBeenLastCalledWith('b', 2);
    expect(grip().props.accessibilityValue).toEqual({ text: 'Shot 3 of 3' });
    // Nowhere further to go.
    act_('increment');
    act_('last');
    expect(calls.onMove).toHaveBeenCalledTimes(1);
    act_('first');
    expect(calls.onMove).toHaveBeenLastCalledWith('b', 0);
  });
});

describe('shots just added', () => {
  it('are brought into view once, and left alone where they are in view', () => {
    const shots = Array.from({ length: 20 }, (_, index) => shot(`s${index}`));
    draw(<Page initial={shots} reveal="s15" />);
    expect(ui.scrolls).toEqual([{ y: 15 * STEP - 200, animated: true }]);
    act(() => { tree.update(<Page initial={shots} reveal="s15" />); });
    expect(ui.scrolls).toHaveLength(1);
    act(() => tree.unmount());

    ui.scrolls.length = 0;
    draw(<Page initial={shots} reveal="s2" />);
    expect(ui.scrolls).toEqual([]);
  });
});
