/**
 * Applies a downloaded OTA update, or asks about it, when the policy allows.
 *
 * expo-updates already downloads in the background and applies at the next cold
 * start. This hook exists to shorten that wait safely; it decides nothing
 * itself, it gathers the facts `decideUpdateAction` asks for and carries out
 * the answer. If it were deleted tomorrow the app would still receive every
 * update, just later.
 *
 * Whether an update is critical is the server's to say (`criticalUpdate` on
 * `/api/app-version`), asked once for each update downloaded, with the
 * manifest's own `extra.critical` as a second source.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Keyboard } from 'react-native';
import * as Updates from 'expo-updates';

import type { MagicbookletApiClient } from './api-client';
import { hasActiveWork, subscribeToActivity } from './app-activity';
import { claimAppReload, releaseAppReload } from './app-reload-claim';
import { decideUpdateActionNow, type DismissedPrompt, type UpdateDecision } from './app-update-policy';
import {
  IDLE_CLOCK,
  advanceBackgroundClock,
  isCriticalUpdate,
  isReturnFromBackground,
  type AppLifecycleState,
  type BackgroundClock,
} from './ota-update-gate';
import { readOtaUpdateAttempt, writeOtaUpdateAttempt } from './ota-update-attempt';
import { OTA_CHECK_TICK_MS, checkAndFetchUpdate, shouldCheckForUpdate } from './ota-update-check';
import type { MobileCriticalUpdate } from './types';

export type OtaUpdateGate = {
  /** True while the update sheet should be on screen. */
  promptVisible: boolean;
  /** The waiting update is flagged critical, which the sheet says. */
  promptCritical: boolean;
  /** Restart into the update now, from the sheet's button. */
  updateNow: () => void;
  /** Keep working. This update will not prompt again in this session. */
  dismissPrompt: () => void;
};

/** What the server said about one downloaded update. */
type ServerCriticalAnswer = { updateId: string; criticalUpdate: MobileCriticalUpdate | null };

