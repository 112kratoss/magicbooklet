// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { LAYOUT_ASSET_IDS, LAYOUT_KIT_IDS } from '@/lib/layout-doc-limits';
import { LAYOUT_LIBRARY_GROUPS, libraryItems } from '@/lib/layout-studio-library';
import { LAYOUT_STUDIO_WORDS } from '@/lib/layout-studio-words';

describe("the layout studio's library", () => {
  it('offers every asset of the engine once, the sets in a group of their own', () => {
    const all = LAYOUT_LIBRARY_GROUPS.flatMap((group) => libraryItems(group, '').map((item) => item.assetId));
    expect(new Set(all).size).toBe(all.length);
    expect(new Set(all)).toEqual(new Set(LAYOUT_ASSET_IDS));
    expect(new Set(libraryItems('sets', '').map((item) => item.assetId))).toEqual(new Set(LAYOUT_KIT_IDS));
    expect(libraryItems('people', '').map((item) => item.name)).toEqual(['Man', 'Woman', 'Child', 'Elderly person', 'Actor with a face']);
  });

  it('searches a group by every word, whatever the case', () => {
    expect(libraryItems('people', 'ELDER person').map((item) => item.assetId)).toEqual(['person.elderly']);
    expect(libraryItems('people', 'sedan')).toEqual([]);
    expect(libraryItems('vehicles', '  ').length).toBe(libraryItems('vehicles', '').length);
  });

  it('has a name for every group', () => {
    for (const group of LAYOUT_LIBRARY_GROUPS) expect(LAYOUT_STUDIO_WORDS.library.groups[group]).toBeTruthy();
  });
});
