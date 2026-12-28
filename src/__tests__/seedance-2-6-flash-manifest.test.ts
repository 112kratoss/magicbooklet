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
 * Release 2026-12-21-seedance-2-6-flash: Seedance 2.6 (720p, 1080p, 4k) and Seedance 2.5 Flash
 * (480p, 720p) join the catalog on web and mobile, both on Seedance 2.5's request body (evidence:
 * docs/model-api-references/seedance-2-6.md, read 2026-12-21). Stacked on kie-rules-20261216, the
 * release production runs. Every entry must equal the code build, and every price is quoted the
 * way production quotes it: from the entry as the catalog store reads it back.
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
  entries: ManifestEntry[];
}

function read(name: string): Manifest {
  return JSON.parse(fs.readFileSync(path.resolve(
    process.cwd(),
    `config/generation-model-catalog/releases/${name}`,
  ), 'utf8')) as Manifest;
}

const manifest = read('2026-12-21-seedance-2-6-flash.json');
const base = read('2026-12-16-kie-rules.json');

const ADDED = ['seedance-2-6', 'seedance-2-5-flash'] as const;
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
  ...catalogs.mobile,
  models: catalogs.mobile.models.map((model) => published.get(model.id as AddedId) ?? model),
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
    catalogRevision: catalogs.mobile.revision,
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

