/**
 * Manga to anime: a person's comic pages in, an anime clip out (owner, 2026-12-22). The person adds
 * one to four pages, and may add a note; the server reads the panels in order, picks the ones the
 * clip has room for, gives the characters their lines, colours the first panel and films it on
 * Kling 4.5 Preview, by the run Anime Studio's scenes are made by (`src/lib/studio-recipe-manga-to-anime.ts`).
 *
 * What the server and both clients share: the pages' rules and the template's words. Its lengths,
 * price and run are the studio's own (`anime-studio-policy/`). Shared with the web by relative
 * import: keep it free of React Native, Expo and Node imports. The folder keeps its own
 * self-contained tsconfig.json.
 */

export const MANGA_TO_ANIME_TEMPLATE_ID = 'manga-to-anime';
export const MANGA_TO_ANIME_NAME = 'Manga to anime';
export const MANGA_TO_ANIME_TAGLINE = 'Add your pages. We read them, colour them and bring them to life.';
/** Under the pages, in place of the template consent line, which speaks of people in a photo. */
export const MANGA_TO_ANIME_CONSENT = 'Use pages you drew or have the right to use.';
/** The note's field. Nothing needs typing, so its placeholder says so, and what a note is for. */
export const MANGA_NOTE_LABEL = 'Note';
export const MANGA_NOTE_PLACEHOLDER = 'Optional: who is who, or the moment to end on';

/** Enough for a scene; more pages than this say more than the longest clip can film. */
export const MANGA_MAX_PAGES = 4;
/** Said to a start with no page. */
export const MANGA_NOTHING_GIVEN = 'Add a page.';

/** The stages of a first try, where the studio's words do not fit. */
export const MANGA_STAGES = {
  writing: 'Reading your pages',
  drawing: 'Colouring the first panel',
} as const;
/** The change note's part on a film made without its coloured panel, as it follows "We ". */
export const MANGA_FRAME_DROPPED = 'filmed it from your pages\' story alone, since the model would not use the coloured panel';
/** How a run ends without a clip, where the studio's words speak of an idea. */
export const MANGA_FAILURES = {
  refused: 'The model refused every version of these pages we wrote. Try different pages. You were charged only for what was made.',
  writer: 'We could not read these pages just now. Try again in a minute. You were charged only for what was made.',
} as const;

/** Pictures that are not drawn: a photo, a screenshot of an app, a page of plain text. */
export const MANGA_NOT_A_COMIC = 'not-a-comic';
/** Pages with sexual content, which are never filmed, in any version. */
export const MANGA_SEXUAL_PAGES = 'sexual-pages';
/** What is said of pages the reader turned down. The writer is refunded, and nothing else was made. */
export const MANGA_PAGE_REFUSALS = {
  [MANGA_NOT_A_COMIC]: 'These do not look like comic pages. Add a drawn page and try again. You were not charged.',
  [MANGA_SEXUAL_PAGES]: 'We do not film pages with sexual content. Try different pages. You were not charged.',
} as const;

/** A page as a client holds it before it is sent. */
export type MangaPageChoice<T> = Readonly<{ id: string; page: T }>;

/**
 * Pages picked together, in the order their file names count up ("page 2" before "page 10"), which
 * is the story's for scans and for photos of a book alike. Kept as picked when any has no name.
 */
export function inPageNameOrder<T>(picked: readonly T[], nameOf: (page: T) => string | null | undefined): T[] {
  const names = picked.map((page) => nameOf(page)?.trim() ?? '');
  if (names.some((name) => !name)) return [...picked];
  return picked
    .map((page, index) => ({ page, name: names[index] }))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }))
    .map(({ page }) => page);
}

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

/** The line under the pages: what to add, then whose pages may be used. */
export function mangaPagesHint(pageCount: number): string {
  return pageCount === 0 ? `Add 1 to ${MANGA_MAX_PAGES} pages, in story order.` : MANGA_TO_ANIME_CONSENT;
}
