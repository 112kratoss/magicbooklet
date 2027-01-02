/**
 * What an edit shows, brought to the page: every creation and file it names, once each, as a file in
 * memory with its real length and size. A clip is downloaded whole and played from there, so moving
 * through the film is immediate and the export reads what was already fetched.
 */
import { cardInk, forwards, isVideoEditRowId, sourceKey, type VideoEditSource, type VideoEditStock } from './video-edit-doc';
import type { EditFiles } from './video-edit-files';
import type { EditCreation, EditLibrary } from './video-edit-library';

export interface EditSourceReady {
  state: 'ready';
  file: Blob;
  /** An address in this page for the file. */
  url: string;
  poster: string | null;
  name: string;
  /** 0 for a picture. */
  seconds: number;
  /** 0 where there is nothing to see: a sound, or a film whose pictures this browser cannot read. */
  width: number;
  height: number;
}
export type EditSourceState =
  | EditSourceReady
  /** `part` is how much of the file is here, 0 to 1, where that is known. */
  | { state: 'loading'; poster: string | null; name: string; part: number }
  | { state: 'filming'; poster: string | null; name: string }
  /** `failed`: it was never made. `gone`: it is no longer in the library. `elsewhere`: a file of another computer. `broken`: this browser cannot play it. `offline`: it did not load. */
  | { state: 'failed' | 'gone' | 'elsewhere' | 'broken' | 'offline'; poster: string | null; name: string };

/** What is known of a source for something that is seen with it: a film with nothing to see would be black, and is as good as one that cannot be played. */
export const asSeen = (state: EditSourceState): EditSourceState => (
  state.state === 'ready' && state.width === 0 ? { state: 'broken', poster: state.poster, name: state.name } : state
);

export interface EditSources {
  /** What is known of a source now. Asked for the first time, it is fetched. */
  get(source: VideoEditSource): EditSourceState;
  /** What the library says of a creation, without fetching its file: a take that is not in use. Undefined until it has answered, null where there is none. */
  listed(id: string): EditCreation | null | undefined;
  /** The same, of what it has answered so far: nothing is asked for. */
  heard(id: string): EditCreation | null | undefined;
  /** The sound of a source at another pitch, as an address in this page. Null while it is being made, and where it cannot be. */
  voice(source: VideoEditSource, pitch: number): string | null;
  /** Called with a source's key (sourceKey) whenever what is known of it changes. */
  subscribe(listener: (key: string) => void): () => void;
  /** Tries again: after a failure to load, or once a file was put back. */
  retry(source: VideoEditSource): void;
  /** Tells what is known already, from a list just read, so it is not asked for again. */
  know(creations: readonly EditCreation[]): void;
  /** Resolves once a source has loaded, or has turned out not to: one still being filmed is one of those. */
  settled(source: VideoEditSource): Promise<EditSourceState>;
  dispose(): void;
}

const AT_ONCE = 3;
/** A clip being made is asked after this often, and less often the longer it takes. */
const FILMING_ASK_MS = 5_000;
const FILMING_ASK_MOST_MS = 20_000;
/** A clip still being filmed after this long is asked about where it is made, and again as often: the message that it is done can be lost. */
const FILMING_CHASE_MS = 45_000;
/** No file takes longer than this to say what it is. */
const FACTS_MOST_MS = 30_000;
/** The library's addresses last about an hour: one read longer ago than this is read again before it is used. */
const ADDRESS_GOOD_MS = 20 * 60_000;
const NOTHING = { poster: null, name: '' } as const;

