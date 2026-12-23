import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

import { isGuestUser } from '@/lib/account-identity';
import { applyPrivateNoStoreApiResponseHeaders } from '@/lib/api-cache';
import { logBackendRouteError } from '@/lib/backend-logger';
import {
  loadCreationPostDraft,
  readDraftGenerationIds,
  type CreationPostDraftItem,
} from '@/lib/multi-creation-post-draft';
import { MULTI_CREATION_LIMITS, PROJECT_LIMITS } from '@/lib/multi-creation-post-service';
import { getVerifiedAuthUserResult } from '@/lib/server-auth-user';
import { createServiceClient, createUserClient } from '@/lib/server-helpers';
import type { LeftOutCreation } from '../../ugc-mobile/lib/post-project-policy/project-draft';

/**
 * `GET /api/posts/creation-draft?generationIds=a,b,c` (owner, 2026-12-22): what the app's composer
 * draws of a post of several creations before it is published. Each chosen creation with a
 * picture, its kind and its label, in the order asked, and the title suggested from their models.
 *
 * Read for the signed-in account through the publish's own checks (`loadCreationPostDraft`), so
 * the composer opens only on creations the publish will take, and a refusal is said in the
 * publish's words. The web's composer reads the same on the server as its page is drawn.
 *
 * With `project=1` it reads the shots being added to a project (owner, 2026-12-23): one or more,
 * up to as many as a project holds, for the web's project editor. One it cannot hold does not turn
 * the others away: it is named in `leftOut`, with the reason.
 */

type PostCreationDraftRouteDependencies = {
  createServiceClient?: () => SupabaseClient;
  createUserClient?: typeof createUserClient;
  loadCreationPostDraft?: typeof loadCreationPostDraft;
  logError?: typeof logBackendRouteError;
};

export type PostCreationDraftResponseBody =
  | { success: true; items: CreationPostDraftItem[]; suggestedTitle: string; isNsfw: boolean; leftOut?: LeftOutCreation[] }
  | { error: string; code?: string };

function resolveDependencies(dependencies: PostCreationDraftRouteDependencies | undefined) {
  return {
    createServiceClient: dependencies?.createServiceClient ?? createServiceClient,
    createUserClient: dependencies?.createUserClient ?? createUserClient,
    loadCreationPostDraft: dependencies?.loadCreationPostDraft ?? loadCreationPostDraft,
    logError: dependencies?.logError ?? logBackendRouteError,
  };
}

function answer(body: PostCreationDraftResponseBody, status = 200) {
  return NextResponse.json(body, { status });
}

async function handleGET(request: Request, dependencies: ReturnType<typeof resolveDependencies>) {
  try {
    const {
      data: { user },
      error,
    } = await getVerifiedAuthUserResult(dependencies.createUserClient(request));
    // A post is a registered account's to make: a guest has none.
    if (error || !user || isGuestUser(user)) return answer({ error: 'Unauthorized' }, 401);

    const { searchParams } = new URL(request.url);
    const limits = searchParams.get('project') === '1' ? PROJECT_LIMITS : MULTI_CREATION_LIMITS;
    const generationIds = readDraftGenerationIds(searchParams.get('generationIds') ?? '', limits);
    if (!generationIds || generationIds === 'invalid') {
      return answer({ error: limits.refusal.body.error }, 400);
    }

    const draft = await dependencies.loadCreationPostDraft({
      adminSupabase: dependencies.createServiceClient(),
      ownerUserId: user.id,
      generationIds,
      ...(limits === PROJECT_LIMITS ? { limits } : {}),
    });
    // A refusal keeps its own status and code, so a composer tells a creation it cannot take
    // (400, 404: choose again) from a read that failed (500: try again).
    if (!draft.ok) return answer({ error: draft.error, ...(draft.code ? { code: draft.code } : {}) }, draft.status);
    const { items, suggestedTitle, isNsfw, leftOut } = draft;
    return answer({ success: true, items, suggestedTitle, isNsfw, ...(leftOut?.length ? { leftOut } : {}) });
  } catch (error) {
    dependencies.logError('Post creation draft GET', error);
    return answer({ error: 'These creations could not be read. Try again.' }, 500);
  }
}

export function createPostCreationDraftRouteHandlers(dependencies?: PostCreationDraftRouteDependencies) {
  const resolved = resolveDependencies(dependencies);
  return {
    GET: async (request: Request) => applyPrivateNoStoreApiResponseHeaders(await handleGET(request, resolved), request),
  };
}
