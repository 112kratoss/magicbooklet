// How a street, an alley and a hallway go on past the engine's own part of them, and what closes them
// at the end (layout-set-onward.ts). Imports three.js, so only the vendored viewport may import this
// (layout-studio-lazy-boundary.test.ts).
//
// It is drawn as cheaply as it can be: everything of one colour is one mesh, nothing of it throws a
// shadow, and it is the same every time.
import * as THREE from 'three';

import type { Entity } from '@/vendor/blockout/engine/types';
import type { BuiltAsset } from '@/vendor/blockout/viewport/builders';

import { seededRun } from './layout-seeded';
import { goesOn } from './layout-set-onward';
import { strips, type Strip } from './layout-strip-models';

/** Boxes by their colour, each colour one mesh. */
class Pile {
  private readonly byColor = new Map<number, Strip[]>();

  box(color: number, x: number, y: number, z: number, w: number, h: number, d: number, turn?: Strip['turn']): void {
    const held = this.byColor.get(color) ?? [];
    held.push({ at: [x, y, z], size: [w, h, d], ...(turn ? { turn } : {}) });
    this.byColor.set(color, held);
  }

  /** The same on both sides of the middle. */
  both(color: number, x: number, y: number, z: number, w: number, h: number, d: number): void {
    this.box(color, x, y, z, w, h, d);
    this.box(color, -x, y, z, w, h, d);
  }

  into(group: THREE.Group): void {
    for (const [color, boxes] of this.byColor) group.add(strips(boxes, color, false));
  }
}

/** The ground round the engine's own, with a hole where that lies: two at one height would flicker. */
function groundRound(halfX: number, halfZ: number, ownX: number, ownZ: number, color: number): THREE.Mesh {
  const outline = (x: number, z: number, way: 1 | -1): THREE.Vector2[] => [[-x, -z], [x, -z], [x, z], [-x, z]].map(([px, pz]) => new THREE.Vector2(px! * way, pz!));
  const shape = new THREE.Shape(outline(halfX, halfZ, 1));
  shape.holes.push(new THREE.Path(outline(ownX, ownZ, -1)));
  const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color }));
  mesh.receiveShadow = true;
  mesh.userData.origColor = color;
  return mesh;
}

type Way = 1 | -1;
/** From one place to another along z, on both ways out of the middle. */
function onBothWays(from: number, to: number, every: number, at: (z: number, way: Way, index: number) => void): void {
  for (const way of [1, -1] as const) for (let z = from, index = 0; z <= to; z += every, index++) at(z * way, way, index);
}

interface Street {
  half: number;
  road: number;
  walk: { middle: number; width: number; high: number };
  ground: number;
  dashes: boolean;
}

/** The ground, the road, its line and the pavements, from the engine's part to the end of it. */
function carriageway(group: THREE.Group, pile: Pile, { half, road, walk, ground, dashes }: Street, end: number, beside: number): void {
  group.add(groundRound(beside, end + 12, half, half, ground));
  const [middle, long] = [(half + end) / 2, end - half];
  for (const way of [1, -1]) {
    pile.box(0x53545c, 0, 0.011, way * middle, road, 0.02, long);
    pile.both(0x9a9aa2, walk.middle, walk.high / 2, way * middle, walk.width, walk.high, long);
  }
  // The engine's line starts a metre in from its edge and goes in threes.
  if (dashes) for (let z = -half + 1 - 3; z > -end; z -= 3) pile.box(0xd0d060, 0, 0.02, z, 0.2, 0.02, 1.2);
  if (dashes) for (let z = -half + 1 + 3 * Math.ceil((2 * half - 1) / 3); z < end; z += 3) pile.box(0xd0d060, 0, 0.02, z, 0.2, 0.02, 1.2);
}

/** Lines at the floors of a house, so that a tall one says how tall it is. */
function storeys(pile: Pile, x: number, z: number, w: number, high: number, d: number): void {
  for (let y = 3.4; y < high - 1; y += 3.4) pile.box(0x66666f, x, y, z, w + 0.06, 0.5, d + 0.06);
}

const [GREY, LIGHT, DARK] = [0x83838b, 0x8c8c94, 0x767680];

/** A second row behind the first, from one end to the other: past the gaps there are houses and no white. */
function rowBehind(pile: Pile, end: number, x: number, deep: number, least: number, most: number, seed: number): void {
  const random = seededRun(seed);
  for (const side of [-1, 1]) {
    for (let z = -end; z < end; ) {
      const long = 11 + random() * 9;
      const high = least + random() * (most - least);
      pile.box([GREY, LIGHT, DARK][Math.floor(random() * 3)]!, side * x, high / 2, z + long / 2, deep, high, long);
      z += long + (random() < 0.3 ? 1.5 : 0);
    }
  }
}

