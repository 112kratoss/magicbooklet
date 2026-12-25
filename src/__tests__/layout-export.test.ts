// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { planLayoutExport } from '@/lib/layout-export-plan';
import type { LayoutCleanFrameSource } from '@/lib/layout-view-host';

// The muxer and the browser's encoder, stood in for: what is checked here is what the exporter
// asks of them. That a real browser makes a real H.264 file is the E2E spec's to show.
const muxer = vi.hoisted(() => ({
  canEncode: true,
  /** What the browser was asked whether it can encode. */
  asked: [] as { codec: string; options: Record<string, unknown> }[],
  /** Stood in the way of a frame being taken, or of the file being closed: a held promise is the encoder's backpressure. */
  onAdd: null as null | ((index: number) => void | Promise<void>),
  onFinalize: null as null | (() => void | Promise<void>),
  added: [] as { time: number; duration: number }[],
  sources: [] as { canvas: unknown; config: Record<string, unknown> }[],
  tracks: [] as Record<string, unknown>[],
  formats: [] as Record<string, unknown>[],
  started: 0,
  finalized: 0,
  cancelled: 0,
  failAt: -1,
}));

vi.mock('mediabunny', () => {
  class BufferTarget {
    buffer: ArrayBuffer | null = null;
  }
  class Mp4OutputFormat {
    constructor(options: Record<string, unknown>) {
      muxer.formats.push(options);
    }
  }
  class CanvasSource {
    constructor(canvas: unknown, config: Record<string, unknown>) {
      muxer.sources.push({ canvas, config });
    }
    async add(time: number, duration: number) {
      if (muxer.added.length === muxer.failAt) throw new Error('the encoder gave up');
      await muxer.onAdd?.(muxer.added.length);
      muxer.added.push({ time, duration });
    }
  }
  class Output {
    private target: BufferTarget;
    constructor(options: { target: BufferTarget }) {
      this.target = options.target;
    }
    addVideoTrack(_source: unknown, options: Record<string, unknown>) {
      muxer.tracks.push(options);
    }
    async start() {
      muxer.started++;
    }
    async finalize() {
      await muxer.onFinalize?.();
      muxer.finalized++;
      this.target.buffer = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]).buffer;
    }
    async cancel() {
      muxer.cancelled++;
    }
  }
  return {
    BufferTarget,
    Mp4OutputFormat,
    CanvasSource,
    Output,
    canEncodeVideo: async (codec: string, options: Record<string, unknown>) => {
      muxer.asked.push({ codec, options });
      return muxer.canEncode;
    },
  };
});

import { canExportLayoutClip, exportLayoutClip } from '@/lib/layout-export';

/** A source that records what it was asked to draw, on a canvas that answers a still of the moment last drawn. */
function source(onStill?: (time: number) => void) {
  const drawn: { time: number; width: number; height: number }[] = [];
  const canvas = {
    toBlob: (done: (blob: Blob | null) => void, type: string) => {
      const time = drawn[drawn.length - 1].time;
      onStill?.(time);
      done(new Blob([`still at ${time}`], { type }));
    },
  } as unknown as HTMLCanvasElement;
  const frames: LayoutCleanFrameSource = {
    canvas,
    draw: (time, width, height) => {
      drawn.push({ time, width, height });
    },
    showShot: () => true,
  };
  return { frames, drawn, canvas };
}

const plan = planLayoutExport({ duration: 2, fps: 24, aspect: '16:9' });

beforeEach(() => {
  Object.assign(muxer, { canEncode: true, asked: [], onAdd: null, onFinalize: null, added: [], sources: [], tracks: [], formats: [], started: 0, finalized: 0, cancelled: 0, failAt: -1 });
  vi.stubGlobal('VideoEncoder', class {});
});

