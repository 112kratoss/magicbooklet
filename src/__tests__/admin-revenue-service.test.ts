import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const loadAdminOwnUserIdsMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/admin-own-account-service', () => ({ loadAdminOwnUserIds: loadAdminOwnUserIdsMock }));

import {
  CREDIT_UNLOCK_ORDER_PREFIXES,
  collectAdminRevenueReport,
  type AdminRevenueOrderView,
} from '@/lib/admin-revenue-service';

type TableRows = Record<string, Array<Record<string, unknown>>>;

/**
 * Minimal PostgREST query-builder stand-in. It records which filters a table
 * query applied so the tests can assert on the `.is('mobile_product_id', null)`
 * guard that keeps mobile purchases off the web rail, and the
 * `.neq('provider', 'sandbox')` guard that keeps store-sandbox settlements out
 * of revenue.
 */
function createClient(rows: TableRows, filterLog: Record<string, string[]> = {}) {
  return {
    rpc(name: string) {
      if (name !== 'admin_creator_wallet_totals') throw new Error('Unexpected test RPC');
      const wallets = rows.creator_resource_wallets ?? [];
      return Promise.resolve({ data: {
        wallet_count: wallets.length,
        available_token_subunits: wallets.reduce((total, row) => total + Number(row.available_token_subunits ?? 0), 0),
        lifetime_earned_token_subunits: wallets.reduce((total, row) => total + Number(row.lifetime_earned_token_subunits ?? 0), 0),
      }, error: null });
    },
    from(table: string) {
      filterLog[table] ??= [];
      let selected = rows[table] ?? [];
      const builder = {
        select: () => builder,
        gte: () => builder,
        order: () => builder,
        range: (from: number, to: number) => Promise.resolve({ data: selected.slice(from, to + 1), error: null, count: selected.length }),
        limit: () => Promise.resolve({ data: selected, error: null }),
        is: (column: string, value: unknown) => {
          filterLog[table].push(`is:${column}=${String(value)}`);
          return builder;
        },
        not: (column: string, operator: string, value: string) => {
          filterLog[table].push(`not:${column}:${operator}=${value}`);
          // SQL LIKE with an escaped underscore: only the literal mobile_ prefix.
          if (operator !== 'like' || value !== 'mobile\\_%') throw new Error('Unexpected test filter');
          selected = selected.filter(row => !String(row[column] ?? '').startsWith('mobile_'));
          return builder;
        },
        neq: (column: string, value: unknown) => {
          filterLog[table].push(`neq:${column}=${String(value)}`);
          return builder;
        },
        eq: (column: string, value: unknown) => {
          filterLog[table].push(`eq:${column}=${String(value)}`);
          return builder;
        },
      };
      return builder;
    },
  } as unknown as SupabaseClient;
}

const NOW = new Date('2026-07-28T00:00:00.000Z');

beforeEach(() => {
  loadAdminOwnUserIdsMock.mockReset().mockResolvedValue(new Set(['ours', 'our-guest']));
});

