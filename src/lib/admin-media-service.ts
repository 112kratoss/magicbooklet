import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError } from '@/lib/backend-logger';
import { resolveOwnedStoredMediaUrlMap } from '@/lib/owned-media-url-batch';
import { PRIVATE_POST_MEDIA_BUCKET, postMediaStorageBucket } from '@/lib/post-media-storage';
import { thumbhashDataUrl } from '@/lib/thumbhash-data-url';

/**
 * The pictures the console draws, and the ones it keeps covered.
 *
 * What anyone can already see (a public creation, a post on show) is drawn as a
 * picture. Everything else is COVERED: the page gets the few-byte blur stored
 * beside the preview and no address, so neither the picture nor the prompt
 * reaches the browser until the operator asks for that one. Asking goes through
 * `openAdminMedia`, which writes who opened whose creation to
 * `admin_media_views` first and hands nothing over if that write fails.
 */

export type AdminMediaKind = 'image' | 'video' | 'audio';

export type AdminThumb = {
  /** `shown`: on show to everyone, drawn. `covered`: a blur at most, until it is opened. */
  state: 'shown' | 'covered';
  /** Null when there is no file: a run that failed, a post of text alone. */
  kind: AdminMediaKind | null;
  url: string | null;
  /** A data URL. */
  blur: string | null;
};

/** Long enough to look at a page of results; an address copied out of it soon stops working. */
const THUMB_URL_SECONDS = 30 * 60;
const OPENED_URL_SECONDS = 15 * 60;

export const GENERATION_MEDIA_COLUMNS =
  'id, user_id, status, category, is_public, archived_at, moderation_removed_at, preview_url, preview_thumbhash, output_url';

type Row = Record<string, unknown>;

function text(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

function mediaKind(value: unknown): AdminMediaKind | null {
  return value === 'image' || value === 'video' || value === 'audio' ? value : null;
}

/** On show to everyone: a creation is public only while a visible public post holds it. */
export function isGenerationOnShow(row: Row): boolean {
  return row.is_public === true && !row.archived_at && !row.moderation_removed_at;
}

/** On show to anyone with its address, unblurred. */
export function isPostOnShow(row: Row): boolean {
  return (row.visibility === 'public' || row.visibility === 'unlisted')
    && row.review_status === 'visible'
    && !row.archived_at
    && !row.tombstoned_at
    && row.is_nsfw !== true;
}

function generationThumbSource(row: Row): string | null {
  return text(row.preview_url) ?? (row.category === 'image' ? text(row.output_url) : null);
}

/** For a row whose creation or post could not be read: nothing is assumed to be public. */
export const UNREAD_THUMB: AdminThumb = { state: 'covered', kind: null, url: null, blur: null };

/**
 * Signs creations' stored files. A file sits in the folder of whoever made it,
 * so each row's own user id is an allowed owner and nothing else is.
 */
async function signGenerationFiles(
  client: SupabaseClient,
  rows: Row[],
  sources: Array<string | null>,
  expiresIn: number,
): Promise<Map<string, string | null>> {
  const urls = await resolveOwnedStoredMediaUrlMap({
    supabase: client,
    outputUrls: sources,
    ownerUserIds: rows.map((row) => String(row.user_id ?? '')),
    expiresIn,
  });
  // A path that could not be signed falls back to the creator's own media route,
  // which answers the console 401: no picture is truer than a broken one.
  for (const [source, url] of urls) if (url?.startsWith('/')) urls.set(source, null);
  return urls;
}

/** Thumbs by creation id, for rows read with at least `GENERATION_MEDIA_COLUMNS`. */
export async function buildGenerationThumbs(
  client: SupabaseClient,
  rows: Row[],
): Promise<Map<string, AdminThumb>> {
  const onShow = rows.filter((row) => isGenerationOnShow(row) && generationThumbSource(row));
  const urls = onShow.length > 0
    ? await signGenerationFiles(client, onShow, onShow.map(generationThumbSource), THUMB_URL_SECONDS)
    : new Map<string, string | null>();

  return new Map(rows.map((row) => {
    const source = generationThumbSource(row);
    const shown = isGenerationOnShow(row);
    const made = Boolean(source ?? text(row.output_url));
    return [String(row.id), {
      state: shown ? 'shown' : 'covered',
      kind: made ? mediaKind(row.category) : null,
      url: shown && source ? urls.get(source) ?? null : null,
      blur: made ? thumbhashDataUrl(text(row.preview_thumbhash)) : null,
    } satisfies AdminThumb];
  }));
}

export async function loadGenerationThumbs(
  client: SupabaseClient,
  ids: string[],
): Promise<Map<string, AdminThumb>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await client.from('generations').select(GENERATION_MEDIA_COLUMNS).in('id', ids);
  if (error) throw error;
  return buildGenerationThumbs(client, (data ?? []) as Row[]);
}

