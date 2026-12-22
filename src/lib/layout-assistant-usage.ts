import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { AiUsageLedgerError, readAiUsageEventStatusByKey, refundAiUsageLedger, settleHeldAiUsageLedger, startHeldAiUsageLedger } from '@/lib/ai-usage-ledger';

/**
 * What the layout assistant needs of the credit ledger, in one place: the service is written
 * against these three calls, and `LAYOUT_ASSISTANT_USAGE` below makes them of the AI usage ledger's
 * held charges (ai-usage-ledger.ts: `startHeldAiUsageLedger`, `settleHeldAiUsageLedger`,
 * `refundAiUsageLedger`).
 *
 * A message is charged by use: what its calls used at Kie, marked up.
 *
 * 1. `hold`: set aside the most the message can cost, or the whole balance where that is less,
 *    and say how much was set aside. Refused for an account with under one credit (402).
 * 2. `settle`: told what the message cost, uncapped; keep that, from the hold and, where a short
 *    hold does not cover it, from the balance of that moment, never above the ceiling the hold
 *    was asked with; give the rest back, and say what was kept and the balance after it. The
 *    answer stored with it replays under the same key. A settle that fails is sent again, never
 *    answered with a release: the change is saved by then, and giving the hold back would give
 *    the message away. "Already refunded" and "no such hold" are final. An amount the ledger
 *    cannot charge is not: the hold is still out, and the service settles for one it can.
 * 3. `release`: give all of it back.
 *
 * What the ledger does that the service counts on:
 * - a hold is one row of `ai_usage_events` under the feature `layout_assistant`, found again by
 *   the request's key (hashed with the account and the feature);
 * - a second request with a key whose first is still running is refused (`in_progress`), one
 *   whose first settled is answered with its stored answer and what it was charged (`replay`),
 *   and one whose first was released is refused for good (`key_used`);
 * - a hold left pending for ten minutes is released by the job that refunds stale charges
 *   (stale-ai-usage-refunds.ts), so a request that died mid-way keeps nothing;
 * - the credit history names the feature "Layout Studio assistant", and lists a message once it
 *   has settled, at what it charged.
 *
 * The route is closed by the price and by nothing here: while `LAYOUT_ASSISTANT_PRICING`
 * (layout-assistant.ts) is null it answers `LAYOUT_ASSISTANT_NOT_READY` before a model is asked
 * or a credit held.
 */

export interface LayoutAssistantHold {
  /** The ledger's own handle for the hold. */
  id: string;
  /** What was set aside: the ceiling asked for, or the whole balance where that was less. */
  heldCredits: number;
}

export type LayoutAssistantHoldResult =
  | { ok: true; hold: LayoutAssistantHold }
  /**
   * This key's message was answered before: here is that answer as it was stored, and what the
   * ledger charged for it, which the stored answer does not say (it was stored before the ledger
   * had charged).
   */
  | { ok: true; replay: Record<string, unknown>; chargedCredits: number; remainingCredits: number | null }
  | { ok: false; reason: 'insufficient_credits'; remainingCredits: number | null }
  /**
   * The balance does not cover the whole hold and something else of the account's is still
   * pending (another charge, a render): a short hold is not given beside it, since both could
   * then be kept from the same credits. Nothing is wrong with the balance: the same message goes
   * through once the other thing has finished, or at once with `creditShortfall` more credits.
   * The ledger's `AI_USAGE_PENDING_ELSEWHERE`, which counts only what began in the last hour. An
   * account with under one credit is never told this: it is `insufficient_credits`, whatever else
   * is running.
   */
  | { ok: false; reason: 'pending_elsewhere'; remainingCredits: number | null; creditShortfall: number | null }
  | { ok: false; reason: 'in_progress' | 'key_used' | 'invalid_key' };

export type LayoutAssistantSettlement =
  /** What was kept, which can be more than was held (made up from the balance) and never more than the ceiling. */
  | { ok: true; chargedCredits: number; remainingCredits: number | null }
  /**
   * Final, whatever is sent again, and nothing was charged. `already_refunded`: the hold was given
   * back whole before this settle came (the ledger's `AI_USAGE_ALREADY_REFUNDED`). `no_hold`: the
   * ledger has no held charge of that id (its `INVALID_AI_USAGE_REQUEST` for an amount it can
   * take). Neither is followed by a release: there is nothing of this message's to give back.
   */
  | { ok: false; reason: 'already_refunded' | 'no_hold' }
  /**
   * The amount is not one a ledger can charge (not a whole number of credits from 0 up). Nothing
   * was settled and the hold is still out: not an end. The service settles for an amount it can
   * take, or gives the hold back where nothing was applied.
   */
  | { ok: false; reason: 'invalid_amount' };

