import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  buildGenerationModelCatalog,
  projectGenerationModelDescriptor,
  quoteGenerationModel,
} from '@/lib/generation-model-catalog';
import { parsePublishedModelDescriptor } from '@/lib/generation-model-descriptor-parser';
import {
  buildCodeGenerationModelOperations,
  type GenerationModelOperationalConfig,
} from '@/lib/generation-model-runtime';
import { getVideoCost } from '@/lib/models';
import {
  CLIENT_RENDERED_CONTROL_TYPES,
  catalogRunQuoteInput,
  type CatalogRunInputFact,
} from '../../ugc-mobile/lib/model-catalog/protocol';
import { catalogBeforeReferenceHandles } from './fixtures/reference-handles-2026-12-28';

/**
 * Release 2026-12-24-kie-models: Seedance 2.6 Flash (720p, 1080p; web and apps) and Sand AI's
 * MAGI-2 (1080p with sound; web only) join the catalog (evidence:
 * docs/model-api-references/seedance-2-6-flash.md and magi-2.md, read 2026-12-24). Stacked on
 * kling-4-5-reprice-20261224, the release production runs. Every entry must equal the code build,
 * and every price is quoted the way production quotes it: from the entry as the catalog store reads
 * it back. Not to be confused with the release seedance-2-6-flash-20261221, which added Seedance
 * 2.6 and Seedance 2.5 Flash.
 */

interface ManifestEntry {
  modelId: string;
  kind: 'image' | 'video' | 'motion';
  webEnabled: boolean;
  mobileEnabled: boolean;
  adapterKey: string;
  adapterConfig: Record<string, unknown>;
  providerModelMap: Record<string, string>;
  pricingStrategy: string;
  pricingConfig: Record<string, unknown>;
  validationStrategy: string;
  validationConfig: Record<string, unknown>;
  verificationConfig: Record<string, unknown>;
  publicDescriptor: Record<string, unknown>;
}

interface Manifest {
  mode: string;
  release: { revision: string; basedOnRevision: string; schemaVersion: number };
  expectedModelIds: string[];
  addsModelIds?: string[];
  defaults: Record<string, Record<string, string>>;
  entries: ManifestEntry[];
}

function read(name: string): Manifest {
  return JSON.parse(fs.readFileSync(path.resolve(
    process.cwd(),
    `config/generation-model-catalog/releases/${name}`,
  ), 'utf8')) as Manifest;
}

const manifest = read('2026-12-24-kie-models.json');
// The release production ran on 2026-12-24 (/api/model-catalog/v1/current).
const base = read('2026-12-24-kling-4-5-reprice.json');

const ADDED = ['seedance-2-6-flash', 'magi-2'] as const;
type AddedId = (typeof ADDED)[number];

const catalogs = {
  web: catalogBeforeReferenceHandles(buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 })),
  mobile: catalogBeforeReferenceHandles(buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 })),
};
const operations = new Map(
  buildCodeGenerationModelOperations().map((operation) => [operation.modelId, operation]),
);

function entryFor(modelId: string): ManifestEntry {
  const entry = manifest.entries.find((candidate) => candidate.modelId === modelId);
  if (!entry) throw new Error(`no manifest entry for ${modelId}`);
  return entry;
}

function codeDescriptor(modelId: string) {
  const found = catalogs.web.models.find((model) => model.id === modelId);
  if (!found) throw new Error(`no descriptor for ${modelId}`);
  return found;
}

// Each entry as production's catalog store reads it back, then quotes it.
function publishedOperation(entry: ManifestEntry): GenerationModelOperationalConfig {
  return {
    modelId: entry.modelId,
    kind: entry.kind,
    adapterKey: entry.adapterKey as GenerationModelOperationalConfig['adapterKey'],
    adapterConfig: entry.adapterConfig,
    providerModelMap: entry.providerModelMap,
    pricingStrategy: entry.pricingStrategy as GenerationModelOperationalConfig['pricingStrategy'],
    pricingConfig: entry.pricingConfig,
    validationStrategy: entry.validationStrategy as GenerationModelOperationalConfig['validationStrategy'],
    validationConfig: entry.validationConfig,
    verificationConfig: entry.verificationConfig,
  };
}

const published = new Map(ADDED.map((modelId) => {
  const entry = entryFor(modelId);
  return [modelId, projectGenerationModelDescriptor(parsePublishedModelDescriptor(
    entry.publicDescriptor,
    modelId,
    manifest.release.schemaVersion,
    { web: entry.webEnabled, mobile: entry.mobileEnabled },
  ), 2)];
}));
const publishedCatalog = {
  ...catalogs.web,
  models: catalogs.web.models.map((model) => published.get(model.id as AddedId) ?? model),
};
const publishedOperations = new Map(ADDED.map((modelId) => [modelId, publishedOperation(entryFor(modelId))]));

