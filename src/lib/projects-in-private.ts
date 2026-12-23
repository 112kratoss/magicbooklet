import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';

/**
 * Which of these posts are projects their creator has in private (owner, 2026-12-23).
 *
 * Everyone who unlocked a recipe reads it as it stands now, on every post but these. A project
 * grows in private, by whole shots nobody has been shown and no content check has read, so until it
 * is shown again the people who took its recipe keep the version they took. Throws when the read
 * fails.
 */
export async function loadProjectsInPrivate(
  adminSupabase: SupabaseClient,
  postIds: readonly string[],
): Promise<Set<string>> {
  if (postIds.length === 0) return new Set();
  const { data, error } = await adminSupabase
    .from('posts')
    .select('id')
    .in('id', [...postIds])
    .eq('visibility', 'private')
    .eq('is_project', true);
  if (error) throw error;
  return new Set(((data ?? []) as Array<{ id: string }>).map((post) => post.id));
}

/** Of one post, for the read that shows its recipe: where nobody can say, its holder reads what they took. */
export async function isProjectInPrivate(adminSupabase: SupabaseClient, postId: string): Promise<boolean> {
  try {
    return (await loadProjectsInPrivate(adminSupabase, [postId])).has(postId);
  } catch (error) {
    logBackendError('private_project_read_failed', { error, postId });
    return true;
  }
}
