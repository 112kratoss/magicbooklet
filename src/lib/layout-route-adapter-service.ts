import 'server-only';

import { NextResponse } from 'next/server';

import { hasUsableFullAgentGrant } from '@/lib/agent-oauth-store';
import { applyPrivateNoStoreApiResponseHeaders } from '@/lib/api-cache';
import { logBackendError } from '@/lib/backend-logger';
import {
  BackendRateLimitError,
  LAYOUT_EXPORT_RATE_LIMIT,
  LAYOUT_EXPORT_REQUEST_RATE_LIMIT,
  LAYOUT_PROJECT_MUTATION_RATE_LIMIT,
  LAYOUT_SAVE_RATE_LIMIT,
  createBackendRateLimitResponse,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import { openLayoutExportRequest, updateLayoutExportRequest } from '@/lib/layout-export-request-service';
import { listLayoutExports, readLayoutExport, recordLayoutExport } from '@/lib/layout-export-service';
import { withLayoutFeatures } from '@/lib/layout-features';
import {
  createLayoutProject,
  deleteLayoutProject,
  listLayoutProjectHistory,
  listLayoutProjects,
  readLayoutProject,
  readLayoutProjectVersion,
  restoreLayoutProjectRevision,
  saveLayoutProject,
  type LayoutServiceResult,
} from '@/lib/layout-project-service';
import { requireRegisteredUser } from '@/lib/account-identity';
import { LAYOUT_STORAGE_LIMITS, layoutUtf8Bytes } from '@/lib/layout-projects';
import { authenticateRequest, createServiceClient, type AuthResult } from '@/lib/server-helpers';

/**
 * HTTP for `/api/layouts` (plan decision 7): who is asking, how often, what the body is, and the
 * answer's status and headers. What a layout is and how it is stored is the services' business.
 *
 * Every route here is for a registered account (`src/lib/route-identity-policy.ts`; the proxy
 * refuses a guest before the handler runs). A browser's change is always the creator's own: the
 * actor is never read from the request.
 */

export type LayoutRouteAdapterDependencies = {
  authenticateRequest?: typeof authenticateRequest;
  createServiceClient?: typeof createServiceClient;
  enforceBackendRateLimit?: typeof enforceBackendRateLimit;
  createLayoutProject?: typeof createLayoutProject;
  deleteLayoutProject?: typeof deleteLayoutProject;
  hasUsableFullAgentGrant?: typeof hasUsableFullAgentGrant;
  listLayoutExports?: typeof listLayoutExports;
  listLayoutProjectHistory?: typeof listLayoutProjectHistory;
  listLayoutProjects?: typeof listLayoutProjects;
  openLayoutExportRequest?: typeof openLayoutExportRequest;
  readLayoutExport?: typeof readLayoutExport;
  readLayoutProject?: typeof readLayoutProject;
  readLayoutProjectVersion?: typeof readLayoutProjectVersion;
  recordLayoutExport?: typeof recordLayoutExport;
  restoreLayoutProjectRevision?: typeof restoreLayoutProjectRevision;
  saveLayoutProject?: typeof saveLayoutProject;
  updateLayoutExportRequest?: typeof updateLayoutExportRequest;
};

function resolveDependencies(dependencies: LayoutRouteAdapterDependencies | undefined) {
  return {
    authenticateRequest: dependencies?.authenticateRequest ?? authenticateRequest,
    createServiceClient: dependencies?.createServiceClient ?? createServiceClient,
    enforceBackendRateLimit: dependencies?.enforceBackendRateLimit ?? enforceBackendRateLimit,
    createLayoutProject: dependencies?.createLayoutProject ?? createLayoutProject,
    deleteLayoutProject: dependencies?.deleteLayoutProject ?? deleteLayoutProject,
    hasUsableFullAgentGrant: dependencies?.hasUsableFullAgentGrant ?? hasUsableFullAgentGrant,
    listLayoutExports: dependencies?.listLayoutExports ?? listLayoutExports,
    listLayoutProjectHistory: dependencies?.listLayoutProjectHistory ?? listLayoutProjectHistory,
    listLayoutProjects: dependencies?.listLayoutProjects ?? listLayoutProjects,
    openLayoutExportRequest: dependencies?.openLayoutExportRequest ?? openLayoutExportRequest,
    readLayoutExport: dependencies?.readLayoutExport ?? readLayoutExport,
    readLayoutProject: dependencies?.readLayoutProject ?? readLayoutProject,
    readLayoutProjectVersion: dependencies?.readLayoutProjectVersion ?? readLayoutProjectVersion,
    recordLayoutExport: dependencies?.recordLayoutExport ?? recordLayoutExport,
    restoreLayoutProjectRevision: dependencies?.restoreLayoutProjectRevision ?? restoreLayoutProjectRevision,
    saveLayoutProject: dependencies?.saveLayoutProject ?? saveLayoutProject,
    updateLayoutExportRequest: dependencies?.updateLayoutExportRequest ?? updateLayoutExportRequest,
  };
}

type Resolved = ReturnType<typeof resolveDependencies>;
type RateLimit = { scope: string; limit: number; windowSeconds: number };
type Handled = { auth: AuthResult; serviceClient: ReturnType<typeof createServiceClient> };

/** Every answer of these routes goes through here, so a document never reaches a page without its features named. */
const toResponse = <Body>(result: LayoutServiceResult<Body>): Response =>
  NextResponse.json(withLayoutFeatures(result.body), { status: result.status });

/**
 * One request: admit the caller, count it against a limit when it changes something, run the
 * handler, and send the answer private and uncached, whatever it is.
 */
async function handle(
  request: Request,
  dependencies: LayoutRouteAdapterDependencies | undefined,
  rateLimit: RateLimit | null,
  run: (handled: Handled, resolved: Resolved) => Promise<Response>,
): Promise<Response> {
  const resolved = resolveDependencies(dependencies);
  const respond = (response: Response) => applyPrivateNoStoreApiResponseHeaders(response, request);

  // Registered accounts alone, said here as well as at the proxy: the proxy finds a route's rule
  // by the path as it was sent, and a path with a letter percent-encoded finds none.
  const auth = await resolved.authenticateRequest(request, { requireIdentity: requireRegisteredUser });
  if (auth instanceof Response) return respond(auth);
  const serviceClient = resolved.createServiceClient();

  if (rateLimit) {
    try {
      await resolved.enforceBackendRateLimit(serviceClient, { ...rateLimit, key: auth.userId });
    } catch (error) {
      if (error instanceof BackendRateLimitError) return respond(createBackendRateLimitResponse(error));
      logBackendError('failed_to_enforce_layout_rate_limit', { error, scope: rateLimit.scope });
      return respond(
        NextResponse.json({ error: 'Something went wrong. Try again.', code: 'LAYOUT_STORAGE_FAILED' }, { status: 500 }),
      );
    }
  }
  return respond(await run({ auth, serviceClient }, resolved));
}

type Body = { ok: true; value: Record<string, unknown> } | { ok: false; response: Response };

/** A JSON object no larger than a layout and its envelope. An empty body is an empty object. */
async function readBody(request: Request): Promise<Body> {
  const tooLarge = (): Body => ({
    ok: false,
    response: NextResponse.json(
      { error: 'The request is too large.', code: 'LAYOUT_TOO_LARGE', limit: LAYOUT_STORAGE_LIMITS.requestBytes },
      { status: 413 },
    ),
  });
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > LAYOUT_STORAGE_LIMITS.requestBytes) return tooLarge();

  const text = await request.text().catch(() => null);
  // A character is at least one byte, so a text longer than the cap is over it without counting.
  if (text !== null && (text.length > LAYOUT_STORAGE_LIMITS.requestBytes || layoutUtf8Bytes(text) > LAYOUT_STORAGE_LIMITS.requestBytes)) {
    return tooLarge();
  }
  let value: unknown = {};
  if (text === null) value = null;
  else if (text.trim() !== '') {
    try {
      value = JSON.parse(text);
    } catch {
      value = null;
    }
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: 'The request body must be a JSON object.', code: 'LAYOUT_REQUEST_INVALID' },
        { status: 400 },
      ),
    };
  }
  return { ok: true, value: value as Record<string, unknown> };
}

