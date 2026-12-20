import { describe, expect, it } from 'vitest';

import {
  HOME_SHELF_TREND_ACTIVITY_FILTER,
  HOME_SHELF_TREND_MIN_POINTS,
  homeShelfTrendPoints,
  rankHomeShelfTrendingPosts,
  type HomeShelfTrendStatsRow,
} from '@/lib/home-shelf-trending';

/**
 * Which posts lead the "Make this" shelf and "Start from a post" (owner, 2026-12-21: "same tool
 * should be first , then trending items"): the week's acts on a post, the last day counted again,
 * a finished remix worth most.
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
    open_count: 0,
    not_interested_count: 0,
    hide_creator_count: 0,
    report_count: 0,
    ...counts,
  };
}

describe('homeShelfTrendPoints', () => {
  it('weighs a finished remix most, and takes away for turning the post down', () => {
    expect(homeShelfTrendPoints(row('a', '7d', { remix_complete_count: 1 }))).toBe(5);
    expect(homeShelfTrendPoints(row('a', '7d', { save_count: 1, share_count: 1, remix_start_count: 1 }))).toBe(6);
    expect(homeShelfTrendPoints(row('a', '7d', { open_count: 10 }))).toBeCloseTo(2);
    expect(homeShelfTrendPoints(row('a', '7d', { remix_complete_count: 2, not_interested_count: 1, hide_creator_count: 1 }))).toBe(7);
  });

  it('reads a count PostgREST sends as text, and nothing from one that is not a count', () => {
    expect(homeShelfTrendPoints(row('a', '7d', { remix_complete_count: '2' as unknown as number }))).toBe(10);
    expect(homeShelfTrendPoints(row('a', '7d', { save_count: Number.NaN, purchase_count: -3 }))).toBe(0);
  });
});

describe('HOME_SHELF_TREND_ACTIVITY_FILTER', () => {
  it('asks for rows with an act worth something, and not for rows that only turn the post down', () => {
    const columns = HOME_SHELF_TREND_ACTIVITY_FILTER.split(',');
    expect(columns).toContain('remix_complete_count.gt.0');
    expect(columns).toContain('open_count.gt.0');
    expect(columns).not.toContain('not_interested_count.gt.0');
    expect(columns).not.toContain('report_count.gt.0');
  });
});

describe('rankHomeShelfTrendingPosts', () => {
  it('ranks by the week, leaving out a post whose week is worth less than the floor', () => {
    const ranked = rankHomeShelfTrendingPosts([
      row('saved', '7d', { save_count: 3 }),
      row('remixed', '7d', { remix_complete_count: 2 }),
      row('glanced', '7d', { open_count: 5, save_count: 1 }),
    ], 10);

    expect(ranked).toEqual(['remixed', 'saved']);
    expect(homeShelfTrendPoints(row('glanced', '7d', { open_count: 5, save_count: 1 }))).toBeLessThan(HOME_SHELF_TREND_MIN_POINTS);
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

  it('never lets the day alone lift a post over the floor', () => {
    // Four points in the week, all of them today: eight with the day counted again, but the
    // week's four are below the floor.
    expect(rankHomeShelfTrendingPosts([
      row('today', '7d', { save_count: 2 }),
      row('today', '24h', { save_count: 2 }),
    ], 10)).toEqual([]);
  });

  it('takes the day as the week where a full read left the week row unread', () => {
    expect(rankHomeShelfTrendingPosts([row('cut', '24h', { remix_complete_count: 1 })], 10)).toEqual(['cut']);
  });

  it('leaves out a post reported in the week, whatever else it has', () => {
    expect(rankHomeShelfTrendingPosts([
      row('reported', '7d', { remix_complete_count: 9, report_count: 1 }),
      row('fine', '7d', { remix_complete_count: 1 }),
    ], 10)).toEqual(['fine']);
  });

  it('breaks a tie by finished remixes, then by id, and keeps the limit', () => {
    const ranked = rankHomeShelfTrendingPosts([
      row('b-saves', '7d', { save_count: 5 }),
      row('c-remix', '7d', { remix_complete_count: 2 }),
      row('a-remix', '7d', { remix_complete_count: 2 }),
    ], 2);

    expect(ranked).toEqual(['a-remix', 'c-remix']);
  });

  it('reads only the day and the week', () => {
    expect(rankHomeShelfTrendingPosts([row('month', '30d', { remix_complete_count: 9 })], 10)).toEqual([]);
  });
});
