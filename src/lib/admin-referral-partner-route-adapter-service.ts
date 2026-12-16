import 'server-only';

import { NextResponse } from 'next/server';

import { authenticateAdminRequest } from '@/lib/admin-auth';
import { setAdminReferralPartner } from '@/lib/admin-referral-partner-service';
import { API_CACHE_CONTROL, createApiResponseHeaders, getApiRequestId } from '@/lib/api-cache';
import { logBackendRouteError } from '@/lib/backend-logger';
import {
  ADMIN_REFERRAL_PARTNER_RATE_LIMIT,
  BackendRateLimitError,
  createBackendRateLimitResponse,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import { createServiceClient } from '@/lib/server-helpers';

/**
 * HTTP shell for making an account a creator partner, or ending it.
 *
 * The reviewer id comes from the session and never from the body, so the log
 * names the operator who decided. A double-submitted form needs no key: the
 * database answers the same decision twice with `unchanged`.
 */

type PartnerBody = {
  userId?: unknown;
  partner?: unknown;
  reason?: unknown;
};

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Unknown error';
}

export async function postAdminReferralPartner(request: Request): Promise<NextResponse> {
  const headers = createApiResponseHeaders(request, API_CACHE_CONTROL.privateNoStore);
  const requestId = getApiRequestId(request);

  const auth = await authenticateAdminRequest(request);
  if (!auth.authenticated) {
    return NextResponse.json(
      { error: auth.reason === 'unconfigured' ? 'Admin access is not configured.' : 'Unauthorized' },
      { status: auth.reason === 'unconfigured' ? 503 : 401, headers },
    );
  }

  const client = createServiceClient();

  try {
    await enforceBackendRateLimit(client, {
      ...ADMIN_REFERRAL_PARTNER_RATE_LIMIT,
      key: auth.identity.reviewerUserId,
    });
  } catch (error) {
    if (error instanceof BackendRateLimitError) {
      return createBackendRateLimitResponse(error);
    }
    throw error;
  }

  const rawBody: unknown = await request.json().catch(() => null);
  const body: PartnerBody = rawBody && typeof rawBody === 'object' && !Array.isArray(rawBody)
    ? rawBody as PartnerBody
    : {};
  const userId = typeof body.userId === 'string' ? body.userId : '';
  const reason = typeof body.reason === 'string' ? body.reason : '';

  // Only a real boolean: a missing or misspelt field must not read as "end it".
  if (!userId || typeof body.partner !== 'boolean') {
    return NextResponse.json(
      { error: 'userId and partner (true or false) are required.' },
      { status: 400, headers },
    );
  }

  try {
    const result = await setAdminReferralPartner(client, {
      userId,
      reviewerId: auth.identity.reviewerUserId,
      partner: body.partner,
      reason,
    });

    if (result.status === 'invalid') {
      return NextResponse.json(
        { error: result.error ?? 'The decision was refused.' },
        { status: 400, headers },
      );
    }
    if (result.status === 'not_found') {
      return NextResponse.json({ error: 'User not found.' }, { status: 404, headers });
    }

    return NextResponse.json(result, { status: 200, headers });
  } catch (error) {
    logBackendRouteError(JSON.stringify({
      level: 'error',
      msg: 'admin_referral_partner_failed',
      requestId,
      error: errorMessage(error),
    }));
    return NextResponse.json(
      { error: 'The partner rate could not be saved. Confirm the creator partner migration has been applied.' },
      { status: 500, headers },
    );
  }
}

export function createAdminReferralPartnerRouteHandlers() {
  return {
    POST(request: Request) {
      return postAdminReferralPartner(request);
    },
  };
}
