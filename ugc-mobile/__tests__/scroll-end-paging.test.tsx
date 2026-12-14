(global as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import React from 'react';
import renderer from 'react-test-renderer';
import type { LayoutChangeEvent, NativeScrollEvent, NativeSyntheticEvent } from 'react-native';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FEED_NEXT_PAGE_RUNWAY_SCREENS } from '../lib/feed-pagination';
import { scrollEndInReach, scrollEndPagingStep } from '../lib/scroll-end-paging';
import { useScrollEndPaging, type ScrollEndPaging } from '../lib/use-scroll-end-paging';

// The lists the app drew on a scrolling page with a Load more and nothing else (Unlocked recipes, a
// post's remixes, Recipe sales, the search screen's results) ask for their next page by themselves
// as the reader nears the end (owner, 2026-12-14), by a FlatList's own rule.

const SCREEN = 800;

describe('scrollEndInReach', () => {
  it('reads the end as in reach within two screens below the bottom of the screen', () => {
    expect(FEED_NEXT_PAGE_RUNWAY_SCREENS).toBe(2);
    // The screen shows 0–800; the end at 2400 is exactly two screens below its bottom.
    expect(scrollEndInReach({ offsetY: 0, viewportHeight: SCREEN, endY: 2_400 })).toBe(true);
    expect(scrollEndInReach({ offsetY: 0, viewportHeight: SCREEN, endY: 2_401 })).toBe(false);
    expect(scrollEndInReach({ offsetY: 1, viewportHeight: SCREEN, endY: 2_401 })).toBe(true);
    // Scrolled past it, the end is above the screen: still in reach.
    expect(scrollEndInReach({ offsetY: 5_000, viewportHeight: SCREEN, endY: 2_400 })).toBe(true);
    // Half a screen of runway: 400 below the bottom of the screen, and not a point more.
    expect(scrollEndInReach({ offsetY: 0, viewportHeight: SCREEN, endY: 1_200 }, 0.5)).toBe(true);
    expect(scrollEndInReach({ offsetY: 0, viewportHeight: SCREEN, endY: 1_201 }, 0.5)).toBe(false);
  });

  it('reads nothing as in reach before the page and the end are laid out', () => {
    expect(scrollEndInReach({ offsetY: 0, viewportHeight: 0, endY: 100 })).toBe(false);
    expect(scrollEndInReach({ offsetY: 0, viewportHeight: SCREEN, endY: null })).toBe(false);
  });
});

describe('scrollEndPagingStep', () => {
  const near = { offsetY: 1_000, viewportHeight: SCREEN, endY: 2_000 };
  const far = { offsetY: 0, viewportHeight: SCREEN, endY: 9_000 };

  it('asks once while the end is in reach, and marks where it stood', () => {
    expect(scrollEndPagingStep({ canAsk: true, metrics: near, askedAtEndY: null })).toEqual({ ask: true, askedAtEndY: 2_000 });
    expect(scrollEndPagingStep({ canAsk: true, metrics: near, askedAtEndY: 2_000 })).toEqual({ ask: false, askedAtEndY: 2_000 });
  });

  it('asks again once the end has moved: a page landed', () => {
    expect(scrollEndPagingStep({ canAsk: true, metrics: { ...near, endY: 2_600 }, askedAtEndY: 2_000 })).toEqual({ ask: true, askedAtEndY: 2_600 });
  });

  it('forgets the ask once the end leaves reach, as a FlatList does, so the next approach asks', () => {
    expect(scrollEndPagingStep({ canAsk: true, metrics: far, askedAtEndY: 2_000 })).toEqual({ ask: false, askedAtEndY: null });
  });

  it('marks nothing when the list cannot ask, so it asks once it can', () => {
    expect(scrollEndPagingStep({ canAsk: false, metrics: near, askedAtEndY: null })).toEqual({ ask: false, askedAtEndY: null });
    expect(scrollEndPagingStep({ canAsk: false, metrics: near, askedAtEndY: 1_400 })).toEqual({ ask: false, askedAtEndY: 1_400 });
  });
});

