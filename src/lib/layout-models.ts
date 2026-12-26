// The one place the viewport asks for what Magic Booklet draws itself: shapes, built things, creatures,
// vehicles, crowds, stages and the home. Null means the viewport's own code draws it. Imports three.js through what it calls, so
// only the vendored viewport may import this (layout-studio-lazy-boundary.test.ts).
import { assetSpec } from '@/vendor/blockout/engine/assets';
import type { Entity } from '@/vendor/blockout/engine/types';
import type { BuiltAsset } from '@/vendor/blockout/viewport/builders';

import { buildCrowd } from './layout-crowd-models';
import { buildCreature } from './layout-creature-models';
import { buildHome } from './layout-home-models';
import { buildLayoutShape } from './layout-shape-models';
import { buildStage } from './layout-stage-models';
import { buildVehicle } from './layout-vehicle-models';

export function buildLayoutModel(assetId: string, params: Entity['params'], parts?: Entity['parts'], scenePeople?: number): BuiltAsset | null {
  const { height } = assetSpec(assetId);
  return buildLayoutShape(assetId, params, parts) ?? buildCreature(assetId, height) ?? buildVehicle(assetId, height) ?? buildCrowd(assetId, params, scenePeople) ?? buildStage(assetId, params) ?? buildHome(assetId);
}

export { carrySetOn } from './layout-onward-models';
