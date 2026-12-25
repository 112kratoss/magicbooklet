import { cleanup, render, screen, within } from '@testing-library/react';
import type { ComponentPropsWithoutRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AdminInsights, AdminInsightFigures } from '@/lib/admin-insights-service';
import type { SearchQueryReportRow } from '@/lib/search-query-report';

const mocks = vi.hoisted(() => ({ collect: vi.fn(), client: { from: vi.fn() } }));

vi.mock('@/lib/admin-auth', () => ({ requireAdminIdentity: vi.fn(async () => ({ username: 'admin' })) }));
vi.mock('@/lib/server-helpers', () => ({ createServiceClient: () => mocks.client }));
vi.mock('@/lib/admin-insights-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-insights-service')>()),
  collectAdminInsights: mocks.collect,
}));
vi.mock('next/link', () => ({ default: (props: ComponentPropsWithoutRef<'a'>) => <a {...props} /> }));
vi.mock('next/navigation', () => ({ usePathname: () => '/admin/insights', useRouter: () => ({ push: vi.fn() }) }));

import AdminInsightsPage from '@/app/admin/(console)/insights/page';
import { AdminShell } from '@/app/admin/AdminShell';
import { ADMIN_FEATURES, indiaDaysBetween } from '@/lib/admin-insights-service';

const NOW = new Date('2026-12-25T05:20:00.000Z');
const LENGTHS = { '7d': 7, '30d': 30, '90d': 90 } as const;
const OFFICIAL = { userId: 'official', isOfficial: true };
const MARKED = [{ userId: 'one', isOfficial: false }, { userId: 'two', isOfficial: false }];

const figures = (given: Partial<AdminInsightFigures> = {}): AdminInsightFigures => ({
  newAccounts: 0, newAccountsApp: 0, newAccountsWeb: 0, activeAccounts: 0, makers: 0, creations: 0, failedCreations: 0,
  creditsSpent: 0, posters: 0, publicPosts: 0, webCheckouts: 0, webCheckoutsPaid: 0, appPurchases: 0, ...given,
});
const searchRow = (row: Partial<SearchQueryReportRow>) => row as SearchQueryReportRow;
const NOTHING_SEARCHED: AdminInsights['searches'] = {
  total: 0, foundNothing: 0, reporting: 0, openedNothing: 0, topFoundNothing: [], topOpenedNothing: [],
};

type Given = Partial<Omit<AdminInsights, 'now' | 'before' | 'days' | 'steps'>> & {
  now?: Partial<AdminInsightFigures>;
  before?: Partial<AdminInsightFigures>;
  /** By India day; any other day is a quiet one. */
  days?: Record<string, Partial<AdminInsightFigures>>;
  steps?: Partial<AdminInsights['steps']>;
};

/** Opens the page on made-up figures. */
async function open(given: Given = {}, address: Record<string, string> = {}) {
  mocks.collect.mockImplementation(async (_client: unknown, { window }: { window: AdminInsights['window'] }): Promise<AdminInsights> => ({
    window,
    opensRecordedSince: '2026-01-05T04:00:00.000Z',
    activeIsComparable: true,
    models: [],
    features: ADMIN_FEATURES.map((feature) => ({ feature, people: 0, uses: 0, usesBefore: 0 })),
    searches: NOTHING_SEARCHED,
    ownAccounts: [OFFICIAL, ...MARKED],
    ...given,
    now: figures(given.now),
    before: figures(given.before),
    days: indiaDaysBetween(new Date(NOW.getTime() - LENGTHS[window] * 86_400_000), NOW)
      .map((entry) => ({ ...entry, ...figures(given.days?.[entry.day]) })),
    steps: { joined: 0, made: 0, gotOne: 0, posted: 0, openedCheckout: 0, paid: 0, hadLaterDay: 0, cameBack: 0, ...given.steps },
  }));
  return render(await AdminInsightsPage({ searchParams: Promise.resolve(address) }));
}

function tile(label: string) {
  const card = screen.getByText(label, { selector: 'span' }).closest<HTMLElement>('.ui-card')!;
  const [value, hint] = [...card.querySelectorAll('p')].map((line) => line.textContent);
  return { value, hint, href: card.closest('a')?.getAttribute('href') ?? null };
}
const section = (title: string) => screen.getByRole('heading', { level: 2, name: title }).closest<HTMLElement>('section')!;
/** What a table's rows say, cell by cell. */
const rows = (within: HTMLElement) => [...within.querySelectorAll('tbody tr')]
  .map((row) => [...row.querySelectorAll('td')].map((cell) => cell.textContent));
