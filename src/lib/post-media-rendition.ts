import { postMediaStorageBucket } from '@/lib/post-media-storage';
import type { SupabaseClient } from '@supabase/supabase-js';

import { getMediaContentHash } from '@/lib/media-preview-metadata';
import { isMp4ContentType } from '@/lib/post-video-limits';
import { SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL } from '@/lib/showcase-media-cache';
import { toStorageUploadBody } from '@/lib/storage-upload-body';
import {
  createVideoRenditionFromFile,
  createVideoTeaserFromFile,
  probeVideoFile,
  RENDITION_CONTENT_TYPE,
  TEASER_MIN_SOURCE_SECONDS,
  VideoRenditionSkipped,
  withVideoInputFile,
  type VideoProbeResult,
  type VideoRenditionSkipReason,
} from '@/lib/video-rendition';


export type PostMediaRenditionStatus = 'pending' | 'processing' | 'ready' | 'failed' | 'skipped';

export type PostMediaRenditionOutcome =
  | {
      status: 'ready';
      renditionStoragePath: string;
      renditionBytes: number;
      width: number | null;
      height: number | null;
      durationSeconds: number | null;
    }
  | {
      status: 'skipped';
      reason: 'not-video' | VideoRenditionSkipReason;
      /**
       * The encoded output's size when the encoder ran (a `not-smaller` skip):
       * the source plays instead, and its card still needs a ratio.
       */
      width?: number | null;
      height?: number | null;
    };

/**
 * Reported through `onTeaserOutcome` mid-attempt, because the teaser must
 * survive outcomes that end the attempt itself: a full-rendition timeout is a
 * throw, and a `not-smaller` source is a skip, but in both cases a teaser may
 * already be uploaded and recorded.
 */
export type PostMediaTeaserOutcome =
  | { status: 'ready'; teaserStoragePath: string; teaserBytes: number }
  | { status: 'failed'; error: string }
  | { status: 'not-needed' };

export function buildPostMediaRenditionPath(storagePath: string, contentHash: string) {
  const extensionIndex = storagePath.lastIndexOf('.');
  const basePath = extensionIndex > storagePath.lastIndexOf('/')
    ? storagePath.slice(0, extensionIndex)
    : storagePath;
  return `${basePath}.feed.${contentHash}.mp4`;
}

export function buildPostMediaTeaserPath(storagePath: string, contentHash: string) {
  const extensionIndex = storagePath.lastIndexOf('.');
  const basePath = extensionIndex > storagePath.lastIndexOf('/')
    ? storagePath.slice(0, extensionIndex)
    : storagePath;
  return `${basePath}.teaser.${contentHash}.mp4`;
}

/**
 * H.264 level 5.1, the level of 4K at 30 fps, in 16×16 macroblocks: the
 * largest frame and the most a second it allows. 4K at 60, and DCI 4K at 30,
 * need level 5.2, past what many phones' decoders take (re-check of #1095).
 */
const LEVEL_5_1_MAX_FRAME_MACROBLOCKS = 36_864;
const LEVEL_5_1_MAX_MACROBLOCKS_PER_SECOND = 983_040;
/** 1080p's frame: the largest taken when the frame rate is unknown. */
const FULL_HD_FRAME_MACROBLOCKS = 120 * 68;

function frameFitsEverywhere(width: number, height: number, frameRate: number | null): boolean {
  const macroblocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  if (frameRate === null) return macroblocks <= FULL_HD_FRAME_MACROBLOCKS;
  return macroblocks <= LEVEL_5_1_MAX_FRAME_MACROBLOCKS
    && macroblocks * frameRate <= LEVEL_5_1_MAX_MACROBLOCKS_PER_SECOND;
}

/**
 * Whether a source may play in its rendition's place: 8-bit 4:2:0 H.264
 * within level 5.1 (4K at 30 fps, `frameFitsEverywhere`), silent or with AAC
 * sound, in an MP4, which browsers and phones decode. A not-smaller skip is
 * decided on bytes alone, so without this an HEVC .mov or a VP9 .webm too
 * lean to shrink was left to play as it is, and failed in Firefox, in Chrome
 * without hardware HEVC and on some phones (owner, 2026-12-15); the sound and
 * the frame size count too (review of #1095). Any other source keeps its
 * H.264 MP4 copy whatever its size (`keepWhenNotSmaller`).
 */
export function sourcePlaysEverywhere(
  probe: Pick<VideoProbeResult, 'videoCodec' | 'pixelFormat' | 'audioCodec' | 'width' | 'height' | 'frameRate'>,
  contentType: string | null | undefined,
): boolean {
  if (probe.width === null || probe.height === null) return false;
  return probe.videoCodec === 'h264'
    && (probe.pixelFormat === 'yuv420p' || probe.pixelFormat === 'yuvj420p')
    && (probe.audioCodec === null || probe.audioCodec === 'aac')
    && frameFitsEverywhere(probe.width, probe.height, probe.frameRate)
    && isMp4ContentType(contentType);
}

