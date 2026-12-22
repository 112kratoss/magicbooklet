import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * What the layout assistant needs of the credit ledger, in one place, so the service is written
 * against it before the ledger can do it.
 *
 * A message is charged by use: what its calls used at Kie, marked up. Today's AI usage ledger
 * (ai-usage-ledger.ts) charges a fixed amount at the start and then keeps it or gives all of it
 * back. Charging by use needs three things it does not have yet, being built beside this branch
 * (`feat/ai-usage-partial-settle`):
 *
 * 1. `hold`: set aside the most the message can cost, or the whole balance where that is less,
 *    and say how much was set aside. Refused only for an account with nothing (402).
 * 2. `settle`: told what the message cost, uncapped; keep that, from the hold and, where more
 *    was used than held, from what the balance has grown by since; give the rest back, and say
 *    what was kept and the balance after it. The answer stored with it replays under the same
 *    key. A settle that fails is sent again, never answered with a release: the change is saved
 *    by then, and giving the hold back would give the message away.
 * 3. `release`: give all of it back.
 *
 * Assumed of that work, and to be checked against it when it lands:
 * - a hold is one row of `ai_usage_events` under the feature `layout_assistant`, found again by
 *   the request's key (hashed with the account and the feature, as today);
 * - a second request with a key whose first is still running is refused (`in_progress`), one
 *   whose first succeeded is answered with its stored answer (`replay`), and one whose first was
 *   released is refused for good (`key_used`), as `startAiUsageLedger` does today;
 * - a hold left pending for ten minutes is released by the job that refunds stale charges
 *   (stale-ai-usage-refunds.ts), so a request that died mid-way keeps nothing;
 * - the credit history names the feature ("Layout assistant"), which its SQL does by a list.
 *
 * Until it lands there is no implementation: `LAYOUT_ASSISTANT_USAGE` is null, and the route
 * answers `LAYOUT_ASSISTANT_NOT_READY` before it asks a model. Nothing is charged by an
 * approximation in the meantime.
 */

export interface LayoutAssistantHold {
  /** The ledger's own handle for the hold. */
  id: string;
  /** What was set aside: the amount asked for, or the whole balance where that was less. */
  heldCredits: number;
}

export type LayoutAssistantHoldResult =
  | { ok: true; hold: LayoutAssistantHold }
  /** This key's message was answered before: here is that answer, as it was stored. */
  | { ok: true; replay: Record<string, unknown>; remainingCredits: number | null }
  | { ok: false; reason: 'insufficient_credits'; remainingCredits: number | null }
  /**
   * The balance does not cover the whole hold and something else of the account's is still
   * pending (another charge, a render): a short hold is not given beside it, since both could
   * then be kept from the same credits. Nothing is wrong with the balance: the same message goes
   * through once the other thing has finished.
   */
  | { ok: false; reason: 'pending_elsewhere' }
  | { ok: false; reason: 'in_progress' | 'key_used' | 'invalid_key' };

export interface LayoutAssistantSettlement {
  /** What was kept: what was asked, or the held amount where that was less. */
  chargedCredits: number;
  remainingCredits: number | null;
}

export interface LayoutAssistantUsage {
  hold(
    client: SupabaseClient,
    input: {
      userId: string;
      /** The most the message can cost (`layoutAssistantHoldCredits`). */
      credits: number;
      idempotencyKey: string;
      /** The creator's message, for the ledger's record. */
      message: string;
      /** The model asked first, for the ledger's record. */
      model: string;
    },
  ): Promise<LayoutAssistantHoldResult>;
  settle(
    client: SupabaseClient,
    hold: LayoutAssistantHold,
    input: {
      credits: number;
      /** A line for the ledger's record of what was answered. */
      summary: string;
      /** The answer to replay under the same key, with what it cost and without the document. */
      answer: Record<string, unknown>;
    },
  ): Promise<LayoutAssistantSettlement>;
  release(client: SupabaseClient, hold: LayoutAssistantHold, reason: string): Promise<void>;
}

/** The ledger's implementation, once it can settle by use. */
export const LAYOUT_ASSISTANT_USAGE: LayoutAssistantUsage | null = null;

/** The feature a message is recorded under in the ledger. */
export const LAYOUT_ASSISTANT_USAGE_FEATURE = 'layout_assistant';
