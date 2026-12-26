import 'server-only';

/**
 * Anime Studio's writer: the person's idea in, the scene, the first frame's prompt and the Kling
 * 4.5 Preview brief out (docs/plans/anime-studio-plan-2026-12-21.md).
 *
 * Two asks of the Enhance writers (Gemini 3.6 Flash, GPT 6.1 Terra as the hedge):
 * 1. Casting, in a JSON schema: each character's names, the descriptive name they are filmed
 *    under, their look, whether they are a real person; the scene in those names; whether a frame
 *    is drawn and its prompt.
 * 2. The brief: the scene through the tuned Kling 4.5 Preview playbook (the sectioned-brief
 *    compiler of PR 1107 with the action craft of PR 1110), exactly as Enhance writes one.
 *
 * Descriptive names from the first try (owner, 2026-12-21: "yh go with the best you have"): Kling
 * refused a named brief three times on 2026-12-17 and passed it renamed. The names are then
 * removed in code from everything that is sent to a model, so a writer that slips cannot put them
 * back: the instruction makes a block rare, the replacement makes a named send impossible.
 */

import {
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  applyPromptEnhancementSafeguardsWithMetadata,
  callPromptEnhancer,
  getPlannerResponseSchema,
  type EnhancerContext,
} from '@/lib/prompt-enhancer';
import type { AnimeStudioRewrite } from '@/lib/anime-studio-run-machine';
import type { RememberedFilm } from '@/lib/film-refusal-memory';
import { StudioPicturesRefusedError, studioAspectRatio, type StudioRecipe } from '@/lib/studio-recipe';
import {
  ANIME_STUDIO_ASPECT_RATIO,
  ANIME_STUDIO_VIDEO_MODEL_ID,
  type AnimeStudioQuality,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

export type AnimeStudioCastMember = Readonly<{
  /** Every name the character goes by in the idea or their source work. Never sent to a model. */
  sourceNames: readonly string[];
  /** The descriptive name they are filmed under, in capitals: "THE RUBBER PIRATE". */
  screenName: string;
  /** What the writer called them where that held a name of theirs (`hideNames`): taken out of every text. */
  droppedScreenName?: string;
  /** Listed names that are only plain words for what they are ("cat"), taken off `sourceNames` (`hideNames`). */
  plainNames?: readonly string[];
  look: string;
  /** A real human named in the idea: filmed as an original character with an original face. */
  realPerson: boolean;
  /** The film model knows them from their own series, in a template whose reader says so. */
  known?: boolean;
  /** The film never shows their face, which the film model refuses: their look says nothing of it. */
  faceAway?: true;
}>;

/** What keeps a character's names out of the texts, and their look, which tells a name from a word. */
type NamedMember = Pick<AnimeStudioCastMember, 'sourceNames' | 'screenName' | 'droppedScreenName' | 'plainNames'> & Partial<Pick<AnimeStudioCastMember, 'look'>>;

export type AnimeStudioScene = Readonly<{
  title: string;
  cast: readonly AnimeStudioCastMember[];
  /** Franchise, team and work names the idea brought in. Never sent to a model. */
  sourceWorks: readonly string[];
  scene: string;
  drawsFrame: boolean;
  framePrompt: string;
  brief: string;
  /**
   * Every character of an earlier write, kept so a rewrite whose cast drops one of their names
   * still keeps it out of the text (PR 1135's review): names stay banned for the whole run.
   */
  formerCast?: readonly NamedMember[];
  /** The film starts from no frame (a second rewrite after refused films); kept for the rest of the run. */
  filmWithoutFrame?: boolean;
  /**
   * The person's picture is a photo of a real person, shown as they are: once a model refuses what
   * was made from it, the run ends (`rewriteAfterRefusal`). Said by a template's writer.
   */
  photographed?: boolean;
  /**
   * Nothing more is made from the person's pictures, nor from a frame drawn from them: they show
   * somebody who is not to be shown as themselves, or a frame drawn from them was refused as a real
   * person. Kept for the rest of the run, so no other wording of the scene sends them again.
   */
  withoutPictures?: boolean;
  /**
   * The first part of a write that takes two: what was read, kept while the rest is written from it
   * (`AnimeStudioWriteInput.begun`). It has no brief yet, and nothing is made from it.
   */
  unfinished?: true;
  /** The shape this scene is made in (`StudioRecipe.aspectRatios`); not said of a template that makes 16:9 alone. */
  aspectRatio?: string;
}>;

export type AnimeStudioWriteInput = Readonly<{
  idea: string;
  durationSeconds: number;
  quality: AnimeStudioQuality;
  /** A signed link to the person's own start frame, which the writers are shown. */
  givenFrameUrl: string | null;
  /** The same for their end frame, which the clip ends on. Only ever beside a start frame. */
  givenEndFrameUrl?: string | null;
  /** Signed links to the pictures the person gave to write and draw from, in their order. Anime Studio takes none. */
  pictureUrls?: readonly string[];
  /** The prompt check refused the idea: the writer makes a version without sexual content. */
  ideaRefused: boolean;
  /** Set for a rewrite after a refused try, with the scene that was refused. */
  rewrite: (AnimeStudioRewrite & { previous: AnimeStudioScene }) | null;
  /** What the write's first part answered as `unfinished`, for its second to go on from. */
  begun?: AnimeStudioScene;
  /** On a rewrite: whether the run's film starts from a frame (the person's or its own). */
  runHasFrame?: boolean;
  /** What became of the films of the last days, in a template that asks for it (`StudioRecipe.keepsRefusedFacesAway`). */
  filmTries?: readonly RememberedFilm[];
  /** Absolute time (ms since epoch) the whole write must answer by. */
  answerBy: number;
}>;

export type AnimeStudioWriterDependencies = Readonly<{
  call: typeof callPromptEnhancer;
  now: () => number;
}>;

const DEFAULT_DEPENDENCIES: AnimeStudioWriterDependencies = {
  call: callPromptEnhancer,
  now: () => Date.now(),
};

/** The casting ask's share of the time left; the brief, the longer write, gets the rest. */
const CASTING_SHARE = 0.4;
const MIN_ASK_MS = 15_000;
/** A shorter text is no scene: "N/A", or a name alone. */
const MIN_SCENE_LENGTH = 20;

export class AnimeStudioWriterError extends Error {
  constructor(message: string, readonly cause?: unknown) {
    super(message);
    this.name = 'AnimeStudioWriterError';
  }
}

export const ANIME_STUDIO_CASTING_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'sourceWorks', 'cast', 'scene', 'drawsFrame', 'framePrompt'],
  properties: {
    title: { type: 'string' },
    sourceWorks: { type: 'array', items: { type: 'string' } },
    cast: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['sourceNames', 'screenName', 'look', 'realPerson'],
        properties: {
          sourceNames: { type: 'array', items: { type: 'string' } },
          screenName: { type: 'string' },
          look: { type: 'string' },
          realPerson: { type: 'boolean' },
        },
      },
    },
    scene: { type: 'string' },
    drawsFrame: { type: 'boolean' },
    framePrompt: { type: 'string' },
  },
};

