import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const directory = join(process.cwd(), 'supabase/migrations');
const file = readdirSync(directory).find((name) => name.endsWith('_mobile_store_charge_country.sql'));
if (!file) throw new Error('The store charge migration is missing.');
const migration = readFileSync(join(directory, file), 'utf8');
const statements = migration.replace(/^\s*--.*$/gm, '');

// What the function does is `supabase/tests/database/mobile_store_charge.test.sql`.
describe('mobile store charge migration', () => {
  it('keeps the country as a checked two-letter code that may be missing', () => {
    expect(statements).toContain('ADD COLUMN IF NOT EXISTS store_country_code text');
    expect(statements).toContain("CHECK (store_country_code ~ '^[A-Z]{2}$')");
  });

  it('leaves the function that grants credits as it is, and what a purchase settled at', () => {
    expect(statements).not.toContain('complete_mobile_purchase');
    expect(statements).not.toContain('profiles');
    const recording = statements.slice(
      statements.indexOf('FUNCTION public.record_mobile_store_charge'),
      statements.indexOf('REVOKE ALL'),
    );
    expect(recording).toContain('UPDATE public.mobile_store_transactions');
    expect(recording).not.toMatch(/\bcredits\b|amount_subunits|status/);
  });

  it('takes every purchase already on file for a sale until something says otherwise', () => {
    expect(statements).toContain('ADD COLUMN IF NOT EXISTS is_test boolean NOT NULL DEFAULT false');
  });

  it('changes what counts as an order for money by its two lines alone', () => {
    const body = (sql: string) => {
      const start = sql.indexOf('FUNCTION public.admin_money_orders()');
      return sql.slice(start, sql.indexOf('$function$;', start)).replace(/^\s*--.*\n/gm, '');
    };
    const insights = readFileSync(join(directory, '20261225044429_admin_insights.sql'), 'utf8');
    const added = '    AND NOT purchase.is_test\n    AND purchase.store_reported_price IS DISTINCT FROM 0\n';

    expect(body(migration)).toContain(added);
    expect(body(migration).replace(added, '')).toBe(body(insights));
  });

  it('lets only the server record a charge', () => {
    const signature = 'public.record_mobile_store_charge(text, uuid, text, numeric, text, text, boolean)';
    expect(statements).toContain('SET search_path = public, pg_temp');
    expect(statements).toContain(`REVOKE ALL ON FUNCTION ${signature}\n  FROM PUBLIC, anon, authenticated;`);
    expect(statements).toContain(`GRANT EXECUTE ON FUNCTION ${signature}\n  TO service_role;`);
  });
});
