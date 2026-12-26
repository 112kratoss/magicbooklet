import { useEffect, useSyncExternalStore } from 'react';

import { readJsonResponse } from '@/lib/read-json-response';
import {
  WELCOME_OFFER_FIGURE_PROPERTY,
  WELCOME_OFFER_OFF,
  WELCOME_OFFER_STORAGE_KEY,
} from '@/lib/welcome-offer-restore';
import { useWelcomePromise } from '@/lib/welcome-promise';
import { WELCOME_PROMISE_SPENT } from '@/lib/welcome-promise-restore';
import {
  WELCOME_OFFER_OPENING_CREDITS,
  WELCOME_OFFER_PATH,
  WELCOME_OFFER_STALE_MS,
  readWelcomeOffer,
  type WelcomeOffer,
} from '../../ugc-mobile/lib/welcome-popup-policy/welcome-offer';

/**
 * How many credits the top bar promises a signed-out visitor: the welcome program's own amount
 * (owner, 2026-12-27), asked of the server at most once in five minutes and kept in this browser.
 * The pages whose server reads the amount as it draws them (the sign-in page, the creators, Home's
 * shelf) do not need it. The app's half is `ugc-mobile/lib/welcome-offer.ts`.
 */
const OPENING: WelcomeOffer = { credits: WELCOME_OFFER_OPENING_CREDITS };

let offer: WelcomeOffer | null = null;
// When the offer was answered, or last asked for in vain: a failure waits for the next look too.
let askedAt = 0;
let asking: Promise<void> | null = null;
const listeners = new Set<() => void>();

function readKept(): WelcomeOffer {
  if (offer) return offer;
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(WELCOME_OFFER_STORAGE_KEY) ?? 'null');
    offer = readWelcomeOffer(kept) ?? OPENING;
    const at = (kept as { at?: unknown } | null)?.at;
    // A clock set back would otherwise hold an old answer until it caught up.
    if (offer !== OPENING && typeof at === 'number' && at <= Date.now()) askedAt = at;
  } catch {
    offer = OPENING;
  }
  return offer;
}

function markRoot({ credits }: WelcomeOffer) {
  const root = document.documentElement;
  if (credits === null) {
    root.dataset.welcomeOffer = WELCOME_OFFER_OFF;
  } else {
    delete root.dataset.welcomeOffer;
    root.style.setProperty(WELCOME_OFFER_FIGURE_PROPERTY, `"${credits}"`);
  }
}

function keep(next: WelcomeOffer) {
  const changed = readKept().credits !== next.credits;
  offer = next;
  try {
    window.localStorage.setItem(WELCOME_OFFER_STORAGE_KEY, JSON.stringify({ credits: next.credits, at: askedAt }));
  } catch {
    // Storage refused: this page says the new figure, and the next one asks again.
  }
  markRoot(next);
  if (changed) for (const listener of listeners) listener();
}

/** Asks the server for the amount, unless this browser asked in the last five minutes. */
export function refreshWelcomeOffer(): Promise<void> {
  if (asking) return asking;
  readKept();
  if (Date.now() - askedAt < WELCOME_OFFER_STALE_MS) return Promise.resolve();
  askedAt = Date.now();
  asking = (async () => {
    try {
      const response = await fetch(WELCOME_OFFER_PATH, { priority: 'low' });
      if (!response.ok) return;
      const next = readWelcomeOffer(await readJsonResponse<unknown>(response));
      if (next) keep(next);
    } catch {
      // Offline, or an answer that is not the route's: the bar keeps its figure.
    } finally {
      asking = null;
    }
  })();
  return asking;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = () => readKept().credits;
const serverSnapshot = () => OPENING.credits;

/** The credits a signed-out visitor in this browser is promised, or null for no promise. */
export function useWelcomeOfferCredits(): number | null {
  const credits = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const promised = useWelcomePromise();
  useEffect(() => {
    // The first render of a page drawn ahead of time still says the server's promise: the root's
    // mark is this browser's own record, and one that has spent the promise asks nothing.
    if (!promised || document.documentElement.dataset.welcomePromise === WELCOME_PROMISE_SPENT) return;
    void refreshWelcomeOffer();
  }, [promised]);
  return promised ? credits : null;
}

/** For tests: a fresh page. */
export function resetWelcomeOfferForTests() {
  offer = null;
  askedAt = 0;
  asking = null;
  delete document.documentElement.dataset.welcomeOffer;
  document.documentElement.style.removeProperty(WELCOME_OFFER_FIGURE_PROPERTY);
  for (const listener of listeners) listener();
}
