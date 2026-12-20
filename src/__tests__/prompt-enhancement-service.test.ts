import { beforeEach, describe, expect, it, vi } from 'vitest';

import { hashAiUsageLedgerIdempotencyKey } from '@/lib/ai-usage-ledger';
import {
  enhancePromptForUser,
  ADVANCED_WRITER_NOT_USED_REFUND_REASON,
  PROMPT_ENHANCEMENT_POLL_DELAY_MS,
  PROMPT_ENHANCEMENT_RUNNING_STATUS,
  type PromptEnhancementClient,
} from '@/lib/prompt-enhancement-service';
import {
  PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS,
  PROMPT_ENHANCER_BACKGROUND_SLOW_SECOND_ASK_MS,
  PROMPT_ENHANCER_PROVIDER_MODEL,
} from '@/lib/prompt-enhancer';

const buildEnhancerSystemPromptMock = vi.fn();
const callPromptEnhancerMock = vi.fn();
const callPromptEnhancerWithWriterMock = vi.fn();
const buildPromptEnhancementArtifactsMock = vi.fn();
const applyPromptEnhancementSafeguardsWithMetadataMock = vi.fn();
const inspectPromptQualityMock = vi.fn();

vi.mock('@/lib/prompt-enhancer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/prompt-enhancer')>();

  return {
    ...actual,
    buildEnhancerSystemPrompt: vi.fn((...args: unknown[]) => buildEnhancerSystemPromptMock(...args)),
    callPromptEnhancer: vi.fn((...args: unknown[]) => callPromptEnhancerMock(...args)),
    callPromptEnhancerWithWriter: vi.fn((...args: unknown[]) => callPromptEnhancerWithWriterMock(...args)),
    buildPromptEnhancementArtifacts: vi.fn((...args: unknown[]) => buildPromptEnhancementArtifactsMock(...args)),
    applyPromptEnhancementSafeguardsWithMetadata: vi.fn((...args: unknown[]) => applyPromptEnhancementSafeguardsWithMetadataMock(...args)),
  };
});

vi.mock('@/lib/prompt-quality', () => ({
  inspectPromptQuality: vi.fn((...args: unknown[]) => inspectPromptQualityMock(...args)),
}));

function createClient({
  remainingCredits = 98,
  rateLimitAllowed = true,
  usageStartError = null as Error | null,
  // A press started earlier under the request's key, as the ledger holds it.
  earlierPress = null as null | { status: 'pending' | 'succeeded' | 'refunded'; responsePayload?: Record<string, unknown> },
} = {}) {
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const updates: Record<string, unknown>[] = [];
  const reads: Array<{ columns: string; filters: Array<[string, unknown]> }> = [];
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    rpcCalls.push({ fn, args });

    if (fn === 'check_backend_rate_limit') {
      return {
        data: {
          allowed: rateLimitAllowed,
          limit: 60,
          remaining: rateLimitAllowed ? 59 : 0,
          retryAfterSeconds: rateLimitAllowed ? 0 : 42,
          resetAt: '2026-06-22T06:30:00.000Z',
        },
        error: null,
      };
    }

    if (fn === 'start_ai_usage_event') {
      if (usageStartError) {
        return { data: null, error: usageStartError };
      }

      if (earlierPress?.status === 'succeeded') {
        return {
          data: {
            status: 'succeeded_replay',
            event_id: 'event-earlier',
            remaining_credits: remainingCredits,
            cost: args.p_cost,
            response_payload: earlierPress.responsePayload ?? {},
          },
          error: null,
        };
      }

      if (earlierPress?.status === 'refunded') {
        return {
          data: { status: 'key_already_used', event_id: 'event-earlier', remaining_credits: remainingCredits, cost: args.p_cost },
          error: null,
        };
      }

      return {
        data: {
          status: 'started',
          event_id: 'event-1',
          remaining_credits: remainingCredits,
          cost: args.p_cost,
        },
        error: null,
      };
    }

    if (fn === 'refund_ai_usage_event') {
      return { data: true, error: null };
    }

    if (fn === 'settle_ai_usage_event') {
      return {
        data: {
          status: args.p_outcome,
          settled: true,
          event_id: args.p_event_id,
          remaining_credits: remainingCredits,
        },
        error: null,
      };
    }

    return { data: null, error: null };
  });
  const from = vi.fn((table: string) => {
    if (table !== 'ai_usage_events') {
      throw new Error(`Unexpected table access: ${table}`);
    }

    return {
      update(record: Record<string, unknown>) {
        updates.push(record);
        return {
          async eq() {
            return { error: null };
          },
        };
      },
      select(columns: string) {
        const read = { columns, filters: [] as Array<[string, unknown]> };
        reads.push(read);
        const query = {
          eq(column: string, value: unknown) {
            read.filters.push([column, value]);
            return query;
          },
          async maybeSingle() {
            return { data: earlierPress ? { status: earlierPress.status } : null, error: null };
          },
        };
        return query;
      },
    };
  });

  return {
    client: { rpc, from } as unknown as PromptEnhancementClient,
    rpc,
    rpcCalls,
    updates,
    reads,
  };
}

function createRequest(idempotencyKey?: string) {
  return new Request('http://localhost/api/enhance-prompt', {
    method: 'POST',
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
  });
}

