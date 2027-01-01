import 'server-only';

import { createHash } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import { EDITED_FILM_MODEL } from '@/lib/edited-film';
import { markMediaUploadIntentsConsumed } from '@/lib/media-upload-intents';
import { POST_VIDEO_MAX_UPLOAD_BYTES } from '@/lib/post-video-limits';
import { parseCanonicalStorageLocation } from '@/lib/storage-ownership';
import {
  abortNullableUploadByteConsumption,
  completeNullableUploadByteConsumption,
  isDefinitiveSupabaseMutationRejection,
  type UploadConsumptionClaim,
} from '@/lib/upload-byte-admission';
import { deleteReservedObjectAndConfirm, finalizeUploadForConsumption } from '@/lib/upload-finalization';
import { VIDEO_EDIT_LIMITS, isVideoEditRowId } from '@/lib/video-edit-doc';
import type { VideoEditServiceResult } from '@/lib/video-edit-service';
import { VIDEO_EDIT_WORDS } from '@/lib/video-edit-words';
import type { SavedVideoEditFilm, VideoEditApiErrorCode } from '@/lib/video-edits';

/**
 * "Save to Studio": a film an edit was exported to, kept as a creation of its creator's.
 *
 * The page makes the film and stages it as every upload is staged (sign, upload, finalize). Here the
 * file is copied, inside Storage, to where a creation's own file is kept, and a finished creation is
 * written for it: a video no model made (`edited-film.ts`), that cost nothing, named as the edit is.
 * From then on it is a creation: Studio lists it, a post or a run takes it by its id, and deleting it
 * takes its file along. Its poster, and its light copy where the file is not too large for one, are made
 * by the jobs that make every video's.
 *
 * The creation's id is made from the account and the key the page sends with every try of one save,
 * and its file is named by that id. So a save whose answer was lost finds what it made, and two at
 * once make one creation: the second meets the first one's hold on the upload, or its row.
 */

const UPLOADS_BUCKET = 'uploads';
const FILMS_BUCKET = 'generated_videos';
const FILM_TYPE = 'video/mp4';

type Saved = VideoEditServiceResult<{ film: SavedVideoEditFilm; replayed?: true }>;
type Refusal = Extract<Saved, { ok: false }>;

const refuse = (status: Refusal['status'], code: VideoEditApiErrorCode, error: string): Refusal => ({ ok: false, status, body: { error, code } });
const FAILED = refuse(500, 'EDIT_STORAGE_FAILED', 'Failed to save the film.');

