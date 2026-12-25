import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { UUID_PATTERN } from '@/lib/admin-filter-params';
import { ON_SHOW_FILTER, POST_STATE_COLUMNS, UNREAD_THUMB, buildPostThumbs, type AdminThumb } from '@/lib/admin-media-service';
import { runPagedQuery } from '@/lib/admin-paged-query';
import { containsFilterValue } from '@/lib/admin-postgrest-text';

/** The console's list of posts: everyone's on /admin/posts, one person's on their page. */

/**
 * `private` and `unlisted` are the creator's choice; `hidden` is moderation's
 * (`review_status`); `archived` is a post its creator took down. They were once
 * one filter labelled Hidden, which listed none that moderation hid.
 */
export const ADMIN_POST_STATES = ['public', 'unlisted', 'private', 'hidden', 'reported', 'archived'] as const;
export type AdminPostState = (typeof ADMIN_POST_STATES)[number];

export const ADMIN_POST_KINDS = ['image', 'video', 'text'] as const;
export type AdminPostKind = (typeof ADMIN_POST_KINDS)[number];

export const ADMIN_POST_ORIGINS = ['here', 'elsewhere'] as const;
export type AdminPostOrigin = (typeof ADMIN_POST_ORIGINS)[number];

export const ADMIN_POST_SORTS = ['newest', 'views', 'saves', 'comments', 'reports'] as const;
export type AdminPostSort = (typeof ADMIN_POST_SORTS)[number];

const SORT_COLUMNS: Record<Exclude<AdminPostSort, 'newest'>, string> = {
  views: 'view_count',
  saves: 'save_count',
  comments: 'comment_count',
  reports: 'report_count',
};

const MAX_LIMIT = 100;

const LIST_COLUMNS =
  `${POST_STATE_COLUMNS}, title, source_kind, report_count, save_count, view_count, comment_count, created_at` as const;

export type AdminPostFilters = {
  /** The person's own id and the guests linked to it; left out, everyone's. */
  userIds?: string[];
  state?: AdminPostState;
  kind?: AdminPostKind;
  origin?: AdminPostOrigin;
  /** An ISO time. */
  since?: string;
  term?: string;
  sort?: AdminPostSort;
  /** Leaves out what our own accounts posted. */
  withoutOwn?: boolean;
};

export type AdminPostRow = {
  id: string;
  userId: string;
  /** The creation whose own post it is. */
  creationId: string | null;
  /** Null for a covered one, whether or not it has a title. */
  title: string | null;
  titleCovered: boolean;
  visibility: string;
  reviewStatus: string;
  archivedAt: string | null;
  isNsfw: boolean;
  kind: string | null;
  reportCount: number;
  saveCount: number;
  viewCount: number;
  commentCount: number;
  createdAt: string;
  thumb: AdminThumb;
};

export type AdminPostList = {
  posts: AdminPostRow[];
  total: number;
  offset: number;
};

/** A post's title and what `adminPostName` calls it without one. */
export type AdminPostTitle = Pick<AdminPostRow, 'title' | 'titleCovered' | 'visibility' | 'archivedAt'>;

/**
 * A title is printed while its creator keeps the post public, one that
 * moderation has hidden since included: that is how it is told apart in a list.
 * Any other is covered like the post itself. A creation's title is most often
 * the opening words of its prompt, and it is the title of its private post too.
 */
function readTitle(row: Record<string, unknown>): AdminPostTitle {
  const visibility = String(row.visibility ?? '');
  const archivedAt = (row.archived_at as string | null) ?? null;
  const titleCovered = visibility !== 'public' || archivedAt !== null;
  return { title: titleCovered ? null : (row.title as string | null) || null, titleCovered, visibility, archivedAt };
}

/** `readTitle`'s rule, for inside an `or` list. */
const TITLE_SHOWN_FILTER = 'visibility.eq.public,archived_at.is.null';

/** What a post goes by where its title cannot be. */
export function adminPostName(post: AdminPostTitle): string {
  if (!post.titleCovered) return post.title ?? 'Untitled post';
  if (post.archivedAt) return 'Archived post';
  return post.visibility === 'unlisted' ? 'Link-only post' : 'Private post';
}

