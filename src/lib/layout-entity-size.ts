/**
 * How large a thing in a layout is and what simple solids it is made of, in metres.
 *
 * An ordinary stand-in has one number for its size, `transform.scale`. A shape can be given a size
 * by axis, kept in `params` as `sizeX`, `sizeY` and `sizeZ`, and a built thing is a list of `parts`.
 * This is the one place that reads them, for the operations, the validator, the framing, the shot
 * report, the view and whatever draws a layout without three.js.
 *
 * Axes are the thing's own: x across it, y up, z along it, and it faces -z.
 */

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import type { Entity, EntityPart, SolidShape, V3 } from '@/vendor/blockout/engine/types';

import { LAYOUT_ASSET_EXTENTS } from './layout-asset-extents';
import { crowdBox, crowdOf, crowdPeople, FIGURE_M, isLayoutCrowd, LOW_FIGURE_M } from './layout-crowd';
import { LAYOUT_LIMITS as LIMITS } from './layout-doc-limits';

export type LayoutSolidShape = SolidShape;
export const LAYOUT_SOLID_SHAPES = ['box', 'sphere', 'cylinder', 'cone', 'wedge', 'ring', 'capsule'] as const satisfies readonly SolidShape[];

/** One solid of a thing: its middle from the thing's own origin, its size by axis before it is turned. */
export interface LayoutSolid {
  shape: LayoutSolidShape;
  centre: V3;
  size: V3;
  /** Radians, applied as three.js applies 'YXZ': about y last. */
  turn: V3;
  /** The solid's own colour, when its maker gave it one. */
  color?: string;
}

/** A solid of a built thing as it is stored, at the thing's scale 1. */
export type LayoutPart = EntityPart;

/** The asset every built thing has. It is made by `build_object`, never placed from the Library. */
export const LAYOUT_BUILT_ASSET_ID = 'prim.object';

export interface LayoutShapeSpec {
  /** Its size when none is given. */
  natural: V3;
  /** Where its middle is along z, as a share of its length: stairs start under their origin. */
  middleZ: number;
  solid: LayoutSolidShape;
}

/** The shapes that take a size by axis. */
export const LAYOUT_SHAPES: Readonly<Record<string, LayoutShapeSpec>> = {
  'prim.cube': { natural: { x: 1, y: 1, z: 1 }, middleZ: 0, solid: 'box' },
  'prim.cylinder': { natural: { x: 1, y: 1, z: 1 }, middleZ: 0, solid: 'cylinder' },
  'prim.ramp': { natural: { x: 1, y: 1, z: 1 }, middleZ: 0, solid: 'wedge' },
  'prim.wall': { natural: { x: 3, y: 2.7, z: 0.15 }, middleZ: 0, solid: 'box' },
  'prim.stairs': { natural: { x: 1.2, y: 2, z: 2 }, middleZ: -0.3, solid: 'wedge' },
  'prim.sphere': { natural: { x: 1, y: 1, z: 1 }, middleZ: 0, solid: 'sphere' },
  'prim.cone': { natural: { x: 1, y: 1, z: 1 }, middleZ: 0, solid: 'cone' },
  'prim.ring': { natural: { x: 2, y: 2, z: 0.3 }, middleZ: 0, solid: 'ring' },
  'prim.capsule': { natural: { x: 0.6, y: 2, z: 0.6 }, middleZ: 0, solid: 'capsule' },
};

type Sized = Pick<Entity, 'assetId' | 'params' | 'parts' | 'transform'>;

/** The most and least a step of stairs rises, and the most steps drawn. */
const STEP = { rise: 0.18, least: 2, most: 120 } as const;
/** How many steps stairs this high have, once they have a size of their own. The Library's have five of 40 cm. */
export const stairSteps = (high: number): number => Math.min(STEP.most, Math.max(STEP.least, Math.round(high / STEP.rise)));

export const isLayoutShape = (assetId: string): boolean => Object.hasOwn(LAYOUT_SHAPES, assetId);

