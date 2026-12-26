/**
 * A shot of a layout, handed to a video model: the prompt in parts, the settings, which input goes in
 * which slot, what does not fit, and what words leave loose. Worked out by code from the document
 * alone: no model is asked, nothing is priced, started, fetched or signed, and the same layout gives
 * the same answer.
 *
 * It says what the layout holds and invents nothing. What a good prompt also needs and the layout
 * does not hold (how it looks, what is heard) is listed as missing, for whoever writes the run.
 *
 * Names, labels and notes in the prompt are the creator's words: whoever shows it to a model says so.
 */

import { assetSpec } from '@/vendor/blockout/engine/assets';
import type { Entity } from '@/vendor/blockout/engine/types';

import { crowdOf, isLayoutCrowd } from './layout-crowd';
import { LAYOUT_KIT_IDS, type LayoutDoc } from './layout-doc-limits';
import { planLayoutExport } from './layout-export-plan';
import { cameraJumpsIn, cameraTold, type CameraTold } from './layout-handoff-camera';
import { type LayoutMoment, type LayoutMomentProvider } from './layout-handoff-moments';
import { LAYOUT_MOMENT_PROVIDERS } from './layout-handoff-providers';
import { stageWords, whatItIs } from './layout-handoff-size';
import { countWords, everythingKept, figuresGone, keptEveryMove, roomLeft, shorten, type FrameFigures, type Kept, type PartToShorten } from './layout-handoff-shorten';
import { allAtOnce } from './layout-in-steps';
import { introducedAs, lookWords, secondsWords, viewLayoutShot, type LayoutShotView } from './layout-handoff-view';
import { isEverSeen, tellLooks, withoutAt, type LayoutLooksTold, type LayoutPictureTold, type LayoutPlaceLook } from './layout-handoff-looks';
import { cuePromptWords } from './layout-cues';
import { hasFace } from './layout-face';
import { colourWord, layoutLightFacts, lightPromptWords } from './layout-light';

/** What the handoff asks of a model, read off its published description (layout-handoff-model.ts). */
export interface LayoutHandoffModel {
  id: string;
  name: string;
  /** The lengths a run can have, seconds, each with the value its setting takes. */
  lengths: ReadonlyArray<{ seconds: number; value: string | number }>;
  /** The longest run that is sent the clip or a picture, seconds. Null: as long as any other. */
  mostSecondsWithReferences: number | null;
  /** The shapes it offers. None: it takes no shape setting. */
  aspects: readonly string[];
  /** Its slot for a reference clip, with the words that tell the model what the clip is. Null: it takes none. */
  clip: { slot: string; minSeconds: number | null; maxSeconds: number | null; opening: string; /** The same of a clip with cuts in it. */ filmOpening?: string } | null;
  /** Its slot for reference pictures, with how many a run takes beside the clip, where there is one. Null: it takes none. */
  pictures: { slot: string; max: number } | null;
  /** A picture without which it makes nothing: one the video opens on, or that or a reference picture. Null: words are enough. */
  needs: 'start frame' | 'start frame or picture' | null;
  sound: 'always' | 'switch' | 'none' | 'unknown';
  /** How long a prompt works best, in words, by the length of the run. */
  wordsFor(seconds: number): { fewest: number; most: number };
  /** The most characters its provider takes. */
  mostCharacters: number;
  /** The prompt as its provider is sent it: the start writes in which picture each @name means, in the model's own way. */
  asSent(prompt: string, pictures: readonly LayoutPictureTold[]): string;
}

export type LayoutPromptPart = 'goal' | 'looks' | 'shot' | 'action' | 'camera' | 'light' | 'audio';

export type LayoutHandoffInput =
  /** The clip, made with request_layout_export. */
  | { slot: string; kind: 'video'; from: 'request_layout_export'; shot_id: string }
  /** A picture of the creator's, by its creation: get_generation gives its address. `label` is their words. */
  | { slot: string; kind: 'image'; from: 'get_generation'; generation_id: string; handle: string; label: string };

