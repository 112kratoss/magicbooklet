import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendInfo, logBackendWarning } from '@/lib/backend-logger';
import { BackendRateLimitError, enforceBackendRateLimit } from '@/lib/backend-rate-limit';
import { canWakeCronRoutes, wakeCronRoute, type CronRouteWakeOutcome } from '@/lib/cron-route-wake';
import type { RunAfterResponse } from '@/lib/deferrable-notification';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import type { LayoutExportFailure, LayoutExportRequestRecord } from '@/lib/layout-projects';

/**
 * Who draws the clip an agent asked for: this server, or an open studio as before. Decided once, when
 * the request is made, so the agent is told in the same answer whether the person must open anything.
 *
 * The request itself is the same either way (`layout_export_requests`): the server takes it as a
 * studio does, by a claim (`layout-export-draw-service.ts`), so whichever of the two is first draws
 * it. What the server said is kept beside the request, for as long as one stands: a request nobody
 * has taken yet is woken for again by whoever waits on it, and only where the server is to draw it.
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

/**
 * That this server said it draws a request's clip: one row of the rate limits' own table, under the
 * request's id. It is read and never counted against.
 */
const SERVERS_REQUEST = { scope: 'layout-server-clip:request', limit: 100, windowSeconds: 60 * 60 } as const;

/** `LAYOUT_SERVER_CLIPS_DISABLED=1`: every clip is an open studio's, as before 2026-12-24. */
export function areLayoutServerClipsDisabled(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.LAYOUT_SERVER_CLIPS_DISABLED?.trim().toLowerCase();
  return value === '1' || value === 'true';
}

export type LayoutClipDrawer =
  /** `expectedSeconds` is left out where the request was made before, and its first answer said it. */
  | { by: 'server'; expectedSeconds?: number }
  /**
   * `off`: switched off, or a wake cannot be sent from here. `film`: of several shots. `too_long`: past
   * the limit above, or stopped before. `too_heavy`: a frame of it is more than a clip's may be, mostly
   * for what is close to the camera. `day_used`: the site's day is spent.
   */
  | { by: 'studio'; why: 'off' | 'film' | 'too_long' | 'too_heavy' | 'day_used' };

export async function chooseLayoutClipDrawer({
  serviceClient,
  request,
  doc,
  estimateMs,
  env = process.env,
  canWake = canWakeCronRoutes,
  enforceRateLimit = enforceBackendRateLimit,
}: {
  serviceClient: SupabaseClient;
  request: Pick<LayoutExportRequestRecord, 'id' | 'projectId' | 'docVersion' | 'shotId'>;
  doc: LayoutDoc;
  /** Draws a few of the clip's frames and says how long all of them take, without end where one is too heavy (`estimateLayoutClipMs`). */
  estimateMs: (doc: LayoutDoc, shotId: string) => Promise<number>;
  env?: Record<string, string | undefined>;
  canWake?: () => boolean;
  enforceRateLimit?: typeof enforceBackendRateLimit;
}): Promise<LayoutClipDrawer> {
  if (areLayoutServerClipsDisabled(env) || !canWake()) return { by: 'studio', why: 'off' };
  try {
    // A shot this server ran out of time on, as it stands now, would only do so again.
    const tooLong: LayoutExportFailure = 'too_long';
    const before = await serviceClient
      .from('layout_export_requests')
      .select('id')
      .eq('project_id', request.projectId)
      .eq('doc_version', request.docVersion)
      .eq('shot_id', request.shotId)
      .eq('error_code', tooLong)
      .limit(1);
    if (before.error) throw before.error;
    if ((before.data ?? []).length > 0) return { by: 'studio', why: 'too_long' };
    const expected = await estimateMs(doc, request.shotId);
    if (expected === Infinity) return { by: 'studio', why: 'too_heavy' };
    if (!(expected <= LAYOUT_SERVER_CLIP_LIMITS.expectedMs)) return { by: 'studio', why: 'too_long' };
    // Counted last, so a clip this server will not draw takes nobody's place.
    await enforceRateLimit(serviceClient as never, { ...LAYOUT_SERVER_CLIP_DAY_LIMIT, key: 'site' });
    await enforceRateLimit(serviceClient as never, { ...SERVERS_REQUEST, key: request.id });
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

/**
 * Whether a request is this server's to draw: it said it would, and nobody has taken it, though it may
 * have run out waiting. One that somebody took and left is a studio's, so a place in the site's day is
 * one drawing at most.
 */
export async function isLayoutClipThisServers({
  serviceClient,
  request,
  env = process.env,
}: {
  serviceClient: SupabaseClient;
  request: Pick<LayoutExportRequestRecord, 'id' | 'status' | 'taken'>;
  env?: Record<string, string | undefined>;
}): Promise<boolean> {
  if ((request.status !== 'pending' && request.status !== 'expired') || request.taken || areLayoutServerClipsDisabled(env)) return false;
  const { data, error } = await serviceClient.from('backend_rate_limits').select('scope').eq('scope', SERVERS_REQUEST.scope).eq('subject_key', request.id).limit(1);
  if (error) logBackendError('failed_to_read_who_draws_a_layout_clip', { error, requestId: request.id });
  return !error && (data ?? []).length > 0;
}

/**
 * Starts the drawing of one request, behind the answer that says it will be; `atOnce` for a caller
 * that is itself waiting on the clip. False where it could not be queued. A wake too many starts
 * nothing: the claim keeps a request to one drawing.
 */
export function wakeLayoutClipDrawing({
  requestId,
  runAfterResponse,
  atOnce = false,
  wake = (id) => wakeCronRoute({ route: LAYOUT_EXPORT_DRAW_ROUTE, params: { request: id }, name: 'layout clip route' }),
}: {
  requestId: string;
  runAfterResponse: RunAfterResponse | undefined;
  atOnce?: boolean;
  wake?: (requestId: string) => Promise<CronRouteWakeOutcome>;
}): boolean {
  if (!runAfterResponse) return false;
  // One that is not started is woken for again by get_layout_export.
  const failed = (error: unknown) => logBackendError('failed_to_wake_layout_clip_drawing', { error, requestId });
  const send = () => Promise.resolve(requestId).then(wake).then((outcome) => logBackendInfo('layout_clip_drawing_wake', { outcome, requestId })).catch(failed);
  try {
    // Queued even when it has gone out: the function then stays until the wake has been heard.
    const sent = atOnce ? send() : null;
    runAfterResponse(() => sent ?? send());
    return true;
  } catch (error) {
    failed(error);
    return false;
  }
}
