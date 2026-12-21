import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { IMAGE_MODELS, MOTION_MODELS, VIDEO_MODELS } from '@/lib/models';
import {
  callPromptEnhancer,
  getPlannerResponseSchema,
  PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS,
  PROMPT_ENHANCER_BACKGROUND_SLOW_SECOND_ASK_MS,
  PROMPT_ENHANCER_FALLBACK_MODEL,
  PROMPT_ENHANCER_HEDGE_AFTER_MS,
  PROMPT_ENHANCER_PROVIDER_MODEL,
  PROMPT_ENHANCER_WAIT_HEADER,
  resolvePromptEnhancerDeadlineMs,
} from '@/lib/prompt-enhancer';

/**
 * The enhancer's two writers. Kie's endpoints fail in bursts (on 2026-12-14 a run of live probes
 * lost cases with both asks answered `{"code":500,"msg":"internal error"}`), and asking the same
 * endpoint again meets the same burst. So an ask that failed on Kie's side is followed by one to
 * another upstream at Kie, whose request and answer have another shape.
 *
 * Since 2026-12-17 the first writer is GPT 6.1 Terra, on the Responses endpoint, and the second
 * is Gemini 3.6 Flash: Kie's Gemini endpoint had failed every ask for hours on four days in two
 * weeks, the last from 12-16 07:30 IST into 12-17, while Terra answered all 70 asks of the 12-15
 * scorecard.
 */

const TERRA = 'https://api.kie.ai/codex/v1/responses';
const GEMINI = 'https://api.kie.ai/gemini-3-6-flash-openai/v1/chat/completions';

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

const geminiAnswer = (content: string) => new Response(
  JSON.stringify({ choices: [{ message: { content } }] }),
  { status: 200, headers: { 'Content-Type': 'application/json' } },
);

const hangUntilAborted = (init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
  init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
});

