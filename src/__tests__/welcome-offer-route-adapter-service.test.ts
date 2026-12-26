import { describe, expect, it, vi } from 'vitest';

import { getWelcomeOfferRouteResponse } from '@/lib/welcome-offer-route-adapter-service';
import { routeIdentityPolicy } from '@/lib/route-identity-policy';
import { WELCOME_OFFER_PATH } from '../../ugc-mobile/lib/welcome-popup-policy/welcome-offer';

const request = () => new Request(`http://localhost${WELCOME_OFFER_PATH}`);

describe('GET /api/credits/welcome/offer', () => {
  it('says the welcome program’s own amount', async () => {
    const response = await getWelcomeOfferRouteResponse({
      request: request(),
      dependencies: { loadWelcomeCreditAmount: async () => 60 },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ credits: 60 });
  });

  it('never answers a failed read as "no offer", nor lets the edge keep it', async () => {
    const logError = vi.fn();
    const response = await getWelcomeOfferRouteResponse({
      request: request(),
      dependencies: {
        loadWelcomeCreditAmount: async () => { throw new Error('credit_grant_programs is unavailable'); },
        logError,
      },
    });

    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).not.toHaveProperty('credits');
    expect(logError).toHaveBeenCalledOnce();
  });

  it('is open to a visitor with no account', () => {
    expect(routeIdentityPolicy(WELCOME_OFFER_PATH)).toBe('public');
  });
});