async function signPostFiles(
  client: SupabaseClient,
  paths: Array<string | null>,
  expiresIn: number,
): Promise<Map<string, string>> {
  const urls = new Map<string, string>();
  const toSign: string[] = [];
  for (const path of new Set(paths)) {
    if (!path) continue;
    if (postMediaStorageBucket(path) === PRIVATE_POST_MEDIA_BUCKET) toSign.push(path);
    else urls.set(path, client.storage.from('showcase_media').getPublicUrl(path).data.publicUrl);
  }
  if (toSign.length > 0) {
    const { data, error } = await client.storage.from(PRIVATE_POST_MEDIA_BUCKET).createSignedUrls(toSign, expiresIn);
    if (error) throw error;
    data?.forEach((entry, index) => {
      if (!entry.error && entry.signedUrl) urls.set(entry.path ?? toSign[index], entry.signedUrl);
    });
  }
  return urls;
}

export const POST_STATE_COLUMNS = 'id, user_id, category, post_format, visibility, review_status, archived_at, tombstoned_at, is_nsfw';

/** Thumbs by post id: each post's first item, for rows read with at least `POST_STATE_COLUMNS`. */
export async function buildPostThumbs(client: SupabaseClient, rows: Row[]): Promise<Map<string, AdminThumb>> {
  const ids = rows.filter((row) => row.post_format !== 'text').map((row) => String(row.id));
  const firstItems = new Map<string, Row>();
  if (ids.length > 0) {
    // The first item of each: `limit` on the embedded table counts per post.
    const { data, error } = await client
      .from('posts')
      .select('id, post_media(media_kind, storage_path, preview_storage_path, thumb_storage_path, preview_thumbhash, sort_order)')
      .in('id', ids)
      .order('sort_order', { referencedTable: 'post_media', ascending: true })
      .limit(1, { referencedTable: 'post_media' });
    if (error) throw error;
    for (const row of (data ?? []) as Row[]) {
      const [first] = (Array.isArray(row.post_media) ? row.post_media : []) as Row[];
      if (first) firstItems.set(String(row.id), first);
    }
  }

  const sourceOf = (item: Row | undefined) => (item
    ? text(item.thumb_storage_path) ?? text(item.preview_storage_path) ?? (item.media_kind === 'image' ? text(item.storage_path) : null)
    : null);
  const urls = await signPostFiles(
    client,
    rows.filter(isPostOnShow).map((row) => sourceOf(firstItems.get(String(row.id)))),
    THUMB_URL_SECONDS,
  ).catch((error: unknown) => {
    // The list and the moderation queue are worth more than their pictures:
    // each falls back to its blur, as a creation's does.
    logBackendError('admin_post_thumbs_unsigned', { error });
    return new Map<string, string>();
  });

  return new Map(rows.map((row) => {
    const item = firstItems.get(String(row.id));
    const shown = isPostOnShow(row);
    const source = sourceOf(item);
    return [String(row.id), {
      state: shown ? 'shown' : 'covered',
      kind: mediaKind(item?.media_kind),
      url: shown && source ? urls.get(source) ?? null : null,
      blur: item ? thumbhashDataUrl(text(item.preview_thumbhash)) : null,
    } satisfies AdminThumb];
  }));
}

export async function loadPostThumbs(client: SupabaseClient, ids: string[]): Promise<Map<string, AdminThumb>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await client.from('posts').select(POST_STATE_COLUMNS).in('id', ids);
  if (error) throw error;
  return buildPostThumbs(client, (data ?? []) as Row[]);
}

export type AdminMediaSubject = 'generation' | 'post';

