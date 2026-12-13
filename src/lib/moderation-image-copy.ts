/**
 * Small copies of an input picture for OpenAI's moderation model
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
 * `image-decoder`, turns it upright and makes a JPEG of about a megapixel, no
 * more than 2048 pixels on its long side. That is the size OpenAI's vision
 * models read a picture at anyway, so a tall strip is seen no smaller than
 * OpenAI saw it by URL.
 *
 * Transparency. A picture with transparent pixels gets two copies: on white,
 * as a person sees it, and with the transparency dropped, as a provider that
 * converts it to RGB sees it. Either may be what the model draws from, and
 * pixels hidden under full transparency show only in the second.
 *
 * When there are none. A host off the allowlist, a file that will not fetch
 * or decode by the deadline, or a picture with more than one frame (an
 * animated GIF, WebP or PNG, or a HEIF/AVIF sequence, whose later frames a
 * still would not show) gets no copy, and the check sends its URL as before.
 */
import 'server-only';

import decodeImage from '@/lib/image-decoder';
import { downloadAllowlistedRemoteMedia } from '@/lib/remote-media-security';

/** The copy's longest side. OpenAI's vision models fit a picture into 2048 × 2048. */
export const MODERATION_IMAGE_COPY_MAX_EDGE = 2048;
/** The copy's area: a 1024 × 1024 square, or as tall or wide as the edge allows. */
export const MODERATION_IMAGE_COPY_MAX_PIXELS = 1024 * 1024;
const COPY_QUALITY = 85;

type DownloadDependencies = NonNullable<Parameters<typeof downloadAllowlistedRemoteMedia>[0]>;

export type ModerationImageCopyDependencies = Partial<Pick<DownloadDependencies, 'fetcher' | 'lookup' | 'allowedHosts'>>;

function withDeadline(fetcher: typeof fetch, deadline: AbortSignal): typeof fetch {
  return (input, init) => fetcher(input, {
    ...init,
    signal: init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
  });
}

function untilAborted(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    if (signal.aborted) reject(signal.reason);
    signal.addEventListener('abort', () => reject(signal.reason), { once: true });
  });
}

/** An APNG: an `acTL` chunk before the first image data. sharp reads only its still. */
export function isAnimatedPng(bytes: Buffer): boolean {
  if (bytes.length < 16 || bytes.readUInt32BE(0) !== 0x89504e47) return false;
  for (let offset = 8; offset + 8 <= bytes.length;) {
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (type === 'acTL') return true;
    if (type === 'IDAT' || type === 'IEND') return false;
    offset += 12 + bytes.readUInt32BE(offset);
  }
  return false;
}

const SEQUENCE_BRANDS = new Set(['avis', 'msf1', 'hevs']);

/** A HEIF or AVIF image sequence, by a brand in its `ftyp` box. */
export function isImageSequence(bytes: Buffer): boolean {
  if (bytes.length < 16 || bytes.toString('latin1', 4, 8) !== 'ftyp') return false;
  const end = Math.min(bytes.readUInt32BE(0), bytes.length);
  for (let offset = 8; offset + 4 <= end; offset += 4) {
    if (offset !== 12 && SEQUENCE_BRANDS.has(bytes.toString('latin1', offset, offset + 4))) return true;
  }
  return false;
}

/** The copy's size: the picture's own, or scaled down to the edge and the area. */
export function moderationCopySize(width: number, height: number): { width: number; height: number } {
  const scale = Math.min(
    1,
    MODERATION_IMAGE_COPY_MAX_EDGE / Math.max(width, height),
    Math.sqrt(MODERATION_IMAGE_COPY_MAX_PIXELS / (width * height)),
  );
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

async function makeCopies(url: string, deadline: AbortSignal, deps: ModerationImageCopyDependencies): Promise<string[] | null> {
  const { blob } = await downloadAllowlistedRemoteMedia({
    url,
    kind: 'image',
    fetcher: withDeadline(deps.fetcher ?? fetch, deadline),
    ...(deps.lookup ? { lookup: deps.lookup } : {}),
    ...(deps.allowedHosts ? { allowedHosts: deps.allowedHosts } : {}),
  });
  const bytes = Buffer.from(await blob.arrayBuffer());
  if (isAnimatedPng(bytes) || isImageSequence(bytes)) return null;

  const metadata = await decodeImage(bytes).metadata();
  if ((metadata.pages ?? 1) > 1 || !metadata.width || !metadata.height) return null;
  const turned = (metadata.orientation ?? 1) >= 5;
  const size = moderationCopySize(turned ? metadata.height : metadata.width, turned ? metadata.width : metadata.height);
  // By the long side alone: the short one follows the picture's own shape, unrounded.
  const longSide = size.width >= size.height ? { width: size.width } : { height: size.height };
  const scaled = () => decodeImage(bytes, { sequentialRead: true })
    .rotate()
    .resize({ ...longSide, withoutEnlargement: true });

  const transparent = metadata.hasAlpha === true && !(await decodeImage(bytes).stats()).isOpaque;
  const copies = await Promise.all([
    scaled().flatten({ background: '#ffffff' }).jpeg({ quality: COPY_QUALITY }).toBuffer(),
    ...(transparent ? [scaled().removeAlpha().jpeg({ quality: COPY_QUALITY }).toBuffer()] : []),
  ]);
  return copies.map((copy) => `data:image/jpeg;base64,${copy.toString('base64')}`);
}

/**
 * One `data:image/jpeg;base64,…` copy of the picture at `url`, two for one with
 * transparency, or null when the check should send the URL itself. Answers
 * null at `deadline` whatever is still running. Never throws.
 */
export async function moderationImageCopy(
  url: string,
  deadline: AbortSignal,
  deps: ModerationImageCopyDependencies = {},
): Promise<string[] | null> {
  if (deadline.aborted) return null;
  try {
    return await Promise.race([makeCopies(url, deadline, deps), untilAborted(deadline)]);
  } catch {
    return null;
  }
}
