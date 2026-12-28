import type { SupabaseClient } from '@supabase/supabase-js';
import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import { copyEach } from '@/lib/copy-each';

import {
  isRecipeFileInput,
  isRecipeFileSource,
  passesOnRecipeFile,
  RECIPE_FILE_SOURCE_KIND,
  recipeFileCopyOf,
} from '@/lib/generation-input-origin';
import { RECIPE_IMPORT_FOLDER, recipeCopyOfSource } from '@/lib/recipe-file-paths';
import { withholdUnreadableRecipeFileInputs } from '@/lib/recipe-copy-access';
import {
  isValidElementHandle,
  normalizeSubmittedElementDescriptors,
  type ImageElementDescriptor,
} from '@/lib/image-elements';
import { markMediaUploadIntentsConsumed } from '@/lib/media-upload-intents';
// One rule with both composers: whether a creation gives its recipe anything (#677's re-reviews).
import {
  creationMayShareRecipe,
  type CreationStateLike,
} from '../../ugc-mobile/lib/creation-recipe/creation-recipe';
import { buildMediaProxyUrl, isMediaBucket } from '@/lib/media-urls';
import {
  downloadAllowlistedRemoteMedia,
  isAllowlistedRemoteMediaUrl,
  openAllowlistedRemoteMedia,
} from '@/lib/remote-media-security';
import {
  klingSubjectDescriptors,
  motionInputDescriptors,
  normalizeRemixMediaAssetDescriptor,
  type RemixMediaAssetDescriptor,
  type RemixResolvedSubject,
} from '@/lib/remix-source';
import {
  createSeedanceAssetMetadata,
  readSeedanceAssetCollections,
  readSeedanceAssetMetadata,
  type SeedanceAssetCollections,
  type SeedanceAssetMetadata,
} from '@/lib/seedance-assets';
import {
  getCanonicalStoredMediaLocation,
  getUserOwnedStoredMediaLocation,
  isStorageObjectOwnedByUser,
} from '@/lib/storage-ownership';
import {
  abortNullableUploadByteConsumption,
  completeNullableUploadByteConsumption,
  isDefinitiveSupabaseMutationRejection,
  type UploadConsumptionClaim,
} from '@/lib/upload-byte-admission';
import {
  deleteReservedObjectAndConfirm,
  finalizeUploadForConsumption,
} from '@/lib/upload-finalization';

const GENERATION_INPUTS_BUCKET = 'generation_inputs';

export type GenerationInputMediaType = 'image' | 'video' | 'audio';

type GenerationInputMediaRole =
  | 'reference_image'
  | 'start_frame'
  | 'end_frame'
  | 'reference_video'
  | 'reference_audio'
  | 'character_image'
  | 'motion_reference_video'
  // One picture of a Kling O3 named subject. It has a role of its own because a
  // subject's pictures are one identity under one handle: read as reference
  // images, they would be restored as so many plain references of one name.
  | 'subject_image';

export interface GenerationInputMediaItem {
  id: string;
  generationId: string;
  mediaType: GenerationInputMediaType;
  role: GenerationInputMediaRole | string;
  label: string;
  url: string | null;
  storagePath: string | null;
  sourceGenerationId: string | null;
  sortOrder: number;
  metadata: Record<string, unknown>;
  /**
   * Whether "Include creation references" copies it into the creation's recipe
   * (`isRecipeCopyableInputRow`). Only the owner's library read marks it.
   */
  recipeCopyable?: boolean;
}

/**
 * Whether the server copies a saved input into its creation's recipe when the
 * creator asks: a row kept by the publisher or a guest linked to them, whose
 * file sits in that identity's own folder, and never a file of someone else's
 * recipe the run used through the publisher's unlock (`isRecipeFileInput`,
 * owner 2026-11-03), whose import sits in the publisher's own folder too.
 * `ownerIds` is the publisher's linked set (`resolveLinkedAccountIds`). The
 * copy reads nothing else, so the composers offer nothing else
 * (`recipeCopyable` on the owner's library read).
 *
 * The one recipe file that does go in came through the recipe the run remixed
 * (remix plan, phase 1b; owner, 2026-11-05: a remix's recipe holds what its run
 * used): its copy sits in `passOnFolder`, that recipe's copies' folder
 * (`loadRecipePassOnFolders`, `passesOnRecipeFile`). Whether its holder may
 * still read it is asked apart, where the copy is planned and offered.
 */
export function isRecipeCopyableInputRow(
  row: Pick<GenerationInputMediaRow, 'user_id' | 'storage_path' | 'metadata'>,
  ownerIds: readonly string[],
  passOnFolder?: string | null,
): boolean {
  if (!ownerIds.includes(row.user_id) || !getUserOwnedStoredMediaLocation(row.storage_path, row.user_id)) {
    return false;
  }
  const input = { metadata: row.metadata, storagePath: row.storage_path };
  const ids = new Set(ownerIds);
  return !isRecipeFileInput(input, ids) || passesOnRecipeFile(input, ids, passOnFolder);
}

/**
 * Whether anything of a creation, its exact prompt or its saved inputs, may go
 * into its post's recipe: the rule both composers read too
 * (`creationMayShareRecipe`, `ugc-mobile/lib/creation-recipe/`), by the two
 * marks an operator's removal and its creator's archive write, never by
 * `is_public` (an NSFW cover writes that as well, deliberately not gated). A
 * creation only not published yet (a private post, a first publish) has
 * neither mark: its recipe is a draft no one else reads until the post is
 * public, and the creation goes public with it.
 */
export function creationMaySharePostInputs(generation: CreationStateLike | null | undefined): boolean {
  return creationMayShareRecipe(generation);
}

export interface PersistGenerationInputCandidate {
  mediaType: GenerationInputMediaType;
  role: GenerationInputMediaRole;
  label?: string | null;
  sourceUrl?: string | null;
  sourceStoragePath?: string | null;
  sourceGenerationId?: string | null;
  sortOrder?: number;
  metadata?: Record<string, unknown> | null;
}

export interface GenerationInputMediaRow {
  id: string;
  generation_id: string;
  user_id: string;
  media_type: GenerationInputMediaType;
  role: string;
  label: string | null;
  storage_path: string;
  source_generation_id: string | null;
  sort_order: number | null;
  metadata: Record<string, unknown> | null;
}

interface LegacyGenerationReference {
  id: string;
  user_id: string | null;
  is_public: boolean | null;
  output_url: string | null;
  showcase_asset_path?: string | null;
}

/**
 * What a run's settings say about its inputs: each shape a start has recorded
 * them in (the catalog path's `inputs` slots among them), with the paths they
 * were staged under in the creator's folders, and the prompt compiled to name
 * them. Only the owner's remix is given these (owner, 2026-10-29): anyone
 * else, a remix of shared inputs or of a bought recipe included, restores the
 * inputs from the bundle's `inputs` instead, and of `seedanceAssets` is given
 * only the ids of the assets prepared from those, by `preparedSeedanceAssetIdsFor`.
 */
const INPUT_MEDIA_WORKFLOW_KEYS = new Set([
  'elements',
  'startFrame',
  'endFrame',
  'referenceImageUrls',
  'referenceVideoUrls',
  'referenceAudioUrls',
  'referenceVideoHandles',
  'referenceAudioHandles',
  'klingVideoElements',
  'klingSubjects',
  'seedanceAssets',
  'characterImage',
  'referenceVideo',
  'compiledPrompt',
  'promptMode',
  'inputs',
]);

/**
 * Where settling kept each picture of a run that made several (or of any
 * grok-imagine-image run), in the creator's folder. Only the owner's own views
 * read them, from the row, so no remix is given them.
 */
const OUTPUT_LIST_WORKFLOW_KEYS = new Set([
  'outputs',
  'primaryOutputIndex',
]);

const STORAGE_BUCKETS = new Set([
  'uploads',
  'generated_images',
  'generated_videos',
  'generated_audio',
  'generation_inputs',
]);
const SIGNED_UPLOAD_BUCKETS = new Set([
  'uploads',
  'generated_images',
  'generated_videos',
  'generated_audio',
]);

function normalizeLabel(value: string | null | undefined, fallback: string): string {
  const trimmed = value?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : fallback;
}

function sanitizePathSegment(value: string): string {
  const sanitized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return sanitized || 'input';
}

