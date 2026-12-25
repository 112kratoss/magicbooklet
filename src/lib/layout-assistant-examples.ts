// The ways to begin that the assistant's empty panel offers, fitted to the layout that is open.
//
// A tap on one only fills the box, but a creator who then sends it pays for a message: so every
// example can be sent as it stands, and names nobody and nothing the open shot's scene does not
// hold. The sentences are in the studio's words (`LAYOUT_STUDIO_WORDS.assistant.examples`); this
// chooses among them and fills in the names. Pure: no React, no store.
import { assetSpec } from '@/vendor/blockout/engine/assets';

import { isLayoutCrowd } from './layout-crowd';
import type { LayoutDoc, LayoutScene } from './layout-doc-limits';
import { LAYOUT_STUDIO_WORDS } from './layout-studio-words';

/** The sentences to choose among, as the studio's words hold them. */
export interface LayoutAssistantExampleWords {
  empty: readonly string[];
  unnamed: readonly string[];
  one: (name: string) => readonly string[];
  two: (first: string, second: string) => readonly string[];
}

/** How many examples the panel offers at most. */
export const LAYOUT_ASSISTANT_EXAMPLES_MOST = 3;

/**
 * The longest name an example repeats, in characters. A label can be 40; a sentence built round
 * one that long no longer reads as an example, so such a person is not named.
 */
export const LAYOUT_ASSISTANT_EXAMPLE_NAME_LENGTH = 24;

type Named = Pick<LayoutScene['entities'][number], 'assetId' | 'label'>;

/**
 * A name an example can repeat: words of letters and digits with single spaces between them,
 * nothing a sentence could trip on. Letters of any script, with the marks that scripts such as
 * Devanagari, Malayalam, Tamil, Bengali and Thai write their vowels and conjuncts in, and the
 * two joiners (U+200C, U+200D) that older Malayalam spellings, Sinhala conjuncts and Persian
 * names are written with: each after a letter or digit of its word, never at its start.
 */
const PLAIN_NAME = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}\u200C\u200D]*(?: [\p{L}\p{N}][\p{L}\p{N}\p{M}\u200C\u200D]*)*$/u;
/** A name has a letter in it: a label of "1" is a number over someone, not what they are called. */
const A_LETTER = /\p{L}/u;

/**
 * A label as it is compared and repeated: composed (a decomposed "José" and a composed one are
 * one name, and the example carries the composed form), trimmed, runs of spaces as one space. A
 * line break or a tab inside a name is not a space, and fails the rule for a plain name.
 */
const asWritten = (label: string | undefined): string => (label ?? '').normalize('NFC').trim().replace(/ +/g, ' ');

/** One person: a crowd is listed with the people, and nobody asks a crowd to pick up a cup. */
const isPerson = (entity: Pick<Named, 'assetId'>): boolean => assetSpec(entity.assetId).category === 'people' && !isLayoutCrowd(entity);

/** KENJI reads as Kenji in a sentence, and the assistant takes either for the same person. */
function inSentenceCase(name: string): string {
  if (name !== name.toUpperCase()) return name;
  return name
    .split(' ')
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(' ');
}

/**
 * What an example calls someone: the label drawn over them, which is how a creator names anyone
 * in the studio and the only name the assistant's model is sent. Not the entity's `name`: that is
 * what it was placed under (a routine's "Dancer 1", or what a cleared label left), and the model
 * could not find it.
 *
 * Null where the label is no name to repeat: none, or the catalog's own word for the figure in
 * any case ("Man", which colouring an unlabelled figure writes as its label), or one that is
 * empty, longer than an example carries, without a letter, or not plain letters, digits and
 * spaces. These are the creator's words and end up in the box they send from, so nothing else is
 * let in.
 */
export function layoutAssistantExampleName(entity: Named): string | null {
  const label = asWritten(entity.label?.text);
  if (label === '' || label.toLowerCase() === assetSpec(entity.assetId).name.toLowerCase()) return null;
  // Counted in characters, not code units: a letter outside the basic plane is one.
  if ([...label].length > LAYOUT_ASSISTANT_EXAMPLE_NAME_LENGTH || !PLAIN_NAME.test(label) || !A_LETTER.test(label)) return null;
  return inSentenceCase(label);
}

/**
 * The examples for the shot the panel is on: at most three, each one a message that can be sent
 * as it stands. They speak of the scene that holds the shot (the open scene where the shot is
 * not found), and of the people in it by the labels a creator gave them.
 *
 * A name is used only where one thing in the scene carries it, however each is written: two
 * people labelled GUARD (or KENJI and kenji, or a man and his dog under one name) are two
 * entities with that label to the assistant's model, which would have to guess or ask, and a
 * question is charged like any message.
 */
export function layoutAssistantExamples(
  open: { doc: LayoutDoc | null; sceneId: string | null; shotId: string | null },
  words: LayoutAssistantExampleWords = LAYOUT_STUDIO_WORDS.assistant.examples,
): string[] {
  const scenes = open.doc?.scenes ?? [];
  const scene = scenes.find((candidate) => candidate.shots.some((shot) => shot.id === open.shotId)) ?? scenes.find((candidate) => candidate.id === open.sceneId) ?? null;
  const entities = scene?.entities ?? [];
  const people = entities.filter(isPerson);
  const carriers = new Map<string, number>();
  for (const entity of entities) {
    const label = asWritten(entity.label?.text).toLowerCase();
    if (label !== '') carriers.set(label, (carriers.get(label) ?? 0) + 1);
  }
  const names: string[] = [];
  for (const person of people) {
    const name = layoutAssistantExampleName(person);
    if (name !== null && carriers.get(asWritten(person.label?.text).toLowerCase()) === 1) names.push(name);
  }
  const examples = people.length === 0 ? words.empty : names.length === 0 ? words.unnamed : names.length === 1 ? words.one(names[0]!) : words.two(names[0]!, names[1]!);
  return examples.slice(0, LAYOUT_ASSISTANT_EXAMPLES_MOST);
}
