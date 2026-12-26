/**
 * A film of a layout, handed to a video model: one prompt with a part for each cut, in the film's own
 * seconds. The words are the shot's writer's (layout-handoff.ts): each cut is asked of it as the
 * window of the shot it shows, and what a film says once (how everyone looks, what is heard, the
 * settings, the inputs) is asked of it as if the film were one shot. Here they are put together.
 *
 * Every time in a cut's view is the shot's own, so what a part of the studio stages is found where it
 * was staged; `clock` says it in the film's seconds, slow motion and all.
 */

import type { Entity } from '@/vendor/blockout/engine/types';

import { cueEnd, type LayoutCue } from './layout-cues';
import { LAYOUT_KIT_IDS, LAYOUT_LIMITS, type LayoutDoc, type LayoutFilm, type LayoutFilmCut } from './layout-doc-limits';
import { filmCutMoment, filmCutScreenTime, filmRateAt, layoutFilmById, planLayoutFilm, type LayoutFilmCutPlan, type LayoutFilmPlan } from './layout-film-frames';
import { inPromptWords, list, oneShotWords, tellLayoutCut, tellLayoutFilmOnce, tooManyCharacters, tooManyWords, type LayoutHandoff, type LayoutHandoffModel, type LayoutHandoffOptions, type LayoutShotTold } from './layout-handoff';
import { cameraJumpsIn } from './layout-handoff-camera';
import { filmRuns, filmRunsWords, type LayoutFilmRun } from './layout-handoff-film-runs';
import { isEverSeen, type LayoutPlaceLook } from './layout-handoff-looks';
import type { LayoutMoment, LayoutMomentProvider } from './layout-handoff-moments';
import { LAYOUT_MOMENT_PROVIDERS } from './layout-handoff-providers';
import { countWords, figuresGone, keptEveryMove, roomLeft, shorten } from './layout-handoff-shorten';
import { whatItIs } from './layout-handoff-size';
import { allAtOnce, type InSteps } from './layout-in-steps';
import { layoutShotViewer, secondsWords, spanWords, type LayoutShotView } from './layout-handoff-view';
import { colourWord } from './layout-light';

export interface LayoutFilmCutTold {
  /** Its number in the film, from 1, as the prompt calls it. */
  shot: number;
  shot_id: string;
  at_s: number;
  lasts_s: number;
  /** Its part of the prompt. Holds names, labels and notes. */
  words: string;
}

export interface LayoutFilmHandoff extends LayoutHandoff {
  /** The film. It stands in `shot_id` too, which is where a clip is asked for by it. */
  film_id: string;
  cuts: LayoutFilmCutTold[];
  /** The runs to make it in, where it is longer than one: each is to be a film of its own. */
  runs?: LayoutFilmRun[];
}

/** A moment shorter than this happens at once. */
const AT_ONCE_S = 0.05;
/** Lines of advice, and of what was left out, given one by one. */
const MOST_LINES = 12;
const milli = (seconds: number): number => Math.round(seconds * 1000) / 1000;

interface CutView {
  cut: LayoutFilmCut;
  placed: LayoutFilmCutPlan;
  view: LayoutShotView;
  clock(seconds: number): number;
}

function cutViewsOf(doc: LayoutDoc, film: LayoutFilm, plan: LayoutFilmPlan): CutView[] {
  const viewOf = layoutShotViewer(doc);
  return plan.cuts.map((placed) => {
    const cut = film.cuts[placed.number - 1]!;
    // `to` is where the next cut begins: the last frame of this one is the one before, and its picture is the last anybody sees.
    const last = Math.max((cut.from + cut.to) / 2, filmCutMoment(cut, placed.lengthS - 1 / plan.fps));
    return {
      cut,
      placed,
      view: viewOf(cut.shotId, { from: cut.from, to: cut.to, last }),
      // What is on screen as it ends lasts to the end of it.
      clock: (at) => placed.startS + (at >= last - 1e-6 ? placed.lengthS : Math.min(placed.lengthS, filmCutScreenTime(cut, Math.max(cut.from, at)) ?? 0)),
    };
  });
}

/* --------------------------------------- one cut's part --------------------------------------- */

