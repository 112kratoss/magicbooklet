import { postMediaStorageBucket, removePostMediaObjects } from '@/lib/post-media-storage';
import { logBackendWarning } from '@/lib/backend-logger';
import {
  publicCopyPathOf,
  removeQueuedPostMediaPublicCopies,
  syncPostMediaPublicCopies,
} from '@/lib/post-media-public-copies';
import type { SupabaseClient } from '@supabase/supabase-js';

import { runPagedQuery } from '@/lib/admin-paged-query';
import {
  CREATION_REMOVAL_HIDE_REASON,
  CREATION_RESTORE_AHEAD_REASON,
  CREATION_RESTORE_REASON,
  creationRemovalHideKey,
  creationRestoreKeyFor,
  idsInReads,
  loadCreationRemovalHides,
  pagedReadIsDone,
  type CreationRemovalHide,
} from '@/lib/creation-removal-post-hides';
import { listAgentPublishedPosts } from '@/lib/agent-tool-calls';
import {
  getCanonicalStoredMediaLocation,
  getUserOwnedStoredMediaLocation,
  parseCanonicalStorageObjectPath,
} from '@/lib/storage-ownership';

const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const DEFAULT_QUEUE_LIMIT = 50;
const MAX_QUEUE_LIMIT = 200;
const RESOLVED_POST_REPORT_STATUSES = ['reviewed', 'dismissed'];
const RESOLVED_SUBJECT_REPORT_STATUSES = ['resolved', 'dismissed'];
const SHOWCASE_MEDIA_BUCKET = 'showcase_media';
const GENERATED_MEDIA_BUCKETS = ['generated_images', 'generated_videos', 'generated_audio'];
const POST_MEDIA_PATH_COLUMNS = [
  'storage_path',
  'preview_storage_path',
  'rendition_storage_path',
  'teaser_storage_path',
  'display_storage_path',
  'thumb_storage_path',
] as const;

export type PostModerationQueueItem = {
  id: string;
  postId: string;
  bundleId: string | null;
  reporterUserId: string | null;
  reason: string;
  details: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  post: {
    id: string;
    userId: string;
    title: string | null;
    visibility: string;
    reviewStatus: string;
    reportCount: number;
    createdAt: string;
  } | null;
};

export type SubjectReportTargetType = 'user' | 'generation' | 'comment' | 'template';

export type SubjectModerationQueueItem = {
  id: string;
  reporterUserId: string | null;
  targetType: SubjectReportTargetType;
  reportedUserId: string | null;
  generationId: string | null;
  commentId: string | null;
  templateId: string | null;
  reason: string;
  details: string | null;
  sourceSurface: string;
  status: 'open' | 'reviewing';
  createdAt: string;
  updatedAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  comment: {
    id: string;
    postId: string;
    parentId: string | null;
    authorUserId: string | null;
    body: string;
    status: string;
    /**
     * When its author last reworded it, and how many earlier wordings
     * `post_comment_edits` keeps: the body above is the comment as it reads
     * now, which may not be the words that were reported.
     */
    editedAt: string | null;
    earlierVersions: number;
    /** The post's visibility and review status: the console links it only when it has a public page. */
    postVisibility: string | null;
    postReviewStatus: string | null;
  } | null;
  /** What an operator needs to judge a template: its creator-written words, its page and its state. */
  template: {
    id: string;
    name: string;
    slug: string | null;
    description: string | null;
    status: string;
    creatorUserId: string | null;
  } | null;
};

export type ModerationQueueSnapshot = {
  postReports: PostModerationQueueItem[];
  subjectReports: SubjectModerationQueueItem[];
};

/**
 * Where a queue listing's posts came from: `agent` keeps only reports of posts an agent published
 * through the MCP server (`agent_tool_calls`, `src/lib/agent-tool-calls.ts`).
 */
export type ModerationQueueSource = 'agent';

/**
 * What an agent's post was made from: one of the creator's creations here, files the agent
 * brought from elsewhere, or text alone.
 */
export type AgentPublishedPostSource = 'creation' | 'upload' | 'text';

/** What an agent's post carries beside itself: no resource, a free one, or one on sale. */
export type AgentPublishedPostResource = 'none' | 'free' | 'paid';

/** A post an agent published, with the post as the queue describes one; `post` is null once it is deleted. */
export type AgentPublishedPostItem = {
  postId: string;
  userId: string;
  /** The OAuth client the agent connected through (Claude Code, ChatGPT, …). */
  clientId: string;
  publishedAt: string;
  /**
   * `creation`, `upload` or `text`. Null for a deleted post that had no creation behind it: the
   * audit row names a creation or none, and only the post said whether it held media.
   */
  source: AgentPublishedPostSource | null;
  /** `none`, `free` or `paid`, as the post's resource stands; null once the post is deleted. */
  resource: AgentPublishedPostResource | null;
  post: PostModerationQueueItem['post'];
};

/** Post reports carry an explicit `resolution_action`; subject reports encode it in `status`. */
export type ResolvedPostReportItem = PostModerationQueueItem & {
  reviewedAt: string | null;
  reviewedBy: string | null;
  resolutionAction: string | null;
  resolutionNote: string | null;
};

export type ResolvedSubjectReportItem = Omit<SubjectModerationQueueItem, 'status'> & {
  status: 'resolved' | 'dismissed';
  resolutionNote: string | null;
};

export type ModerationHistorySnapshot = {
  postReports: ResolvedPostReportItem[];
  subjectReports: ResolvedSubjectReportItem[];
  /** Full resolved counts, so a page control knows whether a next page exists. */
  totals: {
    postReports: number;
    subjectReports: number;
  };
  /** Where each list actually landed; see `runPagedQuery`. */
  offsets: {
    postReports: number;
    subjectReports: number;
  };
};

export type PostReportResolution = {
  status: 'taken_down' | 'dismissed' | 'already_resolved';
  reportId: string;
  postId: string;
  reportStatus: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  resolutionAction?: string | null;
  postReviewStatus?: string;
  resolvedReportCount?: number;
  revokedMediaCount?: number;
  mediaRevocationVerified?: boolean;
  externalMediaRevocationRequired?: boolean;
  /**
   * After a take-down: the other posts on show that show one of this post's creations
   * (`listPostsShowingSameCreations`), for the operator to look at. Nothing is done to them.
   */
  postsShowingSameCreations?: string[];
};

export type PostModerationAction = 'hide' | 'take_down' | 'restore';

export type PostModerationActionResult = {
  status: 'applied' | 'already_applied' | 'not_found' | 'invalid' | 'not_restorable';
  actionId: string | null;
  postId: string;
  action: PostModerationAction | null;
  postReviewStatus: string | null;
  postReviewStatusBefore: string | null;
  mediaRevocationRequired: boolean;
  resolvedReportCount: number;
  affectedBundleCount: number;
  affectedAssetCount: number;
  error: string | null;
  revokedMediaCount?: number;
  mediaRevocationVerified?: boolean;
  externalMediaRevocationRequired?: boolean;
  /**
   * After a hide or a take-down: the other posts on show that show one of this post's creations
   * (`listPostsShowingSameCreations`). The same picture is still up there, for the operator to
   * look at; nothing is done to them.
   */
  postsShowingSameCreations?: string[];
  /**
   * After a restore of a creation's own post: that creation is still removed by moderation, so
   * the post shows a removed picture until the creation is restored or the post hidden again.
   */
  ownCreationRemoved?: true;
};

export type SubjectReportResolution = {
  status: 'resolved' | 'dismissed' | 'already_resolved';
  reportId: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  targetType: SubjectReportTargetType;
  commentId: string | null;
  commentStatus: string | null;
  commentRemoved: boolean;
  templateId: string | null;
  templateStatus: string | null;
  /** True only when this decision is what disabled the template. */
  templateDisabled: boolean;
  /**
   * When the take-down hold was set: a template moderation took down cannot be
   * published again, even one its creator had disabled before the decision.
   */
  templateModerationDisabledAt: string | null;
  resolvedReportCount?: number;
};

type PostReportRow = {
  id: string;
  post_id: string;
  bundle_id: string | null;
  reporter_user_id: string | null;
  reason: string;
  details: string | null;
  status: string;
  created_at: string;
  updated_at: string;
};