function inferExtension(source: string | null | undefined, contentType: string | null | undefined, mediaType: GenerationInputMediaType): string {
  const normalizedContentType = contentType?.toLowerCase() ?? '';
  if (normalizedContentType.includes('png')) return 'png';
  if (normalizedContentType.includes('jpeg') || normalizedContentType.includes('jpg')) return 'jpg';
  if (normalizedContentType.includes('webp')) return 'webp';
  if (normalizedContentType.includes('gif')) return 'gif';
  // MPEG-4 audio keeps the name its players and readers know it by, not a video's .mp4.
  if (normalizedContentType === 'audio/mp4') return 'm4a';
  if (normalizedContentType.includes('mp4')) return 'mp4';
  if (normalizedContentType.includes('quicktime')) return 'mov';
  if (normalizedContentType.includes('webm')) return 'webm';
  if (normalizedContentType.includes('mpeg') || normalizedContentType.includes('mp3')) return 'mp3';
  if (normalizedContentType.includes('wav') || normalizedContentType.includes('wave')) return 'wav';
  if (normalizedContentType.includes('ogg')) return 'ogg';
  if (normalizedContentType.includes('flac')) return 'flac';

  const rawSource = source ?? '';
  try {
    const pathname = rawSource.startsWith('http') ? new URL(rawSource).pathname : rawSource;
    const candidate = pathname.split('?')[0]?.split('.').pop()?.toLowerCase();
    if (candidate && /^[a-z0-9]{2,5}$/.test(candidate)) {
      return candidate;
    }
  } catch {
    // Fall through to media defaults.
  }

  if (mediaType === 'image') return 'jpg';
  if (mediaType === 'audio') return 'mp3';
  return 'mp4';
}

function normalizeStoragePath(
  value: string | null | undefined,
  ownerUserId?: string,
): { bucket: string; filePath: string } | null {
  if (!value) {
    return null;
  }
  return getCanonicalStoredMediaLocation(value, {
    allowedBuckets: STORAGE_BUCKETS,
    ownerUserId,
  });
}

function isFetchableUrl(value: string | null | undefined): value is string {
  return typeof value === 'string' && /^https?:\/\//i.test(value.trim());
}

function positiveSeconds(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null;
}

/**
 * One name for a media source however it is written. A stored object is signed
 * again each time it is read, so two links to it differ; its bucket and path
 * do not.
 */
function mediaSourceKey(source: string): string {
  const location = normalizeStoragePath(source);
  return location ? `${location.bucket}/${location.filePath}` : source.trim();
}

function inferCandidateContentType(
  sourceName: string | null | undefined,
  mediaType: GenerationInputMediaType,
) {
  const extension = sourceName?.split('?')[0]?.split('.').pop()?.toLowerCase();
  if (extension === 'png') return 'image/png';
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'gif') return 'image/gif';
  if (extension === 'mov') return 'video/quicktime';
  if (extension === 'webm') return mediaType === 'audio' ? 'audio/webm' : 'video/webm';
  if (extension === 'mp4' || extension === 'm4v') return mediaType === 'audio' ? 'audio/mp4' : 'video/mp4';
  // An iPhone Voice Memo; it was kept as audio/mpeg, an .mp3 holding MPEG-4 audio.
  if (extension === 'm4a') return 'audio/mp4';
  if (extension === 'aac') return 'audio/aac';
  if (extension === 'mp3') return 'audio/mpeg';
  if (extension === 'wav') return 'audio/wav';
  if (extension === 'ogg') return 'audio/ogg';
  if (mediaType === 'image') return 'image/jpeg';
  if (mediaType === 'audio') return 'audio/mpeg';
  return 'video/mp4';
}

async function loadCandidateMedia(
  supabase: SupabaseClient,
  candidate: PersistGenerationInputCandidate,
  userId: string,
  downloadRemoteMedia?: typeof downloadAllowlistedRemoteMedia,
): Promise<{
  body: Blob | ReadableStream<Uint8Array>;
  contentType: string;
  sourceName: string | null;
  consumptionClaim: UploadConsumptionClaim | null;
} | null> {
  let storageLocation = normalizeStoragePath(candidate.sourceStoragePath, userId);

  // A remixed reference's storagePath still names the original creator's
  // object, but its resolved sourceUrl is the caller-owned copy imported at
  // dispatch time. Recognise that copy so the durable snapshot downloads from
  // storage instead of failing the remote-host allowlist below. Restricted to
  // generation_inputs: the other buckets carry upload-consumption bookkeeping
  // that must keep keying off an explicitly submitted storage path.
  if (!storageLocation) {
    const sourceUrlLocation = normalizeStoragePath(candidate.sourceUrl, userId);
    if (sourceUrlLocation && sourceUrlLocation.bucket === GENERATION_INPUTS_BUCKET) {
      storageLocation = sourceUrlLocation;
    }
  }

  if (storageLocation && isStorageObjectOwnedByUser(storageLocation.filePath, userId)) {
    let consumptionClaim: UploadConsumptionClaim | null = null;
    try {
      if (SIGNED_UPLOAD_BUCKETS.has(storageLocation.bucket)) {
        const finalization = await finalizeUploadForConsumption(supabase, {
          bucket: storageLocation.bucket,
          storagePath: storageLocation.filePath,
          userId,
          disposition: storageLocation.bucket === 'uploads' ? 'draft' : 'preserve',
        });
        if (!finalization.ok) return null;
        consumptionClaim = finalization.consumptionClaim;
      }
      const builder = supabase.storage
        .from(storageLocation.bucket)
        .download(storageLocation.filePath);
      const streamBuilder = builder as typeof builder & {
        asStream?: () => PromiseLike<{
          data: ReadableStream<Uint8Array> | null;
          error: { message?: string } | null;
        }>;
      };

      if (typeof streamBuilder.asStream === 'function') {
        const { data, error } = await streamBuilder.asStream();
        if (!error && data) {
          return {
            body: data,
            contentType: inferCandidateContentType(storageLocation.filePath, candidate.mediaType),
            sourceName: storageLocation.filePath,
            consumptionClaim,
          };
        }
      } else {
        const { data, error } = await builder;

        if (!error && data) {
          return {
            body: data,
            contentType: data.type || inferCandidateContentType(storageLocation.filePath, candidate.mediaType),
            sourceName: storageLocation.filePath,
            consumptionClaim,
          };
        }
      }
    } catch (error) {
      logBackendWarning('failed_to_download_generation_input_from_storage_falling_back_to_url', { error: error });
    }
    await abortNullableUploadByteConsumption(supabase, consumptionClaim);
  }

  if (!isFetchableUrl(candidate.sourceUrl)) {
    return null;
  }

  if (downloadRemoteMedia) {
    const downloaded = await downloadRemoteMedia({
      url: candidate.sourceUrl,
      kind: candidate.mediaType,
    });
    return {
      body: downloaded.blob,
      contentType: downloaded.blob.type || inferCandidateContentType(downloaded.sourceName, candidate.mediaType),
      sourceName: downloaded.sourceName,
      consumptionClaim: null,
    };
  }

  const media = await openAllowlistedRemoteMedia({
    url: candidate.sourceUrl,
    kind: candidate.mediaType,
  });
  return {
    body: media.body,
    contentType: media.contentType,
    sourceName: media.sourceName,
    consumptionClaim: null,
  };
}

/** The folders a run start imports another account's media into, which no kept input is stored in. */
const IMPORT_FOLDERS = new Set(['remix-imports', RECIPE_IMPORT_FOLDER]);

/**
 * The candidates that are a file of someone else's recipe (`isRecipeFileInput`), which their rows are
 * marked as, each with the copy it stands for where one is on record (`recipeFile`, which a later use
 * of the input is checked against the unlock by, `reuseRecipeFile`): one the start imported through
 * the caller's unlock, whose source names the recipe file or its import, and one made from a kept
 * input of the caller's own that is marked, as a run made again from a creation of theirs is (its
 * source is that run's own copy, which reads as the caller's upload). A read of those rows that fails
 * marks none of them: the path alone decides then (2026-11-03 re-review), since a mark is for good and
 * a creator's own inputs would then read as empty slots to everyone who remixes them.
 */
