import { isMp4ContentType } from '@/lib/post-video-limits';

/**
 * Which videos that skipped their rendition go back in the rendition queue,
 * for `scripts/backfills/backfill-skipped-video-renditions.ts`.
 *
 * Until 2026-12-15 a not-smaller skip was decided on bytes alone, so a lean
 * HEVC .mov or VP9 .webm kept no rendition and played its raw file, which many
 * browsers and phones cannot decode. The sweep now keeps the H.264 MP4 copy of
 * any source that is not one (`sourcePlaysEverywhere`), and a row put back in
 * its queue is given one.
 *
 * Only the rows that are not MP4s go back: a requeued row is pending until the
 * sweep reaches it, and a pending row's feed card has no full-length copy, so a
 * short MP4 that plays today would show its poster for that while. An HEVC
 * stream stored as `video/mp4` stays as it is, the residual.
 *
 * A row put back cannot come back as not smaller, so a second pass never picks
 * it again: a source stored as another type always keeps its copy, and a copy
 * that outgrows its budget fails. A row stored with no type stays as it is:
 * the sweep reads its type off the stored file, so a lean MP4 stored untyped
 * would be skipped again and picked again every pass (re-check of #1095).
 *
 * Kept free of the encoder's modules (`server-only`) so the backfill loads
 * under tsx.
 */

/** What the repair sweep records of a skip: its reason, which the plan reads. */
export function postMediaRenditionSkipError(reason: 'not-video' | 'too-large' | 'not-smaller'): string {
  return `Rendition skipped: ${reason}.`;
}

/** One repair-sweep run's worth (`RENDITION_REPAIR_BATCH_SIZE`). */
export const DEFAULT_REQUEUE_LIMIT = 12;
const MAX_REQUEUE_LIMIT = 500;

/**
 * How many rows one pass requeues: `--limit=<n>` or `--limit <n>`, one sweep
 * run's worth by default. The sweep claims the oldest pending rows first, and
 * a requeued row keeps its old `created_at`, so it runs ahead of a fresh
 * upload: a small pass keeps that wait to about one run (review of #1095).
 */
export function parseRequeueLimit(argv: readonly string[]): number {
  const index = argv.findIndex((argument) => argument === '--limit' || argument.startsWith('--limit='));
  if (index < 0) return DEFAULT_REQUEUE_LIMIT;
  const raw = argv[index] === '--limit' ? argv[index + 1] : argv[index].slice('--limit='.length);
  const parsed = raw !== undefined && /^\d+$/.test(raw) ? Number.parseInt(raw, 10) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed < 1) {
    throw new Error(`--limit takes a whole number of rows, 1 or more; got ${raw === undefined ? 'nothing' : JSON.stringify(raw)}.`);
  }
  return Math.min(parsed, MAX_REQUEUE_LIMIT);
}

export type SkippedRenditionRow = {
  id: string;
  content_type: string | null;
  rendition_error: string | null;
};

export type SkippedRenditionRequeuePlan = {
  requeueIds: string[];
  keptMp4Count: number;
  /** Rows stored with no type, left as they are. */
  untypedCount: number;
  otherReasonCount: number;
  /** The rows a not-smaller skip left, by stored type (`(none)` for no type). */
  countsByContentType: Record<string, number>;
};

/** A fresh row for the sweep: pending, no attempt spent, no error. */
export const SKIPPED_RENDITION_REQUEUE_UPDATE = {
  rendition_status: 'pending',
  rendition_attempt_count: 0,
  rendition_error: null,
} as const;

const NOT_SMALLER = postMediaRenditionSkipError('not-smaller');

export function planSkippedRenditionRequeue(rows: readonly SkippedRenditionRow[]): SkippedRenditionRequeuePlan {
  const plan: SkippedRenditionRequeuePlan = {
    requeueIds: [],
    keptMp4Count: 0,
    untypedCount: 0,
    otherReasonCount: 0,
    countsByContentType: {},
  };
  for (const row of rows) {
    // A skip at publish records no reason; under the 250 MB upload cap
    // (`POST_VIDEO_MAX_UPLOAD_BYTES`) the only skip a video can have is not
    // smaller. Another one put back would only be skipped again.
    if (row.rendition_error !== null && row.rendition_error !== NOT_SMALLER) {
      plan.otherReasonCount += 1;
      continue;
    }
    const type = row.content_type ?? '(none)';
    plan.countsByContentType[type] = (plan.countsByContentType[type] ?? 0) + 1;
    if (!row.content_type?.trim()) {
      plan.untypedCount += 1;
    } else if (isMp4ContentType(row.content_type)) {
      plan.keptMp4Count += 1;
    } else {
      plan.requeueIds.push(row.id);
    }
  }
  return plan;
}
