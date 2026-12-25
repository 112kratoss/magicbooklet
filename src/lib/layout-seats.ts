import { assetSpec } from '@/vendor/blockout/engine/assets';
import type { Entity } from '@/vendor/blockout/engine/types';

const SEAT_PROPS = new Set(['prop.bench', 'prop.hammock']);

/** Something a person sits or lies on: the furniture, and the props that are seats. */
export const isSeat = (entity: Pick<Entity, 'assetId'>): boolean => assetSpec(entity.assetId).category === 'furniture' || SEAT_PROPS.has(entity.assetId);
