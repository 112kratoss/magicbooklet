// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc, serializeLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_LIMITS, type LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { LAYOUT_OP_DOCS, LAYOUT_OP_NAMES } from '@/lib/layout-op-schemas';
import { applyLayoutOps, type LayoutApplyResult, type LayoutOpError } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

// The operations are the one way a layout changes: the editor, the assistant and an agent all send
// them (plan decision 1). These tests hold what the Phase 0 prototype proved and the coordinator
// asked to keep: a batch applies whole or not at all, the same operations give the same bytes, the
// engine's rotation sign, the caps, and the four answers of 2026-12-20 (shots share one blocking,
// the speed ceiling, move_entity carries the marks, update_shot refuses to cut marks off).

const base = (): LayoutDoc => createLayoutDoc();
const ok = (result: LayoutApplyResult): LayoutDoc => {
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const errorsOf = (result: LayoutApplyResult): LayoutOpError[] => (result.ok ? [] : result.errors);
const said = (errors: LayoutOpError[]): string[] => errors.map((error) => `${error.path ?? ''} ${error.message}`);

/** The batch is refused, and (when a pattern is given) for that reason. */
function expectRejected(ops: unknown[], pattern?: RegExp, doc = base()): LayoutOpError[] {
  const result = applyLayoutOps(doc, ops);
  expect(result.ok, `expected a refusal of ${JSON.stringify(ops).slice(0, 200)}`).toBe(false);
  const errors = errorsOf(result);
  if (pattern)
    expect(
      said(errors).some((line) => pattern.test(line)),
      JSON.stringify(errors),
    ).toBe(true);
  return errors;
}

const person = (entityId: string, x: number, z: number, extra: Record<string, unknown> = {}) => ({
  op: 'add_entity',
  sceneId: 'sc1',
  entityId,
  assetId: 'person.woman',
  x,
  z,
  label: entityId,
  ...extra,
});
const walkTo = (entityId: string, time: number, x: number, z = 0, gait = 'walk') => ({
  op: 'add_mark',
  shotId: 'sh1',
  entityId,
  mark: { time, x, z, gait },
});

describe('a fresh layout', () => {
  it('is one scene with one empty take and one 8 second shot, and passes the document check', () => {
    const doc = base();
    expect(validateLayoutDoc(doc)).toEqual([]);
    expect(doc.scenes).toHaveLength(1);
    expect(doc.scenes[0]!.shots.map((shot) => [shot.id, shot.duration, shot.fps, shot.aspect])).toEqual([
      ['sh1', 8, 24, '16:9'],
    ]);
  });

  it('has a line of documentation for every operation', () => {
    expect(LAYOUT_OP_NAMES).toHaveLength(42);
    expect(Object.keys(LAYOUT_OP_DOCS).sort()).toEqual([...LAYOUT_OP_NAMES].sort());
  });
});

describe('what the operations refuse', () => {
  it('an unknown operation, an unknown key, and anything that is not an operation', () => {
    expectRejected([{ op: 'run_python', code: 'x' }], /unknown operation/);
    expectRejected([{ ...person('a', 0, 0), colour: 'red' }], /Unrecognized key/);
    expectRejected(['add_entity'], /unknown operation/);
    expectRejected([null], /unknown operation/);
    expectRejected([{ op: 'toString' }], /unknown operation/);
    expect(applyLayoutOps(base(), { op: 'add_entity' }).ok).toBe(false);
  });

  it('an id the catalogue does not have: asset, kit, gait, rig, sensor, preset', () => {
    expectRejected([{ ...person('a', 0, 0), assetId: 'creature.dragon' }], /assetId/);
    expectRejected([{ ...person('a', 0, 0), assetId: 'env.diner' }], /set_environment/);
    expectRejected([{ op: 'set_environment', sceneId: 'sc1', kit: 'env.moonbase' }], /kit/);
    expectRejected([person('a', 0, 0), walkTo('a', 2, 1, 0, 'moonwalk')], /gait/);
    expectRejected([{ op: 'set_camera_options', shotId: 'sh1', rig: 'jetpack' }], /rig/);
    expectRejected([{ op: 'set_camera_options', shotId: 'sh1', sensor: 'toString' }], /sensor/);
    const preset = (op: string, extra: Record<string, unknown>) => [person('a', 0, 0), { op, shotId: 'sh1', ...extra }];
    expectRejected(preset('apply_motion_preset', { entityIds: ['a'], presetId: 'nope' }), /motion preset/);
    expectRejected(preset('apply_action_preset', { entityId: 'a', presetId: 'nope' }), /action preset/);
    expectRejected(preset('apply_camera_move', { subjectId: 'a', presetId: 'nope' }), /camera move/);
  });

  it('a mark of a person or an animal that does not say how they get there, by its place in the batch', () => {
    const { gait: _left, ...noGait } = walkTo('a', 2, 1).mark;
    void _left;
    const mark = { op: 'add_mark', shotId: 'sh1', entityId: 'a', mark: noGait };
    expectRejected([person('a', 0, 0), mark], /"a" .*needs a gait/);
    expectRejected([{ ...person('a', 0, 0), assetId: 'animal.dog' }, mark], /"a" .*needs a gait/);
    const list = applyLayoutOps(base(), [person('a', 0, 0), { op: 'set_marks', shotId: 'sh1', entityId: 'a', marks: [walkTo('a', 0, 0).mark, noGait] }]);
    expect(list.ok ? [] : list.errors).toMatchObject([{ index: 1, op: 'set_marks', path: 'marks.1.gait' }]);
  });

  it('a motion preset or a dance style that was removed from the engine, by name', () => {
    // Step 1 took 16 named dances and the "robot" style out of the vendored engine. The operations
    // read their lists from the engine as it stands, so a removed one is refused like any unknown id.
    for (const presetId of ['macarena', 'floss-dance', 'moonwalk-lean', 'dab', 'robot']) {
      expectRejected(
        [person('a', 0, 0), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId }],
        /unknown motion preset/,
      );
    }
    expectRejected(
      [{ op: 'stage_routine', shotId: 'sh1', kind: 'dance', performers: 4, idPrefix: 'd', x: 0, z: 0, style: 'robot' }],
      /unknown dance style "robot" \(one of: mixed, hiphop, party, latin\)/,
    );
  });

  it('a number that is not finite or is out of range', () => {
    expectRejected([person('a', Infinity, 0)], /x/);
    expectRejected([person('a', Number.NaN, 0)], /x/);
    expectRejected([person('a', 1e6, 0)], /x/);
    const camera = (mark: Record<string, unknown>) => [
      { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 5, ...mark } },
    ];
    expectRejected(camera({ panDeg: 0, tiltDeg: 0, focalLengthMm: 0 }), /focal/);
    expectRejected(camera({ panDeg: 0, tiltDeg: 0, focalLengthMm: 500 }), /focal/);
    expectRejected(camera({ panDeg: 0, tiltDeg: 120 }), /tilt/);
    expectRejected(camera({ y: -1, panDeg: 0, tiltDeg: 0 }), /mark\.y/);
    expectRejected(camera({}), /lookAt or both/);
    expectRejected(camera({ panDeg: 0, tiltDeg: 0, lookAt: { x: 0, y: 1, z: 0 } }), /not both/);
    expectRejected([{ op: 'update_shot', shotId: 'sh1', durationS: 600 }], /durationS/);
    expectRejected([{ op: 'update_shot', shotId: 'sh1', durationS: 0.2 }], /durationS/);
    expectRejected([{ op: 'update_shot', shotId: 'sh1', fps: 60 }], /fps/);
    expectRejected([{ ...person('a', 0, 0), scale: 101 }], /scale/);
    expectRejected([{ op: 'move_entity', entityId: 'a' }], /nothing to change/);
  });

  it('text that is too long or not plain, and ids that are malformed or reserved', () => {
    expectRejected([{ ...person('a', 0, 0), label: 'x'.repeat(LAYOUT_LIMITS.labelLength + 1) }], /label/);
    expectRejected([{ ...person('a', 0, 0), label: 'Ana\u0007' }], /plain text/);
    expectRejected([{ ...person('a', 0, 0), label: '<script>' }], /plain text/);
    expectRejected([person('__proto__', 0, 0)], /entityId/);
    expectRejected([person('constructor', 0, 0)], /reserved/);
    expectRejected([person('Amara', 0, 0)], /entityId/);
    expectRejected([person('a'.repeat(33), 0, 0)], /entityId/);
  });

  it('more than the caps: entities, performers, shots, marks, operations in a batch', () => {
    const crowd = Array.from({ length: LAYOUT_LIMITS.entitiesPerScene + 1 }, (_, i) => person(`p${i}`, i, 0));
    expectRejected(crowd, /at most 40 entities/);
    const routine = { op: 'stage_routine', shotId: 'sh1', idPrefix: 'r', x: 0, z: 0 };
    expectRejected([{ ...routine, kind: 'dance', performers: 200 }], /performers/);
    expectRejected([{ ...routine, kind: 'fight', performers: 12 }], /fight takes 2 to 8/);
    const shots = Array.from({ length: LAYOUT_LIMITS.shotsPerScene }, (_, i) => ({
      op: 'create_shot',
      sceneId: 'sc1',
      shotId: `s${i}`,
    }));
    expectRejected(shots, /at most 12 shots/);
    const marks = Array.from({ length: LAYOUT_LIMITS.marksPerOp + 1 }, (_, i) => ({
      time: i * 0.1,
      x: 0,
      z: 0,
      gait: 'stand',
    }));
    expectRejected([person('a', 0, 0), { op: 'set_marks', shotId: 'sh1', entityId: 'a', marks }], /marks/);
    const tooMany = Array.from({ length: LAYOUT_LIMITS.opsPerBatch + 1 }, () => ({
      op: 'reset_scene',
      sceneId: 'sc1',
    }));
    expectRejected(tooMany, /at most 80/);
  });

  it('a missing reference, a duplicate id, a mark past the end of the shot', () => {
    expectRejected([person('a', 0, 0), person('a', 1, 0)], /already used/);
    expectRejected([person('sh1', 0, 0)], /already used/);
    expectRejected([{ op: 'move_entity', entityId: 'ghost', x: 1 }], /no entity/);
    expectRejected([{ op: 'update_shot', shotId: 'nope', durationS: 5 }], /no shot/);
    expectRejected([person('a', 0, 0), walkTo('a', 9, 1)], /past the end/);
  });

  it('a person asked to move faster than 1.5 times a sprint, while a car may', () => {
    // 100 m in 2 s. A person's ceiling is 1.5 x the engine's 9 m/s run: 13.5 m/s.
    expectRejected([person('a', 0, 0), walkTo('a', 2, 100, 0, 'run')], /13\.5 m\/s this asset can do/);
    const car = { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.sedan', x: -40, z: 0 };
    expect(applyLayoutOps(base(), [car, walkTo('car', 4, 40, 0, 'run')]).ok).toBe(true);
  });

  it('a shot made shorter than its marks run: update_shot does not trim them', () => {
    expectRejected(
      [person('a', 0, 0), walkTo('a', 7, 3), { op: 'update_shot', shotId: 'sh1', durationS: 5 }],
      /marks run to 7/,
    );
  });

  it('the environment kit as a subject: it takes no marks, is not moved, ridden, aimed at or mounted', () => {
    const kit = { op: 'set_environment', sceneId: 'sc1', kit: 'env.park' };
    expectRejected([kit, walkTo('sc1-kit', 2, 1)], /the environment kit is the set/);
    expectRejected([kit, { op: 'move_entity', entityId: 'sc1-kit', x: 3 }], /is not moved/);
    expectRejected([kit, person('a', 0, 0), { op: 'attach_entity', entityId: 'a', parentId: 'sc1-kit' }], /the set/);
    expectRejected([kit, { op: 'aim_lock', shotId: 'sh1', subjectId: 'sc1-kit' }], /the set/);
    expectRejected([person('sc1-kit', 0, 0), kit], /already used/);
  });
});

