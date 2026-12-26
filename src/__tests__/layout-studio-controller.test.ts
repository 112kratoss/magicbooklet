// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { createLayoutStudioController, nextEntityId, subjectName, type LayoutStudioViewPort } from '@/lib/layout-studio-controller';
import { sceneOf, shotOf, takeOf } from '@/lib/layout-view-host';

import { sampleStudioStore } from './layout-studio-test-support';

const studio = () => {
  const store = sampleStudioStore();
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
  const entity = (id: string) => sceneOf(store.getState())!.entities.find((candidate) => candidate.id === id)!;
  const marks = (id: string) => takeOf(store.getState())!.tracks.find((track) => track.entityId === id)?.marks ?? [];
  return { store, controller, view, entity, marks };
};

describe("the layout studio's controller", () => {
  it('writes a panel edit as one operation batch, one undo step, and marks the layout unsaved', () => {
    const { store, controller, entity } = studio();
    const before = store.getState().doc;
    controller.setLabel('kenji', 'KENJI B');

    const state = store.getState();
    expect(entity('kenji').label?.text).toBe('KENJI B');
    expect(state.doc).not.toBe(before);
    expect(state).toMatchObject({ saveState: 'unsaved', canUndo: true, canRedo: false });
    expect(state.notice).toMatchObject({ text: 'Named KENJI B', tone: 'done' });
    expect(validateLayoutDoc(state.doc)).toEqual([]);

    controller.undo();
    // The very document it was, not a copy that reads the same: the view rebuilds nothing for it.
    expect(store.getState().doc).toBe(before);
    expect(store.getState()).toMatchObject({ canUndo: false, canRedo: true, saveState: 'unsaved' });
    expect(store.getState().notice?.text).toBe('Undid: Named KENJI B');

    controller.redo();
    expect(entity('kenji').label?.text).toBe('KENJI B');
    expect(store.getState().notice?.text).toBe('Redid: Named KENJI B');
  });

  it('refuses a batch whole, says why, and puts back what a drag moved', () => {
    const { store, controller, view } = studio();
    const before = store.getState().doc;
    const applied = controller.commit('Two moves', [
      { op: 'move_entity', entityId: 'kenji', x: 1 },
      { op: 'move_entity', entityId: 'nobody', x: 1 },
    ]);

    expect(applied).toBe(false);
    expect(store.getState().doc).toBe(before);
    expect(store.getState()).toMatchObject({ saveState: 'local', canUndo: false });
    expect(store.getState().notice).toMatchObject({ tone: 'refused' });
    expect(store.getState().notice!.text).toMatch(/^That change can't be made: /);
    expect(view.revertToDocument).toHaveBeenCalledTimes(1);
  });

  it('turns a drag into a move of the transform and of the walk, by the distance dragged', () => {
    const { controller, entity, marks, store } = studio();
    const from = { ...entity('amara').transform.position };
    const walk = marks('amara').map((mark) => ({ ...mark.position }));
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'amara', dx: 1.5, dy: 0, dz: -2, dRotationY: 0 }] });

    expect(entity('amara').transform.position).toMatchObject({ x: from.x + 1.5, z: from.z - 2 });
    marks('amara').forEach((mark, index) => {
      expect(mark.position.x).toBeCloseTo(walk[index].x + 1.5, 6);
      expect(mark.position.z).toBeCloseTo(walk[index].z - 2, 6);
    });
    expect(store.getState().notice?.text).toBe('Moved AMARA');
  });

  it('moves a group in one step, turns by degrees, and leaves the set where it is', () => {
    const { controller, entity, store, view } = studio();
    controller.gesture({
      kind: 'moved',
      moves: [
        { entityId: 'amara', dx: 1, dy: 0, dz: 0, dRotationY: 0 },
        { entityId: 'kenji', dx: 1, dy: 0, dz: 0, dRotationY: Math.PI / 2 },
        { entityId: 'scene-1-kit', dx: 1, dy: 0, dz: 0, dRotationY: 0 },
      ],
    });
    expect(store.getState().notice?.text).toBe('Moved 2 things');
    // KENJI faced 180 degrees: a quarter turn more is -90.
    expect(entity('kenji').transform.rotationY).toBeCloseTo(-Math.PI / 2, 6);
    expect(entity('scene-1-kit').transform.position).toEqual({ x: 0, y: 0, z: 0 });
    controller.undo();
    expect(store.getState().canUndo).toBe(false);

    // A drag of the set alone writes nothing and is put back.
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'scene-1-kit', dx: 1, dy: 0, dz: 0, dRotationY: 0 }] });
    expect(store.getState().canUndo).toBe(false);
    expect(view.revertToDocument).toHaveBeenCalled();
  });

  it('places with an id of its own, selects it, and puts the tool down unless asked to keep it', () => {
    const { controller, store, entity } = studio();
    store.setState({ tool: { kind: 'place', assetId: 'person.child' } });
    controller.gesture({ kind: 'placed', assetId: 'person.child', x: 2, y: 0, z: 3, keepTool: false });

    expect(entity('child-1').transform.position).toMatchObject({ x: 2, z: 3 });
    expect(store.getState().selection).toEqual({ kind: 'entity', entityId: 'child-1' });
    expect(store.getState().tool).toBeNull();
    expect(store.getState().notice?.text).toBe('Added Child');

    store.setState({ tool: { kind: 'place', assetId: 'person.child' } });
    controller.gesture({ kind: 'placed', assetId: 'person.child', x: 4, y: 0, z: 3, keepTool: true });
    expect(entity('child-2')).toBeTruthy();
    expect(store.getState().tool).toEqual({ kind: 'place', assetId: 'person.child' });

    // With no place given, in the middle of the view.
    controller.place('vehicle.sedan');
    expect(entity('sedan-1').transform.position).toMatchObject({ x: 1, z: 2 });
  });

  it('makes one undo step of a slider dragged through many values', () => {
    const { controller, store, entity } = studio();
    const before = store.getState().doc;
    for (const headingDeg of [10, 20, 30, 45]) controller.moveEntity('kenji', { headingDeg }, true);
    controller.endLive();

    expect(entity('kenji').transform.rotationY).toBeCloseTo(Math.PI / 4, 6);
    controller.undo();
    expect(store.getState().doc).toBe(before);
    expect(store.getState().canUndo).toBe(false);

    // Two drags are two steps.
    controller.moveEntity('kenji', { headingDeg: 10 }, true);
    controller.endLive();
    controller.moveEntity('kenji', { headingDeg: 20 }, true);
    controller.undo();
    expect(entity('kenji').transform.rotationY).toBeCloseTo(Math.PI / 18, 6);
  });

  it('adds a mark where the subject is at the playhead, and changes and removes it by its id', () => {
    const { controller, store, marks } = studio();
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' }, time: 2 });
    controller.addMarkHere();
    // A subject's first mark brings its start with it: where it stands at 0 s.
    expect(marks('kenji').map((mark) => mark.time)).toEqual([0, 2]);
    const added = marks('kenji')[1];
    expect(added).toMatchObject({ time: 2, gait: 'walk' });
    expect(added.position).toMatchObject({ x: 5.6, z: -1 });

    controller.updateMark('kenji', added.id, { time: 3, gait: 'run' });
    expect(marks('kenji')[1]).toMatchObject({ id: added.id, time: 3, gait: 'run' });

    controller.removeMark('kenji', added.id);
    expect(marks('kenji').map((mark) => mark.time)).toEqual([0]);
    // The subject stays selected once its mark is gone.
    expect(store.getState().selection).toEqual({ kind: 'entity', entityId: 'kenji' });
  });

  it('drops a mark at the frame under the playhead', () => {
    const { controller, marks } = studio();
    controller.gesture({ kind: 'markDropped', entityId: 'kenji', time: 1.01, x: 2, z: 2 });
    // 24 frames a second: 1.01 s is frame 24.
    expect(marks('kenji').map((mark) => mark.time)).toEqual([0, 1]);
  });

  it('removes and duplicates what is selected, and says so when nothing is', () => {
    const { controller, store, entity } = studio();
    controller.removeSelected();
    expect(store.getState().notice).toMatchObject({ text: 'Select something first.', tone: 'refused' });

    store.setState({ selection: { kind: 'entity', entityId: 'car' } });
    controller.duplicateSelected();
    expect(store.getState().selection).toEqual({ kind: 'entity', entityId: 'sedan-1' });
    expect(entity('sedan-1').assetId).toBe('vehicle.sedan');

    store.setState({ selection: { kind: 'entities', entityIds: ['scene-1-kit', 'car', 'sedan-1'] } });
    controller.removeSelected();
    const left = sceneOf(store.getState())!.entities.map((candidate) => candidate.id);
    // The set is not a thing in the scene to be removed with the rest.
    expect(left).toEqual(['scene-1-kit', 'amara', 'kenji']);
    expect(store.getState().selection).toBeNull();
    expect(store.getState().notice?.text).toBe('Removed 2 things');
  });

  it('takes a lamp off whatever it is on, however high that stands', () => {
    const { controller, store } = studio();
    const lamp = () => sceneOf(store.getState())!.environment.lamps![0]!;
    controller.moveEntity('car', { x: 499, y: 60, z: -499 });
    controller.addLamp();
    controller.putLampOn(lamp().id, 'car');
    expect(lamp().on).toBe('car');
    controller.putLampOn(lamp().id, null);
    expect(store.getState().notice?.tone).toBe('done');
    // As near to where it was as a lamp by itself can stand.
    expect(lamp()).not.toHaveProperty('on');
    expect(lamp().y).toBe(20);
    expect(Math.abs(lamp().x)).toBeLessThanOrEqual(500);
    expect(Math.abs(lamp().z)).toBeLessThanOrEqual(500);
  });

  it('takes out what happens in the shot, and Undo brings it back', () => {
    const { controller, store } = studio();
    controller.setShot({ notes: 'Amara crosses to Kenji' });
    expect(controller.setShot({ notes: null })).toBe(true);
    expect(shotOf(store.getState())).not.toHaveProperty('notes');
    controller.undo();
    expect(shotOf(store.getState())!.notes).toBe('Amara crosses to Kenji');
  });

  it('says so when lines and lamps go with what was removed, and Undo brings them back', () => {
    const { controller, store } = studio();
    const { sceneId, shotId } = store.getState();
    const line = (cueId: string, by: string, atS: number) => ({ cueId, kind: 'line' as const, by, atS, text: 'Wait for me!' });
    controller.commit('Lines and a lamp', [
      { op: 'set_cues', shotId: shotId!, cues: [line('l1', 'amara', 1), line('l2', 'amara', 3), line('l3', 'kenji', 5)] },
      { op: 'set_light', sceneId: sceneId!, lamps: [{ lampId: 'torch', on: 'amara', x: 0, y: 1, z: -1 }, { lampId: 'door', x: 4, y: 2, z: 0 }] },
    ]);
    const held = store.getState().doc;

    store.setState({ selection: { kind: 'entity', entityId: 'amara' } });
    controller.removeSelected();
    expect(store.getState().notice?.text).toBe('Removed AMARA, with 2 lines they say and 1 lamp on them');
    expect(shotOf(store.getState())!.cues?.map((cue) => cue.id)).toEqual(['l3']);
    expect(sceneOf(store.getState())!.environment.lamps?.map((lamp) => lamp.id)).toEqual(['door']);

    store.setState({ selection: { kind: 'entities', entityIds: ['kenji', 'car'] } });
    controller.removeSelected();
    expect(store.getState().notice?.text).toBe('Removed 2 things, with 1 line they say');

    controller.undo();
    controller.undo();
    expect(store.getState().doc).toBe(held);
  });

  it('changes the shot, the lens and the framing, and applies the engine presets', () => {
    const { controller, store } = studio();
    controller.setShot({ durationS: 9 });
    expect(shotOf(store.getState())!.duration).toBe(9);
    // A shot is not cut shorter than what happens in it: the layout's rules say so, in their words.
    controller.setShot({ durationS: 5 });
    expect(shotOf(store.getState())!.duration).toBe(9);
    expect(store.getState().notice).toMatchObject({ tone: 'refused' });
    expect(store.getState().notice!.text).toContain('marks run to 7 s');
    controller.setShot({ aspect: '9:16' });
    expect(shotOf(store.getState())!.aspect).toBe('9:16');

    controller.setLens(50);
    expect(shotOf(store.getState())!.camera.marks.every((mark) => mark.focalLength === 50)).toBe(true);

    controller.frameSubject('MS');
    expect(store.getState().notice?.text).toBe('Framed AMARA: Medium');

    store.setState({ selection: { kind: 'entity', entityId: 'car' } });
    controller.applyMotion('wave', 'Wave');
    expect(store.getState().notice).toMatchObject({ text: 'Select a person first.', tone: 'refused' });

    store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    controller.applyCameraMove('slow-push-in', 'Slow push in');
    expect(store.getState().notice?.text).toBe('Camera move: Slow push in');
    expect(validateLayoutDoc(store.getState().doc)).toEqual([]);
  });

  it('keys the camera where the view is, and moves the key in force when its body is dragged', () => {
    const { controller, store } = studio();
    const keys = () => shotOf(store.getState())!.camera.marks;
    const count = keys().length;
    store.setState({ time: 3 });
    controller.setCameraHere();
    expect(keys()).toHaveLength(count + 1);
    const added = keys().find((key) => key.time === 3)!;
    expect(added.position).toMatchObject({ x: 3, y: 1.6, z: 4 });
    expect(added.pan).toBeCloseTo(Math.PI / 2, 6);

    controller.gesture({ kind: 'cameraMoved', time: 3, x: 9, y: 2, z: 9, pan: 0, tilt: 0, roll: 0 });
    expect(keys()).toHaveLength(count + 1);
    expect(keys().find((key) => key.id === added.id)!.position).toMatchObject({ x: 9, y: 2, z: 9 });
  });

  it('starts over on a loaded document with an empty history', () => {
    const { controller, store } = studio();
    controller.setLabel('kenji', 'K');
    const loaded = store.getState().doc!;
    controller.replaceDocument(loaded, { saveState: 'saved', docVersion: 4 });
    expect(store.getState()).toMatchObject({ canUndo: false, canRedo: false, saveState: 'saved', docVersion: 4, selection: null });
  });

  it('keeps a layout that waits on a newer copy waiting while it is edited', () => {
    const { controller, store } = studio();
    store.setState({ saveState: 'conflict' });
    controller.setLabel('kenji', 'K');
    expect(store.getState().saveState).toBe('conflict');
  });
});

