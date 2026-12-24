import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendInfo, logBackendWarning } from '@/lib/backend-logger';
import { BackendRateLimitError, enforceBackendRateLimit } from '@/lib/backend-rate-limit';
import { canWakeCronRoutes, wakeCronRoute, type CronRouteWakeOutcome } from '@/lib/cron-route-wake';
import type { RunAfterResponse } from '@/lib/deferrable-notification';
import type { LayoutDoc } from '@/lib/layout-doc-limits';

/**
 * Who draws the clip an agent asked for: this server, or an open studio as before. Decided once, when
 * the request is made, so the agent is told in the same answer whether the person must open anything.
 *
 * The request itself is the same either way (`layout_export_requests`): the server takes it as a
 * studio does, by a claim (`layout-export-draw-service.ts`), so whichever of the two is first draws
 * it, and a request the server gives up can still be taken by a studio while it is open.
 */

export const LAYOUT_EXPORT_DRAW_ROUTE = '/api/cron/layout-export-draw';

export const LAYOUT_SERVER_CLIP_LIMITS = {
  /** A clip expected to take longer than this is left to a studio. */
  expectedMs: 200_000,
  /** The drawing stops here whatever was expected: the route has 300 seconds, and the files are still to be stored. */
  stopMs: 240_000,
} as const;

/**
 * Clips this server draws in a UTC day, for everybody together. An account's own day is 20 requests
 * (`LAYOUT_EXPORT_REQUEST_LIMITS.perDay`), which bounds a creator and not the site. At most 60
 * times the stop above is four hours of one processor: about 0.70 US dollars a day at Mumbai's
 * published rates of 2026-12-24 (0.14 an hour of processor, 0.0116 a GB-hour, 2 GB). Past it a
 * clip is an open studio's to draw.
 */
export const LAYOUT_SERVER_CLIP_DAY_LIMIT = {
  scope: 'layout-server-clip:site',
  limit: 60,
  windowSeconds: 24 * 60 * 60,
} as const;

/** `LAYOUT_SERVER_CLIPS_DISABLED=1`: every clip is an open studio's, as before 2026-12-24. */
export function areLayoutServerClipsDisabled(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.LAYOUT_SERVER_CLIPS_DISABLED?.trim().toLowerCase();
  return value === '1' || value === 'true';
}

export type LayoutClipDrawer =
  | { by: 'server'; expectedSeconds: number }
  /** `off`: switched off, or a wake cannot be sent from here. `too_long`: past the limit above. `day_used`: the site's day is spent. */
  | { by: 'studio'; why: 'off' | 'too_long' | 'day_used' };

export async function chooseLayoutClipDrawer({
  serviceClient,
  doc,
  shotId,
  estimateMs,
  env = process.env,
  canWake = canWakeCronRoutes,
  enforceRateLimit = enforceBackendRateLimit,
}: {
  serviceClient: SupabaseClient;
  doc: LayoutDoc;
  shotId: string;
  /** Draws a few of the clip's frames and says how long all of them take (`estimateLayoutClipMs`). */
  estimateMs: (doc: LayoutDoc, shotId: string) => Promise<number>;
  env?: Record<string, string | undefined>;
  canWake?: () => boolean;
  enforceRateLimit?: typeof enforceBackendRateLimit;
}): Promise<LayoutClipDrawer> {
  if (areLayoutServerClipsDisabled(env) || !canWake()) return { by: 'studio', why: 'off' };
  try {
    const expected = await estimateMs(doc, shotId);
    if (!(expected <= LAYOUT_SERVER_CLIP_LIMITS.expectedMs)) return { by: 'studio', why: 'too_long' };
    // Counted last, so a clip this server will not draw takes nobody's place.
    await enforceRateLimit(serviceClient as never, { ...LAYOUT_SERVER_CLIP_DAY_LIMIT, key: 'site' });
    return { by: 'server', expectedSeconds: Math.max(1, Math.ceil(expected / 1000)) };
  } catch (error) {
    if (error instanceof BackendRateLimitError) {
      logBackendWarning('layout_server_clip_day_used', { limit: LAYOUT_SERVER_CLIP_DAY_LIMIT.limit });
      return { by: 'studio', why: 'day_used' };
    }
    // A count that cannot be made is a day that cannot be bounded: a studio draws it.
    logBackendError('layout_server_clip_not_offered', { error });
    return { by: 'studio', why: 'off' };
  }
}

/** Starts the drawing of one request, behind the answer that says it will be. False where it could not be queued. */
export function wakeLayoutClipDrawing({
  requestId,
  runAfterResponse,
  wake = (id) => wakeCronRoute({ route: LAYOUT_EXPORT_DRAW_ROUTE, params: { request: id }, name: 'layout clip route' }),
}: {
  requestId: string;
  runAfterResponse: RunAfterResponse | undefined;
  wake?: (requestId: string) => Promise<CronRouteWakeOutcome>;
}): boolean {
  if (!runAfterResponse) return false;
  // One that is not started waits for an open studio, which get_layout_export then asks for.
  const failed = (error: unknown) => logBackendError('failed_to_wake_layout_clip_drawing', { error, requestId });
  try {
    runAfterResponse(() => Promise.resolve(requestId).then(wake).then((outcome) => logBackendInfo('layout_clip_drawing_wake', { outcome, requestId })).catch(failed));
    return true;
  } catch (error) {
    failed(error);
    return false;
  }
}
