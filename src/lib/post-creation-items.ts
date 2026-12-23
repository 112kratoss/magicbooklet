import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import { idsInReads, loadCreationRemovalHides, pagedReadIsDone } from '@/lib/creation-removal-post-hides';
import {
  CREATION_FREE_ELSEWHERE,
  CREATION_FREE_ELSEWHERE_CODE,
  CREATION_TAKEN_DOWN_ELSEWHERE,
  CREATION_TAKEN_DOWN_ELSEWHERE_CODE,
} from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';

/**
 * The two questions asked of `post_media.generation_id`, the column that makes a post a
 * multi-creation post (migration 20261222231551): does this post hold creations as items, and does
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
 * For each post of several creations among `posts`: the first creation it holds that can still be
 * remixed, by its place in the post. That is the creation a reader names where it asks "does this
 * post have something to remix": such a post links none itself (`posts.generation_id` is null),
 * and a reader that asked only that column took it for a post with nothing to remix and offered
 * no Remix with its recipe. A creation its creator archived or an operator removed lends nothing
 * (`remix-access.ts`), so it is passed over as a deleted one is: a post whose first creation is
 * gone still offers the Remix its others have, and one with none left offers none.
 * Two rounds of reads for the page, and none where no post could be one. A failed read answers
 * none, the answer every reader gave before such posts.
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
    const held = ((data ?? []) as Array<{ post_id: string; generation_id: string | null; sort_order: number | null }>)
      .filter((row): row is { post_id: string; generation_id: string; sort_order: number | null } => Boolean(row.generation_id))
      // Asked in order above; sorted again here, so the first is the post's first whatever the
      // order the rows came back in.
      .sort((left, right) => (left.sort_order ?? 0) - (right.sort_order ?? 0));
    if (held.length === 0) return anchors;
    // In lists short enough for one address: a page of large projects names several hundred.
    const lending = new Set<string>();
    await Promise.all(idsInReads([...new Set(held.map((row) => row.generation_id))]).map(async (ids) => {
      const creations = await adminSupabase
        .from('generations')
        .select('id, archived_at, moderation_removed_at')
        .in('id', ids);
      if (creations.error) throw creations.error;
      for (const creation of (creations.data ?? []) as Array<{ id: string; archived_at: string | null; moderation_removed_at: string | null }>) {
        if (!creation.archived_at && !creation.moderation_removed_at) lending.add(creation.id);
      }
    }));
    for (const row of held) {
      if (lending.has(row.generation_id) && !anchors.has(row.post_id)) anchors.set(row.post_id, row.generation_id);
    }
  } catch (error) {
    logBackendWarning('failed_to_load_post_creation_anchors', { error });
  }
  return anchors;
}

/**
 * How a creation stands on the other posts that show it, asked before it goes in a post of several
 * creations and before its own post's recipe is sold (max review of PR 1156, findings 1, 5 and 6):
 *
 * - `sold`: its own post carries a paid recipe its creator has not taken down. A draft counts: it
 *   is the paid recipe of a post that is private or archived for now, on sale the moment that post
 *   is shown again. Paid stays paid (owner, 2026-11-05) in whichever order the two posts are made.
 * - `takenDown`: moderation hid a post that shows it, its own or one of several creations. Hiding
 *   marks the post, not the creation, so the creation's own flag is clean. A post hidden by the
 *   removal of one creation is no ruling on the others it holds (third review, finding 6): that
 *   hide is left out here, and the removed creation is kept out by its own mark.
 * - `mature`: its own post is marked mature, by its creator or by the content check.
 *
 * A failed read throws: every caller refuses on it, since a guess either gives a sold prompt away
 * or puts back what moderation took down.
 */
export type CreationStandingElsewhere = { sold: Set<string>; takenDown: Set<string>; mature: Set<string> };

