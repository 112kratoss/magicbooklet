import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

import ShowcaseMediaCarousel from '@/app/showcase/ShowcaseMediaCarousel';
import { isFeedSoundMuted, setFeedSoundMuted } from '@/components/inline-video/feed-sound';
import { countFeedOverlayOpen } from '@/components/inline-video/feed-overlay';
import type { ShowcaseMediaItem } from '@/lib/showcase';

/**
 * Home's feed player (`inlineControls`), and the position its clip comes back
 * to. jsdom plays nothing: each test sets the
 * element's position, length, play state and readiness by hand (`fakeMedia`)
 * and fires the media events a browser would.
 */

interface ObserverRegistration {
  callback: IntersectionObserverCallback;
  options?: IntersectionObserverInit;
}

const observerRegistrations: ObserverRegistration[] = [];

class IntersectionObserverMock {
  readonly root = null;
  readonly rootMargin: string;
  readonly thresholds: readonly number[];

  constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
    observerRegistrations.push({ callback, options });
    this.rootMargin = options?.rootMargin ?? '0px';
    this.thresholds = Array.isArray(options?.threshold) ? options.threshold : [options?.threshold ?? 0];
  }

  disconnect = vi.fn();
  observe = vi.fn();
  takeRecords = vi.fn(() => []);
  unobserve = vi.fn();
}

/** The carousels' own view observers, one per carousel in render order. */
function playbackObservers() {
  return observerRegistrations.filter(({ options }) => Array.isArray(options?.threshold));
}

function scrollTo(visibility: 'in' | 'out', carouselIndex = 0) {
  const observer = playbackObservers()[carouselIndex];
  act(() => {
    observer.callback(
      [{
        isIntersecting: visibility === 'in',
        intersectionRatio: visibility === 'in' ? 1 : 0,
      } as IntersectionObserverEntry],
      {} as IntersectionObserver,
    );
  });
}

function createVideoItem(overrides: Partial<ShowcaseMediaItem> = {}): ShowcaseMediaItem {
  return {
    id: 'video-1',
    url: 'https://example.com/clip.mp4',
    previewUrl: 'https://example.com/clip-preview.webp',
    mediaKind: 'video',
    contentType: 'video/mp4',
    originalName: 'clip.mp4',
    width: 1080,
    height: 1350,
    durationSeconds: 22,
    sortOrder: 0,
    ...overrides,
  };
}

const LONG_CLIP_RENDITION = 'https://example.com/clip.feed.mp4';
const LONG_CLIP_TEASER = 'https://example.com/clip.teaser.mp4';

/** A 95-second clip as the server sends it once its rendition is ready: whole, with its teaser beside it. */
function longClip(overrides: Partial<ShowcaseMediaItem> = {}): ShowcaseMediaItem {
  return createVideoItem({
    durationSeconds: 95,
    renditionUrl: LONG_CLIP_RENDITION,
    teaserUrl: LONG_CLIP_TEASER,
    feedStreamUrl: LONG_CLIP_RENDITION,
    ...overrides,
  });
}

/** The browser's Save-Data switch (`navigator.connection.saveData`), which jsdom does not have. */
function stubSaveData(saveData: boolean) {
  const connection = Object.assign(new EventTarget(), { saveData });
  Object.defineProperty(navigator, 'connection', { configurable: true, get: () => connection });
}

interface FakeMedia {
  currentTime: number;
  duration: number;
  paused: boolean;
  readyState: number;
}

/** Puts the element's playback state in the test's hands. */
function fakeMedia(
  video: HTMLVideoElement,
  initial: Partial<FakeMedia> = {},
  { seeksLand = 'at once' }: { seeksLand?: 'at once' | 'when told' } = {},
): FakeMedia {
  const state: FakeMedia = { currentTime: 0, duration: Number.NaN, paused: true, readyState: 0, ...initial };
  Object.defineProperty(video, 'currentTime', {
    configurable: true,
    get: () => state.currentTime,
    set: (value: number) => {
      state.currentTime = value;
      // A browser says a seek has landed with `seeked`; here at once, unless the test lands it.
      if (seeksLand === 'at once') video.dispatchEvent(new Event('seeked'));
    },
  });
  Object.defineProperty(video, 'duration', { configurable: true, get: () => state.duration });
  Object.defineProperty(video, 'paused', { configurable: true, get: () => state.paused });
  Object.defineProperty(video, 'readyState', { configurable: true, get: () => state.readyState });
  return state;
}

function stubMediaQueries({ hover = true, reducedMotion = false } = {}) {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: (query === '(hover: hover)' && hover) || (query === '(prefers-reduced-motion: reduce)' && reducedMotion),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
}

/** A track 200 px wide starting 100 px from the window's left edge. */
/**
 * Focuses a button as the keyboard does (Tab), or as a click or a tap does in
 * Chrome: focused either way, but `:focus-visible` only from the keyboard.
 * Said outright, since jsdom guesses it from the events before, and earlier
 * tests leave pointer events in the same document.
 */
function focusAs(button: HTMLElement, from: 'keyboard' | 'press') {
  const matches = button.matches.bind(button);
  vi.spyOn(button, 'matches').mockImplementation((selector: string) => (
    selector === ':focus-visible' ? from === 'keyboard' : matches(selector)
  ));
  act(() => button.focus());
}

function layOutSlider(slider: HTMLElement) {
  slider.getBoundingClientRect = () => ({
    left: 100, right: 300, width: 200, top: 0, bottom: 16, height: 16, x: 100, y: 0, toJSON: () => ({}),
  }) as DOMRect;
  const setPointerCapture = vi.fn();
  slider.setPointerCapture = setPointerCapture;
  return { setPointerCapture };
}

