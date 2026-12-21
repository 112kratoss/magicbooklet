import { describe, expect, it } from 'vitest';

import {
  HOME_SHELF_TREND_ACTIVITY_FILTER,
  HOME_SHELF_TREND_READ_ORDER_PARAM,
  homeShelfTrendPoints,
  homeShelfTrendQualifies,
  rankHomeShelfTrendingPosts,
  type HomeShelfTrendStatsRow,
} from '@/lib/home-shelf-trending';

/**
 * Which posts lead the "Make this" shelf and "Start from a post" (owner, 2026-12-21: "same tool
 * should be first , then trending items", then "count saves too"): a post someone else remixed or
 * bought from this week, or two accounts saved, ranked by the week's acts with the last day counted
 * again, a finished remix worth most.
 */

function row(postId: string, windowKey: '24h' | '7d' | '30d', counts: Partial<HomeShelfTrendStatsRow> = {}): HomeShelfTrendStatsRow {
  return {
    post_id: postId,
    window_key: windowKey,
    remix_complete_count: 0,
    purchase_count: 0,
    remix_start_count: 0,
    save_count: 0,
    share_count: 0,
    comment_count: 0,
    not_interested_count: 0,
    hide_creator_count: 0,
    ...counts,
  };
}

describe('homeShelfTrendPoints', () => {
  it('weighs a finished remix most, and takes away for turning the post down', () => {
    expect(homeShelfTrendPoints(row('a', '7d', { remix_complete_count: 1 }))).toBe(5);
    expect(homeShelfTrendPoints(row('a', '7d', { save_count: 1, share_count: 1, remix_start_count: 1 }))).toBe(6);
    expect(homeShelfTrendPoints(row('a', '7d', { remix_complete_count: 2, not_interested_count: 1, hide_creator_count: 1 }))).toBe(7);
  });

  it('counts nothing for opens, the cheapest act to repeat', () => {
    expect(homeShelfTrendPoints({ ...row('a', '7d'), open_count: 50 } as HomeShelfTrendStatsRow)).toBe(0);
  });

  it('reads a count PostgREST sends as text, and nothing from one that is not a count', () => {
    expect(homeShelfTrendPoints(row('a', '7d', { remix_complete_count: '2' as unknown as number }))).toBe(10);
    expect(homeShelfTrendPoints(row('a', '7d', { save_count: Number.NaN, purchase_count: -3 }))).toBe(0);
  });
});

// The review of PR 1134: a share, a remix opened and a comment count again each time the feed
// serves the post again, so one person repeating them could put a post on every viewer's shelf.
describe('homeShelfTrendQualifies', () => {
  it('takes a finished remix or a purchase, and nothing that can be repeated for free', () => {
    expect(homeShelfTrendQualifies(row('a', '7d', { remix_complete_count: 1 }))).toBe(true);
    expect(homeShelfTrendQualifies(row('a', '7d', { purchase_count: 1 }))).toBe(true);
    expect(homeShelfTrendQualifies(row('a', '7d', { save_count: 1, share_count: 9, remix_start_count: 9, comment_count: 9 }))).toBe(false);
  });

  // Owner, 2026-12-21: "count saves too". An account's save of a post counts once, so one
  // account's save is not enough.
  it('takes saves from two accounts, and not one', () => {
    expect(homeShelfTrendQualifies(row('a', '7d', { save_count: 2 }))).toBe(true);
    expect(homeShelfTrendQualifies(row('a', '7d', { save_count: 1 }))).toBe(false);
  });
});

describe('HOME_SHELF_TREND_ACTIVITY_FILTER', () => {
  it('asks for rows with an act worth something, and not for opens or rows that only turn the post down', () => {
    const columns = HOME_SHELF_TREND_ACTIVITY_FILTER.split(',');
    expect(columns).toContain('remix_complete_count.gt.0');
    expect(columns).toContain('save_count.gt.0');
    expect(columns).not.toContain('open_count.gt.0');
    expect(columns).not.toContain('not_interested_count.gt.0');
  });
});

describe('HOME_SHELF_TREND_READ_ORDER_PARAM', () => {
  // Past its limit the read keeps the top of this order: the rows with a qualifying act, then the
  // rest by post, each post's week ('7d' sorts after '24h' as text) before its day, so the same
  // rows are always the ones read.
  it('keeps the rows with a finished remix, a purchase or saves first, then goes by post, the week before the day', () => {
    expect(HOME_SHELF_TREND_READ_ORDER_PARAM).toBe('remix_complete_count.desc,purchase_count.desc,save_count.desc,post_id.asc,window_key.desc');
  });
});

describe('rankHomeShelfTrendingPosts', () => {
  it('ranks the posts whose week qualifies, and leaves out the rest whatever else they have', () => {
    const ranked = rankHomeShelfTrendingPosts([
      row('shared', '7d', { save_count: 1, share_count: 9, remix_start_count: 9 }),
      row('saved', '7d', { save_count: 2 }),
      row('bought', '7d', { purchase_count: 1, save_count: 1 }),
      row('remixed', '7d', { remix_complete_count: 2 }),
    ], 10);

    expect(ranked).toEqual(['remixed', 'bought', 'saved']);
  });

  it('counts the last day again, so a post rising now leads one that peaked earlier in the week', () => {
    const ranked = rankHomeShelfTrendingPosts([
      row('earlier', '7d', { remix_complete_count: 2 }),
      row('earlier', '24h'),
      row('rising', '7d', { remix_complete_count: 2 }),
      row('rising', '24h', { remix_complete_count: 1 }),
    ], 10);

    expect(ranked).toEqual(['rising', 'earlier']);
  });

  it('ranks the posts that qualify by every act, the free ones included', () => {
    const ranked = rankHomeShelfTrendingPosts([
      row('remixed', '7d', { remix_complete_count: 1 }),
      row('remixed-and-saved', '7d', { remix_complete_count: 1, save_count: 3 }),
    ], 10);

    expect(ranked).toEqual(['remixed-and-saved', 'remixed']);
  });

  it('takes the day as the week where the read left the week row out', () => {
    expect(rankHomeShelfTrendingPosts([row('cut', '24h', { remix_complete_count: 1 })], 10)).toEqual(['cut']);
  });

  it('breaks a tie by finished remixes, then by id, and keeps the limit', () => {
    const ranked = rankHomeShelfTrendingPosts([
      row('b-bought', '7d', { purchase_count: 1, save_count: 3 }),
      row('c-remix', '7d', { remix_complete_count: 2 }),
      row('a-remix', '7d', { remix_complete_count: 2 }),
    ], 2);

    expect(ranked).toEqual(['a-remix', 'c-remix']);
  });

  it('reads only the day and the week', () => {
    expect(rankHomeShelfTrendingPosts([row('month', '30d', { remix_complete_count: 9 })], 10)).toEqual([]);
  });
});
