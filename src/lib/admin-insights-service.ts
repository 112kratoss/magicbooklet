import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { adminWindowSince, type AdminWindow } from '@/lib/admin-filter-params';
import { listAdminOwnAccounts, type AdminOwnAccount } from '@/lib/admin-own-account-service';
import { fetchSearchQueryReport, type SearchQueryReportRow } from '@/lib/search-query-report';

/**
 * How the last week, month or quarter went, against the same stretch before it
 * (/admin/insights). The counting is SQL (migration `…_admin_insights.sql`):
 * over people, a guest with the account it became, and without our own accounts.
 *
 * A period is the console's own window, counted back from now to the hour, so a
 * figure here is the one its filter lists. Days are India's, which leaves the
 * first and the last of them in part.
 */

export const ADMIN_INSIGHT_WINDOWS = ['7d', '30d', '90d'] as const satisfies readonly AdminWindow[];
export type AdminInsightWindow = (typeof ADMIN_INSIGHT_WINDOWS)[number];
export const ADMIN_INSIGHT_DAYS: Record<AdminInsightWindow, 7 | 30 | 90> = { '7d': 7, '30d': 30, '90d': 90 };

const FIGURES = {
  newAccounts: 'new_accounts',
  newAccountsApp: 'new_accounts_app',
  newAccountsWeb: 'new_accounts_web',
  activeAccounts: 'active_accounts',
  makers: 'makers',
  creations: 'creations',
  failedCreations: 'failed_creations',
  creditsSpent: 'credits_spent',
  posters: 'posters',
  publicPosts: 'public_posts',
  webCheckouts: 'web_checkouts',
  webCheckoutsPaid: 'web_checkouts_paid',
  appPurchases: 'app_purchases',
} as const;
export type AdminInsightFigures = Record<keyof typeof FIGURES, number>;

export type AdminInsightDay = AdminInsightFigures & {
  /** India's, as `2026-12-25`. */
  day: string;
  /** The period starts or ends inside it. */
  inPart: boolean;
};

export type AdminModelUsage = {
  model: string | null;
  runs: number;
  runsBefore: number;
  failed: number;
  people: number;
  creditsSpent: number;
  /** Half of the finished runs took less; null when none finished. */
  typicalSeconds: number | null;
};

export const ADMIN_FEATURES = [
  'templates', 'studios', 'enhance', 'workflows', 'layouts', 'remixes', 'recipes',
  'comments', 'saves', 'follows', 'shares', 'invites', 'agents', 'support',
] as const;
export type AdminFeature = (typeof ADMIN_FEATURES)[number];

export type AdminInsights = {
  window: AdminInsightWindow;
  now: AdminInsightFigures;
  before: AdminInsightFigures;
  days: AdminInsightDay[];
  /**
   * When opening the app or the site was first recorded. Before it only what
   * people did counts as active, so a period from before cannot be compared.
   */
  opensRecordedSince: string | null;
  /** False when some of the period before came first. */
  activeIsComparable: boolean;
  steps: {
    joined: number;
    made: number;
    gotOne: number;
    posted: number;
    openedCheckout: number;
    paid: number;
    /** Of those who joined, the ones who have had a day since. */
    hadLaterDay: number;
    cameBack: number;
  };
  models: AdminModelUsage[];
  /** `usesBefore` is null when what was recorded then has been deleted since. */
  features: Array<{ feature: AdminFeature; people: number; uses: number; usesBefore: number | null }>;
  searches: {
    total: number;
    foundNothing: number;
    /** Searches whose app or page can say whether a result was opened. */
    reporting: number;
    openedNothing: number;
    topFoundNothing: SearchQueryReportRow[];
    topOpenedNothing: SearchQueryReportRow[];
  };
  ownAccounts: AdminOwnAccount[];
};

const SEARCH_ROWS = 10;
/** `prune_post_share_events` deletes a share this many days on: what came before would read as nobody sharing. */
const SHARES_KEPT_DAYS = 90;
const INDIA_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

function indiaDay(time: number): string {
  return new Date(time + INDIA_OFFSET_MS).toISOString().slice(0, 10);
}

/** Every India day the period touches, whether or not anything happened on it. */
export function indiaDaysBetween(since: Date, until: Date): Array<{ day: string; inPart: boolean }> {
  const days: Array<{ day: string; inPart: boolean }> = [];
  let start = Math.floor((since.getTime() + INDIA_OFFSET_MS) / DAY_MS) * DAY_MS - INDIA_OFFSET_MS;
  for (; start < until.getTime(); start += DAY_MS) {
    days.push({ day: indiaDay(start), inPart: start < since.getTime() || start + DAY_MS > until.getTime() });
  }
  return days;
}

