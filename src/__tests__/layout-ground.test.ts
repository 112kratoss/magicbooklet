// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { layoutGround } from '@/lib/layout-ground';
import { applyLayoutOps } from '@/lib/layout-ops';

type Op = Record<string, unknown>;
const made = (ops: Op[], from: LayoutDoc = createLayoutDoc({ docId: 'd', name: 'x' })) => {
  const result = applyLayoutOps(from, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result;
};
const doc = (ops: Op[], from?: LayoutDoc): LayoutDoc => made(ops, from).doc;
const set = (kit: string): Op => ({ op: 'set_environment', sceneId: 'sc1', kit });
const add = (entityId: string, assetId: string, x: number, z: number, more: Op = {}): Op => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, ...more });
const marks = (entityId: string, ...given: Op[]): Op => ({ op: 'set_marks', shotId: 'sh1', entityId, marks: given.map((mark) => ({ gait: 'walk', ...mark })) });
const box = (x: number, y: number, z: number, w: number, h: number, d: number) => ({ shape: 'box', x, y, z, size: { x: w, y: h, z: d } });
const build = (entityId: string, x: number, z: number, parts: object[], more: Op = {}): Op => ({ op: 'build_object', sceneId: 'sc1', entityId, x, z, parts, ...more });
const heightOf = (of: LayoutDoc, id = 'ana') => of.scenes[0]!.entities.find((entity) => entity.id === id)!.transform.position.y;
const track = (of: LayoutDoc, id = 'ana') => of.scenes[0]!.blocking[0]!.tracks.find((one) => one.entityId === id)!.marks;
const ana = (x: number, z: number, more: Op = {}) => add('ana', 'person.woman', x, z, more);

describe('whoever is given no height', () => {
  it('stands on the stage, the pavement, the platform or the tier of the set', () => {
    for (const [kit, x, z, high] of [['env.stage', 0, 2, 1], ['env.stage', 0, -4, 0], ['env.downtown', 6, 0, 0.2], ['env.downtown', 0, 0, 0], ['env.subwayPlatform', 3, 0, 1.2], ['env.stadium', 0, 7.4, 1.6], ['env.home', 4.2, 1.2, 0], ['env.casino', 4, 5, 0]] as const) {
      expect(heightOf(doc([set(kit), ana(x, z)])), `${kit} ${x} ${z}`).toBe(high);
    }
  });

  it('stands on the pavement of a street as far as it goes on', () => {
    expect(heightOf(doc([set('env.cityStreet'), ana(6, 120)]))).toBe(0.2);
  });

  it('stands on a platform, on a step of stairs and on a slope that were built', () => {
    const platform = build('deck', 10, 0, [box(0, 0, 0, 5, 0.8, 4)], { headingDeg: 90 });
    // It is turned: 4 m along x and 5 along z.
    expect(heightOf(doc([platform, ana(10, 2.4)]))).toBe(0.8);
    expect(heightOf(doc([platform, ana(12.4, 0)]))).toBe(0);
    const stairs = add('stairs', 'prim.stairs', 0, 0, { size: { x: 2, y: 1.8, z: 3 } });
    // Ten steps of 18 cm that climb toward -z from 0.6 m before their place.
    expect([0.5, -0.8, -2.3].map((z) => heightOf(doc([stairs, ana(0, z)])))).toEqual([0.18, 0.9, 1.8]);
    const ramp = add('ramp', 'prim.ramp', 0, 0, { size: { x: 3, y: 1, z: 4 } });
    expect([1, 0, -1].map((z) => heightOf(doc([ramp, ana(0, z)])))).toEqual([0.25, 0.5, 0.75]);
  });

  it('stands on a stage that stands on the pavement', () => {
    expect(heightOf(doc([set('env.cityStreet'), build('deck', 6, 0, [box(0, 0, 0, 3, 0.5, 3)], { y: 0.2 }), ana(6, 0)]))).toBe(0.7);
  });

  it('stands on no table, car, box, bed or roof', () => {
    const things: Op[] = [
      add('t', 'furniture.diningTable', 0, 0), add('t', 'vehicle.sedan', 0, 0), add('t', 'prim.cube', 0, 0, { size: { x: 1.2, y: 1.2, z: 1.2 } }), add('t', 'furniture.bed', 0, 0),
      build('t', 0, 0, [box(0, 0, 0, 6, 3, 6)]), build('t', 0, 0, [box(0, 0.7, 0, 1.8, 0.05, 0.9)]), build('t', 0, 0, [box(0, 2, 0, 6, 0.2, 6)]),
    ];
    for (const thing of things) expect(heightOf(doc([thing, ana(0, 0)])), JSON.stringify(thing)).toBe(0);
  });

  it('is as high as asked where a height is given, and what flies or is built is left alone', () => {
    const stage = set('env.stage');
    expect(heightOf(doc([stage, ana(0, 2, { y: 0 })]))).toBe(0);
    expect(heightOf(doc([stage, ana(0, 2, { y: 3 })]))).toBe(3);
    expect(heightOf(doc([stage, add('ana', 'prim.cube', 0, 2)]))).toBe(0);
    expect(heightOf(doc([stage, add('ana', 'animal.bird', 0, 2)]))).toBe(0);
    expect(heightOf(doc([stage, add('ana', 'furniture.chair', 0, 2)]))).toBe(1);
  });

  it('is told so', () => {
    expect(made([set('env.stage'), ana(0, 2)]).progress.join(' ')).toContain('Placed ana, 1 m up');
    expect(made([ana(0, 2)]).progress.join(' ')).not.toContain('up');
  });
});

