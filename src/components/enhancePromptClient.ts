'use client';

import type { EnhancerContext, Medium } from '@/lib/prompt-enhancer';
import type {
  PromptEnhancementWarning,
} from '@/lib/prompt-quality';
import { supabase } from '@/lib/supabase';
import {
  FAST_ENHANCE_WRITER,
  enhanceFellBackNoteFor,
  enhanceWriterCostCredits,
  type EnhanceWriterId,
} from '../../ugc-mobile/lib/enhance-writers/enhance-writers';

export interface PromptEnhancementRequest {
  medium: Medium;
  selectedModel: string;
  prompt: string;
  context?: EnhancerContext;
  /** Who writes it: Fast, the default, or an Advanced model (`ugc-mobile/lib/enhance-writers/`). */
  writer?: EnhanceWriterId;
}

/**
 * Whose press it is, and how long its answer is wanted. Every ask goes out under `account`'s
 * session: another account signed in from another tab takes the session before the page hears of
 * it, and an ask under its token would be a new paid press charged to it, its answer applied to the
 * earlier account's form. Without one, the press is the account the first ask finds. Once `signal`
 * is aborted (the button went with its form, shot or node) no ask goes out; one already sent is
 * left to finish. A press stopped after an ask that got no answer ends in a `PromptEnhancementError`
 * whose `settlesBy` says when the server is done with it.
 */
export interface PromptEnhancementPress {
  account?: string | null;
  signal?: AbortSignal;
  /**
   * Told the balance the press's first "being written" answer carries, after its hold, so the
   * balance shown is the one the creator has while the prompt is written, up to three minutes.
   */
  onBalance?: (remainingCredits: number) => void;
}

export interface PromptEnhancementResult {
  enhancedPrompt: string;
  remainingCredits?: number;
  agentId?: string;
  qualityScore?: number;
  warnings?: PromptEnhancementWarning[];
  appliedSafeguards?: Array<{
    code: string;
    message: string;
  }>;
  /** An Advanced press Fast wrote: which model could not answer, and the credits given back. */
  fellBackNote?: string;
}

/**
 * This page follows a press in the background (`background: true` in the body:
 * contracts/mobile-api-v1.json, enhancePrompt.background). The server answers each ask within the
 * wait stated here, written or not: a prompt not yet written is answered 202, `status: "running"`,
 * and keeps being written for up to three minutes (src/lib/prompt-enhancer.ts,
 * PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS), so the press is asked after under its key every
 * `retryAfterMs` (`PROMPT_ENHANCE_POLL_DELAY_MS` when the answer gives none) until it is written or
 * refunded, for up to `PROMPT_ENHANCE_FOLLOW_MS` from the first answer that says it is being written:
 * the server's three minutes, and room for the first ask's wait and the settle. An ask about a running
 * press is counted against a follow's own limit, not the enhancer's. Literals: the server module
 * cannot be imported here.
 */
export const PROMPT_ENHANCE_WAIT_HEADER = 'x-magicbooklet-wait-ms';
export const PROMPT_ENHANCE_WAIT_MS = 25_000;
export const PROMPT_ENHANCE_POLL_DELAY_MS = 2_000;
export const PROMPT_ENHANCE_FOLLOW_MS = 210_000;
/** The bounds kept on the server's `retryAfterMs`, so an odd answer neither floods nor stalls. */
const POLL_DELAY_MIN_MS = 1_000;
const POLL_DELAY_MAX_MS = 10_000;

/**
 * A press is one paid request: every ask it makes carries the same key, and the
 * ledger answers a later ask with the answer the press settled, or says it is
 * still being written, instead of charging again. So a lost answer is asked for
 * again, after `PROMPT_ENHANCE_ASK_AGAIN_DELAY_MS`: after a dropped connection
 * twice in a row at most, since that fails fast and may be a moment's loss of
 * signal; after an ask that got nothing in the whole wait once in a row. Any
 * answer, a "still running" one included, starts both counts again.
 */
