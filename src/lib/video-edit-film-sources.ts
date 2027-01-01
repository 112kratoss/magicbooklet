import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { ADTS, FLAC, Input, MATROSKA, MP3, MP4, OGG, QTFF, UrlSource, WAVE, WEBM, type InputFormat, type InputVideoTrack } from 'mediabunny';

import { readLinkedAccountIds } from '@/lib/account-identity';
import { getUserOwnedStoredMediaLocation } from '@/lib/storage-ownership';
import type { VideoEditDoc, VideoEditSource } from '@/lib/video-edit-doc';
import { planVideoEdit } from '@/lib/video-edit-time';

/**
 * What a film is made of, before any of it is brought here: which creations it shows or lets be heard,
 * whether each has a file now, and what the file's header says of it. Whose a file is is decided by the
 * account's own rows, and never by what the edit says. Apart from what decodes and draws
 * (`video-edit-film-files.ts`), since the request for a film asks this too, in a route with no such engines.
 */

/**
 * The containers Mediabunny may read a creation as: files, each whole in itself, and the ones ffmpeg is held
 * to here as well (`media-demuxers.ts`). Never `ALL_FORMATS`: it has HLS, and a playlist stored as
 * `video/mp4` would have this server ask for every address it names, with the answer read as media.
 */
export const FILM_FILE_FORMATS: InputFormat[] = [MP4, QTFF, MATROSKA, WEBM, WAVE, OGG, FLAC, MP3, ADTS];

export const FILM_CREATION_BUCKETS = ['generated_videos', 'generated_images', 'generated_audio', 'uploads'] as const;
const LINK_SECONDS = 600;
const IDS_A_READ = 100;

/** A file the film needs cannot be used: it is gone, is not the creator's, cannot be read, or is too large. */
export class FilmFileMissing extends Error {
  constructor(readonly generationId: string | null, message: string) {
    super(message);
    this.name = 'FilmFileMissing';
  }
}

/** Storage or the library did not answer as it does: it says nothing of the film, and a run a little later may find it there. */
export class FilmStorageAway extends Error {
  constructor(message: string, cause?: unknown) {
    super(message, { cause });
    this.name = 'FilmStorageAway';
  }
}

/** As `readEditCreation` says it, and `storing` for one that is finished and whose file is on its way here. */
export type FilmCreationState = 'ready' | 'filming' | 'storing' | 'failed' | 'gone' | 'missing';

type CreationRow = { id: string; user_id: string; output_url: string | null; status: string; category: string; moderation_removed_at: string | null; source_unavailable_at: string | null };

const stateOfRow = (row: CreationRow | undefined): FilmCreationState => {
  if (!row) return 'missing';
  if (row.moderation_removed_at || row.source_unavailable_at) return 'gone';
  if (row.status === 'succeeded') return row.output_url ? 'ready' : 'storing';
  return row.status === 'failed' || row.status === 'canceled' ? 'failed' : 'filming';
};

const creationsOf = (sources: readonly VideoEditSource[]): string[] => [...new Set(sources.flatMap((source) => (source.kind === 'creation' ? [source.id.toLowerCase()] : [])))];

/**
 * Why a clip's pictures cannot be shown here as the page shows them, or null where they can: ffmpeg's own decoder
 * leaves out what a see-through clip says of itself, and colours brighter than a screen's come out washed.
 */
export async function whyNotShownHere(track: InputVideoTrack): Promise<string | null> {
  if (await track.hasHighDynamicRange()) return 'A clip of the film is in HDR.';
  return (await track.canBeTransparent()) ? 'A clip of the film is see-through.' : null;
}

/** What a file's header says of it. */
export interface FilmFileFacts {
  seconds: number;
  bytes: number;
  /** How large its pictures are, in points, and what keeps them from being shown here. None and nothing for a sound. */
  points: number;
  notShownHere: string | null;
}

/** Every creation an edit names. */
export const creationsOfEdit = ({ shots, layers, sounds }: VideoEditDoc): string[] => creationsOf([...shots, ...layers, ...sounds].map(({ source }) => source));

/** Those its film shows or lets be heard: what lies past its end is in the edit and not in the film. */
export function creationsOfFilm(doc: VideoEditDoc): string[] {
  const { shots, layers, sounds } = planVideoEdit(doc);
  return creationsOf([...shots.map(({ shot }) => shot.source), ...layers.map(({ item }) => item.source), ...sounds.map(({ item }) => item.source)]);
}

