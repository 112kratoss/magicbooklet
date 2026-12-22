// Sends the layout routes' requests from the browser with the session's token. Those routes know
// the account by the `Authorization` header alone and read no cookie, so a request without it is
// answered 401 however signed in the page is.
//
// The token is the page's own, handed in from `useAuth` and handed in again when it changes, and it
// is used at once: a save sent as the page is left has no time to wait for a read of the session.
// A 401 is final only for a token read just now. A tab that slept past its token's hour asks
// before the page has heard of a new one, so the session is read (which refreshes one that has
// expired) and the request is sent once more. Nothing was done under the first: a 401 comes before
// any of the route's work.
//
// It is one account's: the one it is made for, or the first it sees where the page had none yet.
// Another account can sign in from another tab while a studio is open, and what is open is not
// theirs: a new layout would be stored as their own. Their session is as none here, however it
// arrives, so the request goes without a token and is refused.
import { readBrowserSession } from './browser-session';

export type LayoutFetch = (input: string, init?: RequestInit) => Promise<Response>;

/** What is read of a session: its token, and whose it is. */
export interface LayoutSession {
  access_token: string;
  user: { id: string };
}

export interface LayoutSessionFetch {
  fetch: LayoutFetch;
  /** The page's session changed: what it is now, or null once there is none. */
  hold(session: LayoutSession | null): void;
}

export function createLayoutSessionFetch(
  session: LayoutSession | null,
  {
    send = (input, init) => fetch(input, init),
    readSession = readBrowserSession,
  }: { send?: LayoutFetch; readSession?: () => Promise<LayoutSession | null> } = {},
): LayoutSessionFetch {
  let account: string | null = null;
  const tokenOf = (given: LayoutSession | null): string | null => {
    if (!given) return null;
    account ??= given.user.id;
    return given.user.id === account ? given.access_token : null;
  };
  let held = tokenOf(session);
  const sendAs = (token: string | null, input: string, init?: RequestInit): Promise<Response> =>
    send(input, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });

  return {
    hold(next) {
      held = tokenOf(next);
    },
    async fetch(input, init) {
      // No wait before the request where a token is held: what is sent from `pagehide` must be sent in it.
      const token = held ?? (held = tokenOf(await readSession()));
      const response = await sendAs(token, input, init);
      if (response.status !== 401) return response;
      const fresh = tokenOf(await readSession());
      if (!fresh || fresh === token) return response;
      held = fresh;
      return sendAs(fresh, input, init);
    },
  };
}