async function findRecipeFileCandidates(
  supabase: SupabaseClient,
  userId: string,
  candidates: readonly PersistGenerationInputCandidate[],
): Promise<Map<PersistGenerationInputCandidate, string | null>> {
  const own = new Set([userId]);
  const marked = new Map<PersistGenerationInputCandidate, string | null>();
  const fromKeptInputs = new Map<string, PersistGenerationInputCandidate[]>();
  for (const candidate of candidates) {
    const sources = [candidate.sourceStoragePath, candidate.sourceUrl];
    if (sources.some((source) => isRecipeFileSource(source, own))) {
      // The copy the start imported, as the link it resolved names it, whose bytes are the ones kept
      // (`loadCandidateMedia`), before any path the request named beside it: a request naming another
      // copy its caller can read would record that copy over these bytes, which pass-on and the copy's
      // reads trust (2026-11-06 review).
      marked.set(candidate, recipeCopyOfSource(candidate.sourceUrl, own)
        ?? recipeFileCopyOf({ metadata: { sourceStoragePath: candidate.sourceStoragePath, sourceUrl: candidate.sourceUrl } }, own));
      continue;
    }
    for (const source of sources) {
      const location = normalizeStoragePath(source, userId);
      if (location?.bucket !== GENERATION_INPUTS_BUCKET || IMPORT_FOLDERS.has(location.filePath.split('/')[1] ?? '')) continue;
      const key = `${location.bucket}/${location.filePath}`;
      fromKeptInputs.set(key, [...(fromKeptInputs.get(key) ?? []), candidate]);
    }
  }
  if (fromKeptInputs.size === 0) return marked;

  const { data, error } = await supabase
    .from('generation_input_media')
    .select('storage_path, metadata')
    .eq('user_id', userId)
    .in('storage_path', [...fromKeptInputs.keys()]);
  if (error) {
    logBackendError('failed_to_read_kept_inputs_for_recipe_file_mark', { error });
    return marked;
  }
  for (const row of (data ?? []) as Array<{ storage_path: string; metadata: Record<string, unknown> | null }>) {
    if (!isRecipeFileInput({ metadata: row.metadata }, own)) continue;
    const copy = recipeFileCopyOf({ metadata: row.metadata }, own);
    fromKeptInputs.get(row.storage_path)?.forEach((candidate) => marked.set(candidate, copy));
  }
  return marked;
}

/**
 * How many of a run's inputs are kept at once. The start answers only when all are, and one takes about
 * 0.6 seconds for a picture and 0.9 for a clip (production, 2026-12-28): one after another, HappyWan's 70
 * took most of a minute of the two the app waits for a start.
 */
export const GENERATION_INPUTS_AT_ONCE = 6;

/**
 * The candidates in lists that can be kept side by side, each in its own order. Those of one stored
 * file share a list: keeping one leases the upload, and a second lease beside it is refused.
 */
function candidatesByStoredFile(
  candidates: readonly PersistGenerationInputCandidate[],
  userId: string,
): Array<Array<readonly [number, PersistGenerationInputCandidate]>> {
  const lists = new Map<string, Array<readonly [number, PersistGenerationInputCandidate]>>();
  candidates.forEach((candidate, index) => {
    // However its path is written.
    const stored = normalizeStoragePath(candidate.sourceStoragePath, userId);
    const key = stored ? `${stored.bucket}/${stored.filePath}` : candidate.sourceUrl ?? String(index);
    lists.set(key, [...(lists.get(key) ?? []), [index, candidate]]);
  });
  return [...lists.values()];
}

export async function persistGenerationInputMedia(params: {
  supabase: SupabaseClient;
  generationId: string | null | undefined;
  userId: string;
  candidates: PersistGenerationInputCandidate[];
  downloadRemoteMedia?: typeof downloadAllowlistedRemoteMedia;
}) {
  const { supabase, generationId, userId } = params;
  const candidates = params.candidates.filter(
    (candidate) => candidate.sourceStoragePath || isFetchableUrl(candidate.sourceUrl)
  );

  if (!generationId || candidates.length === 0) {
    return;
  }
  const recipeFiles = await findRecipeFileCandidates(supabase, userId, candidates);

  // Each failure below is logged where it happens, which says nothing about
  // the generation as a whole. These add up to whether its recipe was kept.
  let kept = 0;
  const notKept = new Map<number, string>();
  const keep = async (index: number, candidate: PersistGenerationInputCandidate) => {
    let consumptionClaim: UploadConsumptionClaim | null = null;
    let createdInputPath: string | null = null;
    let durableInputPersisted = false;
    let durableMutationOutcomeUnknown = false;
    try {
      const sourceStorageLocation = normalizeStoragePath(candidate.sourceStoragePath, userId);
      const downloaded = await loadCandidateMedia(
        supabase,
        candidate,
        userId,
        params.downloadRemoteMedia,
      );
      if (!downloaded) {
        notKept.set(index, candidate.role);
        return;
      }
      consumptionClaim = downloaded.consumptionClaim;

      const sortOrder = candidate.sortOrder ?? index;
      const extension = inferExtension(
        candidate.sourceStoragePath ?? candidate.sourceUrl,
        downloaded.contentType,
        candidate.mediaType
      );
      const roleSegment = sanitizePathSegment(candidate.role);
      const filePath = `${userId}/${generationId}/${String(sortOrder).padStart(2, '0')}-${roleSegment}.${extension}`;

      const { error: uploadError } = await supabase.storage
        .from(GENERATION_INPUTS_BUCKET)
        .upload(filePath, downloaded.body, {
          contentType: downloaded.contentType || undefined,
          // A retry must not overwrite bytes already referenced by an earlier
          // generation_input_media row. This also makes catch-path cleanup safe:
          // after a successful upload this invocation created the object.
          upsert: false,
        });

      if (uploadError) {
        throw uploadError;
      }
      createdInputPath = filePath;

      const storagePath = `${GENERATION_INPUTS_BUCKET}/${filePath}`;
      const metadata = {
        ...(candidate.metadata ?? {}),
        sourceStoragePath: candidate.sourceStoragePath ?? null,
        sourceUrl: candidate.sourceUrl ?? null,
        // Never handed on (`isRecipeFileInput`): set here from the sources the start resolved, never asked of a client.
        ...(recipeFiles.has(candidate)
          ? { sourceKind: RECIPE_FILE_SOURCE_KIND, ...(recipeFiles.get(candidate) ? { recipeFile: recipeFiles.get(candidate) } : {}) }
          : {}),
      };

      durableMutationOutcomeUnknown = true;
      const insertResult = await supabase
        .from('generation_input_media')
        .insert({
          generation_id: generationId,
          user_id: userId,
          media_type: candidate.mediaType,
          role: candidate.role,
          label: normalizeLabel(candidate.label, getDefaultInputLabel(candidate.role, sortOrder)),
          storage_path: storagePath,
          source_generation_id: candidate.sourceGenerationId ?? null,
          sort_order: sortOrder,
          metadata,
        });

      if (insertResult.error) {
        durableMutationOutcomeUnknown = !isDefinitiveSupabaseMutationRejection(insertResult);
        throw insertResult.error;
      }
      durableMutationOutcomeUnknown = false;
      durableInputPersisted = true;
      kept += 1;

      const completed = await completeNullableUploadByteConsumption(supabase, {
        claim: consumptionClaim,
        disposition: consumptionClaim?.disposition
          ?? (sourceStorageLocation?.bucket === 'uploads' ? 'draft' : 'preserve'),
      });
      if (!completed.ok) throw new Error(completed.error);

      // The bytes now live in generation_inputs, but the staging object stays:
      // an unchanged picker selection can be submitted again, and the second
      // run re-sends this same path. Recording the claim lets the reclaim sweep
      // collect it once it is past the window, which is what stopped every
      // generation input from leaving a permanent duplicate behind.
      if (sourceStorageLocation?.bucket === 'uploads') {
        await markMediaUploadIntentsConsumed(supabase, {
          storagePaths: [sourceStorageLocation.filePath],
          userId,
          consumedBy: 'generation_input',
          storageCleared: false,
        });
      }

    } catch (error) {
      if (!durableInputPersisted && !durableMutationOutcomeUnknown) {
        await abortNullableUploadByteConsumption(supabase, consumptionClaim);
        if (createdInputPath) {
          await deleteReservedObjectAndConfirm(
            supabase,
            GENERATION_INPUTS_BUCKET,
            createdInputPath,
          );
        }
      }
      logBackendError('failed_to_persist_generation_input_media', { error: error });
      if (!durableInputPersisted) notKept.set(index, candidate.role);
    }
  };
  await copyEach(candidatesByStoredFile(candidates, userId), GENERATION_INPUTS_AT_ONCE, async (sameFile) => {
    for (const [index, candidate] of sameFile) await keep(index, candidate);
  });

  if (notKept.size > 0) {
    logBackendWarning('generation_input_media_capture_incomplete', {
      generationId,
      expected: candidates.length,
      kept,
      // In the inputs' order, whichever finished first.
      notKeptRoles: [...notKept].sort(([a], [b]) => a - b).map(([, role]) => role).join(','),
    });
  }
}

