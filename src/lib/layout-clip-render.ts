/**
 * A layout's clip drawn with no browser: the frames, one after another, and how they are encoded.
 * The studio's own export (layout-export.ts) draws the same frames, of the same size, at the same
 * moments, from the same plan (layout-export-plan.ts); layout-studio-clip.spec.ts holds the two to
 * each other. Nothing a clip has not is added here: no grid, no thirds, no names.
 *
 * What is drawn is a list of frames, each a moment of a shot, so a clip of several shots is a longer
 * list and no other code. Running the encoder is layout-clip-make.ts, which only the server loads.
 */
import type { LayoutDoc, LayoutScene } from './layout-doc-limits';
import { effectMoment } from './layout-effects';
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
    return this.stageOf(shotId).frameAt(time, { ...this.size, budget: LAYOUT_CLIP_FRAME_WORK, mayBeCoarse: false, coverage: false }).rgb;
  }

  /** What a frame would be of work, for a small part of what it takes to draw it. */
  workOf({ shotId, time }: LayoutClipFrame): number {
    return this.stageOf(shotId).frameAt(time, { ...this.size, measureOnly: true, coverage: false }).work;
  }

  private stageOf(shotId: string): PictureStage {
    if (this.stage?.shotId !== shotId) {
      const { scene, shot } = findShot(this.doc, shotId);
      this.stage = { shotId, stage: new PictureStage(scene, shot, undefined, 'clip') };
    }
    return this.stage.stage;
  }
}

/** What the encoder adds to the drawing of a frame, on one processor: measured at a few hundredths, and kept above that. */
const ENCODER_SHARE = 1.15;
/** The parts a shot is weighed in, at the least: each is asked in its middle what a frame of it would be of work. */
const SHOT_PARTS = 24;
/** Seconds after it begins in which a burst is large: an explosion by the camera is ten times the frame before it. */
const BURST_S = 0.35;
/** When it is at its largest, by its size and how close it is: never twice what it is at the time above. */
const BURST_PEAKS_S = [0.12, 0.6] as const;
/** A frame that is this much of the most a frame may be is taken for one past it, since the ones beside it were not asked. */
const TOO_NEAR_THE_LIMIT = 0.9;
/** Parts whose frames are no further apart in work than this take as long to draw. */
const ALIKE = 1.3;

interface ShotPart {
  time: number;
  seconds: number;
  work: number;
  /** A fog is worked out for every pixel, so with one a frame of the same work takes longer. */
  inFog: boolean;
}

/** A shot in parts: cut wherever an effect or somebody comes or goes, and no part longer than a share of it. */
function partsOf({ effects = [], entities }: LayoutScene, duration: number): Pick<ShotPart, 'time' | 'seconds'>[] {
  const longest = duration / SHOT_PARTS;
  const changes = [
    ...effects.flatMap(({ start, length = Infinity }) => [start, start + length]),
    ...entities.flatMap(({ presence = [] }) => presence.flatMap(({ from, to = Infinity }) => [from, to])),
  ].sort((a, b) => a - b);
  const cuts = [0];
  // Two that are close together are one, so that there are never many more parts than this.
  for (const change of changes) if (change - cuts.at(-1)! >= longest / 2 && duration - change >= longest / 2) cuts.push(change);
  return cuts.flatMap((from, index) => {
    const long = (cuts[index + 1] ?? duration) - from;
    const count = Math.max(1, Math.ceil(long / longest - 1e-6));
    return Array.from({ length: count }, (_, part) => ({ time: from + ((part + 0.5) / count) * long, seconds: long / count }));
  });
}

/** The parts of a shot by what a frame of them takes to draw, the heaviest of each group first. */
function alikeInWork(parts: readonly ShotPart[]): ShotPart[][] {
  const groups: ShotPart[][] = [];
  for (const part of [...parts].sort((a, b) => Number(a.inFog) - Number(b.inFog) || b.work - a.work)) {
    const heaviest = groups.at(-1)?.[0];
    if (heaviest && heaviest.inFog === part.inFog && heaviest.work <= part.work * ALIKE) groups.at(-1)!.push(part);
    else groups.push([part]);
  }
  return groups;
}

/**
 * How long a shot's clip takes to make on this machine, in milliseconds. The whole shot is first
 * asked what its frames would be of work, which takes a few milliseconds a frame: in the middle of
 * each part, and where each effect that begins in it is at its largest. Then a few frames are drawn
 * and timed, `probes` or one for each kind of part where there are more, and each stands for as much
 * of the shot as there is of its kind: a storm between two looks is in it. A frame is drawn before
 * them and not timed, as it builds the models: the shot's very end, the clip's last still. Whoever
 * else this process serves gets a turn after each.
 *
 * Without end where any of those frames is more than a clip's frame may be: a clip is never begun
 * that would break off there.
 */
export async function estimateLayoutClipMs(doc: LayoutDoc, shotId: string, probes = 5, now: () => number = () => performance.now()): Promise<number> {
  const { plan, frames, end } = scriptOfShot(doc, shotId);
  const { scene, shot: { duration } } = findShot(doc, shotId);
  const painter = new LayoutClipPainter(doc, plan);
  const othersTurn = () => new Promise((resolve) => setImmediate(resolve));
  const timed = async (time: number): Promise<number> => {
    const began = now();
    painter.draw({ shotId, time });
    const spent = now() - began;
    await othersTurn();
    return spent;
  };
  /** The work of a frame, or null for one a clip may not have. */
  const workAt = async (time: number): Promise<number | null> => {
    const work = painter.workOf({ shotId, time });
    await othersTurn();
    return work > LAYOUT_CLIP_FRAME_WORK * TOO_NEAR_THE_LIMIT ? null : work;
  };
  try {
    await timed(end.time);
    const { effects = [] } = scene;
    const asked = new Set<number>();
    for (const { start, length = Infinity } of effects) {
      const plays = Math.min(length, duration - start);
      const large = start + Math.min(BURST_S, plays * 0.9);
      if (plays <= 0 || asked.has(large)) continue;
      asked.add(large);
      const work = await workAt(large);
      if (work === null) return Infinity;
      if (work < LAYOUT_CLIP_FRAME_WORK / 2) continue;
      for (const after of BURST_PEAKS_S) if (after < plays && (await workAt(start + after)) === null) return Infinity;
    }
    const parts: ShotPart[] = [];
    for (const part of partsOf(scene, duration)) {
      const work = await workAt(part.time);
      if (work === null) return Infinity;
      parts.push({ ...part, work, inFog: effects.some((effect) => effect.kind === 'fog' && effectMoment(effect, part.time).playing) });
    }

    const groups = alikeInWork(parts).map((group) => ({ group, seconds: group.reduce((sum, { seconds }) => sum + seconds, 0), looks: 1 }));
    for (let left = probes - groups.length; left > 0; left--) {
      groups.reduce((most, one) => (one.seconds / one.looks > most.seconds / most.looks ? one : most)).looks++;
    }
    let took = 0;
    for (const { group, seconds, looks } of groups) {
      const inOrder = [...group].sort((a, b) => a.time - b.time);
      const seen = looks === 1 ? [group[0]!] : Array.from({ length: looks }, (_, look) => inOrder[Math.floor(((look + 0.5) / looks) * inOrder.length)]!);
      let spent = 0;
      for (const { time } of seen) spent += await timed(time);
      took += (spent / looks) * (seconds / duration) * frames.length;
    }
    return took * ENCODER_SHARE;
  } catch (error) {
    if (error instanceof PictureOverBudget) return Infinity;
    throw error;
  }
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
