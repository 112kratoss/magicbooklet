// The studio's call to the layout assistant (`POST /api/layouts/[id]/assistant`), from the browser.
// An answer is read without throwing and turned into what the assistant's panel acts on.
import {
  LAYOUT_ASSISTANT_KEY_PATTERN,
  layoutAssistantAppliedLine,
  layoutAssistantReplyText,
  type LayoutAssistantAnswer,
  type LayoutAssistantRequest,
} from './layout-assistant';
import type { LayoutProject } from './layout-projects';
import { readJsonResponse } from './read-json-response';

export type LayoutAssistantSendAnswer =
  | { ok: true; answer: LayoutAssistantAnswer }
  /** Out of credits: the page offers a top-up. */
  | { ok: false; reason: 'credits'; requiredCredits: number; remainingCredits: number | null }
  /** The layout is not at the version sent: something else changed it. */
  | { ok: false; reason: 'moved'; docVersion: number | null }
  /**
   * Something else of the account's is still running and holds its credits: the same message, once
   * that is done, or at once with `creditShortfall` more credits where the server says how many.
   */
  | { ok: false; reason: 'accountBusy'; creditShortfall: number | null }
  /** Asked too often: the same message, later. */
  | { ok: false; reason: 'limited'; retryAfterSeconds: number }
  /**
   * Nobody is asked until this passes. Several messages asked the assistant and none could be
   * charged; or, `slow`, several of its calls were given up, which answered messages add to too.
   */
  | { ok: false; reason: 'coolingDown'; retryAfterSeconds: number; slow: boolean }
  | {
      ok: false;
      reason:
        /** This message, under this key, is still being answered. */
        | 'busy'

        /** This key's message failed and was given back: the same message under a new key is a new try. */
        | 'keyUsed'
        | 'notReady'
        | 'tooLarge'
        | 'signedOut'
        /** The server turned the request down as it is. */
        | 'refused'
        /** The server answered that it could not, and says itself that nothing changed and nothing was charged. */
        | 'failed'
        /**
         * What became of the message is not known: an answer that could not be read, or a failure
         * the server does not say the outcome of. It may have been applied and charged, so nothing
         * is said of either, and the same key asks again without a second charge.
         */
        | 'unknown'
        /** No answer at all: the request may or may not have landed, and the same key asks again safely. */
        | 'unreachable';
    };

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;
type Body = Partial<Record<keyof LayoutAssistantAnswer | 'error' | 'code' | 'requiredCredits' | 'remainingCredits' | 'retryAfterSeconds' | 'creditShortfall' | 'because', unknown>>;

const number = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** An answer as the page uses it: only what an answer holds, as text, whatever the body holds. */
function readAnswer(body: Body): LayoutAssistantAnswer | null {
  const docVersion = number(body.docVersion);
  if (docVersion === null || (body.outcome !== 'applied' && body.outcome !== 'answered' && body.outcome !== 'not_applied')) return null;
  const layout = body.layout as Partial<LayoutProject> | null | undefined;
  const charge = body.charge as { credits?: unknown; remainingCredits?: unknown } | null | undefined;
  return {
    outcome: body.outcome,
    reply: layoutAssistantReplyText(body.reply),
    applied: Array.isArray(body.applied) ? body.applied.filter((line): line is string => typeof line === 'string').map(layoutAssistantAppliedLine) : [],
    docVersion,
    layout: layout && typeof layout === 'object' && typeof layout.title === 'string' && typeof layout.doc === 'object' && layout.doc !== null ? (layout as LayoutProject) : null,
    problems: Array.isArray(body.problems)
      ? body.problems.flatMap((problem) => {
          const { shotId, severity, message } = (problem ?? {}) as Record<string, unknown>;
          return typeof message === 'string' ? [{ shotId: String(shotId ?? ''), severity: String(severity ?? ''), message: layoutAssistantReplyText(message) }] : [];
        })
      : [],
    charge: charge && number(charge.credits) !== null ? { credits: number(charge.credits)!, remainingCredits: number(charge.remainingCredits) } : null,
    ...(body.replayed === true ? { replayed: true as const } : {}),
  };
}

