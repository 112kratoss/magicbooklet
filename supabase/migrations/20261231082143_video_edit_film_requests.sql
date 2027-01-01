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
--             gone: the request waits for another, which goes on from the last piece, three times over. A
--             run that Storage did not answer gives the request back, which counts among the three
--   done      film_id is the finished creation, kept in the creator's library like a film the page
--             saved (null once that creation was deleted for good)
--   failed    error_code says why
--
-- An account has one film on its way at a time (the partial unique index) and a number a day, given by
-- the caller. A request outlives its edit, or a deleted edit would give its films back to the day; where
-- the film is still on its way, deleting the edit ends it. Nothing runs on a clock: what has lapsed is
-- settled by the next function that looks at the account's requests.
--
-- Locks are taken in one order: the account's own (advisory), then auth.users, video_edits or generations,
-- and its requests last. Deleting an account, an edit or a creation takes them so too, by the foreign keys.
--
-- No client reads or writes this table: an agent is answered by the server, which has checked whose
-- edit it is. The service role reads it, and writes only through the five functions below, each of
-- which takes the account's lock first.

set lock_timeout = '5s';

create table public.video_edit_film_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Null once the edit was deleted.
  edit_id uuid references public.video_edits(id) on delete set null,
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
  -- Whose it is. It stays when the claim lapses: until another run takes the request, the one that was
  -- thought to be gone may still say that it is at it, or bring its piece or its film.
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
    check ((status in ('waiting', 'making')) = (doc is not null)),
  constraint video_edit_film_requests_edit_while_open
    check (status not in ('waiting', 'making') or edit_id is not null)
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

-- A deleted edit ends the film that is being made of it: by the foreign key's own update, so the two are one.
create function public.end_video_edit_film_of_deleted_edit()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.status := 'failed';
  new.error_code := 'edit_deleted';
  new.doc := null;
  new.ended_at := pg_catalog.clock_timestamp();
  return new;
end;
$$;

create trigger video_edit_film_requests_edit_deleted
  before update of edit_id on public.video_edit_film_requests
  for each row
  when (old.edit_id is not null and new.edit_id is null and old.status in ('waiting', 'making'))
  execute function public.end_video_edit_film_of_deleted_edit();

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
  set status = 'waiting', waiting_since = v_now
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
-- edit is; `limit` past the day's number; `not_found`. With a new request come the names of the pieces that
-- the account's ended ones left (`left`), which the caller removes: no request names them after this.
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
  v_left text[];
begin
  -- What is pruned is not counted, so the rows kept must hold a whole day's.
  if p_per_day is null or p_per_day < 1 or p_keep is null or p_keep < p_per_day then
    raise exception 'request_video_edit_film: a day''s limit and at least as many rows kept are required';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('video_edit_film_requests:' || p_user_id::text, 0)
  );
  perform 1 from auth.users where id = p_user_id for key share;
  select doc_version, doc into v_current, v_doc
  from public.video_edits
  where id = p_edit_id and user_id = p_user_id
  for share;
  if not found then
    return pg_catalog.jsonb_build_object('status', 'not_found');
  end if;
  perform public.settle_video_edit_films(p_user_id);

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

  select pg_catalog.array_agg(piece) into v_left
  from public.video_edit_film_requests r, pg_catalog.unnest(r.pieces) as piece
  where r.user_id = p_user_id and r.status in ('done', 'failed');
  update public.video_edit_film_requests r
  set pieces = '{}'
  where r.user_id = p_user_id and r.status in ('done', 'failed') and r.pieces <> '{}';

  delete from public.video_edit_film_requests r
  using (
    select id, pg_catalog.row_number() over (order by created_at desc, id desc) as place
    from public.video_edit_film_requests
    where user_id = p_user_id
  ) ranked
  where r.id = ranked.id and ranked.place > p_keep and r.status not in ('waiting', 'making');

  return pg_catalog.jsonb_build_object('status', 'requested', 'request', (pg_catalog.to_jsonb(v_request) - 'doc'), 'left', pg_catalog.to_jsonb(coalesce(v_left, '{}'::text[])));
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

-- A run takes a request, with the edit it is of; or says that it is still at the one it took (`p_renew`),
-- which never takes one: a request it handed on is the next run's, however late it is heard. `claimed` with
-- the request; `taken` while it is not this run's; `over` with it when it has ended; `not_found`.
create function public.claim_video_edit_film(p_user_id uuid, p_request_id uuid, p_claim_token uuid, p_renew boolean default false)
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
    return pg_catalog.jsonb_build_object('status', 'over', 'request', (pg_catalog.to_jsonb(v_request) - 'doc'));
  end if;
  if (v_request.status = 'making' or p_renew) and v_request.claim_token is distinct from p_claim_token then
    return pg_catalog.jsonb_build_object('status', 'taken');
  end if;
  update public.video_edit_film_requests
  set tries = case when status = 'waiting' and not p_renew then tries + 1 else tries end,
      status = 'making', claim_token = p_claim_token, claimed_at = pg_catalog.clock_timestamp()
  where id = p_request_id
  returning * into v_request;
  return pg_catalog.jsonb_build_object('status', 'claimed', 'request', pg_catalog.to_jsonb(v_request));