async function toPostRows(client: SupabaseClient, rows: Array<Record<string, unknown>>): Promise<AdminPostRow[]> {
  const thumbs = await buildPostThumbs(client, rows);
  return rows.map((row) => {
    const id = String(row.id);
    return {
      id,
      userId: String(row.user_id ?? ''),
      creationId: (row.generation_id as string | null) ?? null,
      ...readTitle(row),
      reviewStatus: String(row.review_status ?? ''),
      isNsfw: row.is_nsfw === true,
      kind: (row.category as string | null) ?? null,
      reportCount: Number(row.report_count ?? 0),
      saveCount: Number(row.save_count ?? 0),
      viewCount: Number(row.view_count ?? 0),
      commentCount: Number(row.comment_count ?? 0),
      createdAt: String(row.created_at ?? ''),
      thumb: thumbs.get(id) ?? UNREAD_THUMB,
    };
  });
}

export async function listAdminPosts(
  client: SupabaseClient,
  options: AdminPostFilters & { limit?: number; offset?: number } = {},
): Promise<AdminPostList> {
  const limit = Math.min(Math.max(options.limit ?? 40, 1), MAX_LIMIT);
  const term = (options.term ?? '').trim();

  const build = (from: number, to: number) => {
    let query = client
      .from('posts')
      .select(LIST_COLUMNS, { count: 'exact' });

    if (options.userIds) query = query.in('user_id', options.userIds);
    // Hidden, or restored while a report was open and waiting for a decision.
    if (options.state === 'hidden') query = query.neq('review_status', 'visible');
    else if (options.state === 'reported') query = query.gt('report_count', 0);
    else if (options.state === 'archived') query = query.not('archived_at', 'is', null);
    else if (options.state) {
      query = query.eq('visibility', options.state).is('archived_at', null);
      // Public and link only are what people can reach; one moderation holds is under Hidden.
      if (options.state !== 'private') query = query.eq('review_status', 'visible');
    }
    if (options.kind) query = query.eq('category', options.kind);
    if (options.origin === 'here') query = query.in('source_kind', ['magicbooklet', 'emptybooklet', 'ugc_copy']);
    if (options.origin === 'elsewhere') query = query.eq('source_kind', 'external');
    if (options.since) query = query.gte('created_at', options.since);

    if (UUID_PATTERN.test(term)) {
      query = query.or(`id.eq.${term},user_id.eq.${term},generation_id.eq.${term}`);
    } else if (term) {
      const value = containsFilterValue(term);
      // Found by what its row prints, or by what anyone can read: never by words
      // the page keeps back until it is opened.
      query = query.or([
        `and(title.ilike.${value},${TITLE_SHOWN_FILTER})`,
        `and(description.ilike.${value},${ON_SHOW_FILTER})`,
        `and(body.ilike.${value},${ON_SHOW_FILTER})`,
      ].join(','));
    }
    // Last: it costs a lookup for each row the rest let through.
    if (options.withoutOwn) query = query.not('admin_is_own', 'is', true);

    if (options.sort && options.sort !== 'newest') {
      query = query.order(SORT_COLUMNS[options.sort], { ascending: false });
    }
    return query
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to);
  };

  const page = await runPagedQuery<Record<string, unknown>>(build, {
    offset: Math.max(options.offset ?? 0, 0),
    pageSize: limit,
  });
  return { total: page.total, offset: page.offset, posts: await toPostRows(client, page.rows) };
}

/** Named posts, for a page that lists something about them (a report). */
export async function loadAdminPosts(client: SupabaseClient, ids: string[]): Promise<Map<string, AdminPostRow>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await client.from('posts').select(LIST_COLUMNS).in('id', ids);
  if (error) throw error;
  const rows = await toPostRows(client, (data ?? []) as unknown as Array<Record<string, unknown>>);
  return new Map(rows.map((row) => [row.id, row]));
}

/** Named posts' titles, for a page that draws no pictures. */
export async function loadAdminPostTitles(client: SupabaseClient, ids: string[]): Promise<Map<string, AdminPostTitle>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await client.from('posts').select('id, title, visibility, archived_at').in('id', ids);
  if (error) throw error;
  return new Map(((data ?? []) as Array<Record<string, unknown>>).map((row) => [String(row.id), readTitle(row)]));
}
