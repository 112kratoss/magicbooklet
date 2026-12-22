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
 * The longest name an example repeats. A label can be 40 characters and a name 60; a sentence
 * built round one that long no longer reads as an example, so such a person is not named.
 */
export const LAYOUT_ASSISTANT_EXAMPLE_NAME_LENGTH = 24;

type Named = Pick<LayoutScene['entities'][number], 'assetId' | 'name' | 'label'>;

/** Letters and digits of any script, with single spaces between words: nothing a sentence could trip on. */
const PLAIN_NAME = /^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*$/u;

const isPerson = (entity: Pick<Named, 'assetId'>): boolean => assetSpec(entity.assetId).category === 'people';

/** KENJI reads as Kenji in a sentence, and the assistant takes either for the same person. */
function inSentenceCase(name: string): string {
  if (name !== name.toUpperCase() || name === name.toLowerCase()) return name;
  return name
    .split(' ')
    .map((word) => word.charAt(0) + word.slice(1).toLowerCase())
    .join(' ');
}

/**
 * What an example calls someone: the label drawn over them, else their name, where that is one a
 * creator gave. Null where there is none to use: no label and only the catalog's own name ("Man"),
 * or one that is empty, longer than an example carries, or not plain letters, digits and spaces.
 * These are the creator's words and end up in the box they send from, so nothing else is let in.
 */
export function layoutAssistantExampleName(entity: Named): string | null {
  // Runs of spaces are one space. A line break or a tab inside a name is not a space, and fails the rule below.
  const label = entity.label?.text.trim().replace(/ +/g, ' ') ?? '';
  const own = entity.name.trim().replace(/ +/g, ' ');
  // An unlabelled figure is named after its asset when it is placed: that is no name of the creator's.
  const given = label !== '' ? label : own.toLowerCase() === assetSpec(entity.assetId).name.toLowerCase() ? '' : own;
  if (given === '' || [...given].length > LAYOUT_ASSISTANT_EXAMPLE_NAME_LENGTH || !PLAIN_NAME.test(given)) return null;
  return inSentenceCase(given);
}

/**
 * The examples for the shot the panel is on: at most three, each one a message that can be sent
 * as it stands. They speak of the scene that holds the shot (the open scene where the shot is
 * not found), and of the people in it by the names a creator gave them.
 */
export function layoutAssistantExamples(open: { doc: LayoutDoc | null; sceneId: string | null; shotId: string | null }): string[] {
  const scenes = open.doc?.scenes ?? [];
  const scene = scenes.find((candidate) => candidate.shots.some((shot) => shot.id === open.shotId)) ?? scenes.find((candidate) => candidate.id === open.sceneId) ?? null;
  const people = (scene?.entities ?? []).filter(isPerson);
  const names: string[] = [];
  for (const person of people) {
    const name = layoutAssistantExampleName(person);
    // Two people under one name cannot be told apart by it: the first keeps it.
    if (name !== null && !names.includes(name)) names.push(name);
  }
  const examples =
    people.length === 0 ? WORDS.empty : names.length === 0 ? WORDS.unnamed : names.length === 1 ? WORDS.one(names[0]!) : WORDS.two(names[0]!, names[1]!);
  return examples.slice(0, LAYOUT_ASSISTANT_EXAMPLES_MOST);
}