/** The size by axis stored on an entity, at scale 1; null when it has none. */
export function storedSize(params: Entity['params']): V3 | null {
  const { sizeX: x, sizeY: y, sizeZ: z } = params ?? {};
  return typeof x === 'number' && typeof y === 'number' && typeof z === 'number' ? { x, y, z } : null;
}

/** A shape's size as it stands, its scale included. */
export function shapeSize({ assetId, params, transform: { scale } }: Pick<Entity, 'assetId' | 'params' | 'transform'>): V3 {
  const { x, y, z } = storedSize(params) ?? LAYOUT_SHAPES[assetId]!.natural;
  return { x: x * scale, y: y * scale, z: z * scale };
}

/** How short and how tall `heightM` may make a thing: what its scale allows. */
export function layoutHeightRange({ assetId, params }: Pick<Entity, 'assetId' | 'params'>): { least: number; most: number } {
  const natural = entityHeight(assetId, 1, params);
  const metres = (value: number) => Number(value.toPrecision(3));
  return { least: metres(natural * LIMITS.scaleMin), most: Math.min(LIMITS.sizeMaxTallM, metres(natural * LIMITS.scaleMax)) };
}

export const sizeParams = (size: V3): Record<string, number> => ({ sizeX: size.x, sizeY: size.y, sizeZ: size.z });

/** The stand-ins that came with real sizes: no layout from before holds one, so each is judged by its real box. */
const NEW_WITH_SIZES: ReadonlySet<string> = new Set(['ridingHorse', 'wolf', 'bigCat', 'elephant', 'beast', 'giant', 'dragon'].map((id) => `animal.${id}`).concat(['fighterJet', 'helicopter', 'speedboat', 'ship'].map((id) => `vehicle.${id}`)));

/** The scales a stand-in could have before things were given real sizes. */
const ORDINARY_SCALE = { least: 0.25, most: 4 } as const;
export const isOrdinaryScale = (scale: number): boolean => scale >= ORDINARY_SCALE.least && scale <= ORDINARY_SCALE.most;

/**
 * Whether this thing has a size of its own making: a size by axis, a list of parts, a scale past the
 * ordinary, or a kind that came with real sizes. The framing, the view and most of the shot report
 * treat only these by their real box, so a layout that holds none draws and reads as it did before
 * there were any. Who is in what is asked of everything as it is drawn (`layout-built-overlap.ts`).
 */
export function isSizedThing(entity: Sized): boolean {
  const { scale } = entity.transform;
  return NEW_WITH_SIZES.has(entity.assetId) || isLayoutCrowd(entity) || storedSize(entity.params) !== null || entity.parts !== undefined || !isOrdinaryScale(scale);
}

/** The rows of the rotation Ry * Rx * Rz. */
export function turned({ x, y, z }: V3): [V3, V3, V3] {
  const [sx, cx, sy, cy, sz, cz] = [Math.sin(x), Math.cos(x), Math.sin(y), Math.cos(y), Math.sin(z), Math.cos(z)];
  return [
    { x: cy * cz + sy * sx * sz, y: -cy * sz + sy * sx * cz, z: sy * cx },
    { x: cx * sz, y: cx * cz, z: -sx },
    { x: -sy * cz + cy * sx * sz, y: sy * sz + cy * sx * cz, z: cy * cx },
  ];
}

/** Half of what a turned solid spans along one axis, that axis being a row of its rotation. */
function halfSpan(shape: LayoutSolidShape, size: V3, row: V3): number {
  const x = (Math.abs(row.x) * size.x) / 2;
  const y = (Math.abs(row.y) * size.y) / 2;
  const z = (Math.abs(row.z) * size.z) / 2;
  switch (shape) {
    case 'sphere':
      return Math.hypot(x, y, z);
    case 'cylinder':
    case 'cone':
    case 'capsule':
      return y + Math.hypot(x, z);
    case 'ring':
      return z + Math.hypot(x, y);
    default:
      return x + y + z;
  }
}

/** A box on a thing's own axes, metres from its origin. */
export interface LayoutBox {
  min: V3;
  max: V3;
}

