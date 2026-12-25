/**
 * What a film shows, frame by frame: the one place a film's cuts become whole frames.
 *
 * A film is a list of cuts, each a window of one shot in the shot's own seconds, some of them
 * slowed. Everything that shows or tells a film asks here: the clip (in the studio, and on a
 * server that draws one), the strip under the timeline, the film's report. So they agree to the
 * frame, and a clip drawn twice is the same frames in a row whoever draws it.
 *
 * Pure: it reads the document and answers numbers. No page, no three.js, no encoder, no clock.
 */

import type { LayoutDoc, LayoutFilm, LayoutFilmCut, LayoutScene, LayoutShot } from './layout-doc-limits';

/** What is laid over a frame's picture, and how much of it: 0 none, 1 nothing else. */
export type LayoutFilmMix =
  /** The shot that is coming in, at a moment of its own. */
  | { kind: 'shot'; shotId: string; time: number; share: number }
  | { kind: 'black'; share: number };

export interface LayoutFilmFrame {
  shotId: string;
  /** The moment of the shot this frame shows, in the shot's own seconds. */
  time: number;
  mix?: LayoutFilmMix;
}

/** One cut, placed in the film. */
export interface LayoutFilmCutPlan {
  /** Its number, from 1, as every message names it. */
  number: number;
  shotId: string;
  sceneId: string;
  from: number;
  to: number;
  /** The film's frame it starts at, and how many it has, both transitions included. */
  startFrame: number;
  frameCount: number;
  /** The same in seconds, whole frames at the film's rate. */
  startS: number;
  lengthS: number;
  /** Frames of the transition into it: laid over the end of the cut before for a dissolve. */
  inFrames: number;
}

export interface LayoutFilmPlan {
  filmId: string;
  fps: number;
  aspect: LayoutShot['aspect'];
  frameCount: number;
  /** The film's length: its frames at its rate. */
  durationS: number;
  cuts: LayoutFilmCutPlan[];
  /** Frames the end goes to black over. */
  fadeOutFrames: number;
}

/* ------------------------------------------ slow motion ------------------------------------------ */

type SpeedPoint = NonNullable<LayoutFilmCut['speed']>[number];

/** The rate at a moment of the shot: straight between two points, and the nearest point's outside them. */
export function filmRateAt(speed: readonly SpeedPoint[] | undefined, at: number): number {
  if (!speed || speed.length === 0) return 1;
  if (at <= speed[0]!.at) return speed[0]!.rate;
  for (let i = 1; i < speed.length; i++) {
    const a = speed[i - 1]!;
    const b = speed[i]!;
    if (at <= b.at) return a.rate + ((b.rate - a.rate) * (at - a.at)) / (b.at - a.at);
  }
  return speed[speed.length - 1]!.rate;
}

/** The window of a cut in pieces, each with one straight line of speed. */
function pieces({ from, to, speed }: Pick<LayoutFilmCut, 'from' | 'to' | 'speed'>): { from: number; to: number; r0: number; r1: number }[] {
  const at = [from, ...(speed ?? []).map((point) => point.at).filter((time) => time > from && time < to), to];
  return at.slice(1).map((end, index) => ({ from: at[index]!, to: end, r0: filmRateAt(speed, at[index]!), r1: filmRateAt(speed, end) }));
}

/** Two rates nearer than this are one rate. */
const SAME_RATE = 1e-9;

/** How long a piece lasts on screen: the time of the shot over its rate, added up along the line. */
const pieceSeconds = (piece: { from: number; to: number; r0: number; r1: number }): number => {
  const span = piece.to - piece.from;
  const change = piece.r1 - piece.r0;
  return Math.abs(change) < SAME_RATE ? span / piece.r0 : (span * Math.log(piece.r1 / piece.r0)) / change;
};

/** How long a cut lasts on screen, before it is rounded to frames. */
export function filmCutSeconds(cut: Pick<LayoutFilmCut, 'from' | 'to' | 'speed'>): number {
  return pieces(cut).reduce((sum, piece) => sum + pieceSeconds(piece), 0);
}

/** The moment of the shot a cut shows `seconds` after it starts. */
export function filmCutMoment(cut: Pick<LayoutFilmCut, 'from' | 'to' | 'speed'>, seconds: number): number {
  let left = Math.max(0, seconds);
  for (const piece of pieces(cut)) {
    const lasts = pieceSeconds(piece);
    if (left <= lasts) {
      const slope = (piece.r1 - piece.r0) / (piece.to - piece.from);
      const moment = Math.abs(piece.r1 - piece.r0) < SAME_RATE ? piece.from + left * piece.r0 : piece.from + (piece.r0 * Math.expm1(slope * left)) / slope;
      return Math.min(piece.to, moment);
    }
    left -= lasts;
  }
  return cut.to;
}

