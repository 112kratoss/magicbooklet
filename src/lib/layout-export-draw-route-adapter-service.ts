import 'server-only';

import { NextResponse } from 'next/server';

import { applyPrivateNoStoreApiResponseHeaders, getApiRequestId } from '@/lib/api-cache';
import { logBackendEvent } from '@/lib/backend-logger';
import { isAuthorizedCronRequest } from '@/lib/cron-auth';
import { drawRequestedLayoutClip, type LayoutClipDrawOutcome } from '@/lib/layout-export-draw-service';
import { isLayoutRowId } from '@/lib/layout-project-service';
import { LAYOUT_EXPORT_DRAW_ROUTE } from '@/lib/layout-server-clip';
import { createServiceClient } from '@/lib/server-helpers';

/** A drawing that was begun and came to nothing. */
const NO_CLIP: ReadonlySet<string> = new Set<LayoutClipDrawOutcome['outcome']>(['failed', 'out_of_time', 'too_heavy', 'lost']);

/**
 * Draws one layout clip an agent asked for: `?request=<id>`, behind the cron's bearer.
 *
 * Not a scheduled job: nothing calls it but the wakes `request_layout_export` and `get_layout_export` send
 * (`layout-server-clip.ts`), so it is not in the backend job registry and has no run rows or health
 * window. What came of it is one log line, `layout_clip_drawing`.
 */
type Dependencies = {
  isAuthorizedCronRequest?: typeof isAuthorizedCronRequest;
  createServiceClient?: typeof createServiceClient;
  drawRequestedLayoutClip?: typeof drawRequestedLayoutClip;
  logEvent?: typeof logBackendEvent;
};

export async function getLayoutExportDrawRouteResponse(request: Request, dependencies: Dependencies = {}): Promise<Response> {
  const logEvent = dependencies.logEvent ?? logBackendEvent;
  const answer = (status: number, body: Record<string, unknown>) =>
    applyPrivateNoStoreApiResponseHeaders(NextResponse.json(body, { status }), request);

  if (!(dependencies.isAuthorizedCronRequest ?? isAuthorizedCronRequest)(request)) return answer(401, { error: 'Unauthorized' });
  const layoutRequestId = new URL(request.url).searchParams.get('request');
  if (!layoutRequestId || !isLayoutRowId(layoutRequestId)) return answer(400, { error: 'Name the export request to draw.' });

  const began = performance.now();
  const facts = { route: LAYOUT_EXPORT_DRAW_ROUTE, requestId: getApiRequestId(request), layoutRequestId };
  try {
    const result = await (dependencies.drawRequestedLayoutClip ?? drawRequestedLayoutClip)({
      serviceClient: (dependencies.createServiceClient ?? createServiceClient)(),
      requestId: layoutRequestId,
    });
    logEvent(NO_CLIP.has(result.outcome) ? 'warn' : 'info', 'layout_clip_drawing', { ...facts, ...result, elapsedMs: Math.round(performance.now() - began) });
    return answer(200, { outcome: result.outcome });
  } catch (error) {
    logEvent('error', 'layout_clip_drawing', { ...facts, outcome: 'error', error, elapsedMs: Math.round(performance.now() - began) });
    return answer(500, { error: 'The clip could not be drawn.' });
  }
}

export function createLayoutExportDrawRouteHandlers(dependencies?: Dependencies) {
  return {
    GET: (request: Request) => getLayoutExportDrawRouteResponse(request, dependencies),
  };
}
