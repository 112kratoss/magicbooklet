-- feed_delivery_facts_post_window_idx: refresh_post_feed_engagement_stats reads
-- its 30 days of facts from the index alone, never the table. The read below is
-- the function's own window_facts step; the last check fails if that step gains
-- a column this test, and so the index, does not have.

begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(7);

create function pg_temp.plan_of(p_sql text)
returns text
language plpgsql
as $$
declare
  v_line record;
  v_plan text := '';
begin
  for v_line in execute 'explain (costs off) ' || p_sql loop
    v_plan := v_plan || v_line."QUERY PLAN" || E'\n';
  end loop;
  return v_plan;
end;
$$;

select is(
  (select pg_catalog.pg_get_indexdef(index_class.oid)
   from pg_catalog.pg_class as index_class
   where index_class.relname = 'feed_delivery_facts_post_window_idx'
     and index_class.relnamespace = 'public'::regnamespace),
  'CREATE INDEX feed_delivery_facts_post_window_idx ON public.feed_delivery_facts USING btree (post_id, ranked_at DESC) INCLUDE (delivery_id, served_at, rendered_at, media_progress_max, media_duration_ms, dwell_ms_max, saved_at, remix_started_at, resource_opened_at, purchased_at, commented_at, quick_skipped_at, is_exploration)',
  'the index is keyed by post and time and carries every column the refresh reads'
);
select ok(to_regclass('public.feed_delivery_facts_post_ranked_idx') is null,
  'it replaces the index that had the same key and none of the columns');
select ok(
  (select reloptions @> array['autovacuum_vacuum_scale_factor=0.02', 'autovacuum_vacuum_insert_scale_factor=0.02']
   from pg_catalog.pg_class where oid = 'public.feed_delivery_facts'::regclass),
  'the table is vacuumed after 2% of it changed, so an index-only read stays index-only'
);

-- Asked not to scan the table, the planner can answer the refresh's read from
-- the index without opening the table. (Whether it does is a cost decision it
-- makes against the table's real size; this pins that it can.)
set local enable_seqscan = off;
set local enable_bitmapscan = off;
select ok(
  pg_temp.plan_of($q$
    select facts.post_id, facts.delivery_id, facts.ranked_at, facts.served_at, facts.rendered_at,
      facts.media_progress_max, facts.media_duration_ms, facts.dwell_ms_max, facts.saved_at,
      facts.remix_started_at, facts.resource_opened_at, facts.purchased_at, facts.commented_at,
      facts.quick_skipped_at, facts.is_exploration
    from public.feed_delivery_facts as facts
    where facts.post_id = any(array['5d000000-0000-4000-8000-000000000001', '5d000000-0000-4000-8000-000000000002']::uuid[])
      and facts.ranked_at >= now() - interval '30 days'
      and facts.ranked_at <= now()
  $q$) like '%Index Only Scan using feed_delivery_facts_post_window_idx%',
  'the refresh''s read of a window is an index-only scan'
);
select ok(
  pg_temp.plan_of($q$
    select 1 from public.feed_delivery_facts where post_id = '5d000000-0000-4000-8000-000000000001'
  $q$) like '%feed_delivery_facts_post_window_idx%',
  'a lookup by post alone, as deleting a post makes, uses it too'
);
reset enable_seqscan;
reset enable_bitmapscan;

-- The columns named in the live function's window_facts step, against the index's.
-- Counted first: a step this no longer finds would lack no column either.
create temporary table refresh_columns on commit drop as
select distinct read_column[1] as name
from pg_catalog.pg_proc as proc
cross join lateral regexp_matches(
  substring(proc.prosrc from 'window_facts AS MATERIALIZED \((.*?)\n  \),'), 'facts\.([a-z_]+)', 'g'
) as read_column
where proc.oid = 'public.refresh_post_feed_engagement_stats(timestamptz,integer)'::regprocedure;

select is((select count(*)::integer from refresh_columns), 15,
  'the refresh''s read of the facts is found, with its fifteen columns');
select is_empty(
  $$
  select name from refresh_columns
  except
  select attribute.attname::text
  from pg_catalog.pg_attribute as attribute
  where attribute.attrelid = 'public.feed_delivery_facts_post_window_idx'::regclass
  $$,
  'the refresh reads no column the index lacks'
);

select * from finish();
rollback;
