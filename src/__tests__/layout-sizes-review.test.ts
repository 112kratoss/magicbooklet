// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { describeLayoutOperations } from '@/lib/layout-agent-catalogue';
import { viewLayout } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { LAYOUT_OVERLAP_OWN_TRIES, LAYOUT_OVERLAP_TRIES } from '@/lib/layout-built-overlap';
import { layoutEntityBox, partSolid, solidsBox, storedPart } from '@/lib/layout-entity-size';
import { layoutFeaturesOf } from '@/lib/layout-features';
import { viewLayoutShot } from '@/lib/layout-handoff-view';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { viewRange } from '@/lib/layout-view-range';
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

// What a reading of real sizes, built things, stages and crowds found wrong, each held to its fix.
type Op = Record<string, unknown>;
const run = (ops: Op[], doc: LayoutDoc = createLayoutDoc()) => applyLayoutOps(doc, ops);
function ok(ops: Op[], doc?: LayoutDoc): LayoutDoc {
  const result = run(ops, doc);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  expect(validateLayoutDoc(result.doc)).toEqual([]);
  return result.doc;
}
function refusal(ops: Op[], doc?: LayoutDoc) {
  const result = run(ops, doc);
  if (result.ok) throw new Error('it was taken');
  return result.errors[0]!;
}
const add = (entityId: string, assetId: string, x: number, z: number, more: Op = {}): Op => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, label: entityId.toUpperCase(), ...more });
const build = (entityId: string, parts: Op[], more: Op = {}): Op => ({ op: 'build_object', sceneId: 'sc1', entityId, x: 0, z: 0, label: entityId.toUpperCase(), parts, ...more });
const crowd = (count: number, more: Op = {}): Op => ({ op: 'add_crowd', sceneId: 'sc1', entityId: 'fans', x: 0, z: 0, count, label: 'Fans', ...more });
const walk = (entityId: string, ...marks: [time: number, x: number, z: number, more?: Op][]): Op => ({ op: 'set_marks', shotId: 'sh1', entityId, marks: marks.map(([time, x, z, more]) => ({ time, x, z, gait: 'walk', ...more })) });
const thing = (doc: LayoutDoc, id: string) => doc.scenes[0]!.entities.find((entity) => entity.id === id)!;
const problems = (doc: LayoutDoc, kind: string): string[] => buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind === kind).map((problem) => problem.message);
const box = (x: number, y: number, z: number, more: Op = {}): Op => ({ shape: 'box', size: { x, y, z }, ...more });

const GATE = [box(0.5, 4, 0.5, { x: -2 }), box(0.5, 4, 0.5, { x: 2 }), box(4.5, 0.5, 0.5, { y: 4 })];
const THRONE = [box(1, 0.45, 0.9), box(1, 1.8, 0.15, { z: 0.45 }), box(0.15, 0.8, 0.9, { x: -0.5 }), box(0.15, 0.8, 0.9, { x: 0.5 })];

describe('people and what was built', () => {
  it('lets someone through a gate and onto a throne, and nobody through a post or a wall', () => {
    const through = (x: number, parts: Op[] = GATE, y = 0) => problems(ok([build('gate', parts), add('ana', 'person.woman', x, 3), walk('ana', [0, x, 3, { y }], [5, x, -3, { y }])]), 'overlap');
    expect(through(0)).toEqual([]);
    expect(through(2)).toEqual([expect.stringMatching(/^(?:ANA and GATE|GATE and ANA) overlap/u)]);
    // A ring stood on its edge is mostly its hole: through it a step up from the ground, and through none of its sides.
    const ring = [{ shape: 'ring', size: { x: 5, y: 5, z: 0.6 } }];
    expect(through(0, ring, 0.7)).toEqual([]);
    expect(through(0, ring)).toHaveLength(1);
    expect(through(2.3, ring, 0.7)).toHaveLength(1);

    const king = (gait: string) => problems(ok([build('throne', THRONE), add('king', 'person.man', 0, 0), walk('king', [0, 0, 0, { gait }])]), 'overlap');
    expect(king('sit')).toEqual([]);
    expect(king('stand')).toHaveLength(1);
  });

  it('lets a cart through a gate as well, turned with it and at any size', () => {
    const cart = [box(1.4, 0.8, 2.4)];
    const pass = (x: number) => problems(ok([build('gate', GATE, { headingDeg: 90, scale: 1.5, x: 4, z: -2 }), build('cart', cart, { x: 9, z: x }), walk('cart', [0, 9, x], [5, -1, x])]), 'overlap');
    expect(pass(-2)).toEqual([]);
    expect(pass(1)).toHaveLength(1);
  });
});

