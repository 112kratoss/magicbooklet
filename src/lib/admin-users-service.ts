import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { readLinkedAccountIds } from '@/lib/account-identity';
import { ADMIN_STORE_CHARGE_COLUMNS, readAdminStoreCharge } from '@/lib/admin-store-charge';
import {
  CREDIT_HISTORY_MAX_LIMIT,
  decodeCreditHistoryCursor,
  listCreditHistory,
  type CreditHistoryCursor,
} from '@/lib/credit-history-service';

/**
 * Read models for the admin Users & credits area.
 *
 * Every query here runs on the service-role client and therefore bypasses RLS.
 * That is intentional — support work needs to see across users — but it means
 * the security boundary is `admin-auth.ts`, not Postgres. Keep these functions
 * free of caller-supplied SQL and scope every lookup to an explicit id.
 */

const MAX_SEARCH_LIMIT = 50;
const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

export type AdminUserSummary = {
  id: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  credits: number;
  promotionalCredits: number;
  createdAt: string | null;
};

export type AdminUserDetail = {
  profile: AdminUserSummary & {
    bio: string | null;
    location: string | null;
    websiteUrl: string | null;
  };
  email: string | null;
  lastSignInAt: string | null;
  emailConfirmedAt: string | null;
  /** `guest` is an anonymous identity (auth.users.is_anonymous), linked or not. */
  accountKind: 'registered' | 'guest';
  /** The account a linked guest now belongs to (`profiles.merged_into_user_id`). */
  linkedToUserId: string | null;
  /**
   * The person's own id, then the guests linked to it. A guest's work keeps the
   * guest's user_id for good, so everything counted or listed here is read over
   * all of them; the account's own id alone left out what came before sign-up.
   */
  memberIds: string[];
  counts: {
    generations: number;
    failedGenerations: number;
    posts: number;
    publicPosts: number;
    followers: number;
    following: number;
    /** About the person or anything of theirs: a creation, a post, a comment, a template. */
    openReportsAgainst: number;
  };
  /** The latest sign-in, session, generation or post. */
  lastActiveAt: string | null;
  /** Where the welcome credits were claimed; null when they never were. */
  joinedOn: AdminJoinedOn | null;
  spend: {
    /**
     * Credits spent, net of refunds, over everything the person's own Credit
     * history lists as spending: generations (deleted ones too), the prompt
     * enhancer, reservations and credit unlocks, across the guests linked to
     * the account.
     */
    lifetimeCreditsSpent: number;
    /** False when the history was longer than the pages read: the figure is then a lower bound. */
    lifetimeCreditsSpentComplete: boolean;
    generationsLast30Days: number;
  };
  purchases: Array<{
    id: string;
    kind: 'razorpay' | 'mobile-iap';
    status: string;
    amountSubunits: number | null;
    /**
     * Carried per row rather than assumed: an app purchase is in the buyer's
     * own currency, as the store charged it.
     */
    currency: string;
    /** The buyer's, as RevenueCat reports it. Only an app purchase carries one. */
    country?: string | null;
    /** An app purchase shown at our list price, the store's own not being on file. */
    atListPrice?: boolean;
    /** Made in the store's test environment: it granted credits and nobody paid. */
    isTest?: boolean;
    credits: number | null;
    createdAt: string;
    reference: string | null;
  }>;
  creditGrants: Array<{
    id: string;
    programKey: string;
    amount: number;
    promotionalAmount: number;
    sourceSurface: string;
    claimedAt: string;
  }>;
  wallet: {
    availableTokenSubunits: number;
    lifetimeEarnedTokenSubunits: number;
    lifetimeRefundedTokenSubunits: number;
  } | null;
};

function normalizeSearchLimit(limit: number | undefined) {
  if (!limit || !Number.isInteger(limit) || limit < 1) return 25;
  return Math.min(limit, MAX_SEARCH_LIMIT);
}

function normalizeOffset(offset: number | undefined) {
  if (!offset || !Number.isInteger(offset) || offset < 0) return 0;
  return offset;
}

/** At most this many credit-history pages (50 entries each) are read for the spend figure. */
export const LIFETIME_SPEND_MAX_HISTORY_PAGES = 20;

/**
 * Lifetime spend from `list_credit_history`, the ledger the person's own Credit
 * history page reads, so the two always agree. Spending and its refunds are
 * summed; purchases, grants, reversals and operator adjustments are not
 * spending. Reads newest first and stops after a bounded number of pages, so a
 * very long history gives a lower bound, said as such, rather than a slow page.
 */
