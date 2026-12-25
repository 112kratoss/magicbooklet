/**
 * How near and how far the 3D view draws, and how wide its shadows reach, for a scene with things
 * of real size in it. No three.js: the numbers, for the viewport to use.
 *
 * A scene that holds nothing larger or farther than a layout could hold before 2026-12-24 is drawn
 * with the numbers it always was (`ORDINARY`), so a saved layout looks the same to the pixel.
 *
 * Depth is kept in 24 bits spread from the near plane to the far one, and nearly all of them are
 * spent close to the near plane: two surfaces d metres off can be told apart only when they are
 * about d² / (near × 16.8 million) apart. Drawing farther costs next to nothing, and a near plane
 * of 5 cm costs a great deal: at 1 km surfaces 1.2 m apart flicker. So in such a scene the near
 * plane is put as far out as what stands closest to the lens allows.
 */

import { entityHeight } from '@/vendor/blockout/engine/assets';
import type { Entity, Scene, V3 } from '@/vendor/blockout/engine/types';

import { isSizedThing, layoutEntityBox, timesOrdinary } from './layout-entity-size';
import { isLayoutCrowd } from './layout-crowd';
import { isLayoutStage, landBelow, stageOf, stageRange } from './layout-stages';

export interface ViewRange {
  near: number;
  far: number;
}

const ORDINARY_FAR_M = 500;
/** What an operation could place a thing at before positions went to kilometres. */
const ORDINARY_PLACE_M = 500;
const ORDINARY_HIGH_M = 300;
const FARTHEST_M = 12_000;
const NEAREST_FAR_M = 1;
/** A thing smaller than this, against its ordinary size, is looked at from closer than a near plane ever was. */
const TOY = 0.25;
const NEAREST_TOY_M = 0.002;
/** The widest lens sees this share of a distance off its own axis: what is d away is at least this much of d deep. */
const DEEPEST_CORNER = 0.45;

/** Nearer than this to the lens a thing of an ordinary size is not drawn: the near plane of the shot's camera. */
export const NEAR_M = 0.05;

/** The same of this thing: what looks at a toy is nearer it than that, and draws it. */
export function nearestSeen(entity: Pick<Entity, 'assetId' | 'params' | 'parts' | 'transform'>): number {
  const times = timesOrdinary(entity);
  return times < TOY ? Math.max(NEAREST_TOY_M, NEAR_M * times) : NEAR_M;
}

const isKit = (entity: Entity): boolean => entity.assetId.startsWith('env.');

/** Whether a scene holds what no layout could before things had real sizes. */
export function isLargeScene(scene: Pick<Scene, 'entities'>): boolean {
  return scene.entities.some((entity) => {
    if (isKit(entity)) return isLayoutStage(entity.assetId);
    const { x, y, z } = entity.transform.position;
    return isSizedThing(entity) || Math.max(Math.abs(x), Math.abs(z)) > ORDINARY_PLACE_M || y > ORDINARY_HIGH_M;
  });
}

/** Whether the scene stands on a stage of the creator's own size, which is drawn at y 0 to its edges. */
export const hasStage = (scene: Pick<Scene, 'entities'>): boolean => scene.entities.some((entity) => isLayoutStage(entity.assetId));

/**
 * How far below the ground the working grid is drawn. A line's own pixels lie up to half a pixel off
 * it, so from far off its depth is that of ground nearer the camera, and the grid showed through a
 * thin slab in dots. A hundredth of the camera's height clears that and cannot be seen to move.
 */
export function gridDrop(scene: Pick<Scene, 'entities'>, cameraY: number): number {
  if (!isLargeScene(scene)) return 0;
  const stage = scene.entities.map(stageOf).find((one) => one !== null);
  // Under the land past a stage's edge as well.
  return Math.max(0.01, Math.abs(cameraY) * 0.01) + (stage ? landBelow(stage) : 0);
}

