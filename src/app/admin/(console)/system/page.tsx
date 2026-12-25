import Link from 'next/link';
import { redirect } from 'next/navigation';

import { Surface, Text } from '@/components/DesignSystem';
import { requireAdminIdentity } from '@/lib/admin-auth';
import { pickParam, presentParams, textParam } from '@/lib/admin-filter-params';
import { ADMIN_IDLE_SKIP_REASONS, adminJobTitle } from '@/lib/admin-job-words';
import {
  ADMIN_JOB_RUNS_LISTED,
  ADMIN_JOB_RUN_VIEWS,
  collectAdminSystemSnapshot,
  type AdminAppErrorGroup,
  type AdminJobRunView,
} from '@/lib/admin-system-service';
import type { BackendJobLockResult } from '@/lib/backend-job-lock';
import { createServiceClient } from '@/lib/server-helpers';

import {
  ChoiceLinks,
  DataTable,
  DateCell,
  EmptyState,
  PageHeader,
  StatCard,
  StatusBadge,
  Td,
  formatRelative,
  formatSpan,
  formatTimestamp,
} from '../AdminUi';
import { contactHref, readContactView } from '../support/contact-view';

export const dynamic = 'force-dynamic';

const PHONE_NAMES: Record<string, string> = { android: 'Android', ios: 'iPhone' };

/** What a run that skipped says when the run before it still held the job. */
const LAST_RUN_STILL_GOING: Extract<BackendJobLockResult<never>, { acquired: false }>['reason'] = 'already_running';

const RUN_VIEWS: Array<{ view?: AdminJobRunView; label: string; none: string }> = [
  { label: 'With work', none: 'No run on record had anything to do.' },
  { view: 'failed', label: 'Failed', none: 'No failed run is on record.' },
  { view: 'all', label: 'All', none: 'No job runs recorded.' },
];

/** `when` is the day a job's count is of; without it the list goes back as far as the log does. */
type RunsAddress = { runs?: AdminJobRunView; job?: string; when?: '24h' };

function runsHref(address: RunsAddress): string {
  const params = new URLSearchParams(presentParams(address)).toString();
  return `/admin/system${params ? `?${params}` : ''}#runs`;
}

function timeTaken(durationMs: number | null): string {
  if (durationMs === null) return '—';
  return durationMs < 1000 ? 'Under 1 s' : formatSpan(durationMs / 1000);
}

/** What a run came to. */
function RunResult({ status, skipReason }: { status: string; skipReason: string | null }) {
  if (status !== 'skipped') return <StatusBadge status={status} />;
  // A job that is missing a setting never does its work, which "nothing to do" would hide.
  if (skipReason?.endsWith('_not_configured')) return <StatusBadge status="Not set up" tone="neutral" />;
  if (ADMIN_IDLE_SKIP_REASONS.includes(skipReason ?? '')) {
    return <StatusBadge status="Nothing to do" tone="neutral" />;
  }
  return (
    <>
      <StatusBadge status={status} />
      <Text as="span" variant="caption" className="mt-1 block">
        {skipReason === LAST_RUN_STILL_GOING
          ? 'The last run was still going'
          : skipReason?.replace(/_/g, ' ') ?? 'No reason was recorded'}
      </Text>
    </>
  );
}

