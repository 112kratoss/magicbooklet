// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { shotsTouchedBy, viewLayout } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import type { LayoutOp } from '@/lib/layout-op-schemas';
import { applyLayoutOps, layoutEntityPlace } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

// What the review of the branch that closed the feature review's gaps found in it (2026-12-24,
// `archive/layout-blender-parity-2026-12-24/review/gaps-findings.md`), each as the case that
// failed before its fix. The numbers in the titles are that file's.

const ok = (ops: unknown[], doc: LayoutDoc = createLayoutDoc()): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const person = (entityId: string, x: number, z: number) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.woman', x, z, label: entityId });
const thing = (entityId: string, assetId: string, x: number, z: number, headingDeg = 0) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, headingDeg, label: entityId });
const shotOf = (doc: LayoutDoc, shotId = 'sh1') => doc.scenes[0]!.shots.find((shot) => shot.id === shotId)!;
const entityOf = (doc: LayoutDoc, id: string) => doc.scenes[0]!.entities.find((entity) => entity.id === id)!;
const marksOf = (doc: LayoutDoc, id: string) => doc.scenes[0]!.blocking[0]!.tracks.find((track) => track.entityId === id)?.marks ?? [];
const round2 = (value: number) => Math.round(value * 100) / 100;
const drawnAt = (doc: LayoutDoc, id: string, t = 0) => {
  const state = new ShotEvaluator(doc.scenes[0]!, shotOf(doc)).evaluate(t).entities.find((entity) => entity.entityId === id)!;
  return { x: round2(state.position.x), z: round2(state.position.z), headingDeg: Math.round((state.heading * 180) / Math.PI) };
};
const storedAt = (doc: LayoutDoc, id: string) => {
  const { position } = entityOf(doc, id).transform;
  return { x: round2(position.x), z: round2(position.z) };
};
const walk = (entityId: string, xs: [number, number]) => ({
  op: 'set_marks',
  shotId: 'sh1',
  entityId,
  marks: [
    { time: 0, x: xs[0], z: 0, gait: 'stand' },
    { time: 4, x: xs[1], z: 0, gait: 'walk' },
  ],
});

describe('I1: a rider with marks of its own, when its vehicle moves', () => {
  // The engine draws a rider that has marks at its marks, from the first of them on: it does not
  // ride. So its vehicle's move carries neither it nor the place its marks are measured from.
  const walking = ok([thing('car', 'vehicle.sedan', 0, 0), person('p', 0.4, 0), { op: 'attach_entity', entityId: 'p', parentId: 'car' }, walk('p', [0.4, 1])]);
  const carMoved = ok([{ op: 'move_entity', entityId: 'car', x: 10 }], walking);

  it('stays where its marks have it, and its stored place stays with its marks', () => {
    expect(drawnAt(carMoved, 'p')).toMatchObject({ x: 0.4, z: 0 });
    expect(marksOf(carMoved, 'p').map((mark) => round2(mark.position.x))).toEqual([0.4, 1]);
    expect(storedAt(carMoved, 'p')).toEqual({ x: 0.4, z: 0 });
  });

  it('is then moved by as much as it is asked to be, marks and all', () => {
    const moved = ok([{ op: 'move_entity', entityId: 'p', x: 2 }], carMoved);
    expect(marksOf(moved, 'p').map((mark) => round2(mark.position.x))).toEqual([2, 2.6]);
    expect(drawnAt(moved, 'p')).toMatchObject({ x: 2, z: 0 });
  });

  it('is placed, for whoever asks, where it is stored', () => {
    const place = layoutEntityPlace(carMoved.scenes[0]!, entityOf(carMoved, 'p'));
    expect(round2(place.position.x)).toBe(0.4);
  });

  it('is left as stored by the first edit of a layout that holds one', () => {
    // An old layout: the car's place was moved without anything else.
    const old = JSON.parse(JSON.stringify(walking)) as LayoutDoc;
    entityOf(old, 'car').transform.position.x = 10;
    const relabelled = ok([{ op: 'set_label', entityId: 'car', label: 'Car' }], old);
    expect(storedAt(relabelled, 'p')).toEqual({ x: 0.4, z: 0 });
    expect(marksOf(relabelled, 'p').map((mark) => round2(mark.position.x))).toEqual([0.4, 1]);
  });

  it('rides again, from where it sits, once its marks are gone', () => {
    const riding = ok([{ op: 'set_marks', shotId: 'sh1', entityId: 'p', marks: [] }, { op: 'move_entity', entityId: 'p', z: 0.2 }], carMoved);
    // Its seat is as it was taken, 0.4 m from the car, which is at 10: the move is from there.
    expect(drawnAt(riding, 'p')).toMatchObject({ x: 10.4, z: 0.2 });
  });
});

