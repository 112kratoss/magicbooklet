import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ADVANCED_WRITERS_STREAMED,
  callAdvancedPromptEnhancer,
  callPromptEnhancer,
  callPromptEnhancerWithWriter,
  judgeMessagesAnswer,
  PROMPT_ENHANCER_ADVANCED_BUDGET_MS,
  PROMPT_ENHANCER_ADVANCED_FAST_RESERVE_MS,
  PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS,
} from '@/lib/prompt-enhancer';
import {
  PROMPT_ENHANCER_ADVANCED_PROVIDER_SERVICE,
  PROMPT_ENHANCER_PROVIDER_SERVICE,
} from '@/lib/provider-dependency-rules';
import { recordProviderFetchAttempt } from '@/lib/provider-fetch-attempts';

vi.mock('@/lib/provider-fetch-attempts', () => ({ recordProviderFetchAttempt: vi.fn() }));

/**
 * An Advanced Enhance (owner, 2026-12-20): the model the creator picked beside Enhance writes it,
 * and when that model fails, declines, gives no plan or runs out its time, Fast writes it instead.
 * Each model is reached at Kie in its own endpoint's shape (docs.kie.ai, read 2026-12-20).
 */

const TERRA_AND_ASTRA = 'https://api.kie.ai/codex/v1/responses';
const ARGON = 'https://api.kie.ai/gemini-4-argon-openai/v1/chat/completions';
const OPUS = 'https://api.kie.ai/claude/v1/messages';

const PLAN = '{"sceneGoal":"two rivals on a rooftop"}';
const SCHEMA = { type: 'object', properties: { sceneGoal: { type: 'string' } }, required: ['sceneGoal'] };

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const responsesAnswer = (text: string) => json({
  object: 'response',
  status: 'completed',
  output: [{ type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text }] }],
  credits_consumed: 4.2,
});
const chatAnswer = (content: string) => json({ choices: [{ message: { content } }] });
const messagesAnswer = (text: string, extra: Record<string, unknown> = {}) => json({
  type: 'message',
  role: 'assistant',
  stop_reason: 'end_turn',
  content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }],
  credits_consumed: 9.5,
  ...extra,
});

interface Sent {
  url: string;
  body: Record<string, unknown>;
}

function stubFetch(respond: (sent: Sent, index: number) => Response | Promise<Response>): Sent[] {
  const sent: Sent[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = { url: String(input), body: JSON.parse(String(init?.body)) as Record<string, unknown> };
    sent.push(request);
    return respond(request, sent.length - 1);
  }));
  return sent;
}

