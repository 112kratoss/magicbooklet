/**
 * Anime Studio's run, as pure decisions: given what the run holds and what became of its last
 * try, what happens next. The service (`anime-studio-run-service.ts`) does each step and stores
 * what it did; nothing here reads the database, calls a model or spends a credit, so every row of
 * the plan's failure table is a unit test (docs/plans/anime-studio-plan-2026-12-21.md).
 *
 * A run walks writing → drawing (only when it draws its own frame, or its template's pictures) → filming
 * → succeeded. The first film the provider refuses is sent once more as it is; any other refused try sends the run back to
 * writing with a rewrite, at most twice for the whole run.
 */

import { GENERATION_PICTURE_UNCHECKED_MESSAGE, GENERATION_PROMPT_BLOCKED_MESSAGE, type GenerationStartFailureCode } from '@/lib/generation-public-failure';
import { providerRefusalKind } from '@/lib/provider-failure-messages';
import {
  ANIME_STUDIO_MAX_REWRITES,
  type AnimeStudioFailureReason,
  type AnimeStudioStatus,
} from '../../ugc-mobile/lib/anime-studio-policy/anime-studio-policy';

/** Sends of the same request after a provider glitch, for the whole run. */
export const ANIME_STUDIO_MAX_RESENDS = 2;

/**
 * A film refused after this long was made first and then judged; one refused sooner was turned down
 * for its words or its pictures. Of 50 refusals of Kling 4.5 until 2026-12-26, 47 took over two
 * minutes and the other three under half a minute. What is judged is that one take: of seven films
 * refused and sent again word for word, four passed.
 */
export const FILM_JUDGED_AFTER_MS = 60_000;

/**
 * How often one of the pictures drawn before a film (`StudioRecipe.drawings`) is asked for when the image model
 * refuses it. It is ours and not the person's, so its words are not written again: the film is made without it.
 */
export const MOST_DRAWING_REFUSALS = 2;
/**
 * The main character's, for a person who took the tick box off: asked for, then three times more, and then the run ends
 * (owner, 2027-01-02: "retry 3 times then stop"). A film without it is not the one they asked for.
 */
export const MOST_LEAD_REFUSALS = 4;
/**
 * And when it breaks: each has sends of its own, for a run may draw eight, and one that never comes must not take
 * with it the others, which are made and paid for (PR 1254's review). The run ends before its film all the same where
 * that one is a character's sheet, or the second in a row: the film is what costs, and the image service is down.
 */
export const MOST_DRAWING_BREAKS = 3;

export type AnimeStudioStep = 'frame' | 'video';

export type AnimeStudioTry = Readonly<{
  generationId: string | null;
  status: 'processing' | 'succeeded' | 'failed';
  errorMessage: string | null;
  /** How long the try took to settle, where that is known. */
  tookMs?: number;
  /** The person deleted it: sent again, it would be made and charged a second time. */
  isDeleted?: true;
}>;

export type AnimeStudioRunState = Readonly<{
  status: AnimeStudioStatus;
  /** The person gave the start frame; it is never redrawn. */
  givenFrame: boolean;
  /** The writer's call on whether a frame is drawn; null until the scene is written. */
  drawsFrame: boolean | null;
  frame: AnimeStudioTry | null;
  video: AnimeStudioTry | null;
  rewritesUsed: number;
  resendsUsed: number;
  /** Films of this run refused before the one it now holds. */
  filmRefusals?: number;
  /** Set when a rewrite is due: the next write is a rewrite at this level, not a first write. */
  pendingRewrite: AnimeStudioRewrite | null;
  /** False when the person took the tick box off: the first refusal ends the run, with nothing changed. */
  editIfRefused?: boolean;
  /** Our own prompt check refused the words as they were typed. */
  ideaRefused?: boolean;
  /** The template's own choice (`StudioRecipe.filmsWithoutRefusedFrame`). */
  filmsWithoutRefusedFrame?: boolean;
  /** The frame or the film is made from a photo of a real person (`AnimeStudioScene.photographed`). */
  photographed?: boolean;
  /**
   * In a template that draws pictures before its film: how many are still to be made. `frame` is then the
   * one being drawn, and never the film's first frame.
   */
  drawingsLeft?: number;
  /** How many of them are made. */
  drawingsMade?: number;
  /** How often the one being drawn has broken before this try. */
  drawingBreaks?: number;
  /** Set for one the run ends without: how often it may still be refused, this try too, until it does. */
  drawingTriesLeft?: number;
  /** The run ends when this one breaks for good: it is needed (`StudioDrawing.isNeeded`), or the one before it did. */
  drawingEndsRun?: true;
}>;