/** The errors phones reported. A phone wrote every word of them, so they are only ever drawn as text. */
function AppErrors({ groups, totalGroups }: { groups: AdminAppErrorGroup[]; totalGroups: number }) {
  return (
    <section className="mt-8">
      <Text as="h2" variant="cardTitle" className="mb-3">Errors in the app</Text>
      {groups.length === 0 ? (
        <EmptyState message="No errors reported in the last 7 days." />
      ) : (
        <DataTable columns={['What went wrong', 'Reports', 'People', 'Phones', 'App version', 'Last seen']}>
          {groups.map((group) => (
            <tr key={group.message}>
              <Td className="min-w-[220px]">
                <div className="max-w-xl">
                  <div className="flex flex-wrap items-center gap-2">
                    {group.crashed ? <StatusBadge status="Crash" tone="danger" /> : null}
                    <span className="min-w-0 break-words text-[var(--ui-text-primary)]">
                      {group.message.replace(/\[(?:n|id)\]/g, '…')}
                    </span>
                  </div>
                  <details className="mt-1.5">
                    <summary className="ui-focus-ring cursor-pointer rounded-lg py-1 text-xs">The latest report</summary>
                    {/* Scrolls by itself, so the keyboard has to be able to reach it. */}
                    <pre
                      tabIndex={0}
                      className="ui-focus-ring mt-1 max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-[var(--ui-surface-inset)] px-3 py-2 font-mono text-xs"
                    >
                      {[group.lastMessage, `Screen: ${group.lastRoute ?? 'not recorded'}`, group.lastStack]
                        .filter(Boolean)
                        .join('\n\n')}
                    </pre>
                  </details>
                </div>
              </Td>
              <Td>{group.reports.toLocaleString()}</Td>
              <Td>{group.people > 0 ? group.people.toLocaleString() : 'Unknown'}</Td>
              <Td>{group.platforms.map((platform) => PHONE_NAMES[platform] ?? platform).join(', ')}</Td>
              <Td>{group.lastVersion ?? '—'}</Td>
              <Td className="whitespace-nowrap">{formatRelative(group.lastSeenAt)}</Td>
            </tr>
          ))}
        </DataTable>
      )}
      {totalGroups > groups.length ? (
        <Text variant="caption" className="mt-2 block">
          Showing {groups.length} of {totalGroups.toLocaleString()} different errors: crashes first, then the most reported.
        </Text>
      ) : null}
      <Text variant="caption" className="mt-2 block">
        What broke in the app in the last 7 days, with the screen it was on.
        {/* Unsaid, an error with 21 reports, one of them a crash, reads as 21 crashes. */}
        {groups.some((group) => group.crashed) ? ' Marked Crash if the app closed even once.' : null}
      </Text>
    </section>
  );
}

