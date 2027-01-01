import { coverNsfwContent } from '@/lib/nsfw-content';
import { hasNsfwReveal } from '@/lib/nsfw-content-server';
import 'server-only';
import { logBackendError } from '@/lib/backend-logger';

import { getCreatorDisplayName } from '@/lib/profile';
import {
  getPostResourceBundleDetailByPostId,
  type PostResourceBundleDetail,
} from '@/lib/post-resource-bundles-server';
import {
  resolvePostRemixCapability,
  type PostRemixCapability,
  type PostRemixTarget,
} from '@/lib/post-resource-bundles';
import { getPublicGenerationDetail } from '@/lib/public-generations';
import { isLinkOnlyPostRemixClosed } from '@/lib/remix-access';
import { resolveRemixTool } from '@/lib/remix-tools';
import {
  deriveTitleFromBody,
  isMissingPostReviewStatusColumnError,
  isMissingPostTextColumnsError,
  isMissingPostsSchemaError,
  normalizeLegacyPostFormat,
  summarizeBody,
  type PostReferenceRow,
} from '@/lib/posts-server';
import {
  buildLegacyPostMediaItems,
  loadPostMediaItemsMap,
  splitProjectMedia,
  type PostMediaSummary,
} from '@/lib/post-media';
import { createServiceClient } from '@/lib/server-helpers';
import { buildVisualMediaDescriptor } from '@/lib/media-descriptor';
import { sanitizePublicPostContent } from '@/lib/post-public-content';
import { POST_REMIX_CREDIT_COLUMNS, loadPostRemixCredit } from '@/lib/post-remix-credit';
import type { RemixCredit } from '../../ugc-mobile/lib/remix-credit/remix-credit';
import {
  PUBLIC_GENERATION_SETUP_COLUMNS,
  buildPublicGenerationSetup,
  loadPublicGenerationSetupCatalog,
  publicPostGenerationSetup,
  readPublicGenerationSetupRow,
  selectWithGenerationSetup,
} from '@/lib/public-generation-setup';
import { isEditedFilm } from '@/lib/edited-film';
import { isPresetResultGeneration } from '@/lib/preset-result';
import { isTemplateResultGeneration, shownGenerationModel } from '@/lib/template-result';
import { composeShowcaseDescription } from '@/lib/showcase-seo';
import type { GenerationSetupEntry } from '../../ugc-mobile/lib/generation-setup/generation-setup';
import {
  MAGICBOOKLET_SOURCE_KIND,
  normalizeShowcaseSourceKind,
  type RawShowcaseSourceKind,
  type ShowcaseCreator,
  type ShowcaseItemCategory,
  type ShowcaseMediaKind,
  type ShowcasePostFormat,
  type ShowcaseSourceKind,
} from '@/lib/showcase';

type PublicPostRow = {
  id: string;
  user_id: string | null;
  generation_id: string | null;
  visibility: 'public' | 'unlisted' | 'private';
  output_url: string | null;
  showcase_asset_path: string | null;
  prompt: string | null;
  title: string | null;
  description: string | null;
  body: string | null;
  category: ShowcaseItemCategory;
  creation_mode?: 'motion' | null;
  /** The post's own "Allow remixes" (owner, 2026-11-05). */
  remixes_allowed?: boolean | null;
  save_count: number | null;
  /** Lifetime views; the legacy fallback read leaves it out. */
  view_count?: number | null;
  remix_count: number | null;
  share_count: number | null;
  share_visit_count: number | null;
  comment_count: number | null;
  source_kind: RawShowcaseSourceKind;
  source_tool: string | null;
  review_status?: string | null;
  is_nsfw?: boolean;
  created_at: string;
  post_format: ShowcasePostFormat;
  /** Whom a remix post credits (`post-remix-credit.ts`); the legacy read leaves them out. */
  remix_parent_post_id?: string | null;
  remix_parent_user_id?: string | null;
  remix_origin_user_id?: string | null;
};

type ProfileSummary = {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
};

