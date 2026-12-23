-- Count a used upload waiting for its reclaim at its real size.
--
-- The daily reclaim moves an expired upload to 'reclaiming' on its first pass
-- and releases it on the next day's second pass. The admission charge counted
-- a used upload at its exact size only while it was finalized, consuming or
-- consumed, so the first pass put every used upload back at its whole
-- reservation (250 MB for an agent upload) for a day. Four used agent uploads
-- then refused every new upload with UPLOAD_BYTES_LIMIT until the next night.
--
-- An upload in 'reclaiming' or 'deleted' whose finalization completed meets
-- the same proof the charge already relies on for a consumed upload, so it now
-- counts the same:
--   * actual_bytes, the Storage id and version, and finalized_at are immutable
--     once written (enforce_upload_byte_reservation_lifecycle);
--   * finalization measures the object only after claiming 'finalizing', the
--     transition that tombstones the path, and entering 'reclaiming' or
--     'deleted' tombstones it as well;
--   * tombstones are never removed, and guard_upload_storage_object_write
--     refuses every insert or update of a Storage object at a tombstoned path,
--     so nothing there can grow past the measured size;
--   * neither state leads back to one that can issue an upload URL, and
--     reserve_upload_bytes_v2 refuses a tombstoned path.
-- An upload without a completed finalization (issued and never sent, or
-- measured and refused) has no trusted size and keeps its whole reservation.
-- Finalization records a size only when it fits the reservation, so every row
-- this changes is charged less, never more.

CREATE OR REPLACE FUNCTION public.upload_byte_reservation_charge(
  p_reservation public.upload_byte_reservations
)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE
    WHEN (p_reservation).released_at IS NOT NULL THEN 0::bigint
    WHEN (p_reservation).actual_bytes IS NOT NULL
      AND (p_reservation).actual_storage_id IS NOT NULL
      AND (p_reservation).actual_storage_version IS NOT NULL
      AND (
        (p_reservation).finalization_status IN ('finalized', 'consuming', 'consumed')
        OR (
          (p_reservation).finalization_status IN ('reclaiming', 'deleted')
          AND (p_reservation).finalized_at IS NOT NULL
        )
      )
      AND EXISTS (
        SELECT 1
        FROM public.upload_path_tombstones AS tombstone
        WHERE tombstone.bucket_id = (p_reservation).bucket_id
          AND tombstone.storage_path = (p_reservation).storage_path
      )
      THEN (p_reservation).actual_bytes
    ELSE (p_reservation).reserved_bytes
  END;
$$;

REVOKE ALL ON FUNCTION public.upload_byte_reservation_charge(
  public.upload_byte_reservations
) FROM PUBLIC, anon, authenticated, service_role;

-- The maintained counters still hold the old charge for uploads already
-- waiting, and the sync trigger subtracts the new charge when they change, so
-- recalculate both counters before this commits. (A runner that committed the
-- function on its own first would leave the counters over-counting until this
-- block ran, never under-counting: no row's new charge is above its old one.)
--
-- The repair locks the reservations and then rewrites the counters, while a
-- live reservation holds its counter rows before it inserts: take every lock
-- first without waiting while holding one, so this migration cannot deadlock
-- with a live upload (rolling a failed attempt's block back releases whatever
-- it had locked). Writers then wait for the commit, so none writes between the
-- recalculation and the new charge taking effect.
DO $rebaseline_upload_admission_counters$
DECLARE
  v_attempt integer := 0;
BEGIN
  LOOP
    BEGIN
      LOCK TABLE public.upload_byte_reservations IN SHARE ROW EXCLUSIVE MODE NOWAIT;
      LOCK TABLE public.upload_byte_user_counters, public.upload_byte_global_counters
        IN EXCLUSIVE MODE NOWAIT;
      EXIT;
    EXCEPTION WHEN lock_not_available THEN
      v_attempt := v_attempt + 1;
      IF v_attempt >= 600 THEN
        RAISE;
      END IF;
      PERFORM pg_sleep(0.05);
    END;
  END LOOP;

  PERFORM public.reconcile_upload_byte_admission_counters(true);
END;
$rebaseline_upload_admission_counters$;
