// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { shotsTouchedBy } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import type { LayoutOp } from '@/lib/layout-op-schemas';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

// What the review of the whole feature found in the operations, the framing and the shot report
// (2026-12-24), each as the case that failed before its fix.

const ok = (ops: unknown[], doc: LayoutDoc = createLayoutDoc()): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const person = (entityId: string, x: number, z: number) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.woman', x, z, label: entityId });
const thing = (entityId: string, assetId: string, x: number, z: number) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, label: entityId });
const shotOf = (doc: LayoutDoc, shotId = 'sh1') => doc.scenes[0]!.shots.find((shot) => shot.id === shotId)!;
const problemsOf = (doc: LayoutDoc, kind: string, entityId?: string) =>
  buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind === kind && (entityId === undefined || problem.entityIds?.includes(entityId)));

describe('a framing', () => {
  it('lets go of an aim lock wherever the lock would aim somewhere else than the framing does', () => {
    const orbiting = ok([person('amara', 0, 5), person('kenji', 5.6, -1), { op: 'apply_camera_move', shotId: 'sh1', presetId: 'orbit-90-right', subjectId: 'amara' }]);
    expect(shotOf(orbiting).camera.trackEntityId).toBe('amara');

    const framed = ok([{ op: 'frame_subject', shotId: 'sh1', subjectIds: ['kenji'], size: 'MS' }], orbiting);
    expect(shotOf(framed).camera.trackEntityId).toBeUndefined();
    // The camera went to him and looks at him: with the lock left on Amara he was behind it.
    expect(problemsOf(framed, 'never_in_frame', 'kenji')).toEqual([]);

    // On the subject framed, at a medium shot: the camera goes on turning with her as she walks.
    // Let go there, one fixed key was left looking at where she stood at 0 s. A medium shot aims
    // where the lock does, and an extreme wide one shows too much for the difference to count.
    expect(shotOf(ok([{ op: 'frame_subject', shotId: 'sh1', subjectIds: ['amara'] }], orbiting)).camera.trackEntityId).toBe('amara');
    expect(shotOf(ok([{ op: 'frame_subject', shotId: 'sh1', subjectIds: ['amara'], size: 'EWS' }], orbiting)).camera.trackEntityId).toBe('amara');
    // A full shot and a wide one aim at her middle. Under the lock they were tilted up at four
    // fifths of her height: the full shot began at her shins, with air above her head.
    for (const size of ['FS', 'WS']) {
      const whole = ok([{ op: 'frame_subject', shotId: 'sh1', subjectIds: ['amara'], size }], orbiting);
      expect(shotOf(whole).camera.trackEntityId).toBeUndefined();
      expect(Math.abs(new ShotEvaluator(whole.scenes[0]!, shotOf(whole)).evaluate(0).camera.tilt)).toBeLessThan(0.02);
    }
    // From straight above the lock would turn the picture: its pan is the way from the camera to
    // her, a centimetre long, which flips as she walks under it.
    expect(shotOf(ok([{ op: 'frame_subject', shotId: 'sh1', subjectIds: ['amara'], angle: 'top_down' }], orbiting)).camera.trackEntityId).toBeUndefined();
    // Under a close size it is let go: a lock aims at four fifths of her height whatever the
    // size, and a close-up taken under it was of her chest, with her face above the picture.
    const close = ok([{ op: 'frame_subject', shotId: 'sh1', subjectIds: ['amara'], size: 'CU' }], orbiting);
    expect(shotOf(close).camera.trackEntityId).toBeUndefined();
    const camera = new ShotEvaluator(close.scenes[0]!, shotOf(close)).evaluate(0).camera;
    // Level with her face, as the framing placed it: not tilted down at her chest.
    expect(Math.abs(camera.tilt)).toBeLessThan(0.05);
  });

  it('of a later moment, from a camera riding a moving car, frames its subject at that moment', () => {
    const doc = ok([
      { op: 'update_shot', shotId: 'sh1', durationS: 8 },
      thing('car', 'vehicle.sedan', 0, 0),
      person('p', 40, -8),
      { op: 'add_mark', shotId: 'sh1', entityId: 'car', mark: { time: 8, x: 80, z: 0 } },
      { op: 'set_camera_options', shotId: 'sh1', rig: 'carMount', mountEntityId: 'car' },
      { op: 'frame_subject', shotId: 'sh1', subjectIds: ['p'], atS: 4 },
    ]);
    const camera = new ShotEvaluator(doc.scenes[0]!, shotOf(doc)).evaluate(4).camera;
    // A medium shot's few metres from her. Written from where the car is at 0 s, it stood as far
    // off as the car had travelled by then.
    expect(Math.hypot(camera.position.x - 40, camera.position.z + 8)).toBeLessThan(5);
  });

  it('of a car stands outside it, and a wide one shows its whole length', () => {
    const medium = ok([thing('car', 'vehicle.sedan', 0, 0), { op: 'frame_subject', shotId: 'sh1', subjectIds: ['car'] }]);
    expect(problemsOf(medium, 'camera_inside_object')).toEqual([]);
    const key = shotOf(medium).camera.marks[0]!;
    expect(Math.hypot(key.position.x, key.position.z)).toBeGreaterThan(2.4);

    const wide = ok([thing('car', 'vehicle.sedan', 0, 0), { op: 'frame_subject', shotId: 'sh1', subjectIds: ['car'], size: 'WS', angle: 'left' }]);
    const from = shotOf(wide).camera.marks[0]!;
    // 4.8 m of car across a 16:9 frame on 35 mm needs about seven metres.
    expect(Math.hypot(from.position.x, from.position.z)).toBeGreaterThan(6.5);
  });

  it('stands outside a long subject from below, and outside a square one from a corner', () => {
    // Twenty degrees down, the clear distance was measured along the slope: on the ground it fell
    // short of a bus's half length.
    const low = ok([thing('bus', 'vehicle.bus', 0, 0), { op: 'frame_subject', shotId: 'sh1', subjectIds: ['bus'], height: 'low' }]);
    expect(problemsOf(low, 'camera_inside_object')).toEqual([]);
    // A couch's corner is further from its middle than its side is.
    const corner = ok([thing('couch', 'furniture.couch', 0, 0), { op: 'frame_subject', shotId: 'sh1', subjectIds: ['couch'], angle: 'three_quarter_left' }]);
    expect(problemsOf(corner, 'camera_inside_object')).toEqual([]);
  });

  it('stands clear of a long subject framed together with a person', () => {
    // The group's distance came from how far apart their middles are and the tallest of them: at
    // 24 mm a bus and someone three metres from its middle put the camera inside the bus.
    const doc = ok([
      thing('bus', 'vehicle.bus', 0, 0),
      person('p', 3, 0),
      { op: 'frame_subject', shotId: 'sh1', subjectIds: ['bus', 'p'], focalLengthMm: 24 },
    ]);
    expect(problemsOf(doc, 'camera_inside_object')).toEqual([]);
  });

  it('from above shows a long subject from end to end', () => {
    const doc = ok([thing('bus', 'vehicle.bus', 0, 0), { op: 'frame_subject', shotId: 'sh1', subjectIds: ['bus'], angle: 'top_down' }]);
    const key = shotOf(doc).camera.marks[0]!;
    // Twelve metres of bus down a 16:9 frame on 35 mm: from 8.5 m up about 3.4 m of it showed.
    expect(key.position.y).toBeGreaterThan(30);
  });

  it('from above in 9:16 keeps people who stand side by side in the picture', () => {
    const doc = ok([
      { op: 'update_shot', shotId: 'sh1', aspect: '9:16' },
      person('a', -2, 0),
      person('b', 2, 0),
      { op: 'frame_subject', shotId: 'sh1', subjectIds: ['a', 'b'], angle: 'top_down' },
    ]);
    expect(problemsOf(doc, 'never_in_frame')).toEqual([]);
  });
});

