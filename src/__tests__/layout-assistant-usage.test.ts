// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { AiUsageLedgerError, readAiUsageEventStatusByKey, refundAiUsageLedger, settleHeldAiUsageLedger, startHeldAiUsageLedger } from '@/lib/ai-usage-ledger';
import { LAYOUT_ASSISTANT_USAGE, LAYOUT_ASSISTANT_USAGE_FEATURE } from '@/lib/layout-assistant-usage';

vi.mock('@/lib/backend-logger', () => ({ logBackendError: vi.fn(), logBackendInfo: vi.fn(), logBackendWarning: vi.fn() }));
vi.mock('@/lib/ai-usage-ledger', async (original) => ({
  ...(await original<typeof import('@/lib/ai-usage-ledger')>()),
  readAiUsageEventStatusByKey: vi.fn(),
  startHeldAiUsageLedger: vi.fn(),
  settleHeldAiUsageLedger: vi.fn(),
  refundAiUsageLedger: vi.fn(),
}));

// The layout assistant's three calls, made of the AI usage ledger's held charges: what is sent to
// the ledger, and what each of its answers and refusals becomes for the service.

const client = { name: 'the service role’s client' } as never;
const KEY = '5e500000-0000-4000-8000-000000000005';
const asked = { userId: 'user-1', credits: 109, idempotencyKey: KEY, message: 'Move June half a metre to her left.', model: 'gpt-6-1-terra' };
const hold = { id: 'usage-1', heldCredits: 109 };

const refusal = (code: AiUsageLedgerError['code'], status = 409, more: Partial<Pick<AiUsageLedgerError, 'remainingCredits' | 'creditShortfall'>> = {}) =>
  Object.assign(new AiUsageLedgerError('refused', status, code), more);

beforeEach(() => vi.clearAllMocks());

describe('asking after a key', () => {
  it('reads what the ledger has under the message\'s key and feature, and holds nothing', async () => {
    for (const status of ['pending', 'settled', null] as const) {
      vi.mocked(readAiUsageEventStatusByKey).mockResolvedValueOnce(status);
      expect(await LAYOUT_ASSISTANT_USAGE.find(client, { userId: 'user-1', idempotencyKey: KEY })).toBe(status);
    }
    expect(readAiUsageEventStatusByKey).toHaveBeenCalledWith(client, { userId: 'user-1', feature: 'layout_assistant', idempotencyKey: KEY });
    expect(startHeldAiUsageLedger).not.toHaveBeenCalled();
  });

  it('throws when the ledger cannot be read: the service then claims nothing about the message', async () => {
    const thrown = refusal('USAGE_EVENT_FAILED', 500);
    vi.mocked(readAiUsageEventStatusByKey).mockRejectedValueOnce(thrown);
    await expect(LAYOUT_ASSISTANT_USAGE.find(client, { userId: 'user-1', idempotencyKey: KEY })).rejects.toBe(thrown);
  });
});

