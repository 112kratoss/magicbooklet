import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => {
  const values = new Map<string, string>();
  return {
    values,
    getItem: vi.fn(async (key: string) => values.get(key) ?? null),
    setItem: vi.fn(async (key: string, value: string) => {
      values.set(key, value);
    }),
  };
});

vi.mock('@react-native-async-storage/async-storage', () => ({ default: storage }));

import {
  hydrateEnhanceWriterChoice,
  resetEnhanceWriterChoiceForTests,
  setEnhanceWriterChoice,
} from '../lib/enhance-writer-choice';

const STORAGE_KEY = 'enhance-writer-v1';

describe('the Enhance writer kept on the device', () => {
  beforeEach(() => {
    storage.values.clear();
    storage.getItem.mockClear();
    storage.setItem.mockClear();
    resetEnhanceWriterChoiceForTests();
  });

  it('keeps a writer chosen, and reads it on the next launch', async () => {
    setEnhanceWriterChoice('claude-opus-5.5');
    expect(storage.values.get(STORAGE_KEY)).toBe('claude-opus-5.5');

    resetEnhanceWriterChoiceForTests();
    await hydrateEnhanceWriterChoice();
    expect(storage.getItem).toHaveBeenCalledWith(STORAGE_KEY);
  });

  // Max review of PR 1133: until the stored choice is read Fast is shown, and choosing Fast then was
  // taken as no change, so the next launch brought back the Advanced choice kept from an earlier day.
  it('keeps Fast chosen before the stored choice is read, over an Advanced one kept from before', async () => {
    storage.values.set(STORAGE_KEY, 'claude-opus-5.5');

    setEnhanceWriterChoice('fast');
    await hydrateEnhanceWriterChoice();

    expect(storage.values.get(STORAGE_KEY)).toBe('fast');
  });
});