export type AnimeStudioRewrite = Readonly<{
  /** 1 removes names, titles, logos and move names; 2 also stages the same action another way. Neither changes a character. */
  level: 1 | 2;
  /** Which step was refused. */
  refusedStep: AnimeStudioStep;
  /** The rule that matched, never the provider's reason: Kling says only "flagged as sensitive". */
  refusal: 'real_person' | 'content_filter' | 'prompt_gate';
  /** Draw the frame again after the rewrite: only ever when the frame itself was refused. */
  redrawFrame: boolean;
  /**
   * Film from the brief alone, without the start frame or the person's end frame: a film refused
   * again at the second rewrite, since a frame may be what was flagged. Drawing a new frame instead
   * would charge a second one above the price shown (PR 1135's review). In a template that films
   * without a refused frame, also a frame the image model turned down twice.
   */
  filmWithoutFrame?: boolean;
  /** The film was finished and then refused, so it is what is seen in it, and not its words, that was turned down. */
  filmJudged?: true;
}>;

export type AnimeStudioAction =
  | { type: 'none' }
  | { type: 'write' }
  | { type: 'start'; step: AnimeStudioStep }
  | { type: 'wait'; step: AnimeStudioStep }
  /** `refused`: a film sent again after a refusal, not after a glitch, which has a count of its own. */
  | { type: 'resend'; step: AnimeStudioStep; refused?: true }
  /** The picture under way is made, and kept for the film. */
  | { type: 'keepDrawing' }
  /** The picture under way was refused, by the model or by our own check, or it broke: it is asked for again, or left out. */
  | { type: 'drawingFailed'; refusedBy?: 'model' | 'check' }
  /** The person deleted what was under way. */
  | { type: 'deleted'; step: AnimeStudioStep }
  | { type: 'rewrite'; rewrite: AnimeStudioRewrite }
  | { type: 'advance'; to: 'filming' }
  | { type: 'succeed'; generationId: string }
  | { type: 'fail'; reason: AnimeStudioFailureReason };

/** What a failed generation's stored words make of it. */
export type AnimeStudioFailureSort = 'real_person' | 'content_filter' | 'prompt_gate' | 'glitch' | 'final';

/**
 * Provider glitches worth one more send of the same request: timeouts, overload, a task that
 * never finished. Anything not named here and not a refusal ends the run.
 */
const GLITCH_PATTERNS: readonly RegExp[] = [
  /time(?:d)?[ -]?out/i,
  /\bbusy\b/i,
  /overload/i,
  /try again later/i,
  /internal (?:server )?error/i,
  /service (?:is )?(?:temporarily )?unavailable/i,
  /did not finish/i,
  /rate limit/i,
];

/**
 * The refusals a rewritten scene can answer. A copyright refusal is not one: the characters are
 * what the person asked for, so the scene would be filmed, and paid for, to be refused again.
 */
function rewritableRefusal(message: string | null | undefined): 'real_person' | 'content_filter' | null {
  const kind = providerRefusalKind(message);
  return kind === 'copyright' ? null : kind;
}

export function sortGenerationFailure(errorMessage: string | null | undefined): AnimeStudioFailureSort {
  const message = typeof errorMessage === 'string' ? errorMessage.trim() : '';
  if (message === GENERATION_PROMPT_BLOCKED_MESSAGE) return 'prompt_gate';
  const kind = rewritableRefusal(message);
  if (kind) return kind;
  if (GLITCH_PATTERNS.some((pattern) => pattern.test(message))) return 'glitch';
  return 'final';
}

/** What a start the service could not make is, by its public failure code. */
export type AnimeStudioStartFailureSort =
  | AnimeStudioFailureSort
  /** The provider or the admission gate was full: try the same start again on a later pass. */
  | 'busy'
  /** Credits are held for a submission whose outcome is not known yet: the same start, sent again, replays it. */
  | 'pending'
  /** Our safety check could not read a picture just then, which says nothing of the picture: it is asked again. */
  | 'unchecked'
  | 'credits'
  | 'price';

