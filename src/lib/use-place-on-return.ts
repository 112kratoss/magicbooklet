'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { readReturnPlace, rememberPlace } from '@/lib/list-return';

/** How long a place the page is not yet tall enough for waits for it to grow. */
export const PLACE_ON_RETURN_GROWTH_WAIT_MS = 2_000;

const READER_SCROLLS = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;

/**
 * Puts the window at `target`. When the page is not yet that tall (a part still to draw: a list
 * behind a session check, a section that loads by itself), follows it as it grows, until the place
 * is reached, the reader scrolls or presses, the page is left, or a moment has passed.
 */
function putBack(target: number): void {
  const pathname = window.location.pathname;
  const reachable = () => document.documentElement.scrollHeight - window.innerHeight >= target;
  window.scrollTo({ top: target, behavior: 'instant' });
  if (reachable() || typeof ResizeObserver === 'undefined') return;

  let timer = 0;
  const observer = new ResizeObserver(() => {
    if (window.location.pathname !== pathname) {
      stop();
      return;
    }
    window.scrollTo({ top: target, behavior: 'instant' });
    if (reachable()) stop();
  });
  function stop() {
    observer.disconnect();
    window.clearTimeout(timer);
    for (const type of READER_SCROLLS) window.removeEventListener(type, stop, true);
  }
  observer.observe(document.body);
  timer = window.setTimeout(stop, PLACE_ON_RETURN_GROWTH_WAIT_MS);
  for (const type of READER_SCROLLS) window.addEventListener(type, stop, { capture: true, passive: true });
}

/**
 * Notes where the reader is on this page while it is mounted, and when Back or Forward brings the
 * page back to the address it was left at, puts them there once `ready` (its list drawn): in the
 * commit that draws it, before it is painted (`list-return.ts` says why the browser's own restore
 * falls short). One per page, in the component that draws its list; the list itself keeps its
 * pages with `keepListPages`.
 */
export function usePlaceOnReturn(ready: boolean): void {
  // Read as the page mounts, while the return that brought it back, if one did, is still noted.
  const [returnPlace] = useState(readReturnPlace);

  useEffect(() => {
    const pathname = window.location.pathname;
    const here = () => `${window.location.pathname}${window.location.search}`;
    let place = { address: here(), scrollY: window.scrollY };
    let frame = 0;
    const note = () => {
      // Only while the address is this page's: once a link has named the next page, the window's
      // scroll is that page's.
      if (window.location.pathname === pathname) place = { address: here(), scrollY: window.scrollY };
    };
    const noteSoon = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(() => {
        frame = 0;
        note();
      });
    };
    // A press on a link can leave the page: noted then, before the next page scrolls the window.
    const noteOnLink = (event: MouseEvent) => {
      if (event.target instanceof Element && event.target.closest('a[href]')) note();
    };
    window.addEventListener('scroll', noteSoon, { passive: true });
    document.addEventListener('click', noteOnLink, true);
    return () => {
      window.removeEventListener('scroll', noteSoon);
      document.removeEventListener('click', noteOnLink, true);
      if (frame) window.cancelAnimationFrame(frame);
      rememberPlace(place.address, place.scrollY);
    };
  }, []);

  const takenRef = useRef(false);
  useLayoutEffect(() => {
    if (returnPlace === null || takenRef.current || !ready) return;
    takenRef.current = true;
    putBack(returnPlace);
  }, [ready, returnPlace]);
}
