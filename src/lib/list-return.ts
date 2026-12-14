import { useSyncExternalStore } from 'react';

import { readSupabaseAuthCookieUserId } from '@/lib/supabase-auth-cookie';

/*
 * Back or Forward to a list that "Load more" grew draws it as the reader left it: every page it
 * had loaded, at the place they had scrolled to (owner, 2026-12-14: Back from a post opened in
 * Studio's Post Library drew its first page under "Load more posts"; Unlocked recipes, Alerts, the
 * profile, a creator's page, Templates and Help & Support's Updates did the same).
 *
 * Leaving a page unmounts its list, so the pages loaded after the first lived only in React state,
 * and the browser puts an entry's scroll back at the popstate, before the list is drawn again, so
 * the place was cut short to the height of the page then. So each list keeps what it shows here
 * (`keepListPages`), its page notes where the reader is (`usePlaceOnReturn`), and a mount that Back
 * or Forward landed on gets both back.
 *
 * In memory: only a return within this document reads them, never a reload or another tab, which
 * open a list at its first page as before. Each is given back for ten minutes after it was kept, a
 * few lists at a time, and a list's pages only to the account they were asked for.
 */

export const LIST_RETURN_LIFETIME_MS = 10 * 60_000;
/** Lists kept at once: the one kept longest ago makes room for a new one. */
export const LIST_RETURN_MAX_LISTS = 8;
/** Places kept at once, one per address. */
export const LIST_RETURN_MAX_PLACES = 16;

/**
 * How long after Back or Forward the page it landed on may still mount its lists as a return: a
 * segment fetched again, a session checked first.
 */
export const LIST_RETURN_MOUNT_WINDOW_MS = 10_000;

const here = () => `${window.location.pathname}${window.location.search}`;

// The address the last Back or Forward landed on, and when, until the reader presses something or a
// key there. The module loads with the first list a document draws, which any return to a list
// follows, so this listener comes after Next's own, and the browser runs a window's popstate
// listeners in that order, capture or not: when Next can draw the entry at once (its render kept),
// React draws it inside Next's listener (an eager popstate transition), before this one has run.
// Such a render is told by the event it runs in (`window.event`, as React tells it); one that waits
// (a segment to fetch, a session to check) reads what this listener noted.
let lastReturn: { address: string; at: number } | null = null;
if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    lastReturn = { address: here(), at: Date.now() };
  });
  // The reader has taken the page over: a later mount at this address is a visit, not a return.
  const spend = () => { lastReturn = null; };
  window.addEventListener('pointerdown', spend, { capture: true });
  window.addEventListener('keydown', spend, { capture: true });
}

/** Whether a popstate is being handled now: a render inside it is React's eager popstate transition. */
function inPopstate(): boolean {
  // `window.event` is the event whose listener is running, the microtasks after it included, which
  // is where React draws a popstate's transition when it draws it at once.
  return typeof window !== 'undefined' && window.event?.type === 'popstate';
}

/** Whether the page mounting now is Back's or Forward's return to the address it landed on. */
export function isReturnMount(now: number = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  if (inPopstate()) return true;
  return lastReturn !== null && lastReturn.address === here() && now - lastReturn.at <= LIST_RETURN_MOUNT_WINDOW_MS;
}

/**
 * The page's own entries were traversed while it stayed (a preview's Back): no return for a later
 * mount at the same address to read.
 */
export function spendReturn(): void {
  lastReturn = null;
}

interface Place {
  scrollY: number;
  keptAt: number;
}

const places = new Map<string, Place>();

/** Notes how far the page at `address` is scrolled: the place a return to it puts back. */
export function rememberPlace(address: string, scrollY: number, now: number = Date.now()): void {
  places.delete(address);
  places.set(address, {
    // A scroll that is not a number (a window with none to report) keeps the top.
    scrollY: Number.isFinite(scrollY) ? Math.max(0, Math.round(scrollY)) : 0,
    keptAt: now,
  });
  while (places.size > LIST_RETURN_MAX_PLACES) places.delete(places.keys().next().value as string);
}