export async function loadCreationStandingElsewhere(
  adminSupabase: SupabaseClient,
  generationIds: readonly string[],
): Promise<CreationStandingElsewhere> {
  const standing: CreationStandingElsewhere = { sold: new Set(), takenDown: new Set(), mature: new Set() };
  const ids = [...new Set(generationIds)].filter((id) => UUID_PATTERN.test(id));
  if (ids.length === 0) return standing;

  const ownPosts = await adminSupabase
    .from('posts')
    .select('id, generation_id, is_nsfw, review_status')
    .in('generation_id', ids);
  if (ownPosts.error) throw ownPosts.error;
  const creationOfOwnPost = new Map<string, string>();
  const hiddenOwnPosts = new Map<string, string>();
  for (const post of (ownPosts.data ?? []) as Array<{ id: string; generation_id: string | null; is_nsfw: boolean | null; review_status: string | null }>) {
    if (!post.generation_id) continue;
    creationOfOwnPost.set(post.id, post.generation_id);
    if (post.is_nsfw === true) standing.mature.add(post.generation_id);
    if (post.review_status === 'hidden') hiddenOwnPosts.set(post.id, post.generation_id);
  }
  if (hiddenOwnPosts.size > 0) {
    const hiddenByRemoval = await loadCreationRemovalHides(adminSupabase, [...hiddenOwnPosts.keys()]);
    for (const [postId, generationId] of hiddenOwnPosts) {
      if (!hiddenByRemoval.has(postId)) standing.takenDown.add(generationId);
    }
  }

  if (creationOfOwnPost.size > 0) {
    const recipes = await adminSupabase
      .from('post_resource_bundles')
      .select('post_id, access_mode, status, retired_at')
      .in('post_id', [...creationOfOwnPost.keys()]);
    if (recipes.error) throw recipes.error;
    for (const recipe of (recipes.data ?? []) as Array<{ post_id: string; access_mode: string | null; retired_at: string | null }>) {
      const generationId = creationOfOwnPost.get(recipe.post_id);
      if (generationId && recipe.access_mode === 'paid' && !recipe.retired_at) standing.sold.add(generationId);
    }
  }

  const holding = await loadPostsHoldingCreations(adminSupabase, ids);
  for (const post of holding) {
    if (post.takenDown) standing.takenDown.add(post.generationId);
  }
  return standing;
}

/** Rows asked for in one read of the posts that hold a creation: under the Data API's cap of 1,000. */
const HOLDING_ROWS_PER_READ = 1000;

/**
 * A post of several creations that holds a creation, with what a caller asks of that post.
 * `takenDown`: moderation has the post down by a ruling on the post itself, which counts against
 * every creation it holds. Not so for a post hidden by the removal of one of its creations.
 */
export type PostHoldingCreation = { postId: string; generationId: string; reviewStatus: string | null; takenDown: boolean };

/**
 * The posts of several creations that hold any of these creations, one entry for each pair. A
 * database from before the column holds none; any other failed read throws.
 */
export async function loadPostsHoldingCreations(
  adminSupabase: SupabaseClient,
  generationIds: readonly string[],
): Promise<PostHoldingCreation[]> {
  const ids = [...new Set(generationIds)].filter((id) => UUID_PATTERN.test(id));
  if (ids.length === 0) return [];
  // Read to the end, and the posts in lists short enough for one request: a post left unread is
  // a taken-down post nobody asked about.
  const pairs: Array<{ post_id: string; generation_id: string }> = [];
  for (let from = 0; ;) {
    const held = await adminSupabase
      .from('post_media')
      .select('post_id, generation_id', { count: 'exact' })
      .in('generation_id', ids)
      .order('id', { ascending: true })
      .range(from, from + HOLDING_ROWS_PER_READ - 1);
    if (held.error) {
      if (isMissingColumn(held.error)) return [];
      throw held.error;
    }
    const rows = (held.data ?? []) as Array<{ post_id: string; generation_id: string | null }>;
    pairs.push(...rows.filter((row): row is { post_id: string; generation_id: string } => Boolean(row.generation_id)));
    from += rows.length;
    if (pagedReadIsDone(rows.length, from, held.count, HOLDING_ROWS_PER_READ)) break;
  }
  if (pairs.length === 0) return [];
  const reviewStatusOf = new Map<string, string | null>();
  for (const postIds of idsInReads([...new Set(pairs.map((pair) => pair.post_id))])) {
    const posts = await adminSupabase.from('posts').select('id, review_status').in('id', postIds);
    if (posts.error) throw posts.error;
    for (const post of (posts.data ?? []) as Array<{ id: string; review_status: string | null }>) {
      reviewStatusOf.set(post.id, post.review_status);
    }
  }
  const hiddenPostIds = [...reviewStatusOf].filter(([, reviewStatus]) => reviewStatus === 'hidden').map(([postId]) => postId);
  const hiddenByRemoval = hiddenPostIds.length > 0
    ? await loadCreationRemovalHides(adminSupabase, hiddenPostIds)
    : new Map<string, string>();
  // A media row whose post is gone is on its way out with it: it holds nothing.
  return pairs
    .filter((pair) => reviewStatusOf.has(pair.post_id))
    .map((pair) => {
      const reviewStatus = reviewStatusOf.get(pair.post_id) ?? null;
      return {
        postId: pair.post_id,
        generationId: pair.generation_id,
        reviewStatus,
        takenDown: reviewStatus === 'hidden' && !hiddenByRemoval.has(pair.post_id),
      };
    });
}

