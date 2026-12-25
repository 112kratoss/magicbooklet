import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const authenticateAdminRequestMock = vi.hoisted(() => vi.fn());
const setAdminOwnAccountMock = vi.hoisted(() => vi.fn());
const enforceBackendRateLimitMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/admin-auth', () => ({
  authenticateAdminRequest: (request: Request) => authenticateAdminRequestMock(request),
}));

vi.mock('@/lib/admin-own-account-service', () => ({
  setAdminOwnAccount: (...args: unknown[]) => setAdminOwnAccountMock(...args),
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

import { POST } from '@/app/api/admin/users/own/route';
import { setBackendLogSink } from '@/lib/backend-logger';
import { BackendRateLimitError } from '@/lib/backend-rate-limit';

const SESSION_REVIEWER = 'aaaaaaaa-0000-4000-8000-000000000001';
const TARGET_USER = 'bbbbbbbb-0000-4000-8000-000000000002';

function request(body: unknown) {
  return new Request('https://example.com/api/admin/users/own', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

describe('admin own account route', () => {
  const logged: unknown[] = [];
  let restoreLog = () => {};

  beforeEach(() => {
    logged.length = 0;
    restoreLog = setBackendLogSink((record) => logged.push(record));
    authenticateAdminRequestMock.mockReset();
    authenticateAdminRequestMock.mockResolvedValue({
      authenticated: true,
      identity: { subject: 'admin', username: 'admin', reviewerUserId: SESSION_REVIEWER },
    });
    setAdminOwnAccountMock.mockReset();
    setAdminOwnAccountMock.mockResolvedValue('saved');
    enforceBackendRateLimitMock.mockReset();
  });

  afterEach(() => restoreLog());

  it('rejects an unauthenticated caller before touching the service', async () => {
    authenticateAdminRequestMock.mockResolvedValue({ authenticated: false, reason: 'unauthenticated' });

    const response = await POST(request({ userId: TARGET_USER, own: true }));

    expect(response.status).toBe(401);
    expect(enforceBackendRateLimitMock).not.toHaveBeenCalled();
    expect(setAdminOwnAccountMock).not.toHaveBeenCalled();
  });

  it('reports an unconfigured console as 503 rather than a login failure', async () => {
    authenticateAdminRequestMock.mockResolvedValue({ authenticated: false, reason: 'unconfigured' });

    expect((await POST(request({ userId: TARGET_USER, own: true }))).status).toBe(503);
    expect(setAdminOwnAccountMock).not.toHaveBeenCalled();
  });

  it('is counted per operator, and past the limit marks nothing', async () => {
    enforceBackendRateLimitMock.mockRejectedValue(new BackendRateLimitError({
      allowed: false, limit: 60, remaining: 0, resetAt: '2026-12-25T00:10:00.000Z', retryAfterSeconds: 42,
    }));

    const response = await POST(request({ userId: TARGET_USER, own: true }));

    expect(enforceBackendRateLimitMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ scope: 'admin-own-account', key: SESSION_REVIEWER }),
    );
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('42');
    expect(setAdminOwnAccountMock).not.toHaveBeenCalled();
  });

  // The mark must name the operator who made it, never whom a caller chose.
  it('takes the reviewer from the session and ignores one supplied in the body', async () => {
    const response = await POST(request({
      userId: TARGET_USER,
      own: true,
      reviewerId: 'cccccccc-0000-4000-8000-000000000003',
      marked_by: 'cccccccc-0000-4000-8000-000000000003',
    }));

    expect(setAdminOwnAccountMock).toHaveBeenCalledWith(
      expect.anything(),
      { userId: TARGET_USER, reviewerId: SESSION_REVIEWER, own: true },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ userId: TARGET_USER, own: true });
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
  });

  it('takes the mark off on an explicit false', async () => {
    const response = await POST(request({ userId: TARGET_USER, own: false }));

    expect(response.status).toBe(200);
    expect(setAdminOwnAccountMock).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ own: false }));
  });

  it('never reads a missing or non-boolean "own" as taking the mark off', async () => {
    for (const own of [undefined, 'false', 0, null]) {
      expect((await POST(request({ userId: TARGET_USER, own }))).status).toBe(400);
    }
    expect(setAdminOwnAccountMock).not.toHaveBeenCalled();
  });

  it('refuses what is not a user id, and a body that is not JSON', async () => {
    for (const userId of [undefined, 42, 'nobody', `${TARGET_USER}0`, `${TARGET_USER},${SESSION_REVIEWER}`]) {
      expect((await POST(request({ userId, own: true }))).status).toBe(400);
    }
    for (const body of ['not json', 'null', '[]']) {
      expect((await POST(request(body))).status).toBe(400);
    }
    expect(setAdminOwnAccountMock).not.toHaveBeenCalled();
  });

  it('says there is nobody by that id, and that a linked guest is marked through its account', async () => {
    setAdminOwnAccountMock.mockResolvedValue('not_found');
    const missing = await POST(request({ userId: TARGET_USER, own: true }));
    expect(missing.status).toBe(404);
    expect(await missing.json()).toEqual({ error: 'User not found.' });

    setAdminOwnAccountMock.mockResolvedValue('linked_guest');
    const guest = await POST(request({ userId: TARGET_USER, own: true }));
    expect(guest.status).toBe(400);
    expect((await guest.json()).error).toMatch(/Mark the account/);
  });

  it('answers 500 without the cause, which goes to the log', async () => {
    setAdminOwnAccountMock.mockRejectedValue(new Error('relation "admin_own_accounts" does not exist'));

    const response = await POST(request({ userId: TARGET_USER, own: true }));

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: 'That could not be saved. Try again.' });
    expect(JSON.stringify(logged)).toContain('does not exist');
  });
});
