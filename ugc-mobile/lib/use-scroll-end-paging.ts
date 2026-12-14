import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

import { FEED_NEXT_PAGE_RUNWAY_SCREENS } from './feed-pagination';
import { scrollEndPagingStep, type ScrollEndMetrics } from './scroll-end-paging';

/** How often a scrolling page says where it stands while it moves, in ms: often enough to ask two screens ahead. */
export const SCROLL_END_EVENT_THROTTLE_MS = 100;

export type ScrollEndPaging = {
  /** For the page's scroll view (`Screen`'s `scrollHandlers`): where it is scrolled, and how tall it is. */
  scrollHandlers: {
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
    onLayout: (event: LayoutChangeEvent) => void;
    scrollEventThrottle: number;
  };
  /** For the view that holds the list's Load more, drawn straight in the scroll view's content: where the list ends. */
  onEndLayout: (event: LayoutChangeEvent) => void;
  /** Where the list ends down the content, for a Load more drawn inside other views. */
  setEndY: (y: number) => void;
};

/**
 * A list drawn on a scrolling page, not a FlatList (Unlocked recipes, a post's
 * remixes, Recipe sales, the search screen's results), asks for its next page
 * by itself as the reader scrolls near its end, as the app's FlatLists do with
 * `onEndReached` (owner, 2026-12-14: "is there any other section where we need
 * to manually click to load more posts?"). The Load more it had stays, for a
 * page that failed and for anyone who would rather press.
 *
 * `canAsk`: the list has a next page and none is being read or has failed.
 * `onEndReached` asks for it, as the button does. `list`: another (another
 * search, say) has asked for nothing yet. The rule is `scrollEndPagingStep`'s.
 */
export function useScrollEndPaging({
  list,
  canAsk,
  onEndReached,
  runwayScreens = FEED_NEXT_PAGE_RUNWAY_SCREENS,
}: {
  list: string;
  canAsk: boolean;
  onEndReached: () => void;
  runwayScreens?: number;
}): ScrollEndPaging {
  const metrics = useRef<ScrollEndMetrics>({ offsetY: 0, viewportHeight: 0, endY: null });
  const askedAtEndY = useRef<number | null>(null);
  const canAskRef = useRef(canAsk);
  const askRef = useRef(onEndReached);
  // With the commit, before any event of the page can read them.
  useLayoutEffect(() => {
    canAskRef.current = canAsk;
    askRef.current = onEndReached;
  });

  const check = useCallback(() => {
    const step = scrollEndPagingStep({
      canAsk: canAskRef.current,
      metrics: metrics.current,
      askedAtEndY: askedAtEndY.current,
      runwayScreens,
    });
    askedAtEndY.current = step.askedAtEndY;
    if (step.ask) askRef.current();
  }, [runwayScreens]);

  // Another list: its end is where its own Load more is laid out, not where the last one's was.
  useLayoutEffect(() => {
    metrics.current.endY = null;
    askedAtEndY.current = null;
  }, [list]);

  // The list can ask again (a refresh ended, a Retry brought its page) with the
  // reader where they were: no event of the page would say so.
  useEffect(() => {
    if (canAsk) check();
  }, [canAsk, check]);

  const onScroll = useCallback((event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, layoutMeasurement } = event.nativeEvent;
    metrics.current.offsetY = contentOffset.y;
    metrics.current.viewportHeight = layoutMeasurement.height;
    check();
  }, [check]);
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    metrics.current.viewportHeight = event.nativeEvent.layout.height;
    check();
  }, [check]);
  const setEndY = useCallback((y: number) => {
    metrics.current.endY = y;
    check();
  }, [check]);
  const onEndLayout = useCallback((event: LayoutChangeEvent) => setEndY(event.nativeEvent.layout.y), [setEndY]);

  return useMemo(() => ({
    scrollHandlers: { onScroll, onLayout, scrollEventThrottle: SCROLL_END_EVENT_THROTTLE_MS },
    onEndLayout,
    setEndY,
  }), [onEndLayout, onLayout, onScroll, setEndY]);
}
