import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { settleHeldAiUsageLedger, startHeldAiUsageLedger } from '@/lib/ai-usage-ledger';

const migrationsDirectory = join(process.cwd(), 'supabase', 'migrations');
/** A migration by its name, whatever it is stamped. */
const read = (name: string) => {
  const file = readdirSync(migrationsDirectory).find((candidate) => candidate.replace(/^\d{14}_/, '') === `${name}.sql`);
  return file ? readFileSync(join(migrationsDirectory, file), 'utf8') : '';
};
const migration = read('ai_usage_held_charges');
// What the database runs, without the prose that names the functions it leaves alone.
const run = (sql: string) => sql.split('\n').filter((line) => !line.trim().startsWith('--')).join('\n');
const statements = run(migration);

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

  it('checks the rows already there in a transaction of its own, not under the lock its columns take', () => {
    expect(statements).toMatch(/ADD CONSTRAINT ai_usage_events_held_credits_check CHECK \([^;]*\) NOT VALID;/);
    expect(statements).not.toContain('VALIDATE CONSTRAINT');
    expect(run(read('validate_ai_usage_held_charges')).trim().split(/;\s*/)).toEqual([
      'BEGIN',
      "SET LOCAL lock_timeout = '5s'",
      'ALTER TABLE public.ai_usage_events\n  VALIDATE CONSTRAINT ai_usage_events_held_credits_check',
      'COMMIT',
      '',
    ]);
  });

  it('sizes the hold, and looks for what else is pending, under the balance\'s lock, and leaves the charge to the start that was there', () => {
    expect(startHeld).toMatch(/FROM public\.profiles\s+WHERE id = p_user_id\s+FOR UPDATE;[\s\S]*'pending_elsewhere'[\s\S]*public\.start_ai_usage_event\(/);
    expect(startHeld).toContain('greatest(1, least(p_max_cost, coalesce(v_credits, 0)))');
    expect(startHeld).not.toMatch(/UPDATE public\.profiles|INSERT INTO/);
  });

  it('locks the account before the event, as the start does', () => {
    const account = settleHeld.search(/FROM public\.profiles\s+WHERE id = v_account_id\s+FOR UPDATE/);
    const event = settleHeld.search(/FROM public\.ai_usage_events\s+WHERE id = p_event_id\s+FOR UPDATE/);

    expect(account).toBeGreaterThan(-1);
    expect(event).toBeGreaterThan(account);
  });

  it('moves the balance and its promotional share in one statement', () => {
    expect(settleHeld.match(/UPDATE public\.profiles/g)).toHaveLength(1);
    expect(settleHeld).toMatch(/UPDATE public\.profiles\s+SET credits = credits[^;]*promotional_credits = promotional_credits/);
  });

  it('takes the parameters the API sends, by the names it sends them under', async () => {
    const sent: Record<string, string[]> = {};
    const client = { rpc: async (fn: string, args: Record<string, unknown>) => { sent[fn] = Object.keys(args).sort(); return { data: null, error: null }; } } as never;
    await startHeldAiUsageLedger(client, {
      userId: 'u', maxCost: 1, feature: 'f', provider: 'p', model: 'm', medium: null, inputPrompt: 'i', idempotencyKey: 'k',
    }).catch(() => null);
    await settleHeldAiUsageLedger(client, { eventId: 'e', heldCredits: 1 }, { actualCost: 1, outputText: 'o' }).catch(() => null);

    const named = (sql: string) => [...sql.slice(0, sql.indexOf('RETURNS ')).matchAll(/^ {2}(p_\w+) /gm)].map(([, name]) => name).sort();
    expect(sent).toEqual({ start_held_ai_usage_event: named(startHeld), settle_held_ai_usage_event: named(settleHeld) });
  });

  it('names the assistant\'s message in the credit history, and changes nothing else there but the held rule', () => {
    const now = definition(migration, 'list_credit_history');
    const added = [
      "        WHEN 'layout_assistant' THEN 'Layout Studio assistant'\n",
      "      -- A held charge is listed once it has settled, at what it charged (20261222).\n      AND (e.held_credits IS NULL OR e.status = 'succeeded')\n",
      '      -- One refunded whole was never listed as a charge.\n      AND e.held_credits IS NULL\n',
    ];
    for (const lines of added) expect(now.split(lines)).toHaveLength(2);

    const before = definition(read('credit_history_advanced_enhance'), 'list_credit_history');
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

    const before = definition(read('backend_cost_aggregates'), 'get_backend_cost_aggregates');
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
    // The start runs as its caller, as the one it hands on to does, and the settle as its owner.
    expect(startHeld).toMatch(/SECURITY INVOKER\s+SET search_path = public, pg_temp/);
    expect(settleHeld).toMatch(/SECURITY DEFINER\s+SET search_path = public, pg_temp/);
  });

  it('is pinned by a pgTAP file and a two-session test', () => {
    expect(existsSync(join(process.cwd(), 'supabase/tests/database/ai_usage_held_charges.test.sql'))).toBe(true);
    expect(existsSync(join(process.cwd(), 'src/__tests__/ai-usage-held-charges-database.test.ts'))).toBe(true);
  });
});
