/**
 * Where to part a film that is longer than a video model makes in one run: at its cuts, in as few
 * runs as will do and of about the same length, since a run is paid for and a short last one is
 * mostly lost. A dissolve is parted only where there is no other way, and a cut that is longer than
 * a run by itself is parted inside.
 *
 * Pure: seconds in, seconds out.
 */

import { list } from './layout-handoff';
import { secondsWords } from './layout-handoff-view';

/** A cut as it is on screen in the film. */
export interface FilmCutOnScreen {
  number: number;
  startS: number;
  lengthS: number;
  /** It is laid over the end of the cut before. */
  dissolves: boolean;
}

export interface LayoutFilmRun {
  /** The first and the last shot it shows, by their numbers in the film. */
  from_shot: number;
  to_shot: number;
  at_s: number;
  lasts_s: number;
}

interface Piece {
  number: number;
  from: number;
  to: number;
  /** What is lost where a run begins with it: nothing, a dissolve, or an unbroken shot. */
  begins: 'cut' | 'dissolve' | 'inside';
}

/** Within this of the longest is no longer than it: a boundary is a whole frame. */
const SAME_S = 0.05;
const COST = { run: 1e6, cut: 0, dissolve: 1e2, inside: 1e3 } as const;

function piecesOf(cuts: readonly FilmCutOnScreen[], longest: number): Piece[] {
  return cuts.flatMap(({ number, startS, lengthS, dissolves }) => {
    const parts = Math.max(1, Math.ceil((lengthS - SAME_S) / longest));
    return Array.from({ length: parts }, (_, part): Piece => ({
      number,
      from: startS + (lengthS * part) / parts,
      to: startS + (lengthS * (part + 1)) / parts,
      begins: part > 0 ? 'inside' : dissolves ? 'dissolve' : 'cut',
    }));
  });
}

/** The runs a film is made in, each of `longest` seconds or less. */
export function filmRuns(cuts: readonly FilmCutOnScreen[], longest: number): Array<LayoutFilmRun & { begins: Piece['begins'] }> {
  const pieces = piecesOf(cuts, longest);
  // The cheapest way to have made everything before piece n, and where its last run begins.
  const best: Array<{ cost: number; first: number }> = [{ cost: 0, first: 0 }];
  for (let end = 1; end <= pieces.length; end++) {
    let found = { cost: Infinity, first: end - 1 };
    for (let first = end - 1; first >= 0; first--) {
      const lasts = pieces[end - 1]!.to - pieces[first]!.from;
      if (lasts > longest + SAME_S) break;
      const parted = first === 0 ? 0 : COST[pieces[first]!.begins];
      const cost = best[first]!.cost + COST.run + parted + (lasts / longest) ** 2;
      if (cost < found.cost) found = { cost, first };
    }
    best.push(found);
  }
  const runs: Array<LayoutFilmRun & { begins: Piece['begins'] }> = [];
  for (let end = pieces.length; end > 0; end = best[end]!.first) {
    const [first, last] = [pieces[best[end]!.first]!, pieces[end - 1]!];
    runs.unshift({ from_shot: first.number, to_shot: last.number, at_s: first.from, lasts_s: last.to - first.from, begins: first.begins });
  }
  return runs;
}

const shotsOf = ({ from_shot: from, to_shot: to }: LayoutFilmRun): string => (from === to ? `shot ${from}` : `shots ${from} to ${to}`);
const secondsOf = ({ at_s: at, lasts_s: lasts }: LayoutFilmRun): string => `${secondsWords(at)} to ${secondsWords(at + lasts)} s`;

/**
 * What is said of such a film. `insideAt` gives the second of its own shot at a second of the film,
 * for a shot that is parted inside.
 */
export function filmRunsWords(
  film: { seconds: number; films: number },
  model: { name: string; longest: number },
  runs: ReturnType<typeof filmRuns>,
  insideAt: (shot: number, seconds: number) => { shotId: string; at: number },
): string {
  const dissolves = runs.filter(({ begins }, index) => index > 0 && begins === 'dissolve').map(({ from_shot: shot }) => `shot ${shot}`);
  const inside = runs.filter(({ begins }) => begins === 'inside').map(({ from_shot: shot, at_s: at }) => {
    const { shotId, at: own } = insideAt(shot, at);
    return `Shot ${shot} is longer than a run by itself: part it at ${secondsWords(own)} s of ${shotId}.`;
  });
  return [
    `The film is ${secondsWords(film.seconds)} s and ${model.name} makes ${secondsWords(model.longest)} s at most in one run.`,
    `Part it in ${runs.length}, each a film of its own with a clip and a run of its own: ${list(runs.map((run) => `${shotsOf(run)} (${secondsOf(run)})`))}.`,
    ...inside,
    dissolves.length > 0 ? `The dissolve into ${list(dissolves)} goes there: lay it over when the runs are joined.` : '',
    runs.length > film.films ? `A layout holds ${film.films} films: once a run is made, its film can make way for the next.` : '',
  ].filter(Boolean).join(' ');
}
