// Watches for an agent's changes to the open layout, while an agent could be making them.
//
// Each question is a request to the server, so it is asked only when the answer could matter: for
// an account an agent can act for (the page is told as it opens), about a layout that is stored,
// and not while the studio could do nothing with the answer (a newer version already waits for its
// creator, a clip is being drawn or stored). In front it asks every 3 s at first and after each
// change, every 15 s once two minutes have been quiet. Behind another tab it asks only while an
// agent is at work on this very layout, every 30 s until ten minutes after its last change: the
// person is then with their agent, which may ask for a clip that only an open studio can draw. A tab
// coming back to the front asks at once, and asks as well whether the agent still can, as one
// question every ten minutes does. An ended session stops the questions until the page has
// another or the tab is come back to. An account with no agent asks nothing, ever: a studio opened
// before one was connected learns of it from a note the consent page leaves in this browser. That
// note comes before the grant does, so for the ten minutes after it a "no" is asked about again, at
// the slow pace. What to do with a newer version is the save coordinator's, and a clip an agent
// waits for is layout-studio-agent-export.ts's. No React, no DOM.
import type { LayoutExportRequestNotice } from './layout-projects';
import type { LayoutStudioApi } from './layout-studio-api';
import type { LayoutSaveCoordinator } from './layout-studio-save-coordinator';
import { layoutExportIsDrawing, type LayoutStudioStore } from './layout-studio-store';

export const LAYOUT_FOLLOW_MS = 3_000;
export const LAYOUT_FOLLOW_QUIET_MS = 15_000;
/** How long nothing must happen before the questions thin out. */
export const LAYOUT_FOLLOW_QUIET_AFTER_MS = 120_000;
/** Behind another tab: how often, and for how long after an agent's last change to this layout. */
export const LAYOUT_FOLLOW_HIDDEN_MS = 30_000;
export const LAYOUT_FOLLOW_HIDDEN_FOR_MS = 600_000;
/** How often a question asks as well whether an agent still can: a grant can be taken back while the tab stays in front. */
export const LAYOUT_FOLLOW_RECHECK_MS = 600_000;
/**
 * How long after an agent was allowed the server may still say that none can. The grant is made
 * when the agent exchanges its code, after the person is back from the page that wrote the note.
 */
export const LAYOUT_FOLLOW_CONNECTING_FOR_MS = 600_000;

export interface LayoutAgentFollowerOptions {
  store: LayoutStudioStore;
  api: Pick<LayoutStudioApi, 'version'>;
  saves: Pick<LayoutSaveCoordinator, 'takeAgentChange'>;
  /** Whether an agent can act for the account, as the server read it when the page opened. */
  connected: boolean;
  isVisible: () => boolean;
  /** Told of a clip an agent waits for, of the version the server is at, each time an answer names one. */
  offerExport?: (request: LayoutExportRequestNotice) => void;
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
  /** The page was handed a session: questions an ended one had stopped begin again. */
  sessionChanged(): void;
  /** A page beside this one left the note that an agent was allowed. */
  agentAllowed(): void;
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
  /** The last change an agent made to the layout that is open, as far as an answer said so. */
  let agentWork: { layoutId: string; docVersion: number; at: number } | null = null;
  // Since when a new connection would be news: this studio, or the last question answered that no agent can.
  let unconnectedSince = now();
  // The next question asks as well whether an agent can still act: after the tab was away.
  let askWhetherConnected = false;
  /** When the server last said that an agent can act. */
  let confirmedAt = now();
  /** Since when no answer has said whether an agent can act, though it was asked. */
  let unreadSince: number | null = null;
  /** The session has ended: nothing is asked until the page has another or the tab is come back to. */
  let signedOut = false;
  /** A layout that is gone, or no longer this account's: the next save says so. */
  let gone: string | null = null;

