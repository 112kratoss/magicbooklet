-- A film of a video edit made by the server, for an agent that has no browser to make one in
-- (make_film and get_film, src/lib/video-edit-film-request-service.ts). The page goes on making its
-- own. Follows 20261227140344_video_edits.sql.
--
-- One request is of one version of one edit, which is copied here as it was asked for: what is done to
-- the edit meanwhile is not in its film. A film is made by one run after another, since a run has five
-- minutes: each makes the pictures it has time for, stores them as a piece and hands the request on. Its
-- status:
--   waiting   for a run, which the server was woken for. After ten minutes nobody is coming
--   making    a run holds it by a claim, said again every 45 seconds. Two minutes unsaid and the run is
--             gone: the request waits for another, which goes on from the last piece, three times over
--   done      film_id is the finished creation, kept in the creator's library like a film the page
--             saved (null once that creation was deleted for good)
--   failed    error_code says why
--
-- An account has one film on its way at a time (the partial unique index) and a number a day, given by
-- the caller. Nothing runs on a clock: what has lapsed is settled by the next function that looks at
-- the account's requests.
--
-- No client reads or writes this table: an agent is answered by the server, which has checked whose
-- edit it is. The service role reads it, and writes only through the five functions below, each of
-- which takes the account's lock first.

set lock_timeout = '5s';

create table public.video_edit_film_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  edit_id uuid not null references public.video_edits(id) on delete cascade,
  -- Made once by whoever asks, for the retry of one request.
  request_key uuid not null,
  doc_version integer not null check (doc_version >= 1),
  -- The film's shorter side, its pictures a second, and whether its captions are drawn on it.
  side smallint not null check (side between 90 and 2160),
  fps smallint not null check (fps between 1 and 60),
  captions boolean not null,
  -- The edit as it was asked for. Let go of once the request is over.
  doc jsonb check (doc is null or jsonb_typeof(doc) = 'object'),
  -- How many pictures the film has, once a run has counted them, and how many are in the pieces.
  pictures integer check (pictures is null or pictures >= 1),
  pictures_done integer not null default 0 check (pictures_done >= 0),
  -- Where the pieces are, in the creator's own folder of generated_videos, in order.
  pieces text[] not null default '{}' check (cardinality(pieces) <= 100),
  -- Runs that took it since the last piece came.
  tries smallint not null default 0 check (tries >= 0),
  status text not null default 'waiting' check (status in ('waiting', 'making', 'done', 'failed')),
  claim_token uuid,
  claimed_at timestamptz,
  film_id uuid references public.generations(id) on delete set null,
  error_code text check (error_code is null or error_code ~ '^[a-z][a-z_]{0,39}$'),
  created_at timestamptz not null default now(),
  waiting_since timestamptz not null default now(),
  ended_at timestamptz,
  constraint video_edit_film_requests_key unique (user_id, request_key),
  constraint video_edit_film_requests_making_has_claim
    check (status <> 'making' or (claim_token is not null and claimed_at is not null)),
  constraint video_edit_film_requests_film_only_when_done
    check (status = 'done' or film_id is null),
  constraint video_edit_film_requests_reason_when_failed
    check ((status = 'failed') = (error_code is not null)),
  constraint video_edit_film_requests_ended_when_over
    check ((status in ('done', 'failed')) = (ended_at is not null)),
  constraint video_edit_film_requests_doc_while_open
    check ((status in ('waiting', 'making')) = (doc is not null))
);
comment on table public.video_edit_film_requests is
  'Films of video edits the server was asked to make. Read by the service role; written only by the five video_edit_film functions; an account''s ended rows are pruned to a cap.';

-- One film on its way an account. It is also how that one is found.
create unique index video_edit_film_requests_open_key
  on public.video_edit_film_requests (user_id)
  where status in ('waiting', 'making');
create index video_edit_film_requests_user_created_idx
  on public.video_edit_film_requests (user_id, created_at desc);