export function sortStartFailure(
  code: GenerationStartFailureCode | 'cost_changed',
  message: string | null | undefined,
): AnimeStudioStartFailureSort {
  switch (code) {
    case 'prompt_blocked':
      return 'prompt_gate';
    case 'provider_rejected':
      return rewritableRefusal(message) ?? 'final';
    case 'provider_busy':
    case 'provider_unavailable':
      return 'busy';
    case 'submission_pending':
      return 'pending';
    case 'insufficient_credits':
      return 'credits';
    case 'cost_changed':
      return 'price';
    case 'invalid_input_media':
      return message === GENERATION_PICTURE_UNCHECKED_MESSAGE ? 'unchecked' : 'final';
    case 'service_misconfigured':
    default:
      return 'final';
  }
}

/**
 * The rewrite due after a refusal, or null when the run ends with it. A frame that was
 * refused is drawn again (it was refunded, so the run still pays for one frame). A film refused at
 * the second rewrite is filmed without its start frame, the person's or the run's own, since two
 * of the three refusals of 2026-12-17 started from a frame and the frame may be what was flagged;
 * a frame that was made is never drawn again, which would charge a second one. A template may film
 * without a frame that was itself refused twice, in place of a third try at drawing it.
 *
 * What is made from a photo of a real person is not sent again once a model has refused it. Neither
 * the image model nor the film model says when it is the person it refuses, only that something was
 * flagged, so any refusal ends the run. Our own check, which reads the words and the pictures, sent
 * nothing: the scene is written again once, and never as far as a film made without the person.
 *
 * A person who took the tick box off has nothing edited, so their run ends at the first refusal.
 */
export function rewriteAfterRefusal(
  state: Pick<AnimeStudioRunState, 'rewritesUsed' | 'givenFrame' | 'drawsFrame' | 'editIfRefused' | 'filmsWithoutRefusedFrame' | 'photographed'>,
  refusedStep: AnimeStudioStep,
  refusal: AnimeStudioRewrite['refusal'],
): AnimeStudioRewrite | null {
  if (state.editIfRefused === false || state.rewritesUsed >= ANIME_STUDIO_MAX_REWRITES) return null;
  if (state.photographed && (refusal !== 'prompt_gate' || state.rewritesUsed > 0)) return null;
  const level = (state.rewritesUsed + 1) as 1 | 2;
  const ownFrame = !state.givenFrame && state.drawsFrame === true;
  const frameGivenUp = level === 2 && refusedStep === 'frame' && state.filmsWithoutRefusedFrame === true;
  const redrawFrame = ownFrame && refusedStep === 'frame' && !frameGivenUp;
  const filmWithoutFrame = frameGivenUp || (level === 2 && refusedStep === 'video' && (ownFrame || state.givenFrame));
  return { level, refusedStep, refusal, redrawFrame, ...(filmWithoutFrame ? { filmWithoutFrame: true } : {}) };
}

function afterFailedTry(
  state: AnimeStudioRunState,
  step: AnimeStudioStep,
  errorMessage: string | null,
): AnimeStudioAction {
  const sort = sortGenerationFailure(errorMessage);
  if (sort === 'glitch') {
    return state.resendsUsed < ANIME_STUDIO_MAX_RESENDS
      ? { type: 'resend', step }
      : { type: 'fail', reason: 'provider' };
  }
  if (sort === 'final') return { type: 'fail', reason: 'provider' };
  // What a person's photo began is sent to a model once (`rewriteAfterRefusal`).
  const filmJudged = step === 'video' && sort === 'content_filter' && (state.video?.tookMs ?? 0) >= FILM_JUDGED_AFTER_MS;
  if (filmJudged && state.editIfRefused !== false && !state.photographed && !state.filmRefusals) return { type: 'resend', step, refused: true };
  const rewrite = rewriteAfterRefusal(state, step, sort);
  return rewrite ? { type: 'rewrite', rewrite: { ...rewrite, ...(filmJudged ? { filmJudged } : {}) } } : { type: 'fail', reason: 'refused' };
}

/**
 * What becomes of a picture of the template's own that was not made: asked for again, or left out. The run ends only
 * for one it is not filmed without (`drawingTriesLeft`, `drawingEndsRun`), and while it has none at all: then it is the
 * image service that is down, and nothing but the script is paid for.
 */