describe('a move', () => {
  it('takes somebody up onto the stage and down again, and their marks with them', () => {
    const start = doc([set('env.stage'), ana(0, -4), marks('ana', { time: 0, x: 0, z: -4 }, { time: 2, x: 0, z: -3 })]);
    const up = doc([{ op: 'move_entity', entityId: 'ana', z: 2 }], start);
    expect([heightOf(up), ...track(up).map((mark) => mark.position.y)]).toEqual([1, 1, 1]);
    const down = doc([{ op: 'move_entity', entityId: 'ana', z: -5 }], up);
    expect([heightOf(down), ...track(down).map((mark) => mark.position.y)]).toEqual([0, 0, 0]);
  });

  it('keeps a height that was asked for, and one that is asked for now', () => {
    const onTable = doc([ana(0, 0, { y: 0.75 })]);
    expect(heightOf(doc([{ op: 'move_entity', entityId: 'ana', x: 1 }], onTable))).toBe(0.75);
    const onStage = doc([set('env.stage'), ana(0, 2)]);
    expect(heightOf(doc([{ op: 'move_entity', entityId: 'ana', z: 3, y: 0 }], onStage))).toBe(0);
    // Turned where they stand, or given another size, they are where they were.
    expect(heightOf(doc([{ op: 'move_entity', entityId: 'ana', headingDeg: 90 }], doc([set('env.stage'), ana(0, 2, { y: 0 })])))).toBe(0);
  });

  it('lifts somebody whom an older layout has standing in the stage, once they are moved', () => {
    const older = doc([set('env.stage'), ana(0, 2, { y: 0 })]);
    expect(heightOf(doc([{ op: 'move_entity', entityId: 'ana', x: 1 }], older))).toBe(1);
  });
});

describe('marks and routines', () => {
  it('walk from the road onto the pavement', () => {
    const walked = doc([set('env.cityStreet'), ana(0, 0), marks('ana', { time: 0, x: 0, z: 0 }, { time: 3, x: 6, z: 0 })]);
    expect(track(walked).map((mark) => mark.position.y)).toEqual([0, 0.2]);
    const back = doc([{ op: 'update_mark', shotId: 'sh1', entityId: 'ana', markId: track(walked)[1]!.id, x: 1 }], walked);
    expect(track(back)[1]!.position).toMatchObject({ x: 1, y: 0 });
  });

  it('dance and fight on the stage, not behind or in it', () => {
    const dance = doc([set('env.stage'), { op: 'stage_routine', shotId: 'sh1', kind: 'dance', performers: 5, x: 0, z: 3, idPrefix: 'd', headingDeg: 180 }]);
    const flat = doc([{ op: 'stage_routine', shotId: 'sh1', kind: 'dance', performers: 5, x: 0, z: 3, idPrefix: 'd', headingDeg: 180 }]);
    for (let i = 1; i <= 5; i++) {
      expect(heightOf(dance, `d-${i}`)).toBe(1);
      expect(track(dance, `d-${i}`).map((mark) => mark.position.y)).toEqual(track(flat, `d-${i}`).map((mark) => expect.closeTo(mark.position.y + 1, 5)));
    }
    const fight = doc([set('env.stage'), { op: 'stage_routine', shotId: 'sh1', kind: 'fight', performers: 2, x: 0, z: 3, idPrefix: 'f' }]);
    expect(['f-1', 'f-2'].map((id) => heightOf(fight, id))).toEqual([1, 1]);
    expect(Math.min(...track(fight, 'f-1').map((mark) => mark.position.y))).toBeGreaterThan(0.9);
  });

  it('a crowd stands on the platform', () => {
    expect(heightOf(doc([set('env.trainStation'), { op: 'add_crowd', sceneId: 'sc1', entityId: 'ana', count: 12, x: 2, z: 0 }]))).toBe(0.6);
  });

  it('leave a layout with nothing to stand on as it was', () => {
    expect(layoutGround(doc([set('env.parkingLot'), add('car', 'vehicle.sedan', 0, 0), add('t', 'furniture.diningTable', 2, 0)]).scenes[0]!)({ x: 0, z: 0 })).toBe(0);
  });
});
