import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { Linking } from 'react-native';

import { useAuth } from '@/lib/auth';
import { showConfirmDialog, showErrorDialog, showMessageDialog } from '@/lib/dialog';
import { haptic } from '@/lib/haptics';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { pressPlatformRemix, type PlatformRemixPressResult } from '@/lib/platform-remix-press';
import { PLATFORM_REMIX_WORDS, type RemixLinkTarget } from '@/lib/platform-remix/platform-remix';
import { announceRecipeUnlocked } from '@/lib/recipe-unlocked-notice';
import type { ShowcaseMediaItem } from '@/lib/types';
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

/** What is left for the screen to do after a press: open the recipe's unlock, or lead to the link in the recipe. */
export type PlatformRemixNextStep = Extract<PlatformRemixPressResult, { kind: 'locked' | 'in-recipe' }>;

/**
 * A press on a post's remix link (`pressPlatformRemix`), with the app's side of it: the recipe's
 * read and claim, the caches, "Recipe unlocked", the question before leaving and what went wrong.
 * Answers what is left for the screen, or null.
 *
 * `inViewId` is the post the reader is on. The recipe takes a moment to read, and a question or an
 * error about a post they have since swiped from would be read as the next post's.
 */
export function usePlatformRemixPress(inViewId: string | null) {
  const { api, user } = useAuth();
  const queryClient = useQueryClient();
  const inViewRef = useRef<string | null>(null);
  useEffect(() => {
    inViewRef.current = inViewId;
    return () => {
      inViewRef.current = null;
    };
  }, [inViewId]);

  return async ({ item, media, afterUnlock = false }: {
    item: ImmersivePreviewItem;
    media: ShowcaseMediaItem | null;
    /** The recipe was unlocked just now: the item in hand was read before it. */
    afterUnlock?: boolean;
  }): Promise<PlatformRemixNextStep | null> => {
    const unlock = item.details?.unlock;
    if (!unlock) return null;
    const recipe = postRecipeQuery(api, unlock, user?.id ?? null);
    return pressPlatformRemix({
      item,
      media,
      takesFreeRecipe: !afterUnlock,
      claim: () => api.unlockFreeBundle(unlock.postId),
      readRecipe: async ({ fresh }) => (
        await queryClient.fetchQuery(fresh ? { ...recipe, staleTime: 0 } : recipe)
      ).bundle,
      onRecipeTaken: async ({ justTaken }) => {
        await refreshUnlockedBundleCaches(queryClient, unlock);
        if (justTaken) announceRecipeUnlocked();
      },
    }).then((result) => {
      if (inViewRef.current !== item.id) return null;
      if (result.kind === 'open') {
        void askToLeaveForRemix(result);
        return null;
      }
      if (result.kind === 'gone') {
        showMessageDialog({ title: PLATFORM_REMIX_WORDS.noLinkTitle, message: PLATFORM_REMIX_WORDS.noLinkBody });
        return null;
      }
      return result;
    }, (error: unknown) => {
      if (inViewRef.current !== item.id) return null;
      haptic.error();
      showErrorDialog(COULD_NOT_OPEN, error);
      return null;
    });
  };
}
