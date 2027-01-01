import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { didAgentLeaveEditAt } from '@/lib/agent-tool-calls';
import { logBackendError } from '@/lib/backend-logger';
import { BackendRateLimitError } from '@/lib/backend-rate-limit';
import { createFairTurns } from '@/lib/fair-turns';
import { createVideoEditDoc, VIDEO_EDIT_LIMITS, type VideoEditDoc } from '@/lib/video-edit-doc';
import { applyEditAgentOps, creationsOfEditOps, readEditAgentOps, type EditAgentMedia, type EditAgentOp, type EditAgentOpError } from '@/lib/video-edit-agent-ops';
import type { EditCreationState } from '@/lib/video-edit-agent-view';
import { readEditCreation, type EditCreation } from '@/lib/video-edit-library';
import { settleSources } from '@/lib/video-edit-ops';
import { createVideoEdit, keepVideoEditVersion, readVideoEdit, refusalOfVideoEdit, saveVideoEdit, standingAnswerToCreate, type VideoEditServiceResult } from '@/lib/video-edit-service';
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
      /** Some of its lengths may be guesses still: their files could not be read, or are too many for one call. */
      unchecked: boolean;
    }
  /** `unchecked`: a length that a reason names may be a guess. */
  | { ok: false; kind: 'operations'; errors: EditAgentOpError[]; unchecked: boolean }
  /** A creation the batch names that an edit cannot take, and why. Nothing was written. */
  | { ok: false; kind: 'creation'; generationId: string; why: 'missing' | 'filming' | 'storing' | 'failed' | 'gone' | 'unread' | 'many' | 'crowd' }
  /** The creator's library could not be read. Nothing was written. */
  | { ok: false; kind: 'library' }
  /** The edit has moved on from the version named. Nothing was written; here is what it holds. */
  | { ok: false; kind: 'conflict'; edit: StoredVideoEdit; unchecked: boolean }
  | { ok: false; kind: 'service'; failure: Failure };

export interface EditMediaFacts {
  seconds: number | null;
  width: number | null;
  height: number | null;
}

/**
 * What files were measured to be, by account and creation: a file does not change, and a clip of eight whole
 * seconds looks like a guess for ever. It lasts as long as the server that read them.
 */
export type EditMediaMemory = Map<string, EditMediaFacts>;
const REMEMBERED = 5_000;

/** What the services read of the creator's library. Each may throw a `BackendRateLimitError`, which the caller answers. */
export interface EditMediaReads {
  /** The creator's own creations by these ids, as their library answers them. Counted as any read of it is. */
  readCreations: (ids: readonly string[]) => Promise<Record<string, unknown>[]>;
  /** Told how many files are about to be measured, so that they count against the account. */
  countFiles: (files: number) => Promise<void>;
  /** How long a file is and how large it is shown, from its header. */
  readFacts: (url: string) => Promise<EditMediaFacts>;
  measured: EditMediaMemory;
}

const IDS_A_READ = 50;
const MEASURED_AT_ONCE = 6;
/** Files measured for one call: each is a request to Storage, and the whole must answer within a minute. */
export const EDIT_AGENT_MEASURES_PER_CALL = 60;
/** All that an edit can hold, so nobody needs to name more creations than that in one call. */
const NAMED_PER_CALL = VIDEO_EDIT_LIMITS.shots + VIDEO_EDIT_LIMITS.layers + VIDEO_EDIT_LIMITS.sounds;

const refusedBy = (failure: Failure): EditOpsResult => ({ ok: false, kind: 'service', failure });

/** Files measured at once by this server, whichever calls they are for: one request may carry twenty calls. Each account has its turn. */
const inTurn = createFairTurns(MEASURED_AT_ONCE);

type Row = { creation: EditCreation; row: Record<string, unknown> };
class LibraryUnread extends Error {}

