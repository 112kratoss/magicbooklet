import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendWarning } from '@/lib/backend-logger';
import { getConfirmedRemovedPaths, markMediaUploadIntentsConsumed } from '@/lib/media-upload-intents';
import type { SubmittedCreationMediaItem } from '@/lib/multi-creation-post-service';
import { getMediaKindFromContentType, type PostMediaPersistInput } from '@/lib/post-media';
import { createPostMediaPreview } from '@/lib/post-media-preview';
import { PRIVATE_POST_MEDIA_BUCKET } from '@/lib/post-media-storage';
import { SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL } from '@/lib/showcase-media-cache';
import type { SubmittedPostMediaItem } from '@/lib/post-creation-submission-service';
import type { ShowcaseMediaKind } from '@/lib/showcase';
import { formatUploadByteLimit, getMaxUploadBytesForContentType } from '@/lib/temporary-media-upload-sign';
import { abortNullableUploadByteConsumption, type UploadConsumptionClaim } from '@/lib/upload-byte-admission';
import { finalizeUploadForConsumption } from '@/lib/upload-finalization';

/**
 * How a file becomes a post's own: a creation's stored output, or an upload its creator staged,
 * copied into the post's private folder with the preview its row starts with. Used by the publish
 * (`post-publish-service.ts`) and by a project's edit (`post-project-service.ts`), which adds
 * files to a post that exists.
 *
 * Everything made on the way is written down in `PostFiles` before it is made, so a save that
 * fails can take all of it back (`discardPostFiles`).
 */

export const UPLOADS_BUCKET = 'uploads';

type FinalizedUpload = {
  canonicalPath: string;
  descriptor: { sizeBytes: number; contentType: string } | null;
};

export type PostFiles = {
  /** Objects under the post's own folder. */
  storagePaths: string[];
  /** Staged uploads the post took, removed once it is saved. */
  stagedPaths: string[];
  claims: UploadConsumptionClaim[];
  finalized: Map<string, FinalizedUpload>;
};

export function newPostFiles(): PostFiles {
  return { storagePaths: [], stagedPaths: [], claims: [], finalized: new Map() };
}

/** A file its creator has to change. The message is theirs to read. */
export class PostFileRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PostFileRefusedError';
  }
}

/** The longest a request can run (`maxDuration` of the publish and of a project's save). */
const LONGEST_REQUEST_MS = 5 * 60 * 1000;

/** A staged file that another save is copying now: the same save sent twice, most likely. Nothing is wrong with it. */
export class PostFileInUseError extends PostFileRefusedError {}

/** How many of a project's files are copied at once: each is a few Storage calls and one small preview. */
export const PROJECT_FILES_AT_ONCE = 6;

/**
 * Makes each item's copy, `atOnce` at a time, and answers them in the items' order. One that fails
 * stops the rest from starting, and the copies already under way are waited for before its error
 * is thrown: the caller then takes back everything made, and nothing lands after it has.
 */
export async function copyEach<T, R>(
  items: readonly T[],
  atOnce: number,
  copy: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const made = new Array<R>(items.length);
  const failures: unknown[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => {
    while (failures.length === 0 && next < items.length) {
      const index = next;
      next += 1;
      try {
        made[index] = await copy(items[index]!, index);
      } catch (error) {
        failures.push(error);
      }
    }
  }));
  if (failures.length > 0) throw failures[0];
  return made;
}

/** Takes back what a failed save made. The staged uploads stay: the save can be tried again. */
export async function discardPostFiles(adminSupabase: SupabaseClient, files: PostFiles): Promise<void> {
  await Promise.all(files.claims.map((claim) => abortNullableUploadByteConsumption(adminSupabase, claim)));
  if (files.storagePaths.length === 0) return;
  try {
    const removed = await adminSupabase.storage.from(PRIVATE_POST_MEDIA_BUCKET).remove(files.storagePaths);
    if (removed.error) {
      logBackendWarning('failed_to_remove_uploaded_showcase_media_after_post_failure', { error: removed.error });
    }
  } catch (error) {
    logBackendWarning('failed_to_remove_uploaded_showcase_media_after_post_failure', { error });
  }
}

const PUBLIC_MEDIA_CACHE_HEADER = `max-age=${SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL}`;