/** What of a moment a cut shows: one that happens at once is in it or not, and one that lasts is told for as long as it is on screen. */
function shownOf(moment: LayoutMoment, { from, shot: { duration: to } }: LayoutShotView): LayoutMoment[] {
  if (moment.lengthS <= AT_ONCE_S) return moment.atS >= from && moment.atS < to ? [moment] : [];
  const [begins, ends] = [Math.max(from, moment.atS), Math.min(to, moment.atS + moment.lengthS)];
  return ends - begins > AT_ONCE_S ? [{ ...moment, atS: begins, lengthS: ends - begins }] : [];
}

/** The providers of one cut, for what the cut shows of their moments. */
const within = (providers: readonly LayoutMomentProvider[]): LayoutMomentProvider[] =>
  providers.map((provider) => ({
    ...provider,
    momentsOf(request) {
      const answer = provider.momentsOf(request);
      return { ...answer, moments: answer.moments.flatMap((moment) => shownOf(moment, request.view)) };
    },
  }));

/** Nobody sees the difference between two speeds this near each other. */
const SAME_RATE = 0.05;
const rateWords = (rate: number): string => (Math.abs(rate - 1) < SAME_RATE ? 'real speed' : rate < 1 ? `${Math.round(rate * 100) / 100} of real speed` : `${Math.round(rate * 10) / 10} times real speed`);

/** "in slow motion, 0.3 of real speed", or a ramp by the seconds it turns at. Null at life's own speed. */
function speedWords({ cut, clock }: CutView): string | null {
  const times = [cut.from, ...(cut.speed ?? []).map(({ at }) => at).filter((at) => at > cut.from && at < cut.to), cut.to];
  const rates = times.map((at) => ({ at, rate: filmRateAt(cut.speed, at) }));
  if (rates.every(({ rate }) => Math.abs(rate - 1) < SAME_RATE)) return null;
  const first = rates[0]!.rate;
  if (rates.every(({ rate }) => Math.abs(rate - first) < SAME_RATE)) return `${first < 1 ? 'in slow motion' : 'sped up'}, ${rateWords(first)}`;
  // Where it holds one speed, only the end of that is a turn.
  const turns = rates.filter(({ rate }, index) => [rates[index - 1], rates[index + 1]].some((other) => other && Math.abs(rate - other.rate) >= SAME_RATE));
  return `the speed changing: ${turns.map(({ at, rate }) => `${rateWords(rate)} at ${secondsWords(clock(at))} s`).join(', ')}`;
}

function comesInWords({ cut, placed }: CutView): string | null {
  if (!cut.in || placed.inFrames === 0) return null;
  return cut.in.kind === 'dissolve' ? `dissolving in over the end of shot ${placed.number - 1} for ${secondsWords(cut.in.s)} s` : `fading up from black over ${secondsWords(cut.in.s)} s`;
}

/** A camera no further than this from where it stood, turned no further and with a lens no longer or shorter, is that camera again: metres, radians and times. */
const AGAIN = { metres: 0.5, turn: (10 * Math.PI) / 180, lens: 1.1 };

/** Whether a cut opens as another of the same shot began or ended: a shot whose camera has moved on since is another picture. */
function opensAs({ view }: CutView, { view: other }: CutView): boolean {
  const { camera } = view.at(view.from);
  return [other.from, other.shot.duration].some((time) => {
    const { camera: was } = other.at(time);
    const turned = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)));
    const away = Math.hypot(camera.position.x - was.position.x, camera.position.y - was.position.y, camera.position.z - was.position.z);
    return away <= AGAIN.metres && turned(was.pan, camera.pan) <= AGAIN.turn && turned(was.tilt, camera.tilt) <= AGAIN.turn && Math.abs(Math.log(camera.focalLength / was.focalLength)) <= Math.log(AGAIN.lens);
  });
}

