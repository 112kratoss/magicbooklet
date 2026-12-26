import { readFileSync } from 'node:fs';
import path from 'node:path';

import { QueryClient, QueryClientProvider, focusManager } from '@tanstack/react-query';
import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const storage = vi.hoisted(() => ({ values: new Map<string, string>(), throwWrites: false }));
const auth = vi.hoisted(() => ({
  user: null as { id: string } | null,
  isLoading: false,
  api: { getWelcomeOffer: vi.fn() },
}));

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => storage.values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (storage.throwWrites) throw new Error('native module missing');
      storage.values.set(key, value);
      return Promise.resolve();
    },
  },
}));
vi.mock('@/lib/auth', () => ({ useAuth: () => auth }));

import { WelcomeOfferRefresh } from '../components/welcome-offer-refresh';
import {
  keepWelcomeOffer,
  loadWelcomeOffer,
  resetWelcomeOfferForTests,
  useWelcomeOfferCredits,
  WELCOME_OFFER_STORAGE_KEY,
} from '../lib/welcome-offer';
import { WELCOME_OFFER_STALE_MS } from '../lib/welcome-popup-policy/welcome-offer';
import { endWelcomePromise, resetWelcomePromiseForTests } from '../lib/welcome-promise';

// Owner, 2026-12-27: the "25 credits" texts follow the server's amount, so changing it needs no
// app update.

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const trees: renderer.ReactTestRenderer[] = [];

function Reader() {
  return React.createElement('credits', { value: useWelcomeOfferCredits() });
}

/** The root layout's asker, and a screen that promises the credits. */
async function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  let tree!: renderer.ReactTestRenderer;
  await act(async () => {
    tree = renderer.create(React.createElement(
      QueryClientProvider, { client },
      React.createElement(WelcomeOfferRefresh), React.createElement(Reader),
    ));
    await settle();
    await settle();
  });
  trees.push(tree);
  return () => tree.root.findByType('credits' as never).props.value as number | null;
}

beforeEach(() => {
  storage.values.clear();
  storage.throwWrites = false;
  auth.user = null;
  auth.isLoading = false;
  auth.api.getWelcomeOffer.mockReset().mockResolvedValue({ credits: 60 });
  resetWelcomePromiseForTests();
  resetWelcomeOfferForTests();
});
afterEach(() => {
  act(() => { for (const tree of trees.splice(0)) tree.unmount(); });
});

describe('the credits a signed-out visitor is promised', () => {
  it('are the server’s, kept on the phone for the next launch', async () => {
    const credits = await mount();
    expect(credits()).toBe(60);
    expect(JSON.parse(storage.values.get(WELCOME_OFFER_STORAGE_KEY)!)).toEqual({ credits: 60 });

    // The next launch, offline.
    resetWelcomeOfferForTests();
    auth.api.getWelcomeOffer.mockRejectedValue(new Error('offline'));
    await loadWelcomeOffer();
    expect((await mount())()).toBe(60);
  });

  it('open on 25 on a phone new to the app that cannot reach the server', async () => {
    auth.api.getWelcomeOffer.mockRejectedValue(new Error('offline'));
    await loadWelcomeOffer();
    expect((await mount())()).toBe(25);
  });

  it('are no promise while the program gives none', async () => {
    auth.api.getWelcomeOffer.mockResolvedValue({ credits: null });
    expect((await mount())()).toBeNull();
  });

  it('stay as they were on an answer the app cannot read', async () => {
    storage.values.set(WELCOME_OFFER_STORAGE_KEY, '{"credits":40}');
    await loadWelcomeOffer();
    auth.api.getWelcomeOffer.mockResolvedValue({ success: true });
    expect((await mount())()).toBe(40);
  });

  it('are the answer’s, not an older copy read after it', async () => {
    storage.values.set(WELCOME_OFFER_STORAGE_KEY, '{"credits":40}');
    const reading = loadWelcomeOffer();
    void keepWelcomeOffer({ credits: 60 });
    await reading;
    auth.isLoading = true;
    expect((await mount())()).toBe(60);
  });

  it('are said even where the phone cannot keep them', async () => {
    storage.throwWrites = true;
    expect((await mount())()).toBe(60);
  });

  it('are asked for again when the app comes back after five minutes, and not sooner', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const comeBack = () => act(async () => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await settle();
    });
    try {
      const credits = await mount();
      auth.api.getWelcomeOffer.mockResolvedValue({ credits: null });

      vi.setSystemTime(Date.now() + WELCOME_OFFER_STALE_MS - 1_000);
      await comeBack();
      expect(auth.api.getWelcomeOffer).toHaveBeenCalledTimes(1);
      expect(credits()).toBe(60);

      vi.setSystemTime(Date.now() + 2_000);
      await comeBack();
      expect(auth.api.getWelcomeOffer).toHaveBeenCalledTimes(2);
      expect(credits()).toBeNull();
    } finally {
      focusManager.setFocused(undefined);
      vi.useRealTimers();
    }
  });

  it('are read and asked for by the root layout', () => {
    const layout = readFileSync(path.join(__dirname, '../app/_layout.tsx'), 'utf8');
    expect(layout).toMatch(/^void loadWelcomeOffer\(\);$/m);
    expect(layout).toMatch(/^\s+<WelcomeOfferRefresh \/>$/m);
  });

  it.each([
    ['once an account has signed in on this phone', () => endWelcomePromise(), null],
    ['before the session is known', () => { auth.isLoading = true; }, 25],
    ['while an account is signed in', () => { auth.user = { id: 'user-1' }; }, 25],
  ])('are not asked for %s', async (_when, arrange, shown) => {
    arrange();
    expect((await mount())()).toBe(shown);
    expect(auth.api.getWelcomeOffer).not.toHaveBeenCalled();
  });
});
