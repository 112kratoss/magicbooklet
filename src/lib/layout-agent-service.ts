import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps, type LayoutOpError } from '@/lib/layout-ops';
import {
  createLayoutProject,
  readLayoutProject,
  readLayoutProjectVersion,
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
 * Neither is done twice. A create may carry a key (layout-project-service.ts). An edit names the
 * version it was made for, and never applies to another. A repeat of an edit that landed is known
 * by its result where the history still holds that version: the batch is applied to it again, the
 * same operations on the same document always give the same document, so the save function finds
 * it already stored and answers it as a repeat. Where the version has been joined into a later
 * revision or pruned, a repeat cannot be told from another change and is a conflict; so a conflict
 * carries the layout as it is and who changed it last, for the caller to see what is there.
 */

type Failure = Extract<LayoutServiceResult<never>, { ok: false }>;

export type LayoutOpsResult =
  | {
      ok: true;
      layout: LayoutProject;
      /**
       * The document the batch was applied to: what an operation took away is in no scene of the
       * layout after it, and this says where it stood (`shotsTouchedBy`).
       */
      before: LayoutDoc;
      /** What each operation did, a short line each, in order. They repeat labels and names. */
      applied: string[];
      /** This call had already landed: nothing was written now. */
      replayed: boolean;
    }
  /** The batch was refused, whole: which operation, and why. Nothing was written. */
  | { ok: false; kind: 'operations'; errors: LayoutOpError[] }
  /** The layout has moved on from the version named. Nothing was written; here is what it holds. */
  | { ok: false; kind: 'conflict'; layout: LayoutProject; lastChange: LayoutLastChange | null }
  | { ok: false; kind: 'service'; failure: Failure };

/** Who wrote a layout's newest revision, and when. Which agent, a revision does not say. */
export interface LayoutLastChange {
  actor: LayoutRevisionActor;
  at: string;
}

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
  /** Without one, every call makes a layout. */
  createKey?: string;
  title?: string;
  ops?: readonly unknown[];
  actor: Author;
}): Promise<LayoutOpsResult> {
  const before = createLayoutDoc();
  const applied = applyLayoutOps(before, ops ?? [], { onInternalError });
  if (!applied.ok) return { ok: false, kind: 'operations', errors: applied.errors };
  const created = await createLayoutProject({ serviceClient, userId, input: { title, doc: applied.doc, createKey }, actor });
  if (!created.ok) return refusedBy(created);
  const replayed = created.body.replayed === true;
  // A repeat is answered with the layout as it is stored, which this batch may not describe.
  return { ok: true, layout: created.body.layout, before, applied: replayed ? [] : applied.progress, replayed };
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

/**
 * The same data, whatever order an object's members come in: the database gives a document back
 * with its keys in an order of its own, so two texts of one document need not be alike.
 */
function sameData(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    const other = b as unknown[];
    return a.length === other.length && a.every((item, index) => sameData(item, other[index]));
  }
  const one = a as Record<string, unknown>;
  const other = b as Record<string, unknown>;
  const keys = Object.keys(one).filter((key) => one[key] !== undefined);
  if (keys.length !== Object.keys(other).filter((key) => other[key] !== undefined).length) return false;
  return keys.every((key) => sameData(one[key], other[key]));
}

/**
 * Whether a batch is what took a layout on from `docVersion`: `landed` where the history's
 * revision at the next version holds the very document the batch gives from `base` (the document
 * at `docVersion`), with that document and what each operation did; `absent` where it holds
 * another, or none; `unknown` where it could not be read.
 *
 * By what the document holds and not by who wrote it or when: two of a creator's messages can be
 * answered at once, and "one version on, by the assistant" is as true of the other one's change.
 * It is the rule a repeat is known by above, asked of the version itself, so it holds after the
 * layout has moved further on.
 */
export async function findLandedLayoutBatch({
  supabase,
  userId,
  projectId,
  base,
  docVersion,
  ops,
}: {
  supabase: SupabaseClient;
  userId: string;
  projectId: string;
  base: LayoutDoc;
  docVersion: number;
  ops: readonly unknown[];
}): Promise<{ state: 'landed'; doc: LayoutDoc; applied: string[] } | { state: 'absent' } | { state: 'unknown' }> {
  const applied = applyLayoutOps(base, ops, { onInternalError });
  if (!applied.ok) return { state: 'absent' };
  const next = await readDocumentAt(supabase, userId, projectId, docVersion + 1);
  if (!next.ok) {
    logBackendError('failed_to_read_layout_revision_for_landed_batch', { error: next.error });
    return { state: 'unknown' };
  }
  return next.doc !== null && sameData(next.doc, applied.doc) ? { state: 'landed', doc: applied.doc, applied: applied.progress } : { state: 'absent' };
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
  joinSeconds,
}: {
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  projectId: string;
  docVersion: number;
  title?: string;
  ops: readonly unknown[];
  actor: Author;
  /** How old a revision this edit may join (`saveLayoutProject`); none unless the caller says. */
  joinSeconds?: number;
}): Promise<LayoutOpsResult> {
  const conflictWith = async (current: LayoutProject): Promise<LayoutOpsResult> => {
    // Who changed it is told, never decided on: where it cannot be read, it is left out.
    const last = await readLayoutProjectVersion({ supabase, userId, projectId });
    return {
      ok: false,
      kind: 'conflict',
      layout: current,
      lastChange: last.ok ? { actor: last.body.layout.changedBy, at: last.body.layout.changedAt } : null,
    };
  };
  const read = await readLayoutProject({ supabase, userId, projectId });
  if (!read.ok) return refusedBy(read);
  const { layout } = read.body;

  let base = layout.doc;
  const behind = layout.docVersion !== docVersion;
  if (behind) {
    if (docVersion !== layout.docVersion - 1) return conflictWith(layout);
    const before = await readDocumentAt(supabase, userId, projectId, docVersion);
    if (!before.ok) {
      logBackendError('failed_to_read_layout_revision_for_repeat', { error: before.error });
      return refusedBy({ ok: false, status: 500, body: { error: 'Failed to load the layout.', code: 'LAYOUT_STORAGE_FAILED' } });
    }
    if (!before.doc) return conflictWith(layout);
    base = before.doc;
  }

  const applied = applyLayoutOps(base, ops, { onInternalError });
  // A batch the version named refuses never landed on it: what moved the layout was something else.
  if (!applied.ok) return behind ? conflictWith(layout) : { ok: false, kind: 'operations', errors: applied.errors };
  const saved = await saveLayoutProject({
    supabase,
    serviceClient,
    userId,
    projectId,
    input: { docVersion, doc: applied.doc, ...(title === undefined ? {} : { title }) },
    actor,
    joinSeconds,
  });
  if (!saved.ok) {
    if (saved.body.code !== 'LAYOUT_VERSION_CONFLICT') return refusedBy(saved);
    // Someone saved between the read above and this save: answer with what they left.
    const now = await readLayoutProject({ supabase, userId, projectId });
    return now.ok ? conflictWith(now.body.layout) : refusedBy(now);
  }
  return {
    ok: true,
    layout: { ...saved.body.layout, doc: title === undefined ? applied.doc : { ...applied.doc, name: saved.body.layout.title } },
    before: base,
    applied: applied.progress,
    replayed: saved.body.replayed === true,
  };
}