/** A file's length and size, by letting the browser open it. */
export function readMediaFacts(url: string, type: 'video' | 'audio' | 'image'): Promise<{ seconds: number; width: number; height: number }> {
  if (type === 'image') {
    return new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve({ seconds: 0, width: image.naturalWidth, height: image.naturalHeight });
      image.onerror = () => reject(new Error('The picture did not open.'));
      image.src = url;
    });
  }
  return new Promise((resolve, reject) => {
    const media = document.createElement(type);
    const done = (run: () => void) => {
      clearTimeout(waited);
      media.onloadedmetadata = media.ondurationchange = media.onerror = null;
      run();
      media.removeAttribute('src');
      media.load();
    };
    const read = () => {
      // A recording made in a browser says its length only once it was looked for at the end.
      if (media.duration === Number.POSITIVE_INFINITY) {
        media.currentTime = 1e7;
        return;
      }
      if (!Number.isFinite(media.duration) || media.duration <= 0) return;
      const facts = { seconds: media.duration, width: type === 'video' ? (media as HTMLVideoElement).videoWidth : 0, height: type === 'video' ? (media as HTMLVideoElement).videoHeight : 0 };
      done(() => resolve(facts));
    };
    media.preload = 'metadata';
    media.onloadedmetadata = read;
    media.ondurationchange = read;
    media.onerror = () => done(() => reject(new Error('The file did not open.')));
    // One of no length at all never says one.
    const waited = setTimeout(() => done(() => reject(new Error('The file did not say how long it is.'))), FACTS_MOST_MS);
    media.src = url;
  });
}

async function download(url: string, onPart: (part: number) => void, signal: AbortSignal): Promise<Blob> {
  // A copy is served by the site itself, to its creator alone.
  const response = await fetch(url, { signal, credentials: url.startsWith('/') ? 'same-origin' : 'omit' });
  if (!response.ok) throw new Error(`The file was not read (${response.status}).`);
  const type = response.headers.get('content-type') ?? '';
  const total = Number(response.headers.get('content-length'));
  if (!response.body || !Number.isFinite(total) || total <= 0) return response.blob();
  const reader = response.body.getReader();
  const parts: BlobPart[] = [];
  let here = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    here += value.byteLength;
    onPart(Math.min(1, here / total));
  }
  return new Blob(parts, { type });
}

type Media = Pick<typeof import('./video-edit-media'), 'turnedFile' | 'pitchedFile'>;

export interface EditSourcesDeps {
  library: EditLibrary;
  files: EditFiles;
  /** What makes a copy of a file that plays backwards, or at another pitch. */
  media: () => Promise<Media>;
  /** Told of each creation still being filmed that this page is watching, how it ended, and when the page stops watching. */
  onFilming?: (id: string, state: 'following' | 'ready' | 'failed' | 'left') => void;
}

/** Copies at another pitch that are kept: a slider goes past many on its way. */
const VOICES_KEPT = 16;

/** A plain colour as a picture, so everything that shows a picture shows it. */
function cardState(ink: string): EditSourceReady {
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width: 64, height: 36 });
  const context = canvas.getContext('2d');
  if (context) {
    context.fillStyle = ink;
    context.fillRect(0, 0, 64, 36);
  }
  const url = canvas.toDataURL('image/png');
  return { state: 'ready', file: new Blob([]), url, poster: url, name: '', seconds: 0, width: 64, height: 36 };
}

