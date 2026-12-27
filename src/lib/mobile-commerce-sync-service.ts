import { getVerifiedAuthUserResult } from '@/lib/server-auth-user';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logBackendError } from '@/lib/backend-logger';

import {
  BackendRateLimitError,
  MOBILE_COMMERCE_SYNC_RATE_LIMIT,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import {
  MobileCommerceError,
  completeMobilePurchase,
  normalizeMobileCommercePayload,
  resolveMobilePurchaseAuthority,
  verifyMobilePurchase,
  type MobileCommerceSyncResult,
  type RunAfterResponse,
} from '@/lib/mobile-commerce';

type RouteBody = Record<string, unknown>;

export type MobileCommerceSyncRouteResult =
  | {
    ok: true;
    body: MobileCommerceSyncResult;
  }
  | {
    ok: false;
    body: RouteBody;
    status: number;
    rateLimitError?: BackendRateLimitError;
  };

type UserSupabaseClient = SupabaseClient;
type AdminSupabaseClient = Parameters<typeof enforceBackendRateLimit>[0] & SupabaseClient;

export interface MobileCommerceSyncRouteInput {
  getAdminSupabase: () => unknown;
  readRequestBody?: () => Promise<unknown>;
  requestBody?: unknown;
  /** Runs a task once the route has answered; the purchase queues its notifications on it. */
  runAfterResponse?: RunAfterResponse;
  userSupabase: unknown;
}

async function getAuthenticatedMobileUserId(userSupabase: UserSupabaseClient) {
  const {
    data: { user },
    error: authError,
  } = await getVerifiedAuthUserResult(userSupabase);

  return authError || !user ? null : user.id;
}

async function readRequestBody(input: MobileCommerceSyncRouteInput) {
  if ('requestBody' in input) return input.requestBody;
  return input.readRequestBody ? input.readRequestBody() : {};
}

function commerceErrorResult(error: MobileCommerceError): MobileCommerceSyncRouteResult {
  return {
    ok: false,
    body: { error: error.message },
    status: error.status,
  };
}

async function enforceSyncRateLimit(adminSupabase: AdminSupabaseClient, userId: string) {
  try {
    await enforceBackendRateLimit(adminSupabase, {
      ...MOBILE_COMMERCE_SYNC_RATE_LIMIT,
      key: userId,
    });
  } catch (error) {
    if (error instanceof BackendRateLimitError) {
      return {
        ok: false,
        body: { error: error.message },
        status: error.status,
        rateLimitError: error,
      } satisfies MobileCommerceSyncRouteResult;
    }

    logBackendError('mobile_commerce_sync_rate_limit_check_failed', { error: error });
    return {
      ok: false,
      body: { error: 'Failed to check commerce sync limits.' },
      status: 500,
    } satisfies MobileCommerceSyncRouteResult;
  }

  return null;
}

export async function syncMobileCommerceForRoute(
  input: MobileCommerceSyncRouteInput,
): Promise<MobileCommerceSyncRouteResult> {
  try {
    const userSupabase = input.userSupabase as UserSupabaseClient;
    const userId = await getAuthenticatedMobileUserId(userSupabase);
    if (!userId) {
      return {
        ok: false,
        body: { error: 'Unauthorized' },
        status: 401,
      };
    }

    const adminSupabase = input.getAdminSupabase() as AdminSupabaseClient;
    const rateLimitResult = await enforceSyncRateLimit(adminSupabase, userId);
    if (rateLimitResult) return rateLimitResult;

    const payload = normalizeMobileCommercePayload(await readRequestBody(input));
    const authority = await resolveMobilePurchaseAuthority({
      adminSupabase,
      userId,
      productId: payload.productId,
      purchaseIntentId: payload.purchaseIntentId,
    });
    const verified = await verifyMobilePurchase({
      userId,
      productId: payload.productId,
      provider: payload.provider,
      transactionId: payload.transactionId,
      receiptToken: payload.receiptToken,
    });

    return {
      ok: true,
      body: await completeMobilePurchase({
        adminSupabase,
        userId,
        authority,
        provider: verified.provider,
        transactionId: verified.transactionId,
        isTestPurchase: verified.raw?.is_sandbox,
        // The app is waiting on this answer with the store's charge already
        // taken, so the pushes go out behind it rather than in front.
        runAfterResponse: input.runAfterResponse,
      }),
    };
  } catch (error) {
    if (error instanceof MobileCommerceError) {
      return commerceErrorResult(error);
    }

    logBackendError('mobile_commerce_sync_failed', { error: error });
    return {
      ok: false,
      body: { error: 'Internal server error' },
      status: 500,
    };
  }
}
