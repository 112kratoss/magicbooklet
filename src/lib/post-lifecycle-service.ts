import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  BackendRateLimitError,
  POST_MUTATION_RATE_LIMIT,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import { removeQueuedPostMediaPublicCopies, syncPostMediaPublicCopies } from '@/lib/post-media-public-copies';
import { checkPostContent, postNeedsCover, POST_CONTENT_REFUSED_MESSAGE } from '@/lib/post-content-moderation';
import {
  refuseOwnPostOverPostsOfSeveral,
  refuseShowingPostOfSeveral,
  type OwnPostRefusal,
} from '@/lib/post-creation-items';
import {
  invalidateShowcaseFeedAndRefreshPostPages,
  invalidateShowcaseFeedCache,
} from '@/lib/showcase-feed-cache';

/** The public copies of a post's uploaded media (post-media-public-copies.ts); a test seam. */
export type PostLifecyclePublicCopies = {
  sync: typeof syncPostMediaPublicCopies;
  removeQueued: typeof removeQueuedPostMediaPublicCopies;
};

const defaultPublicCopies: PostLifecyclePublicCopies = {
  sync: syncPostMediaPublicCopies,
  removeQueued: removeQueuedPostMediaPublicCopies,
};

type ArchivedPostRow = {
  id: string;
  generation_id?: string | null;
};

type RestoredPostRow = {
  id: string;
  generation_id?: string | null;
  visibility?: 'public' | 'unlisted' | 'private' | null;
  showcase_asset_path?: string | null;
};

export type PostLifecycleResult =
  | {
    ok: true;
    body: {
      success: true;
      archived?: true;
      restored?: true;
      /** A restored post that came back private: the content check rated it sexual or could not read it. */
      visibility?: 'private';
    };
  }
  | {
    ok: false;
    status: 400 | 404 | 409 | 500;
    body: {
      error: string;
      code?: typeof POST_DELETED_CODE;
    };
  }
  | {
    ok: false;
    rateLimitError: BackendRateLimitError;
  };

export const POST_DELETED_CODE = 'POST_DELETED' as const;

/**
 * A post deleted while it had buyers is tombstoned (private + archived) and
 * kept only so they keep what they paid for. Restoring it would put it back on
 * show and editing it would rewrite it, so both answer this instead.
 */
export function createPostDeletedRefusal() {
  return {
    ok: false as const,
    status: 409 as const,
    body: {
      error: 'This post was deleted. Buyers keep their copy.',
      code: POST_DELETED_CODE,
    },
  };
}

async function enforcePostLifecycleRateLimit(adminSupabase: SupabaseClient, ownerUserId: string) {
  try {
    await enforceBackendRateLimit(adminSupabase, {
      ...POST_MUTATION_RATE_LIMIT,
      key: ownerUserId,
    });

    return null;
  } catch (error) {
    return error;
  }
}

export async function archiveOwnerPostForRoute({
  adminSupabase,
  now = () => new Date(),
  ownerUserId,
  postId,
  publicCopies = defaultPublicCopies,
}: {
  adminSupabase: SupabaseClient;
  now?: () => Date;
  ownerUserId: string;
  postId: string;
  publicCopies?: PostLifecyclePublicCopies;
}): Promise<PostLifecycleResult> {
  const rateLimitError = await enforcePostLifecycleRateLimit(adminSupabase, ownerUserId);
  if (rateLimitError) {
    if (rateLimitError instanceof BackendRateLimitError) {
      return { ok: false, rateLimitError };
    }

    return {
      ok: false,
      status: 500,
      body: { error: 'Failed to archive post.' },
    };
  }

  const { data, error } = await adminSupabase
    .from('posts')
    .update({
      archived_at: now().toISOString(),
      archived_by_user_id: ownerUserId,
    })
    .eq('id', postId)
    .eq('user_id', ownerUserId)
    .is('archived_at', null)
    .select('id, generation_id')
    .maybeSingle();
  const post = data as ArchivedPostRow | null;

  if (error) {
    return {
      ok: false,
      status: 500,
      body: { error: 'Failed to archive post.' },
    };
  }

  if (!post) {
    return {
      ok: false,
      status: 404,
      body: { error: 'Post not found.' },
    };
  }

  // A removal: every cached page that showed the post is dropped at once.
  invalidateShowcaseFeedCache();

  // The archive queued the public copies of its uploaded media in the same
  // statement; they go now, and the job retries any that fail.
  try {
    await publicCopies.removeQueued(adminSupabase, { postId: post.id });
  } catch (copyRemovalError) {
    logBackendError('failed_to_remove_public_post_media_after_archive', { error: copyRemovalError });
  }

  // Bundle exposure changes in the same transaction as the post. A separate
  // demotion here could overwrite a newer restore that committed while this
  // request was waiting for the archive response.

  // Setting archived_at took the linked generation off show in that same
  // statement: the posts trigger owns the generation's exposure. The post keeps
  // its showcase path, which is what restore puts back.

  return {
    ok: true,
    body: { success: true, archived: true },
  };
}

