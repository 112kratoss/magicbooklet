/**
 * Whether something meets a built thing (`build_object`): one of its parts, and not only the room
 * between them, so that a gate can be walked through. What the shot report calls an overlap.
 *
 * What it may cost is counted, never timed (`LAYOUT_OVERLAP_TRIES`), so the same layout is judged the
 * same on a busy server. Two that have not moved against each other are looked at once in a shot,
 * however many moments it has. Things that keep moving through each other can still ask for more than
 * a report may take. Past the limit each two have a few tries of their own, so that one busy corner does
 * not hide who walks through a wall in another; then there is no answer, and whoever asks says so.
 */

import type { Entity, V3 } from '@/vendor/blockout/engine/types';

import { crowdOf, crowdPeople, FIGURE_M, isLayoutCrowd } from './layout-crowd';
import { layoutEntitySolids, solidsBox, turned, type LayoutSolid } from './layout-entity-size';
import { solidTest, type StandingBox } from './layout-size-report';

/** The most tries of one report, a tenth of a second on the dev Mac. An arena of 24 rings with 37 people walking in it takes 430,000. */
export const LAYOUT_OVERLAP_TRIES = 1_500_000;
/** What two may still spend on each other past it. */
export const LAYOUT_OVERLAP_OWN_TRIES = 2_000;
/** What a comparison of two boxes or two solids costs, in tries: a try is about the cheapest look there is. */
const BOXES_TRIES = 25;

/** How much of a body's box counts as the body. */
const BODY = 0.85;
/** A built thing is as large as it was built, but for this much a side: what touches it or leans on it is not in it. */
const TOUCH_M = 0.05;
/** How much of half a box counts. */
type Counts = (half: number) => number;
const ofBody: Counts = (half) => half * BODY;
const ofBuilt: Counts = (half) => half - Math.min(TOUCH_M, half * (1 - BODY));
const allOf: Counts = (half) => half;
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

/**
 * How deep what counts of two boxes is in each other: the share of the smaller one that is in the
 * other, along the way that parts them soonest. Null where they are apart (separating axes).
 */
