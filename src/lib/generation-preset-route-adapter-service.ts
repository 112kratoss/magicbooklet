import 'server-only';

import { NextResponse } from 'next/server';

import {
  createApiResponseHeaders,
  createPrivateNoStoreApiResponseHeaders,
  getApiRequestId,
  getViewerAwareApiCacheControl,
} from '@/lib/api-cache';
import {
  BackendRateLimitError,
  createBackendRateLimitResponse,
  enforceBackendRateLimit,
  GENERATION_PRESET_QUOTE_RATE_LIMIT,
  GENERATION_PRESET_READ_RATE_LIMIT,
} from '@/lib/backend-rate-limit';
import { logBackendRouteError } from '@/lib/backend-logger';
import { CatalogError } from '@/lib/generation-model-catalog';
import { PresetRequestError } from '@/lib/generation-preset-run';
import {
  getPresetForRoute,
  listPresetsForRoute,
  presetPlatformForRequest,
  quotePresetForRoute,
  type PresetServiceDependencies,
} from '@/lib/generation-preset-service';
import { withProviderFetchRequestId } from '@/lib/provider-fetch';
import { getVerifiedAuthUserResult } from '@/lib/server-auth-user';
import { createServiceClient, createUserClient } from '@/lib/server-helpers';
import { getFeedNetworkKeyHash } from '@/lib/showcase-feed-identity';
import { listShownStudioTemplates } from '@/lib/studio-template-switches';
import { isPresetSlug, PRESET_NOT_FOUND_CODE } from '../../ugc-mobile/lib/preset-policy/preset-policy';

/**
 * The one-tap templates' public routes: the list, one template, and the price
 * of a run with the person's clip. No token is needed; one that is sent must
 * verify (as on the search routes), and only a template's testers see a
 * staged version. A visitor's answer is the same for every visitor, so the
 * edge may keep it a minute; a token's is private.
 */

type PresetRouteDependencies = {
  createServiceClient?: typeof createServiceClient;
  createUserClient?: typeof createUserClient;
  enforceBackendRateLimit?: typeof enforceBackendRateLimit;
  getFeedNetworkKeyHash?: typeof getFeedNetworkKeyHash;
  logError?: typeof logBackendRouteError;
  service?: PresetServiceDependencies;
  listPresets?: typeof listPresetsForRoute;
  listShownStudioTemplates?: typeof listShownStudioTemplates;
  getPreset?: typeof getPresetForRoute;
  quotePreset?: typeof quotePresetForRoute;
};

function resolveDependencies(dependencies: PresetRouteDependencies = {}) {
  return {
    createServiceClient: dependencies.createServiceClient ?? createServiceClient,
    createUserClient: dependencies.createUserClient ?? createUserClient,
    enforceBackendRateLimit: dependencies.enforceBackendRateLimit ?? enforceBackendRateLimit,
    getFeedNetworkKeyHash: dependencies.getFeedNetworkKeyHash ?? getFeedNetworkKeyHash,
    logError: dependencies.logError ?? logBackendRouteError,
    service: dependencies.service ?? {},
    listPresets: dependencies.listPresets ?? listPresetsForRoute,
    listShownStudioTemplates: dependencies.listShownStudioTemplates ?? listShownStudioTemplates,
    getPreset: dependencies.getPreset ?? getPresetForRoute,
    quotePreset: dependencies.quotePreset ?? quotePresetForRoute,
  };
}

type Resolved = ReturnType<typeof resolveDependencies>;

class PresetRouteRefusal extends Error {
  constructor(readonly response: NextResponse) {
    super('refused');
  }
}

function privateJson(request: Request, body: unknown, status: number) {
  return NextResponse.json(body, { status, headers: createPrivateNoStoreApiResponseHeaders(request) });
}

/** No token is a visitor; a token must verify, a guest's included, or the answer is 401. */
async function resolveViewerUserId(request: Request, dependencies: Resolved): Promise<string | null> {
  if (!request.headers.get('Authorization')) return null;
  try {
    const { data: { user }, error } = await getVerifiedAuthUserResult(dependencies.createUserClient(request));
    if (!error && user?.id) return user.id;
  } catch {
    // Read as a token that does not verify.
  }
  throw new PresetRouteRefusal(privateJson(request, { code: 'UNAUTHORIZED', error: 'Authentication required.' }, 401));
}

async function countRequest(
  request: Request,
  dependencies: Resolved,
  limit: typeof GENERATION_PRESET_READ_RATE_LIMIT | typeof GENERATION_PRESET_QUOTE_RATE_LIMIT,
  userId: string | null,
) {
  try {
    await dependencies.enforceBackendRateLimit(dependencies.createServiceClient(), {
      ...limit,
      key: userId ?? dependencies.getFeedNetworkKeyHash(request),
    });
  } catch (error) {
    if (error instanceof BackendRateLimitError) {
      const response = createBackendRateLimitResponse(error);
      for (const [name, value] of Object.entries(createPrivateNoStoreApiResponseHeaders(request))) {
        response.headers.set(name, value);
      }
      throw new PresetRouteRefusal(response);
    }
    throw error;
  }
}

