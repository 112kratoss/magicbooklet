/**
 * How much of a long clip its feed tile plays on with, once a reel has handed
 * the clip back to it.
 *
 * A clip over thirty seconds played an eight-second teaser in a feed (the
 * server's `TEASER_MIN_SOURCE_SECONDS` and `TEASER_SECONDS`), another file than
 * the reel's, so its tile lent the reel nothing and took nothing back: the reel
 * dissolved into the tile and the teaser began again from its first frame. The
 * owner, 2026-12-09: "this particular video is restarting itself". The tile
 * now takes the reel's own player back, as a poster tile does
 * (components/returned-video-preview.tsx), and the whole clip carries on in it
 * from the frame the reel was showing (components/feed-video-preview.tsx).
 *
 * Since 2026-12-15 the server sends a feed a long clip's whole rendition once
 * it is ready, the reel's own file, so such a tile lends and takes back its
 * player as a short clip's does. What is left to this file are the tiles that
 * still stream a teaser beside a rendition: a clip over the length ceiling,
 * and a page from before (the app keeps Home's first page between launches).
 *
 * What that may cost is why this file exists. A teaser is a few hundred
 * kilobytes, fetched once and looped from the cache; the whole clip is fetched
 * as it plays, at the rendition's 1.4 Mbps or so, for as long as the reader
 * stays on the card. So the tile plays on for no more of it than a feed
 * streamed of any clip before then, the thirty seconds under which a clip has
 * no teaser at all, and never past its end. Then the tile is its teaser again,
 * as it is whenever it lets its player go.
 *
 * Free of React Native: its tests need none.
 */

/** As much of a clip as a feed tile streams: the length under which a clip has no teaser. */
export const RETURNED_LONG_CLIP_PLAY_ON_SECONDS = 30;

/** How often a tile playing a handed-back long clip reads its clock. */
export const RETURNED_LONG_CLIP_CHECK_MS = 1000;

/** A clock this far behind where the clip was taken has started the clip over. */
const STARTED_OVER_SLACK_SECONDS = 1;

/**
 * Whether the tile has played on with the clip for as long as it may: thirty
 * seconds of it since the reel handed it over, or the clip has started over. A
 * clock that cannot be read spends nothing.
 */
export function returnedLongClipIsSpent({ takenAtSeconds, currentSeconds }: {
  /** Where the clip stood when the tile took it. */
  takenAtSeconds: number;
  currentSeconds: number;
}) {
  if (!Number.isFinite(takenAtSeconds) || !Number.isFinite(currentSeconds)) return false;
  if (currentSeconds < takenAtSeconds - STARTED_OVER_SLACK_SECONDS) return true;
  return currentSeconds - takenAtSeconds >= RETURNED_LONG_CLIP_PLAY_ON_SECONDS;
}
