// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { LAYOUT_ASSET_EXTENTS } from '@/lib/layout-asset-extents';
import { LAYOUT_OVERLAP_TRIES } from '@/lib/layout-built-overlap';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { ASSET_CATALOG } from '@/vendor/blockout/engine/assets';

// Who the shot report says is in what: by what is drawn, at the height they are at, and between two looks.
type Op = Record<string, unknown>;
type Mark = readonly [time: number, x: number, z: number, y?: number, gait?: string];
function layout(ops: readonly Op[], durationS = 8): LayoutDoc {
  return [{ op: 'update_shot', shotId: 'sh1', durationS }, ...ops].reduce<LayoutDoc>((doc, op) => {
    const result = applyLayoutOps(doc, [op]);
    if (!result.ok) throw new Error(JSON.stringify(result.errors[0]));
    return result.doc;
  }, createLayoutDoc());
}
const report = (ops: readonly Op[], durationS?: number, spent = { tries: 0 }) => buildLayoutShotReport(layout(ops, durationS), 'sh1', { spent }).problems;
const overlaps = (ops: readonly Op[], durationS?: number): string[] => report(ops, durationS).filter(({ kind }) => kind === 'overlap').map(({ severity, message }) => `${severity} ${message}`);
const add = (entityId: string, assetId: string, x: number, z: number, more: Op = {}): Op => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, label: entityId.toUpperCase(), ...more });
const build = (entityId: string, parts: readonly Op[], more: Op = {}): Op => ({ op: 'build_object', sceneId: 'sc1', entityId, x: 0, z: 0, label: entityId.toUpperCase(), parts, ...more });
const go = (entityId: string, ...marks: readonly Mark[]): Op => ({ op: 'set_marks', shotId: 'sh1', entityId, marks: marks.map(([time, x, z, y = 0, gait = 'walk']) => ({ time, x, z, y, gait })) });
const box = (x: number, y: number, z: number, more: Op = {}): Op => ({ shape: 'box', size: { x, y, z }, ...more });
/** Straight through what stands in the middle. */
const through = (parts: readonly Op[], assetId: string): number => overlaps([build('it', parts), add('a', assetId, 0, 5), go('a', [0, 0, 5], [6, 0, -5])]).length;

/** Whatever goes on four legs, or flies on them. */
const FOUR_LEGGED = ASSET_CATALOG.filter(({ category, motion }) => category === 'animals' && motion !== 'biped').map(({ id }) => id);

