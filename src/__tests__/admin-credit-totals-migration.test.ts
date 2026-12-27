import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

const directory = join(process.cwd(), 'supabase/migrations');
const file = readdirSync(directory).find((name) => name.endsWith('_admin_credit_totals.sql'));
if (!file) throw new Error('The credit totals migration is missing.');
const statements = readFileSync(join(directory, file), 'utf8').replace(/^\s*--.*$/gm, '');

// What the function counts is `supabase/tests/database/admin_credit_totals.test.sql`.
describe('admin credit totals migration', () => {
  it('only reads, with a fixed search path', () => {
    expect(statements).toMatch(/LANGUAGE sql\s+STABLE\s+SECURITY DEFINER\s+SET search_path = pg_catalog, public/);
    expect(statements).not.toMatch(/\b(INSERT|UPDATE|DELETE|ALTER)\b/);
  });

  it('counts the whole balance, never the promotional part on top of it', () => {
    expect(statements).not.toContain('promotional_credits');
  });

  it('lets only the console call it', () => {
    const signature = 'public.admin_credit_totals(timestamp with time zone)';
    expect(statements).toContain(`REVOKE ALL ON FUNCTION ${signature} FROM PUBLIC, anon, authenticated;`);
    expect(statements).toContain(`GRANT EXECUTE ON FUNCTION ${signature} TO service_role;`);
  });
});
