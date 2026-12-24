import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { UUID_PATTERN } from '@/lib/admin-filter-params';
import {
  GENERATION_MEDIA_COLUMNS,
  UNREAD_THUMB,
  buildGenerationThumbs,
  isGenerationOnShow,
  type AdminThumb,
} from '@/lib/admin-media-service';
import { runPagedQuery } from '@/lib/admin-paged-query';
import { containsFilterValue, escapeLike } from '@/lib/admin-postgrest-text';

/**
 * The console's list of generations: everyone's on /admin/generations, one
 * person's on their page. A private one is listed by what happened to it (when,
 * which model, how it ended, what it cost); its picture, title and prompt stay
 * out of the page until it is opened (`admin-media-service.ts`).
 */

export const ADMIN_GENERATION_STATUSES = ['succeeded', 'failed', 'running'] as const;
export type AdminGenerationStatus = (typeof ADMIN_GENERATION_STATUSES)[number];

export const ADMIN_GENERATION_MEDIUMS = ['image', 'video', 'motion', 'audio'] as const;
export type AdminGenerationMedium = (typeof ADMIN_GENERATION_MEDIUMS)[number];

export const ADMIN_GENERATION_REACHES = ['public', 'private', 'removed'] as const;
export type AdminGenerationReach = (typeof ADMIN_GENERATION_REACHES)[number];

/** The `generations.status` values behind each choice; `generations_status_check` lists them all. */
const STATUS_VALUES: Record<AdminGenerationStatus, string[]> = {
  succeeded: ['succeeded', 'completed'],
  failed: ['failed'],
  running: ['pending', 'waiting', 'processing'],
};

const MAX_LIMIT = 100;

/** Where `admin_generation_failure_groups` cuts a reason. */
export const FAILURE_REASON_LENGTH = 200;

export type AdminGenerationFilters = {
  /** The person's own id and the guests linked to it; left out, everyone's. */
  userIds?: string[];
  status?: AdminGenerationStatus;
  medium?: AdminGenerationMedium;
  reach?: AdminGenerationReach;
  model?: string;
  /** An ISO time. */
  since?: string;
  /** A failure group's reason as `admin_generation_failure_groups` words it; '' is "no reason recorded". */
  reason?: string;
  term?: string;
};

export type AdminGenerationRow = {
  id: string;
  userId: string | null;
  status: string;
  model: string | null;
  medium: AdminGenerationMedium | null;
  cost: number | null;
  refunded: boolean;
  /** Null for a private one, whether or not it has a title or a prompt. */
  title: string | null;
  prompt: string | null;
  errorMessage: string | null;
  createdAt: string;
  onShow: boolean;
  /** Set when its creator put it away, and by a removal. */
  archivedAt: string | null;
  /** Set when an operator removed it; the creator cannot undo that. */
  removedAt: string | null;
  thumb: AdminThumb;
};

export type AdminGenerationList = {
  generations: AdminGenerationRow[];
  total: number;
  offset: number;
};

/** `isGenerationOnShow`, for inside an `or` list. */
const ON_SHOW = 'is_public.is.true,archived_at.is.null,moderation_removed_at.is.null';

const LIST_COLUMNS =
  `${GENERATION_MEDIA_COLUMNS}, model, creation_mode, cost, refunded, title, prompt, error_message, created_at` as const;

async function toGenerationRows(
  client: SupabaseClient,
  rows: Array<Record<string, unknown>>,
): Promise<AdminGenerationRow[]> {
  const thumbs = await buildGenerationThumbs(client, rows);
  return rows.map((row) => {
    const id = String(row.id);
    const onShow = isGenerationOnShow(row);
    return {
      id,
      userId: (row.user_id as string | null) ?? null,
      status: String(row.status ?? ''),
      model: (row.model as string | null) ?? null,
      medium: row.creation_mode === 'motion' ? 'motion' : (row.category as AdminGenerationMedium | null) ?? null,
      cost: typeof row.cost === 'number' ? row.cost : null,
      refunded: row.refunded === true,
      title: onShow ? (row.title as string | null) || null : null,
      prompt: onShow ? (row.prompt as string | null) || null : null,
      errorMessage: (row.error_message as string | null) || null,
      createdAt: String(row.created_at ?? ''),
      onShow,
      archivedAt: (row.archived_at as string | null) ?? null,
      removedAt: (row.moderation_removed_at as string | null) ?? null,
      thumb: thumbs.get(id) ?? UNREAD_THUMB,
    };
  });
}

