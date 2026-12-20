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

/**
 * Which of these clips are still staged: the paths with an upload record of this account's whose
 * file has not been cleared. A path with no record was never uploaded, so it is not there either.
 * Null when the bookkeeping cannot be read: the caller must not guess.
 */
async function clipsStillStaged(
  serviceClient: SupabaseClient,
  userId: string,
  clipPaths: string[],
): Promise<Set<string> | null> {
  const byIntentPath = new Map(clipPaths.map((path) => [normalizeUploadIntentPath(path), path]));
  if (byIntentPath.size === 0) return new Set();
  const { data, error } = await serviceClient
    .from(MEDIA_UPLOAD_INTENTS_TABLE)
    .select('storage_path, storage_cleared_at')
    .eq('user_id', userId)
    .in('storage_path', [...byIntentPath.keys()]);
  if (error) {
    logBackendError('failed_to_read_layout_export_upload_records', { error });
    return null;
  }
  const staged = new Set<string>();
  for (const intent of (data ?? []) as Array<{ storage_path: string; storage_cleared_at: string | null }>) {
    const clipPath = byIntentPath.get(intent.storage_path);
    if (clipPath && intent.storage_cleared_at === null) staged.add(clipPath);
  }
  return staged;
}

const NOT_FOUND = {
  ok: false,
  status: 404,
  body: { error: 'Layout not found.', code: 'LAYOUT_NOT_FOUND' },
} as const;

const failed = (what: string) =>
  ({ ok: false, status: 500, body: { error: `Failed to ${what}.`, code: 'LAYOUT_STORAGE_FAILED' } }) as const;

const invalid = (field: string) =>
  ({
    ok: false,
    status: 400,
    body: { error: `The export's ${field} is missing or not allowed.`, code: 'LAYOUT_EXPORT_INVALID', field },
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
}): Promise<LayoutServiceResult<{ export: LayoutExportRecord }>> {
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
  if (answer.status !== 'recorded' || !answer.export) {
    logBackendError('unexpected_record_layout_export_answer', { status: answer.status });
    return failed('record the export');
  }
  // Just recorded: the browser finalized the clip's upload before it sent this.
  return { ok: true, status: 201, body: { export: toRecord(answer.export, true) } };
}
