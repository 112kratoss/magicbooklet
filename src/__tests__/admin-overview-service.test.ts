import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { KieBalanceStatus } from '@/lib/kie-account-balance-alert';

const collectBackendOpsDashboard = vi.fn();

vi.mock('@/lib/backend-ops-dashboard', () => ({
  collectBackendOpsDashboard: (...args: unknown[]) => collectBackendOpsDashboard(...args),
}));

const { collectAdminOverview } = await import('@/lib/admin-overview-service');

type Row = Record<string, unknown>;
type Population = Record<string, number>;

const NOW = new Date('2026-08-25T00:00:00.000Z');
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();

const matches = (value: unknown, pattern: string) => (
  new RegExp(`^${pattern.replaceAll('\\_', '_').replaceAll('%', '.*')}$`).test(String(value))
);

/** One read of a table, filtered as the Data API filters it, so that a wrong filter shows as a wrong number. */
function readTable(rows: Row[], refusal: { error: unknown } | undefined) {
  let kept = [...rows];
  let limit = Infinity;
  let pick = (row: Row): Row => row;
  const keep = (rule: (row: Row) => boolean) => {
    kept = kept.filter(rule);
    return builder;
  };
  const at = (row: Row, column: string) => row[column] as string | number;
  const builder = {
    select: (columns: string) => {
      const [name, column] = columns.split(':');
      if (column) pick = (row) => ({ [name]: row[column] });
      return builder;
    },
    eq: (column: string, value: unknown) => keep((row) => row[column] === value),
    neq: (column: string, value: unknown) => keep((row) => row[column] !== value),
    gt: (column: string, value: string | number) => keep((row) => at(row, column) > value),
    gte: (column: string, value: string | number) => keep((row) => at(row, column) >= value),
    lt: (column: string, value: string | number) => keep((row) => at(row, column) < value),
    is: (column: string, value: null) => keep((row) => (row[column] ?? null) === value),
    // Only `column.is.null,column.neq.number`: what is not on file, or is not that.
    or: (filters: string) => {
      const [, column, value] = /^(\w+)\.is\.null,\1\.neq\.(\d+)$/.exec(filters)!;
      return keep((row) => (row[column] ?? null) === null || Number(row[column]) !== Number(value));
    },
    in: (column: string, values: unknown[]) => keep((row) => values.includes(row[column])),
    not: (column: string, operator: 'is' | 'like', value: string | null) => keep((row) => (
      operator === 'like' ? !matches(row[column], String(value)) : (row[column] ?? null) !== value
    )),
    order: (column: string, { ascending }: { ascending: boolean }) => {
      kept.sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (ascending ? 1 : -1));
      return builder;
    },
    limit: (count: number) => {
      limit = count;
      return builder;
    },
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => Promise.resolve(
      refusal ? { data: null, count: null, ...refusal } : { data: kept.slice(0, limit).map(pick), count: kept.length, error: null },
    ).then(resolve, reject),
  };
  return builder;
}

function makeClient(options: {
  tables?: Record<string, Row[]>;
  /** What the database answers in place of rows; an `error` of null is a count refused without one. */
  refused?: Record<string, { error: unknown }>;
  population?: (since: string) => Population | null;
  populationError?: { message: string };
  creditTotals?: Record<string, number>;
  creditTotalsError?: { message: string };
} = {}) {
  const rpc = vi.fn(async (name: string, args: Record<string, string>) => (name === 'admin_credit_totals'
    ? { data: options.creditTotals ?? null, error: options.creditTotalsError ?? null }
    : { data: options.population?.(args.p_since) ?? null, error: options.populationError ?? null }));
  const from = vi.fn((table: string) => readTable(options.tables?.[table] ?? [], options.refused?.[table]));
  return { rpc, from } as unknown as SupabaseClient & { rpc: typeof rpc; from: typeof from };
}

const collect = (client: SupabaseClient) => collectAdminOverview(client, { now: NOW });

const kieBalance = (balance: Partial<KieBalanceStatus> = {}): KieBalanceStatus => ({
  available: true,
  error: null,
  thresholdCredits: 2000,
  recoveryCredits: 2200,
  episodeLevel: 'ok',
  credits: 9000,
  observedAt: ago(HOUR),
  lastCheckedAt: ago(HOUR),
  lastCheckError: null,
  consecutiveFailures: 0,
  episodeStartedAt: null,
  ...balance,
});

/** The Overview's row about one thing, or undefined when it has none. */
async function needOf(key: string, client = makeClient()) {
  return (await collect(client)).needs.find((need) => need.key === key);
}

