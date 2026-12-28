import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  buildGenerationModelCatalog,
  quoteGenerationModel,
  type GenerationModelQuoteInput,
} from '@/lib/generation-model-catalog';
import { buildCodeGenerationModelOperations } from '@/lib/generation-model-runtime';
import { catalogBeforeHappyWan50, operationsBeforeHappyWan50 } from './fixtures/happywan-50-pictures-2026-12-28';
import { catalogBeforeKieAdditions, operationsBeforeKieAdditions } from './fixtures/kie-additions-2026-12-26';
import { catalogBeforeReferenceHandles } from './fixtures/reference-handles-2026-12-28';

/**
 * Release 2026-12-12-kie-models: Nano Banana 3 and Kling Image 4.0 (images), HappyWan, HappyWan
 * Prime, LTX 2.5 Fast and LTX 2.5 Pro (videos) join the catalog (evidence:
 * docs/model-api-references/nano-banana-3.md, kling-4-0-image.md, happywan.md, ltx-2-5.md, read
 * 2026-12-12). Every entry must equal the code build byte for byte, since the shadow verifier
 * diffs projections, so entries are compared against buildGenerationModelCatalog and
 * buildCodeGenerationModelOperations, while provider ids, prices and each spec's catches are
 * pinned to the evidence files.
 */

interface ManifestEntry {
  modelId: string;
  kind: string;
  webEnabled: boolean;
  mobileEnabled: boolean;
  adapterKey: string;
  adapterConfig: Record<string, unknown>;
  providerModelMap: Record<string, string>;
  pricingStrategy: string;
  pricingConfig: Record<string, unknown>;
  validationStrategy: string;
  validationConfig: Record<string, unknown>;
  publicDescriptor: Record<string, unknown>;
}

interface Manifest {
  mode: string;
  release: { revision: string; basedOnRevision: string; schemaVersion: number };
  expectedModelIds: string[];
  addsModelIds?: string[];
  entries: ManifestEntry[];
}

function read(name: string): Manifest {
  return JSON.parse(fs.readFileSync(path.resolve(
    process.cwd(),
    `config/generation-model-catalog/releases/${name}`,
  ), 'utf8')) as Manifest;
}

const manifest = read('2026-12-12-kie-models.json');
const base = read('2026-11-14-kie-models.json');

const ADDED = ['nano-banana-3', 'kling-4.0-image', 'happywan', 'happywan-prime', 'ltx-2.5-fast', 'ltx-2.5-pro'];
const IMAGES = ['nano-banana-3', 'kling-4.0-image'];
const VIDEOS = ['happywan', 'happywan-prime', 'ltx-2.5-fast', 'ltx-2.5-pro'];
// Web only in this release: Lightricks was a maker the apps' AI-data question did not name yet
// (ugc-mobile/lib/ai-data-consent.ts names it from consent version 3).
const WEB_ONLY = ['ltx-2.5-fast', 'ltx-2.5-pro'];

// Newest release first: each fixture undoes the build its own release made.
const catalog = catalogBeforeKieAdditions(catalogBeforeHappyWan50(catalogBeforeReferenceHandles(buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 }))));
const mobileCatalog = catalogBeforeKieAdditions(catalogBeforeHappyWan50(catalogBeforeReferenceHandles(buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 }))));
const operations = new Map(
  operationsBeforeKieAdditions(operationsBeforeHappyWan50(buildCodeGenerationModelOperations())).map((operation) => [operation.modelId, operation]),
);

function entryFor(modelId: string): ManifestEntry {
  const entry = manifest.entries.find((candidate) => candidate.modelId === modelId);
  if (!entry) throw new Error(`no manifest entry for ${modelId}`);
  return entry;
}

function descriptor(modelId: string) {
  const found = catalog.models.find((model) => model.id === modelId);
  if (!found) throw new Error(`no descriptor for ${modelId}`);
  return found;
}

function options(modelId: string, key: string): string[] {
  const control = descriptor(modelId).controls.find((candidate) => candidate.key === key);
  return control?.type === 'choice' ? control.options.map((option) => option.value) : [];
}

function imageQuote(modelId: string, settings: Record<string, string>, images = 0): GenerationModelQuoteInput {
  return {
    kind: 'image',
    modelId,
    settings,
    inputCounts: { images, videos: 0, audios: 0 },
    inputMetadata: { slots: images > 0 ? { imageReferences: { count: images } } : {} },
    catalogRevision: catalog.revision,
  };
}