async function readLifetimeCreditsSpent(
  client: SupabaseClient,
  userIds: string[],
): Promise<{ credits: number; complete: boolean }> {
  let net = 0;
  let cursor: CreditHistoryCursor | null = null;
  for (let page = 0; page < LIFETIME_SPEND_MAX_HISTORY_PAGES; page += 1) {
    const result = await listCreditHistory({ client, userIds, cursor, limit: CREDIT_HISTORY_MAX_LIMIT });
    for (const entry of result.entries) {
      if (entry.kind === 'spend' || entry.kind === 'refund') net += entry.amount;
    }
    if (!result.nextCursor) return { credits: Math.max(0, -net), complete: true };
    cursor = decodeCreditHistoryCursor(result.nextCursor);
    if (!cursor) throw new Error('list_credit_history returned a cursor this build cannot read.');
  }
  return { credits: Math.max(0, -net), complete: false };
}

/**
 * Which identities the list shows. Most profiles are guests the app signs in on
 * a first launch, a reinstall or a sign-out, so the list opens on registered
 * accounts; `guests` covers linked and unlinked ones alike.
 */
export const ADMIN_USER_KINDS = ['registered', 'guests', 'all'] as const;
export type AdminUserKind = (typeof ADMIN_USER_KINDS)[number];

/** `only_failed`: made something, and every run failed. */
export const ADMIN_USER_ACTIVITIES = ['made', 'none', 'posted', 'only_failed'] as const;
export type AdminUserActivity = (typeof ADMIN_USER_ACTIVITIES)[number];

/**
 * `unpaid_checkout`: opened a checkout and has never paid for anything.
 * `low_credits`: under 10, too few for almost any run.
 */
export const ADMIN_USER_MONEY = ['paid', 'never_paid', 'unpaid_checkout', 'low_credits'] as const;
export type AdminUserMoney = (typeof ADMIN_USER_MONEY)[number];

/** `own`: the accounts `admin_list_own_accounts` names and their linked guests; `others`: everyone else. */
export const ADMIN_USER_STATES = ['suspended', 'reported', 'own', 'others'] as const;
export type AdminUserState = (typeof ADMIN_USER_STATES)[number];

export const ADMIN_JOINED_ON = ['app', 'web'] as const;
export type AdminJoinedOn = (typeof ADMIN_JOINED_ON)[number];

export const ADMIN_USER_SORTS = ['newest', 'active', 'generations', 'posts', 'spent', 'credits'] as const;
export type AdminUserSort = (typeof ADMIN_USER_SORTS)[number];

export type AdminUserFilters = {
  activity?: AdminUserActivity;
  money?: AdminUserMoney;
  state?: AdminUserState;
  joinedOn?: AdminJoinedOn;
  /** An ISO time. */
  joinedAfter?: string;
  sort?: AdminUserSort;
};

export type AdminUserListRow = AdminUserSummary & {
  email: string | null;
  isSuspended: boolean;
  joinedOn: AdminJoinedOn | null;
  hasPaid: boolean;
  generationCount: number;
  failedGenerationCount: number;
  publicPostCount: number;
  /** On generations alone, net of refunds; the person's page reads the full credit history. */
  creationCreditsSpent: number;
  openReportCount: number;
  lastActiveAt: string | null;
  /** An anonymous identity (auth.users.is_anonymous), not an account. */
  isGuest: boolean;
  /** The account a linked guest now belongs to (`profiles.merged_into_user_id`). */
  linkedToUserId: string | null;
};

export type AdminUserSearchResult = {
  users: AdminUserListRow[];
  /** Matches across every page, not just this one. */
  total: number;
  /** The window actually returned: the first page when the offset was past the end. */
  offset: number;
  /** The kind the list was read with, the default resolved. */
  kind: AdminUserKind;
};

function count(value: unknown): number {
  return Number(value ?? 0);
}

function toListRow(row: Record<string, unknown>): AdminUserListRow {
  return {
    id: row.id as string,
    username: (row.username as string | null) ?? null,
    displayName: (row.display_name as string | null) ?? null,
    avatarUrl: (row.avatar_url as string | null) ?? null,
    email: (row.email as string | null) || null,
    credits: count(row.credits),
    promotionalCredits: count(row.promotional_credits),
    createdAt: (row.created_at as string | null) ?? null,
    isGuest: row.is_guest === true,
    linkedToUserId: (row.merged_into_user_id as string | null) ?? null,
    isSuspended: row.is_suspended === true,
    joinedOn: row.joined_on === 'app' || row.joined_on === 'web' ? row.joined_on : null,
    hasPaid: row.has_paid === true,
    generationCount: count(row.generation_count),
    failedGenerationCount: count(row.failed_generation_count),
    publicPostCount: count(row.public_post_count),
    creationCreditsSpent: count(row.creation_credits_spent),
    openReportCount: count(row.open_report_count),
    lastActiveAt: (row.last_active_at as string | null) ?? null,
  };
}

