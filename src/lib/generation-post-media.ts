import 'server-only';
import {
  POST_MEDIA_PATH_COLUMNS,
  postMediaStorageBucket,
  removePostMediaObjects,
  type PostMediaPathColumn,
} from '@/lib/post-media-storage';
import { logBackendWarning } from '@/lib/backend-logger';

import path from 'node:path';
import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

import { defaultPostMediaKey } from '@/lib/post-media-key';
import { toUsablePreviewSize, type PreviewSize } from '@/lib/preview-dimensions';
import { openAllowlistedRemoteMedia } from '@/lib/remote-media-security';
import { SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL } from '@/lib/showcase-media-cache';
import type { ShowcaseItemCategory } from '@/lib/showcase';
import {
  getUserOwnedStoredMediaLocation,
  parseCanonicalStorageObjectPath,
} from '@/lib/storage-ownership';
import { queueUnrecordedShowcaseMedia } from '@/lib/unrecorded-showcase-media';

/**
 * The public media copy of a generation-backed post.
 *
 * While such a post is exposed (public or unlisted) its media is served from a
 * derivative in the public `showcase_media` bucket; while it is private the
 * derivative is removed and the post points at the owner's durable private
 * copy instead. The publish route and the post update route both move posts
 * between those states, so the work lives here rather than in either.
 */

export type GenerationShowcaseCategory = Exclude<ShowcaseItemCategory, 'text'>;

export const SHOWCASE_MEDIA_BUCKET = 'showcase_media';

export function normalizeGenerationShowcaseCategory(
  value: string | null | undefined,
): GenerationShowcaseCategory | undefined {
  if (value === 'motion' || value === 'ugc-ad') return 'video';
  return value === 'image' || value === 'video' ? value : undefined;
}

export function getCanonicalGenerationShowcaseAssetPath(
  storagePath: string | null | undefined,
  generationId: string,
): string | null {
  if (!storagePath) return null;
  const canonicalPath = parseCanonicalStorageObjectPath(storagePath, { minimumSegments: 3 });
  return canonicalPath && (canonicalPath.startsWith(`showcase/${generationId}/`) || canonicalPath.startsWith(`private-posts/${generationId}/`)) ? canonicalPath : null;
}

function isExistingStorageObjectError(error: { message?: string; statusCode?: string } | null) {
  return error?.statusCode === '409'
    || /already exists|duplicate/i.test(error?.message ?? '');
}

function inferExtension(sourceName: string, category: GenerationShowcaseCategory): string {
  const candidate = sourceName.split('.').pop();
  if (candidate && candidate.length <= 5) {
    return candidate;
  }

  if (category === 'image') return 'jpg';
  return 'mp4';
}

function inferShowcaseContentType(sourceName: string, category: GenerationShowcaseCategory) {
  const extension = path.extname(sourceName).toLowerCase();
  if (extension === '.png') return 'image/png';
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
  if (extension === '.webp') return 'image/webp';
  if (extension === '.gif') return 'image/gif';
  if (extension === '.mov') return 'video/quicktime';
  if (extension === '.webm') return 'video/webm';
  if (extension === '.mp4' || extension === '.m4v') return 'video/mp4';
  return category === 'image' ? 'image/jpeg' : 'video/mp4';
}

async function downloadStoredShowcaseSource(
  adminSupabase: SupabaseClient,
  bucket: string,
  filePath: string,
): Promise<{ body: Blob | ReadableStream<Uint8Array>; contentType: string | null }> {
  const builder = adminSupabase.storage.from(bucket).download(filePath);
  const streamBuilder = builder as typeof builder & {
    asStream?: () => PromiseLike<{
      data: ReadableStream<Uint8Array> | null;
      error: { message?: string } | null;
    }>;
  };

  if (typeof streamBuilder.asStream === 'function') {
    const { data, error } = await streamBuilder.asStream();
    if (error || !data) {
      throw new Error(`Failed to load source media from ${bucket}/${filePath}`);
    }
    return { body: data, contentType: null };
  }

  const { data, error } = await builder;
  if (error || !data) {
    throw new Error(`Failed to load source media from ${bucket}/${filePath}`);
  }
  return { body: data, contentType: data.type || null };
}

const SHOWCASE_PUBLIC_CACHE_HEADER = `max-age=${SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL}`;

type StorageCopyOutcome = 'copied' | 'existing' | 'rewrite' | 'unavailable';

