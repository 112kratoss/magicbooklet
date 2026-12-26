/**
 * What stands in a set, measured from the meshes that are drawn: the table the server reads
 * (`src/lib/layout-set-places.json`) is this, written down, and `layout-set-places.test.ts` holds the
 * one to the other. Metres on the layout's axes, y up.
 */
import * as THREE from 'three';

import { SET_CALLED_KEY, type SetCalled } from '@/lib/layout-home-models';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

export type Span = [from: number, to: number];
export interface SetFloor {
  x: Span;
  z: Span;
  top: number;
  /** Of a ramp: how high it is at the two ends of z. */
  ends?: Span;
}
export interface SetBlock {
  /** What it is, where the model says. */
  name?: string;
  x: Span;
  z: Span;
  /** How high its top is; of several, the lowest and the highest. */
  top: number | Span;
  /** How many alike there are between those, where more than two. */
  count?: number;
  /** The size of one of them, across and along. */
  each?: [across: number, along: number];
  /** The middle of each of them, x and z, where they are few or tall enough to hide somebody. */
  at?: [x: number, z: number][];
}
export interface SetPlaces {
  /** Where one can stand, the ground first. */
  floors: SetFloor[];
  /** How high what closes each side is; a side that is not here is open. */
  sides: Partial<Record<'-x' | '+x' | '-z' | '+z', number>>;
  /** What stands on the floors, the largest first. */
  blocks: SetBlock[];
  /** What else the model names, which is no block: a door. */
  called?: SetCalled[];
  /** Open places for people: x, z and the height of what is under them. */
  people: [x: number, z: number, y: number][];
  /** Where a camera sees the first of them with the set behind them, and which way it looks. */
  cameras: { x: number; y: number; z: number; panDeg: number }[];
}

const r1 = (value: number): number => Math.round(value * 10) / 10 || 0;
const r2 = (value: number): number => Math.round(value * 100) / 100 || 0;

interface Piece {
  mesh: THREE.Mesh;
  box: THREE.Box3;
  isSeeThrough: boolean;
  isTurned: boolean;
  isBox: boolean;
  /** Which way a flat panel faces: from behind it is not there. */
  faces?: THREE.Vector3;
}
/** The box of a mesh; of many things drawn as one, of each of them: what is instanced, and boxes joined into one (`strips`). */
function boxesOf(mesh: THREE.Mesh): THREE.Box3[] {
  const copies = mesh as THREE.InstancedMesh;
  if (copies.isInstancedMesh) {
    mesh.geometry.computeBoundingBox();
    const at = new THREE.Matrix4();
    return Array.from({ length: copies.count }, (_, i) => {
      copies.getMatrixAt(i, at);
      return mesh.geometry.boundingBox!.clone().applyMatrix4(at.premultiply(mesh.matrixWorld));
    });
  }
  if (mesh.geometry.type !== 'BufferGeometry') return [new THREE.Box3().setFromObject(mesh, true)];
  const corners = mesh.geometry.getAttribute('position');
  const ofABox = 24;
  return Array.from({ length: corners.count / ofABox }, (_, box) =>
    new THREE.Box3().setFromPoints(Array.from({ length: ofABox }, (_, i) => new THREE.Vector3().fromBufferAttribute(corners, box * ofABox + i).applyMatrix4(mesh.matrixWorld))));
}
function piecesOf(assetId: string): { pieces: Piece[]; called: SetCalled[] } {
  const { group } = buildAsset(assetId);
  group.updateMatrixWorld(true);
  const found: Piece[] = [];
  group.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!mesh.isMesh) return;
    const turn = new THREE.Euler().setFromRotationMatrix(mesh.matrixWorld);
    const quarter = Math.abs(Math.sin(turn.y * 2)) < 1e-3;
    for (const box of boxesOf(mesh)) found.push({
      mesh,
      box,
      isSeeThrough: (mesh.material as THREE.Material).transparent === true,
      isTurned: Math.abs(turn.x) > 1e-3 || Math.abs(turn.z) > 1e-3 || !quarter,
      isBox: mesh.geometry.type === 'BoxGeometry',
      ...(mesh.geometry.type === 'PlaneGeometry' && (mesh.material as THREE.Material).side === THREE.FrontSide ? { faces: new THREE.Vector3(0, 0, 1).transformDirection(mesh.matrixWorld) } : {}),
    });
  });
  return { pieces: found, called: (group.userData[SET_CALLED_KEY] as SetCalled[] | undefined) ?? [] };
}

