// The vehicles Magic Booklet draws itself: a fighter jet, a helicopter that lands, a speedboat and a ship.
// Imports three.js, so only the vendored viewport may import this (layout-studio-lazy-boundary.test.ts).
//
// Metres at scale 1, facing -z. What flies stands on the ground at y 0 and is in the air above it;
// what floats has its waterline at y 0 and a little hull under it, so it sits in a water stage.
import * as THREE from 'three';

import type { AnimInput, BuiltAsset } from '@/vendor/blockout/viewport/builders';

import type { LayoutSolidShape } from './layout-entity-size';
import { solidMesh } from './layout-shape-models';
import { tintSolids } from './layout-solid-models';

type Triple = readonly [number, number, number];
const [GREY, DARK, PALE, GLASS] = [0x8a8a92, 0x55555c, 0xa6a6ae, 0x3f444d];

function add(parent: THREE.Object3D, shape: LayoutSolidShape, [x, y, z]: Triple, [w, h, d]: Triple, color = GREY, turn: Triple = [0, 0, 0]): THREE.Mesh {
  const mesh = solidMesh(shape, { x: w, y: h, z: d }, color);
  mesh.position.set(x, y, z);
  mesh.rotation.set(turn[0], turn[1], turn[2], 'YXZ');
  parent.add(mesh);
  return mesh;
}
const pair = (parent: THREE.Object3D, shape: LayoutSolidShape, [x, y, z]: Triple, size: Triple, color?: number, [a, b, c]: Triple = [0, 0, 0]): void => {
  add(parent, shape, [x, y, z], size, color, [a, b, c]);
  add(parent, shape, [-x, y, z], size, color, [a, -b, -c]);
};

/** A flat plate of this outline (x, z), this thick: a wing, a fin, a deck. */
function plate(parent: THREE.Object3D, outline: readonly (readonly [number, number])[], thick: number, [x, y, z]: Triple, color = GREY, turn: Triple = [0, 0, 0]): THREE.Mesh {
  const shape = new THREE.Shape(outline.map(([px, pz]) => new THREE.Vector2(px, -pz)));
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, -thick / 2, 0);
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.origColor = color;
  mesh.position.set(x, y, z);
  mesh.rotation.set(turn[0], turn[1], turn[2], 'YXZ');
  parent.add(mesh);
  return mesh;
}
const flip = (outline: readonly (readonly [number, number])[]): [number, number][] => outline.map(([x, z]) => [-x, z] as [number, number]).reverse();

/** A hull: full at the stern, drawn to a point at the bow, its sides leaning in to a keel. */
function hull(parent: THREE.Object3D, { length, beam, deck, keel, rake }: { length: number; beam: number; deck: number; keel: number; rake: number }, color = GREY): void {
  const rows = 14;
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= rows; i++) {
    const t = i / rows;
    // Its half width from stern to bow, and the sheer that lifts the bow.
    const half = (beam / 2) * Math.sqrt(Math.max(0, 1 - Math.max(0, (t - 0.42) / 0.58) ** 2.2));
    const top = deck * (1 + 0.28 * t ** 3);
    const z = length / 2 - length * t;
    const under = z + rake * t ** 4;
    positions.push(-half, top, z, -half * 0.72, keel, under, half * 0.72, keel, under, half, top, z);
    if (i === rows) continue;
    const a = i * 4;
    const b = a + 4;
    for (const [p, q] of [[0, 1], [1, 2], [2, 3], [3, 0]] as const) index.push(a + p, b + p, a + q, b + p, b + q, a + q);
  }
  index.push(0, 1, 2, 0, 2, 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  const flat = geometry.toNonIndexed();
  flat.computeVertexNormals();
  const mesh = new THREE.Mesh(flat, new THREE.MeshLambertMaterial({ color }));
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.origColor = color;
  parent.add(mesh);
}

type Moment = Pick<AnimInput, 'speed' | 'time' | 'distance' | 'above' | 'scale'>;
type Model = (body: THREE.Group) => ((moment: Required<Moment>) => void) | void;

