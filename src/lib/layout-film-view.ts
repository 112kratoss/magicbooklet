/**
 * A layout's films as an agent reads them: each film's cuts in the operation's own words and
 * units, so what is read can be sent back, with when each is on screen; and its report as text with
 * its problems beside it. Names are the creator's words, as everywhere in a layout's view.
 */

import type { LayoutDoc } from './layout-doc-limits';
import { filmCutInput } from './layout-film-ops';
import { layoutFilmById, planLayoutFilm } from './layout-film-frames';
import { buildLayoutFilmReport, renderLayoutFilmReport } from './layout-film-report';
import type { LayoutOp } from './layout-op-schemas';
import { LAYOUT_PROBLEMS_PER_REPORT, layoutProblemsAndWarnings, type LayoutProblem } from './layout-shot-report';

const milli = (seconds: number): number => Math.round(seconds * 1000) / 1000;

/** The films with their cuts; empty where the layout has none. */
export function viewLayoutFilms(doc: LayoutDoc): Record<string, unknown>[] {
  return (doc.films ?? []).flatMap((film) => {
    const plan = planLayoutFilm(doc, film);
    if (!plan) return [];
    return [
      {
        film_id: film.id,
        name: film.name,
        duration_s: milli(plan.durationS),
        frame_count: plan.frameCount,
        fps: plan.fps,
        aspect: plan.aspect,
        ...(film.fadeOut !== undefined ? { fade_out_s: film.fadeOut } : {}),
        cuts: plan.cuts.map((placed) => ({ ...filmCutInput(film.cuts[placed.number - 1]!), on_screen_s: milli(placed.startS), lasts_s: milli(placed.lengthS) })),
      },
    ];
  });
}

/** Where a film goes from shot to shot, in its own seconds: what its clip shows, and what the prompt of a run with that clip names. */
export function filmCutsOnScreen(doc: LayoutDoc, filmId: string): { shot_id: string; at_s: number; lasts_s: number; in?: { kind: 'fade' | 'dissolve'; s: number } }[] | null {
  const film = layoutFilmById(doc, filmId);
  const plan = film && planLayoutFilm(doc, film);
  if (!film || !plan) return null;
  return plan.cuts.map((placed) => {
    const { in: comesIn } = film.cuts[placed.number - 1]!;
    return { shot_id: placed.shotId, at_s: milli(placed.startS), lasts_s: milli(placed.lengthS), ...(comesIn ? { in: { kind: comesIn.kind, s: comesIn.s } } : {}) };
  });
}

/**
 * Film views within so many characters: whole while they fit, and from the last one back with their
 * cuts counted (`cut_count`) and not given. `counted` names those, since `set_film` takes a whole
 * list and whoever was not shown one must not send it.
 */
export function fitLayoutFilms(views: readonly Record<string, unknown>[], characters: number): { films: Record<string, unknown>[]; counted: string[] } {
  for (let whole = views.length; ; whole--) {
    const films = views.map((view, index) => {
      if (index < whole) return view;
      const { cuts, ...rest } = view;
      return { ...rest, cut_count: (cuts as unknown[]).length };
    });
    if (whole === 0 || JSON.stringify(films).length <= characters) return { films, counted: views.slice(whole).map((view) => view.film_id as string) };
  }
}

export interface LayoutAgentFilmReport {
  film_id: string;
  /** What the film shows, in plain text. Holds names and labels. */
  report: string;
  problems: Pick<LayoutProblem, 'kind' | 'severity' | 'message'>[];
  warnings: Pick<LayoutProblem, 'kind' | 'severity' | 'message'>[];
}

const said = (found: readonly LayoutProblem[]) =>
  found.slice(0, LAYOUT_PROBLEMS_PER_REPORT).map(({ kind, severity, message }) => ({ kind, severity, message }));

/** The reports of these films, in order: always the first, and the others while the caller has time for one more. */
export function reportFilms(doc: LayoutDoc, filmIds: readonly string[], hasTime: () => boolean = () => true): LayoutAgentFilmReport[] {
  const reports: LayoutAgentFilmReport[] = [];
  for (const filmId of filmIds) {
    if (reports.length > 0 && !hasTime()) break;
    const report = buildLayoutFilmReport(doc, filmId);
    if (!report) continue;
    const { problems, warnings } = layoutProblemsAndWarnings(report);
    reports.push({ film_id: filmId, report: renderLayoutFilmReport(report), problems: said(problems), warnings: said(warnings) });
  }
  return reports;
}

/** The films a batch changed: the ones it cut, and the ones that show a shot it touched. */
export function filmsTouchedBy(ops: readonly LayoutOp[], doc: LayoutDoc, shotIds: readonly string[]): string[] {
  const cut = new Set(ops.flatMap((op) => (op.op === 'set_film' ? [op.filmId] : [])));
  const touched = new Set(shotIds);
  return (doc.films ?? []).filter((film) => cut.has(film.id) || film.cuts.some((each) => touched.has(each.shotId))).map((film) => film.id);
}

/** The shots a cut of a film in this batch wrote to: only a shape or a rate is written to a shot. */
export const shotsWrittenByFilms = (ops: readonly LayoutOp[]): string[] =>
  ops.flatMap((op) => (op.op === 'set_film' && (op.aspect !== undefined || op.fps !== undefined) ? op.cuts.map((cut) => cut.shotId) : []));
