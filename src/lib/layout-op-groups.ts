/**
 * The layout assistant's operations that are not in every message, by group.
 *
 * Every message to the assistant carries its rules, the operations nearly every request needs
 * (placing, marks, motions, the plain camera) and the lists of ids: text that is the same, byte for
 * byte, each time. What an operation used now and then takes to explain would make every message
 * dearer, so such an operation is one line there, its name and what it does, and its fields and
 * notes come at the top of the messages that seem to need them (`chooseLayoutOpGroups`), or when
 * the model asks for them with `show_operations`.
 *
 * A new operation is in every message in full unless it is named here. A lane that brings some adds
 * one group at the end of the table, its own words and lists in its own module, and its report
 * lines under the same name in layout-report-lines.ts. `layout-op-groups.test.ts` holds each
 * operation to one group and the texts to `LAYOUT_OP_GROUP_LIMITS`.
 */

import { layoutCatalogueOverview } from './layout-agent-catalogue';
import type { LayoutFeatureName } from './layout-features';
import type { LayoutOpName } from './layout-op-schemas';

export interface LayoutOpGroup {
  /** Its operations, each with what it does in a few words: the line every message has. */
  ops: Partial<Record<LayoutOpName, string>>;
  /** Lists of ids that only these operations name, a line each. */
  lists?: () => readonly string[];
  /** English words that mean them, in small letters; one that ends in * begins longer ones too ("punch*": punches, punching). */
  words: readonly string[];
  /** What a layout that already uses them holds (`LAYOUT_FEATURES`). */
  features?: readonly LayoutFeatureName[];
}

export const LAYOUT_OP_GROUP_LIMITS = {
  /** Bytes of an operation's line in every message. */
  indexLine: 120,
  /** Bytes of one operation in full, and of a whole group with its lists. */
  operation: 1_500,
  group: 2_500,
  /** Bytes of the groups a layout or the words of a message bring. */
  chosen: 4_000,
  /**
   * Bytes of all our text in a message whose language is not English, with every group that fits.
   * Before there were groups every message had 22,497 (2026-12-24). A little over that is cheaper
   * than a second round: 800 bytes are a hundredth of a Kie credit, and a round is about one.
   */
  everything: 23_300,
} as const;

export const LAYOUT_OP_GROUPS = {
  routines: {
    ops: {
      stage_routine: 'new people who dance, fight or chase, or cars in a chase, for the whole shot',
      choreograph_entities: 'the same for people who are there',
    },
    lists: () => [`routines (stage_routine, choreograph_entities): ${JSON.stringify(layoutCatalogueOverview().routines)}`],
    words: ['danc*', 'routine*', 'choreo*', 'fight*', 'fought', 'brawl*', 'spar', 'sparring', 'martial', 'battle*', 'duel*', 'chas*', 'pursu*', 'escap*'],
  },
  fight: {
    ops: { perform_fight: 'a fight told move by move: who strikes whom, when, how, and what comes of it' },
    words: [
      'fight*', 'fought', 'brawl*', 'spar', 'sparring', 'martial', 'battle*', 'duel*', 'punch*', 'kick*', 'jab*', 'uppercut*', 'elbow*', 'knee', 'knees', 'kneed', 'headbutt*', 'hit', 'hits', 'hitting', 'strike*', 'striking', 'struck', 'blow', 'blows',
      'block', 'blocks', 'blocked', 'dodge*', 'dodging', 'duck', 'ducks', 'ducking', 'stagger*', 'knock*', 'sweep', 'sweeps', 'beat', 'beats', 'slap*', 'boxer*', 'boxing',
    ],
    features: ['fight'],
  },
} as const satisfies Readonly<Record<string, LayoutOpGroup>>;

export type LayoutOpGroupName = keyof typeof LAYOUT_OP_GROUPS;
type Table = Readonly<Record<string, LayoutOpGroup>>;

/** The group an operation is in; null for one that is in every message in full. */
export function layoutOpGroupOf(op: string, table: Table = LAYOUT_OP_GROUPS): string | null {
  return Object.keys(table).find((name) => Object.prototype.hasOwnProperty.call(table[name]!.ops, op)) ?? null;
}

/*
 * A word list is English, and creators write in any language. So a message is only taken to have
 * said all it needs where it is clearly English: no letter beyond ASCII, and one of the words English
 * is full of and that no neighbour of it writes the same ("in" and "a" are half of Europe's).
 */
const ENGLISH = /\b(?:the|and|with|from|his|her|their|them|then|this|that|these|it|its|make|move|into|when|while|should|please|she|they|who|which|more|slower|faster|closer|away|left|right|behind|front|between|another|towards?|across|around|shot|walks?|walking|turns?)\b/iu;
const BEYOND_ASCII = /[^\p{ASCII}\p{P}\p{S}\p{Z}]/u;
export const isClearlyEnglish = (message: string): boolean => !BEYOND_ASCII.test(message) && ENGLISH.test(message);

function mentions(group: LayoutOpGroup, text: string): boolean {
  const said = group.words.map((word) => (word.endsWith('*') ? `${word.slice(0, -1)}[a-z]*` : word));
  return new RegExp(`\\b(?:${said.join('|')})\\b`, 'iu').test(text);
}

/**
 * The groups whose notes a message is sent with: those the open scene already uses, whatever the
 * language; those whose words are in the message or the last two turns; and, where the message is
 * not clearly English, every other one that fits. In that order, each while it fits.
 */
export function chooseLayoutOpGroups({
  features,
  message,
  lastTurns,
  bytesOf,
  fixedBytes,
  table = LAYOUT_OP_GROUPS,
}: {
  /** The features of the open scene. */
  features: readonly string[];
  message: string;
  lastTurns: readonly string[];
  /** What a group's notes come to. */
  bytesOf: (group: string) => number;
  /** What every message has. */
  fixedBytes: number;
  table?: Table;
}): string[] {
  const chosen = new Set<string>();
  let used = 0;
  const take = (names: readonly string[], room: number): void => {
    for (const name of names) {
      if (chosen.has(name) || used + bytesOf(name) > room) continue;
      chosen.add(name);
      used += bytesOf(name);
    }
  };
  const names = Object.keys(table);
  const said = [message, ...lastTurns].join('\n');
  take(names.filter((name) => table[name]!.features?.some((feature) => features.includes(feature))), LAYOUT_OP_GROUP_LIMITS.chosen);
  take(names.filter((name) => mentions(table[name]!, said)), LAYOUT_OP_GROUP_LIMITS.chosen);
  if (!isClearlyEnglish(message)) take(names, Math.max(used, Math.min(LAYOUT_OP_GROUP_LIMITS.chosen, LAYOUT_OP_GROUP_LIMITS.everything - fixedBytes)));
  return names.filter((name) => chosen.has(name));
}
