import type { GenerationModelDescriptor } from '@/lib/generation-model-catalog';

/**
 * The code build as it stood before release 2026-12-16-seedance-preview
 * (seedance-preview-manifest.test.ts). A release test written before it holds its entries to
 * the code build of its day, so it reads today's build through these and compares like with
 * like. The release changed Seedance 2.5 alone: its resolution choice offers 'preview' (Kie's
 * 480p draft, labelled Preview), its two rate tables price 'preview' as 480p, and its provider
 * map names `finish`, `bytedance/seedance-2-5-draft`
 * (docs/model-api-references/seedance-2-5-draft-2026-12-16.md). Each function fails when today's
 * build is not the one this release made, so a later change to the entry is caught here instead
 * of being folded into this release's undo.
 */

const MODEL_ID = 'seedance-2-5';
const PREVIEW = 'preview';
const PREVIEW_RATES = { noReference: 28, withReference: 17 } as const;
const FINISH_PROVIDER_ID = 'bytedance/seedance-2-5-draft';

function fail(what: string): never {
  throw new Error(`${MODEL_ID} is not the build release seedance-preview-20261216 made: ${what}`);
}

export function descriptorBeforeSeedancePreview<T extends GenerationModelDescriptor>(current: T): T {
  const descriptor = JSON.parse(JSON.stringify(current)) as T;
  if (descriptor.id !== MODEL_ID) return descriptor;
  const control = descriptor.controls.find((candidate) => candidate.key === 'resolution');
  if (!control || control.type !== 'choice') fail('it has no resolution choice');
  const option = control.options.find((candidate) => candidate.value === PREVIEW);
  if (!option || option.label !== 'Preview') fail('its resolution does not offer Preview');
  if (control.defaultValue === PREVIEW) fail('it opens on Preview');
  control.options = control.options.filter((candidate) => candidate.value !== PREVIEW);
  return descriptor;
}

interface OperationShape {
  modelId: string;
  pricingConfig: Record<string, unknown>;
  providerModelMap: Record<string, string>;
}

export function operationBeforeSeedancePreview<T extends OperationShape>(current: T): T {
  const operation = JSON.parse(JSON.stringify(current)) as T;
  if (operation.modelId !== MODEL_ID) return operation;
  const rates = operation.pricingConfig.rates;
  if (!rates || typeof rates !== 'object') fail('its pricing has no rates');
  for (const [table, rate] of Object.entries(PREVIEW_RATES)) {
    const rows = (rates as Record<string, Record<string, unknown>>)[table];
    if (!rows || rows[PREVIEW] !== rate) fail(`its ${table} rate for preview is not ${rate}`);
    delete rows[PREVIEW];
  }
  if (operation.providerModelMap.finish !== FINISH_PROVIDER_ID) fail(`its finish is not ${FINISH_PROVIDER_ID}`);
  delete operation.providerModelMap.finish;
  return operation;
}

/** A whole code catalog read through descriptorBeforeSeedancePreview. */
export function catalogBeforeSeedancePreview<T extends { models: GenerationModelDescriptor[] }>(current: T): T {
  return { ...current, models: current.models.map((model) => descriptorBeforeSeedancePreview(model)) };
}

/** The code operations read through operationBeforeSeedancePreview. */
export function operationsBeforeSeedancePreview<T extends OperationShape>(current: readonly T[]): T[] {
  return current.map((operation) => operationBeforeSeedancePreview(operation));
}