  const cancel = (): void => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };
  /**
   * An agent was allowed in this browser that the server has not spoken of yet, or did not know a
   * moment ago. A server that cannot say is asked for ten minutes, and again when the tab is come back to.
   */
  const connecting = (): boolean => {
    if (connected || !options.connectedAfter) return false;
    const recently = now() - LAYOUT_FOLLOW_CONNECTING_FOR_MS;
    return options.connectedAfter(recently) || (options.connectedAfter(unconnectedSince) && (unreadSince === null || unreadSince > recently));
  };
  /** Behind another tab, an answer is worth asking for only while an agent is at work on this layout. */
  const agentAtWork = (): boolean =>
    agentWork !== null && agentWork.layoutId === store.getState().layoutId && now() - agentWork.at < LAYOUT_FOLLOW_HIDDEN_FOR_MS;
  const watching = (): boolean => running && !signedOut && (options.isVisible() || agentAtWork()) && (connected || connecting());
  const schedule = (): void => {
    cancel();
    if (!watching()) return;
    const quiet = !connected || now() - lastNews >= LAYOUT_FOLLOW_QUIET_AFTER_MS;
    timer = setTimer(() => {
      timer = null;
      void ask();
    }, !options.isVisible() ? LAYOUT_FOLLOW_HIDDEN_MS : quiet ? LAYOUT_FOLLOW_QUIET_MS : LAYOUT_FOLLOW_MS);
  };

  /** The layout to ask about, or null while no answer could be used. */
  const subject = (): string | null => {
    const state = store.getState();
    if (state.loadState !== 'ready' || state.readOnly || state.layoutId === null || state.layoutId === gone) return null;
    if (state.saveState === 'conflict' || state.saveState === 'saving' || state.saveProblem?.kind === 'missing') return null;
    // A clip that failed to be stored holds an agent's change back, and not the clips an agent asks for.
    return layoutExportIsDrawing(state) || state.deliver.storing === 'storing' ? null : state.layoutId;
  };

  const ask = async (): Promise<void> => {
    if (asking || !watching()) return;
    const id = subject();
    if (id === null) return schedule();
    asking = true;
    const askedAt = now();
    const withConnection = askWhetherConnected || !connected || askedAt - confirmedAt >= LAYOUT_FOLLOW_RECHECK_MS;
    try {
      const answer = await api.version(id, { agent: withConnection });
      if (!running) return;
      if (answer.ok && answer.agentConnected !== undefined) unreadSince = null;
      else if (withConnection) unreadSince ??= askedAt;
      if (answer.ok) {
        // Left out where the server could not read it: it is asked for again.
        if (answer.agentConnected !== undefined) {
          askWhetherConnected = false;
          connected = answer.agentConnected;
          if (connected) confirmedAt = askedAt;
          else unconnectedSince = askedAt;
        }
        if (answer.changedBy === 'agent' && (agentWork?.layoutId !== id || agentWork.docVersion !== answer.docVersion)) {
          // The server's time, and never later than now: a clock that runs behind it would make the change look new for hours.
          agentWork = { layoutId: id, docVersion: answer.docVersion, at: Math.min(answer.changedAt ?? now(), now()) };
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
        // After the change it was asked for is taken: a clip is drawn of the version it names.
        if (running && answer.exportRequest && store.getState().layoutId === id) options.offerExport?.(answer.exportRequest);
      } else if (answer.reason === 'missing') {
        gone = id;
      } else if (answer.reason === 'signedOut') {
        signedOut = true;
      } else {
        // The server or the network is having trouble: the slow pace until something is heard.
        lastNews = Math.min(lastNews, now() - LAYOUT_FOLLOW_QUIET_AFTER_MS);
      }
    } finally {
      asking = false;
      schedule();
    }
  };

  /** Asks now, for a reason to think that something has changed. */
  const look = (): void => {
    if (!options.isVisible()) return schedule();
    signedOut = false;
    unreadSince = null;
    if (!watching()) return;
    askWhetherConnected = true;
    lastNews = now();
    cancel();
    void ask();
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
    visibilityChanged: look,
    sessionChanged() {
      if (!signedOut) return;
      signedOut = false;
      look();
    },
    agentAllowed: look,
  };
}
