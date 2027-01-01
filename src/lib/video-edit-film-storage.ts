import 'server-only';

import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { SupabaseClient } from '@supabase/supabase-js';

import { MediaEditInputError, withOwnedStoredMedia } from '@/lib/media-edit';
import { createMediaScratchWorkspace, StagingCapacityError } from '@/lib/staging-workspace';
import { sourceKey, type VideoEditDoc, type VideoEditSource, type VideoEditStock } from '@/lib/video-edit-doc';
import { clearWorkspace, fileSeconds, type FilmFile } from '@/lib/video-edit-film-files';
import type { FilmFiles } from '@/lib/video-edit-film-make';
import { FILM_PIECES_BUCKET } from '@/lib/video-edit-film-pieces';
import { FILM_CREATION_BUCKETS, FilmFileMissing, FilmStorageAway, creationsOfEdit, readFilmCreations, type FilmFileFacts } from '@/lib/video-edit-film-sources';
import { wavOf } from '@/lib/video-edit-sound';
import { makeStock, STOCK_RATE, STOCK_SECONDS } from '@/lib/video-edit-stock';

/**
 * The files of a film as the server has them: the creator's own creations, brought out of Storage when
 * the film comes to them and let go of once it has passed them, and the editor's own sounds, which are
 * made. Whose a file is is decided by the account's own rows (`video-edit-film-sources.ts`).
 */

/** What may lie here unused, for a shot that comes back to its clip. The function's disk is 512 MB, with the film on it. */
const KEPT_BYTES = 120 * 1024 * 1024;
/** What a file is taken to weigh that nothing has measured: a picture, as its model makes it. */
const UNMEASURED_BYTES = 10 * 1024 * 1024;
const MEASURED_AT_ONCE = 8;
/** The pauses before a file that did not come is asked for again. */
const AGAIN_MS = [1_000, 4_000] as const;

type Held = FilmFile & { letGo(): void };
type Kept = { file: Promise<FilmFile>; bytes: number; holders: number; usedAt: number; end: () => Promise<void> };

/** Bytes as a file in the server's scratch space, until it is let go of. */
async function fileOfBytes(bytes: Uint8Array, name: string): Promise<{ file: FilmFile; end: () => Promise<void> }> {
  const workspace = await createMediaScratchWorkspace(Math.ceil(bytes.byteLength / 1024) * 1024);
  try {
    const to = path.join(workspace.mediaDirectory, name);
    await writeFile(to, bytes);
    await workspace.seal();
    return { file: { path: to, leaseFd: workspace.readerLeaseFd }, end: () => clearWorkspace(workspace) };
  } catch (error) {
    await clearWorkspace(workspace);
    throw error;
  }
}

/** One of the account's stored files, here until it is let go of. */
async function fileFromStorage(serviceClient: SupabaseClient, userId: string, link: string, kind: 'video' | 'audio' | 'image'): Promise<{ file: FilmFile; bytes: number; end: () => Promise<void> }> {
  let letGo!: () => void;
  const released = new Promise<void>((resolve) => { letGo = resolve; });
  let gone: Promise<void> = Promise.resolve();
  const here = await new Promise<{ file: FilmFile; bytes: number }>((resolve, reject) => {
    gone = withOwnedStoredMedia({ supabase: serviceClient, userId, link, allowedBuckets: FILM_CREATION_BUCKETS, kind }, async ({ path: at, leaseFd, bytes = 0 }) => {
      resolve({ file: { path: at, leaseFd }, bytes });
      await released;
    }).catch(reject);
  });
  return { ...here, end: async () => { letGo(); await gone; } };
}

export interface StoredFilmFiles extends FilmFiles {
  /** Everything that is still here is let go of. */
  close(): Promise<void>;
}

