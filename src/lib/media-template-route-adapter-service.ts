import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  enforceBackendRateLimit,
  MEDIA_TEMPLATE_MUTATION_RATE_LIMIT,
} from '@/lib/backend-rate-limit';
import {
  getTemplateApiAuth,
  readTemplateApiBody,
  templateApiErrorResponse,
  templateApiResponse,
} from '@/lib/media-template-api';
import {
  createMediaTemplate,
  disableMediaTemplate,
  getMediaTemplate,
  listActiveMediaTemplatesPage,
  listOwnedMediaTemplates,
  loadMediaTemplateRow,
  publishMediaTemplate,
  updateMediaTemplate,
  validateMediaTemplateGraph,
} from '@/lib/media-template-service';
import { MediaTemplateError } from '@/lib/media-template-types';
import { isIdentifiedMobileClient } from '@/lib/mobile-client-compatibility';
import {
  approveTemplateRunStep,
  cancelTemplateRun,
  createTemplateInputUploadIntent,
  createTemplateRun,
  finalizeTemplateRunInputs,
  getTemplateRun,
  retryTemplateRunStep,
  startTemplateRun,
} from '@/lib/template-run-service';
import {
  TEMPLATE_RUN_JOB_BATCH_LIMIT,
  processTemplateRunJobs,
} from '@/lib/template-run-jobs-processor';
import { logBackendError } from '@/lib/backend-logger';
import { createServiceClient } from '@/lib/server-helpers';
import { API_CACHE_CONTROL, createApiResponseHeaders } from '@/lib/api-cache';

type IdContext = { params: Promise<{ id: string }> };
type RunStepContext = { params: Promise<{ id: string; stepId: string }> };
type AdapterResult = { body: unknown; status?: number; publicCache?: boolean };
type ScheduleAfter = (callback: () => Promise<void> | void) => void;

function scheduleTemplateRunDrain(
  scheduleAfter: ScheduleAfter | undefined,
  client: SupabaseClient,
  runId: string,
) {
  if (!scheduleAfter) return;
  scheduleAfter(async () => {
    try {
      await processTemplateRunJobs({
        client,
        lockedBy: `template-route:${runId}:${Date.now()}`,
        limit: TEMPLATE_RUN_JOB_BATCH_LIMIT,
      });
    } catch (error) {
      logBackendError('template_run_route_drain_failed', { runId, error });
    }
  });
}

async function respond(
  request: Request,
  action: () => Promise<AdapterResult>,
) {
  try {
    const result = await action();
    if (result.publicCache) {
      return Response.json(result.body, {
        status: result.status ?? 200,
        headers: createApiResponseHeaders(request, API_CACHE_CONTROL.publicShortEdge),
      });
    }
    return templateApiResponse(request, result.body, result.status);
  } catch (error) {
    return templateApiErrorResponse(request, error);
  }
}

async function mutationAuth(request: Request) {
  const auth = await getTemplateApiAuth(request);
  await enforceBackendRateLimit(auth.adminClient, {
    ...MEDIA_TEMPLATE_MUTATION_RATE_LIMIT,
    key: auth.userId!,
  });
  return auth;
}

async function readOptionalBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new MediaTemplateError('Invalid JSON body.', 400, 'INVALID_JSON');
  }
}

export function createMediaTemplatesRouteHandlers() {
  return {
    GET: (request: Request) => respond(request, async () => {
      const mine = new URL(request.url).searchParams.get('mine') === '1';
      if (mine) {
        const auth = await getTemplateApiAuth(request, true);
        return { body: { templates: await listOwnedMediaTemplates(auth.adminClient, auth.userId!) } };
      }
      const url = new URL(request.url);
      const page = await listActiveMediaTemplatesPage(createServiceClient(), {
        cursor: url.searchParams.get('cursor'),
        limit: Number(url.searchParams.get('limit') ?? 48),
      });
      return { body: page, publicCache: true };
    }),
    POST: (request: Request) => respond(request, async () => {
      const auth = await mutationAuth(request);
      const template = await createMediaTemplate(
        auth.adminClient,
        auth.userId!,
        await readTemplateApiBody(request),
      );
      return { body: { template }, status: 201 };
    }),
  };
}

export function createMediaTemplateValidationRouteHandlers() {
  return {
    POST: (request: Request) => respond(request, async () => {
      const auth = await mutationAuth(request);
      const validation = await validateMediaTemplateGraph({
        client: auth.adminClient,
        userId: auth.userId!,
        body: await readTemplateApiBody(request),
      });
      return { body: { validation } };
    }),
  };
}

export function createMediaTemplateDetailRouteHandlers() {
  return {
    GET: (request: Request, context: IdContext) => respond(request, async () => {
      const { id } = await context.params;
      const auth = await getTemplateApiAuth(request, false);
      return { body: { template: await getMediaTemplate(auth.adminClient, id, auth.userId) } };
    }),
    PATCH: (request: Request, context: IdContext) => respond(request, async () => {
      const { id } = await context.params;
      const auth = await mutationAuth(request);
      const template = await updateMediaTemplate(
        auth.adminClient,
        auth.userId!,
        id,
        await readTemplateApiBody(request),
      );
      return { body: { template } };
    }),
  };
}

export function createMediaTemplateDisableRouteHandlers() {
  return {
    POST: (request: Request, context: IdContext) => respond(request, async () => {
      const { id } = await context.params;
      const auth = await mutationAuth(request);
      return { body: { template: await disableMediaTemplate(auth.adminClient, auth.userId!, id) } };
    }),
  };
}