export interface LayoutAssistantUsage {
  /**
   * Whether the ledger has a message under this key, read without holding anything: `pending`
   * while it runs, `settled` once it was charged or given back, null where there is none. For a
   * message that comes with an older version of the layout than the stored one: a repeat of a
   * message that already changed the layout comes exactly so, from a page that never heard.
   */
  find(client: SupabaseClient, input: { userId: string; idempotencyKey: string }): Promise<'pending' | 'settled' | null>;
  hold(
    client: SupabaseClient,
    input: {
      userId: string;
      /**
       * The most the message can cost (`layoutAssistantHoldCredits`): what is held, where the
       * balance has it, and the ceiling no settle of this message goes above.
       */
      credits: number;
      idempotencyKey: string;
      /** The creator's message, for the ledger's record. */
      message: string;
      /** The model asked first, for the ledger's record. */
      model: string;
    },
  ): Promise<LayoutAssistantHoldResult>;
  /**
   * Charges what the message cost. It throws only where the ledger did not say what became of it
   * (its `USAGE_EVENT_FAILED`): the same settle is then sent again, and never answered with a
   * release. Every other answer of the ledger's is a result here.
   */
  settle(
    client: SupabaseClient,
    hold: LayoutAssistantHold,
    input: {
      /** What the message cost, in whole credits, uncapped: the ledger holds it to the ceiling. */
      credits: number;
      /** A line for the ledger's record of what was answered. */
      summary: string;
      /** The answer to replay under the same key, without the document and without its price. */
      answer: Record<string, unknown>;
    },
  ): Promise<LayoutAssistantSettlement>;
  release(client: SupabaseClient, hold: LayoutAssistantHold, reason: string): Promise<void>;
}

/** The feature a message is recorded under in the ledger. */
export const LAYOUT_ASSISTANT_USAGE_FEATURE = 'layout_assistant';

/** The most credits the ledger counts: Postgres's `integer`, as ai-usage-ledger.ts has it. */
const MAX_LEDGER_CREDITS = 2_147_483_647;

/** The ledger's refusals of a start that are the page's to act on. Any other is a failure, and thrown. */
const START_REFUSALS = {
  AI_USAGE_IN_PROGRESS: 'in_progress',
  AI_USAGE_KEY_ALREADY_USED: 'key_used',
  INVALID_IDEMPOTENCY_KEY: 'invalid_key',
} as const;

/** The port, made of the AI usage ledger's held charges. */
export const LAYOUT_ASSISTANT_USAGE: LayoutAssistantUsage = {
  find: (client, { userId, idempotencyKey }) => readAiUsageEventStatusByKey(client, { userId, feature: LAYOUT_ASSISTANT_USAGE_FEATURE, idempotencyKey }),
  async hold(client, { userId, credits, idempotencyKey, message, model }) {
    try {
      const started = await startHeldAiUsageLedger(client, {
        userId,
        // The most the message can cost: what is held where the balance has it, and the ceiling of every settle.
        maxCost: credits,
        feature: LAYOUT_ASSISTANT_USAGE_FEATURE,
        provider: 'kie',
        model,
        medium: null,
        inputPrompt: message,
        idempotencyKey,
      });
      if (started.idempotentReplay) {
        return { ok: true, replay: started.responsePayload, chargedCredits: started.chargedCredits, remainingCredits: started.remainingCredits };
      }
      return { ok: true, hold: { id: started.eventId, heldCredits: started.heldCredits } };
    } catch (error) {
      if (!(error instanceof AiUsageLedgerError)) throw error;
      if (error.code === 'INSUFFICIENT_CREDITS') return { ok: false, reason: 'insufficient_credits', remainingCredits: error.remainingCredits ?? null };
      if (error.code === 'AI_USAGE_PENDING_ELSEWHERE') {
        return { ok: false, reason: 'pending_elsewhere', remainingCredits: error.remainingCredits ?? null, creditShortfall: error.creditShortfall ?? null };
      }
      const reason = START_REFUSALS[error.code as keyof typeof START_REFUSALS];
      if (!reason) throw error;
      return { ok: false, reason };
    }
  },
  async settle(client, hold, { credits, summary, answer }) {
    // Judged here, by the ledger's own rule, so that its "invalid request" below can only mean
    // the other thing it says with that code: no held charge has this id.
    if (!Number.isInteger(credits) || credits < 0 || credits > MAX_LEDGER_CREDITS) return { ok: false, reason: 'invalid_amount' };
    try {
      const settled = await settleHeldAiUsageLedger(client, { eventId: hold.id, heldCredits: hold.heldCredits }, { actualCost: credits, outputText: summary, responsePayload: answer });
      return { ok: true, chargedCredits: settled.chargedCredits, remainingCredits: settled.remainingCredits };
    } catch (error) {
      // Final, whatever is sent again. Everything else (`USAGE_EVENT_FAILED`: the ledger did not
      // say what became of it) is thrown, and the service sends the same settle again.
      if (error instanceof AiUsageLedgerError && error.code === 'AI_USAGE_ALREADY_REFUNDED') return { ok: false, reason: 'already_refunded' };
      if (error instanceof AiUsageLedgerError && error.code === 'INVALID_AI_USAGE_REQUEST') return { ok: false, reason: 'no_hold' };
      throw error;
    }
  },
  async release(client, hold, reason) {
    try {
      // An Error, not its words: the refund records a bare string as "Unknown error".
      await refundAiUsageLedger(client, { eventId: hold.id }, new Error(reason));
    } catch (error) {
      // The charge settled before this came: there is nothing to give back, and that is an end.
      // Read by its name, so this holds before the ledger has the code and after.
      if (error instanceof AiUsageLedgerError && (error.code as string) === 'AI_USAGE_ALREADY_SETTLED') return;
      throw error;
    }
  },
};