export interface PublicPostDetail {
  isNsfw?: boolean;
  nsfwRevealed?: boolean;
  id: string;
  generationId: string | null;
  visibility: 'public' | 'unlisted';
  mediaUrl: string | null;
  mediaKind: ShowcaseMediaKind | null;
  mediaItems: PostMediaSummary[];
  /** A project's shots, in play order; its `mediaItems` is the cover alone. Absent on any other post. */
  projectShots?: PostMediaSummary[];
  model: string;
  title: string;
  description: string;
  prompt: string;
  body: string;
  category: ShowcaseItemCategory;
  /** A motion post is stored as category `video`; this is what tells it apart. */
  creationMode: 'motion' | null;
  postFormat: ShowcasePostFormat;
  saveCount: number;
  /** Lifetime views (migration 20261123070740); left out by the legacy fallback read. */
  viewCount?: number;
  remixCount: number;
  shareCount: number;
  shareVisitCount: number;
  commentCount: number;
  createdAt: string;
  sourceKind: ShowcaseSourceKind;
  sourceTool: string | null;
  creator: ShowcaseCreator;
  resourceBundle: PostResourceBundleDetail | null;
  canRemix: boolean;
  remixCapability: PostRemixCapability;
  remixTarget: PostRemixTarget;
  /**
   * The settings the post's creator chose for its creation, as everyone may see
   * them (`buildPublicGenerationSetup`, decided for every read by
   * `publicPostGenerationSetup`): none for an upload, a text post, a template's
   * result or a post under its NSFW cover, and left out where the creation or
   * the catalog could not be read.
   */
  generationSetup?: GenerationSetupEntry[];
  /**
   * A remix post's credit as everyone may see it (`post-remix-credit.ts`): the
   * page is cached for a signed-out visitor, so the browser leaves out anyone
   * the viewer is blocked with (`useShowcasePostViewer`).
   */
  remixCredit?: RemixCredit;
}

async function fetchPublicPostRow(
  id: string
): Promise<PublicPostRow | null> {
  const adminSupabase = createServiceClient();

  const result = await adminSupabase
    .from('posts')
    .select(`id, user_id, generation_id, visibility, output_url, showcase_asset_path, prompt, title, description, body, category, creation_mode, save_count, view_count, remix_count, share_count, share_visit_count, comment_count, source_kind, source_tool, review_status, is_nsfw, created_at, post_format, remixes_allowed, ${POST_REMIX_CREDIT_COLUMNS}`)
    .eq('id', id)
    .is('archived_at', null)
    .in('visibility', ['public', 'unlisted'])
    .eq('review_status', 'visible')
    .maybeSingle();

  if (isMissingPostReviewStatusColumnError(result.error)) {
    logBackendError('cannot_enforce_the_public_post_moderation_boundary', { error: result.error });
    return null;
  }

  if (isMissingPostTextColumnsError(result.error)) {
    const legacyResult = await adminSupabase
      .from('posts')
      .select('id, user_id, generation_id, visibility, output_url, showcase_asset_path, prompt, title, description, category, save_count, remix_count, share_count, share_visit_count, source_kind, source_tool, review_status, is_nsfw, created_at')
      .eq('id', id)
      .is('archived_at', null)
      .in('visibility', ['public', 'unlisted'])
      .eq('review_status', 'visible')
      .maybeSingle();

    if (isMissingPostReviewStatusColumnError(legacyResult.error)) {
      logBackendError('cannot_enforce_the_public_post_moderation_boundary', { error: legacyResult.error });
      return null;
    }

    if (legacyResult.error) {
      logBackendError('failed_to_fetch_public_post_detail', { error: legacyResult.error });
      throw legacyResult.error;
    }

    if (!legacyResult.data) {
      return null;
    }

    const legacyCategory = legacyResult.data.category as ShowcaseItemCategory;
    return {
      ...(legacyResult.data as Omit<PublicPostRow, 'body' | 'post_format'>),
      body: null,
      post_format: normalizeLegacyPostFormat(legacyCategory),
    };
  }

  if (result.error) {
    logBackendError('failed_to_fetch_public_post_detail', { error: result.error });
    throw result.error;
  }

  const row = (result.data as PublicPostRow | null) ?? null;
  return row?.review_status === 'visible' ? row : null;
}

