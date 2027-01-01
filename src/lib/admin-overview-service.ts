import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { CREDIT_COVER_ACTIVE_DAYS, judgeCreditCover, type AdminCreditCover } from '@/lib/admin-credit-cover';
import { CREDIT_UNLOCK_ORDER_PREFIXES } from '@/lib/admin-revenue-service';
import { collectBackendModerationHealth, type BackendModerationHealth } from '@/lib/backend-moderation-health';
import { collectBackendOpsDashboard, type BackendOpsDashboard } from '@/lib/backend-ops-dashboard';
import {
  collectGenerationOutputImportFailures,
  type GenerationOutputImportFailureStatus,
} from '@/lib/generation-output-import-alert';
import { GENERATION_OUTPUT_IMPORT_GIVE_UP_AFTER_HOURS } from '@/lib/generation-output-import-window';
import {
  KIE_BALANCE_CHECK_FAILURE_LIMIT,
  collectKieBalanceStatus,
  type KieBalanceStatus,
} from '@/lib/kie-account-balance-alert';
import {
  PAYMENT_CAPTURE_ANOMALY_ALERT_LOOKBACK_HOURS,
  collectPaymentCaptureAnomalies,
  type PaymentCaptureAnomalyStatus,
} from '@/lib/payment-capture-anomalies';

/**
 * The admin Overview reuses the existing `/api/ops/backend-dashboard` collector
 * rather than re-deriving health. Those thresholds are already unit-tested and
 * drive the external watchdog, so a second implementation here would be a
 * second source of truth that could disagree with the alert that pages someone.
 */

/** One thing waiting on the operator. */
export type AdminOverviewNeed = {
  key: 'payments' | 'kie' | 'imports' | 'reports' | 'support' | 'contact' | 'payouts' | 'referrals';
  title: string;
  detail: string;
  /** Where it is dealt with; none when that is outside the console. */
  href?: string;
  urgent: boolean;
  /** A queue's length and how long its oldest has waited. The page says it in words. */
  waiting?: { count: number; seconds: number };
};

/** `Previous` is the same stretch of time just before, for the page to compare. */
export type AdminOverviewCounters = {
  /**
   * Registered accounts only. `profiles` holds one row per auth identity, and
   * most of those are anonymous guests — the app mints one on first launch, and
   * a reinstall mints another — so counting the table wholesale reported 93
   * users against a true 28. Guests are surfaced separately rather than dropped.
   */
  totalUsers: number;
  newUsers7d: number;
  newUsersPrevious7d: number;
  guestSessions: number;
  newGuestSessions7d: number;
  totalPosts: number;
  newPosts7d: number;
  newPostsPrevious7d: number;
  generations24h: number;
  generationsPrevious24h: number;
  failedGenerations24h: number;
  failedGenerationsPrevious24h: number;
  /** Paid on the web. */
  paidOrders30d: number;
  /** Bought in the app. */
  appOrders30d: number;
};

export type AdminOverview = {
  /** Only what is waiting, most urgent first. */
  needs: AdminOverviewNeed[];
  counters: AdminOverviewCounters;
  credits: AdminCreditCover;
  dashboard: BackendOpsDashboard | null;
  dashboardError: string | null;
};

/** How many wait, and how long the oldest has. */
type Queue = { count: number; seconds?: number };

const DAY_MS = 24 * 60 * 60 * 1000;

const HEAD = { count: 'exact', head: true } as const;

/** Order references that are not a sale on the web: an app purchase's mirror, and what credits unlocked. */
const NOT_A_WEB_SALE = ['mobile_', ...CREDIT_UNLOCK_ORDER_PREFIXES]
  .map((prefix) => `${prefix.replaceAll('_', '\\_')}%`);

type Counted = { count: number | null; error: unknown };

function countIn({ count, error }: Counted): number {
  if (error) throw error;
  // A head read answered 404 carries no error, only no count.
  if (count === null) throw new Error('A figure on the Overview could not be counted.');
  return count;
}

async function countOf(query: PromiseLike<Counted>): Promise<number> {
  return countIn(await query);
}

