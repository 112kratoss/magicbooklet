// How a stage of ours is drawn: its ground or its floor, walls and ceiling, what lies on the ground so
// that moving over it can be seen, and what stands beyond the edge. Imports three.js, so only the
// vendored viewport may import this (layout-studio-lazy-boundary.test.ts).
//
// Nothing here is a picture on a surface: the clip's plain look paints every surface one grey, and only
// shapes are left of it. Everything scattered comes from a fixed seed, so a stage is always the same.
import * as THREE from 'three';

import type { Entity } from '@/vendor/blockout/engine/types';
import type { AnimInput, BuiltAsset } from '@/vendor/blockout/viewport/builders';

import { landBelow, stageOf, type LayoutBackdrop, type LayoutStage, type LayoutSurface } from './layout-stages';
import { seededRun } from './layout-seeded';
import { tintSolids } from './layout-solid-models';

interface SurfaceLook {
  color: number;
  /** What lies on it: a low mound, a stone, a clump of grass, a long ridge. */
  litter?: { shape: 'mound' | 'stone' | 'clump' | 'ridge'; color: number; share: number };
  /** Lines pressed into it, metres apart; `both` ways or along z alone. */
  seams?: { every: number; both: boolean; color: number };
}

const SURFACES: Record<LayoutSurface, SurfaceLook> = {
  grass: { color: 0x6f8060, litter: { shape: 'clump', color: 0x5c7050, share: 1 } },
  sand: { color: 0xc4b088, litter: { shape: 'ridge', color: 0xac9562, share: 0.8 } },
  snow: { color: 0xe4e8ee, litter: { shape: 'mound', color: 0xbcc6d3, share: 0.8 } },
  ice: { color: 0xc3d6e2, litter: { shape: 'ridge', color: 0xdfeaf1, share: 0.45 } },
  water: { color: 0x3f6478 },
  dirt: { color: 0x7d6a55, litter: { shape: 'stone', color: 0x6c5b49, share: 0.9 } },
  rock: { color: 0x74747a, litter: { shape: 'stone', color: 0x63636a, share: 1.4 } },
  asphalt: { color: 0x4a4a50, litter: { shape: 'mound', color: 0x424248, share: 0.25 } },
  concrete: { color: 0x9a9aa0, seams: { every: 4, both: true, color: 0x7f7f86 } },
  wood: { color: 0x9a7b58, seams: { every: 0.4, both: false, color: 0x7d6346 } },
  white: { color: 0xd8d8dc },
};
const [WALL, CEILING, DOOR, LAMP] = [0xa9a9b0, 0xb9b9be, 0x77777f, 0xe6e6ea];

function lit(geometry: THREE.BufferGeometry, color: number, casts = false): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color }));
  mesh.castShadow = casts;
  mesh.receiveShadow = true;
  mesh.userData.origColor = color;
  return mesh;
}

function many(geometry: THREE.BufferGeometry, color: number, places: THREE.Matrix4[], casts = false): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshLambertMaterial({ color }), places.length);
  places.forEach((place, index) => mesh.setMatrixAt(index, place));
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = casts;
  mesh.receiveShadow = true;
  mesh.userData.origColor = color;
  mesh.computeBoundingSphere();
  return mesh;
}

const place = (x: number, y: number, z: number, turn: number, w: number, h: number, d: number): THREE.Matrix4 =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn), new THREE.Vector3(w, h, d));

const flatGround = (width: number, depth: number, color: number): THREE.Mesh => lit(new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2), color);

const LITTER = {
  mound: () => new THREE.SphereGeometry(0.5, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2),
  stone: () => new THREE.DodecahedronGeometry(0.5),
  // Low and round: a pointed one reads as a fir, and makes a person a giant.
  clump: () => new THREE.SphereGeometry(0.5, 7, 4, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 2, 1),
  ridge: () => new THREE.SphereGeometry(0.5, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2),
} as const;
/** How wide, how high and how long a piece is for its size. */
const BUILD = { mound: [1, 0.07, 0.8], stone: [1, 0.55, 0.8], clump: [1, 0.3, 0.8], ridge: [0.35, 0.05, 2.4] } as const;