export interface LayoutHandoff {
  model_id: string;
  shot_id: string;
  takes_clip: boolean;
  /** The parts below, joined, with the clip's opening lines first where there is a clip. */
  prompt: string;
  parts: Partial<Record<LayoutPromptPart, string>>;
  settings: Record<string, string | number | boolean>;
  /** What to send, by slot: the pictures in the order their slot takes them. */
  inputs: LayoutHandoffInput[];
  /** Where reference pictures of the people and the place go. Null: the model takes none. */
  pictures: { slot: string; max: number } | null;
  does_not_fit: string[];
  /** What words cannot hold a model to: look for these in the result. */
  loose: string[];
  /** What the layout does not say. Add it, or ask the person. */
  missing: string[];
  left_out: string[];
}

/** Subjects told one by one in a frame; more are counted. */
const MOST_SUBJECTS = 6;
/** Moments that were cut, named one by one. */
const MOST_LEFT_OUT = 8;
/** Those whose look nobody gave, named one by one. */
const MOST_WITHOUT = 12;
const SAME_SECONDS = 0.05;
const SETTLED_S = 0.05;

const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
export const list = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** The layout as a prompt can say it: no "@" in any of the creator's words. Ids and colours never hold one. */
export function inPromptWords(doc: LayoutDoc): LayoutDoc {
  const stored = JSON.stringify(doc);
  return stored.includes('@') ? (JSON.parse(stored, (_key, value: unknown) => (typeof value === 'string' ? withoutAt(value) : value)) as LayoutDoc) : doc;
}

/* ----------------------------------------- the parts ----------------------------------------- */

/** The subjects to tell: the labelled ones, and the others while there are few of them. */
function toldSubjects(view: LayoutShotView): { told: Entity[]; counted: Entity[] } {
  const labelled = view.subjects.filter((entity) => entity.label);
  const others = view.subjects.filter((entity) => !entity.label);
  const told = [...labelled, ...(others.length <= 3 ? others : [])].slice(0, MOST_SUBJECTS);
  return { told, counted: view.subjects.filter((entity) => !told.includes(entity)) };
}

/** "3 men and 1 sedan car", of the ones in the picture. */
function countedWords(view: LayoutShotView, counted: readonly Entity[], time: number): string {
  const kinds = new Map<string, number>();
  for (const entity of counted) {
    if (!view.seen(entity.id, time)?.inFrame) continue;
    const { category } = assetSpec(entity.assetId);
    const kind = { people: 'people', animals: 'animals', vehicles: 'vehicles' }[category as string] ?? 'things';
    kinds.set(kind, (kinds.get(kind) ?? 0) + (crowdOf(entity)?.count ?? 1));
  }
  const ONE: Record<string, string> = { people: 'person', animals: 'animal', vehicles: 'vehicle', things: 'thing' };
  return list([...kinds].map(([kind, count]) => `${count} other ${count === 1 ? ONE[kind] : kind}`));
}

const tallIn = (view: LayoutShotView, { id }: Entity, time: number): number => {
  const seen = view.seen(id, time);
  return seen?.inFrame ? seen.tall : 0;
};

/** Of a frame with fewer figures these keep theirs: the ones it is of. */
const LARGEST = 2;

/** `known`: whom an earlier cut told. What each of the others is goes with its name, once. Null: all of them by name alone, as in a last frame. */
function frameWords(view: LayoutShotView, time: number, figures: FrameFigures, known: ReadonlySet<string> | null = null): string[] {
  const { told, counted } = toldSubjects(view);
  const tallest = figures === 'largest' ? [...told].sort((a, b) => tallIn(view, b, time) - tallIn(view, a, time)).slice(0, LARGEST) : told;
  const lines = told.flatMap((entity) => {
    const look = lookWords(view, entity, time, true, figures !== 'none' && tallest.includes(entity));
    return look ? [`${known && !known.has(entity.id) ? introducedAs(view, entity) : view.nameOf(entity.id)} ${look}`] : [];
  });
  const rest = countedWords(view, counted, time);
  return rest ? [...lines, `${rest} in view`] : lines;
}

const NOBODY: ReadonlySet<string> = new Set();

