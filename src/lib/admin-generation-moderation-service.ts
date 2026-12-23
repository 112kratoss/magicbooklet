import 'server-only';

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import {
  hidePostsShowingRemovedCreation,
  RemovedCreationPostsStillUpError,
  restorePostsHiddenForCreation,
} from '@/lib/moderation-ops';

/**
 * Operator removal of a single generation.
 *
 * The database side is where the real work happens: `apply_admin_generation_moderation`
 * hides the generation through `archived_at` (which every public read path
 * already filters) while marking it with `moderation_removed_at`, so the
 * creator's own restore route refuses to undo it. See the migration for why
 * those are two separate columns.
 *
 * One thing the mark does not reach: a post. No read of a post asks its creations' state, so the
 * creation's own post kept showing it, and a post of several creations shows its own copy of the
 * file while its recipe holds the prompt. So a removal also hides every post that holds the
 * creation (`hidePostsShowingRemovedCreation`), by the post's own moderation action. It runs after
 * the removal whenever the creation stands removed. A removal whose second half failed is finished
 * by sending it again with its key, and `hidePostsOfRemovedCreation` goes over the posts of a
 * creation that is already removed without recording another removal.
 *
 * A restore undoes that half too (`restorePostsHiddenForCreation`): the posts hidden for the
 * creation's removal come back with it, each by the post's own restore. The creation's own post
 * comes back first, because the database will not make a creation public again while its own post
 * is hidden; the rest follow once the creation reads restored. Whenever the creation still reads
 * removed afterwards, whatever the database answered, nothing else comes back and its own post is
 * hidden again (fourth review of PR 1156, finding 1). A post that could not come back, such as one
 * that holds another creation still removed, stays hidden and is named in the answer.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export type AdminGenerationModerationAction = 'remove' | 'restore';

export type AdminGenerationModerationResult = {
  status: 'applied' | 'already_applied' | 'not_found' | 'invalid';
  actionId: string | null;
  action: AdminGenerationModerationAction | null;
  error: string | null;
  /** After a removal: the posts that held the creation and were hidden by this call. */
  hiddenPostIds?: string[];
  /** After a restore: the posts hidden for its removal that came back with it. */
  restoredPostIds?: string[];
  /** After a restore: every post that holds the creation and is still down, for the operator to look at. */
  postsStillHiddenIds?: string[];
  /** After a restore that stands: its posts could not be gone over, so some may still be hidden. */
  postsUnchecked?: true;
};

/**
 * What the database's trigger says when a creation is made public while its own post is hidden
 * (`prevent_hidden_generation_republish`): the one refusal of a restore that is said in words.
 */
const OWN_POST_IS_DOWN = /linked to hidden content/i;

export const CREATION_NOT_RESTORED_OWN_POST_DOWN = 'This creation\'s own post is down by a separate moderation decision, '
  + 'and a creation is not made public again while its own post is down. If that post was hidden, '
  + 'restore the post first and then the creation. If it was taken down, the creation cannot be restored.';

export type AdminGenerationModerationEntry = {
  id: string;
  generationId: string;
  reviewerId: string;
  action: AdminGenerationModerationAction;
  reason: string;
  createdAt: string;
};

function invalid(message: string): AdminGenerationModerationResult {
  return { status: 'invalid', actionId: null, action: null, error: message };
}

type PostsOfCreation = { generationId: string; reviewerId: string; reason: string };

/** Why the request is refused before anything is asked of the database, or null. */
function refusalOf(options: { generationId: string; reviewerId: string; reason: string }): AdminGenerationModerationResult | null {
  if (!UUID_PATTERN.test(options.generationId)) return invalid('Generation id must be a UUID.');
  if (!UUID_PATTERN.test(options.reviewerId)) return invalid('Reviewer id must be a UUID.');
  const reason = options.reason?.trim() ?? '';
  if (reason.length < 3 || reason.length > 1000) return invalid('A reason of 3 to 1000 characters is required.');
  return null;
}

/**
 * The removal's pass over its posts, for a removal that stands. Any way it fails leaves a removed
 * creation with posts that may be up, and the same answer serves all of them: send it again.
 */
async function hidePostsOfStandingRemoval(
  client: SupabaseClient,
  forPosts: PostsOfCreation,
  hidePosts: typeof hidePostsShowingRemovedCreation,
) {
  try {
    return await hidePosts(client, forPosts);
  } catch (error) {
    if (error instanceof RemovedCreationPostsStillUpError) throw error;
    logBackendError('failed_to_go_over_posts_of_removed_creation', { error, generationId: forPosts.generationId });
    throw new RemovedCreationPostsStillUpError(null, error instanceof Error ? ` ${error.message}` : '');
  }
}

