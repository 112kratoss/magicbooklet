import type { GenerationModelDescriptor } from '@/lib/generation-model-catalog';

import { operationBeforeOmniEdit } from './omni-edit-pricing-2026-12-16';

/**
 * The code build as it stood before release 2026-12-16-kie-sync (kie-sync-manifest.test.ts). A
 * release test written before it holds its entries to the code build of its day, so it reads
 * today's build through these and compares like with like. The release took twelve entries to Kie
 * as it stood on 2026-12-16 (docs/model-api-references/kie-sync-2026-12-16.md): options Kie added
 * (Kling 4.0's 4k and two shapes, Kling 4.0 Flash's and Grok Video 1.5's two shapes, Kling 3.0
 * Cinematic's 4K mode, Seedance 2.5's 4k, Seedream 5.5's 3K) and the rates Kie changed (Kling 3.0
 * Cinematic, O3, 3 Turbo, 2.6 and 3.0 motion; Gemini Omni Video and 1.1 Flash without a clip).
 * Each function fails when today's build is not the one this release made, so a later change to
 * the same entries is caught here instead of being folded into this release's undo. A later release
 * that changes one of these entries gives its own undo, applied first: Gemini Omni's clip pricing
 * (omni-edit-pricing-2026-12-16.ts).
 */

/** The choice options this release added, by model and control. */
const OPTIONS_ADDED: Record<string, Record<string, readonly string[]>> = {
  'kling-4.0': { aspectRatio: ['4:3', '3:4'], resolution: ['4k'] },
  'kling-4.0-flash': { aspectRatio: ['4:3', '3:4'] },
  'kling-3.0-video': { mode: ['4K'] },
  'seedance-2-5': { resolution: ['4k'] },
  'seedream-5.5': { resolution: ['3K'] },
  'grok-imagine-video-1.5': { aspectRatio: ['4:3', '3:4'] },
};

const OMNI_TABLE_BEFORE = { 4: 63, 6: 84, 8: 105, 10: 126 };
const OMNI_4K_TABLE_BEFORE = { 4: 147, 6: 168, 8: 189, 10: 210 };

interface PriceChange {
  /** The keys from pricingConfig down to the table this release changed. */
  path: readonly string[];
  now: Record<string, unknown>;
  before: Record<string, unknown>;
}

const PRICE_CHANGES: Record<string, readonly PriceChange[]> = {
  'kling-4.0': [{
    path: ['rate', 'config', 'table'],
    now: { '720p': 28.5, '1080p': 42.5, '4k': 99 },
    before: { '720p': 28.5, '1080p': 42.5 },
  }],
  'kling-3.0-video': [{
    path: ['rate', 'config', 'table'],
    now: { std: { false: 15.1, true: 22.7 }, pro: { false: 20.2, true: 30.2 }, '4K': { false: 75.5, true: 75.5 } },
    before: { std: { false: 14, true: 20 }, pro: { false: 18, true: 27 } },
  }],
  'kling-o3': [{
    path: ['rate', 'config', 'table'],
    now: { '720p': { false: 15.1, true: 20.2 }, '1080p': { false: 20.2, true: 25.2 }, '4k': { false: 75.5, true: 75.5 } },
    before: { '720p': { false: 14, true: 18 }, '1080p': { false: 18, true: 23 }, '4k': { false: 67, true: 67 } },
  }],
  'kling-3.0-turbo': [{
    path: ['rate', 'config', 'table'],
    now: { '720p': 20.2, '1080p': 25.2 },
    before: { '720p': 18, '1080p': 22.5 },
  }],
  'kling-2.6': [{
    path: ['rate', 'config', 'table'],
    now: { '720p': 12.6, '1080p': 20.2 },
    before: { '720p': 11, '1080p': 18 },
  }],
  'kling-3.0': [{
    path: ['rate', 'config', 'table'],
    now: { '720p': 22.7, '1080p': 30.2 },
    before: { '720p': 20, '1080p': 27 },
  }],
  'gemini-omni-video': [{
    path: ['fallback', 'config', 'table'],
    now: {
      '720p': { 4: 36, 6: 54, 8: 72, 10: 90 },
      '1080p': { 4: 40, 6: 60, 8: 80, 10: 100 },
      '4k': { 4: 88, 6: 132, 8: 176, 10: 220 },
    },
    before: { '720p': OMNI_TABLE_BEFORE, '1080p': OMNI_TABLE_BEFORE, '4k': OMNI_4K_TABLE_BEFORE },
  }],
  'gemini-omni-1.1-flash': [{
    path: ['fallback', 'config', 'table'],
    now: {
      '360p': { 4: 16, 6: 24, 8: 32, 10: 40 },
      '720p': { 4: 36, 6: 54, 8: 72, 10: 90 },
      '1080p': { 4: 40, 6: 60, 8: 80, 10: 100 },
      '4k': { 4: 88, 6: 132, 8: 176, 10: 220 },
    },
    before: { '360p': OMNI_TABLE_BEFORE, '720p': OMNI_TABLE_BEFORE, '1080p': OMNI_TABLE_BEFORE, '4k': OMNI_4K_TABLE_BEFORE },
  }],
};

