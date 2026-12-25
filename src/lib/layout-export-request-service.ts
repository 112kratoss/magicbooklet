import 'server-only';

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { findAgentOAuthClient } from '@/lib/agent-oauth-store';
import { startOfUtcDay } from '@/lib/agent-tool-calls';
import { logBackendError } from '@/lib/backend-logger';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { readLayoutExport } from '@/lib/layout-export-service';
import { layoutClipPlace } from '@/lib/layout-film-frames';
import { isLayoutRowId, readLayoutProject, type LayoutServiceResult } from '@/lib/layout-project-service';
import {
  LAYOUT_EXPORT_FAILURES,
  LAYOUT_EXPORT_REQUEST_LIMITS,
  type LayoutExportFailure,
  type LayoutExportRecord,
  type LayoutExportRequestNotice,
  type LayoutExportRequestRecord,
  type LayoutExportRequestStatus,
} from '@/lib/layout-projects';
import { createTemporaryMediaReadUrl } from '@/lib/temporary-media-read-url';

/**
 * A layout clip an agent asks for (`layout_export_requests`). A request waits ten minutes for
 * whoever draws it: this server, woken for it (`layout-export-draw-service.ts`), or an open Layout
 * Studio that holds the layout as it was asked for. Either claims it, draws the shot as a creator's
 * own export is drawn, stores the clip the same way (`layout-export-service.ts`) and finishes the
 * request with the clip's record. One request a layout at a time, a number a day for an account's
 * agents together: counted by the function in this table, and by the audit of agents too, since a
 * deleted layout takes its requests with it.
 *
 * The studio hears of a request in its question where the layout is (`openLayoutExportRequest`,
 * a plain read), and the agent waits on `readLayoutExportRequest`. What has lapsed is settled in
 * the database by whichever function looks next, so nothing runs on a clock.
 */

/** An account has one open request a layout at most; a few are read in case a lapsed one stands beside it. */
const OPEN_REQUESTS_READ = 5;

type RequestRow = {
  id: string;
  project_id: string;
  doc_version: number;
  scene_id: string;
  shot_id: string;
  status: LayoutExportRequestStatus;
  error_code: string | null;
  export_id: string | null;
  claim_token?: string | null;
  created_at: string;
  expires_at: string;
};

const toNotice = (row: Pick<RequestRow, 'id' | 'doc_version' | 'scene_id' | 'shot_id'>): LayoutExportRequestNotice => ({
  id: row.id,
  docVersion: row.doc_version,
  sceneId: row.scene_id,
  shotId: row.shot_id,
});

/** Without the claim's token, which is whoever's holds it: only whether there ever was one. */
const toRecord = (row: RequestRow): LayoutExportRequestRecord => ({
  ...toNotice(row),
  projectId: row.project_id,
  status: row.status,
  errorCode: row.error_code,
  exportId: row.export_id,
  taken: Boolean(row.claim_token),
  createdAt: row.created_at,
  expiresAt: row.expires_at,
});

type FunctionAnswer = { status?: string; request?: RequestRow; replayed?: boolean; doc_version?: number; limit?: number };

const failed = (what: string) =>
  ({ ok: false, status: 500, body: { error: `Failed to ${what}.`, code: 'LAYOUT_STORAGE_FAILED' } }) as const;

const NOT_FOUND = {
  ok: false,
  status: 404,
  body: { error: 'Export request not found.', code: 'LAYOUT_EXPORT_REQUEST_NOT_FOUND' },
} as const;

/* ------------------------------------------- the agent's side ------------------------------------------- */

export type LayoutExportRequestResult =
  /** `replayed`: the key had made it, or the same clip was already asked for and is still open. `film`: the clip is of a film, whose id the request holds as its shot's. `doc`: the layout it was asked of. */
  | { ok: true; request: LayoutExportRequestRecord; replayed: boolean; film: boolean; doc: LayoutDoc }
  | { ok: false; kind: 'noShot'; docVersion: number; shots: string[]; films: string[] }
  /** Another clip of this layout is still open: one at a time. */
  | { ok: false; kind: 'busy'; request: LayoutExportRequestRecord }
  | { ok: false; kind: 'keyReused' }
  | { ok: false; kind: 'limit'; limit: number }
  /** The layout kept moving under the request. */
  | { ok: false; kind: 'moving' }
  | { ok: false; kind: 'service'; failure: Extract<LayoutServiceResult<never>, { ok: false }> };

/** What a clip is asked of: the shot or the film of this id, or with none named the first shot. */
const clipAskedFor = (doc: LayoutDoc, id: string | undefined) => layoutClipPlace(doc, id ?? doc.scenes[0]!.shots[0]!.id);