describe('what a report may cost where built things are in one place', () => {
  const FORTY = Array.from({ length: 40 }, (_, index) => index);
  const PARTS = Array.from({ length: 24 }, (_, index) => index);
  const rings = PARTS.map((k) => ({ shape: 'ring', size: { x: 3, y: 3, z: 0.05 }, x: (k % 5) * 0.4 - 0.8, y: (k % 6) * 0.3, z: (k % 4) * 0.4 - 0.6, turnDeg: { y: k * 15 } }));
  const circle = PARTS.map((k) => ({ shape: 'sphere', size: { x: 0.3, y: 0.3, z: 0.3 }, x: 2 * Math.cos((k * Math.PI) / 12), y: 0.2, z: 2 * Math.sin((k * Math.PI) / 12) }));
  /** Cones that stand between the cones of every other one: their boxes are in each other, and they are not. */
  const cones = (index: number): Op[] => PARTS.map((k) => ({ shape: 'cone', size: { x: 0.9, y: 3, z: 0.9 }, x: (k % 6) * 1.3 + (index % 2) * 0.65, y: (index % 2) * 0.4, z: Math.floor(k / 6) * 1.3 + (index % 2) * 0.65, turnDeg: { x: 0.1 } }));
  const heap = (parts: (index: number) => Op[], place?: (index: number, mark: number) => [x: number, z: number], things = FORTY): LayoutDoc => {
    const doc = ok([{ op: 'update_shot', shotId: 'sh1', durationS: 60 }, ...things.map((index) => build(`b${index}`, parts(index)))]);
    return place ? ok(things.map((index) => walk(`b${index}`, ...Array.from({ length: 30 }, (_, mark): [number, number, number] => [(mark * 60) / 29, ...place(index, mark)]))), doc) : doc;
  };
  const wander = (index: number, mark: number): [number, number] => [Math.sin(index * 7 + mark) * 0.8, Math.cos(index * 5 + mark * 3) * 0.8];
  const tremble = (index: number, mark: number): [number, number] => [0, ((index * 7 + mark * (index + 3)) % 11) * 0.002];
  const report = (doc: LayoutDoc, fineSamples = 241) => {
    const spent = { tries: 0 };
    const { problems: found } = buildLayoutShotReport(doc, 'sh1', { spent, fineSamples });
    return { tries: spent.tries, overlaps: found.filter(({ kind }) => kind === 'overlap') };
  };

  it.each([['forty of 24 rings', () => rings, 40], ['forty of 24 balls in a circle', () => circle, 40], ['twelve of 24 cones that miss each other', cones, 12]] as const)('looks once at %s that stand still, however many moments there are', (_, parts, things) => {
    const doc = heap(parts, undefined, FORTY.slice(0, things));
    const { tries } = report(doc);
    expect(tries).toBeGreaterThan(0);
    expect(tries).toBe(report(doc, 9).tries);
    expect(tries).toBeLessThan(LAYOUT_OVERLAP_TRIES / 2);
  });

  it.each([['rings', () => rings, wander], ['balls in a circle', () => circle, wander], ['cones that miss each other', cones, tremble]] as const)('has a most of tries for forty of 24 %s that move', (_, parts, place) => {
    const { tries } = report(heap(parts, place));
    expect(tries).toBeGreaterThan(0);
    // Past it each of the 780 pairs has a few of its own, and ends with the part it is looking at.
    expect(tries).toBeLessThan(LAYOUT_OVERLAP_TRIES + 780 * (LAYOUT_OVERLAP_OWN_TRIES + 300));
  });

  it('judges by their boxes past it, and says so in one warning', () => {
    const rough = report(heap(cones, tremble)).overlaps.filter(({ severity }) => severity !== 'error');
    expect(rough).toHaveLength(1);
    expect(rough[0]).toMatchObject({ severity: 'warning', message: expect.stringMatching(/^B\d+ and B\d+ may be in each other at [\d.]+s, and so may \d+ more pairs: judged roughly/u) });
    // What was found out by looking stays a problem.
    expect(report(heap(() => circle, wander)).overlaps.every(({ severity }) => severity === 'error')).toBe(true);
  });

  it('spends them on people first: who walks into a post at the end is told as ever, beside a heap past the most', () => {
    const doc = ok([
      { op: 'update_shot', shotId: 'sh1', durationS: 60 },
      ...FORTY.slice(2).map((index) => build(`b${index}`, cones(index))),
      build('gate', GATE, { x: 20 }),
      add('ana', 'person.woman', 22, 9),
    ]);
    const moved = ok([...FORTY.slice(2).map((index) => walk(`b${index}`, ...Array.from({ length: 30 }, (_, mark): [number, number, number] => [(mark * 60) / 29, ...tremble(index, mark)]))), walk('ana', [0, 22, 9], [50, 22, 9], [58, 22, 0])], doc);
    const { tries, overlaps } = report(moved);
    expect(tries).toBeGreaterThanOrEqual(LAYOUT_OVERLAP_TRIES);
    expect(overlaps.filter(({ severity, entityIds }) => severity !== 'error' || entityIds?.includes('ana')).map(({ severity, message }) => `${severity} ${message}`)).toEqual([expect.stringMatching(/^error (?:ANA and GATE|GATE and ANA) overlap at 5\d(?:\.\d)?s$/u), expect.stringMatching(/^warning B\d+ and B\d+ may be .*judged roughly/u)]);
  });

  /** Ana walks through a wall far from the rest, at the end of a shot of 24 s. */
  const WALL = [build('wall', [box(0.4, 3, 6)], { x: 70 }), add('ana', 'person.woman', 64, 0), walk('ana', [0, 64, 0], [19, 66, 0], [24, 74, 0])];
  const ANA = expect.stringMatching(/^error (?:ANA and WALL|WALL and ANA) overlap at 2\d(?:\.\d)?s$/u);
  /** What is told of a built thing: those who walk about bump into each other too. */
  const told = (doc: LayoutDoc, { overlaps }: ReturnType<typeof report>) => {
    const isBuilt = new Set(doc.scenes[0]!.entities.filter(({ parts }) => parts !== undefined).map(({ id }) => id));
    return overlaps.filter(({ entityIds }) => entityIds?.some((id) => isBuilt.has(id))).map(({ severity, message }) => `${severity} ${message}`);
  };

  it.each([[24, 40], [6, 30]])('passes over the %i rings of an arena for thirty who walk in it, and tells of who walks through a wall elsewhere', (rings, across) => {
    const arena = build('arena', PARTS.slice(0, rings).map((k) => ({ shape: 'ring', size: { x: across + k * 2, y: across + k * 2, z: 0.8 }, y: k * 0.5, turnDeg: { x: 90 } })));
    const pitch = (index: number, leg: number): [number, number] => [9 * Math.sin(index * 5 + leg * 2), 9 * Math.cos(index * 3 + leg)];
    const strollers = FORTY.slice(10).flatMap((index) => [add(`p${index}`, 'person.man', ...pitch(index, 0)), walk(`p${index}`, ...[0, 1, 2, 3].map((leg): [number, number, number] => [leg * 8, ...pitch(index, leg)]))]);
    const doc = ok([{ op: 'update_shot', shotId: 'sh1', durationS: 24 }, arena, ...strollers, ...WALL]);
    const seen = report(doc);
    expect(told(doc, seen)).toEqual([ANA]);
    expect(seen.tries).toBeLessThan(LAYOUT_OVERLAP_TRIES / 3);

  });

  it('tells who stands in the band of a ring from who stands in its hole, however it is turned', () => {
    const stands = (x: number, turnDeg: Op) => problems(ok([build('ring', [{ shape: 'ring', size: { x: 6, y: 6, z: 0.8 }, turnDeg }]), add('ben', 'person.man', x, 0)]), 'overlap').length;
    for (const turnDeg of [{ x: 90 }, { x: 80, y: 10 }, { x: 100, z: 20 }]) {
      expect([0, 1, 1.8].map((x) => stands(x, turnDeg)), JSON.stringify(turnDeg)).toEqual([0, 0, 0]);
      expect([2.4, 2.6].map((x) => stands(x, turnDeg)), JSON.stringify(turnDeg)).toEqual([1, 1]);
    }
  });

  it('leaves each two a few tries past the most, and names the likeliest of the pairs it judges roughly', () => {
    // Thirty who shift about at the corner of a round tower's box, outside the tower. P6 is the deepest in the box.
    const tower = build('tower', PARTS.map((k) => ({ shape: 'cylinder', size: { x: 8 - k * 0.01, y: 3, z: 8 - k * 0.01 } })));
    const corner = (index: number, mark: number): [number, number] => {
      const at = (index === 6 ? 3.4 : 3.92) + ((index * 7 + mark * (index + 3)) % 5) * 0.008;
      return [at, at];
    };
    const queue = FORTY.slice(0, 30).flatMap((index) => [add(`p${index}`, 'person.man', ...corner(index, 0)), walk(`p${index}`, ...Array.from({ length: 30 }, (_, mark): [number, number, number] => [(mark * 24) / 29, ...corner(index, mark)]))]);
    const doc = ok([{ op: 'update_shot', shotId: 'sh1', durationS: 24 }, tower, ...queue, ...WALL]);
    const seen = report(doc);
    expect(seen.tries).toBeGreaterThan(LAYOUT_OVERLAP_TRIES);
    expect(told(doc, seen)).toEqual([ANA, expect.stringMatching(/^warning (?:P6 and TOWER|TOWER and P6) may be in each other at .* too much in and around the built things here to look at every part$/u)]);
  });

  it('and then on the things of the fewest parts, and writes out what it found in the order it was met', () => {
    const crates = [build('crate', [box(1, 1, 1)], { x: 20 }), build('chest', [box(1, 1, 1)], { x: 20.3 })];
    const doc = ok([{ op: 'update_shot', shotId: 'sh1', durationS: 60 }, ...FORTY.slice(4).map((index) => build(`b${index}`, cones(index))), ...crates]);
    const moved = ok([...FORTY.slice(4).map((index) => walk(`b${index}`, ...Array.from({ length: 30 }, (_, mark): [number, number, number] => [(mark * 60) / 29, ...tremble(index, mark)]))), walk('chest', [0, 30, 0], [50, 30, 0], [58, 20.3, 0])], doc);
    expect(report(moved).overlaps.filter(({ severity, entityIds }) => severity !== 'error' || entityIds?.includes('chest')).map(({ severity }) => severity)).toEqual(['error', 'warning']);

    // Three pairs at the first moment and one later: by the moment, then by their place in the scene.
    const few = ok([build('a', [box(1, 1, 1)]), add('ana', 'person.woman', 0, 0), build('b', [box(1, 1, 1), box(1, 1, 1)]), add('ben', 'person.man', 0, 9), walk('ben', [0, 0, 9], [5, 0, 0])]);
    expect(problems(few, 'overlap').map((message) => message.replace(/ overlap at .*/u, ''))).toEqual(['A and ANA', 'A and B', 'ANA and B', 'A and BEN', 'B and BEN', 'ANA and BEN']);
  });

  describe('a built thing is as large as it was built', () => {
    const overlaps = (...ops: Op[]) => problems(ok(ops), 'overlap').length;
    const hall = (across: number, high: number, thick: number) => [-1, 1].flatMap((side) => [box(across, high, thick, { z: (side * (across - thick)) / 2 }), box(thick, high, across, { x: (side * (across - thick)) / 2 })]);
    const CASTLE = build('castle', hall(40, 8, 1.5));
    const LONG = build('wall', [box(40, 4, 0.5)]);
    const ARENA = build('arena', PARTS.map((k) => ({ shape: 'ring', size: { x: 40 + k * 2, y: 40 + k * 2, z: 0.8 }, y: k * 0.5, turnDeg: { x: 90 } })));
    const crowd = (x: number, z: number, of: Op = {}): Op => ({ op: 'add_crowd', sceneId: 'sc1', entityId: 'crowd', count: 40, arrangement: 'rows', x, z, label: 'CROWD', ...of });

    it('tells of who walks through its outermost wall', () => {
      expect(overlaps(CASTLE, add('ben', 'person.man', 24, 3), walk('ben', [0, 24, 3], [8, 10, 3]))).toBe(1);
      expect(overlaps(LONG, add('ben', 'person.man', 18, 5), walk('ben', [0, 18, 5], [8, 18, -5]))).toBe(1);
      expect(overlaps(ARENA, add('ben', 'person.man', 0, 0), walk('ben', [0, 0, 0], [8, 21, 0]))).toBe(1);
    });

    it('holds each of a crowd against its parts', () => {
      expect(overlaps(CASTLE, crowd(0, -30), walk('crowd', [0, 0, -30], [8, 0, 0]))).toBe(1);
      expect(overlaps(LONG, crowd(12, -8), walk('crowd', [0, 12, -8], [8, 12, 8]))).toBe(1);
      expect(overlaps(ARENA, crowd(0, 0), walk('crowd', [0, 0, 0], [8, 21, 0]))).toBe(1);
      // In the yard, on the pitch, beside a wall, on a stage, on benches, and through a gate wide enough.
      expect(overlaps(CASTLE, crowd(0, 0))).toBe(0);
      expect(overlaps(ARENA, crowd(0, 0))).toBe(0);
      expect(overlaps(LONG, crowd(0, -4))).toBe(0);
      expect(overlaps(build('stage', [box(14, 1, 10)]), crowd(0, 0, { y: 1 }))).toBe(0);
      expect(overlaps(build('benches', Array.from({ length: 8 }, (_, k) => box(12, 0.45, 0.4, { z: k * 0.9 - 3.2 }))), crowd(0, 0, { doing: 'sit' }))).toBe(0);
      expect(overlaps(build('gate', [box(0.8, 5, 0.8, { x: -6 }), box(0.8, 5, 0.8, { x: 6 }), box(12.8, 0.8, 0.8, { y: 4.2 })]), crowd(0, -8), walk('crowd', [0, 0, -8], [8, 0, 8]))).toBe(0);
    });

    it.each([0.2, 0.5, 1.5])('says nothing of who stands against a wall %f m thick, whichever way they are turned', (thick) => {
      for (const headingDeg of [0, 30, 45, 90, 180]) expect(overlaps(build('wall', [box(12, 3, thick)]), add('ben', 'person.man', 1, thick / 2 + 0.25, { headingDeg })), `${headingDeg}`).toBe(0);
      expect(overlaps(build('tower', [{ shape: 'cylinder', size: { x: 8, y: 9, z: 8 } }]), add('ben', 'person.man', 4.25 * Math.SQRT1_2, 4.25 * Math.SQRT1_2))).toBe(0);
    });

    it.each<[string, Op[]]>([
      ['sits on a built bench', [build('bench', [box(2, 0.45, 0.5)]), add('ana', 'person.woman', 0, 3), walk('ana', [0, 0, 3], [3, 0, 0, { gait: 'sit' }], [8, 0, 0, { gait: 'sit' }])]],
      ['stands at the edge of a stage', [build('stage', [box(8, 1, 5)]), add('ana', 'person.woman', 3.8, 2.3, { y: 1 })]],
      ['stands on a step', [build('step', [box(3, 0.18, 1)]), add('ana', 'person.woman', 0, 0, { y: 0.18 })]],
      ['stands before a step', [build('step', [box(3, 0.18, 1)]), add('ana', 'person.woman', 0, 0.8)]],
      ['walks through a gate', [build('gate', GATE), add('ana', 'person.woman', 0, 4), walk('ana', [0, 0, 4], [8, 0, -4])]],
      ['walks through a door 1 m wide', [build('front', [box(3, 3, 0.3, { x: -2 }), box(3, 3, 0.3, { x: 2 }), box(1, 0.8, 0.3, { y: 2.2 })]), add('ben', 'person.man', 0, 4), walk('ben', [0, 0, 4], [8, 0, -4])]],
      ['walks along a parapet', [build('keep', [box(20, 6, 3), box(20, 1, 0.4, { y: 6, z: 1.3 })]), add('ben', 'person.man', -9, 0.75, { y: 6 }), { op: 'set_marks', shotId: 'sh1', entityId: 'ben', marks: [{ time: 0, x: -9, y: 6, z: 0.75, gait: 'walk' }, { time: 8, x: 9, y: 6, z: 0.75, gait: 'walk' }] }]],
      ['is a car parked against a kerb', [build('kerb', [box(20, 0.15, 0.3)]), add('car', 'vehicle.sedan', 0, 1.05, { headingDeg: 90 })]],
      ['is a ball beside a wall that stands askew', [build('wall', [box(4, 3, 0.4, { x: 2.8, z: 2.8, turnDeg: { y: 45 } })]), add('ball', 'prim.sphere', 1.93, 1.93, { heightM: 2 })]],
      ['is a tree beside a wall that stands askew', [build('wall', [box(4, 3, 0.4, { x: 2.8, z: 2.8, turnDeg: { y: 45 } })]), add('tree', 'prop.tree', 4.02, 4.02)]],
      ['is a crate beside a crate', [build('a', [box(1, 1, 1)]), build('b', [box(1, 1, 1)], { x: 1 })]],
      ['is a crate on a crate', [build('a', [box(1, 1, 1)]), build('b', [box(1, 1, 1)], { y: 1 })]],
      ['is a house wall to wall with another, 8 cm in it', [build('a', [box(10, 6, 8)]), build('b', [box(10, 6, 8)], { x: 9.92 })]],
      ['is a tower on a castle', [build('a', [box(20, 6, 20)]), build('b', [{ shape: 'cylinder', size: { x: 4, y: 5, z: 4 } }], { x: 7, y: 6, z: 7 })]],
      ['is a hook in the crook of another, which it does not touch', [build('a', [box(2.1, 0.4, 0.2, { x: 0.95 }), box(0.2, 0.4, 2.1, { z: 0.95 })]), build('b', [box(2.1, 0.4, 0.2, { x: 1.5, z: 1 }), box(0.2, 0.4, 2.1, { x: 2.5 })])]],
    ])('says nothing of who %s', (_, ops) => {
      expect(overlaps(...ops)).toBe(0);
    });

    it('tells of two that are in each other, by their parts', () => {
      expect(overlaps(build('a', [box(10, 6, 8)]), build('b', [box(10, 6, 8)], { x: 9.7 }))).toBe(1);
      expect(overlaps(build('a', hall(40, 8, 1.5)), build('b', [box(1, 1, 1)], { x: 19.2 }))).toBe(1);
      expect(overlaps(build('a', hall(40, 8, 1.5)), build('b', [box(1, 1, 1)], { x: 10 }))).toBe(0);
      // A thin wall through a barrel, off its middle.
      const barrel = build('b', [{ shape: 'cylinder', size: { x: 1.2, y: 1.4, z: 1.2 } }]);
      expect([0.15, 0.4, 0.75].map((x) => overlaps(build('a', [box(0.15, 6, 30, { x })]), barrel))).toEqual([1, 1, 0]);
      // Two poles that cross, a ball in a ring's band, and one in its hole.
      expect(overlaps(build('a', [{ shape: 'cylinder', size: { x: 0.05, y: 3, z: 0.05 }, turnDeg: { z: 40 } }]), build('b', [{ shape: 'cylinder', size: { x: 0.05, y: 3, z: 0.05 }, turnDeg: { z: -40 } }]))).toBe(1);
      const ring = build('a', [{ shape: 'ring', size: { x: 6, y: 6, z: 0.6 }, turnDeg: { x: 90 } }]);
      const ball = (x: number) => build('b', [{ shape: 'sphere', size: { x: 0.6, y: 0.6, z: 0.6 } }], { x });
      expect([2.7, 1].map((x) => overlaps(ring, ball(x)))).toEqual([1, 0]);
    });
  });

  it('tells of a car a hand into the side of a barrel, and not of one beside it', () => {
    const beside = (x: number) => problems(ok([build('barrel', [{ shape: 'cylinder', size: { x: 0.7, y: 1.2, z: 0.7 } }]), add('car', 'vehicle.sedan', x, 0)]), 'overlap').length;
    expect([0.95, 1.25].map(beside)).toEqual([1, 0]);
  });

  it('finds a leaning pole as thin as a finger wherever it is walked into', () => {
    const missedAt = Array.from({ length: 20 }, (_, index) => index).filter((index) => {
      const lean = 20 + (index % 10) * 5;
      const doc = ok([build('pole', [{ shape: 'cylinder', size: { x: 0.03, y: 3, z: 0.03 }, turnDeg: { z: lean, y: index * 11 } }]), add('ana', 'person.woman', 0, 3), walk('ana', [0, 0.013 * index, 3], [5, 0.013 * index, -3])]);
      return problems(doc, 'overlap').length === 0;
    });
    expect(missedAt).toEqual([]);
  });

  it('tells of who sat on a bench and walks off through its wall, and not of who gets up beside it', () => {
    const bench = [box(2, 0.45, 0.6), box(2, 2.6, 0.2, { z: 2 })];
    const leaves = (z: number) => problems(ok([build('bench', bench), add('ana', 'person.woman', 0, -3), walk('ana', [0, 0, -3], [2.5, 0, 0], [4, 0, 0, { gait: 'sit' }], [5, 0, 0, { gait: 'sit' }], [8, 0, z])]), 'overlap');
    expect(leaves(-3)).toEqual([]);
    expect(leaves(4)).toHaveLength(1);
  });
});