/** An answer that arrives after `ms` on the faked clock. */
const after = (ms: number, respond: () => Response) => new Promise<Response>((resolve) => {
  setTimeout(() => resolve(respond()), ms);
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

describe('the enhancer’s two writers', () => {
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
    // The spies' calls are read by some cases, so none carry over.
    vi.restoreAllMocks();
  });

  it('asks Terra first, and Terra alone when it answers', async () => {
    const sent = stubFetch(() => terraAnswer('{"sceneGoal":"from Terra"}'));

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"from Terra"}' });
    expect(PROMPT_ENHANCER_PROVIDER_MODEL).toBe('gpt-6-1-terra');
    expect(PROMPT_ENHANCER_FALLBACK_MODEL).toBe('gemini-3.6-flash');
    expect(sent.map((request) => request.url)).toEqual([TERRA]);
    expect(vi.mocked(console.warn).mock.calls.filter((call) => String(call[0]).includes('promptenhancer_answered_by_fallback')))
      .toHaveLength(0);
  });

  it.each([
    ['a 500', () => new Response('internal error, please try again later', { status: 500 })],
    ['a 524 from Cloudflare', () => new Response('timeout', { status: 524 })],
    ['a server error wrapped in a 200', () => new Response(JSON.stringify({ code: 500, msg: 'internal error' }), { status: 200 })],
    ['an error object', () => new Response(JSON.stringify({ error: { type: 'server_error', message: 'boom' } }), { status: 200 })],
  ])('asks Gemini when Terra fails on Kie’s side with %s', async (_what, failure) => {
    const sent = stubFetch((_request, index) => (index === 0 ? failure() : geminiAnswer('{"sceneGoal":"from Gemini"}')));

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"from Gemini"}' });
    expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI]);
  });

  it('sends both writers the same system prompt, user prompt, pictures and plan schema, each in its own shape', async () => {
    const schema = { type: 'object', additionalProperties: false, required: ['sceneGoal'], properties: { sceneGoal: { type: 'string' } } };
    const sent = stubFetch((_request, index) => (
      index === 0 ? new Response('internal error', { status: 503 }) : geminiAnswer('{"sceneGoal":"ok"}')
    ));

    await callPromptEnhancer('the system prompt', 'the user prompt', {
      deadlineMs: 45_000,
      responseSchema: schema,
      imageUrls: ['https://example.com/frame.jpg'],
    });

    expect(sent[0].body).toEqual({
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
    expect(sent[1].body).toEqual({
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'the system prompt' }] },
        {
          role: 'user',
          content: [
            { type: 'text', text: 'the user prompt' },
            { type: 'image_url', image_url: { url: 'https://example.com/frame.jpg' } },
          ],
        },
      ],
      stream: false,
      include_thoughts: false,
      reasoning_effort: 'low',
      response_format: { type: 'json_schema', json_schema: { name: 'prompt_plan', schema } },
    });
  });

  it('asks for no schema where the plan has none', async () => {
    const sent = stubFetch((_request, index) => (
      index === 0 ? new Response('internal error', { status: 500 }) : geminiAnswer('Plain rewritten prompt.')
    ));

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .resolves.toEqual({ enhancedPrompt: 'Plain rewritten prompt.' });
    expect(sent[0].body).not.toHaveProperty('text');
    expect(sent[1].body).not.toHaveProperty('response_format');
  });

  it('asks Gemini again without the schema when it refuses the schema', async () => {
    const sent = stubFetch((_request, index) => {
      if (index === 0) return new Response('internal error', { status: 500 });
      return index === 1
        ? new Response('response_format is not supported', { status: 400 })
        : geminiAnswer('{"sceneGoal":"unconstrained"}');
    });

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000, responseSchema: { type: 'object' } }))
      .resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"unconstrained"}' });
    expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, GEMINI]);
    expect(sent[1].body).toHaveProperty('response_format');
    expect(sent[2].body).not.toHaveProperty('response_format');
  });

  it.each([
    ['an error envelope in a 200', () => new Response(JSON.stringify({ code: 500, msg: 'internal error' }), { status: 200 })],
    ['an answer with no content', () => new Response(JSON.stringify({ choices: [{ message: { content: null } }] }), { status: 200 })],
    ['an answer that cannot be read', () => new Response('<html>bad gateway</html>', { status: 200 })],
    ['a 502', () => new Response('bad gateway', { status: 502 })],
  ])('Gemini failing too with %s, the first ask’s failure is the one reported', async (_what, failure) => {
    const sent = stubFetch((_request, index) => (
      index === 0 ? new Response('first failure', { status: 503 }) : failure()
    ));

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .rejects.toThrow('Kie API returned 503: first failure');
    // Terra is asked its second time after Gemini's failure, and fails here too.
    expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, TERRA]);
  });

  it.each([
    ['an empty balance', () => new Response('insufficient balance', { status: 402 })],
    ['a rate limit', () => new Response('rate limited', { status: 429 })],
    ['a rate limit inside a 200', () => new Response(JSON.stringify({ code: 429, msg: 'rate limited' }), { status: 200 })],
    ['a key Kie refuses', () => new Response('unauthorized', { status: 401 })],
  ])('asks Gemini nothing after %s', async (_what, failure) => {
    const sent = stubFetch(() => failure());

    const outcome = expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 })).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(45_000);
    await outcome;
    expect(sent.map((request) => request.url)).toEqual([TERRA]);
  });

  describe('when Terra declines the request (from the review of the swap, 2026-12-18)', () => {
    // Until 2026-12-17 Gemini was asked first and answered these; Terra would decline them again.
    it.each([
      ['an answer cut short, which may be the model stopping on the prompt', () => terraAnswer('{"sceneGoal":"half', { status: 'incomplete' })],
      ['an answer with no text, which may be a refusal of the prompt', () => terraAnswer('')],
      ['a refusal of the prompt as a 400', () => new Response(JSON.stringify({ error: { code: 'invalid_prompt', message: 'flagged' } }), { status: 400 })],
      ['a field Kie rejects', () => new Response('bad field', { status: 422 })],
      ['a 422 inside a 200', () => new Response(JSON.stringify({ code: 422, msg: 'bad field' }), { status: 200 })],
    ])('Gemini is asked after %s, and its answer kept', async (_what, decline) => {
      const sent = stubFetch((request) => (request.url === TERRA ? decline() : geminiAnswer('{"sceneGoal":"from Gemini"}')));

      await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
        .resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"from Gemini"}' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI]);
      expect(vi.mocked(console.warn).mock.calls.filter((call) => String(call[0]).includes('promptenhancer_answered_by_fallback')))
        .toHaveLength(1);
    });

    it('a picture Terra cannot read is asked again without the schema, then of Gemini, which gets the same picture', async () => {
      const heic = 'https://project.supabase.co/storage/v1/object/sign/uploads/frame.heic';
      const sent = stubFetch((request) => (request.url === TERRA
        ? new Response(JSON.stringify({ error: { code: 'invalid_image_format', message: 'unsupported image' } }), { status: 400 })
        : geminiAnswer('{"sceneGoal":"from the frame"}')));

      await expect(callPromptEnhancer('system prompt', 'user prompt', {
        deadlineMs: 45_000,
        responseSchema: { type: 'object' },
        imageUrls: [heic],
      })).resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"from the frame"}' });

      expect(sent.map((request) => request.url)).toEqual([TERRA, TERRA, GEMINI]);
      expect(sent[1].body).not.toHaveProperty('text');
      expect(JSON.stringify(sent[2].body)).toContain(heic);
    });

    it('Terra is not asked again, by the failure or by the wait, when Gemini fails or hangs', async () => {
      const failing = stubFetch((request) => (request.url === TERRA
        ? terraAnswer('')
        : new Response('internal error', { status: 500 })));
      await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
        .rejects.toThrow('Invalid response from Kie API: no completed answer from Terra');
      expect(failing.map((request) => request.url)).toEqual([TERRA, GEMINI]);

      const hanging = stubFetch((request) => (request.url === TERRA
        ? terraAnswer('')
        : hangUntilAborted({ signal: request.signal })));
      const outcome = expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
        .rejects.toThrow('Invalid response from Kie API: no completed answer from Terra');
      await vi.advanceTimersByTimeAsync(45_000);
      passTheDeadline();
      await outcome;
      expect(hanging.map((request) => request.url)).toEqual([TERRA, GEMINI]);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('with too little of the deadline left for Gemini, or Gemini switched off, nothing more is asked', async () => {
      let sent = stubFetch(() => terraAnswer(''));
      await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 10_000 })).rejects.toThrow();
      expect(sent.map((request) => request.url)).toEqual([TERRA]);

      vi.stubEnv('PROMPT_ENHANCER_FALLBACK_DISABLED', '1');
      sent = stubFetch(() => new Response('bad field', { status: 422 }));
      await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 })).rejects.toThrow('Kie API returned 422');
      expect(sent.map((request) => request.url)).toEqual([TERRA]);
    });

    it('a slow Terra ask still out when the other declines is kept if it answers first', async () => {
      // At 25 s too little is left at the hedge for Gemini, so the slow ask brings Terra's second.
      const sent = stubFetch((request, index) => {
        if (index === 0) return after(20_000, () => terraAnswer('The first ask, late'));
        return request.url === TERRA ? terraAnswer('') : hangUntilAborted({ signal: request.signal });
      });

      const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 25_000 });
      await vi.advanceTimersByTimeAsync(20_000);

      await expect(enhanced).resolves.toEqual({ enhancedPrompt: 'The first ask, late' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, TERRA]);
    });
  });

  it('asks nothing more when too little of the deadline is left to be answered', async () => {
    const sent = stubFetch(() => new Response('internal error', { status: 500 }));

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 1_500 }))
      .rejects.toThrow('Kie API returned 500: internal error');
    expect(sent).toHaveLength(1);
  });

  describe('when Terra is slow (2026-12-19)', () => {
    // Terra writes a long plan slowly, not by chance: on 12-19 it took 24 to 42 s for each of nine
    // asks of a Kling 4.5 Preview brief, Gemini 8.9 and 12.5 s for two of them. A second ask of
    // Terra writes the same plan from the start and cannot overtake the first, so the wait brings
    // Gemini instead, and the first ask keeps writing.
    const warned = (event: string) => vi.mocked(console.warn).mock.calls
      .filter((call) => String(call[0]).includes(event));

    it('Gemini is asked when Terra has not answered in 12 s, and its answer is kept', async () => {
      const sent = stubFetch((request) => (request.url === TERRA
        ? after(37_000, () => terraAnswer('{"sceneGoal":"from Terra, late"}'))
        : after(12_500, () => geminiAnswer('{"sceneGoal":"from Gemini"}'))));

      const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });
      await vi.advanceTimersByTimeAsync(PROMPT_ENHANCER_HEDGE_AFTER_MS - 1);
      expect(sent.map((request) => request.url)).toEqual([TERRA]);
      await vi.advanceTimersByTimeAsync(1 + 12_500);

      await expect(enhanced).resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"from Gemini"}' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI]);
      // Gemini gets what is left of the same deadline, and Terra's ask is let go once it answers.
      expect(vi.mocked(AbortSignal.timeout).mock.calls.map((call) => call[0])).toEqual([45_000, 33_000]);
      expect(sent[0].signal.aborted).toBe(true);
      expect(String(warned('promptenhancer_asked_again')[0][0])).toMatch(/"reason":"slow".*"writer":"gemini-3\.6-flash"/);
      expect(warned('promptenhancer_answered_by_fallback')).toHaveLength(1);
      // Nothing more is sent once Gemini has answered, Terra's second ask included.
      await vi.advanceTimersByTimeAsync(45_000);
      expect(sent).toHaveLength(2);
      expect(vi.getTimerCount()).toBe(0);
    });

    it('Terra answering first is kept, and Gemini let go', async () => {
      const sent = stubFetch((request) => (request.url === TERRA
        ? after(20_000, () => terraAnswer('{"sceneGoal":"from Terra"}'))
        : hangUntilAborted({ signal: request.signal })));

      const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });
      await vi.advanceTimersByTimeAsync(20_000);

      await expect(enhanced).resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"from Terra"}' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI]);
      expect(sent[1].signal.aborted).toBe(true);
      expect(warned('promptenhancer_answered_by_fallback')).toHaveLength(0);
    });

    it('with too little of the wait left for Gemini, Terra is asked its second time, as before', async () => {
      // A caller that states no wait gets 25 s: 13 s are left at the hedge, under Gemini's 14.
      const sent = stubFetch((request, index) => (index === 0
        ? hangUntilAborted({ signal: request.signal })
        : terraAnswer('Answered on the second Terra ask')));

      const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 25_000 });
      await vi.advanceTimersByTimeAsync(PROMPT_ENHANCER_HEDGE_AFTER_MS);

      await expect(enhanced).resolves.toEqual({ enhancedPrompt: 'Answered on the second Terra ask' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, TERRA]);
    });

    it('Gemini failing in its turn brings Terra\'s second ask, which a hung first ask needs', async () => {
      const sent = stubFetch((request, index) => {
        if (index === 0) return hangUntilAborted({ signal: request.signal });
        return request.url === GEMINI
          ? after(8_500, () => new Response(JSON.stringify({ code: 500, msg: 'internal error' }), { status: 200 }))
          : terraAnswer('Answered on the second Terra ask');
      });

      const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });
      await vi.advanceTimersByTimeAsync(PROMPT_ENHANCER_HEDGE_AFTER_MS + 8_500);

      await expect(enhanced).resolves.toEqual({ enhancedPrompt: 'Answered on the second Terra ask' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, TERRA]);
      expect(sent[0].signal.aborted).toBe(true);
    });

    it('Terra and Gemini both silent: Terra\'s second ask is kept for last, with 13 s left for its answer', async () => {
      // Terra's first ask may still answer, so its second waits until only the room for an
      // answer is left: 45 s less 13 s, not the 12 s it waits after a failure.
      const sent = stubFetch((request, index) => (index < 2
        ? hangUntilAborted({ signal: request.signal })
        : terraAnswer('Answered on the second Terra ask')));

      const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });
      await vi.advanceTimersByTimeAsync(32_000 - 1);
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI]);
      await vi.advanceTimersByTimeAsync(1);

      await expect(enhanced).resolves.toEqual({ enhancedPrompt: 'Answered on the second Terra ask' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, TERRA]);
      expect(vi.mocked(AbortSignal.timeout).mock.calls.map((call) => call[0])).toEqual([45_000, 33_000, 13_000]);
      expect(vi.getTimerCount()).toBe(0);
    });
    // A background Enhance has three minutes. Kept for last, Terra's second ask would come at
    // 167 s, too late for a brief it takes 24 to 46 s to write; it comes 48 s after the hedge.
    it('under a background deadline, Terra\'s second ask comes 48 s after the hedge, not at the end', async () => {
      const sent = stubFetch((request, index) => (index < 2
        ? hangUntilAborted({ signal: request.signal })
        : terraAnswer('Answered on the second Terra ask')));

      const enhanced = callPromptEnhancer('system prompt', 'user prompt', {
        deadlineMs: PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS,
        slowSecondAskAfterMs: PROMPT_ENHANCER_BACKGROUND_SLOW_SECOND_ASK_MS,
      });
      await vi.advanceTimersByTimeAsync(PROMPT_ENHANCER_HEDGE_AFTER_MS + PROMPT_ENHANCER_BACKGROUND_SLOW_SECOND_ASK_MS - 1);
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI]);
      await vi.advanceTimersByTimeAsync(1);

      await expect(enhanced).resolves.toEqual({ enhancedPrompt: 'Answered on the second Terra ask' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, TERRA]);
      // The second ask has the 120 s left, where kept for last it would have had 13.
      expect(vi.mocked(AbortSignal.timeout).mock.calls.map((call) => call[0])).toEqual([180_000, 168_000, 120_000]);
      expect(vi.getTimerCount()).toBe(0);
    });
  });

  describe('a long brief while Kie\'s Gemini is down (2026-12-20)', () => {
    // 01:20 IST: a 5,000-character Kling 4.5 Preview brief for a 20 s clip. Gemini, asked at 12 s,
    // answered Kie's code 500 at 20.3 s; Terra alone needed 46 s, and the 45 s budget refunded the
    // press. Here every ask's deadline ends on the faked clock, as AbortSignal.timeout's would.
    it('Terra\'s answer at 46 s is kept within the wait the app and the web state', async () => {
      vi.mocked(AbortSignal.timeout).mockImplementation((ms: number) => {
        const deadline = new AbortController();
        setTimeout(() => deadline.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), ms);
        return deadline.signal;
      });
      const answerUnlessAborted = (ms: number, respond: () => Response, signal: AbortSignal) => (
        new Promise<Response>((resolve, reject) => {
          const timer = setTimeout(() => resolve(respond()), ms);
          signal.addEventListener('abort', () => {
            clearTimeout(timer);
            reject(signal.reason);
          }, { once: true });
        })
      );
      const sent = stubFetch((request, index) => {
        if (index === 0) return answerUnlessAborted(46_000, () => terraAnswer('{"sceneGoal":"from Terra"}'), request.signal);
        if (request.url === GEMINI) {
          return after(8_300, () => new Response(
            JSON.stringify({ code: 500, msg: 'internal error, please try again later.' }),
            { status: 200 },
          ));
        }
        return hangUntilAborted({ signal: request.signal });
      });

      const deadlineMs = resolvePromptEnhancerDeadlineMs(new Headers({ [PROMPT_ENHANCER_WAIT_HEADER]: '70000' }));
      const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs });
      const settled = enhanced.then(
        (value) => ({ value }),
        (error: unknown) => ({ error }),
      );
      await vi.advanceTimersByTimeAsync(46_000);

      await expect(settled).resolves.toEqual({ value: { enhancedPrompt: '{"sceneGoal":"from Terra"}' } });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, TERRA]);
    });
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
    expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, TERRA]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a Gemini that hangs is not waited on alone: Terra is asked its second time', async () => {
    const sent = stubFetch((request, index) => {
      if (index === 0) return new Response('first failure', { status: 500 });
      return index === 1 ? hangUntilAborted({ signal: request.signal }) : terraAnswer('Answered by Terra');
    });

    const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });
    await vi.advanceTimersByTimeAsync(PROMPT_ENHANCER_HEDGE_AFTER_MS - 1);
    expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI]);
    await vi.advanceTimersByTimeAsync(1);

    await expect(enhanced).resolves.toEqual({ enhancedPrompt: 'Answered by Terra' });
    expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, TERRA]);
    expect(sent[1].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('after three asks, nothing more is sent however long the rest take', async () => {
    const sent = stubFetch((request, index) => (
      index === 0 ? new Response('first failure', { status: 500 }) : hangUntilAborted({ signal: request.signal })
    ));

    const outcome = expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .rejects.toThrow('Kie API returned 500: first failure');
    await vi.advanceTimersByTimeAsync(45_000);
    passTheDeadline();

    await outcome;
    expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, TERRA]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('switched off, Terra is asked a second time instead of Gemini', async () => {
    vi.stubEnv('PROMPT_ENHANCER_FALLBACK_DISABLED', '1');
    const sent = stubFetch((_request, index) => (
      index === 0 ? new Response('internal error', { status: 500 }) : terraAnswer('Answered on the second ask')
    ));

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .resolves.toEqual({ enhancedPrompt: 'Answered on the second ask' });
    expect(sent.map((request) => request.url)).toEqual([TERRA, TERRA]);
  });

  describe('from the reviews of the second writer (2026-12-15) and of the swap (2026-12-17)', () => {
    const warned = (event: string) => vi.mocked(console.warn).mock.calls
      .filter((call) => String(call[0]).includes(event));

    it.each([
      ['a 500', () => new Response('internal error', { status: 500 })],
      ['a rate limit of its own inside a 200', () => new Response(JSON.stringify({ code: 429, msg: 'rate limited' }), { status: 200 })],
      ['a 402', () => new Response('insufficient balance', { status: 402 })],
      ['an answer with no content', () => new Response(JSON.stringify({ choices: [{ message: { content: null } }] }), { status: 200 })],
    ])('Gemini failing with %s, Terra still gets its second ask and its answer is kept', async (_what, failure) => {
      const sent = stubFetch((_request, index) => {
        if (index === 0) return new Response('first failure', { status: 500 });
        return index === 1 ? failure() : terraAnswer('Answered on the second Terra ask');
      });

      await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
        .resolves.toEqual({ enhancedPrompt: 'Answered on the second Terra ask' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, TERRA]);
      expect(warned('promptenhancer_answered_by_fallback')).toHaveLength(0);
    });

    it.each(['1', 'true', 'TRUE', ' 1', '1 ', '1\n', 'True\n'])('the switch reads %j as off', async (value) => {
      vi.stubEnv('PROMPT_ENHANCER_FALLBACK_DISABLED', value);
      const sent = stubFetch((_request, index) => (
        index === 0 ? new Response('internal error', { status: 500 }) : terraAnswer('Second Terra ask')
      ));

      await callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });
      expect(sent.map((request) => request.url)).toEqual([TERRA, TERRA]);
    });

    it.each(['', '0', 'false', 'off'])('the switch reads %j as on', async (value) => {
      vi.stubEnv('PROMPT_ENHANCER_FALLBACK_DISABLED', value);
      const sent = stubFetch((_request, index) => (
        index === 0 ? new Response('internal error', { status: 500 }) : geminiAnswer('{"sceneGoal":"x"}')
      ));

      await callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI]);
    });

    it('a failure with thirteen seconds of the wait left is asked of Terra, and with fifteen of Gemini', async () => {
      // Gemini's answers took 13.7 s at the median of the 12-15 scorecard: with less than 14 s
      // left an ask of it would mostly time out, and a timeout counts in backend health.
      const failing = (index: number, second: () => Response) => (
        index === 0 ? after(1_000, () => new Response('internal error', { status: 500 })) : second()
      );
      let sent = stubFetch((_request, index) => failing(index, () => terraAnswer('Second Terra ask')));
      let enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 14_000 });
      await vi.advanceTimersByTimeAsync(1_000);
      await expect(enhanced).resolves.toEqual({ enhancedPrompt: 'Second Terra ask' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, TERRA]);

      sent = stubFetch((_request, index) => failing(index, () => geminiAnswer('{"sceneGoal":"x"}')));
      enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 16_000 });
      await vi.advanceTimersByTimeAsync(1_000);
      await expect(enhanced).resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"x"}' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI]);
    });

    it('Gemini is given what is left of the deadline, not the whole of it', async () => {
      stubFetch((_request, index) => (
        index === 0 ? after(5_000, () => new Response('internal error', { status: 500 })) : geminiAnswer('{"sceneGoal":"x"}')
      ));

      const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });
      await vi.advanceTimersByTimeAsync(5_000);
      await enhanced;

      expect(vi.mocked(AbortSignal.timeout).mock.calls.map((call) => call[0])).toEqual([45_000, 40_000]);
    });

    it('logs the kept answer of Gemini, which is the operator\'s only sign of it', async () => {
      stubFetch((_request, index) => (
        index === 0 ? new Response('internal error', { status: 500 }) : geminiAnswer('{"sceneGoal":"x"}')
      ));

      await callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });

      expect(warned('promptenhancer_answered_by_fallback')).toHaveLength(1);
      expect(String(warned('promptenhancer_answered_by_fallback')[0][0])).toContain(PROMPT_ENHANCER_FALLBACK_MODEL);
    });

    it('Terra\'s first ask answering late, after Gemini failed and while its second ask is out, is kept, and no such line is logged', async () => {
      const sent = stubFetch((request, index) => {
        if (index === 0) return after(20_000, () => terraAnswer('The first ask, late'));
        return index === 1 ? new Response('internal error', { status: 500 }) : hangUntilAborted({ signal: request.signal });
      });

      const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });
      await vi.advanceTimersByTimeAsync(20_000);

      await expect(enhanced).resolves.toEqual({ enhancedPrompt: 'The first ask, late' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, TERRA]);
      expect(sent[2].signal.aborted).toBe(true);
      expect(warned('promptenhancer_answered_by_fallback')).toHaveLength(0);
    });

    it('the first ask failing after Gemini was asked for its slowness brings Terra\'s second ask', async () => {
      const sent = stubFetch((request, index) => {
        if (index === 0) return after(14_000, () => new Response('internal error', { status: 500 }));
        return index === 1 ? hangUntilAborted({ signal: request.signal }) : terraAnswer('{"sceneGoal":"third"}');
      });

      const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });
      await vi.advanceTimersByTimeAsync(14_000);

      await expect(enhanced).resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"third"}' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, TERRA]);
      // Gemini, still out, is let go once Terra's second ask answers.
      expect(sent[1].signal.aborted).toBe(true);
    });

    it.each([
      ['a dropped connection', () => Promise.reject(new TypeError('fetch failed'))],
      ['an answer that cannot be read', () => new Response('<html>bad gateway</html>', { status: 200 })],
      ['a 408', () => new Response('request timeout', { status: 408 })],
      ['a 425', () => new Response('too early', { status: 425 })],
    ] as Array<[string, () => Response | Promise<Response>]>)('asks Gemini after %s', async (_what, failure) => {
      const sent = stubFetch((_request, index) => (index === 0 ? failure() : geminiAnswer('{"sceneGoal":"x"}')));

      await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
        .resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"x"}' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI]);
    });

    it('asks Gemini nothing after a 505, which is the feature switched off at Kie', async () => {
      const sent = stubFetch(() => new Response('not supported', { status: 505 }));

      const outcome = expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 })).rejects.toThrow();
      await vi.advanceTimersByTimeAsync(45_000);
      await outcome;
      expect(sent.map((request) => request.url)).not.toContain(GEMINI);
    });

    it('an error object beside a text is a failure, not a plan', async () => {
      const sent = stubFetch((_request, index) => (
        index === 0
          ? terraAnswer('{"sceneGoal":"half a plan"}', { error: { type: 'server_error', message: 'boom' } })
          : geminiAnswer('From Gemini')
      ));

      await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
        .resolves.toEqual({ enhancedPrompt: 'From Gemini' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI]);
    });

    it.each([
      [['{"sceneGoal":', '"a red car"}'], '{"sceneGoal":"a red car"}'],
      [['{"sceneGoal":"a red', ' car"}'], '{"sceneGoal":"a red car"}'],
      [['in a busy ca', 'fe at dawn.'], 'in a busy cafe at dawn.'],
    ])('one message whose text arrives in two parts is one text: %j', async (parts, whole) => {
      stubFetch(() => new Response(
        JSON.stringify({
          status: 'completed',
          output: [{ type: 'message', content: parts.map((text) => ({ type: 'output_text', text })) }],
        }),
        { status: 200 },
      ));

      await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
        .resolves.toEqual({ enhancedPrompt: whole });
    });

    it('the wait on a silent Gemini runs from when it was asked', async () => {
      const sent = stubFetch((request, index) => {
        if (index === 0) return after(5_000, () => new Response('first failure', { status: 500 }));
        return index === 1 ? hangUntilAborted({ signal: request.signal }) : terraAnswer('Answered by Terra');
      });

      const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 });
      await vi.advanceTimersByTimeAsync(5_000 + PROMPT_ENHANCER_HEDGE_AFTER_MS - 1);
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI]);
      await vi.advanceTimersByTimeAsync(1);

      await expect(enhanced).resolves.toEqual({ enhancedPrompt: 'Answered by Terra' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, TERRA]);
    });

    it.each([
      // [deadline, Terra fails at, Terra's second ask is sent at]
      [25_000, 1_000, 12_000],
      [25_000, 9_000, 12_000],
      [45_000, 1_000, 13_000],
    ])('near the deadline (%i ms, a failure at %i ms) the wait is cut so the second Terra ask has room: sent at %i ms', async (deadlineMs, failsAt, sentAt) => {
      const sentTimes: number[] = [];
      const started = Date.now();
      const sent = stubFetch((request, index) => {
        sentTimes.push(Date.now() - started);
        if (index === 0) return after(failsAt, () => new Response('first failure', { status: 500 }));
        return index === 1 ? hangUntilAborted({ signal: request.signal }) : terraAnswer('Answered by Terra');
      });

      const enhanced = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs });
      await vi.advanceTimersByTimeAsync(sentAt);

      await expect(enhanced).resolves.toEqual({ enhancedPrompt: 'Answered by Terra' });
      expect(sent.map((request) => request.url)).toEqual([TERRA, GEMINI, TERRA]);
      expect(sentTimes).toEqual([0, failsAt, sentAt]);
    });

    it('two message items are read as two lines, not run together', async () => {
      stubFetch(() => new Response(
        JSON.stringify({
          status: 'completed',
          output: [
            { type: 'message', content: [{ type: 'output_text', text: 'Here is the prompt.' }] },
            { type: 'message', content: [{ type: 'output_text', text: 'A barista steams milk.' }] },
          ],
        }),
        { status: 200 },
      ));

      await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000 }))
        .resolves.toEqual({ enhancedPrompt: 'Here is the prompt.\nA barista steams milk.' });
    });
  });
});

