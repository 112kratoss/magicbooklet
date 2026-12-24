// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { layoutHiddenAfter, layoutKeyTimes, layoutMarkToolSelection, layoutSelectionAfter, runLayoutStudioCommand, runLayoutStudioEdit } from '@/lib/layout-studio-commands';
import { createLayoutStudioController, type LayoutStudioViewPort } from '@/lib/layout-studio-controller';
import type { LayoutStudioModal } from '@/lib/layout-studio-modal';
import { createViewportHost } from '@/lib/layout-studio-store';
import { sceneOf, shotOf, takeOf, type ViewSelection } from '@/lib/layout-view-host';

import { sampleStudioStore } from './layout-studio-test-support';

const studio = (selection: ViewSelection = null) => {
  const store = sampleStudioStore({ selection });
  const controller = createLayoutStudioController(store);
  const view: LayoutStudioViewPort = {
    gizmoHeld: false,
    revertToDocument: vi.fn(),
    viewCenterOnGround: () => ({ x: 1, z: 2, heading: 0 }),
    viewPose: () => ({ x: 3, y: 1.6, z: 4, pan: Math.PI / 2, tilt: 0, focalLength: 35 }),
    snapSelectionToGround: vi.fn(),
    viewFrom: vi.fn(),
    frameSelection: vi.fn(),
    orbitBy: vi.fn(),
    zoomBy: vi.fn(),
  };
  controller.attachView(view);
  const begun: string[] = [];
  /** What the last hold was told to do when the creator puts it back. */
  const held: { putBack?: () => void; takes: boolean } = { takes: true };
  const modal = {
    begin: vi.fn((kind: string, onPutBack?: () => void) => {
      if (!held.takes) return false;
      begun.push(kind);
      held.putBack = onPutBack;
      return true;
    }),
  } as unknown as LayoutStudioModal;
  const entity = (id: string) => sceneOf(store.getState())!.entities.find((candidate) => candidate.id === id)!;
  return { store, controller, view, modal, begun, held, entity };
};

