// The video creator's side of Layout Studio's hand-off. The studio opens
// `/create-video?layout=<export id>&layoutOf=<layout id>`, with `&layoutFilm=1` for a film's; the creator reads that export from the
// server, fetches its clip, and takes it as a reference video like one the creator had picked from
// their own files. No engine, no three.js: the creator never loads the studio.
import { createLayoutSessionFetch, type LayoutSession } from './layout-session-fetch';
import { readJsonResponse } from './read-json-response';

/** The words the creator says about a hand-off. Drafts of 2026-12-20: not yet read by the owner. */
export const LAYOUT_HAND_OFF_WORDS = {
  loading: 'Getting your layout clip…',
  /** The clip's name on its tile. */
  clipName: 'Layout clip',
  gone: 'That layout clip is no longer stored. Export it again in Layout Studio.',
  missing: 'That layout clip was not found in your account.',
  failed: 'Your layout clip did not load. Check your connection, then open it from Layout Studio again.',
  /** The model the page is on takes no reference clip, so the clip waits for one that does. */
  noSlot: (model: string) => `${model} takes no reference clip. Pick a model that does to use your layout clip.`,
  /** The clip is among the reference videos and this run has no way to call it the layout. */
  notMarked: (model: string) =>
    `Your layout clip is in the reference videos, but this run on ${model} cannot be told to follow it. Pick a model that follows a layout and it is marked for you.`,
  /** The address names the export or its layout, not both. */
  incomplete: 'That layout link is incomplete. Open the clip from Layout Studio again.',
  /** The address also opens a remix, which wins. */
  withRemix: 'This link opens a remix, so the layout clip was left out. Open the clip from Layout Studio again.',
} as const;

/**
 * What the page does with a hand-off its address names. The studio's own link always names the
 * export and its layout and never a remix; a link changed by hand, or cut short, is turned down
 * with a reason the page says, in place of a clip that silently never arrives. A remix in the
 * same address wins: it opens on its own run's inputs, and the page reads no draft's files for
 * it, which a handed-off clip waits for.
 */
export type LayoutHandOffOpening =
  | { kind: 'none' }
  | { kind: 'take'; exportId: string; layoutId: string }
  | { kind: 'refused'; why: 'incomplete' | 'withRemix' };

export function layoutHandOffOpening(address: {
  layoutExportId?: string | null;
  layoutId?: string | null;
  remixId?: string | null;
}): LayoutHandOffOpening {
  const exportId = address.layoutExportId || null;
  const layoutId = address.layoutId || null;
  if (!exportId && !layoutId) return { kind: 'none' };
  if (address.remixId) return { kind: 'refused', why: 'withRemix' };
  if (!exportId || !layoutId) return { kind: 'refused', why: 'incomplete' };
  return { kind: 'take', exportId, layoutId };
}

/**
 * Where a clip that was handed over stands once it is among the page's reference videos:
 * `mark` it as the layout; or say why it is not marked, on a model with no clip slot (`noSlot`)
 * or on a run that has a slot and no way to call a clip in it the layout (`notMarked`). The clip
 * keeps waiting either way and is marked when the creator picks a model that follows one.
 * `waiting` until the clip is drawn and the model's own facts are read: nothing is said on a guess.
 */
export function layoutHandOffStanding(input: {
  /** The clip is among the reference videos the page holds. */
  held: boolean;
  /** The chosen model's facts are in from the catalog. */
  modelRead: boolean;
  /** This run carries its clips on a model the layout lines have words for. */
  canMark: boolean;
  /** How many reference clips the model takes. */
  clipSlots: number;
}): 'waiting' | 'mark' | 'noSlot' | 'notMarked' {
  if (!input.held || !input.modelRead) return 'waiting';
  if (input.canMark) return 'mark';
  return input.clipSlots === 0 ? 'noSlot' : 'notMarked';
}

/** What the studio's export record says of a clip, as far as the creator reads it. */
export interface LayoutHandOffExport {
  id: string;
  clipPath: string;
  clipContentType: string;
  durationS: number;
  aspect: string;
}

export type LayoutHandOffAnswer =
  | { ok: true; export: LayoutHandOffExport; file: File }
  /** `gone`: the export is the account's, but its clip was cleared from the upload area. */
  | { ok: false; reason: 'gone' | 'missing' | 'failed' };

export interface LayoutHandOffDependencies {
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  /** A fresh link to a staged upload of the account's: the upload client's, which signs it with the session. */
  readUrl?: (storagePath: string) => Promise<string>;
}

const defaultReadUrl = async (storagePath: string, accountId?: string): Promise<string> => {
  const { refreshTemporaryMediaUrl } = await import('./temporary-media-upload');
  return refreshTemporaryMediaUrl(storagePath, { userId: accountId });
};

function readExport(value: unknown): LayoutHandOffExport | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (
    typeof record.id !== 'string' ||
    typeof record.clipPath !== 'string' ||
    typeof record.clipContentType !== 'string' ||
    typeof record.durationS !== 'number' ||
    !(record.durationS > 0)
  ) {
    return null;
  }
  return {
    id: record.id,
    clipPath: record.clipPath,
    clipContentType: record.clipContentType,
    durationS: record.durationS,
    aspect: typeof record.aspect === 'string' ? record.aspect : '',
  };
}

/** The address the studio's export record is read at. */
export function layoutHandOffReadAddress(input: { exportId: string; layoutId: string }): string {
  return `/api/layouts/${encodeURIComponent(input.layoutId)}/exports?export=${encodeURIComponent(input.exportId)}`;
}

