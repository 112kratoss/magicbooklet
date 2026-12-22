import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type AiUsageLedger,
  type HeldAiUsageLedger,
  type HeldAiUsageLedgerStartInput,
  buildAiUsageReplayResponse,
  hashAiUsageLedgerIdempotencyKey,
  markAiUsageSucceeded,
  refundAiUsageLedger,
  settleHeldAiUsageLedger,
  startHeldAiUsageLedger,
} from '@/lib/ai-usage-ledger';
import { logBackendInfo, logBackendWarning } from '@/lib/backend-logger';

vi.mock('@/lib/backend-logger', () => ({ logBackendInfo: vi.fn(), logBackendWarning: vi.fn() }));

const message: HeldAiUsageLedgerStartInput = {
  userId: 'user-1',
  maxCost: 400,
  feature: 'layout_assistant',
  provider: 'kie',
  model: 'claude-opus-5.5',
  medium: null,
  inputPrompt: 'Lower the camera',
  idempotencyKey: 'message-1',
};
const held: HeldAiUsageLedger = { eventId: 'usage-1', userId: 'user-1', heldCredits: 250, remainingCredits: 0 };
const fixed: AiUsageLedger = { eventId: 'usage-1', userId: 'user-1', cost: 6, remainingCredits: 0 };

function database(answer: unknown, error: { message: string } | null = null) {
  const rpc = vi.fn<(fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>>(async () => ({ data: answer, error }));
  return { rpc, client: { rpc } as never };
}

beforeEach(() => { vi.clearAllMocks(); });

describe('starting a held AI charge', () => {
  it('asks the database to hold the worst case, under the message\'s hashed key', async () => {
    const { client, rpc } = database({ status: 'started', event_id: 'usage-1', remaining_credits: 600, cost: 400 });

    await startHeldAiUsageLedger(client, message);

    expect(rpc.mock.calls).toEqual([['start_held_ai_usage_event', {
      p_user_id: 'user-1',
      p_max_cost: 400,
      p_feature: 'layout_assistant',
      p_provider: 'kie',
      p_model: 'claude-opus-5.5',
      p_medium: null,
      p_input_prompt: 'Lower the camera',
      p_client_request_key_hash: hashAiUsageLedgerIdempotencyKey('user-1', 'layout_assistant', 'message-1'),
    }]]);
  });

  it('says what was held, which a short balance makes less than the worst case', async () => {
    const { client } = database({ status: 'started', event_id: 'usage-1', remaining_credits: 0, cost: 250 });

    await expect(startHeldAiUsageLedger(client, message)).resolves.toEqual(held);
  });

  it.each([
    ['the database\'s answer', { status: 'insufficient_credits', remaining_credits: 0, required_credits: 1 }],
    ['an answer that names no price', { status: 'insufficient_credits', remaining_credits: 0 }],
  ])('refuses an empty balance with that balance and without the worst case, from %s', async (_name, answer) => {
    const { client } = database(answer);

    await expect(startHeldAiUsageLedger(client, message)).rejects.toMatchObject({
      status: 402,
      code: 'INSUFFICIENT_CREDITS',
      requiredCredits: 1,
      remainingCredits: 0,
      message: 'Insufficient credits.',
    });
  });

  it('says that something else is running, the balance and what it is short of, where a short hold is refused beside it', async () => {
    const { client } = database({ status: 'pending_elsewhere', remaining_credits: 1, credit_shortfall: 399 });

    await expect(startHeldAiUsageLedger(client, message)).rejects.toMatchObject({
      name: 'AiUsageLedgerError',
      status: 409,
      code: 'AI_USAGE_PENDING_ELSEWHERE',
      requiredCredits: undefined,
      remainingCredits: 1,
      creditShortfall: 399,
      message: 'Something else of yours is still running. Try again when it finishes.',
    });
  });

  it('cannot be started without a key, since a repeat of a lost start would hold twice', () => {
    // @ts-expect-error a held start names its key
    const keyless: HeldAiUsageLedgerStartInput = { ...message, idempotencyKey: null };
    expect(keyless.idempotencyKey).toBeNull();
  });

  it.each([undefined, null, Number.NaN, 2.5, 0, -1, 2_147_483_648, Infinity])('asks for nothing with a worst case the ledger cannot hold, and says so for good: %s', async (maxCost) => {
    const { client, rpc } = database({ status: 'started', event_id: 'usage-1', remaining_credits: 600, cost: 400 });

    await expect(startHeldAiUsageLedger(client, { ...message, maxCost: maxCost as number })).rejects.toMatchObject({
      name: 'AiUsageLedgerError', status: 500, code: 'INVALID_AI_USAGE_REQUEST',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('answers a repeat of a settled message with its charge and its reply', async () => {
    const { client } = database({
      status: 'succeeded_replay', event_id: 'usage-1', remaining_credits: 990, cost: 3, response_payload: { reply: 'Lowered.', remainingCredits: 997 },
    });

    const replay = await startHeldAiUsageLedger(client, message);

    expect(replay).toEqual({
      eventId: 'usage-1', userId: 'user-1', chargedCredits: 3, remainingCredits: 990, idempotentReplay: true,
      responsePayload: { reply: 'Lowered.', remainingCredits: 997 },
    });
    expect(replay.idempotentReplay && buildAiUsageReplayResponse(replay)).toEqual({ reply: 'Lowered.', remainingCredits: 990, idempotentReplay: true });
  });

  it.each([
    [{ status: 'in_progress', event_id: 'usage-1', remaining_credits: 0, cost: 250 }, 409, 'AI_USAGE_IN_PROGRESS'],
    [{ status: 'key_already_used', event_id: 'usage-1', remaining_credits: 250, cost: 250 }, 409, 'AI_USAGE_KEY_ALREADY_USED'],
    // Settled with no reply stored: read as a new hold, the message would run again for nothing.
    [{ status: 'succeeded_replay', event_id: 'usage-1', remaining_credits: 990, cost: 3, response_payload: null }, 409, 'AI_USAGE_REPLAY_UNAVAILABLE'],
    [{ status: 'invalid_cost' }, 400, 'INVALID_AI_USAGE_REQUEST'],
    [{ status: 'profile_not_found' }, 401, 'AI_USAGE_PROFILE_NOT_FOUND'],
    [null, 500, 'USAGE_EVENT_FAILED'],
  ])('reads %o as a fixed start\'s answer is read', async (answer, status, code) => {
    await expect(startHeldAiUsageLedger(database(answer).client, message)).rejects.toMatchObject({ status, code });
  });
});

describe('settling a held AI charge', () => {
  const settledAnswer = {
    status: 'succeeded', settled: true, event_id: 'usage-1', max_credits: 400, held_credits: 250, charged_credits: 3, returned_credits: 247, remaining_credits: 247,
  };

  it('sends what was used, and answers what was held, charged and returned', async () => {
    const { client, rpc } = database(settledAnswer);

    await expect(settleHeldAiUsageLedger(client, held, {
      actualCost: 3, outputText: 'x'.repeat(6000), responsePayload: { reply: 'Lowered.' },
    })).resolves.toEqual({
      status: 'succeeded', eventId: 'usage-1', settled: true, heldCredits: 250, chargedCredits: 3, returnedCredits: 247, remainingCredits: 247,
    });
    expect(rpc.mock.calls).toEqual([['settle_held_ai_usage_event', {
      p_event_id: 'usage-1', p_actual_cost: 3, p_output_text: 'x'.repeat(5000), p_response_payload: { reply: 'Lowered.' },
    }]]);
    expect(logBackendInfo).not.toHaveBeenCalled();
    expect(logBackendWarning).not.toHaveBeenCalled();
  });

  it('charges nothing for a message that used nothing', async () => {
    const { client, rpc } = database({ ...settledAnswer, charged_credits: 0, returned_credits: 250, remaining_credits: 250 });

    await expect(settleHeldAiUsageLedger(client, held, { actualCost: 0, outputText: '' })).resolves.toMatchObject({ chargedCredits: 0, returnedCredits: 250 });
    expect(rpc).toHaveBeenCalledWith('settle_held_ai_usage_event', expect.objectContaining({ p_actual_cost: 0, p_response_payload: null }));
  });

  it.each([undefined, null, Number.NaN, 2.5, -1, 2_147_483_648, Infinity])('sends nothing for an amount the ledger cannot charge, and says so for good: %s', async (actualCost) => {
    const { client, rpc } = database(settledAnswer);

    await expect(settleHeldAiUsageLedger(client, held, { actualCost: actualCost as number, outputText: 'done' })).rejects.toMatchObject({
      name: 'AiUsageLedgerError', status: 500, code: 'INVALID_AI_USAGE_REQUEST',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('sends the largest amount the ledger can count, for the maximum to be charged', async () => {
    const { client, rpc } = database({ ...settledAnswer, held_credits: 400, charged_credits: 400, returned_credits: 0 });

    await expect(settleHeldAiUsageLedger(client, held, { actualCost: 2_147_483_647, outputText: 'done' })).resolves.toMatchObject({ chargedCredits: 400 });
    expect(rpc.mock.calls[0][1].p_actual_cost).toBe(2_147_483_647);
  });

  it('tells a person with no more credits from a worst case that was too low, and notes what neither paid', async () => {
    const short = { ...settledAnswer, held_credits: 1, charged_credits: 51, returned_credits: 0, remaining_credits: 0 };
    await settleHeldAiUsageLedger(database(short).client, held, { actualCost: 300, outputText: 'done' });

    expect(vi.mocked(logBackendInfo).mock.calls).toEqual([['ai_usage_short_of_credits', {
      eventId: 'usage-1', actualCost: 300, maxCredits: 400, heldCredits: 1, chargedCredits: 51,
    }]]);
    expect(logBackendWarning).not.toHaveBeenCalled();

    vi.clearAllMocks();
    const capped = { ...settledAnswer, held_credits: 400, charged_credits: 400, returned_credits: 0 };
    await settleHeldAiUsageLedger(database(capped).client, held, { actualCost: 410, outputText: 'done' });

    expect(vi.mocked(logBackendWarning).mock.calls).toEqual([['ai_usage_above_maximum', {
      eventId: 'usage-1', actualCost: 410, maxCredits: 400, heldCredits: 400, chargedCredits: 400,
    }]]);
    expect(logBackendInfo).not.toHaveBeenCalled();
  });

  it('notes nothing for a message paid in full above its hold, nor for a repeat', async () => {
    const madeUp = { ...settledAnswer, held_credits: 1, charged_credits: 300, returned_credits: 0, remaining_credits: 100 };

    await expect(settleHeldAiUsageLedger(database(madeUp).client, held, { actualCost: 300, outputText: 'done' })).resolves.toMatchObject({
      heldCredits: 1, chargedCredits: 300, returnedCredits: 0, remainingCredits: 100,
    });
    await settleHeldAiUsageLedger(database({ ...madeUp, status: 'already_succeeded', settled: false }).client, held, { actualCost: 350, outputText: 'done' });

    expect(logBackendInfo).not.toHaveBeenCalled();
    expect(logBackendWarning).not.toHaveBeenCalled();
  });

  it.each([
    ['the hold was refunded first', { status: 'transition_conflict', current_status: 'refunded', refunded: true }, 409, 'AI_USAGE_ALREADY_REFUNDED'],
    ['the charge was deleted with its account', { status: 'not_found' }, 500, 'INVALID_AI_USAGE_REQUEST'],
    ['the charge is a fixed one', { status: 'not_held', current_status: 'pending' }, 500, 'INVALID_AI_USAGE_REQUEST'],
  ])('has a code that ends the asking where %s', async (_name, refusal, status, code) => {
    const answer = { settled: false, event_id: 'usage-1', ...refusal };

    await expect(settleHeldAiUsageLedger(database(answer).client, held, { actualCost: 3, outputText: 'done' })).rejects.toMatchObject({
      name: 'AiUsageLedgerError', status, code,
    });
    // A fixed charge's callers refund it after any failure, and still read the one code they know.
    await expect(markAiUsageSucceeded(database(answer).client, fixed, 'done')).rejects.toMatchObject({ status: 500, code: 'USAGE_EVENT_FAILED' });
  });

  it.each([
    ['the call is cut off', async () => { throw new Error('fetch failed'); }],
    ['the database fails it', async () => ({ data: null, error: { message: 'deadlock detected' } })],
    ['the database gives no answer', async () => ({ data: null, error: null })],
    ['the answer is another charge\'s', async () => ({ data: { ...settledAnswer, event_id: 'usage-2' }, error: null })],
    ['another charge was refunded', async () => ({ data: { status: 'transition_conflict', event_id: 'usage-2' }, error: null })],
    ['another charge is not found', async () => ({ data: { status: 'not_found', event_id: 'usage-2' }, error: null })],
  ])('says it is not known to be settled where %s', async (_name, rpc) => {
    await expect(settleHeldAiUsageLedger({ rpc } as never, held, { actualCost: 3, outputText: 'done' })).rejects.toMatchObject({
      name: 'AiUsageLedgerError', status: 500, code: 'USAGE_EVENT_FAILED',
    });
  });

  it('is refunded whole by the refund every charge uses', async () => {
    const { client, rpc } = database({ status: 'refunded', settled: true, event_id: 'usage-1', remaining_credits: 250 });

    await expect(refundAiUsageLedger(client, held, new Error('provider timeout'))).resolves.toMatchObject({ status: 'refunded', remainingCredits: 250 });
    expect(rpc).toHaveBeenCalledWith('settle_ai_usage_event', expect.objectContaining({
      p_event_id: 'usage-1', p_outcome: 'refunded', p_error_message: 'provider timeout',
    }));
  });

  it.each([
    ['it was settled first', { status: 'transition_conflict', current_status: 'succeeded', refunded: false }, 409, 'AI_USAGE_ALREADY_SETTLED'],
    ['it was deleted with its account', { status: 'not_found' }, 500, 'INVALID_AI_USAGE_REQUEST'],
  ])('has a code that ends the asking for its refund where %s', async (_name, refusal, status, code) => {
    const answer = { settled: false, event_id: 'usage-1', ...refusal };

    for (const ledger of [held, { eventId: 'usage-1' }]) {
      await expect(refundAiUsageLedger(database(answer).client, ledger, new Error('provider timeout'))).rejects.toMatchObject({
        name: 'AiUsageLedgerError', status, code,
      });
    }
    // A fixed charge's callers still read the one code they know.
    await expect(refundAiUsageLedger(database(answer).client, fixed, new Error('provider timeout'))).rejects.toMatchObject({ status: 500, code: 'USAGE_EVENT_FAILED' });
  });

  it.each([
    ['the call is cut off', async () => { throw new Error('fetch failed'); }],
    ['the database fails it', async () => ({ data: null, error: { message: 'deadlock detected' } })],
    ['another charge was settled', async () => ({ data: { status: 'transition_conflict', event_id: 'usage-2' }, error: null })],
    ['another charge is not found', async () => ({ data: { status: 'not_found', event_id: 'usage-2' }, error: null })],
  ])('says it is not known to be refunded where %s', async (_name, rpc) => {
    await expect(refundAiUsageLedger({ rpc } as never, held, new Error('provider timeout'))).rejects.toMatchObject({
      name: 'AiUsageLedgerError', status: 500, code: 'USAGE_EVENT_FAILED',
    });
  });

  it('cannot be marked succeeded whole, which would keep all it holds', () => {
    // The type-check of the tests fails if this ever compiles; the database refuses it as well.
    // @ts-expect-error a held charge has no cost to keep
    const keepTheHold = () => markAiUsageSucceeded(database(null).client, held, 'done');
    expect(keepTheHold).toBeTypeOf('function');
  });
});

/** What each settle is asked with a reply, and the parameters it sends. */
const settles: Array<[string, (client: never, outputText: string, responsePayload?: Record<string, unknown>) => Promise<unknown>]> = [
  ['held', (client, outputText, responsePayload) => settleHeldAiUsageLedger(client, held, { actualCost: 3, outputText, responsePayload })],
  ['fixed', (client, outputText, responsePayload) => markAiUsageSucceeded(client, fixed, outputText, responsePayload)],
];

describe('a reply Postgres would refuse', () => {
  const settled = { status: 'succeeded', settled: true, event_id: 'usage-1', max_credits: 400, held_credits: 250, charged_credits: 3, returned_credits: 247, remaining_credits: 247 };

  it.each(settles)('goes to the %s settle without its NULs and half characters', async (_name, settle) => {
    const { client, rpc } = database(settled);

    await settle(client, 'a\0b\ud83dc\ude00d😀', { 're\0ply': ['x\ud83d', { 'k\ude00': 'y\0' }], kept: ['😀', '\\u0000 \\ud83d', '\n"\u001f', null, 1.5] });

    expect(rpc.mock.calls[0][1]).toMatchObject({
      p_event_id: 'usage-1',
      p_output_text: 'abcd😀',
      p_response_payload: { reply: ['x', { k: 'y' }], kept: ['😀', '\\u0000 \\ud83d', '\n"\u001f', null, 1.5] },
    });
  });

  it.each(settles)('is cut before a character that does not fit, for the %s settle', async (_name, settle) => {
    const { client, rpc } = database(settled);

    await settle(client, `a${'😀'.repeat(2600)}`);

    expect(rpc.mock.calls[0][1].p_output_text).toBe(`a${'😀'.repeat(2499)}`);
  });

  it.each(settles)('changes nothing the %s settle sends where there is nothing to drop', async (_name, settle) => {
    const { client, rpc } = database(settled);
    const payload = { reply: 'Lowered 😀', at: new Date('2026-12-22T00:00:00.000Z'), missing: undefined };

    await settle(client, `${'x'.repeat(4998)}😀😀`, payload);

    expect(rpc.mock.calls[0][1].p_output_text).toBe(`${'x'.repeat(4998)}😀`);
    expect(rpc.mock.calls[0][1].p_response_payload).toBe(payload);
  });

  it('does not stop a refund either, whose reason can hold the same', async () => {
    const { client, rpc } = database({ status: 'refunded', settled: true, event_id: 'usage-1', remaining_credits: 250 });

    await refundAiUsageLedger(client, held, new Error(`${'x'.repeat(998)}\0😀`));

    expect(rpc.mock.calls[0][1].p_error_message).toBe('x'.repeat(998));
  });
});
