import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  buildGenerationModelCatalog,
  quoteGenerationModel,
  type GenerationModelQuoteInput,
} from '@/lib/generation-model-catalog';
import { buildCodeGenerationModelOperations } from '@/lib/generation-model-runtime';

import { catalogBeforeKieAdditions, operationsBeforeKieAdditions } from './fixtures/kie-additions-2026-12-26';
import { catalogBeforeKling45Draft, operationsBeforeKling45Draft } from './fixtures/kling-4-5-draft-2026-12-26';
import { operationsBeforeKling45Reprice } from './fixtures/kling-4-5-reprice-2026-12-24';

/**
 * Release 2026-12-16-kling-4-5-preview: Kling 4.5 Preview joins the catalog (evidence:
 * docs/model-api-references/kling-4-5-preview.md, read 2026-12-16): text on
 * kling-4.5-preview/text-to-video, a start frame and an optional end frame on
 * kling-4.5-preview/image-to-video, 3–45 s at 480p or 1080p, audio always generated. The prices
 * are Kie's limited-time rates, which the owner chose to pin on 2026-12-16 until the offer ends;
 * it ended by 2026-12-24 and release kling-4-5-reprice-20261224 set the standing rates, so this
 * test reads today's operations as they stood before that release, and before
 * kling-4-5-draft-20261226 added the Preview option.
 * Stacked on Seedance 2.5 Preview (seedance-preview-20261216, PR 1102), which adds no model. The
 * entry must equal the code build byte for byte, since the shadow verifier diffs projections.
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

const manifest = read('2026-12-16-kling-4-5-preview.json');
const base = read('2026-12-16-seedance-preview.json');
const MODEL = 'kling-4.5-preview';

const catalog = catalogBeforeKling45Draft(catalogBeforeKieAdditions(buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 })));
const mobileCatalog = catalogBeforeKling45Draft(catalogBeforeKieAdditions(buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 })));
// Today's build, read as it stood before kling-4-5-reprice-20261224 changed the two rates.
const operations = new Map(
  operationsBeforeKling45Reprice(operationsBeforeKling45Draft(operationsBeforeKieAdditions(buildCodeGenerationModelOperations()))).map((candidate) => [candidate.modelId, candidate]),
);
const operation = operations.get(MODEL)!;
const entry = manifest.entries.find((candidate) => candidate.modelId === MODEL)!;

function descriptor() {
  const found = catalog.models.find((model) => model.id === MODEL);
  if (!found) throw new Error(`no descriptor for ${MODEL}`);
  return found;
}

function options(key: string): string[] {
  const control = descriptor().controls.find((candidate) => candidate.key === key);
  return control?.type === 'choice' ? control.options.map((option) => option.value) : [];
}

/** A video run with the frame slots it fills, as both creators quote. */
function quote(
  settings: Record<string, string | number | boolean>,
  slots: { startFrame?: number; endFrame?: number; imageReferences?: number } = {},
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
  return quoteGenerationModel(input, { catalog, operations }).costCredits;
}

