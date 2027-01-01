/**
 * The request each of the layout assistant's writers is sent on Kie, and where. Nothing here asks
 * anything: `layout-assistant-writer.ts` does, for the app. It imports nothing of the server's,
 * so that a script outside the app can send the same requests for a made-up layout (how the
 * assistant's cost at Kie was measured before its price was set).
 */

import { LAYOUT_ASSISTANT_LIMITS, LAYOUT_ASSISTANT_SHOW_OP, LAYOUT_ASSISTANT_WITHHELD_OPS, type LayoutAssistantWriterId } from './layout-assistant';
import { LAYOUT_OP_NAMES } from './layout-op-schemas';

export const LAYOUT_ASSISTANT_ENDPOINTS: Record<LayoutAssistantWriterId, string> = {
  'gpt-6-1-terra': 'https://api.kie.ai/codex/v1/responses',
  'gemini-3.6-flash': 'https://api.kie.ai/gemini-3-6-flash-openai/v1/chat/completions',
};

const SCHEMA_NAME = 'layout_edit';

/**
 * Terra is held to its schema strictly, and a strict schema closes every object: the operations,
 * whose fields differ by operation, travel as a JSON string (`readLayoutAssistantAnswer` opens it).
 */
const TERRA_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    reply: { type: 'string' },
    ops_json: {
      type: 'string',
      // The system prompt speaks of "ops", for both writers: this is where Terra is told what its own key holds.
      description: 'The operations ("ops") as a JSON array written out in this string: "[]" for none, "[{...}]" for one. Always an array.',
    },
  },
  required: ['reply', 'ops_json'],
} as const;

/** What the assistant may answer with: every operation but the ones withheld from it, and the one that asks for notes. */
export const LAYOUT_ASSISTANT_OP_NAMES: readonly string[] = [...LAYOUT_OP_NAMES.filter((name) => !LAYOUT_ASSISTANT_WITHHELD_OPS.includes(name)), LAYOUT_ASSISTANT_SHOW_OP];

/** Loose on purpose: the server's parser is the judge of an operation's fields. */
const GEMINI_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    // The operations the assistant is offered, as the prompt lists them: a withheld one named here
    // was an answer the service refused and a second call the creator paid for.
    ops: { type: 'array', items: { type: 'object', properties: { op: { type: 'string', enum: LAYOUT_ASSISTANT_OP_NAMES } }, required: ['op'] } },
  },
  required: ['reply', 'ops'],
} as const;

/** The request each writer is sent, exported for the tests that hold the shapes. */
export function buildLayoutAssistantRequestBody(writer: LayoutAssistantWriterId, ask: { system: string; user: string }): Record<string, unknown> {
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
