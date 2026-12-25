/**
 * Whether something meets a built thing (`build_object`): one of its parts, and not only the room
 * between them, so that a gate can be walked through. What the shot report calls an overlap.
 *
 * What it may cost is counted, never timed (`LAYOUT_OVERLAP_TRIES`), so the same layout is judged the
 * same on a busy server. Two that have not moved against each other are looked at once in a shot,
 * however many moments it has. Things that keep moving through each other can still ask for more than
 * a report may take: past the limit there is no answer, and whoever asks says so.
 */

import type { Entity, V3 } from '@/vendor/blockout/engine/types';

import { layoutEntitySolids, solidsBox, turned, type LayoutSolid } from './layout-entity-size';
import { solidTest, type StandingBox } from './layout-size-report';

/** The most tries of one report: about a fifth of a second on the dev Mac. */
export const LAYOUT_OVERLAP_TRIES = 3_000_000;
/** What a comparison of two boxes costs, in tries: a try is one place, or one line, looked for in a solid or a body. */
const BOXES_TRIES = 25;

/** How much of a body's box counts as the body. */
export const BODY = 0.85;
/** The heights of a body that are looked at, as shares of it: not the soles, which are on what it stands on, nor the crown. */
const [FROM, TO] = [1 / 10.5, 10 / 10.5];
/** Up to this thick a post is judged by its box, whose corners are nothing beside a body. */
const POST_M = 0.6;
/** Chords a ring's band is followed by. */
const CHORDS = 16;
/** Two that have moved no more than this against each other, metres and radians, stand as they did. */
const STILL = 1e-3;

/** 2D oriented-box overlap (separating axes), both boxes shrunk by `shrink`. */
export function boxesOverlap(a: StandingBox, b: StandingBox, shrink: number): boolean {
  if (Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) < 0.1) return false;
  const axes = (box: StandingBox) => {
    const f = { x: -Math.sin(box.heading), z: -Math.cos(box.heading) };
    return [f, { x: -f.z, z: f.x }];
  };
  const corners = (box: StandingBox) => {
    const [f, r] = axes(box) as [{ x: number; z: number }, { x: number; z: number }];
    const l = box.halfLength * shrink;
    const w = box.halfWidth * shrink;
    return [
      { x: box.cx + f.x * l + r.x * w, z: box.cz + f.z * l + r.z * w },
      { x: box.cx + f.x * l - r.x * w, z: box.cz + f.z * l - r.z * w },
      { x: box.cx - f.x * l + r.x * w, z: box.cz - f.z * l + r.z * w },
      { x: box.cx - f.x * l - r.x * w, z: box.cz - f.z * l - r.z * w },
    ];
  };
  const ca = corners(a);
  const cb = corners(b);
  for (const axis of [...axes(a), ...axes(b)]) {
    const pa = ca.map((c) => c.x * axis.x + c.z * axis.z);
    const pb = cb.map((c) => c.x * axis.x + c.z * axis.z);
    if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false;
  }
  return true;
}

type Line = readonly [V3, V3];

/** A solid of a built thing on the thing's own axes. `solid` is there where its box says too much of it. */
interface StandingPart {
  box: StandingBox;
  solid?: {
    centre: V3;
    /** Nothing of it is farther than this from its middle. */
    reach: number;
    /** Lines inside it, which find what is too thin for places a hand apart: a pole's middle, a ring's band. */
    lines: readonly Line[];
    /** How thick it is about those lines. */
    thick: number;
    inside: (place: V3) => boolean;
  };
}

