/**
 * Which public posts lead the "Make this" shelf on Home and the creators' "Start from a post"
 * (owner, 2026-12-21: "same tool should be first , then trending items"): the posts people acted
 * on most in the last seven days, read from the feed's own counts per post (`post_feed_stats`,
 * kept by `refresh_post_feed_stats`), with the last day counted a second time, so a post rising
 * now leads one that peaked a week ago. A finished remix weighs most: each one is a paid run.
 *
 * Pure: the server reads the rows (`home-shelf-server.ts`), and the shelf's own checks
 * (`toHomeShelfCreation`) decide which of the ranked posts can be a card at all. The pins
 * (`home-shelf-lineup.ts`) fill what trending leaves.
 */

/** The windows read: the week ranks a post, and the day is counted again on top of it. */
export const HOME_SHELF_TREND_WINDOWS = ['24h', '7d'] as const;

type HomeShelfTrendWindow = (typeof HOME_SHELF_TREND_WINDOWS)[number];

/** One window's counts for one post: a row of `post_feed_stats`, as the read selects it. */
export interface HomeShelfTrendStatsRow {
  post_id: string;
  window_key: string;
  remix_complete_count: number;
  purchase_count: number;
  remix_start_count: number;
  save_count: number;
  share_count: number;
  comment_count: number;
  open_count: number;
  not_interested_count: number;
  hide_creator_count: number;
  report_count: number;
}

/** The columns the read selects: the row above. */
export const HOME_SHELF_TREND_STATS_COLUMNS = [
  'post_id',
  'window_key',
  'remix_complete_count',
  'purchase_count',
  'remix_start_count',
  'save_count',
  'share_count',
  'comment_count',
  'open_count',
  'not_interested_count',
  'hide_creator_count',
  'report_count',
].join(',');

/**
 * What each act on a post is worth. A finished remix is a paid run made from the post, so it
 * weighs most, and a purchase of what the post sells comes next; opening its remix, saving it
 * and sharing it are intent; a comment is talk; an open is attention, worth little alone.
 * Turning it down (Not interested, hiding its creator) takes away.
 */
export const HOME_SHELF_TREND_WEIGHTS = {
  remix_complete_count: 5,
  purchase_count: 4,
  remix_start_count: 2,
  save_count: 2,
  share_count: 2,
  comment_count: 1,
  open_count: 0.2,
  not_interested_count: -1,
  hide_creator_count: -2,
} as const satisfies Partial<Record<keyof HomeShelfTrendStatsRow, number>>;

/**
 * What a post's week must be worth for it to be trending: one finished remix, or a few saves,
 * shares and remixes opened. Below it a post is not ranked at all, so a quiet week leaves the
 * row to the pins rather than to a post a handful of people glanced at.
 */
export const HOME_SHELF_TREND_MIN_POINTS = 5;

/**
 * The read asks only for rows with at least one act worth something: a row with none is worth
 * nothing, and most rows are only views. A PostgREST `or` filter, built from the weights.
 */
export const HOME_SHELF_TREND_ACTIVITY_FILTER = Object.entries(HOME_SHELF_TREND_WEIGHTS)
  .filter(([, weight]) => weight > 0)
  .map(([column]) => `${column}.gt.0`)
  .join(',');

/**
 * The column a read too large for its limit keeps the top of: the rows with the fewest finished
 * remixes are the ones it leaves unread.
 */
export const HOME_SHELF_TREND_ORDER_COLUMN = 'remix_complete_count';

function count(row: HomeShelfTrendStatsRow, column: keyof HomeShelfTrendStatsRow): number {
  const value = Number(row[column]);
  return Number.isFinite(value) && value > 0 ? value : 0;
}

/** What one window's acts on a post are worth. */
export function homeShelfTrendPoints(row: HomeShelfTrendStatsRow): number {
  let points = 0;
  for (const [column, weight] of Object.entries(HOME_SHELF_TREND_WEIGHTS)) {
    points += weight * count(row, column as keyof typeof HOME_SHELF_TREND_WEIGHTS);
  }
  return points;
}

function isTrendWindow(value: string): value is HomeShelfTrendWindow {
  return (HOME_SHELF_TREND_WINDOWS as readonly string[]).includes(value);
}

/**
 * The trending posts' ids, best first, at most `limit` of them: the week's points with the
 * day's counted again on top. A post whose week is worth less than the floor is left out, and
 * so is one reported in the week: the report waits for the moderation queue, and the shelf is no
 * place to show the post meanwhile. Ties go to the post with more finished remixes, then to the
 * lower id, so the same rows always rank the same way.
 */
export function rankHomeShelfTrendingPosts(rows: readonly HomeShelfTrendStatsRow[], limit: number): string[] {
  const windowsByPost = new Map<string, Partial<Record<HomeShelfTrendWindow, HomeShelfTrendStatsRow>>>();
  for (const row of rows) {
    if (!row.post_id || !isTrendWindow(row.window_key)) continue;
    const windows = windowsByPost.get(row.post_id) ?? {};
    windows[row.window_key] = row;
    windowsByPost.set(row.post_id, windows);
  }

  const ranked = [...windowsByPost].flatMap(([postId, windows]) => {
    const day = windows['24h'];
    // The week holds the day, so a week row a full read left unread is worth the day at least.
    const week = windows['7d'] ?? day;
    if (!week || count(week, 'report_count') > 0) return [];
    const weekPoints = homeShelfTrendPoints(week);
    if (weekPoints < HOME_SHELF_TREND_MIN_POINTS) return [];
    return [{
      postId,
      points: weekPoints + (day ? homeShelfTrendPoints(day) : 0),
      remixes: count(week, 'remix_complete_count'),
    }];
  });

  ranked.sort((a, b) => (
    b.points - a.points
    || b.remixes - a.remixes
    || (a.postId < b.postId ? -1 : a.postId > b.postId ? 1 : 0)
  ));
  return ranked.slice(0, Math.max(0, limit)).map(({ postId }) => postId);
}
