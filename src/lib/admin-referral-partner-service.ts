import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Creator partners (owner, 2026-12-16: "LETS GO WITH 20", "I approve in admin").
 *
 * Invite & Earn pays an inviter the program's rate of every top-up a friend
 * makes. An operator makes an account a creator partner from its page in the
 * console, and the partner then earns this rate instead, on top-ups their
 * friends pay from that moment. The decision is written by
 * `set_referral_partner_rate` to the append-only `referral_partner_rates` log
 * (migration 20261216115516), which settlement reads: rewards already paid
 * keep the rate they were paid at, and the friend's own first-top-up bonus is
 * never touched.
 *
 * One fixed rate rather than a number typed into the console: a typed rate is
 * one keystroke away from 200% where 20% was meant, and the database refuses
 * anything above half of a top-up all the same.
 */
export const CREATOR_PARTNER_INVITER_REWARD_BPS = 2000;
export const CREATOR_PARTNER_INVITER_PERCENT = CREATOR_PARTNER_INVITER_REWARD_BPS / 100;

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export type AdminReferralPartnerDecision = {
  id: string;
  /** The rate decided, or null for the decision that ended a partnership. */
  inviterRewardBps: number | null;
  reviewerId: string;
  reason: string;
  createdAt: string;
};

export type AdminReferralPartnerState = {
  /** The partner rate in force, or null while the account earns the program's rate. */
  inviterRewardBps: number | null;
  /** Newest first. */
  history: AdminReferralPartnerDecision[];
};

export type AdminReferralPartnerResult = {
  status: 'updated' | 'unchanged' | 'not_found' | 'invalid';
  inviterRewardBps: number | null;
  error: string | null;
};

function bpsValue(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) ? value : null;
}

function invalid(message: string): AdminReferralPartnerResult {
  return { status: 'invalid', inviterRewardBps: null, error: message };
}

export async function setAdminReferralPartner(
  client: SupabaseClient,
  options: {
    userId: string;
    reviewerId: string;
    /** True makes the account a creator partner; false ends the partnership. */
    partner: boolean;
    reason: string;
  },
): Promise<AdminReferralPartnerResult> {
  if (!UUID_PATTERN.test(options.userId)) return invalid('User id must be a UUID.');
  if (!UUID_PATTERN.test(options.reviewerId)) return invalid('Reviewer id must be a UUID.');

  const reason = options.reason?.trim() ?? '';
  if (reason.length < 3 || reason.length > 1000) {
    return invalid('A reason of 3 to 1000 characters is required.');
  }

  const { data, error } = await client.rpc('set_referral_partner_rate', {
    p_user_id: options.userId,
    p_inviter_reward_bps: options.partner ? CREATOR_PARTNER_INVITER_REWARD_BPS : null,
    p_reason: reason,
    p_reviewer_id: options.reviewerId,
  });
  if (error) throw error;

  const result = (data ?? {}) as Record<string, unknown>;
  const status = result.status;
  if (status !== 'updated' && status !== 'unchanged' && status !== 'not_found' && status !== 'invalid') {
    throw new Error('Partner rate resolver returned an invalid response.');
  }

  return {
    status,
    inviterRewardBps: bpsValue(result.inviter_reward_bps),
    error: typeof result.error === 'string' ? result.error : null,
  };
}

export async function getAdminReferralPartnerState(
  client: SupabaseClient,
  userId: string,
  options: { limit?: number } = {},
): Promise<AdminReferralPartnerState> {
  // The same order settlement reads the log in (referral_partner_inviter_bps),
  // so the newest row here is the rate in force.
  const { data, error } = await client
    .from('referral_partner_rates')
    .select('id, inviter_reward_bps, reviewer_id, reason, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(options.limit ?? 25);
  if (error) throw error;

  const history = ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    inviterRewardBps: bpsValue(row.inviter_reward_bps),
    reviewerId: String(row.reviewer_id ?? ''),
    reason: String(row.reason ?? ''),
    createdAt: String(row.created_at ?? ''),
  }));

  return { inviterRewardBps: history[0]?.inviterRewardBps ?? null, history };
}
