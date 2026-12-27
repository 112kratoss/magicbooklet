import { requireAdminIdentity } from '@/lib/admin-auth';
import Link from 'next/link';
import { ArrowLeft, ExternalLink, Mail, ShieldBan } from 'lucide-react';
import clsx from 'clsx';

import { Surface, Text } from '@/components/DesignSystem';
import { listAdminCreditAdjustments } from '@/lib/admin-credit-adjustment-service';
import { listAdminOwnAccounts, type AdminOwnAccount } from '@/lib/admin-own-account-service';
import { loadAdminPeople } from '@/lib/admin-people';
import {
  CREATOR_PARTNER_INVITER_PERCENT,
  getAdminReferralPartnerState,
} from '@/lib/admin-referral-partner-service';
import {
  getAdminUserAccountState,
  listAdminUserSanctions,
} from '@/lib/admin-user-sanction-service';
import { listAdminGenerations, listAdminModelCounts } from '@/lib/admin-generations-service';
import { listAdminPosts } from '@/lib/admin-posts-service';
import { getAdminUserDetail, type AdminUserDetail } from '@/lib/admin-users-service';
import { formatTokenSubunitsAsUsd } from '@/lib/creator-payouts';
import { loadReferralProgramTerms } from '@/lib/referral-route-service';
import { createServiceClient } from '@/lib/server-helpers';

import {
  DataTable,
  EmptyState,
  OrderAmount,
  PageHeader,
  Pagination,
  PersonLink,
  StatCard,
  StatusBadge,
  Td,
  countryName,
  formatRelative,
  formatTimestamp,
  mailtoHref,
  parseOffset,
  paymentStatusLabel,
  shortId,
  statusTone,
} from '../../AdminUi';
import { FilterBar } from '../../FilterBar';
import { GenerationsTable } from '../../generations/GenerationsTable';
import { readGenerationFilters, type GenerationFilterParams } from '../../generations/generation-filters';
import { PostsTable } from '../../posts/PostsTable';
import { readPostFilters, type PostFilterParams } from '../../posts/post-filters';
import { CreditAdjustmentForm } from './CreditAdjustmentForm';
import { OwnAccountForm } from './OwnAccountForm';
import { ReferralPartnerForm } from './ReferralPartnerForm';
import { UserNotFoundPanel } from './UserNotFoundPanel';
import { UserSanctionForm } from './UserSanctionForm';

export const dynamic = 'force-dynamic';

function Detail({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <Text as="span" variant="caption" className="uppercase tracking-[0.08em]">{label}</Text>
      <div className="mt-0.5 break-words text-sm text-[var(--ui-text-secondary)]">{value}</div>
    </div>
  );
}

const TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'generations', label: 'Generations' },
  { value: 'posts', label: 'Posts' },
  { value: 'money', label: 'Credits & purchases' },
  { value: 'actions', label: 'Actions' },
] as const;
type Tab = (typeof TABS)[number]['value'];

const LIST_PAGE_SIZE = 30;

type TabParams = GenerationFilterParams & PostFilterParams & { tab?: string; offset?: string };

type Client = ReturnType<typeof createServiceClient>;

