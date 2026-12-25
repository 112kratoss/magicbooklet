import 'server-only';

import type { SupabaseClient } from '@supabase/supabase-js';

import { ADMIN_IDLE_SKIP_REASONS, adminJobTitle } from '@/lib/admin-job-words';
import { quoteFilterValue } from '@/lib/admin-postgrest-text';
import { BACKEND_JOB_REGISTRY } from '@/lib/backend-jobs';

/**
 * Read models for the admin System area: the background jobs, the errors the
 * app reported, and the generation model catalog control plane.
 *
 * Job health here is intentionally raw run history. The interpreted view —
 * thresholds, warning and degraded states — already lives in
 * `backend-health.ts` and is surfaced on the Overview page instead of being
 * re-derived with a second set of rules.
 */

export type AdminJobRun = {
  id: string;
  jobName: string;
  status: string;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  skipReason: string | null;
  errorMessage: string | null;
};

export type AdminJobSummary = {
  jobName: string;
  lastStatus: string;
  lastSkipReason: string | null;
  lastRunAt: string | null;
  failureCount24h: number;
  runCount24h: number;
};

/** One fault the app reported, with its latest report to look into it with. */
export type AdminAppErrorGroup = {
  /** The error's words, `[n]` for a number and `[id]` for an id, so its reports fall together. */
  message: string;
  reports: number;
  /** 0 when no report said whose phone it came from. */
  people: number;
  crashed: boolean;
  platforms: string[];
  lastVersion: string | null;
  lastRoute: string | null;
  lastMessage: string;
  lastStack: string | null;
  lastSeenAt: string;
};

export type AdminSystemSnapshot = {
  jobSummaries: AdminJobSummary[];
  recentRuns: AdminJobRun[];
  /** The jobs at work now. One whose run died keeps its place until `until`. */
  runningJobs: Array<{ jobName: string; since: string; until: string }>;
  /** Of the last 7 days. */
  appErrors: { reports: number; crashes: number; groups: AdminAppErrorGroup[]; totalGroups: number };
  catalog: {
    activeRevision: string | null;
    activeStatus: string | null;
    activatedAt: string | null;
    entryCount: number;
    releases: Array<{ id: string; revision: string; status: string; createdAt: string; changeNote: string | null }>;
  };
};

/** Beside the runs that had something to do: the failed ones alone, or every run. */
export const ADMIN_JOB_RUN_VIEWS = ['failed', 'all'] as const;
export type AdminJobRunView = (typeof ADMIN_JOB_RUN_VIEWS)[number];

/** The newest runs listed. */
export const ADMIN_JOB_RUNS_LISTED = 60;

/** The runs that had something to do. A skip that gave no reason is one of them, and `not.in` alone would drop it. */
const RUNS_WITH_WORK = `skip_reason.is.null,skip_reason.not.in.(${ADMIN_IDLE_SKIP_REASONS.map(quoteFilterValue).join(',')})`;

