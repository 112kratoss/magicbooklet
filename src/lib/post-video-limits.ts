/**
 * Post video limits shared by the web composer and the publish services, and
 * mirrored by value in the mobile composer (ugc-mobile/lib/media.ts).
 *
 * Client checks are UX only: the composer refuses what it can measure before
 * any bytes are uploaded, publish re-checks the client-reported duration, and
 * the rendition sweep's ffmpeg probe of the actual file is the authoritative
 * boundary for anything that slips past both.
 *
 * This module must stay importable from client components — no server-only
 * dependencies.
 */
export const POST_VIDEO_MAX_DURATION_SECONDS = 600;

export const POST_VIDEO_DURATION_LIMIT_MESSAGE =
  `Videos must be ${POST_VIDEO_MAX_DURATION_SECONDS / 60} minutes or shorter.`;

/**
 * Mirrors MAX_UPLOAD_BYTES_BY_KIND.video in temporary-media-upload-sign.ts,
 * which cannot be imported from the browser (node:crypto). The agreement is
 * pinned by test. Checked in the composer so an oversized pick fails with a
 * clear message instead of a failed signed-upload round trip.
 */
export const POST_VIDEO_MAX_UPLOAD_BYTES = 250 * 1024 * 1024;

export const POST_VIDEO_UPLOAD_BYTES_MESSAGE = 'Videos must be 250 MB or smaller.';

/**
 * THE feed-stream admission policy: decides, server-side, what an autoplaying
 * feed card may stream for a video — one place, so clients stay dumb and old
 * ones inherit fixes through the API rather than a store release.
 *
 * Inputs and what they mean:
 * - `teaserUrl` — 8s head with no audio track; exists only for sources > 30s
 *   whose teaser encode landed. Path presence IS readiness (written
 *   post-upload only).
 * - `renditionUrl` — 720p/1.4Mbps full-length copy with its sound; non-null
 *   only when `renditionStatus === 'ready'`.
 * - `renditionStatus === 'skipped'` on a video means the source was already
 *   lean ('not-smaller'): the 512MB 'too-large' skip is unreachable through
 *   uploads because the bucket caps objects at 250MB. Streaming the source is
 *   therefore *safe* for skipped videos, where it stands in for the rendition
 *   — this is the one case where `url` may autoplay.
 * - `durationSeconds` — client-reported until the sweep's input probe
 *   overwrites it; may be null for unprobed legacy rows.
 * - `contentType` — the source's stored type. A skip is decided on bytes
 *   alone, never on the codec, so a skipped `.mov` or `.webm` may be HEVC or
 *   VP9, which many browsers and phones cannot decode; the teaser is always
 *   our own H.264 MP4.
 *
 * Trade-offs encoded here:
 * - A full-length copy, once there is one (the ready rendition, or the lean
 *   source of a skipped one that is an MP4), wins over the teaser. A long
 *   skipped source of any other type keeps its teaser, as it did before the
 *   switch, since its whole file may not play at all. Home's feeds play one clip
 *   at a time, so a long clip plays in full there, with its sound, its seek bar
 *   and its time (owner, 2026-12-15). That costs Storage egress for as long as
 *   someone watches, at most about 11 MB a minute at the rendition's caps,
 *   where the teaser held a clip to 8s; a glance costs roughly what a teaser
 *   did, since a player fetches only a little ahead of what it shows (the app
 *   8s, `FEED_PREVIEW_FORWARD_BUFFER_SECONDS`). Under Save-Data the web starts
 *   nothing by itself, and a press plays the whole clip (`ShowcaseMediaCarousel`).
 *   The Home shelf, whose clips are muted ambient loops, keeps the teaser
 *   (`toHomeShelfCreation`).
 * - Since 2026-12-15 a lean source is skipped only when it is 8-bit H.264
 *   within level 5.1 (4K at 30 fps), silent or with AAC sound, in an MP4
 *   (`sourcePlaysEverywhere`); any other gets its H.264 MP4 rendition whatever
 *   its size, within the budget its length gives (`renditionOutputBudgetBytes`)
 *   or 85% of the source when that is larger; one that outgrows both fails.
 *   The MP4 gate below holds for the rows skipped before.
 * - The teaser is the fallback while no full-length copy is ready: a long
 *   clip's rendition takes minutes, its teaser seconds.
 * - Returning null (poster-only) rather than falling back to `url` is the
 *   whole fix: raw sources reached the feed precisely through that fallback.
 * - An over-ceiling duration never streams in full: its teaser at most, and
 *   null without one. A >10min video should not autoplay a full-length copy,
 *   and its presence usually means the ceiling was bypassed.
 */
export function resolvePostVideoFeedStreamUrl(input: {
  url: string;
  renditionUrl: string | null;
  teaserUrl: string | null;
  renditionStatus: 'pending' | 'processing' | 'ready' | 'failed' | 'skipped';
  durationSeconds: number | null;
  contentType: string | null;
}): string | null {
  if (input.durationSeconds !== null && input.durationSeconds > POST_VIDEO_MAX_DURATION_SECONDS) {
    return input.teaserUrl;
  }
  if (input.renditionUrl) return input.renditionUrl;
  if (input.renditionStatus === 'skipped') {
    return input.teaserUrl && !isMp4ContentType(input.contentType) ? input.teaserUrl : input.url;
  }
  return input.teaserUrl;
}

/** `video/mp4`, whatever its case and parameters. */
export function isMp4ContentType(contentType: string | null | undefined): boolean {
  return contentType?.split(';')[0]?.trim().toLowerCase() === 'video/mp4';
}
