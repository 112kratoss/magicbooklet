// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { SAMPLE_LAYOUT_SCENE_ID, SAMPLE_LAYOUT_SHOT_ID } from '@/lib/layout-studio-sample-scene';
import {
  clampToShot,
  createLayoutStudioStore,
  createViewportHost,
  initialLayoutStudioState,
  selectionAfterPick,
  shotDuration,
  shotFps,
  subjectCount,
  type LayoutStudioState,
} from '@/lib/layout-studio-store';
import { sceneOf, selectedEntityIds, shotOf } from '@/lib/layout-view-host';

import { sampleStudioState } from './layout-studio-test-support';

const initial = (more: Partial<LayoutStudioState> = {}): LayoutStudioState => sampleStudioState({ mode: 'shoot', ...more });

describe("the layout studio's store", () => {
  it('starts with nothing open, nothing to undo and nothing to save', () => {
    expect(initialLayoutStudioState()).toMatchObject({
      doc: null,
      layoutId: null,
      docVersion: 0,
      saveState: 'local',
      loadState: 'ready',
      canUndo: false,
      canRedo: false,
      readOnly: false,
      mode: 'stage',
      gizmo: 'translate',
    });
    expect(initialLayoutStudioState({ loadState: 'loading' }).loadState).toBe('loading');
  });

  it('tells a listener the state and the state before it', () => {
    const store = createLayoutStudioStore(initial());
    const listener = vi.fn();
    store.subscribe(listener);
    store.setState({ time: 1.5 });
    expect(listener).toHaveBeenCalledTimes(1);
    const [state, previous] = listener.mock.calls[0];
    expect(state.time).toBe(1.5);
    expect(previous.time).toBe(0);
    expect(store.getState()).toBe(state);
    // What did not change is the same object: the view compares `doc` by identity.
    expect(state.doc).toBe(previous.doc);
  });

  it('tells nobody about a patch that changes nothing', () => {
    const store = createLayoutStudioStore(initial());
    const listener = vi.fn();
    store.subscribe(listener);
    const before = store.getState();
    store.setState({ time: 0, playing: false, selection: null });
    store.setState({});
    expect(listener).not.toHaveBeenCalled();
    expect(store.getState()).toBe(before);
  });

  it('stops telling a listener that has unsubscribed, and tells the others', () => {
    const store = createLayoutStudioStore(initial());
    const first = vi.fn();
    const second = vi.fn();
    const unsubscribe = store.subscribe(() => {
      first();
      // Leaving while being told must not make the store skip the next listener.
      unsubscribe();
    });
    store.subscribe(second);
    store.setState({ time: 1 });
    store.setState({ time: 2 });
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(2);
  });

  it('gives each studio a store of its own', () => {
    const one = createLayoutStudioStore(initial());
    const other = createLayoutStudioStore(initial());
    one.setState({ time: 3 });
    expect(other.getState().time).toBe(0);
  });

  it('reads the open scene and shot from the document', () => {
    const state = initial();
    expect(sceneOf(state)?.id).toBe(SAMPLE_LAYOUT_SCENE_ID);
    expect(shotOf(state)?.id).toBe(SAMPLE_LAYOUT_SHOT_ID);
    expect(shotDuration(state)).toBe(7);
    expect(shotFps(state)).toBe(24);
    // Two people and a car; the street is the set.
    expect(subjectCount(state)).toBe(3);
    const empty = initial({ doc: null });
    expect(sceneOf(empty)).toBeNull();
    expect(shotOf(empty)).toBeNull();
    expect(shotDuration(empty)).toBe(0);
    expect(shotFps(empty)).toBe(24);
  });

  it('holds a time to the shot', () => {
    const state = initial();
    expect(clampToShot(state, 3)).toBe(3);
    expect(clampToShot(state, -1)).toBe(0);
    expect(clampToShot(state, 99)).toBe(7);
    expect(clampToShot(state, Number.NaN)).toBe(0);
  });
});