export async function applyAdminGenerationModeration(
  client: SupabaseClient,
  options: {
    generationId: string;
    reviewerId: string;
    action: AdminGenerationModerationAction;
    reason: string;
    idempotencyKey?: string;
  },
  hidePosts: typeof hidePostsShowingRemovedCreation = hidePostsShowingRemovedCreation,
  restorePosts: typeof restorePostsHiddenForCreation = restorePostsHiddenForCreation,
): Promise<AdminGenerationModerationResult> {
  const refusal = refusalOf(options);
  if (refusal) return refusal;
  const reason = options.reason.trim();
  const forPosts: PostsOfCreation = { generationId: options.generationId, reviewerId: options.reviewerId, reason };

  // Before a restore: the creation's own post, hidden for its removal, comes back first. The
  // database refuses to make a creation public again while its own post is hidden.
  const ownPostsBack = options.action === 'restore'
    ? (await restorePosts(client, { ...forPosts, ownPostOnly: true })).restoredPostIds
    : [];
  // A restore that leaves the creation removed takes its own post down again. The sweep hides
  // every post that holds a removed creation, which is where they all belong.
  const hideOwnPostsAgain = async () => {
    if (ownPostsBack.length === 0) return;
    await hidePosts(client, { ...forPosts, reason: 'Its restore did not go through.' }).catch((hideError: unknown) => {
      logBackendError('failed_to_hide_posts_again_after_failed_creation_restore', { error: hideError, generationId: options.generationId });
    });
  };

  const { data, error } = await client.rpc('apply_admin_generation_moderation', {
    p_generation_id: options.generationId,
    p_reviewer_id: options.reviewerId,
    p_action: options.action,
    p_reason: reason,
    p_idempotency_key: options.idempotencyKey?.trim() || randomUUID(),
  });
  if (error) {
    await hideOwnPostsAgain();
    // Its own post is down for another reason than the removal, so it did not come back above.
    // Said in words: the catch-all would blame the migrations, and nothing the operator presses
    // here can finish it (fourth review, finding 4).
    if (options.action === 'restore' && error.code === '42501' && OWN_POST_IS_DOWN.test(error.message ?? '')) {
      return invalid(CREATION_NOT_RESTORED_OWN_POST_DOWN);
    }
    throw error;
  }

  const result = (data ?? {}) as Record<string, unknown>;
  const status = result.status;
  if (status !== 'applied' && status !== 'already_applied' && status !== 'not_found' && status !== 'invalid') {
    await hideOwnPostsAgain();
    throw new Error('Generation moderation resolver returned an invalid response.');
  }
  const answeredAction = result.action === 'remove' || result.action === 'restore' ? result.action : null;
  const answer: AdminGenerationModerationResult = {
    status,
    actionId: typeof result.action_id === 'string' ? result.action_id : null,
    action: answeredAction,
    error: typeof result.error === 'string' ? result.error : null,
  };
  const stands = status === 'applied' || status === 'already_applied';

  // The database answers a key it has seen with what that key first did. A restore sent with a
  // removal's key (or the other way about) has done nothing, and is not answered as done.
  if (stands && answeredAction !== null && answeredAction !== options.action) {
    await hideOwnPostsAgain();
    return invalid(`This submission was already recorded as a ${answeredAction === 'remove' ? 'removal' : 'restore'}. Send the ${options.action === 'remove' ? 'removal' : 'restore'} again.`);
  }

  if (options.action === 'remove') {
    // Asked of the creation as it stands, not of this call's answer: a removal repeated with a
    // new key answers `invalid` (already removed) and still has posts to hide if its first try
    // failed half-way. A creation that is not removed has none.
    if (status === 'not_found') return answer;
    const sweep = stands ? await hidePostsOfStandingRemoval(client, forPosts, hidePosts) : await hidePosts(client, forPosts);
    return { ...answer, ...(sweep.hiddenPostIds.length > 0 ? { hiddenPostIds: sweep.hiddenPostIds } : {}) };
  }

  if (!stands) {
    await hideOwnPostsAgain();
    return answer;
  }
  // After a restore that stands: the other posts hidden for the removal. The restore stands
  // whatever becomes of them, so a pass that fails is logged and said, and leaves them for the
  // operator.
  let postsBack: Awaited<ReturnType<typeof restorePostsHiddenForCreation>>;
  try {
    postsBack = await restorePosts(client, forPosts);
  } catch (restoreError) {
    logBackendWarning('failed_to_restore_posts_hidden_for_restored_creation', { error: restoreError, generationId: options.generationId });
    return { ...answer, ...(ownPostsBack.length > 0 ? { restoredPostIds: ownPostsBack } : {}), postsUnchecked: true };
  }
  // The creation still reads removed: this answer is of an earlier restore, and the creation was
  // removed again since. Nothing came back, and its own post goes down again.
  if (postsBack.creationRemoved) {
    await hideOwnPostsAgain();
    return invalid('This creation was removed again after that restore was recorded. Send a new restore.');
  }
  const restoredPostIds = [...new Set([...ownPostsBack, ...postsBack.restoredPostIds])];
  return {
    ...answer,
    ...(restoredPostIds.length > 0 ? { restoredPostIds } : {}),
    ...(postsBack.stillHiddenPostIds.length > 0 ? { postsStillHiddenIds: postsBack.stillHiddenPostIds } : {}),
  };
}

/**
 * Goes over the posts of a creation that is already removed, hiding each that is still up, and
 * records no removal (fourth review of PR 1156, minor note 6). For a removal whose hides did not
 * all land once its form is gone, and for a creation removed before a removal hid posts at all.
 * Sent as a removal it would have removed the creation afresh where the console's row was stale.
 */
export async function hidePostsOfRemovedCreation(
  client: SupabaseClient,
  options: PostsOfCreation,
  hidePosts: typeof hidePostsShowingRemovedCreation = hidePostsShowingRemovedCreation,
): Promise<AdminGenerationModerationResult> {
  const refusal = refusalOf(options);
  if (refusal) return refusal;
  const sweep = await hidePosts(client, { ...options, reason: options.reason.trim() });
  if (!sweep.creationRemoved) return invalid('This creation is not removed by moderation, so none of its posts was hidden.');
  return {
    status: 'applied',
    actionId: null,
    action: null,
    error: null,
    ...(sweep.hiddenPostIds.length > 0 ? { hiddenPostIds: sweep.hiddenPostIds } : {}),
  };
}
