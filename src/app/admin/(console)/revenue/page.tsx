import { requireAdminIdentity } from '@/lib/admin-auth';
import Link from 'next/link';
import clsx from 'clsx';

import { Surface, Text } from '@/components/DesignSystem';
import { pickParam } from '@/lib/admin-filter-params';
import { loadAdminPeople } from '@/lib/admin-people';
import {
  ADMIN_REVENUE_ORDER_VIEWS,
  collectAdminRevenueReport,
  type AdminRevenueWindow,
} from '@/lib/admin-revenue-service';
import { formatTokenSubunitsAsUsd } from '@/lib/creator-payouts';
import { createServiceClient } from '@/lib/server-helpers';

import {
  DataTable,
  EmptyState,
  PageHeader,
  Pagination,
  PersonLink,
  StatCard,
  StatusBadge,
  Td,
  formatSubunits,
  formatTimestamp,
  parseOffset,
  paymentStatusLabel,
  statusTone,
} from '../AdminUi';
import { FilterBar } from '../FilterBar';

export const dynamic = 'force-dynamic';

const ORDER_PAGE_SIZE = 60;

const WINDOWS: AdminRevenueWindow[] = [7, 30, 90];

const RAIL_LABELS: Record<string, string> = {
  'razorpay-credits': 'Credits (web)',
  'mobile-iap': 'App purchases',
  marketplace: 'Marketplace',
  'resource-bundles': 'Post resources',
};

function parseWindow(value: string | undefined): AdminRevenueWindow {
  const parsed = Number(value);
  return WINDOWS.includes(parsed as AdminRevenueWindow) ? (parsed as AdminRevenueWindow) : 30;
}

