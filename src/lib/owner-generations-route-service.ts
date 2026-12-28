import 'server-only';
import { resolveLinkedAccountIds } from '@/lib/account-identity';
import { logBackendError } from '@/lib/backend-logger';

import type { SupabaseClient } from '@supabase/supabase-js';

import {
  buildLegacyGenerationInputMedia,
  creationMaySharePostInputs,
  loadGenerationInputMediaMap,
  type GenerationInputMediaItem,
} from '@/lib/generation-input-media';
import { buildGenerationPaywallPrefill } from '@/lib/generation-paywall';
import { isMissingPostResourceRetirementColumnError } from '@/lib/posts-server';
import { generationInputOrigin, loadSourceGenerationOwners, needsSourceGenerationOwner } from '@/lib/generation-input-origin';
import { loadRecipePassOnFolders } from '@/lib/recipe-pass-on';
import { isRemixRecipeMode } from '../../ugc-mobile/lib/creation-recipe/creation-recipe';
import { classifyVisualMedia } from '@/lib/media-contract';
import { getAudioGenerationKind, isAudioModel } from '@/lib/models';
import { buildVisualMediaDescriptor, type MediaPreviewStatus, type VisualMediaDescriptor } from '@/lib/media-descriptor';
import { getUserOwnedStoredMediaLocation } from '@/lib/storage-ownership';
import { buildMediaProxyUrl } from '@/lib/media-urls';
import { resolveOwnedStoredMediaUrlMap } from '@/lib/owned-media-url-batch';
import { toUsablePreviewSize } from '@/lib/preview-dimensions';
import { isTemplateResultGeneration, TEMPLATE_RESULT_MODEL } from '@/lib/template-result';
import { wholeSavedPrompt } from '@/lib/whole-saved-prompt';
import { isPreviewRun } from '../../ugc-mobile/lib/seedance-preview/seedance-preview';

export type OwnerGenerationsRouteClient = SupabaseClient;

type GenerationRow = {
  id: string;
  user_id?: string;
  output_url: string | null;
  preview_url?: string | null;
  /** Storage path of the 1440px display rendition, beside the preview; null when none was stored. */
  display_url?: string | null;
  preview_thumbhash?: string | null;
  preview_status?: MediaPreviewStatus;
  preview_width?: number | null;
  preview_height?: number | null;
  playback_rendition_path?: string | null;
  playback_rendition_source?: string | null;
  playback_rendition_status?: string;
  creation_mode?: 'motion' | null;
  showcase_asset_path?: string | null;
  status: string;
  created_at: string;
  completed_at?: string | null;
  workflow_settings?: unknown;
  model: string;
  category?: string | null;
  prompt?: string | null;
  template_run_id?: string | null;
  template_run_step_id?: string | null;
  studio_visible?: boolean;
  /** Set when the output's only source is known to be gone; see the 20260908061500 migration. */
  source_unavailable_at?: string | null;
  /** The recipe this run remixed (20261105123244), whose files its recipe passes on. */
  remix_recipe_bundle_id?: string | null;
  /** The creation this run remixed or re-ran, read for its post's recipe when that post is the caller's own. */
  source_generation_id?: string | null;
  /** That recipe's terms when the run started: its post's recipe is held to them (free stays free, paid stays paid). */
  remix_recipe_mode?: string | null;
  /** Written by the failure settlement once it has given the held cost back. */
  refunded?: boolean | null;
  error_message?: string | null;
  /** Set by an admin removal, which archives the row too (20260820010000). */
  moderation_removed_at?: string | null;
  /** Set by its creator's archive, or by an admin removal. */
  archived_at?: string | null;
};

/**
 * Runs whose outputs reach Studio. A succeeded run is represented by its one
 * canonical result. A cancelled or failed run has no result, and its finished
 * steps are credits the person spent, so each one that the run's ending made
 * studio-visible is listed. Creator test runs never are.
 */
const STUDIO_TEMPLATE_RUN_STATUSES = ['succeeded', 'cancelled', 'failed'] as const;
type StudioTemplateRunStatus = typeof STUDIO_TEMPLATE_RUN_STATUSES[number];

function isStudioTemplateRunStatus(status: string): status is StudioTemplateRunStatus {
  return (STUDIO_TEMPLATE_RUN_STATUSES as readonly string[]).includes(status);
}

type TemplateRunStudioRow = {
  id: string;
  template_id: string;
  result_generation_id: string | null;
  status: string;
};

type TemplateStudioMetadata = {
  runId: string;
  templateId: string;
  templateTitle: string | null;
  runStatus: StudioTemplateRunStatus;
};

type LinkedPostBundleRow = {
  post_id: string;
  access_mode: 'free' | 'paid';
  status: 'draft' | 'published';
  price_usd_cents: number;
  retired_at?: string | null;
};

/** The recipe a linked post sells, summarized as the owner's post list summarizes it. */
type LinkedPostBundle = {
  accessMode: 'free' | 'paid';
  status: 'draft' | 'published';
  priceUsdCents: number;
};

type LinkedPostRow = {
  id: string;
  generation_id: string | null;
  title: string | null;
  visibility: 'public' | 'unlisted' | 'private';
  archived_at: string | null;
  /** Lifetime views, for the count Studio and the app draw on a creation. */
  view_count: number | null;
  review_status: string | null;
  tombstoned_at: string | null;
};