/** Every shot and film a clip can be asked of, for the answer to one that is neither. */
const clipsOf = (doc: LayoutDoc) => ({ shots: doc.scenes.flatMap((scene) => scene.shots.map((shot) => shot.id)), films: (doc.films ?? []).map((film) => film.id) });

/**
 * Asks for a clip of a shot of the layout as it stands now, or of a film, by its id where a shot's
 * goes: the two share one space of ids, and a film's clip is recorded with its first cut's scene.
 * With neither named, the first shot.
 */
export async function requestLayoutExport({
  supabase,
  serviceClient,
  userId,
  clientId,
  projectId,
  shotId,
  requestKey = randomUUID(),
  askedToday,
  now = Date.now(),
}: {
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  /** The OAuth client that asks, whose name the studio shows. */
  clientId: string | null;
  projectId: string;
  shotId?: string;
  requestKey?: string;
  /**
   * The clips agents asked for today for this account, as the audit of agents counts them
   * (`countAgentLayoutExportRequestsSince`). The function counts the day in its own table, and a
   * layout that is deleted takes its requests with it; the audit loses nothing.
   */
  askedToday?: number;
  now?: number;
}): Promise<LayoutExportRequestResult> {
  const { perDay } = LAYOUT_EXPORT_REQUEST_LIMITS;
  if (askedToday !== undefined && askedToday >= perDay) {
    // While the table still holds the whole day the function is the judge, as it always was: it
    // answers a repeat, or a clip that is still open, before it counts.
    const kept = await serviceClient
      .from('layout_export_requests')
      .select('id')
      .eq('user_id', userId)
      .gte('created_at', startOfUtcDay(now).toISOString())
      .limit(perDay);
    if (kept.error) {
      logBackendError('failed_to_count_layout_export_requests', { error: kept.error });
      return { ok: false, kind: 'service', failure: failed('ask for the clip') };
    }
    if ((kept.data ?? []).length < perDay) {
      // Rows are gone, so the function would count short and make a request past the day's
      // limit. Only the repeat of a request is let through: it knows its key and writes nothing.
      const known = await serviceClient.from('layout_export_requests').select('id').eq('user_id', userId).eq('request_key', requestKey).limit(1);
      if (known.error) {
        logBackendError('failed_to_find_layout_export_request_by_key', { error: known.error });
        return { ok: false, kind: 'service', failure: failed('ask for the clip') };
      }
      if ((known.data ?? []).length === 0) {
        // A repeat that carries no key is given a new one each time, so its key says nothing.
        // The function answers a clip that is still open before it counts; with rows gone it
        // cannot be asked, so that answer is read here, and nothing is written or counted. Open
        // as the function has it (`settle_layout_export_request`): a request a studio claimed
        // within the lease is left alone whatever the clock and the layout do, and any other
        // until the time it waits until.
        const open = await serviceClient
          .from('layout_export_requests')
          .select('*')
          .eq('user_id', userId)
          .eq('project_id', projectId)
          .in('status', ['pending', 'claimed'])
          .limit(OPEN_REQUESTS_READ);
        if (open.error) {
          logBackendError('failed_to_find_open_layout_export_request', { error: open.error });
          return { ok: false, kind: 'service', failure: failed('ask for the clip') };
        }
        const rows = (open.data ?? []) as Array<RequestRow & { claimed_at?: string | null }>;
        const drawing = rows.find(
          (row) => row.status === 'claimed' && typeof row.claimed_at === 'string' && Date.parse(row.claimed_at) > now - LAYOUT_EXPORT_REQUEST_LIMITS.leaseSeconds * 1000,
        );
        const waiting = drawing ?? rows.find((row) => Date.parse(row.expires_at) > now);
        if (!waiting) return { ok: false, kind: 'limit', limit: perDay };
        const read = await readLayoutProject({ supabase, userId, projectId });
        if (!read.ok) return { ok: false, kind: 'service', failure: read };
        const { doc, docVersion } = read.body.layout;
        const wanted = clipAskedFor(doc, shotId);
        if (!wanted) return { ok: false, kind: 'noShot', docVersion, ...clipsOf(doc) };
        // A request of a version the layout has left would be ended by the function, which would
        // then count for a new one: the day is spent. Not one a studio is drawing now: that one
        // stands, and the layout is busy with it.
        if (waiting.doc_version !== docVersion) return drawing ? { ok: false, kind: 'busy', request: toRecord(waiting) } : { ok: false, kind: 'limit', limit: perDay };
        return waiting.shot_id === wanted.shotId ? { ok: true, request: toRecord(waiting), replayed: true, film: wanted.film !== null, doc } : { ok: false, kind: 'busy', request: toRecord(waiting) };
      }
    }
  }

  // Twice at most: a save that lands between the read and the request is read once more.
  for (let tries = 0; tries < 2; tries++) {
    const read = await readLayoutProject({ supabase, userId, projectId });
    if (!read.ok) return { ok: false, kind: 'service', failure: read };
    const { doc, docVersion } = read.body.layout;
    const wanted = clipAskedFor(doc, shotId);
    if (!wanted) return { ok: false, kind: 'noShot', docVersion, ...clipsOf(doc) };

    const { data, error } = await serviceClient.rpc('request_layout_export', {
      p_user_id: userId,
      p_project_id: projectId,
      p_request_key: requestKey,
      p_client_id: clientId,
      p_doc_version: docVersion,
      p_scene_id: wanted.sceneId,
      p_shot_id: wanted.shotId,
      p_per_day: perDay,
      p_keep: LAYOUT_EXPORT_REQUEST_LIMITS.kept,
    });
    const answer = data as FunctionAnswer | null;
    if (error || !answer) {
      logBackendError('failed_to_request_layout_export', { error });
      return { ok: false, kind: 'service', failure: failed('ask for the clip') };
    }
    if (answer.status === 'requested' && answer.request) {
      return { ok: true, request: toRecord(answer.request), replayed: answer.replayed === true, film: wanted.film !== null, doc };
    }
    if (answer.status === 'busy' && answer.request) return { ok: false, kind: 'busy', request: toRecord(answer.request) };
    if (answer.status === 'key_reused') return { ok: false, kind: 'keyReused' };
    if (answer.status === 'limit') return { ok: false, kind: 'limit', limit: answer.limit ?? LAYOUT_EXPORT_REQUEST_LIMITS.perDay };
    if (answer.status === 'not_found') {
      return { ok: false, kind: 'service', failure: { ok: false, status: 404, body: { error: 'Layout not found.', code: 'LAYOUT_NOT_FOUND' } } };
    }
    if (answer.status !== 'version_moved') {
      logBackendError('unexpected_request_layout_export_answer', { status: answer.status });
      return { ok: false, kind: 'service', failure: failed('ask for the clip') };
    }
  }
  return { ok: false, kind: 'moving' };
}

