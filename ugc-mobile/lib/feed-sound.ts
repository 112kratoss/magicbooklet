import { useSyncExternalStore } from 'react';

import { getShowcaseFeedStreamUrl } from './showcase-media';
import type { ShowcaseMediaItem } from './types';

/**
 * Whether Home's feed plays its clips without sound (owner, 2026-12-17: "can
 * we have a volume control in the home too? … mute or unmute from the home
 * itself"). One choice for every clip, as the web's `feed-sound.ts` keeps it:
 * a viewer who turns the sound on hears the next clip too. It lasts while the
 * app runs and is muted again at the next launch, because a feed that opened
 * aloud would startle. The reel keeps its own choice (`lib/viewer-audio.ts`):
 * a clip carried into it plays as the reel says, and comes back silent
 * (`lib/video-player-loans.ts`) until its tile reads this again.
 */
let muted = true;
const listeners = new Set<() => void>();

export function isFeedSoundMuted(): boolean {
  return muted;
}

export function setFeedSoundMuted(next: boolean): void {
  if (next === muted) return;
  muted = next;
  for (const listener of listeners) listener();
}

export function toggleFeedSoundMuted(): void {
  setFeedSoundMuted(!muted);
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
 * `listen` false leaves a reader out (a card whose clip has no sound to give):
 * it reads muted and is not drawn again on every change.
 */
export function useFeedSoundMuted(listen = true): boolean {
  return useSyncExternalStore(
    listen ? subscribeFeedSound : subscribeNowhere,
    listen ? isFeedSoundMuted : alwaysMuted,
  );
}

/**
 * Whether a feed card's clip can be heard: one video, streamed as itself. A
 * teaser is cut without its audio (`stripAudio`, src/lib/video-rendition.ts),
 * so a card still on its teaser offers no sound button, as the web's does not;
 * nor does a carousel, whose slide on show may be a picture.
 */
export function feedClipCarriesSound(mediaItems: readonly ShowcaseMediaItem[]): boolean {
  if (mediaItems.length !== 1) return false;
  const [item] = mediaItems;
  if (item.mediaKind !== 'video' || item.sourceUnavailableAt) return false;
  const streamUrl = getShowcaseFeedStreamUrl(item);
  if (!streamUrl) return false;
  const teaserUrl = item.preview?.teaserUrl ?? item.teaserUrl ?? null;
  return streamUrl !== teaserUrl;
}

/** Test seam: the module holds process state. */
export function resetFeedSoundForTests(): void {
  muted = true;
  listeners.clear();
}
