import type { ReactNode } from 'react';
import Link from 'next/link';
import clsx from 'clsx';

import { Surface, Text } from '@/components/DesignSystem';
import { requireAdminIdentity } from '@/lib/admin-auth';
import { adminWindowSince, pickParam, presentParams } from '@/lib/admin-filter-params';
import {
  ADMIN_INSIGHT_DAYS,
  ADMIN_INSIGHT_WINDOWS,
  collectAdminInsights,
  type AdminFeature,
  type AdminInsightDay,
  type AdminInsights,
  type AdminInsightWindow,
  type AdminModelUsage,
} from '@/lib/admin-insights-service';
import type { AdminRevenueOrderView, AdminRevenuePlace } from '@/lib/admin-revenue-service';
import { createServiceClient } from '@/lib/server-helpers';

import { ChoiceLinks, DataTable, EmptyState, PageHeader, StatCard, Td, formatSpan } from '../AdminUi';
import { NOT_RECORDED } from '../generations/generation-filters';
import { DayChart } from './DayChart';

export const dynamic = 'force-dynamic';

// Checked on a card for contrast and for colour blindness. For marks only: text keeps its own colours.
const BLUE = '#338ced';
const RED = '#e0566b';

// Red once a fifth of a model's runs failed, from five failures up: one bad run out of two says nothing.
const FAILING_SHARE = 0.2;
const FAILING_RUNS = 5;

const STEPS: Array<{ step: keyof AdminInsights['steps']; label: string }> = [
  { step: 'joined', label: 'Joined' },
  { step: 'made', label: 'Made something' },
  { step: 'gotOne', label: 'Got a result' },
  { step: 'posted', label: 'Posted publicly' },
  { step: 'openedCheckout', label: 'Opened a checkout' },
  { step: 'paid', label: 'Paid' },
];

const FEATURE_NAMES: Record<AdminFeature, string> = {
  templates: 'Templates',
  studios: 'Studio templates (such as Anime Studio)',
  enhance: 'Enhance',
  workflows: 'Workflows',
  layouts: 'Layout Studio',
  remixes: 'Remixes',
  recipes: 'Recipes unlocked',
  comments: 'Comments',
  saves: 'Saves',
  follows: 'Follows',
  shares: 'Shares',
  invites: 'Invites that brought someone',
  agents: 'Agents (Claude, ChatGPT)',
  support: 'Messages to support',
};

// An India day arrives as its date alone, so it is read and written in one zone.
const DAY_FORMAT = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const SHORT_DAY_FORMAT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const DATE_FORMAT = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' });

function dayLabel(day: string): string {
  return DAY_FORMAT.format(new Date(day)).replace(',', '');
}

function hrefFor(path: string, params: Record<string, string | undefined>): string {
  return `${path}?${new URLSearchParams(presentParams(params))}`;
}

function insightsHref(when: AdminInsightWindow, countOurs: boolean): string {
  return hrefFor('/admin/insights', { when, ours: countOurs ? '1' : undefined });
}

/** Against the stretch of the same length before. */
function change(now: number, before: number): string {
  if (now === before) return 'Same as before';
  if (before === 0) return 'None before';
  return `${now > before ? 'Up' : 'Down'} from ${before.toLocaleString()}`;
}

function share(part: number, whole: number): string {
  const percent = whole > 0 ? (part / whole) * 100 : 0;
  return percent > 0 && percent < 1 ? 'under 1%' : `${Math.round(percent)}%`;
}

function hint(...parts: Array<string | false>): string {
  return parts.filter(Boolean).join(' · ');
}

function Section({ title, caption, children }: { title: string; caption?: string; children: ReactNode }) {
  return (
    <section className="mt-8">
      <Text as="h2" variant="cardTitle" className={caption ? undefined : 'mb-3'}>{title}</Text>
      {caption ? <Text variant="bodySm" className="mb-3 mt-1">{caption}</Text> : null}
      {children}
    </section>
  );
}