function getDefaultInputLabel(role: string, index: number): string {
  if (role === 'start_frame') return 'Start frame';
  if (role === 'end_frame') return 'End frame';
  if (role === 'reference_video') return 'Reference video';
  if (role === 'reference_audio') return 'Reference audio';
  if (role === 'character_image') return 'Character image';
  if (role === 'motion_reference_video') return 'Motion reference video';
  if (role === 'subject_image') return 'Subject image';
  return `Reference image ${index + 1}`;
}

interface PreparedGenerationInputMediaRow {
  row: GenerationInputMediaRow;
  location: { bucket: string; filePath: string } | null;
  trustedStoragePath: string | null;
}

function getStorageObjectKey(bucket: string, filePath: string): string {
  return `${bucket}\u0000${filePath}`;
}

function prepareGenerationInputMediaRow(
  row: GenerationInputMediaRow,
  reportOwnershipFailure: boolean,
): PreparedGenerationInputMediaRow {
  const location = normalizeStoragePath(row.storage_path, row.user_id);
  if (!location) {
    return {
      row,
      location: null,
      trustedStoragePath: isAllowlistedRemoteMediaUrl(row.storage_path) ? row.storage_path : null,
    };
  }

  if (!isStorageObjectOwnedByUser(location.filePath, row.user_id)) {
    if (reportOwnershipFailure) {
      logBackendError('refused_to_sign_generation_input_outside_owner_prefix', { message: `Refused to sign generation input outside owner prefix: ${row.storage_path}` });
    }
    return { row, location, trustedStoragePath: null };
  }

  return { row, location, trustedStoragePath: row.storage_path };
}

async function signPreparedGenerationInputMedia(
  supabase: SupabaseClient,
  preparedRows: PreparedGenerationInputMediaRow[],
): Promise<Map<string, string>> {
  const pathsByBucket = new Map<string, Set<string>>();

  for (const prepared of preparedRows) {
    if (!prepared.location || !prepared.trustedStoragePath) {
      continue;
    }

    const paths = pathsByBucket.get(prepared.location.bucket) ?? new Set<string>();
    paths.add(prepared.location.filePath);
    pathsByBucket.set(prepared.location.bucket, paths);
  }

  const signedUrls = new Map<string, string>();
  await Promise.all(Array.from(pathsByBucket, async ([bucket, pathSet]) => {
    const paths = Array.from(pathSet);

    try {
      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrls(paths, 3600);

      if (error || !data) {
        logBackendError('failed_to_batch_sign_generation_inputs_in', { message: `Failed to batch-sign generation inputs in ${bucket}:`, error: error });
        return;
      }

      data.forEach((result, index) => {
        const filePath = result.path ?? paths[index];
        if (!filePath || result.error || !result.signedUrl) {
          logBackendError('failed_to_sign_generation_input', { message: `Failed to sign generation input ${bucket}/${filePath ?? 'unknown'}:`, error: result.error, });
          return;
        }

        signedUrls.set(getStorageObjectKey(bucket, filePath), result.signedUrl);
      });
    } catch (error) {
      logBackendError('failed_to_batch_sign_generation_inputs_in', { message: `Failed to batch-sign generation inputs in ${bucket}:`, error: error });
    }
  }));

  return signedUrls;
}

function mapInputMediaRow(
  row: GenerationInputMediaRow,
  url: string | null,
  storagePath: string | null,
): GenerationInputMediaItem {
  return {
    id: row.id,
    generationId: row.generation_id,
    mediaType: row.media_type,
    role: row.role,
    label: normalizeLabel(row.label, getDefaultInputLabel(row.role, row.sort_order ?? 0)),
    url,
    storagePath,
    sourceGenerationId: row.source_generation_id,
    sortOrder: row.sort_order ?? 0,
    metadata: row.metadata ?? {},
  };
}

/** The columns of a saved input row, as every read of them selects them. */
export const GENERATION_INPUT_MEDIA_COLUMNS =
  'id, generation_id, user_id, media_type, role, label, storage_path, source_generation_id, sort_order, metadata';

/**
 * Saved input rows read some other way than `loadGenerationInputMediaMap`
 * (embedded in a post's read), as the items it makes of them without links:
 * each file trusted by the same rule, in the same order.
 */
export function mapGenerationInputMediaRowsWithoutUrls(
  rows: readonly GenerationInputMediaRow[],
): GenerationInputMediaItem[] {
  // The read's `order('sort_order')`, which puts a row with none last.
  const sortOrder = (row: GenerationInputMediaRow) => row.sort_order ?? Number.MAX_SAFE_INTEGER;
  return [...rows]
    .sort((first, second) => sortOrder(first) - sortOrder(second))
    .map((row) => mapInputMediaRow(row, null, prepareGenerationInputMediaRow(row, false).trustedStoragePath));
}

export async function loadGenerationInputMediaMap(params: {
  supabase: SupabaseClient;
  generationIds: string[];
  urlMode: 'proxy' | 'signed' | 'none';
  /**
   * Rethrow a read that failed rather than answer it as nothing kept: a caller
   * that would read "nothing kept" as leave to hand over the uploads the run's
   * settings name has to hear of it.
   */
  throwOnError?: boolean;
  /**
   * The publisher's linked set: each item says whether the recipe copy takes
   * it (`recipeCopyable`, `isRecipeCopyableInputRow`). Left out, no item says.
   */
  recipeCopyableFor?: readonly string[];
  /**
   * Each run's pass-on folder, by generation id (`loadRecipePassOnFolders`):
   * the files of the recipe it remixed that its recipe takes, while their
   * holder may still read them.
   */
  recipePassOnFolders?: ReadonlyMap<string, string>;
}): Promise<Map<string, GenerationInputMediaItem[]>> {
  const generationIds = Array.from(new Set(params.generationIds.filter(Boolean)));
  const inputMap = new Map<string, GenerationInputMediaItem[]>();

  if (generationIds.length === 0) {
    return inputMap;
  }

  try {
    const { data, error } = await params.supabase
      .from('generation_input_media')
      .select(GENERATION_INPUT_MEDIA_COLUMNS)
      .in('generation_id', generationIds)
      .order('sort_order', { ascending: true });

    if (error) {
      throw error;
    }

    const preparedRows = ((data ?? []) as GenerationInputMediaRow[]).map((row) =>
      prepareGenerationInputMediaRow(row, params.urlMode !== 'none')
    );
    const signedUrls = params.urlMode === 'signed'
      ? await signPreparedGenerationInputMedia(params.supabase, preparedRows)
      : new Map<string, string>();

    const items = preparedRows.map((prepared) => {
      const { row, location, trustedStoragePath } = prepared;
      let url: string | null = null;

      if (params.urlMode !== 'none' && trustedStoragePath) {
        if (!location) {
          url = trustedStoragePath;
        } else if (params.urlMode === 'proxy') {
          url = isMediaBucket(location.bucket)
            ? buildMediaProxyUrl(location.bucket, location.filePath)
            : null;
        } else {
          url = signedUrls.get(getStorageObjectKey(location.bucket, location.filePath)) ?? null;
        }
      }

      const item = mapInputMediaRow(row, url, trustedStoragePath);
      if (params.recipeCopyableFor) {
        item.recipeCopyable = isRecipeCopyableInputRow(row, params.recipeCopyableFor, params.recipePassOnFolders?.get(row.generation_id));
      }
      return item;
    });
    // A kept input made from a recipe file is linked only while its holder may still read that file
    // (owner, 2026-11-04): a refund, a retracted purchase, or the copy's creation removed or archived.
    // One its recipe would pass on is offered only while it is linked: the copy asks the same. One with
    // no link at all, its signing failed, was never asked about, so it is not offered either (#708's
    // max review); the holder check skips an input with no link.
    const withheld = params.urlMode === 'none'
      ? items
      : (await withholdUnreadableRecipeFileInputsByHolder(params.supabase, preparedRows.map(({ row }) => row.user_id), items))
        .map((item, index) => (item.recipeCopyable && item.url === null
          && (items[index]!.url !== null || isRecipeFileInput(item, new Set(params.recipeCopyableFor ?? [])))
          ? { ...item, recipeCopyable: false }
          : item));

    for (const item of withheld) {
      const nextItems = inputMap.get(item.generationId) ?? [];
      nextItems.push(item);
      inputMap.set(item.generationId, nextItems);
    }
  } catch (error) {
    logBackendError('failed_to_load_generation_input_media', { error: error });
    if (params.throwOnError) throw error;
  }

  return inputMap;
}

