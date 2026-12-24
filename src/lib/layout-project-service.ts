import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_LIMITS, isLayoutPlainText, type LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc, type LayoutDocIssue } from '@/lib/layout-doc-validator';
import {
  LAYOUT_STORAGE_LIMITS,
  LayoutDocTooDeepError,
  layoutDocBytes,
  summarizeLayoutDoc,
  type LayoutApiErrorCode,
  type LayoutDocSummary,
  type LayoutProject,
  type LayoutProjectListItem,
  type LayoutRevisionActor,
  type LayoutRevisionEntry,
  type LayoutRevisionKind,
} from '@/lib/layout-projects';

/**
 * Layouts in storage (plan decision 7): the list, one layout, a save, a delete, the history and a
 * restore. The routes of `/api/layouts` are thin layers over these, and so will the assistant and
 * the MCP tools be.
 *
 * Two clients, on purpose. Reads use the caller's own (`supabase`), so row-level security decides
 * what an account can see whatever this file asks for. Writes use the service role
 * (`serviceClient`) and only through the database functions of migration 20261221204218: a save
 * is checked here against the validator first, and no client role can write the row past it.
 *
 * Both writes can be sent twice. A create carries the key its client made for the new layout, and
 * a repeat is answered with the layout the first one made (`replayed`). A save whose answer was
 * lost is sent again from the version before, with its document, and the function answers its own
 * save as saved (`replayed`) rather than as a conflict. Neither of these repeats writes anything.
 * A rename alone carries no document to know it by: sent again it is a conflict, and sent once
 * more at the version the conflict names it is saved again, a second version that changes nothing.
 *
 * Rate limits are the caller's to apply: the route adapter counts a browser's saves, and the
 * assistant and an agent have limits of their own.
 */

export type LayoutServiceResult<Body> =
  | { ok: true; status: 200 | 201; body: Body }
  | {
      ok: false;
      status: 400 | 404 | 409 | 410 | 413 | 422 | 500;
      body: { error: string; code: LayoutApiErrorCode | 'LAYOUT_STORAGE_FAILED' } & Record<string, unknown>;
    };

type Refusal = Extract<LayoutServiceResult<never>, { ok: false }>;

const refuse = (
  status: Refusal['status'],
  code: Refusal['body']['code'],
  error: string,
  extra: Record<string, unknown> = {},
): Refusal => ({ ok: false, status, body: { error, code, ...extra } });

const NOT_FOUND = refuse(404, 'LAYOUT_NOT_FOUND', 'Layout not found.');
const failed = (what: string): Refusal => refuse(500, 'LAYOUT_STORAGE_FAILED', `Failed to ${what}.`);
const tooLarge = (bytes?: number): Refusal =>
  refuse(413, 'LAYOUT_TOO_LARGE', 'The layout is too large to save.', {
    ...(bytes === undefined ? {} : { bytes }),
    limit: LAYOUT_STORAGE_LIMITS.docBytes,
  });
const storageFull = (): Refusal =>
  refuse(
    413,
    'LAYOUT_STORAGE_FULL',
    'Your layouts have filled their storage. Delete a layout you no longer need, then save again.',
    { limit: LAYOUT_STORAGE_LIMITS.accountBytes },
  );

const movedOn = (docVersion: unknown, updatedAt: unknown): Refusal =>
  refuse(409, 'LAYOUT_VERSION_CONFLICT', 'The layout has newer changes. Reload it and try again.', { docVersion, updatedAt });

/**
 * The tables' own size check refusing a document. The server counts the bytes the tables count
 * (`layoutDocBytes`) and refuses first, so this should not happen; if the two ever disagree the
 * creator is still told the truth, that the layout is too large, and not that storage failed.
 */