/**
 * How long the studio waits for a message's answer. The route itself ends at 120 s
 * (`maxDuration`), so past this nothing is coming: a connection that died without an error would
 * otherwise hold the studio, which refuses every edit while a message is out, until the page is
 * left. Given up, it reads as unreachable, which keeps the message's key for the retry.
 */
export const LAYOUT_ASSISTANT_CLIENT_TIMEOUT_MS = 130_000;

/**
 * The call, by the way of asking it is given. The studio gives it its api object's own
 * (`createLayoutStudioApi`, which is where it is made): it is never made beside that with a
 * `fetch` of its own, or it would not carry what the studio's other requests do.
 */
export function createLayoutAssistantClient(fetchImpl: Fetch) {
  return async function sendLayoutAssistantMessage(layoutId: string, request: LayoutAssistantRequest, idempotencyKey: string): Promise<LayoutAssistantSendAnswer> {
    if (!LAYOUT_ASSISTANT_KEY_PATTERN.test(idempotencyKey)) return { ok: false, reason: 'refused' };
    let response: Response;
    try {
      response = await fetchImpl(`/api/layouts/${encodeURIComponent(layoutId)}/assistant`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(LAYOUT_ASSISTANT_CLIENT_TIMEOUT_MS),
      });
    } catch {
      return { ok: false, reason: 'unreachable' };
    }
    const body = await readJsonResponse<Body>(response);
    if (response.ok) {
      // A 200 whose body was lost on the way (it carries the whole layout) is an answer that was
      // given: the message was very likely applied and charged.
      const answer = readAnswer(body);
      return answer ? { ok: true, answer } : { ok: false, reason: 'unknown' };
    }
    const code = typeof body.code === 'string' ? body.code : null;
    if (response.status === 402 || code === 'INSUFFICIENT_CREDITS') {
      return { ok: false, reason: 'credits', requiredCredits: number(body.requiredCredits) ?? 1, remainingCredits: number(body.remainingCredits) };
    }
    if (code === 'LAYOUT_VERSION_CONFLICT') return { ok: false, reason: 'moved', docVersion: number(body.docVersion) };
    if (code === 'LAYOUT_ASSISTANT_COOLING_DOWN') {
      return { ok: false, reason: 'coolingDown', retryAfterSeconds: number(body.retryAfterSeconds) ?? 600, slow: body.because === 'slow' };
    }
    if (response.status === 429) return { ok: false, reason: 'limited', retryAfterSeconds: number(body.retryAfterSeconds) ?? 60 };
    if (code === 'LAYOUT_ASSISTANT_IN_PROGRESS') return { ok: false, reason: 'busy' };
    if (code === 'LAYOUT_ASSISTANT_ACCOUNT_BUSY') {
      const shortfall = number(body.creditShortfall);
      return { ok: false, reason: 'accountBusy', creditShortfall: shortfall !== null && shortfall > 0 ? Math.ceil(shortfall) : null };
    }
    if (code === 'LAYOUT_ASSISTANT_KEY_USED') return { ok: false, reason: 'keyUsed' };
    if (code === 'LAYOUT_ASSISTANT_NOT_READY') return { ok: false, reason: 'notReady' };
    if (code === 'LAYOUT_ASSISTANT_LAYOUT_TOO_LARGE') return { ok: false, reason: 'tooLarge' };
    if (response.status === 401 || response.status === 403) return { ok: false, reason: 'signedOut' };
    // Only a failure the server names as nothing done may be told as that. Any other 5xx (a
    // gateway's 502 or 504 with no body of ours, or the server's own "outcome unknown") may sit
    // in front of a message that was answered.
    if (response.status >= 500) return { ok: false, reason: code === 'LAYOUT_ASSISTANT_FAILED' ? 'failed' : 'unknown' };
    return { ok: false, reason: 'refused' };
  };
}

export type LayoutAssistantSend = ReturnType<typeof createLayoutAssistantClient>;
