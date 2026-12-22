import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const migrationsDirectory = join(process.cwd(), 'supabase', 'migrations');
const read = (suffix: string) => {
  const name = readdirSync(migrationsDirectory).find((file) => file.endsWith(suffix));
  return name ? readFileSync(join(migrationsDirectory, name), 'utf8') : '';
};
const migration = read('_ai_usage_held_charges.sql');
// What the database runs, without the prose that names the functions it leaves alone.
const statements = migration.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');

/** A function as a migration defines it, comments included, from its CREATE to the end of its body. */
function definition(sql: string, name: string): string {
  const start = sql.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`);
  const end = sql.indexOf('$function$;', start);
  return start < 0 || end < 0 ? '' : sql.slice(start, end);
}
const startHeld = definition(migration, 'start_held_ai_usage_event');
const settleHeld = definition(migration, 'settle_held_ai_usage_event');

describe('held AI charges migration', () => {
  it('leaves every function and trigger a fixed charge runs as it was', () => {
    const defined = [...statements.matchAll(/CREATE (?:OR REPLACE )?(?:FUNCTION|TRIGGER) (?:public\.)?(\w+)/g)].map(([, name]) => name);

    expect(defined).toEqual(['start_held_ai_usage_event', 'settle_held_ai_usage_event', 'list_credit_history', 'get_backend_cost_aggregates']);
    expect(statements).not.toMatch(/DROP (?:FUNCTION|TRIGGER|CONSTRAINT|COLUMN)/);
  });

  it('gives up on a busy table instead of queueing every AI press behind it', () => {
    expect(statements).toMatch(/BEGIN;\s+SET LOCAL lock_timeout = '5s';\s+ALTER TABLE public\.ai_usage_events/);
  });

  it('keeps held = charged + returned on the row, and a fixed charge out of it', () => {
    expect(statements).toContain('WHEN held_credits IS NULL THEN returned_credits IS NULL');
    expect(statements).toContain('AND cost + returned_credits = held_credits');
    expect(statements).toContain('ELSE returned_credits IS NULL AND cost = held_credits');
  });

  it('sizes the hold under the balance\'s lock and leaves the charge to the start that was there', () => {
    expect(startHeld).toMatch(/FROM public\.profiles\s+WHERE id = p_user_id\s+FOR UPDATE;[\s\S]*public\.start_ai_usage_event\(/);
    expect(startHeld).toContain('greatest(1, least(p_max_cost, coalesce(v_credits, 0)))');
    expect(startHeld).not.toMatch(/UPDATE public\.profiles|INSERT INTO/);
  });

  it('locks the account before the event, as the start does', () => {
    const account = settleHeld.search(/FROM public\.profiles\s+WHERE id = v_account_id\s+FOR UPDATE/);
    const event = settleHeld.search(/FROM public\.ai_usage_events\s+WHERE id = p_event_id\s+FOR UPDATE/);

    expect(account).toBeGreaterThan(-1);
    expect(event).toBeGreaterThan(account);
  });

  it('gives the promotional share back with the balance, in one statement', () => {
    expect(settleHeld).toMatch(/SET credits = credits \+ v_returned,\s+promotional_credits = promotional_credits \+ \(v_event\.promotional_credits_used - v_promotional_kept\)/);
  });

  it('names the assistant\'s message in the credit history, and changes nothing else there but the held rule', () => {
    const now = definition(migration, 'list_credit_history');
    const added = [
      "        WHEN 'layout_assistant' THEN 'Layout Studio assistant'\n",
      "      -- A held charge is listed once it has settled, at what it charged (20261222).\n      AND (e.held_credits IS NULL OR e.status = 'succeeded')\n",
      '      -- One refunded whole was never listed as a charge.\n      AND e.held_credits IS NULL\n',
    ];
    for (const lines of added) expect(now.split(lines)).toHaveLength(2);

    const before = definition(read('_credit_history_advanced_enhance.sql'), 'list_credit_history');
    expect(before).not.toBe('');
    expect(added.reduce((text, lines) => text.replace(lines, ''), now)).toBe(before);
  });

  it('changes nothing in the cost report but the held rule', () => {
    const now = definition(migration, 'get_backend_cost_aggregates');
    const heldRule = `      -- A held charge counts once it has settled, at what it charged: chargedAiUsageCredits in
      -- backend-cost-report.ts.
      CASE
        WHEN rows.held_credits IS NOT NULL AND rows.status IS DISTINCT FROM 'succeeded' THEN 0
        ELSE greatest(coalesce(rows.cost, 0), 0)
      END::numeric AS cost
`;
    expect(now.split(heldRule)).toHaveLength(2);

    const before = definition(read('_backend_cost_aggregates.sql'), 'get_backend_cost_aggregates');
    expect(before).not.toBe('');
    expect(now.replace(heldRule, '      greatest(coalesce(rows.cost, 0), 0)::numeric AS cost\n')).toBe(before);
    expect(readFileSync(join(process.cwd(), 'src/lib/backend-cost-report.ts'), 'utf8')).toContain('function chargedAiUsageCredits(');
  });

  it('keeps all four functions to the service role', () => {
    for (const signature of [
      'list_credit_history(uuid[], timestamp with time zone, text, integer)',
      'get_backend_cost_aggregates(timestamptz, text[], integer)',
      'start_held_ai_usage_event(uuid, integer, text, text, text, text, text, text)',
      'settle_held_ai_usage_event(uuid, integer, text, jsonb)',
    ]) {
      expect(statements, signature).toMatch(new RegExp(`REVOKE ALL ON FUNCTION public\\.${signature.replace(/[()[\]]/g, '\\$&')} FROM PUBLIC`));
      expect(statements, signature).toContain(`GRANT EXECUTE ON FUNCTION public.${signature} TO service_role;`);
    }
    expect(statements).not.toMatch(/GRANT [^;]* TO [^;]*(?:anon|authenticated|PUBLIC)/);
    expect(startHeld).toContain('SET search_path = public, pg_temp');
    expect(settleHeld).toContain('SET search_path = public, pg_temp');
  });

  it('is pinned by a pgTAP file and a two-session test', () => {
    expect(existsSync(join(process.cwd(), 'supabase/tests/database/ai_usage_held_charges.test.sql'))).toBe(true);
    expect(existsSync(join(process.cwd(), 'src/__tests__/ai-usage-held-charges-database.test.ts'))).toBe(true);
  });
});
