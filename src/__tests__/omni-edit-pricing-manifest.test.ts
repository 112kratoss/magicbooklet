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
  catalogRunQuoteInput,
  type CatalogRunInputFact,
} from '../../ugc-mobile/lib/model-catalog/protocol';

import { calculateManifestAcceptanceQuote } from '../../scripts/ops/generation-model-catalog';

/**
 * Release 2026-12-16-omni-edit-pricing: Gemini Omni Video and 1.1 Flash runs with a clip move off
 * the flat 168 / 252 onto what Kie bills them. Kie's pages say an edit "is billed for the length
 * of the input video at the same rates"; a paid 1.1 Flash edit on 2026-12-16 settled which
 * length: a 12.00 s clip sent with the app's trim
 * `start: 0, ends: 6` came back 12 s long and cost 108 = 12 × 9, the whole file
 * (docs/model-api-references/gemini-omni-1-1-flash.md, gemini-omni-video.md). A run without a
 * clip keeps release kie-sync-20261216's duration × rate.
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

const manifest = read('2026-12-16-omni-edit-pricing.json');
// The chain this release joins: production runs kie-rules-20261216, published 2026-12-20 on top of
// kie-models-20261219.
const base = read('2026-12-16-kie-rules.json');
// The last release that wrote the two Gemini Omni entries; the releases since leave them alone.
const previous = read('2026-12-16-kie-sync.json');
const SINCE_PREVIOUS = [
  '2026-12-16-seedance-preview.json',
  '2026-12-16-kling-4-5-preview.json',
  '2026-12-19-kie-models.json',
  '2026-12-16-kie-rules.json',
];

const CHANGED = ['gemini-omni-video', 'gemini-omni-1.1-flash'] as const;
type OmniId = (typeof CHANGED)[number];

const RATES: Record<OmniId, Record<string, number>> = {
  'gemini-omni-video': { '720p': 9, '1080p': 10, '4k': 22 },
  'gemini-omni-1.1-flash': { '360p': 4, '720p': 9, '1080p': 10, '4k': 22 },
};
const DURATIONS = [4, 6, 8, 10] as const;

const catalogs = {
  web: buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 }),
  mobile: buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 }),
};
const operations = buildCodeGenerationModelOperations();

function storedOperations(release: Manifest): Map<string, GenerationModelOperationalConfig> {
  return new Map(CHANGED.map((modelId) => {
    const released = release.entries.find((candidate) => candidate.modelId === modelId)!;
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
}

/** Each release's entries as production's catalog store reads them back. */
function storedCatalog(release: Manifest) {
  const published = new Map(CHANGED.map((modelId) => {
    const released = release.entries.find((candidate) => candidate.modelId === modelId)!;
    return [modelId as string, projectGenerationModelDescriptor(parsePublishedModelDescriptor(
      released.publicDescriptor,
      modelId,
      release.release.schemaVersion,
      { web: released.webEnabled, mobile: released.mobileEnabled },
    ), 2)];
  }));
  return {
    ...catalogs.mobile,
    models: catalogs.mobile.models.map((model) => published.get(model.id) ?? model),
  };
}

const stored = { catalog: storedCatalog(manifest), operations: storedOperations(manifest) };
const before = { catalog: storedCatalog(previous), operations: storedOperations(previous) };

const clip = (durationSeconds: number): CatalogRunInputFact => ({ slot: 'videoReferences', kind: 'video', durationSeconds });

function quote(
  release: typeof stored,
  modelId: OmniId,
  settings: Record<string, string | number | boolean>,
  inputs: CatalogRunInputFact[] = [],
) {
  return quoteGenerationModel(catalogRunQuoteInput({
    kind: 'video',
    modelId,
    catalogRevision: catalogs.mobile.revision,
    settings,
    inputs,
  }), release).costCredits;
}

const settings = (resolution: string, duration: number) => ({
  aspectRatio: '9:16', resolution, duration, referenceMode: 'elements',
});

