/**
 * What is in a picture, by how large each thing is drawn: the share of the picture that it takes, how
 * near the nearest of it all is, and whether the camera is inside one of them. A footprint is the
 * room a thing is given among others, and is for some twice what is drawn.
 */

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import type { Entity, EntityState, V3 } from '@/vendor/blockout/engine/types';

import { crowdChests, crowdOf, FIGURE_M } from './layout-crowd';
import { isSizedThing, layoutEntityBox, type LayoutBox } from './layout-entity-size';
import { faceInFrame, type Projector } from './layout-shot-report';

/** Where people sit in a vehicle: from how far behind its middle to how far before it, and how high its roof is where that is not the top of it, metres. */
const CABIN_M: Readonly<Record<string, readonly [back: number, front: number, roof?: number]>> = {
  'vehicle.sedan': [-0.9, 1.4],
  'vehicle.suv': [-1.2, 1.4],
  'vehicle.pickup': [0.1, 2.2],
  'vehicle.van': [-2.7, 2.7],
  'vehicle.bus': [-6, 6],
  'vehicle.truck': [1, 6],
  'vehicle.train': [-10, 10],
  'vehicle.plane': [-10, 10],
  'vehicle.helicopter': [-1.5, 3.1, 2.85],
  'vehicle.fighterJet': [1.85, 4.55, 3.04],
};
/** What is drawn above the point it is kept at, from how high to how high, metres. */
const HANGS_M: Readonly<Record<string, readonly [number, number]>> = { 'furniture.chandelier': [2.28, 2.7], 'prop.helicopter': [2.61, 4.38], 'prop.cloud': [2.8, 5.2] };
/** What is open where its middle is: whoever is in it or behind it is seen through it. */
const OPEN_THROUGH: ReadonlySet<string> = new Set([
  'furniture.doorOpen', 'prop.gazebo', 'prop.swingSet', 'prop.soccerGoal', 'prop.scaffold', 'prop.kiosk', 'prop.ladder', 'prop.tripod', 'prop.basketballHoop',
  'prop.patioUmbrellaTable', 'prop.streetlightSingle', 'prop.flagpole', 'prop.trafficLight', 'prop.stopSign', 'prop.microphone', 'furniture.lamp', 'furniture.chandelier', 'prop.slide',
]);
/** Nobody sits further from the middle line than this: a plane is drawn as wide as its wings. */
const CABIN_HALF_WIDTH_M = 1.5;
/** A camera this near what carries it is on it. */
const ON_IT_M = 0.3;

type Stands = Pick<EntityState, 'position' | 'heading'>;

/**
 * The box it is drawn in, on its own axes, metres. One of an ordinary size has its middle on its mark
 * and is as tall as the catalogue has it, but for what hangs above its mark, and a person takes the
 * room they are given among others.
 */
function drawn(entity: Entity): Readonly<LayoutBox> {
  if (isSizedThing(entity)) return layoutEntityBox(entity);
  const { assetId, transform: { scale }, params } = entity;
  const { category, footprint } = assetSpec(assetId);
  const { min, max } = layoutEntityBox(entity);
  const [across, along] = category === 'people' ? [footprint * scale, footprint * scale] : [(max.x - min.x) / 2, (max.z - min.z) / 2];
  const [low, top] = HANGS_M[assetId]?.map((up) => up * scale) ?? [0, entityHeight(assetId, scale, params)];
  return { min: { x: -across, y: low!, z: -along }, max: { x: across, y: top!, z: along } };
}

/** Whether whoever is in something, or behind it, is seen through its middle. */
export const isOpenThrough = ({ assetId }: Entity): boolean => OPEN_THROUGH.has(assetId);

/** A place on something's own axes, metres: x to its right, y up from what it stands on, and z behind it. */
function placeOn({ position, heading }: Stands, place: V3): V3 {
  const [cos, sin] = [Math.cos(heading), Math.sin(heading)];
  const [x, z] = [place.x - position.x, place.z - position.z];
  return { x: x * cos - z * sin, y: place.y - position.y, z: x * sin + z * cos };
}
/** And one of its own back in the scene. */
function placeOf({ position, heading }: Stands, { x, y, z }: V3): V3 {
  const [cos, sin] = [Math.cos(heading), Math.sin(heading)];
  return { x: position.x + cos * x + sin * z, y: position.y + y, z: position.z - sin * x + cos * z };
}
/** How far past a box a place is along one of its axes: less than 0 in it. */
const past = ({ min, max }: Readonly<LayoutBox>, place: V3, axis: 'x' | 'y' | 'z'): number => Math.max(min[axis] - place[axis], place[axis] - max[axis]);

/** Whether a place is where people sit in a vehicle. */
export function isInside(entity: Entity, state: Stands, place: V3): boolean {
  const cabin = CABIN_M[entity.assetId];
  if (!cabin) return false;
  const { scale } = entity.transform;
  const { max } = drawn(entity);
  const { x, y, z } = placeOn(state, place);
  const roof = cabin[2] === undefined ? max.y : cabin[2] * scale;
  return y > max.y * 0.2 && y < roof && Math.abs(x) < Math.min(max.x, CABIN_HALF_WIDTH_M * scale) && -z > cabin[0] * scale && -z < cabin[1] * scale;
}

