import 'server-only';

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { hasRoomToStage, stageServerBytes, type TryAgain } from '@/lib/agent-input-upload';
import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import { BackendRateLimitError, enforceBackendRateLimit } from '@/lib/backend-rate-limit';
import type { VideoEditDoc } from '@/lib/video-edit-doc';
import type { EditExportRate, EditExportSettings } from '@/lib/video-edit-export-plan';
import { FilmStopped, joinFilm, makeFilmPiece } from '@/lib/video-edit-film-make';
import { filmPiecePath, removeFilmPieces, storeFilmPiece } from '@/lib/video-edit-film-pieces';
import { filmRefusals } from '@/lib/video-edit-film-refusals';
import { areServerFilmsDisabled, VIDEO_EDIT_FILM_LIMITS, wakeFilmRun, type FilmRequestRow, type FilmRunFailure } from '@/lib/video-edit-film-request-service';
import { saveVideoEditFilm } from '@/lib/video-edit-film-service';
import { FilmFileMissing, fileOfBytes, holdFilmPiece, openFilmFiles } from '@/lib/video-edit-film-storage';

/**
 * One run of a film this server was asked for (`video-edit-film-request-service.ts`), in a function of
 * its own with five minutes. It takes the request by a claim it says again while it works, and makes the
 * pictures it has time for. Where the film is not whole by then, it stores them as a piece, hands the
 * request on and wakes the next run, which goes on from there. The last one lays the pieces end to end,
 * adds the sound, and keeps the film as "Save to Studio" keeps the page's: the same creation, by the same
 * service. A run that dies says nothing, and the next takes its place from the last piece.
 */

export type FilmRunOutcome =
  | { outcome: 'made'; filmId: string; pictures: number; bytes: number }
  | { outcome: 'handed_on'; picturesDone: number; pictures: number }
  /** `busy`: this process is making another film, and the request is left for the next wake. `lost`: the claim passed to another while this one worked. */
  | { outcome: 'off' | 'busy' | 'not_found' | 'over' | 'taken' | 'lost' }
  | { outcome: 'failed'; failure: FilmRunFailure };

/** Where the route itself ends (its `maxDuration`), and any run with it. */
export const FILM_RUN_ENDS_MS = 300_000;
/** No picture is begun past here: the piece is still to be finished and stored. */
const PICTURES_UNTIL_MS = 190_000;
/** Past here the film is another run's to join: its files are read again for the sound, and the whole is stored. */
const JOIN_UNTIL_MS = 100_000;
/** A run stops here, whatever it is at, to say so. */
const STOP_MS = 280_000;
/** The pauses before a call that failed is made again. */
const AGAIN_MS = [1_000, 4_000, 10_000] as const;

/**
 * Films this server makes in a UTC day, for everybody together. An account's own day is 20
 * (`VIDEO_EDIT_FILM_LIMITS.perDay`), which bounds a creator and not the site. The longest film there may
 * be is about twenty minutes of one processor, so the most a day can come to is some 13 hours of it: about
 * 2 US dollars at Mumbai's published rates of 2026-12-24 (0.14 an hour, 0.0116 a GB-hour, 2 GB).
 */
export const VIDEO_EDIT_FILM_DAY_LIMIT = { scope: 'video-edit-film:site', limit: 40, windowSeconds: 24 * 60 * 60 } as const;

type Answer = { status?: string; request?: FilmRequestRow };

type RunInput = {
  serviceClient: SupabaseClient;
  requestId: string;
  env?: Record<string, string | undefined>;
  now?: () => number;
  pause?: (ms: number) => Promise<void>;
  wake?: (requestId: string) => Promise<void>;
  enforceRateLimit?: typeof enforceBackendRateLimit;
  hasRoom?: typeof hasRoomToStage;
  openFiles?: typeof openFilmFiles;
  makePiece?: typeof makeFilmPiece;
  join?: typeof joinFilm;
  stage?: typeof stageServerBytes;
  save?: typeof saveVideoEditFilm;
};

/** The film this process is making. A run is one processor's work: two at once would each take twice as long. One past the route's end is over. */
let making: { began: number } | null = null;