export type OwnPostRefusal = {
  ok: false;
  status: 400 | 500;
  body: { error: string; code?: string; field?: 'resourceBundle'; generationId?: string };
};

/**
 * What a creation's own post is refused for the posts of several creations that hold it (max
 * review of PR 1156, findings 5 and 6), asked by the single publish and by the post edit:
 *
 * - a paid recipe, while any such post holds the creation: that post's recipe is free and holds
 *   this creation's exact prompt. Asked of every such post, private and archived ones too, so no
 *   order of showing the two can put the prompt on sale and on offer free at once;
 * - going on show, while moderation has taken one of them down.
 *
 * `sellsRecipe` is a paid recipe the save itself sends. `keepsStoredPaidRecipe` is a save that sends
 * none over a stored row that says paid: that one is on sale only where the save leaves the post
 * on show, and only while its creator has not taken it down. A recipe taken down after someone
 * bought it keeps its row for its buyers (`retired_at`) and sells nothing, and a post being made
 * private sells nothing either (second review of PR 1156, finding 3: both were refused).
 *
 * Null where nothing is refused, and where the save does neither. A read that fails refuses the
 * save: a guess would sell a prompt that is free elsewhere.
 */
export async function refuseOwnPostOverPostsOfSeveral(
  adminSupabase: SupabaseClient,
  { generationId, sellsRecipe, keepsStoredPaidRecipe = false, goesOnShow }: {
    generationId: string | null | undefined;
    sellsRecipe: boolean;
    keepsStoredPaidRecipe?: boolean;
    goesOnShow: boolean;
  },
): Promise<OwnPostRefusal | null> {
  if (!generationId || (!sellsRecipe && !goesOnShow)) return null;
  let holding: PostHoldingCreation[];
  try {
    holding = await loadPostsHoldingCreations(adminSupabase, [generationId]);
    if (!sellsRecipe && keepsStoredPaidRecipe && goesOnShow && holding.length > 0) {
      sellsRecipe = (await loadCreationStandingElsewhere(adminSupabase, [generationId])).sold.has(generationId);
    }
  } catch (error) {
    logBackendError('failed_to_read_posts_holding_creation', { error });
    return { ok: false, status: 500, body: { error: 'Could not check where else this creation is posted. Try again.' } };
  }
  if (goesOnShow && holding.some((post) => post.takenDown)) {
    return { ok: false, status: 400, body: { error: CREATION_TAKEN_DOWN_ELSEWHERE, code: CREATION_TAKEN_DOWN_ELSEWHERE_CODE } };
  }
  if (sellsRecipe && holding.length > 0) {
    return {
      ok: false,
      status: 400,
      body: { error: CREATION_FREE_ELSEWHERE, code: CREATION_FREE_ELSEWHERE_CODE, field: 'resourceBundle' },
    };
  }
  return null;
}

