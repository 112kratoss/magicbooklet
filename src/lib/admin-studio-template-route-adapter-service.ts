import 'server-only';

import { NextResponse } from 'next/server';

import { authenticateAdminRequest } from '@/lib/admin-auth';
import { API_CACHE_CONTROL, createApiResponseHeaders, getApiRequestId } from '@/lib/api-cache';
import { logBackendRouteError } from '@/lib/backend-logger';
import {
  ADMIN_STUDIO_TEMPLATE_RATE_LIMIT,
  BackendRateLimitError,
  createBackendRateLimitResponse,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import { createServiceClient } from '@/lib/server-helpers';
import { invalidateStudioTemplatePages } from '@/lib/showcase-feed-cache';
import { STUDIO_TEMPLATE_PAGES } from '@/lib/studio-template-pages';
import { setStudioTemplateSwitch } from '@/lib/studio-template-switches';

/** HTTP shell for switching one of the studio's templates off, or back on, for everyone. */
export async function postAdminStudioTemplate(request: Request): Promise<NextResponse> {
  const headers = createApiResponseHeaders(request, API_CACHE_CONTROL.privateNoStore);

  const auth = await authenticateAdminRequest(request);
  if (!auth.authenticated) {
    return NextResponse.json(
      { error: auth.reason === 'unconfigured' ? 'Admin access is not configured.' : 'Unauthorized' },
      { status: auth.reason === 'unconfigured' ? 503 : 401, headers },
    );
  }

  const client = createServiceClient();
  try {
    await enforceBackendRateLimit(client, { ...ADMIN_STUDIO_TEMPLATE_RATE_LIMIT, key: auth.identity.reviewerUserId });
  } catch (error) {
    if (error instanceof BackendRateLimitError) return createBackendRateLimitResponse(error);
    throw error;
  }

  const body: unknown = await request.json().catch(() => null);
  const { template, isOn } = (body && typeof body === 'object' ? body : {}) as { template?: unknown; isOn?: unknown };
  // Only a real boolean: a missing or misspelt field must not read as "switch it off".
  if (typeof template !== 'string' || !STUDIO_TEMPLATE_PAGES.some(({ slug }) => slug === template) || typeof isOn !== 'boolean') {
    return NextResponse.json({ error: 'A known template and isOn (true or false) are required.' }, { status: 400, headers });
  }

  try {
    await setStudioTemplateSwitch(client, { template, isOn, reviewerId: auth.identity.reviewerUserId });
  } catch (error) {
    logBackendRouteError(JSON.stringify({
      level: 'error',
      msg: 'admin_studio_template_failed',
      requestId: getApiRequestId(request),
      error: error instanceof Error ? error.message : String(error),
    }));
    return NextResponse.json({ error: 'That could not be saved. Try again.' }, { status: 500, headers });
  }

  // The website's pages are kept ready-made: the next visitor has them drawn again.
  invalidateStudioTemplatePages();
  return NextResponse.json({ template, isOn }, { headers });
}

export function createAdminStudioTemplateRouteHandlers() {
  return {
    POST(request: Request) {
      return postAdminStudioTemplate(request);
    },
  };
}
