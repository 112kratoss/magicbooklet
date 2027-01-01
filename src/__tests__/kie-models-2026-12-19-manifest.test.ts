import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  buildGenerationModelCatalog,
  quoteGenerationModel,
  type GenerationModelQuoteInput,
} from '@/lib/generation-model-catalog';
import { buildCodeGenerationModelOperations } from '@/lib/generation-model-runtime';

/**
 * Release 2026-12-19-kie-models: PixVerse V7 and Muse Video 2.0 (videos) and Ideogram 4.6 Dev
 * (images) join the catalog (evidence: docs/model-api-references/pixverse-v7.md,
 * muse-video-2-0.md and ideogram-4-6-dev.md, read 2026-12-19). Stacked on Kling 4.5 Preview
 * (kling-4-5-preview-20261216), the release production runs. Every entry must equal the code
 * build byte for byte, since the shadow verifier diffs projections, while provider ids and prices
 * are pinned to the evidence files.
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

const manifest = read('2026-12-19-kie-models.json');
const base = read('2026-12-16-kling-4-5-preview.json');

const ADDED = ['pixverse-v7', 'muse-video-2.0', 'ideogram-4.6-dev'];
const VIDEOS = ['pixverse-v7', 'muse-video-2.0'];
// Web only in this release: Meta makes Muse and was a maker the apps' AI-data question did not
// name yet (ugc-mobile/lib/ai-data-consent.ts names it from consent version 5).
const WEB_ONLY = ['muse-video-2.0'];

const catalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 });
const mobileCatalog = buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 });
const operations = new Map(
  buildCodeGenerationModelOperations().map((operation) => [operation.modelId, operation]),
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

function imageQuote(settings: Record<string, string>, images = 0): GenerationModelQuoteInput {
  return {
    kind: 'image',
    modelId: 'ideogram-4.6-dev',
    settings,
    inputCounts: { images, videos: 0, audios: 0 },
    inputMetadata: { slots: images > 0 ? { imageReferences: { count: images } } : {} },
    catalogRevision: catalog.revision,
  };
}

/** A video run with the frame and picture slots it fills, as both creators quote. */
function videoQuote(
  modelId: string,
  settings: Record<string, string | number | boolean>,
  slots: { startFrame?: number; endFrame?: number; imageReferences?: number } = {},
): GenerationModelQuoteInput {
  const named = Object.fromEntries(Object.entries(slots).filter(([, count]) => (count ?? 0) > 0)) as Record<string, number>;
  const images = Object.values(named).reduce((total, count) => total + count, 0);
  return {
    kind: 'video',
    modelId,
    settings,
    inputCounts: { images, videos: 0, audios: 0 },
    inputMetadata: { slots: Object.fromEntries(Object.entries(named).map(([key, count]) => [key, { count }])) },
    catalogRevision: catalog.revision,
  };
}

function credits(input: GenerationModelQuoteInput): number {
  return quoteGenerationModel(input, { catalog }).costCredits;
}