/** The same shape as every other creation's id: account deletion reads ids of versions 1 to 5 (`agent-upload-publish-request.ts`). */
export function videoEditFilmId(userId: string, saveKey: string): string {
  const digest = createHash('sha256').update(JSON.stringify(['magicbooklet:video-edit-film:v1', userId, saveKey])).digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const isThere = (error: unknown): boolean => {
  const { statusCode, status, message } = (error ?? {}) as Record<string, unknown>;
  return String(statusCode ?? status) === '409' || (typeof message === 'string' && /already exists/iu.test(message));
};

type FilmRow = { id: string; title: string | null };

/** The longest a request can run. One that holds an upload for longer died holding it. */
const LONGEST_REQUEST_MS = 5 * 60 * 1000;

export async function saveVideoEditFilm({ supabase, serviceClient, userId, editId, input, admit }: {
  /** The caller's own client: which edit is theirs is row-level security's to say. */
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  editId: string;
  /** `saveKey`: a UUID the page made once for this film and sends on every try of its save. */
  input: { storagePath?: unknown; seconds?: unknown; saveKey?: unknown };
  /** Counts a film that is about to be saved, and throws where the day holds no more: one that is saved already is answered all the same. */
  admit?: () => Promise<void>;
}): Promise<Saved> {
  const key = typeof input.saveKey === 'string' ? input.saveKey.trim().toLowerCase() : null;
  if (!isVideoEditRowId(key)) return refuse(400, 'EDIT_REQUEST_INVALID', 'The Idempotency-Key of a film must be a UUID.');
  const { seconds } = input;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0 || seconds > VIDEO_EDIT_LIMITS.lengthS + 1) {
    return refuse(400, 'EDIT_REQUEST_INVALID', 'seconds must be how long the film is.');
  }
  const staged = typeof input.storagePath === 'string'
    ? parseCanonicalStorageLocation(input.storagePath, { allowedBuckets: [UPLOADS_BUCKET], ownerUserId: userId })
    : null;
  if (!staged) return refuse(400, 'EDIT_REQUEST_INVALID', 'The film must come from your uploads.');
  if (!isVideoEditRowId(editId)) return refuse(404, 'EDIT_NOT_FOUND', 'Edit not found.');

  const [edit, before] = await Promise.all([
    supabase.from('video_edits').select('id, title').eq('id', editId).eq('user_id', userId).maybeSingle(),
    readFilm(serviceClient, userId, videoEditFilmId(userId, key)),
  ]);
  if (edit.error || before.error) {
    logBackendError('failed_to_read_before_saving_edit_film', { error: edit.error ?? before.error });
    return FAILED;
  }
  if (before.film) {
    await clearUploadOfSavedFilm(serviceClient, userId, staged.filePath);
    return { ok: true, status: 200, body: { film: before.film, replayed: true } };
  }
  if (!edit.data) return refuse(404, 'EDIT_NOT_FOUND', 'Edit not found.');
  await admit?.();

  const name = (edit.data as { title: string }).title;
  const film: SavedVideoEditFilm = { id: videoEditFilmId(userId, key), title: name === VIDEO_EDIT_WORDS.list.untitled ? null : name };
  const filePath = `${userId}/film_${film.id}.mp4`;
  let claim: UploadConsumptionClaim | null = null;
  /** Set before each is made: one whose answer was lost may be there all the same. */
  let mayHaveCopy = false;
  let mayHaveRow = false;
  /**
   * Lets the upload go, so the next try of this save can take it. The copy goes first, and only while
   * no row can name it: every try writes the same file, and the next one may begin once the hold is gone.
   */
  const undo = async () => {
    if (mayHaveCopy && !mayHaveRow) {
      const { error } = await serviceClient.storage.from(FILMS_BUCKET).remove([filePath]);
      if (error) logBackendWarning('failed_to_remove_unsaved_edit_film', { error, filmId: film.id });
    }
    await abortNullableUploadByteConsumption(serviceClient, claim);
  };

  try {
    const upload = await finalizeUploadForConsumption(serviceClient, { bucket: UPLOADS_BUCKET, storagePath: staged.filePath, userId, disposition: 'delete' });
    if (!upload.ok) {
      if (upload.inUseSince) {
        if (Date.now() - Date.parse(upload.inUseSince) < LONGEST_REQUEST_MS) return refuse(409, 'EDIT_FILM_BEING_SAVED', 'This film is being saved. Try again in a moment.');
        // Nobody will let it go. Without its file the nightly reclaim does, and the film goes up again.
        await deleteReservedObjectAndConfirm(serviceClient, UPLOADS_BUCKET, staged.filePath);
        return refuse(400, 'EDIT_FILM_REFUSED', 'This film has to be uploaded again.');
      }
      if (upload.status === 500) return FAILED;
      // Used up or gone: another try of this save may have taken it since this one looked for its film.
      const { film: saved } = await readFilm(serviceClient, userId, film.id);
      return saved ? { ok: true, status: 200, body: { film: saved, replayed: true } } : refuse(400, 'EDIT_FILM_REFUSED', upload.error);
    }
    claim = upload.consumptionClaim;
    // One with no record of its own can neither be held nor says what it is.
    if (!claim || !upload.descriptor || upload.descriptor.contentType !== FILM_TYPE || upload.descriptor.sizeBytes > POST_VIDEO_MAX_UPLOAD_BYTES) {
      await undo();
      return refuse(400, 'EDIT_FILM_REFUSED', 'Only an MP4 film of up to 250 MB can be saved.');
    }

    mayHaveCopy = true;
    const copied = await serviceClient.storage.from(UPLOADS_BUCKET).copy(upload.canonicalPath, filePath, { destinationBucket: FILMS_BUCKET });
    // A try that copied and then died left it: the same film, by the same name.
    if (copied.error && !isThere(copied.error)) throw copied.error;

    const now = new Date().toISOString();
    mayHaveRow = true;
    const inserted = await serviceClient.from('generations').insert({
      id: film.id,
      user_id: userId,
      model: EDITED_FILM_MODEL,
      category: 'video',
      status: 'succeeded',
      cost: 0,
      prompt: '',
      title: film.title,
      output_url: `${FILMS_BUCKET}/${filePath}`,
      duration: Math.max(1, Math.round(seconds)),
      created_at: now,
      completed_at: now,
      workflow_settings: { videoEditId: editId },
    });
    if (inserted.error) {
      const known = await readFilm(serviceClient, userId, film.id);
      if (known.film) {
        // An earlier try of this save wrote it, and nobody heard. The file is its film's.
        await letGoOfUpload(serviceClient, userId, upload.canonicalPath, claim);
        return { ok: true, status: 200, body: { film: known.film, replayed: true } };
      }
      logBackendError('failed_to_save_edit_film', { error: inserted.error });
      // Whether the row was written is known only where the database refused it, and it is not there.
      // Else the copy stays: a row may name it, and the next try of this save finds out.
      if (!known.error && isDefinitiveSupabaseMutationRejection(inserted)) mayHaveRow = false;
      await undo();
      return FAILED;
    }

    await letGoOfUpload(serviceClient, userId, upload.canonicalPath, claim);
    return { ok: true, status: 201, body: { film } };
  } catch (error) {
    logBackendError('failed_to_save_edit_film', { error });
    await undo();
    return FAILED;
  }
}

