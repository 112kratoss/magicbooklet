import { mediaRepairAttemptAfterFailure } from '@/lib/media-repair-capacity';
import { postMediaStorageBucket } from '@/lib/post-media-storage';
import { randomUUID } from 'node:crypto';
import { hasRepairablePostMediaTeasers, repairPostMediaTeasers } from '@/lib/post-media-teaser-repair';
import { hasPendingGenerationPlaybackRendition, repairGenerationPlaybackRendition } from '@/lib/generation-playback-rendition';
import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import { createGenerationOutputPreview } from '@/lib/generation-output-preview';
import { isVideoGenerationPreview } from '@/lib/generation-media-preview';
import { createVideoPosterBuffer } from '@/lib/video-poster';
import { createPostMediaPreview } from '@/lib/post-media-preview';
import { createPostMediaRendition, type PostMediaTeaserOutcome } from '@/lib/post-media-rendition';
import { postMediaRenditionSkipError } from '@/lib/skipped-rendition-requeue';
import { VideoRenditionOverBudget, type VideoProbeResult } from '@/lib/video-rendition';
import { toUsablePreviewSize } from '@/lib/preview-dimensions';
import { downloadAllowlistedRemoteMedia } from '@/lib/remote-media-security';
import { invalidateShowcaseFeedAndRefreshEveryPage } from '@/lib/showcase-feed-cache';
import {
  getCanonicalStoredMediaLocation,
  getUserOwnedStoredMediaLocation,
  parseCanonicalStorageLocation,
  parseCanonicalStorageObjectPath,
} from '@/lib/storage-ownership';
import { toStorageUploadBody } from '@/lib/storage-upload-body';
import { summarizeMediaToolError, truncateMediaToolMessage } from '@/lib/media-tool-error';
import { queueUnrecordedShowcaseMedia } from '@/lib/unrecorded-showcase-media';

const MAX_PREVIEW_ATTEMPTS = 3;
// Older motion/image generations can have no category despite a durable visual
// source. Keep this predicate aligned with claim_generation_preview_repairs.
const GENERATION_VISUAL_REPAIR_FILTER = String.raw`category.in.(image,video),and(category.is.null,or(output_url.like.generated\_images/*,output_url.like.generated\_videos/*))`;
export const MAX_RENDITION_ATTEMPTS = 3;
/**
 * Transcoding is far heavier than a poster frame. The repair has a dedicated
 * invocation, but renditions still take a small bite and run one at a time so
 * one sweep remains bounded. Backfill may span several hourly runs.
 *
 * The bite used to be a flat five rows. That capped recovery at five videos an
 * hour however short they were, and — because each transcode may run for the
 * full 120s ffmpeg timeout — it did not actually bound anything: five rows
 * could occupy 600s of a 300s invocation. The wall clock below is the real
 * limit now, and the count is only a ceiling on how many rows to fetch.
 *
 * Still deliberately sequential. Concurrent ffmpeg would contend for the same
 * one or two cores and increase peak memory. Isolation removed the historical
 * shared-fate cron risk; concurrency should only change with measured worker
 * headroom.
 */
export const RENDITION_REPAIR_BATCH_SIZE = 12;
/**
 * Checked before starting each row, so the true worst case is this plus one
 * full ffmpeg timeout. At 60s that keeps the dedicated invocation comfortably
 * below its platform duration limit in the normal case.
 */
export const RENDITION_REPAIR_TIME_BUDGET_MS = 60_000;

/**
 * Bytes of source video a single sweep will admit (F14).
 *
 * 256 MB is roughly one 250 MB worst-case object, or a couple of dozen typical
 * feed clips at the measured ~7.6 MB average. The wall clock still bounds the
 * run; this bounds what gets *committed to* before the clock starts, which is
 * the decision the old count-only claim could not make. The queue head is
 * always admitted regardless, so a single oversized object cannot wedge the
 * sweep permanently.
 */
export const RENDITION_REPAIR_BYTE_BUDGET = 256 * 1024 * 1024;
const UNRESOLVED_STATUSES = ['pending', 'processing', 'failed'] as const;

type RepairSummary = {
  attempted: number;
  completed: number;
  failed: number;
};

type GenerationRepairRow = {
  id: string;
  user_id?: string;
  output_url: string;
  category: string | null;
  preview_attempt_count: number | null;
};

type PostMediaRepairRow = {
  id: string;
  post_id?: string;
  storage_path: string;
  media_kind: 'image' | 'video';
  content_type: string | null;
  preview_attempt_count: number | null;
};

type PostMediaRenditionRepairRow = {
  id: string;
  post_id?: string;
  storage_path: string;
  content_type: string | null;
  rendition_attempt_count: number | null;
  /**
   * Absent (not just null) when the claim came from a pre-teaser RPC or a
   * database without the teaser columns — the worker gates all teaser work on
   * field presence so it never writes a column that might not exist.
   */
  teaser_storage_path?: string | null;
  duration_seconds?: number | null;
};

type ClaimedRows<T> = { rows: T[]; leased: boolean };

function hasRows(data: unknown): boolean {
  return Array.isArray(data) && data.length > 0;
}

/**
 * A `post_media` row's width and height for an update, or nothing at all.
 * Several passes measure a row (the preview, the rendition, the publish seed),
 * and a pass that measured nothing must leave the others' answer alone: a
 * video's poster carries no size, and writing its nulls blanked the size the
 * rendition sweep had recorded.
 */
function measuredSizeUpdate(width: number | null | undefined, height: number | null | undefined) {
  const size = toUsablePreviewSize(width, height);
  return size ? { width: size.width, height: size.height } : {};
}

export function canRepairPreview(attemptCount: number | null | undefined, leased = false): boolean {
  // The claim already consumed this attempt; its final ordinal must still run.
  return (attemptCount ?? 0) < MAX_PREVIEW_ATTEMPTS + (leased ? 1 : 0);
}

export function canRepairRendition(attemptCount: number | null | undefined, leased = false): boolean {
  return (attemptCount ?? 0) < MAX_RENDITION_ATTEMPTS + (leased ? 1 : 0);
}

/**
 * Missing rendition columns must not take the whole sweep down: previews still
 * need repairing on a database that has not run the rendition migration.
 */
export function isMissingRenditionColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const { code, message = '' } = error as { code?: string; message?: string };
  return (code === '42703' || code === 'PGRST204') && /rendition_/.test(message);
}

/**
 * Deliberately distinct from the rendition matcher: missing teaser columns
 * only degrade the sweep to teasers-off (retry the claim without them), while
 * missing rendition columns disable rendition work entirely. Folding the two
 * into one regex would turn "teaser migration not applied yet" into "stop all
 * rendition repair", which is exactly backwards.
 */
export function isMissingTeaserColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const { code, message = '' } = error as { code?: string; message?: string };
  return (code === '42703' || code === 'PGRST204') && /teaser_/.test(message);
}

