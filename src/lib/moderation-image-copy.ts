/**
 * A small copy of an input picture for OpenAI's moderation model
 * (`generation-content-moderation`), sent to it inline instead of the picture's URL.
 *
 * Why. Given a URL, OpenAI downloads the picture itself, and it fails on big
 * files: a creator's own 2K Nano Banana 3 creations, PNGs of 7.5 to 9.7 MB, got
 * "Failed to download image." (2026-12-12, measured again on the stored files),
 * and the start was refused as a picture it could not check. Even when it
 * manages, a download by URL took 3 to 4.5 seconds of the check's four. A
 * 1024-pixel JPEG of the same picture (235 KB for the 9.7 MB poster) was read
 * at once, with the same verdict.
 *
 * What. The server fetches the picture as the import does
 * (`remote-media-security`: an allowlisted host, our own storage or the
 * provider's, public DNS only, at most an upload's size), decodes it through
 * `image-decoder`, turns it upright, puts any transparency on white and makes a
 * JPEG no larger than 1024 pixels a side.
 *
 * When there is none. A host off the allowlist, a file that will not fetch or
 * decode in time, or a picture with more than one frame (whose later frames a
 * still would not show) gets no copy, and the check sends its URL as it always
 * has. A copy can only help: nothing that was checked before goes unchecked now.
 */
import 'server-only';

import decodeImage from '@/lib/image-decoder';
import { downloadAllowlistedRemoteMedia } from '@/lib/remote-media-security';

/** The longest side of the copy. OpenAI's own vision models read a picture at about this size. */
export const MODERATION_IMAGE_COPY_MAX_EDGE = 1024;
/** Fetching and shrinking one picture, before the check's own time to ask OpenAI. */
export const MODERATION_IMAGE_COPY_TIMEOUT_MS = 8_000;
const COPY_QUALITY = 85;

type DownloadDependencies = NonNullable<Parameters<typeof downloadAllowlistedRemoteMedia>[0]>;

export type ModerationImageCopyDependencies = Partial<Pick<DownloadDependencies, 'fetcher' | 'lookup' | 'allowedHosts'>> & {
  timeoutMs?: number;
};

function withDeadline(fetcher: typeof fetch, deadline: AbortSignal): typeof fetch {
  return (input, init) => fetcher(input, {
    ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
  });
}

/**
 * A `data:image/jpeg;base64,…` copy of the picture at `url`, or null when the
 * check should send the URL itself. Never throws.
 */
export async function moderationImageCopy(
  url: string,
  deps: ModerationImageCopyDependencies = {},
): Promise<string | null> {
  const deadline = AbortSignal.timeout(deps.timeoutMs ?? MODERATION_IMAGE_COPY_TIMEOUT_MS);
  try {
    const { blob } = await downloadAllowlistedRemoteMedia({
      url,
      kind: 'image',
      fetcher: withDeadline(deps.fetcher ?? fetch, deadline),
      ...(deps.lookup ? { lookup: deps.lookup } : {}),
      ...(deps.allowedHosts ? { allowedHosts: deps.allowedHosts } : {}),
    });
    const bytes = Buffer.from(await blob.arrayBuffer());
    deadline.throwIfAborted();

    const { pages = 1 } = await decodeImage(bytes).metadata();
    if (pages > 1) return null;

    const copy = await decodeImage(bytes, { sequentialRead: true })
      .rotate()
      .resize({
        width: MODERATION_IMAGE_COPY_MAX_EDGE,
        height: MODERATION_IMAGE_COPY_MAX_EDGE,
        fit: 'inside',
        withoutEnlargement: true,
      })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: COPY_QUALITY })
      .toBuffer();
    deadline.throwIfAborted();
    return `data:image/jpeg;base64,${copy.toString('base64')}`;
  } catch {
    return null;
  }
}
