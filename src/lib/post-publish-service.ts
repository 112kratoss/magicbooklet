import { copyEach } from '@/lib/copy-each';
import { checkPostContent, postNeedsCover, POST_CONTENT_REFUSED_MESSAGE } from '@/lib/post-content-moderation';
import 'server-only';
import { logBackendError, logBackendWarning } from '@/lib/backend-logger';

import type { SupabaseClient } from '@supabase/supabase-js';

import type { RunAfterResponse } from '@/lib/deferrable-notification';
import { CREATION_REMOVED_REFUSAL } from '@/lib/multi-creation-post-service';
import {
  isMissingPostsSchemaError,
  isMissingPostResourceBundlesSchemaError,
} from '@/lib/posts-server';
import {
  createPostWithResourceBundleAtomically,
  getMarketplaceQualityErrorForPostBundle,
  readProjectSaveRefusal,
  savePostProjectAtomically,
  updatePostWithResourceBundleAtomically,
  type PostResourceBundleMutationResult,
} from '@/lib/post-resource-bundles-server';
import {
  normalizePostResourceAttachments,
  normalizePostResourceItems,
  stripDerivedGenerationReferenceItems,
  type PostResourceBundleStatus,
} from '@/lib/post-resource-bundles';
import { insertPostSourceTools, PostSourceToolsWriteError } from '@/lib/post-source-tools-server';
import {
  insertPostMediaItems,
  isMissingPostMediaSchemaError,
  type PostMediaPersistInput,
} from '@/lib/post-media';
import { createPostMediaPreview } from '@/lib/post-media-preview';
import { PRIVATE_POST_MEDIA_BUCKET } from '@/lib/post-media-storage';
import { syncPostMediaPublicCopies } from '@/lib/post-media-public-copies';
import { createPostMediaRendition, type PostMediaTeaserOutcome } from '@/lib/post-media-rendition';
import type { VideoProbeResult } from '@/lib/video-rendition';
import { invalidateShowcaseFeedAndRefreshPostPages } from '@/lib/showcase-feed-cache';
import { SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL } from '@/lib/showcase-media-cache';
import {
  getPublicUgcRecipeTextFields,
  getPublicUgcSafetyViolation,
  PUBLIC_UGC_SAFETY_ERROR,
} from '@/lib/public-ugc-safety';
import {
  getMarketplaceRefusalFields,
  getRecipeTitleRefusalBody,
  isCreatorProfileCheckError,
  isDatabaseRecipeTitleRefusal,
} from '@/lib/marketplace-trust';
import {
  getSubmittedMediaKind,
  inferExtension,
  sanitizeFileStem,
  type PostCreationSubmission,
  type ProjectItemMark,
} from '@/lib/post-creation-submission-service';
import type { ShowcaseVisibility } from '@/lib/showcase';
import {
  copyCreationToPost,
  copyStagedUploadToPost,
  discardPostFiles,
  newPostFiles,
  PostFileRefusedError,
  PROJECT_FILES_AT_ONCE,
  removeStagedUploads,
} from '@/lib/post-file-copies';
import { formatUploadByteLimit, getMaxUploadBytesForContentType } from '@/lib/temporary-media-upload-sign';
import { finalizeUploadForConsumption } from '@/lib/upload-finalization';
import {
  abortNullableUploadByteConsumption,
  completeUploadByteConsumptions,
  DefinitiveSupabaseMutationRejection,
  type UploadConsumptionClaim,
} from '@/lib/upload-byte-admission';
import { parseCanonicalStorageObjectPath } from '@/lib/storage-ownership';
import { truncateMediaToolMessage } from '@/lib/media-tool-error';
import { PROJECT_CODES } from '../../ugc-mobile/lib/post-project-policy/post-project-policy';

const POST_RESOURCE_FILES_BUCKET = 'post_resource_files';

const MISSING_POSTS_SCHEMA_ERROR =
  'Posts are not enabled on the connected Supabase project yet. Apply the posts migrations and try again.';
