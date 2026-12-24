/**
 * The code operations as they stood before release 2026-12-24-kling-4-5-reprice
 * (kling-4-5-reprice-manifest.test.ts). A release test written before it holds its entry to the
 * code build of its day, so it reads today's build through these and compares like with like.
 * The release changed one thing: Kling 4.5 Preview's two rates, from the limited-time figures
 * pinned on 2026-12-16 to Kie's standing ones (docs/model-api-references/kling-4-5-preview.md,
 * re-read 2026-12-24). The descriptor carries no price, so there is nothing to undo there. The
 * function fails when today's rates are not the ones this release set, so a later price change
 * is caught here instead of being folded into this release's undo.
 */

export const KLING_4_5_REPRICED_MODEL = 'kling-4.5-preview';

/** Credits per second of output while Kie's offer ran (release kling-4-5-preview-20261216). */
export const KLING_4_5_RATES_BEFORE = { '480p': 8.8, '1080p': 35.4 } as const;

/** Credits per second of output since release kling-4-5-reprice-20261224. */
export const KLING_4_5_RATES_NOW = { '480p': 11.8, '1080p': 44.2 } as const;

interface OperationShape {
  modelId: string;
  pricingConfig: Record<string, unknown>;
}

function fail(what: string): never {
  throw new Error(`${KLING_4_5_REPRICED_MODEL} is not the build release kling-4-5-reprice-20261224 made: ${what}`);
}

export function operationBeforeKling45Reprice<T extends OperationShape>(current: T): T {
  const operation = JSON.parse(JSON.stringify(current)) as T;
  if (operation.modelId !== KLING_4_5_REPRICED_MODEL) return operation;

  const rate = operation.pricingConfig.rate as { config?: { table?: unknown } } | undefined;
  if (!rate?.config || typeof rate.config.table !== 'object' || rate.config.table === null) {
    fail('its pricing has no rate.config.table');
  }
  if (JSON.stringify(rate.config.table) !== JSON.stringify(KLING_4_5_RATES_NOW)) {
    fail("its rates are not Kie's of 2026-12-24");
  }
  rate.config.table = { ...KLING_4_5_RATES_BEFORE };
  return operation;
}

/** The code operations read through operationBeforeKling45Reprice. */
export function operationsBeforeKling45Reprice<T extends OperationShape>(current: readonly T[]): T[] {
  return current.map((operation) => operationBeforeKling45Reprice(operation));
}
