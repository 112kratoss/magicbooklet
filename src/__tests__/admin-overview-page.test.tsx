import { render, screen, within } from '@testing-library/react';
import type { ComponentPropsWithoutRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { AdminOverview } from '@/lib/admin-overview-service';
import type { BackendAlert } from '@/lib/backend-alerts';
import type { BackendOpsDashboard } from '@/lib/backend-ops-dashboard';

const { collectAdminOverview } = vi.hoisted(() => ({ collectAdminOverview: vi.fn() }));

vi.mock('@/lib/admin-auth', () => ({ requireAdminIdentity: async () => ({ username: 'admin' }) }));
vi.mock('@/lib/server-helpers', () => ({ createServiceClient: () => ({}) }));
vi.mock('@/lib/admin-overview-service', () => ({ collectAdminOverview }));
vi.mock('next/link', () => ({ default: (props: ComponentPropsWithoutRef<'a'>) => <a {...props} /> }));

import AdminOverviewPage from '@/app/admin/(console)/page';

const HOUR = 60 * 60;

const COUNTERS: AdminOverview['counters'] = {
  totalUsers: 1250,
  newUsers7d: 30,
  newUsersPrevious7d: 12,
  guestSessions: 4000,
  newGuestSessions7d: 1100,
  totalPosts: 90,
  newPosts7d: 6,
  newPostsPrevious7d: 8,
  generations24h: 55,
  generationsPrevious24h: 61,
  failedGenerations24h: 4,
  failedGenerationsPrevious24h: 2,
  paidOrders30d: 3,
  appOrders30d: 5,
};

const CREDITS: AdminOverview['credits'] = {
  held: 50000,
  heldActive: 12000,
  kie: 9000,
  kieReadAt: '2026-12-25T04:10:00.000Z',
  recharge: true,
  verdict: 'Kie is 3,000 credits short of what active people hold.',
};

function dashboard(overrides: Partial<BackendOpsDashboard> = {}, storageBytes: number | null = 0): BackendOpsDashboard {
  const panel = { status: 'ok' as const, href: '/api/ops/backend-dashboard', issueCount: 0, summary: 'No active issues.' };
  return {
    status: 'ok',
    checkedAt: '2026-12-25T04:30:00.000Z',
    buildId: 'abc1234',
    sources: { health: '', costs: '', alerts: '' },
    panels: [
      { ...panel, id: 'health', title: 'Backend health', metrics: { jobs: 18, missingEnvironmentCapabilities: null } },
      { ...panel, id: 'costs', title: 'Backend costs', metrics: { generationCreditCost: 1500, storageBytes } },
      { ...panel, id: 'alerts', title: 'Backend alerts', metrics: { moderationOpenReports: 7 } },
      {
        ...panel,
        id: 'kie-balance',
        title: 'Kie credit balance',
        metrics: { lastCheckedAt: '2026-12-25T04:10:00.000Z', lastCheckError: 'alert_delivery_failed' },
      },
    ],
    alerts: [],
    kieBalance: null,
    alertDelivery: {
      severity: 'ok', title: '', summary: '', dedupeKey: 'backend-alerts:ok', runbookPath: '', monitorEndpoints: [],
    },
    monitorEndpoints: [],
    ...overrides,
  };
}

async function open(overview: Partial<AdminOverview> = {}) {
  collectAdminOverview.mockResolvedValue({
    needs: [], counters: COUNTERS, credits: CREDITS, dashboard: dashboard(), dashboardError: null, ...overview,
  });
  render(await AdminOverviewPage());
}

const section = (heading: string) => within(screen.getByRole('heading', { name: heading }).closest('section')!);
const figure = (label: string) => section('Health').getByText(label).closest('div')!.textContent;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('what needs the operator', () => {
  it('opens where it is dealt with, and says how long it has waited', async () => {
    await open({
      needs: [
        { key: 'payments', title: '1 payment was taken', detail: 'Refund it.', href: '/admin/revenue?show=all', urgent: true },
        { key: 'kie', title: 'The balance is low', detail: 'Top it up.', urgent: false },
        { key: 'support', title: '2 chats are waiting', detail: 'Reply.', href: '/admin/support', urgent: false, waiting: { count: 2, seconds: 27 * HOUR } },
        { key: 'payouts', title: '1 creator is waiting', detail: 'Pay.', href: '/admin/payouts', urgent: false, waiting: { count: 1, seconds: 7 * 24 * HOUR } },
      ],
    });

    expect(section('Needs you').getAllByRole('listitem').map((row) => ({
      says: row.textContent,
      opens: within(row).queryByRole('link')?.getAttribute('href') ?? null,
      urgent: within(row).queryByLabelText('Urgent') !== null,
    }))).toEqual([
      { says: '1 payment was takenRefund it.', opens: '/admin/revenue?show=all', urgent: true },
      // Topped up at the provider's, so there is nowhere in the console to send anyone.
      { says: 'The balance is lowTop it up.', opens: null, urgent: false },
      { says: '2 chats are waitingOldest waiting 27 h · Reply.', opens: '/admin/support', urgent: false },
      { says: '1 creator is waitingWaiting 7 days · Pay.', opens: '/admin/payouts', urgent: false },
    ]);
    expect(screen.queryByText('Nothing is waiting on you.')).toBeNull();
  });

  it('is said to be nothing when it is nothing', async () => {
    await open();

    expect(section('Needs you').getByText('Nothing is waiting on you.')).toBeInTheDocument();
  });
});

describe('the figures', () => {
  it('say what they were before, and open the list they count', async () => {
    await open();

    const cards = screen.getAllByRole('link')
      .filter((link) => link.querySelector('p') && !link.closest('section')!.querySelector('h2'));
    expect(cards.map((card) => [
      card.getAttribute('href'),
      ...[...card.querySelectorAll('span, p')].map((part) => part.textContent),
    ])).toEqual([
      ['/admin/users', 'Accounts', '1,250', '+30 in 7 days, 12 the week before'],
      ['/admin/users?kind=guests', 'Guest sessions', '4,000', '+1,100 in 7 days'],
      ['/admin/posts', 'Posts', '90', '+6 in 7 days, 8 the week before'],
      ['/admin/generations?when=24h', 'Generations 24h', '55', '61 the day before'],
      ['/admin/generations?status=failed&when=24h', 'Failed 24h', '4', '2 the day before · Opens the reasons'],
      ['/admin/revenue?show=paid#orders', 'Paid orders 30d', '8', '3 web, 5 app'],
    ]);
  });
});

describe('the credits people hold beside the ones at Kie', () => {
  const credits = () => section('Credits');

  it('are both shown, with whether to recharge', async () => {
    await open();

    expect(credits().getByText('Recharge Kie')).toBeInTheDocument();
    expect(credits().getByText(CREDITS.verdict)).toBeInTheDocument();
    const held = credits().getByRole('link');
    expect(held).toHaveAttribute('href', '/admin/users?kind=all&sort=credits');
    expect(held).toHaveTextContent('Total user credits50,00012,000 with people active in the last 30 days');
    expect(credits().getByText('Credits in Kie').closest('div')!.parentElement).toHaveTextContent(/9,000Read .+, once an hour$/);
  });

  it('say so when Kie has enough', async () => {
    await open({ credits: { ...CREDITS, kie: 60000, recharge: false, verdict: 'Kie covers everything people hold.' } });

    expect(credits().getByText('Enough in Kie')).toBeInTheDocument();
    expect(credits().queryByText('Recharge Kie')).toBeNull();
  });

  it('do not pass a balance that was never read for an empty account', async () => {
    await open({ credits: { ...CREDITS, kie: null, kieReadAt: null, recharge: null, verdict: 'The Kie balance could not be read.' } });

    expect(credits().getByText('Unknown')).toBeInTheDocument();
    expect(credits().getByText('—')).toBeInTheDocument();
    expect(credits().getByText('No reading yet')).toBeInTheDocument();
  });
});

describe('the health of the backend', () => {
  const alert = (code: string, message: string, more: Partial<BackendAlert> = {}): BackendAlert => (
    { source: 'health', severity: 'warning', code, message, ...more }
  );

  it('is told in words, the operator’s own alerts first and the ones that need nothing last', async () => {
    await open({
      dashboard: dashboard({
        status: 'degraded',
        alerts: [
          alert('UPLOAD_RECLAIM_WITHHELD', '4 uploads are withheld.'),
          alert('QUEUE_AGE_UNREADABLE', 'template_run_jobs could not be read.'),
          alert('JOB_LATEST_RUN_FAILED', 'media-preview-repair latest run failed.', { severity: 'degraded' }),
          alert('FAILED_PAID_GENERATIONS', '2 paid generations failed.', { source: 'costs' }),
        ],
      }),
    });

    const rows = within(section('Health').getAllByRole('list')[0]).getAllByRole('listitem');
    expect(rows.map((row) => [
      within(row).getByRole('heading').textContent,
      within(row).getByText(/^(For you|For a developer|Nothing to do)$/).textContent,
      within(row).queryByRole('link')?.textContent ?? null,
      within(row).queryByRole('link')?.getAttribute('href') ?? null,
    ])).toEqual([
      ['Paid generations failed in the last day', 'For you', 'Open Generations', '/admin/generations?status=failed&when=24h'],
      ['“Make previews and feed copies” failed the last time it ran', 'For a developer', 'Open System', '/admin/system?runs=failed&job=media-preview-repair#runs'],
      ['Moving templates along could not be checked', 'For a developer', 'Open System', '/admin/system'],
      ['Some uploads are kept on purpose', 'Nothing to do', null, null],
    ]);
    // The code and its message stay for whoever is asked to fix it.
    expect(within(rows[1]).getByText('The alert itself').closest('details'))
      .toHaveTextContent('JOB_LATEST_RUN_FAILED: media-preview-repair latest run failed.');
  });

  it('says a thing once when two checks raise it, and keeps what each of them said', async () => {
    await open({
      dashboard: dashboard({
        status: 'warning',
        alerts: [
          alert('PROVIDER_DEPENDENCY_FAILURES', '3 calls failed.'),
          alert('PROVIDER_DEPENDENCY_FAILURES', '3 provider failures in the window.', { source: 'costs' }),
        ],
      }),
    });

    const [row, ...others] = within(section('Health').getAllByRole('list')[0]).getAllByRole('listitem');
    expect(others).toEqual([]);
    expect(row).toHaveTextContent('PROVIDER_DEPENDENCY_FAILURES: 3 calls failed.');
    expect(row).toHaveTextContent('PROVIDER_DEPENDENCY_FAILURES: 3 provider failures in the window.');
  });

  it('leaves the reports to the top of the page, without saying there are no alerts at all', async () => {
    await open({
      dashboard: dashboard({
        status: 'warning',
        alerts: [alert('MODERATION_QUEUE_AGE_WARNING', 'The oldest report is 300 minutes old.', { source: 'moderation' })],
      }),
    });

    expect(section('Health').queryByRole('list')).toBeNull();
    expect(section('Health').getByText('No other alerts.')).toBeInTheDocument();
    expect(section('Health').queryByText('Backend alerts')).toBeNull();
    expect(section('Health').queryByText('Open reports')).toBeNull();
  });

  it('says there are no alerts when everything is well', async () => {
    await open();

    expect(section('Health').getByText('No alerts.')).toBeInTheDocument();
  });

  it('is never called well when it could not be read, and takes nothing else off the page', async () => {
    await open({
      needs: [{ key: 'support', title: '1 chat is waiting', detail: 'Reply.', href: '/admin/support', urgent: false }],
      dashboard: null,
      dashboardError: 'collector down',
    });

    expect(section('Health').getByText('The health checks could not be read')).toBeInTheDocument();
    expect(section('Health').getByText('collector down')).toBeInTheDocument();
    expect(section('Health').queryByText(/No (other )?alerts/)).toBeNull();
    expect(section('Needs you').getByText('1 chat is waiting')).toBeInTheDocument();
    expect(screen.getByText('1,250')).toBeInTheDocument();
  });

  it.each([
    { bytes: 0, says: '0 MB' },
    { bytes: 250.44 * 1024 ** 2, says: '250.4 MB' },
    { bytes: 3.5 * 1024 ** 3, says: '3.5 GB' },
    { bytes: null, says: '—' },
  ])('says the files stored as $says', async ({ bytes, says }) => {
    await open({ dashboard: dashboard({}, bytes) });

    expect(figure('Files stored, 24 h')).toBe(`Files stored, 24 h${says}`);
  });

  it('writes times as India’s and a code’s words as words', async () => {
    await open();

    expect(figure('Last checked')).toBe('Last checked25 Dec 2026, 09:40 IST');
    expect(figure('Last check’s error')).toBe('Last check’s erroralert delivery failed');
    expect(figure('Missing settings')).toBe('Missing settings—');
  });

  it.each([
    { url: 'https://alerts.invalid/hook', says: 'Alerts are also sent as they happen.' },
    { url: '', says: 'Alerts are not sent as they happen; an hourly check on GitHub opens an issue there when something is failing.' },
  ])('says whether anyone is told of an alert: $says', async ({ url, says }) => {
    vi.stubEnv('BACKEND_ALERT_DELIVERY_URL', url);
    await open();

    expect(section('Health').getByText(/^Checked/)).toHaveTextContent(`Checked 25 Dec 2026, 10:00 IST · build abc1234. ${says}`);
  });
});