describe('kling-4-5-preview-20261216 release', () => {
  it('chains onto the release production is running', () => {
    expect(manifest.release.revision).toBe('kling-4-5-preview-20261216');
    expect(manifest.release.basedOnRevision).toBe(base.release.revision);
    expect(base.release.revision).toBe('seedance-preview-20261216');
    expect(manifest.release.schemaVersion).toBe(2);
    expect(manifest.mode).toBe('clone-active');
  });

  it('adds the one model and replaces no existing model', () => {
    expect(manifest.entries.map((candidate) => candidate.modelId)).toEqual([MODEL]);
    expect(manifest.addsModelIds).toEqual([MODEL]);
    // expectedModelIds guards the release being cloned: production's inventory.
    expect([...manifest.expectedModelIds].sort()).toEqual([...base.expectedModelIds, ...(base.addsModelIds ?? [])].sort());
    expect(manifest.expectedModelIds).toHaveLength(61);
    expect(manifest.expectedModelIds).not.toContain(MODEL);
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

  it('routes text and frames to the ids the spec declares, on web and mobile', () => {
    expect(entry.adapterKey).toBe('video-v1');
    expect(entry.providerModelMap).toEqual({
      default: 'kling-4.5-preview/text-to-video',
      text: 'kling-4.5-preview/text-to-video',
      image: 'kling-4.5-preview/image-to-video',
    });
    expect(entry.validationStrategy).toBe('descriptor-rules-v1');
    // Kuaishou is a maker every installed app's AI-data question already names (Kling).
    expect(entry.webEnabled).toBe(true);
    expect(entry.mobileEnabled).toBe(true);
    expect((entry.publicDescriptor as { availability: unknown }).availability).toEqual({ web: true, mobile: true });
    expect(mobileCatalog.models.map((model) => model.id)).toContain(MODEL);
  });

  it('stays readable by every shipped app and sorts after the models that preceded it', () => {
    const existingSortOrders = catalog.models
      .filter((model) => model.kind === 'video' && manifest.expectedModelIds.includes(model.id))
      .map((model) => model.sortOrder);
    const published = entry.publicDescriptor as {
      minClientSchemaVersion: number;
      sortOrder: number;
      controls: Array<{ key: string; type: string }>;
      inputModes: Array<{ key: string; slots: Array<{ kind: string; role: string }> }>;
    };
    expect(published.minClientSchemaVersion).toBe(1);
    expect(published.sortOrder).toBeGreaterThan(Math.max(...existingSortOrders));
    for (const control of published.controls) expect(['choice', 'integer', 'boolean'], control.key).toContain(control.type);
    for (const mode of published.inputModes) {
      expect(['frames', 'references'], mode.key).toContain(mode.key);
      for (const slot of mode.slots) {
        expect(slot.kind, mode.key).toBe('image');
        expect(['startFrame', 'endFrame'], mode.key).toContain(slot.role);
      }
    }
  });

  it('quotes 8.8 / 35.4 credits per second of output, text and frames alike, 3–45 s', () => {
    // docs/model-api-references/kling-4-5-preview.md: one rate per resolution, audio included.
    expect(options('resolution')).toEqual(['480p', '1080p']);
    expect(options('aspectRatio')).toEqual(['16:9', '9:16', '1:1', '21:9', '4:3', '3:4']);
    expect(descriptor().controls.map((control) => control.key)).not.toContain('sound');
    expect(credits(quote({ aspectRatio: '16:9', resolution: '480p', duration: 5 }))).toBe(44);
    expect(credits(quote({ aspectRatio: '9:16', resolution: '480p', duration: 3 }))).toBe(27);
    expect(credits(quote({ aspectRatio: '21:9', resolution: '1080p', duration: 5 }))).toBe(177);
    expect(credits(quote({ aspectRatio: '1:1', resolution: '1080p', duration: 45 }))).toBe(1593);
    // The release's per-second rule charges the exact product rounded up at every length, not
    // one credit more where floating point lands a hair over a whole number (25 × 8.8).
    for (let duration = 3; duration <= 45; duration += 1) {
      expect(credits(quote({ aspectRatio: '16:9', resolution: '480p', duration }))).toBe(Math.ceil((88 * duration) / 10));
      expect(credits(quote({ aspectRatio: '16:9', resolution: '1080p', duration }))).toBe(Math.ceil((354 * duration) / 10));
    }
    const frames = { aspectRatio: '16:9', resolution: '480p', duration: 3, referenceMode: 'frames' };
    expect(credits(quote(frames, { startFrame: 1 }))).toBe(27);
    expect(credits(quote(frames, { startFrame: 1, endFrame: 1 }))).toBe(27);
    // No reference pictures, no resolution but 480p and 1080p, nothing outside 3–45 s.
    expect(() => credits(quote(frames, { imageReferences: 1 }))).toThrow();
    expect(() => credits(quote({ ...frames, resolution: '720p' }))).toThrow();
    expect(() => credits(quote({ ...frames, duration: 2 }))).toThrow();
    expect(() => credits(quote({ ...frames, duration: 46 }))).toThrow();
  });
});