export interface FilmCreations {
  stateOf(id: string): FilmCreationState;
  /** Where its file is, and the account whose folder holds it. Throws `FilmFileMissing` where there is none to use. */
  fileOf(id: string): { link: string; userId: string; kind: 'video' | 'audio' | 'image' };
  /** By its header alone: a film's clips together are a lot to bring here only to be measured. */
  measure(id: string): Promise<FilmFileFacts>;
  /** How many pictures a second a clip has, on the average, by its header alone. 0 where it cannot be told. */
  picturesASecondOf(id: string): Promise<number>;
}

const isNotFound = (error: unknown): boolean => {
  const { message, status, statusCode } = (error ?? {}) as Record<string, unknown>;
  return /not.?found|404/iu.test(`${String(message ?? '')} ${String(status ?? '')} ${String(statusCode ?? '')}`);
};

/** These creations as the library has them: the account's own, and those it made as a guest before it was one. */
export async function readFilmCreations({ serviceClient, userId, ids }: { serviceClient: SupabaseClient; userId: string; ids: readonly string[] }): Promise<FilmCreations> {
  const rows = new Map<string, CreationRow>();
  if (ids.length > 0) {
    // Not known is not "none": a clip that was made as a guest would be taken for somebody else's, and the film to be lost.
    const accounts = await readLinkedAccountIds(serviceClient, userId);
    if (!accounts) throw new FilmStorageAway('The accounts of the film\'s creator could not be read.');
    for (let from = 0; from < ids.length; from += IDS_A_READ) {
      const { data, error } = await serviceClient.from('generations').select('id, user_id, output_url, status, category, moderation_removed_at, source_unavailable_at').in('user_id', accounts).in('id', ids.slice(from, from + IDS_A_READ));
      if (error) throw new FilmStorageAway('The creations of the film could not be read.', error);
      for (const row of (data ?? []) as CreationRow[]) rows.set(row.id.toLowerCase(), row);
    }
  }
  const rowOf = (id: string) => rows.get(id.toLowerCase());
  const fileOf: FilmCreations['fileOf'] = (id) => {
    const row = rowOf(id);
    if (stateOfRow(row) !== 'ready') throw new FilmFileMissing(id, 'A creation of the film has no file to use.');
    const { output_url: link, user_id: owner, category } = row!;
    return { link: link!, userId: owner, kind: category === 'image' ? 'image' : category === 'audio' ? 'audio' : 'video' };
  };
  const byHeader = async <T>(id: string, ask: (input: Input) => Promise<T>): Promise<T> => {
    const { link, userId: owner } = fileOf(id);
    const location = getUserOwnedStoredMediaLocation(link, owner, { allowedBuckets: FILM_CREATION_BUCKETS });
    if (!location) throw new FilmFileMissing(id, 'A creation of the film is not one of the creator\'s files.');
    const { data, error } = await serviceClient.storage.from(location.bucket).createSignedUrl(location.filePath, LINK_SECONDS);
    if (isNotFound(error)) throw new FilmFileMissing(id, 'A creation of the film is not there any more.');
    if (error || !data?.signedUrl) throw new FilmStorageAway('A creation of the film could not be linked to.', error);
    const input = new Input({ source: new UrlSource(data.signedUrl, { getRetryDelay: (tries) => (tries < 3 ? 0.5 * (tries + 1) : null), handleUnhandledError: () => {} }), formats: FILM_FILE_FORMATS });
    try {
      return await ask(input);
    } finally {
      input.dispose();
    }
  };
  return {
    stateOf: (id) => stateOfRow(rowOf(id)),
    fileOf,
    measure: (id) => byHeader(id, async (input) => {
      const pictures = await input.getPrimaryVideoTrack();
      return {
        seconds: await input.computeDuration(),
        bytes: (await input.source.getSizeOrNull()) ?? 0,
        points: pictures ? pictures.displayWidth * pictures.displayHeight : 0,
        notShownHere: pictures && (await whyNotShownHere(pictures)),
      };
    }),
    picturesASecondOf: (id) => byHeader(id, async (input) => (await (await input.getPrimaryVideoTrack())?.computePacketStats(100, { metadataOnly: true }))?.averagePacketRate ?? 0),
  };
}
