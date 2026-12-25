import 'server-only';

import { NextResponse } from 'next/server';

import { applyPrivateNoStoreApiResponseHeaders } from '@/lib/api-cache';
import { logBackendError } from '@/lib/backend-logger';
import {
  BackendRateLimitError,
  LAYOUT_ASSISTANT_GIVEN_UP_DAILY_RATE_LIMIT,
  LAYOUT_ASSISTANT_GIVEN_UP_RATE_LIMIT,
  LAYOUT_ASSISTANT_RATE_LIMIT,
  LAYOUT_ASSISTANT_UNPAID_RATE_LIMIT,
  createBackendRateLimitResponse,
  enforceBackendRateLimit,
  refundBackendRateLimit,
} from '@/lib/backend-rate-limit';
import { requireRegisteredUser } from '@/lib/account-identity';
import { LAYOUT_ASSISTANT_LIMITS } from '@/lib/layout-assistant';
import { answerLayoutAssistantMessage } from '@/lib/layout-assistant-service';
import { withLayoutFeatures } from '@/lib/layout-features';
import { authenticateRequest, createServiceClient } from '@/lib/server-helpers';

/**
 * HTTP for `POST /api/layouts/[id]/assistant`: who is asking, how often, how large the body is,
 * and the answer's status and headers. What a message is and what it costs is the service's.
 *
 * For a registered account (`src/lib/route-identity-policy.ts`; the proxy refuses a guest before
 * the handler runs). The body is small by its nature, a message and a few earlier turns, so it is
 * held to a size of its own and not to a layout's: the document is never sent here.
 */

export type LayoutAssistantRouteAdapterDependencies = {
  authenticateRequest?: typeof authenticateRequest;
  createServiceClient?: typeof createServiceClient;
  enforceBackendRateLimit?: typeof enforceBackendRateLimit;
  refundBackendRateLimit?: typeof refundBackendRateLimit;
  answerLayoutAssistantMessage?: typeof answerLayoutAssistantMessage;
};

/**
 * This request did nothing that is known, and the message it carries may be a repeat of one that
 * was applied and charged: it says neither that something changed nor that nothing did.
 */
const unknownOutcome = () => NextResponse.json({ error: 'The assistant could not answer. Try again.', code: 'LAYOUT_ASSISTANT_OUTCOME_UNKNOWN' }, { status: 500 });

/** Said while an allowance (messages that were charged nothing, calls that were given up) is used up. The page words it itself, with the time. */
const coolingDown = (error: BackendRateLimitError, because: 'unanswered' | 'slow') =>
  NextResponse.json(
    {
      error:
        because === 'slow'
          ? 'The assistant has been slow to answer. Give it a while, then try again.'
          : 'The assistant could not answer several times running. Give it a few minutes, then try again.',
      code: 'LAYOUT_ASSISTANT_COOLING_DOWN',
      // Which allowance is used up: messages that were charged nothing, or calls that were given
      // up at their timeout, which messages that were answered and paid for add to as well.
      because,
      retryAfterSeconds: error.retryAfterSeconds,
    },
    { status: 429, headers: { 'Retry-After': String(error.retryAfterSeconds) } },
  );

/** A message, its history at their caps in four-byte characters, and the envelope. */
export const LAYOUT_ASSISTANT_REQUEST_BYTES =
  4 * (LAYOUT_ASSISTANT_LIMITS.messageCharacters + LAYOUT_ASSISTANT_LIMITS.historyTurns * LAYOUT_ASSISTANT_LIMITS.historyTurnCharacters) + 4_000;

const invalid = (error: string, status: 400 | 413 = 400) =>
  NextResponse.json({ error, code: 'LAYOUT_ASSISTANT_REQUEST_INVALID' }, { status });

async function readBody(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  const tooLarge = () => ({ ok: false as const, response: invalid('The request is too large.', 413) });
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > LAYOUT_ASSISTANT_REQUEST_BYTES) return tooLarge();
  const text = await request.text().catch(() => null);
  if (text === null) return { ok: false, response: invalid('The request body must be a JSON object.') };
  if (text.length > LAYOUT_ASSISTANT_REQUEST_BYTES || new TextEncoder().encode(text).length > LAYOUT_ASSISTANT_REQUEST_BYTES) return tooLarge();
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, response: invalid('The request body must be a JSON object.') };
  }
}

type Context = { params: Promise<{ id: string }> };