function boxesDeep(a: StandingBox, b: StandingBox, ofA: Counts = ofBody, ofB: Counts = ofBody): number | null {
  if (Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) < 0.1) return null;
  const share = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1 - b0, b1 - a0) / Math.min(a1 - a0, b1 - b0);
  let deep = Math.min(1, share(a.y0, a.y1, b.y0, b.y1));
  const axes = (box: StandingBox) => {
    const f = { x: -Math.sin(box.heading), z: -Math.cos(box.heading) };
    return [f, { x: -f.z, z: f.x }];
  };
  const corners = (box: StandingBox, counts: Counts) => {
    const [f, r] = axes(box) as [{ x: number; z: number }, { x: number; z: number }];
    const l = counts(box.halfLength);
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
 * the newest corner last.
 */
function convexMeet(a: Convex, b: Convex): boolean {
  let direction = minus(b.centre, a.centre);
  if (dot(direction, direction) < 1e-12) return true;
  let simplex: V3[] = [];
  for (let round = 0; round < 40; round++) {
    const corner = minus(farthest(a, direction), farthest(b, minus(ORIGIN, direction)));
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

/** A solid of a built thing on the thing's own axes. */
interface StandingPart {
  box: StandingBox;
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

/** What a built thing is made of: a gate is two posts and what is over them, and a way through. */
function standingParts(entity: Entity): StandingPart[] {
  return layoutEntitySolids(entity).map((solid) => {
    const { shape, centre, size, turn } = solid;
    const upright = turn.x === 0 && turn.z === 0;
    const { min, max } = upright ? { min: { x: centre.x - size.x / 2, y: centre.y - size.y / 2, z: centre.z - size.z / 2 }, max: { x: centre.x + size.x / 2, y: centre.y + size.y / 2, z: centre.z + size.z / 2 } } : solidsBox([solid]);
    const box = { cx: centre.x, cz: centre.z, heading: upright ? turn.y : 0, halfLength: (max.z - min.z) / 2, halfWidth: (max.x - min.x) / 2, y0: min.y, y1: max.y };
    const rows = turned(turn);
    const axes = (['x', 'y', 'z'] as const).map((axis): V3 => ({ x: rows[0][axis], y: rows[1][axis], z: rows[2][axis] })) as [V3, V3, V3];
    const half = { x: ofBuilt(size.x / 2), y: ofBuilt(size.y / 2), z: ofBuilt(size.z / 2) };
    const whole: Convex = { kind: shape === 'ring' ? 'box' : KINDS[shape], centre, axes, half, reach: shape === 'sphere' ? Math.max(half.x, half.y, half.z) : Math.hypot(half.x, half.y, half.z) };
    const band = Math.min(half.z * 2, (half.x * 2) / 3, (half.y * 2) / 3);
    let pieces: readonly Convex[] | undefined;
    const part = { box, axes, half, whole, pieces: () => (pieces ??= shape === 'ring' ? ringPieces(whole, band) : [whole]) };
    const isPole = (shape === 'cylinder' || shape === 'capsule') && Math.max(size.x, size.z) <= POST_M;
    if (upright && (shape === 'box' || isPole)) return { ...part, half: { ...half, y: Infinity } };
    return { ...part, solid: { holds: solidTest(solid), ...(shape === 'ring' ? { hole: { x: half.x - band, y: half.y - band } } : {}) } };
  });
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

/** What is held against a built thing, on the thing's own axes: a box, or round and upright. */
interface Body {
  box: StandingBox;
  counts: Counts;
  sin: number;
  cos: number;
  /** The middle of what of it is looked at, and half of that each way. */
  middle: V3;
  half: V3;
  /** Somebody is round: beside a wall and turned to it by half a quarter they do not have a corner in it. So is a ball or a tree. */
  round: boolean;
  whole: Convex;
}

const ROUND: ReadonlySet<string> = new Set(['prim.sphere', 'prim.cylinder', 'prim.cone', 'prim.capsule', 'prop.tree']);
const isRound = ({ assetId }: Entity): boolean => assetId.startsWith('person.') || ROUND.has(assetId);

function bodyOf(box: StandingBox, counts: Counts, round: boolean): Body {
  const tall = box.y1 - box.y0;
  const [sin, cos] = [Math.sin(box.heading), Math.cos(box.heading)];
  const middle = { x: box.cx, y: box.y0 + (tall * (FROM + TO)) / 2, z: box.cz };
  const half = { x: counts(box.halfWidth), y: (tall * (TO - FROM)) / 2, z: counts(box.halfLength) };
  const axes: Axes = [{ x: cos, y: 0, z: -sin }, { x: 0, y: 1, z: 0 }, { x: sin, y: 0, z: cos }];
  return { box, counts, sin, cos, middle, half, round, whole: { kind: round ? 'round' : 'box', centre: middle, axes, half, reach: Math.hypot(half.x, half.y, half.z) } };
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

export class BuiltOverlaps {
  private readonly built: ReadonlyMap<string, StandingPart[]>;
  /** Of two whose boxes meet and whose parts do not: how they stood when that was found. */
  private readonly apart = new Map<string, Against>();
  /** What two have spent of the tries of their own. */
  private readonly own = new Map<string, number>();
  /** Where the look that is being taken ends, in the report's tries. */
  private until = Infinity;

  /** `spent` is the report's own count of its tries. */
  constructor(entities: readonly Entity[], private readonly spent: { tries: number } = { tries: 0 }) {
    this.built = new Map(entities.filter((entity) => entity.parts !== undefined).map((entity) => [entity.id, standingParts(entity)]));
  }

  has(id: string): boolean {
    return this.built.has(id);
  }

  /** Whether a place, on a built thing's own axes, is inside one of its parts. */
  holds(id: string, place: V3): boolean {
    return this.built.get(id)!.some(({ box, solid }) => place.y >= box.y0 && place.y <= box.y1 && (solid ? solid.holds(place) : inBox(place, box)));
  }

  /** How deep two are in each other by their boxes, null where these are apart. A crowd is all there beside a built thing, where each of it is looked at. */
  deep(a: Entity, b: Entity, boxA: StandingBox, boxB: StandingBox): number | null {
    if (!this.built.has(a.id) && !this.built.has(b.id)) return boxesDeep(boxA, boxB);
    return boxesDeep(boxA, boxB, this.counts(a), this.counts(b));
  }

  private counts(entity: Entity): Counts {
    return this.built.has(entity.id) ? ofBuilt : isLayoutCrowd(entity) ? allOf : ofBody;
  }

  /**
   * Of two whose boxes meet, whether they are in each other: in what a built thing is made of, where
   * it was built. Null where the report has spent its tries, and only their boxes are known to meet.
   */
  meet(pair: string, a: Entity, b: Entity, boxes: readonly [StandingBox, StandingBox], places: readonly [Place, Place]): boolean | null {
    const [ofA, ofB] = [this.built.get(a.id), this.built.get(b.id)];
    if (!ofA && !ofB) return true;
    const now = against(places[1], places[0]);
    const before = this.apart.get(pair);
    if (before && isStill(before, now)) return false;
    const from = Math.max(this.spent.tries, LAYOUT_OVERLAP_TRIES);
    const own = this.own.get(pair) ?? 0;
    this.until = from + LAYOUT_OVERLAP_OWN_TRIES - own;
    const meet = ofA && ofB ? this.partsMeet(ofA, ofB, now) : ofA ? this.meets(ofA, b, boxes[1], places) : this.meets(ofB!, a, boxes[0], [places[1], places[0]]);
    if (this.spent.tries > from) this.own.set(pair, own + this.spent.tries - from);
    if (meet === false) this.apart.set(pair, now);
    return meet;
  }

  /** Whether any part of one built thing is in a part of another. Null where the tries end before. */
  private partsMeet(parts: readonly StandingPart[], others: readonly StandingPart[], theirs: Against): boolean | null {
    this.spent.tries += others.length;
    const turned = { ...theirs, x: 0, y: 0, z: 0 };
    const move = (one: Convex): Convex => ({ ...one, centre: movedBy(one.centre, theirs), axes: [movedBy(one.axes[0], turned), movedBy(one.axes[1], turned), movedBy(one.axes[2], turned)] });
    const moved = others.map(({ whole }) => move(whole));
    for (const part of parts) {
      for (const [index, other] of moved.entries()) {
        if (this.spent.tries >= this.until) return null;
        if (!this.solidsMeet(part.whole, other, false)) continue;
        // The box of a ring is met by whoever is in its hole; its pieces are not.
        const [ours, its] = [part.pieces(), others[index]!.pieces()];
        const theirPieces = its.length > 1 ? its.map(move) : [other];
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
    const middle = against({ position: { x: box.cx, y: 0, z: box.cz }, heading: box.heading }, { position: { ...place.position, y: 0 }, heading: place.heading });
    const whole = bodyOf({ ...box, cx: middle.x, cz: middle.z, heading: middle.turn, y0: box.y0 - place.position.y, y1: box.y1 - place.position.y }, this.counts(entity), isRound(entity));
    let people: Body[] | null = null;
    for (const part of parts) {
      if (this.spent.tries >= this.until) return null;
      if (!this.reaches(part, whole)) continue;
      if (!isLayoutCrowd(entity)) {
        if (this.isIn(part, whole)) return true;
        continue;
      }
      people ??= peopleOf(entity, against(itsPlace, place));
      for (const person of people) {
        if (this.spent.tries >= this.until) return null;
        if (this.reaches(part, person) && this.isIn(part, person)) return true;
      }
    }
    return false;
  }

  /** Whether a part's box meets a body's, the cheapest look first. */
  private reaches(part: StandingPart, body: Body): boolean {
    this.spent.tries++;
    const { box, solid } = part;
    if (solid) {
      const { x, y, z } = inBody(body, part.whole.centre);
      if (Math.hypot(Math.max(0, Math.abs(x) - body.half.x), Math.max(0, Math.abs(y) - body.half.y), Math.max(0, Math.abs(z) - body.half.z)) > part.whole.reach) return false;
      this.spent.tries++;
    }
    if (isClear(part, body)) return false;
    this.spent.tries += BOXES_TRIES;
    return boxesDeep(body.box, box, body.counts, solid ? allOf : ofBuilt) !== null;
  }

  /** Whether a body whose box meets a part's is in the part. */
  private isIn({ solid, pieces }: StandingPart, body: Body): boolean {
    return !solid || pieces().some((piece) => this.solidsMeet(piece, body.whole, true));
  }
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
  }, ofBody, true));
}

function inBox(p: V3, { cx, cz, heading, halfLength, halfWidth }: StandingBox): boolean {
  const [dx, dz] = [p.x - cx, p.z - cz];
  return Math.abs(dx * Math.cos(heading) - dz * Math.sin(heading)) <= halfWidth && Math.abs(dx * Math.sin(heading) + dz * Math.cos(heading)) <= halfLength;
}
