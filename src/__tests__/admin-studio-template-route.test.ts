import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authenticate: vi.fn(),
  setSwitch: vi.fn(),
  enforce: vi.fn(),
  invalidatePages: vi.fn(),
}));

vi.mock('@/lib/showcase-feed-cache', () => ({ invalidateStudioTemplatePages: mocks.invalidatePages }));
vi.mock('@/lib/admin-auth', () => ({ authenticateAdminRequest: mocks.authenticate }));
vi.mock('@/lib/studio-template-switches', () => ({ setStudioTemplateSwitch: mocks.setSwitch }));
vi.mock('@/lib/server-helpers', () => ({ createServiceClient: () => ({ service: 'admin' }) }));
vi.mock('@/lib/backend-rate-limit', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/backend-rate-limit')>(),
  enforceBackendRateLimit: mocks.enforce,
}));

import { POST } from '@/app/api/admin/templates/route';
import { setBackendLogSink } from '@/lib/backend-logger';
import { BackendRateLimitError } from '@/lib/backend-rate-limit';

const REVIEWER = 'aaaaaaaa-0000-4000-8000-000000000001';

const post = (body: unknown) => POST(new Request('https://example.com/api/admin/templates', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: typeof body === 'string' ? body : JSON.stringify(body),
}));

describe('switching a template in the console', () => {
  const logged: unknown[] = [];
  let restoreLog = () => {};

  beforeEach(() => {
    for (const mock of Object.values(mocks)) mock.mockReset();
    logged.length = 0;
    restoreLog = setBackendLogSink((record) => logged.push(record));
    mocks.authenticate.mockResolvedValue({ authenticated: true, identity: { subject: 'admin', username: 'admin', reviewerUserId: REVIEWER } });
  });
  afterEach(() => restoreLog());

  it.each([['unauthenticated', 401], ['unconfigured', 503]])('changes nothing for a caller who is %s', async (reason, status) => {
    mocks.authenticate.mockResolvedValue({ authenticated: false, reason });
    expect((await post({ template: 'anime-studio', isOn: false })).status).toBe(status);
    expect(mocks.enforce).not.toHaveBeenCalled();
    expect(mocks.setSwitch).not.toHaveBeenCalled();
  });

  it('is counted per operator', async () => {
    mocks.enforce.mockRejectedValue(new BackendRateLimitError({
      allowed: false, limit: 60, remaining: 0, resetAt: '2026-12-31T00:10:00.000Z', retryAfterSeconds: 42,
    }));
    expect((await post({ template: 'anime-studio', isOn: false })).status).toBe(429);
    expect(mocks.enforce).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ scope: 'admin-studio-template', key: REVIEWER }));
    expect(mocks.setSwitch).not.toHaveBeenCalled();
  });

  it.each([false, true])('saves isOn %s under the session\'s operator, and has the website drawn again', async (isOn) => {
    const response = await post({ template: 'in-the-hood', isOn, reviewerId: 'somebody-else' });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ template: 'in-the-hood', isOn });
    expect(mocks.setSwitch).toHaveBeenCalledWith(expect.anything(), { template: 'in-the-hood', isOn, reviewerId: REVIEWER });
    // After the save: drawn again before it, the pages would keep the old state.
    expect(mocks.invalidatePages).toHaveBeenCalledTimes(1);
    expect(mocks.invalidatePages.mock.invocationCallOrder[0]).toBeGreaterThan(mocks.setSwitch.mock.invocationCallOrder[0]);
  });

  // A misspelt field must never read as "off".
  it.each([
    ['no state', { template: 'anime-studio' }],
    ['a word for a state', { template: 'anime-studio', isOn: 'false' }],
    ['a template nobody makes', { template: 'nobody-makes-this', isOn: false }],
    ['no body', 'not json'],
  ])('refuses %s', async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(mocks.setSwitch).not.toHaveBeenCalled();
  });

  it('says it was not saved, and leaves the website as it is', async () => {
    mocks.setSwitch.mockRejectedValue(new Error('secret detail'));
    const response = await post({ template: 'anime-studio', isOn: false });
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('secret detail');
    expect(mocks.invalidatePages).not.toHaveBeenCalled();
    expect(JSON.stringify(logged)).toContain('admin_studio_template_failed');
  });
});
