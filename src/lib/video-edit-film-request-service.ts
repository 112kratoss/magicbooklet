import 'server-only';

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendInfo, logBackendWarning } from '@/lib/backend-logger';
import { canWakeCronRoutes, wakeCronRoute, type CronRouteWakeOutcome } from '@/lib/cron-route-wake';
import type { RunAfterResponse } from '@/lib/deferrable-notification';
import { VIDEO_EDIT_RATES, type VideoEditDoc, type VideoEditRate } from '@/lib/video-edit-doc';
import { EDIT_EXPORT_DEFAULTS, filmToWrite, planEditExport, rateOfClip, type EditExportPlan, type EditExportSettings, type EditExportSide } from '@/lib/video-edit-export-plan';
import { removeFilmPieces } from '@/lib/video-edit-film-pieces';
import { filmRefusals, type FilmRefusal } from '@/lib/video-edit-film-refusals';
import { creationsOfFilm, readFilmCreations, type FilmCreations, type FilmCreationState } from '@/lib/video-edit-film-sources';
import { readVideoEdit, type VideoEditServiceResult } from '@/lib/video-edit-service';
import { planVideoEdit } from '@/lib/video-edit-time';

/**
 * A film of an edit that this server is asked to make (`video_edit_film_requests`), for a caller with no
 * browser: an agent over MCP. The page makes its own and asks for none here.
 *
 * What cannot be made here is refused before anything is asked for, by name. The rest waits in the table
 * for a run (`video-edit-film-run-service.ts`), which is woken behind the answer; whoever waits for the
 * film wakes one again where none came. What has lapsed is settled in the database by whichever function
 * looks next, so nothing runs on a clock.
 */

export const VIDEO_EDIT_FILM_ROUTE = '/api/cron/video-edit-film';

export const VIDEO_EDIT_FILM_LIMITS = {
  /** Films an account's agents may ask for in a UTC day, all together. */
  perDay: 20,
  /** Requests kept for an account. No fewer than a day's: what is pruned is not counted. */
  kept: 50,
  /** How often a run says that it is still at it. Two minutes unsaid and it is taken to be gone. */
  renewSeconds: 45,
} as const;

/** `EDIT_SERVER_FILMS_DISABLED=1`: no film is made here, and an edit's film is its page's to make, as before. */
export function areServerFilmsDisabled(env: Record<string, string | undefined> = process.env): boolean {
  const value = env.EDIT_SERVER_FILMS_DISABLED?.trim().toLowerCase();
  return value === '1' || value === 'true';
}

export type VideoEditFilmStatus = 'waiting' | 'making' | 'done' | 'failed';

/** Why there is no film, as a run says it. */
export const FILM_RUN_FAILURES = ['day_used', 'no_room', 'not_made_here', 'too_heavy', 'file_missing', 'too_long', 'make_failed', 'store_failed', 'storage_away', 'edit_deleted'] as const;
export type FilmRunFailure = (typeof FILM_RUN_FAILURES)[number];
/** And as the database does, where nobody was left to: no run began in ten minutes, or three were begun from the same place and none was heard of again. */
export const FILM_LAPSES = ['not_begun', 'maker_gone'] as const;

export interface VideoEditFilmRequest {
  id: string;
  /** Null once the edit was deleted: a film that is made stays, and so does the request. */
  editId: string | null;
  docVersion: number;
  status: VideoEditFilmStatus;
  /** Pictures the film has, once a run has counted them, and how many are made. */
  pictures: number | null;
  picturesDone: number;
  /** The finished creation. Null of one that is done: it was deleted since. */
  filmId: string | null;
  errorCode: string | null;
  createdAt: string;
  waitingSince: string;
}

export type FilmRequestRow = {
  id: string;
  user_id: string;
  edit_id: string | null;
  doc_version: number;
  side: number;
  fps: number;
  captions: boolean;
  doc?: unknown;
  status: VideoEditFilmStatus;
  pictures: number | null;
  pictures_done: number;
  pieces: string[];
  tries: number;
  film_id: string | null;
  error_code: string | null;
  created_at: string;
  waiting_since: string;
};

const toRequest = (row: FilmRequestRow): VideoEditFilmRequest => ({
  id: row.id,
  editId: row.edit_id,
  docVersion: row.doc_version,
  status: row.status,
  pictures: row.pictures,
  picturesDone: row.pictures_done,
  filmId: row.film_id,
  errorCode: row.error_code,
  createdAt: row.created_at,
  waitingSince: row.waiting_since,
});

type FunctionAnswer = { status?: string; request?: FilmRequestRow; replayed?: boolean; limit?: number; left?: string[] };