describe('what a press in the layout view selects', () => {
  const amara = { kind: 'entity', entityId: 'amara' } as const;
  const kenji = { kind: 'entity', entityId: 'kenji' } as const;

  it('selects what a plain press landed on, or nothing', () => {
    expect(selectionAfterPick(null, amara, false)).toEqual(amara);
    expect(selectionAfterPick(amara, kenji, false)).toEqual(kenji);
    expect(selectionAfterPick(amara, { kind: 'camera' }, false)).toEqual({ kind: 'camera' });
    expect(selectionAfterPick(amara, null, false)).toBeNull();
  });

  it('adds to the selection with a shift-press and takes out what is pressed again', () => {
    const both = selectionAfterPick(amara, kenji, true);
    expect(both).toEqual({ kind: 'entities', entityIds: ['amara', 'kenji'] });
    expect(selectionAfterPick(both, amara, true)).toEqual(kenji);
    expect(selectionAfterPick(amara, amara, true)).toBeNull();
    expect(selectionAfterPick(null, amara, true)).toEqual(amara);
    expect(selectionAfterPick({ kind: 'camera' }, amara, true)).toEqual(amara);
  });

  it('keeps the selection on a shift-press on nothing', () => {
    const both = { kind: 'entities', entityIds: ['amara', 'kenji'] } as const;
    expect(selectionAfterPick({ ...both, entityIds: [...both.entityIds] }, null, true)).toEqual(both);
  });

  it('lists the selected subjects', () => {
    expect(selectedEntityIds(null)).toEqual([]);
    expect(selectedEntityIds({ kind: 'camera' })).toEqual([]);
    expect(selectedEntityIds(amara)).toEqual(['amara']);
    expect(selectedEntityIds({ kind: 'entities', entityIds: ['amara', 'kenji'] })).toEqual(['amara', 'kenji']);
  });
});

describe('the host the layout view is handed', () => {
  it('makes a pick a session write and nothing else', () => {
    const store = createLayoutStudioStore(initial());
    const onGesture = vi.fn();
    const host = createViewportHost(store, onGesture);
    const doc = store.getState().doc;
    host.report({ kind: 'picked', target: { kind: 'entity', entityId: 'kenji' }, additive: false });
    expect(store.getState().selection).toEqual({ kind: 'entity', entityId: 'kenji' });
    expect(store.getState().doc).toBe(doc);
    expect(onGesture).not.toHaveBeenCalled();
  });

  it('never writes the document for a gesture: it hands the gesture to its owner', () => {
    const store = createLayoutStudioStore(initial());
    const onGesture = vi.fn();
    const host = createViewportHost(store, onGesture);
    const before = store.getState();
    const moved = { kind: 'moved', moves: [{ entityId: 'amara', dx: 1, dy: 0, dz: 1, dRotationY: 0 }] } as const;
    const placed = { kind: 'placed', assetId: 'person.child', x: 0, y: 0, z: 0, keepTool: false } as const;
    host.report({ ...moved, moves: [...moved.moves] });
    host.report(placed);
    expect(store.getState()).toBe(before);
    expect(onGesture.mock.calls.map(([gesture]) => gesture.kind)).toEqual(['moved', 'placed']);
  });

  it('drops every gesture but a pick while the studio is read-only', () => {
    const store = createLayoutStudioStore(initial({ readOnly: true }));
    const onGesture = vi.fn();
    const host = createViewportHost(store, onGesture);
    host.report({ kind: 'placed', assetId: 'person.child', x: 0, y: 0, z: 0, keepTool: false });
    host.report({ kind: 'picked', target: { kind: 'camera' }, additive: false });
    expect(onGesture).not.toHaveBeenCalled();
    expect(store.getState().selection).toEqual({ kind: 'camera' });
  });

  it("moves the clock for the view's playback, held to the shot", () => {
    const store = createLayoutStudioStore(initial({ playing: true }));
    const host = createViewportHost(store);
    host.setClock({ time: 2.5 });
    expect(store.getState()).toMatchObject({ time: 2.5, playing: true });
    host.setClock({ time: 99, playing: false });
    expect(store.getState()).toMatchObject({ time: 7, playing: false });
  });
});
