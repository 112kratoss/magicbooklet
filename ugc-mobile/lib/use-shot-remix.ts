import { useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking } from 'react-native';

import { useAuth } from '@/lib/auth';
import { showConfirmDialog, showErrorDialog, showMessageDialog } from '@/lib/dialog';
import { env } from '@/lib/env';
import { haptic } from '@/lib/haptics';
import type { ImmersivePreviewItem } from '@/lib/immersive-preview-view-model';
import { immersiveItemForCreation } from '@/lib/post-creations';
import { announceRecipeUnlocked } from '@/lib/recipe-unlocked-notice';
import { launchShowcaseRemix, showcaseRemixCreateHref, startShowcaseRemix } from '@/lib/remix-start';
import { openSignUpSheet } from '@/lib/join-navigation';
import type { ShowcaseMediaItem } from '@/lib/types';
import { refreshUnlockedBundleCaches } from '@/lib/unlock-cache';
import {
  getNativeRemixCreateHref,
  getRemixSourceContext,
  REMIX_NEEDS_WEB_BODY,
  REMIX_NEEDS_WEB_TITLE,
} from '@/lib/viewer-actions';

/**
 * Remix of one shot of a project (owner, 2026-12-23), as the reel starts any other: the creator
 * opens at once on that shot's creation, and the start's answer carries it on. A free recipe is
 * taken on the way. The creator of a project their own read brought (a private one among them)
 * makes the shot again from their own creation. `onStarted` is told of one the server started.
 */
export function useShotRemix(returnTo: string, onStarted?: () => void) {
  const { api, user } = useAuth();
  const queryClient = useQueryClient();
  const [startingId, setStartingId] = useState<string | null>(null);

  const remixShot = (project: ImmersivePreviewItem, shot: ShowcaseMediaItem) => {
    const item = immersiveItemForCreation(project, shot);
    const postId = project.showcasePostId;
    if (!item.generationId || !postId) return;
    if (!user) {
      openSignUpSheet(router, returnTo);
      return;
    }
    const createHref = () => getNativeRemixCreateHref({
      generationId: item.sourceType === 'showcase' ? null : item.generationId,
      recreateTool: item.recreateTool,
      prompt: item.recreatePrompt,
      context: getRemixSourceContext(item),
    }) ?? `/create/${item.recreateTool}`;
    if (item.sourceType !== 'showcase') {
      router.push(createHref() as never);
      return;
    }

    const unlock = item.details?.unlock ?? null;
    const launch = launchShowcaseRemix({ api, item, navigate: (href) => router.push(href as never) });
    const start = async () => {
      const started = await startShowcaseRemix({
        api,
        postId,
        generationId: item.generationId,
        claimFreeUnlock: item.remixAccess === 'free-unlock',
        onSourceReadable: launch.sourceReadable,
      });
      if (started.kind === 'unlock-required') {
        void launch.close();
        showMessageDialog({
          title: 'Unlock needed',
          message: 'The creator has put this remix behind a recipe. Open the project’s details to get it.',
        });
        return;
      }
      if (started.claimedFreeUnlock && unlock) {
        void refreshUnlockedBundleCaches(queryClient, unlock);
        announceRecipeUnlocked();
      }
      onStarted?.();
      const href = showcaseRemixCreateHref(item, started.response);
      if (!href && started.response.redirectTo) {
        void launch.close();
        const webUrl = `${env.siteUrl}${started.response.redirectTo}`;
        void showConfirmDialog({
          title: REMIX_NEEDS_WEB_TITLE, message: REMIX_NEEDS_WEB_BODY, cancelLabel: 'Not now', confirmLabel: 'Open web',
        }).then((openWeb) => {
          if (openWeb) void Linking.openURL(webUrl);
        });
        return;
      }
      launch.land(href ?? createHref());
    };
    setStartingId(shot.id);
    // `.catch` and `.finally` rather than try…finally, which React Compiler cannot compile.
    void start()
      .catch((error) => {
        void launch.close();
        haptic.error();
        showErrorDialog('Could not start remix', error);
      })
      .finally(() => setStartingId(null));
  };

  return { remixShot, startingId };
}