/** A request as it stands now. */
export async function readLayoutExportRequest({
  serviceClient,
  userId,
  requestId,
}: {
  serviceClient: SupabaseClient;
  userId: string;
  requestId: string;
}): Promise<LayoutServiceResult<{ request: LayoutExportRequestRecord }>> {
  if (!isLayoutRowId(requestId)) return NOT_FOUND;
  const { data, error } = await serviceClient.rpc('read_layout_export_request', { p_user_id: userId, p_request_id: requestId });
  const answer = data as FunctionAnswer | null;
  if (error || !answer) {
    logBackendError('failed_to_read_layout_export_request', { error });
    return failed('read the export request');
  }
  if (answer.status !== 'read' || !answer.request) return NOT_FOUND;
  return { ok: true, status: 200, body: { request: toRecord(answer.request) } };
}

export type RequestedLayoutClip =
  | { kind: 'ready'; export: LayoutExportRecord; url: string; expiresInSeconds: number }
  /** The clip was made and is no longer stored: used by a run, reclaimed, or its record pruned. */
  | { kind: 'gone' }
  | { kind: 'unavailable' };

/** The clip of a request that is done, as an input a run takes: its staged path and a signed URL. */
export async function readRequestedLayoutClip({
  supabase,
  serviceClient,
  userId,
  request,
  signReadUrl = createTemporaryMediaReadUrl,
}: {
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  request: Pick<LayoutExportRequestRecord, 'exportId' | 'projectId'>;
  signReadUrl?: typeof createTemporaryMediaReadUrl;
}): Promise<RequestedLayoutClip> {
  if (request.exportId === null) return { kind: 'gone' };
  const read = await readLayoutExport({ supabase, serviceClient, userId, exportId: request.exportId, projectId: request.projectId });
  if (!read.ok) return { kind: read.status === 404 || read.status === 410 ? 'gone' : 'unavailable' };
  const record = read.body.export;
  const signed = await signReadUrl({ body: { storagePath: record.clipPath }, userId, client: serviceClient as never });
  if (!signed.ok) return { kind: signed.status === 404 ? 'gone' : 'unavailable' };
  return { kind: 'ready', export: record, url: signed.response.signedUrl, expiresInSeconds: signed.response.expiresInSeconds };
}

/* ------------------------------------------ the studio's side ------------------------------------------ */

/**
 * The layout's open request, where a studio could take it: waiting, or left by a studio that has
 * not been heard of for a lease. A read of one row and no more: claiming it is what decides. A
 * read that fails says there is none, since it travels with the answer to another question.
 */
