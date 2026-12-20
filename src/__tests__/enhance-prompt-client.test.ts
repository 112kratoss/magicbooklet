import { afterEach, describe, expect, it, vi } from 'vitest';

import mobileApiContract from '../../contracts/mobile-api-v1.json';

// The session each ask finds; a test signs another account in by changing it.
const browser = vi.hoisted(() => ({ session: { access_token: 'token-1', user: { id: 'account-a' } } as object | null }));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: vi.fn(async () => ({ data: { session: browser.session } })),
    },
  },
}));

import {
  PROMPT_ENHANCE_ASK_AGAIN_DELAY_MS,
  PROMPT_ENHANCE_ASKS_AFTER_CONNECTION_FAILURE,
  PROMPT_ENHANCE_FAILED_MESSAGE,
  PROMPT_ENHANCE_ASKS_AFTER_TIMEOUT,
  PROMPT_ENHANCE_FOLLOW_MS,
  PROMPT_ENHANCE_KEY_HEADER,
  PROMPT_ENHANCE_POLL_DELAY_MS,
  PROMPT_ENHANCE_WAIT_HEADER,
  PROMPT_ENHANCE_WAIT_MS,
  PromptEnhancementError,
  requestPromptEnhancement,
} from '@/components/enhancePromptClient';
import {
  PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS,
  PROMPT_ENHANCER_CALLER_MARGIN_MS,
  PROMPT_ENHANCER_WAIT_HEADER,
  resolvePromptEnhancerDeadlineMs,
} from '@/lib/prompt-enhancer';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  browser.session = { access_token: 'token-1', user: { id: 'account-a' } };
});

describe('the web page’s enhancement request', () => {
  // A long brief takes the writer longer than one answer should keep the page waiting: the page
  // follows the press in the background, stating the wait it gives each answer.
  it('asks for the background and states its wait, by the contract', async () => {
    const sent: { headers: Headers | null; body: Record<string, unknown> | null } = { headers: null, body: null };
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      sent.headers = new Headers(init?.headers);
      sent.body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ enhancedPrompt: 'An enhanced poster prompt' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }));

    await expect(requestPromptEnhancement({
      medium: 'image',
      selectedModel: 'nano-banana-pro',
      prompt: 'A poster',
    })).resolves.toMatchObject({ enhancedPrompt: 'An enhanced poster prompt' });

    const { background } = mobileApiContract.endpoints.enhancePrompt;
    expect(sent.body?.[background.bodyField]).toBe(true);
    expect(PROMPT_ENHANCE_WAIT_HEADER).toBe(PROMPT_ENHANCER_WAIT_HEADER);
    expect(PROMPT_ENHANCE_WAIT_MS).toBe(background.clientWaitMs);
    expect(PROMPT_ENHANCE_POLL_DELAY_MS).toBe(background.pollDelayMs);
    expect(PROMPT_ENHANCE_FOLLOW_MS).toBe(background.followMs);
    expect(sent.headers?.get(PROMPT_ENHANCER_WAIT_HEADER)).toBe(String(PROMPT_ENHANCE_WAIT_MS));
    // The server answers within the stated wait, less its margin, written or not...
    expect(resolvePromptEnhancerDeadlineMs(sent.headers!)).toBe(PROMPT_ENHANCE_WAIT_MS - PROMPT_ENHANCER_CALLER_MARGIN_MS);
    // ...and the page follows the press past the end of the writer's time.
    expect(PROMPT_ENHANCE_FOLLOW_MS).toBeGreaterThanOrEqual(PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS + PROMPT_ENHANCE_WAIT_MS);
  });
});