describe('omni-edit-pricing release', () => {
  it('chains onto kie-rules-20261216 and changes the two Gemini Omni entries only', () => {
    expect(manifest.release.revision).toBe('omni-edit-pricing-20261216');
    expect(manifest.release.basedOnRevision).toBe(base.release.revision);
    expect(base.release.revision).toBe('kie-rules-20261216');
    expect(manifest.release.schemaVersion).toBe(2);
    expect(manifest.mode).toBe('clone-active');
    expect(manifest.entries.map((candidate) => candidate.modelId).sort()).toEqual([...CHANGED].sort());
    expect(manifest.addsModelIds).toBeUndefined();
    expect([...manifest.expectedModelIds].sort()).toEqual(
      [...new Set([...base.expectedModelIds, ...(base.addsModelIds ?? [])])].sort(),
    );
    expect(manifest.defaults).toEqual(base.defaults);
  });

  it('takes the Gemini Omni entries from kie-sync-20261216, which no release since has changed', () => {
    expect(previous.release.revision).toBe('kie-sync-20261216');
    for (const name of SINCE_PREVIOUS) {
      const between = read(name);
      expect(between.entries.filter((candidate) => (CHANGED as readonly string[]).includes(candidate.modelId)), name).toEqual([]);
    }
    expect(read(SINCE_PREVIOUS[0]).release.basedOnRevision).toBe(previous.release.revision);
    for (let index = 1; index < SINCE_PREVIOUS.length; index += 1) {
      expect(read(SINCE_PREVIOUS[index]).release.basedOnRevision).toBe(read(SINCE_PREVIOUS[index - 1]).release.revision);
    }
  });

  it.each([...CHANGED])('%s is the code build', (modelId) => {
    const released = manifest.entries.find((candidate) => candidate.modelId === modelId)!;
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
    const { passthroughSettingKeys, ...validationConfig } = operation.validationConfig as Record<string, unknown>;
    expect(released.validationConfig).toEqual(
      Array.isArray(passthroughSettingKeys) && passthroughSettingKeys.length > 0
        ? { ...validationConfig, passthroughSettingKeys }
        : validationConfig,
    );
  });

  it.each([...CHANGED])('%s changes its pricing alone: what the apps read and the provider is sent stay as kie-sync left them', (modelId) => {
    const released = manifest.entries.find((candidate) => candidate.modelId === modelId)!;
    const last = previous.entries.find((candidate) => candidate.modelId === modelId)!;
    const withoutPricing = (candidate: ManifestEntry) => Object.fromEntries(
      Object.entries(candidate).filter(([key]) => key !== 'pricingStrategy' && key !== 'pricingConfig'),
    );
    expect(withoutPricing(released)).toEqual(withoutPricing(last));
  });

  it("charges the paid edit's 108: a 12 s clip at 720p, whatever duration the run names", () => {
    for (const duration of DURATIONS) {
      expect(quote(stored, 'gemini-omni-1.1-flash', settings('720p', duration), [clip(12)]), `${duration}`).toBe(108);
      expect(quote(stored, 'gemini-omni-video', settings('720p', duration), [clip(12)]), `${duration}`).toBe(108);
    }
  });

  it("prices a clip run as the clip's seconds at each resolution's rate, up to the 30 s cap", () => {
    for (const modelId of CHANGED) {
      for (const [resolution, rate] of Object.entries(RATES[modelId])) {
        for (const seconds of [1, 4.2, 12, 29.5, 30]) {
          expect(quote(stored, modelId, settings(resolution, 8), [clip(seconds)]), `${modelId} ${resolution} ${seconds}`)
            .toBe(Math.ceil(seconds * rate));
        }
      }
    }
    // The most a clip run costs: 30 s at the top rate.
    expect(quote(stored, 'gemini-omni-video', settings('4k', 4), [clip(30)])).toBe(660);
    expect(quote(stored, 'gemini-omni-1.1-flash', settings('360p', 4), [clip(30)])).toBe(120);
    // Before this release every clip run was flat.
    expect(quote(before, 'gemini-omni-1.1-flash', settings('720p', 6), [clip(12)])).toBe(168);
    expect(quote(before, 'gemini-omni-video', settings('4k', 6), [clip(12)])).toBe(252);
  });

  it('leaves a run without a clip at the duration × rate kie-sync priced', () => {
    for (const modelId of CHANGED) {
      for (const [resolution, rate] of Object.entries(RATES[modelId])) {
        for (const duration of DURATIONS) {
          const credits = quote(stored, modelId, settings(resolution, duration));
          expect(credits, `${modelId} ${resolution} ${duration}`).toBe(duration * rate);
          expect(credits, `${modelId} ${resolution} ${duration}`).toBe(quote(before, modelId, settings(resolution, duration)));
        }
      }
    }
  });

  it('prices a start the same way: by the measured clip when it has one, at the 30 s cap when it does not', () => {
    for (const modelId of CHANGED) {
      for (const [resolution, rate] of Object.entries(RATES[modelId])) {
        for (const duration of DURATIONS) {
          expect(getVideoCost(modelId, { resolution, durationSeconds: duration }), `${modelId} ${resolution} ${duration}`)
            .toBe(quote(stored, modelId, settings(resolution, duration)));
          for (const seconds of [3.5, 12, 30]) {
            expect(
              getVideoCost(modelId, { resolution, durationSeconds: duration, hasReferenceVideo: true, referenceVideoSeconds: [seconds] }),
              `${modelId} ${resolution} ${duration} ${seconds}`,
            ).toBe(quote(stored, modelId, settings(resolution, duration), [clip(seconds)]));
          }
          expect(getVideoCost(modelId, { resolution, durationSeconds: duration, hasReferenceVideo: true }), `${modelId} ${resolution}`)
            .toBe(Math.ceil(30 * rate));
        }
      }
    }
  });

  it("is priced the same by the ops CLI's acceptance check", () => {
    for (const entry of manifest.entries) {
      const resolution = entry.modelId === 'gemini-omni-video' ? '1080p' : '360p';
      const rate = RATES[entry.modelId as OmniId][resolution];
      const accept = (inputs: Array<{ slot: string; durationSeconds: number }>) => calculateManifestAcceptanceQuote(
        entry as Parameters<typeof calculateManifestAcceptanceQuote>[0],
        { modelId: entry.modelId, settings: { resolution, duration: 8 }, inputs, expectedCredits: 0 },
      );
      expect(accept([]), entry.modelId).toBe(8 * rate);
      expect(accept([{ slot: 'videoReferences', durationSeconds: 12 }]), entry.modelId).toBe(12 * rate);
    }
  });
});