/** What a layout asks of a page, but for a camera that flows, which every shot made now has. */
const featuresOf = (doc: Parameters<typeof layoutFeaturesOf>[0]) => layoutFeaturesOf(doc).filter((feature) => feature !== 'cameraPath');

describe('a camera and the size of what it is pointed at', () => {
  const SUBJECTS: [string, Op][] = [
    ['a ship', add('s', 'vehicle.ship', 0, 0)], ['a dragon', add('s', 'animal.dragon', 0, 0)], ['an elephant', add('s', 'animal.elephant', 0, 0)],
    ['a crowd', { ...crowd(300), entityId: 's' }], ['a giant', add('s', 'person.man', 0, 0, { heightM: 100 })], ['a toy', add('s', 'person.man', 0, 0, { heightM: 0.04 })],
  ];
  it.each(SUBJECTS)('moves round %s and never into it', (_, subject) => {
    const inside: string[] = [];
    for (const { id: presetId } of CAMERA_MOVE_PRESETS) {
      const doc = ok([subject, { op: 'apply_camera_move', shotId: 'sh1', presetId, subjectId: 's' }]);
      const scene = doc.scenes[0]!;
      const evaluator = new ShotEvaluator(scene, scene.shots[0]!);
      const { min, max } = layoutEntityBox(thing(doc, 's'));
      for (let step = 0; step <= 40; step++) {
        const { x, y, z } = evaluator.evaluate((step / 40) * scene.shots[0]!.duration).camera.position;
        if (x > min.x && x < max.x && y > min.y && y < max.y && z > min.z && z < max.z) inside.push(presetId);
      }
    }
    expect([...new Set(inside)]).toEqual([]);
  });

  it('rises over a ship in a crane up, as over a car', () => {
    const heights = (assetId: string) => {
      const { marks } = ok([add('s', assetId, 0, 0), { op: 'apply_camera_move', shotId: 'sh1', presetId: 'crane-up-reveal', subjectId: 's' }]).scenes[0]!.shots[0]!.camera;
      return [marks[0]!.position.y, marks.at(-1)!.position.y];
    };
    for (const assetId of ['vehicle.sedan', 'vehicle.ship']) {
      const [from, to] = heights(assetId);
      expect(to, assetId).toBeGreaterThan(from!);
    }
  });

  const framed = (ops: Op[], request: Op) => {
    const doc = ok([...ops, { op: 'frame_subject', shotId: 'sh1', ...request }]);
    return { doc, key: doc.scenes[0]!.shots[0]!.camera.marks[0]! };
  };

  it('stands behind a giant’s shoulder, a dragon and a toy, and not in them', () => {
    for (const [assetId, heightM, apart] of [['person.man', 30, 60], ['person.man', 100, 200], ['animal.dragon', 5, 40], ['person.man', 0.04, 0.1]] as const) {
      const { doc, key } = framed([add('near', assetId, 0, 0, { heightM }), add('far', 'person.woman', 0, -apart, heightM < 1 ? { heightM: 0.04 } : {})], { subjectIds: ['near', 'far'], angle: 'over_shoulder' });
      expect(problems(doc, 'camera_inside_object'), `${assetId} ${heightM}`).toEqual([]);
      const { max } = layoutEntityBox(thing(doc, 'near'));
      expect(key.position.z).toBeGreaterThan(max.z);
      expect(key.position.z).toBeLessThan(max.z * 6);
    }
  });

  it('frames a man of 4 cm, one of 100 m and two of either as it frames people, and draws what is that near', () => {
    for (const heightM of [0.04, 0.1, 100]) {
      const times = heightM / 1.78;
      for (const request of [{ subjectIds: ['a'], size: 'CU' }, { subjectIds: ['a'], size: 'MS' }, { subjectIds: ['a'], size: 'FS', height: 'low' }, { subjectIds: ['a'], angle: 'top_down' }, { subjectIds: ['a', 'b'], size: 'MS' }, { subjectIds: ['a', 'b'], angle: 'over_shoulder' }]) {
        const two = (size: Op, gap: number) => [add('a', 'person.man', 0, 0, size), add('b', 'person.man', gap, 0, size)];
        const { key, doc } = framed(two({ heightM }, 2 * times), request);
        const { key: usual } = framed(two({}, 2), request);
        // From low the ground stops it: as near it for a giant as for a person.
        for (const axis of ['x', 'y', 'z'] as const) if (axis !== 'y' || heightM < 1 || request.height !== 'low') expect(key.position[axis] / times, `${heightM} ${JSON.stringify(request)} ${axis}`).toBeCloseTo(usual.position[axis], 1);
        if (heightM < 1 || request.height !== 'low') expect(key.tilt).toBeCloseTo(usual.tilt, 2);
        const { near } = viewRange(doc.scenes[0]!, key.position, 0.05, (entity) => ({ position: entity.transform.position, heading: 0 }));
        const { x, y, z } = key.position;
        // Nearer than the closest of them, whose box is this far from the lens.
        const { min, max } = layoutEntityBox(thing(doc, 'a'));
        const away = Math.hypot(Math.max(min.x - x, 0, x - max.x), Math.max(min.y - y, 0, y - max.y), Math.max(min.z - z, 0, z - max.z));
        expect(near).toBeLessThan(away);
        expect(problems(doc, 'below_floor')).toEqual([]);
      }
    }
  });

  it('is told by the report and by a prompt to have a toy or a giant as close as it has a person', () => {
    for (const heightM of [0.04, 0.1, 100]) {
      for (const size of ['CU', 'MCU', 'MS', 'FS']) {
        const seen = (of: Op) => {
          const { doc } = framed([add('a', 'person.man', 0, 0, of)], { subjectIds: ['a'], size });
          return { report: buildLayoutShotReport(doc, 'sh1').subjects[0]!.samples[0]!, prompt: viewLayoutShot(doc, 'sh1').seen('a', 0)! };
        };
        const [toy, usual] = [seen({ heightM }), seen({})];
        expect(toy.report.size, `${heightM} ${size}`).toBe(size);
        expect(toy.report.size).toBe(usual.report.size);
        expect(toy.prompt.tall).toBeCloseTo(usual.prompt.tall, 1);
      }
    }
  });

  it('keeps a camera 0.1 m up beside people, and names one that is lower to a page that may not know it', () => {
    const keyed = (y: number) => ok([add('ana', 'person.woman', 0, 0), { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y, z: 3, panDeg: 0, tiltDeg: 0 } }]);
    expect(featuresOf(keyed(0.1))).toEqual([]);
    expect(featuresOf(keyed(0.03))).toEqual(['realSizes']);
    const mounted = structuredClone(keyed(0.1));
    Object.assign(mounted.scenes[0]!.shots[0]!.camera, { mountEntityId: 'ana' });
    mounted.scenes[0]!.shots[0]!.camera.marks[0]!.position.y = -0.4;
    expect(featuresOf(mounted)).toEqual([]);
  });

  it('names a place more than 500 m up, which an older page refuses', () => {
    expect(featuresOf(ok([add('bird', 'animal.bird', 0, 0, { y: 501 })]))).toEqual(['realSizes']);
    expect(featuresOf(ok([add('bird', 'animal.bird', 0, 0, { y: 499 })]))).toEqual([]);
  });

  it('draws the near wall of a room it stands in, whose far one is metres off', () => {
    const doc = ok([{ op: 'set_environment', sceneId: 'sc1', kit: 'env.room', widthM: 6, depthM: 6, heightM: 3 }, add('ana', 'person.woman', 0, 0)]);
    const near = (x: number) => viewRange(doc.scenes[0]!, { x, y: 1.5, z: 0 }, 0.05, (entity) => ({ position: entity.transform.position, heading: 0 })).near;
    // A wide lens sees what is d away as little as 0.45 of d deep.
    for (const x of [2.9, 2.5, 2]) expect(near(x), `${x}`).toBeLessThanOrEqual(Math.max(0.05, (3 - x) * 0.45 + 1e-9));
    expect(near(2.9)).toBe(0.05);
  });
});