const refusedForSize = (error: unknown): boolean => {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return code === '23514' && typeof message === 'string' && message.includes('doc_bytes');
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** An id a route was given: anything that is not a UUID names no row, and is never sent to the database. */
export const isLayoutRowId = (value: unknown): value is string => typeof value === 'string' && UUID.test(value);

const LIST_COLUMNS = 'id, title, doc_version, summary, created_at, updated_at';
const PROJECT_COLUMNS = `${LIST_COLUMNS}, doc`;
const REVISION_COLUMNS = 'id, actor, kind, title, doc_version, save_count, summary, created_at, updated_at';

type ProjectRow = {
  id: string;
  title: string;
  doc_version: number;
  summary: Partial<LayoutDocSummary> | null;
  created_at: string;
  updated_at: string;
  doc?: unknown;
};

type RevisionRow = Omit<ProjectRow, 'doc'> & {
  actor: LayoutRevisionActor;
  kind: LayoutRevisionKind;
  save_count: number;
};

const count = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
const toSummary = (summary: ProjectRow['summary']): LayoutDocSummary => ({
  scenes: count(summary?.scenes),
  shots: count(summary?.shots),
  subjects: count(summary?.subjects),
});

const toListItem = (row: ProjectRow): LayoutProjectListItem => ({
  id: row.id,
  title: row.title,
  docVersion: row.doc_version,
  summary: toSummary(row.summary),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const toRevisionEntry = (row: RevisionRow): LayoutRevisionEntry => ({
  id: row.id,
  actor: row.actor,
  kind: row.kind,
  title: row.title,
  docVersion: row.doc_version,
  saveCount: row.save_count,
  summary: toSummary(row.summary),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/* ------------------------------------ a document on its way in ------------------------------------ */

type CheckedDoc = { ok: true; doc: LayoutDoc; title: string; summary: LayoutDocSummary } | { ok: false; refusal: Refusal };

/**
 * A document a caller wants stored: under the size cap, named by `title` when one is given (the
 * title is the document's name, and the table holds them equal), and a layout by the validator.
 */
function checkDoc(candidate: unknown, title: string | undefined): CheckedDoc {
  if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) {
    return { ok: false, refusal: refuse(400, 'LAYOUT_REQUEST_INVALID', 'doc must be a layout document.') };
  }
  const named = title === undefined ? candidate : { ...candidate, name: title };
  // The bytes the database will hold it in, not the bytes it was sent in: see `layoutDocBytes`.
  let bytes: number;
  try {
    bytes = layoutDocBytes(named);
  } catch (error) {
    // Nested deeper than a layout is: refused as the validator would refuse it, not a 500.
    if (!(error instanceof LayoutDocTooDeepError)) throw error;
    return { ok: false, refusal: refuse(422, 'LAYOUT_INVALID', 'The document is not a valid layout.', { issues: [{ path: '$', message: error.message }] }) };
  }
  if (bytes > LAYOUT_STORAGE_LIMITS.docBytes) return { ok: false, refusal: tooLarge(bytes) };
  const issues: LayoutDocIssue[] = validateLayoutDoc(named);
  if (issues.length > 0) {
    return { ok: false, refusal: refuse(422, 'LAYOUT_INVALID', 'The document is not a valid layout.', { issues }) };
  }
  const doc = named as LayoutDoc;
  return { ok: true, doc, title: doc.name, summary: summarizeLayoutDoc(doc) };
}

function checkTitle(title: unknown): { ok: true; title: string | undefined } | { ok: false; refusal: Refusal } {
  if (title === undefined) return { ok: true, title: undefined };
  const trimmed = typeof title === 'string' ? title.trim() : title;
  if (!isLayoutPlainText(trimmed, LAYOUT_LIMITS.nameLength)) {
    return {
      ok: false,
      refusal: refuse(
        400,
        'LAYOUT_REQUEST_INVALID',
        `title must be 1 to ${LAYOUT_LIMITS.nameLength} characters of plain text.`,
      ),
    };
  }
  return { ok: true, title: trimmed };
}

/** The key of a create: none, or a UUID its client made once for the new layout. */
function checkCreateKey(key: unknown): { ok: true; key: string | null } | { ok: false; refusal: Refusal } {
  if (key === undefined || key === null) return { ok: true, key: null };
  const trimmed = typeof key === 'string' ? key.trim() : key;
  if (!isLayoutRowId(trimmed)) {
    return {
      ok: false,
      refusal: refuse(400, 'LAYOUT_REQUEST_INVALID', 'The Idempotency-Key of a new layout must be a UUID.'),
    };
  }
  return { ok: true, key: trimmed.toLowerCase() };
}

const isVersion = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 2 ** 31 - 1;

/* ---------------------------------------------- reads ---------------------------------------------- */

export async function listLayoutProjects({
  supabase,
  userId,
}: {
  supabase: SupabaseClient;
  userId: string;
}): Promise<LayoutServiceResult<{ layouts: LayoutProjectListItem[]; limit: number }>> {
  const { data, error } = await supabase
    .from('layout_projects')
    .select(LIST_COLUMNS)
    .eq('user_id', userId)
    .order('updated_at', { ascending: false })
    .limit(LAYOUT_STORAGE_LIMITS.projectsPerAccount);

  if (error) {
    logBackendError('failed_to_list_layout_projects', { error });
    return failed('load your layouts');
  }
  return {
    ok: true,
    status: 200,
    body: {
      layouts: ((data ?? []) as ProjectRow[]).map(toListItem),
      limit: LAYOUT_STORAGE_LIMITS.projectsPerAccount,
    },
  };
}

async function readProjectRow(
  supabase: SupabaseClient,
  userId: string,
  projectId: string,
  columns: string,
): Promise<{ row: ProjectRow | null; error: unknown }> {
  if (!isLayoutRowId(projectId)) return { row: null, error: null };
  const { data, error } = await supabase
    .from('layout_projects')
    .select(columns)
    .eq('id', projectId)
    .eq('user_id', userId)
    .maybeSingle();
  return { row: (data as ProjectRow | null) ?? null, error };
}

export async function readLayoutProject({
  supabase,
  userId,
  projectId,
}: {
  supabase: SupabaseClient;
  userId: string;
  projectId: string;
}): Promise<LayoutServiceResult<{ layout: LayoutProject }>> {
  const { row, error } = await readProjectRow(supabase, userId, projectId, PROJECT_COLUMNS);
  if (error) {
    logBackendError('failed_to_read_layout_project', { error });
    return failed('load the layout');
  }
  if (!row) return NOT_FOUND;
  return { ok: true, status: 200, body: { layout: { ...toListItem(row), doc: row.doc as LayoutDoc } } };
}

/** Where a layout is and who took it there. */
export interface LayoutVersionInfo {
  id: string;
  docVersion: number;
  /** Who made the newest change. Which agent, the history does not say. */
  changedBy: LayoutRevisionActor;
  changedAt: string;
}

/**
 * Where a layout is, without its document: what an open editor asks to learn that someone else
 * saved. One row by its key: a layout's newest revision always stands at the layout's own version
 * (every write makes or moves it, and no pruning takes it), and says who wrote it.
 */
export async function readLayoutProjectVersion({
  supabase,
  userId,
  projectId,
}: {
  supabase: SupabaseClient;
  userId: string;
  projectId: string;
}): Promise<LayoutServiceResult<{ layout: LayoutVersionInfo }>> {
  if (!isLayoutRowId(projectId)) return NOT_FOUND;
  const { data, error } = await supabase
    .from('layout_project_revisions')
    .select('doc_version, actor, updated_at')
    .eq('project_id', projectId)
    .eq('user_id', userId)
    .order('doc_version', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    logBackendError('failed_to_read_layout_project_version', { error });
    return failed('load the layout');
  }
  const row = data as { doc_version: number; actor: LayoutRevisionActor; updated_at: string } | null;
  if (!row) return NOT_FOUND;
  return {
    ok: true,
    status: 200,
    body: { layout: { id: projectId, docVersion: row.doc_version, changedBy: row.actor, changedAt: row.updated_at } },
  };
}

/* ---------------------------------------------- writes ---------------------------------------------- */

type FunctionAnswer = { status?: string } & Record<string, unknown>;

export async function createLayoutProject({
  serviceClient,
  userId,
  input,
  actor = 'user',
}: {
  serviceClient: SupabaseClient;
  userId: string;
  /** `createKey`: a UUID the client made once for this new layout and sends on every retry of its create. */
  input: { title?: unknown; doc?: unknown; createKey?: unknown };
  actor?: LayoutRevisionActor;
}): Promise<LayoutServiceResult<{ layout: LayoutProject; replayed?: true }>> {
  const createKey = checkCreateKey(input.createKey);
  if (!createKey.ok) return createKey.refusal;
  const title = checkTitle(input.title);
  if (!title.ok) return title.refusal;
  const checked = checkDoc(input.doc === undefined ? createLayoutDoc() : input.doc, title.title);
  if (!checked.ok) return checked.refusal;

  const { data, error } = await serviceClient.rpc('create_layout_project', {
    p_user_id: userId,
    p_create_key: createKey.key,
    p_title: checked.title,
    p_doc: checked.doc,
    p_summary: checked.summary,
    p_actor: actor,
    p_max_projects: LAYOUT_STORAGE_LIMITS.projectsPerAccount,
    p_account_bytes: LAYOUT_STORAGE_LIMITS.accountBytes,
  });
  const answer = data as FunctionAnswer | null;

  if (error || !answer) {
    if (refusedForSize(error)) return tooLarge();
    logBackendError('failed_to_create_layout_project', { error });
    return failed('create the layout');
  }
  if (answer.status === 'exists' && typeof answer.id === 'string') {
    // This key already made a layout: the first create landed and its answer was lost. The
    // layout is answered as it is stored now, which is not what this request carried if the
    // creator kept working, and nothing is written; the client saves on from `docVersion`.
    return {
      ok: true,
      status: 200,
      body: {
        layout: {
          ...toListItem({
            id: answer.id,
            title: answer.title as string,
            doc_version: answer.doc_version as number,
            summary: answer.summary as ProjectRow['summary'],
            created_at: answer.created_at as string,
            updated_at: answer.updated_at as string,
          }),
          doc: answer.doc as LayoutDoc,
        },
        replayed: true,
      },
    };
  }
  if (answer.status === 'budget') return storageFull();
  if (answer.status === 'limit') {
    return refuse(
      409,
      'LAYOUT_LIMIT_REACHED',
      `You can keep ${LAYOUT_STORAGE_LIMITS.projectsPerAccount} layouts. Delete one to make another.`,
      { limit: LAYOUT_STORAGE_LIMITS.projectsPerAccount },
    );
  }
  if (answer.status !== 'created' || typeof answer.id !== 'string') {
    logBackendError('unexpected_create_layout_project_answer', { status: answer.status });
    return failed('create the layout');
  }
  return {
    ok: true,
    status: 201,
    body: {
      layout: {
        id: answer.id,
        title: checked.title,
        docVersion: answer.doc_version as number,
        summary: checked.summary,
        createdAt: answer.created_at as string,
        updatedAt: answer.updated_at as string,
        doc: checked.doc,
      },
    },
  };
}

export type LayoutSaveBody = {
  layout: LayoutProjectListItem;
  /** The revision the save was written to, and whether it joined one already there. */
  revisionId: string;
  coalesced: boolean;
  /** Present when this save had already landed and was sent again: nothing was written this time. */
  replayed?: true;
};

async function writeSave({
  serviceClient,
  userId,
  projectId,
  expectedVersion,
  checked,
  createdAt,
  actor,
  kind,
  joinSeconds = 0,
}: {
  serviceClient: SupabaseClient;
  userId: string;
  projectId: string;
  expectedVersion: number;
  checked: Extract<CheckedDoc, { ok: true }>;
  createdAt: string;
  actor: LayoutRevisionActor;
  kind: Exclude<LayoutRevisionKind, 'create'>;
  joinSeconds?: number;
}): Promise<LayoutServiceResult<LayoutSaveBody>> {
  const { data, error } = await serviceClient.rpc('save_layout_project', {
    p_user_id: userId,
    p_project_id: projectId,
    p_expected_version: expectedVersion,
    p_title: checked.title,
    p_doc: checked.doc,
    p_summary: checked.summary,
    p_actor: actor,
    p_kind: kind,
    // The function joins a save only to one by the same actor. The creator's own share a revision;
    // anyone else's stand alone unless their caller knows that the one before was theirs.
    p_coalesce_seconds: actor === 'user' ? LAYOUT_STORAGE_LIMITS.revisionCoalesceSeconds : joinSeconds,
    p_keep_revisions: LAYOUT_STORAGE_LIMITS.revisionsKept,
    p_keep_revision_bytes: LAYOUT_STORAGE_LIMITS.revisionBytesKept,
    p_account_bytes: LAYOUT_STORAGE_LIMITS.accountBytes,
  });
  const answer = data as FunctionAnswer | null;

  if (error || !answer) {
    if (refusedForSize(error)) return tooLarge();
    logBackendError('failed_to_save_layout_project', { error });
    return failed('save the layout');
  }
  if (answer.status === 'not_found') return NOT_FOUND;
  if (answer.status === 'budget') return storageFull();
  if (answer.status === 'conflict') return movedOn(answer.doc_version, answer.updated_at);
  if (answer.status !== 'saved') {
    logBackendError('unexpected_save_layout_project_answer', { status: answer.status });
    return failed('save the layout');
  }
  return {
    ok: true,
    status: 200,
    body: {
      layout: {
        id: projectId,
        title: checked.title,
        docVersion: answer.doc_version as number,
        summary: checked.summary,
        createdAt,
        updatedAt: answer.updated_at as string,
      },
      revisionId: answer.revision_id as string,
      coalesced: answer.coalesced === true,
      ...(answer.replayed === true ? { replayed: true as const } : {}),
    },
  };
}

/**
 * Save a layout. `docVersion` is the version the caller last saw: if the layout has moved on, the
 * answer is a 409 that says where it is, and nothing is written. `doc` replaces the document;
 * `title` renames it (alone, or with a document, whose name it becomes).
 */
export async function saveLayoutProject({
  supabase,
  serviceClient,
  userId,
  projectId,
  input,
  actor = 'user',
  joinSeconds,
}: {
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  projectId: string;
  input: { docVersion?: unknown; doc?: unknown; title?: unknown };
  actor?: LayoutRevisionActor;
  /**
   * For an actor other than the creator: how old a revision of the same kind of actor this save may
   * join. A revision does not say which agent made it, so only a caller that knows may ask.
   */
  joinSeconds?: number;
}): Promise<LayoutServiceResult<LayoutSaveBody>> {
  if (!isVersion(input.docVersion)) {
    return refuse(400, 'LAYOUT_REQUEST_INVALID', 'docVersion must be the version of the layout you last loaded.');
  }
  if (input.doc === undefined && input.title === undefined) {
    return refuse(400, 'LAYOUT_REQUEST_INVALID', 'A save carries a doc, a title, or both.');
  }
  const title = checkTitle(input.title);
  if (!title.ok) return title.refusal;

  // The stored row: that the layout is the caller's, when it was made, and the document a rename keeps.
  const { row, error } = await readProjectRow(
    supabase,
    userId,
    projectId,
    input.doc === undefined ? PROJECT_COLUMNS : LIST_COLUMNS,
  );
  if (error) {
    logBackendError('failed_to_read_layout_project_for_save', { error });
    return failed('save the layout');
  }
  if (!row) return NOT_FOUND;

  // A rename carries no document: it keeps the one just read, which the caller has seen only if
  // the layout is still at the version they name. From any other version it is a conflict, said
  // here because the function cannot tell: it answers a save as a repeat when the layout already
  // holds exactly that document, and a document read from the layout always is. (A rename that
  // landed and lost its answer is a conflict too; sent again at the version named, it is saved.)
  if (input.doc === undefined && row.doc_version !== input.docVersion) return movedOn(row.doc_version, row.updated_at);

  const checked = checkDoc(input.doc === undefined ? row.doc : input.doc, title.title);
  if (!checked.ok) return checked.refusal;

  return writeSave({
    serviceClient,
    userId,
    projectId,
    expectedVersion: input.docVersion,
    checked,
    createdAt: row.created_at,
    actor,
    kind: 'save',
    joinSeconds,
  });
}

export async function deleteLayoutProject({
  serviceClient,
  userId,
  projectId,
}: {
  serviceClient: SupabaseClient;
  userId: string;
  projectId: string;
}): Promise<LayoutServiceResult<{ deleted: true }>> {
  if (!isLayoutRowId(projectId)) return NOT_FOUND;
  // Not a delete of the row: the function takes the account's lock first, as a create and a save
  // do, so a delete and another write's pruning cannot wait on each other.
  const { data, error } = await serviceClient.rpc('delete_layout_project', { p_user_id: userId, p_project_id: projectId });
  const status = (data as { status?: string } | null)?.status;

  if (error || (status !== 'deleted' && status !== 'not_found')) {
    logBackendError('failed_to_delete_layout_project', { error, status });
    return failed('delete the layout');
  }
  if (status === 'not_found') return NOT_FOUND;
  return { ok: true, status: 200, body: { deleted: true } };
}

/* --------------------------------------------- history --------------------------------------------- */

export async function listLayoutProjectHistory({
  supabase,
  userId,
  projectId,
}: {
  supabase: SupabaseClient;
  userId: string;
  projectId: string;
}): Promise<LayoutServiceResult<{ history: LayoutRevisionEntry[] }>> {
  // A layout with no rows and a layout that is not the caller's would both read as an empty list.
  const { row, error: projectError } = await readProjectRow(supabase, userId, projectId, 'id');
  if (projectError) {
    logBackendError('failed_to_read_layout_project_for_history', { error: projectError });
    return failed('load the history');
  }
  if (!row) return NOT_FOUND;

  const { data, error } = await supabase
    .from('layout_project_revisions')
    .select(REVISION_COLUMNS)
    .eq('project_id', projectId)
    .eq('user_id', userId)
    .order('doc_version', { ascending: false })
    .limit(LAYOUT_STORAGE_LIMITS.revisionsKept);

  if (error) {
    logBackendError('failed_to_list_layout_project_history', { error });
    return failed('load the history');
  }
  return { ok: true, status: 200, body: { history: ((data ?? []) as RevisionRow[]).map(toRevisionEntry) } };
}

/**
 * Put an older revision's document back. It is a save like any other: the document is held to
 * today's validator, the caller names the version it saw, and the history gains a row of its own,
 * so a restore can itself be undone by restoring the row before it.
 */
export async function restoreLayoutProjectRevision({
  supabase,
  serviceClient,
  userId,
  projectId,
  entryId,
  input,
  actor = 'user',
}: {
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  projectId: string;
  entryId: string;
  input: { docVersion?: unknown };
  actor?: LayoutRevisionActor;
}): Promise<LayoutServiceResult<LayoutSaveBody & { layout: LayoutProject }>> {
  if (!isVersion(input.docVersion)) {
    return refuse(400, 'LAYOUT_REQUEST_INVALID', 'docVersion must be the version of the layout you last loaded.');
  }
  const { row, error: projectError } = await readProjectRow(supabase, userId, projectId, LIST_COLUMNS);
  if (projectError) {
    logBackendError('failed_to_read_layout_project_for_restore', { error: projectError });
    return failed('restore the layout');
  }
  if (!row) return NOT_FOUND;
  if (!isLayoutRowId(entryId)) return refuse(404, 'LAYOUT_REVISION_NOT_FOUND', 'That point in the history is gone.');

  const { data, error } = await supabase
    .from('layout_project_revisions')
    .select('id, doc')
    .eq('id', entryId)
    .eq('project_id', projectId)
    .eq('user_id', userId)
    .maybeSingle();
  if (error) {
    logBackendError('failed_to_read_layout_project_revision', { error });
    return failed('restore the layout');
  }
  const revision = data as { id: string; doc: unknown } | null;
  if (!revision) return refuse(404, 'LAYOUT_REVISION_NOT_FOUND', 'That point in the history is gone.');

  const checked = checkDoc(revision.doc, undefined);
  if (!checked.ok) return checked.refusal;

  const saved = await writeSave({
    serviceClient,
    userId,
    projectId,
    expectedVersion: input.docVersion,
    checked,
    createdAt: row.created_at,
    actor,
    kind: 'restore',
  });
  if (!saved.ok) return saved;
  return { ...saved, body: { ...saved.body, layout: { ...saved.body.layout, doc: checked.doc } } };
}
