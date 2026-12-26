/**
 * What a film shows, told cut by cut from the document alone: when each cut is on screen, which
 * moments of which shot it shows, who is in it, and what is wrong or worth a second look where two
 * cuts meet. The frames are layout-film-frames.ts's, so a time told here is the frame the clip has.
 *
 * The checks of a cut are what an editor looks for, measured on the two frames that meet: the same
 * person from nearly the same side at nearly the same size (a jump cut), two people who change
 * sides, someone who turns round in mid-run. Each is advice: a film may mean it.
 */

import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { ShotSizeId } from '@/vendor/blockout/engine/types';

import { LAYOUT_KIT_IDS, LAYOUT_LIMITS, type LayoutDoc, type LayoutEntity, type LayoutFilmCut } from './layout-doc-limits';
import { filmCutMoment, filmRateAt, filmCutScreenTime, layoutFilmById, layoutShotById, planLayoutFilm, type LayoutFilmCutPlan } from './layout-film-frames';
import { entitiesInShot, isPresentAt } from './layout-presence';
import {
  LAYOUT_PROBLEMS_PER_REPORT,
  LAYOUT_REPORT_RENDER_LIMIT,
  layoutProblemSubject,
  layoutProblemsAndWarnings,
  sizeFromFill,
  subjectView,
  type Facing,
  type LayoutProblem,
} from './layout-shot-report';

export interface LayoutFilmSubject {
  id: string;
  label: string;
  size: ShotSizeId;
  facing: Facing;
  /** Across the picture, 0 its left edge and 1 its right. */
  x: number;
}

export interface LayoutFilmCutReport {
  number: number;
  shotId: string;
  shotName: string;
  /** When it is on screen, in the film. */
  startS: number;
  lengthS: number;
  startFrame: number;
  frameCount: number;
  /** The window of the shot it shows. */
  fromS: number;
  toS: number;
  in: { kind: 'cut' | 'fade' | 'dissolve'; s: number };
  /** The slowest and the fastest it plays, and when each is first reached in the film; null at life's speed. */
  speed: { slowest: number; slowestAtS: number; fastest: number; fastestAtS: number } | null;
  /** Who is in the picture at the middle of the cut, the largest first. */
  shows: LayoutFilmSubject[];
}

export interface LayoutFilmReport {
  filmId: string;
  name: string;
  durationS: number;
  frameCount: number;
  fps: number;
  aspect: string;
  fadeOutS: number;
  cuts: LayoutFilmCutReport[];
  problems: LayoutProblem[];
}

const round = (value: number, places: number): number => Number(value.toFixed(places)) || 0;
const s2 = (seconds: number): string => String(round(seconds, 2));

interface Seen {
  id: string;
  entity: LayoutEntity;
  fill: number;
  facing: Facing;
  x: number;
  /** The way from the subject to the camera on the ground, radians. */
  from: number;
  /** How fast it goes across the picture by its own way, the camera held still, in widths a second of the shot; + is to the right. */
  across: number;
}

/** Everyone with a name in the picture at a moment of a shot, the largest first. */
class ShotSight {
  private readonly evaluator: ShotEvaluator;
  private readonly aspect: number;
  readonly named: LayoutEntity[];

  constructor(doc: LayoutDoc, shotId: string, aspect: number) {
    const { scene, shot } = layoutShotById(doc, shotId)!;
    this.evaluator = new ShotEvaluator(scene, shot);
    this.aspect = aspect;
    this.named = entitiesInShot(scene, shot).filter((entity) => entity.label && !LAYOUT_KIT_IDS.has(entity.assetId));
  }

  at(time: number): Seen[] {
    const now = this.look(time);
    const { camera } = now;
    // A twentieth of a second on, seen from the same place: a camera that pans over somebody who
    // stands still sends them nowhere.
    const next = this.look(time + 0.05);
    return this.named
      .flatMap((entity): Seen[] => {
        const state = now.states.get(entity.id);
        if (!state) return [];
        const view = subjectView(camera, this.aspect, entity, state);
        if (!view.inFrame || !view.screen) return [];
        const after = next.states.get(entity.id);
        const later = after && subjectView(camera, this.aspect, entity, after).screen;
        return [
          {
            id: entity.id,
            entity,
            fill: view.fill,
            facing: view.facing,
            x: view.screen.x,
            from: Math.atan2(camera.position.x - state.position.x, camera.position.z - state.position.z),
            across: later ? (later.x - view.screen.x) / 0.05 : 0,
          },
        ];
      })
      .sort((a, b) => b.fill - a.fill);
  }