// Only read when the restore matched nothing: tells a deleted post from one
// that is missing, not the caller's, or not archived.
async function explainUnrestoredPost(
  adminSupabase: SupabaseClient,
  ownerUserId: string,
  postId: string,
): Promise<PostLifecycleResult> {
  const { data, error } = await adminSupabase
    .from('posts')
    .select('tombstoned_at')
    .eq('id', postId)
    .eq('user_id', ownerUserId)
    .maybeSingle();

  if (error) {
    return {
      ok: false,
      status: 500,
      body: { error: 'Failed to restore post.' },
    };
  }

  if ((data as { tombstoned_at?: string | null } | null)?.tombstoned_at) {
    return createPostDeletedRefusal();
  }

  return {
    ok: false,
    status: 404,
    body: { error: 'Post not found.' },
  };
}


type RestoreCheckRow = {
  visibility: string | null;
  is_nsfw: boolean | null;
  title: string | null;
  description: string | null;
  body: string | null;
  prompt: string | null;
};

/** `refuse`, `true` (restore it private) or `false` (restore it as it was). */
async function restoredPostNeedsCover(
  adminSupabase: SupabaseClient,
  ownerUserId: string,
  postId: string,
  checkContent: typeof checkPostContent,
): Promise<'refuse' | boolean> {
  // Without a key there is no one to ask, and nothing is read.
  if (checkContent === checkPostContent && !process.env.OPENAI_API_KEY?.trim()) return false;
  const { data } = await adminSupabase
    .from('posts')
    .select('visibility, is_nsfw, title, description, body, prompt')
    .eq('id', postId)
    .eq('user_id', ownerUserId)
    .maybeSingle();
  const post = data as RestoreCheckRow | null;
  if (!post || post.visibility === 'private') return false;
  // A mature post comes back covered already: its words are read for minors alone.
  const minorsOnly = post.is_nsfw === true;
  const verdict = await checkContent({
    adminSupabase,
    words: [post.title, post.description, post.body],
    texts: [post.prompt],
    context: { postId, userId: ownerUserId },
    minorsOnly,
  });
  if (verdict.minors) {
    logBackendError('post_content_moderation_minors', { postId, userId: ownerUserId });
    return 'refuse';
  }
  return !minorsOnly && postNeedsCover(verdict);
}

/**
 * What a post coming back from the archive onto show is refused for the other posts its creations
 * are on (multi-creation posts; second review of PR 1156, finding 2). A restore is a way on show
 * like a publish or an edit, and was the one that did not ask:
 *
 * - a creation's own post, while moderation has a post of several that holds the creation down
 *   (`refuseOwnPostOverPostsOfSeveral`, which also keeps a paid recipe from coming back on sale
 *   beside a free one);
 * - a post of several, while one of its creations is removed or on a post moderation has down
 *   (`refuseShowingPostOfSeveral`).
 *
 * Null for a private post, which shows nobody, and where nothing is refused.
 */
export async function refuseRestoringOnShow(
  adminSupabase: SupabaseClient,
  ownerUserId: string,
  postId: string,
): Promise<OwnPostRefusal | null> {
  const { data, error } = await adminSupabase
    .from('posts')
    .select('generation_id, visibility')
    .eq('id', postId)
    .eq('user_id', ownerUserId)
    .maybeSingle();
  if (error) {
    logBackendError('failed_to_read_post_before_restore', { error, postId });
    return { ok: false, status: 500, body: { error: 'Failed to restore post.' } };
  }
  const post = data as { generation_id: string | null; visibility: string | null } | null;
  if (!post || (post.visibility !== 'public' && post.visibility !== 'unlisted')) return null;
  return post.generation_id
    ? await refuseOwnPostOverPostsOfSeveral(adminSupabase, {
      generationId: post.generation_id,
      sellsRecipe: false,
      keepsStoredPaidRecipe: true,
      goesOnShow: true,
    })
    : await refuseShowingPostOfSeveral(adminSupabase, postId);
}

