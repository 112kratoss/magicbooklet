-- refresh_post_feed_engagement_stats reads its 30 days of facts from an index
-- instead of from every page of the table (2026-12-30).
--
-- The refresh read the whole table once an hour, because score_components, which
-- it does not use, is 1.1 kB of each 1.4 kB row. The work itself is a quarter of
-- a second with the pages in memory. A page read once an hour has often left it:
-- it then comes back from disk, where that much paging is most of the refresh's
-- time. Postgres still counts such a page as a cache hit when it was swapped
-- out, so EXPLAIN (BUFFERS) does not show it.
--
-- The index holds the columns the refresh reads, in the order it already looked
-- them up by, so the read never opens the table: about a twentieth of the pages,
-- measured on a copy of production's shape. It replaces
-- feed_delivery_facts_post_ranked_idx, whose key it keeps, so every lookup by
-- post, the foreign key's included, is served as before. An outcome written to
-- a fact now touches this index as well: few beside the inserts, and half of
-- them already rewrote every index entry.
--
-- An index-only read still opens a table page that changed since the last
-- vacuum. At the default 20% that is up to several days of facts, so this table
-- is vacuumed after 2% instead.
--
-- The build reads the table once under a SHARE lock (reads go on, new facts
-- wait: seconds), and gives up after five seconds if it cannot get the lock, as
-- does the drop, which waits for reads to end. Both steps can run again after a
-- release that gave up. A plain SET, reset at the end: see 20261104135153.
SET lock_timeout = '5s';

CREATE INDEX IF NOT EXISTS feed_delivery_facts_post_window_idx
  ON public.feed_delivery_facts (post_id, ranked_at DESC)
  INCLUDE (
    delivery_id,
    served_at,
    rendered_at,
    media_progress_max,
    media_duration_ms,
    dwell_ms_max,
    saved_at,
    remix_started_at,
    resource_opened_at,
    purchased_at,
    commented_at,
    quick_skipped_at,
    is_exploration
  );

DROP INDEX IF EXISTS public.feed_delivery_facts_post_ranked_idx;

ALTER TABLE public.feed_delivery_facts SET (
  autovacuum_vacuum_scale_factor = 0.02,
  autovacuum_vacuum_insert_scale_factor = 0.02
);

RESET lock_timeout;

COMMENT ON INDEX public.feed_delivery_facts_post_window_idx IS
  'Every column refresh_post_feed_engagement_stats reads, by post and time, so its hourly read of 30 days never opens the table. A column that refresh starts to read belongs here too.';
