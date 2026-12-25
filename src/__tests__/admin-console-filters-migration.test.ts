import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const migration = fs.readFileSync(
  path.resolve(process.cwd(), 'supabase/migrations/20261224220857_admin_console_filters.sql'),
  'utf8',
);

/** Each function and the arguments that tell it from another of its name. */
const FUNCTIONS: Array<[name: string, args: string]> = [
  ['admin_list_users', ''],
  ['admin_on_show', 'post public.posts'],
  ['admin_on_show', 'generation public.generations'],
  ['admin_failure_reason', 'generation public.generations'],
  ['admin_generation_model_counts', ''],
  ['admin_generation_failure_groups', ''],
];

/** What the filters answer is in `supabase/tests/database/admin_console_filters.test.sql`. */
describe('admin console filters migration', () => {
  it.each(FUNCTIONS)('keeps %s(%s) to the server, reads only, and pins its search path', (name, args) => {
    const start = migration.indexOf(`CREATE FUNCTION public.${name}(${args}`);
    const header = migration.slice(start, migration.indexOf('AS $', start));
    // The type alone is how a grant tells one overload from the other.
    const signature = `${name}\\(${args.split(' ')[1]?.replace('.', '\\.') ?? ''}`;
    expect(start).toBeGreaterThan(-1);
    expect(header).toMatch(/^(STABLE|IMMUTABLE)$/m);
    expect(header).toMatch(/SET search_path (=|TO) /);
    expect(migration).toMatch(new RegExp(`REVOKE ALL ON FUNCTION public\\.${signature}[^;]*FROM PUBLIC, anon, authenticated;`));
    expect(migration).toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${signature}[^;]*TO service_role;`));
  });

  it('checks every function the file creates', () => {
    expect(migration.match(/CREATE (OR REPLACE )?FUNCTION/g)).toHaveLength(FUNCTIONS.length);
  });

  // The console once counted the groups in SQL and read a group's runs back through a pattern of its own.
  it('counts a failure group by the same words its runs are listed by', () => {
    const start = migration.indexOf('CREATE FUNCTION public.admin_generation_failure_groups(');
    expect(migration.slice(start, migration.indexOf('$function$;', start))).toContain('public.admin_failure_reason(generation) AS reason');
    expect(migration.match(/regexp_replace\(/g)).toHaveLength(2);
  });

  // The build that is live while this one is rolled out still lists people through it.
  it('leaves the function the live console calls in place', () => {
    expect(migration).not.toMatch(/DROP FUNCTION[^;]*admin_search_users/);
  });

  // An operator's look at something private is only a record if it cannot be edited away.
  it('lets nobody change or remove a recorded look, the server included', () => {
    expect(migration).toContain('ALTER TABLE public.admin_media_views ENABLE ROW LEVEL SECURITY;');
    expect(migration).toMatch(/REVOKE ALL ON (TABLE )?public\.admin_media_views FROM [^;]*service_role;/);
    expect(migration).toMatch(/GRANT SELECT, INSERT ON (TABLE )?public\.admin_media_views TO service_role;/);
    expect(migration).not.toMatch(/GRANT [^;]*(UPDATE|DELETE|TRUNCATE)[^;]*admin_media_views/);
    expect(migration).toContain('reviewer_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE RESTRICT');
  });
});
