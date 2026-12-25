// What the film strip does to a film, as the one operation that changes it: `set_film` with the
// whole list of cuts, the changed one among them. Pure: the strip and its panel ask here and hand
// the answer to the controller, which applies it, keeps it for Undo and says what was refused.
import type { LayoutDoc, LayoutFilm, LayoutFilmCut, LayoutScene } from './layout-doc-limits';
import { LAYOUT_LIMITS as LIMITS } from './layout-doc-limits';
import { filmClipSeconds, filmCutMoment, filmCutSeconds, filmRateAt, filmSeconds, layoutShotById } from './layout-film-frames';
import { filmCutInput, filmInput } from './layout-film-ops';
import type { LayoutOpOf } from './layout-op-schemas';

export type SetFilmOp = LayoutOpOf<'set_film'>;
type CutInput = SetFilmOp['cuts'][number];

const round = (seconds: number): number => Math.round(seconds * 1000) / 1000;
const toFrame = (seconds: number, fps: number): number => round(Math.round(seconds * fps) / fps);
/** The last frame that is not past a moment. */
const downToFrame = (seconds: number, fps: number): number => Math.floor(Math.floor(seconds * fps + 1e-6) / fps * 1000) / 1000;
/** The shortest a cut can be: the document's own least, and a frame at the least. */
const leastCutS = (fps: number): number => Math.max(LIMITS.cutMinS, 1 / fps);
/** How much longer a film of these cuts may get, by its frames and by its seconds, whichever leaves less. */
const filmRoomS = (cuts: readonly LayoutFilmCut[], fps: number): number => LIMITS.filmMaxS - Math.max(filmClipSeconds(cuts, fps), filmSeconds({ cuts: [...cuts] }));

/** A free id for a film, a shot or anything else that is numbered: "film-1", "shot-2". */
export function nextLayoutId(doc: LayoutDoc, stem: string): string {
  const text = JSON.stringify(doc);
  let n = 1;
  while (text.includes(`"${stem}-${n}"`)) n++;
  return `${stem}-${n}`;
}

/** The name of a scene's next shot, as a slate has it: its number and the first letter no shot of it has. */
export function nextShotName(scene: Pick<LayoutScene, 'number' | 'shots'>): string {
  const taken = new Set(scene.shots.map((shot) => shot.name));
  const letters = Array.from({ length: 26 }, (_, index) => `${scene.number}${String.fromCharCode(65 + index)}`);
  return letters.find((name) => !taken.has(name)) ?? `${scene.number}-${scene.shots.length + 1}`;
}

/**
 * A film to start from: every shot once, in order. The shots of one scene film the same action on
 * the same clock, so each takes the next stretch of it and the action runs on through the cuts,
 * where every shot whole would play it again from the start each time. A film holds so many seconds
 * and cuts: the shots are taken in order until it is full, the one that fills it is `cutShort`, and
 * those after it are `leftOut`, by name.
 */
export function filmOfEveryShot(doc: LayoutDoc, name: string): { op: SetFilmOp; cutShort: string | null; leftOut: string[] } {
  const filmFps = doc.scenes[0]!.shots[0]!.fps;
  const cuts: LayoutFilmCut[] = [];
  const leftOut: string[] = [];
  let cutShort: string | null = null;
  for (const { shots } of doc.scenes) {
    const lasts = Math.min(...shots.map((shot) => shot.duration));
    // Many shots of a short scene: each still has a cut's least, and the last of them have no time left.
    const share = Math.max(lasts / shots.length, ...shots.map((shot) => leastCutS(shot.fps)));
    for (const [index, shot] of shots.entries()) {
      const from = toFrame(share * index, shot.fps);
      const whole = Math.min(lasts, toFrame(share * (index + 1), shot.fps));
      const to = Math.min(whole, downToFrame(from + filmRoomS(cuts, filmFps), shot.fps));
      if (cuts.length >= LIMITS.cutsPerFilm || to - from < leastCutS(shot.fps) - 1e-3) {
        leftOut.push(shot.name);
        continue;
      }
      if (to < whole - 1e-3) cutShort = shot.name;
      cuts.push({ shotId: shot.id, from, to });
    }
  }
  return { op: { op: 'set_film', filmId: nextLayoutId(doc, 'film'), name, cuts: cuts.map(filmCutInput) }, cutShort, leftOut };
}

