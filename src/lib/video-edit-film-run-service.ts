import 'server-only';

import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { hasRoomToStage, stageServerBytes, type TryAgain } from '@/lib/agent-input-upload';
import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import { BackendRateLimitError, enforceBackendRateLimit } from '@/lib/backend-rate-limit';
import type { VideoEditDoc } from '@/lib/video-edit-doc';
import type { EditExportRate, EditExportSettings } from '@/lib/video-edit-export-plan';
import { StagingCapacityError } from '@/lib/staging-workspace';
import { parseCanonicalStorageLocation } from '@/lib/storage-ownership';
import { deleteReservedObjectAndConfirm } from '@/lib/upload-finalization';
import { FilmRefusedByFiles } from '@/lib/video-edit-film-files';
import { FilmStopped, joinFilm, makeFilmPiece } from '@/lib/video-edit-film-make';
import { filmPiecePath, removeFilmPieces, storeFilmPiece } from '@/lib/video-edit-film-pieces';
import { filmRefusals } from '@/lib/video-edit-film-refusals';
import { areServerFilmsDisabled, VIDEO_EDIT_FILM_LIMITS, wakeFilmRun, type FilmRequestRow, type FilmRunFailure } from '@/lib/video-edit-film-request-service';
import { saveVideoEditFilm, videoEditFilmId } from '@/lib/video-edit-film-service';
import { FilmFileMissing, FilmStorageAway } from '@/lib/video-edit-film-sources';
import { openFilmFiles, readFilmPiece } from '@/lib/video-edit-film-storage';

/**
 * One run of a film this server was asked for (`video-edit-film-request-service.ts`), in a function of
 * its own with five minutes. It takes the request by a claim it says again while it works, and makes the
 * pictures it has time for. Where the film is not whole by then, it stores them as a piece, hands the
 * request on and wakes the next run, which goes on from there. The last one lays the pieces end to end,
 * adds the sound, and keeps the film as "Save to Studio" keeps the page's: the same creation, by the same
 * service. A run that dies says nothing, and the next takes its place from the last piece. One that Storage
 * or the database did not answer gives the request back, and the next tries from there: three in a row.
 */

export type FilmRunOutcome =
  | { outcome: 'made'; filmId: string; pictures: number; bytes: number }
  | { outcome: 'handed_on'; picturesDone: number; pictures: number }
  /** Nothing was made of it in this run, for a reason that passes: another one tries. */
  | { outcome: 'given_back'; failure: FilmRunFailure }
  /** `busy`: this process is making another film, and wakes a run for the request once it has. `lost`: the claim passed to another while this one worked. */
  | { outcome: 'off' | 'busy' | 'not_found' | 'over' | 'taken' | 'lost' }
  | { outcome: 'failed'; failure: FilmRunFailure };

/** Where the route itself ends (its `maxDuration`), and any run with it. */
export const FILM_RUN_ENDS_MS = 300_000;
/** No picture is begun past here: the piece is still to be finished and stored. */
const PICTURES_UNTIL_MS = 190_000;
/** Past here the film is another run's to join: its files are read again for the sound, and the whole is stored. */
const JOIN_UNTIL_MS = 100_000;
/** No picture, sound or try is begun past here: what is left of the five minutes is for storing what there is, and for saying how it ended. */
const STOP_MS = 280_000;
/** The pauses before a call that failed is made again. */
const AGAIN_MS = [1_000, 4_000, 10_000] as const;
/** Runs in a row that may give a request back or die with it (`settle_video_edit_films`). The last says that there is no film. */
const MOST_TRIES = 3;
/** What did not answer a moment ago is left alone for so long before the next run is woken. */
const GIVEN_BACK_MS = 20_000;