/** How long after a cut starts a moment of its shot is on screen, or null where the cut does not show it. */
export function filmCutScreenTime(cut: Pick<LayoutFilmCut, 'from' | 'to' | 'speed'>, at: number): number | null {
  if (at < cut.from || at > cut.to) return null;
  return at === cut.from ? 0 : filmCutSeconds({ ...cut, to: at });
}

/* -------------------------------------------- the plan -------------------------------------------- */

/** A film's length in seconds before it is rounded to frames. */
export function filmSeconds(film: Pick<LayoutFilm, 'cuts'>): number {
  return film.cuts.reduce((sum, cut) => sum + filmCutSeconds(cut) - (cut.in?.kind === 'dissolve' ? cut.in.s : 0), 0);
}

export function layoutShotById(doc: Pick<LayoutDoc, 'scenes'>, shotId: string): { scene: LayoutScene; shot: LayoutShot } | null {
  for (const scene of doc.scenes) {
    const shot = scene.shots.find((candidate) => candidate.id === shotId);
    if (shot) return { scene, shot };
  }
  return null;
}

export const layoutFilmById = (doc: Pick<LayoutDoc, 'films'> | null | undefined, filmId: string): LayoutFilm | null =>
  doc?.films?.find((film) => film.id === filmId) ?? null;

/** What a clip can be of, by one id: a shot, or a film, which is recorded with its first cut's scene. */
export function layoutClipPlace(doc: Pick<LayoutDoc, 'scenes' | 'films'>, id: string): { sceneId: string; shotId: string; film: LayoutFilm | null } | null {
  const shot = layoutShotById(doc, id);
  if (shot) return { sceneId: shot.scene.id, shotId: id, film: null };
  const film = layoutFilmById(doc, id);
  const first = film?.cuts[0] && layoutShotById(doc, film.cuts[0].shotId);
  return film && first ? { sceneId: first.scene.id, shotId: id, film } : null;
}

type PlacedCut = Pick<LayoutFilmCutPlan, 'startFrame' | 'frameCount' | 'inFrames'>;

/**
 * Where every cut falls at a rate, in whole frames. A boundary is rounded where it falls in the film
 * and not cut by cut, so half a frame here and there never adds up: the film is within half a frame
 * of its true length, and each cut within one. No cut has less than a frame.
 */
function placeCuts(cuts: readonly LayoutFilmCut[], fps: number): PlacedCut[] {
  const placed: PlacedCut[] = [];
  let ends = 0;
  let endFrame = 0;
  for (const [index, cut] of cuts.entries()) {
    const before = placed[index - 1];
    const asked = cut.in ? Math.max(1, Math.round(cut.in.s * fps)) : 0;
    const overlap = cut.in?.kind === 'dissolve' && before ? Math.min(asked, before.frameCount - 1) : 0;
    ends += filmCutSeconds(cut) - (overlap > 0 ? cut.in!.s : 0);
    const startFrame = endFrame - overlap;
    endFrame = Math.max(startFrame + overlap + 1, Math.round(ends * fps));
    const frameCount = endFrame - startFrame;
    placed.push({ startFrame, frameCount, inFrames: cut.in?.kind === 'dissolve' ? overlap : Math.min(asked, frameCount) });
  }
  return placed;
}

/** How long a clip of these cuts is: whole frames at the film's rate, which is what is drawn and stored. */
export function filmClipSeconds(cuts: readonly LayoutFilmCut[], fps: number): number {
  const last = placeCuts(cuts, fps).at(-1);
  return last ? (last.startFrame + last.frameCount) / fps : 0;
}

/**
 * A film as it is shown: every cut in its place, by whole frames (`placeCuts`). The film's rate and
 * shape are its first cut's shot's. Null for a film that names a shot the layout does not have.
 */
