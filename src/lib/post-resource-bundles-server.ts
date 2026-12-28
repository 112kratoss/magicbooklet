import { loadNsfwPostIds, hasNsfwReveal } from '@/lib/nsfw-content-server';
import 'server-only';
import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import { copyEach } from '@/lib/copy-each';
import { heldItemsForReferenceCopies, referenceCopiesToMake, sendsUnheldCreationCopies } from '@/lib/recipe-copy-sent-items';

import { unstable_cache } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';

import {
  convertFromUsd,
  formatMoney,
} from '@/lib/currency';
import { getInrFxRates } from '@/lib/inr-fx-rates-server';
import {
  deriveTitleFromBody,
  getPostMediaKind,
  isMissingMarketplaceSchemaError,
  isMissingPostResourceBundlesSchemaError,
  isMissingPostResourceItemsColumnError,
  isMissingPostResourceRetirementColumnError,
  isMissingPostTombstoneColumnError,
  isMissingPostReviewStatusColumnError,
  isMissingPostTextColumnsError,
  isMissingPostsSchemaError,
  normalizeLegacyPostFormat,
  resolvePostMediaUrl,
  type PostMediaRow,
} from '@/lib/posts-server';
import { linkOnlyCreationLendsInputs } from '@/lib/remix-access';
import { getCreatorDisplayName } from '@/lib/profile';
import { sanitizePublicPostContent } from '@/lib/post-public-content';
import { loadBlockedCreatorIds } from '@/lib/moderation-service';
import { loadReadableRecipeFiles, loadWithheldCopies, withholdCopiesOfCreationsOffView } from '@/lib/recipe-copy-access';
import { loadRecipePassOnFolder, recordRecipeCopySource } from '@/lib/recipe-pass-on';
import {
  createServiceClient,
} from '@/lib/server-helpers';
import { throwSupabaseMutationFailure } from '@/lib/upload-byte-admission';
import {
  addPostResourceItemCountsToLockedPreview,
  buildPostResourceBundleLockedPreview,
  getPostResourceItemCounts,
  isMediaPostWithoutCreation,
  normalizePostResourceAttachments,
  normalizePostResourceItems,
  normalizePostResourceSections,
  POST_RESOURCE_MIN_PAID_PRICE_USD_CENTS,
  resolvePostRemixCapability,
  resolveRecipeAllowRemix,
  sanitizePostResourceBundleLockedPreview,
  validatePostResourceBundleInput,
  withoutRecipeRemix,
} from '@/lib/post-resource-bundles';
import { loadPostCreationAnchors } from '@/lib/post-creation-items';
import {
  assessMarketplaceListingQuality,
  CREATOR_PROFILE_CHECK_ERROR,
  getCreatorPublishReadinessError,
  getMarketplaceQualityError,
  getPublicPostQualityError,
  type MarketplaceQualityAssessment,
  type MarketplaceQualityInput,
} from '@/lib/marketplace-trust';
import type {
  MarketplaceCheckoutCurrency,
  MarketplacePriceQuote,
  MarketplaceResourceFilter,
  MarketplaceResourceKindFilter,
  MarketplaceResourceSort,
  PersistedPostResourceBundleAccessMode,
  PostRemixCapability,
  PostRemixTarget,
  PostResourceAttachment,
  PostResourceBundleInput,
  PostResourceBundleLockedPreview,
  PostResourceBundleResources,
  PostResourceBundleStatus,
  PostResourceItem,
  PostResourceItemCounts,
  PostResourceItemRole,
  PostResourceItemType,
  PostResourceRemixUse,
  PostResourceKind,
} from '@/lib/post-resource-bundles';
import { buildGenerationRecipeResourceItems } from '@/lib/generation-paywall';
import {
  buildLegacyGenerationInputMedia,
  GENERATION_INPUT_MEDIA_COLUMNS,
  isRecipeCopyableInputRow,
  loadGenerationInputMediaMap,
  mapGenerationInputMediaRowsWithoutUrls,
  type GenerationInputMediaItem,
  type GenerationInputMediaRow,
} from '@/lib/generation-input-media';
import { fitsPostResourceFilesBucket } from '@/lib/post-resource-file-upload-service';
// One rule for the server and both composers: the exact prompt's item and the
// copies of a creation's saved inputs.
import {
  CREATION_PROMPT_ITEM_ID,
  CREATION_PROMPT_ITEM_TITLE,
  creationReferenceCopyPath,
  creationReferenceItemId,
  creationReferencePathSegment,
  isCreationReferenceCopyOf,
  isLockedCreationPromptItem,
  needsCreationPromptItem,
} from '../../ugc-mobile/lib/creation-recipe/creation-recipe';
import { slugifySourceTool } from '@/lib/source-tools';
import { getUserOwnedStoredMediaLocation, parseCanonicalStorageObjectPath } from '@/lib/storage-ownership';
import { isOwnOrLinkedAccountId, readLinkedAccountIds, resolveLinkedAccountIds } from '@/lib/account-identity';
import {
  generationInputOrigin,
  isRecipeFileInput,
  loadSourceGenerationOwners,
  needsSourceGenerationOwner,
  passesOnRecipeFile,
  recipeFileCopyOf,
  type GenerationInputOrigin,
} from '@/lib/generation-input-origin';
import {
  parseGenerationReferenceCopyPath,
  RECIPE_FILES_BUCKET,
} from '@/lib/recipe-file-paths';
import { loadPostMediaItemsMap, type PostMediaPersistInput } from '@/lib/post-media';
import { isProjectInPrivate } from '@/lib/projects-in-private';
import type { PostWords } from '@/lib/post-words';
import { loadPurchasedProofMedia } from '@/lib/purchased-proof-media';
import type { ProjectRole } from '../../ugc-mobile/lib/post-project-policy/post-project-policy';
import {
  MARKETPLACE_DEFAULT_PAGE_SIZE,
  shouldCacheMarketplaceResourceListBasePage,
} from '@/lib/marketplace-resource-list-cache-policy';
import { MARKETPLACE_RESOURCE_LIST_CACHE_TAG } from '@/lib/marketplace-resource-list-cache';
import { SHOWCASE_FEED_CACHE_TAG } from '@/lib/showcase-feed-cache';
import {
  MAGICBOOKLET_SOURCE_KIND,
  normalizeShowcaseSourceKind,
  type RawShowcaseSourceKind,
  type ShowcaseItemCategory,
  type ShowcaseMediaKind,
  type ShowcaseMediaItem,
  type ShowcasePostFormat,
  type ShowcaseSourceKind,
  type ShowcaseVisibility,
} from '@/lib/showcase';
import {
  normalizeWorkflowGraph,
  serializeWorkflowGraph,
  type WorkflowCanvasGraph,
} from '@/lib/workflow-canvas';

/**
 * 'public'  — anyone: the post must be public, unarchived and moderation-clean.
 * 'entitled'— a buyer reading an unlock they paid for. Private, archived and
 *             tombstoned posts resolve, because a creator delisting or deleting
 *             their post must not retract what someone bought. Moderation state
 *             is still enforced: a hidden post stops resolving for everyone.
 * 'owner'   — the creator: no filtering at all.
 * 'link'    — someone who reached the recipe by its post's own id (decision D5,
 *             2026-12-04): as 'public', and a post shared by link ("Anyone with
 *             the link", stored `unlisted`) resolves too. Only
 *             `getPostResourceBundleDetailByPostId` reads with it, and only for
 *             a caller whose request named the post (`reachedByPostId`): no list
 *             may, or a link-only recipe would be listed.
 */
type LinkedPostScope = 'public' | 'entitled' | 'owner' | 'link';

const BUNDLE_ROW_SELECT =
  'id, post_id, owner_user_id, legacy_asset_id, access_mode, status, title, summary, preview_text, prompt_text, notes_markdown, workflow_share_url, workflow_snapshot, attachments, allow_remix, resource_sections, resource_items, price_usd_cents, sales_count, free_unlock_count, earnings_usd_cents, retired_at, created_at, updated_at';
// Same projection minus `retired_at`, for a database that predates the
// bundle-revisions migration. Without it, one unknown column 500s every bundle
// read instead of degrading to a bundle that simply is not retired.
const BUNDLE_ROW_SELECT_WITHOUT_RETIREMENT = BUNDLE_ROW_SELECT.replace(', retired_at', '');
const BUNDLE_ROW_SELECT_LEGACY =
  'id, post_id, owner_user_id, legacy_asset_id, access_mode, status, title, summary, preview_text, prompt_text, notes_markdown, workflow_share_url, workflow_snapshot, attachments, allow_remix, price_usd_cents, sales_count, earnings_usd_cents, created_at, updated_at';
const POST_RESOURCE_FILES_BUCKET = 'post_resource_files';
const MARKETPLACE_FALLBACK_MIN_BATCH_SIZE = 24;
const MARKETPLACE_FALLBACK_MAX_BATCH_SIZE = 96;
// The missing-RPC path is only a rolling-deploy compatibility bridge. Keep its
// worst-case database and hydration work bounded even for highly selective
// public filters. The normal RPC remains responsible for deep catalog reads.
const MARKETPLACE_FALLBACK_MAX_SCANNED_ROWS = 1_009;

type LinkedPostQueryResult = {
  data: unknown[] | null;
  error: unknown;
};

interface ProfileRow {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
}

interface BundleRow {
  id: string;
  post_id: string;
  owner_user_id: string;
  legacy_asset_id: string | null;
  access_mode: PersistedPostResourceBundleAccessMode;
  status: PostResourceBundleStatus;
  title: string;
  summary: string;
  preview_text: string;
  prompt_text: string | null;
  notes_markdown: string | null;
  workflow_share_url: string | null;
  workflow_snapshot: Partial<WorkflowCanvasGraph> | null;
  attachments: unknown;
  allow_remix: boolean;
  resource_sections?: unknown;
  resource_items?: unknown;
  price_usd_cents: number;
  /** Paid unlocks only, since 2026-10-17. */
  sales_count: number;
  /** Absent from the pre-resource-items projection. */
  free_unlock_count?: number;
  earnings_usd_cents: number;
  retired_at?: string | null;
  created_at: string;
  updated_at: string;
}

interface LinkedPostRow extends PostMediaRow {
  id: string;
  generation_id: string | null;
  title: string | null;
  body: string | null;
  category: ShowcaseItemCategory;
  post_format: ShowcasePostFormat;
  visibility: ShowcaseVisibility;
  archived_at: string | null;
  tombstoned_at?: string | null;
  review_status?: 'visible' | 'flagged' | 'hidden' | null;
  source_kind: RawShowcaseSourceKind;
  source_tool: string | null;
  source_tool_slug: string | null;
  save_count?: number | null;
  remix_count?: number | null;
  share_visit_count?: number | null;
  created_at: string;
  /** The post's own "Allow remixes" (owner, 2026-11-05); absent from a legacy read. */
  remixes_allowed?: boolean | null;
}

interface GenerationRecipePostRow extends LinkedPostRow {
  user_id: string | null;
  prompt: string | null;
}

/** What the gates on a creation's saved inputs read of its post. */
type GenerationRecipeGatePostRow = Pick<
  GenerationRecipePostRow,
  'id' | 'user_id' | 'generation_id' | 'visibility' | 'archived_at' | 'review_status' | 'source_kind'
>;

interface GenerationRecipeRow {
  id: string;
  user_id: string | null;
  is_public: boolean | null;
  share_input_media_for_remix: boolean | null;
  model: string | null;
  category: string | null;
  prompt: string | null;
  workflow_settings: Record<string, unknown> | null;
}

interface OrderRow {
  bundle_id: string;
  buyer_user_id: string;
  legacy_order_id: string | null;
  id: string;
  generationId: string | null;
  amount_subunits: number;
  currency: MarketplaceCheckoutCurrency;
  created_at: string;
}

interface PostResourceBundleSellerSummary {
  id: string;
  username: string | null;
  name: string;
  avatar: string | null;
}

/**
 * A post read for its recipe: as stored, which every quality check judges
 * (the database's listing gate, the publish and promotion checks, both seller
 * pages), and as public reads show it when its recipe is paid.
 */
interface LinkedPostRead {
  post: PostResourceBundleLinkedPost;
  underPaidRecipe: PostResourceBundleLinkedPost;
}

interface PostResourceBundleLinkedPost {
  id: string;
  generationId: string | null;
  /**
   * The creation a Remix of this post starts from, where the post links none itself: the first
   * creation a post of several holds (`post_media.generation_id`). Asked only where a read
   * decides whether the post has something to remix; `generationId` stays the post's own link.
   */
  remixCreationId?: string;
  title: string;
  category: ShowcaseItemCategory;
  body: string;
  postFormat: ShowcasePostFormat;
  visibility: ShowcaseVisibility;
  archivedAt: string | null;
  /** The owner deleted this post; only entitled buyers can still resolve it. */
  tombstoned: boolean;
  reviewStatus: 'visible' | 'flagged' | 'hidden';
  sourceKind: ShowcaseSourceKind;
  sourceTool: string | null;
  sourceToolSlug: string | null;
  /** The post's own "Allow remixes" (owner, 2026-11-05): false closes new remixes of it. */
  remixesAllowed?: boolean;
  mediaUrl: string | null;
  mediaPreviewUrl: string | null;
  mediaRenditionUrl: string | null;
  mediaKind: ShowcaseMediaKind | null;
  saveCount: number;
  remixCount: number;
  shareVisitCount: number;
}

export interface MarketplaceResourceListItem {
  id: string;
  postId: string;
  legacyAssetId: string | null;
  title: string;
  summary: string;
  previewText: string;
  accessMode: PersistedPostResourceBundleAccessMode;
  priceUsdCents: number;
  /** Paid unlocks. A free unlock is not a sale (decision 6, 2026-10-17). */
  salesCount: number;
  /** Free unlocks: what a free recipe's "N opened" counts. */
  freeUnlockCount: number;
  /**
   * Owner-scope only. Public marketplace responses are edge-cached and
   * unauthenticated, so a creator's revenue must never ride along with them;
   * `salesCount` and `freeUnlockCount` stay public as social proof.
   */
  earningsUsdCents?: number;
  allowRemix: boolean;
  resourceKinds: PostResourceKind[];
  lockedPreview: PostResourceBundleLockedPreview;
  createdAt: string;
  updatedAt: string;
  seller: PostResourceBundleSellerSummary;
  post: PostResourceBundleLinkedPost | null;
  priceQuote: MarketplacePriceQuote;
  remixCapability: PostRemixCapability;
  remixTarget: PostRemixTarget;
}

type MarketplaceResourceListPage = {
  items: MarketplaceResourceListItem[];
  pageInfo: {
    hasMore: boolean;
    nextOffset: number | null;
    offset: number;
    limit: number;
  };
};

/**
 * The exact state of a bundle at the moment a buyer paid for it. Present only
 * when the current bundle has since been edited, so the UI can offer "the
 * version you unlocked" without cluttering the common case where nothing
 * changed.
 */
export interface PurchasedPostResourceBundleRevision {
  revisionNumber: number;
  purchasedAt: string;
  title: string;
  summary: string;
  previewText: string;
  accessMode: PersistedPostResourceBundleAccessMode;
  priceUsdCents: number;
  resources: PostResourceBundleResources;
  mediaItems: ShowcaseMediaItem[];
}

export interface PostResourceBundleDetail extends MarketplaceResourceListItem {
  status: PostResourceBundleStatus;
  resources: PostResourceBundleResources | null;
  viewerIsOwner: boolean;
  viewerHasPurchased: boolean;
  viewerCanAccess: boolean;
  /** Set when the bundle changed after this viewer bought it. */
  purchasedRevision: PurchasedPostResourceBundleRevision | null;
  /** The creator removed the unlock after it had buyers; it can no longer be sold. */
  retiredAt: string | null;
  /** The creator deleted the post; buyers keep access, the public does not. */
  tombstoned: boolean;
}

interface SellerResourceDashboardBundle extends MarketplaceResourceListItem {
  status: PostResourceBundleStatus;
  /** The seller removed the recipe after it was unlocked; its buyers keep it. */
  retiredAt: string | null;
  post: PostResourceBundleLinkedPost | null;
  quality: MarketplaceQualityAssessment;
  // Hydrated at 'owner' scope, so the seller always sees their own earnings.
  earningsUsdCents: number;
}

export interface PostResourceBundleMutationResult {
  postId: string;
  visibility: ShowcaseVisibility;
  bundleId: string | null;
  bundleStatus: PostResourceBundleStatus | null;
}

interface DeletedPostResourceSnapshot {
  id: string;
  title: string;
  visibility: ShowcaseVisibility;
  sourceKind: ShowcaseSourceKind;
  bundleAccessMode: PersistedPostResourceBundleAccessMode | null;
  bundleStatus: PostResourceBundleStatus | null;
  bundlePriceUsdCents: number | null;
  resourceKinds: PostResourceKind[];
  salesCount: number;
  earningsUsdCents: number;
  hadPaidOrders: boolean;
  deletedAt: string;
}

/** One unlock of a seller's recipe. */
export interface SellerRecipeUnlock {
  id: string;
  bundleId: string;
  /**
   * A handle or a name, never an account id: "Someone" when there is neither,
   * and for a free opener with a block between them and the seller.
   */
  buyerLabel: string;
  /** Whether `buyerLabel` names someone. */
  named: boolean;
  /** False for a free unlock, which is not a sale (decision 6, 2026-10-17). */
  paid: boolean;
  /** A sale paid with credits: `amountSubunits` is then its price in credits. */
  paidInCredits: boolean;
  amountSubunits: number;
  currency: MarketplaceCheckoutCurrency;
  createdAt: string;
}

/** A public post of the seller's with no recipe yet, where one could go. */
export interface SellerRecipeCandidate {
  postId: string;
  title: string;
  postFormat: ShowcasePostFormat;
  mediaKind: ShowcaseMediaKind | null;
  mediaUrl: string | null;
  mediaPreviewUrl: string | null;
  saveCount: number;
  remixCount: number;
  shareVisitCount: number;
}

export interface SellerPostResourceBundleDashboard {
  bundles: SellerResourceDashboardBundle[];
  deletedSnapshots: DeletedPostResourceSnapshot[];
  /** The newest unlocks across the seller's recipes, newest first; each kind keeps up to half the list. */
  recentUnlocks: SellerRecipeUnlock[];
  /** The seller's public posts without a recipe, most saved first, then the newest; null when they could not be read. */
  recipeCandidates: SellerRecipeCandidate[] | null;
  /** Paid unlocks across the seller's listings. */
  totalSalesCount: number;
  totalFreeUnlockCount: number;
  totalEarningsUsdCents: number;
  generatedAt: string;
}

function normalizeText(value: string | null | undefined): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function normalizeBundleDisplayTitle(value: string | null | undefined): string {
  const title = value?.trim();
  return !title || /^attached unlock$/i.test(title) ? 'Recipe' : title;
}

function inferExtensionFromPath(storagePath: string, mediaType: GenerationInputMediaRow['media_type']): string {
  const candidate = storagePath.split('?')[0]?.split('.').pop()?.toLowerCase();
  if (candidate && /^[a-z0-9]{2,5}$/.test(candidate)) {
    return candidate;
  }

  if (mediaType === 'image') return 'jpg';
  if (mediaType === 'audio') return 'mp3';
  return 'mp4';
}

function inferReferenceContentType(
  storagePath: string,
  mediaType: GenerationInputMediaRow['media_type'],
  blobType: string | null | undefined
): string {
  if (blobType?.trim()) {
    return blobType;
  }

  const extension = inferExtensionFromPath(storagePath, mediaType);
  if (extension === 'png') return 'image/png';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'gif') return 'image/gif';
  if (extension === 'mp4') return 'video/mp4';
  if (extension === 'mov') return 'video/quicktime';
  if (extension === 'webm') return 'video/webm';
  if (extension === 'wav') return 'audio/wav';
  if (extension === 'ogg') return 'audio/ogg';
  if (extension === 'flac') return 'audio/flac';
  if (extension === 'mp3') return 'audio/mpeg';
  if (mediaType === 'image') return 'image/jpeg';
  if (mediaType === 'audio') return 'audio/mpeg';
  return 'video/mp4';
}

function mapGenerationInputResourceType(row: GenerationInputMediaRow): PostResourceItemType {
  if (row.media_type === 'image') return 'reference_image';
  if (row.media_type === 'audio') return 'reference_audio';
  return 'reference_video';
}

function mapGenerationInputResourceRole(role: string): PostResourceItemRole {
  if (role === 'character_image') return 'character_reference';
  if (role === 'start_frame' || role === 'end_frame') return 'before_input';
  if (role === 'reference_video' || role === 'reference_audio' || role === 'motion_reference_video') {
    return 'supporting_workflow';
  }
  return 'style_reference';
}

function mapGenerationInputRemixUse(row: GenerationInputMediaRow): PostResourceRemixUse {
  return row.media_type === 'image' || row.media_type === 'video' || row.media_type === 'audio'
    ? 'reference_only'
    : 'none';
}

/**
 * Where "Include creation references" keeps its copy of one of a creation's saved inputs, in the
 * publisher's recipe files: `<publisher>/generation-references/<generation>/<NN>-<role>-<row id>.<ext>`.
 * The layout is `creationReferenceCopyPath`'s, one rule with both composers
 * (`ugc-mobile/lib/creation-recipe/`), in the folder `recipe-file-paths.ts` reads back. Its readers
 * are `parseGenerationReferenceCopyPath` (a run start importing a copy, the checks of a recipe file's
 * later use) and `findGenerationReferenceCopies` (a remix finding the copies its recipe holds).
 */
export function buildGenerationReferenceCopyPath(
  ownerUserId: string,
  generationId: string,
  row: Pick<GenerationInputMediaRow, 'id' | 'role' | 'sort_order' | 'storage_path' | 'media_type'>,
): string {
  return creationReferenceCopyPath({
    ownerUserId,
    generationId,
    inputId: row.id,
    role: row.role,
    sortOrder: row.sort_order,
    extension: inferExtensionFromPath(row.storage_path, row.media_type),
  });
}

export { parseGenerationReferenceCopyPath };

