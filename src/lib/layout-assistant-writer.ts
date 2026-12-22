import 'server-only';

import { logBackendError } from '@/lib/backend-logger';
import { LAYOUT_ASSISTANT_LIMITS, type LayoutAssistantWriterId } from '@/lib/layout-assistant';
import { LAYOUT_OP_NAMES } from '@/lib/layout-op-schemas';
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

const TERRA_ENDPOINT = 'https://api.kie.ai/codex/v1/responses';
const GEMINI_ENDPOINT = 'https://api.kie.ai/gemini-3-6-flash-openai/v1/chat/completions';
const SCHEMA_NAME = 'layout_edit';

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
  | { ok: false; writer: LayoutAssistantWriterId; failure: LayoutAssistantAskFailure; status: number | null };

export type LayoutAssistantAskFunction = (writer: LayoutAssistantWriterId, ask: LayoutAssistantAsk) => Promise<LayoutAssistantAskResult>;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const count = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null);

/**
 * Terra is held to its schema strictly, and a strict schema closes every object: the operations,
 * whose fields differ by operation, travel as a JSON string (`readLayoutAssistantAnswer` opens it).
 */
const TERRA_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: { reply: { type: 'string' }, ops_json: { type: 'string' } },
  required: ['reply', 'ops_json'],
} as const;

/** Loose on purpose: the server's parser is the judge of an operation's fields. */
const GEMINI_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    ops: { type: 'array', items: { type: 'object', properties: { op: { type: 'string', enum: LAYOUT_OP_NAMES } }, required: ['op'] } },
  },
  required: ['reply', 'ops'],
} as const;

/** The request each writer is sent, exported for the tests that hold the shapes. */
export function buildLayoutAssistantRequestBody(writer: LayoutAssistantWriterId, ask: Pick<LayoutAssistantAsk, 'system' | 'user'>): Record<string, unknown> {
  if (writer === 'gpt-6-1-terra') {
    return {
      model: 'gpt-6-1-terra',
      stream: false,
      input: [
        { role: 'system', content: [{ type: 'input_text', text: ask.system }] },
        { role: 'user', content: [{ type: 'input_text', text: ask.user }] },
      ],
      // Operations against a schema need no reasoning pass, as the enhancer's plans do not.
      reasoning: { effort: 'none' },
      max_output_tokens: LAYOUT_ASSISTANT_LIMITS.outputTokens,
      text: { format: { type: 'json_schema', name: SCHEMA_NAME, strict: true, schema: TERRA_SCHEMA } },
    };
  }
  return {
    messages: [
      { role: 'system', content: [{ type: 'text', text: ask.system }] },
      { role: 'user', content: [{ type: 'text', text: ask.user }] },
    ],
    stream: false,
    include_thoughts: false,
    reasoning_effort: 'low',
    max_tokens: LAYOUT_ASSISTANT_LIMITS.outputTokens,
    response_format: { type: 'json_schema', json_schema: { name: SCHEMA_NAME, schema: GEMINI_SCHEMA } },
  };
}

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
  const failed = (failure: LayoutAssistantAskFailure, status: number | null = null): LayoutAssistantAskResult => ({ ok: false, writer, failure, status });
  const apiKey = process.env.KIE_AI_API_KEY;
  if (!apiKey) {
    logBackendError('layout_assistant_provider_key_missing', { writer });
    return failed('provider');
  }
  try {
    const response = await fetchWithProviderTimeout(
      writer === 'gpt-6-1-terra' ? TERRA_ENDPOINT : GEMINI_ENDPOINT,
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
    const data: unknown = await response.json().catch(() => null);
    const answer = readAnswer(writer, data);
    if (answer.failure) {
      logBackendError('layout_assistant_unexpected_answer', { writer, failure: answer.failure, answer: JSON.stringify(data).slice(0, 500) });
      return failed(answer.failure, response.status);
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
    return failed(isExternalServiceTimeoutError(error) ? 'timeout' : 'network');
  }
};