describe('the shot report', () => {
  const drive = [
    { op: 'update_shot', shotId: 'sh1', durationS: 8 },
    thing('car', 'vehicle.sedan', 0, 0),
    person('kofi', 0.4, 0),
  ];

  it("does not hold a passenger to a person's speed while the car carries them", () => {
    const doc = ok([...drive, { op: 'attach_entity', entityId: 'kofi', parentId: 'car' }, { op: 'add_mark', shotId: 'sh1', entityId: 'car', mark: { time: 8, x: 100, z: 0 } }]);
    expect(problemsOf(doc, 'impossible_speed', 'kofi')).toEqual([]);
    expect(problemsOf(doc, 'rider_with_marks')).toEqual([]);
  });

  it('says so when someone set to ride has marks of their own, and so is not carried', () => {
    const doc = ok([
      ...drive,
      { op: 'add_mark', shotId: 'sh1', entityId: 'kofi', mark: { time: 2, x: 0.5, z: 0.5, gait: 'walk' } },
      { op: 'attach_entity', entityId: 'kofi', parentId: 'car' },
      { op: 'add_mark', shotId: 'sh1', entityId: 'car', mark: { time: 8, x: 40, z: 0 } },
    ]);
    const [problem] = problemsOf(doc, 'rider_with_marks');
    expect(problem).toMatchObject({ severity: 'error', entityIds: ['kofi', 'car'] });
    expect(problem!.message).toContain('is not carried');
    // The assistant's panel shows a report's lines to a creator: no operation is named in one.
    expect(problem!.message).not.toMatch(/set_marks|attach_entity|parentId/u);
  });

  it('does not tell a performer on a vehicle that stands still to give up their marks', () => {
    // Nothing in the picture is wrong, and the advice was to clear the marks: the performance.
    const doc = ok([
      thing('truck', 'vehicle.sedan', 0, 0),
      person('dancer', 0.4, 0),
      { op: 'add_mark', shotId: 'sh1', entityId: 'dancer', mark: { time: 2, x: 0.6, z: 0.2, gait: 'walk' } },
      { op: 'attach_entity', entityId: 'dancer', parentId: 'truck' },
    ]);
    expect(problemsOf(doc, 'rider_with_marks')).toEqual([]);
  });

  it('does not call sitting down at the last moment of the shot two things in one place', () => {
    // At the mark's own time the evaluator is still arriving, so no sample ever read "sit".
    const doc = ok([
      { op: 'update_shot', shotId: 'sh1', durationS: 6 },
      thing('seat', 'furniture.chair', 0, 0),
      person('june', -3, 0),
      { op: 'add_mark', shotId: 'sh1', entityId: 'june', mark: { time: 6, x: 0, z: 0, gait: 'sit' } },
    ]);
    expect(problemsOf(doc, 'overlap')).toEqual([]);
    // Walking to a seat and standing on it is still told.
    const stands = ok([
      { op: 'update_shot', shotId: 'sh1', durationS: 6 },
      thing('seat', 'furniture.chair', 0, 0),
      person('june', -3, 0),
      { op: 'add_mark', shotId: 'sh1', entityId: 'june', mark: { time: 6, x: 0, z: 0, gait: 'walk' } },
    ]);
    expect(problemsOf(stands, 'overlap')).toHaveLength(1);
  });

  it.each([
    ['a chair', 'furniture.chair'],
    ['a park bench', 'prop.bench'],
  ])('does not call walking to %s and sitting down two things in one place', (_name, assetId) => {
    const doc = ok([
      { op: 'update_shot', shotId: 'sh1', durationS: 6 },
      thing('seat', assetId, 0, 0),
      person('june', -3, 0),
      { op: 'add_mark', shotId: 'sh1', entityId: 'june', mark: { time: 3, x: 0, z: 0, gait: 'sit' } },
    ]);
    expect(problemsOf(doc, 'overlap')).toEqual([]);
    // Two people in one place are still told.
    const crowded = ok([person('a', 0, 0), person('b', 0.1, 0)]);
    expect(problemsOf(crowded, 'overlap')).toHaveLength(1);
  });
});

