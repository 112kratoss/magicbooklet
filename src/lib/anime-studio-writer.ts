import 'server-only';

/**
 * Anime Studio's writer: the person's idea in, the scene, the first frame's prompt and the Kling
 * 4.5 Preview brief out (docs/plans/anime-studio-plan-2026-12-21.md).
 *
 * Anime Studio itself has one writer, who hands over a finished script (`anime-studio-director.ts`).
 * A template without one is written in two asks of the Enhance writers (Gemini 3.6 Flash, GPT 6.1
 * Terra as the hedge):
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

import { extractPromptHandles, removePromptHandle } from '@/lib/image-elements';
import {
  buildEnhancerSystemPrompt,
  buildPromptEnhancementArtifacts,
  applyPromptEnhancementSafeguardsWithMetadata,
  callAdvancedPromptEnhancer,
  callPromptEnhancer,
  getPlannerResponseSchema,
  type EnhancerContext,
} from '@/lib/prompt-enhancer';
import {
  ANIME_STUDIO_DIRECTOR,
  compileScript,
  DIRECTOR_ANSWER_TOKENS,
  DIRECTOR_EFFORT,
  DIRECTOR_ONCE_MORE_ROOM_MS,
  DIRECTOR_SCHEMA,
  directorPrompt,
  EDIT_RULES,
  FILM_PROMPT_LIMIT,
  readScript,
  scriptAsAnswer,
  scriptLines,
  SECOND_DIRECTOR_BEFORE_MS,
  SETTLE_FOR_SECOND_BEFORE_MS,
  storyOf,
  withKept,
  type AnimeStudioScript,
  type DirectorPictures,
} from '@/lib/anime-studio-director';
import type { AnimeStudioRewrite } from '@/lib/anime-studio-run-machine';
import type { RememberedFilm } from '@/lib/film-refusal-memory';
import { StudioPicturesRefusedError, studioAspectRatio, type StudioRecipe } from '@/lib/studio-recipe';
import { askStrong } from '@/lib/strong-writer';
import { fileRules, filesForDirector, heldToFiles, lookUpCharacters, sceneOfCharacters, type CharacterFile } from '@/lib/anime-studio-characters';
import { scriptProgress } from '@/lib/studio-run-updates';
import { readTypedPrompt, rewordTypedPrompt, sceneAsTyped, type TypedChange } from '@/lib/anime-studio-as-typed';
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

/** Something said out loud in the film. Its words go to the voice alone, never into the picture's text. */
export type AnimeStudioLine = Readonly<{
  /** The screen name of who says it. */
  speaker: string;
  /** Exactly what is said, in the script of its language: Japanese in kana. */
  words: string;
  /** The same in English, for whoever reads the scene. Never said. */
  meaning: string;
  delivery: string;
  /** The moment of the scene it is said in. */
  moment: string;
}>;

/** What keeps a character's names out of the texts, and their look, which tells a name from a word. */
type NamedMember = Pick<AnimeStudioCastMember, 'sourceNames' | 'screenName' | 'droppedScreenName' | 'plainNames'> & Partial<Pick<AnimeStudioCastMember, 'look'>>;

/** One picture a scene is drawn before it is filmed: a character's sheet, or a place with nobody in it. */
export type StudioDrawing = Readonly<{
  /** The name it goes to the film model under, "@sheet_1". */
  handle: string;
  /** Who draws it, by the recipe's name for its kind (`StudioRecipe.drawings`). */
  kind: string;
  /** What it is called where the film's pictures are listed: "Character sheet, THE HERON". */
  label: string;
  /** What the person reads of it as it is drawn, after "Drawing": "the character sheet of THE HERON". */
  told: string;
  prompt: string;
  /**
   * Drawn from a drawing of this same run, which is then its first picture, before the person's own: the first of
   * these, by handle, that was made. It is left out when none was. They stand before it in the scene's list.
   */
  from?: readonly string[];
  /** The one the film is about: with the tick box off, no film is made without it (`MOST_LEAD_REFUSALS`). */
  isLead?: true;
  /** No film is made without it when it breaks for good: somebody of the film, who would then be filmed as nobody drew them. */
  isNeeded?: true;
  /** Drawn from its words alone, with none of the person's pictures: somebody real, who is not drawn as they are. */
  alone?: true;
}>;