describe('the selection after an undo or a redo', () => {
  it('lets go of a subject that an undo took out of the scene', () => {
    const { store, controller, entity } = studio();
    controller.place('person.woman');
    const placed = (store.getState().selection as { kind: 'entity'; entityId: string }).entityId;
    expect(entity(placed)).toBeTruthy();

    controller.undo();
    // What was selected is no longer in the layout: nothing is selected, and no panel acts on a ghost.
    expect(store.getState().selection).toBeNull();
    controller.addMarkHere();
    expect(store.getState().notice).toMatchObject({ text: 'Select something first.', tone: 'refused' });
    controller.removeSelected();
    expect(store.getState().notice?.text).toBe('Select something first.');

    // Redo brings the subject back; the selection is not conjured back with it.
    controller.redo();
    expect(entity(placed)).toBeTruthy();
    expect(store.getState().selection).toBeNull();
  });

  it('keeps the rest of a group, and falls back from a mark that is gone to its subject', () => {
    const { store, controller, marks } = studio();
    controller.place('person.man');
    const placed = (store.getState().selection as { kind: 'entity'; entityId: string }).entityId;
    store.setState({ selection: { kind: 'entities', entityIds: ['kenji', placed, 'amara'] } });
    controller.undo();
    expect(store.getState().selection).toEqual({ kind: 'entities', entityIds: ['kenji', 'amara'] });

    // One left of a group is one subject selected.
    controller.redo();
    store.setState({ selection: { kind: 'entities', entityIds: ['kenji', placed] } });
    controller.undo();
    expect(store.getState().selection).toEqual({ kind: 'entity', entityId: 'kenji' });

    // A mark added and undone: its subject stays selected, the mark does not.
    store.setState({ selection: { kind: 'entity', entityId: 'amara' }, time: 2 });
    const before = marks('amara').length;
    controller.addMarkHere();
    const added = marks('amara').find((mark) => Math.abs(mark.time - 2) < 1e-6)!;
    expect(marks('amara')).toHaveLength(before + 1);
    store.setState({ selection: { kind: 'mark', entityId: 'amara', markId: added.id } });
    controller.undo();
    expect(store.getState().selection).toEqual({ kind: 'entity', entityId: 'amara' });
  });

  it('keeps a selection that is still there, as the very object it was', () => {
    const { store, controller } = studio();
    const selection = { kind: 'entity', entityId: 'amara' } as const;
    store.setState({ selection });
    controller.setLabel('kenji', 'K');
    controller.undo();
    expect(store.getState().selection).toBe(selection);
    store.setState({ selection: { kind: 'camera' } });
    controller.redo();
    expect(store.getState().selection).toEqual({ kind: 'camera' });
  });
});