/** Which stand-in of the clip is whom. A colour is said only where no other subject has it. `known`: an earlier cut told them by theirs. */
function standInWords(view: LayoutShotView, known = NOBODY): string {
  const { told } = toldSubjects(view);
  const colours = told.map((entity) => (entity.label ? colourWord(entity.label.color) : null));
  return told
    .flatMap((entity, index) => {
      const colour = colours[index];
      const alone = colour !== null && colours.filter((other) => other === colour).length === 1;
      if (!entity.label) return [];
      const kind = isLayoutCrowd(entity) ? 'crowd' : assetSpec(entity.assetId).category === 'people' ? 'figure' : assetSpec(entity.assetId).promptNoun.replace(/^an? /u, '');
      const what = known.has(entity.id) ? null : whatItIs(entity);
      const look = lookWords(view, entity, view.from, false);
      const { rig, mountEntityId } = view.shot.camera;
      const carries = rig === 'carMount' && mountEntityId === entity.id;
      // Said of someone who never comes, "comes in later" would bring them in.
      if (!look && !carries && !isEverSeen(view, entity)) return [];
      if (alone && known.has(entity.id)) return look ? [`${view.nameOf(entity.id)} is ${look}`] : [];
      return [`${view.nameOf(entity.id)} is the ${alone ? `${colour} ` : ''}${kind}${what ? `, ${what},` : ''} ${look ?? (carries ? 'that carries the camera' : 'that comes in later')}`];
    })
    .map(sentence)
    .join(' ');
}

function shotPart(view: LayoutShotView, withNumbers: boolean, { lastFrame, frame }: Pick<Kept, 'lastFrame' | 'frame'>, known = NOBODY): string {
  const { shot, scene } = view;
  const kit = scene.entities.find((entity) => LAYOUT_KIT_IDS.has(entity.assetId) && !known.has(entity.id));
  const place = kit ? [stageWords(kit) ?? assetSpec(kit.assetId).promptNoun] : [];
  if (!withNumbers) return [...place.map(sentence), standInWords(view, known)].filter(Boolean).join(' ');
  const opening = frameWords(view, view.from, frame, known);
  const closing = lastFrame ? frameWords(view, shot.duration, frame) : null;
  const lines = [...place, opening.length ? `First frame: ${opening.join('; ')}` : 'First frame: nobody in view'];
  // Where the picture ends as it began, once is enough.
  if (closing && closing.join() !== frameWords(view, view.from, frame).join()) lines.push(closing.length ? `Last frame: ${closing.join('; ')}` : 'Last frame: nobody in view');
  return lines.map(sentence).join(' ');
}

/** What a run is asked for: one shot, and where its camera jumps, since that is a cut to whoever sees it. */
export function oneShotWords(seconds: number, jumps: readonly number[]): string {
  if (jumps.length === 0) return `One continuous ${secondsWords(seconds)} s shot, no cuts.`;
  return `One ${secondsWords(seconds)} s shot, with no cut but where the camera jumps at ${list(jumps.map(secondsWords))} s.`;
}

function goalPart(view: LayoutShotView, cut: LayoutFilmCutAsked | null): string {
  const { shot } = view;
  const notes = cut?.known.has(shot.id) ? '' : shot.notes?.trim();
  const said = notes ? (/[.!?…]$/u.test(notes) ? notes : `${notes}.`) : '';
  return [said, cut ? '' : oneShotWords(shot.duration, cameraJumpsIn(view))].filter(Boolean).join(' ');
}

type Clock = (seconds: number) => number;
const OWN_SECONDS: Clock = (seconds) => seconds;

export const momentWords = ({ atS, lengthS, words }: LayoutMoment, clock: Clock): string => {
  const [begins, ends] = [secondsWords(clock(atS)), secondsWords(clock(atS + lengthS))];
  return lengthS > SETTLED_S && begins !== ends ? `${begins} to ${ends} s, ${words}.` : `${begins} s, ${words}.`;
};

/* ---------------------------------------- what is loose --------------------------------------- */

