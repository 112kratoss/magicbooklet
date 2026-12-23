import { MULTI_CREATION_RECIPE_STAYS_FREE } from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import { PROJECT_CODES, PROJECT_REFUSALS } from '../../ugc-mobile/lib/post-project-policy/post-project-policy';
import {
  loadPostCreationPrompts,
  loadProjectItems,
  postHasCreationItems,
  refuseOwnPostOverPostsOfSeveral,
  refuseShowingPostOfSeveral,
} from '@/lib/post-creation-items';
import { checkPostContent, hidePostRatedAboutMinors, postNeedsCover, POST_CONTENT_REFUSED_MESSAGE } from '@/lib/post-content-moderation';
import { postMediaStorageBucket, removePostMediaObjects } from '@/lib/post-media-storage';
import 'server-only';
import { secureNsfwPostMedia } from '@/lib/nsfw-media-security';
import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import { readIsOwnOrLinkedAccountId } from '@/lib/account-identity';

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  BackendRateLimitError,
  POST_MUTATION_RATE_LIMIT,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import {
  TEMPLATE_RESULT_RECIPE_ERROR,
  getPostResourceBundleLengthError,
  isPostResourceBundleAccessMode,
  normalizePostResourceAttachments,
  normalizePostResourceItems,
  stripDerivedGenerationReferenceItems,
  validatePostResourceBundleInput,
  type PostResourceBundleInput,
  type PostResourceItem,
} from '@/lib/post-resource-bundles';
import { DESCRIPTION_MAX_LENGTH } from '@/lib/post-description-limit';
import {
  applyCopiedGenerationReferences,
  copyPlannedGenerationReferences,
  GENERATION_REFERENCES_NOT_COPIED_ERROR,
  getMarketplaceQualityErrorForPostBundle,
  LEFT_OUT_GENERATION_REFERENCES_ERROR,
  planGenerationReferenceCopies,
  prepareCreationRecipeBundle,
  readAddedRecipeItems,
  readLeftOutGenerationReferenceIds,
  readProjectSaveRefusal,
  savePostProjectAtomically,
  updatePostWithResourceBundleAtomically,
  type CopiedGenerationReferences,
} from '@/lib/post-resource-bundles-server';
import { creationMaySharePostInputs } from '@/lib/generation-input-media';
import { isOwnerPostTitleFallback } from '@/lib/owner-post-title-fallback';
import { createPostDeletedRefusal } from '@/lib/post-lifecycle-service';
import { PostSourceToolsWriteError, replacePostSourceTools } from '@/lib/post-source-tools-server';
import { BODY_MAX_LENGTH, TITLE_MAX_LENGTH, isMissingPostResourceBundlesSchemaError } from '@/lib/posts-server';
import {
  getMediaKindFromContentType,
  MAX_POST_MEDIA_ITEMS,
  replacePostMediaItems,
  type PostMediaPersistInput,
} from '@/lib/post-media';
import {
  getConfirmedRemovedPaths,
  markMediaUploadIntentsConsumed,
} from '@/lib/media-upload-intents';
import { createPostMediaPreview } from '@/lib/post-media-preview';
import { ensureDurableGenerationMedia } from '@/lib/durable-generation-media';
import {
  createGenerationShowcaseDerivative,
  ensureGenerationPostCoverMedia,
  generationCoverMediaKind,
  normalizeGenerationShowcaseCategory,
  removeGenerationShowcaseDerivative,
  type GenerationShowcaseCategory,
} from '@/lib/generation-post-media';
import { excludePurchasedProofMediaPaths } from '@/lib/purchased-proof-media';
import {
  formatUploadByteLimit,
  getMaxUploadBytesForContentType,
} from '@/lib/temporary-media-upload-sign';
import { type PostMediaRenditionStatus } from '@/lib/post-media-rendition';
import { defaultPostMediaKey, normalizePostMediaKey } from '@/lib/post-media-key';
import { POST_VIDEO_DURATION_LIMIT_MESSAGE, POST_VIDEO_MAX_DURATION_SECONDS } from '@/lib/post-video-limits';
import {
  getMarketplaceRefusalFields,
  getRecipeTitleRefusalBody,
  isCreatorProfileCheckError,
  isDatabaseRecipeTitleRefusal,
} from '@/lib/marketplace-trust';
import { recipeKeepsPromptPrivate, titleForRecipePost, type CreationTitleSource } from '@/lib/creation-post-title';
import { classifyPostPageChange, editChangesFeedText, isPostListed, postPageStateOfRow, type PostPageChange } from '@/lib/public-page-change';
import {
  invalidateShowcaseFeedAndRefreshPostPages,
  invalidateShowcaseFeedCache,
} from '@/lib/showcase-feed-cache';
import { isPresetResultGeneration, type PresetRunLink } from '@/lib/preset-result';
import { isTemplateResultGeneration, type TemplateRunLink } from '@/lib/template-result';
import { listSourceToolsCatalog } from '@/lib/source-tools-server';
import {
  getPublicUgcRecipeTextFields,
  getPublicUgcSafetyViolation,
  PUBLIC_UGC_SAFETY_ERROR,
} from '@/lib/public-ugc-safety';
import {
  normalizeSourceToolInputWithCatalog,
  normalizeSourceToolSelectionsWithCatalog,
  validateSourceToolSelections,
} from '@/lib/source-tools';
import {
  isShowcaseItemCategory,
  type RawShowcaseSourceKind,
  type ShowcaseVisibility,
} from '@/lib/showcase';
import { finalizeUploadForConsumption } from '@/lib/upload-finalization';
import {
  abortNullableUploadByteConsumption,
  completeUploadByteConsumptions,
  DefinitiveSupabaseMutationRejection,
  type UploadConsumptionClaim,
} from '@/lib/upload-byte-admission';
import {
  parseCanonicalStorageLocation,
  parseCanonicalStorageObjectPath,
} from '@/lib/storage-ownership';
import { storedMediaOwnerId } from '@/lib/generation-input-origin';
import { getRemixRecipeTermsRefusalBody } from '@/lib/remix-recipe-terms';
import { notifyPostedRemix } from '@/lib/completed-remix-notification';
import { sendDeferrableNotification, type RunAfterResponse } from '@/lib/deferrable-notification';
import { wakeMediaPreviewRepair, wakeMediaRepairForNewVideoCover } from '@/lib/media-repair-wake';
import { removeQueuedPostMediaPublicCopies, syncPostMediaPublicCopies } from '@/lib/post-media-public-copies';
import { isCreationReferenceCopyPath, isRemixRecipeMode } from '../../ugc-mobile/lib/creation-recipe/creation-recipe';

const POST_RESOURCE_FILES_BUCKET = 'post_resource_files';

const UPLOADS_BUCKET = 'uploads';

export function getCanonicalPostMediaStoragePath(
  value: string | null | undefined,
  postId: string,
): string | null {
  if (!value) {
    return null;
  }

  const canonicalPath = parseCanonicalStorageObjectPath(value, { minimumSegments: 3 });
  return (canonicalPath?.startsWith(`posts/${postId}/`) || canonicalPath?.startsWith(`private-posts/${postId}/`)) ? canonicalPath : null;
}

function canonicalizeExistingPostMediaPath(
  value: string | null | undefined,
  postId: string,
): string | null {
  const canonicalPath = getCanonicalPostMediaStoragePath(value, postId);
  if (value != null && !canonicalPath) {
    throw new Error('Existing post media has an invalid storage path.');
  }
  return canonicalPath;
}

/**
 * Raised when the bytes actually received exceed the limit for their media
 * kind. Distinct from the generic media failure so the caller gets a 400 it can
 * act on rather than a 500 that reads like an outage.
 */
class PostMediaTooLargeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PostMediaTooLargeError';
  }
}

type MutablePostRow = {
  id: string;
  user_id: string;
  generation_id: string | null;
  /** The creation whose delete unlinked the post; the database writes it. */
  deleted_generation_id?: string | null;
  /** The remix terms of the post's creation, kept on the post after the creation is deleted (20261105123244). */
  remix_recipe_mode?: string | null;
  visibility: ShowcaseVisibility;
  title: string | null;
  description: string | null;
  prompt: string | null;
  body: string | null;
  category: string;
  post_format: 'text' | 'media' | 'mixed';
  source_tool: string | null;
  source_tool_slug: string | null;
  source_kind: RawShowcaseSourceKind;
  archived_at: string | null;
  tombstoned_at?: string | null;
  showcase_asset_path: string | null;
  output_url: string | null;
  review_status: 'visible' | 'flagged' | 'hidden' | null;
  is_nsfw?: boolean;
  /** Read so an edit can tell whether it changed the card's remix button (`editChangesFeedText`). */
  remixes_allowed?: boolean | null;
  is_project?: boolean | null;
};

type BundleStatusRow = {
  id?: string;
  access_mode: 'none' | 'free' | 'paid';
  status: 'draft' | 'published';
  sales_count?: number | null;
  free_unlock_count?: number | null;
  /** Set once the creator removed the recipe while people had it: it is no longer the post's recipe. */
  retired_at?: string | null;
  summary?: string | null;
  preview_text?: string | null;
  prompt_text?: string | null;
  notes_markdown?: string | null;
  workflow_share_url?: string | null;
  workflow_snapshot?: unknown;
  attachments?: unknown;
  allow_remix?: boolean | null;
  price_usd_cents?: number | null;
  resource_items?: unknown;
  resource_sections?: unknown;
};

type ExistingPostMediaRow = {
  id: string;
  media_key?: string | null;
  storage_path: string | null;
  preview_storage_path?: string | null;
  display_storage_path?: string | null;
  preview_thumbhash?: string | null;
  preview_status?: 'pending' | 'processing' | 'ready' | 'failed';
  preview_attempt_count?: number;
  preview_error?: string | null;
  preview_generated_at?: string | null;
  rendition_storage_path?: string | null;
  rendition_status?: PostMediaRenditionStatus;
  rendition_attempt_count?: number;
  rendition_error?: string | null;
  rendition_generated_at?: string | null;
  rendition_bytes?: number | null;
  teaser_storage_path?: string | null;
  teaser_bytes?: number | null;
  teaser_generated_at?: string | null;
  teaser_error?: string | null;
  external_url: string | null;
  media_kind: 'image' | 'video';
  content_type: string | null;
  original_name: string | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  sort_order: number;
};

type SubmittedEditMediaItem =
  | { source: 'existing'; row: ExistingPostMediaRow; mediaKey: string }
  | {
      source: 'uploaded';
      mediaKey: string;
      filePath: string;
      temporaryStoragePath: string;
      originalName: string;
      contentType: string;
      mediaKind: 'image' | 'video';
      /** Client-reported seed; the rendition sweep's probe overwrites it. */
      durationSeconds?: number | null;
    };

export type PostUpdateRequestBody = {
  isNsfw?: unknown;
  title?: unknown;
  description?: unknown;
  body?: unknown;
  visibility?: unknown;
  category?: unknown;
  sourceTool?: unknown;
  sourceToolSlug?: unknown;
  sourceTools?: unknown;
  mediaItems?: unknown;
  resourceBundle?: unknown;
  /** True copies the creation's saved inputs into the recipe sent, as its publish does. */
  includeGenerationReferences?: unknown;
  /** Saved inputs the creator took out of the recipe with its remove buttons (remix plan, phase 2). */
  leaveOutGenerationReferenceIds?: unknown;
  /** The post's "Allow remixes" (owner, 2026-11-05): written only when sent. */
  allowRemixes?: unknown;
};

/** What a post's creation gives its recipe: its exact prompt, and whether it may share its saved inputs. */
type CreationRecipeSource = {
  prompt: string | null;
  archived_at: string | null;
  moderation_removed_at: string | null;
};

export type PostUpdateDependencies = {
  getMarketplaceQualityErrorForPostBundle?: typeof getMarketplaceQualityErrorForPostBundle;
  /** Whether a post that stays out of private is sexual, and so kept mature (`post-content-moderation`). */
  checkPostContent?: typeof checkPostContent;
  /** Which of the creation's saved inputs join the recipe, before any byte moves. */
  planGenerationReferenceCopies?: typeof planGenerationReferenceCopies;
  /** Their files, copied once every check has passed, right before the write. */
  copyPlannedGenerationReferences?: typeof copyPlannedGenerationReferences;
  /** The post's creation as its recipe reads it: its prompt, and whether it was removed or archived. */
  loadCreationRecipeSource?: typeof loadCreationRecipeSource;
  savePostProjectAtomically?: typeof savePostProjectAtomically;
  updatePostWithResourceBundleAtomically?: typeof updatePostWithResourceBundleAtomically;
  replacePostSourceTools?: typeof replacePostSourceTools;
  replacePostMediaItems?: typeof replacePostMediaItems;
  createPostMediaPreview?: typeof createPostMediaPreview;
  listSourceToolsCatalog?: typeof listSourceToolsCatalog;
  createGenerationShowcaseDerivative?: typeof createGenerationShowcaseDerivative;
  ensureGenerationPostCoverMedia?: typeof ensureGenerationPostCoverMedia;
  /** Starts the media repair sweep early for a new video row (`media-repair-wake.ts`). */
  wakeMediaPreviewRepair?: () => Promise<unknown>;
  removeGenerationShowcaseDerivative?: typeof removeGenerationShowcaseDerivative;
  ensureDurableGenerationMedia?: typeof ensureDurableGenerationMedia;
  loadGenerationTitleSource?: typeof loadGenerationTitleSource;
  isTemplateLinkedGeneration?: typeof isTemplateLinkedGeneration;
  /** Tells the creator of the post a remix credits, once the remix goes public (owner, 2026-11-05). */
  notifyPostedRemix?: typeof notifyPostedRemix;
  syncPostMediaPublicCopies?: typeof syncPostMediaPublicCopies;
  removeQueuedPostMediaPublicCopies?: typeof removeQueuedPostMediaPublicCopies;
};

