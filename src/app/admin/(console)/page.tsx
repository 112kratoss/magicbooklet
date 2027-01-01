import Link from 'next/link';
import {
  AlertTriangle,
  BadgeIndianRupee,
  ChartColumn,
  ChevronRight,
  CircleDot,
  Coins,
  FileImage,
  Sparkles,
  UserRound,
  Users,
  Wallet,
} from 'lucide-react';

import { Surface, Text } from '@/components/DesignSystem';
import { adminAlertWords, type AdminAlertWords } from '@/lib/admin-alert-words';
import { requireAdminIdentity } from '@/lib/admin-auth';
import { CREDIT_COVER_ACTIVE_DAYS } from '@/lib/admin-credit-cover';
import { collectAdminOverview, type AdminOverviewNeed } from '@/lib/admin-overview-service';
import { hasConfiguredBackendAlertDelivery } from '@/lib/backend-alert-transport';
import type { BackendAlert } from '@/lib/backend-alerts';
import { createServiceClient } from '@/lib/server-helpers';

import {
  EmptyState,
  PageHeader,
  StatCard,
  StatusBadge,
  formatSpan,
  formatTimestamp,
  type AdminStatusTone,
} from './AdminUi';

export const dynamic = 'force-dynamic';

/** The backend panels' own keys in plain words. A key added there later still reads, split into words. */
const METRIC_LABELS: Record<string, string> = {
  jobs: 'Background jobs',
  schedulerDailyInvocations: 'Scheduled runs a day',
  missingEnvironmentCapabilities: 'Missing settings',
  // Charged, not spent: a failed run is counted here and refunded later.
  generationCreditCost: 'Credits charged for generations, 24 h',
  aiUsageCreditCost: 'Credits charged for Enhance and assistants, 24 h',
  quoteRequests: 'Price checks, 24 h',
  mediaReadRequests: 'Media requests, 24 h',
  storageBytes: 'Files stored, 24 h',
  balanceCredits: 'Balance (credits)',
  thresholdCredits: 'Alert below (credits)',
  episodeLevel: 'Alert level',
  observedAt: 'Balance read',
  lastCheckedAt: 'Last checked',
  lastCheckError: 'Last check’s error',
  recoveryCredits: 'Clears above (credits)',
  consecutiveFailures: 'Failed checks in a row',
};

/** Whose an alert is, in the order they are listed. */
const WHO_LABELS: Record<AdminAlertWords['who'], string> = {
  you: 'For you',
  developer: 'For a developer',
  nobody: 'Nothing to do',
};
const WHO_ORDER = Object.keys(WHO_LABELS);

/** Whether to put credits on the Kie account, said beside the figures it is judged by. */
function rechargeBadge(recharge: boolean | null): { status: string; tone: AdminStatusTone } {
  if (recharge === null) return { status: 'unknown', tone: 'neutral' };
  return recharge ? { status: 'Recharge Kie', tone: 'warning' } : { status: 'Enough in Kie', tone: 'ok' };
}

