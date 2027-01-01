import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import { LayoutDocTooDeepError, layoutDocBytes } from '@/lib/layout-projects';
import {
  VIDEO_EDIT_LIMITS,
  createVideoEditDoc,
  isVideoEditRowId,
  isVideoEditText,
  summarizeVideoEditDoc,
  validateVideoEditDoc,
  type VideoEditDoc,
  type VideoEditIssue,
  type VideoEditSummary,
} from '@/lib/video-edit-doc';
import type { StoredVideoEdit, VideoEditApiErrorCode, VideoEditListItem, VideoEditVersion } from '@/lib/video-edits';

/**
 * Edits in storage: the list, one edit, a create, a save and a delete, and the versions of an edit
 * that were kept. The routes of `/api/edits` are thin layers over these.
 *
 * Two clients, on purpose, as for layouts. Reads use the caller's own (`supabase`), so row-level
 * security decides what an account can see whatever this file asks for. Writes use the service role
 * and, but for a delete, only the three functions of the `video_edits` migration: a document is checked
 * here first, and no client role can write the row past it.
 */

export type VideoEditServiceResult<Body> =
  | { ok: true; status: 200 | 201; body: Body }
  | {
      ok: false;
      status: 400 | 404 | 409 | 413 | 422 | 500;
      body: { error: string; code: VideoEditApiErrorCode } & Record<string, unknown>;
    };

type Refusal = Extract<VideoEditServiceResult<never>, { ok: false }>;

const refuse = (status: Refusal['status'], code: VideoEditApiErrorCode, error: string, extra: Record<string, unknown> = {}): Refusal => (
  { ok: false, status, body: { error, code, ...extra } }
);
const NOT_FOUND = refuse(404, 'EDIT_NOT_FOUND', 'Edit not found.');
const failed = (what: string): Refusal => refuse(500, 'EDIT_STORAGE_FAILED', `Failed to ${what}.`);
const tooLarge = (): Refusal => refuse(413, 'EDIT_TOO_LARGE', 'This edit is too large to save.', { limit: VIDEO_EDIT_LIMITS.docBytes });

/** The table's own size check: the server counts the same bytes and refuses first, so this is only if the two ever disagree. */
const refusedForSize = (error: unknown): boolean => {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return code === '23514' && typeof message === 'string' && message.includes('doc_bytes');
};

const LIST_COLUMNS = 'id, title, doc_version, summary, created_at, updated_at';
const EDIT_COLUMNS = `${LIST_COLUMNS}, doc`;

