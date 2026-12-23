import 'server-only';

import { BACKEND_JOBS_BY_NAME, MEDIA_PREVIEW_REPAIR_WAKE_TRIGGER } from '@/lib/backend-jobs';
import { logBackendError, logBackendInfo, logBackendWarning } from '@/lib/backend-logger';
import type { RunAfterResponse } from '@/lib/deferrable-notification';

/**
 * Starting a creation's video feed copy as soon as it is published.
 *
 * A creation's video post has nothing to stream until its feed copy (the
 * rendition) is made, and `resolvePostVideoFeedStreamUrl` keeps it poster-only
 * until then. The copy is made by the `media-preview-repair` sweep, every ten
 * minutes, so a fresh video sat on Home as a still with a Play badge for up to
 * that long (2026-12-16).
 *
 * The publish wakes that sweep rather than transcoding itself, and wakes it by
 * calling its route as the cron does: the sweep then runs in a function of its
 * own, with its own 300 s and its own memory (F14), never in the publish's
 * leftover time beside live requests, and under its job lock, so a burst of
 * publishes still runs one ffmpeg at a time. Vercel cancels a function whose
 * caller hangs up only where `supportsCancellation` is set, and nothing here
 * sets it, so the wake hangs up once the route has had time to start.
 */

/** How long a wake waits on the route before it hangs up and leaves it running. */
export const MEDIA_REPAIR_WAKE_HANDOFF_MS = 10_000;

export type MediaRepairWakeOutcome = 'answered' | 'handed_off' | 'not_configured';

/**
 * Calls the media repair route with the cron's bearer, labelled as a wake.
 * `answered` when the route finished inside the hand-off window (nothing to do,
 * or its lock already held), `handed_off` when it was still running, and
 * `not_configured` with no site address or cron secret (local development).
 * Rejects on a refused call or a failed connection.
 */
export async function wakeMediaPreviewRepair(options: {
  fetchImpl?: typeof fetch;
  siteUrl?: string;
  cronSecret?: string;
  handoffMs?: number;
} = {}): Promise<MediaRepairWakeOutcome> {
  const siteUrl = ('siteUrl' in options ? options.siteUrl : process.env.NEXT_PUBLIC_SITE_URL)?.trim();
  const cronSecret = ('cronSecret' in options ? options.cronSecret : process.env.CRON_SECRET)?.trim();
  if (!siteUrl || !cronSecret) return 'not_configured';

  const url = new URL(BACKEND_JOBS_BY_NAME['media-preview-repair'].route, siteUrl);
  url.searchParams.set('trigger', MEDIA_PREVIEW_REPAIR_WAKE_TRIGGER);
  const handoff = AbortSignal.timeout(options.handoffMs ?? MEDIA_REPAIR_WAKE_HANDOFF_MS);

  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(url, {
      headers: { authorization: `Bearer ${cronSecret}` },
      cache: 'no-store',
      signal: handoff,
    });
  } catch (error) {
    if (handoff.aborted) return 'handed_off';
    throw error;
  }

  await response.body?.cancel().catch(() => undefined);
  if (!response.ok) {
    throw new Error(`The media repair route answered the wake with ${response.status}.`);
  }
  return 'answered';
}

/**
 * Wakes the sweep behind the answer for a video media row that leads its post,
 * which a publish or an edit has just written (`created`) or moved to a new file
 * (`repointed`), whose feed copy is therefore pending. A picture needs no
 * wake: the feed draws the creation's preview while its own is made. Never in
 * front of the answer: a caller with no after-response queue leaves the row to
 * the scheduled pass. Every wake leaves a log line, `media_preview_repair_wake`
 * with its outcome (a warning when nothing could be sent), and a failed one is
 * `failed_to_wake_media_preview_repair`, never the caller's failure. Returns
 * whether a wake was queued.
 */
export function wakeMediaRepairForNewVideoCover({
  coverOutcome,
  mediaKind,
  postId,
  runAfterResponse,
  wake = wakeMediaPreviewRepair,
}: {
  coverOutcome: 'created' | 'repointed' | 'unchanged' | 'skipped' | 'failed';
  mediaKind: 'image' | 'video' | null;
  postId: string;
  runAfterResponse: RunAfterResponse | undefined;
  wake?: () => Promise<unknown>;
}): boolean {
  if (coverOutcome !== 'created' && coverOutcome !== 'repointed') return false;
  if (mediaKind !== 'video' || !runAfterResponse) return false;

  const logOutcome = (outcome: unknown) => {
    if (outcome === 'not_configured') {
      logBackendWarning('media_preview_repair_wake', { outcome, postId });
    } else if (outcome === 'answered' || outcome === 'handed_off') {
      logBackendInfo('media_preview_repair_wake', { outcome, postId });
    }
  };
  const logFailure = (error: unknown) => {
    logBackendError('failed_to_wake_media_preview_repair', { error, postId });
  };
  try {
    runAfterResponse(() => Promise.resolve().then(wake).then(logOutcome).catch(logFailure));
    return true;
  } catch (error) {
    logFailure(error);
    return false;
  }
}