export type OwnerGenerationsRoutePayload = {
  generations: Array<Record<string, unknown>>;
  pagination: {
    limit: number;
    hasMore: boolean;
    nextCursor: string | null;
  };
};

const DEFAULT_GENERATIONS_PAGE_LIMIT = 80;
const MAX_GENERATIONS_PAGE_LIMIT = 100;
const MAX_GENERATION_STATUS_IDS = 50;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * The statuses a library read can be narrowed to (`status=`). The app's Failed
 * scope pages only failed runs with it, where it used to page the whole
 * library and keep the failures, reading every success on the way.
 */
const OWNER_GENERATIONS_STATUS_FILTERS = ['failed'] as const;
type OwnerGenerationsStatusFilter = typeof OWNER_GENERATIONS_STATUS_FILTERS[number];

/**
 * The archive states a library read can be narrowed to (`archived=`). The app's
 * Archived scope pages only archived runs with it, where it used to page the
 * whole library and keep the archived ones. It implies `includeArchived=true`.
 */
const OWNER_GENERATIONS_ARCHIVED_FILTERS = ['only'] as const;
type OwnerGenerationsArchivedFilter = typeof OWNER_GENERATIONS_ARCHIVED_FILTERS[number];

/** A library read the route refuses before it reads anything; the adapter answers it 400. */
export class OwnerGenerationsQueryError extends Error {
  readonly code = 'INVALID_GENERATIONS_QUERY';
}

function parseStatusFilter(value: string | null): OwnerGenerationsStatusFilter | null {
  if (value === null) return null;
  const candidate = value.trim();
  if ((OWNER_GENERATIONS_STATUS_FILTERS as readonly string[]).includes(candidate)) {
    return candidate as OwnerGenerationsStatusFilter;
  }
  // Ignoring it would answer `status=succeeded` with every run as if it were filtered.
  throw new OwnerGenerationsQueryError(`status must be one of: ${OWNER_GENERATIONS_STATUS_FILTERS.join(', ')}.`);
}

function parseArchivedFilter(value: string | null): OwnerGenerationsArchivedFilter | null {
  if (value === null) return null;
  const candidate = value.trim();
  if ((OWNER_GENERATIONS_ARCHIVED_FILTERS as readonly string[]).includes(candidate)) {
    return candidate as OwnerGenerationsArchivedFilter;
  }
  // Ignoring it would answer `archived=none` with archived runs as if it were filtered.
  throw new OwnerGenerationsQueryError(`archived must be one of: ${OWNER_GENERATIONS_ARCHIVED_FILTERS.join(', ')}.`);
}

