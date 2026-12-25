/**
 * What the shot report says of things with a size of their own (`isSizedThing`): how much of the
 * picture one covers, which its middle line does not tell of a creature 100 m tall or a wall 40 m
 * long, and whether anything beside it shows how large it is.
 *
 * It is asked with rays: one through each cell of a grid laid over the frame, against the thing's box.
 */

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import type { CameraState, Entity, V3 } from '@/vendor/blockout/engine/types';

import { crowdOf, crowdPeople, crowdStandsAt } from './layout-crowd';
import { isLayoutShape, isOrdinaryScale, isSizedThing, layoutEntityBox, layoutEntitySolids, solidsBox, type LayoutBox, type LayoutSolid } from './layout-entity-size';
import { stageOf } from './layout-stages';

export interface FrameBasis {
  forward: V3;
  right: V3;
  up: V3;
}

export interface SizedView {
  /** Where the middle of what shows of it is, 0..1 from the top left. */
  screen: { x: number; y: number };
  /** The share of the picture its box covers, 0..1. */
  covers: number;
}

const GRID = { across: 24, down: 14 } as const;

/** A direction or a place turned into a thing's own axes, whose heading is `heading`. */
function ownAxes(v: V3, heading: number): V3 {
  const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
  return { x: v.x * cos - v.z * sin, y: v.y, z: v.x * sin + v.z * cos };
}

/** Whether a ray from `from` meets a box in front of it. */
function meets(from: V3, along: V3, { min, max }: LayoutBox): boolean {
  let near = 0;
  let far = Infinity;
  for (const axis of ['x', 'y', 'z'] as const) {
    if (Math.abs(along[axis]) < 1e-12) {
      if (from[axis] < min[axis] || from[axis] > max[axis]) return false;
      continue;
    }
    const a = (min[axis] - from[axis]) / along[axis];
    const b = (max[axis] - from[axis]) / along[axis];
    near = Math.max(near, Math.min(a, b));
    far = Math.min(far, Math.max(a, b));
    if (near > far) return false;
  }
  return true;
}

/** What of the frame a thing's box covers, or null where no ray of the grid meets it. */
export function sizedView(
  camera: Pick<CameraState, 'position' | 'vfov'>,
  basis: FrameBasis,
  aspect: number,
  entity: Pick<Entity, 'assetId' | 'params' | 'transform'>,
  position: V3,
  heading: number,
): SizedView | null {
  const box = layoutEntityBox(entity);
  const from = ownAxes({ x: camera.position.x - position.x, y: camera.position.y - position.y, z: camera.position.z - position.z }, heading);
  const forward = ownAxes(basis.forward, heading);
  const right = ownAxes(basis.right, heading);
  const up = ownAxes(basis.up, heading);
  const tall = Math.tan(camera.vfov / 2);
  let hits = 0;
  let x = 0;
  let y = 0;
  for (let row = 0; row < GRID.down; row++) {
    for (let column = 0; column < GRID.across; column++) {
      const screen = { x: (column + 0.5) / GRID.across, y: (row + 0.5) / GRID.down };
      const across = (screen.x * 2 - 1) * tall * aspect;
      const above = (1 - screen.y * 2) * tall;
      const along = {
        x: forward.x + right.x * across + up.x * above,
        y: forward.y + right.y * across + up.y * above,
        z: forward.z + right.z * across + up.z * above,
      };
      if (!meets(from, along, box)) continue;
      hits++;
      x += screen.x;
      y += screen.y;
    }
  }
  return hits === 0 ? null : { screen: { x: x / hits, y: y / hits }, covers: hits / (GRID.across * GRID.down) };
}

/** Its box on the ground for the overlap check, from its own origin; and whether it is hollow. */
export const sizedBox = (entity: Entity): LayoutBox => layoutEntityBox(entity);

/** A box that stands on the ground, turned about the upright: what the overlap check compares. */
export interface StandingBox {
  cx: number;
  cz: number;
  heading: number;
  halfLength: number;
  halfWidth: number;
  y0: number;
  y1: number;
}

/** A solid of a built thing on the thing's own axes. `solid` is there where its box says too much of it. */
export interface StandingPart {
  box: StandingBox;
  solid?: LayoutSolid;
}

/** Up to this thick a post is judged by its box, whose corners are nothing beside a body. */
const POST_M = 0.6;

