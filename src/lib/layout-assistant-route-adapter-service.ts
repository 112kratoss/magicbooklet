import 'server-only';

import { NextResponse } from 'next/server';

import { applyPrivateNoStoreApiResponseHeaders } from '@/lib/api-cache';
import { logBackendError } from '@/lib/backend-logger';
import {
  BackendRateLimitError,
  LAYOUT_ASSISTANT_RATE_LIMIT,
  LAYOUT_ASSISTANT_UNPAID_RATE_LIMIT,
  createBackendRateLimitResponse,
  enforceBackendRateLimit,
  refundBackendRateLimit,
  type BackendRateLimitState,
} from '@/lib/backend-rate-limit';
import { LAYOUT_ASSISTANT_LIMITS } from '@/lib/layout-assistant';
import { answerLayoutAssistantMessage } from '@/lib/layout-assistant-service';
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

/** Said while the allowance for messages that were charged nothing is used up. The page words it itself, with the minutes. */
const coolingDown = (error: BackendRateLimitError) =>
  NextResponse.json(
    {
      error: 'The assistant could not answer several times running. Give it a few minutes, then try again.',
      code: 'LAYOUT_ASSISTANT_COOLING_DOWN',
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
      const auth = await resolved.authenticateRequest(request);
      if (auth instanceof Response) return respond(auth);
      const serviceClient = resolved.createServiceClient();
      try {
        await resolved.enforceBackendRateLimit(serviceClient, { ...LAYOUT_ASSISTANT_RATE_LIMIT, key: auth.userId });
      } catch (error) {
        if (error instanceof BackendRateLimitError) return respond(createBackendRateLimitResponse(error));
        logBackendError('failed_to_enforce_layout_assistant_rate_limit', { error });
        return respond(NextResponse.json({ error: 'Something went wrong. Try again.', code: 'LAYOUT_ASSISTANT_FAILED' }, { status: 500 }));
      }
      const body = await readBody(request);
      if (!body.ok) return respond(body.response);
      const { id } = await context.params;
      // A message that asks a model and is charged nothing costs its sender nothing and may cost
      // us every call it made. One is counted for each message before anybody is asked, so that
      // several at once are held to the allowance too, and given back unless that is how it ended.
      const unpaid = { ...LAYOUT_ASSISTANT_UNPAID_RATE_LIMIT, key: auth.userId };
      let counted: BackendRateLimitState;
      try {
        counted = await resolved.enforceBackendRateLimit(serviceClient, unpaid);
      } catch (error) {
        if (error instanceof BackendRateLimitError) return respond(coolingDown(error));
        logBackendError('failed_to_enforce_layout_assistant_unpaid_limit', { error });
        return respond(NextResponse.json({ error: 'Something went wrong. Try again.', code: 'LAYOUT_ASSISTANT_FAILED' }, { status: 500 }));
      }
      try {
        const { unpaidAsk, ...result } = await resolved.answerLayoutAssistantMessage({
          supabase: auth.supabase,
          serviceClient,
          userId: auth.userId,
          projectId: id,
          body: body.value,
          idempotencyKey: request.headers.get('Idempotency-Key'),
        });
        if (unpaidAsk !== true) {
          try {
            await resolved.refundBackendRateLimit(serviceClient, { scope: unpaid.scope, key: unpaid.key, windowSeconds: unpaid.windowSeconds, resetAt: counted.resetAt });
          } catch (error) {
            // The count stays: a creator whose messages work is then nearer the cool-down than they should be.
            logBackendError('failed_to_refund_layout_assistant_unpaid_limit', { error });
          }
        }
        return respond(NextResponse.json(result.body, { status: result.status }));
      } catch (error) {
        // The count stays here too: what the message asked and cost is not known.
        // The service answers its own failures. One it did not foresee is still the assistant's to
        // say, in JSON the page reads, and not the platform's bare page: what became of the layout
        // and the hold is not known here, so it claims nothing about them.
        logBackendError('layout_assistant_route_failed', { error });
        return respond(NextResponse.json({ error: 'The assistant could not answer. Try again.', code: 'LAYOUT_ASSISTANT_FAILED' }, { status: 500 }));
      }
    },
  };
}
