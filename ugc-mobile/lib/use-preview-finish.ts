import { useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';

import { showActionSheet } from '@/lib/action-sheet';
import { invalidateActiveGenerations } from '@/lib/active-generations';
import { useAuth } from '@/lib/auth';
import { showErrorDialog, showMessageDialog } from '@/lib/dialog';
import { isAmbiguousGenerationStartFailure } from '@/lib/generation-attempts';
import { haptic } from '@/lib/haptics';
import {
  previewFinishBody,
  SEEDANCE_PREVIEW_WORDS,
  seedanceFinishOptionLabel,
  seedancePreviewClosesInLabel,
  type SeedancePreviewFinishOption,
} from '@/lib/seedance-preview/seedance-preview';

/** The offer's prices, or the start of the one they picked. */
export type PreviewFinishWait = 'price' | 'start';

/**
 * "Make final" on a preview (`lib/seedance-preview/`), from a creation's menu and from a template's
 * scene: the offer's prices load, then the person picks one of its resolutions in the app's action
 * sheet. Each choice keeps its key until the server has answered for certain, so pressing it again
 * after a lost answer replays the same start and cannot charge for a second finish.
 * (No try…finally: React Compiler skips the whole hook for it.)
 */
export function usePreviewFinish({ onPending, onStarted }: {
  /** What the person is waiting on the server for, and null once it has answered. */
  onPending?: (waitingFor: PreviewFinishWait | null) => void;
  /** A finish has started, after the person was told so. */
  onStarted?: () => Promise<void> | void;
}) {
  const { api, identityUserId, updateCredits } = useAuth();
  const queryClient = useQueryClient();
  const finishingRef = useRef(false);
  const keysRef = useRef(new Map<string, string>());

  const start = async (generationId: string, option: SeedancePreviewFinishOption) => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    const keyName = `${generationId}:${option.resolution}`;
    const key = keysRef.current.get(keyName)
      ?? `finish:${Date.now().toString(36)}:${Math.random().toString(36).slice(2)}`;
    keysRef.current.set(keyName, key);
    onPending?.('start');
    const failure = await api.startSeedancePreviewFinish(
      generationId,
      { resolution: option.resolution, expectedCostCredits: option.costCredits },
      key,
    ).then((started) => {
      // The hold moved the balance, and the tab bar's ring counts the new run, as after any start.
      if (typeof started?.remainingCredits === 'number') updateCredits(started.remainingCredits);
      invalidateActiveGenerations(queryClient, identityUserId);
      return null;
    }, (error: unknown) => ({ error }));
    onPending?.(null);
    finishingRef.current = false;
    if (!failure) {
      keysRef.current.delete(keyName);
      haptic.success();
      showMessageDialog({ title: SEEDANCE_PREVIEW_WORDS.finishHeading, message: SEEDANCE_PREVIEW_WORDS.started });
      await onStarted?.();
      return;
    }
    haptic.error();
    if (isAmbiguousGenerationStartFailure(failure.error)) {
      showMessageDialog({ title: SEEDANCE_PREVIEW_WORDS.finishHeading, message: SEEDANCE_PREVIEW_WORDS.unconfirmed });
      return;
    }
    // A refusal is final for this key: the next press asks again with a new one.
    keysRef.current.delete(keyName);
    showErrorDialog(SEEDANCE_PREVIEW_WORDS.startFailed, failure.error);
  };

  return async (generationId: string, model: string | null | undefined) => {
    if (finishingRef.current) return;
    onPending?.('price');
    const offer = await api.getSeedancePreviewFinish(generationId).catch((error: unknown) => {
      haptic.error();
      showErrorDialog(SEEDANCE_PREVIEW_WORDS.loadFailed, error);
      return null;
    });
    onPending?.(null);
    if (!offer) return;
    if (offer.state !== 'open' || offer.options.length === 0) {
      showMessageDialog({
        title: SEEDANCE_PREVIEW_WORDS.finishHeading,
        message: offer.state === 'not-ready' ? SEEDANCE_PREVIEW_WORDS.notReady : SEEDANCE_PREVIEW_WORDS.closed,
      });
      return;
    }
    const closesAt = offer.closesAt ? Date.parse(offer.closesAt) : Number.NaN;
    const closesIn = Number.isFinite(closesAt) ? seedancePreviewClosesInLabel(closesAt) : null;
    const body = previewFinishBody(model);
    showActionSheet({
      title: SEEDANCE_PREVIEW_WORDS.finishHeading,
      message: closesIn ? `${body} ${closesIn}.` : body,
      actions: offer.options.map((option) => ({
        label: seedanceFinishOptionLabel(option),
        onPress: () => void start(generationId, option),
      })),
    });
  };
}
