// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { applyLayoutOps } from '@/lib/layout-ops';
import { followParents, poseStandIns, trackedEntityIds, type PosedStandIn } from '@/lib/layout-scene-pose';
import { layoutSeats } from '@/lib/layout-seats';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { Scene } from '@/vendor/blockout/engine/types';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

// A person whose height was given in metres is that height in everything they do. Each test here
// fails if the height is left out where it says: the same person at their natural size is no pass.
type Op = Record<string, unknown>;
const NATURAL = 1.78;
const TALL = 5.34;

const man = (entityId: string, x: number, more: Op = {}): Op => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.man', x, z: 0, label: entityId.toUpperCase(), ...more });
const long: Op = { op: 'update_shot', shotId: 'sh1', durationS: 14 };

function staged(...ops: Op[]): LayoutDoc {
  const applied = applyLayoutOps(createLayoutDoc({ docId: 'sized', name: 'Sized' }), ops);
  if (!applied.ok) throw new Error(JSON.stringify(applied.errors));
  expect(validateLayoutDoc(applied.doc)).toEqual([]);
  return applied.doc;
}

/** The scene as it is drawn at a moment: the box of each stand-in, and of a part of one. */
function drawn(doc: LayoutDoc, time: number) {
  const scene = doc.scenes[0]! as Scene;
  const shot = scene.shots[0]!;
  const tracked = trackedEntityIds(scene, shot);
  const standIns = new Map<string, PosedStandIn>(
    scene.entities.map((entity) => {
      const built = buildAsset(entity.assetId, entity.params, entity.parts);
      const root = new THREE.Group();
      root.scale.setScalar(entity.transform.scale);
      root.add(built.group);
      return [entity.id, { entity, built: built as PosedStandIn['built'], root }];
    }),
  );
  poseStandIns(standIns, new ShotEvaluator(scene, shot).evaluate(time), time, tracked);
  followParents(standIns, tracked);
  return (id: string): THREE.Box3 => {
    const { root } = standIns.get(id)!;
    root.updateMatrixWorld(true);
    return new THREE.Box3().setFromObject(root, true);
  };
}
const sides = ({ min, max }: THREE.Box3) => ({ low: min.y, tall: max.y - min.y, long: Math.max(max.x - min.x, max.z - min.z) });

describe('a person whose height is given in metres', () => {
  it('fights at that height: the blow lands on a head as high as theirs is, and they stand as far apart as people that size do', () => {
    const doc = staged(long, man('ana', -2, { heightM: TALL }), man('ben', 2, { heightM: TALL }), {
      op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 3, by: 'ana', on: 'ben', move: 'cross', at: 'head', outcome: 'staggers' }],
    });
    const { hits, problems } = buildLayoutShotReport(doc, 'sh1');
    expect(hits).toHaveLength(1);
    expect(problems.map((problem) => problem.kind)).not.toContain('blow_misses');
    const box = drawn(doc, 3);
    expect(sides(box('ana')).tall).toBeGreaterThan(TALL * 0.8);
    // The fist is out as far as the other's head, which nobody of an ordinary height is.
    const fist = box('ana').max.x;
    expect(fist).toBeGreaterThan(box('ben').min.x);
    expect(box('ben').getCenter(new THREE.Vector3()).x - box('ana').getCenter(new THREE.Vector3()).x).toBeGreaterThan(1.3);
  });

  it('fights one of another height by what each can reach, or is refused in words that say why', () => {
    const fight = (a: number, b: number, move: string, at: string) => applyLayoutOps(createLayoutDoc(), [long, man('ana', -0.9, { heightM: a }), man('ben', 0.9, { heightM: b }), { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 3, by: 'ana', on: 'ben', move, at }] }]);
    expect(fight(2.6, NATURAL, 'cross', 'head').ok).toBe(true);
    const short = fight(NATURAL, 4, 'jab', 'head');
    expect(short.ok ? '' : short.errors[0]!.message).toContain('cannot reach the head');
    const unequal = fight(30, NATURAL, 'jab', 'head');
    expect(unequal.ok ? '' : unequal.errors[0]!.message).toContain('too unequal to fight');
  });

  it('falls, lies along the ground as long as they are tall, and is on their feet again at that height', () => {
    const doc = staged(long, man('ana', -2, { heightM: TALL }), man('ben', 2, { heightM: TALL }), {
      op: 'perform_fight', shotId: 'sh1',
      beats: [{ atS: 2, by: 'ana', on: 'ben', move: 'hook', outcome: 'knocks_down' }, { atS: 10, by: 'ben', on: 'ana', move: 'cross' }],
    });
    const lying = sides(drawn(doc, 4.4)('ben'));
    expect(lying.long).toBeGreaterThan(TALL * 0.75);
    expect(lying.tall).toBeLessThan(TALL * 0.45);
    // On the ground: a back is round, so its lowest point is a little off it.
    expect(Math.abs(lying.low)).toBeLessThan(TALL * 0.08);
    const up = sides(drawn(doc, 10)('ben'));
    expect(up.tall).toBeGreaterThan(TALL * 0.75);
    // The figure's feet are drawn a twentieth of its height into the ground at any size.
    expect(Math.abs(up.low)).toBeLessThan(TALL * 0.08);
    expect(buildLayoutShotReport(doc, 'sh1').problems.map(({ kind }) => kind)).not.toContain('springs_up');
  });

  it.each(['fall-backwards', 'lie-down-sleep', 'get-up-from-ground', 'sit-down', 'kneel-tie-shoe'])('does "%s" on the ground, neither in it nor over it', (presetId) => {
    // As the same person does it at their natural size, in proportion: that is on the ground (layout-motion-pose.test.ts).
    const at = (heightM: number) => staged(long, man('ana', 0, { heightM }), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['ana'], presetId });
    const [tall, natural] = [at(TALL), at(NATURAL)];
    for (const time of [0.5, 1, 2, 3, 5]) {
      const [one, other] = [sides(drawn(tall, time)('ana')), sides(drawn(natural, time)('ana'))];
      for (const side of ['tall', 'long'] as const) expect(one[side] / TALL, `${side} at ${time} s`).toBeCloseTo(other[side] / NATURAL, 2);
      // Kept on the floor to the same few centimetres (`keptOnTheFloor`), which for a giant is nearer to it in proportion.
      expect(Math.abs(one.low / TALL), `low at ${time} s`).toBeLessThan(Math.abs(other.low / NATURAL) + 0.005);
    }
  });

  it('is made that height afterwards as if they always were: how soon they get up goes with it', () => {
    const fallen = [
      long, man('ana', -0.7), man('ben', 0.7),
      { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 2, by: 'ana', on: 'ben', move: 'hook', outcome: 'knocks_down' }] },
      { op: 'add_mark', shotId: 'sh1', entityId: 'ben', mark: { time: 11, x: 9, z: 0, gait: 'walk' } },
    ];
    const by = (size: Op) => staged(...fallen, { op: 'move_entity', entityId: 'ben', ...size });
    const inMetres = by({ heightM: 3.56 });
    expect(inMetres).toEqual(by({ scale: 3.56 / NATURAL }));
    const marks = (doc: LayoutDoc) => doc.scenes[0]!.blocking[0]!.tracks.find(({ entityId }) => entityId === 'ben')!.marks;
    expect(marks(inMetres)).not.toEqual(marks(staged(...fallen)));
  });
});

