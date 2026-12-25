// The home a scene between people can be filmed in: one open room with a table laid for four, a sofa and
// a kitchen, a hall with the front door, a bedroom and a bathroom. Imports three.js, so only the vendored
// viewport may import this (layout-studio-lazy-boundary.test.ts).
//
// Every wall faces into its own room and is not there from behind, as a room's of any size are
// (layout-stage-models.ts), so a camera looks in from anywhere. What stands in it is measured for the
// agents from these very meshes (layout-set-places.json).
import * as THREE from 'three';

import type { BuiltAsset } from '@/vendor/blockout/viewport/builders';

import { tintSolids } from './layout-solid-models';
import { strips, type Strip } from './layout-strip-models';

export const LAYOUT_HOME_ID = 'env.home';

/** A set's `userData` key for what its things are called and where each is: what a measure of its meshes cannot tell. */
export const SET_CALLED_KEY = 'layoutSetCalled';
export type SetCalled = [name: string, x: number, z: number];

const [HIGH, DOOR_HIGH] = [2.7, 2.1];
const [WALL, CEILING, SKIRTING, FRAME, WOOD, SEAM, TILE, CLOTH, CUSHION, DARK, WHITE, GLASS, METAL] = [0xb4b0a8, 0xbdbdc1, 0x7a746a, 0x6a5a4a, 0x9a8468, 0x7f6b52, 0xa9adb0, 0x5a5f6c, 0x6c7280, 0x4a4038, 0xe4e4e6, 0xc6d0d8, 0x8b8b93];

type Pair = readonly [from: number, to: number];

function panel(long: number, high: number, color: number): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(long, high), new THREE.MeshLambertMaterial({ color }));
  mesh.receiveShadow = true;
  mesh.userData.origColor = color;
  return mesh;
}

/** A wall along x or z at a place, facing the way it is looked at from, with an opening for each door in it. */
function wall(group: THREE.Group, along: 'x' | 'z', at: number, [from, to]: Pair, facing: 1 | -1, doors: readonly Pair[] = []): void {
  const turn = along === 'x' ? (facing === 1 ? 0 : Math.PI) : facing * (Math.PI / 2);
  const put = ([a, b]: Pair, [low, high]: Pair, color: number, off = 0): void => {
    if (b - a < 0.01) return;
    const mesh = panel(b - a, high - low, color);
    const [middle, out] = [(a + b) / 2, at + facing * off];
    mesh.position.set(along === 'x' ? middle : out, (low + high) / 2, along === 'x' ? out : middle);
    mesh.rotation.y = turn;
    group.add(mesh);
  };
  let start = from;
  for (const [a, b] of [...doors, [to, to] as Pair]) {
    put([start, a], [0, HIGH], WALL);
    put([start, a], [0, 0.1], SKIRTING, 0.01);
    if (b > a) put([a, b], [DOOR_HIGH, HIGH], WALL);
    start = b;
  }
}

/** The frame round an opening, as deep as the two walls it goes through. */
const frame = (along: 'x' | 'z', at: number, [from, to]: Pair, deep = 0.14): Strip[] => {
  const piece = (middle: number, y: number, long: number, high: number): Strip => ({ at: along === 'x' ? [middle, y, at] : [at, y, middle], size: along === 'x' ? [long, high, deep] : [deep, high, long] });
  return [piece(from - 0.03, DOOR_HIGH / 2, 0.06, DOOR_HIGH), piece(to + 0.03, DOOR_HIGH / 2, 0.06, DOOR_HIGH), piece((from + to) / 2, DOOR_HIGH + 0.03, to - from + 0.12, 0.06)];
};

/** A chair of 0.42 by 0.42 with its seat 0.45 up; `back` is the way its back is, along z. */
const chair = (x: number, z: number, back: 1 | -1): Strip[] => [
  { at: [x, 0.43, z], size: [0.42, 0.04, 0.42] },
  { at: [x, 0.7, z + back * 0.19], size: [0.42, 0.46, 0.04] },
  ...[-0.18, 0.18].flatMap((dx) => [-0.18, 0.18].map((dz): Strip => ({ at: [x + dx, 0.205, z + dz], size: [0.04, 0.41, 0.04] }))),
];

const TABLE = { x: 4.2, z: 1.2 } as const;
const PLACES = [-0.45, 0.45].flatMap((x) => ([-1, 1] as const).map((side) => ({ x: TABLE.x + x, side })));