/** Houses right across the end, which the street runs up to. */
function closedBy(pile: Pile, end: number, beside: number, least: number, most: number, seed: number): void {
  const random = seededRun(seed);
  for (const way of [1, -1]) {
    for (let x = -beside; x < beside; ) {
      const wide = Math.min(12 + random() * 8, beside - x);
      const high = least + random() * (most - least);
      const color = [GREY, LIGHT, DARK][Math.floor(random() * 3)]!;
      pile.box(color, x + wide / 2, high / 2, way * (end + 5), wide, high, 10);
      storeys(pile, x + wide / 2, way * (end + 5), wide, high, 10);
      x += wide;
    }
  }
}

function cityStreet(group: THREE.Group, pile: Pile, end: number, beside: number): void {
  carriageway(group, pile, { half: 15, road: 8, walk: { middle: 6, width: 4, high: 0.2 }, ground: 0x6e6e74, dashes: true }, end, beside);
  const random = seededRun(41);
  for (const side of [-1, 1]) {
    for (const way of [1, -1]) {
      for (let z = 16; z < end - 4; ) {
        const [long, high] = [5 + random() * 5, 9 + random() * 11];
        const at = way * (z + long / 2);
        pile.box(random() < 0.5 ? GREY : LIGHT, side * 11, high / 2, at, 6, high, long);
        storeys(pile, side * 11, at, 6, high, long);
        z += long + (random() < 0.35 ? 1.5 + random() * 1.5 : 0);
      }
    }
  }
  rowBehind(pile, end, 26, 14, 12, 24, 43);
  closedBy(pile, end, beside, 12, 22, 47);
  onBothWays(25, end, 20, (z, way, index) => {
    const side = (index % 2 === 0 ? 1 : -1) * way;
    pile.box(0x55555f, side * 8.2, 3, z, 0.2, 6, 0.2);
    pile.box(0x55555f, side * 7.4, 5.9, z, 1.6, 0.1, 0.1);
  });
}

function residentialStreet(group: THREE.Group, pile: Pile, end: number, beside: number): void {
  carriageway(group, pile, { half: 18, road: 7, walk: { middle: 4.5, width: 2, high: 0.15 }, ground: 0x5a6a48, dashes: true }, end, beside);
  const house = (x: number, z: number, side: number, light: boolean): void => {
    pile.box(light ? 0xb4a494 : 0xa49484, x, 1.5, z, 6, 3, 5);
    for (const half of [-1, 1]) pile.box(0x6a4a3a, x + half * 1.5, 3.7, z, 3.4, 0.1, 5.4, [0, 0, half * -0.6]);
    pile.box(0x5a4a42, x - side * 3.02, 1.05, z, 0.08, 2.1, 1);
    for (const off of [-1.6, 1.6]) pile.box(0xbcc4cc, x - side * 3.02, 1.7, z + off, 0.08, 1, 0.9);
  };
  const trees: { x: number; z: number; size: number }[] = [];
  onBothWays(20, end - 4, 10, (z, way, index) => {
    for (const side of [-1, 1]) {
      house(side * 9, z, side, (index + side) % 2 === 0);
      pile.box(0x8a7a62, side * 6, 0.15, z, 6, 0.15, 1.5);
      pile.box(0x8a8a92, side * 7, 0.03, z + 3, 2.5, 0.03, 4);
      if (index % 2 === 0) trees.push({ x: side * 5.5, z: z + 5 * way, size: 1.2 });
      if ((index + (side + 1) / 2) % 3 === 0) pile.box(0x55555f, side * 4.2, 2.5, z - 4 * way, 0.2, 5, 0.2);
    }
  });
  // Gardens and a second row of houses behind, with trees over them.
  const random = seededRun(53);
  for (const side of [-1, 1]) {
    for (let z = -end + 5; z < end; z += 10) house(side * 27, z + random() * 2, -side, random() < 0.5);
    for (let z = -end; z < end; z += 5.5) trees.push({ x: side * (17 + random() * 4), z: z + random() * 3, size: 1.5 + random() * 1.3 }, { x: side * (36 + random() * 6), z: z + random() * 3, size: 2.6 + random() * 1.6 });
  }
  for (const way of [1, -1]) {
    for (let x = -4.5 * 9; x < beside; x += 9) pile.box(0xa49484, x + 4.5, 1.7, way * (end + 4), 7.5, 3.4, 6);
    for (let x = -4.5 * 9; x < beside; x += 9) pile.box(0x6a4a3a, x + 4.5, 3.9, way * (end + 4), 8, 1, 6.4);
    for (let x = -beside; x < beside; x += 4.5) trees.push({ x: x + random() * 2, z: way * (end + 9), size: 3 + random() * 1.5 });
  }
  for (const { x, z, size } of trees) pile.box(0x5a4030, x, size * 0.6, z, size * 0.32, size * 1.2, size * 0.32);
  const crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshLambertMaterial({ color: 0x3a5a2a }), trees.length);
  trees.forEach(({ x, z, size }, i) => crowns.setMatrixAt(i, new THREE.Matrix4().makeScale(size, size, size).setPosition(x, size * 2.05, z)));
  crowns.userData.origColor = 0x3a5a2a;
  crowns.computeBoundingSphere();
  group.add(crowns);
}

