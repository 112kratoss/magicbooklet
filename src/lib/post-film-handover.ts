/**
 * A film made on one page, taken to the page that posts it. The two are one document (a link, not a
 * load), so the file itself is handed over and never goes up twice.
 *
 * It goes to one page and one account: the post page's address carries what `handOverFilm` answers
 * (`?film=`), and a post page opened from anywhere else, or by somebody else who has signed in since,
 * finds nothing. It is taken once, and waits a few minutes at most. An address that names a film which is
 * not here (the page was loaded anew on the way, or opened again later) is told `lost`, so that it can be said.
 */
export interface HandedFilm {
  file: File;
  /** What its creator called it, or empty where they never named it. */
  title: string;
}

/** Said on the post page where the film its address names is `lost`. */
export const FILM_DID_NOT_COME = 'Your film did not come along. Export it again and download it, then add the file here.';

/** A slow connection's time to open the post page, and a sign-in on the way. */
const WAITS_MS = 5 * 60_000;

let waiting: { name: string; userId: string; film: HandedFilm } | null = null;

/** Puts a film by for the post page its answer names. */
export function handOverFilm(film: HandedFilm, userId: string): string {
  const put = { name: Date.now().toString(36), userId, film };
  waiting = put;
  setTimeout(() => letGo(put), WAITS_MS);
  return put.name;
}

function letGo(put: typeof waiting): void {
  if (waiting === put) waiting = null;
}

/** The film a post page was opened with. Null where its address names none. */
export function takeHandedFilm(name: string | null | undefined, userId: string): HandedFilm | 'lost' | null {
  if (!name) return null;
  const put = waiting;
  if (put?.name !== name || put.userId !== userId) return 'lost';
  // Let go a moment later: a component that is mounted twice in a row (React's check in development) finds it both times.
  setTimeout(() => letGo(put), 0);
  return put.film;
}
