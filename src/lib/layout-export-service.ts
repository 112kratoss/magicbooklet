import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import { isLayoutRowId, type LayoutServiceResult } from '@/lib/layout-project-service';
import {
  LAYOUT_STORAGE_LIMITS,
  readLayoutExportInput,
  type LayoutExportClipType,
  type LayoutExportRecord,
} from '@/lib/layout-projects';
import { MEDIA_UPLOAD_INTENTS_TABLE, normalizeUploadIntentPath } from '@/lib/media-upload-staging-paths';
import { parseCanonicalStorageLocation } from '@/lib/storage-ownership';
import { UPLOAD_RESERVATIONS_TABLE } from '@/lib/upload-finalization';

/**
 * The clips exported from a layout (plan decisions 3 and 7). The browser renders a shot, sends the
 * clip through the ordinary upload path (sign, upload, finalize), then records here which shot of
 * which version it was. The video creator opens on a record (`layout=<export id>`), read with
 * `readLayoutExport`.
 *
 * A record names staged uploads, and they stay ordinary uploads: the reclaim sweep removes one
 * that no run consumed, and a run that takes its copy clears the staged file, so a record can
 * outlive its clip. A layout clip is cheap to make again and identical each time, so a record
 * whose clip is gone is not an error to hide: every read says so (`clipAvailable`, and the code
 * `LAYOUT_EXPORT_CLIP_GONE` on a read of one), and the studio and the video creator offer to
 * export the shot again. Whether a clip is there is read from the upload bookkeeping
 * (`media_upload_intents`), never from Storage.
 *
 * That bookkeeping is looked at when a record is made, too: a record names only files this
 * account signed an upload for, sent (the upload path finalized them against what Storage holds:
 * a path that was signed for and never sent is no file) and that are still staged, a video for the
 * clip and pictures for the stills, and says of the clip the size and type its upload was signed with. So the first
 * answer (`clipAvailable: true`) is as true as every later one. What the bookkeeping does not
 * hold, the record still takes on the caller's word (duration, frame count, frame size), so
 * whatever consumes a clip reads those from the file, not from here.
 *
 * A clip has one record, held by the table. Recording can be sent twice: the same clip for the
 * same layout answers the record it already has (200, `replayed`), as it was first described,
 * and writes nothing. The same clip for another layout is refused (`LAYOUT_EXPORT_CLIP_IN_USE`).
 */

/** The one bucket an export's files may be in: where the upload path stages a creator's files. */
const EXPORT_BUCKETS = ['uploads'] as const;

const EXPORT_COLUMNS =
  'id, project_id, doc_version, scene_id, shot_id, duration_s, fps, aspect, width, height, frame_count, ' +
  'clip_path, clip_content_type, clip_bytes, first_frame_path, last_frame_path, created_at';

type ExportRow = {
  id: string;
  project_id: string;
  doc_version: number;
  scene_id: string;
  shot_id: string;
  // A numeric column: PostgREST answers it as a number, a function's jsonb as a number too.
  duration_s: number | string;
  fps: number;
  aspect: string;
  width: number;
  height: number;
  frame_count: number;
  clip_path: string;
  clip_content_type: LayoutExportClipType;
  clip_bytes: number | string;
  first_frame_path: string | null;
  last_frame_path: string | null;
  created_at: string;
};

const toRecord = (row: ExportRow, clipAvailable: boolean): LayoutExportRecord => ({
  id: row.id,
  projectId: row.project_id,
  docVersion: row.doc_version,
  sceneId: row.scene_id,
  shotId: row.shot_id,
  durationS: Number(row.duration_s),
  fps: row.fps,
  aspect: row.aspect,
  width: row.width,
  height: row.height,
  frameCount: row.frame_count,
  clipPath: row.clip_path,
  clipContentType: row.clip_content_type,
  clipBytes: Number(row.clip_bytes),
  firstFramePath: row.first_frame_path,
  lastFramePath: row.last_frame_path,
  createdAt: row.created_at,
  clipAvailable,
});

type StagedUpload = {
  kind: string;
  /** What the upload was signed with: its type, and its size where the client said one. */
  contentType: string | null;
  declaredBytes: number | null;
};