describe('what is stepped on and driven up', () => {
  it.each([[0.17, 0.28], [0.2, 0.25], [0.15, 0.4]])('lets whoever has legs stand on, walk up and run down built stairs of %s by %s m', (rise, tread) => {
    const stairs = build('stairs', Array.from({ length: 10 }, (_, step) => box(2, rise * (step + 1), tread, { z: -step * tread })));
    const top = [tread / 2 - 9 * tread, rise * 10] as const;
    for (const who of ['person.woman', 'person.child', 'animal.dog', 'animal.horse']) {
      const ana = add('ana', who, 0, -4 * tread);
      expect(overlaps([stairs, ana, go('ana', [0, 0, -4 * tread, 5 * rise, 'stand'])]), who).toEqual([]);
      for (const before of [0, 0.1, 0.25, 0.5]) expect(overlaps([stairs, ana, go('ana', [0, 0, tread / 2 + before], [6, 0, ...top])]), `${who} from ${before}`).toEqual([]);
      expect(overlaps([stairs, ana, go('ana', [0, 0, ...top, 'run'], [3, 0, tread / 2 + 0.3, 0, 'run'])]), who).toEqual([]);
    }
  });

  it.each(FOUR_LEGGED)('lets %s up a long stair from the ground before it, with its nose over many steps, and not on through the wall behind it', (id) => {
    const [tread, rise, count] = [0.3, 0.17, 24];
    const stair = Array.from({ length: count }, (_, step) => box(6, rise * (step + 1), tread, { z: -step * tread }));
    const up = (past = 0) => [add('it', id, 0, 6), go('it', [0, 0, 6], [2, 0, tread / 2], [7.5, 0, -(count - 1) * tread - past, rise * count])];
    expect(overlaps([build('stair', stair), ...up()])).toEqual([]);
    const wall = box(6, 12, 0.2, { z: -(count - 0.5) * tread - 0.1 });
    expect(overlaps([build('stair', [...stair.slice(1), wall]), ...up(0.3)])).toHaveLength(1);
  });

  it.each([5, 10, 15])('lets wheels up a built ramp of %s degrees onto what it leads to, and not into the back of it', (degrees) => {
    const [long, high, lean] = [8, 8 * Math.tan((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)];
    const wedge = { shape: 'wedge', size: { x: 4, y: high, z: long } };
    const ramps: Readonly<Record<string, Op[]>> = { alone: [wedge], 'to a deck': [wedge, box(4, high, 6, { z: -7 })], 'a slab laid on': [box(4, 0.2, long / lean, { turnDeg: { x: degrees } })] };
    for (const [name, parts] of Object.entries(ramps)) {
      for (const car of ['vehicle.sedan', 'vehicle.bus', 'vehicle.motorcycle']) {
        const up: Mark[] = [[0, 0, 9], [2, 0, 4], [5, 0, -4, high], ...(name === 'to a deck' ? [[7, 0, -6.5, high] as const] : [])];
        expect(overlaps([build('ramp', parts), add('car', car, 0, 9), go('car', ...up)]), `${car}, ${name}`).toEqual([]);
        expect(overlaps([build('ramp', parts), add('car', car, 0, -13), go('car', [0, 0, -13], [5, 0, 2])]), `${car} from behind, ${name}`).toHaveLength(1);
      }
    }
  });

  it('has a wedge that is steeper than half a quarter as high as its top, from its low side too', () => {
    const into = (high: number, long: number, deep: number) => overlaps([build('it', [{ shape: 'wedge', size: { x: 4, y: high, z: long } }]), add('ana', 'person.woman', 0, long / 2 + 0.2 - deep)]).length;
    expect([into(3, 0.4, 0.1), into(3, 2.9, 0.2), into(1, 4, 0.2), into(1, 4, 0.8)]).toEqual([1, 1, 0, 0]);
  });

  it('stops everybody at a wall and a crate, and whoever is as tall as it at a table', () => {
    const table = [box(1.4, 0.05, 0.8, { y: 0.7 }), ...[-0.6, 0.6].flatMap((x) => [-0.3, 0.3].map((z) => box(0.06, 0.7, 0.06, { x, z })))];
    for (const who of ['person.man', 'person.child', 'animal.dog', 'animal.horse', 'vehicle.sedan', 'vehicle.bicycle']) {
      expect([through([box(4, 2.7, 0.2)], who), through([box(0.6, 0.6, 0.6)], who), through(table, who)], who).toEqual([1, 1, who === 'animal.dog' ? 0 : 1]);
    }
  });

  it('tells of who walks through what is thinner than a hand, and not of the thin floor under them', () => {
    expect(through([box(3, 0.08, 0.08, { y: 0.95 })], 'person.woman')).toBe(1);
    expect(through([box(1.4, 0.09, 1, { y: 1.2 })], 'person.woman')).toBe(1);
    expect(through([box(1.5, 0.06, 0.4, { y: 0.45 }), ...[-0.7, 0.7].map((x) => box(0.06, 0.45, 0.4, { x }))], 'person.woman')).toBe(1);
    for (const who of ['person.woman', 'furniture.couch', 'vehicle.sedan', 'prop.tree']) expect([0.05, 0.1].map((thick) => through([box(6, thick, 6)], who)), who).toEqual([0, 0]);
  });
});

describe('what stands beside what', () => {
  const HALF = 12;
  const ROOM = build('room', [box(24.4, 9, 0.2, { z: 12.1 }), box(24.4, 9, 0.2, { z: -12.1 }), box(0.2, 9, 24.4, { x: 12.1 }), box(0.2, 9, 24.4, { x: -12.1 })]);
  /** Something with its back so far from a wall of the room, turned to each of the four. */
  const atTheWalls = (assetId: string, clear: number): number => [0, 90, 180, 270].filter((headingDeg) => {
    const [turn, off] = [(headingDeg * Math.PI) / 180, HALF - clear - LAYOUT_ASSET_EXTENTS[assetId]![5]];
    return overlaps([ROOM, add('it', assetId, Math.sin(turn) * off, Math.cos(turn) * off, { headingDeg })]).length > 0;
  }).length;

  it('lets a built room be furnished: each piece of furniture 3 cm from each wall', () => {
    const furniture = ASSET_CATALOG.filter(({ id }) => id.startsWith('furniture.')).map(({ id }) => id);
    expect(furniture.length).toBeGreaterThanOrEqual(37);
    expect(furniture.filter((id) => atTheWalls(id, 0.03) > 0)).toEqual([]);
  });

  it('tells of furniture and vehicles a hand or more into a wall', () => {
    for (const id of ['furniture.couch', 'furniture.bed', 'furniture.desk', 'vehicle.sedan', 'vehicle.bus', 'vehicle.truck', 'vehicle.motorcycle']) expect(atTheWalls(id, -0.25), id).toBe(4);
  });

  it.each(FOUR_LEGGED)('tells of %s with a hand of its snout or its tail in a wall, and not a hand before it', (id) => {
    const [, , , , nose, tail] = LAYOUT_ASSET_EXTENTS[id]!;
    const at = (deep: number) => [[-nose, 0], [tail, 180]].map(([reach, headingDeg]) => overlaps([build('wall', [box(30, 12, 0.2)]), add('it', id, 0, 0.1 + reach! - deep, { headingDeg })]).length);
    expect([at(0.1), at(-0.05)]).toEqual([[1, 1], [0, 0]]);
  });

  it('tells of one of another size as soon, for its size', () => {
    const [, , , , nose] = LAYOUT_ASSET_EXTENTS['animal.horse']!;
    const at = (scale: number, deep: number) => overlaps([build('wall', [box(60, 30, 0.2)]), add('it', 'animal.horse', 0, 0.1 - nose * scale - deep, { scale })]).length;
    expect([0.5, 2, 8].map((scale) => [at(scale, 0.1), at(scale, -0.05)])).toEqual([[1, 0], [1, 0], [1, 0]]);
  });

  it('leaves room for people about an animal: whoever leads it stands at its head', () => {
    const near = (x: number, z: number) => overlaps([add('horse', 'animal.horse', 0, 0), add('ana', 'person.woman', x, z)]).length;
    expect([near(0.4, -1.7), near(0, -2.4), near(0.8, 0), near(0, 0.2)]).toEqual([0, 0, 0, 1]);
  });

  it('has a wall as thick as it is drawn, for whoever is before it and for a camera', () => {
    const wall = add('wall', 'prim.wall', 0, 0);
    expect([2, 1, 0.4].map((z) => overlaps([wall, add('ana', 'person.woman', 0, z)]).length)).toEqual([0, 0, 0]);
    expect(overlaps([wall, add('ana', 'person.woman', 0, 2), go('ana', [0, 0, 2], [4, 0, -2])])).toHaveLength(1);
    const seenFrom = (z: number) => report([wall, { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z, lookAt: { x: 0, y: 1.6, z: 9 }, focalLengthMm: 35 } }]).filter(({ kind }) => kind === 'camera_inside_object').length;
    expect([1, 0.3, 0].map(seenFrom)).toEqual([0, 0, 1]);
  });

  it('looks at what is mostly air by its parts', () => {
    const beside = (assetId: string, x: number, z: number) => overlaps([add('it', assetId, 0, 0), add('ana', 'person.woman', x, z)]).length;
    expect([beside('prop.streetlightSingle', 0, -1), beside('prop.busShelter', 0, -0.3), beside('vehicle.plane', 5, 1), beside('prop.soccerGoal', 0, -0.4)]).toEqual([0, 0, 0, 0]);
    expect([beside('prop.streetlightSingle', 0, 0.1), beside('prop.busShelter', 1.5, 0), beside('vehicle.plane', 1, 1), beside('prop.soccerGoal', 1.8, 0)]).toEqual([1, 1, 1, 1]);
    const planter = build('planter', [box(1.9, 0.35, 1.9), ...[-1, 1].flatMap((side) => [box(2, 0.5, 0.1, { z: side }), box(0.1, 0.5, 2, { x: side })])]);
    expect(overlaps([planter, add('tree', 'prop.tree', 0, 0)])).toEqual([]);
    expect(overlaps([build('tower', [box(2, 9, 2, { x: 1.6 })]), add('tree', 'prop.tree', 0, 0)])).toHaveLength(1);
  });

  it('has a long wall with a size of its own as long as it is', () => {
    const past = (x: number) => overlaps([add('wall', 'prim.wall', 0, 0, { size: { x: 30, y: 3, z: 0.2 } }), add('ana', 'person.woman', x, 3), go('ana', [0, x, 3], [5, x, -3])]).length;
    expect([14, 15.4].map(past)).toEqual([1, 0]);
  });
});

