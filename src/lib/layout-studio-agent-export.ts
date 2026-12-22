// Makes the clips an agent asks for. The server has no renderer, so a request waits until a studio
// that holds the layout takes it: this one, when the follower hears of it
// (layout-studio-agent-follower.ts). It takes a request only for the very version it holds, stored,
// while the creator is not in the middle of something, and one at a time. The layout is held still
// from before the claim until the last frame, a second or two; the sending needs nothing of the
// studio, and the creator goes on while it lasts. What is being made, for whom, and Stop are over
// the view (LayoutAgentExportNotice). No React, no DOM.
import type { LayoutExportRequestNotice } from './layout-projects';
import { LAYOUT_EXPORT_REQUEST_LIMITS } from './layout-projects';
import type { LayoutExportRequestEnd, LayoutStudioApi } from './layout-studio-api';
import type { LayoutDeliver } from './layout-studio-deliver';
import { layoutExportIsDrawing, type LayoutAgentExportState, type LayoutStudioStore } from './layout-studio-store';
import { shotOf } from './layout-view-host';

/** How it ended, for the studio's one line. */
export type LayoutAgentExportOutcome = 'made' | 'stopped' | 'failed';

export interface LayoutAgentExportOptions {
  store: LayoutStudioStore;
  api: Pick<LayoutStudioApi, 'claimExportRequest' | 'finishExportRequest'>;
  deliver: Pick<LayoutDeliver, 'frames' | 'makeForAgent'>;
  /** Whether the creator is holding something or typing a value: not yet an edit, and lost if the layout is held. */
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

/** How long a request whose claim got no answer is left alone: each try holds the layout still. */
const CLAIM_AGAIN_MS = 15_000;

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

  const canTake = (request: LayoutExportRequestNotice): boolean => {
    const state = store.getState();
    return (
      working === null &&
      !over.has(request.id) &&
      state.loadState === 'ready' &&
      !state.readOnly &&
      state.layoutId !== null &&
      state.saveState === 'saved' &&
      state.docVersion === request.docVersion &&
      !layoutExportIsDrawing(state) &&
      deliver.frames() !== null &&
      shotOf({ doc: state.doc, sceneId: request.sceneId, shotId: request.shotId }) !== null &&
      !options.isBusy?.()
    );
  };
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

  return {
    async offer(request) {
      if (!canTake(request)) return;
      const stop = new AbortController();
      working = stop;
      const layoutId = store.getState().layoutId!;
      const shotName = shotOf({ doc: store.getState().doc, sceneId: request.sceneId, shotId: request.shotId })?.name ?? '';
      // Held before it is claimed: an edit made while the claim is on its way would leave this
      // studio with a request it can no longer draw.
      store.setState({ agentExport: { phase: 'taking', askedBy: null, shotName, done: 0, total: 0 } });
      let renewal: unknown = null;
      try {
        const claimed = await api.claimExportRequest(layoutId, request.id, token);
        if (!claimed.ok) {
          if (claimed.reason === 'over') over.add(request.id);
          store.setState({ agentExport: null });
          if (claimed.reason === 'failed') await pause(CLAIM_AGAIN_MS);
          return;
        }
        over.add(request.id);
        const { askedBy } = claimed;
        show({ phase: 'drawing', askedBy });
        renewal = setTimer(() => void api.claimExportRequest(layoutId, request.id, token), LAYOUT_EXPORT_REQUEST_LIMITS.renewSeconds * 1000);
        const made = await deliver.makeForAgent({
          sceneId: request.sceneId,
          shotId: request.shotId,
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
      // Nothing is drawn any more, so the notice goes with the press. While frames are being drawn
      // it stays until the last of them is, since the layout is held as long.
      if (store.getState().agentExport?.phase === 'storing') store.setState({ agentExport: null });
    },
  };
}