describe('the lens', () => {
  it('keys the camera with the lens that was chosen when the shot has no key yet', () => {
    const { store, controller, view } = studio();
    const open = shotOf(store.getState())!;
    // A shot with no camera keys.
    for (const key of [...open.camera.marks]) {
      store.setState({ selection: { kind: 'mark', entityId: 'camera', markId: key.id } });
      controller.removeSelected();
    }
    expect(shotOf(store.getState())!.camera.marks).toEqual([]);

    controller.setLens(85);
    const keys = shotOf(store.getState())!.camera.marks;
    expect(keys).toHaveLength(1);
    // Where the view is, at the lens asked for: not the free view's own 35 mm.
    expect(keys[0]).toMatchObject({ focalLength: 85, position: { x: 3, z: 4 } });
    expect(view.viewPose().focalLength).toBe(35);
    expect(store.getState().notice?.text).toBe('Lens 85 mm');
  });

  it('says so when there is no view to take the camera’s place from', () => {
    const { store, controller } = studio();
    const open = shotOf(store.getState())!;
    for (const key of [...open.camera.marks]) {
      store.setState({ selection: { kind: 'mark', entityId: 'camera', markId: key.id } });
      controller.removeSelected();
    }
    controller.attachView(null);
    const before = store.getState().doc;
    controller.setLens(85);
    expect(store.getState().doc).toBe(before);
    expect(store.getState().notice).toMatchObject({ text: 'The 3D view is not running, so the camera has no place to be put.', tone: 'refused' });
    controller.setCameraHere();
    expect(store.getState().notice?.tone).toBe('refused');
    expect(store.getState().doc).toBe(before);
  });
});

describe('an edit that changes nothing', () => {
  it('is no undo step and no save', () => {
    const { store, controller, entity } = studio();
    const before = store.getState();
    // The colour and the name it already has.
    controller.setLabel('kenji', entity('kenji').label!.text);
    expect(store.getState().doc).toBe(before.doc);
    expect(store.getState()).toMatchObject({ saveState: before.saveState, canUndo: false });

    // After a real edit, the same edit again adds nothing to undo.
    controller.setLabel('kenji', 'K');
    const once = store.getState().doc;
    controller.setLabel('kenji', 'K');
    expect(store.getState().doc).toBe(once);
    controller.undo();
    expect(store.getState().canUndo).toBe(false);
  });

  it('leaves a slider that comes back to where it was with nothing to undo beyond its one step', () => {
    const { store, controller } = studio();
    const start = store.getState().doc;
    controller.moveEntity('kenji', { headingDeg: 40 }, true);
    controller.moveEntity('kenji', { headingDeg: 40 }, true);
    const moved = store.getState().doc;
    expect(moved).not.toBe(start);
    controller.endLive();
    controller.undo();
    expect(store.getState().doc).toBe(start);
    expect(store.getState().canUndo).toBe(false);
  });
});

