import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

const first = readFileSync('supabase/migrations/20261221204218_layout_projects.sql', 'utf8');
const sql = readFileSync('supabase/migrations/20261222082658_layout_history_guard.sql', 'utf8');

const SIGNATURES = {
  save_layout_project: 'uuid, uuid, integer, text, jsonb, jsonb, text, text, integer, integer, bigint, bigint',
  record_layout_export:
    'uuid, uuid, integer, text, text, numeric, integer, text, integer, integer, integer, text, text, bigint, text, text, integer',
  delete_layout_project: 'uuid, uuid',
} as const;

/** A function as a file writes it, from its name to its closing `$$;`. */
function definition(file: string, name: string): string {
  const start = file.search(new RegExp(`create (or replace )?function public\\.${name}\\(`, 'u'));
  expect(start, name).toBeGreaterThan(-1);
  return file.slice(file.indexOf(name, start), file.indexOf('\n$$;\n', start));
}
/** Its lines without comments and indentation: what it does, not how it is laid out. */
const lines = (text: string) => text.split('\n').map((line) => line.trim()).filter((line) => line && !line.startsWith('--'));
/** The lines of one that the other lacks, each line of the other standing for one: a line repeated is a line more. */
const without = (some: string[], others: string[]) => {
  const left = [...others];
  return some.filter((line) => {
    const at = left.indexOf(line);
    if (at !== -1) left.splice(at, 1);
    return at === -1;
  });
};

// What the pruning always keeps, a delete under the account's lock, and the clip race. The pgTAP
// file (supabase/tests/database/layout_projects.test.sql) runs them; this holds their text.
describe('layout history guard migration', () => {
  it('replaces the functions in place and leaves every table, policy and earlier function as it was', () => {
    expect([...sql.matchAll(/create or replace function public\.(\w+)/gu)].map(([, name]) => name)).toEqual([
      'fit_layout_account_bytes', 'save_layout_project', 'record_layout_export',
    ]);
    expect([...sql.matchAll(/create function public\.(\w+)/gu)].map(([, name]) => name)).toEqual(['delete_layout_project']);
    expect(sql).not.toMatch(/\b(?:create|alter|drop) (?:table|policy|index|trigger)\b|\bdrop function\b/u);
  });

  it('keeps, for every layout, the newest revision and the newest the creator made, in all three prunings', () => {
    const save = definition(sql, 'save_layout_project');
    expect(save).toMatch(
      /doc_version = pg_catalog\.max\(doc_version\) over \(\)\s+or \(actor = 'user'\s+and doc_version = pg_catalog\.max\(doc_version\) over \(partition by actor\)\) as kept/u,
    );
    // Kept ones come first, so they are inside the count and the bytes and not beside them.
    expect(save.match(/over \(order by kept desc, doc_version desc\)/gu)).toHaveLength(2);
    expect(save).toMatch(/and not ranked\.kept\s+and \(ranked\.place > p_keep_revisions or ranked\.bytes > p_keep_revision_bytes\);/u);

    const fit = definition(sql, 'fit_layout_account_bytes');
    expect(fit).toMatch(
      /doc_version = pg_catalog\.max\(doc_version\) over \(partition by project_id\)\s+or \(actor = 'user'\s+and doc_version = pg_catalog\.max\(doc_version\) over \(partition by project_id, actor\)\) as kept/u,
    );
    expect(fit).toContain('over (order by kept desc, updated_at desc, id)');
    expect(fit).toMatch(/and not ranked\.kept\s+and v_docs \+ ranked\.bytes > p_account_bytes;/u);
  });

  it('changes nothing else in the functions it replaces', () => {
    const changed = (name: string) => {
      const [before, after] = [lines(definition(first, name)), lines(definition(sql, name))];
      return { gone: without(before, after), come: without(after, before) };
    };
    const fit = changed('fit_layout_account_bytes');
    expect(fit.come).toEqual([
      'kept,',
      'pg_catalog.sum(doc_bytes::bigint) over (order by kept desc, updated_at desc, id) as bytes',
      'doc_version = pg_catalog.max(doc_version) over (partition by project_id)',
      "or (actor = 'user'",
      'and doc_version = pg_catalog.max(doc_version) over (partition by project_id, actor)) as kept',
      'and not ranked.kept',
    ]);
    expect(fit.gone).toEqual([
      'newest,',
      'pg_catalog.sum(doc_bytes::bigint) over (order by newest desc, updated_at desc, id) as bytes',
      'pg_catalog.row_number() over (partition by project_id order by doc_version desc) = 1 as newest',
      'and not ranked.newest',
    ]);
    const save = changed('save_layout_project');
    expect(save.come).toEqual([
      'kept,',
      'pg_catalog.row_number() over (order by kept desc, doc_version desc) as place,',
      'pg_catalog.sum(doc_bytes::bigint) over (order by kept desc, doc_version desc) as bytes',
      'from (',
      'select id,',
      'doc_bytes,',
      'doc_version,',
      'doc_version = pg_catalog.max(doc_version) over ()',
      "or (actor = 'user'",
      'and doc_version = pg_catalog.max(doc_version) over (partition by actor)) as kept',
      ') placed',
      'and not ranked.kept',
    ]);
    expect(save.gone).toEqual([
      'pg_catalog.row_number() over (order by doc_version desc) as place,',
      'pg_catalog.sum(doc_bytes::bigint) over (order by doc_version desc) as bytes',
      'and ranked.place > 1',
    ]);
    const record = changed('record_layout_export');
    expect(record.gone).toEqual([
      'if not found then',
      'if found and v_export.project_id = p_project_id and v_export.user_id = p_user_id then',
    ]);
    expect(record.come).toEqual([
      'for v_attempt in 1..2 loop',
      'exit when found;',
      'if found then',
      'if v_export.project_id = p_project_id and v_export.user_id = p_user_id then',
      'if v_attempt = 2 then',
      "raise exception using errcode = 'LAY02',",
      "message = 'record_layout_export: the clip''s record kept changing; try again';",
      'end if;',
      'end loop;',
    ]);
  });

  // PostgREST may repeat a call that raises a serialization failure by itself, without end.
  it('raises no code that PostgREST repeats a call for', () => {
    expect(sql).not.toMatch(/errcode = '40|sqlstate '40/u);
  });

  it('deletes under the lock a create and a save take, before it touches a row, and only the account’s own', () => {
    const lock = "pg_catalog.hashtextextended('layout_projects:' || p_user_id::text, 0)";
    expect(first.split(lock)).toHaveLength(3);
    const body = definition(sql, 'delete_layout_project');
    expect(body).toContain(lock);
    expect(body.indexOf(lock)).toBeLessThan(body.indexOf('delete from public.layout_projects'));
    expect(body).toMatch(/delete from public\.layout_projects\s+where id = p_project_id and user_id = p_user_id;/u);
  });

  it('gives the functions to the service role alone, each with nothing on its search path', () => {
    for (const [name, signature] of Object.entries(SIGNATURES)) {
      expect(sql).toContain(`revoke all on function public.${name}(${signature})\n  from public, anon, authenticated;`);
      expect(sql).toContain(`grant execute on function public.${name}(${signature})\n  to service_role;`);
    }
    expect(sql).toContain('revoke all on function public.fit_layout_account_bytes(uuid, bigint)\n  from public, anon, authenticated, service_role;');
    expect(sql).not.toMatch(/grant [^;]*fit_layout_account_bytes/u);
    expect(sql.match(/^grant /gmu)).toHaveLength(3);
    expect(sql.match(/security definer\nset search_path = ''/gu)).toHaveLength(4);
  });
});
