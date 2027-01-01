import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';
import { readBoundedAdminRows } from '@/lib/admin-bounded-query';
import { loadAdminOwnUserIds } from '@/lib/admin-own-account-service';
import { ADMIN_STORE_CHARGE_COLUMNS, readAdminStoreCharge } from '@/lib/admin-store-charge';

/**
 * Read models for the admin Revenue area.
 *
 * Money crosses four rails: web credit purchases (`transactions`), mobile IAP
 * (`mobile_store_transactions`), marketplace asset sales (`marketplace_orders`),
 * and post resource bundles (`post_resource_bundle_orders`). They are reported
 * side by side rather than summed into one number — the currencies and
 * settlement semantics differ, and a single blended total would be misleading.
 *
 * IMPORTANT: the rails are not disjoint in the database. A mobile in-app
 * purchase writes BOTH a `mobile_store_transactions` row and a `transactions`
 * row, linked by `mobile_store_transactions.source_record_id`, with
 * `transactions.mobile_product_id` set on the credit ledger side. Counting
 * `transactions` wholesale therefore double-counts every mobile purchase, so
 * the web rail explicitly excludes rows carrying a `mobile_product_id`.
 * Marketplace and legacy bundle IAPs likewise mirror their orders. Exclude
 * their reserved literal `mobile_` order prefix before pagination, including
 * sandbox mirrors whose receipts are excluded from the mobile rail entirely.
 */

export type AdminRevenueWindow = 7 | 30 | 90;

export type AdminRevenueCurrencyTotal = {
  currency: string;
  grossSubunits: number;
  succeededCount: number;
};

export type AdminRevenueRail = {
  key: 'razorpay-credits' | 'mobile-iap' | 'marketplace' | 'resource-bundles';
  label: string;
  succeededCount: number;
  /**
   * Settled at no charge: a free recipe or asset unlock writes a $0 'paid'
   * order. Kept out of `succeededCount` and gross, which count money.
   */
  freeCount: number;
  /**
   * Settled with credits: a credit unlock writes a 'paid' order carrying the
   * price in USD cents. The money came in when the credits were bought, so it
   * is kept out of `succeededCount` and gross too.
   */
  creditCount: number;
  pendingCount: number;
  failedCount: number;
  /**
   * Deliberately a per-currency breakdown rather than a single `grossSubunits`.
   * `post_resource_bundle_orders` already carries both INR and USD in
   * production, so one summed figure would add rupees to dollars and report a
   * number that means nothing.
   */
  totalsByCurrency: AdminRevenueCurrencyTotal[];
  /** Paid app purchases in the totals at our INR list price, the store's own not being on file. */
  listPriceCount: number;
  creditsIssued: number | null;
};

/**
 * Which orders the list shows. `money` is every order that is or was to be paid
 * with money, paid or not: a free recipe unlock writes a $0 'paid' order, and
 * some 150 a month of those buried the few real sales. `unpaid` is a checkout
 * opened and not paid; money refused or given back is `failed`. `web` and `app`
 * are what Insights counts as web checkouts, paid or not, and as app purchases.
 */
export const ADMIN_REVENUE_ORDER_VIEWS = ['money', 'paid', 'unpaid', 'failed', 'web', 'app', 'unlocks', 'all'] as const;
export type AdminRevenueOrderView = (typeof ADMIN_REVENUE_ORDER_VIEWS)[number];

export type AdminRevenueOrder = {
  id: string;
  /** A free or credit unlock: an order row that is not a sale. */
  isUnlock: boolean;
  rail: AdminRevenueRail['key'];
  status: string;
  amountSubunits: number | null;
  currency: string;
  /** The buyer's, as RevenueCat reports it. Only an app purchase carries one. */
  country?: string | null;
  /** An app purchase shown at our list price, the store's own not being on file. */
  atListPrice?: boolean;
  userId: string | null;
  createdAt: string;
  reference: string | null;
};

export type AdminRevenueReport = {
  windowDays: AdminRevenueWindow;
  since: string;
  rails: AdminRevenueRail[];
  /** How many people the `unpaid` orders belong to. A deleted account's order names nobody. */
  unpaidPeople: number;
  recentOrders: AdminRevenueOrder[];
  /** Orders across all rails in the window that the chosen view lists, so a pager knows its bounds. */
  orderTotal: number;
  orderOffset: number;
  orderPageSize: number;
  /**
   * True when a rail returned a full page at the per-rail fetch cap, meaning
   * the window holds more orders than were loaded. The rail summary counts and
   * `orderTotal` are then both understatements, and saying so beats printing a
   * total that quietly stopped counting.
   */
  ordersTruncated: boolean;
  creatorPayouts: {
    walletCount: number;
    availableTokenSubunits: number;
    lifetimeEarnedTokenSubunits: number;
  };
};