function round(group: THREE.Group, radius: number, high: number, color: number, places: readonly (readonly [x: number, y: number, z: number])[]): void {
  const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(radius, radius * 0.8, high, 14), new THREE.MeshLambertMaterial({ color }), places.length);
  places.forEach(([x, y, z], i) => mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, y + high / 2, z)));
  mesh.castShadow = true;
  mesh.userData.origColor = color;
  mesh.computeBoundingSphere();
  group.add(mesh);
}

/** The home, or null for whatever is not it. */
export function buildHome(assetId: string): BuiltAsset | null {
  if (assetId !== LAYOUT_HOME_ID) return null;
  const group = new THREE.Group();
  group.name = assetId;
  // From the bedroom's far wall to the living room's; the hall is between -4 and -2.
  const [west, hall, living, east, back, front] = [-8, -4, -2, 7, 4, -4];

  const ground = panel(east - west, back - front, WOOD);
  ground.rotation.x = -Math.PI / 2;
  ground.position.set((east + west) / 2, 0, (back + front) / 2);
  group.add(ground);
  const boards: Strip[] = [];
  for (let z = front + 0.4; z < back - 0.1; z += 0.4) boards.push({ at: [(living + east) / 2, 0.004, z], size: [east - living, 0.008, 0.02] });
  group.add(strips(boards, SEAM, false));
  group.add(strips([{ at: [-6, 0.006, 2.5], size: [4, 0.012, 3] }], TILE, false));

  // Walls: the living room, the hall, the bedroom and the bathroom, each its own four.
  const [toHall, toBed, toBath]: Pair[] = [[0.6, 1.7], [-2.6, -1.7], [2, 2.9]];
  wall(group, 'x', front, [living, east], 1);
  wall(group, 'x', back, [living, east], -1);
  wall(group, 'z', living, [front, back], 1, [toHall!]);
  wall(group, 'z', east, [front, back], -1);
  wall(group, 'x', front, [hall, living], 1);
  wall(group, 'x', back, [hall, living], -1);
  wall(group, 'z', hall, [front, back], 1, [toBed!, toBath!]);
  wall(group, 'z', living - 0.12, [front, back], -1, [toHall!]);
  wall(group, 'x', front, [west, hall], 1);
  wall(group, 'x', 0.94, [west, hall], -1);
  wall(group, 'z', west, [front, back], 1);
  wall(group, 'z', hall - 0.12, [front, back], -1, [toBed!, toBath!]);
  wall(group, 'x', 1.06, [west, hall], 1);
  wall(group, 'x', back, [west, hall], -1);
  const ceiling = panel(east - west, back - front, CEILING);
  ceiling.rotation.x = Math.PI / 2;
  ceiling.position.set((east + west) / 2, HIGH, (back + front) / 2);
  // Faced down it gets none of the sky's light, and would be black.
  (ceiling.material as THREE.MeshLambertMaterial).emissive.setHex(0x54545a);
  group.add(ceiling);

  // Doorways, and the front door in the hall.
  group.add(strips([...frame('z', living - 0.06, toHall!), ...frame('z', hall - 0.06, toBed!), ...frame('z', hall - 0.06, toBath!), ...frame('x', front + 0.03, [-3.5, -2.5], 0.08)], FRAME));
  // The door, and the windows over the sofa, by the table and by the bed, face in as the walls do.
  for (const [x, y, z, turn, wide, high, color] of [
    [-3, DOOR_HIGH / 2, front + 0.03, 0, 1, DOOR_HIGH, DARK],
    [1.2, 1.6, front + 0.02, 0, 2, 1.1, GLASS],
    [east - 0.02, 1.6, 0.8, -Math.PI / 2, 1.8, 1.1, GLASS],
    [west + 0.02, 1.6, -1.6, Math.PI / 2, 1.4, 1.1, GLASS],
  ] as const) {
    const pane = panel(wide, high, color);
    pane.position.set(x, y, z);
    pane.rotation.y = turn;
    group.add(pane);
  }

  // The table, laid for four, and four chairs that face it.
  const furniture: Strip[] = [
    { at: [TABLE.x, 0.725, TABLE.z], size: [1.8, 0.05, 0.9] },
    ...[-0.82, 0.82].flatMap((dx) => [-0.38, 0.38].map((dz): Strip => ({ at: [TABLE.x + dx, 0.35, TABLE.z + dz], size: [0.07, 0.7, 0.07] }))),
    ...PLACES.flatMap(({ x, side }) => chair(x, TABLE.z + side * 0.78, side)),
    // The low table by the sofa, a sideboard, the bed's frame, a wardrobe.
    { at: [1.2, 0.36, -1.75], size: [1.1, 0.05, 0.6] },
    ...[-0.48, 0.48].flatMap((dx) => [-0.24, 0.24].map((dz): Strip => ({ at: [1.2 + dx, 0.17, -1.75 + dz], size: [0.05, 0.34, 0.05] }))),
    { at: [6.75, 0.45, -2.4], size: [0.45, 0.9, 1.6] },
    { at: [-6.9, 0.2, -2.6], size: [2.1, 0.4, 1.7] },
    { at: [-7.9, 0.55, -2.6], size: [0.1, 1.1, 1.7] },
    { at: [-4.6, 1.05, 0.45], size: [0.9, 2.1, 0.7] },
  ];
  group.add(strips(furniture, FRAME));
  round(group, 0.13, 0.02, WHITE, PLACES.map(({ x, side }) => [x, 0.75, TABLE.z + side * 0.27] as const));
  round(group, 0.035, 0.12, GLASS, PLACES.map(({ x, side }) => [x + 0.18, 0.75, TABLE.z + side * 0.14] as const));
  round(group, 0.14, 0.09, METAL, [[TABLE.x, 0.75, TABLE.z]]);

  // A sofa for three with its back to the window, and an armchair beside it.
  group.add(strips([
    { at: [1.2, 0.2, -3.35], size: [2.2, 0.28, 0.9] },
    { at: [1.2, 0.55, -3.7], size: [2.2, 0.6, 0.2] },
    ...[0.02, 2.38].map((x): Strip => ({ at: [x, 0.36, -3.35], size: [0.18, 0.58, 0.9] })),
    { at: [-0.75, 0.2, -1.95], size: [0.85, 0.28, 0.85] },
    { at: [-1.1, 0.55, -1.95], size: [0.2, 0.6, 0.85] },
    ...[-2.34, -1.56].map((z): Strip => ({ at: [-0.75, 0.36, z], size: [0.85, 0.5, 0.14] })),
  ], CLOTH));
  group.add(strips([0.55, 1.2, 1.85].map((x): Strip => ({ at: [x, 0.39, -3.27], size: [0.62, 0.12, 0.68] })).concat([{ at: [-0.68, 0.39, -1.95], size: [0.68, 0.12, 0.62] }]), CUSHION));
  group.add(strips([{ at: [3.1, 0.75, -3.6], size: [0.05, 1.5, 0.05] }, { at: [3.1, 0.02, -3.6], size: [0.3, 0.04, 0.3] }], METAL));
  round(group, 0.2, 0.28, WHITE, [[3.1, 1.45, -3.6]]);

  // The kitchen along the wall behind the table; the bathroom.
  group.add(strips([
    { at: [3.4, 0.45, 3.68], size: [3.6, 0.9, 0.6] },
    { at: [3.4, 1.85, 3.82], size: [3.6, 0.7, 0.34] },
    { at: [-7.2, 0.28, 3.5], size: [1.5, 0.56, 0.8] },
    { at: [-6, 0.42, 3.72], size: [0.6, 0.84, 0.45] },
    { at: [-4.9, 0.22, 3.6], size: [0.4, 0.44, 0.6] },
    { at: [-6.85, 0.5, -2.6], size: [2, 0.2, 1.6] },
  ], WHITE));
  group.add(strips([{ at: [3.4, 0.915, 3.68], size: [3.64, 0.03, 0.64] }, { at: [5.75, 0.95, 3.66], size: [0.75, 1.9, 0.66] }], METAL));

  group.userData[SET_CALLED_KEY] = [
    ['dining table laid for four', TABLE.x, TABLE.z], ...PLACES.map(({ x, side }): SetCalled => ['chair that faces it', x, TABLE.z + side * 0.78]), ['kitchen counter', 3.4, 3.7], ['fridge', 5.75, 3.7],
    ['sofa, faces +z', 1.2, -3.4], ['armchair, faces +x', -0.75, -1.95], ['low table', 1.2, -1.75], ['sideboard', 6.75, -2.4],
    ['bed', -6.9, -2.6], ['wardrobe', -4.6, 0.45], ['bath', -7.2, 3.5],
    ['front door', -3, front], ['living room to hall', living, 1.15], ['hall to bedroom', hall, -2.15], ['hall to bathroom', hall, 2.45],
  ] satisfies SetCalled[];
  return { group, height: HIGH, setTint: tintSolids(group) };
}