beforeEach(() => {
  vi.clearAllMocks();
  collectBackendOpsDashboard.mockResolvedValue({ panels: [], kieBalance: kieBalance() });
});

describe('the Overview’s figures', () => {
  const population = () => ({ registered_total: 28, registered_since: 2, guest_total: 65, guest_since: 31 });

  it('counts registered accounts, not profile rows', async () => {
    // The regression: `profiles` holds one row per auth identity and most are
    // anonymous guests, so the Overview read 93 users / 33 new against a true
    // 28 / 2. The counters must come from the population RPC, never from a
    // count over `profiles`.
    const client = makeClient({ population });

    const { counters } = await collect(client);

    expect(counters.totalUsers).toBe(28);
    expect(counters.newUsers7d).toBe(2);
    expect(client.from).not.toHaveBeenCalledWith('profiles');
  });

  it('surfaces guest sessions instead of discarding them', async () => {
    // Guests are real load and real storage. Dropping them would replace one
    // misleading number with another.
    const { counters } = await collect(makeClient({ population }));

    expect(counters.guestSessions).toBe(65);
    expect(counters.newGuestSessions7d).toBe(31);
  });

  it('asks the RPC for the same 7-day window the card advertises', async () => {
    const client = makeClient({ population });

    await collect(client);

    expect(client.rpc).toHaveBeenCalledWith('admin_user_population_counts', {
      p_since: '2026-08-18T00:00:00.000Z',
    });
  });

  it('compares each figure with the stretch just before it, and counts no row in both', async () => {
    const made = (status: string, ...ages: number[]) => ages.map((age) => ({ status, created_at: ago(age) }));
    const { counters } = await collect(makeClient({
      population: (since) => ({ registered_total: 28, registered_since: since === ago(7 * DAY) ? 2 : 5 }),
      tables: {
        // The one exactly seven days old is in this week and not in the one before.
        posts: made('visible', HOUR, 7 * DAY, 7 * DAY + 1, 10 * DAY, 14 * DAY, 15 * DAY),
        generations: [
          ...made('succeeded', HOUR, 2 * HOUR, DAY, DAY + 1, 49 * HOUR),
          ...made('failed', HOUR, 30 * HOUR, 47 * HOUR, 72 * HOUR),
        ],
      },
    }));

    expect(counters).toMatchObject({
      newUsers7d: 2,
      newUsersPrevious7d: 3,
      totalPosts: 6,
      newPosts7d: 2,
      newPostsPrevious7d: 3,
      generations24h: 4,
      generationsPrevious24h: 3,
      failedGenerations24h: 1,
      failedGenerationsPrevious24h: 2,
    });
  });

  it('counts what was paid for with money, on the web and in the app apart', async () => {
    const paid = { created_at: ago(DAY), status: 'paid', amount_subunits: 49900, razorpay_order_id: 'order_a' };
    const pack = { created_at: ago(DAY), status: 'success', mobile_product_id: null, is_test: false };
    const inApp = { created_at: ago(DAY), status: 'active', provider: 'play_store', is_test: false };
    const { counters } = await collect(makeClient({
      tables: {
        transactions: [
          pack,
          { ...pack, status: 'created' },
          { ...pack, is_test: true },
          { ...pack, mobile_product_id: 'credits.small' },
          { ...pack, created_at: ago(31 * DAY) },
        ],
        marketplace_orders: [paid, { ...paid, razorpay_order_id: 'credits_asset_1' }],
        post_resource_bundle_orders: [
          paid,
          { ...paid, status: 'created' },
          { ...paid, amount_subunits: 0 },
          { ...paid, razorpay_order_id: 'credits_bundle_1' },
          { ...paid, razorpay_order_id: 'mobile_1' },
        ],
        mobile_store_transactions: [
          inApp,
          { ...inApp, provider: 'app_store', store_reported_price: '4.9900' },
          // Bought in the store's test environment, and with a promo code: nobody paid.
          { ...inApp, provider: 'app_store', is_test: true },
          { ...inApp, provider: 'app_store', store_reported_price: '0.0000' },
          { ...inApp, provider: 'sandbox' },
          { ...inApp, status: 'revoked' },
          { ...inApp, created_at: ago(31 * DAY) },
        ],
      },
    }));

    expect(counters.paidOrders30d).toBe(3);
    expect(counters.appOrders30d).toBe(2);
  });

  it('reports zero rather than NaN when the RPC returns nothing', async () => {
    const { counters } = await collect(makeClient());

    expect(counters.totalUsers).toBe(0);
    expect(counters.newUsersPrevious7d).toBe(0);
    expect(counters.guestSessions).toBe(0);
  });

  it('fails loudly when the population lookup errors', async () => {
    // A silently-zeroed user count reads as "we lost every account", which is
    // worse than an error surface.
    const client = makeClient({ populationError: { message: 'permission denied' } });

    await expect(collect(client)).rejects.toMatchObject({ message: 'permission denied' });
  });

  it.each([
    { table: 'posts', refusal: { message: 'permission denied' } },
    // A head read the Data API answers 404 has no error in it, only no count.
    { table: 'generations', refusal: null },
    { table: 'support_conversations', refusal: { message: 'permission denied' } },
    { table: 'contact_messages', refusal: null },
    { table: 'creator_payout_requests', refusal: { message: 'permission denied' } },
  ])('never shows $table it could not read as none', async ({ table, refusal }) => {
    await expect(collect(makeClient({ refused: { [table]: { error: refusal } } }))).rejects.toBeTruthy();
  });

  it('keeps the counters when the health dashboard collector fails', async () => {
    // Pre-existing contract: one failing panel degrades that panel, not the
    // numbers beside it.
    collectBackendOpsDashboard.mockRejectedValue(new Error('collector down'));

    const overview = await collect(makeClient({ population }));

    expect(overview.dashboard).toBeNull();
    expect(overview.dashboardError).toBe('collector down');
    expect(overview.counters.totalUsers).toBe(28);
  });
});

