/**
 * A studio recipe: everything one template says that another does not. Anime Studio's engine
 * (`anime-studio-run-service.ts`) makes every template's run the same way: it writes a scene, draws
 * a first frame when one is needed, films it, and after a refusal writes and films again. What is a
 * template's own it reads from the run's recipe, found by the name in the run's `template` column.
 *
 * To add a template: its recipe in a file of its own (`studio-recipe-<id>.ts`) and a line in
 * `studio-recipes.ts`; the words its screens say in a policy module of its own beside
 * `ugc-mobile/lib/anime-studio-policy/`; and on each side its own box on the shared page and a line
 * in the list of cards. Those are `useStudioRun.ts`, `StudioTemplatePage.tsx` and
 * `studio-template-cards.ts` in `src/components/templates/`, and in `ugc-mobile/`
 * `lib/use-studio-run.ts`, `components/studio-template-screen.tsx` and
 * `components/studio-template-cards.tsx`. The runs table takes a new template without a migration.
 */

import type { PictureLimits } from '@/lib/picture-size';
import type { AnimeStudioScene, AnimeStudioWriteInput } from '@/lib/anime-studio-writer';
import type { StudioFilmCheck, StudioFilmCheckInput } from '@/lib/studio-film-check';
import type { StudioScriptTold } from '@/lib/studio-run-updates';
import {
  ANIME_STUDIO_FAILURE_WORDS,
  REFUSED_UNEDITED_WORDS,
  type AnimeStudioFailureReason,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

/** How long the cron's pass over the studio's due runs may take: one write, and what is quick beside it. */
export const STUDIO_CRON_PASS_MS = 200_000;

/** Who draws one kind of picture; its own shape, where it is not the film's. */
export type StudioDrawingModel = Readonly<{ modelId: string; resolution?: string; aspectRatio?: string }>;

export type StudioRecipe = Readonly<{
  /** The template's name in requests, in its page's address and in a run's row: words joined by hyphens. */
  id: string;
  /** The template's name as a person reads it, in the lines that ask for a sign-in or say it is paused. */
  name: string;
  /**
   * What the person may give. A start needs the idea where it is required and the fewest pictures
   * named here, and never goes ahead with neither an idea nor a picture.
   */
  takes: Readonly<{
    idea: 'required' | 'optional';
    /** Their own first and last frames, which the film is made from as they are. */
    frames: boolean;
    /** Pictures to write the scene and draw its first frame from, in order; at most 0 for none. */
    pictures: Readonly<{ min: number; max: number }>;
  }>;
  /**
   * The model that draws the film's first frame, given the person's pictures as its references.
   * Null for a template that draws none: its film opens on the person's first picture as it is, or
   * is made from all of them (`film.fromPictures`).
   */
  frame: Readonly<{ modelId: string; resolution?: string }> | null;
  /**
   * Pictures drawn before the film and given to it ahead of the person's own (`film.fromPictures`), in place of a
   * first frame: its writer plans them (`AnimeStudioScene.drawings`), and the engine draws them one after another,
   * each a creation of the person's. One the image model refuses twice, or that breaks three times, is left out.
   */
  drawings?: Readonly<{
    kinds: Readonly<Record<string, StudioDrawingModel>>;
    /** The dearest set one run may draw, by kind: what the price shown holds, and the most that is drawn. */
    most: readonly string[];
  }>;
  /** After the image model refuses the frame twice, film from words alone rather than draw it a third time. */
  filmsWithoutRefusedFrame?: boolean;
  film: Readonly<{
    modelId: string;
    /** What the model is told beside the shape, the size and the length: whether it makes sound, say. */
    settings?: Readonly<Record<string, string | boolean>>;
    /**
     * The person's pictures go to the film model itself, as its reference pictures, and no start frame does: the
     * models that take both refuse them together. Its writer names them by `handle`, a picture's place from 1.
     * The pictures the run drew (`drawings`) go before them, under the names the scene gives them.
     */
    fromPictures?: Readonly<{
      handle: (place: number) => string;
      label: (place: number) => string;
      /** What the film's model takes of a picture: one it would turn down ends no run that has been paid for. */
      limits?: PictureLimits;
    }>;
    /**
     * The prompt the film is made from, told which of the scene's drawings go with it, by handle: one that was left
     * out must not be named in it. The scene's own `brief` where this is not given.
     */
    brief?: (scene: AnimeStudioScene, drawn: readonly string[]) => string;
  }>;
  /** The looks a person may choose from, by the names the run is asked for with; the first is a run's that names none. */
  looks?: readonly [string, ...string[]];
  /**
   * The languages a person may have its characters speak. A run that names none of them has none: its client is from
   * before the choice, and its writer goes by the pictures and the note, as it did.
   */
  languages?: readonly string[];
  /** Its writer keeps a face the film model refuses out of the film, and is told what was refused lately (`AnimeStudioWriteInput.filmTries`). */
  keepsRefusedFacesAway?: boolean;
  /** The shapes its clips are made in, the usual one first; a scene may name another (`AnimeStudioScene.aspectRatio`). */
  aspectRatios: readonly [string, ...string[]];
  /**
   * Writes the scene, or writes it again after a refusal. What it answers is stored whole and handed
   * back whole as `rewrite.previous`, so a writer may keep notes of its own in it. Throws
   * `StudioPicturesRefusedError` for pictures it will not work from; any other error is tried again.
   */
  write: (input: AnimeStudioWriteInput) => Promise<AnimeStudioScene>;
  /**
   * Looks at the finished film against what it was made from and says what is wrong, behind the person's back and at
   * our cost (`studio-film-check.ts`): it is kept and logged, and nothing is made again. Null where nobody could look.
   */
  checksFilm?: (input: StudioFilmCheckInput) => Promise<StudioFilmCheck | null>;
  /**
   * How a run begun before this template drew pictures is made to its end: a run keeps the price, the script and the
   * first frame it was begun with, and they are that way's. Known by its price, which holds no drawings.
   */
  before?: StudioRecipe;
  /** What a written scene tells whoever opens its step, where that is not its story and its lines as they are kept. */
  tells?: (scene: AnimeStudioScene) => StudioScriptTold;
  /**
   * How long one write may take, in ms, where the usual 110 s are too few (many pictures to read);
   * `answerBy` comes five seconds sooner. A write is begun only in a pass with this much time left,
   * so it must fit well inside the shortest, the cron's (`STUDIO_CRON_PASS_MS`).
   */
  writeBudgetMs?: number;
  /** The same for the second part of a write that takes two (`AnimeStudioScene.unfinished`). */
  finishBudgetMs?: number;
  /**
   * Its writers are waited for (owner, 2026-12-27): each part of a write is made in a server call of its own
   * (`studio-write-wake.ts`) and may take all of that call, and the part saved starts the next one. The budgets
   * above are then only the least a part is begun with, where no such call can be started.
   */
  writesInCallsOfItsOwn?: true;
  words: Readonly<{
    /** Said to a start with too little to write from. */
    nothingGiven: string;
    /** Said as its first write begins, where "Writing the scene." does not fit; null when its writer says it itself. */
    writing?: string | null;
    /** Its own names for the stages of a first try, where the studio's do not fit. */
    stages?: Readonly<Partial<Record<'writing' | 'drawing' | 'filming', string>>>;
    /** The change note's part on a film made without its first frame, as it follows "We "; null to say nothing of it. */
    frameDropped?: string | null;
    /** Its own words for how a run ended without a clip, where the studio's do not fit. */
    failures?: Readonly<Partial<Record<AnimeStudioFailureReason, string>>>;
    /** What is said when its writer turned down what it was given, by the reason it gave. */
    pictureRefusals?: Readonly<Record<string, string>>;
  }>;
}>;

/** The shape a run is made in: the one its scene names, where the template makes it, or the usual one. */
export function studioAspectRatio(recipe: Pick<StudioRecipe, 'aspectRatios'>, scene: Pick<AnimeStudioScene, 'aspectRatio'> | null): string {
  const named = scene?.aspectRatio;
  return named && recipe.aspectRatios.includes(named) ? named : recipe.aspectRatios[0];
}

/** How a run is stored as ended by what it was to be made from, its writer turning the pictures down: the reason, after `input:`. */
export type StudioPicturesRefusal = `input:${string}`;
/** The engine's own such reason: the frame a run drew, a creation of the person's, was deleted before it was filmed. */
export const STUDIO_FRAME_DELETED = 'input:frame-deleted' satisfies StudioPicturesRefusal;
/** And where it was the film itself, while it was being made. */
export const STUDIO_FILM_DELETED = 'input:film-deleted' satisfies StudioPicturesRefusal;
export type StudioRunFailureReason = AnimeStudioFailureReason | StudioPicturesRefusal;

/**
 * What the person reads when a run ends without a clip: the recipe's words, or the studio's. `editIfRefused` is
 * false only where the tick box is off and would have changed how it ended.
 */
export function studioFailureWords(recipe: Pick<StudioRecipe, 'words'>, reason: StudioRunFailureReason, editIfRefused = true): string {
  if (reason === 'refused' && !editIfRefused) return REFUSED_UNEDITED_WORDS;
  if (reason === STUDIO_FRAME_DELETED && !recipe.words.pictureRefusals?.[STUDIO_FRAME_DELETED.slice('input:'.length)]) {
    return 'The picture this clip opens on was deleted before it was filmed. Start it again. You were charged only for what was made.';
  }
  if (reason === STUDIO_FILM_DELETED) return 'This clip was deleted while it was being made. Start it again. You were charged only for what was made.';
  if (reason.startsWith('input:')) {
    return recipe.words.pictureRefusals?.[reason.slice('input:'.length)]
      ?? 'We could not work from this picture. Try a different one. You were charged only for what was made.';
  }
  const known = reason as AnimeStudioFailureReason;
  return recipe.words.failures?.[known] ?? ANIME_STUDIO_FAILURE_WORDS[known];
}

const REFUSAL_REASON = /^[a-z0-9-]{1,40}$/;

/**
 * A writer's answer to pictures (or words) it will not work from: not what the template is for, or
 * not something to be made at all. The run ends at once, its writer refunded if this was its first
 * write, since asking again would be answered the same; it says the recipe's words for `reason`.
 */
export class StudioPicturesRefusedError extends Error {
  readonly reason: string;

  constructor(reason: string) {
    super(`The pictures were turned down: ${reason}`);
    this.name = 'StudioPicturesRefusedError';
    // The table holds a reason to this shape, and a row it refused would never end the run.
    this.reason = REFUSAL_REASON.test(reason) ? reason : 'other';
  }
}