describe('B4: a rider seated on a vehicle whose first mark is not where the vehicle was placed', () => {
  // The car was placed at the origin and its marks start five metres along x: it is drawn there.
  const driving = ok([thing('car', 'vehicle.sedan', 0, 0, -90), { op: 'set_marks', shotId: 'sh1', entityId: 'car', marks: [{ time: 0, x: 5, z: 0, faceHeadingDeg: -90 }, { time: 4, x: 9, z: 0 }] }]);

  it('sits where it was placed beside it, not as far off as the car is from its stored place', () => {
    expect(drawnAt(driving, 'car')).toMatchObject({ x: 5, z: 0 });
    const seated = ok([person('p', 5.4, 0.3), { op: 'attach_entity', entityId: 'p', parentId: 'car' }], driving);
    expect(drawnAt(seated, 'p')).toMatchObject({ x: 5.4, z: 0.3 });
    expect(storedAt(seated, 'p')).toEqual({ x: 5.4, z: 0.3 });
    // And goes with it.
    expect(drawnAt(seated, 'p', 4)).toMatchObject({ x: 9.4, z: 0.3 });
  });

  it('is moved from there, and stays there through an edit elsewhere', () => {
    const seated = ok([person('p', 5.4, 0.3), { op: 'attach_entity', entityId: 'p', parentId: 'car' }], driving);
    const nudged = ok([{ op: 'move_entity', entityId: 'p', z: 0.5 }], seated);
    expect(drawnAt(nudged, 'p')).toMatchObject({ x: 5.4, z: 0.5 });
    const relabelled = ok([{ op: 'set_label', entityId: 'car', label: 'Car' }], nudged);
    expect(storedAt(relabelled, 'p')).toEqual({ x: 5.4, z: 0.5 });
  });
});

describe('N6: a rider given a routine', () => {
  // Two people on the bed of a pickup, one of them facing its side, given a dance: a dance turns
  // its people to face one way. (A fight turns them by their marks and leaves them placed as they were.)
  const seated = ok([
    thing('stage', 'vehicle.pickup', 0, 0),
    person('p', 0.4, 0),
    { ...person('q', -0.4, 0), headingDeg: 90 },
    { op: 'attach_entity', entityId: 'p', parentId: 'stage' },
    { op: 'attach_entity', entityId: 'q', parentId: 'stage' },
  ]);
  const dancing = ok([{ op: 'choreograph_entities', shotId: 'sh1', kind: 'dance', entityIds: ['p', 'q'], seed: 7 }], seated);
  const turned = (['p', 'q'] as const).filter((id) => Math.abs(entityOf(dancing, id).transform.rotationY - entityOf(seated, id).transform.rotationY) > 0.01);

  it('is turned by it (or this file tests nothing)', () => {
    expect(turned.length).toBeGreaterThan(0);
  });

  it('keeps the heading the routine gave it through the next edit', () => {
    const after = ok([{ op: 'set_label', entityId: 'stage', label: 'Stage' }], dancing);
    for (const id of turned) expect(entityOf(after, id).transform.rotationY).toBe(entityOf(dancing, id).transform.rotationY);
  });

  it('has a seat that says the same as its heading', () => {
    const stage = entityOf(dancing, 'stage');
    for (const id of turned) {
      const rider = entityOf(dancing, id);
      expect(rider.attachedLocal!.rotY).toBeCloseTo(rider.transform.rotationY - stage.transform.rotationY, 9);
    }
  });
});