/**
 * Lists people through `admin_list_users`, which reads what PostgREST does not
 * expose (auth.users: guests, email, suspensions, sign-ins), counts each
 * person's work with their linked guests', and escapes the term's LIKE
 * wildcards. Without a kind, a search covers every kind, so an id copied from a
 * report finds its guest; the bare list shows registered accounts.
 */
export async function searchAdminUsers(
  client: SupabaseClient,
  options: AdminUserFilters & { term?: string; kind?: AdminUserKind; limit?: number; offset?: number } = {},
): Promise<AdminUserSearchResult> {
  const limit = normalizeSearchLimit(options.limit);
  const term = (options.term ?? '').trim().slice(0, 128);
  const kind = options.kind ?? (term ? 'all' : 'registered');

  const read = async (offset: number) => {
    const { data, error } = await client.rpc('admin_list_users', {
      p_term: term || null,
      p_kind: kind,
      p_activity: options.activity ?? null,
      p_money: options.money ?? null,
      p_state: options.state ?? null,
      p_joined_on: options.joinedOn ?? null,
      p_joined_after: options.joinedAfter ?? null,
      p_sort: options.sort ?? 'newest',
      p_limit: limit,
      p_offset: offset,
    });
    if (error) throw error;
    return (Array.isArray(data) ? data : []) as Array<Record<string, unknown>>;
  };

  let offset = normalizeOffset(options.offset);
  let rows = await read(offset);
  // A page past the end comes back empty; show the first page and its total,
  // as every other paged admin list does (runPagedQuery).
  if (rows.length === 0 && offset > 0) {
    offset = 0;
    rows = await read(0);
  }

  return {
    users: rows.map(toListRow),
    total: rows.length > 0 ? Number(rows[0].total_count ?? rows.length) : 0,
    offset,
    kind,
  };
}

async function countRows(
  client: SupabaseClient,
  table: string,
  column: string,
  userIds: string[],
): Promise<number> {
  const { count: total, error } = await client
    .from(table)
    .select('*', { count: 'exact', head: true })
    .in(column, userIds);
  if (error) throw error;
  return total ?? 0;
}