export type AdminOpenedMedia = {
  subject: AdminMediaSubject;
  id: string;
  ownerUserId: string | null;
  title: string | null;
  /** The prompt of a creation; a post's description or body. */
  text: string | null;
  model: string | null;
  status: string | null;
  /** Why a run failed. */
  errorMessage: string | null;
  createdAt: string | null;
  /** True when this look was written to the record: the thing is not on show to everyone. */
  recorded: boolean;
  media: Array<{ kind: AdminMediaKind; url: string; poster: string | null }>;
};

/** A post holds at most fifty items (a project). */
const MAX_OPENED_ITEMS = 60;

async function recordView(
  client: SupabaseClient,
  view: { reviewerId: string; subject: AdminMediaSubject; id: string; ownerUserId: string | null },
): Promise<void> {
  const { error } = await client.from('admin_media_views').insert({
    reviewer_id: view.reviewerId,
    subject_type: view.subject,
    subject_id: view.id,
    owner_user_id: view.ownerUserId,
  });
  if (error) throw error;
}

async function openGeneration(client: SupabaseClient, id: string, reviewerId: string): Promise<AdminOpenedMedia | null> {
  const { data, error } = await client
    .from('generations')
    .select(`${GENERATION_MEDIA_COLUMNS}, title, prompt, model, error_message, display_url, created_at`)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const row = data as Row;
  const ownerUserId = text(row.user_id);
  const recorded = !isGenerationOnShow(row);
  if (recorded) await recordView(client, { reviewerId, subject: 'generation', id, ownerUserId });

  const kind = mediaKind(row.category) ?? 'image';
  const output = text(row.output_url);
  const poster = text(row.preview_url);
  // A picture is opened at its display size where one was stored; the original can be 4K.
  const main = kind === 'image' ? text(row.display_url) ?? output ?? poster : output;
  const urls = await signGenerationFiles(client, [row], [main, poster], OPENED_URL_SECONDS);
  const url = main ? urls.get(main) ?? null : null;

  return {
    subject: 'generation',
    id,
    ownerUserId,
    title: text(row.title),
    text: text(row.prompt),
    model: text(row.model),
    status: text(row.status),
    errorMessage: text(row.error_message),
    createdAt: text(row.created_at),
    recorded,
    media: url ? [{ kind, url, poster: poster ? urls.get(poster) ?? null : null }] : [],
  };
}

async function openPost(client: SupabaseClient, id: string, reviewerId: string): Promise<AdminOpenedMedia | null> {
  const { data, error } = await client
    .from('posts')
    .select(`${POST_STATE_COLUMNS}, title, description, body, source_tool, created_at`)
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;

  const row = data as Row;
  const ownerUserId = text(row.user_id);
  const recorded = !isPostOnShow(row);
  if (recorded) await recordView(client, { reviewerId, subject: 'post', id, ownerUserId });

  const { data: itemData, error: itemError } = await client
    .from('post_media')
    .select('media_kind, storage_path, preview_storage_path, display_storage_path, rendition_storage_path')
    .eq('post_id', id)
    .order('sort_order', { ascending: true })
    .limit(MAX_OPENED_ITEMS);
  if (itemError) throw itemError;

  const items = ((itemData ?? []) as Row[]).map((item) => {
    const kind = mediaKind(item.media_kind) ?? 'image';
    const small = kind === 'image' ? text(item.display_storage_path) : text(item.rendition_storage_path);
    return { kind, path: small ?? text(item.storage_path), poster: text(item.preview_storage_path) };
  });
  const urls = await signPostFiles(client, items.flatMap((item) => [item.path, item.poster]), OPENED_URL_SECONDS);

  return {
    subject: 'post',
    id,
    ownerUserId,
    title: text(row.title),
    text: text(row.body) ?? text(row.description),
    model: text(row.source_tool),
    status: text(row.visibility),
    errorMessage: null,
    createdAt: text(row.created_at),
    recorded,
    media: items.flatMap((item) => {
      const url = item.path ? urls.get(item.path) : undefined;
      return url ? [{ kind: item.kind, url, poster: item.poster ? urls.get(item.poster) ?? null : null }] : [];
    }),
  };
}

export async function openAdminMedia(
  client: SupabaseClient,
  options: { subject: AdminMediaSubject; id: string; reviewerId: string },
): Promise<AdminOpenedMedia | null> {
  return options.subject === 'generation'
    ? openGeneration(client, options.id, options.reviewerId)
    : openPost(client, options.id, options.reviewerId);
}