function viewportOf(container: HTMLElement) {
  return container.querySelector<HTMLElement>('[data-showcase-media-viewport]')!;
}

/** The seek preview drawn above the track: its time label's box, which is positioned. */
function previewOf(label: string) {
  return screen.getByText(label, { exact: true }).parentElement!;
}

function controlsOf(container: HTMLElement) {
  return container.querySelector<HTMLElement>('[data-inline-video-controls]');
}

/** The grid's round Play badge: any Play icon that is not the bar's own button. */
function playBadges(container: HTMLElement) {
  return [...container.querySelectorAll('svg.lucide-play')].filter((icon) => !icon.closest('[data-inline-video-controls]'));
}

let playSpy: MockInstance<HTMLMediaElement['play']>;
let pauseSpy: MockInstance<HTMLMediaElement['pause']>;

beforeEach(() => {
  observerRegistrations.length = 0;
  vi.stubGlobal('IntersectionObserver', IntersectionObserverMock);
  stubMediaQueries();
  playSpy = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  pauseSpy = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
  // The seek preview frees its element's decoder with load() as it goes; jsdom has none.
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(1280);
  vi.spyOn(HTMLVideoElement.prototype, 'videoHeight', 'get').mockReturnValue(720);
  // jsdom lays nothing out: the shared playback hook takes a clip of no size for
  // one off screen and pauses it the moment it starts.
  vi.spyOn(HTMLVideoElement.prototype, 'getBoundingClientRect').mockReturnValue({
    left: 0, right: 400, width: 400, top: 0, bottom: 500, height: 500, x: 0, y: 0, toJSON: () => ({}),
  } as DOMRect);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  setFeedSoundMuted(true);
  delete (document as { fullscreenElement?: Element | null }).fullscreenElement;
  delete (document as { pictureInPictureElement?: Element | null }).pictureInPictureElement;
  delete (document as { hidden?: boolean }).hidden;
  delete (document as { visibilityState?: DocumentVisibilityState }).visibilityState;
  delete (navigator as { connection?: unknown }).connection;
});