export async function getAdminUserDetail(
  client: SupabaseClient,
  userId: string,
): Promise<AdminUserDetail | null> {
  if (!UUID_PATTERN.test(userId)) {
    throw new Error('User id must be a UUID.');
  }

  const profileResult = await client
    .from('profiles')
    .select('id, username, display_name, avatar_url, credits, promotional_credits, created_at, bio, location, website_url, merged_into_user_id')
    .eq('id', userId)
    .maybeSingle();
  if (profileResult.error) throw profileResult.error;
  if (!profileResult.data) return null;

  const profile = profileResult.data;
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const memberIds = await readLinkedAccountIds(client, userId);
  // "Only the account's own rows" would understate every figure here, so an
  // unreadable identity set fails the page like every other read.
  if (!memberIds) throw new Error('Could not read the identities linked to this account.');

  const [
    authUser,
    listed,
    postsCount,
    followersCount,
    followingCount,
    recentGenerationsCount,
    lifetimeSpend,
    transactionsResult,
    mobileTransactionsResult,
    grantsResult,
    walletResult,
  ] = await Promise.all([
    client.auth.admin.getUserById(userId),
    // The person's own row of the Users list, so the two pages always agree.
    searchAdminUsers(client, { term: userId, kind: 'all', limit: 1 }),
    countRows(client, 'posts', 'user_id', memberIds),
    countRows(client, 'follows', 'following_id', [userId]),
    countRows(client, 'follows', 'follower_id', [userId]),
    client
      .from('generations')
      .select('id', { count: 'exact', head: true })
      .in('user_id', memberIds)
      .gte('created_at', thirtyDaysAgo),
    // Not get_user_ai_usage_cost_total: that sums ai_usage_events alone, the
    // prompt enhancer's charges, and left every generation out of the figure.
    readLifetimeCreditsSpent(client, memberIds),
    client
      .from('transactions')
      .select('id, status, amount, credits, created_at, razorpay_payment_id')
      .in('user_id', memberIds)
      // A mobile IAP writes BOTH a mobile_store_transactions row and a
      // mirrored transactions ledger row (linked by source_record_id). Without
      // this filter the same purchase appears twice in a user's history, and
      // the ledger copy is mislabelled as a web Razorpay payment.
      .is('mobile_product_id', null)
      .order('created_at', { ascending: false })
      .limit(25),
    client
      .from('mobile_store_transactions')
      .select(`id, status, credits, created_at, product_id, provider, ${ADMIN_STORE_CHARGE_COLUMNS}`)
      .in('user_id', memberIds)
      .order('created_at', { ascending: false })
      .limit(25),
    client
      .from('credit_grants')
      .select('id, program_key, amount, promotional_amount, source_surface, claimed_at')
      .in('user_id', memberIds)
      .order('claimed_at', { ascending: false })
      .limit(25),
    client
      .from('creator_resource_wallets')
      .select('available_token_subunits, lifetime_earned_token_subunits, lifetime_refunded_token_subunits')
      .eq('user_id', userId)
      .maybeSingle(),
  ]);

  // A failed read is unknown support data, not an empty history or zero money.
  for (const result of [
    authUser, recentGenerationsCount,
    transactionsResult, mobileTransactionsResult, grantsResult, walletResult,
  ]) {
    if (result.error) throw result.error;
  }

  const purchases: AdminUserDetail['purchases'] = [
    ...((transactionsResult.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      kind: 'razorpay' as const,
      status: String(row.status ?? ''),
      amountSubunits: typeof row.amount === 'number' ? row.amount : null,
      // Web credit purchases are Razorpay, which this product bills in INR.
      currency: 'INR',
      credits: typeof row.credits === 'number' ? row.credits : null,
      createdAt: String(row.created_at ?? ''),
      reference: (row.razorpay_payment_id as string | null) ?? null,
    })),
    ...((mobileTransactionsResult.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      kind: 'mobile-iap' as const,
      status: String(row.status ?? ''),
      ...readAdminStoreCharge(row),
      isTest: row.is_test === true,
      credits: typeof row.credits === 'number' ? row.credits : null,
      createdAt: String(row.created_at ?? ''),
      reference: (row.product_id as string | null) ?? null,
    })),
  ].sort((left, right) => right.createdAt.localeCompare(left.createdAt)).slice(0, 30);

  const person = listed.users[0];
  if (!person) throw new Error('admin_list_users did not return this account.');

  const walletRow = walletResult.data as Record<string, unknown> | null;

  return {
    profile: {
      id: profile.id as string,
      username: (profile.username as string | null) ?? null,
      displayName: (profile.display_name as string | null) ?? null,
      avatarUrl: (profile.avatar_url as string | null) ?? null,
      credits: (profile.credits as number | null) ?? 0,
      promotionalCredits: (profile.promotional_credits as number | null) ?? 0,
      createdAt: (profile.created_at as string | null) ?? null,
      bio: (profile.bio as string | null) ?? null,
      location: (profile.location as string | null) ?? null,
      websiteUrl: (profile.website_url as string | null) ?? null,
    },
    email: authUser?.data?.user?.email ?? null,
    lastSignInAt: authUser?.data?.user?.last_sign_in_at ?? null,
    emailConfirmedAt: authUser?.data?.user?.email_confirmed_at ?? null,
    accountKind: authUser?.data?.user?.is_anonymous === true ? 'guest' : 'registered',
    linkedToUserId: (profile.merged_into_user_id as string | null) ?? null,
    memberIds,
    lastActiveAt: person.lastActiveAt,
    joinedOn: person.joinedOn,
    counts: {
      generations: person.generationCount,
      failedGenerations: person.failedGenerationCount,
      posts: postsCount,
      publicPosts: person.publicPostCount,
      followers: followersCount,
      following: followingCount,
      openReportsAgainst: person.openReportCount,
    },
    spend: {
      lifetimeCreditsSpent: lifetimeSpend.credits,
      lifetimeCreditsSpentComplete: lifetimeSpend.complete,
      generationsLast30Days: recentGenerationsCount.count ?? 0,
    },
    purchases,
    creditGrants: ((grantsResult.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      programKey: String(row.program_key ?? ''),
      amount: Number(row.amount ?? 0),
      promotionalAmount: Number(row.promotional_amount ?? 0),
      sourceSurface: String(row.source_surface ?? ''),
      claimedAt: String(row.claimed_at ?? ''),
    })),
    wallet: walletRow
      ? {
          availableTokenSubunits: Number(walletRow.available_token_subunits ?? 0),
          lifetimeEarnedTokenSubunits: Number(walletRow.lifetime_earned_token_subunits ?? 0),
          lifetimeRefundedTokenSubunits: Number(walletRow.lifetime_refunded_token_subunits ?? 0),
        }
      : null,
  };
}