describe('enhancePromptForUser', () => {
  it('rejects invalid prompt requests before privileged client or provider work', async () => {
    const clientFactory = vi.fn(() => createClient().client);

    await expect(enhancePromptForUser({
      body: {
        medium: 'image',
        selectedModel: 'unsupported-model',
        prompt: 'A founder portrait',
      },
      userId: 'user-1',
      request: createRequest(),
      client: clientFactory,
    })).resolves.toEqual({
      ok: false,
      status: 400,
      error: 'Unsupported model: unsupported-model',
    });

    expect(clientFactory).not.toHaveBeenCalled();
    expect(callPromptEnhancerMock).not.toHaveBeenCalled();
  });

  it('rate limits before starting paid usage or calling the provider', async () => {
    const client = createClient({ rateLimitAllowed: false });

    const result = await enhancePromptForUser({
      body: {
        medium: 'image',
        selectedModel: 'nano-banana-pro',
        prompt: 'Create a product poster',
      },
      userId: 'user-1',
      request: createRequest(),
      client: client.client,
    });

    expect(result).toMatchObject({
      ok: false,
      status: 429,
      code: 'RATE_LIMITED',
      retryAfterSeconds: 42,
    });
    expect(client.rpc).toHaveBeenCalledWith('check_backend_rate_limit', expect.objectContaining({
      p_scope: 'prompt-enhancement',
      p_subject_key: 'user-1',
    }));
    expect(client.rpcCalls.map((call) => call.fn)).toEqual(['check_backend_rate_limit']);
    expect(callPromptEnhancerMock).not.toHaveBeenCalled();
  });

  it('starts paid usage, enhances the prompt, and records the route response payload', async () => {
    const client = createClient({ remainingCredits: 41 });
    buildEnhancerSystemPromptMock.mockReturnValue('system prompt');
    callPromptEnhancerMock.mockResolvedValue({
      enhancedPrompt: 'provider structured response',
    });
    buildPromptEnhancementArtifactsMock.mockReturnValue({
      compiledPrompt: 'compiled prompt',
      agentId: 'test-enhancer',
      appliedSafeguards: ['artifact safeguard'],
    });
    applyPromptEnhancementSafeguardsWithMetadataMock.mockReturnValue({
      enhancedPrompt: 'final enhanced prompt',
      appliedSafeguards: ['metadata safeguard'],
    });
    inspectPromptQualityMock.mockReturnValue({
      qualityScore: 91,
      warnings: [{ code: 'minor_note', message: 'Minor note.' }],
    });

    const result = await enhancePromptForUser({
      body: {
        medium: 'image',
        selectedModel: 'nano-banana-pro',
        prompt: 'Create a product poster and the text reads SALE',
        context: { aspectRatio: '9:16' },
      },
      userId: 'user-1',
      request: createRequest('enhance-click-1'),
      client: client.client,
    });

    expect(buildEnhancerSystemPromptMock).toHaveBeenCalledWith(
      'image',
      'nano-banana-pro',
      { aspectRatio: '9:16' },
      'Create a product poster and the text reads SALE'
    );
    expect(callPromptEnhancerMock).toHaveBeenCalledWith(
      'system prompt',
      'Create a product poster and the text reads SALE',
      { responseSchema: expect.any(Object), deadlineMs: expect.any(Number) }
    );
    expect(result).toEqual({
      ok: true,
      response: {
        enhancedPrompt: 'final enhanced prompt',
        remainingCredits: 41,
        agentId: 'test-enhancer',
        qualityScore: 91,
        warnings: [{ code: 'minor_note', message: 'Minor note.' }],
        appliedSafeguards: ['artifact safeguard', 'metadata safeguard'],
      },
    });
    expect(client.rpcCalls).toContainEqual({
      fn: 'settle_ai_usage_event',
      args: expect.objectContaining({
        p_outcome: 'succeeded',
        p_output_text: 'final enhanced prompt',
        p_response_payload: expect.objectContaining({
        enhancedPrompt: 'final enhanced prompt',
        remainingCredits: 41,
      }),
      }),
    });
  });

  it('never tells the planner Google Search grounding is on for a model that has none', async () => {
    // Kie dropped google_search from Nano Banana (2026-10-20); a saved draft can still say true.
    const client = createClient({ remainingCredits: 41 });
    buildEnhancerSystemPromptMock.mockReturnValue('system prompt');
    callPromptEnhancerMock.mockResolvedValue({ enhancedPrompt: 'provider structured response' });
    buildPromptEnhancementArtifactsMock.mockReturnValue({ compiledPrompt: 'compiled prompt', agentId: 'test-enhancer', appliedSafeguards: [] });
    applyPromptEnhancementSafeguardsWithMetadataMock.mockReturnValue({ enhancedPrompt: 'final enhanced prompt', appliedSafeguards: [] });
    inspectPromptQualityMock.mockReturnValue({ qualityScore: 90, warnings: [] });

    await enhancePromptForUser({
      body: {
        medium: 'image',
        selectedModel: 'nano-banana-2',
        prompt: 'Latest phone launch poster',
        context: { aspectRatio: '1:1', googleSearch: true },
      },
      userId: 'user-1',
      request: createRequest('enhance-click-grounding'),
      client: client.client,
    });

    const context = buildEnhancerSystemPromptMock.mock.lastCall?.[2] as Record<string, unknown>;
    expect(context).toMatchObject({ aspectRatio: '1:1' });
    expect(context).not.toHaveProperty('googleSearch');
  });

  it('refunds paid usage when the provider fails after ledger start', async () => {
    const client = createClient({ remainingCredits: 41 });
    buildEnhancerSystemPromptMock.mockReturnValue('system prompt');
    callPromptEnhancerMock.mockRejectedValue(new Error('provider failure'));

    await expect(enhancePromptForUser({
      body: {
        medium: 'video',
        selectedModel: 'veo-3.1',
        prompt: 'Creator lifts the serum and smiles to camera',
      },
      userId: 'user-1',
      request: createRequest(),
      client: client.client,
    })).resolves.toEqual({
      ok: false,
      status: 502,
      error: 'Prompt enhancement failed. Your credits have been refunded.',
      // The balance the ledger's refund reports, rather than one worked out here: a refund that
      // failed is not counted as made (max review of PR 1133).
      remainingCredits: 41,
    });

    expect(client.rpcCalls.map((call) => call.fn)).toEqual([
      'check_backend_rate_limit',
      'start_ai_usage_event',
      'settle_ai_usage_event',
    ]);
    expect(client.rpcCalls.at(-1)?.args).toMatchObject({
      p_outcome: 'refunded',
      p_error_message: 'provider failure',
    });
    expect(client.updates).toHaveLength(0);
  });

  // An answer that lands after the caller has given up is charged and never shown,
  // so Kie gets what the caller waits, less what the route itself spent first.
  it.each<{ caller: string; headers: Record<string, string>; callerWaitMs?: number; deadlineMs: number }>([
    { caller: 'an app that has not said how long it waits', headers: { 'x-magicbooklet-client': 'mobile' }, deadlineMs: 25_000 },
    { caller: 'a caller that states 70 s', headers: { 'x-magicbooklet-wait-ms': '70000' }, deadlineMs: 53_000 },
    // The MCP server's request comes from an agent's client, which states no wait in a header,
    // so the server states the client's wait itself.
    { caller: 'an agent, as the MCP server states it', headers: {}, callerWaitMs: 50_000, deadlineMs: 45_000 },
  ])('gives Kie only the time $caller can wait for, counted from the request’s arrival', async ({ headers, callerWaitMs, deadlineMs }) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const client = createClient({ remainingCredits: 41 });
      const rpc = client.rpc.getMockImplementation()!;
      // The rate limit and the ledger hold take 3 s of the caller's wait.
      client.rpc.mockImplementation(async (fn: string, args: Record<string, unknown>) => {
        if (fn === 'check_backend_rate_limit') vi.setSystemTime(Date.now() + 3_000);
        return rpc(fn, args);
      });
      buildEnhancerSystemPromptMock.mockReturnValue('system prompt');
      callPromptEnhancerMock.mockResolvedValue({ enhancedPrompt: 'provider structured response' });
      buildPromptEnhancementArtifactsMock.mockReturnValue({ compiledPrompt: 'compiled prompt', agentId: 'test-enhancer', appliedSafeguards: [] });
      applyPromptEnhancementSafeguardsWithMetadataMock.mockReturnValue({ enhancedPrompt: 'final enhanced prompt', appliedSafeguards: [] });
      inspectPromptQualityMock.mockReturnValue({ qualityScore: 90, warnings: [] });

      await enhancePromptForUser({
        body: { medium: 'image', selectedModel: 'nano-banana-pro', prompt: 'Create a product poster' },
        userId: 'user-1',
        request: new Request('http://localhost/api/enhance-prompt', { method: 'POST', headers }),
        client: client.client,
        ...(callerWaitMs === undefined ? {} : { callerWaitMs }),
      });

      expect(callPromptEnhancerMock.mock.lastCall?.[2]).toMatchObject({ deadlineMs: deadlineMs - 3_000 });
    } finally {
      vi.useRealTimers();
    }
  });
});