type PostRow = {
  id: string;
  user_id: string;
  title: string | null;
  visibility: string;
  review_status: string;
  report_count: number;
  created_at: string;
  /** `text` for a text post, `media` or `mixed` for one with media. */
  post_format?: string | null;
};

type PostModerationMediaRow = {
  id: string;
  user_id: string;
  generation_id: string | null;
  /** The creation whose delete unlinked the post; the database writes it. */
  deleted_generation_id: string | null;
  showcase_asset_path: string | null;
  output_url: string | null;
};

type PostMediaModerationRow = {
  storage_path: string | null;
  preview_storage_path: string | null;
  rendition_storage_path: string | null;
  display_storage_path?: string | null;
  teaser_storage_path: string | null;
  thumb_storage_path?: string | null;
  external_url: string | null;
};

type SubjectReportRow = {
  id: string;
  reporter_user_id: string | null;
  target_type: SubjectReportTargetType;
  reported_user_id: string | null;
  generation_id: string | null;
  comment_id: string | null;
  template_id: string | null;
  reason: string;
  details: string | null;
  source_surface: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  created_at: string;
  updated_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
};

type ResolvedPostReportRow = PostReportRow & {
  reviewed_at: string | null;
  reviewed_by: string | null;
  resolution_action: string | null;
  resolution_note: string | null;
};

type ResolvedSubjectReportRow = SubjectReportRow & {
  resolution_note: string | null;
};

type CommentModerationRow = {
  id: string;
  post_id: string;
  parent_comment_id: string | null;
  user_id: string | null;
  body: string;
  status: string;
  edited_at?: string | null;
  earlierVersions?: number;
  /**
   * PostgREST embeds the many-to-one post as an object; supabase-js, without
   * generated types, types it as an array, so both are read.
   */
  post?: CommentPostState | CommentPostState[] | null;
};

type CommentPostState = { visibility: string | null; review_status: string | null };

function commentPostState(post: CommentModerationRow['post']): CommentPostState | null {
  return (Array.isArray(post) ? post[0] : post) ?? null;
}

type TemplateModerationRow = {
  id: string;
  name: string;
  slug: string | null;
  description: string | null;
  status: string;
  creator_user_id: string | null;
};

const SUBJECT_REPORT_COLUMNS = 'id, reporter_user_id, target_type, reported_user_id, generation_id, comment_id, template_id, reason, details, source_surface, status, created_at, updated_at, reviewed_at, reviewed_by';

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function requireUuid(value: string, fieldName: string) {
  const normalized = value.trim();
  if (!UUID_PATTERN.test(normalized)) {
    throw new Error(`${fieldName} must be a UUID.`);
  }
  return normalized;
}

function normalizeLimit(value: number | undefined) {
  if (value === undefined) return DEFAULT_QUEUE_LIMIT;
  if (!Number.isInteger(value) || value < 1 || value > MAX_QUEUE_LIMIT) {
    throw new Error(`Queue limit must be an integer from 1 to ${MAX_QUEUE_LIMIT}.`);
  }
  return value;
}

function normalizeOffset(value: number | undefined) {
  if (value === undefined) return 0;
  if (!Number.isInteger(value) || value < 0) {
    throw new Error('Queue offset must be a non-negative integer.');
  }
  return value;
}

function databaseError(operation: string, error: unknown) {
  const candidate = asRecord(error);
  const message = typeof candidate.message === 'string' ? candidate.message : 'Unknown database error';
  return new Error(`${operation}: ${message}`);
}

export function normalizeShowcaseMediaPath(value: string | null | undefined) {
  if (!value || value !== value.trim()) return null;
  const storedLocation = getCanonicalStoredMediaLocation(value, {
    allowedBuckets: [SHOWCASE_MEDIA_BUCKET],
  });
  if (storedLocation) return storedLocation.filePath;
  return parseCanonicalStorageObjectPath(value);
}

// A creation's copy is filed under its generation: `showcase/`, or
// `private-posts/` for one marked NSFW (`createGenerationShowcaseDerivative`).
function isOwnedModerationMediaPath(path: string, postId: string, generationId: string | null) {
  return path.startsWith(`posts/${postId}/`)
    || path.startsWith(`private-posts/${postId}/`)
    || Boolean(generationId && (
      path.startsWith(`showcase/${generationId}/`) || path.startsWith(`private-posts/${generationId}/`)
    ));
}

export function getCanonicalOwnedModerationMediaPath(
  value: string | null | undefined,
  postId: string,
  generationId: string | null,
): string | null {
  const path = normalizeShowcaseMediaPath(value);
  return path && isOwnedModerationMediaPath(path, postId, generationId) ? path : null;
}

function isExternalHttpMediaUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:')
      && !url.pathname.includes('/storage/v1/object/');
  } catch {
    return false;
  }
}

/**
 * Whether a creation's maker is the post's owner, or a guest identity linked to
 * the post's owner. Publish files a creation made as a guest under the account
 * the guest was linked to, and the creation keeps the guest's id: the rule
 * `sync_generation_exposure_with_post` applies. Asked here rather than through
 * `isOwnOrLinkedAccountId`, as `account-identity` imports `server-only`, which
 * the moderation CLI (`scripts/ops/moderation-ops.ts`, tsx) cannot load.
 */
async function isOwnOrLinkedAccount(
  supabase: SupabaseClient,
  userId: string,
  accountUserId: string,
): Promise<boolean> {
  if (userId === accountUserId) return true;
  if (!UUID_PATTERN.test(userId)) return false;
  const { data, error } = await supabase
    .from('profiles')
    .select('id')
    .eq('id', userId)
    .eq('merged_into_user_id', accountUserId)
    .maybeSingle();
  if (error) {
    throw databaseError('Failed to verify taken-down generation ownership', error);
  }
  return Boolean(data);
}

/**
 * Whoever made a deleted creation, read off the folder its private original
 * sits in, when that is the post's owner or a guest linked to the post's
 * owner. Anyone else leaves the original to the scope check.
 */
export async function readDeletedGenerationOwnerId(
  supabase: SupabaseClient,
  post: Pick<PostModerationMediaRow, 'user_id' | 'output_url'>,
): Promise<string | null> {
  const original = post.output_url
    ? getCanonicalStoredMediaLocation(post.output_url, { allowedBuckets: GENERATED_MEDIA_BUCKETS })
    : null;
  const folderOwnerId = original?.filePath.split('/')[0];
  return folderOwnerId && await isOwnOrLinkedAccount(supabase, folderOwnerId, post.user_id)
    ? folderOwnerId
    : null;
}

/** The public media copies of a post still queued for removal (post-media-public-copies.ts). */
async function countQueuedPublicCopies(supabase: SupabaseClient, postId: string): Promise<number> {
  const { count, error } = await supabase
    .from('post_media_public_copy_queue')
    .select('public_path', { count: 'exact', head: true })
    .eq('post_id', postId);
  if (error) throw databaseError('Failed to read the post\'s queued public media copies', error);
  return count ?? 0;
}

