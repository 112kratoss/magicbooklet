import { PassThrough } from 'node:stream';

import type { ComponentPropsWithoutRef, ReactElement } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ settled: vi.fn(), people: vi.fn() }));

vi.mock('@/lib/admin-auth', () => ({
  requireAdminIdentity: vi.fn(async () => ({
    subject: 'master', username: 'admin', reviewerUserId: '10000000-0000-4000-8000-000000000001',
  })),
}));
vi.mock('@/lib/server-helpers', () => ({ createServiceClient: () => ({ from: vi.fn() }) }));
vi.mock('next/link', () => ({ default: (props: ComponentPropsWithoutRef<'a'>) => <a {...props} /> }));
vi.mock('@/lib/creator-payout-ops', () => ({
  listOpenCreatorPayoutRequests: async () => [],
  listResolvedCreatorPayoutRequests: mocks.settled,
}));
vi.mock('@/lib/admin-people', () => ({ loadAdminPeople: mocks.people }));

import AdminPayoutsPage from '@/app/admin/(console)/payouts/page';

const OPERATOR = { id: '10000000-0000-4000-8000-000000000001', displayName: 'Ops One', username: 'ops' };

function settled(id: string, resolvedBy: string | null) {
  return {
    id, userId: '20000000-0000-4000-8000-000000000001', detachedUserId: null, username: 'mira', displayName: 'Mira',
    amountTokenSubunits: 1_200_000, amountUsd: '$120.00', payoutMethod: 'bank_transfer', status: 'paid',
    requestedAt: '2026-08-01T00:00:00.000Z', resolvedAt: '2026-08-04T12:00:00.000Z', resolvedBy,
    resolutionNote: null, externalReference: null,
  };
}

function toHtml(element: ReactElement): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const sink = new PassThrough();
    sink.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
    sink.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    sink.on('error', reject);
    const { pipe } = renderToPipeableStream(element, { onAllReady() { pipe(sink); }, onError: reject });
  });
}

describe('settled payouts', () => {
  it('name the operator who settled each one, leading to their account, and keep one whose operator is gone', async () => {
    mocks.settled.mockResolvedValue({ requests: [settled('p1', OPERATOR.id), settled('p2', null)], total: 2, offset: 0 });
    mocks.people.mockImplementation(async (_client: unknown, ids: Array<string | null>) => (
      new Map(ids.includes(OPERATOR.id) ? [[OPERATOR.id, OPERATOR]] : [])
    ));

    const html = await toHtml(await AdminPayoutsPage({ searchParams: Promise.resolve({}) }));
    const cells = [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('tbody td:last-child')];

    expect(cells.map((cell) => cell.textContent)).toEqual(['Ops One', '—']);
    expect(cells[0].querySelector('a')?.getAttribute('href')).toBe(`/admin/users/${OPERATOR.id}`);
    // Under the name the creator chose it by.
    expect(html).toContain('Indian bank transfer');
    expect(html).not.toContain('bank_transfer');
  });
});