/**
 * A cut of a whole shot, put after the one at `after`, or at the end: as much of it as the film has
 * room for (`cutShort`), and null where that is too little to be a cut.
 */
export function withCutAdded(doc: LayoutDoc, film: LayoutFilm, shot: { id: string; duration: number; fps: number }, after?: number): { op: SetFilmOp; cutShort: boolean } | null {
  const at = after === undefined ? film.cuts.length : after + 1;
  const filmFps = layoutShotById(doc, film.cuts[0]!.shotId)?.shot.fps ?? shot.fps;
  const room = filmRoomS(film.cuts, filmFps);
  const to = shot.duration <= room ? shot.duration : downToFrame(room, shot.fps);
  // What comes after it is laid over its end, and takes that long of it.
  const goes = (at < film.cuts.length ? film.cuts[at]!.in?.s : film.fadeOut) ?? 0;
  if (film.cuts.length >= LIMITS.cutsPerFilm || to < Math.max(leastCutS(shot.fps), goes)) return null;
  const op = filmInput(film);
  op.cuts.splice(at, 0, { shotId: shot.id, fromS: 0, toS: to });
  return { op, cutShort: to < shot.duration };
}

/** The first cut has nothing to dissolve from: one that comes to stand first is a plain cut again. */
const settled = (op: SetFilmOp): SetFilmOp => {
  if (op.cuts[0]?.in?.kind === 'dissolve') delete op.cuts[0].in;
  return op;
};

/** The film without one cut. With no cut left the film goes, which is what `cuts: []` asks for. */
export function withCutRemoved(film: LayoutFilm, index: number): SetFilmOp {
  const op = filmInput(film);
  op.cuts.splice(index, 1);
  return settled(op);
}

export function withCutMoved(film: LayoutFilm, from: number, to: number): SetFilmOp {
  const op = filmInput(film);
  const [cut] = op.cuts.splice(from, 1);
  if (cut) op.cuts.splice(Math.min(Math.max(0, to), op.cuts.length), 0, cut);
  return settled(op);
}

/** The film with one cut changed. `in: null` makes it a plain cut, `speed: null` plays it at life's speed. */
export function withCutChanged(
  film: LayoutFilm,
  index: number,
  change: { fromS?: number; toS?: number; in?: CutInput['in'] | null; speed?: CutInput['speed'] | null },
): SetFilmOp {
  const op = filmInput(film);
  const cut = op.cuts[index];
  if (!cut) return op;
  const { in: comes, speed, ...window } = change;
  Object.assign(cut, window);
  if (comes === null) delete cut.in;
  else if (comes) cut.in = comes;
  if (speed === null) delete cut.speed;
  else if (speed !== undefined) cut.speed = speed;
  return op;
}

/**
 * The window of a cut after one of its edges was dragged by `seconds` of the film: a slowed cut
 * gives up less of its shot for the same length on screen. On a frame, inside the shot, and never
 * shorter than a cut can be.
 */
export function trimmedCut(doc: LayoutDoc, cut: LayoutFilmCut, edge: 'from' | 'to', seconds: number): { fromS: number } | { toS: number } {
  const shot = layoutShotById(doc, cut.shotId)?.shot;
  const fps = shot?.fps ?? 24;
  const least = leastCutS(fps);
  const moved = cut[edge] + seconds * filmRateAt(cut.speed, cut[edge]);
  if (edge === 'from') return { fromS: toFrame(Math.min(Math.max(0, moved), cut.to - least), fps) };
  return { toS: Math.min(shot?.duration ?? cut.to, toFrame(Math.max(cut.from + least, moved), fps)) };
}