function OverviewTab({ detail, isOurs }: { detail: AdminUserDetail; isOurs: boolean }) {
  return (
    <section>
      <Surface variant="card" padding="md">
        <Text as="h2" variant="label" className="mb-3">Account</Text>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <Detail label="User id" value={<span className="font-mono text-xs">{detail.profile.id}</span>} />
          <Detail
            label="Type"
            value={(
              <>
                {detail.accountKind === 'registered'
                  ? 'Registered account'
                  : detail.linkedToUserId
                    ? (
                      <>
                        Guest, linked to{' '}
                        <Link href={`/admin/users/${detail.linkedToUserId}`} className="underline">
                          {shortId(detail.linkedToUserId)}
                        </Link>
                      </>
                    )
                    : 'Guest session (never signed up)'}
                {isOurs ? ', one of ours' : null}
              </>
            )}
          />
          <Detail label="Email" value={detail.email ?? '—'} />
          <Detail label="Joined" value={formatTimestamp(detail.profile.createdAt)} />
          <Detail label="Started on" value={detail.joinedOn === 'app' ? 'App' : detail.joinedOn === 'web' ? 'Web' : 'Not known'} />
          <Detail label="Last active" value={formatRelative(detail.lastActiveAt)} />
          <Detail label="Last sign in" value={formatTimestamp(detail.lastSignInAt)} />
          <Detail label="Email confirmed" value={formatTimestamp(detail.emailConfirmedAt)} />
          <Detail label="Followers" value={detail.counts.followers} />
          <Detail label="Following" value={detail.counts.following} />
          <Detail
            label="Lifetime credits spent"
            value={detail.spend.lifetimeCreditsSpentComplete
              ? detail.spend.lifetimeCreditsSpent.toLocaleString()
              : `At least ${detail.spend.lifetimeCreditsSpent.toLocaleString()} (newest history only)`}
          />
          <Detail label="Location" value={detail.profile.location ?? '—'} />
          <Detail label="Website" value={detail.profile.websiteUrl ?? '—'} />
          <Detail
            label="Creator wallet"
            value={detail.wallet
              ? `${formatTokenSubunitsAsUsd(detail.wallet.availableTokenSubunits)} available`
              : 'No wallet'}
          />
        </div>
      </Surface>
    </section>
  );
}

async function GenerationsTab({ client, detail, params }: { client: Client; detail: AdminUserDetail; params: TabParams }) {
  const { filters, selects, search, present } = readGenerationFilters(params);
  const basePath = `/admin/users/${detail.profile.id}`;
  const [list, models] = await Promise.all([
    listAdminGenerations(client, {
      ...filters,
      userIds: detail.memberIds,
      limit: LIST_PAGE_SIZE,
      offset: parseOffset(params.offset, LIST_PAGE_SIZE),
    }),
    listAdminModelCounts(client, filters.since, detail.memberIds),
  ]);

  return (
    <section aria-label="Generations">
      <FilterBar
        action={basePath}
        search={{ value: search, placeholder: 'Model, error, public prompt, ID', label: 'Search their generations' }}
        selects={selects(models)}
        keep={{ tab: 'generations' }}
        carry={present.reason ? { reason: present.reason } : undefined}
      />
      {list.generations.length === 0
        ? <EmptyState message={detail.counts.generations === 0 ? 'They have not made anything yet.' : 'None of their generations match these filters.'} />
        : <GenerationsTable generations={list.generations} />}
      <Pagination
        basePath={basePath}
        offset={list.offset}
        pageSize={LIST_PAGE_SIZE}
        total={list.total}
        otherParams={{ tab: 'generations', ...present }}
        noun="generations"
      />
    </section>
  );
}

async function PostsTab({ client, detail, params }: { client: Client; detail: AdminUserDetail; params: TabParams }) {
  const { filters, selects, search, present } = readPostFilters(params);
  const basePath = `/admin/users/${detail.profile.id}`;
  const list = await listAdminPosts(client, {
    ...filters,
    userIds: detail.memberIds,
    limit: LIST_PAGE_SIZE,
    offset: parseOffset(params.offset, LIST_PAGE_SIZE),
  });

  return (
    <section aria-label="Posts">
      <FilterBar
        action={basePath}
        search={{ value: search, placeholder: 'Title, words in the post, or an ID', label: 'Search their posts' }}
        selects={selects}
        keep={{ tab: 'posts' }}
      />
      {list.posts.length === 0
        ? <EmptyState message={detail.counts.posts === 0 ? 'They have not posted yet.' : 'None of their posts match these filters.'} />
        : <PostsTable posts={list.posts} />}
      <Pagination
        basePath={basePath}
        offset={list.offset}
        pageSize={LIST_PAGE_SIZE}
        total={list.total}
        otherParams={{ tab: 'posts', ...present }}
        noun="posts"
      />
    </section>
  );
}

