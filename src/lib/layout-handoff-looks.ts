/**
 * How everyone in a shot, and the place, is to look, for a video model: the prompt's REFERENCES part
 * and the pictures that go beside it, each with the @name the prompt calls it by.
 *
 * It says what the layout holds and fetches nothing. A picture is an id here as it is in the
 * document; whoever knows that one is not the creator's to use says so in `gone`.
 */

import type { Entity } from '@/vendor/blockout/engine/types';

import { LAYOUT_KIT_IDS } from './layout-doc-limits';
import type { LayoutShotView } from './layout-handoff-view';
import type { LayoutFinishedLook } from './layout-look';

export interface LayoutPictureTold {
  generationId: string;
  /** What the prompt calls it by, and `create_media` takes as the input's handle: "@june". */
  handle: string;
  /** Whose it is, in the creator's words: "JUNE", or "the place". */
  label: string;
}

export interface LayoutLooksTold {
  /** The part's words, or null where nobody has a look. */
  words: string | null;
  pictures: LayoutPictureTold[];
  /** Those of `subjects`, and the place, that nothing says the look of. */
  without: string[];
  doesNotFit: string[];
}

const THE_PLACE = 'the place';
/** How often a shot is looked at to see who is ever in it, seconds. */
const LOOK_STEP_S = 0.5;

/** A name as a run takes one: small letters, digits and "_". An accent is dropped; a name in another script gives its place in the list. */
function handleFor(name: string, taken: Set<string>): string {
  const base = name.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/^the /u, '').replace(/[^a-z0-9]+/gu, '_').replace(/^_+|_+$/gu, '') || `subject_${taken.size + 1}`;
  let handle = `@${base}`;
  for (let number = 2; taken.has(handle); number++) handle = `@${base}_${number}`;
  taken.add(handle);
  return handle;
}

function isEverSeen(view: LayoutShotView, entity: Entity): boolean {
  const steps = Math.max(1, Math.round(view.shot.duration / LOOK_STEP_S));
  return Array.from({ length: steps + 1 }, (_, step) => (view.shot.duration * step) / steps).some((time) => view.seen(entity.id, time)?.inFrame);
}

const list = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const capital = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
const withoutStop = (words: string): string => words.trim().replace(/[.。]+$/u, '');

/**
 * `subjects` are the ones the prompt names, and `most` how many pictures the model takes (null: none).
 * Someone who is never in this shot is left out with their look: a picture of them would bring them in.
 */
export function tellLooks(view: LayoutShotView, model: { name: string; most: number | null }, subjects: readonly Entity[], gone: ReadonlySet<string>): LayoutLooksTold {
  const { scene } = view;
  const cast = scene.entities.filter((entity) => !LAYOUT_KIT_IDS.has(entity.assetId) && entity.look && isEverSeen(view, entity));
  const looks: Array<{ id: string; name: string; look: LayoutFinishedLook }> = [
    ...cast.map((entity) => ({ id: entity.id, name: view.nameOf(entity.id), look: entity.look! })),
    ...(scene.look ? [{ id: scene.id, name: THE_PLACE, look: scene.look }] : []),
  ];
  const wanted = looks.filter(({ look }) => look.generationId !== undefined);
  const there = wanted.filter(({ look }) => !gone.has(look.generationId!));
  const missing = wanted.filter((one) => !there.includes(one));

  // Two who look the same share a picture: it is sent once, under the first one's name.
  const taken = new Set<string>();
  const byId = new Map<string, LayoutPictureTold>();
  for (const { name, look } of there) {
    const generationId = look.generationId!;
    if (!byId.has(generationId) && byId.size < (model.most ?? 0)) byId.set(generationId, { generationId, handle: handleFor(name, taken), label: name });
  }
  const pictures = [...byId.values()];
  const given = there.filter(({ look }) => byId.has(look.generationId!));
  const handles = new Map(given.map(({ id, look }) => [id, byId.get(look.generationId!)!.handle]));
  const told = looks.filter(({ id, look }) => handles.has(id) || look.words !== undefined);
  const sentences = told.map(({ id, name, look }) => {
    const words = look.words === undefined ? '' : `: ${withoutStop(look.words)}`;
    const handle = handles.get(id);
    return handle ? `${handle} is ${name}${words}.` : `${capital(name)}${words}.`;
  });
  if (pictures.length > 0) sentences.push('Take only how they look from the pictures, not the pose or the framing.');

  const doesNotFit: string[] = [];
  if (missing.length > 0) doesNotFit.push(`There is no picture to send for ${list(missing.map(({ name }) => name))}: the one chosen cannot be used. Choose another.`);
  if (model.most === null && there.length > 0) doesNotFit.push(`${model.name} takes no reference pictures: how ${list(there.map(({ name }) => name))} should look reaches it only in words.`);
  else if (there.length > given.length) {
    doesNotFit.push(`${model.name} takes ${model.most} reference pictures at most: none is sent for ${list(there.filter((one) => !given.includes(one)).map(({ name }) => name))}.`);
  }

  const toldIds = new Set(told.map(({ id }) => id));
  return {
    words: sentences.length > 0 ? sentences.join(' ') : null,
    pictures,
    without: [...subjects.filter((entity) => !toldIds.has(entity.id)).map((entity) => view.nameOf(entity.id)), ...(toldIds.has(scene.id) ? [] : [THE_PLACE])],
    doesNotFit,
  };
}

/** An @word as a run reads one: "@june", and never the middle of an address. */
const MENTION = /(^|[^\w])@([a-z0-9_]+)(?=$|[^\w])/gu;

/**
 * The prompt with the "@" taken off every word that names no picture of the run. A run refuses a
 * prompt that names a picture it was not given, and a creator's own words may hold an "@".
 */
export function withoutStrayMentions(prompt: string, pictures: readonly LayoutPictureTold[]): string {
  const known = new Set(pictures.map(({ handle }) => handle));
  return prompt.replace(MENTION, (match, before: string, word: string) => (known.has(`@${word}`) ? match : `${before}${word}`));
}