export function isRenditionEligibleVideo(
  contentType: string | null | undefined,
  storagePath: string,
): boolean {
  return Boolean(contentType?.startsWith('video/'))
    || /\.(m4v|mov|mp4|webm)$/i.test(storagePath);
}

/**
 * Build the small copy the showcase feed autoplays and upload it beside the
 * source. Returns a `skipped` outcome — not a throw — when a rendition would
 * not help, so callers can record that terminally instead of retrying forever.
 *
 * Mid-flight results travel through callbacks rather than the return value:
 * the input probe and the teaser both happen before the full transcode, and
 * both must reach the caller even when that transcode then times out (throw)
 * or skips. The caller merges them into whichever terminal update it takes.
 */
export async function createPostMediaRendition({
  body,
  contentType,
  storagePath,
  supabase,
  existingTeaserPath,
  onInputProbe,
  onTeaserOutcome,
  onUploaded,
}: {
  body: Blob;
  contentType: string | null | undefined;
  storagePath: string;
  supabase: SupabaseClient;
  /** A truthy value skips teaser work — content-hashed teasers never go stale. */
  existingTeaserPath?: string | null;
  onInputProbe?: (probe: VideoProbeResult) => void;
  onTeaserOutcome?: (outcome: PostMediaTeaserOutcome) => void;
  /**
   * Told the path of every object the call writes, or tries to: a write whose
   * reply is lost may still have landed. A caller that records the paths later
   * hands any it could not record to the revocation queue.
   */
  onUploaded?: (path: string) => void;
}): Promise<PostMediaRenditionOutcome> {
  const resolvedContentType = contentType || body.type;
  if (!isRenditionEligibleVideo(resolvedContentType, storagePath)) {
    return { status: 'skipped', reason: 'not-video' };
  }

  try {
    return await withVideoInputFile(body, async (inputPath, sourceBytes, sourceLeaseFd) => {
      const inputProbe = await probeVideoFile(inputPath, undefined, sourceLeaseFd);
      onInputProbe?.(inputProbe);

      // Teaser first: an 8s transcode never approaches the ffmpeg timeout, so
      // it lands even when the full rendition of a long source dies. A teaser
      // failure is reported, never thrown — it must not consume the attempt.
      if (existingTeaserPath) {
        onTeaserOutcome?.({ status: 'not-needed' });
      } else if (
        inputProbe.durationSeconds !== null
        && inputProbe.durationSeconds > TEASER_MIN_SOURCE_SECONDS
      ) {
        try {
          const teaser = await createVideoTeaserFromFile(inputPath, sourceLeaseFd);
          const teaserStoragePath = buildPostMediaTeaserPath(
            storagePath,
            getMediaContentHash(teaser.buffer),
          );
          const teaserUpload = await supabase.storage
            .from(postMediaStorageBucket(storagePath))
            .upload(teaserStoragePath, toStorageUploadBody(teaser.buffer, RENDITION_CONTENT_TYPE), {
              cacheControl: SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL,
              contentType: RENDITION_CONTENT_TYPE,
              upsert: true,
            });
          onUploaded?.(teaserStoragePath);
          if (teaserUpload.error) {
            throw teaserUpload.error;
          }
          onTeaserOutcome?.({ status: 'ready', teaserStoragePath, teaserBytes: teaser.bytes });
        } catch (teaserError) {
          onTeaserOutcome?.({
            status: 'failed',
            error: teaserError instanceof Error ? teaserError.message : String(teaserError),
          });
        }
      } else {
        onTeaserOutcome?.({ status: 'not-needed' });
      }

      const rendition = await createVideoRenditionFromFile(inputPath, sourceBytes, {
        sourceLeaseFd,
        keepWhenNotSmaller: !sourcePlaysEverywhere(inputProbe, resolvedContentType),
        durationSeconds: inputProbe.durationSeconds,
      });

      const renditionStoragePath = buildPostMediaRenditionPath(
        storagePath,
        getMediaContentHash(rendition.buffer),
      );
      const upload = await supabase.storage
        .from(postMediaStorageBucket(storagePath))
        .upload(renditionStoragePath, toStorageUploadBody(rendition.buffer, RENDITION_CONTENT_TYPE), {
          cacheControl: SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL,
          contentType: RENDITION_CONTENT_TYPE,
          upsert: true,
        });
      onUploaded?.(renditionStoragePath);

      if (upload.error) {
        throw upload.error;
      }

      return {
        status: 'ready',
        renditionStoragePath,
        renditionBytes: rendition.bytes,
        width: rendition.width,
        height: rendition.height,
        durationSeconds: rendition.durationSeconds,
      } satisfies PostMediaRenditionOutcome;
    });
  } catch (error) {
    if (error instanceof VideoRenditionSkipped) {
      return { status: 'skipped', reason: error.reason, width: error.width, height: error.height };
    }
    throw error;
  }
}