describe('the credits people hold against the balance at Kie', () => {
  it('reads both, the held ones over the last 30 days', async () => {
    const client = makeClient({ creditTotals: { held: 50000, held_active: 12000 } });

    const { credits } = await collect(client);

    expect(client.rpc).toHaveBeenCalledWith('admin_credit_totals', { p_active_since: ago(30 * DAY) });
    expect(credits).toMatchObject({ held: 50000, heldActive: 12000, kie: 9000, kieReadAt: ago(HOUR), recharge: true });
  });

  it('fails loudly when the held credits cannot be read, rather than showing none', async () => {
    await expect(collect(makeClient({ creditTotalsError: { message: 'permission denied' } })))
      .rejects.toMatchObject({ message: 'permission denied' });
  });

  it('does not say there is enough when the checks have been failing', async () => {
    collectBackendOpsDashboard.mockResolvedValue({
      panels: [], kieBalance: kieBalance({ observedAt: ago(4 * DAY), consecutiveFailures: 96, lastCheckError: 'timeout' }),
    });

    const { credits } = await collect(makeClient({ creditTotals: { held: 100, held_active: 50 } }));

    expect(credits).toMatchObject({ kie: 9000, recharge: null });
  });

  it('still has the Kie balance when the dashboard that carries it fails', async () => {
    collectBackendOpsDashboard.mockRejectedValue(new Error('collector down'));
    const summary = {
      kind: 'kie-account-balance', version: 1, checkedAt: ago(HOUR), episodeLevel: 'ok', notifiedLevel: 'ok',
      thresholdCredits: 2000, recoveryCredits: 2200, read: { ok: true, credits: 7000 },
      lastObservation: { credits: 7000, observedAt: ago(HOUR) }, consecutiveFailures: 0,
    };

    const { credits } = await collect(makeClient({
      creditTotals: { held: 100, held_active: 50 },
      tables: { backend_job_runs: [{ job_name: 'kie-account-balance', summary, started_at: ago(HOUR) }] },
    }));

    expect(credits).toMatchObject({ kie: 7000, recharge: false });
  });
});