/**
 * Films this server makes in a UTC day, for everybody together. An account's own day is 20
 * (`VIDEO_EDIT_FILM_LIMITS.perDay`), which bounds a creator and not the site. The longest film there may
 * be is about twenty minutes of one processor, so the most a day can come to is some 13 hours of it: about
 * 2 US dollars at Mumbai's published rates of 2026-12-24 (0.14 an hour, 0.0116 a GB-hour, 2 GB). What is read
 * out of Storage comes on top, at 0.09 a gigabyte: a clip comes here whenever the film comes back to it and it no
 * longer lies here, and once more for its sound. A film of ten clips is mostly under half a gigabyte, so a day of
 * them is under 2 dollars. None may bring more than 8 GB (`MOST_BROUGHT`, video-edit-film-make.ts), which bounds
 * the worst day at some 29.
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
  readPiece?: typeof readFilmPiece;
  stage?: typeof stageServerBytes;
  save?: typeof saveVideoEditFilm;
};

/** The film this process is making. A run is one processor's work: two at once would each take twice as long. One past the route's end is over. */
let making: { began: number } | null = null;
/** The requests that came while it was at work. */
const turnedAway = new Set<string>();

export async function runVideoEditFilm(input: RunInput): Promise<FilmRunOutcome> {
  if (areServerFilmsDisabled(input.env ?? process.env)) return { outcome: 'off' };
  const began = (input.now ?? Date.now)();
  if (making && began - making.began < FILM_RUN_ENDS_MS) {
    turnedAway.add(input.requestId);
    return { outcome: 'busy' };
  }
  turnedAway.delete(input.requestId);
  const mine = { began };
  making = mine;
  let result: FilmRunOutcome | null = null;
  try {
    result = await runOnce(input);
    return result;
  } finally {
    if (making === mine) making = null;
    // Once this process is free: the next run may well come to it.
    const wake = input.wake ?? wakeFilmRun;
    const waiting = [...turnedAway];
    turnedAway.clear();
    await Promise.all(waiting.map((id) => wake(id)));
    if (result?.outcome === 'handed_on') await wake(input.requestId);
    if (result?.outcome === 'given_back') {
      const left = FILM_RUN_ENDS_MS - ((input.now ?? Date.now)() - began) - 10_000;
      await (input.pause ?? defaultPause)(Math.max(0, Math.min(GIVEN_BACK_MS, left)));
      await wake(input.requestId);
    }
  }
}

