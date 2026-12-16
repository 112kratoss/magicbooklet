import 'server-only';

import { after, NextResponse } from 'next/server';

import { applyPrivateNoStoreApiResponseHeaders, getApiRequestId } from '@/lib/api-cache';
import {
  BackendRateLimitError,
  createBackendRateLimitResponse,
} from '@/lib/backend-rate-limit';
import type { RunAfterResponse } from '@/lib/deferrable-notification';
import { withProviderFetchRequestId } from '@/lib/provider-fetch';
import { createServiceClient, createUserClient } from '@/lib/server-helpers';

type GenerationRouteBody = Record<string, unknown>;

export type GenerationRouteResult =
  | {
      ok: true;
      body: GenerationRouteBody;
    }
  | {
      ok: false;
      body: GenerationRouteBody;
      status: number;
      rateLimitError?: BackendRateLimitError;
    };

export type GenerationRouteOperationInput = {
  createAdminSupabase: typeof createServiceClient;
  createUserSupabase: () => ReturnType<typeof createUserClient>;
  kieApiKey?: string;
  readRequestBody?: () => Promise<unknown>;
  request: Request;
  /**
   * A status check tells the creator's devices what it found once it has
   * answered. A start that was queued goes on asking for its place.
   */
  runAfterResponse?: RunAfterResponse;
};

type GenerationRouteOperation = (
  input: GenerationRouteOperationInput,
) => Promise<GenerationRouteResult>;

type GenerationRouteAdapterDependencies = {
  createServiceClient?: typeof createServiceClient;
  createUserClient?: typeof createUserClient;
  runAfterResponse?: RunAfterResponse;
  withProviderFetchRequestId?: typeof withProviderFetchRequestId;
};

function resolveDependencies(dependencies: GenerationRouteAdapterDependencies | undefined) {
  return {
    createServiceClient: dependencies?.createServiceClient ?? createServiceClient,
    createUserClient: dependencies?.createUserClient ?? createUserClient,
    runAfterResponse: dependencies?.runAfterResponse ?? ((task) => after(task)),
    withProviderFetchRequestId:
      dependencies?.withProviderFetchRequestId ?? withProviderFetchRequestId,
  };
}

function createGenerationJsonResponse(result: GenerationRouteResult) {
  if (!result.ok && result.rateLimitError) {
    return createBackendRateLimitResponse(result.rateLimitError);
  }

  return NextResponse.json(result.body, { status: result.ok ? 200 : result.status });
}

async function runGenerationRouteOperation({
  dependencies,
  kieApiKey,
  operation,
  readRequestBody,
  request,
  runAfterResponse,
}: {
  dependencies: ReturnType<typeof resolveDependencies>;
  kieApiKey?: string;
  operation: GenerationRouteOperation;
  readRequestBody?: () => Promise<unknown>;
  request: Request;
  runAfterResponse?: RunAfterResponse;
}) {
  return dependencies.withProviderFetchRequestId(getApiRequestId(request), async () => {
    const response = createGenerationJsonResponse(await operation({
      createAdminSupabase: dependencies.createServiceClient,
      createUserSupabase: () => dependencies.createUserClient(request),
      kieApiKey,
      ...(readRequestBody ? { readRequestBody } : {}),
      request,
      ...(runAfterResponse ? { runAfterResponse } : {}),
    }));

    return applyPrivateNoStoreApiResponseHeaders(response, request);
  });
}

export function postGenerationRouteResponse({
  dependencies,
  kieApiKey,
  postGenerationForRoute,
  request,
}: {
  dependencies?: GenerationRouteAdapterDependencies;
  kieApiKey?: string;
  postGenerationForRoute: GenerationRouteOperation;
  request: Request;
}) {
  const resolvedDependencies = resolveDependencies(dependencies);

  return runGenerationRouteOperation({
    dependencies: resolvedDependencies,
    kieApiKey,
    operation: postGenerationForRoute,
    readRequestBody: () => request.json(),
    request,
    // A start over the provider's limits answers as queued, and the request
    // that queued it sends it from here when its turn comes.
    runAfterResponse: resolvedDependencies.runAfterResponse,
  });
}