type ProjectContext = { params: Promise<{ id: string }> };
type ExportRequestContext = { params: Promise<{ id: string; requestId: string }> };
type RevisionContext = { params: Promise<{ id: string; entryId: string }> };
type Options = { dependencies?: LayoutRouteAdapterDependencies };

/** `/api/layouts`: the account's layouts, and a new one. */
export function createLayoutCollectionRouteHandlers({ dependencies }: Options = {}) {
  return {
    GET(request: Request) {
      return handle(request, dependencies, null, async ({ auth }, resolved) =>
        toResponse(await resolved.listLayoutProjects({ supabase: auth.supabase, userId: auth.userId })),
      );
    },
    POST(request: Request) {
      return handle(request, dependencies, LAYOUT_PROJECT_MUTATION_RATE_LIMIT, async ({ auth, serviceClient }, resolved) => {
        const body = await readBody(request);
        if (!body.ok) return body.response;
        return toResponse(
          await resolved.createLayoutProject({
            serviceClient,
            userId: auth.userId,
            // The key the studio made once for this new layout and sends on every retry of its create.
            input: { title: body.value.title, doc: body.value.doc, createKey: request.headers.get('Idempotency-Key') ?? undefined },
          }),
        );
      });
    },
  };
}

/**
 * `/api/layouts/[id]`: one layout, a save, a delete. `?view=version` is where the layout is and who
 * took it there, without the document: what an open studio asks while an agent may be changing it.
 * It says as well whether an agent waits for a clip of the version the layout is at (`exportRequest`).
 * With `&agent=1` the answer also says whether an agent still can (`agentConnected`), left out when
 * that cannot be read.
 */