/** The person's own pictures in the order the writers are told of them: the start, then the end. */
function givenPictures(input: Pick<AnimeStudioWriteInput, 'givenFrameUrl' | 'givenEndFrameUrl'>): string[] {
  if (!input.givenFrameUrl) return [];
  return input.givenEndFrameUrl ? [input.givenFrameUrl, input.givenEndFrameUrl] : [input.givenFrameUrl];
}

/**
 * How much of a scene to ask for. The brief films what the scene holds, so a long clip needs more
 * beats than a fight's one exchange, and a shape to carry them.
 */
function sceneLength(durationSeconds: number): { sentences: string; shape: string } {
  if (durationSeconds < 30) return { sentences: 'four to seven', shape: '' };
  return {
    sentences: durationSeconds < 45 ? 'eight to twelve' : 'twelve to sixteen',
    shape: ' A clip this long tells a small story: an opening, a build, a turn where the upper hand changes, a peak and an ending.',
  };
}

/** How every template's writer names and describes a cast, so no name of theirs is ever filmed under. */
export const CAST_RULES: readonly string[] = [
  '- sourceNames: every name the character goes by in the idea or in their source work, each on its own: the name as typed, their real name, their first name and family name each alone when either is used by itself, aliases and titles ("One Punch Man", "Saitama"; "Monkey D. Luffy", "Luffy"). Empty for a character you invent.',
  '- screenName: the name they are filmed under, in capitals, two to four words that describe them ("THE BALD HERO", "THE RUBBER PIRATE"). It must not contain any part of a sourceName, a franchise, team or brand name.',
  '- look: one sentence on hair, build, outfit and colours, enough to draw them the same way every time. For a fictional character keep their recognisable silhouette, outfit and colours.',
  '- realPerson: true for a real human (an athlete, actor, musician, politician, streamer). Such a character is never shown as themselves: invent an original character in their role, with an original face, hair and outfit, and describe that new look.',
];
export const SOURCE_WORKS_RULE = 'sourceWorks: the names of every franchise, show, game, team or brand the idea brings in ("One Piece", "One-Punch Man"). Empty when there are none.';
export const NO_SEXUAL_CONTENT_RULE = 'Keep every scene free of sexual content: no nudity, no sexual acts, no sexualised framing or poses.';

/**
 * What every template's writer is told of a refusal, with the refused version at its end.
 * `wordsAlone` is what the template asks for when the film is then made without its pictures.
 */
export function rewriteRules(rewrite: NonNullable<AnimeStudioWriteInput['rewrite']>, wordsAlone: string | null, facesAway: readonly string[] = []): string[] {
  const whose = facesAway.join(' and ');
  return [
    'The video service refused the last version of this scene and did not say why. Write it again so it can be filmed:',
    ...(rewrite.refusal === 'content_filter'
      ? [
          `- Keep the same story and place, and the same characters exactly as they look: never change${facesAway.length ? ' or swap' : ', swap or leave out a face,'} a hairstyle, a marking, a garment or a colour. People pay for exactly these characters.`,
          ...(facesAway.length
            ? [`- The camera never sees the face${facesAway.length > 1 ? 's' : ''} of ${whose}, which the service refuses. Tell the same acts with nothing of their eyes, mouth or expression: what they feel is in their hands, shoulders, stance and speed, and a blow to the face is one to the head.${facesAway.length < rewrite.previous.cast.length ? ' Everybody else keeps their face.' : ''}`]
            : []),
          '- Name every one of them again, each by the same screenName as in the refused version.',
        ]
      : ['- Keep the same characters, place and action.']),
    '- Remove every name, title, team name, logo, emblem and signature move name that is still in the scene or the frame prompt.',
    '- Describe graphic violence as impact instead: flashes, shockwaves, debris and torn clothing, never blood or wounds.',
    ...(rewrite.refusal === 'real_person'
      ? ['- A character looked like a real person: give every realPerson character, and anyone else who could pass for a real person, an original face, hair and outfit.']
      : []),
    ...(rewrite.refusal === 'prompt_gate'
      ? ['- The scene read as sexual: remove anything sexual or suggestive from the scene, the looks and the frame prompt.']
      : []),
    ...(rewrite.filmWithoutFrame && wordsAlone ? [wordsAlone] : []),
    ...(rewrite.level === 2
      ? ['- This is the second rewrite: stage the same action another way, from other angles and with other words for every blow.']
      : []),
    '',
    'The refused version, as JSON:',
    JSON.stringify({
      cast: rewrite.previous.cast.map((member) => ({ screenName: member.screenName, look: member.look })),
      scene: rewrite.previous.scene,
      framePrompt: rewrite.previous.framePrompt,
    }),
  ];
}

