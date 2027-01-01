import Link from 'next/link';

import { Text } from '@/components/DesignSystem';
import { requireAdminIdentity } from '@/lib/admin-auth';
import {
  ADMIN_WINDOWS,
  ADMIN_WINDOW_LABELS,
  adminWindowSince,
  pickParam,
  presentParams,
  textParam,
} from '@/lib/admin-filter-params';
import { listAdminOwnAccounts } from '@/lib/admin-own-account-service';
import {
  ADMIN_JOINED_ON,
  ADMIN_USER_ACTIVITIES,
  ADMIN_USER_KINDS,
  ADMIN_USER_MONEY,
  ADMIN_USER_SORTS,
  ADMIN_USER_STATES,
  searchAdminUsers,
  type AdminUserKind,
  type AdminUserListRow,
} from '@/lib/admin-users-service';
import { createServiceClient } from '@/lib/server-helpers';

import {
  DataTable,
  DateCell,
  EmptyState,
  PageHeader,
  Pagination,
  StatusBadge,
  Td,
  formatRelative,
  parseOffset,
} from '../AdminUi';
import { FilterBar } from '../FilterBar';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 50;

const KIND_NOUNS: Record<AdminUserKind, string> = {
  registered: 'accounts',
  guests: 'guests',
  all: 'users',
};

/** Read off the welcome credits: where they were claimed is where the person started. */
const JOINED_ON_NOTES = { app: 'on the app', web: 'on the web', unknown: '' } as const;

type UsersParams = Partial<Record<
  'q' | 'offset' | 'kind' | 'activity' | 'money' | 'state' | 'from' | 'joined' | 'sort', string
>>;

/** What sets a row apart: most people are plain accounts in good standing, and say nothing. */
function UserMarks({ user, isOurs }: { user: AdminUserListRow; isOurs: boolean }) {
  return (
    <>
      {user.isSuspended ? <StatusBadge status="suspended" tone="danger" /> : null}
      {user.openReportCount > 0 ? <StatusBadge status="reported" tone="warning" /> : null}
      {user.hasPaid ? <StatusBadge status="paid" tone="ok" /> : null}
      {isOurs ? <StatusBadge status="ours" tone="neutral" /> : null}
      {user.isGuest && user.linkedToUserId ? (
        <Link href={`/admin/users/${user.linkedToUserId}`} className="text-xs underline">Linked guest</Link>
      ) : user.isGuest ? (
        <StatusBadge status="guest" tone="neutral" />
      ) : null}
    </>
  );
}