function capitalized(words: string): string {
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function metricLabel(key: string): string {
  return METRIC_LABELS[key] ?? capitalized(key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase());
}

function formatBytes(bytes: number): string {
  const gigabytes = bytes / 1024 ** 3;
  const [size, unit] = gigabytes >= 1 ? [gigabytes, 'GB'] : [gigabytes * 1024, 'MB'];
  return `${size.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${unit}`;
}

function metricValue(key: string, value: string | number | null): string {
  if (value === null || value === '') return '—';
  if (typeof value === 'number') return /Bytes$/.test(key) ? formatBytes(value) : value.toLocaleString();
  return /At$/.test(key) ? formatTimestamp(value) : value.replace(/_/g, ' ');
}

/** One thing waiting: the whole row opens where it is dealt with, when the console has such a place. */
function NeedRow({ need: { title, detail, href, urgent, waiting } }: { need: AdminOverviewNeed }) {
  const row = 'flex items-center gap-3 rounded-2xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-1)] px-4 py-3';
  const content = (
    <>
      {urgent
        ? <AlertTriangle className="h-5 w-5 shrink-0 text-[var(--ui-accent-danger)]" aria-label="Urgent" />
        : <CircleDot className="h-5 w-5 shrink-0 text-[var(--ui-text-faint)]" aria-hidden />}
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-[var(--ui-text-primary)]">{title}</span>
        <Text as="span" variant="bodySm" className="block break-words">
          {waiting ? `${waiting.count === 1 ? 'Waiting' : 'Oldest waiting'} ${formatSpan(waiting.seconds)} · ` : null}
          {detail}
        </Text>
      </span>
      {href ? <ChevronRight className="h-4 w-4 shrink-0 text-[var(--ui-text-faint)]" aria-hidden /> : null}
    </>
  );
  return (
    <li>
      {href ? (
        <Link
          href={href}
          className={`ui-focus-ring ${row} transition-colors hover:border-[var(--ui-border-default)] hover:bg-[var(--ui-surface-2)]`}
        >
          {content}
        </Link>
      ) : <div className={row}>{content}</div>}
    </li>
  );
}

type AlertRow = { words: AdminAlertWords; alerts: BackendAlert[]; failing: boolean };

/**
 * One row for each thing there is to say, the operator's own first. The health
 * and the cost checks raise some of the same alerts, and a table or a service
 * can raise one each. Reports are left out: they are under "Needs you".
 */
function alertRows(alerts: BackendAlert[]): AlertRow[] {
  const rows = new Map<string, AlertRow>();
  for (const alert of alerts) {
    if (alert.source === 'moderation') continue;
    const words = adminAlertWords(alert);
    const row = rows.get(words.title) ?? { words, alerts: [], failing: false };
    row.alerts.push(alert);
    row.failing ||= alert.severity === 'degraded';
    rows.set(words.title, row);
  }
  return [...rows.values()].sort((left, right) => (
    WHO_ORDER.indexOf(left.words.who) - WHO_ORDER.indexOf(right.words.who)
    || Number(right.failing) - Number(left.failing)
  ));
}

function AlertItem({ row: { words, alerts, failing } }: { row: AlertRow }) {
  let tone: AdminStatusTone = failing ? 'danger' : 'warning';
  if (words.who === 'nobody') tone = 'neutral';
  return (
    <li className="rounded-2xl border border-[var(--ui-border-subtle)] bg-[var(--ui-surface-1)] px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="break-words text-sm font-semibold text-[var(--ui-text-primary)]">{words.title}</h3>
          <Text variant="bodySm" className="break-words">{words.next}</Text>
        </div>
        <span className="shrink-0"><StatusBadge status={WHO_LABELS[words.who]} tone={tone} /></span>
      </div>
      {words.href ? (
        // The page as the menu names it: "/admin/generations?when=24h" is Generations.
        <Link href={words.href} className="ui-focus-ring rounded-lg text-sm text-[var(--ui-text-secondary)] underline">
          Open {capitalized(words.href.split(/[/?]/)[2])}
        </Link>
      ) : null}
      <details className="mt-1.5">
        <summary className="ui-focus-ring w-fit cursor-pointer rounded-lg py-1 text-xs text-[var(--ui-text-secondary)]">
          The alert itself
        </summary>
        {alerts.map((alert, index) => (
          <Text key={index} variant="caption" className="mt-1 break-words font-mono">{alert.code}: {alert.message}</Text>
        ))}
      </details>
    </li>
  );
}

export default async function AdminOverviewPage() {
  await requireAdminIdentity();
  const { needs, counters, credits, dashboard, dashboardError } = await collectAdminOverview(createServiceClient());
  const alerts = alertRows(dashboard?.alerts ?? []);

  return (
    <>
      <PageHeader
        title="Overview"
        description="What needs you, and how things stand."
        actions={
          <Link href="/admin/insights" className="ui-button ui-button-secondary ui-focus-ring">
            <ChartColumn className="h-4 w-4" aria-hidden />
            Insights
          </Link>
        }
      />

      <section>
        <Text as="h2" variant="cardTitle" className="mb-3">Needs you</Text>
        {needs.length === 0 ? (
          <EmptyState message="Nothing is waiting on you." />
        ) : (
          <ul className="space-y-2">
            {needs.map((need) => <NeedRow key={need.key} need={need} />)}
          </ul>
        )}
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between gap-3">
          <Text as="h2" variant="cardTitle">Credits</Text>
          <StatusBadge {...rechargeBadge(credits.recharge)} />
        </div>
        <Text variant="bodySm" className="mb-3">{credits.verdict}</Text>
        <div className="grid grid-cols-2 gap-3">
          <StatCard
            label="Total user credits"
            value={credits.held}
            hint={`${credits.heldActive.toLocaleString()} with people active in the last ${CREDIT_COVER_ACTIVE_DAYS} days`}
            icon={Coins}
            href="/admin/users?kind=all&sort=credits"
          />
          <StatCard
            label="Credits in Kie"
            value={credits.kie ?? '—'}
            hint={credits.kieReadAt ? `Read ${formatTimestamp(credits.kieReadAt)}, once an hour` : 'No reading yet'}
            icon={Wallet}
            tone={credits.recharge ? 'danger' : 'neutral'}
          />
        </div>
      </section>

      <section className="mt-8 grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard
          label="Accounts"
          value={counters.totalUsers}
          hint={`+${counters.newUsers7d.toLocaleString()} in 7 days, ${counters.newUsersPrevious7d.toLocaleString()} the week before`}
          icon={Users}
          href="/admin/users"
        />
        <StatCard
          label="Guest sessions"
          value={counters.guestSessions}
          hint={`+${counters.newGuestSessions7d.toLocaleString()} in 7 days`}
          icon={UserRound}
          href="/admin/users?kind=guests"
        />
        <StatCard
          label="Posts"
          value={counters.totalPosts}
          hint={`+${counters.newPosts7d.toLocaleString()} in 7 days, ${counters.newPostsPrevious7d.toLocaleString()} the week before`}
          icon={FileImage}
          href="/admin/posts"
        />
        <StatCard
          label="Generations 24h"
          value={counters.generations24h}
          hint={`${counters.generationsPrevious24h.toLocaleString()} the day before`}
          icon={Sparkles}
          href="/admin/generations?when=24h"
        />
        <StatCard
          label="Failed 24h"
          value={counters.failedGenerations24h}
          hint={`${counters.failedGenerationsPrevious24h.toLocaleString()} the day before · Opens the reasons`}
          icon={AlertTriangle}
          tone={counters.failedGenerations24h > 0 ? 'warning' : 'ok'}
          href="/admin/generations?status=failed&when=24h"
        />
        <StatCard
          label="Paid orders 30d"
          value={counters.paidOrders30d + counters.appOrders30d}
          hint={`${counters.paidOrders30d.toLocaleString()} web, ${counters.appOrders30d.toLocaleString()} app`}
          icon={BadgeIndianRupee}
          href="/admin/revenue?show=paid#orders"
        />
      </section>

      <section className="mt-8">
        <div className="mb-3 flex items-center justify-between gap-3">
          <Text as="h2" variant="cardTitle">Health</Text>
          {dashboard ? <StatusBadge status={dashboard.status} /> : null}
        </div>

        {dashboardError ? (
          <Surface variant="card" padding="md" className="border-[var(--ui-accent-danger)]">
            <div className="flex items-start gap-3">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[var(--ui-accent-danger)]" aria-hidden />
              <div className="min-w-0">
                <Text variant="label">The health checks could not be read</Text>
                <Text variant="bodySm">
                  Something may be wrong that is not shown here. Open this page again, and tell a developer if this stays.
                </Text>
                <Text variant="bodySm" className="mt-1 break-words font-mono text-[12px]">{dashboardError}</Text>
              </div>
            </div>
          </Surface>
        ) : null}

        {dashboard ? (
          <>
            {alerts.length === 0 ? (
              // The status counts the reports and the Kie balance too, which are not in this list.
              <Text variant="bodySm">{dashboard.status === 'ok' ? 'No alerts.' : 'No other alerts.'}</Text>
            ) : (
              <ul className="space-y-2">
                {alerts.map((row) => <AlertItem key={row.words.title} row={row} />)}
              </ul>
            )}

            <div className="mt-3 grid gap-3 lg:grid-cols-3">
              {/* The alerts' own panel is the list above. */}
              {dashboard.panels.filter((panel) => panel.id !== 'alerts').map((panel) => (
                <Surface key={panel.id} variant="card" padding="md">
                  <div className="flex items-center justify-between gap-3">
                    <Text as="h3" variant="label">{panel.title}</Text>
                    <StatusBadge status={panel.status} />
                  </div>
                  <Text variant="bodySm" className="mt-2 break-words">{panel.summary}</Text>

                  <dl className="mt-4 flex flex-col gap-1.5">
                    {Object.entries(panel.metrics).slice(0, 6).map(([key, value]) => (
                      <div key={key} className="flex items-baseline justify-between gap-3">
                        <dt>
                          <Text as="span" variant="caption">{metricLabel(key)}</Text>
                        </dt>
                        <dd className="font-mono text-[12px] text-[var(--ui-text-secondary)]">
                          {metricValue(key, value)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </Surface>
              ))}
            </div>

            <Text variant="caption" className="mt-3">
              Checked {formatTimestamp(dashboard.checkedAt)} · build {dashboard.buildId}.{' '}
              {hasConfiguredBackendAlertDelivery(process.env)
                ? 'Alerts are also sent as they happen.'
                : 'Alerts are not sent as they happen; an hourly check on GitHub opens an issue there when something is failing.'}
            </Text>
          </>
        ) : null}
      </section>
    </>
  );
}
