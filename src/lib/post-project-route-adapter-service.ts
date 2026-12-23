import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { after, NextResponse } from 'next/server';

import { isGuestUser } from '@/lib/account-identity';
import { applyPrivateNoStoreApiResponseHeaders } from '@/lib/api-cache';
import { logBackendRouteError } from '@/lib/backend-logger';
import { createBackendRateLimitResponse } from '@/lib/backend-rate-limit';
import { updatePostProjectForRoute } from '@/lib/post-project-service';
import { getVerifiedAuthUserResult } from '@/lib/server-auth-user';
import { createServiceClient, createUserClient } from '@/lib/server-helpers';

/**
 * `PUT /api/posts/[postId]/project` (owner, 2026-12-23): a project saved whole by its creator, its
 * shots, its final cut, its words and who sees it together (`post-project-service.ts`).
 */

type RouteContext = { params: Promise<{ postId: string }> };

type PostProjectRouteDependencies = {
  createServiceClient?: () => SupabaseClient;
  createUserClient?: typeof createUserClient;
  logError?: typeof logBackendRouteError;
  runAfterResponse?: (task: () => Promise<unknown>) => void;
  updatePostProjectForRoute?: typeof updatePostProjectForRoute;
};

async function handlePUT(
  request: Request,
  context: RouteContext,
  dependencies: Required<PostProjectRouteDependencies>,
): Promise<NextResponse> {
  try {
    const { data: { user }, error } = await getVerifiedAuthUserResult(dependencies.createUserClient(request));
    // A post is a registered account's to change: a guest has none.
    if (error || !user || isGuestUser(user)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
    }
    const { postId } = await context.params;
    const result = await dependencies.updatePostProjectForRoute({
      adminSupabase: dependencies.createServiceClient(),
      ownerUserId: user.id,
      postId,
      body,
      runAfterResponse: dependencies.runAfterResponse,
    });
    if (result.ok) return NextResponse.json(result.body);
    if ('rateLimitError' in result) return createBackendRateLimitResponse(result.rateLimitError);
    return NextResponse.json(result.body, { status: result.status });
  } catch (error) {
    dependencies.logError('Post project PUT', error);
    return NextResponse.json({ error: 'Failed to save this project.' }, { status: 500 });
  }
}

export function createPostProjectRouteHandlers(dependencies: PostProjectRouteDependencies = {}) {
  const resolved: Required<PostProjectRouteDependencies> = {
    createServiceClient: dependencies.createServiceClient ?? createServiceClient,
    createUserClient: dependencies.createUserClient ?? createUserClient,
    logError: dependencies.logError ?? logBackendRouteError,
    runAfterResponse: dependencies.runAfterResponse ?? ((task) => after(task)),
    updatePostProjectForRoute: dependencies.updatePostProjectForRoute ?? updatePostProjectForRoute,
  };
  return {
    PUT: async (request: Request, context: RouteContext) => (
      applyPrivateNoStoreApiResponseHeaders(await handlePUT(request, context, resolved), request)
    ),
  };
}
