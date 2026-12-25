/**
 * Moving a shot in the app's project editor (owner, 2026-12-23), as arithmetic. Every row of the
 * list is one height, so a row's place is all that says where it stands. It runs on the UI thread,
 * under the finger, and in tests.
 */

/** Each row's place in the list, by its key. */
export type ShotPlaces = Readonly<Record<string, number>>;

export function shotPlaces(shots: readonly { key: string }[]): ShotPlaces {
  return Object.fromEntries(shots.map((shot, index) => [shot.key, index]));
}

/** The places once `key` stands at `to`, the rows between having made room. */
export function movedPlaces(places: ShotPlaces, key: string, to: number): ShotPlaces {
  'worklet';
  const from = places[key];
  if (from === undefined || from === to) return places;
  const next: Record<string, number> = {};
  for (const other in places) {
    const place = places[other]!;
    if (other === key) next[other] = to;
    else if (place > from && place <= to) next[other] = place - 1;
    else if (place < from && place >= to) next[other] = place + 1;
    else next[other] = place;
  }
  return next;
}

/** This far past the line between two places, so a finger resting on it does not set the rows flicking. */
const PLACE_SLACK = 4;

/** The place a row held at `top` belongs in: the nearest one, its own until it is well on its way. */
export function placeOfHeldShot(top: number, step: number, count: number, place: number): number {
  'worklet';
  if (Math.abs(top - place * step) <= step / 2 + PLACE_SLACK) return place;
  return Math.max(0, Math.min(Math.round(top / step), count - 1));
}

/** A finger this close to the page's top or foot scrolls it, faster the closer it is. */
const SCROLL_EDGE = 96;
/** The most it scrolls, in points a millisecond: fifty rows pass in about four seconds. */
const SCROLL_FASTEST = 1.1;

/**
 * How far the page scrolls in `ms` under a finger at `y` on it, up being negative. One that took
 * hold inside an edge (`from`) scrolls from there on, not at once.
 */
export function shotScrollStep(y: number, from: number, height: number, ms: number): number {
  'worklet';
  if (height <= 0) return 0;
  const head = Math.min(SCROLL_EDGE, from);
  const foot = Math.max(height - SCROLL_EDGE, from);
  const into = y < head ? y - head : y > foot ? y - foot : 0;
  return Math.max(-1, Math.min(into / SCROLL_EDGE, 1)) * SCROLL_FASTEST * ms;
}

/** The first place and the last come to rest this clear of the page's head and foot: less than what stands beside the list is away. */
const SCROLL_REST = 8;

/**
 * Where a page showing `height` stands once a held shot has scrolled it `by` from `offset`. It goes
 * on only while the end of the list on that side is out of sight: the shot stops with its list, and
 * a page that went on carried it away from the finger and out of sight.
 */
export function shotScrolledTo(offset: number, by: number, list: { top: number; height: number }, height: number): number {
  'worklet';
  return by < 0
    ? Math.min(offset, Math.max(offset + by, list.top - SCROLL_REST, 0))
    : Math.max(offset, Math.min(offset + by, list.top + list.height + SCROLL_REST - height));
}