/** Reads a queue's oldest row, whose exact count is the queue's length. */
async function readQueue(
  oldest: PromiseLike<Counted & { data: Array<{ since: string | null }> | null }>,
  now: Date,
): Promise<Queue> {
  const answer = await oldest;
  const since = answer.data?.[0]?.since;
  return {
    count: countIn(answer),
    seconds: since ? Math.max(0, (now.getTime() - Date.parse(since)) / 1000) : undefined,
  };
}

function queueNeed(
  { count, seconds }: Queue,
  { one, many, urgent = false, ...need }: {
    one: string;
    many: string;
    urgent?: boolean;
  } & Pick<AdminOverviewNeed, 'key' | 'detail' | 'href'>,
): AdminOverviewNeed | null {
  if (count === 0) return null;
  return {
    ...need,
    title: `${count.toLocaleString()} ${count === 1 ? one : many}`,
    urgent,
    waiting: seconds === undefined ? undefined : { count, seconds },
  };
}

/** A check that could not be made is said, so that silence always means nothing is waiting. */
const unread = (key: AdminOverviewNeed['key'], title: string): AdminOverviewNeed => ({
  key,
  title,
  detail: 'Something may be waiting. Open this page again, and tell a developer if this stays.',
  urgent: false,
});

function paymentsNeed(status: PaymentCaptureAnomalyStatus): AdminOverviewNeed | null {
  if (!status.available) return unread('payments', 'Payments could not be checked');
  // A payment is on record once for each reason it was refused.
  const ids = [...new Set(status.payments.map((payment) => payment.paymentId))];
  if (ids.length === 0) return null;
  const one = ids.length === 1;
  return {
    key: 'payments',
    title: `${ids.length}${status.truncated ? '+' : ''} ${one ? 'payment was' : 'payments were'} taken and gave nothing`,
    // Revenue cannot say which: an order, where there is one, never learned of its payment.
    detail: `Credit or refund ${one ? 'it' : 'each one'}. In Razorpay ${one ? 'it is' : 'they are'} ${ids.slice(0, 3).join(', ')}${ids.length > 3 ? ' and more' : ''}. `
      + `This stays for ${PAYMENT_CAPTURE_ANOMALY_ALERT_LOOKBACK_HOURS / 24} days, settled or not.`,
    href: '/admin/revenue?show=all',
    urgent: true,
  };
}

function kieNeed(status: KieBalanceStatus): AdminOverviewNeed | null {
  if (!status.available) return unread('kie', 'The Kie balance could not be checked');

  const credits = (value: number) => Math.floor(value).toLocaleString();
  if (status.episodeLevel === 'exhausted') {
    return {
      key: 'kie',
      title: 'The Kie balance is used up',
      detail: 'New generations are refused and refunded until you top up. '
        + `This goes away at the hourly check once the balance is back at ${credits(status.recoveryCredits)}.`,
      urgent: true,
    };
  }

  // A check also counts as failed when only the message about it could not be sent.
  const unreadable = status.consecutiveFailures >= KIE_BALANCE_CHECK_FAILURE_LIMIT
    && status.lastCheckError !== 'alert_delivery_failed';
  if (status.episodeLevel === 'low') {
    const left = status.credits === null ? 'The last reading is missing' : `${credits(status.credits)} credits left`;
    const line = status.credits !== null && status.credits >= status.thresholdCredits
      ? `the alert goes away at ${credits(status.recoveryCredits)}`
      : `the alert is at ${credits(status.thresholdCredits)}`;
    return {
      key: 'kie',
      title: 'The Kie balance is low',
      detail: `${left}; ${line}.${unreadable ? ' The checks since then failed, so it may be lower.' : ''}`,
      urgent: false,
    };
  }
  if (unreadable) {
    return {
      key: 'kie',
      title: 'The Kie balance cannot be read',
      detail: `The last ${status.consecutiveFailures.toLocaleString()} checks failed, so a low balance would go unnoticed. Look at it on Kie’s own site.`,
      urgent: false,
    };
  }
  return null;
}