function buildReferenceSummary(count: number): string {
  return count === 1 ? '1 saved reference from this creation' : `${count} saved references from this creation`;
}

/**
 * Whether a recipe already holds an item: one keeping the same file, or one
 * under the same id. A copy's id is fixed by its input (`reference-<input
 * id>`), so an item that kept that id over a file the creator chose instead
 * holds the input's place; a second item under the id failed the save.
 */
function holdsResourceItem(
  heldPaths: ReadonlySet<string>,
  heldIds: ReadonlySet<string>,
  item: Pick<PostResourceItem, 'id' | 'storagePath'>,
): boolean {
  return Boolean(
    (item.storagePath && heldPaths.has(item.storagePath))
    || (item.id && heldIds.has(item.id))
  );
}

function mergeResourceItems(
  existingItems: PostResourceItem[] | undefined,
  referenceItems: PostResourceItem[]
): PostResourceItem[] {
  // Read defensively: a recipe's items as a client sent them are kept as sent.
  const existing = (existingItems ?? []).filter((item): item is PostResourceItem => Boolean(item) && typeof item === 'object');
  const merged = [...existing];
  const seenStoragePaths = new Set(
    merged
      .map((item) => item.storagePath)
      .filter((value): value is string => typeof value === 'string' && Boolean(value))
  );
  const seenIds = new Set(
    merged
      .map((item) => item.id)
      .filter((value): value is string => typeof value === 'string' && Boolean(value))
  );

  for (const referenceItem of referenceItems) {
    if (holdsResourceItem(seenStoragePaths, seenIds, referenceItem)) {
      continue;
    }

    merged.push({
      ...referenceItem,
      isPrimary: referenceItem.isPrimary && merged.length === 0,
      sortOrder: merged.length,
    });
    if (referenceItem.storagePath) {
      seenStoragePaths.add(referenceItem.storagePath);
    }
    if (referenceItem.id) {
      seenIds.add(referenceItem.id);
    }
  }

  return merged.map((item, index) => ({
    ...item,
    sortOrder: item.sortOrder ?? index,
  }));
}

/**
 * A recipe's items as sent, which the server's own are added after: as the
 * client wrote them where there are any, so the recipe is still validated as
 * written, else as its older flat fields make them (a prompt, notes, a
 * workflow), which an added item would otherwise stop the database making.
 */
function sentResourceItems(resources: Partial<PostResourceBundleResources>): PostResourceItem[] {
  return Array.isArray(resources.items) && resources.items.length > 0
    ? resources.items
    : normalizePostResourceItems(resources.items, resources);
}

export function mergeGenerationReferenceItemsIntoBundle(
  bundle: PostResourceBundleInput,
  referenceItems: PostResourceItem[]
): PostResourceBundleInput {
  if (referenceItems.length === 0 || bundle.accessMode === 'none') {
    return bundle;
  }

  const resources = bundle.resources ?? {};
  return {
    ...bundle,
    previewText: normalizeText(bundle.previewText ?? null) ?? `Includes ${buildReferenceSummary(referenceItems.length)}.`,
    resources: {
      ...resources,
      promptText: resources.promptText ?? null,
      notesMarkdown: resources.notesMarkdown ?? null,
      workflowShareUrl: resources.workflowShareUrl ?? null,
      attachments: normalizePostResourceAttachments(resources.attachments),
      allowRemix: Boolean(resources.allowRemix),
      items: mergeResourceItems(sentResourceItems(resources), referenceItems),
    },
  };
}

/**
 * Every creation's recipe has the creation's exact prompt (owner, 2026-11-03),
 * on the server as in both composers: a recipe saved without a prompt item of
 * its own gets the creation's, titled as the composers lock it. A build that
 * still starts a creation's post on No recipe, a client that could not read the
 * creation, or a direct call are held to the rule here. A recipe that keeps a
 * prompt item of its own, however worded, keeps it alone.
 */
/**
 * The recipe without the exact prompt's locked item (its title and its text
 * the creation's, `isLockedCreationPromptItem`), for a creation that gives its
 * recipe nothing (#677's re-review): a composer that still sends the card for
 * one an operator removed or its creator archived has it taken out, as Remix
 * withholds that prompt too. A prompt the creator rewrote, or wrote under a
 * title of their own, stays theirs. The same recipe when there is none.
 */
export function withoutLockedCreationPromptItem(
  bundle: PostResourceBundleInput | null,
  prompt: string | null | undefined,
): PostResourceBundleInput | null {
  const items = bundle?.resources?.items;
  if (!bundle || !Array.isArray(items)) {
    return bundle;
  }
  const kept = items.filter((item) => !(
    item && typeof item === 'object' && isLockedCreationPromptItem(item, prompt)
  ));
  if (kept.length === items.length) {
    return bundle;
  }
  // A recipe whose first item went keeps a first one.
  const settled = kept.length > 0 && !kept.some((item) => item?.isPrimary)
    ? kept.map((item, index) => (index === 0 ? { ...item, isPrimary: true } : item))
    : kept;
  return { ...bundle, resources: { ...bundle.resources, items: settled } };
}

/** How many removed inputs a save may name: more than a creation keeps (`MAX_INPUT_ASSETS`). */
const MAX_LEFT_OUT_GENERATION_REFERENCES = 80;

/** The refusal of a save that names its removed inputs wrongly (`readLeftOutGenerationReferenceIds`). */
export const LEFT_OUT_GENERATION_REFERENCES_ERROR = 'leaveOutGenerationReferenceIds must list saved input ids.';

/**
 * The saved inputs a publish or an edit says the creator took out of the creation's recipe with its
 * remove buttons (`leaveOutGenerationReferenceIds`, remix plan, phase 2): none when it names none,
 * and null, which the save refuses, when it sends anything but a list of at most 80 ids, each a
 * non-empty string of at most 64 characters.
 */
export function readLeftOutGenerationReferenceIds(value: unknown): Set<string> | null {
  if (value === undefined || value === null) return new Set();
  if (!Array.isArray(value) || value.length > MAX_LEFT_OUT_GENERATION_REFERENCES) return null;
  const ids = value.filter((id): id is string => typeof id === 'string' && id.trim().length > 0 && id.length <= 64);
  return ids.length === value.length ? new Set(ids) : null;
}

/**
 * The recipe without its copies of these saved inputs of its creation (`isCreationReferenceCopyOf`,
 * the rule both composers read): the inputs the creator removed (the review of phase 2). A composer
 * that still shows a removed input's copy card, or an older one, sends the copy back, and the
 * recipe kept handing that file to its buyers. A recipe whose first item went keeps a first one. The
 * same recipe when it holds none of them.
 */
function withoutCopiesOfRemovedInputs(
  bundle: PostResourceBundleInput,
  generationId: string,
  removedInputIds: ReadonlySet<string>,
): PostResourceBundleInput {
  const items = bundle.resources?.items;
  if (!Array.isArray(items)) {
    return bundle;
  }
  const kept = items.filter((item) => !(
    item
    && typeof item === 'object'
    && [...removedInputIds].some((inputId) => isCreationReferenceCopyOf(item.storagePath, generationId, inputId))
  ));
  if (kept.length === items.length) {
    return bundle;
  }
  const settled = kept.length > 0 && !kept.some((item) => item?.isPrimary)
    ? kept.map((item, index) => (index === 0 ? { ...item, isPrimary: true } : item))
    : kept;
  return { ...bundle, resources: { ...bundle.resources, items: settled } };
}

export function withCreationPromptItem(
  bundle: PostResourceBundleInput | null,
  prompt: string | null | undefined,
): { bundle: PostResourceBundleInput | null; addedItem: PostResourceItem | null } {
  const exactPrompt = prompt?.trim() ?? '';
  if (!bundle || bundle.accessMode === 'none' || !exactPrompt) {
    return { bundle, addedItem: null };
  }

  const resources = bundle.resources ?? {};
  const items = normalizePostResourceItems(resources.items, resources);
  if (!needsCreationPromptItem(items, exactPrompt)) {
    return { bundle, addedItem: null };
  }

  const sent = sentResourceItems(resources);
  const takenIds = new Set([
    ...items.map((item) => item.id),
    ...sent.flatMap((item) => (item && typeof item.id === 'string' ? [item.id] : [])),
  ]);
  let id = CREATION_PROMPT_ITEM_ID;
  for (let suffix = 2; takenIds.has(id); suffix += 1) {
    id = `${CREATION_PROMPT_ITEM_ID}-${suffix}`;
  }
  const promptItem: PostResourceItem = {
    id,
    scope: { kind: 'all' },
    type: 'prompt',
    role: 'primary',
    sectionId: null,
    title: CREATION_PROMPT_ITEM_TITLE,
    description: null,
    textContent: exactPrompt,
    externalUrl: null,
    storagePath: null,
    contentType: null,
    sizeBytes: null,
    workflowSnapshot: null,
    sortOrder: sent.length,
    isPrimary: sent.length === 0,
    remixUse: 'text_template',
  };

  return {
    bundle: {
      ...bundle,
      resources: {
        ...resources,
        promptText: resources.promptText ?? null,
        notesMarkdown: resources.notesMarkdown ?? null,
        workflowShareUrl: resources.workflowShareUrl ?? null,
        attachments: normalizePostResourceAttachments(resources.attachments),
        allowRemix: Boolean(resources.allowRemix),
        items: [...sent, promptItem],
      },
    },
    addedItem: promptItem,
  };
}

/**
 * Whose each of a creation's saved inputs is (`generationInputOrigin`), by its row's id: the
 * publisher's own, or another account's, as a remix's references from its original are. With
 * no rows kept, the inputs its settings name are read the legacy way, so a creation from
 * before rows were kept still counts its own. A read that fails counts nothing as the
 * original's: the inputs stay with the creator.
 */
export type GenerationInputOrigins = {
  /** Each stored input's origin, by its `generation_input_media` id. */
  byRowId: Map<string, GenerationInputOrigin>;
  /** Some input is the creator's own: a recipe that leaves them out hands none to a remix. */
  hasOwn: boolean;
};

export async function loadGenerationInputOrigins(params: {
  supabase: SupabaseClient;
  ownerUserId: string;
  generationId: string;
}): Promise<GenerationInputOrigins> {
  // Unknown, so every input is the creator's: none is shared, and none is handed to a remix.
  const unknown: GenerationInputOrigins = { byRowId: new Map(), hasOwn: true };
  // Read alongside the rows: it depends only on the creator. It never rejects.
  const linkedAccountIdsRead = readLinkedAccountIds(params.supabase, params.ownerUserId);
  const { data, error } = await params.supabase
    .from('generation_input_media')
    .select('id, metadata, storage_path, source_generation_id')
    .eq('generation_id', params.generationId);
  if (error) {
    logBackendError('post_resource_generation_input_origins_load_failed', { error });
    return unknown;
  }
  let inputs: Array<{ id: string; metadata: Record<string, unknown> | null; storagePath: string | null; sourceGenerationId: string | null }> =
    ((data ?? []) as Array<Pick<GenerationInputMediaRow, 'id' | 'metadata' | 'storage_path' | 'source_generation_id'>>).map((row) => ({
      id: row.id,
      metadata: row.metadata,
      storagePath: row.storage_path,
      sourceGenerationId: row.source_generation_id,
    }));
  if (inputs.length === 0) {
    const { data: generation, error: generationError } = await params.supabase
      .from('generations')
      .select('id, user_id, category, workflow_settings')
      .eq('id', params.generationId)
      .maybeSingle();
    if (generationError) {
      logBackendError('post_resource_generation_input_origins_load_failed', { error: generationError });
      return unknown;
    }
    const row = generation as { id: string; user_id: string | null; category: string | null; workflow_settings: unknown } | null;
    if (row) {
      const legacy = await buildLegacyGenerationInputMedia({
        supabase: params.supabase,
        generationId: row.id,
        ownerUserId: row.user_id ?? params.ownerUserId,
        category: row.category,
        workflowSettings: normalizeWorkflowSettings(row.workflow_settings) ?? {},
        urlMode: 'none',
      });
      inputs = legacy.map((item) => ({ id: item.id, metadata: item.metadata, storagePath: item.storagePath, sourceGenerationId: item.sourceGenerationId }));
    }
  }
  const [ownerIds, sourceGenerationOwners] = await Promise.all([
    linkedAccountIdsRead,
    loadSourceGenerationOwners(params.supabase, inputs.filter(needsSourceGenerationOwner).map((input) => input.sourceGenerationId)),
  ]);
  if (!ownerIds) {
    // A guest's uploads sit in the guest's folder: unread, who is linked to the creator could
    // make them read as another's, shared with the recipe.
    logBackendError('post_resource_generation_input_origins_linked_accounts_failed');
    return unknown;
  }
  const context = { ownerIds: new Set(ownerIds), sourceGenerationOwners };
  const byRowId = new Map(inputs.map((input) => [input.id, generationInputOrigin(input, context)] as const));
  return { byRowId, hasOwn: [...byRowId.values()].includes('own') };
}

/**
 * The id a recipe stores its copy of a saved input under, which is also how a
 * read knows that input is already in the recipe (S-F8).
 */
function generationReferenceItemId(inputId: string, index: number): string {
  return creationReferenceItemId(inputId, index);
}

/** One of a creation's saved inputs planned into its recipe, before any byte moves. */
export type PlannedGenerationReference = {
  /** The item the recipe keeps the input as, under its copy's path. */
  item: PostResourceItem;
  /**
   * The input's own file, which the copy reads. Null where the recipe, as sent
   * or as stored, holds the copy already, or holds the input's place with a
   * file the creator chose instead: there is nothing to copy.
   */
  source: { bucket: string; filePath: string } | null;
  /**
   * For a file of the recipe the run remixed, which the recipe passes on
   * (`passesOnRecipeFile`): the recipe file it stands for and its holder, which
   * the copy records before it is made (`recordRecipeCopySource`).
   */
  passOn?: { sourceFile: string; holderUserId: string };
};

export type GenerationReferencePlan =
  | { ok: true; references: PlannedGenerationReference[] }
  // The saved inputs could not be read. Nothing is planned, and the read is
  // not taken for "none kept".
  | { ok: false };

/**
 * The first half of "Include creation references": which of a creation's
 * saved inputs join its recipe, as items under their copies' paths. No byte
 * moves here. The copy waits until every check of the save has passed
 * (`copyPlannedGenerationReferences`, #677's review), so a refused save pays
 * for none of it.
 *
 * The copies are written under the publisher (`ownerUserId`). Each input is
 * read from its own row's folder, which must be the publisher's or a guest's
 * linked to it (`isRecipeCopyableInputRow`, the rule the owner's library read
 * marks the inputs by). A creation made as a guest before registering is
 * published as the account (02-4), but its inputs keep the guest's id and sit
 * in the guest's folder: read under the publisher alone, none was packaged.
 *
 * `onlyRowIds` keeps the copies to those rows: a recipe that leaves the
 * creator's own uploads out shares only the references a remix brought from
 * its original. `heldItems` are the recipe's items as sent and as stored: an
 * input whose copy is among them needs no second one, so saving the recipe
 * again moves no bytes for the inputs it holds.
 *
 * A file of someone else's recipe the run used goes in only where it came
 * through the recipe the run remixed (remix plan, phase 1b): its copy sits in
 * that recipe's folder (`loadRecipePassOnFolder`, `passesOnRecipeFile`) and its
 * holder may still read it now (`loadReadableRecipeFiles`), so a refund, a
 * retracted purchase or that creation's removal or archive passes nothing on.
 * Any read of those that fails passes none of them on.
 */
export async function planGenerationReferenceCopies(params: {
  supabase: SupabaseClient;
  ownerUserId: string;
  generationId: string;
  onlyRowIds?: ReadonlySet<string>;
  /** Rows the creator took out of the recipe with its remove buttons (remix plan, phase 2). */
  exceptRowIds?: ReadonlySet<string>;
  heldItems?: readonly Pick<PostResourceItem, 'id' | 'storagePath' | 'contentType' | 'sizeBytes'>[];
  dependencies?: {
    loadRecipePassOnFolder?: typeof loadRecipePassOnFolder;
    loadReadableRecipeFiles?: typeof loadReadableRecipeFiles;
  };
}): Promise<GenerationReferencePlan> {
  const { data, error } = await params.supabase
    .from('generation_input_media')
    .select(GENERATION_INPUT_MEDIA_COLUMNS)
    .eq('generation_id', params.generationId)
    .order('sort_order', { ascending: true });

  if (error) {
    logBackendError('post_resource_generation_refs_load_failed', { error: error });
    return { ok: false };
  }

  const rows = ((data ?? []) as GenerationInputMediaRow[])
    .filter((row) => (!params.onlyRowIds || params.onlyRowIds.has(row.id)) && !params.exceptRowIds?.has(row.id));
  // The linked guests are asked for only when a row is not the publisher's own,
  // or reads as a recipe file under the publisher alone: the copyable rule then
  // judges it by the set the owner's library read offers it by, so what the
  // composers offer is what is copied.
  const publisherOnly = new Set([params.ownerUserId]);
  const anyRecipeFile = rows.some((row) => isRecipeFileInput({ metadata: row.metadata, storagePath: row.storage_path }, publisherOnly));
  const sourceOwnerIds = anyRecipeFile || rows.some((row) => row.user_id !== params.ownerUserId)
    ? await resolveLinkedAccountIds(params.supabase, params.ownerUserId)
    : [params.ownerUserId];
  const passOn = anyRecipeFile
    ? await planRecipePassOn({ ...params, rows, sourceOwnerIds })
    : { folder: null, sources: new Map<string, string>() };
  // Unread, which of the run's recipe files go on is not known: the save is refused for a retry, as
  // when the inputs cannot be read, rather than leave out files the composer counted (phase 1b's review).
  if (!passOn) {
    return { ok: false };
  }
  const heldItems = params.heldItems ?? [];
  const heldByPath = new Map(heldItems.flatMap((item) => (item.storagePath ? [[item.storagePath, item] as const] : [])));
  const heldIds = new Set(heldItems.flatMap((item) => (item.id ? [item.id] : [])));

  const references: PlannedGenerationReference[] = [];
  for (const [index, row] of rows.entries()) {
    // A file of someone else's recipe the run used through the publisher's unlock is theirs to use,
    // never to sell or give on (owner, 2026-11-03), whatever this recipe's switches say, unless it came
    // through the recipe this run remixed (owner, 2026-11-05: a remix's recipe holds what its run
    // used) and is still its holder's: the copyable rule decides, here and in what the composers offer.
    if (!isRecipeCopyableInputRow(row, sourceOwnerIds, passOn.folder)) {
      continue;
    }
    const passOnSource = passOn.sources.get(row.id);
    if (!passOnSource && isRecipeFileInput({ metadata: row.metadata, storagePath: row.storage_path }, new Set(sourceOwnerIds))) {
      continue;
    }
    const source = getUserOwnedStoredMediaLocation(row.storage_path, row.user_id);
    if (!source) {
      continue;
    }

    const targetPath = buildGenerationReferenceCopyPath(params.ownerUserId, params.generationId, row);
    const id = generationReferenceItemId(row.id, index);
    const held = heldByPath.get(targetPath);
    references.push({
      item: {
        id,
        scope: { kind: 'all' },
        type: mapGenerationInputResourceType(row),
        role: mapGenerationInputResourceRole(row.role),
        sectionId: null,
        title: normalizeText(row.label) ?? `Reference ${index + 1}`,
        description: null,
        textContent: null,
        externalUrl: null,
        storagePath: targetPath,
        // The file's own type and size once the copy reads them; until then,
        // what its name and its kind say.
        contentType: held?.contentType ?? inferReferenceContentType(row.storage_path, row.media_type, null),
        sizeBytes: held?.sizeBytes ?? null,
        workflowSnapshot: null,
        sortOrder: references.length,
        isPrimary: index === 0,
        remixUse: mapGenerationInputRemixUse(row),
      },
      source: held || heldIds.has(id) ? null : source,
      ...(passOnSource ? { passOn: { sourceFile: passOnSource, holderUserId: row.user_id } } : {}),
    });
  }

  return { ok: true, references };
}

/**
 * Which of a creation's recipe-file inputs its recipe passes on, by row id, with the recipe file each
 * stands for: those in the folder of the recipe the run remixed whose holder may still read them now.
 * Null when a read fails (logged): nothing is planned then.
 */
async function planRecipePassOn(params: {
  supabase: SupabaseClient;
  generationId: string;
  rows: readonly GenerationInputMediaRow[];
  sourceOwnerIds: readonly string[];
  dependencies?: {
    loadRecipePassOnFolder?: typeof loadRecipePassOnFolder;
    loadReadableRecipeFiles?: typeof loadReadableRecipeFiles;
  };
}): Promise<{ folder: string | null; sources: Map<string, string> } | null> {
  const none = { folder: null, sources: new Map<string, string>() };
  try {
    const folder = await (params.dependencies?.loadRecipePassOnFolder ?? loadRecipePassOnFolder)(params.supabase, params.generationId);
    if (!folder) return none;
    const ownerIds = new Set(params.sourceOwnerIds);
    const byHolder = new Map<string, Map<string, string>>();
    for (const row of params.rows) {
      const input = { metadata: row.metadata, storagePath: row.storage_path };
      const file = passesOnRecipeFile(input, ownerIds, folder) ? recipeFileCopyOf(input, ownerIds) : null;
      if (!file) continue;
      byHolder.set(row.user_id, (byHolder.get(row.user_id) ?? new Map()).set(row.id, file));
    }
    const readFiles = params.dependencies?.loadReadableRecipeFiles ?? loadReadableRecipeFiles;
    const sources = new Map<string, string>();
    await Promise.all([...byHolder].map(async ([holderUserId, files]) => {
      const readable = await readFiles(params.supabase, holderUserId, files.values());
      for (const [rowId, file] of files) {
        if (readable.has(file)) sources.set(rowId, file);
      }
    }));
    return { folder, sources };
  } catch (error) {
    logBackendError('post_resource_recipe_pass_on_read_failed', { error });
    return null;
  }
}