// A long video brief takes the writer longer than a phone waits for one answer. A caller that
// follows the press in the background is answered within its wait, written or not, and the writer
// keeps the background's three minutes behind the answer; the caller asks again under its key.
describe('a background Enhance', () => {
  const brief = { medium: 'video', selectedModel: 'veo-3.1', prompt: 'Two rivals duel on a rooftop at dusk', background: true };
  const KEY = 'enhance:press-1';
  const followRequest = () => new Request('http://localhost/api/enhance-prompt', {
    method: 'POST',
    headers: { 'Idempotency-Key': KEY, 'x-magicbooklet-wait-ms': '25000' },
  });

  beforeEach(() => {
    callPromptEnhancerMock.mockReset();
    buildEnhancerSystemPromptMock.mockReset().mockReturnValue('system prompt');
    buildPromptEnhancementArtifactsMock.mockReset().mockReturnValue({ compiledPrompt: 'compiled brief', agentId: 'video-enhancer', appliedSafeguards: [] });
    applyPromptEnhancementSafeguardsWithMetadataMock.mockReset().mockReturnValue({ enhancedPrompt: 'the written brief', appliedSafeguards: [] });
    inspectPromptQualityMock.mockReset().mockReturnValue({ qualityScore: 90, warnings: [] });
  });

  it('answers a press written within the caller\'s wait whole, the writer given the background\'s time', async () => {
    const client = createClient({ remainingCredits: 96 });
    const runAfterResponse = vi.fn();
    callPromptEnhancerMock.mockResolvedValue({ enhancedPrompt: 'provider brief' });

    const result = await enhancePromptForUser({
      body: brief, userId: 'user-1', request: followRequest(), client: client.client, runAfterResponse,
    });

    expect(result).toMatchObject({ ok: true, response: { enhancedPrompt: 'the written brief', remainingCredits: 96 } });
    expect(result).not.toHaveProperty('status');
    expect(runAfterResponse).not.toHaveBeenCalled();
    const options = callPromptEnhancerMock.mock.lastCall?.[2] as { deadlineMs: number; slowSecondAskAfterMs?: number };
    expect(options.deadlineMs).toBeGreaterThan(PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS - 1_000);
    expect(options.deadlineMs).toBeLessThanOrEqual(PROMPT_ENHANCER_BACKGROUND_DEADLINE_MS);
    expect(options.slowSecondAskAfterMs).toBe(PROMPT_ENHANCER_BACKGROUND_SLOW_SECOND_ASK_MS);
    // The ledger was asked for the key once, and found no press under it.
    expect(client.reads).toEqual([{
      columns: 'status',
      filters: [
        ['user_id', 'user-1'],
        ['feature', 'prompt_enhancement'],
        ['client_request_key_hash', hashAiUsageLedgerIdempotencyKey('user-1', 'prompt_enhancement', KEY)],
      ],
    }]);
  });

  it.each([
    { outcome: 'written', settle: (resolve: (value: unknown) => void) => resolve({ enhancedPrompt: 'provider brief' }), settled: 'succeeded' },
    { outcome: 'refunded', settle: (_resolve: unknown, reject: (error: Error) => void) => reject(new Error('provider failure')), settled: 'refunded' },
  ])('answers 202 at the end of the caller\'s wait, and settles the press behind the answer once $outcome', async ({ settle, settled }) => {
    vi.useFakeTimers();
    try {
      const client = createClient({ remainingCredits: 96 });
      const scheduled: Array<() => Promise<unknown>> = [];
      let finish: { resolve: (value: unknown) => void; reject: (error: Error) => void } | null = null;
      callPromptEnhancerMock.mockImplementation(() => new Promise((resolve, reject) => { finish = { resolve, reject }; }));

      const answered = enhancePromptForUser({
        body: brief, userId: 'user-1', request: followRequest(), client: client.client,
        runAfterResponse: (task) => { scheduled.push(task); },
      });
      // The caller stated 25 s, of which the answer keeps 5 back.
      await vi.advanceTimersByTimeAsync(20_000);

      await expect(answered).resolves.toEqual({
        ok: true,
        status: PROMPT_ENHANCEMENT_RUNNING_STATUS,
        response: { status: 'running', retryAfterMs: PROMPT_ENHANCEMENT_POLL_DELAY_MS, remainingCredits: 96 },
      });
      expect(scheduled).toHaveLength(1);
      expect(client.rpcCalls.map((call) => call.fn)).toEqual(['check_backend_rate_limit', 'start_ai_usage_event']);

      const behind = scheduled[0]();
      settle(finish!.resolve, finish!.reject);
      await expect(behind).resolves.toBeUndefined();
      expect(client.rpcCalls.at(-1)).toMatchObject({ fn: 'settle_ai_usage_event', args: { p_outcome: settled } });
    } finally {
      vi.useRealTimers();
    }
  });

  const followLimitCheck = {
    fn: 'check_backend_rate_limit',
    args: { p_scope: 'prompt-enhancement-follow', p_subject_key: 'user-1', p_limit: 300, p_window_seconds: 600 },
  };

  // Re-review of PR 1133: polls counted against the follow limit, so a few presses followed at once
  // were refused while the server went on writing and charging them. A press is written for three
  // minutes at most and each is a press counted and charged, so its polls need no limit of their own.
  it('answers an ask about a press still being written from one read, counted against no limit and charging nothing', async () => {
    const client = createClient({ earlierPress: { status: 'pending' }, rateLimitAllowed: false });
    const beforeNewPress = vi.fn(async () => null);

    await expect(enhancePromptForUser({
      body: brief, userId: 'user-1', request: followRequest(), client: client.client, runAfterResponse: vi.fn(), beforeNewPress,
    })).resolves.toEqual({
      ok: true,
      status: PROMPT_ENHANCEMENT_RUNNING_STATUS,
      response: { status: 'running', retryAfterMs: PROMPT_ENHANCEMENT_POLL_DELAY_MS, idempotentReplay: true },
    });
    expect(client.rpcCalls).toEqual([]);
    expect(beforeNewPress).not.toHaveBeenCalled();
    expect(callPromptEnhancerMock).not.toHaveBeenCalled();
  });

  // Max review of PR 1133: asks under an old key were not counted at all.
  it('refuses an ask after a settled press past the follow limit, reading and charging nothing more', async () => {
    const client = createClient({ earlierPress: { status: 'succeeded' }, rateLimitAllowed: false });

    await expect(enhancePromptForUser({
      body: brief, userId: 'user-1', request: followRequest(), client: client.client, runAfterResponse: vi.fn(),
    })).resolves.toMatchObject({ ok: false, status: 429, code: 'RATE_LIMITED', retryAfterSeconds: 42 });
    expect(client.rpcCalls).toEqual([followLimitCheck]);
  });

  it('answers an ask about a written press with its replay, spending only the follow limit', async () => {
    const client = createClient({ remainingCredits: 96, earlierPress: { status: 'succeeded', responsePayload: { enhancedPrompt: 'the written brief', remainingCredits: 96 } } });
    const beforeNewPress = vi.fn(async () => null);

    await expect(enhancePromptForUser({
      body: brief, userId: 'user-1', request: followRequest(), client: client.client, runAfterResponse: vi.fn(), beforeNewPress,
    })).resolves.toEqual({
      ok: true,
      response: { enhancedPrompt: 'the written brief', remainingCredits: 96, idempotentReplay: true },
    });
    expect(client.rpcCalls.map((call) => call.fn)).toEqual(['check_backend_rate_limit', 'start_ai_usage_event']);
    expect(client.rpcCalls[0]).toEqual(followLimitCheck);
    expect(beforeNewPress).not.toHaveBeenCalled();
    expect(callPromptEnhancerMock).not.toHaveBeenCalled();
  });

  it('tells an ask about a refunded press that it failed, with the refunded balance', async () => {
    const client = createClient({ remainingCredits: 98, earlierPress: { status: 'refunded' } });

    await expect(enhancePromptForUser({
      body: brief, userId: 'user-1', request: followRequest(), client: client.client, runAfterResponse: vi.fn(),
    })).resolves.toEqual({
      ok: false,
      status: 409,
      code: 'AI_USAGE_KEY_ALREADY_USED',
      error: 'Prompt enhancement failed. Your credits have been refunded.',
      remainingCredits: 98,
    });
    expect(client.rpcCalls.map((call) => call.fn)).toEqual(['check_backend_rate_limit', 'start_ai_usage_event']);
  });

  it('puts a new press to the caller\'s check before the rate limit and the hold', async () => {
    const client = createClient();
    const refusal = { ok: false as const, status: 429, code: 'RATE_LIMITED', error: 'Daily agent spend reached.' };

    await expect(enhancePromptForUser({
      body: brief, userId: 'user-1', request: followRequest(), client: client.client, runAfterResponse: vi.fn(),
      beforeNewPress: async () => refusal,
    })).resolves.toEqual(refusal);
    expect(client.rpcCalls).toEqual([]);
    expect(callPromptEnhancerMock).not.toHaveBeenCalled();
  });

  it.each([
    { without: 'a key', request: () => new Request('http://localhost/api/enhance-prompt', { method: 'POST', headers: { 'x-magicbooklet-wait-ms': '25000' } }), runAfterResponse: vi.fn() },
    { without: 'a scheduler', request: followRequest, runAfterResponse: undefined },
  ])('answers a press asking for the background without $without whole, within the stated wait', async ({ request, runAfterResponse }) => {
    const client = createClient();
    callPromptEnhancerMock.mockResolvedValue({ enhancedPrompt: 'provider brief' });

    const result = await enhancePromptForUser({ body: brief, userId: 'user-1', request: request(), client: client.client, runAfterResponse });

    expect(result).toMatchObject({ ok: true, response: { enhancedPrompt: 'the written brief' } });
    expect(client.reads).toEqual([]);
    const options = callPromptEnhancerMock.mock.lastCall?.[2] as { deadlineMs: number; slowSecondAskAfterMs?: number };
    expect(options.deadlineMs).toBeLessThanOrEqual(20_000);
    expect(options.slowSecondAskAfterMs).toBeUndefined();
  });
});

