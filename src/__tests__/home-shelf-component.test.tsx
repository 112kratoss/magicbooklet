import { act, render, screen, within } from '@testing-library/react';
import type { ComponentPropsWithoutRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomeShelf, { HomeShelfPlaceholder } from '@/components/HomeShelf';
import InlineMediaVideo from '@/components/InlineMediaVideo';
import { HOME_SHELF_AUTO_ADVANCE_MS } from '@/lib/home-shelf-auto-advance';
import type { HomeShelfCreation, HomeShelfItem } from '@/lib/home-shelf';
import { formatHomeShelfPrice, homeShelfActionCopy } from '@/lib/home-shelf-copy';
import { forgetHomeShelfRemovalsForTests, removeFromHomeShelf } from '@/lib/home-shelf-removals';

vi.mock('next/link', () => ({
  default: ({ prefetch, ...props }: ComponentPropsWithoutRef<'a'> & { prefetch?: boolean }) => (
    <a {...props} data-prefetch={prefetch === undefined ? undefined : String(prefetch)} />
  ),
}));

// next/image needs the Next runtime; the poster's own markup is not under test.
vi.mock('@/components/OptimizedPreviewImage', () => ({
  OptimizedPreviewImage: ({ previewSrc }: { previewSrc: string }) => <span data-testid="poster" data-src={previewSrc} />,
}));

function creation(id: string, overrides: Partial<HomeShelfCreation> = {}): HomeShelfCreation {
  return {
    kind: 'creation',
    id,
    title: `Creation ${id}`,
    tool: 'video',
    posterUrl: `https://cdn.example.test/${id}/poster.webp`,
    posterThumbhash: null,
    clipUrl: `https://cdn.example.test/${id}/stream.mp4`,
    modelName: 'Grok Imagine',
    price: { kind: 'credits', credits: 15 },
    fitsWelcomeCredits: true,
    badge: null,
    creator: { id: 'creator-1', username: 'magicbooklet', name: 'Magicbooklet Team' },
    makeHref: `/create-video?remix=generation-${id}&remixPost=${id}`,
    ...overrides,
  };
}

const SHELF: HomeShelfItem[] = [creation('a'), creation('b'), creation('c')];

type ObserverCallback = (entries: Array<{ target: Element; intersectionRatio: number; isIntersecting: boolean }>) => void;

/** Every observer the page made: the shelf's watches its cards, a playing clip watches itself. */
let observers: Array<{ callback: ObserverCallback; elements: Element[] }> = [];

function stubMatchMedia({ reduceMotion = false }: { reduceMotion?: boolean } = {}) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('prefers-reduced-motion') && reduceMotion,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

beforeEach(() => {
  observers = [];
  forgetHomeShelfRemovalsForTests();
  stubMatchMedia();
  vi.stubGlobal('IntersectionObserver', class {
    private readonly record: { callback: ObserverCallback; elements: Element[] };
    constructor(callback: ObserverCallback) {
      this.record = { callback, elements: [] };
      observers.push(this.record);
    }
    observe(element: Element) {
      this.record.elements.push(element);
    }
    disconnect() {
      observers = observers.filter((record) => record !== this.record);
    }
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** Reports to the observer watching the shelf's cards how much of each is in view. */
function reportVisible(ratios: Record<string, number>) {
  const shelf = observers.find((record) => record.elements.some((element) => (element as HTMLElement).dataset.clipId));
  act(() => {
    shelf?.callback(shelf.elements.map((target) => {
      const ratio = ratios[(target as HTMLElement).dataset.clipId ?? ''] ?? 0;
      return { target, intersectionRatio: ratio, isIntersecting: ratio > 0 };
    }));
  });
}

/**
 * Reports to the observers a mounted clip has of its own (HoverVideo's, and the
 * page's one-clip rule's) that it is on screen: HoverVideo attaches the source only then.
 */
function reportClipOnScreen() {
  const watchers = observers.filter((record) => record.elements.some((element) => element.tagName === 'VIDEO'));
  act(() => {
    for (const watcher of watchers) {
      watcher.callback(watcher.elements.map((target) => ({ target, intersectionRatio: 1, isIntersecting: true })));
    }
  });
}

describe('HomeShelf', () => {
  it('draws nothing for an empty shelf', () => {
    const { container } = render(<HomeShelf items={[]} offerFreeToTry />);

    expect(container).toBeEmptyDOMElement();
  });

  it('links each creation to its remix and ends on the tools', () => {
    render(<HomeShelf items={SHELF} offerFreeToTry={false} />);

    const shelf = screen.getByRole('region', { name: 'Make this' });
    const links = within(shelf).getAllByRole('link');
    expect(links.map((link) => link.getAttribute('href'))).toEqual([
      '/showcase',
      '/create-video?remix=generation-a&remixPost=a',
      '/create-video?remix=generation-b&remixPost=b',
      '/create-video?remix=generation-c&remixPost=c',
      '/create-image',
      '/create-video',
      '/create-motion',
    ]);
    expect(links.every((link) => link.getAttribute('data-prefetch') === 'false')).toBe(true);
  });

  it('shows one badge: a launch over "Free to try", and "Free to try" only when offered', () => {
    const { rerender } = render(
      <HomeShelf items={[creation('a', { badge: 'new-model' }), creation('b'), creation('c', { fitsWelcomeCredits: false })]} offerFreeToTry />,
    );
    const cards = () => screen.getAllByRole('link').filter((link) => link.getAttribute('href')?.startsWith('/create-video?'));

    expect(cards()[0]).toHaveTextContent('New model');
    expect(cards()[0]).not.toHaveTextContent('Free to try');
    expect(cards()[1]).toHaveTextContent('Free to try');
    expect(cards()[2]).not.toHaveTextContent('Free to try');

    // "Free to try" is the welcome promise, which the root's mark hides where it was spent; a launch is not.
    expect(screen.getByText('Free to try')).toHaveClass('welcome-promise-only');
    expect(screen.getByText('New model')).not.toHaveClass('welcome-promise-only');

    rerender(<HomeShelf items={SHELF} offerFreeToTry={false} />);
    expect(screen.queryByText('Free to try')).toBeNull();
  });

  // Owner, 2026-11-09: signed up, claimed, signed out, and still offered the credits (#738's rule).
  it('offers nothing "Free to try" where this browser’s account has had the welcome credits', () => {
    window.localStorage.setItem('magicbooklet.welcome-promise.spent.v1', '2026-11-09T10:00:00.000Z');
    try {
      render(<HomeShelf items={[creation('a', { badge: 'new-model' }), creation('b'), creation('c')]} offerFreeToTry />);
      expect(screen.queryByText('Free to try')).toBeNull();
      expect(screen.getByText('New model')).toBeInTheDocument();
    } finally {
      window.localStorage.removeItem('magicbooklet.welcome-promise.spent.v1');
    }
  });

  it('plays the clip of the first card in view only, and hands it on, on a touch screen as with a mouse', () => {
    // jsdom reads as a hidden tab; the clip plays only on a visible one. No
    // pointer is asked about: a phone plays the clip in view as a mouse does.
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    const { container } = render(<HomeShelf items={SHELF} offerFreeToTry={false} />);
    expect(container.querySelectorAll('video')).toHaveLength(0);

    // Each drawn card plays under its own id: the ring draws a creation twice
    // once the row cycles, and either copy may be the first clip card in view.
    reportVisible({ 'creation-a:0:0': 1, 'creation-b:0:0': 1, 'creation-c:0:0': 0.2 });
    expect(container.querySelectorAll('video')).toHaveLength(1);
    reportClipOnScreen();
    expect(container.querySelector('video')).toHaveAttribute('src', 'https://cdn.example.test/a/stream.mp4');
    // No poster on the clip: the optimized one under it shows until a frame does.
    expect(container.querySelector('video')).not.toHaveAttribute('poster');

    reportVisible({ 'creation-a:0:0': 0.1, 'creation-b:0:0': 1, 'creation-c:0:0': 1 });
    reportClipOnScreen();
    expect(container.querySelector('video')).toHaveAttribute('src', 'https://cdn.example.test/b/stream.mp4');
  });

  it('leaves a feed clip at least half on screen playing: the shelf’s clip waits behind it', () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.spyOn(HTMLVideoElement.prototype, 'getBoundingClientRect').mockReturnValue({ top: 10, bottom: 210, left: 0, right: 300, width: 300, height: 200 } as DOMRect);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', { configurable: true, value: true });
    });
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
      Object.defineProperty(this, 'paused', { configurable: true, value: false });
      this.dispatchEvent(new Event('play'));
      return Promise.resolve();
    });
    const { container } = render(<><InlineMediaVideo src="/feed.mp4" autoPlay data-testid="feed" /><HomeShelf items={SHELF} offerFreeToTry={false} /></>);
    const feed = screen.getByTestId('feed') as HTMLVideoElement;
    act(() => { void feed.play(); });

    reportVisible({ 'creation-a:0:0': 1, 'creation-b:0:0': 1 });
    reportClipOnScreen();
    const clip = [...container.querySelectorAll('video')].find((video) => video !== feed);
    expect(clip).toHaveAttribute('src', 'https://cdn.example.test/a/stream.mp4');
    expect(feed.paused).toBe(false);
    expect(clip?.paused).toBe(true);
  });

  it('lets a card go when the viewer blocks, hides or reports it in the feed, and the row when too few are left', () => {
    const items = ['a', 'b', 'c', 'd'].map((id) => creation(id, { creator: { id: `creator-${id}`, username: id, name: id } }));
    render(<HomeShelf items={items} offerFreeToTry={false} />);
    const cardLinks = () => screen.queryAllByRole('link').filter((link) => link.getAttribute('href')?.includes('remix='));
    expect(cardLinks()).toHaveLength(4);

    act(() => removeFromHomeShelf({ creatorId: 'creator-b' }));
    expect(cardLinks().map((link) => link.getAttribute('href'))).not.toContain('/create-video?remix=generation-b&remixPost=b');
    expect(cardLinks()).toHaveLength(3);

    act(() => removeFromHomeShelf({ postId: 'c' }));
    expect(screen.queryByRole('region', { name: 'Make this' })).toBeNull();
  });

  it('plays nothing under Reduce Motion', () => {
    stubMatchMedia({ reduceMotion: true });
    const { container } = render(<HomeShelf items={SHELF} offerFreeToTry={false} />);

    reportVisible({ a: 1, b: 1, c: 1 });

    expect(container.querySelectorAll('video')).toHaveLength(0);
  });

  it('draws the offers it is given in their place', () => {
    render(<HomeShelf
      items={[
        creation('a'),
        creation('b'),
        { kind: 'action', id: 'post' },
        creation('c'),
        { kind: 'action', id: 'invite', inviterPercent: 5, inviteePercent: 5 },
      ]}
      offerFreeToTry={false}
    />);

    const hrefs = screen.getAllByRole('link').map((link) => link.getAttribute('href'));
    expect(hrefs.indexOf('/post/new')).toBe(hrefs.indexOf('/create-video?remix=generation-b&remixPost=b') + 1);
    expect(hrefs.indexOf('/invite')).toBe(hrefs.indexOf('/create-image') - 1);
  });

  it('lays out offers and the tools tile as columns, and creations as pictures', () => {
    const { container } = render(<HomeShelf items={[...SHELF, { kind: 'action', id: 'post' }]} offerFreeToTry={false} />);

    // The shelf's named classes carry the display: a utility on these elements
    // would lose to the unlayered rule in globals.css.
    const offer = screen.getAllByRole('link').find((link) => link.getAttribute('href') === '/post/new')!;
    expect(offer.className).toContain('home-shelf-card--stack');
    expect(offer.className).not.toMatch(/(^|\s)flex(\s|$)/);
    expect(container.querySelectorAll('.home-shelf-card--media')).toHaveLength(3);
  });

  it('holds the row with the same classes while it streams', () => {
    const { container } = render(<HomeShelfPlaceholder />);

    expect(container.querySelector('.home-shelf-track')).not.toBeNull();
    expect(container.querySelectorAll('.home-shelf-card')).toHaveLength(4);
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('formatHomeShelfPrice', () => {
  it('names credits, motion pricing, or nothing', () => {
    expect(formatHomeShelfPrice({ kind: 'credits', credits: 15 })).toBe('15 credits');
    expect(formatHomeShelfPrice({ kind: 'credits', credits: 1 })).toBe('1 credit');
    expect(formatHomeShelfPrice({ kind: 'clip-length' })).toBe('Priced by clip length');
    expect(formatHomeShelfPrice(null)).toBeNull();
  });
});

describe('homeShelfActionCopy', () => {
  it('states the live referral terms to the cent, leaving out a side that earns nothing', () => {
    expect(homeShelfActionCopy({ kind: 'action', id: 'invite', inviterPercent: 5, inviteePercent: 5 }).body)
      .toBe('You get 5% of their top-ups in credits. They get 5% extra on their first.');
    expect(homeShelfActionCopy({ kind: 'action', id: 'invite', inviterPercent: 7.25, inviteePercent: 0 }).body)
      .toBe('You get 7.25% of their top-ups in credits.');
  });

  it('states the creator share the sell page promises', () => {
    expect(homeShelfActionCopy({ kind: 'action', id: 'earn', creatorSharePercent: 85 })).toMatchObject({
      title: 'Earn from your prompts',
      body: 'Add a recipe to a post, set a price, and keep 85% of each sale.',
      href: '/marketplace/sell',
    });
  });
});

/**
 * The cycle, which every other test here leaves unrendered.
 *
 * jsdom ships no `ResizeObserver`, so the row's own measuring effect returns
 * early and `setCoversRow` is false for the whole file — which means the copy
 * set, the fold and the arrows are never drawn, and a fault in any of them
 * passes. One was: the mobile election read the row as one set while two were
 * drawn and went on playing a card the cycle had carried off screen.
 */
describe('HomeShelf, once the row is wide enough to cycle', () => {
  const CARD = 150;
  const GAP = 12;
  const STEP = CARD + GAP;
  /** The lineup plus the tools tile: what `cardCount` counts. */
  const SET_WIDTH = STEP * (SHELF.length + 1);

  /** Lays the track out as a browser would and tells the row its size. */
  function layOutTrack() {
    const track = document.querySelector<HTMLElement>('.home-shelf-track')!;
    Object.defineProperty(track, 'clientWidth', { value: 400, configurable: true });
    // The ring draws the lineup three times.
    Object.defineProperty(track, 'scrollWidth', { value: SET_WIDTH * 3 - GAP, configurable: true });
    [...track.children].forEach((child, index) => {
      Object.defineProperty(child, 'offsetLeft', { value: index * STEP, configurable: true });
      Object.defineProperty(child, 'offsetWidth', { value: CARD, configurable: true });
    });
    track.scrollTo = vi.fn() as unknown as typeof track.scrollTo;
    track.scrollBy = vi.fn() as unknown as typeof track.scrollBy;
    act(() => { resize?.(); });
    return track;
  }

  let resize: (() => void) | undefined;

  beforeEach(() => {
    resize = undefined;
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { resize = callback; }
      observe() {}
      disconnect() {}
    });
  });

  it('draws every card three times, each a real card that can play, and lets the keyboard reach each once', () => {
    render(<HomeShelf items={SHELF} offerFreeToTry={false} />);
    const track = layOutTrack();

    // One drawing per card plus the tools tile, drawn three times.
    expect(track.children).toHaveLength((SHELF.length + 1) * 3);
    // Every creation in every drawing can play, under an id of its own: a
    // clip coming round again plays as soon as it is first in view.
    const clipIds = [...track.querySelectorAll<HTMLElement>('[data-clip-id]')].map((card) => card.dataset.clipId);
    expect(clipIds).toEqual([
      'creation-a:0:0', 'creation-b:0:0', 'creation-c:0:0',
      'creation-a:1:0', 'creation-b:1:0', 'creation-c:1:0',
      'creation-a:2:0', 'creation-b:2:0', 'creation-c:2:0',
    ]);
    // At the start of the row the first drawing is the one in view, so it is
    // the one the keyboard and assistive technology reach.
    const hidden = [...track.children].map((child) => child.getAttribute('aria-hidden') === 'true');
    expect(hidden).toEqual([false, false, false, false, ...Array(8).fill(true)]);
  });

  /** Makes the row's scroll events fire as a browser with `scrollend` fires them. */
  function withScrollEnd(run: () => void) {
    Object.defineProperty(window, 'onscrollend', { value: null, configurable: true, writable: true });
    try {
      run();
    } finally {
      delete (window as { onscrollend?: unknown }).onscrollend;
    }
  }

  it('turns the cards behind the left edge to the end once the row settles past the middle, leaving the playing clip alone', () => {
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    withScrollEnd(() => {
      const { container } = render(<HomeShelf items={SHELF} offerFreeToTry={false} />);
      const track = layOutTrack();
      // Six steps along, one past the middle stop of a 12-card track: the dance
      // of the second drawing is the first card in view, and its clip plays.
      track.scrollLeft = 6 * STEP;
      reportVisible({ 'creation-c:1:0': 1 });
      reportClipOnScreen();
      const playing = container.querySelector('video');
      expect(playing).not.toBeNull();

      act(() => { track.dispatchEvent(new Event('scrollend')); });
      const clipIds = [...track.querySelectorAll<HTMLElement>('[data-clip-id]')].map((card) => card.dataset.clipId);
      // The row's first card, long off the left edge, is drawn again at the end,
      // and the row is set a step back, which shows the same picture.
      expect(clipIds[0]).toBe('creation-b:0:0');
      expect(clipIds[clipIds.length - 1]).toBe('creation-a:0:1');
      expect(track.scrollLeft).toBe(5 * STEP);
      // On a card's edge, so snapping is never suspended.
      expect(track.style.scrollSnapType).toBe('');
      // The card on screen is the same element, and so is its playing clip.
      expect(container.querySelector('video')).toBe(playing);
    });
  });

  it('turns from the end of the track without snapping, then glides onto the next card edge', () => {
    withScrollEnd(() => {
      render(<HomeShelf items={SHELF} offerFreeToTry={false} />);
      const track = layOutTrack();
      // The end: 12 cards of 150 and their gaps, less the 400 the row shows.
      const end = 12 * CARD + 11 * GAP - 400;
      track.scrollLeft = end;
      act(() => { track.dispatchEvent(new Event('scrollend')); });

      // Four stops past the middle: four cards turned, the same picture, which
      // is no card's edge — so snapping is off while the row glides onto one.
      expect(track.scrollLeft).toBe(end - 4 * STEP);
      expect(track.style.scrollSnapType).toBe('none');
      const glide = Math.ceil((end - 4 * STEP) / STEP) * STEP;
      expect(track.scrollTo).toHaveBeenLastCalledWith({ left: glide, behavior: 'smooth' });

      // A settle before it arrives (the turn's own instant scroll) changes nothing...
      act(() => { track.dispatchEvent(new Event('scrollend')); });
      expect(track.style.scrollSnapType).toBe('none');
      // ...and once it is on the edge, snapping is back.
      track.scrollLeft = glide;
      act(() => { track.dispatchEvent(new Event('scrollend')); });
      expect(track.style.scrollSnapType).toBe('');
    });
  });

  it('without scrollend, never turns under a finger resting on the row, and turns once it lifts', () => {
    vi.useFakeTimers();
    try {
      render(<HomeShelf items={SHELF} offerFreeToTry={false} />);
      const track = layOutTrack();
      const touch = (type: string, touches: number) => Object.assign(new Event(type, { bubbles: true }), {
        touches: Array.from({ length: touches }),
      });
      // A drag past the middle, then the finger rests: no scroll events come.
      act(() => { track.dispatchEvent(touch('touchstart', 1)); });
      track.scrollLeft = 6 * STEP;
      act(() => { track.dispatchEvent(new Event('scroll')); });
      act(() => { vi.advanceTimersByTime(400); });
      expect(track.querySelector('[data-clip-id]')?.getAttribute('data-clip-id')).toBe('creation-a:0:0');

      // It lifts: the pause after it is the rest, and the ring turns.
      act(() => { track.dispatchEvent(touch('touchend', 0)); });
      act(() => { vi.advanceTimersByTime(150); });
      expect(track.querySelector('[data-clip-id]')?.getAttribute('data-clip-id')).toBe('creation-b:0:0');
      expect(track.scrollLeft).toBe(5 * STEP);
    } finally {
      vi.useRealTimers();
    }
  });

  it('goes on stepping after a glide that never arrived, and never steps under a resting finger', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
    try {
      withScrollEnd(() => {
        render(<HomeShelf items={SHELF} offerFreeToTry={false} />);
        const track = layOutTrack();
        reportShelfOnScreen();
        const steps = () => (track.scrollTo as unknown as ReturnType<typeof vi.fn>).mock.calls.length;

        // A step starts its glide, and something cuts it short (the focus scrolled
        // a card into view): the row comes to rest away from where it was going.
        act(() => { vi.advanceTimersByTime(HOME_SHELF_AUTO_ADVANCE_MS); });
        expect(steps()).toBe(1);
        track.scrollLeft = 100;
        act(() => { track.dispatchEvent(new Event('scrollend')); });
        // Once the glide has had its time the row settles anyway, and steps on.
        act(() => { vi.advanceTimersByTime(HOME_SHELF_AUTO_ADVANCE_MS); });
        expect(steps()).toBe(2);

        // A finger resting on the row holds the step; lifting it lets the row go on.
        track.scrollLeft = STEP;
        act(() => { track.dispatchEvent(new Event('scrollend')); });
        const touch = (type: string, touches: number) => Object.assign(new Event(type, { bubbles: true }), {
          touches: Array.from({ length: touches }),
        });
        act(() => { track.dispatchEvent(touch('touchstart', 1)); });
        act(() => { vi.advanceTimersByTime(HOME_SHELF_AUTO_ADVANCE_MS * 2); });
        expect(steps()).toBe(2);
        act(() => { track.dispatchEvent(touch('touchend', 0)); });
        act(() => { vi.advanceTimersByTime(HOME_SHELF_AUTO_ADVANCE_MS); });
        expect(steps()).toBe(3);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  /** A touch event, with a finger still down on each of `targets`. */
  function fingers(type: string, ...targets: EventTarget[]) {
    return Object.assign(new Event(type, { bubbles: true }), {
      touches: targets.map((target) => ({ target })),
    });
  }

  it('lets the row go once no finger on it is left, whatever rests elsewhere on the page', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
    try {
      withScrollEnd(() => {
        render(<HomeShelf items={SHELF} offerFreeToTry={false} />);
        const track = layOutTrack();
        reportShelfOnScreen();
        const steps = () => (track.scrollTo as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
        const card = track.querySelector('a')!;

        // One finger goes down on a card, a second on the page beside the row.
        act(() => { card.dispatchEvent(fingers('touchstart', card)); });
        act(() => { document.body.dispatchEvent(fingers('touchstart', card, document.body)); });
        act(() => { vi.advanceTimersByTime(HOME_SHELF_AUTO_ADVANCE_MS * 2); });
        expect(steps()).toBe(0);

        // The one on the row lifts first. The other's touchend will go where it
        // went down, never to the row, so the row is let go now.
        act(() => { card.dispatchEvent(fingers('touchend', document.body)); });
        act(() => { vi.advanceTimersByTime(HOME_SHELF_AUTO_ADVANCE_MS); });
        expect(steps()).toBe(1);
      });
    } finally {
      vi.useRealTimers();
    }
  });

  it('without scrollend, never turns under a finger when a glide it waited for has had its time', () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
    try {
      render(<HomeShelf items={SHELF} offerFreeToTry={false} />);
      const track = layOutTrack();
      reportShelfOnScreen();
      const firstClip = () => track.querySelector('[data-clip-id]')?.getAttribute('data-clip-id');

      // A step starts its glide, and the row comes to rest past the middle before
      // it arrives: the settle waits for the glide, and will look again once it
      // has had its time.
      act(() => { vi.advanceTimersByTime(HOME_SHELF_AUTO_ADVANCE_MS); });
      track.scrollLeft = 6 * STEP;
      act(() => { track.dispatchEvent(new Event('scroll')); });
      act(() => { vi.advanceTimersByTime(150); });
      expect(firstClip()).toBe('creation-a:0:0');

      // A finger goes down on the row and rests there past that time: the row is
      // the viewer's, and nothing turns under it.
      act(() => { track.dispatchEvent(fingers('touchstart', track)); });
      act(() => { vi.advanceTimersByTime(1500); });
      expect(firstClip()).toBe('creation-a:0:0');
      expect(track.scrollLeft).toBe(6 * STEP);

      // It lifts: the pause after it is the rest, and the ring turns.
      act(() => { track.dispatchEvent(fingers('touchend')); });
      act(() => { vi.advanceTimersByTime(150); });
      expect(firstClip()).toBe('creation-b:0:0');
      expect(track.scrollLeft).toBe(5 * STEP);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never turns away the card holding the focus', () => {
    withScrollEnd(() => {
      render(<HomeShelf items={SHELF} offerFreeToTry={false} />);
      const track = layOutTrack();
      // A keyboard focused the row's first card, then scrolled it off the left.
      act(() => { track.querySelector<HTMLElement>('a')!.focus(); });
      track.scrollLeft = 6 * STEP;
      act(() => { track.dispatchEvent(new Event('scrollend')); });
      expect(track.querySelector('[data-clip-id]')?.getAttribute('data-clip-id')).toBe('creation-a:0:0');
      expect(track.scrollLeft).toBe(6 * STEP);
    });
  });

  /** Tells the observer watching the whole shelf that it is on screen. */
  function reportShelfOnScreen() {
    const section = document.querySelector('.home-shelf')!;
    const watcher = observers.find((record) => record.elements.includes(section));
    act(() => {
      watcher?.callback([{ target: section, intersectionRatio: 1, isIntersecting: true }]);
    });
  }

  it('holds the loop while the pointer is on an arrow, which is a control for moving the row', () => {
    vi.useFakeTimers();
    try {
      render(<HomeShelf items={SHELF} offerFreeToTry={false} />);
      const track = layOutTrack();
      reportShelfOnScreen();

      // The control: left alone, the row steps itself.
      act(() => { vi.advanceTimersByTime(HOME_SHELF_AUTO_ADVANCE_MS); });
      expect(track.scrollTo).toHaveBeenCalled();
      (track.scrollTo as unknown as ReturnType<typeof vi.fn>).mockClear();

      // A pointer on the back arrow — in the header, not the row — must hold
      // the loop, or the step undoes the press within four seconds.
      const back = screen.getByRole('button', { name: 'Scroll the shelf back' });
      act(() => { back.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })); });
      act(() => { vi.advanceTimersByTime(HOME_SHELF_AUTO_ADVANCE_MS * 2); });
      expect(track.scrollTo).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('goes on holding the loop for an arrow that still has the focus after the mouse leaves', () => {
    vi.useFakeTimers();
    try {
      render(<HomeShelf items={SHELF} offerFreeToTry={false} />);
      const track = layOutTrack();
      reportShelfOnScreen();
      const back = screen.getByRole('button', { name: 'Scroll the shelf back' });

      // Clicking with a mouse brings the pointer and the focus together.
      act(() => { back.dispatchEvent(new MouseEvent('pointerover', { bubbles: true })); });
      act(() => { back.focus(); });
      // The mouse goes; the arrow is still the focused control.
      act(() => { back.dispatchEvent(new MouseEvent('pointerout', { bubbles: true })); });

      (track.scrollTo as unknown as ReturnType<typeof vi.fn>).mockClear();
      act(() => { vi.advanceTimersByTime(HOME_SHELF_AUTO_ADVANCE_MS * 2); });
      expect(track.scrollTo).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets the back arrow out of the start of the row by turning the ring the other way first', () => {
    render(<HomeShelf items={SHELF} offerFreeToTry={false} />);
    const track = layOutTrack();
    expect(track.scrollLeft).toBe(0);

    const back = screen.getByRole('button', { name: 'Scroll the shelf back' });
    expect(back).toBeEnabled();
    act(() => { back.click(); });

    // Three cards off the far end drawn again in front, and the row set three
    // steps on — the same picture — so the press has room to go back.
    const clipIds = [...track.querySelectorAll<HTMLElement>('[data-clip-id]')].map((card) => card.dataset.clipId);
    expect(clipIds[0]).toBe('creation-b:2:-1');
    expect(track.scrollLeft).toBe(3 * STEP);
    // Then back by nine tenths of the row, to the card edge nearest it.
    expect(track.scrollTo).toHaveBeenLastCalledWith({ left: STEP, behavior: 'smooth' });
  });
});
