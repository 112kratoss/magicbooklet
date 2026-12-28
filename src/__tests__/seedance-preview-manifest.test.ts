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
import { descriptorBeforeSeedancePreview, operationBeforeSeedancePreview } from './fixtures/seedance-preview-2026-12-16';
import { catalogBeforeReferenceHandles } from './fixtures/reference-handles-2026-12-28';

/**
 * Release 2026-12-16-seedance-preview (owner, 2026-12-16): Kie's draft mode for Seedance 2.5,
 * offered as the resolution "Preview" (a 480p run sent with `draft: true`, billed as 480p), and
 * the finish model `bytedance/seedance-2-5-draft` that renders a preview again at 1080p or 4k
 * (docs/model-api-references/seedance-2-5-draft-2026-12-16.md). It changes Seedance 2.5 alone and
 * leaves every price it had where it was.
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

const manifest = read('2026-12-16-seedance-preview.json');
const base = read('2026-12-16-kie-sync.json');
const MODEL_ID = 'seedance-2-5';

const released = manifest.entries.find((entry) => entry.modelId === MODEL_ID)!;
const before = base.entries.find((entry) => entry.modelId === MODEL_ID)!;
const catalogs = {
  web: catalogBeforeReferenceHandles(buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 })),
  mobile: catalogBeforeReferenceHandles(buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 })),
};
const codeOperation = buildCodeGenerationModelOperations().find((operation) => operation.modelId === MODEL_ID)!;

// The entry as production's catalog store reads it back, then quotes it.
const published = projectGenerationModelDescriptor(parsePublishedModelDescriptor(
  released.publicDescriptor,
  MODEL_ID,
  manifest.release.schemaVersion,
  { web: released.webEnabled, mobile: released.mobileEnabled },
), 2);
const publishedOperation: GenerationModelOperationalConfig = {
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
};
const publishedCatalog = {
  ...catalogs.mobile,
  models: catalogs.mobile.models.map((model) => (model.id === MODEL_ID ? published : model)),
};

function quote(settings: Record<string, string | number | boolean>, inputs: CatalogRunInputFact[] = []) {
  return quoteGenerationModel(catalogRunQuoteInput({
    kind: 'video',
    modelId: MODEL_ID,
    catalogRevision: catalogs.mobile.revision,
    settings: { aspectRatio: '16:9', ...settings },
    inputs,
  }), { catalog: publishedCatalog, operations: new Map([[MODEL_ID, publishedOperation]]) }).costCredits;
}

const clip = (seconds: number): CatalogRunInputFact => ({ slot: 'videoReferences', kind: 'video', durationSeconds: seconds });

describe('seedance-preview release', () => {
  it('chains onto kie-sync and changes Seedance 2.5 alone', () => {
    expect(manifest.release.revision).toBe('seedance-preview-20261216');
    expect(manifest.release.basedOnRevision).toBe(base.release.revision);
    expect(base.release.revision).toBe('kie-sync-20261216');
    expect(manifest.release.schemaVersion).toBe(2);
    expect(manifest.mode).toBe('clone-active');
    expect(manifest.entries.map((entry) => entry.modelId)).toEqual([MODEL_ID]);
    expect(manifest.addsModelIds).toBeUndefined();
    expect([...manifest.expectedModelIds].sort()).toEqual(
      [...new Set([...base.expectedModelIds, ...(base.addsModelIds ?? [])])].sort(),
    );
    expect(manifest.defaults).toEqual(base.defaults);
  });

  it('is the code build', () => {
    const { schemaVersion, ...publicDescriptor } = released.publicDescriptor;
    expect(schemaVersion).toBe(2);
    const platformCatalog = released.mobileEnabled ? catalogs.mobile : catalogs.web;
    expect(publicDescriptor).toEqual(platformCatalog.models.find((model) => model.id === MODEL_ID));
    expect(released.adapterKey).toBe(codeOperation.adapterKey);
    expect(released.adapterConfig).toEqual(codeOperation.adapterConfig);
    expect(released.providerModelMap).toEqual(codeOperation.providerModelMap);
    expect(released.pricingStrategy).toBe(codeOperation.pricingStrategy);
    expect(released.pricingConfig).toEqual(codeOperation.pricingConfig);
    expect(released.validationStrategy).toBe(codeOperation.validationStrategy);
  });

  it("differs from kie-sync's entry by the Preview option, its 480p rates and the finish model, and nothing else", () => {
    // The fixture takes those three away and fails unless they are what this release added.
    const withoutSchemaVersion = (descriptor: object) => Object.fromEntries(
      Object.entries(descriptor).filter(([key]) => key !== 'schemaVersion'),
    );
    expect(descriptorBeforeSeedancePreview(withoutSchemaVersion(released.publicDescriptor) as never))
      .toEqual(withoutSchemaVersion(before.publicDescriptor));
    const undone = operationBeforeSeedancePreview(released);
    expect(undone.pricingConfig).toEqual(before.pricingConfig);
    expect(undone.providerModelMap).toEqual(before.providerModelMap);
    expect(released.adapterConfig).toEqual(before.adapterConfig);
    expect(released.validationConfig).toEqual(before.validationConfig);
  });

  it('offers Preview last, under its name, and still opens on 480p', () => {
    const control = published.controls.find((candidate) => candidate.key === 'resolution');
    expect(control?.type).toBe('choice');
    if (control?.type !== 'choice') return;
    expect(control.options).toEqual([
      { value: '480p', label: '480p' },
      { value: '720p', label: '720p' },
      { value: '1080p', label: '1080p' },
      { value: '4k', label: '4k' },
      { value: 'preview', label: 'Preview' },
    ]);
    expect(control.defaultValue).toBe('480p');
  });

  it('prices a preview as a 480p run, and leaves every other price where it was', () => {
    // 28 a second without a clip; 17 a second over the output and the clips' seconds with one.
    expect(quote({ resolution: 'preview', duration: 5, sound: true })).toBe(140);
    expect(quote({ resolution: 'preview', duration: 5, sound: true }, [clip(4)])).toBe(153);
    expect(quote({ resolution: '480p', duration: 5, sound: true })).toBe(140);
    expect(quote({ resolution: '1080p', duration: 5, sound: true })).toBe(790);
    expect(quote({ resolution: '4k', duration: 5, sound: true })).toBe(1255);
    expect(quote({ resolution: '4k', duration: 5, sound: true }, [clip(4)])).toBe(1395);
  });

  it('prices a preview that arrives without a quote from the same table', () => {
    expect(getVideoCost(MODEL_ID, { resolution: 'preview', durationSeconds: 5 })).toBe(140);
    expect(getVideoCost(MODEL_ID, { resolution: '480p', durationSeconds: 5 })).toBe(140);
  });

  it('names the finish model, which the finish reads strictly and never falls back from', () => {
    expect(released.providerModelMap).toEqual({
      default: 'bytedance/seedance-2-5',
      finish: 'bytedance/seedance-2-5-draft',
    });
  });

  it('uses only what installed apps already read, so it needs no app release to be offered', () => {
    expect(published.minClientSchemaVersion).toBe(1);
    for (const control of published.controls) {
      expect(CLIENT_RENDERED_CONTROL_TYPES as readonly string[], control.key).toContain(control.type);
    }
  });
});
