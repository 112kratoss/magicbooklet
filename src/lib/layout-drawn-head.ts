/**
 * Where somebody is drawn, which is not always upright on their mark: they lean into a fight, sit,
 * crouch, or lie where they were knocked down. A framing puts the camera by it, and the report and
 * the prompt say by it what of them is in the picture, so that all three speak of the same body.
 */

import { entityHeight } from '@/vendor/blockout/engine/assets';
import type { Entity, EntityState, V3 } from '@/vendor/blockout/engine/types';

import { hasFace } from './layout-face';
import { add, bodyPoints, crownOf, fromHead, hasMannequinRig, headOf, lengthOf, mix, stagedBody, sub, times, toScene, v3, type StagedBody } from './layout-mannequin';
import { nearestSeen } from './layout-view-range';

type Staged = Pick<EntityState, 'position' | 'heading' | 'gait' | 'joints'>;

/** A head nearer than this to where a standing one is, as a share of the height, is where a standing one is. */
const STANDS_WITHIN = 0.02;
/** One farther than this from where their own is when they stand, stoop and all, is of somebody not on their feet: a guard or a run is less. */
const LOW_FROM = 0.15;
/** The way from the head to the chest is less than this far down, as a share of it, in somebody laid down: 45 degrees. */
const LAID_DOWN = -0.7;
/** How far in front of the middle of a head its eyes and mouth are, in its radius. */
const FACE_AHEAD = 0.75;

/** How tall a subject is as it is drawn, which of a plain person is over the catalogue's height: framed by that, they lose their crown. */
export const drawnHeight = ({ assetId, transform, params }: Entity): number =>
  hasMannequinRig(assetId) ? crownOf(assetId) * transform.scale : entityHeight(assetId, transform.scale, params);

export interface DrawnPerson {
  body: StagedBody;
  /** The middle of the head. */
  head: V3;
  headRadius: number;
  /** How high above the ground the middle of the head is when they stand. */
  standsAt: number;
  /** Which way their body goes from the head, and which way the face looks. */
  down: V3;
  ahead: V3;
  /** Between the eyes and the mouth, of somebody who has them: from a side that is well in front of the middle of the head. */
  face: V3 | null;
  /** From between the feet to the crown: the line somebody who stands is measured along, as this one is drawn. */
  feet: V3;
  crown: V3;
  /** The head is where a standing one is. */
  stands: boolean;
  /** They are not on their feet: they sit, crouch, kneel or lie, or are on the way down. */
  low: boolean;
  /** Their back is nearer to the ground than to upright. */
  laidDown: boolean;
}

/** Where the head of each kind of person is when they stand, stoop and all, in its body frame. */
const onFoot = new Map<string, V3>();
function headOnFoot(assetId: string, rig: StagedBody['rig']): V3 {
  if (!onFoot.has(assetId)) onFoot.set(assetId, bodyPoints(rig, {}).head);
  return onFoot.get(assetId)!;
}

/** Null for what has no skeleton to go by: a thing, an animal. */
export function drawnPerson(entity: Entity, state: Staged): DrawnPerson | null {
  if (!hasMannequinRig(entity.assetId)) return null;
  const body = stagedBody(entity, state);
  const height = drawnHeight(entity);
  const headRadius = body.rig.headR * body.stand.scale;
  const points = bodyPoints(body.rig, body.joints);
  const head = toScene(body.stand, points.head);
  const standsAt = height - headRadius;
  const off = lengthOf(sub(head, { ...state.position, y: state.position.y + standsAt }));
  const ownOff = lengthOf(sub(head, toScene({ ...body.stand, ...state.position }, headOnFoot(entity.assetId, body.rig))));
  const toChest = sub(toScene(body.stand, points.chest), head);
  const down = times(toChest, 1 / Math.max(1e-6, lengthOf(toChest)));
  /** How much of the way the face looks is along an axis of the scene. */
  const looks = (along: V3): number => -fromHead(body, add(head, times(along, body.stand.scale))).z;
  const ahead = { x: looks(v3(1, 0, 0)), y: looks(v3(0, 1, 0)), z: looks(v3(0, 0, 1)) };
  const feet = toScene(body.stand, mix(points.foot.L, points.foot.R, 0.5));
  return {
    body,
    head,
    headRadius,
    standsAt,
    down,
    ahead,
    face: hasFace(entity.assetId) ? add(head, times(ahead, FACE_AHEAD * headRadius)) : null,
    // A gait folds the legs and the skeleton does not: those of somebody who sits would go through the floor.
    feet: { ...feet, y: Math.max(feet.y, state.position.y) },
    crown: add(head, times(down, -headRadius)),
    stands: off <= STANDS_WITHIN * height,
    low: ownOff > LOW_FROM * height,
    laidDown: down.y > LAID_DOWN,
  };
}

/** Whether a camera at `place` is in somebody's head or trunk: beside a face, however near, it is not. */
export function isInsidePerson(entity: Entity, state: Staged, place: V3): boolean {
  const { position } = state;
  // Nobody reaches farther than this from their mark, and most cameras are farther.
  if (Math.hypot(place.x - position.x, place.y - position.y, place.z - position.z) > 2 * drawnHeight(entity)) return false;
  const body = stagedBody(entity, state);
  const { rig, stand } = body;
  // What a lens is this near to it cuts open: the drawing's own nearest plane.
  const cut = nearestSeen(entity);
  const head = headOf(body);
  if (lengthOf(sub(place, head)) < rig.headR * stand.scale + cut) return true;
  const { pelvis, shoulder } = bodyPoints(rig, body.joints);
  const from = toScene(stand, pelvis);
  const along = sub(toScene(stand, mix(shoulder.L, shoulder.R, 0.5)), from);
  const to = sub(place, from);
  const share = Math.min(1, Math.max(0, (to.x * along.x + to.y * along.y + to.z * along.z) / Math.max(1e-6, lengthOf(along) ** 2)));
  return lengthOf(sub(to, times(along, share))) < (rig.bodyW / 2) * stand.scale + cut;
}
