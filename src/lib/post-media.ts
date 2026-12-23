import { postMediaReadUrl } from '@/lib/post-media-storage';
import { servedPostMediaPathUrl } from '@/lib/post-media-public-copies';
import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { buildVisualMediaDescriptor, type VisualMediaDescriptor } from '@/lib/media-descriptor';
import type { PostMediaRenditionStatus } from '@/lib/post-media-rendition';
import { resolvePostVideoFeedStreamUrl } from '@/lib/post-video-limits';
import { defaultPostMediaKey, normalizePostMediaKey } from '@/lib/post-media-key';
import { getPostMediaKind, resolvePostMediaUrl, type PostMediaRow as LegacyPostMediaRow } from '@/lib/posts-server';
import type { ShowcaseMediaKind, ShowcasePostFormat, ShowcaseItemCategory } from '@/lib/showcase';
import { logBackendWarning } from '@/lib/backend-logger';
import { attachPostMediaCreations } from '@/lib/post-media-creations';
import type { PostMediaCreation } from '../../ugc-mobile/lib/multi-creation-post-policy/multi-creation-post-policy';
import { PROJECT_MAX_SHOTS, type ProjectRole, type ProjectSummary } from '../../ugc-mobile/lib/post-project-policy/post-project-policy';


export const MAX_POST_MEDIA_ITEMS = 5;
/** A project's rows: its shots and the final cut before them (`post-project-policy`). */
export const MAX_PROJECT_MEDIA_ITEMS = PROJECT_MAX_SHOTS + 1;

export interface PostMediaSummary {
  id: string;
  mediaKey: string;
  url: string;
  /**
   * A 1440px WebP for full-screen viewing, between the 720px preview and the
   * source. Null when one was not worth storing, and readers fall back to
   * `url` — the original remains the download and zoom target either way.
   */
  displayUrl: string | null;
  renditionUrl: string | null;
  renditionStatus: PostMediaRenditionStatus;
  teaserUrl: string | null;
  /** Server-computed feed-stream decision; null means poster-only in the feed. */
  feedStreamUrl: string | null;
  previewUrl: string | null;
  previewThumbhash: string | null;
  previewStatus: 'pending' | 'processing' | 'ready' | 'failed';
  previewCacheKey: string;
  gridReady: boolean;
  preview: VisualMediaDescriptor;
  /**
   * Present only when the media's only source is known to be gone. `url` still
   * names the dead address for the record; clients must render an explicit
   * unavailable state instead of loading or retrying it.
   */
  sourceUnavailableAt?: string;
  mediaKind: ShowcaseMediaKind;
  contentType: string | null;
  originalName: string | null;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  sortOrder: number;
  /**
   * On a multi-creation post, the creation this item is: its model, the
   * settings its creator chose and what it cost (`post-media-creations.ts`).
   * Absent on every other item.
   */
  creation?: PostMediaCreation;
  /**
   * On the cover of a project, what a list says of it. A read that does not ask for whole projects
   * answers its cover alone (`loadPostMediaItemsMap`).
   */
  project?: ProjectSummary;
  /** On a project read whole: what this item is to it, and the title its creator gave a shot. */
  projectRole?: ProjectRole;
  shotTitle?: string;
  /** On a shot whose creation was deleted: the project keeps the file. One only put away says nothing. */
  creationDeleted?: true;
}

export interface PostMediaPersistInput {
  mediaKey: string;
  storagePath: string | null;
  previewStoragePath?: string | null;
  previewThumbhash?: string | null;
  previewStatus?: 'pending' | 'processing' | 'ready' | 'failed';
  previewAttemptCount?: number;
  previewError?: string | null;
  previewGeneratedAt?: string | null;
  displayStoragePath?: string | null;
  renditionStoragePath?: string | null;
  renditionStatus?: PostMediaRenditionStatus;
  renditionAttemptCount?: number;
  renditionError?: string | null;
  renditionGeneratedAt?: string | null;
  renditionBytes?: number | null;
  teaserStoragePath?: string | null;
  teaserBytes?: number | null;
  teaserGeneratedAt?: string | null;
  teaserError?: string | null;
  externalUrl?: string | null;
  mediaKind: ShowcaseMediaKind;
  contentType: string | null;
  originalName: string | null;
  width?: number | null;
  height?: number | null;
  durationSeconds?: number | null;
  sortOrder: number;
  /**
   * The creation this row was copied from, on a multi-creation post
   * (`multi-creation-post-service.ts`). Left out for every other row, so the
   * insert names the column only where one is set.
   */
  generationId?: string | null;
}

