'use client';

import { useSyncExternalStore } from 'react';

/**
 * Whether Home's feed plays its clips without sound. It is one choice for every
 * clip, so a viewer who turns the sound on hears the next clip too. It lasts for
 * the page visit and is muted again after a reload: a feed that opened with
 * sound would startle, and browsers refuse sound before the page is used.
 */
let feedSoundMuted = true;
const listeners = new Set<() => void>();

export function isFeedSoundMuted(): boolean {
  return feedSoundMuted;
}

export function setFeedSoundMuted(muted: boolean): void {
  if (muted === feedSoundMuted) return;
  feedSoundMuted = muted;
  for (const listener of listeners) listener();
}

function subscribeFeedSound(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const alwaysMuted = () => true;
const subscribeNowhere = () => () => {};

/**
 * The feed's sound choice, read again wherever it is drawn when it changes.
 * `listen` false leaves a reader out (a carousel that draws no player): it
 * reads muted and is not drawn again on every change.
 */
export function useFeedSoundMuted(listen = true): boolean {
  // The server has no visit to remember: it draws every clip muted, as the page opens.
  return useSyncExternalStore(
    listen ? subscribeFeedSound : subscribeNowhere,
    listen ? isFeedSoundMuted : alwaysMuted,
    alwaysMuted,
  );
}
