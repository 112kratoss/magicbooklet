// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

// What the check of the fixes for the second round found in them (2026-12-24,
// `archive/layout-blender-parity-2026-12-24/review/gaps-findings.md`, "Second round"), each as the
// case that failed before its fix. The numbers in the titles are that file's.

const ok = (ops: unknown[], doc: LayoutDoc = createLayoutDoc()): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const person = (entityId: string, x: number, z: number) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.woman', x, z, label: entityId });
const thing = (entityId: string, assetId: string, x: number, z: number, headingDeg = 0) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, headingDeg, label: entityId });
const shotOf = (doc: LayoutDoc) => doc.scenes[0]!.shots.find((shot) => shot.id === 'sh1')!;
const entityOf = (doc: LayoutDoc, id: string) => doc.scenes[0]!.entities.find((entity) => entity.id === id)!;
const round2 = (value: number) => Math.round(value * 100) / 100;
const drawnAt = (doc: LayoutDoc, id: string, t = 0) => {
  const state = new ShotEvaluator(doc.scenes[0]!, shotOf(doc)).evaluate(t).entities.find((entity) => entity.entityId === id)!;
  return { x: round2(state.position.x), z: round2(state.position.z) };
};
const report = (doc: LayoutDoc) => buildLayoutShotReport(doc, 'sh1');
const sample = (doc: LayoutDoc, id: string) => report(doc).subjects.find((subject) => subject.id === id)!.samples[0]!;
const camera = (mark: Record<string, unknown>) => ({ op: 'set_camera', shotId: 'sh1', mark });

describe('R2: a long vehicle the camera cannot see', () => {
  it('is not in the picture of a camera that stands beside it and looks away', () => {
    // The sides it was looked for at stood as far out as the room it is given among other
    // things (4.8 m for a train car drawn 1.5 m either side): one of them was in front of this
    // camera, in empty air, and the car behind the lens was "in frame", a close-up.
    const doc = ok([thing('train', 'vehicle.train', 0, 0), camera({ x: 3.2, y: 1.6, z: -5, lookAt: { x: 30, y: 1.6, z: -5 }, focalLengthMm: 35 })]);
    expect(sample(doc, 'train').inFrame).toBe(false);
    expect(report(doc).problems.some((problem) => problem.kind === 'never_in_frame' && problem.entityIds?.includes('train'))).toBe(true);
  });

  it('nor is a bus, from just off its side', () => {
    const doc = ok([thing('bus', 'vehicle.bus', 0, 0), camera({ x: 1.9, y: 1.6, z: 0, lookAt: { x: 30, y: 1.6, z: 0 }, focalLengthMm: 35 })]);
    expect(sample(doc, 'bus').inFrame).toBe(false);
  });

  it('and one seen at its far end is sized where it shows (a control: so it was before)', () => {
    // Beside the car's middle, looking along it at 35 mm from 3 m aside: what shows begins where
    // the picture reaches the car, some five metres on, where its 3.6 m of height is a medium
    // shot. Not a close one, which is what its middle beside the lens would make it.
    const doc = ok([thing('train', 'vehicle.train', 0, 0), camera({ x: 3, y: 1.6, z: 0.5, panDeg: 0, tiltDeg: 0, focalLengthMm: 35 })]);
    const seen = sample(doc, 'train');
    expect(seen.inFrame).toBe(true);
    expect(['FS', 'MS']).toContain(seen.size);
  });

  it('is found in a steep shot that ends on its near side, before its middle', () => {
    // Last check of the fixes (U4). Three metres up and three aside, aimed at the door sill at
    // 50 mm: the picture's top edge reaches the bus's middle line below the floor, so the face
    // down the middle alone was not in it, and a bus that fills the top of the picture was
    // "never in frame". (The bus is drawn 1.25 m either side of its middle; this rests on that.)
    const doc = ok([thing('bus', 'vehicle.bus', 0, 0), camera({ x: 3, y: 3, z: 0, lookAt: { x: 1.25, y: 0.5, z: 0 }, focalLengthMm: 50 })]);
    expect(sample(doc, 'bus').inFrame).toBe(true);
    expect(report(doc).problems.some((problem) => problem.kind === 'never_in_frame')).toBe(false);
  });
});

describe('R3: a long vehicle seen from above with its middle out of the picture', () => {
  it('is as large as its length is in the picture, not as its height', () => {
    // Twenty metres up, looking straight down, five metres along the bus from its middle: the
    // middle is out of the picture and the bus runs through more than half of its height. Sized
    // by uprights alone, which are next to nothing from above, it was an extreme wide shot.
    const doc = ok([thing('bus', 'vehicle.bus', 0, 0), camera({ x: 0, y: 20, z: -5, panDeg: 0, tiltDeg: -90, focalLengthMm: 35 })]);
    const seen = sample(doc, 'bus');
    expect(seen.inFrame).toBe(true);
    expect(seen.fill).toBeGreaterThan(1);
    expect(seen.size).not.toBe('EWS');
    expect(seen.size).not.toBe('WS');
  });
});

