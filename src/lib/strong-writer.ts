import 'server-only';

/**
 * How a template asks its strong writer (Claude Opus 5.5, GPT-6.3 Astra): waited for as long as it writes, with
 * the everyday writers behind it for when it fails or does not come. Manga to anime's writers and Anime Studio's
 * one writer both ask through here.
 */

import { logBackendWarning } from '@/lib/backend-logger';
import {
  ADVANCED_WRITERS_STREAMED,
  callAdvancedPromptEnhancer,
  callPromptEnhancer,
  PROMPT_ENHANCER_BACKGROUND_SLOW_SECOND_ASK_MS,
} from '@/lib/prompt-enhancer';
import { AnsweredElsewhere } from '@/lib/provider-dependency-rules';
import { StudioPicturesRefusedError } from '@/lib/studio-recipe';
import type { AdvancedEnhanceWriterId } from '../../ugc-mobile/lib/enhance-writers/enhance-writers';

export const MIN_ASK_MS = 15_000;
/** When a model that is heard as it writes is given up all the same: nothing more has come for this long. The longest wait for a first piece was 81 s. */
export const STRONG_SILENT_FOR_MS = 150_000;
/** What the everyday writers are given, all their asks together, who took up to about 50 s. */
const EVERYDAY_ROOM_MS = 120_000;
/** A strong writer that failed is asked once more with this much time left; with less, the everyday writers are. */
const ONCE_MORE_ROOM_MS = 90_000;

/** How an ask of this model is waited for: one that can be streamed for as long as it keeps coming. */
export function patienceWith(model: AdvancedEnhanceWriterId): { silentForMs?: number } {
  return ADVANCED_WRITERS_STREAMED.has(model) ? { silentForMs: STRONG_SILENT_FOR_MS } : {};
}

/** How long the everyday writers are given, and when the first of them is asked again after one that hangs. */
export function everydayRoom(timeLeftMs: number): { deadlineMs: number; slowSecondAskAfterMs: number } {
  return { deadlineMs: Math.max(MIN_ASK_MS, Math.min(timeLeftMs, EVERYDAY_ROOM_MS)), slowSecondAskAfterMs: PROMPT_ENHANCER_BACKGROUND_SLOW_SECOND_ASK_MS };
}

export type StrongAsk<T> = Readonly<{
  model: AdvancedEnhanceWriterId;
  system: string;
  user: string;
  responseSchema: Record<string, unknown>;
  imageUrls?: readonly string[];
  deadlineMs: number;
  /**
   * When a strong model that cannot be streamed is asked once more beside itself: it answers in about a minute
   * or hangs, and nothing tells one from the other. One that can be streamed is waited for instead.
   */
  againAfterMs?: number;
  /** When the everyday writers are asked beside a strong one that has not answered. */
  secondAfterMs: number;
  /** When theirs is settled for, if they have answered and the strong one has not. */
  settleAfterMs: number;
  /** What is logged when theirs is the answer used. */
  event: string;
  /** With less time left than this, a strong model that failed is not asked once more. */
  onceMoreRoomMs?: number;
  /** What only the strong model is told: the room of its answer, and who hears it while it writes. */
  strongly?: Readonly<Pick<Parameters<typeof callAdvancedPromptEnhancer>[3], 'answerTokens' | 'onText' | 'webSearch'>>;
  parse: (answer: string) => T;
}>;

/**
 * An answer of the strong model. One that is waited for as it writes is asked once more when it fails. The
 * everyday writers are asked too once it has failed for good, or has gone `secondAfterMs` without answering, and
 * theirs is used only if it does not answer by `settleAfterMs`. Pictures it turns down are turned down: a second
 * opinion is not asked of what is never filmed. Whichever is still open is let go: the everyday ask as one that
 * lost, which is not recorded, and the strong one as the hang it was.
 */
export async function askStrong<T>(
  ask: StrongAsk<T>,
  { call, read }: Readonly<{ call: typeof callPromptEnhancer; read: typeof callAdvancedPromptEnhancer }>,
): Promise<T> {
  const { model, system, user, deadlineMs, event, parse } = ask;
  const options = { responseSchema: ask.responseSchema, ...(ask.imageUrls ? { imageUrls: [...ask.imageUrls] } : {}) };
  const patience = patienceWith(model);
  const startedAt = Date.now();
  const letGo = new AbortController();
  const letStrongGo = new AbortController();

  let second: Promise<T> | undefined;
  const askSecond = () => {
    second ??= call(system, user, {
      ...options,
      ...everydayRoom(deadlineMs - (Date.now() - startedAt)),
      cancelSignal: letGo.signal,
    })
      .then(({ enhancedPrompt }) => parse(enhancedPrompt));
    // Its failure is only news if the strong model fails as well, and is then met below.
    second.catch(() => undefined);
    return second;
  };
  const askStrongly = () => read(model, system, user, { ...options, ...patience, ...ask.strongly, deadlineMs: Math.max(MIN_ASK_MS, deadlineMs - (Date.now() - startedAt)), cancelSignal: letStrongGo.signal })
    .then(({ enhancedPrompt }) => parse(enhancedPrompt));
  let again: Promise<T> | undefined;
  let askAgain: ReturnType<typeof setTimeout> | undefined;
  const answeredAgain = new Promise<T>((resolve, reject) => {
    if (ask.againAfterMs === undefined) return;
    askAgain = setTimeout(() => {
      again = askStrongly();
      // Pages it turns down are turned down, whichever of its two asks says so.
      again.then(resolve, (error) => { if (error instanceof StudioPicturesRefusedError) reject(error); });
    }, ask.againAfterMs);
  });
  const beside = setTimeout(askSecond, ask.secondAfterMs);
  let settle: ReturnType<typeof setTimeout> | undefined;
  const settledFor = new Promise<T>((resolve) => {
    settle = setTimeout(() => {
      askSecond().then((answer) => {
        if (letGo.signal.aborted) return;
        logBackendWarning(event, { reason: 'slow', afterMs: Date.now() - startedAt });
        resolve(answer);
      }, () => undefined);
    }, Math.max(ask.secondAfterMs, ask.settleAfterMs));
  });
  try {
    const strong = askStrongly().catch((error) => {
      if (error instanceof StudioPicturesRefusedError) throw error;
      if (!again && patience.silentForMs !== undefined && deadlineMs - (Date.now() - startedAt) >= (ask.onceMoreRoomMs ?? ONCE_MORE_ROOM_MS)) {
        logBackendWarning('strong_writer_asked_once_more', { model, event, error, afterMs: Date.now() - startedAt });
        again = askStrongly();
      }
      if (!again) throw error;
      return again;
    });
    return await Promise.race([strong, answeredAgain, settledFor]);
  } catch (error) {
    if (error instanceof StudioPicturesRefusedError) throw error;
    clearTimeout(settle);
    logBackendWarning(event, { reason: 'failed', error, afterMs: Date.now() - startedAt });
    // The strong model may still be asked again while the everyday writers answer: it is heard as well.
    return await Promise.race([
      askSecond().catch((failed) => {
        if (failed instanceof StudioPicturesRefusedError || !again) throw failed;
        return again;
      }),
      answeredAgain,
    ]);
  } finally {
    clearTimeout(beside);
    clearTimeout(askAgain);
    clearTimeout(settle);
    letGo.abort(new AnsweredElsewhere());
    letStrongGo.abort();
  }
}