function count(value: unknown): number {
  return Number(value ?? 0);
}

function readFigures(row: Record<string, unknown> | undefined): AdminInsightFigures {
  return Object.fromEntries(
    Object.entries(FIGURES).map(([name, column]) => [name, count(row?.[column])]),
  ) as AdminInsightFigures;
}

export async function collectAdminInsights(
  client: SupabaseClient,
  options: { window?: AdminInsightWindow; includeOwn?: boolean; now?: Date } = {},
): Promise<AdminInsights> {
  const window = options.window ?? '7d';
  const until = options.now ?? new Date();
  const since = new Date(adminWindowSince(window, until) as string);
  const span = {
    p_since: since.toISOString(),
    p_until: until.toISOString(),
    p_include_own: options.includeOwn ?? false,
  };
  const searchPeriod = { days: ADMIN_INSIGHT_DAYS[window], limit: SEARCH_ROWS };

  const [figures, steps, models, features, firstOpen, foundNothing, openedNothing, ownAccounts] = await Promise.all([
    client.rpc('admin_insights', span),
    client.rpc('admin_new_account_steps', span),
    client.rpc('admin_model_usage', span),
    client.rpc('admin_feature_usage', span),
    client
      .from('onboarding_events')
      .select('created_at')
      .eq('event_name', 'app_opened')
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle(),
    fetchSearchQueryReport(client, searchPeriod),
    fetchSearchQueryReport(client, { ...searchPeriod, order: 'unopened' }),
    listAdminOwnAccounts(client),
  ]);
  for (const result of [figures, steps, models, features, firstOpen]) {
    if (result.error) throw result.error;
  }

  const rows = (figures.data ?? []) as Array<Record<string, unknown>>;
  const byDay = new Map(rows.filter((row) => row.day).map((row) => [String(row.day), row]));
  const step = ((steps.data ?? []) as Array<Record<string, unknown>>)[0];
  const opensRecordedSince = (firstOpen.data?.created_at as string | undefined) ?? null;
  const startOfBefore = 2 * since.getTime() - until.getTime();

  return {
    window,
    now: readFigures(rows.find((row) => !row.day && row.is_previous !== true)),
    before: readFigures(rows.find((row) => !row.day && row.is_previous === true)),
    days: indiaDaysBetween(since, until).map((entry) => ({ ...entry, ...readFigures(byDay.get(entry.day)) })),
    opensRecordedSince,
    activeIsComparable: opensRecordedSince !== null && Date.parse(opensRecordedSince) <= startOfBefore,
    steps: {
      joined: count(step?.joined),
      made: count(step?.made),
      gotOne: count(step?.got_one),
      posted: count(step?.posted),
      openedCheckout: count(step?.opened_checkout),
      paid: count(step?.paid),
      hadLaterDay: count(step?.had_later_day),
      cameBack: count(step?.came_back),
    },
    models: ((models.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      model: (row.model as string | null) ?? null,
      runs: count(row.runs),
      runsBefore: count(row.runs_before),
      failed: count(row.failed),
      people: count(row.people),
      creditsSpent: count(row.credits_spent),
      typicalSeconds: row.typical_seconds === null || row.typical_seconds === undefined ? null : Number(row.typical_seconds),
    })),
    features: ((features.data ?? []) as Array<Record<string, unknown>>)
      .filter((row) => (ADMIN_FEATURES as readonly string[]).includes(String(row.feature)))
      .map((row) => ({
        feature: row.feature as AdminFeature,
        people: count(row.people),
        uses: count(row.uses),
        usesBefore: row.feature === 'shares' && 2 * ADMIN_INSIGHT_DAYS[window] > SHARES_KEPT_DAYS
          ? null
          : count(row.uses_before),
      })),
    searches: {
      // Every row carries the period's totals.
      total: foundNothing[0]?.totalSearches ?? 0,
      foundNothing: foundNothing[0]?.totalZeroResultSearches ?? 0,
      reporting: foundNothing[0]?.totalReportingSearches ?? 0,
      openedNothing: foundNothing[0]?.totalUnopenedSearches ?? 0,
      topFoundNothing: foundNothing.filter((row) => row.zeroResultSearches > 0),
      topOpenedNothing: openedNothing.filter((row) => row.unopenedSearches > 0),
    },
    ownAccounts,
  };
}