function readStringSetting(settings: unknown, key: string): string | null {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return null;
  const value = (settings as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
}

function withoutWorkflowSettings<T extends { workflow_settings?: unknown }>(value: T): Omit<T, 'workflow_settings'> {
  const nextValue = { ...value };
  delete nextValue.workflow_settings;
  return nextValue;
}

export function projectGenerationForStudio(
  generation: GenerationRow,
  isTemplateResult: boolean,
): Record<string, unknown> {
  const projected = { ...withoutWorkflowSettings(generation) } as Record<string, unknown>;
  delete projected.template_run_id;
  delete projected.template_run_step_id;
  // Read for the pass-on folder (remix plan, phase 1b), never shown (#708's max review).
  delete projected.remix_recipe_bundle_id;
  // Read for the recipe of the caller's own post it remixed (`own_source_post_bundle`), never shown.
  delete projected.source_generation_id;
  delete projected.studio_visible;
  delete projected.user_id;
  delete projected.preview_width;
  delete projected.preview_height;
  // A storage key, not an address; the signed form travels on `media.displayUrl`.
  delete projected.display_url;
  delete projected.playback_rendition_path;
  delete projected.playback_rendition_source;
  delete projected.playback_rendition_status;
  if (isTemplateResult) {
    delete projected.prompt;
    projected.model = TEMPLATE_RESULT_MODEL;
  }
  return projected;
}

function getWorkflowSettings(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? value as Record<string, unknown> : null;
}

function getWorkflowOutputCount(workflowSettings: Record<string, unknown> | null): number | null {
  const outputs = workflowSettings?.outputs;
  return Array.isArray(outputs) && outputs.length > 0 ? outputs.length : null;
}

function inferVisualContentType(value: string | null): string | null {
  if (!value) return null;
  if (/\.(mp4|mov|m4v|webm)(\?|$)/i.test(value) || value.startsWith('generated_videos/')) return 'video/unknown';
  if (/\.(avif|gif|jpe?g|png|webp)(\?|$)/i.test(value) || value.startsWith('generated_images/')) return 'image/unknown';
  if (/\.(mp3|m4a|wav|aac)(\?|$)/i.test(value) || value.startsWith('generated_audio/')) return 'audio/unknown';
  return null;
}

function getPersistedOutputStoragePaths(
  workflowSettings: Record<string, unknown> | null,
): string[] {
  const outputs = workflowSettings?.outputs;
  if (!Array.isArray(outputs)) {
    return [];
  }

  return outputs.flatMap((output) => {
    if (!output || typeof output !== 'object') {
      return [];
    }

    const storagePath = (output as Record<string, unknown>).storagePath;
    return typeof storagePath === 'string' && storagePath ? [storagePath] : [];
  });
}

function getPersistedOutputUrls(
  workflowSettings: Record<string, unknown> | null,
  resolvedMediaUrls: Map<string, string | null>,
): string[] {
  return getPersistedOutputStoragePaths(workflowSettings)
    .map((storagePath) => resolvedMediaUrls.get(storagePath) ?? null)
    .filter((url): url is string => Boolean(url));
}

function resolveShowcaseAssetUrl(
  adminSupabase: OwnerGenerationsRouteClient,
  showcaseAssetPath: string,
): string {
  const { data } = adminSupabase.storage.from('showcase_media').getPublicUrl(showcaseAssetPath);
  return data.publicUrl;
}

function resolveGenerationOutputUrl(
  adminSupabase: OwnerGenerationsRouteClient,
  generation: GenerationRow,
  resolvedMediaUrls: Map<string, string | null>,
): string | null {
  if (generation.showcase_asset_path) {
    return resolveShowcaseAssetUrl(adminSupabase, generation.showcase_asset_path);
  }

  if (!generation.output_url) {
    return null;
  }

  return resolvedMediaUrls.get(generation.output_url) ?? null;
}

function resolveGenerationPreviewUrl(
  generation: GenerationRow,
  outputUrl: string | null,
  resolvedMediaUrls: Map<string, string | null>,
): string | null {
  const previewSource = generation.preview_url || null;
  if (previewSource) {
    return resolvedMediaUrls.get(previewSource) ?? null;
  }

  if (generation.category === 'image') {
    return outputUrl;
  }

  return null;
}

/**
 * The 1440px display rendition, signed under the owner prefix exactly like the
 * preview. Null when none was stored, and the viewer then opens `url`, which
 * is what it did before the column existed.
 */
function resolveGenerationDisplayUrl(
  generation: GenerationRow,
  resolvedMediaUrls: Map<string, string | null>,
): string | null {
  const displaySource = generation.display_url || null;
  return displaySource ? resolvedMediaUrls.get(displaySource) ?? null : null;
}

/**
 * The descriptor is shared with published post media, which attaches its
 * display address the same way rather than widening the descriptor for one
 * consumer. Mobile reads `displayUrl || url` for image slides.
 */
function withDisplayUrl(media: VisualMediaDescriptor, displayUrl: string | null) {
  return { ...media, displayUrl };
}

/**
 * A ready private rendition is exposed through the authenticated media route
 * rather than a signed Storage URL. The route redirects to a short signature
 * on every request, so bytes still come from Storage, but the URL the client
 * caches by never changes between list fetches: a reopen is a cache hit and a
 * refetch does not replace a playing source. Originals keep their signed URLs
 * for downloads and remixes.
 */
function readyGenerationPlaybackProxyUrl(generation: GenerationRow): string | null {
  const path = generation.playback_rendition_path;
  if (!path || !generation.user_id || generation.playback_rendition_status !== 'ready'
    || generation.playback_rendition_source !== generation.output_url) return null;
  const location = getUserOwnedStoredMediaLocation(path, generation.user_id, { allowedBuckets: ['generated_videos'] });
  if (!location?.filePath.startsWith(`${generation.user_id}/playback/${generation.id}/`)) return null;
  // `allowedBuckets` above admits only this bucket, so the location's bucket is it.
  return buildMediaProxyUrl('generated_videos', location.filePath);
}

function collectOwnerMediaUrlCandidates(
  generations: GenerationRow[],
  summaryOnly: boolean,
): string[] {
  const candidates = new Set<string>();

  for (const generation of generations) {
    if (!generation.showcase_asset_path && generation.output_url) {
      candidates.add(generation.output_url);
    }

    if (generation.preview_url) {
      candidates.add(generation.preview_url);
    }

    if (generation.display_url) {
      candidates.add(generation.display_url);
    }

    if (!summaryOnly) {
      for (const storagePath of getPersistedOutputStoragePaths(
        getWorkflowSettings(generation.workflow_settings),
      )) {
        candidates.add(storagePath);
      }
    }
  }

  return Array.from(candidates);
}

/**
 * The count a linked post contributes to its creation, or null where no count
 * may be shown: no post, a post under moderation, or a tombstoned one.
 */
function readLinkedPostViewCount(post: LinkedPostRow | undefined): number | null {
  if (!post) return null;
  if (post.review_status === 'hidden' || post.review_status === 'flagged' || post.tombstoned_at) return null;
  return Math.max(0, Number(post.view_count) || 0);
}

async function loadLinkedPostMap(params: {
  supabase: OwnerGenerationsRouteClient;
  generationIds: string[];
  ownerUserIds: string[];
  includeArchived: boolean;
}): Promise<Map<string, LinkedPostRow>> {
  const linkedPostMap = new Map<string, LinkedPostRow>();
  if (params.generationIds.length === 0) {
    return linkedPostMap;
  }

  let postsQuery = params.supabase
    .from('posts')
    .select('id, generation_id, title, visibility, archived_at, view_count, review_status, tombstoned_at')
    .in('generation_id', params.generationIds)
    .in('user_id', params.ownerUserIds);

  if (!params.includeArchived) {
    postsQuery = postsQuery.is('archived_at', null);
  }

  const postsResult = await postsQuery;
  if (postsResult.error) {
    logBackendError('failed_to_load_linked_posts_for_generations', { error: postsResult.error });
    return linkedPostMap;
  }

  for (const post of (postsResult.data ?? []) as LinkedPostRow[]) {
    if (post.generation_id) {
      linkedPostMap.set(post.generation_id, post);
    }
  }

  return linkedPostMap;
}

/**
 * The bundle of each linked post on the page, in one read. A card cannot take
 * it from the owner's first posts page alone: a post older than that page
 * would read as having no recipe. `post_id` is unique on the table, so a post
 * has one bundle or none. A sold bundle its creator removed stays as a draft
 * row (`retired_at` set) for its buyers, and the post has no recipe: it reads
 * as none here, as Studio reads the owner's post list and the editor its post,
 * so a card says the same whichever list found its post.
 */
async function loadLinkedPostBundleMap(params: {
  supabase: OwnerGenerationsRouteClient;
  postIds: string[];
}): Promise<Map<string, LinkedPostBundle>> {
  const bundleMap = new Map<string, LinkedPostBundle>();
  if (params.postIds.length === 0) {
    return bundleMap;
  }

  const loadBundles = (columns: string) => params.supabase
    .from('post_resource_bundles')
    .select(columns)
    .in('post_id', params.postIds);
  let { data, error } = await loadBundles('post_id, access_mode, status, price_usd_cents, retired_at');
  // A database that predates the bundle-revisions migration has no retired_at.
  if (isMissingPostResourceRetirementColumnError(error)) {
    ({ data, error } = await loadBundles('post_id, access_mode, status, price_usd_cents'));
  }
  if (error) {
    // Degrades like the linked posts it describes: the library still loads.
    logBackendError('failed_to_load_linked_post_bundles_for_generations', { error });
    return bundleMap;
  }

  for (const row of (data ?? []) as unknown as LinkedPostBundleRow[]) {
    if (row.retired_at) continue;
    bundleMap.set(row.post_id, {
      accessMode: row.access_mode,
      status: row.status,
      priceUsdCents: row.price_usd_cents,
    });
  }

  return bundleMap;
}

/**
 * The recipe of each of the caller's own posts these runs came from, by source creation (owner,
 * 2026-11-06: a remix of your own paid post starts Paid at its price). Unlike the linked posts', a
 * read that fails throws, so the page fails for a retry: read as "no paid post", the composers would
 * start such a remix Free and one press would give the paid prompt away (the re-review of the max
 * review's fixes).
 */
async function loadOwnSourcePostBundles(params: {
  supabase: OwnerGenerationsRouteClient;
  sourceGenerationIds: string[];
  ownerUserIds: string[];
}): Promise<Map<string, LinkedPostBundle | null>> {
  const bundles = new Map<string, LinkedPostBundle | null>();
  if (params.sourceGenerationIds.length === 0) return bundles;
  const { data: posts, error: postError } = await params.supabase
    .from('posts')
    .select('id, generation_id')
    .in('generation_id', params.sourceGenerationIds)
    .in('user_id', params.ownerUserIds);
  if (postError) throw postError;
  const postRows = ((posts ?? []) as Array<{ id: string; generation_id: string | null }>).filter((post) => post.generation_id);
  if (postRows.length === 0) return bundles;
  const { data, error } = await params.supabase
    .from('post_resource_bundles')
    .select('post_id, access_mode, status, price_usd_cents')
    .in('post_id', postRows.map((post) => post.id));
  if (error) throw error;
  const byPost = new Map(((data ?? []) as LinkedPostBundleRow[]).map((row) => [row.post_id, {
    accessMode: row.access_mode,
    status: row.status,
    priceUsdCents: row.price_usd_cents,
  }] as const));
  for (const post of postRows) bundles.set(post.generation_id!, byPost.get(post.id) ?? null);
  return bundles;
}

/**
 * Why a failed creation failed, as its settlement stored it: the provider's
 * reason already rewritten for the creator (`provider-failure-messages.ts`),
 * or the public start-failure copy. The creator's own status poll returns the
 * same text. Any other status carries none.
 */
function readFailureReason(generation: GenerationRow): string | null {
  if (generation.status !== 'failed') return null;
  const reason = generation.error_message?.trim();
  return reason ? reason : null;
}

function parsePositiveInteger(value: string | null, fallback: number): number {
  if (!value) {
    return fallback;
  }

  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    return fallback;
  }

  return parsed;
}