function looseWords(view: LayoutShotView, withNumbers: boolean, handsTold: ReadonlySet<string | null>): string[] {
  const end = view.shot.duration;
  const { told } = toldSubjects(view);
  // Left of a crowd is left of some of it.
  const seen = told.filter((entity) => !isLayoutCrowd(entity)).flatMap((entity) => {
    const last = view.seen(entity.id, end);
    return last?.inFrame ? [{ entity, last }] : [];
  });
  const loose: string[] = [];
  if (withNumbers && seen.length > 0) loose.push('Sizes and distances: a model reads these numbers as words, and tends to bring things closer. Hold the last frame against them.');
  const [left, right] = [...seen].sort((a, b) => a.last.across - b.last.across).filter((_, index, all) => index === 0 || index === all.length - 1);
  if (left && right && right.last.across - left.last.across > 0.08) {
    loose.push(`Left and right: at the end ${view.nameOf(left.entity.id)} is left of ${view.nameOf(right.entity.id)}.`);
  }
  const people = told.filter((entity) => assetSpec(entity.assetId).category === 'people' && !isLayoutCrowd(entity));
  const untold = people.filter((entity) => !handsTold.has(entity.id));
  if (untold.length > 0) {
    const whose = untold.length === people.length ? 'does what' : `${list(untold.map((entity) => view.nameOf(entity.id)))} ${untold.length === 1 ? 'uses' : 'use'}`;
    loose.push(`Hands: the layout does not say which hand ${whose}. Say it if it matters.`);
  }
  return loose;
}

/** People whose marks hold a pose that nobody put in words. A motion is stored as joints, with no name. */
function untoldPoses(view: LayoutShotView, told: ReadonlySet<string>): string[] {
  return view.subjects
    .filter((entity) => !told.has(entity.id))
    .filter((entity) =>
      view.scene.blocking[0]?.tracks
        .find((track) => track.entityId === entity.id)
        ?.marks.some((mark, index, marks) => mark.time <= view.shot.duration && (marks[index + 1]?.time ?? Infinity) > view.from && Object.values(mark.joints ?? {}).some((value) => Math.abs(value) > 0.05)),
    )
    .map((entity) => view.nameOf(entity.id));
}

/* ----------------------------------------- the handoff ---------------------------------------- */

