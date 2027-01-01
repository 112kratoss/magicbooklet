import { requireAdminIdentity } from '@/lib/admin-auth';
import { Fragment } from 'react';

import { Text } from '@/components/DesignSystem';
import { ADMIN_ACTIVITY_KINDS, collectAdminActivity, type AdminActivityKind } from '@/lib/admin-activity-service';
import { ADMIN_WINDOWS, ADMIN_WINDOW_LABELS, adminWindowSince, pickParam, presentParams } from '@/lib/admin-filter-params';
import { loadAdminPeople } from '@/lib/admin-people';
import { createServiceClient } from '@/lib/server-helpers';

import {
  DataTable,
  EmptyState,
  PageHeader,
  Pagination,
  PersonLink,
  StatusBadge,
  Td,
  formatTimestamp,
  parseOffset,
  type AdminStatusTone,
} from '../AdminUi';
import { FilterBar } from '../FilterBar';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 50;

/** Money and account access read as the highest-consequence actions. */
const KIND_LABELS: Record<AdminActivityKind, { label: string; tone: AdminStatusTone }> = {
  'credit-adjustment': { label: 'credits', tone: 'warning' },
  'user-sanction': { label: 'account', tone: 'danger' },
  'post-moderation': { label: 'post', tone: 'neutral' },
  'subject-moderation': { label: 'report', tone: 'neutral' },
  'generation-moderation': { label: 'generation', tone: 'neutral' },
  'contact-triage': { label: 'contact', tone: 'ok' },
  payout: { label: 'payout', tone: 'warning' },
  'referral-review': { label: 'referral', tone: 'warning' },
  'media-view': { label: 'private media', tone: 'neutral' },
};

const KIND_FILTER_LABELS: Record<AdminActivityKind, string> = {
  'credit-adjustment': 'Credits',
  'user-sanction': 'Suspensions',
  'post-moderation': 'Posts',
  'subject-moderation': 'Reports',
  'generation-moderation': 'Generations',
  'contact-triage': 'Contact messages',
  payout: 'Payouts',
  'referral-review': 'Referrals',
  'media-view': 'Private media opened',
};

export default async function AdminActivityPage({
  searchParams,
}: {
  searchParams: Promise<{ offset?: string; type?: string; when?: string }>;
}) {
  await requireAdminIdentity();
  const { offset: offsetParam, type, when: whenParam } = await searchParams;
  const kind = pickParam(type, ADMIN_ACTIVITY_KINDS);
  const when = pickParam(whenParam, ADMIN_WINDOWS);
  const client = createServiceClient();
  const feed = await collectAdminActivity(client, {
    kind,
    since: adminWindowSince(when),
    offset: parseOffset(offsetParam, PAGE_SIZE),
    pageSize: PAGE_SIZE,
  });
  const people = await loadAdminPeople(client, feed.entries.flatMap((entry) => [entry.subjectUserId, entry.reviewerId]));

  return (
    <>
      <PageHeader
        title="Operator activity"
        description="What was decided from this console, newest first: credits, suspensions, moderation, payouts, referrals and contact messages. Support replies, updates, partner rates and which accounts are ours are kept on their own pages."
      />

      <FilterBar
        action="/admin/activity"
        selects={[
          {
            name: 'type',
            label: 'Type',
            value: kind ?? '',
            options: [
              { value: '', label: 'All decisions' },
              ...ADMIN_ACTIVITY_KINDS.map((value) => ({ value, label: KIND_FILTER_LABELS[value] })),
            ],
          },
          {
            name: 'when',
            label: 'When',
            value: when ?? '',
            options: [
              { value: '', label: 'Any time' },
              ...ADMIN_WINDOWS.map((value) => ({ value, label: ADMIN_WINDOW_LABELS[value] })),
            ],
          },
        ]}
      />

      {feed.entries.length === 0 ? (
        <EmptyState message={kind || when ? 'Nothing matches these filters.' : 'No operator actions recorded yet.'} />
      ) : (
        <DataTable columns={['When', 'Type', 'Action', 'Subject', 'Detail', 'Operator']}>
          {feed.entries.map((entry) => {
            const label = KIND_LABELS[entry.kind];
            return (
              <Fragment key={entry.id}>
                <tr>
                  <Td className="border-b-0">{formatTimestamp(entry.at)}</Td>
                  <Td className="border-b-0">
                    <StatusBadge status={label.label} tone={label.tone} />
                  </Td>
                  <Td className="border-b-0">{entry.action}</Td>
                  <Td className="border-b-0">
                    <PersonLink
                      userId={entry.subjectUserId}
                      person={entry.subjectUserId ? people.get(entry.subjectUserId) : null}
                    />
                  </Td>
                  <Td className="border-b-0">
                    {entry.summary}
                    {entry.summaryUntil ? ` ${formatTimestamp(entry.summaryUntil)}` : null}
                  </Td>
                  <Td className="border-b-0">
                    <PersonLink
                      userId={entry.reviewerId}
                      person={entry.reviewerId ? people.get(entry.reviewerId) : null}
                    />
                  </Td>
                </tr>
                {/* Full width, as in the moderation history: the reason is the
                    field that answers the question this page exists for.
                    Opening private media asks for none, so its row only closes
                    the entry. */}
                <tr>
                  <td
                    colSpan={6}
                    className="border-b border-[var(--ui-border-subtle)] px-4 pb-3 text-sm text-[var(--ui-text-secondary)]"
                  >
                    {entry.kind === 'media-view' ? null : (
                      <>
                        <span className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--ui-text-faint)]">
                          Reason
                        </span>{' '}
                        {entry.rationale ?? (
                          <span className="italic text-[var(--ui-text-faint)]">No note recorded</span>
                        )}
                      </>
                    )}
                  </td>
                </tr>
              </Fragment>
            );
          })}
        </DataTable>
      )}

      <Pagination
        basePath="/admin/activity"
        offset={feed.offset}
        pageSize={feed.pageSize}
        total={feed.total}
        otherParams={presentParams({ type: kind, when })}
        noun="operator actions"
      />

      {feed.truncated ? (
        <Text variant="caption" className="mt-2 block text-[var(--ui-accent-danger)]">
          One action type hit its per-source fetch cap, so older entries of that type are missing
          from this feed. Use the per-area history views for a complete record.
        </Text>
      ) : null}
    </>
  );
}