/** "Shot 2 (3.2-6 s), dissolving in …, the camera of shot 1 again". */
function headingOf(told: CutView, all: readonly CutView[]): string {
  const { number, startS, lengthS, shotId } = told.placed;
  const before = all.find((other) => other.placed.shotId === shotId && other.placed.number < number && opensAs(told, other));
  return [`Shot ${number} (${spanWords(startS, startS + lengthS).join('-')} s)`, comesInWords(told), before ? `the camera of shot ${before.placed.number} again` : null, speedWords(told)].filter(Boolean).join(', ');
}

/** One cut's part of the prompt. */
interface Part {
  one: CutView;
  /** Its light is the light of the cut before, which has said it. */
  sameLight: boolean;
  told: LayoutShotTold;
  /** Whether there is room for the size of its picture, its side and its height. */
  opened: boolean;
}

function* partsOf(doc: LayoutDoc, cuts: readonly CutView[], model: LayoutHandoffModel, providers: readonly LayoutMomentProvider[]): InSteps<Part[]> {
  /** People by the colour that was theirs alone, a crowd or a giant by what it is, and shots by their notes: said once in a film. */
  const told = new Set<string>();
  let light: string | undefined;
  const parts: Part[] = [];
  for (const [index, one] of cuts.entries()) {
    const { view } = one;
    const stays = cuts[index - 1]?.view.scene.id === view.scene.id;
    // The place and its light are said again only when the film comes back from somewhere else.
    const known = new Set([...told, ...(stays ? view.scene.entities.filter(({ assetId }) => LAYOUT_KIT_IDS.has(assetId)).map(({ id }) => id) : [])]);
    const cut = tellLayoutCut(doc, model, within(providers), { of: 'cut', view, clock: one.clock, known });
    const { shot, light: lit } = cut.partsNow();
    for (const entity of view.subjects) {
      if (!entity.label || !shot) continue;
      const [name, what] = [view.nameOf(entity.id), whatItIs(entity)];
      const isIntroduced = what !== null && (shot.includes(`${name}, ${what},`) || (shot.includes(`${name} is the `) && shot.includes(`, ${what},`)));
      if (isIntroduced || shot.includes(`${name} is the ${colourWord(entity.label.color)} `)) told.add(entity.id);
    }
    told.add(view.shot.id);
    const sameLight = stays && lit === light;
    light = lit;
    parts.push({ one, told: cut, sameLight, opened: false });
    yield;
    // Its camera, which is the other half of the work, is remembered for when it is told.
    cut.camera();
    yield;
  }
  return parts;
}

function partWords({ one, told, opened, sameLight }: Part, cuts: readonly CutView[], film: LayoutFilm): string {
  const { goal, shot, action, light } = told.partsNow();
  const camera = told.camera()!;
  // Black is between two cuts, and each of them has half of it to tell.
  const next = cuts[one.placed.number];
  const fades = next ? (next.cut.in?.kind === 'fade' && next.placed.inFrames > 0 ? next.cut.in.s : 0) : (film.fadeOut ?? 0);
  const last = fades > 0 ? `It goes to black over the last ${secondsWords(fades)} s.` : '';
  return `${headingOf(one, cuts)}: ${[goal, shot, action, opened ? camera.opening : camera.brief, camera.does, sameLight ? '' : light, last].filter(Boolean).join(' ')}`;
}

/* ---------------------------------- what the film says once ----------------------------------- */

/** An entity of a scene, told apart from one of the same id in another. */
const keyOf = (sceneId: string, entityId: string): string => `${sceneId} ${entityId}`;
const sameLook = (one: unknown, other: unknown): boolean => JSON.stringify(one) === JSON.stringify(other);

interface Cast {
  entities: Entity[];
  subjects: Entity[];
  names: Map<string, string>;
}

