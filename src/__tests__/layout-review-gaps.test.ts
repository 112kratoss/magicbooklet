// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { shotsTouchedBy } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import type { LayoutOp } from '@/lib/layout-op-schemas';
import { applyLayoutOps, layoutEntityPlace } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

// The faults the review of the whole feature recorded and left open (2026-12-24), each as the
// case that failed before its fix.

const ok = (ops: unknown[], doc: LayoutDoc = createLayoutDoc()): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const person = (entityId: string, x: number, z: number) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.woman', x, z, label: entityId });
const thing = (entityId: string, assetId: string, x: number, z: number, headingDeg = 0) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, headingDeg, label: entityId });
const shotOf = (doc: LayoutDoc, shotId = 'sh1') => doc.scenes[0]!.shots.find((shot) => shot.id === shotId)!;
const entityOf = (doc: LayoutDoc, id: string) => doc.scenes[0]!.entities.find((entity) => entity.id === id)!;
const round2 = (value: number) => Math.round(value * 100) / 100;
/** Where the shot has a subject at a moment: what the view draws and a clip films. */
const drawnAt = (doc: LayoutDoc, id: string, t = 0) => {
  const state = new ShotEvaluator(doc.scenes[0]!, shotOf(doc)).evaluate(t).entities.find((entity) => entity.entityId === id)!;
  return { x: round2(state.position.x), z: round2(state.position.z), headingDeg: Math.round((state.heading * 180) / Math.PI) };
};
const storedAt = (doc: LayoutDoc, id: string) => {
  const { position } = entityOf(doc, id).transform;
  return { x: round2(position.x), z: round2(position.z) };
};

describe('the shot report, of a long vehicle', () => {
  // A train car is 24 m from end to end, along z. The camera stands beside its front end and
  // looks at that end: the car's middle is 58 degrees off the lens's axis, outside a 35 mm frame.
  const atItsEnd = [
    thing('train', 'vehicle.train', 0, 0),
    { op: 'set_camera', shotId: 'sh1', mark: { x: 8, y: 1.6, z: -10, lookAt: { x: 0, y: 1.6, z: -11 }, focalLengthMm: 35 } },
  ];
  const report = (doc: LayoutDoc) => buildLayoutShotReport(doc, 'sh1');

  it('seen at one end is in frame', () => {
    const seen = report(ok(atItsEnd));
    expect(seen.problems.filter((problem) => problem.kind === 'never_in_frame')).toEqual([]);
    const train = seen.subjects.find((subject) => subject.id === 'train')!;
    expect(train.inFrameShare).toBe(1);
    // Where it is on the screen is where the part that shows is: inside the picture.
    const { screen } = train.samples[0]!;
    expect(screen!.x).toBeGreaterThanOrEqual(0);
    expect(screen!.x).toBeLessThanOrEqual(1);
  });

  it('is still never in frame with the camera turned away from all of it', () => {
    const away = ok([thing('train', 'vehicle.train', 0, 0), { op: 'set_camera', shotId: 'sh1', mark: { x: 8, y: 1.6, z: -10, lookAt: { x: 30, y: 1.6, z: -10 }, focalLengthMm: 35 } }]);
    expect(report(away).problems.filter((problem) => problem.kind === 'never_in_frame').map((problem) => problem.entityIds)).toEqual([['train']]);
  });

  it('leaves a person, who has no length, as they were: beside the frame is out of it', () => {
    const beside = ok([person('ana', 0, 0), { op: 'set_camera', shotId: 'sh1', mark: { x: 8, y: 1.6, z: -10, lookAt: { x: 0, y: 1.6, z: -11 }, focalLengthMm: 35 } }]);
    expect(report(beside).problems.filter((problem) => problem.kind === 'never_in_frame').map((problem) => problem.entityIds)).toEqual([['ana']]);
  });
});

