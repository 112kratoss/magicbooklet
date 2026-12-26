import type { GenerationModelDescriptor } from '@/lib/generation-model-catalog';

/**
 * The code build as it stood before release 2026-12-26-kling-4-5-draft
 * (kling-4-5-draft-manifest.test.ts). A release test written before it holds its entry to the
 * code build of its day, so it reads today's build through these and compares like with like. The
 * release changed Kling 4.5 Preview alone: its resolution choice offers 'preview' (Kie's 480p
 * draft, labelled Preview), its rate table prices 'preview' as 480p, and its provider map names
 * `finish`, `kling-4.5-preview/draft-to-video` (docs/model-api-references/kling-4-5-preview.md,
 * "Draft mode"). Each function fails when today's build is not the one this release made, so a
 * later change to the entry is caught here instead of being folded into this release's undo.
 */

const MODEL_ID = 'kling-4.5-preview';
const PREVIEW = 'preview';
const PREVIEW_RATE = 11.8;
const FINISH_PROVIDER_ID = 'kling-4.5-preview/draft-to-video';

function fail(what: string): never {
  throw new Error(`${MODEL_ID} is not the build release kling-4-5-draft-20261226 made: ${what}`);
}

export function descriptorBeforeKling45Draft<T extends GenerationModelDescriptor>(current: T): T {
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

export function operationBeforeKling45Draft<T extends OperationShape>(current: T): T {
  const operation = JSON.parse(JSON.stringify(current)) as T;
  if (operation.modelId !== MODEL_ID) return operation;
  const rate = operation.pricingConfig.rate as { config?: { table?: Record<string, unknown> } } | undefined;
  const table = rate?.config?.table;
  if (!table || table[PREVIEW] !== PREVIEW_RATE) fail(`its rate for preview is not ${PREVIEW_RATE}`);
  delete table[PREVIEW];
  if (operation.providerModelMap.finish !== FINISH_PROVIDER_ID) fail(`its finish is not ${FINISH_PROVIDER_ID}`);
  delete operation.providerModelMap.finish;
  return operation;
}

/** A whole code catalog read through descriptorBeforeKling45Draft. */
export function catalogBeforeKling45Draft<T extends { models: GenerationModelDescriptor[] }>(current: T): T {
  return { ...current, models: current.models.map((model) => descriptorBeforeKling45Draft(model)) };
}

/** The code operations read through operationBeforeKling45Draft. */
export function operationsBeforeKling45Draft<T extends OperationShape>(current: readonly T[]): T[] {
  return current.map((operation) => operationBeforeKling45Draft(operation));
}
