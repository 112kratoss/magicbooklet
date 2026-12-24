import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authenticateAdminRequest: vi.fn(),
  enforceBackendRateLimit: vi.fn(),
  searchAdminConsole: vi.fn(),
  openAdminMedia: vi.fn(),
}));

vi.mock('@/lib/admin-auth', () => ({ authenticateAdminRequest: mocks.authenticateAdminRequest }));
vi.mock('@/lib/server-helpers', () => ({ createServiceClient: () => ({}) }));
vi.mock('@/lib/admin-search-service', () => ({ searchAdminConsole: mocks.searchAdminConsole }));
vi.mock('@/lib/admin-media-service', () => ({ openAdminMedia: mocks.openAdminMedia }));
vi.mock('@/lib/admin-people', () => ({
  loadAdminPeople: async () => new Map([['u1', { id: 'u1', displayName: 'Mira', username: 'mira' }]]),
}));
vi.mock('@/lib/backend-rate-limit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/backend-rate-limit')>()),
  enforceBackendRateLimit: mocks.enforceBackendRateLimit,
}));

import { POST as openMedia } from '@/app/api/admin/media/open/route';
import { POST as search } from '@/app/api/admin/search/route';
import { setBackendLogSink } from '@/lib/backend-logger';

const REVIEWER = '10000000-0000-4000-8000-000000000001';
const ID = '30000000-0000-4000-8000-000000000003';

function post(body: unknown): Request {
  return new Request('https://magicbooklet.example/api/admin/x', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  setBackendLogSink(() => undefined);
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.authenticateAdminRequest.mockResolvedValue({ authenticated: true, identity: { reviewerUserId: REVIEWER } });
});

describe.each([
  { name: 'search', route: search, body: { term: 'mira' }, work: mocks.searchAdminConsole },
  { name: 'opening media', route: openMedia, body: { subject: 'post', id: ID }, work: mocks.openAdminMedia },
])('the console’s $name route', ({ route, body, work }) => {
  it('does nothing without an operator’s session', async () => {
    mocks.authenticateAdminRequest.mockResolvedValue({ authenticated: false, reason: 'invalid' });

    const response = await route(post(body));

    expect(response.status).toBe(401);
    expect(work).not.toHaveBeenCalled();
    expect(mocks.enforceBackendRateLimit).not.toHaveBeenCalled();
  });

  it('is counted, never stored by a cache, and keeps a failure’s cause to the log', async () => {
    work.mockRejectedValue(new Error('relation "admin_media_views" does not exist'));

    const response = await route(post(body));

    expect(mocks.enforceBackendRateLimit).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      scope: 'admin-console-read', key: REVIEWER,
    }));
    expect(response.status).toBe(500);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect(await response.text()).not.toContain('admin_media_views');
  });

  it('refuses a body it cannot read', async () => {
    for (const bad of ['not json', '[]', 'null', {}]) {
      expect((await route(post(bad))).status, JSON.stringify(bad)).toBe(400);
    }
    expect(work).not.toHaveBeenCalled();
  });
});

describe('opening media', () => {
  it('opens as the signed-in operator, whoever the body names, with the owner’s name', async () => {
    mocks.openAdminMedia.mockResolvedValue({ id: ID, ownerUserId: 'u1', media: [] });

    const response = await openMedia(post({ subject: 'generation', id: ID, reviewerId: 'someone-else' }));

    expect(mocks.openAdminMedia).toHaveBeenCalledWith(expect.anything(), { subject: 'generation', id: ID, reviewerId: REVIEWER });
    expect(await response.json()).toMatchObject({ id: ID, owner: { displayName: 'Mira' } });
  });

  it('refuses another kind of thing or an id that is none, and says when it is gone', async () => {
    expect((await openMedia(post({ subject: 'comment', id: ID }))).status).toBe(400);
    expect((await openMedia(post({ subject: 'post', id: `${ID},id.neq.1` }))).status).toBe(400);
    expect(mocks.openAdminMedia).not.toHaveBeenCalled();

    mocks.openAdminMedia.mockResolvedValue(null);
    expect((await openMedia(post({ subject: 'post', id: ID }))).status).toBe(404);
  });
});
