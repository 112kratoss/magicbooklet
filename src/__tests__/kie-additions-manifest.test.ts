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
import { getImageCost, getVideoCost } from '@/lib/models';
import {
  CLIENT_RENDERED_CONTROL_TYPES,
  catalogRunQuoteInput,
  type CatalogRunInputFact,
} from '../../ugc-mobile/lib/model-catalog/protocol';
import { descriptorBeforeKieAdditions, operationBeforeKieAdditions } from './fixtures/kie-additions-2026-12-26';

/**
 * Release 2026-12-26-kie-additions (owner, 2026-12-26: "add these into ours"), four additions Kie had
 * and the app did not (docs/audits/kie-new-models-2026-12-26.md): Muse Image 2.0 joins the catalog,
 * HappyWan Prime renders 4K, Kling 4.5 Preview takes one to nine reference pictures, and Nano
 * Banana 2 takes fourteen pictures again. Stacked on kling-4-5-draft-20261226, so that one is
 * published first. That each entry is the code build is generation-model-catalog-drift.test.ts's to
 * hold; the prices here are quoted from the release's own entries, as production will quote them.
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

const manifest = read('2026-12-26-kie-additions.json');
const base = read('2026-12-26-kling-4-5-draft.json');
// The release that holds the newest entry of every model the one above leaves alone.
const lists = read('2026-12-25-model-lists.json');

const ADDED = 'muse-image-2.0';
const CHANGED = ['nano-banana-2', 'happywan-prime', 'kling-4.5-preview'];

const catalog = buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 });

function entryFor(modelId: string): ManifestEntry {
  const found = manifest.entries.find((entry) => entry.modelId === modelId);
  if (!found) throw new Error(`no entry for ${modelId}`);
  return found;
}

/** The entry production runs before this release, from the newest one that wrote it. */
function before(modelId: string): ManifestEntry {
  return [base, lists].flatMap((release) => release.entries).find((entry) => entry.modelId === modelId)!;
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

function quote(modelId: string, settings: Record<string, string | number | boolean>, inputs: CatalogRunInputFact[] = []) {
  const entry = entryFor(modelId);
  const operation = {
    modelId,
    kind: entry.kind,
    adapterKey: entry.adapterKey,
    adapterConfig: entry.adapterConfig,
    providerModelMap: entry.providerModelMap,
    pricingStrategy: entry.pricingStrategy,
    pricingConfig: entry.pricingConfig,
    validationStrategy: entry.validationStrategy,
    validationConfig: entry.validationConfig,
    verificationConfig: entry.verificationConfig,
  } as GenerationModelOperationalConfig;
  const descriptor = published(modelId);
  return quoteGenerationModel(catalogRunQuoteInput({
    kind: entry.kind,
    modelId,
    catalogRevision: catalog.revision,
    settings: { aspectRatio: '16:9', ...settings },
    inputs,
  }), {
    catalog: { ...catalog, models: catalog.models.map((model) => (model.id === modelId ? descriptor : model)) },
    operations: new Map([[modelId, operation]]),
  }).costCredits;
}

const pictures = (count: number): CatalogRunInputFact[] => (
  Array.from({ length: count }, () => ({ slot: 'imageReferences' as const, kind: 'image' as const }))
);

describe('kie-additions-20261226 release', () => {
  it('chains onto the Kling 4.5 draft release, adds one model and changes three', () => {
    expect(manifest.release).toMatchObject({
      revision: 'kie-additions-20261226', basedOnRevision: 'kling-4-5-draft-20261226', schemaVersion: 2,
    });
    expect(base.release.revision).toBe('kling-4-5-draft-20261226');
    expect(manifest.mode).toBe('clone-active');
    expect(manifest.entries.map((entry) => entry.modelId).sort()).toEqual([ADDED, ...CHANGED].sort());
    expect(manifest.addsModelIds).toEqual([ADDED]);
    // expectedModelIds guards the release being cloned, so the added model is not among them.
    expect([...manifest.expectedModelIds].sort()).toEqual([...base.expectedModelIds].sort());
    expect(manifest.expectedModelIds).not.toContain(ADDED);
    expect(manifest.defaults).toEqual(base.defaults);
  });

  it.each(CHANGED)("%s differs from production's entry by what this release says, and nothing else", (modelId) => {
    // The fixture takes the additions away and fails unless they are what this release added. The
    // words of a model's line are the one thing it leaves, and only HappyWan Prime's changed.
    const released = entryFor(modelId);
    const undone = {
      ...operationBeforeKieAdditions(released),
      publicDescriptor: descriptorBeforeKieAdditions(released.publicDescriptor as never) as Record<string, unknown>,
    };
    const was = before(modelId);
    if (modelId === 'happywan-prime') {
      expect(released.publicDescriptor.description).toBe('Higher-quality HappyWan, up to 4K');
      undone.publicDescriptor.description = was.publicDescriptor.description;
    }
    expect(undone).toEqual(was);
  });

  it('prices Muse Image 2.0 at one credit a picture, at either size, with or without pictures', () => {
    for (const resolution of ['1K', '2K'] as const) {
      expect(quote(ADDED, { resolution, aspectRatio: '1:1' })).toBe(1);
      expect(quote(ADDED, { resolution, aspectRatio: '1:1' }, pictures(10))).toBe(1);
      expect(getImageCost(ADDED, resolution)).toBe(1);
    }
    expect(() => quote(ADDED, { resolution: '1K', aspectRatio: '1:1' }, pictures(11))).toThrow();
    // An automatic ratio is sized by Kie, at 1K alone.
    expect(quote(ADDED, { resolution: '1K', aspectRatio: 'auto' })).toBe(1);
    expect(() => quote(ADDED, { resolution: '2K', aspectRatio: 'auto' })).toThrow();
  });

  it('offers Muse Image 2.0 on the web and in the apps, outside the recommended few', () => {
    expect(entryFor(ADDED)).toMatchObject({ webEnabled: true, mobileEnabled: true, kind: 'image' });
    // The start that writes each picture's place into the prompt; the generic adapter's does not.
    expect(entryFor(ADDED)).toMatchObject({ adapterKey: 'image-v1', adapterConfig: {} });
    expect(published(ADDED)).toMatchObject({ displayName: 'Muse Image 2.0', badge: 'New', recommended: false });
  });

  it('prices HappyWan Prime at 102 credits a second in 4K and leaves its other sizes alone', () => {
    for (const duration of [2, 5, 45]) {
      expect(quote('happywan-prime', { resolution: '4K', duration })).toBe(102 * duration);
      expect(getVideoCost('happywan-prime', { resolution: '4K', durationSeconds: duration })).toBe(102 * duration);
    }
    expect(quote('happywan-prime', { resolution: '480P', duration: 5 })).toBe(68);
    expect(quote('happywan-prime', { resolution: '1080P', duration: 2 })).toBe(112);
    const control = published('happywan-prime').controls.find((candidate) => candidate.key === 'resolution');
    expect(control).toMatchObject({ type: 'choice' });
    expect(control?.type === 'choice' && control.defaultValue).not.toBe('4K');
  });

  it('prices Kling 4.5 with reference pictures as it does without, takes nine and no tenth', () => {
    const elements = { referenceMode: 'elements', duration: 5 };
    expect(quote('kling-4.5-preview', { ...elements, resolution: '480p' }, pictures(1))).toBe(59);
    expect(quote('kling-4.5-preview', { ...elements, resolution: 'preview' }, pictures(9))).toBe(59);
    expect(quote('kling-4.5-preview', { ...elements, resolution: '1080p' }, pictures(9))).toBe(221);
    expect(() => quote('kling-4.5-preview', { ...elements, resolution: '480p' }, pictures(10))).toThrow();
    expect(entryFor('kling-4.5-preview').providerModelMap.reference).toBe('kling-4.5-preview/reference-to-video');
  });

  it('takes fourteen pictures on Nano Banana 2 and no fifteenth, at the same price', () => {
    expect(quote('nano-banana-2', { resolution: '1K', aspectRatio: '1:1' }, pictures(14))).toBe(8);
    expect(() => quote('nano-banana-2', { resolution: '1K', aspectRatio: '1:1' }, pictures(15))).toThrow();
  });

  it('names a provider model for every shape the code sends', () => {
    const operations = new Map(buildCodeGenerationModelOperations().map((operation) => [operation.modelId, operation]));
    for (const entry of manifest.entries) {
      expect(entry.providerModelMap, entry.modelId).toEqual(operations.get(entry.modelId)!.providerModelMap);
    }
  });

  it('uses only what installed apps already read, so it needs no app release to be offered', () => {
    for (const { modelId } of manifest.entries) {
      const descriptor = published(modelId);
      expect(descriptor.minClientSchemaVersion, modelId).toBe(before(modelId)?.publicDescriptor.minClientSchemaVersion ?? 1);
      for (const control of descriptor.controls) {
        expect(CLIENT_RENDERED_CONTROL_TYPES as readonly string[], `${modelId} ${control.key}`).toContain(control.type);
      }
    }
  });
});