// Who writes a press (owner, 2026-12-20): Fast, or an Advanced model picked beside Enhance, which
// Fast replaces when it cannot answer, at Fast's price.
describe('the writer of a press', () => {
  const { writer } = mobileApiContract.endpoints.enhancePrompt;
  const poster = { medium: 'image' as const, selectedModel: 'nano-banana-pro', prompt: 'A poster' };

  function answerWith(status: number, body: Record<string, unknown>) {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal('fetch', vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    }));
    return bodies;
  }

  it('sends an Advanced writer by the contract, and sends nothing for Fast', async () => {
    const bodies = answerWith(200, { enhancedPrompt: 'An enhanced poster prompt' });

    await requestPromptEnhancement({ ...poster, writer: 'claude-opus-5.5' });
    await requestPromptEnhancement({ ...poster, writer: 'fast' });
    await requestPromptEnhancement(poster);

    expect(bodies[0][writer.bodyField]).toBe('claude-opus-5.5');
    expect(writer.advanced).toContain('claude-opus-5.5');
    expect(bodies[1]).not.toHaveProperty(writer.bodyField);
    expect(bodies[2]).not.toHaveProperty(writer.bodyField);
  });

  it('reads an Advanced press Fast wrote as the contract\'s note, with the balance after the refund', async () => {
    answerWith(200, writer.fellBackResponse);

    await expect(requestPromptEnhancement({ ...poster, writer: 'claude-opus-5.5' })).resolves.toMatchObject({
      enhancedPrompt: writer.fellBackResponse.enhancedPrompt,
      remainingCredits: writer.fellBackResponse.remainingCredits,
      fellBackNote: writer.fellBackNote,
    });
  });

  it('says the whole price an Advanced press needs when the balance is short', async () => {
    answerWith(writer.insufficientCredits.status, writer.insufficientCredits.response);

    await expect(requestPromptEnhancement({ ...poster, writer: 'gpt-6.3-astra' }))
      .rejects.toThrow(`Not enough credits (${writer.advancedCostCredits} required)`);
  });
});