/** Per-rail row cap. High enough that hitting it is itself worth reporting. */
const RAIL_FETCH_LIMIT = 2000;
const DEFAULT_ORDER_PAGE_SIZE = 60;

/**
 * The order references a credit unlock writes ('credits_bundle_'; 'credits_asset_'
 * on purchases copied from the legacy marketplace), as the unlock library
 * (`viewer-unlocks.ts`) and `list_credit_history` read them.
 */
export const CREDIT_UNLOCK_ORDER_PREFIXES = ['credits_bundle_', 'credits_asset_'];

function isCreditUnlockOrder(orderReference: unknown): boolean {
  return typeof orderReference === 'string'
    && CREDIT_UNLOCK_ORDER_PREFIXES.some((prefix) => orderReference.startsWith(prefix));
}

const SUCCESS_STATUSES = new Set(['success', 'paid', 'completed', 'succeeded', 'active']);
// `revoked` is a purchase the App Store or Google Play refunded.
const FAILURE_STATUSES = new Set(['failed', 'cancelled', 'canceled', 'refunded', 'reversed', 'revoked', 'expired']);

function classify(status: string): 'succeeded' | 'failed' | 'pending' {
  const normalized = status.toLowerCase();
  if (SUCCESS_STATUSES.has(normalized)) return 'succeeded';
  if (FAILURE_STATUSES.has(normalized)) return 'failed';
  return 'pending';
}

function summarizeRail(
  key: AdminRevenueRail['key'],
  label: string,
  rows: Array<{
    status: string;
    amountSubunits: number | null;
    currency: string;
    credits?: number | null;
    paidWithCredits?: boolean;
    atListPrice?: boolean;
  }>,
): AdminRevenueRail {
  let succeededCount = 0;
  let freeCount = 0;
  let creditCount = 0;
  let pendingCount = 0;
  let failedCount = 0;
  let listPriceCount = 0;
  let creditsIssued = 0;
  let sawCredits = false;
  const byCurrency = new Map<string, AdminRevenueCurrencyTotal>();

  for (const row of rows) {
    const outcome = classify(row.status);
    if (outcome === 'succeeded' && row.amountSubunits === 0) {
      freeCount += 1;
    } else if (outcome === 'succeeded' && row.paidWithCredits) {
      creditCount += 1;
    } else if (outcome === 'succeeded') {
      succeededCount += 1;
      if (row.atListPrice) listPriceCount += 1;

      // Only settled money counts toward gross; pending intents routinely never
      // complete and would inflate the figure.
      const currency = row.currency || 'INR';
      const existing = byCurrency.get(currency)
        ?? { currency, grossSubunits: 0, succeededCount: 0 };
      existing.grossSubunits += row.amountSubunits ?? 0;
      existing.succeededCount += 1;
      byCurrency.set(currency, existing);

      if (typeof row.credits === 'number') {
        creditsIssued += row.credits;
        sawCredits = true;
      }
    } else if (outcome === 'failed') {
      failedCount += 1;
    } else {
      pendingCount += 1;
    }
  }

  return {
    key,
    label,
    succeededCount,
    freeCount,
    creditCount,
    pendingCount,
    failedCount,
    // The currency most orders came in leads the card: amounts in two currencies do not compare.
    totalsByCurrency: [...byCurrency.values()].sort((left, right) => (
      right.succeededCount - left.succeededCount || right.grossSubunits - left.grossSubunits
    )),
    listPriceCount,
    creditsIssued: sawCredits ? creditsIssued : null,
  };
}

