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

  it('leaves the function that grants credits as it is', () => {
    expect(statements).not.toContain('complete_mobile_purchase');
    expect(statements).not.toContain('credits');
    expect(statements).not.toContain('amount_subunits');
  });

  it('lets only the server record a charge', () => {
    const signature = 'public.record_mobile_store_charge(text, uuid, text, numeric, text, text)';
    expect(statements).toContain('SET search_path = public, pg_temp');
    expect(statements).toContain(`REVOKE ALL ON FUNCTION ${signature}\n  FROM PUBLIC, anon, authenticated;`);
    expect(statements).toContain(`GRANT EXECUTE ON FUNCTION ${signature}\n  TO service_role;`);
  });
});