/**
 * The copy made inside Storage, which reads no bytes into this function. Storage
 * keeps the source's own cache header and type on a copy, so it is made only
 * when those already are the ones the upload would set, and the copy is read
 * back to be sure: the object then is exactly the one the upload made. A
 * generation output written since 2026-11-04 carries the public header
 * (persistGeneratedOutput); an older one is read and written as before.
 */
async function copyStoredShowcaseSource(
  adminSupabase: SupabaseClient,
  source: { bucket: string; filePath: string },
  target: { bucket: string; path: string },
  contentType: string,
): Promise<StorageCopyOutcome> {
  try {
    const sourceFiles = adminSupabase.storage.from(source.bucket);
    const { data: sourceInfo, error: sourceError } = await sourceFiles.info(source.filePath);
    if (sourceError || !sourceInfo) return 'unavailable';
    if (sourceInfo.cacheControl !== SHOWCASE_PUBLIC_CACHE_HEADER || sourceInfo.contentType !== contentType) {
      return 'unavailable';
    }

    const { error: copyError } = await sourceFiles.copy(source.filePath, target.path, {
      destinationBucket: target.bucket,
    });
    if (copyError) return isExistingStorageObjectError(copyError) ? 'existing' : 'unavailable';

    const { data: copied, error: copiedError } = await adminSupabase.storage.from(target.bucket).info(target.path);
    return !copiedError
      && copied?.cacheControl === SHOWCASE_PUBLIC_CACHE_HEADER
      && copied.contentType === contentType
      ? 'copied'
      // This call made the object: its bytes are written over it below.
      : 'rewrite';
  } catch {
    return 'unavailable';
  }
}

/**
 * Copies a generation's output into the public showcase bucket and returns the
 * derivative's storage path. The path is content-addressed from the source
 * URL, so publishing the same output twice is a no-op on the existing object.
 * A stored output is copied inside Storage when it can be made exactly as the
 * upload would make it (`copyStoredShowcaseSource`); otherwise its bytes are
 * read and written, as every publish did before.
 */
export async function createGenerationShowcaseDerivative({
  adminSupabase,
  category,
  generationId,
  ownerUserId,
  outputUrl,
  openRemoteMedia = openAllowlistedRemoteMedia,
  privateMedia = false,
}: {
  adminSupabase: SupabaseClient;
  category: GenerationShowcaseCategory;
  generationId: string;
  ownerUserId: string;
  outputUrl: string;
  openRemoteMedia?: typeof openAllowlistedRemoteMedia;
  privateMedia?: boolean;
}): Promise<string> {
  const storedLocation = getUserOwnedStoredMediaLocation(outputUrl, ownerUserId);
  let fileBody: Blob | ReadableStream<Uint8Array>;
  let sourceName: string;
  let contentType: string | null = null;
  let upsert = false;

  if (storedLocation) {
    sourceName = storedLocation.filePath.split('/').pop() || `${generationId}.${inferExtension(outputUrl, category)}`;
    const storedAssetPath = buildShowcaseAssetPath({ generationId, outputUrl, sourceName, category, privateMedia });
    const copy = await copyStoredShowcaseSource(
      adminSupabase,
      storedLocation,
      { bucket: postMediaStorageBucket(storedAssetPath), path: storedAssetPath },
      inferShowcaseContentType(sourceName, category),
    );
    if (copy === 'copied' || copy === 'existing') return storedAssetPath;
    upsert = copy === 'rewrite';
    const source = await downloadStoredShowcaseSource(
      adminSupabase,
      storedLocation.bucket,
      storedLocation.filePath,
    );
    fileBody = source.body;
    contentType = source.contentType;
  } else if (outputUrl.startsWith('http')) {
    const downloaded = await openRemoteMedia({
      url: outputUrl,
      kind: category,
    });
    sourceName = downloaded.sourceName || `${generationId}.${inferExtension(outputUrl, category)}`;
    fileBody = downloaded.body;
    contentType = downloaded.contentType;
  } else {
    throw new Error('Unsupported media source for showcase publishing');
  }

  const showcaseAssetPath = buildShowcaseAssetPath({ generationId, outputUrl, sourceName, category, privateMedia });

  const { error: uploadError } = await adminSupabase.storage
    .from(postMediaStorageBucket(showcaseAssetPath))
    .upload(showcaseAssetPath, fileBody, {
      cacheControl: SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL,
      contentType: contentType || inferShowcaseContentType(sourceName, category),
      upsert,
    });

  if (uploadError && !isExistingStorageObjectError(uploadError)) {
    if (upsert) {
      // The copy this call made keeps a header or type the upload would not
      // set, and this publish records nothing. Another publish of the same
      // creation may have recorded its name meanwhile (the name is the source
      // URL's), so it goes to the revocation queue rather than an inline
      // remove: the job keeps it if something names it, and removes it if
      // not. A private-posts copy has no such queue and stays to the orphan
      // listing; it is private either way.
      await queueUnrecordedShowcaseMedia(adminSupabase, [showcaseAssetPath]);
    }
    throw new Error(`Failed to upload showcase derivative: ${uploadError.message}`);
  }

  return showcaseAssetPath;
}

