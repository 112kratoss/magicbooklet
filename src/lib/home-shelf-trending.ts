/**
 * Which public posts lead the "Make this" shelf on Home and the creators' "Start from a post"
 * (owner, 2026-12-21: "same tool should be first , then trending items"): the posts people acted
 * on most in the last seven days, read from the feed's own counts per post (`post_feed_stats`,
 * kept by `refresh_post_feed_stats`), with the last day counted a second time, so a post rising
 * now leads one that peaked a week ago. A finished remix weighs most: each one is a paid run.
 *
 * Pure: the server reads the rows and leaves out a post with a report still waiting in the
 * moderation queue (`home-shelf-server.ts`), and the shelf's own checks (`toHomeShelfCreation`)
 * decide which of the ranked posts can be a card at all. The pins (`home-shelf-lineup.ts`) fill
 * what trending leaves.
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
  not_interested_count: number;
  hide_creator_count: number;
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
  'not_interested_count',
  'hide_creator_count',
].join(',');

/**
 * What each act on a post is worth. A finished remix is a paid run made from the post, so it
 * weighs most, and a purchase of what the post sells comes next; opening its remix, saving it
 * and sharing it are intent; a comment is talk. Turning it down (Not interested, hiding its
 * creator) takes away. An open counts for nothing: it is the cheapest act to repeat.
 */
export const HOME_SHELF_TREND_WEIGHTS = {
  remix_complete_count: 5,
  purchase_count: 4,
  remix_start_count: 2,
  save_count: 2,
  share_count: 2,
  comment_count: 1,
  not_interested_count: -1,
  hide_creator_count: -2,
} as const satisfies Partial<Record<keyof HomeShelfTrendStatsRow, number>>;

/**
 * What makes a post trending at all, any one of them in its week: a finished remix by someone
 * else (the creator's own and their linked accounts' are never counted, `notifyCompletedRemix`)
 * or a purchase of what the post sells, each of which costs the one who makes it credits or
 * tokens; or saves from two accounts (owner, 2026-12-21: "count saves too"). The feed counts an
 * account's first save of a post once, ever, and only one made on a card it served (the save
 * signal's unique index, `feed_events_user_post_signal_unique_idx`, and the stats' delivery
 * rule), and taking a save back does not take it off the week's count. The other acts only rank
 * the posts that qualify: a share, a remix opened or a comment counts again each time the feed
 * serves the post again, so one person repeating them could otherwise put a post on every
 * viewer's shelf.
 */
export const HOME_SHELF_TREND_QUALIFYING_ACTS = {
  remix_complete_count: 1,
  purchase_count: 1,
  save_count: 2,
} as const satisfies Partial<Record<keyof HomeShelfTrendStatsRow, number>>;

/**
 * The read asks only for rows with at least one act worth something: a row with none is worth
 * nothing, and most rows are only views. A PostgREST `or` filter, built from the weights.
 */
export const HOME_SHELF_TREND_ACTIVITY_FILTER = Object.entries(HOME_SHELF_TREND_WEIGHTS)
  .filter(([, weight]) => weight > 0)
  .map(([column]) => `${column}.gt.0`)
  .join(',');

/**
 * The order the read keeps the top of when it has more rows than its limit: the rows with a
 * finished remix, a purchase or saves first, so a post that qualifies keeps its week row until
 * that many rows have one; then by post, the week before the day (a week holds its day, so it
 * never comes after it), so the same rows are always the ones read and the shelf does not
 * change on nothing.
 */
export const HOME_SHELF_TREND_READ_ORDER = [
  { column: 'remix_complete_count', ascending: false },
  { column: 'purchase_count', ascending: false },
  { column: 'save_count', ascending: false },
  { column: 'post_id', ascending: true },
  { column: 'window_key', ascending: false },
] as const;

/** The read's order as PostgREST's `order` parameter carries it. */
export const HOME_SHELF_TREND_READ_ORDER_PARAM = HOME_SHELF_TREND_READ_ORDER
  .map(({ column, ascending }) => `${column}.${ascending ? 'asc' : 'desc'}`)
  .join(',');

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

/** Whether a week holds what makes its post trending. */
export function homeShelfTrendQualifies(week: HomeShelfTrendStatsRow): boolean {
  return Object.entries(HOME_SHELF_TREND_QUALIFYING_ACTS).some(([column, least]) => (
    count(week, column as keyof typeof HOME_SHELF_TREND_QUALIFYING_ACTS) >= least
  ));
}

function isTrendWindow(value: string): value is HomeShelfTrendWindow {
  return (HOME_SHELF_TREND_WINDOWS as readonly string[]).includes(value);
}

/**
 * The trending posts' ids, best first, at most `limit` of them: the week's points with the
 * day's counted again on top. A post whose week does not qualify is left out. Ties go to
 * the post with more finished remixes, then to the lower id, so the same rows always rank the
 * same way.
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
    // The week holds the day, so a week row the read left out is worth the day at least.
    const week = windows['7d'] ?? day;
    if (!week || !homeShelfTrendQualifies(week)) return [];
    return [{
      postId,
      points: homeShelfTrendPoints(week) + (day ? homeShelfTrendPoints(day) : 0),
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
