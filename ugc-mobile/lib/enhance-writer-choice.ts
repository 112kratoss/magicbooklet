import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useSyncExternalStore } from 'react';

import { FAST_ENHANCE_WRITER, readEnhanceWriterChoice, type EnhanceWriterId } from '@/lib/enhance-writers/enhance-writers';

/**
 * The writer last chosen beside Enhance (`lib/enhance-writers/`), one for every composer and kept on
 * the device, as the web keeps it in the browser (owner, 2026-12-20). Every Enhance button prices
 * the chosen writer, so an Advanced choice kept from an earlier day is never a hidden charge. Until
 * the stored choice is read it is Fast, and a choice made before then is the one that stands.
 */
const STORAGE_KEY = 'enhance-writer-v1';

let writer: EnhanceWriterId = FAST_ENHANCE_WRITER;
let chosenSinceLaunch = false;
let hydration: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const currentWriter = () => writer;

export function hydrateEnhanceWriterChoice(): Promise<void> {
  hydration ??= AsyncStorage.getItem(STORAGE_KEY)
    .then((raw) => {
      const stored = readEnhanceWriterChoice(raw);
      if (chosenSinceLaunch || stored === writer) return;
      writer = stored;
      emit();
    })
    .catch(() => undefined);
  return hydration;
}

export function setEnhanceWriterChoice(next: EnhanceWriterId) {
  chosenSinceLaunch = true;
  // Kept even where it is the writer shown already: until the stored choice is read Fast is shown,
  // and Fast chosen then replaces an Advanced choice kept from an earlier day (max review of PR 1133).
  void AsyncStorage.setItem(STORAGE_KEY, next).catch(() => undefined);
  if (next === writer) return;
  writer = next;
  emit();
}

export function useEnhanceWriterChoice(): [EnhanceWriterId, (next: EnhanceWriterId) => void] {
  useEffect(() => {
    void hydrateEnhanceWriterChoice();
  }, []);
  return [useSyncExternalStore(subscribe, currentWriter, currentWriter), setEnhanceWriterChoice];
}

/** Tests: the choice as a fresh launch finds it. */
export function resetEnhanceWriterChoiceForTests() {
  writer = FAST_ENHANCE_WRITER;
  chosenSinceLaunch = false;
  hydration = null;
}