/** The copy's path: content-addressed from the source URL, so no bytes are needed to name it. */
function buildShowcaseAssetPath({
  generationId,
  outputUrl,
  sourceName,
  category,
  privateMedia,
}: {
  generationId: string;
  outputUrl: string;
  sourceName: string;
  category: GenerationShowcaseCategory;
  privateMedia: boolean;
}): string {
  const baseName = path.basename(sourceName, path.extname(sourceName)) || generationId;
  const sourceVersion = createHash('sha256').update(outputUrl).digest('hex').slice(0, 12);
  return `${privateMedia ? 'private-posts' : 'showcase'}/${generationId}/${baseName}.${sourceVersion}.${inferExtension(sourceName, category)}`;
}

type GenerationPostCoverRow = {
  id: string;
  storage_path: string | null;
  sort_order: number | null;
  preview_storage_path?: string | null;
  display_storage_path?: string | null;
  rendition_storage_path?: string | null;
  teaser_storage_path?: string | null;
  thumb_storage_path?: string | null;
};

function isDuplicateRowError(error: { code?: string } | null): boolean {
  return error?.code === '23505';
}

/**
 * The size a generation's cover row starts with: the generation's recorded
 * preview size. That preview is a `fit: inside` resize of this same output, so
 * its ratio is the output's, and a ratio is what a card is laid out from before
 * the media arrives. The sweeps replace it with the stored file's own measure
 * (the preview sweep for an image, the rendition sweep for a video) and never
 * with nothing. A failed read seeds nothing: the row matters more than its size.
 */
async function readGenerationCoverSize(
  adminSupabase: SupabaseClient,
  generationId: string,
): Promise<PreviewSize | null> {
  try {
    const { data, error } = await adminSupabase
      .from('generations')
      .select('preview_width, preview_height')
      .eq('id', generationId)
      .maybeSingle();
    if (error || !data) return null;
    const generation = data as { preview_width?: number | null; preview_height?: number | null };
    return toUsablePreviewSize(generation.preview_width, generation.preview_height);
  } catch {
    return null;
  }
}

/**
 * What a creation's public derivative is, read the way its post's media row is
 * written: only the creation's own derivative counts (null for anything else),
 * and the stored file's extension outranks the category, so a `.mp4` is a video
 * whatever the category says. The copier chose that extension from the same
 * category, so the stored file and the row describe one thing.
 */
function describeGenerationCoverSource({
  showcaseAssetPath,
  generationId,
  category,
}: {
  showcaseAssetPath: string | null | undefined;
  generationId: string;
  category: GenerationShowcaseCategory;
}): { derivativePath: string; sourceName: string; contentType: string; mediaKind: 'image' | 'video' } | null {
  const derivativePath = getCanonicalGenerationShowcaseAssetPath(showcaseAssetPath, generationId);
  if (!derivativePath) return null;
  const sourceName = derivativePath.split('/').pop() || `${generationId}`;
  const contentType = inferShowcaseContentType(sourceName, category);
  return { derivativePath, sourceName, contentType, mediaKind: contentType.startsWith('video/') ? 'video' : 'image' };
}

/**
 * Whether the media row `ensureGenerationPostCoverMedia` writes for this
 * derivative is a picture or a video, or null where it writes none. A video's
 * row starts with its feed copy (rendition) pending, and until that copy exists
 * the feed gives the post nothing to play (`resolvePostVideoFeedStreamUrl`).
 */
export function generationCoverMediaKind(input: {
  showcaseAssetPath: string | null | undefined;
  generationId: string;
  category: GenerationShowcaseCategory;
}): 'image' | 'video' | null {
  return describeGenerationCoverSource(input)?.mediaKind ?? null;
}