describe("the shots an agent's edit is reported on", () => {
  const twoScenes = ok([
    person('ana', 0, 0),
    { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2' },
    { op: 'create_scene', sceneId: 'sc2', shotId: 'sh3' },
    { op: 'add_entity', sceneId: 'sc2', entityId: 'car', assetId: 'vehicle.sedan', x: 0, z: 0, label: 'car' },
  ]);

  it('are every scene\'s after a subject was removed, since nothing says any more where it stood', () => {
    const ops = [{ op: 'remove_entity', entityId: 'car' }] as LayoutOp[];
    // The car was in the second scene. Read from the document after it, the first shot alone was reported.
    expect(shotsTouchedBy(ops, ok(ops, twoScenes))).toEqual(['sh1', 'sh2', 'sh3']);
    // A removal that left its subject's id standing elsewhere is not one.
    expect(shotsTouchedBy([{ op: 'set_label', entityId: 'ana', label: 'Ana' }] as LayoutOp[], twoScenes)).toEqual(['sh1', 'sh2']);
  });

  it('put the scene an edit is known to have changed before the ones a removal only may have', () => {
    // A report holds a few shots. With the first scene's listed first, the scene the batch also
    // added to fell off the end.
    const ops = [
      { op: 'remove_entity', entityId: 'car' },
      { op: 'add_entity', sceneId: 'sc2', entityId: 'van', assetId: 'vehicle.sedan', x: 3, z: 0, label: 'van' },
    ] as LayoutOp[];
    expect(shotsTouchedBy(ops, ok(ops, twoScenes))).toEqual(['sh3', 'sh1', 'sh2']);
  });

  it('are the whole scene\'s after a routine, which puts its people in front of every camera there', () => {
    const ops = [{ op: 'stage_routine', shotId: 'sh1' }] as unknown as LayoutOp[];
    expect(shotsTouchedBy(ops, twoScenes)).toEqual(['sh1', 'sh2']);
  });
});