describe('kie-models-20261219 release', () => {
  it('chains onto the release production is running', () => {
    expect(manifest.release.revision).toBe('kie-models-20261219');
    expect(manifest.release.basedOnRevision).toBe(base.release.revision);
    expect(base.release.revision).toBe('kling-4-5-preview-20261216');
    expect(manifest.release.schemaVersion).toBe(2);
    expect(manifest.mode).toBe('clone-active');
  });

  it('adds the three models and replaces no existing model', () => {
    expect(manifest.entries.map((entry) => entry.modelId).sort()).toEqual([...ADDED].sort());
    expect([...(manifest.addsModelIds ?? [])].sort()).toEqual([...ADDED].sort());
    // expectedModelIds guards the release being cloned: production's inventory.
    expect([...manifest.expectedModelIds].sort()).toEqual([...base.expectedModelIds, ...(base.addsModelIds ?? [])].sort());
    expect(manifest.expectedModelIds).toHaveLength(62);
    for (const added of ADDED) expect(manifest.expectedModelIds).not.toContain(added);
  });

  it.each(ADDED)('%s: the manifest entry is the code build', (modelId) => {
    const entry = entryFor(modelId);
    const { schemaVersion, ...publicDescriptor } = entry.publicDescriptor;
    expect(schemaVersion).toBe(2);
    // Muse shipped web-only in this release; release muse-magi-mobile-20261225 turned mobile on
    // once the apps named Meta, so the code build differs there and only there.
    expect(publicDescriptor).toEqual(WEB_ONLY.includes(modelId)
      ? { ...descriptor(modelId), availability: { web: true, mobile: false } }
      : descriptor(modelId));
    const operation = operations.get(modelId)!;
    expect(entry.kind).toBe(VIDEOS.includes(modelId) ? 'video' : 'image');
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
    expect(entryFor('pixverse-v7')).toMatchObject({
      adapterKey: 'video-v1',
      providerModelMap: {
        default: 'pixverse-v7/text-to-video',
        text: 'pixverse-v7/text-to-video',
        image: 'pixverse-v7/image-to-video',
        reference: 'pixverse-v7/reference-to-video',
      },
    });
    expect(entryFor('muse-video-2.0')).toMatchObject({
      adapterKey: 'video-v1',
      providerModelMap: { default: 'muse/video-2-0' },
    });
    // Ideogram 4.6 Dev stays on the hand-written start, which sends a custom size for the
    // ratio and tier and makes any attached picture an edit.
    expect(entryFor('ideogram-4.6-dev')).toMatchObject({
      adapterKey: 'image-v1',
      providerModelMap: {
        text: 'ideogram/v4-6-dev-text-to-image',
        reference: 'ideogram/v4-6-dev-edit',
      },
    });
  });

  it('kept Muse Video 2.0 on the web and put the other two on both', () => {
    // muse-magi-mobile-manifest.test.ts pins the release that turned Muse on for mobile, so the
    // code's mobile build now lists all three.
    for (const modelId of ADDED) {
      const webOnly = WEB_ONLY.includes(modelId);
      expect(entryFor(modelId).webEnabled, modelId).toBe(true);
      expect(entryFor(modelId).mobileEnabled, modelId).toBe(!webOnly);
      expect((entryFor(modelId).publicDescriptor as { availability: unknown }).availability, modelId)
        .toEqual({ web: true, mobile: !webOnly });
      expect(mobileCatalog.models.map((model) => model.id), modelId).toContain(modelId);
    }
  });

  it('stays readable by every shipped app and sorts after the models that preceded it', () => {
    for (const modelId of ADDED) {
      const published = entryFor(modelId).publicDescriptor as {
        kind: string;
        minClientSchemaVersion: number;
        sortOrder: number;
        controls: Array<{ key: string; type: string }>;
        inputModes: Array<{ key: string; slots: Array<{ kind: string; role: string }> }>;
      };
      const existingSortOrders = catalog.models
        .filter((model) => model.kind === published.kind && manifest.expectedModelIds.includes(model.id))
        .map((model) => model.sortOrder);
      expect(published.minClientSchemaVersion, modelId).toBe(1);
      expect(published.sortOrder, modelId).toBeGreaterThan(Math.max(...existingSortOrders));
      for (const control of published.controls) expect(['choice', 'integer', 'boolean'], control.key).toContain(control.type);
      for (const mode of published.inputModes) {
        expect(['frames', 'references'], mode.key).toContain(mode.key);
        for (const slot of mode.slots) {
          expect(slot.kind, mode.key).toBe('image');
          expect(['startFrame', 'endFrame', 'reference'], mode.key).toContain(slot.role);
        }
      }
    }
  });

  it('quotes PixVerse V7 at 7.2 / 14.2 / 28.4 / 53.4 credits per second, sound on or off, 3–60 s', () => {
    // docs/model-api-references/pixverse-v7.md: one rate per resolution, audio at no charge.
    expect(options('pixverse-v7', 'resolution')).toEqual(['480p', '720p', '1080p', '2k']);
    expect(options('pixverse-v7', 'aspectRatio')).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4', '3:2', '2:3', '21:9']);
    const text = { aspectRatio: '16:9', resolution: '480p', duration: 5 };
    expect(credits(videoQuote('pixverse-v7', text))).toBe(36);
    expect(credits(videoQuote('pixverse-v7', { ...text, resolution: '720p', sound: true }))).toBe(71);
    expect(credits(videoQuote('pixverse-v7', { ...text, resolution: '1080p', duration: 10, sound: false }))).toBe(284);
    expect(credits(videoQuote('pixverse-v7', { ...text, resolution: '2k', duration: 60, sound: true }))).toBe(3204);
    for (let duration = 3; duration <= 60; duration += 1) {
      for (const [resolution, tenths] of [['480p', 72], ['720p', 142], ['1080p', 284], ['2k', 534]] as const) {
        expect(credits(videoQuote('pixverse-v7', { ...text, resolution, duration }))).toBe(Math.ceil((tenths * duration) / 10));
      }
    }
    // A start frame or up to ten named pictures price as text does; nothing else is taken.
    const frames = { ...text, referenceMode: 'frames' };
    const pictures = { ...text, referenceMode: 'elements' };
    expect(credits(videoQuote('pixverse-v7', frames, { startFrame: 1 }))).toBe(36);
    expect(credits(videoQuote('pixverse-v7', pictures, { imageReferences: 10 }))).toBe(36);
    expect(() => credits(videoQuote('pixverse-v7', frames, { startFrame: 1, endFrame: 1 }))).toThrow();
    expect(() => credits(videoQuote('pixverse-v7', pictures, { imageReferences: 11 }))).toThrow();
    expect(() => credits(videoQuote('pixverse-v7', { ...text, resolution: '360p' }))).toThrow();
    expect(() => credits(videoQuote('pixverse-v7', { ...text, duration: 2 }))).toThrow();
    expect(() => credits(videoQuote('pixverse-v7', { ...text, duration: 61 }))).toThrow();
  });

  it('quotes Muse Video 2.0 at 6 credits per second of 720p, 4–30 s, pictures free and no frames', () => {
    // docs/model-api-references/muse-video-2-0.md: 6 credits a second; audio always on.
    expect(options('muse-video-2.0', 'resolution')).toEqual(['720p']);
    expect(options('muse-video-2.0', 'aspectRatio')).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);
    expect(descriptor('muse-video-2.0').controls.map((control) => control.key)).not.toContain('sound');
    const text = { aspectRatio: '9:16', resolution: '720p', duration: 10 };
    expect(credits(videoQuote('muse-video-2.0', text))).toBe(60);
    for (let duration = 4; duration <= 30; duration += 1) {
      expect(credits(videoQuote('muse-video-2.0', { ...text, duration }))).toBe(6 * duration);
    }
    const pictures = { ...text, referenceMode: 'elements' };
    expect(credits(videoQuote('muse-video-2.0', pictures, { imageReferences: 10 }))).toBe(60);
    expect(() => credits(videoQuote('muse-video-2.0', pictures, { imageReferences: 11 }))).toThrow();
    expect(() => credits(videoQuote('muse-video-2.0', { ...text, referenceMode: 'frames' }, { startFrame: 1 }))).toThrow();
    expect(() => credits(videoQuote('muse-video-2.0', { ...text, duration: 3 }))).toThrow();
    expect(() => credits(videoQuote('muse-video-2.0', { ...text, duration: 31 }))).toThrow();
    expect(() => credits(videoQuote('muse-video-2.0', { ...text, duration: -1 }))).toThrow();
  });

  it('quotes Ideogram 4.6 Dev at 5 or 10 credits a picture, with or without pictures attached', () => {
    // docs/model-api-references/ideogram-4-6-dev.md: 2K up to 2048×2048 pixels, 4K above.
    expect(options('ideogram-4.6-dev', 'resolution')).toEqual(['2K', '4K']);
    expect(options('ideogram-4.6-dev', 'aspectRatio')).toEqual(['1:1', '4:3', '3:4', '16:9', '9:16', '3:2', '2:3']);
    expect(credits(imageQuote({ aspectRatio: '1:1', resolution: '2K' }))).toBe(5);
    expect(credits(imageQuote({ aspectRatio: '16:9', resolution: '4K' }))).toBe(10);
    expect(credits(imageQuote({ aspectRatio: '3:4', resolution: '2K' }, 5))).toBe(5);
    expect(() => credits(imageQuote({ aspectRatio: '1:1', resolution: '2K' }, 6))).toThrow();
    expect(() => credits(imageQuote({ aspectRatio: '1:1', resolution: '1K' }))).toThrow();
  });
});
