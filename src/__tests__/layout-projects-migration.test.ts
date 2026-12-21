import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { LAYOUT_ASPECT_IDS, LAYOUT_FPS, LAYOUT_ID_PATTERN, LAYOUT_LIMITS } from '@/lib/layout-doc-limits';
import { LAYOUT_EXPORT_CLIP_TYPES, LAYOUT_STORAGE_LIMITS } from '@/lib/layout-projects';

const sql = readFileSync('supabase/migrations/20261221204218_layout_projects.sql', 'utf8');
const TABLES = ['layout_projects', 'layout_project_revisions', 'layout_exports'] as const;
const FUNCTIONS = {
  create_layout_project: 'uuid, uuid, text, jsonb, jsonb, text, integer, bigint',
  save_layout_project: 'uuid, uuid, integer, text, jsonb, jsonb, text, text, integer, integer, bigint, bigint',
  record_layout_export:
    'uuid, uuid, integer, text, text, numeric, integer, text, integer, integer, integer, text, text, bigint, text, text, integer',
} as const;

// Layout Studio's storage (plan decision 7). The database is the last line of what the server
// promises: a client role can read its own rows and write nothing, every write is a function only
// the service role can call, and the table's own checks agree with the limits the code states.
describe('layout storage migration', () => {
  it('creates the three tables, each tied to its account and, below a layout, to the layout', () => {
    for (const table of TABLES) {
      expect(sql).toContain(`create table public.${table} (`);
      expect(sql).toContain(`alter table public.${table} enable row level security`);
    }
    expect(sql.match(/user_id uuid not null references auth\.users\(id\) on delete cascade/gu)).toHaveLength(3);
    // A revision and an export are their layout's account's: one foreign key on both columns.
    expect(sql).toContain('constraint layout_projects_owner_key unique (id, user_id)');
    for (const table of ['layout_project_revisions', 'layout_exports']) {
      expect(sql).toContain(
        `constraint ${table}_owner_fkey\n    foreign key (project_id, user_id) references public.layout_projects (id, user_id) on delete cascade`,
      );
    }
    expect(sql).not.toMatch(/project_id uuid not null references/u);
    expect(sql).toContain('doc_version integer not null default 1 check (doc_version >= 1)');
    expect(sql).toContain("constraint layout_projects_title_is_doc_name check (doc ->> 'name' = title)");
    expect(sql).toContain('constraint layout_project_revisions_version_key unique (project_id, doc_version)');
    expect(sql).toContain("actor text not null check (actor in ('user', 'assistant', 'agent'))");
    expect(sql).toContain("kind text not null check (kind in ('create', 'save', 'restore'))");
  });

  it('indexes the list, the cascades and the exports of a layout', () => {
    expect(sql).toContain('on public.layout_projects (user_id, updated_at desc)');
    expect(sql).toContain('on public.layout_project_revisions (user_id)');
    expect(sql).toContain('on public.layout_exports (project_id, created_at desc)');
    expect(sql).toContain('on public.layout_exports (user_id)');
  });

  it('lets the owner read and no client role write', () => {
    for (const table of TABLES) {
      expect(sql).toMatch(
        new RegExp(
          `create policy ${table}_owner_read\\s+on public\\.${table}\\s+for select\\s+to authenticated\\s+using \\(\\(select auth\\.uid\\(\\)\\) = user_id\\)`,
          'u',
        ),
      );
      // The identity-state restriction every authenticated grant carries (identity_state_deletion.test.sql).
      expect(sql).toMatch(
        new RegExp(
          `create policy authenticated_identity_active\\s+on public\\.${table}\\s+as restrictive\\s+for all\\s+to authenticated\\s+using \\(\\(select public\\.current_identity_is_active\\(\\)\\)\\)`,
          'u',
        ),
      );
      expect(sql).toContain(`revoke all on public.${table} from public, anon, authenticated, service_role;`);
      expect(sql).toContain(`grant select on public.${table} to authenticated;`);
    }
    expect(sql.match(/create policy/gu)).toHaveLength(6);
    // No policy lets the Data API write (the functions' own `for update` is a row lock).
    expect(sql).not.toMatch(/create policy[^;]*\bfor (insert|update|delete)\b/u);
    expect(sql).not.toMatch(/grant [^;]*\bto (anon|public)\b/u);
    expect(sql).not.toMatch(/grant [^;]*(insert|update|delete)[^;]* to authenticated/u);
  });

  it('gives the service role a read, one delete, and the functions', () => {
    // A new table is born with the full service_role grant set (the migrations rule): cut to this.
    expect(sql).toContain('grant select, delete on public.layout_projects to service_role;');
    expect(sql).toContain('grant select on public.layout_project_revisions to service_role;');
    expect(sql).toContain('grant select on public.layout_exports to service_role;');
    expect(sql).not.toMatch(/grant [^;]*(insert|update)[^;]* to service_role/u);

    for (const [name, signature] of Object.entries(FUNCTIONS)) {
      const escaped = signature.replace(/[()]/gu, '\\$&');
      expect(sql).toMatch(
        new RegExp(`revoke all on function public\\.${name}\\(${escaped}\\)\\s+from public, anon, authenticated;`, 'u'),
      );
      expect(sql).toMatch(
        new RegExp(`grant execute on function public\\.${name}\\(${escaped}\\)\\s+to service_role;`, 'u'),
      );
    }
    // Each runs as its owner with nothing on its search path, so every name in it is spelled out.
    // The fourth is the account's byte pass, which the create and the save call and nobody else may.
    expect(sql.match(/security definer\nset search_path = ''/gu)).toHaveLength(Object.keys(FUNCTIONS).length + 1);
    expect(sql).toMatch(
      /revoke all on function public\.fit_layout_account_bytes\(uuid, bigint\)\s+from public, anon, authenticated, service_role;/u,
    );
    expect(sql).not.toMatch(/grant execute on function public\.fit_layout_account_bytes/u);
  });

  it('makes one layout for a create key, however often it is sent', () => {
    expect(sql).toContain('create_key uuid,');
    expect(sql).toContain('constraint layout_projects_create_key_key unique (user_id, create_key)');
    expect(sql).toMatch(/where user_id = p_user_id and create_key = p_create_key;\s+if found then/u);
    expect(sql).toContain("'status', 'exists'");
    // The key is looked up under the account's lock and before its layouts are counted.
    const body = sql.slice(sql.indexOf('create function public.create_layout_project('));
    expect(body.indexOf('pg_advisory_xact_lock')).toBeLessThan(body.indexOf('create_key = p_create_key'));
    expect(body.indexOf('create_key = p_create_key')).toBeLessThan(body.indexOf('if v_count >= p_max_projects then'));
  });

  it('answers a save that already landed as saved, and writes nothing for it', () => {
    expect(sql).toMatch(
      /and v_project\.doc_version - 1 = p_expected_version\s+and v_project\.title = p_title\s+and v_project\.doc = p_doc/u,
    );
    expect(sql).toContain("'replayed', true");
  });

  it('holds an account to a byte budget under the lock that counts its layouts', () => {
    const lock = "pg_catalog.hashtextextended('layout_projects:' || p_user_id::text, 0)";
    expect(sql.split(lock)).toHaveLength(3); // the create and the save
    const save = sql.slice(sql.indexOf('create function public.save_layout_project('));
    // The account's lock before the row's, as the create takes it.
    expect(save.indexOf(lock)).toBeLessThan(save.indexOf('for update;'));
    expect(sql.match(/v_held := public\.fit_layout_account_bytes\(p_user_id, p_account_bytes\);/gu)).toHaveLength(2);
    expect(sql.match(/exception when sqlstate 'LAY01' then\s+return pg_catalog\.jsonb_build_object\('status', 'budget'/gu)).toHaveLength(2);
    // The oldest revisions go first and the newest of each layout stays.
    expect(sql).toContain('over (partition by project_id order by doc_version desc) = 1 as newest');
    expect(sql).toContain('and not ranked.newest');
  });

  it('gives a clip one record: recorded again it is answered, not written twice', () => {
    // The path names its account (the check below), so the path alone is the key.
    expect(sql).toContain('constraint layout_exports_clip_path_key unique (clip_path)');
    expect(sql).toMatch(/on conflict \(clip_path\) do nothing\s+returning \* into v_export;/u);
    expect(sql).toContain("'status', 'recorded', 'export', pg_catalog.to_jsonb(v_export), 'replayed', true");
    expect(sql).toContain("'status', 'clip_taken'");
  });

  it("binds an export's files to its account's own upload folder", () => {
    for (const column of ['clip_path', 'first_frame_path', 'last_frame_path']) {
      expect(sql).toContain(`constraint layout_exports_${column}_is_owners`);
      expect(sql).toContain(`${column} like 'uploads/' || user_id::text || '/%' and ${column} !~ '(^|/)\\.\\.(/|$)'`);
    }
  });

  it('saves only from the version the caller saw, under a lock on the row', () => {
    expect(sql).toMatch(/where id = p_project_id and user_id = p_user_id\s+for update;/u);
    expect(sql).toContain('v_project.doc_version <> p_expected_version');
    expect(sql).toContain("'status', 'conflict'");
    expect(sql).toContain('v_version := v_project.doc_version + 1;');
  });

  it('joins a save to the newest revision only for a plain save by the same actor inside the window', () => {
    expect(sql).toContain("and p_kind = 'save'");
    expect(sql).toContain("and v_latest.kind = 'save'");
    expect(sql).toContain('and v_latest.actor = p_actor');
    expect(sql).toContain('and coalesce(p_coalesce_seconds, 0) > 0');
    expect(sql).toContain('and v_latest.created_at > v_now - pg_catalog.make_interval(secs => p_coalesce_seconds)');
  });

  it('prunes the history by count and by bytes and always keeps the newest', () => {
    expect(sql).toContain('and ranked.place > 1');
    expect(sql).toContain('and (ranked.place > p_keep_revisions or ranked.bytes > p_keep_revision_bytes);');
  });

  it('counts an account’s layouts under a lock, so two requests cannot both take the last place', () => {
    expect(sql).toContain('if v_count >= p_max_projects then');
  });

  it("holds the tables' own checks to the limits the code states", () => {
    expect(sql).toContain(`check (char_length(title) between 1 and ${LAYOUT_LIMITS.nameLength})`);
    // One measure: the functions record octet_length(doc::text), which is what the server counts
    // (layoutDocBytes), so the tables' cap need only be above the server's to never refuse a
    // document the server passed.
    expect(sql.match(/v_bytes integer := pg_catalog\.octet_length\(p_doc::text\);/gu)).toHaveLength(2);
    const tableCaps = [...sql.matchAll(/doc_bytes between 2 and (\d+)/gu)].map((match) => Number(match[1]));
    expect(tableCaps).toEqual([3_000_000, 3_000_000]);
    expect(tableCaps[0]).toBeGreaterThan(LAYOUT_STORAGE_LIMITS.docBytes);
    expect(sql).toContain(`check (duration_s between ${LAYOUT_LIMITS.shotDurationMinS} and ${LAYOUT_LIMITS.shotDurationMaxS})`);
    expect(sql).toContain(`check (fps in (${LAYOUT_FPS.join(', ')}))`);
    expect(sql).toContain(`check (aspect in (${LAYOUT_ASPECT_IDS.map((id) => `'${id}'`).join(', ')}))`);
    expect(sql).toContain(
      `check (clip_content_type in (${LAYOUT_EXPORT_CLIP_TYPES.map((type) => `'${type}'`).join(', ')}))`,
    );
    expect(sql).toContain(`check (clip_bytes between 1 and ${LAYOUT_STORAGE_LIMITS.clipBytes})`);
    expect(sql).toContain(
      `check (width between ${LAYOUT_STORAGE_LIMITS.frameSizeMin} and ${LAYOUT_STORAGE_LIMITS.frameSizeMax})`,
    );
    expect(sql).toContain(
      `check (frame_count between 1 and ${LAYOUT_LIMITS.shotDurationMaxS * Math.max(...LAYOUT_FPS) + 1})`,
    );
    expect(sql.match(/char_length\((?:clip|first_frame|last_frame)_path\) between 3 and (\d+)/gu)).toHaveLength(3);
    expect(sql).toContain(`between 3 and ${LAYOUT_STORAGE_LIMITS.storagePathLength}`);
    // A scene or shot id in an export is an id the document could hold.
    expect(sql.match(/~ '\^\[a-z\]\[a-z0-9_-\]\{0,31\}\$'/gu)).toHaveLength(2);
    expect(LAYOUT_ID_PATTERN.source).toBe('^[a-z][a-z0-9_-]{0,31}$');
  });

  it('waits for a lock on auth.users five seconds at most, and puts the setting back', () => {
    expect(sql).toContain("set lock_timeout = '5s';");
    expect(sql.trimEnd().endsWith('reset lock_timeout;')).toBe(true);
  });
});
