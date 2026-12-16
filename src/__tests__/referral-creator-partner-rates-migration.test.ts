import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const sql = readFileSync('supabase/migrations/20261216115516_referral_creator_partner_rates.sql', 'utf8');

// What the migration does is proved against a real database by
// supabase/tests/database/referral_creator_partner_rates.test.sql. These hold
// the text to what a replay cannot see: that no client can reach the log, that
// the log cannot be rewritten, and that settlement and the dashboard were
// patched in place rather than restated from an old copy (a restatement would
// drop the abuse guard and the deleted-account rules patched in since).
describe('referral creator partner rates migration', () => {
  it('keeps the partner log private, with RLS, and append-only for the service role', () => {
    expect(sql).toContain('ALTER TABLE public.referral_partner_rates ENABLE ROW LEVEL SECURITY');
    expect(sql).toContain('REVOKE ALL ON public.referral_partner_rates FROM PUBLIC, anon, authenticated');
    expect(sql).toContain('REVOKE ALL ON public.referral_partner_rates FROM service_role');
    expect(sql).toContain('GRANT SELECT, INSERT ON public.referral_partner_rates TO service_role');
    expect(sql).not.toMatch(/GRANT[^;]*\bTO\b[^;]*\b(anon|authenticated|PUBLIC)\b/i);
  });

  it('caps a partner rate at half of a top-up, in the table and in the function', () => {
    expect(sql).toMatch(/CHECK \(inviter_reward_bps BETWEEN 1 AND 5000\)/);
    expect(sql).toContain('p_inviter_reward_bps < 1 OR p_inviter_reward_bps > 5000');
  });

  it('gives both functions to the service role alone', () => {
    for (const signature of [
      'set_referral_partner_rate(uuid, integer, text, uuid)',
      'referral_partner_inviter_bps(uuid, timestamptz)',
    ]) {
      expect(sql).toContain(`REVOKE ALL ON FUNCTION public.${signature}\n  FROM PUBLIC, anon, authenticated`);
      expect(sql).toContain(`GRANT EXECUTE ON FUNCTION public.${signature}\n  TO service_role`);
    }
  });

  it('patches settlement and the dashboard in place, failing on any anchor that is not where it was', () => {
    expect(sql).not.toMatch(/CREATE (OR REPLACE )?FUNCTION public\.settle_referral_purchase_rewards/);
    expect(sql).not.toMatch(/CREATE (OR REPLACE )?FUNCTION public\.get_referral_dashboard/);
    expect(sql).toContain("pg_get_functiondef('public.settle_referral_purchase_rewards(uuid)'::regprocedure)");
    expect(sql).toContain("pg_get_functiondef('public.get_referral_dashboard(uuid)'::regprocedure)");
    expect(sql).toContain("'Expected three reads of the inviter rate in settle_referral_purchase_rewards'");
    expect(sql).toContain("'Expected one program lookup in settle_referral_purchase_rewards'");
    expect(sql).toContain("'Expected one inviter rate in get_referral_dashboard'");
  });

  // Review of #1103: a decision that began first but took the lock second was
  // read against, and stamped before, the one already logged.
  it('orders decisions as they were made, stamped as top-ups are', () => {
    expect(sql).toContain("DEFAULT timezone('utc'::text, clock_timestamp())");
    expect(sql).toContain("v_current := public.referral_partner_inviter_bps(p_user_id, 'infinity'::timestamptz);");
    expect(sql).toContain("VALUES (p_user_id, p_inviter_reward_bps, p_reviewer_id, v_reason, timezone('utc'::text, clock_timestamp()));");
    expect(sql.indexOf('pg_advisory_xact_lock')).toBeLessThan(sql.indexOf("v_current := public.referral_partner_inviter_bps"));
    expect(sql).not.toMatch(/referral_partner_inviter_bps\(p_user_id, now\(\)\)/);
  });

  it('pays the rate in force when the friend paid, never below the program, and leaves the friend bonus alone', () => {
    expect(sql).toMatch(/v_inviter_reward_bps := GREATEST\(\s*public\.referral_partner_inviter_bps\(\s*v_attribution\.inviter_user_id,\s*v_transaction\.credit_purchase_succeeded_at\s*\),\s*v_program\.inviter_reward_bps\s*\)/);
    expect(sql).not.toContain('invitee_reward_bps');
  });
});
