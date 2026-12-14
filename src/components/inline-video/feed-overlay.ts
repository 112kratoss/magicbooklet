'use client';

import { useSyncExternalStore } from 'react';

/**
 * How many posts Home's feed has opened over its cards (the media lightbox). A
 * viewer's press to play a clip holds only while this stays the same
 * (`ShowcaseMediaCarousel`): the clip stops under the post, and once the post
 * closes the feed's own pick plays. A store rather than a prop, so a post that
 * opens draws again only the carousels holding such a press, not every card.
 */
let feedOverlayCount = 0;
const listeners = new Set<() => void>();

export function readFeedOverlayCount(): number {
  return feedOverlayCount;
}

/** Said by the feed as it opens a post over its cards. */
export function countFeedOverlayOpen(): void {
  feedOverlayCount += 1;
  for (const listener of listeners) listener();
}

function subscribeFeedOverlay(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const noOverlay = () => 0;
const subscribeNowhere = () => () => {};

/**
 * The count, read again when it changes only where `listen` is true: a
 * carousel that holds a viewer's press to play. Any other reads 0.
 */
export function useFeedOverlayCount(listen: boolean): number {
  return useSyncExternalStore(
    listen ? subscribeFeedOverlay : subscribeNowhere,
    listen ? readFeedOverlayCount : noOverlay,
    noOverlay,
  );
}