describe('a batch applies whole or not at all', () => {
  it('leaves the document untouched when a later operation fails, earlier ones included', () => {
    const doc = ok(applyLayoutOps(base(), [person('a', 0, 0)]));
    const before = serializeLayoutDoc(doc);
    const result = applyLayoutOps(doc, [
      person('b', 1, 0),
      { op: 'move_entity', entityId: 'a', x: 5 },
      walkTo('missing', 1, 0),
    ]);
    expect(result.ok).toBe(false);
    expect(errorsOf(result)[0]!.index).toBe(2);
    expect(serializeLayoutDoc(doc)).toBe(before);
    expect(doc.scenes[0]!.entities).toHaveLength(1);
  });

  it('refuses the whole batch when only the document it leaves is wrong', () => {
    const doc = base();
    const before = serializeLayoutDoc(doc);
    const result = applyLayoutOps(doc, [person('a', 0, 0), walkTo('a', 1, 50, 0, 'run')]);
    expect(result.ok).toBe(false);
    // The operations applied; the document they left did not pass. The refusal names the one that wrote the mark.
    expect(errorsOf(result)[0]).toMatchObject({ index: 1, op: 'add_mark', inDocument: true });
    expect(serializeLayoutDoc(doc)).toBe(before);
  });

  it('applies nothing when any operation fails its schema', () => {
    const doc = base();
    const result = applyLayoutOps(doc, [person('a', 0, 0), { op: 'add_entity' }]);
    expect(result.ok).toBe(false);
    expect(errorsOf(result).every((error) => error.index === 1)).toBe(true);
    expect(doc.scenes[0]!.entities).toHaveLength(0);
  });

  it('never changes the document it was given, and shares nothing with the one it returns', () => {
    const doc = ok(applyLayoutOps(base(), [person('a', 0, 0), walkTo('a', 3, 2)]));
    const before = serializeLayoutDoc(doc);
    const next = ok(applyLayoutOps(doc, [{ op: 'move_entity', entityId: 'a', x: 4 }]));
    expect(serializeLayoutDoc(doc)).toBe(before);
    next.scenes[0]!.blocking[0]!.tracks[0]!.marks[0]!.position.x = 99;
    expect(serializeLayoutDoc(doc)).toBe(before);
  });

  it('takes a shot\'s notes out with null, and leaves the shot as one that never had any', () => {
    const noted = ok(applyLayoutOps(base(), [{ op: 'update_shot', shotId: 'sh1', notes: 'June hails a taxi' }]));
    expect(noted.scenes[0]!.shots[0]!.notes).toBe('June hails a taxi');
    expect(ok(applyLayoutOps(noted, [{ op: 'update_shot', shotId: 'sh1', notes: null }]))).toEqual(base());
    expectRejected([{ op: 'update_shot', shotId: 'sh1', notes: '' }], /notes/);
  });

  it('says what each operation did, one plain line each', () => {
    const result = applyLayoutOps(base(), [
      person('june', 0, 0, { label: 'June' }),
      walkTo('june', 3, 2),
      { op: 'frame_subject', shotId: 'sh1', subjectIds: ['june'], size: 'MS', angle: 'three_quarter_left' },
    ]);
    expect(result.ok && result.progress).toEqual([
      'Placed June',
      'Marked june at 3s (walk)',
      'Framed june (MS, three quarter left)',
    ]);
  });
});

