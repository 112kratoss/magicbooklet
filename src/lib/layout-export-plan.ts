// What a layout clip will be, worked out before a frame is drawn: its size, how many frames, when
// each one is, and what about the shot does not fit the model the clip is for, with the one change
// that makes it fit. Pure: no DOM, no encoder, no three.js.
import { layoutRunDuration } from '../../ugc-mobile/lib/layout-reference/layout-reference';
import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';
import type { AspectId } from '@/vendor/blockout/engine/types';

/** The clip's longer edge and its shorter edge, at most: 720p, which every clip model takes. */
export const LAYOUT_CLIP_LONG_EDGE = 1280;
export const LAYOUT_CLIP_SHORT_EDGE = 720;
/** Flat grey shapes compress to a fraction of this; the ceiling keeps edges clean through a pan. */
export const LAYOUT_CLIP_BITRATE = 8_000_000;
/** A key frame every two seconds: a model's decoder seeks to any moment quickly. */
export const LAYOUT_CLIP_KEY_FRAME_SECONDS = 2;

/** What a model that takes a reference clip asks of one, as its catalog entry publishes it. */
export interface LayoutClipLimits {
  /** The run lengths the model offers, in seconds. A run takes its length from the clip. */
  runLengths: readonly number[];
  /** The shapes the model offers ("16:9"); "auto" follows what it is given. */
  aspects: readonly string[];
  /** The longest reference clip it takes, or null where it publishes none. */
  maxClipSeconds: number | null;
  /** The shortest reference clip it takes, or null where it publishes none. */
  minClipSeconds: number | null;
}

export interface LayoutExportShot {
  duration: number;
  fps: number;
  aspect: AspectId;
}

export interface LayoutExportPlan {
  width: number;
  height: number;
  fps: number;
  frameCount: number;
  /** The clip's own length: its frames at its rate, which is the shot's length to within a frame. */
  durationS: number;
  /**
   * The shot's last moment. No frame of the clip shows it: frame `i` is the shot at `i / fps`, so
   * the last one is a frame short of the end. The "last frame" still is drawn here instead.
   */
  endTime: number;
  aspect: AspectId;
  bitrate: number;
}

const even = (value: number): number => Math.max(2, Math.round(value / 2) * 2);

/** The clip's size for a shape: inside 1280 by 720 either way up, both sides even, as H.264 needs. */
export function layoutClipSize(aspect: AspectId): { width: number; height: number } {
  const ratio = ASPECT_RATIOS[aspect];
  if (ratio >= 1) {
    const height = Math.min(LAYOUT_CLIP_SHORT_EDGE, LAYOUT_CLIP_LONG_EDGE / ratio);
    return { width: even(height * ratio), height: even(height) };
  }
  const width = Math.min(LAYOUT_CLIP_SHORT_EDGE, LAYOUT_CLIP_LONG_EDGE * ratio);
  return { width: even(width), height: even(width / ratio) };
}

export function planLayoutExport(shot: LayoutExportShot): LayoutExportPlan {
  const frameCount = Math.max(1, Math.round(shot.duration * shot.fps));
  return {
    ...layoutClipSize(shot.aspect),
    fps: shot.fps,
    frameCount,
    durationS: frameCount / shot.fps,
    endTime: shot.duration,
    aspect: shot.aspect,
    bitrate: LAYOUT_CLIP_BITRATE,
  };
}

/** When frame `index` is, in seconds from the start of the shot. */
export function layoutFrameTime(plan: Pick<LayoutExportPlan, 'fps'>, index: number): number {
  return index / plan.fps;
}

export type LayoutClipProblem =
  /** The shot's length is not one the model can run or take. `setTo` is the nearest that is. */
  | { kind: 'length'; why: 'notARunLength' | 'clipTooLong' | 'clipTooShort'; shotSeconds: number; setTo: number }
  /** The model does not offer the shot's shape. `setTo` is one it does, or null when it offers none of ours. */
  | { kind: 'shape'; shotAspect: AspectId; setTo: AspectId | null };

const SAME_LENGTH_SECONDS = 0.05;

/** The studio's shapes, in the order one is offered when the shot's own does not fit: wide first. */
const WIDE_FIRST: readonly AspectId[] = ['16:9', '4:3', '1:1', '9:16', '2.39:1'];
const TALL_FIRST: readonly AspectId[] = ['9:16', '1:1', '4:3', '16:9', '2.39:1'];

/** Whether the model offers a shape. "auto" takes the clip's own. */
export function modelOffersAspect(limits: Pick<LayoutClipLimits, 'aspects'>, aspect: AspectId): boolean {
  return limits.aspects.includes('auto') || limits.aspects.includes(aspect);
}

/**
 * What about the shot does not fit the model, each with the one change that makes it fit. The
 * length a run can have is the model's own list; a reference clip also has a longest and sometimes
 * a shortest. What is judged is the clip the shot makes, whole frames at its rate, since that is
 * what the model is handed; what is said is the shot's own length. Nothing here changes the shot:
 * the studio offers the change as a button.
 */
export function layoutClipProblems(shot: LayoutExportShot, limits: LayoutClipLimits): LayoutClipProblem[] {
  const problems: LayoutClipProblem[] = [];
  const clipSeconds = planLayoutExport(shot).durationS;
  const longest = limits.maxClipSeconds ?? Infinity;
  const shortest = limits.minClipSeconds ?? 0;
  const takes = limits.runLengths.filter((length) => length <= longest + SAME_LENGTH_SECONDS && length >= shortest - SAME_LENGTH_SECONDS);
  const nearest = layoutRunDuration(clipSeconds, takes);
  if (nearest && nearest.fit !== 'exact') {
    problems.push({
      kind: 'length',
      why: clipSeconds > longest + SAME_LENGTH_SECONDS ? 'clipTooLong' : clipSeconds < shortest - SAME_LENGTH_SECONDS ? 'clipTooShort' : 'notARunLength',
      shotSeconds: shot.duration,
      setTo: nearest.duration,
    });
  } else if (!nearest && (clipSeconds > longest + SAME_LENGTH_SECONDS || clipSeconds < shortest - SAME_LENGTH_SECONDS)) {
    // A model that publishes no run lengths we can read still has a longest and a shortest clip.
    problems.push({
      kind: 'length',
      why: clipSeconds > longest ? 'clipTooLong' : 'clipTooShort',
      shotSeconds: shot.duration,
      setTo: clipSeconds > longest ? Math.floor(longest) : Math.ceil(shortest),
    });
  }
  if (!modelOffersAspect(limits, shot.aspect)) {
    const order = ASPECT_RATIOS[shot.aspect] >= 1 ? WIDE_FIRST : TALL_FIRST;
    problems.push({ kind: 'shape', shotAspect: shot.aspect, setTo: order.find((aspect) => limits.aspects.includes(aspect)) ?? null });
  }
  return problems;
}
