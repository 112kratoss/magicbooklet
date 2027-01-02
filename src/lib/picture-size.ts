import 'server-only';

import decodeImage from '@/lib/image-decoder';
import { logBackendWarning } from '@/lib/backend-logger';

export type PictureSize = Readonly<{ width: number; height: number }>;

/** A JPEG and a PNG say how large they are at their head; the rest of a page of some megabytes is not fetched for it. */
const HEAD_BYTES = 512 * 1024;
const MEASURE_MS = 5_000;

/** How large a stored picture is, by a link of ours; null for one that could not be measured, which is never held against it. */
export async function measurePicture(url: string): Promise<PictureSize | null> {
  const signal = AbortSignal.timeout(MEASURE_MS);
  const measure = async (headers: Record<string, string>) => {
    const answer = await fetch(url, { headers, signal });
    if (!answer.ok) throw new Error(`The picture answered ${answer.status}.`);
    const { width, height } = await decodeImage(Buffer.from(await answer.arrayBuffer())).metadata();
    return width && height ? { width, height } : null;
  };
  try {
    // A WebP is read from the whole of it alone.
    return await measure({ Range: `bytes=0-${HEAD_BYTES - 1}` }).catch(() => measure({}));
  } catch (error) {
    logBackendWarning('picture_not_measured', { error });
    return null;
  }
}

/** What a model takes of a picture it is given: each side, and how many times the longer one is the shorter. */
export type PictureLimits = Readonly<{ leastSide: number; mostSide: number; mostRatio: number }>;

/** Why a model would turn a picture of this size down, for the person who sent it; null for one it takes. */
export function pictureSizeProblem(name: string, { width, height }: PictureSize, { leastSide, mostSide, mostRatio }: PictureLimits): string | null {
  const [longer, shorter] = [Math.max(width, height), Math.min(width, height)];
  if (shorter < leastSide) return `${name} is too small to film. Each side must have at least ${leastSide} pixels, and it is ${width} by ${height}.`;
  if (longer > shorter * mostRatio) return `${name} is too long to film. Cut it into pictures that are at most ${mostRatio} times as ${height > width ? 'tall as they are wide' : 'wide as they are tall'}.`;
  if (longer > mostSide) return `${name} is too large to film. Neither side may have more than ${mostSide} pixels, and it is ${width} by ${height}.`;
  return null;
}
