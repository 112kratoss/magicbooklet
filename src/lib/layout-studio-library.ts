// What the Stage step offers to put in a scene: the engine's catalogue, in the groups a creator
// looks in, searched by name. Pure, so the list a search gives is tested without a page.
import { ASSET_CATALOG, type AssetSpec } from '@/vendor/blockout/engine/assets';

import { EFFECT_KINDS } from './layout-effects';
import { LAYOUT_RETIRED_ASSETS } from './layout-creatures';
import { LAYOUT_BUILT_ASSET_ID } from './layout-entity-size';
import { effectLibraryId } from './layout-studio-effects';

export const LAYOUT_LIBRARY_GROUPS = ['people', 'animals', 'vehicles', 'furniture', 'props', 'shapes', 'sets', 'effects'] as const;
export type LayoutLibraryGroup = (typeof LAYOUT_LIBRARY_GROUPS)[number];

/** Other words an asset is looked for by. */
export const LAYOUT_ASSET_ALIASES: Readonly<Record<string, string>> = {
  'crowd.people': 'audience army fans spectators group people soldiers queue',
  'animal.wolf': 'fox coyote hound',
  'animal.bigCat': 'lion tiger panther leopard',
  'animal.elephant': 'mammoth',
  'animal.beast': 'monster creature bear kaiju',
  'animal.giant': 'monster titan troll ogre',
  'animal.dragon': 'monster creature wyvern',
  'env.home': 'house interior apartment flat living room dining room kitchen bedroom bathroom rooms',
  'vehicle.fighterJet': 'plane aircraft',
  'vehicle.helicopter': 'chopper aircraft',
  'vehicle.speedboat': 'motorboat',
  'vehicle.ship': 'boat vessel freighter',
};

/** A set is not placed: a scene has one, and choosing another replaces it. A built thing is made, and is in no group. */
export function libraryGroupOf(asset: Pick<AssetSpec, 'id' | 'category'>): LayoutLibraryGroup | null {
  if (asset.id === LAYOUT_BUILT_ASSET_ID || Object.hasOwn(LAYOUT_RETIRED_ASSETS, asset.id)) return null;
  switch (asset.category) {
    case 'environment':
      return 'sets';
    case 'primitives':
      return 'shapes';
    case 'people':
    case 'animals':
    case 'vehicles':
    case 'furniture':
    case 'props':
      return asset.category;
    default:
      return null;
  }
}

export interface LayoutLibraryItem {
  assetId: string;
  name: string;
}

/** A group's assets whose name, or another word for it, holds every word of the search, in the catalogue's order. */
export function libraryItems(group: LayoutLibraryGroup, search: string): LayoutLibraryItem[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const offered =
    group === 'effects'
      ? EFFECT_KINDS.map((kind) => ({ assetId: effectLibraryId(kind.id), name: kind.name, also: '' }))
      : ASSET_CATALOG.filter((asset) => libraryGroupOf(asset) === group).map((asset) => ({ assetId: asset.id, name: asset.name, also: LAYOUT_ASSET_ALIASES[asset.id] ?? '' }));
  return offered
    .filter((item) => {
      const name = `${item.name} ${item.also}`.toLowerCase();
      return words.every((word) => name.includes(word));
    })
    .map(({ assetId, name }) => ({ assetId, name }));
}