async function readFilm(serviceClient: SupabaseClient, userId: string, filmId: string): Promise<{ film: SavedVideoEditFilm | null; error: unknown }> {
  const { data, error } = await serviceClient.from('generations').select('id, title').eq('id', filmId).eq('user_id', userId).maybeSingle();
  const row = data as FilmRow | null;
  return { film: row ? { id: row.id, title: row.title } : null, error };
}

/**
 * A save sent again finds the film, and maybe the upload too: the try that saved it ended before it
 * cleared it. One that is held yet keeps its hold, which ends with its file: the nightly reclaim
 * never deletes an upload whose use it cannot tell, and would count this one against the account for good.
 */
async function clearUploadOfSavedFilm(serviceClient: SupabaseClient, userId: string, filePath: string): Promise<void> {
  try {
    const upload = await finalizeUploadForConsumption(serviceClient, { bucket: UPLOADS_BUCKET, storagePath: filePath, userId, disposition: 'delete' });
    if (upload.ok) await letGoOfUpload(serviceClient, userId, upload.canonicalPath, upload.consumptionClaim);
    else if (upload.inUseSince) await deleteReservedObjectAndConfirm(serviceClient, UPLOADS_BUCKET, filePath);
  } catch (error) {
    logBackendWarning('failed_to_clear_upload_of_saved_edit_film', { error });
  }
}

/** The film is saved: what is left of its upload is cleared, and what cannot be is the nightly reclaim's. */
async function letGoOfUpload(serviceClient: SupabaseClient, userId: string, uploadPath: string, claim: UploadConsumptionClaim | null): Promise<void> {
  try {
    const storageCleared = await deleteReservedObjectAndConfirm(serviceClient, UPLOADS_BUCKET, uploadPath);
    // `generation_restore`: an upload that became a creation's own file, the one other way there is.
    await markMediaUploadIntentsConsumed(serviceClient, { storagePaths: [uploadPath], userId, consumedBy: 'generation_restore', storageCleared });
    const completed = await completeNullableUploadByteConsumption(serviceClient, { claim, disposition: 'delete' });
    if (!completed.ok) logBackendWarning('failed_to_settle_saved_edit_film_upload', { error: completed.error });
  } catch (error) {
    logBackendWarning('failed_to_settle_saved_edit_film_upload', { error });
  }
}