describe('U2: a long vehicle seen from the side by a camera that looks down a little', () => {
  it('is not sized by its length where its length runs across the picture', () => {
    // Four metres up, tilted down 30 degrees, looking across the bus's tail from beside it: the
    // bus's middle is out of the picture and its end shows. Its 12 m of length was laid along
    // the picture's vertical whichever way the bus faced, and here that is its width: one end of
    // that false reach came almost to the lens, and the bus was an extreme close-up.
    const doc = ok([thing('bus', 'vehicle.bus', 0, 0), camera({ x: 5, y: 4, z: -7.5, panDeg: 90, tiltDeg: -30, focalLengthMm: 35 })]);
    const seen = sample(doc, 'bus');
    expect(seen.inFrame).toBe(true);
    expect(seen.fill).toBeLessThan(3);
    expect(['FS', 'MS']).toContain(seen.size);
  });
});

describe('a thing seen from above with its middle in the picture', () => {
  // Last check of the fixes: the share of its length a long thing was given across the picture
  // was applied here too, where nothing had been wrong, and to every kind of long thing. A car
  // across an overhead picture became an extreme wide shot. It is sized here as it always was.
  it('is sized as it was before this branch: a car across the picture is a medium shot', () => {
    const doc = ok([thing('car', 'vehicle.sedan', 0, 0, 90), camera({ x: 0, y: 8, z: 0, panDeg: 0, tiltDeg: -90, focalLengthMm: 35 })]);
    const seen = sample(doc, 'car');
    expect(seen.inFrame).toBe(true);
    expect(seen.size).toBe('MS');
  });
});

describe('R4: a rider that has marks of its own, moved, turned or sized after what it rides has moved', () => {
  const marked = ok([
    thing('car', 'vehicle.sedan', 0, 0),
    person('p', 0.4, 0),
    { op: 'attach_entity', entityId: 'p', parentId: 'car' },
    { op: 'set_marks', shotId: 'sh1', entityId: 'p', marks: [{ time: 0, x: 0.4, z: 0, gait: 'stand' }, { time: 4, x: 1, z: 0, gait: 'walk' }] },
    { op: 'move_entity', entityId: 'car', x: 10 },
  ]);
  const freed = (doc: LayoutDoc) => ok([{ op: 'set_marks', shotId: 'sh1', entityId: 'p', marks: [] }], doc);

  it('keeps its seat (or this file tests nothing)', () => {
    expect(round2(entityOf(marked, 'p').attachedLocal!.x)).toBe(0.4);
    expect(drawnAt(freed(marked), 'p').x).toBe(10.4);
  });

  it('keeps its seat through a turn, and rides from it again once its marks are gone', () => {
    // The whole seat was made again from its stored place, which is where its marks are and not
    // where it sits: 0.4 - 10. Its marks cleared, it rode 9.6 m from the car.
    const turned = ok([{ op: 'move_entity', entityId: 'p', headingDeg: 90 }], marked);
    expect(entityOf(turned, 'p').attachedLocal).toEqual(entityOf(marked, 'p').attachedLocal);
    expect(drawnAt(freed(turned), 'p').x).toBe(10.4);
  });

  it('keeps its seat through a change of size', () => {
    const sized = ok([{ op: 'move_entity', entityId: 'p', scale: 1.1 }], marked);
    expect(round2(entityOf(sized, 'p').attachedLocal!.x)).toBe(0.4);
  });

  it('is moved at its marks, and its seat stays where it is on what it rides', () => {
    // It does not ride while it has marks: a move of it moves its walk. Its seat is where it goes
    // back to, and is not the walk's to take along.
    const nudged = ok([{ op: 'move_entity', entityId: 'p', x: entityOf(marked, 'p').transform.position.x + 0.5 }], marked);
    expect(entityOf(nudged, 'p').attachedLocal).toEqual(entityOf(marked, 'p').attachedLocal);
    expect(drawnAt(nudged, 'p').x).toBe(0.9);
    expect(drawnAt(freed(nudged), 'p').x).toBe(10.4);
  });

  it('keeps its seat when it is moved together with what it rides', () => {
    // Last check of the fixes (U1): the drag gives a marked rider a move of its own beside its
    // vehicle's. The seat went by that move as well, on a vehicle that had gone the same way:
    // three metres off its seat once its marks were cleared.
    const together = ok(
      [
        { op: 'move_entity', entityId: 'car', x: 13 },
        { op: 'move_entity', entityId: 'p', x: entityOf(marked, 'p').transform.position.x + 3 },
      ],
      marked,
    );
    expect(entityOf(together, 'p').attachedLocal).toEqual(entityOf(marked, 'p').attachedLocal);
    expect(drawnAt(together, 'p').x).toBe(3.4);
    expect(drawnAt(freed(together), 'p').x).toBe(13.4);
  });
});
