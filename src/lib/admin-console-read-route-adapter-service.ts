import 'server-only';

import { NextResponse } from 'next/server';

import { authenticateAdminRequest } from '@/lib/admin-auth';
import { UUID_PATTERN } from '@/lib/admin-filter-params';
import { openAdminMedia } from '@/lib/admin-media-service';
import { loadAdminPeople } from '@/lib/admin-people';
import { searchAdminConsole } from '@/lib/admin-search-service';
import { API_CACHE_CONTROL, createApiResponseHeaders, getApiRequestId } from '@/lib/api-cache';
import { logBackendRouteError } from '@/lib/backend-logger';
import {
  ADMIN_CONSOLE_READ_RATE_LIMIT,
  BackendRateLimitError,
  createBackendRateLimitResponse,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import { createServiceClient } from '@/lib/server-helpers';

/**
 * HTTP shell for what the console asks for after a page has drawn: a search
 * from any page, and opening one covered creation or post. Both are POST: the
 * search asks again as the operator types, and an access log would keep every
 * step of an email address; opening something private writes a record.
 */

async function readJsonObject(request: Request): Promise<Record<string, unknown>> {
  const body: unknown = await request.json().catch(() => null);
  return body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {};
}

async function withOperator(
  request: Request,
  logKey: string,
  failure: string,
  handler: (context: {
    client: ReturnType<typeof createServiceClient>;
    reviewerId: string;
    headers: Headers;
  }) => Promise<NextResponse>,
): Promise<NextResponse> {
  const headers = new Headers(createApiResponseHeaders(request, API_CACHE_CONTROL.privateNoStore));
  const auth = await authenticateAdminRequest(request);
  if (!auth.authenticated) {
    return NextResponse.json(
      { error: auth.reason === 'unconfigured' ? 'Admin access is not configured.' : 'Sign in again to continue.' },
      { status: auth.reason === 'unconfigured' ? 503 : 401, headers },
    );
  }

  try {
    const client = createServiceClient();
    const reviewerId = auth.identity.reviewerUserId;
    await enforceBackendRateLimit(client, { ...ADMIN_CONSOLE_READ_RATE_LIMIT, key: reviewerId });
    return await handler({ client, reviewerId, headers });
  } catch (error) {
    if (error instanceof BackendRateLimitError) return createBackendRateLimitResponse(error);
    logBackendRouteError(JSON.stringify({
      level: 'error',
      msg: logKey,
      requestId: getApiRequestId(request),
      error: error instanceof Error ? error.message : 'Unknown error',
    }));
    return NextResponse.json({ error: failure }, { status: 500, headers });
  }
}

export function postAdminSearch(request: Request): Promise<NextResponse> {
  return withOperator(request, 'admin_search_failed', 'Search failed. Try again.', async ({ client, headers }) => {
    const { term } = await readJsonObject(request);
    if (typeof term !== 'string') {
      return NextResponse.json({ error: 'A search term is required.' }, { status: 400, headers });
    }
    return NextResponse.json(await searchAdminConsole(client, term), { status: 200, headers });
  });
}

export function postAdminOpenMedia(request: Request): Promise<NextResponse> {
  return withOperator(request, 'admin_open_media_failed', 'Could not open it. Try again.', async ({ client, reviewerId, headers }) => {
    const { subject, id } = await readJsonObject(request);
    if ((subject !== 'generation' && subject !== 'post') || typeof id !== 'string' || !UUID_PATTERN.test(id)) {
      return NextResponse.json({ error: 'A generation or post id is required.' }, { status: 400, headers });
    }
    const opened = await openAdminMedia(client, { subject, id, reviewerId });
    if (!opened) return NextResponse.json({ error: 'It no longer exists.' }, { status: 404, headers });
    const owner = opened.ownerUserId
      ? (await loadAdminPeople(client, [opened.ownerUserId])).get(opened.ownerUserId) ?? null
      : null;
    return NextResponse.json({ ...opened, owner }, { status: 200, headers });
  });
}

export function createAdminSearchRouteHandlers() {
  return { POST(request: Request) { return postAdminSearch(request); } };
}

export function createAdminOpenMediaRouteHandlers() {
  return { POST(request: Request) { return postAdminOpenMedia(request); } };
}
