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

/**
 * A creator's words with no "@" in them: "@JUNE" is JUNE, "@ noon" is at noon. In a prompt an "@" is
 * the name of a picture sent with it. A run refuses one that names none (some models, any "@" at all),
 * and a label that reads like a picture's name would give one subject's moves to another's picture.
 * So they are all taken out before the names of the pictures are written in, and none is left to sort.
 */
export const withoutAt = (words: string): string =>
  words
    .replace(/(^|[^\p{L}\p{N}_@])@+(?=[\p{L}\p{N}_])/gu, '$1')
    .replace(/\s*@+\s*/gu, ' at ')
    .trim();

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

export function isEverSeen(view: LayoutShotView, entity: Entity): boolean {
  const lasts = view.shot.duration - view.from;
  const steps = Math.max(1, Math.round(lasts / LOOK_STEP_S));
  return Array.from({ length: steps + 1 }, (_, step) => view.from + (lasts * step) / steps).some((time) => view.seen(entity.id, time)?.inFrame);
}

/** A place and how it is to look. A shot has one; a film can go from one to another. */
export interface LayoutPlaceLook {
  id: string;
  /** What a prompt calls it: "the place". */
  name: string;
  look?: LayoutFinishedLook;
}

const list = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`);
const capital = (words: string): string => `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
const withoutStop = (words: string): string => words.trim().replace(/[.。]+$/u, '');

/**
 * `subjects` are the ones the prompt names, and `most` how many pictures the model takes (null: none).
 * Someone who is never in this shot is left out with their look: a picture of them would bring them in.
 */
export function tellLooks(
  view: LayoutShotView,
  model: { name: string; most: number | null },
  subjects: readonly Entity[],
  gone: ReadonlySet<string>,
  places: readonly LayoutPlaceLook[] = [{ id: view.scene.id, name: THE_PLACE, look: view.scene.look }],
): LayoutLooksTold {
  const { scene } = view;
  const cast = scene.entities.filter((entity) => !LAYOUT_KIT_IDS.has(entity.assetId) && entity.look && isEverSeen(view, entity));
  const looks: Array<{ id: string; name: string; look: LayoutFinishedLook }> = [
    ...cast.map((entity) => ({ id: entity.id, name: view.nameOf(entity.id), look: entity.look! })),
    ...places.flatMap(({ id, name, look }) => (look ? [{ id, name, look }] : [])),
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
    without: [...subjects.filter((entity) => !toldIds.has(entity.id)).map((entity) => view.nameOf(entity.id)), ...places.filter(({ id }) => !toldIds.has(id)).map(({ name }) => name)],
    doesNotFit,
  };
}
