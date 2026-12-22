import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendWarning } from '@/lib/backend-logger';

/**
 * The two questions asked of `post_media.generation_id`, the column that makes a post a
 * multi-creation post (migration 20261222163203): does this post hold creations as items, and does
 * it hold this one. Each is one indexed read. A database from before the column holds no such
 * post, so its refusal of the column reads as no; any other failed read throws.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isMissingColumn(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as { code?: unknown }).code === '42703');
}

/** Whether a post holds creations as items. */
export async function postHasCreationItems(adminSupabase: SupabaseClient, postId: string): Promise<boolean> {
  if (!UUID_PATTERN.test(postId)) return false;
  const { data, error } = await adminSupabase
    .from('post_media')
    .select('id')
    .eq('post_id', postId)
    .not('generation_id', 'is', null)
    .limit(1);
  if (error) {
    if (isMissingColumn(error)) return false;
    throw error;
  }
  return (data ?? []).length > 0;
}

/** Whether a post holds this creation as one of its items. An id that is no uuid names no post. */
export async function postHoldsCreation(
  adminSupabase: SupabaseClient,
  postId: string | null | undefined,
  generationId: string,
): Promise<boolean> {
  if (typeof postId !== 'string' || !UUID_PATTERN.test(postId) || !UUID_PATTERN.test(generationId)) return false;
  const { data, error } = await adminSupabase
    .from('post_media')
    .select('id')
    .eq('post_id', postId)
    .eq('generation_id', generationId)
    .limit(1);
  if (error) {
    if (isMissingColumn(error)) return false;
    throw error;
  }
  return (data ?? []).length > 0;
}

/** A post's row as the readers below ask of it: only the columns a reader happens to hold. */
type MaybeCreationItemsPost = {
  id: string;
  generation_id?: string | null;
  post_format?: string | null;
  category?: string | null;
  source_kind?: string | null;
};

/**
 * Whether a post could be one of several creations, from its own row: it links no creation
 * itself, is no text post, and was made here (where the reader holds its source). The posts worth
 * the one read below; an uploaded gallery or a text post never is.
 */
export function mayHoldCreationItems(post: Omit<MaybeCreationItemsPost, 'id'>): boolean {
  if (post.generation_id) return false;
  if (post.post_format === 'text' || post.category === 'text') return false;
  return post.source_kind === undefined || post.source_kind === null || post.source_kind === 'magicbooklet';
}

/**
 * For each post of several creations among `posts`: the first creation it holds, by its place in
 * the post. That is the creation a reader names where it asks "does this post have something to
 * remix": such a post links none itself (`posts.generation_id` is null), and a reader that asked
 * only that column took it for a post with nothing to remix and offered no Remix with its recipe.
 * One read for the page, and none where no post could be one. A failed read answers none, the
 * answer every reader gave before such posts.
 */
export async function loadPostCreationAnchors(
  adminSupabase: SupabaseClient,
  posts: readonly MaybeCreationItemsPost[],
): Promise<Map<string, string>> {
  const anchors = new Map<string, string>();
  const postIds = [...new Set(posts.filter(mayHoldCreationItems).map((post) => post.id))]
    .filter((id) => UUID_PATTERN.test(id));
  if (postIds.length === 0) return anchors;
  try {
    const { data, error } = await adminSupabase
      .from('post_media')
      .select('post_id, generation_id, sort_order')
      .in('post_id', postIds)
      .not('generation_id', 'is', null)
      .order('sort_order', { ascending: true });
    if (error) {
      if (!isMissingColumn(error)) throw error;
      return anchors;
    }
    for (const row of (data ?? []) as Array<{ post_id: string; generation_id: string | null }>) {
      if (row.generation_id && !anchors.has(row.post_id)) anchors.set(row.post_id, row.generation_id);
    }
  } catch (error) {
    logBackendWarning('failed_to_load_post_creation_anchors', { error });
  }
  return anchors;
}