describe('a built thing sent again', () => {
  const BLOCK = [box(1, 1, 1)];
  const riding = (...more: Op[]) => ok([build('block', BLOCK), add('rider', 'person.man', 0, 0, { y: 1 }), { op: 'attach_entity', entityId: 'rider', parentId: 'block' }, { op: 'move_entity', entityId: 'block', heightM: 4 }, ...more]);
  const riderY = (doc: LayoutDoc) => thing(doc, 'rider').transform.position.y;

  it('takes whoever rides it back down with it, up with it, and nowhere for a pole put on it', () => {
    expect(riderY(riding())).toBeCloseTo(4, 6);
    expect(riderY(riding(build('block', BLOCK)))).toBeCloseTo(1, 6);
    expect(riderY(riding(build('block', BLOCK, { scale: 2 })))).toBeCloseTo(2, 6);
    expect(riderY(riding(build('block', [box(4, 4, 4)])))).toBeCloseTo(4, 6);
    expect(riderY(riding(build('block', [box(4, 4, 4), box(0.2, 9, 0.2, { x: 1.5, y: 4 })])))).toBeCloseTo(4, 6);
    // Of quite other parts, they are on top of it.
    expect(riderY(riding(build('block', [{ shape: 'cylinder', size: { x: 3, y: 2, z: 3 } }])))).toBeCloseTo(2, 6);
  });

  it('is copied by its parts as they are kept and its scale, however thin that makes them', () => {
    const doc = ok([build('wall', [box(3, 3, 0.1), box(0.2, 3, 0.2, { x: 1.4 })]), { op: 'move_entity', entityId: 'wall', heightM: 0.1 }]);
    const seen = (viewLayout(doc).scenes[0]!.entities as Op[]).find((entity) => entity.entity_id === 'wall')!;
    expect(seen).toMatchObject({ height_m: 0.1, part_count: 2, scale: thing(doc, 'wall').transform.scale });
    const copied = thing(ok([build('copy', seen.parts as Op[], { scale: seen.scale })], doc), 'copy');
    expect(copied.parts).toEqual(thing(doc, 'wall').parts);
    expect(layoutEntityBox(copied)).toEqual(layoutEntityBox(thing(doc, 'wall')));
  });

  it('is refused where it is too large, the second time as the first', () => {
    const huge = [box(1900, 10, 10), box(10, 10, 10, { x: 990 })];
    for (const before of [[], [build('block', BLOCK)]]) expect(refusal([...before, build('block', huge, { scale: 1.2 })])).toMatchObject({ path: 'parts', message: expect.stringContaining('too large') });
  });

  it('turns a part the way its words say', () => {
    const spans = (turnDeg: Partial<Record<'x' | 'y' | 'z', number>>) => {
      const { min, max } = solidsBox([partSolid(storedPart({ shape: 'box', size: { x: 1, y: 4, z: 2 }, turnDeg }))]);
      return [max.x - min.x, max.y - min.y, max.z - min.z].map((side) => Math.round(side * 100) / 100);
    };
    expect([spans({}), spans({ x: 90 }), spans({ y: 90 }), spans({ z: 90 })]).toEqual([[1, 4, 2], [1, 2, 4], [2, 4, 1], [4, 1, 2]]);
  });

  it('is told how a part is turned, with an axle that is one', () => {
    const words = JSON.stringify(describeLayoutOperations(['build_object']));
    expect(words).toContain('size is as before the turn, y as after');
    const { min, max } = layoutEntityBox(thing(ok([build('axle', [{ shape: 'cylinder', size: { x: 0.2, y: 2, z: 0.2 }, y: 0.4, turnDeg: { z: 90 } }])]), 'axle'));
    expect([max.x - min.x, min.y, max.y, max.z - min.z].map((side) => Math.round(side * 1000) / 1000)).toEqual([2, 0.4, 0.6, 0.2]);
    // A positive z leans the top to -x, a positive x to +z.
    const top = (turnDeg: Op) => {
      const { group } = buildAsset('prim.object', undefined, [storedPart({ shape: 'cone', size: { x: 1, y: 10, z: 1 }, turnDeg })]);
      group.updateMatrixWorld(true);
      const mesh = group.getObjectByProperty('isMesh', true)!;
      return new THREE.Vector3(0, 1, 0).transformDirection(mesh.matrixWorld);
    };
    expect(top({ z: 30 }).x).toBeLessThan(-0.4);
    expect(top({ x: 30 }).z).toBeGreaterThan(0.4);
  });

  it('says that a colour needs a label, and a crowd too', () => {
    const bare = { label: undefined, color: '#ff0000' };
    expect(refusal([build('block', BLOCK, bare)])).toMatchObject({ path: 'color', message: expect.stringContaining('send a label') });
    expect(refusal([crowd(20, bare)])).toMatchObject({ path: 'color' });
    // One that has a label takes the colour for it.
    expect(thing(ok([crowd(20), crowd(20, bare)]), 'fans').label).toEqual({ text: 'Fans', color: '#ff0000' });
  });

  it('is a shape that takes a new side though a scale made another of its sides too thin to send', () => {
    const wall = thing(ok([add('w', 'prim.wall', 0, 0), { op: 'move_entity', entityId: 'w', heightM: 0.1 }, { op: 'move_entity', entityId: 'w', size: { x: 1 } }]), 'w');
    expect(wall.params).toMatchObject({ sizeX: 1, sizeY: expect.closeTo(0.1, 6), sizeZ: 0.01 });
  });
});