describe('a rider, after its vehicle has been moved without it', () => {
  const seated = ok([thing('car', 'vehicle.sedan', 0, 0), person('p', 0.4, 0), { op: 'attach_entity', entityId: 'p', parentId: 'car' }]);
  const carMoved = ok([{ op: 'move_entity', entityId: 'car', x: 10 }], seated);

  it('has gone with it: its stored place is where it sits', () => {
    expect(drawnAt(carMoved, 'p')).toMatchObject({ x: 10.4, z: 0 });
    expect(storedAt(carMoved, 'p')).toEqual({ x: 10.4, z: 0 });
    // The seat is what carried it, and is as it was.
    expect(entityOf(carMoved, 'p').attachedLocal).toEqual(entityOf(seated, 'p').attachedLocal);
  });

  it('turns in its seat: a turn alone leaves it where it sits', () => {
    const turned = ok([{ op: 'move_entity', entityId: 'p', headingDeg: 90 }], carMoved);
    // Seated again from the place it was stored at, it was put ten metres behind the car.
    expect(drawnAt(turned, 'p')).toEqual({ x: 10.4, z: 0, headingDeg: 90 });
  });

  it('moved along one axis keeps the other', () => {
    const slid = ok([{ op: 'move_entity', entityId: 'p', z: 0.3 }], carMoved);
    expect(drawnAt(slid, 'p')).toMatchObject({ x: 10.4, z: 0.3 });
  });

  it('goes with a vehicle that is turned, round the vehicle', () => {
    // Heading 90 faces -X: what was 0.4 m to the car's right (+X) is now 0.4 m toward -Z.
    const carTurned = ok([{ op: 'move_entity', entityId: 'car', headingDeg: 90 }], carMoved);
    expect(drawnAt(carTurned, 'p')).toMatchObject({ x: 10, z: -0.4 });
    expect(storedAt(carTurned, 'p')).toEqual({ x: 10, z: -0.4 });
  });

  it('starts its own marks from where it sits', () => {
    const walks = ok([{ op: 'add_mark', shotId: 'sh1', entityId: 'p', mark: { time: 3, x: 14, z: 0, gait: 'walk' } }], carMoved);
    const [start] = walks.scenes[0]!.blocking[0]!.tracks.find((track) => track.entityId === 'p')!.marks;
    // From the place it was stored at, it began the shot ten metres away from its seat.
    expect(start).toMatchObject({ time: 0, position: { x: 10.4, y: 0, z: 0 } });
  });

  it('is seated on another vehicle from where it sits on this one', () => {
    const second = ok([thing('van', 'vehicle.van', 10.4, 3), { op: 'attach_entity', entityId: 'p', parentId: 'van' }], carMoved);
    expect(drawnAt(second, 'p')).toMatchObject({ x: 10.4, z: 0 });
  });

  it('on a rider of a rider, goes with the vehicle under both', () => {
    const stacked = ok([
      thing('truck', 'vehicle.pickup', 0, 0),
      thing('crate', 'prop.crate', 0, 1),
      person('p', 0.3, 1),
      { op: 'attach_entity', entityId: 'crate', parentId: 'truck' },
      { op: 'attach_entity', entityId: 'p', parentId: 'crate' },
      { op: 'move_entity', entityId: 'truck', x: 20 },
    ]);
    expect(storedAt(stacked, 'crate')).toEqual({ x: 20, z: 1 });
    expect(storedAt(stacked, 'p')).toEqual({ x: 20.3, z: 1 });
    expect(drawnAt(ok([{ op: 'move_entity', entityId: 'p', headingDeg: 45 }], stacked), 'p')).toMatchObject({ x: 20.3, z: 1 });
  });

  describe('in a layout stored before riders went with their vehicles', () => {
    // As the operations left it until now: the car's place moved, the rider's stored place not.
    const stale = JSON.parse(JSON.stringify(seated)) as LayoutDoc;
    entityOf(stale, 'car').transform.position.x = 10;

    it('is found where it sits, not where it was stored', () => {
      expect(storedAt(stale, 'p')).toEqual({ x: 0.4, z: 0 });
      const place = layoutEntityPlace(stale.scenes[0]!, entityOf(stale, 'p'));
      expect({ x: round2(place.position.x), z: round2(place.position.z) }).toEqual({ x: 10.4, z: 0 });
    });

    it('is moved from where it sits, and its stored place is put right by the first edit', () => {
      expect(drawnAt(ok([{ op: 'move_entity', entityId: 'p', headingDeg: 90 }], stale), 'p')).toEqual({ x: 10.4, z: 0, headingDeg: 90 });
      const relabelled = ok([{ op: 'set_label', entityId: 'car', label: 'Car' }], stale);
      expect(storedAt(relabelled, 'p')).toEqual({ x: 10.4, z: 0 });
      expect(drawnAt(relabelled, 'p')).toMatchObject({ x: 10.4, z: 0 });
    });
  });

  it('leaves a layout whose riders are where they sit byte for byte as it was', () => {
    // Nothing is rewritten for the sake of it: the same document comes back from an edit elsewhere.
    const turned = ok([thing('car', 'vehicle.sedan', 3, -2, 37), person('p', 3.3, -1.8), { op: 'attach_entity', entityId: 'p', parentId: 'car' }]);
    const after = ok([{ op: 'update_shot', shotId: 'sh1', name: 'Wide' }], turned);
    expect(JSON.stringify(entityOf(after, 'p'))).toBe(JSON.stringify(entityOf(turned, 'p')));
  });
});

