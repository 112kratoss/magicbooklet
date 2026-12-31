import { checkPostContent, hidePostRatedAboutMinors, postNeedsCover, POST_CONTENT_REFUSED_MESSAGE } from '@/lib/post-content-moderation';
import { postMediaStorageBucket } from '@/lib/post-media-storage';
import 'server-only';
import { secureNsfwPostMedia } from '@/lib/nsfw-media-security';
import { logBackendError } from '@/lib/backend-logger';

import type { SupabaseClient } from '@supabase/supabase-js';

import { isOwnOrLinkedAccountId } from '@/lib/account-identity';
import {
  ensureDurableGenerationMedia,
  type CreatedGenerationMediaLocation,
} from '@/lib/durable-generation-media';
import { isAudioModel } from '@/lib/models';
import {
  applyCopiedGenerationReferences,
  copyPlannedGenerationReferences,
  GENERATION_REFERENCES_NOT_COPIED_ERROR,
  getMarketplaceQualityErrorForPostBundle,
  LEFT_OUT_GENERATION_REFERENCES_ERROR,
  loadGenerationInputOrigins,
  planGenerationReferenceCopies,
  prepareCreationRecipeBundle,
  publishGenerationPostWithResourceBundleAtomically,
  readAddedRecipeItems,
  readLeftOutGenerationReferenceIds,
  type CopiedGenerationReferences,
} from '@/lib/post-resource-bundles-server';
import { creationMaySharePostInputs } from '@/lib/generation-input-media';
// The composers' words for a creation's post sent with no recipe (remix plan, phase 2).
import { CREATION_RECIPE_REQUIRED, CREATION_RECIPE_REQUIRED_CODE } from '../../ugc-mobile/lib/creation-recipe/creation-recipe';
import {
  CREATION_ALREADY_POSTED_CODE,
  CREATION_ALREADY_POSTED_MESSAGE,
} from '../../ugc-mobile/lib/post-publish-policy/post-visibility';
import {
  BODY_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  deriveTitleFromBody,
  isMissingPostsSchemaError,
  isMissingPostResourceBundlesSchemaError,
} from '@/lib/posts-server';
import { listSourceToolsCatalog } from '@/lib/source-tools-server';
import { normalizeSourceToolInputWithCatalog } from '@/lib/source-tools';
import { replacePostSourceTools } from '@/lib/post-source-tools-server';
import { buildGenerationPostSourceTools } from '@/lib/generation-post-source-tools';
import { MAGICBOOKLET_SOURCE_KIND, type ShowcaseVisibility } from '@/lib/showcase';
import {
  fetchWithProviderTimeout,
} from '@/lib/provider-fetch';
import { openAllowlistedRemoteMedia } from '@/lib/remote-media-security';
import {
  createGenerationShowcaseDerivative,
  ensureGenerationPostCoverMedia,
  generationCoverMediaKind,
  getCanonicalGenerationShowcaseAssetPath,
  normalizeGenerationShowcaseCategory,
  removeGenerationShowcaseDerivative,
  type GenerationShowcaseCategory,
} from '@/lib/generation-post-media';
import {
  TEMPLATE_RESULT_RECIPE_ERROR,
  getPostResourceBundleLengthError,
  stripDerivedGenerationReferenceItems,
  validatePostResourceBundleInput,
  type PostResourceBundleInput,
  type PostResourceItem,
} from '@/lib/post-resource-bundles';
import { DESCRIPTION_MAX_LENGTH } from '@/lib/post-description-limit';
import {
  getMarketplaceRefusalFields,
  getRecipeTitleRefusalBody,
  isCreatorProfileCheckError,
  isDatabaseRecipeTitleRefusal,
} from '@/lib/marketplace-trust';
import { sanitizePublicPostContent } from '@/lib/post-public-content';
import { recipeKeepsPromptPrivate, titleForRecipePost } from '@/lib/creation-post-title';
import { requestPostEmbedding } from '@/lib/feed-embeddings';
import { classifyPostPageChange, isPostListed, postPageStateOfRow } from '@/lib/public-page-change';
import {
  invalidateShowcaseFeedAndRefreshPostPages,
  invalidateShowcaseFeedCache,
} from '@/lib/showcase-feed-cache';
import { notifyPostedRemix } from '@/lib/completed-remix-notification';
import { sendDeferrableNotification, type RunAfterResponse } from '@/lib/deferrable-notification';
import { wakeMediaPreviewRepair, wakeMediaRepairForNewVideoCover } from '@/lib/media-repair-wake';
import { refuseOwnPostOverPostsOfSeveral } from '@/lib/post-creation-items';
import { EDITED_FILM_RECIPE_ERROR, isEditedFilm } from '@/lib/edited-film';
import { isPresetResultGeneration } from '@/lib/preset-result';
import { isTemplateResultGeneration, shownGenerationModel } from '@/lib/template-result';
import {
  getRemixRecipeTermsRefusalBody,
  loadRemixRecipeTerms,
  REMIX_RECIPE_TERMS_UNREADABLE_ERROR,
} from '@/lib/remix-recipe-terms';
import {
  getPublicUgcRecipeTextFields,
  getPublicUgcSafetyViolation,
  PUBLIC_UGC_SAFETY_ERROR,
} from '@/lib/public-ugc-safety';

type ShowcaseCategory = GenerationShowcaseCategory;

// Tests and the route adapter import this from here.
export { getCanonicalGenerationShowcaseAssetPath };
const MISSING_POST_RESOURCE_BUNDLES_SCHEMA_ERROR =
  'Posts are working, but atomic unlock publishing is not enabled on the connected Supabase project yet. Apply the post resource bundle migrations, including 20260508120000_post_system_marketplace_reliability.sql, and try again.';
// `archived_at` and `moderation_removed_at` say whether anything of the
// creation, its exact prompt or its saved inputs, may go into its recipe
// (`creationMaySharePostInputs`).
const GENERATION_SELECT_WITH_SHOWCASE_ASSET = 'id, user_id, status, model, category, creation_mode, output_url, showcase_asset_path, title, description, prompt, template_run_id, template_run_step_id, preset_version_id, archived_at, moderation_removed_at, share_input_media_for_remix';
// The legacy variant serves schemas that predate `showcase_asset_path`, which
// also predate the template system — so it omits the template columns too and
// such rows publish as ordinary generations.
const GENERATION_SELECT_WITHOUT_SHOWCASE_ASSET = 'id, user_id, status, model, category, output_url, title, description, prompt';

type GenerationRow = {
  id: string;
  share_input_media_for_remix?: boolean | null;
  user_id: string;
  status: string;
  model: string;
  category: string | null;
  creation_mode?: string | null;
  output_url: string | null;
  showcase_asset_path?: string | null;
  title?: string | null;
  description?: string | null;
  prompt?: string | null;
  template_run_id?: string | null;
  template_run_step_id?: string | null;
  preset_version_id?: string | null;
  archived_at?: string | null;
  moderation_removed_at?: string | null;
};

type StoredGenerationBundleRow = {
  access_mode: 'none' | 'free' | 'paid';
  status?: 'draft' | 'published' | null;
  sales_count: number | null;
  // Free unlocks count as unlocks here, as they did while sales_count held them.
  free_unlock_count?: number | null;
  summary: string | null;
  preview_text: string | null;
  prompt_text: string | null;
  notes_markdown: string | null;
  workflow_share_url: string | null;
  workflow_snapshot: unknown;
  attachments: unknown;
  allow_remix: boolean | null;
  price_usd_cents: number | null;
  resource_sections: unknown;
  resource_items: unknown;
};

export type ShowcasePublishRequestBody = {
  isNsfw?: boolean;
  generationId: string;
  isPublic?: boolean;
  /** `unlisted` is "Anyone with the link" (owner, 2026-12-02): stored and answered as asked. */
  visibility?: 'public' | 'unlisted' | 'private';
  title?: string;
  description?: string;
  prompt?: string;
  body?: string;
  category?: string;
  workflowSettings?: unknown;
  exposePromptPublic?: boolean;
  shareInputMediaForRemix?: boolean;
  includeGenerationReferences?: boolean;
  /**
   * The recipe leaves the creator's own uploads out (the web creators' default, owner
   * 2026-10-29): only the references a remix brought from its original go in as files, and
   * where the creation holds any of their own, none is handed to a remix (`allowRemix` off).
   */
  leaveOutOwnGenerationReferences?: boolean;
  /**
   * The saved inputs the creator took out of the recipe with its remove buttons (remix plan,
   * phase 2): never copied, and none of the creation's inputs is then handed to a remix.
   */
  leaveOutGenerationReferenceIds?: string[];
  /**
   * The post's "Allow remixes" (owner, 2026-11-05), on by default. A composer that sends it offers
   * no post of a creation without a recipe, and is held to that (`CREATION_RECIPE_REQUIRED`).
   */
  allowRemixes?: boolean;
  resourceBundle?: PostResourceBundleInput | null;
  /**
   * "Share link" (`creation-share-link-client.ts`, the app's `creation-share-link.ts`): make the
   * post only where the creation has none. Over a post already there nothing is written, and the
   * answer is 409 `CREATION_ALREADY_POSTED` with that post's id and, where it is on show, its link.
   */
  onlyIfUnposted?: boolean;
};

