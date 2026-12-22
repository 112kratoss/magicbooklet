import 'server-only';

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import { hidePostsShowingRemovedCreation, restorePostsHiddenForCreation } from '@/lib/moderation-ops';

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
 * the removal whenever the creation stands removed, a repeat of an earlier removal included: a
 * removal whose second half failed, or one made before posts were hidden with it, is finished by
 * sending it again, and that repeat answers `already_applied` with the posts it hid.
 *
 * A restore undoes that half too (`restorePostsHiddenForCreation`): the posts hidden for the
 * creation's removal come back with it, each by the post's own restore. The creation's own post
 * comes back first, because the database will not make a creation public again while its own post
 * is hidden, and is hidden again if the creation's restore then fails. The rest follow once the
 * restore stands. A post that could not come back, such as one that holds another creation still
 * removed, stays hidden and is named in the answer.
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
  /** After a restore: the posts hidden for its removal that are still down, for the operator to look at. */
  postsStillHiddenIds?: string[];
};

/** What the database answers a removal of a creation that already stands removed. */
const ALREADY_REMOVED = 'generation is already removed by moderation';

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
  if (!UUID_PATTERN.test(options.generationId)) {
    return invalid('Generation id must be a UUID.');
  }
  if (!UUID_PATTERN.test(options.reviewerId)) {
    return invalid('Reviewer id must be a UUID.');
  }

  const reason = options.reason?.trim() ?? '';
  if (reason.length < 3 || reason.length > 1000) {
    return invalid('A reason of 3 to 1000 characters is required.');
  }
  const forPosts = { generationId: options.generationId, reviewerId: options.reviewerId, reason };

  // Before a restore: the creation's own post, hidden for its removal, comes back first. The
  // database refuses to make a creation public again while its own post is hidden.
  const ownPostsBack = options.action === 'restore'
    ? (await restorePosts(client, { ...forPosts, ownPostOnly: true })).restoredPostIds
    : [];
  // A restore that did not go through leaves the creation removed: its own post goes down again.
  const hideOwnPostsAgain = async () => {
    if (ownPostsBack.length === 0) return;
    await hidePosts(client, forPosts).catch((hideError: unknown) => {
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
    throw error;
  }

  const result = (data ?? {}) as Record<string, unknown>;
  const status = result.status;
  if (status !== 'applied' && status !== 'already_applied' && status !== 'not_found' && status !== 'invalid') {
    await hideOwnPostsAgain();
    throw new Error('Generation moderation resolver returned an invalid response.');
  }
  const stands = status === 'applied' || status === 'already_applied';
  if (!stands) await hideOwnPostsAgain();

  // Asked of the creation as it stands, not of this call's answer: a removal repeated with a new
  // key answers `invalid` (already removed) and still has posts to hide if its first try failed
  // half-way, or was made before a removal hid posts at all. A creation that is not removed has none.
  const sweep = options.action === 'remove' && status !== 'not_found' ? await hidePosts(client, forPosts) : null;
  const rejection = typeof result.error === 'string' ? result.error : null;
  // That repeat did what it was sent for: the creation stands removed and its posts were gone
  // over again. Answered as done, with what it hid, not as a rejected request.
  const repeatedRemoval = status === 'invalid' && rejection === ALREADY_REMOVED && sweep?.creationRemoved === true;

  // After a restore that stands: the other posts hidden for the removal. The restore stands
  // whatever becomes of them, so a pass that fails is logged and leaves them for the operator.
  const postsBack = options.action === 'restore' && stands
    ? await restorePosts(client, forPosts).catch((restoreError: unknown) => {
      logBackendWarning('failed_to_restore_posts_hidden_for_restored_creation', { error: restoreError, generationId: options.generationId });
      return { restoredPostIds: [] as string[], stillHiddenPostIds: [] as string[] };
    })
    : null;
  const restoredPostIds = stands ? [...new Set([...ownPostsBack, ...(postsBack?.restoredPostIds ?? [])])] : [];
  const postsStillHiddenIds = postsBack?.stillHiddenPostIds ?? [];

  return {
    status: repeatedRemoval ? 'already_applied' : status,
    actionId: typeof result.action_id === 'string' ? result.action_id : null,
    action: repeatedRemoval ? 'remove' : (result.action === 'remove' || result.action === 'restore' ? result.action : null),
    error: repeatedRemoval ? null : rejection,
    ...(sweep && sweep.hiddenPostIds.length > 0 ? { hiddenPostIds: sweep.hiddenPostIds } : {}),
    ...(restoredPostIds.length > 0 ? { restoredPostIds } : {}),
    ...(postsStillHiddenIds.length > 0 ? { postsStillHiddenIds } : {}),
  };
}