export type VideoEditFilmAsk =
  /** `replayed`: the key had asked for it, or the same film is on its way. */
  | { ok: true; request: VideoEditFilmRequest; replayed: true }
  | { ok: true; request: VideoEditFilmRequest; replayed: false; size: EditExportPlan }
  /** What of it only its creator's own computer can make. */
  | { ok: false; kind: 'refused'; why: FilmRefusal[]; docVersion: number }
  /** A creation the film shows or lets be heard has no file now. */
  | { ok: false; kind: 'creation'; generationId: string; why: Exclude<FilmCreationState, 'ready'> }
  /** This server makes no films now. */
  | { ok: false; kind: 'off' }
  /** Another film of the account is on its way: one at a time. */
  | { ok: false; kind: 'busy'; request: VideoEditFilmRequest }
  | { ok: false; kind: 'keyReused' }
  | { ok: false; kind: 'limit'; limit: number }
  /** The edit kept moving under the request. */
  | { ok: false; kind: 'moving' }
  | { ok: false; kind: 'service'; failure: Extract<VideoEditServiceResult<never>, { ok: false }> };

const FAILED: VideoEditFilmAsk = { ok: false, kind: 'service', failure: { ok: false, status: 500, body: { error: 'Failed to ask for the film.', code: 'EDIT_STORAGE_FAILED' } } };

/** What a film is cut by where the edit does not say: the rate of its first clip, as the page takes it. An edit no page has opened yet does not say. */
async function rateOfFirstClip(doc: VideoEditDoc, creations: FilmCreations): Promise<VideoEditRate | null> {
  const first = doc.shots.find(({ media }) => media === 'clip');
  if (first?.source.kind !== 'creation') return null;
  return creations.picturesASecondOf(first.source.id).then(rateOfClip, (error: unknown) => {
    logBackendWarning('failed_to_read_rate_of_edits_first_clip', { error });
    return null;
  });
}

/** Asks for the film of an edit as it stands now. */
export async function requestVideoEditFilm({ supabase, serviceClient, userId, editId, side = EDIT_EXPORT_DEFAULTS.side, fps, captions = true, requestKey, env = process.env, canWake = canWakeCronRoutes, readCreations = readFilmCreations }: {
  /** The caller's own client. An agent's is no session of Postgres's, so every read names the account as well. */
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  editId: string;
  side?: EditExportSide;
  /** Pictures a second. Without it, what the film is cut by. */
  fps?: VideoEditRate;
  captions?: boolean;
  /** Made once by whoever asks, and sent on every retry of it. */
  requestKey?: string;
  env?: Record<string, string | undefined>;
  canWake?: () => boolean;
  readCreations?: typeof readFilmCreations;
}): Promise<VideoEditFilmAsk> {
  if (areServerFilmsDisabled(env) || !canWake()) return { ok: false, kind: 'off' };
  if (requestKey) {
    // Before the edit is looked at: it may have changed since, and the film that was asked for is on its way all the same.
    const { data, error } = await serviceClient.from('video_edit_film_requests').select('id, edit_id, side, fps, captions').eq('user_id', userId).eq('request_key', requestKey).maybeSingle();
    if (error) {
      logBackendError('failed_to_read_video_edit_film_by_key', { error });
      return FAILED;
    }
    const before = data as Pick<FilmRequestRow, 'id' | 'edit_id' | 'side' | 'fps' | 'captions'> | null;
    if (before) {
      if (before.edit_id !== editId || before.side !== side || before.captions !== captions || (fps !== undefined && before.fps !== fps)) return { ok: false, kind: 'keyReused' };
      const read = await readVideoEditFilm({ serviceClient, userId, requestId: before.id });
      return read.ok ? { ok: true, request: read.request, replayed: true } : FAILED;
    }
  }
  const key = requestKey ?? randomUUID();
  // Twice at most: a save that lands between the read and the request is read once more.
  for (let tries = 0; tries < 2; tries++) {
    const read = await readVideoEdit({ supabase, userId, editId });
    if (!read.ok) return { ok: false, kind: 'service', failure: read };
    const { doc, docVersion } = read.body.edit;
    // Until its rate is known, by the slowest there is: what is refused then is refused at any.
    const known = fps ?? doc.rate;
    const early = filmRefusals(doc, { side, fps: known ?? VIDEO_EDIT_RATES[0], captions });
    if (early.length > 0) return { ok: false, kind: 'refused', why: early, docVersion };
    const ids = creationsOfFilm(filmToWrite(doc, captions));
    let creations: FilmCreations;
    try {
      creations = await readCreations({ serviceClient, userId, ids });
    } catch (error) {
      logBackendError('failed_to_read_creations_of_video_edit_film', { error });
      return FAILED;
    }
    for (const generationId of ids) {
      const state = creations.stateOf(generationId);
      if (state !== 'ready') return { ok: false, kind: 'creation', generationId, why: state };
    }
    const settings: EditExportSettings = { side, fps: known ?? (await rateOfFirstClip(doc, creations)) ?? EDIT_EXPORT_DEFAULTS.fps, captions };
    const why = filmRefusals(doc, settings);
    if (why.length > 0) return { ok: false, kind: 'refused', why, docVersion };
    const { data, error } = await serviceClient.rpc('request_video_edit_film', {
      p_user_id: userId,
      p_edit_id: editId,
      p_request_key: key,
      p_doc_version: docVersion,
      p_side: settings.side,
      p_fps: settings.fps,
      p_captions: captions,
      p_per_day: VIDEO_EDIT_FILM_LIMITS.perDay,
      p_keep: VIDEO_EDIT_FILM_LIMITS.kept,
    });
    const answer = data as FunctionAnswer | null;
    if (error || !answer) {
      logBackendError('failed_to_request_video_edit_film', { error });
      return FAILED;
    }
    if (answer.status === 'requested' && answer.request) {
      const request = toRequest(answer.request);
      if (answer.replayed === true) return { ok: true, request, replayed: true };
      // What earlier films of the account left lying, where a run that died was never followed by anybody who looked.
      if (answer.left?.length) await removeFilmPieces(serviceClient, answer.left).catch((cause: unknown) => logBackendWarning('failed_to_remove_film_pieces', { error: cause, requestId: request.id }));
      return { ok: true, request, replayed: false, size: planEditExport(doc.aspect, planVideoEdit(doc).length, settings) };
    }
    if (answer.status === 'busy' && answer.request) return { ok: false, kind: 'busy', request: toRequest(answer.request) };
    if (answer.status === 'key_reused') return { ok: false, kind: 'keyReused' };
    if (answer.status === 'limit') return { ok: false, kind: 'limit', limit: answer.limit ?? VIDEO_EDIT_FILM_LIMITS.perDay };
    if (answer.status === 'not_found') return { ok: false, kind: 'service', failure: { ok: false, status: 404, body: { error: 'Edit not found.', code: 'EDIT_NOT_FOUND' } } };
    if (answer.status !== 'version_moved') {
      logBackendError('unknown_answer_to_video_edit_film_request', { status: answer.status });
      return FAILED;
    }
  }
  return { ok: false, kind: 'moving' };
}