describe('seedance-2-6-flash-20261221 release', () => {
  it('chains onto the release production is running', () => {
    expect(manifest.release.revision).toBe('seedance-2-6-flash-20261221');
    expect(manifest.release.basedOnRevision).toBe(base.release.revision);
    expect(base.release.revision).toBe('kie-rules-20261216');
    expect(manifest.release.schemaVersion).toBe(2);
    expect(manifest.mode).toBe('clone-active');
  });

  it('adds the two models and replaces no existing model', () => {
    expect(manifest.entries.map((entry) => entry.modelId).sort()).toEqual([...ADDED].sort());
    expect([...(manifest.addsModelIds ?? [])].sort()).toEqual([...ADDED].sort());
    // expectedModelIds guards the release being cloned: production's inventory.
    expect([...manifest.expectedModelIds].sort()).toEqual([...base.expectedModelIds, ...(base.addsModelIds ?? [])].sort());
    expect(manifest.expectedModelIds).toHaveLength(65);
    for (const added of ADDED) expect(manifest.expectedModelIds).not.toContain(added);
  });

  it.each(ADDED)('%s: the manifest entry is the code build', (modelId) => {
    const entry = entryFor(modelId);
    const { schemaVersion, ...publicDescriptor } = entry.publicDescriptor;
    expect(schemaVersion).toBe(2);
    expect(publicDescriptor).toEqual(codeDescriptor(modelId));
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

  it('routes each model to the one id its spec declares, on the video adapter', () => {
    expect(entryFor('seedance-2-6')).toMatchObject({ adapterKey: 'video-v1', providerModelMap: { default: 'bytedance/seedance-2-6' } });
    expect(entryFor('seedance-2-5-flash')).toMatchObject({ adapterKey: 'video-v1', providerModelMap: { default: 'bytedance/seedance-2-5-flash' } });
    // No draft finish: neither spec takes `draft`.
    for (const modelId of ADDED) expect(entryFor(modelId).providerModelMap).not.toHaveProperty('finish');
  });

  it('offers both on the web and in the apps, readable by every shipped app, after the models before them', () => {
    for (const modelId of ADDED) {
      const entry = entryFor(modelId);
      expect(entry.webEnabled, modelId).toBe(true);
      expect(entry.mobileEnabled, modelId).toBe(true);
      expect(catalogs.mobile.models.map((model) => model.id), modelId).toContain(modelId);
      const descriptor = entry.publicDescriptor as {
        minClientSchemaVersion: number;
        sortOrder: number;
        controls: Array<{ key: string; type: string }>;
      };
      expect(descriptor.minClientSchemaVersion, modelId).toBe(1);
      for (const control of descriptor.controls) {
        expect(CLIENT_RENDERED_CONTROL_TYPES as readonly string[], control.key).toContain(control.type);
      }
      expect(published.get(modelId), modelId).toBeTruthy();
    }
  });

  it('quotes Seedance 2.6 at 66.5 / 167.5 / 267 a second, and 40.5 / 100.5 / 165.5 over clip and output seconds', () => {
    // docs/model-api-references/seedance-2-6.md; a run's total rounds up.
    expect(options('seedance-2-6', 'resolution')).toEqual(['720p', '1080p', '4k']);
    expect(options('seedance-2-6', 'aspectRatio')).toEqual(['16:9', '4:3', '1:1', '3:4', '9:16', '21:9']);
    expect(quote('seedance-2-6', { resolution: '720p', duration: 5 })).toBe(333);
    expect(quote('seedance-2-6', { resolution: '720p', duration: 5, sound: true })).toBe(333);
    expect(quote('seedance-2-6', { resolution: '1080p', duration: 10 })).toBe(1675);
    expect(quote('seedance-2-6', { resolution: '4k', duration: 30 })).toBe(8010);
    expect(quote('seedance-2-6', { resolution: '720p', duration: 5, referenceMode: 'elements' }, [clip(4)])).toBe(365);
    expect(quote('seedance-2-6', { resolution: '4k', duration: 5, referenceMode: 'elements' }, [clip(4)])).toBe(1490);
    // Pictures and tracks add no billable seconds; 30 pictures, 10 clips and 10 tracks fit.
    expect(quote('seedance-2-6', { resolution: '720p', duration: 5, referenceMode: 'elements' }, [...pictures(30), track(5)])).toBe(333);
    expect(() => quote('seedance-2-6', { resolution: '720p', duration: 5, referenceMode: 'elements' }, pictures(31))).toThrow();
    expect(quote('seedance-2-6', { resolution: '720p', duration: 5, referenceMode: 'frames' }, [startFrame, endFrame])).toBe(333);
    expect(() => quote('seedance-2-6', { resolution: '480p', duration: 5 })).toThrow();
    expect(() => quote('seedance-2-6', { resolution: '720p', duration: 3 })).toThrow();
    expect(() => quote('seedance-2-6', { resolution: '720p', duration: 31 })).toThrow();
    // The start path's own price agrees for a run with no clip.
    expect(getVideoCost('seedance-2-6', { resolution: '1080p', durationSeconds: 10 })).toBe(1675);
  });

  it('quotes Seedance 2.5 Flash at 18.5 / 41 a second, with pictures and tracks but no clip', () => {
    expect(options('seedance-2-5-flash', 'resolution')).toEqual(['480p', '720p']);
    expect(quote('seedance-2-5-flash', { resolution: '480p', duration: 5 })).toBe(93);
    expect(quote('seedance-2-5-flash', { resolution: '480p', duration: 4 })).toBe(74);
    expect(quote('seedance-2-5-flash', { resolution: '720p', duration: 30 })).toBe(1230);
    // Flash takes 10 pictures and 5 tracks. Kie takes its clips at 480p or 720p only, which
    // nothing measures before the hold, so no clip slot is published (seedance-2-6.md).
    expect(quote('seedance-2-5-flash', { resolution: '480p', duration: 5, referenceMode: 'elements' }, [...pictures(10), ...[2, 2, 2, 2, 2].map(track)])).toBe(93);
    expect(() => quote('seedance-2-5-flash', { resolution: '480p', duration: 5, referenceMode: 'elements' }, pictures(11))).toThrow();
    expect(() => quote('seedance-2-5-flash', { resolution: '480p', duration: 5, referenceMode: 'elements' }, [2, 2, 2, 2, 2, 2].map(track))).toThrow();
    expect(() => quote('seedance-2-5-flash', { resolution: '480p', duration: 5, referenceMode: 'elements' }, [clip(4)])).toThrow();
    const inputModes = published.get('seedance-2-5-flash')!.inputModes;
    expect(inputModes?.length).toBeGreaterThan(0);
    const slots = (inputModes ?? []).flatMap((mode) => mode.slots.map((slot) => slot.key));
    expect(slots).toContain('audioReferences');
    expect(slots).not.toContain('videoReferences');
    expect(quote('seedance-2-5-flash', { resolution: '480p', duration: 5, referenceMode: 'frames' }, [startFrame])).toBe(93);
    expect(() => quote('seedance-2-5-flash', { resolution: '1080p', duration: 5 })).toThrow();
    expect(getVideoCost('seedance-2-5-flash', { resolution: '720p', durationSeconds: 30 })).toBe(1230);
  });
});
