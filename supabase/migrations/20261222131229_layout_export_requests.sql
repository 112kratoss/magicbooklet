-- An agent asks for a layout clip; an open Layout Studio draws it. The server has no renderer, so
-- a request waits here until a studio that holds the layout claims it, draws the shot, stores the
-- clip as it stores a creator's own export (layout_exports) and finishes the request with that
-- record. Follows 20261221204218_layout_projects.sql.
--
-- One request is of one shot of one version of one layout. Its status:
--   pending   waits for a studio, for ten minutes from when it was made
--   claimed   a studio is drawing it. The claim is a lease of two minutes, renewed by claiming
--             again with the same token, for thirty minutes from the request at most. A lease that
--             lapses puts the request back to pending, or ends it when its ten minutes are over
--   done      export_id is the clip's record (null once that record was pruned)
--   failed    error_code says why: a word the studio gave, or layout_changed when the layout moved
--             on before a studio took it (no studio holds that version any more)
--   expired   no_editor: nobody took it; editor_gone: a studio took it and went away
--
-- A layout has one open request at a time (the partial unique index), and an account a number of
-- requests a day, given by the caller. Nothing runs on a clock: what has lapsed is settled by the
-- next function that looks at the layout's requests.
--
-- The owner reads their rows through the Data API, which is how an open studio hears of one. Every
-- write is the service role's, through the functions below, behind a server that has checked the
-- account and that the shot is in the layout. Each takes this account's lock for requests first,
-- then the layout's row, then the request's.

set lock_timeout = '5s';

