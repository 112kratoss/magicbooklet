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
  it('names Magic Booklet and the model, beside the app icon, for a creation made here', () => {
    expect(madeWithBadge({ sourceTool: 'Magic Booklet', sourceToolSlug: 'magicbooklet' }, 'Kling 2.5')).toEqual({
      tool: { slug: 'magicbooklet', label: 'Magic Booklet' },
      platform: 'Magic Booklet',
      model: 'Kling 2.5',
      accessibilityLabel: 'Made with Kling 2.5 in Magic Booklet',
      app: true,
    });
    // Made here and then taken through another tool: the app's row still speaks for it.
    expect(madeWithBadge({
      sourceTools: [
        { toolLabel: 'Adobe Lightroom', toolSlug: 'adobe-lightroom' },
        { toolLabel: 'Magic Booklet', toolSlug: 'magicbooklet' },
      ],
    }, 'Kling 2.5')).toMatchObject({ app: true, platform: 'Magic Booklet', model: 'Kling 2.5' });
    // No model the catalog knows: our name alone, never a slug.
    expect(madeWithBadge({ sourceToolSlug: 'magicbooklet' }, null)).toEqual({
      tool: { slug: 'magicbooklet', label: 'Magic Booklet' },
      platform: 'Magic Booklet',
      model: null,
      accessibilityLabel: 'Made with Magic Booklet',
      app: true,
    });
    // The model the composer's own row named, where the catalog has none.
    expect(madeWithBadge({ sourceTools: [{ toolLabel: 'Magic Booklet', toolSlug: 'magicbooklet', modelLabel: 'Seedance 2 Mini' }] }, null))
      .toMatchObject({ platform: 'Magic Booklet', model: 'Seedance 2 Mini' });
  });

  // A project's shots, and a post of several creations, can each have a model of their own: the card
  // said "GPT Image 2.6" for a film that was mostly another's (simulator, 2026-12-23).
  it('says how many more models a post was made with here', () => {
    const made = (...models: (string | null)[]) => ({ sourceTools: models.map((modelLabel) => ({ toolLabel: 'magicbooklet', toolSlug: 'magicbooklet', modelLabel })) });
    expect(madeWithBadge(made('GPT Image 2.6', 'Kling 4.5 Preview'), null)).toMatchObject({
      platform: 'Magic Booklet',
      model: 'GPT Image 2.6 +1',
      accessibilityLabel: 'Made with GPT Image 2.6 and 1 more model in Magic Booklet',
    });
    expect(madeWithBadge(made('A', 'B', 'C'), null)).toMatchObject({ model: 'A +2', accessibilityLabel: 'Made with A and 2 more models in Magic Booklet' });
    // One model twice, a row that names none, and another tool's model add nothing.
    expect(madeWithBadge(made('A', 'A', null), null)).toMatchObject({ model: 'A' });
    expect(madeWithBadge({ sourceTools: [...made('A').sourceTools, { toolLabel: 'Runway', toolSlug: 'runway', modelLabel: 'Gen-4.5' }] }, null)).toMatchObject({ model: 'A' });
  });

  it('names the platform and the model it was made with elsewhere', () => {
    expect(madeWithBadge({ sourceTools: [{ toolLabel: 'Runway', toolSlug: 'runway', modelLabel: 'Gen-4.5' }] }, null)).toMatchObject({
      platform: 'Runway',
      model: 'Gen-4.5',
      accessibilityLabel: 'Made with Runway, Gen-4.5',
      app: false,
    });
    expect(madeWithBadge({ sourceTool: 'Krea', sourceToolSlug: 'krea' }, null)).toMatchObject({ platform: 'Krea', model: null, app: false });
  });

  it('draws nothing for a post that names neither', () => {
    expect(madeWithBadge({}, null)).toBeNull();
  });

  // Review of PR 1112: a post naming no tool is ours only when it carries a
  // creation, never because its model is one the catalog knows.
  it('credits Magic Booklet to a post with no tool only when it carries a creation', () => {
    expect(madeWithBadge({ generationId: null }, 'Kling 2.5')).toBeNull();
    expect(madeWithBadge({ generationId: 'gen-1' }, 'Kling 2.5')).toMatchObject({
      platform: 'Magic Booklet',
      model: 'Kling 2.5',
      app: true,
    });
    // A creation whose model the catalog no longer lists: our name alone.
    expect(madeWithBadge({ generationId: 'gen-1' }, null)).toMatchObject({
      platform: 'Magic Booklet',
      model: null,
      accessibilityLabel: 'Made with Magic Booklet',
      app: true,
    });
  });
});