async function MoneyTab({ client, detail }: { client: Client; detail: AdminUserDetail }) {
  const adjustments = await listAdminCreditAdjustments(client, detail.profile.id);
  return (
    <>
      <section>
        <Text as="h2" variant="cardTitle" className="mb-3">Purchases</Text>
        {detail.purchases.length === 0 ? (
          <EmptyState message="No purchases on record." />
        ) : (
          <DataTable columns={['Date', 'Rail', 'Status', 'Amount', 'Country', 'Credits', 'Reference']}>
            {detail.purchases.map((purchase) => (
              <tr key={`${purchase.kind}-${purchase.id}`}>
                <Td>{formatTimestamp(purchase.createdAt)}</Td>
                <Td>{purchase.kind === 'razorpay' ? 'Razorpay (web)' : purchase.isTest ? 'Mobile IAP, a store test' : 'Mobile IAP'}</Td>
                <Td><StatusBadge status={paymentStatusLabel(purchase.status)} tone={statusTone(purchase.status)} /></Td>
                <Td><OrderAmount order={purchase} /></Td>
                <Td>{countryName(purchase.country)}</Td>
                <Td>{purchase.credits?.toLocaleString() ?? '—'}</Td>
                <Td mono>{purchase.reference ?? '—'}</Td>
              </tr>
            ))}
          </DataTable>
        )}
      </section>

      <section className="mt-8">
        <Text as="h2" variant="cardTitle" className="mb-3">Credit grants & adjustments</Text>
        {detail.creditGrants.length === 0 && adjustments.length === 0 ? (
          <EmptyState message="No credit grants or operator adjustments on record." />
        ) : (
          <DataTable columns={['Date', 'Source', 'Credits', 'Promo credits', 'Reason / program']}>
            {adjustments.map((adjustment) => (
              <tr key={adjustment.id}>
                <Td>{formatTimestamp(adjustment.createdAt)}</Td>
                <Td><StatusBadge status="admin" tone="warning" /></Td>
                <Td>{adjustment.creditsDelta > 0 ? `+${adjustment.creditsDelta}` : adjustment.creditsDelta}</Td>
                <Td>
                  {adjustment.promotionalCreditsDelta > 0
                    ? `+${adjustment.promotionalCreditsDelta}`
                    : adjustment.promotionalCreditsDelta}
                </Td>
                <Td>{adjustment.reason}</Td>
              </tr>
            ))}
            {detail.creditGrants.map((grant) => (
              <tr key={grant.id}>
                <Td>{formatTimestamp(grant.claimedAt)}</Td>
                <Td>{grant.sourceSurface}</Td>
                <Td>{grant.amount > 0 ? `+${grant.amount}` : grant.amount}</Td>
                <Td>{grant.promotionalAmount > 0 ? `+${grant.promotionalAmount}` : grant.promotionalAmount}</Td>
                <Td mono>{grant.programKey}</Td>
              </tr>
            ))}
          </DataTable>
        )}
      </section>
    </>
  );
}

