import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';

/**
 * Projects their creator has in private (owner, 2026-12-23).
 *
 * Everyone who unlocked a recipe reads it as it stands now, on every post but these. A project
 * grows in private, by whole shots nobody has been shown and under words no content check has
 * read, so until it is shown again the people who took its recipe keep the version they took: its
 * prompts, its name and its cover. Where nobody can say whether a private post is one, it is.
 */

/** Which of these private posts are projects: all of them where the read fails. */
export async function loadProjectsInPrivate(
  adminSupabase: SupabaseClient,
  postIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (postIds.length === 0) return new Set();
  const { data, error } = await adminSupabase
    .from('posts')
    .select('id')
    .in('id', [...postIds])
    .eq('visibility', 'private')
    .eq('is_project', true);
  if (error) {
    logBackendError('private_project_read_failed', { error });
    return new Set(postIds);
  }
  return new Set(((data ?? []) as Array<{ id: string }>).map((post) => post.id));
}

/** Whether a private post is a project, for the read that shows its recipe. */
export async function isProjectInPrivate(adminSupabase: SupabaseClient, postId: string): Promise<boolean> {
  return (await loadProjectsInPrivate(adminSupabase, [postId])).has(postId);
}

/** What a recipe was called when its holder took it. */
export type WordsTaken = { title: string; previewText: string; postTitle: string };

/**
 * The words these unlocks were taken with, for a list of them that names projects in private. One
 * that cannot be read has none: its live words are never said in their place.
 */
export async function loadWordsTaken(
  adminSupabase: SupabaseClient,
  purchaseIds: readonly string[],
): Promise<ReadonlyMap<string, WordsTaken>> {
  if (purchaseIds.length === 0) return new Map();
  const { data, error } = await adminSupabase
    .from('post_resource_bundle_purchases')
    .select('id, post_title, revision:post_resource_bundle_revisions(title, preview_text)')
    .in('id', [...purchaseIds]);
  if (error) logBackendError('taken_recipe_words_read_failed', { error });
  type Row = { id: string; post_title: string | null; revision: { title: string | null; preview_text: string | null } | null };
  return new Map(((data ?? []) as unknown as Row[]).map((row) => [row.id, {
    title: row.revision?.title ?? '',
    previewText: row.revision?.preview_text ?? '',
    postTitle: row.post_title ?? '',
  }]));
}
