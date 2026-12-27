/**
 * Files from the creator's own computer: music, a recording, a clip made elsewhere. They are kept in
 * this browser (IndexedDB) and never sent anywhere; the edit holds only what a file is called. Opened
 * on another computer the edit says which file it misses, and takes it again.
 */
import { plainVideoEditName, plainVideoEditText, type VideoEditSource } from './video-edit-doc';

export type EditFileSource = Extract<VideoEditSource, { kind: 'file' }>;

const DATABASE = 'magicbooklet-video-edits';
const STORE = 'files';

interface KeptFile {
  /** Whose it is and which it is: two accounts on one computer do not see each other's. */
  key: string;
  owner: string;
  id: string;
  file: Blob;
  keptAt: number;
}

export interface EditFiles {
  /** Keeps a file, and names it for an edit. Rejects where the browser has no room or keeps nothing (a private window). */
  keep(file: File): Promise<EditFileSource>;
  /** Names a file for as long as the page is open, and keeps nothing: what is only looked at takes no room. */
  lend(file: File): Promise<EditFileSource>;
  /** Puts a file back under the name an edit already has for it. */
  keepAs(source: EditFileSource, file: File): Promise<void>;
  read(source: EditFileSource): Promise<Blob | null>;
  /** Lets go of files whose edit was deleted. */
  drop(ids: readonly string[]): Promise<void>;
}

const TYPES: Record<string, string> = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', flac: 'audio/flac',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif',
};

/** What a file is, by its own word or its ending: some systems give a sound no type at all. */
export function editFileType(file: Pick<File, 'name' | 'type'>): string | null {
  const type = file.type.split(';')[0].trim().toLowerCase();
  if (/^(video|audio|image)\/[a-z0-9.+-]{1,60}$/u.test(type)) return type;
  return TYPES[/\.([a-z0-9]+)$/iu.exec(file.name)?.[1]?.toLowerCase() ?? ''] ?? null;
}

/** A file's name as a document may hold it: plain, and no longer than it allows. */
export function editFileName(name: string, most: number): string {
  const plain = plainVideoEditName(name.replace(/\s+/gu, ' '), name.length);
  return (plain.length > most ? `${plainVideoEditText(plain, most - 1)}…` : plain) || 'File';
}

const asked = <T>(request: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error ?? new Error('The file was not read.'));
});
/** What was written is kept once the browser has written all of it: a disk that is full says so only then. */
const written = (transaction: IDBTransaction): Promise<void> => new Promise((resolve, reject) => {
  const failed = () => reject(transaction.error ?? new Error('The file was not kept.'));
  transaction.oncomplete = () => resolve();
  transaction.onerror = failed;
  transaction.onabort = failed;
});

export function createEditFiles(owner: string, nameLength: number): EditFiles {
  let opened: Promise<IDBDatabase> | null = null;
  const open = () => {
    opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('This browser keeps no files.'));
        return;
      }
      const request = indexedDB.open(DATABASE, 1);
      request.onupgradeneeded = () => void request.result.createObjectStore(STORE, { keyPath: 'key' });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error ?? new Error('This browser keeps no files.'));
    });
    // A browser that refused once is asked again the next time.
    opened.catch(() => { opened = null; });
    return opened;
  };
  const change = async (make: (store: IDBObjectStore) => void) => {
    const transaction = (await open()).transaction(STORE, 'readwrite');
    const done = written(transaction);
    make(transaction.objectStore(STORE));
    await done;
  };
  const put = (id: string, file: Blob) => {
    const kept: KeptFile = { key: `${owner}:${id}`, owner, id, file, keptAt: Date.now() };
    return change((store) => void store.put(kept));
  };

  const lent = new Map<string, File>();
  const named = (file: File): EditFileSource => {
    const type = editFileType(file);
    if (!type) throw new Error('This kind of file cannot be used.');
    return { kind: 'file', id: crypto.randomUUID(), name: editFileName(file.name, nameLength), type, bytes: Math.max(1, file.size) };
  };

  return {
    async keep(file) {
      const source = named(file);
      await put(source.id, file);
      return source;
    },
    async lend(file) {
      const source = named(file);
      lent.set(source.id, file);
      return source;
    },
    keepAs: (source, file) => put(source.id, file),
    async read(source) {
      const held = lent.get(source.id);
      if (held) return held;
      const kept = await asked<KeptFile | undefined>((await open()).transaction(STORE, 'readonly').objectStore(STORE).get(`${owner}:${source.id}`));
      return kept?.file ?? null;
    },
    drop: (ids) => change((store) => {
      for (const id of ids) store.delete(`${owner}:${id}`);
    }),
  };
}
