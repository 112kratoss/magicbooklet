import 'server-only';

import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import type { SupabaseClient } from '@supabase/supabase-js';
import { ALL_FORMATS, Input, UrlSource } from 'mediabunny';

import { MediaEditInputError, withOwnedStoredMedia } from '@/lib/media-edit';
import { createMediaScratchWorkspace, StagingCapacityError } from '@/lib/staging-workspace';
import { getUserOwnedStoredMediaLocation } from '@/lib/storage-ownership';
import { sourceKey, type VideoEditDoc, type VideoEditSource, type VideoEditStock } from '@/lib/video-edit-doc';
import { fileSeconds, type FilmFile } from '@/lib/video-edit-film-files';
import type { FilmFiles } from '@/lib/video-edit-film-make';
import { FILM_PIECES_BUCKET } from '@/lib/video-edit-film-pieces';
import { wavOf } from '@/lib/video-edit-sound';
import { makeStock, STOCK_RATE, STOCK_SECONDS } from '@/lib/video-edit-stock';

/**
 * The files of a film as the server has them: the creator's own creations, brought out of Storage when
 * the film comes to them and let go of once it has passed them, and the editor's own sounds, which are
 * made. Whose a file is is decided here, by the account's own folder: never by what the edit says.
 */

const CREATION_BUCKETS = ['generated_videos', 'generated_images', 'generated_audio', 'uploads'] as const;
/** What may lie here unused, for a shot that comes back to its clip. The function's disk is 512 MB, with the film on it. */
const KEPT_BYTES = 120 * 1024 * 1024;
const LINK_SECONDS = 600;
const MEASURED_AT_ONCE = 8;
const IDS_A_READ = 100;

/** A file the film needs cannot be used: it is gone, is not the creator's, or is too large. */
export class FilmFileMissing extends Error {
  constructor(readonly generationId: string | null, message: string) {
    super(message);
    this.name = 'FilmFileMissing';
  }
}

type Held = FilmFile & { letGo(): void };
type Kept = { file: Promise<FilmFile>; bytes: number; holders: number; usedAt: number; end: () => Promise<void> };

/** Bytes as a file in the server's scratch space, until it is let go of. */
export async function fileOfBytes(bytes: Uint8Array, name: string): Promise<{ file: FilmFile; end: () => Promise<void> }> {
  const workspace = await createMediaScratchWorkspace(Math.ceil(bytes.byteLength / 1024) * 1024);
  try {
    const to = path.join(workspace.mediaDirectory, name);
    await writeFile(to, bytes);
    return { file: { path: to, leaseFd: workspace.readerLeaseFd }, end: workspace.cleanup };
  } catch (error) {
    await workspace.cleanup();
    throw error;
  }
}

