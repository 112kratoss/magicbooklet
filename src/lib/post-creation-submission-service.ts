import { parseNsfwFlag } from '@/lib/nsfw-content';
import path from 'node:path';

import { BODY_MAX_LENGTH, TITLE_MAX_LENGTH } from '@/lib/posts-server';
import { DESCRIPTION_MAX_LENGTH } from '@/lib/post-description-limit';
import {
  getPostResourceBundleLengthError,
  isPostResourceBundleAccessMode,
  validatePostResourceBundleInput,
  type PostResourceBundleInput,
} from '@/lib/post-resource-bundles';
import { getMediaKindFromContentType, MAX_POST_MEDIA_ITEMS, MAX_PROJECT_MEDIA_ITEMS } from '@/lib/post-media';
import { defaultPostMediaKey, normalizePostMediaKey } from '@/lib/post-media-key';
import { POST_VIDEO_DURATION_LIMIT_MESSAGE, POST_VIDEO_MAX_DURATION_SECONDS } from '@/lib/post-video-limits';
import {
  normalizeSourceToolInputWithCatalog,
  normalizeSourceToolSelectionsWithCatalog,
  validateSourceToolSelections,
  type SourceToolOption,
  type SourceToolSelection,
} from '@/lib/source-tools';
import {
  isShowcaseItemCategory,
  type ShowcaseItemCategory,
  type ShowcaseMediaKind,
  type ShowcasePostFormat,
  type ShowcaseSourceKind,
  type ShowcaseVisibility,
} from '@/lib/showcase';
import { parseCanonicalStorageLocation } from '@/lib/storage-ownership';
import { MAGICBOOKLET_SOURCE_KIND } from '@/lib/showcase';
import type { SubmittedCreationMediaItem } from '@/lib/multi-creation-post-service';
import {
  normalizeShotTitle,
  PROJECT_REFUSALS,
  SHOT_TITLE_MAX_LENGTH,
  type ProjectRole,
} from '../../ugc-mobile/lib/post-project-policy/post-project-policy';

const UPLOADS_BUCKET = 'uploads';

export type SubmittedPostMediaItem =
  | {
      source: 'file';
      mediaKey: string;
      file: File;
      originalName: string;
      contentType: string;
    }
  | {
      source: 'uploaded';
      mediaKey: string;
      filePath: string;
      temporaryStoragePath: string;
      originalName: string;
      contentType: string;
      /**
       * Client-reported, so advisory only: it powers the early over-ceiling
       * rejection and seeds post_media.duration_seconds, but the rendition
       * sweep's probe of the actual file is the value of record and
       * overwrites it.
       */
      durationSeconds?: number | null;
    }
  // One of the creator's own creations, on a multi-creation post: copied from its stored output.
  | SubmittedCreationMediaItem;

/** A file its creator staged in the uploads bucket before the save that uses it. */
export type SubmittedUploadedMediaItem = Extract<SubmittedPostMediaItem, { source: 'uploaded' }>;

/**
 * What a multi-creation post is made of, as `resolveCreationItemsForPost` answered it: its media,
 * its Made with and its recipe are the creations', never the form's.
 */
export interface CreationPostSubmission {
  items: SubmittedCreationMediaItem[];
  sourceTools: SourceToolSelection[];
  resourceBundle: PostResourceBundleInput;
  /** Each creation's prompt, read by the content check with the post's own words. */
  moderationTexts?: string[];
  /** A creation's own post is marked mature, so this post is too, whatever the form says. */
  isNsfw?: boolean;
  /** Set for a project: its shots' titles, one for each item, and the edit made of them. */
  project?: { shotTitles: Array<string | null>; finalCut: SubmittedUploadedMediaItem | null };
}

/** What each media item of a project is to it, in the order of `submittedMediaItems`. */
export type ProjectItemMark = { projectRole: ProjectRole; shotTitle: string | null };

