import { readFileSync, readdirSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { VIDEO_EDIT_LIMITS } from '@/lib/video-edit-doc';

const file = readdirSync('supabase/migrations').find((name) => name.endsWith('_video_edits.sql'));
const sql = readFileSync(`supabase/migrations/${file}`, 'utf8');
const FUNCTIONS = {
  create_video_edit: 'uuid, uuid, text, jsonb, jsonb, integer',
  save_video_edit: 'uuid, uuid, integer, text, jsonb, jsonb',
} as const;

// The video editor's storage. The database is the last line of what the server promises: a client
// role reads its own edits and writes nothing, every write is a function only the service role may
// call, and the table's own checks agree with the limits the code states.
describe('video edits migration', () => {
  it('ties an edit to its account, names it as its document does and holds its size', () => {
    expect(sql).toContain('create table public.video_edits (');
    expect(sql).toContain('user_id uuid not null references auth.users(id) on delete cascade');
    expect(sql).toContain("constraint video_edits_title_is_doc_name check (doc ->> 'name' = title)");
    expect(sql).toContain(`check (char_length(title) between 1 and ${VIDEO_EDIT_LIMITS.nameLength})`);
    const most = Number(/doc_bytes between 2 and (\d+)/u.exec(sql)?.[1]);
    expect(most).toBeGreaterThan(VIDEO_EDIT_LIMITS.docBytes);
    expect(sql).toContain('on public.video_edits (user_id, updated_at desc)');
  });

  it('lets the owner read and no client role write', () => {
    expect(sql).toContain('alter table public.video_edits enable row level security');
    expect(sql).toMatch(/create policy video_edits_owner_read\s+on public\.video_edits\s+for select\s+to authenticated\s+using \(\(select auth\.uid\(\)\) = user_id\)/u);
    expect(sql).toMatch(/create policy authenticated_identity_active\s+on public\.video_edits\s+as restrictive\s+for all\s+to authenticated/u);
    expect(sql).toContain('revoke all on public.video_edits from public, anon, authenticated, service_role;');
    expect(sql).toContain('grant select on public.video_edits to authenticated;');
    expect(sql).toContain('grant select, delete on public.video_edits to service_role;');
    expect(sql).not.toMatch(/create policy[^;]*\bfor (insert|update|delete)\b/u);
    expect(sql).not.toMatch(/grant [^;]*\bto (anon|public)\b/u);
    expect(sql).not.toMatch(/grant [^;]*(insert|update)[^;]* to (authenticated|service_role)/u);
  });

  it('gives the two functions to the service role alone, with nothing on their search path', () => {
    for (const [name, signature] of Object.entries(FUNCTIONS)) {
      expect(sql).toMatch(new RegExp(`revoke all on function public\\.${name}\\(${signature}\\)\\s+from public, anon, authenticated;`, 'u'));
      expect(sql).toMatch(new RegExp(`grant execute on function public\\.${name}\\(${signature}\\)\\s+to service_role;`, 'u'));
    }
    expect(sql.match(/security definer\nset search_path = ''/gu)).toHaveLength(2);
    expect(sql.match(/^create function/gmu)).toHaveLength(2);
  });

  it('waits a moment for the lock it needs on sign-ins, and gives the setting back', () => {
    expect(sql.indexOf("set lock_timeout = '5s';")).toBeLessThan(sql.indexOf('create table'));
    expect(sql.trimEnd().endsWith('reset lock_timeout;')).toBe(true);
  });
});