async function ActionsTab({
  client,
  detail,
  accountState,
  ownAccount,
}: {
  client: Client;
  detail: AdminUserDetail;
  accountState: Awaited<ReturnType<typeof getAdminUserAccountState>>;
  ownAccount: AdminOwnAccount | undefined;
}) {
  // The program's terms only name the standard rate beside the partner form,
  // so a failed read (null) leaves the words generic rather than failing the page.
  const [sanctions, partner, programTerms] = await Promise.all([
    listAdminUserSanctions(client, detail.profile.id),
    getAdminReferralPartnerState(client, detail.profile.id),
    loadReferralProgramTerms(),
  ]);
  const operators = await loadAdminPeople(
    client,
    [...sanctions, ...partner.history].map((decision) => decision.reviewerId),
  );

  return (
    <>
      <section>
        <CreditAdjustmentForm
          userId={detail.profile.id}
          credits={detail.profile.credits}
          promotionalCredits={detail.profile.promotionalCredits}
        />
      </section>

      <section className="mt-8">
        <UserSanctionForm
          userId={detail.profile.id}
          isSuspended={accountState.isSuspended}
          bannedUntil={accountState.bannedUntil ? formatTimestamp(accountState.bannedUntil) : null}
        />
      </section>

      <section className="mt-8">
        <Text as="h2" variant="cardTitle" className="mb-3">Account sanctions</Text>
        {sanctions.length === 0 ? (
          <EmptyState message="No suspensions or reinstatements on record." />
        ) : (
          <DataTable columns={['Date', 'Action', 'Until', 'Reason', 'Operator']}>
            {sanctions.map((sanction) => (
              <tr key={sanction.id}>
                <Td>{formatTimestamp(sanction.createdAt)}</Td>
                <Td>
                  <StatusBadge
                    status={sanction.action === 'suspend' ? 'suspended' : 'reinstated'}
                    tone={sanction.action === 'suspend' ? 'danger' : 'ok'}
                  />
                </Td>
                <Td>{sanction.action === 'suspend' ? formatTimestamp(sanction.suspendedUntil) : '—'}</Td>
                <Td truncateWidth={320}>{sanction.reason}</Td>
                <Td><PersonLink userId={sanction.reviewerId} person={operators.get(sanction.reviewerId)} /></Td>
              </tr>
            ))}
          </DataTable>
        )}
      </section>

      {/* A guest session invites nobody, so it has no partner rate to set. */}
      {detail.accountKind === 'registered' ? (
        <>
          <section className="mt-8">
            <ReferralPartnerForm
              userId={detail.profile.id}
              partnerPercent={partner.inviterRewardBps === null ? null : partner.inviterRewardBps / 100}
              creatorPartnerPercent={CREATOR_PARTNER_INVITER_PERCENT}
              programPercent={programTerms?.inviterPercent ?? null}
            />
          </section>

          {partner.history.length > 0 ? (
            <section className="mt-8">
              <Text as="h2" variant="cardTitle" className="mb-3">Creator partner decisions</Text>
              <DataTable columns={['Date', 'Decision', 'Reason', 'Operator']}>
                {partner.history.map((decision) => (
                  <tr key={decision.id}>
                    <Td>{formatTimestamp(decision.createdAt)}</Td>
                    <Td>
                      <StatusBadge
                        status={decision.inviterRewardBps === null
                          ? 'ended'
                          : `partner ${decision.inviterRewardBps / 100}%`}
                        tone={decision.inviterRewardBps === null ? 'neutral' : 'ok'}
                      />
                    </Td>
                    <Td truncateWidth={320}>{decision.reason}</Td>
                    <Td><PersonLink userId={decision.reviewerId} person={operators.get(decision.reviewerId)} /></Td>
                  </tr>
                ))}
              </DataTable>
            </section>
          ) : null}
        </>
      ) : null}

      {/* A linked guest is its account's, and so is the mark. */}
      {detail.linkedToUserId ? null : (
        <section className="mt-8">
          <OwnAccountForm
            userId={detail.profile.id}
            standing={!ownAccount ? 'unmarked' : ownAccount.isOfficial ? 'official' : 'marked'}
          />
        </section>
      )}
    </>
  );
}