describe('what tells how large a tower is', () => {
  const tower = build('tower', [box(6, 40, 6)], { z: -40 });
  const view = { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 2, z: 20, lookAt: { x: 0, y: 12, z: -40 }, focalLengthMm: 18 } };
  const lonely = (...ops: Op[]) => problems(ok([tower, view, ...ops]), 'no_scale_reference').length;

  it('is a horse, an elephant or a helicopter at its own size, a city or trees; and no giant, shape or hill', () => {
    for (const assetId of ['person.man', 'animal.ridingHorse', 'animal.elephant', 'vehicle.helicopter']) expect(lonely(add('by', assetId, 4, 0)), assetId).toBe(0);
    for (const backdrop of ['city', 'trees']) expect(lonely({ op: 'set_environment', sceneId: 'sc1', kit: 'env.openGround', backdrop }), backdrop).toBe(0);
    for (const op of [add('by', 'animal.giant', 8, -10), add('by', 'prim.cube', 4, 0), add('by', 'animal.elephant', 4, 0, { heightM: 30 }), { op: 'set_environment', sceneId: 'sc1', kit: 'env.openGround', backdrop: 'hills' }]) expect(lonely(op), JSON.stringify(op)).toBeGreaterThan(0);
    // And a helicopter is not asked for something beside it.
    expect(problems(ok([add('heli', 'vehicle.helicopter', 0, 0), view]), 'no_scale_reference')).toEqual([]);
  });
});