export type AnimeStudioScene = Readonly<{
  title: string;
  cast: readonly AnimeStudioCastMember[];
  /** Franchise, team and work names the idea brought in. Never sent to a model. */
  sourceWorks: readonly string[];
  scene: string;
  /** The script it is filmed from, in a template with one writer, and what is said in it. */
  script?: AnimeStudioScript;
  lines?: readonly AnimeStudioLine[];
  /**
   * It is the person's own prompt, sent as they typed it but for these words of it, which the film
   * model turned down (`anime-studio-as-typed.ts`).
   */
  asTyped?: Readonly<{ changes: readonly TypedChange[] }>;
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
  /** What was looked up of its characters before it was written (`anime-studio-characters.ts`). It holds their names. */
  characters?: readonly CharacterFile[];
  /** The pictures drawn before it is filmed, in order, in a template that draws some (`StudioRecipe.drawings`). */
  drawings?: readonly StudioDrawing[];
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
  /** The look the person chose, in a template with several (`StudioRecipe.looks`). */
  look?: string;
  /** The language the person chose for what is said, in a template with several (`StudioRecipe.languages`); null for none. */
  language?: string | null;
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
  /** Tells the person how far the write is (`studio-run-updates.ts`): never a name, and nothing of the brief. */
  tell?: (words: string) => void;
}>;

export type AnimeStudioWriterDependencies = Readonly<{
  call: typeof callPromptEnhancer;
  /** Asks the one strong writer of a template that has one. */
  direct: typeof callAdvancedPromptEnhancer;
  now: () => number;
}>;

const DEFAULT_DEPENDENCIES: AnimeStudioWriterDependencies = {
  call: callPromptEnhancer,
  direct: callAdvancedPromptEnhancer,
  now: () => Date.now(),
};

/**
 * The most of the time left that the casting ask may take; the brief gets the rest, whatever it is.
 * A plan of 20,000 characters took it 27 to 53 seconds and its brief 29 to 36 (2026-12-27), of 145.
 */
const CASTING_SHARE = 0.55;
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
      ? [rewrite.previous.script
          // Its script is edited, shot by shot (`EDIT_RULES`), and is not staged anew.
          ? '- It was turned down twice. Go one step further in the words alone: whatever is still violent, and whatever could still be known from a show, is told in other words. The shots, their order, their times and their cameras stay.'
          : '- This is the second rewrite: stage the same action another way, from other angles and with other words for every blow.']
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

type CastingAnswer = Omit<AnimeStudioScene, 'brief' | 'lines'>;

/** A title of at most 60 characters, never cut inside one: half an emoji cannot be stored. */
export function cutTitle(title: unknown): string {
  return [...stringOr(title)].slice(0, 60).join('').trim();
}

function stringOr(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : fallback;
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => stringOr(item)).filter((item) => item.length > 0);
}

/** A writer's answer as an object, throwing on one that is none. */
export function readCastingJson(text: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''));
  } catch (error) {
    try {
      // Some put a sentence before the object, or after it.
      parsed = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
    } catch {
      throw new AnimeStudioWriterError('The casting answer was not JSON.', error);
    }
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
    title: cutTitle(record.title),
    cast: readCast(record.cast),
    sourceWorks: stringList(record.sourceWorks),
    scene,
    // A frame with no prompt cannot be drawn: the run films without one.
    drawsFrame: drawsFrame && framePrompt.length > 0,
    framePrompt,
  };
}

