/**
 * A note this browser keeps for itself that an agent was just allowed to act for the account: the
 * consent page writes it as the person presses Allow, and an open Layout Studio reads it when its
 * tab comes back to the front. So a studio that was opened before any agent was connected starts
 * to follow one without asking the server on every return, which would be a request from every
 * creator who has no agent. It holds a time and nothing else, and nothing trusts it: it only makes
 * the studio ask.
 */
const KEY = 'magicbooklet:agent-connected-at';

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
    store?.setItem(KEY, String(now));
  } catch {
    // Full, or not allowed: a studio already open follows the agent from its next load.
  }
}

/** Whether an agent was allowed in this browser after `since`. */
export function agentConnectedAfter(since: number, store: Store | null = browserStore()): boolean {
  try {
    const at = Number(store?.getItem(KEY) ?? NaN);
    return Number.isFinite(at) && at > since;
  } catch {
    return false;
  }
}