/** Small things near the middle, larger ones farther out: a few thousand in all, whatever the size of the ground. */
function litter(group: THREE.Group, { widthM, depthM }: LayoutStage, { shape, color, share }: NonNullable<SurfaceLook['litter']>, clear: number): void {
  const random = seededRun(7);
  const places: THREE.Matrix4[] = [];
  const [w, h, d] = BUILD[shape];
  for (const [within, count, size] of [[12, 260, 0.22], [45, 520, 0.42], [160, 620, 1], [600, 620, 3], [2900, 620, 10]] as const) {
    if (within / 4 > Math.max(widthM, depthM) / 2) break;
    const [halfX, halfZ] = [Math.min(within, widthM / 2), Math.min(within, depthM / 2)];
    // As thick on a narrow strip as on a field, not as many.
    const room = (halfX / within) * (halfZ / within);
    for (let i = 0; i < count * share * room; i++) {
      const [x, z, turn, grow] = [(random() * 2 - 1) * halfX, (random() * 2 - 1) * halfZ, random() * Math.PI, size * (0.5 + random())];
      // The large ones stay out of the middle, where people act.
      if (size >= 1 && Math.hypot(x, z) < clear + size * 6) continue;
      // Wind lays every ridge the same way.
      const across = shape === 'ridge' ? 0.5 + (turn - Math.PI / 2) * 0.12 : turn;
      // Sunk by a quarter: a dome meets the ground upright, and that sliver of a rim is drawn in dots.
      places.push(place(x, shape === 'stone' ? 0 : h * grow * -0.25, z, across, w * grow * (shape === 'ridge' ? 2 : 1), h * grow, d * grow));
    }
  }
  if (places.length > 0) group.add(many(LITTER[shape](), color, places));
}

/** Lines in a floor, a centimetre proud of it: as far out as a line that thin can be told from the floor. */
function seams(group: THREE.Group, { widthM, depthM }: LayoutStage, { every, both, color }: NonNullable<SurfaceLook['seams']>): void {
  const reach = 60;
  const [w, d] = [Math.min(widthM, reach * 2), Math.min(depthM, reach * 2)];
  const step = Math.max(every, w / 120);
  const places: THREE.Matrix4[] = [];
  for (let x = -Math.floor((w / 2 - 0.02) / step) * step; x <= w / 2 - 0.02; x += step) places.push(place(x, 0.004, 0, 0, 0.03, 0.008, d));
  if (both) for (let z = -Math.floor((d / 2 - 0.02) / step) * step; z <= d / 2 - 0.02; z += step) places.push(place(0, 0.004, z, 0, w, 0.008, 0.03));
  group.add(many(new THREE.BoxGeometry(1, 1, 1), color, places));
}

/** Each wave goes as fast as water of its length does. */
const WAVES = [
  { way: 0.35, length: 17, height: 0.16 },
  { way: -0.5, length: 9.5, height: 0.08 },
  { way: 1.25, length: 5.8, height: 0.04 },
].map(({ way, length, height }) => {
  const k = (Math.PI * 2) / length;
  return { k, kx: Math.sin(way) * k, kz: Math.cos(way) * k, height, pace: Math.sqrt(9.81 * k) };
});
const waterAt = (x: number, z: number, time: number): number => WAVES.reduce((y, { kx, kz, height, pace }) => y + height * Math.sin(kx * x + kz * z - pace * time), 0);

/** Open water: long low waves round the middle that die down into a level sea. */
function water(group: THREE.Group, stage: LayoutStage, color: number): (input: Pick<AnimInput, 'time'>) => void {
  const [w, d] = [Math.min(stage.widthM, 280), Math.min(stage.depthM, 280)];
  if (stage.widthM > w || stage.depthM > d) {
    // The sea round the waves, with a hole where they are.
    const sea = new THREE.Shape([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => new THREE.Vector2((x! * stage.widthM) / 2, (z! * stage.depthM) / 2)));
    sea.holes.push(new THREE.Path([[-1, -1], [-1, 1], [1, 1], [1, -1]].map(([x, z]) => new THREE.Vector2((x! * w) / 2, (z! * d) / 2))));
    group.add(lit(new THREE.ShapeGeometry(sea).rotateX(-Math.PI / 2), color));
  }
  const cells = (span: number) => Math.min(120, Math.max(8, Math.round(span / 2)));
  const geometry = new THREE.PlaneGeometry(w, d, cells(w), cells(d)).rotateX(-Math.PI / 2);
  group.add(lit(geometry, color));
  const foam = whitecaps(group, w, d);
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  return ({ time }) => {
    for (let i = 0; i < position.count; i++) {
      const [x, z] = [position.getX(i), position.getZ(i)];
      const calm = Math.min(1, 6 * Math.min(0.5 - Math.abs(x) / w, 0.5 - Math.abs(z) / d));
      let [y, sx, sz] = [0, 0, 0];
      for (const { kx, kz, height, pace } of WAVES) {
        const at = kx * x + kz * z - pace * time;
        y += height * Math.sin(at);
        sx += height * kx * Math.cos(at);
        sz += height * kz * Math.cos(at);
      }
      position.setY(i, y * calm);
      const long = Math.hypot(sx * calm, 1, sz * calm);
      normal.setXYZ(i, (-sx * calm) / long, 1 / long, (-sz * calm) / long);
    }
    position.needsUpdate = true;
    normal.needsUpdate = true;
    foam(time);
  };
}

