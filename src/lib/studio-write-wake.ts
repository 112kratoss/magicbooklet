import 'server-only';

import { canWakeCronRoutes, wakeCronRoute, type CronRouteWakeOptions, type CronRouteWakeOutcome } from '@/lib/cron-route-wake';

/**
 * Starting the server call one part of a studio write is made in (`StudioRecipe.writesInCallsOfItsOwn`).
 *
 * Kie calls back when a picture or a film is done, and has no callback for what is written: a text model
 * answers on the connection it was asked over. Waiting for one is then a call of our own, which has ten
 * minutes: it asks, saves what came, and starts the next. An answer took 40 to 271 s (2026-12-27); all the
 * parts of a write in one call, or in the cron's 200 s, cut some of them off.
 */
export const STUDIO_WRITE_ROUTE = '/api/cron/studio-write';

/** Whether such a call can be started at all: not in local development, where a pass writes in its own time. */
export const canWakeStudioWriter = (): boolean => canWakeCronRoutes();

/** Starts it for one run, which nobody may hold by then. It answers at once and writes behind its answer. */
export function wakeStudioWriter(runId: string, options: CronRouteWakeOptions = {}): Promise<CronRouteWakeOutcome> {
  return wakeCronRoute({ route: STUDIO_WRITE_ROUTE, params: { run: runId }, name: 'studio write route' }, options);
}
