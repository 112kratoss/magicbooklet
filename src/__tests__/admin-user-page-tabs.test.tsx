import { PassThrough } from 'node:stream';

import type { ComponentPropsWithoutRef, ReactElement } from 'react';
import { renderToPipeableStream } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  detail: vi.fn(),
  accountState: vi.fn(),
  generations: vi.fn(),
  models: vi.fn(),
  posts: vi.fn(),
  adjustments: vi.fn(),
}));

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
  getAdminUserDetail: mocks.detail,
}));
vi.mock('@/lib/admin-generations-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-generations-service')>()),
  listAdminGenerations: mocks.generations,
  listAdminModelCounts: mocks.models,
}));
vi.mock('@/lib/admin-posts-service', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/admin-posts-service')>()),
  listAdminPosts: mocks.posts,
}));
vi.mock('@/lib/admin-credit-adjustment-service', () => ({ listAdminCreditAdjustments: mocks.adjustments }));
vi.mock('@/lib/admin-user-sanction-service', () => ({
  listAdminUserSanctions: vi.fn(async () => []),
  getAdminUserAccountState: mocks.accountState,
}));
vi.mock('@/lib/admin-referral-partner-service', () => ({
  CREATOR_PARTNER_INVITER_PERCENT: 20,
  getAdminReferralPartnerState: vi.fn(async () => ({ inviterRewardBps: null, history: [] })),
}));
vi.mock('@/lib/referral-route-service', () => ({ loadReferralProgramTerms: vi.fn(async () => null) }));
vi.mock('@/app/admin/(console)/users/[userId]/CreditAdjustmentForm', () => ({ CreditAdjustmentForm: () => <div data-form="credits" /> }));
vi.mock('@/app/admin/(console)/users/[userId]/UserSanctionForm', () => ({ UserSanctionForm: () => <div data-form="sanction" /> }));
vi.mock('@/app/admin/(console)/users/[userId]/ReferralPartnerForm', () => ({ ReferralPartnerForm: () => <div data-form="partner" /> }));

import AdminUserDetailPage from '@/app/admin/(console)/users/[userId]/page';

const USER_ID = '20000000-0000-4000-8000-000000000001';
const GUEST_ID = '20000000-0000-4000-8000-000000000002';
const FORMS = ['data-form="credits"', 'data-form="sanction"', 'data-form="partner"'];

const DETAIL = {
  profile: {
    id: USER_ID, username: 'mira', displayName: 'Mira', avatarUrl: null, credits: 1283, promotionalCredits: 20,
    createdAt: '2026-12-20T20:00:00.000Z', bio: null, location: null, websiteUrl: null,
  },
  email: 'mira@mail.invalid', lastSignInAt: null, emailConfirmedAt: null, accountKind: 'registered', linkedToUserId: null,
  memberIds: [USER_ID, GUEST_ID], lastActiveAt: null, joinedOn: 'app',
  counts: { generations: 20, failedGenerations: 2, posts: 5, publicPosts: 4, followers: 0, following: 0, openReportsAgainst: 0 },
  spend: { lifetimeCreditsSpent: 1156, lifetimeCreditsSpentComplete: true, generationsLast30Days: 16 },
  purchases: [], creditGrants: [], wallet: null,
};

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

const draw = async (searchParams: Record<string, string> = {}) => toHtml(await AdminUserDetailPage({
  params: Promise.resolve({ userId: USER_ID }),
  searchParams: Promise.resolve(searchParams),
}));

describe('the tabs of a person’s page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.detail.mockResolvedValue(DETAIL);
    mocks.accountState.mockResolvedValue({ isSuspended: false, bannedUntil: null });
    mocks.generations.mockResolvedValue({ generations: [], total: 0, offset: 0 });
    mocks.models.mockResolvedValue([{ model: 'Kling 4.5', total: 3, failed: 1 }]);
    mocks.posts.mockResolvedValue({ posts: [], total: 0, offset: 0 });
    mocks.adjustments.mockResolvedValue([]);
  });

  it('opens on who the person is, and offers nothing that changes the account', async () => {
    const html = await draw();

    expect(html).toContain('mira@mail.invalid');
    expect(html).toMatch(/aria-current="page"[^>]*>Overview</);
    for (const form of FORMS) expect(html).not.toContain(form);
    expect(mocks.generations).not.toHaveBeenCalled();
    expect(mocks.posts).not.toHaveBeenCalled();
  });

  // The guest a device had before its owner signed in keeps its own id, and what it made is theirs.
  it('lists what they made as a guest too, through the filters of the Generations page', async () => {
    const html = await draw({ tab: 'generations', status: 'failed', model: 'Kling 4.5', offset: '30' });

    expect(mocks.generations).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      userIds: [USER_ID, GUEST_ID], status: 'failed', model: 'Kling 4.5', offset: 30,
    }));
    expect(mocks.models).toHaveBeenCalledWith(expect.anything(), undefined, [USER_ID, GUEST_ID]);
    // The tab stays as the filters change.
    expect(html).toContain('<input type="hidden" name="tab" value="generations"/>');
    expect(html).toContain('None of their generations match these filters.');
    expect(mocks.posts).not.toHaveBeenCalled();
  });

  it('lists their posts the same way', async () => {
    const html = await draw({ tab: 'posts', state: 'private' });

    expect(mocks.posts).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userIds: [USER_ID, GUEST_ID], state: 'private' }));
    expect(html).toContain('<input type="hidden" name="tab" value="posts"/>');
    expect(mocks.generations).not.toHaveBeenCalled();
  });

  it('keeps every form that changes the account under Actions', async () => {
    const html = await draw({ tab: 'actions' });
    for (const form of FORMS) expect(html).toContain(form);
  });

  it('offers a guest session no partner rate, for it invites nobody', async () => {
    mocks.detail.mockResolvedValue({ ...DETAIL, accountKind: 'guest' });
    const html = await draw({ tab: 'actions' });
    expect(html).toContain('data-form="credits"');
    expect(html).not.toContain('data-form="partner"');
  });

  it('opens on the overview for a tab it does not know, and says on every tab that the account is suspended', async () => {
    mocks.accountState.mockResolvedValue({ isSuspended: true, bannedUntil: '2026-12-31T18:30:00.000Z' });
    for (const tab of ['nonsense', 'money', 'posts']) {
      const html = await draw({ tab });
      expect(html).toContain('Account suspended');
      expect(html).toContain('1 Jan 2027, 00:00 IST');
      if (tab === 'nonsense') expect(html).toMatch(/aria-current="page"[^>]*>Overview</);
    }
  });
});