/** How far a place is from a thing's box, 0 inside it. The box turns with the thing. */
function distanceToBox(entity: Entity, place: V3, position: V3, heading: number): { near: number; far: number } {
  const { min, max } = layoutEntityBox(entity);
  const [dx, dz] = [place.x - position.x, place.z - position.z];
  const own = { x: dx * Math.cos(heading) - dz * Math.sin(heading), y: place.y - position.y, z: dx * Math.sin(heading) + dz * Math.cos(heading) };
  let near = 0;
  let far = 0;
  for (const axis of ['x', 'y', 'z'] as const) {
    near += Math.max(min[axis] - own[axis], 0, own[axis] - max[axis]) ** 2;
    far += Math.max(Math.abs(own[axis] - min[axis]), Math.abs(own[axis] - max[axis])) ** 2;
  }
  return { near: Math.sqrt(near), far: Math.sqrt(far) };
}

/** How far out of the box it stands in a thing puts a limb: an arm thrown out, a wing spread. */
function limbs(entity: Entity): number {
  if (entity.assetId === 'animal.dragon') return 5 * entity.transform.scale;
  if (isLayoutCrowd(entity)) return 0.4;
  return entity.assetId.startsWith('person.') || entity.assetId.startsWith('animal.') ? entityHeight(entity.assetId, entity.transform.scale, entity.params) * 0.3 : 0;
}

/** Where a thing is drawn now, which is not where it was placed once it has moved. */
export type PlacedAt = (entity: Entity) => { position: V3; heading: number };

/** The range a camera at this place needs. `least` is the near plane of an ordinary scene. */
export function viewRange(scene: Pick<Scene, 'entities'>, camera: V3, least: number, placedAt: PlacedAt): ViewRange {
  if (!isLargeScene(scene)) return { near: least, far: ORDINARY_FAR_M };
  // The ground is there whatever stands on it.
  let closest = Math.abs(camera.y);
  let farthest = 0;
  let toy = Infinity;
  for (const entity of scene.entities) {
    const { position, heading } = placedAt(entity);
    const { near, far } = isKit(entity) ? stageRange(entity, camera) : distanceToBox(entity, camera, position, heading);
    closest = Math.min(closest, near - limbs(entity));
    if (!isKit(entity) && timesOrdinary(entity) < TOY) toy = Math.min(toy, near - limbs(entity));
    farthest = Math.max(farthest, far);
  }
  // Beside a toy the ground is as near as it is.
  const byToy = Math.max(NEAREST_TOY_M, Math.min(toy, Math.abs(camera.y)) * DEEPEST_CORNER);
  return {
    near: toy * DEEPEST_CORNER < least ? Math.min(least, byToy) : Math.min(NEAREST_FAR_M, Math.max(least, closest * DEEPEST_CORNER)),
    far: Math.min(FARTHEST_M, Math.max(ORDINARY_FAR_M, farthest * 1.05)),
  };
}

/** Half the width of the ground the sun's shadows are drawn on, from the origin. */
const ORDINARY_SHADOW_M = 25;
const WIDEST_SHADOW_M = 400;

export interface ShadowReach {
  half: number;
  /** How far from the origin the sun stands, and how far it is drawn to: its shadows' only business. */
  sun: number;
  far: number;
}

/**
 * Wide enough for the large things that stand near the middle, so that a giant throws a shadow, and
 * no wider: the same picture is spread over all of it, and a person's own shadow blurs with it.
 */
export function shadowReach(scene: Pick<Scene, 'entities'>): ShadowReach {
  let half = ORDINARY_SHADOW_M;
  for (const entity of scene.entities) {
    if (isKit(entity) || !isSizedThing(entity)) continue;
    const { min, max } = layoutEntityBox(entity);
    const { x, z } = entity.transform.position;
    // A ground laid out as a shape takes shadows and throws none.
    if (max.y - min.y < 1) continue;
    const reach = Math.hypot(x, z) + Math.max(max.x - min.x, max.y - min.y, max.z - min.z);
    half = Math.max(half, Math.min(WIDEST_SHADOW_M, reach));
  }
  return half === ORDINARY_SHADOW_M ? { half, sun: 30, far: 100 } : { half, sun: half * 2, far: half * 5 };
}