function quote(
  modelId: AddedId,
  settings: Record<string, string | number | boolean>,
  inputs: CatalogRunInputFact[] = [],
): number {
  return quoteGenerationModel(catalogRunQuoteInput({
    kind: 'video',
    modelId,
    catalogRevision: catalogs.web.revision,
    settings: { aspectRatio: '16:9', ...settings },
    inputs,
  }), { catalog: publishedCatalog, operations: publishedOperations }).costCredits;
}

const clip = (seconds: number): CatalogRunInputFact => ({ slot: 'videoReferences', kind: 'video', durationSeconds: seconds });
const track = (seconds: number): CatalogRunInputFact => ({ slot: 'audioReferences', kind: 'audio', durationSeconds: seconds });
const pictures = (count: number): CatalogRunInputFact[] => Array.from({ length: count }, () => ({ slot: 'imageReferences', kind: 'image' }));
const startFrame: CatalogRunInputFact = { slot: 'startFrame', kind: 'image' };
const endFrame: CatalogRunInputFact = { slot: 'endFrame', kind: 'image' };

function options(modelId: AddedId, key: string): string[] {
  const control = published.get(modelId)!.controls.find((candidate) => candidate.key === key);
  return control?.type === 'choice' ? control.options.map((option) => option.value) : [];
}

/** What both models take in one references run, and refuse one past. */
function expectReferenceCaps(modelId: AddedId, settings: Record<string, string | number | boolean>, cost: number) {
  const run = { ...settings, referenceMode: 'elements' };
  expect(quote(modelId, run, [...pictures(10), ...[2, 2, 2, 2, 2].map(track)])).toBe(cost);
  expect(() => quote(modelId, run, pictures(11))).toThrow();
  expect(() => quote(modelId, run, [2, 2, 2, 2, 2, 2].map(track))).toThrow();
  expect(() => quote(modelId, run, [2, 2, 2, 2, 2, 2].map(clip))).toThrow();
  // "All reference videos together can last at most 30 seconds", each 2 seconds or more.
  expect(() => quote(modelId, run, [clip(16), clip(15)])).toThrow();
  // Frames and references are separate runs, and an end frame needs its start.
  expect(quote(modelId, { ...settings, referenceMode: 'frames' }, [startFrame])).toBe(cost);
  expect(quote(modelId, { ...settings, referenceMode: 'frames' }, [startFrame, endFrame])).toBe(cost);
  expect(() => quote(modelId, { ...settings, referenceMode: 'frames' }, [endFrame])).toThrow();
  expect(() => quote(modelId, { ...settings, duration: 3 })).toThrow();
  expect(() => quote(modelId, { ...settings, duration: 31 })).toThrow();
  expect(() => quote(modelId, { ...settings, duration: -1 })).toThrow();
}

