import { describe, expect, it } from 'vitest';

import {
  REMEMBERED_FRAME_SIZES,
  SEEK_END_MARGIN_SECONDS,
  clampPreviewLeft,
  clampSeekTime,
  createSeekCoalescer,
  fitPreviewBox,
  rememberFrameSize,
  rememberedFrameSize,
} from '@/components/inline-video/seek-preview';

/** A media element as the coalescer sees it: a duration, a position it seeks by, and listeners. */
function fakeMedia(duration = Number.NaN) {
  const listeners = new Map<string, Set<() => void>>();
  const seeks: number[] = [];
  let position = 0;
  const media = {
    duration,
    paused: true,
    get currentTime() {
      return position;
    },
    set currentTime(value: number) {
      position = value;
      seeks.push(value);
    },
    addEventListener(type: string, listener: () => void) {
      listeners.set(type, (listeners.get(type) ?? new Set<() => void>()).add(listener));
    },
    removeEventListener(type: string, listener: () => void) {
      listeners.get(type)?.delete(listener);
    },
  };
  /** What a browser dispatches once the metadata is in, a seek has landed, the clip plays on, or its source goes. */
  const fire = (type: 'loadedmetadata' | 'seeked' | 'timeupdate' | 'emptied') => {
    for (const listener of [...(listeners.get(type) ?? [])]) listener();
  };
  const listening = () => [...listeners.values()].reduce((count, set) => count + set.size, 0);
  return { media, seeks, fire, listening };
}

describe('createSeekCoalescer', () => {
  it('seeks at once when idle, and after two requests during one seek seeks once more, to the latest time', () => {
    const { media, seeks, fire } = fakeMedia(10);
    const coalescer = createSeekCoalescer(media);
    coalescer.request(2);
    expect(seeks).toEqual([2]);
    coalescer.request(3);
    coalescer.request(4);
    expect(seeks).toEqual([2]);
    fire('seeked');
    expect(seeks).toEqual([2, 4]);
    // Nothing waits after the follow-up.
    fire('seeked');
    expect(seeks).toEqual([2, 4]);
  });

  it('keeps a request made before the metadata until loadedmetadata, then seeks to the latest', () => {
    const { media, seeks, fire } = fakeMedia();
    const coalescer = createSeekCoalescer(media);
    coalescer.request(2);
    coalescer.request(5);
    expect(seeks).toEqual([]);
    media.duration = 10;
    fire('loadedmetadata');
    expect(seeks).toEqual([5]);
    fire('seeked');
    expect(seeks).toEqual([5]);
  });

  it('holds a time inside [0, duration) once the duration is known, and ignores one that is not a number', () => {
    const { media, seeks, fire } = fakeMedia(10);
    const coalescer = createSeekCoalescer(media);
    coalescer.request(-4);
    fire('seeked');
    coalescer.request(30);
    fire('seeked');
    coalescer.request(Number.NaN);
    coalescer.request(Number.POSITIVE_INFINITY);
    expect(seeks).toEqual([0, 10 - SEEK_END_MARGIN_SECONDS]);
    expect(seeks[1]).toBeLessThan(10);
    // A time past the end lands where the last seek did: nothing to decode again.
    coalescer.request(12);
    expect(seeks).toHaveLength(2);
    // A clip shorter than the margin keeps its start.
    expect(clampSeekTime(0.5, 0.03)).toBe(0);
    // A stream of unknown length has no end to hold the time to.
    expect(clampSeekTime(42, Number.POSITIVE_INFINITY)).toBe(42);
  });

  it('asks for no follow-up when the latest request is where the seek under way goes', () => {
    const { media, seeks, fire } = fakeMedia(10);
    const coalescer = createSeekCoalescer(media);
    coalescer.request(2);
    coalescer.request(6);
    coalescer.request(2);
    fire('seeked');
    expect(seeks).toEqual([2]);
  });

  it('seeks again to where its last seek landed once the clip has played on from there', () => {
    const { media, seeks, fire } = fakeMedia(10);
    const coalescer = createSeekCoalescer(media);
    coalescer.request(4);
    fire('seeked');
    // Paused, the element still shows that frame: there is nothing to seek.
    fire('timeupdate');
    coalescer.request(4);
    expect(seeks).toEqual([4]);
    // Playing, it has moved on from it.
    media.paused = false;
    fire('timeupdate');
    coalescer.request(4);
    expect(seeks).toEqual([4, 4]);
  });

  it('takes the end itself for a clip that plays, told not to hold seeks short of it', () => {
    const { media, seeks, fire } = fakeMedia(10);
    const coalescer = createSeekCoalescer(media, { holdBeforeEnd: false });
    coalescer.request(30);
    expect(seeks).toEqual([10]);
    fire('seeked');
    coalescer.request(-2);
    expect(seeks).toEqual([10, 0]);
  });

  it('is not left waiting on a seek its element dropped when the source was taken away', () => {
    const { media, seeks, fire } = fakeMedia(10);
    const coalescer = createSeekCoalescer(media);
    coalescer.request(3);
    // The source goes before that seek lands: no seeked ever comes for it.
    fire('emptied');
    coalescer.request(5);
    expect(seeks).toEqual([3, 5]);
  });

  it('takes its listeners off the element on dispose, and does nothing after it', () => {
    const { media, seeks, fire, listening } = fakeMedia();
    const coalescer = createSeekCoalescer(media);
    expect(listening()).toBe(4);
    coalescer.request(3);
    coalescer.dispose();
    expect(listening()).toBe(0);
    media.duration = 10;
    fire('loadedmetadata');
    coalescer.request(4);
    expect(seeks).toEqual([]);
  });
});