describe('the layout clip exporter', () => {
  it('draws and encodes every frame of the shot once, each at its own time', async () => {
    const { frames, drawn, canvas } = source();
    const progress: [number, number][] = [];
    const outcome = await exportLayoutClip(frames, plan, { onProgress: (done, total) => progress.push([done, total]) });

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.frames).toBe(48);
    expect(muxer.added).toHaveLength(48);
    // Frame i is the shot at i / fps: stepped, never played back in real time.
    drawn.slice(0, 48).forEach((frame, index) => expect(frame).toEqual({ time: index / 24, width: 1280, height: 720 }));
    // One more picture after the frames: the shot's last moment, for the still.
    expect(drawn.slice(48)).toEqual([{ time: 2, width: 1280, height: 720 }]);
    // The browser was asked about this clip's own size and bitrate, as H.264.
    expect(muxer.asked[0]).toEqual({ codec: 'avc', options: { width: 1280, height: 720, bitrate: 8_000_000 } });
    muxer.added.forEach((frame, index) => expect(frame).toEqual({ time: index / 24, duration: 1 / 24 }));
    expect(progress[0]).toEqual([1, 48]);
    expect(progress[progress.length - 1]).toEqual([48, 48]);

    // H.264 in an MP4 whose index is at the front, a key frame every two seconds, at the shot's rate.
    expect(muxer.sources).toEqual([{ canvas, config: { codec: 'avc', bitrate: 8_000_000, keyFrameInterval: 2 } }]);
    expect(muxer.tracks).toEqual([{ frameRate: 24 }]);
    expect(muxer.formats).toEqual([{ fastStart: 'in-memory' }]);
    expect(muxer.finalized).toBe(1);
    expect(outcome.clip.type).toBe('video/mp4');
    expect(outcome.clip.size).toBe(8);
    // The shot's first and last moments are kept as stills.
    expect(await outcome.firstFrame!.text()).toBe('still at 0');
    expect(await outcome.lastFrame!.text()).toBe('still at 2');
    expect(outcome.firstFrame!.type).toBe('image/png');
  });

  it("keeps the shot's end as the last still, which no frame of the clip shows", async () => {
    // 2.53 s at 24 a second is 61 frames: the last one is the shot at 2.5 s, and the shot ends at 2.53.
    const odd = planLayoutExport({ duration: 2.53, fps: 24, aspect: '9:16' });
    const { frames, drawn } = source();
    const outcome = await exportLayoutClip(frames, odd);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(muxer.added).toHaveLength(61);
    expect(muxer.added[60].time).toBeCloseTo(2.5, 9);
    expect(drawn[drawn.length - 1]).toEqual({ time: 2.53, width: 720, height: 1280 });
    expect(await outcome.lastFrame!.text()).toBe('still at 2.53');
    // The still is taken once the last frame is in the file, so the file never holds it.
    expect(muxer.added.every((frame) => frame.time < 2.53)).toBe(true);
  });

  it('draws the next frame only when the encoder has taken the last one', async () => {
    const { frames, drawn } = source();
    let release!: () => void;
    muxer.onAdd = (index) => (index === 3 ? new Promise<void>((resolve) => (release = resolve)) : undefined);
    const exporting = exportLayoutClip(frames, plan);
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    // Frame 3 is drawn and waiting to be taken: nothing more is drawn while the encoder is full.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(drawn).toHaveLength(4);
    expect(muxer.added).toHaveLength(3);
    release();
    expect((await exporting).ok).toBe(true);
    expect(muxer.added).toHaveLength(48);
  });

  it('says so, and draws nothing, where the browser has no H.264 encoder', async () => {
    const { frames, drawn } = source();
    muxer.canEncode = false;
    expect(await canExportLayoutClip(plan)).toBe(false);
    expect(await exportLayoutClip(frames, plan)).toEqual({ ok: false, reason: 'unsupported', message: '' });
    // Safari before 16.4 and Firefox before 130 have no VideoEncoder at all.
    muxer.canEncode = true;
    vi.stubGlobal('VideoEncoder', undefined);
    expect(await canExportLayoutClip(plan)).toBe(false);
    expect(await exportLayoutClip(frames, plan)).toMatchObject({ ok: false, reason: 'unsupported' });
    expect(drawn).toEqual([]);
    expect(muxer.started).toBe(0);
  });

  it('stops at a cancel between frames and throws the half-made file away', async () => {
    const { frames, drawn } = source();
    const stop = new AbortController();
    const outcome = await exportLayoutClip(frames, plan, {
      signal: stop.signal,
      onProgress: (done) => {
        if (done === 10) stop.abort();
      },
    });
    expect(outcome).toEqual({ ok: false, reason: 'cancelled', message: '' });
    expect(drawn).toHaveLength(10);
    expect(muxer.cancelled).toBe(1);
    expect(muxer.finalized).toBe(0);
  });

  it('hears a cancel pressed at any moment up to the end, and hands no file back', async () => {
    const cancelled = { ok: false, reason: 'cancelled', message: '' };

    // While the last frame waits for the encoder.
    const duringAdd = new AbortController();
    muxer.onAdd = (index) => {
      if (index === 47) duringAdd.abort();
    };
    expect(await exportLayoutClip(source().frames, plan, { signal: duringAdd.signal })).toEqual(cancelled);
    expect(muxer.finalized).toBe(0);
    expect(muxer.cancelled).toBe(1);

    // While the last still is read from the canvas.
    Object.assign(muxer, { onAdd: null, added: [], finalized: 0, cancelled: 0 });
    const duringStill = new AbortController();
    const still = source((time) => {
      if (time === 2) duringStill.abort();
    });
    expect(await exportLayoutClip(still.frames, plan, { signal: duringStill.signal })).toEqual(cancelled);
    expect(muxer.added).toHaveLength(48);
    expect(muxer.finalized).toBe(0);
    expect(muxer.cancelled).toBe(1);

    // While the first still is read.
    Object.assign(muxer, { added: [], finalized: 0, cancelled: 0 });
    const duringFirst = new AbortController();
    const first = source((time) => {
      if (time === 0) duringFirst.abort();
    });
    expect(await exportLayoutClip(first.frames, plan, { signal: duringFirst.signal })).toEqual(cancelled);
    expect(muxer.added).toHaveLength(0);
    expect(muxer.cancelled).toBe(1);

    // While the file is being closed: it is whole by then, and still not handed back.
    Object.assign(muxer, { added: [], finalized: 0, cancelled: 0 });
    const duringClose = new AbortController();
    muxer.onFinalize = () => duringClose.abort();
    expect(await exportLayoutClip(source().frames, plan, { signal: duringClose.signal })).toEqual(cancelled);

    // Before anything is drawn.
    Object.assign(muxer, { onFinalize: null, added: [], finalized: 0, cancelled: 0, started: 0 });
    const before = new AbortController();
    before.abort();
    const untouched = source();
    expect(await exportLayoutClip(untouched.frames, plan, { signal: before.signal })).toEqual(cancelled);
    expect(untouched.drawn).toEqual([]);
    expect(muxer.started).toBe(0);
  });

  it('answers a failure of the encoder as one, with nothing left open', async () => {
    const { frames } = source();
    muxer.failAt = 5;
    const outcome = await exportLayoutClip(frames, plan);
    expect(outcome).toEqual({ ok: false, reason: 'failed', message: 'the encoder gave up' });
    expect(muxer.cancelled).toBe(1);
    expect(muxer.finalized).toBe(0);
  });
});