export type CopiedGenerationReferences = {
  /** Each input copied, or found at its copy's path, by item id: its file's own type and size. */
  files: Map<string, { contentType: string; sizeBytes: number | null }>;
  /** The inputs that could not be copied, by item id. */
  failedItemIds: Set<string>;
};

function isStorageObjectExistsError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  const candidate = error as { status?: unknown; statusCode?: unknown; message?: unknown };
  return candidate.status === 409
    || candidate.statusCode === '409'
    || (typeof candidate.message === 'string' && /already exists|duplicate/i.test(candidate.message));
}

type ReferenceFileCopy =
  | { outcome: 'created' | 'present'; contentType: string; sizeBytes: number | null }
  | { outcome: 'failed' };

/**
 * One input's file into the recipe files bucket. Where the file's type and
 * size fit that bucket, the storage service copies it, and the bytes never
 * pass through here: the bucket's limits are asked first, as an upload is
 * held to them, and a file it would refuse is no copy. Where the file cannot
 * be described, it is read and written again, as every copy was before. A
 * file already at the copy's path is this input's (the path is fixed by the
 * input) and stands. A copy is never removed again, a refused save's included
 * (#677's re-review): the next save of the recipe finds it at that path, and a
 * save running beside the refused one may already name it.
 */
async function copyGenerationReferenceFile(
  supabase: SupabaseClient,
  source: { bucket: string; filePath: string },
  targetPath: string,
  fallbackContentType: string,
): Promise<ReferenceFileCopy> {
  const sourceFiles = supabase.storage.from(source.bucket);

  try {
    const { data: info, error: infoError } = await sourceFiles.info(source.filePath);
    if (!infoError && info) {
      const contentType = info.contentType?.trim() || fallbackContentType;
      const sizeBytes = typeof info.size === 'number' ? info.size : null;
      if (!fitsPostResourceFilesBucket(contentType, sizeBytes)) {
        logBackendWarning('post_resource_generation_ref_outside_bucket_limits', { contentType, sizeBytes });
        return { outcome: 'failed' };
      }
      const { error: copyError } = await sourceFiles.copy(source.filePath, targetPath, {
        destinationBucket: POST_RESOURCE_FILES_BUCKET,
      });
      if (!copyError) {
        return { outcome: 'created', contentType, sizeBytes };
      }
      if (isStorageObjectExistsError(copyError)) {
        return { outcome: 'present', contentType, sizeBytes };
      }
      logBackendWarning('post_resource_generation_ref_storage_copy_failed', { error: copyError });
    }
  } catch (copyError) {
    logBackendWarning('post_resource_generation_ref_storage_copy_failed', { error: copyError });
  }

  try {
    const { data: blob, error: downloadError } = await sourceFiles.download(source.filePath);
    if (downloadError || !blob) {
      logBackendError('post_resource_generation_ref_download_failed', { error: downloadError });
      return { outcome: 'failed' };
    }

    const contentType = blob.type?.trim() ? blob.type : fallbackContentType;
    const sizeBytes = typeof blob.size === 'number' ? blob.size : null;
    const { error: uploadError } = await supabase.storage
      .from(POST_RESOURCE_FILES_BUCKET)
      .upload(targetPath, blob, {
        cacheControl: '3600',
        contentType,
        upsert: false,
      });
    if (!uploadError) {
      return { outcome: 'created', contentType, sizeBytes };
    }
    if (isStorageObjectExistsError(uploadError)) {
      return { outcome: 'present', contentType, sizeBytes };
    }
    logBackendError('post_resource_generation_ref_copy_failed', { error: uploadError });
    return { outcome: 'failed' };
  } catch (copyError) {
    logBackendError('post_resource_generation_ref_package_failed', { error: copyError });
    return { outcome: 'failed' };
  }
}

/** How many of a recipe's input files are copied at once: a save waits for them all, and the app waits 30 seconds for a publish. */
export const RECIPE_FILES_AT_ONCE = 6;

/**
 * The second half: the planned inputs' files copied into the recipe files
 * bucket, several at once, once every check of the save has passed and
 * right before it writes. An input planned without a source is in the recipe
 * already and is left as it is.
 */
export async function copyPlannedGenerationReferences(params: {
  supabase: SupabaseClient;
  references: readonly PlannedGenerationReference[];
}): Promise<CopiedGenerationReferences> {
  const copied: CopiedGenerationReferences = { files: new Map(), failedItemIds: new Set() };
  await copyEach(params.references, RECIPE_FILES_AT_ONCE, async ({ item, source, passOn }) => {
    if (!source || !item.id || !item.storagePath) {
      return;
    }
    // A passed-on file's copy is served only as long as what it came from is (`recipe_copy_sources`):
    // where that cannot be recorded, it is not made.
    if (passOn && !(await recordRecipeCopySource(params.supabase, {
      copyPath: item.storagePath,
      sourceFile: passOn.sourceFile,
      holderUserId: passOn.holderUserId,
    }))) {
      copied.failedItemIds.add(item.id);
      return;
    }
    const result = await copyGenerationReferenceFile(
      params.supabase,
      source,
      item.storagePath,
      item.contentType ?? 'application/octet-stream',
    );
    if (result.outcome === 'failed') {
      copied.failedItemIds.add(item.id);
      return;
    }
    copied.files.set(item.id, { contentType: result.contentType, sizeBytes: result.sizeBytes });
  });
  return copied;
}

/**
 * The recipe as the copy left it: each copied input's item with its file's
 * own type and size, and the inputs that could not be copied taken out, since
 * an item may name only a file that is there.
 */
export function applyCopiedGenerationReferences(
  bundle: PostResourceBundleInput | null,
  copied: CopiedGenerationReferences,
): PostResourceBundleInput | null {
  const items = bundle?.resources?.items;
  if (!bundle || !Array.isArray(items) || (copied.files.size === 0 && copied.failedItemIds.size === 0)) {
    return bundle;
  }

  const kept = items
    .filter((item) => !(item?.id && copied.failedItemIds.has(item.id)))
    .map((item) => {
      const file = item?.id ? copied.files.get(item.id) : undefined;
      return file ? { ...item, contentType: file.contentType, sizeBytes: file.sizeBytes } : item;
    });
  // A recipe of the inputs alone loses its first item with the first input.
  const settled = kept.length > 0 && !kept.some((item) => item?.isPrimary)
    ? kept.map((item, index) => (index === 0 ? { ...item, isPrimary: true } : item))
    : kept;
  return { ...bundle, resources: { ...bundle.resources, items: settled } };
}

export const GENERATION_REFERENCES_UNREADABLE_ERROR = 'Could not read this creation’s saved inputs. Try again.';
export const GENERATION_REFERENCES_NOT_COPIED_ERROR = 'Could not copy this creation’s saved inputs into the recipe. Try again.';

export type CreationRecipeBundlePreparation =
  | {
    ok: true;
    bundle: PostResourceBundleInput | null;
    /** The items the server put into the recipe beside those sent, by id: the exact prompt, the saved inputs. */
    addedItemIds: string[];
    /** The saved inputs whose files the save copies once every check has passed. */
    pendingCopies: PlannedGenerationReference[];
    /** Saved inputs asked for that the recipe does not get: the creation is off public view. */
    refusedReferenceCount: number;
  }
  | { ok: false; status: 400 | 500; error: string };

/**
 * A creation's post's recipe as the publish and the edit save it, by one rule
 * (#677's review): the creation's exact prompt where the recipe has no prompt
 * item of its own; where the creator asked and the creation may share them,
 * its saved inputs, planned under their copies' paths with no byte moved yet;
 * and then the recipe, those items included, validated as one. A recipe made
 * of the inputs alone is sent with no item of its own, and the edit refused it
 * before they were merged in.
 *
 * `mayShareCreation` is false for a creation taken off public view, by an
 * operator's removal or its creator's archive (`creationMaySharePostInputs`):
 * nothing of it goes into the recipe, neither its exact prompt, which Remix
 * withholds from such a creation too, nor its saved inputs. Those asked for are
 * counted as refused, and a locked card a composer sent for it is taken out.
 * `addsCreationPrompt` is false for a recipe people have or had (#677's
 * re-reviews, decided there): an older composer sends the recipe back on
 * every save, so the prompt would reach them as a revision nobody saw. Such a
 * recipe stays as sold, and its seller adds a prompt item as any other.
 */
export async function prepareCreationRecipeBundle(params: {
  supabase: SupabaseClient;
  ownerUserId: string;
  bundle: PostResourceBundleInput | null;
  /** The post's creation, where the recipe is one's: its id and its prompt. */
  creation: { id: string; prompt: string | null } | null;
  includeReferences: boolean;
  mayShareCreation: boolean;
  addsCreationPrompt: boolean;
  onlyRowIds?: ReadonlySet<string>;
  /**
   * Saved inputs the creator removed from the recipe (`readLeftOutGenerationReferenceIds`): never
   * copied, whatever else asks, and a copy of one the recipe was sent with is taken out of it.
   */
  exceptRowIds?: ReadonlySet<string>;
  /** The recipe's items as stored, whose copies need no second one. */
  storedItems?: readonly PostResourceItem[];
  mediaKeys?: Iterable<string> | null;
  dependencies?: {
    planGenerationReferenceCopies?: typeof planGenerationReferenceCopies;
    validatePostResourceBundleInput?: typeof validatePostResourceBundleInput;
  };
}): Promise<CreationRecipeBundlePreparation> {
  const plan = params.dependencies?.planGenerationReferenceCopies ?? planGenerationReferenceCopies;
  const validate = params.dependencies?.validatePostResourceBundleInput ?? validatePostResourceBundleInput;
  const addedItemIds: string[] = [];
  let pendingCopies: PlannedGenerationReference[] = [];
  let refusedReferenceCount = 0;
  let bundle = params.bundle;

  if (params.creation && bundle && bundle.accessMode !== 'none') {
    // A removed input leaves the recipe whole: its copy too, whichever composer sent it.
    if (params.exceptRowIds && params.exceptRowIds.size > 0) {
      bundle = withoutCopiesOfRemovedInputs(bundle, params.creation.id, params.exceptRowIds);
    }
    if (!params.mayShareCreation) {
      // Nothing of a creation off public view, a locked card a composer sent
      // for it included (#677's re-review).
      bundle = withoutLockedCreationPromptItem(bundle, params.creation.prompt);
    } else if (params.addsCreationPrompt) {
      const withPrompt = withCreationPromptItem(bundle, params.creation.prompt);
      bundle = withPrompt.bundle;
      if (withPrompt.addedItem?.id) {
        addedItemIds.push(withPrompt.addedItem.id);
      }
    }

    const sentItems = bundle ? normalizePostResourceItems(bundle.resources?.items, bundle.resources ?? {}) : [];
    // A composer that turned the switch off after a save still sends the copies it holds: any of them the
    // stored recipe lacks is copied again whatever the switch says (`sendsUnheldCreationCopies`).
    if (bundle && (params.includeReferences || sendsUnheldCreationCopies({
      sentItems, storedItems: params.storedItems, ownerUserId: params.ownerUserId, generationId: params.creation.id,
    }))) {
      const planned = await plan({
        supabase: params.supabase,
        ownerUserId: params.ownerUserId,
        generationId: params.creation.id,
        ...(params.onlyRowIds ? { onlyRowIds: params.onlyRowIds } : {}),
        ...(params.exceptRowIds && params.exceptRowIds.size > 0 ? { exceptRowIds: params.exceptRowIds } : {}),
        // A copy is held only where the recipe as stored names it (`heldItemsForReferenceCopies`).
        heldItems: heldItemsForReferenceCopies({
          sentItems,
          storedItems: params.storedItems,
          ownerUserId: params.ownerUserId,
          generationId: params.creation.id,
        }),
      });
      if (!planned.ok) {
        return { ok: false, status: 500, error: GENERATION_REFERENCES_UNREADABLE_ERROR };
      }

      const sentPaths = new Set(sentItems.flatMap((item) => (item.storagePath ? [item.storagePath] : [])));
      const sentIds = new Set(sentItems.map((item) => item.id));
      const toAdd = params.includeReferences
        ? planned.references.filter((reference) => !holdsResourceItem(sentPaths, sentIds, reference.item))
        : [];
      if (!params.mayShareCreation) {
        refusedReferenceCount = toAdd.length;
      } else {
        if (toAdd.length > 0) {
          bundle = mergeGenerationReferenceItemsIntoBundle(bundle, toAdd.map((reference) => reference.item));
          addedItemIds.push(...toAdd.flatMap((reference) => (reference.item.id ? [reference.item.id] : [])));
        }
        // The copies of the added references, and of sent ones the recipe does not hold yet.
        pendingCopies = referenceCopiesToMake({ references: planned.references, added: toAdd, sentItems });
      }
    }
  }

  const validationError = validate(bundle ?? null, { ownerUserId: params.ownerUserId, mediaKeys: params.mediaKeys });
  if (validationError) {
    return { ok: false, status: 400, error: validationError };
  }

  return { ok: true, bundle, addedItemIds, pendingCopies, refusedReferenceCount };
}

/** The items the server put into a saved recipe, as it stores them: what a composer adopts into its own. */
export function readAddedRecipeItems(
  bundle: PostResourceBundleInput | null,
  addedItemIds: readonly string[],
): PostResourceItem[] {
  if (addedItemIds.length === 0 || !Array.isArray(bundle?.resources?.items)) {
    return [];
  }
  const added = new Set(addedItemIds);
  return bundle.resources.items.filter((item) => Boolean(item?.id && added.has(item.id)));
}

// Trimmed again after the cut, as the list RPC trims what it is sent: a query
// cut at a space would otherwise match there and not here.
function normalizeMarketplaceSearchQuery(value: string | null | undefined): string {
  return typeof value === 'string'
    ? value.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 80).trim()
    : '';
}

