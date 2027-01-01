import { PassThrough } from 'node:stream';

import type { ComponentPropsWithoutRef, ReactElement } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ search: vi.fn(), ownAccounts: vi.fn() }));

vi.mock('@/lib/admin-auth', () => ({
  requireAdminIdentity: vi.fn(async () => ({
    subject: 'master', username: 'admin', reviewerUserId: '10000000-0000-4000-8000-000000000001',
  })),
}));
vi.mock('@/lib/server-helpers', () => ({ createServiceClient: () => ({ from: vi.fn() }) }));
vi.mock('next/link', () => ({ default: (props: ComponentPropsWithoutRef<'a'>) => <a {...props} /> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock('@/lib/admin-users-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-users-service')>()),
  searchAdminUsers: mocks.search,
}));
vi.mock('@/lib/admin-own-account-service', () => ({ listAdminOwnAccounts: mocks.ownAccounts }));

import AdminUsersPage from '@/app/admin/(console)/users/page';

const OFFICIAL = '20000000-0000-4000-8000-000000000001';
const MARKED = '20000000-0000-4000-8000-000000000002';
const MARKED_GUEST = '20000000-0000-4000-8000-000000000003';
const PERSON = '20000000-0000-4000-8000-000000000004';
const PERSON_GUEST = '20000000-0000-4000-8000-000000000005';
const GUEST = '20000000-0000-4000-8000-000000000006';

function listRow(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id, username: null, displayName: null, avatarUrl: null, email: null, credits: 0, promotionalCredits: 0,
    createdAt: '2026-11-13T03:40:00.000Z', isGuest: false, linkedToUserId: null, isSuspended: false, joinedOn: null,
    hasPaid: false, generationCount: 0, failedGenerationCount: 0, publicPostCount: 0, creationCreditsSpent: 0,
    openReportCount: 0, lastActiveAt: null,
    ...overrides,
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

const draw = async (searchParams: Record<string, string> = {}) => (
  new DOMParser().parseFromString(
    await toHtml(await AdminUsersPage({ searchParams: Promise.resolve(searchParams) })),
    'text/html',
  )
);

const select = (page: Document, name: string) => page.querySelector<HTMLSelectElement>(`select[name="${name}"]`)!;

describe('our own accounts on the Users list', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.search.mockResolvedValue({ users: [], total: 0, offset: 0, kind: 'registered' });
    mocks.ownAccounts.mockResolvedValue([
      { userId: OFFICIAL, isOfficial: true },
      { userId: MARKED, isOfficial: false },
    ]);
  });

  // What a guest made counts as its account's, so the guest is ours when the account is, and only then.
  it('marks the official account, a marked one and the guests linked to them, and nobody else', async () => {
    mocks.search.mockResolvedValue({
      users: [
        listRow(OFFICIAL), listRow(MARKED), listRow(MARKED_GUEST, { isGuest: true, linkedToUserId: MARKED }),
        listRow(PERSON), listRow(PERSON_GUEST, { isGuest: true, linkedToUserId: PERSON }), listRow(GUEST, { isGuest: true }),
      ],
      total: 6,
      offset: 0,
      kind: 'all',
    });

    const page = await draw({ kind: 'all' });

    const ours = [...page.querySelectorAll('tbody tr')]
      .filter((row) => [...row.querySelectorAll('span')].some((mark) => mark.textContent === 'Ours'))
      .map((row) => row.querySelector('a')?.getAttribute('href'));
    expect(ours).toEqual([OFFICIAL, MARKED, MARKED_GUEST].map((id) => `/admin/users/${id}`));
  });

  // Insights and Revenue link here with these addresses.
  it.each([
    ['state', 'own', 'Our own'],
    ['state', 'others', 'Not ours'],
    ['money', 'unpaid_checkout', 'Opened checkout, never paid'],
  ])('lists the people behind ?%s=%s, on every page of them', async (name, value, label) => {
    mocks.search.mockResolvedValue({ users: [listRow(PERSON)], total: 120, offset: 0, kind: 'registered' });

    const page = await draw({ [name]: value, joined: '7d' });

    expect(mocks.search).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      [name]: value, joinedAfter: expect.any(String),
    }));
    expect(select(page, name).selectedOptions[0].textContent).toBe(label);
    const next = [...page.querySelectorAll('a')].find((link) => link.getAttribute('href')?.includes('offset=50'));
    expect(new URLSearchParams(next?.getAttribute('href')?.split('?')[1]).get(name)).toBe(value);
  });

  it('fails rather than list our own accounts as anyone’s', async () => {
    mocks.ownAccounts.mockRejectedValue(new Error('Isolated outage'));

    await expect(draw()).rejects.toThrow('Isolated outage');
  });
});