  /** The ids of whoever is in frame, and no more: what the sampling of a whole film needs. */
  who(time: number): string[] {
    const { camera, states } = this.look(time);
    return this.named.flatMap((entity) => {
      const state = states.get(entity.id);
      return state && subjectView(camera, this.aspect, entity, state).inFrame ? [entity.id] : [];
    });
  }

  private look(time: number) {
    // Without what jolts the camera, as a shot's own report has it.
    const { camera, entities } = this.evaluator.evaluate(time, false);
    const states = new Map(entities.map((state) => [state.entityId, state]));
    // Whoever has not appeared yet, or is gone, is in no picture.
    for (const { id, presence } of this.named) if (!isPresentAt(presence, time)) states.delete(id);
    return { camera, states };
  }
}

/** Two views of one subject nearer than this in angle, and in size, are one view that jumps. */
const JUMP_ANGLE = (30 * Math.PI) / 180;
const JUMP_FILL = 1.4;
/** Two people nearer than this across the picture have no side of it each. */
const SIDES_APART = 0.12;
/** Slower than this across the picture, widths a second, nobody is going anywhere in it. */
const CROSSES = 0.12;
/** Two moments of a scene nearer than this are one moment: the action goes on over the cut. */
const GOES_ON_S = 0.5;
/** A picture looked at this often, to say that somebody is in none of a film. */
const LOOK_EVERY_S = 0.5;

const turn = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

function speedOf(cut: LayoutFilmCut, plan: LayoutFilmCutPlan): LayoutFilmCutReport['speed'] {
  if (!cut.speed) return null;
  const times = [cut.from, ...cut.speed.map((point) => point.at).filter((at) => at > cut.from && at < cut.to), cut.to];
  const rates = times.map((at) => ({ rate: filmRateAt(cut.speed, at), atS: round(plan.startS + (filmCutScreenTime(cut, at) ?? 0), 3) }));
  const slowest = rates.reduce((best, each) => (each.rate < best.rate - 1e-9 ? each : best));
  const fastest = rates.reduce((best, each) => (each.rate > best.rate + 1e-9 ? each : best));
  if (slowest.rate === 1 && fastest.rate === 1) return null;
  return { slowest: round(slowest.rate, 3), slowestAtS: slowest.atS, fastest: round(fastest.rate, 3), fastestAtS: fastest.atS };
}

