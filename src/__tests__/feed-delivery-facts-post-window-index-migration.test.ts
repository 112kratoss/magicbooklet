import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const MIGRATIONS = path.join(process.cwd(), 'supabase/migrations');
const fileNamed = (suffix: string) => {
  const matches = readdirSync(MIGRATIONS).filter((name) => name.endsWith(suffix));
  expect(matches).toHaveLength(1);
  return readFileSync(path.join(MIGRATIONS, matches[0]), 'utf8');
};
/** Drops `--` comments and folds whitespace. */
const code = (text: string) => text.replace(/--[^\n]*/g, '').replace(/\s+/g, ' ').trim();

/**
 * pgTAP (feed_delivery_facts_post_window_index.test.sql) pins that the hourly
 * engagement refresh is answered from the index alone. This pins the shape: one
 * index in place of another, behind a lock timeout, and nothing that rewrites
 * the table or touches the function that reads it.
 */
describe('the delivery facts post window index migration', () => {
  const sql = code(fileNamed('_feed_delivery_facts_post_window_index.sql'));

  it('carries every column the engagement refresh reads', () => {
    const index = /CREATE INDEX IF NOT EXISTS feed_delivery_facts_post_window_idx ON public\.feed_delivery_facts \(post_id, ranked_at DESC\) INCLUDE \(([^)]*)\)/.exec(sql);
    const covered = new Set(['post_id', 'ranked_at', ...index![1].split(',').map((column) => column.trim())]);

    const refresh = code(fileNamed('_post_feed_engagement_stats_refresh_incremental.sql'));
    const windowFacts = /window_facts AS MATERIALIZED \((.*?)\), windows\(/.exec(refresh)![1];
    const read = new Set([...windowFacts.matchAll(/facts\.([a-z_]+)/g)].map((match) => match[1]));

    expect(read.size).toBe(15);
    expect([...read].filter((column) => !covered.has(column))).toEqual([]);
  });

  it('builds the new index before it drops the one it replaces, waiting at most five seconds for a lock', () => {
    const steps = [
      "SET lock_timeout = '5s';",
      'CREATE INDEX IF NOT EXISTS feed_delivery_facts_post_window_idx',
      'DROP INDEX IF EXISTS public.feed_delivery_facts_post_ranked_idx;',
      'RESET lock_timeout;',
    ].map((step) => sql.indexOf(step));
    expect(steps.every((at) => at >= 0)).toBe(true);
    expect(steps).toEqual([...steps].sort((a, b) => a - b));
    // SET LOCAL is a no-op where a file is not run in a transaction block.
    expect(sql).not.toContain('SET LOCAL');
  });

  it('changes no function, grant or column', () => {
    expect(sql).not.toMatch(/CREATE (OR REPLACE )?FUNCTION|\bGRANT\b|\bREVOKE\b|(ADD|DROP|ALTER) COLUMN|CONCURRENTLY/i);
  });
});
