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
  sanctions: vi.fn(),
  partner: vi.fn(),
  ownAccounts: vi.fn(),
  people: vi.fn(),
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
  listAdminUserSanctions: mocks.sanctions,
  getAdminUserAccountState: mocks.accountState,
}));
vi.mock('@/lib/admin-referral-partner-service', () => ({
  CREATOR_PARTNER_INVITER_PERCENT: 20,
  getAdminReferralPartnerState: mocks.partner,
}));
vi.mock('@/lib/admin-own-account-service', () => ({ listAdminOwnAccounts: mocks.ownAccounts }));
vi.mock('@/lib/admin-people', () => ({ loadAdminPeople: mocks.people }));
vi.mock('@/lib/referral-route-service', () => ({ loadReferralProgramTerms: vi.fn(async () => null) }));
vi.mock('@/app/admin/(console)/users/[userId]/CreditAdjustmentForm', () => ({ CreditAdjustmentForm: () => <div data-form="credits" /> }));
vi.mock('@/app/admin/(console)/users/[userId]/UserSanctionForm', () => ({ UserSanctionForm: () => <div data-form="sanction" /> }));
vi.mock('@/app/admin/(console)/users/[userId]/ReferralPartnerForm', () => ({ ReferralPartnerForm: () => <div data-form="partner" /> }));
vi.mock('@/app/admin/(console)/users/[userId]/OwnAccountForm', () => ({
  OwnAccountForm: ({ userId, standing }: { userId: string; standing: string }) => <div data-form="own" data-says={`${userId} is ${standing}`} />,
}));

import AdminUserDetailPage from '@/app/admin/(console)/users/[userId]/page';

const USER_ID = '20000000-0000-4000-8000-000000000001';
const GUEST_ID = '20000000-0000-4000-8000-000000000002';
const OTHER_ID = '20000000-0000-4000-8000-000000000003';
const OPERATOR_ID = '10000000-0000-4000-8000-000000000001';
const FORMS = ['data-form="credits"', 'data-form="sanction"', 'data-form="partner"', 'data-form="own"'];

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
    mocks.sanctions.mockResolvedValue([]);
    mocks.partner.mockResolvedValue({ inviterRewardBps: null, history: [] });
    mocks.ownAccounts.mockResolvedValue([]);
    mocks.people.mockResolvedValue(new Map());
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

  it('says which purchases were tests in the store, and what the others were charged', async () => {
    const bought = { kind: 'mobile-iap', status: 'active', credits: 500, createdAt: '2026-12-21T00:00:00.000Z', reference: 'starter' };
    mocks.detail.mockResolvedValue({ ...DETAIL, purchases: [
      { ...bought, id: 'sale', amountSubunits: 499, currency: 'USD', country: 'US', atListPrice: false, isTest: false },
      { ...bought, id: 'store-test', amountSubunits: 41500, currency: 'INR', country: null, atListPrice: true, isTest: true },
    ] });

    const [sale, test] = [...(await draw({ tab: 'money' })).matchAll(/<tr.*?<\/tr>/g)].map(([row]) => row).slice(-2);

    expect(sale).toContain('>Mobile IAP<');
    expect(sale).toContain('$4.99');
    expect(sale).toContain('>United States<');
    expect(test).toContain('>Mobile IAP, a store test<');
    expect(test).toContain('our list price');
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

  // Written as it is, the "?cc=" of such an address would copy the message to somebody else.
  it('writes to exactly the address the account has, and offers no email without one', async () => {
    mocks.detail.mockResolvedValue({ ...DETAIL, email: 'mira+ads?cc=x%&y@mail.invalid' });
    const written = (await draw()).match(/href="mailto:([^"]*)"/)?.[1] ?? '';
    expect(written).toBe('mira%2Bads%3Fcc%3Dx%25%26y@mail.invalid');
    expect(decodeURIComponent(written)).toBe('mira+ads?cc=x%&y@mail.invalid');

    mocks.detail.mockResolvedValue({ ...DETAIL, email: null });
    expect(await draw()).not.toContain('mailto:');
  });

  it('names the operator behind each decision, and leads to their account', async () => {
    mocks.sanctions.mockResolvedValue([{
      id: 's1', action: 'suspend', reason: 'Spam', suspendedUntil: null, reviewerId: OPERATOR_ID, createdAt: '2026-12-01T00:00:00.000Z',
    }]);
    mocks.partner.mockResolvedValue({
      inviterRewardBps: 2000,
      history: [{ id: 'p1', inviterRewardBps: 2000, reason: 'Big audience', reviewerId: OTHER_ID, createdAt: '2026-12-02T00:00:00.000Z' }],
    });
    mocks.people.mockImplementation(async (_client: unknown, ids: string[]) => new Map(
      [{ id: OPERATOR_ID, displayName: 'Ops One', username: 'ops' }, { id: OTHER_ID, displayName: null, username: 'ops_two' }]
        .filter((person) => ids.includes(person.id))
        .map((person) => [person.id, person]),
    ));

    const html = await draw({ tab: 'actions' });

    expect(html).toMatch(new RegExp(`href="/admin/users/${OPERATOR_ID}"[^>]*>Ops One<`));
    expect(html).toMatch(new RegExp(`href="/admin/users/${OTHER_ID}"[^>]*>@ops_two<`));
  });

  describe('of one of our own accounts', () => {
    const typeOf = async () => (await draw()).replace(/<!-- -->/g, '').match(/>Type<\/span><div[^>]*>(.*?)<\/div>/)?.[1].replace(/<[^>]*>/g, '');
    const ownForm = async () => (await draw({ tab: 'actions' })).match(/data-says="([^"]*)"/)?.[1];

    it.each([
      ['nobody marked', [{ userId: OTHER_ID, isOfficial: false }], 'Registered account', 'unmarked'],
      ['an operator marked', [{ userId: USER_ID, isOfficial: false }], 'Registered account, one of ours', 'marked'],
      ['that is the official one', [{ userId: USER_ID, isOfficial: true }], 'Registered account, one of ours', 'official'],
    ])('says what an account %s is, and what can be done about it', async (_name, ownAccounts, type, standing) => {
      mocks.ownAccounts.mockResolvedValue(ownAccounts);

      expect(await typeOf()).toBe(type);
      expect(await ownForm()).toBe(`${USER_ID} is ${standing}`);
    });

    // A linked guest is marked through its account: a mark on the guest would make that whole account ours.
    it('reads a linked guest’s from its account, and offers no mark of its own', async () => {
      mocks.detail.mockResolvedValue({ ...DETAIL, email: null, accountKind: 'guest', linkedToUserId: OTHER_ID });

      mocks.ownAccounts.mockResolvedValue([{ userId: OTHER_ID, isOfficial: false }]);
      expect(await typeOf()).toBe('Guest, linked to 20000000…, one of ours');
      expect(await ownForm()).toBeUndefined();

      mocks.ownAccounts.mockResolvedValue([{ userId: USER_ID, isOfficial: false }]);
      expect(await typeOf()).toBe('Guest, linked to 20000000…');
    });

    it('can mark a guest session that never signed up, which is how a test phone looks', async () => {
      mocks.detail.mockResolvedValue({ ...DETAIL, email: null, accountKind: 'guest' });
      expect(await ownForm()).toBe(`${USER_ID} is unmarked`);

      mocks.ownAccounts.mockResolvedValue([{ userId: USER_ID, isOfficial: false }]);
      expect(await typeOf()).toBe('Guest session (never signed up), one of ours');
      expect(await ownForm()).toBe(`${USER_ID} is marked`);
    });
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
