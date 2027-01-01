import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  buildGenerationModelCatalog,
  quoteGenerationModel,
  type GenerationModelQuoteInput,
} from '@/lib/generation-model-catalog';
import {
  buildCodeGenerationModelOperations,
  type GenerationModelOperationalConfig,
} from '@/lib/generation-model-runtime';

import { catalogBeforeKieAdditions, operationsBeforeKieAdditions } from './fixtures/kie-additions-2026-12-26';
import { catalogBeforeKling45Draft, operationsBeforeKling45Draft } from './fixtures/kling-4-5-draft-2026-12-26';
import { KLING_4_5_RATES_BEFORE, KLING_4_5_RATES_NOW } from './fixtures/kling-4-5-reprice-2026-12-24';

/**
 * Release 2026-12-24-kling-4-5-reprice: Kie's limited-time offer on Kling 4.5 Preview ended, so
 * its two rates go from the offer's 8.8 / 35.4 credits a second to Kie's standing 11.8 / 44.2
 * (docs/model-api-references/kling-4-5-preview.md, re-read 2026-12-24), as the owner asked on
 * 2026-12-16 for the day the offer ended. Nothing else moves: the release lists the one model and
 * its entry differs from the one production runs (release kling-4-5-preview-20261216) in the two
 * rates alone. Kie's draft mode, added the same week, is not in this release:
 * kling-4-5-draft-20261226 added it, so today's build is read as it stood before that one.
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

const manifest = read('2026-12-24-kling-4-5-reprice.json');
// The release production ran on 2026-12-24 (/api/model-catalog/v1/current).
const base = read('2026-12-21-seedance-2-6-flash.json');
// The release that put the model's entry into production, which no release since has touched.
const added = read('2026-12-16-kling-4-5-preview.json');
const MODEL = 'kling-4.5-preview';

const catalog = catalogBeforeKling45Draft(catalogBeforeKieAdditions(buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 })));
const operation = operationsBeforeKling45Draft(operationsBeforeKieAdditions(buildCodeGenerationModelOperations())).find((candidate) => candidate.modelId === MODEL)!;
const entry = manifest.entries.find((candidate) => candidate.modelId === MODEL)!;
const before = added.entries.find((candidate) => candidate.modelId === MODEL)!;

// The entry as production will hold it, so the prices below are the release's, not the code's.
const published = new Map<string, GenerationModelOperationalConfig>([[MODEL, {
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
}]]);

function descriptor() {
  const found = catalog.models.find((model) => model.id === MODEL);
  if (!found) throw new Error(`no descriptor for ${MODEL}`);
  return found;
}

/** A video run with the frame slots it fills, as both creators quote. */
function quote(
  settings: Record<string, string | number | boolean>,
  slots: { startFrame?: number; endFrame?: number } = {},
): GenerationModelQuoteInput {
  const named = Object.fromEntries(Object.entries(slots).filter(([, count]) => (count ?? 0) > 0)) as Record<string, number>;
  const images = Object.values(named).reduce((total, count) => total + count, 0);
  return {
    kind: 'video',
    modelId: MODEL,
    settings,
    inputCounts: { images, videos: 0, audios: 0 },
    inputMetadata: { slots: Object.fromEntries(Object.entries(named).map(([key, count]) => [key, { count }])) },
    catalogRevision: catalog.revision,
  };
}

function credits(input: GenerationModelQuoteInput): number {
  return quoteGenerationModel(input, { catalog, operations: published }).costCredits;
}

/** A pricing config with its rate table taken out, and the table. */
function withoutTable(config: Record<string, unknown>): { rest: unknown; table: unknown } {
  const copy = JSON.parse(JSON.stringify(config)) as { rate: { config: { table?: unknown } } };
  const table = copy.rate.config.table;
  delete copy.rate.config.table;
  return { rest: copy, table };
}

