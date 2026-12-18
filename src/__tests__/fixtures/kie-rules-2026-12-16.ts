import type { GenerationModelDescriptor } from '@/lib/generation-model-catalog';

/**
 * The code build as it stood before release 2026-12-16-kie-rules (kie-rules-manifest.test.ts). A
 * release test written before it holds its entries to the code build of its day, so it reads
 * today's build through these and compares like with like. The release took three entries to the
 * rules on Kie's pages of 2026-12-16 (docs/model-api-references/kie-resolution-rules-2026-12-16.md):
 * Grok Imagine Video and Video 1.5 at 1080p (8 a second; one picture, and for 1.5 text or a start
 * frame alone, as Kie answered paid runs on 2026-12-18) and GPT Image 2's five new
 * shapes, each at the sizes Kie renders it. Each function fails when today's build is not the one
 * this release made, so a later change to the same entries is caught here instead of being folded
 * into this release's undo.
 */

/** The choice options this release added, by model and control. */
const OPTIONS_ADDED: Record<string, Record<string, readonly string[]>> = {
  'gpt-image-2': { aspectRatio: ['2:1', '1:2', '3:1', '1:3', '9:21'] },
  'grok-imagine-video': { resolution: ['1080p'] },
  'grok-imagine-video-1.5': { resolution: ['1080p'] },
};

/** The input constraints this release added at 1080p. */
const AT_1080P = { source: 'setting', key: 'resolution', operator: 'equals', value: '1080p' };
const REFERENCES = { source: 'setting', key: 'referenceMode', operator: 'equals', value: 'elements' };
const NOT_AT_1080P = 'Grok Imagine Video 1.5 takes text or a start frame alone at 1080p.';
const CONSTRAINTS_ADDED: Record<string, ReadonlyArray<Record<string, unknown>>> = {
  'grok-imagine-video': [{
    type: 'total-count',
    slotKeys: ['imageReferences'],
    max: 1,
    conditions: [REFERENCES, AT_1080P],
    message: 'Grok Imagine Video takes one picture at 1080p.',
  }],
  'grok-imagine-video-1.5': [
    { type: 'total-count', slotKeys: ['imageReferences'], max: 0, conditions: [REFERENCES, AT_1080P], message: NOT_AT_1080P },
    { type: 'total-count', slotKeys: ['endFrame'], max: 0, conditions: [AT_1080P], message: NOT_AT_1080P },
  ],
};

/** Price keys this release added to a table it otherwise left alone. */
const PRICE_KEYS_ADDED: Record<string, ReadonlyArray<{ path: readonly string[]; key: string }>> = {
  'grok-imagine-video': [{ path: ['rate', 'config', 'table'], key: '1080p' }],
  'grok-imagine-video-1.5': [{ path: ['rate', 'config', 'table'], key: '1080p' }],
};

const aspectRatioIs = (value: string | string[]) => [
  { source: 'setting', key: 'aspectRatio', operator: Array.isArray(value) ? 'in' : 'equals', value },
];

/** GPT Image 2's quote rules: derived from getImageResolutionOptions now, written out before. */
const GPT_IMAGE_2_RULES = {
  now: [
    {
      type: 'control-options',
      key: 'resolution',
      options: ['1K'],
      conditions: aspectRatioIs(['auto', '3:1', '1:3', '9:21']),
      message: 'GPT Image 2 renders the automatic aspect ratio, 3:1, 1:3 and 9:21 at 1K only.',
    },
    {
      type: 'control-options',
      key: 'resolution',
      options: ['1K', '2K'],
      conditions: aspectRatioIs('1:1'),
      message: 'GPT Image 2 renders 1:1 at 1K or 2K only.',
    },
    {
      type: 'control-options',
      key: 'resolution',
      options: ['1K', '4K'],
      conditions: aspectRatioIs(['5:4', '4:5']),
      message: 'GPT Image 2 renders 5:4 and 4:5 at 1K or 4K only.',
    },
  ],
  before: [
    {
      type: 'control-options',
      key: 'resolution',
      options: ['1K'],
      conditions: aspectRatioIs('auto'),
      message: 'GPT Image 2 supports 1K output when aspect ratio is automatic.',
    },
    {
      type: 'control-options',
      key: 'resolution',
      options: ['1K', '2K'],
      conditions: aspectRatioIs('1:1'),
      message: 'GPT Image 2 supports 1K or 2K output for square images.',
    },
    {
      type: 'control-options',
      key: 'resolution',
      options: ['1K'],
      conditions: aspectRatioIs(['5:4', '4:5']),
      message: 'GPT Image 2 renders 5:4 and 4:5 at 1K only.',
    },
  ],
};