/** Whether a place is in something or on it, or no higher over it than `over`: the eyes of who stands on it. */
export function isOn(entity: Entity, state: Stands, place: V3, over = ON_IT_M): boolean {
  const [box, at] = [drawn(entity), placeOn(state, place)];
  return past(box, at, 'x') < ON_IT_M && past(box, at, 'z') < ON_IT_M && at.y > box.min.y - ON_IT_M && at.y < box.max.y + over;
}

/** Whether a place is beside something, no further along than it reaches: of a bus it sees a side from there, and neither end. */
export function isBeside(entity: Entity, state: Stands, place: V3): boolean {
  const [box, at] = [drawn(entity), placeOn(state, place)];
  return past(box, at, 'x') > 0 && past(box, at, 'z') < 0;
}

export interface PartInFrame {
  /** The larger of its height and its width, as a share of the picture's. */
  share: number;
  /** The share of the picture that the box round it takes. */
  area: number;
  /** Where the middle of what shows of it is, from the left edge of the picture. */
  across: number;
  /** Whether the middle of the picture is on it. */
  middle: boolean;
  /** How far ahead the nearest of it is, metres. */
  ahead: number;
}

/** A box's sides, by its corners: four round its foot, then the four above them. */
const FACES = [
  [0, 1, 2, 3],
  [4, 5, 6, 7],
  [0, 1, 5, 4],
  [1, 2, 6, 5],
  [2, 3, 7, 6],
  [3, 0, 4, 7],
] as const;
const ROUND = [
  ['max', 'min'],
  ['max', 'max'],
  ['min', 'max'],
  ['min', 'min'],
] as const;

/** Half of how wide one of a crowd is, metres. */
const HALF_A_PERSON_M = 0.25;

/** Of a crowd, whoever is in the picture: the middle of a ring is on nobody, and none of them is nearer than the nearest. */
function crowdInFrame(lens: Projector, entity: Entity, { position, heading }: Stands): PartInFrame | null {
  let [left, right, top, bottom, ahead, middle] = [1, 0, 1, 0, Infinity, false];
  for (const chest of crowdChests(entity, position, heading)) {
    const at = lens.toCamera(chest);
    const { x, y } = lens.onScreen(at);
    if (at.z < lens.near || x < 0 || x > 1 || y < 0 || y > 1) continue;
    const wide = HALF_A_PERSON_M / (2 * at.z * lens.tanH);
    const [head, foot] = [FIGURE_M, 0].map((up) => Math.min(1, Math.max(0, lens.project({ ...chest, y: position.y + up }).y))) as [number, number];
    [left, right] = [Math.min(left, Math.max(0, x - wide)), Math.max(right, Math.min(1, x + wide))];
    [top, bottom] = [Math.min(top, head, foot), Math.max(bottom, head, foot)];
    ahead = Math.min(ahead, Math.max(lens.near, at.z - HALF_A_PERSON_M));
    middle ||= Math.abs(x - 0.5) < wide && Math.min(head, foot) < 0.5 && Math.max(head, foot) > 0.5;
  }
  return ahead === Infinity ? null : { share: Math.max(right - left, bottom - top), area: (right - left) * (bottom - top), across: (left + right) / 2, middle, ahead };
}

/** The part of something that is in the picture. Null where none of it is. */
export function partInFrame(lens: Projector, entity: Entity, state: Stands): PartInFrame | null {
  if (crowdOf(entity)) return crowdInFrame(lens, entity, state);
  const box = drawn(entity);
  const corners = (['min', 'max'] as const).flatMap((up) => ROUND.map(([x, z]) => placeOf(state, { x: box[x].x, y: box[up].y, z: box[z].z })));
  let [left, right, top, bottom, ahead] = [1, 0, 1, 0, Infinity];
  for (const face of FACES) {
    for (const corner of faceInFrame(lens, face.map((index) => corners[index]!))) {
      const { x, y } = lens.onScreen(corner);
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
      ahead = Math.min(ahead, corner.z);
    }
  }
  if (ahead === Infinity) return null;
  return { share: Math.max(right - left, bottom - top), area: (right - left) * (bottom - top), across: (left + right) / 2, middle: left < 0.5 && right > 0.5 && top < 0.5 && bottom > 0.5, ahead };
}

/** How far ahead the nearest of all that is in the picture is, the floor at its foot among it, metres. Infinity where it shows nothing. */
export function nearestInFrame(lens: Projector, camera: V3, things: ReadonlyArray<{ entity: Entity; state: Stands }>, floor: number): number {
  const { forward, right, up } = lens.basis;
  // How steeply the lowest corner of the picture looks down.
  const down = lens.tanH * Math.abs(right.y) + lens.tanV * Math.abs(up.y) - forward.y;
  let nearest = down > 0 && camera.y > floor ? (camera.y - floor) / down : Infinity;
  for (const { entity, state } of things) {
    const { min, max } = drawn(entity);
    const middle = lens.toCamera(placeOf(state, { x: (min.x + max.x) / 2, y: (min.y + max.y) / 2, z: (min.z + max.z) / 2 }));
    if (middle.z - Math.hypot(max.x - min.x, max.y - min.y, max.z - min.z) / 2 < nearest) nearest = Math.min(nearest, partInFrame(lens, entity, state)?.ahead ?? Infinity);
  }
  return nearest;
}
