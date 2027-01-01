import { readFileSync, readdirSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { EDIT_EXPORT_RATES, EDIT_EXPORT_SIDES } from '@/lib/video-edit-export-plan';
import { FILM_LAPSES, FILM_RUN_FAILURES, VIDEO_EDIT_FILM_LIMITS } from '@/lib/video-edit-film-request-service';

const file = readdirSync('supabase/migrations').find((name) => name.endsWith('_video_edit_film_requests.sql'))!;
const sql = readFileSync(`supabase/migrations/${file}`, 'utf8');
const FUNCTIONS = {
  request_video_edit_film: 'uuid, uuid, uuid, integer, integer, integer, boolean, integer, integer',
  read_video_edit_film: 'uuid, uuid',
  claim_video_edit_film: 'uuid, uuid, uuid, boolean',
  hand_on_video_edit_film: 'uuid, uuid, uuid, integer, text, integer, integer',
  finish_video_edit_film: 'uuid, uuid, uuid, uuid, text',
} as const;
const body = (name: string) => {
  const from = sql.indexOf(`create function public.${name}(`);
  return sql.slice(from, sql.indexOf('\n$$;', from));
};

// The films an agent asks for. What the database does with them is proven by
// supabase/tests/database/video_edit_film_requests.test.sql; this holds what a reader of the code
// relies on: who may write, the lock every function takes, and the times and words the code states.
describe('video edit film requests migration', () => {
  it('ties a request to its edit and its account, with one film on its way an account', () => {
    expect(sql).toContain('user_id uuid not null references auth.users(id) on delete cascade');
    // A request outlives its edit, or deleting one would give its films back to the day's number.
    expect(sql).toContain('edit_id uuid references public.video_edits(id) on delete set null');
    expect(sql).toMatch(/before update of edit_id on public\.video_edit_film_requests[^;]+execute function public\.end_video_edit_film_of_deleted_edit\(\);/u);
    expect(body('end_video_edit_film_of_deleted_edit')).toContain("new.error_code := 'edit_deleted'");
    expect(FILM_RUN_FAILURES).toContain('edit_deleted');
    expect(sql).toContain('film_id uuid references public.generations(id) on delete set null');
    expect(sql).toMatch(/create unique index video_edit_film_requests_open_key\s+on public\.video_edit_film_requests \(user_id\)\s+where status in \('waiting', 'making'\);/u);
  });

  it('is closed to every client, and written by the service role through the functions alone', () => {
    expect(sql).toContain('alter table public.video_edit_film_requests enable row level security;');
    expect(sql).not.toMatch(/create policy/u);
    expect(sql).toContain('revoke all on public.video_edit_film_requests from public, anon, authenticated, service_role;');
    expect(sql.match(/^grant [^;]*on public\.video_edit_film_requests[^;]*;/gmu)).toEqual(['grant select on public.video_edit_film_requests to service_role;']);
    for (const [name, signature] of Object.entries(FUNCTIONS)) {
      expect(sql, name).toContain(`revoke all on function public.${name}(${signature})\n  from public, anon, authenticated;`);
      expect(sql, name).toContain(`grant execute on function public.${name}(${signature})\n  to service_role;`);
      expect(body(name).indexOf("hashtextextended('video_edit_film_requests:' || p_user_id::text, 0)"), name).toBeGreaterThan(-1);
    }
    expect(sql).toMatch(/revoke all on function public\.settle_video_edit_films\(uuid\)\s+from public, anon, authenticated, service_role;/u);
    expect(sql.match(/security definer\nset search_path = ''/gu)).toHaveLength(Object.keys(FUNCTIONS).length + 1);
  });

  it('takes its locks in the order a deletion takes them', () => {
    const order = (name: string, ...words: string[]) => {
      const places = words.map((word) => body(name).indexOf(word));
      expect(places, name).not.toContain(-1);
      expect(places, name).toEqual([...places].sort((one, other) => one - other));
    };
    order('request_video_edit_film', 'pg_advisory_xact_lock', 'from auth.users', 'from public.video_edits', 'settle_video_edit_films', 'from public.video_edit_film_requests');
    order('finish_video_edit_film', 'pg_advisory_xact_lock', 'from auth.users', 'from public.generations', 'from public.video_edit_film_requests');
  });

  it('takes every size and rate a film may have, and keeps the times and words the code states', () => {
    const [low, high] = /side between (\d+) and (\d+)/u.exec(sql)!.slice(1).map(Number);
    for (const side of EDIT_EXPORT_SIDES) expect(side >= low && side <= high, String(side)).toBe(true);
    const [slow, fast] = /fps between (\d+) and (\d+)/u.exec(sql)!.slice(1).map(Number);
    for (const rate of EDIT_EXPORT_RATES) expect(rate >= slow && rate <= fast, String(rate)).toBe(true);
    // Two renewals may be lost before a claim does.
    expect(body('settle_video_edit_films')).toContain("r.claimed_at <= v_now - interval '2 minutes'");
    expect(VIDEO_EDIT_FILM_LIMITS.renewSeconds * 2).toBeLessThan(120);
    expect(body('settle_video_edit_films')).toContain("r.waiting_since <= v_now - interval '10 minutes'");
    // The function refuses to keep fewer than a day's: what is pruned is not counted.
    expect(VIDEO_EDIT_FILM_LIMITS.kept).toBeGreaterThanOrEqual(VIDEO_EDIT_FILM_LIMITS.perDay);
    for (const word of FILM_LAPSES) expect(body('settle_video_edit_films')).toContain(`'${word}'`);
    for (const word of [...FILM_LAPSES, ...FILM_RUN_FAILURES]) expect(word).toMatch(/^[a-z][a-z_]{0,39}$/u);
  });
});