describe('an Advanced Enhance', () => {
  let timeouts: Array<{ ms: number; deadline: AbortController }>;
  let nowMs: number;

  beforeEach(() => {
    vi.stubEnv('KIE_AI_API_KEY', 'test-key');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.mocked(recordProviderFetchAttempt).mockClear();
    // The clock stands still unless a test moves it. A send's timeout is what is left of a budget
    // counted from its start, so a real clock that crossed a millisecond between the start and the
    // send gave 114,999 for 115,000 and failed main's Quality on a slow runner (2026-12-21).
    nowMs = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => nowMs);
    // Each send's timeout is a signal the test can end by hand, and its length is read.
    timeouts = [];
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms: number) => {
      const deadline = new AbortController();
      timeouts.push({ ms, deadline });
      return deadline.signal;
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const options = { responseSchema: SCHEMA, deadlineMs: PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS, imageUrls: ['https://cdn.example/frame.png'] };

  it('asks GPT-6.3 Astra on the Responses endpoint, thinking at medium, and records it apart from Fast', async () => {
    const sent = stubFetch(() => responsesAnswer(PLAN));

    await expect(callPromptEnhancerWithWriter('gpt-6.3-astra', 'system prompt', 'user prompt', options))
      .resolves.toEqual({ enhancedPrompt: PLAN, writer: 'gpt-6.3-astra' });
    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe(TERRA_AND_ASTRA);
    expect(sent[0].body).toMatchObject({
      model: 'gpt-6-3-astra',
      stream: false,
      reasoning: { effort: 'medium' },
      text: { format: { type: 'json_schema', name: 'prompt_plan', strict: true, schema: SCHEMA } },
      input: [
        { role: 'system', content: [{ type: 'input_text', text: 'system prompt' }] },
        { role: 'user', content: [{ type: 'input_text', text: 'user prompt' }, { type: 'input_image', image_url: 'https://cdn.example/frame.png' }] },
      ],
    });
    expect(timeouts.map((timeout) => timeout.ms)).toEqual([PROMPT_ENHANCER_ADVANCED_BUDGET_MS]);
    expect(vi.mocked(recordProviderFetchAttempt).mock.calls.map((call) => call[0])).toEqual([PROMPT_ENHANCER_ADVANCED_PROVIDER_SERVICE]);
  });

  it('is asked alone, for the whole deadline, by a caller with a second writer of its own', async () => {
    const sent = stubFetch(() => json({ code: 500, msg: 'busy' }));

    await expect(callAdvancedPromptEnhancer('gpt-6.3-astra', 'system prompt', 'user prompt', { ...options, deadlineMs: 130_000 })).rejects.toThrow();
    expect(sent.map(({ url }) => url)).toEqual([TERRA_AND_ASTRA]);
    expect(timeouts.map(({ ms }) => ms)).toEqual([130_000]);
  });

  it('gives the send what is left of the budget, counted from the start, never more', async () => {
    // A clock that moves on every read, as a slow runner's does between two lines.
    vi.spyOn(Date, 'now').mockImplementation(() => nowMs++);
    stubFetch(() => responsesAnswer(PLAN));

    await callPromptEnhancerWithWriter('gpt-6.3-astra', 'system prompt', 'user prompt', options);
    expect(timeouts).toHaveLength(1);
    expect(timeouts[0].ms).toBeLessThan(PROMPT_ENHANCER_ADVANCED_BUDGET_MS);
    expect(timeouts[0].ms).toBeGreaterThan(PROMPT_ENHANCER_ADVANCED_BUDGET_MS - 10);
  });

  it('asks Gemini 4 Argon on its chat endpoint, reasoning high, with the schema as response_format', async () => {
    const sent = stubFetch(() => chatAnswer(PLAN));

    await expect(callPromptEnhancerWithWriter('gemini-4-argon', 'system prompt', 'user prompt', options))
      .resolves.toEqual({ enhancedPrompt: PLAN, writer: 'gemini-4-argon' });
    expect(sent.map((request) => request.url)).toEqual([ARGON]);
    expect(sent[0].body).toMatchObject({
      stream: false,
      reasoning_effort: 'high',
      response_format: { type: 'json_schema', json_schema: { name: 'prompt_plan', schema: SCHEMA } },
      messages: [
        { role: 'system', content: [{ type: 'text', text: 'system prompt' }] },
        { role: 'user', content: [{ type: 'text', text: 'user prompt' }, { type: 'image_url', image_url: { url: 'https://cdn.example/frame.png' } }] },
      ],
    });
  });

  it('asks Claude Opus 5.5 on Kie\'s Messages endpoint, the instructions and the schema in its one user turn', async () => {
    const sent = stubFetch(() => messagesAnswer(PLAN));

    await expect(callPromptEnhancerWithWriter('claude-opus-5.5', 'system prompt', 'user prompt', options))
      .resolves.toEqual({ enhancedPrompt: PLAN, writer: 'claude-opus-5.5' });
    expect(sent.map((request) => request.url)).toEqual([OPUS]);
    const body = sent[0].body as { model: string; max_tokens: number; thinkingFlag: boolean; stream: boolean; messages: Array<{ role: string; content: Array<Record<string, unknown>> }> };
    expect(body).toMatchObject({ model: 'claude-opus-5-5', max_tokens: 24_000, thinkingFlag: true, stream: false });
    expect(body).not.toHaveProperty('system');
    expect(body.messages).toHaveLength(1);
    const [image, text] = body.messages[0].content;
    // The picture comes first, as Anthropic advises.
    expect(image).toEqual({ type: 'image', source: { type: 'url', url: 'https://cdn.example/frame.png' } });
    expect(text.type).toBe('text');
    expect(String(text.text)).toMatch(/^system prompt\n\nAnswer with one JSON object that matches this JSON Schema/);
    expect(String(text.text)).toContain(JSON.stringify(SCHEMA));
    expect(String(text.text).endsWith('---\n\nuser prompt')).toBe(true);
  });

  it.each([
    ['a 500', () => new Response('internal error', { status: 500 })],
    ['an error wrapped in a 200', () => json({ code: 500, msg: 'internal error' })],
    ['an answer cut at its token limit', () => messagesAnswer(PLAN, { stop_reason: 'max_tokens' })],
    ['a refusal', () => messagesAnswer('', { stop_reason: 'refusal' })],
    ['words where a plan was asked for', () => messagesAnswer('Here is your plan: two rivals on a rooftop.')],
    // Max review of PR 1133: any object was kept at the Advanced price, and one without the plan's
    // fields compiled to little more than the creator's own words.
    ['an object without the fields the plan asks for', () => messagesAnswer('{"title":"a duel"}')],
  ])('lets Fast write it when Claude Opus 5.5 gives %s', async (_what, failure) => {
    const sent = stubFetch((_request, index) => (index === 0 ? failure() : responsesAnswer('{"sceneGoal":"from Terra"}')));

    await expect(callPromptEnhancerWithWriter('claude-opus-5.5', 'system prompt', 'user prompt', options))
      .resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"from Terra"}', writer: 'fast' });
    expect(sent.map((request) => request.url)).toEqual([OPUS, TERRA_AND_ASTRA]);
    expect(sent[1].body).toMatchObject({ model: 'gpt-6-1-terra' });
    expect(vi.mocked(recordProviderFetchAttempt).mock.calls.map((call) => call[0]))
      .toEqual([PROMPT_ENHANCER_ADVANCED_PROVIDER_SERVICE, PROMPT_ENHANCER_PROVIDER_SERVICE]);
    expect(vi.mocked(console.warn).mock.calls.some((call) => String(call[0]).includes('promptenhancer_advanced_fell_back'))).toBe(true);
  });

  describe('a plan with shots', () => {
    const SHOT_SCHEMA = {
      type: 'object',
      required: ['sceneGoal', 'shots'],
      properties: {
        sceneGoal: { type: 'string' },
        shots: {
          type: 'array',
          items: { type: 'object', required: ['index', 'actionBeat'], properties: { index: { type: 'number' }, actionBeat: { type: 'string' } } },
        },
      },
    };
    const withShots = { ...options, responseSchema: SHOT_SCHEMA };

    it('keeps a plan that has each field and each shot\'s fields', async () => {
      const plan = '{"sceneGoal":"a duel","shots":[{"index":1,"actionBeat":"they bow"}]}';
      stubFetch(() => messagesAnswer(plan));

      await expect(callPromptEnhancerWithWriter('claude-opus-5.5', 'system prompt', 'user prompt', withShots))
        .resolves.toEqual({ enhancedPrompt: plan, writer: 'claude-opus-5.5' });
    });

    it.each([
      ['null', '{"sceneGoal":"a duel","shots":[],"readableText":null}'],
      ['left out', '{"sceneGoal":"a duel","shots":[]}'],
      ['given whole', '{"sceneGoal":"a duel","shots":[],"readableText":{"exactText":"FIGHT"}}'],
    ])('keeps a plan whose field that may be null is %s', async (_what, plan) => {
      stubFetch(() => messagesAnswer(plan));
      const readable = {
        ...SHOT_SCHEMA,
        required: [...SHOT_SCHEMA.required, 'readableText'],
        properties: {
          ...SHOT_SCHEMA.properties,
          readableText: { anyOf: [{ type: 'null' }, { type: 'object', required: ['exactText'], properties: { exactText: { type: 'string' } } }] },
        },
      };

      await expect(callPromptEnhancerWithWriter('claude-opus-5.5', 'system prompt', 'user prompt', { ...options, responseSchema: readable }))
        .resolves.toEqual({ enhancedPrompt: plan, writer: 'claude-opus-5.5' });
    });

    it.each([
      ['a shot without its fields', '{"sceneGoal":"a duel","shots":[{"index":1}]}'],
      ['shots that are not a list', '{"sceneGoal":"a duel","shots":"one long take"}'],
    ])('lets Fast write it for %s', async (_what, plan) => {
      const sent = stubFetch((_request, index) => (index === 0 ? messagesAnswer(plan) : responsesAnswer('{"sceneGoal":"from Terra","shots":[]}')));

      await expect(callPromptEnhancerWithWriter('claude-opus-5.5', 'system prompt', 'user prompt', withShots))
        .resolves.toMatchObject({ writer: 'fast' });
      expect(sent.map((request) => request.url)).toEqual([OPUS, TERRA_AND_ASTRA]);
    });
  });

  it('lets Fast write it when the Advanced model runs out its time, in what is left of the deadline', async () => {
    const sent = stubFetch((request) => {
      if (request.url === OPUS) {
        // The model is still thinking when its time ends.
        queueMicrotask(() => timeouts[0].deadline.abort(new DOMException('The operation was aborted due to timeout', 'TimeoutError')));
        return new Promise<Response>((_resolve, reject) => {
          timeouts[0].deadline.signal.addEventListener('abort', () => reject(timeouts[0].deadline.signal.reason), { once: true });
        });
      }
      return responsesAnswer('{"sceneGoal":"from Terra"}');
    });

    await expect(callPromptEnhancerWithWriter('claude-opus-5.5', 'system prompt', 'user prompt', options))
      .resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"from Terra"}', writer: 'fast' });
    expect(sent.map((request) => request.url)).toEqual([OPUS, TERRA_AND_ASTRA]);
    expect(timeouts[0].ms).toBe(PROMPT_ENHANCER_ADVANCED_BUDGET_MS);
    // Fast is given the rest of the three minutes, which is at least its reserve.
    expect(timeouts[1].ms).toBeGreaterThanOrEqual(PROMPT_ENHANCER_ADVANCED_FAST_RESERVE_MS);
    expect(timeouts[1].ms).toBeLessThanOrEqual(PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS);
  });

  it('never lets the Advanced model into Fast\'s reserve, and leaves it out where the deadline has no room for it', async () => {
    const short = stubFetch(() => messagesAnswer(PLAN));
    await callPromptEnhancerWithWriter('claude-opus-5.5', 'system prompt', 'user prompt', { ...options, deadlineMs: 100_000 });
    expect(short.map((request) => request.url)).toEqual([OPUS]);
    expect(timeouts[0].ms).toBe(100_000 - PROMPT_ENHANCER_ADVANCED_FAST_RESERVE_MS);

    timeouts = [];
    const none = stubFetch(() => responsesAnswer('{"sceneGoal":"from Terra"}'));
    await expect(callPromptEnhancerWithWriter('claude-opus-5.5', 'system prompt', 'user prompt', { ...options, deadlineMs: 45_000 }))
      .resolves.toEqual({ enhancedPrompt: '{"sceneGoal":"from Terra"}', writer: 'fast' });
    expect(none.map((request) => request.url)).toEqual([TERRA_AND_ASTRA]);
  });

  it('reports Fast\'s failure when Fast fails after the Advanced model', async () => {
    stubFetch(() => new Response('bad request', { status: 400 }));

    await expect(callPromptEnhancerWithWriter('gpt-6.3-astra', 'system prompt', 'user prompt', { deadlineMs: PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS }))
      .rejects.toThrow(/Kie API returned 400/);
  });

  it('writes a Fast Enhance as Fast always has', async () => {
    const sent = stubFetch(() => responsesAnswer(PLAN));

    await expect(callPromptEnhancerWithWriter('fast', 'system prompt', 'user prompt', { deadlineMs: 45_000 }))
      .resolves.toEqual({ enhancedPrompt: PLAN, writer: 'fast' });
    expect(sent).toHaveLength(1);
    expect(sent[0].body).toMatchObject({ model: 'gpt-6-1-terra', reasoning: { effort: 'none' } });
  });
});