describe('clampPreviewLeft', () => {
  it('centres the box on the pointer', () => {
    expect(clampPreviewLeft(200, 160, 400)).toBe(120);
  });

  it('holds the box inside the track at its left edge', () => {
    expect(clampPreviewLeft(30, 160, 400)).toBe(0);
    expect(clampPreviewLeft(-12, 160, 400)).toBe(0);
  });

  it('holds the box inside the track at its right edge', () => {
    expect(clampPreviewLeft(390, 160, 400)).toBe(240);
    expect(clampPreviewLeft(420, 160, 400)).toBe(240);
  });

  it('centres a box wider than the track on the track, wherever the pointer is', () => {
    expect(clampPreviewLeft(50, 160, 100)).toBe(-30);
    expect(clampPreviewLeft(0, 160, 100)).toBe(-30);
    expect(clampPreviewLeft(80, 160, 160)).toBe(0);
  });
});

describe('fitPreviewBox', () => {
  it('fits the clip inside 160 × 120 in its own shape, a portrait clip narrower', () => {
    expect(fitPreviewBox({ width: 1920, height: 1080 })).toEqual({ width: 160, height: 90 });
    expect(fitPreviewBox({ width: 1080, height: 1920 })).toEqual({ width: 68, height: 120 });
    expect(fitPreviewBox({ width: 720, height: 720 })).toEqual({ width: 120, height: 120 });
    expect(fitPreviewBox({ width: 320, height: 240 })).toEqual({ width: 160, height: 120 });
  });

  it('is 16:9 until the clip has a size', () => {
    expect(fitPreviewBox(null)).toEqual({ width: 160, height: 90 });
    expect(fitPreviewBox({ width: 0, height: 0 })).toEqual({ width: 160, height: 90 });
  });
});

describe('rememberFrameSize', () => {
  it('remembers a stream\'s frame size, and forgets the least recently seen past its count', () => {
    rememberFrameSize('/remembered/first.mp4', { width: 1080, height: 1920 });
    expect(rememberedFrameSize('/remembered/first.mp4')).toEqual({ width: 1080, height: 1920 });
    expect(rememberedFrameSize('/remembered/never.mp4')).toBeNull();
    rememberFrameSize('/remembered/second.mp4', { width: 1920, height: 1080 });
    // Seen again, the first is the most recent now.
    rememberFrameSize('/remembered/first.mp4', { width: 1080, height: 1920 });
    for (let index = 0; index < REMEMBERED_FRAME_SIZES - 1; index += 1) {
      rememberFrameSize(`/remembered/${index}.mp4`, { width: 640, height: 360 });
    }
    expect(rememberedFrameSize('/remembered/second.mp4')).toBeNull();
    expect(rememberedFrameSize('/remembered/first.mp4')).toEqual({ width: 1080, height: 1920 });
  });
});
