(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({ listPresets: vi.fn(), stored: new Map<string, string>() }));

vi.mock('@/lib/auth', () => ({ useAuth: () => ({ api: { listPresets: state.listPresets } }) }));
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: vi.fn(async (key: string) => state.stored.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => { state.stored.set(key, value); }),
  },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';

import mobileApiContract from '../../contracts/mobile-api-v1.json';
import { readShownStudioTemplates } from '../lib/preset-policy/preset-policy';
import {
  forgetShownStudioTemplatesForTests,
  isStudioTemplateShown,
  useShownStudioTemplates,
  type ShownStudioTemplates,
} from '../lib/shown-studio-templates';

const KEY = 'magicbooklet.studioTemplates.v1';

describe('which of the studio\'s templates are on', () => {
  let seen: ShownStudioTemplates[];
  let trees: renderer.ReactTestRenderer[];
  function Reader() {
    seen.push(useShownStudioTemplates());
    return null;
  }
  const flush = () => renderer.act(async () => { await new Promise((resolve) => { setTimeout(resolve, 0); }); });
  /** One launch of the app: nothing in memory, and whatever the last one stored. */
  async function launch() {
    forgetShownStudioTemplatesForTests();
    seen = [];
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await renderer.act(async () => {
      trees.push(renderer.create(<QueryClientProvider client={client}><Reader /></QueryClientProvider>));
    });
    await flush();
    await flush();
    return seen.at(-1);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    state.stored.clear();
    trees = [];
  });
  afterEach(() => renderer.act(() => trees.forEach((tree) => tree.unmount())));

  it('is what the server says, kept for the next launch', async () => {
    state.listPresets.mockResolvedValue({ presets: [], studioTemplates: ['in-the-hood'] });
    expect(await launch()).toEqual(['in-the-hood']);
    // Not known at first, and never "all of them" on the way.
    expect(seen[0]).toBeUndefined();
    expect(seen).not.toContain(null);
    expect(state.stored.get(KEY)).toBe('["in-the-hood"]');
    expect(AsyncStorage.setItem).toHaveBeenCalledTimes(1);
  });

  it('goes by the last answer while the next one is on its way, or cannot be had', async () => {
    state.stored.set(KEY, '["in-the-hood"]');
    state.listPresets.mockReturnValue(new Promise(() => undefined));
    expect(await launch()).toEqual(['in-the-hood']);
    state.listPresets.mockRejectedValue(new Error('offline'));
    expect(await launch()).toEqual(['in-the-hood']);
    // The server is there and could not read the switches.
    state.listPresets.mockResolvedValue({ presets: [] });
    expect(await launch()).toEqual(['in-the-hood']);
  });

  it('takes every template off when the server says none is on, and remembers that too', async () => {
    state.listPresets.mockResolvedValue({ presets: [], studioTemplates: [] });
    expect(await launch()).toEqual([]);
    state.listPresets.mockReturnValue(new Promise(() => undefined));
    expect(await launch()).toEqual([]);
  });

  it('shows them all when there has never been an answer to go by', async () => {
    state.listPresets.mockRejectedValue(new Error('offline'));
    expect(await launch()).toBeNull();
    state.listPresets.mockResolvedValue({ presets: [] });
    expect(await launch()).toBeNull();
    state.stored.set(KEY, 'not json');
    expect(await launch()).toBeNull();
  });

  // Review of PR 1239: a request that hangs is given up on after a minute, and Templates was empty for all of it.
  it('shows them all once a first answer has kept a phone waiting, and goes by it when it comes', async () => {
    let answer: (value: unknown) => void = () => undefined;
    state.listPresets.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      forgetShownStudioTemplatesForTests();
      seen = [];
      await renderer.act(async () => {
        trees.push(renderer.create(<QueryClientProvider client={new QueryClient()}><Reader /></QueryClientProvider>));
      });
      await renderer.act(async () => { await vi.advanceTimersByTimeAsync(2_900); });
      expect(seen.at(-1)).toBeUndefined();
      await renderer.act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(seen.at(-1)).toBeNull();
      await renderer.act(async () => {
        answer({ presets: [], studioTemplates: ['in-the-hood'] });
        await vi.advanceTimersByTimeAsync(10);
      });
      expect(seen.at(-1)).toEqual(['in-the-hood']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reads the server\'s answer as the contract gives it', () => {
    const { response, responseVariants } = mobileApiContract.endpoints.listPresets;
    expect(readShownStudioTemplates(response)).toEqual(['anime-studio', 'in-the-hood', 'manga-to-anime']);
    expect(readShownStudioTemplates(responseVariants.oneSwitchedOff)).toEqual(['anime-studio', 'manga-to-anime']);
    expect(readShownStudioTemplates(responseVariants.none)).toBeNull();
    for (const odd of [null, [], 'text', { studioTemplates: 'all' }]) expect(readShownStudioTemplates(odd)).toBeNull();
    expect(readShownStudioTemplates({ studioTemplates: ['a', 1, null] })).toEqual(['a']);
  });

  it('draws a card only for one that is on', () => {
    expect(isStudioTemplateShown(['a'], 'a')).toBe(true);
    expect(isStudioTemplateShown(['a'], 'b')).toBe(false);
    expect(isStudioTemplateShown(null, 'b')).toBe(true);
    expect(isStudioTemplateShown(undefined, 'a')).toBe(false);
  });
});