/** Everyone any cut shows, each once: a label that is in two scenes is the same person, but where each has a look of its own. */
function castOf(cuts: readonly CutView[]): Cast {
  const names = new Map<string, string>();
  const shown = new Map<string, Entity>();
  const subjects = new Set<string>();
  /** Whom the name alone does not tell from another: they are told by the shots they are in. */
  const apart = new Set<string>();
  for (const { view } of cuts) {
    for (const entity of view.scene.entities) {
      const key = keyOf(view.scene.id, entity.id);
      if (LAYOUT_KIT_IDS.has(entity.assetId)) continue;
      const name = view.nameOf(entity.id);
      if (!names.has(key)) names.set(key, name);
      if (shown.has(key) || !isEverSeen(view, entity)) continue;
      const known = [...shown].find(([other, { label }]) => Boolean(label) === Boolean(entity.label) && names.get(other) === name);
      // Two whom nobody has named may be two people: they are one where they look the same, and told apart where either has a look.
      if (known && (entity.label || entity.look || known[1].look)) {
        const [other, { look }] = known;
        if (sameLook(entity.look, look) || (entity.label && !entity.look)) continue;
        if (entity.label && !look) {
          shown.set(other, { ...known[1], look: entity.look });
          continue;
        }
        apart.add(key);
        // His look is not the other's, whose own nobody has given.
        if (!entity.look) apart.add(other);
      }
      shown.set(key, { ...entity, id: key });
      if (view.subjects.some(({ id }) => id === entity.id)) subjects.add(key);
    }
  }
  for (const key of apart) {
    const inShots = cuts.flatMap(({ view, placed }) => (view.scene.entities.some((entity) => keyOf(view.scene.id, entity.id) === key && isEverSeen(view, entity)) ? [String(placed.number)] : []));
    names.set(key, `${names.get(key)} in ${inShots.length === 1 ? 'shot' : 'shots'} ${list(inShots)}`);
  }
  return { entities: [...shown.values()], subjects: [...shown].filter(([key]) => subjects.has(key)).map(([, entity]) => entity), names };
}

/** The places the cuts are in, each once. */
function placesOf(cuts: readonly CutView[]): LayoutPlaceLook[] {
  const first = cuts.filter(({ view }, index) => cuts.findIndex((other) => other.view.scene.id === view.scene.id) === index);
  const alone = first.length === 1;
  return first.map(({ view: { scene }, placed }) => ({ id: scene.id, name: alone ? 'the place' : `the place in shot ${placed.number}`, look: scene.look }));
}

/** Two cues of a scene nearer than this are one sound, heard in two of its shots. */
const SAME_SOUND_S = 0.5;
/** A line that lasts this much longer than the film is cut off. */
const CUT_OFF_S = 0.3;

interface Heard {
  cue: LayoutCue;
  scene: string;
  /** The second of the scene it begins at, by the clock its shots share. */
  own: number;
  /** The film's seconds, and the number of the last cut it is heard in. */
  from: number;
  to: number;
  last: number;
  /** Whether that cut ends before the sound does. */
  goesOn: boolean;
}

/**
 * What is heard, in the film's seconds. A line, or a sound that happens at once, is told where a cut
 * shows it begin, and once: not again where the film cuts to another shot of the same moment, or
 * shows it a second time. What goes on (rain, music) is told from where it is first heard to where it
 * is last, across cuts between shots of one scene. `unheard` are the lines no cut shows the start of.
 */
