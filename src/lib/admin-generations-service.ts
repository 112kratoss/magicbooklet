import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { UUID_PATTERN } from '@/lib/admin-filter-params';
import {
  GENERATION_MEDIA_COLUMNS,
  ON_SHOW_FILTER,
  UNREAD_THUMB,
  buildGenerationThumbs,
  isOnShow,
  type AdminThumb,
} from '@/lib/admin-media-service';
import { runPagedQuery } from '@/lib/admin-paged-query';
import { containsFilterValue } from '@/lib/admin-postgrest-text';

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

/** Where `admin_failure_reason` cuts a reason. */
export const FAILURE_REASON_LENGTH = 200;

export type AdminGenerationFilters = {
  /** The person's own id and the guests linked to it; left out, everyone's. */
  userIds?: string[];
  status?: AdminGenerationStatus;
  medium?: AdminGenerationMedium;
  reach?: AdminGenerationReach;
  /** Null is the runs that recorded none. */
  model?: string | null;
  /** An ISO time. */
  since?: string;
  /** A failure group's reason, as `admin_failure_reason` words it; '' is "no reason recorded". */
  reason?: string;
  term?: string;
  /** Leaves out what our own accounts made. */
  withoutOwn?: boolean;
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

const LIST_COLUMNS =
  `${GENERATION_MEDIA_COLUMNS}, model, creation_mode, cost, refunded, title, prompt, error_message, created_at` as const;

async function toGenerationRows(
  client: SupabaseClient,
  rows: Array<Record<string, unknown>>,
): Promise<AdminGenerationRow[]> {
  const thumbs = await buildGenerationThumbs(client, rows);
  return rows.map((row) => {
    const id = String(row.id);
    const onShow = isOnShow(row);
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
    else if (options.reach === 'public') query = query.is('admin_on_show', true);
    else if (options.reach === 'private') query = query.is('moderation_removed_at', null).not('admin_on_show', 'is', true);
    if (options.model === null) query = query.is('model', null);
    else if (options.model) query = query.eq('model', options.model);
    if (options.since) query = query.gte('created_at', options.since);
    // The very words the group was counted by, so its link lists its own runs and no others.
    if (options.reason !== undefined) query = query.eq('admin_failure_reason', options.reason);

    if (UUID_PATTERN.test(term)) {
      query = query.or(`id.eq.${term},user_id.eq.${term}`);
    } else if (term) {
      const value = containsFilterValue(term);
      // A private creation is never found by its title or prompt: that would say
      // what is in it without anyone having opened it.
      query = query.or([
        `model.ilike.${value}`,
        `error_message.ilike.${value}`,
        `and(title.ilike.${value},${ON_SHOW_FILTER})`,
        `and(prompt.ilike.${value},${ON_SHOW_FILTER})`,
      ].join(','));
    }
    // Last: it costs a lookup for each row the rest let through.
    if (options.withoutOwn) query = query.not('admin_is_own', 'is', true);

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

/** `model` is null for the runs that recorded none. */
export type AdminModelCount = { model: string | null; total: number; failed: number };

/** Every model that ran since a moment, for everyone or one person's ids, most used first. */
export async function listAdminModelCounts(
  client: SupabaseClient,
  since?: string,
  userIds?: string[],
  withoutOwn = false,
): Promise<AdminModelCount[]> {
  const { data, error } = await client.rpc('admin_generation_model_counts', {
    p_since: since ?? null,
    p_user_ids: userIds ?? null,
    p_without_own: withoutOwn,
  });
  if (error) throw error;
  return ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    model: (row.model as string | null) ?? null,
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
  options: { since?: string; limit?: number; withoutOwn?: boolean } = {},
): Promise<{ groups: AdminFailureGroup[]; totalGroups: number }> {
  const { data, error } = await client.rpc('admin_generation_failure_groups', {
    p_since: options.since ?? null,
    p_limit: options.limit ?? 8,
    p_without_own: options.withoutOwn ?? false,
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