/**
 * Reads the export and fetches its clip as a file. Three answers the creator tells apart: the
 * clip; an export whose clip is gone (it can be exported again); and no such export.
 */
export async function readLayoutHandOff(
  input: { exportId: string; layoutId: string; session: LayoutSession | null },
  dependencies: LayoutHandOffDependencies = {},
): Promise<LayoutHandOffAnswer> {
  const fetchImpl = dependencies.fetchImpl ?? ((address: string, init?: RequestInit) => fetch(address, init));
  const readUrl = dependencies.readUrl ?? ((storagePath: string) => defaultReadUrl(storagePath, input.session?.user.id));
  try {
    // The record is read with the session. The clip's link is signed, and another host's: it gets no token.
    const session = createLayoutSessionFetch(input.session, { send: fetchImpl });
    const response = await session.fetch(layoutHandOffReadAddress(input), { method: 'GET' });
    const answer = await readJsonResponse<{ export?: unknown; code?: unknown }>(response);
    if (response.status === 410 || answer.code === 'LAYOUT_EXPORT_CLIP_GONE') return { ok: false, reason: 'gone' };
    if (response.status === 404) return { ok: false, reason: 'missing' };
    const exported = response.ok ? readExport(answer.export) : null;
    if (!exported) return { ok: false, reason: 'failed' };

    const clip = await fetchImpl(await readUrl(exported.clipPath), { method: 'GET' });
    // The record is read from the upload bookkeeping, which can run a moment behind the store.
    if (clip.status === 404 || clip.status === 400) return { ok: false, reason: 'gone' };
    if (!clip.ok) return { ok: false, reason: 'failed' };
    const bytes = await clip.blob();
    if (bytes.size === 0) return { ok: false, reason: 'failed' };
    const extension = exported.clipContentType === 'video/webm' ? 'webm' : 'mp4';
    return { ok: true, export: exported, file: new File([bytes], `layout-clip.${extension}`, { type: exported.clipContentType }) };
  } catch {
    return { ok: false, reason: 'failed' };
  }
}

/**
 * Whether an address's query still names a hand-off. The page is told of a hand-off by what it
 * was opened with, and it is opened with the same again when Back or Forward returns to it, long
 * after the clip was taken and the address lost the hand-off. So what the page was opened with
 * says that there was a hand-off, and the address it is on says whether there is one to take.
 */
export function addressNamesLayoutHandOff(search: string): boolean {
  const query = new URLSearchParams(search);
  return Boolean(query.get('layout') || query.get('layoutOf'));
}

type TabStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
const WAITING_KEY = 'layoutHandOffWaits';
/** The one record's two parts: an export's id and a clip's, neither of which holds a space. */
const waitingRecord = (exportId: string, clipId: string): string => `${exportId} ${clipId}`;

/**
 * The clip a hand-off brought is still to be marked as the layout: kept in the tab with the
 * hand-off's export. What says a clip waits is the page's own memory, and Back to the creator
 * draws the page afresh, with the hand-off it was first opened with and nothing to take (the
 * address lost it). The clip is the saved draft's by then, under the id it was given.
 *
 * One record for the tab, the last hand-off taken: a later hand-off's clip is the layout or
 * waits to be, and an older clip that waited no longer does. Kept one for each export, Back to
 * an older hand-off's entry marked its clip at once and took the mark from the newer one.
 */
export function keepLayoutHandOffWaiting(storage: TabStorage, exportId: string, clipId: string): void {
  try {
    storage?.setItem(WAITING_KEY, waitingRecord(exportId, clipId));
  } catch {
    // Not kept: after Back the clip is then an ordinary one, to be marked by hand.
  }
}

/** The clip of this hand-off that still waits to be marked, or null. */
export function readLayoutHandOffWaiting(storage: TabStorage, exportId: string): string | null {
  try {
    const [kept, clipId] = (storage?.getItem(WAITING_KEY) ?? '').split(' ');
    return kept === exportId && clipId ? clipId : null;
  } catch {
    return null;
  }
}

/** The clip was marked, or waits no longer: nothing is kept for this hand-off. Another's stays. */
export function forgetLayoutHandOffWaiting(storage: TabStorage, exportId: string): void {
  try {
    if (readLayoutHandOffWaiting(storage, exportId) !== null) storage?.removeItem(WAITING_KEY);
  } catch {
    // Nothing was kept there.
  }
}

/**
 * The clip that waited when the page was left, if it waits still: it is in the draft, and no clip
 * is the layout. Where another clip has the mark by now (a later hand-off, or one marked by hand)
 * this one is an ordinary clip, and marking it would take the mark from the one the run follows.
 */
export function layoutHandOffStillWaiting(waitingClipId: string | null, references: ReadonlyArray<{ id: string; role?: string | null }>): string | null {
  if (!waitingClipId) return null;
  if (references.some((reference) => reference.role === 'layout')) return null;
  return references.some((reference) => reference.id === waitingClipId) ? waitingClipId : null;
}

/** The address with the hand-off taken out, once it has been read: a reload does not read it again. */
export function addressWithoutLayoutHandOff(address: string): string {
  const url = new URL(address, 'http://local');
  url.searchParams.delete('layout');
  url.searchParams.delete('layoutOf');
  url.searchParams.delete('layoutFilm');
  const query = url.searchParams.toString();
  return `${url.pathname}${query ? `?${query}` : ''}${url.hash}`;
}