/** `withholdUnreadableRecipeFileInputs` for items of several holders, each the holder at its place. */
async function withholdUnreadableRecipeFileInputsByHolder(
  supabase: SupabaseClient,
  holders: readonly string[],
  items: GenerationInputMediaItem[],
): Promise<GenerationInputMediaItem[]> {
  const byHolder = new Map<string, number[]>();
  items.forEach((_item, index) => {
    const holder = holders[index];
    if (holder) byHolder.set(holder, [...(byHolder.get(holder) ?? []), index]);
  });
  const result = [...items];
  await Promise.all([...byHolder].map(async ([holderUserId, indexes]) => {
    const checked = await withholdUnreadableRecipeFileInputs({
      adminSupabase: supabase,
      holderUserId,
      items: indexes.map((index) => items[index]!),
    });
    checked.forEach((item, position) => { result[indexes[position]!] = item; });
  }));
  return result;
}

async function resolveLegacyStorageUrl(
  supabase: SupabaseClient,
  storagePath: string,
  ownerUserId: string | null,
): Promise<string | null> {
  const location = normalizeStoragePath(storagePath, ownerUserId ?? undefined);
  if (!location) {
    return isAllowlistedRemoteMediaUrl(storagePath) ? storagePath : null;
  }
  if (!ownerUserId || !isStorageObjectOwnedByUser(location.filePath, ownerUserId)) {
    logBackendError('refused_to_sign_legacy_generation_input_outside_owner_prefix', { message: `Refused to sign legacy generation input outside owner prefix: ${storagePath}` });
    return null;
  }

  const { data, error } = await supabase.storage
    .from(location.bucket)
    .createSignedUrl(location.filePath, 3600);

  if (error || !data?.signedUrl) {
    logBackendError('failed_to_sign_legacy_generation_input', { message: `Failed to sign legacy generation input ${storagePath}:`, error: error });
    return null;
  }

  return data.signedUrl;
}

async function resolveLegacySourceGenerationUrl(params: {
  supabase: SupabaseClient;
  sourceGenerationId: string;
  ownerUserId: string | null;
  cache: Map<string, Promise<LegacyGenerationReference | null>>;
}): Promise<string | null> {
  const { supabase, sourceGenerationId, ownerUserId, cache } = params;

  if (!cache.has(sourceGenerationId)) {
    cache.set(
      sourceGenerationId,
      (async () => {
        const { data, error } = await supabase
          .from('generations')
          .select('id, user_id, is_public, output_url, showcase_asset_path')
          .eq('id', sourceGenerationId)
          .maybeSingle();

          if (error) {
            logBackendError('failed_to_load_legacy_source_generation_input', { error: error });
            return null;
          }

          return data as LegacyGenerationReference | null;
      })()
    );
  }

  const sourceGeneration = await cache.get(sourceGenerationId)!;
  if (
    !sourceGeneration?.output_url ||
    (sourceGeneration.user_id !== ownerUserId && !sourceGeneration.is_public)
  ) {
    return null;
  }

  return resolveLegacyStorageUrl(supabase, sourceGeneration.output_url, sourceGeneration.user_id);
}

function createLegacyInputItem(params: {
  generationId: string;
  mediaType: GenerationInputMediaType;
  role: GenerationInputMediaRole;
  label: string;
  url: string | null;
  storagePath?: string | null;
  sourceGenerationId?: string | null;
  sortOrder: number;
  metadata?: Record<string, unknown>;
}): GenerationInputMediaItem {
  return {
    id: `legacy-${params.generationId}-${params.role}-${params.sortOrder}`,
    generationId: params.generationId,
    mediaType: params.mediaType,
    role: params.role,
    label: params.label,
    url: params.url,
    storagePath: params.storagePath ?? null,
    sourceGenerationId: params.sourceGenerationId ?? null,
    sortOrder: params.sortOrder,
    metadata: {
      legacy: true,
      ...(params.metadata ?? {}),
    },
  };
}

function getSeedanceAssets(value: unknown): SeedanceAssetCollections | null {
  if (!value || typeof value !== 'object') {
    return null;
  }

  return value as SeedanceAssetCollections;
}

function getSeedanceSourceUrl(asset: SeedanceAssetMetadata | undefined): string | null {
  return typeof asset?.sourceUrl === 'string' && asset.sourceUrl.trim() ? asset.sourceUrl : null;
}

/**
 * What is kept beside a subject picture: the subject it belongs to, and the
 * place of the subject in the run and of the picture in the subject, both
 * counted from 0. A remix puts the subjects back together from these.
 */
function subjectImageMetadata(
  subject: { handle: string; displayName: string },
  subjectIndex: number,
  imageIndex: number,
): Record<string, unknown> {
  return {
    handle: subject.handle,
    displayName: subject.displayName,
    provider: 'kling',
    subjectIndex,
    imageIndex,
  };
}

async function resolveDescriptorLegacyItem(params: {
  supabase: SupabaseClient;
  generationId: string;
  ownerUserId: string | null;
  descriptor: RemixMediaAssetDescriptor | null;
  mediaType: GenerationInputMediaType;
  role: GenerationInputMediaRole;
  fallbackLabel: string;
  sortOrder: number;
  sourceGenerationCache: Map<string, Promise<LegacyGenerationReference | null>>;
  urlMode: 'signed' | 'none';
}): Promise<GenerationInputMediaItem | null> {
  const { descriptor } = params;
  if (!descriptor) {
    return null;
  }

  let url: string | null = null;
  if (params.urlMode === 'signed' && descriptor.storagePath) {
    url = await resolveLegacyStorageUrl(params.supabase, descriptor.storagePath, params.ownerUserId);
  }
  if (params.urlMode === 'signed' && !url && descriptor.sourceGenerationId) {
    url = await resolveLegacySourceGenerationUrl({
      supabase: params.supabase,
      sourceGenerationId: descriptor.sourceGenerationId,
      ownerUserId: params.ownerUserId,
      cache: params.sourceGenerationCache,
    });
  }

  return createLegacyInputItem({
    generationId: params.generationId,
    mediaType: params.mediaType,
    role: params.role,
    label: normalizeLabel(descriptor.label, params.fallbackLabel),
    url,
    storagePath: descriptor.storagePath ?? null,
    sourceGenerationId: descriptor.sourceGenerationId ?? null,
    sortOrder: params.sortOrder,
  });
}

