// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LAYOUT_ASSISTANT_LIMITS, LAYOUT_ASSISTANT_WITHHELD_OPS } from '@/lib/layout-assistant';
import { askLayoutAssistantWriter, buildLayoutAssistantRequestBody, LAYOUT_ASSISTANT_PROVIDER_SERVICE } from '@/lib/layout-assistant-writer';
import { LAYOUT_OP_NAMES } from '@/lib/layout-op-schemas';

const fetchWithProviderTimeout = vi.hoisted(() => vi.fn());
vi.mock('@/lib/provider-fetch', async (original) => ({
  ...(await original<typeof import('@/lib/provider-fetch')>()),
  fetchWithProviderTimeout,
}));
vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn(), logBackendInfo: vi.fn() }));

const ASK = { system: 'SYSTEM', user: 'USER', timeoutMs: 20_000 };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/** Kie's Responses answer of GPT 6.1 Terra, as the enhancer reads it. */
const terraAnswer = (text: string, more: Record<string, unknown> = {}) => ({
  id: 'resp_1',
  status: 'completed',
  output: [
    { type: 'reasoning', summary: [] },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] },
  ],
  usage: { input_tokens: 9_120, output_tokens: 310, total_tokens: 9_430 },
  credits_consumed: 0.64,
  ...more,
});
/** Kie's chat completions answer of Gemini 3.6 Flash. */
const geminiAnswer = (content: string, more: Record<string, unknown> = {}) => ({
  id: 'chatcmpl-1',
  object: 'chat.completion',
  choices: [{ index: 0, finish_reason: 'stop', message: { role: 'assistant', content } }],
  usage: { prompt_tokens: 9_400, completion_tokens: 280, total_tokens: 9_680 },
  credits_consumed: 0.49,
  ...more,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('KIE_AI_API_KEY', 'test-key-not-a-real-one');
});
afterEach(() => vi.unstubAllEnvs());

describe('the request each writer is sent', () => {
  it('is Terra\'s Responses shape, held strictly to a reply and its operations as a string, with its answer capped', () => {
    expect(buildLayoutAssistantRequestBody('gpt-6-1-terra', ASK)).toEqual({
      model: 'gpt-6-1-terra',
      stream: false,
      input: [
        { role: 'system', content: [{ type: 'input_text', text: 'SYSTEM' }] },
        { role: 'user', content: [{ type: 'input_text', text: 'USER' }] },
      ],
      reasoning: { effort: 'none' },
      max_output_tokens: LAYOUT_ASSISTANT_LIMITS.outputTokens,
      text: {
        format: {
          type: 'json_schema',
          name: 'layout_edit',
          strict: true,
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              reply: { type: 'string' },
              // Told there what the string holds: the system prompt speaks of "ops".
              ops_json: { type: 'string', description: expect.stringContaining('JSON array') },
            },
            required: ['reply', 'ops_json'],
          },
        },
      },
    });
  });

  it('is Gemini\'s chat completions shape, with the operations\' names as the schema\'s only rule, and its answer capped', () => {
    const body = buildLayoutAssistantRequestBody('gemini-3.6-flash', ASK) as { messages: unknown; max_tokens: number; response_format: { json_schema: { schema: { properties: { ops: { items: { properties: { op: { enum: string[] } } } } } } } } };
    expect(body).toMatchObject({
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'SYSTEM' }] },
        { role: 'user', content: [{ type: 'text', text: 'USER' }] },
      ],
      stream: false,
      include_thoughts: false,
      reasoning_effort: 'low',
      max_tokens: LAYOUT_ASSISTANT_LIMITS.outputTokens,
    });
    // What the assistant is offered and no more: a withheld operation named here was an answer
    // the service refused, and a second call the creator paid for.
    const offered = body.response_format.json_schema.schema.properties.ops.items.properties.op.enum;
    // And the one that asks for the fields of operations the message only names.
    expect(offered).toEqual([...LAYOUT_OP_NAMES.filter((name) => !LAYOUT_ASSISTANT_WITHHELD_OPS.includes(name)), 'show_operations']);
    expect(offered).toHaveLength(LAYOUT_OP_NAMES.length - 2 + 1);
    expect(offered).not.toContain('create_shot');
    expect(offered).not.toContain('create_scene');
  });
});

