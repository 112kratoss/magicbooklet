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
 * (owner, 2026-12-27), asked of the server as a page loads and as its tab is come back to, not within
 * five minutes of an answer, and kept in this browser.
 * The pages whose server reads the amount as it draws them (the sign-in page, the creators, Home's
 * shelf) do not need it. The app's half is `ugc-mobile/lib/welcome-offer.ts`.
 */
const OPENING: WelcomeOffer = { credits: WELCOME_OFFER_OPENING_CREDITS };

let offer: WelcomeOffer | null = null;
// When the offer was answered, or last asked for in vain on this page: a failure is not kept in the
// browser, so the next page asks again.
let askedAt = 0;
let asking: Promise<void> | null = null;
const listeners = new Set<() => void>();

/** The answer kept in this browser, by this tab or another, with the time it was given. */
function readStored(): WelcomeOffer | null {
  try {
    const kept: unknown = JSON.parse(window.localStorage.getItem(WELCOME_OFFER_STORAGE_KEY) ?? 'null');
    const stored = readWelcomeOffer(kept);
    const at = (kept as { at?: unknown } | null)?.at;
    // A clock set back would otherwise hold an old answer until it caught up.
    if (stored && typeof at === 'number' && at <= Date.now()) askedAt = at;
    return stored;
  } catch {
    return null;
  }
}

function readKept(): WelcomeOffer {
  offer ??= readStored() ?? OPENING;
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

/** Asks the server for the amount, unless it answered this browser, or this page asked in vain, in the last five minutes. */
export function refreshWelcomeOffer(): Promise<void> {
  if (asking) return asking;
  readKept();
  if (Date.now() - askedAt < WELCOME_OFFER_STALE_MS) return Promise.resolve();
  const asked = Date.now();
  askedAt = asked;
  asking = (async () => {
    try {
      const response = await fetch(WELCOME_OFFER_PATH, { priority: 'low' });
      if (!response.ok) return;
      const next = readWelcomeOffer(await readJsonResponse<unknown>(response));
      // Another tab's answer since then is the newer one.
      if (next && askedAt === asked) keep(next);
    } catch {
      // Offline, or an answer that is not the route's: the bar keeps its figure.
    } finally {
      asking = null;
    }
  })();
  return asking;
}

/**
 * Whether this browser may still be promised the credits, by its own record on the root element:
 * the first render of a page drawn ahead of time says the server's promise. The session cookie's
 * mark there (`data-auth-hint`) does not count: it stays where the session turns out to be a
 * guest's or a dead one, and the bar then makes the promise.
 */
function mayAsk() {
  return document.documentElement.dataset.welcomePromise !== WELCOME_PROMISE_SPENT;
}

// Another tab's answer is this one's too. Storage cleared there withdraws nothing.
function onStorage(event: StorageEvent) {
  if (event.key !== WELCOME_OFFER_STORAGE_KEY) return;
  const stored = readStored();
  if (!stored) return;
  offer = stored;
  markRoot(stored);
  for (const listener of listeners) listener();
}

// The bar stays mounted from page to page, so a tab come back to is where an old figure is noticed.
function onVisibilityChange() {
  if (document.visibilityState === 'visible' && mayAsk()) void refreshWelcomeOffer();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibilityChange);
    // Another tab may have answered since the inline script marked the root, or while no bar was
    // here to listen: the drawn figure and the link's name are both the newest (review of #1216).
    offer = readStored() ?? readKept();
    markRoot(offer);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    window.removeEventListener('storage', onStorage);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}

const snapshot = () => readKept().credits;
const serverSnapshot = () => OPENING.credits;

/** The credits a signed-out visitor in this browser is promised, or null for no promise. */
export function useWelcomeOfferCredits(): number | null {
  const credits = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const promised = useWelcomePromise();
  useEffect(() => {
    if (promised && mayAsk()) void refreshWelcomeOffer();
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
