import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { UUID_PATTERN } from '@/lib/admin-filter-params';
import { POST_STATE_COLUMNS, UNREAD_THUMB, buildPostThumbs, type AdminThumb } from '@/lib/admin-media-service';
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

/** `isPostOnShow`, for inside an `or` list. */
const ON_SHOW = 'visibility.in.(public,unlisted),review_status.eq.visible,archived_at.is.null,tombstoned_at.is.null,is_nsfw.not.is.true';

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
};

export type AdminPostRow = {
  id: string;
  userId: string;
  title: string | null;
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

export async function listAdminPosts(
  client: SupabaseClient,
  options: AdminPostFilters & { limit?: number; offset?: number } = {},
): Promise<AdminPostList> {
  const limit = Math.min(Math.max(options.limit ?? 40, 1), MAX_LIMIT);
  const term = (options.term ?? '').trim();

  const build = (from: number, to: number) => {
    let query = client
      .from('posts')
      .select(
        `${POST_STATE_COLUMNS}, title, source_kind, generation_id, report_count, save_count, view_count, comment_count, created_at`,
        { count: 'exact' },
      );

    if (options.userIds) query = query.in('user_id', options.userIds);
    if (options.state === 'hidden') query = query.eq('review_status', 'hidden');
    else if (options.state === 'reported') query = query.gt('report_count', 0);
    else if (options.state === 'archived') query = query.not('archived_at', 'is', null);
    else if (options.state) query = query.eq('visibility', options.state).is('archived_at', null);
    if (options.kind) query = query.eq('category', options.kind);
    if (options.origin === 'here') query = query.in('source_kind', ['magicbooklet', 'emptybooklet', 'ugc_copy']);
    if (options.origin === 'elsewhere') query = query.eq('source_kind', 'external');
    if (options.since) query = query.gte('created_at', options.since);

    if (UUID_PATTERN.test(term)) {
      query = query.or(`id.eq.${term},user_id.eq.${term},generation_id.eq.${term}`);
    } else if (term) {
      const value = containsFilterValue(term);
      // One that is not on show is found by the title its row prints, not by
      // words the page keeps back until it is opened.
      query = query.or([
        `title.ilike.${value}`,
        `and(${ON_SHOW},description.ilike.${value})`,
        `and(${ON_SHOW},body.ilike.${value})`,
      ].join(','));
    }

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
  const thumbs = await buildPostThumbs(client, page.rows);

  return {
    total: page.total,
    offset: page.offset,
    posts: page.rows.map((row) => {
      const id = String(row.id);
      return {
        id,
        userId: String(row.user_id ?? ''),
        title: (row.title as string | null) || null,
        visibility: String(row.visibility ?? ''),
        reviewStatus: String(row.review_status ?? ''),
        archivedAt: (row.archived_at as string | null) ?? null,
        isNsfw: row.is_nsfw === true,
        kind: (row.category as string | null) ?? null,
        reportCount: Number(row.report_count ?? 0),
        saveCount: Number(row.save_count ?? 0),
        viewCount: Number(row.view_count ?? 0),
        commentCount: Number(row.comment_count ?? 0),
        createdAt: String(row.created_at ?? ''),
        thumb: thumbs.get(id) ?? UNREAD_THUMB,
      };
    }),
  };
}