/** A video run with the slots it fills named, as both creators quote; clips carry their seconds. */
function videoQuote(
  modelId: string,
  settings: Record<string, string | number | boolean>,
  slots: {
    startFrame?: number;
    endFrame?: number;
    imageReferences?: number;
    audioReferences?: number;
    videoSeconds?: number[];
  } = {},
): GenerationModelQuoteInput {
  const { videoSeconds = [], ...counted } = slots;
  const named = Object.fromEntries(Object.entries(counted).filter(([, count]) => (count ?? 0) > 0)) as Record<string, number>;
  const audios = named.audioReferences ?? 0;
  const images = Object.entries(named)
    .filter(([key]) => key !== 'audioReferences')
    .reduce((total, [, count]) => total + count, 0);
  return {
    kind: 'video',
    modelId,
    settings,
    inputCounts: { images, videos: videoSeconds.length, audios },
    inputMetadata: {
      slots: {
        ...Object.fromEntries(Object.entries(named).map(([key, count]) => [key, { count }])),
        ...(videoSeconds.length > 0
          ? { videoReferences: { count: videoSeconds.length, durationsSeconds: videoSeconds } }
          : {}),
      },
    },
    catalogRevision: catalog.revision,
  };
}

function credits(input: GenerationModelQuoteInput): number {
  return quoteGenerationModel(input, { catalog }).costCredits;
}

/** The field errors a refused quote carries, which both creators show beside the field. */
function refusal(input: GenerationModelQuoteInput): unknown {
  try {
    quoteGenerationModel(input, { catalog });
  } catch (error) {
    return (error as { fieldErrors?: unknown }).fieldErrors;
  }
  throw new Error('the quote was not refused');
}

