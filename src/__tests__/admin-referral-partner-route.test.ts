import { beforeEach, describe, expect, it, vi } from 'vitest';

const authenticateAdminRequestMock = vi.hoisted(() => vi.fn());
const setAdminReferralPartnerMock = vi.hoisted(() => vi.fn());
const enforceBackendRateLimitMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/admin-auth', () => ({
  authenticateAdminRequest: (request: Request) => authenticateAdminRequestMock(request),
}));

vi.mock('@/lib/admin-referral-partner-service', () => ({
  setAdminReferralPartner: (...args: unknown[]) => setAdminReferralPartnerMock(...args),
}));

vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => ({ service: 'admin' }),
}));

vi.mock('@/lib/backend-rate-limit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/backend-rate-limit')>();
  return {
    ...actual,
    enforceBackendRateLimit: (client: unknown, options: unknown) => (
      enforceBackendRateLimitMock(client, options)
    ),
  };
});

import { postAdminReferralPartner } from '@/lib/admin-referral-partner-route-adapter-service';

const SESSION_REVIEWER = 'aaaaaaaa-0000-4000-8000-000000000001';
const TARGET_USER = 'bbbbbbbb-0000-4000-8000-000000000002';

function request(body: unknown) {
  return new Request('https://example.com/api/admin/users/referral-partner', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function authenticated() {
  authenticateAdminRequestMock.mockResolvedValue({
    authenticated: true,
    identity: { subject: 'admin', username: 'admin', reviewerUserId: SESSION_REVIEWER },
  });
}

describe('admin referral partner route', () => {
  beforeEach(() => {
    authenticateAdminRequestMock.mockReset();
    setAdminReferralPartnerMock.mockReset();
    enforceBackendRateLimitMock.mockClear();
  });

  it('rejects an unauthenticated caller before touching the service', async () => {
    authenticateAdminRequestMock.mockResolvedValue({ authenticated: false, reason: 'unauthenticated' });

    const response = await postAdminReferralPartner(request({ userId: TARGET_USER, partner: true, reason: 'Big creator' }));

    expect(response.status).toBe(401);
    expect(setAdminReferralPartnerMock).not.toHaveBeenCalled();
  });

  it('reports an unconfigured console as 503 rather than a login failure', async () => {
    authenticateAdminRequestMock.mockResolvedValue({ authenticated: false, reason: 'unconfigured' });

    const response = await postAdminReferralPartner(request({ userId: TARGET_USER, partner: true, reason: 'Big creator' }));

    expect(response.status).toBe(503);
  });

  // The log must name the operator who decided, never whom a caller chose.
  it('takes the reviewer from the session and ignores one supplied in the body', async () => {
    authenticated();
    setAdminReferralPartnerMock.mockResolvedValue({ status: 'updated', inviterRewardBps: 2000, error: null });

    await postAdminReferralPartner(request({
      userId: TARGET_USER,
      partner: true,
      reason: 'Big creator',
      reviewerId: 'cccccccc-0000-4000-8000-000000000003',
    }));

    expect(setAdminReferralPartnerMock).toHaveBeenCalledWith(
      expect.anything(),
      { userId: TARGET_USER, reviewerId: SESSION_REVIEWER, partner: true, reason: 'Big creator' },
    );
  });

  it('never reads a missing or non-boolean partner field as ending the partnership', async () => {
    authenticated();

    for (const partner of [undefined, 'false', 0, null]) {
      const response = await postAdminReferralPartner(request({ userId: TARGET_USER, partner, reason: 'Ended' }));
      expect(response.status).toBe(400);
    }
    expect(setAdminReferralPartnerMock).not.toHaveBeenCalled();
  });

  it('ends a partnership on an explicit false', async () => {
    authenticated();
    setAdminReferralPartnerMock.mockResolvedValue({ status: 'updated', inviterRewardBps: null, error: null });

    const response = await postAdminReferralPartner(request({ userId: TARGET_USER, partner: false, reason: 'Ended' }));

    expect(response.status).toBe(200);
    expect(setAdminReferralPartnerMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ partner: false }),
    );
  });

  it('maps a refused decision to 400 and a missing user to 404', async () => {
    authenticated();

    setAdminReferralPartnerMock.mockResolvedValue({ status: 'invalid', inviterRewardBps: null, error: 'a guest session cannot be a creator partner' });
    const invalid = await postAdminReferralPartner(request({ userId: TARGET_USER, partner: true, reason: 'Big creator' }));
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toEqual({ error: 'a guest session cannot be a creator partner' });

    setAdminReferralPartnerMock.mockResolvedValue({ status: 'not_found', inviterRewardBps: null, error: null });
    const missing = await postAdminReferralPartner(request({ userId: TARGET_USER, partner: true, reason: 'Big creator' }));
    expect(missing.status).toBe(404);
  });

  it('rate limits per operator and never caches the answer', async () => {
    authenticated();
    setAdminReferralPartnerMock.mockResolvedValue({ status: 'unchanged', inviterRewardBps: 2000, error: null });

    const response = await postAdminReferralPartner(request({ userId: TARGET_USER, partner: true, reason: 'Big creator' }));

    expect(enforceBackendRateLimitMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ scope: 'admin-referral-partner', key: SESSION_REVIEWER }),
    );
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('answers 500 without the error when the database call fails', async () => {
    authenticated();
    setAdminReferralPartnerMock.mockRejectedValue(new Error('function set_referral_partner_rate does not exist'));

    const response = await postAdminReferralPartner(request({ userId: TARGET_USER, partner: true, reason: 'Big creator' }));

    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('does not exist');
  });
});
