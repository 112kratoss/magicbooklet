// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_LIMITS, type LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';

// How often a batch works out the scene's movement, counted, not timed: every time the engine
// prepares a scene (it builds a path for each leg of each track it is given), the number of marks
// it was given is noted here. The clock says how long that took on one machine; this says how
// much there was to do on any of them. (The timings are in layout-ops-review.test.ts.)
const { prepared } = vi.hoisted(() => ({ prepared: [] as number[] }));

vi.mock('@/vendor/blockout/engine/evaluate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/vendor/blockout/engine/evaluate')>();
  class CountedEvaluator extends actual.ShotEvaluator {
    constructor(...given: ConstructorParameters<typeof actual.ShotEvaluator>) {
      super(...given);
      const [scene, shot] = given;
      const take = scene.blocking.find((candidate) => candidate.id === shot.blockingTakeId);
      prepared.push((take?.tracks ?? []).reduce((sum, track) => sum + track.marks.length, 0));
    }
  }
  return { ...actual, ShotEvaluator: CountedEvaluator };
});

const person = (entityId: string, x: number, z: number) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.woman', x, z });
const ALL_MARKS = LAYOUT_LIMITS.entitiesPerScene * LAYOUT_LIMITS.marksPerTrack;

/** One scene at every cap: 40 people of 200 marks each over 60 s, and twelve shots of it. */
function sceneAtTheCaps(): LayoutDoc {
  const made = applyLayoutOps(createLayoutDoc(), [
    { op: 'update_shot', shotId: 'sh1', durationS: 60 },
    ...Array.from({ length: LAYOUT_LIMITS.entitiesPerScene }, (_, i) => person(`e${i}`, (i % 8) * 4, Math.floor(i / 8) * 4)),
    ...Array.from({ length: LAYOUT_LIMITS.shotsPerScene - 1 }, (_, i) => ({ op: 'create_shot', sceneId: 'sc1', shotId: `sh${i + 2}`, durationS: 60 })),
  ]);
  if (!made.ok) throw new Error(JSON.stringify(made.errors));
  const scene = made.doc.scenes[0]!;
  scene.blocking[0]!.tracks = scene.entities.map((entity) => ({
    entityId: entity.id,
    markSeq: LAYOUT_LIMITS.marksPerTrack,
    marks: Array.from({ length: LAYOUT_LIMITS.marksPerTrack }, (_, k) => ({
      id: `${entity.id}.m${k + 1}`,
      time: Math.round(k * 29) / 100,
      hold: 0,
      easeIn: 0.25,
      easeOut: 0.25,
      position: { x: entity.transform.position.x + (k % 2) * 0.5, y: 0, z: entity.transform.position.z },
      gait: 'walk' as const,
    })),
  }));
  return made.doc;
}

const aimAtEveryone = (shotId = 'sh1') => ({
  op: 'set_camera_marks',
  shotId,
  marks: Array.from({ length: LAYOUT_LIMITS.cameraMarksPerOp }, (_, i) => ({ time: i * 1.5, x: 0, y: 1.6, z: -10, lookAt: { entityId: `e${i}` } })),
});
const cameraMove = (i: number, shotId = 'sh1') => ({ op: 'apply_camera_move', shotId, presetId: 'orbit-360', subjectId: `e${i % 40}` });
const changeTheScene = (i: number) => ({ op: 'move_entity', entityId: `e${i % 40}`, headingDeg: i });
const TRACK = LAYOUT_LIMITS.marksPerTrack;
const marksPrepared = (): number => prepared.reduce((sum, marks) => sum + marks, 0);