export function createMediaTemplatePublishRouteHandlers() {
  return {
    POST: (request: Request, context: IdContext) => respond(request, async () => {
      const { id } = await context.params;
      const auth = await mutationAuth(request);
      const template = await publishMediaTemplate(
        auth.adminClient,
        auth.userId!,
        id,
        await readTemplateApiBody(request),
      );
      return { body: { template } };
    }),
  };
}

/**
 * Starting a run of a template that is not live answers everyone "Template
 * not found.". Its creator also gets TEMPLATE_NOT_ACTIVE, so a page opened on
 * their own draft or disabled template can say why instead of offering a
 * retry that cannot work. Nobody else learns that a hidden template exists.
 */
async function explainOwnTemplateRefusal(
  client: SupabaseClient,
  identifier: string,
  userId: string,
  error: unknown,
): Promise<unknown> {
  if (!(error instanceof MediaTemplateError) || error.code !== 'TEMPLATE_NOT_FOUND') return error;
  // This read only explains the refusal; when it fails, the refusal stands.
  const row = await loadMediaTemplateRow(client, identifier).catch(() => null);
  const isLive = row?.status === 'active' && row.is_active === true && Boolean(row.active_version_id);
  return row && row.creator_user_id === userId && !isLive
    ? new MediaTemplateError(error.message, 404, 'TEMPLATE_NOT_ACTIVE')
    : error;
}

export function createMediaTemplateRunsRouteHandlers({ isTest = false } = {}) {
  return {
    POST: (request: Request, context: IdContext) => respond(request, async () => {
      const { id } = await context.params;
      const auth = await mutationAuth(request);
      try {
        const run = await createTemplateRun({
          client: auth.adminClient,
          templateId: id,
          userId: auth.userId!,
          fromApp: isIdentifiedMobileClient(request.headers),
          isTest,
          body: await readOptionalBody(request),
          idempotencyKey: request.headers.get('idempotency-key'),
        });
        return { body: { run }, status: 201 };
      } catch (error) {
        throw isTest ? error : await explainOwnTemplateRefusal(auth.adminClient, id, auth.userId!, error);
      }
    }),
  };
}

export function createTemplateRunRouteHandlers() {
  return {
    GET: (request: Request, context: IdContext) => respond(request, async () => {
      const { id } = await context.params;
      const auth = await getTemplateApiAuth(request);
      const run = await getTemplateRun({
        adminClient: auth.adminClient,
        runId: id,
        userId: auth.userId!,
      });
      return { body: { run } };
    }),
  };
}

export function createTemplateRunInputSignRouteHandlers() {
  return {
    POST: (request: Request, context: IdContext) => respond(request, async () => {
      const { id } = await context.params;
      const auth = await mutationAuth(request);
      const result = await createTemplateInputUploadIntent({
        body: await readTemplateApiBody(request),
        client: auth.adminClient,
        runId: id,
        userId: auth.userId!,
      });
      return { body: result };
    }),
  };
}

export function createTemplateRunInputFinalizeRouteHandlers() {
  return {
    POST: (request: Request, context: IdContext) => respond(request, async () => {
      const { id } = await context.params;
      const auth = await mutationAuth(request);
      const run = await finalizeTemplateRunInputs({
        body: await readTemplateApiBody(request),
        client: auth.adminClient,
        runId: id,
        userId: auth.userId!,
      });
      return { body: { run } };
    }),
  };
}

export function createTemplateRunStartRouteHandlers(options: { scheduleAfter?: ScheduleAfter } = {}) {
  return {
    POST: (request: Request, context: IdContext) => respond(request, async () => {
      const { id } = await context.params;
      const auth = await mutationAuth(request);
      const run = await startTemplateRun({
        adminClient: auth.adminClient,
        runId: id,
        userId: auth.userId!,
        fromApp: isIdentifiedMobileClient(request.headers),
      });
      scheduleTemplateRunDrain(options.scheduleAfter, auth.adminClient, id);
      return { body: { run } };
    }),
  };
}

export function createTemplateRunStepRetryRouteHandlers(options: { scheduleAfter?: ScheduleAfter } = {}) {
  return {
    POST: (request: Request, context: RunStepContext) => respond(request, async () => {
      const { id, stepId } = await context.params;
      const auth = await mutationAuth(request);
      const run = await retryTemplateRunStep({
        adminClient: auth.adminClient,
        runId: id,
        stepId,
        userId: auth.userId!,
        fromApp: isIdentifiedMobileClient(request.headers),
      });
      scheduleTemplateRunDrain(options.scheduleAfter, auth.adminClient, id);
      return { body: { run } };
    }),
  };
}

export function createTemplateRunStepApprovalRouteHandlers(options: { scheduleAfter?: ScheduleAfter } = {}) {
  return {
    POST: (request: Request, context: RunStepContext) => respond(request, async () => {
      const { id, stepId } = await context.params;
      const auth = await mutationAuth(request);
      const run = await approveTemplateRunStep({
        adminClient: auth.adminClient,
        runId: id,
        stepId,
        userId: auth.userId!,
        fromApp: isIdentifiedMobileClient(request.headers),
      });
      scheduleTemplateRunDrain(options.scheduleAfter, auth.adminClient, id);
      return { body: { run } };
    }),
  };
}

export function createTemplateRunCancelRouteHandlers() {
  return {
    POST: (request: Request, context: IdContext) => respond(request, async () => {
      const { id } = await context.params;
      const auth = await mutationAuth(request);
      return { body: { run: await cancelTemplateRun(auth.adminClient, id, auth.userId!) } };
    }),
  };
}