describe("the shots an agent's edit is reported on, told what the layout held before it", () => {
  // Five shots of the first scene, then a second scene with a car: a report holds four shots.
  const before = ok([
    person('ana', 0, 0),
    ...['sh2', 'sh3', 'sh4', 'sh5'].map((shotId) => ({ op: 'create_shot', sceneId: 'sc1', shotId })),
    { op: 'create_scene', sceneId: 'sc2', shotId: 'sh9' },
    { op: 'add_entity', sceneId: 'sc2', entityId: 'car', assetId: 'vehicle.sedan', x: 0, z: 0, label: 'car' },
  ]);
  const removal = [{ op: 'remove_entity', entityId: 'car' }] as LayoutOp[];

  it('are the shots of the scene a removed subject stood in, and no other scene\'s', () => {
    // Without the document from before, every scene counted and the first scene's five came first.
    expect(shotsTouchedBy(removal, ok(removal, before))).toEqual(['sh1', 'sh2', 'sh3', 'sh4', 'sh5', 'sh9']);
    expect(shotsTouchedBy(removal, ok(removal, before), before)).toEqual(['sh9']);
  });

  it('still put a shot the batch names before the removal\'s scene', () => {
    const ops = [...removal, { op: 'update_shot', shotId: 'sh3', name: 'Close' }] as LayoutOp[];
    // A shot that is only renamed changes no other shot of its scene.
    expect(shotsTouchedBy(ops, ok(ops, before), before)).toEqual(['sh3', 'sh9']);
  });

  it('are the shots of the scene a batch placed something in and took it away from again', () => {
    // The document from before never held it: the placing names its scene.
    const ops = [{ op: 'add_entity', sceneId: 'sc2', entityId: 'van', assetId: 'vehicle.van', x: 3, z: 0 }, { op: 'remove_entity', entityId: 'van' }] as LayoutOp[];
    expect(shotsTouchedBy(ops, ok(ops, before), before)).toEqual(['sh9']);
  });

  it('count every scene for a removal neither the document before nor the batch explains', () => {
    const unknown = [{ op: 'remove_entity', entityId: 'ghost' }] as LayoutOp[];
    expect(shotsTouchedBy(unknown, before, before)).toEqual(['sh1', 'sh2', 'sh3', 'sh4', 'sh5', 'sh9']);
  });
});
