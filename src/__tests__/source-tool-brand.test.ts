import { describe, expect, it } from 'vitest';

import { FALLBACK_SOURCE_TOOLS } from '@/lib/source-tools';
import {
  FALLBACK_TILE_FILLS,
  MIN_TILE_CONTRAST,
  brandedSourceToolSlugs,
  contrastRatio,
  inkFor,
  knownSourceToolSlug,
  madeWithBadge,
  modelMakerSlug,
  sourceToolBrand,
} from '../../ugc-mobile/lib/source-tool-brand/source-tool-brand';

// The Made With tiles both clients draw beside a platform's name (owner, 2026-12-17:
// "for easier identification can we add some logo or something beside the name").
describe('source tool brand tiles', () => {
  it('gives every platform of the code catalog a tile of its own, never the hashed stand-in', () => {
    const branded = new Set(brandedSourceToolSlugs());
    const missing = FALLBACK_SOURCE_TOOLS.map((tool) => tool.slug).filter((slug) => !branded.has(slug));
    expect(missing).toEqual([]);
  });

  it('reads every tile at the body contrast floor, its own ink included', () => {
    const failing = brandedSourceToolSlugs().flatMap((slug) => {
      const brand = sourceToolBrand({ slug });
      if (brand.kind !== 'monogram') return [];
      const ratio = contrastRatio(brand.fill, brand.ink);
      return ratio >= MIN_TILE_CONTRAST ? [] : [`${slug} ${brand.ink} on ${brand.fill}: ${ratio.toFixed(2)}`];
    });
    expect(failing).toEqual([]);
  });

  it('reads every stand-in tile for an unknown tool at the same floor', () => {
    const failing = FALLBACK_TILE_FILLS.filter((fill) => contrastRatio(fill, inkFor(fill)) < MIN_TILE_CONTRAST);
    expect(failing).toEqual([]);
  });

  it('picks white letters wherever white reads, and near-black otherwise', () => {
    expect(inkFor('#0F0F0F')).toBe('#FFFFFF');
    expect(inkFor('#D50C00')).toBe('#FFFFFF');
    // A bright red carries white at only 4.09:1, so it takes the dark letters.
    expect(inkFor('#FA0F00')).toBe('#111111');
    expect(inkFor('#FFD43B')).toBe('#111111');
  });

  it("draws the app's own icon for a creation made here, by slug or by name", () => {
    expect(sourceToolBrand({ slug: 'magicbooklet' }).kind).toBe('app');
    expect(sourceToolBrand({ label: 'Magic Booklet' }).kind).toBe('app');
  });

  it('knows a platform by its aliases and its name, whatever its case and spacing', () => {
    expect(knownSourceToolSlug({ label: 'midjourney' })).toBe('midjourney');
    expect(knownSourceToolSlug({ label: '  Mid Journey ' })).toBe('midjourney');
    expect(knownSourceToolSlug({ label: 'Photoshop' })).toBe('adobe-photoshop');
    expect(knownSourceToolSlug({ label: 'A tool nobody has heard of' })).toBeNull();
    // A common word alone is a creator's own tool, not another company's.
    for (const word of ['Flow', 'Ray', 'Express', 'Vibes']) expect(knownSourceToolSlug({ label: word })).toBeNull();
    expect(knownSourceToolSlug({ label: 'Google Flow' })).toBe('google-gemini-flow');
    expect(knownSourceToolSlug({ label: 'Adobe Express' })).toBe('adobe-express');
  });

  it('gives an unknown tool a steady tile from its initials', () => {
    const first = sourceToolBrand({ label: 'Foo Bar Studio' });
    const again = sourceToolBrand({ label: 'Foo Bar Studio' });
    expect(first).toEqual(again);
    expect(first).toMatchObject({ kind: 'monogram', letters: 'FB' });
  });
});

describe('madeWithBadge', () => {
  it('names the model, beside the app icon, for a creation made here', () => {
    expect(madeWithBadge({ sourceTool: 'Magic Booklet', sourceToolSlug: 'magicbooklet' }, 'Kling 2.5', 'kling-2.5')).toEqual({
      tool: { slug: 'kling', label: 'Kling 2.5' },
      text: 'Kling 2.5',
      accessibilityLabel: 'Made with Kling 2.5 in Magic Booklet',
      app: true,
    });
    // Made here and then taken through another tool: the app's row still speaks for it.
    expect(madeWithBadge({
      sourceTools: [
        { toolLabel: 'Adobe Lightroom', toolSlug: 'adobe-lightroom' },
        { toolLabel: 'Magic Booklet', toolSlug: 'magicbooklet' },
      ],
    }, 'Kling 2.5')).toMatchObject({ app: true, text: 'Kling 2.5' });
    // No model the catalog knows: no badge, never a slug.
    expect(madeWithBadge({ sourceToolSlug: 'magicbooklet' }, null)).toBeNull();
  });

  it("draws the model maker's tile for a creation made here, and the app's icon where the maker is not known", () => {
    expect(madeWithBadge({}, 'Nano Banana 3', 'nano-banana-3')?.tool.slug).toBe('google-gemini-flow');
    expect(madeWithBadge({}, 'GPT Image 2', 'gpt-image-2')?.tool.slug).toBe('openai-chatgpt');
    // By its name, where only the composer's model row names it.
    expect(madeWithBadge({ sourceTools: [{ toolLabel: 'Magic Booklet', toolSlug: 'magicbooklet', modelLabel: 'Seedance 2 Mini' }] }, null)?.tool.slug)
      .toBe('seedance');
    expect(madeWithBadge({}, 'Z-Image', 'z-image')?.tool).toEqual({ slug: 'magicbooklet', label: 'Magic Booklet' });
  });

  it('knows a model by the start of its id or its name', () => {
    expect(modelMakerSlug('kling-4.5-preview')).toBe('kling');
    expect(modelMakerSlug('Kling 4.5 Preview')).toBe('kling');
    expect(modelMakerSlug('seedream-5-pro')).toBe('dreamina');
    expect(modelMakerSlug('FLUX.2 Pro')).toBe('black-forest-labs');
    expect(modelMakerSlug('happywan')).toBeNull();
    expect(modelMakerSlug(null)).toBeNull();
  });

  it('names the platform and the model it was made with elsewhere', () => {
    expect(madeWithBadge({ sourceTools: [{ toolLabel: 'Runway', toolSlug: 'runway', modelLabel: 'Gen-4.5' }] }, null)).toMatchObject({
      text: 'Runway · Gen-4.5',
      accessibilityLabel: 'Made with Runway, Gen-4.5',
      app: false,
    });
    expect(madeWithBadge({ sourceTool: 'Krea', sourceToolSlug: 'krea' }, null)).toMatchObject({ text: 'Krea', app: false });
  });

  it('draws nothing for a post that names neither', () => {
    expect(madeWithBadge({}, null)).toBeNull();
  });
});