export function solidsBox(solids: readonly Pick<LayoutSolid, 'shape' | 'centre' | 'size' | 'turn'>[]): LayoutBox {
  const min = { x: Infinity, y: Infinity, z: Infinity };
  const max = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const { shape, centre, size, turn } of solids) {
    const rows = turned(turn);
    (['x', 'y', 'z'] as const).forEach((axis, index) => {
      const half = halfSpan(shape, size, rows[index]!);
      min[axis] = Math.min(min[axis], centre[axis] - half);
      max[axis] = Math.max(max[axis], centre[axis] + half);
    });
  }
  return { min, max };
}

const NO_TURN: V3 = { x: 0, y: 0, z: 0 };
const times = (v: V3, by: number): V3 => ({ x: v.x * by, y: v.y * by, z: v.z * by });

export const partSolid = (part: LayoutPart, scale = 1): LayoutSolid => ({
  shape: part.shape,
  centre: times(part.position, scale),
  size: times(part.size, scale),
  turn: part.turn ?? NO_TURN,
  ...(part.color ? { color: part.color } : {}),
});

const boxSolid = ({ min, max }: LayoutBox): LayoutSolid => ({
  shape: 'box',
  centre: { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 },
  size: { x: max.x - min.x, y: max.y - min.y, z: max.z - min.z },
  turn: NO_TURN,
});

/**
 * The simple solids a thing is made of, at its size, from its own origin: a shape is itself, a
 * built thing its parts, a crowd its people, and anything else the box it is drawn in. Turn them by the thing's heading
 * and add its position to have them in the scene.
 */
export function layoutEntitySolids(entity: Sized): LayoutSolid[] {
  const { scale } = entity.transform;
  if (entity.parts) return entity.parts.map((part) => partSolid(part, scale));
  const crowd = crowdOf(entity);
  if (crowd) {
    // A body and a head for each of them, as they stand at rest.
    const tall = crowd.doing === 'sit' || crowd.doing === 'kneel' ? LOW_FIGURE_M : FIGURE_M;
    return crowdPeople(crowd).flatMap(({ x, z, turn, tall: own }) => {
      const [height, head] = [tall * own * scale, 0.24 * own * scale];
      const facing = { x: 0, y: turn, z: 0 };
      return [
        { shape: 'capsule' as const, centre: { x: x * scale, y: (height - head) / 2, z: z * scale }, size: { x: 0.44 * own * scale, y: height - head, z: 0.3 * own * scale }, turn: facing },
        { shape: 'sphere' as const, centre: { x: x * scale, y: height - head / 2, z: z * scale }, size: { x: head, y: head, z: head }, turn: facing },
      ];
    });
  }
  const shape = LAYOUT_SHAPES[entity.assetId];
  if (shape) {
    const size = times(storedSize(entity.params) ?? shape.natural, scale);
    return [{ shape: shape.solid, centre: { x: 0, y: size.y / 2, z: shape.middleZ * size.z }, size, turn: NO_TURN }];
  }
  const drawn = LAYOUT_ASSET_EXTENTS[entity.assetId];
  if (drawn) {
    const [x0, x1, y0, y1, z0, z1] = drawn;
    return [boxSolid({ min: times({ x: x0, y: y0, z: z0 }, scale), max: times({ x: x1, y: y1, z: z1 }, scale) })];
  }
  // A set, or an asset this table has not been told of: the engine's rough measures.
  const half = assetSpec(entity.assetId).footprint * scale;
  const height = entityHeight(entity.assetId, scale, entity.params);
  return [boxSolid({ min: { x: -half, y: 0, z: -half }, max: { x: half, y: height, z: half } })];
}

/** The boxes of built things: a report asks for one at each of its moments, and the parts are only ever replaced as a whole. */
const builtBoxes = new WeakMap<object, { scale: number; box: Readonly<LayoutBox> }>();

/** The box a thing is drawn in, at its size, from its own origin and before its heading. */
export function layoutEntityBox(entity: Sized): Readonly<LayoutBox> {
  const { parts, transform } = entity;
  if (parts) {
    const known = builtBoxes.get(parts);
    if (known?.scale === transform.scale) return known.box;
    const box = solidsBox(layoutEntitySolids(entity));
    builtBoxes.set(parts, { scale: transform.scale, box });
    return box;
  }
  const crowd = crowdOf(entity);
  if (!crowd) return solidsBox(layoutEntitySolids(entity));
  const { min, max } = crowdBox(crowd);
  return { min: times(min, entity.transform.scale), max: times(max, entity.transform.scale) };
}