/** Scripts that put no space, or a particle, straight after a name: "ルフィが", "나루토가". */
const RUNS_ON = '\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}ー\\p{Script=Hangul}\\p{Script=Thai}';
/** A letter or a digit of any other script, whose words stand apart. */
const APART = `(?![${RUNS_ON}])[\\p{L}\\p{N}]`;
const [IN_KATAKANA, IN_HANGUL, IN_RUNS_ON] = ['[\\p{Script=Katakana}ー]', '\\p{Script=Hangul}', `[${RUNS_ON}]`].map((letters) => new RegExp(`^${letters}$`, 'u'));

/**
 * A pattern for `words` as they stand alone, held to what may not be beside them: "Ace" is never found in
 * "face", nor ゴン in ドラゴン, while ルフィ is in "ルフィが" and "ルフィーー！". `body` is how they may be spelled.
 */
export function standingApart(words: string, body: string): string {
  const letters = [...words];
  const [first, last] = [letters[0] ?? '', letters.at(-1) ?? ''];
  const before = IN_KATAKANA.test(first) ? '[\\p{Script=Katakana}ー]' : IN_HANGUL.test(first) ? '\\p{Script=Hangul}' : IN_RUNS_ON.test(first) ? '' : APART;
  const after = IN_KATAKANA.test(last) ? 'ー*\\p{Script=Katakana}' : IN_RUNS_ON.test(last) ? '' : APART;
  return `${before && `(?<!${before})`}${body}${after && `(?!${after})`}`;
}

const HIRAGANA_NAME = /^\p{Script=Hiragana}{2}$/u;
const HANGUL_NAME = /^\p{Script=Hangul}{2}$/u;
/** What follows a name of two letters: いの is somebody in "いのが" and "いのちゃん", and nobody in いのち. */
const HIRAGANA_PARTICLE = '[がをはにのともへでや]';
const HANGUL_PARTICLE = '(?:이|가|은|는|을|를|의|와|과|도|에|야|아|님|씨|랑|로|만|에게|한테|부터|까지|처럼)';

/** `standingApart` for a name. One of two letters is half of many words, so it takes what a name takes and no other letter. */
function nameApart(name: string, body: string): string {
  if (HANGUL_NAME.test(name)) return `(?<!\\p{Script=Hangul})${body}(?=${HANGUL_PARTICLE}{0,2}(?!\\p{Script=Hangul}))`;
  if (HIRAGANA_NAME.test(name)) {
    return `(?<=^|\\P{Script=Hiragana}|${HIRAGANA_PARTICLE})${body}(?=$|\\P{Script=Hiragana}|${HIRAGANA_PARTICLE}|さん|ちゃん|くん|さま|たち)`;
  }
  return standingApart(name, body);
}