export async function revokePostPublicMedia(
  supabase: SupabaseClient,
  postId: string,
): Promise<{
  revokedMediaCount: number;
  mediaRevocationVerified: true;
  externalMediaRevocationRequired: boolean;
}> {
  const [postResult, mediaResult] = await Promise.all([
    supabase
      .from('posts')
      .select('id, user_id, generation_id, deleted_generation_id, showcase_asset_path, output_url')
      .eq('id', postId)
      .maybeSingle(),
    supabase
      .from('post_media')
      .select('storage_path, preview_storage_path, rendition_storage_path, teaser_storage_path, display_storage_path, thumb_storage_path, external_url')
      .eq('post_id', postId),
  ]);

  if (postResult.error) {
    throw databaseError('Failed to load taken-down post media', postResult.error);
  }
  if (mediaResult.error) {
    throw databaseError('Failed to load taken-down post gallery media', mediaResult.error);
  }

  const post = postResult.data as PostModerationMediaRow | null;
  if (!post) {
    throw new Error('Taken-down post could not be loaded for media revocation.');
  }

  const mediaRows = (mediaResult.data ?? []) as PostMediaModerationRow[];
  // The feed rendition and teaser are separate public objects, not variants of
  // storage_path -- omitting them left a taken-down video still fetchable at
  // the exact URLs the feed had been serving.
  const mediaValues = mediaRows.flatMap((row) => POST_MEDIA_PATH_COLUMNS.map((column) => row[column]));

  let verifiedGenerationId: string | null = null;
  let generationOwnerId: string | null = null;
  if (post.generation_id) {
    const generationResult = await supabase
      .from('generations')
      .select('id, user_id')
      .eq('id', post.generation_id)
      .maybeSingle();
    if (generationResult.error) {
      throw databaseError('Failed to verify taken-down generation ownership', generationResult.error);
    }
    const ownerId = (generationResult.data as { user_id: string | null } | null)?.user_id ?? null;
    if (ownerId && await isOwnOrLinkedAccount(supabase, ownerId, post.user_id)) {
      verifiedGenerationId = post.generation_id;
      generationOwnerId = ownerId;
    }
  } else {
    // `posts.generation_id` is ON DELETE SET NULL, and deleting a creation
    // keeps the copy its post serves. The database recorded that creation on
    // the post when the delete unlinked it, and nothing else can write that.
    verifiedGenerationId = post.deleted_generation_id;
    // Asked even with no copy left: a post made private before its creation
    // was deleted names nothing but the original.
    generationOwnerId = await readDeletedGenerationOwnerId(supabase, post);
  }

  // A creation post's output_url is the creation's private original, in the
  // folder of whoever made it; its public copy is showcase_asset_path. The
  // original is not public media of the post, and stays the creator's.
  const outputUrl = generationOwnerId && post.output_url
    && getUserOwnedStoredMediaLocation(post.output_url, generationOwnerId, { allowedBuckets: GENERATED_MEDIA_BUCKETS })
    ? null
    : post.output_url;

  const rawStorageValues = [post.showcase_asset_path, outputUrl, ...mediaValues];
  const storagePaths = new Set<string>();
  let hasExternalReference = false;
  for (const rawValue of rawStorageValues) {
    if (!rawValue) continue;
    const path = normalizeShowcaseMediaPath(rawValue);
    if (!path) {
      if (isExternalHttpMediaUrl(rawValue)) {
        hasExternalReference = true;
        continue;
      }
      throw new Error('Refusing to revoke a non-canonical taken-down media path.');
    }
    if (!isOwnedModerationMediaPath(path, postId, verifiedGenerationId)) {
      throw new Error('Refusing to revoke a taken-down media path outside the reported post scope.');
    }
    storagePaths.add(path);
  }
  for (const row of mediaRows) {
    if (row.external_url?.trim()) hasExternalReference = true;
  }
  const canonicalStoragePaths = [...storagePaths];
  // The public copy of each of the post's own private objects (post-media-public-copies.ts):
  // the take-down cleared their records in its own transaction; the objects go here with the
  // rest, verified, whether or not a copy was ever made. Not counted: the count is the post's
  // own media.
  const publicCopyPaths = canonicalStoragePaths
    .map((path) => publicCopyPathOf(postId, path))
    .filter((path): path is string => path !== null);
  const removedPaths = [...canonicalStoragePaths, ...publicCopyPaths];

  if (removedPaths.length > 0) {
    const removal = await removePostMediaObjects(supabase, removedPaths);
    if (removal.error) {
      throw databaseError('Failed to revoke taken-down public media', removal.error);
    }

    const verification = await Promise.all(
      removedPaths.map((path) => supabase.storage.from(postMediaStorageBucket(path)).exists(path)),
    );
    if (verification.some((result) => result.data === true)) {
      throw new Error('Taken-down public media still exists after Storage revocation.');
    }
  }
  // Their queue rows: each object is already gone, so this only settles them.
  await removeQueuedPostMediaPublicCopies(supabase, { postId });

  return {
    revokedMediaCount: canonicalStoragePaths.length,
    mediaRevocationVerified: true,
    externalMediaRevocationRequired: hasExternalReference,
  };
}

/**
 * Reported posts and comments are hydrated in a second round trip rather than a
 * PostgREST embed: neither report table declares a foreign key PostgREST can
 * traverse to `posts` or `post_comments`. The open queue and the resolved
 * history need the same hydration, so it lives here once.
 */
async function hydrateReportedPosts(
  supabase: SupabaseClient,
  rows: Array<{ post_id: string }>,
): Promise<Map<string, PostRow>> {
  const postIds = [...new Set(rows.map((row) => row.post_id))];
  if (postIds.length === 0) return new Map();

  const result = await supabase
    .from('posts')
    .select('id, user_id, title, visibility, review_status, report_count, created_at, post_format')
    .in('id', postIds);
  if (result.error) {
    throw databaseError('Failed to hydrate reported posts', result.error);
  }
  return new Map(((result.data ?? []) as PostRow[]).map((row) => [row.id, row]));
}

/**
 * Whether each post carries a resource and on what terms, in one read for the page: the access
 * mode of its bundle's row and nothing the bundle holds. A resource its creator removed while
 * people held it stays as a retired row and is no longer the post's; a post with no row has none.
 */
async function readPostResourceAccess(
  supabase: SupabaseClient,
  postIds: string[],
): Promise<Map<string, AgentPublishedPostResource>> {
  if (postIds.length === 0) return new Map();
  const result = await supabase
    .from('post_resource_bundles')
    .select('post_id, access_mode, retired_at')
    .in('post_id', postIds);
  if (result.error) {
    throw databaseError('Failed to read the resources of agent-published posts', result.error);
  }
  const access = new Map<string, AgentPublishedPostResource>();
  for (const row of (result.data ?? []) as Array<{ post_id: string; access_mode: string | null; retired_at: string | null }>) {
    if (!row.retired_at && (row.access_mode === 'free' || row.access_mode === 'paid')) access.set(row.post_id, row.access_mode);
  }
  return access;
}

async function hydrateReportedComments(
  supabase: SupabaseClient,
  rows: Array<{ comment_id: string | null }>,
): Promise<Map<string, CommentModerationRow>> {
  const commentIds = [...new Set(rows
    .map((row) => row.comment_id)
    .filter((id): id is string => Boolean(id)))];
  if (commentIds.length === 0) return new Map();

  const result = await supabase
    .from('post_comments')
    .select('id, post_id, parent_comment_id, user_id, body, status, edited_at, post:posts!post_comments_post_id_fkey(visibility, review_status)')
    .in('id', commentIds);
  if (result.error) {
    throw databaseError('Failed to hydrate reported comments', result.error);
  }
  const comments = (result.data ?? []) as unknown as CommentModerationRow[];

  // An author can reword a reported comment. The queue shows it as it reads
  // now, so it also has to say that earlier words exist, or the evidence in
  // post_comment_edits is never looked for.
  const editedIds = comments.filter((row) => row.edited_at).map((row) => row.id);
  const earlierVersions = new Map<string, number>();
  if (editedIds.length > 0) {
    const edits = await supabase
      .from('post_comment_edits')
      .select('comment_id')
      .in('comment_id', editedIds);
    if (edits.error) {
      throw databaseError('Failed to count the earlier versions of reported comments', edits.error);
    }
    for (const row of (edits.data ?? []) as Array<{ comment_id: string }>) {
      earlierVersions.set(row.comment_id, (earlierVersions.get(row.comment_id) ?? 0) + 1);
    }
  }

  return new Map(comments.map((row) => [row.id, { ...row, earlierVersions: earlierVersions.get(row.id) ?? 0 }]));
}

async function hydrateReportedTemplates(
  supabase: SupabaseClient,
  rows: Array<{ template_id?: string | null }>,
): Promise<Map<string, TemplateModerationRow>> {
  const templateIds = [...new Set(rows
    .map((row) => row.template_id)
    .filter((id): id is string => Boolean(id)))];
  if (templateIds.length === 0) return new Map();

  const result = await supabase
    .from('templates')
    .select('id, name, slug, description, status, creator_user_id')
    .in('id', templateIds);
  if (result.error) {
    throw databaseError('Failed to hydrate reported templates', result.error);
  }
  return new Map(((result.data ?? []) as TemplateModerationRow[]).map((row) => [row.id, row]));
}

function toPostReportItem(
  row: PostReportRow,
  postsById: Map<string, PostRow>,
): PostModerationQueueItem {
  const post = postsById.get(row.post_id) ?? null;
  return {
    id: row.id,
    postId: row.post_id,
    bundleId: row.bundle_id,
    reporterUserId: row.reporter_user_id,
    reason: row.reason,
    details: row.details,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    post: toQueuePost(post),
  };
}