interface PostMediaDbRow {
  id: string;
  post_id: string;
  media_key?: string | null;
  storage_path: string | null;
  preview_storage_path?: string | null;
  preview_thumbhash?: string | null;
  preview_status?: 'pending' | 'processing' | 'ready' | 'failed';
  display_storage_path?: string | null;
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
  /** Set when the media's only source is known to be gone; see the 20260908061500 migration. */
  source_unavailable_at?: string | null;
  /**
   * Recorded public copies of this row's private objects (`post-media-public-copies.ts`).
   * The database clears them in the same write that stops the post being readable by anyone.
   */
  public_copy_paths?: string[] | null;
  external_url: string | null;
  media_kind: ShowcaseMediaKind;
  content_type: string | null;
  original_name: string | null;
  width: number | null;
  height: number | null;
  duration_seconds: number | null;
  sort_order: number;
  project_role?: ProjectRole | null;
  shot_title?: string | null;
  posts?: { user_id: string | null } | Array<{ user_id: string | null }> | null;
}

type SupabaseSchemaError = {
  code?: string;
  message?: string;
};

function isMissingPostMediaPreviewColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const { code, message = '' } = error as SupabaseSchemaError;
  return (code === '42703' || code === 'PGRST204') && /preview_(storage_path|thumbhash|status|attempt_count|error|generated_at)/.test(message);
}

function isMissingPostMediaKeyColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const { code, message = '' } = error as SupabaseSchemaError;
  return (code === '42703' || code === 'PGRST204') && /media_key/.test(message);
}

/**
 * Lets the app boot against a database that has not taken the rendition
 * migration yet — the same degradation the preview columns already rely on.
 */
function isMissingPostMediaRenditionColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const { code, message = '' } = error as SupabaseSchemaError;
  return (code === '42703' || code === 'PGRST204')
    && /rendition_(storage_path|status|attempt_count|error|generated_at|bytes)/.test(message);
}

function isMissingPostMediaSourceColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const { code, message = '' } = error as SupabaseSchemaError;
  return (code === '42703' || code === 'PGRST204') && /source_unavailable_at/.test(message);
}

function isMissingPostMediaDisplayColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const { code, message = '' } = error as SupabaseSchemaError;
  return (code === '42703' || code === 'PGRST204') && /display_storage_path/.test(message);
}

function isMissingPostMediaTeaserColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const { code, message = '' } = error as SupabaseSchemaError;
  return (code === '42703' || code === 'PGRST204')
    && /teaser_(storage_path|bytes|generated_at|error)/.test(message);
}

function isMissingPostMediaPublicCopyColumnError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const { code, message = '' } = error as SupabaseSchemaError;
  return (code === '42703' || code === 'PGRST204') && /public_copy_paths/.test(message);
}

function isMissingPostMediaProjectColumnError(error: unknown): boolean {
  const normalized = error as SupabaseSchemaError | null;
  const message = normalized?.message ?? '';
  return normalized?.code === '42703' && (message.includes('project_role') || message.includes('shot_title'));
}

export function isMissingPostMediaSchemaError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }

  const { code, message = '' } = error as SupabaseSchemaError;
  return (
    (code === 'PGRST205' && message.includes('public.post_media')) ||
    (code === '42P01' && message.includes('post_media')) ||
    message.includes("Could not find the table 'public.post_media'")
  );
}

export function getMediaKindFromContentType(contentType: string | null | undefined): ShowcaseMediaKind | null {
  if (contentType?.startsWith('image/')) {
    return 'image';
  }

  if (contentType?.startsWith('video/')) {
    return 'video';
  }

  return null;
}