describe('kie-models-20261224 release', () => {
  it('chains onto the release production is running', () => {
    expect(manifest.release.revision).toBe('kie-models-20261224');
    expect(manifest.release.basedOnRevision).toBe(base.release.revision);
    expect(base.release.revision).toBe('kling-4-5-reprice-20261224');
    expect(manifest.release.schemaVersion).toBe(2);
    expect(manifest.mode).toBe('clone-active');
  });

  it('adds the two models, replaces no existing model and moves no default', () => {
    expect(manifest.entries.map((entry) => entry.modelId).sort()).toEqual([...ADDED].sort());
    expect([...(manifest.addsModelIds ?? [])].sort()).toEqual([...ADDED].sort());
    // expectedModelIds guards the release being cloned: production's inventory.
    expect([...manifest.expectedModelIds].sort()).toEqual([...base.expectedModelIds, ...(base.addsModelIds ?? [])].sort());
    expect(manifest.expectedModelIds).toHaveLength(67);
    for (const added of ADDED) expect(manifest.expectedModelIds).not.toContain(added);
    expect(manifest.defaults).toEqual(base.defaults);
  });

  it.each(ADDED)('%s: the manifest entry is the code build', (modelId) => {
    const entry = entryFor(modelId);
    const { schemaVersion, ...publicDescriptor } = entry.publicDescriptor;
    expect(schemaVersion).toBe(2);
    // MAGI-2 shipped web-only in this release; release muse-magi-mobile-20261225 turned mobile on
    // once the apps named Sand AI, so the code build differs there and only there.
    expect(publicDescriptor).toEqual(modelId === 'magi-2'
      ? { ...codeDescriptor(modelId), availability: { web: true, mobile: false } }
      : codeDescriptor(modelId));
    const operation = operations.get(modelId)!;
    expect(entry.kind).toBe('video');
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

  it('routes each model to the provider ids its spec declares, on the video adapter', () => {
    expect(entryFor('seedance-2-6-flash')).toMatchObject({
      adapterKey: 'video-v1',
      providerModelMap: { default: 'bytedance/seedance-2-6-flash' },
    });
    expect(entryFor('seedance-2-6-flash').providerModelMap).not.toHaveProperty('finish');
    expect(entryFor('magi-2')).toMatchObject({
      adapterKey: 'video-v1',
      providerModelMap: {
        default: 'magi-2/text-to-video',
        text: 'magi-2/text-to-video',
        image: 'magi-2/image-to-video',
        reference: 'magi-2/reference-to-video',
      },
    });
  });

  it('put Seedance 2.6 Flash on both, and kept MAGI-2 on the web until the apps named Sand AI', () => {
    // muse-magi-mobile-manifest.test.ts pins the release that turned MAGI-2 on for mobile, so the
    // code's mobile build now lists both.
    for (const modelId of ADDED) {
      const mobile = modelId !== 'magi-2';
      const entry = entryFor(modelId);
      expect(entry.webEnabled, modelId).toBe(true);
      expect(entry.mobileEnabled, modelId).toBe(mobile);
      expect((entry.publicDescriptor as { availability: unknown }).availability, modelId).toEqual({ web: true, mobile });
      expect(catalogs.mobile.models.map((model) => model.id), modelId).toContain(modelId);
    }
  });

  it('stays readable by every shipped app and sorts after the models that preceded it', () => {
    for (const modelId of ADDED) {
      const descriptor = entryFor(modelId).publicDescriptor as {
        kind: string;
        minClientSchemaVersion: number;
        sortOrder: number;
        controls: Array<{ key: string; type: string }>;
      };
      const existingSortOrders = catalogs.web.models
        .filter((model) => model.kind === descriptor.kind && manifest.expectedModelIds.includes(model.id))
        .map((model) => model.sortOrder);
      expect(descriptor.minClientSchemaVersion, modelId).toBe(1);
      expect(descriptor.sortOrder, modelId).toBeGreaterThan(Math.max(...existingSortOrders));
      for (const control of descriptor.controls) {
        expect(CLIENT_RENDERED_CONTROL_TYPES as readonly string[], control.key).toContain(control.type);
      }
      expect(published.get(modelId), modelId).toBeTruthy();
    }
  });

  it('quotes Seedance 2.6 Flash at the regular 27.5 / 56.5 a second, and 16.5 / 34 over clip and output seconds', () => {
    // docs/model-api-references/seedance-2-6-flash.md: "(Regular: 720P 16.5 | 27.5 credits/s, 1080P
    // 34 | 56.5 credits/s)", not the 20% offer that runs until 2027-01-31; a run's total rounds up.
    expect(options('seedance-2-6-flash', 'resolution')).toEqual(['720p', '1080p']);
    expect(options('seedance-2-6-flash', 'aspectRatio')).toEqual(['16:9', '4:3', '1:1', '3:4', '9:16', '21:9']);
    const run = { resolution: '720p', duration: 5 };
    expect(quote('seedance-2-6-flash', run)).toBe(138);
    expect(quote('seedance-2-6-flash', { ...run, sound: true })).toBe(138);
    expect(quote('seedance-2-6-flash', { resolution: '1080p', duration: 5 })).toBe(283);
    expect(quote('seedance-2-6-flash', { resolution: '1080p', duration: 30 })).toBe(1695);
    // A 4 s clip beside 5 s of output bills 9 s at the lower rate.
    expect(quote('seedance-2-6-flash', { ...run, referenceMode: 'elements' }, [clip(4)])).toBe(149);
    expect(quote('seedance-2-6-flash', { resolution: '1080p', duration: 5, referenceMode: 'elements' }, [clip(4)])).toBe(306);
    expectReferenceCaps('seedance-2-6-flash', run, 138);
    expect(() => quote('seedance-2-6-flash', { ...run, resolution: '480p' })).toThrow();
    expect(() => quote('seedance-2-6-flash', { ...run, resolution: '4k' })).toThrow();
    // The start path's own price agrees for a run with no clip.
    expect(getVideoCost('seedance-2-6-flash', { resolution: '1080p', durationSeconds: 30 })).toBe(1695);
  });

  it('quotes MAGI-2 at 17.6 credits per second of 1080p, whatever is attached and with sound or without', () => {
    // docs/model-api-references/magi-2.md: one rate on all three endpoints; "reference images,
    // videos and audio do not add to the price".
    expect(options('magi-2', 'resolution')).toEqual(['1080p']);
    expect(options('magi-2', 'aspectRatio')).toEqual(['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']);
    const run = { resolution: '1080p', duration: 5 };
    for (let duration = 4; duration <= 30; duration += 1) {
      expect(quote('magi-2', { ...run, duration })).toBe(Math.ceil((176 * duration) / 10));
      expect(getVideoCost('magi-2', { resolution: '1080p', durationSeconds: duration })).toBe(Math.ceil((176 * duration) / 10));
    }
    expect(quote('magi-2', { ...run, sound: true })).toBe(88);
    expect(quote('magi-2', { ...run, referenceMode: 'elements' }, [...pictures(10), clip(15), clip(15), track(30)])).toBe(88);
    expectReferenceCaps('magi-2', run, 88);
    expect(() => quote('magi-2', { ...run, resolution: '720p' })).toThrow();
  });
});