/** Sends the page to the background or brings it back, as a switch of tabs does. */
function setPageHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  act(() => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

describe('Home’s feed player (inlineControls)', () => {
  it('draws the bar only for a feed that asks for it, in place of the Play badge', () => {
    const { container, unmount } = render(<ShowcaseMediaCarousel title="Clip title" mediaItems={[createVideoItem()]} />);
    expect(controlsOf(container)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Unmute' })).toBeNull();
    expect(screen.queryByRole('slider')).toBeNull();
    expect(playBadges(container)).toHaveLength(1);
    unmount();

    // The feed's pick, in view: the clip with its source, which carries the sound button.
    observerRegistrations.length = 0;
    const player = render(<ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />);
    scrollTo('in');
    expect(controlsOf(player.container)).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    expect(screen.getByRole('slider', { name: 'Seek' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unmute' })).toBeInTheDocument();
    // The server's length until the element reads its own.
    expect(screen.getByText('0:00 / 0:22')).toBeInTheDocument();
    expect(playBadges(player.container)).toHaveLength(0);
  });

  it('shows the bar while the pointer is over the frame or focus is inside it, and keeps the sound button', () => {
    const { container } = render(<ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />);
    scrollTo('in');
    const controls = controlsOf(container)!;
    const play = screen.getByRole('button', { name: 'Play' });
    const sound = screen.getByRole('button', { name: 'Unmute' });

    expect(play).toHaveClass('opacity-0');
    expect(controls).toHaveClass('pointer-events-none');
    // Alone over the picture, the sound button carries its own backdrop and takes presses.
    expect(sound).toHaveClass('pointer-events-auto', 'bg-black/65');
    expect(sound).not.toHaveClass('opacity-0');

    fireEvent.mouseEnter(viewportOf(container));
    expect(play).toHaveClass('opacity-100');
    expect(controls).toHaveClass('pointer-events-auto');
    expect(sound).toHaveClass('bg-transparent');

    fireEvent.mouseLeave(viewportOf(container));
    expect(play).toHaveClass('opacity-0');
    expect(controls).toHaveClass('pointer-events-none');

    act(() => play.focus());
    expect(play).toHaveClass('opacity-100');
  });

  it('leaves the pointer to show the bar: hovering no longer starts the clip', () => {
    const { container } = render(<ShowcaseMediaCarousel title="Clip title" inlineControls mediaItems={[createVideoItem()]} />);
    const video = container.querySelector('video')!;

    fireEvent.mouseEnter(viewportOf(container));
    expect(video).not.toHaveAttribute('src');
    expect(playSpy).not.toHaveBeenCalled();
  });

  it('plays the clip the feed elects, and a press plays one it did not', () => {
    const { container } = render(
      <>
        <ShowcaseMediaCarousel title="Elected" inlineControls autoPlayVideo mediaItems={[createVideoItem({ id: 'a', url: 'https://example.com/a.mp4' })]} />
        <ShowcaseMediaCarousel title="Passed by" inlineControls mediaItems={[createVideoItem({ id: 'b', url: 'https://example.com/b.mp4' })]} />
      </>,
    );
    const [elected, passedBy] = [...container.querySelectorAll('video')];
    scrollTo('in', 0);
    scrollTo('in', 1);

    expect(elected).toHaveAttribute('src', 'https://example.com/a.mp4');
    expect(elected.autoplay).toBe(true);
    expect(passedBy).not.toHaveAttribute('src');
    expect(playSpy.mock.contexts).toEqual([elected]);

    fireEvent.click(screen.getAllByRole('button', { name: 'Play' })[1]);
    expect(passedBy).toHaveAttribute('src', 'https://example.com/b.mp4');
    expect(playSpy.mock.contexts).toContain(passedBy);
    // The viewer's clip is theirs: once another clip's start pauses it, nothing hands back to it.
    expect(passedBy.autoplay).toBe(false);
  });

  it('pauses the elected clip for one the viewer starts, and hands back once that stops', async () => {
    const { container } = render(
      <>
        <ShowcaseMediaCarousel title="Elected" inlineControls autoPlayVideo mediaItems={[createVideoItem({ id: 'a', url: 'https://example.com/a.mp4' })]} />
        <ShowcaseMediaCarousel title="Passed by" inlineControls mediaItems={[createVideoItem({ id: 'b', url: 'https://example.com/b.mp4' })]} />
      </>,
    );
    const [elected, passedBy] = [...container.querySelectorAll('video')];
    scrollTo('in', 0);
    scrollTo('in', 1);
    const electedState = fakeMedia(elected, { paused: false, readyState: 4, duration: 22 });
    const passedByState = fakeMedia(passedBy, { readyState: 4, duration: 22 });
    elected.play = vi.fn(async () => {
      electedState.paused = false;
    });
    elected.pause = vi.fn(() => {
      electedState.paused = true;
    });
    passedBy.pause = vi.fn(() => {
      passedByState.paused = true;
    });
    fireEvent.play(elected);

    fireEvent.click(screen.getAllByRole('button', { name: 'Play' })[0]);
    passedByState.paused = false;
    fireEvent.play(passedBy);
    expect(elected.pause).toHaveBeenCalled();
    fireEvent.pause(elected);
    expect(screen.getAllByRole('button', { name: 'Play' })).toHaveLength(1);

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(passedBy.pause).toHaveBeenCalled();
    fireEvent.pause(passedBy);
    await waitFor(() => expect(elected.play).toHaveBeenCalled());
  });

  it('holds a viewer’s pause until the clip leaves the view', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />,
    );
    const video = container.querySelector('video')!;
    scrollTo('in');
    const media = fakeMedia(video, { paused: false, readyState: 4, duration: 22 });
    fireEvent.play(video);
    const playsBefore = playSpy.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    expect(pauseSpy).toHaveBeenCalled();
    media.paused = true;
    fireEvent.pause(video);
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    // Still the feed's choice and still in view, yet nothing starts it again;
    // its source stays, so its frame does too.
    expect(playSpy.mock.calls.length).toBe(playsBefore);
    expect(video).toHaveAttribute('src');

    scrollTo('out');
    expect(video).not.toHaveAttribute('src');
    scrollTo('in');
    expect(video).toHaveAttribute('src');
    expect(playSpy.mock.calls.length).toBeGreaterThan(playsBefore);
  });

  it('plays on a press under reduced motion, which only keeps clips from starting by themselves', () => {
    stubMediaQueries({ reducedMotion: true });
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />,
    );
    const video = container.querySelector('video')!;
    scrollTo('in');
    expect(video).not.toHaveAttribute('src');
    expect(playSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(video).toHaveAttribute('src');
    expect(playSpy).toHaveBeenCalled();
  });

  it('seeks by keyboard: arrows move five seconds, Home and End go to the ends', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />,
    );
    const video = container.querySelector('video')!;
    scrollTo('in');
    const media = fakeMedia(video, { currentTime: 6, readyState: 4, duration: 22 });
    fireEvent.timeUpdate(video);

    const slider = screen.getByRole('slider', { name: 'Seek' });
    expect(slider).toHaveAttribute('aria-valuemin', '0');
    expect(slider).toHaveAttribute('aria-valuemax', '22');
    expect(slider).toHaveAttribute('aria-valuenow', '6');
    expect(slider).toHaveAttribute('aria-valuetext', '0:06 of 0:22');
    expect(screen.getByText('0:06 / 0:22')).toBeInTheDocument();

    // The keys move the clip, not the page.
    expect(fireEvent.keyDown(slider, { key: 'ArrowRight' })).toBe(false);
    expect(media.currentTime).toBe(11);
    fireEvent.timeUpdate(video);
    expect(slider).toHaveAttribute('aria-valuenow', '11');
    expect(screen.getByText('0:11 / 0:22')).toBeInTheDocument();

    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(media.currentTime).toBe(6);
    fireEvent.keyDown(slider, { key: 'End' });
    expect(media.currentTime).toBe(22);
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(media.currentTime).toBe(0);
    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(media.currentTime).toBe(0);
  });

  it('seeks by pointer, captured while dragging, and shows the time under the pointer', () => {
    const onOpen = vi.fn();
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo onOpen={onOpen} mediaItems={[createVideoItem()]} />,
    );
    const video = container.querySelector('video')!;
    scrollTo('in');
    const media = fakeMedia(video, { readyState: 4, duration: 20 });
    fireEvent.loadedMetadata(video);
    const slider = screen.getByRole('slider', { name: 'Seek' });
    const { setPointerCapture } = layOutSlider(slider);

    fireEvent.pointerDown(slider, { clientX: 150, pointerId: 7, button: 0 });
    expect(setPointerCapture).toHaveBeenCalledWith(7);
    expect(media.currentTime).toBe(5);
    // The seek preview shows the time with a picture of the clip, drawn from
    // the stream that plays by an element of its own.
    const picture = previewOf('0:05').querySelector('video');
    expect(picture).not.toBeNull();
    expect(picture).not.toBe(video);
    expect(picture!.getAttribute('src')).toBe(video.getAttribute('src'));

    fireEvent.pointerMove(slider, { clientX: 250, pointerId: 7 });
    expect(media.currentTime).toBe(15);
    expect(slider).toHaveAttribute('aria-valuenow', '15');
    fireEvent.pointerUp(slider, { clientX: 250, pointerId: 7 });

    // Hovering after the drag only says where the pointer is.
    fireEvent.pointerMove(slider, { clientX: 200 });
    expect(media.currentTime).toBe(15);
    // Centred on the pointer: 100 px along, less half the 160 px box.
    expect(previewOf('0:10')).toHaveStyle({ left: '20px' });
    // Near an end the preview keeps inside the track.
    fireEvent.pointerMove(slider, { clientX: 101 });
    expect(previewOf('0:00')).toHaveStyle({ left: '0px' });

    fireEvent.pointerLeave(slider);
    expect(screen.queryByText('0:00')).toBeNull();
    fireEvent.click(slider);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('moves the fill with the playing clip between its time events while the bar shows', async () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />,
    );
    const video = container.querySelector('video')!;
    scrollTo('in');
    const media = fakeMedia(video, { paused: false, readyState: 4, duration: 20 });
    fireEvent.play(video);
    fireEvent.mouseEnter(viewportOf(container));
    const fill = screen.getByRole('slider', { name: 'Seek' }).querySelector<HTMLElement>('.bg-white')!;
    expect(fill.style.width).toBe('0%');

    // No time event: the element has simply played on.
    media.currentTime = 10;
    await waitFor(() => expect(fill.style.width).toBe('50%'));
  });

  it('starts a clip that has not loaded at the time pressed on its seek bar', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls mediaItems={[createVideoItem({ durationSeconds: 8 })]} />,
    );
    const video = container.querySelector('video')!;
    const slider = screen.getByRole('slider', { name: 'Seek' });
    layOutSlider(slider);

    fireEvent.pointerDown(slider, { clientX: 200, pointerId: 1, button: 0 });
    fireEvent.pointerUp(slider, { clientX: 200, pointerId: 1 });
    expect(video).toHaveAttribute('src', 'https://example.com/clip.mp4');
    expect(playSpy).toHaveBeenCalled();

    const media = fakeMedia(video, { readyState: 1, duration: 8 });
    fireEvent.loadedMetadata(video);
    expect(media.currentTime).toBe(4);
  });

  it('keeps the sound choice across clips for the visit', () => {
    const { container } = render(
      <>
        <ShowcaseMediaCarousel title="First" inlineControls autoPlayVideo mediaItems={[createVideoItem({ id: 'a', url: 'https://example.com/a.mp4' })]} />
        <ShowcaseMediaCarousel title="Second" inlineControls autoPlayVideo mediaItems={[createVideoItem({ id: 'b', url: 'https://example.com/b.mp4' })]} />
      </>,
    );
    scrollTo('in', 0);
    scrollTo('in', 1);
    const [first, second] = [...container.querySelectorAll('video')];
    expect(first.muted).toBe(true);
    expect(second.muted).toBe(true);

    fireEvent.click(screen.getAllByRole('button', { name: 'Unmute' })[0]);
    expect(isFeedSoundMuted()).toBe(false);
    expect(screen.getAllByRole('button', { name: 'Mute' })).toHaveLength(2);
    expect(first.muted).toBe(false);
    expect(second.muted).toBe(false);

    fireEvent.click(screen.getAllByRole('button', { name: 'Mute' })[1]);
    expect(screen.getAllByRole('button', { name: 'Unmute' })).toHaveLength(2);
    expect(first.muted).toBe(true);
    expect(second.muted).toBe(true);
  });

  it('starts muted, and says so, when the browser refuses to start a clip with sound', async () => {
    setFeedSoundMuted(false);
    playSpy.mockRejectedValueOnce(new DOMException('The page has not been used yet.', 'NotAllowedError'));
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />,
    );
    const video = container.querySelector('video')!;
    expect(video.muted).toBe(false);

    await act(async () => {
      playbackObservers()[0].callback(
        [{ isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry],
        {} as IntersectionObserver,
      );
    });

    expect(isFeedSoundMuted()).toBe(true);
    expect(video.muted).toBe(true);
    expect(screen.getByRole('button', { name: 'Unmute' })).toBeInTheDocument();
    // Started again, muted this time.
    expect(playSpy).toHaveBeenCalledTimes(2);
  });

  // The teaser plays only while a long clip has no full-length copy it can
  // stream (`resolvePostVideoFeedStreamUrl`).
  it('draws no seek bar, no time and no sound button for a teaser, the silent head of a longer clip', () => {
    render(
      <ShowcaseMediaCarousel
        title="Clip title"
        inlineControls
        autoPlayVideo
        mediaItems={[createVideoItem({
          durationSeconds: 95,
          teaserUrl: 'https://example.com/clip-teaser.mp4',
          feedStreamUrl: 'https://example.com/clip-teaser.mp4',
        })]}
      />,
    );
    scrollTo('in');
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.queryByText(/\d:\d\d \/ \d:\d\d/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Full screen' })).toBeInTheDocument();
    // A teaser has no sound to turn on.
    expect(screen.queryByRole('button', { name: 'Unmute' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mute' })).toBeNull();
  });

  it('plays the whole of a long clip the server sends in full, with its seek bar, its time and its sound', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[longClip()]} />,
    );
    scrollTo('in');
    expect(container.querySelector('video')).toHaveAttribute('src', LONG_CLIP_RENDITION);
    expect(screen.getByRole('slider', { name: 'Seek' })).toBeInTheDocument();
    expect(screen.getByText('0:00 / 1:35')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Unmute' }));
    expect(container.querySelector('video')!.muted).toBe(false);
    expect(screen.getByRole('button', { name: 'Mute' })).toBeInTheDocument();
  });

  // Owner, 2026-12-15: under Save-Data nothing starts by itself, and a press,
  // the viewer's own choice to spend the data, plays the whole clip.
  it('plays the whole of a long clip on a press under Save-Data, and nothing before it', () => {
    stubSaveData(true);
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[longClip()]} />,
    );
    const video = container.querySelector('video')!;
    scrollTo('in');
    // Save-Data starts nothing by itself.
    expect(video).not.toHaveAttribute('src');

    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(video).toHaveAttribute('src', LONG_CLIP_RENDITION);
    expect(video).not.toHaveAttribute('src', LONG_CLIP_TEASER);
    expect(playSpy).toHaveBeenCalled();
    expect(screen.getByRole('slider', { name: 'Seek' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unmute' })).toBeInTheDocument();
  });

  it('plays what the server sends under Save-Data for a clip with no teaser', () => {
    stubSaveData(true);
    const stream = 'https://example.com/clip.feed.mp4';
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Clip title"
        inlineControls
        mediaItems={[createVideoItem({ renditionUrl: stream, teaserUrl: null, feedStreamUrl: stream })]}
      />,
    );
    scrollTo('in');
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(container.querySelector('video')).toHaveAttribute('src', stream);
    expect(screen.getByRole('slider', { name: 'Seek' })).toBeInTheDocument();
  });

  it('streams nothing under Save-Data where the server left a long clip a poster', () => {
    stubSaveData(true);
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls mediaItems={[longClip({ feedStreamUrl: null })]} />,
    );
    expect(controlsOf(container)).toBeNull();
    expect(container.querySelector('video')).not.toHaveAttribute('src');
  });

  it('keeps the Play badge, and no player, for a clip with nothing to stream', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls mediaItems={[createVideoItem({ feedStreamUrl: null })]} />,
    );
    expect(controlsOf(container)).toBeNull();
    expect(playBadges(container)).toHaveLength(1);
  });

  it('never opens the post from the bar or the sound button; the rest of the frame still does', () => {
    const onOpen = vi.fn();
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo onOpen={onOpen} mediaItems={[createVideoItem()]} />,
    );
    scrollTo('in');
    const viewport = viewportOf(container);
    viewport.requestFullscreen = vi.fn().mockResolvedValue(undefined);
    fireEvent.mouseEnter(viewport);

    fireEvent.click(screen.getByRole('button', { name: 'Unmute' }));
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    fireEvent.click(screen.getByRole('slider', { name: 'Seek' }));
    fireEvent.click(screen.getByText('0:00 / 0:22'));
    fireEvent.click(controlsOf(container)!);
    fireEvent.click(screen.getByRole('button', { name: 'Play' }).querySelector('svg')!);
    expect(onOpen).not.toHaveBeenCalled();
    expect(viewport.requestFullscreen).toHaveBeenCalled();

    // The controls sit above the frame's own open button.
    expect(controlsOf(container)).toHaveClass('z-[5]');
    fireEvent.click(screen.getByRole('button', { name: 'Clip title' }));
    expect(onOpen).toHaveBeenCalledWith(0);
    fireEvent.click(container.querySelector('video')!);
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it('shows only the sound button on a device without hover, where a tap on the frame opens the post', () => {
    stubMediaQueries({ hover: false });
    const onOpen = vi.fn();
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo onOpen={onOpen} mediaItems={[createVideoItem()]} />,
    );
    scrollTo('in');
    fireEvent.mouseEnter(viewportOf(container));

    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull();
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Full screen' })).toBeNull();
    expect(container.querySelector('.bg-gradient-to-t')).toBeNull();
    expect(playBadges(container)).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Unmute' }));
    expect(screen.getByRole('button', { name: 'Mute' })).toBeInTheDocument();
    expect(onOpen).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Clip title' }));
    expect(onOpen).toHaveBeenCalledWith(0);
  });

  it('sits above the media dots of a post with several', () => {
    const { container } = render(
      <ShowcaseMediaCarousel
        title="Clip set"
        inlineControls
        mediaItems={[
          createVideoItem(),
          createVideoItem({ id: 'image-1', url: 'https://example.com/p.png', mediaKind: 'image', contentType: 'image/png', durationSeconds: null, sortOrder: 1 }),
        ]}
      />,
    );
    expect(controlsOf(container)).toHaveClass('bottom-12');
    expect(container.querySelector('.bg-gradient-to-t')).toHaveClass('h-32');

    // An image slide has no player.
    fireEvent.click(screen.getByRole('button', { name: 'Next media' }));
    expect(controlsOf(container)).toBeNull();
  });

  it('goes full screen with the frame, and there plays or pauses on a press instead of opening the post', () => {
    const onOpen = vi.fn();
    const exitFullscreen = vi.fn().mockResolvedValue(undefined);
    document.exitFullscreen = exitFullscreen;
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo onOpen={onOpen} mediaItems={[createVideoItem()]} />,
    );
    const viewport = viewportOf(container);
    viewport.requestFullscreen = vi.fn().mockResolvedValue(undefined);
    const video = container.querySelector('video')!;
    scrollTo('in');
    fakeMedia(video, { paused: false, readyState: 4, duration: 22 });

    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    expect(viewport.requestFullscreen).toHaveBeenCalled();

    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => viewport });
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(screen.getByRole('button', { name: 'Exit full screen' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clip title' }));
    expect(onOpen).not.toHaveBeenCalled();
    expect(pauseSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Exit full screen' }));
    expect(exitFullscreen).toHaveBeenCalled();
    delete (document as { exitFullscreen?: unknown }).exitFullscreen;
  });
});