function fit(view: LayoutShotView, model: LayoutHandoffModel, pictures: number, film: LayoutFilmWhole | null): { settings: LayoutHandoff['settings']; doesNotFit: string[] } {
  const { duration, aspect } = view.shot;
  const settings: LayoutHandoff['settings'] = {};
  const doesNotFit: string[] = [];
  const what = film ? 'film' : 'shot';
  if (!model.clip) doesNotFit.push(`${model.name} takes no reference clip, so the layout reaches it only as these words.`);
  if (model.aspects.includes(aspect)) settings.aspectRatio = aspect;
  else if (model.aspects.length === 0) doesNotFit.push(`${model.name} has no setting for the shape: the ${what} is ${aspect}.`);
  else doesNotFit.push(`${model.name} does not offer the ${what}'s shape, ${aspect}. It offers ${list(model.aspects)}: change the ${what}'s shape, so that the framing is chosen and not a crop.`);

  if (model.needs === 'start frame') doesNotFit.push(`${model.name} makes no video from words alone: it needs a start frame, the picture the video opens on. A layout holds none, so add one to the run.`);
  if (model.needs === 'start frame or picture' && pictures === 0) {
    doesNotFit.push(`${model.name} makes no video from words alone: choose a picture for how someone or the place looks, or add a start frame to the run, the picture the video opens on.`);
  }

  // Some models make a shorter video where they are sent anything beside the prompt.
  const most = model.clip || pictures > 0 ? model.mostSecondsWithReferences : null;
  const lengths = model.lengths.filter(({ seconds }) => most === null || seconds <= most);
  // The longest one run can be, by its own lengths and by the clip it takes.
  const longest = Math.min(Math.max(...lengths.map(({ seconds }) => seconds)), model.clip?.maxSeconds ?? Infinity);
  const wanted = film ? Math.min(duration, longest) : duration;
  const offered = lengths.filter(({ seconds }) => seconds <= longest && seconds >= (model.clip?.minSeconds ?? 0)).sort((a, b) => a.seconds - b.seconds);
  // A film is run as a part of a longer one is (`filmRuns`): at the shortest length that has room for it, and what is over is cut off.
  const withRoom = film ? offered.find(({ seconds }) => seconds >= wanted - SAME_SECONDS) : undefined;
  const nearest = withRoom ?? lengths.reduce<(typeof model.lengths)[number] | null>(
    (best, one) => (best === null || Math.abs(one.seconds - wanted) < Math.abs(best.seconds - wanted) ? one : best),
    null,
  );
  if (nearest && film && duration > longest + SAME_SECONDS) {
    settings.duration = nearest.value;
    doesNotFit.push(film.tooLong(offered.length > 0 ? offered.map(({ seconds }) => seconds) : [longest]));
    return { settings, doesNotFit };
  }
  if (nearest) {
    settings.duration = nearest.value;
    const over = withRoom ? withRoom.seconds - duration : 0;
    if (over > SAME_SECONDS) {
      doesNotFit.push(`${model.name} makes no run of ${secondsWords(duration)} s${lengths.length < model.lengths.length ? ` with ${model.clip ? 'a clip' : 'pictures'}` : ''}: run the film at ${secondsWords(nearest.seconds)} s and cut off what comes after ${secondsWords(duration)} s, or make it ${secondsWords(nearest.seconds)} s long.`);
    } else if (Math.abs(nearest.seconds - duration) > SAME_SECONDS) {
      doesNotFit.push(`The ${what} is ${secondsWords(duration)} s and the nearest run on ${model.name}${lengths.length < model.lengths.length ? ` with ${model.clip ? 'a clip' : 'pictures'}` : ''} is ${secondsWords(nearest.seconds)} s, so the times here would not hold. Make the ${what} ${secondsWords(nearest.seconds)} s.`);
    }
  }
  const { minSeconds, maxSeconds } = model.clip ?? { minSeconds: null, maxSeconds: null };
  // The clip itself, in whole frames: the start measures it, and refuses one a frame past either.
  const clipSeconds = planLayoutExport(view.shot).durationS;
  const ownSeconds = Math.round(duration * 100) / 100;
  if (maxSeconds !== null && clipSeconds > maxSeconds) doesNotFit.push(`${model.name} takes a clip of ${secondsWords(maxSeconds)} s at most, and this ${what} is ${ownSeconds} s.`);
  if (minSeconds !== null && clipSeconds < minSeconds) doesNotFit.push(`${model.name} takes a clip of ${secondsWords(minSeconds)} s at least, and this ${what} is ${ownSeconds} s.`);
  return { settings, doesNotFit };
}

const TITLES: Record<LayoutPromptPart, string> = { goal: 'GOAL', looks: 'REFERENCES', shot: 'SHOT', action: 'ACTION', camera: 'CAMERA', light: 'LIGHT', audio: 'AUDIO' };
const PART_ORDER = Object.keys(TITLES) as LayoutPromptPart[];

/** One cut of a film: a window of a shot, told in the film's seconds, without what the film says once. */
export interface LayoutFilmCutAsked {
  of: 'cut';
  view: LayoutShotView;
  /** The second of the film at which a second of the shot is on screen. */
  clock: Clock;
  /** Ids of whom and of what the cuts before told so that it need not be told again. */
  known: ReadonlySet<string>;
}

/** What is said once for the whole of a film: how everyone looks, what is heard, the run's settings and inputs, and what does not fit. */
export interface LayoutFilmWhole {
  of: 'whole';
  view: LayoutShotView;
  places: readonly LayoutPlaceLook[];
  /** What to do with a film that is longer than one run can be, of these lengths in seconds: where to part it. */
  tooLong(lengths: readonly number[]): string;
}