describe('an answer waited for as long as it keeps coming', () => {
  const event = (data: Record<string, unknown>) => `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`;
  const words = (text: string) => event({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text } });
  const thinks = event({ type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'x' } });
  const ends = (stop_reason: string) => event({ type: 'message_delta', delta: { stop_reason }, usage: { output_tokens: 5 }, credits_consumed: 9.5 }) + event({ type: 'message_stop' });
  /** A stream whose pieces come after so many seconds each; one without an end stays open until it is let go. */
  const streamed = (pieces: ReadonlyArray<readonly [number, string]>, open = false) => (init?: RequestInit) => new Response(new ReadableStream({
    async start(controller) {
      init?.signal?.addEventListener('abort', () => { try { controller.error(init.signal!.reason); } catch { /* closed by then */ } });
      for (const [after, piece] of pieces) {
        await new Promise((resolve) => { setTimeout(resolve, after * 1_000); });
        if (init?.signal?.aborted) return;
        controller.enqueue(new TextEncoder().encode(piece));
      }
      if (!open) controller.close();
    },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream;charset=UTF-8' } });
  const ask = (answer: (init?: RequestInit) => Response) => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn(async (_input: unknown, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return answer(init);
    }));
    const said = callAdvancedPromptEnhancer('claude-opus-5.5', 'system prompt', 'user prompt', { ...options, deadlineMs: 560_000, silentForMs: 150_000 });
    said.catch(() => undefined);
    return { said, bodies };
  };
  const options = { responseSchema: SCHEMA, deadlineMs: PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS };
  beforeEach(() => {
    vi.stubEnv('KIE_AI_API_KEY', 'test-key');
    for (const line of ['warn', 'error', 'info', 'log'] as const) vi.spyOn(console, line).mockImplementation(() => undefined);
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is streamed, and put together from its pieces wherever they were cut', async () => {
    const whole = event({ type: 'message_start', message: { content: [] } }) + thinks + words(PLAN.slice(0, 9)) + words(PLAN.slice(9)) + ends('end_turn');
    const { said, bodies } = ask(streamed([[0, whole.slice(0, 150)], [0, whole.slice(150, 333)], [0, whole.slice(333)]]));
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(said).resolves.toEqual({ enhancedPrompt: PLAN });
    expect(bodies[0]).toMatchObject({ stream: true, thinkingFlag: true });
  });

  it('is heard as it is written, all there is of it so far, and never its thinking', async () => {
    const onText = vi.fn();
    Object.assign(options, { onText });
    const { said } = ask(streamed([[0, thinks], [1, words(PLAN.slice(0, 9))], [1, words(PLAN.slice(9)) + ends('end_turn')]]));
    delete (options as { onText?: unknown }).onText;
    await vi.advanceTimersByTimeAsync(3_000);
    await said;
    expect(onText.mock.calls).toEqual([[PLAN.slice(0, 9)], [PLAN]]);
  });

  it('is kept when it takes four and a half minutes, as the slowest of eight did, and is not cut off on the way', async () => {
    // Asked of Kie with no limit on 2026-12-27: 40 to 271 s, and up to 81 s before the first piece.
    const { said } = ask(streamed([[81, thinks], [100, thinks], [90, words(PLAN) + ends('end_turn')]]));
    await vi.advanceTimersByTimeAsync(272_000);
    await expect(said).resolves.toEqual({ enhancedPrompt: PLAN });
  });

  it('is given up when nothing more comes, long before the time there is for it', async () => {
    const { said } = ask(streamed([[3, thinks]], true));
    let gaveUp = false;
    said.catch(() => { gaveUp = true; });
    await vi.advanceTimersByTimeAsync(150_000);
    expect(gaveUp).toBe(false);
    await vi.advanceTimersByTimeAsync(4_000);
    await expect(said).rejects.toThrow('timed out after 150000ms');
  });

  it.each([
    ['broke off before its end', () => streamed([[0, words(PLAN)]])],
    ['used all its room up in thought', () => streamed([[0, thinks + ends('max_tokens')]])],
    ['failed on the way', () => streamed([[0, thinks + event({ type: 'error', error: { type: 'overloaded_error', message: 'busy' } })]])],
    ['was a failure and no stream', () => () => json({ code: 500, msg: 'internal error' })],
  ])('is no answer when it %s', async (_what, answer) => {
    const { said } = ask(answer());
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(said).rejects.toThrow('no answer from claude-opus-5.5');
  });

  it('is only for the model that can be streamed: another is asked as it always was', async () => {
    const sent = stubFetch(() => responsesAnswer(PLAN));
    await callAdvancedPromptEnhancer('gpt-6.3-astra', 'system prompt', 'user prompt', { ...options, silentForMs: 150_000 });
    expect(sent[0].body.stream).toBe(false);
    expect([...ADVANCED_WRITERS_STREAMED]).toEqual(['claude-opus-5.5', 'claude-opus-5.6']);
  });

  it('is told how hard to think where the model can be: Opus 5.6, and never 5.5', async () => {
    const sent = stubFetch(() => Response.json({ content: [{ type: 'text', text: PLAN }], stop_reason: 'end_turn' }));
    for (const writer of ['claude-opus-5.6', 'claude-opus-5.5'] as const) await callAdvancedPromptEnhancer(writer, 'system prompt', 'user prompt', { ...options, effort: 'medium' });
    expect(sent.map(({ body }) => [body.model, body.output_config])).toEqual([['claude-opus-5-6', { effort: 'medium' }], ['claude-opus-5-5', undefined]]);
  });

  it('says in the log how much it wrote and thought, under a name the log does not take for a secret', async () => {
    const said = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const logged = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    stubFetch(() => Response.json({ content: [{ type: 'text', text: PLAN }], stop_reason: 'end_turn', usage: { output_tokens: 39_900 }, credits_consumed: 66.8 }));
    await callAdvancedPromptEnhancer('claude-opus-5.6', 'system prompt', 'user prompt', options);
    expect(JSON.stringify([...said.mock.calls, ...logged.mock.calls])).toMatch(/written[^0-9]{1,6}39900/);
  });

  it('may search the web only where it is asked to, and only on the endpoint that can', async () => {
    const sent = stubFetch(() => responsesAnswer(PLAN));
    await callAdvancedPromptEnhancer('gpt-6.3-astra', 'system prompt', 'user prompt', { ...options, webSearch: true });
    await callAdvancedPromptEnhancer('gpt-6.3-astra', 'system prompt', 'user prompt', options);
    expect(sent.map(({ body }) => body.tools)).toEqual([[{ type: 'web_search' }], undefined]);
  });
});