/**
 * The URL a reader is handed for one of a row's stored paths: its recorded
 * public copy, straight from the storage CDN, when the row has one; else the
 * authorized `/api/media` route for a private path, or the public URL.
 */
function readPostMediaDbRowPath(supabase: SupabaseClient, row: PostMediaDbRow, path: string): string {
  return servedPostMediaPathUrl({
    client: supabase,
    postId: row.post_id,
    path,
    recordedCopies: row.public_copy_paths,
    fallback: (stored) => postMediaReadUrl(supabase, stored),
  });
}

async function resolvePostMediaDbRowUrl(
  supabase: SupabaseClient,
  row: PostMediaDbRow
): Promise<string | null> {
  if (row.storage_path) {
    return readPostMediaDbRowPath(supabase, row, row.storage_path);
  }

  if (!row.external_url) {
    return null;
  }

  const relatedPost = Array.isArray(row.posts) ? row.posts[0] : row.posts;

  return resolvePostMediaUrl(supabase, {
    showcase_asset_path: null,
    output_url: row.external_url,
    user_id: relatedPost?.user_id ?? null,
  });
}

async function resolvePostMediaDbRows(
  supabase: SupabaseClient,
  rows: PostMediaDbRow[]
): Promise<PostMediaSummary[]> {
  const resolved = await Promise.all(
    rows
      .slice()
      .sort((left, right) => left.sort_order - right.sort_order)
      .map(async (row) => {
        const url = await resolvePostMediaDbRowUrl(supabase, row);
        if (!url) {
          return null;
        }

        const previewUrl = row.preview_storage_path
          ? readPostMediaDbRowPath(supabase, row, row.preview_storage_path)
          : null;
        // Null whenever no display rendition was worth storing; every reader
        // falls back to `url`, which is what it used before this existed.
        const displayUrl = row.display_storage_path
          ? readPostMediaDbRowPath(supabase, row, row.display_storage_path)
          : null;
        // A source known to be gone can never earn a preview: report it failed
        // so no grid waits on it, and carry the marker so clients say why.
        const sourceUnavailableAt = row.source_unavailable_at ?? null;
        const previewStatus = sourceUnavailableAt
          ? 'failed'
          : row.preview_status ?? (previewUrl ? 'ready' : 'pending');
        // Only a 'ready' row is served: a path left behind by a half-finished
        // attempt must never reach the feed.
        const renditionUrl = row.rendition_storage_path && row.rendition_status === 'ready'
          ? readPostMediaDbRowPath(supabase, row, row.rendition_storage_path)
          : null;
        const renditionStatus: PostMediaRenditionStatus = row.rendition_status
          ?? (row.media_kind === 'video' ? 'pending' : 'skipped');
        // Path presence is the teaser's ready signal: the worker records it
        // only after the content-hashed object uploaded.
        const teaserUrl = row.teaser_storage_path
          ? readPostMediaDbRowPath(supabase, row, row.teaser_storage_path)
          : null;
        const feedStreamUrl = row.media_kind === 'video'
          ? resolvePostVideoFeedStreamUrl({
            url,
            renditionUrl,
            teaserUrl,
            renditionStatus,
            durationSeconds: row.duration_seconds,
            contentType: row.content_type,
          })
          : null;
        const preview = buildVisualMediaDescriptor({
          id: row.id,
          kind: row.media_kind,
          url,
          storageKey: row.storage_path ?? row.external_url ?? row.id,
          renditionUrl,
          teaserUrl,
          feedStreamUrl,
          previewUrl,
          previewStorageKey: row.preview_storage_path ?? null,
          previewThumbhash: row.preview_thumbhash ?? null,
          previewStatus,
          expiresAt: null,
          width: row.width,
          height: row.height,
          durationSeconds: row.duration_seconds,
        });
        return {
          id: row.id,
          mediaKey: normalizePostMediaKey(row.media_key) ?? defaultPostMediaKey(row.sort_order),
          url,
          displayUrl,
          renditionUrl,
          renditionStatus,
          teaserUrl,
          feedStreamUrl,
          previewUrl,
          previewThumbhash: row.preview_thumbhash ?? null,
          previewStatus,
          previewCacheKey: row.preview_storage_path ?? row.storage_path ?? row.external_url ?? row.id,
          gridReady: preview.gridReady,
          preview,
          mediaKind: row.media_kind,
          contentType: row.content_type,
          originalName: row.original_name,
          width: row.width,
          height: row.height,
          durationSeconds: row.duration_seconds,
          sortOrder: row.sort_order,
          ...(sourceUnavailableAt ? { sourceUnavailableAt } : {}),
          ...(row.project_role ? { projectRole: row.project_role } : {}),
          ...(row.shot_title ? { shotTitle: row.shot_title } : {}),
        } satisfies PostMediaSummary;
      })
  );

  return resolved.filter((item): item is PostMediaSummary => item !== null);
}