/** Whose work the figures hold, and the way to the other answer. */
function WhoCounts({ insights, countOurs }: { insights: AdminInsights; countOurs: boolean }) {
  const { ownAccounts, window: when } = insights;
  const others = insightsHref(when, !countOurs);
  const marked = ownAccounts.some((account) => !account.isOfficial);

  let line: ReactNode;
  if (countOurs) {
    line = <>Our own accounts are counted. <Link href={others} className="underline">Leave them out</Link></>;
  } else if (marked) {
    line = (
      <>
        Our own accounts are left out.{' '}
        <Link href="/admin/users?kind=all&state=own" className="underline">See them</Link>
        {' · '}
        <Link href={others} className="underline">Count them too</Link>
      </>
    );
  } else if (ownAccounts.length > 0) {
    line = (
      <>
        The official account is left out. To leave out your own test accounts too, open each one and mark it under Actions.{' '}
        <Link href={others} className="underline">Count it too</Link>
      </>
    );
  } else {
    line = 'Every account is counted. To leave out your own test accounts, open each one and mark it under Actions.';
  }
  return <Text variant="caption" className="mb-4">{line}</Text>;
}

function Tiles({ insights, countOurs }: { insights: AdminInsights; countOurs: boolean }) {
  const { now, before, window: when } = insights;
  const whose = countOurs ? undefined : 'others';
  const revenueHref = (place: AdminRevenuePlace, show?: AdminRevenueOrderView) => (
    `${hrefFor('/admin/revenue', { window: String(ADMIN_INSIGHT_DAYS[when]), show, place, whose })}#orders`
  );
  const startUnknown = now.newAccounts - now.newAccountsApp - now.newAccountsWeb;

  return (
    <section className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      <StatCard
        label="New accounts"
        value={now.newAccounts}
        hint={hint(
          change(now.newAccounts, before.newAccounts),
          now.newAccountsApp + now.newAccountsWeb > 0
            && `${now.newAccountsApp.toLocaleString()} app, ${now.newAccountsWeb.toLocaleString()} web${
              // Where somebody started is read from their welcome credits, and not everyone claims them.
              startUnknown > 0 ? `, ${startUnknown.toLocaleString()} not known` : ''}`,
        )}
        href={hrefFor('/admin/users', { joined: when, state: whose })}
      />
      <StatCard
        label="Active accounts"
        value={now.activeAccounts}
        hint={insights.activeIsComparable
          ? change(now.activeAccounts, before.activeAccounts)
          : 'Opened the app or site, or did something'}
      />
      <StatCard label="People creating" value={now.makers} hint={change(now.makers, before.makers)} />
      <StatCard
        label="Creations"
        value={now.creations}
        hint={hint(
          change(now.creations, before.creations),
          now.failedCreations > 0
            && `${now.failedCreations.toLocaleString()} failed (${share(now.failedCreations, now.creations)})`,
        )}
        href={hrefFor('/admin/generations', { when, whose })}
      />
      <StatCard
        label="Public posts"
        value={now.publicPosts}
        hint={hint(
          change(now.publicPosts, before.publicPosts),
          now.posters > 0 && `by ${now.posters.toLocaleString()} ${now.posters === 1 ? 'person' : 'people'}`,
        )}
        href={hrefFor('/admin/posts', { when, state: 'public', whose })}
      />
      <StatCard label="Credits on creations" value={now.creditsSpent} hint={change(now.creditsSpent, before.creditsSpent)} />
      <StatCard
        label="Web checkouts"
        value={now.webCheckouts}
        hint={hint(
          change(now.webCheckouts, before.webCheckouts),
          now.webCheckouts > 0 && (now.webCheckoutsPaid > 0 ? `${now.webCheckoutsPaid.toLocaleString()} paid` : 'none paid'),
        )}
        href={revenueHref('web')}
      />
      <StatCard
        label="App purchases"
        value={now.appPurchases}
        hint={change(now.appPurchases, before.appPurchases)}
        href={revenueHref('app', 'paid')}
      />
    </section>
  );
}

