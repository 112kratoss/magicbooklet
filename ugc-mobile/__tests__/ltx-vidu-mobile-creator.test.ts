import { describe, expect, it } from 'vitest';

import ltxViduMobileRelease from '../../config/generation-model-catalog/releases/2026-12-13-ltx-vidu-mobile.json';
import { parseModelCatalogDetail, type GenerationModelDescriptor } from '../lib/generation-model-catalog';
import {
  applyCatalogModelInitialDefaults,
  buildCatalogQuoteRequest,
  validateCatalogCreationDraft,
} from '../lib/generation-model-draft';
import {
  createDefaultCreationDraft,
  type MediaDraft,
  type VideoCreationDraft,
} from '../lib/media-creation-view-model';

/**
 * Release ltx-vidu-mobile-20261213 turns Vidu Q4 and LTX 2.5 on for the apps, which until then
 * had never drawn them. These cases run the descriptors that release publishes, not fixtures,
 * through the creator's parser, its opening settings and its pre-Generate check, so a shape the
 * app does not handle fails here and not on a phone. Vidu Q4 is the one mobile video model whose
 * References mode needs a picture; LTX opens on a prompt alone and takes an optional start frame.
 */
function released(modelId: string): GenerationModelDescriptor {
  const entry = ltxViduMobileRelease.entries.find((candidate) => candidate.modelId === modelId);
  const descriptor = parseModelCatalogDetail(entry?.publicDescriptor);
  if (!descriptor) throw new Error(`${modelId} was dropped by the native parser`);
  return descriptor;
}

function picture(index: number): MediaDraft {
  return {
    id: `picture-${index}`,
    kind: 'image',
    url: `https://cdn.example.com/picture-${index}.jpg`,
    storagePath: `generation_inputs/owner/picture-${index}.jpg`,
    fileName: `picture-${index}.jpg`,
    displayName: `Picture ${index}`,
  };
}

function openingDraft(model: GenerationModelDescriptor, overrides: Partial<VideoCreationDraft> = {}): VideoCreationDraft {
  const draft = applyCatalogModelInitialDefaults(
    createDefaultCreationDraft('video'),
    model,
    'ltx-vidu-mobile-20261213',
  ) as VideoCreationDraft;
  return { ...draft, prompt: 'A lighthouse keeper climbs the stairs at dusk', ...overrides };
}

const funded = { credits: 10_000, quotedCost: 100 };

describe('Vidu Q4 and LTX 2.5 in the app creator (release ltx-vidu-mobile-20261213)', () => {
  it.each(['vidu-q4', 'ltx-2.5-fast', 'ltx-2.5-pro'])('%s is kept by the native parser and offered on mobile', (modelId) => {
    const model = released(modelId);
    expect(model.id).toBe(modelId);
    expect(model.availability).toEqual({ web: true, mobile: true });
  });

  it('opens Vidu Q4 on its start frame, and asks for one before a run', () => {
    const vidu = released('vidu-q4');
    const draft = openingDraft(vidu);
    expect(draft.referenceMode).toBe('frames');
    expect(validateCatalogCreationDraft(draft, vidu, funded).errors).toEqual(['Start frame requires at least 1 input.']);
    const framed = { ...draft, startFrame: picture(1) };
    expect(validateCatalogCreationDraft(framed, vidu, funded).errors).toEqual([]);
    expect(buildCatalogQuoteRequest(framed, vidu, 'ltx-vidu-mobile-20261213')).toMatchObject({
      settings: { referenceMode: 'frames', resolution: '540p', duration: 5 },
      inputCounts: { images: 1 },
    });
  });

  it('runs a Vidu Q4 draft holding reference pictures in its References mode', () => {
    // A run's shape is read from what the draft holds: pictures in the references rail make it a
    // References run, so the mode that needs at least one picture never starts with none.
    const vidu = released('vidu-q4');
    const draft = { ...openingDraft(vidu), references: [picture(1), picture(2)] };
    expect(validateCatalogCreationDraft(draft, vidu, funded).errors).toEqual([]);
    expect(buildCatalogQuoteRequest(draft, vidu, 'ltx-vidu-mobile-20261213')).toMatchObject({
      settings: { referenceMode: 'elements' },
      inputCounts: { images: 2 },
    });
  });

  it.each(['ltx-2.5-fast', 'ltx-2.5-pro'])('runs %s on a prompt alone, and with a start frame', (modelId) => {
    const ltx = released(modelId);
    const draft = openingDraft(ltx);
    expect(validateCatalogCreationDraft(draft, ltx, funded).errors).toEqual([]);
    const request = buildCatalogQuoteRequest(draft, ltx, 'ltx-vidu-mobile-20261213');
    // LTX publishes its lengths as text options and no referenceMode control, as Kling 3.0,
    // Hailuo 2.3 and PixVerse V6 Max do on phones already: the run sends both as the server reads them.
    expect(request.settings).toMatchObject({ resolution: '720p', aspectRatio: '16:9', duration: '6', referenceMode: 'frames' });
    expect(request.inputCounts.images).toBe(0);
    const framed = { ...draft, startFrame: picture(1) };
    expect(validateCatalogCreationDraft(framed, ltx, funded).errors).toEqual([]);
    expect(buildCatalogQuoteRequest(framed, ltx, 'ltx-vidu-mobile-20261213').inputCounts.images).toBe(1);
  });
});