/**
 * `status` is returned as the raw column value because the row type spans every
 * lifecycle state; each caller narrows it to the states its own query selected.
 */
function toSubjectReportItem(
  row: SubjectReportRow,
  commentsById: Map<string, CommentModerationRow>,
  templatesById: Map<string, TemplateModerationRow>,
) {
  const comment = row.comment_id ? commentsById.get(row.comment_id) ?? null : null;
  const templateId = row.template_id ?? null;
  const template = templateId ? templatesById.get(templateId) ?? null : null;
  return {
    id: row.id,
    reporterUserId: row.reporter_user_id,
    targetType: row.target_type,
    reportedUserId: row.reported_user_id,
    generationId: row.generation_id,
    commentId: row.comment_id,
    templateId,
    reason: row.reason,
    details: row.details,
    sourceSurface: row.source_surface,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by,
    comment: comment
      ? {
          id: comment.id,
          postId: comment.post_id,
          parentId: comment.parent_comment_id,
          authorUserId: comment.user_id,
          body: comment.body,
          status: comment.status,
          editedAt: comment.edited_at ?? null,
          earlierVersions: comment.earlierVersions ?? 0,
          postVisibility: commentPostState(comment.post)?.visibility ?? null,
          postReviewStatus: commentPostState(comment.post)?.review_status ?? null,
        }
      : null,
    template: template
      ? {
          id: template.id,
          name: template.name,
          slug: template.slug,
          description: template.description,
          status: template.status,
          creatorUserId: template.creator_user_id,
        }
      : null,
  };
}

function toQueuePost(post: PostRow | null | undefined): PostModerationQueueItem['post'] {
  return post
    ? {
        id: post.id,
        userId: post.user_id,
        title: post.title,
        visibility: post.visibility,
        reviewStatus: post.review_status,
        reportCount: post.report_count,
        createdAt: post.created_at,
      }
    : null;
}

/**
 * The posts agents published through the MCP server, newest first, each with the post as it
 * stands (null once deleted), so an operator can review what agents put on the feed whether or
 * not anyone reported it. The MCP server's `publish_post` records each publication in
 * `agent_tool_calls`; this joins that record to `posts`.
 */
export async function listAgentPublishedPostsForModeration(
  supabase: SupabaseClient,
  options: { limit?: number } = {},
): Promise<AgentPublishedPostItem[]> {
  const limit = normalizeLimit(options.limit);
  let published: Awaited<ReturnType<typeof listAgentPublishedPosts>>;
  try {
    published = await listAgentPublishedPosts(supabase, { limit });
  } catch (error) {
    throw databaseError('Failed to list agent-published posts', error);
  }
  const postsById = await hydrateReportedPosts(supabase, published.map((item) => ({ post_id: item.postId })));
  // Only posts that still exist are asked about: a deleted post's resource went with it.
  const resourceByPostId = await readPostResourceAccess(supabase, [...postsById.keys()]);
  return published.map((item) => {
    const post = postsById.get(item.postId);
    // A creation's post is named by its audit row. Any other is uploads or text, which the post's
    // own format says, so it is unknown once the post is gone.
    const source: AgentPublishedPostSource | null = item.generationId
      ? 'creation'
      : post
        ? (post.post_format === 'text' ? 'text' : 'upload')
        : null;
    return {
      postId: item.postId,
      userId: item.userId,
      clientId: item.clientId,
      publishedAt: item.publishedAt,
      source,
      resource: post ? resourceByPostId.get(item.postId) ?? 'none' : null,
      post: toQueuePost(post),
    };
  });
}

export async function listOpenModerationReports(
  supabase: SupabaseClient,
  options: { limit?: number; source?: ModerationQueueSource } = {},
): Promise<ModerationQueueSnapshot> {
  const limit = normalizeLimit(options.limit);

  // `source: 'agent'` narrows the queue to reports of posts agents published. Subject reports
  // (users, generations, comments, templates) are not posts, so the filter leaves them out.
  let agentPostIds: string[] | null = null;
  if (options.source === 'agent') {
    try {
      agentPostIds = (await listAgentPublishedPosts(supabase, { limit: MAX_QUEUE_LIMIT })).map((item) => item.postId);
    } catch (error) {
      throw databaseError('Failed to list agent-published posts', error);
    }
    if (agentPostIds.length === 0) return { postReports: [], subjectReports: [] };
  }

  let postReportQuery = supabase
    .from('post_reports')
    .select('id, post_id, bundle_id, reporter_user_id, reason, details, status, created_at, updated_at')
    .eq('status', 'open');
  if (agentPostIds) postReportQuery = postReportQuery.in('post_id', agentPostIds);

  const [postReportResult, subjectReportResult] = await Promise.all([
    postReportQuery
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(limit),
    agentPostIds
      ? Promise.resolve({ data: [], error: null })
      : supabase
        .from('moderation_reports')
        .select(SUBJECT_REPORT_COLUMNS)
        .in('status', ['open', 'reviewing'])
        .order('created_at', { ascending: true })
        .order('id', { ascending: true })
        .limit(limit),
  ]);

  if (postReportResult.error) {
    throw databaseError('Failed to list open post reports', postReportResult.error);
  }
  if (subjectReportResult.error) {
    throw databaseError('Failed to list open subject reports', subjectReportResult.error);
  }

  const postReportRows = (postReportResult.data ?? []) as PostReportRow[];
  const subjectReportRows = (subjectReportResult.data ?? []) as SubjectReportRow[];
  const [postsById, commentsById, templatesById] = await Promise.all([
    hydrateReportedPosts(supabase, postReportRows),
    hydrateReportedComments(supabase, subjectReportRows),
    hydrateReportedTemplates(supabase, subjectReportRows),
  ]);

  return {
    postReports: postReportRows.map((row) => toPostReportItem(row, postsById)),
    subjectReports: subjectReportRows.map((row) => ({
      ...toSubjectReportItem(row, commentsById, templatesById),
      status: row.status as 'open' | 'reviewing',
    })),
  };
}
/**
 * The decided half of the queue.
 *
 * `listOpenModerationReports` shows only what still needs a decision, which
 * left every resolved report — and the rationale its reviewer wrote — with no
 * reader anywhere in the product. An appeal can only be answered from that
 * note, and a second operator can only audit a call by reading it, so the
 * history is a first-class read model rather than a debugging convenience.
 *
 * The two families are paged independently: they are separate tables with
 * separate volumes, and interleaving them would make "page 2" mean a different
 * cut of each.
 */
export async function listResolvedModerationReports(
  supabase: SupabaseClient,
  options: { limit?: number; postOffset?: number; subjectOffset?: number } = {},
): Promise<ModerationHistorySnapshot> {
  const limit = normalizeLimit(options.limit);
  const postOffset = normalizeOffset(options.postOffset);
  const subjectOffset = normalizeOffset(options.subjectOffset);

  const [postReportPage, subjectReportPage] = await Promise.all([
    runPagedQuery<ResolvedPostReportRow>(
      (from, to) => supabase
        .from('post_reports')
        .select(
          'id, post_id, bundle_id, reporter_user_id, reason, details, status, created_at, updated_at, reviewed_at, reviewed_by, resolution_action, resolution_note',
          { count: 'exact' },
        )
        .in('status', RESOLVED_POST_REPORT_STATUSES)
        // Reports resolved before the audit columns existed have a null
        // `reviewed_at`; they sort last rather than jumping to the top.
        .order('reviewed_at', { ascending: false, nullsFirst: false })
        .order('id', { ascending: false })
        .range(from, to),
      { offset: postOffset, pageSize: limit },
    ),
    runPagedQuery<ResolvedSubjectReportRow>(
      (from, to) => supabase
        .from('moderation_reports')
        .select(`${SUBJECT_REPORT_COLUMNS}, resolution_note`, { count: 'exact' })
        .in('status', RESOLVED_SUBJECT_REPORT_STATUSES)
        .order('reviewed_at', { ascending: false, nullsFirst: false })
        .order('id', { ascending: false })
        .range(from, to),
      { offset: subjectOffset, pageSize: limit },
    ),
  ]);

  const postReportRows = postReportPage.rows;
  const subjectReportRows = subjectReportPage.rows;
  const [postsById, commentsById, templatesById] = await Promise.all([
    hydrateReportedPosts(supabase, postReportRows),
    hydrateReportedComments(supabase, subjectReportRows),
    hydrateReportedTemplates(supabase, subjectReportRows),
  ]);

  return {
    postReports: postReportRows.map((row) => ({
      ...toPostReportItem(row, postsById),
      reviewedAt: row.reviewed_at,
      reviewedBy: row.reviewed_by,
      resolutionAction: row.resolution_action,
      resolutionNote: row.resolution_note,
    })),
    subjectReports: subjectReportRows.map((row) => ({
      ...toSubjectReportItem(row, commentsById, templatesById),
      status: row.status as 'resolved' | 'dismissed',
      resolutionNote: row.resolution_note,
    })),
    totals: {
      postReports: postReportPage.total,
      subjectReports: subjectReportPage.total,
    },
    offsets: {
      postReports: postReportPage.offset,
      subjectReports: subjectReportPage.offset,
    },
  };
}