/** When opening the app was first recorded, if that was after the period began. */
function opensBeganInside({ opensRecordedSince, window: when }: AdminInsights): string | null {
  return opensRecordedSince !== null && Date.parse(opensRecordedSince) > Date.parse(adminWindowSince(when) as string)
    ? DATE_FORMAT.format(new Date(opensRecordedSince))
    : null;
}

function DayByDay({ insights }: { insights: AdminInsights }) {
  const { days, window: when } = insights;
  const opensBegan = opensBeganInside(insights);
  const chartDays = (values: (day: AdminInsightDay) => number[]) => days.map((day) => ({
    key: day.day,
    label: dayLabel(day.day),
    shortLabel: SHORT_DAY_FORMAT.format(new Date(day.day)),
    inPart: day.inPart,
    values: values(day),
  }));
  return (
    <Section title="Day by day">
      {/* Keyed, so a day tapped open in one period does not stay open in the next. */}
      <div key={when} className="grid gap-3 lg:grid-cols-2">
        <DayChart
          title="New accounts"
          days={chartDays((day) => [day.newAccounts])}
          series={[{ name: 'New accounts', color: BLUE }]}
        />
        <DayChart
          title="Active accounts"
          days={chartDays((day) => [day.activeAccounts])}
          series={[{ name: 'Active accounts', color: BLUE }]}
        />
        <DayChart
          title="Creations"
          days={chartDays((day) => [day.creations - day.failedCreations, day.failedCreations])}
          series={[{ name: 'Delivered or running', color: BLUE }, { name: 'Failed', color: RED }]}
        />
        <DayChart
          title="Public posts"
          days={chartDays((day) => [day.publicPosts])}
          series={[{ name: 'Public posts', color: BLUE }]}
        />
      </div>
      <Text variant="caption" className="mt-3">
        Days are India’s. A fainter bar is a day the period only partly covers.
        {opensBegan
          ? ` Opening the app is recorded since ${opensBegan}; before that, only accounts that did something count as active.`
          : null}
      </Text>

      <details className="mt-3">
        <summary className="ui-focus-ring w-fit cursor-pointer rounded-lg text-sm text-[var(--ui-text-secondary)]">
          Show the days as a table
        </summary>
        <div className="mt-3">
          <DataTable
            columns={[
              'Day', 'New accounts', 'Active', 'Creating', 'Creations', 'Failed',
              'Public posts', 'Credits on creations', 'Web checkouts', 'Paid', 'App purchases',
            ]}
          >
            {[...days].reverse().map((day) => (
              <tr key={day.day}>
                <Td className="whitespace-nowrap">
                  {dayLabel(day.day)}
                  {day.inPart ? <Text as="span" variant="caption" className="block">Part of a day</Text> : null}
                </Td>
                <Td>{day.newAccounts.toLocaleString()}</Td>
                <Td>{day.activeAccounts.toLocaleString()}</Td>
                <Td>{day.makers.toLocaleString()}</Td>
                <Td>{day.creations.toLocaleString()}</Td>
                <Td>{day.failedCreations.toLocaleString()}</Td>
                <Td>{day.publicPosts.toLocaleString()}</Td>
                <Td>{day.creditsSpent.toLocaleString()}</Td>
                <Td>{day.webCheckouts.toLocaleString()}</Td>
                <Td>{day.webCheckoutsPaid.toLocaleString()}</Td>
                <Td>{day.appPurchases.toLocaleString()}</Td>
              </tr>
            ))}
          </DataTable>
        </div>
      </details>
    </Section>
  );
}