export async function buildLegacyGenerationInputMedia(params: {
  supabase: SupabaseClient;
  generationId: string;
  ownerUserId: string | null;
  category: string | null;
  workflowSettings: Record<string, unknown>;
  urlMode?: 'signed' | 'none';
}): Promise<GenerationInputMediaItem[]> {
  const items: GenerationInputMediaItem[] = [];
  const sourceGenerationCache = new Map<string, Promise<LegacyGenerationReference | null>>();
  const urlMode = params.urlMode ?? 'signed';
  let sortOrder = 0;

  const pushElement = async (element: ImageElementDescriptor, index: number) => {
    let url: string | null = null;
    if (urlMode === 'signed' && element.storagePath) {
      url = await resolveLegacyStorageUrl(params.supabase, element.storagePath, params.ownerUserId);
    }
    if (urlMode === 'signed' && !url && element.sourceGenerationId) {
      url = await resolveLegacySourceGenerationUrl({
        supabase: params.supabase,
        sourceGenerationId: element.sourceGenerationId,
        ownerUserId: params.ownerUserId,
        cache: sourceGenerationCache,
      });
    }

    items.push(createLegacyInputItem({
      generationId: params.generationId,
      mediaType: 'image',
      role: 'reference_image',
      label: normalizeLabel(element.displayName, `Reference image ${index + 1}`),
      url,
      storagePath: element.storagePath ?? null,
      sourceGenerationId: element.sourceGenerationId ?? null,
      sortOrder: sortOrder++,
      metadata: {
        id: element.id,
        displayName: element.displayName,
        handle: element.handle,
      },
    }));
  };

  for (const [index, element] of normalizeSubmittedElementDescriptors(params.workflowSettings.elements).entries()) {
    await pushElement(element, index);
  }

  const seedanceAssets = getSeedanceAssets(params.workflowSettings.seedanceAssets);
  for (const [index, asset] of (seedanceAssets?.images ?? []).entries()) {
    const sourceUrl = getSeedanceSourceUrl(asset);
    if (!sourceUrl || !isAllowlistedRemoteMediaUrl(sourceUrl) || items.some((item) => item.url === sourceUrl || item.metadata.sourceUrl === sourceUrl)) {
      continue;
    }

    items.push(createLegacyInputItem({
      generationId: params.generationId,
      mediaType: 'image',
      role: 'reference_image',
      label: `Image reference ${index + 1}`,
      url: urlMode === 'signed' ? sourceUrl : null,
      sortOrder: sortOrder++,
      metadata: { seedanceAsset: asset, sourceUrl },
    }));
  }

  const startFrame = await resolveDescriptorLegacyItem({
    supabase: params.supabase,
    generationId: params.generationId,
    ownerUserId: params.ownerUserId,
    descriptor: normalizeRemixMediaAssetDescriptor(params.workflowSettings.startFrame, 'image'),
    mediaType: 'image',
    role: 'start_frame',
    fallbackLabel: 'Start frame',
    sortOrder: sortOrder++,
    sourceGenerationCache,
    urlMode,
  });
  if (startFrame) items.push(startFrame);

  const endFrame = await resolveDescriptorLegacyItem({
    supabase: params.supabase,
    generationId: params.generationId,
    ownerUserId: params.ownerUserId,
    descriptor: normalizeRemixMediaAssetDescriptor(params.workflowSettings.endFrame, 'image'),
    mediaType: 'image',
    role: 'end_frame',
    fallbackLabel: 'End frame',
    sortOrder: sortOrder++,
    sourceGenerationCache,
    urlMode,
  });
  if (endFrame) items.push(endFrame);

  // A Kling O3 run's named subjects, one item per picture. A picture is signed
  // from the path it was staged under, which holds it to the owner's prefix.
  for (const [subjectIndex, subject] of klingSubjectDescriptors(params.workflowSettings).entries()) {
    for (const [imageIndex, image] of subject.images.entries()) {
      items.push(createLegacyInputItem({
        generationId: params.generationId,
        mediaType: 'image',
        role: 'subject_image',
        label: subject.displayName,
        url: urlMode === 'signed' && image.storagePath
          ? await resolveLegacyStorageUrl(params.supabase, image.storagePath, params.ownerUserId)
          : null,
        storagePath: image.storagePath,
        sortOrder: sortOrder++,
        metadata: subjectImageMetadata(subject, subjectIndex, imageIndex),
      }));
    }
  }

  const preparedSources = new Set<string>();
  // The @handle the run's prompt mentions each clip and track by, kept by the file's place in the run.
  const recordedHandle = (handles: unknown, index: number) => {
    const handle = mentionHandle(Array.isArray(handles) ? handles[index] : null);
    return handle ? { handle } : {};
  };
  const { referenceVideoHandles, referenceAudioHandles } = params.workflowSettings;

  for (const [index, asset] of (seedanceAssets?.videos ?? []).entries()) {
    const sourceUrl = getSeedanceSourceUrl(asset);
    if (!sourceUrl || !isAllowlistedRemoteMediaUrl(sourceUrl)) continue;
    preparedSources.add(mediaSourceKey(sourceUrl));
    items.push(createLegacyInputItem({
      generationId: params.generationId,
      mediaType: 'video',
      role: 'reference_video',
      label: `Video reference ${index + 1}`,
      url: urlMode === 'signed' ? sourceUrl : null,
      sortOrder: sortOrder++,
      metadata: { seedanceAsset: asset, sourceUrl, ...recordedHandle(referenceVideoHandles, index) },
    }));
  }

  for (const [index, asset] of (seedanceAssets?.audios ?? []).entries()) {
    const sourceUrl = getSeedanceSourceUrl(asset);
    if (!sourceUrl || !isAllowlistedRemoteMediaUrl(sourceUrl)) continue;
    preparedSources.add(mediaSourceKey(sourceUrl));
    items.push(createLegacyInputItem({
      generationId: params.generationId,
      mediaType: 'audio',
      role: 'reference_audio',
      label: `Audio reference ${index + 1}`,
      url: urlMode === 'signed' ? sourceUrl : null,
      sortOrder: sortOrder++,
      metadata: { seedanceAsset: asset, sourceUrl, ...recordedHandle(referenceAudioHandles, index) },
    }));
  }

  // A clip or track sent as a plain URL is recorded only as the link the
  // provider was given. A prepared asset is declared above from its own source,
  // and a provider handle names nothing that could have been kept.
  const pushPlainReferences = async (value: unknown, handles: unknown, mediaType: 'video' | 'audio') => {
    for (const [index, source] of (Array.isArray(value) ? value : []).entries()) {
      if (typeof source !== 'string' || preparedSources.has(mediaSourceKey(source))) continue;
      const location = normalizeStoragePath(source);
      const storagePath = location ? `${location.bucket}/${location.filePath}` : null;
      if (!storagePath && !isAllowlistedRemoteMediaUrl(source)) continue;

      // The recorded link to a stored object has long expired, so it is signed
      // again from its path, which also holds it to the owner's prefix.
      const url = urlMode !== 'signed'
        ? null
        : storagePath
          ? await resolveLegacyStorageUrl(params.supabase, storagePath, params.ownerUserId)
          : source;
      items.push(createLegacyInputItem({
        generationId: params.generationId,
        mediaType,
        role: mediaType === 'video' ? 'reference_video' : 'reference_audio',
        label: `${mediaType === 'video' ? 'Video' : 'Audio'} reference ${index + 1}`,
        url,
        storagePath,
        sortOrder: sortOrder++,
        metadata: { ...(storagePath ? {} : { sourceUrl: source }), ...recordedHandle(handles, index) },
      }));
    }
  };
  await pushPlainReferences(params.workflowSettings.referenceVideoUrls, referenceVideoHandles, 'video');
  await pushPlainReferences(params.workflowSettings.referenceAudioUrls, referenceAudioHandles, 'audio');

  // Legacy motion starts name these two inputs; the catalog path keeps them as slots.
  const motionInputs = motionInputDescriptors(params.workflowSettings);
  const characterImage = await resolveDescriptorLegacyItem({
    supabase: params.supabase,
    generationId: params.generationId,
    ownerUserId: params.ownerUserId,
    descriptor: motionInputs.characterImage,
    mediaType: 'image',
    role: 'character_image',
    fallbackLabel: 'Character image',
    sortOrder: sortOrder++,
    sourceGenerationCache,
    urlMode,
  });
  if (characterImage) items.push(characterImage);

  const referenceVideo = await resolveDescriptorLegacyItem({
    supabase: params.supabase,
    generationId: params.generationId,
    ownerUserId: params.ownerUserId,
    descriptor: motionInputs.referenceVideo,
    mediaType: 'video',
    role: 'motion_reference_video',
    fallbackLabel: 'Motion reference video',
    sortOrder: sortOrder++,
    sourceGenerationCache,
    urlMode,
  });
  if (referenceVideo) items.push(referenceVideo);

  // An older run's settings can name a run start's import of a recipe copy: linked, as a kept input
  // made from one is, only while its holder may still read the copy.
  return urlMode === 'signed' && params.ownerUserId
    ? withholdUnreadableRecipeFileInputs({ adminSupabase: params.supabase, holderUserId: params.ownerUserId, items })
    : items;
}

/**
 * Who a remix's settings are for: the owner (or a guest identity since linked
 * to them), or anyone else. A remix the run's inputs are handed to (a remix of
 * shared inputs or of a bought recipe) is given them beside the settings, with
 * the assets prepared from them (`preparedSeedanceAssetIdsFor`), never in them.
 */
export type RemixSettingsReader = 'owner' | 'without-inputs';

export function sanitizeWorkflowSettingsForRemix(
  workflowSettings: Record<string, unknown>,
  reader: RemixSettingsReader,
): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(workflowSettings)) {
    if (OUTPUT_LIST_WORKFLOW_KEYS.has(key)) continue;
    if (reader === 'owner' || !INPUT_MEDIA_WORKFLOW_KEYS.has(key)) {
      sanitized[key] = value;
    }
  }

  return sanitized;
}

/**
 * What a remix the run's inputs are handed to is given of the assets a Seedance 2 run prepared from
 * its references: the asset id, kind and state of each input it is handed (`restoredIds`). A remixer
 * cannot prepare an asset from the creator's copy, and a real person's picture runs only as a prepared
 * asset. The link each was prepared from, and the error and time of the last check, which can repeat
 * it, stay out: they name the creator's upload. An asset id runs the file it was prepared from
 * (2026-11-04 re-review), so an asset goes only with an input of the run's that the remix is handed:
 * none for an input it is not given (an empty slot), none prepared from an input that was never kept,
 * and none prepared from a recipe file, whoever's input recorded it. Each list keeps the handed ones in
 * the run's order, which is how both creators pair an asset with a restored reference, by its place
 * among them: the reference pictures (for a run from before the family took frames, which kept its
 * pictures as frames, the frames), clips and tracks. Null when no input handed on was prepared.
 */
