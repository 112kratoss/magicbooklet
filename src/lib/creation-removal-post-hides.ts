import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * The post hides an operator's removal of a creation makes (multi-creation posts; third review of
 * PR 1156): how such a hide is keyed and worded, and how a later read tells one from a hide an
 * operator made by hand.
 *
 * A removal hides every post that holds the creation (`hidePostsShowingRemovedCreation`). That
 * hide is aimed at one creation, so it is not a ruling on the post's other creations: the rule
 * that keeps a taken-down post's creations out of other posts (`loadCreationStandingElsewhere`)
 * leaves these hides out, and the removed creation is kept out by its own mark.
 *
 * Not `server-only`: `moderation-ops.ts` reads this and is also driven by the tsx ops CLI.
 */

const KEY_PREFIX = 'creation-removal:';
const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
/** PostgREST puts an `in()` list in the URL: a few hundred ids are too long for one request. */
const IDS_PER_READ = 100;
/** Rows asked for in one read: under the Data API's own cap of 1,000 rows an answer. */
const ROWS_PER_READ = 1000;

/** What every such hide's audit row opens with, before the operator's own reason for the removal. */
export const CREATION_REMOVAL_HIDE_REASON = 'Shows a creation removed by moderation.';

/**
 * The key of one post's hide for one removal. `reviewedAt` is the post's last moderation action as
 * read before the hide: two requests for the same removal read the same value and so record one
 * hide, while a post an operator restored since reads a later one and can be hidden again.
 */
export function creationRemovalHideKey(hide: {
  generationId: string;
  removedAt: string;
  postId: string;
  reviewedAt: string | null;
}): string {
  return `${KEY_PREFIX}${hide.generationId}:${hide.removedAt}:${hide.postId}:${hide.reviewedAt ?? 'unreviewed'}`;
}

/**
 * The key of the restore that undoes one such hide, when the creation it was made for is restored.
 * From the hide's own key, so each hide is undone once however often the restore is sent.
 */
export function creationRestoreKeyFor(hideKey: string): string {
  return `creation-restore:${hideKey.slice(KEY_PREFIX.length)}`;
}

/** What the audit row of such a restore opens with, before the operator's reason. */
export const CREATION_RESTORE_REASON = 'Hidden for a creation whose removal was undone.';

/**
 * The same for the creation's own post, which comes back before its creation's restore is known
 * to stand: said as what it is, so the row is true whichever way that restore ends.
 */
export const CREATION_RESTORE_AHEAD_REASON = 'Brought back ahead of its creation\'s restore.';

/** The creation a hide was made for, from its key; null for a hide made by hand. */
export function creationOfRemovalHideKey(key: string | null | undefined): string | null {
  if (!key?.startsWith(KEY_PREFIX)) return null;
  const generationId = key.slice(KEY_PREFIX.length, KEY_PREFIX.length + 36);
  return UUID_PATTERN.test(generationId) ? generationId : null;
}

/** `ids` in lists short enough for one request each. */
export function idsInReads<T>(ids: readonly T[]): T[][] {
  const reads: T[][] = [];
  for (let start = 0; start < ids.length; start += IDS_PER_READ) reads.push(ids.slice(start, start + IDS_PER_READ));
  return reads;
}

/**
 * Whether a read taken a page at a time has reached its end (sixth review of PR 1156, minor
 * note 5). A page shorter than the one asked for used to end it, which is right only while the
 * Data API's own row cap (`max_rows`, 1,000 here) is no lower than the page: under a lower cap
 * the first page comes back short and the rest was never read, and a post left unread is a post
 * a removal leaves up. Each read asks for the exact total with its rows, so the end is the
 * total; the short page decides only where an answer carries no total.
 */
export function pagedReadIsDone(rowsInPage: number, rowsSoFar: number, total: number | null | undefined, pageSize: number): boolean {
  if (rowsInPage === 0) return true;
  if (typeof total === 'number') return rowsSoFar >= total;
  return rowsInPage < pageSize;
}

type HideActionRow = { id: string; post_id: string; idempotency_key: string | null; created_at: string | null };

/** A post's latest hide, where a removal made it: the creation it was made for, and the hide's key. */
export type CreationRemovalHide = { generationId: string; hideKey: string };

/**
 * For each of these posts that is down for a removal and nothing else: that hide. It is the post's
 * latest hide or take-down in the audit table, and no report on the post was upheld. A post taken
 * down by hand is left out, by either road: the console's own action, which writes an audit row,
 * and a report's take-down, which writes none and marks the report (fourth review of PR 1156,
 * finding 3: a post a removal hid first, then taken down on its report, read as down for the
 * removal alone). A post never taken down is left out too. A failed read throws.
 */
export async function loadCreationRemovalHides(
  supabase: SupabaseClient,
  postIds: readonly string[],
): Promise<Map<string, CreationRemovalHide>> {
  const hides = new Map<string, CreationRemovalHide>();
  const ids = [...new Set(postIds)].filter((id) => UUID_PATTERN.test(id));
  for (const read of idsInReads(ids)) {
    const latest = new Map<string, HideActionRow>();
    // Read to the end: an answer cut short at the Data API's cap could leave a later hide unread.
    for (let from = 0; ;) {
      const { data, error, count } = await supabase
        .from('admin_post_moderation_actions')
        .select('id, post_id, idempotency_key, created_at', { count: 'exact' })
        .in('post_id', read)
        .in('action', ['hide', 'take_down'])
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, from + ROWS_PER_READ - 1);
      if (error) throw error;
      const rows = (data ?? []) as HideActionRow[];
      for (const row of rows) {
        const held = latest.get(row.post_id);
        // Newest first, in the order the restore itself reads a post's audit rows (created_at, then id).
        const isNewer = !held
          || (row.created_at ?? '') > (held.created_at ?? '')
          || ((row.created_at ?? '') === (held.created_at ?? '') && row.id > held.id);
        if (isNewer) latest.set(row.post_id, row);
      }
      from += rows.length;
      if (pagedReadIsDone(rows.length, from, count, ROWS_PER_READ)) break;
    }
    for (const [postId, row] of latest) {
      const generationId = creationOfRemovalHideKey(row.idempotency_key);
      if (generationId && row.idempotency_key) hides.set(postId, { generationId, hideKey: row.idempotency_key });
    }
  }
  // A report upheld on the post is a ruling on the post, whenever it was made: a taken-down post
  // is never restored, so it stands for good.
  for (const read of idsInReads([...hides.keys()])) {
    for (let from = 0; ;) {
      const { data, error, count } = await supabase
        .from('post_reports')
        .select('post_id', { count: 'exact' })
        .in('post_id', read)
        .eq('resolution_action', 'take_down')
        .order('id', { ascending: true })
        .range(from, from + ROWS_PER_READ - 1);
      if (error) throw error;
      const rows = (data ?? []) as Array<{ post_id: string }>;
      for (const report of rows) hides.delete(report.post_id);
      from += rows.length;
      if (pagedReadIsDone(rows.length, from, count, ROWS_PER_READ)) break;
    }
  }
  return hides;
}
