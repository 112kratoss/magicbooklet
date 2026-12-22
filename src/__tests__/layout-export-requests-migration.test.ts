import { readFileSync, readdirSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { LAYOUT_EXPORT_FAILURES, LAYOUT_EXPORT_REQUEST_LIMITS } from '@/lib/layout-projects';

const file = readdirSync('supabase/migrations').find((name) => name.endsWith('_layout_export_requests.sql'))!;
const sql = readFileSync(`supabase/migrations/${file}`, 'utf8');
const FUNCTIONS = {
  request_layout_export: 'uuid, uuid, uuid, text, integer, text, text, integer, integer',
  read_layout_export_request: 'uuid, uuid',
  claim_layout_export_request: 'uuid, uuid, uuid, uuid',
  finish_layout_export_request: 'uuid, uuid, uuid, uuid, uuid, text',
} as const;
const body = (name: string) => {
  const from = sql.indexOf(`create function public.${name}(`);
  return sql.slice(from, sql.indexOf('\n$$;', from));
};

// The clips an agent asks for. What the database does with them is proven by
// supabase/tests/database/layout_export_requests.test.sql; this holds what a reader of the code
// relies on: who may write, the order of the locks, and the times the code states.
describe('layout export requests migration', () => {
  it('ties a request to its layout and its account, with one open request a layout', () => {
    expect(sql).toContain('foreign key (project_id, user_id) references public.layout_projects (id, user_id) on delete cascade');
    expect(sql).toContain('user_id uuid not null references auth.users(id) on delete cascade');
    expect(sql).toContain('export_id uuid references public.layout_exports(id) on delete set null');
    expect(sql).toContain('constraint layout_export_requests_key unique (user_id, request_key)');
    expect(sql).toMatch(/create unique index layout_export_requests_open_key\s+on public\.layout_export_requests \(project_id\)\s+where status in \('pending', 'claimed'\);/u);
  });

  it('lets the owner read, and nobody write but the service role through the functions', () => {
    expect(sql).toContain('alter table public.layout_export_requests enable row level security;');
    expect(sql).toMatch(/create policy layout_export_requests_owner_read[^;]*for select\s+to authenticated\s+using \(\(select auth\.uid\(\)\) = user_id\);/u);
    expect(sql).toMatch(/create policy authenticated_identity_active[^;]*as restrictive\s+for all\s+to authenticated/u);
    expect(sql).toContain('revoke all on public.layout_export_requests from public, anon, authenticated, service_role;');
    expect(sql.match(/^grant [^;]*on public\.layout_export_requests[^;]*;/gmu)).toEqual([
      'grant select on public.layout_export_requests to authenticated;',
      'grant select on public.layout_export_requests to service_role;',
    ]);
    for (const [name, signature] of Object.entries(FUNCTIONS)) {
      expect(sql, name).toContain(`revoke all on function public.${name}(${signature})\n  from public, anon, authenticated;`);
      expect(sql, name).toContain(`grant execute on function public.${name}(${signature})\n  to service_role;`);
    }
    expect(sql).toMatch(/revoke all on function public\.settle_layout_export_request\(uuid, integer\)\s+from public, anon, authenticated, service_role;/u);
    expect(sql.match(/security definer\nset search_path = ''/gu)).toHaveLength(Object.keys(FUNCTIONS).length + 1);
  });

  it('locks the account, then the layout, then the request, in every function', () => {
    for (const name of Object.keys(FUNCTIONS)) {
      const text = body(name);
      const account = text.indexOf("hashtextextended('layout_export_requests:' || p_user_id::text, 0)");
      const layout = text.indexOf('for share;');
      expect(account, name).toBeGreaterThan(-1);
      expect(layout, name).toBeGreaterThan(account);
      const request = [text.indexOf('settle_layout_export_request('), text.indexOf('for update;')].filter((at) => at > -1);
      for (const at of request) expect(at, name).toBeGreaterThan(layout);
      expect(request.length, name).toBeGreaterThan(0);
    }
  });

  it('keeps the times and the counts the code states', () => {
    expect(sql).toContain(`interval '${LAYOUT_EXPORT_REQUEST_LIMITS.openSeconds / 60} minutes')`);
    expect(body('settle_layout_export_request')).toContain(`interval '${LAYOUT_EXPORT_REQUEST_LIMITS.leaseSeconds / 60} minutes'`);
    // Two renewals may be lost before a lease does.
    expect(LAYOUT_EXPORT_REQUEST_LIMITS.renewSeconds * 2).toBeLessThan(LAYOUT_EXPORT_REQUEST_LIMITS.leaseSeconds);
    // The function refuses to keep fewer than a day's.
    expect(LAYOUT_EXPORT_REQUEST_LIMITS.kept).toBeGreaterThanOrEqual(LAYOUT_EXPORT_REQUEST_LIMITS.perDay);
    for (const word of LAYOUT_EXPORT_FAILURES) expect(word).toMatch(/^[a-z][a-z_]{0,39}$/u);
  });
});