describe('a goal', () => {
  const goal = add('goal', 'prop.soccerGoal', 0, 0);
  it('has a net that gives way: a ball in it, a keeper on the line and a camera beside it are in nothing', () => {
    expect(overlaps([goal, add('ball', 'prop.ball', 0.6, 1.2, { y: 0.5 }), add('keeper', 'person.man', 0, 0)])).toEqual([]);
    const beside = { op: 'set_camera', shotId: 'sh1', mark: { x: 3.4, y: 1.4, z: 0.8, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm: 35 } };
    expect(report([goal, beside]).filter(({ message }) => /inside/u.test(message))).toEqual([]);
  });

  it('has posts that do not', () => {
    expect(overlaps([goal, add('keeper', 'person.man', 1.83, 0)])).toHaveLength(1);
  });
});

describe('between two looks', () => {
  const WALL = build('wall', [box(8, 3, 0.2)]);
  const GATE = build('gate', [-2, 2].map((x) => box(0.4, 3, 0.4, { x })));

  it.each([[20, 'vehicle.motorcycle', 25], [40, 'person.man', 5], [60, 'person.man', 5], [60, 'vehicle.sedan', 25]] as const)('tells of each who goes through a wall in a shot of %i s: %s at %i m/s', (seconds, who, speed) => {
    const crossed = (wall: Op) => Array.from({ length: 12 }, (_, start) => {
      const from = 30 + start * 0.37;
      const ends = Math.min(seconds, (2 * from) / speed);
      return overlaps([wall, add('a', who, 0, from), go('a', [0, 0, from, 0, 'run'], [ends, 0, from - speed * ends, 0, 'run'])], seconds).length;
    });
    expect(crossed(WALL)).toEqual(Array(12).fill(1));
    expect(crossed(add('wall', 'prim.wall', 0, 0))).toEqual(Array(12).fill(1));
    expect(crossed(GATE)).toEqual(Array(12).fill(0));
  });

  it('is not misled by a turn: round the end of a wall, up to it and back, or on the spot', () => {
    const run = (...marks: readonly Mark[]) => overlaps([WALL, add('ana', 'person.woman', marks[0]![1], marks[0]![2]), go('ana', ...marks)], 60);
    expect(run([0, -20, 1, 0, 'run'], [5, 4.6, 1, 0, 'run'], [5.4, 4.6, -1, 0, 'run'], [10, -20, -1, 0, 'run'])).toEqual([]);
    expect(run([0, 0, 21, 0, 'run'], [4.1, 0, 0.5, 0, 'run'], [8.2, 0, 21, 0, 'run'])).toEqual([]);
    // A long cart that turns about: what stands beside it is not swept through.
    const cart = build('cart', [box(1, 1, 6, { z: 4 })]);
    expect(overlaps([cart, go('cart', [0, 0, 0], [20, 4, 0], [40, 0, 0]), add('ben', 'person.man', 2, 3)], 60)).toEqual([]);
  });
});

