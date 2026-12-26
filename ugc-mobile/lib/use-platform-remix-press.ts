import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Linking } from 'react-native';

import { useAuth } from '@/lib/auth';
import { showConfirmDialog, showErrorDialog, showMessageDialog } from '@/lib/dialog';
import { haptic } from '@/lib/haptics';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { useIsFocused } from '@/lib/navigation-hooks';
import { pressPlatformRemix, type PlatformRemixPressResult } from '@/lib/platform-remix-press';
import { platformRemixFor, sameRemix } from '@/lib/platform-remix-view-model';
import { PLATFORM_REMIX_WORDS, type RemixLinkTarget } from '@/lib/platform-remix/platform-remix';
import { announceRecipeUnlocked } from '@/lib/recipe-unlocked-notice';
import { runRemixLinkPress } from '@/lib/remix-link-state';
import type { MarketplaceResourceDetail, MarketplaceResourceDetailResponse, ShowcaseMediaItem } from '@/lib/types';
import { refreshUnlockedBundleCaches } from '@/lib/unlock-cache';
import { postRecipeQuery } from '@/lib/use-post-recipe';

const COULD_NOT_OPEN = 'Could not open the remix link';

/** Opens a remix link where the phone opens links: the platform's own app where it is installed, else the browser. */
export async function openRemixLink(target: Pick<RemixLinkTarget, 'url'>) {
  await Linking.openURL(target.url).catch((error: unknown) => {
    haptic.error();
    showErrorDialog(COULD_NOT_OPEN, error);
  });
}

/** Names the site and that it is outside the app, and opens it on a yes: nobody is sent to a site unnamed. */
export async function askToLeaveForRemix(target: RemixLinkTarget) {
  const leaves = await showConfirmDialog({
    title: PLATFORM_REMIX_WORDS.leaveTitle(target),
    message: PLATFORM_REMIX_WORDS.leaveBody(target),
    confirmLabel: PLATFORM_REMIX_WORDS.leaveConfirm,
  });
  if (leaves) await openRemixLink(target);
}

/**
 * What is left for the screen after a press: sign in first, sell the recipe, or lead to the link in it.
 */
export type PlatformRemixNextStep =
  | Extract<PlatformRemixPressResult, { kind: 'locked' | 'in-recipe' }>
  | { kind: 'sign-in' };

/** The post the reader is on, and which of its pictures. */
export interface RemixLinkInView {
  id: string;
  media: ShowcaseMediaItem | null;
}

/**
 * A press on a post's remix link (`pressPlatformRemix`), with the app's side of it: whether this
 * picture has a link at all, who has to sign in, the recipe's read and claim, the caches, "Recipe
 * unlocked", the question before leaving and what went wrong. Answers what is left for the screen,
 * or null.
 *
 * `inView` is what the reader is on, null where that is no post of this screen's. The recipe takes
 * a moment to read, and a question or an error about a post or a picture they have since left, or
 * over another screen, would be read as about what they see now: it is dropped.
 */
export function usePlatformRemixPress(inView: RemixLinkInView | null) {
  const { api, user } = useAuth();
  const queryClient = useQueryClient();
  const isFocused = useIsFocused();
  const inViewRef = useRef<RemixLinkInView | null>(null);
  useEffect(() => {
    inViewRef.current = isFocused ? inView : null;
  });
  useEffect(() => () => {
    inViewRef.current = null;
  }, []);

  return async ({ item, media, bundle = null, afterUnlock = false }: {
    item: ImmersivePreviewItem;
    media: ShowcaseMediaItem | null;
    /** The recipe the button was drawn from, where the page has read it. */
    bundle?: MarketplaceResourceDetail | null;
    /** The recipe was unlocked just now: the item in hand was read before it. */
    afterUnlock?: boolean;
  }): Promise<PlatformRemixNextStep | null> => {
    const sayNoLink = () => showMessageDialog({
      title: PLATFORM_REMIX_WORDS.noLinkTitle,
      message: PLATFORM_REMIX_WORDS.noLinkBody,
    });
    // Before anything is sold and before anyone is sent to sign up. The rail's button takes no
    // press on such a picture; the menu's row, which knows no picture, does.
    const remix = platformRemixFor({ item, media, bundle });
    if (!remix) {
      sayNoLink();
      return null;
    }
    const unlock = item.details?.unlock;
    if (!unlock) return null;
    if (!user) return remix.kind === 'paid-recipe' ? { kind: 'locked', priceUsdCents: null } : { kind: 'sign-in' };

    const recipe = postRecipeQuery(api, unlock, user.id);
    const cancelReads = () => queryClient.cancelQueries({ queryKey: recipe.queryKey });
    // A button is drawn for the picture under the finger, which a swipe can be ahead of the reel on:
    // the reel still being where it was at the press is no picture the reader has left.
    const settledOn = inViewRef.current?.media?.id;
    const stillInView = () => {
      const now = inViewRef.current;
      if (now?.id !== item.id) return false;
      if (now.media?.id === media?.id || now.media?.id === settledOn) return true;
      // Another picture of the post, whose link may be the same one.
      const read = queryClient.getQueryData<MarketplaceResourceDetailResponse>(recipe.queryKey)?.bundle ?? bundle;
      return sameRemix(
        platformRemixFor({ item, media, bundle: read }),
        platformRemixFor({ item, media: now.media, bundle: read }),
      );
    };

    return runRemixLinkPress(item.id, () => pressPlatformRemix({
      item,
      media,
      bundle,
      afterUnlock,
      claim: () => api.unlockFreeBundle(unlock.postId),
      readRecipe: async ({ fresh }) => {
        // A read already on its way left before what this one is to see, and would be joined.
        if (fresh) await cancelReads();
        return (await queryClient.fetchQuery(fresh ? { ...recipe, staleTime: 0 } : recipe)).bundle;
      },
      onRecipeTaken: async ({ justTaken }) => {
        // The page's first read, still out, left before the claim: its answer would be kept as
        // news, and say for a minute that the recipe is not theirs (review of #1209).
        await cancelReads();
        if (justTaken) announceRecipeUnlocked();
        // Not waited for: the caches know at once, and a page's own re-read, which this starts, is
        // the read the press joins next. Waited for, a dead connection held the button over a minute.
        void refreshUnlockedBundleCaches(queryClient, unlock).catch(() => undefined);
      },
    }).then((result) => {
      if (!stillInView()) return null;
      if (result.kind === 'open') {
        void askToLeaveForRemix(result);
        return null;
      }
      if (result.kind === 'gone') {
        sayNoLink();
        return null;
      }
      return result;
    }, (error: unknown) => {
      if (!stillInView()) return null;
      haptic.error();
      showErrorDialog(COULD_NOT_OPEN, error);
      return null;
    }));
  };
}