export function createLayoutAssistantRouteHandlers({ dependencies }: { dependencies?: LayoutAssistantRouteAdapterDependencies } = {}) {
  const resolved = {
    authenticateRequest: dependencies?.authenticateRequest ?? authenticateRequest,
    createServiceClient: dependencies?.createServiceClient ?? createServiceClient,
    enforceBackendRateLimit: dependencies?.enforceBackendRateLimit ?? enforceBackendRateLimit,
    refundBackendRateLimit: dependencies?.refundBackendRateLimit ?? refundBackendRateLimit,
    answerLayoutAssistantMessage: dependencies?.answerLayoutAssistantMessage ?? answerLayoutAssistantMessage,
  };
  return {
    async POST(request: Request, context: Context): Promise<Response> {
      const respond = (response: Response) => applyPrivateNoStoreApiResponseHeaders(response, request);
      // Registered accounts alone, said here as well as at the proxy: the proxy finds a route's rule
      // by the path as it was sent, and a path with a letter percent-encoded finds none.
      const auth = await resolved.authenticateRequest(request, { requireIdentity: requireRegisteredUser });
      if (auth instanceof Response) return respond(auth);
      const serviceClient = resolved.createServiceClient();
      try {
        await resolved.enforceBackendRateLimit(serviceClient, { ...LAYOUT_ASSISTANT_RATE_LIMIT, key: auth.userId });
      } catch (error) {
        if (error instanceof BackendRateLimitError) return respond(createBackendRateLimitResponse(error));
        logBackendError('failed_to_enforce_layout_assistant_rate_limit', { error });
        return respond(unknownOutcome());
      }
      const body = await readBody(request);
      if (!body.ok) return respond(body.response);
      const { id } = await context.params;
      // Three counts of what a message can cost us without its sender paying, each made before
      // anybody is asked, so that several messages at once are held to them too, and given back
      // unless that is how the message ended:
      // - a message that asks a model and is charged nothing (no writer answered, the batch was
      //   refused twice, the layout moved on, it failed);
      // - a call that was given up at its timeout, in ten minutes and in a day, whatever became of
      //   the message: Kie may write such a call on and bill it.
      const ask = { supabase: auth.supabase, serviceClient, userId: auth.userId, projectId: id, body: body.value, idempotencyKey: request.headers.get('Idempotency-Key') };
      type Count = { limit: { scope: string; key: string; limit: number; windowSeconds: number }; resetAt: string };
      const giveBack = async (counts: readonly Count[]): Promise<void> => {
        for (const { limit, resetAt } of counts) {
          try {
            await resolved.refundBackendRateLimit(serviceClient, { scope: limit.scope, key: limit.key, windowSeconds: limit.windowSeconds, resetAt });
          } catch (error) {
            // The count stays: a creator whose messages work is then nearer the cool-down than they should be.
            logBackendError('failed_to_refund_layout_assistant_allowance', { error, scope: limit.scope });
          }
        }
      };
      const counts: Count[] = [];
      for (const allowance of [LAYOUT_ASSISTANT_UNPAID_RATE_LIMIT, LAYOUT_ASSISTANT_GIVEN_UP_RATE_LIMIT, LAYOUT_ASSISTANT_GIVEN_UP_DAILY_RATE_LIMIT]) {
        const limit = { ...allowance, key: auth.userId };
        try {
          counts.push({ limit, resetAt: (await resolved.enforceBackendRateLimit(serviceClient, limit)).resetAt });
        } catch (error) {
          // This message asks nobody: what was counted for it is given back.
          await giveBack(counts);
          if (!(error instanceof BackendRateLimitError)) {
            logBackendError('failed_to_enforce_layout_assistant_allowance', { error, scope: limit.scope });
            return respond(unknownOutcome());
          }
          // A message that was already answered and paid for is still answered, from the ledger:
          // the cool-down is for asking a model, and this asks none.
          try {
            const repeat = await resolved.answerLayoutAssistantMessage({ ...ask, repeatOnly: true });
            if (repeat.notARepeat !== true) return respond(NextResponse.json(withLayoutFeatures(repeat.body), { status: repeat.status }));
          } catch (failure) {
            logBackendError('layout_assistant_repeat_lookup_failed', { error: failure });
          }
          return respond(coolingDown(error, allowance === LAYOUT_ASSISTANT_UNPAID_RATE_LIMIT ? 'unanswered' : 'slow'));
        }
      }
      const [unpaid, ...givenUp] = counts;
      try {
        const result = await resolved.answerLayoutAssistantMessage(ask);
        if (result.unpaidAsk !== true) await giveBack([unpaid]);
        const abandoned = result.abandonedCalls ?? 0;
        if (abandoned === 0) await giveBack(givenUp);
        // One was counted before the message: a second given-up call of it is counted now. Over
        // the allowance it is counted to the allowance, which is all that is asked of it.
        for (let more = 1; more < abandoned; more++) {
          for (const { limit } of givenUp) {
            try {
              await resolved.enforceBackendRateLimit(serviceClient, limit);
            } catch (error) {
              if (!(error instanceof BackendRateLimitError)) logBackendError('failed_to_count_layout_assistant_given_up_call', { error, scope: limit.scope });
            }
          }
        }
        return respond(NextResponse.json(withLayoutFeatures(result.body), { status: result.status }));
      } catch (error) {
        // The counts stay here too: what the message asked and cost is not known.
        // The service answers its own failures. One it did not foresee is still the assistant's to
        // say, in JSON the page reads, and not the platform's bare page: what became of the layout
        // and the hold is not known here, so it claims nothing about them.
        logBackendError('layout_assistant_route_failed', { error });
        return respond(unknownOutcome());
      }
    },
  };
}
