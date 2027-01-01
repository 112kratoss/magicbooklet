// Define React Native development globals for react-test-renderer.
(global as typeof globalThis & { __DEV__: boolean }).__DEV__ = true;
(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer, { act } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The gate as the root layout runs it: expo-updates and AppState are doubles,
 * the policy and the activity locks are the real ones. The server's
 * `criticalUpdate` decides whether a downloaded update earns the sheet
 * (audit 04-9); the manifest's `extra.critical` stays a second source.
 */

const updates = vi.hoisted(() => ({
  state: {
    isUpdatePending: false,
    isRestarting: false,
    downloadedUpdate: undefined as unknown,
  },
  reloadAsync: vi.fn(async () => undefined),
  checkForUpdateAsync: vi.fn(async (): Promise<{ isAvailable: boolean; manifest?: { id: string } }> => ({ isAvailable: false })),
  fetchUpdateAsync: vi.fn(async () => ({ isNew: false })),
}));

vi.mock('expo-updates', () => ({
  isEnabled: true,
  reloadAsync: updates.reloadAsync,
  checkForUpdateAsync: updates.checkForUpdateAsync,
  fetchUpdateAsync: updates.fetchUpdateAsync,
  useUpdates: () => updates.state,
}));

// The phone's storage, in memory: the update last restarted into (lib/ota-update-attempt.ts).
const stored = vi.hoisted(() => new Map<string, string>());
vi.mock('@react-native-async-storage/async-storage', () => ({
  default: {
    getItem: async (key: string) => stored.get(key) ?? null,
    setItem: async (key: string, value: string) => { stored.set(key, value); },
  },
}));

const appState = vi.hoisted(() => ({ current: 'active', handlers: new Set<(state: string) => void>() }));
const keyboard = vi.hoisted(() => ({ visible: false, hideHandlers: new Set<() => void>() }));

vi.mock('react-native', () => ({
  Keyboard: {
    isVisible: () => keyboard.visible,
    addListener: (_event: string, handler: () => void) => {
      keyboard.hideHandlers.add(handler);
      return { remove: () => keyboard.hideHandlers.delete(handler) };
    },
  },
  AppState: {
    get currentState() { return appState.current; },
    addEventListener: (_event: string, handler: (state: string) => void) => {
      appState.handlers.add(handler);
      return { remove: () => appState.handlers.delete(handler) };
    },
  },
}));

import { __resetActivityLocksForTest, acquireActivityLock } from '../lib/app-activity';
import { resetAppReloadClaim } from '../lib/app-reload-claim';
import { OTA_CHECK_MIN_INTERVAL_MS } from '../lib/ota-update-check';
import { useOtaUpdateGate, type OtaUpdateGate } from '../lib/use-ota-update-gate';
import type { MobileCriticalUpdate } from '../lib/types';

const RUNTIME = '02b8fe85566eac2e3f61a8ed82fa350c3ee03865';
const LEVER: MobileCriticalUpdate = {
  runtimeVersions: [RUNTIME, '4babc8b439ba5309615abbbe59baf79a23014d6c'],
  publishedAfter: '2026-10-15T07:40:00.000Z',
};

function downloaded({
  updateId = 'update-1',
  createdAt = '2026-10-15T08:00:00.000Z',
  runtimeVersion = RUNTIME,
  extra = {},
}: { updateId?: string; createdAt?: string; runtimeVersion?: string; extra?: Record<string, unknown> } = {}) {
  return {
    type: 'new',
    updateId,
    createdAt: new Date(createdAt),
    manifest: { id: updateId, createdAt, runtimeVersion, extra },
  };
}

function appVersion(criticalUpdate: MobileCriticalUpdate | null) {
  return {
    buildId: 'build-123',
    mobileCompatibility: {
      currentApiVersion: 1,
      minimumApiVersion: 1,
      minimumAppVersion: '0.0.5',
      supportedCatalogSchemaVersions: [1, 2, 3],
      unversionedClientsUseApiVersion: 1,
    },
    criticalUpdate,
  };
}

const api = vi.hoisted(() => ({ getAppVersion: vi.fn() }));
const probe = vi.hoisted(() => ({ gate: null as null | OtaUpdateGate }));

/** `atCalmPlace` off by default: the critical tests below hold wherever the person is. */
function GateProbe({ atCalmPlace = false, covered = false }: { atCalmPlace?: boolean; covered?: boolean }) {
  probe.gate = useOtaUpdateGate(api as never, { atCalmPlace, covered });
  return null;
}

const trees: renderer.ReactTestRenderer[] = [];

/** Lets the app-version answer land and the effects it wakes run. */
async function settle() {
  await act(async () => {
    for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
  });
}

async function mountGate(element: React.ReactElement = <GateProbe />) {
  await act(async () => {
    trees.push(renderer.create(element));
  });
  await settle();
  return trees.at(-1)!;
}

async function downloadFinishes(
  update: ReturnType<typeof downloaded>,
  tree: renderer.ReactTestRenderer,
  element: React.ReactElement = <GateProbe />,
) {
  updates.state = { isUpdatePending: true, isRestarting: false, downloadedUpdate: update };
  await act(async () => { tree.update(element); });
  await settle();
}

async function returnFromBackground() {
  await act(async () => {
    for (const handler of [...appState.handlers]) handler('background');
  });
  await act(async () => {
    for (const handler of [...appState.handlers]) handler('active');
  });
  await settle();
}

beforeEach(() => {
  vi.clearAllMocks();
  updates.state = { isUpdatePending: false, isRestarting: false, downloadedUpdate: undefined };
  probe.gate = null;
  appState.current = 'active';
  keyboard.visible = false;
  stored.clear();
  // An earlier test's reload keeps the runtime's one reload claim (lib/app-reload-claim.ts).
  resetAppReloadClaim();
});

afterEach(() => {
  act(() => {
    for (const tree of trees.splice(0)) tree.unmount();
  });
  appState.handlers.clear();
  keyboard.hideHandlers.clear();
  __resetActivityLocksForTest();
});

describe('the OTA gate’s critical decision', () => {
  it('asks the server once a download lands, and prompts when the server lists the update', async () => {
    api.getAppVersion.mockResolvedValue(appVersion(LEVER));
    const tree = await mountGate();
    // Nothing waiting: nothing to ask about.
    expect(api.getAppVersion).not.toHaveBeenCalled();

    await downloadFinishes(downloaded(), tree);

    expect(api.getAppVersion).toHaveBeenCalledTimes(1);
    expect(probe.gate?.promptVisible).toBe(true);
    // A prompt, never a reload under the person's eyes.
    expect(updates.reloadAsync).not.toHaveBeenCalled();
  });

  it('stays quiet for an update published before the instant', async () => {
    api.getAppVersion.mockResolvedValue(appVersion(LEVER));
    const tree = await mountGate();

    await downloadFinishes(downloaded({ createdAt: '2026-10-15T07:39:59.999Z' }), tree);

    expect(api.getAppVersion).toHaveBeenCalledTimes(1);
    expect(probe.gate?.promptVisible).toBe(false);
    expect(updates.reloadAsync).not.toHaveBeenCalled();
  });

  it('stays quiet for a runtime the server does not list', async () => {
    api.getAppVersion.mockResolvedValue(appVersion(LEVER));
    const tree = await mountGate();

    await downloadFinishes(downloaded({ runtimeVersion: 'another-binary' }), tree);

    expect(probe.gate?.promptVisible).toBe(false);
  });

  it('stays quiet when the server flags nothing, unless the manifest itself says critical', async () => {
    api.getAppVersion.mockResolvedValue(appVersion(null));
    const tree = await mountGate();

    await downloadFinishes(downloaded(), tree);
    expect(probe.gate?.promptVisible).toBe(false);

    await downloadFinishes(downloaded({ updateId: 'update-2', extra: { critical: true } }), tree);
    expect(probe.gate?.promptVisible).toBe(true);
    // Each update downloaded is asked about once.
    expect(api.getAppVersion).toHaveBeenCalledTimes(2);
  });

  it('asks again on the next return when the first question went unanswered', async () => {
    api.getAppVersion
      .mockRejectedValueOnce(new Error('Network request failed'))
      .mockResolvedValueOnce(appVersion(LEVER));
    const tree = await mountGate();

    await downloadFinishes(downloaded(), tree);
    expect(probe.gate?.promptVisible).toBe(false);

    await returnFromBackground();

    expect(api.getAppVersion).toHaveBeenCalledTimes(2);
    expect(probe.gate?.promptVisible).toBe(true);
  });

  it('never prompts while a generation holds the activity lock, and prompts once it ends', async () => {
    api.getAppVersion.mockResolvedValue(appVersion(LEVER));
    const release = acquireActivityLock('generation');
    const tree = await mountGate();

    await downloadFinishes(downloaded(), tree);
    expect(probe.gate?.promptVisible).toBe(false);

    await act(async () => { release(); });
    expect(probe.gate?.promptVisible).toBe(true);
  });

  it('does not ask again after Not now, and Restart now reloads', async () => {
    api.getAppVersion.mockResolvedValue(appVersion(LEVER));
    const tree = await mountGate();
    await downloadFinishes(downloaded(), tree);

    await act(async () => { probe.gate!.dismissPrompt(); });
    expect(probe.gate?.promptVisible).toBe(false);
    await returnFromBackground();
    expect(probe.gate?.promptVisible).toBe(false);
    // The answer is known; returning does not ask the server again.
    expect(api.getAppVersion).toHaveBeenCalledTimes(1);

    await act(async () => { probe.gate!.updateNow(); });
    expect(updates.reloadAsync).toHaveBeenCalledTimes(1);
  });

  // Fast Refresh, or an <Activity> shown again, runs every effect once more over kept state.
  it('asks once and still prompts after every effect runs again', async () => {
    api.getAppVersion.mockResolvedValue(appVersion(LEVER));
    updates.state = { isUpdatePending: true, isRestarting: false, downloadedUpdate: downloaded() };
    const inActivity = (mode: 'visible' | 'hidden') => <React.Activity mode={mode}><GateProbe /></React.Activity>;
    const tree = await mountGate(inActivity('visible'));
    expect(probe.gate?.promptVisible).toBe(true);

    await act(async () => { tree.update(inActivity('hidden')); });
    // Really hidden, so its AppState listener was removed.
    expect(appState.handlers.size).toBe(0);
    await act(async () => { tree.update(inActivity('visible')); });
    await settle();

    expect(api.getAppVersion).toHaveBeenCalledTimes(1);
    expect(appState.handlers.size).toBe(1);
    expect(probe.gate?.promptVisible).toBe(true);
  });
});

// Audit 2026-11-27, finding 2: a return asks the update server and fetches what it has.
describe('the OTA gate’s check on return', () => {
  const THRESHOLD = 30 * 60 * 1000;

  async function returnAfter(ms: number, clock: { now: number }) {
    await act(async () => {
      for (const handler of [...appState.handlers]) handler('background');
    });
    clock.now += ms;
    await act(async () => {
      for (const handler of [...appState.handlers]) handler('active');
    });
    await settle();
  }

  function fakeClock() {
    const clock = { now: Date.parse('2026-11-27T10:00:00.000Z') };
    vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
    return clock;
  }

  afterEach(() => { vi.restoreAllMocks(); });

  it('checks and fetches after a long absence, and applies the fetch only at the next long return', async () => {
    const clock = fakeClock();
    api.getAppVersion.mockResolvedValue(appVersion(null));
    updates.checkForUpdateAsync.mockResolvedValueOnce({ isAvailable: true });
    updates.fetchUpdateAsync.mockImplementationOnce(async () => {
      updates.state = { isUpdatePending: true, isRestarting: false, downloadedUpdate: downloaded() };
      return { isNew: true };
    });
    const tree = await mountGate();

    await returnAfter(THRESHOLD + 1, clock);
    expect(updates.checkForUpdateAsync).toHaveBeenCalledTimes(1);
    expect(updates.fetchUpdateAsync).toHaveBeenCalledTimes(1);

    await act(async () => { tree.update(<GateProbe />); });
    await settle();
    // Someone may have started typing since the return: no reload in the foreground.
    expect(updates.reloadAsync).not.toHaveBeenCalled();

    await returnAfter(THRESHOLD + 1, clock);
    expect(updates.reloadAsync).toHaveBeenCalledTimes(1);
  });

  it('checks on a return once the interval has passed since launch, never during a purchase', async () => {
    const clock = fakeClock();
    await mountGate();

    // expo-updates asked at launch.
    await returnAfter(OTA_CHECK_MIN_INTERVAL_MS - 1, clock);
    expect(updates.checkForUpdateAsync).not.toHaveBeenCalled();

    const release = acquireActivityLock('purchase');
    await returnAfter(1, clock);
    expect(updates.checkForUpdateAsync).not.toHaveBeenCalled();
    release();

    await returnAfter(1, clock);
    expect(updates.checkForUpdateAsync).toHaveBeenCalledTimes(1);
    await returnAfter(OTA_CHECK_MIN_INTERVAL_MS - 1, clock);
    expect(updates.checkForUpdateAsync).toHaveBeenCalledTimes(1);
  });

  it('swallows a failed check', async () => {
    const clock = fakeClock();
    updates.checkForUpdateAsync.mockRejectedValueOnce(new Error('offline'));
    await mountGate();

    await returnAfter(THRESHOLD + 1, clock);
    expect(updates.checkForUpdateAsync).toHaveBeenCalledTimes(1);
    expect(updates.reloadAsync).not.toHaveBeenCalled();
  });

  it('leaves an update that lands well after the return for the next one', async () => {
    const clock = fakeClock();
    api.getAppVersion.mockResolvedValue(appVersion(null));
    const tree = await mountGate();

    await returnAfter(THRESHOLD + 1, clock);
    clock.now += 60_000;
    await downloadFinishes(downloaded(), tree);
    expect(updates.reloadAsync).not.toHaveBeenCalled();
  });
});

// Owner, 2026-12-26: someone using the app is told an update is ready. Update restarts into it,
// Not now leaves it to the next cold start or long absence, as every update was left before.
describe('the OTA gate’s routine prompt', () => {
  // A new element each time: React skips a render handed the one it already has.
  const calm = () => <GateProbe atCalmPlace />;
  const THRESHOLD = 30 * 60 * 1000;

  beforeEach(() => { api.getAppVersion.mockResolvedValue(appVersion(null)); });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('asks as the download lands, and Update restarts the app', async () => {
    const tree = await mountGate(calm());
    expect(probe.gate?.promptVisible).toBe(false);

    await downloadFinishes(downloaded(), tree, calm());
    expect(probe.gate?.promptVisible).toBe(true);
    expect(probe.gate?.promptCritical).toBe(false);
    expect(updates.reloadAsync).not.toHaveBeenCalled();

    await act(async () => { probe.gate!.updateNow(); });
    expect(probe.gate?.promptVisible).toBe(false);
    expect(updates.reloadAsync).toHaveBeenCalledTimes(1);
  });

  it('does not ask again after Not now, and applies at the next long return', async () => {
    const clock = { now: Date.parse('2026-12-26T10:00:00.000Z') };
    vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
    const tree = await mountGate(calm());
    await downloadFinishes(downloaded(), tree, calm());

    await act(async () => { probe.gate!.dismissPrompt(); });
    await returnFromBackground();
    await act(async () => { tree.update(<GateProbe />); });
    await act(async () => { tree.update(calm()); });
    expect(probe.gate?.promptVisible).toBe(false);
    expect(updates.reloadAsync).not.toHaveBeenCalled();

    await act(async () => { for (const handler of [...appState.handlers]) handler('background'); });
    clock.now += THRESHOLD;
    await act(async () => { for (const handler of [...appState.handlers]) handler('active'); });
    expect(updates.reloadAsync).toHaveBeenCalledTimes(1);
  });

  it('waits on a creator or a composer, and asks once the person is back on a tab', async () => {
    const tree = await mountGate();
    await downloadFinishes(downloaded(), tree);
    expect(probe.gate?.promptVisible).toBe(false);

    await act(async () => { tree.update(calm()); });
    expect(probe.gate?.promptVisible).toBe(true);

    // A notification opened a post under it: off it, and back with the tabs.
    await act(async () => { tree.update(<GateProbe />); });
    expect(probe.gate?.promptVisible).toBe(false);

    // They started a render there, and it is still running when they are back.
    const release = acquireActivityLock('generation');
    await act(async () => { tree.update(calm()); });
    expect(probe.gate?.promptVisible).toBe(false);
    await act(async () => { release(); });
    expect(probe.gate?.promptVisible).toBe(true);
  });

  it('waits for the keyboard to go', async () => {
    keyboard.visible = true;
    const tree = await mountGate(calm());
    await downloadFinishes(downloaded(), tree, calm());
    expect(probe.gate?.promptVisible).toBe(false);

    keyboard.visible = false;
    await act(async () => { for (const handler of [...keyboard.hideHandlers]) handler(); });
    expect(probe.gate?.promptVisible).toBe(true);
  });

  it('asks, never restarts by itself, when work ends after a long return', async () => {
    const clock = { now: Date.parse('2026-12-26T10:00:00.000Z') };
    vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
    const release = acquireActivityLock('generation');
    const tree = await mountGate(calm());
    await downloadFinishes(downloaded(), tree, calm());

    await act(async () => { for (const handler of [...appState.handlers]) handler('background'); });
    clock.now += THRESHOLD + 1;
    await act(async () => { for (const handler of [...appState.handlers]) handler('active'); });
    expect(updates.reloadAsync).not.toHaveBeenCalled();

    // The render finishes in front of them.
    await act(async () => { release(); });
    expect(updates.reloadAsync).not.toHaveBeenCalled();
    expect(probe.gate?.promptVisible).toBe(true);
  });

  it('finds an update published while the app is open', async () => {
    vi.useFakeTimers();
    await mountGate(calm());
    expect(updates.checkForUpdateAsync).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(OTA_CHECK_MIN_INTERVAL_MS); });
    expect(updates.checkForUpdateAsync).toHaveBeenCalledTimes(1);

    // Not while the app is away.
    appState.current = 'background';
    await act(async () => { await vi.advanceTimersByTimeAsync(OTA_CHECK_MIN_INTERVAL_MS * 3); });
    expect(updates.checkForUpdateAsync).toHaveBeenCalledTimes(1);
  });

  // Review of #1211, finding 2.
  it('finds a critical fix published after Not now to a routine update, and asks about it', async () => {
    vi.useFakeTimers();
    const tree = await mountGate(calm());
    await downloadFinishes(downloaded(), tree, calm());
    // Nothing is fetched over the sheet: a restart would wait for the download.
    await act(async () => { await vi.advanceTimersByTimeAsync(OTA_CHECK_MIN_INTERVAL_MS); });
    expect(updates.checkForUpdateAsync).not.toHaveBeenCalled();
    await act(async () => { probe.gate!.dismissPrompt(); });

    api.getAppVersion.mockResolvedValue(appVersion(LEVER));
    updates.checkForUpdateAsync.mockResolvedValue({ isAvailable: true, manifest: { id: 'update-2' } });
    updates.fetchUpdateAsync.mockImplementationOnce(async () => {
      updates.state = { isUpdatePending: true, isRestarting: false, downloadedUpdate: downloaded({ updateId: 'update-2' }) };
      return { isNew: true };
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(OTA_CHECK_MIN_INTERVAL_MS); });
    expect(updates.fetchUpdateAsync).toHaveBeenCalledTimes(1);

    await act(async () => { tree.update(calm()); });
    await settle();
    expect(probe.gate?.promptVisible).toBe(true);
    expect(probe.gate?.promptCritical).toBe(true);
  });

  // Finding 3: under the first-open intro the hidden sheet took Android's Back as its Not now.
  it('holds a critical update while the intro covers the app, and asks as it leaves', async () => {
    const tree = await mountGate(<GateProbe covered />);
    await downloadFinishes(downloaded({ extra: { critical: true } }), tree, <GateProbe covered />);
    expect(probe.gate?.promptVisible).toBe(false);

    await act(async () => { tree.update(<GateProbe />); });
    expect(probe.gate?.promptVisible).toBe(true);
  });

  // Finding 4: a creator opens, its saved run resumes, and the sheet was already up.
  it('steps aside for work that starts under it, and Update never restarts through it', async () => {
    const tree = await mountGate(calm());
    await downloadFinishes(downloaded(), tree, calm());
    const { updateNow } = probe.gate!;

    let release!: () => void;
    await act(async () => { release = acquireActivityLock('generation'); });
    expect(probe.gate?.promptVisible).toBe(false);
    // A press already on its way as the sheet leaves.
    await act(async () => { updateNow(); });
    expect(updates.reloadAsync).not.toHaveBeenCalled();

    // Not an answer: they are asked once the work ends.
    await act(async () => { release(); });
    expect(probe.gate?.promptVisible).toBe(true);
  });

  // Finding 6: expo-updates offers an update that crashed at start again at every launch, and
  // never runs it.
  it('does not offer an update again that a restart did not start', async () => {
    let tree = await mountGate(calm());
    await downloadFinishes(downloaded(), tree, calm());
    await act(async () => { probe.gate!.updateNow(); });
    expect(updates.reloadAsync).toHaveBeenCalledTimes(1);

    // It crashed, and the app came back on the old bundle with the same update waiting.
    act(() => { tree.unmount(); });
    trees.splice(0);
    resetAppReloadClaim();
    tree = await mountGate(calm());
    expect(probe.gate?.promptVisible).toBe(false);
    await returnFromBackground();
    expect(probe.gate?.promptVisible).toBe(false);
    expect(updates.reloadAsync).toHaveBeenCalledTimes(1);

    // The next update is a new question.
    await downloadFinishes(downloaded({ updateId: 'update-2' }), tree, calm());
    expect(probe.gate?.promptVisible).toBe(true);
  });

  // Second look at #1211. expo-updates runs checks, downloads and restarts one at a time, so a
  // restart asked for behind a check waits for the network and lands on someone already at work.
  describe('and the check it shares a queue with', () => {
    async function comeBackAfter(ms: number, clock: { now: number }) {
      await act(async () => { for (const handler of [...appState.handlers]) handler('background'); });
      clock.now += ms;
      await act(async () => { for (const handler of [...appState.handlers]) handler('active'); });
      await settle();
    }

    function fakeClock() {
      const clock = { now: Date.parse('2026-12-26T10:00:00.000Z') };
      vi.spyOn(Date, 'now').mockImplementation(() => clock.now);
      return clock;
    }

    /** A check that answers only when told to. */
    function slowCheck() {
      let finish!: () => void;
      updates.checkForUpdateAsync.mockImplementationOnce(() => new Promise((resolve) => {
        finish = () => resolve({ isAvailable: false });
      }));
      return async () => {
        await act(async () => { finish(); });
        await settle();
      };
    }

    it('restarts at once on a long return, with no check ahead of it', async () => {
      const clock = fakeClock();
      const tree = await mountGate();
      await downloadFinishes(downloaded(), tree);

      await comeBackAfter(THRESHOLD + 1, clock);
      expect(updates.reloadAsync).toHaveBeenCalledTimes(1);
      expect(updates.checkForUpdateAsync).not.toHaveBeenCalled();
    });

    it('starts no check on a return that opens the sheet', async () => {
      const clock = fakeClock();
      keyboard.visible = true;
      const tree = await mountGate(calm());
      await downloadFinishes(downloaded(), tree, calm());
      expect(probe.gate?.promptVisible).toBe(false);

      // The keyboard went with the app.
      keyboard.visible = false;
      await comeBackAfter(OTA_CHECK_MIN_INTERVAL_MS + 1, clock);
      expect(probe.gate?.promptVisible).toBe(true);
      expect(updates.checkForUpdateAsync).not.toHaveBeenCalled();
    });

    it('asks only once a check under way has ended', async () => {
      const clock = fakeClock();
      const tree = await mountGate();
      await downloadFinishes(downloaded(), tree);
      const finishCheck = slowCheck();
      await comeBackAfter(OTA_CHECK_MIN_INTERVAL_MS + 1, clock);
      expect(updates.checkForUpdateAsync).toHaveBeenCalledTimes(1);

      await act(async () => { tree.update(calm()); });
      expect(probe.gate?.promptVisible).toBe(false);

      await finishCheck();
      expect(probe.gate?.promptVisible).toBe(true);
    });

    it('does not restart behind a check still under way at a long return, and asks instead', async () => {
      const clock = fakeClock();
      const tree = await mountGate(calm());
      const finishCheck = slowCheck();
      await comeBackAfter(OTA_CHECK_MIN_INTERVAL_MS + 1, clock);
      await downloadFinishes(downloaded(), tree, calm());

      await comeBackAfter(THRESHOLD + 1, clock);
      expect(updates.reloadAsync).not.toHaveBeenCalled();

      await finishCheck();
      expect(updates.reloadAsync).not.toHaveBeenCalled();
      expect(probe.gate?.promptVisible).toBe(true);
    });

    it('gives up a restart that work got ahead of, and takes the next chance', async () => {
      const clock = fakeClock();
      const tree = await mountGate(calm());
      await downloadFinishes(downloaded(), tree, calm());

      let release!: () => void;
      await act(async () => {
        probe.gate!.updateNow();
        release = acquireActivityLock('purchase');
      });
      await settle();
      expect(updates.reloadAsync).not.toHaveBeenCalled();

      await act(async () => { release(); });
      await comeBackAfter(THRESHOLD + 1, clock);
      expect(updates.reloadAsync).toHaveBeenCalledTimes(1);
    });
  });
});