describe('kling-4-5-reprice-20261224 release', () => {
  it('chains onto the release production is running', () => {
    expect(manifest.release.revision).toBe('kling-4-5-reprice-20261224');
    expect(manifest.release.basedOnRevision).toBe(base.release.revision);
    expect(base.release.revision).toBe('seedance-2-6-flash-20261221');
    expect(manifest.release.schemaVersion).toBe(2);
    expect(manifest.mode).toBe('clone-active');
  });

  it('lists the one model, adds none and moves no default', () => {
    expect(manifest.entries.map((candidate) => candidate.modelId)).toEqual([MODEL]);
    expect(manifest.addsModelIds ?? []).toEqual([]);
    // expectedModelIds guards the release being cloned: production's inventory, this model in it.
    expect([...manifest.expectedModelIds].sort()).toEqual([...base.expectedModelIds, ...(base.addsModelIds ?? [])].sort());
    expect(manifest.expectedModelIds).toHaveLength(67);
    expect(manifest.expectedModelIds).toContain(MODEL);
    expect(manifest.defaults).toEqual(base.defaults);
  });

  it('is the code build', () => {
    const { schemaVersion, ...publicDescriptor } = entry.publicDescriptor;
    expect(schemaVersion).toBe(2);
    expect(publicDescriptor).toEqual(descriptor());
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

  it('changes the two rates and nothing else of the entry production runs', () => {
    // What both creators draw, where the run is sent and what a quote refuses all stay as
    // installed apps already read them: only the price table differs.
    const { pricingConfig, ...rest } = entry;
    const { pricingConfig: pricingBefore, ...restBefore } = before;
    expect(rest).toEqual(restBefore);
    expect(withoutTable(pricingConfig).rest).toEqual(withoutTable(pricingBefore).rest);
    expect(withoutTable(pricingBefore).table).toEqual(KLING_4_5_RATES_BEFORE);
    expect(withoutTable(pricingConfig).table).toEqual(KLING_4_5_RATES_NOW);
    expect(KLING_4_5_RATES_NOW).toEqual({ '480p': 11.8, '1080p': 44.2 });
  });

  it('quotes 11.8 / 44.2 credits per second of output, text and frames alike, 3–45 s', () => {
    // docs/model-api-references/kling-4-5-preview.md (pricingDesc, 2026-12-24): one rate per
    // resolution, audio included.
    expect(credits(quote({ aspectRatio: '16:9', resolution: '480p', duration: 5 }))).toBe(59);
    expect(credits(quote({ aspectRatio: '9:16', resolution: '480p', duration: 3 }))).toBe(36);
    expect(credits(quote({ aspectRatio: '21:9', resolution: '1080p', duration: 5 }))).toBe(221);
    expect(credits(quote({ aspectRatio: '1:1', resolution: '1080p', duration: 45 }))).toBe(1989);
    // The exact product rounded up at every length: never under Kie's bill, and never a credit
    // over it where floating point lands a hair above a whole number.
    for (let duration = 3; duration <= 45; duration += 1) {
      expect(credits(quote({ aspectRatio: '16:9', resolution: '480p', duration }))).toBe(Math.ceil((118 * duration) / 10));
      expect(credits(quote({ aspectRatio: '16:9', resolution: '1080p', duration }))).toBe(Math.ceil((442 * duration) / 10));
    }
    const frames = { aspectRatio: '16:9', resolution: '480p', duration: 3, referenceMode: 'frames' };
    expect(credits(quote(frames, { startFrame: 1 }))).toBe(36);
    expect(credits(quote(frames, { startFrame: 1, endFrame: 1 }))).toBe(36);
    // Still nothing but 480p and 1080p, and nothing outside 3–45 s.
    expect(() => credits(quote({ ...frames, resolution: '720p' }))).toThrow();
    expect(() => credits(quote({ ...frames, duration: 2 }))).toThrow();
    expect(() => credits(quote({ ...frames, duration: 46 }))).toThrow();
  });
});
