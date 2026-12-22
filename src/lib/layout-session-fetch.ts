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
import { readBrowserSession } from './browser-session';

export type LayoutFetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface LayoutSessionFetch {
  fetch: LayoutFetch;
  /** The page's session changed: its token now, or null once there is none. */
  hold(accessToken: string | null): void;
}

const readAccessToken = async (): Promise<string | null> => (await readBrowserSession())?.access_token ?? null;

export function createLayoutSessionFetch(
  accessToken: string | null,
  {
    send = (input, init) => fetch(input, init),
    readToken = readAccessToken,
  }: { send?: LayoutFetch; readToken?: () => Promise<string | null> } = {},
): LayoutSessionFetch {
  let held = accessToken;
  const sendAs = (token: string | null, input: string, init?: RequestInit): Promise<Response> =>
    send(input, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), ...(token ? { Authorization: `Bearer ${token}` } : {}) } });

  return {
    hold(next) {
      held = next;
    },
    async fetch(input, init) {
      // No wait before the request where a token is held: what is sent from `pagehide` must be sent in it.
      const token = held ?? (held = await readToken());
      const response = await sendAs(token, input, init);
      if (response.status !== 401) return response;
      const fresh = await readToken();
      if (!fresh || fresh === token) return response;
      held = fresh;
      return sendAs(fresh, input, init);
    },
  };
}
