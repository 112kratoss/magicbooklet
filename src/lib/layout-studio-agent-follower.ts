// Watches for an agent's changes to the open layout, while an agent could be making them.
//
// Each question is a request to the server, so it is asked only when the answer could matter: for
// an account an agent can act for (the page is told as it opens), about a layout that is stored,
// in a tab that is in front, and not while the studio could do nothing with the answer (a newer
// version already waits for its creator, a clip is being drawn). Every 3 s at first and after each
// change, every 15 s once two minutes have been quiet. A tab coming back to the front asks at
// once, and asks as well whether the agent still can. An account with no agent asks nothing, ever:
// a studio opened before one was connected learns of it from a note the consent page leaves in
// this browser. What to do with a newer version is the save coordinator's. No React, no DOM.
import type { LayoutStudioApi } from './layout-studio-api';
import type { LayoutSaveCoordinator } from './layout-studio-save-coordinator';
import { layoutExportIsDrawing, type LayoutStudioStore } from './layout-studio-store';

export const LAYOUT_FOLLOW_MS = 3_000;
export const LAYOUT_FOLLOW_QUIET_MS = 15_000;
/** How long nothing must happen before the questions thin out. */
export const LAYOUT_FOLLOW_QUIET_AFTER_MS = 120_000;

export interface LayoutAgentFollowerOptions {
  store: LayoutStudioStore;
  api: Pick<LayoutStudioApi, 'version'>;
  saves: Pick<LayoutSaveCoordinator, 'takeAgentChange'>;
  /** Whether an agent can act for the account, as the server read it when the page opened. */
  connected: boolean;
  isVisible: () => boolean;
  /** Whether an agent was allowed in this browser after a time (`agent-connected-mark.ts`). */
  connectedAfter?: (since: number) => boolean;
  now?: () => number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
}

export interface LayoutAgentFollower {
  /** Starts watching, and gives back what stops it. */
  start(): () => void;
  /** The tab came to the front or went behind. */
  visibilityChanged(): void;
}

export function createLayoutAgentFollower(options: LayoutAgentFollowerOptions): LayoutAgentFollower {
  const { store, api, saves } = options;
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((run: () => void, ms: number) => setTimeout(run, ms));
  const clearTimer = options.clearTimer ?? ((timer: unknown) => clearTimeout(timer as ReturnType<typeof setTimeout>));

  let running = false;
  let connected = options.connected;
  let timer: unknown = null;
  let asking = false;
  let lastNews = now();
  /** The newest version of an agent's that was seen. */
  let seen = 0;
  // Since when a new connection would be news: this studio, or the last answer that said no agent can.
  let unconnectedSince = now();
  // The next question asks as well whether an agent can still act: after the tab was away.
  let askWhetherConnected = false;

  const cancel = (): void => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  const schedule = (): void => {
    cancel();
    if (!running || !connected || !options.isVisible()) return;
    const quiet = now() - lastNews >= LAYOUT_FOLLOW_QUIET_AFTER_MS;
    timer = setTimer(() => {
      timer = null;
      void ask();
    }, quiet ? LAYOUT_FOLLOW_QUIET_MS : LAYOUT_FOLLOW_MS);
  };

  /** The layout to ask about, or null while no answer could be used. */
  const subject = (): string | null => {
    const state = store.getState();
    if (state.loadState !== 'ready' || state.readOnly || state.layoutId === null) return null;
    if (state.saveState === 'conflict' || state.saveState === 'saving' || state.saveProblem?.kind === 'missing') return null;
    return layoutExportIsDrawing(state) ? null : state.layoutId;
  };

  const ask = async (): Promise<void> => {
    if (!running || !connected || asking || !options.isVisible()) return;
    const id = subject();
    if (id === null) return schedule();
    asking = true;
    const withConnection = askWhetherConnected;
    try {
      const answer = await api.version(id, { agent: withConnection });
      if (!running) return;
      if (answer.ok) {
        if (withConnection) askWhetherConnected = false;
        if (answer.agentConnected === false) {
          connected = false;
          unconnectedSince = now();
        }
        const state = store.getState();
        // Only an agent's change is followed. The creator's own, from another tab, waits for a
        // save made here to find it, as it did before there were agents.
        if (state.layoutId === id && answer.changedBy === 'agent' && answer.docVersion > state.docVersion) {
          // News once: a version that cannot be taken yet does not hold the questions at their fastest.
          if (answer.docVersion !== seen) lastNews = now();
          seen = answer.docVersion;
          await saves.takeAgentChange(answer.docVersion);
        }
      } else if (answer.reason === 'missing') {
        // Gone, or no longer this account's: the next save says so.
        connected = false;
        unconnectedSince = now();
      } else {
        // The server or the network is having trouble: the slow pace until something is heard.
        lastNews = Math.min(lastNews, now() - LAYOUT_FOLLOW_QUIET_AFTER_MS);
      }
    } finally {
      asking = false;
      schedule();
    }
  };

  return {
    start() {
      running = true;
      lastNews = now();
      schedule();
      return () => {
        running = false;
        cancel();
      };
    },
    visibilityChanged() {
      if (!options.isVisible()) return cancel();
      if (!running) return;
      if (!connected && !options.connectedAfter?.(unconnectedSince)) return;
      connected = true;
      askWhetherConnected = true;
      lastNews = now();
      cancel();
      void ask();
    },
  };
}
