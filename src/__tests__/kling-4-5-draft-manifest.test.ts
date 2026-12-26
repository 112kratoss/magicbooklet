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
import { operationsBeforeKieAdditions } from './fixtures/kie-additions-2026-12-26';
import { descriptorBeforeKling45Draft, operationBeforeKling45Draft } from './fixtures/kling-4-5-draft-2026-12-26';

/**
 * Release 2026-12-26-kling-4-5-draft (owner, 2026-12-26): Kie's draft mode for Kling 4.5 Preview,
 * offered as the resolution "Preview" (a 480p run sent with `draft: true`, billed as 480p), and
 * the finish model `kling-4.5-preview/draft-to-video` that renders a preview again at 1080p
 * (docs/model-api-references/kling-4-5-preview.md, "Draft mode"). It changes that model alone and
 * leaves every price it had where it was. That the entry is the code build is
 * generation-model-catalog-drift.test.ts's to hold.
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

const manifest = read('2026-12-26-kling-4-5-draft.json');
// The release production ran on 2026-12-26 (/api/model-catalog/v1/current), which re-published
// every model on offer, this one among them.
const base = read('2026-12-25-model-lists.json');
const MODEL_ID = 'kling-4.5-preview';

const released = manifest.entries.find((entry) => entry.modelId === MODEL_ID)!;
const before = base.entries.find((entry) => entry.modelId === MODEL_ID)!;
const mobileCatalog = buildGenerationModelCatalog({ platform: 'mobile', schemaVersion: 2 });
// Today's build, read as it stood before kie-additions-20261226 gave the model reference pictures.
const codeOperation = operationsBeforeKieAdditions(buildCodeGenerationModelOperations()).find((operation) => operation.modelId === MODEL_ID)!;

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
  ...mobileCatalog,
  models: mobileCatalog.models.map((model) => (model.id === MODEL_ID ? published : model)),
};

function quote(settings: Record<string, string | number | boolean>, inputs: CatalogRunInputFact[] = []) {
  return quoteGenerationModel(catalogRunQuoteInput({
    kind: 'video',
    modelId: MODEL_ID,
    catalogRevision: mobileCatalog.revision,
    settings: { aspectRatio: '16:9', ...settings },
    inputs,
  }), { catalog: publishedCatalog, operations: new Map([[MODEL_ID, publishedOperation]]) }).costCredits;
}

describe('kling-4-5-draft-20261226 release', () => {
  it('chains onto the release production runs and changes Kling 4.5 Preview alone', () => {
    expect(manifest.release).toMatchObject({
      revision: 'kling-4-5-draft-20261226', basedOnRevision: 'model-lists-20261225', schemaVersion: 2,
    });
    expect(base.release.revision).toBe('model-lists-20261225');
    expect(manifest.mode).toBe('clone-active');
    expect(manifest.entries.map((entry) => entry.modelId)).toEqual([MODEL_ID]);
    expect(manifest.addsModelIds).toBeUndefined();
    expect([...manifest.expectedModelIds].sort()).toEqual([...base.expectedModelIds].sort());
    expect(manifest.defaults).toEqual(base.defaults);
  });

  it("differs from production's entry by the Preview option, its 480p rate and the finish model, and nothing else", () => {
    // The fixture takes those three away and fails unless they are what this release added.
    const undone = {
      ...operationBeforeKling45Draft(released),
      publicDescriptor: descriptorBeforeKling45Draft(released.publicDescriptor as never),
    };
    expect(undone).toEqual(before);
  });

  it('offers Preview last, under its name, and still opens on 480p', () => {
    const control = published.controls.find((candidate) => candidate.key === 'resolution');
    expect(control?.type).toBe('choice');
    if (control?.type !== 'choice') return;
    expect(control.options).toEqual([
      { value: '480p', label: '480p' },
      { value: '1080p', label: '1080p' },
      { value: 'preview', label: 'Preview' },
    ]);
    expect(control.defaultValue).toBe('480p');
  });

  it('prices a preview as a 480p run at every length, text and frames alike, and leaves the other prices where they were', () => {
    // "A draft costs the same as a regular 480p video": 11.8 a second, rounded up.
    for (let duration = 3; duration <= 45; duration += 1) {
      expect(quote({ resolution: 'preview', duration })).toBe(Math.ceil((118 * duration) / 10));
      expect(quote({ resolution: '480p', duration })).toBe(Math.ceil((118 * duration) / 10));
      expect(quote({ resolution: '1080p', duration })).toBe(Math.ceil((442 * duration) / 10));
    }
    const frames: CatalogRunInputFact[] = [{ slot: 'startFrame', kind: 'image' }, { slot: 'endFrame', kind: 'image' }];
    expect(quote({ resolution: 'preview', duration: 5, referenceMode: 'frames' }, frames)).toBe(59);
  });

  it('prices a preview that arrives without a quote from the same table', () => {
    expect(getVideoCost(MODEL_ID, { resolution: 'preview', durationSeconds: 5 })).toBe(59);
    expect(getVideoCost(MODEL_ID, { resolution: '480p', durationSeconds: 5 })).toBe(59);
  });

  it('names the finish model, which the finish reads strictly and never falls back from', () => {
    expect(released.providerModelMap).toEqual({
      default: 'kling-4.5-preview/text-to-video',
      text: 'kling-4.5-preview/text-to-video',
      image: 'kling-4.5-preview/image-to-video',
      finish: 'kling-4.5-preview/draft-to-video',
    });
    expect(released.providerModelMap).toEqual(codeOperation.providerModelMap);
  });

  it('uses only what installed apps already read, so it needs no app release to be offered', () => {
    expect(published.minClientSchemaVersion).toBe(1);
    for (const control of published.controls) {
      expect(CLIENT_RENDERED_CONTROL_TYPES as readonly string[], control.key).toContain(control.type);
    }
  });
});