export interface LayoutHandoffOptions {
  providers?: readonly LayoutMomentProvider[];
  /** Creations a look names that are not the creator's to use: never offered as an input. */
  picturesGone?: ReadonlySet<string>;
  /** What a shot of a film is called in the notes beside the prompt. Its id, where nobody says. */
  shotName?: (shotId: string) => string;
  /** Given by layout-handoff-film.ts, which asks for a film piece by piece and puts it together. */
  film?: LayoutFilmCutAsked | LayoutFilmWhole;
}

/** What is wrong with a prompt longer than the model's provider takes. */
export function tooManyCharacters(prompt: string, model: LayoutHandoffModel, pictures: readonly LayoutPictureTold[]): string[] {
  const sent = model.asSent(prompt, pictures).length;
  if (sent <= model.mostCharacters) return [];
  return [`The prompt is ${sent} characters${sent > prompt.length ? `, ${sent - prompt.length} of them the lines a run adds to say which picture is whose,` : ''} and ${model.name} takes ${model.mostCharacters}: shorten it by ${sent - model.mostCharacters}.`];
}

/** What to know of a prompt longer than the model works best with. */
export function tooManyWords(prompt: string, model: LayoutHandoffModel, seconds: number): string[] {
  const { most } = model.wordsFor(seconds);
  return countWords(prompt) > most ? [`Length: the prompt is ${countWords(prompt)} words, and ${model.name} works best with ${most} or fewer for ${secondsWords(seconds)} s.`] : [];
}

const NO_LOOKS: LayoutLooksTold = { words: null, pictures: [], without: [], doesNotFit: [] };

/** A shot, or a cut of a film, worked out once: how much of it is told is settled after, and nothing of it is asked again for that. */
export interface LayoutShotTold extends PartToShorten {
  view: LayoutShotView;
  /** Everything but the camera, as it is kept now. */
  partsNow(): LayoutHandoff['parts'];
  camera(): CameraTold | null;
  /** The handoff around a prompt: a film's is put together by layout-handoff-film.ts, of its cuts'. */
  handoff(prompt: string): LayoutHandoff;
}

