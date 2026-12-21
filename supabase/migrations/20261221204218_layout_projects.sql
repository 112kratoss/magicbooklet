-- Layout Studio storage (docs/plans/layout-studio-plan-2026-12-20.md, decision 7): the layouts a
-- creator stages in the 3D studio, their history, and the clips exported from them.
--
-- layout_projects           one row per layout: the document (the vendored engine's project, held
--                           to src/lib/layout-doc-validator.ts), and doc_version, the counter a
--                           save must name so two editors cannot overwrite each other.
-- layout_project_revisions  the document as it stood after a change, with who made it (the
--                           creator, the assistant or an agent). This is undo across sessions and
--                           "restore". The newest 50 of a layout are kept, within a byte budget.
-- layout_exports            which clip was rendered from which shot of which version, so the
--                           video creator can open on it (`layout=<export id>`).
--
-- Reads go through the Data API as the owner: each table has an owner-only SELECT policy and the
-- identity-state restriction every authenticated grant carries. Nothing else is granted to a
-- client role. A write is one of the functions below, run by the service role after the route
-- admitted a registered account (src/lib/route-identity-policy.ts) and the server validated the
-- document: a client that could UPDATE the row itself would skip that validation, and a save is
-- several rows that must change together (the document, its revision, the pruning).
--
-- Revisions are coalesced, or an autosave after every gesture would fill the 50 in minutes. The
-- rule (save_layout_project): a save joins the layout's newest revision, replacing its document,
-- when that revision is a plain save by the same actor and was opened less than p_coalesce_seconds
-- ago. The window is counted from the revision's first save and does not slide, so a long sitting
-- still leaves a row every window. The server passes 300 s for the creator and 0 for the assistant
-- and an agent, whose every change is a row of its own. The row made with the layout and a row
-- made by a restore are never joined, so the starting point and each restored state stay as they
-- were.

-- The foreign keys lock auth.users, which is written all day: wait at most five seconds for it
-- and fail rather than queue every sign-in behind this file. A plain SET, reset at the end, as in
-- 20261122150427: SET LOCAL does nothing where the file is not run inside a transaction block.
set lock_timeout = '5s';

create table public.layout_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The document's own name, kept beside it for the list. One truth: the check below.
  title text not null check (char_length(title) between 1 and 60),
  doc jsonb not null check (jsonb_typeof(doc) = 'object'),
  -- octet_length(doc::text), written by the functions. The server refuses a document over
  -- 4,000,000 bytes of compact JSON; this is the backstop, with room for jsonb's own spacing.
  doc_bytes integer not null check (doc_bytes between 2 and 6000000),
  doc_version integer not null default 1 check (doc_version >= 1),
  -- Counts for the list (scenes, shots, subjects), written by the server from the document.
  summary jsonb not null default '{}'::jsonb
    check (jsonb_typeof(summary) = 'object' and octet_length(summary::text) <= 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint layout_projects_title_is_doc_name check (doc ->> 'name' = title)
);

comment on table public.layout_projects is
  'A creator''s 3D layouts. Read by the owner; written only by create_layout_project and save_layout_project, deleted by the service role.';

-- The creator's list, newest change first; also the index the account's deletion cascades by.
create index layout_projects_user_updated_idx
  on public.layout_projects (user_id, updated_at desc);

create table public.layout_project_revisions (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.layout_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  actor text not null check (actor in ('user', 'assistant', 'agent')),
  -- create: the layout as it was made. save: a change. restore: an older revision put back.
  kind text not null check (kind in ('create', 'save', 'restore')),
  title text not null check (char_length(title) between 1 and 60),
  doc jsonb not null check (jsonb_typeof(doc) = 'object'),
  doc_bytes integer not null check (doc_bytes between 2 and 6000000),
  -- The layout's doc_version once this revision's latest save was written.
  doc_version integer not null check (doc_version >= 1),
  summary jsonb not null default '{}'::jsonb
    check (jsonb_typeof(summary) = 'object' and octet_length(summary::text) <= 400),
  -- How many saves this row holds: 1, or more where saves were coalesced into it.
  save_count integer not null default 1 check (save_count >= 1),
  -- When the revision was opened, and when its latest save joined it.
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint layout_project_revisions_version_key unique (project_id, doc_version)
);