const wide = ({ min, max }: THREE.Box3): Span => [max.x - min.x, max.z - min.z];
/** As high as a stage or a platform, and no higher: past it a flat top is a roof, a shelf or a wall. */
const STAGE_M = 1.65;
/** What is no higher than a kerb is stood on however narrow it is. */
const KERB_M = 0.25;

/** Whether a flat top is one that is walked on: a stage, a pavement, a tier; not a counter, a bed or a table. `below` is what is already known to be. */
function isFloor({ box, isBox, isSeeThrough, isTurned }: Piece, below: readonly Piece[]): boolean {
  if (!isBox || isSeeThrough || isTurned || box.max.y < 0.09) return false;
  // It stands on the ground, or on the tier before it, as the rows of a stand do.
  const from = Math.max(0, ...below.filter((one) => Math.abs(one.box.max.y - box.min.y) < 0.02 && wide(one.box)[0] >= wide(box)[0] - 0.1).map((one) => one.box.max.y));
  const high = box.max.y - from;
  const [across, along] = wide(box);
  const [least, area] = [Math.min(across, along), across * along];
  if (box.max.y <= KERB_M) return box.min.y < 0.08 && least >= 0.9 && area >= 2.5;
  // A tier of a cinema is a slab that starts within the one before it.
  return high <= STAGE_M && least >= 1.35 && area >= 7 && box.max.y - box.min.y > 0.15 && (box.min.y <= from + 0.02 || box.max.y - box.min.y <= 0.45);
}

/** Whether one lies over the other, as a shelf does over the shelf below it. */
const isOver = (a: THREE.Box3, b: THREE.Box3): boolean =>
  a.min.x >= b.min.x - 0.05 && a.max.x <= b.max.x + 0.05 && a.min.z >= b.min.z - 0.05 && a.max.z <= b.max.z + 0.05 && Math.max(a.min.y - b.max.y, b.min.y - a.max.y) < 1;

/** The nearest of the pieces a line of sight meets, by their boxes, and how far off it is. */
function metBy(pieces: readonly Piece[], from: THREE.Vector3, way: THREE.Vector3): { distance: number; y: number } | null {
  const sight = new THREE.Ray(from, way);
  const at = new THREE.Vector3();
  let nearest: { distance: number; y: number } | null = null;
  for (const { box, faces } of pieces) {
    if ((faces && faces.dot(way) >= 0) || !sight.intersectBox(box, at)) continue;
    const distance = at.distanceTo(from);
    if (!nearest || distance < nearest.distance) nearest = { distance, y: at.y };
  }
  return nearest;
}
/** How high the top of a mesh is over a place. */
const topAt = ({ mesh, box }: Piece, x: number, z: number): number =>
  new THREE.Raycaster(new THREE.Vector3(x, box.max.y + 1, z), new THREE.Vector3(0, -1, 0)).intersectObject(mesh, false)[0]?.point.y ?? 0;