type EditRow = {
  id: string;
  title: string;
  doc_version: number;
  summary: Partial<VideoEditSummary> | null;
  created_at: string;
  updated_at: string;
  doc?: unknown;
};

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const toSummary = (summary: EditRow['summary']): VideoEditSummary => ({
  shots: count(summary?.shots),
  seconds: count(summary?.seconds),
  cover: isVideoEditRowId(summary?.cover) ? summary.cover : null,
});
const toListItem = (row: EditRow): VideoEditListItem => ({
  id: row.id,
  title: row.title,
  docVersion: row.doc_version,
  summary: toSummary(row.summary),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

type CheckedDoc = { ok: true; doc: VideoEditDoc; summary: VideoEditSummary } | { ok: false; refusal: Refusal };

/** A document a page wants stored: under the size cap, named by `title` when one is given, and an edit by the rules. */
function checkDoc(candidate: unknown, title: string | undefined): CheckedDoc {
  const no = (refusal: Refusal): CheckedDoc => ({ ok: false, refusal });
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return no(refuse(400, 'EDIT_REQUEST_INVALID', 'doc must be an edit document.'));
  }
  const named = title === undefined ? candidate : { ...candidate, name: title };
  const invalid = (issues: VideoEditIssue[]) => no(refuse(422, 'EDIT_INVALID', 'The document is not a valid edit.', { issues }));
  try {
    // The bytes the database will hold it in, not the bytes it was sent in.
    if (layoutDocBytes(named) > VIDEO_EDIT_LIMITS.docBytes) return no(tooLarge());
  } catch (error) {
    if (!(error instanceof LayoutDocTooDeepError)) throw error;
    return invalid([{ path: '$', message: 'is nested deeper than an edit is' }]);
  }
  const issues = validateVideoEditDoc(named);
  if (issues.length > 0) return invalid(issues);
  const doc = named as VideoEditDoc;
  return { ok: true, doc, summary: summarizeVideoEditDoc(doc) };
}

function checkTitle(title: unknown): { ok: true; title: string | undefined } | { ok: false; refusal: Refusal } {
  if (title === undefined) return { ok: true, title: undefined };
  const trimmed = typeof title === 'string' ? title.trim() : title;
  if (isVideoEditText(trimmed, VIDEO_EDIT_LIMITS.nameLength)) return { ok: true, title: trimmed };
  return { ok: false, refusal: refuse(400, 'EDIT_REQUEST_INVALID', `title must be 1 to ${VIDEO_EDIT_LIMITS.nameLength} characters of plain text.`) };
}

const isVersion = (value: unknown): value is number => (
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 2 ** 31 - 1
);

type FunctionAnswer = { status?: string } & Record<string, unknown>;

export async function listVideoEdits({ supabase, userId }: { supabase: SupabaseClient; userId: string }): Promise<VideoEditServiceResult<{ edits: VideoEditListItem[]; limit: number }>> {
  const { data, error } = await supabase
    .from('video_edits')
    .select(LIST_COLUMNS)
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(VIDEO_EDIT_LIMITS.editsPerAccount);
  if (error) {
    logBackendError('failed_to_list_video_edits', { error });
    return failed('load your edits');
  }
  return { ok: true, status: 200, body: { edits: ((data ?? []) as EditRow[]).map(toListItem), limit: VIDEO_EDIT_LIMITS.editsPerAccount } };
}

async function readRow(supabase: SupabaseClient, userId: string, editId: string, columns: string): Promise<{ row: EditRow | null; error: unknown }> {
  if (!isVideoEditRowId(editId)) return { row: null, error: null };
  const { data, error } = await supabase.from('video_edits').select(columns).eq('id', editId).eq('user_id', userId).maybeSingle();
  return { row: (data as EditRow | null) ?? null, error };
}

export async function readVideoEdit({ supabase, userId, editId }: { supabase: SupabaseClient; userId: string; editId: string }): Promise<VideoEditServiceResult<{ edit: StoredVideoEdit }>> {
  const { row, error } = await readRow(supabase, userId, editId, EDIT_COLUMNS);
  if (error) {
    logBackendError('failed_to_read_video_edit', { error });
    return failed('load the edit');
  }
  if (!row) return NOT_FOUND;
  return { ok: true, status: 200, body: { edit: { ...toListItem(row), doc: row.doc as VideoEditDoc } } };
}

/** Why a document would not be stored, or null where it would be: for a caller that has something to do before it saves. */
export function refusalOfVideoEdit(doc: VideoEditDoc, title?: string): Refusal | null {
  const named = checkTitle(title);
  if (!named.ok) return named.refusal;
  const checked = checkDoc(doc, named.title);
  return checked.ok ? null : checked.refusal;
}

const noRoomForAnother = (): Refusal => (
  refuse(409, 'EDIT_LIMIT_REACHED', `You can keep ${VIDEO_EDIT_LIMITS.editsPerAccount} edits. Delete one to make another.`, { limit: VIDEO_EDIT_LIMITS.editsPerAccount })
);

/**
 * What a create would be answered with whatever it carries: the edit its key had made already, or that the
 * account has no room for another. Null where it would be looked at. The create itself decides again; this
 * is asked first by a caller that has work to do before it has a document to send.
 */
export async function standingAnswerToCreate({ serviceClient, userId, createKey }: {
  serviceClient: SupabaseClient;
  userId: string;
  createKey?: string;
}): Promise<{ ok: true; edit: StoredVideoEdit } | Refusal | null> {
  const edits = () => serviceClient.from('video_edits');
  if (createKey !== undefined && isVideoEditRowId(createKey)) {
    const { data, error } = await edits().select(EDIT_COLUMNS).eq('user_id', userId).eq('create_key', createKey.toLowerCase()).maybeSingle();
    if (error) {
      logBackendError('failed_to_look_up_video_edit_key', { error });
      return failed('create the edit');
    }
    const row = data as EditRow | null;
    if (row) return { ok: true, edit: { ...toListItem(row), doc: row.doc as VideoEditDoc } };
  }
  const { data, error } = await edits().select('id').eq('user_id', userId).limit(VIDEO_EDIT_LIMITS.editsPerAccount);
  if (error) {
    logBackendError('failed_to_count_video_edits', { error });
    return failed('create the edit');
  }
  return (data ?? []).length >= VIDEO_EDIT_LIMITS.editsPerAccount ? noRoomForAnother() : null;
}

export async function createVideoEdit({ serviceClient, userId, input }: {
  serviceClient: SupabaseClient;
  userId: string;
  /** `createKey`: a UUID the page made once for this new edit and sends on every retry of its create. */
  input: { title?: unknown; doc?: unknown; createKey?: unknown };
}): Promise<VideoEditServiceResult<{ edit: StoredVideoEdit; replayed?: true }>> {
  const key = typeof input.createKey === 'string' ? input.createKey.trim().toLowerCase() : input.createKey ?? null;
  if (key !== null && !isVideoEditRowId(key)) return refuse(400, 'EDIT_REQUEST_INVALID', 'The Idempotency-Key of a new edit must be a UUID.');
  const title = checkTitle(input.title);
  if (!title.ok) return title.refusal;
  const checked = checkDoc(input.doc === undefined ? createVideoEditDoc() : input.doc, title.title);
  if (!checked.ok) return checked.refusal;

  const { data, error } = await serviceClient.rpc('create_video_edit', {
    p_user_id: userId,
    p_create_key: key,
    p_title: checked.doc.name,
    p_doc: checked.doc,
    p_summary: checked.summary,
    p_max_edits: VIDEO_EDIT_LIMITS.editsPerAccount,
  });
  const answer = data as FunctionAnswer | null;
  if (error || !answer) {
    if (refusedForSize(error)) return tooLarge();
    logBackendError('failed_to_create_video_edit', { error });
    return failed('create the edit');
  }
  if (answer.status === 'limit') return noRoomForAnother();
  // This key already made an edit: the first create landed and its answer was lost. It is answered
  // as it is stored now, and the page saves on from there.
  const exists = answer.status === 'exists';
  if ((!exists && answer.status !== 'created') || typeof answer.id !== 'string') {
    logBackendError('unexpected_create_video_edit_answer', { status: answer.status });
    return failed('create the edit');
  }
  const row: EditRow = {
    id: answer.id,
    title: exists ? (answer.title as string) : checked.doc.name,
    doc_version: answer.doc_version as number,
    summary: exists ? (answer.summary as EditRow['summary']) : checked.summary,
    created_at: answer.created_at as string,
    updated_at: answer.updated_at as string,
  };
  return {
    ok: true,
    status: exists ? 200 : 201,
    body: { edit: { ...toListItem(row), doc: exists ? (answer.doc as VideoEditDoc) : checked.doc }, ...(exists ? { replayed: true as const } : {}) },
  };
}

/**
 * Saves an edit. `docVersion` is the version the page last saw: if the edit has moved on, the answer
 * is a 409 that says where it is, and nothing is written. `title` alone renames it.
 */
export async function saveVideoEdit({ supabase, serviceClient, userId, editId, input }: {
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  editId: string;
  input: { docVersion?: unknown; doc?: unknown; title?: unknown };
}): Promise<VideoEditServiceResult<{ edit: VideoEditListItem; replayed?: true }>> {
  if (!isVideoEditRowId(editId)) return NOT_FOUND;
  if (!isVersion(input.docVersion)) return refuse(400, 'EDIT_REQUEST_INVALID', 'docVersion must be the version of the edit you last loaded.');
  if (input.doc === undefined && input.title === undefined) return refuse(400, 'EDIT_REQUEST_INVALID', 'A save carries a doc, a title, or both.');
  const title = checkTitle(input.title);
  if (!title.ok) return title.refusal;

  const movedOn = (docVersion: unknown, updatedAt: unknown): Refusal => (
    refuse(409, 'EDIT_VERSION_CONFLICT', 'This edit has newer changes. Reload it and try again.', { docVersion, updatedAt })
  );
  let candidate = input.doc;
  if (candidate === undefined) {
    // A rename carries no document: it keeps the stored one, which the page has seen only at this version.
    const { row, error } = await readRow(supabase, userId, editId, EDIT_COLUMNS);
    if (error) {
      logBackendError('failed_to_read_video_edit_for_save', { error });
      return failed('save the edit');
    }
    if (!row) return NOT_FOUND;
    if (row.doc_version !== input.docVersion) return movedOn(row.doc_version, row.updated_at);
    candidate = row.doc;
  }
  const checked = checkDoc(candidate, title.title);
  if (!checked.ok) return checked.refusal;

  // The function finds the row by its id and its account together, so another account's edit is not found.
  const { data, error } = await serviceClient.rpc('save_video_edit', {
    p_user_id: userId,
    p_edit_id: editId,
    p_expected_version: input.docVersion,
    p_title: checked.doc.name,
    p_doc: checked.doc,
    p_summary: checked.summary,
    p_max_versions: VIDEO_EDIT_LIMITS.versions,
  });
  const answer = data as FunctionAnswer | null;
  if (error || !answer) {
    if (refusedForSize(error)) return tooLarge();
    logBackendError('failed_to_save_video_edit', { error });
    return failed('save the edit');
  }
  if (answer.status === 'not_found') return NOT_FOUND;
  if (answer.status === 'conflict') return movedOn(answer.doc_version, answer.updated_at);
  if (answer.status !== 'saved') {
    logBackendError('unexpected_save_video_edit_answer', { status: answer.status });
    return failed('save the edit');
  }
  return {
    ok: true,
    status: 200,
    body: {
      edit: {
        id: editId,
        title: checked.doc.name,
        docVersion: answer.doc_version as number,
        summary: checked.summary,
        createdAt: answer.created_at as string,
        updatedAt: answer.updated_at as string,
      },
      ...(answer.replayed === true ? { replayed: true as const } : {}),
    },
  };
}

export async function deleteVideoEdit({ serviceClient, userId, editId }: { serviceClient: SupabaseClient; userId: string; editId: string }): Promise<VideoEditServiceResult<{ deleted: true }>> {
  if (!isVideoEditRowId(editId)) return NOT_FOUND;
  const { data, error } = await serviceClient.from('video_edits').delete().eq('id', editId).eq('user_id', userId).select('id');
  if (error) {
    logBackendError('failed_to_delete_video_edit', { error });
    return failed('delete the edit');
  }
  return (data ?? []).length > 0 ? { ok: true, status: 200, body: { deleted: true } } : NOT_FOUND;
}

/* ------------------------------------------ earlier versions ------------------------------------------ */

const VERSION_COLUMNS = 'id, title, summary, as_of';
type VersionRow = { id: string; title: string | null; summary: EditRow['summary']; as_of: string; doc?: unknown };
const toVersion = (row: VersionRow): VideoEditVersion => ({ id: row.id, title: row.title, summary: toSummary(row.summary), asOf: row.as_of });
const VERSION_NOT_FOUND = refuse(404, 'EDIT_NOT_FOUND', 'Version not found.');

/** The versions of an edit, newest first. Of an edit that is not the caller's there are none. */
export async function listVideoEditVersions({ supabase, userId, editId }: { supabase: SupabaseClient; userId: string; editId: string }): Promise<VideoEditServiceResult<{ versions: VideoEditVersion[]; limit: number }>> {
  if (!isVideoEditRowId(editId)) return NOT_FOUND;
  const { data, error } = await supabase
    .from('video_edit_versions')
    .select(VERSION_COLUMNS)
    .eq('edit_id', editId)
    .eq('user_id', userId)
    .order('as_of', { ascending: false })
    .limit(VIDEO_EDIT_LIMITS.versions);
  if (error) {
    logBackendError('failed_to_list_video_edit_versions', { error });
    return failed('load the versions');
  }
  return { ok: true, status: 200, body: { versions: ((data ?? []) as VersionRow[]).map(toVersion), limit: VIDEO_EDIT_LIMITS.versions } };
}

export async function readVideoEditVersion({ supabase, userId, editId, versionId }: { supabase: SupabaseClient; userId: string; editId: string; versionId: string }): Promise<VideoEditServiceResult<{ version: VideoEditVersion & { doc: VideoEditDoc } }>> {
  if (!isVideoEditRowId(editId) || !isVideoEditRowId(versionId)) return VERSION_NOT_FOUND;
  const { data, error } = await supabase
    .from('video_edit_versions')
    .select(`${VERSION_COLUMNS}, doc`)
    .eq('id', versionId)
    .eq('edit_id', editId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logBackendError('failed_to_read_video_edit_version', { error });
    return failed('load the version');
  }
  const row = data as VersionRow | null;
  return row ? { ok: true, status: 200, body: { version: { ...toVersion(row), doc: row.doc as VideoEditDoc } } } : VERSION_NOT_FOUND;
}

/** Puts by the edit as it is stored now. Without a title it is one of those that go when newer ones come. */
export async function keepVideoEditVersion({ serviceClient, userId, editId, input }: { serviceClient: SupabaseClient; userId: string; editId: string; input: { title?: unknown } }): Promise<VideoEditServiceResult<{ version: VideoEditVersion }>> {
  if (!isVideoEditRowId(editId)) return NOT_FOUND;
  const title = checkTitle(input.title);
  if (!title.ok) return title.refusal;
  const { data, error } = await serviceClient.rpc('keep_video_edit_version', {
    p_user_id: userId,
    p_edit_id: editId,
    p_title: title.title ?? null,
    p_max_versions: VIDEO_EDIT_LIMITS.versions,
  });
  const answer = data as FunctionAnswer | null;
  if (answer?.status === 'not_found') return NOT_FOUND;
  if (answer?.status === 'limit') {
    return refuse(409, 'EDIT_VERSION_LIMIT_REACHED', `You can keep ${VIDEO_EDIT_LIMITS.versions} named versions of an edit. Delete one to keep another.`, { limit: VIDEO_EDIT_LIMITS.versions });
  }
  if (error || answer?.status !== 'kept' || typeof answer.id !== 'string') {
    logBackendError('failed_to_keep_video_edit_version', { error, status: answer?.status });
    return failed('keep the version');
  }
  return { ok: true, status: 201, body: { version: toVersion(answer as unknown as VersionRow) } };
}

export async function deleteVideoEditVersion({ serviceClient, userId, editId, versionId }: { serviceClient: SupabaseClient; userId: string; editId: string; versionId: string }): Promise<VideoEditServiceResult<{ deleted: true }>> {
  if (!isVideoEditRowId(editId) || !isVideoEditRowId(versionId)) return VERSION_NOT_FOUND;
  const { data, error } = await serviceClient.from('video_edit_versions').delete().eq('id', versionId).eq('edit_id', editId).eq('user_id', userId).select('id');
  if (error) {
    logBackendError('failed_to_delete_video_edit_version', { error });
    return failed('delete the version');
  }
  return (data ?? []).length > 0 ? { ok: true, status: 200, body: { deleted: true } } : VERSION_NOT_FOUND;
}