export interface PostCreationSubmission {
  submittedMediaItems: SubmittedPostMediaItem[];
  /** Set for a project, whose rows `save_post_project` writes. */
  project?: ProjectItemMark[];
  hasSubmittedMedia: boolean;
  body: string | null;
  postFormat: ShowcasePostFormat;
  mediaMimeType: string;
  category: ShowcaseItemCategory;
  visibility: ShowcaseVisibility;
  isNsfw?: boolean;
  /**
   * Words the content check reads beside the title, description and body: the prompts of the
   * creations a post of several shows, as a single creation's publish reads its prompt.
   */
  moderationTexts?: string[];
  title: string | null;
  description: string | null;
  sourceTools: SourceToolSelection[];
  normalizedSourceTool: { label: string | null; slug: string | null };
  sourceKind: ShowcaseSourceKind;
  resourceBundle: PostResourceBundleInput | null;
}

export type PostCreationSubmissionResult =
  | {
      ok: true;
      submission: PostCreationSubmission;
    }
  | {
      ok: false;
      status: 400;
      body: {
        error: string;
        field?: string;
      };
    };

export function sanitizeFileStem(fileName: string): string {
  const stem = path.basename(fileName, path.extname(fileName)).toLowerCase();
  const sanitized = stem.replace(/[^a-z0-9-_]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
  return sanitized || 'upload';
}

export function inferExtension(fileName: string, mimeType: string): string {
  const extension = path.extname(fileName).replace('.', '').toLowerCase();
  if (extension) {
    return extension;
  }

  if (mimeType.startsWith('image/')) {
    return mimeType.split('/')[1] || 'jpg';
  }

  if (mimeType.startsWith('video/')) {
    return mimeType.split('/')[1] || 'mp4';
  }

  return 'bin';
}

export function getSubmittedMediaKind(item: SubmittedPostMediaItem): ShowcaseMediaKind {
  return getMediaKindFromContentType(item.contentType) ?? 'image';
}

function parseUploadedMediaLocation(params: {
  storagePath: FormDataEntryValue | null;
  userId: string;
  originalName: FormDataEntryValue | null;
  contentType: FormDataEntryValue | null;
}): {
  location: {
    filePath: string;
    originalName: string;
    contentType: string;
  } | null;
  error: string | null;
} {
  const submittedStoragePath = typeof params.storagePath === 'string'
    ? params.storagePath.trim()
    : '';
  if (!submittedStoragePath) {
    return {
      location: null,
      error: null,
    };
  }

  const bucketLocation = parseCanonicalStorageLocation(submittedStoragePath, {
    allowedBuckets: [UPLOADS_BUCKET],
  });
  if (!bucketLocation) {
    return {
      location: null,
      error: 'Uploaded media must come from the uploads bucket.',
    };
  }

  const ownedLocation = parseCanonicalStorageLocation(submittedStoragePath, {
    allowedBuckets: [UPLOADS_BUCKET],
    ownerUserId: params.userId,
  });
  if (!ownedLocation) {
    return {
      location: null,
      error: 'Uploaded media must belong to the authenticated user.',
    };
  }
  const filePath = ownedLocation.filePath;

  const originalName =
    typeof params.originalName === 'string' && params.originalName.trim()
      ? params.originalName.trim()
      : path.basename(filePath);
  const contentType =
    typeof params.contentType === 'string' && params.contentType.trim()
      ? params.contentType.trim()
      : '';

  return {
    location: {
      filePath,
      originalName,
      contentType,
    },
    error: null,
  };
}

function parseMediaItemsPayload(params: {
  rawValue: FormDataEntryValue | null;
  userId: string;
}): { items: SubmittedPostMediaItem[] | null; error: string | null } {
  if (typeof params.rawValue !== 'string' || !params.rawValue.trim()) {
    return { items: null, error: null };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(params.rawValue);
  } catch {
    return { items: null, error: 'Post media metadata is invalid.' };
  }

  if (!Array.isArray(parsed)) {
    return { items: null, error: 'Post media metadata is invalid.' };
  }

  const items: SubmittedPostMediaItem[] = [];
  for (const [index, value] of parsed.entries()) {
    if (!value || typeof value !== 'object') {
      return { items: null, error: 'Post media metadata is invalid.' };
    }

    const descriptor = value as Record<string, unknown>;
    const mediaKey = descriptor.mediaKey == null
      ? defaultPostMediaKey(index)
      : normalizePostMediaKey(descriptor.mediaKey);
    if (!mediaKey) {
      return { items: null, error: 'Post media keys may only use letters, numbers, hyphens, and underscores.' };
    }
    const { item, error } = readStagedMediaItem({ descriptor, mediaKey, userId: params.userId });
    if (!item) {
      return { items: null, error };
    }

    items.push(item);
  }

  return { items, error: null };
}

/** One staged upload as a client names it, or why it cannot be taken. */
function readStagedMediaItem({ descriptor, mediaKey, userId }: {
  descriptor: Record<string, unknown>;
  mediaKey: string;
  userId: string;
}): { item: SubmittedUploadedMediaItem; error: null } | { item: null; error: string } {
  const { location, error } = parseUploadedMediaLocation({
    storagePath: typeof descriptor.storagePath === 'string' ? descriptor.storagePath : null,
    userId,
    originalName: typeof descriptor.originalName === 'string' ? descriptor.originalName : null,
    contentType: typeof descriptor.contentType === 'string' ? descriptor.contentType : null,
  });
  if (!location) {
    return { item: null, error: error ?? 'Each post media item needs an uploaded media file.' };
  }
  return {
    item: {
      source: 'uploaded',
      mediaKey,
      filePath: location.filePath,
      temporaryStoragePath: location.filePath,
      originalName: location.originalName,
      contentType: location.contentType,
      durationSeconds: parseReportedDurationSeconds(descriptor.durationSeconds),
    },
    error: null,
  };
}

/**
 * A project's final cut as a client names it: one picture or clip it staged. Held to what every
 * uploaded item of a post is (`validateSubmittedMediaItems`).
 */
export function readProjectFinalCut(
  value: unknown,
  { mediaKey, userId }: { mediaKey: string; userId: string },
): { item: SubmittedUploadedMediaItem; error: null } | { item: null; error: string } {
  if (!value || typeof value !== 'object') return { item: null, error: PROJECT_REFUSALS.PROJECT_FINAL_CUT };
  const read = readStagedMediaItem({ descriptor: value as Record<string, unknown>, mediaKey, userId });
  if (!read.item) return read;
  const error = validateSubmittedMediaItems([read.item]);
  return error ? { item: null, error } : read;
}

/** The titles of a project's shots, one for each, or null where a list does not fit them. */
export function readShotTitles(value: unknown, shotCount: number): Array<string | null> | null {
  if (value === undefined || value === null) return Array.from({ length: shotCount }, () => null);
  if (!Array.isArray(value) || value.length !== shotCount) return null;
  const titles = value.map(normalizeShotTitle);
  return titles.some((title) => title !== null && title.length > SHOT_TITLE_MAX_LENGTH) ? null : titles;
}

/** A malformed or negative report reads as absent, never as an error. */
function parseReportedDurationSeconds(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  return value;
}

function validateSubmittedMediaItems(items: SubmittedPostMediaItem[], limit = MAX_POST_MEDIA_ITEMS): string | null {
  if (items.length > limit) {
    return `Add up to ${limit} media items per post.`;
  }

  const mediaKeys = new Set<string>();
  for (const item of items) {
    if (mediaKeys.has(item.mediaKey)) {
      return 'Post media keys must be unique.';
    }
    mediaKeys.add(item.mediaKey);

    if (item.contentType.startsWith('audio/')) {
      return 'Audio uploads are not supported in Explore yet.';
    }

    if (!getMediaKindFromContentType(item.contentType)) {
      return 'Post media must be an image or video.';
    }

    // Advisory: the duration is client-reported, so this only catches honest
    // clients early. A lie slips through and the rendition sweep's probe of
    // the actual file demotes it to poster-only in the feed.
    if (
      item.source === 'uploaded'
      && item.contentType.startsWith('video/')
      && typeof item.durationSeconds === 'number'
      && item.durationSeconds > POST_VIDEO_MAX_DURATION_SECONDS
    ) {
      return POST_VIDEO_DURATION_LIMIT_MESSAGE;
    }
  }

  return null;
}

function inferCategoryFromMimeType(mimeType: string): ShowcaseItemCategory | null {
  if (mimeType.startsWith('image/')) {
    return 'image';
  }

  if (mimeType.startsWith('video/')) {
    return 'video';
  }

  return null;
}

function resolveCategory(
  requestedCategory: string | null,
  mimeType: string
): ShowcaseItemCategory | null {
  const inferred = inferCategoryFromMimeType(mimeType);
  if (!inferred) {
    return null;
  }

  if (!requestedCategory || !isShowcaseItemCategory(requestedCategory) || requestedCategory === 'text') {
    return inferred;
  }

  return requestedCategory === inferred ? requestedCategory : null;
}

function normalizeVisibility(value: string | null): ShowcaseVisibility {
  // Unlisted is "Anyone with the link" (owner, 2026-12-02, undoing product
  // decision 12 of 2026-10-17): stored as asked.
  if (value === 'private' || value === 'unlisted') {
    return value;
  }

  return 'public';
}

function normalizePostFormat(value: string | null): ShowcasePostFormat {
  if (value === 'text' || value === 'mixed') {
    return value;
  }

  return 'media';
}

function normalizeText(value: FormDataEntryValue | null): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function normalizeBody(value: FormDataEntryValue | null): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.replace(/\r\n/g, '\n').trim();
  return normalized ? normalized : null;
}

