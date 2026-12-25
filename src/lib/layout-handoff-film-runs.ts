/**
 * Where to part a film that is longer than a video model makes in one run: at its cuts, in as few
 * runs as will do, each as long as a run the model offers wherever the cuts allow it, and else of about
 * the same length, since a run is paid for and a short last one is mostly lost. A part that no run is as
 * long as is made as the next longer one, and its end cut off. A dissolve is parted only where there is
 * no other way, and a cut that is longer than a run by itself is parted inside.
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
  /** The length to run it at: the shortest the model offers that has room for it. What is over is cut off. */
  run_s: number;
}

/** A place where a run can begin, and the one before it end. */
interface Edge {
  at: number;
  /** The cut that begins here, or goes on. */
  number: number;
  /** What is lost where a run begins here: nothing, a dissolve, or an unbroken shot. */
  begins: 'cut' | 'dissolve' | 'inside';
  /** When what is before it is over: a dissolve lies over the end of it. */
  over: number;
}

/** Within this of the longest is no longer than it: a boundary is a whole frame. */
const SAME_S = 0.05;
const COST = { run: 1e6, cut: 0, dissolve: 1e2, inside: 1e3, noSuchRun: 10 } as const;

function edgesOf(cuts: readonly FilmCutOnScreen[], longest: number): Edge[] {
  const edges = cuts.map(({ number, startS, dissolves }, index): Edge => {
    const before = cuts[index - 1];
    return { at: startS, number, begins: dissolves ? 'dissolve' : 'cut', over: before ? before.startS + before.lengthS : startS };
  });
  for (const { number, startS, lengthS } of cuts) {
    const ends = startS + lengthS;
    const parts = Math.ceil((lengthS - SAME_S) / longest);
    if (parts < 2) continue;
    // In equal parts, or where runs of the longest length, from this cut or one before it, come to.
    const inside = Array.from({ length: parts - 1 }, (_, part) => startS + (lengthS * (part + 1)) / parts);
    for (const { startS: from } of cuts) for (let at = from + longest; at < ends - SAME_S; at += longest) if (at > startS + SAME_S) inside.push(at);
    for (const at of inside) edges.push({ at, number, begins: 'inside', over: at });
  }
  return edges.sort((a, b) => a.at - b.at || a.number - b.number).filter((edge, index, all) => edge.begins !== 'inside' || !all.slice(0, index).some(({ at, begins }) => begins === 'inside' && edge.at - at < 1e-6));
}

/** The runs a film is made in, each no longer than the longest of `lengths`, the seconds the model has. */
export function filmRuns(cuts: readonly FilmCutOnScreen[], lengths: readonly number[]): Array<LayoutFilmRun & { begins: Edge['begins'] }> {
  const offered = [...lengths].sort((a, b) => a - b);
  const longest = offered.at(-1)!;
  const last = cuts.at(-1)!;
  const edges: Edge[] = [...edgesOf(cuts, longest), { at: last.startS + last.lengthS, number: last.number + 1, begins: 'cut', over: last.startS + last.lengthS }];
  const runOf = (lasts: number): number => offered.find((length) => length >= lasts - SAME_S) ?? longest;
  // The cheapest way to have made everything before an edge, and where its last run begins.
  const best: Array<{ cost: number; first: number }> = [{ cost: 0, first: 0 }];
  for (let end = 1; end < edges.length; end++) {
    let found = { cost: Infinity, first: end - 1 };
    for (let first = end - 1; first >= 0; first--) {
      const lasts = edges[end]!.over - edges[first]!.at;
      if (lasts > longest + SAME_S) {
        // Where a dissolve lies over a cut, an edge further back can still be nearer than this one is long.
        if (edges[end]!.at - edges[first]!.at > longest + SAME_S) break;
        continue;
      }
      const over = runOf(lasts) - lasts;
      const cost = best[first]!.cost + COST.run + (first === 0 ? 0 : COST[edges[first]!.begins]) + (over > SAME_S ? COST.noSuchRun : 0) + (lasts / longest) ** 2;
      if (cost < found.cost) found = { cost, first };
    }
    best.push(found);
  }
  const runs: Array<LayoutFilmRun & { begins: Edge['begins'] }> = [];
  for (let end = edges.length - 1; end > 0; end = best[end]!.first) {
    const [first, next] = [edges[best[end]!.first]!, edges[end]!];
    const lasts = next.over - first.at;
    runs.unshift({ from_shot: first.number, to_shot: next.begins === 'inside' ? next.number : next.number - 1, at_s: first.at, lasts_s: lasts, run_s: runOf(lasts), begins: first.begins });
  }
  return runs;
}

const shotsOf = ({ from_shot: from, to_shot: to }: LayoutFilmRun): string => (from === to ? `shot ${from}` : `shots ${from} to ${to}`);
const secondsOf = ({ at_s: at, lasts_s: lasts, run_s: run }: LayoutFilmRun): string =>
  `${secondsWords(at)} to ${secondsWords(at + lasts)} s${run - lasts > SAME_S ? `, made ${secondsWords(run)} s long and cut off after ${secondsWords(lasts)} s` : ''}`;

/**
 * What is said of such a film. `insideAt` gives the second of its own shot at a second of the film,
 * for a shot that is parted inside.
 */
export function filmRunsWords(
  film: { seconds: number; films: number },
  model: { name: string; longest: number },
  runs: ReturnType<typeof filmRuns>,
  insideAt: (shot: number, seconds: number) => { shot: string; at: number },
): string {
  const dissolves = runs.filter(({ begins }, index) => index > 0 && begins === 'dissolve').map(({ from_shot: shot }) => `shot ${shot}`);
  const inside = runs.filter(({ begins }) => begins === 'inside').map(({ from_shot: shot, at_s: at }) => {
    const { shot: name, at: own } = insideAt(shot, at);
    return `Shot ${shot} is longer than a run by itself: part it at ${secondsWords(own)} s of ${name}.`;
  });
  return [
    `The film is ${secondsWords(film.seconds)} s and ${model.name} makes ${secondsWords(model.longest)} s at most in one run.`,
    `Part it in ${runs.length}, each a film of its own with a clip and a run of its own: ${list(runs.map((run) => `${shotsOf(run)} (${secondsOf(run)})`))}.`,
    ...inside,
    dissolves.length > 0 ? `The dissolve into ${list(dissolves)} goes there: lay it over when the runs are joined.` : '',
    // The film that is parted is one of them for as long as it is there.
    runs.length >= film.films ? `A layout holds ${film.films} films, this one among them: once a run is made, its film can make way for the next.` : '',
  ].filter(Boolean).join(' ');
}