describe('useScrollEndPaging', () => {
  type Options = Parameters<typeof useScrollEndPaging>[0];
  const onEndReached = vi.fn();
  const latest: { current: ScrollEndPaging | null } = { current: null };
  let tree: renderer.ReactTestRenderer | null = null;

  function Probe(options: Options) {
    latest.current = useScrollEndPaging(options);
    return null;
  }

  const base: Options = { list: 'viewer-unlocks', canAsk: true, onEndReached };
  const show = (options: Partial<Options> = {}) => renderer.act(async () => {
    const element = <Probe {...base} {...options} />;
    if (tree) tree.update(element);
    else tree = renderer.create(element);
  });
  const paging = () => latest.current!;
  const layout = (y: number, height = 48) => ({ nativeEvent: { layout: { x: 0, y, width: 390, height } } }) as LayoutChangeEvent;
  const scrollTo = (offsetY: number) => renderer.act(async () => {
    paging().scrollHandlers.onScroll({
      nativeEvent: { contentOffset: { x: 0, y: offsetY }, layoutMeasurement: { width: 390, height: SCREEN } },
    } as NativeSyntheticEvent<NativeScrollEvent>);
  });
  const endAt = (y: number) => renderer.act(async () => paging().onEndLayout(layout(y)));

  beforeEach(() => {
    onEndReached.mockClear();
  });

  afterEach(() => {
    renderer.act(() => tree?.unmount());
    tree = null;
    latest.current = null;
  });

  it('asks as the reader scrolls within two screens of the end, once for each place the end stands', async () => {
    await show();
    await renderer.act(async () => paging().scrollHandlers.onLayout(layout(0, SCREEN)));
    await endAt(4_000);
    expect(onEndReached).not.toHaveBeenCalled();

    await scrollTo(1_000);
    expect(onEndReached).not.toHaveBeenCalled();
    await scrollTo(1_600);
    expect(onEndReached).toHaveBeenCalledTimes(1);
    // On down the same page, while the page is on its way: nothing more is asked.
    await scrollTo(1_800);
    await scrollTo(2_400);
    expect(onEndReached).toHaveBeenCalledTimes(1);

    // The page lands: the end moves down, out of reach, and the next approach asks.
    await endAt(6_000);
    expect(onEndReached).toHaveBeenCalledTimes(1);
    await scrollTo(3_600);
    expect(onEndReached).toHaveBeenCalledTimes(2);
  });

  it('asks for nothing while the list cannot (a page on its way, one that failed), and asks once it can', async () => {
    await show({ canAsk: false });
    await renderer.act(async () => paging().scrollHandlers.onLayout(layout(0, SCREEN)));
    await endAt(2_000);
    await scrollTo(1_200);
    await scrollTo(1_300);
    expect(onEndReached).not.toHaveBeenCalled();

    // The read in front ended with the reader where they were: no event of the page says so.
    await show({ canAsk: true });
    expect(onEndReached).toHaveBeenCalledTimes(1);
  });

  it('does not ask again at the same end after a failed page, even when the list can ask again', async () => {
    await show();
    await renderer.act(async () => paging().scrollHandlers.onLayout(layout(0, SCREEN)));
    await endAt(2_000);
    expect(onEndReached).toHaveBeenCalledTimes(1);
    // The page failed; then the error went (a refresh): the end has not moved, so Retry asks.
    await show({ canAsk: false });
    await show({ canAsk: true });
    await scrollTo(100);
    expect(onEndReached).toHaveBeenCalledTimes(1);
  });

  it('starts another list with nothing asked and no end laid out', async () => {
    await show({ list: 'search:posts:cats' });
    await renderer.act(async () => paging().scrollHandlers.onLayout(layout(0, SCREEN)));
    await endAt(2_000);
    expect(onEndReached).toHaveBeenCalledTimes(1);

    // Another search: its first page has come, and its Show more is not laid out yet.
    await show({ list: 'search:posts:dogs' });
    await scrollTo(1_500);
    expect(onEndReached).toHaveBeenCalledTimes(1);
    await renderer.act(async () => paging().setEndY(2_000));
    expect(onEndReached).toHaveBeenCalledTimes(2);
  });
});