/** Removes the uploads a saved post took from the staging bucket, and settles their records. */
export async function removeStagedUploads(
  adminSupabase: SupabaseClient,
  files: PostFiles,
  ownerUserId: string,
): Promise<void> {
  if (files.stagedPaths.length === 0) return;
  const cleanupUpload = await adminSupabase.storage.from(UPLOADS_BUCKET).remove(files.stagedPaths);
  if (cleanupUpload.error) {
    logBackendWarning('failed_to_remove_temporary_uploaded_post_media', { error: cleanupUpload.error });
  }

  // Only what storage confirmed deleted is marked cleared. A failed or partial remove stays
  // consumed-but-uncleared, which is exactly the state the reclaim sweep retries -- marking it
  // cleared would hide the object from the sweep forever.
  const removal = getConfirmedRemovedPaths(files.stagedPaths, cleanupUpload);
  if (removal.confirmed.length > 0) {
    await markMediaUploadIntentsConsumed(adminSupabase, {
      storagePaths: removal.confirmed,
      userId: ownerUserId,
      consumedBy: 'post_publish',
      storageCleared: true,
    });
  }
  if (removal.unconfirmed.length > 0) {
    if (!cleanupUpload.error) {
      logBackendWarning('partially_removed_temporary_uploaded_post_media', {
        requested: files.stagedPaths.length,
        removed: removal.confirmed.length,
      });
    }
    await markMediaUploadIntentsConsumed(adminSupabase, {
      storagePaths: removal.unconfirmed,
      userId: ownerUserId,
      consumedBy: 'post_publish',
      storageCleared: false,
    });
  }
}

/**
 * Whether Storage refused a write because the object is already there. The post's own path holds
 * only what an earlier try of the same post copied to it (the path is the post's id and the
 * item's place, and a post is made once under its key), so such a file is the copy already made:
 * a try that copied and then failed left it, and the next try met this once for every file.
 */
function isAlreadyStored(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const { statusCode, status, error: name, message } = error as Record<string, unknown>;
  return statusCode === '409' || statusCode === 409 || status === 409 || name === 'Duplicate'
    || (typeof message === 'string' && /already exists/i.test(message));
}

/**
 * Copies one creation's stored output to the post's own path, for a multi-creation post
 * (`multi-creation-post-service.ts`). The copy is made inside Storage where the output already
 * carries the header and type a post's media is stored with (a creation written since 2026-11-04
 * does, `persistGeneratedOutput`): `copy()` keeps the source's own and offers no override. An
 * older output is read and written with them, as `createGenerationShowcaseDerivative` does. The
 * creation's own file is never moved or changed.
 */
async function copyCreationOutputToPostMedia(
  adminSupabase: SupabaseClient,
  source: { bucket: string; filePath: string; contentType: string },
  storagePath: string,
): Promise<void> {
  const sourceFiles = adminSupabase.storage.from(source.bucket);
  const info = await sourceFiles.info(source.filePath);
  if (info.error || !info.data) {
    throw info.error ?? new Error('The creation\u2019s stored output could not be read.');
  }
  if (info.data.cacheControl === PUBLIC_MEDIA_CACHE_HEADER && info.data.contentType === source.contentType) {
    const copied = await sourceFiles.copy(source.filePath, storagePath, {
      destinationBucket: PRIVATE_POST_MEDIA_BUCKET,
    });
    if (copied.error && !isAlreadyStored(copied.error)) throw copied.error;
    return;
  }
  const downloaded = await sourceFiles.download(source.filePath);
  if (downloaded.error || !downloaded.data) {
    throw downloaded.error ?? new Error('The creation\u2019s stored output could not be read.');
  }
  const uploaded = await adminSupabase.storage.from(PRIVATE_POST_MEDIA_BUCKET).upload(storagePath, downloaded.data, {
    cacheControl: SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL,
    contentType: source.contentType,
    upsert: false,
  });
  if (uploaded.error && !isAlreadyStored(uploaded.error)) throw uploaded.error;
}

