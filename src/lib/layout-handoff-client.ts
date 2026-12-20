// The video creator's side of Layout Studio's hand-off. The studio opens
// `/create-video?layout=<export id>&layoutOf=<layout id>`; the creator reads that export from the
// server, fetches its clip, and takes it as a reference video like one the creator had picked from
// their own files. No engine, no three.js: the creator never loads the studio.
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
} as const;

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

const defaultReadUrl = async (storagePath: string): Promise<string> => {
  const { refreshTemporaryMediaUrl } = await import('./temporary-media-upload');
  return refreshTemporaryMediaUrl(storagePath);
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
  input: { exportId: string; layoutId: string },
  dependencies: LayoutHandOffDependencies = {},
): Promise<LayoutHandOffAnswer> {
  const fetchImpl = dependencies.fetchImpl ?? ((address: string, init?: RequestInit) => fetch(address, init));
  const readUrl = dependencies.readUrl ?? defaultReadUrl;
  try {
    const response = await fetchImpl(layoutHandOffReadAddress(input), { method: 'GET' });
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

/** The address with the hand-off taken out, once it has been read: a reload does not read it again. */
export function addressWithoutLayoutHandOff(address: string): string {
  const url = new URL(address, 'http://local');
  url.searchParams.delete('layout');
  url.searchParams.delete('layoutOf');
  const query = url.searchParams.toString();
  return `${url.pathname}${query ? `?${query}` : ''}${url.hash}`;
}