function NewAccountSteps({ insights }: { insights: AdminInsights }) {
  const { steps } = insights;
  const opensBegan = opensBeganInside(insights);
  return (
    <Section title="How far new accounts got" caption="Everyone who joined in this period, and what each has done so far.">
      {steps.joined === 0 ? <EmptyState message="Nobody joined in this period." /> : (
        <Surface>
          <dl className="flex flex-col gap-3">
            {STEPS.map(({ step, label }) => (
              <div key={step} className="grid items-center gap-x-4 gap-y-1 sm:grid-cols-[160px_1fr]">
                <dt className="text-sm text-[var(--ui-text-secondary)]">{label}</dt>
                <dd className="flex items-center gap-3">
                  <div aria-hidden className="h-2.5 min-w-0 flex-1">
                    {steps[step] > 0 ? (
                      <div
                        className="h-full"
                        style={{
                          width: `${(steps[step] / steps.joined) * 100}%`,
                          minWidth: 2,
                          backgroundColor: BLUE,
                          borderTopRightRadius: 999,
                          borderBottomRightRadius: 999,
                        }}
                      />
                    ) : null}
                  </div>
                  <span className="w-28 text-right text-sm tabular-nums text-[var(--ui-text-primary)]">
                    {steps[step].toLocaleString()} ({share(steps[step], steps.joined)})
                  </span>
                </dd>
              </div>
            ))}
          </dl>
          {steps.hadLaterDay > 0 ? (
            <Text variant="bodySm" className="mt-4">
              Came back on a later day: {steps.cameBack.toLocaleString()} of the {steps.hadLaterDay.toLocaleString()} who{' '}
              {steps.hadLaterDay === 1 ? 'has' : 'have'} had one ({share(steps.cameBack, steps.hadLaterDay)}).
              {/* So the older the accounts, the lower this reads. */}
              {opensBegan ? ` Coming back only to look is recorded since ${opensBegan}.` : null}
            </Text>
          ) : null}
        </Surface>
      )}
    </Section>
  );
}

function Models({ models, creations, when, whose }: {
  models: AdminModelUsage[];
  /** The deleted ones too, which no model here counts. */
  creations: number;
  when: AdminInsightWindow;
  whose?: string;
}) {
  return (
    <Section title="Models">
      {models.length === 0 ? (
        <EmptyState
          message={creations > 0
            ? 'Everything made in this period has been deleted since.'
            : 'Nothing was made in this period.'}
        />
      ) : (
        <>
          <DataTable columns={['Model', 'Runs', 'Runs before', 'Failed', 'People', 'Credits', 'Typical wait']}>
            {models.map((entry) => {
              const model = entry.model ?? NOT_RECORDED;
              const isFailing = entry.failed >= FAILING_RUNS && entry.failed / entry.runs >= FAILING_SHARE;
              return (
                <tr key={model}>
                  <Td>
                    <Link
                      href={hrefFor('/admin/generations', { model, when, whose })}
                      className="text-[var(--ui-text-primary)] underline"
                    >
                      {entry.model ?? 'Not recorded'}
                    </Link>
                  </Td>
                  <Td>{entry.runs.toLocaleString()}</Td>
                  <Td>{entry.runsBefore.toLocaleString()}</Td>
                  <Td className="whitespace-nowrap">
                    {entry.failed > 0 ? (
                      <Link
                        href={hrefFor('/admin/generations', { status: 'failed', model, when, whose })}
                        className={clsx('underline', isFailing && 'text-[var(--ui-accent-danger)]')}
                      >
                        {entry.failed.toLocaleString()} ({share(entry.failed, entry.runs)})
                      </Link>
                    ) : '0'}
                  </Td>
                  <Td>{entry.people.toLocaleString()}</Td>
                  <Td>{entry.creditsSpent.toLocaleString()}</Td>
                  <Td className="whitespace-nowrap">{entry.typicalSeconds === null ? '—' : formatSpan(entry.typicalSeconds)}</Td>
                </tr>
              );
            })}
          </DataTable>
          <Text variant="caption" className="mt-3">
            Runs that are still there. One its maker has deleted counts in Creations above, not here.
          </Text>
        </>
      )}
    </Section>
  );
}

function Features({ features }: { features: AdminInsights['features'] }) {
  return (
    <Section title="What people use">
      <DataTable columns={['Feature', 'People', 'Times', 'Times before']}>
        {features.map((entry) => (
          <tr key={entry.feature} className={entry.uses === 0 ? 'opacity-60' : undefined}>
            {/* No wider, or a phone shows the names and none of the figures. */}
            <Td className="w-2/5">{FEATURE_NAMES[entry.feature]}</Td>
            <Td>{entry.people.toLocaleString()}</Td>
            <Td>{entry.uses.toLocaleString()}</Td>
            <Td>{entry.usesBefore === null ? 'Not kept' : entry.usesBefore.toLocaleString()}</Td>
          </tr>
        ))}
      </DataTable>
      <Text variant="caption" className="mt-3">A share by someone who is not signed in counts in Times alone.</Text>
    </Section>
  );
}

