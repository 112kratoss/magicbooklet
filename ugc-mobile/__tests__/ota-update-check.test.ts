import { describe, expect, it, vi } from 'vitest';

import {
  OTA_CHECK_MIN_INTERVAL_MS,
  checkAndFetchUpdate,
  shouldCheckForUpdate,
} from '../lib/ota-update-check';

const NOW = 10 * 60 * 60 * 1000;
const base = {
  enabled: true,
  isUpdatePending: false,
  checking: false,
  hasActiveWork: false,
  lastCheckAtMs: null,
  nowMs: NOW,
};

// Audit 2026-11-27, finding 2: nothing asked the update server after launch, so a fix reached a
// phone only at its next cold start. Since 2026-12-26 a return and the time spent in the app both ask.
describe('whether the app asks the update server', () => {
  it('asks when nothing waits and nothing is under way', () => {
    expect(shouldCheckForUpdate(base)).toBe(true);
  });

  it.each([
    ['in Expo Go or the dev client, where expo-updates is inert', { enabled: false }],
    ['while an update already waits', { isUpdatePending: true }],
    ['while a check is still running', { checking: true }],
    ['during a purchase, a generation or an upload', { hasActiveWork: true }],
    ['within the minimum interval of the last check', { lastCheckAtMs: NOW - OTA_CHECK_MIN_INTERVAL_MS + 1 }],
  ])('does not ask %s', (_name, overrides) => {
    expect(shouldCheckForUpdate({ ...base, ...overrides })).toBe(false);
  });

  it('asks again once the minimum interval has passed', () => {
    expect(shouldCheckForUpdate({ ...base, lastCheckAtMs: NOW - OTA_CHECK_MIN_INTERVAL_MS })).toBe(true);
  });
});

describe('checking and fetching', () => {
  it('fetches only when the server has a new update', async () => {
    const fetchUpdateAsync = vi.fn(async () => ({ isNew: true }));
    await expect(checkAndFetchUpdate({
      checkForUpdateAsync: async () => ({ isAvailable: true }),
      fetchUpdateAsync,
    })).resolves.toBe('fetched');
    expect(fetchUpdateAsync).toHaveBeenCalledTimes(1);

    const notCalled = vi.fn();
    await expect(checkAndFetchUpdate({
      checkForUpdateAsync: async () => ({ isAvailable: false }),
      fetchUpdateAsync: notCalled,
    })).resolves.toBe('none');
    expect(notCalled).not.toHaveBeenCalled();
  });

  it('swallows every failure', async () => {
    await expect(checkAndFetchUpdate({
      checkForUpdateAsync: async () => { throw new Error('offline'); },
      fetchUpdateAsync: vi.fn(),
    })).resolves.toBe('failed');
    await expect(checkAndFetchUpdate({
      checkForUpdateAsync: async () => ({ isAvailable: true }),
      fetchUpdateAsync: async () => { throw new Error('disk full'); },
    })).resolves.toBe('failed');
    await expect(checkAndFetchUpdate({
      checkForUpdateAsync: () => { throw new Error('sync throw'); },
      fetchUpdateAsync: vi.fn(),
    })).resolves.toBe('failed');
  });
});