/** A creation's stored output as an item of the post, with the preview it starts with. */
export async function copyCreationToPost({
  adminSupabase,
  item,
  storagePath,
  sortOrder,
  files,
  createPostMediaPreview: makePreview = createPostMediaPreview,
}: {
  adminSupabase: SupabaseClient;
  item: SubmittedCreationMediaItem;
  storagePath: string;
  sortOrder: number;
  files: PostFiles;
  createPostMediaPreview?: typeof createPostMediaPreview;
}): Promise<PostMediaPersistInput> {
  const mediaKind = getMediaKindFromContentType(item.contentType) ?? 'image';
  // One of the creator's own creations: the post gets a copy of its stored output, so the
  // post's media has the life of any gallery's and the creation's own files are untouched.
  // Registered before the copy, as below: a copy that lands and then fails to answer would
  // otherwise leave an object no cleanup knows about.
  files.storagePaths.push(storagePath);
  await copyCreationOutputToPostMedia(adminSupabase, item, storagePath);

  // A picture keeps an inline preview, as an uploaded one does: its thumbhash is what the
  // feed draws first. A clip is not pulled into this function: its preview is made from the
  // creation's own poster, a small picture, so the post shows the clip's first frame from
  // its first view; the feed copy and teaser are left to the sweeps, as is the poster of a
  // clip whose creation has none stored.
  let preview: Awaited<ReturnType<typeof createPostMediaPreview>> = null;
  const previewSource = mediaKind === 'image'
    ? { bucket: item.bucket, filePath: item.filePath, contentType: item.contentType }
    : item.poster
      ? { ...item.poster, contentType: 'image/webp' }
      : null;
  if (previewSource) {
    try {
      const downloadedMedia = await adminSupabase.storage.from(previewSource.bucket).download(previewSource.filePath);
      if (downloadedMedia.error || !downloadedMedia.data) {
        throw downloadedMedia.error ?? new Error('Failed to load the creation.');
      }
      const downloadedType = downloadedMedia.data.type;
      preview = await makePreview({
        body: downloadedMedia.data,
        // A poster is a picture whatever its stored name says; the path it is filed
        // beside is the clip's.
        contentType: mediaKind === 'image'
          ? previewSource.contentType || downloadedType
          : downloadedType.startsWith('image/') ? downloadedType : previewSource.contentType,
        storagePath,
        supabase: adminSupabase,
      });
      if (preview?.previewStoragePath) {
        files.storagePaths.push(preview.previewStoragePath);
        if (preview.displayStoragePath) files.storagePaths.push(preview.displayStoragePath);
      }
      if (preview && mediaKind === 'video') {
        // A clip's row holds no display picture and keeps the clip's own size. One made
        // from a large poster is taken back.
        if (preview.displayStoragePath) {
          await adminSupabase.storage
            .from(PRIVATE_POST_MEDIA_BUCKET)
            .remove([preview.displayStoragePath])
            .catch(() => undefined);
        }
        preview = { ...preview, displayStoragePath: null, width: null, height: null };
      }
    } catch (previewError) {
      logBackendWarning('failed_to_create_post_media_preview', { error: previewError });
    }
  }

  return {
    mediaKey: item.mediaKey,
    storagePath,
    ...(preview
      ? {
        previewStoragePath: preview.previewStoragePath,
        displayStoragePath: preview.displayStoragePath ?? null,
        previewThumbhash: preview.previewThumbhash,
        previewStatus: preview.previewStatus,
        previewAttemptCount: 1,
        previewError: null,
        previewGeneratedAt: new Date().toISOString(),
      }
      : {}),
    mediaKind,
    contentType: item.contentType,
    originalName: item.originalName,
    width: preview?.width ?? item.width,
    height: preview?.height ?? item.height,
    durationSeconds: null,
    sortOrder,
    generationId: item.generationId,
  };
}