export function buildCastingSystemPrompt(
  input: Pick<AnimeStudioWriteInput, 'durationSeconds' | 'givenFrameUrl' | 'givenEndFrameUrl' | 'ideaRefused' | 'rewrite'>,
): string {
  const length = sceneLength(input.durationSeconds);
  const pictureCount = givenPictures(input).length;
  const lines = [
    'You write scenes for Anime Studio. A person types a short idea, often a matchup of famous characters ("one punch man vs luffy"), and you turn it into one anime scene that a video model will film.',
    `The clip is ${input.durationSeconds} seconds long, 16:9, in a polished anime style: clean line art, cel shading, dynamic camera, impact frames, speed lines and particle effects.`,
    'Answer with JSON in the given schema.',
    '',
    'cast: one entry per character in the scene.',
    ...CAST_RULES,
    '',
    SOURCE_WORKS_RULE,
    '',
    `scene: ${length.sentences} sentences, present tense, the action beat by beat across the ${input.durationSeconds} seconds, naming characters only by screenName.${length.shape} Describe every special move by what it looks like, never by its name. No franchise, team or brand names, no logos, no on-screen text, no dialogue captions.`,
    NO_SEXUAL_CONTENT_RULE,
    '',
    'drawsFrame: true when the scene opens on its characters (a face-off, a duel, most fights), so a first frame fixes their designs before filming. False when it opens on an empty establishing shot, a character appearing from nothing, or the place changes in the first second.',
    'framePrompt: when drawsFrame is true, one paragraph for an image model: the opening moment of the scene, before any contact, as a 16:9 anime key visual, each character by screenName with their look, the place, the light and the mood. No names other than screenNames, no text in the picture. Empty when drawsFrame is false.',
    'title: a short post title, at most 60 characters, in screen names or describing the scene, with no sourceName or sourceWork in it.',
  ];

  if (pictureCount === 1) {
    lines.push(
      '',
      'The person attached the start frame: it is the opening picture, the cast\'s look and the place. Describe the cast as the frame shows them, set drawsFrame to false and framePrompt to "".',
    );
  } else if (pictureCount === 2) {
    lines.push(
      '',
      'The person attached two pictures. The first is the start frame: the opening picture, the cast\'s look and the place. The second is the end frame: the picture the clip ends on. Describe the cast as the pictures show them, and write the scene as the way from the first to the second, ending on what the second shows. Set drawsFrame to false and framePrompt to "".',
    );
  }

  if (input.ideaRefused) {
    lines.push(
      '',
      'The idea asked for sexual content, which is never made. Write a version of the scene without any: keep the characters, the place and the energy, and make the action something else (a duel, a chase, a rivalry, a team-up).',
    );
  }

  if (input.rewrite) {
    const wordsAlone = pictureCount === 2
      ? '- The film is made from words alone this time, without the pictures: put the place and the opening the first one shows, and the ending the second one shows, into the scene.'
      : pictureCount === 1
        ? '- The film is made from words alone this time, without the picture: put the place and the opening it shows into the scene.'
        : null;
    lines.push('', ...rewriteRules(input.rewrite, wordsAlone));
  }

  return lines.join('\n');
}

type CastingAnswer = Omit<AnimeStudioScene, 'brief'>;

function stringOr(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => stringOr(item)).filter((item) => item.length > 0);
}

function readCastingJson(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch (error) {
    throw new AnimeStudioWriterError('The casting answer was not JSON.', error);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new AnimeStudioWriterError('The casting answer was not an object.');
  }
  return parsed as Record<string, unknown>;
}

/** Reads the casting answer, throwing on one that cannot make a scene. */
export function parseCastingAnswer(text: string): CastingAnswer {
  return castingOf(readCastingJson(text));
}

/**
 * The cast of a writer's answer, asked for with `CAST_RULES`. Its names are as the writer gave them:
 * `hideNames` has yet to go over them, which `writeStudioScene` does, and a template that writes by
 * itself must do.
 */
export function readCast(cast: unknown): AnimeStudioCastMember[] {
  if (!Array.isArray(cast)) return [];
  return cast.flatMap((entry): AnimeStudioCastMember[] => {
    if (!entry || typeof entry !== 'object') return [];
    const member = entry as Record<string, unknown>;
    const screenName = stringOr(member.screenName).toUpperCase();
    if (!screenName) return [];
    return [{
      sourceNames: stringList(member.sourceNames),
      screenName,
      look: stringOr(member.look),
      realPerson: member.realPerson === true,
    }];
  });
}

/**
 * `alwaysDraws` reads the frame prompt whatever the answer says of drawing one, for a template
 * whose film always opens on a frame.
 */
