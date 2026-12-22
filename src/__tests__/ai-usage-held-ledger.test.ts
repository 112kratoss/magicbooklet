import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type AiUsageLedgerStartInput,
  type HeldAiUsageLedger,
  buildAiUsageReplayResponse,
  hashAiUsageLedgerIdempotencyKey,
  markAiUsageSucceeded,
  refundAiUsageLedger,
  settleHeldAiUsageLedger,
  startHeldAiUsageLedger,
} from '@/lib/ai-usage-ledger';
import { logBackendInfo } from '@/lib/backend-logger';

vi.mock('@/lib/backend-logger', () => ({ logBackendInfo: vi.fn() }));

const message: Omit<AiUsageLedgerStartInput, 'cost'> & { maxCost: number } = {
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

function database(answer: unknown, error: { message: string } | null = null) {
  const rpc = vi.fn(async () => ({ data: answer, error }));
  return { rpc, client: { rpc } as never };
}

beforeEach(() => { vi.mocked(logBackendInfo).mockClear(); });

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
    status: 'succeeded', settled: true, event_id: 'usage-1', held_credits: 250, charged_credits: 3, returned_credits: 247, remaining_credits: 247,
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
  });

  it('charges nothing for a message that used nothing', async () => {
    const { client, rpc } = database({ ...settledAnswer, charged_credits: 0, returned_credits: 250, remaining_credits: 250 });

    await expect(settleHeldAiUsageLedger(client, held, { actualCost: 0, outputText: '' })).resolves.toMatchObject({ chargedCredits: 0, returnedCredits: 250 });
    expect(rpc).toHaveBeenCalledWith('settle_held_ai_usage_event', expect.objectContaining({ p_actual_cost: 0, p_response_payload: null }));
  });

  it.each([undefined, null, Number.NaN, 2.5, -1])('sends nothing for an amount that is not whole credits: %s', async (actualCost) => {
    const { client, rpc } = database(settledAnswer);

    await expect(settleHeldAiUsageLedger(client, held, { actualCost: actualCost as number, outputText: 'done' })).rejects.toMatchObject({
      name: 'AiUsageLedgerError', status: 500, code: 'USAGE_EVENT_FAILED',
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it('logs a message that used more than its hold, once', async () => {
    const capped = { ...settledAnswer, charged_credits: 250, returned_credits: 0, remaining_credits: 0 };

    await settleHeldAiUsageLedger(database(capped).client, held, { actualCost: 260, outputText: 'done' });
    await settleHeldAiUsageLedger(database({ ...capped, status: 'already_succeeded', settled: false }).client, held, { actualCost: 260, outputText: 'done' });
    await settleHeldAiUsageLedger(database(capped).client, held, { actualCost: 250, outputText: 'done' });

    expect(vi.mocked(logBackendInfo).mock.calls).toEqual([['ai_usage_above_hold', { eventId: 'usage-1', heldCredits: 250, actualCost: 260 }]]);
  });

  it.each([
    ['the sweep refunded it first', { status: 'transition_conflict', settled: false, event_id: 'usage-1', current_status: 'refunded' }],
    ['the charge is a fixed one', { status: 'not_held', settled: false, event_id: 'usage-1', current_status: 'pending' }],
    ['the answer is another charge\'s', { ...settledAnswer, event_id: 'usage-2' }],
    ['the database gives no answer', null],
  ])('throws where %s', async (_name, answer) => {
    await expect(settleHeldAiUsageLedger(database(answer).client, held, { actualCost: 3, outputText: 'done' })).rejects.toMatchObject({
      status: 500, code: 'USAGE_EVENT_FAILED',
    });
  });

  it('is refunded whole by the refund every charge uses', async () => {
    const { client, rpc } = database({ status: 'refunded', settled: true, event_id: 'usage-1', remaining_credits: 250 });

    await expect(refundAiUsageLedger(client, held, new Error('provider timeout'))).resolves.toMatchObject({ status: 'refunded', remainingCredits: 250 });
    expect(rpc).toHaveBeenCalledWith('settle_ai_usage_event', expect.objectContaining({
      p_event_id: 'usage-1', p_outcome: 'refunded', p_error_message: 'provider timeout',
    }));
  });

  it('cannot be marked succeeded whole, which would keep all it holds', () => {
    // The type-check of the tests fails if this ever compiles; the database refuses it as well.
    // @ts-expect-error a held charge has no cost to keep
    const keepTheHold = () => markAiUsageSucceeded(database(null).client, held, 'done');
    expect(keepTheHold).toBeTypeOf('function');
  });
});
