import { PassThrough } from 'node:stream';

import type { ComponentPropsWithoutRef, ReactElement } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const collectAdminRevenueReportMock = vi.fn();
const searchAdminUsersMock = vi.fn();
const listAdminPostsMock = vi.fn();
const listAdminGenerationsMock = vi.fn();
const listAdminModelCountsMock = vi.fn();
const listAdminFailureGroupsMock = vi.fn();

const CREATOR_ID = '20000000-0000-4000-8000-000000000002';

vi.mock('@/lib/admin-auth', () => ({ requireAdminIdentity: vi.fn(async () => ({ subject: 'master', username: 'admin', reviewerUserId: '10000000-0000-4000-8000-000000000001' })) }));

vi.mock('@/lib/admin-revenue-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-revenue-service')>()),
  collectAdminRevenueReport: (client: unknown, options: unknown) => collectAdminRevenueReportMock(client, options),
}));

vi.mock('@/lib/admin-posts-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-posts-service')>()),
  listAdminPosts: (client: unknown, options: unknown) => listAdminPostsMock(client, options),
}));

vi.mock('@/lib/admin-generations-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-generations-service')>()),
  listAdminGenerations: (client: unknown, options: unknown) => listAdminGenerationsMock(client, options),
  listAdminModelCounts: (client: unknown, since: unknown, userIds: unknown, withoutOwn: unknown) => (
    listAdminModelCountsMock(client, since, userIds, withoutOwn)
  ),
  listAdminFailureGroups: (client: unknown, options: unknown) => listAdminFailureGroupsMock(client, options),
}));

vi.mock('@/lib/admin-users-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-users-service')>()),
  searchAdminUsers: (client: unknown, options: unknown) => searchAdminUsersMock(client, options),
}));

vi.mock('@/lib/admin-own-account-service', () => ({ listAdminOwnAccounts: async () => [] }));

vi.mock('@/lib/admin-people', () => ({
  loadAdminPeople: async () => new Map([[CREATOR_ID, { id: CREATOR_ID, displayName: 'Mira', username: 'mira' }]]),
}));

vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => ({ from: vi.fn() }),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  redirect: (href: string) => { throw new Error(`redirected to ${href}`); },
}));

vi.mock('next/link', () => ({
  default: (props: ComponentPropsWithoutRef<'a'>) => <a {...props} />,
}));

import AdminContentPage from '@/app/admin/(console)/content/page';
import AdminGenerationsPage from '@/app/admin/(console)/generations/page';
import AdminPostsPage from '@/app/admin/(console)/posts/page';
import AdminRevenuePage from '@/app/admin/(console)/revenue/page';
import AdminUsersPage from '@/app/admin/(console)/users/page';

function renderPageToHtml(element: ReactElement): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const sink = new PassThrough();
    sink.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    sink.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    sink.on('error', reject);

    const { pipe } = renderToPipeableStream(element, {
      onAllReady() { pipe(sink); },
      onError(error) { reject(error); },
    });
  });
}

/** React SSR splits adjacent text nodes with `<!-- -->` hydration markers. */
function visibleText(html: string): string {
  return html.replace(/<!-- -->/g, '');
}

type PageProps = { searchParams: Promise<Record<string, string>> };

async function htmlOf(
  page: (props: PageProps) => Promise<ReactElement>,
  searchParams: Record<string, string> = {},
): Promise<string> {
  return visibleText(await renderPageToHtml(await page({ searchParams: Promise.resolve(searchParams) })));
}

/** The option a select of the filter bar has chosen. */
function chosen(html: string, name: string): string | undefined {
  const select = html.match(new RegExp(`<select name="${name}"[^>]*>(.*?)</select>`))?.[1] ?? '';
  return select.match(/<option value="([^"]*)" selected=""/)?.[1];
}

/** Where the first link to an address like this leads, as the parameters its page is opened with. */
function linkParams(html: string, address: RegExp): Record<string, string> {
  const href = [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1].replaceAll('&amp;', '&')).find((link) => address.test(link));
  if (!href) throw new Error(`No link to ${address}`);
  return Object.fromEntries(new URL(href, 'https://console.example').searchParams);
}

