import 'server-only';

import { NextResponse } from 'next/server';

import { API_CACHE_CONTROL, createApiResponseHeaders } from '@/lib/api-cache';
import { logBackendRouteError } from '@/lib/backend-logger';
import { loadWelcomeCreditAmount } from '@/lib/welcome-credit-program-server';
import type { WelcomeOffer } from '../../ugc-mobile/lib/welcome-popup-policy/welcome-offer';

type WelcomeOfferRouteDependencies = {
  loadWelcomeCreditAmount?: typeof loadWelcomeCreditAmount;
  logError?: typeof logBackendRouteError;
};

/**
 * What signing up gives a new account, for the texts drawn before anyone has signed in: the web's
 * top bar, the app's Home and its sign-in page. The same answer for everyone, so no identity is
 * read and the edge keeps it: a changed amount is said within about two minutes.
 */
export async function getWelcomeOfferRouteResponse({
  dependencies,
  request,
}: {
  dependencies?: WelcomeOfferRouteDependencies;
  request: Request;
}) {
  try {
    const body: WelcomeOffer = {
      credits: await (dependencies?.loadWelcomeCreditAmount ?? loadWelcomeCreditAmount)(),
    };
    return NextResponse.json(body, {
      headers: createApiResponseHeaders(request, API_CACHE_CONTROL.publicMinuteEdge),
    });
  } catch (error) {
    (dependencies?.logError ?? logBackendRouteError)('Welcome offer error:', error);
    // Never `credits: null`, which says the program is off, and never kept at the edge.
    return NextResponse.json(
      { error: 'Failed to load the welcome offer.' },
      { status: 503, headers: createApiResponseHeaders(request, API_CACHE_CONTROL.noStore) },
    );
  }
}