export async function resolvePostReport(
  supabase: SupabaseClient,
  options: {
    reportId: string;
    reviewerId: string;
    action: 'take_down' | 'dismiss';
    resolutionNote?: string | null;
  },
): Promise<PostReportResolution> {
  const reportId = requireUuid(options.reportId, 'Report id');
  const reviewerId = requireUuid(options.reviewerId, 'Reviewer id');
  const resolutionNote = options.resolutionNote?.trim() || null;
  if (resolutionNote && resolutionNote.length > 1000) {
    throw new Error('Resolution note must be 1000 characters or fewer.');
  }

  const { data, error } = await supabase.rpc('resolve_post_report_for_ops', {
    p_report_id: reportId,
    p_reviewer_id: reviewerId,
    p_action: options.action,
    p_resolution_note: resolutionNote,
  });
  if (error) {
    throw databaseError('Failed to resolve post report', error);
  }

  const result = asRecord(data);
  const status = result.status;
  if (status !== 'taken_down' && status !== 'dismissed' && status !== 'already_resolved') {
    throw new Error('Post report resolver returned an invalid response.');
  }

  const resolution: PostReportResolution = {
    status,
    reportId: String(result.report_id ?? reportId),
    postId: String(result.post_id ?? ''),
    reportStatus: String(result.report_status ?? ''),
    reviewedAt: typeof result.reviewed_at === 'string' ? result.reviewed_at : null,
    reviewedBy: typeof result.reviewed_by === 'string' ? result.reviewed_by : null,
    resolutionAction: typeof result.resolution_action === 'string' ? result.resolution_action : null,
    postReviewStatus: typeof result.post_review_status === 'string' ? result.post_review_status : undefined,
    resolvedReportCount: typeof result.resolved_report_count === 'number'
      ? result.resolved_report_count
      : undefined,
  };

  const requiresMediaRevocation = options.action === 'take_down'
    && (
      status === 'taken_down'
      || (status === 'already_resolved' && resolution.resolutionAction === 'take_down')
    );
  if (!requiresMediaRevocation) {
    return resolution;
  }

  const mediaRevocation = await revokePostPublicMedia(supabase, resolution.postId);
  // As a hide or a take-down made without a report names them (third review of PR 1156, finding
  // 4): the usual way a post comes down is a report, and its answer named none.
  const postsShowingSameCreations = await otherPostsShowingSameCreations(supabase, resolution.postId);
  return {
    ...resolution,
    ...mediaRevocation,
    ...(postsShowingSameCreations.length > 0 ? { postsShowingSameCreations } : {}),
  };
}

export async function resolveSubjectReport(
  supabase: SupabaseClient,
  options: {
    reportId: string;
    reviewerId: string;
    action: 'resolve' | 'dismiss';
    /**
     * Mandatory. A status change alone cannot answer an appeal, so the resolver
     * refuses a decision that leaves no rationale behind.
     */
    resolutionNote: string;
  },
): Promise<SubjectReportResolution> {
  const reportId = requireUuid(options.reportId, 'Report id');
  const reviewerId = requireUuid(options.reviewerId, 'Reviewer id');
  const resolutionNote = options.resolutionNote?.trim() ?? '';
  if (resolutionNote.length < 3 || resolutionNote.length > 1000) {
    throw new Error('A resolution note of 3 to 1000 characters is required.');
  }

  const { data, error } = await supabase.rpc('resolve_subject_report_for_ops', {
    p_report_id: reportId,
    p_reviewer_id: reviewerId,
    p_action: options.action,
    p_resolution_note: resolutionNote,
  });
  if (error) {
    throw databaseError('Failed to resolve subject report', error);
  }

  const result = asRecord(data);
  const status = result.status;
  if (status !== 'resolved' && status !== 'dismissed' && status !== 'already_resolved') {
    throw new Error('Subject report resolver returned an invalid response.');
  }

  const targetType = result.target_type;
  if (
    targetType !== 'user'
    && targetType !== 'generation'
    && targetType !== 'comment'
    && targetType !== 'template'
  ) {
    throw new Error('Subject report resolver returned an invalid target type.');
  }

  return {
    status,
    reportId: String(result.report_id ?? reportId),
    reviewedAt: typeof result.reviewed_at === 'string' ? result.reviewed_at : null,
    reviewedBy: typeof result.reviewed_by === 'string' ? result.reviewed_by : null,
    targetType,
    commentId: typeof result.comment_id === 'string' ? result.comment_id : null,
    commentStatus: typeof result.comment_status === 'string' ? result.comment_status : null,
    commentRemoved: result.comment_removed === true,
    templateId: typeof result.template_id === 'string' ? result.template_id : null,
    templateStatus: typeof result.template_status === 'string' ? result.template_status : null,
    templateDisabled: result.template_disabled === true,
    templateModerationDisabledAt: typeof result.template_moderation_disabled_at === 'string'
      ? result.template_moderation_disabled_at
      : null,
    resolvedReportCount: typeof result.resolved_report_count === 'number'
      ? result.resolved_report_count
      : undefined,
  };
}


/**
 * Moderate a post that nobody reported.
 *
 * `resolvePostReport` can only reach a post through a `post_reports` row, which
 * left an operator who spots violating content themselves — or who receives a
 * DMCA demand by email — with no lever at all.
 *
 * `take_down` reuses the same verified Storage revocation as the report path,
 * so a proactive removal is exactly as thorough as a reported one. `hide` runs
 * everything except that revocation, which is what makes it reversible.
 */
