/**
 * How a recorded provider call is read by backend health, which gates the production release.
 *
 * `provider_dependency_events` holds a row for every provider call that failed or ran past
 * 15 s (provider-fetch.ts). One such row in the last hour makes health "warning", and the
 * release's verify step needs "ok". Two kinds of row are a healthy prompt enhancer at work:
 *
 * - The enhancer hedges: after 12 s it asks Kie a second time and takes whichever answers
 *   first (`PROMPT_ENHANCER_HEDGE_AFTER_MS`). The ask it lets go is recorded as a `timeout`
 *   named `AbandonedSlowRequest`, at the age it had when the other answered. The call
 *   succeeded and nobody was refunded.
 * - Its ordinary answers take 10 to 20 s of a budget of up to 45 s (25 s for a caller that
 *   states no wait): it is a language model writing a plan against a schema, not a status read.
 *
 * So one creator pressing Enhance on a slow minute held every release for an hour, and on
 * 2026-12-14 a release failed while the hour held two asks let go at 19 and 24 s and an answer
 * of 16 s. The enhancer is read against a slow line of its own, and an ask let go before that
 * line is no failure of the provider. An Enhance that runs out its budget, an answer past the
 * line and an ask let go past it are counted as before.
 *
 * These rules are backend health's alone. The cost report behind `/api/ops/backend-alerts`
 * reads the same table over 24 hours without them, so it is where a hedge carrying load still
 * shows.
 */

/**
 * The age from which a provider call is recorded as slow (provider-fetch.ts) and counted as
 * slow by health (backend-health.ts). One value, because the let-go rule below can only match
 * the enhancer's rows while every other service's recording line and counting line are equal.
 */
export const PROVIDER_SLOW_CALL_AFTER_MS = 15_000;

/** The error name a request its caller let go is recorded under (provider-fetch.ts). */
export const ABANDONED_SLOW_REQUEST = 'AbandonedSlowRequest';

/**
 * Why a caller let a request go when a different model had answered in its place (Manga to anime's
 * second reader, `manga-to-anime-writer.ts`). How long it had run says nothing of the provider, so
 * such a request is not recorded at all: as a timeout it would hold a release for an hour.
 */
export class AnsweredElsewhere extends Error {
  override readonly name = 'AnsweredElsewhere';

  constructor() {
    super('Another model had answered.');
  }
}

/** The service name the prompt enhancer records its Kie calls under (prompt-enhancer.ts). */
export const PROMPT_ENHANCER_PROVIDER_SERVICE = 'KIE prompt enhancer';

/**
 * The service name an Advanced Enhance's model records its Kie calls under (prompt-enhancer.ts):
 * the model the creator picked beside Enhance, which takes a minute or two and, when it fails or
 * runs out its time, is replaced by the Fast writers (recorded under the enhancer's own name).
 */
export const PROMPT_ENHANCER_ADVANCED_PROVIDER_SERVICE = 'KIE prompt enhancer advanced';

/**
 * Whether health leaves a row out of its failures and slow calls: an Advanced Enhance's model,
 * whose failure Fast absorbs (the creator gets the prompt, and the price above Fast's back) and
 * whose answers take most of two minutes by design. Counted under a name of its own, so a model
 * that keeps failing still shows; the cost report behind `/api/ops/backend-alerts` reads the
 * rows without this rule.
 */
export function isAbsorbedByFallback(row: { service_name?: string | null }): boolean {
  return row.service_name === PROMPT_ENHANCER_ADVANCED_PROVIDER_SERVICE;
}

/** Two thirds of the enhancer's longest budget, 45 s, and above its ordinary answers. */
const PROMPT_ENHANCER_SLOW_AFTER_MS = 30_000;

/** From what age a call of this service counts as slow; `sharedLineMs` is every other service's. */
export function providerSlowAfterMs(
  serviceName: string | null | undefined,
  sharedLineMs: number = PROVIDER_SLOW_CALL_AFTER_MS,
): number {
  return serviceName === PROMPT_ENHANCER_PROVIDER_SERVICE
    ? Math.max(sharedLineMs, PROMPT_ENHANCER_SLOW_AFTER_MS)
    : sharedLineMs;
}

/**
 * Whether a row is an ask its caller let go before the service's slow line: the losing half of
 * a hedge whose other half answered in time. Past the line it was a hang, and stays a timeout.
 */
export function wasLetGoBeforeSlow(
  row: { service_name?: string | null; outcome?: string | null; error_name?: string | null },
  durationMs: number,
  sharedLineMs: number = PROVIDER_SLOW_CALL_AFTER_MS,
): boolean {
  return row.outcome === 'timeout'
    && row.error_name === ABANDONED_SLOW_REQUEST
    && durationMs < providerSlowAfterMs(row.service_name, sharedLineMs);
}