function parseResourceBundle(
  value: FormDataEntryValue | null,
  ownerUserId: string,
  mediaKeys: Iterable<string>
): { bundle: PostResourceBundleInput | null; error: string | null; field?: string } {
  if (typeof value !== 'string' || !value.trim()) {
    return {
      bundle: null,
      error: null,
    };
  }

  try {
    const parsed = JSON.parse(value) as PostResourceBundleInput;
    const accessMode = parsed?.accessMode;
    if (!isPostResourceBundleAccessMode(accessMode)) {
      return {
        bundle: null,
        error: 'Choose whether the unlock should be free or paid.',
      };
    }

    const validationError = validatePostResourceBundleInput(parsed, { ownerUserId, mediaKeys });
    if (validationError) {
      return {
        bundle: null,
        error: validationError,
      };
    }

    const lengthError = getPostResourceBundleLengthError(parsed);
    if (lengthError) {
      return {
        bundle: null,
        error: lengthError.error,
        field: lengthError.field,
      };
    }

    return {
      bundle: parsed,
      error: null,
    };
  } catch {
    return {
      bundle: null,
      error: 'The attached recipe could not be parsed.',
    };
  }
}

function badRequest(error: string, field?: string): PostCreationSubmissionResult {
  return {
    ok: false,
    status: 400,
    body: {
      error,
      ...(field ? { field } : {}),
    },
  };
}

