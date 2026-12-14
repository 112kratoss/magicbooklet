import { StrictMode } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from 'vitest';

import SeekPreview, { type SeekPreviewProps } from '@/components/inline-video/SeekPreview';
import { SEEK_END_MARGIN_SECONDS } from '@/components/inline-video/seek-preview';

// jsdom loads and decodes no media, so its load() only reports that it is not implemented; play()
// is spied on to show that the preview never starts.
let load: MockInstance<HTMLMediaElement['load']>;
let play: MockInstance<HTMLMediaElement['play']>;
beforeEach(() => {
  load = vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** A preview at 0:06 of a 400px track, the pointer at its middle. */
function preview(props: Partial<SeekPreviewProps> & Pick<SeekPreviewProps, 'src'>) {
  return <SeekPreview time={6} x={200} trackWidth={400} label="0:06" {...props} />;
}

/**
 * What a browser gives the element once its metadata is in, a duration and a frame size, and
 * then `loadedmetadata`. The seeks it is asked for from then on are recorded.
 */
function loadMetadata(video: HTMLVideoElement, { duration = 10, width = 1920, height = 1080 } = {}) {
  const seeks: number[] = [];
  let position = 0;
  Object.defineProperties(video, {
    duration: { configurable: true, get: () => duration },
    videoWidth: { configurable: true, get: () => width },
    videoHeight: { configurable: true, get: () => height },
    currentTime: {
      configurable: true,
      get: () => position,
      set: (value: number) => {
        position = value;
        seeks.push(value);
      },
    },
  });
  fireEvent.loadedMetadata(video);
  return seeks;
}

/** The [type, listener] pairs a spied method was called with on `target`. */
function callsOn(spy: { mock: { calls: unknown[][]; contexts: unknown[] } }, target: EventTarget) {
  return spy.mock.calls
    .filter((_, index) => spy.mock.contexts[index] === target)
    .map(([type, listener]) => [type, listener]);
}

it('draws the label under the picture, above the track and held inside it, and takes no pointer', () => {
  const { container, rerender } = render(preview({ src: '/label.mp4', x: 30 }));
  const root = container.firstElementChild as HTMLElement;
  expect(screen.getByText('0:06')).toBeInTheDocument();
  const [box, label] = [...root.children];
  expect(box.querySelector('video')).not.toBeNull();
  expect(label).toHaveTextContent('0:06');
  expect(root).toHaveClass('pointer-events-none', 'absolute');
  expect(root).toHaveAttribute('aria-hidden', 'true');
  expect(root.style.bottom).toBe('calc(100% + 8px)');
  // The 160px box would start 50px before the track: it starts with it.
  expect(root.style.width).toBe('160px');
  expect(root.style.left).toBe('0px');
  rerender(preview({ src: '/label.mp4', x: 200 }));
  expect(root.style.left).toBe('120px');
  rerender(preview({ src: '/label.mp4', x: 390, label: '0:09' }));
  expect(root.style.left).toBe('240px');
  expect(label).toHaveTextContent('0:09');
});

it('is a second element on the card\'s stream that never plays', () => {
  const { container } = render(preview({ src: '/element.mp4' }));
  const video = container.querySelector('video')!;
  expect(video).toHaveAttribute('src', '/element.mp4');
  expect(video.muted).toBe(true);
  expect(video).toHaveAttribute('playsinline');
  // Its metadata only: a seek fetches the frame it lands on, not the whole clip again.
  expect(video).toHaveAttribute('preload', 'metadata');
  expect(video).toHaveAttribute('aria-hidden', 'true');
  expect(video).toHaveAttribute('tabindex', '-1');
  expect(video.controls).toBe(false);
  expect(video.autoplay).toBe(false);
  loadMetadata(video);
  fireEvent.seeked(video);
  expect(play).not.toHaveBeenCalled();
});

it('shows the poster until the first seek lands', () => {
  const { container } = render(preview({ src: '/poster.mp4', posterUrl: '/poster.webp' }));
  const video = container.querySelector('video')!;
  expect(container.querySelector('img')).toHaveAttribute('src', '/poster.webp');
  const seeks = loadMetadata(video);
  expect(seeks).toEqual([6]);
  // Asked for, not landed: the still stays.
  expect(container.querySelector('img')).not.toBeNull();
  fireEvent.seeked(video);
  expect(container.querySelector('img')).toBeNull();
  expect(video.nextElementSibling).toBeNull();
});

it('shows a dark box until the first seek lands when there is no poster', () => {
  const { container } = render(preview({ src: '/no-poster.mp4' }));
  const video = container.querySelector('video')!;
  expect(video.nextElementSibling).toHaveClass('absolute', 'inset-0', 'bg-black');
  expect(container.querySelector('img')).toBeNull();
  loadMetadata(video);
  fireEvent.seeked(video);
  expect(video.nextElementSibling).toBeNull();
});

it('seeks to the latest time asked for before the metadata, then once more after the times asked for during a seek', () => {
  const { container, rerender } = render(preview({ src: '/seeks.mp4' }));
  const video = container.querySelector('video')!;
  rerender(preview({ src: '/seeks.mp4', time: 3 }));
  const seeks = loadMetadata(video);
  expect(seeks).toEqual([3]);
  rerender(preview({ src: '/seeks.mp4', time: 7 }));
  rerender(preview({ src: '/seeks.mp4', time: 8 }));
  expect(seeks).toEqual([3]);
  fireEvent.seeked(video);
  expect(seeks).toEqual([3, 8]);
  fireEvent.seeked(video);
  // Past the end of the clip: its last frame.
  rerender(preview({ src: '/seeks.mp4', time: 40 }));
  expect(seeks).toEqual([3, 8, 10 - SEEK_END_MARGIN_SECONDS]);
});

it('shapes the box to the clip once its frame size is known, and opens the next preview of the stream in that shape', () => {
  const first = render(preview({ src: '/portrait.mp4' }));
  const box = (container: HTMLElement) => container.querySelector('video')!.parentElement!;
  expect(box(first.container).style.width).toBe('160px');
  expect(box(first.container).style.height).toBe('90px');
  loadMetadata(first.container.querySelector('video')!, { width: 1080, height: 1920 });
  expect(box(first.container).style.width).toBe('68px');
  expect(box(first.container).style.height).toBe('120px');
  // Still centred on the pointer: 200px less half of 68.
  const root = first.container.firstElementChild as HTMLElement;
  expect(root.style.width).toBe('68px');
  expect(root.style.left).toBe('166px');
  first.unmount();
  // The pointer comes back to the track: the new element has no metadata yet.
  const second = render(preview({ src: '/portrait.mp4' }));
  expect(box(second.container).style.width).toBe('68px');
  expect(box(second.container).style.height).toBe('120px');
});

it('hides the picture when the stream fails, and keeps the label in its place', () => {
  const { container } = render(preview({ src: '/broken.mp4', posterUrl: '/poster.webp' }));
  const video = container.querySelector('video')!;
  fireEvent.error(video);
  expect(container.querySelector('video')).toBeNull();
  expect(container.querySelector('img')).toBeNull();
  expect(screen.getByText('0:06')).toBeInTheDocument();
  expect((container.firstElementChild as HTMLElement).style.left).toBe('120px');
  // The failed element is let go as an unmount lets it go.
  expect(video).not.toHaveAttribute('src');
  expect(load.mock.contexts).toEqual([video]);
});

it('takes its listeners and the stream off the element when it unmounts', () => {
  const added = vi.spyOn(HTMLMediaElement.prototype, 'addEventListener');
  const removed = vi.spyOn(HTMLMediaElement.prototype, 'removeEventListener');
  const { container, unmount } = render(preview({ src: '/unmount.mp4' }));
  const video = container.querySelector('video')!;
  const seeks = loadMetadata(video);
  unmount();
  // React keeps listeners of its own on a media element, and never removes them: each listener
  // taken off is one the preview put on.
  const removedPairs = callsOn(removed, video);
  expect(new Set(removedPairs.map(([type]) => type))).toEqual(new Set(['emptied', 'error', 'loadedmetadata', 'resize', 'seeked', 'timeupdate']));
  expect(callsOn(added, video)).toEqual(expect.arrayContaining(removedPairs));
  expect(video).not.toHaveAttribute('src');
  expect(load.mock.contexts).toEqual([video]);
  // A seek that lands after the unmount starts no other.
  fireEvent.seeked(video);
  expect(seeks).toEqual([6]);
});

it('keeps its stream through Strict Mode\'s rehearsal in development, and seeks once', () => {
  const { container } = render(<StrictMode>{preview({ src: '/strict.mp4' })}</StrictMode>);
  const video = container.querySelector('video')!;
  // React 19 rehearses the detach on the same element: it lost its stream once, and the attach
  // that followed put it back.
  expect(load.mock.contexts).toEqual([video]);
  expect(video).toHaveAttribute('src', '/strict.mp4');
  // One coalescer listens, the rehearsal's own taken off: one seek, not two.
  const seeks = loadMetadata(video);
  expect(seeks).toEqual([6]);
  fireEvent.seeked(video);
  expect(seeks).toEqual([6]);
  expect(video.nextElementSibling).toBeNull();
});