/**
 * Gives a generation-backed post the `post_media` row its public derivative
 * needs, and keeps that row pointed at the derivative the post actually serves.
 *
 * Publishing copies the generation's output into the public bucket and records
 * the path on `posts.showcase_asset_path`, but every public derivative
 * pipeline — preview, feed rendition, teaser, and the sweeps that repair them —
 * reads `post_media`. A post without a row is served through the legacy cover
 * instead, which signs the owner's *private* preview on every feed fetch (a
 * fresh token each time, so the CDN can never reuse one) and hands out the
 * full-size copy where a rendition could exist.
 *
 * Derivatives are left pending for the sweeps rather than built here: publish
 * stays fast, and nothing regresses while they wait, because the feed grafts
 * the generation's preview onto a cover that has none and
 * `resolvePostVideoFeedStreamUrl` keeps a pending rendition poster-only. A
 * video stays poster-only only until its feed copy is made, so the publish
 * wakes the sweep behind its answer for a video row this writes (the publish
 * service, `wakeMediaPreviewRepair`) rather than leave it to the next scheduled
 * pass, up to ten minutes later. The row's size is not left waiting: it starts as the generation's recorded
 * preview size, so the cover has a ratio from the moment it is published.
 *
 * Publishing re-runs on every caption edit and visibility flip, so this is
 * idempotent by design:
 * - a row already pointing at this derivative is left exactly as it is, so an
 *   edit never discards a preview or rendition the sweeps already built;
 * - a row pointing at a superseded derivative (the output was replaced) is
 *   repointed and its derivative columns cleared, because those files describe
 *   content this post no longer serves;
 * - once the row has moved, the superseded object and the preview, display,
 *   rendition and teaser built from it are retired, under the same rule
 *   `removeGenerationShowcaseDerivative` applies: only paths under this
 *   generation's own prefix, never the one now served. A failed removal is
 *   logged and leaves an orphan, which is what every repoint left before;
 *   it is never turned into a publish failure.
 */
export async function ensureGenerationPostCoverMedia({
  adminSupabase,
  postId,
  generationId,
  showcaseAssetPath,
  category,
}: {
  adminSupabase: SupabaseClient;
  postId: string;
  generationId: string;
  showcaseAssetPath: string | null | undefined;
  category: GenerationShowcaseCategory;
}): Promise<{
  outcome: 'created' | 'repointed' | 'unchanged' | 'skipped' | 'failed';
  error: { message?: string } | null;
}> {
  const cover = describeGenerationCoverSource({ showcaseAssetPath, generationId, category });
  if (!cover) {
    return { outcome: 'skipped', error: null };
  }
  const { derivativePath, sourceName, contentType, mediaKind } = cover;
  // Images have nothing to transcode; `skipped` is their terminal state.
  const renditionStatus = mediaKind === 'video' ? 'pending' : 'skipped';

  const { data, error: loadError } = await adminSupabase
    .from('post_media')
    .select('id, storage_path, sort_order, preview_storage_path, display_storage_path, rendition_storage_path, teaser_storage_path, thumb_storage_path')
    .eq('post_id', postId);
  if (loadError) {
    return { outcome: 'failed', error: loadError };
  }

  const rows = (data ?? []) as GenerationPostCoverRow[];
  if (rows.some((row) => row.storage_path === derivativePath)) {
    return { outcome: 'unchanged', error: null };
  }

  const coverRow = rows.find((row) => (row.sort_order ?? 0) === 0) ?? null;
  if (coverRow) {
    // Only a row this module owns may be repointed: one the June 2026 gallery
    // backfill left with no stored path, or one already serving a derivative
    // of this same generation. Anything else holding position 0 belongs to a
    // writer this function does not understand, so it is left alone rather
    // than overwritten — and an insert is not attempted either, because it
    // would collide on (post_id, sort_order).
    const ownsCoverRow = !coverRow.storage_path
      || Boolean(getCanonicalGenerationShowcaseAssetPath(coverRow.storage_path, generationId))
      || coverRow.storage_path.startsWith(`private-posts/${postId}/`);
    if (!ownsCoverRow) {
      return { outcome: 'skipped', error: null };
    }

    const coverSize = await readGenerationCoverSize(adminSupabase, generationId);
    const { error } = await adminSupabase
      .from('post_media')
      .update({
        storage_path: derivativePath,
        // The gallery backfill recorded the private original here when the
        // post was private. A row carrying both is a shape no other writer
        // produces, and `resolvePostMediaDbRowUrl` would silently prefer one.
        external_url: null,
        media_kind: mediaKind,
        content_type: contentType,
        original_name: sourceName,
        preview_storage_path: null,
        preview_thumbhash: null,
        preview_status: 'pending',
        preview_attempt_count: 0,
        preview_error: null,
        preview_generated_at: null,
        rendition_storage_path: null,
        rendition_status: renditionStatus,
        rendition_attempt_count: 0,
        rendition_error: null,
        rendition_generated_at: null,
        rendition_bytes: null,
        teaser_storage_path: null,
        teaser_bytes: null,
        teaser_generated_at: null,
        teaser_error: null,
        teaser_attempt_count: 0,
        // Made from the old preview; the sweep makes the new one with it.
        thumb_storage_path: null,
        // The old values were measured from the replaced file. The seed
        // describes the file the row now points at.
        width: coverSize?.width ?? null,
        height: coverSize?.height ?? null,
        duration_seconds: null,
        // A sweep already working on the old file finishes with an update
        // conditioned on holding the lease. Releasing it here makes that write
        // miss, instead of stamping the old file's poster or rendition onto
        // the row as `ready` — which is terminal, so it would never be redone.
        preview_locked_at: null,
        preview_locked_by: null,
        rendition_locked_at: null,
        rendition_locked_by: null,
        teaser_locked_at: null,
        teaser_locked_by: null,
      })
      .eq('id', coverRow.id);
    if (!error) {
      await retireSupersededCoverObjects({ adminSupabase, generationId, postId, coverRow, derivativePath });
    }
    return { outcome: error ? 'failed' : 'repointed', error: error ?? null };
  }

  const coverSize = await readGenerationCoverSize(adminSupabase, generationId);
  const { error } = await adminSupabase
    .from('post_media')
    .insert({
      post_id: postId,
      media_key: defaultPostMediaKey(0),
      storage_path: derivativePath,
      media_kind: mediaKind,
      content_type: contentType,
      original_name: sourceName,
      sort_order: 0,
      preview_status: 'pending',
      preview_attempt_count: 0,
      rendition_status: renditionStatus,
      rendition_attempt_count: 0,
      ...(coverSize ? { width: coverSize.width, height: coverSize.height } : {}),
    });

  // A concurrent publish of the same post won the unique index on
  // (post_id, media_key); it wrote the same derivative, so the row is correct.
  if (isDuplicateRowError(error)) {
    return { outcome: 'unchanged', error: null };
  }
  return { outcome: error ? 'failed' : 'created', error: error ?? null };
}