function tellShot(doc: LayoutDoc, shotId: string, model: LayoutHandoffModel, { providers = LAYOUT_MOMENT_PROVIDERS, picturesGone = new Set(), film }: LayoutHandoffOptions): LayoutShotTold & { looks: LayoutLooksTold } {
  const view = film?.view ?? viewLayoutShot(inPromptWords(doc), shotId);
  const [cut, whole] = [film?.of === 'cut' ? film : null, film?.of === 'whole' ? film : null];
  const clock = cut?.clock ?? OWN_SECONDS;
  const { shot, scene } = view;
  const withNumbers = model.clip === null;
  const footwork = providers.flatMap((provider) => provider.footworkOf?.(view) ?? []);
  const answers = providers.map((provider) => provider.momentsOf({ view, withNumbers, footwork }));
  const moments = answers.flatMap((answer) => answer.moments).sort((a, b) => a.atS - b.atS || b.weight - a.weight || (a.words < b.words ? -1 : a.words > b.words ? 1 : 0));

  const labelled = view.subjects.filter((entity) => entity.label);
  const { told } = toldSubjects(view);
  // The stand-in with a face is only "a person": with no label, nothing says who is filmed.
  const anybody = told.filter((entity) => !entity.label && hasFace(entity.assetId));
  const looks = cut ? NO_LOOKS : tellLooks(view, { name: model.name, most: model.pictures?.max ?? null }, [...labelled, ...anybody], picturesGone, whole?.places);
  const goal = goalPart(view, cut);
  const light = lightPromptWords(
    layoutLightFacts({
      environment: scene.environment,
      first: view.at(view.from).camera,
      last: view.at(shot.duration).camera,
      stateOf: (entityId) => view.stateOf(entityId, view.from),
      names: new Map(told.map((entity) => [entity.id, view.nameOf(entity.id)])),
      nameOf: view.nameOf,
    }),
  );
  const cues = cut ? [] : (shot.cues ?? []);
  const audio = cues.length > 0 && model.sound !== 'none' ? cuePromptWords(cues, shot.duration, view.nameOf) : undefined;
  const poses = untoldPoses(view, new Set(answers.flatMap((answer) => answer.posesTold ?? [])));
  const nobodyMoves = moments.length === 0 && poses.length === 0 && !answers.some((answer) => answer.unseen);

  const kept = everythingKept();
  const frames = new Map<string, string>();
  const frameText = ({ lastFrame, frame }: Kept): string => {
    const key = `${lastFrame} ${frame}`;
    if (!frames.has(key)) frames.set(key, shotPart(view, withNumbers, { lastFrame, frame }, cut?.known));
    return frames.get(key)!;
  };
  // Asked for without its figures only where they have to go.
  const cameras = new Map<boolean, CameraTold>();
  const cameraOf = (withFigures: boolean): CameraTold => {
    if (!cameras.has(withFigures)) cameras.set(withFigures, cameraTold(view, withNumbers, cut?.clock, withFigures));
    return cameras.get(withFigures)!;
  };
  const camera = (): CameraTold | null => (whole ? null : cameraOf(withNumbers && kept.cameraFigures));
  const momentText = ({ words, short, ...moment }: LayoutMoment, isShort: boolean): string => momentWords({ ...moment, words: isShort && short !== undefined ? short : words }, clock);

  return {
    view,
    looks,
    lengthS: shot.duration - view.from,
    hasFigures: withNumbers,
    moments,
    kept,
    momentText,
    frameText,
    cameraText: ({ cameraFigures }) => {
      const { brief, does, uncounted } = cameraOf(withNumbers && cameraFigures);
      return { text: `${brief} ${does}`, uncounted };
    },
    camera,
    partsNow() {
      const action = moments.length > 0 ? moments.filter((moment) => !kept.gone.has(moment)).map((moment) => momentText(moment, kept.short.has(moment))).join(' ') : nobodyMoves ? 'Nobody moves from their place.' : '';
      return { goal, ...(looks.words ? { looks: looks.words } : {}), shot: frameText(kept), ...(action ? { action } : {}), light, ...(audio !== undefined ? { audio } : {}) };
    },
    handoff(prompt) {
      const { settings, doesNotFit } = film?.of === 'cut' ? { settings: {}, doesNotFit: [] } : fit(view, model, looks.pictures.length, whole);
      if (cues.length > 0 && model.sound === 'switch') settings.sound = true;
      doesNotFit.push(...looks.doesNotFit);
      if (cues.length > 0 && model.sound === 'none') doesNotFit.push(`${model.name} makes no sound: what is heard here has to be added afterwards.`);
      const loose = looseWords(view, withNumbers, new Set(moments.flatMap((moment) => (moment.tellsHand && !kept.gone.has(moment) ? [moment.who] : []))));
      if (!film) {
        doesNotFit.push(...tooManyCharacters(prompt, model, looks.pictures));
        loose.push(...tooManyWords(prompt, model, shot.duration));
      }
      const room = (model.pictures?.max ?? 0) - looks.pictures.length;
      const without = looks.without.length > MOST_WITHOUT ? [...looks.without.slice(0, MOST_WITHOUT - 1), `${looks.without.length - MOST_WITHOUT + 1} more`] : looks.without;
      const missing = [
        ...(film || shot.notes?.trim() ? [] : ["Goal: what happens in this shot, in one sentence. Kept in the shot's notes, it is here next time."]),
        ...(without.length > 0 ? [`Looks: how ${list(without)} should look when finished, in words${room > 0 ? ` or as reference pictures, ${room} at most` : ''}. The stand-ins are plain on purpose.`] : []),
        ...(cut || model.sound === 'none' || cues.length > 0 ? [] : [`Sound: what is heard. ${model.sound === 'always' ? `${model.name} always makes sound, and makes it up where the prompt is silent.` : model.sound === 'switch' ? 'Turn the sound setting on for it.' : ''}`.trim()]),
        ...(poses.length > 0 ? [`What ${list(poses)} ${poses.length === 1 ? 'does' : 'do'} with the body: the layout holds the poses and not the name of the motion.`] : []),
        ...answers.flatMap((answer) => answer.missing ?? []),
      ];
      return {
        model_id: model.id,
        shot_id: shotId,
        takes_clip: model.clip !== null,
        prompt,
        parts: this.partsNow(),
        settings,
        inputs: [
          ...(model.clip ? [{ slot: model.clip.slot, kind: 'video' as const, from: 'request_layout_export' as const, shot_id: shotId }] : []),
          ...looks.pictures.map(({ generationId, handle, label }) => ({ slot: model.pictures!.slot, kind: 'image' as const, from: 'get_generation' as const, generation_id: generationId, handle, label })),
        ],
        pictures: model.pictures,
        does_not_fit: doesNotFit,
        loose,
        missing,
        left_out: [],
      };
    },
  };
}