describe('admin revenue report', () => {
  it('does not double-count a mobile purchase that also wrote a transactions row', async () => {
    const filterLog: Record<string, string[]> = {};
    // A mobile IAP writes to both tables, linked by source_record_id. Only the
    // mobile rail should report it.
    const client = createClient(
      {
        transactions: [],
        mobile_store_transactions: [{
          id: 'mst-1',
          user_id: 'user-1',
          status: 'active',
          amount_subunits: 830000,
          currency: 'INR',
          credits: 5000,
          created_at: '2026-07-21T21:52:00.000Z',
          product_id: 'magicbooklet.credits.pro',
        }],
        marketplace_orders: [],
        post_resource_bundle_orders: [],
        creator_resource_wallets: [],
      },
      filterLog,
    );

    const report = await collectAdminRevenueReport(client, { now: NOW });
    const web = report.rails.find((rail) => rail.key === 'razorpay-credits');
    const mobile = report.rails.find((rail) => rail.key === 'mobile-iap');

    expect(filterLog.transactions).toContain('is:mobile_product_id=null');
    // Dev-era test-mode purchases charged 1–5 rupees for a full credit pack and
    // are indistinguishable from real sales without this filter.
    expect(filterLog.transactions).toContain('eq:is_test=false');
    // App Review / TestFlight settlements grant credits but are not money.
    expect(filterLog.mobile_store_transactions).toContain('eq:is_test=false');
    expect(filterLog.mobile_store_transactions).toContain('neq:provider=sandbox');
    expect(web?.totalsByCurrency).toEqual([]);
    expect(mobile?.totalsByCurrency).toEqual([
      { currency: 'INR', grossSubunits: 830000, succeededCount: 1 },
    ]);
    expect(report.recentOrders).toHaveLength(1);
  });

  it.each(['marketplace_orders', 'post_resource_bundle_orders'] as const)(
    'reports mobile %s purchases once and excludes their sandbox mirrors', async table => {
      const filterLog: Record<string, string[]> = {};
      const order = { status: 'paid', amount_subunits: 300, currency: 'USD', created_at: '2026-07-20T00:00:00.000Z' };
      const report = await collectAdminRevenueReport(createClient({
        mobile_store_transactions: [{ ...order, id: 'receipt', status: 'active', product_id: 'iap.unlock' }],
        [table]: [
          { ...order, id: 'mirror', razorpay_order_id: 'mobile_app_store_paid' },
          { ...order, id: 'sandbox-mirror', razorpay_order_id: 'mobile_sandbox_test' },
          { ...order, id: 'web', razorpay_order_id: 'order_web' },
          // The underscore is literal, not SQL LIKE's single-character wildcard.
          { ...order, id: 'similar-prefix', razorpay_order_id: 'mobileXweb' },
        ],
      }, filterLog), { now: NOW });
      expect(report.recentOrders.map(row => row.id).sort()).toEqual(['receipt', 'similar-prefix', 'web']);
      expect(report.orderTotal).toBe(3);
      const rail = report.rails.find(row => row.key === (table === 'marketplace_orders' ? 'marketplace' : 'resource-bundles'));
      expect(rail?.totalsByCurrency).toEqual([{ currency: 'USD', grossSubunits: 600, succeededCount: 2 }]);
      expect(filterLog[table]).toContain('not:razorpay_order_id:like=mobile\\_%');
    },
  );

  it('counts only settled money toward gross', async () => {
    const client = createClient({
      transactions: [
        { id: 't1', status: 'success', amount: 41500, credits: 500, created_at: '2026-07-20T00:00:00.000Z' },
        { id: 't2', status: 'created', amount: 41500, credits: 500, created_at: '2026-07-21T00:00:00.000Z' },
        { id: 't3', status: 'failed', amount: 41500, credits: 500, created_at: '2026-07-22T00:00:00.000Z' },
      ],
      mobile_store_transactions: [],
      marketplace_orders: [],
      post_resource_bundle_orders: [],
      creator_resource_wallets: [],
    });

    const report = await collectAdminRevenueReport(client, { now: NOW });
    const web = report.rails.find((rail) => rail.key === 'razorpay-credits');

    // A `created` intent routinely never completes; counting it would inflate
    // gross with money that was never captured.
    expect(web?.totalsByCurrency).toEqual([
      { currency: 'INR', grossSubunits: 41500, succeededCount: 1 },
    ]);
    expect(web?.creditsIssued).toBe(500);
    expect(web?.succeededCount).toBe(1);
    expect(web?.pendingCount).toBe(1);
    expect(web?.failedCount).toBe(1);
  });

  it('reports rails separately rather than blending currencies', async () => {
    const client = createClient({
      transactions: [{ id: 't1', status: 'success', amount: 10000, credits: 100, created_at: '2026-07-20T00:00:00.000Z' }],
      mobile_store_transactions: [],
      marketplace_orders: [{ id: 'm1', status: 'paid', amount_subunits: 5000, currency: 'USD', created_at: '2026-07-20T00:00:00.000Z' }],
      post_resource_bundle_orders: [],
      creator_resource_wallets: [{ available_token_subunits: 700, lifetime_earned_token_subunits: 900 }],
    });

    const report = await collectAdminRevenueReport(client, { now: NOW });

    expect(report.rails).toHaveLength(4);
    expect(report.rails.map((rail) => rail.totalsByCurrency)).toEqual([
      [{ currency: 'INR', grossSubunits: 10000, succeededCount: 1 }],
      [],
      [{ currency: 'USD', grossSubunits: 5000, succeededCount: 1 }],
      [],
    ]);
    expect(report.creatorPayouts).toEqual({
      walletCount: 1,
      availableTokenSubunits: 700,
      lifetimeEarnedTokenSubunits: 900,
    });
  });

  it('never sums across currencies within a rail', async () => {
    // Not hypothetical: post_resource_bundle_orders already carries both INR
    // and USD in production, so a single blended total would be meaningless.
    const client = createClient({
      transactions: [],
      mobile_store_transactions: [],
      marketplace_orders: [],
      post_resource_bundle_orders: [
        { id: 'b1', status: 'paid', amount_subunits: 30000, currency: 'INR', created_at: '2026-07-20T00:00:00.000Z' },
        { id: 'b2', status: 'paid', amount_subunits: 1000, currency: 'USD', created_at: '2026-07-21T00:00:00.000Z' },
        { id: 'b3', status: 'paid', amount_subunits: 20000, currency: 'INR', created_at: '2026-07-22T00:00:00.000Z' },
        { id: 'b4', status: 'failed', amount_subunits: 99999, currency: 'USD', created_at: '2026-07-23T00:00:00.000Z' },
      ],
      creator_resource_wallets: [],
    });

    const report = await collectAdminRevenueReport(client, { now: NOW });
    const bundles = report.rails.find((rail) => rail.key === 'resource-bundles');

    // Largest first, and the failed USD order contributes to neither total.
    expect(bundles?.totalsByCurrency).toEqual([
      { currency: 'INR', grossSubunits: 50000, succeededCount: 2 },
      { currency: 'USD', grossSubunits: 1000, succeededCount: 1 },
    ]);
    expect(bundles?.succeededCount).toBe(3);
    expect(bundles?.failedCount).toBe(1);
  });

  it('counts an app purchase at what the store charged, in the buyer\'s currency', async () => {
    // Counted at our rupee list price, a dollar sale never matched RevenueCat's own figure.
    const starter = { status: 'active', amount_subunits: 41500, currency: 'INR', credits: 500, product_id: 'magicbooklet.credits.starter' };
    const client = createClient({
      mobile_store_transactions: [
        { ...starter, id: 'us', created_at: '2026-07-22T00:00:00.000Z', store_reported_price: 4.99, store_reported_currency: 'USD', store_country_code: 'US' },
        // PostgREST sends a number, a direct SQL client a string.
        { ...starter, id: 'us-too', created_at: '2026-07-21T00:00:00.000Z', store_reported_price: '4.9900', store_reported_currency: 'USD', store_country_code: null },
        { ...starter, id: 'japan', created_at: '2026-07-20T00:00:00.000Z', store_reported_price: 800, store_reported_currency: 'JPY', store_country_code: 'JP' },
        { ...starter, id: 'refunded', status: 'revoked', created_at: '2026-07-19T00:00:00.000Z', store_reported_price: 4.99, store_reported_currency: 'USD', store_country_code: 'US' },
      ],
    });

    const report = await collectAdminRevenueReport(client, { now: NOW });
    const app = report.rails.find((rail) => rail.key === 'mobile-iap');

    expect(app).toMatchObject({ label: 'Bought in the app', succeededCount: 3, failedCount: 1, listPriceCount: 0, creditsIssued: 1500 });
    expect(app?.totalsByCurrency).toEqual([
      // By how many orders came in it: 800 yen is not more than 9.98 dollars.
      { currency: 'USD', grossSubunits: 998, succeededCount: 2 },
      { currency: 'JPY', grossSubunits: 80000, succeededCount: 1 },
    ]);
    expect(report.recentOrders.map(({ id, amountSubunits, currency, country, atListPrice }) => (
      { id, amountSubunits, currency, country, atListPrice }
    ))).toEqual([
      { id: 'us', amountSubunits: 499, currency: 'USD', country: 'US', atListPrice: false },
      { id: 'us-too', amountSubunits: 499, currency: 'USD', country: null, atListPrice: false },
      { id: 'japan', amountSubunits: 80000, currency: 'JPY', country: 'JP', atListPrice: false },
      { id: 'refunded', amountSubunits: 499, currency: 'USD', country: 'US', atListPrice: false },
    ]);
  });

  it('falls back to the list price, and counts it, when the store price is not on file', async () => {
    const paid = { status: 'active', amount_subunits: 166000, currency: 'INR', credits: 2000, created_at: '2026-07-20T00:00:00.000Z' };
    const client = createClient({
      mobile_store_transactions: [
        { ...paid, id: 'known', store_reported_price: 19.99, store_reported_currency: 'USD' },
        { ...paid, id: 'unknown', store_reported_price: null, store_reported_currency: null, store_country_code: 'US' },
        // Not paid in the end, so it is not in the total the count explains.
        { ...paid, id: 'unknown-refunded', status: 'revoked' },
      ],
    });

    const report = await collectAdminRevenueReport(client, { now: NOW });
    const app = report.rails.find((rail) => rail.key === 'mobile-iap');

    expect(app?.listPriceCount).toBe(1);
    expect(app?.totalsByCurrency).toEqual([
      { currency: 'INR', grossSubunits: 166000, succeededCount: 1 },
      { currency: 'USD', grossSubunits: 1999, succeededCount: 1 },
    ]);
    expect(report.recentOrders.find((order) => order.id === 'unknown')).toMatchObject({
      amountSubunits: 166000, currency: 'INR', country: 'US', atListPrice: true,
    });
  });

  it('keeps a purchase the store gave away out of the money, as a free unlock is', async () => {
    const free = {
      id: 'promo-code', status: 'active', amount_subunits: 41500, currency: 'INR', credits: 500,
      store_reported_price: 0, store_reported_currency: 'USD', created_at: '2026-07-20T00:00:00.000Z',
    };

    const report = await collectAdminRevenueReport(createClient({ mobile_store_transactions: [free] }), { now: NOW });

    expect(report.rails.find((rail) => rail.key === 'mobile-iap')).toMatchObject({
      succeededCount: 0, freeCount: 1, listPriceCount: 0, totalsByCurrency: [],
    });
    expect(report.orderTotal).toBe(0);
  });

  it('falls back to INR only when a row carries no currency', async () => {
    const client = createClient({
      transactions: [],
      mobile_store_transactions: [
        { id: 'm1', status: 'active', amount_subunits: 500, created_at: '2026-07-20T00:00:00.000Z' },
      ],
      marketplace_orders: [],
      post_resource_bundle_orders: [],
      creator_resource_wallets: [],
    });

    const report = await collectAdminRevenueReport(client, { now: NOW });

    expect(report.rails.find((rail) => rail.key === 'mobile-iap')?.totalsByCurrency).toEqual([
      { currency: 'INR', grossSubunits: 500, succeededCount: 1 },
    ]);
  });

  it('reads the recorded currency on the web credit rail instead of assuming INR', async () => {
    // `transactions.currency` exists now; the rail must trust it so a future
    // non-INR billing rail cannot silently masquerade as rupees.
    const client = createClient({
      transactions: [
        { id: 't1', status: 'success', amount: 41500, credits: 500, currency: 'INR', created_at: '2026-07-20T00:00:00.000Z' },
        { id: 't2', status: 'success', amount: 999, credits: 100, currency: 'USD', created_at: '2026-07-21T00:00:00.000Z' },
      ],
      mobile_store_transactions: [],
      marketplace_orders: [],
      post_resource_bundle_orders: [],
      creator_resource_wallets: [],
    });

    const report = await collectAdminRevenueReport(client, { now: NOW });
    const web = report.rails.find((rail) => rail.key === 'razorpay-credits');

    expect(web?.totalsByCurrency).toEqual([
      { currency: 'INR', grossSubunits: 41500, succeededCount: 1 },
      { currency: 'USD', grossSubunits: 999, succeededCount: 1 },
    ]);
    expect(report.recentOrders.map((order) => order.currency).sort()).toEqual(['INR', 'USD']);
  });

  it('leaves creditsIssued null on rails that do not issue credits', async () => {
    const client = createClient({
      transactions: [],
      mobile_store_transactions: [],
      marketplace_orders: [{ id: 'm1', status: 'paid', amount_subunits: 5000, currency: 'INR', created_at: '2026-07-20T00:00:00.000Z' }],
      post_resource_bundle_orders: [],
      creator_resource_wallets: [],
    });

    const report = await collectAdminRevenueReport(client, { now: NOW });

    expect(report.rails.find((rail) => rail.key === 'marketplace')?.creditsIssued).toBeNull();
  });

  it('counts an unlock paid with credits apart from cash, since the credits were the sale', async () => {
    // A credit unlock writes a 'paid' order carrying the price in USD cents. The
    // money was counted when the credits were bought; as a cash sale it was
    // counted twice, under "Paid orders" and the rail's USD gross.
    const client = createClient({
      transactions: [],
      mobile_store_transactions: [],
      marketplace_orders: [
        { id: 'm-credits', status: 'paid', amount_subunits: 300, currency: 'USD', created_at: '2026-07-20T00:00:00.000Z', razorpay_order_id: 'credits_asset_a_u', razorpay_payment_id: 'credits_asset_a_u' },
      ],
      post_resource_bundle_orders: [
        { id: 'b-credits', status: 'paid', amount_subunits: 499, currency: 'USD', created_at: '2026-07-21T00:00:00.000Z', razorpay_order_id: 'credits_bundle_b_u', razorpay_payment_id: 'credits_bundle_b_u' },
        { id: 'b-cash', status: 'paid', amount_subunits: 999, currency: 'USD', created_at: '2026-07-22T00:00:00.000Z', razorpay_order_id: 'order_Abc', razorpay_payment_id: 'pay_Abc' },
      ],
      creator_resource_wallets: [],
    });

    const report = await collectAdminRevenueReport(client, { now: NOW });
    const bundles = report.rails.find((rail) => rail.key === 'resource-bundles');
    const marketplace = report.rails.find((rail) => rail.key === 'marketplace');

    expect(bundles?.succeededCount).toBe(1);
    expect(bundles?.creditCount).toBe(1);
    expect(bundles?.totalsByCurrency).toEqual([{ currency: 'USD', grossSubunits: 999, succeededCount: 1 }]);
    expect(marketplace?.succeededCount).toBe(0);
    expect(marketplace?.creditCount).toBe(1);
    expect(marketplace?.totalsByCurrency).toEqual([]);
  });

  it('reads a credit unlock by the same order prefixes as the unlock library and the credit history', () => {
    const viewerUnlocks = readFileSync(join(process.cwd(), 'src/lib/viewer-unlocks.ts'), 'utf8');
    expect(viewerUnlocks).toContain(`const CREDIT_ORDER_REFERENCE_PREFIXES = ['${CREDIT_UNLOCK_ORDER_PREFIXES.join("', '")}'];`);
  });

  it('counts a free unlock apart from paid orders', async () => {
    // Free recipe unlocks settle as $0 'paid' orders. Counted as settled orders,
    // 23 of the 26 "settled orders" in production's 90 days were free.
    const client = createClient({
      transactions: [],
      mobile_store_transactions: [],
      marketplace_orders: [
        { id: 'm-free', status: 'paid', amount_subunits: 0, currency: 'INR', created_at: '2026-07-20T00:00:00.000Z', razorpay_payment_id: 'free_unlock_m1' },
      ],
      post_resource_bundle_orders: [
        { id: 'b-free-1', status: 'paid', amount_subunits: 0, currency: 'USD', created_at: '2026-07-21T00:00:00.000Z', razorpay_payment_id: 'free_unlock_b1' },
        { id: 'b-free-2', status: 'paid', amount_subunits: 0, currency: 'USD', created_at: '2026-07-22T00:00:00.000Z', razorpay_payment_id: 'free_unlock_b2' },
        { id: 'b-paid', status: 'paid', amount_subunits: 499, currency: 'USD', created_at: '2026-07-23T00:00:00.000Z', razorpay_payment_id: 'pay_b3' },
      ],
      creator_resource_wallets: [],
    });

    const report = await collectAdminRevenueReport(client, { now: NOW });
    const bundles = report.rails.find((rail) => rail.key === 'resource-bundles');
    const marketplace = report.rails.find((rail) => rail.key === 'marketplace');

    expect(bundles?.succeededCount).toBe(1);
    expect(bundles?.freeCount).toBe(2);
    expect(bundles?.totalsByCurrency).toEqual([{ currency: 'USD', grossSubunits: 499, succeededCount: 1 }]);
    expect(marketplace?.succeededCount).toBe(0);
    expect(marketplace?.freeCount).toBe(1);
    expect(marketplace?.totalsByCurrency).toEqual([]);
  });

  it('lists the money orders unless the unlocks are asked for', async () => {
    // Some 150 free unlocks a month were listed as "$0.00 Paid" and buried the few real sales.
    const client = () => createClient({
      transactions: [
        { id: 'web-paid', status: 'success', amount: 41500, credits: 500, created_at: '2026-07-20T00:00:00.000Z' },
        { id: 'web-unpaid', status: 'created', amount: 41500, credits: 500, created_at: '2026-07-21T00:00:00.000Z' },
      ],
      mobile_store_transactions: [
        { id: 'store', status: 'active', amount_subunits: 830000, currency: 'INR', credits: 5000, created_at: '2026-07-22T00:00:00.000Z' },
      ],
      marketplace_orders: [
        { id: 'asset-credits', status: 'paid', amount_subunits: 300, currency: 'USD', created_at: '2026-07-23T00:00:00.000Z', razorpay_order_id: 'credits_asset_a_u' },
      ],
      post_resource_bundle_orders: [
        { id: 'bundle-free', status: 'paid', amount_subunits: 0, currency: 'USD', created_at: '2026-07-24T00:00:00.000Z', razorpay_order_id: 'free_1' },
        { id: 'bundle-paid', status: 'paid', amount_subunits: 499, currency: 'USD', created_at: '2026-07-25T00:00:00.000Z', razorpay_order_id: 'order_1' },
        { id: 'bundle-failed', status: 'failed', amount_subunits: 499, currency: 'USD', created_at: '2026-07-26T00:00:00.000Z', razorpay_order_id: 'order_2' },
      ],
      creator_resource_wallets: [],
    });
    const listed = async (orderView?: AdminRevenueOrderView) => {
      const report = await collectAdminRevenueReport(client(), { now: NOW, orderView });
      const ids = report.recentOrders.map((order) => order.id);
      expect(report.orderTotal).toBe(ids.length);
      return ids;
    };

    expect(await listed()).toEqual(['bundle-failed', 'bundle-paid', 'store', 'web-unpaid', 'web-paid']);
    expect(await listed('paid')).toEqual(['bundle-paid', 'store', 'web-paid']);
    expect(await listed('unpaid')).toEqual(['web-unpaid']);
    expect(await listed('failed')).toEqual(['bundle-failed']);
    expect(await listed('unlocks')).toEqual(['bundle-free', 'asset-credits']);
    expect(await listed('all')).toHaveLength(7);
  });

  it('counts the people behind the unpaid checkouts, each once, and lists those very orders', async () => {
    const created = { status: 'created', created_at: '2026-07-21T00:00:00.000Z' };
    const web = { ...created, amount: 41500, credits: 500 };
    const bundle = { ...created, amount_subunits: 499, currency: 'USD', razorpay_order_id: 'order_1' };
    const report = (orderView: AdminRevenueOrderView) => collectAdminRevenueReport(createClient({
      transactions: [
        { ...web, id: 'ann-1', user_id: 'ann' },
        { ...web, id: 'ann-2', user_id: 'ann' },
        { ...web, id: 'account-deleted', user_id: null },
        { ...web, id: 'ben-refunded', user_id: 'ben', status: 'refunded' },
        { ...web, id: 'cal-paid', user_id: 'cal', status: 'success' },
      ],
      mobile_store_transactions: [],
      marketplace_orders: [],
      post_resource_bundle_orders: [
        { ...bundle, id: 'ann-bundle', buyer_user_id: 'ann' },
        { ...bundle, id: 'dee-bundle', buyer_user_id: 'dee' },
        { ...bundle, id: 'eve-failed', buyer_user_id: 'eve', status: 'failed' },
        { ...bundle, id: 'fay-free', buyer_user_id: 'fay', status: 'paid', amount_subunits: 0 },
      ],
      creator_resource_wallets: [],
    }), { now: NOW, orderView });

    const unpaid = await report('unpaid');
    expect(unpaid.unpaidPeople).toBe(2);
    expect(unpaid.recentOrders.map((order) => order.id).sort())
      .toEqual(['account-deleted', 'ann-1', 'ann-2', 'ann-bundle', 'dee-bundle']);
    expect(unpaid.rails.reduce((total, rail) => total + rail.pendingCount, 0)).toBe(unpaid.orderTotal);
    // It is a figure of the window, whichever orders are listed under it.
    expect((await report('paid')).unpaidPeople).toBe(2);
  });

  // Insights counts every web checkout, paid or not, and every paid app purchase, and opens these for them.
  it('lists the web’s checkouts whatever came of them, and the app’s purchases that stand', async () => {
    const at = { created_at: '2026-07-21T00:00:00.000Z' };
    const listed = async (orderView: AdminRevenueOrderView) => {
      const report = await collectAdminRevenueReport(createClient({
        transactions: [
          { ...at, id: 'credits-paid', user_id: 'ann', status: 'success', amount: 41500, credits: 500 },
          { ...at, id: 'credits-left', user_id: 'ben', status: 'created', amount: 41500, credits: 500 },
          { ...at, id: 'credits-refunded', user_id: null, status: 'refunded', amount: 41500, credits: 500 },
        ],
        mobile_store_transactions: [
          { ...at, id: 'app-paid', user_id: 'ann', status: 'active', amount_subunits: 830000 },
          { ...at, id: 'app-refunded', user_id: 'ben', status: 'revoked', amount_subunits: 830000 },
        ],
        marketplace_orders: [{ ...at, id: 'asset', buyer_user_id: 'ann', status: 'paid', amount_subunits: 300 }],
        post_resource_bundle_orders: [
          { ...at, id: 'recipe', buyer_user_id: 'ben', status: 'created', amount_subunits: 300 },
          // Made on the web or in the app: nothing records which.
          { ...at, id: 'recipe-free', buyer_user_id: 'ben', status: 'paid', amount_subunits: 0 },
          { ...at, id: 'recipe-for-credits', buyer_user_id: 'ben', status: 'paid', amount_subunits: 300, razorpay_order_id: 'credits_bundle_1' },
        ],
        creator_resource_wallets: [],
      }), { now: NOW, orderView });
      return report.recentOrders.map((order) => order.id).sort();
    };

    expect(await listed('web')).toEqual(['asset', 'credits-left', 'credits-paid', 'credits-refunded', 'recipe']);
    expect(await listed('app')).toEqual(['app-paid']);
  });

  it('leaves out what our own accounts bought from every count and list, and only when asked', async () => {
    const at = { created_at: '2026-07-21T00:00:00.000Z' };
    const report = (withoutOwn?: boolean) => collectAdminRevenueReport(createClient({
      transactions: [
        { ...at, id: 'web-ours', user_id: 'ours', status: 'success', amount: 41500, credits: 500 },
        { ...at, id: 'web', user_id: 'ann', status: 'created', amount: 41500, credits: 500 },
        { ...at, id: 'web-ours-left', user_id: 'our-guest', status: 'created', amount: 41500, credits: 500 },
        // Nobody can say whose a deleted account's order was, so it stays.
        { ...at, id: 'web-deleted', user_id: null, status: 'created', amount: 41500, credits: 500 },
      ],
      mobile_store_transactions: [{ ...at, id: 'app-ours', user_id: 'ours', status: 'active', amount_subunits: 830000 }],
      marketplace_orders: [{ ...at, id: 'asset-ours', buyer_user_id: 'ours', status: 'paid', amount_subunits: 300 }],
      post_resource_bundle_orders: [{ ...at, id: 'recipe-ours', buyer_user_id: 'our-guest', status: 'paid', amount_subunits: 300 }],
      creator_resource_wallets: [],
    }), { now: NOW, orderView: 'all', withoutOwn });

    const theirs = await report(true);
    expect(theirs.recentOrders.map((order) => order.id).sort()).toEqual(['web', 'web-deleted']);
    expect(theirs.rails.map((rail) => [rail.succeededCount, rail.pendingCount])).toEqual([[0, 2], [0, 0], [0, 0], [0, 0]]);
    expect(theirs.unpaidPeople).toBe(1);

    loadAdminOwnUserIdsMock.mockClear();
    const everyones = await report();
    expect(everyones.recentOrders).toHaveLength(7);
    expect(everyones.unpaidPeople).toBe(2);
    expect(loadAdminOwnUserIdsMock).not.toHaveBeenCalled();
  });

  // The stores write `revoked`. Read as neither paid nor failed, a refund stood among the checkouts still to be paid.
  it('counts a purchase the store refunded as given back, not as unpaid', async () => {
    const report = await collectAdminRevenueReport(createClient({
      transactions: [],
      mobile_store_transactions: [
        { id: 'refund', user_id: 'ann', status: 'revoked', amount_subunits: 830000, currency: 'INR', credits: 5000, created_at: '2026-07-22T00:00:00.000Z' },
      ],
      marketplace_orders: [],
      post_resource_bundle_orders: [],
      creator_resource_wallets: [],
    }), { now: NOW, orderView: 'failed' });

    expect(report.rails.find((rail) => rail.key === 'mobile-iap')).toMatchObject({ failedCount: 1, pendingCount: 0, totalsByCurrency: [] });
    expect(report.recentOrders.map((order) => order.id)).toEqual(['refund']);
    expect(report.unpaidPeople).toBe(0);
  });

  it('shows the first page of a view the asked-for page is past the end of', async () => {
    const report = await collectAdminRevenueReport(createClient({
      transactions: [{ id: 'only', status: 'success', amount: 41500, credits: 500, created_at: '2026-07-20T00:00:00.000Z' }],
      mobile_store_transactions: [],
      marketplace_orders: [],
      post_resource_bundle_orders: [
        { id: 'free', status: 'paid', amount_subunits: 0, currency: 'USD', created_at: '2026-07-24T00:00:00.000Z' },
      ],
      creator_resource_wallets: [],
    }), { now: NOW, orderOffset: 60, orderPageSize: 60 });

    expect(report.orderOffset).toBe(0);
    expect(report.recentOrders.map((order) => order.id)).toEqual(['only']);
  });
});
