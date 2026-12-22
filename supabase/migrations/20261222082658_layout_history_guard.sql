-- A creator's own history survives an agent at work, and two races close. Follows
-- 20261221204218_layout_projects.sql, whose tables, signatures and answers all stand.
--
-- 1. What the pruning keeps. An agent's or the assistant's saves count towards a layout's 50
--    revisions and its bytes as the creator's do, so an agent that edited for an hour pushed out
--    every revision the creator had made. Now each of the three prunings (a layout's by count, a
--    layout's by bytes, the account's by bytes) keeps, for every layout, two revisions whatever the
--    limits say: the newest of all, and the newest whose actor is 'user'. Often they are one row.
--
--    Guaranteed from here on (nothing already pruned comes back): while a layout exists, its history
--    holds the document as the creator's own last save, restore or create left it, however many
--    changes agents and the assistant make after it.
--
--    Not guaranteed:
--    - The creator's revisions before that one, which are pruned with everybody's.
--    - A document free of an agent's work. The creator's save made on top of an agent's change is
--      the creator's newest revision, holds that change, and takes the place of the one before it.
--    - Anything of a layout that is deleted, or for a layout the creator never saved: one an agent
--      made and nobody else touched has no revision of theirs.
--
--    The two count towards the limits, first of all, so a layout still has at most 50 revisions.
--    An account can no longer be cut below its documents with up to two revisions each, not one:
--    a write is refused ('budget') when those would not fit. At the server's caps (2.5 MB a
--    document, 100 MB an account) thirteen layouts at the cap, each last changed by somebody else
--    than the creator, are all an account holds, where it held twenty: a fourteenth layout at the
--    cap is refused, one of the creator's own making too.
--
-- 2. Deleting a layout under the account's lock (delete_layout_project). A plain delete locks the
--    layout's row and then its revisions by the cascade, while the account's byte pass, under the
--    account's lock, deletes revisions of any layout: the two could wait on each other, or the pass
--    could count a document that was about to go. The function takes the account's lock first, as a
--    create and a save do. It closes that only for a caller that uses it: the service role keeps
--    its DELETE on the table, which the server deployed before this file still uses.
--
-- 3. A clip whose record goes between the insert and the read. record_layout_export then answered
--    'clip_taken', which said that another layout had the clip when nothing did. It now tries the
--    insert once more, and if that meets the same again it fails with a code of ours (LAY02),
--    which writes nothing and can be sent again. Not as a serialization failure (40001): PostgREST
--    may repeat a call that raises one by itself, for as long as it does, and tell nobody.

-- As before, but for what is kept: of each layout the newest revision and the newest the creator
-- made.
create or replace function public.fit_layout_account_bytes(p_user_id uuid, p_account_bytes bigint)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_docs bigint;
  v_history bigint;
begin
  select coalesce(pg_catalog.sum(doc_bytes::bigint), 0) into v_docs
  from public.layout_projects
  where user_id = p_user_id;

  select coalesce(pg_catalog.sum(doc_bytes::bigint), 0) into v_history
  from public.layout_project_revisions
  where user_id = p_user_id;

  if v_docs + v_history <= p_account_bytes then
    return v_docs + v_history;
  end if;

  -- Counted from what is kept whatever happens (of each layout, the newest revision and the newest
  -- the creator made), then from the most recently written: a revision goes when the count, with
  -- it, passes the budget.
  delete from public.layout_project_revisions r
  using (
    select id,
           kept,
           pg_catalog.sum(doc_bytes::bigint) over (order by kept desc, updated_at desc, id) as bytes
    from (
      select id,
             doc_bytes,
             updated_at,
             doc_version = pg_catalog.max(doc_version) over (partition by project_id)
               or (actor = 'user'
                 and doc_version = pg_catalog.max(doc_version) over (partition by project_id, actor)) as kept
      from public.layout_project_revisions
      where user_id = p_user_id
    ) placed
  ) ranked
  where r.id = ranked.id
    and not ranked.kept
    and v_docs + ranked.bytes > p_account_bytes;

  select coalesce(pg_catalog.sum(doc_bytes::bigint), 0) into v_history
  from public.layout_project_revisions
  where user_id = p_user_id;

  return v_docs + v_history;
end;
$$;