export async function applyPostModerationAction(
  supabase: SupabaseClient,
  options: {
    postId: string;
    reviewerId: string;
    action: PostModerationAction;
    /** Mandatory: the audit row is the only durable record of why. */
    reason: string;
    /** Supplied by the caller so a double-submitted form cannot double-apply. */
    idempotencyKey: string;
  },
  /**
   * `creationBeingRestored`: a restore made as part of restoring that creation, whose own post has
   * to come back before the creation can (`restorePostsHiddenForCreation`). It is not what keeps
   * this post down; any other removed creation the post holds still is.
   */
  guards: { creationBeingRestored?: string } = {},
): Promise<PostModerationActionResult> {
  const postId = requireUuid(options.postId, 'Post id');
  const reviewerId = requireUuid(options.reviewerId, 'Reviewer id');
  const reason = options.reason?.trim() ?? '';
  if (reason.length < 3 || reason.length > 1000) {
    throw new Error('A reason of 3 to 1000 characters is required.');
  }
  const idempotencyKey = options.idempotencyKey?.trim() ?? '';
  if (!idempotencyKey) {
    throw new Error('An idempotency key is required.');
  }

  let restoresBesideRemovedCreation = false;
  if (options.action === 'restore') {
    const standing = await restoreRefusalForRemovedCreation(supabase, postId, guards.creationBeingRestored ?? null);
    if (standing.refusal) {
      return {
        status: 'not_restorable',
        actionId: null,
        postId,
        action: null,
        postReviewStatus: null,
        postReviewStatusBefore: null,
        mediaRevocationRequired: false,
        resolvedReportCount: 0,
        affectedBundleCount: 0,
        affectedAssetCount: 0,
        error: standing.refusal,
      };
    }
    restoresBesideRemovedCreation = standing.ownCreationRemoved;
  }

  const { data, error } = await supabase.rpc('apply_admin_post_moderation', {
    p_post_id: postId,
    p_reviewer_id: reviewerId,
    p_action: options.action,
    p_reason: reason,
    p_idempotency_key: idempotencyKey,
  });
  if (error) {
    throw databaseError('Failed to apply post moderation action', error);
  }

  const row = asRecord(data);
  const status = row.status;
  if (
    status !== 'applied'
    && status !== 'already_applied'
    && status !== 'not_found'
    && status !== 'invalid'
    && status !== 'not_restorable'
  ) {
    throw new Error('Post moderation resolver returned an invalid response.');
  }

  const rowAction = row.action;
  const result: PostModerationActionResult = {
    status,
    actionId: typeof row.action_id === 'string' ? row.action_id : null,
    postId: typeof row.post_id === 'string' ? row.post_id : postId,
    action: rowAction === 'hide' || rowAction === 'take_down' || rowAction === 'restore'
      ? rowAction
      : null,
    postReviewStatus: typeof row.post_review_status === 'string' ? row.post_review_status : null,
    postReviewStatusBefore: typeof row.post_review_status_before === 'string'
      ? row.post_review_status_before
      : null,
    mediaRevocationRequired: row.media_revocation_required === true,
    resolvedReportCount: typeof row.resolved_report_count === 'number' ? row.resolved_report_count : 0,
    affectedBundleCount: typeof row.affected_bundle_count === 'number' ? row.affected_bundle_count : 0,
    affectedAssetCount: typeof row.affected_asset_count === 'number' ? row.affected_asset_count : 0,
    error: typeof row.error === 'string' ? row.error : null,
    ...(restoresBesideRemovedCreation && (status === 'applied' || status === 'already_applied') ? { ownCreationRemoved: true as const } : {}),
  };

  // A replayed take-down re-sweeps Storage rather than trusting the first
  // attempt, matching `resolvePostReport`: the RPC committing does not prove
  // the revocation that follows it ever finished.
  const requiresMediaRevocation = result.mediaRevocationRequired
    && (result.status === 'applied' || result.status === 'already_applied');
  if (!requiresMediaRevocation) {
    if (result.status === 'applied' || result.status === 'already_applied') {
      // A hide keeps the post's private media for its owner and buyers, but
      // its public copies were queued by the hide itself and go now. A
      // restore puts them back for a post anyone may read again.
      if (result.action === 'restore') {
        // Speed only: the restore stands either way, and its media is served
        // through /api/media until a later save or the backfill copies it.
        await syncPostMediaPublicCopies(supabase, result.postId).catch((copyError: unknown) => {
          logBackendWarning('failed_to_copy_public_post_media', { error: copyError });
        });
      } else {
        await removeQueuedPostMediaPublicCopies(supabase, { postId: result.postId });
        // Every row the post still has, not only those this call put off: a
        // row rescheduled by an earlier attempt, or held while a copy begun
        // minutes ago may still land, is media that may yet be public.
        if (await countQueuedPublicCopies(supabase, result.postId) > 0) {
          throw new Error('Public copies of the hidden post\'s media are still queued for removal; the revocation job removes them within the hour.');
        }
      }
    }
    return withPostsShowingSameCreations(supabase, result);
  }

  return withPostsShowingSameCreations(supabase, { ...result, ...await revokePostPublicMedia(supabase, result.postId) });
}

/**
 * A hide or a take-down that stands, with the other posts on show that show the same creations.
 */
async function withPostsShowingSameCreations(
  supabase: SupabaseClient,
  result: PostModerationActionResult,
): Promise<PostModerationActionResult> {
  const stands = (result.status === 'applied' || result.status === 'already_applied')
    && (result.action === 'hide' || result.action === 'take_down');
  if (!stands) return result;
  const postsShowingSameCreations = await otherPostsShowingSameCreations(supabase, result.postId);
  return postsShowingSameCreations.length > 0 ? { ...result, postsShowingSameCreations } : result;
}

/**
 * `listPostsShowingSameCreations` for an action that is done either way. Advisory: a list that
 * cannot be read is left out and logged, never the action's failure.
 */
async function otherPostsShowingSameCreations(supabase: SupabaseClient, postId: string): Promise<string[]> {
  try {
    return await listPostsShowingSameCreations(supabase, postId);
  } catch (error) {
    logBackendWarning('failed_to_list_posts_showing_same_creations', { error, postId });
    return [];
  }
}

/**
 * A post that is on show to someone: public or shared by link, not archived, and not already
 * taken down. The posts a removal hides first, and the ones worth naming to an operator.
 */
type ShownPostRow = { id: string; visibility: string | null; archived_at: string | null; review_status: string | null };

function isOnShow(post: ShownPostRow): boolean {
  return !post.archived_at
    && post.review_status === 'visible'
    && (post.visibility === 'public' || post.visibility === 'unlisted');
}

/** Rows asked for in one read of a list that may be long: under the Data API's own cap of 1,000. */
const HOLDING_ROWS_PER_READ = 1000;

/**
 * The posts of several creations that hold any of these creations (`post_media.generation_id`),
 * read to the end: a creation may be in more posts than one answer carries, and a post left
 * unread here is a post a removal leaves up.
 */
async function postIdsHoldingCreations(supabase: SupabaseClient, generationIds: readonly string[]): Promise<string[]> {
  const postIds = new Set<string>();
  for (const ids of idsInReads([...new Set(generationIds)])) {
    for (let from = 0; ;) {
      const { data, error, count } = await supabase
        .from('post_media')
        .select('post_id', { count: 'exact' })
        .in('generation_id', ids)
        .order('id', { ascending: true })
        .range(from, from + HOLDING_ROWS_PER_READ - 1);
      if (error) {
        // A database from before the column holds no such post.
        if (error.code === '42703') return [];
        throw databaseError('Failed to read the posts that hold a creation', error);
      }
      const rows = (data ?? []) as Array<{ post_id: string | null }>;
      for (const row of rows) if (row.post_id) postIds.add(row.post_id);
      from += rows.length;
      if (pagedReadIsDone(rows.length, from, count, HOLDING_ROWS_PER_READ)) break;
    }
  }
  return [...postIds];
}

/** These posts as stored now, read in lists short enough for one request each. */
async function readPostsById<Row extends { id: string }>(
  supabase: SupabaseClient,
  postIds: readonly string[],
  columns: string,
  failure: string,
): Promise<Row[]> {
  const posts: Row[] = [];
  for (const ids of idsInReads([...new Set(postIds)])) {
    const { data, error } = await supabase.from('posts').select(columns).in('id', ids);
    if (error) throw databaseError(failure, error);
    posts.push(...((data ?? []) as unknown as Row[]));
  }
  return posts;
}

/** Every post that holds a creation: its own post (`posts.generation_id`) and each post of several. */
async function postIdsOfCreation(supabase: SupabaseClient, generationId: string): Promise<string[]> {
  const { data: ownPosts, error: ownPostsError } = await supabase.from('posts').select('id').eq('generation_id', generationId);
  if (ownPostsError) throw databaseError('Failed to read the removed creation\'s own post', ownPostsError);
  return [...new Set([
    ...((ownPosts ?? []) as Array<{ id: string }>).map((post) => post.id),
    ...await postIdsHoldingCreations(supabase, [generationId]),
  ])];
}

/**
 * A removal that stands whose posts are not all hidden. The removal is not undone and the posts
 * it did hide stay hidden; the same removal sent again takes up the ones that are left.
 * `stillUp` is how many this try could not hide, or null where the posts could not even be read.
 */
export class RemovedCreationPostsStillUpError extends Error {
  readonly stillUp: number | null;
  /**
   * False where the caller cannot say the creation is removed: a restore whose answer was lost,
   * followed by a pass that could not read the creation either (sixth review, minor note 8). The
   * restore may have gone through, and the operator is not told that the creation is removed.
   */
  readonly creationKnownRemoved: boolean;

  constructor(stillUp: number | null, cause: string, creationKnownRemoved = true) {
    super(
      stillUp === null
        ? `The posts that hold the removed creation could not be gone over; send the removal again.${cause}`
        : `${stillUp} post${stillUp === 1 ? ' that holds' : 's that hold'} the removed creation could not be hidden; send the removal again.${cause}`,
    );
    this.name = 'RemovedCreationPostsStillUpError';
    this.stillUp = stillUp;
    this.creationKnownRemoved = creationKnownRemoved;
  }
}