export async function getPostReferenceForShowcaseId(
  id: string
): Promise<PostReferenceRow | null> {
  const adminSupabase = createServiceClient();
  try {
    const { data: directPost, error: directError } = await adminSupabase
      .from('posts')
      .select('id, user_id, generation_id, visibility, category, prompt, source_kind, archived_at, review_status')
      .eq('id', id)
      .is('archived_at', null)
      .in('visibility', ['public', 'unlisted'])
      .eq('review_status', 'visible')
      .maybeSingle();

    if (directError) {
      if (isMissingPostReviewStatusColumnError(directError)) {
        logBackendError('cannot_enforce_the_public_post_moderation_boundary', { error: directError });
        return null;
      }
      logBackendError('failed_to_resolve_showcase_post_by_id', { error: directError });
      throw directError;
    }

    if (directPost) {
      return directPost as PostReferenceRow;
    }

    const { data: legacyPost, error: legacyError } = await adminSupabase
      .from('posts')
      .select('id, user_id, generation_id, visibility, category, prompt, source_kind, archived_at, review_status')
      .eq('generation_id', id)
      .is('archived_at', null)
      // By its creation's id only a public post opens: a post shared by link is
      // let into by its link, which names the post, and a creation's id can be
      // learned elsewhere (a remix keeps the id of what it came from).
      .eq('visibility', 'public')
      .eq('review_status', 'visible')
      .maybeSingle();

    if (legacyError) {
      if (isMissingPostReviewStatusColumnError(legacyError)) {
        logBackendError('cannot_enforce_the_public_post_moderation_boundary', { error: legacyError });
        return null;
      }
      logBackendError('failed_to_resolve_showcase_post_by_generation_id', { error: legacyError });
      throw legacyError;
    }

    return (legacyPost as PostReferenceRow | null) ?? null;
  } catch (error) {
    if (!isMissingPostsSchemaError(error)) {
      throw error;
    }

    const generation = await getPublicGenerationDetail(id);
    if (!generation) {
      return null;
    }

    return {
      id: generation.id,
      user_id: generation.creator.id,
      generation_id: generation.id,
      visibility: 'public',
      category: generation.category,
      prompt: generation.prompt,
      source_kind: MAGICBOOKLET_SOURCE_KIND,
    };
  }
}

async function loadPublicPostMediaItems(
  adminSupabase: ReturnType<typeof createServiceClient>,
  row: PublicPostRow,
) {
  const mediaItemsMap = await loadPostMediaItemsMap(adminSupabase, [row.id], { wholeProjects: true });
  return mediaItemsMap.get(row.id) ?? await buildLegacyPostMediaItems({
    supabase: adminSupabase,
    postId: row.id,
    row,
  });
}

async function loadPublicPostCreator(
  adminSupabase: ReturnType<typeof createServiceClient>,
  userId: string | null,
): Promise<ShowcaseCreator> {
  const anonymous: ShowcaseCreator = { id: null, username: null, name: 'Anonymous', avatar: null };
  if (!userId) return anonymous;

  const { data: profile, error: profileError } = await adminSupabase
    .from('profiles')
    .select('id, username, display_name, avatar_url')
    .eq('id', userId)
    .maybeSingle();

  if (profileError) {
    logBackendError('failed_to_fetch_public_post_creator_profile', { error: profileError });
    return anonymous;
  }
  if (!profile) return anonymous;

  const typedProfile = profile as ProfileSummary;
  return {
    id: typedProfile.id,
    username: typedProfile.username,
    name: getCreatorDisplayName({
      displayName: typedProfile.display_name,
      username: typedProfile.username,
    }),
    avatar: typedProfile.avatar_url,
  };
}

/**
 * The creation's model and settings as anyone may see them, and whether it is
 * a template's result, whose model and settings are the template's and whose
 * post offers no Remix. One read, of the settings' paths beside the model
 * (never the whole workflow_settings record), with the catalog loaded beside it;
 * the settings are left out (unknown) where either could not be read.
 */
async function loadPublicPostGeneration(
  adminSupabase: ReturnType<typeof createServiceClient>,
  generationId: string | null,
): Promise<{ model: string; templateResult: boolean; generationSetup?: GenerationSetupEntry[] } | null> {
  if (!generationId) return null;

  const catalog = loadPublicGenerationSetupCatalog();
  const { data, error: generationError, withSetup } = await selectWithGenerationSetup(
    PUBLIC_GENERATION_SETUP_COLUMNS,
    (select) => adminSupabase.from('generations').select(select).eq('id', generationId).maybeSingle(),
  );

  if (generationError) {
    logBackendError('failed_to_fetch_post_generation_model', { error: generationError });
    return null;
  }
  if (!data) return null;
  const generation = readPublicGenerationSetupRow(data);
  const setupCatalog = withSetup ? await catalog : null;
  return {
    model: shownGenerationModel({ ...generation, model: generation.model ?? '' }),
    // A one-tap template's result is offered no Remix either: the template is its remix. Nor is a film cut in Edit.
    templateResult: isTemplateResultGeneration(generation) || isPresetResultGeneration(generation) || isEditedFilm(generation),
    ...(setupCatalog ? { generationSetup: buildPublicGenerationSetup(generation, setupCatalog) } : {}),
  };
}