export async function preparePostCreationSubmission({
  formData,
  userId,
  sourceToolCatalog,
  creationPost = null,
}: {
  formData: FormData;
  userId: string;
  sourceToolCatalog: SourceToolOption[];
  /** Set for a multi-creation post: its creations, already checked, in place of the form's media. */
  creationPost?: CreationPostSubmission | null;
}): Promise<PostCreationSubmissionResult> {
  let isNsfw: boolean | undefined;
  try { isNsfw = parseNsfwFlag(formData.get('isNsfw')); }
  catch { return { ok: false, status: 400, body: { error: 'isNsfw must be a boolean.' } }; }
  const rawMediaFiles = formData
    .getAll('media')
    .filter((entry): entry is File => entry instanceof File && entry.size > 0);
  const { location: legacyUploadedMedia, error: uploadedMediaError } = parseUploadedMediaLocation({
    storagePath: formData.get('mediaStoragePath'),
    userId,
    originalName: formData.get('mediaOriginalName'),
    contentType: formData.get('mediaContentType'),
  });
  if (uploadedMediaError) {
    return badRequest(uploadedMediaError);
  }

  const { items: parsedMediaItems, error: parsedMediaItemsError } = parseMediaItemsPayload({
    rawValue: formData.get('mediaItems'),
    userId,
  });
  if (parsedMediaItemsError) {
    return badRequest(parsedMediaItemsError);
  }

  const body = normalizeBody(formData.get('body'));
  const requestedPostFormat = normalizePostFormat(
    typeof formData.get('postFormat') === 'string' ? String(formData.get('postFormat')) : null
  );
  // A multi-creation post is its media, with a note where one was written: never a text post.
  const postFormat: ShowcasePostFormat = creationPost
    ? (body && requestedPostFormat === 'mixed' ? 'mixed' : 'media')
    : requestedPostFormat;
  const project = creationPost?.project ?? null;
  const finalCut = project?.finalCut ? [project.finalCut] : [];
  const submittedMediaItems: SubmittedPostMediaItem[] = (creationPost ? [...finalCut, ...creationPost.items] : null) ?? parsedMediaItems ?? (
    legacyUploadedMedia
      ? [{
          source: 'uploaded' as const,
          mediaKey: defaultPostMediaKey(0),
          filePath: legacyUploadedMedia.filePath,
          temporaryStoragePath: legacyUploadedMedia.filePath,
          originalName: legacyUploadedMedia.originalName,
          contentType: legacyUploadedMedia.contentType,
        }]
      : rawMediaFiles.map((mediaFile, index) => ({
          source: 'file' as const,
          mediaKey: defaultPostMediaKey(index),
          file: mediaFile,
          originalName: mediaFile.name,
          contentType: mediaFile.type,
        }))
  );

  const submittedMediaValidationError = validateSubmittedMediaItems(
    submittedMediaItems,
    project ? MAX_PROJECT_MEDIA_ITEMS : MAX_POST_MEDIA_ITEMS,
  );
  if (submittedMediaValidationError) {
    return badRequest(submittedMediaValidationError);
  }

  const hasSubmittedMedia = submittedMediaItems.length > 0;
  if (!body && !hasSubmittedMedia) {
    return badRequest('Add a note or upload media to publish a post.');
  }

  if (body && body.length > BODY_MAX_LENGTH) {
    return badRequest(`Text posts are limited to ${BODY_MAX_LENGTH} characters.`);
  }

  if (postFormat === 'text' && !body) {
    return badRequest('Text posts need a note or tip to publish.');
  }

  if (postFormat === 'mixed' && !body) {
    return badRequest('Media + note posts need both media and written context.');
  }

  if ((postFormat === 'media' || postFormat === 'mixed') && !hasSubmittedMedia) {
    return badRequest('Upload an image or video for this post type.');
  }

  const coverSubmittedMedia = submittedMediaItems[0] ?? null;
  const mediaMimeType = coverSubmittedMedia?.contentType ?? '';
  const category =
    postFormat === 'text'
      ? 'text'
      : resolveCategory(
          // A multi-creation post is filed under its cover's kind, whatever the form says.
          !creationPost && typeof formData.get('category') === 'string' ? String(formData.get('category')) : null,
          mediaMimeType
        );

  if (!category) {
    return badRequest('Please upload an image or video and choose a matching category.');
  }

  const visibility = normalizeVisibility(
    typeof formData.get('visibility') === 'string' ? String(formData.get('visibility')) : null
  );
  const submittedTitle = normalizeText(formData.get('title'));
  if (submittedTitle && submittedTitle.length > TITLE_MAX_LENGTH) {
    return badRequest(`Titles are limited to ${TITLE_MAX_LENGTH} characters.`);
  }

  // Every new post is named by its author, on every format. Text posts used to
  // fall back to a title derived from the body; that fallback is gone here, so
  // there is nothing left to resolve. Posts written before this rule keep
  // whatever title they were given.
  if (!submittedTitle) {
    return badRequest('Add a title for your post.', 'title');
  }

  const title = submittedTitle;
  const description = normalizeText(formData.get('description'));
  if (description && description.length > DESCRIPTION_MAX_LENGTH) {
    return badRequest(`Descriptions are limited to ${DESCRIPTION_MAX_LENGTH} characters.`, 'description');
  }
  const sourceTool = hasSubmittedMedia ? normalizeText(formData.get('sourceTool')) : null;
  const sourceToolSlugRaw = normalizeText(formData.get('sourceToolSlug'));
  const normalizedSourceTool = normalizeSourceToolInputWithCatalog(sourceToolCatalog, {
    label: sourceTool,
    slug: sourceToolSlugRaw,
  });
  const sourceToolsRaw = normalizeText(formData.get('sourceTools'));
  let parsedSourceTools: unknown = null;
  if (sourceToolsRaw) {
    try {
      parsedSourceTools = JSON.parse(sourceToolsRaw);
    } catch {
      return badRequest('Source tool metadata is invalid.');
    }
  }
  const fallbackSourceTools = sourceTool || normalizedSourceTool.label
    ? [{
        toolLabel: normalizedSourceTool.label ?? sourceTool ?? '',
        toolSlug: normalizedSourceTool.slug,
      }]
    : [];
  const sourceToolsInput = parsedSourceTools ?? fallbackSourceTools;
  const sourceToolsValidationError = validateSourceToolSelections(sourceToolsInput);
  if (sourceToolsValidationError) {
    return badRequest(sourceToolsValidationError, 'sourceTools');
  }

  if (creationPost) {
    // Made with and the recipe are built from the creations by the server, as a single
    // creation's post has them (`GENERATION_DERIVED_FIELDS`): whatever the form sent is dropped.
    const recipeError = validatePostResourceBundleInput(creationPost.resourceBundle, {
      ownerUserId: userId,
      mediaKeys: submittedMediaItems.map((item) => item.mediaKey),
    });
    if (recipeError) {
      return badRequest(recipeError, 'resourceBundle');
    }
    return {
      ok: true,
      submission: {
        // Mature where its creator says so or where one of its creations already is on its own
        // post: that mark was set for what the creation shows, which this post shows too.
        isNsfw: (isNsfw ?? false) || creationPost.isNsfw === true,
        // A shot's title is drawn on the page, so it is read with the post's own words.
        moderationTexts: [
          ...(creationPost.moderationTexts ?? []),
          ...(project?.shotTitles ?? []).filter((shotTitle): shotTitle is string => Boolean(shotTitle)),
        ],
        submittedMediaItems,
        ...(project
          ? {
              project: [
                ...finalCut.map((): ProjectItemMark => ({ projectRole: 'final_cut', shotTitle: null })),
                ...project.shotTitles.map((shotTitle): ProjectItemMark => ({ projectRole: 'shot', shotTitle })),
              ],
            }
          : {}),
        hasSubmittedMedia,
        body,
        postFormat,
        mediaMimeType,
        category,
        visibility,
        title,
        description,
        sourceTools: creationPost.sourceTools,
        normalizedSourceTool: { label: MAGICBOOKLET_SOURCE_KIND, slug: MAGICBOOKLET_SOURCE_KIND },
        sourceKind: MAGICBOOKLET_SOURCE_KIND,
        resourceBundle: creationPost.resourceBundle,
      },
    };
  }

  const sourceTools = normalizeSourceToolSelectionsWithCatalog(sourceToolCatalog, sourceToolsInput);
  const sourceKind = postFormat === 'text' ? 'manual' : 'external';
  const {
    bundle: resourceBundle,
    error: resourceBundleError,
    field: resourceBundleErrorField,
  } = parseResourceBundle(
    formData.get('resourceBundle'),
    userId,
    submittedMediaItems.map((item) => item.mediaKey)
  );
  if (resourceBundleError) {
    return badRequest(resourceBundleError, resourceBundleErrorField);
  }

  return {
    ok: true,
    submission: {
      isNsfw: isNsfw ?? false,
      submittedMediaItems,
      hasSubmittedMedia,
      body,
      postFormat,
      mediaMimeType,
      category,
      visibility,
      title,
      description,
      sourceTools,
      normalizedSourceTool,
      sourceKind,
      resourceBundle,
    },
  };
}
