import 'server-only';

import { NextResponse } from 'next/server';

import { authenticateAdminRequest } from '@/lib/admin-auth';
import { UUID_PATTERN } from '@/lib/admin-filter-params';
import { setAdminOwnAccount } from '@/lib/admin-own-account-service';
import { API_CACHE_CONTROL, createApiResponseHeaders, getApiRequestId } from '@/lib/api-cache';
import { logBackendRouteError } from '@/lib/backend-logger';
import {
  ADMIN_OWN_ACCOUNT_RATE_LIMIT,
  BackendRateLimitError,
  createBackendRateLimitResponse,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import { createServiceClient } from '@/lib/server-helpers';

/** HTTP shell for marking an account as one of ours, or taking the mark off. */
export async function postAdminOwnAccount(request: Request): Promise<NextResponse> {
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
    await enforceBackendRateLimit(client, { ...ADMIN_OWN_ACCOUNT_RATE_LIMIT, key: auth.identity.reviewerUserId });
  } catch (error) {
    if (error instanceof BackendRateLimitError) return createBackendRateLimitResponse(error);
    throw error;
  }

  const body: unknown = await request.json().catch(() => null);
  const { userId, own } = (body && typeof body === 'object' ? body : {}) as { userId?: unknown; own?: unknown };
  // Only a real boolean: a missing or misspelt field must not read as "take it off".
  if (typeof userId !== 'string' || !UUID_PATTERN.test(userId) || typeof own !== 'boolean') {
    return NextResponse.json({ error: 'userId and own (true or false) are required.' }, { status: 400, headers });
  }

  try {
    const result = await setAdminOwnAccount(client, { userId, reviewerId: auth.identity.reviewerUserId, own });
    if (result === 'not_found') {
      return NextResponse.json({ error: 'User not found.' }, { status: 404, headers });
    }
    if (result === 'linked_guest') {
      return NextResponse.json(
        { error: 'This guest belongs to an account. Mark the account, and everything made here follows it.' },
        { status: 400, headers },
      );
    }
    return NextResponse.json({ userId, own }, { headers });
  } catch (error) {
    logBackendRouteError(JSON.stringify({
      level: 'error',
      msg: 'admin_own_account_failed',
      requestId: getApiRequestId(request),
      error: error instanceof Error ? error.message : String(error),
    }));
    return NextResponse.json({ error: 'That could not be saved. Try again.' }, { status: 500, headers });
  }
}

export function createAdminOwnAccountRouteHandlers() {
  return {
    POST(request: Request) {
      return postAdminOwnAccount(request);
    },
  };
}