/** Price keys this release added to a table it otherwise left alone. */
const PRICE_KEYS_ADDED: Record<string, ReadonlyArray<{ path: readonly string[]; key: string }>> = {
  'seedance-2-5': [
    { path: ['rates', 'noReference'], key: '4k' },
    { path: ['rates', 'withReference'], key: '4k' },
  ],
  'seedream-5.5': [{ path: ['table'], key: '3K' }],
};

function fail(modelId: string, what: string): never {
  throw new Error(`${modelId} is not the build release kie-sync-20261216 made: ${what}`);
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

export function descriptorBeforeKieSync<T extends GenerationModelDescriptor>(current: T): T {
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
  return descriptor;
}

interface OperationShape {
  modelId: string;
  pricingStrategy: string;
  pricingConfig: Record<string, unknown>;
}

export function operationBeforeKieSync<T extends OperationShape>(current: T): T {
  const operation = operationBeforeOmniEdit(current);

  for (const change of PRICE_CHANGES[operation.modelId] ?? []) {
    const parent = tableAt(operation.modelId, operation.pricingConfig, change.path.slice(0, -1));
    const leaf = change.path[change.path.length - 1];
    if (!same(parent[leaf], change.now)) fail(operation.modelId, `its ${change.path.join('.')} is not Kie's 2026-12-16 table`);
    parent[leaf] = JSON.parse(JSON.stringify(change.before));
  }
  for (const { path, key } of PRICE_KEYS_ADDED[operation.modelId] ?? []) {
    const table = tableAt(operation.modelId, operation.pricingConfig, path);
    if (!(key in table)) fail(operation.modelId, `its ${path.join('.')} has no ${key}`);
    delete table[key];
  }
  return operation;
}

/** A whole code catalog read through descriptorBeforeKieSync. */
export function catalogBeforeKieSync<T extends { models: GenerationModelDescriptor[] }>(current: T): T {
  return { ...current, models: current.models.map((model) => descriptorBeforeKieSync(model)) };
}

/** The code operations read through operationBeforeKieSync. */
export function operationsBeforeKieSync<T extends OperationShape>(current: readonly T[]): T[] {
  return current.map((operation) => operationBeforeKieSync(operation));
}

/** getMotionCost as it priced Kling motion before this release: the per-second rate × the seconds, rounded up. */
export function motionCostBeforeKieSync(modelId: 'kling-2.6' | 'kling-3.0', resolution: '720p' | '1080p', durationSeconds: number): number {
  const rates = PRICE_CHANGES[modelId][0].before as Record<'720p' | '1080p', number>;
  return Math.ceil(durationSeconds * rates[resolution]);
}
