/**
 * Whether two things of a layout are in each other, by what is drawn of them: a built thing
 * (`build_object`) by its parts, so that a gate can be walked through, a stand-in that is mostly air
 * by its own (`layout-asset-solids.ts`), and any other by the box it is drawn in. People and animals
 * are bodies. What the shot report calls an overlap.
 *
 * What it may cost is counted, never timed (`LAYOUT_OVERLAP_TRIES`), so the same layout is judged the
 * same on a busy server. Two that have not moved against each other are looked at once in a shot,
 * however many moments it has. Things that keep moving through each other can still ask for more than
 * a report may take. Past the limit each two have a few tries of their own, so that one busy corner does
 * not hide who walks through a wall in another; then there is no answer, and whoever asks says so.
 */

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import type { Entity, V3 } from '@/vendor/blockout/engine/types';

import { LAYOUT_ASSET_SOLIDS, LAYOUT_ROUND_ASSETS } from './layout-asset-solids';
import { crowdOf, crowdPeople, FIGURE_M, isLayoutCrowd } from './layout-crowd';
import { isLayoutShape, isSizedThing, layoutEntityBox, layoutEntitySolids, partSolid, solidsBox, storedSize, turned, type LayoutSolid } from './layout-entity-size';
import { animalLength, hasLength, isAlive, roughHalves, solidTest, type AnimalLength, type StandingBox } from './layout-size-report';

/** The most tries of one report, a tenth of a second on the dev Mac. An arena of 24 rings with 37 people walking in it takes 430,000. */
export const LAYOUT_OVERLAP_TRIES = 1_500_000;
/** What two may still spend on each other past it. */
export const LAYOUT_OVERLAP_OWN_TRIES = 2_000;
/** What a comparison of two boxes or two solids costs, in tries: a try is about the cheapest look there is. */
const BOXES_TRIES = 25;
/** What it costs to have the scene as it stands at one more moment. */
const MOMENT_TRIES = 1_000;
/** How many times the time between two looks is halved, to see whether one went through the other in it. */
const HALVED = 6;

/** How much of a body's box counts as the body. */
const BODY = 0.85;
/** A thing is as large as it was built or is drawn, but for this much a side: what touches it or leans on it is not in it. */
const TOUCH_M = 0.05;
/** How much of half a box counts, across it or along its length. */
type Counts = (half: number, isLength?: boolean) => number;
const ofBody: Counts = (half) => half * BODY;
const ofThing: Counts = (half) => half - Math.min(TOUCH_M, half * (1 - BODY));
const allOf: Counts = (half) => half;
/** An animal is as long as it is drawn, and how wide it is is only roughly known. */
const ofAnimal: Counts = (half, isLength) => (isLength ? ofThing(half) : ofBody(half));
/** How wide and deep each of a crowd is, as half of it, metres at its scale 1; and how high the seat is of one who sits. */
const [PERSON_M, SEAT_M] = [0.2, 0.5];
/** The heights of a body that are looked at, as shares of it: not the soles, which are on what it stands on, nor the crown. */
const [FROM, TO] = [1 / 10.5, 10 / 10.5];
/** Up to this thick a post is judged by its box, whose corners are nothing beside a body. */
const POST_M = 0.6;
/** How far, of its band, the pieces a ring is held by may leave its round. */
const OFF_THE_ROUND = 1 / 8;
/** Two that have moved no more than this against each other, metres and radians, stand as they did. */
const STILL = 1e-3;
/** Two share at least this much height, metres, or the one stands on the other. */
const SHARED_M = 0.1;
/** How deep a tree may stand in what was built for it to be planted in, metres. */
const ROOTED_M = 0.5;
/** How high somebody steps, metres for a grown person: a stair, a kerb, the edge of a stage. */
const STEP_M = 0.32;
/** How high wheels go over what is in their way, metres. */
const KERB_M = 0.25;
/** The steepest a car is driven up, as its rise over its run. */
const DRIVEN_UP = 0.6;
/** How far ahead of whoever walks the next steps may already be higher, metres. */
const AHEAD_M = 0.5;

/**
 * How deep what counts of two boxes is in each other: the share of the smaller one that is in the
 * other, along the way that parts them soonest. Null where they are apart (separating axes).
 */
function boxesDeep(a: StandingBox, b: StandingBox, ofA: Counts = ofBody, ofB: Counts = ofBody, shared = SHARED_M): number | null {
  if (Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) < shared) return null;
  // Most are nowhere near each other, which is cheaper seen first.
  const [dx, dz, near] = [a.cx - b.cx, a.cz - b.cz, a.halfLength + a.halfWidth + b.halfLength + b.halfWidth];
  if (dx * dx + dz * dz > near * near) return null;
  const share = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1 - b0, b1 - a0) / Math.min(a1 - a0, b1 - b0);
  let deep = Math.min(1, share(a.y0, a.y1, b.y0, b.y1));
  const axes = (box: StandingBox) => {
    const f = { x: -Math.sin(box.heading), z: -Math.cos(box.heading) };
    return [f, { x: -f.z, z: f.x }];
  };
  const corners = (box: StandingBox, counts: Counts) => {
    const [f, r] = axes(box) as [{ x: number; z: number }, { x: number; z: number }];
    const l = counts(box.halfLength, true);
    const w = counts(box.halfWidth);
    return [
      { x: box.cx + f.x * l + r.x * w, z: box.cz + f.z * l + r.z * w },
      { x: box.cx + f.x * l - r.x * w, z: box.cz + f.z * l - r.z * w },
      { x: box.cx - f.x * l + r.x * w, z: box.cz - f.z * l + r.z * w },
      { x: box.cx - f.x * l - r.x * w, z: box.cz - f.z * l - r.z * w },
    ];
  };
  const ca = corners(a, ofA);
  const cb = corners(b, ofB);
  for (const axis of [...axes(a), ...axes(b)]) {
    const pa = ca.map((c) => c.x * axis.x + c.z * axis.z);
    const pb = cb.map((c) => c.x * axis.x + c.z * axis.z);
    const [a0, a1, b0, b1] = [Math.min(...pa), Math.max(...pa), Math.min(...pb), Math.max(...pb)];
    if (a1 < b0 || b1 < a0) return null;
    deep = Math.min(deep, share(a0, a1, b0, b1));
  }
  return deep;
}

