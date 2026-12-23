import fs from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

// The behaviour is proven against a real database in
// supabase/tests/database/upload_reclaim_charge.test.sql; this pins the
// migration's text: the rule it installs and the way it repairs the counters.
const migrationPath = path.resolve(
  process.cwd(),
  'supabase/migrations/20261223171958_count_reclaiming_uploads_at_real_size.sql',
);
const migration = fs.readFileSync(migrationPath, 'utf8');

const chargeFunction = migration.slice(
  migration.indexOf('CREATE OR REPLACE FUNCTION public.upload_byte_reservation_charge('),
  migration.indexOf('REVOKE ALL ON FUNCTION public.upload_byte_reservation_charge('),
);
const rebaseline = migration.slice(migration.indexOf('DO $rebaseline_upload_admission_counters$'));

describe('count reclaiming uploads at their real size migration', () => {
  it('is the latest definition of the admission charge', () => {
    const migrationsDir = path.resolve(process.cwd(), 'supabase/migrations');
    const definers = fs.readdirSync(migrationsDir)
      .filter((name) => name.endsWith('.sql'))
      .filter((name) => fs.readFileSync(path.join(migrationsDir, name), 'utf8')
        .includes('CREATE OR REPLACE FUNCTION public.upload_byte_reservation_charge('))
      .sort();
    expect(definers.at(-1)).toBe(path.basename(migrationPath));
  });

  it('charges a waiting upload its real size only after a completed finalization', () => {
    expect(chargeFunction).toContain('WHEN (p_reservation).released_at IS NOT NULL THEN 0::bigint');
    expect(chargeFunction).toContain(
      "(p_reservation).finalization_status IN ('finalized', 'consuming', 'consumed')",
    );
    expect(chargeFunction).toContain(
      "(p_reservation).finalization_status IN ('reclaiming', 'deleted')\n"
        + '          AND (p_reservation).finalized_at IS NOT NULL',
    );
    expect(chargeFunction).toContain('THEN (p_reservation).actual_bytes');
    expect(chargeFunction).toContain('ELSE (p_reservation).reserved_bytes');
  });

  it('still requires the exact Storage object and the permanent path tombstone', () => {
    expect(chargeFunction).toContain('(p_reservation).actual_bytes IS NOT NULL');
    expect(chargeFunction).toContain('(p_reservation).actual_storage_id IS NOT NULL');
    expect(chargeFunction).toContain('(p_reservation).actual_storage_version IS NOT NULL');
    expect(chargeFunction).toContain('FROM public.upload_path_tombstones AS tombstone');
    expect(chargeFunction).toContain('tombstone.bucket_id = (p_reservation).bucket_id');
    expect(chargeFunction).toContain('tombstone.storage_path = (p_reservation).storage_path');
  });

  it('keeps the charge function private and pinned to an empty search path', () => {
    expect(chargeFunction).toContain('SECURITY DEFINER');
    expect(chargeFunction).toContain("SET search_path = ''");
    expect(migration).toContain(
      'REVOKE ALL ON FUNCTION public.upload_byte_reservation_charge(\n'
        + '  public.upload_byte_reservations\n'
        + ') FROM PUBLIC, anon, authenticated, service_role;',
    );
  });

  it('recalculates the maintained counters after installing the rule', () => {
    expect(migration.indexOf('DO $rebaseline_upload_admission_counters$')).toBeGreaterThan(
      migration.indexOf('CREATE OR REPLACE FUNCTION public.upload_byte_reservation_charge('),
    );
    expect(rebaseline).toContain('PERFORM public.reconcile_upload_byte_admission_counters(true);');
  });

  it('takes the repair locks without waiting while it holds one', () => {
    expect(rebaseline).toContain(
      'LOCK TABLE public.upload_byte_reservations IN SHARE ROW EXCLUSIVE MODE NOWAIT;',
    );
    expect(rebaseline).toContain(
      'LOCK TABLE public.upload_byte_user_counters, public.upload_byte_global_counters\n'
        + '        IN EXCLUSIVE MODE NOWAIT;',
    );
    expect(rebaseline).toContain('EXCEPTION WHEN lock_not_available THEN');
    expect(rebaseline).toContain('PERFORM pg_sleep(0.05);');
    expect(rebaseline).toMatch(/IF v_attempt >= 600 THEN\s+RAISE;/u);
    expect(rebaseline.indexOf('NOWAIT')).toBeLessThan(
      rebaseline.indexOf('reconcile_upload_byte_admission_counters'),
    );
  });

  it('leaves transaction control to the runner and prints no totals', () => {
    expect(migration).not.toMatch(/^\s*(BEGIN|COMMIT|ROLLBACK)\s*;/imu);
    expect(migration).not.toMatch(/RAISE\s+(NOTICE|INFO|LOG|WARNING)/iu);
  });
});