/** The creator's creations by id. One that is not theirs, or that an edit has no use for, is not among them. */
async function readRows(ids: readonly string[], { readCreations }: EditMediaReads): Promise<Map<string, Row>> {
  const rows = new Map<string, Row>();
  for (let from = 0; from < ids.length; from += IDS_A_READ) {
    const read = await readCreations(ids.slice(from, from + IDS_A_READ)).catch((error: unknown) => {
      if (error instanceof BackendRateLimitError) throw error;
      logBackendError('failed_to_read_creations_for_edit', { error });
      throw new LibraryUnread('The library was not read.');
    });
    for (const row of read) {
      const creation = readEditCreation(row);
      if (creation) rows.set(creation.id.toLowerCase(), { creation, row });
    }
  }
  return rows;
}

const NO_FACTS: EditMediaFacts = { seconds: null, width: null, height: null };
const memoryKey = (userId: string, id: string): string => `${userId}:${id}`;

/** What these files say of themselves: those measured before as they were, and of the rest as many as one call may measure. */
async function readAllFacts(userId: string, ids: readonly string[], rows: ReadonlyMap<string, Row>, { countFiles, readFacts, measured }: EditMediaReads): Promise<Map<string, EditMediaFacts>> {
  const facts = new Map<string, EditMediaFacts>();
  for (const id of ids) {
    const before = measured.get(memoryKey(userId, id));
    if (before) facts.set(id, before);
  }
  const asked = ids.filter((id) => !facts.has(id) && rows.get(id)?.creation.state === 'ready').slice(0, EDIT_AGENT_MEASURES_PER_CALL);
  if (asked.length === 0) return facts;
  await countFiles(asked.length);
  await Promise.all(asked.map(async (id) => {
    const read = await inTurn(userId, () => readFacts(rows.get(id)!.creation.url!)).catch((error: unknown) => {
      logBackendError('failed_to_measure_clip_for_edit', { error, generationId: id });
      return NO_FACTS;
    });
    facts.set(id, read);
    if (read.seconds) measured.set(memoryKey(userId, id), read);
  }));
  for (const oldest of measured.keys()) {
    if (measured.size <= REMEMBERED) break;
    measured.delete(oldest);
  }
  return facts;
}

/**
 * A sound or a clip made in the editor stands at a guess (the seconds it was asked for, or how long its
 * words take to say) until the page has its file, and the page does not store what it learns until
 * something else is changed. A guess is in whole tenths of a second, which a file's own length hardly ever is.
 */
const mayBeAGuess = (long: number): boolean => Math.abs(long * 10 - Math.round(long * 10)) < 1e-6;
const isPlayed = (item: { long: number; media?: string }): boolean => item.media !== 'picture' && item.long > 0;

/** The creations of an edit whose length may be a guess: those a batch speaks of first, then sounds, which are guessed most. */
function guessedIn(doc: VideoEditDoc, ops: readonly EditAgentOp[] = []): string[] {
  const named = new Set(ops.flatMap((op) => ('shot_id' in op ? [op.shot_id] : 'sound_id' in op ? [op.sound_id] : [])));
  const items = [...doc.sounds, ...doc.layers, ...doc.shots].filter((item) => item.source.kind === 'creation' && isPlayed(item) && mayBeAGuess(item.long));
  return [...new Set([...items.filter((item) => named.has(item.id)), ...items].map(({ source }) => source.id.toLowerCase()))];
}

/** An edit with what its files say of themselves, as the editor corrects it when it has them. */
const withRealLengths = (doc: VideoEditDoc, facts: ReadonlyMap<string, EditMediaFacts>): VideoEditDoc => (
  settleSources(doc, (key) => facts.get(key.replace(/\/back$/u, '').toLowerCase())?.seconds ?? null)
);

/** Whether a length stands at a guess still: its file was not read, or the film has no room for what its clips really are. */
const staysGuessed = (guessed: readonly string[], settled: VideoEditDoc, facts: ReadonlyMap<string, EditMediaFacts>): boolean => (
  guessed.some((id) => !facts.get(id)?.seconds)
  || settled.shots.some((shot) => isPlayed(shot) && Math.abs(Math.min(facts.get(shot.source.id.toLowerCase())?.seconds ?? shot.long, VIDEO_EDIT_LIMITS.sourceS) - shot.long) >= 0.02)
);

type MediaFound = { ok: true; doc: VideoEditDoc; media: Map<string, EditAgentMedia>; unchecked: boolean } | Extract<EditOpsResult, { kind: 'creation' | 'library' }>;

