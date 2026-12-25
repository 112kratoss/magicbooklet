import { trackProductEvent } from '@/lib/product-analytics';
import { forgetKeptSearchPages } from '@/lib/search-kept-pages';
import { forgetViewerUnlockedRecipes } from '@/lib/viewer-unlocked-recipes';

/**
 * Takes a post's free recipe for the viewer, as the post page's recipe panel
 * and the reel do, with their funnel events: a recipe got from a Home card or
 * from the post page's Remix counts as one got there. Throws the server's
 * reason, so the surface that asked can say it.
 */
export async function claimFreeRecipe(
  postId: string,
  accessToken: string,
  /**
   * `signal` ends a claim that never answers; it then reads as a failed network. A claim is safe
   * to send again. `callerSettlesUnconfirmed`: the caller reads the recipe to see whether a claim
   * with no answer of the server's own had landed, and counts it then (`markFreeRecipeClaimed`,
   * `markFreeRecipeClaimFailed`), so one take is not counted as failed and as succeeded.
   */
  options: { signal?: AbortSignal; callerSettlesUnconfirmed?: boolean } = {},
) {
  trackProductEvent('recipe_unlock_started', { method: 'free', post_id: postId });
  const response = await fetch(`/api/posts/${postId}/resource-bundle/unlock-free`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    ...(options.signal ? { signal: options.signal } : {}),
  }).catch(() => null);
  if (!response?.ok) {
    const data = await response?.json().catch(() => null) as { error?: unknown } | null | undefined;
    // No answer, or the platform's own 5xx after the function may have run: the claim may have landed.
    const unconfirmed = !response || response.status >= 500;
    if (!(unconfirmed && options.callerSettlesUnconfirmed)) markFreeRecipeClaimFailed(postId);
    // With the answer's status (none for a failed network), which tells a recipe that cannot be
    // taken from a claim a later try can make (`remixReadMaySucceedLater`).
    throw Object.assign(
      new Error(typeof data?.error === 'string' && data.error ? data.error : 'Failed to get the free recipe.'),
      { status: response?.status },
    );
  }
  markFreeRecipeClaimed(postId);
}

/** A free recipe was not taken: counted. */
export function markFreeRecipeClaimFailed(postId: string) {
  trackProductEvent('recipe_unlock_failed', { method: 'free', post_id: postId });
}

/**
 * A free recipe is the viewer's now: counted, and forgotten wherever the app kept it as not
 * theirs. Also for a claim whose own answer never came and whose recipe a later read found taken.
 */
export function markFreeRecipeClaimed(postId: string) {
  trackProductEvent('recipe_unlock_succeeded', { method: 'free', post_id: postId });
  // A search Back would redraw from what it kept says the recipe is not the viewer's yet, and so
  // would a list of cards from its last read of their recipes.
  forgetKeptSearchPages();
  forgetViewerUnlockedRecipes();
}