export default async function AdminUserDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ userId: string }>;
  searchParams: Promise<TabParams>;
}) {
  await requireAdminIdentity();
  const { userId } = await params;
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(userId)) {
    return <UserNotFoundPanel userId={userId} />;
  }
  const client = createServiceClient();

  const detail = await getAdminUserDetail(client, userId);
  if (!detail) {
    return <UserNotFoundPanel userId={userId} />;
  }

  // An unknown access state must reach the console's recoverable error
  // boundary: "not suspended" is a factual claim.
  const [accountState, ownAccounts] = await Promise.all([
    getAdminUserAccountState(client, userId),
    listAdminOwnAccounts(client),
  ]);
  const ownAccount = ownAccounts.find((account) => account.userId === (detail.linkedToUserId ?? detail.profile.id));
  const query = await searchParams;
  const tab: Tab = TABS.find((entry) => entry.value === query.tab)?.value ?? 'overview';
  const tabCounts: Partial<Record<Tab, number>> = {
    generations: detail.counts.generations,
    posts: detail.counts.posts,
  };

  return (
    <>
      <Link
        href="/admin/users"
        className="ui-focus-ring mb-4 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--ui-text-muted)] hover:text-[var(--ui-text-primary)]"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden />
        All users
      </Link>

      <PageHeader
        title={detail.profile.displayName || (detail.accountKind === 'guest' ? 'Guest session' : 'No name set')}
        description={detail.profile.username ? `@${detail.profile.username}` : 'No username set'}
        actions={detail.email || detail.profile.username ? (
          <>
            {detail.email ? (
              <a href={mailtoHref(detail.email)} className="ui-button ui-button-secondary ui-focus-ring">
                <Mail className="h-4 w-4" aria-hidden />
                Email
              </a>
            ) : null}
            {detail.profile.username ? (
              <Link
                href={`/creators/${detail.profile.username}`}
                target="_blank"
                rel="noreferrer"
                className="ui-button ui-button-secondary ui-focus-ring"
              >
                Public profile
                <ExternalLink className="h-4 w-4" aria-hidden />
              </Link>
            ) : null}
          </>
        ) : undefined}
      />

      {accountState.isSuspended ? (
        <div
          role="status"
          className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--ui-accent-danger)] bg-[rgba(255,124,139,0.08)] px-4 py-3"
        >
          <ShieldBan className="h-5 w-5 shrink-0 text-[var(--ui-accent-danger)]" aria-hidden />
          <Text as="span" variant="label" className="text-[var(--ui-accent-danger)]">
            Account suspended — this user cannot sign in.
          </Text>
          <Text as="span" variant="caption">
            Until {formatTimestamp(accountState.bannedUntil)}
          </Text>
        </div>
      ) : null}

      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          label="Credits left"
          value={detail.profile.credits}
          hint={`${detail.profile.promotionalCredits.toLocaleString()} of them promotional`}
          href={`/admin/users/${userId}?tab=money`}
        />
        <StatCard
          label="Generations"
          value={detail.counts.generations}
          hint={`${detail.spend.generationsLast30Days} in 30 days · ${detail.counts.failedGenerations} failed`}
          href={`/admin/users/${userId}?tab=generations`}
        />
        <StatCard
          label="Posts"
          value={detail.counts.posts}
          hint={`${detail.counts.publicPosts} public`}
          href={`/admin/users/${userId}?tab=posts`}
        />
        <StatCard
          label="Open reports"
          value={detail.counts.openReportsAgainst}
          tone={detail.counts.openReportsAgainst > 0 ? 'danger' : 'ok'}
          href={detail.counts.openReportsAgainst > 0 ? '/admin/moderation' : undefined}
        />
      </section>

      <nav aria-label="Sections of this person" className="mb-6 mt-6 flex flex-wrap gap-1">
        {TABS.map((entry) => (
          <Link
            key={entry.value}
            href={entry.value === 'overview' ? `/admin/users/${userId}` : `/admin/users/${userId}?tab=${entry.value}`}
            aria-current={entry.value === tab ? 'page' : undefined}
            className={clsx(
              'ui-focus-ring whitespace-nowrap rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors',
              entry.value === tab
                ? 'bg-[var(--ui-surface-3)] text-[var(--ui-text-primary)]'
                : 'text-[var(--ui-text-muted)] hover:bg-[var(--ui-surface-2)] hover:text-[var(--ui-text-secondary)]',
            )}
          >
            {entry.label}
            {tabCounts[entry.value] !== undefined ? (
              <span className="ml-2 text-xs text-[var(--ui-text-faint)]">{tabCounts[entry.value]?.toLocaleString()}</span>
            ) : null}
          </Link>
        ))}
      </nav>

      {tab === 'overview' ? <OverviewTab detail={detail} isOurs={Boolean(ownAccount)} /> : null}
      {tab === 'generations' ? <GenerationsTab client={client} detail={detail} params={query} /> : null}
      {tab === 'posts' ? <PostsTab client={client} detail={detail} params={query} /> : null}
      {tab === 'money' ? <MoneyTab client={client} detail={detail} /> : null}
      {tab === 'actions'
        ? <ActionsTab client={client} detail={detail} accountState={accountState} ownAccount={ownAccount} />
        : null}
    </>
  );
}