/** What the creations a batch names are, and how long each really is: a model asked for five seconds gives 5.04. */
async function findMedia(userId: string, doc: VideoEditDoc, ops: readonly EditAgentOp[], reads: EditMediaReads): Promise<MediaFound> {
  const no = (generationId: string, why: Extract<EditOpsResult, { kind: 'creation' }>['why']): MediaFound => ({ ok: false, kind: 'creation', generationId, why });
  const wanted = creationsOfEditOps(ops);
  if (wanted.length > NAMED_PER_CALL) return no(wanted[NAMED_PER_CALL], 'crowd');
  const isNew = (id: string) => !reads.measured.has(memoryKey(userId, id));
  const guessed = guessedIn(doc, ops);
  const known = new Map([...doc.shots, ...doc.layers, ...doc.sounds].filter((item) => item.source.kind === 'creation' && isPlayed(item)).map(({ source, long }) => [source.id.toLowerCase(), long]));
  let rows: Map<string, Row>;
  let facts: Map<string, EditMediaFacts>;
  try {
    rows = await readRows([...new Set([...wanted, ...guessed.filter(isNew).slice(0, EDIT_AGENT_MEASURES_PER_CALL)])], reads);
    for (const id of wanted) {
      const found = rows.get(id);
      if (!found) return no(id, 'missing');
      const { state } = found.creation;
      if (state !== 'ready') return no(id, state === 'filming' && found.row.status === 'succeeded' ? 'storing' : state);
    }
    const isSized = (id: string) => Boolean(sizeIn(rows.get(id)!.row));
    const brought = wanted.filter((id) => (
      (rows.get(id)!.creation.kind !== 'picture' && (!known.has(id) || mayBeAGuess(known.get(id)!)))
      // The first clip of an empty film gives it its shape, so that has to be known too.
      || (doc.shots.length === 0 && id === wanted[0] && rows.get(id)!.creation.kind !== 'sound' && !isSized(id))
    ));
    const unread = brought.filter(isNew);
    if (unread.length > EDIT_AGENT_MEASURES_PER_CALL) return no(unread[EDIT_AGENT_MEASURES_PER_CALL], 'many');
    facts = await readAllFacts(userId, [...new Set([...brought, ...guessed])], rows, reads);
  } catch (error) {
    // A change that brings nothing in goes on with the lengths as they are stored.
    if (wanted.length === 0) return { ok: true, doc, media: new Map(), unchecked: guessed.length > 0 };
    if (error instanceof LibraryUnread) return { ok: false, kind: 'library' };
    throw error;
  }
  const media = new Map<string, EditAgentMedia>();
  for (const id of wanted) {
    const { creation, row } = rows.get(id)!;
    const seconds = creation.kind === 'picture' ? 0 : facts.has(id) ? facts.get(id)!.seconds : known.get(id)!;
    // Never a guess: an edit cut to the wrong length would be cut in the wrong place.
    if (seconds === null) return no(id, 'unread');
    const size = sizeIn(row) ?? sizeIn({ media: facts.get(id) });
    media.set(id, { kind: creation.kind, name: creation.name, seconds, ...size });
  }
  const settled = withRealLengths(doc, facts);
  return { ok: true, doc: settled, media, unchecked: staysGuessed(guessed, settled, facts) };
}

function sizeIn(row: Record<string, unknown>): { width: number; height: number } | null {
  const { width, height } = (typeof row.media === 'object' && row.media !== null ? row.media : {}) as { width?: unknown; height?: unknown };
  return typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0 ? { width, height } : null;
}

/**
 * An edit for somebody who reads it and has no page that plays it: with its clips' real lengths, and which
 * of them are not there to be played. Where that cannot be checked it is given as it is stored, and said so.
 */