type ResolvedPostUpdateDependencies = Required<PostUpdateDependencies>;

export type PostUpdateRouteResult =
  | {
      ok: true;
      body: {
        success: true;
        postId: string;
        visibility: ShowcaseVisibility;
        showcasePath: string | null;
        ownerPath: string;
        resourceBundlePath: string;
        resourceBundleStatus: 'draft' | 'published' | null;
        /**
         * The post's media rows after the save, in order. A media save gives
         * every row a new id, so an editor that stays open needs these for its
         * next save. Absent only when they could not be read back.
         */
        mediaItems?: Array<{ id: string; mediaKey: string }>;
        /**
         * The items the server put into the creation's recipe beside those it
         * was sent: the exact prompt where the recipe had no prompt item, and
         * the saved inputs it was asked for. An editor adopts them into its
         * own. Present when a creation's recipe was saved.
         */
        recipeItemsAdded?: PostResourceItem[];
        /** Saved inputs asked for that are not in the recipe: a copy failed, or the creation shares none. */
        referencesNotCopied?: number;
      };
    }
  | {
      ok: false;
      status: 400 | 404 | 409 | 500;
      body: {
        error: string;
        field?: string;
        code?: string;
        actionHref?: string;
        actionLabel?: string;
      };
    }
  | {
      ok: false;
      status: 429;
      rateLimitError: BackendRateLimitError;
      body: {
        error: string;
        code: 'RATE_LIMITED';
        retryAfterSeconds: number;
        limit: number;
        resetAt: string;
      };
    };

function resolveDependencies(dependencies: PostUpdateDependencies | undefined): ResolvedPostUpdateDependencies {
  return {
    getMarketplaceQualityErrorForPostBundle:
      dependencies?.getMarketplaceQualityErrorForPostBundle ?? getMarketplaceQualityErrorForPostBundle,
    checkPostContent: dependencies?.checkPostContent ?? checkPostContent,
    planGenerationReferenceCopies: dependencies?.planGenerationReferenceCopies ?? planGenerationReferenceCopies,
    copyPlannedGenerationReferences: dependencies?.copyPlannedGenerationReferences ?? copyPlannedGenerationReferences,
    loadCreationRecipeSource: dependencies?.loadCreationRecipeSource ?? loadCreationRecipeSource,
    savePostProjectAtomically: dependencies?.savePostProjectAtomically ?? savePostProjectAtomically,
    updatePostWithResourceBundleAtomically:
      dependencies?.updatePostWithResourceBundleAtomically ?? updatePostWithResourceBundleAtomically,
    replacePostSourceTools: dependencies?.replacePostSourceTools ?? replacePostSourceTools,
    replacePostMediaItems: dependencies?.replacePostMediaItems ?? replacePostMediaItems,
    createPostMediaPreview: dependencies?.createPostMediaPreview ?? createPostMediaPreview,
    listSourceToolsCatalog: dependencies?.listSourceToolsCatalog ?? listSourceToolsCatalog,
    createGenerationShowcaseDerivative:
      dependencies?.createGenerationShowcaseDerivative ?? createGenerationShowcaseDerivative,
    ensureGenerationPostCoverMedia:
      dependencies?.ensureGenerationPostCoverMedia ?? ensureGenerationPostCoverMedia,
    wakeMediaPreviewRepair: dependencies?.wakeMediaPreviewRepair ?? wakeMediaPreviewRepair,
    removeGenerationShowcaseDerivative:
      dependencies?.removeGenerationShowcaseDerivative ?? removeGenerationShowcaseDerivative,
    ensureDurableGenerationMedia: dependencies?.ensureDurableGenerationMedia ?? ensureDurableGenerationMedia,
    loadGenerationTitleSource: dependencies?.loadGenerationTitleSource ?? loadGenerationTitleSource,
    isTemplateLinkedGeneration: dependencies?.isTemplateLinkedGeneration ?? isTemplateLinkedGeneration,
    notifyPostedRemix: dependencies?.notifyPostedRemix ?? notifyPostedRemix,
    syncPostMediaPublicCopies: dependencies?.syncPostMediaPublicCopies ?? syncPostMediaPublicCopies,
    removeQueuedPostMediaPublicCopies:
      dependencies?.removeQueuedPostMediaPublicCopies ?? removeQueuedPostMediaPublicCopies,
  };
}