export async function hasRepairableMediaPreviews(supabase: SupabaseClient): Promise<boolean> {
  const generationsResult = await supabase
    .from('generations')
    .select('id')
    .eq('status', 'succeeded')
    .or(GENERATION_VISUAL_REPAIR_FILTER)
    .in('preview_status', ['pending', 'failed', 'processing'])
    .lt('preview_attempt_count', MAX_PREVIEW_ATTEMPTS)
    .not('output_url', 'is', null)
    .limit(1);

  if (generationsResult.error) throw generationsResult.error;
  if (hasRows(generationsResult.data)) return true;

  const postMediaResult = await supabase
    .from('post_media')
    .select('id')
    .in('preview_status', ['pending', 'failed', 'processing'])
    .lt('preview_attempt_count', MAX_PREVIEW_ATTEMPTS)
    .not('storage_path', 'is', null)
    .limit(1);

  if (postMediaResult.error) throw postMediaResult.error;
  if (hasRows(postMediaResult.data)) return true;

  if (await hasRepairableTemplateDemoPosters(supabase)) return true;

  // Renditions alone are enough work to justify a run; without this the job
  // would report "no repairable media" and skip the entire backfill.
  const renditionResult = await supabase
    .from('post_media')
    .select('id')
    .eq('media_kind', 'video')
    .in('rendition_status', UNRESOLVED_STATUSES)
    .lt('rendition_attempt_count', MAX_RENDITION_ATTEMPTS)
    .not('storage_path', 'is', null)
    .limit(1);

  if (renditionResult.error) {
    if (isMissingRenditionColumnError(renditionResult.error)) return false;
    throw renditionResult.error;
  }
  return hasRows(renditionResult.data) || await hasRepairablePostMediaTeasers(supabase)
    || await hasPendingGenerationPlaybackRendition(supabase);
}

function previewFailure(error: unknown, reservedAttempt: number) {
  return {
    preview_status: 'failed',
    preview_attempt_count: Math.min(MAX_PREVIEW_ATTEMPTS, mediaRepairAttemptAfterFailure(error, reservedAttempt)),
    preview_error: summarizeMediaToolError(error, 'Preview generation failed.'),
  };
}

/**
 * Records a sweep's update and hands what no update named to the revocation
 * queue. A sweep uploads before its update names the object, so when the
 * update matches no row (the row is gone with its post, or removed when the
 * post went private, or another worker holds it now) nothing else will ever
 * name what this run wrote. Throws the update's error, leaving the uploads to
 * the caller's failure path.
 */
async function recordOrQueue(
  supabase: SupabaseClient,
  update: PromiseLike<{ data: unknown; error: unknown }>,
  uploaded: string[],
  recorded: Array<string | null | undefined>,
): Promise<boolean> {
  const { data, error } = await update;
  if (error) throw error;
  const matched = hasRows(data);
  await queueUnrecordedShowcaseMedia(supabase, uploaded.filter((path) => !matched || !recorded.includes(path)));
  return matched;
}

/**
 * Which attempt this run occupies, and how many ran before it.
 *
 * The claim RPCs reserve the attempt when they lease a row (migration
 * 20260909060000), so what they return is already this run's ordinal — a
 * worker that adds one to it would double count and trip the 0..3 CHECK. The
 * fallback path, used when the claim RPC is absent, gets a plain row read
 * instead and has to reserve the attempt itself.
 *
 * `Math.max(claimed, 1)` covers the moments during a release when a leased row
 * was claimed by the previous definition: undercounting by one costs an extra
 * retry, which is the safe direction.
 */
function reserveAttempt(claimed: number | null | undefined, leased: boolean) {
  const count = claimed ?? 0;
  const reservedAttempt = leased ? Math.max(count, 1) : count + 1;
  return { reservedAttempt, priorAttempts: reservedAttempt - 1 };
}

/**
 * A provider's temporary copy that answers 404/410 on a second, separate run
 * is gone for good: those hosts expire outputs that were never imported, and
 * no later attempt can bring the bytes back. Only `downloadMedia` produces
 * this message, and only for external sources, so a missing Storage object
 * never trips it. The marker is what lets the owner API and the clients show
 * an explicit unavailable state (20260908061500 migration) instead of a
 * retry that can never succeed.
 */
function isGoneExternalSourceError(error: unknown, attemptCount: number): boolean {
  return attemptCount >= 1
    && error instanceof Error
    && /^Remote media request failed with status (404|410)\.$/.test(error.message);
}

const GENERATION_MEDIA_BUCKETS = [
  'generated_images',
  'generated_videos',
  'generated_audio',
  'generation_inputs',
] as const;

async function resolveGenerationRepairSource(
  supabase: SupabaseClient,
  row: GenerationRepairRow,
): Promise<{ outputUrl: string; ownerUserId: string }> {
  if (typeof row.user_id === 'string' && row.user_id.length > 0) {
    return { outputUrl: row.output_url, ownerUserId: row.user_id };
  }

  // Older claim RPCs do not return user_id. Reload the current row through the
  // service client so the object path is bound to the durable owner before a
  // privileged download.
  const { data, error } = await supabase
    .from('generations')
    .select('user_id, output_url')
    .eq('id', row.id)
    .maybeSingle();
  const current = data as { user_id?: unknown; output_url?: unknown } | null;
  if (
    error
    || !current
    || typeof current.user_id !== 'string'
    || current.user_id.length === 0
    || typeof current.output_url !== 'string'
    || current.output_url.length === 0
  ) {
    throw error ?? new Error('Generation repair source could not be owner-scoped.');
  }
  return { outputUrl: current.output_url, ownerUserId: current.user_id };
}

type PostMediaRepairScope = {
  postId: string;
  /** The creation the post row records, for a path in its public folder (`showcase/`). */
  generationId: string | null;
  /**
   * The same creation, for a path in its private folder (`private-posts/`):
   * set only once `resolvePrivateCreationFolderId` has held it to the post's
   * owner, so a null here refuses every private path outside the post's own.
   */
  privateCreationId: string | null;
};

function getCanonicalPostMediaPath(
  storagePath: string,
  scope: PostMediaRepairScope,
): string | null {
  if (!scope.postId) return null;
  const canonicalPath = parseCanonicalStorageObjectPath(storagePath, { minimumSegments: 3 });
  if (!canonicalPath) return null;
  const [namespace, scopedId] = canonicalPath.split('/');
  // Media uploaded to a post lives under the post's own prefix.
  if (namespace === 'posts') {
    return scopedId === scope.postId ? canonicalPath : null;
  }
  if (namespace === 'private-posts') {
    if (scopedId === scope.postId) return canonicalPath;
    // A creation marked NSFW is published from a copy in the private bucket,
    // filed under the creation as its public copy is (`privateMedia` in
    // `createGenerationShowcaseDerivative`), and the post's cover row names
    // it. Refusing it spent all three attempts of every such row and left it
    // `failed` for good. The id comes from the post row, never from the path.
    return scope.privateCreationId && scopedId === scope.privateCreationId ? canonicalPath : null;
  }
  // A generation-backed post serves the public copy of its creation, which the
  // publish and post-update routes write under the *generation's* prefix, not
  // the post's. Those rows are as much this post's media as an upload is, and
  // refusing them left them without a preview or a rendition. The generation
  // id is read from the owning post row, never from the path, so the scope
  // stays server-derived exactly as it is for the `posts` namespace.
  if (namespace === 'showcase') {
    return scope.generationId && scopedId === scope.generationId ? canonicalPath : null;
  }
  return null;
}

type PostCreationLink = { user_id?: unknown; generation_id?: unknown; deleted_generation_id?: unknown };

const nonEmptyString = (value: unknown): string | null => (
  typeof value === 'string' && value.length > 0 ? value : null
);

/**
 * A read the scope depends on failed. That is not the boundary's refusal, and
 * three of them exhaust a row as three refusals do, so the row's error says
 * which read it was. (A PostgREST error is not an `Error`: thrown as it is, it
 * is recorded as the generic "Preview generation failed.")
 */
function repairScopeReadError(what: string, error: unknown): Error {
  const detail = nonEmptyString((error as { message?: unknown } | null)?.message);
  return new Error(`Post media repair could not read ${what}${detail ? `: ${detail}` : '.'}`);
}