/**
 * Retires what a repointed cover row stopped serving: the superseded derivative
 * and the preview, display, rendition, teaser and thumb built from it. Only a path
 * under this generation's own showcase prefix is removed, and never the one
 * the row now points at. The row has already moved, so a removal that fails
 * leaves an orphan in the public bucket — exactly what every repoint left
 * before this existed — and is logged rather than surfaced as a failure.
 */
async function retireSupersededCoverObjects({
  adminSupabase,
  generationId,
  postId,
  coverRow,
  derivativePath,
}: {
  adminSupabase: SupabaseClient;
  generationId: string;
  postId: string;
  coverRow: GenerationPostCoverRow;
  derivativePath: string;
}): Promise<void> {
  const superseded = new Set<string>();
  for (const candidate of [
    coverRow.storage_path,
    coverRow.preview_storage_path,
    coverRow.display_storage_path,
    coverRow.rendition_storage_path,
    coverRow.teaser_storage_path,
    coverRow.thumb_storage_path,
  ]) {
    const canonicalPath = getCanonicalGenerationShowcaseAssetPath(candidate, generationId);
    if (canonicalPath && canonicalPath !== derivativePath) superseded.add(canonicalPath);
  }
  if (superseded.size === 0) return;

  const paths = [...superseded];
  const { error } = await removePostMediaObjects(adminSupabase, paths);
  if (error) {
    logBackendWarning('generation_post_cover_superseded_objects_not_removed', {
      postId,
      generationId,
      paths,
      error,
    });
  }
}

/**
 * Removes a generation's public derivative once its post is private. Only a
 * path under the generation's own prefix is ever removed; anything else is
 * left alone rather than trusted.
 */
