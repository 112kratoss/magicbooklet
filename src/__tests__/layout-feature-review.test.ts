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
  it('lets go of an aim that is locked on somebody else, and keeps one that is on its own subject', () => {
    const orbiting = ok([person('amara', 0, 5), person('kenji', 5.6, -1), { op: 'apply_camera_move', shotId: 'sh1', presetId: 'orbit-90-right', subjectId: 'amara' }]);
    expect(shotOf(orbiting).camera.trackEntityId).toBe('amara');

    const framed = ok([{ op: 'frame_subject', shotId: 'sh1', subjectIds: ['kenji'], size: 'MS' }], orbiting);
    expect(shotOf(framed).camera.trackEntityId).toBeUndefined();
    // The camera went to him and looks at him: with the lock left on Amara he was behind it.
    expect(problemsOf(framed, 'never_in_frame', 'kenji')).toEqual([]);

    expect(shotOf(ok([{ op: 'frame_subject', shotId: 'sh1', subjectIds: ['amara'] }], orbiting)).camera.trackEntityId).toBe('amara');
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

  it('are the whole scene\'s after a routine, which puts its people in front of every camera there', () => {
    const ops = [{ op: 'stage_routine', shotId: 'sh1' }] as unknown as LayoutOp[];
    expect(shotsTouchedBy(ops, twoScenes)).toEqual(['sh1', 'sh2']);
  });
});