describe('what needs the operator', () => {
  const importJob = (id: string) => ({
    generation_id: id, status: 'failed', attempt_count: 10, updated_at: ago(HOUR), last_error: 'Storage answered 500',
  });
  const queues = {
    payment_capture_anomalies: [
      { payment_id: 'pay_one', purchase_kind: 'credits', reason: 'amount_mismatch', created_at: ago(HOUR) },
    ],
    generation_output_import_jobs: [importJob('g1')],
    generations: [{ id: 'g1', status: 'processing', created_at: ago(2 * HOUR) }],
    post_reports: [{ status: 'open', created_at: ago(5 * HOUR) }, { status: 'dismissed', created_at: ago(9 * DAY) }],
    support_conversations: [{ awaiting_reply: true, last_user_message_at: ago(HOUR) }],
    contact_messages: [{ handled_at: null, created_at: ago(DAY) }],
    creator_payout_requests: [{ status: 'requested', requested_at: ago(2 * DAY) }],
    referral_attributions: [{ reward_state: 'blocked', reward_state_source: 'system' }],
  };

  it('says nothing when nothing is waiting', async () => {
    const { needs } = await collect(makeClient({
      tables: {
        post_reports: [{ status: 'dismissed', created_at: ago(9 * DAY) }],
        support_conversations: [{ awaiting_reply: false, last_user_message_at: ago(HOUR) }],
        contact_messages: [{ handled_at: ago(HOUR), created_at: ago(DAY) }],
        creator_payout_requests: [{ status: 'paid', requested_at: ago(2 * DAY) }],
        referral_attributions: [{ reward_state: 'eligible', reward_state_source: 'system' }],
      },
    }));

    expect(needs).toEqual([]);
  });

  it('puts what cannot wait first', async () => {
    collectBackendOpsDashboard.mockResolvedValue({ panels: [], kieBalance: kieBalance({ episodeLevel: 'low', credits: 1234 }) });

    const { needs } = await collect(makeClient({ tables: queues }));

    expect(needs.map((need) => [need.key, need.urgent])).toEqual([
      ['payments', true],
      ['imports', true],
      ['reports', true],
      ['kie', false],
      ['support', false],
      ['contact', false],
      ['payouts', false],
      ['referrals', false],
    ]);
  });

  it('reads right for one and for several', async () => {
    const titles = async (tables: Record<string, Row[]>) => (await collect(makeClient({ tables }))).needs.map((need) => need.title);
    const twice = Object.fromEntries(Object.entries(queues).map(([table, rows]) => [table, [...rows, ...rows]]));

    expect(await titles(queues)).toEqual([
      '1 payment was taken and gave nothing',
      '1 finished generation could not be saved',
      '1 report is open',
      '1 support chat is waiting for a reply',
      '1 message from the contact form is not handled',
      '1 creator is waiting to be paid',
      '1 blocked referral has not been looked at',
    ]);
    expect(await titles({
      ...twice,
      payment_capture_anomalies: [...queues.payment_capture_anomalies, { ...queues.payment_capture_anomalies[0], payment_id: 'pay_two' }],
    })).toEqual([
      '2 payments were taken and gave nothing',
      '2 finished generations could not be saved',
      '2 reports are open',
      '2 support chats are waiting for a reply',
      '2 messages from the contact form are not handled',
      '2 creators are waiting to be paid',
      '2 blocked referrals have not been looked at',
    ]);
  });

  it('says how long the oldest of a queue has waited', async () => {
    const { needs } = await collect(makeClient({
      tables: {
        moderation_reports: [{ status: 'reviewing', created_at: ago(3 * HOUR) }, { status: 'open', created_at: ago(HOUR) }],
        support_conversations: [
          { awaiting_reply: true, last_user_message_at: ago(HOUR) },
          { awaiting_reply: true, last_user_message_at: ago(27 * HOUR) },
          { awaiting_reply: false, last_user_message_at: ago(9 * DAY) },
        ],
        contact_messages: [{ handled_at: null, created_at: ago(7 * DAY) }],
        creator_payout_requests: [{ status: 'requested', requested_at: ago(2 * DAY) }],
      },
    }));

    expect(Object.fromEntries(needs.map((need) => [need.key, need.waiting]))).toEqual({
      reports: { count: 2, seconds: 3 * 3600 },
      support: { count: 2, seconds: 27 * 3600 },
      contact: { count: 1, seconds: 7 * 24 * 3600 },
      payouts: { count: 1, seconds: 2 * 24 * 3600 },
    });
  });

  it('holds a report to the four-hour limit', async () => {
    const report = (age: number) => needOf('reports', makeClient({
      tables: { post_reports: [{ status: 'open', created_at: ago(age) }] },
    }));

    expect(await report(4 * HOUR - 60_000)).toMatchObject({ urgent: false, detail: 'Look at each within 4 hours, and decide it within 24.' });
    expect(await report(4 * HOUR)).toMatchObject({ urgent: true });
  });

  it('counts a payment once whatever it was refused for, and names it, since Revenue cannot', async () => {
    const [refused] = queues.payment_capture_anomalies;
    const payments = await needOf('payments', makeClient({
      tables: { payment_capture_anomalies: [refused, { ...refused, reason: 'buyer_mismatch' }] },
    }));

    expect(payments).toMatchObject({
      title: '1 payment was taken and gave nothing',
      detail: 'Credit or refund it. In Razorpay it is pay_one. This stays for 3 days, settled or not.',
      href: '/admin/revenue?show=all',
    });
  });

  // A real friend on a shared device waits in the blocked list until someone
  // looks; the Overview says how many wait (review of 2026-11-10).
  it('counts the referrals the abuse guard blocked that no operator has decided', async () => {
    const blocked = { reward_state: 'blocked', reward_state_source: 'system' };
    const referrals = await needOf('referrals', makeClient({
      tables: {
        referral_attributions: [
          blocked, blocked, blocked,
          { ...blocked, reward_state_source: 'operator' },
          { ...blocked, reward_state: 'eligible' },
        ],
      },
    }));

    expect(referrals?.title).toBe('3 blocked referrals have not been looked at');
  });

  describe('about the Kie balance', () => {
    const kieNeed = (balance: Partial<KieBalanceStatus>) => {
      collectBackendOpsDashboard.mockResolvedValue({ panels: [], kieBalance: kieBalance(balance) });
      return needOf('kie');
    };

    it('asks for a top-up when it is low, and at once when it is used up', async () => {
      expect(await kieNeed({ episodeLevel: 'low', credits: 1234.4 })).toMatchObject({
        title: 'The Kie balance is low',
        detail: '1,234 credits left; the alert is at 2,000.',
        urgent: false,
      });
      // A small top-up does not end it, so it says how much does.
      expect(await kieNeed({ episodeLevel: 'exhausted', credits: 3 })).toMatchObject({
        title: 'The Kie balance is used up',
        detail: 'New generations are refused and refunded until you top up. This goes away at the hourly check once the balance is back at 2,200.',
        urgent: true,
      });
    });

    it('explains an alert that is still up above its own line', async () => {
      // A top-up has to reach 10% above the line before the alert goes.
      expect((await kieNeed({ episodeLevel: 'low', credits: 2199.9 }))?.detail)
        .toBe('2,199 credits left; the alert goes away at 2,200.');
    });

    it('says when a balance it shows may be out of date', async () => {
      expect((await kieNeed({ episodeLevel: 'low', credits: 1234, consecutiveFailures: 4, lastCheckError: 'timeout' }))?.detail)
        .toBe('1,234 credits left; the alert is at 2,000. The checks since then failed, so it may be lower.');
    });

    it('waits for three failed checks, and does not count a balance it did read', async () => {
      expect(await kieNeed({ consecutiveFailures: 2, lastCheckError: 'timeout' })).toBeUndefined();
      expect(await kieNeed({ consecutiveFailures: 3, lastCheckError: 'timeout' })).toMatchObject({
        title: 'The Kie balance cannot be read',
        urgent: false,
      });
      expect(await kieNeed({ consecutiveFailures: 3, lastCheckError: 'alert_delivery_failed' })).toBeUndefined();
    });

    it('is asked for by itself when the dashboard that carries it fails', async () => {
      collectBackendOpsDashboard.mockRejectedValue(new Error('collector down'));
      const summary = {
        kind: 'kie-account-balance', version: 1, checkedAt: ago(HOUR), episodeLevel: 'low', notifiedLevel: 'low',
        thresholdCredits: 2000, recoveryCredits: 2200, read: { ok: true, credits: 1234 },
        lastObservation: { credits: 1234, observedAt: ago(HOUR) }, consecutiveFailures: 0,
      };

      expect(await needOf('kie', makeClient({
        tables: { backend_job_runs: [{ job_name: 'kie-account-balance', summary, started_at: ago(HOUR) }] },
      }))).toMatchObject({ detail: '1,234 credits left; the alert is at 2,000.' });
    });
  });

  it('says a check could not be made rather than passing for an all-clear', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    collectBackendOpsDashboard.mockResolvedValue({ panels: [], kieBalance: kieBalance({ available: false, error: 'permission denied' }) });
    const refused = { error: { message: 'permission denied' } };

    const { needs } = await collect(makeClient({
      refused: { payment_capture_anomalies: refused, generation_output_import_jobs: refused },
    }));

    expect(needs.map((need) => need.title)).toEqual([
      'Payments could not be checked',
      'The Kie balance could not be checked',
      'Finished generations could not be checked',
    ]);
    errors.mockRestore();
  });

  it('does not take a full sample of ended generations for an all-clear', async () => {
    const jobs = Array.from({ length: 200 }, (_, index) => importJob(`ended-${index}`));

    expect(await needOf('imports', makeClient({ tables: { generation_output_import_jobs: jobs } }))).toMatchObject({
      title: 'Finished generations could not be checked',
    });
  });
});
