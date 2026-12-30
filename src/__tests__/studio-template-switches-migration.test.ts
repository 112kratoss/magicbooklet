import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const migration = fs
  .readFileSync(path.resolve(process.cwd(), 'supabase/migrations/20261230203334_studio_template_switches.sql'), 'utf8')
  .replace(/\s+/g, ' ');

describe('studio template switches migration', () => {
  it('keeps the switches to the server', () => {
    expect(migration).toContain('ALTER TABLE public.studio_template_switches ENABLE ROW LEVEL SECURITY;');
    expect(migration).toContain('REVOKE ALL ON TABLE public.studio_template_switches FROM PUBLIC, anon, authenticated, service_role;');
    expect(migration.match(/GRANT [^;]*;/g)).toEqual(['GRANT SELECT, INSERT, UPDATE ON TABLE public.studio_template_switches TO service_role;']);
    expect(migration).not.toContain('CREATE POLICY');
  });

  it('outlives the operator who switched one, and never leaves the state unsaid', () => {
    expect(migration).toContain('changed_by uuid REFERENCES auth.users (id) ON DELETE SET NULL');
    expect(migration).toContain('is_on boolean NOT NULL');
  });

  it('gives up rather than make sign-ins wait behind it', () => {
    expect(migration.indexOf("SET lock_timeout = '5s';")).toBeLessThan(migration.indexOf('CREATE TABLE'));
    expect(migration.trimEnd().endsWith('RESET lock_timeout;')).toBe(true);
  });
});