export type ShowcasePublishServiceDependencies = {
  ensureDurableGenerationMedia: typeof ensureDurableGenerationMedia;
  fetchWithProviderTimeout: typeof fetchWithProviderTimeout;
  openAllowlistedRemoteMedia: typeof openAllowlistedRemoteMedia;
  /** Whether a post going public is sexual, and so published mature (`post-content-moderation`). */
  checkPostContent: typeof checkPostContent;
  /** Which of the creation's saved inputs join the recipe, before any byte moves. */
  planGenerationReferenceCopies: typeof planGenerationReferenceCopies;
  /** Their files, copied once every check has passed, right before the write. */
  copyPlannedGenerationReferences: typeof copyPlannedGenerationReferences;
  loadGenerationInputOrigins: typeof loadGenerationInputOrigins;
  validatePostResourceBundleInput: typeof validatePostResourceBundleInput;
  getMarketplaceQualityErrorForPostBundle: typeof getMarketplaceQualityErrorForPostBundle;
  publishGenerationPostWithResourceBundleAtomically: typeof publishGenerationPostWithResourceBundleAtomically;
  deriveTitleFromBody: typeof deriveTitleFromBody;
  isMissingPostsSchemaError: typeof isMissingPostsSchemaError;
  isMissingPostResourceBundlesSchemaError: typeof isMissingPostResourceBundlesSchemaError;
  listSourceToolsCatalog: typeof listSourceToolsCatalog;
  loadFrozenSoldGenerationBundleForQuality: typeof loadFrozenSoldGenerationBundleForQuality;
  loadExistingGenerationPostContent: typeof loadExistingGenerationPostContent;
  /** Whether people have, or had, the recipe of the post the creation already has. */
  loadGenerationRecipeHolders: typeof loadGenerationRecipeHolders;
  ensureGenerationPostCoverMedia: typeof ensureGenerationPostCoverMedia;
  /** Writes the post's Made with rows in place of any it had. */
  replacePostSourceTools: typeof replacePostSourceTools;
  /** Feed v4: asks the `embed-post` function for the published post's embedding. */
  requestPostEmbedding: typeof requestPostEmbedding;
  /** The free or paid terms the creation's run carries as a remix. */
  loadRemixRecipeTerms: typeof loadRemixRecipeTerms;
  /** Tells the creator of the post a public remix credits (owner, 2026-11-05). */
  notifyPostedRemix: typeof notifyPostedRemix;
  /** The visibility of the post the creation already has, null for none. */
  loadGenerationPostVisibility: typeof loadGenerationPostVisibility;
  /** Where the route sends work that need not hold its answer (Next's `after`). */
  runAfterResponse?: RunAfterResponse;
  /**
   * Starts the media repair sweep now rather than at its next scheduled pass,
   * in its own function and under its own job lock (`media-repair-wake.ts`).
   */
  wakeMediaPreviewRepair: () => Promise<unknown>;
};

export type ShowcasePublishServiceResult =
  | {
      ok: true;
      body: {
        success: true;
        isPublic: boolean;
        visibility: ShowcaseVisibility;
        postId: string | null;
        showcasePath: string | null;
        ownerPath: string | null;
        resourceBundlePath: string | null;
        resourceBundleStatus: 'draft' | 'published' | null;
        message: string;
        /**
         * The items the server put into the creation's recipe beside those it
         * was sent: the exact prompt where the recipe had no prompt item, and
         * the saved inputs it was asked for. A composer adopts them into its
         * own. Present when a creation's recipe was saved.
         */
        recipeItemsAdded?: PostResourceItem[];
        /** Saved inputs asked for that are not in the recipe: a copy failed, or the creation shares none. */
        referencesNotCopied?: number;
      };
    }
  | {
      ok: false;
      status: 400 | 403 | 404 | 409 | 500;
      body: {
        error: string;
        field?: string;
        code?: string;
        actionHref?: string;
        actionLabel?: string;
        /** `CREATION_ALREADY_POSTED` alone: the post the creation has, and its link where it is on show. */
        postId?: string;
        visibility?: string;
        showcasePath?: string | null;
      };
    };

function resolveDependencies(
  dependencies: Partial<ShowcasePublishServiceDependencies> | undefined,
): ShowcasePublishServiceDependencies {
  return {
    ensureDurableGenerationMedia: dependencies?.ensureDurableGenerationMedia ?? ensureDurableGenerationMedia,
    fetchWithProviderTimeout: dependencies?.fetchWithProviderTimeout ?? fetchWithProviderTimeout,
    openAllowlistedRemoteMedia:
      dependencies?.openAllowlistedRemoteMedia ?? openAllowlistedRemoteMedia,
    checkPostContent: dependencies?.checkPostContent ?? checkPostContent,
    planGenerationReferenceCopies: dependencies?.planGenerationReferenceCopies ?? planGenerationReferenceCopies,
    copyPlannedGenerationReferences: dependencies?.copyPlannedGenerationReferences ?? copyPlannedGenerationReferences,
    loadGenerationInputOrigins: dependencies?.loadGenerationInputOrigins ?? loadGenerationInputOrigins,
    validatePostResourceBundleInput: dependencies?.validatePostResourceBundleInput ?? validatePostResourceBundleInput,
    getMarketplaceQualityErrorForPostBundle:
      dependencies?.getMarketplaceQualityErrorForPostBundle ?? getMarketplaceQualityErrorForPostBundle,
    publishGenerationPostWithResourceBundleAtomically:
      dependencies?.publishGenerationPostWithResourceBundleAtomically ?? publishGenerationPostWithResourceBundleAtomically,
    deriveTitleFromBody: dependencies?.deriveTitleFromBody ?? deriveTitleFromBody,
    isMissingPostsSchemaError: dependencies?.isMissingPostsSchemaError ?? isMissingPostsSchemaError,
    isMissingPostResourceBundlesSchemaError:
      dependencies?.isMissingPostResourceBundlesSchemaError ?? isMissingPostResourceBundlesSchemaError,
    listSourceToolsCatalog: dependencies?.listSourceToolsCatalog ?? listSourceToolsCatalog,
    loadFrozenSoldGenerationBundleForQuality:
      dependencies?.loadFrozenSoldGenerationBundleForQuality ?? loadFrozenSoldGenerationBundleForQuality,
    loadExistingGenerationPostContent:
      dependencies?.loadExistingGenerationPostContent ?? loadExistingGenerationPostContent,
    loadGenerationRecipeHolders: dependencies?.loadGenerationRecipeHolders ?? loadGenerationRecipeHolders,
    ensureGenerationPostCoverMedia:
      dependencies?.ensureGenerationPostCoverMedia ?? ensureGenerationPostCoverMedia,
    replacePostSourceTools: dependencies?.replacePostSourceTools ?? replacePostSourceTools,
    requestPostEmbedding: dependencies?.requestPostEmbedding ?? requestPostEmbedding,
    loadRemixRecipeTerms: dependencies?.loadRemixRecipeTerms ?? loadRemixRecipeTerms,
    notifyPostedRemix: dependencies?.notifyPostedRemix ?? notifyPostedRemix,
    loadGenerationPostVisibility: dependencies?.loadGenerationPostVisibility ?? loadGenerationPostVisibility,
    runAfterResponse: dependencies?.runAfterResponse,
    wakeMediaPreviewRepair: dependencies?.wakeMediaPreviewRepair ?? wakeMediaPreviewRepair,
  };
}

function detectCategoryFromModel(model: string): ShowcaseCategory {
  if (model.includes('banana')) return 'image';
  if (model === 'kling-3.0/video' || model.includes('/video')) return 'video';
  if (model.startsWith('kling-')) return 'video';
  return 'image';
}

function normalizeTextValue(value: unknown): string | null {
  return typeof value === 'string' ? value.trim() : null;
}

function normalizeRequestedVisibility(value: unknown, legacyIsPublic?: boolean): ShowcaseVisibility {
  // Unlisted is "Anyone with the link" (owner, 2026-12-02, undoing product
  // decision 12 of 2026-10-17): stored as asked. Its page opens for whoever
  // holds the link and it is in no feed, search or profile.
  if (value === 'public' || value === 'private' || value === 'unlisted') {
    return value;
  }

  return legacyIsPublic ? 'public' : 'private';
}

