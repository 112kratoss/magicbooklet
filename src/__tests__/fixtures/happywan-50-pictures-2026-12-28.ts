import type { GenerationModelDescriptor } from '@/lib/generation-model-catalog';

/**
 * The code build as it stood before release 2026-12-28-happywan-50-pictures
 * (happywan-50-pictures-manifest.test.ts). A release test written before it holds its entries to
 * the code build of its day, so it reads today's build through these and compares like with like.
 * The release changed two models: HappyWan and HappyWan Prime take 50 reference pictures and 10
 * tracks, and HappyWan 10 clips, where both had Wan 3.0's 10, 5 and 5.
 *
 * Each function fails when today's build is not the one this release made, so a later change to an
 * entry is caught here instead of being folded into this release's undo.
 */

const COUNTS: Record<string, Record<string, { was: number; is: number }>> = {
  'happywan': {
    imageReferences: { was: 10, is: 50 },
    videoReferences: { was: 5, is: 10 },
    audioReferences: { was: 5, is: 10 },
  },
  'happywan-prime': {
    imageReferences: { was: 10, is: 50 },
    audioReferences: { was: 5, is: 10 },
  },
};

function fail(modelId: string, what: string): never {
  throw new Error(`${modelId} is not the build release happywan-50-pictures-20261228 made: ${what}`);
}

export function descriptorBeforeHappyWan50<T extends GenerationModelDescriptor>(current: T): T {
  const descriptor = JSON.parse(JSON.stringify(current)) as T;
  for (const [key, { was, is }] of Object.entries(COUNTS[descriptor.id] ?? {})) {
    const input = descriptor.inputs[key as 'imageReferences' | 'videoReferences' | 'audioReferences'];
    const slot = descriptor.inputModes?.flatMap((mode) => mode.slots).find((candidate) => candidate.key === key);
    if (input?.max !== is || slot?.max !== is) fail(descriptor.id, `it does not take ${is} ${key}`);
    input.max = was;
    slot.max = was;
  }
  return descriptor;
}

interface OperationShape {
  modelId: string;
  validationConfig: Record<string, unknown>;
}

export function operationBeforeHappyWan50<T extends OperationShape>(current: T): T {
  const operation = JSON.parse(JSON.stringify(current)) as T;
  if (COUNTS[operation.modelId]) {
    const rules = operation.validationConfig.rules as Array<Record<string, unknown>>;
    const cap = rules.find((rule) => rule.slotKey === 'images' && rule.max === 50);
    if (!cap) fail(operation.modelId, 'no rule caps its pictures at fifty');
    cap.max = 10;
  }
  return operation;
}

/** A whole code catalog read through descriptorBeforeHappyWan50. */
export function catalogBeforeHappyWan50<T extends { models: GenerationModelDescriptor[] }>(current: T): T {
  return { ...current, models: current.models.map((model) => descriptorBeforeHappyWan50(model)) };
}

/** The code operations read through operationBeforeHappyWan50. */
export function operationsBeforeHappyWan50<T extends OperationShape>(current: readonly T[]): T[] {
  return current.map((operation) => operationBeforeHappyWan50(operation));
}
