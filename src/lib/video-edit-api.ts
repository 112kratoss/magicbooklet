/** `/api/edits` from the browser, with the page's session. */
import type { LayoutFetch } from './layout-session-fetch';
import { readJsonResponse } from './read-json-response';
import { videoEditTextBytes, type VideoEditDoc } from './video-edit-doc';
import type { EditSoundAsk, EditSoundPrices } from './video-edit-made-sounds';
import type { SavedVideoEditFilm, StoredVideoEdit, VideoEditListItem, VideoEditVersion } from './video-edits';

export type EditApiAnswer<Body> =
  | { ok: true; body: Body }
  /** `status` 0: nothing answered, or what did could not be read. What was asked for may have been done. */
  | { ok: false; status: number; code: string | null; body: Record<string, unknown> };

export interface EditApi {
  list(): Promise<EditApiAnswer<{ edits: VideoEditListItem[]; limit: number }>>;
  read(id: string): Promise<EditApiAnswer<{ edit: StoredVideoEdit }>>;
  /** `key`: made once for this new edit, and sent again with every retry of it. */
  create(key: string, doc: VideoEditDoc): Promise<EditApiAnswer<{ edit: StoredVideoEdit }>>;
  save(id: string, docVersion: number, doc: VideoEditDoc): Promise<EditApiAnswer<{ edit: VideoEditListItem }>>;
  rename(id: string, docVersion: number, title: string): Promise<EditApiAnswer<{ edit: VideoEditListItem }>>;
  remove(id: string): Promise<EditApiAnswer<{ deleted: true }>>;
  versions(id: string): Promise<EditApiAnswer<{ versions: VideoEditVersion[]; limit: number }>>;
  /** Puts by what is stored now, by a name or without one. */
  keepVersion(id: string, title: string | null): Promise<EditApiAnswer<{ version: VideoEditVersion }>>;
  readVersion(id: string, versionId: string): Promise<EditApiAnswer<{ version: VideoEditVersion & { doc: VideoEditDoc } }>>;
  removeVersion(id: string, versionId: string): Promise<EditApiAnswer<{ deleted: true }>>;
  /** Saves a film to Studio, from where it was uploaded to. `key`: made once for this film, and sent again with every try. */
  saveFilm(id: string, film: { storagePath: string; seconds: number }, key: string): Promise<EditApiAnswer<{ film: SavedVideoEditFilm }>>;
  soundPrices(): Promise<EditApiAnswer<{ prices: EditSoundPrices }>>;
  /** Has a voice or a sound made. It spends credits: `key` is made once for this press and sent again with every retry of it. */
  startSound(ask: EditSoundAsk, shownCredits: number, key: string): Promise<EditApiAnswer<{ generationId: string; remainingCredits: number }>>;
}

/** What a browser will still send of a request once its page is gone. */
const KEEPALIVE_BYTES = 60_000;
/** A request that nothing answers for this long is given up: a save or a start that hangs holds back all that waits for it. */
const MOST_MS = 60_000;
/** A start takes its pictures in before it answers. */
export const START_MOST_MS = 120_000;
/** A film is copied to where it is kept before the answer: 250 MB of it at most. */
const FILM_MOST_MS = 120_000;

/** Does `work` within a time. Past it the work is called off, and ends as a request that never reached anybody. */
export async function inTime<T>(most: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new TypeError('No answer came in time.'));
      stop.abort();
    }, most);
  });
  try {
    return await Promise.race([work(stop.signal), late]);
  } finally {
    clearTimeout(timer);
  }
}

export function createEditApi(send: LayoutFetch): EditApi {
  const ask = async <Body>(path: string, init?: RequestInit, most = MOST_MS): Promise<EditApiAnswer<Body>> => {
    try {
      return await inTime(most, async (signal) => {
        const response = await send(`/api/edits${path}`, { ...init, signal });
        const body = await readJsonResponse<Record<string, unknown>>(response, { unreadableSuccess: 'The answer was cut off.' });
        return response.ok ? { ok: true, body: body as Body } : { ok: false, status: response.status, code: typeof body.code === 'string' ? body.code : null, body };
      });
    } catch {
      return { ok: false, status: 0, code: null, body: {} };
    }
  };
  const json = (method: string, body: unknown, headers: Record<string, string> = {}): RequestInit => (
    { method, headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }
  );
  const one = (id: string) => `/${encodeURIComponent(id)}`;
  return {
    list: () => ask(''),
    read: (id) => ask(one(id)),
    create: (key, doc) => ask('', json('POST', { doc }, { 'Idempotency-Key': key })),
    save(id, docVersion, doc) {
      const init = json('PATCH', { docVersion, doc });
      // Any save may be under way as its tab is closed, so every one the browser will finish by itself is marked so.
      return ask(one(id), videoEditTextBytes(init.body as string) < KEEPALIVE_BYTES ? { ...init, keepalive: true } : init);
    },
    rename: (id, docVersion, title) => ask(one(id), json('PATCH', { docVersion, title })),
    remove: (id) => ask(one(id), { method: 'DELETE' }),
    versions: (id) => ask(`${one(id)}/versions`),
    keepVersion: (id, title) => ask(`${one(id)}/versions`, json('POST', title === null ? {} : { title })),
    readVersion: (id, versionId) => ask(`${one(id)}/versions${one(versionId)}`),
    removeVersion: (id, versionId) => ask(`${one(id)}/versions${one(versionId)}`, { method: 'DELETE' }),
    saveFilm: (id, film, key) => ask(`${one(id)}/films`, json('POST', film, { 'Idempotency-Key': key }), FILM_MOST_MS),
    soundPrices: () => ask('/sounds'),
    startSound: (sound, expectedCostCredits, key) => ask('/sounds', json('POST', { ...sound, expectedCostCredits }, { 'Idempotency-Key': key }), START_MOST_MS),
  };
}