export async function runVideoEditFilm(input: RunInput): Promise<FilmRunOutcome> {
  if (areServerFilmsDisabled(input.env ?? process.env)) return { outcome: 'off' };
  const began = (input.now ?? Date.now)();
  if (making && began - making.began < FILM_RUN_ENDS_MS) return { outcome: 'busy' };
  const mine = { began };
  making = mine;
  let result: FilmRunOutcome;
  try {
    result = await runOnce(input);
  } finally {
    if (making === mine) making = null;
  }
  // Once this process is free: the next run may well come to it.
  if (result.outcome === 'handed_on') await (input.wake ?? wakeFilmRun)(input.requestId);
  return result;
}

async function runOnce({
  serviceClient, requestId, now = Date.now, pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  enforceRateLimit = enforceBackendRateLimit, hasRoom = hasRoomToStage, openFiles = openFilmFiles, makePiece = makeFilmPiece, join = joinFilm, stage = stageServerBytes, save = saveVideoEditFilm,
}: RunInput): Promise<FilmRunOutcome> {
  const began = now();
  const spent = () => now() - began;
  const again: TryAgain = async (ask, failed) => {
    for (let tries = 0; ; tries++) {
      const answer = await ask();
      const wait = AGAIN_MS[tries];
      if (!failed(answer) || wait === undefined || spent() + wait > STOP_MS) return answer;
      await pause(wait);
    }
  };
  const found = await serviceClient.from('video_edit_film_requests').select('user_id').eq('id', requestId).maybeSingle();
  if (found.error) throw found.error;
  if (!found.data) return { outcome: 'not_found' };
  const userId = (found.data as { user_id: string }).user_id;

  const claimToken = randomUUID();
  const say = async (name: string, more: Record<string, unknown> = {}): Promise<Answer | null> => {
    const { data, error } = await again(() => serviceClient.rpc(name, { p_user_id: userId, p_request_id: requestId, p_claim_token: claimToken, ...more }), (answer) => Boolean(answer.error));
    if (error) logBackendError('failed_to_say_how_video_edit_film_stands', { error, requestId, said: name });
    return error ? null : (data as Answer);
  };
  const claimed = await say('claim_video_edit_film');
  if (!claimed) throw new Error('The film request could not be claimed.');
  if (claimed.status === 'taken' || claimed.status === 'over') return { outcome: claimed.status };
  const row = claimed.request;
  if (claimed.status !== 'claimed' || !row?.doc) return { outcome: 'not_found' };

  const clearPieces = (pieces: readonly string[]) => removeFilmPieces(serviceClient, pieces).catch((error: unknown) => logBackendWarning('failed_to_remove_film_pieces', { error, requestId }));
  const fail = async (failure: FilmRunFailure): Promise<FilmRunOutcome> => {
    const ended = await say('finish_video_edit_film', { p_film_id: null, p_error_code: failure });
    if (ended?.status === 'finished') await clearPieces(row.pieces);
    return { outcome: 'failed', failure };
  };

  const doc = row.doc as VideoEditDoc;
  const settings: EditExportSettings = { side: row.side, fps: row.fps as EditExportRate, captions: row.captions };
  // Said when it was asked for, and once more here: the code that makes it may be older or newer than the one that asked.
  if (filmRefusals(doc, settings).length > 0) return fail('not_made_here');
  if (row.pieces.length === 0 && row.tries === 1) {
    try {
      await enforceRateLimit(serviceClient as never, { ...VIDEO_EDIT_FILM_DAY_LIMIT, key: 'site' });
    } catch (error) {
      if (!(error instanceof BackendRateLimitError)) throw error;
      logBackendWarning('video_edit_film_day_used', { limit: VIDEO_EDIT_FILM_DAY_LIMIT.limit });
      return fail('day_used');
    }
    // Asked before the work, which is minutes, and not after it.
    if (!(await hasRoom(serviceClient, userId))) return fail('no_room');
  }

  let isLost = false;
  let beaten: PromiseLike<void> = Promise.resolve();
  const beat = setInterval(() => {
    // One that cannot be said is said again at the next beat; a claim holds for two minutes.
    beaten = serviceClient.rpc('claim_video_edit_film', { p_user_id: userId, p_request_id: requestId, p_claim_token: claimToken })
      .then(({ data, error }) => { if (!error && (data as Answer | null)?.status !== 'claimed') isLost = true; }, () => {});
  }, VIDEO_EDIT_FILM_LIMITS.renewSeconds * 1000);
  /** Before the request is handed on: a beat that came after would take it back from the next run. */
  const stopBeating = async () => {
    clearInterval(beat);
    await beaten;
  };
  const mayGoOn = () => (isLost ? 'lost' : spent() >= STOP_MS ? 'out_of_time' : 'yes') as 'yes' | FilmStopped['why'];

  let files: Awaited<ReturnType<typeof openFilmFiles>> | null = null;
  /** What this run made and has not stored: the last of the film, where there is time to join it here. */
  let last: Awaited<ReturnType<typeof fileOfBytes>> | null = null;
  try {
    files = await openFiles({ serviceClient, userId, doc });
    const asked = { doc, settings, files, mayGoOn };
    if (row.pictures === null || row.pictures_done < row.pictures) {
      const { size, piece, next } = await makePiece({ ...asked, from: row.pictures_done, isTimeUp: () => spent() >= PICTURES_UNTIL_MS });
      if (next < size.frames || spent() >= JOIN_UNTIL_MS) {
        const to = filmPiecePath(userId, requestId, row.pieces.length, claimToken);
        await storeFilmPiece(serviceClient, to, piece);
        await stopBeating();
        const handed = await say('hand_on_video_edit_film', { p_piece: to, p_pictures_done: next, p_pictures: size.frames });
        if (handed?.status === 'handed_on') return { outcome: 'handed_on', picturesDone: next, pictures: size.frames };
        // Whether it was heard is not known where no answer came: the piece stays, and the next run finds out.
        if (handed) await clearPieces([to]);
        return { outcome: 'lost' };
      }
      last = await fileOfBytes(piece, 'last.mp4');
    }

    const stored = row.pieces.map((piece) => () => holdFilmPiece(serviceClient, userId, piece));
    const own = last;
    const { size, film } = await join({ ...asked, pieces: own ? [...stored, async () => ({ ...own.file, letGo: () => {} })] : stored });
    const staged = await stage({ admin: serviceClient, userId, bytes: film, kind: 'video', contentType: 'video/mp4', fileName: 'film.mp4', again });
    if (!staged.ok) {
      logBackendError('video_edit_film_not_staged', { requestId, code: staged.code });
      return await fail(staged.code === 'UPLOAD_BYTES_LIMIT' ? 'no_room' : 'store_failed');
    }
    // By the request's own id: a run that saved it and was never heard is followed by one that finds it.
    const saved = await again(
      () => save({ supabase: serviceClient, serviceClient, userId, editId: row.edit_id, input: { storagePath: staged.descriptor.storagePath, seconds: size.seconds, saveKey: requestId } }),
      (answer) => !answer.ok && answer.status >= 500,
    );
    if (!saved.ok) {
      logBackendError('video_edit_film_not_saved', { requestId, code: saved.body.code });
      return await fail('store_failed');
    }
    const filmId = saved.body.film.id;
    const finished = await say('finish_video_edit_film', { p_film_id: filmId, p_error_code: null });
    if (finished?.status !== 'finished') return { outcome: 'lost' };
    await clearPieces(row.pieces);
    return { outcome: 'made', filmId, pictures: size.frames, bytes: film.length };
  } catch (error) {
    if (error instanceof FilmStopped) return error.why === 'lost' ? { outcome: 'lost' } : await fail('too_long');
    if (error instanceof FilmFileMissing) {
      logBackendWarning('video_edit_film_file_missing', { requestId, generationId: error.generationId, reason: error.message });
      return await fail('file_missing');
    }
    logBackendError('video_edit_film_failed', { error, requestId });
    return await fail('make_failed');
  } finally {
    clearInterval(beat);
    await last?.end();
    await files?.close();
  }
}
