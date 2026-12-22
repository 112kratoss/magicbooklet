/**
 * Manga to anime: a person's comic pages in, an anime clip out (owner, 2026-12-22). The person
 * adds up to four pages and types nothing; the server reads the panels in order, picks the ones
 * the clip has room for, gives the characters their lines and films it on Kling 4.5 Preview, by the
 * run Anime Studio's scenes are made by.
 *
 * What the server and both clients share: the pages' rules, the template's words and what the
 * result says was changed. Shared with the web by relative import: keep it free of React Native,
 * Expo and Node imports. The folder keeps its own self-contained tsconfig.json.
 */

import type { AnimeStudioChanges, AnimeStudioFrame, AnimeStudioStatus } from '../anime-studio-policy/anime-studio-policy';

export const MANGA_TO_ANIME_ID = 'manga-to-anime';
export const MANGA_TO_ANIME_NAME = 'Manga to anime';
export const MANGA_TO_ANIME_TAGLINE = 'Add your pages. We read them, colour them and bring them to life.';
/** Under the pages, in place of the template consent line, which speaks of people in a photo. */
export const MANGA_TO_ANIME_CONSENT = 'Use pages you drew or have the right to use.';

/** Enough for a scene; more pages than this say more than the longest clip can film. */
export const MANGA_MAX_PAGES = 4;

/** What Kling and the picture model read. Both clients turn any other picture into a JPEG first. */
export const MANGA_PAGE_TYPES = ['image/jpeg', 'image/png'] as const;

/** A page as a client holds it before it is sent. */
export type MangaPageChoice<T> = Readonly<{ id: string; page: T }>;

/** The pages with more added after them, in the order they were picked, up to the most a run takes. */
export function addMangaPages<T>(
  pages: ReadonlyArray<MangaPageChoice<T>>,
  added: ReadonlyArray<MangaPageChoice<T>>,
): { pages: MangaPageChoice<T>[]; leftOut: number } {
  const room = Math.max(0, MANGA_MAX_PAGES - pages.length);
  return { pages: [...pages, ...added.slice(0, room)], leftOut: Math.max(0, added.length - room) };
}

export function removeMangaPage<T>(pages: ReadonlyArray<MangaPageChoice<T>>, id: string): MangaPageChoice<T>[] {
  return pages.filter((page) => page.id !== id);
}

/** The pages with one moved a place earlier or later: their order is the story's. */
export function moveMangaPage<T>(pages: ReadonlyArray<MangaPageChoice<T>>, id: string, by: -1 | 1): MangaPageChoice<T>[] {
  const from = pages.findIndex((page) => page.id === id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= pages.length) return [...pages];
  const next = [...pages];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

/** What a client says when more pages were picked than a clip takes. */
export function mangaPagesLeftOutNote(leftOut: number): string | null {
  if (leftOut <= 0) return null;
  return `A clip takes ${MANGA_MAX_PAGES} pages. ${leftOut === 1 ? 'The last one was' : `The last ${leftOut} were`} left out.`;
}

/** The pages as a start sends them, in story order. */
export function mangaPagesBody(pages: readonly AnimeStudioFrame[]): Array<Record<string, unknown>> {
  return pages.slice(0, MANGA_MAX_PAGES).map((page) => ({ url: page.url, ...(page.storagePath ? { storagePath: page.storagePath } : {}) }));
}

/** The progress line's words. */
export function mangaStageLabel(status: AnimeStudioStatus, rewritesUsed: number): string {
  const again = rewritesUsed > 0;
  switch (status) {
    case 'writing':
      return again ? 'Adjusting the scene' : 'Reading your pages';
    case 'drawing':
      return again ? 'Colouring the first panel again' : 'Colouring the first panel';
    case 'filming':
      return again ? 'Adjusting the scene and filming again' : 'Filming';
    case 'succeeded':
      return 'Ready';
    case 'needs_credits':
      return 'Top up to continue';
    case 'failed':
    default:
      return 'This one could not be made';
  }
}

/** The result's one line on what was changed, or null when nothing worth saying was. */
export function mangaChangeNote(changes: AnimeStudioChanges): string | null {
  const parts: string[] = [];
  if (changes.realPeopleReplaced) parts.push('turned real people into original characters');
  if (changes.softened) parts.push('softened a few details the model would not film');
  if (changes.frameDropped) parts.push('filmed it from the story alone, since the model would not film from the picture');
  return parts.length ? `We ${parts.join('; ')}.` : null;
}

/** What the person reads when a run ends without a clip, by why it ended. */
export const MANGA_FAILURE_WORDS = {
  refused: 'The model refused every version of these pages we wrote. Try different pages. You were charged only for what was made.',
  writer: 'We could not read these pages just now. Try again in a minute. You were charged only for what was made.',
  provider: 'The video service could not make this one. Try again in a few minutes. You were charged only for what was made.',
  priceChanged: 'The price changed while this was being made. Start it again to see the new price. You were charged only for what was made.',
  not_a_comic: 'These pictures do not look like comic pages. Add a drawn page and try again. You were not charged.',
  sexual: 'We do not film pages with sexual content. Try different pages. You were not charged.',
} as const;
export type MangaFailureReason = keyof typeof MANGA_FAILURE_WORDS;