export async function collectAdminSystemSnapshot(
  client: SupabaseClient,
  options: {
    now?: Date;
    runs?: AdminJobRunView;
    /** One job's runs alone. */
    job?: string;
    /** The runs of the last 24 hours alone: the ones the counts are of. */
    lastDay?: boolean;
  } = {},
): Promise<AdminSystemSnapshot> {
  const now = options.now ?? new Date();
  const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();

  let recentRuns = client
    .from('backend_job_runs')
    .select('id, job_name, status, started_at, finished_at, duration_ms, skip_reason, error_message');
  if (options.runs === 'failed') recentRuns = recentRuns.eq('status', 'failed');
  else if (options.runs !== 'all') recentRuns = recentRuns.or(RUNS_WITH_WORK);
  if (options.job) recentRuns = recentRuns.eq('job_name', options.job);
  if (options.lastDay) recentRuns = recentRuns.gte('started_at', dayAgo);
  // The groups below stop at twenty, so the totals are counted rather than added up from them.
  const appErrorReports = () => client
    .from('mobile_client_errors')
    .select('id', { count: 'exact', head: true })
    .gte('created_at', weekAgo);

  const [runs, dayRuns, locks, errorGroups, errorReports, errorCrashes, releases, active] = await Promise.all([
    recentRuns.order('started_at', { ascending: false }).limit(ADMIN_JOB_RUNS_LISTED),
    // Aggregate in one database snapshot; the Data API's row ceiling must not
    // hide job failures or understate the day's run counts.
    client.rpc('admin_job_run_summary', { p_since: dayAgo }),
    // The table holds locks that are no job's too, such as one for each generation being checked.
    client
      .from('backend_job_locks')
      .select('name, locked_until, updated_at')
      .in('name', BACKEND_JOB_REGISTRY.map((job) => job.name))
      .gt('locked_until', now.toISOString())
      .order('updated_at', { ascending: true }),
    client.rpc('admin_app_error_groups', { p_since: weekAgo, p_limit: 20 }),
    appErrorReports(),
    appErrorReports().eq('fatal', true),
    client
      .from('generation_model_catalog_releases')
      .select('id, revision, status, change_note, created_at, activated_at')
      .order('created_at', { ascending: false })
      .limit(10),
    // History is bounded; newer shadow/draft releases must not hide the
    // currently active release or reset its entry count to zero.
    client
      .from('generation_model_catalog_releases')
      .select('id, revision, status, activated_at')
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  for (const result of [runs, dayRuns, locks, errorGroups, errorReports, errorCrashes, releases, active]) {
    if (result.error) throw result.error;
  }
  // A head read answered 404 carries no error, only no count.
  if (errorReports.count === null || errorCrashes.count === null) {
    throw new Error('The errors the app reported could not be counted.');
  }

  const dayRunRows = (dayRuns.data ?? []) as Array<Record<string, unknown>>;
  const jobSummaries: AdminJobSummary[] = dayRunRows.map((row) => ({
    jobName: String(row.job_name),
    lastStatus: String(row.last_status),
    lastSkipReason: (row.last_skip_reason as string | null) ?? null,
    lastRunAt: String(row.last_run_at),
    failureCount24h: Number(row.failure_count),
    runCount24h: Number(row.run_count),
  }));

  const errorGroupRows = (errorGroups.data ?? []) as Array<Record<string, unknown>>;
  const releaseRows = (releases.data ?? []) as Array<Record<string, unknown>>;
  const activeRelease = active.data as Record<string, unknown> | null;

  let entryCount = 0;
  if (activeRelease) {
    const entries = await client
      .from('generation_model_catalog_entries')
      .select('model_id', { count: 'exact', head: true })
      .eq('release_id', activeRelease.id as string);
    if (entries.error) throw entries.error;
    entryCount = entries.count ?? 0;
  }

  return {
    jobSummaries: jobSummaries.sort((left, right) => adminJobTitle(left.jobName).localeCompare(adminJobTitle(right.jobName))),
    recentRuns: ((runs.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      id: String(row.id),
      jobName: String(row.job_name ?? ''),
      status: String(row.status ?? ''),
      startedAt: (row.started_at as string | null) ?? null,
      finishedAt: (row.finished_at as string | null) ?? null,
      durationMs: typeof row.duration_ms === 'number' ? row.duration_ms : null,
      skipReason: (row.skip_reason as string | null) ?? null,
      errorMessage: (row.error_message as string | null) ?? null,
    })),
    runningJobs: ((locks.data ?? []) as Array<Record<string, unknown>>).map((row) => ({
      jobName: String(row.name),
      since: String(row.updated_at),
      until: String(row.locked_until),
    })),
    appErrors: {
      reports: errorReports.count,
      crashes: errorCrashes.count,
      groups: errorGroupRows.map((row) => ({
        message: String(row.message ?? ''),
        reports: Number(row.reports),
        people: Number(row.people),
        crashed: row.crashed === true,
        platforms: (row.platforms as string[] | null) ?? [],
        lastVersion: (row.last_version as string | null) ?? null,
        lastRoute: (row.last_route as string | null) ?? null,
        lastMessage: String(row.last_message ?? ''),
        lastStack: (row.last_stack as string | null) ?? null,
        lastSeenAt: String(row.last_seen_at),
      })),
      totalGroups: Number(errorGroupRows[0]?.total_groups ?? 0),
    },
    catalog: {
      activeRevision: activeRelease ? String(activeRelease.revision ?? '') : null,
      activeStatus: activeRelease ? String(activeRelease.status ?? '') : null,
      activatedAt: activeRelease ? ((activeRelease.activated_at as string | null) ?? null) : null,
      entryCount,
      releases: releaseRows.map((row) => ({
        id: String(row.id),
        revision: String(row.revision ?? ''),
        status: String(row.status ?? ''),
        createdAt: String(row.created_at ?? ''),
        changeNote: (row.change_note as string | null) ?? null,
      })),
    },
  };
}