/**
 * The creation whose *private* folder (`private-posts/<creation>/`) is this
 * post's, or null. The folder holds an NSFW creation's full-size copy, and the
 * repair reads it with the service role, so the post row naming a creation is
 * not enough on its own, as it is for the public folder:
 * - a live creation must be the post owner's, or made by a guest identity
 *   linked to them (publish files a linked guest's creation under the account).
 *   That is the rule the database's own triggers hold a post's creation to
 *   (`sync_generation_exposure_with_post`, `queue_deleted_post_media_revocations`);
 * - a deleted creation has no row left to ask. The database wrote its id on
 *   the post in the delete's own statement (`deleted_generation_id`), and that
 *   record is what `can_read_private_post_media` reads the folder by.
 * Anything unmatched answers null, which refuses the row. A read that fails
 * throws instead, before Storage as a refusal is: the attempt is spent either
 * way, and the row's error then names the read, not a foreign path.
 */
async function resolvePrivateCreationFolderId(
  supabase: SupabaseClient,
  post: PostCreationLink | null,
): Promise<string | null> {
  const ownerId = nonEmptyString(post?.user_id);
  if (!ownerId) return null;

  const liveCreationId = nonEmptyString(post?.generation_id);
  if (!liveCreationId) return nonEmptyString(post?.deleted_generation_id);

  const { data, error } = await supabase
    .from('generations')
    .select('id, user_id')
    .eq('id', liveCreationId)
    .maybeSingle();
  if (error) throw repairScopeReadError('the post’s creation', error);
  const creationOwnerId = nonEmptyString((data as { user_id?: unknown } | null)?.user_id);
  if (!creationOwnerId) return null;
  if (creationOwnerId === ownerId) return liveCreationId;

  const { data: linkedGuest, error: linkError } = await supabase
    .from('profiles')
    .select('id')
    .eq('id', creationOwnerId)
    .eq('merged_into_user_id', ownerId)
    .maybeSingle();
  if (linkError) throw repairScopeReadError('the creation owner’s account link', linkError);
  return linkedGuest ? liveCreationId : null;
}

async function resolvePostMediaRepairPath(
  supabase: SupabaseClient,
  row: Pick<PostMediaRepairRow, 'id' | 'post_id' | 'storage_path'>,
): Promise<string> {
  let postId = row.post_id;
  let storagePath = row.storage_path;
  if (typeof postId !== 'string' || postId.length === 0) {
    // Older claim RPCs omit post_id. Reload both values together so a stale or
    // attacker-controlled path cannot be paired with an inferred scope.
    const { data, error } = await supabase
      .from('post_media')
      .select('post_id, storage_path')
      .eq('id', row.id)
      .maybeSingle();
    const current = data as { post_id?: unknown; storage_path?: unknown } | null;
    if (
      error
      || !current
      || typeof current.post_id !== 'string'
      || current.post_id.length === 0
      || typeof current.storage_path !== 'string'
      || current.storage_path.length === 0
    ) {
      throw error ?? new Error('Post media repair source could not be post-scoped.');
    }
    postId = current.post_id;
    storagePath = current.storage_path;
  }

  // Only a path in a creation's folder can legitimately sit outside the post's
  // own prefix: `showcase/<creation>/`, or `private-posts/<creation>/` for one
  // marked NSFW. So this lookup is paid by generation-backed rows alone, and a
  // row in the post's own folder asks nothing. A post whose creation was
  // deleted keeps the creation's copy under its prefix, and the database
  // recorded that creation on the post.
  let generationId: string | null = null;
  let privateCreationId: string | null = null;
  const [namespace, scopedId] = parseCanonicalStorageObjectPath(storagePath, { minimumSegments: 3 })?.split('/') ?? [];
  const inPublicCreationFolder = namespace === 'showcase';
  const inPrivateCreationFolder = namespace === 'private-posts' && scopedId !== postId;
  if (inPublicCreationFolder || inPrivateCreationFolder) {
    const { data: linkedPost, error: linkedPostError } = await supabase
      .from('posts')
      .select('user_id, generation_id, deleted_generation_id')
      .eq('id', postId)
      .maybeSingle();
    if (linkedPostError) throw repairScopeReadError('the post', linkedPostError);
    const post = linkedPost as PostCreationLink | null;
    if (inPublicCreationFolder) {
      generationId = nonEmptyString(post?.generation_id ?? post?.deleted_generation_id);
    } else {
      privateCreationId = await resolvePrivateCreationFolderId(supabase, post);
    }
  }

  const canonicalPath = getCanonicalPostMediaPath(storagePath, { postId, generationId, privateCreationId });
  if (!canonicalPath) throw new Error('Post media repair source is outside the owning post prefix.');
  return canonicalPath;
}

async function downloadMedia(
  supabase: SupabaseClient,
  source: string,
  ownerUserId: string,
  category: string | null,
): Promise<Blob> {
  const location = getUserOwnedStoredMediaLocation(source, ownerUserId, {
    allowedBuckets: GENERATION_MEDIA_BUCKETS,
  });
  if (location) {
    const result = await supabase.storage.from(location.bucket).download(location.filePath);
    if (result.error || !result.data) throw result.error ?? new Error('Stored media could not be downloaded.');
    return result.data;
  }

  if (getCanonicalStoredMediaLocation(source, { allowedBuckets: GENERATION_MEDIA_BUCKETS })) {
    throw new Error('Stored media is outside the generation owner prefix.');
  }

  // Repair must enforce the same host, redirect, MIME, signature and streamed
  // byte limits as the initial import. A plain response.blob() bypassed all
  // of those controls for older provider-hosted outputs.
  const { blob } = await downloadAllowlistedRemoteMedia({
    url: source,
    kind: isVideoGenerationPreview(category, null) ? 'video' : 'image',
  });
  return blob;
}

async function repairGeneration(
  supabase: SupabaseClient,
  row: GenerationRepairRow,
  leaseOwner?: string,
): Promise<boolean> {
  const { reservedAttempt, priorAttempts } = reserveAttempt(row.preview_attempt_count, Boolean(leaseOwner));
  try {
    if (!leaseOwner) {
      // Persisted with the status: without a lease this is the only moment the
      // attempt can be reserved before the work starts.
      await supabase.from('generations').update({
        preview_status: 'processing',
        preview_attempt_count: reservedAttempt,
      }).eq('id', row.id);
    }
    const source = await resolveGenerationRepairSource(supabase, row);
    const body = await downloadMedia(supabase, source.outputUrl, source.ownerUserId, row.category);
    const preview = await createGenerationOutputPreview({
      body,
      category: row.category,
      contentType: body.type,
      storagePath: source.outputUrl,
      supabase,
    });
    if (!preview) throw new Error('Media type does not support a visual preview.');

    let resultQuery = supabase.from('generations').update({
      preview_url: preview.previewStoragePath,
      // Null when no display rendition was worth storing (or the output is a
      // video). Written either way so a repair that replaces the media cannot
      // leave the old display behind.
      display_url: preview.displayStoragePath ?? null,
      preview_thumbhash: preview.previewThumbhash,
      preview_status: 'ready',
      // The showcase grid sizes a card from this before the image arrives; see
      // the 20260827090000 migration for why it is the preview's size and not
      // the source output's.
      preview_width: preview.previewWidth,
      preview_height: preview.previewHeight,
      preview_attempt_count: reservedAttempt,
      preview_error: null,
      preview_generated_at: new Date().toISOString(),
      preview_locked_at: null,
      preview_locked_by: null,
    }).eq('id', row.id);
    if (leaseOwner) resultQuery = resultQuery.eq('preview_locked_by', leaseOwner);
    const result = await resultQuery;
    if (result.error) throw result.error;
    return true;
  } catch (error) {
    const failure = supabase.from('generations').update({
      ...previewFailure(error, reservedAttempt),
      // Counts runs that already finished, so the marker still needs a second,
      // separate run rather than firing on the first 404.
      ...(isGoneExternalSourceError(error, priorAttempts)
        ? { source_unavailable_at: new Date().toISOString() }
        : {}),
      preview_locked_at: null,
      preview_locked_by: null,
    }).eq('id', row.id);
    if (leaseOwner) failure.eq('preview_locked_by', leaseOwner);
    await failure;
    return false;
  }
}

