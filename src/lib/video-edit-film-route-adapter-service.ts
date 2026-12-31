import 'server-only';

import { NextResponse } from 'next/server';

import { applyPrivateNoStoreApiResponseHeaders, getApiRequestId } from '@/lib/api-cache';
import { logBackendEvent } from '@/lib/backend-logger';
import { isAuthorizedCronRequest } from '@/lib/cron-auth';
import { createServiceClient } from '@/lib/server-helpers';
import { isVideoEditRowId } from '@/lib/video-edit-doc';
import { VIDEO_EDIT_FILM_ROUTE } from '@/lib/video-edit-film-request-service';
import { runVideoEditFilm } from '@/lib/video-edit-film-run-service';

/**
 * One run of a film an agent asked for: `?request=<id>`, behind the cron's bearer.
 *
 * Not a scheduled job: nothing calls it but the wakes `make_film`, `get_film` and a run that hands its
 * request on send, so it is not in the backend job registry and has no run rows or health window. What
 * came of it is one log line, `video_edit_film_run`.
 */
type Dependencies = {
  isAuthorizedCronRequest?: typeof isAuthorizedCronRequest;
  createServiceClient?: typeof createServiceClient;
  runVideoEditFilm?: typeof runVideoEditFilm;
  logEvent?: typeof logBackendEvent;
};

export async function getVideoEditFilmRouteResponse(request: Request, dependencies: Dependencies = {}): Promise<Response> {
  const logEvent = dependencies.logEvent ?? logBackendEvent;
  const answer = (status: number, body: Record<string, unknown>) => applyPrivateNoStoreApiResponseHeaders(NextResponse.json(body, { status }), request);

  if (!(dependencies.isAuthorizedCronRequest ?? isAuthorizedCronRequest)(request)) return answer(401, { error: 'Unauthorized' });
  const filmRequestId = new URL(request.url).searchParams.get('request');
  if (!isVideoEditRowId(filmRequestId)) return answer(400, { error: 'Name the film request to make.' });

  const began = performance.now();
  const facts = { route: VIDEO_EDIT_FILM_ROUTE, requestId: getApiRequestId(request), filmRequestId };
  try {
    const result = await (dependencies.runVideoEditFilm ?? runVideoEditFilm)({ serviceClient: (dependencies.createServiceClient ?? createServiceClient)(), requestId: filmRequestId });
    logEvent(result.outcome === 'failed' || result.outcome === 'lost' ? 'warn' : 'info', 'video_edit_film_run', { ...facts, ...result, elapsedMs: Math.round(performance.now() - began) });
    return answer(200, { outcome: result.outcome });
  } catch (error) {
    logEvent('error', 'video_edit_film_run', { ...facts, outcome: 'error', error, elapsedMs: Math.round(performance.now() - began) });
    return answer(500, { error: 'The film could not be made.' });
  }
}

export function createVideoEditFilmRouteHandlers(dependencies?: Dependencies) {
  return {
    GET: (request: Request) => getVideoEditFilmRouteResponse(request, dependencies),
  };
}
