import { assetSpec } from '@/vendor/blockout/engine/assets';
import type { Entity } from '@/vendor/blockout/engine/types';

import { DRAWN_M } from './layout-handoff-frame';

const SEAT_PROPS = new Set(['prop.bench', 'prop.hammock']);

/** Something a person sits or lies on: the furniture, and the props that are seats. */
export const isSeat = (entity: Pick<Entity, 'assetId'>): boolean => assetSpec(entity.assetId).category === 'furniture' || SEAT_PROPS.has(entity.assetId);

const SAT_ON = new Set([...SEAT_PROPS, ...['bed', 'couch', 'armchair', 'chair', 'stool', 'officeChair', 'toilet', 'bathtub', 'hospitalBed', 'wheelchair', 'crib'].map((name) => `furniture.${name}`)]);

/** What a person is on when they sit or lie at its place: not a rug, a desk or a lamp, beside which they are on the floor. */
export const isSatOn = (assetId: string): boolean => SAT_ON.has(assetId);

/** This near the middle of a seat, at its own size, somebody is on it, metres. */
const ON_A_SEAT_M = 0.6;

/** Whether who sits or lies at a place is on a seat: near its middle, or at the end of a couch, a bench or a bed. Beside it they are on the floor. */
export function isOnSeat({ assetId, transform: { position, rotationY, scale } }: Pick<Entity, 'assetId' | 'transform'>, at: { x: number; z: number }): boolean {
  if (!isSatOn(assetId)) return false;
  const [x, z] = [at.x - position.x, at.z - position.z];
  if (Math.hypot(x, z) <= Math.min(assetSpec(assetId).footprint, ON_A_SEAT_M) * scale) return true;
  const [across, along] = DRAWN_M[assetId] ?? [0, 0];
  const [cos, sin] = [Math.cos(rotationY), Math.sin(rotationY)];
  return Math.abs(x * cos - z * sin) < across * scale && Math.abs(x * sin + z * cos) < along * scale;
}