function parseRequestedGenerationIds(value: string | null) {
  if (value === null) return null;

  return Array.from(new Set(
    value
      .split(',')
      .map((candidate) => candidate.trim())
      .filter((candidate) => UUID_PATTERN.test(candidate)),
  )).slice(0, MAX_GENERATION_STATUS_IDS);
}

async function fetchOwnerGenerations({
  supabase,
  ownerUserIds,
  includeArchived,
  archivedOnly,
  requestedGenerationId,
  requestedGenerationIds,
  statusFilter,
  statusOnly,
  cursorOffset,
  pageLimit,
}: {
  supabase: OwnerGenerationsRouteClient;
  ownerUserIds: string[];
  includeArchived: boolean;
  archivedOnly: boolean;
  requestedGenerationId: string | null;
  requestedGenerationIds: string[] | null;
  statusFilter: OwnerGenerationsStatusFilter | null;
  statusOnly: boolean;
  cursorOffset: number;
  pageLimit: number;
}): Promise<{ rows: GenerationRow[]; hasMore: boolean }> {
  const projectionColumns = 'template_run_id, template_run_step_id, studio_visible';
  const statusColumns = `id, status, created_at, completed_at, model, category, archived_at, refunded, ${projectionColumns}`;
  const baseColumns = `id, user_id, output_url, showcase_asset_path, status, created_at, completed_at, duration, cost, model, category, is_public, title, description, prompt, workflow_settings, archived_at, refunded, error_message, moderation_removed_at, ${projectionColumns}`;
  // Typed as a plain string: postgrest-js parses a literal select at the type
  // level, and this one outgrew what the checker can represent (TS2590).
  const columns: string = statusOnly
    ? statusColumns
    : `${baseColumns}, preview_url, display_url, preview_thumbhash, preview_status, preview_width, preview_height, creation_mode, playback_rendition_path, playback_rendition_source, playback_rendition_status, source_unavailable_at, remix_recipe_bundle_id, remix_recipe_mode, source_generation_id`;

  // `in` over the linked set, not `eq` on the caller. Anything made before the
  // person registered still carries its guest UUID — the financial tables
  // physically refuse to be rewritten, and generations are kept consistent with
  // them — so filtering on the caller's id alone would make their whole
  // pre-registration library look deleted the moment they signed up.
  //
  // For everyone who was never a guest this resolves to `[userId]`, i.e. exactly
  // the previous behaviour, at the cost of one indexed lookup against the
  // partial index on profiles.merged_into_user_id.
  let query = supabase
    .from('generations')
    .select(columns)
    .in('user_id', ownerUserIds)
    .or('and(template_run_id.is.null,template_run_step_id.is.null),studio_visible.eq.true')
    .order('created_at', { ascending: false });

  if (archivedOnly) {
    query = query.not('archived_at', 'is', null);
  } else if (!includeArchived) {
    query = query.is('archived_at', null);
  }

  if (statusFilter === 'failed') {
    // Template-run steps are left out in the query: the projection below
    // admits only succeeded ones, and a page cut before it drops them would
    // come back short of the limit it was asked for.
    query = query.eq('status', 'failed').is('template_run_id', null).is('template_run_step_id', null);
  }

  if (requestedGenerationId) {
    query = query.eq('id', requestedGenerationId).range(0, 0);
  } else if (requestedGenerationIds) {
    query = query.in('id', requestedGenerationIds).range(0, Math.max(0, requestedGenerationIds.length - 1));
  } else {
    query = query.range(cursorOffset, cursorOffset + pageLimit);
  }

  const result = await query;

  if (result.error) {
    throw result.error;
  }

  const rows = (result.data || []) as unknown as GenerationRow[];
  const hasMore = requestedGenerationId || requestedGenerationIds ? false : rows.length > pageLimit;
  return {
    rows: hasMore ? rows.slice(0, pageLimit) : rows,
    hasMore,
  };
}

