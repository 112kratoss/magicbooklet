import 'server-only';

import { randomUUID } from 'node:crypto';

import { after, NextResponse } from 'next/server';

import { ANIME_STUDIO_PASS_BUDGET_MS } from '@/lib/anime-studio-route-service';
import { driveAnimeStudioRun } from '@/lib/anime-studio-run-service';
import { applyPrivateNoStoreApiResponseHeaders } from '@/lib/api-cache';
import { logBackendError } from '@/lib/backend-logger';
import { isAuthorizedCronRequest } from '@/lib/cron-auth';
import type { RunAfterResponse } from '@/lib/deferrable-notification';
import { createServiceClient } from '@/lib/server-helpers';
import { checkStudioFilm } from '@/lib/studio-film-check';

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Dependencies = {
  isAuthorizedCronRequest?: typeof isAuthorizedCronRequest;
  createServiceClient?: typeof createServiceClient;
  driveAnimeStudioRun?: typeof driveAnimeStudioRun;
  checkStudioFilm?: typeof checkStudioFilm;
  runAfterResponse?: RunAfterResponse;
};

/**
 * Makes one part of one run's write: `?run=<id>`, behind the cron's bearer (`studio-write-wake.ts` calls it). Of a run
 * that is done it looks at the film instead, where its template's films are looked at (`studio-film-check.ts`).
 *
 * Not a scheduled job, so it is not in the backend job registry. It answers before it writes, so whoever woke
 * it learns that it started and does not wait for it. A run somebody holds is left to them.
 */
export async function getStudioWriteRouteResponse(request: Request, dependencies: Dependencies = {}): Promise<Response> {
  const startedAt = Date.now();
  const answer = (status: number, body: Record<string, unknown>) =>
    applyPrivateNoStoreApiResponseHeaders(NextResponse.json(body, { status }), request);

  if (!(dependencies.isAuthorizedCronRequest ?? isAuthorizedCronRequest)(request)) return answer(401, { error: 'Unauthorized' });
  const runId = new URL(request.url).searchParams.get('run') ?? '';
  if (!RUN_ID.test(runId)) return answer(400, { error: 'Name the run to write.' });

  (dependencies.runAfterResponse ?? after)(async () => {
    try {
      const client = (dependencies.createServiceClient ?? createServiceClient)();
      const lockedBy = `studio-write:${randomUUID()}`;
      const passEndsAt = startedAt + ANIME_STUDIO_PASS_BUDGET_MS;
      const driven = await (dependencies.driveAnimeStudioRun ?? driveAnimeStudioRun)({
        client,
        runId,
        lockedBy,
        passEndsAt,
        // Its run was put off a little for it, so that nobody else would take it first.
        force: true,
        writerCall: true,
      });
      // A run that is done is nobody's to drive.
      if (!driven) await (dependencies.checkStudioFilm ?? checkStudioFilm)({ client, runId, lockedBy, endsAt: passEndsAt });
    } catch (error) {
      logBackendError('studio_write_call_failed', { runId, error });
    }
  });
  return answer(202, { started: true });
}

export function createStudioWriteRouteHandlers(dependencies?: Dependencies) {
  return {
    GET: (request: Request) => getStudioWriteRouteResponse(request, dependencies),
  };
}