export default async function AdminSystemPage({
  searchParams,
}: {
  searchParams: Promise<{ runs?: string; job?: string; when?: string; queue?: string; contact?: string }>;
}) {
  await requireAdminIdentity();
  const params = await searchParams;
  // A bookmark of the contact form's messages from before Support held them; it opens the same ones there.
  if (params.queue !== undefined || params.contact !== undefined) redirect(contactHref(readContactView(params)));

  const runs = pickParam(params.runs, ADMIN_JOB_RUN_VIEWS);
  const onlyJob = textParam(params.job, 100);
  const address: RunsAddress = { runs, job: onlyJob, when: onlyJob ? pickParam(params.when, ['24h']) : undefined };
  const snapshot = await collectAdminSystemSnapshot(createServiceClient(), {
    runs, job: onlyJob, lastDay: address.when !== undefined,
  });
  const { appErrors } = snapshot;
  const failingJobs = snapshot.jobSummaries.filter((job) => job.failureCount24h > 0);

  return (
    <>
      <PageHeader title="System" description="Background jobs, errors from the app, and the model list." />

      <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Jobs run 24h" value={snapshot.jobSummaries.reduce((total, job) => total + job.runCount24h, 0)} />
        <StatCard
          label="Jobs failing"
          value={failingJobs.length}
          tone={failingJobs.length > 0 ? 'danger' : 'ok'}
          href={failingJobs.length > 0 ? '/admin/system#jobs' : undefined}
        />
        <StatCard
          label="App errors 7 days"
          value={appErrors.reports}
          hint={appErrors.crashes > 0
            ? `${appErrors.crashes.toLocaleString()} of them ${appErrors.crashes === 1 ? 'a crash' : 'crashes'}`
            : undefined}
          tone={appErrors.crashes > 0 ? 'danger' : 'neutral'}
        />
        <StatCard
          label="Catalog models"
          value={snapshot.catalog.entryCount}
          hint={snapshot.catalog.activeRevision ? `rev ${snapshot.catalog.activeRevision}` : 'no active release'}
        />
      </section>

      <AppErrors groups={appErrors.groups} totalGroups={appErrors.totalGroups} />

      <section id="jobs" className="mt-8 scroll-mt-4">
        <Text as="h2" variant="cardTitle" className="mb-3">Background jobs, 24 hours</Text>
        {snapshot.jobSummaries.length === 0 ? (
          <EmptyState message="No job runs in the last 24 hours." />
        ) : (
          <DataTable columns={['Job', 'Last result', 'Last run', 'Runs', 'Failures']}>
            {snapshot.jobSummaries.map((job) => (
              <tr key={job.jobName}>
                <Td>
                  <span className="text-[var(--ui-text-primary)]">{adminJobTitle(job.jobName)}</span>
                  <Text as="span" variant="caption" className="block font-mono">{job.jobName}</Text>
                </Td>
                <Td><RunResult status={job.lastStatus} skipReason={job.lastSkipReason} /></Td>
                <Td>{formatRelative(job.lastRunAt)}</Td>
                <Td>{job.runCount24h.toLocaleString()}</Td>
                <Td className={job.failureCount24h > 0 ? 'font-bold text-[var(--ui-accent-danger)]' : undefined}>
                  {job.failureCount24h > 0
                    ? <Link href={runsHref({ runs: 'failed', job: job.jobName, when: '24h' })} className="underline">{job.failureCount24h.toLocaleString()}</Link>
                    : '0'}
                </Td>
              </tr>
            ))}
          </DataTable>
        )}
      </section>

      <section id="runs" className="mt-8 scroll-mt-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <Text as="h2" variant="cardTitle">Recent runs</Text>
          <ChoiceLinks
            label="Which runs"
            choices={RUN_VIEWS.map(({ view, label }) => ({ href: runsHref({ ...address, runs: view }), label, current: view === runs }))}
          />
        </div>
        {onlyJob ? (
          <Text variant="bodySm" className="mb-3">
            Only “{adminJobTitle(onlyJob)}”{address.when ? ', in the last 24 hours' : null}.{' '}
            {address.when ? (
              <><Link href={runsHref({ ...address, when: undefined })} className="underline">Show older runs too</Link>{' · '}</>
            ) : null}
            <Link href={runsHref({ runs })} className="underline">Show every job</Link>
          </Text>
        ) : null}
        {snapshot.recentRuns.length === 0 ? (
          <EmptyState message={RUN_VIEWS.find(({ view }) => view === runs)?.none ?? ''} />
        ) : (
          <DataTable columns={['Started', 'Job', 'Result', 'Took', 'Error']}>
            {snapshot.recentRuns.map((run) => (
              <tr key={run.id}>
                <Td><DateCell value={run.startedAt} /></Td>
                <Td>{adminJobTitle(run.jobName)}</Td>
                <Td><RunResult status={run.status} skipReason={run.skipReason} /></Td>
                <Td className="whitespace-nowrap">{timeTaken(run.durationMs)}</Td>
                {runs === 'failed' ? (
                  // The error is what this view is opened for, so all of it shows.
                  <Td className="min-w-[220px]">
                    <div className="max-w-xl break-words">{run.errorMessage ?? 'No error was recorded'}</div>
                  </Td>
                ) : <Td truncateWidth={240}>{run.errorMessage ?? '—'}</Td>}
              </tr>
            ))}
          </DataTable>
        )}
        {snapshot.recentRuns.length === ADMIN_JOB_RUNS_LISTED ? (
          <Text variant="caption" className="mt-2">The latest {ADMIN_JOB_RUNS_LISTED}. There may be older ones.</Text>
        ) : null}
      </section>

      {snapshot.runningJobs.length > 0 ? (
        <section className="mt-8">
          <Text as="h2" variant="cardTitle" className="mb-3">Running now</Text>
          <DataTable columns={['Job', 'Since', 'Until, at the latest']}>
            {snapshot.runningJobs.map((job) => (
              <tr key={job.jobName}>
                <Td>{adminJobTitle(job.jobName)}</Td>
                <Td>{formatTimestamp(job.since)}</Td>
                <Td>{formatTimestamp(job.until)}</Td>
              </tr>
            ))}
          </DataTable>
        </section>
      ) : null}

      <section className="mt-8">
        <Text as="h2" variant="cardTitle" className="mb-3">Generation model catalog</Text>
        <Surface variant="card" padding="md" className="mb-3">
          <Text variant="bodySm">
            Releases are staged and published with{' '}
            <code className="font-mono text-[var(--ui-text-secondary)]">npm run ops:generation-model-catalog</code>.
            This view is read-only — publishing from a browser would bypass the revision-guarded
            validate → diff → stage → verify workflow.
          </Text>
        </Surface>

        {snapshot.catalog.releases.length === 0 ? (
          <EmptyState message="No catalog releases found." />
        ) : (
          <DataTable columns={['Revision', 'Status', 'Created', 'Change note']}>
            {snapshot.catalog.releases.map((release) => (
              <tr key={release.id}>
                <Td mono>{release.revision}</Td>
                <Td><StatusBadge status={release.status} /></Td>
                <Td>{formatTimestamp(release.createdAt)}</Td>
                <Td truncateWidth={320}>{release.changeNote ?? '—'}</Td>
              </tr>
            ))}
          </DataTable>
        )}
      </section>
    </>
  );
}
