import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { didAgentLeaveEditAt } from '@/lib/agent-tool-calls';
import { logBackendError } from '@/lib/backend-logger';
import { createVideoEditDoc, type VideoEditDoc } from '@/lib/video-edit-doc';
import { applyEditAgentOps, creationsOfEditOps, readEditAgentOps, type EditAgentMedia, type EditAgentOpError } from '@/lib/video-edit-agent-ops';
import { readEditCreation, type EditCreation } from '@/lib/video-edit-library';
import { createVideoEdit, keepVideoEditVersion, readVideoEdit, saveVideoEdit, type VideoEditServiceResult } from '@/lib/video-edit-service';
import type { StoredVideoEdit } from '@/lib/video-edits';

/**
 * An edit made and changed by operations on the server, for a caller that has no document of its own to
 * send: an agent over MCP. The editor applies its operations in the browser and saves a document; here the
 * document is read, the batch applied and the result saved through the same services, so the same checks,
 * limits and version counter hold. An edit is changed only at the version its caller saw.
 *
 * What the creator had is put by first (`video_edit_versions`, "Earlier versions" in the editor), unless
 * it was an agent that left it so: an agent at work would push out the versions the creator may want.
 */

type Failure = Extract<VideoEditServiceResult<never>, { ok: false }>;

export type EditOpsResult =
  | {
      ok: true;
      edit: StoredVideoEdit;
      /** What each operation did, a short line each, in order. They hold no creator's words. */
      applied: string[];
      /** The ids of what the operations made, by the names the caller gave them. */
      refs: Record<string, string>;
      /** Of a create: this key had made an edit already, and here it is as it stands. */
      replayed: boolean;
      /** Whether the edit as it was can be gone back to in the editor. Null: there was nothing to put by. */
      kept: boolean | null;
    }
  | { ok: false; kind: 'operations'; errors: EditAgentOpError[] }
  /** A creation the batch names that an edit cannot take, and why. Nothing was written. */
  | { ok: false; kind: 'creation'; generationId: string; why: 'missing' | 'filming' | 'failed' | 'gone' | 'unread' | 'many' }
  /** The edit has moved on from the version named. Nothing was written; here is what it holds. */
  | { ok: false; kind: 'conflict'; edit: StoredVideoEdit }
  | { ok: false; kind: 'service'; failure: Failure };

export interface EditMediaReads {
  /** The creator's own creations by these ids, as their library answers them. */
  readCreations: (ids: readonly string[]) => Promise<Record<string, unknown>[]>;
  /** How long a file is, from its header, or null where that cannot be read. */
  measure: (url: string) => Promise<number | null>;
}

const IDS_A_READ = 50;
const MEASURED_AT_ONCE = 6;
/** Files measured for one call: each is a request to Storage, and the whole must answer within a minute. */
export const EDIT_AGENT_MEASURES_PER_CALL = 60;

const refusedBy = (failure: Failure): EditOpsResult => ({ ok: false, kind: 'service', failure });

/** How long the creations an edit holds are known to be: they need not be measured again. */
function lengthsIn(doc: VideoEditDoc): Map<string, number> {
  const known = new Map<string, number>();
  for (const { source, long } of [...doc.shots, ...doc.layers, ...doc.sounds]) if (source.kind === 'creation' && long > 0) known.set(source.id, long);
  return known;
}

type MediaFound = { ok: true; media: Map<string, EditAgentMedia> } | Extract<EditOpsResult, { kind: 'creation' }>;

/** What the creations a batch names are, and how long each really is: a model asked for five seconds gives 5.04. */
async function findMedia(ids: readonly string[], known: ReadonlyMap<string, number>, { readCreations, measure }: EditMediaReads): Promise<MediaFound> {
  const no = (generationId: string, why: Extract<EditOpsResult, { kind: 'creation' }>['why']): MediaFound => ({ ok: false, kind: 'creation', generationId, why });
  const rows = new Map<string, { creation: EditCreation; row: Record<string, unknown> }>();
  for (let from = 0; from < ids.length; from += IDS_A_READ) {
    for (const row of await readCreations(ids.slice(from, from + IDS_A_READ))) {
      const creation = readEditCreation(row);
      if (creation) rows.set(creation.id.toLowerCase(), { creation, row });
    }
  }
  for (const id of ids) {
    const state = rows.get(id)?.creation.state;
    if (state !== 'ready') return no(id, state ?? 'missing');
  }
  const toMeasure = ids.filter((id) => rows.get(id)!.creation.kind !== 'picture' && !known.has(id));
  if (toMeasure.length > EDIT_AGENT_MEASURES_PER_CALL) return no(toMeasure[EDIT_AGENT_MEASURES_PER_CALL], 'many');
  const measured = new Map(known);
  for (let from = 0; from < toMeasure.length; from += MEASURED_AT_ONCE) {
    const some = toMeasure.slice(from, from + MEASURED_AT_ONCE);
    const lengths = await Promise.all(some.map((id) => measure(rows.get(id)!.creation.url!).catch((error: unknown) => {
      logBackendError('failed_to_measure_clip_for_edit', { error, generationId: id });
      return null;
    })));
    for (const [index, id] of some.entries()) {
      const long = lengths[index];
      // Never a guess: an edit cut to the wrong length would be cut in the wrong place.
      if (long === null) return no(id, 'unread');
      measured.set(id, long);
    }
  }
  const media = new Map<string, EditAgentMedia>();
  for (const id of ids) {
    const { creation, row } = rows.get(id)!;
    const shape = typeof row.media === 'object' && row.media !== null ? (row.media as { width?: unknown; height?: unknown }) : {};
    media.set(id, {
      kind: creation.kind,
      name: creation.name,
      seconds: creation.kind === 'picture' ? 0 : measured.get(id)!,
      ...(typeof shape.width === 'number' && typeof shape.height === 'number' ? { width: shape.width, height: shape.height } : {}),
    });
  }
  return { ok: true, media };
}