export async function restoreOwnerPostForRoute({
  adminSupabase,
  ownerUserId,
  postId,
  publicCopies = defaultPublicCopies,
  checkContent = checkPostContent,
  refuseOnShow = refuseRestoringOnShow,
}: {
  adminSupabase: SupabaseClient;
  ownerUserId: string;
  postId: string;
  publicCopies?: PostLifecyclePublicCopies;
  /** Whether a post coming back on show is sexual (`post-content-moderation`). */
  checkContent?: typeof checkPostContent;
  /** What keeps a post from coming back on show for its creations' other posts. */
  refuseOnShow?: typeof refuseRestoringOnShow;
}): Promise<PostLifecycleResult> {
  const rateLimitError = await enforcePostLifecycleRateLimit(adminSupabase, ownerUserId);
  if (rateLimitError) {
    if (rateLimitError instanceof BackendRateLimitError) {
      return { ok: false, rateLimitError };
    }

    return {
      ok: false,
      status: 500,
      body: { error: 'Failed to restore post.' },
    };
  }

  // A post coming back on show is read as a new one is (owner, 2026-11-30;
  // `post-content-moderation`): posts archived before the check existed were
  // never read. One rated sexual about a minor stays archived; one rated sexual,
  // or that could not be read, comes back private, for its creator to mark
  // mature before sharing it again (marking it here would need its public copies
  // secured first, which the edit does).
  const needsCover = await restoredPostNeedsCover(adminSupabase, ownerUserId, postId, checkContent);
  if (needsCover === 'refuse') {
    return { ok: false, status: 400, body: { error: POST_CONTENT_REFUSED_MESSAGE } };
  }
  // A post that may not go back on show for its creations' other posts comes back private too,
  // for its creator to keep or delete: the archive is theirs to undo, the showing is not. A read
  // that fails refuses the restore, since a guess would put back what moderation took down.
  const showingRefusal = needsCover ? null : await refuseOnShow(adminSupabase, ownerUserId, postId);
  if (showingRefusal?.status === 500) {
    return { ok: false, status: 500, body: { error: 'Failed to restore post.' } };
  }
  const restoreAsPrivate = needsCover || Boolean(showingRefusal);

  // The tombstone guard sits in the update itself, so a delete committing while
  // this request waits can never be undone by it.
  const { data, error } = await adminSupabase
    .from('posts')
    .update({
      archived_at: null,
      archived_by_user_id: null,
      ...(restoreAsPrivate ? { visibility: 'private' } : {}),
    })
    .eq('id', postId)
    .eq('user_id', ownerUserId)
    .not('archived_at', 'is', null)
    .is('tombstoned_at', null)
    .select('id, generation_id, visibility, showcase_asset_path')
    .maybeSingle();
  const post = data as RestoredPostRow | null;

  if (error) {
    return {
      ok: false,
      status: 500,
      body: { error: 'Failed to restore post.' },
    };
  }

  if (!post) {
    return explainUnrestoredPost(adminSupabase, ownerUserId, postId);
  }

  // A public post back on show gets its uploaded media's public copies again
  // before its pages are refreshed, so they name them.
  if (post.visibility === 'public') {
    try {
      await publicCopies.sync(adminSupabase, post.id);
    } catch (copyError) {
      logBackendWarning('failed_to_copy_public_post_media', { error: copyError });
    }
  }

  // Nothing is removed: the post's pages are refreshed in the background, and
  // the not-found its page may hold since the archive is dropped at once
  // (a private post's page stays a not-found either way).
  await invalidateShowcaseFeedAndRefreshPostPages(adminSupabase, {
    postId: post.id,
    generationId: post.generation_id ?? null,
    creatorId: ownerUserId,
    arrived: post.visibility !== 'private',
  });

  // Clearing archived_at put the linked generation back on show in that same
  // statement, from the post's own visibility and the showcase path the post
  // kept, and re-promoted the recipe: the posts triggers own both.

  return {
    ok: true,
    body: { success: true, restored: true, ...(restoreAsPrivate ? { visibility: 'private' as const } : {}) },
  };
}
