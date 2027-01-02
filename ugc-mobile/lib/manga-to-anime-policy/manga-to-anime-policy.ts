/**
 * Manga to anime: a person's comic pages in, an anime clip out (owner, 2026-12-22). The person adds
 * one to four pages, and may add a note; the server reads the panels in order, picks the ones the
 * clip has room for, gives the characters their lines, and films the pages on HappyWan, by the run
 * Anime Studio's scenes are made by (`src/lib/studio-recipe-manga-to-anime.ts`).
 *
 * What the server and both clients share: the pages' rules and the template's words. Its lengths,
 * price and run are the studio's own (`anime-studio-policy/`). Shared with the web by relative
 * import: keep it free of React Native, Expo and Node imports. The folder keeps its own
 * self-contained tsconfig.json.
 */

export const MANGA_TO_ANIME_TEMPLATE_ID = 'manga-to-anime';
export const MANGA_TO_ANIME_NAME = 'Manga to anime';
export const MANGA_TO_ANIME_TAGLINE = 'Add your pages. We read them, colour them and bring them to life.';
/** The film's model (owner, 2026-12-27); Kling 4.5 Preview until then. */
export const MANGA_VIDEO_MODEL_ID = 'happywan';
/** The note's field. Nothing needs typing, so its placeholder says so, and what a note is for. */
export const MANGA_NOTE_LABEL = 'Note';
export const MANGA_NOTE_PLACEHOLDER = 'Optional: who is who, or the moment to end on';

/**
 * The looks a film may have (owner, 2026-12-30), in the order they are shown; a screen opens on the first. Each
 * is shown by a picture drawn in it, of which the website and the app ship a copy each.
 */
export const MANGA_LOOKS = [
  { id: 'film-3d', name: '3D film' },
  { id: 'anime', name: 'Anime' },
] as const;
export type MangaLookId = (typeof MANGA_LOOKS)[number]['id'];
export const MANGA_DEFAULT_LOOK: MangaLookId = MANGA_LOOKS[0].id;
/** What a run is made in when its client says no look: an app from before there were two, whose words promise an anime. */
export const MANGA_LOOK_UNSAID: MangaLookId = 'anime';
export const MANGA_LOOK_LABEL = 'Choose a style';
export const MANGA_LOOK_HINT = 'It sets how your characters, the places and every shot are drawn.';

export function readMangaLook(value: unknown): MangaLookId {
  return MANGA_LOOKS.find(({ id }) => id === value)?.id ?? MANGA_LOOK_UNSAID;
}

/**
 * The languages the characters may speak (owner, 2027-01-02: "for the language we can give the option to which one").
 * Each is named as spoken by the film model by its provider's page or its guides (docs/model-api-references/happywan.md,
 * "Spoken languages"). `name` is what the person reads and what every model is told.
 */
export const MANGA_LANGUAGES = [
  { id: 'ja', name: 'Japanese' },
  { id: 'en', name: 'English' },
  { id: 'ko', name: 'Korean' },
  { id: 'zh', name: 'Mandarin Chinese' },
  { id: 'es', name: 'Spanish' },
  { id: 'fr', name: 'French' },
  { id: 'de', name: 'German' },
  { id: 'hi', name: 'Hindi' },
] as const;
export type MangaLanguageId = (typeof MANGA_LANGUAGES)[number]['id'];
/** What a screen opens on: an anime speaks Japanese unless somebody asks for another (owner, 2026-12-27). */
export const MANGA_DEFAULT_LANGUAGE: MangaLanguageId = 'ja';
export const MANGA_LANGUAGE_LABEL = 'Spoken language';
export const MANGA_LANGUAGE_HINT = 'Your characters say their lines in it, whatever language the pages are in.';

/**
 * The language a run was asked for in; null for one that named none, as every app from before the choice does. That
 * run goes on as it did: in the language its pages are lettered in, or the one its note asks for.
 */
export function readMangaLanguage(value: unknown): MangaLanguageId | null {
  return MANGA_LANGUAGES.find(({ id }) => id === value)?.id ?? null;
}

export function mangaLanguageName(id: MangaLanguageId): string {
  return MANGA_LANGUAGES.find((language) => language.id === id)!.name;
}

/** Enough for a scene; more pages than this say more than the longest clip can film. */
export const MANGA_MAX_PAGES = 4;
/** Said to a start with no page. */
export const MANGA_NOTHING_GIVEN = 'Add a page.';

/** The stages of a first try, where the studio's words do not fit. */
export const MANGA_STAGES = {
  writing: 'Reading your pages',
  drawing: 'Drawing your characters and places',
} as const;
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

/** Said when a sheet or a place, each a creation of the person's, was deleted before the film was made from it. */
export const MANGA_DRAWING_DELETED = 'A character sheet or a place was deleted before filming. Start it again. You were charged only for what was made.';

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

/** The line under the pages: how many pages a clip takes, in story order. */
export const MANGA_PAGES_HINT = `Up to ${MANGA_MAX_PAGES} pages, in story order.`;