/**
 * The media of posts, by post. A project answers its cover alone, saying how many shots stand
 * behind it (`project`): a list shows one picture of it, and 50 shots a card would be addressed,
 * signed and sent for nothing. `wholeProjects` reads them all, for the post page and the editor.
 */
export async function loadPostMediaItemsMap(
  supabase: SupabaseClient,
  postIds: string[],
  { wholeProjects = false }: { wholeProjects?: boolean } = {},
): Promise<Map<string, PostMediaSummary[]>> {
  const uniquePostIds = Array.from(new Set(postIds.filter(Boolean)));
  if (uniquePostIds.length === 0) {
    return new Map();
  }

  // Widest column set first, then shed one migration's worth of columns per
  // retry so the app keeps serving against an older database.
  const BASE_COLUMNS = 'id, post_id, storage_path, external_url, media_kind, content_type, original_name, width, height, duration_seconds, sort_order, posts!inner(user_id)';
  const PREVIEW_COLUMNS = 'preview_storage_path, preview_thumbhash, preview_status, preview_attempt_count, preview_error, preview_generated_at';
  const RENDITION_COLUMNS = 'rendition_storage_path, rendition_status, rendition_attempt_count, rendition_error, rendition_generated_at, rendition_bytes';
  const TEASER_COLUMNS = 'teaser_storage_path, teaser_bytes, teaser_generated_at, teaser_error';
  const SOURCE_COLUMNS = 'source_unavailable_at';
  const DISPLAY_COLUMNS = 'display_storage_path';
  const PUBLIC_COPY_COLUMNS = 'public_copy_paths';
  const PROJECT_COLUMNS = 'project_role, shot_title';

  const selectPostMedia = (columns: string) => {
    const read = supabase
      .from('post_media')
      .select(columns)
      .in('post_id', uniquePostIds);
    // Only a project has a row past the fifth place, and a list draws none of those.
    return (wholeProjects ? read : read.lt('sort_order', MAX_POST_MEDIA_ITEMS))
      .order('sort_order', { ascending: true });
  };

  const fullResult = await selectPostMedia(`${BASE_COLUMNS}, media_key, ${PREVIEW_COLUMNS}, ${RENDITION_COLUMNS}, ${TEASER_COLUMNS}, ${SOURCE_COLUMNS}, ${DISPLAY_COLUMNS}, ${PUBLIC_COPY_COLUMNS}, ${PROJECT_COLUMNS}`);
  let data = fullResult.data as PostMediaDbRow[] | null;
  let error = fullResult.error;

  // Before the projects migration no post is one.
  if (isMissingPostMediaProjectColumnError(error)) {
    const withoutProjects = await selectPostMedia(`${BASE_COLUMNS}, media_key, ${PREVIEW_COLUMNS}, ${RENDITION_COLUMNS}, ${TEASER_COLUMNS}, ${SOURCE_COLUMNS}, ${DISPLAY_COLUMNS}, ${PUBLIC_COPY_COLUMNS}`);
    data = withoutProjects.data as PostMediaDbRow[] | null;
    error = withoutProjects.error;
  }

  // Before the public copies migration every read takes the authorized route.
  if (isMissingPostMediaPublicCopyColumnError(error)) {
    const withoutPublicCopies = await selectPostMedia(`${BASE_COLUMNS}, media_key, ${PREVIEW_COLUMNS}, ${RENDITION_COLUMNS}, ${TEASER_COLUMNS}, ${SOURCE_COLUMNS}, ${DISPLAY_COLUMNS}`);
    data = withoutPublicCopies.data as PostMediaDbRow[] | null;
    error = withoutPublicCopies.error;
  }

  if (isMissingPostMediaDisplayColumnError(error)) {
    const withoutDisplay = await selectPostMedia(`${BASE_COLUMNS}, media_key, ${PREVIEW_COLUMNS}, ${RENDITION_COLUMNS}, ${TEASER_COLUMNS}, ${SOURCE_COLUMNS}`);
    data = withoutDisplay.data as PostMediaDbRow[] | null;
    error = withoutDisplay.error;
  }

  if (isMissingPostMediaSourceColumnError(error)) {
    const withoutSource = await selectPostMedia(`${BASE_COLUMNS}, media_key, ${PREVIEW_COLUMNS}, ${RENDITION_COLUMNS}, ${TEASER_COLUMNS}`);
    data = withoutSource.data as PostMediaDbRow[] | null;
    error = withoutSource.error;
  }

  if (isMissingPostMediaTeaserColumnError(error)) {
    const withoutTeaser = await selectPostMedia(`${BASE_COLUMNS}, media_key, ${PREVIEW_COLUMNS}, ${RENDITION_COLUMNS}`);
    data = withoutTeaser.data as PostMediaDbRow[] | null;
    error = withoutTeaser.error;
  }

  if (isMissingPostMediaRenditionColumnError(error)) {
    const withoutRendition = await selectPostMedia(`${BASE_COLUMNS}, media_key, ${PREVIEW_COLUMNS}`);
    data = withoutRendition.data as PostMediaDbRow[] | null;
    error = withoutRendition.error;
  }

  if (isMissingPostMediaKeyColumnError(error)) {
    const keylessPreviewResult = await selectPostMedia(`${BASE_COLUMNS}, ${PREVIEW_COLUMNS}`);
    data = keylessPreviewResult.data as PostMediaDbRow[] | null;
    error = keylessPreviewResult.error;
  }

  if (isMissingPostMediaPreviewColumnError(error)) {
    const legacyResult = await selectPostMedia(BASE_COLUMNS);
    data = legacyResult.data as PostMediaDbRow[] | null;
    error = legacyResult.error;
  }

  if (error) {
    if (isMissingPostMediaSchemaError(error)) {
      return new Map();
    }

    throw error;
  }

  const rowsByPostId = new Map<string, PostMediaDbRow[]>();
  for (const row of data ?? []) {
    const list = rowsByPostId.get(row.post_id) ?? [];
    list.push(row);
    rowsByPostId.set(row.post_id, list);
  }

  const projectIds = [...rowsByPostId].filter(([, rows]) => rows.some((row) => row.project_role)).map(([postId]) => postId);
  const shotCounts = wholeProjects ? null : await countProjectShots(supabase, projectIds);
  const result = new Map<string, PostMediaSummary[]>();
  await Promise.all(
    Array.from(rowsByPostId.entries()).map(async ([postId, rows]) => {
      const isProject = projectIds.includes(postId);
      const shown = isProject && !wholeProjects ? rows.filter((row) => row.sort_order === 0) : rows;
      const items = await resolvePostMediaDbRows(supabase, shown);
      if (isProject && items[0]) {
        const shotCount = shotCounts?.get(postId) ?? rows.filter((row) => row.project_role === 'shot').length;
        items[0].project = { shotCount, hasFinalCut: rows.some((row) => row.project_role === 'final_cut') };
      }
      result.set(postId, items);
    })
  );

  // A multi-creation post's items name their creations (`post-media-creations.ts`).
  await attachPostMediaCreations(supabase, result, { wholeProjects });

  return result;
}

