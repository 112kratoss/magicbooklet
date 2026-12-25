// Makes the clips an agent asks for that the server does not (layout-server-clip.ts): a request
// nobody has taken waits for a studio that holds the layout, this one when the follower hears of it
// (layout-studio-agent-follower.ts). It takes a request only for the very version it holds, stored,
// while the creator is not in the middle of something, and one at a time. The claim holds nothing:
// it can take seconds, and what the creator begins meanwhile is waited for, or ends the request
// where it changed the layout. The layout is held still only while the frames are drawn; the
// sending needs nothing of the studio, and the creator goes on while it lasts. What is being made,
// for whom, and Stop are over the view (LayoutAgentExportNotice). No React, no DOM.
import type { LayoutExportFailure, LayoutExportRequestNotice } from './layout-projects';
import { LAYOUT_EXPORT_REQUEST_LIMITS } from './layout-projects';
import type { LayoutExportRequestEnd, LayoutStudioApi } from './layout-studio-api';
import type { LayoutDeliver } from './layout-studio-deliver';
import { agentClipIsDrawing, layoutExportIsDrawing, type LayoutAgentExportState, type LayoutStudioStore } from './layout-studio-store';
import { layoutClipPlace } from './layout-film-frames';

/** How it ended, for the studio's one line. */
export type LayoutAgentExportOutcome = 'made' | 'stopped' | 'failed';

export interface LayoutAgentExportOptions {
  store: LayoutStudioStore;
  api: Pick<LayoutStudioApi, 'claimExportRequest' | 'finishExportRequest'>;
  deliver: Pick<LayoutDeliver, 'frames' | 'makeForAgent'>;
  /** Whether the creator is holding something or typing: not yet an edit, and lost if the layout is held. */
  isBusy?: () => boolean;
  say: (outcome: LayoutAgentExportOutcome, askedBy: string | null) => void;
  makeToken?: () => string;
  pause?: (ms: number) => Promise<void>;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export interface LayoutAgentExport {
  /** A request the server says is open. Taken if it can be now; else the next question brings it again. */
  offer(request: LayoutExportRequestNotice): Promise<void>;
  /** The person's Stop. Heard up to the moment the clip is on record. */
  stop(): void;
}

/**
 * A claim that got no answer may have been taken all the same, and then the server names the
 * request to no studio while the lease lasts. So the studio that sent it asks again itself.
 */
const CLAIM_AGAIN_MS = 15_000;
const CLAIM_TRIES = 5;

/** How often a creator who is in the middle of something is looked at again, and for how long. */
const FREE_LOOK_MS = 250;
const FREE_WAIT_MS = LAYOUT_EXPORT_REQUEST_LIMITS.openSeconds * 1000;

/** How often the end of a request is said before it is left for the lease to end it. */
const FINISH_AGAIN_MS = [1_000, 4_000, 15_000] as const;

export function createLayoutAgentExport(options: LayoutAgentExportOptions): LayoutAgentExport {
  const { store, api, deliver } = options;
  const pause = options.pause ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const setTimer = options.setTimer ?? ((run: () => void, ms: number) => setInterval(run, ms));
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearInterval(timer as ReturnType<typeof setInterval>));
  // One for this studio: a request it took and lost touch with is still its own to take again.
  const token = (options.makeToken ?? (() => crypto.randomUUID()))();
  let working: AbortController | null = null;
  /** Requests this studio is done with. An answer sent before one ended can still name it. */
  const over = new Set<string>();

  /** Whether this studio still has the layout as the request names it, with nothing unsaved. */
  const isAsAsked = (request: LayoutExportRequestNotice): boolean => {
    const state = store.getState();
    return (
      state.loadState === 'ready' &&
      !state.readOnly &&
      state.saveState === 'saved' &&
      state.docVersion === request.docVersion &&
      state.doc !== null &&
      layoutClipPlace(state.doc, request.shotId)?.sceneId === request.sceneId
    );
  };
  // At work: a clip being drawn, the creator in the middle of something, or the assistant
  // answering a message of theirs, whose answer is a change to the version the clip would be of.
  const creatorIsFree = (): boolean => !layoutExportIsDrawing(store.getState()) && !store.getState().assistantBusy && !options.isBusy?.();
  const show = (patch: Partial<LayoutAgentExportState>): void => {
    const now = store.getState().agentExport;
    if (now) store.setState({ agentExport: { ...now, ...patch } });
  };
  const finish = async (layoutId: string, requestId: string, end: LayoutExportRequestEnd): Promise<boolean> => {
    for (let tries = 0; ; tries++) {
      const answer = await api.finishExportRequest(layoutId, requestId, token, end);
      if (answer !== 'failed') return answer === 'finished';
      const wait = FINISH_AGAIN_MS[tries];
      if (wait === undefined) return false;
      await pause(wait);
    }
  };