create table public.layout_export_requests (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Made once by whoever asks, for the retry of one request.
  request_key uuid not null,
  -- The OAuth client of the agent that asked, so the studio can say whose request it draws.
  client_id text check (client_id is null or char_length(client_id) between 1 and 200),
  doc_version integer not null check (doc_version >= 1),
  scene_id text not null check (scene_id ~ '^[a-z][a-z0-9_-]{0,31}$'),
  shot_id text not null check (shot_id ~ '^[a-z][a-z0-9_-]{0,31}$'),
  status text not null default 'pending'
    check (status in ('pending', 'claimed', 'done', 'failed', 'expired')),
  -- The studio that claimed it last. Kept when a lease lapses: its clip is still the clip asked for.
  claim_token uuid,
  claimed_at timestamptz,
  export_id uuid references public.layout_exports(id) on delete set null,
  error_code text check (error_code is null or error_code ~ '^[a-z][a-z_]{0,39}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  constraint layout_export_requests_owner_fkey
    foreign key (project_id, user_id) references public.layout_projects (id, user_id) on delete cascade,
  constraint layout_export_requests_key unique (user_id, request_key),
  constraint layout_export_requests_claimed_has_claim
    check (status <> 'claimed' or (claim_token is not null and claimed_at is not null)),
  constraint layout_export_requests_export_only_when_done
    check (status = 'done' or export_id is null),
  constraint layout_export_requests_reason_when_ended
    check ((status in ('failed', 'expired')) = (error_code is not null))
);
comment on table public.layout_export_requests is
  'Layout Studio: clips an agent asked for, each of one shot of one version, drawn by an open studio. Written only by the layout functions; an account''s settled rows are pruned to a cap.';

-- One open request a layout. It is also how the open one is found, on every question of a studio.
create unique index layout_export_requests_open_key
  on public.layout_export_requests (project_id)
  where status in ('pending', 'claimed');
create index layout_export_requests_project_idx
  on public.layout_export_requests (project_id, user_id);
create index layout_export_requests_user_created_idx
  on public.layout_export_requests (user_id, created_at desc);
create index layout_export_requests_export_idx
  on public.layout_export_requests (export_id)
  where export_id is not null;

alter table public.layout_export_requests enable row level security;

create policy layout_export_requests_owner_read
  on public.layout_export_requests
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy authenticated_identity_active
  on public.layout_export_requests
  as restrictive
  for all
  to authenticated
  using ((select public.current_identity_is_active()))
  with check ((select public.current_identity_is_active()));

-- A new table is born with the full service_role grant set. Here it reads, and writes only through
-- the functions, which run as their owner.
revoke all on public.layout_export_requests from public, anon, authenticated, service_role;
grant select on public.layout_export_requests to authenticated;
grant select on public.layout_export_requests to service_role;

-- Settles a layout's open request by the clock and by the layout's version. The caller holds the
-- account's lock for requests and the layout's row. Not granted to any role.
create function public.settle_layout_export_request(p_project_id uuid, p_doc_version integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  update public.layout_export_requests r
  set status = case
        when r.expires_at <= v_now then 'expired'
        when r.doc_version <> p_doc_version then 'failed'
        else 'pending'
      end,
      error_code = case
        when r.expires_at <= v_now then case when r.status = 'claimed' then 'editor_gone' else 'no_editor' end
        when r.doc_version <> p_doc_version then 'layout_changed'
        else null
      end,
      claimed_at = null
  where r.project_id = p_project_id
    and (r.status = 'pending'
      -- A studio that holds its lease goes on drawing, whatever the clock and the layout do.
      or (r.status = 'claimed' and r.claimed_at <= v_now - interval '2 minutes'))
    and (r.status = 'claimed' or r.expires_at <= v_now or r.doc_version <> p_doc_version);
end;
$$;

-- Asks for a clip. `requested` with the new request, or the one this key already made
-- (`replayed`), or the open one where it asks for the same clip (`replayed`). `busy` with the open
-- request where it is another clip's; `key_reused` where the key made a request for another clip;
-- `version_moved` with where the layout is; `limit` past the day's number.
create function public.request_layout_export(
  p_user_id uuid,
  p_project_id uuid,
  p_request_key uuid,
  p_client_id text,
  p_doc_version integer,
  p_scene_id text,
  p_shot_id text,
  p_per_day integer,
  p_keep integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current integer;
  v_request public.layout_export_requests%rowtype;
  v_today integer;
begin
  -- What is pruned is not counted, so the rows kept must hold a whole day's.
  if p_per_day is null or p_per_day < 1 or p_keep is null or p_keep < p_per_day then
    raise exception 'request_layout_export: a day''s limit and at least as many rows kept are required';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('layout_export_requests:' || p_user_id::text, 0)
  );

  select doc_version into v_current
  from public.layout_projects
  where id = p_project_id and user_id = p_user_id
  for share;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;

  perform public.settle_layout_export_request(p_project_id, v_current);

  select * into v_request
  from public.layout_export_requests
  where user_id = p_user_id and request_key = p_request_key;
  if found then
    if v_request.project_id = p_project_id and v_request.shot_id = p_shot_id then
      return pg_catalog.jsonb_build_object(
        'status', 'requested', 'request', pg_catalog.to_jsonb(v_request), 'replayed', true
      );
    end if;
    return pg_catalog.jsonb_build_object('status', 'key_reused');
  end if;

  if p_doc_version is distinct from v_current then
    return pg_catalog.jsonb_build_object('status', 'version_moved', 'doc_version', v_current);
  end if;

  select * into v_request
  from public.layout_export_requests
  where project_id = p_project_id and status in ('pending', 'claimed');
  if found then
    if v_request.doc_version = p_doc_version and v_request.shot_id = p_shot_id then
      return pg_catalog.jsonb_build_object(
        'status', 'requested', 'request', pg_catalog.to_jsonb(v_request), 'replayed', true
      );
    end if;
    return pg_catalog.jsonb_build_object('status', 'busy', 'request', pg_catalog.to_jsonb(v_request));
  end if;

  select pg_catalog.count(*)::integer into v_today
  from public.layout_export_requests
  where user_id = p_user_id
    and created_at >= pg_catalog.date_trunc('day', pg_catalog.clock_timestamp(), 'UTC');
  if v_today >= p_per_day then
    return pg_catalog.jsonb_build_object('status', 'limit', 'limit', p_per_day);
  end if;

  insert into public.layout_export_requests
    (project_id, user_id, request_key, client_id, doc_version, scene_id, shot_id, created_at, expires_at)
  values
    (p_project_id, p_user_id, p_request_key, p_client_id, p_doc_version, p_scene_id, p_shot_id,
     pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp() + interval '10 minutes')
  returning * into v_request;

  delete from public.layout_export_requests r
  using (
    select id, pg_catalog.row_number() over (order by created_at desc, id desc) as place
    from public.layout_export_requests
    where user_id = p_user_id
  ) ranked
  where r.id = ranked.id and ranked.place > p_keep and r.status not in ('pending', 'claimed');

  return pg_catalog.jsonb_build_object('status', 'requested', 'request', pg_catalog.to_jsonb(v_request));
end;
$$;

-- One request as it stands now, settled first: what the agent that waits for it is told.
create function public.read_layout_export_request(p_user_id uuid, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_project uuid;
  v_current integer;
  v_request public.layout_export_requests%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('layout_export_requests:' || p_user_id::text, 0)
  );

  select project_id into v_project
  from public.layout_export_requests
  where id = p_request_id and user_id = p_user_id;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;

  select doc_version into v_current
  from public.layout_projects
  where id = v_project and user_id = p_user_id
  for share;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;

  perform public.settle_layout_export_request(v_project, v_current);

  select * into v_request from public.layout_export_requests where id = p_request_id;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;
  return pg_catalog.jsonb_build_object('status', 'read', 'request', pg_catalog.to_jsonb(v_request));
end;
$$;

-- A studio takes a request, or with the token it holds keeps its lease. `claimed` with the
-- request; `taken` while another studio holds it; `settled` when it is over, or when a lease has
-- been renewed for as long as one may be; `not_found`.
create function public.claim_layout_export_request(
  p_user_id uuid,
  p_project_id uuid,
  p_request_id uuid,
  p_claim_token uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_current integer;
  v_request public.layout_export_requests%rowtype;
begin
  if p_claim_token is null then
    raise exception 'claim_layout_export_request: a claim token is required';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('layout_export_requests:' || p_user_id::text, 0)
  );

  select doc_version into v_current
  from public.layout_projects
  where id = p_project_id and user_id = p_user_id
  for share;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;

  perform public.settle_layout_export_request(p_project_id, v_current);

  select * into v_request
  from public.layout_export_requests
  where id = p_request_id and project_id = p_project_id and user_id = p_user_id
  for update;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;
  if v_request.status not in ('pending', 'claimed') then
    return pg_catalog.jsonb_build_object('status', 'settled');
  end if;
  if v_request.status = 'claimed' and v_request.claim_token <> p_claim_token then
    return pg_catalog.jsonb_build_object('status', 'taken');
  end if;
  if v_request.status = 'claimed'
    and v_request.created_at <= pg_catalog.clock_timestamp() - interval '30 minutes' then
    return pg_catalog.jsonb_build_object('status', 'settled');
  end if;

  update public.layout_export_requests
  set status = 'claimed', claim_token = p_claim_token, claimed_at = pg_catalog.clock_timestamp()
  where id = p_request_id
  returning * into v_request;
  return pg_catalog.jsonb_build_object('status', 'claimed', 'request', pg_catalog.to_jsonb(v_request));
end;
$$;

-- A studio says how a request it claimed ended: with the clip's record, or with a word for why
-- there is none. A clip that comes after its lease lapsed, or after the request was given up, is
-- still the clip asked for and is taken, unless another studio claimed the request since.
-- `finished` (also for a repeat of the same finish), `not_claimed`, `export_mismatch`, `not_found`.
create function public.finish_layout_export_request(
  p_user_id uuid,
  p_project_id uuid,
  p_request_id uuid,
  p_claim_token uuid,
  p_export_id uuid,
  p_error_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.layout_export_requests%rowtype;
begin
  if p_claim_token is null or (p_export_id is null) = (p_error_code is null) then
    raise exception 'finish_layout_export_request: a claim token and one of an export and a reason are required';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('layout_export_requests:' || p_user_id::text, 0)
  );
  perform 1
  from public.layout_projects
  where id = p_project_id and user_id = p_user_id
  for share;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;

  select * into v_request
  from public.layout_export_requests
  where id = p_request_id and project_id = p_project_id and user_id = p_user_id
  for update;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;
  if v_request.claim_token is distinct from p_claim_token then
    return pg_catalog.jsonb_build_object('status', 'not_claimed');
  end if;

  if p_error_code is not null then
    if v_request.status not in ('pending', 'claimed') then
      return pg_catalog.jsonb_build_object('status', 'not_claimed');
    end if;
    -- The token goes with it: a clip sent after the studio said there is none is not taken.
    update public.layout_export_requests
    set status = 'failed', error_code = p_error_code, claim_token = null, claimed_at = null
    where id = p_request_id;
    return pg_catalog.jsonb_build_object('status', 'finished');
  end if;

  if v_request.status = 'done' then
    return pg_catalog.jsonb_build_object(
      'status', case when v_request.export_id = p_export_id then 'finished' else 'not_claimed' end
    );
  end if;

  -- The clip is of the shot and the version that were asked for.
  perform 1
  from public.layout_exports
  where id = p_export_id
    and project_id = p_project_id
    and user_id = p_user_id
    and doc_version = v_request.doc_version
    and scene_id = v_request.scene_id
    and shot_id = v_request.shot_id
  for key share;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'export_mismatch');
  end if;

  update public.layout_export_requests
  set status = 'done', export_id = p_export_id, error_code = null, claimed_at = null
  where id = p_request_id;
  return pg_catalog.jsonb_build_object('status', 'finished');
end;
$$;

revoke all on function public.settle_layout_export_request(uuid, integer)
  from public, anon, authenticated, service_role;

revoke all on function public.request_layout_export(uuid, uuid, uuid, text, integer, text, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.request_layout_export(uuid, uuid, uuid, text, integer, text, text, integer, integer)
  to service_role;

revoke all on function public.read_layout_export_request(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.read_layout_export_request(uuid, uuid)
  to service_role;

revoke all on function public.claim_layout_export_request(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_layout_export_request(uuid, uuid, uuid, uuid)
  to service_role;

revoke all on function public.finish_layout_export_request(uuid, uuid, uuid, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.finish_layout_export_request(uuid, uuid, uuid, uuid, uuid, text)
  to service_role;

reset lock_timeout;