const defaultPause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function runOnce({
  serviceClient, requestId, now = Date.now, pause = defaultPause,
  enforceRateLimit = enforceBackendRateLimit, hasRoom = hasRoomToStage, openFiles = openFilmFiles, makePiece = makeFilmPiece, join = joinFilm, readPiece = readFilmPiece, stage = stageServerBytes, save = saveVideoEditFilm,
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
  const clearPieces = (pieces: readonly string[]) => removeFilmPieces(serviceClient, pieces).catch((error: unknown) => logBackendWarning('failed_to_remove_film_pieces', { error, requestId }));
  const claimed = await say('claim_video_edit_film');
  if (!claimed) throw new Error('The film request could not be claimed.');
  if (claimed.status === 'over' && claimed.request?.status === 'failed') await clearPieces(claimed.request.pieces);
  if (claimed.status === 'taken' || claimed.status === 'over') return { outcome: claimed.status };
  const row = claimed.request;
  if (claimed.status !== 'claimed' || !row?.doc) return { outcome: 'not_found' };

  let isLost = false;
  let beaten: PromiseLike<void> = Promise.resolve();
  const beat = setInterval(() => {
    // One that cannot be said is said again at the next beat; a claim holds for two minutes.
    beaten = serviceClient.rpc('claim_video_edit_film', { p_user_id: userId, p_request_id: requestId, p_claim_token: claimToken, p_renew: true })
      .then(({ data, error }) => { if (!error && (data as Answer | null)?.status !== 'claimed') isLost = true; }, () => {});
  }, VIDEO_EDIT_FILM_LIMITS.renewSeconds * 1000);
  /** Before the request is let go of: a beat that came after would say that this run is still at it. */
  const stopBeating = async () => {
    clearInterval(beat);
    await beaten;
  };
  const fail = async (failure: FilmRunFailure): Promise<FilmRunOutcome> => {
    const ended = await say('finish_video_edit_film', { p_film_id: null, p_error_code: failure });
    if (ended?.status === 'finished') await clearPieces(row.pieces);
    return { outcome: 'failed', failure };
  };
  /** The request is another run's now, or over: its edit was deleted, or its account. What only this run knows of is cleared, and all of it where nobody goes on. */
  const lose = async (own: readonly string[] = []): Promise<FilmRunOutcome> => {
    const { data, error } = await serviceClient.from('video_edit_film_requests').select('status, pieces').eq('id', requestId).maybeSingle();
    const now = data as Pick<FilmRequestRow, 'status' | 'pieces'> | null;
    if (!error) await clearPieces(!now || now.status === 'failed' || now.status === 'done' ? [...row.pieces, ...own] : own.filter((piece) => !now.pieces.includes(piece)));
    return { outcome: 'lost' };
  };
  const handOn = (piece: string | null, picturesDone: number, pictures: number | null) => say('hand_on_video_edit_film', { p_pictures_from: row.pictures_done, p_piece: piece, p_pictures_done: picturesDone, p_pictures: pictures });
  /** What went wrong passes: the next run tries from the last piece, unless this was the last that may. */
  const giveBack = async (failure: FilmRunFailure): Promise<FilmRunOutcome> => {
    await stopBeating();
    if (row.tries >= MOST_TRIES) return fail(failure);
    const given = await handOn(null, row.pictures_done, row.pictures);
    // Where that was not heard either, the claim lapses, which comes to the same two minutes later.
    return given && given.status !== 'handed_on' ? lose() : { outcome: 'given_back', failure };
  };

  const mayGoOn = () => (isLost ? 'lost' : spent() >= STOP_MS ? 'out_of_time' : 'yes') as 'yes' | FilmStopped['why'];
  let files: Awaited<ReturnType<typeof openFilmFiles>> | null = null;
  try {
    const finish = async (filmId: string): Promise<boolean> => {
      const finished = await say('finish_video_edit_film', { p_film_id: filmId, p_error_code: null });
      if (finished?.status !== 'finished') return false;
      await clearPieces(row.pieces);
      return true;
    };
    if (row.tries > 1) {
      // One that kept the film and died before it said so left it by the request's own id.
      const { data } = await serviceClient.from('generations').select('id').eq('id', videoEditFilmId(userId, requestId)).eq('user_id', userId).maybeSingle();
      const kept = (data as { id: string } | null)?.id;
      if (kept) return (await finish(kept)) ? { outcome: 'made', filmId: kept, pictures: row.pictures ?? 0, bytes: 0 } : await lose();
    }

    const doc = row.doc as VideoEditDoc;
    const settings: EditExportSettings = { side: row.side, fps: row.fps as EditExportRate, captions: row.captions };
    // Said when it was asked for, and once more here: the code that makes it may be older or newer than the one that asked.
    if (filmRefusals(doc, settings).length > 0) return await fail('not_made_here');
    if (row.pieces.length === 0 && row.tries === 1) {
      const counted = await again(
        () => enforceRateLimit(serviceClient as never, { ...VIDEO_EDIT_FILM_DAY_LIMIT, key: 'site' }).then(() => 'counted' as const, (error: unknown) => (error instanceof BackendRateLimitError ? 'used' as const : { error })),
        (answer) => typeof answer === 'object',
      );
      if (counted === 'used') {
        logBackendWarning('video_edit_film_day_used', { limit: VIDEO_EDIT_FILM_DAY_LIMIT.limit });
        return await fail('day_used');
      }
      // Ended, and not given back: the next run would take it to be counted.
      if (counted !== 'counted') {
        logBackendError('video_edit_film_not_counted', { error: counted.error, requestId });
        return await fail('storage_away');
      }
      // Asked before the work, which is minutes, and not after it.
      if (!(await hasRoom(serviceClient, userId))) return await fail('no_room');
    }

    files = await openFiles({ serviceClient, userId, doc });
    const asked = { doc, settings, files, mayGoOn };
    /** What this run made and has not stored: the last of the film, where there is time to join it here. */
    let last: Buffer | null = null;
    if (row.pictures === null || row.pictures_done < row.pictures) {
      const { size, piece, next } = await makePiece({ ...asked, from: row.pictures_done, isTimeUp: () => spent() >= PICTURES_UNTIL_MS });
      if (next < size.frames || spent() >= JOIN_UNTIL_MS) {
        const to = filmPiecePath(userId, requestId, row.pieces.length, claimToken);
        const unkept = await again(() => storeFilmPiece(serviceClient, to, piece).then(() => null, (error: unknown) => ({ error })), (answer) => answer !== null);
        if (unkept) throw new FilmStorageAway('A piece of the film could not be stored.', unkept.error);
        await stopBeating();
        const handed = await handOn(to, next, size.frames);
        if (handed?.status === 'handed_on') return { outcome: 'handed_on', picturesDone: next, pictures: size.frames };
        // Whether it was heard is not known where no answer came: the piece stays, and the next run finds out.
        return handed ? await lose([to]) : { outcome: 'lost' };
      }
      last = piece;
    }

    const stored = row.pieces.map((piece) => async (): Promise<Uint8Array> => {
      const read = await again(() => readPiece(serviceClient, piece).then((bytes) => ({ bytes }), (error: unknown) => ({ error })), (answer) => 'error' in answer);
      if ('error' in read) throw read.error;
      return read.bytes;
    });
    const own = last;
    const { size, film } = await join({ ...asked, pieces: own ? [...stored, async () => own] : stored });
    const staged = await stage({ admin: serviceClient, userId, bytes: film, kind: 'video', contentType: 'video/mp4', fileName: 'film.mp4', again });
    if (!staged.ok) {
      logBackendError('video_edit_film_not_staged', { requestId, code: staged.code });
      return staged.code === 'UPLOAD_FAILED' ? await giveBack('store_failed') : await fail(staged.code === 'UPLOAD_BYTES_LIMIT' ? 'no_room' : 'store_failed');
    }
    // By the request's own id: a run that saved it and was never heard is followed by one that finds it. A try
    // that broke off may still hold the upload, which reads as being saved: that passes too.
    const passes = (answer: Awaited<ReturnType<typeof save>>) => !answer.ok && (answer.status >= 500 || answer.body.code === 'EDIT_FILM_BEING_SAVED');
    const saved = await again(
      () => save({ supabase: serviceClient, serviceClient, userId, editId: row.edit_id ?? '', input: { storagePath: staged.descriptor.storagePath, seconds: size.seconds, saveKey: requestId } }),
      passes,
    );
    if (!saved.ok) {
      logBackendError('video_edit_film_not_saved', { requestId, code: saved.body.code });
      // An upload somebody holds is let go of with its file: else it would keep its place in the account's own. By its
      // path within the bucket: Storage says "not there" of any other, which reads as gone.
      const upload = parseCanonicalStorageLocation(staged.descriptor.storagePath, { allowedBuckets: ['uploads'], ownerUserId: userId });
      if (upload) await deleteReservedObjectAndConfirm(serviceClient, upload.bucket, upload.filePath).catch((error: unknown) => logBackendWarning('failed_to_clear_upload_of_unsaved_edit_film', { error, requestId }));
      return passes(saved) ? await giveBack('store_failed') : await fail(saved.body.code === 'EDIT_NOT_FOUND' ? 'edit_deleted' : 'store_failed');
    }
    const filmId = saved.body.film.id;
    return (await finish(filmId)) ? { outcome: 'made', filmId, pictures: size.frames, bytes: film.length } : await lose();
  } catch (error) {
    if (error instanceof FilmStopped) return error.why === 'lost' ? await lose() : await fail('too_long');
    if (error instanceof FilmFileMissing) {
      logBackendWarning('video_edit_film_file_missing', { requestId, generationId: error.generationId, reason: error.message });
      return await fail('file_missing');
    }
    if (error instanceof FilmRefusedByFiles) return await fail(error.why);
    // The disk may be another request's for a moment: only where three in a row found no room is the film too heavy for it.
    if (error instanceof StagingCapacityError) return await giveBack('too_heavy');
    logBackendError('video_edit_film_failed', { error, requestId });
    return error instanceof FilmStorageAway ? await giveBack('storage_away') : await fail('make_failed');
  } finally {
    clearInterval(beat);
    await files?.close();
  }
}