const MISSING_POST_RESOURCE_BUNDLES_SCHEMA_ERROR =
  'Posts are working, but atomic unlock publishing is not enabled on the connected Supabase project yet. Apply the post resource bundle migrations, including 20260508120000_post_system_marketplace_reliability.sql, and try again.';
const MISSING_POST_MEDIA_SCHEMA_ERROR =
  'Posts are working, but multi-media gallery storage is not enabled on the connected Supabase project yet. Apply the post media gallery migration 20260609094006_post_media_gallery.sql and try again.';

export type PostPublishDependencies = {
  getMarketplaceQualityErrorForPostBundle?: typeof getMarketplaceQualityErrorForPostBundle;
  createPostWithResourceBundleAtomically?: typeof createPostWithResourceBundleAtomically;
  updatePostWithResourceBundleAtomically?: typeof updatePostWithResourceBundleAtomically;
  insertPostMediaItems?: typeof insertPostMediaItems;
  savePostProjectAtomically?: typeof savePostProjectAtomically;
  insertPostSourceTools?: typeof insertPostSourceTools;
  createPostMediaPreview?: typeof createPostMediaPreview;
  createPostMediaRendition?: typeof createPostMediaRendition;
  syncPostMediaPublicCopies?: typeof syncPostMediaPublicCopies;
  /** Whether a post going public is sexual, and so published mature (`post-content-moderation`). */
  checkPostContent?: typeof checkPostContent;
};

type ResolvedPostPublishDependencies = Required<PostPublishDependencies>;

export type PostPublishResult =
  | {
      ok: true;
      body: {
        success: true;
        postId: string;
        visibility: ShowcaseVisibility;
        /** Whether it went out covered as mature, whatever was asked. */
        isNsfw: boolean;
        showcasePath: string | null;
        ownerPath: string;
        resourceBundlePath: string;
        resourceBundleStatus: PostResourceBundleStatus | null;
      };
    }
  | {
      ok: false;
      status: 400 | 404 | 409 | 500;
      body: {
        error: string;
        code?: string;
        field?: string;
        actionHref?: string;
        actionLabel?: string;
      };
    };

function resolveDependencies(dependencies: PostPublishDependencies | undefined): ResolvedPostPublishDependencies {
  return {
    getMarketplaceQualityErrorForPostBundle:
      dependencies?.getMarketplaceQualityErrorForPostBundle ?? getMarketplaceQualityErrorForPostBundle,
    createPostWithResourceBundleAtomically:
      dependencies?.createPostWithResourceBundleAtomically ?? createPostWithResourceBundleAtomically,
    updatePostWithResourceBundleAtomically:
      dependencies?.updatePostWithResourceBundleAtomically ?? updatePostWithResourceBundleAtomically,
    insertPostMediaItems: dependencies?.insertPostMediaItems ?? insertPostMediaItems,
    savePostProjectAtomically: dependencies?.savePostProjectAtomically ?? savePostProjectAtomically,
    insertPostSourceTools: dependencies?.insertPostSourceTools ?? insertPostSourceTools,
    createPostMediaPreview: dependencies?.createPostMediaPreview ?? createPostMediaPreview,
    createPostMediaRendition: dependencies?.createPostMediaRendition ?? createPostMediaRendition,
    syncPostMediaPublicCopies: dependencies?.syncPostMediaPublicCopies ?? syncPostMediaPublicCopies,
    checkPostContent: dependencies?.checkPostContent ?? checkPostContent,
  };
}

function getSubmissionSourceMediaKind(submission: PostCreationSubmission): 'image' | 'video' | null {
  if (submission.mediaMimeType.startsWith('image/')) {
    return 'image';
  }

  if (submission.mediaMimeType.startsWith('video/')) {
    return 'video';
  }

  return null;
}

