// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { requireRegisteredUser } from '@/lib/account-identity';
import { BackendRateLimitError, VIDEO_EDIT_MUTATION_RATE_LIMIT, VIDEO_EDIT_SAVE_RATE_LIMIT } from '@/lib/backend-rate-limit';
import { routeIdentityPolicy } from '@/lib/route-identity-policy';
import { VIDEO_EDIT_LIMITS } from '@/lib/video-edit-doc';
import { createVideoEditCollectionRouteHandlers, createVideoEditRouteHandlers } from '@/lib/video-edit-route-adapter-service';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn() }));

// HTTP for /api/edits: who is asking and how often, what the body is, and every answer private.

const USER = '00000000-0000-4000-9000-000000000001';
const EDIT = '00000000-0000-4000-9000-0000000000e1';
const userClient = { name: 'the caller’s client' };
const serviceClient = { name: 'the service role’s client' };

function setup(overrides: Record<string, unknown> = {}) {
  const answer = (body: Record<string, unknown>, status = 200) => vi.fn(async () => ({ ok: true, status, body }));
  const dependencies = {
    authenticateRequest: vi.fn(async () => ({ userId: USER, supabase: userClient })),
    createServiceClient: vi.fn(() => serviceClient),
    enforceBackendRateLimit: vi.fn(async () => ({ allowed: true })),
    createVideoEdit: answer({ edit: { id: EDIT } }, 201),
    deleteVideoEdit: answer({ deleted: true }),
    listVideoEdits: answer({ edits: [] }),
    readVideoEdit: answer({ edit: { id: EDIT } }),
    saveVideoEdit: answer({ edit: { id: EDIT } }),
    ...overrides,
  };
  const given = { dependencies: dependencies as never };
  return { dependencies, all: createVideoEditCollectionRouteHandlers(given), one: createVideoEditRouteHandlers(given) };
}
const request = (method: string, body?: unknown, headers: Record<string, string> = {}) => new Request('https://magicbooklet.test/api/edits', {
  method, headers, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
});
const context = { params: Promise.resolve({ id: EDIT }) };

describe('/api/edits', () => {
  it('is for registered accounts, at the proxy and again at the route', async () => {
    for (const route of ['/api/edits', '/api/edits/[id]']) expect(routeIdentityPolicy(route), route).toBe('registered');
    const { dependencies, all } = setup();
    const response = await all.GET(request('GET'));
    expect(dependencies.authenticateRequest).toHaveBeenCalledWith(expect.any(Request), { requireIdentity: requireRegisteredUser });
    expect(response.headers.get('cache-control')).toMatch(/private, no-store/u);
    const refused = setup({ authenticateRequest: vi.fn(async () => new Response('no', { status: 401 })) });
    const answer = await refused.all.POST(request('POST', {}));
    expect(answer.status).toBe(401);
    expect(answer.headers.get('cache-control')).toMatch(/private, no-store/u);
    expect(refused.dependencies.createVideoEdit).not.toHaveBeenCalled();
  });

  it('reads as the caller and writes as the service role, counting only what changes something', async () => {
    const { dependencies, all, one } = setup();
    await all.GET(request('GET'));
    await one.GET(request('GET'), context);
    expect(dependencies.listVideoEdits).toHaveBeenCalledWith({ supabase: userClient, userId: USER });
    expect(dependencies.readVideoEdit).toHaveBeenCalledWith({ supabase: userClient, userId: USER, editId: EDIT });
    expect(dependencies.enforceBackendRateLimit).not.toHaveBeenCalled();

    expect((await all.POST(request('POST', { doc: { a: 1 }, title: 'T', owner: 'x' }, { 'Idempotency-Key': EDIT }))).status).toBe(201);
    expect(dependencies.createVideoEdit).toHaveBeenCalledWith({ serviceClient, userId: USER, input: { doc: { a: 1 }, title: 'T', createKey: EDIT } });
    await one.PATCH(request('PATCH', { doc: { a: 1 }, docVersion: 3 }), context);
    expect(dependencies.saveVideoEdit).toHaveBeenCalledWith({ supabase: userClient, serviceClient, userId: USER, editId: EDIT, input: { doc: { a: 1 }, docVersion: 3, title: undefined } });
    await one.DELETE(request('DELETE'), context);
    expect(dependencies.deleteVideoEdit).toHaveBeenCalledWith({ serviceClient, userId: USER, editId: EDIT });
    expect(dependencies.enforceBackendRateLimit.mock.calls.map((call) => (call as unknown[])[1])).toEqual([
      { ...VIDEO_EDIT_MUTATION_RATE_LIMIT, key: USER },
      { ...VIDEO_EDIT_SAVE_RATE_LIMIT, key: USER },
      { ...VIDEO_EDIT_MUTATION_RATE_LIMIT, key: USER },
    ]);
  });

  it('refuses a body that is no object, or larger than an edit, before anything is written', async () => {
    const { dependencies, one } = setup();
    for (const body of ['[1]', '"a"', '{', 'null']) expect((await one.PATCH(request('PATCH', body), context)).status).toBe(400);
    const large = await one.PATCH(request('PATCH', { doc: 'x'.repeat(VIDEO_EDIT_LIMITS.requestBytes) }), context);
    expect([large.status, (await large.json()).code]).toEqual([413, 'EDIT_TOO_LARGE']);
    const wide = await one.PATCH(request('PATCH', { doc: '漢'.repeat(VIDEO_EDIT_LIMITS.requestBytes / 3) }), context);
    expect(wide.status).toBe(413);
    expect(dependencies.saveVideoEdit).not.toHaveBeenCalled();
  });

  it('stops a caller who is over the limit, and fails closed when the count cannot be read', async () => {
    const over = setup({ enforceBackendRateLimit: vi.fn(async () => { throw new BackendRateLimitError({ scope: 'video-edit:save', limit: 600, retryAfterSeconds: 9 } as never); }) });
    expect((await over.one.PATCH(request('PATCH', {}), context)).status).toBe(429);
    const broken = setup({ enforceBackendRateLimit: vi.fn(async () => { throw new Error('down'); }) });
    expect((await broken.one.PATCH(request('PATCH', {}), context)).status).toBe(500);
    expect(broken.dependencies.saveVideoEdit).not.toHaveBeenCalled();
  });

  it('is two shells over the adapter', () => {
    expect(readFileSync('src/app/api/edits/route.ts', 'utf8')).toContain('export const { GET, POST } = createVideoEditCollectionRouteHandlers();');
    expect(readFileSync('src/app/api/edits/[id]/route.ts', 'utf8')).toContain('export const { DELETE, GET, PATCH } = createVideoEditRouteHandlers();');
  });
});