export function useOtaUpdateGate(
  api: Pick<MagicbookletApiClient, 'getAppVersion'>,
  { atCalmPlace, covered }: {
    /** The person is on a screen where a routine update may ask (`isUpdatePromptPlace`), with nothing open over it. */
    atCalmPlace: boolean;
    /** Something above the sheet would hide it. */
    covered: boolean;
  },
): OtaUpdateGate {
  const { isUpdatePending: isDownloaded, isRestarting, downloadedUpdate } = Updates.useUpdates();
  // The update the last restart was for (lib/ota-update-attempt.ts); undefined until it is read.
  const [attemptedUpdateId, setAttemptedUpdateId] = useState<string | null | undefined>(undefined);
  const [prompting, setPrompting] = useState(false);
  const [serverAnswer, setServerAnswer] = useState<ServerCriticalAnswer | null>(null);
  const clockRef = useRef<BackgroundClock>(IDLE_CLOCK);
  const dismissedRef = useRef<DismissedPrompt>('none');
  const reloadingRef = useRef(false);
  // The update the server has been asked about, so each is asked about once.
  const askedUpdateIdRef = useRef<string | null>(null);
  // The checks after launch (lib/ota-update-check.ts): when the server was last asked, and whether
  // it is being asked now. expo-updates runs checks, downloads and restarts one at a time, so a
  // restart asked for behind a check would wait for the network and land on someone already at
  // work: the two are kept apart below, and the end of a check is a moment to decide.
  const lastCheckAtRef = useRef<number | null>(null);
  const checkingRef = useRef(false);
  const [checksEnded, setChecksEnded] = useState(0);

  useEffect(() => {
    let active = true;
    void readOtaUpdateAttempt().then((updateId) => {
      if (active) setAttemptedUpdateId(updateId);
    });
    return () => {
      active = false;
    };
  }, []);

  // A rollback directive has no id, and is never the server's to flag.
  const pendingUpdateId = isDownloaded && typeof downloadedUpdate?.updateId === 'string'
    ? downloadedUpdate.updateId
    : null;
  // An update the last restart was for and did not start is not one to ask about, or to restart
  // into again: expo-updates would only start the old bundle.
  const failedToStart = pendingUpdateId !== null && pendingUpdateId === attemptedUpdateId;
  const isUpdatePending = isDownloaded && attemptedUpdateId !== undefined && !failedToStart;
  const isCritical = isCriticalUpdate(
    downloadedUpdate,
    serverAnswer && serverAnswer.updateId === pendingUpdateId ? serverAnswer.criticalUpdate : null,
  );

  // Asked when the download lands, not at launch: the answer then speaks of the
  // update actually waiting, and the start-up version check never waits on it.
  const askServer = useCallback(() => {
    if (!Updates.isEnabled || !pendingUpdateId || askedUpdateIdRef.current === pendingUpdateId) return;
    const updateId = pendingUpdateId;
    askedUpdateIdRef.current = updateId;
    api.getAppVersion()
      .then((response) => setServerAnswer({ updateId, criticalUpdate: response.criticalUpdate ?? null }))
      .catch(() => {
        // Unanswered: the manifest's own flag still counts, and the next
        // return to the app asks again.
        if (askedUpdateIdRef.current === updateId) askedUpdateIdRef.current = null;
      });
  }, [api, pendingUpdateId]);

  const reload = useCallback(() => {
    // expo-updates is inert in Expo Go and the dev client, where reloadAsync
    // rejects rather than doing nothing — without this guard the only people
    // who would ever see this path fail are the developers working on it.
    if (!Updates.isEnabled || reloadingRef.current) return;
    // One reload at a time: a root remounted in this runtime may be reloading
    // it already (lib/root-remount-reload.ts), and the update then lands at
    // the next one.
    if (!claimAppReload()) return;
    reloadingRef.current = true;
    const noted = pendingUpdateId === null ? Promise.resolve() : writeOtaUpdateAttempt(pendingUpdateId);
    noted.then(() => {
      // A run or a purchase that began while the id was written is not cut through.
      if (hasActiveWork()) throw new Error('Work began before the restart');
      return Updates.reloadAsync();
    }).catch(() => {
      // A failed reload is not worth surfacing. The update stays pending and
      // lands at the next cold start, which is exactly where it would have
      // landed if this hook did not exist.
      reloadingRef.current = false;
      releaseAppReload();
    });
  }, [pendingUpdateId]);

  // The absence is told only as the app comes back. A decision made later, a render finishing in
  // front of someone who returned a minute ago, is about a person using the app: they are asked.
  const evaluate = useCallback((backgroundedForMs = 0): UpdateDecision => {
    if (!Updates.isEnabled || isRestarting || reloadingRef.current || checkingRef.current) return 'wait';

    const decision = decideUpdateActionNow({
      isUpdatePending,
      isCritical,
      backgroundedForMs,
      atCalmPlace: atCalmPlace && !Keyboard.isVisible(),
      isCovered: covered,
      dismissed: dismissedRef.current,
    });

    if (decision === 'apply-silently') reload();
    else if (decision === 'prompt') setPrompting(true);
    return decision;
  }, [atCalmPlace, covered, isCritical, isRestarting, isUpdatePending, reload]);

  // Asks the update server, never during a purchase, a run or an upload, nor under the sheet or
  // behind a restart, and at most once per interval. The gate decides on what it fetches as on any
  // download. Failures leave the cold start's check.
  const checkForUpdate = useCallback(() => {
    if (isRestarting || reloadingRef.current) return;
    const nowMs = Date.now();
    if (!shouldCheckForUpdate({
      enabled: Updates.isEnabled,
      asking: prompting,
      checking: checkingRef.current,
      hasActiveWork: hasActiveWork(),
      lastCheckAtMs: lastCheckAtRef.current,
      nowMs,
    })) return;
    checkingRef.current = true;
    lastCheckAtRef.current = nowMs;
    void checkAndFetchUpdate(Updates, pendingUpdateId).finally(() => {
      checkingRef.current = false;
      setChecksEnded((ended) => ended + 1);
    });
  }, [isRestarting, pendingUpdateId, prompting]);

  // The decision follows signals, not a timer: a return, a download or its
  // answer landing, a check ending, a screen or the keyboard leaving, the last
  // activity lock releasing. These are the moments where the answer can have
  // changed.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      const previous = clockRef.current;
      clockRef.current = advanceBackgroundClock(previous, next as AppLifecycleState, Date.now());
      if (isReturnFromBackground(previous, next as AppLifecycleState)) {
        askServer();
        if (evaluate(clockRef.current.backgroundedForMs) === 'wait') checkForUpdate();
      }
    });
    return () => subscription.remove();
  }, [askServer, checkForUpdate, evaluate]);

  // An update published while the app stays open. The first check is due one
  // interval after launch, where expo-updates has just made its own.
  useEffect(() => {
    lastCheckAtRef.current ??= Date.now();
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') checkForUpdate();
    }, OTA_CHECK_TICK_MS);
    return () => clearInterval(timer);
  }, [checkForUpdate]);

  // A download finishing: the server is asked about it, and its answer
  // arriving is another chance to decide.
  useEffect(() => {
    askServer();
  }, [askServer]);

  useEffect(() => {
    evaluate();
  }, [checksEnded, evaluate]);

  // A notification can open another screen under a sheet that is up. It steps
  // aside, and whether to ask is decided afresh once the person is back: they
  // may have started a render meanwhile.
  useEffect(() => {
    if (covered || (!atCalmPlace && !isCritical)) setPrompting(false);
  }, [atCalmPlace, covered, isCritical]);

  // Nobody is asked over a keyboard they are typing on.
  useEffect(() => {
    const subscription = Keyboard.addListener('keyboardDidHide', () => evaluate());
    return () => subscription.remove();
  }, [evaluate]);

  // The last activity lock releasing — a generation that vetoed the update a
  // minute ago has finished, and the user is now idle on a results screen. And
  // one taken under a sheet that is up, as a creator resumes its saved run: the
  // sheet goes, unanswered, and the release asks again.
  useEffect(() => subscribeToActivity((busy) => {
    if (busy) setPrompting(false);
    else evaluate();
  }), [evaluate]);

  const answer = useCallback(() => {
    dismissedRef.current = isCritical ? 'critical' : 'routine';
    setPrompting(false);
  }, [isCritical]);

  // Answered either way: a restart that fails leaves the update pending, and
  // asking again would only fail again.
  const updateNow = useCallback(() => {
    // Work began as the sheet was leaving: nothing restarts through it.
    if (hasActiveWork()) return;
    answer();
    reload();
  }, [answer, reload]);

  return {
    promptVisible: prompting,
    promptCritical: isCritical,
    updateNow,
    dismissPrompt: answer,
  };
}
