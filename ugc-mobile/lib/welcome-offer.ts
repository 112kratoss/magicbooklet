import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import {
  WELCOME_OFFER_OPENING_CREDITS,
  readWelcomeOffer,
  type WelcomeOffer,
} from './welcome-popup-policy/welcome-offer';
import { useWelcomePromise } from './welcome-promise';

/**
 * How many credits the screens a signed-out visitor sees promise for signing
 * up: Home's "Sign in · 25 free credits", the rail's card beside a wide Home
 * and the sign-in page's "Join free and get 25 credits". The figure is the
 * server's (owner, 2026-12-27), so changing it needs no app update.
 *
 * `components/welcome-offer-refresh.tsx` asks for it. The last answer is kept
 * on the phone and its read is started at launch (nothing waits for it), so a
 * phone new to the app opens on `WELCOME_OFFER_OPENING_CREDITS`. The web's half is `src/lib/welcome-offer.ts`.
 */
export const WELCOME_OFFER_STORAGE_KEY = 'magicbooklet.welcome-offer.v1';

const OPENING: WelcomeOffer = { credits: WELCOME_OFFER_OPENING_CREDITS };

// Null until the stored answer has been read, or the server has given one.
let offer: WelcomeOffer | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

const snapshot = () => (offer ?? OPENING).credits;

function publish(next: WelcomeOffer) {
  const shown = snapshot();
  offer = next;
  if (snapshot() === shown) return;
  for (const listener of listeners) listener();
}

/** Reads the kept answer once. Started at launch from `app/_layout.tsx`; Home does not wait for it. */
export function loadWelcomeOffer(): Promise<void> {
  loading ??= (async () => {
    try {
      const kept = readWelcomeOffer(JSON.parse((await AsyncStorage.getItem(WELCOME_OFFER_STORAGE_KEY)) ?? 'null'));
      // An answer that arrived while the read was in flight is newer than the store.
      if (kept && offer === null) publish(kept);
    } catch {
      // Unreadable: the opening figure stands until the server answers.
    }
  })();
  return loading;
}

/** The server's answer: said from now on, and at the next launch. */
export async function keepWelcomeOffer(next: WelcomeOffer) {
  publish(next);
  try {
    await AsyncStorage.setItem(WELCOME_OFFER_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Not kept: said until the app closes, and asked for again at the next launch.
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * The credits a signed-out visitor here is promised, or null for no promise:
 * the program gives none, or an account has signed in on this phone
 * (`lib/welcome-promise.ts`).
 */
export function useWelcomeOfferCredits(): number | null {
  const promised = useWelcomePromise();
  const credits = useSyncExternalStore(subscribe, snapshot, snapshot);
  return promised ? credits : null;
}

/** For tests: a fresh launch. */
export function resetWelcomeOfferForTests() {
  offer = null;
  loading = null;
  for (const listener of listeners) listener();
}