describe('I2 and I3: the shot report, of a long vehicle whose middle is out of the picture', () => {
  const report = (doc: LayoutDoc) => buildLayoutShotReport(doc, 'sh1');
  const sample = (doc: LayoutDoc, id: string) => report(doc).subjects.find((subject) => subject.id === id)!.samples[0]!;

  it('I2: is sized by the part that shows, not by its middle beside the lens', () => {
    // The camera stands beside the car's middle, half a metre behind it, and looks along the car:
    // the middle is at arm's length, out of the picture; what shows is metres away.
    const doc = ok([thing('train', 'vehicle.train', 0, 0), { op: 'set_camera', shotId: 'sh1', mark: { x: 3, y: 1.6, z: 0.5, panDeg: 0, tiltDeg: 0, focalLengthMm: 35 } }]);
    const seen = sample(doc, 'train');
    expect(seen.inFrame).toBe(true);
    expect(seen.fill).toBeLessThan(2);
    expect(seen.size).not.toBe('ECU');
    expect(seen.size).not.toBe('CU');
  });

  it('I3: is in frame in a tight shot on its side, between the places it was looked for', () => {
    // 85 mm, three metres from the bus's side, aimed between its floor and roof and between two
    // of the uprights it used to be looked for along.
    const doc = ok([thing('bus', 'vehicle.bus', 0, 0), { op: 'set_camera', shotId: 'sh1', mark: { x: 3.2, y: 1.2, z: -2.5, lookAt: { x: 0, y: 1.2, z: -2.5 }, focalLengthMm: 85 } }]);
    expect(report(doc).problems.filter((problem) => problem.kind === 'never_in_frame')).toEqual([]);
    const seen = sample(doc, 'bus');
    expect(seen.inFrame).toBe(true);
    // The picture is all bus: it is where the picture's middle is.
    expect(seen.screen!.x).toBeCloseTo(0.5, 1);
    expect(seen.screen!.y).toBeCloseTo(0.5, 1);
  });

  it('is still out of frame beside the picture, and behind the lens', () => {
    const beside = ok([thing('bus', 'vehicle.bus', 0, 0), { op: 'set_camera', shotId: 'sh1', mark: { x: 3.2, y: 1.2, z: -2.5, lookAt: { x: 30, y: 1.2, z: -2.5 }, focalLengthMm: 85 } }]);
    expect(sample(beside, 'bus').inFrame).toBe(false);
    const above = ok([thing('bus', 'vehicle.bus', 0, 0), { op: 'set_camera', shotId: 'sh1', mark: { x: 3.2, y: 9, z: -2.5, lookAt: { x: 0, y: 30, z: -2.5 }, focalLengthMm: 85 } }]);
    expect(sample(above, 'bus').inFrame).toBe(false);
  });
});

describe('N11: a rider left behind in an older layout, as an agent is shown it', () => {
  it('is where it sits', () => {
    const seated = ok([thing('car', 'vehicle.sedan', 0, 0), person('p', 0.4, 0), { op: 'attach_entity', entityId: 'p', parentId: 'car' }]);
    const stale = JSON.parse(JSON.stringify(seated)) as LayoutDoc;
    entityOf(stale, 'car').transform.position.x = 10;
    const entities = (viewLayout(stale).scenes[0] as { entities: Array<{ entity_id: string; x: number }> }).entities;
    expect(entities.find((entity) => entity.entity_id === 'p')!.x).toBe(10.4);
  });
});

describe('N12: the shots reported on for a subject moved to another scene under the same id', () => {
  it('are the shots of the scene it left as well as of the one it is in', () => {
    const two = ok([thing('car', 'vehicle.sedan', 0, 0), { op: 'create_scene', sceneId: 'sc2', shotId: 'sh9', name: 'Night' }]);
    const moved: LayoutOp[] = [
      { op: 'remove_entity', entityId: 'car' },
      { op: 'add_entity', sceneId: 'sc2', entityId: 'car', assetId: 'vehicle.sedan', x: 1, z: 1 },
    ];
    const after = ok(moved, two);
    expect(shotsTouchedBy(moved, after, two).sort()).toEqual(['sh1', 'sh9']);
  });

  it('are only its scene\'s for one taken away and put back where it was', () => {
    const two = ok([thing('car', 'vehicle.sedan', 0, 0), { op: 'create_scene', sceneId: 'sc2', shotId: 'sh9', name: 'Night' }]);
    const again: LayoutOp[] = [
      { op: 'remove_entity', entityId: 'car' },
      { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.sedan', x: 1, z: 1 },
    ];
    expect(shotsTouchedBy(again, ok(again, two), two)).toEqual(['sh1']);
  });
});
