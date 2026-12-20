// Makes the layout clip: steps the shot a frame at a time, draws each clean frame, and encodes
// them to H.264 in an MP4 with the browser's own encoder (WebCodecs), muxed by Mediabunny. Nothing
// is played back in real time: frame `i` is the shot at `i / fps`, so the clip is the same on a
// slow machine as on a fast one.
//
// Loaded on demand (`import()` from layout-studio-deliver.ts): Mediabunny is in this chunk alone,
// and layout-studio-lazy-boundary.test.ts holds that. No three.js here: the frames come from a
// source the 3D view hands out.
import { BufferTarget, CanvasSource, canEncodeVideo, Mp4OutputFormat, Output } from 'mediabunny';

import { LAYOUT_CLIP_KEY_FRAME_SECONDS, layoutFrameTime, type LayoutExportPlan } from './layout-export-plan';
import type { LayoutCleanFrameSource } from './layout-view-host';

export type LayoutExportOutcome =
  | { ok: true; clip: Blob; firstFrame: Blob | null; lastFrame: Blob | null; frames: number; ms: number }
  /** `unsupported`: this browser has no H.264 encoder for the clip's size. */
  | { ok: false; reason: 'unsupported' | 'cancelled' | 'failed'; message: string };

export interface LayoutExportOptions {
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
}

/** Whether this browser can make the clip at all: asked before a frame is drawn. */
export async function canExportLayoutClip(plan: Pick<LayoutExportPlan, 'width' | 'height' | 'bitrate'>): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined') return false;
  try {
    return await canEncodeVideo('avc', { width: plan.width, height: plan.height, bitrate: plan.bitrate });
  } catch {
    return false;
  }
}

/** Lets the page breathe between frames: a press on Cancel is heard and the progress is painted. */
function yieldToPage(): Promise<void> {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(null);
  });
}

const stillOf = (canvas: HTMLCanvasElement): Promise<Blob | null> => new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));

export async function exportLayoutClip(
  source: LayoutCleanFrameSource,
  plan: LayoutExportPlan,
  options: LayoutExportOptions = {},
): Promise<LayoutExportOutcome> {
  const began = performance.now();
  if (!(await canExportLayoutClip(plan))) return { ok: false, reason: 'unsupported', message: '' };

  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  let started = false;
  try {
    // The first frame is drawn before the encoder is made, so the canvas is the clip's size when
    // the encoder first looks at it.
    source.draw(0, plan.width, plan.height);
    const video = new CanvasSource(source.canvas, {
      codec: 'avc',
      bitrate: plan.bitrate,
      keyFrameInterval: LAYOUT_CLIP_KEY_FRAME_SECONDS,
    });
    output.addVideoTrack(video, { frameRate: plan.fps });
    await output.start();
    started = true;

    let firstFrame: Blob | null = null;
    let lastFrame: Blob | null = null;
    for (let index = 0; index < plan.frameCount; index++) {
      if (options.signal?.aborted) {
        await output.cancel();
        return { ok: false, reason: 'cancelled', message: '' };
      }
      const time = layoutFrameTime(plan, index);
      if (index > 0) source.draw(time, plan.width, plan.height);
      if (index === 0) firstFrame = await stillOf(source.canvas);
      if (index === plan.frameCount - 1) lastFrame = await stillOf(source.canvas);
      // Resolves when the encoder and the file can take another frame.
      await video.add(time, 1 / plan.fps);
      options.onProgress?.(index + 1, plan.frameCount);
      await yieldToPage();
    }
    await output.finalize();
    const bytes = target.buffer;
    if (!bytes) return { ok: false, reason: 'failed', message: 'The encoder returned no file.' };
    return {
      ok: true,
      clip: new Blob([bytes], { type: 'video/mp4' }),
      firstFrame,
      lastFrame,
      frames: plan.frameCount,
      ms: Math.round(performance.now() - began),
    };
  } catch (error) {
    if (started) await output.cancel().catch(() => {});
    return { ok: false, reason: 'failed', message: error instanceof Error ? error.message : String(error) };
  }
}