/**
 * What a post of several creations is refused when it goes on show, by an edit from private or
 * back from the archive (second review of PR 1156, finding 2). The create asks this of every
 * creation; a post made before a take-down was shown after it with the taken-down creation's
 * copy in it. Refused while:
 *
 * - an operator has one of its creations removed (`moderation_removed_at`);
 * - moderation has a post down that shows one of them: the creation's own, or another post of
 *   several (`loadCreationStandingElsewhere`).
 *
 * A creation its creator archived is no take-down: the post keeps its copy, unnamed. Null for a
 * post that holds no creation. A read that fails refuses.
 */
export async function refuseShowingPostOfSeveral(adminSupabase: SupabaseClient, postId: string): Promise<OwnPostRefusal | null> {
  if (!UUID_PATTERN.test(postId)) return null;
  try {
    const held = await adminSupabase.from('post_media').select('generation_id').eq('post_id', postId).not('generation_id', 'is', null);
    if (held.error) {
      if (isMissingColumn(held.error)) return null;
      throw held.error;
    }
    const ids = ((held.data ?? []) as Array<{ generation_id: string | null }>).flatMap((row) => (row.generation_id ? [row.generation_id] : []));
    return await refuseShowingCreations(adminSupabase, ids);
  } catch (error) {
    logBackendError('failed_to_read_post_creations_before_showing', { error, postId });
    return SHOWING_NOT_CHECKED;
  }
}

const SHOWING_NOT_CHECKED: OwnPostRefusal = {
  ok: false,
  status: 500,
  body: { error: 'Could not check this post’s creations. Try again.' },
};

/** The same question of the creations a save leaves on the post, naming the one that is refused. */
export async function refuseShowingCreations(
  adminSupabase: SupabaseClient,
  generationIds: readonly string[],
): Promise<OwnPostRefusal | null> {
  const ids = [...new Set(generationIds)];
  if (ids.length === 0) return null;
  const creations = await adminSupabase.from('generations').select('id, moderation_removed_at').in('id', ids);
  if (creations.error) throw creations.error;
  const removed = ((creations.data ?? []) as Array<{ id: string; moderation_removed_at: string | null }>)
    .find((creation) => creation.moderation_removed_at)?.id;
  const [refused] = removed ? [removed] : (await loadCreationStandingElsewhere(adminSupabase, ids)).takenDown;
  return refused
    ? {
      ok: false,
      status: 400,
      body: { error: CREATION_TAKEN_DOWN_ELSEWHERE, code: CREATION_TAKEN_DOWN_ELSEWHERE_CODE, generationId: refused },
    }
    : null;
}

/** Whether any of these creations is marked mature on its own post: that mark was set for what a post of several shows too. */
export async function anyMarkedMature(adminSupabase: SupabaseClient, generationIds: readonly string[]): Promise<boolean> {
  if (generationIds.length === 0) return false;
  const { data, error } = await adminSupabase
    .from('posts')
    .select('id')
    .in('generation_id', [...generationIds])
    .eq('is_nsfw', true)
    .limit(1);
  if (error) throw error;
  return (data ?? []).length > 0;
}

/**
 * The prompts of the creations a post of several shows, for the content check a post going on
 * show gets (finding 1). A read that fails throws: the save is refused, not shown unread.
 */
export async function loadPostCreationPrompts(adminSupabase: SupabaseClient, postId: string): Promise<string[]> {
  if (!UUID_PATTERN.test(postId)) return [];
  const held = await adminSupabase.from('post_media').select('generation_id').eq('post_id', postId).not('generation_id', 'is', null);
  if (held.error) {
    if (isMissingColumn(held.error)) return [];
    throw held.error;
  }
  const ids = [...new Set(((held.data ?? []) as Array<{ generation_id: string | null }>).flatMap((row) => (row.generation_id ? [row.generation_id] : [])))];
  if (ids.length === 0) return [];
  const creations = await adminSupabase.from('generations').select('id, prompt').in('id', ids);
  if (creations.error) throw creations.error;
  return ((creations.data ?? []) as Array<{ prompt: string | null }>).flatMap((row) => (row.prompt?.trim() ? [row.prompt.trim()] : []));
}