function linesOf({ shape, centre, size, turn }: LayoutSolid): { lines: Line[]; thick: number } {
  const rows = turned(turn);
  const at = (x: number, y: number, z: number): V3 => ({
    x: centre.x + rows[0].x * x + rows[0].y * y + rows[0].z * z,
    y: centre.y + rows[1].x * x + rows[1].y * y + rows[1].z * z,
    z: centre.z + rows[2].x * x + rows[2].y * y + rows[2].z * z,
  });
  if (shape === 'ring') {
    const band = Math.min(size.z, size.x / 3, size.y / 3);
    const [rx, ry] = [(size.x - band) / 2, (size.y - band) / 2];
    const round = Array.from({ length: CHORDS + 1 }, (_, i) => at(rx * Math.cos((i / CHORDS) * 2 * Math.PI), ry * Math.sin((i / CHORDS) * 2 * Math.PI), 0));
    return { lines: round.slice(1).map((end, i) => [round[i]!, end]), thick: Math.max(band, size.z) };
  }
  // The middle of a wedge is on its slope, and of a cone only its upright is inside from end to end.
  if (shape === 'wedge') return { lines: [], thick: Infinity };
  const [longest, second] = [size.x, size.y, size.z].sort((a, b) => b - a) as [number, number, number];
  const [x, y, z] = shape === 'cone' || size.y === longest ? [0, size.y / 2, 0] : size.x === longest ? [size.x / 2, 0, 0] : [0, 0, size.z / 2];
  return { lines: [[at(-x, -y, -z), at(x, y, z)]], thick: shape === 'cone' ? Math.max(size.x, size.z) : second };
}