function castingOf(record: Readonly<Record<string, unknown>>, alwaysDraws = false): CastingAnswer {
  const scene = stringOr(record.scene);
  if (scene.length < MIN_SCENE_LENGTH) throw new AnimeStudioWriterError('The casting answer had no scene.');
  const drawsFrame = alwaysDraws || record.drawsFrame === true;
  const framePrompt = drawsFrame ? stringOr(record.framePrompt) : '';
  return {
    title: stringOr(record.title).slice(0, 60),
    cast: readCast(record.cast),
    sourceWorks: stringList(record.sourceWorks),
    scene,
    // A frame with no prompt cannot be drawn: the run films without one.
    drawsFrame: drawsFrame && framePrompt.length > 0,
    framePrompt,
  };
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** A name or a word as it stands alone, with no letter of another word on either side. */
function standingAlone(name: string): string {
  return `(?<![\\p{L}\\p{N}])${escapeRegExp(name)}(?![\\p{L}\\p{N}])`;
}

/**
 * The listed names that are only plain words for what a character is, in small letters. Asked for
 * "the name as typed", a writer may list "cat" for a cat, and with that word taken out neither the
 * picture nor the film would be told what to show.
 *
 * A word is plain when a look of the run says it in small letters, with a word before it: a look
 * that opens on it is naming somebody, and "raven-black" is a colour. A character listed with nothing
 * but such words has no name ("Cat", as a phone spells it). One who has a name has a capital in it,
 * and no part of it is a plain word ("joker" beside "The Joker"), unless the look says all its words
 * ("Orange cat" of "an orange tabby cat").
 *
 * Many a name is an ordinary word too, so a plain word stays only in small letters and in capitals:
 * spelled as a name it is still replaced (`bannedNameReplacements`).
 */
function plainWords(cast: readonly NamedMember[]): ReadonlySet<string> {
  const looks = cast.map(({ look }) => look ?? '');
  const isDescribed = (name: string) => {
    const word = name.toLowerCase().replace(/^(?:the|an?) /, '');
    const said = new RegExp(`(?<=[\\p{L}\\p{N},] )${standingAlone(word)}(?!-)`, 'u');
    return word !== word.toUpperCase() && looks.some((look) => said.test(look));
  };
  return new Set(cast.flatMap(({ sourceNames }) => {
    const described = sourceNames.filter(isDescribed);
    if (described.length === sourceNames.length) return described;
    const isSaidInParts = (name: string) => {
      const words = name.replace(/^(?:the|an?) /i, '').split(/\s+/);
      return words.length > 1 && words.every(isDescribed);
    };
    const spelled = sourceNames.filter((name) => name !== name.toLowerCase());
    // "Cat" beside "cat" is the same word again.
    return described.filter((name) => !spelled.some((other) => other.toLowerCase() !== name
      && new RegExp(standingAlone(name), 'iu').test(other) && (other === name || !isSaidInParts(other))));
  }).map((name) => name.toLowerCase()));
}

/** A plain word as it is spelled where it is a name: "the giant crab" is "Giant Crab". */
function spelledAsName(name: string): string {
  return name.toLowerCase().replace(/^(?:the|an?) /, '').replace(/(?<![\p{L}\p{N}'’])\p{L}/gu, (letter) => letter.toUpperCase());
}

/** Who a character is filmed as when their screen name was nothing but a name of theirs. */
const PLAIN_NAMES = ['THE MAIN CHARACTER', 'THE SECOND CHARACTER', 'THE THIRD CHARACTER'];
/** What a name taken out of a screen name leaves behind: "THE -HAIRED GENIUS", "THE BAKER OF". */
const LOOSE_HYPHEN = /(?<![\p{L}\p{N}])-|-(?![\p{L}\p{N}])/gu;
const LOOSE_END = /(?:\s+(?:THE|AN?|OF|AND|IN|FROM|WITH))+$/;
/** Nobody's name: "THE", "AND", "THE OF THE NORTH". */
const NAMES_NOBODY = /^(?:(?:THE|AN?)\b)?[^\p{L}\p{N}]*(?:(?:OF|AND|IN|FROM|WITH)\b.*)?$/u;

/**
 * Keeps the names of a run's characters and their works out of what its cast is filmed under. The
 * writer is told to, and now and then does not: a real model called the Monkey King THE MONKEY KING
 * (2026-12-23), and a name replaced by itself reaches the video model. What is left of the screen
 * name stays; where that names nobody, or somebody else, a plain name takes its place. A listed name
 * that is only a plain word is none, and is taken off the list. `run` is everybody the run has had,
 * this cast included, and every work.
 */
export function hideNames<Member extends NamedMember>(cast: readonly Member[], run: Readonly<{ cast: readonly NamedMember[]; sourceWorks: readonly string[] }>): Member[] {
  const plain = plainWords(run.cast);
  const namesOf = ({ sourceNames }: NamedMember) => sourceNames.filter((name) => !plain.has(name.toLowerCase()));
  const names = bannedNameReplacements({ cast: run.cast.map((member) => ({ sourceNames: namesOf(member), screenName: '' })), sourceWorks: run.sourceWorks });
  const taken = new Set(cast.map(({ screenName }) => screenName));
  return cast.map((member, index) => {
    const plainNames = [...(member.plainNames ?? []), ...member.sourceNames.filter((name) => plain.has(name.toLowerCase()))];
    const listed = { ...member, sourceNames: namesOf(member), ...(plainNames.length ? { plainNames } : {}) };
    if (findBannedNames(member.screenName, names).length === 0) return listed;
    const left = stripBannedNames(member.screenName, names).replace(LOOSE_HYPHEN, '').replace(LOOSE_END, '');
    const screenName = [...(NAMES_NOBODY.test(left) ? [] : [left]), ...PLAIN_NAMES.slice(index), ...PLAIN_NAMES]
      .find((name) => !taken.has(name)) ?? `CHARACTER ${index + 1}`;
    taken.add(screenName);
    return { ...listed, screenName, droppedScreenName: member.screenName };
  });
}

/** A name that must never reach a model, and what takes its place. */
export type BannedName = Readonly<{ name: string; replacement: string; caseSensitive: boolean; /** Only as it stands here. */ exact?: boolean }>;

/**
 * Every name that must never reach a model, with what replaces it: a character's names become
 * their screen name, a work's name is dropped. Longest first, so "Monkey D. Luffy" goes before
 * "Luffy". Names under three letters are left alone: they would match inside ordinary words.
 *
 * Names are banned whole, never word by word: "One Punch Man" split into its words would ban
 * "punch" in every fight (PR 1135's review). The casting ask lists each alias on its own instead
 * ("Saitama", "Luffy"). A one-word name is matched as written, capitalised or in capitals, so a
 * character called "Light" never takes the word "light" out of a brief. A name of several words
 * is matched in any case, so a franchise's name never slips through in lower case. An article
 * does not make a name several words: "The Kid" goes, "the kid" stays. A screen name
 * that was dropped is matched only as it stood, in capitals: THE STORM is a name, the storm is not.
 * A plain word is matched only as a name is spelled: "Giant Crab", never "a giant crab".
 */
export function bannedNameReplacements(
  answer: Readonly<{ cast: readonly NamedMember[]; sourceWorks: readonly string[] }>,
): BannedName[] {
  const replacements = new Map<string, BannedName>();
  const add = (name: string, replacement: string, exact = false) => {
    const trimmed = name.trim();
    if (trimmed.length < 3) return;
    const caseSensitive = exact || !/\s/.test(trimmed.replace(ARTICLE, ''));
    // A dropped screen name must not stand in for a listed name of the same letters.
    const key = `${exact ? '=' : ''}${caseSensitive ? trimmed : trimmed.toLowerCase()}`;
    if (!replacements.has(key)) replacements.set(key, { name: trimmed, replacement, caseSensitive, ...(exact ? { exact } : {}) });
  };
  for (const member of answer.cast) {
    if (member.droppedScreenName) add(member.droppedScreenName, member.screenName, true);
    for (const name of member.sourceNames) add(name, member.screenName);
    for (const name of member.plainNames ?? []) add(spelledAsName(name), member.screenName, true);
  }
  for (const work of answer.sourceWorks) add(work, '');
  return [...replacements.values()].sort((a, b) => b.name.length - a.name.length);
}

const ARTICLE = /^(?:the|an?)\s+/i;

/** A word as written, capitalised, as a name is spelled ("Lamp" of "LAMP"), and in capitals. */
function spellings(word: string): string[] {
  return [...new Set([word, word.charAt(0).toUpperCase() + word.slice(1), spelledAsName(word), word.toUpperCase()])];
}

function anyOf(words: readonly string[]): string {
  return `(?:${words.map(escapeRegExp).join('|')})`;
}

function bannedNamePattern({ name, caseSensitive, exact }: Pick<BannedName, 'name' | 'caseSensitive' | 'exact'>, flags: string): RegExp {
  // A one-word name is matched as written, capitalised ("luffy" listed, "Luffy" written) or in
  // capitals, never in lower case unless it was listed so. Its article does not make it two:
  // "The Kid" and "the Kid" are a name, "the kid" is a kid.
  const article = exact ? '' : ARTICLE.exec(name)?.[0].trim() ?? '';
  const word = article ? name.replace(ARTICLE, '') : name;
  const body = caseSensitive
    ? `${article && `${anyOf(spellings(article.toLowerCase()))} `}${anyOf(exact ? [name] : spellings(word))}`
    : escapeRegExp(name);
  // Letters around the name end the match, so "Ace" never matches inside "space".
  return new RegExp(`(?<![\\p{L}\\p{N}])${body}(?:['’][sS])?(?![\\p{L}\\p{N}])`, caseSensitive ? flags : `${flags}i`);
}

/** Replaces every banned name in a text, then tidies the spaces and punctuation a removal leaves. */
export function stripBannedNames(text: string, replacements: ReadonlyArray<BannedName>): string {
  let result = text;
  for (const banned of replacements) {
    result = result.replace(bannedNamePattern(banned, 'gu'), (match) => {
      if (!banned.replacement) return '';
      return /['’]s$/i.test(match) ? `${banned.replacement}'s` : banned.replacement;
    });
  }
  return result
    .replace(/\(\s*\)/g, '')
    // A dropped work's name leaves "from ." or "of ," behind.
    .replace(/\b(?:from|of|in)\s+(?=[,.;])/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    // A screen name brings its own article: "the Night Baker" leaves "the THE FLOURED GIANT".
    .replace(/\b(?:[Tt]he|THE|[Aa]n?) (?=THE \p{Lu})/gu, '')
    .replace(/[ \t]+([,.;:!?])/g, '$1')
    .trim();
}

/** Whether any banned name is left in a text, for the tests and a last check before a send. */
export function findBannedNames(text: string, replacements: ReadonlyArray<BannedName>): string[] {
  return replacements.filter((banned) => bannedNamePattern(banned, 'u').test(text)).map(({ name }) => name);
}

/**
 * What the brief's writer is told of the film. The person's pictures are attached only when the
 * film is made from them: the writer leaves out what an attached frame shows, and a film made
 * without it needs that in words.
 */
export function animeStudioEnhancerContext(
  input: Pick<AnimeStudioWriteInput, 'durationSeconds' | 'quality' | 'givenFrameUrl' | 'givenEndFrameUrl'>,
  hasFrame: boolean,
  aspectRatio: string = ANIME_STUDIO_ASPECT_RATIO,
): EnhancerContext {
  const pictures = hasFrame ? givenPictures(input) : [];
  return {
    modelId: ANIME_STUDIO_VIDEO_MODEL_ID,
    aspectRatio,
    resolution: input.quality,
    duration: input.durationSeconds,
    sound: true,
    hasStartImage: hasFrame,
    ...(pictures.length > 1 ? { hasEndImage: true } : {}),
    ...(pictures.length > 0 ? { frameImageUrls: pictures } : {}),
  };
}

/** What one template asks of the writers; the rest of a write is the same for all of them. */
export type StudioSceneAsk = Readonly<{
  /** The casting ask's instructions. Its answer is held to `ANIME_STUDIO_CASTING_SCHEMA`. */
  castingPrompt: string;
  /** What the person gave, in words, as the casting ask is sent it. */
  request: string;
  /** The pictures the casting ask is shown, in the order its instructions speak of them. */
  pictures: readonly string[];
  /** The template's shapes, the usual one first. */
  aspectRatios: StudioRecipe['aspectRatios'];
  /**
   * What the template asks for before the scene, as further properties of the answer's schema. One
   * that decides what the rest may be needs a name that sorts before `cast`: every answer kept from
   * the real writers (2026-12-23) was filled in the order of its fields' names, not the schema's.
   */
  fields?: Readonly<Record<string, unknown>>;
  /**
   * Reads the whole answer before a scene is made of it. What it returns is stored with the scene;
   * an `aspectRatio` among it is the shape the first write picked, which the run then keeps, and
   * `withoutPictures` leaves the person's pictures out of all that is made: a picture of somebody
   * real who is not to be shown as themselves needs it, and the frame prompt of that same answer
   * must then stand on words alone. It turns the pictures down altogether by
   * throwing `StudioPicturesRefusedError`. A rewrite is read too, after its first write was paid for:
   * throw there only for what must never be made, and answer again any note that is to be kept. A
   * rewrite that first calls the pictures `photographed` after a model refused them, or no longer
   * does, ends the run.
   */
  read?: (answer: Readonly<Record<string, unknown>>) => Readonly<
    Pick<AnimeStudioScene, 'aspectRatio' | 'photographed' | 'withoutPictures'> & Record<string, unknown>
  >;
  /**
   * How many scenes the clip is cut into, where that is more than one. The answer then gives each in
   * a field of its own (`scene01`, `scene02`) in place of `scene`, and one that leaves a scene out is
   * asked for again. Asked for seven scenes in one text, a real model wrote one (2026-12-23), and the
   * brief filmed that moment from seven angles.
   */
  scenes?: number;
  /** The film always opens on a frame drawn for it: a first write that brings none is asked again. */
  alwaysDraws?: boolean;
  /** How the template is filmed ("one take, no cuts"), told to the brief's writer under the scene. */
  direction?: string;
  /** The title of a scene whose writer gave none that can be kept. */
  fallbackTitle: string;
}>;

/**
 * The fields an answer gives its scenes in: one each, or `scene` alone for a clip of one. Numbered
 * in two digits, so that sorted by name the tenth is still written last.
 */
export function sceneFields({ scenes = 1 }: Pick<StudioSceneAsk, 'scenes'>): string[] {
  return scenes > 1 ? Array.from({ length: scenes }, (_, index) => `scene${String(index + 1).padStart(2, '0')}`) : ['scene'];
}

/** The answer's schema with a template's own fields first, so the scene is written after them. */
function castingSchema({ fields = {}, scenes }: Pick<StudioSceneAsk, 'fields' | 'scenes'>): Record<string, unknown> {
  const named = (field: string) => (field === 'scene' ? sceneFields({ scenes }) : [field]);
  const properties = Object.entries(ANIME_STUDIO_CASTING_SCHEMA.properties as Record<string, unknown>)
    .flatMap(([field, shape]) => named(field).map((name) => [name, shape]));
  return {
    ...ANIME_STUDIO_CASTING_SCHEMA,
    required: [...Object.keys(fields), ...(ANIME_STUDIO_CASTING_SCHEMA.required as string[]).flatMap(named)],
    properties: { ...fields, ...Object.fromEntries(properties) },
  };
}

/** The answer with its scenes in one text, a line each, throwing on one that leaves a scene out. */
function joinScenes(answer: Record<string, unknown>, ask: Pick<StudioSceneAsk, 'scenes'>): Record<string, unknown> {
  const fields = sceneFields(ask);
  if (fields.length === 1) return answer;
  const scenes = fields.map((field) => stringOr(answer[field]));
  if (scenes.some((scene) => scene.length < MIN_SCENE_LENGTH)) throw new AnimeStudioWriterError('The casting answer left a scene out.');
  return { ...answer, scene: scenes.join('\n') };
}

/**
 * A rewrite's cast with the looks they had. A member it renamed is known by the names they were
 * written from, a name two of them share telling neither. Nobody is guessed at: one it left out, or
 * renamed past knowing, is an answer to ask for again, never somebody filmed in another's clothes.
 * Somebody it adds has the look it gave them, and so has one it sees is a real person, whom the first
 * write took for a character.
 */
function withKeptLooks(cast: readonly AnimeStudioCastMember[], previous: readonly AnimeStudioCastMember[]): AnimeStudioCastMember[] {
  const plain = (name: string) => name.toLowerCase().replace(/[\s-]+/g, ' ').trim();
  const calledBy = ({ screenName, droppedScreenName }: AnimeStudioCastMember) => [screenName, droppedScreenName ?? ''].filter(Boolean).map(plain);
  const writtenFrom = ({ sourceNames, plainNames }: AnimeStudioCastMember) => [...new Set([...sourceNames, ...(plainNames ?? [])].map(plain))];
  const shared = (members: readonly AnimeStudioCastMember[]) => {
    const all = members.flatMap(writtenFrom);
    return all.filter((name, index) => all.indexOf(name) !== index);
  };
  const family = new Set([...shared(cast), ...shared(previous)]);
  const pairs = cast.flatMap((member, now) => previous.map((before, then) => {
    const names = new Set(writtenFrom(member).filter((name) => !family.has(name)));
    const called = calledBy(before).some((name) => calledBy(member).includes(name));
    return { now, then, likeness: called ? Infinity : writtenFrom(before).filter((name) => names.has(name)).length };
  }));
  // One alone in both is the same one, unless they are written from different names.
  const alone = cast.length === 1 && previous.length === 1 && [cast[0], previous[0]].some((member) => writtenFrom(member).length === 0);

  const known = new Map<number, AnimeStudioCastMember>(alone ? [[0, previous[0]]] : []);
  const found = new Set<number>(alone ? [0] : []);
  for (const { now, then, likeness } of pairs.sort((a, b) => b.likeness - a.likeness)) {
    if (likeness === 0 || known.has(now) || found.has(then)) continue;
    known.set(now, previous[then]);
    found.add(then);
  }
  const newlyReal = cast.filter((member, index) => member.realPerson && !known.has(index)).length;
  if (previous.length - found.size > newlyReal) throw new AnimeStudioWriterError('The rewrite left a character out, or under a name nobody knows.');
  return cast.map((member, index) => {
    const before = known.get(index);
    return !before || (member.realPerson && !before.realPerson) ? member : { ...member, look: before.look };
  });
}

/** Writes (or rewrites) Anime Studio's scene and its brief. */
export async function writeAnimeStudioScene(
  input: AnimeStudioWriteInput,
  dependencies: Partial<AnimeStudioWriterDependencies> = {},
): Promise<AnimeStudioScene> {
  return writeStudioScene(input, {
    castingPrompt: buildCastingSystemPrompt(input),
    request: `Idea: ${input.idea}`,
    pictures: givenPictures(input),
    aspectRatios: [ANIME_STUDIO_ASPECT_RATIO],
    fallbackTitle: 'Anime Studio scene',
  }, dependencies);
}

/**
 * Writes (or rewrites) a scene and its brief: the casting, the names taken out of all of it, the
 * frame, and the brief. Throws `AnimeStudioWriterError` when the writers could not answer in time or
 * answered something unusable; the service tries the write again on a later pass, and ends the run
 * with nothing charged when the writers stay down.
 */
export async function writeStudioScene(
  input: AnimeStudioWriteInput,
  ask: StudioSceneAsk,
  dependencies: Partial<AnimeStudioWriterDependencies> = {},
): Promise<AnimeStudioScene> {
  const { call, now } = { ...DEFAULT_DEPENDENCIES, ...dependencies };

  const castingBudget = Math.max(MIN_ASK_MS, Math.floor((input.answerBy - now()) * CASTING_SHARE));
  let casting: CastingAnswer;
  let own: ReturnType<NonNullable<StudioSceneAsk['read']>> = {};
  try {
    const answer = await call(ask.castingPrompt, ask.request, {
      responseSchema: castingSchema(ask),
      deadlineMs: castingBudget,
      ...(ask.pictures.length ? { imageUrls: [...ask.pictures] } : {}),
    });
    const record = readCastingJson(answer.enhancedPrompt);
    if (ask.read) own = ask.read(record);
    casting = castingOf(joinScenes(record, ask), ask.alwaysDraws);
    // Filmed without its frame, such a run would lose the picture it was made from, and be charged.
    if (ask.alwaysDraws && !input.rewrite && !input.givenFrameUrl && !casting.drawsFrame) {
      throw new AnimeStudioWriterError('The casting answer had no first frame.');
    }
  } catch (error) {
    throw error instanceof AnimeStudioWriterError || error instanceof StudioPicturesRefusedError
      ? error
      : new AnimeStudioWriterError('The casting ask failed.', error);
  }

  // Every earlier write's names stay banned: a rewrite whose cast drops a sourceName, or a second
  // rewrite after the first, must not let one back in.
  const previous = input.rewrite?.previous;
  const former: NamedMember[] = previous
    ? [...(previous.formerCast ?? []), ...previous.cast.map(({ sourceNames, screenName, droppedScreenName, plainNames, look }) => (
      { sourceNames, screenName, look, ...(droppedScreenName ? { droppedScreenName } : {}), ...(plainNames ? { plainNames } : {}) }))]
    : [];
  const sourceWorks = [...new Set([...casting.sourceWorks, ...(previous?.sourceWorks ?? [])])];
  // A run stored before `hideNames` may still hold a screen name that is a name.
  const run = { cast: [...casting.cast, ...former], sourceWorks };
  const formerCast = hideNames(former, run);
  const named = hideNames(casting.cast, run);
  // The first write picks the shape: a frame drawn since has it, and the film takes the frame's.
  const { aspectRatio: picked, photographed: photographedNow, withoutPictures: leftOut, ...notes } = own;
  const aspectRatio = studioAspectRatio(ask, previous ?? { aspectRatio: picked });
  const replacements = bannedNameReplacements({ cast: [...named, ...formerCast], sourceWorks });
  const scene = stripBannedNames(casting.scene, replacements);
  const title = stripBannedNames(casting.title, replacements);
  // Whatever a rewrite says of them, a flagged film is made again of the same people exactly (owner,
  // 2026-12-23): only somebody real, or a scene that was sexual, is ever told differently.
  const sameCast = input.rewrite?.refusal === 'content_filter' && leftOut !== true ? withKeptLooks(named, input.rewrite.previous.cast) : null;
  const cast = (sameCast ?? named).map((member) => ({ ...member, look: stripBannedNames(member.look, replacements) }));
  const drawn = (input.rewrite ? input.rewrite.redrawFrame : casting.drawsFrame)
    ? stripBannedNames(casting.framePrompt || input.rewrite?.previous.framePrompt || '', replacements)
    : '';
  // A frame drawn again is drawn of the same people too: anybody the rewrite described otherwise is
  // told as they are.
  const redressed = drawn && sameCast ? cast.filter((_, index) => sameCast[index].look !== named[index].look) : [];
  const framePrompt = redressed.length
    ? `${drawn}\n\nWhatever is said above, this is exactly how they look: ${redressed.map(({ screenName, look }) => `${screenName}: ${look}`).join(' ')}`
    : drawn;

  // What the first write saw in the pictures holds for the run, whatever a rewrite sees in them.
  // Pictures a frame was drawn from, and refused as a real person's, are not sent again.
  const photographed = photographedNow === true || previous?.photographed === true;
  const withoutPictures = leftOut === true || previous?.withoutPictures === true
    || (input.rewrite?.refusal === 'real_person' && input.rewrite.refusedStep === 'frame' && Boolean(input.pictureUrls?.length));

  // Pictures left out only now take with them what the film would open on: the person's own picture,
  // or the frame drawn from it. One drawn since they were left out is nobody's photo, and stays.
  const opensOnPictures = withoutPictures && previous?.withoutPictures !== true
    && (input.rewrite ? input.runHasFrame === true && !input.rewrite.redrawFrame : Boolean(input.givenFrameUrl));

  // A frame is attached whenever the film starts from one: the person's, or the one drawn first;
  // never once a rewrite has dropped it.
  const withoutFrame = input.rewrite?.filmWithoutFrame === true || previous?.filmWithoutFrame === true || opensOnPictures;
  // A rewrite draws a frame only when the frame itself was refused, and otherwise films from the
  // run's own frame, or the person's, whatever the new casting says (PR 1135's re-check).
  const drawsOwnFrame = !withoutFrame && !input.givenFrameUrl
    && (input.rewrite ? input.rewrite.redrawFrame : casting.drawsFrame);
  const hasFrame = !withoutFrame && (input.rewrite
    ? input.runHasFrame ?? (Boolean(input.givenFrameUrl) || casting.drawsFrame)
    : Boolean(input.givenFrameUrl) || casting.drawsFrame);
  const context = animeStudioEnhancerContext(input, hasFrame, aspectRatio);
  const sceneForBrief = [
    scene,
    cast.length ? `Cast: ${cast.map((member) => `${member.screenName}: ${member.look}`).join(' ')}` : '',
    stripBannedNames(ask.direction ?? '', replacements),
  ].filter(Boolean).join('\n\n');

  let brief: string;
  try {
    const systemPrompt = buildEnhancerSystemPrompt('video', ANIME_STUDIO_VIDEO_MODEL_ID, context, sceneForBrief);
    const responseSchema = getPlannerResponseSchema(ANIME_STUDIO_VIDEO_MODEL_ID);
    const answer = await call(systemPrompt, sceneForBrief, {
      deadlineMs: Math.max(MIN_ASK_MS, input.answerBy - now()),
      ...(responseSchema ? { responseSchema } : {}),
      ...(context.frameImageUrls ? { imageUrls: context.frameImageUrls } : {}),
    });
    const artifacts = buildPromptEnhancementArtifacts('video', ANIME_STUDIO_VIDEO_MODEL_ID, answer.enhancedPrompt, context, sceneForBrief);
    brief = applyPromptEnhancementSafeguardsWithMetadata(sceneForBrief, artifacts.compiledPrompt, context, ANIME_STUDIO_VIDEO_MODEL_ID).enhancedPrompt;
  } catch (error) {
    throw new AnimeStudioWriterError('The brief ask failed.', error);
  }
  brief = stripBannedNames(brief, replacements);
  if (!brief.trim()) throw new AnimeStudioWriterError('The brief came back empty.');

  return {
    ...notes,
    title: title || ask.fallbackTitle,
    cast,
    sourceWorks,
    scene,
    drawsFrame: drawsOwnFrame,
    framePrompt,
    brief,
    ...(formerCast.length ? { formerCast } : {}),
    ...(withoutFrame ? { filmWithoutFrame: true } : {}),
    ...(photographed ? { photographed: true } : {}),
    ...(withoutPictures ? { withoutPictures: true } : {}),
    ...(ask.aspectRatios.length > 1 || aspectRatio !== ANIME_STUDIO_ASPECT_RATIO ? { aspectRatio } : {}),
  };
}