async function repairPostMedia(
  supabase: SupabaseClient,
  row: PostMediaRepairRow,
  leaseOwner?: string,
): Promise<boolean> {
  const { reservedAttempt } = reserveAttempt(row.preview_attempt_count, Boolean(leaseOwner));
  // Every object this run writes. The ready update records them all; any
  // other exit leaves them named by nothing.
  const uploaded: string[] = [];
  try {
    if (!leaseOwner) {
      await supabase.from('post_media').update({
        preview_status: 'processing',
        preview_attempt_count: reservedAttempt,
      }).eq('id', row.id);
    }
    const storagePath = await resolvePostMediaRepairPath(supabase, row);
    const download = await supabase.storage.from(postMediaStorageBucket(storagePath)).download(storagePath);
    if (download.error || !download.data) {
      throw download.error ?? new Error('Stored post media could not be downloaded.');
    }

    const body = download.data;
    const preview = await createPostMediaPreview({
      body,
      contentType: row.content_type || body.type,
      storagePath,
      supabase,
      onUploaded: (path) => { uploaded.push(path); },
      withThumb: true,
    });
    if (!preview) throw new Error('Media type does not support a visual preview.');

    let resultQuery = supabase.from('post_media').update({
      preview_storage_path: preview.previewStoragePath,
      preview_thumbhash: preview.previewThumbhash,
      // Null is a normal answer: no display rendition was worth storing, and
      // readers fall back to the source. Written either way so a repair that
      // replaces the media cannot leave the old display behind.
      display_storage_path: preview.displayStoragePath ?? null,
      // The same for the row thumb: null when none was made, and a search row
      // then draws the preview. A thumb the row stops naming goes to the
      // revocation queue (trigger `post_media_thumb_follows_its_preview`).
      thumb_storage_path: preview.thumbStoragePath ?? null,
      preview_status: 'ready',
      preview_attempt_count: reservedAttempt,
      preview_error: null,
      preview_generated_at: new Date().toISOString(),
      ...measuredSizeUpdate(preview.width, preview.height),
      preview_locked_at: null,
      preview_locked_by: null,
    }).eq('id', row.id);
    if (leaseOwner) resultQuery = resultQuery.eq('preview_locked_by', leaseOwner);
    return await recordOrQueue(
      supabase,
      resultQuery.select('id'),
      uploaded,
      [preview.previewStoragePath, preview.displayStoragePath, preview.thumbStoragePath],
    );
  } catch (error) {
    const failure = supabase.from('post_media').update({
      ...previewFailure(error, reservedAttempt),
      preview_locked_at: null,
      preview_locked_by: null,
    }).eq('id', row.id);
    if (leaseOwner) failure.eq('preview_locked_by', leaseOwner);
    await failure;
    // A failed attempt records no preview. A retry that builds the same name
    // uploads it again under its own lease, which the queue's job waits out.
    await queueUnrecordedShowcaseMedia(supabase, uploaded);
    return false;
  }
}

async function repairPostMediaRendition(
  supabase: SupabaseClient,
  row: PostMediaRenditionRepairRow,
  leaseOwner?: string,
): Promise<boolean> {
  const { reservedAttempt } = reserveAttempt(row.rendition_attempt_count, Boolean(leaseOwner));
  // Field presence, not value: a pre-teaser claim RPC or database returns rows
  // without the field at all, and then no update may reference the columns.
  const teaserColumnsPresent = 'teaser_storage_path' in row;
  let inputProbe: VideoProbeResult | null = null;
  let teaserOutcome: PostMediaTeaserOutcome | null = null;
  // The probe and the teaser both precede the full transcode, so their results
  // must survive every exit below — including the throw path.
  const midFlightSpread = () => ({
    ...(inputProbe?.durationSeconds != null ? { duration_seconds: inputProbe.durationSeconds } : {}),
    ...(teaserOutcome?.status === 'ready'
      ? {
        teaser_storage_path: teaserOutcome.teaserStoragePath,
        teaser_bytes: teaserOutcome.teaserBytes,
        teaser_generated_at: new Date().toISOString(),
        teaser_error: null,
      }
      : {}),
    ...(teaserOutcome?.status === 'failed'
      ? { teaser_error: truncateMediaToolMessage(teaserOutcome.error) }
      : {}),
  });
  // Every object this run writes, and the teaser any update below records with
  // the rest of midFlightSpread.
  const uploaded: string[] = [];
  const landedTeaser = () => (teaserOutcome?.status === 'ready' ? teaserOutcome.teaserStoragePath : null);
  try {
    if (!leaseOwner) {
      await supabase.from('post_media').update({
        rendition_status: 'processing',
        rendition_attempt_count: reservedAttempt,
      }).eq('id', row.id);
    }
    const storagePath = await resolvePostMediaRepairPath(supabase, row);
    const download = await supabase.storage.from(postMediaStorageBucket(storagePath)).download(storagePath);
    if (download.error || !download.data) {
      throw download.error ?? new Error('Stored post media could not be downloaded.');
    }

    const body = download.data;
    const rendition = await createPostMediaRendition({
      body,
      contentType: row.content_type || body.type,
      storagePath,
      supabase,
      // Content-hashed teasers never go stale, so an existing one is final. A
      // truthy sentinel also stands in when the columns are unavailable —
      // teaser work without a recordable outcome would be wasted encode time.
      existingTeaserPath: teaserColumnsPresent
        ? row.teaser_storage_path ?? null
        : 'teaser-columns-unavailable',
      onInputProbe: (probe) => { inputProbe = probe; },
      ...(teaserColumnsPresent
        ? { onTeaserOutcome: (outcome: PostMediaTeaserOutcome) => { teaserOutcome = outcome; } }
        : {}),
      onUploaded: (path) => { uploaded.push(path); },
    });

    // 'skipped' is a correct terminal answer, not a failure — record it so the
    // row stops appearing in this sweep.
    if (rendition.status === 'skipped') {
      let skipQuery = supabase.from('post_media').update({
        rendition_status: 'skipped',
        rendition_attempt_count: reservedAttempt,
        rendition_error: postMediaRenditionSkipError(rendition.reason),
        // The source plays in the rendition's place. A not-smaller skip still
        // encoded it, and the encoder's output size gives its card a ratio.
        ...measuredSizeUpdate(rendition.width, rendition.height),
        ...midFlightSpread(),
        rendition_locked_at: null,
        rendition_locked_by: null,
      }).eq('id', row.id);
      if (leaseOwner) skipQuery = skipQuery.eq('rendition_locked_by', leaseOwner);
      return await recordOrQueue(supabase, skipQuery.select('id'), uploaded, [landedTeaser()]);
    }

    let resultQuery = supabase.from('post_media').update({
      rendition_storage_path: rendition.renditionStoragePath,
      rendition_status: 'ready',
      rendition_attempt_count: reservedAttempt,
      rendition_error: null,
      rendition_generated_at: new Date().toISOString(),
      rendition_bytes: rendition.renditionBytes,
      // Backfill the dimensions and duration the original publish never captured.
      ...(rendition.width === null ? {} : { width: rendition.width }),
      ...(rendition.height === null ? {} : { height: rendition.height }),
      ...midFlightSpread(),
      // The output probe wins over the input probe when both landed.
      ...(rendition.durationSeconds === null ? {} : { duration_seconds: rendition.durationSeconds }),
      rendition_locked_at: null,
      rendition_locked_by: null,
    }).eq('id', row.id);
    if (leaseOwner) resultQuery = resultQuery.eq('rendition_locked_by', leaseOwner);
    return await recordOrQueue(
      supabase,
      resultQuery.select('id'),
      uploaded,
      [rendition.renditionStoragePath, landedTeaser()],
    );
  } catch (error) {
    const failure = supabase.from('post_media').update({
      rendition_status: 'failed',
      // The same file gives the same budget and the same copy: a retry would
      // download and encode it again only to fail the same way.
      rendition_attempt_count: error instanceof VideoRenditionOverBudget
        ? MAX_RENDITION_ATTEMPTS
        : Math.min(MAX_RENDITION_ATTEMPTS, mediaRepairAttemptAfterFailure(error, reservedAttempt)),
      rendition_error: summarizeMediaToolError(error, 'Rendition generation failed.'),
      // The whole point of teaser-first: a timeout here must not lose the
      // teaser that already uploaded, nor the probed duration.
      ...midFlightSpread(),
      rendition_locked_at: null,
      rendition_locked_by: null,
    }).eq('id', row.id);
    if (leaseOwner) failure.eq('rendition_locked_by', leaseOwner);
    // The failure records a teaser that landed, never a rendition; matching no
    // row, it records nothing.
    const failed = await failure.select('id');
    const recorded = !failed.error && hasRows(failed.data) ? landedTeaser() : null;
    await queueUnrecordedShowcaseMedia(supabase, uploaded.filter((path) => path !== recorded));
    return false;
  }
}

