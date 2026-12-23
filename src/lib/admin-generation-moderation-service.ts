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
 * removed afterwards, whatever the database answered, nothing else comes back and every post that
 * holds it is hidden again (fourth review of PR 1156, finding 1). A post that could not come back,
 * such as one that holds another creation still removed, stays hidden and is named in the answer.
 *
 * Both directions are answered by what the creation reads afterwards, not by the database's word
 * for the key: `already_applied` says what a key first did, which may since have been undone.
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
  + 'and a creation that was public is not made public again while its own post is down. If that post was hidden, '
  + 'restore the post first and then the creation. If it was taken down, the creation cannot be restored.';

/** The same refusal where the post is down for the removal alone and could not be brought back just now. */
export const CREATION_NOT_RESTORED_OWN_POST_NOT_BACK = 'This creation\'s own post could not be brought back just now, '
  + 'so the creation was not restored. Send the restore again.';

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
 * The pass that hides a removed creation's posts. Any way it fails leaves a removed creation with
 * posts that may be up, and the same answer serves all of them: send it again.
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

  // A restore that leaves the creation removed leaves none of its posts up: its own post that
  // came back below goes down again, and so does one that was up for any other reason. Asked on
  // every such ending and not only when a post came back in this request, so that sending the
  // restore again always finishes what an earlier try left (fifth review, minor note 5). The
  // sweep hides nothing for a creation that is not removed. Where it cannot hide a post it
  // throws, and the operator is told the post is still up.
  //
  // `outcomeKnown: false` is for an ending where the restore may have gone through all the same
  // (its answer was lost, or could not be read). A pass that then cannot read the creation
  // either does not say it is removed (sixth review, minor note 8).
  const leaveNoPostUp = async ({ outcomeKnown }: { outcomeKnown: boolean } = { outcomeKnown: true }) => {
    if (options.action !== 'restore') return;
    try {
      await hidePostsOfStandingRemoval(client, { ...forPosts, reason: 'Its restore did not go through.' }, hidePosts);
    } catch (error) {
      if (!outcomeKnown && error instanceof RemovedCreationPostsStillUpError && error.stillUp === null) {
        // The pass's own failure is logged where it was caught.
        throw new RemovedCreationPostsStillUpError(null, '', false);
      }
      throw error;
    }
  };

  // Before a restore: the creation's own post, hidden for its removal, comes back first. The
  // database refuses to make a creation public again while its own post is hidden.
  //
  // This step can bring the post back and then fail (the read after its restore), before the
  // creation's restore is ever sent. That ending leaves the creation removed like any other, so
  // it too leaves no post up (sixth review, finding 2): the post stood on show beside its
  // removed creation, and the operator was told only that the action failed.
  let ownPosts: Awaited<ReturnType<typeof restorePostsHiddenForCreation>> | null = null;
  if (options.action === 'restore') {
    try {
      ownPosts = await restorePosts(client, { ...forPosts, ownPostOnly: true });
    } catch (error) {
      await leaveNoPostUp();
      throw error;
    }
  }
  const ownPostsBack = ownPosts?.restoredPostIds ?? [];

  const { data, error } = await client.rpc('apply_admin_generation_moderation', {
    p_generation_id: options.generationId,
    p_reviewer_id: options.reviewerId,
    p_action: options.action,
    p_reason: reason,
    p_idempotency_key: options.idempotencyKey?.trim() || randomUUID(),
  });
  if (error) {
    // An error the database answered with a code is a refusal: nothing was restored. One with no
    // code never came from it (the connection dropped), and the restore may have committed.
    await leaveNoPostUp({ outcomeKnown: Boolean(error.code) });
    // The trigger that keeps a creation from being public beside a hidden post of its own. Said
    // in words: the catch-all would blame the migrations (fourth review, finding 4).
    if (options.action === 'restore' && error.code === '42501' && OWN_POST_IS_DOWN.test(error.message ?? '')) {
      // Down for the removal alone, and its own restore failed just now: the next try may not.
      return invalid((ownPosts?.notBroughtBackPostIds.length ?? 0) > 0 ? CREATION_NOT_RESTORED_OWN_POST_NOT_BACK : CREATION_NOT_RESTORED_OWN_POST_DOWN);
    }
    throw error;
  }

  const result = (data ?? {}) as Record<string, unknown>;
  const status = result.status;
  if (status !== 'applied' && status !== 'already_applied' && status !== 'not_found' && status !== 'invalid') {
    await leaveNoPostUp({ outcomeKnown: false });
    throw new Error('Generation moderation resolver returned an invalid response.');
  }
  const answeredAction = result.action === 'remove' || result.action === 'restore' ? result.action : null;
  const rejection = typeof result.error === 'string' ? result.error : null;
  const answer: AdminGenerationModerationResult = {
    status,
    actionId: typeof result.action_id === 'string' ? result.action_id : null,
    action: answeredAction,
    error: rejection,
  };
  const stands = status === 'applied' || status === 'already_applied';

  // The database answers a key it has seen with what that key first did. A restore sent with a
  // removal's key (or the other way about) has done nothing, and is not answered as done.
  if (stands && answeredAction !== null && answeredAction !== options.action) {
    await leaveNoPostUp();
    return invalid(`This submission was already recorded as a ${answeredAction === 'remove' ? 'removal' : 'restore'}. Send the ${options.action === 'remove' ? 'removal' : 'restore'} again.`);
  }

  if (options.action === 'remove') {
    // A removal that did not go through hides nothing. One refused because the creation is
    // already removed used to go over its posts all the same, then answered 400 with nothing
    // said of what it hid and no cached page expired (fifth review, finding 2): "Hide its posts"
    // is the action for that, and the answer says so.
    if (!stands) {
      return rejection === ALREADY_REMOVED
        ? invalid('This creation is already removed by moderation. Reload the page: its row offers Hide its posts.')
        : answer;
    }
    const sweep = await hidePostsOfStandingRemoval(client, forPosts, hidePosts);
    // The key's removal was recorded, and the creation has been restored since: this answer is
    // of that earlier removal, and nothing is removed now (fifth review, finding 3).
    if (!sweep.creationRemoved) return invalid('This creation was restored again after that removal was recorded. Send a new removal.');
    return { ...answer, ...(sweep.hiddenPostIds.length > 0 ? { hiddenPostIds: sweep.hiddenPostIds } : {}) };
  }

  if (!stands) {
    await leaveNoPostUp();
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
    await leaveNoPostUp();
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
  const sweep = await hidePostsOfStandingRemoval(client, { ...options, reason: options.reason.trim() }, hidePosts);
  if (!sweep.creationRemoved) return invalid('This creation is not removed by moderation, so none of its posts was hidden.');
  return {
    status: 'applied',
    actionId: null,
    action: null,
    error: null,
    ...(sweep.hiddenPostIds.length > 0 ? { hiddenPostIds: sweep.hiddenPostIds } : {}),
  };
}