function rail(overrides: Record<string, unknown>) {
  return {
    succeededCount: 0,
    freeCount: 0,
    creditCount: 0,
    pendingCount: 0,
    failedCount: 0,
    totalsByCurrency: [],
    listPriceCount: 0,
    creditsIssued: null,
    ...overrides,
  };
}

function revenueReport(overrides: Record<string, unknown> = {}) {
  return {
    windowDays: 30,
    since: '2026-10-15T00:00:00.000Z',
    rails: [
      rail({ key: 'razorpay-credits', label: 'Credits bought on the web', pendingCount: 3 }),
      rail({ key: 'mobile-iap', label: 'Bought in the app' }),
      rail({ key: 'marketplace', label: 'Marketplace' }),
      rail({
        key: 'resource-bundles',
        label: 'Recipes',
        succeededCount: 1,
        freeCount: 13,
        creditCount: 2,
        totalsByCurrency: [{ currency: 'USD', grossSubunits: 499, succeededCount: 1 }],
      }),
    ],
    unpaidPeople: 2,
    recentOrders: [{
      id: 'o1',
      rail: 'razorpay-credits',
      status: 'created',
      amountSubunits: 41500,
      currency: 'INR',
      userId: '20000000-0000-4000-8000-000000000002',
      createdAt: '2026-11-07T08:16:00.000Z',
      reference: null,
    }],
    orderTotal: 1,
    orderOffset: 0,
    orderPageSize: 60,
    ordersTruncated: false,
    creatorPayouts: { walletCount: 1, availableTokenSubunits: 1_100_000, lifetimeEarnedTokenSubunits: 85_000 },
    ...overrides,
  };
}