export function getGenerationRouteResponse({
  dependencies,
  getGenerationForRoute,
  kieApiKey,
  request,
}: {
  dependencies?: GenerationRouteAdapterDependencies;
  getGenerationForRoute: GenerationRouteOperation;
  kieApiKey?: string;
  request: Request;
}) {
  const resolvedDependencies = resolveDependencies(dependencies);

  return runGenerationRouteOperation({
    dependencies: resolvedDependencies,
    kieApiKey,
    operation: getGenerationForRoute,
    request,
    // The app polls this while a generation runs, and waits on each answer to
    // show how it ended. A poll that finds the provider failed it also tells
    // the creator's devices, which is sent once the poll is answered.
    runAfterResponse: resolvedDependencies.runAfterResponse,
  });
}

type GenerationItemRouteContext = { params: Promise<{ id: string }> };

/**
 * The handlers of a route under one creation (`/api/generations/[id]/…`) that reads with GET and
 * starts with POST the way the creators' own routes do: the same sign-in, body reader, key and
 * queue served after the answer. Each operation is made for the creation the address names.
 */
export function createGenerationItemRouteHandlers({
  dependencies,
  getForRoute,
  postForRoute,
  kieApiKey = process.env.KIE_AI_API_KEY,
}: {
  dependencies?: GenerationRouteAdapterDependencies;
  getForRoute: (generationId: string) => GenerationRouteOperation;
  postForRoute: (generationId: string) => GenerationRouteOperation;
  kieApiKey?: string;
}) {
  return {
    async GET(request: Request, context: GenerationItemRouteContext) {
      const { id } = await context.params;
      return getGenerationRouteResponse({ dependencies, getGenerationForRoute: getForRoute(id), kieApiKey, request });
    },
    async POST(request: Request, context: GenerationItemRouteContext) {
      const { id } = await context.params;
      return postGenerationRouteResponse({ dependencies, postGenerationForRoute: postForRoute(id), kieApiKey, request });
    },
  };
}

export const GENERATION_ROUTE_RETIRED_CODE = 'GENERATION_ROUTE_RETIRED';

/** Said to an app too old to start on POST /api/generations, and to any other caller. */
export const GENERATION_ROUTE_RETIRED_MESSAGE =
  'This way of starting a creation has been retired. Update Magic Booklet to keep creating, or start again from the current creator.';

/**
 * A start on a per-kind route (product decision 21, 2026-10-17). Every supported
 * build and the web start on POST /api/generations, which measures what it
 * charges for; the per-kind routes are only polled now. Nothing is read, asked
 * of the caller, quoted or held before this answer.
 */
async function answerRetiredGenerationStart(): Promise<GenerationRouteResult> {
  return {
    ok: false,
    status: 410,
    body: { code: GENERATION_ROUTE_RETIRED_CODE, error: GENERATION_ROUTE_RETIRED_MESSAGE },
  };
}

/**
 * The handlers of /api/generate, /api/generate-image and /api/generate-video:
 * GET checks a run's status, as every supported build and the web still do;
 * POST answers 410.
 */
export function createGenerationRouteHandlers({
  dependencies,
  getGenerationForRoute,
  kieApiKey = process.env.KIE_AI_API_KEY,
}: {
  dependencies?: GenerationRouteAdapterDependencies;
  getGenerationForRoute: GenerationRouteOperation;
  kieApiKey?: string;
}) {
  const resolvedDependencies = resolveDependencies(dependencies);
  return {
    GET(request: Request) {
      return getGenerationRouteResponse({
        dependencies,
        getGenerationForRoute,
        kieApiKey,
        request,
      });
    },
    POST(request: Request) {
      // No body reader and no key: the answer needs neither.
      return runGenerationRouteOperation({
        dependencies: resolvedDependencies,
        operation: answerRetiredGenerationStart,
        request,
      });
    },
  };
}