export type VideoEditFilmRead = { ok: true; request: VideoEditFilmRequest } | { ok: false; status: 404 | 500 };

/** One request as it stands now. */
export async function readVideoEditFilm({ serviceClient, userId, requestId }: { serviceClient: SupabaseClient; userId: string; requestId: string }): Promise<VideoEditFilmRead> {
  const { data, error } = await serviceClient.rpc('read_video_edit_film', { p_user_id: userId, p_request_id: requestId });
  const answer = data as FunctionAnswer | null;
  if (error || !answer) {
    logBackendError('failed_to_read_video_edit_film', { error });
    return { ok: false, status: 500 };
  }
  if (answer.status !== 'read' || !answer.request) return { ok: false, status: 404 };
  const { request } = answer;
  // A run that was gone left its pieces, and nobody else comes by.
  if (request.status === 'failed' && request.pieces.length > 0) await removeFilmPieces(serviceClient, request.pieces).catch((cause: unknown) => logBackendWarning('failed_to_remove_film_pieces', { error: cause, requestId }));
  return { ok: true, request: toRequest(request) };
}

const wakeRun = (requestId: string): Promise<CronRouteWakeOutcome> => wakeCronRoute({ route: VIDEO_EDIT_FILM_ROUTE, params: { request: requestId }, name: 'video edit film route' });

/** The pauses before a wake that was refused is sent again. */
const WAKE_AGAIN_MS = [1_000, 4_000] as const;

/** Starts a run for a request and does not wait for it to end. One that is not started is woken for again by whoever waits on the film, and one too many does nothing: the claim keeps a request to one run. */
export async function wakeFilmRun(requestId: string, wake: typeof wakeRun = wakeRun, pause: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms))): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      logBackendInfo('video_edit_film_wake', { outcome: await wake(requestId), requestId });
      return;
    } catch (error) {
      logBackendError('failed_to_wake_video_edit_film', { error, requestId });
      const wait = WAKE_AGAIN_MS[tries];
      if (wait === undefined) return;
      await pause(wait);
    }
  }
}

/** The same behind an answer; `atOnce` for a caller that is itself waiting on the film. */
export function wakeFilmRunAfter({ requestId, runAfterResponse, atOnce = false, wake = wakeRun }: { requestId: string; runAfterResponse: RunAfterResponse | undefined; atOnce?: boolean; wake?: typeof wakeRun }): void {
  // Queued even when it has gone out: the function then stays until the wake has been heard.
  const sent = atOnce ? wakeFilmRun(requestId, wake) : null;
  runAfterResponse?.(() => sent ?? wakeFilmRun(requestId, wake));
}