describe('admin revenue page', () => {
  it('shows creator wallets in dollars, the unit the wallet and payouts use', async () => {
    // 1,100,000 token subunits = 11,000 tokens = $110.00. Read as rupee paise it
    // printed "₹11,000.00 owed", while Payouts said $0.00 owed.
    collectAdminRevenueReportMock.mockResolvedValue(revenueReport());

    const html = await htmlOf(AdminRevenuePage);

    expect(html).toContain('$110.00 owed');
    expect(html).not.toContain('₹11,000');
  });

  it('counts paid orders apart from free unlocks, credit unlocks and unpaid checkouts', async () => {
    collectAdminRevenueReportMock.mockResolvedValue(revenueReport());

    const html = await htmlOf(AdminRevenuePage);

    expect(html).toContain('Paid orders');
    expect(html).toContain('>1 of 4 money orders in 30 days · 13 free unlocks · 2 paid with credits<');
    expect(html).toContain('Paid with credits');
    expect(html).toContain('>2 people left a checkout unpaid<');
    // A Razorpay order still `created` was never paid.
    expect(html).toContain('>Not paid<');
    expect(html).not.toMatch(/>created</i);
  });

  it('says it plainly when there is one of something, or none', async () => {
    collectAdminRevenueReportMock.mockResolvedValue(revenueReport({
      rails: [rail({ key: 'razorpay-credits', label: 'Credits bought on the web', pendingCount: 1, freeCount: 1 })], unpaidPeople: 1,
    }));
    const one = await htmlOf(AdminRevenuePage);
    expect(one).toContain('>0 of 1 money order in 30 days · 1 free unlock<');
    expect(one).toContain('>1 person left a checkout unpaid<');

    // A deleted account's checkout is still counted, and names nobody.
    collectAdminRevenueReportMock.mockResolvedValue(revenueReport({ unpaidPeople: 0 }));
    expect(await htmlOf(AdminRevenuePage)).toContain('>Checkouts not paid, or payments still in progress<');

    collectAdminRevenueReportMock.mockResolvedValue(revenueReport({ rails: [], unpaidPeople: 0, recentOrders: [], orderTotal: 0 }));
    expect(await htmlOf(AdminRevenuePage, { window: '7' })).toContain('>No money orders in 7 days<');
  });

  it('opens each count on its own orders, in the same period', async () => {
    collectAdminRevenueReportMock.mockResolvedValue(revenueReport({ windowDays: 90 }));
    const html = await htmlOf(AdminRevenuePage, { window: '90' });

    expect(html).toContain('<section id="orders"');
    for (const show of ['paid', 'unpaid', 'failed']) {
      const params = linkParams(html, new RegExp(`^/admin/revenue\\?.*show=${show}#orders$`));
      const opened = await htmlOf(AdminRevenuePage, params);
      expect(collectAdminRevenueReportMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ windowDays: 90, orderView: show }));
      expect(chosen(opened, 'show')).toBe(show);
    }
  });

  it('leaves our own accounts out when asked, and keeps it so from one press to the next', async () => {
    collectAdminRevenueReportMock.mockResolvedValue(revenueReport({ orderTotal: 90 }));
    const html = await htmlOf(AdminRevenuePage, { whose: 'others' });

    expect(collectAdminRevenueReportMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ withoutOwn: true }));
    expect(chosen(html, 'whose')).toBe('others');
    // Another period, each card and the next page.
    for (const address of [/window=7&/, /show=paid/, /show=unpaid/, /show=failed/, /orders=60/]) {
      expect(linkParams(html, new RegExp(`^/admin/revenue\\?.*${address.source}`))).toMatchObject({ whose: 'others' });
    }

    await htmlOf(AdminRevenuePage, { whose: 'mine' });
    expect(collectAdminRevenueReportMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ withoutOwn: false }));
  });

  it('says of an app purchase its store gave back that it was refunded', async () => {
    const [order] = revenueReport().recentOrders;
    collectAdminRevenueReportMock.mockResolvedValue(revenueReport({ recentOrders: [{ ...order, rail: 'mobile-iap', status: 'revoked' }] }));

    const html = await htmlOf(AdminRevenuePage);
    expect(html).toContain('>Refunded<');
    expect(html).not.toMatch(/>revoked</i);
  });

  it('shows an app purchase in the currency it was paid in, with the buyer\'s country', async () => {
    const [web] = revenueReport().recentOrders;
    const app = { ...web, rail: 'mobile-iap', status: 'active' };
    collectAdminRevenueReportMock.mockResolvedValue(revenueReport({
      rails: [rail({
        key: 'mobile-iap', label: 'Bought in the app', succeededCount: 3, listPriceCount: 1,
        totalsByCurrency: [{ currency: 'INR', grossSubunits: 166000, succeededCount: 1 }, { currency: 'USD', grossSubunits: 2498, succeededCount: 2 }],
      })],
      recentOrders: [
        { ...app, id: 'known', amountSubunits: 1999, currency: 'USD', country: 'US', atListPrice: false },
        { ...app, id: 'unknown', amountSubunits: 166000, currency: 'INR', country: null, atListPrice: true },
      ],
    }));

    const html = await htmlOf(AdminRevenuePage);

    expect(html).toContain('$24.98');
    expect(html).toContain('>1 counted at our list price in rupees: what the store charged is not on file<');
    const [known, unknown] = [...html.matchAll(/<tr.*?<\/tr>/g)].map(([row]) => row).slice(-2);
    expect(known).toContain('$19.99');
    expect(known).toContain('>United States<');
    expect(known).not.toContain('our list price');
    // Rupees nobody paid must not read as rupees somebody did.
    expect(unknown).toContain('₹1,660.00');
    expect(unknown).toContain('>our list price<');
  });

  it('says nothing about list prices when every store price is on file', async () => {
    collectAdminRevenueReportMock.mockResolvedValue(revenueReport());

    expect(await htmlOf(AdminRevenuePage)).not.toContain('list price');
  });

  it('leads to the people who never paid, by a filter the Users page knows', async () => {
    collectAdminRevenueReportMock.mockResolvedValue(revenueReport());
    searchAdminUsersMock.mockResolvedValue({ users: [], total: 0, offset: 0, kind: 'registered' });

    await htmlOf(AdminUsersPage, linkParams(await htmlOf(AdminRevenuePage), /^\/admin\/users\?/));

    expect(searchAdminUsersMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ money: 'unpaid_checkout' }));
  });

  it('opens on the money orders, and says what was bought and by whom', async () => {
    collectAdminRevenueReportMock.mockResolvedValue(revenueReport());

    const html = await htmlOf(AdminRevenuePage);

    expect(collectAdminRevenueReportMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ orderView: 'money' }));
    expect(chosen(html, 'show')).toBe('');
    expect(html).toContain('>Credits (web)<');
    expect(html).not.toContain('>razorpay-credits<');
    expect(html).toContain(`href="/admin/users/${CREATOR_ID}" title="@mira"`);
    expect(html).toContain('>Mira<');
  });

  it('keeps the window and the chosen orders apart from each other', async () => {
    collectAdminRevenueReportMock.mockResolvedValue(revenueReport({ windowDays: 90 }));

    const html = await htmlOf(AdminRevenuePage, { window: '90', show: 'unlocks' });

    expect(collectAdminRevenueReportMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ windowDays: 90, orderView: 'unlocks' }));
    expect(chosen(html, 'show')).toBe('unlocks');
    // Another window keeps the choice; another choice keeps the window.
    expect(html).toContain('href="/admin/revenue?window=7&amp;show=unlocks"');
    expect(html).toMatch(/<a href="\/admin\/revenue\?window=90&amp;show=unlocks" aria-current="true"[^>]*>90 days</);
    expect(html).toContain('<input type="hidden" name="window" value="90"/>');
  });
});

function postRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '30000000-0000-4000-8000-000000000003',
    userId: CREATOR_ID,
    title: 'Kung fu cats',
    titleCovered: false,
    visibility: 'public',
    reviewStatus: 'visible',
    archivedAt: null,
    isNsfw: false,
    kind: 'image',
    reportCount: 0,
    saveCount: 1,
    viewCount: 12,
    commentCount: 0,
    createdAt: '2026-03-20T20:00:00.000Z',
    thumb: { state: 'shown', kind: 'image', url: 'https://media.example/thumb.webp', blur: null },
    ...overrides,
  };
}

describe('admin posts page', () => {
  it('links each post to its page at /showcase/<id>, and its creator by name', async () => {
    listAdminPostsMock.mockResolvedValue({ posts: [postRow()], total: 1, offset: 0 });

    const html = await htmlOf(AdminPostsPage);

    expect(html).toContain('href="/showcase/30000000-0000-4000-8000-000000000003"');
    expect(html).not.toContain('href="/post/');
    expect(html).toContain(`href="/admin/users/${CREATOR_ID}" title="@mira"`);
    expect(html).toContain('src="https://media.example/thumb.webp"');
    // India time: 20:00 UTC is 01:30 the next day.
    expect(html).toContain('21 Mar 2026, 01:30 IST');
  });

  it('links only a post everyone can open', async () => {
    const covered = { title: null, titleCovered: true, thumb: { state: 'covered', kind: 'image', url: null, blur: null } };
    listAdminPostsMock.mockResolvedValue({
      posts: [
        postRow({ id: '80000000-0000-4000-8000-000000000008', visibility: 'private', ...covered }),
        postRow({ id: '90000000-0000-4000-8000-000000000009', title: 'Hidden one', reviewStatus: 'hidden' }),
        postRow({ id: 'a0000000-0000-4000-8000-00000000000a', visibility: 'unlisted', ...covered }),
        postRow({ id: 'b0000000-0000-4000-8000-00000000000b', title: 'Flagged one', reviewStatus: 'flagged' }),
        postRow({ id: 'c0000000-0000-4000-8000-00000000000c', archivedAt: '2026-04-01T00:00:00.000Z', ...covered }),
      ],
      total: 5,
      offset: 0,
    });

    const html = await htmlOf(AdminPostsPage);

    // A flagged post awaits review; the public page reads visible posts only. A link-only page would answer,
    // and opening it that way would leave no record.
    expect(html).not.toContain('href="/showcase/');
    for (const title of ['Hidden one', 'Flagged one']) expect(html).toContain(title);
    expect(html.match(/>Open it to read the title\.</g)).toHaveLength(3);
    for (const name of ['Private post', 'Link-only post', 'Archived post']) {
      expect(html).toContain(`aria-label="Open ${name}. Not on show, so opening it is recorded"`);
    }
    expect(html).toContain('>Needs review<');
    expect(html).toContain('>Archived<');
  });

  it('reads its filters from the address and keeps them on the next page', async () => {
    listAdminPostsMock.mockResolvedValue({ posts: [postRow()], total: 90, offset: 40 });

    const html = await htmlOf(AdminPostsPage, {
      q: ' cats ', state: 'hidden', kind: 'video', origin: 'elsewhere', sort: 'views', whose: 'others', offset: '40',
    });

    expect(listAdminPostsMock).toHaveBeenLastCalledWith(expect.anything(), {
      term: 'cats', state: 'hidden', kind: 'video', origin: 'elsewhere', since: undefined, sort: 'views', withoutOwn: true, limit: 40, offset: 40,
    });
    expect(chosen(html, 'state')).toBe('hidden');
    expect(chosen(html, 'sort')).toBe('views');
    expect(chosen(html, 'whose')).toBe('others');
    expect(html).toContain('value="cats"');
    expect(html).toContain('href="/admin/posts?q=cats&amp;state=hidden&amp;kind=video&amp;origin=elsewhere&amp;sort=views&amp;whose=others&amp;offset=80"');
    expect(html).toMatch(/href="\/admin\/posts" class="[^"]*">Clear filters</);
  });

  it('reads a value it does not offer as no filter', async () => {
    listAdminPostsMock.mockResolvedValue({ posts: [], total: 0, offset: 0 });

    const html = await htmlOf(AdminPostsPage, { state: 'nonsense', when: '1y', sort: 'title', whose: 'mine' });

    expect(listAdminPostsMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      state: undefined, since: undefined, sort: undefined, withoutOwn: false,
    }));
    expect(html).toContain('No posts match these filters.');
    expect(html).not.toContain('Clear filters');
  });

  it('is where the old Content address leads', async () => {
    await expect(AdminContentPage()).rejects.toThrow('redirected to /admin/posts');
  });
});