describe('rotation: counter-clockwise seen from above, heading 0 faces -Z', () => {
  // Upstream's notes to agents say clockwise. The engine turns the other way, and so do we.
  it('stores headingDeg 90 as +pi/2, which faces -X', () => {
    const entity = ok(applyLayoutOps(base(), [person('a', 0, 0, { headingDeg: 90 })])).scenes[0]!.entities[0]!;
    expect(entity.transform.rotationY).toBeCloseTo(Math.PI / 2, 12);
    expect(-Math.sin(entity.transform.rotationY)).toBeCloseTo(-1, 12);
    expect(-Math.cos(entity.transform.rotationY)).toBeCloseTo(0, 12);
  });

  it("walking toward -X is heading +90 to the engine's evaluator", () => {
    const scene = ok(applyLayoutOps(base(), [person('a', 0, 0), walkTo('a', 4, -5)])).scenes[0]!;
    const state = new ShotEvaluator(scene, scene.shots[0]!).evaluate(2);
    expect(state.entities[0]!.heading).toBeCloseTo(Math.PI / 2, 6);
  });

  it('a subject at heading 90 seen from -X faces the camera', () => {
    const doc = ok(
      applyLayoutOps(base(), [
        person('a', 0, 0, { headingDeg: 90 }),
        { op: 'set_camera', shotId: 'sh1', mark: { x: -5, y: 1.2, z: 0, lookAt: { entityId: 'a' } } },
      ]),
    );
    const sample = buildLayoutShotReport(doc, 'sh1').subjects[0]!.samples[0]!;
    expect(sample.facing).toBe('front');
    expect(sample.inFrame).toBe(true);
  });

  it('camera pan +90 looks toward -X', () => {
    const doc = ok(
      applyLayoutOps(base(), [
        person('a', -6, 0),
        { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1, z: 0, panDeg: 90, tiltDeg: 0 } },
      ]),
    );
    const sample = buildLayoutShotReport(doc, 'sh1').subjects[0]!.samples[0]!;
    expect(sample.inFrame).toBe(true);
    expect(sample.screen!.x).toBeCloseTo(0.5, 3);
  });

  it('frame_subject "left" puts the camera on the subject\'s left: -X for heading 0', () => {
    const doc = ok(
      applyLayoutOps(base(), [
        person('a', 0, 0),
        { op: 'frame_subject', shotId: 'sh1', subjectIds: ['a'], size: 'MS', angle: 'left' },
      ]),
    );
    const camera = doc.scenes[0]!.shots[0]!.camera.marks[0]!.position;
    expect(camera.x).toBeLessThan(-1);
    expect(camera.z).toBeCloseTo(0, 6);
    const sample = buildLayoutShotReport(doc, 'sh1').subjects[0]!.samples[0]!;
    expect(sample.facing).toBe('profile');
    expect(sample.facingDeg).toBeGreaterThan(80);
    expect(sample.facingDeg).toBeLessThan(100);
  });
});

