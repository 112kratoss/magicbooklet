import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

function readMigration(name: string) {
  return readFileSync(path.join(process.cwd(), 'supabase/migrations', name), 'utf8');
}

function functionText(sql: string, start: string) {
  const from = sql.indexOf(start);
  expect(from, `${start} is in the migration`).toBeGreaterThanOrEqual(0);
  return sql.slice(from, sql.indexOf('$$;', from) + 3);
}

const withoutComments = (sql: string) => sql.replace(/^\s*--.*$/gm, '');
const squeezed = (sql: string) => withoutComments(sql).replace(/\s+/g, ' ').trim();

/**
 * A remix started through a post of several creations is credited to that post (max review of
 * PR 1156, finding 4). The behaviour is asserted by pgTAP
 * (remix_credit_for_posts_of_several.test.sql); this pins the migration's shape: what it locks,
 * that the credit's own functions and trigger are left as they were, and that the remix ledger
 * differs from its last definition by the one question asked first.
 */
describe('remix credit for posts of several creations', () => {
  const sql = readMigration('20261222192119_remix_credit_for_posts_of_several.sql');
  const body = withoutComments(sql);

  it('runs in a transaction of its own that gives up on a lock', () => {
    expect(body.trim().startsWith("BEGIN;\nSET LOCAL lock_timeout = '5s';")).toBe(true);
    expect(body.trim().endsWith('COMMIT;')).toBe(true);
  });

  it('adds one nullable column with no default and no foreign key, so nothing is scanned or rewritten', () => {
    expect(squeezed(sql)).toContain('ALTER TABLE public.generations ADD COLUMN IF NOT EXISTS remix_source_post_id uuid;');
    expect(body.match(/ALTER TABLE/g)).toHaveLength(1);
    expect(body).not.toMatch(/REFERENCES|\bDEFAULT\b|CREATE INDEX|ADD CONSTRAINT/i);
    expect(sql).toMatch(/-- Locks: ACCESS EXCLUSIVE on generations for the ADD COLUMN/);
    expect(sql).toMatch(/-- Deployment: applies before the code that writes the column/);
  });

  it('rewrites no stored row', () => {
    expect(body).not.toMatch(/\bUPDATE public\.generations\b/i);
    expect(body).not.toMatch(/\bDELETE FROM\b/i);
    // The one UPDATE is the ledger's own count, as in every definition of it.
    expect(body.match(/\bUPDATE public\.posts\b/g)).toHaveLength(1);
  });

  it('credits only a shown post of the source’s maker that holds the source on a media row', () => {
    const credit = squeezed(functionText(sql, 'CREATE OR REPLACE FUNCTION public.remix_credit_from_item_post('));
    expect(credit).toContain('JOIN public.post_media AS item ON item.generation_id = source.id');
    expect(credit).toContain('AND p.id = p_post_id');
    expect(credit).toContain('AND p.generation_id IS NULL');
    expect(credit).toContain("AND p.visibility IN ('public', 'unlisted')");
    expect(credit).toContain('p.user_id = source.user_id OR EXISTS (');
    expect(credit).toContain('owner.merged_into_user_id = p.user_id');
    expect(credit).toContain('STABLE SECURITY DEFINER SET search_path = public, pg_temp');
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.remix_credit_from_item_post(uuid, uuid) FROM PUBLIC, anon, authenticated;');
    expect(sql).toContain('GRANT EXECUTE ON FUNCTION public.remix_credit_from_item_post(uuid, uuid) TO service_role;');
  });

  it('writes the post once, drops one it cannot credit, and leaves a maker’s own run its credit', () => {
    const record = squeezed(functionText(sql, 'CREATE OR REPLACE FUNCTION public.record_generation_remix_source_post()'));
    expect(record).toContain("IF TG_OP = 'UPDATE' AND OLD.remix_source_post_id IS NOT NULL THEN NEW.remix_source_post_id := OLD.remix_source_post_id; RETURN NEW;");
    expect(record).toContain('IF NOT FOUND THEN NEW.remix_source_post_id := NULL; RETURN NEW;');
    expect(record).toContain('SELECT 1 FROM public.linked_account_ids(NEW.user_id) AS linked(id) WHERE linked.id = v_source_user_id');
    expect(record.indexOf('linked_account_ids(NEW.user_id)')).toBeLessThan(record.indexOf('NEW.remix_parent_post_id := v_credit.parent_post_id;'));
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.record_generation_remix_source_post() FROM PUBLIC, anon, authenticated;');
  });

  it('fires for a write of its own column alone, and leaves the credit’s trigger and functions as they were', () => {
    expect(squeezed(sql)).toContain(
      'CREATE TRIGGER generations_record_remix_source_post BEFORE INSERT OR UPDATE OF remix_source_post_id ON public.generations FOR EACH ROW EXECUTE FUNCTION public.record_generation_remix_source_post();',
    );
    // In name order after the credit's own trigger, so an insert that names the post ends on it.
    expect('generations_record_remix_credit' < 'generations_record_remix_source_post').toBe(true);
    for (const untouched of [
      'generations_record_remix_credit',
      'FUNCTION public.record_generation_remix_credit',
      'FUNCTION public.remix_credit_for_run',
      'FUNCTION public.remix_credit_for_generation',
      'FUNCTION public.remix_credit_from_source_post',
      'FUNCTION public.copy_generation_remix_credit_to_post',
    ]) {
      expect(body, untouched).not.toContain(untouched);
    }
  });

  it('asks the remix ledger for the post the run came through first, and changes nothing else of it', () => {
    const before = squeezed(functionText(
      readMigration('20261202162302_link_only_posts.sql'),
      'CREATE OR REPLACE FUNCTION public.record_completed_post_remix()',
    ));
    const after = squeezed(functionText(sql, 'CREATE OR REPLACE FUNCTION public.record_completed_post_remix()'));
    const asked = 'IF NEW.remix_source_post_id IS NOT NULL THEN SELECT credit.parent_post_id INTO v_post_id '
      + 'FROM public.remix_credit_from_item_post(NEW.source_generation_id, NEW.remix_source_post_id) AS credit '
      + 'WHERE NEW.user_id NOT IN (SELECT public.linked_account_ids(credit.parent_user_id)); END IF; '
      + 'IF v_post_id IS NULL THEN ';
    expect(after).toContain(asked);
    expect(after.replace(asked, '').replace('; END IF; IF v_post_id IS NULL THEN RETURN NEW;', '; IF v_post_id IS NULL THEN RETURN NEW;'))
      .toBe(before);
    expect(sql).toContain('REVOKE ALL ON FUNCTION public.record_completed_post_remix() FROM PUBLIC, anon, authenticated;');
  });
});