describe('a chase at the size of those who run', () => {
  const chase = (sizes: number[], ending: string, durationS = 8) =>
    run([{ op: 'update_shot', shotId: 'sh1', durationS }, ...sizes.map((heightM, i) => add(`p${i}`, 'person.man', 0, i * 2.5 * Math.max(...sizes) / 1.78, { heightM })), { op: 'choreograph_entities', shotId: 'sh1', kind: 'chase', entityIds: sizes.map((_, i) => `p${i}`), ending, seed: 1 }]);

  it.each([[[0.04, 0.04]], [[0.9, 1.78]], [[7, 7]], [[17.8, 17.8, 17.8]], [[100, 100]], [[17.8, 1.78]], [[1.78, 17.8]]])('of %j m has nobody inside anybody, too fast or standing about', (sizes) => {
    for (const ending of ['caught', 'escape']) {
      const result = chase(sizes, ending);
      if (!result.ok) throw new Error(JSON.stringify(result.errors));
      expect(validateLayoutDoc(result.doc)).toEqual([]);
      const { problems: found } = buildLayoutShotReport(result.doc, 'sh1');
      expect(found.filter(({ kind }) => ['overlap', 'impossible_speed', 'gait_speed', 'below_floor'].includes(kind)).map(({ message }) => message), ending).toEqual([]);
      const scene = result.doc.scenes[0]!;
      const evaluator = new ShotEvaluator(scene, scene.shots[0]!);
      const at = (time: number) => evaluator.evaluate(time).entities.map(({ position }) => position);
      const largest = Math.max(...sizes) / 1.78;
      // It is run at their size: somebody gets several of their own lengths along, and they end near each other.
      expect(Math.hypot(at(8)[0]!.x - at(0)[0]!.x, at(8)[0]!.z - at(0)[0]!.z)).toBeGreaterThan(largest * 3);
      if (ending === 'caught') expect(Math.hypot(at(8)[0]!.x - at(8)[1]!.x, at(8)[0]!.z - at(8)[1]!.z)).toBeLessThan(largest * 2);
      expect(scene.blocking[0]!.tracks[0]!.marks.some((mark) => mark.gait !== 'stand' && !mark.joints)).toBe(true);
    }
  });

  it('is refused where the large one could only stand and wait, in words that say so', () => {
    const result = chase([100, 1.78], 'caught');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toMatchObject({ path: 'entityIds', message: expect.stringMatching(/"p0" is 56 times the size of "p1".*nearer in size/u) });
  });
});

