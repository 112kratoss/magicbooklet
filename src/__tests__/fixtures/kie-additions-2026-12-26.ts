import type { GenerationModelDescriptor } from '@/lib/generation-model-catalog';

/**
 * The code build as it stood before release 2026-12-26-kie-additions (kie-additions-manifest.test.ts).
 * A release test written before it holds its entries to the code build of its day, so it reads
 * today's build through these and compares like with like. The release changed three models that
 * older releases hold (and added Muse Image 2.0, which none does):
 *
 * - Nano Banana 2 takes fourteen pictures, where it took ten.
 * - HappyWan Prime renders 4K, at 102 credits a second.
 * - Kling 4.5 Preview takes one to nine reference pictures on
 *   `kling-4.5-preview/reference-to-video`, so it gained the input switch, the references mode, the
 *   picture count and the provider id.
 *
 * Each function fails when today's build is not the one this release made, so a later change to an
 * entry is caught here instead of being folded into this release's undo.
 */

const REFERENCE_PROVIDER_ID = 'kling-4.5-preview/reference-to-video';
const NO_REFERENCES = 'Reusable references are not available for this model yet.';

function fail(modelId: string, what: string): never {
  throw new Error(`${modelId} is not the build release kie-additions-20261226 made: ${what}`);
}

export function descriptorBeforeKieAdditions<T extends GenerationModelDescriptor>(current: T): T {
  const descriptor = JSON.parse(JSON.stringify(current)) as T;
  if (descriptor.id === 'nano-banana-2') {
    const slot = descriptor.inputModes?.flatMap((mode) => mode.slots).find(({ key }) => key === 'imageReferences');
    if (descriptor.inputs.imageReferences?.max !== 14 || slot?.max !== 14) fail(descriptor.id, 'it does not take fourteen pictures');
    descriptor.inputs.imageReferences.max = 10;
    slot.max = 10;
  }
  if (descriptor.id === 'happywan-prime') {
    const control = descriptor.controls.find(({ key }) => key === 'resolution');
    if (control?.type !== 'choice' || control.options.at(-1)?.value !== '4K') fail(descriptor.id, 'its last resolution is not 4K');
    if (control.defaultValue === '4K') fail(descriptor.id, 'it opens on 4K');
    control.options = control.options.slice(0, -1);
  }
  if (descriptor.id === 'kling-4.5-preview') {
    const [frames, references, ...others] = descriptor.inputModes ?? [];
    if (frames?.key !== 'frames' || references?.key !== 'references' || others.length > 0) fail(descriptor.id, 'its inputs are not frames, then references');
    if (descriptor.inputs.imageReferences?.max !== 9) fail(descriptor.id, 'it does not take nine pictures');
    if (descriptor.controls.at(-1)?.key !== 'referenceMode') fail(descriptor.id, 'its last control is not the input switch');
    descriptor.inputModes = [frames];
    descriptor.inputs.imageReferences = null;
    descriptor.controls = descriptor.controls.slice(0, -1);
  }
  return descriptor;
}

interface OperationShape {
  modelId: string;
  pricingConfig: Record<string, unknown>;
  providerModelMap: Record<string, string>;
  validationConfig: Record<string, unknown>;
}

export function operationBeforeKieAdditions<T extends OperationShape>(current: T): T {
  const operation = JSON.parse(JSON.stringify(current)) as T;
  if (operation.modelId === 'happywan-prime') {
    const rate = operation.pricingConfig.rate as { config?: { table?: Record<string, unknown> } } | undefined;
    const table = rate?.config?.table;
    if (table?.['4K'] !== 102) fail(operation.modelId, 'its rate for 4K is not 102');
    delete table['4K'];
  }
  if (operation.modelId === 'kling-4.5-preview') {
    if (operation.providerModelMap.reference !== REFERENCE_PROVIDER_ID) fail(operation.modelId, `its reference id is not ${REFERENCE_PROVIDER_ID}`);
    delete operation.providerModelMap.reference;
    const rules = operation.validationConfig.rules as Array<Record<string, unknown>>;
    const cap = rules.find((rule) => rule.slotKey === 'images' && rule.max === 9);
    if (!cap) fail(operation.modelId, 'no rule caps its references at nine');
    cap.max = 0;
    cap.message = NO_REFERENCES;
  }
  return operation;
}

/** A whole code catalog read through descriptorBeforeKieAdditions. */
export function catalogBeforeKieAdditions<T extends { models: GenerationModelDescriptor[] }>(current: T): T {
  return { ...current, models: current.models.map((model) => descriptorBeforeKieAdditions(model)) };
}

/** The code operations read through operationBeforeKieAdditions. */
export function operationsBeforeKieAdditions<T extends OperationShape>(current: readonly T[]): T[] {
  return current.map((operation) => operationBeforeKieAdditions(operation));
}
