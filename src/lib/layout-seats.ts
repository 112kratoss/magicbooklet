import { assetSpec } from '@/vendor/blockout/engine/assets';
import type { Entity } from '@/vendor/blockout/engine/types';

const SEAT_PROPS = new Set(['prop.bench', 'prop.hammock']);

/** Something a person sits or lies on: the furniture, and the props that are seats. */
export const isSeat = (entity: Pick<Entity, 'assetId'>): boolean => assetSpec(entity.assetId).category === 'furniture' || SEAT_PROPS.has(entity.assetId);

const SAT_ON = new Set([...SEAT_PROPS, ...['bed', 'couch', 'armchair', 'chair', 'stool', 'officeChair', 'toilet', 'bathtub', 'hospitalBed', 'wheelchair', 'crib'].map((name) => `furniture.${name}`)]);

/** What a person is on when they sit or lie at its place: not a rug, a desk or a lamp, beside which they are on the floor. */
export const isSatOn = (assetId: string): boolean => SAT_ON.has(assetId);