export function measureSet(assetId: string): SetPlaces | null {
  const { pieces, called } = piecesOf(assetId);
  const ground = pieces.filter(({ box }) => box.max.y - box.min.y <= 0.06 && Math.abs(box.max.y) <= 0.1).sort((a, b) => wide(b.box)[0] * wide(b.box)[1] - wide(a.box)[0] * wide(a.box)[1])[0];
  if (!ground) return null;
  const G = ground.box;
  const spans = ({ min, max }: THREE.Box3): { x: Span; z: Span } => ({ x: [r2(min.x), r2(max.x)], z: [r2(min.z), r2(max.z)] });
  const raised: Piece[] = [];
  for (const piece of [...pieces].sort((a, b) => a.box.max.y - b.box.max.y)) if (isFloor(piece, raised)) raised.push(piece);
  // A slope that is driven or walked up: a long box, leant about x alone.
  const ramps = pieces.filter(({ box, isBox, isTurned, mesh }) => {
    const turn = new THREE.Euler().setFromRotationMatrix(mesh.matrixWorld);
    return isBox && isTurned && Math.abs(turn.y) < 1e-3 && Math.abs(turn.z) < 1e-3 && Math.abs(turn.x) < 0.4 && Math.min(...wide(box)) >= 2 && box.max.y <= STAGE_M && box.min.y < 0.1;
  });
  const floors: SetFloor[] = [
    { ...spans(G), top: 0 },
    ...raised.map(({ box }) => ({ ...spans(box), top: r2(box.max.y) })),
    ...ramps.map((piece) => {
      const { min, max } = piece.box;
      const ends: Span = [r2(topAt(piece, (min.x + max.x) / 2, min.z + 0.1)), r2(topAt(piece, (min.x + max.x) / 2, max.z - 0.1))];
      return { ...spans(piece.box), top: Math.max(...ends), ends };
    }),
  ].filter((floor, index, all) => all.findIndex((other) => JSON.stringify(other) === JSON.stringify(floor)) === index);
  const walked = new Set([...raised, ...ramps]);
  const floorAt = (x: number, z: number): number => Math.max(0, ...floors.filter((floor) => x >= floor.x[0] && x <= floor.x[1] && z >= floor.z[0] && z <= floor.z[1]).map(({ top, ends, z: [a, b] }) => (ends ? ends[0] + ((ends[1] - ends[0]) * (z - a)) / (b - a) : top)));

  const standing = pieces.filter((piece) => piece !== ground && !walked.has(piece) && (piece.box.max.y - piece.box.min.y > 0.06 || piece.box.min.y > 0.3));
  const solid = standing.filter(({ isSeeThrough }) => !isSeeThrough);

  // What closes a side: how much of it has something as high as the waist or more within a stride of the edge.
  const sides: SetPlaces['sides'] = {};
  for (const side of ['-x', '+x', '-z', '+z'] as const) {
    const [across, sign] = [side[1] as 'x' | 'z', side[0] === '-' ? 'min' : 'max'] as const;
    const along = across === 'x' ? 'z' : 'x';
    const edge = G[sign][across];
    const length = G.max[along] - G.min[along];
    const near = standing.filter(({ box }) => box.max[across] - box.min[across] <= 0.6 && box.min[across] < edge + 1.6 && box.max[across] > edge - 1.6 && box.max.y >= 0.7 && box.min.y < 0.5 && box.max[along] - box.min[along] >= Math.min(2, length / 4));
    const steps = 60;
    const highs = Array.from({ length: steps }, (_, step) => {
      const at = G.min[along] + ((step + 0.5) / steps) * length;
      return Math.max(0, ...near.filter(({ box }) => box.min[along] <= at && box.max[along] >= at).map(({ box }) => box.max.y));
    });
    const closed = highs.filter((high) => high > 0).sort((a, b) => a - b);
    if (closed.length >= steps * 0.75) sides[side] = r1(closed[Math.floor(closed.length / 4)]!);
  }
  const isEdge = ({ box }: Piece): boolean => (Object.keys(sides) as (keyof typeof sides)[]).some((side) => {
    const across = side[1] as 'x' | 'z';
    const along = across === 'x' ? 'z' : 'x';
    const edge = side[0] === '-' ? G.min[across] : G.max[across];
    const off = Math.max(Math.abs(box.min[across] - edge), Math.abs(box.max[across] - edge));
    return off < 0.45 || (off < 1.6 && box.max[across] - box.min[across] < 0.3 && box.max[along] - box.min[along] > (G.max[along] - G.min[along]) / 2);
  });

  // What stands on the floor and is met by whoever walks: pieces that touch are one thing.
  const things = solid.filter((piece) => {
    const { box } = piece;
    // A plate on a table is not the table.
    if (Math.max(...wide(box)) < 0.3 && box.max.y - box.min.y < 0.2) return false;
    const under = floorAt((box.min.x + box.max.x) / 2, (box.min.z + box.max.z) / 2);
    return box.max.y > under + 0.3 && box.min.y < under + 1.9 && !isEdge(piece);
  });
  // A wall between two rooms is a panel on each side of it, and is no part of what stands against it.
  const isWall = ({ faces, box }: Piece): boolean => faces !== undefined && box.max.y - box.min.y > 1.8;
  const isTheSame = (a: Piece, b: Piece): boolean => {
    const [one, other] = [a.box, b.box];
    if (isWall(a) !== isWall(b)) return false;
    if (isWall(a)) return Math.abs(a.faces!.dot(b.faces!)) > 0.9 && one.clone().expandByScalar(0.13).intersectsBox(other);
    return one.clone().expandByScalar(0.06).intersectsBox(other) || isOver(one, other) || isOver(other, one);
  };
  const parent = things.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index]!)));
  things.forEach((piece, i) => things.forEach((other, j) => {
    if (j > i && isTheSame(piece, other)) parent[find(i)] = find(j);
  }));
  const wholes = new Map<number, { box: THREE.Box3; made: string[] }>();
  things.forEach((piece, index) => {
    const { box, mesh } = piece;
    const whole = wholes.get(find(index)) ?? { box: new THREE.Box3(), made: isWall(piece) ? ['wall'] : [] };
    whole.box.union(box);
    whole.made.push(`${mesh.geometry.type} ${mesh.userData.origColor}`);
    wholes.set(find(index), whole);
  });
  const named = new Set<SetCalled>();
  const nameOf = ({ min, max }: THREE.Box3): string | undefined => {
    const mine = called.find((one) => one[1] >= min.x && one[1] <= max.x && one[2] >= min.z && one[2] <= max.z);
    if (mine) named.add(mine);
    return mine?.[0];
  };
  const walls = things.filter(isWall).map(({ box }) => box.clone().expandByScalar(0.1));
  // Alike is made of the same pieces, whatever its size: every tree of a wood is one of the trees.
  const alike = new Map<string, THREE.Box3[]>();
  for (const { box, made } of wholes.values()) {
    // What is as thin as a pole is told of where it is as tall as one, and not a doorpost.
    if (Math.max(...wide(box)) < 0.25 && (box.max.y < 1.5 || walls.some((wall) => wall.intersectsBox(box)))) continue;
    const key = [nameOf(box) ?? '', ...made.sort()].join();
    alike.set(key, [...(alike.get(key) ?? []), box]);
  }
  // And so are two groups that differ in a colour alone.
  const groups: { types: string; boxes: THREE.Box3[] }[] = [];
  for (const [made, boxes] of alike) {
    const types = made.replace(/(Geometry) [^,]*/gu, '$1');
    const same = groups.find((group) => group.types === types && !types.includes('wall') && [0, 1].every((axis) => Math.abs(wide(group.boxes[0]!)[axis]! - wide(boxes[0]!)[axis]!) < 0.1));
    if (same) same.boxes.push(...boxes);
    else groups.push({ types, boxes: [...boxes] });
  }
  const blocks = groups.flatMap(({ types, boxes }): SetBlock[] => {
    const name = types.includes('wall') ? 'wall' : nameOf(boxes[0]!);
    const one = ({ min, max }: THREE.Box3): SetBlock => ({ ...(name ? { name } : {}), x: [r1(min.x), r1(max.x)], z: [r1(min.z), r1(max.z)], top: r1(max.y) });
    if (boxes.length < 3 || name === 'wall') return boxes.map(one);
    const tops = boxes.map(({ max }) => r1(max.y));
    const [low, high] = [Math.min(...tops), Math.max(...tops)];
    const middles = boxes.map(({ min, max }): [number, number] => [r1((min.x + max.x) / 2), r1((min.z + max.z) / 2)]);
    const mean = (axis: 0 | 1): number => r1(boxes.reduce((sum, box) => sum + wide(box)[axis], 0) / boxes.length);
    return [{
      ...one(boxes.reduce((sum, box) => sum.union(box), new THREE.Box3())),
      top: low === high ? low : [low, high],
      count: boxes.length,
      each: [mean(0), mean(1)],
      ...(boxes.length <= 6 || (high > 1.5 && boxes.length <= 12) ? { at: middles } : {}),
    }];
  });
  const bulk = ({ x, z, top, count = 1, each }: SetBlock): number => (each ? each[0] * each[1] * count : (x[1] - x[0]) * (z[1] - z[0])) * (typeof top === 'number' ? top : top[1]);
  blocks.sort((a, b) => bulk(b) - bulk(a) || a.x[0] - b.x[0] || a.z[0] - b.z[0]);

  // Open places: the farther from everything the better, and near the middle where that is all the same.
  const inWay = [...things, ...solid.filter((piece) => isEdge(piece) && piece.box.max.y > 0.7)].map(({ box }) => box);
  const clearOf = (x: number, z: number, y: number): number => {
    let least = Math.min(x - G.min.x, G.max.x - x, z - G.min.z, G.max.z - z);
    for (const { min, max } of inWay) if (max.y > y + 0.3 && min.y < y + 1.9) least = Math.min(least, Math.hypot(Math.max(min.x - x, 0, x - max.x), Math.max(min.z - z, 0, z - max.z)));
    for (const { x: [x0, x1], z: [z0, z1], top } of floors.slice(1)) {
      const inside = x >= x0 && x <= x1 && z >= z0 && z <= z1;
      if (Math.abs(top - y) > 0.3) least = Math.min(least, inside ? 0 : Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1)));
      else if (inside && top > 0.3) least = Math.min(least, x - x0, x1 - x, z - z0, z1 - z);
    }
    return least;
  };
  const step = Math.max(0.25, Math.min(1, (G.max.x - G.min.x) / 20));
  const spots: { x: number; z: number; y: number; clear: number }[] = [];
  for (let x = Math.ceil(G.min.x / step) * step; x <= G.max.x; x += step) for (let z = Math.ceil(G.min.z / step) * step; z <= G.max.z; z += step) {
    const y = floorAt(x, z);
    const clear = clearOf(x, z, y);
    if (clear >= 0.3) spots.push({ x, z, y, clear });
  }
  const worth = ({ x, z, clear }: (typeof spots)[number]): number => Math.min(clear, 3) - 0.04 * Math.hypot(x - (G.min.x + G.max.x) / 2, z - (G.min.z + G.max.z) / 2);
  const people: typeof spots = [];
  // On a stage or a platform first: that is what it is there for.
  const stages = floors.slice(1).filter(({ top, x, z }) => top > 0.3 && (x[1] - x[0]) * (z[1] - z[0]) >= 20).map(({ top }) => top);
  for (const level of [...new Set(stages)].slice(0, 1)) {
    const best = spots.filter(({ y }) => Math.abs(y - level) < 0.01).sort((a, b) => worth(b) - worth(a))[0];
    if (best) people.push(best);
  }
  for (const spot of [...spots].sort((a, b) => worth(b) - worth(a))) {
    if (people.length === 3) break;
    if (people.every((other) => Math.hypot(other.x - spot.x, other.z - spot.z) >= Math.min(4, (G.max.z - G.min.z) / 4)) && !(spot.y > 0.3 && people.some(({ y }) => y === spot.y))) people.push(spot);
  }

  const cameras: SetPlaces['cameras'] = [];
  const seen = pieces.filter(({ isSeeThrough }) => !isSeeThrough);
  const [subject] = people;
  if (subject) {
    const tried: { x: number; y: number; z: number; pan: number; score: number }[] = [];
    for (const far of [2, 3, 4.5, 6, 8]) for (let turn = 0; turn < 16; turn++) {
      const angle = (turn / 16) * Math.PI * 2;
      const [x, z] = [subject.x + Math.sin(angle) * far, subject.z + Math.cos(angle) * far];
      if (x < G.min.x - 0.2 || x > G.max.x + 0.2 || z < G.min.z - 0.2 || z > G.max.z + 0.2) continue;
      const foot = floorAt(x, z);
      const eye = new THREE.Vector3(x, Math.max(foot, subject.y) + 1.5, z);
      if (inWay.some((box) => box.distanceToPoint(eye) < 0.35)) continue;
      const isHidden = [0.3, 0.9, 1.6].some((up) => {
        const way = new THREE.Vector3(subject.x, subject.y + up, subject.z).sub(eye);
        const met = metBy(seen, eye, way.clone().normalize());
        return met !== null && met.distance < way.length() - 0.3;
      });
      if (isHidden) continue;
      // How much of a 35 mm picture has something of the set in it, and nothing right before the lens.
      let score = 0;
      for (let across = -3; across <= 3; across++) for (let up = -1; up <= 2; up++) {
        const way = new THREE.Vector3(across * 0.17, up * 0.11, -1).normalize().applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
        const met = metBy(seen, eye, way);
        if (met) score += met.distance < 1.2 ? -2 : met.y > 0.05 ? 1 : 0.6;
      }
      tried.push({ x, y: eye.y, z, pan: angle, score: score / 28 + 0.12 * Math.min(1, far / 6) });
    }
    for (const camera of tried.sort((a, b) => b.score - a.score)) {
      if (cameras.length === 2) break;
      const panDeg = Math.round((((camera.pan * 180) / Math.PI + 180) % 360) - 180);
      if (cameras.every((other) => Math.abs(((panDeg - other.panDeg + 540) % 360) - 180) >= 60)) cameras.push({ x: r1(camera.x), y: r1(camera.y), z: r1(camera.z), panDeg: panDeg === -180 ? 180 : panDeg });
    }
  }
  const others = called.filter((one) => !named.has(one));
  return { floors, sides, blocks, ...(others.length > 0 ? { called: others } : {}), people: people.map(({ x, z, y }) => [r1(x), r1(z), r2(y)]), cameras };
}
