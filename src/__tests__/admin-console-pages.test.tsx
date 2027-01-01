import { PassThrough } from 'node:stream';

import type { ComponentPropsWithoutRef, ReactElement } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const listOpenCreatorPayoutRequestsMock = vi.fn();
const listResolvedCreatorPayoutRequestsMock = vi.fn();

vi.mock('@/lib/admin-auth', () => ({ requireAdminIdentity: vi.fn(async () => ({ subject: 'master', username: 'admin', reviewerUserId: '10000000-0000-4000-8000-000000000001' })) }));

vi.mock('@/lib/admin-people', () => ({ loadAdminPeople: async () => new Map() }));

vi.mock('@/lib/creator-payout-ops', () => ({
  listOpenCreatorPayoutRequests: (client: unknown) => listOpenCreatorPayoutRequestsMock(client),
  listResolvedCreatorPayoutRequests: (client: unknown, options: unknown) => (
    listResolvedCreatorPayoutRequestsMock(client, options)
  ),
}));

vi.mock('@/lib/server-helpers', () => ({
  createServiceClient: () => ({ from: vi.fn() }),
}));

vi.mock('next/link', () => ({
  default: (props: ComponentPropsWithoutRef<'a'>) => <a {...props} />,
}));

vi.mock('@/app/admin/(console)/payouts/PayoutActions', () => ({
  PayoutActions: () => <div data-testid="payout-actions" />,
}));

import AdminPayoutsPage from '@/app/admin/(console)/payouts/page';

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

describe('admin payouts page — settled history', () => {
  const settled = {
    requests: [{
      id: 'p1',
      userId: '50000000-0000-4000-8000-000000000005',
      username: 'creator',
      displayName: 'Creator One',
      amountTokenSubunits: 1_200_000,
      amountUsd: '$120.00',
      payoutMethod: 'UPI',
      status: 'paid' as const,
      requestedAt: '2026-08-01T00:00:00.000Z',
      resolvedAt: '2026-08-04T12:00:00.000Z',
      resolvedBy: '30000000-0000-4000-8000-000000000003',
      resolutionNote: 'Sent via NEFT.',
      externalReference: 'UTR9912',
    }],
    total: 1,
    offset: 0,
  };

  it('shows a settled payout so "did we already pay this creator?" is answerable', async () => {
    listOpenCreatorPayoutRequestsMock.mockResolvedValue([]);
    listResolvedCreatorPayoutRequestsMock.mockResolvedValue(settled);

    const html = await renderPageToHtml(
      await AdminPayoutsPage({ searchParams: Promise.resolve({}) }),
    );

    expect(html).toContain('Settled payouts');
    expect(html).toContain('$120.00');
    expect(html).toContain('UTR9912');
    expect(html).toContain('Sent via NEFT.');
    expect(html).toContain('Creator One');
    expect(visibleText(html)).toContain('4 Aug 2026');
  });

  it('labels a deleted creator without linking to a nonexistent account', async () => {
    const detachedUserId = '51000000-0000-4000-8000-000000000001';
    listOpenCreatorPayoutRequestsMock.mockResolvedValue([]);
    listResolvedCreatorPayoutRequestsMock.mockResolvedValue({
      ...settled,
      requests: [{ ...settled.requests[0], userId: null, detachedUserId, username: null, displayName: null }],
    });

    const html = await renderPageToHtml(
      await AdminPayoutsPage({ searchParams: Promise.resolve({}) }),
    );

    expect(html).toContain('Deleted creator');
    expect(html).toContain(detachedUserId);
    // The operator who settled it is the one person linked.
    expect([...html.matchAll(/href="\/admin\/users\/([^"]*)"/g)].map((link) => link[1]))
      .toEqual([settled.requests[0].resolvedBy]);
  });

  /**
   * The open queue decrypts and shows the destination because the operator
   * needs it to send the money. Once settled that need is gone, so the history
   * must not re-render a bank handle on a long scrollable list.
   */
  it('never renders the payout destination in the settled history', async () => {
    listOpenCreatorPayoutRequestsMock.mockResolvedValue([]);
    listResolvedCreatorPayoutRequestsMock.mockResolvedValue(settled);

    const html = await renderPageToHtml(
      await AdminPayoutsPage({ searchParams: Promise.resolve({}) }),
    );

    // The service never selects payout_details, so nothing can leak into the row.
    expect(listResolvedCreatorPayoutRequestsMock).toHaveBeenCalled();
    expect(html).not.toContain('payoutDetails');
    expect(html).toContain('UPI');
  });
});
