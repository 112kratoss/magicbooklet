// What the Stage step offers to put in a scene: the engine's catalogue, in the groups a creator
// looks in, searched by name. Pure, so the list a search gives is tested without a page.
import { ASSET_CATALOG, type AssetSpec } from '@/vendor/blockout/engine/assets';

export const LAYOUT_LIBRARY_GROUPS = ['people', 'animals', 'vehicles', 'furniture', 'props', 'shapes', 'sets'] as const;
export type LayoutLibraryGroup = (typeof LAYOUT_LIBRARY_GROUPS)[number];

/** A set is not placed: a scene has one, and choosing another replaces it. */
export function libraryGroupOf(asset: Pick<AssetSpec, 'category'>): LayoutLibraryGroup | null {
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

/** A group's assets whose name holds every word of the search, in the catalogue's order. */
export function libraryItems(group: LayoutLibraryGroup, search: string): LayoutLibraryItem[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  return ASSET_CATALOG.filter((asset) => libraryGroupOf(asset) === group)
    .filter((asset) => {
      const name = asset.name.toLowerCase();
      return words.every((word) => name.includes(word));
    })
    .map((asset) => ({ assetId: asset.id, name: asset.name }));
}
