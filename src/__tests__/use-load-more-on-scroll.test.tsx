import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LOAD_MORE_ROOT_MARGIN } from '@/lib/load-more-policy';
import { useLoadMoreOnScroll } from '@/lib/use-load-more-on-scroll';

// The lists that asked for each next page only by a press now ask by themselves as the reader nears
// their end (owner, 2026-12-14), all through one hook: Studio's Creations, Post Library and Unlocked
// recipes, the profile's Posts and Saved, Templates, Search, Help & Support's Updates and a post's
// remixes. These tests hold its rules; tests/e2e/lists-load-on-scroll.spec.ts draws them in a browser.

/** Whether the list's end lies within the observer's margin: what a fresh observer reports first. */
const reach = { now: true };
const created: (IntersectionObserverInit | undefined)[] = [];
const live = new Set<FakeObserver>();

class FakeObserver {
  private target: Element | null = null;
  constructor(private readonly callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    created.push(options);
    live.add(this);
  }
  observe(target: Element) {
    this.target = target;
    // As a browser does: a new observer reports its target's state as soon as it observes it.
    queueMicrotask(() => {
      if (live.has(this)) this.report(reach.now);
    });
  }
  report(isIntersecting: boolean) {
    this.callback([{ isIntersecting, target: this.target } as unknown as IntersectionObserverEntry], this as unknown as IntersectionObserver);
  }
  unobserve() {}
  disconnect() { live.delete(this); }
  takeRecords() { return []; }
}

/** The reader scrolls on and the list's end comes within the margin: each observer watching it says so. */
async function endComesNear() {
  reach.now = true;
  await act(async () => {
    for (const observer of [...live]) observer.report(true);
    await vi.advanceTimersByTimeAsync(0);
  });
}

type Answer = 'page' | 'fail';

/**
 * A list of `total` pages with one drawn, its button at its end, as each list draws it. Each read
 * takes 50 ms and answers as `answers` says, in turn (a page once they run out).
 */
function List({
  list = 'probe',
  total = 4,
  held = false,
  answers = [] as Answer[],
  asked,
}: {
  list?: string;
  total?: number;
  held?: boolean;
  answers?: Answer[];
  asked: (page: number) => void;
}) {
  const [loaded, setLoaded] = useState(1);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const [read, setRead] = useState(0);
  const hasMore = loaded < total;
  const loadMore = () => {
    if (loading || !hasMore) return;
    asked(loaded + 1);
    setLoading(true);
    setFailed(false);
    const answer = answers[read] ?? 'page';
    setRead((count) => count + 1);
    setTimeout(() => {
      if (answer === 'fail') setFailed(true);
      else setLoaded((count) => count + 1);
      setLoading(false);
    }, 50);
  };
  const listEnd = useLoadMoreOnScroll({ list, hasMore, loading, failed, held, onLoadMore: loadMore });
  return (
    <>
      <output aria-label="Pages drawn">{loaded}</output>
      {failed ? <p role="alert">Could not load more.</p> : null}
      {hasMore ? (
        <div ref={listEnd}>
          <button type="button" onClick={loadMore}>Load more</button>
        </div>
      ) : null}
    </>
  );
}

const pagesDrawn = () => Number(screen.getByLabelText('Pages drawn').textContent);

/**
 * A list whose pages land at once, in the render that asks for them, so `loading` is never drawn
 * as up: what a read quicker than React's next render looks like to the list's end.
 */
function InstantList({ total = 4, withCursor, asked }: { total?: number; withCursor: boolean; asked: (page: number) => void }) {
  const [loaded, setLoaded] = useState(1);
  const hasMore = loaded < total;
  const listEnd = useLoadMoreOnScroll({
    list: 'instant',
    hasMore,
    loading: false,
    failed: false,
    onLoadMore: () => {
      asked(loaded + 1);
      setLoaded((count) => count + 1);
    },
    cursor: withCursor ? loaded : undefined,
  });
  return (
    <>
      <output aria-label="Pages drawn">{loaded}</output>
      {hasMore ? (
        <div ref={listEnd}>
          <button type="button">Load more</button>
        </div>
      ) : null}
    </>
  );
}