/**
 * A project read whole, as its page and its editor answer it: `mediaItems` is its cover alone, as
 * every list has it, and the shots stand beside it. Any other post's media comes back as it is.
 */
export function splitProjectMedia(items: PostMediaSummary[]): {
  mediaItems: PostMediaSummary[];
  projectShots?: PostMediaSummary[];
} {
  if (!items[0]?.project) return { mediaItems: items };
  return { mediaItems: items.slice(0, 1), projectShots: items.filter((item) => item.projectRole === 'shot') };
}

/**
 * How many shots each project holds. One small read, only on a page that shows a project, of rows
 * the read above left unread. Without an answer a project counts the shots that read saw.
 */
async function countProjectShots(supabase: SupabaseClient, projectIds: string[]): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  for (let from = 0; from < projectIds.length; from += PROJECTS_PER_COUNT) {
    const { data, error } = await supabase
      .from('post_media')
      .select('post_id')
      .in('post_id', projectIds.slice(from, from + PROJECTS_PER_COUNT))
      .eq('project_role', 'shot');
    if (error) {
      logBackendWarning('failed_to_count_project_shots', { error });
      return counts;
    }
    for (const row of (data ?? []) as Array<{ post_id: string }>) {
      counts.set(row.post_id, (counts.get(row.post_id) ?? 0) + 1);
    }
  }
  return counts;
}

