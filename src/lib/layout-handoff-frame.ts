/**
 * What is in a picture, by how large each thing is drawn: the share of the picture that it takes, how
 * near the nearest of it all is, and whether the camera is inside one of them. A footprint is the
 * room a thing is given among others, and is for some twice what is drawn.
 */

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import type { Entity, EntityState, V3 } from '@/vendor/blockout/engine/types';

import { faceInFrame, type Projector } from './layout-shot-report';

/** Half of how wide each is drawn, and half of how long, the way it faces, metres. A test measures the models. */
export const DRAWN_M: Readonly<Record<string, readonly [number, number]>> = {
  'animal.dog': [0.17, 0.7], 'animal.cat': [0.08, 0.32], 'animal.horse': [0.46, 1.91], 'animal.bird': [0.23, 0.12],
  'vehicle.sedan': [0.93, 2.3], 'vehicle.suv': [0.98, 2.4], 'vehicle.pickup': [0.98, 2.65], 'vehicle.van': [1, 2.7], 'vehicle.bus': [1.26, 6],
  'vehicle.truck': [1.25, 6.5], 'vehicle.tank': [1.7, 3.5], 'vehicle.train': [1.51, 10], 'vehicle.motorcycle': [0.28, 1.33],
  'vehicle.bicycle': [0.2, 1.11], 'vehicle.plane': [9, 10], 'vehicle.boat': [1.1, 3.45],
  'furniture.bed': [0.8, 1], 'furniture.couch': [1.1, 0.45], 'furniture.armchair': [0.48, 0.4], 'furniture.diningTable': [0.9, 0.45],
  'furniture.kitchenTable': [0.6, 0.4], 'furniture.desk': [0.7, 0.35], 'furniture.sideTable': [0.25, 0.25], 'furniture.lamp': [0.21, 0.22],
  'furniture.chair': [0.21, 0.21], 'furniture.stool': [0.18, 0.18], 'furniture.bar': [1.25, 0.35], 'furniture.counter': [1.02, 0.35],
  'furniture.shelf': [0.48, 0.25], 'furniture.tv': [0.55, 0.17], 'furniture.tableSetting': [0.45, 0.2], 'furniture.door': [0.5, 0.08],
  'furniture.window': [0.6, 0.07], 'furniture.fridge': [0.36, 0.38], 'furniture.stove': [0.36, 0.34], 'furniture.sinkCounter': [0.62, 0.32],
  'furniture.toilet': [0.2, 0.3], 'furniture.bathtub': [0.85, 0.4], 'furniture.showerStall': [0.45, 0.45], 'furniture.officeChair': [0.29, 0.3],
  'furniture.filingCabinet': [0.22, 0.32], 'furniture.whiteboard': [0.85, 0.04], 'furniture.podium': [0.3, 0.23], 'furniture.monitor': [0.3, 0.08],
  'furniture.pianoUpright': [0.75, 0.43], 'furniture.poolTable': [1.25, 0.7], 'furniture.hospitalBed': [0.45, 1.04],
  'furniture.wheelchair': [0.34, 0.45], 'furniture.crib': [0.43, 0.68], 'furniture.fireplace': [0.85, 0.35], 'furniture.chandelier': [0.35, 0.4],
  'furniture.rug': [1, 1.5], 'furniture.curtain': [0.9, 0.1], 'furniture.bookshelfFull': [0.48, 0.25], 'furniture.doorOpen': [0.5, 0.43],
  'prop.phone': [0.04, 0.01], 'prop.laptop': [0.17, 0.23], 'prop.cup': [0.04, 0.04], 'prop.mug': [0.07, 0.04], 'prop.bowl': [0.09, 0.09],
  'prop.plate': [0.13, 0.13], 'prop.bottle': [0.04, 0.04], 'prop.wineglass': [0.05, 0.05], 'prop.book': [0.08, 0.02], 'prop.newspaper': [0.15, 0.2],
  'prop.briefcase': [0.22, 0.06], 'prop.suitcase': [0.22, 0.13], 'prop.backpack': [0.15, 0.14], 'prop.umbrella': [0.04, 0.06], 'prop.hat': [0.2, 0.2],
  'prop.baseballBat': [0.03, 0.04], 'prop.sword': [0.08, 0.03], 'prop.torch': [0.04, 0.04], 'prop.candle': [0.05, 0.05], 'prop.lantern': [0.07, 0.07],
  'prop.pictureFrame': [0.16, 0.01], 'prop.poster': [0.3, 0.01], 'prop.mirror': [0.35, 0.03], 'prop.clock': [0.22, 0.03], 'prop.ball': [0.11, 0.11],
  'prop.balloon': [0.13, 0.13], 'prop.microphone': [0.12, 0.16], 'prop.guitar': [0.18, 0.07], 'prop.camera': [0.11, 0.14], 'prop.tripod': [0.33, 0.47],
  'prop.tree': [1.18, 1.1], 'prop.bush': [0.69, 0.47], 'prop.rock': [0.88, 0.89], 'prop.streetlightSingle': [0.17, 0.71],
  'prop.trafficLight': [0.14, 0.2], 'prop.stopSign': [0.3, 0.04], 'prop.fireHydrant': [0.18, 0.16], 'prop.mailbox': [0.13, 0.22],
  'prop.trashcan': [0.25, 0.26], 'prop.dumpster': [1.02, 0.68], 'prop.trafficCone': [0.15, 0.15], 'prop.barrier': [1, 0.4], 'prop.fence': [0.6, 0.05],
  'prop.bench': [0.8, 0.22], 'prop.phoneBooth': [0.55, 0.55], 'prop.atm': [0.3, 0.28], 'prop.vendingMachine': [0.45, 0.4],
  'prop.shoppingCart': [0.25, 0.41], 'prop.ladder': [0.28, 0.32], 'prop.scaffold': [1.04, 0.64], 'prop.crate': [0.41, 0.41],
  'prop.barrel': [0.28, 0.29], 'prop.pallet': [0.6, 0.6], 'prop.tent': [0.95, 0.81], 'prop.campfire': [0.32, 0.36], 'prop.poolWater': [1.5, 1],
  'prop.fountain': [1.1, 1.1], 'prop.flagpole': [0.25, 0.68], 'prop.helicopter': [3, 3.33], 'prop.hotTub': [0.98, 0.98], 'prop.bbqGrill': [0.54, 0.3],
  'prop.firepit': [0.51, 0.51], 'prop.poolLounger': [0.3, 0.85], 'prop.patioUmbrellaTable': [1.3, 1.3], 'prop.picnicTable': [0.8, 0.76],
  'prop.swingSet': [0.95, 0.92], 'prop.slide': [0.38, 1.24], 'prop.seesaw': [0.15, 1.59], 'prop.sandbox': [0.81, 0.81], 'prop.trampoline': [1.5, 1.5],
  'prop.kiddiePool': [0.88, 0.9], 'prop.basketballHoop': [0.6, 0.48], 'prop.soccerGoal': [1.89, 1.04], 'prop.doghouse': [0.39, 0.43],
  'prop.shed': [1.04, 0.8], 'prop.gazebo': [2.55, 2.55], 'prop.hammock': [0.3, 1.46], 'prop.lawnmower': [0.28, 0.54], 'prop.cashRegister': [0.17, 0.16],
  'prop.kiosk': [1, 0.55], 'prop.gasPump': [0.32, 0.22], 'prop.parkingMeter': [0.07, 0.06], 'prop.busShelter': [1.53, 0.7],
  'prop.slotMachine': [0.32, 0.21], 'prop.cloud': [1.98, 1.29], 'prop.squirtGun': [0.12, 0.21],
  'prim.cube': [0.5, 0.5], 'prim.cylinder': [0.5, 0.5], 'prim.ramp': [0.5, 0.5], 'prim.wall': [1.5, 0.08], 'prim.stairs': [0.6, 1],
};
/** Where people sit in a vehicle: from how far behind its middle to how far before it, metres. */
const CABIN_M: Readonly<Record<string, readonly [number, number]>> = {
  'vehicle.sedan': [-0.9, 1.4],
  'vehicle.suv': [-1.2, 1.4],
  'vehicle.pickup': [0.1, 2.2],
  'vehicle.van': [-2.7, 2.7],
  'vehicle.bus': [-6, 6],
  'vehicle.truck': [1, 6],
  'vehicle.train': [-10, 10],
  'vehicle.plane': [-10, 10],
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

/** Half its width, half its length and its height, metres. */
function drawn({ assetId, transform, params }: Entity): { across: number; along: number; low: number; tall: number } {
  const { footprint } = assetSpec(assetId);
  const [across, along] = DRAWN_M[assetId] ?? [footprint, footprint];
  const [low, top] = HANGS_M[assetId] ?? [0, null];
  return { across: across * transform.scale, along: along * transform.scale, low: low * transform.scale, tall: top === null ? entityHeight(assetId, transform.scale, params) : top * transform.scale };
}

/** Whether whoever is in something, or behind it, is seen through its middle. */
export const isOpenThrough = ({ assetId }: Entity): boolean => OPEN_THROUGH.has(assetId);

/** A place as something has it: to its right, up from what it stands on, and before it, metres. */
function placeOn({ position, heading }: Stands, place: V3): { right: number; up: number; before: number } {
  const [cos, sin] = [Math.cos(heading), Math.sin(heading)];
  const [x, z] = [place.x - position.x, place.z - position.z];
  return { right: x * cos - z * sin, up: place.y - position.y, before: -x * sin - z * cos };
}

/** Whether a place is where people sit in a vehicle. */
export function isInside(entity: Entity, state: Stands, place: V3): boolean {
  const cabin = CABIN_M[entity.assetId];
  if (!cabin) return false;
  const { scale } = entity.transform;
  const { across, tall } = drawn(entity);
  const { right, up, before } = placeOn(state, place);
  return up > tall * 0.2 && up < tall && Math.abs(right) < Math.min(across, CABIN_HALF_WIDTH_M * scale) && before > cabin[0] * scale && before < cabin[1] * scale;
}

/** Whether a place is in something or on it, or no higher over it than `over`: the eyes of who stands on it. */
export function isOn(entity: Entity, state: Stands, place: V3, over = ON_IT_M): boolean {
  const { across, along, tall } = drawn(entity);
  const { right, up, before } = placeOn(state, place);
  return up > -ON_IT_M && up < tall + over && Math.abs(right) < across + ON_IT_M && Math.abs(before) < along + ON_IT_M;
}

/** Whether a place is beside something, no further along than it reaches: of a bus it sees a side from there, and neither end. */
export function isBeside(entity: Entity, state: Stands, place: V3): boolean {
  const { across, along } = drawn(entity);
  const { right, before } = placeOn(state, place);
  return Math.abs(right) > across && Math.abs(before) < along;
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
  [1, 1],
  [1, -1],
  [-1, -1],
  [-1, 1],
] as const;

/** The part of something that is in the picture. Null where none of it is. */
export function partInFrame(lens: Projector, entity: Entity, { position, heading }: Stands): PartInFrame | null {
  const { across, along, low, tall } = drawn(entity);
  const [cos, sin] = [Math.cos(heading), Math.sin(heading)];
  const corners = [low, tall].flatMap((up) =>
    ROUND.map(([right, before]) => ({
      x: position.x + cos * across * right - sin * along * before,
      y: position.y + up,
      z: position.z - sin * across * right - cos * along * before,
    })),
  );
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
    const { across, along, low, tall } = drawn(entity);
    const middle = lens.toCamera({ ...state.position, y: state.position.y + (low + tall) / 2 });
    if (middle.z - Math.hypot(across, along, (tall - low) / 2) < nearest) nearest = Math.min(nearest, partInFrame(lens, entity, state)?.ahead ?? Infinity);
  }
  return nearest;
}