/** A publish whose recipe was the creation's saved inputs alone, none of which could be copied. */
class GenerationReferencesNotCopiedError extends Error {
  constructor() {
    super('The creation’s saved inputs could not be copied into the recipe.');
    this.name = 'GenerationReferencesNotCopiedError';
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

async function loadOwnedGeneration({
  generationId,
  supabase,
}: {
  generationId: string;
  supabase: SupabaseClient;
}): Promise<{
  generation: GenerationRow | null;
  error: unknown;
  hasShowcaseAssetColumn: boolean;
}> {
  let generationQuery = await supabase
    .from('generations')
    .select(GENERATION_SELECT_WITH_SHOWCASE_ASSET)
    .eq('id', generationId)
    .single();

  let hasShowcaseAssetColumn = true;
  if (generationQuery.error?.code === '42703') {
    hasShowcaseAssetColumn = false;
    generationQuery = await supabase
      .from('generations')
      .select(GENERATION_SELECT_WITHOUT_SHOWCASE_ASSET)
      .eq('id', generationId)
      .single();
  }

  return {
    generation: generationQuery.data as GenerationRow | null,
    error: generationQuery.error,
    hasShowcaseAssetColumn,
  };
}

/**
 * The stored recipe a visibility change to public would list, for the listing
 * check to grade before the post is written: one that people hold, and one on
 * offer from a link-only post (decision D5; PR 1031's review, 2026-12-04),
 * which was never graded and which the posts trigger makes a draft if it
 * fails. Graded first, the flip is refused, the post stays link-only and its
 * recipe stays on offer. An unsold draft is none: it stays a draft until
 * fixed, as a private post's does.
 */
async function loadFrozenSoldGenerationBundleForQuality({
  generationId,
  ownerUserId,
  supabase,
}: {
  generationId: string;
  ownerUserId: string;
  supabase: SupabaseClient;
}): Promise<PostResourceBundleInput | null> {
  const { data: post, error: postError } = await supabase
    .from('posts')
    .select('id, visibility')
    .eq('generation_id', generationId)
    .eq('user_id', ownerUserId)
    .maybeSingle();
  if (postError) {
    throw postError;
  }
  if (!post || typeof post.id !== 'string') {
    return null;
  }

  const { data, error } = await supabase
    .from('post_resource_bundles')
    .select(
      'access_mode, status, sales_count, free_unlock_count, summary, preview_text, prompt_text, notes_markdown, workflow_share_url, workflow_snapshot, attachments, allow_remix, price_usd_cents, resource_sections, resource_items',
    )
    .eq('post_id', post.id)
    .eq('owner_user_id', ownerUserId)
    .maybeSingle();
  if (error) {
    throw error;
  }

  const bundle = data as StoredGenerationBundleRow | null;
  if (!bundle || bundle.access_mode === 'none') {
    return null;
  }
  const hasHolders = ((bundle.sales_count ?? 0) + (bundle.free_unlock_count ?? 0)) > 0;
  const onOfferByLink = (post as { visibility?: unknown }).visibility === 'unlisted' && bundle.status === 'published';
  if (!hasHolders && !onOfferByLink) {
    return null;
  }

  return {
    accessMode: bundle.access_mode,
    summary: bundle.summary,
    previewText: bundle.preview_text,
    priceUsdCents: bundle.price_usd_cents,
    resources: {
      promptText: bundle.prompt_text,
      notesMarkdown: bundle.notes_markdown,
      workflowShareUrl: bundle.workflow_share_url,
      workflowSnapshot: bundle.workflow_snapshot ?? null,
      attachments: Array.isArray(bundle.attachments) ? bundle.attachments : [],
      allowRemix: bundle.allow_remix === true,
      sections: Array.isArray(bundle.resource_sections) ? bundle.resource_sections : [],
      items: Array.isArray(bundle.resource_items) ? bundle.resource_items : [],
    } as NonNullable<PostResourceBundleInput['resources']>,
  };
}

/**
 * Whether people have the recipe of the post this creation already has, paid
 * or free, or had it: a recipe removed while people had it is retired, and
 * its row keeps their count. A creation with no post yet has none. Such a
 * recipe gains no exact prompt from a publish, as from an edit (#677's
 * re-reviews): a publish writes over the creation's post as an edit does.
 */
async function loadGenerationRecipeHolders({
  generationId,
  ownerUserId,
  supabase,
}: {
  generationId: string;
  ownerUserId: string;
  supabase: SupabaseClient;
}): Promise<boolean> {
  const { data: post, error: postError } = await supabase
    .from('posts')
    .select('id')
    .eq('generation_id', generationId)
    .eq('user_id', ownerUserId)
    .maybeSingle();
  if (postError) {
    throw postError;
  }
  if (!post || typeof post.id !== 'string') {
    return false;
  }

  const { data, error } = await supabase
    .from('post_resource_bundles')
    .select('sales_count, free_unlock_count')
    .eq('post_id', post.id)
    .eq('owner_user_id', ownerUserId)
    .maybeSingle();
  if (error) {
    throw error;
  }
  const counts = data as { sales_count?: number | null; free_unlock_count?: number | null } | null;
  return Boolean(counts) && ((counts?.sales_count ?? 0) + (counts?.free_unlock_count ?? 0)) > 0;
}

type ExistingGenerationPostContent = {
  is_nsfw?: boolean;
  title: string | null;
  description: string | null;
  prompt: string | null;
  body: string | null;
  category: string | null;
  /** The stored recipe's text, which a visibility flip may publish with the post. */
  resourceBundle: PostResourceBundleInput | null;
};

const STORED_RECIPE_TEXT_COLUMNS = 'access_mode, summary, preview_text, prompt_text, notes_markdown, attachments, resource_sections, resource_items';

type StoredRecipeTextRow = Pick<
  StoredGenerationBundleRow,
  'access_mode' | 'summary' | 'preview_text' | 'prompt_text' | 'notes_markdown' | 'attachments' | 'resource_sections' | 'resource_items'
>;

/** How the post a creation already has stands (its visibility), null for none. */
async function loadGenerationPostVisibility({
  generationId,
  ownerUserId,
  supabase,
}: {
  generationId: string;
  ownerUserId: string;
  supabase: SupabaseClient;
}): Promise<string | null> {
  const { data, error } = await supabase
    .from('posts')
    .select('visibility')
    .eq('generation_id', generationId)
    .eq('user_id', ownerUserId)
    .maybeSingle();
  if (error) throw error;
  return (data as { visibility?: string | null } | null)?.visibility ?? null;
}

/**
 * The content a visibility-only request must carry forward. The post row is
 * written with upsert semantics, so every column this caller does not supply
 * would otherwise be rebuilt from the generation — and the generation never
 * saw the caption, body, or title edits made in the post editor.
 */
async function loadExistingGenerationPostContent({
  generationId,
  ownerUserId,
  supabase,
}: {
  generationId: string;
  ownerUserId: string;
  supabase: SupabaseClient;
}): Promise<ExistingGenerationPostContent | null> {
  const { data, error } = await supabase
    .from('posts')
    .select('id, title, description, prompt, body, category, is_nsfw')
    .eq('generation_id', generationId)
    .eq('user_id', ownerUserId)
    .maybeSingle();
  if (error) {
    throw error;
  }
  const post = data as (Omit<ExistingGenerationPostContent, 'resourceBundle'> & { id: string }) | null;
  if (!post) {
    return null;
  }

  // The posts trigger republishes a stored recipe with the post when it
  // passes the quality gate, so a flip to public can expose recipe text that
  // was saved while the post was private and never safety-checked: its cards,
  // summary and preview as well as the legacy prompt and notes.
  const { data: bundle, error: bundleError } = await supabase
    .from('post_resource_bundles')
    .select(STORED_RECIPE_TEXT_COLUMNS)
    .eq('post_id', post.id)
    .eq('owner_user_id', ownerUserId)
    .maybeSingle();
  if (bundleError) {
    throw bundleError;
  }
  const storedRecipe = bundle as StoredRecipeTextRow | null;

  return {
    is_nsfw: post.is_nsfw,
    title: post.title,
    description: post.description,
    prompt: post.prompt,
    body: post.body,
    category: post.category,
    resourceBundle: storedRecipe
      ? {
          accessMode: storedRecipe.access_mode,
          summary: storedRecipe.summary,
          previewText: storedRecipe.preview_text,
          resources: {
            promptText: storedRecipe.prompt_text,
            notesMarkdown: storedRecipe.notes_markdown,
            attachments: Array.isArray(storedRecipe.attachments) ? storedRecipe.attachments : [],
            sections: Array.isArray(storedRecipe.resource_sections) ? storedRecipe.resource_sections : [],
            items: Array.isArray(storedRecipe.resource_items) ? storedRecipe.resource_items : [],
          } as NonNullable<PostResourceBundleInput['resources']>,
        }
      : null,
  };
}

/**
 * Whether the generation is the canonical deliverable of the viewer's own
 * successful, non-test template run. Anything else that is template-linked —
 * intermediate step outputs, creator test runs, someone else's run — is
 * backend-private and must not be publishable at all.
 */
async function hasCanonicalConsumerRun({
  adminSupabase,
  generationId,
  userId,
}: {
  adminSupabase: SupabaseClient;
  generationId: string;
  userId: string;
}): Promise<boolean> {
  const { data: canonicalRun, error: canonicalRunError } = await adminSupabase
    .from('template_runs')
    .select('id')
    .eq('user_id', userId)
    .eq('status', 'succeeded')
    .eq('is_test', false)
    .eq('result_generation_id', generationId)
    .maybeSingle();

  if (canonicalRunError) {
    logBackendError('failed_to_check_canonical_template_run_for_publish', { error: canonicalRunError });
    return false;
  }

  return Boolean(canonicalRun);
}

export async function publishGenerationToShowcaseForRoute({
  adminSupabase,
  body: requestBody,
  dependencies,
  userId,
}: {
  adminSupabase: SupabaseClient;
  body: ShowcasePublishRequestBody;
  dependencies?: Partial<ShowcasePublishServiceDependencies>;
  userId: string;
}): Promise<ShowcasePublishServiceResult> {
  const resolvedDependencies = resolveDependencies(dependencies);
  const {
    generationId,
    isPublic,
    title,
    description,
    prompt: requestedPrompt,
    body,
    category,
    workflowSettings: requestedWorkflowSettings,
  } = requestBody;

  // Read with the service client on purpose. The authenticated Data API has
  // no SELECT on `generations`
  // (20261031033532_revoke_authenticated_generation_reads.sql), so a
  // user-scoped read is rejected outright — the viewer's own creation would
  // report "not found".
  // Authorization is the explicit ownership check below, the same boundary
  // the template path has always used.
  const generationResult = await loadOwnedGeneration({
    generationId,
    supabase: adminSupabase,
  });

  if (generationResult.error && !generationResult.generation) {
    logBackendError('failed_to_load_generation_for_publish', { error: generationResult.error });
  }

  const generation = generationResult.generation;
  const hasShowcaseAssetColumn = generationResult.hasShowcaseAssetColumn;

  if (!generation) {
    return { ok: false, status: 404, body: { error: 'Generation not found' } };
  }

  // An operator's removal is never republished (the MCP server's review, 2026-11-10): the
  // owner's restore path refuses while it is set, and a publish by id must too. Plain
  // "not found", as the removal itself is not the caller's to read.
  if (generation.moderation_removed_at) {
    return { ok: false, status: 404, body: { error: 'Generation not found' } };
  }

  // A creation made as a guest keeps the guest's id after the guest registers
  // (the merge moves balances only), and Studio lists it through the linked
  // id. The account the guest was linked to publishes it as its own.
  const ownedByCaller = await isOwnOrLinkedAccountId(adminSupabase, userId, generation.user_id);

  // A template-linked generation is backend-private: only the canonical
  // deliverable of the viewer's own successful consumer run may publish, and
  // every other outcome reports plain "not found" rather than disclosing
  // anything about the row (matching the row-level invisibility these
  // generations had under 20260711154500_private_template_generations.sql).
  const isTemplateLinked = isTemplateResultGeneration(generation);
  let isCanonicalTemplateResult = false;

  if (isTemplateLinked) {
    // The run belongs to the identity that owns its result, which may be a
    // guest linked to the caller.
    isCanonicalTemplateResult = ownedByCaller
      && generation.status === 'succeeded'
      && await hasCanonicalConsumerRun({ adminSupabase, generationId, userId: generation.user_id });

    if (!isCanonicalTemplateResult) {
      return { ok: false, status: 404, body: { error: 'Generation not found' } };
    }
  }

  if (!ownedByCaller) {
    return { ok: false, status: 403, body: { error: 'Unauthorized: You do not own this creation' } };
  }

  if (generation.status !== 'succeeded') {
    return { ok: false, status: 400, body: { error: 'Cannot publish a generation that has not succeeded' } };
  }

  // A one-tap template's result is the person's own creation, but its prompt is the template's and
  // was never stored (`generation-preset-scope.ts`), and nobody remixes it: like a template run's
  // result, it shares its media and a caption, never a recipe, free or paid. A film cut in Edit has
  // no prompt either (`edited-film.ts`).
  const isFilm = isEditedFilm(generation);
  const recipeLocked = isCanonicalTemplateResult || isPresetResultGeneration(generation) || isFilm;
  if (
    recipeLocked
    && (
      requestBody.exposePromptPublic === true
      || requestBody.shareInputMediaForRemix === true
      || requestBody.includeGenerationReferences === true
      || (requestBody.resourceBundle?.accessMode !== undefined && requestBody.resourceBundle.accessMode !== 'none')
    )
  ) {
    return {
      ok: false,
      status: 400,
      body: { error: isFilm ? EDITED_FILM_RECIPE_ERROR : TEMPLATE_RESULT_RECIPE_ERROR },
    };
  }

  const requestedVisibility = normalizeRequestedVisibility(requestBody.visibility, isPublic);
  const prompt = recipeLocked ? undefined : requestedPrompt;
  const workflowSettings = recipeLocked ? undefined : requestedWorkflowSettings;
  const effectiveVisibility = requestedVisibility;
  const shouldExposePost = effectiveVisibility !== 'private';
  const effectiveIsPublic = effectiveVisibility === 'public';
  const hasRequestedResourceBundlePayload = !recipeLocked
    && Object.prototype.hasOwnProperty.call(requestBody, 'resourceBundle');
  // Editors echo owner reads back, and reads merge generation-derived
  // reference items in with generation_inputs paths. They are re-derived on
  // every read, so drop them before validation rather than reject the publish.
  const requestedResourceBundle = recipeLocked
    ? null
    : stripDerivedGenerationReferenceItems(requestBody.resourceBundle ?? null);
  const requestedAccessMode = requestedResourceBundle?.accessMode ?? 'none';
  const shouldIncludeGenerationReferences = requestBody.includeGenerationReferences === true;
  if (requestBody.allowRemixes !== undefined && typeof requestBody.allowRemixes !== 'boolean') {
    return { ok: false, status: 400, body: { error: 'allowRemixes must be a boolean.' } };
  }
  const leftOutReferenceIds = readLeftOutGenerationReferenceIds(requestBody.leaveOutGenerationReferenceIds);
  if (!leftOutReferenceIds) {
    return { ok: false, status: 400, body: { error: LEFT_OUT_GENERATION_REFERENCES_ERROR } };
  }
  let effectiveResourceBundle: PostResourceBundleInput | null = requestedResourceBundle;
  // A recipe the creator took inputs out of hands none of the creation's inputs to a remix: the
  // hand-over (`allowRemix`) gives every input, the removed ones too. A remix restores the copies
  // the recipe holds instead.
  if (leftOutReferenceIds.size > 0 && effectiveResourceBundle?.resources?.allowRemix) {
    effectiveResourceBundle = {
      ...effectiveResourceBundle,
      resources: { ...effectiveResourceBundle.resources, allowRemix: false },
    };
  }
  const effectiveHasResourceBundlePayload = hasRequestedResourceBundlePayload;
  // Whose each input is, where the recipe leaves the creator's own out: a remix hands every
  // input of a recipe whose switch is on to whoever opens it, so with any of their own among
  // them the switch goes off, whatever the request said. It decides only what is copied and
  // that switch, so a recipe with neither is not read for it.
  const inputOrigins = requestBody.leaveOutOwnGenerationReferences === true
    && requestedAccessMode !== 'none'
    // By truth, as the switch is stored (`allow_remix: Boolean(...)`).
    && (shouldIncludeGenerationReferences || Boolean(effectiveResourceBundle?.resources?.allowRemix))
    ? await resolvedDependencies.loadGenerationInputOrigins({ supabase: adminSupabase, ownerUserId: userId, generationId })
    : null;
  if (inputOrigins?.hasOwn && effectiveResourceBundle?.resources?.allowRemix) {
    effectiveResourceBundle = {
      ...effectiveResourceBundle,
      resources: { ...effectiveResourceBundle.resources, allowRemix: false },
    };
  }

  // A recipe people have or had gains no exact prompt (#677's re-reviews): the
  // creation's post may already sell one, which this publish writes over. A
  // read that failed counts as held, since the composers send their own card.
  let recipeHasHolders = false;
  if (effectiveHasResourceBundlePayload && requestedAccessMode !== 'none') {
    try {
      recipeHasHolders = await resolvedDependencies.loadGenerationRecipeHolders({
        generationId,
        ownerUserId: userId,
        supabase: adminSupabase,
      });
    } catch (error) {
      logBackendError('failed_to_load_generation_recipe_holders', { error });
      recipeHasHolders = true;
    }
  }

  // The recipe as it will be saved: the creation's exact prompt where it has
  // no prompt item of its own, and the saved inputs asked for, planned with no
  // byte moved yet, then validated as one (#677's review). The inputs are
  // copied last, once every other check has passed.
  const recipePreparation = effectiveHasResourceBundlePayload
    ? await prepareCreationRecipeBundle({
        supabase: adminSupabase,
        ownerUserId: userId,
        bundle: effectiveResourceBundle,
        creation: { id: generationId, prompt: generation.prompt ?? null },
        includeReferences: shouldIncludeGenerationReferences && requestedAccessMode !== 'none',
        mayShareCreation: creationMaySharePostInputs(generation),
        addsCreationPrompt: !recipeHasHolders,
        // All but the creator's own: a remix's references from its original, and the files of the
        // recipe the run remixed, which the copy takes only where they came through that recipe and
        // are still the creator's to read (remix plan, phase 1b; `planGenerationReferenceCopies`).
        ...(inputOrigins
          ? { onlyRowIds: new Set([...inputOrigins.byRowId].flatMap(([rowId, origin]) => (origin !== 'own' ? [rowId] : []))) }
          : {}),
        ...(leftOutReferenceIds.size > 0 ? { exceptRowIds: leftOutReferenceIds } : {}),
        mediaKeys: ['media-1'],
        dependencies: {
          planGenerationReferenceCopies: resolvedDependencies.planGenerationReferenceCopies,
          validatePostResourceBundleInput: resolvedDependencies.validatePostResourceBundleInput,
        },
      })
    : null;
  if (recipePreparation && !recipePreparation.ok) {
    return { ok: false, status: recipePreparation.status, body: { error: recipePreparation.error } };
  }
  if (recipePreparation?.ok) {
    effectiveResourceBundle = recipePreparation.bundle;
  }
  // Measured on what the client wrote; the generation's merged references are
  // the server's own.
  const resourceBundleLengthError = getPostResourceBundleLengthError(requestedResourceBundle);
  if (resourceBundleLengthError) {
    return { ok: false, status: 400, body: resourceBundleLengthError };
  }
  let frozenSoldBundleForRepublish: PostResourceBundleInput | null = null;
  if (effectiveVisibility === 'public' && !effectiveHasResourceBundlePayload && !recipeLocked) {
    try {
      frozenSoldBundleForRepublish = await resolvedDependencies.loadFrozenSoldGenerationBundleForQuality({
        generationId,
        ownerUserId: userId,
        supabase: adminSupabase,
      });
    } catch (error) {
      logBackendError('failed_to_load_frozen_generation_bundle_for_republish', { error });
      return {
        ok: false,
        status: 500,
        body: { error: 'Could not verify the existing package before publishing. Try again.' },
      };
    }
  }
  const bundleForPublicValidation = effectiveHasResourceBundlePayload
    ? effectiveResourceBundle
    : frozenSoldBundleForRepublish;
  // The creation's remix terms (owner, 2026-11-05: paid stays paid), read where
  // the post goes on show (public, or shared by link) or a caller asks for the
  // prompt on the post. A read that fails refuses, so a paid prompt never goes
  // out free by accident.
  let remixTerms: Awaited<ReturnType<typeof loadRemixRecipeTerms>> | null = null;
  if (!recipeLocked && (shouldExposePost || requestBody.exposePromptPublic === true)) {
    try {
      remixTerms = await resolvedDependencies.loadRemixRecipeTerms(adminSupabase, generationId);
    } catch (error) {
      logBackendError('failed_to_load_remix_recipe_terms_for_publish', { error });
      return { ok: false, status: 500, body: { error: REMIX_RECIPE_TERMS_UNREADABLE_ERROR } };
    }
  }
  // "@B posted a remix of your post" is news when the remix goes public, not at
  // every republish of a public one: a remix public before that alert existed
  // has no dedupe record to stop it arriving weeks late. So a public publish
  // asks how its post stood before, and a read that fails sends no alert rather
  // than a late one. Whether the creation is a remix is the alert's to say, from
  // the post's own credit: a creation can carry a credit and no remix terms (one
  // whose source was deleted before those terms were recorded).
  let remixGoesPublic = false;
  if (effectiveVisibility === 'public') {
    try {
      const visibilityBefore = await resolvedDependencies.loadGenerationPostVisibility({
        generationId,
        ownerUserId: userId,
        supabase: adminSupabase,
      });
      remixGoesPublic = visibilityBefore !== 'public';
    } catch (error) {
      logBackendError('failed_to_load_post_visibility_for_remix_alert', { error });
    }
  }
  // A version of someone's paid recipe never shows its prompt on the post, at
  // any visibility: a private post can go public later with a paid recipe.
  const shouldExposePromptPublic = requestBody.exposePromptPublic === true
    && !bundleForPublicValidation
    && remixTerms?.mode !== 'paid';

  if (shouldExposePost && (generation.category === 'audio' || isAudioModel(generation.model))) {
    return { ok: false, status: 400, body: { error: 'Audio generations are not publishable to the showcase yet' } };
  }

  // This endpoint serves two very different callers. Studio flips an existing
  // post's visibility with nothing but { generationId, visibility }, and that
  // must keep working — it is not composing anything. A request that carries
  // post content is a compose submission, and those have to name the post.
  const isComposeSubmission =
    title !== undefined
    || description !== undefined
    || body !== undefined
    || category !== undefined
    || requestBody.resourceBundle !== undefined;

  // A visibility-only request is written through the same upsert as a compose
  // submission, so its post content has to come from the stored post rather
  // than be rebuilt from the generation. The generation never received the
  // body or the edits made while the post was private; falling back to it
  // silently erased them. Refusing the flip beats wiping the caption.
  let existingPost: ExistingGenerationPostContent | null = null;
  if (!isComposeSubmission) {
    try {
      existingPost = await resolvedDependencies.loadExistingGenerationPostContent({
        generationId,
        ownerUserId: userId,
        supabase: adminSupabase,
      });
    } catch (error) {
      logBackendError('failed_to_load_existing_post_for_visibility_change', { error });
      return {
        ok: false,
        status: 500,
        body: { error: 'Could not load the existing post before changing its visibility. Try again.' },
      };
    }
  }

  // A remix's recipe keeps the terms of the post it remixed (owner, 2026-11-05):
  // a version of a paid recipe goes public only with a paid recipe, at a price
  // its creator sets, and a remix of a free one only with a free recipe or none.
  // The recipe that travels with the post is the one this request sends, else
  // the stored one a visibility change republishes. A private post keeps its
  // recipe as a draft and is held to this when it goes public.
  //
  // A post shared by link puts its recipe on offer too (decision D5,
  // 2026-12-04), so the recipe it carries keeps the same terms: no free recipe
  // on a version of a paid one, no paid recipe on a remix of a free one. With
  // no recipe it is held to nothing: a version of a paid recipe may be shown
  // by link, and has no Remix until a paid recipe is live on it
  // (`paidTermsCloseRemix`).
  if ((effectiveVisibility === 'public' || effectiveVisibility === 'unlisted') && remixTerms) {
    const recipeGoingPublic = effectiveHasResourceBundlePayload
      ? effectiveResourceBundle
      : existingPost?.resourceBundle ?? frozenSoldBundleForRepublish;
    const carriesRecipe = recipeGoingPublic?.accessMode === 'free' || recipeGoingPublic?.accessMode === 'paid';
    const remixTermsRefusal = effectiveVisibility === 'public' || carriesRecipe
      ? getRemixRecipeTermsRefusalBody(remixTerms, recipeGoingPublic?.accessMode)
      : null;
    if (remixTermsRefusal) {
      return { ok: false, status: 400, body: remixTermsRefusal };
    }
  }

  // A creation may also be in a post of several creations (owner, 2026-12-22), whose recipe is
  // free and holds this creation's exact prompt. So its own post sells no recipe while such a
  // post holds it, and is not shown while moderation has one of them down
  // (`refuseOwnPostOverPostsOfSeveral`). A paid recipe this publish sends is refused whatever the
  // visibility: a paid draft is on sale the moment the post is shown. One it only leaves in place
  // is asked about where the post stays on show, and read from its row there, since a recipe
  // taken down after a sale keeps its row and sells nothing (second review, finding 3: such a
  // post could not even be made private).
  {
    const storedRecipe = existingPost?.resourceBundle ?? frozenSoldBundleForRepublish;
    const elsewhereRefusal = await refuseOwnPostOverPostsOfSeveral(adminSupabase, {
      generationId,
      sellsRecipe: effectiveHasResourceBundlePayload && effectiveResourceBundle?.accessMode === 'paid',
      keepsStoredPaidRecipe: !effectiveHasResourceBundlePayload && storedRecipe?.accessMode === 'paid',
      goesOnShow: effectiveVisibility === 'public' || effectiveVisibility === 'unlisted',
    });
    if (elsewhereRefusal) return elsewhereRefusal;
  }

  let detectedCategory = normalizeGenerationShowcaseCategory(category)
    ?? normalizeGenerationShowcaseCategory(existingPost?.category)
    ?? normalizeGenerationShowcaseCategory(generation.category);
  if (!detectedCategory && shouldExposePost) {
    detectedCategory = detectCategoryFromModel(generation.model);
  }

  const normalizedBody = normalizeTextValue(body) ?? normalizeTextValue(existingPost?.body);
  const hasRecipe = Boolean(bundleForPublicValidation && bundleForPublicValidation.accessMode !== 'none');
  const isPaidRecipe = bundleForPublicValidation?.accessMode === 'paid';
  const requestedDescription = normalizeTextValue(description);
  // A stored post keeps its own description, an empty one included: one its
  // creator cleared, or that a cleanup cleared, must not be refilled from the
  // generation by a visibility flip. The generation's seeds a new post only.
  const descriptionCandidate = requestedDescription
    ?? (existingPost
      ? normalizeTextValue(existingPost.description)
      : isPaidRecipe ? null : generation.description?.trim() ?? null);
  const sanitizedPublicContent = sanitizePublicPostContent({
    body: normalizedBody ?? '',
    description: descriptionCandidate ?? '',
    hasRecipe,
    isPaidRecipe,
    prompt: normalizeTextValue(prompt) ?? generation.prompt?.trim() ?? '',
  });
  const titleAsGiven =
    normalizeTextValue(title)
    ?? normalizeTextValue(existingPost?.title)
    ?? generation.title?.trim()
    ?? resolvedDependencies.deriveTitleFromBody(sanitizedPublicContent.body || null)
    ?? null;
  // A paid recipe keeps the prompt private, so a title cut from it goes out as
  // the recipe's kind title, the swap both composers make; a free one hands its
  // prompt to anyone, so its title may be cut from it (owner, 2026-10-29). A
  // visibility change republishes the stored recipe with the post, so that one
  // counts too. (A compose request is the whole post and every composer sends its
  // recipe; one that omits it is not read against the stored post here.)
  const recipeForTitle = effectiveHasResourceBundlePayload
    ? effectiveResourceBundle
    : existingPost?.resourceBundle ?? frozenSoldBundleForRepublish;
  // A version of someone's paid recipe may be shared by link with no recipe to
  // hold its prompt back (such a post has no Remix: `remix-access.ts`), so its
  // terms keep the prompt out of the title as a paid recipe would.
  const paidVersionSharedByLink = effectiveVisibility === 'unlisted' && remixTerms?.mode === 'paid';
  const resolvedTitle = titleForRecipePost({
    title: titleAsGiven,
    promptPrivate: recipeKeepsPromptPrivate(recipeForTitle?.accessMode) || paidVersionSharedByLink,
    source: {
      prompt: generation.prompt,
      model: generation.model,
      // As the post is filed: a creation stored without a category is read
      // from its model (`detectCategoryFromModel`), as the composers' is.
      category: detectedCategory ?? generation.category,
      creationMode: generation.creation_mode,
    },
  });
  const titleReplacedForRecipe = resolvedTitle !== titleAsGiven;

  if (isComposeSubmission && !resolvedTitle) {
    return { ok: false, status: 400, body: { error: 'Add a title for your post.', field: 'title' } };
  }

  // Only what the request writes is held to the limits: a visibility flip
  // carries the stored post forward, which may predate them.
  const submittedTitle = normalizeTextValue(title);
  if (submittedTitle && submittedTitle.length > TITLE_MAX_LENGTH) {
    return {
      ok: false,
      status: 400,
      body: { error: `Titles are limited to ${TITLE_MAX_LENGTH} characters.`, field: 'title' },
    };
  }
  const submittedBody = normalizeTextValue(body);
  if (submittedBody && submittedBody.length > BODY_MAX_LENGTH) {
    return {
      ok: false,
      status: 400,
      body: { error: `Post text is limited to ${BODY_MAX_LENGTH} characters.`, field: 'body' },
    };
  }
  const submittedDescription = normalizeTextValue(description);
  if (submittedDescription && submittedDescription.length > DESCRIPTION_MAX_LENGTH) {
    return {
      ok: false,
      status: 400,
      body: { error: `Descriptions are limited to ${DESCRIPTION_MAX_LENGTH} characters.`, field: 'description' },
    };
  }

  const safetyViolation = shouldExposePost
    ? getPublicUgcSafetyViolation({
        title: resolvedTitle,
        description: descriptionCandidate,
        body: normalizedBody,
        // Inspect the originating prompt even when a recipe or privacy choice
        // keeps it out of the public post payload.
        prompt: normalizeTextValue(prompt) ?? generation.prompt?.trim() ?? null,
        // Recipe text is distributed to buyers like the caption is. A compose
        // submission carries it in the request; a visibility-only flip may
        // republish the stored one.
        ...getPublicUgcRecipeTextFields(effectiveResourceBundle ?? existingPost?.resourceBundle),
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

  const marketplaceQualityError = effectiveVisibility === 'public'
    ? await resolvedDependencies.getMarketplaceQualityErrorForPostBundle({
        supabase: adminSupabase,
        ownerUserId: userId,
        post: {
          title: resolvedTitle,
          body: normalizedBody,
          visibility: effectiveVisibility,
          archivedAt: null,
          reviewStatus: 'visible',
          outputUrl: generation.output_url,
          hasMedia: Boolean(generation.output_url),
        },
        bundle: bundleForPublicValidation,
      })
    : null;

  if (marketplaceQualityError) {
    const profileCheckFailed = isCreatorProfileCheckError(marketplaceQualityError);
    return {
      ok: false,
      status: profileCheckFailed ? 500 : 400,
      body: {
        error: marketplaceQualityError,
        ...getMarketplaceRefusalFields(marketplaceQualityError),
      },
    };
  }

  if (requestBody.isNsfw !== undefined && typeof requestBody.isNsfw !== 'boolean') {
    return { ok: false, status: 400, body: { error: 'isNsfw must be a boolean.' } };
  }
  // The post as it stood, which also says what this publish does to the cached pages (below).
  const existingRating = await adminSupabase.from('posts').select('id, is_nsfw, visibility, archived_at, review_status, tombstoned_at').eq('generation_id', generationId).eq('user_id', userId).maybeSingle();
  if (existingRating.error) throw existingRating.error;
  // Share link is offered on a card that reads unposted, and a card can be out of date. Its
  // request carries a title, so it is a compose submission: over a post already there it would
  // rebuild the post from the creation, emptying its body and prompt, and change who can see it
  // with no question asked. It says `onlyIfUnposted`, and nothing is written over a post.
  if (requestBody.onlyIfUnposted !== undefined && typeof requestBody.onlyIfUnposted !== 'boolean') {
    return { ok: false, status: 400, body: { error: 'onlyIfUnposted must be a boolean.' } };
  }
  if (requestBody.onlyIfUnposted === true && existingRating.data && !existingRating.data.tombstoned_at) {
    const stored = existingRating.data;
    const onShow = (stored.visibility === 'public' || stored.visibility === 'unlisted')
      && !stored.archived_at
      && stored.review_status === 'visible';
    return {
      ok: false,
      status: 409,
      body: {
        error: CREATION_ALREADY_POSTED_MESSAGE,
        code: CREATION_ALREADY_POSTED_CODE,
        postId: stored.id,
        visibility: stored.visibility,
        // A post on show has a link to hand out, so the press still ends with one.
        showcasePath: onShow ? `/showcase/${stored.id}` : null,
      },
    };
  }
  // A creation's new post carries its recipe (owner, 2026-11-05; remix plan, phase 2): a composer
  // that sends "Allow remixes" offers no post of a creation without one, and is held to it here.
  // An installed app from before sends no switch and still posts without a recipe until its
  // update reaches it; a post already there (Studio's visibility change, a post made before) keeps
  // what it has, and a creation with nothing to share, no prompt or off public view, is not asked.
  if (
    isComposeSubmission
    && !recipeLocked
    && typeof requestBody.allowRemixes === 'boolean'
    && requestedAccessMode === 'none'
    && !existingRating.data
    && creationMaySharePostInputs(generation)
    && Boolean(generation.prompt?.trim())
  ) {
    return {
      ok: false,
      status: 400,
      body: { error: CREATION_RECIPE_REQUIRED, code: CREATION_RECIPE_REQUIRED_CODE, field: 'resourceBundle' },
    };
  }
  const requestedNsfw = requestBody.isNsfw ?? existingRating.data?.is_nsfw ?? existingPost?.is_nsfw ?? false;
  // A post going public that OpenAI rates sexual is published mature, whatever
  // was asked (owner, 2026-11-30; `post-content-moderation`): the apps' feeds
  // show every post, and the website's generation is open.
  const contentCheck = shouldExposePost
    ? await resolvedDependencies.checkPostContent({
      // Marked mature by its creator: its words, for minors alone.
      minorsOnly: requestedNsfw,
      adminSupabase,
      words: [resolvedTitle, sanitizedPublicContent.description, sanitizedPublicContent.body],
      texts: [generation.prompt],
      context: { generationId, userId },
    })
    : null;
  if (contentCheck?.minors) {
    // Never live, mature or not: the moderators read the log, and a post of this
    // creation already on show is hidden, not left as it was.
    logBackendError('post_content_moderation_minors', { generationId, userId });
    const livePost = existingRating.data;
    if (livePost?.id && livePost.visibility !== 'private' && !livePost.archived_at) {
      await hidePostRatedAboutMinors(adminSupabase, livePost.id, { generationId, userId });
    }
    return { ok: false, status: 400, body: { error: POST_CONTENT_REFUSED_MESSAGE } };
  }
  const isNsfw = requestedNsfw || (contentCheck !== null && postNeedsCover(contentCheck));
  if (isNsfw && existingRating.data) await secureNsfwPostMedia(adminSupabase, existingRating.data.id, userId);
  const updatePayload: { is_public: boolean; [key: string]: unknown } = {
    is_public: effectiveIsPublic && !isNsfw,
    // A link-only post hands its creator's inputs to whoever remixes it from the link, as a public
    // one does (`resolveRemixAccess` decides who that is). A visibility change alone (Studio's
    // switch, an agent's repeat publish_post) names no switch and keeps what the creation has:
    // link-only to public is no reason to stop sharing them. A composer's request says.
    share_input_media_for_remix: shouldExposePost && (
      !isComposeSubmission && requestBody.shareInputMediaForRemix === undefined
        ? generation.share_input_media_for_remix === true
        : requestBody.shareInputMediaForRemix === true
    ),
  };

  let nextShowcaseAssetPath = hasShowcaseAssetColumn ? generation.showcase_asset_path ?? null : null;
  let nextOutputUrl = generation.output_url;
  let createdPrivateMediaLocation: CreatedGenerationMediaLocation | null = null;

  if (shouldExposePost) {
    if (!generation.output_url) {
      return { ok: false, status: 400, body: { error: 'This creation has no media to publish yet' } };
    }

    if (hasShowcaseAssetColumn) {
      nextShowcaseAssetPath = await createGenerationShowcaseDerivative({
        adminSupabase,
        generationId,
        // Where the output is read from: the folder of the identity that made
        // it, a linked guest's included. The copy is filed under the
        // generation, not under an owner.
        ownerUserId: generation.user_id,
        outputUrl: generation.output_url,
        category: detectedCategory ?? 'image',
        openRemoteMedia: resolvedDependencies.openAllowlistedRemoteMedia,
        privateMedia: isNsfw,
      });
      updatePayload.showcase_asset_path = nextShowcaseAssetPath;
    }

    // The creation shows the post's title: a replaced one replaces it there too.
    if (title !== undefined) updatePayload.title = titleReplacedForRecipe ? resolvedTitle : title;
    if (description !== undefined) updatePayload.description = description;
    if (prompt !== undefined) updatePayload.prompt = prompt;
    if (detectedCategory !== undefined) updatePayload.category = detectedCategory;
    if (workflowSettings !== undefined) updatePayload.workflow_settings = workflowSettings;
  } else {
    if (generation.output_url || generation.showcase_asset_path) {
      try {
        const durableMedia = await resolvedDependencies.ensureDurableGenerationMedia({
          supabase: adminSupabase,
          generation: {
            id: generation.id,
            userId: generation.user_id,
            model: generation.model,
            category: generation.category,
            outputUrl: generation.output_url,
            showcaseAssetPath: hasShowcaseAssetColumn ? generation.showcase_asset_path ?? null : null,
          },
        });
        nextOutputUrl = durableMedia.outputUrl;
        createdPrivateMediaLocation = durableMedia.createdLocation;
        if (nextOutputUrl !== generation.output_url) {
          updatePayload.output_url = nextOutputUrl;
        }
      } catch (mediaError) {
        logBackendError('failed_to_secure_private_generation_media', { error: mediaError });
        return {
          ok: false,
          status: 500,
          body: {
            error: 'This post could not be made private because its preview could not be secured. The current visibility was kept.',
          },
        };
      }
    }

    if (hasShowcaseAssetColumn) {
      updatePayload.showcase_asset_path = null;
      nextShowcaseAssetPath = null;
    }
  }

  let postId: string | null = null;
  let resourceBundleStatus: 'draft' | 'published' | null = null;
  const sourceToolCatalog = await resolvedDependencies.listSourceToolsCatalog();
  const normalizedAppSourceTool = normalizeSourceToolInputWithCatalog(sourceToolCatalog, {
    slug: 'magicbooklet',
  });
  const postPayload = {
    // The mature mark (the RPC sets it only when the key is here). On whenever
    // this publish takes the post as covered, sent or read: a post deleted
    // since a read is made again by the upsert, and stays covered as the media
    // secured above are. A stale "on" can only cover a post again. Off only
    // when the request says so: otherwise a post already there keeps its own
    // as it stands at the write, so one covered since the read stays covered,
    // and a new post takes the column's default.
    ...(isNsfw ? { is_nsfw: true } : requestBody.isNsfw === false ? { is_nsfw: false } : {}),
    // The caller's post, whichever of its identities made the creation.
    user_id: userId,
    visibility: effectiveVisibility,
    category: detectedCategory ?? 'image',
    title: resolvedTitle,
    description: sanitizedPublicContent.description || null,
    prompt: shouldExposePromptPublic
      ? normalizeTextValue(prompt) ?? generation.prompt?.trim() ?? null
      : isComposeSubmission || remixTerms?.mode === 'paid'
        ? null
        : normalizeTextValue(existingPost?.prompt) || null,
    body: sanitizedPublicContent.body || null,
    post_format: sanitizedPublicContent.body ? 'mixed' : 'media',
    source_kind: MAGICBOOKLET_SOURCE_KIND,
    source_tool: normalizedAppSourceTool.label ?? 'magicbooklet',
    source_tool_slug: normalizedAppSourceTool.slug ?? 'magicbooklet',
    generation_id: generation.id,
    creation_mode: generation.creation_mode ?? (generation.category === 'motion' ? 'motion' : null),
    showcase_asset_path: nextShowcaseAssetPath,
    output_url: nextOutputUrl,
    // Written only when sent: a visibility change and an older composer leave the post's own.
    ...(typeof requestBody.allowRemixes === 'boolean' && !recipeLocked
      ? { remixes_allowed: requestBody.allowRemixes }
      : {}),
  };

  // The creation's saved inputs are copied last: every check has passed, and
  // the write is next (#677's review), so a refused publish pays for no copy.
  let copiedReferences: CopiedGenerationReferences | null = null;
  try {
    if (recipePreparation?.ok && recipePreparation.pendingCopies.length > 0) {
      copiedReferences = await resolvedDependencies.copyPlannedGenerationReferences({
        supabase: adminSupabase,
        references: recipePreparation.pendingCopies,
      });
      effectiveResourceBundle = applyCopiedGenerationReferences(effectiveResourceBundle, copiedReferences);
      // A recipe of the inputs alone has nothing left once none could be copied.
      if (
        copiedReferences.failedItemIds.size > 0
        && resolvedDependencies.validatePostResourceBundleInput(effectiveResourceBundle, { ownerUserId: userId, mediaKeys: ['media-1'] })
      ) {
        throw new GenerationReferencesNotCopiedError();
      }
    }

    const publishResult = await resolvedDependencies.publishGenerationPostWithResourceBundleAtomically({
      supabase: adminSupabase,
      generationId,
      ownerUserId: userId,
      generationUpdate: updatePayload,
      post: postPayload,
      bundle: effectiveResourceBundle,
      hasBundlePayload: effectiveHasResourceBundlePayload,
    });
    postId = publishResult.postId;
    resourceBundleStatus = publishResult.bundleStatus;
  } catch (postError) {
    // The copies this publish wrote stay where they are, whatever went wrong
    // (#677's re-review): each sits at the one path its input has, so the next
    // save of this recipe finds it there and copies nothing again, and another
    // save running beside this one may already have named it in its recipe.
    // Removing it on a refusal could take the file from under that one.

    if (hasShowcaseAssetColumn && nextShowcaseAssetPath && nextShowcaseAssetPath !== generation.showcase_asset_path) {
      const removableDerivativePath = getCanonicalGenerationShowcaseAssetPath(
        nextShowcaseAssetPath,
        generation.id,
      );
      if (removableDerivativePath) {
        void adminSupabase.storage
          .from(postMediaStorageBucket(removableDerivativePath))
          .remove([removableDerivativePath])
          .catch((storageError) => {
            logBackendError('failed_to_delete_showcase_derivative_after_publish_failure', { error: storageError });
          });
      }
    }

    if (createdPrivateMediaLocation) {
      const cleanupResult = await adminSupabase.storage
        .from(createdPrivateMediaLocation.bucket)
        .remove([createdPrivateMediaLocation.filePath]);
      if (cleanupResult.error) {
        logBackendError('failed_to_delete_private_generation_media_after_publish_failure', { error: cleanupResult.error });
      }
    }

    if (postError instanceof GenerationReferencesNotCopiedError) {
      return { ok: false, status: 500, body: { error: GENERATION_REFERENCES_NOT_COPIED_ERROR } };
    }

    // The database refused the recipe's title by its own count (#677's
    // re-review): answered as the route's own check answers it.
    if (isDatabaseRecipeTitleRefusal(postError)) {
      return { ok: false, status: 400, body: getRecipeTitleRefusalBody() };
    }

    // The database performs this check while holding the bundle row lock, so a
    // checkout racing this request cannot be bypassed by the generation route.
    // In particular, an old composer that submits `{ accessMode: 'none' }`
    // receives a conflict instead of silently delisting a sold package.
    if (isSoldResourceBundleMutationError(postError)) {
      return {
        ok: false,
        status: 409,
        body: {
          error: "People have already unlocked this recipe, so it can't be changed this way.",
          code: 'RESOURCE_BUNDLE_LOCKED',
        },
      };
    }

    if (resolvedDependencies.isMissingPostsSchemaError(postError)) {
      return { ok: false, status: 500, body: { error: 'Failed to sync showcase post' } };
    }

    logBackendError('failed_to_sync_generation_post', { error: postError });
    if (resolvedDependencies.isMissingPostResourceBundlesSchemaError(postError)) {
      return { ok: false, status: 500, body: { error: MISSING_POST_RESOURCE_BUNDLES_SCHEMA_ERROR } };
    }
    return { ok: false, status: 500, body: { error: 'Failed to sync showcase post' } };
  }

  if (shouldExposePost && postId && nextShowcaseAssetPath) {
    // The derivative needs a `post_media` row for the preview, rendition and
    // teaser sweeps to see it; without one the post falls back to the legacy
    // cover, which signs the owner's private preview on every feed read.
    //
    // The post is already committed at this point, so a failure here cannot
    // report the publish as failed — that would tell the owner nothing was
    // published when it was. The post serves the legacy way until a later
    // publish writes the row.
    try {
      const coverMedia = await resolvedDependencies.ensureGenerationPostCoverMedia({
        adminSupabase,
        postId,
        generationId: generation.id,
        // The category the derivative was copied under, so the row and the
        // stored file always agree on image versus video.
        category: detectedCategory ?? 'image',
        showcaseAssetPath: nextShowcaseAssetPath,
      });
      if (coverMedia.error) {
        logBackendError('failed_to_record_generation_post_cover_media', { error: coverMedia.error });
      } else {
        // A video's feed copy starts pending, and until it exists the feed has
        // nothing to play, so the repair sweep is woken behind the answer
        // rather than left to its next pass, up to ten minutes later.
        wakeMediaRepairForNewVideoCover({
          coverOutcome: coverMedia.outcome,
          mediaKind: generationCoverMediaKind({
            generationId: generation.id,
            category: detectedCategory ?? 'image',
            showcaseAssetPath: nextShowcaseAssetPath,
          }),
          postId,
          runAfterResponse: resolvedDependencies.runAfterResponse,
          wake: resolvedDependencies.wakeMediaPreviewRepair,
        });
      }
    } catch (coverMediaError) {
      // A thrown client error must not escape either: everything the caller
      // asked for is already committed.
      logBackendError('failed_to_record_generation_post_cover_media', { error: coverMediaError });
    }
  }

  // The post's Made with, built from the creation (never the request) by a
  // publish that composes the post or creates it; a visibility-only request
  // carries the stored post forward, its rows included. The post is committed
  // by now, so a failed save is only logged, as the cover row's is: the owner's
  // read derives the same row for a post stored without one.
  if (postId && (isComposeSubmission || !existingPost)) {
    try {
      await resolvedDependencies.replacePostSourceTools({
        supabase: adminSupabase,
        postId,
        ownerUserId: userId,
        mediaKind: postPayload.category,
        sourceTools: buildGenerationPostSourceTools(postPayload, shownGenerationModel(generation)),
      });
    } catch (sourceToolsError) {
      logBackendError('failed_to_save_generation_post_source_tools', { error: sourceToolsError });
    }
  }

  // A move to private, out of the lists (public to unlisted) or behind the
  // mature cover takes what was shown out of view: every cached page expires
  // at once. Anything else (a first publish, a move to public, an edit) is
  // refreshed in the background on the pages that draw the post. A publish
  // moves neither the archive nor a moderation hold, so those carry over.
  const postBefore = existingRating.data ? postPageStateOfRow(existingRating.data) : null;
  const pageChange = classifyPostPageChange(postBefore, { ...postBefore, visibility: effectiveVisibility, isNsfw });
  if (pageChange.kind === 'removal' || !postId) {
    invalidateShowcaseFeedCache();
  } else {
    await invalidateShowcaseFeedAndRefreshPostPages(adminSupabase, {
      postId,
      generationId: generation.id,
      creatorId: userId,
      arrived: pageChange.arrived,
      isNew: !existingRating.data,
      // A post already listed is rewritten by the publish (its title, caption,
      // recipe), which is not compared here: its cached cards drew the old
      // words, so the feeds expire at once (review of #918). A first publish or
      // a move to public had no card and stays in the background.
      ...(isPostListed(postBefore) ? { feedTextChanged: true } : {}),
    });
  }

  // A remix posted where everyone can see it tells the creator of the post it
  // remixed, by the remixer's name, behind the answer: when it goes public, and
  // once per creation besides.
  if (remixGoesPublic && postId) {
    const publishedPostId = postId;
    await sendDeferrableNotification(
      resolvedDependencies.runAfterResponse,
      () => resolvedDependencies.notifyPostedRemix(adminSupabase, { postId: publishedPostId }),
    );
  }

  // Feed v4: embed the public post now rather than at the next embeddings run,
  // so it is clustered and checked for near-duplicates within minutes.
  // Fire-and-forget: the request never rejects, gives up after a few seconds,
  // is a no-op without the function's configuration, and the job embeds the
  // post anyway if it is lost — publishing never waits on it or fails by it.
  if (effectiveVisibility === 'public' && postId) {
    const publishedPostId = postId;
    void Promise.resolve()
      .then(() => resolvedDependencies.requestPostEmbedding(publishedPostId))
      .catch((error: unknown) => {
        logBackendError('failed_to_request_post_embedding', { error });
      });
  }

  if (effectiveVisibility === 'private' && hasShowcaseAssetColumn && generation.showcase_asset_path) {
    const removal = await removeGenerationShowcaseDerivative({
      adminSupabase,
      generationId: generation.id,
      showcaseAssetPath: generation.showcase_asset_path,
      postId,
    });
    if (removal.error) {
      logBackendError('failed_to_delete_showcase_derivative_after_unpublish', { error: removal.error });
    }
  }

  // What the server did to the creation's recipe beside what it was sent, for
  // the composer to show: the items it added, and the inputs it could not.
  const recipeReport = recipePreparation?.ok && effectiveResourceBundle && effectiveResourceBundle.accessMode !== 'none'
    ? {
        recipeItemsAdded: readAddedRecipeItems(effectiveResourceBundle, recipePreparation.addedItemIds),
        referencesNotCopied: (copiedReferences?.failedItemIds.size ?? 0) + recipePreparation.refusedReferenceCount,
      }
    : {};

  return {
    ok: true,
    body: {
      success: true,
      isPublic: effectiveIsPublic,
      visibility: effectiveVisibility,
      postId,
      showcasePath: postId && effectiveVisibility !== 'private' ? `/showcase/${postId}` : null,
      ownerPath: postId ? `/post/${postId}/edit` : null,
      resourceBundlePath: postId
        ? resourceBundleStatus === 'draft' || effectiveVisibility === 'private'
          ? `/post/${postId}/edit#recipe`
          : `/showcase/${postId}#recipe`
        : null,
      resourceBundleStatus,
      message:
        effectiveVisibility === 'public'
          ? 'Successfully published to showcase'
          : effectiveVisibility === 'unlisted'
            ? 'Anyone with the link can see this post'
            : 'Saved as a private post',
      ...recipeReport,
    },
  };
}