/** How far a thing reaches from its origin along the ground. */
export function layoutEntityReach(entity: Sized): number {
  const { min, max } = layoutEntityBox(entity);
  return Math.max(-min.x, max.x, -min.z, max.z);
}

const PERSON_M = 1.78;

/**
 * How many times an ordinary size a thing is, for whoever points a camera at it, whose distances are
 * written for a person or a car. 1 for what a layout could hold before things had real sizes. What
 * has no ordinary size (a shape, a built thing, a ship, a dragon, a crowd) goes by its height or by
 * how far it reaches: a long wall is stood back from by its length.
 */
export function timesOrdinary(entity: Sized): number {
  if (!isSizedThing(entity)) return 1;
  const { scale } = entity.transform;
  const byItsBox = isLayoutShape(entity.assetId) || assetSpec(entity.assetId).category === 'primitives' || NEW_WITH_SIZES.has(entity.assetId) || isLayoutCrowd(entity);
  return byItsBox ? Math.max(entityHeight(entity.assetId, scale, entity.params) / PERSON_M, layoutEntityReach(entity)) : scale;
}

/** The same by its height alone. */
export const timesAsTall = (entity: Sized): number => (isSizedThing(entity) ? entityHeight(entity.assetId, entity.transform.scale, entity.params) / PERSON_M : 1);

/** A part as `build_object` takes it: x and z are its middle, y its lowest point, `turnDeg` in degrees. */
export interface GivenPart {
  shape: LayoutSolidShape;
  size: V3;
  x?: number;
  y?: number;
  z?: number;
  turnDeg?: Partial<V3>;
  color?: string;
}

const DEG = Math.PI / 180;

/** How far a turned solid reaches below its middle. */
const halfTall = (shape: LayoutSolidShape, size: V3, turn: V3): number => halfSpan(shape, size, turned(turn)[1]);

export function storedPart({ shape, size, x = 0, y = 0, z = 0, turnDeg, color }: GivenPart): LayoutPart {
  const turn = { x: (turnDeg?.x ?? 0) * DEG, y: (turnDeg?.y ?? 0) * DEG, z: (turnDeg?.z ?? 0) * DEG };
  return {
    shape,
    position: { x, y: y + halfTall(shape, size, turn), z },
    size: { x: size.x, y: size.y, z: size.z },
    ...(turn.x || turn.y || turn.z ? { turn } : {}),
    ...(color ? { color } : {}),
  };
}

/** The other way: a stored part as it stands at the thing's scale, to be sent back. */
export function givenPart(part: LayoutPart, scale = 1): Required<Pick<GivenPart, 'shape' | 'size' | 'x' | 'y' | 'z'>> & GivenPart {
  const { shape, centre, size, turn, color } = partSolid(part, scale);
  const tidy = (value: number): number => Math.round(value * 1e4) / 1e4 || 0;
  const turnDeg = Object.fromEntries((['x', 'y', 'z'] as const).filter((axis) => turn[axis] !== 0).map((axis) => [axis, tidy(turn[axis] / DEG)]));
  return {
    shape,
    size: { x: tidy(size.x), y: tidy(size.y), z: tidy(size.z) },
    x: tidy(centre.x),
    y: Math.max(0, tidy(centre.y - halfTall(shape, size, turn))),
    z: tidy(centre.z),
    ...(Object.keys(turnDeg).length > 0 ? { turnDeg } : {}),
    ...(color ? { color } : {}),
  };
}

/** What a built thing's `params` hold: how wide and long its parts are together, and how high they reach. */
export function builtSize(parts: readonly LayoutPart[]): V3 {
  const { min, max } = solidsBox(parts.map((part) => partSolid(part)));
  return { x: max.x - min.x, y: max.y, z: max.z - min.z };
}