/** What a built thing is made of, for the overlap check: a gate is two posts and what is over them, and a way through. */
export function standingParts(entity: Entity): StandingPart[] {
  return layoutEntitySolids(entity).map((solid) => {
    const { shape, centre, size, turn } = solid;
    const upright = turn.x === 0 && turn.z === 0;
    const { min, max } = upright ? { min: { x: centre.x - size.x / 2, y: centre.y - size.y / 2, z: centre.z - size.z / 2 }, max: { x: centre.x + size.x / 2, y: centre.y + size.y / 2, z: centre.z + size.z / 2 } } : solidsBox([solid]);
    const box = { cx: centre.x, cz: centre.z, heading: upright ? turn.y : 0, halfLength: (max.z - min.z) / 2, halfWidth: (max.x - min.x) / 2, y0: min.y, y1: max.y };
    const isItsBox = upright && (shape === 'box' || ((shape === 'cylinder' || shape === 'capsule') && Math.max(size.x, size.z) <= POST_M));
    return isItsBox ? { box } : { box, solid };
  });
}

/** A box of the scene on the axes of a thing that stands at a place. */
export function onOwnAxes(box: StandingBox, { position, heading }: { position: V3; heading: number }): StandingBox {
  const { x, z } = ownAxes({ x: box.cx - position.x, y: 0, z: box.cz - position.z }, heading);
  return { ...box, cx: x, cz: z, heading: box.heading - heading, y0: box.y0 - position.y, y1: box.y1 - position.y };
}

/** Whether any of a body is inside a solid: a grid of places through its box, `shrink` of it wide. */
export function bodyInside(body: StandingBox, solid: LayoutSolid, shrink: number): boolean {
  const [sin, cos] = [Math.sin(body.heading), Math.cos(body.heading)];
  for (let up = 1; up <= 10; up++) {
    for (let along = -2; along <= 2; along++) {
      for (let across = -2; across <= 2; across++) {
        const [l, w] = [(along / 2) * body.halfLength * shrink, (across / 2) * body.halfWidth * shrink];
        if (insideSolid(solid, { x: body.cx - sin * l + cos * w, y: body.y0 + ((body.y1 - body.y0) * up) / 10.5, z: body.cz - cos * l - sin * w })) return true;
      }
    }
  }
  return false;
}

/** A ring is mostly its hole, and stairs and ramps are to be stood on: their box is no solid thing. */
const OPEN_SHAPES: ReadonlySet<string> = new Set(['prim.ring', 'prim.stairs', 'prim.ramp']);
export const isOpenShape = (entity: Entity): boolean => OPEN_SHAPES.has(entity.assetId) && isSizedThing(entity);

/**
 * Whether a crowd and something else that meets its box meet anyone in it: a hero may stand in the
 * middle of a ring, or walk between two rows. Two crowds are judged by their boxes. Null when neither
 * is a crowd.
 */
export function meetsCrowd(a: Entity, b: Entity, at: (entity: Entity) => { position: V3; heading: number } | undefined): boolean | null {
  const [crowd, other] = crowdOf(a) ? [a, b] : [b, a];
  const settings = crowdOf(crowd);
  if (!settings) return null;
  if (crowdOf(other)) return settings.arrangement !== 'ring' && crowdOf(other)!.arrangement !== 'ring';
  const [of, to] = [at(crowd), at(other)];
  if (!of || !to) return false;
  const box = layoutEntityBox(other);
  // A person is as wide as they are; something long is judged by how wide it is, which lets a car pass between two rows.
  const radius = isSizedThing(other) ? Math.min(box.max.x - box.min.x, box.max.z - box.min.z) / 2 : assetSpec(other.assetId).footprint * 0.7 * other.transform.scale;
  return crowdStandsAt(settings, crowd.transform.scale, ownAxes({ x: to.position.x - of.position.x, y: 0, z: to.position.z - of.position.z }, of.heading), Math.min(radius, 40));
}

/** How near the edge of a floor a person of a crowd may stand and still be on it. */
const ON_THE_EDGE_M = 0.1;

/** How many of a crowd stand past the floor of its set. */
export function crowdPastFloor(entity: Entity, floor: { x: readonly [number, number]; z: readonly [number, number] }, { position, heading }: { position: V3; heading: number }): number {
  const [sin, cos, { scale }] = [Math.sin(heading), Math.cos(heading), entity.transform];
  return crowdPeople(crowdOf(entity)!).filter((person) => {
    const x = position.x + (person.x * cos + person.z * sin) * scale;
    const z = position.z + (person.z * cos - person.x * sin) * scale;
    return x < floor.x[0] - ON_THE_EDGE_M || x > floor.x[1] + ON_THE_EDGE_M || z < floor.z[0] - ON_THE_EDGE_M || z > floor.z[1] + ON_THE_EDGE_M;
  }).length;
}