function refusalResponse(request: Request, error: unknown, dependencies: Resolved, logEvent: string): NextResponse {
  if (error instanceof PresetRouteRefusal) return error.response;
  if (error instanceof PresetRequestError) {
    return privateJson(request, {
      code: error.code,
      error: error.message,
      ...(Object.keys(error.fieldErrors).length > 0 ? { fieldErrors: error.fieldErrors } : {}),
    }, error.status);
  }
  if (error instanceof CatalogError) {
    return privateJson(request, { code: error.code, error: error.message, fieldErrors: error.fieldErrors }, error.status);
  }
  dependencies.logError(logEvent, error);
  return privateJson(request, { code: 'INTERNAL_ERROR', error: 'Templates are unavailable right now. Try again in a moment.' }, 500);
}

function notFound(request: Request) {
  return privateJson(request, { code: PRESET_NOT_FOUND_CODE, error: 'This template is not available.' }, 404);
}

/** The answer a viewer-aware public read gives: the edge's to keep only for a visitor. */
function viewerAwareJson(request: Request, body: unknown, viewerUserId: string | null, staged = false) {
  const keepable = !request.headers.get('Authorization') && viewerUserId === null && !staged;
  return NextResponse.json(body, {
    headers: createApiResponseHeaders(request, getViewerAwareApiCacheControl(!keepable), { vary: ['Authorization'] }),
  });
}

function readPlatform(request: Request): 'web' | 'mobile' {
  const asked = new URL(request.url).searchParams.get('platform');
  if (asked === 'web' || asked === 'mobile') return asked;
  return presetPlatformForRequest(request);
}

/**
 * `GET /api/presets?platform=web|mobile`: the one-tap templates, and which of the studio's own
 * templates, whose cards are built into the app, are switched on (`studio-template-switches.ts`).
 */
export async function getPresetListRouteResponse({
  request,
  dependencies,
}: {
  request: Request;
  dependencies?: PresetRouteDependencies;
}) {
  const resolved = resolveDependencies(dependencies);
  return withProviderFetchRequestId(getApiRequestId(request), async () => {
    try {
      const viewerUserId = await resolveViewerUserId(request, resolved);
      await countRequest(request, resolved, GENERATION_PRESET_READ_RATE_LIMIT, viewerUserId);
      const client = resolved.createServiceClient();
      const [body, studioTemplates] = await Promise.all([
        resolved.listPresets({ client, platform: readPlatform(request), dependencies: resolved.service }),
        // Left out when it cannot be read: the app then goes by the last answer it had.
        resolved.listShownStudioTemplates(client).catch((error: unknown) => {
          resolved.logError('studio_template_switches_read_failed', error);
          return null;
        }),
      ]);
      return viewerAwareJson(request, { ...body, ...(studioTemplates ? { studioTemplates } : {}) }, viewerUserId);
    } catch (error) {
      return refusalResponse(request, error, resolved, 'generation_presets_list_failed');
    }
  });
}

function readRequestedVersion(request: Request): number | null | 'invalid' {
  const value = new URL(request.url).searchParams.get('version');
  if (value === null || value === '') return null;
  const version = Number(value);
  return Number.isSafeInteger(version) && version >= 1 ? version : 'invalid';
}

/** `GET /api/presets/:slug`, with `?version=` for a tester's staged version. */
export async function getPresetRouteResponse({
  request,
  slug,
  dependencies,
}: {
  request: Request;
  slug: string;
  dependencies?: PresetRouteDependencies;
}) {
  const resolved = resolveDependencies(dependencies);
  return withProviderFetchRequestId(getApiRequestId(request), async () => {
    try {
      if (!isPresetSlug(slug)) return notFound(request);
      const requestedVersion = readRequestedVersion(request);
      if (requestedVersion === 'invalid') return notFound(request);
      const viewerUserId = await resolveViewerUserId(request, resolved);
      await countRequest(request, resolved, GENERATION_PRESET_READ_RATE_LIMIT, viewerUserId);
      const body = await resolved.getPreset({
        client: resolved.createServiceClient(),
        slug,
        viewer: { platform: readPlatform(request), userId: viewerUserId },
        requestedVersion,
        dependencies: resolved.service,
      });
      return viewerAwareJson(request, body, viewerUserId, body.preset.staged || requestedVersion !== null);
    } catch (error) {
      return refusalResponse(request, error, resolved, 'generation_preset_read_failed');
    }
  });
}

/** `POST /api/presets/:slug/quote`: never kept by the edge. */
export async function postPresetQuoteRouteResponse({
  request,
  slug,
  dependencies,
}: {
  request: Request;
  slug: string;
  dependencies?: PresetRouteDependencies;
}) {
  const resolved = resolveDependencies(dependencies);
  return withProviderFetchRequestId(getApiRequestId(request), async () => {
    try {
      if (!isPresetSlug(slug)) return notFound(request);
      const viewerUserId = await resolveViewerUserId(request, resolved);
      await countRequest(request, resolved, GENERATION_PRESET_QUOTE_RATE_LIMIT, viewerUserId);
      let body: unknown;
      try {
        body = await request.json();
      } catch {
        return privateJson(request, { code: 'INVALID_PRESET_INPUTS', error: 'The request body must be JSON.' }, 422);
      }
      const quote = await resolved.quotePreset({
        client: resolved.createServiceClient(),
        slug,
        viewer: { platform: presetPlatformForRequest(request), userId: viewerUserId },
        body,
        dependencies: resolved.service,
      });
      return privateJson(request, quote, 200);
    } catch (error) {
      return refusalResponse(request, error, resolved, 'generation_preset_quote_failed');
    }
  });
}