/**
 * A ledger with a balance: a hold takes its cost, a refund gives it back, and a hold the balance
 * cannot cover is refused, as `start_ai_usage_event` does. A settle can be made to fail, applied or
 * not (an answer lost after the settle took), as many times as asked; one asked of a row settled the
 * other way is refused, as `settle_ai_usage_event` refuses it.
 */
function createBalanceClient(
  balance: number,
  options: {
    /** What a read of the balance finds, where it differs from what the ledger holds (a balance that changed between the two). */
    reportedBalance?: number;
    settleFailures?: Array<{ event: string; outcome: 'succeeded' | 'refunded'; times: number; applied?: boolean }>;
  } = {},
) {
  let credits = balance;
  let nextEvent = 1;
  const events = new Map<string, { cost: number; status: string; keyHash: unknown; model: unknown; feature: unknown }>();
  const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const failures = (options.settleFailures ?? []).map((failure) => ({ ...failure }));
  const applySettle = (eventId: string, outcome: string) => {
    const event = events.get(eventId)!;
    if (event.status === outcome) return `already_${outcome}`;
    if (event.status !== 'pending') return 'transition_conflict';
    if (outcome === 'refunded') credits += event.cost;
    event.status = outcome;
    return outcome;
  };
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    rpcCalls.push({ fn, args });
    if (fn === 'check_backend_rate_limit') {
      return { data: { allowed: true, limit: 60, remaining: 59, retryAfterSeconds: 0, resetAt: '2026-12-20T06:30:00.000Z' }, error: null };
    }
    if (fn === 'start_ai_usage_event') {
      const cost = args.p_cost as number;
      if (credits < cost) {
        return { data: { status: 'insufficient_credits', required_credits: cost, remaining_credits: credits }, error: null };
      }
      credits -= cost;
      const id = `event-${nextEvent++}`;
      events.set(id, { cost, status: 'pending', keyHash: args.p_client_request_key_hash, model: args.p_model, feature: args.p_feature });
      return { data: { status: 'started', event_id: id, remaining_credits: credits, cost }, error: null };
    }
    if (fn === 'settle_ai_usage_event') {
      const eventId = args.p_event_id as string;
      const outcome = args.p_outcome as string;
      const failure = failures.find((candidate) => candidate.event === eventId && candidate.outcome === outcome && candidate.times > 0);
      if (failure) {
        failure.times -= 1;
        if (failure.applied) applySettle(eventId, outcome);
        return { data: null, error: { message: 'connection reset' } };
      }
      const status = applySettle(eventId, outcome);
      return {
        data: status === 'transition_conflict'
          ? { status, event_id: eventId, current_status: events.get(eventId)!.status }
          : { status, settled: true, event_id: eventId, remaining_credits: credits },
        error: null,
      };
    }
    return { data: null, error: null };
  });
  const from = vi.fn((table: string) => ({
    select() {
      const query = {
        eq: () => query,
        maybeSingle: async () => ({
          data: table === 'profiles' ? { credits: options.reportedBalance ?? credits } : null,
          error: null,
        }),
      };
      return query;
    },
  }));
  return {
    client: { rpc, from } as unknown as PromptEnhancementClient,
    rpcCalls,
    events,
    statuses: () => [...events.values()].map((event) => event.status),
    balance: () => credits,
  };
}