export function planLayoutFilm(doc: Pick<LayoutDoc, 'scenes'>, film: LayoutFilm): LayoutFilmPlan | null {
  const first = film.cuts[0] && layoutShotById(doc, film.cuts[0].shotId);
  if (!first) return null;
  const { fps, aspect } = first.shot;
  const placed = placeCuts(film.cuts, fps);
  const cuts: LayoutFilmCutPlan[] = [];
  for (const [index, cut] of film.cuts.entries()) {
    const at = layoutShotById(doc, cut.shotId);
    if (!at) return null;
    const { startFrame, frameCount, inFrames } = placed[index]!;
    cuts.push({
      number: index + 1,
      shotId: cut.shotId,
      sceneId: at.scene.id,
      from: cut.from,
      to: cut.to,
      startFrame,
      frameCount,
      startS: startFrame / fps,
      lengthS: frameCount / fps,
      inFrames,
    });
  }
  const last = cuts[cuts.length - 1]!;
  const endFrame = last.startFrame + last.frameCount;
  return {
    filmId: film.id,
    fps,
    aspect,
    frameCount: endFrame,
    durationS: endFrame / fps,
    cuts,
    fadeOutFrames: film.fadeOut ? Math.min(last.frameCount, Math.max(1, Math.round(film.fadeOut * fps))) : 0,
  };
}

/** The moment of its shot a cut shows at a frame of the film. */
const momentAt = (film: LayoutFilm, plan: LayoutFilmPlan, cut: LayoutFilmCutPlan, frame: number): number =>
  filmCutMoment(film.cuts[cut.number - 1]!, (frame - cut.startFrame) / plan.fps);

/** The cut a frame belongs to: in a dissolve, the one that is leaving. */
export function filmCutAt(plan: LayoutFilmPlan, frame: number): LayoutFilmCutPlan {
  const held = Math.min(Math.max(0, frame), plan.frameCount - 1);
  return plan.cuts.find((cut) => held < cut.startFrame + cut.frameCount) ?? plan.cuts[plan.cuts.length - 1]!;
}

/** What one frame of a film shows. */
export function layoutFilmFrame(film: LayoutFilm, plan: LayoutFilmPlan, frame: number): LayoutFilmFrame {
  const index = Math.min(Math.max(0, Math.round(frame)), plan.frameCount - 1);
  const cut = filmCutAt(plan, index);
  const next = plan.cuts[cut.number];
  const base = { shotId: cut.shotId, time: momentAt(film, plan, cut, index) };
  const ends = cut.startFrame + cut.frameCount;
  if (next && index >= next.startFrame) {
    // Neither shot is alone at either end of a dissolve: its first frame already holds some of the next.
    const share = (index - next.startFrame + 1) / (next.inFrames + 1);
    return { ...base, mix: { kind: 'shot', shotId: next.shotId, time: momentAt(film, plan, next, index), share } };
  }
  // Up from black: the first frame is black, and the cut before (if any) has gone down to it.
  const own = film.cuts[cut.number - 1]!.in;
  if (own?.kind === 'fade' && index - cut.startFrame < cut.inFrames) {
    return { ...base, mix: { kind: 'black', share: 1 - (index - cut.startFrame) / cut.inFrames } };
  }
  const goesDown = next ? (film.cuts[cut.number]!.in?.kind === 'fade' ? Math.min(next.inFrames, cut.frameCount) : 0) : plan.fadeOutFrames;
  if (goesDown > 0 && ends - index <= goesDown) {
    return { ...base, mix: { kind: 'black', share: (goesDown - (ends - index) + 1) / goesDown } };
  }
  return base;
}

/**
 * Every frame of a film, in order, or null where the layout has no such film or it names a shot
 * that is gone. This is what whoever draws a film's clip draws: each frame is the shot at a moment
 * and, in a transition, what is laid over it.
 */
export function layoutFilmFrames(doc: Pick<LayoutDoc, 'scenes' | 'films'>, filmId: string): { plan: LayoutFilmPlan; frames: LayoutFilmFrame[] } | null {
  const film = layoutFilmById(doc, filmId);
  const plan = film && planLayoutFilm(doc, film);
  if (!film || !plan) return null;
  return { plan, frames: Array.from({ length: plan.frameCount }, (_, index) => layoutFilmFrame(film, plan, index)) };
}

/**
 * When a moment of a shot is on screen in a film, in the film's seconds: once for each cut that
 * shows it, and never for a moment no cut shows. A line of dialogue or a blow is placed with this.
 */
export function layoutFilmTimesOf(film: LayoutFilm, plan: LayoutFilmPlan, shotId: string, at: number): { cut: number; atS: number; rate: number }[] {
  return plan.cuts.flatMap((placed) => {
    if (placed.shotId !== shotId) return [];
    const cut = film.cuts[placed.number - 1]!;
    const after = filmCutScreenTime(cut, at);
    return after === null || (at === cut.to && at !== cut.from) ? [] : [{ cut: placed.number, atS: placed.startS + after, rate: filmRateAt(cut.speed, at) }];
  });
}