/** White water along the crests of the longest wave, going with them: a clip's plain look has no shine to show that water moves. */
function whitecaps(group: THREE.Group, width: number, depth: number): (time: number) => void {
  const [{ k, kx, kz, pace }] = WAVES as [(typeof WAVES)[number]];
  const reach = Math.min(70, Math.min(width, depth) / 2);
  const random = seededRun(31);
  const crests = Math.max(1, Math.floor((reach * 2 * k) / (Math.PI * 2)));
  const caps = Array.from({ length: Math.round(crests * reach * 0.5) }, (_, i) => ({ crest: i % crests, along: (random() * 2 - 1) * reach, off: (random() - 0.5) * 0.9, long: 0.7 + random() * 1.8, ripe: random() * Math.PI * 2 }));
  const mesh = many(new THREE.SphereGeometry(0.5, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), 0xb9cbd3, caps.map(() => new THREE.Matrix4()));
  mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(), reach * 1.6);
  group.add(mesh);
  const [sin, cos] = [kx / k, kz / k];
  const turn = Math.atan2(sin, cos);
  const span = (crests * Math.PI * 2) / k;
  return (time) => {
    caps.forEach(({ crest, along, off, long, ripe }, i) => {
      const gone = (Math.PI / 2 + crest * Math.PI * 2 + pace * time) / k + off;
      const on = gone - Math.floor(gone / span + 0.5) * span;
      const [x, z] = [sin * on + cos * along, cos * on - sin * along];
      // It breaks and dies, and is gone by the edge, where the water is level.
      const edge = Math.max(Math.abs(x) / (width / 2), Math.abs(z) / (depth / 2), Math.abs(on) / (span / 2));
      const size = Math.max(0, Math.sin(time * 0.9 + ripe)) * Math.min(1, Math.max(0, (1 - edge) * 5));
      mesh.setMatrixAt(i, place(x, waterAt(x, z, time) - 0.02, z, turn, long * size + 1e-6, 0.12 * size + 1e-6, 0.38 * size + 1e-6));
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
}

/** A place on the edge of a ground, `along` going once round it from 0 to 1. */
function onEdge(along: number, halfX: number, halfZ: number): { x: number; z: number } {
  let left = along * 4 * (halfX + halfZ);
  if (left < 2 * halfZ) return { x: halfX, z: left - halfZ };
  left -= 2 * halfZ;
  if (left < 2 * halfX) return { x: halfX - left, z: halfZ };
  left -= 2 * halfX;
  if (left < 2 * halfZ) return { x: -halfX, z: halfZ - left };
  return { x: left - 2 * halfZ - halfX, z: -halfZ };
}

const between = (value: number, least: number, most: number): number => Math.min(most, Math.max(least, value));

/** What stands beyond the edge, all the way round, sized to read from the middle. None of it stands on the ground itself. */
function backdrop(group: THREE.Group, kind: Exclude<LayoutBackdrop, 'none'>, stage: LayoutStage): void {
  const { widthM, depthM, surface } = stage;
  const random = seededRun(19);
  const [halfX, halfZ] = [widthM / 2, depthM / 2];
  const [long, short] = [Math.max(halfX, halfZ), Math.min(halfX, halfZ)];
  const round = 4 * (halfX + halfZ);
  /**
   * `size` is told how far from the middle the edge is there, and answers with what stands behind it:
   * `foot`, the most it reaches from its own middle, and `gap`, what is left between it and the edge.
   */
  const spots = <T extends { foot: number; gap: number }>(count: number, size: (away: number, roll: number) => T): (T & { x: number; z: number; turn: number })[] =>
    Array.from({ length: count }, (_, i) => {
      const along = (i + random() * 0.7) / count;
      const edge = onEdge(along, halfX, halfZ);
      const sized = size(Math.hypot(edge.x, edge.z), random());
      const out = sized.foot + sized.gap;
      return { ...sized, ...onEdge(along, halfX + out, halfZ + out), turn: random() * Math.PI };
    });
  // The land it stands on runs on past the edge, a little below.
  const past = Math.max(45, long * 1.6);
  const beyond = flatGround(widthM + past * 2, depthM + past * 2, SURFACES[surface].color);
  beyond.position.y = -landBelow(stage);
  group.add(beyond);
  if (kind === 'hills' || kind === 'mountains') {
    const steep = kind === 'mountains';
    const near = (away: number): number => between(away, long * 0.3, long);
    const places = spots(steep ? 46 : 38, (away, roll) => {
      const of = near(away);
      return { foot: of * (0.3 + roll * 0.24), gap: random() * 0.2 * of, high: of * (steep ? 0.26 + roll * 0.3 : 0.1 + roll * 0.09), sunk: of * 0.01 };
    }).map(({ x, z, turn, foot, high, sunk }) => place(x, -sunk, z, turn, foot * 2, high, foot * 1.6));
    const shape = steep ? new THREE.ConeGeometry(0.5, 1, 7).translate(0, 0.5, 0) : new THREE.SphereGeometry(0.5, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, 2, 1);
    group.add(many(shape, steep ? 0x7c8088 : 0x74806c, places));
    if (steep) {
      const foothills = spots(40, (away, roll) => ({ foot: near(away) * 0.21, gap: random() * 0.05 * near(away), high: near(away) * (0.07 + roll * 0.09), sunk: near(away) * 0.01 }));
      group.add(many(new THREE.ConeGeometry(0.5, 1, 7).translate(0, 0.5, 0), 0x8d9199, foothills.map(({ x, z, turn, foot, high, sunk }) => place(x, -sunk, z, turn, foot * 2, high, foot * 1.4))));
    }
  } else if (kind === 'city') {
    // Low round a small ground, or it is a wall; three greys and a line at each floor tell one from the next.
    const tall = Math.max(Math.min(1, short / 220), short / 400);
    const block = Math.max(8, short * 0.07);
    const shades: THREE.Matrix4[][] = [[], [], []];
    const floors: THREE.Matrix4[] = [];
    const blocks = spots(between(Math.round((round * 2.8) / block), 70, 600), (_, roll) => {
      const wide = block * (0.7 + random() * 0.8);
      const deep = wide * (0.8 + random() * 0.6);
      return { wide, deep, high: Math.max(9, (22 + roll ** 2.4 * 130) * tall), foot: Math.max(wide, deep) * 0.51, gap: 1 + random() * Math.max(20, short * 0.47) };
    });
    for (const [i, { x, z, turn, wide, deep, high }] of blocks.entries()) {
      const facing = Math.round(turn) * (Math.PI / 2);
      shades[i % 3]!.push(place(x, -1, z, facing, wide, high, deep));
      const each = Math.max(3.2, high / 9);
      for (let y = each * 0.9; y < high - each * 0.6; y += each) floors.push(place(x, y - 1, z, facing, wide * 1.012, each * 0.42, deep * 1.012));
    }
    shades.forEach((places, i) => group.add(many(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), [0x8c8c96, 0xa3a3ab, 0x767680][i]!, places)));
    group.add(many(new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0), 0x5b5b66, floors));
  } else {
    const grow = Math.max(1, short / 130);
    const trees = spots(between(Math.round((round * 0.375) / Math.sqrt(grow)), 90, 1200), (_, roll) => {
      const tall = (7 + roll * 7) * grow;
      return { tall, foot: tall * 0.24, gap: 1 + random() * Math.max(8, short * 0.23) };
    });
    group.add(many(new THREE.CylinderGeometry(0.5, 0.5, 1, 6).translate(0, 0.5, 0), 0x5d5348, trees.map(({ x, z, turn, tall }) => place(x, 0, z, turn, tall * 0.05, tall * 0.3, tall * 0.05))));
    group.add(many(new THREE.ConeGeometry(0.5, 1, 8).translate(0, 0.5, 0), 0x55684a, trees.map(({ x, z, turn, tall }) => place(x, tall * 0.16, z, turn, tall * 0.46, tall * 0.84, tall * 0.46))));
  }
}

