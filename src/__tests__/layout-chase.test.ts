// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_LIMITS, type LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { bodyPoints, mannequinRig } from '@/lib/layout-mannequin';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

// The ready-made foot chase. The engine's own ran a person at 97 m/s between two marks, stood
// everyone on one spot to begin with and ran away from the heading it was given: each is a measure here.

const ENDINGS = ['caught', 'escape'] as const;
const chase = (more: object = {}) => ({ op: 'stage_routine', shotId: 'sh1', kind: 'chase', performers: 3, idPrefix: 'r', x: 0, z: 0, seed: 1, ...more });

function staged(durationS: number, ops: unknown[]): LayoutDoc {
  const result = applyLayoutOps(createLayoutDoc(), [{ op: 'update_shot', shotId: 'sh1', durationS }, ...ops]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}
function frames(doc: LayoutDoc) {
  const scene = doc.scenes[0]!;
  const shot = scene.shots[0]!;
  const evaluator = new ShotEvaluator(scene, shot);
  return Array.from({ length: Math.round(shot.duration * 24) + 1 }, (_, frame) => evaluator.evaluate(frame / 24).entities);
}
const apart = (a: { position: { x: number; z: number } }, b: { position: { x: number; z: number } }): number =>
  Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z);
const marksOf = (doc: LayoutDoc, id: string) => doc.scenes[0]!.blocking[0]!.tracks.find((track) => track.entityId === id)!.marks;