/** One of the account's stored files, here until it is let go of. */
async function fileFromStorage(serviceClient: SupabaseClient, userId: string, link: string, kind: 'video' | 'audio' | 'image'): Promise<{ file: FilmFile; bytes: number; end: () => Promise<void> }> {
  let letGo!: () => void;
  const released = new Promise<void>((resolve) => { letGo = resolve; });
  let gone: Promise<void> = Promise.resolve();
  const here = await new Promise<{ file: FilmFile; bytes: number }>((resolve, reject) => {
    gone = withOwnedStoredMedia({ supabase: serviceClient, userId, link, allowedBuckets: CREATION_BUCKETS, kind }, async ({ path: at, leaseFd, bytes = 0 }) => {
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

type CreationRow = { id: string; output_url: string | null; status: string; category: string };

/** The files of one edit, for the account it is of. */
export async function openFilmFiles({ serviceClient, userId, doc }: { serviceClient: SupabaseClient; userId: string; doc: VideoEditDoc }): Promise<StoredFilmFiles> {
  const ids = [...new Set([...doc.shots, ...doc.layers, ...doc.sounds].flatMap(({ source }) => (source.kind === 'creation' ? [source.id.toLowerCase()] : [])))];
  const rows = new Map<string, CreationRow>();
  for (let from = 0; from < ids.length; from += IDS_A_READ) {
    const { data, error } = await serviceClient.from('generations').select('id, output_url, status, category').eq('user_id', userId).in('id', ids.slice(from, from + IDS_A_READ));
    if (error) throw error;
    for (const row of (data ?? []) as CreationRow[]) rows.set(row.id.toLowerCase(), row);
  }
  const linkOf = (id: string): string => {
    const row = rows.get(id.toLowerCase());
    if (row?.status !== 'succeeded' || !row.output_url) throw new FilmFileMissing(id, 'A creation of the film is not there any more.');
    return row.output_url;
  };

  const kept = new Map<string, Kept>();
  const drop = async (key: string, one: Kept) => {
    kept.delete(key);
    await one.file.then(one.end, () => {});
  };
  /** Of what nobody holds, no more than this may lie here. The one not asked for the longest goes first. */
  const makeRoom = async (most: number) => {
    const idle = [...kept].filter(([, { holders }]) => holders === 0).sort(([, one], [, other]) => one.usedAt - other.usedAt);
    let lying = idle.reduce((sum, [, { bytes }]) => sum + bytes, 0);
    for (const [key, one] of idle) {
      if (lying <= most) return;
      lying -= one.bytes;
      await drop(key, one);
    }
  };
  let turn = 0;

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
      const link = linkOf(source.id);
      const category = rows.get(source.id.toLowerCase())!.category;
      try {
        const brought = await fileFromStorage(serviceClient, userId, link, category === 'image' ? 'image' : category === 'audio' ? 'audio' : 'video');
        one.end = brought.end;
        one.bytes = brought.bytes;
        return brought.file;
      } catch (error) {
        throw error instanceof MediaEditInputError ? new FilmFileMissing(source.id, error.message) : error;
      }
    })();
    return one;
  };

  const take = async (source: VideoEditSource): Promise<Held> => {
    const key = sourceKey(source);
    let one = kept.get(key);
    if (!one) {
      await makeRoom(KEPT_BYTES);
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

  /** Where there is no room for one, what lies here unused makes it. */
  const hold = (source: VideoEditSource): Promise<Held> => take(source).catch(async (error: unknown) => {
    if (!(error instanceof StagingCapacityError)) throw error;
    await makeRoom(-1);
    return take(source);
  });

  /** Of its header alone: a film's clips together are a lot to bring here only to be measured. */
  const secondsByLink = async (id: string): Promise<number> => {
    const location = getUserOwnedStoredMediaLocation(linkOf(id), userId, { allowedBuckets: CREATION_BUCKETS });
    if (!location) throw new FilmFileMissing(id, 'A creation of the film is not one of the creator\'s files.');
    const { data, error } = await serviceClient.storage.from(location.bucket).createSignedUrl(location.filePath, LINK_SECONDS);
    if (error || !data?.signedUrl) throw new FilmFileMissing(id, 'A creation of the film is not there any more.');
    const input = new Input({ source: new UrlSource(data.signedUrl, { getRetryDelay: (tries) => (tries < 3 ? 0.5 * (tries + 1) : null), handleUnhandledError: () => {} }), formats: ALL_FORMATS });
    try {
      return await input.computeDuration();
    } finally {
      input.dispose();
    }
  };
  let measuring = 0;
  const waiting: Array<() => void> = [];
  const known = new Map<string, number>();

  return {
    hold,
    async secondsOf(source) {
      if (source.kind === 'stock') return STOCK_SECONDS[source.id.slice('stock-'.length) as VideoEditStock];
      const key = sourceKey(source);
      const before = known.get(key);
      if (before !== undefined) return before;
      if (measuring >= MEASURED_AT_ONCE) await new Promise<void>((resolve) => waiting.push(resolve));
      measuring += 1;
      try {
        const seconds = await secondsByLink(source.id).catch(async (error: unknown) => {
          if (error instanceof FilmFileMissing) throw error;
          // A file that does not say from afar is brought here and asked.
          const file = await hold(source);
          return fileSeconds(file).finally(file.letGo);
        });
        known.set(key, seconds);
        return seconds;
      } finally {
        measuring -= 1;
        waiting.shift()?.();
      }
    },
    clear: () => makeRoom(-1),
    async close() {
      for (const [key, one] of [...kept]) await drop(key, one);
    },
  };
}

/** A piece an earlier run stored, here until it is let go of. */
export async function holdFilmPiece(serviceClient: SupabaseClient, userId: string, piece: string): Promise<Held> {
  const { file, end } = await fileFromStorage(serviceClient, userId, `${FILM_PIECES_BUCKET}/${piece}`, 'video');
  return { ...file, letGo: () => void end() };
}