describe('one ask of one writer', () => {
  it('goes to Kie once, under the assistant\'s own service name and the time it was given', async () => {
    fetchWithProviderTimeout.mockResolvedValueOnce(json(terraAnswer('{"reply":"Done.","ops_json":"[]"}')));
    const answer = await askLayoutAssistantWriter('gpt-6-1-terra', ASK);
    expect(answer).toEqual({ ok: true, writer: 'gpt-6-1-terra', text: '{"reply":"Done.","ops_json":"[]"}', creditsConsumed: 0.64, inputTokens: 9_120, outputTokens: 310 });
    expect(fetchWithProviderTimeout).toHaveBeenCalledTimes(1);
    const [url, init, timeoutMs, , service] = fetchWithProviderTimeout.mock.calls[0];
    expect(url).toBe('https://api.kie.ai/codex/v1/responses');
    expect(init).toMatchObject({ method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-key-not-a-real-one' } });
    expect(JSON.parse(init.body)).toEqual(buildLayoutAssistantRequestBody('gpt-6-1-terra', ASK));
    expect(timeoutMs).toBe(20_000);
    expect(service).toBe(LAYOUT_ASSISTANT_PROVIDER_SERVICE);
  });

  it('reads Gemini\'s answer, and what it used', async () => {
    fetchWithProviderTimeout.mockResolvedValueOnce(json(geminiAnswer('{"reply":"Done.","ops":[]}')));
    expect(await askLayoutAssistantWriter('gemini-3.6-flash', ASK)).toEqual({
      ok: true,
      writer: 'gemini-3.6-flash',
      text: '{"reply":"Done.","ops":[]}',
      creditsConsumed: 0.49,
      inputTokens: 9_400,
      outputTokens: 280,
    });
    expect(fetchWithProviderTimeout.mock.calls[0][0]).toBe('https://api.kie.ai/gemini-3-6-flash-openai/v1/chat/completions');
  });

  it('says nothing of what a call used where Kie does not', async () => {
    fetchWithProviderTimeout.mockResolvedValueOnce(json({ ...terraAnswer('{"reply":"x","ops_json":"[]"}'), usage: undefined, credits_consumed: undefined }));
    expect(await askLayoutAssistantWriter('gpt-6-1-terra', ASK)).toMatchObject({ ok: true, creditsConsumed: null, inputTokens: null, outputTokens: null });
  });

  it('is a failure, never a second request, when Kie refuses, errs in a 200, answers nothing or is cut short', async () => {
    const cases: Array<[string, 'gpt-6-1-terra' | 'gemini-3.6-flash', Response, string, number | null]> = [
      ['a 500', 'gpt-6-1-terra', json({ code: 500, msg: 'Server exception' }, 500), 'provider', 500],
      // The enhancer sends such a request again without its schema: here the other writer is asked instead.
      ['a refused schema', 'gemini-3.6-flash', json({ error: { message: 'response_format is not supported' } }, 400), 'provider', 400],
      ['an error in a 200', 'gpt-6-1-terra', json({ error: { message: 'upstream failed' } }), 'provider', 200],
      ['Kie\'s envelope in a 200', 'gemini-3.6-flash', json({ code: 500, msg: 'Server exception, please try again later' }), 'provider', 200],
      ['an answer cut short', 'gpt-6-1-terra', json(terraAnswer('{"reply":"Do', { status: 'incomplete' })), 'empty', 200],
      ['an answer at its token cap', 'gemini-3.6-flash', json(geminiAnswer('{"reply":"Do', { choices: [{ index: 0, finish_reason: 'length', message: { role: 'assistant', content: '{"reply":"Do' } }] })), 'empty', 200],
      ['no text', 'gemini-3.6-flash', json(geminiAnswer('   ')), 'empty', 200],
      ['a body that is not JSON', 'gpt-6-1-terra', new Response('<html>bad gateway</html>', { status: 200 }), 'empty', 200],
    ];
    for (const [name, writer, response, failure, status] of cases) {
      fetchWithProviderTimeout.mockReset();
      fetchWithProviderTimeout.mockResolvedValueOnce(response);
      const result = await askLayoutAssistantWriter(writer, ASK);
      expect(result, name).toMatchObject({ ok: false, writer, failure, status });
      // What a refusal cost is said only where Kie's answer says it.
      if (!result.ok && failure === 'provider' && status !== 200) expect(result, name).not.toHaveProperty('creditsConsumed');
      expect(fetchWithProviderTimeout, name).toHaveBeenCalledTimes(1);
    }
  });

  it('keeps what Kie says a cut-short answer cost: it is billed, whoever answers after', async () => {
    fetchWithProviderTimeout.mockResolvedValueOnce(json({ ...terraAnswer('{"reply":"Do', { status: 'incomplete' }), credits_consumed: 1.8 }));
    expect(await askLayoutAssistantWriter('gpt-6-1-terra', ASK)).toMatchObject({ ok: false, failure: 'empty', creditsConsumed: 1.8 });
    fetchWithProviderTimeout.mockResolvedValueOnce(
      json({ ...geminiAnswer('{"reply":"Do', { choices: [{ index: 0, finish_reason: 'length', message: { role: 'assistant', content: '{"reply":"Do' } }] }), credits_consumed: 2.7 }),
    );
    expect(await askLayoutAssistantWriter('gemini-3.6-flash', ASK)).toMatchObject({ ok: false, failure: 'empty', creditsConsumed: 2.7 });
  });

  // Round two of the money review: Kie can send its headers before the answer is written, and a
  // call that then runs out of time was read as "no text", so it was neither counted nor charged.
  it('is a call given up, not an empty answer, when the time runs out while its body is read', async () => {
    const { ExternalServiceTimeoutError } = await import('@/lib/provider-fetch');
    for (const thrown of [new ExternalServiceTimeoutError('KIE layout assistant', 45_000), Object.assign(new Error('The operation was aborted'), { name: 'AbortError' })]) {
      const response = new Response(null, { status: 200 });
      response.json = async () => {
        throw thrown;
      };
      fetchWithProviderTimeout.mockResolvedValueOnce(response);
      expect(await askLayoutAssistantWriter('gpt-6-1-terra', ASK)).toEqual({ ok: false, writer: 'gpt-6-1-terra', failure: 'timeout', status: null });
    }
    // A body that is simply not JSON is still an answer that cannot be used.
    fetchWithProviderTimeout.mockResolvedValueOnce(new Response('<html>bad gateway</html>', { status: 200 }));
    expect(await askLayoutAssistantWriter('gpt-6-1-terra', ASK)).toMatchObject({ ok: false, failure: 'empty' });
  });

  it('is a failure when Kie cannot be reached or does not answer in time', async () => {
    fetchWithProviderTimeout.mockRejectedValueOnce(new TypeError('fetch failed'));
    expect(await askLayoutAssistantWriter('gpt-6-1-terra', ASK)).toEqual({ ok: false, writer: 'gpt-6-1-terra', failure: 'network', status: null });
    const { ExternalServiceTimeoutError } = await import('@/lib/provider-fetch');
    fetchWithProviderTimeout.mockRejectedValueOnce(new ExternalServiceTimeoutError('KIE layout assistant', 20_000));
    expect(await askLayoutAssistantWriter('gemini-3.6-flash', ASK)).toMatchObject({ ok: false, failure: 'timeout' });
  });

  it('asks nobody without a key', async () => {
    vi.stubEnv('KIE_AI_API_KEY', '');
    expect(await askLayoutAssistantWriter('gpt-6-1-terra', ASK)).toEqual({ ok: false, writer: 'gpt-6-1-terra', failure: 'provider', status: null });
    expect(fetchWithProviderTimeout).not.toHaveBeenCalled();
  });
});