// The ledger keeps a settled answer under the press's key and hands it to a second
// ask, so an answer lost on the way back is fetched again instead of paid for twice.
describe('one press, one key', () => {
  const { askAgain, background, errors } = mobileApiContract.endpoints.enhancePrompt;
  const poster = { medium: 'image' as const, selectedModel: 'nano-banana-pro', prompt: 'A poster' };

  type Ask = { key: string | null; signal: AbortSignal | null };
  type Step = Response | Error | 'hang';

  // Each ask takes the next step: an answer, a dropped connection, or no answer at all.
  function stubAsks(steps: Step[]): Ask[] {
    const asks: Ask[] = [];
    vi.stubGlobal('fetch', vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      asks.push({ key: new Headers(init?.headers).get(askAgain.keyHeader), signal: init?.signal ?? null });
      const step = steps.shift() ?? 'hang';
      if (step === 'hang') {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
        });
      }
      return step instanceof Error ? Promise.reject(step) : Promise.resolve(step);
    }));
    return asks;
  }

  const answer = (enhancedPrompt: string) => new Response(JSON.stringify({ enhancedPrompt }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  const refusal = ({ status, response }: { status: number; response: object }) => new Response(JSON.stringify(response), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
  const dropped = () => new TypeError('Failed to fetch');
  // A press not yet written, as the server answers it.
  const running = (response: object = background.response) => new Response(JSON.stringify(response), {
    status: background.status,
    headers: { 'Content-Type': 'application/json' },
  });

  it('asks again by the contract’s rule', () => {
    expect(PROMPT_ENHANCE_KEY_HEADER).toBe(askAgain.keyHeader);
    expect(PROMPT_ENHANCE_ASK_AGAIN_DELAY_MS).toBe(askAgain.delayMs);
    expect(PROMPT_ENHANCE_ASKS_AFTER_CONNECTION_FAILURE).toBe(askAgain.afterConnectionFailure);
    expect(PROMPT_ENHANCE_ASKS_AFTER_TIMEOUT).toBe(askAgain.afterTimeout);
  });

  it('sends a key of its own with each press', async () => {
    const asks = stubAsks([answer('One'), answer('Two')]);

    await requestPromptEnhancement(poster);
    await requestPromptEnhancement(poster);

    expect(asks[0].key).toMatch(/\S/);
    expect(asks[1].key).toMatch(/\S/);
    expect(asks[1].key).not.toBe(asks[0].key);
  });

  it('asks again under the same key when the connection drops, twice at most', async () => {
    vi.useFakeTimers();
    const asks = stubAsks([dropped(), dropped(), answer('The answer the first ask paid for')]);

    const pressed = requestPromptEnhancement(poster);
    await vi.advanceTimersByTimeAsync(askAgain.delayMs * askAgain.afterConnectionFailure);

    await expect(pressed).resolves.toMatchObject({ enhancedPrompt: 'The answer the first ask paid for' });
    expect(asks.map((ask) => ask.key)).toEqual(Array(3).fill(asks[0].key));

    // One more drop in a row ends the press, said as a connection fault.
    const lostAsks = stubAsks([dropped(), dropped(), dropped(), answer('Never asked for')]);
    const lost = requestPromptEnhancement(poster).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(askAgain.delayMs * (askAgain.afterConnectionFailure + 1));

    const error = await lost;
    expect(error).toBeInstanceOf(PromptEnhancementError);
    expect((error as Error).message).toMatch(/connection/i);
    expect(lostAsks).toHaveLength(1 + askAgain.afterConnectionFailure);
  });

  it('waits while the first ask is still running, then takes the answer it settled', async () => {
    vi.useFakeTimers();
    const asks = stubAsks([dropped(), refusal(errors.stillRunning), refusal(errors.stillRunning), answer('Settled answer')]);

    const pressed = requestPromptEnhancement(poster);
    await vi.advanceTimersByTimeAsync(askAgain.delayMs * 3);

    await expect(pressed).resolves.toMatchObject({ enhancedPrompt: 'Settled answer' });
    expect(asks).toHaveLength(4);
    expect(new Set(asks.map((ask) => ask.key)).size).toBe(1);
  });

  // A press the server is still writing is asked after every `retryAfterMs`, under its key, and
  // an ask about it is a read: no new press, no new charge.
  it('follows a press still being written every retryAfterMs, then takes it', async () => {
    vi.useFakeTimers();
    const asks = stubAsks([running(), running({ status: 'running', retryAfterMs: 3_000, idempotentReplay: true }), answer('The written brief')]);

    const pressed = requestPromptEnhancement(poster);
    await vi.advanceTimersByTimeAsync(background.response.retryAfterMs - 1);
    expect(asks).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(asks).toHaveLength(2);
    // The server may ask for a longer delay, and is taken at its word.
    await vi.advanceTimersByTimeAsync(3_000);

    await expect(pressed).resolves.toMatchObject({ enhancedPrompt: 'The written brief' });
    expect(asks).toHaveLength(3);
    expect(new Set(asks.map((ask) => ask.key)).size).toBe(1);
  });

  // Max review of PR 1133: after a 202, any 5xx ended the press as failed while the server went on
  // writing it and kept its price, for a prompt the creator never saw.
  it('keeps asking after a failed ask about a press it knows is being written, then takes the prompt', async () => {
    vi.useFakeTimers();
    const asks = stubAsks([
      running(),
      refusal({ status: 500, response: { error: 'Failed to read AI usage.' } }),
      new Response('<html>Bad gateway</html>', { status: 502 }),
      answer('The written brief'),
    ]);

    const pressed = requestPromptEnhancement(poster);
    await vi.advanceTimersByTimeAsync(background.pollDelayMs + askAgain.delayMs * 2);

    await expect(pressed).resolves.toMatchObject({ enhancedPrompt: 'The written brief' });
    expect(asks).toHaveLength(4);
    expect(new Set(asks.map((ask) => ask.key)).size).toBe(1);
  });

  it('says it lost the answer, and when the server is done, when asks keep failing to the end of the follow', async () => {
    vi.useFakeTimers();
    const pressedAt = Date.now();
    stubAsks([running(), ...Array.from({ length: 100 }, () => refusal({ status: 500, response: { error: 'Failed to read AI usage.' } }))]);

    const ended = requestPromptEnhancement(poster).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(background.followMs + askAgain.delayMs * 2);

    const error = await ended as PromptEnhancementError;
    expect(error).toBeInstanceOf(PromptEnhancementError);
    expect(error.message).toMatch(/connection/i);
    expect(error.settlesBy).toBe(pressedAt + background.followMs);
  });

  // Re-review of PR 1133: a limit's 429 during a follow ended it while the server went on writing and
  // charging the press. After an answer said it is being written, a limit only slows the asks.
  const limited = (retryAfterSeconds: number) => refusal({
    status: 429,
    response: { error: 'Too many requests. Please wait before trying again.', code: 'RATE_LIMITED', retryAfterSeconds },
  });

  it('waits out a limit that refuses an ask about a press being written, then takes the prompt', async () => {
    vi.useFakeTimers();
    const asks = stubAsks([running(), limited(5), answer('The written brief')]);

    const pressed = requestPromptEnhancement(poster);
    await vi.advanceTimersByTimeAsync(background.pollDelayMs);
    expect(asks).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(5_000 - 1);
    expect(asks).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);

    await expect(pressed).resolves.toMatchObject({ enhancedPrompt: 'The written brief' });
    expect(asks).toHaveLength(3);
    expect(new Set(asks.map((ask) => ask.key)).size).toBe(1);
  });

  it('says the limit stopped it, and when the server is done, when the limit outlasts the follow', async () => {
    vi.useFakeTimers();
    const pressedAt = Date.now();
    const asks = stubAsks([running(), limited(600), limited(600), answer('Never asked for')]);

    const ended = requestPromptEnhancement(poster).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(background.followMs + background.pollDelayMs);

    const error = await ended as PromptEnhancementError;
    expect(error).toBeInstanceOf(PromptEnhancementError);
    expect(error.message).toMatch(/too many/i);
    expect(error.settlesBy).toBe(pressedAt + background.followMs);
    // It asked once more at the follow's end, never past it.
    expect(asks).toHaveLength(3);
  });

  // Max review of PR 1133: the follow ran from the first ask, so a press whose first ask was lost
  // and whose second made it was given up on while the server still wrote it, and then charged.
  it('follows a press for the follow from the first answer saying it is being written', async () => {
    vi.useFakeTimers();
    const asks = stubAsks(['hang', ...Array.from({ length: 200 }, () => running())]);

    const pressed = requestPromptEnhancement(poster).catch((error: unknown) => error);
    // The first ask hears nothing in its wait; the second, after the delay, is the press.
    await vi.advanceTimersByTimeAsync(background.clientWaitMs + askAgain.delayMs);
    const followFrom = Date.now();
    await vi.advanceTimersByTimeAsync(background.followMs + background.pollDelayMs * 2);

    const error = await pressed as PromptEnhancementError;
    expect(error.message).toBe(background.tookTooLong);
    expect(asks).toHaveLength(1 + background.followMs / background.pollDelayMs + 1);
    expect(error.settlesBy).toBe(followFrom + background.followMs);
  });

  // Max review of PR 1133: the balance after the hold came in the press's first 202 and was dropped,
  // so the balance shown stayed the price too high while the prompt was written.
  it('gives the balance the press\'s first "being written" answer carries, which a later one does not', async () => {
    vi.useFakeTimers();
    stubAsks([
      running({ ...background.response, remainingCredits: 85 }),
      running({ status: 'running', retryAfterMs: background.pollDelayMs, idempotentReplay: true }),
      answer('The written brief'),
    ]);
    const onBalance = vi.fn();

    const pressed = requestPromptEnhancement(poster, { onBalance });
    await vi.advanceTimersByTimeAsync(background.pollDelayMs * 2);

    await expect(pressed).resolves.toMatchObject({ enhancedPrompt: 'The written brief' });
    expect(onBalance.mock.calls).toEqual([[85]]);
  });

  // The server writes for three minutes at most; a press still running at the end of the follow
  // stopped on the server, and the stale-charge refund pays it back.
  it('stops following a press still running once the follow has passed since its first ask', async () => {
    vi.useFakeTimers();
    const asks = stubAsks(Array.from({ length: 200 }, () => running()));

    const pressed = requestPromptEnhancement(poster).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(background.followMs + background.pollDelayMs * 2);

    const error = await pressed;
    expect(error).toBeInstanceOf(PromptEnhancementError);
    expect((error as Error).message).toBe(background.tookTooLong);
    expect(asks).toHaveLength(background.followMs / background.pollDelayMs + 1);
  });

  // A press still on screen that gives up on an ask it never heard back from leaves that ask
  // perhaps running on the server: it says when the server is done with it, as a stopped press
  // does, for the balance to be read again then.
  it('says when the server is done with a press it gave up on, with no signal aborted', async () => {
    vi.useFakeTimers();
    const firstAskAt = Date.now();
    stubAsks(Array.from({ length: 200 }, () => running()));

    const pressed = requestPromptEnhancement(poster).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(background.followMs + background.pollDelayMs * 2);

    const error = await pressed as PromptEnhancementError;
    expect(error).toBeInstanceOf(PromptEnhancementError);
    // The end of the follow, by which the server is done with the key.
    expect(error.settlesBy).toBe(firstAskAt + background.followMs);
  });

  it('says the same when its last ask lost its answer to a dropped connection', async () => {
    vi.useFakeTimers();
    stubAsks([dropped(), dropped(), dropped()]);

    const lost = requestPromptEnhancement(poster).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(askAgain.delayMs * (askAgain.afterConnectionFailure + 1));

    const error = await lost as PromptEnhancementError;
    expect(error.message).toMatch(/connection/i);
    expect(error.settlesBy).toBeGreaterThan(Date.now());
  });

  it('says the same for a refusal that ends the press after an ask that got no answer', async () => {
    vi.useFakeTimers();
    stubAsks([dropped(), refusal({ status: 429, response: { error: 'Too many prompt enhancements. Try again shortly.', code: 'RATE_LIMITED' } })]);

    const ended = requestPromptEnhancement(poster).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(askAgain.delayMs);

    const error = await ended as PromptEnhancementError;
    expect(error.message).toMatch(/too many/i);
    expect(error.settlesBy).toBeGreaterThan(Date.now());
  });

  // Review (2026-11-22): a failure that is not the client's own, after an ask that got no answer,
  // carried no time, so the balance was never read again for that earlier ask.
  it('says it for any other failure after an ask that got no answer, in the button\'s words', async () => {
    vi.useFakeTimers();
    stubAsks([dropped(), answer('Never asked for')]);
    const { supabase } = await import('@/lib/supabase');
    vi.mocked(supabase.auth.getSession).mockImplementationOnce(async () => ({ data: { session: browser.session } }) as never)
      .mockRejectedValueOnce(new Error('session storage unavailable'));

    const ended = requestPromptEnhancement(poster).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(askAgain.delayMs);

    const error = await ended as PromptEnhancementError;
    expect(error).toBeInstanceOf(PromptEnhancementError);
    expect(error.message).toBe(PROMPT_ENHANCE_FAILED_MESSAGE);
    expect(error.settlesBy).toBeGreaterThan(Date.now());
  });

  it.each([
    { status: 402, response: { error: 'Insufficient credits', required: 2 } },
    { status: 429, response: { error: 'Too many prompt enhancements. Try again shortly.', code: 'RATE_LIMITED', retryAfterSeconds: 30 } },
    { status: 502, response: { error: 'Prompt enhancement failed. Your credits have been refunded.', remainingCredits: 40 } },
  ])('says nothing of the kind for a $status the server gave its first ask', async (answered) => {
    stubAsks([refusal(answered)]);

    const error = await requestPromptEnhancement(poster).catch((caught: unknown) => caught) as PromptEnhancementError;

    expect(error).toBeInstanceOf(PromptEnhancementError);
    expect(error.settlesBy).toBeUndefined();
  });

  // An ask that got no answer may have started the press: a server's failure after it is an answer
  // lost, asked again as after a dropped connection, not the press's end.
  it('asks again after a failed ask that followed an ask with no answer, then takes the prompt', async () => {
    vi.useFakeTimers();
    const asks = stubAsks([dropped(), refusal({ status: 500, response: { error: 'Failed to read AI usage.' } }), answer('The written brief')]);

    const pressed = requestPromptEnhancement(poster);
    await vi.advanceTimersByTimeAsync(askAgain.delayMs * 2);

    await expect(pressed).resolves.toMatchObject({ enhancedPrompt: 'The written brief' });
    expect(asks).toHaveLength(3);
    expect(new Set(asks.map((ask) => ask.key)).size).toBe(1);

    const lostAsks = stubAsks([dropped(), ...Array.from({ length: 5 }, () => refusal({ status: 500, response: { error: 'Failed to read AI usage.' } }))]);
    const lost = requestPromptEnhancement(poster).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(askAgain.delayMs * (askAgain.afterConnectionFailure + 1));

    const error = await lost as PromptEnhancementError;
    expect(error.message).toMatch(/connection/i);
    expect(error.settlesBy).toBeGreaterThan(Date.now());
    expect(lostAsks).toHaveLength(1 + askAgain.afterConnectionFailure);
  });

  it('asks once more after an ask that got no answer in the wait it states', async () => {
    vi.useFakeTimers();
    const asks = stubAsks(['hang', answer('Answer to the second ask')]);

    const pressed = requestPromptEnhancement(poster);
    await vi.advanceTimersByTimeAsync(background.clientWaitMs - 1);
    expect(asks).toHaveLength(1);
    expect(asks[0].signal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1 + askAgain.delayMs);
    expect(asks[0].signal?.aborted).toBe(true);
    await expect(pressed).resolves.toMatchObject({ enhancedPrompt: 'Answer to the second ask' });
    expect(asks[1].key).toBe(asks[0].key);

    // A second silence in a row ends the press.
    const silentAsks = stubAsks(['hang', 'hang', answer('Never asked for')]);
    const lost = requestPromptEnhancement(poster).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync((background.clientWaitMs + askAgain.delayMs) * 2);

    expect(await lost).toBeInstanceOf(PromptEnhancementError);
    expect(silentAsks).toHaveLength(1 + askAgain.afterTimeout);
  });

  it('reads a refunded press as the refund, with the balance it brings, and asks no more', async () => {
    vi.useFakeTimers();
    const asks = stubAsks([running(), refusal(errors.refunded), answer('Never asked for')]);

    const ended = requestPromptEnhancement(poster).catch((caught: unknown) => caught);
    await vi.advanceTimersByTimeAsync(background.pollDelayMs);
    const error = await ended;

    expect(error).toBeInstanceOf(PromptEnhancementError);
    expect((error as Error).message).toBe(errors.refunded.response.error);
    expect((error as PromptEnhancementError).remainingCredits).toBe(errors.refunded.response.remainingCredits);
    expect(asks).toHaveLength(2);
  });

  it.each([
    { status: 402, response: { error: 'Insufficient credits', required: 2 } },
    { status: 429, response: { error: 'Too many prompt enhancements. Try again shortly.', code: 'RATE_LIMITED' } },
    { status: 502, response: { error: 'Prompt enhancement failed. Your credits have been refunded.', remainingCredits: 40 } },
  ])('asks no more after a $status', async (answered) => {
    const asks = stubAsks([refusal(answered), answer('Never asked for')]);

    await expect(requestPromptEnhancement(poster)).rejects.toBeInstanceOf(PromptEnhancementError);
    expect(asks).toHaveLength(1);
  });

  // A press is paid for by the account whose form pressed it. Another account signed in from
  // another tab takes the session before the page hears of it, and an ask sent under its token
  // would be a new paid press charged to it, with an answer that has nowhere to go.
  describe('under the account it was pressed for', () => {
    const signInAs = (id: string) => {
      browser.session = { access_token: `token-${id}`, user: { id } };
    };

    it('sends nothing under another account’s session', async () => {
      signInAs('account-b');
      const asks = stubAsks([answer('Never asked for')]);

      const error = await requestPromptEnhancement(poster, { account: 'account-a' }).catch((caught: unknown) => caught);

      expect(error).toBeInstanceOf(PromptEnhancementError);
      expect(asks).toHaveLength(0);
    });

    it('asks again under the account it was pressed for, with that session’s newest token', async () => {
      vi.useFakeTimers();
      const tokens: Array<string | null> = [];
      stubAsks([dropped(), answer('The answer the first ask paid for')]);
      const fetchMock = vi.mocked(fetch);
      fetchMock.mockImplementation(((original) => (input: RequestInfo | URL, init?: RequestInit) => {
        tokens.push(new Headers(init?.headers).get('Authorization'));
        return original(input, init);
      })(fetchMock.getMockImplementation()!));

      const pressed = requestPromptEnhancement(poster, { account: 'account-a' });
      await vi.advanceTimersByTimeAsync(1);
      browser.session = { access_token: 'token-refreshed', user: { id: 'account-a' } };
      await vi.advanceTimersByTimeAsync(askAgain.delayMs);

      await expect(pressed).resolves.toMatchObject({ enhancedPrompt: 'The answer the first ask paid for' });
      expect(tokens).toEqual(['Bearer token-1', 'Bearer token-refreshed']);
    });

    it.each([
      { pressedFor: 'account-a' },
      // Given no account (the workflow editor), the press is the first ask's session's.
      { pressedFor: undefined },
    ])('sends no retry once another account has the session (pressed for $pressedFor)', async ({ pressedFor }) => {
      vi.useFakeTimers();
      const asks = stubAsks([dropped(), answer('Charged to the other account')]);

      const pressed = requestPromptEnhancement(poster, { account: pressedFor }).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(1);
      signInAs('account-b');
      await vi.advanceTimersByTimeAsync(askAgain.delayMs * askAgain.afterConnectionFailure);

      expect(await pressed).toBeInstanceOf(PromptEnhancementError);
      expect(asks).toHaveLength(1);
    });
  });

  // Nothing is left to take the answer once the button has gone with its form, shot or node.
  describe('stopped by its signal', () => {
    it('asks no more once the signal is aborted, and ends without waiting out the delay', async () => {
      vi.useFakeTimers();
      const asks = stubAsks([refusal(errors.stillRunning), answer('Never asked for')]);
      const gone = new AbortController();

      let ended = false;
      const pressed = requestPromptEnhancement(poster, { signal: gone.signal }).catch((error: unknown) => error)
        .finally(() => { ended = true; });
      await vi.advanceTimersByTimeAsync(1);
      gone.abort();
      await vi.advanceTimersByTimeAsync(0);

      expect(ended).toBe(true);
      expect(await pressed).toBeInstanceOf(Error);
      await vi.advanceTimersByTimeAsync(askAgain.delayMs * 3);
      expect(asks).toHaveLength(1);
    });

    it('lets the ask already sent finish, so its answer is not lost', async () => {
      let send: (response: Response) => void = () => undefined;
      vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { send = resolve; })));
      const gone = new AbortController();

      const pressed = requestPromptEnhancement(poster, { signal: gone.signal });
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
      gone.abort();
      send(answer('Paid for before the button went'));

      await expect(pressed).resolves.toMatchObject({ enhancedPrompt: 'Paid for before the button went' });
    });

    it('sends nothing when the signal is aborted while the session is being read', async () => {
      const asks = stubAsks([answer('Never asked for')]);
      const { supabase } = await import('@/lib/supabase');
      let readSession: () => void = () => undefined;
      vi.mocked(supabase.auth.getSession).mockImplementationOnce(() => new Promise((resolve) => {
        readSession = () => resolve({ data: { session: browser.session } } as Awaited<ReturnType<typeof supabase.auth.getSession>>);
      }));
      const gone = new AbortController();

      const pressed = requestPromptEnhancement(poster, { signal: gone.signal }).catch((error: unknown) => error);
      gone.abort();
      readSession();

      expect(await pressed).toBeInstanceOf(Error);
      expect(asks).toHaveLength(0);
    });

    it('sends nothing when the signal is aborted before the first ask', async () => {
      const asks = stubAsks([answer('Never asked for')]);

      const error = await requestPromptEnhancement(poster, { signal: AbortSignal.abort() }).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(Error);
      // Nothing was sent, so nothing is left running for a balance to wait on.
      expect((error as PromptEnhancementError).settlesBy).toBeUndefined();
      expect(asks).toHaveLength(0);
    });

    // The server may still charge or refund a press it was working on when the button went: the
    // ending says by when it is done with the key, for the balance to be read again then.
    it.each([
      { left: 'still running', step: () => running() },
      { left: 'with its connection dropped', step: () => dropped() },
    ])('says by when a press left $left is settled', async ({ step }) => {
      vi.useFakeTimers();
      const firstAskAt = Date.now();
      const asks = stubAsks([dropped(), step(), answer('Never asked for')]);
      const gone = new AbortController();

      const pressed = requestPromptEnhancement(poster, { signal: gone.signal }).catch((error: unknown) => error);
      await vi.advanceTimersByTimeAsync(askAgain.delayMs);
      await vi.advanceTimersByTimeAsync(1);
      gone.abort();

      const error = await pressed;
      expect(error).toBeInstanceOf(PromptEnhancementError);
      // From the second ask, which may be the one that made the press: the first heard nothing back.
      expect((error as PromptEnhancementError).settlesBy).toBe(firstAskAt + askAgain.delayMs + background.followMs);
      expect(asks).toHaveLength(2);
    });

    // Stopped while an ask is out: that ask's outcome may end the press, while an earlier ask still
    // runs on the server. It ends at once, without the delay, and still says by when.
    // By when: from the answer that said the press is being written (it came 1 ms after its ask),
    // or, where none did, from the last ask, which may be the one that made it.
    it.each([
      { left: 'still running', before: [] as Step[], last: () => running() as Response | Error, answeredAfterMs: 1 },
      { left: 'on its last dropped connection', before: [dropped(), dropped()], last: () => dropped(), answeredAfterMs: 0 },
      { left: 'on a rate limit', before: [dropped()], last: () => refusal({ status: 429, response: { error: 'Too many prompt enhancements. Try again shortly.' } }), answeredAfterMs: 0 },
    ])('says by when a press stopped while an ask was out is settled ($left)', async ({ before, last, answeredAfterMs }) => {
      vi.useFakeTimers();
      const asks = stubAsks([...before, 'hang']);
      const fetchMock = vi.mocked(fetch);
      let send: (step: Response | Error) => void = () => undefined;
      fetchMock.mockImplementation(((original) => (input: RequestInfo | URL, init?: RequestInit) => {
        if (asks.length < before.length) return original(input, init);
        asks.push({ key: null, signal: null });
        return new Promise<Response>((resolve, reject) => {
          send = (step) => (step instanceof Error ? reject(step) : resolve(step));
        });
      })(fetchMock.getMockImplementation()!));
      const gone = new AbortController();
      const firstAskAt = Date.now();

      let ended = false;
      const pressed = requestPromptEnhancement(poster, { signal: gone.signal }).catch((error: unknown) => error)
        .finally(() => { ended = true; });
      await vi.advanceTimersByTimeAsync(askAgain.delayMs * before.length);
      expect(asks).toHaveLength(before.length + 1);
      gone.abort();
      await vi.advanceTimersByTimeAsync(1);
      send(last());
      await vi.advanceTimersByTimeAsync(0);

      expect(ended).toBe(true);
      const error = await pressed;
      expect(error).toBeInstanceOf(PromptEnhancementError);
      expect((error as PromptEnhancementError).settlesBy)
        .toBe(firstAskAt + askAgain.delayMs * before.length + answeredAfterMs + background.followMs);
      await vi.advanceTimersByTimeAsync(askAgain.delayMs * 3);
      expect(asks).toHaveLength(before.length + 1);
    });
  });
});