describe('holding for a message', () => {
  it('asks the ledger to hold the message\'s worst case as its maximum, under the feature and the key', async () => {
    vi.mocked(startHeldAiUsageLedger).mockResolvedValueOnce({ eventId: 'usage-1', userId: 'user-1', heldCredits: 109, remainingCredits: 391 });
    expect(await LAYOUT_ASSISTANT_USAGE.hold(client, asked)).toEqual({ ok: true, hold: { id: 'usage-1', heldCredits: 109 } });
    expect(startHeldAiUsageLedger).toHaveBeenCalledWith(client, {
      userId: 'user-1',
      maxCost: 109,
      feature: 'layout_assistant',
      provider: 'kie',
      model: 'gpt-6-1-terra',
      medium: null,
      inputPrompt: 'Move June half a metre to her left.',
      idempotencyKey: KEY,
    });
    expect(LAYOUT_ASSISTANT_USAGE_FEATURE).toBe('layout_assistant');
  });

  it('says what was held where the balance had less than the worst case', async () => {
    vi.mocked(startHeldAiUsageLedger).mockResolvedValueOnce({ eventId: 'usage-2', userId: 'user-1', heldCredits: 7, remainingCredits: 0 });
    expect(await LAYOUT_ASSISTANT_USAGE.hold(client, asked)).toEqual({ ok: true, hold: { id: 'usage-2', heldCredits: 7 } });
  });

  it('answers a repeat of a settled message with its stored answer and what the ledger charged for it', async () => {
    vi.mocked(startHeldAiUsageLedger).mockResolvedValueOnce({
      eventId: 'usage-1',
      userId: 'user-1',
      chargedCredits: 4,
      remainingCredits: 496,
      idempotentReplay: true,
      responsePayload: { outcome: 'applied', reply: 'Moved June.' },
    });
    expect(await LAYOUT_ASSISTANT_USAGE.hold(client, asked)).toEqual({ ok: true, replay: { outcome: 'applied', reply: 'Moved June.' }, chargedCredits: 4, remainingCredits: 496 });
  });

  it('turns the ledger\'s refusals into the reasons the service acts on', async () => {
    const cases: Array<[AiUsageLedgerError, unknown]> = [
      [refusal('INSUFFICIENT_CREDITS', 402, { remainingCredits: 0 }), { ok: false, reason: 'insufficient_credits', remainingCredits: 0 }],
      [refusal('INSUFFICIENT_CREDITS', 402), { ok: false, reason: 'insufficient_credits', remainingCredits: null }],
      [
        refusal('AI_USAGE_PENDING_ELSEWHERE', 409, { remainingCredits: 12, creditShortfall: 97 }),
        { ok: false, reason: 'pending_elsewhere', remainingCredits: 12, creditShortfall: 97 },
      ],
      [refusal('AI_USAGE_PENDING_ELSEWHERE'), { ok: false, reason: 'pending_elsewhere', remainingCredits: null, creditShortfall: null }],
      [refusal('AI_USAGE_IN_PROGRESS'), { ok: false, reason: 'in_progress' }],
      [refusal('AI_USAGE_KEY_ALREADY_USED'), { ok: false, reason: 'key_used' }],
      [refusal('INVALID_IDEMPOTENCY_KEY', 400), { ok: false, reason: 'invalid_key' }],
    ];
    for (const [thrown, expected] of cases) {
      vi.mocked(startHeldAiUsageLedger).mockRejectedValueOnce(thrown);
      expect(await LAYOUT_ASSISTANT_USAGE.hold(client, asked), thrown.code).toEqual(expected);
    }
  });

  it('throws what is nobody\'s to act on: a failure of the ledger, a missing profile, anything else', async () => {
    for (const thrown of [refusal('USAGE_EVENT_FAILED', 500), refusal('AI_USAGE_PROFILE_NOT_FOUND', 401), refusal('AI_USAGE_REPLAY_UNAVAILABLE'), new Error('the database is away')]) {
      vi.mocked(startHeldAiUsageLedger).mockRejectedValueOnce(thrown);
      await expect(LAYOUT_ASSISTANT_USAGE.hold(client, asked)).rejects.toBe(thrown);
    }
  });
});