/** The Data API answers 1,000 rows at most, and a project holds 50 shots. */
const PROJECTS_PER_COUNT = 20;

export async function buildLegacyPostMediaItems(params: {
  supabase: SupabaseClient;
  postId: string;
  row: LegacyPostMediaRow & {
    category: ShowcaseItemCategory;
    post_format: ShowcasePostFormat;
  };
}): Promise<PostMediaSummary[]> {
  const mediaKind = getPostMediaKind(params.row.category, params.row.post_format);
  const url = await resolvePostMediaUrl(params.supabase, params.row);
  if (!mediaKind || !url) {
    return [];
  }

  const preview = buildVisualMediaDescriptor({
    id: `${params.postId}:cover`,
    kind: mediaKind,
    url,
    storageKey: params.row.showcase_asset_path ?? params.row.output_url ?? `${params.postId}:cover`,
    renditionUrl: null,
    teaserUrl: null,
    feedStreamUrl: null,
    previewUrl: null,
    previewStorageKey: null,
    previewThumbhash: null,
    previewStatus: 'pending',
    expiresAt: null,
    width: null,
    height: null,
    durationSeconds: null,
  });
  return [{
    id: `${params.postId}:cover`,
    mediaKey: defaultPostMediaKey(0),
    url,
    // Legacy covers predate post_media, so there is no display rendition either.
    displayUrl: null,
    // Legacy cover rows predate post_media, so there is no rendition to point at.
    renditionUrl: null,
    // 'skipped' here is a placeholder, not a genuine not-smaller verdict, so
    // the feed-stream policy's skipped⇒source rule must not see it: these
    // covers stay poster-only in the feed (bitrate unknown).
    renditionStatus: 'skipped',
    teaserUrl: null,
    feedStreamUrl: null,
    previewUrl: null,
    previewThumbhash: null,
    previewStatus: 'pending',
    previewCacheKey: params.row.showcase_asset_path ?? params.row.output_url ?? `${params.postId}:cover`,
    gridReady: false,
    preview,
    mediaKind,
    contentType: null,
    originalName: null,
    width: null,
    height: null,
    durationSeconds: null,
    sortOrder: 0,
  }];
}

