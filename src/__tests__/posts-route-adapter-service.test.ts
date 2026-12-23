import mobileApiContract from '../../contracts/mobile-api-v1.json';
import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';

import { BackendRateLimitError } from '@/lib/backend-rate-limit';
import {
  createPostsRouteHandlers,
  getPostsRouteResponse,
  postPostsRouteResponse,
} from '@/lib/posts-route-adapter-service';

function createUserClient(userId: string | null = 'user-1') {
  return {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user: userId ? { id: userId } : null },
        error: userId ? null : new Error('missing session'),
      })),
    },
  } as unknown as SupabaseClient;
}

describe('posts route adapter service', () => {
  it('rejects unauthenticated post creation before service-client creation or form parsing', async () => {
    const createServiceClient = vi.fn();
    const createOwnerPostForRoute = vi.fn();
    const request = new Request('http://localhost/api/posts', {
      method: 'POST',
      headers: { 'x-request-id': 'posts-auth-1' },
      body: new FormData(),
    });
    const formDataSpy = vi.spyOn(request, 'formData');

    const response = await postPostsRouteResponse({
      request,
      dependencies: {
        createOwnerPostForRoute,
        createServiceClient,
        createUserClient: () => createUserClient(null),
      },
    });

    expect(response.status).toBe(401);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('x-request-id')).toBe('posts-auth-1');
    await expect(response.json()).resolves.toEqual({ error: 'Unauthorized' });
    expect(createServiceClient).not.toHaveBeenCalled();
    expect(createOwnerPostForRoute).not.toHaveBeenCalled();
    expect(formDataSpy).not.toHaveBeenCalled();
  });

  it('creates owner posts through the post creation service with private no-store headers', async () => {
    const adminSupabase = { kind: 'admin' } as unknown as SupabaseClient;
    const createOwnerPostForRoute = vi.fn(async () => ({
      ok: true as const,
      body: {
        success: true as const,
        postId: 'post-1',
        visibility: 'private' as const,
        isNsfw: false,
        showcasePath: null,
        ownerPath: '/post/post-1/edit',
        resourceBundlePath: '/post/post-1/edit#recipe',
        resourceBundleStatus: null,
      },
    }));
    const request = new Request('http://localhost/api/posts', {
      method: 'POST',
      headers: { 'x-request-id': 'posts-create-1' },
      body: new FormData(),
    });

    const response = await postPostsRouteResponse({
      request,
      dependencies: {
        createOwnerPostForRoute,
        createServiceClient: vi.fn(() => adminSupabase),
        createUserClient: () => createUserClient('user-1'),
      },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('x-request-id')).toBe('posts-create-1');
    await expect(response.json()).resolves.toEqual({
      success: true,
      postId: 'post-1',
      visibility: 'private',
      isNsfw: false,
      showcasePath: null,
      ownerPath: '/post/post-1/edit',
      resourceBundlePath: '/post/post-1/edit#recipe',
      resourceBundleStatus: null,
    });
    expect(createOwnerPostForRoute).toHaveBeenCalledWith({
      adminSupabase,
      ownerUserId: 'user-1',
      readFormData: expect.any(Function),
      idempotencyKey: null,
      runAfterResponse: expect.any(Function),
    });
  });

  // Audit 2026-11-27, finding 4: the composer's key reaches the create, read as the contract says.
  it('hands the create the Idempotency-Key the contract names, and nothing that is not a UUID', async () => {
    const { header, key } = mobileApiContract.endpoints.createPost.idempotency;
    for (const [sent, read] of [[key, key], [key.toUpperCase(), key], ['mobile:abc', null]] as const) {
      const createOwnerPostForRoute = vi.fn(async () => ({ ok: true as const, body: mobileApiContract.endpoints.createPost.idempotency.replay.response as never }));
      await postPostsRouteResponse({
        request: new Request('http://localhost/api/posts', { method: 'POST', headers: { [header]: sent }, body: new FormData() }),
        dependencies: {
          createOwnerPostForRoute,
          createServiceClient: vi.fn(() => ({}) as SupabaseClient),
          createUserClient: () => createUserClient('user-1'),
        },
      });
      expect(createOwnerPostForRoute).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: read }));
    }
  });

  it('maps post creation rate limits to standard backend rate-limit responses', async () => {
    const rateLimitError = new BackendRateLimitError({
      allowed: false,
      limit: 60,
      remaining: 0,
      retryAfterSeconds: 37,
      resetAt: '2026-06-23T13:00:00.000Z',
    });

    const response = await postPostsRouteResponse({
      request: new Request('http://localhost/api/posts', {
        method: 'POST',
        body: new FormData(),
      }),
      dependencies: {
        createOwnerPostForRoute: vi.fn(async () => ({
          ok: false as const,
          status: 429 as const,
          body: {
            error: rateLimitError.message,
            code: 'RATE_LIMITED' as const,
            retryAfterSeconds: 37,
            limit: 60,
            resetAt: '2026-06-23T13:00:00.000Z',
          },
          rateLimitError,
        })),
        createServiceClient: vi.fn(() => ({ rpc: vi.fn() }) as unknown as SupabaseClient),
        createUserClient: () => createUserClient('user-1'),
      },
    });

    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('37');
    await expect(response.json()).resolves.toMatchObject({
      code: 'RATE_LIMITED',
      retryAfterSeconds: 37,
      limit: 60,
    });
  });

  it('loads owner posts with authenticated user id and shaped route response', async () => {
    const posts = [{ id: 'post-1', visibility: 'public' }];
    const listOwnerPostsForRoute = vi.fn(async () => ({
      ok: true as const,
      posts,
      pageInfo: {
        hasMore: false,
        limit: 48,
        nextOffset: null,
        offset: 0,
      },
    }));
    const request = new Request('http://localhost/api/posts?scope=owner&visibility=public');

    const response = await getPostsRouteResponse({
      request,
      dependencies: {
        createUserClient: () => createUserClient('user-1'),
        listOwnerPostsForRoute,
      },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      success: true,
      posts,
      pageInfo: {
        hasMore: false,
        limit: 48,
        nextOffset: null,
        offset: 0,
      },
    });
    expect(listOwnerPostsForRoute).toHaveBeenCalledWith({
      userId: 'user-1',
      searchParams: new URL(request.url).searchParams,
    });
  });

  it('creates route handlers that forward GET and POST posts requests through the adapter', async () => {
    const posts = [{ id: 'post-1', visibility: 'public' }];
    const adminSupabase = { kind: 'admin' } as unknown as SupabaseClient;
    const createOwnerPostForRoute = vi.fn(async () => ({
      ok: true as const,
      body: {
        success: true as const,
        postId: 'post-2',
        visibility: 'private' as const,
        isNsfw: false,
        showcasePath: null,
        ownerPath: '/post/post-2/edit',
        resourceBundlePath: '/post/post-2/edit#recipe',
        resourceBundleStatus: null,
      },
    }));
    const listOwnerPostsForRoute = vi.fn(async () => ({
      ok: true as const,
      posts,
      pageInfo: {
        hasMore: false,
        limit: 48,
        nextOffset: null,
        offset: 0,
      },
    }));
    const { GET, POST } = createPostsRouteHandlers({
      dependencies: {
        createOwnerPostForRoute,
        createServiceClient: vi.fn(() => adminSupabase),
        createUserClient: () => createUserClient('user-1'),
        listOwnerPostsForRoute,
      },
    });

    const getResponse = await GET(new Request('http://localhost/api/posts?scope=owner', {
      headers: { 'x-request-id': 'posts-factory-get-1' },
    }));
    const postResponse = await POST(new Request('http://localhost/api/posts', {
      method: 'POST',
      headers: { 'x-request-id': 'posts-factory-post-1' },
      body: new FormData(),
    }));

    expect(getResponse.status).toBe(200);
    expect(getResponse.headers.get('Cache-Control')).toBe('private, no-store');
    expect(getResponse.headers.get('x-request-id')).toBe('posts-factory-get-1');
    expect(postResponse.status).toBe(200);
    expect(postResponse.headers.get('Cache-Control')).toBe('private, no-store');
    expect(postResponse.headers.get('x-request-id')).toBe('posts-factory-post-1');
    await expect(getResponse.json()).resolves.toEqual({
      success: true,
      posts,
      pageInfo: {
        hasMore: false,
        limit: 48,
        nextOffset: null,
        offset: 0,
      },
    });
    await expect(postResponse.json()).resolves.toEqual({
      success: true,
      postId: 'post-2',
      visibility: 'private',
      isNsfw: false,
      showcasePath: null,
      ownerPath: '/post/post-2/edit',
      resourceBundlePath: '/post/post-2/edit#recipe',
      resourceBundleStatus: null,
    });
    expect(listOwnerPostsForRoute).toHaveBeenCalledWith({
      userId: 'user-1',
      searchParams: new URL('http://localhost/api/posts?scope=owner').searchParams,
    });
    expect(createOwnerPostForRoute).toHaveBeenCalledWith({
      adminSupabase,
      ownerUserId: 'user-1',
      readFormData: expect.any(Function),
      idempotencyKey: null,
      runAfterResponse: expect.any(Function),
    });
  });

  // Audit 2026-11-27, finding 4: the composer's key reaches the create, read as the contract says.
  it('hands the create the Idempotency-Key the contract names, and nothing that is not a UUID', async () => {
    const { header, key } = mobileApiContract.endpoints.createPost.idempotency;
    for (const [sent, read] of [[key, key], [key.toUpperCase(), key], ['mobile:abc', null]] as const) {
      const createOwnerPostForRoute = vi.fn(async () => ({ ok: true as const, body: mobileApiContract.endpoints.createPost.idempotency.replay.response as never }));
      await postPostsRouteResponse({
        request: new Request('http://localhost/api/posts', { method: 'POST', headers: { [header]: sent }, body: new FormData() }),
        dependencies: {
          createOwnerPostForRoute,
          createServiceClient: vi.fn(() => ({}) as SupabaseClient),
          createUserClient: () => createUserClient('user-1'),
        },
      });
      expect(createOwnerPostForRoute).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: read }));
    }
  });

  it('maps owner post list failures to stable route errors', async () => {
    const response = await getPostsRouteResponse({
      request: new Request('http://localhost/api/posts?scope=public'),
      dependencies: {
        createUserClient: () => createUserClient('user-1'),
        listOwnerPostsForRoute: vi.fn(async () => ({
          ok: false as const,
          status: 400 as const,
          error: 'Unsupported posts scope.',
        })),
      },
    });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toEqual({ error: 'Unsupported posts scope.' });
  });

  describe('deferred media repair', () => {
    const createdPost = {
      ok: true as const,
      body: {
        success: true as const,
        postId: 'post-1',
        visibility: 'public' as const,
        isNsfw: false,
        showcasePath: '/showcase/post-1',
        ownerPath: '/post/post-1/edit',
        resourceBundlePath: '/showcase/post-1#recipe',
        resourceBundleStatus: null,
      },
    };

    function createPostRequest() {
      return new Request('http://localhost/api/posts', { method: 'POST', body: new FormData() });
    }

    it('leaves new media for the leased dedicated repair worker', async () => {
      const adminSupabase = { kind: 'admin' } as unknown as SupabaseClient;
      const repairMediaForPost = vi.fn(async () => ({ attempted: 1, completed: 1, failed: 0 }));
      const scheduled: Array<() => Promise<void>> = [];

      const response = await postPostsRouteResponse({
        request: createPostRequest(),
        dependencies: {
          createOwnerPostForRoute: vi.fn(async () => createdPost),
          createServiceClient: vi.fn(() => adminSupabase),
          createUserClient: () => createUserClient('user-1'),
          repairMediaForPost,
          schedulePostMediaRepair: (callback) => { scheduled.push(callback); },
        },
      });

      expect(response.status).toBe(200);
      // Publishing only commits pending rows. It never creates an unleased
      // ffmpeg worker per request.
      expect(repairMediaForPost).not.toHaveBeenCalled();
      expect(scheduled).toHaveLength(0);
    });

    it('does not schedule a repair when creation failed', async () => {
      const scheduled: Array<() => Promise<void>> = [];

      const response = await postPostsRouteResponse({
        request: createPostRequest(),
        dependencies: {
          createOwnerPostForRoute: vi.fn(async () => ({
            ok: false as const,
            status: 400 as const,
            body: { error: 'Add a note or upload media to publish a post.' },
          })),
          createServiceClient: vi.fn(() => ({} as unknown as SupabaseClient)),
          createUserClient: () => createUserClient('user-1'),
          schedulePostMediaRepair: (callback) => { scheduled.push(callback); },
        },
      });

      expect(response.status).toBe(400);
      expect(scheduled).toEqual([]);
    });

    it('keeps a failing repair from surfacing after the post is published', async () => {
      const scheduled: Array<() => Promise<void>> = [];

      const response = await postPostsRouteResponse({
        request: createPostRequest(),
        dependencies: {
          createOwnerPostForRoute: vi.fn(async () => createdPost),
          createServiceClient: vi.fn(() => ({} as unknown as SupabaseClient)),
          createUserClient: () => createUserClient('user-1'),
          repairMediaForPost: vi.fn(async () => { throw new Error('ffmpeg exited with code 1'); }),
          schedulePostMediaRepair: (callback) => { scheduled.push(callback); },
        },
      });

      expect(response.status).toBe(200);
      expect(scheduled).toHaveLength(0);
    });

    it('still publishes when the repair cannot even be scheduled', async () => {
      // `after()` throws outside a request scope. A publish that already
      // succeeded must not be reported as a failure because of it.
      const response = await postPostsRouteResponse({
        request: createPostRequest(),
        dependencies: {
          createOwnerPostForRoute: vi.fn(async () => createdPost),
          createServiceClient: vi.fn(() => ({} as unknown as SupabaseClient)),
          createUserClient: () => createUserClient('user-1'),
          schedulePostMediaRepair: () => { throw new Error('after() outside a request scope'); },
        },
      });

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toMatchObject({ postId: 'post-1' });
    });
  });
});