/** One cut of a film, for layout-handoff-film.ts, which shortens all of them together. */
export const tellLayoutCut = (doc: LayoutDoc, model: LayoutHandoffModel, providers: readonly LayoutMomentProvider[], film: LayoutFilmCutAsked): LayoutShotTold =>
  tellShot(doc, film.view.shot.id, model, { providers, film });

/** What a film says once, with no prompt of its own. */
export const tellLayoutFilmOnce = (doc: LayoutDoc, filmId: string, model: LayoutHandoffModel, picturesGone: ReadonlySet<string> | undefined, film: LayoutFilmWhole): LayoutHandoff =>
  tellShot(doc, filmId, model, { providers: [], picturesGone, film }).handoff('');

export function buildLayoutHandoff(doc: LayoutDoc, shotId: string, model: LayoutHandoffModel, options: Omit<LayoutHandoffOptions, 'film'> = {}): LayoutHandoff {
  const told = tellShot(doc, shotId, model, options);
  const { shot } = told.view;
  const { pictures } = told.looks;
  // In words alone, there is nothing to refer to.
  const titles = pictures.length > 0 ? TITLES : { ...TITLES, looks: 'LOOKS' };
  let opened = false;
  const partsNow = (): LayoutHandoff['parts'] => {
    const { opening, brief, does } = told.camera()!;
    const camera = [opened ? opening : brief, does].filter(Boolean).join(' ');
    return { ...told.partsNow(), ...(camera ? { camera } : {}) };
  };
  const written = (): string => {
    const parts = partsNow();
    const body = PART_ORDER.flatMap((part) => (parts[part] ? [`${titles[part]}: ${parts[part]}`] : [])).join('\n');
    return model.clip ? `${model.clip.opening}\n\n${body}` : body;
  };

  // Shortened until it is a length the model works well with. The creator's own words (their note, how
  // everyone looks, what is heard) are not counted: saying that June wears a red raincoat is no
  // reason to leave out where she walks. Nor is that the camera holds still: it is never left out, and
  // nothing is left out for it. A film is shortened as a whole, by its own module.
  const { most } = model.wordsFor(shot.duration);
  const { looks, audio } = told.partsNow();
  const own = countWords([shot.notes, looks, audio].join(' '));
  const measure = () => {
    const prompt = written();
    return { prompt, words: countWords(prompt) - own - told.camera()!.uncounted, over: model.asSent(prompt, pictures).length - model.mostCharacters };
  };
  allAtOnce(shorten([told], most, measure));
  let { prompt } = measure();
  // Last, the size of the picture, its side and its height, where there is room and no move or blow was
  // left out: a clip shows them, and without one the first frame's own words do.
  if (keptEveryMove([told])) {
    opened = true;
    const longer = measure();
    if (longer.over <= 0 && longer.words <= roomLeft([told], most)) prompt = longer.prompt;
    else opened = false;
  }

  const dropped = told.moments.filter((moment) => told.kept.gone.has(moment));
  const { opening } = told.camera()!;
  return {
    ...told.handoff(prompt),
    parts: partsNow(),
    left_out: [
      ...dropped.slice(0, MOST_LEFT_OUT).map((moment) => told.momentText(moment, false)),
      ...(dropped.length > MOST_LEFT_OUT ? [`And ${dropped.length - MOST_LEFT_OUT} more moments.`] : []),
      ...figuresGone([told]),
      ...(opened || !opening ? [] : [opening]),
    ],
  };
}