describe('an Advanced Enhance', () => {
  const KEY = 'enhance:advanced-1';
  const press = (writer: unknown, extra: Record<string, unknown> = {}) => ({
    medium: 'video', selectedModel: 'veo-3.1', prompt: 'Two rivals duel on a rooftop at dusk', background: true, writer, ...extra,
  });
  const request = (key: string | null = KEY) => new Request('http://localhost/api/enhance-prompt', {
    method: 'POST',
    headers: { ...(key ? { 'Idempotency-Key': key } : {}), 'x-magicbooklet-wait-ms': '25000' },
  });

  beforeEach(() => {
    callPromptEnhancerMock.mockReset();
    callPromptEnhancerWithWriterMock.mockReset();
    buildEnhancerSystemPromptMock.mockReset().mockReturnValue('system prompt');
    buildPromptEnhancementArtifactsMock.mockReset().mockReturnValue({ compiledPrompt: 'compiled brief', agentId: 'video-enhancer', appliedSafeguards: [] });
    applyPromptEnhancementSafeguardsWithMetadataMock.mockReset().mockReturnValue({ enhancedPrompt: 'the written brief', appliedSafeguards: [] });
    inspectPromptQualityMock.mockReset().mockReturnValue({ qualityScore: 90, warnings: [] });
  });

  const starts = (rpcCalls: Array<{ fn: string; args: Record<string, unknown> }>) => rpcCalls
    .filter((call) => call.fn === 'start_ai_usage_event')
    .map((call) => ({ cost: call.args.p_cost, keyHash: call.args.p_client_request_key_hash, model: call.args.p_model, feature: call.args.p_feature }));
  const settles = (rpcCalls: Array<{ fn: string; args: Record<string, unknown> }>) => rpcCalls
    .filter((call) => call.fn === 'settle_ai_usage_event')
    .map((call) => [call.args.p_event_id, call.args.p_outcome]);

  it('holds Fast\'s price under the press\'s key and the rest apart, and keeps both when the model writes it', async () => {
    const ledger = createBalanceClient(100);
    callPromptEnhancerWithWriterMock.mockResolvedValue({ enhancedPrompt: 'provider brief', writer: 'claude-opus-5.5' });

    const result = await enhancePromptForUser({
      body: press('claude-opus-5.5'), userId: 'user-1', request: request(), client: ledger.client, runAfterResponse: vi.fn(),
    });

    expect(result).toMatchObject({
      ok: true,
      response: { enhancedPrompt: 'the written brief', remainingCredits: 85, writer: 'claude-opus-5.5', chargedCredits: 15 },
    });
    expect((result as { response: Record<string, unknown> }).response).not.toHaveProperty('fellBack');
    // Fast's price is Fast's whoever writes it; the price above it is a row of its own, which the
    // credit history names (max review of PR 1133).
    expect(starts(ledger.rpcCalls)).toEqual([
      { cost: 2, keyHash: hashAiUsageLedgerIdempotencyKey('user-1', 'prompt_enhancement', KEY), model: PROMPT_ENHANCER_PROVIDER_MODEL, feature: 'prompt_enhancement' },
      { cost: 13, keyHash: hashAiUsageLedgerIdempotencyKey('user-1', 'prompt_enhancement_advanced', `${KEY}:advanced`), model: 'claude-opus-5.5', feature: 'prompt_enhancement_advanced' },
    ]);
    expect(settles(ledger.rpcCalls)).toEqual([['event-1', 'succeeded'], ['event-2', 'succeeded']]);
    expect(ledger.balance()).toBe(85);
    expect(callPromptEnhancerWithWriterMock.mock.lastCall?.[0]).toBe('claude-opus-5.5');
    expect(callPromptEnhancerMock).not.toHaveBeenCalled();
  });

  it('gives back the price above Fast\'s before settling the press when Fast wrote it, and says who wrote it and what came back', async () => {
    const ledger = createBalanceClient(100);
    callPromptEnhancerWithWriterMock.mockResolvedValue({ enhancedPrompt: 'provider brief', writer: 'fast' });

    const result = await enhancePromptForUser({
      body: press('gpt-6.3-astra'), userId: 'user-1', request: request(), client: ledger.client, runAfterResponse: vi.fn(),
    });

    expect(result).toMatchObject({
      ok: true,
      response: {
        enhancedPrompt: 'the written brief',
        remainingCredits: 98,
        writer: 'fast',
        requestedWriter: 'gpt-6.3-astra',
        fellBack: true,
        chargedCredits: 2,
        refundedCredits: 13,
      },
    });
    // Refunded first, so the press's stored answer, and a replay asked between the two settles,
    // carry the balance the creator has (max review of PR 1133).
    expect(settles(ledger.rpcCalls)).toEqual([['event-2', 'refunded'], ['event-1', 'succeeded']]);
    expect(ledger.rpcCalls.find((call) => call.fn === 'settle_ai_usage_event' && call.args.p_outcome === 'succeeded')?.args.p_response_payload)
      .toMatchObject({ remainingCredits: 98, fellBack: true, refundedCredits: 13 });
    // The reason credit history names the refund by (re-review of PR 1133).
    expect(String(ledger.rpcCalls.find((call) => call.fn === 'settle_ai_usage_event' && call.args.p_outcome === 'refunded')?.args.p_error_message))
      .toMatch(new RegExp(`^${ADVANCED_WRITER_NOT_USED_REFUND_REASON}`));
    expect(ledger.balance()).toBe(98);
  });

  it('refunds both holds when no writer could write it', async () => {
    const ledger = createBalanceClient(100);
    callPromptEnhancerWithWriterMock.mockRejectedValue(new Error('every writer failed'));

    const result = await enhancePromptForUser({
      body: press('gemini-4-argon'), userId: 'user-1', request: request(), client: ledger.client, runAfterResponse: vi.fn(),
    });

    expect(result).toEqual({
      ok: false,
      status: 502,
      error: 'Prompt enhancement failed. Your credits have been refunded.',
      remainingCredits: 100,
    });
    expect(ledger.statuses()).toEqual(['refunded', 'refunded']);
    // A failed press is not one an Advanced model sat out: its history says it failed.
    for (const call of ledger.rpcCalls.filter((candidate) => candidate.fn === 'settle_ai_usage_event')) {
      expect(String(call.args.p_error_message)).not.toMatch(new RegExp(`^${ADVANCED_WRITER_NOT_USED_REFUND_REASON}`));
    }
    expect(ledger.balance()).toBe(100);
  });

  it.each([
    { balance: 10, what: 'only part of it' },
    { balance: 1, what: 'not even Fast\'s' },
  ])('holds nothing, and leaves the key unused, when the balance covers $what of the whole price', async ({ balance }) => {
    const ledger = createBalanceClient(balance);

    const result = await enhancePromptForUser({
      body: press('claude-opus-5.5'), userId: 'user-1', request: request(), client: ledger.client, runAfterResponse: vi.fn(),
    });

    // Max review of PR 1133: Fast's price was held and given back first, which used the press's key,
    // so a second ask after a lost answer read "refunded" where it should have read the price.
    expect(result).toEqual({ ok: false, status: 402, error: 'Insufficient credits', required: 15, remainingCredits: balance });
    expect(starts(ledger.rpcCalls)).toEqual([]);
    expect(ledger.balance()).toBe(balance);
    expect(callPromptEnhancerWithWriterMock).not.toHaveBeenCalled();
  });

  it('gives the press\'s hold back, and writes nothing, when the balance falls between its check and the rest\'s hold', async () => {
    const ledger = createBalanceClient(10, { reportedBalance: 100 });

    const result = await enhancePromptForUser({
      body: press('claude-opus-5.5'), userId: 'user-1', request: request(), client: ledger.client, runAfterResponse: vi.fn(),
    });

    expect(result).toEqual({ ok: false, status: 402, error: 'Insufficient credits', required: 15, remainingCredits: 10 });
    expect(starts(ledger.rpcCalls).map((start) => start.cost)).toEqual([2, 13]);
    expect(ledger.statuses()).toEqual(['refunded']);
    expect(ledger.balance()).toBe(10);
    expect(callPromptEnhancerWithWriterMock).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown writer', press('gpt-7-omega'), request(), /Unknown Enhance writer/],
    ['an Advanced press with no key to follow it by', press('claude-opus-5.5'), request(null), /latest version of Magic Booklet/],
    ['an Advanced press not followed in the background', press('claude-opus-5.5', { background: false }), request(), /latest version of Magic Booklet/],
  ])('refuses %s before anything is held', async (_what, body, sentRequest, error) => {
    const ledger = createBalanceClient(100);

    const result = await enhancePromptForUser({ body, userId: 'user-1', request: sentRequest, client: ledger.client, runAfterResponse: vi.fn() });

    expect(result).toMatchObject({ ok: false, status: 400, error: expect.stringMatching(error) });
    expect(ledger.rpcCalls.filter((call) => call.fn === 'start_ai_usage_event')).toHaveLength(0);
  });

  it('holds a Fast press once, at Fast\'s price, as before', async () => {
    const ledger = createBalanceClient(100);
    callPromptEnhancerMock.mockResolvedValue({ enhancedPrompt: 'provider brief' });

    const result = await enhancePromptForUser({
      body: press('fast'), userId: 'user-1', request: request(), client: ledger.client, runAfterResponse: vi.fn(),
    });

    expect(result).toMatchObject({ ok: true, response: { remainingCredits: 98 } });
    expect((result as { response: Record<string, unknown> }).response).not.toHaveProperty('writer');
    expect(starts(ledger.rpcCalls).map((start) => start.cost)).toEqual([2]);
    expect(callPromptEnhancerWithWriterMock).not.toHaveBeenCalled();
  });

  it('answers an ask after a settled Advanced press with its replay, holding nothing more', async () => {
    const client = createClient({
      remainingCredits: 98,
      earlierPress: {
        status: 'succeeded',
        responsePayload: { enhancedPrompt: 'the written brief', writer: 'fast', requestedWriter: 'claude-opus-5.5', fellBack: true, refundedCredits: 13 },
      },
    });

    const result = await enhancePromptForUser({
      body: press('claude-opus-5.5'), userId: 'user-1', request: request(), client: client.client, runAfterResponse: vi.fn(),
    });

    expect(result).toMatchObject({ ok: true, response: { enhancedPrompt: 'the written brief', fellBack: true, refundedCredits: 13, idempotentReplay: true } });
    expect(client.rpcCalls.filter((call) => call.fn === 'start_ai_usage_event')).toHaveLength(1);
  });
});