/** Walls and a ceiling that face in: from outside they are not there, so a room can be looked into from anywhere. */
function indoors(group: THREE.Group, { widthM: w, depthM: d, heightM: h = 3 }: LayoutStage, corridor: boolean): void {
  const wall = (long: number, x: number, z: number, turn: number): void => {
    const mesh = lit(new THREE.PlaneGeometry(long, h), WALL);
    mesh.position.set(x, h / 2, z);
    mesh.rotation.y = turn;
    const skirting = lit(new THREE.PlaneGeometry(long, 0.12), DOOR);
    skirting.position.set(0, 0.06 - h / 2, 0.012);
    mesh.add(skirting);
    group.add(mesh);
  };
  wall(w, 0, -d / 2, 0);
  wall(w, 0, d / 2, Math.PI);
  wall(d, -w / 2, 0, Math.PI / 2);
  wall(d, w / 2, 0, -Math.PI / 2);
  // Faced down it gets none of the sky's light, and was black in the studio.
  const ceiling = lit(new THREE.PlaneGeometry(w, d).rotateX(Math.PI / 2), CEILING);
  (ceiling.material as THREE.MeshLambertMaterial).emissive.setHex(0x54545a);
  ceiling.position.y = h;
  group.add(ceiling);
  const [doorWide, doorTall] = [0.95, Math.min(2.1, h * 0.85)];
  const doors: THREE.Matrix4[] = [];
  if (corridor) {
    // Doors down both sides and lamps overhead: without them nothing says how far along it one is.
    for (let z = -Math.floor((d / 2 - 1.5) / 4) * 4; z <= d / 2 - 1.5; z += 4) {
      doors.push(place(-w / 2 + 0.03, doorTall / 2, z, Math.PI / 2, doorWide, doorTall, 1), place(w / 2 - 0.03, doorTall / 2, z + 2 <= d / 2 - 0.6 ? z + 2 : z, -Math.PI / 2, doorWide, doorTall, 1));
    }
    const lamps: THREE.Matrix4[] = [];
    for (let z = -Math.floor((d / 2 - 1) / 4) * 4; z <= d / 2 - 1; z += 4) lamps.push(place(0, h - 0.03, z, 0, Math.min(0.5, w * 0.4), 0.05, 1.3));
    const row = many(new THREE.BoxGeometry(1, 1, 1), LAMP, lamps);
    (row.material as THREE.MeshLambertMaterial).emissive.setHex(0xb4b4b8);
    group.add(row);
  } else if (w > 2.4) doors.push(place(Math.min(w / 2 - 0.9, w * 0.28), doorTall / 2, -d / 2 + 0.03, 0, doorWide, doorTall, 1));
  // Panels that face in, as the walls do: from outside a door would hide whoever is behind it.
  if (doors.length > 0) group.add(many(new THREE.PlaneGeometry(1, 1), DOOR, doors));
}

/** A stage of ours, or null for whatever is not one. */
export function buildStage(assetId: string, params: Entity['params']): BuiltAsset | null {
  const stage = stageOf({ assetId, params });
  if (!stage) return null;
  const group = new THREE.Group();
  group.name = assetId;
  const look = SURFACES[stage.surface];
  let animate: BuiltAsset['animate'];
  if (stage.surface === 'water') {
    animate = water(group, stage, look.color);
    animate({ gait: 'stand', phase: 0, speed: 0, distance: 0, time: 0 });
  } else group.add(flatGround(stage.widthM, stage.depthM, look.color));
  if (look.seams) seams(group, stage, look.seams);
  if (stage.heightM !== undefined) indoors(group, stage, assetId === 'env.corridor');
  else {
    if (look.litter) litter(group, stage, look.litter, 6);
    if (stage.backdrop && stage.backdrop !== 'none') backdrop(group, stage.backdrop, stage);
  }
  return { group, height: stage.heightM ?? 0.1, animate, setTint: tintSolids(group) };
}