function importsNeed(status: GenerationOutputImportFailureStatus): AdminOverviewNeed | null {
  // A full sample of ones that have ended says nothing of those past it.
  if (!status.available || (status.count === 0 && status.truncated)) {
    return unread('imports', 'Finished generations could not be checked');
  }
  if (status.count === 0) return null;
  return {
    key: 'imports',
    title: `${status.count.toLocaleString()}${status.truncated ? '+' : ''} finished ${status.count === 1 ? 'generation' : 'generations'} could not be saved`,
    // The list it opens holds everything still running, these among them.
    detail: `Tell a developer. Each shows as running and is tried again about once an hour, and is refunded ${GENERATION_OUTPUT_IMPORT_GIVE_UP_AFTER_HOURS} hours after it finished.`,
    href: '/admin/generations?status=running',
    urgent: true,
  };
}

function reportsNeed({ queue, policy }: BackendModerationHealth): AdminOverviewNeed | null {
  const minutes = queue.oldestAgeMinutes;
  return queueNeed({ count: queue.totalOpenCount, seconds: minutes === null ? undefined : minutes * 60 }, {
    key: 'reports',
    one: 'report is open',
    many: 'reports are open',
    detail: `Look at each within ${policy.ageWarningMinutes / 60} hours, and decide it within ${policy.ageDegradedMinutes / 60}.`,
    href: '/admin/moderation',
    urgent: minutes !== null && minutes >= policy.ageWarningMinutes,
  });
}