function isMissingRenditionAdmissionRpcError(error: { message?: string } | null): boolean {
  const message = error?.message ?? '';
  return message.includes('claim_media_rendition_repairs')
    || message.includes('list_media_rendition_repair_candidates')
    || message.includes('schema cache');
}

/**
 * Claim rendition work bounded by bytes, not just row count (F14).
 *
 * Twelve short clips and twelve 30 MB clips looked identical to the old
 * count-only claim. The wall clock added by F2 stops the invocation
 * overrunning, but only after the bytes are already committed to -- it aborts
 * mid-batch rather than declining to admit the work. Falls back to the previous
 * count-only query on a database that has not applied the migration.
 */
async function claimRenditionRepairRows(
  supabase: SupabaseClient,
  batchSize: number,
  byteBudget: number,
  lockedBy: string,
): Promise<ClaimedRows<PostMediaRenditionRepairRow> | null> {
  const claimed = await supabase.rpc('claim_media_rendition_repairs', {
    p_limit: batchSize,
    p_byte_budget: byteBudget,
    p_locked_by: lockedBy,
    p_lock_ttl_seconds: 300,
    p_max_attempts: MAX_RENDITION_ATTEMPTS,
  });

  if (!claimed.error) {
    return { rows: (claimed.data ?? []) as PostMediaRenditionRepairRow[], leased: true };
  }

  if (!isMissingRenditionAdmissionRpcError(claimed.error)) {
    if (isMissingRenditionColumnError(claimed.error)) return null;
    throw claimed.error;
  }

  // Two-tier, mirroring the degrade ladder in post-media.ts: first ask with
  // the teaser columns, and on a database that has not applied that migration
  // retry without them — the rows then lack the field entirely, which is what
  // switches the worker's teaser step off.
  const selectRenditionRows = (columns: string) => supabase
    .from('post_media')
    .select(columns)
    .eq('media_kind', 'video')
    .in('rendition_status', UNRESOLVED_STATUSES)
    .lt('rendition_attempt_count', MAX_RENDITION_ATTEMPTS)
    .not('storage_path', 'is', null)
    .order('created_at', { ascending: true })
    .limit(batchSize);

  let { data, error } = await selectRenditionRows(
    'id, post_id, storage_path, content_type, rendition_attempt_count, teaser_storage_path, duration_seconds',
  );
  if (error && isMissingTeaserColumnError(error)) {
    ({ data, error } = await selectRenditionRows('id, post_id, storage_path, content_type, rendition_attempt_count'));
  }

  if (error) {
    if (isMissingRenditionColumnError(error)) return null;
    throw error;
  }

  return { rows: (data ?? []) as unknown as PostMediaRenditionRepairRow[], leased: false };
}

export async function repairPostMediaRenditions(
  supabase: SupabaseClient,
  options: {
    batchSize?: number;
    timeBudgetMs?: number;
    byteBudget?: number;
    lockedBy?: string;
    /** Told the id of each `post_media` row whose rendition this run finished. */
    onCompleted?: (postMediaId: string) => void;
  } = {},
): Promise<RepairSummary> {
  const batchSize = Math.max(1, Math.min(options.batchSize ?? RENDITION_REPAIR_BATCH_SIZE, 50));
  const timeBudgetMs = Math.max(0, options.timeBudgetMs ?? RENDITION_REPAIR_TIME_BUDGET_MS);
  const byteBudget = Math.max(1, options.byteBudget ?? RENDITION_REPAIR_BYTE_BUDGET);

  const lockedBy = options.lockedBy ?? `media-rendition:${randomUUID()}`;
  const claimed = await claimRenditionRepairRows(supabase, batchSize, byteBudget, lockedBy);
  if (claimed === null) {
    return { attempted: 0, completed: 0, failed: 0 };
  }

  const rows = claimed.rows.filter((row) => canRepairRendition(row.rendition_attempt_count, claimed.leased));

  // Sequential on purpose: concurrent ffmpeg processes would contend for the
  // same one or two cores and push the job past its duration budget.
  //
  // Stopping on elapsed time rather than a row count is what actually protects
  // the invocation budget, since one 30 MB clip can cost as much as ten short
  // ones. The first row always runs: otherwise a queue whose head is slow would
  // never drain, and rows are taken oldest-first.
  const startedAt = Date.now();
  let attempted = 0;
  let completed = 0;
  for (const row of rows) {
    if (attempted > 0 && Date.now() - startedAt >= timeBudgetMs) {
      break;
    }

    attempted += 1;
    if (await repairPostMediaRendition(supabase, row, claimed.leased ? lockedBy : undefined)) {
      completed += 1;
      options.onCompleted?.(row.id);
    }
  }

  if (claimed.leased && attempted < rows.length) {
    // Claiming reserves the attempt so a killed worker spends its budget. A
    // normal time-budget exit knows which rows it never started; refund only
    // those reservations, and never undo a newer worker's claim or completion.
    await Promise.all(rows.slice(attempted).map(async (row) => {
      const reservedAttempt = row.rendition_attempt_count ?? 0;
      const { error } = await supabase.from('post_media').update({
        rendition_status: 'pending',
        rendition_attempt_count: Math.max(0, reservedAttempt - 1),
        rendition_locked_at: null,
        rendition_locked_by: null,
      }).eq('id', row.id)
        .eq('rendition_status', 'processing')
        .eq('rendition_locked_by', lockedBy)
        .eq('rendition_attempt_count', reservedAttempt);
      if (error) throw error;
    }));
  }

  return { attempted, completed, failed: attempted - completed };
}

/**
 * Repair one post's media immediately after it publishes.
 *
 * Publishing defers preview and rendition work rather than doing it inline, so
 * without this a fresh post would wait up to an hour for the sweep. The row
 * workers are the same ones the sweep uses, so overlapping with it is safe:
 * derivatives upload to deterministic paths with upsert, and 'processing' stays
 * in UNRESOLVED_STATUSES precisely so an interrupted attempt is retried.
 *
 * Bounded by a single post's media (at most five items). It CAN throw -- a
 * failed post_media read surfaces to the caller -- so anyone scheduling it
 * post-response must wrap it (both route adapters do); the hourly sweep retries
 * whatever an interrupted run left unfinished.
 */
