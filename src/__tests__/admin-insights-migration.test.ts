import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

/** One space between words, so a statement reads the same however its lines were broken. */
const read = (name: string) => fs
  .readFileSync(path.resolve(process.cwd(), 'supabase/migrations', name), 'utf8')
  .replace(/\s+/g, ' ');

const migration = read('20261225044429_admin_insights.sql');
/** What the build that is live while this one is applied was written against. */
const before = read('20261224220857_admin_console_filters.sql');

function functionsOf(sql: string) {
  return [...sql.matchAll(/CREATE (OR REPLACE )?FUNCTION public\.(\w+)\((.*?)\) RETURNS (.*?) (LANGUAGE .*?) AS \$/g)]
    .map(([, replaces, name, list, returns, options]) => {
      const args = list.split(',').map((arg) => arg.trim()).filter(Boolean);
      // A grant names a function by the types of its arguments alone.
      const types = args.map((arg) => arg.replace(/^\w+ /, '').replace(/ DEFAULT .*$/, ''));
      return { name, signature: `${name}(${types.join(', ')})`, args, returns, options, replaces: Boolean(replaces) };
    });
}

const functions = functionsOf(migration);

/** What the figures are is in `supabase/tests/database/admin_insights.test.sql`. */
describe('admin insights migration', () => {
  it('checks every function the file creates', () => {
    expect(functions).toHaveLength(migration.match(/CREATE (OR REPLACE )?FUNCTION/g)!.length);
    expect(functions.map((fn) => fn.name)).toContain('admin_insights');
  });

  it.each(functions.map((fn) => [fn.signature, fn] as const))('keeps %s to the server, says whether it writes, and pins its search path', (signature, { options, replaces }) => {
    // The one that writes keeps an operator's decision; the rest only read.
    expect(/\b(STABLE|IMMUTABLE)\b/.test(options)).toBe(!signature.startsWith('set_referral_attribution_reward_state('));
    expect(options).toMatch(/\bSET search_path (=|TO) /);
    // Replacing a function keeps who may call it, so for one of those the file before counts too.
    const grants = replaces ? `${before} ${migration}` : migration;
    expect(grants).toContain(`REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC, anon, authenticated;`);
    expect(grants).toContain(`GRANT EXECUTE ON FUNCTION public.${signature} TO service_role;`);
  });

  it('gives up rather than make sign-ins wait behind it', () => {
    const waits = migration.indexOf("SET lock_timeout = '5s';");
    expect(waits).toBeGreaterThan(0);
    expect(waits).toBeLessThan(migration.indexOf('CREATE TABLE'));
    expect(migration).not.toContain('SET LOCAL lock_timeout');
    expect(migration.trimEnd().endsWith('RESET lock_timeout;')).toBe(true);
  });

  it('opens nothing to anyone but the server', () => {
    for (const grant of migration.match(/GRANT [^;]*;/g)!) expect(grant).toMatch(/ TO service_role;$/);
    expect(migration).not.toContain('CREATE POLICY');
  });

  // Who is marked decides what every figure leaves out, so a mark says who made it and is never rewritten.
  it('lets a mark be made or taken off, never changed, the server included', () => {
    expect(migration).toContain('ALTER TABLE public.admin_own_accounts ENABLE ROW LEVEL SECURITY;');
    expect(migration).toContain('REVOKE ALL ON TABLE public.admin_own_accounts FROM PUBLIC, anon, authenticated, service_role;');
    expect(migration.match(/GRANT [^;]* ON (TABLE )?public\.[^;]*;/g))
      .toEqual(['GRANT SELECT, INSERT, DELETE ON TABLE public.admin_own_accounts TO service_role;']);
    expect(migration).toContain('marked_by uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT');
  });

  // The migration is applied before the new build is live: until then the build before it calls these, by argument name.
  it.each([
    'admin_list_users', 'admin_failure_reason', 'admin_generation_model_counts', 'admin_generation_failure_groups',
  ])('still answers %s as the live build calls it', (name) => {
    const was = functionsOf(before).find((fn) => fn.name === name)!;
    const is = functions.find((fn) => fn.name === name)!;

    expect(is.args.slice(0, was.args.length)).toEqual(was.args);
    for (const added of is.args.slice(was.args.length)) expect(added).toContain(' DEFAULT ');
    expect(is.returns).toBe(was.returns);
    // Left in place beside a longer one, the shorter would make that call ambiguous.
    expect(migration.includes(`DROP FUNCTION public.${was.signature};`)).toBe(is.signature !== was.signature);
  });

  it('takes nothing else away', () => {
    expect(migration.match(/DROP \w+ [^;]*;/g)).toEqual([
      'DROP FUNCTION public.admin_generation_model_counts(timestamp with time zone, uuid[]);',
      'DROP FUNCTION public.admin_generation_failure_groups(timestamp with time zone, integer);',
      'DROP FUNCTION public.admin_job_run_summary(timestamp with time zone);',
    ]);
  });

  it('still gives the live build every column it reads of a job’s summary', () => {
    const summary = (sql: string) => functionsOf(sql).find((fn) => fn.name === 'admin_job_run_summary')!;
    const columns = (returns: string) => returns.replace(/^TABLE \((.*)\)$/, '$1').replaceAll('timestamptz', 'timestamp with time zone')
      .split(',').map((column) => column.trim());
    const was = summary(read('20261006190707_admin_job_run_summary.sql'));

    expect(columns(summary(migration).returns)).toEqual(expect.arrayContaining(columns(was.returns)));
    expect(summary(migration).args.map((arg) => arg.split(' ')[0])).toEqual(['p_since']);
  });

  // It decides what a referral pays, and a copied function can quietly lose a line.
  it('changes one condition of the referral decision and nothing else', () => {
    const decision = (name: string) => fs.readFileSync(path.resolve(process.cwd(), 'supabase/migrations', name), 'utf8')
      .replace(/--.*$/gm, '')
      .replace(/\s+/g, ' ')
      .match(/FUNCTION public\.set_referral_attribution_reward_state\( .*? \$\$;/)![0];
    const kept = " AND NOT (p_reward_state = 'blocked' AND v_attribution.reward_state_source = 'system')";

    const is = decision('20261225044429_admin_insights.sql');
    expect(is).toContain(kept);
    expect(is.replace(kept, '')).toBe(decision('20261110070035_referral_abuse_guard.sql'));
  });

  // A reason's link lists runs by the column admin_failure_reason: counted by anything else, the two would part.
  it('counts a failure group by the same words its runs are listed by', () => {
    const start = migration.indexOf('CREATE FUNCTION public.admin_generation_failure_groups(');
    expect(migration.slice(start, migration.indexOf('$function$;', start))).toContain('public.admin_failure_reason(generation) AS reason');
  });
});