function downtown(group: THREE.Group, pile: Pile, end: number, beside: number): void {
  carriageway(group, pile, { half: 18, road: 9, walk: { middle: 6.5, width: 4, high: 0.2 }, ground: 0x6e6e74, dashes: false }, end, beside);
  const random = seededRun(61);
  // The engine's houses stand at -12, -3, 6 and 15, nine metres apart.
  for (const from of [24, -21]) {
    for (let step = 0; ; step++) {
      const z = from + Math.sign(from) * step * 9;
      if (Math.abs(z) > end - 4) break;
      for (const side of [-1, 1]) {
        const high = 10 + random() * 16;
        pile.box(step % 2 === 0 ? GREY : LIGHT, side * 11, high / 2, z, 7, high, 8);
        for (let y = 5; y < high - 1; y += 3.4) pile.box(0x66666f, side * 11, y, z, 7.06, 0.5, 8.06);
        pile.box(0x50505a, side * 11, 1.5, z, 7.2, 3, 8.2);
        // What shows through the glass of the engine's shops, as one flat grey: far off nobody can tell.
        pile.box(0x7b7d85, side * 7.38, 1.5, z, 0.08, 2.5, 6);
      }
    }
  }
  rowBehind(pile, end, 26, 14, 18, 40, 67);
  closedBy(pile, end, beside, 20, 38, 71);
  onBothWays(28, end, 36, (z) => {
    for (let i = 0; i < 6; i++) pile.box(0xe0e0e0, -4 + i * 1.5, 0.02, z, 1, 0.02, 4);
  });
  onBothWays(26, end, 18, (z, way, index) => {
    const side = (index % 2 === 0 ? 1 : -1) * way;
    pile.box(0x40404a, side * 4.8, 3, z, 0.18, 6, 0.18);
    pile.box(0x40404a, side * 4.1, 5.9, z, 1.5, 0.1, 0.1);
  });
}

function alley(group: THREE.Group, pile: Pile, end: number): void {
  group.add(groundRound(2.5, end, 2.5, 10, 0x4a4a50));
  const [middle, long] = [(10 + end) / 2, end - 10];
  for (const way of [1, -1]) {
    pile.both(0x707078, 2.5, 4, way * middle, 0.3, 8, long);
    pile.box(0x676770, 0, 4, way * (end + 0.15), 5.3, 8, 0.3);
  }
  // Piers, doors, pipes and ledges, all flat against the walls: they say how far one has come and are in nobody's way.
  onBothWays(12, end, 6, (z, way, index) => {
    const side = (index % 2 === 0 ? 1 : -1) * way;
    pile.both(0x7c7c85, 2.3, 4, z, 0.12, 8, 0.5);
    pile.box(0x55483f, side * 2.32, 1.05, z + 2.6, 0.08, 2.1, 1);
    pile.box(0x40404a, -side * 2.28, 4, z + 3.4, 0.12, 8, 0.12);
    pile.box(0x53545c, -side * 2.32, 3.6, z + 1.6, 0.08, 1.2, 1.1);
  });
}

function schoolHallway(group: THREE.Group, pile: Pile, end: number): void {
  group.add(groundRound(2.5, end, 2.5, 10, 0x9a9080));
  const [middle, long] = [(10 + end) / 2, end - 10];
  for (const way of [1, -1]) {
    pile.both(0x9a9aa2, 2.5, 1.5, way * middle, 0.15, 3, long);
    pile.box(0x9a9aa2, 0, 1.5, way * (end + 0.075), 5.15, 3, 0.15);
    // Two doors at the end, with a pane in each.
    for (const x of [-0.52, 0.52]) {
      pile.box(0x6a5a4a, x, 1.05, way * (end - 0.03), 1, 2.1, 0.08);
      pile.box(0xbcc4cc, x, 1.5, way * (end - 0.08), 0.35, 0.7, 0.04);
    }
  }
  // A door every six metres, as the engine has them, and lockers between.
  onBothWays(12, end - 5, 6, (z, way) => {
    pile.both(0x6a5a4a, 2.45, 1.05, z, 0.1, 2.1, 1);
    for (const [i, off] of [1.45, 3, 4.55].entries()) pile.both(i % 2 === 0 ? 0x3a5a8a : 0x40608a, 2.3, 1, z + way * off, 0.25, 1.8, 1.4);
  });
}

const DRAWN: Readonly<Record<string, (group: THREE.Group, pile: Pile, end: number, beside: number) => void>> = {
  'env.cityStreet': cityStreet,
  'env.residentialStreet': residentialStreet,
  'env.downtown': downtown,
  'env.alley': alley,
  'env.schoolHallway': schoolHallway,
};

/** The engine's set with the rest of it, where it was chosen since sets go on; and the set as it is otherwise. */
export function carrySetOn(built: BuiltAsset, assetId: string, params: Entity['params']): BuiltAsset {
  const onward = goesOn({ assetId, params });
  const draw = DRAWN[assetId];
  if (!onward || !draw) return built;
  const [rest, pile] = [new THREE.Group(), new Pile()];
  draw(rest, pile, onward.goesOnM, onward.besideM ?? 0);
  pile.into(rest);
  built.group.add(rest);
  return built;
}