/**
 * A list whose every read fails before React draws it as begun: `loading` rises and falls in the
 * same render as `failed` rises, as a request refused at once (offline, say) does.
 */
function FastFailingList({ asked }: { asked: () => void }) {
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const listEnd = useLoadMoreOnScroll({
    list: 'fast-failing',
    hasMore: true,
    loading,
    failed,
    onLoadMore: () => {
      asked();
      setLoading(true);
      void Promise.resolve().then(() => {
        setLoading(false);
        setFailed(true);
      });
    },
  });
  return (
    <div ref={listEnd}>
      <button type="button">Load more</button>
    </div>
  );
}

/** Moves the clock in small steps, each its own act(), so the list renders and runs its effects between reads. */
async function advance(ms: number, step = 20) {
  for (let elapsed = 0; elapsed < ms; elapsed += step) {
    await act(async () => { await vi.advanceTimersByTimeAsync(Math.min(step, ms - elapsed)); });
  }
}

/** A turn of the reader's wheel: their own scroll, which the list waits for. */
async function turnTheWheel() {
  await act(async () => {
    fireEvent.wheel(window, { deltaY: 120 });
    await vi.advanceTimersByTimeAsync(0);
  });
}

describe('useLoadMoreOnScroll', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    reach.now = true;
    created.length = 0;
    live.clear();
    vi.stubGlobal('IntersectionObserver', FakeObserver);
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  // Review of #1075: a failure counted only as `loading` fell, so a read that failed before React
  // drew it as begun counted none, and the list asked again at once instead of after 2 s.
  it('waits 2 s after a page that failed before it was drawn as loading', async () => {
    const asked = vi.fn();
    render(<FastFailingList asked={asked} />);
    await turnTheWheel();
    await advance(20);
    expect(asked).toHaveBeenCalledTimes(1);

    await advance(1_900);
    expect(asked).toHaveBeenCalledTimes(1);
    await advance(200);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  // A post's comments in jsdom, where a read answers before React draws it as begun: the end, still
  // in reach, stayed watched by an observer that had reported it once and spoke no more.
  it('looks at the end again when a page lands with no loading drawn, by the cursor it moved', async () => {
    const asked = vi.fn();
    render(<InstantList withCursor asked={asked} />);
    await turnTheWheel();
    await advance(200);
    expect(asked.mock.calls.map(([page]) => page)).toEqual([2, 3, 4]);
    expect(pagesDrawn()).toBe(4);
    cleanup();

    // The positive control: without the cursor the same list stops after one page.
    const stalled = vi.fn();
    render(<InstantList withCursor={false} asked={stalled} />);
    await turnTheWheel();
    await advance(200);
    expect(stalled.mock.calls.map(([page]) => page)).toEqual([2]);
    expect(pagesDrawn()).toBe(2);
  });

  it('asks for nothing until the reader scrolls, then for each page while the end is in reach, until the list ends', async () => {
    const asked = vi.fn();
    render(<List asked={asked} />);
    // The end is in reach from the start (a tall window, or Back near the end): no gesture, no page.
    await advance(1_500);
    expect(asked).not.toHaveBeenCalled();

    await turnTheWheel();
    await advance(500);
    expect(asked.mock.calls.map(([page]) => page)).toEqual([2, 3, 4]);
    expect(pagesDrawn()).toBe(4);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    // Each from 600 px away, as Home and Marketplace ask.
    expect(created.length).toBeGreaterThan(0);
    expect(created.every((options) => options?.rootMargin === LOAD_MORE_ROOT_MARGIN)).toBe(true);
  });

  it('waits, after a page that pushed the end out of reach, for the end to come near again', async () => {
    const asked = vi.fn();
    render(<List asked={asked} />);
    await turnTheWheel();
    await advance(20);
    expect(asked.mock.calls.map(([page]) => page)).toEqual([2]);
    // The page lands and pushes the list's end out of reach.
    reach.now = false;
    await advance(1_000);
    expect(asked.mock.calls.map(([page]) => page)).toEqual([2]);
    expect(pagesDrawn()).toBe(2);

    await endComesNear();
    reach.now = false;
    await advance(1_000);
    expect(asked.mock.calls.map(([page]) => page)).toEqual([2, 3]);
    expect(pagesDrawn()).toBe(3);
  });

  it('asks for a failed page again after 2 s, then 8 s more, then leaves it to the button', async () => {
    const asked = vi.fn();
    const askedAt: number[] = [];
    render(<List asked={(page) => { asked(page); askedAt.push(Date.now()); }} answers={['fail', 'fail', 'fail', 'fail']} />);
    await turnTheWheel();
    await advance(200);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Could not load more.');

    await advance(15_000);
    expect(asked).toHaveBeenCalledTimes(3);
    const waits = [askedAt[1] - askedAt[0], askedAt[2] - askedAt[1]];
    // Each wait counts from the moment the failed read ended, 50 ms after it was asked.
    expect(waits[0]).toBeGreaterThanOrEqual(2_000);
    expect(waits[0]).toBeLessThan(2_200);
    expect(waits[1]).toBeGreaterThanOrEqual(8_000);
    expect(waits[1]).toBeLessThan(8_200);

    await advance(120_000);
    expect(asked).toHaveBeenCalledTimes(3);

    // The button asks, and a page that lands starts the count over.
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await advance(100);
    expect(asked).toHaveBeenCalledTimes(4);
    expect(pagesDrawn()).toBe(1);
    // The fourth failed too, by the press: still left to the button.
    await advance(30_000);
    expect(asked).toHaveBeenCalledTimes(4);
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await advance(500);
    // That one landed, and the end still in reach brought the rest without a wait.
    expect(pagesDrawn()).toBe(4);
    expect(asked).toHaveBeenCalledTimes(7);
  });

  it('asks for a failed page again at once when the connection comes back', async () => {
    const asked = vi.fn();
    render(<List asked={asked} answers={['fail', 'fail', 'fail']} />);
    await turnTheWheel();
    await advance(15_000);
    expect(asked).toHaveBeenCalledTimes(3);
    await advance(30_000);
    expect(asked).toHaveBeenCalledTimes(3);

    await act(async () => {
      window.dispatchEvent(new Event('online'));
      await vi.advanceTimersByTimeAsync(0);
    });
    await advance(500);
    expect(asked.mock.calls.length).toBeGreaterThanOrEqual(4);
    expect(pagesDrawn()).toBe(4);
  });

  it('asks for nothing while the list holds its next page, and asks once it lets go', async () => {
    const asked = vi.fn();
    const { rerender } = render(<List asked={asked} held total={2} />);
    await turnTheWheel();
    await advance(1_000);
    expect(asked).not.toHaveBeenCalled();

    rerender(<List asked={asked} held={false} total={2} />);
    await advance(200);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(pagesDrawn()).toBe(2);
  });

  it('starts another list unscrolled', async () => {
    const asked = vi.fn();
    reach.now = false;
    const { rerender } = render(<List asked={asked} list="posts" />);
    await turnTheWheel();
    await advance(200);
    expect(asked).not.toHaveBeenCalled();

    // The saved tab, say: its end in reach, and nothing asked until the reader scrolls it.
    reach.now = true;
    rerender(<List asked={asked} list="saved" />);
    await advance(1_000);
    expect(asked).not.toHaveBeenCalled();
    await turnTheWheel();
    await advance(500);
    expect(asked).toHaveBeenCalled();
  });

  it('leaves every page to the button in a browser with no IntersectionObserver', async () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    const asked = vi.fn();
    render(<List asked={asked} total={2} />);
    await turnTheWheel();
    await advance(1_000);
    expect(asked).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await advance(100);
    expect(asked).toHaveBeenCalledTimes(1);
    expect(pagesDrawn()).toBe(2);
  });
});