/** What a built thing is made of: a gate is two posts and what is over them, and a way through. */
function standingParts(entity: Entity): StandingPart[] {
  return layoutEntitySolids(entity).map((solid) => {
    const { shape, centre, size, turn } = solid;
    const upright = turn.x === 0 && turn.z === 0;
    const { min, max } = upright ? { min: { x: centre.x - size.x / 2, y: centre.y - size.y / 2, z: centre.z - size.z / 2 }, max: { x: centre.x + size.x / 2, y: centre.y + size.y / 2, z: centre.z + size.z / 2 } } : solidsBox([solid]);
    const box = { cx: centre.x, cz: centre.z, heading: upright ? turn.y : 0, halfLength: (max.z - min.z) / 2, halfWidth: (max.x - min.x) / 2, y0: min.y, y1: max.y };
    const isItsBox = upright && (shape === 'box' || ((shape === 'cylinder' || shape === 'capsule') && Math.max(size.x, size.z) <= POST_M));
    if (isItsBox) return { box };
    const reach = shape === 'sphere' ? Math.max(size.x, size.y, size.z) / 2 : Math.hypot(size.x, size.y, size.z) / 2;
    return { box, solid: { centre, reach, ...linesOf(solid), inside: solidTest(solid) } };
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

/** Whether any of a line is in a box about the origin, `half` of it each way. */
function lineMeets(from: V3, to: V3, half: V3): boolean {
  let [first, last] = [0, 1];
  for (const axis of ['x', 'y', 'z'] as const) {
    const along = to[axis] - from[axis];
    if (Math.abs(along) < 1e-12) {
      if (Math.abs(from[axis]) > half[axis]) return false;
      continue;
    }
    const [a, b] = [(-half[axis] - from[axis]) / along, (half[axis] - from[axis]) / along];
    first = Math.max(first, Math.min(a, b));
    last = Math.min(last, Math.max(a, b));
    if (first > last) return false;
  }
  return true;
}

export class BuiltOverlaps {
  private readonly built: ReadonlyMap<string, StandingPart[]>;
  /** Of two whose boxes meet and whose parts do not: how they stood when that was found. */
  private readonly apart = new Map<string, Against>();

  /** `spent` is the report's own count of its tries. */
  constructor(entities: readonly Entity[], private readonly spent: { tries: number } = { tries: 0 }) {
    this.built = new Map(entities.filter((entity) => entity.parts !== undefined).map((entity) => [entity.id, standingParts(entity)]));
  }

  has(id: string): boolean {
    return this.built.has(id);
  }

  /** Whether a place, on a built thing's own axes, is inside one of its parts. */
  holds(id: string, place: V3): boolean {
    return this.built.get(id)!.some(({ box, solid }) => place.y >= box.y0 && place.y <= box.y1 && (solid ? solid.inside(place) : inBox(place, box)));
  }

  /**
   * Of two whose boxes meet, whether they are in each other: each in what the other is made of, where
   * it was built. Null where the report has spent its tries, and only their boxes are known to meet.
   */
  meet(pair: string, a: Entity, b: Entity, boxes: readonly [StandingBox, StandingBox], places: readonly [Place, Place]): boolean | null {
    const [ofA, ofB] = [this.built.get(a.id), this.built.get(b.id)];
    if (!ofA && !ofB) return true;
    const now = against(places[1], places[0]);
    const before = this.apart.get(pair);
    if (before && isStill(before, now)) return false;
    if (this.spent.tries >= LAYOUT_OVERLAP_TRIES) return null;
    if ((!ofA || this.meets(ofA, boxes[1], places[0])) && (!ofB || this.meets(ofB, boxes[0], places[1]))) return true;
    this.apart.set(pair, now);
    return false;
  }

  private meets(parts: readonly StandingPart[], body: StandingBox, place: Place): boolean {
    const middle = against({ position: { x: body.cx, y: 0, z: body.cz }, heading: body.heading }, { position: { ...place.position, y: 0 }, heading: place.heading });
    const own: StandingBox = { ...body, cx: middle.x, cz: middle.z, heading: middle.turn, y0: body.y0 - place.position.y, y1: body.y1 - place.position.y };
    const [sin, cos] = [Math.sin(own.heading), Math.cos(own.heading)];
    const tall = own.y1 - own.y0;
    const half = { x: own.halfWidth * BODY, y: (tall * (TO - FROM)) / 2, z: own.halfLength * BODY };
    const height = own.y0 + (tall * (FROM + TO)) / 2;
    /** On the body's own axes, from the middle of what of it is looked at. */
    const inBody = (p: V3): V3 => {
      const [dx, dz] = [p.x - own.cx, p.z - own.cz];
      return { x: dx * cos - dz * sin, y: p.y - height, z: dx * sin + dz * cos };
    };
    return parts.some(({ box, solid }) => {
      this.spent.tries++;
      if (solid) {
        const { x, y, z } = inBody(solid.centre);
        if (Math.hypot(Math.max(0, Math.abs(x) - half.x), Math.max(0, Math.abs(y) - half.y), Math.max(0, Math.abs(z) - half.z)) > solid.reach) return false;
      } else if (Math.hypot(box.cx - own.cx, box.cz - own.cz) > Math.hypot(own.halfLength, own.halfWidth) + Math.hypot(box.halfLength, box.halfWidth)) {
        return false;
      }
      this.spent.tries += BOXES_TRIES;
      if (!boxesOverlap(own, box, BODY)) return false;
      if (!solid) return true;
      this.spent.tries += solid.lines.length;
      if (solid.lines.some(([from, to]) => lineMeets(inBody(from), inBody(to), half))) return true;
      // Its line is as good as all of it, where it is thin beside the body.
      if (solid.thick <= Math.min(half.x, half.z)) return false;
      return this.placeIn(solid.inside, box, own, sin, cos);
    });
  }

  /** Whether any of a body is inside a solid: a grid of places through its box. */
  private placeIn(inside: (place: V3) => boolean, { y0, y1 }: StandingBox, body: StandingBox, sin: number, cos: number): boolean {
    for (let up = 1; up <= 10; up++) {
      const y = body.y0 + ((body.y1 - body.y0) * up) / 10.5;
      if (y < y0 || y > y1) continue;
      for (let along = -2; along <= 2; along++) {
        for (let across = -2; across <= 2; across++) {
          const [l, w] = [(along / 2) * body.halfLength * BODY, (across / 2) * body.halfWidth * BODY];
          this.spent.tries++;
          if (inside({ x: body.cx - sin * l + cos * w, y, z: body.cz - cos * l - sin * w })) return true;
        }
      }
    }
    return false;
  }
}

function inBox(p: V3, { cx, cz, heading, halfLength, halfWidth }: StandingBox): boolean {
  const [dx, dz] = [p.x - cx, p.z - cz];
  return Math.abs(dx * Math.cos(heading) - dz * Math.sin(heading)) <= halfWidth && Math.abs(dx * Math.sin(heading) + dz * Math.cos(heading)) <= halfLength;
}
