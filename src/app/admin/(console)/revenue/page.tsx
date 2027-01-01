import { requireAdminIdentity } from '@/lib/admin-auth';
import Link from 'next/link';

import { Surface, Text } from '@/components/DesignSystem';
import { pickParam, presentParams } from '@/lib/admin-filter-params';
import { loadAdminPeople } from '@/lib/admin-people';
import {
  ADMIN_REVENUE_ORDER_VIEWS,
  collectAdminRevenueReport,
  type AdminRevenueOrderView,
  type AdminRevenueWindow,
} from '@/lib/admin-revenue-service';
import { formatTokenSubunitsAsUsd } from '@/lib/creator-payouts';
import { createServiceClient } from '@/lib/server-helpers';

import {
  ChoiceLinks,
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
  formatSubunits,
  formatTimestamp,
  parseOffset,
  paymentStatusLabel,
  statusTone,
} from '../AdminUi';
import { FilterBar } from '../FilterBar';
import { ADMIN_WHOSE, whoseSelect, type AdminWhose } from '../whose-filter';

export const dynamic = 'force-dynamic';

const ORDER_PAGE_SIZE = 60;

const WINDOWS: AdminRevenueWindow[] = [7, 30, 90];

const RAIL_LABELS: Record<string, string> = {
  'razorpay-credits': 'Credits (web)',
  'mobile-iap': 'App purchases',
  marketplace: 'Marketplace',
  'resource-bundles': 'Recipes',
};

function parseWindow(value: string | undefined): AdminRevenueWindow {
  const parsed = Number(value);
  return WINDOWS.includes(parsed as AdminRevenueWindow) ? (parsed as AdminRevenueWindow) : 30;
}

function addressParams(
  windowDays: AdminRevenueWindow,
  view: AdminRevenueOrderView,
  whose: AdminWhose | undefined,
): Record<string, string> {
  return presentParams({ window: String(windowDays), show: view === 'money' ? undefined : view, whose });
}

function revenueHref(...address: Parameters<typeof addressParams>): string {
  return `/admin/revenue?${new URLSearchParams(addressParams(...address))}`;
}