export const PROMPT_ENHANCE_KEY_HEADER = 'Idempotency-Key';
export const PROMPT_ENHANCE_ASK_AGAIN_DELAY_MS = 5_000;
export const PROMPT_ENHANCE_ASKS_AFTER_CONNECTION_FAILURE = 2;
export const PROMPT_ENHANCE_ASKS_AFTER_TIMEOUT = 1;
const STILL_RUNNING_CODE = 'AI_USAGE_IN_PROGRESS';
const LOST_ANSWER_MESSAGE = 'Could not get the enhanced prompt. Check your connection and try again.';
const OTHER_ACCOUNT_MESSAGE = 'Another account signed in, so Enhance stopped.';
const STOPPED_MESSAGE = 'Enhance stopped before its answer came back.';
/** A press still running once it has been followed for `PROMPT_ENHANCE_FOLLOW_MS`: its work stopped, and the refund comes on its own. */
const STILL_RUNNING_AT_END_MESSAGE = 'Enhance took too long and stopped. Your credits will be refunded.';
/** What the button says for a failure with no words of its own. */
export const PROMPT_ENHANCE_FAILED_MESSAGE = 'Something went wrong. Please try again.';

export class PromptEnhancementError extends Error {
  remainingCredits?: number;
  /**
   * For a press its signal stopped while the server may still be working on it: the time (ms since
   * the epoch) by which the server is done with its key, and has charged or refunded it.
   */
  settlesBy?: number;

  constructor(message: string, options?: { remainingCredits?: number; settlesBy?: number }) {
    super(message);
    this.name = 'PromptEnhancementError';
    this.remainingCredits = options?.remainingCredits;
    this.settlesBy = options?.settlesBy;
  }
}

type Ask =
  | { outcome: 'answered'; result: PromptEnhancementResult }
  | { outcome: 'timed-out' | 'connection-failed' }
  | { outcome: 'still-running'; retryAfterMs: number; remainingCredits?: number }
  | { outcome: 'server-failed'; error: PromptEnhancementError }
  | { outcome: 'rate-limited'; retryAfterMs: number; error: PromptEnhancementError };