function sanitizeFileStem(fileName: string): string {
  const stem = path.basename(fileName, path.extname(fileName)).toLowerCase();
  const sanitized = stem.replace(/[^a-z0-9-_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return sanitized || 'upload';
}

function inferExtension(fileName: string, mimeType: string): string {
  const extension = path.extname(fileName).replace('.', '').toLowerCase();
  if (extension) {
    return extension;
  }

  return mimeType.startsWith('video/') ? 'mp4' : 'jpg';
}

/**
 * Whether people have the recipe whose row this is, paid or free, or had it:
 * a recipe removed while people had it is retired, and its row keeps their
 * count (a later save of a recipe on the post takes the same row up again).
 */
function recipeHasHolders(bundle: Pick<BundleStatusRow, 'sales_count' | 'free_unlock_count'> | null): boolean {
  return Boolean(bundle) && ((bundle?.sales_count ?? 0) + (bundle?.free_unlock_count ?? 0)) > 0;
}

function normalizeText(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizeBody(value: unknown): string | null {
  return typeof value === 'string' && value.replace(/\r\n/g, '\n').trim()
    ? value.replace(/\r\n/g, '\n').trim()
    : null;
}

// Unlisted is "Anyone with the link" (owner, 2026-12-02, undoing product
// decision 12 of 2026-10-17): asked for, it is stored, and a post that holds it
// keeps it through a save that names no visibility.
function normalizeVisibility(value: unknown): ShowcaseVisibility | null {
  return value === 'public' || value === 'private' || value === 'unlisted' ? value : null;
}

function resourceBundleUsesMediaScope(value: unknown): boolean {
  if (!value || typeof value !== 'object') {
    return false;
  }

  const resources = (value as { resources?: unknown }).resources;
  if (!resources || typeof resources !== 'object') {
    return false;
  }

  const typedResources = resources as { items?: unknown; sections?: unknown };
  return [typedResources.items, typedResources.sections].some((entries) => (
    Array.isArray(entries)
    && entries.some((entry) => (
      Boolean(entry && typeof entry === 'object' && (entry as { scope?: { kind?: unknown } }).scope?.kind === 'media')
    ))
  ));
}

function collectScopedMediaKeys(...values: unknown[]): Set<string> {
  const mediaKeys = new Set<string>();
  for (const value of values) {
    if (!Array.isArray(value)) {
      continue;
    }
    for (const entry of value) {
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      const scope = (entry as { scope?: unknown }).scope;
      if (!scope || typeof scope !== 'object' || (scope as { kind?: unknown }).kind !== 'media') {
        continue;
      }
      const rawMediaKeys = (scope as { mediaKeys?: unknown }).mediaKeys;
      if (!Array.isArray(rawMediaKeys)) {
        continue;
      }
      for (const rawMediaKey of rawMediaKeys) {
        const mediaKey = normalizePostMediaKey(rawMediaKey);
        if (mediaKey) {
          mediaKeys.add(mediaKey);
        }
      }
    }
  }
  return mediaKeys;
}

/**
 * The recipe a save sends, by its shape alone. Its content is validated with
 * whatever the server adds to it (`prepareCreationRecipeBundle`): a recipe of a
 * creation's saved inputs alone is sent with no item of its own.
 */
function parseBundleInput(
  value: unknown,
): { bundle: PostResourceBundleInput | null; error: string | null } {
  if (value == null) {
    return {
      bundle: null,
      error: null,
    };
  }

  if (typeof value !== 'object') {
    return {
      bundle: null,
      error: 'Invalid unlock payload.',
    };
  }

  const bundle = value as PostResourceBundleInput;
  if (!isPostResourceBundleAccessMode(bundle.accessMode)) {
    return {
      bundle: null,
      error: 'Choose whether the unlock should be free or paid.',
    };
  }

  return {
    bundle,
    error: null,
  };
}

// `mediaItems` reaches here only as a restatement of the stored media.
const GENERATION_DERIVED_FIELDS = ['category', 'sourceTool', 'sourceToolSlug', 'sourceTools', 'mediaItems'] as const;

function withoutProjectContents(body: PostUpdateRequestBody): PostUpdateRequestBody {
  const words: Record<string, unknown> = { ...body };
  delete words.mediaItems;
  delete words.resourceBundle;
  return words as PostUpdateRequestBody;
}

function stripGenerationDerivedFields(body: PostUpdateRequestBody): PostUpdateRequestBody {
  const stripped: Record<string, unknown> = { ...body };
  for (const key of GENERATION_DERIVED_FIELDS) {
    delete stripped[key];
  }
  return stripped as PostUpdateRequestBody;
}

type OwnedGenerationExposureRow = {
  id: string;
  user_id: string;
  model: string;
  category: string | null;
  output_url: string | null;
  showcase_asset_path: string | null;
};

// Read with the service client: the authenticated Data API has no SELECT on
// `generations`. A creation
// made as a guest keeps the guest's id, and publish files its post under the
// account the guest was linked to, so the post's owner owns it through that
// link.
async function loadOwnedGenerationForPost(
  adminSupabase: SupabaseClient,
  generationId: string,
  ownerUserId: string,
): Promise<OwnedGenerationExposureRow | null> {
  const { data, error } = await adminSupabase
    .from('generations')
    .select('id, user_id, model, category, output_url, showcase_asset_path')
    .eq('id', generationId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  const generation = (data as OwnedGenerationExposureRow | null) ?? null;
  if (!generation) return null;
  const owned = await readIsOwnOrLinkedAccountId(adminSupabase, ownerUserId, generation.user_id);
  // Read as "not linked", a visibility edit would skip the creation's media and
  // leave a post made private with its public copy.
  if (owned === null) {
    throw new Error('The accounts linked to the post owner could not be read.');
  }
  return owned ? generation : null;
}

/**
 * What a post whose creation was deleted still has of it, in the shape the
 * media work below reads. The delete keeps the copy in the creation's folder
 * (the post's `showcase_asset_path`) and the private original (its
 * `output_url`), and the database recorded the creation on the post when the
 * delete unlinked it. Its maker is read off the original's folder: the post's
 * owner or a guest linked to them, as for a live creation. With no original
 * of theirs in storage, the owner's folder holds the private copy.
 */
async function loadDeletedCreationForPost(
  adminSupabase: SupabaseClient,
  post: MutablePostRow,
  deletedGenerationId: string,
  ownerUserId: string,
): Promise<OwnedGenerationExposureRow> {
  const folderOwnerId = storedMediaOwnerId(post.output_url);
  const owned = folderOwnerId
    ? await readIsOwnOrLinkedAccountId(adminSupabase, ownerUserId, folderOwnerId)
    : false;
  if (owned === null) {
    throw new Error('The accounts linked to the post owner could not be read.');
  }
  return {
    id: deletedGenerationId,
    user_id: owned && folderOwnerId ? folderOwnerId : ownerUserId,
    // The post keeps no model; its category says what kind of media it is.
    model: '',
    category: post.category,
    output_url: post.output_url,
    showcase_asset_path: post.showcase_asset_path,
  };
}

/**
 * What a post's creation gives the recipe title rule: its prompt, and what
 * names its kind. Read by the post's link, as a creation an account's guest
 * session made is the account's post too.
 */
async function loadGenerationTitleSource(
  adminSupabase: SupabaseClient,
  generationId: string,
): Promise<CreationTitleSource | null> {
  const { data, error } = await adminSupabase
    .from('generations')
    .select('prompt, model, category, creation_mode')
    .eq('id', generationId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  const row = data as { prompt?: string | null; model?: string | null; category?: string | null; creation_mode?: string | null } | null;
  return row
    ? { prompt: row.prompt ?? null, model: row.model ?? null, category: row.category ?? null, creationMode: row.creation_mode ?? null }
    : null;
}

/**
 * What a post's creation gives its recipe: the exact prompt every creation's
 * recipe holds, and whether it may share its saved inputs (an operator's
 * removal and its creator's archive keep them back). Read by the post's link,
 * as the title source is. A missing row reads as none.
 */
async function loadCreationRecipeSource(
  adminSupabase: SupabaseClient,
  generationId: string,
): Promise<CreationRecipeSource | null> {
  const { data, error } = await adminSupabase
    .from('generations')
    .select('prompt, archived_at, moderation_removed_at')
    .eq('id', generationId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  const row = data as Partial<CreationRecipeSource> | null;
  return row
    ? { prompt: row.prompt ?? null, archived_at: row.archived_at ?? null, moderation_removed_at: row.moderation_removed_at ?? null }
    : null;
}

/**
 * Whether a post's creation came out of a template run, as its result or one of
 * its steps, or out of a one-tap template's run (a preset result). Read by the
 * post's link, as the title source is.
 */
async function isTemplateLinkedGeneration(
  adminSupabase: SupabaseClient,
  generationId: string,
): Promise<boolean> {
  const { data, error } = await adminSupabase
    .from('generations')
    .select('template_run_id, template_run_step_id, preset_version_id')
    .eq('id', generationId)
    .maybeSingle();

  if (error) {
    throw error;
  }
  // While a post links its creation the row exists (deleting it unlinks the
  // post), so a missing row refuses the save rather than read as no template.
  if (!data) {
    throw new Error('The post’s creation could not be found.');
  }
  return isTemplateResultGeneration(data as TemplateRunLink) || isPresetResultGeneration(data as PresetRunLink);
}

async function loadOwnedPost(
  adminSupabase: SupabaseClient,
  postId: string,
  ownerUserId: string,
): Promise<MutablePostRow | null> {
  const { data, error } = await adminSupabase
    .from('posts')
    .select(
      'id, user_id, generation_id, deleted_generation_id, visibility, title, description, prompt, body, category, post_format, source_tool, source_tool_slug, source_kind, archived_at, tombstoned_at, showcase_asset_path, output_url, review_status, is_nsfw, remix_recipe_mode, remixes_allowed, is_project',
    )
    .eq('id', postId)
    .eq('user_id', ownerUserId)
    .maybeSingle();

  if (error) {
    throw error;
  }

  return (data as MutablePostRow | null) ?? null;
}

async function loadOwnedBundleStatus(
  adminSupabase: SupabaseClient,
  postId: string,
  ownerUserId: string,
): Promise<BundleStatusRow | null> {
  const { data, error } = await adminSupabase
    .from('post_resource_bundles')
    .select(
      'id, access_mode, status, sales_count, free_unlock_count, retired_at, summary, preview_text, prompt_text, notes_markdown, workflow_share_url, workflow_snapshot, attachments, allow_remix, price_usd_cents, resource_items, resource_sections',
    )
    .eq('post_id', postId)
    .eq('owner_user_id', ownerUserId)
    .maybeSingle();

  if (error && !isMissingPostResourceBundlesSchemaError(error)) {
    throw error;
  }

  return (data as BundleStatusRow | null) ?? null;
}

function buildStoredBundleForQualityCheck(row: BundleStatusRow): PostResourceBundleInput {
  return {
    accessMode: row.access_mode,
    summary: row.summary ?? null,
    previewText: row.preview_text ?? null,
    priceUsdCents: row.price_usd_cents ?? null,
    resources: {
      promptText: row.prompt_text ?? null,
      notesMarkdown: row.notes_markdown ?? null,
      workflowShareUrl: row.workflow_share_url ?? null,
      workflowSnapshot: row.workflow_snapshot ?? null,
      attachments: Array.isArray(row.attachments) ? row.attachments : [],
      allowRemix: row.allow_remix === true,
      sections: Array.isArray(row.resource_sections) ? row.resource_sections : [],
      items: Array.isArray(row.resource_items) ? row.resource_items : [],
    } as NonNullable<PostResourceBundleInput['resources']>,
  };
}

async function loadOwnedPostMedia(
  adminSupabase: SupabaseClient,
  postId: string,
): Promise<ExistingPostMediaRow[]> {
  const BASE_COLUMNS = 'id, display_storage_path, storage_path, external_url, media_kind, content_type, original_name, width, height, duration_seconds, sort_order';
  const PREVIEW_COLUMNS = 'preview_storage_path, preview_thumbhash, preview_status, preview_attempt_count, preview_error, preview_generated_at';
  const RENDITION_COLUMNS = 'rendition_storage_path, rendition_status, rendition_attempt_count, rendition_error, rendition_generated_at, rendition_bytes';
  const TEASER_COLUMNS = 'teaser_storage_path, teaser_bytes, teaser_generated_at, teaser_error';

  const selectOwnedMedia = (columns: string) => adminSupabase
    .from('post_media')
    .select(columns)
    .eq('post_id', postId)
    .order('sort_order', { ascending: true });

  const isMissingColumn = (candidate: typeof previewResult.error, pattern: RegExp) => Boolean(
    candidate
    && (candidate.code === '42703' || candidate.code === 'PGRST204')
    && pattern.test(candidate.message),
  );

  const previewResult = await selectOwnedMedia(`${BASE_COLUMNS}, media_key, ${PREVIEW_COLUMNS}, ${RENDITION_COLUMNS}, ${TEASER_COLUMNS}`);
  let data = previewResult.data as ExistingPostMediaRow[] | null;
  let error = previewResult.error;

  if (isMissingColumn(error, /teaser_(storage_path|bytes|generated_at|error)/)) {
    const withoutTeaser = await selectOwnedMedia(`${BASE_COLUMNS}, media_key, ${PREVIEW_COLUMNS}, ${RENDITION_COLUMNS}`);
    data = withoutTeaser.data as ExistingPostMediaRow[] | null;
    error = withoutTeaser.error;
  }

  if (isMissingColumn(error, /rendition_(storage_path|status|attempt_count|error|generated_at|bytes)/)) {
    const withoutRendition = await selectOwnedMedia(`${BASE_COLUMNS}, media_key, ${PREVIEW_COLUMNS}`);
    data = withoutRendition.data as ExistingPostMediaRow[] | null;
    error = withoutRendition.error;
  }

  if (isMissingColumn(error, /media_key/)) {
    const keylessPreviewResult = await selectOwnedMedia(`${BASE_COLUMNS}, ${PREVIEW_COLUMNS}`);
    data = keylessPreviewResult.data as ExistingPostMediaRow[] | null;
    error = keylessPreviewResult.error;
  }

  if (isMissingColumn(error, /preview_(storage_path|thumbhash|status|attempt_count|error|generated_at)/)) {
    const legacyResult = await selectOwnedMedia(BASE_COLUMNS);
    data = legacyResult.data as ExistingPostMediaRow[] | null;
    error = legacyResult.error;
  }

  if (error) {
    throw error;
  }

  return data ?? [];
}

/**
 * Whether a save's media list only restates what the post already has: every
 * stored row by id, in its stored order, under its stored key when a key is
 * sent; or, for a post with no rows, the one cover both editors make up for it
 * (`<postId>:cover`). Anything else is a change.
 */
async function restatesStoredPostMedia(
  adminSupabase: SupabaseClient,
  postId: string,
  value: unknown,
): Promise<boolean> {
  if (!Array.isArray(value) || value.length === 0) return false;
  const items = value.map((item) => (item && typeof item === 'object' ? item as Record<string, unknown> : {}));
  const rows = await loadOwnedPostMedia(adminSupabase, postId);
  if (rows.length === 0) {
    return items.length === 1 && items[0].existingId === `${postId}:cover`;
  }
  return items.length === rows.length && items.every((item, index) => {
    const row = rows[index];
    const storedKey = normalizePostMediaKey(row.media_key) ?? defaultPostMediaKey(row.sort_order);
    return item.existingId === row.id
      && (item.mediaKey == null || normalizePostMediaKey(item.mediaKey) === storedKey);
  });
}

async function parseSubmittedEditMediaItems(params: {
  adminSupabase: SupabaseClient;
  value: unknown;
  postId: string;
  ownerUserId: string;
}): Promise<{ items: SubmittedEditMediaItem[] | null; error: string | null; staleMediaIds?: true }> {
  if (params.value === undefined) {
    return { items: null, error: null };
  }

  if (!Array.isArray(params.value)) {
    return { items: null, error: 'Post media metadata is invalid.' };
  }

  if (params.value.length === 0) {
    return { items: null, error: 'Media posts need at least one image or video.' };
  }

  if (params.value.length > MAX_POST_MEDIA_ITEMS) {
    return { items: null, error: `Add up to ${MAX_POST_MEDIA_ITEMS} media items per post.` };
  }

  const existingRows = await loadOwnedPostMedia(params.adminSupabase, params.postId);
  const existingRowsMap = new Map(existingRows.map((row) => [row.id, row]));
  const existingMediaKeys = new Set(existingRows.map((row) => (
    normalizePostMediaKey(row.media_key) ?? defaultPostMediaKey(row.sort_order)
  )));
  const submitted: SubmittedEditMediaItem[] = [];
  const submittedMediaKeys = new Set<string>();

  for (const value of params.value) {
    if (!value || typeof value !== 'object') {
      return { items: null, error: 'Post media metadata is invalid.' };
    }

    const descriptor = value as Record<string, unknown>;
    if (typeof descriptor.existingId === 'string') {
      const existingRow = existingRowsMap.get(descriptor.existingId);
      if (!existingRow) {
        // The rows were re-inserted under new ids since the editor read them
        // (a save that went through, or an edit from the other client).
        return { items: null, error: 'An existing media item no longer belongs to this post.', staleMediaIds: true };
      }
      const mediaKey = normalizePostMediaKey(existingRow.media_key) ?? defaultPostMediaKey(existingRow.sort_order);
      const requestedMediaKey = descriptor.mediaKey == null ? mediaKey : normalizePostMediaKey(descriptor.mediaKey);
      if (!requestedMediaKey || requestedMediaKey !== mediaKey) {
        return { items: null, error: 'Existing post media keys cannot be changed.' };
      }
      if (submittedMediaKeys.has(mediaKey)) {
        return { items: null, error: 'Post media keys must be unique.' };
      }
      submittedMediaKeys.add(mediaKey);
      submitted.push({ source: 'existing', row: existingRow, mediaKey });
      continue;
    }

    const mediaKey = descriptor.mediaKey == null ? randomUUID() : normalizePostMediaKey(descriptor.mediaKey);
    if (!mediaKey) {
      return { items: null, error: 'Post media keys may only use letters, numbers, hyphens, and underscores.' };
    }
    if (submittedMediaKeys.has(mediaKey)) {
      return { items: null, error: 'Post media keys must be unique.' };
    }
    // A stable key identifies the proof that resource scopes were authored
    // against. Reusing a removed row's key for a different upload would make
    // those scopes silently point at different content.
    if (existingMediaKeys.has(mediaKey)) {
      return { items: null, error: 'New uploads must use a new post media key.', staleMediaIds: true };
    }
    submittedMediaKeys.add(mediaKey);

    const submittedStoragePath = typeof descriptor.storagePath === 'string'
      ? descriptor.storagePath.trim()
      : '';
    const location = parseCanonicalStorageLocation(submittedStoragePath, {
      allowedBuckets: [UPLOADS_BUCKET],
      ownerUserId: params.ownerUserId,
    });
    if (!location) {
      return { items: null, error: 'Uploaded media must belong to the authenticated user.' };
    }

    const contentType = typeof descriptor.contentType === 'string' ? descriptor.contentType.trim() : '';
    const mediaKind = getMediaKindFromContentType(contentType);
    if (!mediaKind) {
      return { items: null, error: 'Post media must be an image or video.' };
    }

    const originalName = typeof descriptor.originalName === 'string' && descriptor.originalName.trim()
      ? descriptor.originalName.trim()
      : path.basename(location.filePath);
    const reportedDurationSeconds = typeof descriptor.durationSeconds === 'number'
      && Number.isFinite(descriptor.durationSeconds)
      && descriptor.durationSeconds >= 0
      ? descriptor.durationSeconds
      : null;

    // Advisory: client-reported, so this only catches honest clients early.
    // The rendition sweep's probe of the actual file demotes anything that
    // lied to poster-only in the feed.
    if (mediaKind === 'video' && reportedDurationSeconds !== null
      && reportedDurationSeconds > POST_VIDEO_MAX_DURATION_SECONDS) {
      return { items: null, error: POST_VIDEO_DURATION_LIMIT_MESSAGE };
    }

    const filePath = location.filePath;
    submitted.push({
      source: 'uploaded',
      mediaKey,
      filePath,
      temporaryStoragePath: filePath,
      originalName,
      contentType,
      mediaKind,
      durationSeconds: reportedDurationSeconds,
    });
  }

  return { items: submitted, error: null };
}

function createRateLimitResult(error: BackendRateLimitError): PostUpdateRouteResult {
  return {
    ok: false,
    status: 429,
    rateLimitError: error,
    body: {
      error: error.message,
      code: 'RATE_LIMITED',
      retryAfterSeconds: error.retryAfterSeconds,
      limit: error.state.limit,
      resetAt: error.state.resetAt,
    },
  };
}

type PreparedEditedPostMedia = {
  mediaItems: PostMediaPersistInput[];
  newStoragePaths: string[];
  removedStoragePaths: string[];
  temporaryStoragePaths: string[];
  consumptionClaims: UploadConsumptionClaim[];
};

async function rollbackPreparedEditedPostMedia(
  adminSupabase: SupabaseClient,
  prepared: PreparedEditedPostMedia,
): Promise<void> {
  await Promise.all(prepared.consumptionClaims.map((claim) => (
    abortNullableUploadByteConsumption(adminSupabase, claim)
  )));
  if (prepared.newStoragePaths.length === 0) {
    return;
  }

  try {
    const cleanup = await removePostMediaObjects(adminSupabase, prepared.newStoragePaths);
    if (cleanup.error) {
      logBackendWarning('failed_to_rollback_prepared_post_media', { error: cleanup.error });
    }
  } catch (error) {
    logBackendWarning('failed_to_rollback_prepared_post_media', { error });
  }
}

async function finalizePreparedEditedPostMedia(
  adminSupabase: SupabaseClient,
  prepared: PreparedEditedPostMedia,
  postId: string,
  ownerUserId: string,
  bundleId: string | null = null,
): Promise<void> {
  if (prepared.temporaryStoragePaths.length > 0) {
    try {
      const temporaryCleanup = await adminSupabase.storage
        .from(UPLOADS_BUCKET)
        .remove(prepared.temporaryStoragePaths);
      if (temporaryCleanup.error) {
        logBackendWarning('failed_to_remove_temporary_post_media_after_edit', { error: temporaryCleanup.error });
      }

      // Only what storage confirmed deleted is marked cleared; the rest stays
      // consumed-but-uncleared so the reclaim sweep retries it.
      const removal = getConfirmedRemovedPaths(prepared.temporaryStoragePaths, temporaryCleanup);
      if (removal.confirmed.length > 0) {
        await markMediaUploadIntentsConsumed(adminSupabase, {
          storagePaths: removal.confirmed,
          userId: ownerUserId,
          consumedBy: 'post_update',
          storageCleared: true,
        });
      }
      if (removal.unconfirmed.length > 0) {
        if (!temporaryCleanup.error) {
          logBackendWarning('partially_removed_temporary_post_media_after_edit', {
            requested: prepared.temporaryStoragePaths.length,
            removed: removal.confirmed.length,
          });
        }
        await markMediaUploadIntentsConsumed(adminSupabase, {
          storagePaths: removal.unconfirmed,
          userId: ownerUserId,
          consumedBy: 'post_update',
          storageCleared: false,
        });
      }
    } catch (error) {
      // Database state is already committed. Cleanup is deliberately retryable
      // rather than turning a successful edit into a misleading failure.
      logBackendWarning('failed_to_finalize_temporary_post_media_after_edit', { error });
    }
  }

  if (prepared.removedStoragePaths.length > 0) {
    try {
      const canonicalRemovedStoragePaths = prepared.removedStoragePaths.flatMap((storagePath) => {
        const canonicalPath = getCanonicalPostMediaStoragePath(storagePath, postId);
        return canonicalPath ? [canonicalPath] : [];
      });
      if (canonicalRemovedStoragePaths.length === 0) {
        return;
      }
      const removableStoragePaths = await excludePurchasedProofMediaPaths(
        adminSupabase,
        canonicalRemovedStoragePaths,
        { bundleId },
      );
      const canonicalRemovableStoragePaths = removableStoragePaths.flatMap((storagePath) => {
        const canonicalPath = getCanonicalPostMediaStoragePath(storagePath, postId);
        return canonicalPath ? [canonicalPath] : [];
      });
      if (canonicalRemovableStoragePaths.length === 0) {
        return;
      }
      const removedMediaCleanup = await removePostMediaObjects(adminSupabase, canonicalRemovableStoragePaths);
      if (removedMediaCleanup.error) {
        logBackendWarning('failed_to_remove_deleted_post_media', { error: removedMediaCleanup.error });
      }
    } catch (error) {
      logBackendWarning('failed_to_remove_deleted_post_media', { error });
    }
  }
}

async function prepareEditedPostMedia(params: {
  adminSupabase: SupabaseClient;
  ownerUserId: string;
  postId: string;
  submittedMediaItems: SubmittedEditMediaItem[];
  createPostMediaPreview: typeof createPostMediaPreview;
}): Promise<{
  prepared: PreparedEditedPostMedia | null;
  error: PostUpdateRouteResult | null;
}> {
  const existingMediaRows = await loadOwnedPostMedia(params.adminSupabase, params.postId);
  const persistedMediaItems: PostMediaPersistInput[] = [];
  const newStoragePaths: string[] = [];
  const temporaryStoragePaths: string[] = [];
  const consumptionClaims: UploadConsumptionClaim[] = [];
  const finalizedUploadedMedia = new Map<string, {
    canonicalPath: string;
    descriptor: { sizeBytes: number; contentType: string } | null;
  }>();

  try {
    for (const [index, item] of params.submittedMediaItems.entries()) {
      if (item.source === 'existing') {
        const storagePath = canonicalizeExistingPostMediaPath(item.row.storage_path, params.postId);
        const previewStoragePath = canonicalizeExistingPostMediaPath(
          item.row.preview_storage_path,
          params.postId,
        );
        const renditionStoragePath = canonicalizeExistingPostMediaPath(
          item.row.rendition_storage_path,
          params.postId,
        );
        const teaserStoragePath = canonicalizeExistingPostMediaPath(
          item.row.teaser_storage_path,
          params.postId,
        );
        persistedMediaItems.push({
          mediaKey: item.mediaKey,
          storagePath,
          previewStoragePath,
          displayStoragePath: canonicalizeExistingPostMediaPath(item.row.display_storage_path, params.postId),
          previewThumbhash: item.row.preview_thumbhash ?? null,
          previewStatus: item.row.preview_status ?? (previewStoragePath ? 'ready' : 'pending'),
          previewAttemptCount: item.row.preview_attempt_count ?? 0,
          previewError: item.row.preview_error ?? null,
          previewGeneratedAt: item.row.preview_generated_at ?? null,
          // replace_post_media deletes and re-inserts, so an untouched item has
          // to carry its rendition across or every edit would discard it and
          // force a needless re-encode. The teaser rides for the same reason.
          renditionStoragePath,
          renditionStatus: item.row.rendition_status
            ?? (item.row.media_kind === 'video' ? 'pending' : 'skipped'),
          renditionAttemptCount: item.row.rendition_attempt_count ?? 0,
          renditionError: item.row.rendition_error ?? null,
          renditionGeneratedAt: item.row.rendition_generated_at ?? null,
          renditionBytes: item.row.rendition_bytes ?? null,
          teaserStoragePath,
          teaserBytes: item.row.teaser_bytes ?? null,
          teaserGeneratedAt: item.row.teaser_generated_at ?? null,
          teaserError: item.row.teaser_error ?? null,
          externalUrl: item.row.external_url,
          mediaKind: item.row.media_kind,
          contentType: item.row.content_type,
          originalName: item.row.original_name,
          width: item.row.width,
          height: item.row.height,
          durationSeconds: item.row.duration_seconds,
          sortOrder: index,
        });
        continue;
      }

      // Same shape as the create path in post-publish-service.ts: the staged
      // object moves between buckets server-side, so an edit that swaps in a
      // 250 MB video no longer pulls those bytes through this function.
      //
      // The size check reads storage metadata and fails closed. The signed
      // upload could only validate a client-declared size, so without an
      // authoritative check here an oversized object reaches the public bucket
      // through edit even though create would have rejected it -- the uploads
      // bucket's own ceiling is 250 MB for every media kind.
      let finalizedSource = finalizedUploadedMedia.get(item.filePath);
      if (!finalizedSource) {
        const finalization = await finalizeUploadForConsumption(params.adminSupabase, {
          bucket: UPLOADS_BUCKET,
          storagePath: item.filePath,
          userId: params.ownerUserId,
          disposition: 'delete',
        });
        if (!finalization.ok) {
          throw new PostMediaTooLargeError(finalization.error);
        }
        if (finalization.consumptionClaim) {
          consumptionClaims.push(finalization.consumptionClaim);
        }
        finalizedSource = {
          canonicalPath: finalization.canonicalPath,
          descriptor: finalization.descriptor,
        };
        finalizedUploadedMedia.set(item.filePath, finalizedSource);
        finalizedUploadedMedia.set(finalization.canonicalPath, finalizedSource);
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
        : await params.adminSupabase.storage.from(UPLOADS_BUCKET).info(canonicalSourcePath);
      const storedSize = (info.data as { size?: unknown } | null | undefined)?.size;
      if (info.error || typeof storedSize !== 'number') {
        throw info.error ?? new Error('Uploaded media metadata was unavailable.');
      }

      const infoContentType = (info.data as { contentType?: unknown } | null | undefined)?.contentType;
      const resolvedContentType = (typeof infoContentType === 'string' ? infoContentType : '')
        || item.contentType
        || null;
      const resolvedMediaKind = getMediaKindFromContentType(resolvedContentType) ?? item.mediaKind;
      const maxBytes = getMaxUploadBytesForContentType(resolvedContentType);
      if (maxBytes !== null && storedSize > maxBytes) {
        throw new PostMediaTooLargeError(
          `${item.originalName || 'That file'} is larger than the ${formatUploadByteLimit(maxBytes)} limit for this media type.`,
        );
      }

      const extension = inferExtension(item.originalName, item.contentType);
      const storagePath = `private-posts/${params.postId}/${randomUUID()}/${sanitizeFileStem(item.originalName)}.${extension}`;
      // Both registered before the copy: the staged object is confirmed to
      // exist, and a copy that materializes its destination then fails to
      // answer would otherwise leak an object no cleanup knows about. Removing
      // a path that was never written is a no-op.
      if (!temporaryStoragePaths.includes(canonicalSourcePath)) {
        temporaryStoragePaths.push(canonicalSourcePath);
      }
      newStoragePaths.push(storagePath);

      const copyResult = await params.adminSupabase.storage
        .from(UPLOADS_BUCKET)
        .copy(canonicalSourcePath, storagePath, { destinationBucket: postMediaStorageBucket(storagePath) });
      if (copyResult.error) {
        throw copyResult.error;
      }

      // Video work is deferred to the repair sweep, kicked right after the
      // response. Images keep an inline preview: the thumbhash placeholder is
      // what renders first, and an image is capped at 25 MB.
      let preview: Awaited<ReturnType<typeof createPostMediaPreview>> = null;
      if (resolvedMediaKind === 'image') {
        try {
          const downloadedMedia = await params.adminSupabase.storage
            .from(UPLOADS_BUCKET)
            .download(canonicalSourcePath);
          if (downloadedMedia.error || !downloadedMedia.data) {
            throw downloadedMedia.error ?? new Error('Failed to load uploaded media.');
          }

          preview = await params.createPostMediaPreview({
            body: downloadedMedia.data,
            contentType: resolvedContentType || downloadedMedia.data.type,
            storagePath,
            supabase: params.adminSupabase,
          });
          if (preview?.previewStoragePath) {
            newStoragePaths.push(preview.previewStoragePath);
            if (preview.displayStoragePath) newStoragePaths.push(preview.displayStoragePath);
          }
        } catch (previewError) {
          logBackendWarning('failed_to_create_edited_post_media_preview', { error: previewError });
        }
      }

      persistedMediaItems.push({
        mediaKey: item.mediaKey,
        storagePath,
        // Omitted rather than marked failed when there is nothing to record:
        // replace_post_media defaults these to pending with zero attempts, the
        // state the repair sweep acts on. Writing `failed`/1 here would spend
        // one of three attempts on work that was never tried.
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
        externalUrl: null,
        mediaKind: resolvedMediaKind,
        contentType: resolvedContentType,
        originalName: item.originalName,
        width: preview?.width ?? null,
        height: preview?.height ?? null,
        // Client-reported seed; the rendition sweep's probe overwrites it.
        durationSeconds: resolvedMediaKind === 'video' ? item.durationSeconds ?? null : null,
        sortOrder: index,
      });
    }

    const retainedStoragePaths = new Set(
      persistedMediaItems
        .flatMap((item) => [item.storagePath, item.previewStoragePath, item.displayStoragePath, item.renditionStoragePath, item.teaserStoragePath])
        .filter((storagePath): storagePath is string => Boolean(storagePath)),
    );
    // Renditions and teasers belong on both sides: a dropped video's feed
    // objects are their own public URLs, and skipping them left the exact URL
    // the feed had been serving fetchable forever -- the same gap takedown
    // revocation had.
    const removedStoragePaths = existingMediaRows
      .flatMap((row) => [row.storage_path, row.preview_storage_path, row.display_storage_path, row.rendition_storage_path, row.teaser_storage_path])
      .flatMap((storagePath) => {
        const canonicalPath = getCanonicalPostMediaStoragePath(storagePath, params.postId);
        return canonicalPath && !retainedStoragePaths.has(canonicalPath) ? [canonicalPath] : [];
      });

    return {
      prepared: {
        mediaItems: persistedMediaItems,
        newStoragePaths,
        removedStoragePaths,
        temporaryStoragePaths,
        consumptionClaims,
      },
      error: null,
    };
  } catch (mediaError) {
    await Promise.all(consumptionClaims.map((claim) => (
      abortNullableUploadByteConsumption(params.adminSupabase, claim)
    )));
    if (newStoragePaths.length > 0) {
      await removePostMediaObjects(params.adminSupabase, newStoragePaths);
    }

    // A rejected upload is the caller's problem to fix, not a server fault, so
    // it neither logs as an error nor collapses into the generic 500.
    if (mediaError instanceof PostMediaTooLargeError) {
      return {
        prepared: null,
        error: { ok: false, status: 400, body: { error: mediaError.message } },
      };
    }

    logBackendError('failed_to_update_post_media', { error: mediaError });
    return {
      prepared: null,
      error: { ok: false, status: 500, body: { error: 'Failed to update post media.' } },
    };
  }
}

function isSoldResourceBundleMutationError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const candidate = error as { message?: unknown; details?: unknown; hint?: unknown };
  return [candidate.message, candidate.details, candidate.hint].some((value) => (
    typeof value === 'string' && /RESOURCE_BUNDLE_LOCKED|already been purchased/i.test(value)
  ));
}

function createSoldResourceBundleLockedResult(): PostUpdateRouteResult {
  return {
    ok: false,
    status: 409,
    body: {
      error: "People have already unlocked this recipe, so it can't be changed this way.",
      code: 'RESOURCE_BUNDLE_LOCKED',
    },
  };
}

export async function updateOwnerPostForRoute({
  adminSupabase,
  ownerUserId,
  postId,
  body: submittedBody,
  dependencies,
  runAfterResponse,
}: {
  adminSupabase: SupabaseClient;
  ownerUserId: string;
  postId: string;
  body: PostUpdateRequestBody;
  dependencies?: PostUpdateDependencies;
  /** Where the route sends work that need not hold its answer (Next's `after`). */
  runAfterResponse?: RunAfterResponse;
}): Promise<PostUpdateRouteResult> {
  const resolvedDependencies = resolveDependencies(dependencies);

  try {
    await enforceBackendRateLimit(adminSupabase, {
      ...POST_MUTATION_RATE_LIMIT,
      key: ownerUserId,
    });
  } catch (error) {
    if (error instanceof BackendRateLimitError) {
      return createRateLimitResult(error);
    }

    logBackendError('failed_to_enforce_post_update_rate_limit', { error: error });
    return { ok: false, status: 500, body: { error: 'Failed to update post.' } };
  }

  let didMutate = false;
  // What the saved change did to the cached public pages, and the creation
  // whose id is the post page's legacy address: decided once the save commits.
  let pageChange: PostPageChange | null = null;
  let pageGenerationId: string | null = null;
  // The save deleted media files the post's page drew (a picture replaced or taken out).
  let pageMediaRemoved = false;
  // The save changed words a cached feed card drew of the post while it was listed.
  let pageFeedTextChanged = false;
  let pageIsProject = false;

  try {
    const post = await loadOwnedPost(adminSupabase, postId, ownerUserId);
    if (!post) {
      return { ok: false, status: 404, body: { error: 'Post not found.' } };
    }
    if (post.tombstoned_at) {
      return createPostDeletedRefusal();
    }
    if (post.review_status && post.review_status !== 'visible') {
      return {
        ok: false,
        status: 409,
        body: { error: 'This post is locked while a moderation decision is in effect.' },
      };
    }
    const existingBundle = await loadOwnedBundleStatus(adminSupabase, postId, ownerUserId);
    // A recipe removed while people had it stays as a retired row for them,
    // but it is not this post's recipe any more: a visibility change never
    // republishes it (sync_post_resource_bundle_exposure skips it) and it pins
    // no proof media.
    const liveBundle = existingBundle && !existingBundle.retired_at ? existingBundle : null;

    // The creation the post's media is filed under: the one it links, or the
    // one whose delete unlinked it, which keeps the post's copy in its folder.
    const creationId = post.generation_id ?? post.deleted_generation_id ?? null;
    // A multi-creation post links no creation itself: its media rows name theirs
    // (`post_media.generation_id`). It keeps its creations' media, category and
    // Made with as a single creation's post does; a save changes its words, who
    // sees it and its recipe.
    const holdsCreationItems = !creationId && await postHasCreationItems(adminSupabase, postId);
    const isGenerationBacked = Boolean(creationId) || holdsCreationItems;
    // A project's shots and recipe are its own save's (`post-project-service.ts`). An installed app
    // reads one as a post of its cover alone and sends that back with every edit of its words, so
    // both are left out here rather than refused, and what the project holds stays.
    const isProject = post.is_project === true;
    const requestBody = isProject ? withoutProjectContents(submittedBody) : submittedBody;
    // A post made from a creation keeps that creation's media; the only way to
    // change it is to publish a different creation. Both editors read a post
    // whose creation was deleted as an uploaded one and send its stored media
    // back on every save, so a list that only restates it is dropped below.
    if (
      isGenerationBacked
      && Object.prototype.hasOwnProperty.call(requestBody, 'mediaItems')
      && !await restatesStoredPostMedia(adminSupabase, postId, requestBody.mediaItems)
    ) {
      return {
        ok: false,
        status: 400,
        body: { error: 'A post made from a creation keeps its generated media. Publish a different creation to change it.' },
      };
    }
    // Its category and source follow the creation too (the source is this
    // product). Clients send them for every post kind, so they are dropped
    // rather than refused.
    const body: PostUpdateRequestBody = isGenerationBacked
      ? stripGenerationDerivedFields(requestBody)
      : requestBody;
    const hasResourceBundlePayload = Object.prototype.hasOwnProperty.call(body, 'resourceBundle');
    // A template result shares its media and a caption only. The publish route
    // refuses a recipe on one, so an edit does too: any access mode but none.
    // A failed read refuses the save rather than let the recipe through.
    const requestedAccessMode = (body.resourceBundle as { accessMode?: unknown } | null | undefined)?.accessMode;
    if (
      post.generation_id
      && requestedAccessMode !== undefined
      && requestedAccessMode !== 'none'
      && await resolvedDependencies.isTemplateLinkedGeneration(adminSupabase, post.generation_id)
    ) {
      return { ok: false, status: 400, body: { error: TEMPLATE_RESULT_RECIPE_ERROR } };
    }
    // A multi-creation post's recipe is free for now: the terms a paid recipe puts on its
    // remixes are recorded by the creation's own post (`record_generation_remix_terms`), which
    // such a post is not. Neither Paid nor No recipe is taken until that is built.
    // Asked of any recipe the save sends, a null one included: `resourceBundle: null` reads as
    // no recipe further down, which such a post does not take either.
    if (holdsCreationItems && hasResourceBundlePayload && requestedAccessMode !== 'free') {
      return {
        ok: false,
        status: 400,
        body: { error: MULTI_CREATION_RECIPE_STAYS_FREE, field: 'resourceBundle' },
      };
    }

    const {
      items: submittedMediaItems,
      error: submittedMediaItemsError,
      staleMediaIds,
    } = await parseSubmittedEditMediaItems({
      adminSupabase,
      value: body.mediaItems,
      postId,
      ownerUserId,
    });
    if (submittedMediaItemsError) {
      // `field: 'mediaItems'` tells a client its media ids are stale: it reads
      // the post's rows back and saves again instead of repeating the refusal.
      return {
        ok: false,
        status: 400,
        body: { error: submittedMediaItemsError, ...(staleMediaIds ? { field: 'mediaItems' } : {}) },
      };
    }

    const availableMediaKeys = submittedMediaItems
      ? submittedMediaItems.map((item) => item.mediaKey)
      : hasResourceBundlePayload && resourceBundleUsesMediaScope(body.resourceBundle)
        ? (await loadOwnedPostMedia(adminSupabase, postId)).map((row) => (
            normalizePostMediaKey(row.media_key) ?? defaultPostMediaKey(row.sort_order)
          ))
        : [];
    if (
      availableMediaKeys.length === 0
      && post.post_format !== 'text'
      && (post.showcase_asset_path || post.output_url)
    ) {
      availableMediaKeys.push(defaultPostMediaKey(0));
    }

    if (submittedMediaItems && !hasResourceBundlePayload && liveBundle) {
      const nextMediaKeySet = new Set(availableMediaKeys);
      const existingScopedMediaKeys = collectScopedMediaKeys(
        liveBundle.resource_items,
        liveBundle.resource_sections
      );
      if (Array.from(existingScopedMediaKeys).some((mediaKey) => !nextMediaKeySet.has(mediaKey))) {
        return {
          ok: false,
          status: 400,
          body: { error: 'Update the recipe media selections before removing proof media it references.' },
        };
      }
    }

    // A recipe people already have can be corrected (owner decision D1,
    // 2026-10-27): every content change is a new revision, buyers see the
    // latest and keep the version they unlocked, and an `accessMode: 'none'`
    // save retires it rather than deleting it -- both in the database. Only
    // the moderation lock above still refuses a recipe edit.

    // Editors echo the read payload back, and reads merge generation-derived
    // reference items in. Those are re-derived on every read, so drop them
    // before validation instead of failing the file-ownership checks on their
    // generation_inputs paths.
    const { bundle: parsedResourceBundle, error: resourceBundleError } = parseBundleInput(
      stripDerivedGenerationReferenceItems(body.resourceBundle),
    );
    if (resourceBundleError) {
      return { ok: false, status: 400, body: { error: resourceBundleError } };
    }
    if (body.allowRemixes !== undefined && typeof body.allowRemixes !== 'boolean') {
      return { ok: false, status: 400, body: { error: 'allowRemixes must be a boolean.' } };
    }
    const leftOutReferenceIds = readLeftOutGenerationReferenceIds(body.leaveOutGenerationReferenceIds);
    if (!leftOutReferenceIds) {
      return { ok: false, status: 400, body: { error: LEFT_OUT_GENERATION_REFERENCES_ERROR } };
    }
    // An edit never turns the hand-over back on (the review of phase 2, finding 2): a creation's
    // recipe stored without it lost it to a removed input (below) or to the old own-uploads rule,
    // while an editor open since before that save, a second tab or an installed app sends the
    // switch it read when it opened. Raised again, every input of the creation, the removed ones
    // too, would go to each buyer's unlock and into every remix they make.
    const storedWithoutHandOver = Boolean(post.generation_id && existingBundle && existingBundle.allow_remix !== true);
    // A copy of one of the creation's inputs that the stored recipe holds and this save leaves out
    // (the review of phase 2): the creator removed that file, as an older composer does too by
    // deleting its item, and the live hand-over would put it back for every remix.
    const dropsStoredInputCopy = (() => {
      if (!post.generation_id || !liveBundle || !parsedResourceBundle?.resources?.allowRemix) return false;
      const kept = new Set(
        normalizePostResourceItems(parsedResourceBundle.resources.items, parsedResourceBundle.resources)
          .flatMap((item) => (item.storagePath ? [item.storagePath] : [])),
      );
      return normalizePostResourceItems(liveBundle.resource_items, buildStoredBundleForQualityCheck(liveBundle).resources)
        .some((item) => isCreationReferenceCopyPath(item.storagePath, post.generation_id) && !kept.has(item.storagePath!));
    })();
    // A recipe the creator took inputs out of hands none of the creation's inputs to a remix (the
    // hand-over gives every input, the removed ones too): a remix restores its copies instead.
    const submittedResourceBundle = (storedWithoutHandOver || leftOutReferenceIds.size > 0 || dropsStoredInputCopy)
      && parsedResourceBundle?.resources?.allowRemix
      ? { ...parsedResourceBundle, resources: { ...parsedResourceBundle.resources, allowRemix: false } }
      : parsedResourceBundle;
    // The stored recipe handed every input over live, and this save turns that off (an input removed):
    // the inputs still in it are copied into the recipe instead, so neither its buyers nor future ones
    // lose them (the re-review of the max review's fixes).
    const turnsHandOverOff = Boolean(post.generation_id)
      && existingBundle?.allow_remix === true
      && Boolean(parsedResourceBundle?.resources?.allowRemix)
      && submittedResourceBundle?.resources?.allowRemix === false;
    // A creation's recipe, as the publish makes it (#677's review): its exact
    // prompt where it has no prompt item of its own, and the saved inputs the
    // creator asked for, planned with no byte moved yet. Then the recipe, those
    // included, is validated as one; the inputs are copied last, below.
    const savesCreationRecipe = Boolean(post.generation_id)
      && hasResourceBundlePayload
      && Boolean(submittedResourceBundle && submittedResourceBundle.accessMode !== 'none');
    const creationRecipeSource = savesCreationRecipe && post.generation_id
      ? await resolvedDependencies.loadCreationRecipeSource(adminSupabase, post.generation_id)
      : null;
    const recipePreparation = await prepareCreationRecipeBundle({
      supabase: adminSupabase,
      ownerUserId,
      bundle: submittedResourceBundle,
      creation: post.generation_id && creationRecipeSource
        ? { id: post.generation_id, prompt: creationRecipeSource.prompt }
        : null,
      includeReferences: body.includeGenerationReferences === true || turnsHandOverOff,
      ...(leftOutReferenceIds.size > 0 ? { exceptRowIds: leftOutReferenceIds } : {}),
      mayShareCreation: creationMaySharePostInputs(creationRecipeSource),
      // A recipe people have or had gains no prompt from here (#677's
      // re-reviews): an older composer sends the recipe back on every save, a
      // caption fix included, and the prompt would reach them as a revision
      // nobody saw. Such a recipe stays as sold, retired rows too, since a save
      // takes the same row up again.
      addsCreationPrompt: !recipeHasHolders(existingBundle),
      // A copy the stored recipe keeps is in place already: saving again
      // copies none of it a second time.
      storedItems: liveBundle
        ? normalizePostResourceItems(liveBundle.resource_items, buildStoredBundleForQualityCheck(liveBundle).resources)
        : [],
      mediaKeys: availableMediaKeys,
      dependencies: { planGenerationReferenceCopies: resolvedDependencies.planGenerationReferenceCopies },
    });
    if (!recipePreparation.ok) {
      return { ok: false, status: recipePreparation.status, body: { error: recipePreparation.error } };
    }
    let resourceBundle = recipePreparation.bundle;
    // Measured on what the client wrote; the server's own items are not its text.
    const resourceBundleLengthError = hasResourceBundlePayload
      ? getPostResourceBundleLengthError(
          submittedResourceBundle,
          existingBundle ? buildStoredBundleForQualityCheck(existingBundle) : null,
        )
      : null;
    if (resourceBundleLengthError) {
      return { ok: false, status: 400, body: resourceBundleLengthError };
    }

    // The client's own files: the copies of the creation's inputs are the server's.
    const canonicalResourceFilePaths: string[] = [];
    const resourceConsumptionClaims: UploadConsumptionClaim[] = [];
    if (hasResourceBundlePayload && submittedResourceBundle) {
      const resourceFilePaths = Array.from(new Set([
        ...normalizePostResourceAttachments(submittedResourceBundle.resources?.attachments)
          .filter((attachment) => attachment.kind === 'file' && attachment.storagePath)
          .map((attachment) => attachment.storagePath as string),
        ...normalizePostResourceItems(submittedResourceBundle.resources?.items, submittedResourceBundle.resources)
          .filter((item) => item.storagePath)
          .map((item) => item.storagePath as string),
      ]));

      for (const submittedPath of resourceFilePaths) {
        const canonicalPath = parseCanonicalStorageObjectPath(submittedPath, {
          ownerUserId,
        });
        if (!canonicalPath) {
          return {
            ok: false,
            status: 400,
            body: { error: 'Resource files must belong to the authenticated user.' },
          };
        }
        canonicalResourceFilePaths.push(canonicalPath);
      }
    }

    const nextBody = Object.prototype.hasOwnProperty.call(body, 'body') ? normalizeBody(body.body) : post.body;
    if (post.post_format === 'text' && !nextBody) {
      return { ok: false, status: 400, body: { error: 'Text posts need a note or tip to save.' } };
    }
    // Checked only when this request changes the text, as the title is below:
    // composers PATCH the whole draft, and edits went unchecked until now, so a
    // longer text already stored must not block a change to another field.
    if (nextBody && nextBody !== post.body && nextBody.length > BODY_MAX_LENGTH) {
      return {
        ok: false,
        status: 400,
        body: { error: `Post text is limited to ${BODY_MAX_LENGTH} characters.`, field: 'body' },
      };
    }

    const requestedVisibility = normalizeVisibility(body.visibility);
    const nextVisibility = requestedVisibility ?? normalizeVisibility(post.visibility) ?? 'private';
    // The bar this save's content is held to (review, 2026-11-17). A save that
    // names no visibility leaves the stored one, which another request may have
    // made public since this one read the post, so it is checked as a public
    // save unless it says private: the safety check, a remix's recipe terms and
    // the marketplace quality gate below. The composers always name one.
    //
    // A save that asks for a post shared by link ("Anyone with the link", owner
    // 2026-12-02) is on show to whoever holds the link, so it keeps the safety
    // check; it is listed nowhere, so the listing rules (the marketplace
    // quality gate with its claimed handle and name) wait until it goes public.
    // Its recipe is on offer from the link (decision D5, 2026-12-04), so a
    // recipe it carries keeps a remix's recipe terms, below.
    const checkedAsShown = requestedVisibility !== 'private';
    const checkedAsPublic = checkedAsShown && requestedVisibility !== 'unlisted';

    const nextCategory =
      post.post_format === 'text'
        ? 'text'
        : submittedMediaItems?.[0]
          ? submittedMediaItems[0].source === 'existing'
            ? submittedMediaItems[0].row.media_kind
            : submittedMediaItems[0].mediaKind
        : Object.prototype.hasOwnProperty.call(body, 'category') && isShowcaseItemCategory(body.category as string)
          ? body.category
          : post.category;
    const submittedTitle = Object.prototype.hasOwnProperty.call(body, 'title') ? normalizeText(body.title) : post.title;
    // The owner read APIs substitute "Untitled post"/"Untitled note" for an
    // empty title, and both composers PATCH the whole hydrated draft back, so
    // the display fallback round-trips into a stored title — which the
    // marketplace placeholder gate then rejects on every public save. An exact
    // fallback echoed over an empty stored title means "unchanged".
    const titleAsGiven = submittedTitle && !normalizeText(post.title) && isOwnerPostTitleFallback(submittedTitle)
      ? post.title
      : submittedTitle;
    // Grandfathered: the cap applies only when this request actually changes the
    // title. Both composers PATCH the whole draft rather than a sparse patch, so
    // without the equality check a post written before the limit existed would
    // become unsavable — its author could not fix a typo in the description
    // without first rewriting a title that was legal when they wrote it.
    if (titleAsGiven && titleAsGiven !== post.title && titleAsGiven.length > TITLE_MAX_LENGTH) {
      return {
        ok: false,
        status: 400,
        body: { error: `Titles are limited to ${TITLE_MAX_LENGTH} characters.`, field: 'title' },
      };
    }
    const nextDescription = Object.prototype.hasOwnProperty.call(body, 'description')
      ? normalizeText(body.description)
      : post.description;
    // Grandfathered as the title is: only a changed description is held to the
    // cap. Both sides are trimmed, as a submitted one is, because an older row
    // may keep whitespace and a save that leaves the field out carries it.
    if (
      nextDescription
      && normalizeText(nextDescription) !== normalizeText(post.description)
      && nextDescription.length > DESCRIPTION_MAX_LENGTH
    ) {
      return {
        ok: false,
        status: 400,
        body: { error: `Descriptions are limited to ${DESCRIPTION_MAX_LENGTH} characters.`, field: 'description' },
      };
    }
    // A paid recipe keeps the creation's prompt private, so a title cut from it
    // is stored as the recipe's kind title, the swap both composers make; a free
    // one hands its prompt to anyone, so its title may be cut from it (owner,
    // 2026-10-29). The recipe this save leaves on the post counts: the one it
    // sends, else the stored one, which a visibility change republishes with the
    // post. A post with no creation has no prompt of its own to cut a title from.
    // A version of someone's paid recipe shared by link has no live recipe to
    // hold its prompt back, so its terms keep the prompt out of the title, as
    // publish does (`paidVersionSharedByLink` there).
    const promptPrivateAfterSave = recipeKeepsPromptPrivate(hasResourceBundlePayload
      ? resourceBundle?.accessMode
      : liveBundle?.access_mode)
      || (nextVisibility === 'unlisted' && post.remix_recipe_mode === 'paid');
    let nextTitle = titleAsGiven;
    if (promptPrivateAfterSave && titleAsGiven && post.generation_id) {
      let titleSource: CreationTitleSource | null = null;
      try {
        titleSource = await resolvedDependencies.loadGenerationTitleSource(adminSupabase, post.generation_id);
      } catch (error) {
        // The composers hold the same rule, so a save is not refused for a
        // read that failed; the title goes as it was given.
        logBackendWarning('post_update_title_source_unavailable', { postId, error });
      }
      nextTitle = titleForRecipePost({
        title: titleAsGiven,
        promptPrivate: true,
        // The kind is named as the post is filed: a creation stored without a
        // category would otherwise read as an image.
        source: titleSource
          ? { ...titleSource, category: typeof nextCategory === 'string' ? nextCategory : titleSource.category }
          : null,
      });
    }
    const titleReplacedForRecipe = nextTitle !== titleAsGiven;
    // A stored recipe that a move to public would list, graded before the save
    // so the save is refused where the posts trigger would otherwise take it
    // off sale without a word: one that people hold, and one on offer from a
    // link-only post (decision D5; PR 1031's review, 2026-12-04), which was
    // never graded and which the trigger makes a draft if it fails the listing
    // check. Refused, the post stays link-only and keeps its recipe on offer.
    // A draft has nothing to lose: it stays a draft until fixed, as a private
    // post's does.
    const storedRecipeOnOfferByLink = post.visibility === 'unlisted'
      && liveBundle?.status === 'published'
      && liveBundle.access_mode !== 'none';
    const frozenSoldBundleForRepublish = checkedAsPublic
      && !hasResourceBundlePayload
      && liveBundle
      && (recipeHasHolders(liveBundle) || storedRecipeOnOfferByLink)
      ? buildStoredBundleForQualityCheck(liveBundle)
      : null;
    const bundleForPublicValidation = hasResourceBundlePayload
      ? resourceBundle
      : frozenSoldBundleForRepublish;
    // The posts trigger republishes a stored recipe with the post when it
    // passes the quality gate, so a visibility change alone can expose text
    // that was saved while the post was private and never safety-checked.
    // Check whatever recipe would travel with the post, not only a resubmitted
    // or sold one.
    const bundleForSafetyCheck = hasResourceBundlePayload
      ? resourceBundle
      : liveBundle && liveBundle.access_mode !== 'none'
        ? buildStoredBundleForQualityCheck(liveBundle)
        : null;
    // A remix's recipe keeps the terms of the post it remixed (owner,
    // 2026-11-05), held as publish holds them: the recipe this save leaves on a
    // public post, sent or stored, must be paid for a version of a paid recipe
    // and must not be for a remix of a free one. Read from the post, which keeps
    // its creation's terms after the creation is deleted
    // (`copy_generation_remix_terms_to_post`). Held where the save sends a
    // recipe or makes the post public: a caption fix on a post that already
    // breaks them (made before this rule) is not refused, and Remix and free
    // claims stay closed on such a post meanwhile (remix-access.ts and the free
    // unlock).
    //
    // A save that shares the post by link puts its recipe on offer too
    // (decision D5, 2026-12-04), so a recipe it carries is held the same way:
    // no free recipe on a version of a paid one, no paid recipe on a remix of
    // a free one. With no recipe it is held to nothing: a version of a paid
    // recipe may be shown by link, and has no Remix until a paid recipe is
    // live on it (`paidTermsCloseRemix`).
    const recipeAccessOnSave = hasResourceBundlePayload ? resourceBundle?.accessMode : liveBundle?.access_mode;
    const termsHeldAsPublic = checkedAsPublic && (hasResourceBundlePayload || post.visibility !== 'public');
    const termsHeldByLink = requestedVisibility === 'unlisted'
      && (hasResourceBundlePayload || post.visibility !== 'unlisted')
      && (recipeAccessOnSave === 'free' || recipeAccessOnSave === 'paid');
    // A creation may also be in a post of several creations (owner, 2026-12-22), whose recipe is
    // free and holds this creation's exact prompt: its own post sells no recipe while such a post
    // holds it, and is not put on show while moderation has one of them down
    // (`refuseOwnPostOverPostsOfSeveral`). Held where the save sends a recipe or puts the post on
    // show, as the terms above are.
    //
    // "On show" is what this save itself asks for (third review, finding 7): a visibility it
    // names, wider than the stored one. Private to a link or to public, and a link to public,
    // which takes a post its link holders saw into the feeds and search. A save that names none
    // leaves the post where it is, so it is asked nothing here: held as a public save, as the
    // content check holds it, it was refused for a post that stayed private.
    const storedVisibility = normalizeVisibility(post.visibility) ?? 'private';
    const putsOnShow = (requestedVisibility === 'public' && storedVisibility !== 'public')
      || (requestedVisibility === 'unlisted' && storedVisibility === 'private');
    const elsewhereRefusal = await refuseOwnPostOverPostsOfSeveral(adminSupabase, {
      generationId: post.generation_id,
      sellsRecipe: recipeAccessOnSave === 'paid' && (hasResourceBundlePayload || putsOnShow),
      goesOnShow: putsOnShow,
    });
    if (elsewhereRefusal) return elsewhereRefusal;
    // The post of several itself going on show: asked of each creation it holds, as its create
    // asked (second review, finding 2). A private one made before a take-down went on show after.
    if (putsOnShow && holdsCreationItems) {
      const showingRefusal = await refuseShowingPostOfSeveral(adminSupabase, postId);
      if (showingRefusal) return showingRefusal;
    }
    if (termsHeldAsPublic || termsHeldByLink) {
      const remixTermsRefusal = getRemixRecipeTermsRefusalBody(
        { mode: isRemixRecipeMode(post.remix_recipe_mode) ? post.remix_recipe_mode : null },
        recipeAccessOnSave,
      );
      if (remixTermsRefusal) {
        return { ok: false, status: 400, body: remixTermsRefusal };
      }
    }
    let projectItems: Awaited<ReturnType<typeof loadProjectItems>> = [];
    if (isProject && checkedAsShown) {
      try {
        projectItems = await loadProjectItems(adminSupabase, postId);
      } catch (error) {
        logBackendError('failed_to_read_project_items', { error, postId });
        return { ok: false, status: 500, body: { error: 'Could not check this post. Try again.' } };
      }
    }
    const shotTitles = projectItems.flatMap((item) => item.shotTitle ?? []);
    const safetyViolation = checkedAsShown
      ? getPublicUgcSafetyViolation({
          title: nextTitle,
          description: nextDescription,
          body: nextBody,
          prompt: post.prompt,
          shotTitles,
          ...getPublicUgcRecipeTextFields(bundleForSafetyCheck),
        })
      : null;
    if (safetyViolation) {
      return {
        ok: false,
        status: 400,
        body: {
          error: PUBLIC_UGC_SAFETY_ERROR,
          field: safetyViolation.field,
        },
      };
    }
    const sourceToolCatalog = await resolvedDependencies.listSourceToolsCatalog();

    if (body.isNsfw !== undefined && typeof body.isNsfw !== 'boolean') {
      return { ok: false, status: 400, body: { error: 'isNsfw must be a boolean.' } };
    }
    let nextIsNsfw = typeof body.isNsfw === 'boolean' ? body.isNsfw : post.is_nsfw === true;
    const updatePayload: Record<string, unknown> = {
      // Each written only when the save names it (review, 2026-11-17): the update keeps the stored
      // value of a key left out, so a save that names neither never puts back what another device
      // changed since this request read the post (a post made private again made public, a covered
      // one uncovered). Both composers send both; a visibility toggle sends its visibility alone.
      // An unlisted post ("Anyone with the link", owner 2026-12-02) stays unlisted through a save
      // that names no visibility.
      ...(typeof body.isNsfw === 'boolean' ? { is_nsfw: body.isNsfw } : {}),
      ...(requestedVisibility !== null || nextVisibility !== post.visibility ? { visibility: nextVisibility } : {}),
      category: nextCategory,
      // Written only when sent (remix plan, phase 2): an older composer's save keeps the post's own.
      ...(typeof body.allowRemixes === 'boolean' ? { remixes_allowed: body.allowRemixes } : {}),
    };
    // A post that stays out of private and OpenAI rates sexual, or that it could
    // not check, stays mature whatever the save asked (owner, 2026-11-30;
    // `post-content-moderation`): a creator cannot uncover one, nor make a private
    // one public uncovered. Read before the creation's showcase copy is made,
    // which is private when mature. A save that only retitles a post already on
    // show is read for its words alone, and one that changes nothing it shows is
    // not read at all.
    const startsShowing = normalizeVisibility(post.visibility) === 'private' && nextVisibility !== 'private';
    const uncovering = post.is_nsfw === true && !nextIsNsfw;
    const wordsChanged = ['title', 'description', 'body'].some((key) => Object.prototype.hasOwnProperty.call(body, key));
    if (nextVisibility !== 'private' && (startsShowing || uncovering || wordsChanged)) {
      // A post staying mature is read from its words, for minors alone.
      const minorsOnly = nextIsNsfw;
      // A post of several creations is read with each creation's prompt, as a single
      // creation's post is with its own (`post.prompt`): it has none itself.
      let creationPrompts: string[] = [];
      if (holdsCreationItems) {
        try {
          creationPrompts = await loadPostCreationPrompts(adminSupabase, postId);
        } catch (error) {
          logBackendError('failed_to_read_post_creation_prompts', { error, postId });
          return { ok: false, status: 500, body: { error: 'Could not check this post. Try again.' } };
        }
      }
      const contentCheck = await resolvedDependencies.checkPostContent({
        adminSupabase,
        texts: [nextTitle, nextDescription, nextBody, post.prompt, ...creationPrompts, ...shotTitles],
        context: { postId, userId: ownerUserId },
        minorsOnly,
      });
      if (contentCheck.minors) {
        // Never live, mature or not: the moderators read the log, and a post
        // already on show is hidden rather than left as it was.
        logBackendError('post_content_moderation_minors', { postId, userId: ownerUserId });
        // Unlisted counts as on show here: anyone with its link can open it.
        if (post.visibility !== 'private' && !post.archived_at) {
          await hidePostRatedAboutMinors(adminSupabase, postId, { userId: ownerUserId });
        }
        return { ok: false, status: 400, body: { error: POST_CONTENT_REFUSED_MESSAGE } };
      }
      if (!minorsOnly && postNeedsCover(contentCheck)) {
        nextIsNsfw = true;
        updatePayload.is_nsfw = true;
      }
    }

    if (Object.prototype.hasOwnProperty.call(body, 'title') || titleReplacedForRecipe) {
      updatePayload.title = nextTitle;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'description')) {
      updatePayload.description = nextDescription;
    }
    if (Object.prototype.hasOwnProperty.call(body, 'body')) {
      updatePayload.body = nextBody;
      updatePayload.post_format = nextBody ? (post.post_format === 'media' ? 'mixed' : post.post_format) : post.post_format;
    }
    const hasSourceToolsPayload = Object.prototype.hasOwnProperty.call(body, 'sourceTools');
    let sourceToolsValidationError: string | null = null;
    const sourceTools = (() => {
      if (hasSourceToolsPayload) {
        if (!Array.isArray(body.sourceTools)) {
          return null;
        }
        const validationError = validateSourceToolSelections(body.sourceTools);
        if (validationError) {
          sourceToolsValidationError = validationError;
          return [];
        }
        return normalizeSourceToolSelectionsWithCatalog(sourceToolCatalog, body.sourceTools);
      }
      if (
        Object.prototype.hasOwnProperty.call(body, 'sourceTool') ||
        Object.prototype.hasOwnProperty.call(body, 'sourceToolSlug')
      ) {
        const normalized = normalizeSourceToolInputWithCatalog(sourceToolCatalog, {
          label: Object.prototype.hasOwnProperty.call(body, 'sourceTool') ? normalizeText(body.sourceTool) : post.source_tool,
          slug: normalizeText(body.sourceToolSlug),
        });
        if (normalized.label) {
          return [{ toolLabel: normalized.label, toolSlug: normalized.slug }];
        }
      }
      return [];
    })();

    if (sourceTools === null) {
      return { ok: false, status: 400, body: { error: 'Source tool metadata is invalid.' } };
    }
    if (sourceToolsValidationError) {
      return {
        ok: false,
        status: 400,
        body: {
          error: sourceToolsValidationError,
          field: 'sourceTools',
        },
      };
    }

    if (hasSourceToolsPayload) {
      updatePayload.source_tool = sourceTools[0]?.toolLabel ?? null;
      updatePayload.source_tool_slug = sourceTools[0]?.toolSlug ?? null;
    } else if (sourceTools.length > 0) {
      updatePayload.source_tool = sourceTools[0].toolLabel;
      updatePayload.source_tool_slug = sourceTools[0].toolSlug;
    } else if (
      Object.prototype.hasOwnProperty.call(body, 'sourceTool') ||
      Object.prototype.hasOwnProperty.call(body, 'sourceToolSlug')
    ) {
      const normalizedSourceTool = normalizeSourceToolInputWithCatalog(sourceToolCatalog, {
        label: Object.prototype.hasOwnProperty.call(body, 'sourceTool') ? normalizeText(body.sourceTool) : post.source_tool,
        slug: normalizeText(body.sourceToolSlug),
      });
      updatePayload.source_tool = normalizedSourceTool.label;
      updatePayload.source_tool_slug = normalizedSourceTool.slug;
    }

    const marketplaceQualityError = checkedAsPublic
      ? await resolvedDependencies.getMarketplaceQualityErrorForPostBundle({
          supabase: adminSupabase,
          ownerUserId,
          post: {
            title: nextTitle,
            body: nextBody,
            // Checked as the public post it may be, whatever the read said.
            visibility: 'public',
            archivedAt: post.archived_at,
            reviewStatus: post.review_status ?? 'visible',
            showcaseAssetPath: post.showcase_asset_path,
            outputUrl: post.output_url,
          },
          bundle: bundleForPublicValidation,
        })
      : null;

    if (marketplaceQualityError) {
      return {
        ok: false,
        status: isCreatorProfileCheckError(marketplaceQualityError) ? 500 : 400,
        body: {
          error: marketplaceQualityError,
          // What create and publish attach to the same refusal, so a client
          // offers the same way on whichever route refused.
          ...getMarketplaceRefusalFields(marketplaceQualityError),
        },
      };
    }

    // A generation-backed post carries its media in two places: a public
    // derivative while exposed, the owner's durable private copy while not.
    // Moving between them used to be the publish route's job alone, which is
    // why a visibility change from a client that used this route left a
    // private post's media served from the public bucket. The linked
    // generation's exposure (is_public and its public derivative) follows the
    // post inside the update RPC's transaction, through the posts trigger;
    // only its title, caption and durable media location are copied here.
    const generationUpdate: Record<string, unknown> = {};
    // Whose the creation is: the post owner's, or a guest's linked to it.
    let generationOwnerUserId: string | null = null;
    // Going private drops the creation's public media: its copy, and the gallery
    // rows under its folder that older posts serve it from (with no copy path
    // left when only the creation recorded it, and the creation is gone).
    let dropsCreationMedia = false;
    let removableDerivativePath: string | null = null;
    // The derivative this route creates needs the same `post_media` cover row
    // the publish route writes; without it the post falls back to the legacy
    // cover, which signs the owner's private preview on every feed read. This
    // route is not a rare path for that: going private removes the row, so
    // publish -> private -> public through the editor lands right back there.
    let coverMediaToRecord: { showcaseAssetPath: string; category: GenerationShowcaseCategory } | null = null;
    if (creationId) {
      let generation: OwnedGenerationExposureRow | null = null;
      try {
        generation = post.generation_id
          ? await loadOwnedGenerationForPost(adminSupabase, post.generation_id, ownerUserId)
          : await loadDeletedCreationForPost(adminSupabase, post, creationId, ownerUserId);
      } catch (error) {
        logBackendError('failed_to_load_generation_for_post_update', { error });
        return { ok: false, status: 500, body: { error: 'Failed to update post.' } };
      }

      if (generation) {
        generationOwnerUserId = generation.user_id;
        const exposureChanged = nextVisibility !== post.visibility;
        const isExposing = nextVisibility !== 'private';
        // A post that is public but lost its derivative (an older client's
        // private → public) is healed on its next update.
        const needsDerivative = isExposing && (exposureChanged || !post.showcase_asset_path || nextIsNsfw !== (post.is_nsfw === true));

        if (needsDerivative) {
          const outputUrl = generation.output_url ?? post.output_url;
          if (!outputUrl) {
            return { ok: false, status: 400, body: { error: 'This creation has no media to publish yet.' } };
          }
          const showcaseCategory = normalizeGenerationShowcaseCategory(post.category)
            ?? normalizeGenerationShowcaseCategory(generation.category)
            ?? 'image';
          try {
            const showcaseAssetPath = await resolvedDependencies.createGenerationShowcaseDerivative({
              adminSupabase,
              generationId: generation.id,
              // Where the output is read from: the folder of the identity that
              // made it, a linked guest's included, as publish reads it.
              ownerUserId: generation.user_id,
              outputUrl,
              category: showcaseCategory,
              privateMedia: nextIsNsfw,
            });
            updatePayload.showcase_asset_path = showcaseAssetPath;
            coverMediaToRecord = { showcaseAssetPath, category: showcaseCategory };
          } catch (error) {
            logBackendError('failed_to_create_showcase_derivative_for_post_update', { error });
            return {
              ok: false,
              status: 500,
              body: { error: 'The public copy of this creation could not be prepared. The current visibility was kept.' },
            };
          }
        } else if (exposureChanged) {
          // Going private: keep the media reachable for the owner from a
          // durable private location, then drop the public copy once the
          // post row no longer points at it.
          try {
            const durableMedia = await resolvedDependencies.ensureDurableGenerationMedia({
              supabase: adminSupabase,
              generation: {
                id: generation.id,
                userId: generation.user_id,
                model: generation.model,
                category: generation.category,
                outputUrl: generation.output_url,
                showcaseAssetPath: generation.showcase_asset_path,
              },
            });
            if (durableMedia.outputUrl && durableMedia.outputUrl !== post.output_url) {
              updatePayload.output_url = durableMedia.outputUrl;
            }
            if (durableMedia.outputUrl && durableMedia.outputUrl !== generation.output_url) {
              generationUpdate.output_url = durableMedia.outputUrl;
            }
          } catch (error) {
            logBackendError('failed_to_secure_private_generation_media_for_post_update', { error });
            return {
              ok: false,
              status: 500,
              body: { error: 'This post could not be made private because its preview could not be secured. The current visibility was kept.' },
            };
          }
          updatePayload.showcase_asset_path = null;
          removableDerivativePath = generation.showcase_asset_path ?? post.showcase_asset_path ?? null;
          dropsCreationMedia = true;
        }

        // The creation card shows the generation's own title and caption, so
        // they follow the post's whenever the post is edited — private too,
        // or a post retitled while private would show its old name in
        // Creations until the next public save.
        if (Object.prototype.hasOwnProperty.call(body, 'title') || titleReplacedForRecipe) {
          generationUpdate.title = nextTitle;
        }
        if (Object.prototype.hasOwnProperty.call(body, 'description')) {
          generationUpdate.description = nextDescription;
        }
      } else {
        logBackendWarning('post_update_generation_missing', { postId, generationId: creationId });
      }
    }

    let preparedMedia: PreparedEditedPostMedia | null = null;
    if (submittedMediaItems) {
      const preparedResult = await prepareEditedPostMedia({
        adminSupabase,
        ownerUserId,
        postId,
        submittedMediaItems,
        createPostMediaPreview: resolvedDependencies.createPostMediaPreview,
      });
      if (preparedResult.error) {
        return preparedResult.error;
      }
      preparedMedia = preparedResult.prepared;
    }

    try {
      for (const canonicalPath of canonicalResourceFilePaths) {
        const finalization = await finalizeUploadForConsumption(adminSupabase, {
          bucket: POST_RESOURCE_FILES_BUCKET,
          storagePath: canonicalPath,
          userId: ownerUserId,
          disposition: 'preserve',
        });
        if (!finalization.ok) {
          await Promise.all(resourceConsumptionClaims.map((claim) => (
            abortNullableUploadByteConsumption(adminSupabase, claim)
          )));
          if (preparedMedia) {
            await rollbackPreparedEditedPostMedia(adminSupabase, preparedMedia);
          }
          return {
            ok: false,
            status: finalization.status,
            body: { error: finalization.error },
          };
        }
        if (finalization.consumptionClaim) {
          resourceConsumptionClaims.push(finalization.consumptionClaim);
        }
      }
    } catch (error) {
      if (error instanceof DefinitiveSupabaseMutationRejection) {
        await Promise.all(resourceConsumptionClaims.map((claim) => (
          abortNullableUploadByteConsumption(adminSupabase, claim)
        )));
        if (preparedMedia) {
          await rollbackPreparedEditedPostMedia(adminSupabase, preparedMedia);
        }
      }
      throw error;
    }

    // The creation's saved inputs are copied last: every check has passed, and
    // the write is next (#677's review), so a refused save pays for no copy.
    let copiedReferences: CopiedGenerationReferences | null = null;
    if (recipePreparation.pendingCopies.length > 0) {
      copiedReferences = await resolvedDependencies.copyPlannedGenerationReferences({
        supabase: adminSupabase,
        references: recipePreparation.pendingCopies,
      });
      resourceBundle = applyCopiedGenerationReferences(resourceBundle, copiedReferences);
      // A recipe of the inputs alone has nothing left once none could be copied.
      if (
        copiedReferences.failedItemIds.size > 0
        && validatePostResourceBundleInput(resourceBundle, { ownerUserId, mediaKeys: availableMediaKeys })
      ) {
        // The copies made stay: each is at its input's one path, where the
        // next save finds it (#677's re-review).
        await Promise.all(resourceConsumptionClaims.map((claim) => (
          abortNullableUploadByteConsumption(adminSupabase, claim)
        )));
        if (preparedMedia) {
          await rollbackPreparedEditedPostMedia(adminSupabase, preparedMedia);
        }
        return { ok: false, status: 500, body: { error: GENERATION_REFERENCES_NOT_COPIED_ERROR } };
      }
    }

    let updatedPost: Awaited<ReturnType<typeof updatePostWithResourceBundleAtomically>>;
    try {
      if (nextIsNsfw) {
        const replacements = await secureNsfwPostMedia(adminSupabase, postId, ownerUserId);
        // Retained gallery descriptors were prepared before the copy commit.
        // Carry the new paths into the atomic replacement instead of restoring
        // the now-revoked public paths from that earlier snapshot.
        for (const media of preparedMedia?.mediaItems ?? []) {
          for (const key of ['storagePath', 'previewStoragePath', 'displayStoragePath', 'renditionStoragePath', 'teaserStoragePath'] as const) {
            const value = media[key];
            if (value && replacements.has(value)) media[key] = replacements.get(value)!;
          }
        }
      }
      // A project opened up is saved with the shots that were read above: one that holds others by
      // now was not checked as it stands, and is refused (PROJECT_CHANGED).
      updatedPost = isProject && startsShowing
        ? await resolvedDependencies.savePostProjectAtomically({
            supabase: adminSupabase,
            postId,
            ownerUserId,
            items: projectItems,
            baseMediaIds: projectItems.map((item) => item.id),
            patch: updatePayload,
          })
        : await resolvedDependencies.updatePostWithResourceBundleAtomically({
            supabase: adminSupabase,
            postId,
            ownerUserId,
            patch: updatePayload,
            hasBundlePayload: hasResourceBundlePayload,
            bundle: resourceBundle,
            ...(preparedMedia ? { mediaItems: preparedMedia.mediaItems } : {}),
          });
      didMutate = true;
      // A move to private or out of the lists (public to unlisted), or behind
      // the mature cover, takes what was shown out of view; anything else is a
      // change the post's pages take in the background. An edit moves neither
      // the archive nor a moderation hold.
      const postBefore = postPageStateOfRow(post);
      pageChange = classifyPostPageChange(postBefore, {
        ...postBefore,
        visibility: updatedPost.visibility,
        isNsfw: nextIsNsfw,
      });
      pageGenerationId = post.generation_id ?? null;
      pageIsProject = isProject;
      pageMediaRemoved = (preparedMedia?.removedStoragePaths.length ?? 0) > 0;
      // A listed post's title, caption, prompt, recipe or remix button edited:
      // its cached cards drew the old words, so the feeds expire at once rather
      // than serve them once more (review of #918). A post that was not listed
      // had no card; one whose save cannot be told apart counts as edited.
      pageFeedTextChanged = isPostListed(postBefore) && editChangesFeedText({
        before: post,
        patch: updatePayload,
        recipeBefore: liveBundle ? buildStoredBundleForQualityCheck(liveBundle) : null,
        ...(hasResourceBundlePayload ? { recipeAfter: resourceBundle ?? null } : {}),
      });
    } catch (error) {
      if (error instanceof DefinitiveSupabaseMutationRejection) {
        await Promise.all(resourceConsumptionClaims.map((claim) => (
          abortNullableUploadByteConsumption(adminSupabase, claim)
        )));
        if (preparedMedia) {
          await rollbackPreparedEditedPostMedia(adminSupabase, preparedMedia);
        }
        // The copies made for it stay (#677's re-review): each is at its
        // input's one path, where the next save finds it, and a save running
        // beside this one may already name it in its recipe.
      }
      throw error;
    }

    // A remix made public here tells the creator of the post it remixed, as a
    // public publish does, behind the answer and once per creation. Handed off
    // as soon as the change is committed: a step after this that fails answers
    // the edit with an error, and the retry finds the post already public, so
    // an alert left for the end would never go.
    if (updatedPost.visibility === 'public' && post.visibility !== 'public') {
      await sendDeferrableNotification(
        runAfterResponse,
        () => resolvedDependencies.notifyPostedRemix(adminSupabase, { postId }),
      );
    }

    if (creationId && coverMediaToRecord) {
      // Best-effort for the same reason as the publish route: the post is
      // already committed, so a failure here must not report the edit as
      // failed. The post serves the legacy way until a later exposure change.
      try {
        const coverMedia = await resolvedDependencies.ensureGenerationPostCoverMedia({
          adminSupabase,
          postId,
          generationId: creationId,
          category: coverMediaToRecord.category,
          showcaseAssetPath: coverMediaToRecord.showcaseAssetPath,
        });
        if (coverMedia.error) {
          logBackendError('failed_to_record_generation_post_cover_media', { error: coverMedia.error });
        } else {
          // A creation made public here gets its video's feed copy started as a
          // publish does, rather than wait for the sweep's next pass.
          wakeMediaRepairForNewVideoCover({
            coverOutcome: coverMedia.outcome,
            mediaKind: generationCoverMediaKind({
              generationId: creationId,
              category: coverMediaToRecord.category,
              showcaseAssetPath: coverMediaToRecord.showcaseAssetPath,
            }),
            postId,
            runAfterResponse,
            wake: resolvedDependencies.wakeMediaPreviewRepair,
          });
        }
      } catch (coverMediaError) {
        logBackendError('failed_to_record_generation_post_cover_media', { error: coverMediaError });
      }
    }

    // Presentation and the durable media location only. Nothing written here
    // can expose the generation, so a failure is cosmetic, not a leak. A
    // deleted creation has no row to keep in step.
    if (post.generation_id && generationOwnerUserId && Object.keys(generationUpdate).length > 0) {
      const { error: generationError } = await adminSupabase
        .from('generations')
        .update(generationUpdate)
        .eq('id', post.generation_id)
        .eq('user_id', generationOwnerUserId);
      if (generationError) {
        logBackendError('failed_to_sync_generation_after_post_update', { error: generationError });
      }
    }

    // The fast path. The posts trigger queued this derivative when the post
    // dropped it, so a delete that fails here is retried by the
    // showcase-media-revocations job instead of leaving the copy public.
    if (creationId && dropsCreationMedia) {
      const removal = await resolvedDependencies.removeGenerationShowcaseDerivative({
        adminSupabase,
        generationId: creationId,
        showcaseAssetPath: removableDerivativePath,
        postId,
      });
      if (removal.error) {
        logBackendError('failed_to_delete_showcase_derivative_after_post_update', { error: removal.error });
      }
    }

    // The public copies of the post's uploaded media (post-media-public-copies.ts).
    // A post still public first gets the copies its media is missing, which
    // also takes back the copies of what a gallery save kept; then whatever
    // the save queued (its public reading ended, or media it replaced) is
    // removed before the answer. Both were decided in the save's own
    // transaction, so a failure here leaves the job to finish the removal.
    if (updatedPost.visibility === 'public') {
      try {
        await resolvedDependencies.syncPostMediaPublicCopies(adminSupabase, postId);
      } catch (copyError) {
        logBackendWarning('failed_to_copy_public_post_media', { error: copyError });
      }
    }
    try {
      await resolvedDependencies.removeQueuedPostMediaPublicCopies(adminSupabase, { postId });
    } catch (copyRemovalError) {
      logBackendError('failed_to_remove_public_post_media_after_update', { error: copyRemovalError });
    }

    const completedClaims = await completeUploadByteConsumptions(adminSupabase, [
      ...resourceConsumptionClaims,
      ...(preparedMedia?.consumptionClaims ?? []),
    ]);
    if (!completedClaims.ok) {
      return { ok: false, status: 500, body: { error: completedClaims.error } };
    }

    if (preparedMedia) {
      await finalizePreparedEditedPostMedia(
        adminSupabase,
        preparedMedia,
        postId,
        ownerUserId,
        existingBundle?.id ?? null,
      );
    }

    if (hasSourceToolsPayload) {
      try {
        await resolvedDependencies.replacePostSourceTools({
          supabase: adminSupabase,
          postId,
          ownerUserId,
          mediaKind: nextCategory === 'image'
            ? 'image'
            : nextCategory === 'video' || nextCategory === 'motion'
              ? 'video'
              : null,
          sourceTools,
        });
      } catch (sourceToolsError) {
        logBackendError('failed_to_replace_post_source_tools', { error: sourceToolsError });
        const isValidationError = sourceToolsError instanceof PostSourceToolsWriteError
          && sourceToolsError.isValidationError;
        return {
          ok: false,
          status: isValidationError ? 400 : 500,
          body: {
            error: isValidationError ? sourceToolsError.message : 'Failed to save source tool metadata.',
            field: isValidationError ? 'sourceTools' : undefined,
          },
        };
      }
    }

    // replace_post_media deletes and re-inserts every row, so the ids a client
    // holds are stale after any media save; it has to learn the new ones here.
    // The save is already committed, so a failed read leaves them out rather
    // than reporting the edit as failed.
    let savedMediaItems: Array<{ id: string; mediaKey: string }> | null = null;
    try {
      savedMediaItems = (await loadOwnedPostMedia(adminSupabase, postId)).map((row) => ({
        id: row.id,
        mediaKey: normalizePostMediaKey(row.media_key) ?? defaultPostMediaKey(row.sort_order),
      }));
    } catch (mediaReadError) {
      logBackendWarning('failed_to_read_post_media_after_update', { error: mediaReadError });
    }

    // A recipe this save removed (deleted, or retired for the people who have
    // it) is not the post's recipe any more, whatever row the read behind
    // `bundleStatus` found; nor is one retired by an earlier save.
    const removedRecipe = resourceBundle?.accessMode === 'none'
      || (!resourceBundle && Boolean(existingBundle?.retired_at));
    const savedBundleStatus = removedRecipe ? null : updatedPost.bundleStatus;

    // What the server did to the creation's recipe beside what it was sent, for
    // the editor to show: the items it added, and the inputs it could not.
    const recipeReport = savesCreationRecipe && creationRecipeSource && resourceBundle && resourceBundle.accessMode !== 'none'
      ? {
          recipeItemsAdded: readAddedRecipeItems(resourceBundle, recipePreparation.addedItemIds),
          referencesNotCopied: (copiedReferences?.failedItemIds.size ?? 0) + recipePreparation.refusedReferenceCount,
        }
      : {};

    return {
      ok: true,
      body: {
        success: true,
        postId,
        visibility: updatedPost.visibility,
        showcasePath: updatedPost.visibility === 'private' ? null : `/showcase/${postId}`,
        ownerPath: `/post/${postId}/edit`,
        resourceBundlePath:
          savedBundleStatus === 'draft' || updatedPost.visibility === 'private'
            ? `/post/${postId}/edit#recipe`
            : `/showcase/${postId}#recipe`,
        resourceBundleStatus: savedBundleStatus,
        ...(savedMediaItems ? { mediaItems: savedMediaItems } : {}),
        ...recipeReport,
      },
    };
  } catch (error) {
    if (isSoldResourceBundleMutationError(error)) {
      return createSoldResourceBundleLockedResult();
    }
    // The database refused the recipe's title by its own count (#677's
    // re-review): answered as the route's own check answers it, with the
    // code the composers offer "Post without recipe" on. Copies made for the
    // save stay, for the next one.
    if (isDatabaseRecipeTitleRefusal(error)) {
      return { ok: false, status: 400, body: getRecipeTitleRefusalBody() };
    }
    if (readProjectSaveRefusal(error) === 'changed') {
      return { ok: false, status: 409, body: { error: PROJECT_REFUSALS.PROJECT_CHANGED, code: PROJECT_CODES.changed } };
    }
    logBackendError('failed_to_update_owner_post', { error: error });
    if (isMissingPostResourceBundlesSchemaError(error)) {
      return {
        ok: false,
        status: 500,
        body: { error: 'Posts are working, but atomic unlock publishing is not enabled yet. Apply the latest Supabase migrations and try again.' },
      };
    }
    return { ok: false, status: 500, body: { error: 'Failed to update post.' } };
  } finally {
    if (didMutate) {
      if (!pageChange || pageChange.kind === 'removal') {
        invalidateShowcaseFeedCache();
      } else {
        await invalidateShowcaseFeedAndRefreshPostPages(adminSupabase, {
          postId,
          generationId: pageGenerationId,
          creatorId: ownerUserId,
          arrived: pageChange.arrived,
          // Its old files are deleted with this save (`finalizePreparedEditedPostMedia`): a stale
          // copy of its own page would show them broken.
          ...(pageMediaRemoved ? { mediaRemoved: true } : {}),
          ...(pageFeedTextChanged ? { feedTextChanged: true } : {}),
          // Its editor goes back to the project's page once this is saved.
          ...(pageIsProject ? { authorReturnsToPage: true } : {}),
        });
      }
    }
  }
}