export function createLayoutProjectRouteHandlers({ dependencies }: Options = {}) {
  return {
    GET(request: Request, context: ProjectContext) {
      return handle(request, dependencies, null, async ({ auth, serviceClient }, resolved) => {
        const { id } = await context.params;
        const asked = new URL(request.url).searchParams;
        const of = { supabase: auth.supabase, userId: auth.userId, projectId: id };
        if (asked.get('view') !== 'version') return toResponse(await resolved.readLayoutProject(of));
        const [version, exportRequest, agentConnected] = await Promise.all([
          resolved.readLayoutProjectVersion(of),
          resolved.openLayoutExportRequest(of),
          asked.get('agent') === '1'
            ? resolved.hasUsableFullAgentGrant(serviceClient, auth.userId).catch((error: unknown) => {
                logBackendError('failed_to_read_agent_grant_for_layout', { error });
                return undefined;
              })
            : undefined,
        ]);
        if (!version.ok) return toResponse(version);
        return toResponse({
          ...version,
          body: {
            ...version.body,
            // One of an older version is nobody's to draw: no studio holds that version now.
            ...(exportRequest && exportRequest.docVersion === version.body.layout.docVersion ? { exportRequest } : {}),
            ...(agentConnected === undefined ? {} : { agentConnected }),
          },
        });
      });
    },
    PATCH(request: Request, context: ProjectContext) {
      return handle(request, dependencies, LAYOUT_SAVE_RATE_LIMIT, async ({ auth, serviceClient }, resolved) => {
        const { id } = await context.params;
        const body = await readBody(request);
        if (!body.ok) return body.response;
        return toResponse(
          await resolved.saveLayoutProject({
            supabase: auth.supabase,
            serviceClient,
            userId: auth.userId,
            projectId: id,
            input: { docVersion: body.value.docVersion, doc: body.value.doc, title: body.value.title },
          }),
        );
      });
    },
    DELETE(request: Request, context: ProjectContext) {
      return handle(request, dependencies, LAYOUT_PROJECT_MUTATION_RATE_LIMIT, async ({ auth, serviceClient }, resolved) => {
        const { id } = await context.params;
        return toResponse(await resolved.deleteLayoutProject({ serviceClient, userId: auth.userId, projectId: id }));
      });
    },
  };
}

