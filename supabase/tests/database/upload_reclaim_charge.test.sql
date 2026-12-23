-- An upload waiting for the reclaim's second pass counts at its real size.
--
-- The daily reclaim moves expired uploads, used ones included, to 'reclaiming'
-- on its first pass and releases them on the next day's second pass. A used
-- upload's size is known and its path is closed for good, so the wait must not
-- charge it its whole reservation again: four used agent uploads (250 MB
-- reservations each) would otherwise refuse a fifth until the next night.
begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select no_plan();

insert into auth.users (
  id, email, aud, role, raw_app_meta_data, raw_user_meta_data, created_at
) values
  ('e3000000-0000-4000-8000-000000000001', 'upload-reclaim-used@example.invalid',
   'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, now() - interval '30 days'),
  ('e3000000-0000-4000-8000-000000000002', 'upload-reclaim-unfinished@example.invalid',
   'authenticated', 'authenticated', '{}'::jsonb, '{}'::jsonb, now() - interval '30 days');

-- Four uploads the creator staged and used: finalized at 400 KB, consumed, and
-- expired since. Finalization tombstoned each path; the tombstones go in first
-- because these rows are inserted already consumed.
insert into public.upload_path_tombstones (
  bucket_id, storage_path, upload_id, owner_user_id, reason
)
select 'uploads',
       'e3000000-0000-4000-8000-000000000001/used-' || n || '.png',
       ('f3000000-0000-4000-8000-00000000000' || n)::uuid,
       'e3000000-0000-4000-8000-000000000001',
       'lifecycle_finalizing'
from generate_series(1, 4) as n;

insert into public.upload_byte_reservations (
  id, user_id, bucket_id, storage_path, declared_bytes, reserved_bytes,
  expected_content_type, created_at, issued_at, expires_at,
  actual_bytes, actual_content_type, actual_storage_id, actual_storage_version,
  finalization_status, finalized_at, consumed_at, consumption_disposition,
  status_updated_at, legacy_compatibility_mode
)
select ('f3000000-0000-4000-8000-00000000000' || n)::uuid,
       'e3000000-0000-4000-8000-000000000001',
       'uploads',
       'e3000000-0000-4000-8000-000000000001/used-' || n || '.png',
       400000, 262144000, 'image/png',
       now() - interval '3 hours', now() - interval '3 hours', now() - interval '2 hours',
       400000, 'image/png', ('a3000000-0000-4000-8000-00000000000' || n)::uuid, 'v1',
       'consumed', now() - interval '170 minutes', now() - interval '160 minutes', 'delete',
       now() - interval '160 minutes', false
from generate_series(1, 4) as n;

select is(
  (select outstanding_bytes from public.upload_byte_user_counters
   where user_id = 'e3000000-0000-4000-8000-000000000001'),
  1600000::bigint,
  'used uploads count at their real size'
);

-- The reclaim's first pass, as the worker writes it: consumed -> reclaiming
-- with a fresh quiescence gate.
select lives_ok(
  $$update public.upload_byte_reservations
    set finalization_status = 'reclaiming',
        reclaim_not_before = now() + interval '15 minutes',
        status_updated_at = now()
    where user_id = 'e3000000-0000-4000-8000-000000000001'$$,
  'the first reclaim pass claims the expired used uploads'
);
select is(
  (select outstanding_bytes from public.upload_byte_user_counters
   where user_id = 'e3000000-0000-4000-8000-000000000001'),
  1600000::bigint,
  'used uploads waiting for the second pass still count at their real size'
);
select is(
  public.reserve_upload_bytes_v2(
    'f3000000-0000-4000-8000-000000000005',
    'e3000000-0000-4000-8000-000000000001',
    'uploads', 'e3000000-0000-4000-8000-000000000001/next.png',
    1, 262144000, 'image/png', 1073741824, 107374182400, 3600
  ) ->> 'reason',
  'reserved',
  'a creator whose used uploads await the second pass can start a new upload'
);
select throws_ok(
  $$insert into storage.objects (id, bucket_id, name, version, metadata, created_at)
    values ('a3000000-0000-4000-8000-000000000099', 'uploads',
      'e3000000-0000-4000-8000-000000000001/used-1.png', 'v2',
      '{"size":262144000,"mimetype":"image/png"}'::jsonb, now())$$,
  '42501', 'Upload path has been permanently revoked',
  'no bigger object can be written at a waiting upload''s path'
);

select lives_ok(
  $$update public.upload_byte_reservations
    set finalization_status = 'deleted', status_updated_at = now()
    where id = 'f3000000-0000-4000-8000-000000000004'$$,
  'a waiting used upload can be marked deleted before its release'
);
select is(
  (select outstanding_bytes from public.upload_byte_user_counters
   where user_id = 'e3000000-0000-4000-8000-000000000001'),
  (4 * 400000 + 262144000)::bigint,
  'a deleted used upload that is not yet released counts at its real size'
);

-- A used upload whose gate has passed: the second pass releases it once
-- Storage no longer holds the object, freeing exactly what it was charged.
insert into public.upload_path_tombstones (
  bucket_id, storage_path, upload_id, owner_user_id, reason
) values (
  'uploads', 'e3000000-0000-4000-8000-000000000001/waited.png',
  'f3000000-0000-4000-8000-000000000006',
  'e3000000-0000-4000-8000-000000000001', 'lifecycle_reclaiming'
);
insert into public.upload_byte_reservations (
  id, user_id, bucket_id, storage_path, declared_bytes, reserved_bytes,
  expected_content_type, created_at, issued_at, expires_at,
  actual_bytes, actual_content_type, actual_storage_id, actual_storage_version,
  finalization_status, finalized_at, consumed_at, consumption_disposition,
  status_updated_at, reclaim_not_before, legacy_compatibility_mode
) values (
  'f3000000-0000-4000-8000-000000000006',
  'e3000000-0000-4000-8000-000000000001',
  'uploads', 'e3000000-0000-4000-8000-000000000001/waited.png',
  400000, 262144000, 'image/png',
  now() - interval '2 days', now() - interval '2 days', now() - interval '47 hours',
  400000, 'image/png', 'a3000000-0000-4000-8000-000000000006', 'v1',
  'reclaiming', now() - interval '2 days', now() - interval '2 days', 'delete',
  now() - interval '1 day', now() - interval '23 hours', false
);
select is(
  (select outstanding_bytes from public.upload_byte_user_counters
   where user_id = 'e3000000-0000-4000-8000-000000000001'),
  (5 * 400000 + 262144000)::bigint,
  'a used upload past its gate counts at its real size until it is released'
);
select lives_ok(
  $$update public.upload_byte_reservations
    set finalization_status = 'deleted', released_at = now(), status_updated_at = now()
    where id = 'f3000000-0000-4000-8000-000000000006'$$,
  'the second pass releases a used upload Storage no longer holds'
);
select is(
  (select outstanding_bytes from public.upload_byte_user_counters
   where user_id = 'e3000000-0000-4000-8000-000000000001'),
  (4 * 400000 + 262144000)::bigint,
  'releasing a used upload frees exactly the real size it was charged'
);

-- Uploads without a completed finalization have no trusted size and keep
-- their whole reservation while they wait: one issued and never sent, and one
-- whose stored file did not match its intent (finalization measured it,
-- deleted it and never completed).
insert into public.upload_byte_reservations (
  id, user_id, bucket_id, storage_path, declared_bytes, reserved_bytes,
  expected_content_type, created_at, issued_at, expires_at,
  finalization_status, status_updated_at, legacy_compatibility_mode
) values (
  'f3000000-0000-4000-8000-000000000011',
  'e3000000-0000-4000-8000-000000000002',
  'uploads', 'e3000000-0000-4000-8000-000000000002/never-sent.png',
  400000, 262144000, 'image/png',
  now() - interval '3 hours', now() - interval '3 hours', now() - interval '2 hours',
  'issued', now() - interval '3 hours', false
);
insert into public.upload_path_tombstones (
  bucket_id, storage_path, upload_id, owner_user_id, reason
) values (
  'uploads', 'e3000000-0000-4000-8000-000000000002/mismatched.png',
  'f3000000-0000-4000-8000-000000000012',
  'e3000000-0000-4000-8000-000000000002', 'lifecycle_finalizing'
);
insert into public.upload_byte_reservations (
  id, user_id, bucket_id, storage_path, declared_bytes, reserved_bytes,
  expected_content_type, created_at, issued_at, expires_at,
  actual_bytes, actual_content_type, actual_storage_id, actual_storage_version,
  finalization_status, status_updated_at, legacy_compatibility_mode
) values (
  'f3000000-0000-4000-8000-000000000012',
  'e3000000-0000-4000-8000-000000000002',
  'uploads', 'e3000000-0000-4000-8000-000000000002/mismatched.png',
  400000, 262144000, 'image/png',
  now() - interval '3 hours', now() - interval '3 hours', now() - interval '2 hours',
  1, 'image/png', 'a3000000-0000-4000-8000-000000000012', 'v1',
  'deleted', now() - interval '150 minutes', false
);
select lives_ok(
  $$update public.upload_byte_reservations
    set finalization_status = 'reclaiming',
        reclaim_not_before = now() + interval '15 minutes',
        status_updated_at = now()
    where user_id = 'e3000000-0000-4000-8000-000000000002'$$,
  'the first reclaim pass claims the unfinished uploads'
);
select is(
  (select outstanding_bytes from public.upload_byte_user_counters
   where user_id = 'e3000000-0000-4000-8000-000000000002'),
  (2 * 262144000)::bigint,
  'unfinished uploads keep their whole reservation while they wait'
);
select is(
  (select count(*) from public.upload_path_tombstones
   where bucket_id = 'uploads'
     and storage_path = 'e3000000-0000-4000-8000-000000000002/never-sent.png'),
  1::bigint,
  'the first pass closes an unfinished upload''s path as well'
);

select is(
  public.reconcile_upload_byte_admission_counters(false) ->> 'status',
  'ok',
  'the maintained counters agree with the reservations under the real-size rule'
);

-- Counters written before this rule charged waiting used uploads their whole
-- reservation. The repair the migration runs recalculates them.
update public.upload_byte_user_counters
set outstanding_bytes = outstanding_bytes + 3 * (262144000 - 400000)
where user_id = 'e3000000-0000-4000-8000-000000000001';
update public.upload_byte_global_counters
set outstanding_bytes = outstanding_bytes + 3 * (262144000 - 400000)
where singleton = true;
select is(
  public.reconcile_upload_byte_admission_counters(false) ->> 'status',
  'drift',
  'counters still charging waiting used uploads in full read as drift'
);
select is(
  public.reconcile_upload_byte_admission_counters(true) ->> 'repaired',
  'true',
  'the repair recalculates the counters'
);
select is(
  (select outstanding_bytes from public.upload_byte_user_counters
   where user_id = 'e3000000-0000-4000-8000-000000000001'),
  (4 * 400000 + 262144000)::bigint,
  'after the repair waiting used uploads count at their real size'
);
select is(
  public.reconcile_upload_byte_admission_counters(false) ->> 'status',
  'ok',
  'the repaired counters agree with the reservations'
);

select * from finish();
rollback;