/** Null where the layout has no such film. */
export function buildLayoutFilmReport(doc: LayoutDoc, filmId: string): LayoutFilmReport | null {
  const film = layoutFilmById(doc, filmId);
  const plan = film && planLayoutFilm(doc, film);
  if (!film || !plan) return null;
  const problems: LayoutProblem[] = [];
  const advise = (kind: LayoutProblem['kind'], message: string, t: number, entityIds?: string[]): void => {
    problems.push({ kind, severity: 'warning', message, t: round(t, 3), ...(entityIds ? { entityIds } : {}) });
  };

  // Every shot is drawn in the film's shape, so it is looked at in that shape.
  const sights = new Map<string, ShotSight>();
  const sightOf = (shotId: string): ShotSight => {
    let sight = sights.get(shotId);
    if (!sight) sights.set(shotId, (sight = new ShotSight(doc, shotId, ASPECT_RATIOS[plan.aspect])));
    return sight;
  };

  const shown = new Set<string>();
  const cuts = plan.cuts.map((placed): LayoutFilmCutReport => {
    const cut = film.cuts[placed.number - 1]!;
    const sight = sightOf(cut.shotId);
    const looks = Math.max(4, Math.ceil(placed.lengthS / LOOK_EVERY_S));
    let anyone = false;
    for (let i = 0; i <= looks; i++) {
      for (const id of sight.who(filmCutMoment(cut, (placed.lengthS * i) / looks))) {
        shown.add(id);
        anyone = true;
      }
    }
    // It may be meant (a place before anybody is in it), and is easily missed: they walked out of the frame.
    if (!anyone && sight.named.length > 0) advise('empty_cut', `cut ${placed.number} (${cut.shotId}) shows nobody who has a name`, placed.startS);
    return {
      number: placed.number,
      shotId: cut.shotId,
      shotName: layoutShotById(doc, cut.shotId)!.shot.name,
      startS: round(placed.startS, 3),
      lengthS: round(placed.lengthS, 3),
      startFrame: placed.startFrame,
      frameCount: placed.frameCount,
      fromS: round(cut.from, 3),
      toS: round(cut.to, 3),
      in: cut.in ? { kind: cut.in.kind, s: cut.in.s } : { kind: 'cut', s: 0 },
      speed: speedOf(cut, placed),
      shows: sight.at(filmCutMoment(cut, placed.lengthS / 2)).map((seen) => ({
        id: seen.id,
        label: seen.entity.label?.text ?? seen.id,
        size: sizeFromFill(seen.fill),
        facing: seen.facing,
        x: round(seen.x, 2),
      })),
    };
  });

  const odd = plan.cuts.filter((placed) => layoutShotById(doc, placed.shotId)!.shot.aspect !== plan.aspect);
  if (odd.length > 0) {
    problems.push({
      kind: 'film_shape',
      severity: 'error',
      message: `the film is ${plan.aspect}, as its first cut is, and ${odd
        .slice(0, 6)
        .map((placed) => `cut ${placed.number} (${placed.shotId}) is ${layoutShotById(doc, placed.shotId)!.shot.aspect}`)
        .join(', ')}${odd.length > 6 ? ` and ${odd.length - 6} more` : ''}: set_film with aspect gives every shot one shape`,
    });
  }
  if (plan.durationS > LAYOUT_LIMITS.filmLongS) {
    const middle = plan.cuts.slice(1).reduce<LayoutFilmCutPlan | null>(
      (best, placed) => (best === null || Math.abs(placed.startS - plan.durationS / 2) < Math.abs(best.startS - plan.durationS / 2) ? placed : best),
      null,
    );
    advise(
      'film_long',
      `the film lasts ${s2(plan.durationS)} s and a clip ends at ${LAYOUT_LIMITS.filmMaxS} s${middle ? `: it parts best in two films at cut ${middle.number}, ${s2(middle.startS)} s in` : ''}`,
      middle?.startS ?? 0,
    );
  }
  const cast = new Map([...sights.values()].flatMap((sight) => sight.named.map((entity) => [entity.id, entity] as const)));
  for (const [id, entity] of cast) if (!shown.has(id)) advise('never_in_film', `${layoutProblemSubject(entity, id)} is in none of the film's cuts`, 0, [id]);

  for (const next of plan.cuts.slice(1)) {
    const before = plan.cuts[next.number - 2]!;
    const a = film.cuts[before.number - 1]!;
    const b = film.cuts[next.number - 1]!;
    if (before.sceneId !== next.sceneId) continue;
    // The moment on screen as the next one comes in. Under a dissolve the cut before it plays on
    // below, so its action is matched where the dissolve starts and not where the window ends.
    const leaves = b.in?.kind === 'dissolve' ? filmCutMoment(a, next.startS - before.startS) : a.to;
    // One shot that runs on is no cut to the eye, only a change of its speed.
    if (a.shotId === b.shotId && Math.abs(b.from - leaves) < 1 / plan.fps) continue;
    if (b.from < leaves - GOES_ON_S) {
      advise('action_repeats', `cut ${next.number} goes back ${s2(leaves - b.from)} s, so that much of the action is seen twice`, next.startS);
    }
    // What follows is of two pictures that meet, and through a dissolve or a fade they do not.
    if (b.in) continue;
    const leaving = sightOf(a.shotId).at(a.to);
    const coming = sightOf(b.shotId).at(b.from);
    const pairs = leaving.flatMap((was) => {
      const is = coming.find((candidate) => candidate.id === was.id);
      return is ? [{ was, is }] : [];
    });
    const name = (seen: Seen): string => layoutProblemSubject(seen.entity, seen.id);
    // The one the outgoing picture is of, where the incoming one is of the same.
    const main = pairs.find(({ was, is }) => was.id === leaving[0]?.id && is.id === coming[0]?.id);
    if (main) {
      const angle = turn(main.was.from, main.is.from);
      const ratio = Math.max(main.was.fill, main.is.fill) / Math.max(1e-6, Math.min(main.was.fill, main.is.fill));
      if (angle < JUMP_ANGLE && ratio < JUMP_FILL) {
        advise(
          'jump_cut',
          `cut ${next.number} is a jump cut on ${name(main.was)}: the camera sees the same size from ${Math.round((angle * 180) / Math.PI)}° round. Turn it 30° or more, or change the size`,
          next.startS,
          [main.was.id],
        );
      }
    }
    if (Math.abs(b.from - a.to) > GOES_ON_S) continue;
    const [one, two] = pairs;
    if (one && two && Math.abs(one.was.x - two.was.x) > SIDES_APART && Math.abs(one.is.x - two.is.x) > SIDES_APART && one.was.x < two.was.x !== one.is.x < two.is.x) {
      advise(
        'sides_swap',
        `${name(one.was)} and ${name(two.was)} change sides of the picture at cut ${next.number}: its camera is over the line between them`,
        next.startS,
        [one.was.id, two.was.id],
      );
      continue;
    }
    const turned = pairs.find(({ was, is }) => Math.abs(was.across) > CROSSES && Math.abs(is.across) > CROSSES && was.across > 0 !== is.across > 0);
    if (turned) {
      const way = (across: number): string => (across > 0 ? 'right' : 'left');
      advise(
        'direction_flips',
        `${name(turned.was)} goes ${way(turned.was.across)} across the picture and, from cut ${next.number}, ${way(turned.is.across)}: its camera is on the other side of the way they go`,
        next.startS,
        [turned.was.id],
      );
    }
  }

  return {
    filmId: film.id,
    name: film.name,
    durationS: round(plan.durationS, 3),
    frameCount: plan.frameCount,
    fps: plan.fps,
    aspect: plan.aspect,
    fadeOutS: film.fadeOut ?? 0,
    cuts,
    problems,
  };
}