describe('a crowd and the room it is in', () => {
  const room = (more: Op = {}) => ({ op: 'set_environment', sceneId: 'sc1', kit: 'env.room', ...more });
  it('is told of by how many stand through the walls, with the size of the room and what it holds', () => {
    const [message, ...more] = problems(ok([room(), crowd(300)]), 'off_floor');
    expect(more).toEqual([]);
    expect(message).toMatch(/^\d+ of the 300 people of Fans stand through the walls from 0s: .* is 8 by 8 m and holds at most 208 of them/u);
    expect(problems(ok([room(), crowd(208, { widthM: 8, depthM: 8 })]), 'off_floor')).toEqual([]);
    expect(problems(ok([room({ widthM: 40, depthM: 40 }), crowd(300)]), 'off_floor')).toEqual([]);
    // Off to one side of a floor that would hold them, and past the edge of open ground.
    expect(problems(ok([room({ widthM: 40, depthM: 40 }), crowd(300, { x: 18 })]), 'off_floor')).toHaveLength(1);
    expect(problems(ok([{ op: 'set_environment', sceneId: 'sc1', kit: 'env.openGround', widthM: 20, depthM: 20 }, crowd(300)]), 'off_floor')[0]).toContain('past the edge');
  });

  it('stands in the room its new arrangement takes, unless one is sent', () => {
    const block = ok([crowd(200)]);
    const wide = thing(block, 'fans').params!;
    const ring = thing(ok([{ op: 'add_crowd', sceneId: 'sc1', entityId: 'fans', x: 0, z: 0, arrangement: 'ring' }], block), 'fans').params!;
    expect([ring.widthM, ring.depthM]).not.toEqual([wide.widthM, wide.depthM]);
    expect(ring.widthM).toBe(ring.depthM);
  });
});

describe('a door', () => {
  it('hides nobody from a camera outside, and is there from inside', () => {
    for (const [kit, outside, inside, x] of [['env.corridor', -6, 1, 1], ['env.room', -20, 1, 0]] as const) {
      const { group } = buildAsset(kit, thing(ok([{ op: 'set_environment', sceneId: 'sc1', kit }]), 'sc1-kit').params);
      group.updateMatrixWorld(true);
      const doors = group.children.filter((child): child is THREE.InstancedMesh => (child as THREE.InstancedMesh).isInstancedMesh && (child as THREE.Mesh).geometry instanceof THREE.PlaneGeometry);
      expect(doors, kit).toHaveLength(1);
      const at = new THREE.Vector3().setFromMatrixPosition((() => { const matrix = new THREE.Matrix4(); doors[0]!.getMatrixAt(0, matrix); return matrix; })());
      const along = x ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
      const hits = (from: number) => {
        const origin = at.clone().addScaledVector(along, from);
        return new THREE.Raycaster(origin, along.clone().multiplyScalar(-Math.sign(from))).intersectObject(doors[0]!).length;
      };
      expect([hits(outside), hits(inside)], kit).toEqual([0, 1]);
    }
  });
});
