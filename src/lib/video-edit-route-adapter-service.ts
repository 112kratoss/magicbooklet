import 'server-only';

import { NextResponse } from 'next/server';

import { requireRegisteredUser } from '@/lib/account-identity';
import { applyPrivateNoStoreApiResponseHeaders } from '@/lib/api-cache';
import { logBackendError } from '@/lib/backend-logger';
import {
  BackendRateLimitError,
  VIDEO_EDIT_FILM_RATE_LIMIT,
  VIDEO_EDIT_MUTATION_RATE_LIMIT,
  VIDEO_EDIT_SAVE_RATE_LIMIT,
  createBackendRateLimitResponse,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import { runAfterResponseOrNow } from '@/lib/deferrable-notification';
import { wakeMediaPreviewRepair } from '@/lib/media-repair-wake';
import { authenticateRequest, createServiceClient, type AuthResult } from '@/lib/server-helpers';
import { VIDEO_EDIT_LIMITS, videoEditTextBytes } from '@/lib/video-edit-doc';
import { saveVideoEditFilm } from '@/lib/video-edit-film-service';
import { editSoundPrices } from '@/lib/video-edit-sound-start-service';
import {
  createVideoEdit, deleteVideoEdit, deleteVideoEditVersion, keepVideoEditVersion, listVideoEditVersions, listVideoEdits, readVideoEdit, readVideoEditVersion, saveVideoEdit, type VideoEditServiceResult,
} from '@/lib/video-edit-service';

/**
 * HTTP for `/api/edits`: who is asking, how often, what the body is, and the answer's status and
 * headers. What an edit is and how it is stored is the service's business. Every route here is for a
 * registered account (`src/lib/route-identity-policy.ts`).
 */

const DEFAULTS = {
  authenticateRequest, createServiceClient, enforceBackendRateLimit,
  createVideoEdit, deleteVideoEdit, deleteVideoEditVersion, keepVideoEditVersion, listVideoEditVersions, listVideoEdits, readVideoEdit, readVideoEditVersion, saveVideoEdit,
  saveVideoEditFilm, wakeMediaPreviewRepair, runAfterResponse: runAfterResponseOrNow,
};
export type VideoEditRouteAdapterDependencies = Partial<typeof DEFAULTS>;
type Resolved = typeof DEFAULTS;
type RateLimit = { scope: string; limit: number; windowSeconds: number };
type Handled = {
  auth: AuthResult;
  serviceClient: ReturnType<typeof createServiceClient>;
  /** Counts the caller where only the service knows whether there is anything to count. Past the limit it throws the answer. */
  count: (rateLimit: RateLimit) => Promise<void>;
};

/** An answer that ends a request from inside its service. */
class TurnedAway extends Error {
  constructor(readonly response: Response) {
    super('The request was turned away.');
  }
}

const toResponse = <Body>(result: VideoEditServiceResult<Body>): Response => NextResponse.json(result.body, { status: result.status });

/** Admit the caller, count them where they change something, run the handler, and answer private and uncached. */
async function handle(
  request: Request,
  dependencies: VideoEditRouteAdapterDependencies | undefined,
  rateLimit: RateLimit | null,
  run: (handled: Handled, resolved: Resolved) => Promise<Response>,
): Promise<Response> {
  const resolved: Resolved = { ...DEFAULTS, ...dependencies };
  const respond = (response: Response) => applyPrivateNoStoreApiResponseHeaders(response, request);

  // Said here as well as at the proxy, which finds a route's rule by the path as it was sent.
  const auth = await resolved.authenticateRequest(request, { requireIdentity: requireRegisteredUser });
  if (auth instanceof Response) return respond(auth);
  const serviceClient = resolved.createServiceClient();
  const count = async (limit: RateLimit) => {
    try {
      await resolved.enforceBackendRateLimit(serviceClient, { ...limit, key: auth.userId });
    } catch (error) {
      if (error instanceof BackendRateLimitError) throw new TurnedAway(createBackendRateLimitResponse(error));
      logBackendError('failed_to_enforce_video_edit_rate_limit', { error, scope: limit.scope });
      throw new TurnedAway(NextResponse.json({ error: 'Something went wrong. Try again.', code: 'EDIT_STORAGE_FAILED' }, { status: 500 }));
    }
  };
  try {
    if (rateLimit) await count(rateLimit);
    return respond(await run({ auth, serviceClient, count }, resolved));
  } catch (error) {
    if (error instanceof TurnedAway) return respond(error.response);
    throw error;
  }
}

type Body = { ok: true; value: Record<string, unknown> } | { ok: false; response: Response };

/** A JSON object no larger than an edit and its envelope. An empty body is an empty object. */
async function readBody(request: Request): Promise<Body> {
  const most = VIDEO_EDIT_LIMITS.requestBytes;
  const tooLarge = (): Body => (
    { ok: false, response: NextResponse.json({ error: 'The request is too large.', code: 'EDIT_TOO_LARGE', limit: most }, { status: 413 }) }
  );
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > most) return tooLarge();
  const text = await request.text().catch(() => null);
  if (text !== null && (text.length > most || videoEditTextBytes(text) > most)) return tooLarge();
  let value: unknown = text === null ? null : {};
  if (text !== null && text.trim() !== '') {
    try {
      value = JSON.parse(text);
    } catch {
      value = null;
    }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return { ok: false, response: NextResponse.json({ error: 'The request body must be a JSON object.', code: 'EDIT_REQUEST_INVALID' }, { status: 400 }) };
  }
  return { ok: true, value: value as Record<string, unknown> };
}

type EditContext = { params: Promise<{ id: string }> };
type VersionContext = { params: Promise<{ id: string; versionId: string }> };
type Options = { dependencies?: VideoEditRouteAdapterDependencies };

