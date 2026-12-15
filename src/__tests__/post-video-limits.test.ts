import { describe, expect, it } from 'vitest';

import {
  POST_VIDEO_DURATION_LIMIT_MESSAGE,
  POST_VIDEO_MAX_DURATION_SECONDS,
  POST_VIDEO_MAX_UPLOAD_BYTES,
  resolvePostVideoFeedStreamUrl,
} from '@/lib/post-video-limits';
import { MAX_UPLOAD_BYTES_BY_KIND } from '@/lib/temporary-media-upload-sign';

describe('post video limits', () => {
  it('keeps the client-safe byte mirror aligned with the signing service', () => {
    // post-video-limits.ts is imported by browser components, so it cannot
    // import the signing module (node:crypto) and mirrors the value instead.
    expect(POST_VIDEO_MAX_UPLOAD_BYTES).toBe(MAX_UPLOAD_BYTES_BY_KIND.video);
  });

  it('pins the ceiling and its user-facing copy', () => {
    expect(POST_VIDEO_MAX_DURATION_SECONDS).toBe(600);
    // The mobile composer pins the identical sentence against its own mirrored
    // constant (ugc-mobile/__tests__/media-upload.test.ts), which keeps the
    // two clients' copy in lockstep.
    expect(POST_VIDEO_DURATION_LIMIT_MESSAGE).toBe('Videos must be 10 minutes or shorter.');
  });
});

describe('feed stream policy', () => {
  const base = {
    url: 'https://cdn.example.com/source.mp4',
    renditionUrl: 'https://cdn.example.com/source.feed.abc.mp4',
    teaserUrl: null as string | null,
    renditionStatus: 'ready' as const,
    durationSeconds: 12,
    contentType: 'video/mp4' as string | null,
  };

  const teaserUrl = 'https://cdn.example.com/source.teaser.abc.mp4';

  it('streams the rendition for normal clips', () => {
    expect(resolvePostVideoFeedStreamUrl(base)).toBe(base.renditionUrl);
  });

  // Owner, 2026-12-15: Home plays one clip at a time, so a long clip plays in
  // full there, with its sound, its seek bar and its time, not its 8s teaser.
  it('streams the whole rendition of a long clip once it is ready, not its teaser', () => {
    expect(resolvePostVideoFeedStreamUrl({ ...base, teaserUrl, durationSeconds: 95 })).toBe(base.renditionUrl);
    expect(resolvePostVideoFeedStreamUrl({
      ...base,
      teaserUrl,
      durationSeconds: POST_VIDEO_MAX_DURATION_SECONDS,
    })).toBe(base.renditionUrl);
  });

  it('streams a lean long source in full, the copy that stands in for its rendition', () => {
    expect(resolvePostVideoFeedStreamUrl({
      ...base,
      renditionUrl: null,
      renditionStatus: 'skipped',
      teaserUrl,
      durationSeconds: 95,
    })).toBe(base.url);
    expect(resolvePostVideoFeedStreamUrl({
      ...base,
      renditionUrl: null,
      renditionStatus: 'skipped',
      teaserUrl,
      durationSeconds: 95,
      contentType: 'Video/MP4; codecs="avc1.64001f"',
    })).toBe(base.url);
  });

  // A skip is decided on bytes alone, never on the codec: a lean HEVC .mov or
  // VP9 .webm is skipped as readily as a lean H.264 .mp4, and many browsers and
  // phones cannot decode it. The teaser is always our own H.264 MP4.
  it("keeps a long clip's teaser where its skipped source may not decode", () => {
    for (const contentType of ['video/quicktime', 'video/webm', null]) {
      expect(resolvePostVideoFeedStreamUrl({
        ...base,
        renditionUrl: null,
        renditionStatus: 'skipped',
        teaserUrl,
        durationSeconds: 95,
        contentType,
      })).toBe(teaserUrl);
    }
  });

  it('streams a skipped source with no teaser whatever its type, as before', () => {
    expect(resolvePostVideoFeedStreamUrl({
      ...base,
      url: 'https://cdn.example.com/source.mov',
      renditionUrl: null,
      renditionStatus: 'skipped',
      contentType: 'video/quicktime',
    })).toBe('https://cdn.example.com/source.mov');
  });

  it('falls back to the teaser while no full-length copy is ready', () => {
    for (const renditionStatus of ['pending', 'processing', 'failed'] as const) {
      expect(resolvePostVideoFeedStreamUrl({
        ...base,
        renditionUrl: null,
        renditionStatus,
        teaserUrl,
        durationSeconds: 95,
      })).toBe(teaserUrl);
    }
  });

  it('never lets a raw source autoplay just because the rendition failed', () => {
    // This exact fallback (renditionUrl ?? url) was the egress amplifier: a
    // long video fails its transcode and then streams at full fat forever.
    expect(resolvePostVideoFeedStreamUrl({
      ...base,
      renditionUrl: null,
      renditionStatus: 'failed',
    })).toBeNull();
    expect(resolvePostVideoFeedStreamUrl({
      ...base,
      renditionUrl: null,
      renditionStatus: 'pending',
    })).toBeNull();
  });

  it('allows the source only for skipped videos, the provably lean class', () => {
    // 'skipped' on a real video row means not-smaller: the 512MB too-large
    // skip cannot occur through uploads (bucket caps objects at 250MB).
    expect(resolvePostVideoFeedStreamUrl({
      ...base,
      renditionUrl: null,
      renditionStatus: 'skipped',
    })).toBe(base.url);
  });

  it('goes poster-only for an over-ceiling video without a teaser', () => {
    expect(resolvePostVideoFeedStreamUrl({
      ...base,
      durationSeconds: POST_VIDEO_MAX_DURATION_SECONDS + 1,
    })).toBeNull();
    expect(resolvePostVideoFeedStreamUrl({
      ...base,
      renditionUrl: null,
      renditionStatus: 'skipped',
      durationSeconds: POST_VIDEO_MAX_DURATION_SECONDS + 1,
    })).toBeNull();
  });

  it('never streams an over-ceiling video in full: its teaser at most', () => {
    expect(resolvePostVideoFeedStreamUrl({
      ...base,
      teaserUrl,
      durationSeconds: POST_VIDEO_MAX_DURATION_SECONDS + 1,
    })).toBe(teaserUrl);
    expect(resolvePostVideoFeedStreamUrl({
      ...base,
      renditionUrl: null,
      renditionStatus: 'skipped',
      teaserUrl,
      durationSeconds: POST_VIDEO_MAX_DURATION_SECONDS + 1,
    })).toBe(teaserUrl);
  });
});
