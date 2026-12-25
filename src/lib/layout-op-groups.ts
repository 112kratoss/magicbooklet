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
import { LAYOUT_DIRECTION_GROUP } from './layout-direction-group';
import { effectSizes } from './layout-effects';
import { EFFECT_WORDS, EFFECT_WORDS_ABROAD } from './layout-effects-words';
import { FACE_WORDS, FACE_WORDS_ABROAD } from './layout-face';
import type { LayoutFeatureName } from './layout-features';
import { LAYOUT_FILM_GROUP, LAYOUT_SHAKE_AND_FOCUS_GROUP } from './layout-film-words';
import { LAYOUT_MAKE_ABROAD, LAYOUT_MAKE_WORDS, LAYOUT_SIZE_NOTE, LAYOUT_STAGE_NOTE } from './layout-make-group';
import type { LayoutOpName } from './layout-op-schemas';

export interface LayoutOpGroup {
  /** Its operations, each with what it does in a few words: the line every message has. */
  ops: Partial<Record<LayoutOpName, string>>;
  /** Lists of ids that only these operations name, a line each. */
  lists?: () => readonly string[];
  /** English words that mean them, in small letters; one that ends in * begins longer ones too ("punch*": punches, punching). */
  words: readonly string[];
  /**
   * How the commonest other languages begin the same words ("pelea" for pelea, pelean, pelear), in
   * small letters; in a script that puts no spaces between words, the characters anywhere. One is a
   * pattern where a common word begins as it does ("soco(?!r)": a punch, and not a call for help). None of
   * this is sent to a model, so a word costs nothing: one left out costs a second round.
   */
  abroad?: readonly string[];
  /** What a layout that already uses them holds (`LAYOUT_FEATURES`). */
  features?: readonly LayoutFeatureName[];
}

export const LAYOUT_OP_GROUP_LIMITS = {
  /** Bytes of an operation's line in every message. */
  indexLine: 120,
  /** Bytes of one operation in full, and of a whole group with its lists. */
  operation: 1_500,
  group: 2_500,
  /**
   * Bytes of the text every message has: what it had before there were groups (2026-12-24). It is
   * the price of every message, so a new operation comes as an index line here and not in full.
   */
  fixed: 22_500,
  /** Bytes of the groups one message brings, however many its layout uses or its words name. */
  chosen: 4_000,
} as const;

/* Spanish, Portuguese, French, German, Italian, Indonesian, Turkish and Hindi in Latin letters; then other scripts. */
const FIGHTS_ABROAD = [
  'pelea', 'peleen', 'lucha', 'luta', 'lute', 'briga', 'brigu', 'combat', 'se battre', 'se battent', 'bagarr', 'kampf', 'kämpf', 'prügel', 'lottare', 'lottano', 'kelahi', 'berkelahi', 'tarung', 'bertarung', 'kavga', 'dövüş', 'ladai', 'ladao', 'ladein', 'ladne', 'ladte',
  'लड़', 'മല്ല', 'തല്ല', 'അടിക്ക', 'അടിപിടി', 'சண்டை', 'قاتل', 'تعارك', 'драк', 'дерут', 'подер', 'сража', '戦', '闘', '喧嘩', 'けんか', '打架', '打斗', '战斗', '戰鬥', '싸우', '싸움',
];
const DANCES_AND_CHASES_ABROAD = [
  'baila', 'baile', 'dança', 'dance', 'danse', 'tanz', 'tänz', 'balla', 'menari', 'tarian', 'dans et', 'naach', 'nacho', 'persig', 'persegu', 'poursui', 'verfolg', 'jagt', 'jagen', 'insegu', 'kejar', 'mengejar', 'kovala', 'peecha',
  'नाच', 'नृत्य', 'पीछा', 'നൃത്ത', 'ഡാൻസ്', 'ഓടിക്ക', 'நடன', 'رقص', 'طارد', 'танц', 'погон', 'преслед', 'гоня', 'гонк', '踊', 'ダンス', '追い', '追跡', '追逐', '追赶', '追趕', '跳舞', '춤', '추격',
];
const BLOWS_ABROAD = [
  'golpe', 'puñet', 'patada', 'soco(?!r)', 'chute', 'chuta', 'frapp', 'coup de (?:poing|pied|tête|coude|genou)', 'coups de', 'schlag', 'schläg', 'schlug', 'tritt', 'pugn', 'calci', 'memukul', 'dipukul', 'pukuli', 'tinju', 'meninju', 'tendang', 'menendang', 'yumruk', 'tekme', 'maaro', 'maarta', 'maarti', 'ghoonsa',
  'मार(?!्च)', 'घूंसा', 'घूँसा', 'ഇടിക്ക', 'ചവിട്ട', 'ضرب', 'يضرب', 'لكمة', 'ركل', 'удар', 'бьет', 'бьёт', 'пина', '殴', '蹴', 'パンチ', 'キック', 'フック', '倒し', '拳', '踢', '때리', '때려', '주먹',
];