export default async function AdminRevenuePage({
  searchParams,
}: {
  searchParams: Promise<{ window?: string; orders?: string; show?: string; whose?: string }>;
}) {
  await requireAdminIdentity();
  const { window, orders, show, whose: whoseParam } = await searchParams;
  const orderView = pickParam(show, ADMIN_REVENUE_ORDER_VIEWS) ?? 'money';
  const whose = pickParam(whoseParam, ADMIN_WHOSE);
  const windowDays = parseWindow(window);
  const orderOffset = parseOffset(orders, ORDER_PAGE_SIZE);
  const client = createServiceClient();
  const report = await collectAdminRevenueReport(client, {
    windowDays,
    orderOffset,
    orderPageSize: ORDER_PAGE_SIZE,
    orderView,
    withoutOwn: whose === 'others',
  });
  const people = await loadAdminPeople(client, report.recentOrders.map((order) => order.userId));

  const totalSucceeded = report.rails.reduce((total, rail) => total + rail.succeededCount, 0);
  const totalFree = report.rails.reduce((total, rail) => total + rail.freeCount, 0);
  const totalCredit = report.rails.reduce((total, rail) => total + rail.creditCount, 0);
  const totalPending = report.rails.reduce((total, rail) => total + rail.pendingCount, 0);
  const totalFailed = report.rails.reduce((total, rail) => total + rail.failedCount, 0);
  const totalMoney = totalSucceeded + totalPending + totalFailed;
  const paidNotes = [
    totalMoney > 0
      ? `${totalSucceeded.toLocaleString()} of ${totalMoney.toLocaleString()} money order${totalMoney === 1 ? '' : 's'} in ${windowDays} days`
      : `No money orders in ${windowDays} days`,
    totalFree > 0 ? `${totalFree.toLocaleString()} free unlock${totalFree === 1 ? '' : 's'}` : null,
    totalCredit > 0 ? `${totalCredit.toLocaleString()} paid with credits` : null,
  ].filter(Boolean).join(' · ');

  return (
    <>
      <PageHeader
        title="Revenue"
        description="Money comes in four ways, each counted on its own: they are in different currencies, so there is no one total."
        actions={
          <ChoiceLinks
            label="Period"
            choices={WINDOWS.map((option) => ({
              href: revenueHref(option, orderView, whose),
              label: `${option} days`,
              current: option === windowDays,
            }))}
          />
        }
      />

      <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <StatCard
          label="Paid orders"
          value={totalSucceeded}
          hint={paidNotes}
          href={`${revenueHref(windowDays, 'paid', whose)}#orders`}
        />
        <StatCard
          label="Unpaid or pending"
          value={totalPending}
          hint={report.unpaidPeople > 0
            // Not "never paid": one of them may have paid for another in the same period.
            ? `${report.unpaidPeople.toLocaleString()} ${report.unpaidPeople === 1 ? 'person' : 'people'} left a checkout unpaid`
            : 'Checkouts not paid, or payments still in progress'}
          tone={totalPending > 0 ? 'warning' : 'neutral'}
          href={`${revenueHref(windowDays, 'unpaid', whose)}#orders`}
        />
        <StatCard
          label="Failed / refunded"
          value={totalFailed}
          tone={totalFailed > 0 ? 'danger' : 'neutral'}
          href={`${revenueHref(windowDays, 'failed', whose)}#orders`}
        />
        <StatCard
          label="Creator wallets"
          value={report.creatorPayouts.walletCount}
          hint={`${formatTokenSubunitsAsUsd(report.creatorPayouts.availableTokenSubunits)} owed${whose ? ', ours counted too' : ''}`}
        />
      </section>

      <section className="mt-8">
        <Text as="h2" variant="cardTitle" className="mb-3">Where the money came from</Text>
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
                Paid by buyers, before fees{rail.totalsByCurrency.length > 1 ? ', by currency' : null}
              </Text>
              {rail.listPriceCount > 0 ? (
                <Text variant="caption" className="mt-1">
                  {rail.listPriceCount.toLocaleString()} counted at our list price in rupees: what the store charged is not on file
                </Text>
              ) : null}

              <dl className="mt-3 flex flex-col gap-1">
                <div className="flex items-baseline justify-between gap-2">
                  <dt><Text as="span" variant="caption">Paid</Text></dt>
                  <dd className="text-xs font-semibold text-[var(--ui-text-secondary)]">{rail.succeededCount}</dd>
                </div>
                {rail.freeCount > 0 ? (
                  <div className="flex items-baseline justify-between gap-2">
                    <dt><Text as="span" variant="caption">Free unlocks</Text></dt>
                    <dd className="text-xs font-semibold text-[var(--ui-text-secondary)]">{rail.freeCount}</dd>
                  </div>
                ) : null}
                {rail.creditCount > 0 ? (
                  <div className="flex items-baseline justify-between gap-2">
                    <dt><Text as="span" variant="caption">Paid with credits</Text></dt>
                    <dd className="text-xs font-semibold text-[var(--ui-text-secondary)]">{rail.creditCount}</dd>
                  </div>
                ) : null}
                <div className="flex items-baseline justify-between gap-2">
                  <dt><Text as="span" variant="caption">Unpaid or pending</Text></dt>
                  <dd className="text-xs font-semibold text-[var(--ui-text-secondary)]">{rail.pendingCount}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <dt><Text as="span" variant="caption">Failed or refunded</Text></dt>
                  <dd className="text-xs font-semibold text-[var(--ui-text-secondary)]">{rail.failedCount}</dd>
                </div>
                {rail.creditsIssued !== null ? (
                  <div className="flex items-baseline justify-between gap-2">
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

      <section id="orders" className="mt-8 scroll-mt-4">
        <Text as="h2" variant="cardTitle">Recent orders</Text>
        <Text variant="bodySm" className="mb-3 mt-1">
          <Link href="/admin/users?money=unpaid_checkout" className="underline">
            People who opened a checkout and never paid
          </Link>
          {' (all time)'}
        </Text>
        <Text variant="bodySm" className="mb-3">
          An app purchase shows what the App Store or Google Play charged, in the buyer’s currency, and the country RevenueCat saw them in.
        </Text>
        <FilterBar
          action="/admin/revenue"
          selects={[whoseSelect(whose), {
            name: 'show',
            label: 'Show',
            value: orderView === 'money' ? '' : orderView,
            options: [
              { value: '', label: 'Money orders' },
              { value: 'paid', label: 'Paid' },
              { value: 'unpaid', label: 'Unpaid or pending' },
              { value: 'failed', label: 'Failed or refunded' },
              { value: 'web', label: 'Web checkouts' },
              { value: 'app', label: 'App purchases, paid' },
              { value: 'unlocks', label: 'Free and credit unlocks' },
              { value: 'all', label: 'Everything' },
            ],
          }]}
          keep={{ window: String(windowDays) }}
        />
        {report.recentOrders.length === 0 ? (
          <EmptyState message={`No orders like this in the last ${windowDays} days.`} />
        ) : (
          <DataTable columns={['Date', 'Kind', 'Status', 'Amount', 'Country', 'User', 'Reference']}>
            {report.recentOrders.map((order) => (
              <tr key={`${order.rail}-${order.id}`}>
                <Td>{formatTimestamp(order.createdAt)}</Td>
                <Td>{RAIL_LABELS[order.rail] ?? order.rail}</Td>
                <Td><StatusBadge status={paymentStatusLabel(order.status)} tone={statusTone(order.status)} /></Td>
                <Td><OrderAmount order={order} /></Td>
                <Td>{countryName(order.country)}</Td>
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
          otherParams={addressParams(windowDays, orderView, whose)}
          noun="orders"
        />

        {report.ordersTruncated ? (
          <Text variant="caption" className="mt-2 block text-[var(--ui-accent-danger)]">
            There were too many orders to read them all, so these counts are too low. Choose a
            shorter period for exact ones.
          </Text>
        ) : null}
      </section>
    </>
  );
}