export function afterFailedDrawing(
  { drawingsMade = 0, drawingBreaks = 0, drawingTriesLeft, drawingEndsRun }: Pick<AnimeStudioRunState, 'drawingsMade' | 'drawingBreaks' | 'drawingTriesLeft' | 'drawingEndsRun'>,
  errorMessage: string | null | undefined,
): AnimeStudioAction {
  const refusedBy = errorMessage === GENERATION_PROMPT_BLOCKED_MESSAGE ? 'check' : providerRefusalKind(errorMessage) ? 'model' : null;
  if (refusedBy) return afterRefusedDrawing({ drawingTriesLeft }, refusedBy);
  return (drawingsMade === 0 || drawingEndsRun) && drawingBreaks + 1 >= MOST_DRAWING_BREAKS ? { type: 'fail', reason: 'provider' } : { type: 'drawingFailed' };
}

/** And of one that was refused, by the image model or by our own check. */
export function afterRefusedDrawing({ drawingTriesLeft = Infinity }: Pick<AnimeStudioRunState, 'drawingTriesLeft'>, refusedBy: 'model' | 'check'): AnimeStudioAction {
  return drawingTriesLeft <= 1 ? { type: 'fail', reason: 'refused' } : { type: 'drawingFailed', refusedBy };
}

/** The next thing to do for a run that draws its template's pictures, one after another. */
function nextDrawingAction(state: AnimeStudioRunState): AnimeStudioAction {
  const drawing = state.frame;
  if (!drawing) return state.drawingsLeft ? { type: 'start', step: 'frame' } : { type: 'advance', to: 'filming' };
  if (drawing.status === 'processing') return { type: 'wait', step: 'frame' };
  return drawing.status === 'succeeded' ? { type: 'keepDrawing' } : afterFailedDrawing(state, drawing.errorMessage);
}

/** The next thing to do for a run, from what it holds now. */
export function nextAnimeStudioAction(state: AnimeStudioRunState): AnimeStudioAction {
  switch (state.status) {
    case 'writing':
      // The writer would tell refused words another way, which is the edit this person turned off.
      return state.ideaRefused && state.editIfRefused === false ? { type: 'fail', reason: 'refused' } : { type: 'write' };
    case 'drawing': {
      if (state.frame?.isDeleted) return { type: 'deleted', step: 'frame' };
      if (state.drawingsLeft !== undefined) return nextDrawingAction(state);
      const frame = state.frame;
      if (!frame) return { type: 'start', step: 'frame' };
      if (frame.status === 'processing') return { type: 'wait', step: 'frame' };
      if (frame.status === 'succeeded') return { type: 'advance', to: 'filming' };
      return afterFailedTry(state, 'frame', frame.errorMessage);
    }
    case 'filming': {
      const video = state.video;
      if (video?.isDeleted) return { type: 'deleted', step: 'video' };
      if (!video) return { type: 'start', step: 'video' };
      if (video.status === 'processing') return { type: 'wait', step: 'video' };
      if (video.status === 'succeeded') {
        return video.generationId
          ? { type: 'succeed', generationId: video.generationId }
          : { type: 'fail', reason: 'provider' };
      }
      return afterFailedTry(state, 'video', video.errorMessage);
    }
    case 'succeeded':
    case 'failed':
    case 'needs_credits':
    default:
      return { type: 'none' };
  }
}

/**
 * Where a run goes once its scene is written (or rewritten): drawing when it draws a frame now,
 * filming otherwise. A first write draws when the writer asked for a frame and the person gave
 * none; a rewrite draws only when the rewrite says the frame is drawn again.
 */
export function statusAfterWrite(
  state: Pick<AnimeStudioRunState, 'givenFrame' | 'pendingRewrite' | 'frame'>,
  writerWantsFrame: boolean,
): 'drawing' | 'filming' {
  if (state.givenFrame) return 'filming';
  if (state.pendingRewrite) {
    // A run whose own frame is kept films from it; one that never drew a frame keeps filming
    // without one, whatever the rewrite's writer now says.
    return state.pendingRewrite.redrawFrame ? 'drawing' : 'filming';
  }
  return writerWantsFrame ? 'drawing' : 'filming';
}
