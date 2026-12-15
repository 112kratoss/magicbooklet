'use client';

import { useCallback, type RefObject } from 'react';

/** Every attached preview, with whether it is on screen right now and whether it gives way (`ambient`). */
const mountedPreviews = new Map<HTMLMediaElement, { onScreen: () => boolean; ambient: boolean }>();
/**
 * Previews another's start paused while they were playing, and ambient ones
 * that gave way as they started, the one paused last at the end. Once nothing
 * plays, the last of them still on screen and still set to autoplay plays
 * again: a Home shelf clip that waited behind the feed's clip plays once that
 * one stops, and the feed's clip a shelf clip took over hands the page back to
 * it once the shelf has scrolled away. One that has left the view meanwhile is
 * dropped (returning never resumes), and so is one its owner no longer
 * autoplays, or one the viewer started by hand. One the browser refuses to
 * start passes the turn to the next. A hidden page keeps the queue as it is,
 * for the hand-back that runs as the viewer comes back (`handBackOnReturn`).
 */
const waiting: HTMLMediaElement[] = [];
/**
 * How long a stop waits for the next start before it hands back: the shelf and
 * the feed's carousels swap one preview for the next by unmounting the first,
 * and the next starts a frame or two later.
 */
export const INLINE_MEDIA_HAND_BACK_DELAY_MS = 300;
let handBackTimer: ReturnType<typeof setTimeout> | null = null;
let watchingDocument = false;

/** Once full screen ends, a clip that waited behind it may play again. */
function handBackAfterFullscreen() {
  if (!document.fullscreenElement && waiting.length) handBackSoon();
}

/**
 * Once the viewer is back on the tab, a hand-back that came due while it was
 * hidden runs after all: with nothing playing (the viewer paused their clip
 * just before leaving, or in picture-in-picture), the clip waiting plays. Its
 * delay lets an owner play its own clip again first, as Home's feed player
 * does with the one that played as the page went, and the clip waiting then
 * keeps waiting behind that one (review of #1094, 2026-12-15).
 */
function handBackOnReturn() {
  if (!document.hidden && waiting.length) handBackSoon();
}

/**
 * What an ambient preview starting now gives way to: a preview that is not
 * ambient and plays on screen, or in picture-in-picture, where the viewer sent
 * it (`playing`); or one that waits for the hand-back now due to it, paused,
 * set to autoplay and on screen (`due`), as when the shelf steps on inside the
 * hand-back's delay. How much of a clip must be in view is that clip's own
 * rule (the feed's carousel plays its clip from 45 %, and a clip the viewer
 * started plays wherever it is), so the two never disagree.
 */
function givesWayTo(media: HTMLMediaElement): 'playing' | 'due' | null {
  for (const [other, preview] of mountedPreviews) {
    if (other === media || other.paused || preview.ambient) continue;
    if (preview.onScreen() || document.pictureInPictureElement === other) return 'playing';
  }
  const due = waiting.some((other) => {
    const preview = mountedPreviews.get(other);
    return other !== media && !!preview && !preview.ambient && other.paused && other.autoplay && preview.onScreen();
  });
  return due ? 'due' : null;
}

function forget(media: HTMLMediaElement) {
  const index = waiting.indexOf(media);
  if (index !== -1) waiting.splice(index, 1);
}

function handBackSoon() {
  if (handBackTimer !== null) clearTimeout(handBackTimer);
  handBackTimer = setTimeout(() => {
    handBackTimer = null;
    // The timer is the module's, so it can come due after its page is gone (a test file's page
    // torn down with one pending): nothing is left to hand back to.
    if (typeof document === 'undefined') {
      waiting.length = 0;
      return;
    }
    if ([...mountedPreviews.keys()].some((media) => !media.paused)) return;
    // A hidden page plays nothing, and the queue keeps its order: a clip waiting
    // behind the viewer's own still gets the page once the viewer, back on the
    // tab, pauses theirs, or as they come back if nothing plays then
    // (`handBackOnReturn`). Emptying the queue here left it paused for good
    // (re-check of #1088, 2026-12-15).
    if (document.hidden) return;
    // Full screen hides the page: the clip waiting there keeps its place until
    // it ends (`fullscreenchange` hands back again).
    if (document.fullscreenElement) return;
    // A preview that is not ambient gets the page back before an ambient one,
    // as the shelf's clips wait behind the feed's; within each, the one paused
    // last goes first.
    const ambientOnes = waiting.filter((media) => mountedPreviews.get(media)?.ambient);
    if (ambientOnes.length) {
      const others = waiting.filter((media) => !mountedPreviews.get(media)?.ambient);
      waiting.splice(0, waiting.length, ...ambientOnes, ...others);
    }
    for (let media = waiting.pop(); media; media = waiting.pop()) {
      if (!media.paused || !media.autoplay || !mountedPreviews.get(media)?.onScreen()) continue;
      try {
        // A preview the browser will not start stays paused, and the next one
        // waiting gets its turn: a shelf clip waiting behind it would otherwise
        // wait with nothing playing (review of #1088, 2026-12-15).
        void media.play()?.catch(() => {
          if (waiting.length) handBackSoon();
        });
      } catch {
        continue;
      }
      return;
    }
  }, INLINE_MEDIA_HAND_BACK_DELAY_MS);
}

