import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  callPromptEnhancer,
  PROMPT_ENHANCER_FALLBACK_MODEL,
  PROMPT_ENHANCER_HEDGE_AFTER_MS,
} from '@/lib/prompt-enhancer';

/**
 * The enhancer's second writer. Kie's Gemini endpoint fails in bursts (on 2026-12-14 a run of
 * live probes lost cases with both asks answered `{"code":500,"msg":"internal error"}`), and
 * asking the same endpoint again meets the same burst. So an ask that failed on Kie's side is
 * followed by one to another upstream at Kie, GPT 6.1 Terra on the Responses endpoint, whose
 * request and answer have another shape.
 */

const GEMINI = 'https://api.kie.ai/gemini-3-6-flash-openai/v1/chat/completions';
const TERRA = 'https://api.kie.ai/codex/v1/responses';

const geminiAnswer = (content: string) => new Response(
  JSON.stringify({ choices: [{ message: { content } }] }),
  { status: 200, headers: { 'Content-Type': 'application/json' } },
);

/** Kie's Responses envelope, as read from a live call on 2026-12-14. */
const terraAnswer = (text: string, extra: Record<string, unknown> = {}) => new Response(
  JSON.stringify({
    object: 'response',
    status: 'completed',
    model: 'gpt-6.1-terra',
    output: [
      { type: 'reasoning', id: 'rs_1', summary: [] },
      { type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] },
    ],
    usage: { input_tokens: 1415, output_tokens: 231, total_tokens: 1646 },
    credits_consumed: 0.08,
    ...extra,
  }),
  { status: 200, headers: { 'Content-Type': 'application/json' } },
);

const hangUntilAborted = (init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
  init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
});

interface Sent {
  url: string;
  body: Record<string, unknown>;
  signal: AbortSignal;
}

function stubFetch(respond: (sent: Sent, index: number) => Response | Promise<Response>): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = { url: String(input), body: JSON.parse(String(init?.body)), signal: init!.signal! };
    sent.push(request);
    return respond(request, sent.length - 1);
  }));
  return sent;
}