function filmCues(cuts: readonly CutView[], filmS: number, shotName: (shotId: string) => string): { cues: LayoutCue[]; unheard: string[]; cutShort: string[] } {
  const heard: Heard[] = [];
  const cutOff: Array<Pick<Heard, 'cue' | 'scene' | 'own'> & { words: string }> = [];
  for (const { cut, view, clock, placed } of cuts) {
    const scene = view.scene.id;
    const { duration: whole } = view.scene.shots.find(({ id }) => id === placed.shotId)!;
    const same = (cue: LayoutCue) => (one: { cue: LayoutCue; scene: string }) => one.scene === scene && one.cue.kind === cue.kind && one.cue.text === cue.text && one.cue.by === cue.by;
    for (const cue of view.shot.cues ?? []) {
      const ends = cueEnd(cue, whole);
      const goesOn = cue.kind !== 'line' && ends - cue.at > AT_ONCE_S;
      if (!goesOn) {
        const known = heard.some((one) => same(cue)(one) && Math.abs(one.own - cue.at) < SAME_SOUND_S);
        if (cue.at >= cut.from && cue.at < cut.to) {
          if (!known) heard.push({ cue, scene, own: cue.at, from: clock(cue.at), to: clock(cue.at), last: placed.number, goesOn: false });
        } else if (cue.kind === 'line' && cue.at < cut.to && ends > cut.from + AT_ONCE_S) {
          cutOff.push({ cue, scene, own: cue.at, words: `The line “${cue.text}” begins before shot ${placed.number} does, at ${secondsWords(cue.at)} s of ${shotName(placed.shotId)}, so it is not in the prompt.` });
        }
        continue;
      }
      const [begins, stops] = [Math.max(cut.from, cue.at), Math.min(cut.to, ends)];
      if (stops - begins <= AT_ONCE_S) continue;
      // It goes on across a cut where it was still heard as the one before ended, is heard as this one begins, and sounds in all that is between.
      const goesPast = stops >= cut.to - 1e-6;
      const known = heard.findLast((one) => same(cue)(one) && Math.abs(one.own - cue.at) < SAME_SOUND_S);
      const stays = known?.goesOn && begins <= cut.from && cuts.slice(known.last, placed.number - 1).every(({ cut: between, view: { scene: there } }) => there.id === scene && between.from < ends && between.to > cue.at);
      if (known && stays) Object.assign(known, { to: Math.max(known.to, clock(stops)), last: placed.number, goesOn: goesPast });
      else heard.push({ cue, scene, own: cue.at, from: clock(begins), to: clock(stops), last: placed.number, goesOn: goesPast });
    }
  }
  const cues = heard.map(({ cue, scene, from, to }, index): LayoutCue => {
    const { length, by, ...rest } = cue;
    void length;
    return { ...rest, id: String(index).padStart(4, '0'), at: from, ...(by ? { by: keyOf(scene, by) } : {}), ...(cue.kind === 'line' ? {} : { length: to - from }) };
  });
  const unheard = cutOff.filter(({ cue, scene, own }) => !heard.some((one) => one.scene === scene && one.cue.text === cue.text && one.cue.by === cue.by && Math.abs(one.own - own) < SAME_SOUND_S)).map(({ words }) => words);
  // By how long they take to say: nobody speaks in slow motion.
  const cutShort = heard.flatMap(({ cue, from }) => {
    const takes = cueEnd(cue, Infinity) - cue.at;
    return cue.kind === 'line' && from + takes > filmS + CUT_OFF_S ? [`The line “${cue.text}” takes about ${secondsWords(takes)} s to say, and the film ends ${secondsWords(filmS - from)} s after it begins: it may be cut off.`] : [];
  });
  return { cues, unheard: [...new Set(unheard)], cutShort };
}

/** The film as one shot, for what is asked of it once. Nothing moves in it: that is each cut's to tell. */
function wholeView(film: LayoutFilm, plan: LayoutFilmPlan, cuts: readonly CutView[], cues: LayoutCue[]): LayoutShotView {
  const [{ view: first }] = cuts as [CutView];
  const { entities, subjects, names } = castOf(cuts);
  const opening = first.at(first.from);
  const { notes, ...shot } = first.shot;
  void notes;
  return {
    scene: { ...first.scene, entities, blocking: [] },
    shot: { ...shot, id: film.id, name: film.name, duration: plan.durationS, cues },
    from: 0,
    subjects,
    at: () => opening,
    stateOf: () => undefined,
    bodyOf: () => ({}),
    evaluator: first.evaluator,
    isThere: (key) => entities.some(({ id }) => id === key),
    thingsAt: () => [],
    // Whoever is in the cast is seen: where is each cut's to say.
    seen: (key) => (entities.some(({ id }) => id === key) ? { inFrame: true, across: 0.5, tall: 0.5, whole: true, cutBy: null, topIn: true, bottomIn: true, facing: 'front', metresAway: 5 } : undefined),
    nameOf: (key) => names.get(key) ?? key,
  };
}

/* ----------------------------------------- put together ---------------------------------------- */

const someOf = (lines: readonly string[]): string[] => (lines.length > MOST_LINES ? [...lines.slice(0, MOST_LINES), `And ${lines.length - MOST_LINES} more.`] : [...lines]);