describe("Layout Studio's commands", () => {
  it('selects every subject but the set, nothing, or the rest', () => {
    const { store } = studio({ kind: 'entity', entityId: 'kenji' });
    const state = store.getState();
    expect(layoutSelectionAfter(state, 'all')).toEqual({ kind: 'entities', entityIds: ['amara', 'kenji', 'car'] });
    expect(layoutSelectionAfter(state, 'none')).toBeNull();
    expect(layoutSelectionAfter(state, 'invert')).toEqual({ kind: 'entities', entityIds: ['amara', 'car'] });
    // The rest of everything is nothing, and the rest of all but one is that one.
    expect(layoutSelectionAfter({ ...state, selection: { kind: 'entities', entityIds: ['amara', 'kenji', 'car'] } }, 'invert')).toBeNull();
    expect(layoutSelectionAfter({ ...state, selection: { kind: 'entities', entityIds: ['amara', 'car'] } }, 'invert')).toEqual({ kind: 'entity', entityId: 'kenji' });
  });

  it('runs the selection keys on the store', () => {
    const { store, controller } = studio();
    runLayoutStudioEdit({ store, controller }, { kind: 'select', what: 'all' });
    expect(store.getState().selection).toEqual({ kind: 'entities', entityIds: ['amara', 'kenji', 'car'] });
    runLayoutStudioEdit({ store, controller }, { kind: 'select', what: 'none' });
    expect(store.getState().selection).toBeNull();
  });

  it("jumps between the marks of what is selected, the camera's keys, or all of the shot's", () => {
    const { store } = studio({ kind: 'entity', entityId: 'amara' });
    const state = store.getState();
    expect(layoutKeyTimes(state)).toEqual([0, 5, 5.3]);
    const cameraKeys = shotOf(state)!.camera.marks.map((key) => key.time);
    expect(layoutKeyTimes({ ...state, selection: { kind: 'camera' } })).toEqual([...new Set(cameraKeys)].sort((a, b) => a - b));
    const every = layoutKeyTimes({ ...state, selection: null });
    const marks = takeOf(state)!.tracks.flatMap((track) => track.marks.map((mark) => mark.time));
    expect(every).toEqual([...new Set([...marks, ...cameraKeys])].sort((a, b) => a - b));
    // A subject with no marks has no key to go to.
    expect(layoutKeyTimes({ ...state, selection: { kind: 'entity', entityId: 'kenji' } })).toEqual([]);
  });

  it('moves the playhead to the next key and back, and stays put past the last', () => {
    const { store } = studio({ kind: 'entity', entityId: 'amara' });
    runLayoutStudioCommand(store, { kind: 'jumpKey', direction: 1 });
    expect(store.getState().time).toBe(5);
    runLayoutStudioCommand(store, { kind: 'jumpKey', direction: 1 });
    expect(store.getState().time).toBe(5.3);
    runLayoutStudioCommand(store, { kind: 'jumpKey', direction: 1 });
    expect(store.getState().time).toBe(5.3);
    runLayoutStudioCommand(store, { kind: 'jumpKey', direction: -1 });
    expect(store.getState().time).toBe(5);
    store.setState({ time: 2.5, playing: true });
    runLayoutStudioCommand(store, { kind: 'jumpKey', direction: -1 });
    expect(store.getState()).toMatchObject({ time: 0, playing: false });
  });

  it('takes hold of the selection on G, R and S, and sets the gizmo for the first two', () => {
    const { store, controller, modal, begun } = studio({ kind: 'entity', entityId: 'kenji' });
    runLayoutStudioEdit({ store, controller, modal }, { kind: 'gizmo', gizmo: 'rotate' });
    runLayoutStudioEdit({ store, controller, modal }, { kind: 'gizmo', gizmo: 'translate' });
    runLayoutStudioEdit({ store, controller, modal }, { kind: 'hold', transform: 'size' });
    expect(begun).toEqual(['turn', 'move', 'size']);
    expect(store.getState().gizmo).toBe('translate');
  });

  it('duplicates in place and hands the copy to the pointer on Shift+D', () => {
    const { store, controller, modal, begun, entity } = studio({ kind: 'entity', entityId: 'kenji' });
    runLayoutStudioEdit({ store, controller, modal }, { kind: 'duplicateAndHold' });
    const selection = store.getState().selection;
    expect(selection).toEqual({ kind: 'entity', entityId: 'man-1' });
    expect(entity('man-1').transform.position).toEqual(entity('kenji').transform.position);
    expect(begun).toEqual(['move']);
  });

  it('takes the copy out again when the hold is put back, so none is left standing inside its original', () => {
    const { store, controller, modal, held } = studio({ kind: 'entity', entityId: 'kenji' });
    const before = sceneOf(store.getState())!.entities.length;
    runLayoutStudioEdit({ store, controller, modal }, { kind: 'duplicateAndHold' });
    expect(sceneOf(store.getState())!.entities).toHaveLength(before + 1);
    held.putBack!();
    expect(sceneOf(store.getState())!.entities).toHaveLength(before);
    // And the original is the selection again.
    expect(store.getState().selection).toEqual({ kind: 'entity', entityId: 'kenji' });
    // As if it had not been made: a redo would stand the copy inside its original again.
    expect(store.getState().canRedo).toBe(false);
    controller.redo();
    expect(sceneOf(store.getState())!.entities).toHaveLength(before);
  });

  it('makes the copy and the kept move one step of Undo, so one Undo leaves no copy inside its original', () => {
    const { store, controller, modal } = studio({ kind: 'entity', entityId: 'kenji' });
    const before = store.getState().doc;
    const copyX = () => sceneOf(store.getState())!.entities.find((entity) => entity.id === 'man-1')!.transform.position.x;
    runLayoutStudioEdit({ store, controller, modal }, { kind: 'duplicateAndHold' });
    // The hold is kept two metres along x: the view reports it as an ordinary move.
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'man-1', dx: 2, dy: 0, dz: 0, dRotationY: 0 }] });
    expect(copyX()).toBeCloseTo(7.6, 6);
    // A later move is a step of its own.
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'man-1', dx: 1, dy: 0, dz: 0, dRotationY: 0 }] });
    controller.undo();
    expect(copyX()).toBeCloseTo(7.6, 6);
    controller.undo();
    expect(store.getState().doc).toBe(before);
    expect(store.getState().canUndo).toBe(false);
  });

  it('keeps a change of another kind its own step when the copy was kept where it stood', () => {
    const { store, controller, modal } = studio({ kind: 'entity', entityId: 'kenji' });
    const before = store.getState().doc;
    runLayoutStudioEdit({ store, controller, modal }, { kind: 'duplicateAndHold' });
    controller.setLabel('man-1', 'Second');
    controller.undo();
    expect(sceneOf(store.getState())!.entities.some((entity) => entity.id === 'man-1')).toBe(true);
    controller.undo();
    expect(store.getState().doc).toBe(before);
  });

  it('gives the mark tool a subject or the camera to mark: a selected mark stands for whose it is, a group for its first', () => {
    const picked = (selection: ViewSelection) => {
      const { store, controller } = studio(selection);
      runLayoutStudioEdit({ store, controller }, { kind: 'toggleMarkTool' });
      expect(store.getState().tool).toEqual({ kind: 'mark' });
      return store.getState().selection;
    };
    // With a mark selected, or two subjects, a press on the ground did nothing and nothing said why.
    expect(picked({ kind: 'mark', entityId: 'amara', markId: 'amara.m2' })).toEqual({ kind: 'entity', entityId: 'amara' });
    expect(picked({ kind: 'mark', entityId: 'camera', markId: 'shot-1.c1' })).toEqual({ kind: 'camera' });
    expect(picked({ kind: 'entities', entityIds: ['kenji', 'amara'] })).toEqual({ kind: 'entity', entityId: 'kenji' });
    expect(picked({ kind: 'entity', entityId: 'kenji' })).toEqual({ kind: 'entity', entityId: 'kenji' });
    expect(picked({ kind: 'camera' })).toEqual({ kind: 'camera' });
    // The set can be in a group, and has no marks: the first that can be marked, as the panel names it.
    expect(picked({ kind: 'entities', entityIds: ['scene-1-kit', 'amara'] })).toEqual({ kind: 'entity', entityId: 'amara' });
    const { store } = studio(null);
    expect(layoutMarkToolSelection(store.getState())).toBeNull();
    // Put down by the key, the selection is left as it is.
    const group = studio({ kind: 'entities', entityIds: ['kenji', 'amara'] });
    group.store.setState({ tool: { kind: 'mark' } });
    runLayoutStudioEdit({ store: group.store, controller: group.controller }, { kind: 'toggleMarkTool' });
    expect(group.store.getState()).toMatchObject({ tool: null, selection: { kind: 'entities', entityIds: ['kenji', 'amara'] } });
  });

  it('keeps a move of something else out of the copy\'s step when the copy was kept where it stood', () => {
    // Review of 1175: the hold kept with no movement left the join waiting, and a drag of Amara
    // was folded into "Duplicated": one Undo took both back and none took the drag alone.
    const { store, controller, modal } = studio({ kind: 'entity', entityId: 'kenji' });
    const before = store.getState().doc;
    runLayoutStudioEdit({ store, controller, modal }, { kind: 'duplicateAndHold' });
    // Kept where it began: the view reports a move of nothing.
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'man-1', dx: 0, dy: 0, dz: 0, dRotationY: 0 }] });
    const copied = store.getState().doc;
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'amara', dx: 3, dy: 0, dz: 0, dRotationY: 0 }] });
    controller.undo();
    expect(store.getState().doc).toBe(copied);
    controller.undo();
    expect(store.getState().doc).toBe(before);

    // And with no report at all from the hold, a move of somebody else still does not join.
    runLayoutStudioEdit({ store, controller, modal }, { kind: 'duplicateAndHold' });
    const again = store.getState().doc;
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'amara', dx: 3, dy: 0, dz: 0, dRotationY: 0 }] });
    controller.undo();
    expect(store.getState().doc).toBe(again);
  });

  it('steps the copy aside where nothing could take hold of it', () => {
    const { store, controller, modal, held, entity } = studio({ kind: 'entity', entityId: 'kenji' });
    held.takes = false;
    const before = sceneOf(store.getState())!.entities.length;
    runLayoutStudioEdit({ store, controller, modal }, { kind: 'duplicateAndHold' });
    expect(sceneOf(store.getState())!.entities).toHaveLength(before + 1);
    expect(entity('man-1').transform.position.x).toBeCloseTo(entity('kenji').transform.position.x + 0.8, 6);
    expect(store.getState().selection).toEqual({ kind: 'entity', entityId: 'man-1' });
  });

  it('holds nothing on Shift+D with nothing to copy', () => {
    const { store, controller, modal, begun } = studio();
    runLayoutStudioEdit({ store, controller, modal }, { kind: 'duplicateAndHold' });
    expect(begun).toEqual([]);
    expect(store.getState().notice).toMatchObject({ tone: 'refused' });
  });

  it('looks from a side and fits the selection in the free view, leaving the camera view first', () => {
    const { store, controller, view } = studio({ kind: 'entity', entityId: 'kenji' });
    store.setState({ lookThrough: true });
    runLayoutStudioEdit({ store, controller }, { kind: 'view', side: 'top' });
    expect(view.viewFrom).toHaveBeenCalledWith('top');
    expect(store.getState().lookThrough).toBe(false);
    runLayoutStudioEdit({ store, controller }, { kind: 'frame' });
    expect(view.frameSelection).toHaveBeenCalledTimes(1);
    // Neither is an edit: nothing to undo, nothing to save.
    expect(store.getState()).toMatchObject({ canUndo: false, saveState: 'local' });
  });

  it('adds a mark at the playhead on I, as the panel\'s button does', () => {
    const { store, controller } = studio({ kind: 'entity', entityId: 'kenji' });
    store.setState({ time: 2 });
    runLayoutStudioEdit({ store, controller }, { kind: 'insertKey' });
    const marks = takeOf(store.getState())!.tracks.find((track) => track.entityId === 'kenji')?.marks ?? [];
    // A first mark pins where the subject starts as well, as the panel's button has it.
    expect(marks.map((mark) => mark.time)).toContain(2);
  });

  it('puts the selection out of sight and lets it go, or the rest, and brings everything back', () => {
    const { store, controller } = studio({ kind: 'entity', entityId: 'kenji' });
    runLayoutStudioEdit({ store, controller }, { kind: 'hide', what: 'selected' });
    expect(store.getState()).toMatchObject({ hidden: ['kenji'], selection: null });
    expect(store.getState().notice?.text).toBe('Hidden in the free view. The camera still sees it.');
    // Not an edit: the layout is as it was.
    expect(store.getState()).toMatchObject({ canUndo: false, saveState: 'local' });

    // A selects what is there to see.
    runLayoutStudioEdit({ store, controller }, { kind: 'select', what: 'all' });
    expect(store.getState().selection).toEqual({ kind: 'entities', entityIds: ['amara', 'car'] });

    // Shift+H: everything but the selection and the set, and the selection stays.
    store.setState({ hidden: [], selection: { kind: 'entity', entityId: 'amara' } });
    runLayoutStudioEdit({ store, controller }, { kind: 'hide', what: 'others' });
    expect(store.getState()).toMatchObject({ hidden: ['kenji', 'car'], selection: { kind: 'entity', entityId: 'amara' } });
    expect(store.getState().notice?.text).toBe('2 things hidden in the free view. The camera still sees them.');

    runLayoutStudioEdit({ store, controller }, { kind: 'hide', what: 'none' });
    expect(store.getState().hidden).toEqual([]);
    expect(store.getState().notice?.text).toBe('Everything is shown again.');
  });

  it('has nothing to hide with nothing selected, with the set alone, or twice over', () => {
    const { store } = studio();
    const state = store.getState();
    expect(layoutHiddenAfter(state, 'selected')).toBeNull();
    expect(layoutHiddenAfter(state, 'others')).toBeNull();
    expect(layoutHiddenAfter(state, 'none')).toBeNull();
    const set = sceneOf(state)!.entities.find((entity) => entity.assetId.startsWith('env.'))!.id;
    expect(layoutHiddenAfter({ ...state, selection: { kind: 'entity', entityId: set } }, 'selected')).toBeNull();
    expect(layoutHiddenAfter({ ...state, hidden: ['kenji'], selection: { kind: 'entity', entityId: 'kenji' } }, 'selected')).toBeNull();
  });

  it('brings a hidden subject back into sight when it is pressed through the camera, where everything is drawn', () => {
    const { store } = studio();
    store.setState({ hidden: ['amara', 'kenji'], lookThrough: true });
    createViewportHost(store).report({ kind: 'picked', target: { kind: 'entity', entityId: 'amara' }, additive: false });
    expect(store.getState()).toMatchObject({ selection: { kind: 'entity', entityId: 'amara' }, hidden: ['kenji'] });
    // A press on nothing, or on a subject in sight, hides and shows nothing.
    const hidden = store.getState().hidden;
    createViewportHost(store).report({ kind: 'picked', target: null, additive: false });
    createViewportHost(store).report({ kind: 'picked', target: { kind: 'entity', entityId: 'car' }, additive: false });
    expect(store.getState().hidden).toBe(hidden);
  });

  it('forgets what was out of sight when another layout is opened', () => {
    const { store, controller } = studio();
    store.setState({ hidden: ['kenji'] });
    controller.replaceDocument(store.getState().doc!, {});
    expect(store.getState().hidden).toEqual([]);
  });

  it("turns and zooms the free view from the keys, and leaves the camera's own view alone", () => {
    const { store, controller, view } = studio();
    runLayoutStudioEdit({ store, controller }, { kind: 'orbit', azimuth: 15, polar: 0 });
    expect(view.orbitBy).toHaveBeenCalledWith(Math.PI / 12, 0);
    runLayoutStudioEdit({ store, controller }, { kind: 'zoom', factor: 0.8 });
    expect(view.zoomBy).toHaveBeenCalledWith(0.8);
    store.setState({ lookThrough: true });
    runLayoutStudioEdit({ store, controller }, { kind: 'orbit', azimuth: 15, polar: 0 });
    runLayoutStudioEdit({ store, controller }, { kind: 'zoom', factor: 0.8 });
    expect(view.orbitBy).toHaveBeenCalledTimes(1);
    expect(view.zoomBy).toHaveBeenCalledTimes(1);
  });

  it('does none of it in Deliver, whose view is the clip', () => {
    const { store, controller, modal, begun, view } = studio({ kind: 'entity', entityId: 'kenji' });
    store.setState({ mode: 'deliver' });
    for (const command of [
      { kind: 'hold', transform: 'size' },
      { kind: 'duplicateAndHold' },
      { kind: 'select', what: 'all' },
      { kind: 'clear', what: 'location' },
      { kind: 'insertKey' },
      { kind: 'view', side: 'top' },
      { kind: 'frame' },
      { kind: 'hide', what: 'selected' },
      { kind: 'orbit', azimuth: 15, polar: 0 },
      { kind: 'zoom', factor: 0.8 },
    ] as const) {
      runLayoutStudioEdit({ store, controller, modal }, command);
    }
    expect(begun).toEqual([]);
    expect(view.viewFrom).not.toHaveBeenCalled();
    expect(store.getState()).toMatchObject({ canUndo: false, selection: { kind: 'entity', entityId: 'kenji' } });
  });
});