describe('the player under the feed', () => {
  it('moves the clip one seek at a time while dragging, to the latest point, so the picture keeps up', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />,
    );
    const video = container.querySelector('video')!;
    scrollTo('in');
    const media = fakeMedia(video, { readyState: 4, duration: 20 }, { seeksLand: 'when told' });
    fireEvent.loadedMetadata(video);
    const slider = screen.getByRole('slider', { name: 'Seek' });
    layOutSlider(slider);

    fireEvent.pointerDown(slider, { clientX: 150, pointerId: 7, button: 0 });
    expect(media.currentTime).toBe(5);
    // Moves made while that seek is under way wait for it, and only the latest goes next.
    fireEvent.pointerMove(slider, { clientX: 160, pointerId: 7 });
    fireEvent.pointerMove(slider, { clientX: 170, pointerId: 7 });
    expect(media.currentTime).toBe(5);
    // The bar follows the pointer meanwhile.
    expect(slider).toHaveAttribute('aria-valuenow', '7');
    fireEvent(video, new Event('seeked'));
    expect(media.currentTime).toBe(7);
    fireEvent(video, new Event('seeked'));
    expect(media.currentTime).toBe(7);
  });

  it('shows where a drag let go while the seek there waits its turn', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />,
    );
    const video = container.querySelector('video')!;
    scrollTo('in');
    const media = fakeMedia(video, { readyState: 4, duration: 20, currentTime: 2 }, { seeksLand: 'when told' });
    fireEvent.loadedMetadata(video);
    const slider = screen.getByRole('slider', { name: 'Seek' });
    layOutSlider(slider);

    fireEvent.pointerDown(slider, { clientX: 150, pointerId: 7, button: 0 });
    fireEvent.pointerMove(slider, { clientX: 260, pointerId: 7 });
    fireEvent.pointerUp(slider, { pointerId: 7 });
    // The seek to 0:05 is still landing and the one to 0:16 waits behind it: the bar says where the clip is going.
    expect(media.currentTime).toBe(5);
    expect(slider).toHaveAttribute('aria-valuenow', '16');
    fireEvent(video, new Event('seeked'));
    expect(media.currentTime).toBe(16);
    fireEvent(video, new Event('seeked'));
    expect(slider).toHaveAttribute('aria-valuenow', '16');
  });

  it('keeps its place in the page while its frame is shown full screen, and gives it back after', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />,
    );
    scrollTo('in');
    const carousel = container.firstElementChild as HTMLElement;
    vi.spyOn(carousel, 'getBoundingClientRect').mockReturnValue({ height: 358.875 } as DOMRect);
    const viewport = viewportOf(container);
    viewport.requestFullscreen = vi.fn().mockResolvedValue(undefined);

    // The frame leaves the page's flow for the screen; the carousel would fold to nothing in its place.
    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    expect(carousel.style.minHeight).toBe('358.875px');
    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => viewport });
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(carousel.style.minHeight).toBe('358.875px');

    Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => null });
    act(() => {
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(carousel.style.minHeight).toBe('');
  });

  it('gives its place back at once when the browser refuses full screen', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />,
    );
    scrollTo('in');
    const carousel = container.firstElementChild as HTMLElement;
    vi.spyOn(carousel, 'getBoundingClientRect').mockReturnValue({ height: 358.875 } as DOMRect);
    viewportOf(container).requestFullscreen = vi.fn().mockRejectedValue(new Error('refused'));

    fireEvent.click(screen.getByRole('button', { name: 'Full screen' }));
    await act(async () => {});
    expect(carousel.style.minHeight).toBe('');
    expect(open).toHaveBeenCalled();
    open.mockRestore();
  });

  it('lets a pressed sound button go with its clip: only focus from the keyboard keeps it', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />,
    );
    scrollTo('in');
    const sound = screen.getByRole('button', { name: 'Unmute' });
    focusAs(sound, 'press');

    scrollTo('out');
    expect(container.querySelector('video')).not.toHaveAttribute('src');
    // Left on a still card, it would set the sound of whichever clip plays now.
    expect(screen.queryByRole('button', { name: 'Unmute' })).toBeNull();
  });

  it('drops a viewer’s play once the feed opens a post over it, and keeps it dropped after the post closes', () => {
    const props = { title: 'Clip title', inlineControls: true, mediaItems: [createVideoItem()] };
    const { container, rerender } = render(<ShowcaseMediaCarousel {...props} />);
    const video = container.querySelector('video')!;
    scrollTo('in');
    expect(video).not.toHaveAttribute('src');
    fireEvent.click(screen.getByRole('button', { name: 'Play' }));
    expect(video).toHaveAttribute('src');

    // The post opens over the feed: the clip lets go of its source, so nothing plays or sounds under it.
    pauseSpy.mockClear();
    act(() => countFeedOverlayOpen());
    expect(video).not.toHaveAttribute('src');
    expect(pauseSpy).toHaveBeenCalled();
    // Closed again, the press from before does not come back: the feed's own pick plays.
    rerender(<ShowcaseMediaCarousel {...props} />);
    expect(video).not.toHaveAttribute('src');
    rerender(<ShowcaseMediaCarousel {...props} autoPlayVideo />);
    expect(video).toHaveAttribute('src');
  });

  it('keeps a viewer’s pause through a post opened over the feed', () => {
    const props = { title: 'Clip title', inlineControls: true, mediaItems: [createVideoItem()] };
    const { container, rerender } = render(<ShowcaseMediaCarousel {...props} autoPlayVideo />);
    const video = container.querySelector('video')!;
    scrollTo('in');
    const media = fakeMedia(video, { paused: false, readyState: 4, duration: 22 });
    fireEvent.play(video);
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    media.paused = true;
    fireEvent.pause(video);
    const playsBefore = playSpy.mock.calls.length;

    // The post opens (the feed stops asking for the clip) and closes (it asks again).
    act(() => countFeedOverlayOpen());
    rerender(<ShowcaseMediaCarousel {...props} />);
    rerender(<ShowcaseMediaCarousel {...props} autoPlayVideo />);
    expect(playSpy.mock.calls.length).toBe(playsBefore);
    expect(video.autoplay).toBe(false);
    expect(screen.getByRole('button', { name: 'Play' })).toBeInTheDocument();
  });

  it('adds up arrow-key steps pressed faster than the seeks land', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem({ durationSeconds: 40 })]} />,
    );
    const video = container.querySelector('video')!;
    scrollTo('in');
    const media = fakeMedia(video, { readyState: 4, duration: 40, currentTime: 6 }, { seeksLand: 'when told' });
    fireEvent.loadedMetadata(video);
    const slider = screen.getByRole('slider', { name: 'Seek' });
    for (let press = 0; press < 4; press += 1) fireEvent.keyDown(slider, { key: 'ArrowRight' });
    // The first press's seek is under way; the next three wait behind it, each a step on from the last.
    expect(media.currentTime).toBe(11);
    fireEvent(video, new Event('seeked'));
    expect(media.currentTime).toBe(26);
  });

  it('keeps the sound button while it has keyboard focus, though its clip lets go of its source', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />,
    );
    scrollTo('in');
    const sound = screen.getByRole('button', { name: 'Unmute' });
    focusAs(sound, 'keyboard');
    scrollTo('out');
    expect(container.querySelector('video')).not.toHaveAttribute('src');
    expect(sound).toBeInTheDocument();
    expect(sound).toHaveFocus();
    act(() => sound.blur());
    expect(screen.queryByRole('button', { name: 'Unmute' })).toBeNull();
  });

  it('draws the sound button only on a clip with its source, so a still card never changes another’s sound', () => {
    stubMediaQueries({ hover: false });
    const props = { title: 'Clip title', inlineControls: true, mediaItems: [createVideoItem()] };
    const { rerender } = render(<ShowcaseMediaCarousel {...props} />);
    scrollTo('in');
    expect(screen.queryByRole('button', { name: 'Unmute' })).toBeNull();
    rerender(<ShowcaseMediaCarousel {...props} autoPlayVideo />);
    expect(screen.getByRole('button', { name: 'Unmute' })).toBeInTheDocument();
  });
});

