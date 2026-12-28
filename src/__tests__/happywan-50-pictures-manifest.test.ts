import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  buildGenerationModelCatalog,
  projectGenerationModelDescriptor,
  quoteGenerationModel,
} from '@/lib/generation-model-catalog';
import { parsePublishedModelDescriptor } from '@/lib/generation-model-descriptor-parser';
import type { GenerationModelOperationalConfig } from '@/lib/generation-model-runtime';
import { catalogRunQuoteInput, type CatalogRunInputFact } from '../../ugc-mobile/lib/model-catalog/protocol';
import { descriptorBeforeHappyWan50, operationBeforeHappyWan50 } from './fixtures/happywan-50-pictures-2026-12-28';

/**
 * Release 2026-12-28-happywan-50-pictures (owner, 2026-12-28, "Go to 50"): HappyWan and HappyWan
 * Prime take all the pictures and tracks Kie allows, and HappyWan all its clips
 * (docs/model-api-references/happywan.md, re-read that day: 50, 10 and 10). They were added with
 * Wan 3.0's 10, 5 and 5. No price changes: only a clip's seconds add to one.
 */

interface ManifestEntry {
  modelId: string;
  kind: 'video';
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

const manifest = read('2026-12-28-happywan-50-pictures.json');
const base = read('2026-12-26-kie-additions.json');
// The release that holds HappyWan's newest entry before this one; Prime's is in the base.
const lists = read('2026-12-25-model-lists.json');

const catalog = buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 });

function entryFor(modelId: string): ManifestEntry {
  const found = manifest.entries.find((entry) => entry.modelId === modelId);
  if (!found) throw new Error(`no entry for ${modelId}`);
  return found;
}

/** The descriptor as the catalog store reads it back and serves it to an app. */
function published(modelId: string) {
  const entry = entryFor(modelId);
  return projectGenerationModelDescriptor(parsePublishedModelDescriptor(
    entry.publicDescriptor,
    modelId,
    manifest.release.schemaVersion,
    { web: entry.webEnabled, mobile: entry.mobileEnabled },
  ), 2);
}

function quote(modelId: string, inputs: CatalogRunInputFact[], duration = 15) {
  const operation = entryFor(modelId) as unknown as GenerationModelOperationalConfig;
  const descriptor = published(modelId);
  return quoteGenerationModel(catalogRunQuoteInput({
    kind: 'video',
    modelId,
    catalogRevision: catalog.revision,
    settings: { aspectRatio: '16:9', resolution: '480P', duration, referenceMode: 'elements' },
    inputs,
  }), {
    catalog: { ...catalog, models: catalog.models.map((model) => (model.id === modelId ? descriptor : model)) },
    operations: new Map([[modelId, operation]]),
  }).costCredits;
}

const pictures = (count: number): CatalogRunInputFact[] => (
  Array.from({ length: count }, () => ({ slot: 'imageReferences' as const, kind: 'image' as const }))
);
const clips = (count: number, durationSeconds: number): CatalogRunInputFact[] => (
  Array.from({ length: count }, () => ({ slot: 'videoReferences' as const, kind: 'video' as const, durationSeconds }))
);
const tracks = (count: number, durationSeconds: number): CatalogRunInputFact[] => (
  Array.from({ length: count }, () => ({ slot: 'audioReferences' as const, kind: 'audio' as const, durationSeconds }))
);

describe('happywan-50-pictures-20261228 release', () => {
  it('chains onto the release production runs and changes the two HappyWan models alone', () => {
    expect(manifest.release).toMatchObject({
      revision: 'happywan-50-pictures-20261228', basedOnRevision: 'kie-additions-20261226', schemaVersion: 2,
    });
    expect(base.release.revision).toBe('kie-additions-20261226');
    expect(manifest.mode).toBe('clone-active');
    expect(manifest.entries.map((entry) => entry.modelId)).toEqual(['happywan', 'happywan-prime']);
    expect(manifest.addsModelIds ?? []).toEqual([]);
    expect([...manifest.expectedModelIds].sort()).toEqual([...base.expectedModelIds, ...(base.addsModelIds ?? [])].sort());
    expect(manifest.defaults).toEqual(base.defaults);
  });

  it.each([['happywan', lists], ['happywan-prime', base]] as const)(
    "%s differs from production's entry by its counts and nothing else",
    (modelId, release) => {
      const released = entryFor(modelId);
      expect({
        ...operationBeforeHappyWan50(released),
        publicDescriptor: descriptorBeforeHappyWan50(released.publicDescriptor as never),
      }).toEqual(release.entries.find((entry) => entry.modelId === modelId));
    },
  );

  it('takes fifty pictures and no fifty-first, at the price of none', () => {
    for (const [modelId, credits] of [['happywan', 150], ['happywan-prime', 204]] as const) {
      expect(quote(modelId, pictures(1)), modelId).toBe(credits);
      expect(quote(modelId, pictures(50)), modelId).toBe(credits);
      expect(() => quote(modelId, pictures(51)), modelId).toThrow();
    }
  });

  it('takes ten tracks and no eleventh, still 45 seconds in all', () => {
    for (const [modelId, credits] of [['happywan', 150], ['happywan-prime', 204]] as const) {
      expect(quote(modelId, [...pictures(50), ...tracks(10, 4.5)]), modelId).toBe(credits);
      expect(() => quote(modelId, tracks(11, 2)), modelId).toThrow();
      expect(() => quote(modelId, tracks(10, 5)), modelId).toThrow();
    }
  });

  it("takes ten clips on HappyWan alone, billed at the output's rate, still 45 seconds in all", () => {
    expect(quote('happywan', [...pictures(50), ...clips(10, 4), ...tracks(10, 4)])).toBe(150 + 400);
    expect(() => quote('happywan', clips(11, 2))).toThrow();
    expect(() => quote('happywan', clips(10, 5))).toThrow();
    expect(published('happywan-prime').inputs.videoReferences).toBeNull();
    expect(() => quote('happywan-prime', clips(1, 5))).toThrow();
  });
});