/**
 * The staged uploads behind these paths: each path with an upload record of this account's whose
 * file has not been cleared. A path with no record was never uploaded, so it is not there either.
 * Null when the bookkeeping cannot be read: the caller must not guess.
 */
async function stagedUploads(
  serviceClient: SupabaseClient,
  userId: string,
  paths: string[],
): Promise<Map<string, StagedUpload> | null> {
  const byIntentPath = new Map(paths.map((path) => [normalizeUploadIntentPath(path), path]));
  const staged = new Map<string, StagedUpload>();
  if (byIntentPath.size === 0) return staged;
  const { data, error } = await serviceClient
    .from(MEDIA_UPLOAD_INTENTS_TABLE)
    .select('storage_path, kind, content_type, declared_bytes, storage_cleared_at')
    .eq('user_id', userId)
    .in('storage_path', [...byIntentPath.keys()]);
  if (error) {
    logBackendError('failed_to_read_layout_export_upload_records', { error });
    return null;
  }
  type Intent = {
    storage_path: string;
    kind?: string | null;
    content_type?: string | null;
    declared_bytes?: number | string | null;
    storage_cleared_at: string | null;
  };
  for (const intent of (data ?? []) as Intent[]) {
    const path = byIntentPath.get(intent.storage_path);
    if (!path || intent.storage_cleared_at !== null) continue;
    staged.set(path, {
      kind: intent.kind ?? '',
      contentType: intent.content_type ?? null,
      declaredBytes: intent.declared_bytes == null ? null : Number(intent.declared_bytes),
    });
  }
  return staged;
}

/** What the upload path calls an upload whose file it has seen in Storage and checked. */
const SENT_STATES: ReadonlySet<string> = new Set(['finalized', 'consuming', 'consumed']);

/**
 * Which of these paths hold a file that was sent. Signing for an upload writes its bookkeeping
 * row at once, and the file may never follow: only the upload path's own record of it
 * (`upload_byte_reservations`) says that it arrived, once the upload was finalized against what
 * Storage holds. Null when that cannot be read: the caller must not guess.
 */
async function uploadsThatArrived(serviceClient: SupabaseClient, userId: string, paths: string[]): Promise<Set<string> | null> {
  const byStoragePath = new Map(paths.map((path) => [normalizeUploadIntentPath(path), path]));
  const arrived = new Set<string>();
  if (byStoragePath.size === 0) return arrived;
  const { data, error } = await serviceClient
    .from(UPLOAD_RESERVATIONS_TABLE)
    .select('storage_path, finalization_status, released_at')
    .eq('user_id', userId)
    .eq('bucket_id', EXPORT_BUCKETS[0])
    .in('storage_path', [...byStoragePath.keys()]);
  if (error) {
    logBackendError('failed_to_read_layout_export_upload_reservations', { error });
    return null;
  }
  type Reservation = { storage_path: string; finalization_status?: string | null; released_at?: string | null };
  for (const reservation of (data ?? []) as Reservation[]) {
    const path = byStoragePath.get(reservation.storage_path);
    if (path && reservation.released_at == null && SENT_STATES.has(reservation.finalization_status ?? '')) arrived.add(path);
  }
  return arrived;
}

/** Which of these clips are still staged. Null when the bookkeeping cannot be read. */
async function clipsStillStaged(
  serviceClient: SupabaseClient,
  userId: string,
  clipPaths: string[],
): Promise<Set<string> | null> {
  const staged = await stagedUploads(serviceClient, userId, clipPaths);
  return staged && new Set(staged.keys());
}

/** A content type without its parameters: `video/webm; codecs=vp9` is `video/webm`. */
const baseType = (contentType: string): string => contentType.split(';')[0]!.trim().toLowerCase();

const NOT_FOUND = {
  ok: false,
  status: 404,
  body: { error: 'Layout not found.', code: 'LAYOUT_NOT_FOUND' },
} as const;

const failed = (what: string) =>
  ({ ok: false, status: 500, body: { error: `Failed to ${what}.`, code: 'LAYOUT_STORAGE_FAILED' } }) as const;