function fail(modelId: string, what: string): never {
  throw new Error(`${modelId} is not the build release kie-rules-20261216 made: ${what}`);
}

/** JSON keys are strings: a table compared after a round trip reads 4 and '4' alike. */
const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

function tableAt(modelId: string, config: Record<string, unknown>, path: readonly string[]): Record<string, unknown> {
  let node: unknown = config;
  for (const key of path) {
    if (!node || typeof node !== 'object') fail(modelId, `its pricing has no ${path.join('.')}`);
    node = (node as Record<string, unknown>)[key];
  }
  if (!node || typeof node !== 'object') fail(modelId, `its pricing has no ${path.join('.')}`);
  return node as Record<string, unknown>;
}

export function descriptorBeforeKieRules<T extends GenerationModelDescriptor>(current: T): T {
  const descriptor = JSON.parse(JSON.stringify(current)) as T;
  const added = OPTIONS_ADDED[descriptor.id];
  if (!added) return descriptor;

  for (const [key, values] of Object.entries(added)) {
    const control = descriptor.controls.find((candidate) => candidate.key === key);
    if (!control || control.type !== 'choice') fail(descriptor.id, `it has no ${key} choice`);
    for (const value of values) {
      if (!control.options.some((option) => option.value === value)) fail(descriptor.id, `its ${key} does not offer ${value}`);
    }
    control.options = control.options.filter((option) => !values.includes(option.value));
  }
  for (const constraint of CONSTRAINTS_ADDED[descriptor.id] ?? []) {
    const constraints = descriptor.inputConstraints ?? [];
    if (!constraints.some((candidate) => same(candidate, constraint))) {
      fail(descriptor.id, `it has no 1080p constraint on ${String(constraint.slotKeys)}`);
    }
    descriptor.inputConstraints = constraints.filter((candidate) => !same(candidate, constraint));
  }
  return descriptor;
}

interface OperationShape {
  modelId: string;
  pricingConfig: Record<string, unknown>;
  validationConfig: Record<string, unknown>;
}

export function operationBeforeKieRules<T extends OperationShape>(current: T): T {
  const operation = JSON.parse(JSON.stringify(current)) as T;

  for (const { path, key } of PRICE_KEYS_ADDED[operation.modelId] ?? []) {
    const table = tableAt(operation.modelId, operation.pricingConfig, path);
    if (table[key] !== 8) fail(operation.modelId, `its ${path.join('.')} does not price ${key} at 8`);
    delete table[key];
  }
  if (operation.modelId === 'gpt-image-2') {
    if (!same(operation.validationConfig.rules, GPT_IMAGE_2_RULES.now)) {
      fail(operation.modelId, "its quote rules are not Kie's 2026-12-16 resolution-by-shape rules");
    }
    operation.validationConfig.rules = JSON.parse(JSON.stringify(GPT_IMAGE_2_RULES.before));
  }
  return operation;
}

/** A whole code catalog read through descriptorBeforeKieRules. */
export function catalogBeforeKieRules<T extends { models: GenerationModelDescriptor[] }>(current: T): T {
  return { ...current, models: current.models.map((model) => descriptorBeforeKieRules(model)) };
}

/** The code operations read through operationBeforeKieRules. */
export function operationsBeforeKieRules<T extends OperationShape>(current: readonly T[]): T[] {
  return current.map((operation) => operationBeforeKieRules(operation));
}
