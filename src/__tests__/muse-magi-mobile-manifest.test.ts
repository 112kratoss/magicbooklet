import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { AI_MODEL_MAKER_BY_MODEL_ID } from '@/lib/ai-data-recipients';
import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { buildCodeGenerationModelOperations } from '@/lib/generation-model-runtime';
import { catalogBeforeReferenceHandles } from './fixtures/reference-handles-2026-12-28';

/**
 * Release 2026-12-25-muse-magi-mobile: Muse Video 2.0 (kie-models-20261219) and MAGI-2
 * (kie-models-20261224) shipped web-only, because the apps name every maker in their AI-data
 * question and Meta and Sand AI were new there. The apps name both from consent version 5 on
 * (ugc-mobile/lib/ai-data-consent.ts), so this release lists the two models with mobile turned
 * on, as ltx-vidu-mobile-20261213 did for LTX 2.5 and Vidu Q4. Each entry must equal the code
 * build byte for byte (the shadow verifier diffs projections), and nothing else about the
 * models may change in the same release.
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
  defaults: Record<string, Record<string, string>>;
  entries: ManifestEntry[];
}

function read(name: string): Manifest {
  return JSON.parse(fs.readFileSync(path.resolve(
    process.cwd(),
    `config/generation-model-catalog/releases/${name}`,
  ), 'utf8')) as Manifest;
}

const manifest = read('2026-12-25-muse-magi-mobile.json');
const base = read('2026-12-24-kie-models.json');
// The release each model last shipped in.
const PREVIOUS: Record<string, Manifest> = {
  'muse-video-2.0': read('2026-12-19-kie-models.json'),
  'magi-2': base,
};
const MODELS = Object.keys(PREVIOUS);

const catalog = catalogBeforeReferenceHandles(buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 }));
const mobileCatalog = catalogBeforeReferenceHandles(buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 }));
const operations = new Map(
  buildCodeGenerationModelOperations().map((operation) => [operation.modelId, operation]),
);

function entryIn(release: Manifest, modelId: string): ManifestEntry {
  const found = release.entries.find((candidate) => candidate.modelId === modelId);
  if (!found) throw new Error(`no manifest entry for ${modelId} in ${release.release.revision}`);
  return found;
}

function consentSource(): string {
  return fs.readFileSync(path.resolve(process.cwd(), 'ugc-mobile/lib/ai-data-consent.ts'), 'utf8');
}

function mobileMakers(): Set<string> {
  const list = consentSource().match(/export const AI_MODEL_MAKERS = \[([\s\S]*?)\] as const;/)?.[1] ?? '';
  return new Set([...list.matchAll(/'([^']+)'/g)].map((match) => match[1]));
}

describe('muse-magi-mobile release', () => {
  it('chains onto the release that added MAGI-2 and changes the two models only', () => {
    expect(manifest.release.revision).toBe('muse-magi-mobile-20261225');
    expect(manifest.release.basedOnRevision).toBe(base.release.revision);
    expect(manifest.release.schemaVersion).toBe(2);
    expect(manifest.mode).toBe('clone-active');
    expect(manifest.entries.map((candidate) => candidate.modelId).sort()).toEqual([...MODELS].sort());
    expect(manifest.addsModelIds).toBeUndefined();
    expect(manifest.defaults).toEqual(base.defaults);
    // The base added two models; this release clones that inventory and adds none.
    expect([...manifest.expectedModelIds].sort())
      .toEqual([...base.expectedModelIds, ...(base.addsModelIds ?? [])].sort());
    for (const modelId of MODELS) expect(manifest.expectedModelIds, modelId).toContain(modelId);
  });

  it.each(MODELS)('%s: is the code build, with mobile on', (modelId) => {
    const entry = entryIn(manifest, modelId);
    const { schemaVersion, ...publicDescriptor } = entry.publicDescriptor;
    expect(schemaVersion).toBe(2);
    expect(publicDescriptor).toEqual(catalog.models.find((model) => model.id === modelId));
    expect(entry.webEnabled).toBe(true);
    expect(entry.mobileEnabled).toBe(true);
    expect(entry.publicDescriptor.availability).toEqual({ web: true, mobile: true });
    expect(mobileCatalog.models.map((model) => model.id)).toContain(modelId);
    const operation = operations.get(modelId)!;
    expect(entry.adapterKey).toBe(operation.adapterKey);
    expect(entry.providerModelMap).toEqual(operation.providerModelMap);
    expect(entry.pricingStrategy).toBe(operation.pricingStrategy);
    expect(entry.pricingConfig).toEqual(operation.pricingConfig);
    expect(entry.validationStrategy).toBe(operation.validationStrategy);
  });

  it.each(MODELS)('%s: changes nothing but where it is offered', (modelId) => {
    const before = entryIn(PREVIOUS[modelId], modelId);
    const after = entryIn(manifest, modelId);
    expect(before.mobileEnabled).toBe(false);
    expect(before.publicDescriptor.availability).toEqual({ web: true, mobile: false });
    const descriptorBefore: Record<string, unknown> = { ...before.publicDescriptor };
    const descriptorAfter: Record<string, unknown> = { ...after.publicDescriptor };
    delete descriptorBefore.availability;
    delete descriptorAfter.availability;
    expect(descriptorAfter).toEqual(descriptorBefore);
    const restBefore: Partial<ManifestEntry> = { ...before };
    const restAfter: Partial<ManifestEntry> = { ...after };
    for (const key of ['mobileEnabled', 'publicDescriptor'] as const) {
      delete restBefore[key];
      delete restAfter[key];
    }
    expect(restAfter).toEqual(restBefore);
  });

  it('is published only once the apps name Meta and Sand AI in their AI-data question', () => {
    // The question's maker list and its version live in ugc-mobile/lib/ai-data-consent.ts. Both
    // OTAs must be out before this release is published, so nobody's prompt goes to a maker the
    // app has not named to them.
    for (const modelId of MODELS) {
      expect(mobileMakers(), modelId).toContain(AI_MODEL_MAKER_BY_MODEL_ID[modelId as keyof typeof AI_MODEL_MAKER_BY_MODEL_ID]);
    }
    expect(Number(/export const AI_DATA_CONSENT_VERSION = (\d+);/.exec(consentSource())?.[1])).toBeGreaterThanOrEqual(5);
  });
});