/** The same advice of many cuts said once, with whose it is: "Shots 1 and 3: Left and right: …". */
function byShots(cuts: ReadonlyArray<{ one: CutView; lines: readonly string[] }>, shotName: (shotId: string) => string): string[] {
  const whose = new Map<string, LayoutFilmCutPlan[]>();
  for (const { one, lines } of cuts) for (const line of new Set(lines)) whose.set(line, [...(whose.get(line) ?? []), one.placed]);
  return [...whose].map(([line, of]) => {
    // A time in what a cut says is missing is the shot's own, which is what its marks are put right by.
    const timed = /\d s\b/u.test(line);
    if (of.length === cuts.length && !timed) return line;
    const names = [...new Set(of.map(({ shotId }) => shotId))].map(shotName).join(', ');
    return `${of.length === 1 ? 'Shot' : 'Shots'} ${list(of.map(({ number }) => String(number)))}${timed ? ` (seconds of ${names})` : ''}: ${line}`;
  });
}

function goalOf(plan: LayoutFilmPlan, cuts: readonly CutView[]): string {
  const jumps = cuts.flatMap(({ view, clock }) => cameraJumpsIn(view).map(clock));
  if (cuts.length === 1) return oneShotWords(plan.durationS, jumps);
  return `One film of ${secondsWords(plan.durationS)} s in ${cuts.length} shots, cut from one to the next at the seconds given, and nowhere else${jumps.length > 0 ? ' but where a shot says that its camera jumps' : ''}.`;
}

export const buildLayoutFilmHandoff = (doc: LayoutDoc, filmId: string, model: LayoutHandoffModel, options?: LayoutHandoffOptions): LayoutFilmHandoff => allAtOnce(layoutFilmHandoffInSteps(doc, filmId, model, options));