export async function collectAdminRevenueReport(
  client: SupabaseClient,
  options: {
    windowDays?: AdminRevenueWindow;
    now?: Date;
    orderOffset?: number;
    orderPageSize?: number;
    orderView?: AdminRevenueOrderView;
    /** Leaves out what our own accounts bought. */
    withoutOwn?: boolean;
  } = {},
): Promise<AdminRevenueReport> {
  const windowDays = options.windowDays ?? 30;
  const orderPageSize = Math.min(Math.max(options.orderPageSize ?? DEFAULT_ORDER_PAGE_SIZE, 1), 200);
  const orderOffset = Math.max(options.orderOffset ?? 0, 0);
  const now = options.now ?? new Date();
  const since = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000).toISOString();

  const [
    creditTransactions,
    mobileTransactions,
    marketplaceOrders,
    bundleOrders,
    wallets,
    ownUserIds,
  ] = await Promise.all([
    readBoundedAdminRows((from, to) => client
      .from('transactions')
      .select('id, user_id, status, amount, credits, currency, created_at, razorpay_payment_id', { count: 'exact' })
      // Mobile purchases also land here; they are reported on the mobile rail
      // from `mobile_store_transactions` instead. See the module comment.
      .is('mobile_product_id', null)
      // Dev-era test-mode purchases charged 1–5 rupees for a full credit pack.
      // The mobile rail already drops its sandbox equivalent just below.
      .eq('is_test', false)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to), RAIL_FETCH_LIMIT),
    readBoundedAdminRows((from, to) => client
      .from('mobile_store_transactions')
      .select(`id, user_id, status, credits, created_at, product_id, ${ADMIN_STORE_CHARGE_COLUMNS}`, { count: 'exact' })
      // Test purchases grant credits but are not money. Those made in the stores'
      // own test environments (App Review, TestFlight, Play internal testing)
      // settle under the store and are marked; `settledPurchaseProvider` in
      // mobile-commerce.ts says why. `sandbox` is a staging server's own kind.
      .eq('is_test', false)
      .neq('provider', 'sandbox')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to), RAIL_FETCH_LIMIT),
    readBoundedAdminRows((from, to) => client
      .from('marketplace_orders')
      .select('id, buyer_user_id, status, amount_subunits, currency, created_at, razorpay_order_id, razorpay_payment_id', { count: 'exact' })
      .not('razorpay_order_id', 'like', 'mobile\\_%')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to), RAIL_FETCH_LIMIT),
    readBoundedAdminRows((from, to) => client
      .from('post_resource_bundle_orders')
      .select('id, buyer_user_id, status, amount_subunits, currency, created_at, razorpay_order_id, razorpay_payment_id', { count: 'exact' })
      .not('razorpay_order_id', 'like', 'mobile\\_%')
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, to), RAIL_FETCH_LIMIT),
    // Return aggregate amounts from one database snapshot, without a Data API
    // row cap silently dropping creator wallets from the operator's totals.
    client.rpc('admin_creator_wallet_totals'),
    options.withoutOwn ? loadAdminOwnUserIds(client) : new Set<string>(),
  ]);

  if (wallets.error) throw wallets.error;

  const creditRows = creditTransactions.rows.filter((row) => !ownUserIds.has(String(row.user_id)));
  const mobileRows = mobileTransactions.rows.filter((row) => !ownUserIds.has(String(row.user_id)));
  const marketplaceRows = marketplaceOrders.rows.filter((row) => !ownUserIds.has(String(row.buyer_user_id)));
  const bundleRows = bundleOrders.rows.filter((row) => !ownUserIds.has(String(row.buyer_user_id)));
  const walletTotals = (wallets.data ?? {}) as Record<string, unknown>;

  const rails: AdminRevenueRail[] = [
    summarizeRail('razorpay-credits', 'Credits bought on the web', creditRows.map((row) => ({
      status: String(row.status ?? ''),
      amountSubunits: typeof row.amount === 'number' ? row.amount : null,
      currency: String(row.currency ?? 'INR'),
      credits: typeof row.credits === 'number' ? row.credits : null,
    }))),
    summarizeRail('mobile-iap', 'Bought in the app', mobileRows.map((row) => ({
      status: String(row.status ?? ''),
      ...readAdminStoreCharge(row),
      credits: typeof row.credits === 'number' ? row.credits : null,
    }))),
    summarizeRail('marketplace', 'Marketplace', marketplaceRows.map((row) => ({
      status: String(row.status ?? ''),
      amountSubunits: typeof row.amount_subunits === 'number' ? row.amount_subunits : null,
      currency: String(row.currency ?? 'INR'),
      paidWithCredits: isCreditUnlockOrder(row.razorpay_order_id),
    }))),
    summarizeRail('resource-bundles', 'Recipes', bundleRows.map((row) => ({
      status: String(row.status ?? ''),
      amountSubunits: typeof row.amount_subunits === 'number' ? row.amount_subunits : null,
      currency: String(row.currency ?? 'INR'),
      paidWithCredits: isCreditUnlockOrder(row.razorpay_order_id),
    }))),
  ];

  const orders: AdminRevenueOrder[] = [
    ...creditRows.map((row) => ({
      id: String(row.id),
      isUnlock: false,
      rail: 'razorpay-credits' as const,
      status: String(row.status ?? ''),
      amountSubunits: typeof row.amount === 'number' ? row.amount : null,
      currency: String(row.currency ?? 'INR'),
      userId: (row.user_id as string | null) ?? null,
      createdAt: String(row.created_at ?? ''),
      reference: (row.razorpay_payment_id as string | null) ?? null,
    })),
    ...mobileRows.map((row) => {
      const charge = readAdminStoreCharge(row);
      return {
        id: String(row.id),
        // A store's promo code: credits given, nothing charged.
        isUnlock: charge.amountSubunits === 0,
        rail: 'mobile-iap' as const,
        status: String(row.status ?? ''),
        ...charge,
        userId: (row.user_id as string | null) ?? null,
        createdAt: String(row.created_at ?? ''),
        reference: (row.product_id as string | null) ?? null,
      };
    }),
    ...marketplaceRows.map((row) => ({
      id: String(row.id),
      isUnlock: row.amount_subunits === 0 || isCreditUnlockOrder(row.razorpay_order_id),
      rail: 'marketplace' as const,
      status: String(row.status ?? ''),
      amountSubunits: typeof row.amount_subunits === 'number' ? row.amount_subunits : null,
      currency: String(row.currency ?? 'INR'),
      userId: (row.buyer_user_id as string | null) ?? null,
      createdAt: String(row.created_at ?? ''),
      reference: (row.razorpay_payment_id as string | null) ?? null,
    })),
    ...bundleRows.map((row) => ({
      id: String(row.id),
      isUnlock: row.amount_subunits === 0 || isCreditUnlockOrder(row.razorpay_order_id),
      rail: 'resource-bundles' as const,
      status: String(row.status ?? ''),
      amountSubunits: typeof row.amount_subunits === 'number' ? row.amount_subunits : null,
      currency: String(row.currency ?? 'INR'),
      userId: (row.buyer_user_id as string | null) ?? null,
      createdAt: String(row.created_at ?? ''),
      reference: (row.razorpay_payment_id as string | null) ?? null,
    })),
  ].sort((left, right) => right.createdAt.localeCompare(left.createdAt));

  const ordersIn = (view: AdminRevenueOrderView) => orders.filter((order) => {
    if (view === 'all') return true;
    if (view === 'unlocks') return order.isUnlock;
    if (order.isUnlock) return false;
    if (view === 'paid') return classify(order.status) === 'succeeded';
    if (view === 'unpaid') return classify(order.status) === 'pending';
    if (view === 'failed') return classify(order.status) === 'failed';
    if (view === 'web') return order.rail !== 'mobile-iap';
    if (view === 'app') return order.rail === 'mobile-iap' && classify(order.status) === 'succeeded';
    return true;
  });
  const recentOrders = ordersIn(options.orderView ?? 'money');

  // This rail merge is paged in memory rather than by `.range()`, so it has to
  // reproduce runPagedQuery's fallback itself: an offset past the end shows the
  // first page, not an empty table, on every paged surface alike.
  const effectiveOrderOffset = orderOffset >= recentOrders.length ? 0 : orderOffset;

  return {
    windowDays,
    since,
    rails,
    unpaidPeople: new Set(ordersIn('unpaid').flatMap((order) => order.userId ?? [])).size,
    recentOrders: recentOrders.slice(effectiveOrderOffset, effectiveOrderOffset + orderPageSize),
    orderTotal: recentOrders.length,
    orderOffset: effectiveOrderOffset,
    orderPageSize,
    ordersTruncated: [creditTransactions, mobileTransactions, marketplaceOrders, bundleOrders]
      .some((result) => result.truncated),
    creatorPayouts: {
      walletCount: Number(walletTotals.wallet_count ?? 0),
      availableTokenSubunits: Number(walletTotals.available_token_subunits ?? 0),
      lifetimeEarnedTokenSubunits: Number(walletTotals.lifetime_earned_token_subunits ?? 0),
    },
  };
}