const href = (name: string, inside: HTMLElement = document.body) => within(inside).getByRole('link', { name }).getAttribute('href');

describe('Insights', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('opens on the last 7 days without our own accounts, and on what its address says', async () => {
    await open();
    expect(mocks.collect).toHaveBeenLastCalledWith(mocks.client, { window: '7d', includeOwn: false });
    expect(screen.getByText('The last 7 days against the 7 days before.')).toBeInTheDocument();
    cleanup();

    await open({}, { when: '30d', ours: '1' });
    expect(mocks.collect).toHaveBeenLastCalledWith(mocks.client, { window: '30d', includeOwn: true });
    expect(screen.getByText('The last 30 days against the 30 days before.')).toBeInTheDocument();
    cleanup();

    await open({}, { when: '24h', ours: 'yes' });
    expect(mocks.collect).toHaveBeenLastCalledWith(mocks.client, { window: '7d', includeOwn: false });
  });

  it('keeps whose accounts count when the period changes, and the period when that does', async () => {
    await open({}, { when: '30d', ours: '1' });
    const periods = within(screen.getByRole('navigation', { name: 'Period' })).getAllByRole('link');
    expect(periods.map((link) => [link.textContent, link.getAttribute('href'), link.getAttribute('aria-current')])).toEqual([
      ['7 days', '/admin/insights?when=7d&ours=1', null],
      ['30 days', '/admin/insights?when=30d&ours=1', 'true'],
      ['90 days', '/admin/insights?when=90d&ours=1', null],
    ]);
    expect(href('Leave them out')).toBe('/admin/insights?when=30d');
    cleanup();

    await open({}, { when: '30d' });
    expect(href('Count them too')).toBe('/admin/insights?when=30d&ours=1');
  });

  it('says whose work is left out, and how to leave out more', async () => {
    await open();
    expect(screen.getByText(/^Our own accounts are left out\./)).toBeInTheDocument();
    // The guests linked to them are left out too, so the list holds both kinds.
    expect(href('See them')).toBe('/admin/users?kind=all&state=own');
    cleanup();

    await open({ ownAccounts: [OFFICIAL] });
    expect(screen.getByText(/^The official account is left out\. To leave out your own test accounts too, open each one and mark it under Actions\./)).toBeInTheDocument();
    expect(href('Count it too')).toBe('/admin/insights?when=7d&ours=1');
    cleanup();

    await open({ ownAccounts: [] });
    expect(screen.getByText(/^Every account is counted\./)).toBeInTheDocument();
    cleanup();

    await open({}, { ours: '1' });
    expect(screen.getByText(/^Our own accounts are counted\./)).toBeInTheDocument();
  });

  it('puts each figure beside the one before it, in words', async () => {
    await open({
      now: { newAccounts: 291, newAccountsApp: 210, newAccountsWeb: 80, activeAccounts: 40, makers: 31, creations: 104, failedCreations: 25, creditsSpent: 4120, posters: 12, publicPosts: 18, webCheckouts: 15, webCheckoutsPaid: 2, appPurchases: 1 },
      before: { newAccounts: 44, activeAccounts: 60, makers: 31, creations: 61, creditsSpent: 5230, publicPosts: 18, webCheckouts: 3 },
    });
    expect(['New accounts', 'Active accounts', 'People creating', 'Creations', 'Public posts', 'Credits on creations', 'Web checkouts', 'App purchases']
      .map((label) => [label, tile(label).value, tile(label).hint])).toEqual([
      // Where somebody started is known from their welcome credits alone.
      ['New accounts', '291', 'Up from 44 · 210 app, 80 web, 1 not known'],
      ['Active accounts', '40', 'Down from 60'],
      ['People creating', '31', 'Same as before'],
      ['Creations', '104', 'Up from 61 · 25 failed (24%)'],
      ['Public posts', '18', 'Same as before · by 12 people'],
      ['Credits on creations', '4,120', 'Down from 5,230'],
      ['Web checkouts', '15', 'Up from 3 · 2 paid'],
      ['App purchases', '1', 'None before'],
    ]);
  });

  it('adds only what there is something to say about', async () => {
    await open({ now: { newAccounts: 3, newAccountsApp: 2, newAccountsWeb: 1 } });
    expect(tile('New accounts').hint).toBe('None before · 2 app, 1 web');
    cleanup();

    await open({ now: { newAccounts: 1, creations: 3, posters: 1, publicPosts: 2, webCheckouts: 1 } });
    expect(tile('New accounts').hint).toBe('None before');
    expect(tile('Creations').hint).toBe('None before');
    expect(tile('Public posts').hint).toBe('None before · by 1 person');
    expect(tile('Web checkouts').hint).toBe('None before · none paid');
    cleanup();

    await open();
    expect(tile('Public posts').hint).toBe('Same as before');
    expect(tile('Web checkouts').hint).toBe('Same as before');
  });

  // Before opening was recorded far fewer people counted as active, so the rise would be ours and not theirs.
  it('does not compare active accounts with a time that did not record who opened the app', async () => {
    await open({ activeIsComparable: false, now: { activeAccounts: 40 }, before: { activeAccounts: 6 } });
    expect(tile('Active accounts').hint).toBe('Opened the app or site, or did something');
  });

  it('opens each figure’s own list: the same period, and without ours when they are left out', async () => {
    const lists = () => ['New accounts', 'Creations', 'Public posts', 'Web checkouts', 'App purchases'].map((label) => tile(label).href);
    await open({}, { when: '30d' });
    expect(lists()).toEqual([
      '/admin/users?joined=30d&state=others',
      '/admin/generations?when=30d&whose=others',
      '/admin/posts?when=30d&state=public&whose=others',
      // Every checkout counts there, paid or not; an app purchase only once it is paid.
      '/admin/revenue?window=30&place=web&whose=others#orders',
      '/admin/revenue?window=30&show=paid&place=app&whose=others#orders',
    ]);
    expect(['Active accounts', 'People creating', 'Credits on creations'].map((label) => tile(label).href)).toEqual([null, null, null]);
    cleanup();

    await open({}, { ours: '1' });
    expect(lists()).toEqual([
      '/admin/users?joined=7d',
      '/admin/generations?when=7d',
      '/admin/posts?when=7d&state=public',
      '/admin/revenue?window=7&place=web#orders',
      '/admin/revenue?window=7&show=paid&place=app#orders',
    ]);
  });

  it('charts each day, a failed creation counted once', async () => {
    await open({ days: { '2026-12-20': { newAccounts: 12, activeAccounts: 30, creations: 9, failedCreations: 2, publicPosts: 1 } } });
    const charts = within(section('Day by day')).getAllByRole('group', { name: /by day/ })
      .map((chart) => chart.getAttribute('aria-label'));
    expect(charts).toEqual([
      'New accounts by day, highest on Sun 20 Dec with 12.',
      'Active accounts by day, highest on Sun 20 Dec with 30.',
      'Creations by day, highest on Sun 20 Dec with 9.',
      'Public posts by day, highest on Sun 20 Dec with 1.',
    ]);
  });

  it('gives the days as a table too, the newest first', async () => {
    await open({
      days: {
        '2026-12-24': {
          newAccounts: 11, activeAccounts: 22, makers: 8, creations: 13, failedCreations: 7, publicPosts: 2,
          creditsSpent: 1156, webCheckouts: 3, webCheckoutsPaid: 1, appPurchases: 4,
        },
      },
    });
    const table = within(section('Day by day')).getByText('Show the days as a table').closest('details')!;
    expect([...table.querySelectorAll('th')].map((heading) => heading.textContent)).toEqual([
      'Day', 'New accounts', 'Active', 'Creating', 'Creations', 'Failed', 'Public posts', 'Credits on creations', 'Web checkouts', 'Paid', 'App purchases',
    ]);
    const days = rows(table);
    expect(days.map(([day]) => day)).toEqual([
      'Fri 25 DecPart of a day', 'Thu 24 Dec', 'Wed 23 Dec', 'Tue 22 Dec', 'Mon 21 Dec', 'Sun 20 Dec', 'Sat 19 Dec', 'Fri 18 DecPart of a day',
    ]);
    expect(days[1]).toEqual(['Thu 24 Dec', '11', '22', '8', '13', '7', '2', '1,156', '3', '1', '4']);
  });

  it('says when opening the app began to be recorded, if that was inside the period', async () => {
    const recorded = /Opening the app is recorded since 7 Dec 2026; before that, only accounts that did something count as active\./;
    const opensRecordedSince = '2026-12-06T18:40:00.000Z';
    await open({ opensRecordedSince }, { when: '30d' });
    expect(screen.getByText(recorded)).toBeInTheDocument();
    cleanup();

    await open({ opensRecordedSince });
    expect(screen.queryByText(/Opening the app is recorded/)).toBeNull();
    cleanup();
    await open({ opensRecordedSince: null });
    expect(screen.queryByText(/Opening the app is recorded/)).toBeNull();
  });

  describe('how far new accounts got', () => {
    const steps = () => [...section('How far new accounts got').querySelectorAll('dl > div')]
      .map((row) => [row.querySelector('dt')!.textContent, row.querySelector('dd')!.textContent]);

    it('shares every step out of those who joined', async () => {
      await open({ steps: { joined: 291, made: 160, gotOne: 121, posted: 12, openedCheckout: 7, paid: 1, hadLaterDay: 290, cameBack: 35 } });
      expect(steps()).toEqual([
        ['Joined', '291 (100%)'],
        ['Made something', '160 (55%)'],
        ['Got a result', '121 (42%)'],
        ['Posted publicly', '12 (4%)'],
        ['Opened a checkout', '7 (2%)'],
        // Not 0%: somebody did.
        ['Paid', '1 (under 1%)'],
      ]);
      expect(screen.getByText('Came back on a later day: 35 of the 290 who have had one (12%).')).toBeInTheDocument();
    });

    it('does not judge who came back before anybody has had a later day', async () => {
      await open({ steps: { joined: 4, made: 2 } });
      expect(steps()[5]).toEqual(['Paid', '0 (0%)']);
      expect(screen.queryByText(/Came back/)).toBeNull();
      cleanup();

      await open({ steps: { joined: 4, hadLaterDay: 1 } });
      expect(screen.getByText('Came back on a later day: 0 of the 1 who has had one (0%).')).toBeInTheDocument();
    });

    it('says from when coming back only to look was recorded, if that was inside the period', async () => {
      const opensRecordedSince = '2026-12-06T18:40:00.000Z';
      const cameBack = () => screen.getByText(/^Came back on a later day/).textContent;
      await open({ opensRecordedSince, steps: { joined: 9, hadLaterDay: 8, cameBack: 2 } }, { when: '30d' });
      expect(cameBack()).toBe('Came back on a later day: 2 of the 8 who have had one (25%). Coming back only to look is recorded since 7 Dec 2026.');
      cleanup();

      await open({ opensRecordedSince, steps: { joined: 9, hadLaterDay: 8, cameBack: 2 } });
      expect(cameBack()).toBe('Came back on a later day: 2 of the 8 who have had one (25%).');
    });

    it('says so when nobody joined', async () => {
      await open();
      expect(within(section('How far new accounts got')).getByText('Nobody joined in this period.')).toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/NaN|Infinity/);
    });
  });

  describe('the models', () => {
    const model = (name: string | null, runs: number, failed: number) => ({
      model: name, runs, runsBefore: 61, failed, people: 31, creditsSpent: 4120, typicalSeconds: 212 as number | null,
    });

    it('opens the runs behind a model’s count, and behind its failures', async () => {
      await open({ models: [model('maker/video 2', 104, 25)] }, { when: '30d' });
      const table = section('Models');
      expect(rows(table)).toEqual([['maker/video 2', '104', '61', '25 (24%)', '31', '4,120', '4 min']]);
      expect(href('maker/video 2', table)).toBe('/admin/generations?model=maker%2Fvideo+2&when=30d&whose=others');
      expect(href('25 (24%)', table)).toBe('/admin/generations?status=failed&model=maker%2Fvideo+2&when=30d&whose=others');
      cleanup();

      await open({ models: [model('maker/video 2', 104, 25)] }, { ours: '1' });
      expect(href('25 (24%)')).toBe('/admin/generations?status=failed&model=maker%2Fvideo+2&when=7d');
    });

    it('finds the runs whose model was not recorded, and claims no wait where none finished', async () => {
      await open({ models: [{ ...model(null, 1, 0), typicalSeconds: null }] });
      expect(rows(section('Models'))).toEqual([['Not recorded', '1', '61', '0', '31', '4,120', '—']]);
      expect(href('Not recorded')).toBe('/admin/generations?model=0&when=7d&whose=others');
    });

    it('marks a model as failing from a fifth of its runs, once five of them have', async () => {
      await open({ models: [model('a fifth', 25, 5), model('nearly a fifth', 26, 5), model('all four', 4, 4)] });
      const marked = within(section('Models')).getAllByRole('link', { name: /%/ })
        .map((link) => [link.textContent, link.className.includes('danger')]);
      expect(marked).toEqual([['5 (20%)', true], ['5 (19%)', false], ['4 (100%)', false]]);
    });

    it('tells a period in which nothing was made from one whose creations are gone', async () => {
      await open();
      expect(within(section('Models')).getByText('Nothing was made in this period.')).toBeInTheDocument();
      cleanup();
      await open({ now: { creations: 2 } });
      expect(within(section('Models')).getByText('Everything made in this period has been deleted since.')).toBeInTheDocument();
    });
  });

  it('lists every feature by its name, one nobody used included', async () => {
    await open({
      features: ADMIN_FEATURES.map((feature, index) => (
        index === 0 ? { feature, people: 14, uses: 60, usesBefore: 12 } : { feature, people: 0, uses: 0, usesBefore: 0 }
      )),
    });
    const listed = rows(section('What people use'));
    expect(listed).toHaveLength(ADMIN_FEATURES.length);
    expect(listed[0]).toEqual(['Templates', '14', '60', '12']);
    expect(listed.map(([name]) => name)).toEqual(expect.arrayContaining(['Studio templates (such as Anime Studio)', 'Agents (Claude, ChatGPT)']));
  });

  it('does not say nobody did what is no longer on record', async () => {
    await open({ features: [{ feature: 'shares', people: 13, uses: 17, usesBefore: null }] }, { when: '90d' });
    expect(rows(section('What people use'))).toEqual([['Shares', '13', '17', 'Not kept']]);
  });

  describe('the searches', () => {
    it('sums them up and lists the ones that went wrong', async () => {
      await open({
        searches: {
          total: 120, foundNothing: 30, reporting: 60, openedNothing: 18,
          topFoundNothing: [searchRow({ query: 'neon market', zeroResultSearches: 6, unopenedSearches: 0 })],
          topOpenedNothing: [searchRow({ query: 'anime', zeroResultSearches: 0, unopenedSearches: 9 })],
        },
      });
      const part = section('Searches');
      expect(within(part).getByText(
        '120 searches. 30 found nothing (25%). Of the 60 that can tell us, 18 found something and nothing was opened.',
      )).toBeInTheDocument();
      expect([...part.querySelectorAll('table')].map((table) => rows(table))).toEqual([[['neon market', '6']], [['anime', '9']]]);
    });

    it('leaves out what there is none of', async () => {
      await open({ searches: { ...NOTHING_SEARCHED, total: 1, reporting: 1 } });
      expect(within(section('Searches')).getByText('1 search.')).toBeInTheDocument();
      expect(section('Searches').querySelector('table')).toBeNull();
      cleanup();

      await open();
      expect(within(section('Searches')).getByText('No searches in this period.')).toBeInTheDocument();
    });
  });

  it('is in the menu, right under Overview', () => {
    render(<AdminShell username="admin">{null}</AdminShell>);
    const menu = within(screen.getByRole('navigation', { name: 'Admin sections' })).getAllByRole('link');
    expect(menu.slice(0, 2).map((link) => [link.textContent, link.getAttribute('href'), link.getAttribute('aria-current')])).toEqual([
      ['Overview', '/admin', null],
      ['Insights', '/admin/insights', 'page'],
    ]);
  });

  it('fails when its figures cannot be read, rather than showing zeros', async () => {
    mocks.collect.mockRejectedValue(new Error('the counts are down'));
    await expect(AdminInsightsPage({ searchParams: Promise.resolve({}) })).rejects.toThrow('the counts are down');
  });
});