const fighterJet: Model = (body) => {
  const y = 1.95;
  add(body, 'capsule', [0, y, 0.6], [1.5, 11.6, 1.25], GREY, [Math.PI / 2, 0, 0]);
  add(body, 'cone', [0, y - 0.05, -6.6], [1.15, 3.4, 1.0], GREY, [-Math.PI / 2, 0, 0]);
  add(body, 'sphere', [0, y + 0.62, -3.2], [0.85, 0.95, 2.7], GLASS);
  pair(body, 'box', [0.95, y - 0.12, 0.1], [0.75, 0.95, 5.2]);
  const wing = [[0, -3.0], [4.4, 1.3], [4.4, 2.3], [0, 2.9]] as const;
  plate(body, wing, 0.14, [0.7, y, 0.4]);
  plate(body, flip(wing), 0.14, [-0.7, y, 0.4]);
  const tail = [[0, -1.0], [2.1, 0.7], [2.1, 1.3], [0, 1.2]] as const;
  plate(body, tail, 0.1, [0.75, y - 0.05, 5.4]);
  plate(body, flip(tail), 0.1, [-0.75, y - 0.05, 5.4]);
  // Two fins, leaning out.
  const fin = [[0, -1.2], [2.35, 0.6], [2.35, 1.35], [0, 1.4]] as const;
  plate(body, fin, 0.1, [0.75, y + 0.45, 4.5], GREY, [0, 0, 1.24]);
  plate(body, flip(fin), 0.1, [-0.75, y + 0.45, 4.5], GREY, [0, 0, -1.24]);
  pair(body, 'cylinder', [0.45, y, 6.7], [0.82, 1.2, 0.82], DARK, [Math.PI / 2, 0, 0]);
  const gear = new THREE.Group();
  body.add(gear);
  add(gear, 'cylinder', [0, 0.85, -3.6], [0.14, 1.3, 0.14], DARK);
  add(gear, 'cylinder', [0, 0.3, -3.6], [0.6, 0.22, 0.6], DARK, [0, 0, Math.PI / 2]);
  pair(gear, 'cylinder', [1.15, 0.9, 1.4], [0.16, 1.2, 0.16], DARK);
  pair(gear, 'cylinder', [1.15, 0.36, 1.4], [0.72, 0.28, 0.72], DARK, [0, 0, Math.PI / 2]);
  return ({ above, scale }) => {
    gear.visible = above < 3 * scale;
  };
};

const helicopter: Model = (body) => {
  const tilt = new THREE.Group();
  body.add(tilt);
  add(tilt, 'sphere', [0, 1.75, -0.7], [2.0, 2.2, 4.4]);
  add(tilt, 'sphere', [0, 1.85, -1.75], [1.75, 1.75, 2.7], GLASS);
  add(tilt, 'box', [0, 2.75, 0.1], [1.0, 0.6, 2.3]);
  add(tilt, 'cone', [0, 2.15, 4.0], [1.0, 6.6, 1.0], GREY, [Math.PI / 2, 0, 0]);
  add(tilt, 'cylinder', [0, 2.2, 4.4], [0.34, 5.0, 0.34], GREY, [Math.PI / 2, 0, 0]);
  plate(tilt, [[0, -0.6], [1.5, 0.2], [1.5, 0.8], [0, 0.5]], 0.12, [0, 2.3, 6.6], GREY, [0, 0, Math.PI / 2]);
  add(tilt, 'box', [0, 2.2, 5.6], [2.2, 0.08, 0.6]);
  pair(tilt, 'capsule', [1.05, 0.08, -0.5], [0.14, 4.2, 0.14], DARK, [Math.PI / 2, 0, 0]);
  for (const z of [-1.5, 0.5]) pair(tilt, 'cylinder', [0.85, 0.5, z], [0.1, 1.0, 0.1], DARK, [0, 0, 0.42]);
  add(tilt, 'cylinder', [0, 3.2, -0.3], [0.26, 0.7, 0.26], DARK);
  const rotor = new THREE.Group();
  rotor.position.set(0, 3.52, -0.3);
  tilt.add(rotor);
  for (let blade = 0; blade < 4; blade++) {
    const arm = new THREE.Group();
    arm.rotation.y = (blade * Math.PI) / 2 + 0.4;
    add(arm, 'box', [0, 0, 2.75], [0.32, 0.06, 5.2], DARK);
    rotor.add(arm);
  }
  add(rotor, 'cylinder', [0, 0, 0], [0.6, 0.18, 0.6], DARK);
  const back = new THREE.Group();
  back.position.set(0.24, 2.9, 6.9);
  tilt.add(back);
  for (const angle of [0, Math.PI / 2]) add(back, 'box', [0, 0, 0], [0.05, 0.14, 1.7], DARK, [angle, 0, 0]);
  return ({ speed, time, distance, above, scale }) => {
    // Parked, its blades stand still. In the air, or once it has moved, they turn.
    const turning = above > 0.05 * scale || distance > 0 || speed > 0;
    rotor.rotation.y = turning ? time * 27 : 0;
    back.rotation.x = turning ? time * 61 : 0;
    // It leans the way it goes, off the ground.
    tilt.rotation.x = above > 0.3 * scale ? -Math.min(0.22, (speed / scale) * 0.009) : 0;
  };
};

