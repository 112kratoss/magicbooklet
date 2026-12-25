/**
 * What `set_film` does to a layout (layout-ops.ts calls it): the film's whole list of cuts, from
 * the operation's words to what is stored. Whether the cuts add up to a film (its length, its
 * transitions) is the validator's to say, as for every other part of a document; what is refused
 * here is what the document could not say as well.
 */

import { LAYOUT_LIMITS as LIMITS, type LayoutDoc, type LayoutFilm, type LayoutFilmCut } from './layout-doc-limits';
import { filmRateAt, filmSeconds, layoutFilmById, layoutShotById } from './layout-film-frames';
import type { LayoutOpOf } from './layout-op-schemas';

type SetFilm = LayoutOpOf<'set_film'>;
type CutInput = SetFilm['cuts'][number];

/** Seconds as a message says them. */
const s = (seconds: number): string => String(Number(seconds.toFixed(2)));

/** A cut of a film that shows a shot, as a refusal names it. */
export interface LayoutFilmUse {
  filmId: string;
  cut: number;
  toS: number;
  toString(): string;
}

/** The first cut that shows this shot at all or, with `after`, that shows it past that second. */
export function layoutFilmUse(doc: LayoutDoc, shotId: string, after = -Infinity): LayoutFilmUse | null {
  for (const film of doc.films ?? []) {
    for (const [index, cut] of film.cuts.entries()) {
      if (cut.shotId !== shotId) continue;
      if (cut.to > after + 1e-9) return { filmId: film.id, cut: index + 1, toS: cut.to, toString: () => `cut ${index + 1} of film "${film.id}"` };
    }
  }
  return null;
}

/**
 * After a shot is made shorter: a speed its cuts change towards past its new end is not shown by any
 * of them, and is held where the shot now ends, at the rate it has there. What they show plays as it did.
 */
export function keepFilmSpeedsWithin(doc: LayoutDoc, shotId: string, duration: number): void {
  for (const cut of (doc.films ?? []).flatMap((film) => film.cuts)) {
    if (cut.shotId !== shotId || !cut.speed?.some((point) => point.at > duration)) continue;
    const rate = filmRateAt(cut.speed, duration);
    cut.speed = [...cut.speed.filter((point) => point.at < duration - 1e-6), { at: duration, rate }];
  }
}

type Refusal = { refused: string; path: string };

function storedCut(input: CutInput, index: number, duration: number): LayoutFilmCut | Refusal {
  const from = input.fromS ?? 0;
  const to = input.toS ?? duration;
  const at = `cuts.${index}`;
  if (to > duration + 1e-9) return { refused: `cut ${index + 1} runs to ${s(to)} s and shot "${input.shotId}" lasts ${s(duration)} s`, path: `${at}.toS` };
  if (to - from < LIMITS.cutMinS - 1e-9) {
    return { refused: `cut ${index + 1} runs from ${s(from)} s to ${s(to)} s of shot "${input.shotId}"; it ends at least ${LIMITS.cutMinS} s after it starts`, path: `${at}.toS` };
  }
  if (index === 0 && input.in?.kind === 'dissolve') {
    return { refused: 'the first cut has nothing to dissolve from; a fade comes up from black', path: `${at}.in` };
  }
  const cut: LayoutFilmCut = { shotId: input.shotId, from, to };
  if (input.in) cut.in = { kind: input.in.kind, s: input.in.s };
  if (input.speed !== undefined) {
    const points = typeof input.speed === 'number' ? [{ atS: from, rate: input.speed }] : [...input.speed].sort((a, b) => a.atS - b.atS);
    const past = points.find((point) => point.atS > duration + 1e-9);
    if (past) return { refused: `cut ${index + 1} has a speed at ${s(past.atS)} s and shot "${input.shotId}" lasts ${s(duration)} s`, path: `${at}.speed` };
    if (points.some((point, i) => i > 0 && point.atS - points[i - 1]!.atS <= 1e-6)) {
      return { refused: `cut ${index + 1} has two speeds at one time`, path: `${at}.speed` };
    }
    // Life's own speed all through is no speed at all: the cut is stored as one that was never slowed.
    if (points.some((point) => point.rate !== 1)) cut.speed = points.map((point) => ({ at: point.atS, rate: point.rate }));
  }
  return cut;
}

/** Writes the film. Answers what it did in words, or why it did nothing. */
export function applyLayoutFilm(doc: LayoutDoc, op: SetFilm): { said: string } | Refusal {
  const films = doc.films ?? [];
  const current = layoutFilmById(doc, op.filmId);
  if (op.cuts.length === 0) {
    if (!current) return { refused: `no film "${op.filmId}" to remove; a new one needs cuts`, path: 'cuts' };
    const left = films.filter((film) => film !== current);
    // A layout with no film is stored as one that never had any.
    if (left.length > 0) doc.films = left;
    else delete doc.films;
    return { said: `Removed the film ${current.name}` };
  }
  if (!current && films.length >= LIMITS.films) return { refused: `a layout holds at most ${LIMITS.films} films`, path: 'filmId' };

  const cuts: LayoutFilmCut[] = [];
  for (const [index, input] of op.cuts.entries()) {
    const found = layoutShotById(doc, input.shotId);
    if (!found) return { refused: `no shot "${input.shotId}"`, path: `cuts.${index}.shotId` };
    const cut = storedCut(input, index, found.shot.duration);
    if ('refused' in cut) return cut;
    cuts.push(cut);
  }
  const film: LayoutFilm = { id: op.filmId, name: op.name ?? current?.name ?? `Film ${films.length + 1}`, cuts };
  if (op.fadeOutS !== undefined) film.fadeOut = op.fadeOutS;
  doc.films = current ? films.map((candidate) => (candidate === current ? film : candidate)) : [...films, film];

  // The shape and the rate are the shots' own, so they are written to every shot the film uses.
  const reshaped = new Set<string>();
  for (const { shotId } of cuts) {
    const { shot } = layoutShotById(doc, shotId)!;
    if (op.aspect !== undefined && shot.aspect !== op.aspect) {
      shot.aspect = op.aspect;
      reshaped.add(shotId);
    }
    if (op.fps !== undefined && shot.fps !== op.fps) {
      shot.fps = op.fps;
      reshaped.add(shotId);
    }
  }
  const format = [op.aspect, op.fps && `${op.fps} fps`].filter(Boolean).join(' at ');
  return {
    said: `Cut the film ${film.name}: ${cuts.length} cut${cuts.length === 1 ? '' : 's'}, ${s(filmSeconds(film))} s${reshaped.size > 0 ? `; ${[...reshaped].join(', ')} set to ${format}` : ''}`,
  };
}

/** A stored cut as an operation says it: what a control that changes one cut sends back with the rest. */
export function filmCutInput(cut: LayoutFilmCut): CutInput {
  return {
    shotId: cut.shotId,
    fromS: cut.from,
    toS: cut.to,
    ...(cut.in ? { in: { ...cut.in } } : {}),
    ...(cut.speed ? { speed: cut.speed.map((point) => ({ atS: point.at, rate: point.rate })) } : {}),
  };
}

/** A stored film as the operation that gives it, for the same use. */
export function filmInput(film: LayoutFilm): SetFilm {
  return {
    op: 'set_film',
    filmId: film.id,
    name: film.name,
    cuts: film.cuts.map(filmCutInput),
    ...(film.fadeOut !== undefined ? { fadeOutS: film.fadeOut } : {}),
  };
}