comment on table public.layout_project_revisions is
  'The history of a layout: its document after a change and who made it. Written and pruned only by the layout functions; the newest 50 per layout are kept.';

create index layout_project_revisions_user_idx
  on public.layout_project_revisions (user_id);

create table public.layout_exports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.layout_projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The layout's doc_version the clip was rendered from.
  doc_version integer not null check (doc_version >= 1),
  scene_id text not null check (scene_id ~ '^[a-z][a-z0-9_-]{0,31}$'),
  shot_id text not null check (shot_id ~ '^[a-z][a-z0-9_-]{0,31}$'),
  duration_s numeric(6, 3) not null check (duration_s between 0.5 and 60),
  fps smallint not null check (fps in (24, 25, 30)),
  aspect text not null check (aspect in ('16:9', '9:16', '2.39:1', '4:3', '1:1')),
  width integer not null check (width between 16 and 4096),
  height integer not null check (height between 16 and 4096),
  frame_count integer not null check (frame_count between 1 and 1801),
  -- The clip and its first and last frames: staged uploads of the owner's, as `uploads/<user id>/…`.
  -- They are ordinary uploads under the reclaim rules, so a row can outlive its files.
  clip_path text not null check (char_length(clip_path) between 3 and 1024),
  clip_content_type text not null check (clip_content_type in ('video/mp4', 'video/webm')),
  clip_bytes bigint not null check (clip_bytes between 1 and 262144000),
  first_frame_path text check (first_frame_path is null or char_length(first_frame_path) between 3 and 1024),
  last_frame_path text check (last_frame_path is null or char_length(last_frame_path) between 3 and 1024),
  created_at timestamptz not null default now()
);

comment on table public.layout_exports is
  'Clips exported from a layout: the shot, the document version and the staged upload. Written only by record_layout_export; the newest 20 per layout are kept.';

create index layout_exports_project_created_idx
  on public.layout_exports (project_id, created_at desc);
create index layout_exports_user_idx
  on public.layout_exports (user_id);

alter table public.layout_projects enable row level security;
alter table public.layout_project_revisions enable row level security;
alter table public.layout_exports enable row level security;

create policy layout_projects_owner_read
  on public.layout_projects
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy layout_project_revisions_owner_read
  on public.layout_project_revisions
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy layout_exports_owner_read
  on public.layout_exports
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- Every table the authenticated role may touch carries this (identity_state_deletion.test.sql
-- holds the invariant): an account being deleted or merged away sees nothing through a token it
-- still holds.
create policy authenticated_identity_active
  on public.layout_projects
  as restrictive
  for all
  to authenticated
  using ((select public.current_identity_is_active()))
  with check ((select public.current_identity_is_active()));

create policy authenticated_identity_active
  on public.layout_project_revisions
  as restrictive
  for all
  to authenticated
  using ((select public.current_identity_is_active()))
  with check ((select public.current_identity_is_active()));

create policy authenticated_identity_active
  on public.layout_exports
  as restrictive
  for all
  to authenticated
  using ((select public.current_identity_is_active()))
  with check ((select public.current_identity_is_active()));

-- A new table is born with the full service_role grant set. Here the service role reads, and
-- deletes a layout (its revisions and exports go with it); every other write is a function.
revoke all on public.layout_projects from public, anon, authenticated, service_role;
revoke all on public.layout_project_revisions from public, anon, authenticated, service_role;
revoke all on public.layout_exports from public, anon, authenticated, service_role;
grant select on public.layout_projects to authenticated;
grant select on public.layout_project_revisions to authenticated;
grant select on public.layout_exports to authenticated;
grant select, delete on public.layout_projects to service_role;
grant select on public.layout_project_revisions to service_role;
grant select on public.layout_exports to service_role;