-- What a deleted edit and a deleted creation look for.
create index video_edit_film_requests_edit_idx
  on public.video_edit_film_requests (edit_id);
create index video_edit_film_requests_film_idx
  on public.video_edit_film_requests (film_id)
  where film_id is not null;

alter table public.video_edit_film_requests enable row level security;

-- A new table is born with the full service_role grant set: cut to a read. No client role has any.
revoke all on public.video_edit_film_requests from public, anon, authenticated, service_role;
grant select on public.video_edit_film_requests to service_role;

-- Settles what has lapsed of an account's. The caller holds the account's lock. Granted to no role.
create function public.settle_video_edit_films(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
begin
  update public.video_edit_film_requests r
  set status = 'waiting', claim_token = null, claimed_at = null, waiting_since = v_now
  where r.user_id = p_user_id
    and r.status = 'making' and r.claimed_at <= v_now - interval '2 minutes' and r.tries < 3;
  update public.video_edit_film_requests r
  set status = 'failed',
      error_code = case when r.status = 'waiting' then 'not_begun' else 'maker_gone' end,
      ended_at = v_now, doc = null
  where r.user_id = p_user_id
    and ((r.status = 'waiting' and r.waiting_since <= v_now - interval '10 minutes')
      or (r.status = 'making' and r.claimed_at <= v_now - interval '2 minutes'));
end;
$$;

-- Asks for a film. `requested` with the new request, or with the one this key already made or the one
-- on its way where it is of the same film (`replayed`). `busy` with the one on its way where it is
-- another; `key_reused` where the key made a request for another film; `version_moved` with where the
-- edit is; `limit` past the day's number; `not_found`.
create function public.request_video_edit_film(
  p_user_id uuid,
  p_edit_id uuid,
  p_request_key uuid,
  p_doc_version integer,
  p_side integer,
  p_fps integer,
  p_captions boolean,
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
  v_doc jsonb;
  v_request public.video_edit_film_requests%rowtype;
  v_today integer;
begin
  -- What is pruned is not counted, so the rows kept must hold a whole day's.
  if p_per_day is null or p_per_day < 1 or p_keep is null or p_keep < p_per_day then
    raise exception 'request_video_edit_film: a day''s limit and at least as many rows kept are required';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('video_edit_film_requests:' || p_user_id::text, 0)
  );
  perform public.settle_video_edit_films(p_user_id);

  select doc_version, doc into v_current, v_doc
  from public.video_edits
  where id = p_edit_id and user_id = p_user_id
  for share;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;

  select * into v_request
  from public.video_edit_film_requests
  where user_id = p_user_id and request_key = p_request_key;
  if found then
    if v_request.edit_id = p_edit_id and v_request.side = p_side and v_request.fps = p_fps and v_request.captions = p_captions then
      return pg_catalog.jsonb_build_object('status', 'requested', 'request', (pg_catalog.to_jsonb(v_request) - 'doc'), 'replayed', true);
    end if;
    return pg_catalog.jsonb_build_object('status', 'key_reused');
  end if;

  if p_doc_version is distinct from v_current then
    return pg_catalog.jsonb_build_object('status', 'version_moved', 'doc_version', v_current);
  end if;

  select * into v_request
  from public.video_edit_film_requests
  where user_id = p_user_id and status in ('waiting', 'making');
  if found then
    if v_request.edit_id = p_edit_id and v_request.doc_version = p_doc_version
      and v_request.side = p_side and v_request.fps = p_fps and v_request.captions = p_captions then
      return pg_catalog.jsonb_build_object('status', 'requested', 'request', (pg_catalog.to_jsonb(v_request) - 'doc'), 'replayed', true);
    end if;
    return pg_catalog.jsonb_build_object('status', 'busy', 'request', (pg_catalog.to_jsonb(v_request) - 'doc'));
  end if;

  select pg_catalog.count(*)::integer into v_today
  from public.video_edit_film_requests
  where user_id = p_user_id
    and created_at >= pg_catalog.date_trunc('day', pg_catalog.clock_timestamp(), 'UTC');
  if v_today >= p_per_day then
    return pg_catalog.jsonb_build_object('status', 'limit', 'limit', p_per_day);
  end if;

  insert into public.video_edit_film_requests
    (user_id, edit_id, request_key, doc_version, side, fps, captions, doc, created_at, waiting_since)
  values
    (p_user_id, p_edit_id, p_request_key, p_doc_version, p_side, p_fps, p_captions, v_doc,
     pg_catalog.clock_timestamp(), pg_catalog.clock_timestamp())
  returning * into v_request;

  delete from public.video_edit_film_requests r
  using (
    select id, pg_catalog.row_number() over (order by created_at desc, id desc) as place
    from public.video_edit_film_requests
    where user_id = p_user_id
  ) ranked
  where r.id = ranked.id and ranked.place > p_keep and r.status not in ('waiting', 'making');

  return pg_catalog.jsonb_build_object('status', 'requested', 'request', (pg_catalog.to_jsonb(v_request) - 'doc'));
end;
$$;

-- One request as it stands now, settled first: what the agent that waits for it is told.
create function public.read_video_edit_film(p_user_id uuid, p_request_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.video_edit_film_requests%rowtype;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('video_edit_film_requests:' || p_user_id::text, 0)
  );
  perform public.settle_video_edit_films(p_user_id);
  select * into v_request
  from public.video_edit_film_requests
  where id = p_request_id and user_id = p_user_id;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;
  return pg_catalog.jsonb_build_object('status', 'read', 'request', (pg_catalog.to_jsonb(v_request) - 'doc'));
end;
$$;

-- A run takes a request, with the edit it is of, or with the token it holds says that it is still at it.
-- `claimed` with the request; `taken` while another holds it; `over` when it has ended; `not_found`.
create function public.claim_video_edit_film(p_user_id uuid, p_request_id uuid, p_claim_token uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.video_edit_film_requests%rowtype;
begin
  if p_claim_token is null then
    raise exception 'claim_video_edit_film: a claim token is required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('video_edit_film_requests:' || p_user_id::text, 0)
  );
  perform public.settle_video_edit_films(p_user_id);
  select * into v_request
  from public.video_edit_film_requests
  where id = p_request_id and user_id = p_user_id
  for update;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;
  if v_request.status not in ('waiting', 'making') then
    return pg_catalog.jsonb_build_object('status', 'over');
  end if;
  if v_request.status = 'making' and v_request.claim_token <> p_claim_token then
    return pg_catalog.jsonb_build_object('status', 'taken');
  end if;
  update public.video_edit_film_requests
  set tries = case when status = 'waiting' then tries + 1 else tries end,
      status = 'making', claim_token = p_claim_token, claimed_at = pg_catalog.clock_timestamp()
  where id = p_request_id
  returning * into v_request;
  return pg_catalog.jsonb_build_object('status', 'claimed', 'request', pg_catalog.to_jsonb(v_request));
end;
$$;

-- A run hands a request on: with a piece it stored, up to which picture the film is made now, and how
-- many there are in all. The request waits for the next run. `handed_on` with it; `not_claimed` where
-- this run holds it no longer, whose piece is then nobody's; `not_found`.
create function public.hand_on_video_edit_film(
  p_user_id uuid,
  p_request_id uuid,
  p_claim_token uuid,
  p_piece text,
  p_pictures_done integer,
  p_pictures integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.video_edit_film_requests%rowtype;
begin
  if p_claim_token is null or p_piece is null or p_pictures is null or p_pictures_done is null or p_pictures_done > p_pictures then
    raise exception 'hand_on_video_edit_film: a claim token, a piece and how far it goes are required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('video_edit_film_requests:' || p_user_id::text, 0)
  );
  select * into v_request
  from public.video_edit_film_requests
  where id = p_request_id and user_id = p_user_id
  for update;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;
  if v_request.status <> 'making' or v_request.claim_token <> p_claim_token or p_pictures_done <= v_request.pictures_done then
    return pg_catalog.jsonb_build_object('status', 'not_claimed');
  end if;
  update public.video_edit_film_requests
  set status = 'waiting', claim_token = null, claimed_at = null, tries = 0, waiting_since = pg_catalog.clock_timestamp(),
      pieces = pieces || p_piece, pictures_done = p_pictures_done, pictures = p_pictures
  where id = p_request_id
  returning * into v_request;
  return pg_catalog.jsonb_build_object('status', 'handed_on', 'request', (pg_catalog.to_jsonb(v_request) - 'doc'));
end;
$$;

-- A run says how the request it holds ended: with the finished creation, or with a word for why there is
-- none. A film that comes after its claim lapsed is still the film asked for, and is taken unless another
-- run took the request since. `finished` (also for a repeat of the same end), `not_claimed`,
-- `film_mismatch`, `not_found`.
create function public.finish_video_edit_film(
  p_user_id uuid,
  p_request_id uuid,
  p_claim_token uuid,
  p_film_id uuid,
  p_error_code text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_request public.video_edit_film_requests%rowtype;
begin
  if p_claim_token is null or (p_film_id is null) = (p_error_code is null) then
    raise exception 'finish_video_edit_film: a claim token and one of a film and a reason are required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('video_edit_film_requests:' || p_user_id::text, 0)
  );
  select * into v_request
  from public.video_edit_film_requests
  where id = p_request_id and user_id = p_user_id
  for update;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;
  if v_request.claim_token is distinct from p_claim_token then
    return pg_catalog.jsonb_build_object('status', 'not_claimed');
  end if;

  if p_error_code is not null then
    if v_request.status = 'done' then
      return pg_catalog.jsonb_build_object('status', 'not_claimed');
    end if;
    update public.video_edit_film_requests
    set status = 'failed', error_code = p_error_code, doc = null, ended_at = coalesce(ended_at, pg_catalog.clock_timestamp())
    where id = p_request_id;
    return pg_catalog.jsonb_build_object('status', 'finished');
  end if;

  if v_request.status = 'done' then
    return pg_catalog.jsonb_build_object('status', case when v_request.film_id = p_film_id then 'finished' else 'not_claimed' end);
  end if;
  perform 1
  from public.generations
  where id = p_film_id and user_id = p_user_id
  for key share;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'film_mismatch');
  end if;
  update public.video_edit_film_requests
  set status = 'done', film_id = p_film_id, error_code = null, doc = null, ended_at = pg_catalog.clock_timestamp()
  where id = p_request_id;
  return pg_catalog.jsonb_build_object('status', 'finished');
end;
$$;

revoke all on function public.settle_video_edit_films(uuid)
  from public, anon, authenticated, service_role;

revoke all on function public.request_video_edit_film(uuid, uuid, uuid, integer, integer, integer, boolean, integer, integer)
  from public, anon, authenticated;
grant execute on function public.request_video_edit_film(uuid, uuid, uuid, integer, integer, integer, boolean, integer, integer)
  to service_role;

revoke all on function public.read_video_edit_film(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.read_video_edit_film(uuid, uuid)
  to service_role;

revoke all on function public.claim_video_edit_film(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.claim_video_edit_film(uuid, uuid, uuid)
  to service_role;

revoke all on function public.hand_on_video_edit_film(uuid, uuid, uuid, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.hand_on_video_edit_film(uuid, uuid, uuid, text, integer, integer)
  to service_role;

revoke all on function public.finish_video_edit_film(uuid, uuid, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.finish_video_edit_film(uuid, uuid, uuid, uuid, text)
  to service_role;

reset lock_timeout;
