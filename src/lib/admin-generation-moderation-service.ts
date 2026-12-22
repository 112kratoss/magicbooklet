import 'server-only';

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { hidePostsShowingRemovedCreation } from '@/lib/moderation-ops';

/**
 * Operator removal of a single generation.
 *
 * The database side is where the real work happens: `apply_admin_generation_moderation`
 * hides the generation through `archived_at` (which every public read path
 * already filters) while marking it with `moderation_removed_at`, so the
 * creator's own restore route refuses to undo it. See the migration for why
 * those are two separate columns.
 *
 * One thing the mark does not reach: a post of several creations shows its own copy of the
 * creation's file and its recipe holds the creation's prompt, and no read of such a post asks its
 * creations' state. So a removal also hides every such post that has the creation on show
 * (`hidePostsShowingRemovedCreation`), by the post's own moderation action. It runs after the
 * removal whenever the creation stands removed, a repeat of an earlier removal included, so a
 * removal whose second half failed is finished by sending it again. Restoring the creation does
 * not restore those posts: each has its own audit row and is restored on its own.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export type AdminGenerationModerationAction = 'remove' | 'restore';

export type AdminGenerationModerationResult = {
  status: 'applied' | 'already_applied' | 'not_found' | 'invalid';
  actionId: string | null;
  action: AdminGenerationModerationAction | null;
  error: string | null;
  /** After a removal: the posts of several creations that showed the creation and were hidden with it. */
  hiddenPostIds?: string[];
};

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

  const { data, error } = await client.rpc('apply_admin_generation_moderation', {
    p_generation_id: options.generationId,
    p_reviewer_id: options.reviewerId,
    p_action: options.action,
    p_reason: reason,
    p_idempotency_key: options.idempotencyKey?.trim() || randomUUID(),
  });
  if (error) throw error;

  const result = (data ?? {}) as Record<string, unknown>;
  const status = result.status;
  if (status !== 'applied' && status !== 'already_applied' && status !== 'not_found' && status !== 'invalid') {
    throw new Error('Generation moderation resolver returned an invalid response.');
  }

  // Asked of the creation as it stands, not of this call's answer: a removal repeated with a new
  // key answers `invalid` (already removed) and still has posts to hide if its first try failed
  // half-way. A creation that is not removed has none.
  const hiddenPostIds = options.action === 'remove' && status !== 'not_found'
    ? await hidePosts(client, { generationId: options.generationId, reviewerId: options.reviewerId, reason })
    : [];

  return {
    status,
    actionId: typeof result.action_id === 'string' ? result.action_id : null,
    action: result.action === 'remove' || result.action === 'restore' ? result.action : null,
    error: typeof result.error === 'string' ? result.error : null,
    ...(hiddenPostIds.length > 0 ? { hiddenPostIds } : {}),
  };
}

