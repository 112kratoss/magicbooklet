import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it } from 'vitest';

import {
  CREATOR_PARTNER_INVITER_PERCENT,
  CREATOR_PARTNER_INVITER_REWARD_BPS,
  getAdminReferralPartnerState,
  setAdminReferralPartner,
} from '@/lib/admin-referral-partner-service';

const USER_ID = 'bbbbbbbb-0000-4000-8000-000000000002';
const REVIEWER_ID = 'aaaaaaaa-0000-4000-8000-000000000001';

function rpcClient(response: unknown, calls: unknown[][] = [], error: unknown = null) {
  return {
    rpc: (fn: string, args: unknown) => {
      calls.push([fn, args]);
      return Promise.resolve({ data: response, error });
    },
  } as unknown as SupabaseClient;
}

describe('creator partner rate', () => {
  // The owner's decision, 2026-12-16: "LETS GO WITH 20".
  it('is 20%', () => {
    expect(CREATOR_PARTNER_INVITER_REWARD_BPS).toBe(2000);
    expect(CREATOR_PARTNER_INVITER_PERCENT).toBe(20);
  });
});

describe('setAdminReferralPartner', () => {
  it('sends the fixed partner rate and a trimmed reason for a new partner', async () => {
    const calls: unknown[][] = [];
    const result = await setAdminReferralPartner(
      rpcClient({ status: 'updated', inviter_reward_bps: 2000 }, calls),
      { userId: USER_ID, reviewerId: REVIEWER_ID, partner: true, reason: '  Creator with 200k followers.  ' },
    );

    expect(calls).toEqual([['set_referral_partner_rate', {
      p_user_id: USER_ID,
      p_inviter_reward_bps: 2000,
      p_reason: 'Creator with 200k followers.',
      p_reviewer_id: REVIEWER_ID,
    }]]);
    expect(result).toEqual({ status: 'updated', inviterRewardBps: 2000, error: null });
  });

  it('sends no rate to end a partnership', async () => {
    const calls: unknown[][] = [];
    const result = await setAdminReferralPartner(
      rpcClient({ status: 'updated', inviter_reward_bps: null }, calls),
      { userId: USER_ID, reviewerId: REVIEWER_ID, partner: false, reason: 'Partnership ended.' },
    );

    expect(calls[0][1]).toMatchObject({ p_inviter_reward_bps: null });
    expect(result.inviterRewardBps).toBeNull();
  });

  it('refuses a bad id or a short reason without calling the database', async () => {
    const calls: unknown[][] = [];
    const client = rpcClient({ status: 'updated' }, calls);

    expect((await setAdminReferralPartner(client, { userId: 'nope', reviewerId: REVIEWER_ID, partner: true, reason: 'Fine reason' })).status).toBe('invalid');
    expect((await setAdminReferralPartner(client, { userId: USER_ID, reviewerId: 'nope', partner: true, reason: 'Fine reason' })).status).toBe('invalid');
    expect((await setAdminReferralPartner(client, { userId: USER_ID, reviewerId: REVIEWER_ID, partner: true, reason: ' ok ' })).status).toBe('invalid');
    expect(calls).toEqual([]);
  });

  it('passes the database\'s refusal and unchanged answers through', async () => {
    expect(await setAdminReferralPartner(
      rpcClient({ status: 'invalid', error: 'a guest session cannot be a creator partner' }),
      { userId: USER_ID, reviewerId: REVIEWER_ID, partner: true, reason: 'Big creator' },
    )).toEqual({ status: 'invalid', inviterRewardBps: null, error: 'a guest session cannot be a creator partner' });

    expect((await setAdminReferralPartner(
      rpcClient({ status: 'unchanged', inviter_reward_bps: 2000 }),
      { userId: USER_ID, reviewerId: REVIEWER_ID, partner: true, reason: 'Big creator' },
    )).status).toBe('unchanged');
  });

  it('throws on a database error or an answer it does not know', async () => {
    await expect(setAdminReferralPartner(
      rpcClient(null, [], { message: 'boom' }),
      { userId: USER_ID, reviewerId: REVIEWER_ID, partner: true, reason: 'Big creator' },
    )).rejects.toEqual({ message: 'boom' });
    await expect(setAdminReferralPartner(
      rpcClient({ status: 'applied' }),
      { userId: USER_ID, reviewerId: REVIEWER_ID, partner: true, reason: 'Big creator' },
    )).rejects.toThrow('invalid response');
  });
});

describe('getAdminReferralPartnerState', () => {
  function tableClient(rows: unknown[], calls: string[] = []) {
    const query = {
      select: (columns: string) => { calls.push(`select ${columns}`); return query; },
      eq: (column: string, value: string) => { calls.push(`eq ${column} ${value}`); return query; },
      order: (column: string, options: { ascending: boolean }) => {
        calls.push(`order ${column} ${options.ascending ? 'asc' : 'desc'}`);
        return query;
      },
      limit: (count: number) => {
        calls.push(`limit ${count}`);
        return Promise.resolve({ data: rows, error: null });
      },
    };
    return { from: (table: string) => { calls.push(`from ${table}`); return query; } } as unknown as SupabaseClient;
  }

  it('reads the newest decision as the rate in force, in the order settlement reads the log', async () => {
    const calls: string[] = [];
    const state = await getAdminReferralPartnerState(tableClient([
      { id: 2, inviter_reward_bps: null, reviewer_id: REVIEWER_ID, reason: 'Ended', created_at: '2026-12-16T12:00:00Z' },
      { id: 1, inviter_reward_bps: 2000, reviewer_id: REVIEWER_ID, reason: 'Big creator', created_at: '2026-12-01T12:00:00Z' },
    ], calls), USER_ID);

    expect(calls).toEqual([
      'from referral_partner_rates',
      'select id, inviter_reward_bps, reviewer_id, reason, created_at',
      `eq user_id ${USER_ID}`,
      'order created_at desc',
      'order id desc',
      'limit 25',
    ]);
    expect(state.inviterRewardBps).toBeNull();
    expect(state.history.map((decision) => decision.inviterRewardBps)).toEqual([null, 2000]);
  });

  it('reads an account with no decisions as earning the program rate', async () => {
    expect(await getAdminReferralPartnerState(tableClient([]), USER_ID)).toEqual({ inviterRewardBps: null, history: [] });
  });

  it('reads a current partner', async () => {
    const state = await getAdminReferralPartnerState(tableClient([
      { id: 1, inviter_reward_bps: 2000, reviewer_id: REVIEWER_ID, reason: 'Big creator', created_at: '2026-12-16T12:00:00Z' },
    ]), USER_ID);
    expect(state.inviterRewardBps).toBe(2000);
    expect(state.history[0]).toEqual({
      id: '1', inviterRewardBps: 2000, reviewerId: REVIEWER_ID, reason: 'Big creator', createdAt: '2026-12-16T12:00:00Z',
    });
  });
});