function generationRow(overrides: Record<string, unknown> = {}) {
  return {
    id: 'd0000000-0000-4000-8000-00000000000d',
    userId: CREATOR_ID,
    status: 'succeeded',
    model: 'Nano Banana',
    medium: 'image',
    cost: 8,
    refunded: false,
    title: null,
    prompt: 'A cat learning kung fu',
    errorMessage: null,
    createdAt: '2026-03-20T08:00:00.000Z',
    onShow: true,
    archivedAt: null,
    removedAt: null,
    thumb: { state: 'shown', kind: 'image', url: 'https://media.example/cat.webp', blur: null },
    ...overrides,
  };
}

describe('admin generations page', () => {
  const models = [
    { model: 'Nano Banana', total: 60, failed: 2 },
    { model: 'Kling 4.5', total: 40, failed: 26 },
  ];

  it('covers a private one: no prompt and no address in the page', async () => {
    listAdminModelCountsMock.mockResolvedValue(models);
    listAdminGenerationsMock.mockResolvedValue({
      generations: [generationRow({
        prompt: null, onShow: false, thumb: { state: 'covered', kind: 'image', url: null, blur: 'data:image/png;base64,AAAA' },
      })],
      total: 1,
      offset: 0,
    });

    const html = await htmlOf(AdminGenerationsPage);

    expect(html).toContain('Open it to read the prompt.');
    expect(html).toContain('src="data:image/png;base64,AAAA"');
    expect(html).toContain('Not on show, so opening it is recorded');
    expect(html).not.toContain('https://media.example');
  });

  it('offers the models that ran, most used first, with how often', async () => {
    listAdminModelCountsMock.mockResolvedValue(models);
    listAdminGenerationsMock.mockResolvedValue({ generations: [generationRow()], total: 1, offset: 0 });

    const html = await htmlOf(AdminGenerationsPage, { model: 'Retired model', type: 'image', reach: 'public' });

    expect(html).toMatch(/Any<\/option><option value="Retired model" selected="">Retired model \(0\)<\/option><option value="Nano Banana">Nano Banana \(60\)/);
    expect(listAdminGenerationsMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      model: 'Retired model', medium: 'image', reach: 'public',
    }));
    expect(listAdminFailureGroupsMock).not.toHaveBeenCalled();
  });

  it('opens the failures on why they failed, each reason leading to its runs', async () => {
    listAdminModelCountsMock.mockResolvedValue(models);
    listAdminFailureGroupsMock.mockResolvedValue({
      totalGroups: 9,
      groups: [
        { model: 'Kling 4.5', reason: 'Task [id] failed: code [n]', failed: 20, people: 7, lastFailedAt: '2026-03-20T08:00:00.000Z' },
        { model: null, reason: '', failed: 1, people: 1, lastFailedAt: '2026-03-20T08:00:00.000Z' },
      ],
    });
    listAdminGenerationsMock.mockResolvedValue({
      generations: [generationRow({ status: 'failed', errorMessage: 'Task 12 failed: code 500', prompt: null, onShow: false, thumb: { state: 'covered', kind: null, url: null, blur: null } })],
      total: 28,
      offset: 0,
    });

    const html = await htmlOf(AdminGenerationsPage, { status: 'failed', when: '24h' });

    expect(html).toContain('Why they failed');
    expect(html).toContain('>Task … failed: code …<');
    expect(html).toContain('50% of 40');
    expect(html).toContain('href="/admin/generations?status=failed&amp;model=Kling+4.5&amp;when=24h&amp;reason=Task+%5Bid%5D+failed%3A+code+%5Bn%5D"');
    // An empty value would be no filter, so what was not recorded travels as a value no reason or model has.
    expect(html).toContain('href="/admin/generations?status=failed&amp;model=0&amp;when=24h&amp;reason=0"');
    expect(html).toContain('The 2 most common of 9 reasons.');
    expect(html).toContain('Task 12 failed: code 500');
  });

  it('opens a reason on exactly the runs its row counted, our own accounts’ among them or not', async () => {
    listAdminModelCountsMock.mockResolvedValue(models);
    listAdminFailureGroupsMock.mockResolvedValue({
      totalGroups: 1, groups: [{ model: 'Kling 4.5', reason: 'Refused', failed: 20, people: 7, lastFailedAt: '2026-03-20T08:00:00.000Z' }],
    });
    listAdminGenerationsMock.mockResolvedValue({ generations: [generationRow()], total: 90, offset: 0 });

    for (const whose of ['others', '']) {
      const withoutOwn = whose === 'others';
      const html = await htmlOf(AdminGenerationsPage, { status: 'failed', when: '24h', whose });
      expect(listAdminFailureGroupsMock).toHaveBeenLastCalledWith(expect.anything(), { since: expect.any(String), withoutOwn });
      expect(listAdminModelCountsMock).toHaveBeenLastCalledWith(expect.anything(), expect.any(String), undefined, withoutOwn);

      const reason = await htmlOf(AdminGenerationsPage, linkParams(html, /reason=Refused/));
      expect(listAdminGenerationsMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
        status: 'failed', model: 'Kling 4.5', reason: 'Refused', since: expect.any(String), withoutOwn,
      }));
      expect(chosen(reason, 'whose')).toBe(whose);

      await htmlOf(AdminGenerationsPage, linkParams(reason, /offset=40/));
      expect(listAdminGenerationsMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
        status: 'failed', model: 'Kling 4.5', reason: 'Refused', withoutOwn, offset: 40,
      }));
    }
  });

  it('lists one reason’s runs, keeping the reason while other filters change', async () => {
    listAdminFailureGroupsMock.mockClear();
    listAdminModelCountsMock.mockResolvedValue(models);
    listAdminGenerationsMock.mockResolvedValue({ generations: [], total: 0, offset: 0 });

    const html = await htmlOf(AdminGenerationsPage, { status: 'failed', reason: 'Task [id] failed: code [n]' });

    expect(listAdminGenerationsMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ reason: 'Task [id] failed: code [n]' }));
    expect(listAdminFailureGroupsMock).not.toHaveBeenCalled();
    expect(html).toContain('Failed with: <span class="text-[var(--ui-text-primary)]">Task … failed: code …</span>');
    expect(html).toContain('<input type="hidden" name="reason" value="Task [id] failed: code [n]"/>');

    await htmlOf(AdminGenerationsPage, { status: 'failed', reason: '0' });
    expect(listAdminGenerationsMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ reason: '' }));
    // "none" is a reason a provider can give.
    await htmlOf(AdminGenerationsPage, { status: 'failed', reason: 'none' });
    expect(listAdminGenerationsMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ reason: 'none' }));
  });

  // A run that succeeded has recorded no reason either: "Failed with: No reason was recorded" stood above them.
  it('drops the reason with the status it belongs to', async () => {
    listAdminModelCountsMock.mockResolvedValue(models);
    listAdminGenerationsMock.mockResolvedValue({ generations: [generationRow()], total: 90, offset: 0 });

    for (const status of ['succeeded', '']) {
      const html = await htmlOf(AdminGenerationsPage, { status, reason: '0' });
      expect(listAdminGenerationsMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ reason: undefined }));
      expect(html).not.toContain('Failed with');
      expect(html).not.toContain('reason=');
      expect(html).not.toContain('name="reason"');
    }
  });

  it('offers the runs that recorded no model as a choice, and reads the choice back', async () => {
    listAdminModelCountsMock.mockResolvedValue([...models, { model: null, total: 3, failed: 3 }]);
    listAdminGenerationsMock.mockResolvedValue({ generations: [], total: 0, offset: 0 });

    const html = await htmlOf(AdminGenerationsPage, { model: '0' });
    expect(listAdminGenerationsMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ model: null }));
    expect(html).toContain('<option value="0" selected="">Not recorded (3)</option>');

    await htmlOf(AdminGenerationsPage);
    expect(listAdminGenerationsMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ model: undefined }));
  });

  // The database cuts a reason by letters. Cut by JavaScript's units, one with an emoji before the
  // cut lost its last letters here and its link listed nothing.
  it('reads a long reason back to the letter, as the database cut it', async () => {
    listAdminModelCountsMock.mockResolvedValue(models);
    listAdminGenerationsMock.mockResolvedValue({ generations: [], total: 0, offset: 0 });
    const reason = `🎬🎬 ${'x'.repeat(197)}`;
    expect([...reason]).toHaveLength(200);

    await htmlOf(AdminGenerationsPage, { status: 'failed', reason });
    expect(listAdminGenerationsMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ reason }));
  });
});