describe('a Messages answer', () => {
  it('is the text of its text blocks, and no answer when it failed, stopped short or is empty', () => {
    expect(judgeMessagesAnswer({ content: [{ type: 'text', text: '{"a"' }, { type: 'text', text: ':1}' }], stop_reason: 'end_turn' }))
      .toEqual({ text: '{"a":1}', failure: null });
    expect(judgeMessagesAnswer({ error: { type: 'overloaded_error' } }).failure).toBe('error');
    expect(judgeMessagesAnswer({ code: 455, msg: 'maintenance' }).failure).toBe('error');
    expect(judgeMessagesAnswer({ content: [{ type: 'text', text: '{' }], stop_reason: 'max_tokens' }).failure).toBe('incomplete');
    expect(judgeMessagesAnswer({ content: [], stop_reason: 'end_turn' }).failure).toBe('empty');
  });
});

describe('a Fast ask its caller lets go', () => {
  beforeEach(() => {
    vi.stubEnv('KIE_AI_API_KEY', 'test-key');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('ends at once with every send of it, and asks nobody else', async () => {
    const signals: AbortSignal[] = [];
    vi.stubGlobal('fetch', vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise((_resolve, reject) => {
      signals.push(init!.signal!);
      init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason), { once: true });
    })));
    const letGo = new AbortController();
    const asked = callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000, cancelSignal: letGo.signal });
    const failure = expect(asked).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(signals).toHaveLength(1));

    letGo.abort();
    await failure;
    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    // Each send is told why, which is what decides whether it is recorded (provider-fetch.ts).
    expect(signals[0].reason).toBe(letGo.signal.reason);

    await expect(callPromptEnhancer('system prompt', 'user prompt', { deadlineMs: 45_000, cancelSignal: letGo.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(signals).toHaveLength(1);
  });
});

describe('a film\'s whole script', () => {
  beforeEach(() => {
    vi.stubEnv('KIE_AI_API_KEY', 'test-key');
    for (const method of ['warn', 'error', 'info', 'log'] as const) vi.spyOn(console, method).mockImplementation(() => undefined);
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  it('has the room its caller names, and any other answer what it had', async () => {
    const sent = stubFetch(() => messagesAnswer(PLAN));
    for (const answerTokens of [40_000, undefined]) {
      await callAdvancedPromptEnhancer('claude-opus-5.5', 'system', 'user', { responseSchema: SCHEMA, deadlineMs: 500_000, answerTokens });
    }
    expect(sent.map(({ body }) => body.max_tokens)).toEqual([40_000, 24_000]);
  });
});
