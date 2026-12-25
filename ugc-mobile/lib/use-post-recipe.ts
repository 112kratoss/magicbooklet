import { useQuery } from '@tanstack/react-query';

import { useAuth } from '@/lib/auth';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { retainedRecipeUnlock, shouldReadRetainedRecipe } from '@/lib/post-details-view-model';

/** A read answered "not found": a post with no recipe, which no retry changes. */
function isNotFound(error: unknown) {
  return Boolean(error && typeof error === 'object' && (error as { status?: unknown }).status === 404);
}

/**
 * A post's recipe as this viewer may read it: its card (`unlock`), and what is in it once they have
 * it (`bundle`). One read, whichever screen asks: the post's Details page, and a project's shot
 * open full screen, which shows the prompt it was made with.
 */
export function usePostRecipe(item: ImmersivePreviewItem | null, active: boolean) {
  const { api, user } = useAuth();
  const listingUnlock = item?.details?.unlock ?? null;
  // A post that came with no listing may still hold a recipe this viewer has:
  // the creator unlisted or retired it after they unlocked it (B-F7). The
  // post's own read answers them, so it is asked, and the card drawn from it.
  const retainedPostId = item && shouldReadRetainedRecipe(item, user?.id) ? item.showcasePostId : null;
  const query = useQuery({
    // The viewer is part of the answer: `resources` and access come back only
    // for someone entitled, and sign-out keeps the query cache. Without the id,
    // an account switch showed the last account's unlocked bundle, and a buyer
    // who had just signed in saw a stale lock for up to a minute.
    queryKey: ['post-resource-bundle', listingUnlock?.postId ?? retainedPostId, listingUnlock?.resourceId ?? null, user?.id ?? null],
    enabled: active && Boolean(listingUnlock || retainedPostId),
    queryFn: async () => {
      if (listingUnlock) return api.getMarketplaceResourceDetail(listingUnlock.resourceId, { postId: listingUnlock.postId });
      if (!retainedPostId) throw new Error('Missing recipe details');
      return api.getMarketplaceResourceDetail(null, { postId: retainedPostId });
    },
    retry: (failureCount, error) => failureCount < 1 && !isNotFound(error),
    staleTime: 1000 * 60,
  });
  const bundle = query.data?.bundle;
  const unlock = listingUnlock ?? (retainedPostId ? retainedRecipeUnlock(bundle, retainedPostId) : null);
  return { query, bundle, unlock };
}