/** A new edit, empty or with a first batch already applied. */
export async function createEditFromOps({ serviceClient, userId, createKey, title, ops = [], reads }: {
  serviceClient: SupabaseClient;
  userId: string;
  /** Without one, every call makes an edit. */
  createKey?: string;
  title?: string;
  ops?: readonly unknown[];
  reads: EditMediaReads;
}): Promise<EditOpsResult> {
  const read = readEditAgentOps(ops);
  if (!read.ok) return { ok: false, kind: 'operations', errors: read.errors };
  const found = await findMedia(creationsOfEditOps(read.ops), new Map(), reads);
  if (!found.ok) return found;
  const change = applyEditAgentOps(createVideoEditDoc(), read.ops, found.media);
  if (!change.ok) return { ok: false, kind: 'operations', errors: change.errors };
  const created = await createVideoEdit({ serviceClient, userId, input: { title, doc: change.doc, createKey } });
  if (!created.ok) return refusedBy(created);
  const replayed = created.body.replayed === true;
  // A repeat is answered with the edit as it is stored, which this batch may not describe.
  return { ok: true, edit: created.body.edit, applied: replayed ? [] : change.applied, refs: replayed ? {} : change.refs, replayed, kept: null };
}

/** Applies a batch to an edit at the version its caller saw, and saves the result. */
export async function changeEditWithOps({ supabase, serviceClient, userId, editId, docVersion, title, ops = [], reads }: {
  supabase: SupabaseClient;
  serviceClient: SupabaseClient;
  userId: string;
  editId: string;
  docVersion: number;
  title?: string;
  ops?: readonly unknown[];
  reads: EditMediaReads;
}): Promise<EditOpsResult> {
  const read = readEditAgentOps(ops);
  if (!read.ok) return { ok: false, kind: 'operations', errors: read.errors };
  const stored = await readVideoEdit({ supabase, userId, editId });
  if (!stored.ok) return refusedBy(stored);
  const { edit } = stored.body;
  if (edit.docVersion !== docVersion) return { ok: false, kind: 'conflict', edit };

  const found = await findMedia(creationsOfEditOps(read.ops), lengthsIn(edit.doc), reads);
  if (!found.ok) return found;
  const change = applyEditAgentOps(edit.doc, read.ops, found.media);
  if (!change.ok) return { ok: false, kind: 'operations', errors: change.errors };
  if (change.doc === edit.doc && (title === undefined || title.trim() === edit.title)) {
    return { ok: true, edit, applied: change.applied, refs: change.refs, replayed: false, kept: null };
  }

  let kept: boolean | null = null;
  if (edit.doc.shots.length > 0 && !(await didAgentLeaveEditAt(serviceClient, { userId, editId, at: edit.updatedAt }).catch((error: unknown) => {
    // Not known: put by once too often rather than lost.
    logBackendError('failed_to_read_who_left_edit', { error });
    return false;
  }))) {
    const put = await keepVideoEditVersion({ serviceClient, userId, editId, input: {} });
    // Twenty versions the creator named themself are never pushed out by this: it goes on, and says so.
    if (!put.ok && put.body.code !== 'EDIT_VERSION_LIMIT_REACHED') return refusedBy(put);
    kept = put.ok;
  }
  const saved = await saveVideoEdit({ supabase, serviceClient, userId, editId, input: { docVersion, doc: change.doc, title } });
  if (!saved.ok) {
    if (saved.body.code !== 'EDIT_VERSION_CONFLICT') return refusedBy(saved);
    // Somebody saved between the read above and this save: answer with what they left.
    const now = await readVideoEdit({ supabase, userId, editId });
    return now.ok ? { ok: false, kind: 'conflict', edit: now.body.edit } : refusedBy(now);
  }
  return { ok: true, edit: { ...saved.body.edit, doc: { ...change.doc, name: saved.body.edit.title } }, applied: change.applied, refs: change.refs, replayed: false, kept };
}
