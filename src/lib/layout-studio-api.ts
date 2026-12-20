// The studio's calls to the layout routes (`/api/layouts`, `/api/layouts/[id]`), from the browser.
// Same-origin requests on the session's own cookie. An answer is read without throwing and turned
// into what the save coordinator acts on: stored, a newer copy exists, or not stored and why.
import type { LayoutDoc } from './layout-doc-limits';
import { readJsonResponse } from './read-json-response';

export type LayoutSaveAnswer =
  | { ok: true; id: string; docVersion: number }
  /** The server holds a newer version than the one this save was made from. */
  | { ok: false; reason: 'conflict'; docVersion: number }
  /** `missing`: the layout is gone. `refused`: the server turned this document down. `failed`: nothing is known. */
  | { ok: false; reason: 'missing' | 'refused' | 'failed'; message: string };

export type LayoutLoadAnswer =
  | { ok: true; id: string; title: string; docVersion: number; doc: LayoutDoc }
  | { ok: false; reason: 'missing' | 'failed' };

export interface LayoutSendOptions {
  /** True for a save sent as the page is left: the browser finishes it after the page is gone. */
  leaving?: boolean;
}

export interface LayoutStudioApi {
  create(input: { title: string; doc: LayoutDoc }, options?: LayoutSendOptions): Promise<LayoutSaveAnswer>;
  save(id: string, input: { docVersion: number; doc: LayoutDoc }, options?: LayoutSendOptions): Promise<LayoutSaveAnswer>;
  load(id: string): Promise<LayoutLoadAnswer>;
}

// A request that outlives its page may carry 64 KiB at most, all such requests of the page together.
const KEEPALIVE_BODY_BYTES = 60_000;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

interface SavedBody {
  layout?: { id?: unknown; title?: unknown; docVersion?: unknown; doc?: unknown };
  error?: unknown;
  code?: unknown;
  docVersion?: unknown;
}

export function createLayoutStudioApi(fetchImpl: Fetch = (input, init) => fetch(input, init)): LayoutStudioApi {
  const send = async (url: string, method: 'POST' | 'PATCH', payload: unknown, options?: LayoutSendOptions): Promise<LayoutSaveAnswer> => {
    const body = JSON.stringify(payload);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: options?.leaving === true && body.length <= KEEPALIVE_BODY_BYTES,
      });
    } catch {
      return { ok: false, reason: 'failed', message: '' };
    }
    const answer = await readJsonResponse<SavedBody>(response);
    if (response.ok) {
      const id = answer.layout?.id;
      const docVersion = answer.layout?.docVersion;
      if (typeof id === 'string' && typeof docVersion === 'number') return { ok: true, id, docVersion };
      return { ok: false, reason: 'failed', message: '' };
    }
    const message = typeof answer.error === 'string' ? answer.error : '';
    if (response.status === 409 && answer.code === 'LAYOUT_VERSION_CONFLICT') {
      return { ok: false, reason: 'conflict', docVersion: typeof answer.docVersion === 'number' ? answer.docVersion : 0 };
    }
    if (response.status === 404) return { ok: false, reason: 'missing', message };
    if (response.status >= 400 && response.status < 500) return { ok: false, reason: 'refused', message };
    return { ok: false, reason: 'failed', message };
  };

  return {
    create: (input, options) => send('/api/layouts', 'POST', input, options),
    save: (id, input, options) => send(`/api/layouts/${encodeURIComponent(id)}`, 'PATCH', input, options),
    async load(id) {
      let response: Response;
      try {
        response = await fetchImpl(`/api/layouts/${encodeURIComponent(id)}`, { method: 'GET' });
      } catch {
        return { ok: false, reason: 'failed' };
      }
      const answer = await readJsonResponse<SavedBody>(response);
      if (!response.ok) return { ok: false, reason: response.status === 404 || response.status === 400 ? 'missing' : 'failed' };
      const layout = answer.layout;
      if (!layout || typeof layout.id !== 'string' || typeof layout.docVersion !== 'number' || !layout.doc || typeof layout.doc !== 'object') {
        return { ok: false, reason: 'failed' };
      }
      return {
        ok: true,
        id: layout.id,
        title: typeof layout.title === 'string' ? layout.title : '',
        docVersion: layout.docVersion,
        doc: layout.doc as LayoutDoc,
      };
    },
  };
}