function createPressKey(): string {
  // randomUUID exists only in a secure context, which a phone on the dev server's LAN address is not.
  const random = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}:${Math.random().toString(36).slice(2)}`;
  return `enhance:${random}`;
}

// Ends early when the signal is aborted, for the loop to stop at once. A signal aborted while an
// ask was out fires no 'abort' again, so it ends at once.
function wait(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const done = () => {
      clearTimeout(timeoutId);
      signal?.removeEventListener('abort', done);
      resolve();
    };
    const timeoutId = setTimeout(done, ms);
    signal?.addEventListener('abort', done, { once: true });
  });
}

function parseJsonObject(text: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    // A platform error page instead of JSON: its status still says what happened.
    return {};
  }
}

export async function requestPromptEnhancement(
  request: PromptEnhancementRequest,
  { account = null, signal, onBalance }: PromptEnhancementPress = {},
): Promise<PromptEnhancementResult> {
  const key = createPressKey();
  let firstAskAt: number | null = null;
  let lastAskAt: number | null = null;
  // When an answer first said the press is being written: its writing began no later, so the follow
  // runs from here. From the first ask it could end while the server was still writing a press whose
  // first ask was lost and whose second made it (max review of PR 1133).
  let followFrom: number | null = null;
  let pressedFor = account;
  let connectionFailuresInARow = 0;
  let timeoutsInARow = 0;
  // An ask under the key ended without its outcome (a timeout, a dropped connection, a press
  // still being written): it may still be running on the server, so a press that then ends says
  // when the server is done with it, for the balance to be read again after, button there or not.
  let unanswered = false;
  // The server is done with the key, charged or refunded, by the end of the follow: from the answer
  // that said it is being written, or, before one, from the last ask, which may be the one that made it.
  const settlesBy = () => (followFrom ?? lastAskAt ?? Date.now()) + PROMPT_ENHANCE_FOLLOW_MS;
  const stopIfAborted = () => {
    if (signal?.aborted && firstAskAt !== null) {
      throw new PromptEnhancementError(STOPPED_MESSAGE, { settlesBy: settlesBy() });
    }
    signal?.throwIfAborted();
  };

  try {
    for (;;) {
      stopIfAborted();
      // Read for each ask, so a session the press's account refreshed meanwhile still carries it.
      const { data: { session } } = await supabase.auth.getSession();
      stopIfAborted();
      if (!session) {
        throw new PromptEnhancementError('Please log in to enhance prompts');
      }
      pressedFor ??= session.user.id;
      if (session.user.id !== pressedFor) {
        throw new PromptEnhancementError(OTHER_ACCOUNT_MESSAGE);
      }

      firstAskAt ??= Date.now();
      lastAskAt = Date.now();
      const ask = await askOnce(request, key, session.access_token);
      if (ask.outcome === 'answered') return ask.result;
      // A server's failure is the press's own answer while nothing says the press may be running on
      // the server: no ask before it went unanswered, and none was answered as being written.
      if (ask.outcome === 'server-failed' && !unanswered) throw ask.error;
      // Before an answer said the press is being written, a limit refused the press itself.
      if (ask.outcome === 'rate-limited' && followFrom === null) throw ask.error;
      unanswered = true;
      let delayMs = PROMPT_ENHANCE_ASK_AGAIN_DELAY_MS;
      if (ask.outcome === 'still-running') {
        followFrom ??= Date.now();
        connectionFailuresInARow = 0;
        timeoutsInARow = 0;
        // Only the press's own first answer carries the balance after its hold.
        if (ask.remainingCredits !== undefined) onBalance?.(ask.remainingCredits);
        if (Date.now() - followFrom >= PROMPT_ENHANCE_FOLLOW_MS) {
          throw new PromptEnhancementError(STILL_RUNNING_AT_END_MESSAGE);
        }
        delayMs = ask.retryAfterMs;
      } else if (ask.outcome === 'server-failed') {
        // Otherwise an ask that failed (a read that failed, the platform's 502 or 504) lost an answer:
        // the server may go on writing and charging, so the press is asked after again rather than
        // ended on a prompt that is charged and never shown (max review of PR 1133). Until the follow
        // ends once an answer said it is being written, and as after a dropped connection before that.
        const givesUp = followFrom === null
          ? ++connectionFailuresInARow > PROMPT_ENHANCE_ASKS_AFTER_CONNECTION_FAILURE
          : Date.now() - followFrom >= PROMPT_ENHANCE_FOLLOW_MS;
        if (givesUp) throw new PromptEnhancementError(LOST_ANSWER_MESSAGE);
      } else if (ask.outcome === 'rate-limited') {
        // After one, a limit only slows the asks of a press the server goes on writing and charging:
        // they wait as long as it says, within the follow, rather than end on a prompt charged and
        // never shown (re-review of PR 1133).
        const left = followFrom === null ? 0 : followFrom + PROMPT_ENHANCE_FOLLOW_MS - Date.now();
        if (left <= 0) throw ask.error;
        delayMs = Math.min(Math.max(ask.retryAfterMs, PROMPT_ENHANCE_POLL_DELAY_MS), left);
      } else if (ask.outcome === 'timed-out') {
        if (++timeoutsInARow > PROMPT_ENHANCE_ASKS_AFTER_TIMEOUT) throw new PromptEnhancementError(LOST_ANSWER_MESSAGE);
      } else if (++connectionFailuresInARow > PROMPT_ENHANCE_ASKS_AFTER_CONNECTION_FAILURE) {
        throw new PromptEnhancementError(LOST_ANSWER_MESSAGE);
      }
      await wait(delayMs, signal);
    }
  } catch (error) {
    // Stopped while an ask was out, and ended by its outcome (a last dropped connection, a 429, a
    // press still running at the follow's end): an earlier ask may still be running on the server
    // all the same. So may one a press still on screen gave up on, or that a later ask's refusal ended.
    if ((signal?.aborted || unanswered) && firstAskAt !== null) {
      // Any other failure on the way (the session read rejecting) is said as one, with the same time.
      const ended = error instanceof PromptEnhancementError
        ? error
        : new PromptEnhancementError(PROMPT_ENHANCE_FAILED_MESSAGE);
      ended.settlesBy ??= settlesBy();
      throw ended;
    }
    throw error;
  }
}

/** The server's suggested delay before the next ask, kept within bounds. */
function readRetryAfterMs(data: Record<string, unknown>): number {
  const stated = data.retryAfterMs;
  if (typeof stated !== 'number' || !Number.isFinite(stated)) return PROMPT_ENHANCE_POLL_DELAY_MS;
  return Math.min(POLL_DELAY_MAX_MS, Math.max(POLL_DELAY_MIN_MS, stated));
}

async function askOnce(
  { medium, selectedModel, prompt, context, writer = FAST_ENHANCE_WRITER }: PromptEnhancementRequest,
  key: string,
  accessToken: string,
): Promise<Ask> {
  const controller = new AbortController();
  let timedOut = false;
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, PROMPT_ENHANCE_WAIT_MS);
  let response: Response;
  let body: string;
  try {
    response = await fetch('/api/enhance-prompt', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
        [PROMPT_ENHANCE_WAIT_HEADER]: String(PROMPT_ENHANCE_WAIT_MS),
        [PROMPT_ENHANCE_KEY_HEADER]: key,
      },
      // Fast is the server's default, so a Fast press is sent as every press was before writers.
      body: JSON.stringify({ medium, selectedModel, prompt, context, background: true, ...(writer === FAST_ENHANCE_WRITER ? {} : { writer }) }),
      signal: controller.signal,
    });
    // Read whole before parsing: an answer cut off on its way is lost, not malformed.
    body = await response.text();
  } catch {
    return { outcome: timedOut ? 'timed-out' : 'connection-failed' };
  } finally {
    clearTimeout(timeoutId);
  }
  const data = parseJsonObject(body);

  // A press not yet written: asked after again, under the same key.
  if (response.status === 202 && data.status === 'running') {
    return {
      outcome: 'still-running',
      retryAfterMs: readRetryAfterMs(data),
      ...(typeof data.remainingCredits === 'number' ? { remainingCredits: data.remainingCredits } : {}),
    };
  }

  if (!response.ok) {
    // Asked again while its first ask is still being written (two asks crossing): as a 202.
    if (response.status === 409 && data.code === STILL_RUNNING_CODE) {
      return { outcome: 'still-running', retryAfterMs: PROMPT_ENHANCE_POLL_DELAY_MS };
    }

    const required = typeof data.required === 'number' ? data.required : enhanceWriterCostCredits(writer);
    const message = response.status === 402
      ? `Not enough credits (${required} required)`
      : typeof data.error === 'string'
        ? data.error
        : 'Enhancement failed';

    const error = new PromptEnhancementError(message, {
      remainingCredits: typeof data.remainingCredits === 'number' ? data.remainingCredits : undefined,
    });
    // A limit's refusal is the caller's to weigh too: after the press was answered as being written,
    // it only slows the asks.
    if (response.status === 429) {
      const seconds = data.retryAfterSeconds;
      const retryAfterMs = typeof seconds === 'number' && Number.isFinite(seconds) && seconds > 0
        ? seconds * 1000
        : PROMPT_ENHANCE_POLL_DELAY_MS;
      return { outcome: 'rate-limited', retryAfterMs, error };
    }
    // A server's failure is the caller's to weigh: after the press was answered as being written, it
    // is an answer lost, not the press's end.
    if (response.status >= 500) return { outcome: 'server-failed', error };
    throw error;
  }

  if (typeof data.enhancedPrompt !== 'string' || data.enhancedPrompt.length === 0) {
    throw new PromptEnhancementError('Enhancement failed');
  }

  return {
    outcome: 'answered',
    result: {
      enhancedPrompt: data.enhancedPrompt,
      remainingCredits: typeof data.remainingCredits === 'number' ? data.remainingCredits : undefined,
      agentId: typeof data.agentId === 'string' ? data.agentId : undefined,
      qualityScore: typeof data.qualityScore === 'number' ? data.qualityScore : undefined,
      warnings: Array.isArray(data.warnings)
        ? (data.warnings as unknown[]).filter((warning): warning is PromptEnhancementWarning => (
          typeof warning === 'object'
          && warning !== null
          && typeof (warning as { code?: unknown }).code === 'string'
          && typeof (warning as { severity?: unknown }).severity === 'string'
          && typeof (warning as { message?: unknown }).message === 'string'
        ))
        : undefined,
      appliedSafeguards: Array.isArray(data.appliedSafeguards)
        ? (data.appliedSafeguards as unknown[]).filter((safeguard): safeguard is { code: string; message: string } => (
          typeof safeguard === 'object'
          && safeguard !== null
          && typeof (safeguard as { code?: unknown }).code === 'string'
          && typeof (safeguard as { message?: unknown }).message === 'string'
        ))
        : undefined,
      fellBackNote: enhanceFellBackNoteFor(data) ?? undefined,
    },
  };
}