export async function removeGenerationShowcaseDerivative({
  adminSupabase,
  generationId,
  showcaseAssetPath,
  postId,
}: {
  adminSupabase: SupabaseClient;
  generationId: string;
  showcaseAssetPath: string | null | undefined;
  /**
   * The post the derivative served. Creation posts from before the 2026-06
   * gallery backfill carry post_media rows copied from their derivative
   * (newer ones carry none, and the owner's surfaces fall back to a signed URL
   * of the durable copy). Those rows' main, preview, rendition, display and teaser
   * objects all live in the public bucket, so they go with the derivative: a
   * row left behind would keep the owner's own list pointed at a URL that now
   * 404s while a downscaled copy stayed public.
   */
  postId?: string | null;
}): Promise<{
  removed: boolean;
  removedPaths: string[];
  removedMediaRows: number;
  error: { message?: string } | null;
}> {
  const removablePaths = new Set<string>();
  const derivativePath = getCanonicalGenerationShowcaseAssetPath(showcaseAssetPath, generationId);
  if (derivativePath) removablePaths.add(derivativePath);

  let removedMediaRows = 0;
  const legacyMediaIds: string[] = [];
  if (postId) {
    const { data, error: loadError } = await adminSupabase
      .from('post_media')
      .select('id, storage_path, preview_storage_path, rendition_storage_path, display_storage_path, teaser_storage_path, thumb_storage_path')
      .eq('post_id', postId);
    if (loadError) {
      return { removed: false, removedPaths: [], removedMediaRows: 0, error: loadError };
    }
    type LegacyMediaRow = {
      id: string;
      storage_path: string | null;
      preview_storage_path?: string | null;
      rendition_storage_path?: string | null;
      display_storage_path?: string | null;
      teaser_storage_path?: string | null;
      thumb_storage_path?: string | null;
    };
    const legacyRows = ((data ?? []) as LegacyMediaRow[]).filter((row) => (
      Boolean(getCanonicalGenerationShowcaseAssetPath(row.storage_path, generationId))
    ));
    for (const row of legacyRows) {
      for (const candidate of [row.storage_path, row.preview_storage_path, row.rendition_storage_path, row.display_storage_path, row.teaser_storage_path, row.thumb_storage_path]) {
        const canonicalPath = getCanonicalGenerationShowcaseAssetPath(candidate, generationId);
        if (canonicalPath) removablePaths.add(canonicalPath);
      }
    }
    legacyMediaIds.push(...legacyRows.map((row) => row.id));
  }

  if (removablePaths.size === 0) {
    return { removed: false, removedPaths: [], removedMediaRows, error: null };
  }
  const paths = [...removablePaths];
  const result = await removePostMediaObjects(adminSupabase, paths);
  if (result.error) {
    return { removed: false, removedPaths: [], removedMediaRows: 0, error: result.error };
  }

  // The gallery is the durable inventory for retries. Keep its paths until
  // every object is verified absent, including a failed or no-op deletion.
  // If the final row cleanup fails, a retry can safely repeat the removals.
  try {
    const verification = await Promise.all(paths.map((objectPath) => (
      adminSupabase.storage.from(postMediaStorageBucket(objectPath)).exists(objectPath)
    )));
    if (verification.some((item) => item.data !== false)) {
      return { removed: false, removedPaths: [], removedMediaRows: 0, error: { message: 'Generation showcase media still exists after removal.' } };
    }
  } catch (verificationError) {
    return { removed: false, removedPaths: [], removedMediaRows: 0, error: { message: verificationError instanceof Error ? verificationError.message : 'Unable to verify generation showcase media removal.' } };
  }

  if (legacyMediaIds.length > 0) {
    // A sweep that recorded a derivative on one of these rows after they were
    // read above named it only on a row that goes now. The delete answers what
    // each row names at that moment, and whatever was not removed above goes
    // to the revocation queue.
    const { data: deletedRows, error: deleteError } = await adminSupabase
      .from('post_media')
      .delete()
      .in('id', legacyMediaIds)
      .select(POST_MEDIA_PATH_COLUMNS.join(', '));
    if (deleteError) {
      return { removed: false, removedPaths: paths, removedMediaRows: 0, error: deleteError };
    }
    await queueUnrecordedShowcaseMedia(adminSupabase, ((deletedRows ?? []) as unknown as Array<Record<PostMediaPathColumn, string | null>>)
      .flatMap((row) => POST_MEDIA_PATH_COLUMNS.map((column) => getCanonicalGenerationShowcaseAssetPath(row[column], generationId)))
      .filter((candidate) => candidate !== null && !removablePaths.has(candidate)));
    removedMediaRows = legacyMediaIds.length;
  }
  return {
    removed: true,
    removedPaths: paths,
    removedMediaRows,
    error: null,
  };
}
