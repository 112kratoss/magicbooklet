import fs from 'node:fs';
import path from 'node:path';

/**
 * The code build as it stood before release 2026-12-16-omni-edit-pricing
 * (omni-edit-pricing-manifest.test.ts). That release moved Gemini Omni Video and 1.1 Flash runs
 * with a clip off the flat 168 / 252 onto the clip file's seconds × the per-second rate
 * (docs/model-api-references/gemini-omni-1-1-flash.md, a paid edit on 2026-12-16), as one
 * reference-adjustment expression. A release test written before it reads today's build through
 * operationBeforeOmniEdit and gets the pricing release kie-sync-20261216 stored for the pair. It
 * fails when today's build is not the one this release made, so a later change to these two
 * entries is caught here instead of being folded into this release's undo.
 */

const MODELS = ['gemini-omni-video', 'gemini-omni-1.1-flash'] as const;

/** The per-second rates this release priced the pair at, which the build must still hold. */
const RATES: Record<(typeof MODELS)[number], Record<string, number>> = {
  'gemini-omni-video': { '720p': 9, '1080p': 10, '4k': 22 },
  'gemini-omni-1.1-flash': { '360p': 4, '720p': 9, '1080p': 10, '4k': 22 },
};

interface OperationShape {
  modelId: string;
  pricingStrategy: string;
  pricingConfig: Record<string, unknown>;
}

interface ReleaseEntry {
  modelId: string;
  pricingStrategy: string;
  pricingConfig: Record<string, unknown>;
}

const kieSyncEntries = (JSON.parse(fs.readFileSync(path.resolve(
  process.cwd(),
  'config/generation-model-catalog/releases/2026-12-16-kie-sync.json',
), 'utf8')) as { entries: ReleaseEntry[] }).entries;

function fail(modelId: string, what: string): never {
  throw new Error(`${modelId} is not the build release omni-edit-pricing-20261216 made: ${what}`);
}

const same = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);

function clipSecondsExpression(modelId: (typeof MODELS)[number]): Record<string, unknown> {
  return {
    unit: 'second',
    settingKey: 'resolution',
    durationSettingKey: 'duration',
    referenceDurationSlots: ['videoReferences'],
    referenceSecondsReplaceOutput: true,
    rounding: 'ceil',
    rates: { noReference: RATES[modelId], withReference: RATES[modelId] },
  };
}

export function operationBeforeOmniEdit<T extends OperationShape>(current: T): T {
  const operation = JSON.parse(JSON.stringify(current)) as T;
  const modelId = operation.modelId as (typeof MODELS)[number];
  if (!MODELS.includes(modelId)) return operation;

  if (operation.pricingStrategy !== 'reference-adjustment') fail(modelId, 'its pricing is not reference-adjustment');
  if (!same(operation.pricingConfig, clipSecondsExpression(modelId))) fail(modelId, "its pricing is not the clip's seconds at Kie's rates");
  const before = kieSyncEntries.find((entry) => entry.modelId === modelId);
  if (!before) fail(modelId, 'release kie-sync-20261216 has no entry for it');
  operation.pricingStrategy = before.pricingStrategy;
  operation.pricingConfig = JSON.parse(JSON.stringify(before.pricingConfig)) as Record<string, unknown>;
  return operation;
}

/** The code operations read through operationBeforeOmniEdit. */
export function operationsBeforeOmniEdit<T extends OperationShape>(current: readonly T[]): T[] {
  return current.map((operation) => operationBeforeOmniEdit(operation));
}

/** getVideoCost as it priced a Gemini Omni run with a clip before this release: flat. */
export function omniClipCostBeforeOmniEdit(resolution: string): number {
  return resolution === '4k' ? 252 : 168;
}