export async function insertPostMediaItems(params: {
  supabase: SupabaseClient;
  postId: string;
  mediaItems: PostMediaPersistInput[];
}): Promise<void> {
  if (params.mediaItems.length === 0) {
    return;
  }

  const rows = params.mediaItems.map((item) => ({
      post_id: params.postId,
      media_key: normalizePostMediaKey(item.mediaKey) ?? defaultPostMediaKey(item.sortOrder),
      storage_path: item.storagePath,
      preview_storage_path: item.previewStoragePath ?? null,
      preview_thumbhash: item.previewThumbhash ?? null,
      preview_status: item.previewStatus ?? (item.previewStoragePath ? 'ready' : 'pending'),
      preview_attempt_count: item.previewAttemptCount ?? (item.previewStoragePath ? 1 : 0),
      preview_error: item.previewError ?? null,
      preview_generated_at: item.previewGeneratedAt ?? (item.previewStoragePath ? new Date().toISOString() : null),
      display_storage_path: item.displayStoragePath ?? null,
      rendition_storage_path: item.renditionStoragePath ?? null,
      rendition_status: item.renditionStatus
        ?? (item.mediaKind === 'video' ? 'pending' : 'skipped'),
      rendition_attempt_count: item.renditionAttemptCount ?? (item.renditionStoragePath ? 1 : 0),
      rendition_error: item.renditionError ?? null,
      rendition_generated_at: item.renditionGeneratedAt ?? (item.renditionStoragePath ? new Date().toISOString() : null),
      rendition_bytes: item.renditionBytes ?? null,
      teaser_storage_path: item.teaserStoragePath ?? null,
      teaser_bytes: item.teaserBytes ?? null,
      // A recorded path must carry its generation time (table CHECK).
      teaser_generated_at: item.teaserGeneratedAt ?? (item.teaserStoragePath ? new Date().toISOString() : null),
      teaser_error: item.teaserError ?? null,
      external_url: item.externalUrl ?? null,
      media_kind: item.mediaKind,
      content_type: item.contentType,
      original_name: item.originalName,
      width: item.width ?? null,
      height: item.height ?? null,
      duration_seconds: item.durationSeconds ?? null,
      sort_order: item.sortOrder,
      // Named only where set: every other insert keeps the columns it always sent.
      ...(item.generationId ? { generation_id: item.generationId } : {}),
    }));
  let insertRows: Array<Record<string, unknown>> = rows;
  let { error } = await params.supabase.from('post_media').insert(insertRows);

  for (let fallbackAttempt = 0; error && fallbackAttempt < 3; fallbackAttempt += 1) {
    const removeMediaKey = isMissingPostMediaKeyColumnError(error);
    const removePreviewFields = isMissingPostMediaPreviewColumnError(error);
    const removeRenditionFields = isMissingPostMediaRenditionColumnError(error);
    const removeTeaserFields = isMissingPostMediaTeaserColumnError(error);
    if (!removeMediaKey && !removePreviewFields && !removeRenditionFields && !removeTeaserFields) {
      break;
    }

    insertRows = insertRows.map((row) => {
      const fallbackRow = { ...row };
      if (removeMediaKey) {
        delete fallbackRow.media_key;
      }
      if (removePreviewFields) {
        delete fallbackRow.preview_storage_path;
        delete fallbackRow.preview_thumbhash;
        delete fallbackRow.preview_status;
        delete fallbackRow.preview_attempt_count;
        delete fallbackRow.preview_error;
        delete fallbackRow.preview_generated_at;
        delete fallbackRow.display_storage_path;
      }
      if (removeRenditionFields) {
        delete fallbackRow.rendition_storage_path;
        delete fallbackRow.rendition_status;
        delete fallbackRow.rendition_attempt_count;
        delete fallbackRow.rendition_error;
        delete fallbackRow.rendition_generated_at;
        delete fallbackRow.rendition_bytes;
      }
      if (removeTeaserFields) {
        delete fallbackRow.teaser_storage_path;
        delete fallbackRow.teaser_bytes;
        delete fallbackRow.teaser_generated_at;
        delete fallbackRow.teaser_error;
      }
      return fallbackRow;
    });
    const fallbackResult = await params.supabase.from('post_media').insert(insertRows);
    error = fallbackResult.error;
  }

  if (error) {
    throw error;
  }
}

export async function replacePostMediaItems(params: {
  supabase: SupabaseClient;
  postId: string;
  ownerUserId: string;
  mediaItems: PostMediaPersistInput[];
}): Promise<void> {
  const { error } = await params.supabase.rpc('replace_post_media', {
    p_post_id: params.postId,
    p_owner_user_id: params.ownerUserId,
    p_media_items: params.mediaItems,
  });

  if (error) {
    throw error;
  }
}
