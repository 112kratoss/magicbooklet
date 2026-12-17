import { describe, expect, it } from 'vitest';

import { MODEL_DISPLAY_NAMES } from '../lib/model-display-names';
import { brandedSourceToolSlugs, modelMakerSlug } from '../lib/source-tool-brand/source-tool-brand';

/**
 * The models whose maker has no tile yet: a creation made with one shows the
 * app's icon in Home's header. A model added to the catalog lands here or in
 * `MODEL_MAKERS` (lib/source-tool-brand/source-tool-brand.ts), never silently.
 */
const MAKER_UNKNOWN = new Set(['z-image', 'happyhorse-1.1', 'happywan', 'happywan-prime']);

describe("every catalog model shows its maker's tile in Home's header (owner, 2026-12-17)", () => {
  it('maps each model to a branded maker, or lists it as unknown', () => {
    const branded = new Set(brandedSourceToolSlugs());
    const unmapped = Object.keys(MODEL_DISPLAY_NAMES).filter((id) => !MAKER_UNKNOWN.has(id) && !modelMakerSlug(id));
    expect(unmapped).toEqual([]);
    const unbranded = Object.keys(MODEL_DISPLAY_NAMES)
      .map((id) => modelMakerSlug(id))
      .filter((slug): slug is string => slug !== null && !branded.has(slug));
    expect(unbranded).toEqual([]);
  });

  it('keeps the unknown list to models still in the catalog, and still unknown', () => {
    for (const id of MAKER_UNKNOWN) {
      expect(id in MODEL_DISPLAY_NAMES).toBe(true);
      expect(modelMakerSlug(id)).toBeNull();
    }
  });
});