export function preparedSeedanceAssetIdsFor(
  value: unknown,
  inputs: readonly GenerationInputMediaItem[],
  restoredIds: ReadonlySet<string>,
  /** The run's creator and the guests linked to them, whose own recipe files are their own uploads. */
  creatorIds: ReadonlySet<string>,
  /**
   * Restored inputs that take no asset of the creator's, each keeping its place with a null (#708's
   * max review): a restore pairs assets by position, so one left out moved every later asset onto
   * the wrong input. A recipe file restored from the recipe's copy is one.
   */
  withoutAssetIds: ReadonlySet<string> = new Set(),
): ReturnType<typeof readSeedanceAssetCollections> {
  const collections = readSeedanceAssetCollections(value);
  if (!collections) return null;
  const ordered = [...inputs].sort((left, right) => left.sortOrder - right.sortOrder);
  const ofRole = (mediaType: GenerationInputMediaType, role: string) => ordered.filter((item) => item.mediaType === mediaType && item.role === role);
  const pictures = ofRole('image', 'reference_image');
  const frames = [...ofRole('image', 'start_frame').slice(0, 1), ...ofRole('image', 'end_frame').slice(0, 1)];
  // Each asset goes with the input it was prepared from, never by its place (2026-11-03 re-review): one
  // input kept without an asset moved every asset after it onto the wrong input, a held-back one's
  // among them. An asset prepared from a recipe file goes with none: a run records it under the link
  // its caller sent (the unified start's `preparedSeedanceAssets`), the copy's own for a buyer's run,
  // and under an import's where an older start sent one (2026-11-04 re-review).
  const assetOf = (item: GenerationInputMediaItem, assets: Array<SeedanceAssetMetadata | null>) => {
    const recorded = readSeedanceAssetMetadata(item.metadata?.seedanceAsset)?.assetId ?? null;
    const sources = new Set([item.metadata?.sourceStoragePath, item.metadata?.sourceUrl]
      .filter((source): source is string => typeof source === 'string' && Boolean(source.trim()))
      .map(mediaSourceKey));
    const asset = assets.find((candidate) => candidate && !isRecipeFileSource(candidate.sourceUrl, creatorIds) && (
      (recorded !== null && candidate.assetId === recorded)
      || (Boolean(candidate.sourceUrl) && sources.has(mediaSourceKey(candidate.sourceUrl!)))
    ));
    return asset ? createSeedanceAssetMetadata({ assetId: asset.assetId, assetType: asset.assetType, status: asset.status }) : null;
  };
  const restored = (items: GenerationInputMediaItem[], assets: Array<SeedanceAssetMetadata | null>) => (
    items.flatMap((item) => (restoredIds.has(item.id) ? [withoutAssetIds.has(item.id) ? null : assetOf(item, assets)] : []))
  );
  const subset = {
    images: restored(pictures.length > 0 ? pictures : frames, collections.images),
    videos: restored(ofRole('video', 'reference_video'), collections.videos),
    audios: restored(ofRole('audio', 'reference_audio'), collections.audios),
  };
  return [...subset.images, ...subset.videos, ...subset.audios].some(Boolean) ? subset : null;
}

/**
 * Of a kept row's metadata, what restoring it reads. The rest is the
 * creator's: where the upload was staged and the link the run read it from
 * (`persistGenerationInputMedia`), and the id their client gave the element,
 * which older app builds made out of the staged path.
 */
const REMIXER_INPUT_METADATA_KEYS = ['displayName', 'handle', 'durationSeconds'] as const;

/**
 * A kept input as a remix by anyone but the owner is given it: the copy, under
 * the row's own id, with only the metadata a restore reads. Never the creation
 * the input came from (`sourceGenerationId`): it is another creation of the
 * creator's, which they may have shared by link, and a run started from its id
 * is counted on that post (`source-generation.ts`), so the id is told by that
 * post's link alone (PR 1020's re-review). The remixer's run reads the copy by
 * its path and needs no more. An input with no copy (a run from before inputs
 * were kept) has only that id to be read by: the remix source tells it only
 * while its creation is public (`remix-source-server.ts`).
 */
export function toRemixerInputMedia(item: GenerationInputMediaItem): GenerationInputMediaItem {
  const metadata: Record<string, unknown> = {};
  for (const key of REMIXER_INPUT_METADATA_KEYS) {
    if (item.metadata && key in item.metadata) metadata[key] = item.metadata[key];
  }
  return { ...item, sourceGenerationId: item.storagePath ? null : item.sourceGenerationId, metadata };
}

export function toRemixImageElement(item: GenerationInputMediaItem, index: number): ImageElementDescriptor & { url: string | null } {
  const metadata = item.metadata ?? {};
  const handle = typeof metadata.handle === 'string' && metadata.handle.trim()
    ? metadata.handle
    : `@reference_${index + 1}`;
  const displayName = normalizeLabel(
    typeof metadata.displayName === 'string' ? metadata.displayName : item.label,
    `Reference image ${index + 1}`
  );

  return {
    id: typeof metadata.id === 'string' && metadata.id ? metadata.id : item.id,
    displayName,
    handle,
    storagePath: item.storagePath,
    sourceGenerationId: item.sourceGenerationId,
    url: item.url,
  };
}

/**
 * The media types a generation used more of than it kept.
 *
 * Keeping a generation's inputs fails one item at a time, so its durable rows
 * can fall short of what its recipe used. Counted per media type rather than
 * per role, since the catalog path and the legacy readers do not always name
 * the same input the same way. Only inputs that could have been kept count:
 * ones with a stored copy, a source generation, or a source URL.
 */
export function findUncapturedInputMediaTypes(
  declared: GenerationInputMediaItem[],
  kept: GenerationInputMediaItem[],
): { mediaType: GenerationInputMediaType; missing: number }[] {
  const countByType = (items: GenerationInputMediaItem[]) => {
    const counts = new Map<GenerationInputMediaType, number>();
    for (const item of items) counts.set(item.mediaType, (counts.get(item.mediaType) ?? 0) + 1);
    return counts;
  };
  const keepable = declared.filter((item) => (
    item.storagePath
    || item.sourceGenerationId
    || (typeof item.metadata?.sourceUrl === 'string' && item.metadata.sourceUrl)
  ));
  const keptCounts = countByType(kept);
  return [...countByType(keepable)].flatMap(([mediaType, declaredCount]) => {
    const missing = declaredCount - (keptCounts.get(mediaType) ?? 0);
    return missing > 0 ? [{ mediaType, missing }] : [];
  });
}

/**
 * The place each of a run's plain reference clips had among the clips the run was sent, counted
 * from 0, by the item's id. A remix is not always handed every clip (one can never have been kept,
 * be held back, or have no copy in the recipe), and the ones it is handed close up, so a clip's
 * place in the answer is not its place in the run, which a prompt that names "Video 1" goes by
 * (2026-12-22 re-review). `items` are the run's inputs as read, before anything is held back or cut
 * down: matching one to the run's own list reads where it came from, and their order is read only
 * where none can be matched. An item that nothing places is left out, never guessed.
 */
export function referenceVideoRunPlaces(
  items: readonly GenerationInputMediaItem[],
  workflowSettings: Record<string, unknown>,
): Map<string, number> {
  const clips = items
    .filter((item) => item.mediaType === 'video' && item.role === 'reference_video')
    .sort((left, right) => left.sortOrder - right.sortOrder);
  const places = new Map<string, number>();
  const inOrder = () => clips.forEach((clip, place) => places.set(clip.id, place));

  // The video start records the link each clip was sent by (for a workflow step's prepared clip, its
  // asset's id), and a kept row records what it was read from: that says which clip a row is. The
  // rows' order does not, even where every clip was kept: a workflow's Seedance step keeps the clips
  // its asset list links to first and the others after them (`collectSeedanceAssetCandidates`).
  // Two of the same file take their places in order.
  if (Array.isArray(workflowSettings.referenceVideoUrls)) {
    const sent = workflowSettings.referenceVideoUrls.map((url) => (typeof url === 'string' ? mediaSourceKey(url) : null));
    const taken = new Set<number>();
    for (const clip of clips) {
      const sources = new Set([
        clip.metadata?.sourceUrl,
        clip.metadata?.sourceStoragePath,
        clip.storagePath,
        readSeedanceAssetMetadata(clip.metadata?.seedanceAsset)?.assetId,
      ].filter((source): source is string => typeof source === 'string' && Boolean(source.trim())).map(mediaSourceKey));
      const place = sent.findIndex((source, index) => source !== null && sources.has(source) && !taken.has(index));
      if (place < 0) continue;
      taken.add(place);
      places.set(clip.id, place);
    }
    // No row names a clip the run was sent (a finished Seedance 2.5 preview's rows name the
    // preview's copies): their order is then all there is, and only where every clip was kept.
    if (places.size === 0 && sent.length === clips.length) inOrder();
    return places;
  }

  // The catalog path records its inputs as a list, and a kept row's order is its index in it
  // (`buildCatalogInputMediaCandidates`).
  if (Array.isArray(workflowSettings.inputs)) {
    const isClip = (input: unknown) => (input as { kind?: unknown } | null)?.kind === 'video';
    const inputs: unknown[] = workflowSettings.inputs;
    if (inputs.filter(isClip).length === clips.length) {
      inOrder();
      return places;
    }
    for (const clip of clips) {
      if (isClip(inputs[clip.sortOrder])) places.set(clip.id, inputs.slice(0, clip.sortOrder).filter(isClip).length);
    }
  }
  return places;
}