/**
 * Terra gets every Enhance's plan schema in strict mode. A schema strict mode refuses is answered
 * 400 and asked again without it, so every Enhance on that model would spend a refused ask first
 * and lose its structured plan. Strict mode takes an object only when it closes its properties
 * and requires each of them.
 */
describe('every planner schema, as Terra\'s strict mode takes it', () => {
  const strictProblems = (schema: Record<string, unknown>, path: string): string[] => {
    const found: string[] = [];
    if (schema.type === 'object') {
      const properties = (schema.properties as Record<string, Record<string, unknown>> | undefined) ?? {};
      const required = new Set((schema.required as string[] | undefined) ?? []);
      if (schema.additionalProperties !== false) found.push(`${path} leaves additionalProperties open`);
      const optional = Object.keys(properties).filter((name) => !required.has(name));
      if (optional.length > 0) found.push(`${path} does not require ${optional.join(', ')}`);
      for (const [name, child] of Object.entries(properties)) found.push(...strictProblems(child, `${path}.${name}`));
    }
    if (schema.type === 'array' && schema.items) found.push(...strictProblems(schema.items as Record<string, unknown>, `${path}[]`));
    for (const key of ['anyOf', 'oneOf', 'allOf']) {
      ((schema[key] as Record<string, unknown>[] | undefined) ?? [])
        .forEach((branch, index) => found.push(...strictProblems(branch, `${path}.${key}[${index}]`)));
    }
    return found;
  };

  const modelIds = [...Object.keys(IMAGE_MODELS), ...Object.keys(VIDEO_MODELS), ...Object.keys(MOTION_MODELS)];

  it.each(modelIds.filter((id) => getPlannerResponseSchema(id) !== null))('%s', (id) => {
    expect(strictProblems(getPlannerResponseSchema(id)!, '$')).toEqual([]);
  });
});

