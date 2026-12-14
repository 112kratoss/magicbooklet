import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  CatalogError,
  buildGenerationModelCatalog,
  projectGenerationModelDescriptor,
  quoteGenerationModel,
  type GenerationModelDescriptor,
} from '@/lib/generation-model-catalog';
import { parsePublishedModelDescriptor } from '@/lib/generation-model-descriptor-parser';
import {
  buildCodeGenerationModelOperations,
  type GenerationModelOperationalConfig,
} from '@/lib/generation-model-runtime';
import { VEO_REFERENCE_MODES, VEO_RETIRED_MODES, VIDEO_MODELS, getVideoCost, isRetiredVeoMode } from '@/lib/models';
import {
  CLIENT_RENDERED_CONTROL_TYPES,
  catalogConditionsMatch,
  catalogRunQuoteInput,
  type CatalogRunInputFact,
} from '../../ugc-mobile/lib/model-catalog/protocol';

import { descriptorBeforeVeoLiteOnly, operationBeforeVeoLiteOnly } from './fixtures/veo-lite-only-2026-12-14';

/**
 * Release 2026-12-14-veo-lite-only: Veo 3.1 offers its Lite tier alone. Kie's spec says "veo3_fast
 * and veo3 are no longer available as of 2026-12-09; please use veo3_lite", and its market page
 * prices Lite and nothing else (docs/model-api-references/veo-3-1.md, "Fast and Quality retired",
 * read 2026-12-14). Until this release both creators offered two tiers Kie no longer runs. The
 * entry must equal the code build, and change the tiers alone: Lite's price, the slots, the
 * aspect-ratio rule and the platforms stay as production has them.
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

const manifest = read('2026-12-14-veo-lite-only.json');
// The release production ran on 2026-12-14 (/api/model-catalog/v1/current).
const base = read('2026-12-13-ltx-vidu-mobile.json');
// Production's entry until this release: the last release that carried Veo 3.1.
const previous = read('2026-10-30-veo-quality-references.json').entries.find((entry) => entry.modelId === 'veo-3.1')!;

const catalog = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 });
const operations = buildCodeGenerationModelOperations();
const released = manifest.entries.find((entry) => entry.modelId === 'veo-3.1')!;
// The descriptor as production's catalog store reads it back from the release.
const published = projectGenerationModelDescriptor(parsePublishedModelDescriptor(
  released.publicDescriptor,
  'veo-3.1',
  manifest.release.schemaVersion,
  { web: released.webEnabled, mobile: released.mobileEnabled },
), 2);

// The release's own entry, as production's catalog will serve and quote it once it is published.
const publishedCatalog = { ...catalog, models: catalog.models.map((model) => (model.id === 'veo-3.1' ? published : model)) };
const publishedOperations = new Map<string, GenerationModelOperationalConfig>([['veo-3.1', {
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
}]]);

/** Quotes a Veo 3.1 run as both creators ask for it, against the release's own entry. */
function quoteRun(settings: Record<string, string | number | boolean>, inputs: CatalogRunInputFact[] = []) {
  return quoteGenerationModel(catalogRunQuoteInput({
    kind: 'video',
    modelId: 'veo-3.1',
    catalogRevision: catalog.revision,
    settings,
    inputs,
  }), { catalog: publishedCatalog, operations: publishedOperations });
}

function refusal(run: () => unknown): Record<string, string> {
  try {
    run();
  } catch (error) {
    if (error instanceof CatalogError) return error.fieldErrors;
    throw error;
  }
  throw new Error('expected the quote to be refused');
}

const picture: CatalogRunInputFact = { slot: 'imageReferences', kind: 'image' };
const startFrame: CatalogRunInputFact = { slot: 'startFrame', kind: 'image' };
const endFrame: CatalogRunInputFact = { slot: 'endFrame', kind: 'image' };
const times = (count: number, input: CatalogRunInputFact) => Array.from({ length: count }, () => input);
const run = (mode: string, referenceMode: string, extra: Record<string, string> = {}) => ({
  aspectRatio: '16:9', resolution: '720p', duration: 8, mode, referenceMode, ...extra,
});