describe('how much of a scene a batch works out', () => {
  let doc: LayoutDoc;
  beforeEach(() => {
    doc = sceneAtTheCaps();
    prepared.length = 0;
  });

  it('each subject’s own track once for forty keys aimed at forty moving subjects, where the prototype took the whole scene forty times', () => {
    expect(applyLayoutOps(doc, [aimAtEveryone()]).ok).toBe(true);
    expect(prepared).toEqual(Array.from({ length: LAYOUT_LIMITS.cameraMarksPerOp }, () => TRACK));
    expect(marksPrepared()).toBe(ALL_MARKS);
  });

  it('nothing more for the same keys again, on any shot of the scene', () => {
    expect(applyLayoutOps(doc, [aimAtEveryone(), aimAtEveryone('sh2'), aimAtEveryone('sh1'), aimAtEveryone('sh12')]).ok).toBe(true);
    expect(marksPrepared()).toBe(ALL_MARKS);
  });

  it('one track for a camera move, and nothing of the scene for a camera that rides and follows nothing', () => {
    expect(applyLayoutOps(doc, [cameraMove(0)]).ok).toBe(true);
    // The camera's own place is read with none of the scene's tracks; the subject's with its own.
    expect([...prepared].sort((a, b) => a - b)).toEqual([0, TRACK]);
  });

  it('the track of each subject asked about, once, for twelve shots keyed, framed and given a move in one batch', () => {
    const ops = Array.from({ length: LAYOUT_LIMITS.shotsPerScene }, (_, i) => [
      cameraMove(i, `sh${i + 1}`),
      { op: 'frame_subject', shotId: `sh${i + 1}`, subjectIds: [`e${i}`, `e${i + 1}`], mode: 'add_mark', atS: 30 },
      { op: 'add_camera_mark', shotId: `sh${i + 1}`, mark: { time: 50, x: 0, y: 2, z: 12, lookAt: { entityId: `e${i + 2}` } } },
    ]).flat();
    const result = applyLayoutOps(doc, ops);
    expect(result.ok, JSON.stringify(result.ok ? null : result.errors)).toBe(true);
    // Subjects e0 to e13 were asked about, each prepared once for the whole batch. The orbit locks
    // each shot's aim on its subject, so each framing after it reads that one track again to find
    // where the camera is (a camera is never kept: every camera operation changes it). Nothing
    // else of the 40 was prepared.
    expect(marksPrepared()).toBe((14 + LAYOUT_LIMITS.shotsPerScene) * TRACK);
  });

  it('again after an operation that changes what an entity does, and only then', () => {
    expect(applyLayoutOps(doc, [cameraMove(3), cameraMove(3, 'sh2'), changeTheScene(1), cameraMove(3, 'sh3'), cameraMove(3, 'sh4')]).ok).toBe(true);
    expect(marksPrepared()).toBe(2 * TRACK);
  });

  it('what a subject rides with it, and for the camera its own vehicle and what its aim is locked on', () => {
    const riding = applyLayoutOps(doc, [
      { op: 'attach_entity', entityId: 'e0', parentId: 'e1' },
      { op: 'set_camera_options', shotId: 'sh1', rig: 'carMount', mountEntityId: 'e5' },
      { op: 'aim_lock', shotId: 'sh1', subjectId: 'e9' },
    ]);
    if (!riding.ok) throw new Error(JSON.stringify(riding.errors));
    prepared.length = 0;
    expect(applyLayoutOps(riding.doc, [cameraMove(0)]).ok).toBe(true);
    // For where the camera is: e5 and e9. For the subject: e0 and e1, which it rides. For the
    // offsets of the new keys: e5 again, once.
    expect([...prepared].sort((a, b) => a - b)).toEqual([TRACK, 2 * TRACK, 2 * TRACK]);
  });

  it.each([
    ['80 aimed keyings', (i: number) => aimAtEveryone(`sh${(i % 12) + 1}`)],
    ['80 camera moves', (i: number) => cameraMove(i, `sh${(i % 12) + 1}`)],
    ['an aimed keying after every change to the scene', (i: number) => (i % 2 === 0 ? changeTheScene(i) : aimAtEveryone())],
    ['a camera move after every change to the scene', (i: number) => (i % 2 === 0 ? changeTheScene(i) : cameraMove(i))],
    ['a framing after every change to the scene', (i: number) => (i % 2 === 0 ? changeTheScene(i) : { op: 'frame_subject', shotId: 'sh1', subjectIds: [`e${i % 40}`] })],
  ])('never more than the budget, whatever the caps allow to be sent: %s', (_what, op) => {
    const result = applyLayoutOps(doc, Array.from({ length: LAYOUT_LIMITS.opsPerBatch }, (_, i) => op(i)));
    // Every mark is paid for before it is prepared, so the total cannot pass the budget.
    expect(marksPrepared()).toBeLessThanOrEqual(LAYOUT_LIMITS.batchWork);
    if (!result.ok) {
      expect(result.errors).toEqual([expect.objectContaining({ message: expect.stringMatching(/smaller batches/) })]);
      expect(result.errors[0]!.index).toBeGreaterThanOrEqual(0);
    }
  });

  it('a face for everybody in a fight of forty, whose every blow is looked at again', () => {
    const fight = structuredClone(doc);
    fight.scenes[0]!.blocking[0]!.tracks.forEach((track, who) =>
      track.marks.slice(1).forEach((mark) => Object.assign(mark, { gait: 'stand', keepFacing: true, arriveHeading: 0, joints: { torsoX: 0.1 }, hit: { on: `e${(who + 1) % 40}`, move: 'jab', at: 'head', outcome: 'lands' } })),
    );
    const result = applyLayoutOps(fight, Array.from({ length: 40 }, (_, i) => ({ op: 'give_face', entityId: `e${i}` })));
    expect(marksPrepared()).toBeGreaterThan(0);
    expect(marksPrepared()).toBeLessThanOrEqual(LAYOUT_LIMITS.batchWork / 4);
    if (!result.ok) expect(result.errors).toEqual([expect.objectContaining({ message: expect.stringMatching(/smaller batches/) })]);
  });

  it('a batch on a scene of ordinary size is nowhere near the budget, however it is ordered', () => {
    const staged = applyLayoutOps(createLayoutDoc(), [{ op: 'stage_routine', shotId: 'sh1', kind: 'dance', performers: 30, idPrefix: 'd', x: 0, z: 0 }]);
    if (!staged.ok) throw new Error(JSON.stringify(staged.errors));
    prepared.length = 0;
    const ops = Array.from({ length: LAYOUT_LIMITS.opsPerBatch }, (_, i) =>
      i % 2 === 0
        ? { op: 'move_entity', entityId: `d-${(i % 30) + 1}`, headingDeg: i }
        : { op: 'apply_camera_move', shotId: 'sh1', presetId: 'orbit-360', subjectId: `d-${(i % 30) + 1}` },
    );
    const result = applyLayoutOps(staged.doc, ops);
    expect(result.ok, JSON.stringify(result.ok ? null : result.errors)).toBe(true);
    expect(marksPrepared()).toBeLessThan(LAYOUT_LIMITS.batchWork / 20);
  });
});