/** `/api/layouts/[id]/history`: the layout's revisions, newest first, without their documents. */
export function createLayoutHistoryRouteHandlers({ dependencies }: Options = {}) {
  return {
    GET(request: Request, context: ProjectContext) {
      return handle(request, dependencies, null, async ({ auth }, resolved) => {
        const { id } = await context.params;
        return toResponse(
          await resolved.listLayoutProjectHistory({ supabase: auth.supabase, userId: auth.userId, projectId: id }),
        );
      });
    },
  };
}

/** `/api/layouts/[id]/history/[entryId]/restore`: put that revision's document back. */
export function createLayoutHistoryRestoreRouteHandlers({ dependencies }: Options = {}) {
  return {
    POST(request: Request, context: RevisionContext) {
      return handle(request, dependencies, LAYOUT_PROJECT_MUTATION_RATE_LIMIT, async ({ auth, serviceClient }, resolved) => {
        const { id, entryId } = await context.params;
        const body = await readBody(request);
        if (!body.ok) return body.response;
        return toResponse(
          await resolved.restoreLayoutProjectRevision({
            supabase: auth.supabase,
            serviceClient,
            userId: auth.userId,
            projectId: id,
            entryId,
            input: { docVersion: body.value.docVersion },
          }),
        );
      });
    },
  };
}

/**
 * `/api/layouts/[id]/exports`: the clips exported from the layout, and the record of a new one.
 * `?export=<export id>` reads one, answered 410 `LAYOUT_EXPORT_CLIP_GONE` when its clip is gone.
 */
export function createLayoutExportsRouteHandlers({ dependencies }: Options = {}) {
  return {
    GET(request: Request, context: ProjectContext) {
      return handle(request, dependencies, null, async ({ auth, serviceClient }, resolved) => {
        const { id } = await context.params;
        const of = { supabase: auth.supabase, serviceClient, userId: auth.userId, projectId: id };
        const exportId = new URL(request.url).searchParams.get('export');
        return exportId === null
          ? toResponse(await resolved.listLayoutExports(of))
          : toResponse(await resolved.readLayoutExport({ ...of, exportId }));
      });
    },
    POST(request: Request, context: ProjectContext) {
      return handle(request, dependencies, LAYOUT_EXPORT_RATE_LIMIT, async ({ auth, serviceClient }, resolved) => {
        const { id } = await context.params;
        const body = await readBody(request);
        if (!body.ok) return body.response;
        return toResponse(
          await resolved.recordLayoutExport({ serviceClient, userId: auth.userId, projectId: id, input: body.value }),
        );
      });
    },
  };
}

/**
 * `/api/layouts/[id]/export-requests/[requestId]`: an open studio takes a clip an agent asked for,
 * says it is still at it, and finishes it (`layout-export-request-service.ts`).
 */
export function createLayoutExportRequestRouteHandlers({ dependencies }: Options = {}) {
  return {
    POST(request: Request, context: ExportRequestContext) {
      return handle(request, dependencies, LAYOUT_EXPORT_REQUEST_RATE_LIMIT, async ({ auth, serviceClient }, resolved) => {
        const { id, requestId } = await context.params;
        const body = await readBody(request);
        if (!body.ok) return body.response;
        return toResponse(
          await resolved.updateLayoutExportRequest({ serviceClient, userId: auth.userId, projectId: id, requestId, input: body.value }),
        );
      });
    },
  };
}