describe('settling a message', () => {
  const settlement = { credits: 4, summary: 'applied: Moved June.', answer: { outcome: 'applied', reply: 'Moved June.' } };

  it('tells the ledger the true figure and the answer to replay, and says what the ledger charged', async () => {
    vi.mocked(settleHeldAiUsageLedger).mockResolvedValueOnce({ status: 'succeeded', eventId: 'usage-1', settled: true, heldCredits: 109, chargedCredits: 4, returnedCredits: 105, remainingCredits: 496 });
    expect(await LAYOUT_ASSISTANT_USAGE.settle(client, hold, settlement)).toEqual({ ok: true, chargedCredits: 4, remainingCredits: 496 });
    expect(settleHeldAiUsageLedger).toHaveBeenCalledWith(
      client,
      { eventId: 'usage-1', heldCredits: 109 },
      { actualCost: 4, outputText: 'applied: Moved June.', responsePayload: { outcome: 'applied', reply: 'Moved June.' } },
    );
  });

  it('passes on a charge above a short hold, which the ledger makes up from the balance', async () => {
    vi.mocked(settleHeldAiUsageLedger).mockResolvedValueOnce({ status: 'succeeded', eventId: 'usage-2', settled: true, heldCredits: 2, chargedCredits: 8, returnedCredits: 0, remainingCredits: 4 });
    expect(await LAYOUT_ASSISTANT_USAGE.settle(client, { id: 'usage-2', heldCredits: 2 }, { ...settlement, credits: 8 })).toEqual({ ok: true, chargedCredits: 8, remainingCredits: 4 });
  });

  it('answers the two final refusals as results, so the service stops there', async () => {
    vi.mocked(settleHeldAiUsageLedger).mockRejectedValueOnce(refusal('AI_USAGE_ALREADY_REFUNDED'));
    expect(await LAYOUT_ASSISTANT_USAGE.settle(client, hold, settlement)).toEqual({ ok: false, reason: 'already_refunded' });
    // With an amount the ledger can take, its "invalid request" can only mean that it has no held charge of that id.
    vi.mocked(settleHeldAiUsageLedger).mockRejectedValueOnce(refusal('INVALID_AI_USAGE_REQUEST', 500));
    expect(await LAYOUT_ASSISTANT_USAGE.settle(client, hold, settlement)).toEqual({ ok: false, reason: 'no_hold' });
  });

  it('says so itself when the amount is not one a ledger can charge, without asking it: that is not the end of the message', async () => {
    for (const credits of [1.5, -1, Number.NaN, Number.POSITIVE_INFINITY, 2_147_483_648]) {
      expect(await LAYOUT_ASSISTANT_USAGE.settle(client, hold, { ...settlement, credits }), String(credits)).toEqual({ ok: false, reason: 'invalid_amount' });
    }
    expect(settleHeldAiUsageLedger).not.toHaveBeenCalled();
    // Nothing used is a whole number too, and the ledger's to take.
    vi.mocked(settleHeldAiUsageLedger).mockResolvedValueOnce({ status: 'succeeded', eventId: 'usage-1', settled: true, heldCredits: 109, chargedCredits: 0, returnedCredits: 109, remainingCredits: 500 });
    expect(await LAYOUT_ASSISTANT_USAGE.settle(client, hold, { ...settlement, credits: 0 })).toMatchObject({ ok: true, chargedCredits: 0 });
  });

  it('throws where the ledger did not say what became of it, which is what the service sends again', async () => {
    for (const thrown of [refusal('USAGE_EVENT_FAILED', 500), new Error('the database is away')]) {
      vi.mocked(settleHeldAiUsageLedger).mockRejectedValueOnce(thrown);
      await expect(LAYOUT_ASSISTANT_USAGE.settle(client, hold, settlement)).rejects.toBe(thrown);
    }
    expect(refundAiUsageLedger).not.toHaveBeenCalled();
  });
});

describe('releasing a hold', () => {
  it('gives all of it back, with the reason as an error the ledger records', async () => {
    vi.mocked(refundAiUsageLedger).mockResolvedValueOnce({ status: 'refunded', eventId: 'usage-1', settled: true, remainingCredits: 500 });
    await LAYOUT_ASSISTANT_USAGE.release(client, hold, 'no writer answered');
    expect(refundAiUsageLedger).toHaveBeenCalledWith(client, { eventId: 'usage-1' }, expect.any(Error));
    expect((vi.mocked(refundAiUsageLedger).mock.calls[0][2] as Error).message).toBe('no writer answered');
  });

  it('is done when the ledger says the charge was settled already: there is nothing to give back', async () => {
    // A code the ledger is about to have for a refund of a held charge that settled: read by its name, so this holds with or without it.
    vi.mocked(refundAiUsageLedger).mockRejectedValueOnce(refusal('AI_USAGE_ALREADY_SETTLED' as AiUsageLedgerError['code']));
    await expect(LAYOUT_ASSISTANT_USAGE.release(client, hold, 'the message failed')).resolves.toBeUndefined();
  });

  it('throws when the ledger does, for the service to log: the sweep of pending charges gives the hold back', async () => {
    const thrown = new Error('the database is away');
    vi.mocked(refundAiUsageLedger).mockRejectedValueOnce(thrown);
    await expect(LAYOUT_ASSISTANT_USAGE.release(client, hold, 'the message failed')).rejects.toBe(thrown);
  });
});