const afloat = (body: THREE.Group, heave: number, roll: number, slow: number, plane: number) => ({ speed, time, scale }: Required<Moment>): void => {
  body.position.y = Math.sin(time * 1.3 * slow) * heave;
  body.rotation.z = Math.sin(time * 0.9 * slow + 1) * roll;
  body.rotation.x = Math.min(plane, (speed / scale) * plane * 0.08) + Math.sin(time * 1.1 * slow) * roll * 0.5;
};

const speedboat: Model = (body) => {
  hull(body, { length: 7, beam: 2.3, deck: 0.85, keel: -0.3, rake: 1.2 }, PALE);
  add(body, 'box', [0, 0.95, 0.9], [1.7, 0.08, 3.6], DARK);
  add(body, 'box', [0, 1.15, -0.75], [1.9, 0.5, 0.9]);
  add(body, 'box', [0, 1.55, -0.55], [1.75, 0.55, 0.07], GLASS, [0.5, 0, 0]);
  pair(body, 'box', [0.45, 1.2, 0.7], [0.55, 0.5, 0.5]);
  pair(body, 'box', [0.45, 1.6, 0.95], [0.55, 0.6, 0.12]);
  add(body, 'box', [0, 1.2, 2.4], [1.7, 0.5, 0.6]);
  add(body, 'box', [0, 0.85, 3.65], [0.55, 1.2, 0.6], DARK);
  return afloat(body, 0.05, 0.02, 1, 0.1);
};

const ship: Model = (body) => {
  hull(body, { length: 110, beam: 18, deck: 9, keel: -1.2, rake: 7 });
  // A white house aft with its bridge across the top, a funnel, a mast, and hatches down the deck.
  for (const [level, [w, h, d]] of ([[14.5, 4, 17], [13.5, 3.4, 14], [12.5, 3.4, 11.5]] as const).entries()) add(body, 'box', [0, 11 + level * 3.6, 34], [w, h, d], PALE);
  add(body, 'box', [0, 21.8, 30.5], [18, 2.8, 5], PALE);
  add(body, 'box', [0, 22.1, 27.95], [16.5, 1.2, 0.2], GLASS);
  add(body, 'cylinder', [0, 22.5, 39], [4.2, 7.5, 5.4], DARK);
  add(body, 'cylinder', [0, 27, 31], [0.6, 8, 0.6], DARK);
  for (const [i, z] of [14, 0, -14, -28].entries()) add(body, 'box', [0, 10.4 + i * 0.05, z], [12.5, 2.6, 11.5], i % 2 ? GREY : DARK);
  for (const z of [7, -21]) {
    add(body, 'cylinder', [0, 15, z], [1.1, 12, 1.1], PALE);
    add(body, 'box', [0, 20.6, z - 4.5], [0.6, 0.6, 9.5], PALE, [-0.25, 0, 0]);
  }
  add(body, 'cylinder', [0, 15, -44], [0.5, 9, 0.5], PALE);
  return afloat(body, 0.25, 0.008, 0.45, 0.004);
};

const MODELS: Readonly<Record<string, Model>> = {
  'vehicle.fighterJet': fighterJet,
  'vehicle.helicopter': helicopter,
  'vehicle.speedboat': speedboat,
  'vehicle.ship': ship,
};

/** A vehicle of ours, or null for whatever is not one. */
export function buildVehicle(assetId: string, height: number): BuiltAsset | null {
  const model = Object.hasOwn(MODELS, assetId) ? MODELS[assetId]! : null;
  if (!model) return null;
  const group = new THREE.Group();
  group.name = assetId;
  // What it does with itself is done to its body: the group is the studio's to move.
  const body = new THREE.Group();
  body.rotation.order = 'YXZ';
  group.add(body);
  const move = model(body);
  const animate = ({ speed, time, distance, above = 0, scale = 1 }: Moment): void => move?.({ speed, time, distance, above, scale });
  animate({ speed: 0, time: 0, distance: 0 });
  return { group, height, animate, setTint: tintSolids(group) };
}