/** Two of these stand side by side, each narrower than `DataTable` will go. */
function SearchTable({ title, rows }: { title: string; rows: Array<{ query: string; times: number }> }) {
  return (
    <div className="min-w-0">
      <Text as="h3" variant="label" className="mb-2">{title}</Text>
      {rows.length === 0 ? <EmptyState message="None in this period." /> : (
        <div className="overflow-hidden rounded-2xl border border-[var(--ui-border-subtle)]">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-[var(--ui-border-subtle)] bg-[var(--ui-surface-2)] text-xs uppercase tracking-[0.05em] text-[var(--ui-text-faint)]">
                <th scope="col" className="w-full px-3 py-3 font-bold">Search</th>
                <th scope="col" className="px-3 py-3 font-bold">Times</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.query}>
                  <Td><span style={{ overflowWrap: 'anywhere' }}>{row.query}</span></Td>
                  <Td>{row.times.toLocaleString()}</Td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Searches({ searches }: { searches: AdminInsights['searches'] }) {
  if (searches.total === 0) {
    return <Section title="Searches"><EmptyState message="No searches in this period." /></Section>;
  }
  const caption = [
    `${searches.total.toLocaleString()} ${searches.total === 1 ? 'search' : 'searches'}.`,
    searches.foundNothing > 0
      && `${searches.foundNothing.toLocaleString()} found nothing (${share(searches.foundNothing, searches.total)}).`,
    searches.openedNothing > 0
      && `Of the ${searches.reporting.toLocaleString()} that can tell us, ${searches.openedNothing.toLocaleString()} found something and nothing was opened.`,
  ].filter(Boolean).join(' ');

  return (
    <Section title="Searches" caption={caption}>
      <div className="grid gap-4 lg:grid-cols-2">
        <SearchTable
          title="Found nothing"
          rows={searches.topFoundNothing.map((row) => ({ query: row.query, times: row.zeroResultSearches }))}
        />
        <SearchTable
          title="Found something, opened nothing"
          rows={searches.topOpenedNothing.map((row) => ({ query: row.query, times: row.unopenedSearches }))}
        />
      </div>
      <Text variant="caption" className="mt-3">
        Everyone’s, ours included: a search is not tied to an account. Up to ten of each are listed.
      </Text>
    </Section>
  );
}

export default async function AdminInsightsPage({
  searchParams,
}: {
  searchParams: Promise<{ when?: string; ours?: string }>;
}) {
  await requireAdminIdentity();
  const params = await searchParams;
  const when = pickParam(params.when, ADMIN_INSIGHT_WINDOWS) ?? '7d';
  const countOurs = pickParam(params.ours, ['1']) === '1';
  const insights = await collectAdminInsights(createServiceClient(), { window: when, includeOwn: countOurs });
  const periodDays = ADMIN_INSIGHT_DAYS[when];

  return (
    <>
      <PageHeader
        title="Insights"
        description={`The last ${periodDays} days against the ${periodDays} days before.`}
        actions={
          <ChoiceLinks
            label="Period"
            choices={ADMIN_INSIGHT_WINDOWS.map((option) => ({
              href: insightsHref(option, countOurs),
              label: `${ADMIN_INSIGHT_DAYS[option]} days`,
              current: option === when,
            }))}
          />
        }
      />
      <WhoCounts insights={insights} countOurs={countOurs} />
      <Tiles insights={insights} countOurs={countOurs} />
      <DayByDay insights={insights} />
      <NewAccountSteps insights={insights} />
      <Models
        models={insights.models}
        creations={insights.now.creations}
        when={when}
        whose={countOurs ? undefined : 'others'}
      />
      <Features features={insights.features} />
      <Searches searches={insights.searches} />
    </>
  );
}