describe('the enhancer’s second writer', () => {
  let deadlines: AbortController[];

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.stubEnv('KIE_AI_API_KEY', 'test-key');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    // Each send's deadline is a signal the test ends by hand.
    deadlines = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
      const deadline = new AbortController();
      deadlines.push(deadline);
      return deadline.signal;
    });
  });

  /** Ends every ask still waiting, as the deadline would. */
  const passTheDeadline = () => {
    for (const deadline of deadlines) {
      deadline.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError'));
    }
  };

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it.each([
    ['a 500', () => new Response('internal error, please try again later', { status: 500 })],
    ['a 524 from Cloudflare', () => new Response('timeout', { status: 524 })],
    ['a server error wrapped in a 200', () => new Response(JSON.stringify({ code: 500, msg: 'internal error' }), { status: 200 })],
  ])('is asked when Gemini fails on Kie’s side with %s', async (_what, failure) => {
    const sent = stubFetch((_request, index) => (index === 0 ? failure() : terraAnswer('{"sceneGoal":"from Terra"}')));

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"from Terra"}' });
    expect(sent.map((request) => request.url)).toEqual([GEMINI, TERRA]);
  });

  it('is sent the same system prompt, user prompt, pictures and plan schema, in the Responses shape', async () => {
    const schema = { type: 'object', additionalProperties: false, required: ['sceneGoal'], properties: { sceneGoal: { type: 'string' } } };
    const sent = stubFetch((_request, index) => (
      index === 0 ? new Response('internal error', { status: 503 }) : terraAnswer('{"sceneGoal":"ok"}')
    ));

    await callPromptEnhancer('the system prompt', 'the user prompt', {
      deadlineMs: 45_000,
      responseSchema: schema,
      imageUrls: ['https://example.com/frame.jpg'],
    });

    expect(PROMPT_ENHANCER_FALLBACK_MODEL).toBe('gpt-6-1-terra');
    expect(sent[1].body).toEqual({
      model: 'gpt-6-1-terra',
      stream: false,
      input: [
        { role: 'system', content: [{ type: 'input_text', text: 'the system prompt' }] },
        {
          role: 'user',
          content: [
            { type: 'input_text', text: 'the user prompt' },
            { type: 'input_image', image_url: 'https://example.com/frame.jpg' },
          ],
        },
      ],
      reasoning: { effort: 'none' },
      text: { format: { type: 'json_schema', name: 'prompt_plan', strict: true, schema } },
    });
  });

  it('asks for no schema where the plan has none', async () => {
    const sent = stubFetch((_request, index) => (
      index === 0 ? new Response('internal error', { status: 500 }) : terraAnswer('Plain rewritten prompt.')
    ));

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .resolves.toEqual({ enhancedPrompt: 'Plain rewritten prompt.' });
    expect(sent[1].body).not.toHaveProperty('text');
  });

  it('is asked again without the schema when it refuses the schema', async () => {
    const sent = stubFetch((_request, index) => {
      if (index === 0) return new Response('internal error', { status: 500 });
      return index === 1
        ? new Response(JSON.stringify({ error: { type: 'invalid_request_error', message: 'bad schema' } }), { status: 400 })
        : terraAnswer('{"sceneGoal":"unconstrained"}');
    });

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000, responseSchema: { type: 'object' } }))
      .resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"unconstrained"}' });
    expect(sent.map((request) => request.url)).toEqual([GEMINI, TERRA, TERRA]);
    expect(sent[1].body).toHaveProperty('text');
    expect(sent[2].body).not.toHaveProperty('text');
  });

  it.each([
    ['an error envelope in a 200', () => new Response(JSON.stringify({ code: 500, msg: 'internal error' }), { status: 200 })],
    ['an error object', () => new Response(JSON.stringify({ error: { type: 'server_error', message: 'boom' } }), { status: 200 })],
    ['an answer cut short', () => terraAnswer('{"sceneGoal":"half', { status: 'incomplete' })],
    ['an answer with no text', () => terraAnswer('')],
    ['a 502', () => new Response('bad gateway', { status: 502 })],
  ])('failing too with %s, the first ask’s failure is the one reported', async (_what, failure) => {
    const sent = stubFetch((_request, index) => (
      index === 0 ? new Response('first failure', { status: 503 }) : failure()
    ));

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .rejects.toThrow('Kie API returned 503: first failure');
    expect(sent.map((request) => request.url)).toEqual([GEMINI, TERRA]);
  });

  it.each([
    ['an empty balance', () => new Response('insufficient balance', { status: 402 })],
    ['a rate limit', () => new Response('rate limited', { status: 429 })],
    ['a field Kie rejects', () => new Response('bad field', { status: 422 })],
    ['an answer with no content and no code, which may be a refusal of the prompt', () => new Response(JSON.stringify({ choices: [{ message: { content: null } }] }), { status: 200 })],
  ])('is not asked after %s', async (_what, failure) => {
    const sent = stubFetch(() => failure());

    const outcome = expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 })).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(45_000);
    await outcome;
    expect(sent.map((request) => request.url)).toEqual([GEMINI]);
  });

  it('is not asked when too little of the deadline is left to be answered', async () => {
    const sent = stubFetch(() => new Response('internal error', { status: 500 }));

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 1_500 }))
      .rejects.toThrow('Kie API returned 500: internal error');
    expect(sent).toHaveLength(1);
  });

  it('a slow Gemini is still asked again as before, and the second writer is asked if one of the two then fails', async () => {
    const sent = stubFetch((request, index) => {
      if (index === 0) return hangUntilAborted({ signal: request.signal });
      return index === 1 ? new Response('internal error', { status: 500 }) : terraAnswer('{"sceneGoal":"third"}');
    });

    const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });
    await vi.advanceTimersByTimeAsync(PROMPT_ENHANCER_HEDGE_AFTER_MS);

    await expect(enhanced).resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"third"}' });
    expect(sent.map((request) => request.url)).toEqual([GEMINI, GEMINI, TERRA]);
    // The ask that never answered is let go.
    expect(sent[0].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('asks three times at most', async () => {
    const sent = stubFetch((request, index) => (
      index === 0 ? hangUntilAborted({ signal: request.signal }) : new Response('internal error', { status: 500 })
    ));

    const outcome = expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .rejects.toMatchObject({ name: 'ExternalServiceTimeoutError' });
    await vi.advanceTimersByTimeAsync(PROMPT_ENHANCER_HEDGE_AFTER_MS);
    await vi.advanceTimersByTimeAsync(45_000 - PROMPT_ENHANCER_HEDGE_AFTER_MS);
    passTheDeadline();

    // The first ask's failure, its timeout, is the one reported.
    await outcome;
    expect(sent.map((request) => request.url)).toEqual([GEMINI, GEMINI, TERRA]);
  });

  it('after the second writer is asked, no further Gemini ask is sent for slowness', async () => {
    const sent = stubFetch((request, index) => (
      index === 0 ? new Response('first failure', { status: 500 }) : hangUntilAborted({ signal: request.signal })
    ));

    const outcome = expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .rejects.toThrow('Kie API returned 500: first failure');
    await vi.advanceTimersByTimeAsync(PROMPT_ENHANCER_HEDGE_AFTER_MS + 1_000);
    expect(sent.map((request) => request.url)).toEqual([GEMINI, TERRA]);
    await vi.advanceTimersByTimeAsync(45_000);
    passTheDeadline();

    await outcome;
    expect(sent).toHaveLength(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('switched off, Gemini is asked a second time, as before', async () => {
    vi.stubEnv('PROMPT_ENHANCER_FALLBACK_DISABLED', '1');
    const sent = stubFetch((_request, index) => (
      index === 0 ? new Response('internal error', { status: 500 }) : geminiAnswer('Answered on the second ask')
    ));

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .resolves.toEqual({ enhancedPrompt: 'Answered on the second ask' });
    expect(sent.map((request) => request.url)).toEqual([GEMINI, GEMINI]);
  });
});