/* ------------------------------- rendering --------------------------------- */

interface Plan {
  /** Subjects named in a cut's line. */
  shows: number;
  /** Cuts given a line. */
  cuts: number;
  problems: number;
  warnings: number;
}

function* plans(report: LayoutFilmReport): Generator<Plan> {
  const { problems, warnings } = layoutProblemsAndWarnings(report);
  let plan: Plan = {
    shows: 3,
    cuts: report.cuts.length,
    problems: Math.min(problems.length, LAYOUT_PROBLEMS_PER_REPORT),
    warnings: Math.min(warnings.length, LAYOUT_PROBLEMS_PER_REPORT),
  };
  const less = (change: Partial<Plan>): Plan => (plan = { ...plan, ...change });
  yield plan;
  yield less({ shows: 2 });
  yield less({ shows: 1 });
  while (plan.warnings > 3) yield less({ warnings: plan.warnings - 1 });
  yield less({ shows: 0 });
  while (plan.warnings > 1) yield less({ warnings: plan.warnings - 1 });
  // No line is cut in two: the cuts the text has no room for are counted, and the list has them all.
  while (plan.cuts > 1) yield less({ cuts: plan.cuts - 1 });
}

function cutLine(cut: LayoutFilmCutReport, shows: number): string {
  const comes = cut.in.kind === 'cut' ? '' : ` ${cut.in.kind} ${s2(cut.in.s)}s`;
  const { speed } = cut;
  const pace = !speed
    ? ''
    : speed.slowest === speed.fastest
      ? ` x${speed.slowest}`
      : `${speed.slowest < 1 ? ` slows to x${speed.slowest} at ${s2(speed.slowestAtS)}s` : ''}${speed.fastest > 1 ? ` speeds to x${speed.fastest} at ${s2(speed.fastestAtS)}s` : ''}`;
  const who = cut.shows.slice(0, shows).map((seen) => `${seen.label} ${seen.size} ${seen.facing} @${String(seen.x).replace(/^0\./, '.')}`);
  const more = cut.shows.length - who.length;
  const seen = shows === 0 ? '' : `: ${who.length ? `${who.join(', ')}${more > 0 ? ` +${more}` : ''}` : 'nobody named'}`;
  return `${cut.number} ${s2(cut.startS)}s f${cut.startFrame} for ${s2(cut.lengthS)}s ${cut.shotId} ${s2(cut.fromS)}-${s2(cut.toS)}${comes}${pace}${seen}`;
}

const saidOf = (found: readonly LayoutProblem[], most: number): string =>
  `${found.slice(0, most).map((problem) => problem.message).join('; ')}${found.length > most ? `; and ${found.length - most} more` : ''}`;

/** The film as text, at most LAYOUT_REPORT_RENDER_LIMIT characters. */
export function renderLayoutFilmReport(report: LayoutFilmReport): string {
  const { problems, warnings } = layoutProblemsAndWarnings(report);
  let text = '';
  for (const plan of plans(report)) {
    const left = report.cuts.length - plan.cuts;
    text = [
      `FILM ${report.filmId} "${report.name}" ${s2(report.durationS)}s ${report.frameCount} frames ${report.fps}fps ${report.aspect} cuts:${report.cuts.length}${report.fadeOutS ? ` fades out ${s2(report.fadeOutS)}s` : ''}`,
      ...report.cuts.slice(0, plan.cuts).map((cut) => cutLine(cut, plan.shows)),
      ...(left > 0 ? [`(+${left} more cuts)`] : []),
      `PROBLEMS: ${problems.length ? saidOf(problems, plan.problems) : 'none'}`,
      ...(warnings.length ? [`WARNINGS (advice): ${saidOf(warnings, plan.warnings)}`] : []),
    ].join('\n');
    if (text.length <= LAYOUT_REPORT_RENDER_LIMIT) return text;
  }
  return `${text.slice(0, LAYOUT_REPORT_RENDER_LIMIT - 1)}…`;
}