/** What a removal's pass over the posts that hold the creation did. */
export type RemovedCreationPostSweep = {
  /** Whether the creation stands removed. One that does not has no post to hide. */
  creationRemoved: boolean;
  /** The posts this call hid: each read again after its hide, and listed only if it reads hidden. */
  hiddenPostIds: string[];
};

/**
 * Hides every post that holds a creation an operator removed: the creation's own post and each
 * post of several creations (multi-creation posts; second review of PR 1156, finding 1, and the
 * third review, findings 1, 2, 5, 8 and 10).
 *
 * A removal marks the creation (`apply_admin_generation_moderation`) and nothing else. No read of
 * a post asks its creations' state: the creation's own post kept showing it, and a post of several
 * shows its own copy of the file while its free recipe holds the exact prompt. So each of those
 * posts is hidden by the post's own moderation action: its public copies go and its audit row
 * says why.
 *
 * Whatever the post's state, since being hidden is what every public read asks of a post. One that
 * is private, archived or flagged today would otherwise be shown later: by an edit that read its
 * creations before the removal and wrote after it, or once its creator deleted the removed
 * creation, which leaves the post its copy of the file with no creation to ask about. A post
 * already down is left as it is.
 *
 * Every post is tried, the ones on show first, and each is read again afterwards: a hide stands
 * once the post reads hidden, including one whose queued public copies the revocation job has yet
 * to finish. If any post still reads otherwise this throws, having hidden the rest, and the same
 * removal sent again takes up the posts that are left. Keyed by the removal and the post's last
 * moderation action (`creationRemovalHideKey`).
 */
export async function hidePostsShowingRemovedCreation(
  supabase: SupabaseClient,
  options: { generationId: string; reviewerId: string; reason: string },
  applyAction: typeof applyPostModerationAction = applyPostModerationAction,
): Promise<RemovedCreationPostSweep> {
  const generationId = requireUuid(options.generationId, 'Generation id');
  const { data: creation, error: creationError } = await supabase
    .from('generations')
    .select('moderation_removed_at')
    .eq('id', generationId)
    .maybeSingle();
  if (creationError) throw databaseError('Failed to read the removed creation', creationError);
  const removedAt = (creation as { moderation_removed_at: string | null } | null)?.moderation_removed_at ?? null;
  if (!removedAt) return { creationRemoved: false, hiddenPostIds: [] };

  type HeldPostRow = ShownPostRow & { reviewed_at: string | null };
  const held = await readPostsById<HeldPostRow>(
    supabase,
    await postIdsOfCreation(supabase, generationId),
    'id, visibility, archived_at, review_status, reviewed_at',
    'Failed to read the posts that hold a removed creation',
  );
  const toHide = held
    .filter((post) => post.review_status !== 'hidden')
    .sort((left, right) => Number(isOnShow(right)) - Number(isOnShow(left)));
  if (toHide.length === 0) return { creationRemoved: true, hiddenPostIds: [] };

  const reason = `${CREATION_REMOVAL_HIDE_REASON} ${options.reason.trim()}`.slice(0, 1000);
  const failures: Array<{ postId: string; error: unknown }> = [];
  for (const post of toHide) {
    try {
      await applyAction(supabase, {
        postId: post.id,
        reviewerId: options.reviewerId,
        action: 'hide',
        reason,
        idempotencyKey: creationRemovalHideKey({ generationId, removedAt, postId: post.id, reviewedAt: post.reviewed_at }),
      });
    } catch (error) {
      // The next post is not this one's to hold up; what became of this one is read below.
      failures.push({ postId: post.id, error });
    }
  }

  // The answer of a hide is not what the post reads: one that threw may have committed first, and
  // a key spent earlier answers `already_applied` for a post that is up again.
  const after = await readPostsById<{ id: string; review_status: string | null }>(
    supabase,
    toHide.map((post) => post.id),
    'id, review_status',
    'Failed to read the posts a removal hid',
  );
  const nowHidden = new Set(after.filter((post) => post.review_status === 'hidden').map((post) => post.id));
  // A post deleted meanwhile is gone, which is no post left up.
  const stillUp = after.filter((post) => post.review_status !== 'hidden').map((post) => post.id);
  for (const failure of failures) {
    logBackendWarning('removed_creation_post_hide_failed', {
      error: failure.error,
      generationId,
      postId: failure.postId,
      hidden: nowHidden.has(failure.postId),
    });
  }
  if (stillUp.length > 0) {
    const firstError = failures.find((failure) => stillUp.includes(failure.postId))?.error;
    const cause = firstError instanceof Error ? ` ${firstError.message}` : '';
    throw new RemovedCreationPostsStillUpError(stillUp.length, cause);
  }
  return { creationRemoved: true, hiddenPostIds: toHide.map((post) => post.id).filter((postId) => nowHidden.has(postId)) };
}

/** What a restore's pass over the posts hidden for the creation did. */
export type RestoredCreationPostSweep = {
  /** The posts this call brought back: each read again afterwards, and listed only if it is no longer hidden. */
  restoredPostIds: string[];
  /** Every post that holds the creation and still reads hidden, whatever took it down. */
  stillHiddenPostIds: string[];
  /** The ones among them this call tried to bring back and could not. */
  notBroughtBackPostIds: string[];
  /**
   * The creation reads removed, so nothing was brought back (the pass after a restore), or it was
   * and its own post came back ahead of its restore (`ownPostOnly`).
   */
  creationRemoved: boolean;
};

/**
 * Brings back the posts that were hidden for a creation's removal, when that removal is undone
 * (third review of PR 1156, finding 4, and what its fix turned up on a real database; fourth
 * review, findings 1 and 2).
 *
 * The posts in question hold the creation, read hidden, and are down for a removal's hide and
 * nothing else (`loadCreationRemovalHides`). Each is restored by the post's own moderation action,
 * which puts back what its hides moved, writes its own audit row and refuses a post that has to
 * stay down: one that holds another creation still removed (`restoreRefusalForRemovedCreation`).
 *
 * It brings nothing back while the creation reads removed. That is asked here, of the creation as
 * it stands, and not of the answer its restore gave: the database answers a key it has seen with
 * `already_applied` whatever that key first did, so a restore sent with a removal's key, or
 * replayed after the creation was removed again, would otherwise have put the posts back on show
 * beside a removed creation.
 *
 * `ownPostOnly` is the one exception, and the half that has to run before the creation's restore:
 * the database refuses to make a creation public again while its own post is hidden
 * (`prevent_hidden_generation_republish`), and a post is not restored while its creation is
 * removed. Its caller hides the post again unless the creation then reads restored.
 *
 * Nothing here throws for one post: a post it could not bring back is listed as still hidden.
 */
