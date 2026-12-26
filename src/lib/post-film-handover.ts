/**
 * A film made on one page, taken to the page that posts it. The two are one document (a link, not a
 * load), so the file itself is handed over and never goes up twice. It is taken once: opened again
 * later, or after a reload, the post page starts empty.
 */
export interface HandedFilm {
  file: File;
  /** What its creator called it, or empty where they never named it. */
  title: string;
}

let film: HandedFilm | null = null;

export function handOverFilm(made: HandedFilm): void {
  film = made;
}

export function takeHandedFilm(): HandedFilm | null {
  const taken = film;
  // Let go a moment later: a component that is mounted twice in a row (React's check in development) finds it both times.
  if (taken) setTimeout(() => {
    if (film === taken) film = null;
  }, 0);
  return taken;
}
