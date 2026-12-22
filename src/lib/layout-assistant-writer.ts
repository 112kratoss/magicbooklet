import 'server-only';

import { logBackendError } from '@/lib/backend-logger';
import type { LayoutAssistantWriterId } from '@/lib/layout-assistant';
import { LAYOUT_ASSISTANT_ENDPOINTS, buildLayoutAssistantRequestBody } from '@/lib/layout-assistant-request';
import { judgeTerraAnswer } from '@/lib/prompt-enhancer';
import { fetchWithProviderTimeout, isExternalServiceTimeoutError } from '@/lib/provider-fetch';

/**
 * One ask of one model for the layout assistant, on Kie: the two writers the prompt enhancer
 * uses, each in its own request and answer shape (prompt-enhancer.ts has why there are two:
 * Kie's endpoints fail in bursts, one upstream at a time).
 *
 * An ask is one request, never two: where the enhancer sends a request again without its schema
 * when the provider refuses it, this answers a failure, and the service asks the other writer.
 * So the calls of a message can be counted before any is made (`modelCalls`), and with them what
 * the message can cost.
 */

export const LAYOUT_ASSISTANT_PROVIDER_SERVICE = 'KIE layout assistant';

export { buildLayoutAssistantRequestBody };


export interface LayoutAssistantAsk {
  system: string;
  user: string;
  timeoutMs: number;
}

export type LayoutAssistantAskFailure =
  /** Kie answered with an error status, or an error in a 200. */
  | 'provider'
  | 'timeout'
  | 'network'
  /** An answer with no text, or one cut short. */
  | 'empty';

export type LayoutAssistantAskResult =
  | {
      ok: true;
      writer: LayoutAssistantWriterId;
      text: string;
      /** Kie's `credits_consumed`, where the answer says. */
      creditsConsumed: number | null;
      inputTokens: number | null;
      outputTokens: number | null;
    }
  | {
      ok: false;
      writer: LayoutAssistantWriterId;
      failure: LayoutAssistantAskFailure;
      status: number | null;
      /**
       * Kie's `credits_consumed` where an answer that could not be used names one (an answer cut
       * short, or with no text): it is billed all the same. Absent where there was no answer.
       */
      creditsConsumed?: number | null;
    };

export type LayoutAssistantAskFunction = (writer: LayoutAssistantWriterId, ask: LayoutAssistantAsk) => Promise<LayoutAssistantAskResult>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);

function readAnswer(writer: LayoutAssistantWriterId, data: unknown): { text: string; failure: LayoutAssistantAskFailure | null; inputTokens: number | null; outputTokens: number | null } {
  const usage = isRecord(data) && isRecord(data.usage) ? data.usage : {};
  if (writer === 'gpt-6-1-terra') {
    const judged = judgeTerraAnswer(data);
    return {
      text: judged.text,
      failure: judged.failure === null ? null : judged.failure === 'error' ? 'provider' : 'empty',
      inputTokens: count(usage.input_tokens),
      outputTokens: count(usage.output_tokens),
    };
  }
  const choice = isRecord(data) && Array.isArray(data.choices) ? data.choices[0] : null;
  const message = isRecord(choice) && isRecord(choice.message) ? choice.message : null;
  const text = message && typeof message.content === 'string' ? message.content.trim() : '';
  // Kie answers a failure of this endpoint as {"code", "msg"} in an HTTP 200 too.
  const failed = isRecord(data) && (isRecord(data.error) || (typeof data.code === 'number' && data.code !== 200 && !choice));
  const cutShort = isRecord(choice) && choice.finish_reason === 'length';
  return {
    text,
    failure: failed ? 'provider' : text === '' || cutShort ? 'empty' : null,
    inputTokens: count(usage.prompt_tokens),
    outputTokens: count(usage.completion_tokens),
  };
}

/** Asks one writer once. It never throws: a failure is an answer the service acts on. */
export const askLayoutAssistantWriter: LayoutAssistantAskFunction = async (writer, ask) => {
  const failed = (failure: LayoutAssistantAskFailure, status: number | null = null, creditsConsumed: number | null = null): LayoutAssistantAskResult => ({
    ok: false,
    writer,
    failure,
    status,
    ...(creditsConsumed === null ? {} : { creditsConsumed }),
  });
  const apiKey = process.env.KIE_AI_API_KEY;
  if (!apiKey) {
    logBackendError('layout_assistant_provider_key_missing', { writer });
    return failed('provider');
  }
  try {
    const response = await fetchWithProviderTimeout(
      LAYOUT_ASSISTANT_ENDPOINTS[writer],
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(buildLayoutAssistantRequestBody(writer, ask)),
      },
      ask.timeoutMs,
      fetch,
      LAYOUT_ASSISTANT_PROVIDER_SERVICE,
    );
    if (!response.ok) {
      logBackendError('layout_assistant_provider_error', { writer, status: response.status, body: (await response.text().catch(() => '')).slice(0, 500) });
      return failed('provider', response.status);
    }
    // The headers can arrive before the answer is written. A call that runs out of time while its
    // body is read was given up like any other, and is thrown to say so below; a body that is not
    // JSON is an answer that cannot be used.
    const data: unknown = await response.json().catch((error: unknown) => {
      if (isExternalServiceTimeoutError(error) || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'))) throw error;
      return null;
    });
    const answer = readAnswer(writer, data);
    if (answer.failure) {
      const creditsConsumed = isRecord(data) ? count(data.credits_consumed) : null;
      logBackendError('layout_assistant_unexpected_answer', { writer, failure: answer.failure, creditsConsumed, answer: JSON.stringify(data).slice(0, 500) });
      // What it cost is kept where Kie says: an answer that was cut short is billed, whoever answers after.
      return failed(answer.failure, response.status, creditsConsumed);
    }
    return {
      ok: true,
      writer,
      text: answer.text,
      creditsConsumed: isRecord(data) ? count(data.credits_consumed) : null,
      inputTokens: answer.inputTokens,
      outputTokens: answer.outputTokens,
    };
  } catch (error) {
    logBackendError('layout_assistant_provider_unreachable', { writer, error });
    const timedOut = isExternalServiceTimeoutError(error) || (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError'));
    return failed(timedOut ? 'timeout' : 'network');
  }
};
