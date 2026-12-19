import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  CatalogError,
  buildGenerationModelCatalog,
  projectGenerationModelDescriptor,
  quoteGenerationModel,
} from '@/lib/generation-model-catalog';
import { getImageResolutionOptions as getClientImageResolutionOptions } from '@/lib/client-generation-models';
import { parsePublishedModelDescriptor } from '@/lib/generation-model-descriptor-parser';
import {
  buildCodeGenerationModelOperations,
  type GenerationModelOperationalConfig,
} from '@/lib/generation-model-runtime';
import { getImageResolutionOptions, getVideoCost } from '@/lib/models';
import {
  CLIENT_RENDERED_CONTROL_TYPES,
  CLIENT_RENDERED_INPUT_CONSTRAINT_TYPES,
  catalogConditionsMatch,
  catalogRunQuoteInput,
  type CatalogRunInputFact,
} from '../../ugc-mobile/lib/model-catalog/protocol';

/**
 * Release 2026-12-16-kie-rules: the two options the 2026-12-16 sync left out until the app had a
 * rule for them (docs/model-api-references/kie-resolution-rules-2026-12-16.md). Grok Imagine Video
 * and Video 1.5 offer 1080p at 8 credits a second, held by catalog input constraints both creators
 * and the quote read: Grok Imagine Video to one picture ("Only one is supported when the
 * resolution is 1080p"), Video 1.5 to text or a start frame alone (Kie's answer to paid runs on
 * 2026-12-18). GPT Image 2 offers 2:1, 1:2, 3:1, 1:3 and 9:21 and renders each shape at the sizes
 * Kie's pages allow.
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

const manifest = read('2026-12-16-kie-rules.json');
// The release this one follows: the 2026-12-19 Kie models, the newest release on main when this one
// was re-emitted (kie-sync-20261216 → seedance-preview-20261216 → kling-4-5-preview-20261216 →
// kie-models-20261219; it was first emitted on Kling 4.5 Preview). All four are published before
// this one.
const base = read('2026-12-19-kie-models.json');

const CHANGED = ['gpt-image-2', 'grok-imagine-video', 'grok-imagine-video-1.5'] as const;
type ChangedModelId = (typeof CHANGED)[number];

const catalogs = {
  web: buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 }),
  mobile: buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 }),
};
const operations = buildCodeGenerationModelOperations();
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
  models: catalogs.mobile.models.map((model) => published.get(model.id as ChangedModelId) ?? model),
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
  modelId: ChangedModelId,
  settings: Record<string, string | number | boolean>,
  inputs: CatalogRunInputFact[] = [],
): number {
  return quoteGenerationModel(catalogRunQuoteInput({
    kind: modelId === 'gpt-image-2' ? 'image' : 'video',
    modelId,
    catalogRevision: catalogs.mobile.revision,
    settings,
    inputs,
  }), { catalog: publishedCatalog, operations: publishedOperations }).costCredits;
}

function refusal(run: () => unknown): string {
  try {
    run();
  } catch (error) {
    if (error instanceof CatalogError) return Object.values(error.fieldErrors).join(' ') || error.message;
    throw error;
  }
  throw new Error('expected the quote to be refused');
}

const options = (modelId: ChangedModelId, key: string) => {
  const control = published.get(modelId)!.controls.find((candidate) => candidate.key === key);
  return control?.type === 'choice' ? control.options.map((option) => option.value) : [];
};

const picture: CatalogRunInputFact = { slot: 'imageReferences', kind: 'image' };
const startFrame: CatalogRunInputFact = { slot: 'startFrame', kind: 'image' };
const endFrame: CatalogRunInputFact = { slot: 'endFrame', kind: 'image' };
const times = (count: number, input: CatalogRunInputFact) => Array.from({ length: count }, () => input);

describe('kie-rules release', () => {
  it('chains onto the 2026-12-19 Kie models and changes the three models only', () => {
    expect(manifest.release.revision).toBe('kie-rules-20261216');
    expect(manifest.release.basedOnRevision).toBe(base.release.revision);
    expect(base.release.revision).toBe('kie-models-20261219');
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

  it("offers Kie's 1080p and GPT Image 2's new shapes", () => {
    expect(options('grok-imagine-video', 'resolution')).toEqual(['480p', '720p', '1080p']);
    expect(options('grok-imagine-video-1.5', 'resolution')).toEqual(['480p', '720p', '1080p']);
    expect(options('gpt-image-2', 'aspectRatio')).toEqual([
      'auto', '1:1', '5:4', '9:16', '21:9', '16:9', '4:3', '3:2', '4:5', '3:4', '2:3', '2:1', '1:2', '3:1', '1:3', '9:21',
    ]);
    expect(options('gpt-image-2', 'resolution')).toEqual(['1K', '2K', '4K']);
  });

  it('quotes Grok at 1080p for 8 credits a second, as production will from the stored entries', () => {
    const video = { aspectRatio: '16:9', resolution: '1080p' };
    expect(quote('grok-imagine-video', { ...video, mode: 'normal', duration: 6 })).toBe(48);
    expect(quote('grok-imagine-video', { ...video, mode: 'normal', duration: 30 })).toBe(240);
    expect(quote('grok-imagine-video-1.5', { ...video, duration: 8 })).toBe(64);
    expect(quote('grok-imagine-video-1.5', { ...video, duration: 15 })).toBe(120);
    // The lower tiers are as before: 2.4 and 4.5 a second.
    expect(quote('grok-imagine-video-1.5', { ...video, resolution: '480p', duration: 8 })).toBe(20);
    expect(quote('grok-imagine-video', { ...video, resolution: '720p', mode: 'normal', duration: 6 })).toBe(27);
  });

  it('holds a 1080p Grok run to one picture, and leaves 480p and 720p at seven', () => {
    const references = { aspectRatio: '16:9', duration: 6, mode: 'normal', referenceMode: 'elements' };
    expect(quote('grok-imagine-video', { ...references, resolution: '1080p' }, [picture])).toBe(48);
    expect(refusal(() => quote('grok-imagine-video', { ...references, resolution: '1080p' }, times(2, picture))))
      .toBe('Grok Imagine Video takes one picture at 1080p.');
    expect(quote('grok-imagine-video', { ...references, resolution: '720p' }, times(7, picture))).toBeGreaterThan(0);
  });

  it('holds Grok Imagine Video 1.5 at 1080p to text or a start frame alone, as Kie answered paid runs', () => {
    // Kie, 2026-12-18, refusing a picture beside a start frame and a start and end frame at 1080p:
    // "1080p is only supported for text-to-video or a single image used as the first frame".
    const NOT_AT_1080P = 'Grok Imagine Video 1.5 takes text or a start frame alone at 1080p.';
    const at = (referenceMode: string, resolution = '1080p') => ({ aspectRatio: '16:9', duration: 8, referenceMode, resolution });
    expect(quote('grok-imagine-video-1.5', at('frames'))).toBe(64);
    expect(quote('grok-imagine-video-1.5', at('frames'), [startFrame])).toBe(64);
    expect(quote('grok-imagine-video-1.5', at('elements'), [startFrame])).toBe(64);
    expect(refusal(() => quote('grok-imagine-video-1.5', at('frames'), [startFrame, endFrame]))).toBe(NOT_AT_1080P);
    expect(refusal(() => quote('grok-imagine-video-1.5', at('elements'), [picture]))).toBe(NOT_AT_1080P);
    expect(refusal(() => quote('grok-imagine-video-1.5', at('elements'), [picture, startFrame]))).toBe(NOT_AT_1080P);
    // 720p and below are as before: seven pictures, a start frame beside them, or both frames.
    expect(quote('grok-imagine-video-1.5', at('elements', '720p'), [...times(7, picture), startFrame])).toBeGreaterThan(0);
    expect(quote('grok-imagine-video-1.5', at('frames', '720p'), [startFrame, endFrame])).toBeGreaterThan(0);

    // Workflows and templates count pictures by kind: a frames run's first picture is its start
    // frame and its second its end frame, and a references run's pictures are pictures.
    const byKind = (settings: Record<string, string | number>, images: number) => quoteGenerationModel({
      kind: 'video',
      modelId: 'grok-imagine-video-1.5',
      catalogRevision: catalogs.mobile.revision,
      settings,
      inputCounts: { images },
    }, { catalog: publishedCatalog, operations: publishedOperations }).costCredits;
    expect(byKind(at('frames'), 1)).toBe(64);
    expect(refusal(() => byKind(at('frames'), 2))).toBe(NOT_AT_1080P);
    expect(refusal(() => byKind(at('elements'), 1))).toBe(NOT_AT_1080P);
    // A client too old to send the mode is read as a references run when it sends pictures.
    const { referenceMode: _mode, ...noMode } = at('elements');
    expect(refusal(() => byKind(noMode, 1))).toBe(NOT_AT_1080P);
  });

  it("renders GPT Image 2's shapes at the sizes Kie's pages allow, here and on the create pages", () => {
    const sizes: Record<string, readonly string[]> = {
      auto: ['1K'],
      '1:1': ['1K', '2K'],
      '5:4': ['1K', '4K'],
      '4:5': ['1K', '4K'],
      '3:1': ['1K'],
      '1:3': ['1K'],
      '9:21': ['1K'],
      '2:1': ['1K', '2K', '4K'],
      '1:2': ['1K', '2K', '4K'],
      '16:9': ['1K', '2K', '4K'],
    };
    const prices: Record<string, number> = { '1K': 6, '2K': 10, '4K': 16 };
    for (const [aspectRatio, allowed] of Object.entries(sizes)) {
      expect(getImageResolutionOptions('gpt-image-2', aspectRatio), aspectRatio).toEqual(allowed);
      expect(getClientImageResolutionOptions('gpt-image-2', aspectRatio), aspectRatio).toEqual(allowed);
      for (const resolution of ['1K', '2K', '4K']) {
        const run = () => quote('gpt-image-2', { aspectRatio, resolution });
        if (allowed.includes(resolution)) {
          expect(run(), `${aspectRatio} ${resolution}`).toBe(prices[resolution]);
        } else {
          expect(refusal(run), `${aspectRatio} ${resolution}`).toMatch(/^GPT Image 2 renders .* only\.$/);
        }
      }
    }
  });

  it('prices a start that arrives without a quote from the same tables', () => {
    expect(getVideoCost('grok-imagine-video', { resolution: '1080p', durationSeconds: 6 })).toBe(48);
    expect(getVideoCost('grok-imagine-video-1.5', { resolution: '1080p', durationSeconds: 8 })).toBe(64);
    expect(getVideoCost('grok-imagine-video-1.5', { resolution: '720p', durationSeconds: 15 })).toBe(68);
  });

  it('uses only what installed apps already read, so it needs no app release', () => {
    for (const modelId of CHANGED) {
      const descriptor = published.get(modelId)!;
      expect(descriptor.minClientSchemaVersion, modelId).toBe(1);
      for (const control of descriptor.controls) {
        expect(CLIENT_RENDERED_CONTROL_TYPES as readonly string[], `${modelId} ${control.key}`).toContain(control.type);
      }
      for (const constraint of descriptor.inputConstraints ?? []) {
        expect(CLIENT_RENDERED_INPUT_CONSTRAINT_TYPES as readonly string[], modelId).toContain(constraint.type);
      }
    }
    // The 1080p caps are the shape Wan 2.7's reference cap has shipped in: a total count with
    // setting conditions, which the app's creator matches against its own settings. The app's
    // parser has taken a cap of 0 since its catalog v2 (2026-07-24).
    const [oneOnly] = published.get('grok-imagine-video')!.inputConstraints ?? [];
    expect(oneOnly).toMatchObject({ type: 'total-count', slotKeys: ['imageReferences'], max: 1 });
    expect(catalogConditionsMatch(oneOnly.conditions, { resolution: '1080p', referenceMode: 'elements' })).toBe(true);
    expect(catalogConditionsMatch(oneOnly.conditions, { resolution: '1080p', referenceMode: 'frames' })).toBe(false);
    expect(catalogConditionsMatch(oneOnly.conditions, { resolution: '720p', referenceMode: 'elements' })).toBe(false);
    const [noPictures, noEndFrame] = published.get('grok-imagine-video-1.5')!.inputConstraints ?? [];
    expect(noPictures).toMatchObject({ type: 'total-count', slotKeys: ['imageReferences'], max: 0 });
    expect(catalogConditionsMatch(noPictures.conditions, { resolution: '1080p', referenceMode: 'elements' })).toBe(true);
    expect(catalogConditionsMatch(noPictures.conditions, { resolution: '1080p', referenceMode: 'frames' })).toBe(false);
    expect(noEndFrame).toMatchObject({ type: 'total-count', slotKeys: ['endFrame'], max: 0 });
    expect(catalogConditionsMatch(noEndFrame.conditions, { resolution: '1080p', referenceMode: 'frames' })).toBe(true);
    expect(catalogConditionsMatch(noEndFrame.conditions, { resolution: '720p', referenceMode: 'frames' })).toBe(false);
  });
});
