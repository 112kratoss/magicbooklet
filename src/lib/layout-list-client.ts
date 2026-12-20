// The list's calls to the layout routes, from the browser: `GET /api/layouts`, a rename
// (`PATCH /api/layouts/[id]` with a title and no document) and `DELETE /api/layouts/[id]`. Each
// answer is read without throwing and turned into what the list acts on.
import { readLayoutListPage, type LayoutListPage } from './layout-list';
import { readJsonResponse } from './read-json-response';

export type LayoutListAnswer = { ok: true; page: LayoutListPage } | { ok: false };

export type LayoutRenameAnswer =
  | { ok: true; title: string; docVersion: number; updatedAt: string }
  /** `missing`: the layout is gone. `refused`: the server turned the name down, and says why. */
  | { ok: false; reason: 'missing' | 'refused' | 'failed'; message: string };

export type LayoutDeleteAnswer = { ok: true } | { ok: false; reason: 'failed' };

export interface LayoutListApi {
  list(): Promise<LayoutListAnswer>;
  rename(id: string, input: { docVersion: number; title: string }): Promise<LayoutRenameAnswer>;
  remove(id: string): Promise<LayoutDeleteAnswer>;
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

interface RenameBody {
  layout?: { title?: unknown; docVersion?: unknown; updatedAt?: unknown };
  error?: unknown;
  code?: unknown;
  docVersion?: unknown;
}

const layoutUrl = (id: string): string => `/api/layouts/${encodeURIComponent(id)}`;

export function createLayoutListApi(fetchImpl: Fetch = (input, init) => fetch(input, init)): LayoutListApi {
  const sendRename = async (id: string, docVersion: number, title: string): Promise<{ response: Response; body: RenameBody } | null> => {
    try {
      const response = await fetchImpl(layoutUrl(id), {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ docVersion, title }),
      });
      return { response, body: await readJsonResponse<RenameBody>(response) };
    } catch {
      return null;
    }
  };

  return {
    async list() {
      let response: Response;
      try {
        response = await fetchImpl('/api/layouts', { method: 'GET' });
      } catch {
        return { ok: false };
      }
      if (!response.ok) return { ok: false };
      const page = readLayoutListPage(await readJsonResponse(response));
      return page ? { ok: true, page } : { ok: false };
    },

    async rename(id, { docVersion, title }) {
      let sent = await sendRename(id, docVersion, title);
      // The layout was saved somewhere else since the list was read (it is open in another tab).
      // A new name changes nothing of the document, so it is sent once more at the version the
      // server says it holds.
      if (sent && sent.response.status === 409 && sent.body.code === 'LAYOUT_VERSION_CONFLICT' && typeof sent.body.docVersion === 'number') {
        sent = await sendRename(id, sent.body.docVersion, title);
      }
      if (!sent) return { ok: false, reason: 'failed', message: '' };
      const { response, body } = sent;
      const message = typeof body.error === 'string' ? body.error : '';
      if (response.ok) {
        const layout = body.layout;
        if (typeof layout?.docVersion !== 'number') return { ok: false, reason: 'failed', message: '' };
        return {
          ok: true,
          title: typeof layout.title === 'string' ? layout.title : title,
          docVersion: layout.docVersion,
          updatedAt: typeof layout.updatedAt === 'string' ? layout.updatedAt : new Date().toISOString(),
        };
      }
      if (response.status === 404) return { ok: false, reason: 'missing', message };
      // A second conflict is a layout being saved as we speak: nothing the creator typed is wrong.
      if (response.status >= 400 && response.status < 500 && response.status !== 409 && response.status !== 429) {
        return { ok: false, reason: 'refused', message };
      }
      return { ok: false, reason: 'failed', message };
    },

    async remove(id) {
      let response: Response;
      try {
        response = await fetchImpl(layoutUrl(id), { method: 'DELETE' });
      } catch {
        return { ok: false, reason: 'failed' };
      }
      // A layout already gone is what was asked for.
      return response.ok || response.status === 404 ? { ok: true } : { ok: false, reason: 'failed' };
    },
  };
}
