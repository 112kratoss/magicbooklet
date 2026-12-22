// The ways to begin that the assistant's empty panel offers, fitted to the layout that is open.
//
// A tap on one only fills the box, but a creator who then sends it pays for a message: so every
// example can be sent as it stands, and names nobody and nothing the open shot's scene does not
// hold. The sentences are in the studio's words (`LAYOUT_STUDIO_WORDS.assistant.examples`); this
// chooses among them and fills in the names. Pure: no React, no store.
import { assetSpec } from '@/vendor/blockout/engine/assets';

import type { LayoutDoc, LayoutScene } from './layout-doc-limits';
import { LAYOUT_STUDIO_WORDS } from './layout-studio-words';

const WORDS = LAYOUT_STUDIO_WORDS.assistant.examples;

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
 * Devanagari, Malayalam, Tamil, Bengali and Thai write their vowels and conjuncts in, each after
 * a letter or digit of its word.
 */
const PLAIN_NAME = /^[\p{L}\p{N}][\p{L}\p{N}\p{M}]*(?: [\p{L}\p{N}][\p{L}\p{N}\p{M}]*)*$/u;
/** A name has a letter in it: a label of "1" is a number over someone, not what they are called. */
const A_LETTER = /\p{L}/u;

const isPerson = (entity: Pick<Named, 'assetId'>): boolean => assetSpec(entity.assetId).category === 'people';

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
  // Runs of spaces are one space. A line break or a tab inside a name is not a space, and fails the rule below.
  const label = entity.label?.text.trim().replace(/ +/g, ' ') ?? '';
  if (label === '' || label.toLowerCase() === assetSpec(entity.assetId).name.toLowerCase()) return null;
  // Counted in characters, not code units: a letter outside the basic plane is one.
  if ([...label].length > LAYOUT_ASSISTANT_EXAMPLE_NAME_LENGTH || !PLAIN_NAME.test(label) || !A_LETTER.test(label)) return null;
  return inSentenceCase(label);
}

/**
 * The examples for the shot the panel is on: at most three, each one a message that can be sent
 * as it stands. They speak of the scene that holds the shot (the open scene where the shot is
 * not found), and of the people in it by the labels a creator gave them.
 */
export function layoutAssistantExamples(open: { doc: LayoutDoc | null; sceneId: string | null; shotId: string | null }): string[] {
  const scenes = open.doc?.scenes ?? [];
  const scene = scenes.find((candidate) => candidate.shots.some((shot) => shot.id === open.shotId)) ?? scenes.find((candidate) => candidate.id === open.sceneId) ?? null;
  const people = (scene?.entities ?? []).filter(isPerson);
  const names: string[] = [];
  for (const person of people) {
    const name = layoutAssistantExampleName(person);
    // Two people under one name cannot be told apart by it, however each is written (KENJI and
    // kenji): the first keeps it.
    if (name !== null && !names.some((taken) => taken.toLowerCase() === name.toLowerCase())) names.push(name);
  }
  const examples =
    people.length === 0 ? WORDS.empty : names.length === 0 ? WORDS.unnamed : names.length === 1 ? WORDS.one(names[0]!) : WORDS.two(names[0]!, names[1]!);
  return examples.slice(0, LAYOUT_ASSISTANT_EXAMPLES_MOST);
}