export async function repairMediaForPost(
  supabase: SupabaseClient,
  postId: string,
  options: { invalidateShowcaseFeedAndRefreshEveryPage?: typeof invalidateShowcaseFeedAndRefreshEveryPage } = {},
): Promise<RepairSummary> {
  const previewResult = await supabase
    .from('post_media')
    .select('id, post_id, storage_path, media_kind, content_type, preview_attempt_count')
    .eq('post_id', postId)
    .in('preview_status', ['pending', 'failed', 'processing'])
    .lt('preview_attempt_count', MAX_PREVIEW_ATTEMPTS)
    .not('storage_path', 'is', null)
    .order('sort_order', { ascending: true });

  if (previewResult.error) throw previewResult.error;

  const previewRows = ((previewResult.data ?? []) as PostMediaRepairRow[])
    .filter((row) => canRepairPreview(row.preview_attempt_count));
  const previewOutcomes = await Promise.all(
    previewRows.map((row) => repairPostMedia(supabase, row)),
  );

  const renditionResult = await supabase
    .from('post_media')
    .select('id, post_id, storage_path, content_type, rendition_attempt_count')
    .eq('post_id', postId)
    .eq('media_kind', 'video')
    .in('rendition_status', UNRESOLVED_STATUSES)
    .lt('rendition_attempt_count', MAX_RENDITION_ATTEMPTS)
    .not('storage_path', 'is', null)
    .order('sort_order', { ascending: true });

  // A database without the rendition migration still repairs previews here,
  // exactly as the sweep does.
  let renditionRows: PostMediaRenditionRepairRow[] = [];
  if (renditionResult.error) {
    if (!isMissingRenditionColumnError(renditionResult.error)) throw renditionResult.error;
  } else {
    renditionRows = ((renditionResult.data ?? []) as PostMediaRenditionRepairRow[])
      .filter((row) => canRepairRendition(row.rendition_attempt_count));
  }

  // Sequential for the same reason the sweep is: concurrent ffmpeg processes
  // contend for the same one or two cores.
  let renditionsCompleted = 0;
  for (const row of renditionRows) {
    if (await repairPostMediaRendition(supabase, row)) {
      renditionsCompleted += 1;
    }
  }

  const completed = previewOutcomes.filter(Boolean).length + renditionsCompleted;
  const attempted = previewRows.length + renditionRows.length;

  // A repaired preview removes nothing: the feeds at once, and the public
  // pages that draw it (the post's, its creator's, the storefront's) in the
  // background, all of them, as this knows the post and not its creator.
  if (completed > 0) {
    (options.invalidateShowcaseFeedAndRefreshEveryPage ?? invalidateShowcaseFeedAndRefreshEveryPage)();
  }

  return { attempted, completed, failed: attempted - completed };
}

function isMissingPreviewClaimRpc(error: { message?: string } | null): boolean {
  const message = error?.message ?? '';
  return message.includes('claim_generation_preview_repairs')
    || message.includes('claim_post_media_preview_repairs')
    || message.includes('list_media_rendition_repair_candidates')
    || message.includes('schema cache');
}

async function claimGenerationPreviewRows(
  supabase: SupabaseClient,
  limit: number,
  lockedBy: string,
): Promise<ClaimedRows<GenerationRepairRow>> {
  const claimed = await supabase.rpc('claim_generation_preview_repairs', {
    p_limit: limit,
    p_locked_by: lockedBy,
    p_lock_ttl_seconds: 300,
    p_max_attempts: MAX_PREVIEW_ATTEMPTS,
  });
  if (!claimed.error) {
    return { rows: (claimed.data ?? []) as GenerationRepairRow[], leased: true };
  }
  if (!isMissingPreviewClaimRpc(claimed.error)) throw claimed.error;

  const fallback = await supabase
    .from('generations')
    .select('id, user_id, output_url, category, preview_attempt_count')
    .eq('status', 'succeeded')
    .or(GENERATION_VISUAL_REPAIR_FILTER)
    .in('preview_status', ['pending', 'failed', 'processing'])
    .lt('preview_attempt_count', MAX_PREVIEW_ATTEMPTS)
    .not('output_url', 'is', null)
    .order('completed_at', { ascending: true, nullsFirst: false })
    .limit(limit);
  if (fallback.error) throw fallback.error;
  return { rows: (fallback.data ?? []) as GenerationRepairRow[], leased: false };
}

async function claimPostMediaPreviewRows(
  supabase: SupabaseClient,
  limit: number,
  lockedBy: string,
): Promise<ClaimedRows<PostMediaRepairRow>> {
  const claimed = await supabase.rpc('claim_post_media_preview_repairs', {
    p_limit: limit,
    p_locked_by: lockedBy,
    p_lock_ttl_seconds: 300,
    p_max_attempts: MAX_PREVIEW_ATTEMPTS,
  });
  if (!claimed.error) {
    return { rows: (claimed.data ?? []) as PostMediaRepairRow[], leased: true };
  }
  if (!isMissingPreviewClaimRpc(claimed.error)) throw claimed.error;

  const fallback = await supabase
    .from('post_media')
    .select('id, post_id, storage_path, media_kind, content_type, preview_attempt_count')
    .in('preview_status', ['pending', 'failed', 'processing'])
    .lt('preview_attempt_count', MAX_PREVIEW_ATTEMPTS)
    .not('storage_path', 'is', null)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (fallback.error) throw fallback.error;
  return { rows: (fallback.data ?? []) as PostMediaRepairRow[], leased: false };
}

async function mapWithConcurrency<T>(
  rows: T[],
  concurrency: number,
  worker: (row: T) => Promise<boolean>,
): Promise<boolean[]> {
  const output = new Array<boolean>(rows.length);
  let cursor = 0;
  await Promise.all(Array.from(
    { length: Math.min(Math.max(1, concurrency), Math.max(1, rows.length)) },
    async () => {
      for (;;) {
        const index = cursor;
        cursor += 1;
        if (index >= rows.length) return;
        output[index] = await worker(rows[index]!);
      }
    },
  ));
  return output;
}

/**
 * Small on purpose: the steady state is publish-time extraction in
 * `publishMediaTemplate`, so this sweep only backfills templates published
 * before posters existed and heals the rare extraction failure. Posters are
 * bounded (2× the 30s ffmpeg poster timeout each), and the poster upload is
 * an upsert so a retry after a failed row update is harmless.
 */
export const TEMPLATE_POSTER_BATCH_SIZE = 3;

export async function hasRepairableTemplateDemoPosters(supabase: SupabaseClient): Promise<boolean> {
  const result = await supabase
    .from('templates')
    .select('id')
    .eq('status', 'active')
    .eq('is_active', true)
    .eq('output_kind', 'video')
    .is('thumbnail_url', null)
    .like('video_url', 'template_assets/%')
    .limit(1);
  if (result.error) throw result.error;
  return hasRows(result.data);
}