/**
 * User-controlled inline playback: leaving the view pauses, returning never
 * resumes. Leaving the tab pauses too, and as the viewer returns the hook
 * plays only a clip waiting its turn, once the hand-back's delay has passed
 * with nothing playing: an owner that wants its own clip playing again plays
 * it itself, as Home's shelf (`HoverVideo`) and feed player
 * (`ShowcaseMediaCarousel`) do. One preview plays at a time: the one that
 * starts pauses the others, and once it stops the last autoplaying one it
 * paused in view plays again (`waiting`).
 *
 * An `ambient` preview (the Home shelf's clips, which start by themselves at
 * every step of the row) gives way instead to a preview that is not ambient
 * and plays on screen: it waits behind that one and plays once it stops.
 * Without that, a window tall enough to show the shelf and the feed's clip
 * together saw the feed's clip paused at each step of the shelf, and given
 * back for a moment between two of its clips (owner, 2026-12-14).
 */
export function useInlineMediaPlayback<T extends HTMLMediaElement>(
  elementRef?: RefObject<T | null>,
  { ambient = false }: { ambient?: boolean } = {},
) {
  const attach = useCallback((media: T | null) => {
    if (elementRef) elementRef.current = media;
    if (!media) return;
    if (!watchingDocument) {
      watchingDocument = true;
      document.addEventListener('fullscreenchange', handBackAfterFullscreen);
      document.addEventListener('visibilitychange', handBackOnReturn);
    }
    let isIntersecting: boolean | null = null;
    const pause = () => { if (!media.paused) media.pause(); };
    const inPictureInPicture = () => document.pictureInPictureElement === media;
    const visible = () => {
      // Behind an element shown full screen nothing else on the page can be
      // seen, though it keeps its place there: a clip the viewer pauses full
      // screen hands nothing back to the feed's clip under it.
      const fullscreen = document.fullscreenElement;
      if (fullscreen && !fullscreen.contains(media)) return false;
      const rect = media.getBoundingClientRect();
      return isIntersecting !== false && rect.width > 0 && rect.height > 0
        && rect.bottom > 0 && rect.right > 0
        && rect.top < window.innerHeight && rect.left < window.innerWidth;
    };
    mountedPreviews.set(media, { onScreen: visible, ambient });
    const pauseIfAway = () => {
      // A viewer who explicitly enters picture-in-picture chose background viewing.
      if (!inPictureInPicture() && (document.hidden || !visible())) pause();
    };
    const claimPlayback = () => {
      // A play event dispatched after its clip was paused: clips started in
      // one go hear theirs only once all have started, and the first one's
      // pauses the rest. Acting on it would pause the one that plays.
      if (media.paused) return;
      if (!inPictureInPicture() && (document.hidden || !visible())) {
        pause();
        return;
      }
      forget(media);
      const behind = ambient ? givesWayTo(media) : null;
      if (behind) {
        // In the queue before its pause is heard, so that pause hands nothing back.
        waiting.push(media);
        media.pause();
        // Behind a clip waiting for its hand-back, that hand-back must come.
        if (behind === 'due') handBackSoon();
        return;
      }
      for (const other of mountedPreviews.keys()) {
        if (other === media || other.paused) continue;
        forget(other);
        waiting.push(other);
        other.pause();
      }
    };
    // A preview another's start paused waits for that one to stop instead.
    const handBackOnStop = () => {
      if (!waiting.includes(media)) handBackSoon();
    };
    media.addEventListener('play', claimPlayback);
    media.addEventListener('pause', handBackOnStop);
    media.addEventListener('leavepictureinpicture', pauseIfAway);
    document.addEventListener('visibilitychange', pauseIfAway);
    const observer = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      for (const entry of entries) {
        isIntersecting = entry.isIntersecting;
        if (!entry.isIntersecting && !inPictureInPicture()) pause();
      }
    });
    observer?.observe(media);
    if (!media.paused) claimPlayback();
    return () => {
      observer?.disconnect();
      media.removeEventListener('play', claimPlayback);
      media.removeEventListener('pause', handBackOnStop);
      media.removeEventListener('leavepictureinpicture', pauseIfAway);
      document.removeEventListener('visibilitychange', pauseIfAway);
      if (elementRef?.current === media) elementRef.current = null;
      mountedPreviews.delete(media);
      forget(media);
      pause();
      // Whether or not it still played: one paused as it left the view and
      // dropped in the same moment says so only after this listener has gone.
      if (waiting.length) handBackSoon();
    };
  }, [ambient, elementRef]);
  return attach;
}
