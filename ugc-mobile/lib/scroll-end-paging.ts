import { FEED_NEXT_PAGE_RUNWAY_SCREENS } from './feed-pagination';

/**
 * Where a list drawn on a scrolling page (a `ScrollView`, which has no
 * `onEndReached` of its own) stands against the screen.
 */
export type ScrollEndMetrics = {
  /** How far the page is scrolled: the scroll view's content offset. */
  offsetY: number;
  /** The scroll view's own height. */
  viewportHeight: number;
  /** How far down the page's content the list ends: the top of its Load more. Null before it is laid out. */
  endY: number | null;
};

/**
 * Whether the list's end lies within `runwayScreens` screens below the bottom
 * of the screen, as a FlatList reads its `onEndReachedThreshold`: two screens
 * of rows still to come by default, the runway every paged list asks from
 * (`FEED_NEXT_PAGE_RUNWAY_SCREENS`). Nothing is in reach before the page and
 * the list's end have both been laid out.
 */
export function scrollEndInReach(
  { offsetY, viewportHeight, endY }: ScrollEndMetrics,
  runwayScreens = FEED_NEXT_PAGE_RUNWAY_SCREENS,
): boolean {
  if (endY === null || viewportHeight <= 0) return false;
  return endY - (offsetY + viewportHeight) <= runwayScreens * viewportHeight;
}

/**
 * What a scrolling page does with where it stands, by FlatList's own rule for
 * `onEndReached` (`_maybeCallOnEdgeReached` in React Native's VirtualizedList):
 * it asks for the next page once while its end is in reach, and not again
 * until the end has moved (a page landed) or has left reach and come back. A
 * page that lands and adds nothing is not asked after again where it stands.
 *
 * `canAsk`: the list has a next page and none is being read or has failed (a
 * page that failed waits for its Retry). Refused, nothing is marked, so the
 * page is asked for once the list can ask, if its end is still in reach.
 * `askedAtEndY`: where the end stood at the last ask, as this returns it.
 */
export function scrollEndPagingStep({
  canAsk,
  metrics,
  askedAtEndY,
  runwayScreens = FEED_NEXT_PAGE_RUNWAY_SCREENS,
}: {
  canAsk: boolean;
  metrics: ScrollEndMetrics;
  askedAtEndY: number | null;
  runwayScreens?: number;
}): { ask: boolean; askedAtEndY: number | null } {
  if (!scrollEndInReach(metrics, runwayScreens)) return { ask: false, askedAtEndY: null };
  if (!canAsk || metrics.endY === askedAtEndY) return { ask: false, askedAtEndY };
  return { ask: true, askedAtEndY: metrics.endY };
}
