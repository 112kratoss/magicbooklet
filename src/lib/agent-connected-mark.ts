/**
 * A note this browser keeps for itself that an agent was just allowed to act for the account: the
 * consent page writes it as the person presses Allow, and an open Layout Studio reads it when its
 * tab comes back to the front, or at once where the two pages are side by side. The grant itself is
 * made a moment later, when the agent exchanges its code, so a studio that is told "no agent" soon
 * after the note asks again (layout-studio-agent-follower.ts). So a studio that was opened before any agent was connected starts
 * to follow one without asking the server on every return, which would be a request from every
 * creator who has no agent. It holds a time and nothing else, and nothing trusts it: it only makes
 * the studio ask.
 */
export const AGENT_CONNECTED_KEY = 'magicbooklet:agent-connected-at';
/** A clock may be set back after the note; a note of a time further ahead than this is no note. */
const AHEAD_MS = 60_000;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function browserStore(): Store | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    // A browser that keeps nothing for this site.
    return null;
  }
}

export function markAgentConnected(now: number = Date.now(), store: Store | null = browserStore()): void {
  try {
    store?.setItem(AGENT_CONNECTED_KEY, String(now));
  } catch {
    // Full, or not allowed: a studio already open follows the agent from its next load.
  }
}

/** Whether an agent was allowed in this browser after `since`. */
export function agentConnectedAfter(since: number, store: Store | null = browserStore()): boolean {
  try {
    const at = Number(store?.getItem(AGENT_CONNECTED_KEY) ?? NaN);
    return Number.isFinite(at) && at > since && at <= Date.now() + AHEAD_MS;
  } catch {
    return false;
  }
}