async function authorizeOwnerStudioProjection({
  adminSupabase,
  generations,
  ownerUserIds,
}: {
  adminSupabase: OwnerGenerationsRouteClient;
  generations: GenerationRow[];
  ownerUserIds: string[];
}): Promise<{
  generations: GenerationRow[];
  templateMetadata: Map<string, TemplateStudioMetadata>;
}> {
  const candidateRunIds = Array.from(new Set(generations.flatMap((generation) => (
    generation.template_run_id ? [generation.template_run_id] : []
  ))));
  const templateMetadata = new Map<string, TemplateStudioMetadata>();
  const runsById = new Map<string, TemplateRunStudioRow>();
  const templateTitles = new Map<string, string | null>();

  if (candidateRunIds.length > 0) {
    const { data: runData, error: runError } = await adminSupabase
      .from('template_runs')
      .select('id, template_id, result_generation_id, status')
      .in('id', candidateRunIds)
      // Guests run templates too, so the same linked-owner rule applies.
      .in('user_id', ownerUserIds)
      .in('status', STUDIO_TEMPLATE_RUN_STATUSES)
      .eq('is_test', false);
    if (runError) throw runError;

    const runs = (runData ?? []) as unknown as TemplateRunStudioRow[];
    const templateIds = Array.from(new Set(runs.map((run) => run.template_id)));
    if (templateIds.length > 0) {
      const { data: templateData, error: templateError } = await adminSupabase
        .from('templates')
        .select('id, name')
        .in('id', templateIds);
      if (templateError) throw templateError;
      for (const template of (templateData ?? []) as Array<{ id: string; name: string | null }>) {
        templateTitles.set(template.id, template.name);
      }
    }

    for (const run of runs) runsById.set(run.id, run);
  }

  const admitted: GenerationRow[] = [];
  for (const generation of generations) {
    if (!isTemplateResultGeneration(generation)) {
      admitted.push(generation);
      continue;
    }

    const run = generation.template_run_id ? runsById.get(generation.template_run_id) : undefined;
    // The query admits only these statuses; anything else here fails closed.
    const runStatus = run && isStudioTemplateRunStatus(run.status) ? run.status : null;
    if (
      !run
      || !runStatus
      || generation.studio_visible !== true
      || generation.status !== 'succeeded'
      || !generation.template_run_step_id
      // A succeeded run is represented by its result alone; its other steps stay private.
      || (runStatus === 'succeeded' && run.result_generation_id !== generation.id)
    ) {
      continue;
    }

    admitted.push(generation);
    templateMetadata.set(generation.id, {
      runId: run.id,
      templateId: run.template_id,
      templateTitle: templateTitles.get(run.template_id) ?? null,
      runStatus,
    });
  }

  return {
    generations: admitted,
    templateMetadata,
  };
}

