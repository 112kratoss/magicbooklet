/**
 * Keeps a paid start of an edit until it is answered, in this tab's own storage: a page that is loaded
 * again, or left and opened again, asks about it under the same key and pays for nothing twice. The video
 * creator keeps its own the same way (generation-model-client.ts).
 *
 * One for each edit, each account and each kind of start. Another tab never sees it.
 */
import type { KeptStart, StartKeeper } from './video-edit-starts';

const PREFIX = 'magicbooklet:edit-start:v1';
/** Past this nobody asks about a start any more: what it made is long in the library. */
export const START_KEPT_MS = 24 * 60 * 60 * 1000;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function tabStorage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function createStartKeeper<Place, Run>(kind: 'shot' | 'sound', editId: string, userId: string, storage: Storage | null = tabStorage()): StartKeeper<Place, Run> {
  const name = `${PREFIX}:${kind}:${editId}`;
  const forget = () => {
    try {
      storage?.removeItem(name);
    } catch {
      // A browser that keeps nothing has nothing to forget.
    }
  };
  return {
    read() {
      try {
        const raw = storage?.getItem(name);
        if (!raw) return null;
        const value: unknown = JSON.parse(raw);
        if (isObject(value) && value.userId === userId && typeof value.at === 'number' && Date.now() - value.at < START_KEPT_MS && typeof value.key === 'string' && isObject(value.place) && isObject(value.run)) {
          return { place: value.place, run: value.run, key: value.key } as unknown as KeptStart<Place, Run>;
        }
      } catch {
        // Not readable: as good as none.
      }
      forget();
      return null;
    },
    write(kept) {
      if (!kept) {
        forget();
        return;
      }
      try {
        storage?.setItem(name, JSON.stringify({ ...kept, userId, at: Date.now() }));
      } catch {
        // Kept by the page alone then, which still covers every check made from it.
      }
    },
  };
}