type Axes = readonly [V3, V3, V3];
const along = (from: V3, [a, b, c]: Axes, { x, y, z }: V3): V3 => ({ x: from.x + a.x * x + b.x * y + c.x * z, y: from.y + a.y * x + b.y * y + c.y * z, z: from.z + a.z * x + b.z * y + c.z * z });
const dot = (a: V3, b: V3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const minus = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const ORIGIN: V3 = { x: 0, y: 0, z: 0 };

/** A solid with no hollow in it, by its middle, its own axes and half its size along each. */
interface Convex {
  kind: 'box' | 'round' | 'ball' | 'cone' | 'wedge';
  centre: V3;
  axes: Axes;
  half: V3;
  /** Nothing of it is farther than this from its middle. */
  reach: number;
}
const KINDS: Readonly<Record<Exclude<LayoutSolid['shape'], 'ring'>, Convex['kind']>> = { box: 'box', cylinder: 'round', capsule: 'round', sphere: 'ball', cone: 'cone', wedge: 'wedge' };

/** The place of a solid that is farthest along a direction. */
function farthest({ kind, centre, axes, half }: Convex, direction: V3): V3 {
  const [x, y, z] = [dot(direction, axes[0]), dot(direction, axes[1]), dot(direction, axes[2])];
  const [sx, sy, sz] = [x < 0 ? -half.x : half.x, y < 0 ? -half.y : half.y, z < 0 ? -half.z : half.z];
  if (kind === 'box') return along(centre, axes, { x: sx, y: sy, z: sz });
  if (kind === 'wedge') {
    // Its slope comes down from the top at the back to the foot at the front.
    const [foot, top] = [sz * z - half.y * y, half.y * y - half.z * z];
    return along(centre, axes, top > foot ? { x: sx, y: half.y, z: -half.z } : { x: sx, y: -half.y, z: sz });
  }
  if (kind === 'ball') {
    const long = Math.hypot(half.x * x, half.y * y, half.z * z) || 1;
    return along(centre, axes, { x: (half.x * half.x * x) / long, y: (half.y * half.y * y) / long, z: (half.z * half.z * z) / long });
  }
  const long = Math.hypot(half.x * x, half.z * z);
  const rim = long === 0 ? { x: 0, z: 0 } : { x: (half.x * half.x * x) / long, z: (half.z * half.z * z) / long };
  if (kind === 'cone') return along(centre, axes, half.y * y > long - half.y * y ? { x: 0, y: half.y, z: 0 } : { x: rim.x, y: -half.y, z: rim.z });
  return along(centre, axes, { x: rim.x, y: sy, z: rim.z });
}

/**
 * Whether two solids are in each other (Gilbert, Johnson and Keerthi): whether the origin is in what
 * is left when every place of the one is taken from every place of the other. `simplex` closes in on it,
 * the newest corner last. With `later`, whether the first meets any place between the second and it.
 */
function convexMeet(a: Convex, b: Convex, later?: Convex): boolean {
  const ofB = (way: V3): V3 => {
    const one = farthest(b, way);
    const other = later && farthest(later, way);
    return other && dot(other, way) > dot(one, way) ? other : one;
  };
  let direction = minus(b.centre, a.centre);
  if (dot(direction, direction) < 1e-12) return true;
  let simplex: V3[] = [];
  for (let round = 0; round < 40; round++) {
    const corner = minus(farthest(a, direction), ofB(minus(ORIGIN, direction)));
    if (dot(corner, direction) < 0) return false;
    simplex.push(corner);
    const next = towardsOrigin(simplex);
    if (!next || dot(next.direction, next.direction) < 1e-18) return true;
    ({ simplex, direction } = next);
  }
  // Two that only graze each other may not settle.
  return false;
}

/** The part of a simplex that is nearest the origin, and the way from it to there; null where the origin is in it. */
function towardsOrigin(simplex: readonly V3[]): { simplex: V3[]; direction: V3 } | null {
  const [a, b, c, d] = [...simplex].reverse() as [V3, V3?, V3?, V3?];
  const home = minus(ORIGIN, a);
  if (!b) return { simplex: [a], direction: home };
  const ab = minus(b, a);
  const onEdge = (to: V3, edge: V3) => (dot(edge, home) > 0 ? { simplex: [to, a], direction: cross(cross(edge, home), edge) } : { simplex: [a], direction: home });
  if (!c) return onEdge(b, ab);
  const ac = minus(c, a);
  const onFace = (one: V3, other: V3, first: V3, second: V3) => {
    const up = cross(first, second);
    if (dot(cross(up, second), home) > 0) return dot(second, home) > 0 ? onEdge(other, second) : onEdge(one, first);
    if (dot(cross(first, up), home) > 0) return onEdge(one, first);
    return dot(up, home) > 0 ? { simplex: [other, one, a], direction: up } : { simplex: [one, other, a], direction: minus(ORIGIN, up) };
  };
  if (!d) return onFace(b, c, ab, ac);
  const ad = minus(d, a);
  if (dot(cross(ab, ac), home) > 0) return onFace(b, c, ab, ac);
  if (dot(cross(ac, ad), home) > 0) return onFace(c, d, ac, ad);
  if (dot(cross(ad, ab), home) > 0) return onFace(d, b, ad, ab);
  return null;
}

/** A solid of a thing on the thing's own axes. */
interface StandingPart {
  box: StandingBox;
  /** The same as wide and as long as counts, for an upright box. */
  counted: StandingBox;
  /** Half its size along its own axes, all of it. */
  full: V3;
  /** One of several: it counts however thin it is, and is stepped on where it is low. */
  fine: boolean;
  /** How high a step of it is, of the Library's stairs: whoever climbs them steps that high. */
  rise: number;
  /** Its own axes, and half of what counts of it along each. */
  axes: Axes;
  half: V3;
  /** What counts of it, without a hollow: itself, or the pieces a ring is held by. */
  whole: Convex;
  pieces: () => readonly Convex[];
  /** Not there for an upright box, which `box` says all of, by its heights as they are. */
  solid?: {
    /** Whether a place is in all of it, for a camera. */
    holds: (place: V3) => boolean;
    /** Half of the hole of a ring. */
    hole?: { x: number; y: number };
  };
}

/** A ring as short straight pieces of its band, as many as its round asks for. */
function ringPieces({ centre, axes, half }: Convex, band: number): Convex[] {
  const [rx, ry] = [half.x - band / 2, half.y - band / 2];
  const count = Math.min(96, Math.max(12, Math.ceil(Math.PI / Math.acos(1 - (band * OFF_THE_ROUND) / Math.max(half.x, half.y)))));
  const place = (step: number): V3 => ({ x: rx * Math.cos((step / count) * 2 * Math.PI), y: ry * Math.sin((step / count) * 2 * Math.PI), z: 0 });
  return Array.from({ length: count }, (_, step) => {
    const [from, to] = [place(step), place(step + 1)];
    const long = Math.hypot(to.x - from.x, to.y - from.y);
    const [x, y] = [(to.x - from.x) / long, (to.y - from.y) / long];
    const size = { x: long / 2, y: band / 2, z: half.z };
    return { kind: 'box', centre: along(centre, axes, { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2, z: 0 }), axes: [along(ORIGIN, axes, { x, y, z: 0 }), along(ORIGIN, axes, { x: -y, y: x, z: 0 }), axes[2]], half: size, reach: Math.hypot(size.x, size.y, size.z) };
  });
}

/** One solid as it is looked at. */
function standingPart(solid: LayoutSolid, fine: boolean, rise: number): StandingPart {
  const { shape, centre, size, turn } = solid;
  const upright = turn.x === 0 && turn.z === 0;
  const { min, max } = upright ? { min: { x: centre.x - size.x / 2, y: centre.y - size.y / 2, z: centre.z - size.z / 2 }, max: { x: centre.x + size.x / 2, y: centre.y + size.y / 2, z: centre.z + size.z / 2 } } : solidsBox([solid]);
  const box = { cx: centre.x, cz: centre.z, heading: upright ? turn.y : 0, halfLength: (max.z - min.z) / 2, halfWidth: (max.x - min.x) / 2, y0: min.y, y1: max.y };
  const rows = turned(turn);
  const axes = (['x', 'y', 'z'] as const).map((axis): V3 => ({ x: rows[0][axis], y: rows[1][axis], z: rows[2][axis] })) as [V3, V3, V3];
  const full = { x: size.x / 2, y: size.y / 2, z: size.z / 2 };
  const half = { x: ofThing(full.x), y: ofThing(full.y), z: ofThing(full.z) };
  const whole: Convex = { kind: shape === 'ring' ? 'box' : KINDS[shape], centre, axes, half, reach: shape === 'sphere' ? Math.max(half.x, half.y, half.z) : Math.hypot(half.x, half.y, half.z) };
  const band = Math.min(half.z * 2, (half.x * 2) / 3, (half.y * 2) / 3);
  let pieces: readonly Convex[] | undefined;
  const part = { box, counted: box, full, fine, rise, axes, half, whole, pieces: () => (pieces ??= shape === 'ring' ? ringPieces(whole, band) : [whole]) };
  const isPole = (shape === 'cylinder' || shape === 'capsule') && Math.max(size.x, size.z) <= POST_M;
  if (upright && (shape === 'box' || isPole)) return { ...part, counted: { ...box, halfWidth: half.x, halfLength: half.z }, half: { ...half, y: Infinity } };
  return { ...part, solid: { holds: solidTest(solid), ...(shape === 'ring' ? { hole: { x: half.x - band, y: half.y - band } } : {}) } };
}

/** What a thing is made of: a gate is two posts and what is over them, and a way through. */
interface Made {
  parts: readonly StandingPart[];
  /** More than one solid, each looked at for itself. */
  several: boolean;
  /** Its thinnest solid, metres: nothing goes through it between two looks without going farther than that. */
  thin: number;
}

function madeOf(entity: Entity): Made {
  const { assetId, transform, params } = entity;
  const airy = entity.parts || storedSize(params) ? undefined : LAYOUT_ASSET_SOLIDS[assetId];
  const solids = airy ? airy.map((part) => partSolid(part, transform.scale)) : layoutEntitySolids(entity);
  const several = entity.parts !== undefined || airy !== undefined;
  if (!several && !isLayoutShape(assetId)) {
    // What stands on it was put at the height the catalogue has for it, which may be under what is drawn.
    const [{ centre, size }] = solids as [LayoutSolid];
    const [foot, top] = [centre.y - size.y / 2, Math.min(centre.y + size.y / 2, entityHeight(assetId, transform.scale, params))];
    if (top > foot) solids[0] = { ...solids[0]!, shape: LAYOUT_ROUND_ASSETS.has(assetId) ? 'cylinder' : 'box', centre: { ...centre, y: (foot + top) / 2 }, size: { ...size, y: top - foot } };
  }
  const rise = airy && assetId === 'prim.stairs' ? solids[0]!.size.y : 0;
  const parts = solids.map((solid) => standingPart(solid, several, rise));
  return { parts, several, thin: Math.min(...parts.map(({ whole: { half } }) => 2 * Math.min(half.x, half.y, half.z))) };
}

/** How steep a part is that can be driven up, as its rise over its run; 0 for a level one, and for one that cannot. */
function rampOf({ whole: { kind }, axes, full }: StandingPart): number {
  const level = axes[1].y;
  const steep = kind === 'wedge' && level > 0.999 ? full.y / full.z : kind === 'box' && level > 0.8 ? Math.sqrt(Math.max(0, 1 - level * level)) / level : 0;
  return steep <= DRIVEN_UP ? steep : 0;
}

/** Whether a wedge rises more than it runs, which nobody walks up. */
const isSteep = ({ whole: { kind }, axes, full }: StandingPart): boolean => kind === 'wedge' && axes[1].y > 0.999 && full.y > full.z;

/** The top of a part where it is nearest to a place: how high that is, and how far off along the ground. */
function nearestTop({ box, whole: { kind, centre }, axes, full }: StandingPart, { x, z }: V3): { y: number; far: number } {
  if ((kind === 'box' || kind === 'wedge') && axes[1].y > 0.8) {
    const lift = kind === 'box' ? full.y : 0;
    const [dx, dz] = [x - centre.x - axes[1].x * lift, z - centre.z - axes[1].z * lift];
    const off = (axis: V3, most: number) => Math.max(-most, Math.min(most, (dx * axis.x + dz * axis.z) / (axis.x * axis.x + axis.z * axis.z)));
    const [across, length] = [off(axes[0], full.x), off(axes[2], full.z)];
    const top = along(centre, axes, { x: across, y: kind === 'box' ? full.y : (-full.y * length) / full.z, z: length });
    return { y: top.y, far: Math.hypot(top.x - x, top.z - z) };
  }
  const [sin, cos, dx, dz] = [Math.sin(box.heading), Math.cos(box.heading), x - box.cx, z - box.cz];
  return { y: box.y1, far: Math.hypot(Math.max(0, Math.abs(dx * cos - dz * sin) - box.halfWidth), Math.max(0, Math.abs(dx * sin + dz * cos) - box.halfLength)) };
}

interface Place {
  position: V3;
  heading: number;
}

/** How one stands against another, on the other's axes. */
interface Against {
  x: number;
  y: number;
  z: number;
  turn: number;
}

function against({ position, heading }: Place, to: Place): Against {
  const [sin, cos, dx, dz] = [Math.sin(to.heading), Math.cos(to.heading), position.x - to.position.x, position.z - to.position.z];
  return { x: dx * cos - dz * sin, y: position.y - to.position.y, z: dx * sin + dz * cos, turn: heading - to.heading };
}

const isStill = (a: Against, b: Against): boolean => Math.abs(a.x - b.x) < STILL && Math.abs(a.y - b.y) < STILL && Math.abs(a.z - b.z) < STILL && Math.abs(a.turn - b.turn) < STILL;

/** Whether two boxes turned any way are apart: the sides of each, and what crosses a side of both. */
function boxesApart(a: Convex, b: Convex): boolean {
  const from = minus(b.centre, a.centre);
  const d = { x: dot(from, a.axes[0]), y: dot(from, a.axes[1]), z: dot(from, a.axes[2]) };
  const r = a.axes.map((one) => b.axes.map((other) => dot(one, other))) as number[][];
  const size = r.map((row) => row.map((value) => Math.abs(value) + 1e-9));
  const [at, ha, hb] = [[d.x, d.y, d.z], [a.half.x, a.half.y, a.half.z], [b.half.x, b.half.y, b.half.z]] as [number[], number[], number[]];
  for (let i = 0; i < 3; i++) {
    if (Math.abs(at[i]!) > ha[i]! + hb[0]! * size[i]![0]! + hb[1]! * size[i]![1]! + hb[2]! * size[i]![2]!) return true;
    if (Math.abs(at[0]! * r[0]![i]! + at[1]! * r[1]![i]! + at[2]! * r[2]![i]!) > hb[i]! + ha[0]! * size[0]![i]! + ha[1]! * size[1]![i]! + ha[2]! * size[2]![i]!) return true;
  }
  for (let i = 0; i < 3; i++) {
    const [i1, i2] = [(i + 1) % 3, (i + 2) % 3];
    for (let j = 0; j < 3; j++) {
      const [j1, j2] = [(j + 1) % 3, (j + 2) % 3];
      if (Math.abs(at[i2]! * r[i1]![j]! - at[i1]! * r[i2]![j]!) > ha[i1]! * size[i2]![j]! + ha[i2]! * size[i1]![j]! + hb[j1]! * size[i]![j2]! + hb[j2]! * size[i]![j1]!) return true;
    }
  }
  return false;
}

/** What a body gets over: how high, and how much more of what is a little ahead of it. */
interface Steps {
  up: number;
  /** How much higher for each metre ahead, and for how many of them. How steep wheels go is the ramp's to say. */
  slope: number;
  ahead: number;
  wheels?: true;
  /** Long enough to have its nose over the next steps but one of a stair. */
  long?: true;
}
interface Climb extends Pick<Steps, 'slope' | 'ahead'> {
  /** How high over its feet something long gets step by step, and how far ahead its nose is. */
  stairs?: { high: number; nose: number };
}

/** What a person or an animal steps on, and wheels go over. */
function stepsOf(entity: Entity): Steps | undefined {
  const { assetId, transform: { scale }, params } = entity;
  const { category, motion } = assetSpec(assetId);
  if (isLayoutCrowd(entity) || category === 'people') return { up: STEP_M * scale, slope: 1, ahead: AHEAD_M * scale };
  if (category === 'animals') {
    // As high as its own legs allow, which are about half of one on four of them.
    const up = Math.max(0.2 * scale, entityHeight(assetId, scale, params) * (motion === 'biped' ? STEP_M / FIGURE_M : 0.3));
    return { up, slope: 1, ahead: Math.min(AHEAD_M, up), ...(hasLength(assetId) ? { long: true } : {}) };
  }
  return motion === 'wheeled' || motion === 'rail' ? { up: KERB_M * scale, slope: 0, ahead: Infinity, wheels: true } : undefined;
}

/** What is held against the parts of a thing, on the thing's own axes: a box, or round and upright. */
interface Body {
  box: StandingBox;
  counts: Counts;
  sin: number;
  cos: number;
  /** The middle of what of it is looked at, and half of that each way. */
  middle: V3;
  half: V3;
  /** Where its feet are, from which it steps: an animal has its middle a little before or behind them. */
  feet: V3;
  /** Somebody is round: beside a wall and turned to it by half a quarter they do not have a corner in it. So is a ball or a barrel. */
  round: boolean;
  whole: Convex;
  steps?: Steps;
}

const ROUND: ReadonlySet<string> = new Set(['prim.sphere', 'prim.cylinder', 'prim.cone', 'prim.capsule']);
const isRound = ({ assetId }: Entity): boolean => assetId.startsWith('person.') || ROUND.has(assetId) || LAYOUT_ROUND_ASSETS.has(assetId);

function bodyOf(box: StandingBox, counts: Counts, round: boolean, steps?: Steps, ahead = 0): Body {
  const tall = box.y1 - box.y0;
  const [sin, cos] = [Math.sin(box.heading), Math.cos(box.heading)];
  const middle = { x: box.cx, y: box.y0 + (tall * (FROM + TO)) / 2, z: box.cz };
  const half = { x: counts(box.halfWidth), y: (tall * (TO - FROM)) / 2, z: counts(box.halfLength, true) };
  const axes: Axes = [{ x: cos, y: 0, z: -sin }, { x: 0, y: 1, z: 0 }, { x: sin, y: 0, z: cos }];
  const feet = { x: middle.x - ahead * sin, y: box.y0, z: middle.z - ahead * cos };
  return { box, counts, sin, cos, middle, half, feet, round, ...(steps ? { steps } : {}), whole: { kind: round ? 'round' : 'box', centre: middle, axes, half, reach: Math.hypot(half.x, half.y, half.z) } };
}

/** On the body's own axes, from its middle. */
function inBody({ middle, sin, cos }: Body, p: V3): V3 {
  const [dx, dz] = [p.x - middle.x, p.z - middle.z];
  return { x: dx * cos - dz * sin, y: p.y - middle.y, z: dx * sin + dz * cos };
}

/**
 * Whether all of a body is past one side of a part, or in the hole of a ring: whoever stands in an
 * arena is within reach of every ring of it.
 */
function isClear({ box, axes, half: size, whole, solid }: StandingPart, { middle, half, sin, cos, round }: Body): boolean {
  const [dx, dy, dz] = [middle.x - box.cx, solid ? middle.y - whole.centre.y : 0, middle.z - box.cz];
  const away = (axis: V3): number => Math.abs(dx * axis.x + dy * axis.y + dz * axis.z);
  const spans = (axis: V3): number => {
    const [across, along] = [half.x * Math.abs(cos * axis.x - sin * axis.z), half.z * Math.abs(sin * axis.x + cos * axis.z)];
    return half.y * Math.abs(axis.y) + (round ? Math.hypot(across, along) : across + along);
  };
  const [x, y, z] = axes;
  if (away(x) - spans(x) > size.x || away(z) - spans(z) > size.z || away(y) - spans(y) > size.y) return true;
  return solid?.hole !== undefined && Math.hypot((away(x) + spans(x)) / solid.hole.x, (away(y) + spans(y)) / solid.hole.y) < 1;
}

/** The scene at one moment, as a report has it: the box and the place of everything that is there. */
export interface OverlapLook {
  t: number;
  boxes: ReadonlyMap<string, StandingBox>;
  states: ReadonlyMap<string, Place>;
}

/** A standing box on the axes of what stands at a place. */
function onAxesOf(box: StandingBox, { position, heading }: Place): StandingBox {
  const { x, z, turn } = against({ position: { x: box.cx, y: 0, z: box.cz }, heading: box.heading }, { position: { ...position, y: 0 }, heading });
  return { ...box, cx: x, cz: z, heading: turn, y0: box.y0 - position.y, y1: box.y1 - position.y };
}

/** How near a solid's middle comes to a place on its way from one place to the next. */
function nearestOnWay(from: V3, to: V3, place: V3): number {
  const [way, off] = [minus(to, from), minus(place, from)];
  const share = Math.max(0, Math.min(1, dot(off, way) / (dot(way, way) || 1)));
  return Math.hypot(off.x - way.x * share, off.y - way.y * share, off.z - way.z * share);
}

const middleOf = ({ nose, tail }: AnimalLength): number => (nose + tail) / 2;
/** A person or an animal; the crowd is asked for by its people. */
const isBodied = (entity: Entity): boolean => isAlive(entity) || isLayoutCrowd(entity);

export class BuiltOverlaps {
  /** What everything is made of but people, animals and crowds. */
  private readonly made: ReadonlyMap<string, Made>;
  private readonly built: ReadonlySet<string>;
  /** How tall each animal is drawn, metres, and from where to where; and whether its box is the one it is drawn in already. */
  private readonly animals: ReadonlyMap<string, { tall: number; length: AnimalLength | null; isDrawn: boolean }>;
  /** Of two whose boxes meet and whose parts do not: how they stood when that was found. */
  private readonly apart = new Map<string, Against>();
  /** What two have spent of the tries of their own. */
  private readonly own = new Map<string, number>();
  /** Where the look that is being taken ends, in the report's tries. */
  private until = Infinity;

  /** `spent` is the report's own count of its tries. */
  constructor(entities: readonly Entity[], private readonly spent: { tries: number } = { tries: 0 }) {
    this.made = new Map(entities.filter((entity) => !isBodied(entity)).map((entity) => [entity.id, madeOf(entity)]));
    this.animals = new Map(entities.filter(({ assetId }) => assetSpec(assetId).category === 'animals').map((entity) => [entity.id, { tall: layoutEntityBox(entity).max.y, length: animalLength(entity), isDrawn: isSizedThing(entity) }]));
    this.built = new Set(entities.filter((entity) => entity.parts !== undefined).map(({ id }) => id));
  }

  /** Whether it is a built thing. */
  has(id: string): boolean {
    return this.built.has(id);
  }

  /** Whether either of two is looked at by what it is made of; two bodies are not. */
  knows(a: string, b: string): boolean {
    return this.made.has(a) || this.made.has(b);
  }

  /** Whether a place, on a thing's own axes, is inside one of its parts. */
  holds(id: string, place: V3): boolean {
    return this.made.get(id)!.parts.some(({ box, solid }) => place.y >= box.y0 && place.y <= box.y1 && (solid ? solid.holds(place) : inBox(place, box)));
  }

  /** How deep two are in each other by their boxes, null where these are apart. A crowd is all there beside a thing, where each of it is looked at. */
  deep(a: Entity, b: Entity, boxA: StandingBox, boxB: StandingBox): number | null {
    if (!this.knows(a.id, b.id)) return boxesDeep(boxA, boxB);
    const least = (entity: Entity, box: StandingBox): number => (this.made.get(entity.id)?.several ? leastShared(box) : SHARED_M);
    return boxesDeep(this.asDrawn(a, boxA), this.asDrawn(b, boxB), this.counts(a), this.counts(b), Math.min(least(a, boxA), least(b, boxB)));
  }

  /**
   * The rough box of an animal beside a thing, as tall and as long as it is drawn: the catalogue has a
   * horse as high as its back, and a third as long as it is from its nose to its tail. Beside people
   * and other animals it stays rough: whoever leads a horse stands at its head.
   */
  private asDrawn({ id }: Entity, box: StandingBox): StandingBox {
    const animal = this.animals.get(id);
    if (!animal) return box;
    const { tall, length, isDrawn } = animal;
    const y1 = Math.max(box.y1, box.y0 + tall);
    if (!length || isDrawn) return { ...box, y1 };
    const off = middleOf(length);
    return { ...box, y1, cx: box.cx + off * Math.sin(box.heading), cz: box.cz + off * Math.cos(box.heading), halfLength: (length.tail - length.nose) / 2 };
  }

  private counts(entity: Entity): Counts {
    return this.made.has(entity.id) ? ofThing : isLayoutCrowd(entity) ? allOf : this.animals.get(entity.id)?.length ? ofAnimal : ofBody;
  }

  /** Whether something is held against the other's parts in one piece: a body, and an ordinary thing beside a built one. */
  private isWhole({ id }: Entity, other: Entity): boolean {
    const made = this.made.get(id);
    return !made || (!made.several && this.built.has(other.id));
  }

  private partsOf({ id }: Entity): readonly StandingPart[] {
    return this.made.get(id)!.parts;
  }

  /** The parts of both, the second standing so high over the first; but for the built floor a stand-in stands on, and the soil of a tree. */
  private bothParts(a: Entity, b: Entity, y: number): [readonly StandingPart[], readonly StandingPart[]] {
    const [ours, theirs] = [this.partsOf(a), this.partsOf(b)];
    if (this.built.has(a.id) === this.built.has(b.id)) return [ours, theirs];
    const { assetId, transform } = this.built.has(a.id) ? b : a;
    const foot = assetId === 'prop.tree' ? ROOTED_M * transform.scale : SHARED_M;
    return this.built.has(a.id) ? [ours.filter(({ box }) => box.y1 - y > foot), theirs] : [ours, theirs.filter(({ box }) => box.y1 + y > foot)];
  }

  private bodyOn(entity: Entity, box: StandingBox, place: Place): Body {
    const length = this.animals.get(entity.id)?.length;
    return bodyOf(onAxesOf(this.asDrawn(entity, box), place), this.counts(entity), isRound(entity), stepsOf(entity), length ? middleOf(length) : 0);
  }

  /**
   * Of two whose boxes meet, whether they are in each other: in what a thing is made of, where it
   * stands. Null where the report has spent its tries, and only their boxes are known to meet.
   */
  meet(pair: string, a: Entity, b: Entity, boxes: readonly [StandingBox, StandingBox], places: readonly [Place, Place]): boolean | null {
    if (!this.knows(a.id, b.id)) return true;
    const now = against(places[1], places[0]);
    const before = this.apart.get(pair);
    if (before && isStill(before, now)) return false;
    const from = Math.max(this.spent.tries, LAYOUT_OVERLAP_TRIES);
    const own = this.own.get(pair) ?? 0;
    this.until = from + LAYOUT_OVERLAP_OWN_TRIES - own;
    const meet = this.isWhole(b, a) ? this.meets(this.partsOf(a), b, boxes[1], places) : this.isWhole(a, b) ? this.meets(this.partsOf(b), a, boxes[0], [places[1], places[0]]) : this.partsMeet(...this.bothParts(a, b, now.y), now);
    if (this.spent.tries > from) this.own.set(pair, own + this.spent.tries - from);
    if (meet === false) this.apart.set(pair, now);
    return meet;
  }

  /** How far one of two goes against the other, metres, before it could have gone through it unseen. */
  thin(a: Entity, b: Entity): number {
    const of = (entity: Entity): number => {
      const { x, z } = roughHalves(entity);
      return this.made.get(entity.id)?.thin ?? 2 * ofBody(isLayoutCrowd(entity) ? PERSON_M * entity.transform.scale : Math.min(x, z));
    };
    return of(a) + of(b);
  }

  /**
   * When one of two went through the other between two looks that found them apart, and whether that
   * is known or the tries ended before it was; null where neither did. `at` is the scene at a moment
   * between them: the time is halved until neither could have. It is asked of the way they go, and
   * not of how they turn, which whoever goes back the way they came does in no time at all.
   */
  passed(pair: string, a: Entity, b: Entity, from: OverlapLook, to: OverlapLook, at: (t: number) => OverlapLook, left = HALVED): { t: number; known: boolean } | null {
    const [start, end] = [standingAt(from, a, b), standingAt(to, a, b)];
    if (!start || !end) return null;
    const [was, is] = [start, end].map(({ places: [one, other] }) => minus(other.position, one.position)) as [V3, V3];
    if (Math.hypot(is.x - was.x, is.y - was.y, is.z - was.z) <= this.thin(a, b)) return null;
    this.spent.tries += 2;
    const drawn = ({ boxes: [one, other] }: Standing): [StandingBox, StandingBox] => [this.asDrawn(a, one), this.asDrawn(b, other)];
    const middles = [...drawn(start), ...drawn(end)].map(({ cx, cz, y0, y1 }): V3 => ({ x: cx, y: (y0 + y1) / 2, z: cz })) as [V3, V3, V3, V3];
    const reach = drawn(end).reduce((sum, { halfWidth, halfLength, y0, y1 }) => sum + Math.hypot(halfWidth, halfLength, (y1 - y0) / 2), 0);
    if (nearestOnWay(minus(middles[1], middles[0]), minus(middles[3], middles[2]), ORIGIN) > reach) return null;
    if (this.spent.tries >= LAYOUT_OVERLAP_TRIES) return { t: to.t, known: false };
    // Turned as they were at the one look, and as they are at the other.
    const turns = start.places.every(({ heading }, index) => Math.abs(heading - end.places[index]!.heading) < STILL) ? [end] : [start, end];
    if (!turns.some((turn) => this.mayPass(a, b, slid(turn, start), slid(turn, end)))) return null;
    if (left === 0) return { t: to.t, known: true };
    this.spent.tries += MOMENT_TRIES;
    const middle = at((from.t + to.t) / 2);
    const then = standingAt(middle, a, b);
    if (then && this.deep(a, b, ...then.boxes) !== null) {
      const meet = this.meet(pair, a, b, then.boxes, then.places);
      if (meet !== false) return { t: middle.t, known: meet === true };
    }
    return this.passed(pair, a, b, from, middle, at, left - 1) ?? this.passed(pair, a, b, middle, to, at, left - 1);
  }

  /** Whether what counts of the one meets anything on the straight way of the other from where it was to where it is. */
  private mayPass(a: Entity, b: Entity, start: Standing, end: Standing): boolean {
    const swept = (part: StandingPart, was: Convex, is: Convex): boolean => {
      this.spent.tries++;
      if (nearestOnWay(was.centre, is.centre, part.whole.centre) > part.whole.reach + was.reach) return false;
      this.spent.tries += 2 * BOXES_TRIES;
      if (!convexMeet(part.whole, was, is)) return false;
      if (part.pieces().length === 1) return true;
      this.spent.tries += BOXES_TRIES * part.pieces().length;
      return part.pieces().some((piece) => convexMeet(piece, was, is));
    };
    if (!this.isWhole(b, a)) {
      if (this.isWhole(a, b)) return this.mayPass(b, a, turnedAbout(start), turnedAbout(end));
      const [was, is] = [start, end].map(({ places }) => against(places[1], places[0])) as [Against, Against];
      const [ours, theirs] = this.bothParts(a, b, is.y);
      return theirs.some(({ whole }) => ours.some((part) => swept(part, moved(whole, was), moved(whole, is))));
    }
    const parts = this.partsOf(a);
    const bodies = [start, end].map(({ boxes, places }) => (isLayoutCrowd(b) ? peopleOf(b, against(places[1], places[0])) : [this.bodyOn(b, boxes[1], places[0])])) as [Body[], Body[]];
    this.spent.tries += bodies[0].length;
    const climbs = bodies.map(([body]) => this.climbs(parts, body!));
    return parts.some((part) => bodies[0].some((was, index) => {
      const is = bodies[1][index]!;
      return isLevelWith(part, was, climbs[0]!) && isLevelWith(part, is, climbs[1]!) && swept(part, was.whole, is.whole);
    }));
  }

  /**
   * How much higher for each metre ahead a part may be that a body still gets over: for wheels, as
   * steep as the ramp they are on. An animal has its nose over the third step before its feet are on
   * the first, and gets as high as one step leads to the next.
   */
  private climbs(parts: readonly StandingPart[], body: Body): Climb {
    const { steps, middle, half, feet, box } = body;
    if (!steps) return { slope: 0, ahead: 0 };
    if (!steps.wheels && !steps.long) return steps;
    this.spent.tries += parts.length;
    if (steps.long) {
      const nose = half.z + Math.hypot(middle.x - feet.x, middle.z - feet.z);
      const tops = parts.map((part) => ({ ...nearestTop(part, feet), up: Math.max(steps.up, part.rise) })).filter(({ far }) => far <= nose).sort((a, b) => a.far - b.far || a.y - b.y);
      const high = tops.reduce((level, { y, up }) => (y - box.y0 <= level + up + 1e-6 ? Math.max(level, y - box.y0) : level), 0);
      return { ...steps, stairs: { high, nose } };
    }
    const slope = Math.max(0, ...parts.map((part) => {
      const steep = rampOf(part);
      if (steep === 0) return 0;
      const top = nearestTop(part, middle);
      return top.y - box.y0 <= steps.up && top.far <= half.z ? steep : 0;
    }));
    return { slope, ahead: steps.ahead };
  }

  /** Whether any part of one thing is in a part of another. Null where the tries end before. */
  private partsMeet(parts: readonly StandingPart[], others: readonly StandingPart[], theirs: Against): boolean | null {
    this.spent.tries += others.length;
    const placed = others.map(({ whole }) => moved(whole, theirs));
    for (const part of parts) {
      for (const [index, other] of placed.entries()) {
        if (this.spent.tries >= this.until) return null;
        if (!this.solidsMeet(part.whole, other, false)) continue;
        // The box of a ring is met by whoever is in its hole; its pieces are not.
        const [ours, its] = [part.pieces(), others[index]!.pieces()];
        const theirPieces = its.length > 1 ? its.map((piece) => moved(piece, theirs)) : [other];
        if (its.length > 1) this.spent.tries += its.length;
        for (const one of ours) {
          if (this.spent.tries >= this.until) return null;
          if (theirPieces.some((piece) => this.solidsMeet(one, piece, true))) return true;
        }
      }
    }
    return false;
  }

  /** Whether two solids are in each other, the cheapest look first; by their boxes alone where that will do. */
  private solidsMeet(a: Convex, b: Convex, exactly: boolean): boolean {
    this.spent.tries++;
    if (Math.hypot(a.centre.x - b.centre.x, a.centre.y - b.centre.y, a.centre.z - b.centre.z) > a.reach + b.reach) return false;
    this.spent.tries += BOXES_TRIES;
    if (boxesApart(a, b)) return false;
    if (!exactly || (a.kind === 'box' && b.kind === 'box')) return true;
    this.spent.tries += BOXES_TRIES;
    return convexMeet(a, b);
  }

  /** Whether something is in one of these parts. Null where the tries end before one is found. */
  private meets(parts: readonly StandingPart[], entity: Entity, box: StandingBox, [place, itsPlace]: readonly [Place, Place]): boolean | null {
    const whole = this.bodyOn(entity, box, place);
    const climb = this.climbs(parts, whole);
    let people: Body[] | null = null;
    for (const part of parts) {
      if (this.spent.tries >= this.until) return null;
      if (!isLayoutCrowd(entity)) {
        if (this.reaches(part, whole, climb) && this.isIn(part, whole)) return true;
        continue;
      }
      if (!this.reaches(part, whole)) continue;
      people ??= this.peopleNear(parts, peopleOf(entity, against(itsPlace, place)));
      for (const person of people) {
        if (this.spent.tries >= this.until) return null;
        if (this.reaches(part, person, climb) && this.isIn(part, person)) return true;
      }
    }
    return false;
  }

  /** Those of a crowd who are within reach of a thing at all: nobody else is held against each of its parts. */
  private peopleNear(parts: readonly StandingPart[], people: readonly Body[]): Body[] {
    this.spent.tries += parts.length + people.length;
    const sides = parts.map(({ box: { cx, cz, halfWidth, halfLength, heading } }) => {
      const [sin, cos] = [Math.abs(Math.sin(heading)), Math.abs(Math.cos(heading))];
      const [x, z] = [halfWidth * cos + halfLength * sin, halfWidth * sin + halfLength * cos];
      return { x0: cx - x, x1: cx + x, z0: cz - z, z1: cz + z };
    });
    const [x0, x1, z0, z1] = [Math.min(...sides.map((side) => side.x0)), Math.max(...sides.map((side) => side.x1)), Math.min(...sides.map((side) => side.z0)), Math.max(...sides.map((side) => side.z1))];
    return people.filter(({ middle: { x, z }, half }) => x + half.x > x0 && x - half.x < x1 && z + half.z > z0 && z - half.z < z1);
  }

  /** Whether a part's box meets a body's, the cheapest look first. `climb` is what the body climbs; a crowd as a whole climbs nothing. */
  private reaches(part: StandingPart, body: Body, climb?: Climb): boolean {
    this.spent.tries++;
    const { counted, solid } = part;
    if (solid) {
      const { x, y, z } = inBody(body, part.whole.centre);
      if (Math.hypot(Math.max(0, Math.abs(x) - body.half.x), Math.max(0, Math.abs(y) - body.half.y), Math.max(0, Math.abs(z) - body.half.z)) > part.whole.reach) return false;
      this.spent.tries++;
    }
    if (isClear(part, body)) return false;
    this.spent.tries += BOXES_TRIES;
    return isLevelWith(part, body, climb) && boxesDeep(body.box, counted, body.counts, allOf, part.fine ? leastShared(part.box) : SHARED_M) !== null;
  }

  /** Whether a body whose box meets a part's is in the part. */
  private isIn({ solid, pieces }: StandingPart, body: Body): boolean {
    return !solid || pieces().some((piece) => this.solidsMeet(piece, body.whole, true));
  }
}

/** Two as they stand at a look: their boxes, and their places. */
interface Standing {
  boxes: readonly [StandingBox, StandingBox];
  places: readonly [Place, Place];
}
/** Two at a look; null where either is not there. */
function standingAt({ boxes, states }: OverlapLook, a: Entity, b: Entity): Standing | null {
  const [boxA, boxB, placeA, placeB] = [boxes.get(a.id), boxes.get(b.id), states.get(a.id), states.get(b.id)];
  return boxA && boxB && placeA && placeB ? { boxes: [boxA, boxB], places: [placeA, placeB] } : null;
}
/** Two turned as they are at one look, where they are at another. */
function slid(turned: Standing, { places }: Standing): Standing {
  const [one, other] = turned.places.map(({ heading, position }, index) => {
    const [box, to] = [turned.boxes[index]!, places[index]!.position];
    const by = minus(to, position);
    return { box: { ...box, cx: box.cx + by.x, cz: box.cz + by.z, y0: box.y0 + by.y, y1: box.y1 + by.y }, place: { heading, position: to } };
  }) as [{ box: StandingBox; place: Place }, { box: StandingBox; place: Place }];
  return { boxes: [one.box, other.box], places: [one.place, other.place] };
}
const turnedAbout = ({ boxes, places }: Standing): Standing => ({ boxes: [boxes[1], boxes[0]], places: [places[1], places[0]] });

/** How much of its height something has to share with a thing or a part of it to be in it: a rail or a table top has less than most. */
const leastShared = ({ y0, y1 }: StandingBox): number => Math.min(SHARED_M, (y1 - y0) / 2);

/** Whether a part is in the way of a body at the height it is at: not what it stands on or steps over, and not what is over its head. */
function isLevelWith(part: StandingPart, { box, steps, feet }: Body, climb?: Climb): boolean {
  const { y0, y1 } = part.box;
  const shared = Math.min(y1, box.y1) - Math.max(y0, box.y0);
  if (!part.fine) return shared >= SHARED_M;
  if (shared < leastShared(part.box)) return false;
  if (y1 - box.y0 <= SHARED_M || box.y1 - y0 <= SHARED_M) return false;
  if (!steps || !climb) return true;
  // What is too steep to be driven or walked up is as high as its top, wherever they come to it.
  const top = nearestTop(part, feet);
  const high = (steps.wheels ? rampOf(part) === 0 : isSteep(part)) ? y1 : top.y;
  const ahead = climb.stairs && high - box.y0 <= climb.stairs.high ? climb.stairs.nose : climb.ahead;
  return high - box.y0 > Math.max(steps.up, part.rise) + Math.min(top.far, ahead) * climb.slope + 1e-6;
}

/** A solid of one thing on the axes of another it stands so against. */
function moved(one: Convex, theirs: Against): Convex {
  const turned = { ...theirs, x: 0, y: 0, z: 0 };
  return { ...one, centre: movedBy(one.centre, theirs), axes: [movedBy(one.axes[0], turned), movedBy(one.axes[1], turned), movedBy(one.axes[2], turned)] };
}

/** A place of one thing on the axes of another it stands so against. */
function movedBy(p: V3, { x, y, z, turn }: Against): V3 {
  const [sin, cos] = [Math.sin(turn), Math.cos(turn)];
  return { x: x + p.x * cos + p.z * sin, y: y + p.y, z: z + p.z * cos - p.x * sin };
}
/** Everyone in a crowd, where the crowd stands so against a built thing. Who sits is on a seat, which they are not in. */
function peopleOf(entity: Entity, { x, y, z, turn }: Against): Body[] {
  const crowd = crowdOf(entity)!;
  const { scale } = entity.transform;
  const [sin, cos, half] = [Math.sin(turn), Math.cos(turn), PERSON_M * scale];
  return crowdPeople(crowd).map((person) => bodyOf({
    cx: x + (person.x * cos + person.z * sin) * scale,
    cz: z + (person.z * cos - person.x * sin) * scale,
    heading: turn,
    halfLength: half,
    halfWidth: half,
    y0: y + (crowd.doing === 'sit' ? SEAT_M * scale : 0),
    y1: y + person.tall * FIGURE_M * scale,
  }, ofBody, true, stepsOf(entity)));
}

function inBox(p: V3, { cx, cz, heading, halfLength, halfWidth }: StandingBox): boolean {
  const [dx, dz] = [p.x - cx, p.z - cz];
  return Math.abs(dx * Math.cos(heading) - dz * Math.sin(heading)) <= halfWidth && Math.abs(dx * Math.sin(heading) + dz * Math.cos(heading)) <= halfLength;
}
