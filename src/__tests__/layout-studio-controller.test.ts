// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { createLayoutStudioController, nextEntityId, subjectName, type LayoutStudioViewPort } from '@/lib/layout-studio-controller';
import { sceneOf, shotOf, takeOf } from '@/lib/layout-view-host';

import { sampleStudioStore } from './layout-studio-test-support';

const studio = () => {
  const store = sampleStudioStore();
  const controller = createLayoutStudioController(store);
  const view: LayoutStudioViewPort = {
    revertToDocument: vi.fn(),
    viewCenterOnGround: () => ({ x: 1, z: 2, heading: 0 }),
    viewPose: () => ({ x: 3, y: 1.6, z: 4, pan: Math.PI / 2, tilt: 0, focalLength: 35 }),
    snapSelectionToGround: vi.fn(),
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
