import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps, type LayoutOpError } from '@/lib/layout-ops';
import {
  createLayoutProject,
  readLayoutProject,
  saveLayoutProject,
  type LayoutServiceResult,
} from '@/lib/layout-project-service';
import type { LayoutProject, LayoutRevisionActor } from '@/lib/layout-projects';

/**
 * A layout built and changed by operations on the server, for a caller that has no document of its
 * own to send: an agent over MCP now, the in-app assistant later. The studio applies operations in
 * the browser and saves a document; here the document is read, the batch applied to it and the
 * result saved, through the same services, so the same validator, work budget, byte budgets and
 * version counter hold.
 *
 * Sent twice, both are safe. A create carries its key (layout-project-service.ts). An edit names
 * the version it was made for, and a repeat of one that landed is known by its result: the batch is
 * applied again to that version, read from the history, and the same operations on the same
 * document always give the same document, so the save function finds it already stored and answers
 * it as a repeat. Anything else from an older version is a conflict.
 */

type Failure = Extract<LayoutServiceResult<never>, { ok: false }>;

export type LayoutOpsResult =
  | {
      ok: true;
      layout: LayoutProject;
      /** What each operation did, a short line each, in order. They repeat labels and names. */
      applied: string[];
      /** This call had already landed: nothing was written now. */
      replayed: boolean;
    }
  /** The batch was refused, whole: which operation, and why. Nothing was written. */
  | { ok: false; kind: 'operations'; errors: LayoutOpError[] }
  | { ok: false; kind: 'service'; failure: Failure };

type Author = Exclude<LayoutRevisionActor, 'user'>;

const refusedBy = (failure: Failure): LayoutOpsResult => ({ ok: false, kind: 'service', failure });

const onInternalError = (error: unknown, index: number): void => logBackendError('layout_operation_failed', { error, index });

/** A new layout, empty or with a first batch already applied, by `actor`. */
export async function createLayoutFromOps({
  serviceClient,
  userId,
  createKey,
  title,
  ops,
  actor,
}: {
  serviceClient: SupabaseClient;
  userId: string;
  createKey: string;
  title?: string;
  ops?: readonly unknown[];
  actor: Author;
}): Promise<LayoutOpsResult> {
  const applied = applyLayoutOps(createLayoutDoc(), ops ?? [], { onInternalError });
  if (!applied.ok) return { ok: false, kind: 'operations', errors: applied.errors };
  const created = await createLayoutProject({ serviceClient, userId, input: { title, doc: applied.doc, createKey }, actor });
  if (!created.ok) return refusedBy(created);
  const replayed = created.body.replayed === true;
  // A repeat is answered with the layout as it is stored, which this batch may not describe.
  return { ok: true, layout: created.body.layout, applied: replayed ? [] : applied.progress, replayed };
}

/** The document as the history has it at a version, or null when no revision holds that version. */
async function readDocumentAt(
  supabase: SupabaseClient,
  userId: string,
  projectId: string,
  docVersion: number,
): Promise<{ ok: true; doc: LayoutDoc | null } | { ok: false; error: unknown }> {
  const { data, error } = await supabase
    .from('layout_project_revisions')
    .select('doc')
    .eq('project_id', projectId)
    .eq('user_id', userId)
    .eq('doc_version', docVersion)
    .maybeSingle();
  if (error) return { ok: false, error };
  return { ok: true, doc: (data as { doc: LayoutDoc } | null)?.doc ?? null };
}

/** Applies a batch to a layout at the version its caller saw, and saves the result as `actor`'s. */
export async function editLayoutWithOps({
  supabase,
  serviceClient,
  userId,
  projectId,
  docVersion,
  title,
  ops,
  actor,
}: {
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  projectId: string;
  docVersion: number;
  title?: string;
  ops: readonly unknown[];
  actor: Author;
}): Promise<LayoutOpsResult> {
  const read = await readLayoutProject({ supabase, userId, projectId });
  if (!read.ok) return refusedBy(read);
  const { layout } = read.body;

  let base = layout.doc;
  const behind = layout.docVersion !== docVersion;
  const conflict = refusedBy({
    ok: false,
    status: 409,
    body: {
      error: 'The layout has newer changes. Reload it and try again.',
      code: 'LAYOUT_VERSION_CONFLICT',
      docVersion: layout.docVersion,
      updatedAt: layout.updatedAt,
    },
  });
  if (behind) {
    if (docVersion !== layout.docVersion - 1) return conflict;
    const before = await readDocumentAt(supabase, userId, projectId, docVersion);
    if (!before.ok) {
      logBackendError('failed_to_read_layout_revision_for_repeat', { error: before.error });
      return refusedBy({ ok: false, status: 500, body: { error: 'Failed to load the layout.', code: 'LAYOUT_STORAGE_FAILED' } });
    }
    if (!before.doc) return conflict;
    base = before.doc;
  }

  const applied = applyLayoutOps(base, ops, { onInternalError });
  // A batch the version named refuses never landed on it: what moved the layout was something else.
  if (!applied.ok) return behind ? conflict : { ok: false, kind: 'operations', errors: applied.errors };
  const saved = await saveLayoutProject({
    supabase,
    serviceClient,
    userId,
    projectId,
    input: { docVersion, doc: applied.doc, ...(title === undefined ? {} : { title }) },
    actor,
  });
  if (!saved.ok) return refusedBy(saved);
  return {
    ok: true,
    layout: { ...saved.body.layout, doc: title === undefined ? applied.doc : { ...applied.doc, name: saved.body.layout.title } },
    applied: applied.progress,
    replayed: saved.body.replayed === true,
  };
}