/** An upload its creator staged as an item of the post. Throws `PostFileRefusedError` for one the post cannot take. */
export async function copyStagedUploadToPost({
  adminSupabase,
  ownerUserId,
  item,
  storagePath,
  sortOrder,
  files,
  createPostMediaPreview: makePreview = createPostMediaPreview,
}: {
  adminSupabase: SupabaseClient;
  ownerUserId: string;
  item: Extract<SubmittedPostMediaItem, { source: 'uploaded' }>;
  storagePath: string;
  sortOrder: number;
  files: PostFiles;
  createPostMediaPreview?: typeof createPostMediaPreview;
}): Promise<PostMediaPersistInput> {
  // Staged bytes are already in Storage, so the object moves between
  // buckets server-side. Nothing is pulled into this function: a 250 MB
  // video used to be downloaded, re-uploaded, and transcoded inline,
  // which is the whole latency and memory profile of a publish.
  //
  // The tradeoff `copy()` forces: it carries the source object's
  // cache-control and offers no override, which is why both clients stage
  // at the public 300s policy.
  let finalizedSource = files.finalized.get(item.filePath);
  if (!finalizedSource) {
    const finalization = await finalizeUploadForConsumption(adminSupabase, {
      bucket: UPLOADS_BUCKET,
      storagePath: item.filePath,
      userId: ownerUserId,
      disposition: 'delete',
    });
    if (!finalization.ok) {
      // A request that died holding it never lets it go: past its time the file has to go up again.
      const isInUse = finalization.inUseSince && Date.now() - Date.parse(finalization.inUseSince) < LONGEST_REQUEST_MS;
      throw new (isInUse ? PostFileInUseError : PostFileRefusedError)(finalization.error);
    }
    if (finalization.consumptionClaim) {
      files.claims.push(finalization.consumptionClaim);
    }
    finalizedSource = {
      canonicalPath: finalization.canonicalPath,
      descriptor: finalization.descriptor,
    };
    files.finalized.set(item.filePath, finalizedSource);
    files.finalized.set(finalization.canonicalPath, finalizedSource);
  }
  const canonicalSourcePath = finalizedSource.canonicalPath;

  const info = finalizedSource.descriptor
    ? {
        data: {
          size: finalizedSource.descriptor.sizeBytes,
          contentType: finalizedSource.descriptor.contentType,
        },
        error: null,
      }
    : await adminSupabase.storage.from(UPLOADS_BUCKET).info(canonicalSourcePath);
  const storedSize = (info.data as { size?: unknown } | null | undefined)?.size;
  if (info.error || typeof storedSize !== 'number') {
    // Fail closed. The sign step could only trust a client-declared size,
    // so this metadata read is the only authoritative check there is --
    // proceeding without it makes the 25 MB image cap decoration and the
    // real ceiling the bucket's 250 MB. Nothing is registered for cleanup
    // here: a metadata failure is retryable, and deleting the staged
    // object would turn that retry into a permanent failure. The reclaim
    // sweep owns anything left behind.
    throw info.error ?? new Error('Uploaded media metadata was unavailable.');
  }

  // The object is confirmed to exist, so every rejection from here on
  // must roll it back -- an oversized upload can never be published, and
  // leaving it in the staging bucket reintroduces the exact leak the
  // intents table was built to end.
  if (!files.stagedPaths.includes(canonicalSourcePath)) {
    files.stagedPaths.push(canonicalSourcePath);
  }
  // Registered before the copy, not after: a copy that materializes the
  // destination and then fails to answer would otherwise leak an object
  // no cleanup knows about. Removing a path that was never written is a
  // no-op, so the pessimistic order costs nothing.
  files.storagePaths.push(storagePath);

  const infoContentType = (info.data as { contentType?: unknown } | null | undefined)?.contentType;
  const resolvedContentType = (typeof infoContentType === 'string' ? infoContentType : '')
    || item.contentType
    || null;
  const mediaKind: ShowcaseMediaKind = getMediaKindFromContentType(resolvedContentType ?? item.contentType) ?? 'image';
  const maxBytes = getMaxUploadBytesForContentType(resolvedContentType);
  if (maxBytes !== null && storedSize > maxBytes) {
    throw new PostFileRefusedError(`${item.originalName || 'That file'} is larger than the ${formatUploadByteLimit(maxBytes)} limit for this media type.`);
  }

  const showcaseCopy = await adminSupabase.storage
    .from(UPLOADS_BUCKET)
    .copy(canonicalSourcePath, storagePath, { destinationBucket: PRIVATE_POST_MEDIA_BUCKET });
  if (showcaseCopy.error) {
    throw showcaseCopy.error;
  }

  // Video work is deferred entirely: the transcode is the expensive part
  // and the feed falls back to the source until it lands. Images keep an
  // inline preview because the thumbhash placeholder is what the feed
  // renders first, and an image is capped at 25 MB.
  let preview: Awaited<ReturnType<typeof createPostMediaPreview>> = null;
  if (mediaKind === 'image') {
    try {
      const downloadedMedia = await adminSupabase.storage
        .from(UPLOADS_BUCKET)
        .download(canonicalSourcePath);
      if (downloadedMedia.error || !downloadedMedia.data) {
        throw downloadedMedia.error ?? new Error('Failed to load uploaded media.');
      }

      preview = await makePreview({
        body: downloadedMedia.data,
        contentType: resolvedContentType || downloadedMedia.data.type,
        storagePath,
        supabase: adminSupabase,
      });
      if (preview?.previewStoragePath) {
        files.storagePaths.push(preview.previewStoragePath);
        if (preview.displayStoragePath) files.storagePaths.push(preview.displayStoragePath);
      }
    } catch (previewError) {
      logBackendWarning('failed_to_create_post_media_preview', { error: previewError });
    }
  }

  return {
    mediaKey: item.mediaKey,
    storagePath,
    // Preview and rendition fields are omitted rather than marked failed
    // when there is nothing to record: insertPostMediaItems defaults them
    // to pending with zero attempts, which is the state the repair sweep
    // acts on. Writing `failed`/1 here would spend one of three attempts
    // on work that was never tried.
    ...(preview
      ? {
        previewStoragePath: preview.previewStoragePath,
        displayStoragePath: preview.displayStoragePath ?? null,
        previewThumbhash: preview.previewThumbhash,
        previewStatus: preview.previewStatus,
        previewAttemptCount: 1,
        previewError: null,
        previewGeneratedAt: new Date().toISOString(),
      }
      : {}),
    mediaKind,
    contentType: resolvedContentType,
    originalName: item.originalName,
    width: preview?.width ?? null,
    height: preview?.height ?? null,
    // Client-reported seed; the rendition sweep's probe of the actual
    // file overwrites it and is the value of record.
    durationSeconds: mediaKind === 'video' ? item.durationSeconds ?? null : null,
    sortOrder,
  };
}