export async function getPublicPostDetail(
  id: string,
  options?: {
    viewerUserId?: string | null;
    countryCode?: string | null;
    revealNsfw?: boolean;
    /** False where nothing draws the recipe's teaser (the page's metadata). */
    countLockedRecipeReferences?: boolean;
  }
): Promise<PublicPostDetail | null> {
  const adminSupabase = createServiceClient();
  const viewerUserId = options?.viewerUserId ?? null;
  const countryCode = options?.countryCode ?? null;
  let row: PublicPostRow | null = null;

  try {
    row = await fetchPublicPostRow(id);
  } catch (error) {
    if (!isMissingPostsSchemaError(error)) {
      throw error;
    }

    const generation = await getPublicGenerationDetail(id);
    if (!generation) {
      return null;
    }

    const mediaKind = generation.category === 'image' ? 'image' : 'video';
    const preview = buildVisualMediaDescriptor({
      id: `${generation.id}:cover`,
      kind: mediaKind,
      url: generation.url,
      storageKey: generation.id,
      previewUrl: generation.previewUrl,
      previewStorageKey: generation.previewUrl,
      previewThumbhash: null,
      previewStatus: generation.previewUrl ? 'ready' : 'pending',
      expiresAt: null,
      width: null,
      height: null,
      durationSeconds: null,
    });

    return {
      id: generation.id,
      generationId: generation.id,
      visibility: 'public',
      mediaUrl: generation.url,
      mediaKind,
      mediaItems: [{
        id: `${generation.id}:cover`,
        mediaKey: 'media-1',
        url: generation.url,
        // No post_media row behind this cover, so no display rendition either.
        displayUrl: null,
        // This legacy generation-cover path has no post_media row behind it, so
        // there is no rendition to point at. The 'skipped' is a placeholder,
        // not a lean-source verdict — feed stream stays null (poster-only).
        renditionUrl: null,
        renditionStatus: 'skipped',
        teaserUrl: null,
        feedStreamUrl: null,
        previewUrl: generation.previewUrl,
        previewThumbhash: preview.thumbhash,
        previewStatus: preview.status,
        previewCacheKey: preview.cacheKey,
        gridReady: preview.gridReady,
        preview,
        mediaKind,
        contentType: null,
        originalName: null,
        width: null,
        height: null,
        durationSeconds: null,
        sortOrder: 0,
      }],
      model: generation.model,
      title: generation.title,
      description: generation.description,
      prompt: generation.prompt,
      body: '',
      category: generation.category,
      creationMode: null,
      postFormat: 'media',
      saveCount: generation.saveCount,
      remixCount: generation.remixCount,
      shareCount: generation.shareCount,
      shareVisitCount: generation.shareVisitCount,
      // A bare generation has no post row, so it can carry no comments.
      commentCount: 0,
      createdAt: generation.createdAt,
      sourceKind: MAGICBOOKLET_SOURCE_KIND,
      sourceTool: null,
      creator: generation.creator,
      resourceBundle: null,
      canRemix: true,
      remixCapability: 'public',
      remixTarget: resolveRemixTool(generation.category),
    };
  }

  if (!row) {
    return null;
  }

  // The four reads below depend only on the row, so they run together; a
  // post page used to pay for them one after the other.
  const [allMedia, creator, resourceBundle, generation, remixCredit] = await Promise.all([
    loadPublicPostMediaItems(adminSupabase, row),
    loadPublicPostCreator(adminSupabase, row.user_id),
    getPostResourceBundleDetailByPostId(row.id, {
      viewerUserId,
      countryCode,
      // The row was read by its own post id (`fetchPublicPostRow`), which is the
      // only way a post shared by link is found, so its recipe is reached too (D5).
      reachedByPostId: true,
      // The row already says, so the bundle read need not ask posts again.
      ...(row.is_nsfw === undefined ? {} : { isNsfw: row.is_nsfw === true }),
      ...(options?.countLockedRecipeReferences === false ? { countLockedReferences: false } : {}),
    }),
    loadPublicPostGeneration(adminSupabase, row.generation_id),
    loadPostRemixCredit(adminSupabase, row),
  ]);
  const { mediaItems, projectShots } = splitProjectMedia(allMedia);
  const coverMedia = mediaItems[0] ?? null;
  const mediaUrl = coverMedia?.url ?? null;
  const mediaKind = coverMedia?.mediaKind ?? null;
  if (row.post_format !== 'text' && !mediaUrl) {
    return null;
  }

  const model =
    generation?.model
    ?? (normalizeShowcaseSourceKind(row.source_kind) === 'manual'
      ? 'manual'
      : row.source_tool ?? 'external');

  const publicContent = sanitizePublicPostContent({
    prompt: row.prompt?.trim() || '',
    body: row.body?.trim() || '',
    description: row.description?.trim() || '',
    hasRecipe: Boolean(resourceBundle),
    isPaidRecipe: resourceBundle?.accessMode === 'paid',
  });
  const prompt = publicContent.prompt;
  const body = publicContent.body;
  const title =
    row.title?.trim() ||
    deriveTitleFromBody(body) ||
    (row.post_format === 'text' ? 'Untitled Note' : 'Untitled Creation');
  const description = publicContent.description;

  const openRemix = resolvePostRemixCapability({
    // A post of several creations links none itself: its items are what Remix opens, each under
    // the post's own recipe and switch (`mediaItems[n].creation`).
    generationId: row.generation_id ?? allMedia.find((media) => media.creation)?.creation?.generationId ?? null,
    postFormat: row.post_format,
    category: row.category,
    creationMode: row.creation_mode,
    remixesAllowed: row.remixes_allowed,
    sourceKind: normalizeShowcaseSourceKind(row.source_kind),
    templateResult: generation?.templateResult === true,
    resourceBundle: resourceBundle
      ? {
          viewerCanAccess: resourceBundle.viewerCanAccess,
          allowRemix: resourceBundle.allowRemix,
          items: resourceBundle.resources?.items ?? resourceBundle.lockedPreview.itemPreviews,
        }
      : null,
  });
  // A post shared by link offers no Remix the gate would refuse. Its recipe is on
  // offer from the link as a public post's is (D5, 2026-12-04), so paid terms close
  // it only where they close a public post: a paid recipe not on offer, or a version
  // of someone's paid recipe with no paid recipe live on its own post. A mature mark
  // closes it (the recipe would hand the result over past the reveal), and so does a
  // creation archived or removed. The page asks the gate's own rule. Two small
  // reads, on link-only pages that would otherwise offer one, never on a public
  // post's.
  // A mature post of several creations offers none, public or by link: it links no creation
  // itself, so the rule below never reads it, and the gate refuses every creation of one.
  const matureWithCreationItems = row.is_nsfw === true
    && !row.generation_id
    && openRemix.capability !== 'none'
    && viewerUserId !== row.user_id;
  const closedByPaidTerms = matureWithCreationItems || (row.visibility === 'unlisted'
    && openRemix.capability !== 'none'
    && viewerUserId !== row.user_id
    && await isLinkOnlyPostRemixClosed(adminSupabase, {
      postId: row.id,
      generationId: row.generation_id,
      isNsfw: row.is_nsfw === true,
    }));
  const remix: typeof openRemix = closedByPaidTerms ? { capability: 'none', target: null } : openRemix;

  // Left out where the creation or the catalog could not be read: unknown, never none.
  const generationSetup = publicPostGenerationSetup(
    { postFormat: row.post_format, generationId: row.generation_id },
    generation?.generationSetup,
  );

  const detail: PublicPostDetail = {
    isNsfw: row.is_nsfw === true,
    id: row.id,
    generationId: row.generation_id,
    visibility: row.visibility === 'unlisted' ? 'unlisted' : 'public',
    mediaUrl,
    mediaKind,
    mediaItems,
    ...(projectShots ? { projectShots } : {}),
    model,
    title,
    description,
    prompt,
    body,
    category: row.category,
    creationMode: row.creation_mode === 'motion' ? 'motion' : null,
    postFormat: row.post_format,
    saveCount: row.save_count ?? 0,
    ...(row.view_count === undefined ? {} : { viewCount: Math.max(0, Number(row.view_count) || 0) }),
    remixCount: row.remix_count ?? 0,
    shareCount: row.share_count ?? 0,
    shareVisitCount: row.share_visit_count ?? 0,
    commentCount: row.comment_count ?? 0,
    createdAt: row.created_at,
    sourceKind: normalizeShowcaseSourceKind(row.source_kind),
    sourceTool: row.source_tool,
    creator,
    resourceBundle,
    canRemix: remix.capability === 'public' && remix.target !== 'workflow' && remix.target !== 'text_template',
    remixCapability: remix.capability,
    remixTarget: remix.target,
    ...(generationSetup ? { generationSetup } : {}),
    ...(remixCredit ? { remixCredit } : {}),
  };
  if (!row.is_nsfw) return detail;
  const revealed = options?.revealNsfw && await hasNsfwReveal(adminSupabase, row.id, viewerUserId);
  return revealed ? { ...detail, nsfwRevealed: true } : coverNsfwContent(detail);
}

/**
 * The post's own words when it has any; otherwise a sentence composed from what
 * it is, followed by its recipe line (`composeShowcaseDescription`). A public
 * prompt and a recipe never meet: a post with a recipe reads no prompt.
 */
export function getPublicPostMetaDescription(detail: PublicPostDetail): string {
  return (
    detail.description ||
    summarizeBody(detail.body) ||
    detail.prompt ||
    composeShowcaseDescription(detail)
  );
}
