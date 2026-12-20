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
import { parseCanonicalStorageLocation } from '@/lib/storage-ownership';

/**
 * The clips exported from a layout (plan decisions 3 and 7). The browser renders a shot, sends the
 * clip through the ordinary upload path (sign, upload, finalize), then records here which shot of
 * which version it was. The video creator opens on a record (`layout=<export id>`), read with
 * `readLayoutExport`.
 *
 * A record names staged uploads, and they stay ordinary uploads: the reclaim sweep removes one
 * that no run consumed, so a record can outlive its clip. Nothing here reads Storage.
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

const toRecord = (row: ExportRow): LayoutExportRecord => ({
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
});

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
  userId,
  projectId,
}: {
  supabase: SupabaseClient;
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
  return { ok: true, status: 200, body: { exports: ((data ?? []) as unknown as ExportRow[]).map(toRecord) } };
}

/** One export by its id alone, for the page the video creator opens on. Null when it is not the caller's. */
export async function readLayoutExport({
  supabase,
  userId,
  exportId,
}: {
  supabase: SupabaseClient;
  userId: string;
  exportId: string;
}): Promise<LayoutExportRecord | null> {
  if (!isLayoutRowId(exportId)) return null;
  const { data, error } = await supabase
    .from('layout_exports')
    .select(EXPORT_COLUMNS)
    .eq('id', exportId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logBackendError('failed_to_read_layout_export', { error });
    return null;
  }
  return data ? toRecord(data as unknown as ExportRow) : null;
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
  return { ok: true, status: 201, body: { export: toRecord(answer.export) } };
}
