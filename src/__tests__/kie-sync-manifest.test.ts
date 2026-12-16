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
import { getVideoCost, type VideoModelId } from '@/lib/models';
import {
  CLIENT_RENDERED_CONTROL_TYPES,
  catalogRunQuoteInput,
  type CatalogRunInputFact,
} from '../../ugc-mobile/lib/model-catalog/protocol';

import { catalogBeforeSeedancePreview, operationsBeforeSeedancePreview } from './fixtures/seedance-preview-2026-12-16';
import { catalogBeforeKieRules, operationsBeforeKieRules } from './fixtures/kie-rules-2026-12-16';
import { operationsBeforeOmniEdit } from './fixtures/omni-edit-pricing-2026-12-16';

/**
 * Release 2026-12-16-kie-sync: every live model was compared with Kie on 2026-12-16
 * (docs/model-api-references/kie-sync-2026-12-16.md). This release takes the 12 entries that
 * drifted to Kie's current options and prices, 1 app credit = 1 Kie credit: Kling 4.0's 4K and two
 * shapes, Kling 3.0 Cinematic's 4K mode, Kie's raised Kling 3.x prices, Gemini Omni's per-second
 * rates, Seedance 2.5's 4K, Seedream 5.5's 3K and Grok Video 1.5's two shapes.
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
  defaults: Record<'web' | 'mobile', Record<'image' | 'video' | 'motion', string>>;
  entries: ManifestEntry[];
}

function read(name: string): Manifest {
  return JSON.parse(fs.readFileSync(path.resolve(
    process.cwd(),
    `config/generation-model-catalog/releases/${name}`,
  ), 'utf8')) as Manifest;
}

const manifest = read('2026-12-16-kie-sync.json');
// The release production ran on 2026-12-16 (/api/model-catalog/v1/current).
const base = read('2026-12-14-veo-lite-only.json');

const CHANGED = [
  'kling-4.0', 'kling-4.0-flash', 'kling-3.0-video', 'kling-o3', 'kling-3.0-turbo', 'kling-2.6',
  'kling-3.0', 'gemini-omni-video', 'gemini-omni-1.1-flash', 'seedance-2-5',
  'seedream-5.5', 'grok-imagine-video-1.5',
] as const;

// Today's build, read as it stood before the releases after this one: kie-rules-20261216 first
// (the newest), then seedance-preview-20261216. Kling 4.5 Preview only adds a model this test never reads.
const catalogs = {
  web: catalogBeforeSeedancePreview(catalogBeforeKieRules(buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 }))),
  mobile: catalogBeforeSeedancePreview(catalogBeforeKieRules(buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 }))),
};
// Gemini Omni's clip pricing moved on in release 2026-12-16-omni-edit-pricing.
const operations = operationsBeforeSeedancePreview(operationsBeforeKieRules(operationsBeforeOmniEdit(buildCodeGenerationModelOperations())));
const entry = (modelId: string) => manifest.entries.find((candidate) => candidate.modelId === modelId)!;

// Each entry as production's catalog store reads it back, then quotes it.
const published = new Map(CHANGED.map((modelId) => {
  const released = entry(modelId);
  return [modelId, projectGenerationModelDescriptor(parsePublishedModelDescriptor(
    released.publicDescriptor,
    modelId,
    manifest.release.schemaVersion,
    { web: released.webEnabled, mobile: released.mobileEnabled },
  ), 2)];
}));
const publishedCatalog = {
  ...catalogs.mobile,
  models: catalogs.mobile.models.map((model) => published.get(model.id as (typeof CHANGED)[number]) ?? model),
};
const publishedOperations = new Map<string, GenerationModelOperationalConfig>(CHANGED.map((modelId) => {
  const released = entry(modelId);
  return [modelId, {
    modelId: released.modelId,
    kind: released.kind,
    adapterKey: released.adapterKey as GenerationModelOperationalConfig['adapterKey'],
    adapterConfig: released.adapterConfig,
    providerModelMap: released.providerModelMap,
    pricingStrategy: released.pricingStrategy as GenerationModelOperationalConfig['pricingStrategy'],
    pricingConfig: released.pricingConfig,
    validationStrategy: released.validationStrategy as GenerationModelOperationalConfig['validationStrategy'],
    validationConfig: released.validationConfig,
    verificationConfig: released.verificationConfig,
  }];
}));

function quote(
  kind: 'image' | 'video' | 'motion',
  modelId: (typeof CHANGED)[number],
  settings: Record<string, string | number | boolean>,
  inputs: CatalogRunInputFact[] = [],
) {
  return quoteGenerationModel(catalogRunQuoteInput({
    kind,
    modelId,
    catalogRevision: catalogs.mobile.revision,
    settings,
    inputs,
  }), { catalog: publishedCatalog, operations: publishedOperations }).costCredits;
}

const options = (modelId: (typeof CHANGED)[number], key: string) => {
  const control = published.get(modelId)!.controls.find((candidate) => candidate.key === key);
  return control?.type === 'choice' ? control.options.map((option) => option.value) : [];
};

describe('kie-sync release', () => {
  it('chains onto the release production is running and changes the drifted models only', () => {
    expect(manifest.release.revision).toBe('kie-sync-20261216');
    expect(manifest.release.basedOnRevision).toBe(base.release.revision);
    expect(base.release.revision).toBe('veo-lite-only-20261214');
    expect(manifest.release.schemaVersion).toBe(2);
    expect(manifest.mode).toBe('clone-active');
    expect(manifest.entries.map((candidate) => candidate.modelId).sort()).toEqual([...CHANGED].sort());
    expect(manifest.addsModelIds).toBeUndefined();
    expect([...manifest.expectedModelIds].sort()).toEqual(
      [...new Set([...base.expectedModelIds, ...(base.addsModelIds ?? [])])].sort(),
    );
    expect(manifest.defaults).toEqual(base.defaults);
  });

  it.each([...CHANGED])('%s is the code build', (modelId) => {
    const released = entry(modelId);
    const operation = operations.find((candidate) => candidate.modelId === modelId)!;
    const { schemaVersion, ...publicDescriptor } = released.publicDescriptor;
    expect(schemaVersion).toBe(2);
    const platformCatalog = released.mobileEnabled ? catalogs.mobile : catalogs.web;
    expect(publicDescriptor).toEqual(platformCatalog.models.find((model) => model.id === modelId));
    expect(released.adapterKey).toBe(operation.adapterKey);
    expect(released.adapterConfig).toEqual(operation.adapterConfig);
    expect(released.providerModelMap).toEqual(operation.providerModelMap);
    expect(released.pricingStrategy).toBe(operation.pricingStrategy);
    expect(released.pricingConfig).toEqual(operation.pricingConfig);
    expect(released.validationStrategy).toBe(operation.validationStrategy);
    // The emitter drops an empty passthroughSettingKeys, which the runtime reads as absent.
    const { passthroughSettingKeys, ...validationConfig } = operation.validationConfig as Record<string, unknown>;
    expect(released.validationConfig).toEqual(
      Array.isArray(passthroughSettingKeys) && passthroughSettingKeys.length > 0
        ? { ...validationConfig, passthroughSettingKeys }
        : validationConfig,
    );
  });

  it("offers Kie's new options", () => {
    expect(options('kling-4.0', 'resolution')).toEqual(['720p', '1080p', '4k']);
    expect(options('kling-4.0', 'aspectRatio')).toEqual(['16:9', '9:16', '1:1', '21:9', '4:3', '3:4']);
    expect(options('kling-4.0-flash', 'aspectRatio')).toEqual(['16:9', '9:16', '1:1', '21:9', '4:3', '3:4']);
    expect(options('kling-3.0-video', 'mode')).toEqual(['std', 'pro', '4K']);
    expect(options('seedance-2-5', 'resolution')).toEqual(['480p', '720p', '1080p', '4k']);
    expect(options('seedream-5.5', 'resolution')).toEqual(['1K', '2K', '3K']);
    expect(options('grok-imagine-video-1.5', 'aspectRatio')).toEqual(['16:9', '9:16', '1:1', '3:2', '2:3', '4:3', '3:4']);
  });

  it('quotes the credits Kie lists on 2026-12-16, as production will from the stored entries', () => {
    const video = { aspectRatio: '16:9' };
    // Kling 4.0, no clip: 28.5 / 42.5 / 99 a second.
    expect(quote('video', 'kling-4.0', { ...video, resolution: '4k', duration: 5 })).toBe(495);
    expect(quote('video', 'kling-4.0', { ...video, resolution: '4k', duration: 30 })).toBe(2970);
    expect(quote('video', 'kling-4.0', { ...video, resolution: '720p', duration: 5 })).toBe(143);
    // Kling 3.0 Cinematic: std 15.1 / 22.7, pro 20.2 / 30.2, 4K 75.5 with or without audio.
    expect(quote('video', 'kling-3.0-video', { ...video, mode: 'std', sound: false, duration: 5 })).toBe(76);
    expect(quote('video', 'kling-3.0-video', { ...video, mode: 'pro', sound: true, duration: 10 })).toBe(302);
    expect(quote('video', 'kling-3.0-video', { ...video, mode: '4K', sound: false, duration: 5 })).toBe(378);
    expect(quote('video', 'kling-3.0-video', { ...video, mode: '4K', sound: true, duration: 5 })).toBe(378);
    // Kling O3: 15.1 / 20.2, 20.2 / 25.2, 4K 75.5.
    expect(quote('video', 'kling-o3', { ...video, resolution: '720p', sound: false, duration: 5 })).toBe(76);
    expect(quote('video', 'kling-o3', { ...video, resolution: '1080p', sound: true, duration: 5 })).toBe(126);
    expect(quote('video', 'kling-o3', { ...video, resolution: '4k', sound: true, duration: 15 })).toBe(1133);
    // Kling 3 Turbo: 20.2 / 25.2.
    expect(quote('video', 'kling-3.0-turbo', { ...video, resolution: '720p', duration: 5 })).toBe(101);
    expect(quote('video', 'kling-3.0-turbo', { ...video, resolution: '1080p', duration: 5 })).toBe(126);
    // Gemini Omni without a clip: 9 / 10 / 22 a second (1.1 Flash also 360p at 4).
    expect(quote('video', 'gemini-omni-video', { ...video, resolution: '720p', duration: 4 })).toBe(36);
    expect(quote('video', 'gemini-omni-video', { ...video, resolution: '4k', duration: 10 })).toBe(220);
    expect(quote('video', 'gemini-omni-1.1-flash', { ...video, resolution: '360p', duration: 6 })).toBe(24);
    expect(quote('video', 'gemini-omni-1.1-flash', { ...video, resolution: '1080p', duration: 8 })).toBe(80);
    // Seedance 2.5 at 4k without a clip: 251 a second.
    expect(quote('video', 'seedance-2-5', { ...video, resolution: '4k', duration: 5 })).toBe(1255);
    // Seedream 5.5 at 3K: 14.2, plus 1.44 a picture.
    expect(quote('image', 'seedream-5.5', { aspectRatio: '1:1', resolution: '3K', outputFormat: 'jpg' })).toBe(15);
  });

  it('prices a start that arrives without a quote from the same tables', () => {
    const cases: Array<[VideoModelId, Parameters<typeof getVideoCost>[1], number]> = [
      ['kling-4.0', { resolution: '4k', durationSeconds: 5 }, 495],
      ['kling-3.0-video', { mode: '4K', sound: true, durationSeconds: 5 }, 378],
      ['kling-3.0-video', { mode: 'pro', sound: false, durationSeconds: 5 }, 101],
      ['kling-o3', { resolution: '4k', durationSeconds: 15 }, 1133],
      ['kling-3.0-turbo', { resolution: '1080p', durationSeconds: 5 }, 126],
      ['gemini-omni-video', { resolution: '1080p', durationSeconds: 10 }, 100],
      ['seedance-2-5', { resolution: '4k', durationSeconds: 5 }, 1255],
    ];
    for (const [modelId, settings, credits] of cases) {
      expect(getVideoCost(modelId, settings), modelId).toBe(credits);
    }
  });

  it('uses only what installed apps already read, so it needs no app release', () => {
    for (const modelId of CHANGED) {
      const descriptor = published.get(modelId)!;
      expect(descriptor.minClientSchemaVersion, modelId).toBe(1);
      for (const control of descriptor.controls) {
        expect(CLIENT_RENDERED_CONTROL_TYPES as readonly string[], `${modelId} ${control.key}`).toContain(control.type);
      }
    }
  });
});