/**
 * Where to put the window back, for a page that Back or Forward has just brought back to the
 * address it was left at; null on the server and for every other mount (a link, a reload: those
 * open at the top). It only reads, so React may call it more than once for one mount.
 */
export function readReturnPlace(now: number = Date.now()): number | null {
  if (!isReturnMount()) return null;
  const place = places.get(here());
  return place && now - place.keptAt <= LIST_RETURN_LIFETIME_MS ? place.scrollY : null;
}

interface KeptPages {
  viewerId: string | null;
  pages: unknown;
  keptAt: number;
}

const lists = new Map<string, KeptPages>();

/** The account the session cookie names now: a hint, never proof, as search's kept pages read it. */
export function listReturnViewerHint(): string | null {
  try {
    return readSupabaseAuthCookieUserId();
  } catch {
    return null;
  }
}

/**
 * Keeps what the list `listKey` shows (its items and where its next page starts), asked for
 * `viewerId`'s account (null for a visitor's or for a list that is the same for everyone), in
 * place of what it kept before.
 */
export function keepListPages<T>(listKey: string, viewerId: string | null, pages: T, now: number = Date.now()): void {
  lists.delete(listKey);
  lists.set(listKey, { viewerId, pages, keptAt: now });
  while (lists.size > LIST_RETURN_MAX_LISTS) lists.delete(lists.keys().next().value as string);
}

/**
 * What the list kept, for a mount that Back or Forward landed on, asked for the same account
 * (`viewerId`, the session cookie's by default); null for every other mount. It only reads, as
 * `readReturnPlace` does.
 */
export function readReturnPages<T>(
  listKey: string,
  viewerId: string | null = listReturnViewerHint(),
  now: number = Date.now(),
): T | null {
  if (!isReturnMount()) return null;
  const kept = lists.get(listKey);
  if (!kept || kept.viewerId !== viewerId || now - kept.keptAt > LIST_RETURN_LIFETIME_MS) return null;
  return kept.pages as T;
}

// How many times this document forgot the lists it kept. A list on screen keeps what it shows again
// when it moves (`useKeptListForgets` in its keep effect's dependencies): its lists took the change
// in, as the profile's do when its owner archives a post there; only copies of lists gone are stale.
let keptListForgets = 0;
const forgetListeners = new Set<() => void>();

function subscribeToKeptListForgets(listener: () => void): () => void {
  forgetListeners.add(listener);
  return () => {
    forgetListeners.delete(listener);
  };
}

/** For a list's keep effect: moves each time kept lists are forgotten, so a list on screen keeps its pages again. */
export function useKeptListForgets(): number {
  return useSyncExternalStore(subscribeToKeptListForgets, () => keptListForgets, () => 0);
}

/**
 * Forgets every list kept for Back, its places left: the reader changed elsewhere what lists hold
 * (a post deleted, archived, restored or made private, a post unsaved, a creator blocked), and a
 * return, which keeps the pages after a list's first as they were, would draw the post as before
 * and go on from an offset the change moved (review of #1075). Each list is then read afresh.
 */
export function forgetKeptListPages(): void {
  lists.clear();
  keptListForgets += 1;
  forgetListeners.forEach((listener) => listener());
}

/** Forgets every kept list and place, and any return noted. */
export function forgetListReturns(): void {
  lists.clear();
  places.clear();
  lastReturn = null;
}

/**
 * A list's fresh first page with the later pages it held: the fresh page, then every held item
 * after the last one the fresh page also holds, leaving out those it holds (a row read again, a
 * row gone meanwhile). The fresh page alone when it is the whole list (`freshHasMore` false) or
 * holds none of what was held (the list has moved past joining).
 */
export function withLaterPages<T>(
  held: readonly T[],
  fresh: readonly T[],
  idOf: (item: T) => string,
  freshHasMore: boolean,
): T[] {
  if (!freshHasMore) return [...fresh];
  const freshIds = new Set(fresh.map(idOf));
  let lastReached = -1;
  held.forEach((item, index) => {
    if (freshIds.has(idOf(item))) lastReached = index;
  });
  if (lastReached < 0) return [...fresh];
  return [...fresh, ...held.slice(lastReached + 1).filter((item) => !freshIds.has(idOf(item)))];
}