describe('veo-lite-only release', () => {
  it('chains onto the release production is running and changes Veo 3.1 only', () => {
    expect(manifest.release.revision).toBe('veo-lite-only-20261214');
    expect(manifest.release.basedOnRevision).toBe(base.release.revision);
    expect(base.release.revision).toBe('ltx-vidu-mobile-20261213');
    expect(manifest.release.schemaVersion).toBe(2);
    expect(manifest.mode).toBe('clone-active');
    expect(manifest.entries.map((entry) => entry.modelId)).toEqual(['veo-3.1']);
    expect(manifest.addsModelIds).toBeUndefined();
    expect([...manifest.expectedModelIds].sort()).toEqual([...new Set([...base.expectedModelIds, ...(base.addsModelIds ?? [])])].sort());
    expect(manifest.defaults).toEqual(base.defaults);
  });

  it('is the code build', () => {
    const operation = operations.find((candidate) => candidate.modelId === 'veo-3.1')!;
    const { schemaVersion, ...publicDescriptor } = released.publicDescriptor;
    expect(schemaVersion).toBe(2);
    expect(publicDescriptor).toEqual(catalog.models.find((model) => model.id === 'veo-3.1'));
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

  it('changes the tiers and nothing else: no Lite price, slot, aspect-ratio rule or platform', () => {
    // The fixtures the earlier release tests read today's build through, against production's entry.
    expect({
      ...operationBeforeVeoLiteOnly(released),
      publicDescriptor: descriptorBeforeVeoLiteOnly(released.publicDescriptor as unknown as GenerationModelDescriptor),
    }).toEqual(previous);
  });

  it('offers Lite alone, with its pictures and its frames', () => {
    const variants = published.controls.find((control) => control.key === 'mode');
    expect(variants?.type === 'choice' && variants.options).toEqual([{ value: 'veo3_lite', label: 'Lite' }]);
    expect(variants?.type === 'choice' && variants.defaultValue).toBe('veo3_lite');
    expect(VIDEO_MODELS['veo-3.1'].modeOptions.map((option) => option.value)).toEqual(['veo3_lite']);
    expect(VEO_REFERENCE_MODES).toEqual(['veo3_lite']);
    expect(released.providerModelMap).toEqual({ default: 'veo3_lite', veo3_lite: 'veo3_lite' });

    const modes = published.inputModes ?? [];
    const opens = (key: string, settings: Record<string, string>) => {
      const mode = modes.find((candidate) => candidate.key === key);
      if (!mode) throw new Error(`veo-3.1 publishes no ${key} mode`);
      return catalogConditionsMatch(mode.conditions, settings);
    };
    expect(opens('references', { mode: 'veo3_lite', referenceMode: 'elements' })).toBe(true);
    expect(opens('frames', { mode: 'veo3_lite', referenceMode: 'frames' })).toBe(true);
    // A draft saved on a retired tier opens no pictures, as on Quality before.
    for (const retired of VEO_RETIRED_MODES) {
      expect(opens('references', { mode: retired, referenceMode: 'elements' }), retired).toBe(false);
    }
  });

  it('quotes Lite at the credits Kie lists, as production will from the stored descriptor', () => {
    // pricingDesc, read 2026-12-14: 720P 30, 1080P 35, 4K 150 a video, for text, image and reference runs.
    expect(quoteRun(run('veo3_lite', 'frames')).costCredits).toBe(30);
    expect(quoteRun(run('veo3_lite', 'frames', { resolution: '1080p' }), [startFrame]).costCredits).toBe(35);
    expect(quoteRun(run('veo3_lite', 'frames', { resolution: '4k' }), [startFrame, endFrame]).costCredits).toBe(150);
    expect(quoteRun(run('veo3_lite', 'elements'), times(3, picture)).costCredits).toBe(30);
    expect(quoteRun(run('veo3_lite', 'elements', { resolution: '1080p' }), [picture]).costCredits).toBe(35);
    // The start prices a run that arrives without a quote from the same table.
    for (const resolution of ['720p', '1080p', '4k'] as const) {
      expect(getVideoCost('veo-3.1', { mode: 'veo3_lite', resolution, durationSeconds: 8 }))
        .toBe(quoteRun(run('veo3_lite', 'frames', { resolution })).costCredits);
    }
    expect(refusal(() => quoteRun(run('veo3_lite', 'elements'), times(4, picture))).imageReferences)
      .toBe('Reference images supports up to 3.');
    expect(refusal(() => quoteRun(run('veo3_lite', 'elements', { aspectRatio: 'Auto' }), [picture])).aspectRatio)
      .toBe('Veo 3.1 renders reference runs at 16:9 or 9:16 only.');
  });

  it.each([...VEO_RETIRED_MODES])('refuses a run that still names %s, at the quote', (retired) => {
    expect(isRetiredVeoMode(retired)).toBe(true);
    expect(Object.keys(refusal(() => quoteRun(run(retired, 'frames'))))).toContain('mode');
    expect(Object.keys(refusal(() => quoteRun(run(retired, 'elements'), [picture])))).toContain('mode');
  });

  it('uses only what installed apps already read, so it needs no app release', () => {
    // The descriptor is production's entry with two options fewer on a choice control and one value
    // fewer in the references gate (above), so nothing is new to the apps: a one-option choice and an
    // `in` list of one are read by both parsers as any other.
    expect(published.minClientSchemaVersion).toBe(1);
    for (const control of published.controls) {
      expect(CLIENT_RENDERED_CONTROL_TYPES as readonly string[]).toContain(control.type);
    }
    for (const condition of (published.inputModes ?? []).flatMap((mode) => mode.conditions ?? [])) {
      expect(['equals', 'in']).toContain(condition.operator);
      if (condition.operator === 'in') expect(Array.isArray(condition.value) && condition.value.length > 0).toBe(true);
    }
  });
});