// Max review of PR 1133: the press's own settle and refund were not guarded, so a settle whose answer
// was lost refunded a written prompt and answered 500, and a refund that failed threw past the answer.
describe('a written Enhance and its charge', () => {
  const KEY = 'enhance:settle-1';
  const press = (writer: string) => ({
    medium: 'video', selectedModel: 'veo-3.1', prompt: 'Two rivals duel on a rooftop at dusk', background: true, writer,
  });
  const request = () => new Request('http://localhost/api/enhance-prompt', {
    method: 'POST',
    headers: { 'Idempotency-Key': KEY, 'x-magicbooklet-wait-ms': '25000' },
  });

  beforeEach(() => {
    callPromptEnhancerMock.mockReset();
    callPromptEnhancerWithWriterMock.mockReset();
    buildEnhancerSystemPromptMock.mockReset().mockReturnValue('system prompt');
    buildPromptEnhancementArtifactsMock.mockReset().mockReturnValue({ compiledPrompt: 'compiled brief', agentId: 'video-enhancer', appliedSafeguards: [] });
    applyPromptEnhancementSafeguardsWithMetadataMock.mockReset().mockReturnValue({ enhancedPrompt: 'the written brief', appliedSafeguards: [] });
    inspectPromptQualityMock.mockReset().mockReturnValue({ qualityScore: 90, warnings: [] });
  });

  it('keeps a written prompt, charged once, when the settle took but its answer was lost', async () => {
    const ledger = createBalanceClient(100, { settleFailures: [{ event: 'event-1', outcome: 'succeeded', times: 1, applied: true }] });
    callPromptEnhancerMock.mockResolvedValue({ enhancedPrompt: 'provider brief' });

    const result = await enhancePromptForUser({
      body: press('fast'), userId: 'user-1', request: request(), client: ledger.client, runAfterResponse: vi.fn(),
    });

    expect(result).toMatchObject({ ok: true, response: { enhancedPrompt: 'the written brief', remainingCredits: 98 } });
    expect(ledger.statuses()).toEqual(['succeeded']);
    expect(ledger.balance()).toBe(98);
  });

  it('answers with a written prompt the ledger would not settle, leaving its hold to the stale-charge refund', async () => {
    const ledger = createBalanceClient(100, { settleFailures: [{ event: 'event-1', outcome: 'succeeded', times: 2 }] });
    callPromptEnhancerMock.mockResolvedValue({ enhancedPrompt: 'provider brief' });

    const result = await enhancePromptForUser({
      body: press('fast'), userId: 'user-1', request: request(), client: ledger.client, runAfterResponse: vi.fn(),
    });

    expect(result).toMatchObject({ ok: true, response: { enhancedPrompt: 'the written brief' } });
    expect(settles(ledger.rpcCalls)).toEqual([['event-1', 'succeeded'], ['event-1', 'succeeded']]);
    expect(ledger.statuses()).toEqual(['pending']);
  });

  it('gives back an Advanced press\'s price above Fast\'s at once when the press itself could not be settled', async () => {
    const ledger = createBalanceClient(100, { settleFailures: [{ event: 'event-1', outcome: 'succeeded', times: 2 }] });
    callPromptEnhancerWithWriterMock.mockResolvedValue({ enhancedPrompt: 'provider brief', writer: 'claude-opus-5.5' });

    const result = await enhancePromptForUser({
      body: press('claude-opus-5.5'), userId: 'user-1', request: request(), client: ledger.client, runAfterResponse: vi.fn(),
    });

    expect(result).toMatchObject({ ok: true, response: { enhancedPrompt: 'the written brief', writer: 'claude-opus-5.5' } });
    expect(ledger.statuses()).toEqual(['pending', 'refunded']);
    expect(ledger.balance()).toBe(98);
  });

  it('says a press nothing was written for is refunded, with the balance after the refunds that were made, when one of them fails', async () => {
    const ledger = createBalanceClient(100, { settleFailures: [{ event: 'event-2', outcome: 'refunded', times: 1 }] });
    callPromptEnhancerWithWriterMock.mockRejectedValue(new Error('every writer failed'));

    const result = await enhancePromptForUser({
      body: press('claude-opus-5.5'), userId: 'user-1', request: request(), client: ledger.client, runAfterResponse: vi.fn(),
    });

    // The price above Fast's could not be given back now (the stale-charge run gives it back), so
    // the balance said is the one after Fast's refund alone, not 15 more.
    expect(result).toEqual({
      ok: false,
      status: 502,
      error: 'Prompt enhancement failed. Your credits have been refunded.',
      remainingCredits: 87,
    });
    expect(ledger.statuses()).toEqual(['refunded', 'pending']);
  });

  it('answers a press nothing was written for, rather than failing past it, when its refund fails', async () => {
    const ledger = createBalanceClient(100, { settleFailures: [{ event: 'event-1', outcome: 'refunded', times: 1 }] });
    callPromptEnhancerMock.mockRejectedValue(new Error('provider failure'));

    await expect(enhancePromptForUser({
      body: press('fast'), userId: 'user-1', request: request(), client: ledger.client, runAfterResponse: vi.fn(),
    })).resolves.toEqual({
      ok: false,
      status: 502,
      error: 'Prompt enhancement failed. Your credits have been refunded.',
      remainingCredits: 98,
    });
    expect(ledger.statuses()).toEqual(['pending']);
  });

  const settles = (rpcCalls: Array<{ fn: string; args: Record<string, unknown> }>) => rpcCalls
    .filter((call) => call.fn === 'settle_ai_usage_event')
    .map((call) => [call.args.p_event_id, call.args.p_outcome]);
});