function listRow(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    username: `creator-${id.slice(0, 8)}`,
    displayName: null,
    avatarUrl: null,
    email: null,
    credits: 0,
    promotionalCredits: 0,
    createdAt: '2026-11-13T03:40:00.000Z',
    isGuest: false,
    linkedToUserId: null,
    isSuspended: false,
    joinedOn: null,
    hasPaid: false,
    generationCount: 0,
    failedGenerationCount: 0,
    publicPostCount: 0,
    creationCreditsSpent: 0,
    openReportCount: 0,
    lastActiveAt: null,
    ...overrides,
  };
}

describe('admin users page', () => {
  it('opens on accounts, and offers guests and everyone', async () => {
    searchAdminUsersMock.mockResolvedValue({
      users: [listRow('40000000-0000-4000-8000-000000000004', { displayName: 'Ann' })],
      total: 1,
      offset: 0,
      kind: 'registered',
    });

    const html = await htmlOf(AdminUsersPage);

    expect(searchAdminUsersMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ kind: undefined }));
    expect(chosen(html, 'kind')).toBe('');
    expect(html).toContain('<option value="" selected="">Accounts</option><option value="guests">Guests</option><option value="all">Accounts and guests</option>');
    expect(html).toContain('1 account');
    expect(html).not.toContain('1 accounts');
  });

  // Without a search the list is accounts already: said again in the address, the choice read as a
  // filter to clear, and the next pages carried it.
  it('reads Accounts without a search as no choice, and with one as the choice it is', async () => {
    searchAdminUsersMock.mockResolvedValue({ users: [], total: 0, offset: 0, kind: 'registered' });

    const plain = await htmlOf(AdminUsersPage, { kind: 'registered' });
    expect(chosen(plain, 'kind')).toBe('');
    expect(plain).not.toContain('Clear filters');

    const searched = await htmlOf(AdminUsersPage, { kind: 'registered', q: 'ann' });
    expect(chosen(searched, 'kind')).toBe('registered');
    expect(searchAdminUsersMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({ kind: 'registered', term: 'ann' }));
  });

  it('shows what each person has done, linking to it', async () => {
    const id = '40000000-0000-4000-8000-000000000004';
    searchAdminUsersMock.mockResolvedValue({
      users: [listRow(id, {
        displayName: 'Ann', generationCount: 1200, failedGenerationCount: 7, publicPostCount: 3, credits: 25,
        creationCreditsSpent: 940, joinedOn: 'app', hasPaid: true, openReportCount: 2, isSuspended: true,
      })],
      total: 1,
      offset: 0,
      kind: 'registered',
    });

    const html = await htmlOf(AdminUsersPage);

    expect(html).toContain(`href="/admin/users/${id}?tab=generations" class="underline">1,200<`);
    expect(html).toContain('7 failed');
    expect(html).toContain(`href="/admin/users/${id}?tab=posts" class="underline">3<`);
    expect(html).toContain('>940<');
    expect(html).toContain('>App<');
    for (const mark of ['Suspended', 'Reported', 'Paid']) expect(html).toContain(`>${mark}<`);
  });

  it('names a guest a guest, links a linked one to its account, and says when an account has no name', async () => {
    const accountId = '50000000-0000-4000-8000-000000000005';
    searchAdminUsersMock.mockResolvedValue({
      users: [
        listRow('60000000-0000-4000-8000-000000000006', { isGuest: true }),
        listRow('70000000-0000-4000-8000-000000000007', { isGuest: true, linkedToUserId: accountId }),
        listRow(accountId),
      ],
      total: 3,
      offset: 0,
      kind: 'all',
    });

    const html = await htmlOf(AdminUsersPage, { kind: 'all' });

    expect(html).toContain('>Guest<');
    expect(html).toContain(`href="/admin/users/${accountId}" class="text-xs underline">Linked guest<`);
    expect(html).toContain('No name set');
    expect(html).toContain('3 users');
  });

  it('passes every filter on, and keeps the others when one is searched with', async () => {
    searchAdminUsersMock.mockResolvedValue({ users: [], total: 0, offset: 0, kind: 'guests' });

    const html = await htmlOf(AdminUsersPage, {
      kind: 'guests', q: 'abc', activity: 'only_failed', money: 'low_credits', state: 'reported', from: 'app', joined: '7d', sort: 'spent',
    });

    expect(searchAdminUsersMock).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
      term: 'abc', kind: 'guests', activity: 'only_failed', money: 'low_credits', state: 'reported', joinedOn: 'app', sort: 'spent',
      joinedAfter: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
    }));
    expect(chosen(html, 'kind')).toBe('guests');
    expect(chosen(html, 'activity')).toBe('only_failed');
    expect(html).toContain('No guests match these filters.');
    expect(html).toMatch(/href="\/admin\/users" class="[^"]*">Clear filters</);
  });

  it('shows an email address only to a search for one', async () => {
    const users = [listRow('40000000-0000-4000-8000-000000000004', { displayName: 'Ann', email: 'ann@example.com' })];
    searchAdminUsersMock.mockResolvedValue({ users, total: 1, offset: 0, kind: 'all' });

    expect(await htmlOf(AdminUsersPage, { q: 'ann@example' })).toContain('ann@example.com');
    expect(await htmlOf(AdminUsersPage, { q: 'ann' })).not.toContain('ann@example.com');
    expect(await htmlOf(AdminUsersPage, { q: '@ann' })).not.toContain('ann@example.com');
  });
});