/** The same, a cut at a time: for the studio, which draws in between. */
export function* layoutFilmHandoffInSteps(document: LayoutDoc, filmId: string, model: LayoutHandoffModel, options: LayoutHandoffOptions = {}): InSteps<LayoutFilmHandoff> {
  const doc = inPromptWords(document);
  const film = layoutFilmById(doc, filmId);
  const plan = film && planLayoutFilm(doc, film);
  if (!film || !plan) throw new Error(`no film "${filmId}"`);
  const cuts = cutViewsOf(doc, film, plan);
  yield;
  const seconds = plan.durationS;
  const { shotName = (shotId: string) => shotId } = options;
  const { cues, unheard, cutShort } = filmCues(cuts, seconds, shotName);

  let runs: LayoutFilmRun[] | undefined;
  const whole = tellLayoutFilmOnce(doc, filmId, model, options.picturesGone, {
    of: 'whole',
    view: wholeView(film, plan, cuts, cues),
    places: placesOf(cuts),
    tooLong(lengths) {
      const onScreen = cuts.map(({ placed, cut }) => ({ number: placed.number, startS: placed.startS, lengthS: placed.lengthS, dissolves: cut.in?.kind === 'dissolve' }));
      const parted = filmRuns(onScreen, lengths);
      runs = parted.map(({ from_shot, to_shot, at_s, lasts_s, run_s }) => ({ from_shot, to_shot, at_s: milli(at_s), lasts_s: milli(lasts_s), run_s }));
      return filmRunsWords({ seconds, films: LAYOUT_LIMITS.films }, { name: model.name, longest: Math.max(...lengths) }, parted, (shot, at) => {
        const { cut, placed } = cuts[shot - 1]!;
        return { shot: shotName(placed.shotId), at: filmCutMoment(cut, at - placed.startS) };
      });
    },
  });

  const { looks, audio } = whole.parts;
  const pictures = whole.inputs.flatMap((input) => (input.kind === 'image' ? [{ generationId: input.generation_id, handle: input.handle, label: input.label }] : []));
  const opening = model.clip ? `${model.clip.filmOpening ?? model.clip.opening}\n\n` : '';
  const goal = goalOf(plan, cuts);
  yield;
  const parts = yield* partsOf(doc, cuts, model, options.providers ?? LAYOUT_MOMENT_PROVIDERS);
  const written = (): string =>
    `${opening}${[`GOAL: ${goal}`, looks ? `${pictures.length > 0 ? 'REFERENCES' : 'LOOKS'}: ${looks}` : '', ...parts.map((part) => partWords(part, cuts, film)), audio ? `AUDIO: ${audio}` : ''].filter(Boolean).join('\n')}`;

  // Shortened as a shot is, all its cuts together: what goes next is the least of the whole film, and
  // a cut is not made to give up a blow for another's walk. The creator's own words are not counted.
  // Nor is that a camera holds still.
  const told = parts.map((part) => part.told);
  const own = countWords([looks, audio, ...told.map((cut) => cut.partsNow().goal)].join(' '));
  const { most } = model.wordsFor(seconds);
  const measure = () => {
    const prompt = written();
    return { prompt, words: countWords(prompt) - own - told.reduce((sum, cut) => sum + cut.camera()!.uncounted, 0), over: model.asSent(prompt, pictures).length - model.mostCharacters };
  };
  yield* shorten(told, most, measure);
  let now = measure();
  // Last, the size of each cut's picture, its side and its height, as a shot has them: while there is
  // room, and where no move or blow was left out.
  if (keptEveryMove(told)) {
    const room = roomLeft(told, most);
    let { words, over } = now;
    for (const part of parts) {
      const { opening, brief } = part.told.camera()!;
      const [more, longer] = [countWords(opening) - countWords(brief), opening.length - brief.length];
      if (over + longer > 0 || words + more > room) continue;
      part.opened = true;
      [words, over] = [words + more, over + longer];
    }
    now = measure();
  }
  const { prompt } = now;

  const unsaid = plan.cuts.filter(({ shotId }, index) => plan.cuts.findIndex((other) => other.shotId === shotId) === index && !cuts[index]!.view.shot.notes?.trim());
  const at = cuts.slice(1).map(({ placed }) => `${secondsWords(placed.startS)} s`);
  const left = parts
    .flatMap(({ one: { placed, clock }, told: { moments, kept, momentText } }) => moments.filter((moment) => kept.gone.has(moment)).map((moment) => ({ at: clock(moment.atS), words: `Shot ${placed.number}: ${momentText(moment, false)}` })))
    .sort((a, b) => a.at - b.at)
    .map(({ words }) => words);
  const beside: Array<{ one: CutView } & LayoutHandoff> = [];
  for (const { one, told: cut } of parts) {
    beside.push({ one, ...cut.handoff('') });
    yield;
  }
  const linesOf = (which: 'loose' | 'missing') => byShots(beside.map((cut) => ({ one: cut.one, lines: cut[which] })), shotName);
  return {
    ...whole,
    film_id: filmId,
    prompt,
    parts: { goal, ...(looks ? { looks } : {}), ...(audio ? { audio } : {}) },
    cuts: parts.map((part) => {
      const { number, shotId, startS, lengthS } = part.one.placed;
      return { shot: number, shot_id: shotId, at_s: milli(startS), lasts_s: milli(lengthS), words: partWords(part, cuts, film) };
    }),
    ...(runs ? { runs } : {}),
    does_not_fit: [...whole.does_not_fit, ...tooManyCharacters(prompt, model, pictures)],
    loose: [
      ...(at.length > 0 ? [`Cuts: a model may cut early, late or not at all. Hold the result against ${list(at)}.`] : []),
      ...someOf(linesOf('loose')),
      ...cutShort,
      ...tooManyWords(prompt, model, seconds),
    ],
    missing: [
      ...(unsaid.length > 0 ? [`Goal: what happens in ${list(unsaid.map(({ number, shotId }) => `shot ${number} (${shotName(shotId)})`))}, in one sentence${unsaid.length > 1 ? ' each' : ''}. Kept in a shot's notes, it is here next time.`] : []),
      ...whole.missing,
      ...someOf(linesOf('missing')),
    ],
    left_out: [
      ...someOf([...unheard, ...left]),
      ...figuresGone(told, (cut) => parts.find((part) => part.told === cut)!.one.placed.number),
      ...someOf(parts.flatMap(({ one, told: cut, opened }) => (opened || !cut.camera()!.opening ? [] : [`Shot ${one.placed.number}: ${cut.camera()!.opening}`]))),
    ],
  };
}
