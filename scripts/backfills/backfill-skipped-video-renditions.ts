import { createClient } from '@supabase/supabase-js';

import {
  parseRequeueLimit,
  planSkippedRenditionRequeue,
  SKIPPED_RENDITION_REQUEUE_UPDATE,
  type SkippedRenditionRow,
} from '../../src/lib/skipped-rendition-requeue';
import {
  logBackfillExecutionMode,
  parseBackfillExecutionMode,
} from './backfill-execution-mode.mjs';

/**
 * Put back in the rendition queue the uploaded videos whose rendition was
 * skipped as not smaller and that are not MP4s (owner, 2026-12-15).
 *
 * Until then a skip was decided on bytes alone, so a lean HEVC .mov or VP9
 * .webm kept no H.264 copy and played its raw file, which Firefox, Chrome
 * without hardware HEVC and some phones cannot decode, and a long one kept its
 * 8-second teaser in the feeds. The repair sweep now keeps the copy of any
 * source that is not H.264 in an MP4 (`sourcePlaysEverywhere`), and a row this
 * puts back in its queue is given one. Which rows go back, and why only those,
 * is `planSkippedRenditionRequeue`.
 *
 * Until the sweep reaches it a requeued row is pending: a long clip streams its
 * teaser, as it does today, and a short one shows its poster in a feed where it
 * played its raw file. The sweep takes 12 rows a run, a run every 10 minutes,
 * oldest first, and a requeued row keeps its old date, so it runs ahead of a
 * fresh upload: `--limit` (default 12, one run's worth, at most 500; written
 * `--limit=<n>` or `--limit <n>`) bounds how many wait at once. Rows whose
 * source is gone stay as they are.
 *
 * Dry run by default: it reads every skipped video row and prints what it
 * would requeue. `--execute --project-ref=<ref>` requeues the newest `--limit`
 * of them; run it again, a run or more later, for the next ones. A row put
 * back never comes back as not smaller (`planSkippedRenditionRequeue`).
 */

const PAGE_SIZE = 500;
const UPDATE_CHUNK = 100;

const supabaseUrl = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !serviceRoleKey) {
  throw new Error('Missing SUPABASE_URL/NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
}

const supabase = createClient(supabaseUrl, serviceRoleKey);
const executionMode = parseBackfillExecutionMode({ supabaseUrl });
logBackfillExecutionMode(executionMode);

type ScannedRow = SkippedRenditionRow & { created_at: string };

/** Every skipped video row, a page at a time by id. */
async function readSkippedVideoRows(): Promise<ScannedRow[]> {
  const rows: ScannedRow[] = [];
  let after: string | null = null;
  for (;;) {
    let query = supabase
      .from('post_media')
      .select('id, content_type, rendition_error, created_at')
      .eq('media_kind', 'video')
      .eq('rendition_status', 'skipped')
      .not('storage_path', 'is', null)
      .is('source_unavailable_at', null)
      .order('id', { ascending: true })
      .limit(PAGE_SIZE);
    if (after) query = query.gt('id', after);
    const { data, error } = await query;
    if (error) throw new Error(`Unable to read skipped videos: ${error.message}`);
    const page = (data ?? []) as ScannedRow[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) return rows;
    after = page[page.length - 1].id;
  }
}

async function main() {
  const limit = parseRequeueLimit(process.argv.slice(2));
  const rows = await readSkippedVideoRows();
  const plan = planSkippedRenditionRequeue(rows);

  console.log(`Skipped video rows: ${rows.length}.`);
  console.log(`Skipped as not smaller, by stored type: ${JSON.stringify(plan.countsByContentType)}.`);
  console.log(`MP4s left as they are: ${plan.keptMp4Count}. Stored with no type, left as they are: ${plan.untypedCount}. Skipped for another reason: ${plan.otherReasonCount}.`);

  // Newest first: a recent post is the likeliest to be watched.
  const createdAt = new Map(rows.map((row) => [row.id, row.created_at]));
  const batch = [...plan.requeueIds]
    .sort((a, b) => (createdAt.get(b) ?? '').localeCompare(createdAt.get(a) ?? ''))
    .slice(0, limit);
  console.log(`To requeue: ${plan.requeueIds.length}. This pass: ${batch.length}, newest first.`);

  if (!executionMode.execute) return;

  let requeued = 0;
  for (let start = 0; start < batch.length; start += UPDATE_CHUNK) {
    const ids = batch.slice(start, start + UPDATE_CHUNK);
    const { data, error } = await supabase
      .from('post_media')
      .update(SKIPPED_RENDITION_REQUEUE_UPDATE)
      .in('id', ids)
      // A row the sweep or an edit moved off skipped since the read stays as it is.
      .eq('rendition_status', 'skipped')
      .select('id');
    if (error) throw new Error(`Unable to requeue skipped videos: ${error.message}`);
    requeued += data?.length ?? 0;
  }
  console.log(`Requeued ${requeued} of ${batch.length}. The repair sweep gives each its copy in turn.`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