describe('what the operations write', () => {
  const trackOf = (doc: LayoutDoc, entityId = 'a') =>
    doc.scenes[0]!.blocking[0]!.tracks.find((track) => track.entityId === entityId)?.marks ?? [];

  it('first-mark rule: a first mark later than 0 s gets a standing mark where the entity was placed', () => {
    const marks = trackOf(ok(applyLayoutOps(base(), [person('a', -3, 0), walkTo('a', 4, 3)])));
    expect(marks.map((mark) => [mark.id, mark.time, mark.position.x, mark.gait])).toEqual([
      ['a.m1', 0, -3, 'stand'],
      ['a.m2', 4, 3, 'walk'],
    ]);
  });

  it('shift_marks makes an arrival later, and the entity waits at its start', () => {
    const doc = ok(
      applyLayoutOps(base(), [
        person('a', -3, 0),
        walkTo('a', 3, 0),
        { op: 'shift_marks', shotId: 'sh1', entityId: 'a', byS: 2 },
      ]),
    );
    expect(trackOf(doc).map((mark) => mark.time)).toEqual([0, 2, 5]);
  });

  it("move_entity carries the entity's marks by the same offset", () => {
    const doc = ok(
      applyLayoutOps(base(), [person('a', 0, 0), walkTo('a', 3, 2), { op: 'move_entity', entityId: 'a', x: 1, z: 1 }]),
    );
    expect(trackOf(doc).map((mark) => [mark.position.x, mark.position.z])).toEqual([
      [1, 1],
      [3, 1],
    ]);
    expect(doc.scenes[0]!.entities[0]!.transform.position).toEqual({ x: 1, y: 0, z: 1 });
  });

  it("remove_entity takes its marks, its riders' link, and the camera's aim and mount on it", () => {
    const doc = ok(
      applyLayoutOps(base(), [
        { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.sedan', x: 0, z: 0 },
        person('a', 0.4, 0),
        { op: 'attach_entity', entityId: 'a', parentId: 'car' },
        walkTo('car', 3, 12, 0, 'run'),
        { op: 'aim_lock', shotId: 'sh1', subjectId: 'car' },
        { op: 'set_camera_options', shotId: 'sh1', rig: 'carMount', mountEntityId: 'car' },
        { op: 'remove_entity', entityId: 'car' },
      ]),
    );
    const scene = doc.scenes[0]!;
    expect(scene.blocking[0]!.tracks).toHaveLength(0);
    expect(scene.entities.map((entity) => [entity.id, entity.attachedTo, entity.attachedLocal])).toEqual([
      ['a', undefined, undefined],
    ]);
    expect(scene.shots[0]!.camera).toMatchObject({ rig: 'sticks' });
    expect(scene.shots[0]!.camera.trackEntityId).toBeUndefined();
    expect(scene.shots[0]!.camera.mountEntityId).toBeUndefined();
  });

  it('attach_entity refuses a loop of riders', () => {
    expectRejected(
      [
        person('a', 0, 0),
        person('b', 2, 0),
        { op: 'attach_entity', entityId: 'a', parentId: 'b' },
        { op: 'attach_entity', entityId: 'b', parentId: 'a' },
      ],
      /loop of riders/,
    );
  });

  it('every shot of a scene films the same blocking, each with its own camera', () => {
    const doc = ok(
      applyLayoutOps(base(), [
        person('a', -3, 0),
        { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 8, lookAt: { entityId: 'a' } } },
        { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', copyCameraFrom: 'sh1' },
        { op: 'add_mark', shotId: 'sh2', entityId: 'a', mark: { time: 4, x: 3, z: 0, gait: 'walk' } },
      ]),
    );
    const scene = doc.scenes[0]!;
    expect(scene.blocking).toHaveLength(1);
    expect(scene.shots.map((shot) => shot.blockingTakeId)).toEqual(['sc1-take', 'sc1-take']);
    // The mark added through shot 2 is in shot 1 as well.
    for (const shot of scene.shots) {
      expect(new ShotEvaluator(scene, shot).evaluate(4).entities[0]!.position.x).toBeCloseTo(3, 6);
    }
    expect(scene.shots.map((shot) => shot.camera.marks.map((mark) => mark.id))).toEqual([['sh1.c1'], ['sh2.c1']]);
  });

  it('applies every family of preset', () => {
    const doc = ok(
      applyLayoutOps(base(), [
        person('a', 0, 0),
        { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.sedan', x: 10, z: -10, label: 'Car' },
        { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId: 'nod-yes' },
        { op: 'apply_action_preset', shotId: 'sh1', entityId: 'car', presetId: 'car-drift-turn' },
        {
          op: 'stage_routine',
          shotId: 'sh1',
          kind: 'fight',
          performers: 2,
          idPrefix: 'f',
          x: 0,
          z: -8,
          style: 'brawl',
          ending: 'finish',
        },
        { op: 'stage_routine', shotId: 'sh1', kind: 'car_chase', performers: 3, idPrefix: 'cc', x: 0, z: -40 },
        { op: 'apply_camera_move', shotId: 'sh1', presetId: 'orbit-180', subjectId: 'a' },
      ]),
    );
    expect(doc.scenes[0]!.entities).toHaveLength(7);
    expect(doc.scenes[0]!.shots[0]!.camera.marks.length).toBeGreaterThanOrEqual(5);
    expect(doc.scenes[0]!.shots[0]!.camera.trackEntityId).toBe('a');
  });
});

describe('the same operations give the same bytes', () => {
  const batch = [
    { op: 'set_environment', sceneId: 'sc1', kit: 'env.park', lighting: 'goldenHour' },
    person('a', -2, 0),
    { op: 'add_mark', shotId: 'sh1', entityId: 'a', mark: { time: 5, x: 2, z: -1, gait: 'walk' } },
    { op: 'stage_routine', shotId: 'sh1', kind: 'dance', performers: 6, idPrefix: 'd', x: 0, z: -8, style: 'latin' },
    { op: 'set_camera_options', shotId: 'sh1', rig: 'handheld', rigIntensity: 0.7 },
    { op: 'apply_camera_move', shotId: 'sh1', presetId: 'crane-up-reveal', subjectId: 'a' },
    { op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: 'a.m2', time: 6 },
    { op: 'remove_camera_mark', shotId: 'sh1', markId: 'sh1.c2' },
  ];

  it('on documents built separately: byte-identical documents and reports', () => {
    const one = ok(applyLayoutOps(createLayoutDoc(), batch));
    const two = ok(applyLayoutOps(createLayoutDoc(), JSON.parse(JSON.stringify(batch))));
    expect(serializeLayoutDoc(one)).toBe(serializeLayoutDoc(two));
    expect(JSON.stringify(buildLayoutShotReport(one, 'sh1'))).toBe(JSON.stringify(buildLayoutShotReport(two, 'sh1')));
  });

  it('applied one at a time or as one batch', () => {
    let stepped = createLayoutDoc();
    for (const op of batch) stepped = ok(applyLayoutOps(stepped, [op]));
    expect(serializeLayoutDoc(stepped)).toBe(serializeLayoutDoc(ok(applyLayoutOps(createLayoutDoc(), batch))));
  });

  it('a routine with no seed takes one from the operation itself, whatever order its keys came in', () => {
    const op = { op: 'stage_routine', shotId: 'sh1', kind: 'fight', performers: 4, idPrefix: 'f', x: 0, z: 0 };
    const reordered = { z: 0, x: 0, idPrefix: 'f', performers: 4, kind: 'fight', shotId: 'sh1', op: 'stage_routine' };
    const one = serializeLayoutDoc(ok(applyLayoutOps(base(), [op])));
    expect(serializeLayoutDoc(ok(applyLayoutOps(base(), [op])))).toBe(one);
    expect(serializeLayoutDoc(ok(applyLayoutOps(base(), [reordered])))).toBe(one);
    expect(serializeLayoutDoc(ok(applyLayoutOps(base(), [{ ...op, seed: 12345 }])))).not.toBe(one);
  });
});

describe('a mark of a vehicle', () => {
  const car = { ...person('car', 0, 0), assetId: 'vehicle.sedan' };
  const drive = { op: 'add_mark', shotId: 'sh1', entityId: 'car', mark: { time: 8, x: 0, z: -40 } };
  const marks = (ops: unknown[]) => ok(applyLayoutOps(base(), ops)).scenes[0]!.blocking[0]!.tracks[0]!.marks;

  it('asks for no gait, and is stored as the engine’s own word for a thing that drives', () => {
    // A stored mark always has a gait; "a car walk just means drive" (gaits.ts).
    expect(marks([car, drive]).map((mark) => mark.gait)).toEqual(['stand', 'walk']);
    expect(marks([car, { op: 'set_marks', shotId: 'sh1', entityId: 'car', marks: [{ time: 0, x: 0, z: 0 }, drive.mark] }]).map((mark) => mark.gait)).toEqual(['walk', 'walk']);
    const applied = applyLayoutOps(base(), [car, drive]);
    expect(applied.ok && applied.progress.at(-1)).toBe('Marked car at 8s');
  });

  it('keeps a gait it was given, so a document saved with one reads the same', () => {
    expect(marks([car, { ...drive, mark: { ...drive.mark, gait: 'run' } }])[1]!.gait).toBe('run');
  });
});