-- As before, but for what the pruning keeps: the newest revision and the newest the creator made,
-- which come first in the count and in the bytes.
create or replace function public.save_layout_project(
  p_user_id uuid,
  p_project_id uuid,
  p_expected_version integer,
  p_title text,
  p_doc jsonb,
  p_summary jsonb,
  p_actor text,
  p_kind text,
  p_coalesce_seconds integer,
  p_keep_revisions integer,
  p_keep_revision_bytes bigint,
  p_account_bytes bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project public.layout_projects%rowtype;
  v_latest public.layout_project_revisions%rowtype;
  v_bytes integer := pg_catalog.octet_length(p_doc::text);
  v_held bigint;
  v_version integer;
  v_now timestamptz := pg_catalog.now();
  v_revision_id uuid;
  v_coalesced boolean := false;
begin
  if p_kind not in ('save', 'restore') then
    raise exception 'save_layout_project: kind must be save or restore';
  end if;
  if p_keep_revisions is null or p_keep_revisions < 1
     or p_keep_revision_bytes is null or p_keep_revision_bytes < 1
     or p_account_bytes is null or p_account_bytes < 1 then
    raise exception 'save_layout_project: positive history limits are required';
  end if;

  if p_user_id is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended('layout_projects:' || p_user_id::text, 0)
    );
  end if;

  select * into v_project
  from public.layout_projects
  where id = p_project_id and user_id = p_user_id
  for update;

  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;

  if p_expected_version is null or v_project.doc_version <> p_expected_version then
    -- A save that landed, whose answer never arrived, sent again: the layout is one version on
    -- and holds exactly what this save carries. It is answered as saved, and nothing is written.
    if p_expected_version is not null
       and v_project.doc_version - 1 = p_expected_version
       and v_project.title = p_title
       and v_project.doc = p_doc
    then
      select id into v_revision_id
      from public.layout_project_revisions
      where project_id = p_project_id
      order by doc_version desc
      limit 1;

      return pg_catalog.jsonb_build_object(
        'status', 'saved',
        'doc_version', v_project.doc_version,
        'updated_at', v_project.updated_at,
        'revision_id', v_revision_id,
        'coalesced', false,
        'replayed', true
      );
    end if;

    return pg_catalog.jsonb_build_object(
      'status', 'conflict',
      'doc_version', v_project.doc_version,
      'updated_at', v_project.updated_at
    );
  end if;

  v_version := v_project.doc_version + 1;

  -- The writes, undone together when the account has no room for them.
  begin
    update public.layout_projects
    set title = p_title,
        doc = p_doc,
        doc_bytes = v_bytes,
        summary = p_summary,
        doc_version = v_version,
        updated_at = v_now
    where id = p_project_id;

    select * into v_latest
    from public.layout_project_revisions
    where project_id = p_project_id
    order by doc_version desc
    limit 1;

    if found
       and p_kind = 'save'
       and v_latest.kind = 'save'
       and v_latest.actor = p_actor
       and coalesce(p_coalesce_seconds, 0) > 0
       and v_latest.created_at > v_now - pg_catalog.make_interval(secs => p_coalesce_seconds)
    then
      update public.layout_project_revisions
      set title = p_title,
          doc = p_doc,
          doc_bytes = v_bytes,
          doc_version = v_version,
          summary = p_summary,
          save_count = save_count + 1,
          updated_at = v_now
      where id = v_latest.id;
      v_revision_id := v_latest.id;
      v_coalesced := true;
    else
      insert into public.layout_project_revisions
        (project_id, user_id, actor, kind, title, doc, doc_bytes, doc_version, summary, created_at, updated_at)
      values
        (p_project_id, p_user_id, p_actor, p_kind, p_title, p_doc, v_bytes, v_version, p_summary, v_now, v_now)
      returning id into v_revision_id;
    end if;

    delete from public.layout_project_revisions r
    using (
      select id,
             kept,
             pg_catalog.row_number() over (order by kept desc, doc_version desc) as place,
             pg_catalog.sum(doc_bytes::bigint) over (order by kept desc, doc_version desc) as bytes
      from (
        select id,
               doc_bytes,
               doc_version,
               doc_version = pg_catalog.max(doc_version) over ()
                 or (actor = 'user'
                   and doc_version = pg_catalog.max(doc_version) over (partition by actor)) as kept
        from public.layout_project_revisions
        where project_id = p_project_id
      ) placed
    ) ranked
    where r.id = ranked.id
      and not ranked.kept
      and (ranked.place > p_keep_revisions or ranked.bytes > p_keep_revision_bytes);

    v_held := public.fit_layout_account_bytes(p_user_id, p_account_bytes);
    if v_held > p_account_bytes then
      raise exception using errcode = 'LAY01', message = 'the account''s layouts are over their byte budget';
    end if;
  exception when sqlstate 'LAY01' then
    return pg_catalog.jsonb_build_object('status', 'budget', 'bytes', v_held, 'limit', p_account_bytes);
  end;

  return pg_catalog.jsonb_build_object(
    'status', 'saved',
    'doc_version', v_version,
    'updated_at', v_now,
    'revision_id', v_revision_id,
    'coalesced', v_coalesced
  );