end;
$$;

-- A run hands a request on: with a piece it stored, from and up to which picture that goes, and how many
-- there are in all. The request waits for the next run. Without a piece it gives the request back as it
-- took it, and the next run is one more try. `handed_on` with it, also for a repeat whose first answer
-- was lost, of the same piece or without one; `not_claimed` where this run holds it no longer, or its piece does not begin where
-- the last one ends, and the piece is then nobody's; `not_found`.
create function public.hand_on_video_edit_film(
  p_user_id uuid,
  p_request_id uuid,
  p_claim_token uuid,
  p_pictures_from integer,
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
  if p_claim_token is null or (p_piece is not null and (p_pictures_from is null or p_pictures is null or p_pictures_done is null or p_pictures_done <= p_pictures_from or p_pictures_done > p_pictures)) then
    raise exception 'hand_on_video_edit_film: a claim token, and of a piece from where to where it goes, are required';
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
  if p_piece = any (v_request.pieces) then
    return pg_catalog.jsonb_build_object('status', 'handed_on', 'request', (pg_catalog.to_jsonb(v_request) - 'doc'));
  end if;
  -- Given back already, and the answer was lost: it waits for the next run and is held by nobody.
  if p_piece is null and v_request.status = 'waiting' and v_request.claim_token is null then
    return pg_catalog.jsonb_build_object('status', 'handed_on', 'request', (pg_catalog.to_jsonb(v_request) - 'doc'));
  end if;
  if v_request.status not in ('waiting', 'making') or v_request.claim_token is distinct from p_claim_token
    or (p_piece is not null and p_pictures_from <> v_request.pictures_done) then
    return pg_catalog.jsonb_build_object('status', 'not_claimed');
  end if;
  if p_piece is null then
    update public.video_edit_film_requests
    set status = 'waiting', claim_token = null, claimed_at = null, waiting_since = pg_catalog.clock_timestamp()
    where id = p_request_id
    returning * into v_request;
  else
    update public.video_edit_film_requests
    set status = 'waiting', claim_token = null, claimed_at = null, tries = 0, waiting_since = pg_catalog.clock_timestamp(),
        pieces = pieces || p_piece, pictures_done = p_pictures_done, pictures = p_pictures
    where id = p_request_id
    returning * into v_request;
  end if;
  return pg_catalog.jsonb_build_object('status', 'handed_on', 'request', (pg_catalog.to_jsonb(v_request) - 'doc'));
end;
$$;

-- A run says how the request it holds ended: with the finished creation, or with a word for why there is
-- none. A film that comes after its claim lapsed, or after its edit was deleted, is still the film asked
-- for, and is taken unless another run took the request since. `finished` (also for a repeat of the same end,
-- and for a reason where one was given before, which stays), `not_claimed`, `film_mismatch`, `not_found`.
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
  v_is_film boolean := false;
  v_request public.video_edit_film_requests%rowtype;
begin
  if p_claim_token is null or (p_film_id is null) = (p_error_code is null) then
    raise exception 'finish_video_edit_film: a claim token and one of a film and a reason are required';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('video_edit_film_requests:' || p_user_id::text, 0)
  );
  if p_film_id is not null then
    perform 1 from auth.users where id = p_user_id for key share;
    perform 1 from public.generations where id = p_film_id and user_id = p_user_id for key share;
    v_is_film := found;
  end if;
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
    set status = 'failed', error_code = p_error_code, doc = null, ended_at = pg_catalog.clock_timestamp()
    where id = p_request_id and status <> 'failed';
    return pg_catalog.jsonb_build_object('status', 'finished');
  end if;

  if v_request.status = 'done' then
    return pg_catalog.jsonb_build_object('status', case when v_request.film_id = p_film_id then 'finished' else 'not_claimed' end);
  end if;
  if not v_is_film then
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
revoke all on function public.end_video_edit_film_of_deleted_edit()
  from public, anon, authenticated, service_role;

revoke all on function public.request_video_edit_film(uuid, uuid, uuid, integer, integer, integer, boolean, integer, integer)
  from public, anon, authenticated;
grant execute on function public.request_video_edit_film(uuid, uuid, uuid, integer, integer, integer, boolean, integer, integer)
  to service_role;

revoke all on function public.read_video_edit_film(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.read_video_edit_film(uuid, uuid)
  to service_role;

revoke all on function public.claim_video_edit_film(uuid, uuid, uuid, boolean)
  from public, anon, authenticated;
grant execute on function public.claim_video_edit_film(uuid, uuid, uuid, boolean)
  to service_role;

revoke all on function public.hand_on_video_edit_film(uuid, uuid, uuid, integer, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.hand_on_video_edit_film(uuid, uuid, uuid, integer, text, integer, integer)
  to service_role;

revoke all on function public.finish_video_edit_film(uuid, uuid, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.finish_video_edit_film(uuid, uuid, uuid, uuid, text)
  to service_role;

reset lock_timeout;
