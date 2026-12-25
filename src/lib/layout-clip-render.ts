/**
 * A layout's clip drawn with no browser: the frames, one after another, and how they are encoded.
 * The studio's own export (layout-export.ts) draws the same frames, of the same size, at the same
 * moments, from the same plan (layout-export-plan.ts); layout-studio-clip.spec.ts holds the two to
 * each other. Nothing a clip has not is added here: no grid, no thirds, no names.
 *
 * What is drawn is a list of frames, each a moment of a shot, so a clip of several shots is a longer
 * list and no other code. Running the encoder is layout-clip-make.ts, which only the server loads.
 */
import type { LayoutDoc } from './layout-doc-limits';
import { LAYOUT_CLIP_KEY_FRAME_SECONDS, layoutFrameTime, planLayoutExport, type LayoutExportPlan } from './layout-export-plan';
import { PictureOverBudget } from './layout-picture-raster';
import { PictureStage } from './layout-picture-stage';

/** One frame of a clip: this shot at this second of it. */
export interface LayoutClipFrame {
  shotId: string;
  time: number;
}

export interface LayoutClipScript {
  plan: LayoutExportPlan;
  sceneId: string;
  frames: LayoutClipFrame[];
  /** The still kept as the clip's last frame: the shot's very end, which no frame of the clip shows. */
  end: LayoutClipFrame;
}

function findShot(doc: LayoutDoc, shotId: string) {
  for (const scene of doc.scenes) {
    const shot = scene.shots.find((candidate) => candidate.id === shotId);
    if (shot) return { scene, shot };
  }
  throw new Error('The layout has no such shot.');
}

/** The clip of one shot, as the studio's export has it: frame `i` is the shot at `i / fps`. */
export function scriptOfShot(doc: LayoutDoc, shotId: string): LayoutClipScript {
  const { scene, shot } = findShot(doc, shotId);
  const plan = planLayoutExport(shot);
  return {
    plan,
    sceneId: scene.id,
    frames: Array.from({ length: plan.frameCount }, (_, index) => ({ shotId, time: layoutFrameTime(plan, index) })),
    end: { shotId, time: plan.endTime },
  };
}

/**
 * The most work one frame of a clip may be (`PictureFrame.work`): about half a second here, where a
 * full set in a clip's size is a fifth of one. A frame is drawn without a break, some of them while a
 * request is answered, and a clip is never drawn coarser: one that needs more is a studio's to draw.
 */
export const LAYOUT_CLIP_FRAME_WORK = 80_000_000;

/** Draws a clip's frames. A shot's stand-ins are built once and kept while its frames come one after another. */
export class LayoutClipPainter {
  private stage: { shotId: string; stage: PictureStage } | null = null;

  constructor(private readonly doc: LayoutDoc, private readonly size: { width: number; height: number }) {}

  /** Three bytes a pixel, the top row first. Throws `PictureOverBudget` for a frame past the limit above. */
  draw({ shotId, time }: LayoutClipFrame): Uint8Array {
    if (this.stage?.shotId !== shotId) {
      const { scene, shot } = findShot(this.doc, shotId);
      this.stage = { shotId, stage: new PictureStage(scene, shot, undefined, 'clip') };
    }
    return this.stage.stage.frameAt(time, { width: this.size.width, height: this.size.height, budget: LAYOUT_CLIP_FRAME_WORK, mayBeCoarse: false, coverage: false }).rgb;
  }
}

/** What the encoder adds to the drawing of a frame, on one processor: measured at a few hundredths, and kept above that. */
const ENCODER_SHARE = 1.15;

/**
 * How long a shot's clip takes to make on this machine, in milliseconds, from a few of its frames
 * drawn now, spread evenly over it: their mean, since a shot whose last part is a crowd is no
 * lighter for its first. One frame is drawn before them and not counted, as it builds the models:
 * the shot's very end, which is the clip's last still. Whoever else this process serves gets a turn
 * after each. Without end where one of them is more than a clip's frame may be.
 */
export async function estimateLayoutClipMs(doc: LayoutDoc, shotId: string, probes = 5, now: () => number = () => performance.now()): Promise<number> {
  const { plan, frames, end } = scriptOfShot(doc, shotId);
  const painter = new LayoutClipPainter(doc, plan);
  const spread = Array.from({ length: probes }, (_, index) => frames[Math.floor(((index + 0.5) / probes) * frames.length)]!);
  let took = 0;
  for (const frame of [end, ...spread]) {
    const began = now();
    try {
      painter.draw(frame);
    } catch (error) {
      if (error instanceof PictureOverBudget) return Infinity;
      throw error;
    }
    const spent = now() - began;
    if (frame !== end) took += spent;
    await new Promise((resolve) => setImmediate(resolve));
  }
  return (took / probes) * frames.length * ENCODER_SHARE;
}

/**
 * ffmpeg's arguments for raw frames on its input to the clip at `output`: H.264 in an MP4 that plays
 * before it is all there, as the studio's is. No frame waits on a later one, so frame `i` is shown
 * at `i / fps` in every player. Flat shapes come out far below the ceiling, which is the studio's rate.
 */
export function layoutClipEncoderArgs({ width, height, fps, bitrate }: LayoutExportPlan, output: string): string[] {
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', `${width}x${height}`, '-r', String(fps), '-i', 'pipe:0',
    // Said and done as one: the colours of HD video, in video range.
    '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuv420p',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
    '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-crf', '14', '-maxrate', String(bitrate), '-bufsize', String(bitrate * 2),
    '-bf', '0', '-g', String(fps * LAYOUT_CLIP_KEY_FRAME_SECONDS),
    '-an', '-movflags', '+faststart', '-f', 'mp4', output,
  ];
}