describe('a feed clip that comes back', () => {
  it('continues where it stopped once its source is attached again; a feed without the player starts over', () => {
    for (const inlineControls of [true, false]) {
      observerRegistrations.length = 0;
      const { container, unmount } = render(
        <ShowcaseMediaCarousel title="Clip title" inlineControls={inlineControls} autoPlayVideo mediaItems={[createVideoItem({ durationSeconds: 8 })]} />,
      );
      const video = container.querySelector('video')!;
      scrollTo('in');
      const media = fakeMedia(video, { readyState: 4, duration: 8, currentTime: 4.25 });
      fireEvent.timeUpdate(video);

      scrollTo('out');
      expect(video).not.toHaveAttribute('src');

      // Attaching the source again starts the element over before its metadata is back.
      scrollTo('in');
      expect(video).toHaveAttribute('src');
      Object.assign(media, { readyState: 0, currentTime: 0, duration: Number.NaN });
      fireEvent.timeUpdate(video);
      Object.assign(media, { readyState: 1, duration: 8 });
      fireEvent.loadedMetadata(video);
      // Explore's tiles and a profile's keep starting from the top, as they did before Home's player.
      expect(media.currentTime).toBe(inlineControls ? 4.25 : 0);
      unmount();
    }
  });

  it('keeps the player’s time where it stopped while the source loads again, not 0:00', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" inlineControls autoPlayVideo mediaItems={[createVideoItem()]} />,
    );
    const video = container.querySelector('video')!;
    scrollTo('in');
    const media = fakeMedia(video, { readyState: 4, duration: 22, currentTime: 9 });
    fireEvent.timeUpdate(video);
    expect(screen.getByText('0:09 / 0:22')).toBeInTheDocument();

    scrollTo('out');
    scrollTo('in');
    Object.assign(media, { readyState: 0, currentTime: 0, duration: Number.NaN });
    fireEvent.emptied(video);
    fireEvent.timeUpdate(video);
    expect(screen.getByText('0:09 / 0:22')).toBeInTheDocument();

    Object.assign(media, { readyState: 1, duration: 22 });
    fireEvent.loadedMetadata(video);
    expect(media.currentTime).toBe(9);
  });

  it('starts over when it stopped at its very end, where it would only loop back', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Clip title" autoPlayVideo mediaItems={[createVideoItem({ durationSeconds: 8 })]} />,
    );
    const video = container.querySelector('video')!;
    scrollTo('in');
    const media = fakeMedia(video, { readyState: 4, duration: 8, currentTime: 7.8 });
    fireEvent.timeUpdate(video);
    scrollTo('out');
    scrollTo('in');
    Object.assign(media, { readyState: 1, currentTime: 0 });
    fireEvent.loadedMetadata(video);
    expect(media.currentTime).toBe(0);
  });
});