function buildPagination(pageLimit: number, hasMore: boolean, cursorOffset: number) {
  return {
    limit: pageLimit,
    hasMore,
    nextCursor: hasMore ? String(cursorOffset + pageLimit) : null,
  };
}

export async function listOwnerGenerationsForRoute({
  userId,
  getAdminSupabase,
  searchParams,
}: {
  userId: string;
  supabase: OwnerGenerationsRouteClient;
  getAdminSupabase: () => OwnerGenerationsRouteClient;
  searchParams: URLSearchParams;
}): Promise<OwnerGenerationsRoutePayload> {
  const statusFilter = parseStatusFilter(searchParams.get('status'));
  const archivedOnly = parseArchivedFilter(searchParams.get('archived')) === 'only';
  const includeArchived = archivedOnly || searchParams.get('includeArchived') === 'true';
  const requestedGenerationId = searchParams.get('id')?.trim() || null;
  const requestedGenerationIds = requestedGenerationId
    ? null
    : parseRequestedGenerationIds(searchParams.get('ids'));
  const detailMode = searchParams.get('detail');
  const summaryOnly = detailMode === 'summary';
  const statusOnly = detailMode === 'status';
  const requestedLimit = parsePositiveInteger(searchParams.get('limit'), DEFAULT_GENERATIONS_PAGE_LIMIT);
  const pageLimit = Math.min(requestedLimit, MAX_GENERATIONS_PAGE_LIMIT);
  const cursorOffset = Math.max(0, parsePositiveInteger(searchParams.get('cursor'), 0));

  if (requestedGenerationIds?.length === 0) {
    return {
      generations: [],
      pagination: buildPagination(pageLimit, false, 0),
    };
  }
  const adminSupabase = getAdminSupabase();
  const ownerUserIds = await resolveLinkedAccountIds(adminSupabase, userId);
  const { rows: candidateGenerations, hasMore } = await fetchOwnerGenerations({
    supabase: adminSupabase,
    ownerUserIds,
    includeArchived,
    archivedOnly,
    requestedGenerationId,
    requestedGenerationIds,
    statusFilter,
    statusOnly,
    cursorOffset,
    pageLimit,
  });
  const {
    generations,
    templateMetadata,
  } = await authorizeOwnerStudioProjection({
    adminSupabase,
    generations: candidateGenerations,
    ownerUserIds,
  });

  if (statusOnly) {
    return {
      generations: generations.map((generation) => {
        const template = templateMetadata.get(generation.id) ?? null;
        return {
          id: generation.id,
          status: generation.status,
          created_at: generation.created_at,
          completed_at: generation.completed_at ?? null,
          category: generation.category ?? null,
          model: template ? TEMPLATE_RESULT_MODEL : generation.model,
          origin: template ? 'template' : 'creation',
          template,
          // A run polled to `failed` can say its credits came back without a second read.
          refunded: generation.refunded === true,
        };
      }),
      pagination: buildPagination(pageLimit, hasMore, cursorOffset),
    };
  }

  const generationIds = generations.map((generation) => generation.id).filter(Boolean);
  const ordinaryGenerationIds = generationIds.filter((generationId) => !templateMetadata.has(generationId));
  const linkedPostMapPromise = loadLinkedPostMap({
    supabase: adminSupabase,
    generationIds,
    ownerUserIds,
    includeArchived,
  });
  // The files of the recipe each run remixed, which its recipe passes on (remix plan, phase 1b). A
  // read that fails fails the page for a retry (#708's max review): offering none of them would hide
  // files the save, reading its own, then copies.
  const ordinaryGenerationIdSet = new Set(ordinaryGenerationIds);
  const recipePassOnFoldersPromise = summaryOnly
    ? Promise.resolve(new Map<string, string>())
    : loadRecipePassOnFolders(adminSupabase, generations
      .filter((generation) => ordinaryGenerationIdSet.has(generation.id) && generation.remix_recipe_bundle_id)
      .map((generation) => ({ id: generation.id, remixRecipeBundleId: generation.remix_recipe_bundle_id })));
  // A remix of the caller's own post starts its recipe on that post's terms, Paid at its price where
  // it sells one, which the creator may still change (owner, 2026-11-06: "Start Paid, can switch"):
  // the post whose creation the run came from, only where it is the caller's own (any linked identity).
  const ownSourceIds = summaryOnly
    ? []
    : [...new Set(generations.flatMap((generation) => (generation.source_generation_id ? [generation.source_generation_id] : [])))];
  const ownSourceBundlesPromise = loadOwnSourcePostBundles({ supabase: adminSupabase, sourceGenerationIds: ownSourceIds, ownerUserIds });
  const [linkedPostMap, linkedPostBundleMap, inputMediaMap, resolvedMediaUrls, ownSourceBundles] = await Promise.all([
    linkedPostMapPromise,
    linkedPostMapPromise.then((linkedPosts) => loadLinkedPostBundleMap({
      supabase: adminSupabase,
      postIds: Array.from(new Set(Array.from(linkedPosts.values(), (post) => post.id))),
    })),
    summaryOnly
      ? Promise.resolve(new Map<string, GenerationInputMediaItem[]>())
      : recipePassOnFoldersPromise.then((recipePassOnFolders) => loadGenerationInputMediaMap({
        supabase: adminSupabase,
        generationIds: ordinaryGenerationIds,
        urlMode: 'signed',
        // Which inputs "Include creation references" copies, so the composers
        // show and count only those (#677's review).
        recipeCopyableFor: ownerUserIds,
        recipePassOnFolders,
      })),
    resolveOwnedStoredMediaUrlMap({
      supabase: adminSupabase,
      outputUrls: collectOwnerMediaUrlCandidates(generations, summaryOnly),
      ownerUserIds,
    }),
    ownSourceBundlesPromise,
  ]);

  // Whose each input is (`generationInputOrigin`): the recipe's prefill counts the creator's
  // own, which the creators' recipe leaves out unless they add them. One read for the page's
  // source generations whose owner decides it (none where the inputs' paths say); a legacy
  // reading's own are asked for where it names others.
  const ownerIdSet = new Set(ownerUserIds);
  const pageSourceGenerationOwners = summaryOnly
    ? new Map<string, string | null>()
    : await loadSourceGenerationOwners(
      adminSupabase,
      [...inputMediaMap.values()].flat().filter(needsSourceGenerationOwner).map((item) => item.sourceGenerationId),
    );

  const generationsWithUrls = await Promise.all(generations.map(async (generation) => {
    const template = templateMetadata.get(generation.id) ?? null;
    const workflowSettings = template ? null : getWorkflowSettings(generation.workflow_settings);
    const outputCount = getWorkflowOutputCount(workflowSettings);
    const outputUrls = summaryOnly ? [] : getPersistedOutputUrls(workflowSettings, resolvedMediaUrls);
    const durableInputMedia = inputMediaMap.get(generation.id) ?? [];
    // Every input says whether the recipe copy takes it: the inputs an older
    // run's settings name have no saved row to copy, and a creation an operator
    // removed or its creator archived shares none.
    const sharesInputs = creationMaySharePostInputs(generation);
    const inputMedia = summaryOnly || template
      ? []
      : durableInputMedia.length > 0
        ? durableInputMedia.map((item) => ({ ...item, recipeCopyable: sharesInputs && item.recipeCopyable === true }))
        : (await buildLegacyGenerationInputMedia({
          supabase: adminSupabase,
          generationId: generation.id,
          ownerUserId: generation.user_id ?? userId,
          category: generation.category ?? null,
          workflowSettings: workflowSettings ?? {},
        })).map((item) => ({ ...item, recipeCopyable: false }));
    const unreadSourceIds = inputMedia
      .filter(needsSourceGenerationOwner)
      .map((item) => item.sourceGenerationId)
      .filter((id): id is string => Boolean(id) && !pageSourceGenerationOwners.has(id!));
    const sourceGenerationOwners = unreadSourceIds.length > 0
      ? new Map([...pageSourceGenerationOwners, ...await loadSourceGenerationOwners(adminSupabase, unreadSourceIds)])
      : pageSourceGenerationOwners;
    const inputOrigins = new Map(inputMedia.map((item) => [
      item.id,
      generationInputOrigin(item, { ownerIds: ownerIdSet, sourceGenerationOwners }),
    ] as const));
    const ownInputIds = new Set(inputMedia.filter((item) => inputOrigins.get(item.id) === 'own').map((item) => item.id));
    const paywallPrefill = summaryOnly || template
      ? null
      : buildGenerationPaywallPrefill({
        category: generation.category,
        creationMode: generation.creation_mode ?? null,
        prompt: generation.prompt,
        workflowSettings,
        // A file of someone else's recipe goes in no recipe of this creator's (`isRecipeFileInput`),
        // so the recipe they start from counts none, but for one that came through the recipe this
        // run remixed, which the copy takes (`recipeCopyable`, remix plan phase 1b).
        inputMedia: inputMedia.filter((item) => inputOrigins.get(item.id) !== 'recipe' || item.recipeCopyable === true),
        ownInputIds,
      });
    const outputUrl = resolveGenerationOutputUrl(adminSupabase, generation, resolvedMediaUrls);
    const previewUrl = resolveGenerationPreviewUrl(generation, outputUrl, resolvedMediaUrls);
    const classification = classifyVisualMedia({
      category: generation.category,
      contentType: inferVisualContentType(generation.output_url),
    });
    // `classifyVisualMedia` answers null for sound and for nothing else: an
    // audio category, or a sound file. The mobile app plays an audio creation
    // from this payload and reads the category to know it is one, so a row
    // that only its file or its model marks as audio is sent as audio too.
    const isAudio = classification === null || isAudioModel(generation.model);
    const canonicalCategory = isAudio ? 'audio' : classification?.category ?? generation.category;
    const previewSource = generation.preview_url || null;
    const previewStatus: MediaPreviewStatus = generation.preview_status
      ?? (previewSource ? 'ready' : 'pending');
    // The preview preserves the source's aspect ratio. Supply its measured
    // dimensions for layout, as generation-backed post covers already do.
    const previewSize = toUsablePreviewSize(generation.preview_width, generation.preview_height);
    const expiresAt = getUserOwnedStoredMediaLocation(
      generation.output_url ?? '',
      generation.user_id ?? userId,
    )
      ? new Date(Date.now() + 55 * 60 * 1000).toISOString()
      : null;
    const media = !isAudio && outputUrl && classification?.kind
      ? withDisplayUrl(buildVisualMediaDescriptor({
        id: generation.id,
        kind: classification.kind,
        url: outputUrl,
        renditionUrl: readyGenerationPlaybackProxyUrl(generation),
        storageKey: generation.showcase_asset_path || generation.output_url || generation.id,
        previewUrl,
        previewStorageKey: previewSource,
        previewThumbhash: generation.preview_thumbhash ?? null,
        previewStatus,
        expiresAt,
        width: previewSize?.width ?? null,
        height: previewSize?.height ?? null,
        durationSeconds: typeof (generation as GenerationRow & { duration?: unknown }).duration === 'number'
          ? (generation as GenerationRow & { duration: number }).duration
          : null,
      }), resolveGenerationDisplayUrl(generation, resolvedMediaUrls))
      : null;
    const rest = projectGenerationForStudio(generation, Boolean(template));
    // For making the creation again (whole-saved-prompt.ts): `prompt` stays what the row holds.
    const wholePrompt = template ? '' : wholeSavedPrompt({ prompt: generation.prompt, model: generation.model, workflowSettings });
    const linkedPost = linkedPostMap.get(generation.id);

    const sourceUnavailable = Boolean(generation.source_unavailable_at);
    if (sourceUnavailable) {
      // The only copy of this output is gone (see the 20260908061500
      // migration). Withhold every address so clients render an explicit
      // unavailable state instead of retrying a dead URL; the row's own
      // `source_unavailable_at` travels with the item as the signal.
      delete rest.output_url;
      delete rest.output_urls;
      delete rest.preview_url;
    }
    return {
      ...rest,
      ...(wholePrompt && wholePrompt !== generation.prompt ? { whole_prompt: wholePrompt } : {}),
      origin: template ? 'template' : 'creation',
      template,
      category: canonicalCategory,
      creationMode: generation.creation_mode ?? classification?.creationMode ?? null,
      // Which kind of sound: the app has no model table to tell a voiceover
      // from a sound effect, and must not grow one.
      ...(isAudio ? { audioKind: getAudioGenerationKind(generation.model) } : {}),
      media: sourceUnavailable ? null : media,
      ...(outputUrl && !sourceUnavailable ? { output_url: outputUrl } : {}),
      preview_url: sourceUnavailable ? null : previewUrl,
      ...(outputCount !== null ? { output_count: outputCount } : {}),
      ...(outputUrls.length > 0 && !sourceUnavailable ? { output_urls: outputUrls } : {}),
      ...(summaryOnly ? {} : {
        input_media: inputMedia,
        paywallPrefill,
      }),
      // A preview (Seedance 2.5's or Kling 4.5's), which both clients offer a finish
      // (ugc-mobile/lib/seedance-preview); its offer and prices are asked of
      // /api/generations/:id/finish. Sent only when true, under the name installed apps read.
      ...(isPreviewRun({ model: generation.model, resolution: readStringSetting(workflowSettings, 'resolution') })
        ? { seedance_preview: true }
        : {}),
      // The composers lock a remix's recipe to the terms it carries (remix plan, phase 2).
      remix_recipe_mode: isRemixRecipeMode(generation.remix_recipe_mode) ? generation.remix_recipe_mode : null,
      linked_post_id: linkedPost?.id ?? null,
      linked_post_title: linkedPost?.title ?? null,
      linked_post_visibility: linkedPost?.visibility ?? null,
      linked_post_archived_at: linkedPost?.archived_at ?? null,
      // The linked post's views, which both Studio and the app's Creations tab
      // draw on the creation itself. Studio loads only the newest page of
      // posts, so for an older post this is its only copy of the count. A post
      // a moderator hid or flagged, or a tombstoned one, sends none, as
      // `owner-posts.ts` does for the Posts list; the shared rule in
      // `ugc-mobile/lib/view-count/` then draws nothing for a count of 0 or a
      // post that is not public.
      linked_post_view_count: readLinkedPostViewCount(linkedPost),
      linked_post_bundle: linkedPost ? linkedPostBundleMap.get(linkedPost.id) ?? null : null,
      // The recipe of the caller's own post this run remixed (`readOwnSourceRecipe`), with the inputs.
      ...(summaryOnly ? {} : {
        own_source_post_bundle: generation.source_generation_id
          ? ownSourceBundles.get(generation.source_generation_id) ?? null
          : null,
      }),
      // A failed card shows what came back and why in place of a cost it did not keep.
      refunded: generation.refunded === true,
      error_message: readFailureReason(generation),
      // Removal archives the row, and Restore refuses it (generation-lifecycle-service.ts).
      moderation_removed_at: generation.moderation_removed_at ?? null,
    };
  }));

  return {
    generations: generationsWithUrls,
    pagination: buildPagination(pageLimit, hasMore, cursorOffset),
  };
}
