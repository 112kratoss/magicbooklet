// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { planLayoutExport } from '@/lib/layout-export-plan';
import type { LayoutCleanFrameSource } from '@/lib/layout-view-host';

// The muxer and the browser's encoder, stood in for: what is checked here is what the exporter
// asks of them. That a real browser makes a real H.264 file is the E2E spec's to show.
const muxer = vi.hoisted(() => ({
  canEncode: true,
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
      muxer.finalized++;
      this.target.buffer = new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]).buffer;
    }
    async cancel() {
      muxer.cancelled++;
    }
  }
  return { BufferTarget, Mp4OutputFormat, CanvasSource, Output, canEncodeVideo: async () => muxer.canEncode };
});

import { canExportLayoutClip, exportLayoutClip } from '@/lib/layout-export';

/** A source that records what it was asked to draw, on a canvas that answers a still. */
function source() {
  const drawn: { time: number; width: number; height: number }[] = [];
  const canvas = {
    toBlob: (done: (blob: Blob | null) => void, type: string) => done(new Blob([`still ${drawn.length}`], { type })),
  } as unknown as HTMLCanvasElement;
  const frames: LayoutCleanFrameSource = {
    canvas,
    draw: (time, width, height) => {
      drawn.push({ time, width, height });
    },
  };
  return { frames, drawn, canvas };
}

const plan = planLayoutExport({ duration: 2, fps: 24, aspect: '16:9' });

beforeEach(() => {
  Object.assign(muxer, { canEncode: true, added: [], sources: [], tracks: [], formats: [], started: 0, finalized: 0, cancelled: 0, failAt: -1 });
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
    expect(drawn).toHaveLength(48);
    expect(muxer.added).toHaveLength(48);
    // Frame i is the shot at i / fps: stepped, never played back in real time.
    drawn.forEach((frame, index) => expect(frame).toEqual({ time: index / 24, width: 1280, height: 720 }));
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
    // The first and the last frame are kept as stills.
    expect(await outcome.firstFrame!.text()).toBe('still 1');
    expect(await outcome.lastFrame!.text()).toBe('still 48');
    expect(outcome.firstFrame!.type).toBe('image/png');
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

  it('answers a failure of the encoder as one, with nothing left open', async () => {
    const { frames } = source();
    muxer.failAt = 5;
    const outcome = await exportLayoutClip(frames, plan);
    expect(outcome).toEqual({ ok: false, reason: 'failed', message: 'the encoder gave up' });
    expect(muxer.cancelled).toBe(1);
    expect(muxer.finalized).toBe(0);
  });
});