export function createEditSources({ library, files, media, onFilming = () => {} }: EditSourcesDeps): EditSources {
  const voices = new Map<string, string | null>();
  /** The pitch last asked for of each source: the others a slider went past are not made. */
  const pitches = new Map<string, number>();
  const states = new Map<string, EditSourceState>();
  const listeners = new Set<(id: string) => void>();
  const known = new Map<string, { creation: EditCreation | null; at: number }>();
  /** Only looked at: nobody asked for their files yet. */
  const looked = new Set<string>();
  /** Those whose state waits for what the library says of them. No other is changed by it: a clip that is here stays here. */
  const awaited = new Set<string>();
  const followed = new Set<string>();
  /** When each clip that is being filmed was first seen here, or asked about last where it is made. */
  const chased = new Map<string, number>();
  /** The copies that follow what they are a copy of. */
  const turning = new Map<string, (changed: string) => void>();
  const waiting: Array<() => Promise<void>> = [];
  const stop = new AbortController();
  let running = 0;
  let asking: Set<string> | null = null;
  let filmingTimer: ReturnType<typeof setTimeout> | null = null;
  let filmingAsk = FILMING_ASK_MS;

  const tell = (id: string) => {
    if (stop.signal.aborted) return;
    for (const listener of listeners) listener(id);
  };
  const set = (id: string, state: EditSourceState) => {
    if (stop.signal.aborted) return;
    states.set(id, state);
    tell(id);
  };
  const creationOf = (id: string): EditCreation | null => known.get(id)?.creation ?? null;

  const run = () => {
    while (running < AT_ONCE && waiting.length > 0 && !stop.signal.aborted) {
      const next = waiting.shift();
      if (!next) return;
      running += 1;
      void next().finally(() => {
        running -= 1;
        run();
      });
    }
  };

  type Opened = Pick<EditSourceReady, 'file' | 'url' | 'seconds' | 'width' | 'height'>;
  /** Opens a file to see how long and how large it is. Null where this browser cannot, and where the page was left meanwhile. */
  const look = async (file: Blob, type: 'video' | 'audio' | 'image'): Promise<Opened | null> => {
    const url = URL.createObjectURL(file);
    const facts = await readMediaFacts(url, type).catch(() => null);
    if (facts && !stop.signal.aborted) return { file, url, ...facts };
    URL.revokeObjectURL(url);
    return null;
  };
  const show = (id: string, opened: Opened | null, poster: string | null, name: string) => set(id, opened ? { state: 'ready', ...opened, poster, name } : { state: 'broken', poster, name });
  const open = async (id: string, file: Blob, type: 'video' | 'audio' | 'image', poster: string | null, name: string) => show(id, await look(file, type), poster, name);

  const fetchCreation = (creation: EditCreation) => {
    const { id, poster, name, url, copy, kind } = creation;
    awaited.delete(id);
    if (creation.state !== 'ready' || !url) {
      set(id, { state: creation.state === 'ready' ? 'gone' : creation.state, poster, name });
      return;
    }
    set(id, { state: 'loading', poster, name, part: 0 });
    waiting.push(async () => {
      let shown = 0;
      const onPart = (part: number) => {
        if (part - shown < 0.05) return;
        shown = part;
        set(id, { state: 'loading', poster, name, part });
      };
      const type = kind === 'clip' ? 'video' : kind === 'picture' ? 'image' : 'audio';
      try {
        const opened = await look(await download(url, onPart, stop.signal), type);
        // Filmed in a way this browser cannot show, as H.265 is on some computers: the copy the site plays can be shown by every one.
        if (copy && !opened?.width) {
          const playable = await download(copy, () => {}, stop.signal).then((file) => look(file, type), () => null);
          if (playable?.width) {
            if (opened) URL.revokeObjectURL(opened.url);
            show(id, playable, poster, name);
            return;
          }
          if (playable) URL.revokeObjectURL(playable.url);
        }
        show(id, opened, poster, name);
      } catch {
        set(id, { state: 'offline', poster, name });
      }
    });
    run();
  };

  /** Everything asked for in one go is one read of the library. */
  const ask = (id: string) => {
    if (asking) {
      asking.add(id);
      return;
    }
    const ids = new Set([id]);
    asking = ids;
    queueMicrotask(() => {
      asking = null;
      library.find([...ids]).then((found) => {
        // The page was left meanwhile, and the site told so.
        if (stop.signal.aborted) return;
        for (const [asked, creation] of found) {
          const before = known.get(asked)?.creation;
          known.set(asked, { creation, at: Date.now() });
          if (creation?.state === 'filming') {
            if (!followed.has(asked)) onFilming(asked, 'following');
            followed.add(asked);
          } else if (followed.delete(asked)) {
            onFilming(asked, creation?.state === 'ready' ? 'ready' : 'failed');
          }
          const filming = states.get(asked)?.state === 'filming';
          if (!awaited.has(asked) && !filming) {
            if (before?.state !== creation?.state || !before) tell(asked);
            continue;
          }
          // Still being filmed: nothing about it changed.
          if (filming && creation?.state === 'filming') continue;
          if (creation) fetchCreation(creation);
          else {
            awaited.delete(asked);
            set(asked, { state: 'gone', ...NOTHING });
          }
        }
        watchFilming();
      }, () => {
        for (const asked of ids) {
          const now = states.get(asked);
          // Asked again the next time somebody looks.
          if (!known.has(asked)) looked.delete(asked);
          if (awaited.delete(asked) && now) set(asked, { state: 'offline', poster: now.poster, name: now.name });
        }
        watchFilming();
      });
    });
  };

  /** Creations, by their ids: a copy that plays backwards stands as what it is a copy of does, and is nothing the library knows. */
  const beingFilmed = (): string[] => [
    ...[...states].flatMap(([id, state]) => (state.state === 'filming' && isVideoEditRowId(id) ? [id] : [])),
    ...[...looked].filter((id) => !states.has(id) && creationOf(id)?.state === 'filming'),
  ];

  const chase = (id: string) => {
    const last = chased.get(id);
    if (creationOf(id)?.kind !== 'clip' || (last !== undefined && Date.now() - last < FILMING_CHASE_MS)) return;
    chased.set(id, Date.now());
    if (last !== undefined) void library.chase(id);
  };

  const watchFilming = () => {
    if (filmingTimer || stop.signal.aborted) return;
    if (beingFilmed().length === 0) {
      filmingAsk = FILMING_ASK_MS;
      return;
    }
    filmingTimer = setTimeout(() => {
      filmingTimer = null;
      // A page nobody looks at asks nothing; it asks as soon as it is looked at.
      if (document.hidden) {
        document.addEventListener('visibilitychange', watchFilming, { once: true });
        return;
      }
      for (const id of beingFilmed()) {
        chase(id);
        ask(id);
      }
    }, filmingAsk);
    filmingAsk = Math.min(FILMING_ASK_MOST_MS, filmingAsk * 1.3);
  };

  /** A copy that plays backwards is made once what it is a copy of is here. Until then it stands as that does, and goes on listening: a clip that did not load may be tried again. */
  const beginTurned = (source: VideoEditSource) => {
    const key = sourceKey(source);
    const filmed = forwards(source);
    const stopListening = () => {
      const listener = turning.get(key);
      if (listener) listeners.delete(listener);
      turning.delete(key);
    };
    stopListening();
    /** Whether it is on its own way now. */
    const begun = (): boolean => {
      const from = get(filmed);
      if (from.state !== 'ready') {
        set(key, from.state === 'loading' ? { ...from, part: from.part / 2 } : from);
        return false;
      }
      const { file, seconds, width, poster, name } = from;
      set(key, { state: 'loading', poster, name, part: 0.5 });
      waiting.push(async () => {
        try {
          const turned = await (await media()).turnedFile(file, seconds, width > 0 ? 'clip' : 'sound', (part) => set(key, { state: 'loading', poster, name, part: 0.5 + part / 2 }), stop.signal);
          await open(key, turned, width > 0 ? 'video' : 'audio', poster, name);
        } catch {
          set(key, { state: 'broken', poster, name });
        }
      });
      run();
      return true;
    };
    if (begun()) return;
    const listener = (changed: string) => {
      if (changed === source.id && begun()) stopListening();
    };
    turning.set(key, listener);
    listeners.add(listener);
  };

  const begin = (source: VideoEditSource) => {
    if (source.back) {
      beginTurned(source);
      return;
    }
    if (source.kind === 'card') return;
    if (source.kind === 'stock') {
      void import('./video-edit-stock').then(({ STOCK_RATE, makeStock }) => import('./video-edit-sound').then(({ wavOf }) => (
        open(source.id, new Blob([wavOf(makeStock(source.id.slice('stock-'.length) as VideoEditStock), STOCK_RATE)], { type: 'audio/wav' }), 'audio', null, '')
      ))).catch(() => set(source.id, { state: 'offline', ...NOTHING }));
      return;
    }
    if (source.kind === 'file') {
      set(source.id, { state: 'loading', poster: null, name: source.name, part: 0 });
      files.read(source).then(
        (file) => (file ? open(source.id, file, source.type.split('/')[0] as 'video' | 'audio' | 'image', null, source.name) : set(source.id, { state: 'elsewhere', poster: null, name: source.name })),
        () => set(source.id, { state: 'elsewhere', poster: null, name: source.name }),
      );
      return;
    }
    const heard = known.get(source.id);
    const creation = heard?.creation;
    set(source.id, { state: 'loading', poster: creation?.poster ?? null, name: creation?.name ?? '', part: 0 });
    // One that was just listed has a fresh address; anything else is read.
    if (creation?.state === 'ready' && Date.now() - (heard?.at ?? 0) < ADDRESS_GOOD_MS) fetchCreation(creation);
    else {
      awaited.add(source.id);
      ask(source.id);
    }
  };

  function get(source: VideoEditSource): EditSourceState {
    const key = sourceKey(source);
    const now = states.get(key);
    if (now) return now;
    // Known to be on its way before anybody is told, so one render never starts it twice.
    const first: EditSourceState = source.kind === 'card'
      ? cardState(cardInk(source))
      : { state: 'loading', poster: creationOf(source.id)?.poster ?? null, name: source.kind === 'file' ? source.name : creationOf(source.id)?.name ?? '', part: 0 };
    states.set(key, first);
    queueMicrotask(() => begin(source));
    return first;
  }

  return {
    get,
    voice(source, pitch) {
      const from = get(source);
      if (pitch === 0 || from.state !== 'ready' || from.seconds === 0) return null;
      const key = sourceKey(source);
      const name = `${key}@${pitch}`;
      const known = voices.get(name);
      if (known !== undefined) {
        // The one used last is the one let go last.
        voices.delete(name);
        voices.set(name, known);
        return known;
      }
      pitches.set(key, pitch);
      voices.set(name, null);
      waiting.push(async () => {
        await new Promise((resolve) => setTimeout(resolve, 250));
        if (pitches.get(key) !== pitch || stop.signal.aborted) {
          voices.delete(name);
          return;
        }
        const made = await media().then((parts) => parts.pitchedFile(from.file, from.seconds, pitch, stop.signal)).catch(() => null);
        if (stop.signal.aborted) return;
        if (made) voices.set(name, URL.createObjectURL(made));
        for (const [old, url] of voices) {
          if (voices.size <= VOICES_KEPT) break;
          if (!url || old === name) continue;
          URL.revokeObjectURL(url);
          voices.delete(old);
        }
        tell(key);
      });
      run();
      return null;
    },
    listed(id) {
      const heard = known.get(id);
      if (heard) {
        looked.add(id);
        return heard.creation;
      }
      if (!looked.has(id)) {
        looked.add(id);
        queueMicrotask(() => ask(id));
      }
      return undefined;
    },
    heard: (id) => known.get(id)?.creation,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    retry(source) {
      const again = (one: VideoEditSource) => {
        const now = states.get(sourceKey(one));
        if (now?.state === 'ready' || now?.state === 'loading') return;
        // Its address may be what was wrong: the library is asked for a new one.
        if (!one.back) known.delete(one.id);
        begin(one);
      };
      // A copy cannot come before what it is a copy of.
      if (source.back) again(forwards(source));
      again(source);
    },
    know(creations) {
      for (const creation of creations) known.set(creation.id, { creation, at: Date.now() });
    },
    settled(source) {
      const now = get(source);
      if (now.state !== 'loading') return Promise.resolve(now);
      const wanted = sourceKey(source);
      return new Promise((resolve) => {
        const listener = (key: string) => {
          if (key !== wanted) return;
          const next = states.get(key);
          if (!next || next.state === 'loading') return;
          listeners.delete(listener);
          resolve(next);
        };
        listeners.add(listener);
      });
    },
    dispose() {
      stop.abort();
      for (const id of followed) onFilming(id, 'left');
      if (filmingTimer) clearTimeout(filmingTimer);
      document.removeEventListener('visibilitychange', watchFilming);
      for (const state of states.values()) if (state.state === 'ready') URL.revokeObjectURL(state.url);
      for (const url of voices.values()) if (url) URL.revokeObjectURL(url);
      voices.clear();
      states.clear();
      turning.clear();
      listeners.clear();
      waiting.length = 0;
    },
  };
}