/** `/api/edits`: the account's edits, and a new one. */
export function createVideoEditCollectionRouteHandlers({ dependencies }: Options = {}) {
  return {
    GET(request: Request) {
      return handle(request, dependencies, null, async ({ auth }, resolved) => (
        toResponse(await resolved.listVideoEdits({ supabase: auth.supabase, userId: auth.userId }))
      ));
    },
    POST(request: Request) {
      return handle(request, dependencies, VIDEO_EDIT_MUTATION_RATE_LIMIT, async ({ auth, serviceClient }, resolved) => {
        const body = await readBody(request);
        if (!body.ok) return body.response;
        return toResponse(await resolved.createVideoEdit({
          serviceClient,
          userId: auth.userId,
          input: { title: body.value.title, doc: body.value.doc, createKey: request.headers.get('Idempotency-Key') ?? undefined },
        }));
      });
    },
  };
}

/** `/api/edits/[id]`: one edit, a save, a delete. */
export function createVideoEditRouteHandlers({ dependencies }: Options = {}) {
  return {
    GET(request: Request, context: EditContext) {
      return handle(request, dependencies, null, async ({ auth }, resolved) => {
        const { id } = await context.params;
        return toResponse(await resolved.readVideoEdit({ supabase: auth.supabase, userId: auth.userId, editId: id }));
      });
    },
    PATCH(request: Request, context: EditContext) {
      return handle(request, dependencies, VIDEO_EDIT_SAVE_RATE_LIMIT, async ({ auth, serviceClient }, resolved) => {
        const { id } = await context.params;
        const body = await readBody(request);
        if (!body.ok) return body.response;
        return toResponse(await resolved.saveVideoEdit({
          supabase: auth.supabase,
          serviceClient,
          userId: auth.userId,
          editId: id,
          input: { docVersion: body.value.docVersion, doc: body.value.doc, title: body.value.title },
        }));
      });
    },
    DELETE(request: Request, context: EditContext) {
      return handle(request, dependencies, VIDEO_EDIT_MUTATION_RATE_LIMIT, async ({ auth, serviceClient }, resolved) => {
        const { id } = await context.params;
        return toResponse(await resolved.deleteVideoEdit({ serviceClient, userId: auth.userId, editId: id }));
      });
    },
  };
}

/** `/api/edits/[id]/films`: a film the edit was exported to, saved to Studio. */
export function createVideoEditFilmRouteHandlers({ dependencies }: Options = {}) {
  return {
    POST(request: Request, context: EditContext) {
      return handle(request, dependencies, null, async ({ auth, serviceClient, count }, resolved) => {
        const { id } = await context.params;
        const body = await readBody(request);
        if (!body.ok) return body.response;
        const result = await resolved.saveVideoEditFilm({
          supabase: auth.supabase,
          serviceClient,
          userId: auth.userId,
          editId: id,
          input: { storagePath: body.value.storagePath, seconds: body.value.seconds, saveKey: request.headers.get('Idempotency-Key') ?? undefined },
          admit: () => count(VIDEO_EDIT_FILM_RATE_LIMIT),
        });
        // Its poster is made by the next pass of the media job, up to ten minutes off. Called now, within one.
        if (result.ok && result.status === 201) {
          resolved.runAfterResponse(async () => {
            await resolved.wakeMediaPreviewRepair().catch((error: unknown) => logBackendError('failed_to_wake_media_repair_for_edit_film', { error }));
          });
        }
        return toResponse(result);
      });
    },
  };
}

/** `/api/edits/[id]/versions`: the versions of an edit that were kept, and one more of it as it is stored. */
export function createVideoEditVersionCollectionRouteHandlers({ dependencies }: Options = {}) {
  return {
    GET(request: Request, context: EditContext) {
      return handle(request, dependencies, null, async ({ auth }, resolved) => {
        const { id } = await context.params;
        return toResponse(await resolved.listVideoEditVersions({ supabase: auth.supabase, userId: auth.userId, editId: id }));
      });
    },
    POST(request: Request, context: EditContext) {
      return handle(request, dependencies, VIDEO_EDIT_MUTATION_RATE_LIMIT, async ({ auth, serviceClient }, resolved) => {
        const { id } = await context.params;
        const body = await readBody(request);
        if (!body.ok) return body.response;
        return toResponse(await resolved.keepVideoEditVersion({ serviceClient, userId: auth.userId, editId: id, input: { title: body.value.title } }));
      });
    },
  };
}

/** `/api/edits/[id]/versions/[versionId]`: one version with its document, and its delete. */
export function createVideoEditVersionRouteHandlers({ dependencies }: Options = {}) {
  return {
    GET(request: Request, context: VersionContext) {
      return handle(request, dependencies, null, async ({ auth }, resolved) => {
        const { id, versionId } = await context.params;
        return toResponse(await resolved.readVideoEditVersion({ supabase: auth.supabase, userId: auth.userId, editId: id, versionId }));
      });
    },
    DELETE(request: Request, context: VersionContext) {
      return handle(request, dependencies, VIDEO_EDIT_MUTATION_RATE_LIMIT, async ({ auth, serviceClient }, resolved) => {
        const { id, versionId } = await context.params;
        return toResponse(await resolved.deleteVideoEditVersion({ serviceClient, userId: auth.userId, editId: id, versionId }));
      });
    },
  };
}

/** `/api/edits/sounds`: what voices and sounds cost. One is started as the creators' runs are, in the route itself. */
export function createVideoEditSoundRouteHandlers({ dependencies }: Options = {}) {
  return {
    GET(request: Request) {
      return handle(request, dependencies, null, async () => NextResponse.json({ prices: editSoundPrices() }));
    },
  };
}