/** A handle a prompt can mention, or null for anything else. */
export function mentionHandle(value: unknown): string | null {
  return typeof value === 'string' && isValidElementHandle(value) ? value : null;
}

export function toRemixAssetDescriptor(
  item: GenerationInputMediaItem,
): RemixMediaAssetDescriptor & { url: string | null; durationSeconds?: number; handle?: string } {
  // A model that prices or caps a run by its reference seconds will not quote a
  // clip of unknown length, so a restored clip says how long it is when known.
  const durationSeconds = positiveSeconds(item.metadata?.durationSeconds);
  // A prompt mentions a clip or a track by its handle, and taking one away leaves
  // the others theirs, so a handle rebuilt from a file's name can miss the prompt:
  // the kept one goes with the file. A picture's goes with its element or its subject.
  const handle = item.mediaType === 'image' ? null : mentionHandle(item.metadata?.handle);
  return {
    kind: item.mediaType,
    label: item.label,
    storagePath: item.storagePath,
    sourceGenerationId: item.sourceGenerationId,
    url: item.url,
    ...(durationSeconds === null ? {} : { durationSeconds }),
    ...(handle === null ? {} : { handle }),
  };
}

/**
 * The Kling O3 named subjects among a run's inputs, as a remix restores them:
 * one per handle, in the order the run used them, each with its pictures in
 * order. `items` come in the order the run kept them.
 */
export function toRemixSubjects(items: GenerationInputMediaItem[]): RemixResolvedSubject[] {
  const subjects: RemixResolvedSubject[] = [];

  for (const item of items) {
    if (item.mediaType !== 'image' || item.role !== 'subject_image') continue;
    const metadata = item.metadata ?? {};
    const handle = typeof metadata.handle === 'string' ? metadata.handle : '';
    if (!isValidElementHandle(handle)) continue;

    const image = toRemixAssetDescriptor(item);
    const subject = subjects.find((candidate) => candidate.handle === handle);
    if (subject) {
      subject.images.push(image);
    } else {
      subjects.push({
        handle,
        displayName: normalizeLabel(
          typeof metadata.displayName === 'string' ? metadata.displayName : item.label,
          handle.slice(1)
        ),
        images: [image],
      });
    }
  }

  return subjects;
}

export function collectImageInputCandidates(params: {
  resolvedImageUrls: string[];
  elements: ImageElementDescriptor[];
}): PersistGenerationInputCandidate[] {
  return params.resolvedImageUrls.map((sourceUrl, index) => {
    const element = params.elements[index];
    return {
      mediaType: 'image',
      role: 'reference_image',
      label: element?.displayName ?? `Reference image ${index + 1}`,
      sourceUrl,
      sourceStoragePath: element?.storagePath ?? null,
      sourceGenerationId: element?.sourceGenerationId ?? null,
      sortOrder: index,
      metadata: element
        ? {
            id: element.id,
            displayName: element.displayName,
            handle: element.handle,
          }
        : null,
    };
  });
}

/**
 * The pictures of a Kling O3 run's named subjects, as inputs to keep.
 *
 * A subject goes to the provider as two to four pictures under one handle, and
 * the prompt mentions it by that handle. Each picture is kept with the handle
 * and the name of its subject, so a remix of the run can restore the subjects
 * the prompt was written with.
 *
 * `imageUrls` is what the provider was given for each of `images`, in order.
 */
export function collectSubjectImageCandidates(params: {
  subjects: Array<{
    handle: string;
    displayName: string;
    images: Array<{ url: string; storagePath?: string | null }>;
    imageUrls: string[];
  }>;
}): PersistGenerationInputCandidate[] {
  return params.subjects.flatMap((subject, subjectIndex) => (
    subject.images.map((image, imageIndex) => ({
      mediaType: 'image',
      role: 'subject_image',
      label: subject.displayName,
      sourceUrl: subject.imageUrls[imageIndex] ?? null,
      // As for frames: with no staged path given, the picture as submitted names
      // the caller's own object when it is a storage path or storage URL.
      sourceStoragePath: image.storagePath ?? image.url,
      sourceGenerationId: null,
      metadata: subjectImageMetadata(subject, subjectIndex, imageIndex),
    } satisfies PersistGenerationInputCandidate))
  ));
}

export function collectSeedanceAssetCandidates(params: {
  assets: SeedanceAssetCollections | null | undefined;
  offset?: number;
}): PersistGenerationInputCandidate[] {
  const offset = params.offset ?? 0;
  const candidates: PersistGenerationInputCandidate[] = [];
  let sortOrder = offset;

  for (const [index, asset] of (params.assets?.videos ?? []).entries()) {
    candidates.push({
      mediaType: 'video',
      role: 'reference_video',
      label: `Video reference ${index + 1}`,
      sourceUrl: getSeedanceSourceUrl(asset),
      sortOrder: sortOrder++,
      metadata: { seedanceAsset: asset },
    });
  }

  for (const [index, asset] of (params.assets?.audios ?? []).entries()) {
    candidates.push({
      mediaType: 'audio',
      role: 'reference_audio',
      label: `Audio reference ${index + 1}`,
      sourceUrl: getSeedanceSourceUrl(asset),
      sortOrder: sortOrder++,
      metadata: { seedanceAsset: asset },
    });
  }

  return candidates;
}

/**
 * What a caller knows about a reference clip or track it sends as a plain URL. `handle` is the
 * @handle the run's prompt mentions it by.
 */
export type ReferenceMediaDescriptor = RemixMediaAssetDescriptor & {
  durationSeconds?: number | null;
  handle?: string | null;
};

/**
 * The reference clips or tracks a video run sends as plain URLs, as inputs to
 * keep.
 *
 * `sources` are the references as submitted and `resolvedUrls` what the
 * provider was given for each, in the same order. `descriptors` says what the
 * caller knows about each one, again in order. Two kinds of reference keep
 * nothing here: a provider asset handle, which names no media, and a source
 * that `alreadyKept` holds, which is how the prepared-asset flow names a clip
 * a second time.
 */
export function collectReferenceMediaCandidates(params: {
  mediaType: 'video' | 'audio';
  sources: string[];
  resolvedUrls: string[];
  descriptors?: (ReferenceMediaDescriptor | null)[];
  alreadyKept?: PersistGenerationInputCandidate[];
}): PersistGenerationInputCandidate[] {
  const keptSources = new Set(
    (params.alreadyKept ?? [])
      .map((candidate) => candidate.sourceUrl)
      .filter(isFetchableUrl)
      .map(mediaSourceKey),
  );

  return params.resolvedUrls.flatMap((sourceUrl, index) => {
    const source = params.sources[index];
    if (!source || !isFetchableUrl(sourceUrl) || keptSources.has(mediaSourceKey(source))) return [];
    const descriptor = normalizeRemixMediaAssetDescriptor(params.descriptors?.[index], params.mediaType);
    const durationSeconds = descriptor ? positiveSeconds(params.descriptors?.[index]?.durationSeconds) : null;
    const handle = descriptor ? mentionHandle(params.descriptors?.[index]?.handle) : null;
    // Kept for the remix that restores this file: see toRemixAssetDescriptor.
    const metadata = {
      ...(durationSeconds === null ? {} : { durationSeconds }),
      ...(handle === null ? {} : { handle }),
    };

    return [{
      mediaType: params.mediaType,
      role: params.mediaType === 'video' ? 'reference_video' : 'reference_audio',
      label: descriptor?.label ?? `${params.mediaType === 'video' ? 'Video' : 'Audio'} reference ${index + 1}`,
      sourceUrl,
      // As for frames: with no staged path given, the reference as submitted
      // names the caller's own object when it is a storage path or storage URL.
      sourceStoragePath: descriptor?.storagePath ?? source,
      sourceGenerationId: descriptor?.sourceGenerationId ?? null,
      ...(Object.keys(metadata).length === 0 ? {} : { metadata }),
    } satisfies PersistGenerationInputCandidate];
  });
}