export default async function AdminUsersPage({ searchParams }: { searchParams: Promise<UsersParams> }) {
  await requireAdminIdentity();
  const params = await searchParams;
  const term = textParam(params.q, 128);
  // Left out, the service picks: accounts for the bare list, everyone for a
  // search. So without a search, accounts is no choice, and the bar offers none.
  const chosenKind = pickParam(params.kind, ADMIN_USER_KINDS);
  const requestedKind = !term && chosenKind === 'registered' ? undefined : chosenKind;
  const activity = pickParam(params.activity, ADMIN_USER_ACTIVITIES);
  const money = pickParam(params.money, ADMIN_USER_MONEY);
  const state = pickParam(params.state, ADMIN_USER_STATES);
  const joinedOn = pickParam(params.from, ADMIN_JOINED_ON);
  const joined = pickParam(params.joined, ADMIN_WINDOWS);
  const sort = pickParam(params.sort, ADMIN_USER_SORTS);

  const client = createServiceClient();
  const [{ users, total, offset, kind }, ownAccounts] = await Promise.all([
    searchAdminUsers(client, {
      term,
      kind: requestedKind,
      activity,
      money,
      state,
      joinedOn,
      joinedAfter: adminWindowSince(joined),
      sort,
      limit: PAGE_SIZE,
      offset: parseOffset(params.offset, PAGE_SIZE),
    }),
    listAdminOwnAccounts(client),
  ]);
  const ownIds = new Set(ownAccounts.map((account) => account.userId));
  const filtered = Boolean(term || activity || money || state || joinedOn || joined);

  return (
    <>
      <PageHeader title="Users & credits" description="Open a person to see everything they made, posted and paid." />

      <FilterBar
        action="/admin/users"
        search={{ value: term, placeholder: 'Name, username, email or user ID', label: 'Search users' }}
        selects={[
          {
            name: 'kind',
            label: 'Who',
            value: requestedKind ?? '',
            options: [
              { value: '', label: term ? 'Everyone found' : 'Accounts' },
              ...(term ? [{ value: 'registered', label: 'Accounts' }] : []),
              { value: 'guests', label: 'Guests' },
              { value: 'all', label: 'Accounts and guests' },
            ],
          },
          {
            name: 'activity',
            label: 'Activity',
            value: activity ?? '',
            options: [
              { value: '', label: 'Any' },
              { value: 'made', label: 'Made something' },
              { value: 'none', label: 'Never made anything' },
              { value: 'posted', label: 'Has a public post' },
              { value: 'only_failed', label: 'Every generation failed' },
            ],
          },
          {
            name: 'money',
            label: 'Money',
            value: money ?? '',
            options: [
              { value: '', label: 'Any' },
              { value: 'paid', label: 'Has paid' },
              { value: 'never_paid', label: 'Never paid' },
              { value: 'unpaid_checkout', label: 'Opened checkout, never paid' },
              { value: 'low_credits', label: 'Under 10 credits left' },
            ],
          },
          {
            name: 'state',
            label: 'Account',
            value: state ?? '',
            options: [
              { value: '', label: 'Any' },
              { value: 'suspended', label: 'Suspended' },
              { value: 'reported', label: 'Has an open report' },
              { value: 'own', label: 'Our own' },
              { value: 'others', label: 'Not ours' },
            ],
          },
          {
            name: 'from',
            label: 'Started on',
            value: joinedOn ?? '',
            options: [
              { value: '', label: 'Any' },
              { value: 'app', label: 'App' },
              { value: 'web', label: 'Web' },
            ],
          },
          {
            name: 'joined',
            label: 'Joined',
            value: joined ?? '',
            options: [
              { value: '', label: 'Any time' },
              ...ADMIN_WINDOWS.map((value) => ({ value, label: ADMIN_WINDOW_LABELS[value] })),
            ],
          },
          {
            name: 'sort',
            label: 'Sort by',
            value: sort && sort !== 'newest' ? sort : '',
            options: [
              { value: '', label: 'Newest' },
              { value: 'active', label: 'Last active' },
              { value: 'generations', label: 'Most generations' },
              { value: 'posts', label: 'Most posts' },
              { value: 'spent', label: 'Most credits on creations' },
              { value: 'credits', label: 'Most credits left' },
            ],
          },
        ]}
      />

      {kind !== 'registered' ? (
        <Text variant="caption" className="mb-4 block">
          Guests are the sessions the app opens before someone signs up, one per install,
          reinstall or sign-out. A linked guest is the one a device had before its owner
          signed in, and its work is counted with that account.
        </Text>
      ) : null}

      {users.length === 0 ? (
        <EmptyState message={filtered ? `No ${KIND_NOUNS[kind]} match these filters.` : `No ${KIND_NOUNS[kind]} yet.`} />
      ) : (
        <DataTable columns={['Person', 'Generations', 'Public posts', 'Credits left', 'Credits on creations', 'Last active', 'Joined']}>
          {users.map((user) => (
            <tr key={user.id} className="hover:bg-[var(--ui-surface-2)]">
              <Td className="min-w-48">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Link href={`/admin/users/${user.id}`} className="font-semibold text-[var(--ui-text-primary)] underline">
                    {user.displayName || (user.isGuest ? 'Guest' : 'No name set')}
                  </Link>
                  <UserMarks user={user} isOurs={ownIds.has(user.linkedToUserId ?? user.id)} />
                </div>
                <Text as="span" variant="caption" className="block">
                  {user.username ? `@${user.username}` : 'No username'}
                  {/* Shown to a search for an address, which a handle typed with its @ is not. */}
                  {term.indexOf('@') > 0 && user.email ? ` · ${user.email}` : ''}
                </Text>
              </Td>
              <Td>
                {user.generationCount > 0 ? (
                  <Link href={`/admin/users/${user.id}?tab=generations`} className="underline">
                    {user.generationCount.toLocaleString()}
                  </Link>
                ) : '0'}
                {user.failedGenerationCount > 0 ? (
                  <Text as="span" variant="caption" className="block">{user.failedGenerationCount.toLocaleString()} failed</Text>
                ) : null}
              </Td>
              <Td>
                {user.publicPostCount > 0 ? (
                  <Link href={`/admin/users/${user.id}?tab=posts`} className="underline">
                    {user.publicPostCount.toLocaleString()}
                  </Link>
                ) : '0'}
              </Td>
              <Td>{user.credits.toLocaleString()}</Td>
              <Td>{user.creationCreditsSpent.toLocaleString()}</Td>
              <Td className="whitespace-nowrap">{formatRelative(user.lastActiveAt)}</Td>
              <Td><DateCell value={user.createdAt} note={JOINED_ON_NOTES[user.joinedOn ?? 'unknown']} /></Td>
            </tr>
          ))}
        </DataTable>
      )}

      <Pagination
        basePath="/admin/users"
        offset={offset}
        pageSize={PAGE_SIZE}
        total={total}
        otherParams={presentParams({ q: term, kind: requestedKind, activity, money, state, from: joinedOn, joined, sort })}
        noun={KIND_NOUNS[kind]}
      />
    </>
  );
}