describe('a person seated at a size of their own', () => {
  const seatOf = (doc: LayoutDoc, id: string) => layoutSeats(doc.scenes[0]!.entities.find((entity) => entity.id === id)!)[0]!;

  it('sits on a chair of their own size: the hips are where the seat is', () => {
    for (const heightM of [0.89, NATURAL, TALL]) {
      const doc = staged(long, { op: 'add_entity', sceneId: 'sc1', entityId: 'chair', assetId: 'furniture.chair', x: 0, z: 0, scale: heightM / NATURAL }, man('ana', 0, { heightM }), {
        op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: 0, z: 0, gait: 'sit' }],
      });
      const seat = seatOf(doc, 'chair');
      const { min, max } = drawn(doc, 1)('ana');
      expect(Math.abs(min.y)).toBeLessThan(heightM * 0.06);
      // Seated, a person is as tall as their seat, their trunk and their head.
      expect((max.y - seat.y) / heightM).toBeGreaterThan(0.38);
      expect((max.y - seat.y) / heightM).toBeLessThan(0.62);
    }
  });

  it('is on the back of a horse that is made taller under them, and on whatever else grows, and is carried on it', () => {
    const horse = { op: 'add_entity', sceneId: 'sc1', entityId: 'horse', assetId: 'animal.ridingHorse', x: 3, z: -2, headingDeg: 40 };
    const mounted = (more: Op[]) => staged(long, horse, man('ana', 3, { z: -2, y: 1.1, headingDeg: 40, heightM: 1.5 }), { op: 'attach_entity', entityId: 'ana', parentId: 'horse' }, ...more);
    const small = mounted([]);
    const natural = seatOf(small, 'horse');
    const heightOf = (doc: LayoutDoc) => drawn(doc, 0)('horse').max.y;
    const large = mounted([{ op: 'move_entity', entityId: 'horse', heightM: heightOf(small) * 2 }]);
    const ana = (doc: LayoutDoc) => doc.scenes[0]!.entities.find(({ id }) => id === 'ana')!;
    const grown = seatOf(large, 'horse').y / natural.y;
    expect(grown).toBeGreaterThan(1.8);
    expect(ana(large).attachedLocal!.y).toBeCloseTo(1.1 * grown, 3);
    // Where she is stored is where she is drawn: on the seat, and still her own height.
    expect(ana(large).transform.position.y).toBeCloseTo(1.1 * grown, 3);
    expect(drawn(large, 1)('ana').min.y - drawn(small, 1)('ana').min.y).toBeCloseTo(1.1 * (grown - 1), 1);
    expect(ana(large).transform.scale).toBe(ana(small).transform.scale);
    // And back again.
    const back = mounted([{ op: 'move_entity', entityId: 'horse', scale: 3 }, { op: 'move_entity', entityId: 'horse', scale: 1 }]);
    expect(ana(back).attachedLocal!.y).toBeCloseTo(ana(small).attachedLocal!.y, 9);
  });

  it('is on top of a block whose sides are changed one by one', () => {
    const doc = staged(
      { op: 'add_entity', sceneId: 'sc1', entityId: 'block', assetId: 'prim.cube', x: 0, z: 0, size: { x: 2, y: 1, z: 2 } }, { op: 'move_entity', entityId: 'block', scale: 1 }, man('ana', 0.5, { y: 1 }), { op: 'attach_entity', entityId: 'ana', parentId: 'block' },
      { op: 'move_entity', entityId: 'block', size: { x: 4, y: 3 } }, { op: 'move_entity', entityId: 'block', heightM: 6 }, { op: 'move_entity', entityId: 'block', scale: 1 },
    );
    expect(doc.scenes[0]!.entities.find(({ id }) => id === 'ana')).toMatchObject({ attachedLocal: { x: 1, y: 3, z: 0 }, transform: { position: { x: 1, y: 3, z: 0 }, scale: 1 } });
  });
});