export default async function AdminRevenuePage({
  searchParams,
}: {
  searchParams: Promise<{ window?: string; orders?: string; show?: string }>;
}) {
  await requireAdminIdentity();
  const { window, orders, show } = await searchParams;
  const orderView = pickParam(show, ADMIN_REVENUE_ORDER_VIEWS) ?? 'money';
  const windowDays = parseWindow(window);
  const orderOffset = parseOffset(orders, ORDER_PAGE_SIZE);
  const client = createServiceClient();
  const report = await collectAdminRevenueReport(client, {
    windowDays,
    orderOffset,
    orderPageSize: ORDER_PAGE_SIZE,
    orderView,
  });
  const people = await loadAdminPeople(client, report.recentOrders.map((order) => order.userId));
  const keptView: Record<string, string> = orderView === 'money' ? {} : { show: orderView };

  const totalSucceeded = report.rails.reduce((total, rail) => total + rail.succeededCount, 0);
  const totalFree = report.rails.reduce((total, rail) => total + rail.freeCount, 0);
  const totalCredit = report.rails.reduce((total, rail) => total + rail.creditCount, 0);
  const unlockNotes = [
    totalFree > 0 ? `${totalFree.toLocaleString()} free unlocks` : null,
    totalCredit > 0 ? `${totalCredit.toLocaleString()} paid with credits` : null,
  ].filter(Boolean).join(' · ');
  const totalPending = report.rails.reduce((total, rail) => total + rail.pendingCount, 0);
  const totalFailed = report.rails.reduce((total, rail) => total + rail.failedCount, 0);

  return (
    <>
      <PageHeader
        title="Revenue"
        description="Four independent payment rails, reported separately. Currencies and settlement semantics differ, so totals are not blended."
        actions={
          <div className="flex gap-1.5">
            {WINDOWS.map((option) => (
              <Link
                key={option}
                href={`/admin/revenue?${new URLSearchParams({ window: String(option), ...keptView })}`}
                className={clsx(
                  'ui-button ui-focus-ring',
                  option === windowDays ? 'ui-button-primary' : 'ui-button-secondary',
                )}
              >
                {option}d
              </Link>
            ))}
          </div>
        }
      />

      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          label="Paid orders"
          value={totalSucceeded}
          hint={`Last ${windowDays} days${unlockNotes ? ` · ${unlockNotes}` : ''}`}
        />
        <StatCard
          label="Unpaid or pending"
          value={totalPending}
          hint="Checkouts not paid, or payments still in progress"
          tone={totalPending > 0 ? 'warning' : 'neutral'}
        />
        <StatCard label="Failed / refunded" value={totalFailed} tone={totalFailed > 0 ? 'danger' : 'neutral'} />
        <StatCard
          label="Creator wallets"
          value={report.creatorPayouts.walletCount}
          hint={`${formatTokenSubunitsAsUsd(report.creatorPayouts.availableTokenSubunits)} owed`}
        />
      </section>

      <section className="mt-8">
        <Text as="h2" variant="cardTitle" className="mb-3">By rail</Text>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {report.rails.map((rail) => (
            <Surface key={rail.key} variant="card" padding="md">
              <Text as="h3" variant="label">{rail.label}</Text>

              {/*
                One figure per currency. Summing across currencies would add
                rupees to dollars — post resource bundles already carry both.
              */}
              {rail.totalsByCurrency.length === 0 ? (
                <p className="mt-2 text-2xl font-extrabold leading-8 text-[var(--ui-text-primary)]">—</p>
              ) : (
                <div className="mt-2 flex flex-col gap-0.5">
                  {rail.totalsByCurrency.map((total) => (
                    <p
                      key={total.currency}
                      className="text-2xl font-extrabold leading-8 text-[var(--ui-text-primary)]"
                    >
                      {formatSubunits(total.grossSubunits, total.currency)}
                    </p>
                  ))}
                </div>
              )}
              <Text variant="caption" className="mt-1">
                {rail.totalsByCurrency.length > 1 ? 'Settled gross, per currency' : 'Settled gross'}
              </Text>

              <dl className="mt-3 flex flex-col gap-1">
                <div className="flex justify-between gap-2">
                  <dt><Text as="span" variant="caption">Paid</Text></dt>
                  <dd className="text-xs font-semibold text-[var(--ui-text-secondary)]">{rail.succeededCount}</dd>
                </div>
                {rail.freeCount > 0 ? (
                  <div className="flex justify-between gap-2">
                    <dt><Text as="span" variant="caption">Free unlocks</Text></dt>
                    <dd className="text-xs font-semibold text-[var(--ui-text-secondary)]">{rail.freeCount}</dd>
                  </div>
                ) : null}
                {rail.creditCount > 0 ? (
                  <div className="flex justify-between gap-2">
                    <dt><Text as="span" variant="caption">Paid with credits</Text></dt>
                    <dd className="text-xs font-semibold text-[var(--ui-text-secondary)]">{rail.creditCount}</dd>
                  </div>
                ) : null}
                <div className="flex justify-between gap-2">
                  <dt><Text as="span" variant="caption">Unpaid or pending</Text></dt>
                  <dd className="text-xs font-semibold text-[var(--ui-text-secondary)]">{rail.pendingCount}</dd>
                </div>
                <div className="flex justify-between gap-2">
                  <dt><Text as="span" variant="caption">Failed</Text></dt>
                  <dd className="text-xs font-semibold text-[var(--ui-text-secondary)]">{rail.failedCount}</dd>
                </div>
                {rail.creditsIssued !== null ? (
                  <div className="flex justify-between gap-2">
                    <dt><Text as="span" variant="caption">Credits issued</Text></dt>
                    <dd className="text-xs font-semibold text-[var(--ui-text-secondary)]">
                      {rail.creditsIssued.toLocaleString()}
                    </dd>
                  </div>
                ) : null}
              </dl>
            </Surface>
          ))}
        </div>
      </section>

      <section className="mt-8">
        <Text as="h2" variant="cardTitle" className="mb-3">Recent orders</Text>
        <FilterBar
          action="/admin/revenue"
          selects={[{
            name: 'show',
            label: 'Show',
            value: orderView === 'money' ? '' : orderView,
            options: [
              { value: '', label: 'Money orders' },
              { value: 'paid', label: 'Paid' },
              { value: 'unpaid', label: 'Unpaid, failed or refunded' },
              { value: 'unlocks', label: 'Free and credit unlocks' },
              { value: 'all', label: 'Everything' },
            ],
          }]}
          keep={{ window: String(windowDays) }}
        />
        {report.recentOrders.length === 0 ? (
          <EmptyState message={`No orders like this in the last ${windowDays} days.`} />
        ) : (
          <DataTable columns={['Date', 'Rail', 'Status', 'Amount', 'User', 'Reference']}>
            {report.recentOrders.map((order) => (
              <tr key={`${order.rail}-${order.id}`}>
                <Td>{formatTimestamp(order.createdAt)}</Td>
                <Td>{RAIL_LABELS[order.rail] ?? order.rail}</Td>
                <Td><StatusBadge status={paymentStatusLabel(order.status)} tone={statusTone(order.status)} /></Td>
                <Td>{formatSubunits(order.amountSubunits, order.currency)}</Td>
                <Td>
                  <PersonLink userId={order.userId} person={order.userId ? people.get(order.userId) : null} />
                </Td>
                <Td mono>{order.reference ?? '—'}</Td>
              </tr>
            ))}
          </DataTable>
        )}

        <Pagination
          basePath="/admin/revenue"
          offsetParam="orders"
          offset={report.orderOffset}
          pageSize={report.orderPageSize}
          total={report.orderTotal}
          otherParams={{ window: String(windowDays), ...keptView }}
          noun="orders"
        />

        {report.ordersTruncated ? (
          <Text variant="caption" className="mt-2 block text-[var(--ui-accent-danger)]">
            A payment rail returned its full row cap for this window, so these counts are a
            lower bound. Narrow the window for exact figures.
          </Text>
        ) : null}
      </section>
    </>
  );
}