export const LAYOUT_OP_GROUPS = {
  routines: {
    ops: {
      stage_routine: 'new people who dance, fight or chase, or cars in a chase, for the whole shot',
      choreograph_entities: 'the same for people who are there',
    },
    lists: () => [`routines (stage_routine, choreograph_entities): ${JSON.stringify(layoutCatalogueOverview().routines)}`],
    words: ['danc*', 'routine*', 'choreo*', 'fight*', 'fought', 'brawl*', 'spar', 'sparring', 'martial', 'battle*', 'duel*', 'chas*', 'pursu*', 'escap*', 'waltz*', 'tango*', 'race', 'races', 'raced', 'racing', 'run away', 'runs away', 'ran away', 'running away', 'go after', 'goes after', 'went after', 'going after', 'run after', 'runs after', 'ran after', 'running after'],
    abroad: [...FIGHTS_ABROAD, ...DANCES_AND_CHASES_ABROAD],
  },
  fight: {
    ops: { perform_fight: 'a fight told move by move: who strikes whom, when, how, and what comes of it' },
    words: [
      'fight*', 'fought', 'brawl*', 'spar', 'sparring', 'martial', 'battle*', 'duel*', 'punch*', 'kick*', 'jab*', 'uppercut*', 'elbow*', 'knee', 'knees', 'kneed', 'headbutt*', 'hit', 'hits', 'hitting', 'strike*', 'striking', 'struck', 'blow', 'blows',
      'block', 'blocks', 'blocked', 'dodge*', 'dodging', 'duck', 'ducks', 'ducking', 'stagger*', 'knock*', 'sweep', 'sweeps', 'beat', 'beats', 'slap*', 'box', 'boxer*', 'boxing', 'attack*', 'wrestl*', 'tackl*', 'shov*', 'hook', 'hooks', 'sword*', 'swing at', 'swings at', 'swung at', 'pushes her', 'pushes him', 'pushes them',
    ],
    abroad: [...FIGHTS_ABROAD, ...BLOWS_ABROAD],
    features: ['fight'],
  },
  direction: LAYOUT_DIRECTION_GROUP,
  face: {
    ops: {
      perform_face: 'the expressions of a person.actor, the stand-in with a face, each at its second',
      give_face: 'turns another person into a person.actor',
    },
    words: FACE_WORDS,
    abroad: FACE_WORDS_ABROAD,
    features: ['face'],
  },
  make: {
    ops: {
      build_object: 'a thing no asset is like, from simple solids: a throne, a rocket, a gate',
      add_crowd: '2 to 600 people as one thing: an audience, an army, a queue',
    },
    // Of operations every message has: their fields say these are there, and these what they mean.
    lists: () => [`add_entity, move_entity: ${LAYOUT_SIZE_NOTE}`, `set_environment: ${LAYOUT_STAGE_NOTE}`],
    words: LAYOUT_MAKE_WORDS,
    abroad: LAYOUT_MAKE_ABROAD,
    features: ['realSizes', 'stages', 'crowds'],
  },
  effects: {
    ops: {
      set_effect: 'fire, smoke, explosion, rain, snow, fog, beam, shot, flash, aura, lightning: where and when',
      set_presence: 'somebody or something appears, fades, vanishes or is there for part of the shot',
    },
    lists: () => [effectSizes()],
    words: EFFECT_WORDS,
    abroad: EFFECT_WORDS_ABROAD,
    features: ['presence', 'effects'],
  },
  film: LAYOUT_FILM_GROUP,
  shake_and_focus: LAYOUT_SHAKE_AND_FOCUS_GROUP,
} as const satisfies Readonly<Record<string, LayoutOpGroup>>;

export type LayoutOpGroupName = keyof typeof LAYOUT_OP_GROUPS;
type Table = Readonly<Record<string, LayoutOpGroup>>;

/** The group an operation is in; null for one that is in every message in full. */
export function layoutOpGroupOf(op: string, table: Table = LAYOUT_OP_GROUPS): string | null {
  return Object.keys(table).find((name) => Object.prototype.hasOwnProperty.call(table[name]!.ops, op)) ?? null;
}

function mentions(group: LayoutOpGroup, text: string): boolean {
  const said = group.words.map((word) => (word.endsWith('*') ? `${word.slice(0, -1)}[a-z]*` : word));
  if (new RegExp(`\\b(?:${said.join('|')})\\b`, 'iu').test(text)) return true;
  // A letter with a mark can be written in two ways: both sides are put in one.
  const written = text.normalize('NFC').toLowerCase();
  return (group.abroad ?? []).some((stem) => {
    const start = stem.normalize('NFC');
    // A stem in Latin letters or Cyrillic begins a word; the other scripts join a word to what stands before it.
    return new RegExp(/^[\p{Script=Latin}\p{Script=Cyrillic}]/u.test(start) ? `(?<!\\p{L})${start}` : start, 'u').test(written);
  });
}

/**
 * The groups whose notes a message is sent with: those its own words name, then those the last two
 * turns name, then those the open scene uses, each while it fits (`chosen`). The rest are an index
 * line each, in every language: a model that needs one asks for it (`show_operations`), which is a
 * second round. Nothing is sent on the chance that a message in some language may need it.
 */
export function chooseLayoutOpGroups({
  features,
  message,
  lastTurns,
  bytesOf,
  table = LAYOUT_OP_GROUPS,
}: {
  /** The features of the open scene. */
  features: readonly string[];
  message: string;
  lastTurns: readonly string[];
  /** What a group's notes come to. */
  bytesOf: (group: string) => number;
  table?: Table;
}): string[] {
  const names = Object.keys(table);
  const wanted = [
    ...names.filter((name) => mentions(table[name]!, message)),
    ...names.filter((name) => mentions(table[name]!, lastTurns.join('\n'))),
    ...names.filter((name) => table[name]!.features?.some((feature) => features.includes(feature))),
  ];
  const chosen = new Set<string>();
  let used = 0;
  for (const name of wanted) {
    if (chosen.has(name) || used + bytesOf(name) > LAYOUT_OP_GROUP_LIMITS.chosen) continue;
    chosen.add(name);
    used += bytesOf(name);
  }
  return names.filter((name) => chosen.has(name));
}