describe('what the report says where it could not look at every part', () => {
  it('holds nobody of a crowd against the parts of a float that nobody is near', () => {
    const spent = { tries: 0 };
    const float = build('float', Array.from({ length: 14 }, (_, part) => box(0.6, 0.4, 0.3, { x: (part % 5) * 0.4 - 0.8, y: part * 0.1, z: (part % 3) * 0.3, turnDeg: { x: 5, y: part * 9 } })));
    const fans = { op: 'add_crowd', sceneId: 'sc1', entityId: 'fans', x: 0, z: 0, count: 600, arrangement: 'ring', label: 'Fans' };
    expect(report([fans, float, go('float', [0, -1.5, 0], [8, 1.5, 0])], 8, spent).filter(({ kind }) => kind === 'overlap')).toEqual([]);
    expect(spent.tries).toBeLessThan(LAYOUT_OVERLAP_TRIES / 4);
  });

  it('names somebody before two things that are deeper in each other', () => {
    // Thirty who shift about at the corner of a round tower's box, and eight heaps of cones that stand between each other's.
    const tower = build('tower', Array.from({ length: 24 }, (_, part) => ({ shape: 'cylinder', size: { x: 8 - part * 0.01, y: 3, z: 8 - part * 0.01 } })), { x: 30 });
    const at = (index: number, mark: number) => 3.92 + ((index * 7 + mark * (index + 3)) % 5) * 0.008;
    const queue = Array.from({ length: 30 }, (_, index) => [add(`p${index}`, 'person.man', 30 + at(index, 0), at(index, 0)), go(`p${index}`, ...Array.from({ length: 30 }, (_none, mark): Mark => [(mark * 24) / 29, 30 + at(index, mark), at(index, mark)]))]).flat();
    const heaps = Array.from({ length: 8 }, (_, index) => {
      const odd = index % 2;
      const cones = Array.from({ length: 24 }, (_none, part) => ({ shape: 'cone', size: { x: 0.9, y: 3, z: 0.9 }, x: (part % 6) * 1.3 + odd * 0.65, y: odd * 0.4, z: Math.floor(part / 6) * 1.3 + odd * 0.65, turnDeg: { x: 0.1 } }));
      return [build(`b${index}`, cones), go(`b${index}`, ...Array.from({ length: 30 }, (_none, mark): Mark => [(mark * 24) / 29, 0, ((index * 7 + mark * (index + 3)) % 11) * 0.002]))];
    }).flat();
    const warning = overlaps([tower, ...heaps, ...queue], 24).filter((line) => line.startsWith('warning'));
    expect(warning).toEqual([expect.stringMatching(/^warning (?:P\d+ and TOWER|TOWER and P\d+) may be in each other .* more pairs/u)]);
  });
});
