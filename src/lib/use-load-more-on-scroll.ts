'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';

import { LOAD_MORE_ROOT_MARGIN, loadMoreRetryDelayMs } from '@/lib/load-more-policy';
import { useReaderScrolled } from '@/lib/use-reader-scrolled';

export type LoadMoreOnScrollOptions = {
  /**
   * The list the pages belong to. Another (a tab or a filter switched, another post's list) starts
   * afresh: unscrolled, and with no failed page counted against it.
   */
  list: string;
  /** The list has a page after the ones drawn. */
  hasMore: boolean;
  /** A page is being read, whoever asked for it: the list itself or its button. */
  loading: boolean;
  /** The last page asked for failed, and the list says so. */
  failed: boolean;
  /** Something else holds the next page for now: a delete under way, a refresh, a rate limit's wait. */
  held?: boolean;
  /** Asks for the next page, as the list's button does. */
  onLoadMore: () => void;
  /**
   * Where the next page starts: its offset or cursor, or how many rows are drawn. A page that lands
   * moves it, and the end is looked at again from there. An observer speaks only of a change, and a
   * quick read can land before React draws it as begun, so `loading` may never be seen to rise and
   * fall: the end, still in reach, would then wait for the reader to scroll away and back.
   */
  cursor?: string | number | null;
  /** The box the list scrolls in, when that is not the page (a dialog's list). */
  root?: Element | null;
};

/**
 * A list that asks for its next page by itself as the reader scrolls near its end, as Home and
 * Marketplace do (owner, 2026-12-14: "is there any other section where we need to manually click to
 * load more posts?"). It returns a ref for the list's end, the element that holds its Load more
 * button, and asks once that end comes within 600 px of the window (`LOAD_MORE_ROOT_MARGIN`).
 *
 * The button stays where it was, for a page that failed, for keyboard users, and for a browser with
 * no IntersectionObserver, where nothing here asks.
 *
 * - Only once the reader has scrolled the list with a gesture of their own (`useReaderScrolled`): on
 *   Back the browser puts the reader back at a place near the end that nobody scrolled to
 *   (`usePlaceOnReturn`), and a press of the button asks for one page.
 * - One page at a time: nothing is asked while a page is being read or the list holds its next page.
 *   A page that lands with the end still in reach brings the next one, until the end is out of reach
 *   or the list has ended.
 * - A page that failed is asked for again after 2 s, then 8 s more, and after that only by the button
 *   (`loadMoreRetryDelayMs`): a phone once sent Home 225 failing requests in 5.5 s. A page that lands
 *   and the connection coming back start the count over.
 */
export function useLoadMoreOnScroll({
  list,
  hasMore,
  loading,
  failed,
  held = false,
  onLoadMore,
  cursor = null,
  root = null,
}: LoadMoreOnScrollOptions): (node: Element | null) => void {
  const [listEnd, setListEnd] = useState<Element | null>(null);
  const readerScrolled = useReaderScrolled(list);
  // Pages that failed in a row. Counted as each read ends, whoever asked for it, so a failing
  // press counts as well; read only by the effect below, which runs after these.
  const failures = useRef(0);
  const wasLoading = useRef(false);
  const wasFailed = useRef(false);
  // The connection came back: the waits start over (Home's `online` rule).
  const [connectionBack, setConnectionBack] = useState(0);

  useEffect(() => {
    failures.current = 0;
  }, [list]);

  useEffect(() => {
    // A read ends as `loading` falls. One that failed before React drew it as begun (refused at
    // once, say) shows only as `failed` rising, and counted none: the list asked again at once,
    // with no wait (review of #1075). Either counts, once.
    const readEnded = wasLoading.current && !loading;
    const failureShown = failed && !wasFailed.current;
    if (readEnded || failureShown) failures.current = failed ? failures.current + 1 : 0;
    wasLoading.current = loading;
    wasFailed.current = failed;
  }, [loading, failed]);

  // A page that landed starts the count over, drawn as loading or not.
  useEffect(() => {
    failures.current = 0;
  }, [cursor]);

  const pageFailed = failed && hasMore;
  useEffect(() => {
    if (!pageFailed) return undefined;
    const askAgain = () => {
      failures.current = 0;
      setConnectionBack((count) => count + 1);
    };
    window.addEventListener('online', askAgain);
    return () => window.removeEventListener('online', askAgain);
  }, [pageFailed]);

  const loadNextPage = useEffectEvent(() => {
    onLoadMore();
  });
  const asks = readerScrolled && hasMore && !loading && !held;
  useEffect(() => {
    if (!asks || !listEnd || typeof IntersectionObserver === 'undefined') return undefined;
    const delay = loadMoreRetryDelayMs(failed ? failures.current : 0);
    if (delay === null) return undefined;
    // A notice the old observer queued before this cleanup is not acted on.
    let live = true;
    let observer: IntersectionObserver | null = null;
    const observe = () => {
      observer = new IntersectionObserver((entries) => {
        if (live && entries.some((entry) => entry.isIntersecting)) loadNextPage();
      }, { root, rootMargin: LOAD_MORE_ROOT_MARGIN });
      observer.observe(listEnd);
    };
    const timer = delay > 0 ? window.setTimeout(observe, delay) : null;
    if (timer === null) observe();
    return () => {
      live = false;
      if (timer !== null) window.clearTimeout(timer);
      observer?.disconnect();
    };
    // `cursor`: a page that landed is a fresh look at the end, which a new observer reports at once.
  }, [asks, listEnd, failed, root, connectionBack, cursor]);

  return setListEnd;
}