export async function repairTemplateDemoPosters(
  supabase: SupabaseClient,
  options: { batchSize?: number } = {}
): Promise<RepairSummary> {
  const batchSize = Math.max(1, Math.min(options.batchSize ?? TEMPLATE_POSTER_BATCH_SIZE, 10));
  const { data, error } = await supabase
    .from('templates')
    .select('id, video_url')
    .eq('status', 'active')
    .eq('is_active', true)
    .eq('output_kind', 'video')
    .is('thumbnail_url', null)
    .like('video_url', 'template_assets/%')
    .limit(batchSize);
  if (error) throw error;
  const rows = (data ?? []) as Array<{ id: string; video_url: string }>;
  let completed = 0;
  for (const row of rows) {
    try {
      const demoLocation = parseCanonicalStorageLocation(row.video_url, {
        allowedBuckets: ['template_assets'],
      });
      if (!demoLocation) throw new Error('Template demo path is not canonical.');
      const demoSegments = demoLocation.filePath.split('/');
      if (
        demoSegments.length < 4
        || demoSegments[0] !== row.id
        || demoSegments[2] !== 'demo'
      ) {
        throw new Error('Template demo path is outside the template version scope.');
      }
      const demoObjectPath = demoLocation.filePath;
      const demoDirectory = demoSegments.slice(0, -1).join('/');
      const download = await supabase.storage.from('template_assets').download(demoObjectPath);
      if (download.error || !download.data) {
        throw download.error ?? new Error('Template demo could not be downloaded.');
      }
      const poster = await createVideoPosterBuffer(download.data);
      const posterObjectPath = `${demoDirectory}/poster.webp`;
      const upload = await supabase.storage.from('template_assets')
        .upload(posterObjectPath, toStorageUploadBody(poster, 'image/webp'), { contentType: 'image/webp', upsert: true });
      if (upload.error) throw upload.error;
      const update = await supabase.from('templates')
        .update({ thumbnail_url: `template_assets/${posterObjectPath}` })
        .eq('id', row.id)
        .is('thumbnail_url', null);
      if (update.error) throw update.error;
      completed += 1;
    } catch (repairError) {
      // Templates carry no attempt counter; the bounded batch plus upsert
      // keeps hourly retries of a stubborn row cheap and harmless.
      logBackendError('failed_to_repair_template_demo_poster', { templateId: row.id, error: repairError });
    }
  }
  return { attempted: rows.length, completed, failed: rows.length - completed };
}

export async function repairMediaPreviews(
  supabase: SupabaseClient,
  options: {
    batchSize?: number;
    renditionBatchSize?: number;
    invalidateShowcaseFeedAndRefreshEveryPage?: typeof invalidateShowcaseFeedAndRefreshEveryPage;
    lockedBy?: string;
  } = {}
): Promise<RepairSummary> {
  const batchSize = Math.max(1, Math.min(options.batchSize ?? 25, 500));
  const startedAt = Date.now();
  const lockedBy = options.lockedBy ?? `media-preview:${randomUUID()}`;
  const [generations, postMedia] = await Promise.all([
    claimGenerationPreviewRows(supabase, batchSize, `${lockedBy}:generation`),
    claimPostMediaPreviewRows(supabase, batchSize, `${lockedBy}:post`),
  ]);
  const repairRows = [
    ...generations.rows
      .filter((row) => canRepairPreview(row.preview_attempt_count, generations.leased))
      .map((row) => ({
        row,
        kind: 'generation' as const,
        worker: () => repairGeneration(
          supabase,
          row,
          generations.leased ? `${lockedBy}:generation` : undefined,
        ),
      })),
    ...postMedia.rows
      .filter((row) => canRepairPreview(row.preview_attempt_count, postMedia.leased))
      .map((row) => ({
        row,
        kind: 'post_media' as const,
        worker: () => repairPostMedia(
          supabase,
          row,
          postMedia.leased ? `${lockedBy}:post` : undefined,
        ),
      })),
  ];
  // Four lightweight poster/image workers at most; rendition work below stays
  // strictly single-file so ffmpeg and temporary disk cannot fan out.
  const results = await mapWithConcurrency(repairRows, 4, (entry) => entry.worker());
  const finishedOf = (kind: 'generation' | 'post_media') => repairRows.flatMap((entry, index) => (
    results[index] && entry.kind === kind ? [entry.row.id] : []
  ));
  const finishedGenerationIds = finishedOf('generation');
  const finishedPostMediaIds = finishedOf('post_media');

  // Template demo posters are poster-frame work too, so they run with the
  // light pass — before renditions, which must never starve poster repair.
  const templatePosters = await repairTemplateDemoPosters(supabase);

  // Runs after the preview pass so poster frames — which the feed needs before
  // anything can play at all — always win the shared duration budget.
  const renditions = await repairPostMediaRenditions(supabase, {
    batchSize: options.renditionBatchSize,
    lockedBy: `${lockedBy}:rendition`,
    onCompleted: (postMediaId) => { finishedPostMediaIds.push(postMediaId); },
  });

  // Teaser-only backfill uses the idle rendition slot, never another full
  // encode budget after an already busy rendition pass.
  const teasers = renditions.attempted === 0
    ? await repairPostMediaTeasers(supabase)
    : { attempted: 0, completed: 0, failed: 0 };
  // A private encode gets an otherwise idle invocation, never the remainder
  // of a busy preview/rendition pass. Leave at least 270s of platform headroom.
  const privatePlayback = results.length + templatePosters.attempted + renditions.attempted + teasers.attempted === 0
    && Date.now() - startedAt < 30_000
    ? await repairGenerationPlaybackRendition(supabase)
    : { attempted: 0, completed: 0, failed: 0 };
  const completed = results.filter(Boolean).length + templatePosters.completed + renditions.completed + teasers.completed + privatePlayback.completed;
  const attempted = results.length + templatePosters.attempted + renditions.attempted + teasers.attempted + privatePlayback.attempted;

  // Every invalidation rebuilds the signed-out home page at its next visit, so
  // only work a cached feed page can show asks for one. The public pages that
  // draw a repaired preview are refreshed in the background, all of them: the
  // sweep knows media rows, not every page that shows them.
  if (await finishedWorkShowsOnTheFeed(supabase, {
    generationIds: finishedGenerationIds,
    postMediaIds: finishedPostMediaIds,
    teasers: teasers.completed,
  })) {
    (options.invalidateShowcaseFeedAndRefreshEveryPage ?? invalidateShowcaseFeedAndRefreshEveryPage)();
  }

  return { attempted, completed, failed: attempted - completed };
}

/**
 * Whether finished work shows on a page the feed's tag caches: the media of a
 * post that is public, visible and not archived, or a creation's preview,
 * which a post showing that creation takes as its poster while its cover has
 * none of its own. Template demo posters and private playback encodes never
 * do, nor do the media of a private or archived post. A finished teaser counts
 * as yes, since its repair does not say which post it served, and so does a
 * read that fails: one rebuild too many beats a public post kept poster-less.
 */
async function finishedWorkShowsOnTheFeed(
  supabase: SupabaseClient,
  finished: { generationIds: string[]; postMediaIds: string[]; teasers: number },
): Promise<boolean> {
  if (finished.teasers > 0) return true;
  if (finished.generationIds.length === 0 && finished.postMediaIds.length === 0) return false;

  try {
    const postIds = new Set<string>();
    if (finished.postMediaIds.length > 0) {
      const media = await supabase
        .from('post_media')
        .select('post_id')
        .in('id', finished.postMediaIds);
      if (media.error) throw media.error;
      for (const row of (media.data ?? []) as Array<{ post_id?: string | null }>) {
        if (row.post_id) postIds.add(row.post_id);
      }
    }

    const showing = [
      ...(postIds.size > 0 ? [`id.in.(${[...postIds].join(',')})`] : []),
      ...(finished.generationIds.length > 0 ? [`generation_id.in.(${finished.generationIds.join(',')})`] : []),
    ];
    if (showing.length === 0) return false;

    const posts = await supabase
      .from('posts')
      .select('id')
      .or(showing.join(','))
      .eq('visibility', 'public')
      .eq('review_status', 'visible')
      .is('archived_at', null)
      .limit(1);
    if (posts.error) throw posts.error;
    return (posts.data ?? []).length > 0;
  } catch (error) {
    logBackendError('media_preview_repair_feed_check_failed', { error });
    return true;
  }
}