/** Whether a place, on a thing's own axes and from its origin, is inside one of its solids. */
export const insideSolids = (entity: Entity, place: V3): boolean => layoutEntitySolids(entity).some((solid) => insideSolid(solid, place));

function insideSolid({ shape, centre, size, turn }: LayoutSolid, place: V3): boolean {
  // Turned back about y, x and z in turn: the reverse of how the solid was turned.
  let v = { x: place.x - centre.x, y: place.y - centre.y, z: place.z - centre.z };
  v = ownAxes(v, turn.y);
  v = { x: v.x, y: v.y * Math.cos(turn.x) + v.z * Math.sin(turn.x), z: -v.y * Math.sin(turn.x) + v.z * Math.cos(turn.x) };
  v = { x: v.x * Math.cos(turn.z) + v.y * Math.sin(turn.z), y: -v.x * Math.sin(turn.z) + v.y * Math.cos(turn.z), z: v.z };
  const [x, y, z] = [(v.x / size.x) * 2, (v.y / size.y) * 2, (v.z / size.z) * 2];
  switch (shape) {
    case 'sphere':
      return Math.hypot(x, y, z) <= 1;
    case 'cylinder':
    case 'capsule':
      return Math.abs(y) <= 1 && Math.hypot(x, z) <= 1;
    case 'cone':
      return Math.abs(y) <= 1 && Math.hypot(x, z) <= (1 - y) / 2;
    case 'wedge':
      return Math.abs(x) <= 1 && Math.abs(z) <= 1 && y >= -1 && y <= -z;
    case 'ring': {
      const band = Math.min(size.z, size.x / 3, size.y / 3);
      return Math.abs(z) <= 1 && Math.hypot(x, y) <= 1 && Math.hypot((x * size.x) / (size.x - 2 * band), (y * size.y) / (size.y - 2 * band)) >= 1;
    }
    default:
      return Math.abs(x) <= 1 && Math.abs(y) <= 1 && Math.abs(z) <= 1;
  }
}

/** A measure as a person says it: 100, 12.5, 0.35. */
export const metresWords = (value: number): string => String(value >= 10 ? Math.round(value * 10) / 10 : Math.round(value * 100) / 100);

/** "100 m tall, 62 m wide, 40 m long". */
export function sizeWords(entity: Entity): string {
  const crowd = crowdOf(entity);
  if (crowd) return `${crowd.count} people, ${metresWords(crowd.widthM)} by ${metresWords(crowd.depthM)} m`;
  const { min, max } = layoutEntityBox(entity);
  // Its height is the one it was asked for by, which a stand-in is drawn a little over or under.
  const tall = entityHeight(entity.assetId, entity.transform.scale, entity.params);
  return `${metresWords(tall)} m tall, ${metresWords(max.x - min.x)} m wide, ${metresWords(max.z - min.z)} m long`;
}

/** From this tall or long a thing needs something beside it to be read as large. */
const HUGE_M = 8;
export function isHuge(entity: Entity): boolean {
  if (!isSizedThing(entity) || hasKnownSize(entity)) return false;
  const { min, max } = layoutEntityBox(entity);
  return Math.max(max.x - min.x, max.y - min.y, max.z - min.z) >= HUGE_M;
}

/** Creatures that are whatever size a story has them. */
const ANY_SIZE: ReadonlySet<string> = new Set(['animal.giant', 'animal.dragon', 'animal.beast']);

/** Whether everyone knows how large this is: a stand-in at about its natural size. A plain shape could be any size. */
export const hasKnownSize = (entity: Entity): boolean =>
  crowdOf(entity) !== null ||
  (isOrdinaryScale(entity.transform.scale) && !ANY_SIZE.has(entity.assetId) && !isLayoutShape(entity.assetId) && !['primitives', 'environment'].includes(assetSpec(entity.assetId).category));

/** The sets with nothing in them that tells a size: a plain ground, or the sky. */
const BARE_SETS: ReadonlySet<string> = new Set(['env.openGround', 'env.field', 'env.desert', 'env.beach', 'env.sky']);
/** Buildings and trees are of a size everyone knows; hills are not. */
const TELLING_BACKDROPS: ReadonlySet<string | undefined> = new Set(['city', 'trees']);
export const setShowsScale = (kit: Entity | undefined): boolean => kit !== undefined && (!BARE_SETS.has(kit.assetId) || TELLING_BACKDROPS.has(stageOf(kit)?.backdrop));