export async function openLayoutExportRequest({
  supabase,
  userId,
  projectId,
  now = Date.now(),
}: {
  supabase: SupabaseClient;
  userId: string;
  projectId: string;
  now?: number;
}): Promise<LayoutExportRequestNotice | null> {
  if (!isLayoutRowId(projectId)) return null;
  const { data, error } = await supabase
    .from('layout_export_requests')
    .select('id, doc_version, scene_id, shot_id, status, claimed_at, expires_at')
    .eq('project_id', projectId)
    .eq('user_id', userId)
    .in('status', ['pending', 'claimed'])
    .maybeSingle();
  if (error) {
    logBackendError('failed_to_read_open_layout_export_request', { error });
    return null;
  }
  const row = data as (RequestRow & { claimed_at: string | null }) | null;
  if (!row || Date.parse(row.expires_at) <= now) return null;
  const held = row.status === 'claimed' && row.claimed_at !== null
    && Date.parse(row.claimed_at) > now - LAYOUT_EXPORT_REQUEST_LIMITS.leaseSeconds * 1000;
  return held ? null : toNotice(row);
}

const settled = {
  ok: false,
  status: 409,
  body: { error: 'This export request is over.', code: 'LAYOUT_EXPORT_REQUEST_SETTLED' },
} as const;

const taken = {
  ok: false,
  status: 409,
  body: { error: 'This clip is already being made.', code: 'LAYOUT_EXPORT_REQUEST_TAKEN' },
} as const;

const invalid = (error: string) => ({ ok: false, status: 400, body: { error, code: 'LAYOUT_REQUEST_INVALID' } }) as const;

/** The name of the agent that asked, or null where it has none to show. */
async function askedBy(serviceClient: SupabaseClient, clientId: unknown): Promise<string | null> {
  if (typeof clientId !== 'string') return null;
  try {
    return (await findAgentOAuthClient(serviceClient, clientId))?.clientName ?? null;
  } catch (error) {
    logBackendError('failed_to_read_layout_export_request_client', { error });
    return null;
  }
}

/**
 * What an open studio says of a request. `claim` takes it, and sent again with the same token
 * says the studio is still at it. `finish` ends it, with the clip's record or with why there is none.
 */
export async function updateLayoutExportRequest({
  serviceClient,
  userId,
  projectId,
  requestId,
  input,
}: {
  serviceClient: SupabaseClient;
  userId: string;
  projectId: string;
  requestId: string;
  input: Record<string, unknown>;
}): Promise<LayoutServiceResult<{ request: LayoutExportRequestNotice; askedBy: string | null } | { finished: true }>> {
  if (!isLayoutRowId(projectId) || !isLayoutRowId(requestId)) return NOT_FOUND;
  const { action, claimToken, exportId, failure } = input;
  if (typeof claimToken !== 'string' || !isLayoutRowId(claimToken)) return invalid('A claim token is required.');
  const of = { p_user_id: userId, p_project_id: projectId, p_request_id: requestId, p_claim_token: claimToken };

  if (action === 'claim') {
    const { data, error } = await serviceClient.rpc('claim_layout_export_request', of);
    const answer = data as (FunctionAnswer & { request?: RequestRow & { client_id?: unknown } }) | null;
    if (error || !answer) {
      logBackendError('failed_to_claim_layout_export_request', { error });
      return failed('take the export request');
    }
    if (answer.status === 'taken') return taken;
    if (answer.status === 'settled') return settled;
    if (answer.status !== 'claimed' || !answer.request) return NOT_FOUND;
    return { ok: true, status: 200, body: { request: toNotice(answer.request), askedBy: await askedBy(serviceClient, answer.request.client_id) } };
  }

  if (action !== 'finish') return invalid('The action is not one this route takes.');
  const made = typeof exportId === 'string' && isLayoutRowId(exportId) ? exportId : null;
  const why = LAYOUT_EXPORT_FAILURES.includes(failure as LayoutExportFailure) ? (failure as LayoutExportFailure) : null;
  if ((made === null) === (why === null)) return invalid('Say the export that was made, or why there is none.');
  const { data, error } = await serviceClient.rpc('finish_layout_export_request', { ...of, p_export_id: made, p_error_code: why });
  const answer = data as FunctionAnswer | null;
  if (error || !answer) {
    logBackendError('failed_to_finish_layout_export_request', { error });
    return failed('finish the export request');
  }
  if (answer.status === 'not_claimed') return settled;
  if (answer.status === 'export_mismatch') return invalid('That export is not of the shot and version that were asked for.');
  if (answer.status !== 'finished') return NOT_FOUND;
  return { ok: true, status: 200, body: { finished: true } };
}
