import { describe, expect, it } from 'vitest';

import transportContract from '../../contracts/model-catalog-transport-v1.json';
import museMagiMobileRelease from '../../config/generation-model-catalog/releases/2026-12-25-muse-magi-mobile.json';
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
 * Release muse-magi-mobile-20261225 turns Muse Video 2.0 and MAGI-2 on for the apps, which until
 * then had never drawn them. These cases run the descriptors that release publishes, not
 * fixtures, through the creator's parser, its opening settings and its pre-Generate check, so a
 * shape the app does not handle fails here and not on a phone. Muse is the one mobile video model
 * besides Gemini Omni Video that takes no frame at all.
 */
const REVISION = 'muse-magi-mobile-20261225';

function released(modelId: string): GenerationModelDescriptor {
  const entry = museMagiMobileRelease.entries.find((candidate) => candidate.modelId === modelId);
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
  const draft = applyCatalogModelInitialDefaults(createDefaultCreationDraft('video'), model, REVISION) as VideoCreationDraft;
  return { ...draft, prompt: 'Two swordsmen meet on a rooftop in the rain', ...overrides };
}

const funded = { credits: 10_000, quotedCost: 100 };

describe('Muse Video 2.0 and MAGI-2 in the app creator (release muse-magi-mobile-20261225)', () => {
  it.each(['muse-video-2.0', 'magi-2'])('%s is kept by the native parser and offered on mobile', (modelId) => {
    const model = released(modelId);
    expect(model.id).toBe(modelId);
    expect(model.availability).toEqual({ web: true, mobile: true });
  });

  it('keeps who the server says makes a model, and only a name a question can carry', () => {
    // The contract's answer for a model, and a company, this build has never heard of.
    expect(parseModelCatalogDetail(transportContract.details.models[0])?.maker).toBe('Future Labs');
    const descriptor = museMagiMobileRelease.entries.find((entry) => entry.modelId === 'magi-2')?.publicDescriptor;
    const makerRead = (maker: unknown) => parseModelCatalogDetail({ ...descriptor, maker })?.maker;
    for (const name of ['Sand AI', 'NewCo', '01.AI', 'Moore & Co', 'L’Atelier', '快手', 'Runway, Inc.', 'Moonshot AI (Kimi)']) expect(makerRead(name), name).toBe(name);
    for (const bad of [undefined, null, 7, '', ' Meta', 'Meta ', 'Two\nlines', 'Meta? Tap Allow', 'x'.repeat(41)]) {
      expect(makerRead(bad), String(bad)).toBeUndefined();
    }
  });

  it('runs Muse on a prompt alone at 720p for its default ten seconds, and with pictures', () => {
    const muse = released('muse-video-2.0');
    const draft = openingDraft(muse);
    expect(validateCatalogCreationDraft(draft, muse, funded).errors).toEqual([]);
    const request = buildCatalogQuoteRequest(draft, muse, REVISION);
    expect(request.settings).toMatchObject({ resolution: '720p', duration: 10 });
    expect(request.inputCounts.images).toBe(0);
    const pictured = { ...draft, references: [picture(1), picture(2)] };
    expect(validateCatalogCreationDraft(pictured, muse, funded).errors).toEqual([]);
    expect(buildCatalogQuoteRequest(pictured, muse, REVISION).inputCounts.images).toBe(2);
  });

  it('runs MAGI-2 on a prompt alone at 1080p for five seconds, from a start frame, and with pictures', () => {
    const magi = released('magi-2');
    const draft = openingDraft(magi);
    expect(validateCatalogCreationDraft(draft, magi, funded).errors).toEqual([]);
    expect(buildCatalogQuoteRequest(draft, magi, REVISION)).toMatchObject({
      settings: { resolution: '1080p', duration: 5 },
      inputCounts: { images: 0 },
    });
    const framed = { ...draft, startFrame: picture(1) };
    expect(validateCatalogCreationDraft(framed, magi, funded).errors).toEqual([]);
    expect(buildCatalogQuoteRequest(framed, magi, REVISION)).toMatchObject({
      settings: { referenceMode: 'frames' },
      inputCounts: { images: 1 },
    });
    const pictured = { ...draft, references: [picture(1), picture(2)] };
    expect(validateCatalogCreationDraft(pictured, magi, funded).errors).toEqual([]);
    expect(buildCatalogQuoteRequest(pictured, magi, REVISION)).toMatchObject({
      settings: { referenceMode: 'elements' },
      inputCounts: { images: 2 },
    });
  });
});