/** The least a name is known by: shorter, it would be found in ordinary words. */
export function isNameLong(name: string): boolean {
  const letters = [...name.trim()];
  return letters.length >= (letters.some((letter) => IN_RUNS_ON.test(letter)) ? 2 : 3);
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
 * "Luffy". Names under three letters are left alone (`isNameLong`): they would match inside ordinary words.
 *
 * Names are banned whole, never word by word: "One Punch Man" split into its words would ban
 * "punch" in every fight (PR 1135's review). The casting ask lists each alias on its own instead
 * ("Saitama", "Luffy"). A one-word name is matched as written, capitalised or in capitals, so a
 * character called "Light" never takes the word "light" out of a brief. A name of several words
 * is matched in any case, so a franchise's name never slips through in lower case, unless a look of
 * the cast says it in small letters: "a straw hat" is what a pirate wears, and with "Straw Hat"
 * listed he was filmed with himself strapped behind his neck (2026-12-27). An article
 * does not make a name several words: "The Kid" goes, "the kid" stays. A screen name
 * that was dropped is matched only as it stood, in capitals: THE STORM is a name, the storm is not.
 * A plain word is matched only as a name is spelled: "Giant Crab", never "a giant crab".
 */
export function bannedNameReplacements(
  answer: Readonly<{ cast: readonly NamedMember[]; sourceWorks: readonly string[] }>,
): BannedName[] {
  const replacements = new Map<string, BannedName>();
  const looks = answer.cast.map(({ look }) => look ?? '');
  const isWorn = (name: string) => name !== name.toLowerCase()
    && looks.some((look) => new RegExp(standingAlone(name.toLowerCase()), 'u').test(look));
  const add = (name: string, replacement: string, exact = false) => {
    const trimmed = name.trim();
    if (!isNameLong(trimmed)) return;
    // Only a character's own name may be a thing they wear: a show's is one in any look.
    const caseSensitive = exact || !/\s/.test(trimmed.replace(ARTICLE, '')) || (replacement !== '' && isWorn(trimmed));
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

export function bannedNamePattern({ name, caseSensitive, exact }: Pick<BannedName, 'name' | 'caseSensitive' | 'exact'>, flags: string): RegExp {
  // A one-word name is matched as written, capitalised ("luffy" listed, "Luffy" written) or in
  // capitals, never in lower case unless it was listed so. Its article does not make it two:
  // "The Kid" and "the Kid" are a name, "the kid" is a kid.
  const article = exact ? '' : ARTICLE.exec(name)?.[0].trim() ?? '';
  const word = article ? name.replace(ARTICLE, '') : name;
  const body = caseSensitive
    ? `${article && `${anyOf(spellings(article.toLowerCase()))} `}${anyOf(exact ? [name] : spellings(word))}`
    : escapeRegExp(name);
  return new RegExp(nameApart(name, `${body}(?:['’][sS])?`), caseSensitive ? flags : `${flags}i`);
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
    .replace(/\b(?:from|of|in)\s+(?=[,.;](?!\d))/gi, '')
    .replace(/[ \t]{2,}/g, ' ')
    // A screen name brings its own article: "the Night Baker" leaves "the THE FLOURED GIANT".
    .replace(/\b(?:[Tt]he|THE|[Aa]n?) (?=THE \p{Lu})/gu, '')
    .replace(/[ \t]+([,.;:!?])(?!\d)/g, '$1')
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

/**
 * The brief's plan without a map of the start frame's panels. A frame the run draws is one picture,
 * and a writer told what is on it once called it a sheet of four: the film would have held it still
 * for its first second and never shown it again (2026-12-27).
 */
function withoutSheetPanels(plan: string): string {
  try {
    const parsed: unknown = JSON.parse(plan);
    if (!parsed || typeof parsed !== 'object' || !('sheetPanels' in parsed)) return plan;
    return JSON.stringify({ ...parsed, sheetPanels: [] });
  } catch {
    return plan;
  }
}

/** An "@name" out of the idea is read as a picture the run does not have, and a start with one is refused. */
function withoutHandles(text: string): string {
  return extractPromptHandles(text).reduce((rest, handle) => removePromptHandle(rest, handle), text);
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
  /**
   * Asks for a finished script in place of the scene (`DIRECTOR_SCHEMA`), within this many ms. The brief is
   * then put together from it in code, and no second writer is asked.
   */
  script?: (deadlineMs: number) => Promise<string>;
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

/** A script's answer in the fields a casting answer has, so that one road leads from either to a scene. */
function castingOfScript(answer: Record<string, unknown>): Record<string, unknown> {
  const script = readScript(answer, (words) => words);
  if (!script) throw new AnimeStudioWriterError('The script had no shots to film.');
  return {
    title: answer.step7Title,
    cast: answer.step2Cast,
    sourceWorks: answer.step2SourceWorks,
    scene: storyOf(script),
    framePrompt: answer.step6FramePrompt,
  };
}

/** What the director is told, and after a refusal whoever edits the refused script. */
export function animeStudioInstructions(
  input: Pick<AnimeStudioWriteInput, 'durationSeconds' | 'givenFrameUrl' | 'givenEndFrameUrl' | 'ideaRefused' | 'rewrite'>,
): string {
  const pictures = givenPictures(input).length as DirectorPictures;
  const instructions = directorPrompt({ durationSeconds: input.durationSeconds, pictures, ideaRefused: input.ideaRefused }, {
    // It asks for more of a look than the studio's one sentence: what a changed form keeps.
    names: CAST_RULES.filter((rule) => !rule.startsWith('- look: ')),
    sourceWorks: SOURCE_WORKS_RULE,
    nothingSexual: NO_SEXUAL_CONTENT_RULE,
  });
  if (!input.rewrite) return instructions;
  const wordsAlone = pictures === 2
    ? '- The film is made from words alone this time, without the pictures: put the place and the opening the first one shows, and the ending the second one shows, into the script.'
    : pictures === 1
      ? '- The film is made from words alone this time, without the picture: put the place and the opening it shows into the script.'
      : null;
  return [instructions, '', ...rewriteRules(input.rewrite, wordsAlone), ...(input.rewrite.previous.script ? ['', 'And of the script:', ...EDIT_RULES] : [])].join('\n');
}

/** The film of a prompt that is one already, sent as it was typed; null for an idea, which is written. */
async function filmedAsTyped(input: AnimeStudioWriteInput, asks: AnimeStudioWriterDependencies): Promise<AnimeStudioScene | null> {
  const typed = await readTypedPrompt(input, asks);
  if (typed.kind === 'whole') return sceneAsTyped(input.idea, typed.title);
  if (typed.kind === 'otherLength') {
    input.tell?.(`Your prompt is a film of ${typed.seconds} seconds and this clip is ${input.durationSeconds}. We are fitting it.`);
  }
  return null;
}

/**
 * Anime Studio's write, in its two parts: the characters are looked up, and the film is written from what was
 * found. Each part has a server call of its own (`StudioRecipe.writesInCallsOfItsOwn`), so the look-up takes
 * nothing of the script's time.
 */
export async function writeAnimeStudioFilm(
  input: AnimeStudioWriteInput,
  dependencies: Partial<AnimeStudioWriterDependencies> = {},
): Promise<AnimeStudioScene> {
  const asks = { ...DEFAULT_DEPENDENCIES, ...dependencies };
  if (!input.rewrite && !input.begun) {
    const whole = await filmedAsTyped(input, asks);
    if (whole) return whole;
    input.tell?.('Looking up the characters: how they look, what they carry and how they fight.');
    return sceneOfCharacters(await lookUpCharacters({ idea: input.idea, deadlineMs: input.answerBy - asks.now() }, asks));
  }
  const scene = await writeAnimeStudioScene(input, dependencies);
  const characters = input.rewrite ? input.rewrite.previous.characters : input.begun?.characters;
  return characters?.length ? { ...scene, characters } : scene;
}

/**
 * Writes Anime Studio's film, or edits it after a refusal. A strong writer makes it up and is waited for as
 * long as the pass lasts; an edit is a small thing, and the everyday writers do it.
 */
export async function writeAnimeStudioScene(
  input: AnimeStudioWriteInput,
  dependencies: Partial<AnimeStudioWriterDependencies> = {},
): Promise<AnimeStudioScene> {
  const asks = { ...DEFAULT_DEPENDENCIES, ...dependencies };
  const { call, direct } = asks;
  const { rewrite } = input;
  // Refused for what it is, a prompt keeps all of itself but the words that have to go. One that reads as
  // sexual, or shows somebody real, is a writer's to tell another way.
  if (rewrite?.previous.asTyped && rewrite.refusal === 'content_filter') {
    const reworded = await rewordTypedPrompt({ ...input, rewrite }, asks);
    if (reworded) return reworded;
  }
  if (!rewrite) {
    const whole = input.begun ? null : await filmedAsTyped(input, asks);
    if (whole) return whole;
    input.tell?.('Writing the story, the shots and the lines. This takes a few minutes.');
  }
  const pictures = givenPictures(input);
  const files = rewrite ? [] : input.begun?.characters ?? [];
  const instructions = [animeStudioInstructions(input), ...(files.length ? ['', ...fileRules(pictures.length > 0)] : [])].join('\n');
  const previous = rewrite?.previous;
  const request = [
    `The idea, in the person's own words:\n${input.idea}`,
    files.length ? `The character files, as JSON:\n${filesForDirector(files)}` : '',
    previous?.script ? `The refused script, as JSON:\n${JSON.stringify(scriptAsAnswer(previous.script, previous))}` : '',
  ].filter(Boolean).join('\n\n');
  return writeStudioScene(input, {
    castingPrompt: instructions,
    request,
    pictures,
    aspectRatios: [ANIME_STUDIO_ASPECT_RATIO],
    fallbackTitle: 'Anime Studio scene',
    alwaysDraws: true,
    script: async (deadlineMs) => {
      const options = { responseSchema: DIRECTOR_SCHEMA, ...(pictures.length ? { imageUrls: pictures } : {}) };
      if (input.rewrite) return (await call(instructions, request, { ...options, deadlineMs })).enhancedPrompt;
      return askStrong({
        model: ANIME_STUDIO_DIRECTOR,
        system: instructions,
        user: request,
        ...options,
        deadlineMs,
        secondAfterMs: Math.max(deadlineMs / 2, deadlineMs - SECOND_DIRECTOR_BEFORE_MS),
        settleAfterMs: deadlineMs - SETTLE_FOR_SECOND_BEFORE_MS,
        onceMoreRoomMs: DIRECTOR_ONCE_MORE_ROOM_MS,
        event: 'anime_studio_script_by_second_writer',
        strongly: { answerTokens: DIRECTOR_ANSWER_TOKENS, effort: DIRECTOR_EFFORT, ...(input.tell ? { onText: scriptProgress(input.tell) } : {}) },
        // An answer that is no script is no answer: it is asked for again, of whoever is next.
        parse: (answer) => {
          const written = readCastingJson(answer);
          const { drawsFrame } = castingOf(castingOfScript(written), true);
          if (!drawsFrame && !input.givenFrameUrl) throw new AnimeStudioWriterError('The casting answer had no first frame.');
          return files.length ? JSON.stringify(heldToFiles(written, files, pictures.length > 0, input.idea)) : answer;
        },
      }, { call, read: direct });
    },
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
  let record: Record<string, unknown>;
  try {
    const answer = ask.script
      ? await ask.script(Math.max(MIN_ASK_MS, input.answerBy - now()))
      : (await call(ask.castingPrompt, ask.request, {
        responseSchema: castingSchema(ask),
        deadlineMs: castingBudget,
        ...(ask.pictures.length ? { imageUrls: [...ask.pictures] } : {}),
      })).enhancedPrompt;
    record = readCastingJson(answer);
    if (ask.read) own = ask.read(record);
    casting = castingOf(ask.script ? castingOfScript(record) : joinScenes(record, ask), ask.alwaysDraws);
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
  const answered = ask.script ? readScript(record, (words) => stripBannedNames(words, replacements)) : null;
  // One that read as sexual is not given back the line its editor took out.
  const script = answered && previous?.script ? withKept(answered, previous.script, input.rewrite?.refusal === 'content_filter') : answered;
  // A line that calls somebody by name is left out whole: without the name it may be half a sentence.
  // So is one that joins a name to a word ("ルフィパンチ！"), where a name of three letters is no chance.
  const joined = [...named, ...formerCast].flatMap(({ sourceNames }) => sourceNames).filter((name) => /^[\p{Script=Katakana}ー]{3,}$/u.test(name));
  const lines = (script ? scriptLines(script) : [])
    .filter(({ words }) => findBannedNames(words, replacements).length === 0 && !joined.some((name) => words.includes(name)));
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
  const framePrompt = withoutHandles(redressed.length
    ? `${drawn}\n\nWhatever is said above, this is exactly how they look: ${redressed.map(({ screenName, look }) => `${screenName}: ${look}`).join(' ')}`
    : drawn);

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
  // The frame the film starts from is the run's own: drawn next, or kept from before a rewrite.
  const filmsOwnFrame = hasFrame && !input.givenFrameUrl;
  const ownFrame = framePrompt || stripBannedNames(previous?.framePrompt ?? '', replacements);
  const context = animeStudioEnhancerContext(input, hasFrame, aspectRatio);
  const sceneForBrief = [
    scene,
    cast.length ? `Cast: ${cast.map((member) => `${member.screenName}: ${member.look}`).join(' ')}` : '',
    // The writer is never shown a frame the run draws, and must not guess what is on it. Quoted words of its
    // prompt would be read as a text to show.
    filmsOwnFrame && ownFrame ? `The start frame is one whole picture, not a sheet of several, and the first shot goes on from it at once. It shows: ${ownFrame.replace(/["“”]/g, '')}` : '',
    stripBannedNames(ask.direction ?? '', replacements),
  ].filter(Boolean).join('\n\n');

  const askForBrief = async (): Promise<string> => {
    try {
      const systemPrompt = buildEnhancerSystemPrompt('video', ANIME_STUDIO_VIDEO_MODEL_ID, context, sceneForBrief);
      const responseSchema = getPlannerResponseSchema(ANIME_STUDIO_VIDEO_MODEL_ID);
      const answer = await call(systemPrompt, sceneForBrief, {
        deadlineMs: Math.max(MIN_ASK_MS, input.answerBy - now()),
        ...(responseSchema ? { responseSchema } : {}),
        ...(context.frameImageUrls ? { imageUrls: context.frameImageUrls } : {}),
      });
      const plan = filmsOwnFrame ? withoutSheetPanels(answer.enhancedPrompt) : answer.enhancedPrompt;
      const artifacts = buildPromptEnhancementArtifacts('video', ANIME_STUDIO_VIDEO_MODEL_ID, plan, context, sceneForBrief);
      return applyPromptEnhancementSafeguardsWithMetadata(sceneForBrief, artifacts.compiledPrompt, context, ANIME_STUDIO_VIDEO_MODEL_ID).enhancedPrompt;
    } catch (error) {
      throw new AnimeStudioWriterError('The brief ask failed.', error);
    }
  };
  if (!script) input.tell?.('The characters and the place are set. Planning the shots.');
  const written = script ? compileScript(script, { durationSeconds: input.durationSeconds, cast, lines, opensOnPicture: hasFrame && Boolean(input.givenFrameUrl) }) : await askForBrief();
  const brief = withoutHandles(stripBannedNames(written, replacements));
  if (!brief.trim()) throw new AnimeStudioWriterError('The brief came back empty.');
  // Found out only once the film is sent, it would end a run whose frame was drawn and charged.
  if (brief.length > FILM_PROMPT_LIMIT) throw new AnimeStudioWriterError('The brief is longer than the film model takes.');

  return {
    ...notes,
    title: title || ask.fallbackTitle,
    cast,
    sourceWorks,
    scene,
    ...(script ? { script, lines } : {}),
    drawsFrame: drawsOwnFrame,
    // Of a frame that is kept as well: the next rewrite is told what it shows.
    framePrompt: filmsOwnFrame ? ownFrame : framePrompt,
    brief,
    ...(formerCast.length ? { formerCast } : {}),
    ...(withoutFrame ? { filmWithoutFrame: true } : {}),
    ...(photographed ? { photographed: true } : {}),
    ...(withoutPictures ? { withoutPictures: true } : {}),
    ...(ask.aspectRatios.length > 1 || aspectRatio !== ANIME_STUDIO_ASPECT_RATIO ? { aspectRatio } : {}),
  };
}