const invalid = (field: string, problem = 'is missing or not allowed') =>
  ({
    ok: false,
    status: 400,
    body: { error: `The export's ${field} ${problem}.`, code: 'LAYOUT_EXPORT_INVALID', field },
  }) as const;

/** A staged upload of this account's, as `uploads/<user id>/…`, or null. */
function ownStagedUpload(path: string, userId: string): string | null {
  const location = parseCanonicalStorageLocation(path, { allowedBuckets: EXPORT_BUCKETS, ownerUserId: userId });
  return location ? `${location.bucket}/${location.filePath}` : null;
}

export async function listLayoutExports({
  supabase,
  serviceClient,
  userId,
  projectId,
}: {
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  projectId: string;
}): Promise<LayoutServiceResult<{ exports: LayoutExportRecord[] }>> {
  if (!isLayoutRowId(projectId)) return NOT_FOUND;
  const project = await supabase
    .from('layout_projects')
    .select('id')
    .eq('id', projectId)
    .eq('user_id', userId)
    .maybeSingle();
  if (project.error) {
    logBackendError('failed_to_read_layout_project_for_exports', { error: project.error });
    return failed('load the exports');
  }
  if (!project.data) return NOT_FOUND;

  const { data, error } = await supabase
    .from('layout_exports')
    .select(EXPORT_COLUMNS)
    .eq('project_id', projectId)
    .eq('user_id', userId)
    .order('created_at', { ascending: false })
    .limit(LAYOUT_STORAGE_LIMITS.exportsKept);
  if (error) {
    logBackendError('failed_to_list_layout_exports', { error });
    return failed('load the exports');
  }
  const rows = (data ?? []) as unknown as ExportRow[];
  const staged = await clipsStillStaged(serviceClient, userId, rows.map((row) => row.clip_path));
  if (!staged) return failed('load the exports');
  return {
    ok: true,
    status: 200,
    body: { exports: rows.map((row) => toRecord(row, staged.has(row.clip_path))) },
  };
}

/**
 * One export by its id alone: what the video creator opens on (`layout=<export id>`), and what
 * the studio asks before it hands a clip over. Three answers a caller must tell apart: the export
 * with its clip (200); the export whose clip is gone (410 `LAYOUT_EXPORT_CLIP_GONE`, with the
 * record, so the shot can be exported again); and no such export of the caller's (404).
 */
export async function readLayoutExport({
  supabase,
  serviceClient,
  userId,
  exportId,
  projectId,
}: {
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  exportId: string;
  /** When given, the export must be of this layout. */
  projectId?: string;
}): Promise<LayoutServiceResult<{ export: LayoutExportRecord }>> {
  const notFound = {
    ok: false,
    status: 404,
    body: { error: 'Export not found.', code: 'LAYOUT_EXPORT_NOT_FOUND' },
  } as const;
  if (!isLayoutRowId(exportId) || (projectId !== undefined && !isLayoutRowId(projectId))) return notFound;

  let query = supabase.from('layout_exports').select(EXPORT_COLUMNS).eq('id', exportId).eq('user_id', userId);
  if (projectId !== undefined) query = query.eq('project_id', projectId);
  const { data, error } = await query.maybeSingle();
  if (error) {
    logBackendError('failed_to_read_layout_export', { error });
    return failed('load the export');
  }
  if (!data) return notFound;

  const row = data as unknown as ExportRow;
  const staged = await clipsStillStaged(serviceClient, userId, [row.clip_path]);
  if (!staged) return failed('load the export');
  if (!staged.has(row.clip_path)) {
    return {
      ok: false,
      status: 410,
      body: {
        error: 'This export’s clip is no longer stored. Export the shot again.',
        code: 'LAYOUT_EXPORT_CLIP_GONE',
        export: toRecord(row, false),
      },
    };
  }
  return { ok: true, status: 200, body: { export: toRecord(row, true) } };
}

