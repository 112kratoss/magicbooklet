/**
 * The creator's own creations, for an edit: pages of them to choose from, and the ones it names. Read
 * from their library with the page's session, which answers their creations and nobody else's. What a
 * creation is played from is read each time and stored nowhere.
 */
import type { LayoutFetch } from './layout-session-fetch';
import { readJsonResponse } from './read-json-response';
import { plainVideoEditText } from './video-edit-doc';

export type EditCreationKind = 'clip' | 'picture' | 'sound';

export interface EditCreation {
  id: string;
  kind: EditCreationKind;
  /** Its title, or what it was asked for with. */
  name: string;
  /** `ready` has a file; `filming` is still being made; `failed` gave its credits back; `gone` has no file any more. */
  state: 'ready' | 'filming' | 'failed' | 'gone';
  url: string | null;
  /** Of a clip, a smaller copy that every browser plays, where there is one: some models film in a way that not every computer can show. */
  copy: string | null;
  /** A picture that stands for it. */
  poster: string | null;
  /** What it was asked for with, and the model that made it. Empty where the library does not say. */
  prompt: string;
  model: string;
}

export interface EditCreationPage {
  creations: EditCreation[];
  next: string | null;
}

export interface EditLibrary {
  /** Finished creations of one kind, newest first. */
  page(kind: EditCreationKind, cursor: string | null): Promise<EditCreationPage>;
  /** Each of these: what it is now, or null where the creator has none by that id. */
  find(ids: readonly string[]): Promise<Map<string, EditCreation | null>>;
  /**
   * Has the site ask how a clip that is still being filmed is doing. The library says only what the site was
   * told, and where that message was lost, this is what finds out, as it is for the video creator. What is
   * learned is in the library the next time it is read.
   */
  chase(id: string): Promise<void>;
}

const PAGE_SIZE = 48;
const ENOUGH = 12;
const PAGES_A_PRESS = 5;
const IDS_A_READ = 50;
const NAME_LENGTH = 80;

const text = (value: unknown): string => (typeof value === 'string' ? value.replace(/\s+/gu, ' ').trim() : '');
const address = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);

/** A library row as an edit sees it, or null for a kind an edit has no use for. */
export function readEditCreation(row: Record<string, unknown>): EditCreation | null {
  if (typeof row.id !== 'string') return null;
  const kind = row.category === 'video' || row.category === 'motion' ? 'clip' : row.category === 'image' ? 'picture' : row.category === 'audio' ? 'sound' : null;
  if (!kind) return null;
  const url = address(row.output_url);
  const status = text(row.status);
  const lost = Boolean(row.moderation_removed_at) || Boolean(row.source_unavailable_at);
  const media = typeof row.media === 'object' && row.media !== null ? (row.media as Record<string, unknown>) : {};
  const state = lost ? 'gone' : status === 'succeeded' ? (url ? 'ready' : 'filming') : status === 'failed' || status === 'canceled' ? 'failed' : 'filming';
  return {
    id: row.id,
    kind,
    name: plainVideoEditText(text(row.title) || text(row.prompt), NAME_LENGTH),
    state,
    url: state === 'ready' ? url : null,
    copy: state === 'ready' && kind === 'clip' ? address(media.renditionUrl) : null,
    poster: state === 'gone' ? null : address(row.preview_url) ?? (kind === 'picture' ? url : null),
    prompt: (typeof row.whole_prompt === 'string' ? row.whole_prompt : typeof row.prompt === 'string' ? row.prompt : '').trim(),
    model: text(row.model),
  };
}

export function createEditLibrary(send: LayoutFetch): EditLibrary {
  const read = async (params: Record<string, string>): Promise<{ rows: Record<string, unknown>[]; next: string | null }> => {
    const response = await send(`/api/generations?${new URLSearchParams({ detail: 'summary', ...params }).toString()}`);
    const answer = await readJsonResponse<{ generations?: unknown; pagination?: { nextCursor?: unknown } }>(response);
    if (!response.ok || !Array.isArray(answer.generations)) throw new Error('The library was not read.');
    const next = answer.pagination?.nextCursor;
    return { rows: answer.generations as Record<string, unknown>[], next: typeof next === 'string' && next !== '' ? next : null };
  };
  return {
    async page(kind, cursor) {
      const creations: EditCreation[] = [];
      let next = cursor;
      // The library lists every kind together: a press reads on until there is something to look at.
      for (let pages = 0; pages < PAGES_A_PRESS; pages++) {
        const answer = await read({ limit: String(PAGE_SIZE), ...(next ? { cursor: next } : {}) });
        for (const row of answer.rows) {
          const creation = readEditCreation(row);
          if (creation?.kind === kind && creation.state === 'ready') creations.push(creation);
        }
        next = answer.next;
        if (next === null || creations.length >= ENOUGH) break;
      }
      return { creations, next };
    },
    async find(ids) {
      const found = new Map<string, EditCreation | null>(ids.map((id) => [id, null]));
      const asked = [...found.keys()];
      for (let from = 0; from < asked.length; from += IDS_A_READ) {
        // An archived creation is still the creator's.
        const { rows } = await read({ ids: asked.slice(from, from + IDS_A_READ).join(','), includeArchived: 'true' });
        for (const row of rows) {
          const creation = readEditCreation(row);
          if (creation) found.set(creation.id, creation);
        }
      }
      return found;
    },
    async chase(id) {
      await send(`/api/generate-video?id=${encodeURIComponent(id)}`).catch(() => undefined);
    },
  };
}