describe('ids and names the controller gives', () => {
  it('numbers a new entity after the ones of its kind, in the id rule', () => {
    const doc = sampleStudioStore().getState().doc!;
    expect(nextEntityId(doc, 'person.woman')).toBe('woman-1');
    expect(nextEntityId(doc, 'vehicle.sedan')).toBe('sedan-1');
    expect(nextEntityId(doc, 'prop.2x4')).toMatch(/^[a-z][a-z0-9-]*-1$/);
  });

  it('calls a subject by its label, else by the name it was placed under', () => {
    const scene = sceneOf(sampleStudioStore().getState());
    expect(subjectName(scene, 'amara')).toBe('AMARA');
    expect(subjectName(scene, 'car')).toBe('Sedan');
  });
});

describe("the controller's part in a held transform and its keys", () => {
  it('writes a held size as the subject\'s own, held to the layout\'s limits, and calls it a resize', () => {
    const { store, controller, entity } = studio();
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'kenji', dx: 0, dy: 0, dz: 0, dRotationY: 0, scale: 1.5 }] });
    expect(entity('kenji').transform.scale).toBe(1.5);
    expect(store.getState().notice?.text).toBe('Resized KENJI');
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'kenji', dx: 0, dy: 0, dz: 0, dRotationY: 0, scale: 100 }] });
    expect(entity('kenji').transform.scale).toBe(100);
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'kenji', dx: 0, dy: 0, dz: 0, dRotationY: 0, scale: 0.0001 }] });
    expect(entity('kenji').transform.scale).toBe(0.02);
  });

  it('writes one side of a shape in metres, copies a shape at its size, and gives it its own size back', () => {
    const { store, controller, entity } = studio();
    controller.gesture({ kind: 'placed', assetId: 'prim.wall', x: 0, y: 0, z: 0, keepTool: false });
    const wall = (store.getState().selection as { kind: 'entity'; entityId: string }).entityId;
    controller.gesture({ kind: 'moved', moves: [{ entityId: wall, dx: 0, dy: 0, dz: 0, dRotationY: 0, scale: 10, sizeAxis: 'x' }] });
    expect(entity(wall).params).toEqual({ sizeX: 30, sizeY: 2.7, sizeZ: 0.15 });
    controller.gesture({ kind: 'moved', moves: [{ entityId: wall, dx: 0, dy: 0, dz: 0, dRotationY: 0, scale: 2 }] });
    controller.moveEntity(wall, { size: { y: 12 } });
    expect(entity(wall)).toMatchObject({ params: { sizeX: 60, sizeY: 12, sizeZ: 0.3 }, transform: { scale: 1 } });
    expect(controller.duplicateSelected()).toBe(true);
    const copy = (store.getState().selection as { kind: 'entity'; entityId: string }).entityId;
    expect(entity(copy).params).toEqual(entity(wall).params);
    controller.clearTransform('size');
    expect(entity(copy)).toMatchObject({ params: { sizeX: 3, sizeY: 2.7, sizeZ: 0.15 }, transform: { scale: 1 } });
    controller.moveEntity('kenji', { heightM: 89 });
    expect(entity('kenji').transform.scale).toBeCloseTo(50, 6);
    expect(store.getState().notice?.text).toBe('Resized KENJI');
  });

  it('writes a move, a turn and a size of one hold as one step', () => {
    const { store, controller, entity } = studio();
    const before = store.getState().doc;
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'kenji', dx: 1, dy: 0, dz: -2, dRotationY: Math.PI / 2, scale: 2 }] });
    expect(entity('kenji').transform).toMatchObject({ position: { x: 6.6, z: -3 }, scale: 2 });
    // Whatever else went with it, a hold that sized is a resize.
    expect(store.getState().notice?.text).toBe('Resized KENJI');
    controller.undo();
    expect(store.getState().doc).toBe(before);
  });

  it('says a size of several is a resize of several, and a size of 1 is no change', () => {
    const { store, controller, view } = studio();
    controller.gesture({
      kind: 'moved',
      moves: [
        { entityId: 'kenji', dx: 0, dy: 0, dz: 0, dRotationY: 0, scale: 2 },
        { entityId: 'amara', dx: 0, dy: 0, dz: 0, dRotationY: 0, scale: 2 },
      ],
    });
    expect(store.getState().notice?.text).toBe('Resized 2 things');
    const doc = store.getState().doc;
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'kenji', dx: 0, dy: 0, dz: 0, dRotationY: 0, scale: 1 }] });
    expect(store.getState().doc).toBe(doc);
    expect(view.revertToDocument).toHaveBeenCalled();
  });

  it('calls a sized group a resize, though its other members were moved about its anchor as well', () => {
    const { store, controller } = studio();
    controller.gesture({
      kind: 'moved',
      moves: [
        { entityId: 'kenji', dx: 0, dy: 0, dz: 0, dRotationY: 0, scale: 2 },
        { entityId: 'amara', dx: -0.8, dy: 0, dz: 9, dRotationY: 0, scale: 2 },
      ],
    });
    expect(store.getState().notice?.text).toBe('Resized 2 things');
  });

  it('puts the view back where a held size could not be written, so no clip is drawn of a size the layout does not hold', () => {
    const { store, controller, view, entity } = studio();
    store.setState({ assistantBusy: true });
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'kenji', dx: 0, dy: 0, dz: 0, dRotationY: 0, scale: 2 }] });
    expect(entity('kenji').transform.scale).toBe(1);
    expect(store.getState().notice).toMatchObject({ tone: 'refused' });
    expect(view.revertToDocument).toHaveBeenCalledTimes(1);
  });

  it('forgets a hidden subject that an undo took out of the layout, so the next of its kind is not born out of sight', () => {
    const { store, controller } = studio();
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    controller.duplicateSelected();
    store.setState({ hidden: ['man-1', 'amara'], selection: null });
    controller.undo();
    // The copy is gone and its id with it; a subject that is still there stays out of sight.
    expect(store.getState().hidden).toEqual(['amara']);
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    controller.duplicateSelected();
    expect(store.getState().selection).toEqual({ kind: 'entity', entityId: 'man-1' });
    expect(store.getState().hidden).toEqual(['amara']);
    // An edit that removes nothing leaves the list the very one it was.
    const hidden = store.getState().hidden;
    controller.setLabel('kenji', 'K');
    expect(store.getState().hidden).toBe(hidden);
  });

  it("forgets it for a document somebody else made that no longer holds the subject", () => {
    const { store, controller } = studio();
    store.setState({ hidden: ['kenji', 'amara'] });
    const without = structuredClone(store.getState().doc!);
    without.scenes[0].entities = without.scenes[0].entities.filter((candidate) => candidate.id !== 'kenji');
    controller.takeDocument(without, 'Updated', {});
    expect(store.getState().hidden).toEqual(['amara']);
  });

  it("keys the camera where it is on I, not where the view is, and leaves a moment that has a key alone", () => {
    const { store, controller } = studio();
    store.setState({ selection: { kind: 'camera' }, time: 1 });
    const keys = () => shotOf(store.getState())!.camera.marks;
    const before = keys().length;
    controller.insertKey();
    expect(store.getState().notice?.text).toBe('Added a camera key');
    expect(keys()).toHaveLength(before + 1);
    const added = keys().find((key) => Math.abs(key.time - 1) < 1e-6)!;
    // The fake view stands at (3, 1.6, 4): a key put "where this view is" would be there.
    expect([added.position.x, added.position.z]).not.toEqual([3, 4]);
    // The shot plays as it did: the key is of the camera's own place at that moment.
    controller.undo();
    const was = new ShotEvaluator(sceneOf(store.getState())!, shotOf(store.getState())!).evaluate(1).camera.position;
    controller.redo();
    expect(added.position.x).toBeCloseTo(was.x, 4);
    expect(added.position.y).toBeCloseTo(was.y, 4);
    expect(added.position.z).toBeCloseTo(was.z, 4);

    const doc = store.getState().doc;
    controller.insertKey();
    expect(store.getState().doc).toBe(doc);
    expect(store.getState().notice).toMatchObject({ text: 'The camera has a key at this moment already.', tone: 'refused' });
  });

  it('leaves a mark that stands at the playhead as it is: its wait and the way there are not lost to a plain walk', () => {
    const { store, controller, marks } = studio();
    store.setState({ selection: { kind: 'entity', entityId: 'car' }, time: 0 });
    const before = marks('car');
    expect(before[0].hold).toBeGreaterThan(0);
    for (const add of [() => controller.insertKey(), () => controller.addMarkHere()]) {
      add();
      expect(marks('car')).toEqual(before);
      expect(store.getState().notice).toMatchObject({ text: 'Sedan has a mark at this moment already.', tone: 'refused' });
    }
    // Between two marks it adds one.
    store.setState({ time: 2 });
    controller.insertKey();
    expect(marks('car')).toHaveLength(before.length + 1);
  });

  it('moves a vehicle and its rider together once: the rider is not carried on a second time', () => {
    const { store, controller, entity } = studio();
    expect(controller.commit('Seated', [{ op: 'attach_entity', entityId: 'kenji', parentId: 'car' }])).toBe(true);
    const seat = entity('kenji').attachedLocal;
    const carWas = entity('car').transform.position.x;
    // The rider first, as a selection made in the scene's own order has them.
    controller.gesture({
      kind: 'moved',
      moves: [
        { entityId: 'kenji', dx: 2, dy: 0, dz: 0, dRotationY: 0 },
        { entityId: 'car', dx: 2, dy: 0, dz: 0, dRotationY: 0 },
      ],
    });
    expect(entity('car').transform.position.x).toBeCloseTo(carWas + 2, 6);
    expect(entity('kenji').attachedLocal).toEqual(seat);
    // The vehicle's move is the whole of it: what rides it is carried, not moved.
    expect(store.getState().notice?.text).toBe('Moved Sedan');
  });

  it('keeps a rider in its seat when its vehicle has been somewhere without it first', () => {
    const { controller, entity } = studio();
    controller.commit('Seated', [{ op: 'attach_entity', entityId: 'kenji', parentId: 'car' }]);
    const seat = entity('kenji').attachedLocal;
    // The car alone, which leaves the rider's own stored place behind.
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'car', dx: 2, dy: 0, dz: 0, dRotationY: 0 }] });
    expect(entity('kenji').attachedLocal).toEqual(seat);
    // Then the two together, in either order.
    for (const moves of [
      [
        { entityId: 'car', dx: 1, dy: 0, dz: 0, dRotationY: 0 },
        { entityId: 'kenji', dx: 1, dy: 0, dz: 0, dRotationY: 0 },
      ],
      [
        { entityId: 'kenji', dx: 0, dy: 0, dz: 3, dRotationY: 0.5 },
        { entityId: 'car', dx: 0, dy: 0, dz: 3, dRotationY: 0.5 },
      ],
    ]) {
      controller.gesture({ kind: 'moved', moves });
      expect(entity('kenji').attachedLocal).toEqual(seat);
    }
  });

  it('drags a rider from where it is drawn when its vehicle has been somewhere without it', () => {
    const { controller, entity } = studio();
    controller.commit('Seated', [{ op: 'attach_entity', entityId: 'kenji', parentId: 'car' }]);
    const seat = entity('kenji').attachedLocal!;
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'car', dx: 5, dy: 0, dz: 0, dRotationY: 0 }] });
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'kenji', dx: 0, dy: 1, dz: 0, dRotationY: 0 }] });
    expect(entity('kenji').attachedLocal!.x).toBeCloseTo(seat.x, 3);
    expect(entity('kenji').attachedLocal!.z).toBeCloseTo(seat.z, 3);
    expect(entity('kenji').attachedLocal!.y).toBeCloseTo(seat.y + 1, 3);
  });

  it('moves a rider that has marks of its own with the vehicle it was dragged with', () => {
    // Check of the gap fixes (R5): every rider of a dragged vehicle was left out as carried. One
    // with marks is at its marks, which the vehicle does not carry: it followed the hand and
    // went back when the hand let go.
    const { store, controller, entity, marks } = studio();
    controller.commit('Seated', [{ op: 'attach_entity', entityId: 'kenji', parentId: 'car' }]);
    const at = entity('kenji').transform.position;
    const walked = controller.commit('Marked', [
      {
        op: 'set_marks',
        shotId: store.getState().shotId!,
        entityId: 'kenji',
        marks: [
          { time: 0, x: at.x, z: at.z, gait: 'stand' },
          { time: 2, x: at.x + 1, z: at.z, gait: 'walk' },
        ],
      },
    ]);
    expect(walked).toBe(true);
    expect(marks('kenji').length).toBe(2);
    const before = marks('kenji').map((mark) => mark.position.x);
    const carWas = entity('car').transform.position.x;
    const seat = entity('kenji').attachedLocal;
    controller.gesture({
      kind: 'moved',
      moves: [
        { entityId: 'car', dx: 3, dy: 0, dz: 0, dRotationY: 0 },
        { entityId: 'kenji', dx: 3, dy: 0, dz: 0, dRotationY: 0 },
      ],
    });
    expect(entity('car').transform.position.x).toBeCloseTo(carWas + 3, 6);
    marks('kenji').forEach((mark, i) => expect(mark.position.x).toBeCloseTo(before[i]! + 3, 6));
    // His seat on the car is as it was: the car went the same three metres under it.
    expect(entity('kenji').attachedLocal).toEqual(seat);
  });

  it('moves a rider by as far as the hand moved it, once its vehicle has been somewhere without it', () => {
    const { store, controller, entity } = studio();
    controller.commit('Seated', [{ op: 'attach_entity', entityId: 'kenji', parentId: 'car' }]);
    const seat = entity('kenji').attachedLocal!;
    const carHeading = entity('car').transform.rotationY;
    const alongSeat = (dx: number, dz: number) => ({ x: dx * Math.cos(carHeading) - dz * Math.sin(carHeading), z: dx * Math.sin(carHeading) + dz * Math.cos(carHeading) });
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'car', dx: 6, dy: 0, dz: 0, dRotationY: 0 }] });
    // The rider alone, 0.3 m: its seat moves 0.3 m. Written from the place it was stored at
    // before the car left, it was seated 6 m behind the car.
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'kenji', dx: 0.3, dy: 0, dz: 0, dRotationY: 0 }] });
    expect(entity('kenji').attachedLocal!.x - seat.x).toBeCloseTo(alongSeat(0.3, 0).x, 6);
    expect(entity('kenji').attachedLocal!.z - seat.z).toBeCloseTo(alongSeat(0.3, 0).z, 6);

    // And in a layout stored with its rider left behind, which no edit has put right yet.
    const stale = JSON.parse(JSON.stringify(store.getState().doc)) as NonNullable<ReturnType<typeof store.getState>['doc']>;
    const car = stale.scenes[0]!.entities.find((candidate) => candidate.id === 'car')!;
    car.transform.position.x += 9;
    store.setState({ doc: stale });
    const left = entity('kenji').attachedLocal!;
    controller.gesture({ kind: 'moved', moves: [{ entityId: 'kenji', dx: 0.2, dy: 0, dz: 0, dRotationY: 0 }] });
    expect(entity('kenji').attachedLocal!.x - left.x).toBeCloseTo(alongSeat(0.2, 0).x, 6);
    expect(entity('kenji').attachedLocal!.z - left.z).toBeCloseTo(alongSeat(0.2, 0).z, 6);
  });

  it('takes no step back or on while the gizmo is held: what the hand holds is not changed under it', () => {
    const { store, controller, view, entity } = studio();
    controller.moveEntity('kenji', { x: 1 });
    controller.moveEntity('kenji', { x: 2 });
    controller.undo();
    expect(entity('kenji').transform.position.x).toBe(1);
    const held = store.getState();

    // The button is down on the gizmo. Undone then, the drag's distance was written onto the
    // layout as it was before the step, and the step was lost to Redo.
    Object.assign(view, { gizmoHeld: true });
    controller.undo();
    // And says why, as every other refusal does: a key that does nothing reads as broken.
    expect(store.getState().notice).toMatchObject({ text: 'Let go of what you are dragging first.', tone: 'refused' });
    controller.redo();
    expect(store.getState().notice).toMatchObject({ text: 'Let go of what you are dragging first.', tone: 'refused' });
    expect(store.getState().doc).toBe(held.doc);
    expect(store.getState()).toMatchObject({ canUndo: true, canRedo: true });

    // Let go, both work again.
    Object.assign(view, { gizmoHeld: false });
    controller.redo();
    expect(entity('kenji').transform.position.x).toBe(2);
    controller.undo();
    controller.undo();
    expect(entity('kenji').transform.position.x).toBe(5.6);
  });

  it('makes no other change while the gizmo is held either, and says it is held', () => {
    const { store, controller, view, entity } = studio();
    controller.moveEntity('kenji', { x: 1 });
    const held = store.getState().doc;
    Object.assign(view, { gizmoHeld: true });
    // Alt+G under a drag put the subject back at the origin, and the drag's distance was then
    // written from there when the hand let go.
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    controller.clearTransform('location');
    expect(controller.setLabel('kenji', 'K')).toBeUndefined();
    expect(store.getState().doc).toBe(held);
    expect(store.getState().notice).toMatchObject({ text: 'Let go of what you are dragging first.', tone: 'refused' });
    expect(controller.gizmoHeld).toBe(true);

    Object.assign(view, { gizmoHeld: false });
    expect(controller.gizmoHeld).toBe(false);
    controller.clearTransform('location');
    expect(entity('kenji').transform.position.x).toBe(0);
  });

  it('copies a rider left behind in an older layout from where it sits', () => {
    const { store, controller, entity } = studio();
    // A van that stands still: the sample's car drives, and is where its marks have it.
    controller.commit('A van', [{ op: 'add_entity', sceneId: sceneOf(store.getState())!.id, entityId: 'van', assetId: 'vehicle.sedan', x: 0, z: 0 }]);
    controller.commit('Seated', [
      { op: 'move_entity', entityId: 'kenji', x: 0.4, z: 0 },
      { op: 'attach_entity', entityId: 'kenji', parentId: 'van' },
    ]);
    // As the operations left such a layout once: the van's place moved, the rider's stored place not.
    const stale = JSON.parse(JSON.stringify(store.getState().doc)) as NonNullable<ReturnType<typeof store.getState>['doc']>;
    stale.scenes[0]!.entities.find((candidate) => candidate.id === 'van')!.transform.position.x = 9;
    store.setState({ doc: stale, selection: { kind: 'entity', entityId: 'kenji' } });
    expect(entity('kenji').transform.position.x).toBe(0.4);

    expect(controller.duplicateSelected({ inPlace: true })).toBe(true);
    const copyId = (store.getState().selection as { entityId: string }).entityId;
    expect(copyId).not.toBe('kenji');
    expect(entity(copyId).transform.position.x).toBeCloseTo(9.4, 2);
    expect(entity(copyId).transform.position.z).toBeCloseTo(0, 2);
  });

  it('takes the last step back as if it had not been made: nothing is left to redo', () => {
    const { store, controller, entity } = studio();
    const before = store.getState().doc;
    controller.setLabel('kenji', 'K');
    controller.moveEntity('kenji', { x: 1 });
    controller.takeBack();
    expect(entity('kenji')).toMatchObject({ label: { text: 'K' } });
    expect(entity('kenji').transform.position.x).toBe(5.6);
    expect(store.getState()).toMatchObject({ canUndo: true, canRedo: false });
    // The step before it is still there to undo, and to redo.
    controller.undo();
    expect(store.getState().doc).toBe(before);
    expect(store.getState().canRedo).toBe(true);
  });

  it('puts a camera that rides a vehicle where the view is, and where its mark is dropped: in the world, not as far again from the vehicle', () => {
    const { store, controller } = studio();
    const filmed = (time: number) => new ShotEvaluator(sceneOf(store.getState())!, shotOf(store.getState())!).evaluate(time).camera;
    const shotId = shotOf(store.getState())!.id;
    expect(
      controller.commit('Camera', [
        { op: 'move_entity', entityId: 'kenji', headingDeg: 60 },
        { op: 'aim_lock', shotId, subjectId: null },
        { op: 'set_camera_options', shotId, rig: 'carMount', mountEntityId: 'kenji' },
      ]),
    ).toBe(true);

    // The view stands at (3, 1.6, 4), turned a quarter to the left. Written as it came, that was
    // an offset from Kenji: the shot filmed from his place plus it, turned with him.
    store.setState({ time: 2 });
    controller.setCameraHere();
    const here = filmed(2);
    expect(here.position.x).toBeCloseTo(3, 1);
    expect(here.position.y).toBeCloseTo(1.6, 1);
    expect(here.position.z).toBeCloseTo(4, 1);
    expect(Math.sin(here.pan - Math.PI / 2)).toBeCloseTo(0, 1);

    controller.gesture({ kind: 'cameraMarkDropped', time: 4, x: -2, y: 1.6, z: 6, pan: 0.4, tilt: -0.1, focalLength: 35 });
    const dropped = filmed(4);
    expect(dropped.position.x).toBeCloseTo(-2, 1);
    expect(dropped.position.z).toBeCloseTo(6, 1);
    expect(Math.sin(dropped.pan - 0.4)).toBeCloseTo(0, 1);
    expect(dropped.tilt).toBeCloseTo(-0.1, 1);
  });

  it('says so when a framing lets go of the aim a camera move had locked, and keeps following whoever is framed', () => {
    const { store, controller } = studio();
    // The sample's orbit follows Amara.
    const followed = () => shotOf(store.getState())!.camera.trackEntityId;
    expect(followed()).toBe('amara');
    store.setState({ selection: { kind: 'entity', entityId: 'amara' } });
    controller.frameSubject('CU');
    expect(followed()).toBe('amara');
    expect(store.getState().notice?.text).toBe('Framed AMARA: Close-Up');
    // Nothing in the studio shows an aim lock, so the notice says it went.
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    controller.frameSubject('CU');
    expect(followed()).toBeUndefined();
    expect(store.getState().notice?.text).toBe('Framed KENJI: Close-Up. The camera no longer follows AMARA.');
  });

  it('keys a camera on a vehicle from a steep view and under an aim lock: never past straight down, and with the aim the view had', () => {
    const { store, controller, view } = studio();
    const filmed = (time: number) => new ShotEvaluator(sceneOf(store.getState())!, shotOf(store.getState())!).evaluate(time).camera;
    const shotId = shotOf(store.getState())!.id;
    // Mounted on Kenji, turned 60 degrees, and with the sample's aim lock on Amara left ON.
    expect(
      controller.commit('Camera', [
        { op: 'move_entity', entityId: 'kenji', headingDeg: 60 },
        { op: 'set_camera_options', shotId, rig: 'carMount', mountEntityId: 'kenji' },
      ]),
    ).toBe(true);
    expect(shotOf(store.getState())!.camera.trackEntityId).toBeDefined();

    // From straight above. The rig's shake takes the worked-out tilt past -90 at some moments, and
    // the layout turns such a key down: it is held to straight down.
    view.viewPose = () => ({ x: 3, y: 12, z: 4, pan: 0, tilt: -Math.PI / 2, focalLength: 35 });
    for (const time of [0.5, 1, 1.5, 2, 2.5, 3, 3.5]) {
      store.setState({ time });
      controller.setCameraHere();
      expect(store.getState().notice?.tone, `at ${time} s`).not.toBe('refused');
    }

    // Under the lock the stored aim is still the view's own: let go of the lock, and the camera
    // looks where the view looked. Worked out against the lock's aim it was a meaningless one.
    view.viewPose = () => ({ x: 3, y: 1.6, z: 4, pan: Math.PI / 2, tilt: 0, focalLength: 35 });
    store.setState({ time: 5 });
    controller.setCameraHere();
    expect(controller.commit('Aim', [{ op: 'aim_lock', shotId, subjectId: null }])).toBe(true);
    const here = filmed(5);
    expect(here.position.x).toBeCloseTo(3, 1);
    expect(here.position.z).toBeCloseTo(4, 1);
    expect(Math.sin(here.pan - Math.PI / 2)).toBeCloseTo(0, 1);
    expect(here.tilt).toBeCloseTo(0, 1);
  });

  it.each([
    // Kenji stands still, and is turned to 60 degrees below: a mount whose heading has a sine, so
    // a wrong sign in the turn between its frame and the scene's is seen.
    ['on a mount', { rig: 'carMount', mountEntityId: 'kenji' } as const],
    ['on a shaking rig', { rig: 'handheld', rigIntensity: 1 } as const],
  ])("writes a camera %s in its keys' own figures: I leaves the shot as it was, and a move takes the camera as far as the hand did", (_name, options) => {
    const { store, controller } = studio();
    const filmed = (time: number) => new ShotEvaluator(sceneOf(store.getState())!, shotOf(store.getState())!).evaluate(time).camera;
    const shotId = shotOf(store.getState())!.id;
    // The sample's camera is aimed at Amara whatever its keys say. Let go of her, so the aim is the keys'.
    expect(
      controller.commit('Camera', [
        { op: 'move_entity', entityId: 'kenji', headingDeg: 60 },
        { op: 'aim_lock', shotId, subjectId: null },
        { op: 'set_camera_options', shotId, ...options },
      ]),
    ).toBe(true);
    store.setState({ selection: { kind: 'camera' }, time: 2 });
    const before = filmed(2);

    controller.insertKey();
    expect(store.getState().notice?.text).toBe('Added a camera key');
    const keyed = filmed(2);
    expect(keyed.position.x).toBeCloseTo(before.position.x, 3);
    expect(keyed.position.y).toBeCloseTo(before.position.y, 3);
    expect(keyed.position.z).toBeCloseTo(before.position.z, 3);
    expect(keyed.pan).toBeCloseTo(before.pan, 3);
    expect(keyed.tilt).toBeCloseTo(before.tilt, 3);

    // The body, drawn where the shot films from, is moved a metre along x and half a metre along
    // z, and turned 0.3 of a radian.
    controller.gesture({
      kind: 'cameraMoved',
      time: 2,
      x: keyed.position.x + 1,
      y: keyed.position.y,
      z: keyed.position.z + 0.5,
      pan: keyed.pan + 0.3,
      tilt: keyed.tilt,
      roll: keyed.roll,
    });
    expect(store.getState().notice?.text).toBe('Moved the camera');
    const moved = filmed(2);
    expect(moved.position.x).toBeCloseTo(keyed.position.x + 1, 3);
    expect(moved.position.y).toBeCloseTo(keyed.position.y, 3);
    expect(moved.position.z).toBeCloseTo(keyed.position.z + 0.5, 3);
    expect(Math.cos(moved.pan - keyed.pan - 0.3)).toBeCloseTo(1, 5);
    expect(moved.tilt).toBeCloseTo(keyed.tilt, 3);

    // A roll past what a key may hold is turned down, and the view puts the body back.
    const doc = store.getState().doc;
    controller.gesture({ kind: 'cameraMoved', time: 2, x: moved.position.x, y: moved.position.y, z: moved.position.z, pan: moved.pan, tilt: moved.tilt, roll: moved.roll + 2.1 });
    expect(store.getState().doc).toBe(doc);
    expect(store.getState().notice).toMatchObject({ tone: 'refused' });
    expect(validateLayoutDoc(store.getState().doc)).toEqual([]);
  });

  it('duplicates every selected subject, each under an id of its own, and selects the copies', () => {
    const { store, controller, entity } = studio();
    store.setState({ selection: { kind: 'entities', entityIds: ['amara', 'kenji', 'city-street'] } });
    const before = sceneOf(store.getState())!.entities.length;
    expect(controller.duplicateSelected()).toBe(true);
    const scene = sceneOf(store.getState())!;
    // The set is not a subject: a selection that holds it copies the two that are.
    expect(scene.entities).toHaveLength(before + 2);
    expect(store.getState().selection).toEqual({ kind: 'entities', entityIds: ['woman-1', 'man-1'] });
    expect(entity('woman-1').transform.position.x).toBeCloseTo(entity('amara').transform.position.x + 0.8, 6);
    expect(store.getState().notice?.text).toBe('Duplicated 2 things');
    expect(validateLayoutDoc(store.getState().doc)).toEqual([]);
    // One step of undo for the batch.
    controller.undo();
    expect(sceneOf(store.getState())!.entities).toHaveLength(before);
  });

  it('gives two copies of the same kind two ids', () => {
    const { store, controller } = studio();
    controller.duplicateSelected();
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    controller.duplicateSelected();
    store.setState({ selection: { kind: 'entities', entityIds: ['kenji', 'man-1'] } });
    controller.duplicateSelected();
    const ids = sceneOf(store.getState())!.entities.map((entity) => entity.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(nextEntityId(store.getState().doc!, 'person.man', ['man-9'])).not.toBe('man-9');
  });

  it('duplicates a crowd with all it is told, and a built thing with its parts as they are kept and its size', () => {
    const { store, controller, entity } = studio();
    const { sceneId } = store.getState();
    const parts = [{ shape: 'box', size: { x: 3, y: 3, z: 0.1 } }, { shape: 'cylinder', size: { x: 0.4, y: 2, z: 0.4 }, x: 1, turnDeg: { z: 90 }, color: '#ff0000' }] as const;
    controller.commit('Made', [
      { op: 'add_crowd', sceneId: sceneId!, entityId: 'fans', count: 40, arrangement: 'ring', widthM: 12, depthM: 9, doing: 'dance', x: 3, z: -9, headingDeg: 30 },
      { op: 'build_object', sceneId: sceneId!, entityId: 'wall', x: -6, z: -9, parts: [...parts] },
      { op: 'move_entity', entityId: 'wall', heightM: 0.1 },
    ]);
    store.setState({ selection: { kind: 'entities', entityIds: ['fans', 'wall'] } });
    expect(controller.duplicateSelected()).toBe(true);
    const { selection } = store.getState();
    const [crowd, wall] = (selection as { entityIds: string[] }).entityIds.map(entity);
    expect(crowd).toMatchObject({ assetId: 'crowd.people', params: entity('fans').params });
    expect(crowd!.transform.position.x).toBeCloseTo(3.8, 6);
    expect(wall).toMatchObject({ assetId: 'prim.object', params: entity('wall').params, parts: entity('wall').parts });
    expect(wall!.transform.scale).toBe(entity('wall').transform.scale);
    expect(validateLayoutDoc(store.getState().doc)).toEqual([]);
  });

  it('changes a crowd and a stage by what is sent, each in one step, and says what a refusal is about', () => {
    const { store, controller, entity } = studio();
    const { sceneId } = store.getState();
    controller.commit('Made', [{ op: 'add_crowd', sceneId: sceneId!, entityId: 'fans', count: 40, x: 3.123456, z: -9, y: 2, headingDeg: 30, label: 'Fans' }]);
    const was = structuredClone(entity('fans'));
    controller.setCrowd('fans', { doing: 'sit' });
    // Where it is and how it is turned are as they were, to the last figure.
    expect(entity('fans')).toEqual({ ...was, params: { ...was.params, doing: 'sit' } });
    controller.setCrowd('fans', { count: 90 });
    expect(entity('fans').params).toMatchObject({ count: 90, doing: 'sit' });
    controller.undo();
    expect(entity('fans').params).toMatchObject({ count: 40, doing: 'sit' });
    controller.setCrowd('fans', { widthM: 1 });
    expect(store.getState().notice).toMatchObject({ tone: 'refused', text: expect.stringContaining('has room for') });

    controller.setSet('env.room');
    controller.setStage({ widthM: 12 });
    controller.setStage({ surface: 'concrete' });
    const kit = () => sceneOf(store.getState())!.entities.find((candidate) => candidate.assetId === 'env.room')!;
    expect(kit().params).toMatchObject({ widthM: 12, depthM: 8, heightM: 3, surface: 'concrete' });
    controller.setStage({ depthM: 900 });
    expect(store.getState().notice).toMatchObject({ tone: 'refused', text: expect.stringContaining('the depth must be 2 to 200 metres') });
    expect(kit().params).toMatchObject({ depthM: 8 });
  });

  it('puts a subject back to the middle, to facing 0 and to its own size', () => {
    const { store, controller, entity } = studio();
    store.setState({ selection: { kind: 'entity', entityId: 'kenji' } });
    controller.moveEntity('kenji', { scale: 2 });
    controller.clearTransform('location');
    expect(entity('kenji').transform.position).toEqual({ x: 0, y: 0, z: 0 });
    controller.clearTransform('rotation');
    expect(entity('kenji').transform.rotationY).toBe(0);
    controller.clearTransform('size');
    expect(entity('kenji').transform.scale).toBe(1);
    expect(store.getState().notice?.text).toBe('Resized KENJI');
    store.setState({ selection: null });
    controller.clearTransform('location');
    expect(store.getState().notice).toMatchObject({ tone: 'refused' });
  });

  it('sets a height from the panel', () => {
    const { controller, entity } = studio();
    controller.moveEntity('kenji', { y: 1.25 });
    expect(entity('kenji').transform.position.y).toBe(1.25);
  });
});