/**
 * The film made to last `seconds` by where its last cut stops: earlier, or later while its shot
 * goes on. A video model runs whole seconds, and cuts seldom add up to them. Null where the last
 * cut has too little to give.
 */
export function filmOfLength(doc: LayoutDoc, film: LayoutFilm, seconds: number): SetFilmOp | null {
  const index = film.cuts.length - 1;
  const cut = film.cuts[index]!;
  const shot = layoutShotById(doc, cut.shotId)?.shot;
  if (!shot) return null;
  const lasts = filmCutSeconds(cut) + seconds - filmSeconds(film);
  const whole = { ...cut, to: shot.duration };
  if (lasts > filmCutSeconds(whole) + 1e-9 || lasts < Math.max(3 / shot.fps, (cut.in?.s ?? 0) + (film.fadeOut ?? 0))) return null;
  return withCutChanged(film, index, { toS: Math.min(shot.duration, Math.round(filmCutMoment(whole, lasts) * 1e6) / 1e6) });
}

/**
 * Where the selected cut is in another version of the layout: at its new place where it was moved,
 * at its own where it was changed there, and null where it is gone or another has its place. An undo,
 * or a change made elsewhere, would else leave the panel on another cut than the one that was opened.
 */
export function selectedCutIn(before: LayoutDoc | null, after: LayoutDoc, selected: { filmId: string; index: number } | null): { filmId: string; index: number } | null {
  if (!selected) return null;
  const was = before?.films?.find((film) => film.id === selected.filmId)?.cuts;
  const now = after.films?.find((film) => film.id === selected.filmId)?.cuts;
  const cut = was?.[selected.index];
  if (!cut || !now) return null;
  const same = JSON.stringify(cut);
  if (JSON.stringify(now[selected.index]) === same) return selected;
  const moved = now.findIndex((each) => JSON.stringify(each) === same);
  if (moved >= 0) return { ...selected, index: moved };
  return now.length === was.length && now[selected.index]!.shotId === cut.shotId ? selected : null;
}

/** The speeds the panel offers, by name; `own` is one set point by point, which the panel shows and leaves alone. */
export const FILM_SPEEDS = ['normal', 'half', 'quarter', 'double', 'middle'] as const;
export type FilmSpeed = (typeof FILM_SPEEDS)[number];

/** A named speed as a cut stores it: one rate, or for `middle` a slow stretch the cut runs into and out of. */
export function filmSpeed(name: FilmSpeed, cut: Pick<LayoutFilmCut, 'from' | 'to'>): Exclude<CutInput['speed'], undefined> | null {
  if (name === 'normal') return null;
  if (name !== 'middle') return { half: 0.5, quarter: 0.25, double: 2 }[name];
  const at = (share: number): number => round(cut.from + (cut.to - cut.from) * share);
  return [
    { atS: at(0.3), rate: 1 },
    { atS: at(0.42), rate: 0.25 },
    { atS: at(0.62), rate: 0.25 },
    { atS: at(0.74), rate: 1 },
  ];
}

export function filmSpeedOf(cut: LayoutFilmCut): FilmSpeed | 'own' {
  if (!cut.speed) return 'normal';
  const rates = new Set(cut.speed.map((point) => point.rate));
  if (rates.size === 1) {
    const [rate] = rates;
    return rate === 1 ? 'normal' : rate === 0.5 ? 'half' : rate === 0.25 ? 'quarter' : rate === 2 ? 'double' : 'own';
  }
  // Of the same shape as the named one: a cut trimmed since keeps its slow stretch where it was.
  return cut.speed.map((point) => point.rate).join() === '1,0.25,0.25,1' ? 'middle' : 'own';
}