// Review of #1084 (2026-12-15): leaving the tab paused the feed's clip, and nothing played it again
// as the viewer came back. `feed-video-player.spec.ts` plays it in a browser.
describe('the feed’s clip and the tab', () => {
  function renderElectedAndPassedBy() {
    const { container } = render(
      <>
        <ShowcaseMediaCarousel title="Elected" inlineControls autoPlayVideo mediaItems={[createVideoItem({ id: 'a', url: 'https://example.com/a.mp4' })]} />
        <ShowcaseMediaCarousel title="Passed by" inlineControls mediaItems={[createVideoItem({ id: 'b', url: 'https://example.com/b.mp4' })]} />
      </>,
    );
    const [elected, passedBy] = [...container.querySelectorAll('video')];
    scrollTo('in', 0);
    scrollTo('in', 1);
    const electedState = fakeMedia(elected, { paused: false, readyState: 4, duration: 22 });
    const passedByState = fakeMedia(passedBy, { readyState: 4, duration: 22 });
    elected.pause = vi.fn(() => {
      electedState.paused = true;
    });
    passedBy.pause = vi.fn(() => {
      passedByState.paused = true;
    });
    fireEvent.play(elected);
    return { elected, electedState, passedBy, passedByState };
  }

  /** Counts the starts from here on, each one playing its clip. */
  function countPlays(video: HTMLVideoElement, state: FakeMedia) {
    const play = vi.fn(async () => {
      state.paused = false;
    });
    video.play = play;
    return play;
  }

  it('plays the clip again as the viewer comes back', () => {
    const { elected, electedState } = renderElectedAndPassedBy();

    setPageHidden(true);
    expect(elected.pause).toHaveBeenCalled();
    fireEvent.pause(elected);

    const plays = countPlays(elected, electedState);
    setPageHidden(false);
    expect(plays).toHaveBeenCalledOnce();
  });

  it('plays again only the clip that played as the viewer left: one another’s start had paused stays paused', () => {
    const { elected, electedState, passedBy, passedByState } = renderElectedAndPassedBy();
    // The viewer starts the other clip: the elected one waits behind it.
    fireEvent.click(screen.getAllByRole('button', { name: 'Play' })[0]);
    passedByState.paused = false;
    fireEvent.play(passedBy);
    expect(elected.pause).toHaveBeenCalled();
    fireEvent.pause(elected);

    setPageHidden(true);
    expect(passedBy.pause).toHaveBeenCalled();
    fireEvent.pause(passedBy);

    // Starting both would have the elected clip's start pause the viewer's.
    const electedPlays = countPlays(elected, electedState);
    const passedByPlays = countPlays(passedBy, passedByState);
    setPageHidden(false);
    expect(passedByPlays).toHaveBeenCalledOnce();
    expect(electedPlays).not.toHaveBeenCalled();
  });

  it('leaves paused a clip already paused as the viewer left, though the feed still wishes it played', () => {
    const { elected, electedState } = renderElectedAndPassedBy();
    // Paused by the keyboard's media keys, say: no press on the bar, so the feed still elects it.
    elected.pause();
    fireEvent.pause(elected);

    setPageHidden(true);
    const plays = countPlays(elected, electedState);
    setPageHidden(false);
    expect(plays).not.toHaveBeenCalled();
  });

  it('leaves paused a clip the viewer paused in picture-in-picture while the tab was away', () => {
    const { elected, electedState } = renderElectedAndPassedBy();
    Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, get: () => elected });

    // Picture-in-picture keeps playing in the background, until the viewer pauses it there.
    setPageHidden(true);
    expect(elected.pause).not.toHaveBeenCalled();
    electedState.paused = true;
    fireEvent.pause(elected);

    const plays = countPlays(elected, electedState);
    setPageHidden(false);
    expect(plays).not.toHaveBeenCalled();
  });

  // Review of #1088: closing picture-in-picture while away let the hidden page's pause count as the page's.
  it('leaves paused a clip whose picture-in-picture window the viewer closed while the tab was away', () => {
    const { elected, electedState } = renderElectedAndPassedBy();
    let pictureInPicture: Element | null = elected;
    Object.defineProperty(document, 'pictureInPictureElement', { configurable: true, get: () => pictureInPicture });
    setPageHidden(true);
    expect(elected.pause).not.toHaveBeenCalled();

    // The window closes: the clip leaves picture-in-picture, and the hidden page pauses it.
    pictureInPicture = null;
    fireEvent(elected, new Event('leavepictureinpicture'));
    expect(elected.pause).toHaveBeenCalled();
    fireEvent.pause(elected);

    const plays = countPlays(elected, electedState);
    setPageHidden(false);
    expect(plays).not.toHaveBeenCalled();
  });

  // Review of #1088: every carousel played its clip again on return, the post page's included.
  it('leaves to the viewer the clip of a carousel without the feed player: a post page’s stays paused', () => {
    const { container } = render(
      <ShowcaseMediaCarousel title="Post" mode="detail" autoPlayVideo mediaItems={[createVideoItem()]} />,
    );
    const video = container.querySelector('video')!;
    expect(playSpy.mock.contexts).toContain(video);
    const state = fakeMedia(video, { paused: false, readyState: 4, duration: 22 });
    video.pause = vi.fn(() => {
      state.paused = true;
    });
    fireEvent.play(video);

    setPageHidden(true);
    expect(video.pause).toHaveBeenCalled();
    fireEvent.pause(video);

    const plays = countPlays(video, state);
    setPageHidden(false);
    expect(plays).not.toHaveBeenCalled();
  });
});

describe('without inlineControls', () => {
  it('keeps the grid’s preview: no bar, the Play badge, muted, and the pointer plays it', () => {
    const { container } = render(<ShowcaseMediaCarousel title="Clip title" mediaItems={[createVideoItem()]} />);
    const video = container.querySelector('video')!;
    expect(controlsOf(container)).toBeNull();
    for (const name of ['Play', 'Pause', 'Mute', 'Unmute', 'Full screen']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(playBadges(container)[0].closest('.absolute')).toHaveClass('bottom-3', 'left-3');
    expect(video.muted).toBe(true);

    fireEvent.mouseEnter(viewportOf(container));
    expect(video).toHaveAttribute('src', 'https://example.com/clip.mp4');
    expect(playSpy).toHaveBeenCalledTimes(1);

    // The feed's sound choice is the player's alone.
    act(() => setFeedSoundMuted(false));
    expect(video.muted).toBe(true);
  });
});
