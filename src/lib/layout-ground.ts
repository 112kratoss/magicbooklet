/**
 * What whoever is given no height stands on: the ground, or the stage, the pavement, the platform or
 * the stairs that are under them there. An operation asks it once, when it places somebody, and stores
 * the answer as their height, so a layout is what it was however this changes.
 *
 * Never a table, a car or a box: what is stood on is a shape or a built thing broad enough to be a
 * floor, and a raised floor of the set (layout-set-levels.json, measured from the drawn sets and held
 * to them by layout-set-places.test.ts). Whoever is to stand on a table is given their height.
 */

import { assetSpec } from '@/vendor/blockout/engine/assets';
import type { Entity } from '@/vendor/blockout/engine/types';

import { LAYOUT_KIT_IDS } from './layout-doc-limits';
import { isLayoutShape, layoutEntityBox, layoutEntitySolids, solidsBox, stairSteps, storedSize, type LayoutSolid } from './layout-entity-size';
import levels from './layout-set-levels.json';
import { goesOn } from './layout-set-onward';

/** A raised floor of a set. `ends` are the heights of a ramp at its two ends along z. */
export interface LayoutSetLevel {
  x: number[];
  z: number[];
  top: number;
  ends?: number[];
}
export const LAYOUT_SET_LEVELS: Readonly<Record<string, readonly LayoutSetLevel[]>> = levels;

/** How high the floor is at a place, metres. */
export type LayoutGround = (at: { x: number; z: number }) => number;

/** A floor is at least this broad both ways; one no higher than a kerb may be a pavement. */
const [BROAD_M, PAVEMENT_M, KERB_M] = [2, 0.8, 0.35];
/** Higher than this over what is under it, a top is a roof: whoever is there is below it. */
const HEAD_M = 2.2;
/** And with more room than this below it, it is a gallery. */
const UNDER_M = 1.6;

/** Something that can be stood on: from how high it starts, and how high it is at a place on the thing's own axes, or null beside it. */
interface Platform {
  foot: number;
  /** Not broad enough to be a floor but as a pavement is, which is no higher than a kerb. */
  isStrip?: boolean;
  at: (x: number, z: number) => number | null;
}

const within = (value: number, [low, high]: readonly number[]): boolean => value >= low! && value <= high!;

/** The raised floors of a set, as far as it goes on. */
function setPlatforms(kit: Entity): Platform[] {
  const own = LAYOUT_SET_LEVELS[kit.assetId];
  if (!own) return [];
  const onward = goesOn(kit);
  const edge = Math.max(...own.map(({ z }) => z[1]!));
  return own.map(({ x, z, top, ends }) => {
    // A pavement that reaches the end of the engine's part goes on with the street.
    const long = onward && z[0] === -edge && z[1] === edge ? [-onward.goesOnM, onward.goesOnM] : z;
    return { foot: 0, at: (px, pz) => (!within(px, x) || !within(pz, long) ? null : ends ? ends[0]! + ((ends[1]! - ends[0]!) * (pz - z[0]!)) / (z[1]! - z[0]!) : top) };
  });
}

/** What of a solid can be stood on: the top of a box or a cylinder that stands upright, and the slope of a wedge. */
function solidPlatform(solid: LayoutSolid): Platform | null {
  const { shape, centre, size, turn } = solid;
  if (turn.x !== 0 || turn.z !== 0 || (shape !== 'box' && shape !== 'cylinder' && shape !== 'wedge')) return null;
  const [foot, top] = [centre.y - size.y / 2, centre.y + size.y / 2];
  const least = Math.min(size.x, size.z);
  if (least < PAVEMENT_M) return null;
  const [sin, cos] = [Math.sin(turn.y), Math.cos(turn.y)];
  return {
    foot,
    isStrip: shape !== 'wedge' && least < BROAD_M,
    at: (px, pz) => {
      const [dx, dz] = [px - centre.x, pz - centre.z];
      const [x, z] = [dx * cos - dz * sin, dx * sin + dz * cos];
      if (shape === 'cylinder' ? (x / size.x) ** 2 + (z / size.z) ** 2 > 0.25 : Math.abs(x) > size.x / 2 || Math.abs(z) > size.z / 2) return null;
      // A wedge is high at its back, which is -z.
      return shape === 'wedge' ? foot + size.y * (0.5 - z / size.z) : top;
    },
  };
}

/** What of a shape or a built thing can be stood on, on its own axes. */
function platformsOf(entity: Entity): Platform[] {
  if (entity.assetId === 'prim.stairs') {
    const { min, max } = layoutEntityBox(entity);
    const steps = storedSize(entity.params) ? stairSteps(max.y) : 5;
    return [{ foot: 0, at: (x, z) => (!within(x, [min.x, max.x]) || !within(z, [min.z, max.z]) ? null : (max.y * Math.min(steps, Math.floor(((max.z - z) / (max.z - min.z)) * steps) + 1)) / steps) }];
  }
  if (!entity.parts && !isLayoutShape(entity.assetId)) return [];
  return layoutEntitySolids(entity).flatMap((solid) => solidPlatform(solid) ?? []);
}

const FLAT: LayoutGround = () => 0;

/** The ground of a scene: 0 everywhere but where there is something to stand on. */
export function layoutGround(scene: { entities: readonly Entity[] }): LayoutGround {
  const standing = scene.entities.flatMap((entity) => {
    const isSet = LAYOUT_KIT_IDS.has(entity.assetId);
    const platforms = isSet ? setPlatforms(entity) : platformsOf(entity);
    if (platforms.length === 0) return [];
    const { position, rotationY } = entity.transform;
    return [{ platforms, position, sin: Math.sin(rotationY), cos: Math.cos(rotationY), reach: isSet ? Infinity : reachOf(entity) }];
  });
  if (standing.length === 0) return FLAT;
  return ({ x, z }) => {
    const tops: { foot: number; top: number; most: number }[] = [];
    for (const { platforms, position, sin, cos, reach } of standing) {
      const [dx, dz] = [x - position.x, z - position.z];
      if (Math.abs(dx) > reach || Math.abs(dz) > reach) continue;
      for (const { foot, isStrip, at } of platforms) {
        const top = at(dx * cos - dz * sin, dx * sin + dz * cos);
        if (top !== null) tops.push({ foot: position.y + foot, top: position.y + top, most: isStrip ? KERB_M : HEAD_M });
      }
    }
    // From the ground up, each from what is under it: a stage on the pavement, a step on the stage.
    let floor = 0;
    for (const { foot, top, most } of tops.sort((a, b) => a.top - b.top)) if (top > floor && top - floor <= most && foot - floor <= UNDER_M) floor = top;
    return Math.round(floor * 1000) / 1000;
  };
}

function reachOf(entity: Entity): number {
  const { min, max } = solidsBox(layoutEntitySolids(entity));
  return Math.hypot(Math.max(-min.x, max.x), Math.max(-min.z, max.z)) + 0.01;
}

/** Whoever and whatever stands on the ground: not the set, nor what flies, nor the shapes that ground is built of, nor what rides. */
export function standsOnGround(entity: Entity): boolean {
  if (LAYOUT_KIT_IDS.has(entity.assetId) || entity.parts || entity.attachedTo !== undefined || isLayoutShape(entity.assetId)) return false;
  return assetSpec(entity.assetId).motion !== 'flying';
}