export type VideoPosterRegenerationSummary = {
  candidates: number;
  regenerated: number;
  unchanged: number;
  failed: number;
};

type ReadyGenerationVideoRow = GenerationRepairRow & { preview_url: string | null };
type ReadyPostMediaVideoRow = PostMediaRepairRow & {
  preview_storage_path: string | null;
  thumb_storage_path?: string | null;
};

const VIDEO_SOURCE_EXTENSION = /\.(m4v|mov|mp4|webm)(\?|#|$)/i;

/**
 * Re-extract the poster of every video that already has one.
 *
 * Written for the day the poster moved from one second into the clip to its
 * first frame: the reel draws the poster under the video surface until the
 * player has rendered, so a later frame read as the video jumping backwards
 * on every landing. Unlike the repair sweeps this touches rows that are
 * already `ready`, and it deliberately leaves them `ready` throughout — the
 * new poster lands at a new content-hashed path and the row moves to it in
 * one update, so nothing drops out of a grid while this runs, and clients
 * pick the new path up as a new cache key. Attempt counters and leases are the
 * repair sweeps' bookkeeping and are not touched here either.
 */
export async function regenerateVideoPosters(
  supabase: SupabaseClient,
  options: { dryRun?: boolean; limit?: number; log?: (line: string) => void } = {},
): Promise<{ generations: VideoPosterRegenerationSummary; posts: VideoPosterRegenerationSummary }> {
  const log = options.log ?? (() => undefined);
  const limit = Math.max(1, Math.min(options.limit ?? 500, 500));
  const generations: VideoPosterRegenerationSummary = { candidates: 0, regenerated: 0, unchanged: 0, failed: 0 };
  const posts: VideoPosterRegenerationSummary = { candidates: 0, regenerated: 0, unchanged: 0, failed: 0 };

  const generationResult = await supabase
    .from('generations')
    .select('id, user_id, output_url, category, preview_url, preview_attempt_count')
    .eq('status', 'succeeded')
    .eq('preview_status', 'ready')
    .not('output_url', 'is', null)
    .not('preview_url', 'is', null)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (generationResult.error) throw generationResult.error;
  const generationRows = ((generationResult.data ?? []) as ReadyGenerationVideoRow[])
    .filter((row) => isVideoGenerationPreview(row.category, null) || VIDEO_SOURCE_EXTENSION.test(row.output_url));
  generations.candidates = generationRows.length;

  for (const row of generationRows) {
    if (options.dryRun) {
      log(`generation ${row.id}: would re-extract poster (currently ${row.preview_url})`);
      continue;
    }
    try {
      const source = await resolveGenerationRepairSource(supabase, row);
      const body = await downloadMedia(supabase, source.outputUrl, source.ownerUserId, row.category);
      const preview = await createGenerationOutputPreview({
        body,
        category: row.category,
        contentType: body.type,
        storagePath: source.outputUrl,
        supabase,
      });
      if (!preview) throw new Error('Media type does not support a visual preview.');
      if (preview.previewStoragePath === row.preview_url) {
        generations.unchanged += 1;
        log(`generation ${row.id}: poster already at the first frame`);
        continue;
      }
      const update = await supabase.from('generations').update({
        preview_url: preview.previewStoragePath,
        preview_thumbhash: preview.previewThumbhash,
        preview_width: preview.previewWidth,
        preview_height: preview.previewHeight,
        preview_generated_at: new Date().toISOString(),
      }).eq('id', row.id);
      if (update.error) throw update.error;
      generations.regenerated += 1;
      log(`generation ${row.id}: ${row.preview_url} -> ${preview.previewStoragePath}`);
    } catch (error) {
      generations.failed += 1;
      log(`generation ${row.id}: failed: ${summarizeMediaToolError(error, 'Poster regeneration failed.')}`);
    }
  }

  const postResult = await supabase
    .from('post_media')
    .select('id, post_id, storage_path, media_kind, content_type, preview_storage_path, thumb_storage_path, preview_attempt_count')
    .eq('media_kind', 'video')
    .eq('preview_status', 'ready')
    .not('preview_storage_path', 'is', null)
    .not('storage_path', 'is', null)
    .order('created_at', { ascending: true })
    .limit(limit);
  if (postResult.error) throw postResult.error;
  const postRows = (postResult.data ?? []) as ReadyPostMediaVideoRow[];
  posts.candidates = postRows.length;

  for (const row of postRows) {
    if (options.dryRun) {
      log(`post_media ${row.id}: would re-extract poster (currently ${row.preview_storage_path})`);
      continue;
    }
    const uploaded: string[] = [];
    try {
      const storagePath = await resolvePostMediaRepairPath(supabase, row);
      const download = await supabase.storage.from(postMediaStorageBucket(storagePath)).download(storagePath);
      if (download.error || !download.data) {
        throw download.error ?? new Error('Stored post media could not be downloaded.');
      }
      const body = download.data;
      const preview = await createPostMediaPreview({
        body,
        contentType: row.content_type || body.type,
        storagePath,
        supabase,
        onUploaded: (path) => { uploaded.push(path); },
        withThumb: true,
      });
      if (!preview) throw new Error('Media type does not support a visual preview.');
      if (preview.previewStoragePath === row.preview_storage_path) {
        // The same poster, so the same thumb (made from its bytes), unless the
        // row has none yet: what it does not name goes to the queue.
        await queueUnrecordedShowcaseMedia(supabase, uploaded.filter((path) => (
          path !== row.preview_storage_path && path !== row.thumb_storage_path
        )));
        posts.unchanged += 1;
        log(`post_media ${row.id}: poster already at the first frame`);
        continue;
      }
      // Only the poster fields and the thumb made from the poster. A video
      // row's width/height describe the clip, and a poster result carries none.
      const update = supabase.from('post_media').update({
        preview_storage_path: preview.previewStoragePath,
        preview_thumbhash: preview.previewThumbhash,
        preview_generated_at: new Date().toISOString(),
        thumb_storage_path: preview.thumbStoragePath ?? null,
      }).eq('id', row.id);
      if (!await recordOrQueue(supabase, update.select('id'), uploaded, [preview.previewStoragePath, preview.thumbStoragePath])) {
        posts.failed += 1;
        log(`post_media ${row.id}: gone before its new poster was recorded`);
        continue;
      }
      posts.regenerated += 1;
      log(`post_media ${row.id}: ${row.preview_storage_path} -> ${preview.previewStoragePath}`);
    } catch (error) {
      // The row may still name its old poster; the new one it never recorded.
      await queueUnrecordedShowcaseMedia(supabase, uploaded.filter((path) => path !== row.preview_storage_path));
      posts.failed += 1;
      log(`post_media ${row.id}: failed: ${summarizeMediaToolError(error, 'Poster regeneration failed.')}`);
    }
  }

  if (posts.regenerated > 0) {
    // Feed pages cache the preview URLs they were built from. The tag lives in
    // the Next server, so from the CLI script this throws and the cache simply
    // expires on its own schedule; inside the server it invalidates at once.
    // A regenerated poster has a new path, and the old one's public copy is
    // pruned at once (`prune_post_media_public_copies`): the feeds are drawn
    // again at once so no cached card points at it.
    try {
      invalidateShowcaseFeedAndRefreshEveryPage({ mediaRemoved: true });
    } catch (error) {
      log(`feed cache not invalidated from here (${summarizeMediaToolError(error, 'no Next request context')}); it expires on its own`);
    }
  }

  return { generations, posts };
}