export async function readEditForAgent({ supabase, userId, editId, reads }: {
  supabase: SupabaseClient;
  userId: string;
  editId: string;
  reads: EditMediaReads;
}): Promise<{ ok: true; edit: StoredVideoEdit; states: Map<string, EditCreationState>; unchecked: boolean } | Failure> {
  const stored = await readVideoEdit({ supabase, userId, editId });
  if (!stored.ok) return stored;
  const { edit } = stored.body;
  const states = new Map<string, EditCreationState>();
  const ids = [...new Set([...edit.doc.shots, ...edit.doc.layers, ...edit.doc.sounds].filter(({ source }) => source.kind === 'creation').map(({ source }) => source.id.toLowerCase()))];
  try {
    const rows = await readRows(ids, reads);
    for (const id of ids) {
      const state = rows.get(id)?.creation.state ?? 'gone';
      if (state !== 'ready') states.set(id, state);
    }
    const guessed = guessedIn(edit.doc);
    const facts = await readAllFacts(userId, guessed, rows, reads);
    const doc = withRealLengths(edit.doc, facts);
    // One that is not there to be played says so itself.
    return { ok: true, edit: { ...edit, doc }, states, unchecked: staysGuessed(guessed.filter((id) => !states.has(id)), doc, facts) };
  } catch (error) {
    if (!(error instanceof LibraryUnread) && !(error instanceof BackendRateLimitError)) throw error;
    return { ok: true, edit, states, unchecked: ids.length > 0 };
  }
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
  if (!read.ok) return { ok: false, kind: 'operations', errors: read.errors, unchecked: false };
  // Asked before any clip is looked up: a repeat is answered with its edit whatever has become of its clips since.
  const standing = read.ops.length > 0 ? await standingAnswerToCreate({ serviceClient, userId, createKey }) : null;
  if (standing) return standing.ok ? { ok: true, edit: standing.edit, applied: [], refs: {}, replayed: true, kept: null, unchecked: guessedIn(standing.edit.doc).length > 0 } : refusedBy(standing);
  const found = await findMedia(userId, createVideoEditDoc(), read.ops, reads);
  if (!found.ok) return found;
  const change = applyEditAgentOps(found.doc, read.ops, found.media);
  if (!change.ok) return { ok: false, kind: 'operations', errors: change.errors, unchecked: found.unchecked };
  const created = await createVideoEdit({ serviceClient, userId, input: { title, doc: change.doc, createKey } });
  if (!created.ok) return refusedBy(created);
  const replayed = created.body.replayed === true;
  // A repeat is answered with the edit as it is stored, which this batch may not describe.
  return { ok: true, edit: created.body.edit, applied: replayed ? [] : change.applied, refs: replayed ? {} : change.refs, replayed, kept: null, unchecked: replayed ? guessedIn(created.body.edit.doc).length > 0 : found.unchecked };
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
  if (!read.ok) return { ok: false, kind: 'operations', errors: read.errors, unchecked: false };
  const stored = await readVideoEdit({ supabase, userId, editId });
  if (!stored.ok) return refusedBy(stored);
  const { edit } = stored.body;
  if (edit.docVersion !== docVersion) return { ok: false, kind: 'conflict', edit, unchecked: guessedIn(edit.doc).length > 0 };

  const found = await findMedia(userId, edit.doc, read.ops, reads);
  if (!found.ok) return found;
  const change = applyEditAgentOps(found.doc, read.ops, found.media);
  if (!change.ok) return { ok: false, kind: 'operations', errors: change.errors, unchecked: found.unchecked };
  if (change.doc === found.doc && (title === undefined || title.trim() === edit.title)) {
    return { ok: true, edit: { ...edit, doc: found.doc }, applied: change.applied, refs: change.refs, replayed: false, kept: null, unchecked: found.unchecked };
  }

  // Before anything is put by: an answer that says nothing was written has to be so.
  const refusal = refusalOfVideoEdit(change.doc, title);
  if (refusal) return refusedBy(refusal);

  let kept: boolean | null = null;
  if (edit.doc.shots.length > 0 && !(await didAgentLeaveEditAt(serviceClient, { userId, editId, docVersion, at: edit.updatedAt }).catch((error: unknown) => {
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
    return now.ok ? { ok: false, kind: 'conflict', edit: now.body.edit, unchecked: guessedIn(now.body.edit.doc).length > 0 } : refusedBy(now);
  }
  return { ok: true, edit: { ...saved.body.edit, doc: { ...change.doc, name: saved.body.edit.title } }, applied: change.applied, refs: change.refs, replayed: false, kept, unchecked: found.unchecked };
}
