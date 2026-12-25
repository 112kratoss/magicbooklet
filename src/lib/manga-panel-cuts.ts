/**
 * Panels cut out of a person's comic pages, for a reader to look at one by one.
 *
 * Shown whole pages, the strongest reader there is took a knee stopped by a hand for a hand on a
 * stomach, and a punch stopped by a forearm for one that lands, six readings out of six (2026-12-26).
 * Shown the panel alone it had the knee right eleven times out of eleven. The cuts go to the reader
 * inside the ask, as data: nothing is stored.
 */

import { logBackendWarning } from '@/lib/backend-logger';
import decodeImage from '@/lib/image-decoder';
import type { MangaBox } from '@/lib/manga-page-reading';

/** A panel's borders are read a little off, and one cut short lost the forearm that stopped the punch. */
const MARGIN = 60;
/** The longest side of a cut: what a reader takes in without shrinking it. */
const LONGEST_SIDE = 1024;
/** More than any page the app's uploads take: a link that answers with more is not one of them. */
const MOST_PAGE_BYTES = 40 * 1024 * 1024;

export type MangaCut = Readonly<{ page: number; box: MangaBox }>;

/** Where a cut starts and ends on a page of this size, in whole pixels. */
export function mangaCutArea(box: MangaBox, width: number, height: number): { left: number; top: number; width: number; height: number } {
  const at = (value: number, size: number) => Math.round((Math.min(1000, Math.max(0, value)) * size) / 1000);
  const left = Math.min(width - 1, at(box.left - MARGIN, width));
  const top = Math.min(height - 1, at(box.top - MARGIN, height));
  return {
    left,
    top,
    width: Math.max(1, at(box.right + MARGIN, width) - left),
    height: Math.max(1, at(box.bottom + MARGIN, height) - top),
  };
}

/** A page's pixels, turned as it is seen: the reader measured it upright. */
async function readPage(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`A page could not be read (${response.status}).`);
  if (Number(response.headers.get('content-length') ?? 0) > MOST_PAGE_BYTES) throw new Error('A page is too large to cut.');
  return await decodeImage(Buffer.from(await response.arrayBuffer()))
    .rotate().flatten({ background: '#ffffff' }).toColourspace('srgb').raw().toBuffer({ resolveWithObject: true });
}

/**
 * Each panel as a JPEG data link, in the order asked for; null for one that could not be cut. A page
 * is read once, however many panels are cut out of it.
 */
export async function cutMangaPanels(pageUrls: readonly string[], cuts: readonly MangaCut[], deadlineMs: number): Promise<(string | null)[]> {
  const signal = AbortSignal.timeout(Math.max(1, deadlineMs));
  const pages = new Map<number, ReturnType<typeof readPage>>();
  return await Promise.all(cuts.map(async ({ page, box }) => {
    const url = pageUrls[page - 1];
    if (!url) return null;
    try {
      const read = pages.get(page) ?? readPage(url, signal);
      pages.set(page, read);
      const { data, info } = await read;
      const cut = await decodeImage(data, { raw: { width: info.width, height: info.height, channels: info.channels } })
        .extract(mangaCutArea(box, info.width, info.height))
        .resize({ width: LONGEST_SIDE, height: LONGEST_SIDE, fit: 'inside' })
        .jpeg({ quality: 88 })
        .toBuffer();
      return `data:image/jpeg;base64,${cut.toString('base64')}`;
    } catch (error) {
      logBackendWarning('manga_panel_not_cut', { page, error });
      return null;
    }
  }));
}