-- A new layout and its first revision. The count and the insert are under one lock per account,
-- so two requests at once cannot both take the last place.
create function public.create_layout_project(
  p_user_id uuid,
  p_title text,
  p_doc jsonb,
  p_summary jsonb,
  p_actor text,
  p_max_projects integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_bytes integer := pg_catalog.octet_length(p_doc::text);
  v_project public.layout_projects%rowtype;
  v_revision_id uuid;
begin
  if p_user_id is null or p_max_projects is null or p_max_projects < 1 then
    raise exception 'create_layout_project: an account and a positive limit are required';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('layout_projects:' || p_user_id::text, 0)
  );

  select pg_catalog.count(*) into v_count
  from public.layout_projects
  where user_id = p_user_id;

  if v_count >= p_max_projects then
    return pg_catalog.jsonb_build_object('status', 'limit', 'count', v_count);
  end if;

  insert into public.layout_projects (user_id, title, doc, doc_bytes, summary)
  values (p_user_id, p_title, p_doc, v_bytes, p_summary)
  returning * into v_project;

  insert into public.layout_project_revisions
    (project_id, user_id, actor, kind, title, doc, doc_bytes, doc_version, summary)
  values
    (v_project.id, p_user_id, p_actor, 'create', p_title, p_doc, v_bytes, v_project.doc_version, p_summary)
  returning id into v_revision_id;

  return pg_catalog.jsonb_build_object(
    'status', 'created',
    'id', v_project.id,
    'doc_version', v_project.doc_version,
    'created_at', v_project.created_at,
    'updated_at', v_project.updated_at,
    'revision_id', v_revision_id
  );
end;
$$;

-- A save: the document replaces the stored one only if the caller saw the stored version, and
-- the history gains a revision, or its newest one takes the save (the rule at the top of this
-- file). Then the history is pruned to the newest p_keep_revisions, and to p_keep_revision_bytes
-- of documents counted from the newest; the newest revision is always kept.
create function public.save_layout_project(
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
  p_keep_revision_bytes bigint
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
  v_version integer;
  v_now timestamptz := pg_catalog.now();
  v_revision_id uuid;
  v_coalesced boolean := false;
begin
  if p_kind not in ('save', 'restore') then
    raise exception 'save_layout_project: kind must be save or restore';
  end if;
  if p_keep_revisions is null or p_keep_revisions < 1
     or p_keep_revision_bytes is null or p_keep_revision_bytes < 1 then
    raise exception 'save_layout_project: positive history limits are required';
  end if;

  select * into v_project
  from public.layout_projects
  where id = p_project_id and user_id = p_user_id
  for update;

  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;

  if p_expected_version is null or v_project.doc_version <> p_expected_version then
    return pg_catalog.jsonb_build_object(
      'status', 'conflict',
      'doc_version', v_project.doc_version,
      'updated_at', v_project.updated_at
    );
  end if;

  v_version := v_project.doc_version + 1;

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
           pg_catalog.row_number() over (order by doc_version desc) as place,
           pg_catalog.sum(doc_bytes::bigint) over (order by doc_version desc) as bytes
    from public.layout_project_revisions
    where project_id = p_project_id
  ) ranked
  where r.id = ranked.id
    and ranked.place > 1
    and (ranked.place > p_keep_revisions or ranked.bytes > p_keep_revision_bytes);

  return pg_catalog.jsonb_build_object(
    'status', 'saved',
    'doc_version', v_version,
    'updated_at', v_now,
    'revision_id', v_revision_id,
    'coalesced', v_coalesced
  );
end;
$$;

-- An export's record. The clip must be of a version the layout has reached; the newest p_keep of
-- a layout are kept.
create function public.record_layout_export(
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
  returning * into v_export;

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

revoke all on function public.create_layout_project(uuid, text, jsonb, jsonb, text, integer)
  from public, anon, authenticated;
grant execute on function public.create_layout_project(uuid, text, jsonb, jsonb, text, integer)
  to service_role;

revoke all on function public.save_layout_project(uuid, uuid, integer, text, jsonb, jsonb, text, text, integer, integer, bigint)
  from public, anon, authenticated;
grant execute on function public.save_layout_project(uuid, uuid, integer, text, jsonb, jsonb, text, text, integer, integer, bigint)
  to service_role;

revoke all on function public.record_layout_export(uuid, uuid, integer, text, text, numeric, integer, text, integer, integer, integer, text, text, bigint, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.record_layout_export(uuid, uuid, integer, text, text, numeric, integer, text, integer, integer, integer, text, text, bigint, text, text, integer)
  to service_role;

reset lock_timeout;