describe('the ready-made foot chase', () => {
  const cases = ENDINGS.flatMap((ending) => [2, 3, 6].flatMap((performers) => [1, 4, 8, 60].map((durationS) => [ending, performers, durationS] as const)));

  it.each(cases)('%s, %i people, %i s: nobody faster than a person runs, nobody inside anybody', (ending, performers, durationS) => {
    for (const seed of durationS === 60 ? [1] : [1, 2, 3]) {
      const doc = staged(durationS, [chase({ ending, performers, seed })]);
      const film = frames(doc);
      let fastest = 0;
      let closest = Infinity;
      film.forEach((people, frame) => {
        people.forEach((one, i) => {
          if (frame > 0) fastest = Math.max(fastest, apart(one, film[frame - 1]![i]!) * 24);
          for (const other of people.slice(i + 1)) closest = Math.min(closest, apart(one, other));
        });
      });
      expect(fastest).toBeLessThan(7.6);
      expect(fastest).toBeGreaterThan(3);
      expect(closest).toBeGreaterThan(1);
      expect(buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind !== 'never_in_frame')).toEqual([]);
      expect(validateLayoutDoc(doc)).toEqual([]);
      for (const { marks } of doc.scenes[0]!.blocking[0]!.tracks) {
        expect(marks.length).toBeLessThanOrEqual(LAYOUT_LIMITS.marksPerTrack);
        expect(marks.at(-1)!.time).toBeCloseTo(durationS, 6);
      }
    }
  });

  it.each([
    [0, 0, -1],
    [90, -1, 0],
    [180, 0, 1],
  ])('runs the way it is headed: %i degrees', (headingDeg, x, z) => {
    const film = frames(staged(8, [chase({ headingDeg, x: 4, z: 2 })]));
    const runner = [film[0]![0]!, film.at(-1)![0]!];
    expect(runner[0]!.position).toMatchObject({ x: expect.closeTo(4, 6), z: expect.closeTo(2, 6) });
    const covered = (runner[1]!.position.x - 4) * x + (runner[1]!.position.z - 2) * z;
    expect(covered).toBeGreaterThan(20);
    // Everybody else starts behind them.
    for (const pursuer of film[0]!.slice(1)) expect((pursuer.position.x - 4) * x + (pursuer.position.z - 2) * z).toBeLessThan(-3);
  });

  it('caught: both end on the ground and stay there', () => {
    const film = frames(staged(8, [chase({ ending: 'caught' })]));
    const height = (frame: number, i: number): number => bodyPoints(mannequinRig('person.man'), film[frame]![i]!.joints ?? {}).pelvis.y;
    for (const i of [0, 1]) for (let frame = Math.ceil(7.35 * 24); frame < film.length; frame++) expect(height(frame, i), `person ${i}, frame ${frame}`).toBeLessThan(0.4);
    expect(apart(film.at(-1)![0]!, film.at(-1)![1]!)).toBeLessThan(2);
  });

  it('escape: the gap opens, and the pursuers stop, bent over, while the runner runs on', () => {
    const film = frames(staged(8, [chase({ ending: 'escape' })]));
    expect(apart(film.at(-1)![0]!, film.at(-1)![1]!)).toBeGreaterThan(8);
    expect(apart(film.at(-1)![0]!, film.at(-13)![0]!)).toBeGreaterThan(2);
    for (const pursuer of [1, 2]) {
      expect(apart(film.at(-1)![pursuer]!, film.at(-13)![pursuer]!)).toBeLessThan(0.05);
      expect(film.at(-1)![pursuer]!.joints!.torsoX).toBeLessThan(-0.5);
    }
  });

  it('runs away from somebody after them who stands in the way they face, on the floor they stand on', () => {
    const person = (entityId: string, x: number, z: number) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.man', x, y: 2, z });
    const ops = [person('a', 0, 0), person('b', 0.5, -3), { op: 'choreograph_entities', shotId: 'sh1', entityIds: ['a', 'b'], kind: 'chase', seed: 1 }];
    const doc = staged(8, ops);
    const film = frames(doc);
    expect(Math.min(...film.map(([a, b]) => apart(a!, b!)))).toBeGreaterThan(1);
    expect(film[Math.round(24 * 5)]![0]!.position.z).toBeGreaterThan(8);
    expect(film[0]![0]!.position.y).toBe(2);
    expect(film.at(-1)![0]!.position.y).toBe(2);
    const result = applyLayoutOps(createLayoutDoc(), ops);
    expect(result.ok && result.progress.at(-1)).toBe('Choreographed a chase for a, b: "a" runs away from the others, who stand in the way they faced');
    // With nobody there, the way they face, and nothing is said.
    const behind = applyLayoutOps(createLayoutDoc(), [person('a', 0, 0), person('b', 0.5, 3), ops[2]]);
    expect(behind.ok && behind.progress.at(-1)).toBe('Choreographed a chase for a, b');
  });

  it('gives the same chase for a seed, and another for another', () => {
    expect(staged(8, [chase()])).toEqual(staged(8, [chase()]));
    expect(marksOf(staged(8, [chase({ seed: 2 })]), 'r-1')).not.toEqual(marksOf(staged(8, [chase()]), 'r-1'));
  });

  it('names and labels its people as it did', () => {
    const { entities } = staged(8, [chase({ labels: ['One'] })]).scenes[0]!;
    expect(entities.map((entity) => entity.name)).toEqual(['Runner', 'Pursuer 1', 'Pursuer 2']);
    expect(entities[0]!.label).toEqual({ text: 'One', color: '#e5484d' });
    expect(entities[1]!.label).toBeUndefined();
  });

  it('sets people already on the stage running, the first of them from where they stand', () => {
    const person = (entityId: string, x: number, z: number) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.man', x, z });
    const doc = staged(10, [person('a', 5, 5), person('b', 5, 9), { op: 'choreograph_entities', shotId: 'sh1', entityIds: ['a', 'b'], kind: 'chase', seed: 1 }]);
    const film = frames(doc);
    expect(film[0]![0]!.position).toMatchObject({ x: expect.closeTo(5, 6), z: expect.closeTo(5, 6) });
    expect(film.at(-1)![0]!.position.z).toBeLessThan(-15);
    expect(buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind === 'impossible_speed')).toEqual([]);
  });
});
