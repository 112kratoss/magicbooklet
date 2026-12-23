import { getVerifiedAuthUserResult } from '@/lib/server-auth-user';
import { isGuestUser } from '@/lib/account-identity';
import 'server-only';
import { logBackendRouteError } from '@/lib/backend-logger';

import { after, NextResponse } from 'next/server';

import { applyPrivateNoStoreApiResponseHeaders } from '@/lib/api-cache';
import { createBackendRateLimitResponse } from '@/lib/backend-rate-limit';
import { createOwnerPostForRoute, readPostCreateIdempotencyKey } from '@/lib/post-create-route-service';
import { listOwnerPostsForRoute } from '@/lib/owner-post-list-route-service';
import { createServiceClient, createUserClient } from '@/lib/server-helpers';

type PostsRouteDependencies = {
  createOwnerPostForRoute?: typeof createOwnerPostForRoute;
  createServiceClient?: typeof createServiceClient;
  createUserClient?: typeof createUserClient;
  listOwnerPostsForRoute?: typeof listOwnerPostsForRoute;
  logError?: typeof logBackendRouteError;
  /** What a create leaves to do behind its answer. */
  runAfterResponse?: (task: () => Promise<unknown>) => void;
  /** Deprecated test seam. Repair is now exclusively queue/cron owned. */
  repairMediaForPost?: (...args: never[]) => Promise<unknown>;
  /** Deprecated test seam. Publish never starts media work in after(). */
  schedulePostMediaRepair?: (callback: () => Promise<void>) => void;
};

function resolveDependencies(dependencies: PostsRouteDependencies | undefined) {
  return {
    createOwnerPostForRoute: dependencies?.createOwnerPostForRoute ?? createOwnerPostForRoute,
    createServiceClient: dependencies?.createServiceClient ?? createServiceClient,
    createUserClient: dependencies?.createUserClient ?? createUserClient,
    listOwnerPostsForRoute: dependencies?.listOwnerPostsForRoute ?? listOwnerPostsForRoute,
    logError: dependencies?.logError ?? logBackendRouteError,
    runAfterResponse: dependencies?.runAfterResponse ?? ((task: () => Promise<unknown>) => after(task)),
  };
}

async function getAuthenticatedUserId(
  request: Request,
  dependencies: ReturnType<typeof resolveDependencies>,
) {
  const supabase = dependencies.createUserClient(request);
  const {
    data: { user },
    error: authError,
  } = await getVerifiedAuthUserResult(supabase);

  // Guests hold a valid JWT but are not registered. Before anonymous
  // sessions existed these two were the same thing, so this check read
  // `!user` alone; it now has to say which it means. Registered-only per
  // route-identity-policy.ts.
  return authError || !user || isGuestUser(user) ? null : user.id;
}

async function handlePostsPOST(
  request: Request,
  dependencies: ReturnType<typeof resolveDependencies>,
) {
  try {
    const ownerUserId = await getAuthenticatedUserId(request, dependencies);
    if (!ownerUserId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const adminSupabase = dependencies.createServiceClient();
    const result = await dependencies.createOwnerPostForRoute({
      adminSupabase,
      ownerUserId,
      readFormData: () => request.formData(),
      // The composer's key for this post: its id, and what a retry of it is answered by.
      idempotencyKey: readPostCreateIdempotencyKey(request.headers.get('Idempotency-Key')),
      runAfterResponse: dependencies.runAfterResponse,
    });

    if (!result.ok) {
      if ('rateLimitError' in result && result.rateLimitError) {
        return createBackendRateLimitResponse(result.rateLimitError);
      }

      return NextResponse.json(result.body, { status: result.status });
    }

    return NextResponse.json(result.body);
  } catch (error) {
    dependencies.logError('External post creation failed:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

async function handlePostsGET(
  request: Request,
  dependencies: ReturnType<typeof resolveDependencies>,
) {
  try {
    const userId = await getAuthenticatedUserId(request, dependencies);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const result = await dependencies.listOwnerPostsForRoute({
      userId,
      searchParams: new URL(request.url).searchParams,
    });

    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }

    return NextResponse.json({
      success: true,
      posts: result.posts,
      pageInfo: result.pageInfo,
      ...(result.summary ? { summary: result.summary } : {}),
    });
  } catch (error) {
    dependencies.logError('Failed to fetch owner posts:', error);
    return NextResponse.json({ error: 'Failed to fetch posts.' }, { status: 500 });
  }
}

export async function postPostsRouteResponse({
  request,
  dependencies,
}: {
  request: Request;
  dependencies?: PostsRouteDependencies;
}) {
  const resolvedDependencies = resolveDependencies(dependencies);
  return applyPrivateNoStoreApiResponseHeaders(
    await handlePostsPOST(request, resolvedDependencies),
    request,
  );
}

export async function getPostsRouteResponse({
  request,
  dependencies,
}: {
  request: Request;
  dependencies?: PostsRouteDependencies;
}) {
  const resolvedDependencies = resolveDependencies(dependencies);
  return applyPrivateNoStoreApiResponseHeaders(
    await handlePostsGET(request, resolvedDependencies),
    request,
  );
}

export function createPostsRouteHandlers({
  dependencies,
}: {
  dependencies?: PostsRouteDependencies;
} = {}) {
  return {
    GET(request: Request) {
      return getPostsRouteResponse({ dependencies, request });
    },
    POST(request: Request) {
      return postPostsRouteResponse({ dependencies, request });
    },
  };
}