export async function publishPreparedPost({
  adminSupabase,
  ownerUserId,
  postId,
  submission: submittedSubmission,
  runAfterResponse,
  dependencies,
}: {
  adminSupabase: SupabaseClient;
  ownerUserId: string;
  postId: string;
  submission: PostCreationSubmission;
  /** Where work that need not hold the answer goes (Next's `after`): a project's public copies. */
  runAfterResponse?: RunAfterResponse;
  dependencies?: PostPublishDependencies;
}): Promise<PostPublishResult> {
  const resolvedDependencies = resolveDependencies(dependencies);
  // Editors echo the read payload back, and reads merge generation-derived
  // reference items in. Those are re-derived on every read, so drop them here
  // instead of failing the file-ownership check on their generation_inputs
  // paths.
  const submission: PostCreationSubmission = {
    ...submittedSubmission,
    resourceBundle: stripDerivedGenerationReferenceItems(submittedSubmission.resourceBundle ?? null),
  };
  const safetyViolation = submission.visibility !== 'private'
    ? getPublicUgcSafetyViolation({
        title: submission.title,
        description: submission.description,
        body: submission.body,
        shotTitles: submission.project?.map((mark) => mark.shotTitle),
        ...getPublicUgcRecipeTextFields(submission.resourceBundle),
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

  const marketplaceQualityError = submission.visibility === 'public'
    ? await resolvedDependencies.getMarketplaceQualityErrorForPostBundle({
        supabase: adminSupabase,
        ownerUserId,
        post: {
          title: submission.title,
          body: submission.body,
          visibility: submission.visibility,
          archivedAt: null,
          reviewStatus: 'visible',
          hasMedia: submission.hasSubmittedMedia,
        },
        bundle: submission.resourceBundle,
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

  let persistedMediaItems: PostMediaPersistInput[] = [];
  const files = newPostFiles();
  const resourceConsumptionClaims: UploadConsumptionClaim[] = [];

  // Takes back everything a publish that failed had prepared: its claims and its files.
  const discardPrepared = async () => {
    await Promise.all(resourceConsumptionClaims.map((claim) => abortNullableUploadByteConsumption(adminSupabase, claim)));
    await discardPostFiles(adminSupabase, files);
  };

  try {
    // One file at a time, but for a project's shots: 50 of them in turn would outlast the request.
    const atOnce = submission.project ? PROJECT_FILES_AT_ONCE : 1;
    persistedMediaItems = await copyEach(submission.submittedMediaItems, atOnce, async (mediaItem, index) => {
      const extension = inferExtension(mediaItem.originalName, mediaItem.contentType);
      const storagePath = `private-posts/${postId}/${index}/${sanitizeFileStem(mediaItem.originalName)}.${extension}`;
      const target = {
        adminSupabase,
        storagePath,
        sortOrder: index,
        files,
        createPostMediaPreview: resolvedDependencies.createPostMediaPreview,
      };
      if (mediaItem.source === 'creation') return copyCreationToPost({ ...target, item: mediaItem });
      if (mediaItem.source === 'uploaded') return copyStagedUploadToPost({ ...target, ownerUserId, item: mediaItem });
      const mediaKind = getSubmittedMediaKind(mediaItem);

      // The legacy multipart path still arrives as bytes in the request, so
      // there is nothing to copy and the work is already in memory.
      const mediaBody = mediaItem.file;

      const maxBytes = getMaxUploadBytesForContentType(mediaItem.contentType || mediaBody.type);
      if (maxBytes !== null && typeof mediaBody.size === 'number' && mediaBody.size > maxBytes) {
        throw new PostFileRefusedError(`${mediaItem.originalName || 'That file'} is larger than the ${formatUploadByteLimit(maxBytes)} limit for this media type.`);
      }

      const showcaseUpload = await adminSupabase.storage
        .from(PRIVATE_POST_MEDIA_BUCKET)
        .upload(storagePath, mediaBody, {
          cacheControl: SHOWCASE_PUBLIC_MEDIA_CACHE_CONTROL,
          contentType: mediaBody.type || mediaItem.contentType || undefined,
          upsert: false,
        });

      if (showcaseUpload.error) {
        throw showcaseUpload.error;
      }

      files.storagePaths.push(storagePath);
      let preview: Awaited<ReturnType<typeof createPostMediaPreview>> = null;
      try {
        preview = await resolvedDependencies.createPostMediaPreview({
          body: mediaBody,
          contentType: mediaItem.contentType || mediaBody.type,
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

      // A missing rendition costs bandwidth, never correctness — the feed falls
      // back to the source and the repair sweep retries. Publishing must not
      // fail because a transcode did.
      let rendition: Awaited<ReturnType<typeof createPostMediaRendition>> | null = null;
      let renditionFailed = false;
      // Object properties, not bare lets: the values land via callbacks, and
      // TypeScript's flow analysis would otherwise keep a bare let narrowed to
      // its null initializer at every later read.
      const captured: {
        inputProbe: VideoProbeResult | null;
        teaserOutcome: PostMediaTeaserOutcome | null;
      } = { inputProbe: null, teaserOutcome: null };
      try {
        rendition = await resolvedDependencies.createPostMediaRendition({
          body: mediaBody,
          contentType: mediaItem.contentType || mediaBody.type,
          storagePath,
          supabase: adminSupabase,
          onInputProbe: (probe) => { captured.inputProbe = probe; },
          onTeaserOutcome: (outcome) => { captured.teaserOutcome = outcome; },
        });
        if (rendition.status === 'ready') {
          files.storagePaths.push(rendition.renditionStoragePath);
        }
      } catch (renditionError) {
        renditionFailed = true;
        logBackendWarning('failed_to_create_post_media_rendition', { error: renditionError });
      }
      const teaserOutcome = captured.teaserOutcome;
      const inputProbe = captured.inputProbe;
      if (teaserOutcome?.status === 'ready') {
        files.storagePaths.push(teaserOutcome.teaserStoragePath);
      }

      return {
        mediaKey: mediaItem.mediaKey,
        storagePath,
        previewStoragePath: preview?.previewStoragePath ?? null,
        displayStoragePath: preview?.displayStoragePath ?? null,
        previewThumbhash: preview?.previewThumbhash ?? null,
        previewStatus: preview?.previewStatus ?? 'failed',
        previewAttemptCount: 1,
        previewError: preview ? null : 'Preview generation failed.',
        previewGeneratedAt: preview ? new Date().toISOString() : null,
        renditionStoragePath: rendition?.status === 'ready' ? rendition.renditionStoragePath : null,
        renditionStatus: rendition?.status === 'ready'
          ? 'ready'
          : rendition?.status === 'skipped'
            ? 'skipped'
            : renditionFailed
              ? 'failed'
              : mediaKind === 'video' ? 'pending' : 'skipped',
        renditionAttemptCount: mediaKind === 'video' ? 1 : 0,
        renditionError: renditionFailed ? 'Rendition generation failed.' : null,
        renditionGeneratedAt: rendition?.status === 'ready' ? new Date().toISOString() : null,
        renditionBytes: rendition?.status === 'ready' ? rendition.renditionBytes : null,
        teaserStoragePath: teaserOutcome?.status === 'ready' ? teaserOutcome.teaserStoragePath : null,
        teaserBytes: teaserOutcome?.status === 'ready' ? teaserOutcome.teaserBytes : null,
        teaserGeneratedAt: teaserOutcome?.status === 'ready' ? new Date().toISOString() : null,
        teaserError: teaserOutcome?.status === 'failed' ? truncateMediaToolMessage(teaserOutcome.error) : null,
        mediaKind,
        contentType: mediaItem.contentType || mediaBody.type || null,
        originalName: mediaItem.originalName,
        width: preview?.width ?? (rendition?.status === 'ready' ? rendition.width : null),
        height: preview?.height ?? (rendition?.status === 'ready' ? rendition.height : null),
        // Output probe first, input probe when the transcode never finished.
        durationSeconds: (rendition?.status === 'ready' ? rendition.durationSeconds : null)
          ?? inputProbe?.durationSeconds
          ?? null,
        sortOrder: index,
      };
    });
  } catch (mediaUploadError) {
    await discardPrepared();
    if (mediaUploadError instanceof PostFileRefusedError) {
      return {
        ok: false,
        status: 400,
        body: {
          error: mediaUploadError.message,
          // The one file its creator uploads to a project: named, so the composer asks for it again.
          ...(submission.project ? { code: PROJECT_CODES.finalCut, field: 'finalCut' } : {}),
        },
      };
    }

    logBackendError('failed_to_prepare_uploaded_post_media', { error: mediaUploadError });
    return { ok: false, status: 500, body: { error: 'Failed to prepare uploaded media.' } };
  }

  const coverMedia = persistedMediaItems[0] ?? null;
  const submittedResourceFilePaths = Array.from(new Set([
    ...normalizePostResourceAttachments(submission.resourceBundle?.resources?.attachments)
      .filter((attachment) => attachment.kind === 'file' && attachment.storagePath)
      .map((attachment) => attachment.storagePath as string),
    ...normalizePostResourceItems(
      submission.resourceBundle?.resources?.items,
      submission.resourceBundle?.resources,
    )
      .filter((item) => item.storagePath)
      .map((item) => item.storagePath as string),
  ]));
  try {
    for (const submittedPath of submittedResourceFilePaths) {
      const canonicalPath = parseCanonicalStorageObjectPath(submittedPath, {
        ownerUserId,
      });
      if (!canonicalPath) {
        await discardPrepared();
        return { ok: false, status: 400, body: { error: 'Resource files must belong to the authenticated user.' } };
      }
      const finalization = await finalizeUploadForConsumption(adminSupabase, {
        bucket: POST_RESOURCE_FILES_BUCKET,
        storagePath: canonicalPath,
        userId: ownerUserId,
        disposition: 'preserve',
      });
      if (!finalization.ok) {
        await discardPrepared();
        return { ok: false, status: finalization.status, body: { error: finalization.error } };
      }
      if (finalization.consumptionClaim) {
        resourceConsumptionClaims.push(finalization.consumptionClaim);
      }
    }
  } catch (error) {
    await discardPrepared();
    logBackendError('failed_to_prepare_post_resource_uploads', { error });
    return { ok: false, status: 500, body: { error: 'Failed to prepare resource uploads.' } };
  }
  // The post is created private no matter what was requested, and promoted to
  // the requested visibility only after media and source tools are all in.
  // Post-then-media is not one transaction, so creating at the final visibility
  // opened a window — permanent, if the compensating delete also failed — where
  // a public post existed with no media rows. Nothing here is visible until
  // everything it needs exists.
  const requestedVisibility = submission.visibility;
  // A post going public that OpenAI rates sexual is created mature, whatever was
  // asked (owner, 2026-11-30; `post-content-moderation`): the apps' feeds show
  // every post, uploads made elsewhere included.
  let isNsfw = submission.isNsfw === true;
  if (requestedVisibility !== 'private') {
    const contentCheck = await resolvedDependencies.checkPostContent({
      adminSupabase,
      // Marked mature by its creator: its words, for minors alone.
      minorsOnly: isNsfw,
      words: [submission.title, submission.description, submission.body],
      // The prompts of the creations a post of several shows: a single creation's publish reads its
      // prompt, and the same creation must not go out unread here.
      texts: submission.moderationTexts ?? [],
      context: { postId, userId: ownerUserId },
    });
    if (contentCheck.minors) {
      // Never live, mature or not: the moderators read the log.
      logBackendError('post_content_moderation_minors', { postId, userId: ownerUserId });
      await discardPrepared();
      return { ok: false, status: 400, body: { error: POST_CONTENT_REFUSED_MESSAGE } };
    }
    if (!isNsfw) isNsfw = postNeedsCover(contentCheck);
  }
  let post: PostResourceBundleMutationResult;
  try {
    post = await resolvedDependencies.createPostWithResourceBundleAtomically({
      supabase: adminSupabase,
      post: {
        id: postId,
        user_id: ownerUserId,
        visibility: 'private',
        is_nsfw: isNsfw,
        category: submission.category,
        title: submission.title,
        description: submission.description,
        prompt: null,
        body: submission.body,
        post_format: submission.postFormat,
        source_kind: submission.sourceKind,
        source_tool: submission.sourceTools.length > 0
          ? submission.sourceTools[0].toolLabel
          : submission.normalizedSourceTool.label,
        source_tool_slug: submission.sourceTools.length > 0
          ? submission.sourceTools[0].toolSlug
          : submission.normalizedSourceTool.slug,
        showcase_asset_path: coverMedia?.storagePath ?? null,
        output_url: null,
      },
      bundle: submission.resourceBundle,
    });
  } catch (publishError) {
    logBackendError('failed_to_create_external_post', { error: publishError });
    if (publishError instanceof DefinitiveSupabaseMutationRejection) {
      await discardPrepared();
    }
    // The database refused the recipe's title by its own count (#677's
    // re-review): answered as the route's own check answers it.
    if (isDatabaseRecipeTitleRefusal(publishError)) {
      return { ok: false, status: 400, body: getRecipeTitleRefusalBody() };
    }
    if (isMissingPostsSchemaError(publishError)) {
      return { ok: false, status: 500, body: { error: MISSING_POSTS_SCHEMA_ERROR } };
    }
    if (isMissingPostResourceBundlesSchemaError(publishError)) {
      return { ok: false, status: 500, body: { error: MISSING_POST_RESOURCE_BUNDLES_SCHEMA_ERROR } };
    }
    return { ok: false, status: 500, body: { error: 'Failed to create post.' } };
  }

  // The atomic post+bundle mutation is the durable boundary for both copied
  // media and resource references. From here on a compensating delete may fail,
  // so claims must be completed before any later enrichment work.
  const completedClaims = await completeUploadByteConsumptions(adminSupabase, [
    ...files.claims,
    ...resourceConsumptionClaims,
  ]);
  if (!completedClaims.ok) {
    return { ok: false, status: 500, body: { error: completedClaims.error } };
  }

  let didMutateSharedFeed = false;
  /** A project's rows as saved, which its promotion names again. */
  let projectItems: Array<{ id: string } & ProjectItemMark> | null = null;
  // A post new to everyone: its page, its creator's page and the storefront, in the background (no
  // remix can credit it yet).
  const refreshPages = () => invalidateShowcaseFeedAndRefreshPostPages(adminSupabase, {
    postId: post.postId,
    creatorId: ownerUserId,
    arrived: true,
    isNew: true,
  });

  try {
    try {
      if (submission.project) {
        const marks = submission.project;
        const saved = await resolvedDependencies.savePostProjectAtomically({
          supabase: adminSupabase,
          postId: post.postId,
          ownerUserId,
          items: persistedMediaItems.map((item, index) => ({ ...item, ...marks[index]! })),
        });
        projectItems = saved.mediaIds.map((id, index) => ({ id, ...marks[index]! }));
      } else {
        await resolvedDependencies.insertPostMediaItems({
          supabase: adminSupabase,
          postId: post.postId,
          mediaItems: persistedMediaItems,
        });
      }
    } catch (mediaError) {
      logBackendError('failed_to_save_post_media', { error: mediaError });
      const cleanupPost = await adminSupabase.from('posts').delete().eq('id', post.postId);
      if (cleanupPost.error) {
        // A warning is enough: the leftover shell is private, so nothing broken
        // is reachable — this row is cruft, not a user-facing post.
        logBackendWarning('failed_to_remove_post_after_media_failure', { error: cleanupPost.error });
      }
      if (mediaError instanceof DefinitiveSupabaseMutationRejection) {
        // A project is refused whole: no row names its files, so nothing else will ever find them,
        // not even the deletion of the account. Their claims are settled.
        await discardPostFiles(adminSupabase, { ...files, claims: [] });
      }
      // Removed by an operator, or deleted in another tab, while its file was being copied.
      if (readProjectSaveRefusal(mediaError) === 'creation_removed') return CREATION_REMOVED_REFUSAL;
      if (isMissingPostMediaSchemaError(mediaError)) {
        return { ok: false, status: 500, body: { error: MISSING_POST_MEDIA_SCHEMA_ERROR } };
      }
      return { ok: false, status: 500, body: { error: 'Failed to save post media.' } };
    }

    await removeStagedUploads(adminSupabase, files, ownerUserId);

    try {
      await resolvedDependencies.insertPostSourceTools({
        supabase: adminSupabase,
        postId: post.postId,
        ownerUserId,
        mediaKind: getSubmissionSourceMediaKind(submission),
        sourceTools: submission.sourceTools,
      });
    } catch (sourceToolsError) {
      logBackendError('failed_to_insert_post_source_tools', { error: sourceToolsError });
      const cleanupPost = await adminSupabase
        .from('posts')
        .delete()
        .eq('id', post.postId);
      if (cleanupPost.error) {
        logBackendWarning('failed_to_remove_post_after_source_tool_metadata_failure', { error: cleanupPost.error });
      }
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

    let finalVisibility = post.visibility;
    let finalBundleStatus = post.bundleStatus;
    if (requestedVisibility !== 'private') {
      try {
        // The update RPC, not a bare visibility write: going public has to rerun
        // the bundle mutation, because both RPCs force bundles to draft while a
        // post is non-public — a bare write would leave a paid bundle stuck in
        // draft on a live post. The sparse patch keeps every other field.
        const promotion = {
          supabase: adminSupabase,
          postId: post.postId,
          ownerUserId,
          patch: { visibility: requestedVisibility },
          bundle: submission.resourceBundle,
        };
        const promoted = projectItems
          // By its own save: as it was checked above, or not at all, should another tab have changed the draft.
          ? await resolvedDependencies.savePostProjectAtomically({
              ...promotion,
              items: projectItems,
              base: {
                items: projectItems.map(({ id, shotTitle }) => ({ id, title: shotTitle })),
                visibility: 'private',
                title: submission.title,
                description: submission.description,
                body: submission.body,
              },
            })
          : await resolvedDependencies.updatePostWithResourceBundleAtomically({ ...promotion, hasBundlePayload: true });
        finalVisibility = promoted.visibility;
        finalBundleStatus = promoted.bundleStatus;
        didMutateSharedFeed = finalVisibility === 'public';
        if (finalVisibility === 'public' && files.storagePaths.length > 0) {
          const copyForReaders = () => (
            resolvedDependencies.syncPostMediaPublicCopies(adminSupabase, post.postId).catch((copyError) => {
              // The media is served through /api/media until the next sync.
              logBackendWarning('failed_to_copy_public_post_media', { error: copyError });
            })
          );
          if (projectItems && runAfterResponse) {
            // Up to 255 copies: behind the answer, and its pages are drawn again once they are made.
            runAfterResponse(async () => {
              await copyForReaders();
              await refreshPages();
            });
          } else {
            // Before the pages below are refreshed, so they name the copies.
            await copyForReaders();
          }
        }
      } catch (promoteError) {
        // Everything the user made exists, just privately. Do not tear it down —
        // report the failure and let them publish from the editor.
        logBackendError('failed_to_promote_created_post', { error: promoteError });
        return {
          ok: false,
          status: 500,
          body: {
            error: 'Your post was saved as a private draft, but publishing failed. Open it from your posts to publish again.',
          },
        };
      }
    }

    return {
      ok: true,
      body: {
        success: true,
        postId: post.postId,
        visibility: finalVisibility,
        isNsfw,
        showcasePath: finalVisibility === 'private' ? null : `/showcase/${post.postId}`,
        ownerPath: `/post/${post.postId}/edit`,
        resourceBundlePath:
          finalBundleStatus === 'draft' || finalVisibility === 'private'
            ? `/post/${post.postId}/edit#recipe`
            : `/showcase/${post.postId}#recipe`,
        resourceBundleStatus: finalBundleStatus,
      },
    };
  } finally {
    if (didMutateSharedFeed) await refreshPages();
  }
}
