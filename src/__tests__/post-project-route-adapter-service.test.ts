import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { BackendRateLimitError } from '@/lib/backend-rate-limit';
import { createPostProjectRouteHandlers } from '@/lib/post-project-route-adapter-service';

vi.mock('server-only', () => ({}));

const getVerifiedAuthUserResult = vi.hoisted(() => vi.fn());
vi.mock('@/lib/server-auth-user', () => ({ getVerifiedAuthUserResult }));

/** `PUT /api/posts/[postId]/project` (owner, 2026-12-23): who may, and how each outcome is answered. */

const SAVED = {
  ok: true as const,
  body: { success: true as const, postId: 'post-1', visibility: 'private' as const, mediaIds: ['row-1'], isNsfw: false, showcasePath: null, ownerPath: '/post/post-1/edit' },
};
const context = { params: Promise.resolve({ postId: 'post-1' }) };
const request = (body: string) => new Request('http://localhost/api/posts/post-1/project', { method: 'PUT', body });

function handlers(update: unknown = SAVED) {
  const serviceClient = {} as SupabaseClient;
  const updatePostProjectForRoute = update instanceof Error
    ? vi.fn(async () => { throw update; })
    : vi.fn(async () => update);
  const logError = vi.fn();
  return {
    serviceClient,
    updatePostProjectForRoute,
    logError,
    ...createPostProjectRouteHandlers({
      createServiceClient: () => serviceClient,
      createUserClient: (() => ({})) as never,
      logError,
      runAfterResponse: vi.fn(),
      updatePostProjectForRoute: updatePostProjectForRoute as never,
    }),
  };
}

beforeEach(() => {
  getVerifiedAuthUserResult.mockReset();
  getVerifiedAuthUserResult.mockResolvedValue({ data: { user: { id: 'user-1', is_anonymous: false } }, error: null });
});

describe('PUT /api/posts/[postId]/project', () => {
  it('saves for the signed-in account and answers what was saved, never cached', async () => {
    const route = handlers();
    const body = { baseMediaIds: ['row-1'], shots: [{ mediaId: 'row-1', title: null }], finalCut: 'keep' };
    const response = await route.PUT(request(JSON.stringify(body)), context);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    await expect(response.json()).resolves.toEqual(SAVED.body);
    expect(route.updatePostProjectForRoute).toHaveBeenCalledWith(expect.objectContaining({
      adminSupabase: route.serviceClient, ownerUserId: 'user-1', postId: 'post-1', body,
    }));
  });

  it.each([
    ['a guest', { data: { user: { id: 'guest-1', is_anonymous: true } }, error: null }],
    ['a signed-out reader', { data: { user: null }, error: null }],
    ['a token that does not verify', { data: { user: null }, error: new Error('bad token') }],
  ])('tells %s 401, and reads nothing', async (_name, auth) => {
    getVerifiedAuthUserResult.mockResolvedValue(auth);
    const route = handlers();
    expect((await route.PUT(request('{}'), context)).status).toBe(401);
    expect(route.updatePostProjectForRoute).not.toHaveBeenCalled();
  });

  it('refuses a body that is not JSON', async () => {
    const route = handlers();
    expect((await route.PUT(request('nope'), context)).status).toBe(400);
    expect(route.updatePostProjectForRoute).not.toHaveBeenCalled();
  });

  it('passes a refusal through with its status, words and code', async () => {
    const body = { error: 'This project was changed somewhere else.', code: 'PROJECT_CHANGED', field: 'baseMediaIds' };
    const response = await handlers({ ok: false, status: 409, body }).PUT(request('{}'), context);
    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toEqual(body);
  });

  it('answers a creator who saves too often 429, with when to come back', async () => {
    const rateLimitError = new BackendRateLimitError({ scope: 'post_mutation', retryAfterSeconds: 30, message: 'Slow down.' } as never);
    const response = await handlers({ ok: false, rateLimitError }).PUT(request('{}'), context);
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('30');
  });

  it('answers 500 in plain words when the save throws', async () => {
    const route = handlers(new Error('boom'));
    const response = await route.PUT(request('{}'), context);
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toEqual({ error: 'Failed to save this project.' });
    expect(route.logError).toHaveBeenCalledTimes(1);
  });
});