export async function restorePostsHiddenForCreation(
  supabase: SupabaseClient,
  options: { generationId: string; reviewerId: string; reason: string; ownPostOnly?: boolean },
  applyAction: typeof applyPostModerationAction = applyPostModerationAction,
): Promise<RestoredCreationPostSweep> {
  const generationId = requireUuid(options.generationId, 'Generation id');
  const ownPostOnly = options.ownPostOnly === true;
  const { data: creation, error: creationError } = await supabase
    .from('generations')
    .select('moderation_removed_at')
    .eq('id', generationId)
    .maybeSingle();
  if (creationError) throw databaseError('Failed to read the creation being restored', creationError);
  const creationRemoved = Boolean((creation as { moderation_removed_at: string | null } | null)?.moderation_removed_at);
  // Ahead of the restore there is something to undo only while the creation is removed; after it,
  // only once it no longer is.
  if (creationRemoved !== ownPostOnly) return { restoredPostIds: [], stillHiddenPostIds: [], notBroughtBackPostIds: [], creationRemoved };

  let postIds: string[];
  if (ownPostOnly) {
    const { data, error } = await supabase.from('posts').select('id').eq('generation_id', generationId);
    if (error) throw databaseError('Failed to read the restored creation\'s own post', error);
    postIds = ((data ?? []) as Array<{ id: string }>).map((post) => post.id);
  } else {
    postIds = await postIdsOfCreation(supabase, generationId);
  }
  const readHidden = async (ids: readonly string[], failure: string) => (
    await readPostsById<{ id: string; review_status: string | null }>(supabase, ids, 'id, review_status', failure)
  ).filter((post) => post.review_status === 'hidden').map((post) => post.id);

  const hidden = await readHidden(postIds, 'Failed to read the posts that hold a restored creation');
  if (hidden.length === 0) return { restoredPostIds: [], stillHiddenPostIds: [], notBroughtBackPostIds: [], creationRemoved };
  let hides: Map<string, CreationRemovalHide>;
  try {
    hides = await loadCreationRemovalHides(supabase, hidden);
  } catch (error) {
    throw databaseError('Failed to read why the posts were hidden', error);
  }
  const toRestore = hidden.filter((postId) => hides.has(postId));

  const reason = `${ownPostOnly ? CREATION_RESTORE_AHEAD_REASON : CREATION_RESTORE_REASON} ${options.reason.trim()}`.slice(0, 1000);
  for (const postId of toRestore) {
    try {
      await applyAction(supabase, {
        postId,
        reviewerId: options.reviewerId,
        action: 'restore',
        reason,
        idempotencyKey: creationRestoreKeyFor(hides.get(postId)!.hideKey),
      }, ownPostOnly ? { creationBeingRestored: generationId } : {});
    } catch (error) {
      logBackendWarning('restored_creation_post_restore_failed', { error, generationId, postId });
    }
  }

  // Every post that was down, not only the ones tried: one taken down by hand is still down too,
  // and the operator who restores the creation is told of it. A post its creator deleted during
  // the pass is neither back nor still hidden.
  const after = toRestore.length > 0
    ? await readPostsById<{ id: string; review_status: string | null }>(supabase, hidden, 'id, review_status', 'Failed to read the posts a restore brought back')
    : hidden.map((id) => ({ id, review_status: 'hidden' }));
  const stillHidden = new Set(after.filter((post) => post.review_status === 'hidden').map((post) => post.id));
  const present = new Set(after.map((post) => post.id));
  return {
    restoredPostIds: toRestore.filter((postId) => present.has(postId) && !stillHidden.has(postId)),
    stillHiddenPostIds: hidden.filter((postId) => stillHidden.has(postId)),
    notBroughtBackPostIds: toRestore.filter((postId) => stillHidden.has(postId)),
    creationRemoved,
  };
}

/** Why a hidden post may not be restored, and what its restore would show. */
type PostRestoreStanding = {
  /** Set where the restore is refused. */
  refusal: string | null;
  /** The post is a creation's own, and that creation is removed: allowed, and said to the operator. */
  ownCreationRemoved: boolean;
};

const RESTORE_THE_CREATION = 'this post shows a creation removed by moderation; restore the creation, which brings its posts back with it';

/**
 * Whether a hidden post may come back, for the creations it holds (third review of PR 1156,
 * finding 5; fourth review, findings 2 and 4; fifth review, findings 1 and 4). Refused where:
 *
 * - it is down for a removal (`loadCreationRemovalHides`) and that creation is still removed: the
 *   creation's restore brings the post back, so restoring it alone would only show the removed
 *   picture;
 * - it is a post of several and names another creation that is removed.
 *
 * Both are asked of creations that exist, and that is enough: a creation an operator removed is
 * not deleted while a post holds its copy (`generation-delete-service.ts`), so a post never loses
 * its link to a removed creation. A hide whose creation is gone was therefore made for a removal
 * that was undone before the creation was deleted, and holds nothing down. (Reading a missing
 * creation as "removed, then deleted" kept such a post down for good, with a refusal that was
 * not true.)
 *
 * Not refused: a creation's own post that an operator hid by hand, while that creation is removed.
 * The database does not make a creation public again while its own post is hidden, so this post
 * has to be able to come back first; its restore says that the creation is still removed.
 * `creationBeingRestored` leaves out the creation whose restore is under way.
 */
async function restoreRefusalForRemovedCreation(
  supabase: SupabaseClient,
  postId: string,
  creationBeingRestored: string | null,
): Promise<PostRestoreStanding> {
  const allowed: PostRestoreStanding = { refusal: null, ownCreationRemoved: false };
  const { data: post, error: postError } = await supabase.from('posts').select('generation_id').eq('id', postId).maybeSingle();
  if (postError) throw databaseError('Failed to read the post', postError);
  if (!post) return allowed;
  const ownCreation = (post as { generation_id: string | null }).generation_id;

  let removalHide: CreationRemovalHide | null;
  try {
    removalHide = (await loadCreationRemovalHides(supabase, [postId])).get(postId) ?? null;
  } catch (error) {
    throw databaseError('Failed to read why the post was hidden', error);
  }
  const named = new Set<string>();
  if (ownCreation) {
    named.add(ownCreation);
  } else {
    const { data: heldRows, error: heldError } = await supabase.from('post_media').select('generation_id').eq('post_id', postId);
    if (heldError && heldError.code !== '42703') throw databaseError('Failed to read the post\'s creations', heldError);
    for (const row of (heldRows ?? []) as Array<{ generation_id: string | null }>) {
      if (row.generation_id) named.add(row.generation_id);
    }
  }
  const asked = [...new Set([...named, ...(removalHide ? [removalHide.generationId] : [])])];
  if (asked.length === 0) return allowed;
  const { data: creations, error: creationsError } = await supabase
    .from('generations')
    .select('id, moderation_removed_at')
    .in('id', asked);
  if (creationsError) throw databaseError('Failed to read the post\'s creations', creationsError);
  const removedAtOf = new Map(
    ((creations ?? []) as Array<{ id: string; moderation_removed_at: string | null }>).map((creation) => [creation.id, creation.moderation_removed_at]),
  );
  const isRemoved = (id: string) => id !== creationBeingRestored && Boolean(removedAtOf.get(id));

  if (removalHide && isRemoved(removalHide.generationId)) return { refusal: RESTORE_THE_CREATION, ownCreationRemoved: false };
  if (!ownCreation && [...named].some(isRemoved)) return { refusal: RESTORE_THE_CREATION, ownCreationRemoved: false };
  return { refusal: null, ownCreationRemoved: Boolean(ownCreation) && isRemoved(ownCreation as string) };
}

/**
 * The other posts on show that show a creation this post shows: for a creation's own post, the
 * posts of several that hold it; for a post of several, each creation's own post and the other
 * posts that hold one. What an operator who hides or takes down a post is told, since the same
 * picture is still up there: hiding marks the post, not the creation, and is not carried over by
 * itself (a post may be taken down for its words alone).
 */
export async function listPostsShowingSameCreations(supabase: SupabaseClient, postId: string): Promise<string[]> {
  const id = requireUuid(postId, 'Post id');
  const { data: post, error: postError } = await supabase.from('posts').select('generation_id').eq('id', id).maybeSingle();
  if (postError) throw databaseError('Failed to read the post', postError);
  const ownCreation = (post as { generation_id: string | null } | null)?.generation_id ?? null;

  let creationIds: string[] = ownCreation ? [ownCreation] : [];
  if (!ownCreation) {
    const { data: held, error: heldError } = await supabase.from('post_media').select('generation_id').eq('post_id', id);
    if (heldError) {
      if (heldError.code === '42703') return [];
      throw databaseError('Failed to read the post\'s creations', heldError);
    }
    creationIds = [...new Set(((held ?? []) as Array<{ generation_id: string | null }>).flatMap((row) => (row.generation_id ? [row.generation_id] : [])))];
  }
  if (creationIds.length === 0) return [];

  const holding = await postIdsHoldingCreations(supabase, creationIds);
  const { data: ownPosts, error: ownPostsError } = await supabase
    .from('posts')
    .select('id, visibility, archived_at, review_status')
    .in('generation_id', creationIds);
  if (ownPostsError) throw databaseError('Failed to read the creations\' own posts', ownPostsError);
  const holdingPosts = await readPostsById<ShownPostRow>(
    supabase,
    holding,
    'id, visibility, archived_at, review_status',
    'Failed to read the posts that hold the creations',
  );

  const shown = [...((ownPosts ?? []) as ShownPostRow[]), ...holdingPosts]
    .filter((other) => other.id !== id && isOnShow(other))
    .map((other) => other.id);
  return [...new Set(shown)];
}