end;
$$;

-- As before, but for the clip whose record goes between the insert and the read (3 above).
create or replace function public.record_layout_export(
  p_user_id uuid,
  p_project_id uuid,
  p_doc_version integer,
  p_scene_id text,
  p_shot_id text,
  p_duration_s numeric,
  p_fps integer,
  p_aspect text,
  p_width integer,
  p_height integer,
  p_frame_count integer,
  p_clip_path text,
  p_clip_content_type text,
  p_clip_bytes bigint,
  p_first_frame_path text,
  p_last_frame_path text,
  p_keep integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current integer;
  v_export public.layout_exports%rowtype;
begin
  if p_keep is null or p_keep < 1 then
    raise exception 'record_layout_export: a positive limit is required';
  end if;

  select doc_version into v_current
  from public.layout_projects
  where id = p_project_id and user_id = p_user_id
  for share;

  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;

  if p_doc_version is null or p_doc_version < 1 or p_doc_version > v_current then
    return pg_catalog.jsonb_build_object('status', 'version_unknown', 'doc_version', v_current);
  end if;

  for v_attempt in 1..2 loop
    insert into public.layout_exports
      (project_id, user_id, doc_version, scene_id, shot_id, duration_s, fps, aspect, width, height,
       frame_count, clip_path, clip_content_type, clip_bytes, first_frame_path, last_frame_path,
       created_at)
    values
      (p_project_id, p_user_id, p_doc_version, p_scene_id, p_shot_id, p_duration_s, p_fps, p_aspect,
       p_width, p_height, p_frame_count, p_clip_path, p_clip_content_type, p_clip_bytes,
       p_first_frame_path, p_last_frame_path,
       -- The wall clock, not the transaction's: exports recorded in one transaction keep their order.
       pg_catalog.clock_timestamp())
    on conflict (clip_path) do nothing
    returning * into v_export;

    exit when found;

    -- The clip has its record already. Its path is in this account's folder (the table's check),
    -- so the record is this account's own.
    select * into v_export
    from public.layout_exports
    where clip_path = p_clip_path;

    if found then
      if v_export.project_id = p_project_id and v_export.user_id = p_user_id then
        return pg_catalog.jsonb_build_object(
          'status', 'recorded', 'export', pg_catalog.to_jsonb(v_export), 'replayed', true
        );
      end if;
      return pg_catalog.jsonb_build_object('status', 'clip_taken');
    end if;

    -- That record went between the insert and the read (its layout was deleted, or the pruning
    -- below took it), so the clip has none: the insert is tried once more.
    if v_attempt = 2 then
      raise exception using errcode = 'LAY02',
        message = 'record_layout_export: the clip''s record kept changing; try again';
    end if;
  end loop;

  delete from public.layout_exports e
  using (
    select id, pg_catalog.row_number() over (order by created_at desc, id desc) as place
    from public.layout_exports
    where project_id = p_project_id
  ) ranked
  where e.id = ranked.id and ranked.place > p_keep;

  return pg_catalog.jsonb_build_object('status', 'recorded', 'export', pg_catalog.to_jsonb(v_export));
end;
$$;

-- Deletes the account's layout, with its revisions and its exports by the cascade, under the lock
-- a create and a save take (2 above).
create function public.delete_layout_project(p_user_id uuid, p_project_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_user_id is null then
    raise exception 'delete_layout_project: an account is required';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('layout_projects:' || p_user_id::text, 0)
  );

  delete from public.layout_projects
  where id = p_project_id and user_id = p_user_id;

  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;
  return pg_catalog.jsonb_build_object('status', 'deleted');
end;
$$;

-- Stated again for the three that were replaced: the grants are the ones they had.
revoke all on function public.fit_layout_account_bytes(uuid, bigint)
  from public, anon, authenticated, service_role;

revoke all on function public.save_layout_project(uuid, uuid, integer, text, jsonb, jsonb, text, text, integer, integer, bigint, bigint)
  from public, anon, authenticated;
grant execute on function public.save_layout_project(uuid, uuid, integer, text, jsonb, jsonb, text, text, integer, integer, bigint, bigint)
  to service_role;

revoke all on function public.record_layout_export(uuid, uuid, integer, text, text, numeric, integer, text, integer, integer, integer, text, text, bigint, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.record_layout_export(uuid, uuid, integer, text, text, numeric, integer, text, integer, integer, integer, text, text, bigint, text, text, integer)
  to service_role;

revoke all on function public.delete_layout_project(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.delete_layout_project(uuid, uuid)
  to service_role;

comment on table public.layout_project_revisions is
  'The history of a layout: its document after a change and who made it. Written and pruned only by the layout functions; the newest 50 per layout are kept, and always the newest the creator made.';
