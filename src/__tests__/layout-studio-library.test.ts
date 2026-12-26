// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { LAYOUT_RETIRED_ASSETS } from '@/lib/layout-creatures';
import { LAYOUT_ASSET_IDS, LAYOUT_KIT_IDS } from '@/lib/layout-doc-limits';
import { EFFECT_KINDS } from '@/lib/layout-effects';
import { libraryEffect } from '@/lib/layout-studio-effects';
import { LAYOUT_LIBRARY_GROUPS, libraryItems } from '@/lib/layout-studio-library';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';

describe("the layout studio's library", () => {
  it('offers every asset of the engine once, the sets in a group of their own', () => {
    const all = LAYOUT_LIBRARY_GROUPS.filter((group) => group !== 'effects').flatMap((group) => libraryItems(group, '').map((item) => item.assetId));
    expect(new Set(all).size).toBe(all.length);
    // A built thing is made part by part, and two early stand-ins and two houses have better ones in their place.
    expect(new Set([...all, 'prim.object', ...Object.keys(LAYOUT_RETIRED_ASSETS)])).toEqual(new Set(LAYOUT_ASSET_IDS));
    for (const instead of Object.values(LAYOUT_RETIRED_ASSETS)) expect(all).toContain(instead);
    expect(new Set(libraryItems('sets', '').map((item) => item.assetId))).toEqual(new Set([...LAYOUT_KIT_IDS].filter((id) => !Object.hasOwn(LAYOUT_RETIRED_ASSETS, id))));
    expect(libraryItems('sets', 'house interior').map((item) => item.name)).toEqual(['Home, furnished']);
    expect(libraryItems('people', '').map((item) => item.name)).toEqual(['Man', 'Woman', 'Child', 'Elderly person', 'Actor with a face', 'Crowd']);
  });

  it('searches a group by every word, whatever the case', () => {
    expect(libraryItems('people', 'ELDER person').map((item) => item.assetId)).toEqual(['person.elderly']);
    expect(libraryItems('people', 'sedan')).toEqual([]);
    expect(libraryItems('animals', 'tiger').map((item) => item.name)).toEqual(['Big cat']);
    expect(libraryItems('vehicles', '  ').length).toBe(libraryItems('vehicles', '').length);
  });

  it('offers every effect under an id of its own, which no asset has', () => {
    const effects = libraryItems('effects', '');
    expect(effects.map((item) => item.name)).toEqual(EFFECT_KINDS.map((kind) => kind.name));
    for (const { assetId } of effects) {
      expect(LAYOUT_ASSET_IDS.has(assetId)).toBe(false);
      expect(libraryEffect(assetId)?.name).toBeTruthy();
    }
    expect(libraryItems('effects', 'smo').map((item) => item.assetId)).toEqual(['effect.smoke']);
    expect(libraryEffect('person.man')).toBeNull();
  });

  it('has a name for every group', () => {
    for (const group of LAYOUT_LIBRARY_GROUPS) expect(LAYOUT_STUDIO_WORDS.library.groups[group]).toBeTruthy();
  });
});