/** The files of one film, for the account it is of. */
export async function openFilmFiles({ serviceClient, userId, doc, pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }: {
  serviceClient: SupabaseClient;
  userId: string;
  doc: VideoEditDoc;
  pause?: (ms: number) => Promise<void>;
}): Promise<StoredFilmFiles> {
  const creations = await readFilmCreations({ serviceClient, userId, ids: creationsOfEdit(doc) });

  const measured = new Map<string, Pick<FilmFileFacts, 'seconds' | 'bytes'> & Partial<FilmFileFacts>>();
  const bytesOf = (source: VideoEditSource): number => (source.kind === 'creation' ? measured.get(sourceKey(source))?.bytes || UNMEASURED_BYTES : 0);

  const kept = new Map<string, Kept>();
  /** What was brought before anybody needed it, and how much it weighs; and which of it is on its way. */
  const ahead = new Map<string, number>();
  const arriving = new Set<Promise<void>>();
  const drop = async (key: string, one: Kept) => {
    kept.delete(key);
    ahead.delete(key);
    // Asked of it once it has come: one that is still on its way has no end yet.
    await one.file.then(() => one.end(), () => {});
  };
  /** Of what nobody holds, no more than this may lie here. The one not asked for the longest goes first, and last what was brought ahead: its turn is still to come. */
  const makeRoom = async (most: number) => {
    const isAhead = (key: string) => Number(ahead.has(key));
    const idle = [...kept].filter(([, { holders }]) => holders === 0).sort(([key, one], [otherKey, other]) => isAhead(key) - isAhead(otherKey) || one.usedAt - other.usedAt);
    let lying = idle.reduce((sum, [, { bytes }]) => sum + bytes, 0);
    for (const [key, one] of idle) {
      if (lying <= most) return;
      lying -= one.bytes;
      // While the one before it was removed, somebody may have taken this one, or have removed it.
      if (one.holders === 0 && kept.get(key) === one) await drop(key, one);
    }
  };
  let turn = 0;
  let isClosed = false;

  const bring = (source: VideoEditSource): Kept => {
    const one: Kept = { file: Promise.reject(new Error('Not brought yet.')), bytes: 0, holders: 0, usedAt: 0, end: async () => {} };
    one.file.catch(() => {});
    one.file = (async () => {
      if (source.kind === 'stock') {
        const made = await fileOfBytes(new Uint8Array(wavOf(makeStock(source.id.slice('stock-'.length) as VideoEditStock), STOCK_RATE)), 'stock.wav');
        one.end = made.end;
        return made.file;
      }
      if (source.kind !== 'creation') throw new FilmFileMissing(null, 'A file of the film was never here.');
      const { link, userId: owner, kind } = creations.fileOf(source.id);
      for (let tries = 0; ; tries++) {
        try {
          const brought = await fileFromStorage(serviceClient, owner, link, kind);
          one.end = brought.end;
          one.bytes = brought.bytes;
          return brought.file;
        } catch (error) {
          if (error instanceof MediaEditInputError) throw new FilmFileMissing(source.id, error.message);
          if (error instanceof StagingCapacityError) throw error;
          const wait = AGAIN_MS[tries];
          if (wait === undefined) throw new FilmStorageAway('A creation of the film could not be brought here.', error);
          await pause(wait);
        }
      }
    })();
    return one;
  };

  const take = async (source: VideoEditSource): Promise<Held> => {
    const key = sourceKey(source);
    let one = kept.get(key);
    if (!one) {
      await makeRoom(KEPT_BYTES);
      // Nothing more is brought for a film that is over: nobody would let go of it.
      if (isClosed) throw new Error('The film is over.');
      one = kept.get(key);
      if (!one) kept.set(key, one = bring(source));
    }
    one.holders += 1;
    one.usedAt = turn += 1;
    const held = one;
    try {
      const file = await held.file;
      let isHeld = true;
      return { ...file, letGo: () => { if (isHeld) held.holders -= 1; isHeld = false; } };
    } catch (error) {
      // The next who asks tries again.
      held.holders -= 1;
      if (kept.get(key) === held) kept.delete(key);
      throw error;
    }
  };

  /**
   * Where there is no room for one, what lies here unused makes it. What was asked for ahead of its turn is not
   * needed yet, but holds its place for as long as it is on its way: where that is the room there is, it is waited
   * for, and makes it too.
   */
  const hold = async (source: VideoEditSource): Promise<Held> => {
    ahead.delete(sourceKey(source));
    for (const wait of [async () => {}, () => Promise.all(arriving)]) {
      try {
        return await take(source);
      } catch (error) {
        if (!(error instanceof StagingCapacityError)) throw error;
        await wait();
        await makeRoom(-1);
      }
    }
    return take(source);
  };

  let measuring = 0;
  const waiting: Array<() => void> = [];

  return {
    hold,
    // No more than may lie here unused: a file brought ahead would push out the one that is needed before it. Each is
    // held only until it is here. Where it does not come, whoever needs it asks for it again and is told.
    coming(source) {
      const key = sourceKey(source);
      const bytes = bytesOf(source);
      if (!kept.has(key) && [...ahead.values()].reduce((sum, one) => sum + one, bytes) > KEPT_BYTES) return;
      ahead.set(key, bytes);
      const arrives: Promise<void> = take(source).then((file) => file.letGo(), () => { ahead.delete(key); }).finally(() => arriving.delete(arrives));
      arriving.add(arrives);
    },
    async secondsOf(source) {
      if (source.kind === 'stock') return STOCK_SECONDS[source.id.slice('stock-'.length) as VideoEditStock];
      const key = sourceKey(source);
      const before = measured.get(key);
      if (before) return before.seconds;
      if (measuring >= MEASURED_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
      measuring += 1;
      try {
        const facts = await creations.measure(source.id).catch(async (error: unknown) => {
          if (error instanceof FilmFileMissing) throw error;
          // A file that does not say from afar is brought here and asked.
          const file = await hold(source);
          const bytes = kept.get(key)?.bytes ?? 0;
          const seconds = await fileSeconds(file).catch(() => { throw new FilmFileMissing(source.id, 'A creation of the film cannot be read.'); }).finally(file.letGo);
          return { seconds, bytes };
        });
        measured.set(key, facts);
        return facts.seconds;
      } finally {
        measuring -= 1;
        waiting.shift()?.();
      }
    },
    weight: { keeps: KEPT_BYTES, bytesOf },
    looksOf(source) {
      const { points, notShownHere } = measured.get(sourceKey(source)) ?? {};
      return points === undefined ? null : { points, notShownHere: notShownHere ?? null };
    },
    clear: () => makeRoom(-1),
    async close() {
      isClosed = true;
      for (const [key, one] of [...kept]) await drop(key, one);
    },
  };
}

/** A piece an earlier run stored. In memory, and never on the disk, which the film it is laid in needs. */
export async function readFilmPiece(serviceClient: SupabaseClient, piece: string): Promise<Uint8Array> {
  const { data, error } = await serviceClient.storage.from(FILM_PIECES_BUCKET).download(piece);
  if (error || !data) throw new FilmStorageAway('A piece of the film could not be read.', error);
  return new Uint8Array(await data.arrayBuffer());
}