// What a visitor who has not unlocked the recipe sees. The database's search
// document holds the same text in this order, its title and seller name as
// shown here (refresh_marketplace_bundle_search_documents, 20261031100330) and
// its post's caption as the feed shows it (20261101072014: none under a paid
// recipe when it is the saved generation setup). They differ only on a post
// with no title, shown here under its caption's first line or a fixed label.
// The migrations' tests hold the two lists together.
function marketplaceItemSearchText(item: MarketplaceResourceListItem): string {
  return [
    item.title,
    item.summary,
    item.previewText,
    item.seller.username,
    item.seller.name,
    item.post?.title,
    item.post?.body,
    item.post?.sourceTool,
    item.resourceKinds.join(' '),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

// The query as one run of characters in the text a visitor sees: what the
// list matched before 20261111231942, and what its fallback still matches.
function marketplaceItemMatchesQuery(item: MarketplaceResourceListItem, normalizedQuery: string): boolean {
  return marketplaceItemSearchText(item).includes(normalizedQuery);
}

/**
 * The ids of the listed recipes whose shown text holds the query as the list
 * read it (20261111231942): every word, the last a prefix, stemmed, a tool
 * split or joined, or the query corrected when nothing held it as typed. The
 * list matched each row on its search document; this asks the same of the
 * text the app shows a visitor who has not unlocked the recipe, so a row is
 * never kept on words only its unlock, or a stale document, holds.
 *
 * A text that holds the query as typed, as one run of characters, is kept
 * without asking (the list matches that reading too). The rest go to
 * marketplace_search_texts_match in one call; if it fails, they are dropped,
 * as the run-of-characters check alone dropped them before.
 */
async function recheckSearchedMarketplaceItems(
  adminSupabase: ReturnType<typeof createServiceClient>,
  items: readonly MarketplaceResourceListItem[],
  normalizedQuery: string,
): Promise<Set<string>> {
  const matched = new Set<string>();
  const unsure: { id: string; text: string }[] = [];
  for (const item of items) {
    const text = marketplaceItemSearchText(item);
    if (text.includes(normalizedQuery)) {
      matched.add(item.id);
    } else {
      unsure.push({ id: item.id, text });
    }
  }
  if (unsure.length === 0) {
    return matched;
  }

  try {
    const { data, error } = await adminSupabase.rpc('marketplace_search_texts_match', {
      p_texts: unsure.map(({ text }) => text),
      p_query: normalizedQuery,
    });
    if (error) {
      throw error;
    }
    // One answer per text, in order, or none is trusted: a list of another
    // length cannot say which text each answer is for.
    if (!Array.isArray(data) || data.length !== unsure.length) {
      throw new Error(`marketplace_search_texts_match answered ${Array.isArray(data) ? data.length : typeof data} for ${unsure.length} texts`);
    }
    const answers: unknown[] = data;
    unsure.forEach(({ id }, index) => {
      if (answers[index] === true) {
        matched.add(id);
      }
    });
  } catch (error) {
    logBackendError('marketplace_search_recheck_failed', { error });
  }
  return matched;
}

function normalizeAttachments(value: unknown): PostResourceAttachment[] {
  return normalizePostResourceAttachments(value);
}

function isMissingSourceToolSlugColumn(error: unknown): boolean {
  const candidate = error as { code?: string; message?: string } | null;
  return candidate?.code === '42703' && Boolean(candidate.message?.includes('source_tool_slug'));
}

function normalizeWorkflowSettings(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

/**
 * `entitled` relaxes the public-surface checks for someone who already bought
 * the unlock, so a tombstoned post keeps serving them the reference media they
 * paid for. Moderation state is never relaxed: a hidden post retracts for
 * everyone. Callers that restore files into a viewer's own remix must leave
 * this false -- entitlement to read is not entitlement to reuse.
 */
function isGenerationRecipePostEligible(
  row: GenerationRecipeGatePostRow,
  options: { entitled?: boolean } = {},
): boolean {
  const publicSurfaceOk = options.entitled
    ? true
    : (row.visibility === 'public' || row.visibility === 'unlisted') && row.archived_at === null;

  return Boolean(
    row.user_id &&
    row.generation_id &&
    publicSurfaceOk &&
    row.review_status === 'visible' &&
    normalizeShowcaseSourceKind(row.source_kind) === MAGICBOOKLET_SOURCE_KIND
  );
}

async function loadGenerationRecipePostRow(
  adminSupabase: SupabaseClient,
  postId: string
): Promise<GenerationRecipePostRow | null> {
  const selectWithModernColumns =
    'id, user_id, generation_id, title, body, prompt, category, post_format, visibility, archived_at, review_status, showcase_asset_path, output_url, source_kind, source_tool, source_tool_slug, save_count, remix_count, share_visit_count, created_at';
  const selectLegacyColumns =
    'id, user_id, generation_id, title, prompt, category, visibility, archived_at, showcase_asset_path, output_url, source_kind, source_tool, save_count, remix_count, created_at';
  const loadPost = (selectColumns: string) =>
    adminSupabase
      .from('posts')
      .select(selectColumns)
      .eq('id', postId)
      .maybeSingle();

  let { data, error } = await loadPost(selectWithModernColumns);
  if (isMissingPostTextColumnsError(error) || isMissingSourceToolSlugColumn(error)) {
    ({ data, error } = await loadPost(selectLegacyColumns));
    if (!error && data) {
      const legacyRow = data as unknown as Omit<GenerationRecipePostRow, 'body' | 'post_format' | 'review_status' | 'source_tool_slug' | 'share_visit_count'>;
      return {
        ...legacyRow,
        body: null,
        post_format: normalizeLegacyPostFormat(legacyRow.category),
        review_status: 'visible',
        source_tool_slug: slugifySourceTool(legacyRow.source_tool),
        share_visit_count: 0,
      };
    }
  }

  if (error) {
    if (!isMissingPostsSchemaError(error)) {
      logBackendError('post_resource_recipe_post_load_failed', { error: error });
    }
    return null;
  }

  return (data as GenerationRecipePostRow | null) ?? null;
}

async function loadGenerationRecipeRow(
  adminSupabase: SupabaseClient,
  generationId: string
): Promise<GenerationRecipeRow | null> {
  const { data, error } = await adminSupabase
    .from('generations')
    .select('id, user_id, is_public, share_input_media_for_remix, model, category, prompt, workflow_settings')
    .eq('id', generationId)
    .maybeSingle();

  if (error) {
    logBackendError('post_resource_recipe_source_load_failed', { error: error });
    return null;
  }

  return (data as GenerationRecipeRow | null) ?? null;
}

/**
 * The first gate on a creation's saved inputs going out with its post's
 * recipe: the post is a public creation of its creator's (see above), linked
 * to that generation.
 */
function isGenerationRecipeInputPost(
  post: GenerationRecipeGatePostRow,
  generationId: string,
  options: { entitled?: boolean } = {},
): boolean {
  return isGenerationRecipePostEligible(post, options)
    && Boolean(post.user_id)
    && post.generation_id === generationId;
}

/**
 * The second: a post must not surface a third party's inputs, so the linked
 * generation has to belong to the post creator: made under their own id, or as
 * a guest since linked to them (publish files that creation under the account,
 * while the generation keeps the guest's id). A lookup that fails reads as not
 * linked, which withholds the inputs.
 */
async function isGenerationRecipeInputGeneration(
  adminSupabase: SupabaseClient,
  post: Pick<GenerationRecipePostRow, 'user_id'>,
  generation: Pick<GenerationRecipeRow, 'user_id'>,
): Promise<boolean> {
  return !generation.user_id
    || Boolean(post.user_id && await isOwnOrLinkedAccountId(adminSupabase, post.user_id, generation.user_id));
}

/**
 * The third, which depends on who reads: whether the generation's live inputs
 * are shown. is_public stays the gate for a live post: a creator who
 * deliberately un-publishes a generation retracts its live references, buyers
 * included. Tombstoning is different -- it flips is_public=false as a side
 * effect of deleting the post, so keying off the flag alone would strip
 * references out from under buyers at exactly the moment we promised to
 * retain them. Moderation still retracts everything, because a hidden post
 * stops resolving before any of this is read.
 */
function canViewGenerationRecipeInputs(
  generation: Pick<GenerationRecipeRow, 'is_public'>,
  viewer: { isOwner: boolean; boughtTombstonedPost: boolean },
): boolean {
  return viewer.isOwner || generation.is_public === true || viewer.boughtTombstonedPost;
}

/**
 * The three gates, in one place for every reader: the recipe's panel
 * (`resolveGenerationRecipeInputs`) and the remix's loader
 * (`loadEligibleGenerationRecipeInputMedia`) both ask here, so a remix never
 * hands over a creation's inputs the panel withholds. The remix is the
 * stricter of the two: it never reads through a tombstone.
 */
async function passesGenerationRecipeInputGates(
  adminSupabase: SupabaseClient,
  post: GenerationRecipeGatePostRow,
  generation: Pick<GenerationRecipeRow, 'id' | 'user_id' | 'is_public'>,
  reader: GenerationRecipeInputReader,
): Promise<boolean> {
  // A reader who bought a since-deleted post keeps reading through its
  // tombstone; everyone else needs the post on a public surface.
  if (!isGenerationRecipeInputPost(post, generation.id, { entitled: reader.boughtTombstonedPost })) {
    return false;
  }
  // The third gate. A post shared by link has a creation that is never public,
  // so its recipe's holders would get none of the inputs they unlocked (D5,
  // 2026-12-04): there the question `is_public` answers is asked directly, as
  // the remix gate asks it. The first gate has already held the post to being
  // on show (not archived, visible in review).
  const inputsShown = canViewGenerationRecipeInputs(generation, reader)
    || (post.visibility === 'unlisted'
      && await linkOnlyCreationLendsInputs(adminSupabase, { postId: post.id, generationId: generation.id }));
  // Awaited: a pending answer is truthy, and would let any account's
  // generation through.
  return inputsShown && await isGenerationRecipeInputGeneration(adminSupabase, post, generation);
}

/**
 * The generation's saved inputs a recipe hands on, or for a generation made before inputs were
 * saved, the ones its settings name, signed from the folder of whoever made it: a guest's creation
 * keeps its files under the guest's id. A file of someone else's recipe the run used through the
 * creator's unlock (`isRecipeFileInput`) is never handed on (owner, 2026-11-03): it is set apart in
 * `recipeFiles`, for a remix to give an empty slot in its place, and every reader of a recipe's inputs
 * (its unlock, its teasers' counts, a remix, a run start's import) reads `inputMedia` alone.
 */
async function resolveGenerationRecipeInputMedia(params: {
  adminSupabase: SupabaseClient;
  post: Pick<GenerationRecipePostRow, 'user_id' | 'category'>;
  generation: Pick<GenerationRecipeRow, 'id' | 'user_id' | 'category' | 'workflow_settings'>;
  durableInputMedia: GenerationInputMediaItem[];
  urlMode: 'signed' | 'none';
}): Promise<{ inputMedia: GenerationInputMediaItem[]; recipeFiles: GenerationInputMediaItem[] }> {
  const inputs = params.durableInputMedia.length > 0
    ? params.durableInputMedia
    : await buildLegacyGenerationInputMedia({
      supabase: params.adminSupabase,
      generationId: params.generation.id,
      ownerUserId: params.generation.user_id ?? params.post.user_id,
      category: params.generation.category ?? params.post.category,
      workflowSettings: normalizeWorkflowSettings(params.generation.workflow_settings) ?? {},
      urlMode: params.urlMode,
    });
  const creatorIds = new Set([params.generation.user_id, params.post.user_id].filter((id): id is string => Boolean(id)));
  const inputMedia: GenerationInputMediaItem[] = [];
  const recipeFiles: GenerationInputMediaItem[] = [];
  for (const input of inputs) {
    (isRecipeFileInput(input, creatorIds) ? recipeFiles : inputMedia).push(input);
  }
  return { inputMedia, recipeFiles };
}

/**
 * A recipe's stored items followed by the creation's saved inputs it does not
 * already hold, which is how an unlock reads it: an input needs a file of its
 * own, and one the recipe stores is listed once.
 */
function addGenerationRecipeReferenceItems(
  storedItems: PostResourceItem[],
  inputMedia: GenerationInputMediaItem[],
): PostResourceItem[] {
  // "Include creation references" already stored a copy of an input as
  // `reference-<input id>` (planGenerationReferenceCopies); listing the live
  // input beside it showed every reference twice (S-F8).
  const storedItemIds = new Set(storedItems.map((item) => item.id));
  const unstoredInputMedia = inputMedia.filter((input, index) => (
    !storedItemIds.has(generationReferenceItemId(input.id, index))
  ));
  if (unstoredInputMedia.length === 0) {
    return storedItems;
  }

  return mergeResourceItems(storedItems, buildGenerationRecipeResourceItems({
    promptText: null,
    notesMarkdown: null,
    allowRemix: false,
    inputMedia: unstoredInputMedia,
  }));
}

async function loadEligibleGenerationRecipeInputMedia(params: {
  adminSupabase: SupabaseClient;
  postId: string;
  generationId: string;
  urlMode: 'signed' | 'none';
  /** Whether the reader owns the recipe, which shows them their own creation's inputs whatever its state. */
  viewerIsOwner: boolean;
  /**
   * Rethrow a failed read of the kept inputs. Taken for "nothing kept", it
   * hands over the uploads the run's settings name, file names and all.
   */
  throwOnError?: boolean;
}): Promise<{ generation: GenerationRecipeRow; inputMedia: GenerationInputMediaItem[]; recipeFiles: GenerationInputMediaItem[] } | null> {
  const { adminSupabase } = params;
  const post = await loadGenerationRecipePostRow(adminSupabase, params.postId);
  const generation = post ? await loadGenerationRecipeRow(adminSupabase, params.generationId) : null;
  if (
    !post
    || !generation
    // A remix restores files into the reader's own work, so it never reads
    // through a tombstone: entitlement to read is not entitlement to reuse.
    || !(await passesGenerationRecipeInputGates(adminSupabase, post, generation, {
      isOwner: params.viewerIsOwner,
      boughtTombstonedPost: false,
    }))
  ) {
    return null;
  }

  const inputMediaMap = await loadGenerationInputMediaMap({
    supabase: adminSupabase,
    generationIds: [params.generationId],
    urlMode: params.urlMode,
    throwOnError: params.throwOnError,
  });

  return {
    generation,
    ...await resolveGenerationRecipeInputMedia({
      adminSupabase,
      post,
      generation,
      durableInputMedia: inputMediaMap.get(params.generationId) ?? [],
      urlMode: params.urlMode,
    }),
  };
}

// A recipe's post, the post's generation and that generation's saved inputs,
// embedded under the recipe: one request for a page of recipes, where
// loadEligibleGenerationRecipeInputMedia reads one post's in three.
const GENERATION_RECIPE_INPUT_POST_EMBED =
  'post:posts!post_resource_bundles_post_id_fkey(id, user_id, generation_id, category, visibility, archived_at, review_status, source_kind, '
  + 'generation:generations!posts_generation_id_fkey(id, user_id, is_public, category, workflow_settings, '
  + `inputs:generation_input_media!generation_input_media_generation_id_fkey(${GENERATION_INPUT_MEDIA_COLUMNS})))`;

// What merging the inputs into a recipe keys on (normalizeStoredReferenceKeyItems),
// read for a page that does not hold its recipes' rows.
const GENERATION_RECIPE_STORED_KEY_COLUMNS = 'attachments, resource_items';

// A count only adds to a teaser, so a slow read (a retried 503, a busy
// database) is given up on rather than waited for by the page or the recipe.
const RECIPE_REFERENCE_COUNT_TIMEOUT_MS = 1000;

type GenerationRecipeInputPostRow = GenerationRecipeGatePostRow & Pick<GenerationRecipePostRow, 'id' | 'category'> & {
  generation: (Pick<GenerationRecipeRow, 'id' | 'user_id' | 'is_public' | 'category' | 'workflow_settings'> & {
    inputs: GenerationInputMediaRow[] | null;
  }) | null;
};

type GenerationRecipeInputSourceRow = Pick<BundleRow, 'post_id' | 'owner_user_id'>
  & Partial<Pick<BundleRow, 'attachments' | 'resource_items'>>
  & { post: GenerationRecipeInputPostRow | null };

/** Who reads a recipe, as the third gate on its creation's inputs asks. */
type GenerationRecipeInputReader = Parameters<typeof canViewGenerationRecipeInputs>[1];

/**
 * Reads the recipes among these posts whose creators share the creation's
 * inputs (the stored switch), each with its post, generation and saved
 * inputs, in one request, keyed by the database's own spelling of the post
 * id. It gates nothing: `resolveGenerationRecipeInputs` applies the unlock's
 * gates for whoever reads.
 */
async function loadGenerationRecipeInputSources(params: {
  adminSupabase: SupabaseClient;
  postIds: readonly string[];
  /**
   * The list page it reads for: a public one reads published recipes alone,
   * as no one a list could know of opens the rest, and an owner's own page
   * every recipe of theirs, drafts too. The single-post detail, which has
   * settled who may read already, passes none.
   */
  page?: { ownerUserId: string | null };
  /** Also what each recipe stores, for a page that does not hold its rows. */
  withStoredKeys?: boolean;
  signal?: AbortSignal;
}): Promise<Map<string, GenerationRecipeInputSourceRow>> {
  const postIds = [...new Set(params.postIds)];
  if (postIds.length === 0) {
    return new Map();
  }

  const query = params.adminSupabase
    .from('post_resource_bundles')
    .select([
      'post_id, owner_user_id',
      ...(params.withStoredKeys ? [GENERATION_RECIPE_STORED_KEY_COLUMNS] : []),
      GENERATION_RECIPE_INPUT_POST_EMBED,
    ].join(', '))
    .in('post_id', postIds)
    .eq('allow_remix', true);
  const paged = !params.page
    ? query
    : params.page.ownerUserId
      ? query.eq('owner_user_id', params.page.ownerUserId)
      : query.eq('status', 'published');
  const { data, error } = await (params.signal ? paged.abortSignal(params.signal) : paged);
  if (error) {
    throw error;
  }

  return new Map(((data ?? []) as unknown as GenerationRecipeInputSourceRow[]).map((source) => [source.post_id, source]));
}

/**
 * The creation's saved inputs a recipe's reader gets with it, by the unlock's
 * three gates, or null where one holds them back: without links, for a teaser
 * to count or an unlock to list.
 */
async function resolveGenerationRecipeInputs(params: {
  adminSupabase: SupabaseClient;
  post: GenerationRecipeInputPostRow | null;
  reader: GenerationRecipeInputReader;
}): Promise<GenerationInputMediaItem[] | null> {
  const { post, reader } = params;
  const generation = post?.generation ?? null;
  if (!post || !generation || !(await passesGenerationRecipeInputGates(params.adminSupabase, post, generation, reader))) {
    return null;
  }

  return (await resolveGenerationRecipeInputMedia({
    adminSupabase: params.adminSupabase,
    post,
    generation,
    durableInputMedia: mapGenerationInputMediaRowsWithoutUrls(generation.inputs ?? []),
    urlMode: 'none',
  })).inputMedia;
}

/**
 * A recipe's stored items with the creation's inputs merged in, as its unlock
 * lists them, and what the merge added, by type (null for nothing): the one
 * merge behind an unlock and every teaser's count of it.
 */
function mergeGenerationRecipeInputs(
  storedItems: PostResourceItem[],
  inputMedia: GenerationInputMediaItem[] | null,
): { items: PostResourceItem[]; addedCounts: PostResourceItemCounts | null } {
  const items = inputMedia ? addGenerationRecipeReferenceItems(storedItems, inputMedia) : storedItems;
  const addedItems = items.slice(storedItems.length);
  return { items, addedCounts: addedItems.length > 0 ? getPostResourceItemCounts(addedItems) : null };
}

/**
 * A recipe's stored items as far as merging the creation's inputs reads them:
 * by id (a stored `reference-<input id>` copy) and by file path, which only
 * `resource_items` and a legacy recipe's attachments carry. Its prompt, notes
 * and workflow make items with neither, so a page does not read that paid
 * text to count.
 */
function normalizeStoredReferenceKeyItems(
  source: Partial<Pick<BundleRow, 'attachments' | 'resource_items'>>,
): PostResourceItem[] {
  return normalizePostResourceItems(source.resource_items, { attachments: normalizeAttachments(source.attachments) });
}

/**
 * What unlocking each of these posts' recipes adds from its creation's saved
 * inputs, counted by type (recipe reading review B3), so a page's teasers --
 * the reel's and the feed's, the marketplace's and search's, the owner's lists
 * -- name what the unlock gives, as the post page does. The unlock's own read,
 * gates and merge: an owner's own page reads every recipe of theirs as their
 * own unlock does, and any other page reads published recipes as a buyer
 * would, since a list knows no purchases. One request for the page; a read
 * that fails or runs long counts nothing, a recipe whose inputs cannot be read
 * counts nothing on its own, and nothing but the counts leaves this function.
 */
export async function countGenerationRecipeReferenceItemsByPostId(params: {
  adminSupabase: SupabaseClient;
  postIds: readonly string[];
  /** The owner whose own page this is; null for a public page. */
  ownerUserId: string | null;
  /** What each recipe stores, from a page that holds its rows: not read again. */
  storedItemsByPostId?: ReadonlyMap<string, PostResourceItem[]>;
}): Promise<Map<string, PostResourceItemCounts>> {
  const { adminSupabase, ownerUserId, storedItemsByPostId } = params;
  if (params.postIds.length === 0) {
    return new Map();
  }

  let sources: Map<string, GenerationRecipeInputSourceRow>;
  try {
    sources = await loadGenerationRecipeInputSources({
      adminSupabase,
      postIds: params.postIds,
      page: { ownerUserId },
      withStoredKeys: !storedItemsByPostId,
      signal: AbortSignal.timeout(RECIPE_REFERENCE_COUNT_TIMEOUT_MS),
    });
  } catch (error) {
    logBackendError('post_resource_list_reference_count_failed', { error: error });
    return new Map();
  }

  const counted = await Promise.all([...sources.values()].map(async (source) => {
    try {
      const storedItems = storedItemsByPostId
        ? storedItemsByPostId.get(source.post_id) ?? []
        : normalizeStoredReferenceKeyItems(source);
      const { addedCounts } = mergeGenerationRecipeInputs(storedItems, await resolveGenerationRecipeInputs({
        adminSupabase,
        post: source.post,
        reader: {
          // An owner's page reads only their own recipes; checked here all the same.
          isOwner: ownerUserId !== null && source.owner_user_id === ownerUserId,
          boughtTombstonedPost: false,
        },
      }));
      return addedCounts ? [[source.post_id, addedCounts] as const] : [];
    } catch (error) {
      // One recipe whose inputs cannot be read leaves the rest of the page counted.
      logBackendError('post_resource_list_reference_count_failed', { error: error, postId: source.post_id });
      return [];
    }
  }));

  return new Map(counted.flat());
}

export async function loadGenerationRecipeRemixInputMediaByPostId(params: {
  postId: string;
  generationId: string;
  viewerUserId: string;
  adminSupabase?: SupabaseClient;
  /** Rethrow a failed read of the kept inputs (`loadEligibleGenerationRecipeInputMedia`). */
  throwOnError?: boolean;
}): Promise<GenerationInputMediaItem[]> {
  return (await loadGenerationRecipeRemixInputsByPostId(params)).inputMedia;
}

/**
 * What an unlocked recipe hands a remix of its creation (`inputMedia`, signed), and the inputs it
 * keeps back however its switches stand (`recipeFiles`, unsigned): files of someone else's recipe the
 * run used through the creator's unlock, which a remix gives an empty slot in their place.
 */
export async function loadGenerationRecipeRemixInputsByPostId(params: {
  postId: string;
  generationId: string;
  viewerUserId: string;
  adminSupabase?: SupabaseClient;
  /** Rethrow a failed read of the kept inputs (`loadEligibleGenerationRecipeInputMedia`). */
  throwOnError?: boolean;
}): Promise<{ inputMedia: GenerationInputMediaItem[]; recipeFiles: GenerationInputMediaItem[] }> {
  const adminSupabase = params.adminSupabase ?? createServiceClient();
  const entitlement = await getPostResourceBundleDetailByPostId(params.postId, {
    viewerUserId: params.viewerUserId,
    adminSupabase,
    countLockedReferences: false,
  });
  // The creator's stored switch (`resources.allowRemix`), not the Remix every
  // published creation recipe comes with: unlocking one lets a buyer remix it,
  // and hands over the creation's inputs only where the creator opted in.
  if (
    !entitlement
    || !entitlement.viewerCanAccess
    || entitlement.resources?.allowRemix !== true
    || entitlement.post?.generationId !== params.generationId
  ) {
    return { inputMedia: [], recipeFiles: [] };
  }

  const eligible = await loadEligibleGenerationRecipeInputMedia({
    adminSupabase,
    postId: params.postId,
    generationId: params.generationId,
    urlMode: 'signed',
    // The unlock's gates for this reader, so a remix and the copy a generation
    // start makes from it withhold what the unlocked recipe withholds, such as
    // a live post's creation that is no longer public.
    viewerIsOwner: entitlement.viewerIsOwner,
    throwOnError: params.throwOnError,
  });

  return {
    inputMedia: eligible?.inputMedia ?? [],
    recipeFiles: (eligible?.recipeFiles ?? []).map(withoutInputMediaUrl),
  };
}

/** An input held back from a remix, as its slot reads it: never with a link to the file. */
function withoutInputMediaUrl(item: GenerationInputMediaItem): GenerationInputMediaItem {
  return { ...item, url: null };
}

/**
 * Whether a recipe item's path is the copy "Include creation references" makes of one input row:
 * a file of the publisher's folder for the creation (`parseGenerationReferenceCopyPath`), named after
 * the row (`buildGenerationReferenceCopyPath`), exactly as stored, with nothing decoded on the way.
 */
function isGenerationReferenceCopyOf(
  storagePath: string | null | undefined,
  expected: { ownerUserId: string; generationId: string; rowSegment: string },
): storagePath is string {
  if (!storagePath || parseCanonicalStorageObjectPath(storagePath, { ownerUserId: expected.ownerUserId }) !== storagePath) return false;
  const copy = parseGenerationReferenceCopyPath(storagePath);
  if (!copy || copy.ownerUserId !== expected.ownerUserId || copy.generationId !== expected.generationId) return false;
  const extensionStart = copy.fileName.lastIndexOf('.');
  return extensionStart > 0 && copy.fileName.slice(0, extensionStart).endsWith(`-${expected.rowSegment}`);
}

/**
 * The copies of a creation's saved inputs among a recipe's items, by the input
 * row each was made from, as object paths in `post_resource_files`. "Include
 * creation references" stores a row's copy as `reference-<row id>`
 * (`generationReferenceItemId`) in the publisher's folder for the creation; an
 * item of that id kept anywhere else, another creation's folder included, is
 * no copy of the row and is left out.
 */
export function findGenerationReferenceCopies(params: {
  items: readonly Pick<PostResourceItem, 'id' | 'storagePath'>[];
  ownerUserId: string;
  generationId: string;
  inputRowIds: readonly string[];
}): Map<string, string> {
  const copies = new Map<string, string>();
  for (const rowId of params.inputRowIds) {
    // `generationReferenceItemId` without its fallback to the row's place: an
    // id that sanitizes to nothing names no row.
    const rowSegment = creationReferencePathSegment(rowId, '');
    if (!rowSegment || copies.has(rowId)) continue;
    const copy = params.items.find((item) => (
      item.id === `reference-${rowSegment}`
      && isGenerationReferenceCopyOf(item.storagePath, { ownerUserId: params.ownerUserId, generationId: params.generationId, rowSegment })
    ));
    if (copy?.storagePath) copies.set(rowId, copy.storagePath);
  }
  return copies;
}

/** As long as every other link a remix source hands out: the remix form holds it for its session. */
const GENERATION_REFERENCE_COPY_URL_TTL_SECONDS = 3600;

/** A recipe's copy of one of its creation's saved inputs (`planGenerationReferenceCopies`). */
export interface GenerationReferenceCopy {
  /** Where the copy is kept: `post_resource_files/<publisher>/generation-references/<generation>/<file>`. */
  storagePath: string;
  /** A short-lived signed link to the copy; null when it could not be signed, or was not asked for. */
  url: string | null;
}

/**
 * The recipe on a creation's post as the remix gate read it (`resolveRemixAccess`'s `recipe`): which
 * recipe, whose files, and whether the viewer bought it where the gate asked (a published recipe).
 */
export interface GenerationReferenceCopyRecipe {
  id: string;
  ownerUserId: string | null;
  /** Null where the gate did not ask: a retired recipe, which gates no Remix and still is its buyers'. */
  viewerHasPurchased: boolean | null;
}

/** Whether the viewer bought this recipe. Throws when the read fails: no answer is not "not bought". */
async function readRecipePurchase(adminSupabase: SupabaseClient, recipeId: string, viewerUserId: string): Promise<boolean> {
  const { data, error } = await adminSupabase
    .from('post_resource_bundle_purchases')
    .select('id')
    .eq('bundle_id', recipeId)
    .eq('buyer_user_id', viewerUserId)
    .maybeSingle();
  if (error) {
    if (isMissingPostResourceBundlesSchemaError(error)) return false;
    throw error;
  }
  return Boolean(data);
}

/**
 * The copies a recipe its viewer bought holds of its creation's saved inputs, for a remix whose
 * creator keeps the inputs themselves out of it (owner, 2026-11-03), by the input row each was made
 * from, each with a short-lived signed link unless `signUrls` is false (a run start importing one).
 *
 * It reads on from the remix gate (`resolveRemixAccess`), which has settled everything but the
 * recipe's contents and was the last word on the post, the block and the generation: it read the
 * recipe on the post and, for a published one, the viewer's purchase, which are not read again. A
 * retired recipe gates no Remix, so the gate did not ask: its purchase is read here, since a recipe
 * its seller retired stays its buyers' (as the post's file route keeps signing their files). The
 * copies come from the versions that route signs a file of for its buyer: the recipe as it stands and
 * the version they bought, so a later edit takes back nothing they paid for. No reveal is asked of an
 * NSFW post's buyer, as the buyer library asks none (`entitledPurchase`): a purchase is the entitlement.
 *
 * Empty for a viewer who never bought it (a refund deletes the purchase) and for its seller, whose
 * copies are their own files. Throws when a read fails, so a caller never takes a failure for "no
 * copies": a remix would turn the inputs into empty slots, a start would answer "not yours".
 */
export async function loadGenerationRecipeReferenceCopies(params: {
  adminSupabase: SupabaseClient;
  recipe: GenerationReferenceCopyRecipe;
  generationId: string;
  viewerUserId: string;
  /** The creation's saved input rows to find copies of. */
  inputRowIds: readonly string[];
  signUrls?: boolean;
}): Promise<Map<string, GenerationReferenceCopy>> {
  const { adminSupabase, recipe } = params;
  if (params.inputRowIds.length === 0 || !recipe.ownerUserId || recipe.ownerUserId === params.viewerUserId) {
    return new Map();
  }
  const purchased = recipe.viewerHasPurchased ?? await readRecipePurchase(adminSupabase, recipe.id, params.viewerUserId);
  if (!purchased) {
    return new Map();
  }

  const { data, error } = await adminSupabase
    .from('post_resource_bundles')
    .select('resource_items, resource_sections')
    .eq('id', recipe.id)
    .maybeSingle();
  if (error) {
    if (isMissingPostResourceBundlesSchemaError(error) || isMissingPostResourceItemsColumnError(error)) return new Map();
    throw error;
  }
  const stored = data as Pick<BundleRow, 'resource_items' | 'resource_sections'> | null;
  if (!stored) {
    return new Map();
  }
  // The version the buyer bought can hold a copy the recipe no longer does: a failed read of it is no
  // "nothing more", which would make that copy a slot, or refuse it at Generate for good.
  const purchasedRevision = await loadPurchasedBundleRevision(adminSupabase, recipe.id, params.viewerUserId, { throwOnError: true });
  const itemsOf = (row: { resource_items?: unknown; resource_sections?: unknown }) => normalizePostResourceItems(
    row.resource_items,
    { sections: normalizePostResourceSections(row.resource_sections) },
  );

  const filePaths = findGenerationReferenceCopies({
    items: [...itemsOf(stored), ...(purchasedRevision && !purchasedRevision.is_latest ? itemsOf(purchasedRevision) : [])],
    // Where the file route signs the recipe's files from: its seller's folder.
    ownerUserId: recipe.ownerUserId,
    generationId: params.generationId,
    inputRowIds: params.inputRowIds,
  });
  // None of a creation its operator removed or its creator archived (owner, 2026-11-04), read now, so
  // un-archiving restores them: not to a remix, and not to a run start's import. A copy this recipe
  // passed on from the recipe its creation remixed is also withheld once that file is closed to the
  // creator (`loadWithheldCopies`): that copy alone, as an empty slot.
  const withheld = filePaths.size > 0 ? await loadWithheldCopies(adminSupabase, filePaths.values()) : new Set<string>();
  const servedPaths = [...filePaths].filter(([, filePath]) => !withheld.has(filePath));

  return new Map(await Promise.all(servedPaths.map(async ([rowId, filePath]) => {
    const storagePath = `${RECIPE_FILES_BUCKET}/${filePath}`;
    if (params.signUrls === false) {
      return [rowId, { storagePath, url: null } satisfies GenerationReferenceCopy] as const;
    }
    let url: string | null = null;
    try {
      const { data: signed, error: signError } = await adminSupabase.storage
        .from(RECIPE_FILES_BUCKET)
        .createSignedUrl(filePath, GENERATION_REFERENCE_COPY_URL_TTL_SECONDS);
      if (signError || !signed?.signedUrl) {
        logBackendError('post_resource_generation_ref_copy_sign_failed', { error: signError });
      } else {
        url = signed.signedUrl;
      }
    } catch (signError) {
      logBackendError('post_resource_generation_ref_copy_sign_failed', { error: signError });
    }
    return [rowId, { storagePath, url } satisfies GenerationReferenceCopy] as const;
  })));
}

async function buildPriceQuote(
  priceUsdCents: number,
  countryCode?: string | null
): Promise<MarketplacePriceQuote> {
  if (countryCode?.toUpperCase() === 'IN') {
    const rates = await getInrFxRates('post_resource_fx_rates_load_failed');
    if (rates) {
      const amountInr = convertFromUsd(priceUsdCents / 100, 'INR', rates);
      if (Number.isFinite(amountInr)) {
        const amountSubunits = Math.max(0, Math.round(amountInr * 100));

        return {
          currency: 'INR',
          amountSubunits,
          formatted: formatMoney(amountInr, 'INR', 'en-IN'),
          note: 'Charged in INR for buyers in India.',
        };
      }
    }
  }

  return {
    currency: 'USD',
    amountSubunits: priceUsdCents,
    formatted: formatMoney(priceUsdCents / 100, 'USD', 'en-US'),
    note: countryCode?.toUpperCase() === 'IN' ? 'INR conversion unavailable right now. Checkout falls back to USD.' : null,
  };
}

export async function getPostResourceBundlePriceQuote(
  priceUsdCents: number,
  countryCode?: string | null
): Promise<MarketplacePriceQuote> {
  return buildPriceQuote(priceUsdCents, countryCode);
}

/**
 * When each recipe's content last changed: its latest revision's time. A
 * revision is minted only when buyer-visible content changes
 * (`capture_post_resource_bundle_revision`), while the row's `updated_at`
 * also moves with every sale, free open and status sync, so "Updated <date>"
 * read from the row said a recipe nobody had touched in months was updated
 * today (recipe audit B-F4). One read per batch; a bundle with no revision, or
 * a read that fails, falls back to the row's own time.
 */
async function loadLatestContentRevisionTimes(bundleIds: string[]): Promise<Map<string, string>> {
  const uniqueBundleIds = Array.from(new Set(bundleIds.filter(Boolean)));
  if (uniqueBundleIds.length === 0) {
    return new Map();
  }

  try {
    const { data, error } = await createServiceClient()
      .from('post_resource_bundle_revisions')
      .select('bundle_id, revision_number, created_at')
      .in('bundle_id', uniqueBundleIds)
      .order('revision_number', { ascending: false });

    if (error) {
      if (!isMissingPostResourceBundlesSchemaError(error)) {
        logBackendError('post_resource_revision_times_load_failed', { error: error });
      }
      return new Map();
    }

    const latest = new Map<string, string>();
    for (const row of (data ?? []) as Array<{ bundle_id: string | null; created_at: string | null }>) {
      if (row.bundle_id && row.created_at && !latest.has(row.bundle_id)) {
        latest.set(row.bundle_id, row.created_at);
      }
    }
    return latest;
  } catch (error) {
    logBackendError('post_resource_revision_times_load_failed', { error: error });
    return new Map();
  }
}

async function loadProfileMap(userIds: string[]) {
  const uniqueUserIds = Array.from(new Set(userIds.filter(Boolean)));
  if (uniqueUserIds.length === 0) {
    return new Map<string, ProfileRow>();
  }

  const adminSupabase = createServiceClient();
  const { data, error } = await adminSupabase
    .from('profiles')
    .select('id, username, display_name, avatar_url')
    .in('id', uniqueUserIds);

  if (error) {
    logBackendError('post_resource_profiles_load_failed', { error: error });
    return new Map();
  }

  return new Map(
    (data ?? [])
      .filter((row): row is ProfileRow => typeof row.id === 'string')
      .map((row) => [row.id, row])
  );
}

function toSellerSummary(
  userId: string,
  profilesMap: Map<string, ProfileRow>
): PostResourceBundleSellerSummary {
  const profile = profilesMap.get(userId);

  return {
    id: userId,
    username: profile?.username ?? null,
    name: getCreatorDisplayName({
      displayName: profile?.display_name ?? null,
      username: profile?.username ?? null,
    }),
    avatar: profile?.avatar_url ?? null,
  };
}

/**
 * The one post a link holder's recipe read names, on show: public, or shared by
 * link (decision D5, 2026-12-04), live and visible in review. By the post's own
 * id, never a list (`link-only-posts-stay-out-of-lists.test.ts`).
 */
function readPostOnShowByLink(adminSupabase: SupabaseClient, postId: string): PromiseLike<LinkedPostQueryResult> {
  return adminSupabase
    .from('posts')
    .select(
      'id, user_id, generation_id, title, body, category, post_format, visibility, archived_at, tombstoned_at, review_status, '
      + 'showcase_asset_path, output_url, source_kind, source_tool, source_tool_slug, save_count, remix_count, share_visit_count, remixes_allowed',
    )
    .eq('id', postId)
    .in('visibility', ['public', 'unlisted'])
    .is('archived_at', null)
    .eq('review_status', 'visible') as unknown as PromiseLike<LinkedPostQueryResult>;
}

async function loadLinkedPostMap(
  postIds: string[],
  requestedScope: LinkedPostScope = 'public',
  includeMediaPreviews = false,
  throwOnReadError = false,
): Promise<Map<string, LinkedPostRead>> {
  const uniquePostIds = Array.from(new Set(postIds.filter(Boolean)));
  if (uniquePostIds.length === 0) {
    return new Map<string, LinkedPostRead>();
  }
  // By link is one post, the one the request named: never a page of them.
  if (requestedScope === 'link' && uniquePostIds.length !== 1) {
    return new Map<string, LinkedPostRead>();
  }
  // Every read below is the public one for a link holder too; the read that
  // also takes a post shared by link is the first, and it names its post.
  const scope: Exclude<LinkedPostScope, 'link'> = requestedScope === 'link' ? 'public' : requestedScope;

  const adminSupabase = createServiceClient();
  const buildPostQuery = (includeTombstone: boolean) => {
    let query = adminSupabase
      .from('posts')
      .select(
        [
          'id',
          'user_id',
          'generation_id',
          'title',
          'body',
          'category',
          'post_format',
          'visibility',
          'archived_at',
          includeTombstone ? 'tombstoned_at' : null,
          'review_status',
          'showcase_asset_path',
          'output_url',
          'source_kind',
          'source_tool',
          'source_tool_slug',
          'save_count',
          'remix_count',
          'share_visit_count',
          'remixes_allowed',
        ].filter(Boolean).join(', '),
      )
      .in('id', uniquePostIds);

    if (scope === 'public') {
      query = query.eq('visibility', 'public').is('archived_at', null).eq('review_status', 'visible');
    } else if (scope === 'entitled') {
      query = query.eq('review_status', 'visible');
    }

    return query;
  };

  let result: LinkedPostQueryResult = requestedScope === 'link'
    ? await readPostOnShowByLink(adminSupabase, uniquePostIds[0])
    : await buildPostQuery(true);

  // tombstoned_at ships with the bundle-revisions migration. On a database that
  // predates it, asking for the column fails the whole lookup, which would make
  // every linked post look missing and 404 healthy public bundles.
  if (isMissingPostTombstoneColumnError(result.error)) {
    result = await buildPostQuery(false);
  }
  if (scope !== 'owner' && isMissingPostReviewStatusColumnError(result.error)) {
    logBackendError('marketplace_moderation_boundary_unenforceable', { error: result.error });
    return new Map();
  }
  if (isMissingSourceToolSlugColumn(result.error) || isMissingPostReviewStatusColumnError(result.error)) {
    const includeSourceToolSlug = !isMissingSourceToolSlugColumn(result.error);
    const includeReviewStatus = !isMissingPostReviewStatusColumnError(result.error);
    let fallbackQuery = adminSupabase
      .from('posts')
      .select(
        [
          'id',
          'user_id',
          'generation_id',
          'title',
          'body',
          'category',
          'post_format',
          'visibility',
          'archived_at',
          includeReviewStatus ? 'review_status' : null,
          'showcase_asset_path',
          'output_url',
          'source_kind',
          'source_tool',
          includeSourceToolSlug ? 'source_tool_slug' : null,
          'save_count',
          'remix_count',
          'share_visit_count',
        ].filter(Boolean).join(', ')
      )
      .in('id', uniquePostIds);

    if (scope === 'public') {
      fallbackQuery = fallbackQuery.eq('visibility', 'public').is('archived_at', null);
      if (includeReviewStatus) {
        fallbackQuery = fallbackQuery.eq('review_status', 'visible');
      }
    } else if (scope === 'entitled' && includeReviewStatus) {
      fallbackQuery = fallbackQuery.eq('review_status', 'visible');
    }

    result = await fallbackQuery;
    if (scope !== 'owner' && isMissingPostReviewStatusColumnError(result.error)) {
      logBackendError('marketplace_moderation_boundary_unenforceable', { error: result.error });
      return new Map();
    }
  }

  let rows: LinkedPostRow[] = [];

  if (isMissingPostTextColumnsError(result.error)) {
    let legacyQuery = adminSupabase
      .from('posts')
      .select('id, user_id, generation_id, title, category, visibility, archived_at, review_status, showcase_asset_path, output_url, source_kind, source_tool, source_tool_slug, save_count, remix_count, share_visit_count')
      .in('id', uniquePostIds);

    if (scope === 'public') {
      legacyQuery = legacyQuery.eq('visibility', 'public').is('archived_at', null).eq('review_status', 'visible');
    }

    let legacyResult: LinkedPostQueryResult = await legacyQuery;
    if (scope === 'public' && isMissingPostReviewStatusColumnError(legacyResult.error)) {
      logBackendError('marketplace_moderation_boundary_unenforceable', { error: legacyResult.error });
      return new Map();
    }
    if (isMissingSourceToolSlugColumn(legacyResult.error) || isMissingPostReviewStatusColumnError(legacyResult.error)) {
      const includeSourceToolSlug = !isMissingSourceToolSlugColumn(legacyResult.error);
      const includeReviewStatus = !isMissingPostReviewStatusColumnError(legacyResult.error);
      let fallbackLegacyQuery = adminSupabase
        .from('posts')
        .select(
          [
          'id',
          'user_id',
          'generation_id',
            'title',
            'category',
            'visibility',
            'archived_at',
            includeReviewStatus ? 'review_status' : null,
            'showcase_asset_path',
            'output_url',
            'source_kind',
          'source_tool',
          includeSourceToolSlug ? 'source_tool_slug' : null,
          'save_count',
          'remix_count',
          'share_visit_count',
          ].filter(Boolean).join(', ')
        )
        .in('id', uniquePostIds);

      if (scope === 'public') {
        fallbackLegacyQuery = fallbackLegacyQuery.eq('visibility', 'public').is('archived_at', null);
        if (includeReviewStatus) {
          fallbackLegacyQuery = fallbackLegacyQuery.eq('review_status', 'visible');
        }
      }

      legacyResult = await fallbackLegacyQuery;
      if (scope === 'public' && isMissingPostReviewStatusColumnError(legacyResult.error)) {
        logBackendError('marketplace_moderation_boundary_unenforceable', { error: legacyResult.error });
        return new Map();
      }
    }

    if (legacyResult.error) {
      if (!isMissingPostsSchemaError(legacyResult.error)) {
        logBackendError('post_resource_linked_posts_load_failed', { error: legacyResult.error });
        if (throwOnReadError) throw legacyResult.error;
      }
      return new Map();
    }

    rows = ((legacyResult.data ?? []) as Array<Omit<LinkedPostRow, 'body' | 'post_format'>>).map((row) => ({
      ...row,
      body: null,
      post_format: normalizeLegacyPostFormat(row.category),
    }));
  } else if (result.error) {
    if (!isMissingPostsSchemaError(result.error)) {
      logBackendError('post_resource_linked_posts_load_failed', { error: result.error });
      if (throwOnReadError) throw result.error;
    }
    return new Map();
  } else {
    rows = (result.data ?? []) as LinkedPostRow[];
  }

  const mediaItemsMap = includeMediaPreviews
    ? await loadPostMediaItemsMap(adminSupabase, rows.map((row) => row.id)).catch((error) => {
        logBackendError('marketplace_media_previews_load_failed', { error: error });
        return new Map();
      })
    : new Map();

  const creationAnchors = await loadPostCreationAnchors(adminSupabase, rows);

  const linkedPosts = await Promise.all(
    rows.map(async (row) => {
      const coverMedia = mediaItemsMap.get(row.id)?.[0] ?? null;
      const mediaUrl = coverMedia?.url ?? await resolvePostMediaUrl(adminSupabase, row);

      const post: PostResourceBundleLinkedPost = {
        id: row.id,
        generationId: row.generation_id,
        ...(creationAnchors.has(row.id) ? { remixCreationId: creationAnchors.get(row.id) } : {}),
        title: row.title?.trim() || deriveTitleFromBody(row.body) || (row.post_format === 'text' ? 'Untitled note' : 'Untitled creation'),
        category: row.category,
        body: row.body?.trim() || '',
        postFormat: row.post_format,
        visibility: row.visibility,
        archivedAt: row.archived_at,
        tombstoned: Boolean(row.tombstoned_at),
        reviewStatus: row.review_status ?? 'visible',
        sourceKind: normalizeShowcaseSourceKind(row.source_kind),
        sourceTool: row.source_tool,
        sourceToolSlug: row.source_tool_slug ?? slugifySourceTool(row.source_tool),
        ...(row.remixes_allowed === false ? { remixesAllowed: false } : {}),
        mediaUrl,
        mediaPreviewUrl: coverMedia?.previewUrl ?? null,
        mediaRenditionUrl: coverMedia?.renditionUrl ?? null,
        mediaKind: coverMedia?.mediaKind ?? getPostMediaKind(row.category, row.post_format),
        saveCount: row.save_count ?? 0,
        remixCount: row.remix_count ?? 0,
        shareVisitCount: row.share_visit_count ?? 0,
      };
      // Under a paid recipe the feed and the post page show no caption that is
      // the saved generation setup the recipe sells (sanitizePublicPostContent),
      // so the post is not named after it either.
      const { body: bodyUnderPaidRecipe } = sanitizePublicPostContent({
        body: post.body,
        description: '',
        prompt: '',
        hasRecipe: true,
        isPaidRecipe: true,
      });

      return {
        post,
        underPaidRecipe: bodyUnderPaidRecipe === post.body
          ? post
          : {
              ...post,
              title: row.title?.trim() || deriveTitleFromBody(bodyUnderPaidRecipe) || (row.post_format === 'text' ? 'Untitled note' : 'Untitled creation'),
              body: bodyUnderPaidRecipe,
            },
      };
    })
  );

  return new Map(linkedPosts.map((read) => [read.post.id, read]));
}

/**
 * What unlocking each of these listed recipes adds from its creation's saved
 * inputs (B3), for a page that holds their rows: an owner's own page as their
 * own unlock reads them, any other as a buyer's would. Only a recipe whose
 * creator shares the inputs (the stored switch) can gain any.
 */
function countListedRecipeReferences(
  rows: readonly BundleRow[],
  ownerUserId: string | null,
  storedItemsOf: (row: BundleRow) => PostResourceItem[] = (row) => normalizeResources(row).items ?? [],
): Promise<Map<string, PostResourceItemCounts>> {
  const sharing = rows.filter((row) => row.allow_remix === true);
  return countGenerationRecipeReferenceItemsByPostId({
    adminSupabase: createServiceClient(),
    postIds: sharing.map((row) => row.post_id),
    ownerUserId,
    storedItemsByPostId: new Map(sharing.map((row) => [row.post_id, storedItemsOf(row)])),
  });
}

/** A listed recipe whose teaser counts what its unlock adds (B3): counts and kinds only. */
function withCreationReferenceCounts(
  item: MarketplaceResourceListItem,
  counts: PostResourceItemCounts | undefined,
): MarketplaceResourceListItem {
  if (!counts) {
    return item;
  }

  const lockedPreview = addPostResourceItemCountsToLockedPreview(item.lockedPreview, counts);
  return { ...item, resourceKinds: lockedPreview.resourceKinds, lockedPreview };
}

type HydratedRecipe = {
  item: MarketplaceResourceListItem;
  // Its post as stored, which the listing's quality checks judge, as the
  // database's listing gate and every publish check do. item.post is the
  // post as its reader is shown it.
  storedPost: PostResourceBundleLinkedPost | null;
};

async function hydrateBundleRows(...args: Parameters<typeof hydrateRecipes>): Promise<MarketplaceResourceListItem[]> {
  return (await hydrateRecipes(...args)).map(({ item }) => item);
}

async function hydrateRecipes(
  rows: BundleRow[],
  countryCode?: string | null,
  scope: LinkedPostScope = 'public',
  includeMediaPreviews = false,
  options: {
    // Presentation scope and post-visibility scope usually agree, but a buyer
    // reading a delisted or tombstoned unlock needs the wider post lookup while
    // still getting the public presentation.
    postScope?: LinkedPostScope;
    allowNsfw?: boolean;
    // A page that serves every recipe it hydrates (the seller dashboard)
    // counts what each unlock adds from the creation's inputs (B3) beside its
    // other reads: an owner's own page as their unlock reads it, a public one
    // as a buyer's would. A page that filters what it hydrates (the
    // marketplace, its search) counts only what it serves, after filtering on
    // what recipes store; the single-post detail counts its own.
    creationReferencesFor?: { ownerUserId: string | null };
    // The single-post detail for someone without the recipe: a post lookup
    // that fails throws instead of reading as the post being hidden, which
    // its callers would serve as a post without a recipe, its stored prompt
    // included. Its creator and buyers keep the null (a buyer's library then
    // falls back to the purchased version), and a listing drops the row.
    throwOnPostReadError?: boolean;
  } = {},
): Promise<HydratedRecipe[]> {
  const { postScope = scope, allowNsfw = false, creationReferencesFor, throwOnPostReadError = false } = options;
  if (scope === 'public' && !allowNsfw) {
    const nsfwIds = await loadNsfwPostIds(createServiceClient(), rows.map((row) => row.post_id));
    rows = rows.filter((row) => !nsfwIds.has(row.post_id));
  }
  const storedResourcesByBundleId = new Map(rows.map((row) => [row.id, normalizeResources(row)]));
  // Anyone but the seller is neither served nor sold the copies of a creation now removed or archived
  // (owner, 2026-11-04): the teaser's counts and kinds leave them out, as the unlock does.
  if (scope !== 'owner') {
    await withholdCopiesOfCreationsOffView(createServiceClient(), [...storedResourcesByBundleId.values()]);
  }
  const [profilesMap, postMap, contentUpdatedAtMap, creationReferenceCounts] = await Promise.all([
    loadProfileMap(rows.map((row) => row.owner_user_id)),
    loadLinkedPostMap(rows.map((row) => row.post_id), postScope, includeMediaPreviews, throwOnPostReadError),
    loadLatestContentRevisionTimes(rows.map((row) => row.id)),
    creationReferencesFor
      ? countListedRecipeReferences(
          rows,
          creationReferencesFor.ownerUserId,
          (row) => storedResourcesByBundleId.get(row.id)?.items ?? [],
        )
      : new Map<string, PostResourceItemCounts>(),
  ]);

  return Promise.all(
    rows.map(async (row) => {
      const read = postMap.get(row.post_id) ?? null;
      // As the feed and the post page show it, to everyone but its owner,
      // whose own pages show it as stored.
      const post = (scope !== 'owner' && row.access_mode === 'paid' ? read?.underPaidRecipe : read?.post) ?? null;
      // A creation post's published recipe includes its Remix, whatever its
      // stored switch says (2026-10-27): reported as such on every read, so its
      // kinds, chips and remix gate agree. A post with media and no creation
      // includes none, whatever its stored switch says (owner, 2026-11-17).
      const allowRemix = resolveRecipeAllowRemix({
        storedAllowRemix: row.allow_remix,
        status: row.status,
        generationId: post?.generationId ?? post?.remixCreationId ?? null,
        postFormat: post?.postFormat ?? null,
        category: post?.category ?? null,
        remixesAllowed: post?.remixesAllowed,
      });
      const normalizedResources = { ...(storedResourcesByBundleId.get(row.id) ?? normalizeResources(row)), allowRemix };
      const updatedAt = contentUpdatedAtMap.get(row.id) ?? row.updated_at;
      const fullLockedPreview = buildPostResourceBundleLockedPreview(normalizedResources, updatedAt);
      const lockedPreview = scope === 'owner'
        ? fullLockedPreview
        : sanitizePostResourceBundleLockedPreview(fullLockedPreview) ?? fullLockedPreview;
      const remix = resolvePostRemixCapability({
        generationId: post?.generationId ?? post?.remixCreationId ?? null,
        postFormat: post?.postFormat ?? null,
        category: post?.category ?? null,
        sourceKind: post?.sourceKind ?? null,
        remixesAllowed: post?.remixesAllowed,
        resourceBundle: {
          viewerCanAccess: scope === 'owner',
          allowRemix,
          items: normalizedResources.items ?? [],
        },
      });

      const counted = withCreationReferenceCounts({
        id: row.id,
        postId: row.post_id,
        legacyAssetId: row.legacy_asset_id,
        title: normalizeBundleDisplayTitle(row.title),
        summary: row.summary,
        previewText: row.preview_text,
        accessMode: row.access_mode,
        priceUsdCents: row.price_usd_cents,
        salesCount: row.sales_count,
        freeUnlockCount: row.free_unlock_count ?? 0,
        ...(scope === 'owner' ? { earningsUsdCents: row.earnings_usd_cents } : {}),
        allowRemix,
        resourceKinds: lockedPreview.resourceKinds,
        lockedPreview,
        createdAt: row.created_at,
        updatedAt,
        seller: toSellerSummary(row.owner_user_id, profilesMap),
        post,
        priceQuote: await buildPriceQuote(row.price_usd_cents, countryCode),
        remixCapability: remix.capability,
        remixTarget: remix.target,
      }, creationReferenceCounts.get(row.post_id));
      // A post whose creator turned "Allow remixes" off sells no Remix with its recipe (the review of
      // phase 2), whatever a Remix link or access among its items says: its kinds and its teaser say
      // none, as the marketplace's listing and search do (20261105152921). Nor does a post with media
      // and no creation, which has nothing to remix (owner, 2026-11-17), a read-time rule the
      // listing's SQL projection does not hold: its Remix filter is checked again on the page served.
      const sellsNoRemix = post?.remixesAllowed === false || isMediaPostWithoutCreation({
        generationId: post?.generationId ?? post?.remixCreationId,
        postFormat: post?.postFormat,
        category: post?.category,
      });
      const item = sellsNoRemix ? withoutRecipeRemix(counted) : counted;

      return { item, storedPost: read?.post ?? null };
    })
  );
}

function normalizeResources(row: BundleRow): PostResourceBundleResources {
  const sections = normalizePostResourceSections(row.resource_sections);
  const legacyResources: PostResourceBundleResources = {
    promptText: normalizeText(row.prompt_text),
    notesMarkdown: normalizeText(row.notes_markdown),
    workflowShareUrl: normalizeText(row.workflow_share_url),
    workflowSnapshot: row.workflow_snapshot
      ? serializeWorkflowGraph(normalizeWorkflowGraph(row.workflow_snapshot))
      : null,
    attachments: normalizeAttachments(row.attachments),
    allowRemix: Boolean(row.allow_remix),
    sections,
  };

  return {
    ...legacyResources,
    items: normalizePostResourceItems(row.resource_items, legacyResources),
  };
}

function buildBundleMutationPayload(bundle: PostResourceBundleInput | null | undefined, ownerUserId?: string | null) {
  const accessMode = bundle?.accessMode ?? 'none';

  if (accessMode === 'none') {
    return {
      accessMode: 'none',
    };
  }

  const validationError = validatePostResourceBundleInput(bundle, { ownerUserId });
  if (validationError) {
    throw new Error(validationError);
  }

  const resources = bundle?.resources ?? {};
  const sections = normalizePostResourceSections(resources.sections);
  const attachments = normalizePostResourceAttachments(resources.attachments);

  return {
    accessMode,
    summary: normalizeText(bundle?.summary ?? null) ?? '',
    previewText: normalizeText(bundle?.previewText ?? null) ?? '',
    priceUsdCents: accessMode === 'paid'
      ? Math.max(POST_RESOURCE_MIN_PAID_PRICE_USD_CENTS, Number.isFinite(bundle?.priceUsdCents) ? Math.round(bundle?.priceUsdCents ?? 0) : 0)
      : 0,
    resources: {
      promptText: normalizeText(resources.promptText ?? null),
      notesMarkdown: normalizeText(resources.notesMarkdown ?? null),
      workflowShareUrl: normalizeText(resources.workflowShareUrl ?? null),
      workflowSnapshot: resources.workflowSnapshot ?? null,
      attachments,
      allowRemix: Boolean(resources.allowRemix),
      sections,
      items: normalizePostResourceItems(resources.items, {
        promptText: normalizeText(resources.promptText ?? null),
        notesMarkdown: normalizeText(resources.notesMarkdown ?? null),
        workflowShareUrl: normalizeText(resources.workflowShareUrl ?? null),
        workflowSnapshot: resources.workflowSnapshot ?? null,
        attachments,
        allowRemix: Boolean(resources.allowRemix),
        sections,
      }),
    },
  };
}

export async function getMarketplaceQualityErrorForPostBundle(params: {
  supabase: SupabaseClient;
  ownerUserId: string;
  post: {
    title?: string | null;
    body?: string | null;
    visibility?: ShowcaseVisibility | string | null;
    archivedAt?: string | null;
    reviewStatus?: string | null;
    showcaseAssetPath?: string | null;
    outputUrl?: string | null;
    mediaUrl?: string | null;
    hasMedia?: boolean | null;
  };
  bundle: PostResourceBundleInput | null | undefined;
}): Promise<string | null> {
  const accessMode = params.bundle?.accessMode ?? 'none';

  const { data: profile, error } = await params.supabase
    .from('profiles')
    .select('username, display_name, avatar_url')
    .eq('id', params.ownerUserId)
    .maybeSingle();

  if (error) {
    logBackendError('marketplace_quality_gate_profile_load_failed', { error: error });
    return CREATOR_PROFILE_CHECK_ERROR;
  }

  const seller = {
    username: typeof profile?.username === 'string' ? profile.username : null,
    displayName: typeof profile?.display_name === 'string' ? profile.display_name : null,
    avatarUrl: typeof profile?.avatar_url === 'string' ? profile.avatar_url : null,
  };
  const profileReadinessError = getCreatorPublishReadinessError(seller);
  if (profileReadinessError) {
    return profileReadinessError;
  }

  const postHasMedia = Boolean(
    params.post.hasMedia ||
    params.post.mediaUrl ||
    params.post.showcaseAssetPath ||
    params.post.outputUrl
  );
  if (accessMode === 'none') {
    return getPublicPostQualityError({
      title: params.post.title,
      body: params.post.body,
      hasMedia: postHasMedia,
    });
  }

  return getMarketplaceQualityError({
    title: params.post.title ?? 'Recipe',
    summary: params.bundle?.summary ?? null,
    previewText: params.bundle?.previewText ?? null,
    accessMode,
    priceUsdCents: params.bundle?.priceUsdCents ?? null,
    resources: params.bundle?.resources ?? null,
    post: {
      title: params.post.title ?? null,
      body: params.post.body ?? null,
      visibility: params.post.visibility ?? null,
      archivedAt: params.post.archivedAt ?? null,
      reviewStatus: params.post.reviewStatus ?? 'visible',
      hasMedia: postHasMedia,
    },
    // seller is deliberately omitted: the assessment's identity issue repeats
    // the handle + display name standard already enforced above.
  });
}

/** Who sees a post, as a write answers it; null where it does not say. */
function readAnsweredVisibility(value: unknown): ShowcaseVisibility | null {
  return value === 'public' || value === 'unlisted' || value === 'private' ? value : null;
}

function normalizeMutationResult(row: unknown): PostResourceBundleMutationResult {
  const record = row as {
    post_id?: unknown;
    visibility?: unknown;
    bundle_id?: unknown;
    bundle_status?: unknown;
  } | null;

  if (!record || typeof record.post_id !== 'string') {
    throw new Error('Post publish transaction did not return a post id.');
  }

  const bundleStatus = record.bundle_status === 'draft' || record.bundle_status === 'published'
    ? record.bundle_status
    : null;

  return {
    postId: record.post_id,
    visibility: readAnsweredVisibility(record.visibility) ?? 'private',
    bundleId: typeof record.bundle_id === 'string' ? record.bundle_id : null,
    bundleStatus,
  };
}

export async function createPostWithResourceBundleAtomically(params: {
  supabase: SupabaseClient;
  post: Record<string, unknown>;
  bundle: PostResourceBundleInput | null | undefined;
}): Promise<PostResourceBundleMutationResult> {
  const ownerUserId = typeof params.post.user_id === 'string' ? params.post.user_id : null;
  const result = await params.supabase.rpc('upsert_post_with_resource_bundle', {
    p_post: params.post,
    p_bundle: buildBundleMutationPayload(params.bundle, ownerUserId),
    p_has_bundle: true,
  });

  if (result.error) {
    throwSupabaseMutationFailure(result);
  }

  const row = Array.isArray(result.data) ? result.data[0] : result.data;
  return normalizeMutationResult(row);
}

export async function updatePostWithResourceBundleAtomically(params: {
  supabase: SupabaseClient;
  postId: string;
  ownerUserId: string;
  patch: Record<string, unknown>;
  hasBundlePayload: boolean;
  bundle: PostResourceBundleInput | null | undefined;
  /**
   * When present, proof media is replaced in the same database transaction as
   * the post and bundle. Storage promotion still happens before this call; an
   * RPC failure therefore leaves every existing database row untouched.
   */
  mediaItems?: PostMediaPersistInput[];
}): Promise<PostResourceBundleMutationResult> {
  const rpcName = params.mediaItems === undefined
    ? 'update_post_with_resource_bundle'
    : 'update_post_with_resource_bundle_and_media';
  const rpcParams = {
    p_post_id: params.postId,
    p_owner_user_id: params.ownerUserId,
    p_post_patch: params.patch,
    p_has_bundle: params.hasBundlePayload,
    p_bundle: params.hasBundlePayload ? buildBundleMutationPayload(params.bundle, params.ownerUserId) : null,
    ...(params.mediaItems === undefined ? {} : { p_media_items: params.mediaItems }),
  };
  const result = await params.supabase.rpc(rpcName, rpcParams);

  if (result.error) {
    throwSupabaseMutationFailure(result);
  }

  const row = Array.isArray(result.data) ? result.data[0] : result.data;
  return normalizeMutationResult(row);
}

/** One item of a project as `save_post_project` takes it: a row the project has, or a new one. */
export type ProjectItemInput =
  | { id: string; projectRole: ProjectRole; shotTitle: string | null }
  | (PostMediaPersistInput & { projectRole: ProjectRole; shotTitle: string | null });

/** Why `save_post_project` wrote nothing, where the project is not what the save was made for. */
export function readProjectSaveRefusal(error: unknown): 'changed' | 'not_found' | 'creation_removed' | null {
  switch ((error as { message?: unknown } | null)?.message) {
    case 'PROJECT_CHANGED': return 'changed';
    case 'PROJECT_NOT_FOUND': return 'not_found';
    case 'PROJECT_CREATION_REMOVED': return 'creation_removed';
    default: return null;
  }
}

export type ProjectSaveResult = PostResourceBundleMutationResult & {
  /** The project's rows as they now stand, in order. */
  mediaIds: string[];
  /** The project this write replaced: what was shown until then, and to whom. */
  before: { visibility: ShowcaseVisibility; isNsfw: boolean };
};

/**
 * Writes a project's items in the order given, with its cover, its words and its recipe where they
 * are sent, in one transaction. A row left out of `items` is taken off the project.
 */
export async function savePostProjectAtomically(params: {
  supabase: SupabaseClient;
  postId: string;
  ownerUserId: string;
  items: ProjectItemInput[];
  /**
   * The project the save was made from and checked with: its rows in order, its words and who saw
   * it. One that stands otherwise by now is not written over. Left out for a post that is made one.
   */
  base?: PostWords & { items: Array<{ id: string; title: string | null }>; visibility: ShowcaseVisibility };
  patch?: Record<string, unknown>;
  /** Left out, the recipe stays as it is. */
  bundle?: PostResourceBundleInput | null;
}): Promise<ProjectSaveResult> {
  const result = await params.supabase.rpc('save_post_project', {
    p_post_id: params.postId,
    p_owner_user_id: params.ownerUserId,
    p_items: params.items,
    p_base: params.base ?? null,
    p_post_patch: params.patch ?? {},
    p_has_bundle: Boolean(params.bundle),
    p_bundle: params.bundle ? buildBundleMutationPayload(params.bundle, params.ownerUserId) : null,
  });
  if (result.error) {
    throwSupabaseMutationFailure(result);
  }
  const row = (Array.isArray(result.data) ? result.data[0] : result.data) as {
    media_ids?: unknown; visibility_before?: unknown; is_nsfw_before?: unknown;
  } | null;
  return {
    ...normalizeMutationResult(row),
    mediaIds: Array.isArray(row?.media_ids) ? row.media_ids as string[] : [],
    // Read as shown where the answer does not say: what may have been on show is taken out of view.
    before: {
      visibility: readAnsweredVisibility(row?.visibility_before) ?? 'public',
      isNsfw: row?.is_nsfw_before === true,
    },
  };
}

export async function publishGenerationPostWithResourceBundleAtomically(params: {
  supabase: SupabaseClient;
  generationId: string;
  ownerUserId: string;
  generationUpdate: Record<string, unknown>;
  post: Record<string, unknown>;
  bundle: PostResourceBundleInput | null | undefined;
  hasBundlePayload: boolean;
}): Promise<PostResourceBundleMutationResult> {
  const { data, error } = await params.supabase.rpc('publish_generation_post_with_resource_bundle', {
    p_generation_id: params.generationId,
    p_owner_user_id: params.ownerUserId,
    p_generation_update: params.generationUpdate,
    p_post: params.post,
    p_bundle: params.hasBundlePayload ? buildBundleMutationPayload(params.bundle, params.ownerUserId) : null,
    p_has_bundle: params.hasBundlePayload,
  });

  if (error) {
    throw error;
  }

  const row = Array.isArray(data) ? data[0] : data;
  return normalizeMutationResult(row);
}

function isBundlePublishedForMarketplace(row: BundleRow): boolean {
  return row.status === 'published';
}

/**
 * The entitlement predicate for a stored bundle: owner, or a recorded purchase.
 * Anything wider belongs in the caller, never here — every paid payload in the
 * product is withheld on the strength of this returning false.
 */
function canViewerAccessBundle(row: BundleRow, viewerUserId?: string | null, viewerHasPurchased = false): boolean {
  return Boolean(viewerUserId && viewerUserId === row.owner_user_id) || viewerHasPurchased;
}

export async function savePostResourceBundle(params: {
  supabase: SupabaseClient;
  postId: string;
  ownerUserId: string;
  postTitle: string | null;
  postVisibility: ShowcaseVisibility;
  bundle: PostResourceBundleInput | null | undefined;
}) {
  const { supabase, postId, ownerUserId, postTitle, postVisibility, bundle } = params;
  const accessMode = bundle?.accessMode ?? 'none';

  if (accessMode === 'none') {
    // A recipe that anyone has (a sale or a free unlock) is retired rather
    // than deleted by the database (post_resource_bundles_retire_instead_of_delete,
    // 20261027172920): delisted with retired_at set, and its buyers keep it.
    const { error } = await supabase
      .from('post_resource_bundles')
      .delete()
      .eq('post_id', postId)
      .eq('owner_user_id', ownerUserId);

    if (error && !isMissingPostResourceBundlesSchemaError(error)) {
      throw error;
    }

    return null;
  }

  const resources = bundle?.resources ?? {};
  const sections = normalizePostResourceSections(resources.sections);
  const attachments = normalizePostResourceAttachments(resources.attachments);
  const validationError = validatePostResourceBundleInput(bundle, { ownerUserId });
  if (validationError) {
    throw new Error(validationError);
  }

  const status: PostResourceBundleStatus = postVisibility === 'public' ? 'published' : 'draft';
  const normalizedTitle = normalizeText(postTitle) ?? 'Recipe';
  const priceUsdCents = accessMode === 'free'
    ? 0
    : Math.max(POST_RESOURCE_MIN_PAID_PRICE_USD_CENTS, Number.isFinite(bundle?.priceUsdCents) ? Math.round(bundle?.priceUsdCents ?? 0) : 0);

  const payload = {
    post_id: postId,
    owner_user_id: ownerUserId,
    access_mode: accessMode,
    status,
    title: normalizedTitle,
    summary: normalizeText(bundle?.summary ?? null) ?? '',
    preview_text: normalizeText(bundle?.previewText ?? null) ?? '',
    prompt_text: normalizeText(resources.promptText ?? null),
    notes_markdown: normalizeText(resources.notesMarkdown ?? null),
    workflow_share_url: normalizeText(resources.workflowShareUrl ?? null),
    workflow_snapshot: resources.workflowSnapshot ?? null,
    attachments,
    allow_remix: Boolean(resources.allowRemix),
    resource_sections: sections,
    resource_items: normalizePostResourceItems(resources.items, {
      promptText: normalizeText(resources.promptText ?? null),
      notesMarkdown: normalizeText(resources.notesMarkdown ?? null),
      workflowShareUrl: normalizeText(resources.workflowShareUrl ?? null),
      workflowSnapshot: resources.workflowSnapshot ?? null,
      attachments,
      allowRemix: Boolean(resources.allowRemix),
      sections,
    }),
    price_usd_cents: priceUsdCents,
  };

  const { data, error } = await supabase
    .from('post_resource_bundles')
    .upsert(payload, {
      onConflict: 'post_id',
    })
    .select('id, post_id, status')
    .single();

  if (error) {
    throw error;
  }

  return {
    id: data.id as string,
    postId: data.post_id as string,
    status: data.status as PostResourceBundleStatus,
  };
}

function isMissingMarketplaceListRpcError(error: unknown): boolean {
  const candidate = error as { code?: string; message?: string } | null;
  const message = candidate?.message ?? '';

  return (
    candidate?.code === 'PGRST202' ||
    message.includes('list_marketplace_resource_bundles') ||
    isMissingPostResourceBundlesSchemaError(error)
  );
}

async function getMarketplaceResourceListFallback(options: {
  filter: MarketplaceResourceFilter;
  resource: MarketplaceResourceKindFilter;
  tool: string | null;
  q: string | null;
  sort: MarketplaceResourceSort;
  offset: number;
  limit: number;
  countryCode: string | null;
}) {
  const { filter, resource, tool, q, sort, offset, limit, countryCode } = options;
  const normalizedToolFilter = tool ? slugifySourceTool(tool) : '';
  const normalizedQuery = normalizeMarketplaceSearchQuery(q);
  const adminSupabase = createServiceClient();
  const buildQuery = (selectColumns: string) => {
    let query = adminSupabase
      .from('post_resource_bundles')
      .select(selectColumns)
      .eq('status', 'published');

    if (filter === 'free') {
      query = query.eq('access_mode', 'free');
    } else if (filter === 'paid') {
      query = query.eq('access_mode', 'paid');
    }

    if (sort === 'top-sales') {
      query = query
        .order('sales_count', { ascending: false })
        .order('created_at', { ascending: false });
    } else if (sort === 'price-low') {
      query = query
        .order('price_usd_cents', { ascending: true })
        .order('created_at', { ascending: false });
    } else if (sort === 'price-high') {
      query = query
        .order('price_usd_cents', { ascending: false })
        .order('created_at', { ascending: false });
    } else {
      query = query.order('created_at', { ascending: false });
    }

    return query.order('id', { ascending: false });
  };

  const matchingItems: MarketplaceResourceListItem[] = [];
  const rowsByBundleId = new Map<string, BundleRow>();
  const targetMatchCount = offset + limit + 1;
  const batchSize = Math.min(
    MARKETPLACE_FALLBACK_MAX_BATCH_SIZE,
    Math.max(MARKETPLACE_FALLBACK_MIN_BATCH_SIZE, limit * 2),
  );
  let scanOffset = 0;
  let exhausted = false;
  let selectColumns = BUNDLE_ROW_SELECT;

  while (
    !exhausted
    && matchingItems.length < targetMatchCount
    && scanOffset < MARKETPLACE_FALLBACK_MAX_SCANNED_ROWS
  ) {
    const rangeEnd = Math.min(
      scanOffset + batchSize,
      MARKETPLACE_FALLBACK_MAX_SCANNED_ROWS,
    ) - 1;
    let { data, error } = await buildQuery(selectColumns)
      .range(scanOffset, rangeEnd);

    if (selectColumns === BUNDLE_ROW_SELECT && isMissingPostResourceRetirementColumnError(error)) {
      selectColumns = BUNDLE_ROW_SELECT_WITHOUT_RETIREMENT;
      ({ data, error } = await buildQuery(selectColumns)
        .range(scanOffset, rangeEnd));
    }

    if (selectColumns !== BUNDLE_ROW_SELECT_LEGACY && isMissingPostResourceItemsColumnError(error)) {
      selectColumns = BUNDLE_ROW_SELECT_LEGACY;
      ({ data, error } = await buildQuery(selectColumns)
        .range(scanOffset, rangeEnd));
    }

    if (error) {
      if (isMissingPostResourceBundlesSchemaError(error)) {
        return {
          items: [],
          pageInfo: {
            hasMore: false,
            nextOffset: null,
            offset,
            limit,
          },
        };
      }

      logBackendError('marketplace_resource_list_load_failed', { error: error });
      throw error;
    }

    const rows = (data ?? []) as unknown as BundleRow[];
    exhausted = rows.length < rangeEnd - scanOffset + 1;
    scanOffset += rows.length;

    if (rows.length === 0) {
      break;
    }

    // Filtered on what each recipe stores, as the RPC's SQL filters: what an
    // unlock adds from the creation's inputs (B3) is a best-effort read,
    // counted below for the page served alone.
    const hydratedRecipes = await hydrateRecipes(rows, countryCode, 'public', true);
    for (const row of rows) rowsByBundleId.set(row.id, row);
    matchingItems.push(...hydratedRecipes.filter(({ item, storedPost }) => {
      if (!item.post) {
        return false;
      }

      const matchesResource = resource === 'all' || item.resourceKinds.includes(resource);
      const itemToolSlug = item.post.sourceToolSlug ?? slugifySourceTool(item.post.sourceTool);
      const matchesTool = !normalizedToolFilter || itemToolSlug === normalizedToolFilter;
      const matchesQuery = !normalizedQuery || marketplaceItemMatchesQuery(item, normalizedQuery);
      const quality = assessMarketplaceListingQuality({
        title: item.title,
        summary: item.summary,
        previewText: item.previewText,
        accessMode: item.accessMode,
        priceUsdCents: item.priceUsdCents,
        resourceKinds: item.resourceKinds,
        itemCounts: item.lockedPreview.itemCounts,
        post: storedPost ?? item.post,
        seller: item.seller,
      });

      return quality.eligible && matchesResource && matchesTool && matchesQuery;
    }).map(({ item }) => item));
  }

  const pageItems = matchingItems.slice(offset, offset + limit);
  const hasMore = matchingItems.length > offset + limit;
  const referenceCounts = await countListedRecipeReferences(
    pageItems.flatMap((item) => {
      const row = rowsByBundleId.get(item.id);
      return row ? [row] : [];
    }),
    null,
  );

  return {
    items: pageItems.map((item) => withCreationReferenceCounts(item, referenceCounts.get(item.postId))),
    pageInfo: {
      hasMore,
      nextOffset: hasMore ? offset + limit : null,
      offset,
      limit,
    },
  };
}

/**
 * The marketplace's own sorts, and 'relevance', which only unified search asks
 * for: the list's text rank (20261111231942). Without a query it reads as
 * 'recent', in the database and here.
 */
export type MarketplaceResourceListSort = MarketplaceResourceSort | 'relevance';

type MarketplaceResourceListOptions = {
  filter?: MarketplaceResourceFilter;
  resource?: MarketplaceResourceKindFilter;
  tool?: string | null;
  q?: string | null;
  sort?: MarketplaceResourceListSort;
  offset?: number;
  limit?: number;
  countryCode?: string | null;
};

type MarketplaceResourceListBaseOptions = {
  filter: MarketplaceResourceFilter;
  resource: MarketplaceResourceKindFilter;
  tool: string | null;
  q: string | null;
  sort: MarketplaceResourceListSort;
  offset: number;
  limit: number;
};

async function getMarketplaceResourceListBase(
  options: MarketplaceResourceListBaseOptions,
): Promise<MarketplaceResourceListPage> {
  const {
    filter,
    resource,
    tool,
    q,
    sort,
    offset,
    limit,
  } = options;
  const normalizedToolFilter = tool ? slugifySourceTool(tool) : '';
  const normalizedQuery = normalizeMarketplaceSearchQuery(q);

  const adminSupabase = createServiceClient();
  const { data, error } = await adminSupabase.rpc('list_marketplace_resource_bundles', {
    p_access_filter: filter,
    p_resource_filter: resource,
    p_tool_slug: normalizedToolFilter || null,
    p_query: normalizedQuery || null,
    p_sort: sort,
    p_offset: offset,
    p_limit: limit + 1,
  });

  if (error) {
    if (isMissingMarketplaceListRpcError(error)) {
      return getMarketplaceResourceListFallback({
        filter,
        resource,
        tool,
        q,
        sort: sort === 'relevance' ? 'recent' : sort,
        offset,
        limit,
        countryCode: null,
      });
    }

    logBackendError('marketplace_resource_list_load_failed', { error: error });
    throw error;
  }

  const rows = ((data ?? []) as BundleRow[]).slice(0, limit + 1);
  const hasMore = rows.length > limit;
  // Checked below on what each recipe stores, as the RPC's SQL filtered it:
  // what an unlock adds from the creation's inputs (B3) is a best-effort read,
  // counted after for the recipes the page serves alone.
  const hydratedRecipes = await hydrateRecipes(rows, null, 'public', true);
  // Walked by raw row, not by hydrated item: hydration drops a row whose post
  // was hidden or labelled NSFW after the list read it, and a dropped row still
  // occupies its raw position. Left out of the count, nextOffset fell short by
  // one per hidden row and the next page re-read (and repeated) the rows after
  // it.
  const hydratedById = new Map(hydratedRecipes.map((recipe) => [recipe.item.id, recipe]));
  const searchMatchedIds = normalizedQuery
    ? await recheckSearchedMarketplaceItems(
      adminSupabase,
      hydratedRecipes.flatMap(({ item }) => (item.post ? [item] : [])),
      normalizedQuery,
    )
    : null;
  const pageItems: MarketplaceResourceListItem[] = [];
  const pageRows: BundleRow[] = [];
  let consumedRowCount = 0;

  for (const row of rows) {
    const hydrated = hydratedById.get(row.id);
    const item = hydrated?.item;
    if (!item?.post) {
      consumedRowCount += 1;
      continue;
    }

    // Judged on the post as stored, as the database's listing gate judged it;
    // matched on the post as shown, as its search document holds it.
    // Graded on what the recipe holds as well as the kinds it is sold with: a Remix link on a post that
    // sells no Remix is still the creator's link (review of #853), as the database's rule counts it.
    const quality = assessMarketplaceListingQuality({
      title: item.title,
      summary: item.summary,
      previewText: item.previewText,
      accessMode: item.accessMode,
      priceUsdCents: item.priceUsdCents,
      resourceKinds: item.resourceKinds,
      itemCounts: item.lockedPreview.itemCounts,
      post: hydrated?.storedPost ?? item.post,
      seller: item.seller,
    });

    // The list's SQL finds a recipe under Remix by what its row stores (`has_remix`), and a recipe on
    // a post with no creation sells no Remix whatever it stores (owner, 2026-11-17): the page leaves
    // out a row the Remix filter found whose recipe is served with none, as the fallback's check does.
    const isEligible = quality.eligible
      && (resource !== 'remix' || item.resourceKinds.includes('remix'))
      && (searchMatchedIds === null || searchMatchedIds.has(item.id));
    if (isEligible && pageItems.length >= limit) {
      // This is an eligible lookahead row that has not been returned. Leave
      // its raw position for the next page instead of skipping it.
      break;
    }

    consumedRowCount += 1;
    if (isEligible) {
      pageItems.push(item);
      pageRows.push(row);
    }
  }
  // As a buyer's unlock would add them.
  const referenceCounts = await countListedRecipeReferences(pageRows, null);

  return {
    items: pageItems.map((item) => withCreationReferenceCounts(item, referenceCounts.get(item.postId))),
    pageInfo: {
      hasMore,
      nextOffset: hasMore ? offset + consumedRowCount : null,
      offset,
      limit,
    },
  };
}

const getCachedMarketplaceResourceListBase = unstable_cache(
  async (
    filter: MarketplaceResourceFilter,
    resource: MarketplaceResourceKindFilter,
    sort: MarketplaceResourceSort,
    limit: number,
    tool: string | null,
  ) => getMarketplaceResourceListBase({
    filter,
    resource,
    tool,
    q: null,
    sort,
    offset: 0,
    limit,
  }),
  ['marketplace-resource-list-base-v5'],
  {
    revalidate: 60,
    // SHOWCASE_FEED_CACHE_TAG is load-bearing, not incidental. The listing
    // joins `posts`, and the moderation take-down path
    // (`admin-moderation-service.ts:98`) invalidates *only* the feed tag —
    // never the marketplace one. Dropping it here to stop unrelated events
    // busting this cache would leave taken-down content listed in the
    // marketplace for up to the revalidate window. Narrowing it means first
    // making every post-visibility path invalidate the marketplace tag too.
    tags: [MARKETPLACE_RESOURCE_LIST_CACHE_TAG, SHOWCASE_FEED_CACHE_TAG],
  },
);

function isMissingIncrementalCacheError(error: unknown): boolean {
  return error instanceof Error && error.message.includes('incrementalCache missing');
}

async function loadCachedMarketplaceResourceListBase(
  filter: MarketplaceResourceFilter,
  resource: MarketplaceResourceKindFilter,
  sort: MarketplaceResourceSort,
  limit: number,
  tool: string | null,
) {
  try {
    return await getCachedMarketplaceResourceListBase(filter, resource, sort, limit, tool);
  } catch (error) {
    if (isMissingIncrementalCacheError(error)) {
      return getMarketplaceResourceListBase({
        filter,
        resource,
        tool,
        q: null,
        sort,
        offset: 0,
        limit,
      });
    }

    throw error;
  }
}

async function localizeMarketplaceResourceListPage(
  page: MarketplaceResourceListPage,
  countryCode: string | null,
): Promise<MarketplaceResourceListPage> {
  if (countryCode?.toUpperCase() !== 'IN') {
    return page;
  }

  return {
    ...page,
    items: await Promise.all(page.items.map(async (item) => ({
      ...item,
      priceQuote: await buildPriceQuote(item.priceUsdCents, countryCode),
    }))),
  };
}

export async function getMarketplaceResourceList(
  options?: MarketplaceResourceListOptions,
): Promise<MarketplaceResourceListPage> {
  const {
    filter = 'all',
    resource = 'all',
    tool = null,
    q = null,
    sort = 'recent',
    offset = 0,
    limit = MARKETPLACE_DEFAULT_PAGE_SIZE,
    countryCode = null,
  } = options ?? {};
  const normalizedToolFilter = tool ? slugifySourceTool(tool) : '';
  const normalizedQuery = normalizeMarketplaceSearchQuery(q);

  const page = shouldCacheMarketplaceResourceListBasePage({
    offset,
    limit,
    tool: normalizedToolFilter,
    query: normalizedQuery,
  })
    ? await loadCachedMarketplaceResourceListBase(
      filter,
      resource,
      // A page without a query: 'relevance' reads as 'recent' there.
      sort === 'relevance' ? 'recent' : sort,
      limit,
      normalizedToolFilter || null,
    )
    : await getMarketplaceResourceListBase({
      filter,
      resource,
      tool: normalizedToolFilter || null,
      q: normalizedQuery || null,
      sort,
      offset,
      limit,
    });

  return localizeMarketplaceResourceListPage(page, countryCode);
}

type PurchasedRevisionRow = {
  revision_number: number;
  is_latest: boolean;
  title: string;
  summary: string;
  preview_text: string;
  access_mode: PersistedPostResourceBundleAccessMode;
  price_usd_cents: number;
  prompt_text: string | null;
  notes_markdown: string | null;
  workflow_share_url: string | null;
  workflow_snapshot: unknown;
  attachments: unknown;
  allow_remix: boolean;
  resource_sections: unknown;
  resource_items: unknown;
  created_at: string;
  content_fingerprint: string;
};

/**
 * Reads the revision this buyer pinned at checkout. Degrades to null rather
 * than throwing: a missing revision must never take down an unlock the buyer
 * is otherwise entitled to read. Not where null would say more than that
 * (`throwOnError`): a project in private is read as the buyer took it.
 */
async function loadPurchasedBundleRevision(
  adminSupabase: SupabaseClient,
  bundleId: string,
  buyerUserId: string,
  options: { throwOnError?: boolean } = {},
): Promise<PurchasedRevisionRow | null> {
  const { data, error } = await adminSupabase.rpc('get_purchased_post_resource_bundle_revision', {
    p_bundle_id: bundleId,
    p_buyer_user_id: buyerUserId,
  });

  if (error) {
    if (!isMissingPostResourceBundlesSchemaError(error)) {
      logBackendError('post_resource_purchased_revision_load_failed', { error: error });
      // A reader that would take "no revision" for "nothing more was bought" hears of it.
      if (options.throwOnError) throw error;
    }
    return null;
  }

  const [row] = (data ?? []) as PurchasedRevisionRow[];
  return row ?? null;
}

function toPurchasedRevision(
  row: PurchasedRevisionRow | null,
): PurchasedPostResourceBundleRevision | null {
  // Nothing to offer when the buyer's revision is still the current one.
  if (!row || row.is_latest) {
    return null;
  }

  const legacyResources: PostResourceBundleResources = {
    promptText: normalizeText(row.prompt_text),
    notesMarkdown: normalizeText(row.notes_markdown),
    workflowShareUrl: normalizeText(row.workflow_share_url),
    workflowSnapshot: row.workflow_snapshot
      ? serializeWorkflowGraph(normalizeWorkflowGraph(row.workflow_snapshot))
      : null,
    attachments: normalizeAttachments(row.attachments),
    allowRemix: Boolean(row.allow_remix),
    sections: normalizePostResourceSections(row.resource_sections),
  };

  return {
    revisionNumber: row.revision_number,
    purchasedAt: row.created_at,
    title: normalizeBundleDisplayTitle(row.title),
    summary: row.summary ?? '',
    previewText: row.preview_text,
    accessMode: row.access_mode === 'paid' ? 'paid' : 'free',
    priceUsdCents: row.price_usd_cents,
    resources: {
      ...legacyResources,
      items: normalizePostResourceItems(row.resource_items, legacyResources),
    },
    mediaItems: [],
  };
}

export async function getPostResourceBundleDetailByPostId(
  postId: string,
  options?: {
    viewerUserId?: string | null;
    countryCode?: string | null;
    adminSupabase?: SupabaseClient;
    /** The post's `is_nsfw`, when the caller has just read its row; read here otherwise. */
    isNsfw?: boolean;
    /**
     * The caller is opening the viewer's own purchase (the buyer library). A
     * purchase is the entitlement, so its buyer skips the NSFW reveal gate;
     * the purchase lookup below still decides, never this flag alone.
     */
    entitledPurchase?: boolean;
    /**
     * Whether a viewer without access is told how many of the creation's
     * inputs the unlock adds (B3), which costs a read. A caller that reads the
     * detail only to decide access (a buy, a file, a remix) passes false.
     */
    countLockedReferences?: boolean;
    /**
     * The caller's own request named this post by its id: the post page, the
     * post's recipe route, a buy from it. That is what reaches a recipe on a
     * post shared by link (decision D5, 2026-12-04): a link-only post answers
     * only to its post id, and so does its recipe. Off by default, and never
     * set by a caller that got the post id from a recipe id, an asset id or a
     * creation id (the marketplace's detail route, a list): for those a
     * link-only recipe is answered as none, as before D5.
     * `link-only-recipe-reach-guard.test.ts` names the callers that may set it.
     */
    reachedByPostId?: boolean;
  }
): Promise<PostResourceBundleDetail | null> {
  const {
    viewerUserId = null,
    countryCode = null,
    adminSupabase = createServiceClient(),
    isNsfw,
    entitledPurchase = false,
    countLockedReferences = true,
    reachedByPostId = false,
  } = options ?? {};
  const selectBundle = (selectColumns: string) =>
    adminSupabase
      .from('post_resource_bundles')
      .select(selectColumns)
      .eq('post_id', postId)
      .maybeSingle();
  let { data, error } = await selectBundle(BUNDLE_ROW_SELECT);
  if (isMissingPostResourceRetirementColumnError(error)) {
    ({ data, error } = await selectBundle(BUNDLE_ROW_SELECT_WITHOUT_RETIREMENT));
  }
  if (isMissingPostResourceItemsColumnError(error)) {
    ({ data, error } = await selectBundle(BUNDLE_ROW_SELECT_LEGACY));
  }

  if (error) {
    if (isMissingPostResourceBundlesSchemaError(error)) {
      return null;
    }

    logBackendError('post_resource_bundle_load_failed', { error: error });
    throw error;
  }

  const row = (data as BundleRow | null) ?? null;
  if (!row) {
    return null;
  }

  // Every check below goes by the post id as the database spells it. Postgres
  // found the recipe by the caller's spelling whatever its case, but answers
  // with its own, so an NSFW post looked up by an id in capitals read as safe.
  const recipePostId = row.post_id;
  const nsfwGated = row.owner_user_id !== viewerUserId
    && (isNsfw ?? (await loadNsfwPostIds(adminSupabase, [recipePostId])).has(recipePostId));
  if (nsfwGated && !entitledPurchase && !await hasNsfwReveal(adminSupabase, recipePostId, viewerUserId)) return null;

  // Entitlement is resolved before the publish gate, because a delisted or
  // retired bundle must still open for the people who bought it -- that is the
  // whole promise of a purchase surviving the creator removing the unlock.
  let viewerHasPurchased = false;
  let viewerPurchaseId: string | null = null;
  if (viewerUserId && viewerUserId !== row.owner_user_id) {
    const { data: purchaseData, error: purchaseError } = await adminSupabase
      .from('post_resource_bundle_purchases')
      .select('id, bundle_id, buyer_user_id')
      .eq('bundle_id', row.id)
      .eq('buyer_user_id', viewerUserId)
      .maybeSingle();

    if (purchaseError && !isMissingPostResourceBundlesSchemaError(purchaseError)) {
      logBackendError('post_resource_purchase_state_load_failed', { error: purchaseError });
    } else {
      viewerHasPurchased = Boolean(purchaseData);
      viewerPurchaseId = (purchaseData as { id?: string } | null)?.id ?? null;
    }
  }

  // Whatever show_mature or the reveal say, a buyer reads what they bought;
  // anyone else still needs a reveal.
  if (nsfwGated && entitledPurchase && !viewerHasPurchased && !await hasNsfwReveal(adminSupabase, recipePostId, viewerUserId)) {
    return null;
  }

  if (
    !isBundlePublishedForMarketplace(row)
    && row.owner_user_id !== viewerUserId
    && !viewerHasPurchased
  ) {
    return null;
  }

  const viewerIsOwner = Boolean(viewerUserId && viewerUserId === row.owner_user_id);
  const viewerCanAccess = canViewerAccessBundle(row, viewerUserId, viewerHasPurchased);
  // A buyer keeps reading through a delisting, an archive and a tombstone; the
  // 'entitled' scope still enforces moderation state, so a take-down retracts
  // the unlock for everyone.
  // Anyone else reads it from a post on show: a public one, or, for a caller
  // whose request named the post, one shared by link.
  const postScope: LinkedPostScope = viewerIsOwner
    ? 'owner'
    : viewerHasPurchased
      ? 'entitled'
      : reachedByPostId
        ? 'link'
        : 'public';
  // The payload as stored, the creator's own `allowRemix` switch included:
  // the editor round-trips it, and it alone decides whether the creation's
  // inputs go to the people who unlock the recipe. Whether the recipe comes
  // with its Remix is `hydrated.allowRemix` (resolveRecipeAllowRemix).
  const normalizedResources = normalizeResources(row);
  // A recipe the creator shares the creation's inputs with (the stored switch)
  // reads them beside the reads above, so neither adds a wait to the post page
  // or the app's Details: for the unlock to merge them in, or for someone
  // without it to be told how many come with it (B3). The teaser gives up on a
  // slow read; the unlock waits for its references. The kept inputs come
  // embedded in that one request, so a failed read of them fails it, and the
  // recipe goes out without references (below): it never reads as "nothing
  // kept", which would list the uploads the run's settings name (#584).
  const readsCreationInputs = row.allow_remix === true && (viewerCanAccess || countLockedReferences);
  const creationInputsFailure = viewerCanAccess
    ? 'post_resource_recipe_reference_load_failed'
    : 'post_resource_locked_reference_count_failed';
  const [[hydrated], creationInputSource] = await Promise.all([
    hydrateBundleRows([row], countryCode, viewerIsOwner ? 'owner' : 'public', false, {
      postScope,
      allowNsfw: true, // The owner, reveal or purchase check above already authorized this single post.
      throwOnPostReadError: !viewerCanAccess,
    }),
    readsCreationInputs
      ? loadGenerationRecipeInputSources({
          adminSupabase,
          postIds: [recipePostId],
          signal: viewerCanAccess ? undefined : AbortSignal.timeout(RECIPE_REFERENCE_COUNT_TIMEOUT_MS),
        }).then(
          (sources) => sources.get(recipePostId) ?? null,
          (error: unknown) => {
            logBackendError(creationInputsFailure, { error: error });
            return null;
          },
        )
      : null,
  ]);
  if (!hydrated || (!viewerIsOwner && !hydrated.post)) {
    return null;
  }
  // What the creation's inputs add to the recipe: counted below for every
  // reader, and merged into the items for one with access.
  let referenceCounts: PostResourceItemCounts | null = null;

  // A project in private is read as its holder took it: what its creator adds and writes there is
  // nobody's to see yet (`projects-in-private.ts`). Its creator, who holds no purchase, reads it live.
  const isHeldInPrivate = viewerHasPurchased && hydrated.post?.visibility === 'private'
    && await isProjectInPrivate(adminSupabase, recipePostId);
  // What the buyer actually paid for. Later edits reach them as improvements,
  // but the revision pinned at checkout stays available so a creator cannot
  // hollow out a sold unlock.
  const purchasedRevisionRow = viewerHasPurchased && viewerUserId
    ? await loadPurchasedBundleRevision(adminSupabase, row.id, viewerUserId, { throwOnError: isHeldInPrivate })
    : null;
  const purchasedRevision = viewerCanAccess ? toPurchasedRevision(purchasedRevisionRow) : null;
  if (purchasedRevision && viewerPurchaseId) {
    purchasedRevision.mediaItems = await loadPurchasedProofMedia({
      adminSupabase,
      purchaseId: viewerPurchaseId,
      resources: purchasedRevision.resources,
      includeStoredUrls: true,
    });
  }

  // Bundles do not persist the creation's reference media as items; the saved
  // references live in generation_input_media and are surfaced here at read
  // time, as the recipe layer did before it was folded into stored bundles.
  // The gate is entitlement (viewerCanAccess covers owner, free unlock, and
  // paid purchase) plus the creator's stored remix opt-in on the bundle --
  // never the Remix every published creation recipe comes with since
  // 2026-10-27: the inputs can be personal and nobody else opted them in. For
  // non-owners the generation must also still be public, which is how a
  // moderation take-down retracts it. share_input_media_for_remix is
  // deliberately not consulted here — it governs restoring these files into a
  // viewer's own remix (/api/remix-source), not seeing them inside an unlock
  // they are entitled to. Failing to load references must degrade to the
  // bundle without them, never take the whole unlock down. Someone without
  // the recipe is told how many come with it, by the same read and gates, as
  // they stand for a buyer: the post live, the generation still public.
  if (creationInputSource) {
    try {
      const merged = mergeGenerationRecipeInputs(normalizedResources.items ?? [], await resolveGenerationRecipeInputs({
        adminSupabase,
        post: creationInputSource.post,
        // Without access this reads as no owner and no buyer: a would-be buyer.
        reader: {
          isOwner: viewerIsOwner,
          boughtTombstonedPost: viewerHasPurchased && hydrated.post?.tombstoned === true,
        },
      }));
      // Counted for a viewer with access too, so the recipe names the same
      // kinds once it is unlocked (the app's recipe page shows them either way).
      referenceCounts = merged.addedCounts;
      if (viewerCanAccess) {
        normalizedResources.items = merged.items;
      }
    } catch (error) {
      logBackendError(creationInputsFailure, { error: error });
    }
  }
  // A buyer is not served the copies of a creation now off public view (owner, 2026-11-04): an
  // operator's removal or its creator's archive withholds them from the recipe as it stands and from
  // the version they bought, and so from every file route that signs from those. Un-archiving serves
  // them again. The seller's editor keeps them: they are the seller's files.
  if (viewerCanAccess && !viewerIsOwner) {
    await withholdCopiesOfCreationsOffView(adminSupabase, [normalizedResources, purchasedRevision?.resources]);
  }
  const taken = isHeldInPrivate ? purchasedRevision : null;
  const lockedPreview = taken
    ? sanitizePostResourceBundleLockedPreview(buildPostResourceBundleLockedPreview(taken.resources, taken.purchasedAt)) ?? hydrated.lockedPreview
    : referenceCounts
      ? addPostResourceItemCountsToLockedPreview(hydrated.lockedPreview, referenceCounts)
      : hydrated.lockedPreview;
  const remix = resolvePostRemixCapability({
    generationId: hydrated.post?.generationId ?? hydrated.post?.remixCreationId ?? null,
    postFormat: hydrated.post?.postFormat ?? null,
    category: hydrated.post?.category ?? null,
    sourceKind: hydrated.post?.sourceKind ?? null,
    remixesAllowed: hydrated.post?.remixesAllowed,
    resourceBundle: {
      viewerCanAccess,
      allowRemix: hydrated.allowRemix,
      items: normalizedResources.items ?? [],
    },
  });

  return {
    ...hydrated,
    ...(taken ? { title: taken.title, summary: taken.summary, previewText: taken.previewText } : {}),
    // The recipe is named after the post, so a new name is a new version of it; a Story is not.
    ...(isHeldInPrivate && hydrated.post ? {
      post: {
        ...hydrated.post, title: (taken ?? hydrated).title, body: '', mediaUrl: null, mediaPreviewUrl: null, mediaRenditionUrl: null,
      },
    } : {}),
    resourceKinds: lockedPreview.resourceKinds,
    lockedPreview,
    status: row.status,
    resources: viewerCanAccess ? taken?.resources ?? normalizedResources : null,
    viewerHasPurchased,
    viewerIsOwner,
    viewerCanAccess,
    purchasedRevision: taken ? null : purchasedRevision,
    retiredAt: row.retired_at ?? null,
    tombstoned: Boolean(hydrated.post?.tombstoned),
    remixCapability: remix.capability,
    remixTarget: remix.target,
  };
}

/**
 * The seller dashboard's listing check, for an owner read that holds the post
 * row itself (the owner post list behind the app's Your Sales). It grades with
 * the display title and seller summary the dashboard builds, so the app and the
 * web sell page give one listing the same verdict.
 */
export function assessOwnerListingQuality(input: {
  ownerUserId: string;
  ownerProfile: { username: string | null; display_name: string | null; avatar_url: string | null } | null;
  bundle: {
    title: string | null | undefined;
    summary: string | null | undefined;
    previewText: string | null | undefined;
    accessMode: PersistedPostResourceBundleAccessMode;
    priceUsdCents: number;
    resourceKinds: PostResourceKind[];
    /** What the recipe holds by item type, where the read knows it (`MarketplaceQualityInput.itemCounts`). */
    itemCounts?: PostResourceItemCounts | null;
  };
  post: MarketplaceQualityInput['post'];
}): MarketplaceQualityAssessment {
  const profilesMap = new Map<string, ProfileRow>(
    input.ownerProfile ? [[input.ownerUserId, { id: input.ownerUserId, ...input.ownerProfile }]] : [],
  );

  return assessMarketplaceListingQuality({
    title: normalizeBundleDisplayTitle(input.bundle.title),
    summary: input.bundle.summary,
    previewText: input.bundle.previewText,
    accessMode: input.bundle.accessMode,
    priceUsdCents: input.bundle.priceUsdCents,
    resourceKinds: input.bundle.resourceKinds,
    itemCounts: input.bundle.itemCounts,
    post: input.post,
    seller: toSellerSummary(input.ownerUserId, profilesMap),
  });
}

/** How many unlocks the seller dashboard lists, newest first. */
const SELLER_RECENT_UNLOCK_LIMIT = 6;
/** How many posts without a recipe it offers one for, from each of two orders: most saved, and newest. */
const SELLER_RECIPE_CANDIDATE_LIMIT = 8;
/** The most posts it reads to find them past the ones that have a recipe. */
const SELLER_RECIPE_CANDIDATE_READ_CAP = 200;

/**
 * The seller's public posts that have no recipe, with each post's cover: the
 * most saved (then remixed, visited through a shared link, newest), then the
 * newest of the rest, so a post just shared is there to add one to. They are
 * where a recipe could go next, so a read that fails is null, logged, and
 * never the page.
 */
async function loadSellerRecipeCandidates(
  userId: string,
  postIdsWithRecipe: ReadonlySet<string>,
): Promise<SellerRecipeCandidate[] | null> {
  try {
    const readPostIds = (order: 'most-saved' | 'newest') => {
      const query = createServiceClient()
        .from('posts')
        .select('id')
        .eq('user_id', userId)
        .eq('visibility', 'public')
        .is('archived_at', null)
        .is('tombstoned_at', null)
        .eq('review_status', 'visible');
      const ordered = order === 'newest'
        ? query.order('created_at', { ascending: false })
        : query
          .order('save_count', { ascending: false })
          .order('remix_count', { ascending: false })
          .order('share_visit_count', { ascending: false })
          .order('created_at', { ascending: false });
      return ordered.limit(Math.min(postIdsWithRecipe.size + SELLER_RECIPE_CANDIDATE_LIMIT, SELLER_RECIPE_CANDIDATE_READ_CAP));
    };
    const [mostSaved, newest] = await Promise.all([readPostIds('most-saved'), readPostIds('newest')]);
    const error = mostSaved.error ?? newest.error;
    if (error) {
      logBackendError('post_resource_seller_candidates_load_failed', { error });
      return null;
    }

    const withoutRecipe = (data: unknown) => ((data ?? []) as Array<{ id: string }>)
      .map((row) => row.id)
      .filter((postId) => !postIdsWithRecipe.has(postId))
      .slice(0, SELLER_RECIPE_CANDIDATE_LIMIT);
    const postIds = Array.from(new Set([...withoutRecipe(mostSaved.data), ...withoutRecipe(newest.data)]));
    // A read of the posts that fails throws, to the catch below: it is not a
    // seller with no post to add a recipe to.
    const posts = await loadLinkedPostMap(postIds, 'owner', true, true);

    return postIds.flatMap((postId) => {
      const post = posts.get(postId)?.post;
      return post
        ? [{
            postId,
            title: post.title,
            postFormat: post.postFormat,
            mediaKind: post.mediaKind,
            mediaUrl: post.mediaUrl,
            mediaPreviewUrl: post.mediaPreviewUrl,
            saveCount: post.saveCount,
            remixCount: post.remixCount,
            shareVisitCount: post.shareVisitCount,
          }]
        : [];
    });
  } catch (error) {
    logBackendError('post_resource_seller_candidates_load_failed', { error });
    return null;
  }
}

type SellerUnlockOrderRow = Pick<OrderRow, 'id' | 'bundle_id' | 'buyer_user_id' | 'amount_subunits' | 'currency' | 'created_at'> & {
  razorpay_order_id: string | null;
};

/**
 * The newest unlocks of the seller's recipes, newest first. A free unlock
 * leaves a "paid" order of 0 subunits, and it is not a sale (decision 6,
 * 2026-10-17). Sales and free opens are read apart, and each kind keeps up to
 * half the list, the rest going to the newest of either: a run of free opens
 * does not push the sales off, and six sales do not hide a free open made
 * since.
 *
 * The list is serialised into the seller's page, so a buyer is a handle or a
 * name, never an account id: "Someone" with neither, and for every buyer when
 * the profiles cannot be read. A free opener with a block between them and
 * the seller, either way round, is not named, as their alert is not
 * (20261020053858), and no free opener is when the blocks cannot be read. A
 * paid buyer keeps their handle, as Recent sales did.
 */
async function loadSellerRecentUnlocks(sellerId: string, bundleIds: string[]): Promise<SellerRecipeUnlock[]> {
  if (bundleIds.length === 0) return [];
  const adminSupabase = createServiceClient();
  const readOrders = (sales: boolean) => {
    const query = adminSupabase
      .from('post_resource_bundle_orders')
      .select('id, bundle_id, buyer_user_id, razorpay_order_id, amount_subunits, currency, created_at')
      .in('bundle_id', bundleIds)
      .eq('status', 'paid');
    return (sales ? query.gt('amount_subunits', 0) : query.eq('amount_subunits', 0))
      .limit(SELLER_RECENT_UNLOCK_LIMIT)
      .order('created_at', { ascending: false });
  };
  const [salesRead, freeRead] = await Promise.all([readOrders(true), readOrders(false)]);
  const orderError = salesRead.error ?? freeRead.error;
  if (orderError) {
    logBackendError('post_resource_seller_sales_load_failed', { error: orderError });
    throw orderError;
  }

  const newestFirst = (first: SellerUnlockOrderRow, second: SellerUnlockOrderRow) => (
    new Date(second.created_at).getTime() - new Date(first.created_at).getTime()
  );
  const sales = (salesRead.data ?? []) as SellerUnlockOrderRow[];
  const freeOpens = (freeRead.data ?? []) as SellerUnlockOrderRow[];
  const half = Math.floor(SELLER_RECENT_UNLOCK_LIMIT / 2);
  const kept = [...sales.slice(0, half), ...freeOpens.slice(0, half)];
  const rest = [...sales.slice(half), ...freeOpens.slice(half)].sort(newestFirst);
  const orders = [...kept, ...rest.slice(0, SELLER_RECENT_UNLOCK_LIMIT - kept.length)].sort(newestFirst);

  const isSale = (row: SellerUnlockOrderRow) => row.amount_subunits > 0;
  const [buyerProfiles, blockedBuyerIds] = await Promise.all([
    loadProfileMap(orders.map((row) => row.buyer_user_id)),
    loadBlockedCreatorIds({
      adminSupabase,
      creatorIds: orders.filter((row) => !isSale(row)).map((row) => row.buyer_user_id),
      viewerUserId: sellerId,
    }).catch((error: unknown) => {
      logBackendError('post_resource_seller_unlock_blocks_load_failed', { error });
      return null;
    }),
  ]);

  return orders.map((row) => {
    const paid = isSale(row);
    const buyerProfile = buyerProfiles.get(row.buyer_user_id);
    const name = paid || (blockedBuyerIds && !blockedBuyerIds.has(row.buyer_user_id))
      ? (buyerProfile?.username ? `@${buyerProfile.username}` : buyerProfile?.display_name?.trim() || null)
      : null;

    return {
      id: row.id,
      bundleId: row.bundle_id,
      buyerLabel: name ?? 'Someone',
      named: name !== null,
      paid,
      // An unlock with credits is a USD order of the price in credits, one a
      // cent, whose order reference says so (unlock_post_resource_bundle_with_credits).
      paidInCredits: paid && (row.razorpay_order_id?.startsWith('credits_') ?? false),
      amountSubunits: row.amount_subunits,
      currency: row.currency,
      createdAt: row.created_at,
    };
  });
}

/**
 * The seller's deleted posts that had a recipe, newest deleted first. Every
 * deleted post leaves an audit, one with no recipe without an access mode. A
 * post deleted while it had buyers is tombstoned, not removed, so its bundle
 * is still one of the seller's recipes (where `post.tombstoned` labels it),
 * and its audit is left out here so the post is not listed twice.
 */
async function loadSellerDeletedSnapshots(
  userId: string,
  listedPostIds: ReadonlySet<string>,
): Promise<DeletedPostResourceSnapshot[]> {
  const { data, error } = await createServiceClient()
    .from('post_deletion_audits')
    .select('id, post_id, title, visibility, source_kind, bundle_access_mode, bundle_status, bundle_price_usd_cents, bundle_resource_kinds, sales_count, earnings_usd_cents, had_paid_orders, deleted_at')
    .eq('owner_user_id', userId)
    .not('bundle_access_mode', 'is', null)
    .order('deleted_at', { ascending: false });

  if (error) {
    logBackendError('post_resource_deleted_snapshots_load_failed', { error });
    throw error;
  }

  return ((data ?? []) as Array<{
    id: string;
    post_id: string | null;
    title: string;
    visibility: ShowcaseVisibility;
    source_kind: RawShowcaseSourceKind;
    bundle_access_mode: PersistedPostResourceBundleAccessMode | null;
    bundle_status: PostResourceBundleStatus | null;
    bundle_price_usd_cents: number | null;
    bundle_resource_kinds: unknown;
    sales_count: number;
    earnings_usd_cents: number;
    had_paid_orders: boolean;
    deleted_at: string;
  }>)
    .filter((row) => !row.post_id || !listedPostIds.has(row.post_id))
    .map((row) => ({
      id: row.id,
      title: row.title,
      visibility: row.visibility,
      sourceKind: normalizeShowcaseSourceKind(row.source_kind),
      bundleAccessMode: row.bundle_access_mode,
      bundleStatus: row.bundle_status,
      bundlePriceUsdCents: row.bundle_price_usd_cents,
      resourceKinds: Array.isArray(row.bundle_resource_kinds)
        ? row.bundle_resource_kinds.filter(
            (kind): kind is PostResourceKind =>
              kind === 'prompt' || kind === 'workflow' || kind === 'files' || kind === 'notes' || kind === 'remix'
          )
        : [],
      salesCount: row.sales_count,
      earningsUsdCents: row.earnings_usd_cents,
      hadPaidOrders: row.had_paid_orders,
      deletedAt: row.deleted_at,
    }));
}

export async function getSellerPostResourceBundleDashboard(
  userId: string,
  options?: {
    countryCode?: string | null;
  }
): Promise<SellerPostResourceBundleDashboard> {
  const countryCode = options?.countryCode ?? null;
  const adminSupabase = createServiceClient();
  const selectBundles = (selectColumns: string) =>
    adminSupabase
      .from('post_resource_bundles')
      .select(selectColumns)
      .eq('owner_user_id', userId)
      .order('created_at', { ascending: false });
  let { data, error } = await selectBundles(BUNDLE_ROW_SELECT);
  if (isMissingPostResourceItemsColumnError(error)) {
    ({ data, error } = await selectBundles(BUNDLE_ROW_SELECT_LEGACY));
  }

  if (error) {
    if (isMissingPostResourceBundlesSchemaError(error)) {
      return {
        bundles: [],
        deletedSnapshots: [],
        recentUnlocks: [],
        recipeCandidates: [],
        totalSalesCount: 0,
        totalFreeUnlockCount: 0,
        totalEarningsUsdCents: 0,
        generatedAt: new Date().toISOString(),
      };
    }

    logBackendError('post_resource_seller_bundles_load_failed', { error: error });
    throw error;
  }

  const rows = (data ?? []) as unknown as BundleRow[];
  // A recipe removed after it was unlocked is retired: its row stays for its
  // buyers, but its post has no recipe, and the editor adds one there again.
  const postIdsWithRecipe = new Set(rows.filter((row) => !row.retired_at).map((row) => row.post_id));
  // Read beside the rest: it fails to null, never the page.
  const recipeCandidatesRead = loadSellerRecipeCandidates(userId, postIdsWithRecipe);
  const [hydratedBundles, recentUnlocks, deletedSnapshots] = await Promise.all([
    // With its media previews, so each row draws the post's cover (a clip's
    // poster, never the clip). A read of the posts that fails fails the page:
    // each recipe would read as one whose post is gone, which nobody can buy.
    hydrateBundleRows(rows, countryCode, 'owner', true, {
      creationReferencesFor: { ownerUserId: userId },
      throwOnPostReadError: true,
    }),
    loadSellerRecentUnlocks(userId, rows.map((row) => row.id)),
    loadSellerDeletedSnapshots(userId, new Set(rows.map((row) => row.post_id))),
  ]);
  const bundles = hydratedBundles.map((bundle, index) => ({
    ...bundle,
    status: rows[index]?.status ?? 'draft',
    retiredAt: rows[index]?.retired_at ?? null,
    earningsUsdCents: rows[index]?.earnings_usd_cents ?? 0,
    quality: assessMarketplaceListingQuality({
      title: bundle.title,
      summary: bundle.summary,
      previewText: bundle.previewText,
      accessMode: bundle.accessMode,
      priceUsdCents: bundle.priceUsdCents,
      resourceKinds: bundle.resourceKinds,
      itemCounts: bundle.lockedPreview.itemCounts,
      post: bundle.post,
      seller: bundle.seller,
    }),
  }));

  return {
    bundles,
    deletedSnapshots,
    recentUnlocks,
    recipeCandidates: await recipeCandidatesRead,
    totalSalesCount: rows.reduce((sum, row) => sum + row.sales_count, 0),
    totalFreeUnlockCount: rows.reduce((sum, row) => sum + (row.free_unlock_count ?? 0), 0),
    totalEarningsUsdCents: rows.reduce((sum, row) => sum + row.earnings_usd_cents, 0),
    generatedAt: new Date().toISOString(),
  };
}

const RESOURCE_IDENTIFIER_UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function resolvePostIdForResourceIdentifier(identifier: string): Promise<string | null> {
  // Both bundle ids and legacy marketplace asset ids are uuid columns. The
  // identifier arrives raw from an unauthenticated route path segment and
  // postgrest-js does not escape `.or()` filter values, so anything that is
  // not a plain UUID is rejected before it can reach the filter expression.
  const normalizedIdentifier = typeof identifier === 'string' ? identifier.trim().toLowerCase() : '';
  if (!RESOURCE_IDENTIFIER_UUID_PATTERN.test(normalizedIdentifier)) {
    return null;
  }

  const adminSupabase = createServiceClient();
  const { data, error } = await adminSupabase
    .from('post_resource_bundles')
    .select('post_id, legacy_asset_id')
    .or(`id.eq.${normalizedIdentifier},legacy_asset_id.eq.${normalizedIdentifier}`)
    .maybeSingle();

  if (error) {
    if (isMissingPostResourceBundlesSchemaError(error)) {
      const { data: legacyAsset, error: legacyError } = await adminSupabase
        .from('marketplace_assets')
        .select('post_id')
        .eq('id', normalizedIdentifier)
        .maybeSingle();

      if (legacyError) {
        if (!isMissingMarketplaceSchemaError(legacyError)) {
          logBackendError('marketplace_legacy_post_id_resolve_failed', { error: legacyError });
        }
        return null;
      }

      return (legacyAsset?.post_id as string | null) ?? null;
    }

    logBackendError('post_resource_bundle_post_id_resolve_failed', { error: error });
    return null;
  }

  return (data?.post_id as string | null) ?? null;
}

export async function getBundleForOrderByPostId(postId: string): Promise<BundleRow | null> {
  const adminSupabase = createServiceClient();
  const selectBundle = (selectColumns: string) =>
    adminSupabase
      .from('post_resource_bundles')
      .select(selectColumns)
      .eq('post_id', postId)
      .maybeSingle();
  let { data, error } = await selectBundle(BUNDLE_ROW_SELECT);
  if (isMissingPostResourceItemsColumnError(error)) {
    ({ data, error } = await selectBundle(BUNDLE_ROW_SELECT_LEGACY));
  }

  if (error) {
    if (isMissingPostResourceBundlesSchemaError(error)) {
      return null;
    }

    logBackendError('post_resource_bundle_by_post_load_failed', { error: error });
    throw error;
  }

  return (data as BundleRow | null) ?? null;
}