export async function collectAdminOverview(
  client: SupabaseClient,
  options: { now?: Date } = {},
): Promise<AdminOverview> {
  const now = options.now ?? new Date();
  const daysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS).toISOString();

  // `is_anonymous` lives on auth.users, which PostgREST does not expose, so
  // the registered/guest split comes from a SECURITY DEFINER function rather
  // than a count over `profiles`.
  const population = async (since: string) => {
    const { data, error } = await client.rpc('admin_user_population_counts', { p_since: since });
    if (error) throw error;
    return (data ?? {}) as Record<string, number | undefined>;
  };
  const heldCredits = async () => {
    const { data, error } = await client.rpc('admin_credit_totals', { p_active_since: daysAgo(CREDIT_COVER_ACTIVE_DAYS) });
    if (error) throw error;
    const totals = (data ?? {}) as Record<string, number | undefined>;
    return { held: Number(totals.held ?? 0), heldActive: Number(totals.held_active ?? 0) };
  };
  const posts = () => client.from('posts').select('id', HEAD);
  const generations = () => client.from('generations').select('id', HEAD);
  const failed = () => generations().eq('status', 'failed');
  // Revenue lists these among the paid orders, so the figure that opens it counts them.
  const soldOnTheWeb = (table: 'marketplace_orders' | 'post_resource_bundle_orders') => NOT_A_WEB_SALE.reduce(
    (query, reference) => query.not('razorpay_order_id', 'like', reference),
    client.from(table).select('id', HEAD).eq('status', 'paid').gt('amount_subunits', 0).gte('created_at', daysAgo(30)),
  );

  const [
    { dashboard, dashboardError },
    week,
    fortnight,
    held,
    totalPosts,
    newPosts7d,
    newPostsPrevious7d,
    generations24h,
    generationsPrevious24h,
    failedGenerations24h,
    failedGenerationsPrevious24h,
    creditPacks,
    assets,
    bundles,
    appOrders30d,
    payments,
    imports,
    moderation,
    support,
    contact,
    payouts,
    referrals,
  ] = await Promise.all([
    // The dashboard aggregates several collectors; a failure in one should
    // degrade the panel, not blank out the counters beside it.
    collectBackendOpsDashboard(client, { now }).then(
      (collected) => ({ dashboard: collected, dashboardError: null as string | null }),
      (error: unknown) => ({
        dashboard: null,
        dashboardError: error instanceof Error ? error.message : String(error),
      }),
    ),
    population(daysAgo(7)),
    population(daysAgo(14)),
    heldCredits(),
    countOf(posts()),
    countOf(posts().gte('created_at', daysAgo(7))),
    countOf(posts().gte('created_at', daysAgo(14)).lt('created_at', daysAgo(7))),
    countOf(generations().gte('created_at', daysAgo(1))),
    countOf(generations().gte('created_at', daysAgo(2)).lt('created_at', daysAgo(1))),
    countOf(failed().gte('created_at', daysAgo(1))),
    countOf(failed().gte('created_at', daysAgo(2)).lt('created_at', daysAgo(1))),
    countOf(client
      .from('transactions')
      .select('id', HEAD)
      .eq('status', 'success')
      // Mobile credit purchases mirror this ledger but belong to the IAP rail.
      .is('mobile_product_id', null)
      // Dev-era test-mode purchases charged 1–5 rupees for a full credit pack;
      // counting them here would report eight paid orders against one real sale.
      .eq('is_test', false)
      .gte('created_at', daysAgo(30))),
    countOf(soldOnTheWeb('marketplace_orders')),
    countOf(soldOnTheWeb('post_resource_bundle_orders')),
    countOf(client
      .from('mobile_store_transactions')
      .select('id', HEAD)
      .eq('status', 'active')
      // Neither a test purchase nor one the store charged nothing for is money.
      .eq('is_test', false)
      .neq('provider', 'sandbox')
      .or('store_reported_price.is.null,store_reported_price.neq.0')
      .gte('created_at', daysAgo(30))),
    collectPaymentCaptureAnomalies(client, now),
    collectGenerationOutputImportFailures(client, now),
    collectBackendModerationHealth(client, now),
    readQueue(client
      .from('support_conversations')
      .select('since:last_user_message_at', { count: 'exact' })
      .eq('awaiting_reply', true)
      .order('last_user_message_at', { ascending: true })
      .limit(1), now),
    readQueue(client
      .from('contact_messages')
      .select('since:created_at', { count: 'exact' })
      .is('handled_at', null)
      .order('created_at', { ascending: true })
      .limit(1), now),
    readQueue(client
      .from('creator_payout_requests')
      .select('since:requested_at', { count: 'exact' })
      .eq('status', 'requested')
      .order('requested_at', { ascending: true })
      .limit(1), now),
    // A real friend on a shared device is held here until an operator decides either way.
    countOf(client
      .from('referral_attributions')
      .select('id', HEAD)
      .eq('reward_state', 'blocked')
      .eq('reward_state_source', 'system')),
  ]);

  const kieBalance = dashboard?.kieBalance ?? await collectKieBalanceStatus(client);

  const needs: Array<AdminOverviewNeed | null> = [
    paymentsNeed(payments),
    kieNeed(kieBalance),
    importsNeed(imports),
    reportsNeed(moderation),
    queueNeed(support, {
      key: 'support',
      one: 'support chat is waiting for a reply',
      many: 'support chats are waiting for a reply',
      detail: 'Reply, or mark it resolved.',
      href: '/admin/support',
    }),
    queueNeed(contact, {
      key: 'contact',
      one: 'message from the contact form is not handled',
      many: 'messages from the contact form are not handled',
      detail: 'Answer by email, then mark it handled.',
      href: '/admin/support#contact',
    }),
    queueNeed(payouts, {
      key: 'payouts',
      one: 'creator is waiting to be paid',
      many: 'creators are waiting to be paid',
      detail: 'Send the money and mark it paid, or reject the request.',
      href: '/admin/payouts',
    }),
    queueNeed({ count: referrals }, {
      key: 'referrals',
      one: 'blocked referral has not been looked at',
      many: 'blocked referrals have not been looked at',
      // The list it opens holds the ones an operator blocked as well.
      detail: 'The abuse guard can catch a real friend too: unblock it or keep it blocked. In the list, look for “Guard”.',
      href: '/admin/referrals?state=blocked',
    }),
  ];

  return {
    needs: needs
      .filter((need) => need !== null)
      .sort((left, right) => Number(right.urgent) - Number(left.urgent)),
    counters: {
      totalUsers: week.registered_total ?? 0,
      newUsers7d: week.registered_since ?? 0,
      newUsersPrevious7d: Math.max(0, (fortnight.registered_since ?? 0) - (week.registered_since ?? 0)),
      guestSessions: week.guest_total ?? 0,
      newGuestSessions7d: week.guest_since ?? 0,
      totalPosts,
      newPosts7d,
      newPostsPrevious7d,
      generations24h,
      generationsPrevious24h,
      failedGenerations24h,
      failedGenerationsPrevious24h,
      paidOrders30d: creditPacks + assets + bundles,
      appOrders30d,
    },
    credits: judgeCreditCover(held, kieBalance, now),
    dashboard,
    dashboardError,
  };
}