/** What `[n]` and `[id]` stand for in a failure group's reason is anything at all. */
export function failureReasonPattern(reason: string): string {
  // The group's reason is cut at 200 characters, so a full one has more to it,
  // and may end inside one of the two marks.
  const cut = reason.length >= FAILURE_REASON_LENGTH;
  const pattern = escapeLike(cut ? reason.replace(/\[(?:n|id?)?$/, '') : reason).replace(/\[(?:n|id)\]/g, '%');
  return cut ? `${pattern}%` : pattern;
}

export async function listAdminGenerations(
  client: SupabaseClient,
  options: AdminGenerationFilters & { limit?: number; offset?: number } = {},
): Promise<AdminGenerationList> {
  const limit = Math.min(Math.max(options.limit ?? 40, 1), MAX_LIMIT);
  const term = (options.term ?? '').trim();

  const build = (from: number, to: number) => {
    let query = client
      .from('generations')
      .select(
        LIST_COLUMNS,
        { count: 'exact' },
      );

    if (options.userIds) query = query.in('user_id', options.userIds);
    if (options.status) query = query.in('status', STATUS_VALUES[options.status]);
    if (options.medium === 'motion') query = query.eq('creation_mode', 'motion');
    else if (options.medium) query = query.eq('category', options.medium).is('creation_mode', null);
    if (options.reach === 'removed') query = query.not('moderation_removed_at', 'is', null);
    else if (options.reach === 'public') query = query.is('moderation_removed_at', null).is('archived_at', null).eq('is_public', true);
    // `is_public` may be null, which is private too and which `eq` would skip.
    else if (options.reach === 'private') query = query.is('moderation_removed_at', null).or('is_public.not.is.true,archived_at.not.is.null');
    if (options.model) query = query.eq('model', options.model);
    if (options.since) query = query.gte('created_at', options.since);
    if (options.reason === '') query = query.or('error_message.is.null,error_message.eq.""');
    else if (options.reason) query = query.like('error_message', failureReasonPattern(options.reason));

    if (UUID_PATTERN.test(term)) {
      query = query.or(`id.eq.${term},user_id.eq.${term}`);
    } else if (term) {
      const value = containsFilterValue(term);
      // A private creation is never found by its title or prompt: that would say
      // what is in it without anyone having opened it.
      query = query.or([
        `model.ilike.${value}`,
        `error_message.ilike.${value}`,
        `and(${ON_SHOW},title.ilike.${value})`,
        `and(${ON_SHOW},prompt.ilike.${value})`,
      ].join(','));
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
  return {
    total: page.total,
    offset: page.offset,
    generations: await toGenerationRows(client, page.rows),
  };
}

/** Named generations, for a page that lists something about them (a report). */
export async function loadAdminGenerations(
  client: SupabaseClient,
  ids: string[],
): Promise<Map<string, AdminGenerationRow>> {
  if (ids.length === 0) return new Map();
  const { data, error } = await client.from('generations').select(LIST_COLUMNS).in('id', ids);
  if (error) throw error;
  const rows = await toGenerationRows(client, (data ?? []) as unknown as Array<Record<string, unknown>>);
  return new Map(rows.map((row) => [row.id, row]));
}

export type AdminModelCount = { model: string; total: number; failed: number };

/** Every model that ran since a moment, for everyone or one person's ids, most used first. */
export async function listAdminModelCounts(
  client: SupabaseClient,
  since?: string,
  userIds?: string[],
): Promise<AdminModelCount[]> {
  const { data, error } = await client.rpc('admin_generation_model_counts', {
    p_since: since ?? null,
    p_user_ids: userIds ?? null,
  });
  if (error) throw error;
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    model: String(row.model),
    total: Number(row.total ?? 0),
    failed: Number(row.failed ?? 0),
  }));
}

export type AdminFailureGroup = {
  model: string | null;
  /** '' when the runs failed with no reason recorded. */
  reason: string;
  failed: number;
  people: number;
  lastFailedAt: string;
};

export async function listAdminFailureGroups(
  client: SupabaseClient,
  options: { since?: string; limit?: number } = {},
): Promise<{ groups: AdminFailureGroup[]; totalGroups: number }> {
  const { data, error } = await client.rpc('admin_generation_failure_groups', {
    p_since: options.since ?? null,
    p_limit: options.limit ?? 8,
  });
  if (error) throw error;
  const rows = (data ?? []) as Array<Record<string, unknown>>;
  return {
    totalGroups: Number(rows[0]?.total_groups ?? 0),
    groups: rows.map((row) => ({
      model: (row.model as string | null) ?? null,
      reason: String(row.reason ?? ''),
      failed: Number(row.failed ?? 0),
      people: Number(row.people ?? 0),
      lastFailedAt: String(row.last_failed_at ?? ''),
    })),
  };
}