  /**
   * Waits, with the layout not held, until the creator has let go of what they are doing. Null
   * then, and in the same turn of the page, so nothing can begin before the hold does; or why
   * there will be no clip.
   */
  const whenFree = async (request: LayoutExportRequestNotice, layoutId: string, signal: AbortSignal, wait: () => void): Promise<LayoutExportFailure | null> => {
    for (let waited = 0; ; waited += FREE_LOOK_MS) {
      if (signal.aborted) return 'stopped';
      if (store.getState().layoutId !== layoutId || deliver.frames() === null) return 'editor_gone';
      if (!isAsAsked(request)) return 'layout_changed';
      if (creatorIsFree()) return null;
      if (waited >= FREE_WAIT_MS) return 'editor_busy';
      if (waited === 0) wait();
      await pause(FREE_LOOK_MS);
    }
  };

  return {
    async offer(request) {
      const { layoutId, doc } = store.getState();
      if (working || over.has(request.id) || layoutId === null || !isAsAsked(request) || !creatorIsFree() || deliver.frames() === null) return;
      const stop = new AbortController();
      working = stop;
      const { sceneId, shotId } = request;
      const claim = () => api.claimExportRequest(layoutId, request.id, token);
      let renewal: unknown = null;
      try {
        let claimed = await claim();
        for (let tries = 1; !claimed.ok && claimed.reason === 'failed' && tries < CLAIM_TRIES; tries++) {
          await pause(CLAIM_AGAIN_MS);
          if (store.getState().layoutId !== layoutId || !isAsAsked(request)) return;
          claimed = await claim();
        }
        if (!claimed.ok) {
          if (claimed.reason === 'over') over.add(request.id);
          return;
        }
        over.add(request.id);
        const { askedBy } = claimed;
        renewal = setTimer(() => void claim(), LAYOUT_EXPORT_REQUEST_LIMITS.renewSeconds * 1000);
        const film = doc ? (layoutClipPlace(doc, shotId)?.film ?? null) : null;
        // The view is told a shot that exists: a film's first, until its frames say which.
        const shown = film?.cuts[0]?.shotId ?? shotId;
        const shotName = film?.name ?? doc?.scenes.flatMap((scene) => scene.shots).find((shot) => shot.id === shotId)?.name ?? '';
        const begin = (phase: LayoutAgentExportState['phase']) =>
          store.setState({ agentExport: { phase, askedBy, sceneId, shotId: shown, ...(film ? { filmId: film.id } : null), shotName, done: 0, total: 0 } });
        const never = await whenFree(request, layoutId, stop.signal, () => begin('waiting'));
        if (never === null) begin('drawing');
        const made = never !== null
          ? ({ ok: false, reason: never } as const)
          : await deliver.makeForAgent({
              sceneId,
              shotId,
              docVersion: request.docVersion,
              signal: stop.signal,
              onProgress: (done, total) => show({ done, total }),
              onDrawn: () => show({ phase: 'storing' }),
            }).catch(() => ({ ok: false, reason: 'export_failed' }) as const);
        // Where there is no clip, the layout is let go before anything more is asked of the network.
        if (!made.ok) store.setState({ agentExport: null });
        const told = await finish(layoutId, request.id, made.ok ? { exportId: made.exportId } : { failure: made.reason });
        options.say(made.ok ? (told ? 'made' : 'failed') : made.reason === 'stopped' ? 'stopped' : 'failed', askedBy);
      } finally {
        if (renewal !== null) clearTimer(renewal);
        working = null;
        store.setState({ agentExport: null });
      }
    },
    stop() {
      working?.abort();
      // Nothing is being drawn, so the notice goes with the press. While frames are being drawn it
      // stays until the last of them is, since the layout is held as long.
      if (!agentClipIsDrawing(store.getState())) store.setState({ agentExport: null });
    },
  };
}
