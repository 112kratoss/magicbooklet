-- The video editor's edits (/create-edit): a creator's clips, words and sounds joined into one film.
--
-- One table. An edit is one JSON document of at most a few tens of kilobytes that names the
-- creations it shows by their ids and holds no path and no link (src/lib/video-edit-doc.ts); the
-- films a creator exports from it are files on their own computer, or posts, and are not kept here.
--
-- Access. The owner reads their edits under RLS. No client role writes: the server checks a
-- document against its rules first, and creates and saves it through the two functions below, which
-- only the service role may call. The service role reads and deletes a row directly.
--
-- Saves. An edit autosaves while it is worked on, so a save names the version its page last saw
-- (p_expected_version). From any other version it is refused ('conflict') and nothing is written:
-- two pages open on one edit cannot take turns losing each other's work.
--
-- Retries. A create carries a key its page made once (p_create_key): a repeat answers the edit
-- that key already made ('exists') and writes nothing. A save that landed and is sent again, the
-- same document from the version before, is answered as saved and writes nothing.
--
-- Size. doc_bytes is octet_length(doc::text), written by the functions. The server refuses a
-- document over 200,000 of these same bytes; the table's check is the backstop above it. An
-- account keeps at most p_max_edits of them, counted under one lock per account.

-- The foreign key locks auth.users, which is written all day: wait at most five seconds for it and
-- fail rather than queue every sign-in behind this file. A plain SET, reset at the end: SET LOCAL
-- does nothing where the file is not run inside a transaction block (as in 20261221204218).
set lock_timeout = '5s';

create table public.video_edits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- The key the page made for this edit's create, so a repeated create finds it.
  create_key uuid,
  -- The document's own name, kept beside it for the list. One truth: the check below.
  title text not null check (char_length(title) between 1 and 60),
  doc jsonb not null check (jsonb_typeof(doc) = 'object'),
  doc_bytes integer not null check (doc_bytes between 2 and 250000),
  doc_version integer not null default 1 check (doc_version >= 1),
  -- What the list shows without reading the document: how many shots, how long, and the creation
  -- whose picture stands for the edit.
  summary jsonb not null default '{}'::jsonb
    check (jsonb_typeof(summary) = 'object' and octet_length(summary::text) <= 400),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint video_edits_title_is_doc_name check (doc ->> 'name' = title),
  constraint video_edits_create_key_key unique (user_id, create_key)
);

comment on table public.video_edits is
  'A creator''s video edits. Read by the owner; written only by create_video_edit and save_video_edit, deleted by the service role.';

-- The creator's list, newest change first; also the index the account's deletion cascades by.
create index video_edits_user_updated_idx
  on public.video_edits (user_id, updated_at desc);

alter table public.video_edits enable row level security;

create policy video_edits_owner_read
  on public.video_edits
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- Every table the authenticated role may touch carries this (identity_state_deletion.test.sql
-- holds the invariant): an account being deleted or merged away sees nothing through a token it
-- still holds.
create policy authenticated_identity_active
  on public.video_edits
  as restrictive
  for all
  to authenticated
  using ((select public.current_identity_is_active()))
  with check ((select public.current_identity_is_active()));

-- A new table is born with the full service_role grant set: cut to a read and a delete.
revoke all on public.video_edits from public, anon, authenticated, service_role;
grant select on public.video_edits to authenticated;
grant select, delete on public.video_edits to service_role;

-- A new edit. The key, the count and the insert are under one lock per account, so two requests at
-- once cannot both take the last place, and a create sent twice with one key makes one edit.
create function public.create_video_edit(
  p_user_id uuid,
  p_create_key uuid,
  p_title text,
  p_doc jsonb,
  p_summary jsonb,
  p_max_edits integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_edit public.video_edits%rowtype;
begin
  if p_user_id is null or p_max_edits is null or p_max_edits < 1 then
    raise exception 'create_video_edit: an account and a positive limit are required';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('video_edits:' || p_user_id::text, 0)
  );

  if p_create_key is not null then
    select * into v_edit
    from public.video_edits
    where user_id = p_user_id and create_key = p_create_key;

    if found then
      -- The edit as it is now: it may have been saved since.
      return pg_catalog.jsonb_build_object(
        'status', 'exists',
        'id', v_edit.id,
        'title', v_edit.title,
        'doc', v_edit.doc,
        'doc_version', v_edit.doc_version,
        'summary', v_edit.summary,
        'created_at', v_edit.created_at,
        'updated_at', v_edit.updated_at
      );
    end if;
  end if;

  select pg_catalog.count(*) into v_count
  from public.video_edits
  where user_id = p_user_id;

  if v_count >= p_max_edits then
    return pg_catalog.jsonb_build_object('status', 'limit', 'count', v_count);
  end if;

  insert into public.video_edits (user_id, create_key, title, doc, doc_bytes, summary)
  values (p_user_id, p_create_key, p_title, p_doc, pg_catalog.octet_length(p_doc::text), p_summary)
  returning * into v_edit;

  return pg_catalog.jsonb_build_object(
    'status', 'created',
    'id', v_edit.id,
    'doc_version', v_edit.doc_version,
    'created_at', v_edit.created_at,
    'updated_at', v_edit.updated_at
  );
end;
$$;

-- A save: the document replaces the stored one only if its page saw the stored version.
create function public.save_video_edit(
  p_user_id uuid,
  p_edit_id uuid,
  p_expected_version integer,
  p_title text,
  p_doc jsonb,
  p_summary jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_edit public.video_edits%rowtype;
  v_now timestamptz := pg_catalog.now();
begin
  select * into v_edit
  from public.video_edits
  where id = p_edit_id and user_id = p_user_id
  for update;

  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;

  if p_expected_version is null or v_edit.doc_version <> p_expected_version then
    -- A save that landed, whose answer never arrived, sent again: the edit is one version on and
    -- holds exactly what this save carries. It is answered as saved, and nothing is written.
    if p_expected_version is not null
       and v_edit.doc_version - 1 = p_expected_version
       and v_edit.title = p_title
       and v_edit.doc = p_doc
    then
      return pg_catalog.jsonb_build_object(
        'status', 'saved',
        'doc_version', v_edit.doc_version,
        'created_at', v_edit.created_at,
        'updated_at', v_edit.updated_at,
        'replayed', true
      );
    end if;

    return pg_catalog.jsonb_build_object(
      'status', 'conflict',
      'doc_version', v_edit.doc_version,
      'updated_at', v_edit.updated_at
    );
  end if;

  update public.video_edits
  set title = p_title,
      doc = p_doc,
      doc_bytes = pg_catalog.octet_length(p_doc::text),
      summary = p_summary,
      doc_version = v_edit.doc_version + 1,
      updated_at = v_now
  where id = p_edit_id;

  return pg_catalog.jsonb_build_object(
    'status', 'saved',
    'doc_version', v_edit.doc_version + 1,
    'created_at', v_edit.created_at,
    'updated_at', v_now
  );
end;
$$;

revoke all on function public.create_video_edit(uuid, uuid, text, jsonb, jsonb, integer)
  from public, anon, authenticated;
revoke all on function public.save_video_edit(uuid, uuid, integer, text, jsonb, jsonb)
  from public, anon, authenticated;
grant execute on function public.create_video_edit(uuid, uuid, text, jsonb, jsonb, integer)
  to service_role;
grant execute on function public.save_video_edit(uuid, uuid, integer, text, jsonb, jsonb)
  to service_role;

reset lock_timeout;