describe('kie-models-20261212 release', () => {
  it('chains onto the release production is running', () => {
    expect(manifest.release.revision).toBe('kie-models-20261212');
    expect(manifest.release.basedOnRevision).toBe(base.release.revision);
    expect(base.release.revision).toBe('kie-models-20261114');
    expect(manifest.release.schemaVersion).toBe(2);
    expect(manifest.mode).toBe('clone-active');
  });

  it('adds the six models and replaces no existing model', () => {
    expect(manifest.entries.map((entry) => entry.modelId).sort()).toEqual([...ADDED].sort());
    expect([...(manifest.addsModelIds ?? [])].sort()).toEqual([...ADDED].sort());
    // expectedModelIds guards the release being cloned: production's inventory.
    expect([...manifest.expectedModelIds].sort()).toEqual([...base.expectedModelIds, ...(base.addsModelIds ?? [])].sort());
    expect(manifest.expectedModelIds).toHaveLength(55);
    for (const added of ADDED) expect(manifest.expectedModelIds).not.toContain(added);
  });

  it.each(ADDED)('%s: the manifest entry is the code build', (modelId) => {
    const entry = entryFor(modelId);
    const { schemaVersion, ...publicDescriptor } = entry.publicDescriptor;
    expect(schemaVersion).toBe(2);
    // LTX 2.5 shipped web-only in this release; release ltx-vidu-mobile-20261213 turned mobile
    // on once the apps named Lightricks, so the code build differs there and only there.
    expect(publicDescriptor).toEqual(WEB_ONLY.includes(modelId)
      ? { ...descriptor(modelId), availability: { web: true, mobile: false } }
      : descriptor(modelId));
    const operation = operations.get(modelId)!;
    expect(entry.kind).toBe(IMAGES.includes(modelId) ? 'image' : 'video');
    expect(entry.adapterKey).toBe(operation.adapterKey);
    expect(entry.adapterConfig).toEqual(operation.adapterConfig);
    expect(entry.providerModelMap).toEqual(operation.providerModelMap);
    expect(entry.pricingStrategy).toBe(operation.pricingStrategy);
    expect(entry.pricingConfig).toEqual(operation.pricingConfig);
    expect(entry.validationStrategy).toBe(operation.validationStrategy);
    const { passthroughSettingKeys, ...validationConfig } = operation.validationConfig as Record<string, unknown>;
    expect(entry.validationConfig).toEqual(
      Array.isArray(passthroughSettingKeys) && passthroughSettingKeys.length > 0
        ? { ...validationConfig, passthroughSettingKeys }
        : validationConfig,
    );
  });

  it('routes each model to the provider ids its spec declares', () => {
    // Nano Banana 3 takes Nano Banana 2.1's body on the declarative adapter.
    expect(entryFor('nano-banana-3')).toMatchObject({
      adapterKey: 'kie-task-v1',
      providerModelMap: { default: 'nano-banana-3' },
    });
    expect(JSON.stringify(entryFor('nano-banana-3').adapterConfig)).toContain('"image_input"');
    // Kling Image 4.0 stays on the hand-written start, which rewrites each @name to Kie's
    // @image_N and refuses an @ that names no picture before the hold.
    expect(entryFor('kling-4.0-image')).toMatchObject({
      adapterKey: 'image-v1',
      providerModelMap: { default: 'kling-4-0/image' },
    });
    expect(entryFor('happywan').providerModelMap).toEqual({ default: 'happywan/video' });
    expect(entryFor('happywan-prime').providerModelMap).toEqual({ default: 'happywan/video-prime' });
    expect(entryFor('ltx-2.5-fast').providerModelMap).toEqual({
      default: 'ltx/2-5-fast-text-to-video',
      text: 'ltx/2-5-fast-text-to-video',
      image: 'ltx/2-5-fast-image-to-video',
    });
    expect(entryFor('ltx-2.5-pro').providerModelMap).toEqual({
      default: 'ltx/2-5-pro-text-to-video',
      text: 'ltx/2-5-pro-text-to-video',
      image: 'ltx/2-5-pro-image-to-video',
    });
    for (const modelId of VIDEOS) expect(entryFor(modelId).adapterKey, modelId).toBe('video-v1');
    for (const modelId of ADDED) {
      expect(entryFor(modelId).validationStrategy, modelId).toBe('descriptor-rules-v1');
      expect(entryFor(modelId).webEnabled, modelId).toBe(true);
    }
  });

  it('kept LTX 2.5 on the web until an app named Lightricks, and turned the rest on for mobile', () => {
    // ltx-vidu-mobile-manifest.test.ts pins the release that turned LTX on for mobile, so the
    // code's mobile build now lists all six.
    const mobileIds = mobileCatalog.models.map((model) => model.id);
    for (const modelId of ADDED) {
      const webOnly = WEB_ONLY.includes(modelId);
      expect(entryFor(modelId).mobileEnabled, modelId).toBe(!webOnly);
      expect((entryFor(modelId).publicDescriptor as { availability: unknown }).availability, modelId)
        .toEqual({ web: true, mobile: !webOnly });
      expect(mobileIds, modelId).toContain(modelId);
    }
  });

  it('stays readable by every shipped app and sorts after the models that preceded it', () => {
    for (const modelId of ADDED) {
      const kind = IMAGES.includes(modelId) ? 'image' : 'video';
      const existingSortOrders = catalog.models
        .filter((model) => model.kind === kind && manifest.expectedModelIds.includes(model.id))
        .map((model) => model.sortOrder);
      const published = entryFor(modelId).publicDescriptor as {
        minClientSchemaVersion: number;
        sortOrder: number;
        controls: Array<{ key: string; type: string }>;
        inputModes: Array<{ key: string; slots: Array<{ kind: string; role: string }> }>;
      };
      expect(published.minClientSchemaVersion, modelId).toBe(1);
      expect(published.sortOrder, modelId).toBeGreaterThan(Math.max(...existingSortOrders));
      // Existing control types, mode keys, slot kinds and roles only: both creators render
      // only what the shared lists name, and mobile's parser fails closed on anything else.
      // Clip and track slots ship already, on Wan 3.0's identical reference mode.
      for (const control of published.controls) expect(['choice', 'integer', 'boolean'], `${modelId} ${control.key}`).toContain(control.type);
      for (const mode of published.inputModes) {
        expect(['frames', 'references'], `${modelId} ${mode.key}`).toContain(mode.key);
        for (const slot of mode.slots) {
          expect(['image', 'video', 'audio'], `${modelId} ${mode.key}`).toContain(slot.kind);
          expect(['reference', 'startFrame', 'endFrame'], `${modelId} ${mode.key}`).toContain(slot.role);
        }
      }
    }
  });

  it('quotes Nano Banana 3 at 4 / 6 / 9, with fourteen references free', () => {
    // docs/model-api-references/nano-banana-3.md: Nano Banana 2.1's prices; 8K (18) left out.
    expect(options('nano-banana-3', 'resolution')).toEqual(['1K', '2K', '4K']);
    expect(options('nano-banana-3', 'outputFormat')).toEqual(['jpg', 'png']);
    expect(options('nano-banana-3', 'aspectRatio')).toEqual([
      'auto', '1:1', '1:4', '1:8', '2:3', '3:2', '3:4', '4:1', '4:3', '4:5', '5:4', '8:1', '9:16', '16:9', '21:9',
    ]);
    expect(credits(imageQuote('nano-banana-3', { aspectRatio: 'auto', resolution: '1K' }))).toBe(4);
    expect(credits(imageQuote('nano-banana-3', { aspectRatio: '1:1', resolution: '2K' }))).toBe(6);
    expect(credits(imageQuote('nano-banana-3', { aspectRatio: '16:9', resolution: '4K', outputFormat: 'png' }, 14))).toBe(9);
    expect(() => credits(imageQuote('nano-banana-3', { aspectRatio: '1:1', resolution: '1K' }, 15))).toThrow();
    expect(() => credits(imageQuote('nano-banana-3', { aspectRatio: '1:1', resolution: '8K' }))).toThrow();
  });

  it('quotes Kling Image 4.0 at 11.3 / 17 plus 0.5 for every input picture, rounded up', () => {
    // docs/model-api-references/kling-4-0-image.md: 2K and 4K only, one picture a run, no format.
    expect(options('kling-4.0-image', 'resolution')).toEqual(['2K', '4K']);
    expect(options('kling-4.0-image', 'aspectRatio')).toEqual(['auto', '1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3', '21:9']);
    expect(descriptor('kling-4.0-image').controls.map((control) => control.key)).not.toContain('outputFormat');
    expect(credits(imageQuote('kling-4.0-image', { aspectRatio: 'auto', resolution: '2K' }))).toBe(12);
    expect(credits(imageQuote('kling-4.0-image', { aspectRatio: '1:1', resolution: '4K' }))).toBe(17);
    expect(credits(imageQuote('kling-4.0-image', { aspectRatio: '16:9', resolution: '2K' }, 1))).toBe(12);
    expect(credits(imageQuote('kling-4.0-image', { aspectRatio: '16:9', resolution: '2K' }, 2))).toBe(13);
    expect(credits(imageQuote('kling-4.0-image', { aspectRatio: '4:3', resolution: '4K' }, 1))).toBe(18);
    expect(credits(imageQuote('kling-4.0-image', { aspectRatio: '21:9', resolution: '4K' }, 10))).toBe(22);
    expect(() => credits(imageQuote('kling-4.0-image', { aspectRatio: '1:1', resolution: '2K' }, 11))).toThrow();
    expect(() => credits(imageQuote('kling-4.0-image', { aspectRatio: '1:1', resolution: '1K' }))).toThrow();
  });

  it('quotes HappyWan at 10 / 20 / 40 per second of output and of every reference clip, 2–45 s', () => {
    // docs/model-api-references/happywan.md: "billed seconds = output video duration + input
    // video duration", at one rate.
    expect(options('happywan', 'resolution')).toEqual(['480P', '720P', '1080P']);
    expect(options('happywan', 'aspectRatio')).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);
    expect(credits(videoQuote('happywan', { aspectRatio: '16:9', resolution: '480P', duration: 5 }))).toBe(50);
    expect(credits(videoQuote('happywan', { aspectRatio: '21:9', resolution: '1080P', duration: 45 }))).toBe(1800);
    const frames = { aspectRatio: '16:9', resolution: '720P', duration: 8, referenceMode: 'frames' };
    expect(credits(videoQuote('happywan', frames, { startFrame: 1, endFrame: 1 }))).toBe(160);
    // No 15 s ceiling on a reference run, as Wan 3.0 has.
    const references = { aspectRatio: '9:16', resolution: '480P', duration: 30, referenceMode: 'elements' };
    expect(credits(videoQuote('happywan', references, { imageReferences: 10 }))).toBe(300);
    expect(credits(videoQuote('happywan', references, { videoSeconds: [10] }))).toBe(400);
    expect(credits(videoQuote('happywan', references, { imageReferences: 2, videoSeconds: [20, 25], audioReferences: 1 }))).toBe(750);
    // Clips are 45 s in all.
    expect(() => credits(videoQuote('happywan', references, { videoSeconds: [30, 20] }))).toThrow();
    expect(() => credits(videoQuote('happywan', references, { imageReferences: 11 }))).toThrow();
    expect(() => credits(videoQuote('happywan', { ...frames, duration: 1 }))).toThrow();
    expect(() => credits(videoQuote('happywan', { ...frames, duration: 46 }))).toThrow();
  });

  it('quotes HappyWan Prime at 13.6 / 28 / 56 per second, with tracks and no clip', () => {
    // docs/model-api-references/happywan.md: Prime bills input clips at their own rate, which
    // one reference rate cannot quote, so it offers none.
    expect(credits(videoQuote('happywan-prime', { aspectRatio: '16:9', resolution: '480P', duration: 5 }))).toBe(68);
    expect(credits(videoQuote('happywan-prime', { aspectRatio: '1:1', resolution: '720P', duration: 45 }))).toBe(1260);
    expect(credits(videoQuote('happywan-prime', { aspectRatio: '9:16', resolution: '1080P', duration: 2 }))).toBe(112);
    const references = { aspectRatio: '16:9', resolution: '480P', duration: 10, referenceMode: 'elements' };
    expect(credits(videoQuote('happywan-prime', references, { imageReferences: 3, audioReferences: 2 }))).toBe(136);
    expect(descriptor('happywan-prime').inputs.videoReferences).toBeNull();
    expect(() => credits(videoQuote('happywan-prime', references, { videoSeconds: [5] }))).toThrow();
  });

  it('quotes LTX 2.5 Fast and Pro per second by resolution, from text or a start frame alone', () => {
    // docs/model-api-references/ltx-2-5.md: 1440p (10 s at most) left out; audio always on.
    expect(options('ltx-2.5-fast', 'resolution')).toEqual(['720p', '1080p']);
    expect(options('ltx-2.5-fast', 'duration')).toEqual(['6', '8', '10', '12', '14', '16', '18', '20']);
    expect(options('ltx-2.5-pro', 'duration')).toEqual(['6', '8', '10']);
    expect(options('ltx-2.5-fast', 'aspectRatio')).toEqual(['16:9', '9:16', '1:1', '3:2', '2:3']);
    expect(descriptor('ltx-2.5-fast').controls.map((control) => control.key)).not.toContain('sound');
    expect(credits(videoQuote('ltx-2.5-fast', { aspectRatio: '16:9', resolution: '720p', duration: 6 }))).toBe(65);
    expect(credits(videoQuote('ltx-2.5-fast', { aspectRatio: '9:16', resolution: '1080p', duration: 20 }))).toBe(312);
    expect(credits(videoQuote('ltx-2.5-pro', { aspectRatio: '16:9', resolution: '720p', duration: 6 }))).toBe(87);
    expect(credits(videoQuote('ltx-2.5-pro', { aspectRatio: '1:1', resolution: '1080p', duration: 10 }))).toBe(204);
    const frames = { aspectRatio: '16:9', resolution: '1080p', duration: 8, referenceMode: 'frames' };
    expect(credits(videoQuote('ltx-2.5-fast', frames, { startFrame: 1 }))).toBe(125);
    expect(credits(videoQuote('ltx-2.5-pro', frames, { startFrame: 1 }))).toBe(164);
    // No end frame and no references.
    expect(() => credits(videoQuote('ltx-2.5-fast', frames, { startFrame: 1, endFrame: 1 }))).toThrow();
    expect(() => credits(videoQuote('ltx-2.5-pro', frames, { imageReferences: 1 }))).toThrow();
    expect(() => credits(videoQuote('ltx-2.5-fast', { ...frames, duration: 7 }))).toThrow();
    expect(() => credits(videoQuote('ltx-2.5-pro', { ...frames, duration: 12 }))).toThrow();
    expect(() => credits(videoQuote('ltx-2.5-fast', { ...frames, resolution: '1440p' }))).toThrow();
  });
});
