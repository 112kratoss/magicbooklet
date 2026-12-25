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
import { cameraTold } from './layout-handoff-camera';
import { LAYOUT_MOMENT_WEIGHT, type LayoutMoment, type LayoutMomentProvider } from './layout-handoff-moments';
import { LAYOUT_MOMENT_PROVIDERS } from './layout-handoff-providers';
import { stageWords, whatItIs } from './layout-handoff-size';
import { introducedAs, lookWords, secondsWords, viewLayoutShot, type LayoutShotView } from './layout-handoff-view';
import { tellLooks, withoutAt, type LayoutPictureTold } from './layout-handoff-looks';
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
  clip: { slot: string; minSeconds: number | null; maxSeconds: number | null; opening: string } | null;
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
const SAME_SECONDS = 0.05;
const SETTLED_S = 0.05;

/** How far over its best length a prompt may go, as a multiple of it, to keep a moment of this weight. */
const roomFor = (weight: number): number => (weight >= LAYOUT_MOMENT_WEIGHT.story ? 2 : weight >= LAYOUT_MOMENT_WEIGHT.move ? 1.25 : 1);

const countWords = (text: string): number => text.split(/\s+/u).filter(Boolean).length;
const sentence = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}.`;
const list = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);

/** The layout as a prompt can say it: no "@" in any of the creator's words. Ids and colours never hold one. */
function inPromptWords(doc: LayoutDoc): LayoutDoc {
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

/** `first`: what each is goes with its name, once. The last frame has them by name alone. */
function frameWords(view: LayoutShotView, time: number, withNumbers: boolean, first = false): string[] {
  const { told, counted } = toldSubjects(view);
  const lines = told.flatMap((entity) => {
    const look = lookWords(view, entity, time, withNumbers);
    return look ? [`${first ? introducedAs(view, entity) : view.nameOf(entity.id)} ${look}`] : [];
  });
  const rest = countedWords(view, counted, time);
  return rest ? [...lines, `${rest} in view`] : lines;
}

/** Which stand-in of the clip is whom. A colour is said only where no other subject has it. */
function standInWords(view: LayoutShotView): string {
  const { told } = toldSubjects(view);
  const colours = told.map((entity) => (entity.label ? colourWord(entity.label.color) : null));
  return told
    .flatMap((entity, index) => {
      const colour = colours[index];
      const alone = colour !== null && colours.filter((other) => other === colour).length === 1;
      if (!entity.label) return [];
      const kind = isLayoutCrowd(entity) ? 'crowd' : assetSpec(entity.assetId).category === 'people' ? 'figure' : assetSpec(entity.assetId).promptNoun.replace(/^an? /u, '');
      const what = whatItIs(entity);
      const { rig, mountEntityId } = view.shot.camera;
      const unseen = rig === 'carMount' && mountEntityId === entity.id ? 'that carries the camera' : 'that comes in later';
      return [`${view.nameOf(entity.id)} is the ${alone ? `${colour} ` : ''}${kind}${what ? `, ${what},` : ''} ${lookWords(view, entity, 0, false) ?? unseen}`];
    })
    .map(sentence)
    .join(' ');
}

function shotPart(view: LayoutShotView, withNumbers: boolean, withLastFrame: boolean): string {
  const { shot, scene } = view;
  const kit = scene.entities.find((entity) => LAYOUT_KIT_IDS.has(entity.assetId));
  const place = kit ? [stageWords(kit) ?? assetSpec(kit.assetId).promptNoun] : [];
  if (!withNumbers) return [...place.map(sentence), standInWords(view)].filter(Boolean).join(' ');
  const opening = frameWords(view, 0, true, true);
  const closing = frameWords(view, shot.duration, true);
  const lines = [...place, opening.length ? `First frame: ${opening.join('; ')}` : 'First frame: nobody in view'];
  // Where the picture ends as it began, once is enough.
  if (withLastFrame && closing.join() !== frameWords(view, 0, true).join()) lines.push(closing.length ? `Last frame: ${closing.join('; ')}` : 'Last frame: nobody in view');
  return lines.map(sentence).join(' ');
}

function goalPart(view: LayoutShotView): string {
  const { shot } = view;
  const notes = shot.notes?.trim();
  const said = notes ? `${/[.!?…]$/u.test(notes) ? notes : `${notes}.`} ` : '';
  return `${said}One continuous ${secondsWords(shot.duration)} s shot, no cuts.`;
}

const momentWords = ({ atS, lengthS, words }: LayoutMoment): string =>
  lengthS > SETTLED_S ? `${secondsWords(atS)} to ${secondsWords(atS + lengthS)} s, ${words}.` : `${secondsWords(atS)} s, ${words}.`;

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
        ?.marks.some((mark) => mark.time <= view.shot.duration && Object.values(mark.joints ?? {}).some((value) => Math.abs(value) > 0.05)),
    )
    .map((entity) => view.nameOf(entity.id));
}

/* ----------------------------------------- the handoff ---------------------------------------- */

function fit(view: LayoutShotView, model: LayoutHandoffModel, pictures: number): { settings: LayoutHandoff['settings']; doesNotFit: string[] } {
  const { duration, aspect } = view.shot;
  const settings: LayoutHandoff['settings'] = {};
  const doesNotFit: string[] = [];
  if (!model.clip) doesNotFit.push(`${model.name} takes no reference clip, so the layout reaches it only as these words.`);
  if (model.aspects.includes(aspect)) settings.aspectRatio = aspect;
  else if (model.aspects.length === 0) doesNotFit.push(`${model.name} has no setting for the shape: the shot is ${aspect}.`);
  else doesNotFit.push(`${model.name} does not offer the shot's shape, ${aspect}. It offers ${list(model.aspects)}: change the shot's shape, so that the framing is chosen and not a crop.`);

  if (model.needs === 'start frame') doesNotFit.push(`${model.name} makes no video from words alone: it needs a start frame, the picture the video opens on. A layout holds none, so add one to the run.`);
  if (model.needs === 'start frame or picture' && pictures === 0) {
    doesNotFit.push(`${model.name} makes no video from words alone: choose a picture for how someone or the place looks, or add a start frame to the run, the picture the video opens on.`);
  }

  // Some models make a shorter video where they are sent anything beside the prompt.
  const most = model.clip || pictures > 0 ? model.mostSecondsWithReferences : null;
  const lengths = model.lengths.filter(({ seconds }) => most === null || seconds <= most);
  const nearest = lengths.reduce<(typeof model.lengths)[number] | null>(
    (best, one) => (best === null || Math.abs(one.seconds - duration) < Math.abs(best.seconds - duration) ? one : best),
    null,
  );
  if (nearest) {
    settings.duration = nearest.value;
    if (Math.abs(nearest.seconds - duration) > SAME_SECONDS) {
      doesNotFit.push(`The shot is ${secondsWords(duration)} s and the nearest run on ${model.name}${lengths.length < model.lengths.length ? ` with ${model.clip ? 'a clip' : 'pictures'}` : ''} is ${secondsWords(nearest.seconds)} s, so the times here would not hold. Make the shot ${secondsWords(nearest.seconds)} s.`);
    }
  }
  const { minSeconds, maxSeconds } = model.clip ?? { minSeconds: null, maxSeconds: null };
  // The clip itself, in whole frames: the start measures it, and refuses one a frame past either.
  const clipSeconds = planLayoutExport(view.shot).durationS;
  const shotSeconds = Math.round(duration * 100) / 100;
  if (maxSeconds !== null && clipSeconds > maxSeconds) doesNotFit.push(`${model.name} takes a clip of ${secondsWords(maxSeconds)} s at most, and this shot is ${shotSeconds} s.`);
  if (minSeconds !== null && clipSeconds < minSeconds) doesNotFit.push(`${model.name} takes a clip of ${secondsWords(minSeconds)} s at least, and this shot is ${shotSeconds} s.`);
  return { settings, doesNotFit };
}

const TITLES: Record<LayoutPromptPart, string> = { goal: 'GOAL', looks: 'REFERENCES', shot: 'SHOT', action: 'ACTION', camera: 'CAMERA', light: 'LIGHT', audio: 'AUDIO' };
const PART_ORDER = Object.keys(TITLES) as LayoutPromptPart[];

export interface LayoutHandoffOptions {
  providers?: readonly LayoutMomentProvider[];
  /** Creations a look names that are not the creator's to use: never offered as an input. */
  picturesGone?: ReadonlySet<string>;
}

export function buildLayoutHandoff(
  doc: LayoutDoc,
  shotId: string,
  model: LayoutHandoffModel,
  { providers = LAYOUT_MOMENT_PROVIDERS, picturesGone = new Set() }: LayoutHandoffOptions = {},
): LayoutHandoff {
  const view = viewLayoutShot(inPromptWords(doc), shotId);
  const { shot, scene } = view;
  const withNumbers = model.clip === null;
  const footwork = providers.flatMap((provider) => provider.footworkOf?.(view) ?? []);
  const answers = providers.map((provider) => provider.momentsOf({ view, withNumbers, footwork }));
  let moments = answers.flatMap((answer) => answer.moments).sort((a, b) => a.atS - b.atS || b.weight - a.weight || (a.words < b.words ? -1 : a.words > b.words ? 1 : 0));

  const labelled = view.subjects.filter((entity) => entity.label).slice(0, MOST_SUBJECTS);
  // The stand-in with a face is only "a person": with no label, nothing says who is filmed.
  const anybody = toldSubjects(view).told.filter((entity) => !entity.label && hasFace(entity.assetId));
  const looks = tellLooks(view, { name: model.name, most: model.pictures?.max ?? null }, [...labelled, ...anybody], picturesGone);
  const parts: LayoutHandoff['parts'] = { goal: goalPart(view), ...(looks.words ? { looks: looks.words } : {}), shot: shotPart(view, withNumbers, true) };
  // In words alone, there is nothing to refer to.
  const titles = looks.pictures.length > 0 ? TITLES : { ...TITLES, looks: 'LOOKS' };
  const camera = cameraTold(view, withNumbers);
  const tellCamera = (opening: string): void => {
    parts.camera = [opening, camera.does].filter(Boolean).join(' ');
    if (!parts.camera) delete parts.camera;
  };
  tellCamera(camera.brief);
  parts.light = lightPromptWords(
    layoutLightFacts({
      environment: scene.environment,
      first: view.at(0).camera,
      last: view.at(shot.duration).camera,
      stateOf: (entityId) => view.stateOf(entityId, 0),
      names: new Map(toldSubjects(view).told.map((entity) => [entity.id, view.nameOf(entity.id)])),
      nameOf: view.nameOf,
    }),
  );
  const cues = shot.cues ?? [];
  if (cues.length > 0 && model.sound !== 'none') parts.audio = cuePromptWords(cues, shot.duration, view.nameOf);
  const cut: LayoutMoment[] = [];
  const poses = untoldPoses(view, new Set(answers.flatMap((answer) => answer.posesTold ?? [])));
  const nobodyMoves = moments.length === 0 && poses.length === 0 && !answers.some((answer) => answer.unseen);
  const written = (): string => {
    if (moments.length > 0) parts.action = moments.map(momentWords).join(' ');
    else if (nobodyMoves) parts.action = 'Nobody moves from their place.';
    else delete parts.action;
    const body = PART_ORDER.flatMap((part) => (parts[part] ? [`${titles[part]}: ${parts[part]}`] : [])).join('\n');
    return model.clip ? `${model.clip.opening}\n\n${body}` : body;
  };
  const sentLength = (text: string): number => model.asSent(text, looks.pictures).length;

  // Shortened until it is a length the model works well with, by what is missed least: details, then
  // the last frame (where a move ends is in ACTION too), then moves, and last what the shot is
  // about. The heavier the moment, the further over that length the prompt may go to keep it. The
  // creator's own words (their note, how everyone looks, what is heard) are not counted: saying that
  // June wears a red raincoat is no reason to leave out where she walks. Nor is that the camera holds
  // still: it is never left out, and nothing is left out for it.
  const { most } = model.wordsFor(shot.duration);
  const uncounted = countWords([shot.notes, parts.looks, parts.audio].join(' ')) + camera.uncounted;
  const lightestLeft = (): LayoutMoment | null =>
    moments.reduce<LayoutMoment | null>(
      (least, moment) => (least === null || moment.weight < least.weight || (moment.weight === least.weight && moment.lengthS < least.lengthS) ? moment : least),
      null,
    );
  let prompt = written();
  let lastFrame = withNumbers;
  for (;;) {
    const words = countWords(prompt) - uncounted;
    const overLimit = sentLength(prompt) > model.mostCharacters;
    const lightest = lightestLeft();
    const detail = lightest !== null && lightest.weight < LAYOUT_MOMENT_WEIGHT.move;
    if (!overLimit && words <= most) break;
    if (lastFrame && !detail) {
      lastFrame = false;
      parts.shot = shotPart(view, withNumbers, false);
    } else if (lightest && (overLimit || words > most * roomFor(lightest.weight))) {
      cut.push(lightest);
      moments = moments.filter((moment) => moment !== lightest);
    } else break;
    prompt = written();
  }
  // Last, the size of the picture, its side and its height, where there is room and no move or blow was
  // left out: a clip shows them, and without one the first frame's own words do.
  let opened = cut.every((moment) => moment.weight < LAYOUT_MOMENT_WEIGHT.move);
  if (opened) {
    tellCamera(camera.opening);
    const whole = written();
    const room = most * (lastFrame ? 1 : roomFor(lightestLeft()?.weight ?? 0));
    opened = sentLength(whole) <= model.mostCharacters && countWords(whole) - uncounted <= room;
    if (opened) prompt = whole;
    else tellCamera(camera.brief);
  }

  const { settings, doesNotFit } = fit(view, model, looks.pictures.length);
  if (cues.length > 0 && model.sound === 'switch') settings.sound = true;
  doesNotFit.push(...looks.doesNotFit);
  if (cues.length > 0 && model.sound === 'none') doesNotFit.push(`${model.name} makes no sound: what is heard here has to be added afterwards.`);
  const sent = sentLength(prompt);
  if (sent > model.mostCharacters) {
    doesNotFit.push(`The prompt is ${sent} characters${sent > prompt.length ? `, ${sent - prompt.length} of them the lines a run adds to say which picture is whose,` : ''} and ${model.name} takes ${model.mostCharacters}: shorten it by ${sent - model.mostCharacters}.`);
  }
  const loose = looseWords(view, withNumbers, new Set(moments.flatMap((moment) => (moment.tellsHand ? [moment.who] : []))));
  if (countWords(prompt) > most) loose.push(`Length: the prompt is ${countWords(prompt)} words, and ${model.name} works best with ${most} or fewer for ${secondsWords(shot.duration)} s.`);

  const room = (model.pictures?.max ?? 0) - looks.pictures.length;
  const missing = [
    ...(shot.notes?.trim() ? [] : ['Goal: what happens in this shot, in one sentence. Kept in the shot\'s notes, it is here next time.']),
    ...(looks.without.length > 0
      ? [`Looks: how ${list(looks.without)} should look when finished, in words${room > 0 ? ` or as reference pictures, ${room} at most` : ''}. The stand-ins are plain on purpose.`]
      : []),
    ...(model.sound === 'none' || cues.length > 0 ? [] : [`Sound: what is heard. ${model.sound === 'always' ? `${model.name} always makes sound, and makes it up where the prompt is silent.` : model.sound === 'switch' ? 'Turn the sound setting on for it.' : ''}`.trim()]),
    ...(poses.length > 0 ? [`What ${list(poses)} ${poses.length === 1 ? 'does' : 'do'} with the body: the layout holds the poses and not the name of the motion.`] : []),
    ...answers.flatMap((answer) => answer.missing ?? []),
  ];
  return {
    model_id: model.id,
    shot_id: shotId,
    takes_clip: model.clip !== null,
    prompt,
    parts,
    settings,
    inputs: [
      ...(model.clip ? [{ slot: model.clip.slot, kind: 'video' as const, from: 'request_layout_export' as const, shot_id: shotId }] : []),
      ...looks.pictures.map(({ generationId, handle, label }) => ({ slot: model.pictures!.slot, kind: 'image' as const, from: 'get_generation' as const, generation_id: generationId, handle, label })),
    ],
    pictures: model.pictures,
    does_not_fit: doesNotFit,
    loose,
    missing,
    left_out: [
      ...cut.sort((a, b) => a.atS - b.atS).slice(0, MOST_LEFT_OUT).map(momentWords),
      ...(cut.length > MOST_LEFT_OUT ? [`And ${cut.length - MOST_LEFT_OUT} more moments.`] : []),
      ...(opened ? [] : [camera.opening]),
    ],
  };
}