export async function recordLayoutExport({
  serviceClient,
  userId,
  projectId,
  input,
}: {
  serviceClient: SupabaseClient;
  userId: string;
  projectId: string;
  input: unknown;
}): Promise<LayoutServiceResult<{ export: LayoutExportRecord; replayed?: true }>> {
  if (!isLayoutRowId(projectId)) return NOT_FOUND;
  const read = readLayoutExportInput(input);
  if (!read.ok) return invalid(read.field);

  // Every file the record names is a staged upload of this account's own, in the upload bucket.
  const clipPath = ownStagedUpload(read.input.clipPath, userId);
  if (!clipPath) return invalid('clipPath');
  const frames: Record<'firstFramePath' | 'lastFramePath', string | null> = {
    firstFramePath: null,
    lastFramePath: null,
  };
  for (const field of ['firstFramePath', 'lastFramePath'] as const) {
    const given = read.input[field];
    if (given === null || given === undefined) continue;
    const owned = ownStagedUpload(given, userId);
    if (!owned) return invalid(field);
    frames[field] = owned;
  }

  // And each is a file that was uploaded and is still there, of the kind the record says it is.
  const stills = [frames.firstFramePath, frames.lastFramePath].filter((path): path is string => path !== null);
  const staged = await stagedUploads(serviceClient, userId, [clipPath, ...stills]);
  if (!staged) return failed('record the export');
  const arrived = await uploadsThatArrived(serviceClient, userId, [clipPath, ...stills]);
  if (!arrived) return failed('record the export');
  const clip = staged.get(clipPath);
  if (!clip || clip.kind !== 'video' || !arrived.has(clipPath)) return invalid('clipPath', 'is not a video you uploaded, or is no longer stored');
  if (clip.contentType !== null && baseType(clip.contentType) !== read.input.clipContentType) {
    return invalid('clipContentType', 'is not the type the clip was uploaded as');
  }
  if (clip.declaredBytes !== null && clip.declaredBytes !== read.input.clipBytes) {
    return invalid('clipBytes', 'is not the size the clip was uploaded as');
  }
  for (const field of ['firstFramePath', 'lastFramePath'] as const) {
    const path = frames[field];
    if (path !== null && (staged.get(path)?.kind !== 'image' || !arrived.has(path))) {
      return invalid(field, 'is not a picture you uploaded, or is no longer stored');
    }
  }

  const { data, error } = await serviceClient.rpc('record_layout_export', {
    p_user_id: userId,
    p_project_id: projectId,
    p_doc_version: read.input.docVersion,
    p_scene_id: read.input.sceneId,
    p_shot_id: read.input.shotId,
    p_duration_s: read.input.durationS,
    p_fps: read.input.fps,
    p_aspect: read.input.aspect,
    p_width: read.input.width,
    p_height: read.input.height,
    p_frame_count: read.input.frameCount,
    p_clip_path: clipPath,
    p_clip_content_type: read.input.clipContentType,
    p_clip_bytes: read.input.clipBytes,
    p_first_frame_path: frames.firstFramePath,
    p_last_frame_path: frames.lastFramePath,
    p_keep: LAYOUT_STORAGE_LIMITS.exportsKept,
  });
  const answer = data as ({ status?: string; export?: ExportRow } & Record<string, unknown>) | null;

  if (error || !answer) {
    logBackendError('failed_to_record_layout_export', { error });
    return failed('record the export');
  }
  if (answer.status === 'not_found') return NOT_FOUND;
  if (answer.status === 'version_unknown') {
    return {
      ok: false,
      status: 409,
      body: {
        error: 'The export is of a version of the layout that was never saved. Save the layout, then export.',
        code: 'LAYOUT_EXPORT_VERSION_UNKNOWN',
        docVersion: answer.doc_version,
      },
    };
  }
  if (answer.status === 'clip_taken') {
    return {
      ok: false,
      status: 409,
      body: {
        error: 'This clip is already recorded as an export of another layout. Export the shot again.',
        code: 'LAYOUT_EXPORT_CLIP_IN_USE',
      },
    };
  }
  if (answer.status !== 'recorded' || !answer.export) {
    logBackendError('unexpected_record_layout_export_answer', { status: answer.status });
    return failed('record the export');
  }
  if (answer.replayed === true) {
    // This clip was recorded for this layout before, and that answer was lost: the record it has.
    return { ok: true, status: 200, body: { export: toRecord(answer.export, true), replayed: true } };
  }
  // The clip's upload was read a moment ago and its file was there.
  return { ok: true, status: 201, body: { export: toRecord(answer.export, true) } };
}
