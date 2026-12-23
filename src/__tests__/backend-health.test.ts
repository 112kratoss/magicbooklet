import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import {
  AI_USAGE_STALE_PENDING_AFTER_MINUTES,
  collectBackendHealth,
  isPendingGenerationWaitingInQueue,
} from '@/lib/backend-health';
import { BACKEND_ENVIRONMENT_REQUIREMENTS } from '@/lib/backend-environment';
import { GENERATION_COMPLETIONS_RUN_DEADLINES_MS } from '@/lib/backend-job-executions';
import { BACKEND_JOB_REGISTRY } from '@/lib/backend-jobs';
import { MAX_COMPLETION_ATTEMPTS } from '@/lib/generation-completion-job-policy';
import { AI_USAGE_PENDING_REFUND_AFTER_MINUTES } from '@/lib/stale-ai-usage-refunds';

type QueryResult = {
  data: unknown[] | null;
  error: Error | null;
  count?: number | null;
};

class FakeQueryBuilder {
  private exactCount = false;
  select = vi.fn((_columns: string, options?: { count?: string }) => {
    this.exactCount = options?.count === 'exact';
    return this;
  });
  gte = vi.fn(() => this);
  eq = vi.fn(() => this);
  is = vi.fn(() => this);
  order = vi.fn(() => this);
  limit = vi.fn(() => this);
  in = vi.fn(() => this);
  lt = vi.fn(() => this);
  lte = vi.fn(() => this);
  or = vi.fn(() => this);
  not = vi.fn(() => this);
  range = vi.fn(() => this);

  /** The queue-age probes read the single oldest due row rather than a sample. */
  maybeSingle = vi.fn(async () => ({
    data: Array.isArray(this.result.data) ? (this.result.data[0] ?? null) : (this.result.data ?? null),
    error: this.result.error,
  }));

  constructor(private readonly result: QueryResult) {}

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    const result = this.exactCount ? {
      ...this.result,
      count: this.result.count === undefined ? (this.result.data?.length ?? 0) : this.result.count,
    } : this.result;
    return Promise.resolve(result).then(onfulfilled, onrejected);
  }
}

function createClient(
  results: Record<string, QueryResult | QueryResult[]>,
  options: { withHealthyRequiredRuns?: boolean } = {},
) {
  const withHealthyRequiredRuns = (result: QueryResult): QueryResult => {
    if (result.error || !Array.isArray(result.data)) return result;
    const rows = [...result.data];
    if (!rows.some((row) => (
      row && typeof row === 'object'
      && (row as { job_name?: unknown }).job_name === 'account-deletion-resweeps'
    ))) {
      rows.push(
        {
          job_name: 'account-deletion-resweeps',
          status: 'skipped',
          started_at: '2026-06-21T09:50:00.000Z',
          finished_at: '2026-06-21T09:50:01.000Z',
          duration_ms: 1000,
          skip_reason: 'no_due_account_deletion_cleanup',
          error_message: null,
        },
      );
    }
    if (!rows.some((row) => (
      row && typeof row === 'object'
      && (row as { job_name?: unknown }).job_name === 'referral-reward-reconciliation'
    ))) {
      rows.push(
        {
          job_name: 'referral-reward-reconciliation',
          status: 'skipped',
          started_at: '2026-06-21T09:40:00.000Z',
          finished_at: '2026-06-21T09:40:01.000Z',
          duration_ms: 1000,
          skip_reason: 'no_unsettled_referral_rewards',
          error_message: null,
        },
      );
    }
    if (!rows.some((row) => (
      row && typeof row === 'object'
      && (row as { job_name?: unknown }).job_name === 'workflow-run-steps'
    ))) {
      rows.push(
        {
          job_name: 'workflow-run-steps',
          status: 'skipped',
          started_at: '2026-06-21T09:50:00.000Z',
          finished_at: '2026-06-21T09:50:01.000Z',
          duration_ms: 1000,
          skip_reason: 'no_due_workflow_run_steps',
          error_message: null,
        },
      );
    }
    if (!rows.some((row) => (
      row && typeof row === 'object'
      && (row as { job_name?: unknown }).job_name === 'generation-model-verification'
    ))) {
      rows.push({
        job_name: 'generation-model-verification',
        status: 'succeeded',
        started_at: '2026-06-21T00:30:00.000Z',
        finished_at: '2026-06-21T00:30:01.000Z',
        duration_ms: 1000,
        skip_reason: null,
        error_message: null,
      });
    }
    return { ...result, data: rows };
  };
  const withQueueAgeProbe = (
    provided: QueryResult | QueryResult[] | undefined,
    fallback: QueryResult[],
  ): QueryResult[] => {
    const base = provided === undefined
      ? fallback
      : Array.isArray(provided) ? provided : [provided];
    return [...base, { error: null, data: [] }];
  };
  const backendJobRuns = results.backend_job_runs;
  // `posts` is read twice: the remix-source sample, then the orphaned shell-post
  // probe. A test that only cares about the first passes a single result and
  // gets an empty shell probe appended, so shell-post cases are the only ones
  // that have to spell both out.
  const normalizePostsResults = (
    provided: QueryResult | QueryResult[] | undefined,
  ): QueryResult[] => {
    const emptyShellProbe: QueryResult = { error: null, data: [] };
    if (!provided) return [emptyShellProbe, emptyShellProbe];
    return Array.isArray(provided) ? provided : [provided, emptyShellProbe];
  };
  const tableResultsByName: Record<string, QueryResult | QueryResult[]> = {
    ai_usage_events: [
      { error: null, data: [] },
      { error: null, data: [] },
    ],
    provider_dependency_events: { error: null, data: [] },
    ...results,
    // The queue-age collector adds one targeted "oldest due row" read per
    // queue, after every sampled read. Appended here rather than spelled out in
    // each test because a healthy fixture means an empty queue, and a test that
    // forgot it would fail as QUEUE_AGE_UNREADABLE instead of on its own claim.
    generation_completion_jobs: withQueueAgeProbe(
      results.generation_completion_jobs,
      [{ error: null, data: [] }],
    ),
    generation_output_import_jobs: withQueueAgeProbe(results.generation_output_import_jobs, []),
    workflow_run_step_jobs: withQueueAgeProbe(results.workflow_run_step_jobs, []),
    template_run_jobs: withQueueAgeProbe(results.template_run_jobs, []),
    // post_media is read three times now: unresolved video renditions, then
    // unresolved previews, then the queue-age probe.
    post_media: withQueueAgeProbe(
      results.post_media,
      [{ error: null, data: [] }, { error: null, data: [] }],
    ),
    // Remix-source sample for the data-access probe, then the shell-post probe.
    // Empty by default: with no remixable posts the probe reports ok without
    // issuing its follow-up generations read, so tests that do not care about
    // it stay untouched.
    posts: normalizePostsResults(results.posts),
    ...(backendJobRuns && options.withHealthyRequiredRuns !== false
      ? {
          backend_job_runs: Array.isArray(backendJobRuns)
            ? backendJobRuns.map(withHealthyRequiredRuns)
            : withHealthyRequiredRuns(backendJobRuns),
        }
      : {}),
  };
  // A job with nothing in the lookback window is asked once more, without the
  // window, so a job introduced by the build under test is told apart from one
  // that stopped running. A fixture that does not care answers "it has run
  // before", which leaves the no-recent-run warning exactly as it was; a
  // fixture about a newly registered job spells out its own empty answers.
  if (tableResultsByName.backend_job_runs) {
    const provided = tableResultsByName.backend_job_runs;
    tableResultsByName.backend_job_runs = [
      ...(Array.isArray(provided) ? provided : [provided]),
      ...BACKEND_JOB_REGISTRY.map(() => ({ error: null, data: [{ id: 'ran-before' }] })),
    ];
  }

  const builders: Record<string, FakeQueryBuilder[]> = {};
  const from = vi.fn((table: string) => {
    const tableResults = Array.isArray(tableResultsByName[table])
      ? tableResultsByName[table] as QueryResult[]
      : [tableResultsByName[table] as QueryResult];
    const index = builders[table]?.length ?? 0;
    const result = tableResults[index];
    if (!result) throw new Error(`Unexpected table query: ${table}`);
    const builder = new FakeQueryBuilder(result);
    builders[table] = [...(builders[table] ?? []), builder];
    return builder;
  });

  // F7b's retention-lag probe is the collector's only RPC. A healthy fixture
  // answers with no retained rows, which reports `ok`; omitting it entirely
  // would surface as FEED_RETENTION_LAG "unmonitored" on every test.
  const rpc = vi.fn(async (fn: string) => {
    if (fn === 'get_feed_retention_lag') {
      return { data: results.__feedRetentionLag ?? [], error: null };
    }
    return { data: null, error: null };
  });

  return {
    client: { from, rpc },
    from,
    rpc,
    builders,
  };
}

const COMPLETE_BACKEND_ENVIRONMENT = {
  NODE_ENV: 'test',
  NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.co',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'anon-key',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-key',
  NEXT_PUBLIC_SITE_URL: 'https://magicbooklet.com',
  CRON_SECRET: 'cron-secret',
  OPS_READ_SECRET: 'ops-read-secret',
  IDENTITY_ADMISSION_SECRET: 'identity-admission-secret-at-least-32-characters',
  KIE_AI_API_KEY: 'kie-key',
  KIE_PROVIDER_WEBHOOK_SECRET: 'kie-provider-webhook-secret',
  KIE_WEBHOOK_HMAC_KEY: 'kie-webhook-key',
  NEXT_PUBLIC_RAZORPAY_KEY_ID: 'rzp_live_key',
  RAZORPAY_KEY_SECRET: 'rzp-secret',
  RAZORPAY_WEBHOOK_SECRET: 'rzp-webhook-secret',
  REVENUECAT_SECRET_API_KEY: 'revenuecat-key',
  REVENUECAT_WEBHOOK_AUTH_TOKEN: 'Bearer revenuecat-webhook-secret',
  REFERRAL_ATTRIBUTION_HASH_SECRET: 'referral-hash-secret',
  ACCOUNT_IDENTITY_FINGERPRINT_SECRET: 'account-identity-fingerprint-secret',
  APPLE_TEAM_ID: 'TEAM123456',
  IOS_BUNDLE_ID: 'com.magicbooklet.mobile',
  APPLE_SIGN_IN_KEY_ID: 'KEY1234567',
  APPLE_SIGN_IN_PRIVATE_KEY: 'apple-private-key',
  ANDROID_APP_SHA256_FINGERPRINTS: 'AA:BB',
} satisfies NodeJS.ProcessEnv;

/**
 * Every registered job succeeded two minutes before the 10:00 these tests check
 * at, so no job rule has anything to report and an issue list can be asserted
 * whole.
 */
function recentSuccessfulRunOfEveryJob(): QueryResult {
  return {
    error: null,
    data: BACKEND_JOB_REGISTRY.map((job) => ({
      job_name: job.name,
      status: 'succeeded',
      started_at: '2026-06-21T09:58:00.000Z',
      finished_at: '2026-06-21T09:58:01.000Z',
      duration_ms: 1000,
      skip_reason: null,
      error_message: null,
    })),
  };
}

describe('collectBackendHealth', () => {
  it('returns ok when scheduled jobs recently succeeded and no generations are stalled', async () => {
    const now = new Date('2026-06-21T10:00:00.000Z');
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          {
            job_name: 'backend-alert-delivery',
            status: 'succeeded',
            started_at: '2026-06-21T09:59:00.000Z',
            finished_at: '2026-06-21T09:59:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'feed-embeddings',
            status: 'succeeded',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:20.000Z',
            duration_ms: 20000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'feed-maintenance',
            status: 'succeeded',
            started_at: '2026-06-21T09:20:00.000Z',
            finished_at: '2026-06-21T09:20:03.000Z',
            duration_ms: 3000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'kie-account-balance',
            status: 'succeeded',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'media-preview-repair',
            status: 'succeeded',
            started_at: '2026-06-21T09:45:00.000Z',
            finished_at: '2026-06-21T09:45:02.000Z',
            duration_ms: 2000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'media-upload-reclaim',
            status: 'succeeded',
            started_at: '2026-06-21T09:46:00.000Z',
            finished_at: '2026-06-21T09:46:02.000Z',
            duration_ms: 2000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'showcase-media-revocations',
            status: 'succeeded',
            started_at: '2026-06-21T09:30:00.000Z',
            finished_at: '2026-06-21T09:30:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'mobile-push-receipts',
            status: 'succeeded',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'operational-data-retention',
            status: 'succeeded',
            started_at: '2026-06-21T00:50:00.000Z',
            finished_at: '2026-06-21T00:50:03.000Z',
            duration_ms: 3000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'recipe-copy-sweep',
            status: 'succeeded',
            started_at: '2026-06-21T06:50:00.000Z',
            finished_at: '2026-06-21T06:50:04.000Z',
            duration_ms: 4000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'search-dictionary',
            status: 'succeeded',
            started_at: '2026-06-21T09:00:00.000Z',
            finished_at: '2026-06-21T09:00:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'search-embeddings',
            status: 'skipped',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: 'no_posts_pending_search_embedding',
            error_message: null,
          },
          {
            job_name: 'post-view-counts',
            status: 'succeeded',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'generation-completions',
            status: 'succeeded',
            started_at: '2026-06-21T09:58:00.000Z',
            finished_at: '2026-06-21T09:58:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
        ],
      },
      generations: [
        {
          error: null,
          data: [
            { status: 'succeeded', created_at: '2026-06-21T09:50:00.000Z', cost: 8 },
            { status: 'failed', created_at: '2026-06-21T09:55:00.000Z', cost: 12 },
          ],
        },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

    expect(health.issues).toEqual([]);
    expect(health.status).toBe('ok');
    expect(health.environment).toEqual({
      status: 'ok',
      configuredRequirementCount: BACKEND_ENVIRONMENT_REQUIREMENTS.length,
      totalRequirementCount: BACKEND_ENVIRONMENT_REQUIREMENTS.length,
      missing: [],
      invalid: [],
    });
    expect(health.reclaimPolicy).toEqual({
      abandonedReclaimConfigured: false,
      minimumAppVersion: '0.1.7',
      abandonedReclaimEffective: false,
    });
    expect(health.catalog.activeModels).toBeGreaterThan(0);
    // Stored descriptors remain schema v2; schema v3 is the compact wire projection.
    expect(health.catalog.schemaVersion).toBe(2);
    expect(health.scheduler).toMatchObject({
      status: 'ok',
      route: '/api/cron/backend-jobs',
      schedule: '*/10 * * * *',
      cadenceMinutes: 10,
      dailyInvocations: 144,
      dailyInvocationBudget: 456,
      logicalDailyInvocations: 1327,
      coveredJobCount: 18,
      coveredJobs: expect.arrayContaining([
        expect.objectContaining({
          name: 'account-deletion-resweeps',
          cadenceMinutes: 10,
          dailyInvocations: 144,
        }),
        expect.objectContaining({
          name: 'backend-alert-delivery',
          cadenceMinutes: 30,
          dailyInvocations: 48,
        }),
        expect.objectContaining({
          name: 'feed-embeddings',
          cadenceMinutes: 10,
          dailyInvocations: 144,
        }),
        expect.objectContaining({
          name: 'feed-maintenance',
          cadenceMinutes: 60,
          dailyInvocations: 24,
        }),
        expect.objectContaining({
          name: 'generation-completions',
          cadenceMinutes: 10,
          dailyInvocations: 144,
        }),
        expect.objectContaining({
          name: 'media-preview-repair',
          cadenceMinutes: 10,
          dailyInvocations: 144,
        }),
        expect.objectContaining({
          name: 'showcase-media-revocations',
          cadenceMinutes: 60,
          dailyInvocations: 24,
        }),
        expect.objectContaining({
          name: 'mobile-push-receipts',
          cadenceMinutes: 10,
          dailyInvocations: 144,
        }),
        expect.objectContaining({
          name: 'referral-reward-reconciliation',
          cadenceMinutes: 60,
          dailyInvocations: 24,
        }),
      ]),
    });
    expect(health.jobs).toHaveLength(18);
    // Every six hours inside the shared tick: four logical runs a day, no cron entry.
    expect(health.jobs.find((job) => job.name === 'recipe-copy-sweep')).toMatchObject({
      status: 'ok',
      dailyInvocations: 4,
    });
    expect(health.jobs.find((job) => job.name === 'search-dictionary')).toMatchObject({
      status: 'ok',
      dailyInvocations: 24,
      expectedMaxAgeMinutes: 180,
    });
    expect(health.jobs.find((job) => job.name === 'kie-account-balance')).toMatchObject({
      status: 'ok',
      dailyInvocations: 24,
      expectedMaxAgeMinutes: 180,
    });
    expect(health.jobs.find((job) => job.name === 'feed-embeddings')).toMatchObject({
      status: 'ok',
      dailyInvocations: 144,
      expectedMaxAgeMinutes: 30,
    });
    expect(health.jobs.find((job) => job.name === 'media-upload-reclaim')).toMatchObject({
      status: 'ok',
      dailyInvocations: 1,
      expectedMaxAgeMinutes: 2880,
    });
    expect(health.jobs.find((job) => job.name === 'backend-alert-delivery')).toMatchObject({
      status: 'ok',
      dailyInvocations: 48,
      expectedMaxAgeMinutes: 120,
    });
    expect(health.jobs.find((job) => job.name === 'generation-completions')).toMatchObject({
      status: 'ok',
      dailyInvocations: 144,
      expectedMaxAgeMinutes: 30,
    });
    expect(health.jobs.find((job) => job.name === 'feed-maintenance')).toMatchObject({
      status: 'ok',
      dailyInvocations: 24,
      expectedMaxAgeMinutes: 120,
    });
    expect(health.jobs.find((job) => job.name === 'media-preview-repair')).toMatchObject({
      status: 'ok',
      dailyInvocations: 144,
      expectedMaxAgeMinutes: 20,
    });
    expect(health.jobs.find((job) => job.name === 'referral-reward-reconciliation')).toMatchObject({
      status: 'ok',
      dailyInvocations: 24,
      expectedMaxAgeMinutes: 120,
    });
    expect(health.generations).toMatchObject({
      status: 'ok',
      recentCounts: { succeeded: 1, failed: 1 },
      recentCreditCostTotal: 20,
      recentCreditCostByStatus: { succeeded: 8, failed: 12 },
      stalledActiveCreditCost: 0,
      stalledActiveCount: 0,
    });
    expect(db.from).toHaveBeenCalledWith('backend_job_runs');
    expect(db.from).toHaveBeenCalledWith('generations');
    expect(db.from).toHaveBeenCalledWith('generation_completion_jobs');
    expect(db.builders.backend_job_runs[0].gte).toHaveBeenCalledWith(
      'started_at',
      '2026-06-19T10:00:00.000Z',
    );
    expect(db.builders.generations[0].select).toHaveBeenCalledWith('status,created_at,cost', { count: 'exact' });
    // With its output import, if it has one: a finished render whose file is
    // still being retried inside its window is not a stalled generation.
    expect(db.builders.generations[1].select).toHaveBeenCalledWith(
      'created_at,cost,generation_output_import_jobs(status,provider_completed_at,created_at)',
    );
    expect(db.builders.generations[1].in).toHaveBeenCalledWith('status', ['pending', 'waiting', 'processing']);
    // With each one's row in the queue of starts, if it has one: waiting there is not a start that died.
    expect(db.builders.generations[2].select).toHaveBeenCalledWith('created_at,cost,generation_queued_submissions(queued_at)');
    expect(db.builders.generations[2].eq).toHaveBeenCalledWith('status', 'pending');
    expect(db.builders.generations[2].is).toHaveBeenCalledWith('prediction_id', null);
  });

  it('reports non-generation AI usage spend, refunds, and stale pending charges', async () => {
    const now = new Date('2026-06-21T10:00:00.000Z');
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          {
            job_name: 'backend-alert-delivery',
            status: 'skipped',
            started_at: '2026-06-21T09:59:00.000Z',
            finished_at: '2026-06-21T09:59:01.000Z',
            duration_ms: 1000,
            skip_reason: 'alert_delivery_not_configured',
            error_message: null,
          },
          {
            job_name: 'feed-maintenance',
            status: 'succeeded',
            started_at: '2026-06-21T09:20:00.000Z',
            finished_at: '2026-06-21T09:20:03.000Z',
            duration_ms: 3000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'media-preview-repair',
            status: 'succeeded',
            started_at: '2026-06-21T09:45:00.000Z',
            finished_at: '2026-06-21T09:45:02.000Z',
            duration_ms: 2000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'mobile-push-receipts',
            status: 'succeeded',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'operational-data-retention',
            status: 'succeeded',
            started_at: '2026-06-21T00:50:00.000Z',
            finished_at: '2026-06-21T00:50:03.000Z',
            duration_ms: 3000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'generation-completions',
            status: 'succeeded',
            started_at: '2026-06-21T09:58:00.000Z',
            finished_at: '2026-06-21T09:58:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
      ai_usage_events: [
        {
          error: null,
          data: [
            {
              feature: 'prompt_enhancement',
              status: 'succeeded',
              medium: 'image',
              cost: 2,
              created_at: '2026-06-21T09:55:00.000Z',
            },
            {
              feature: 'workflow_assistant',
              status: 'refunded',
              medium: 'video',
              cost: '5',
              created_at: '2026-06-21T09:50:00.000Z',
            },
            {
              feature: 'workflow_blueprint',
              status: 'pending',
              medium: 'video',
              cost: 8,
              created_at: '2026-06-21T09:20:00.000Z',
            },
          ],
        },
        {
          error: null,
          data: [
            {
              feature: 'workflow_blueprint',
              status: 'pending',
              medium: 'video',
              cost: 8,
              created_at: '2026-06-21T09:20:00.000Z',
            },
          ],
        },
      ],
    });

    const health = await collectBackendHealth(db.client as never, now);

    expect(health.status).toBe('degraded');
    expect(health.aiUsage).toMatchObject({
      status: 'degraded',
      recentCounts: { succeeded: 1, refunded: 1, pending: 1 },
      recentCreditCostTotal: 15,
      recentCreditCostByStatus: { succeeded: 2, refunded: 5, pending: 8 },
      recentCreditCostByFeature: {
        prompt_enhancement: 2,
        workflow_assistant: 5,
        workflow_blueprint: 8,
      },
      refundedCount: 1,
      refundedCreditCost: 5,
      stalePendingCount: 1,
      stalePendingCreditCost: 8,
      oldestStalePendingCreatedAt: '2026-06-21T09:20:00.000Z',
    });
    expect(health.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'AI_USAGE_STALE_PENDING',
        severity: 'degraded',
      }),
    ]));
    expect(db.from).toHaveBeenCalledWith('ai_usage_events');
    expect(db.builders.ai_usage_events[0].select).toHaveBeenCalledWith('feature,status,medium,cost,created_at', { count: 'exact' });
    expect(db.builders.ai_usage_events[0].gte).toHaveBeenCalledWith(
      'created_at',
      '2026-06-21T09:00:00.000Z',
    );
    expect(db.builders.ai_usage_events[1].eq).toHaveBeenCalledWith('status', 'pending');
    expect(db.builders.ai_usage_events[1].lt).toHaveBeenCalledWith(
      'created_at',
      '2026-06-21T09:25:00.000Z',
    );
  });

  // A charge pending ten minutes is refunded by the generation-completions run
  // (stale-ai-usage-refunds.ts). At 15 minutes health called such a charge stale while its refund
  // was still minutes away, and backend health gates the production release, so a release promoted
  // in that gap was refused for a charge about to clear by itself. Health speaks of one only once
  // the refund has had two runs at it: a charge made just after a tick is old enough at the tick
  // after next, the run reaches the refund within its output-import deadline, and one run may fail.
  it('calls an AI charge stale only once the automatic refund has had two runs at it', () => {
    const completions = BACKEND_JOB_REGISTRY.find((job) => job.name === 'generation-completions');
    expect(completions?.cadenceMinutes).toBeGreaterThan(0);
    const cadenceMs = (completions?.cadenceMinutes ?? Number.POSITIVE_INFINITY) * 60_000;
    const refundedByMs = AI_USAGE_PENDING_REFUND_AFTER_MINUTES * 60_000
      + 2 * cadenceMs
      + GENERATION_COMPLETIONS_RUN_DEADLINES_MS.outputImports;
    expect(AI_USAGE_STALE_PENDING_AFTER_MINUTES * 60_000).toBeGreaterThanOrEqual(refundedByMs);
  });

  it('summarizes durable provider dependency failures and slow calls for ops alerts', async () => {
    const now = new Date('2026-06-21T10:00:00.000Z');
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          {
            job_name: 'backend-alert-delivery',
            status: 'skipped',
            started_at: '2026-06-21T09:59:00.000Z',
            finished_at: '2026-06-21T09:59:01.000Z',
            duration_ms: 1000,
            skip_reason: 'alert_delivery_not_configured',
            error_message: null,
          },
          {
            job_name: 'media-preview-repair',
            status: 'succeeded',
            started_at: '2026-06-21T09:45:00.000Z',
            finished_at: '2026-06-21T09:45:02.000Z',
            duration_ms: 2000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'mobile-push-receipts',
            status: 'succeeded',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'operational-data-retention',
            status: 'succeeded',
            started_at: '2026-06-21T00:50:00.000Z',
            finished_at: '2026-06-21T00:50:03.000Z',
            duration_ms: 3000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'generation-completions',
            status: 'succeeded',
            started_at: '2026-06-21T09:58:00.000Z',
            finished_at: '2026-06-21T09:58:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
      provider_dependency_events: {
        error: null,
        data: [
          {
            service_name: 'KIE task status',
            outcome: 'http_error',
            duration_ms: 2400,
            timeout_ms: 10_000,
            status: 502,
            created_at: '2026-06-21T09:55:00.000Z',
          },
          {
            service_name: 'KIE task status',
            outcome: 'timeout',
            duration_ms: 10_000,
            timeout_ms: 10_000,
            status: null,
            created_at: '2026-06-21T09:50:00.000Z',
          },
          {
            service_name: 'Razorpay order API',
            outcome: 'network_error',
            duration_ms: 700,
            timeout_ms: 5000,
            status: null,
            created_at: '2026-06-21T09:45:00.000Z',
          },
          {
            service_name: 'KIE media download',
            outcome: 'success',
            duration_ms: 18_000,
            timeout_ms: 60_000,
            status: 200,
            created_at: '2026-06-21T09:40:00.000Z',
          },
        ],
      },
    });

    const health = await collectBackendHealth(db.client as never, now);

    expect(health.status).toBe('warning');
    expect(health.providerDependencies).toMatchObject({
      status: 'warning',
      recentWindowMinutes: 60,
      slowAfterMs: 15_000,
      recentEventCount: 4,
      failedEventCount: 3,
      timeoutCount: 1,
      networkErrorCount: 1,
      slowCount: 1,
      averageDurationMs: 7775,
      maxDurationMs: 18_000,
      countsByOutcome: {
        http_error: 1,
        timeout: 1,
        network_error: 1,
        success: 1,
      },
      countsByService: {
        'KIE task status': 2,
        'Razorpay order API': 1,
        'KIE media download': 1,
      },
      failedByService: {
        'KIE task status': 2,
        'Razorpay order API': 1,
      },
      slowByService: {
        'KIE media download': 1,
      },
      oldestRecentEventAt: '2026-06-21T09:40:00.000Z',
    });
    expect(health.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'PROVIDER_DEPENDENCY_FAILURES',
        severity: 'warning',
      }),
      expect.objectContaining({
        code: 'PROVIDER_DEPENDENCY_SLOW_CALLS',
        severity: 'warning',
      }),
    ]));
    expect(db.from).toHaveBeenCalledWith('provider_dependency_events');
    expect(db.builders.provider_dependency_events[0].select).toHaveBeenCalledWith(
      'service_name,outcome,duration_ms,timeout_ms,status,created_at,model_id,error_name',
      { count: 'exact' },
    );
    expect(db.builders.provider_dependency_events[0].gte).toHaveBeenCalledWith(
      'created_at',
      '2026-06-21T09:00:00.000Z',
    );
  });

  it('degrades when payment webhook processing failures were durably recorded', async () => {
    const now = new Date('2026-06-21T10:00:00.000Z');
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          {
            job_name: 'backend-alert-delivery',
            status: 'skipped',
            started_at: '2026-06-21T09:59:00.000Z',
            finished_at: '2026-06-21T09:59:01.000Z',
            duration_ms: 1000,
            skip_reason: 'alert_delivery_not_configured',
            error_message: null,
          },
          {
            job_name: 'media-preview-repair',
            status: 'succeeded',
            started_at: '2026-06-21T09:45:00.000Z',
            finished_at: '2026-06-21T09:45:02.000Z',
            duration_ms: 2000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'mobile-push-receipts',
            status: 'succeeded',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'operational-data-retention',
            status: 'succeeded',
            started_at: '2026-06-21T00:50:00.000Z',
            finished_at: '2026-06-21T00:50:03.000Z',
            duration_ms: 3000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'generation-completions',
            status: 'succeeded',
            started_at: '2026-06-21T09:58:00.000Z',
            finished_at: '2026-06-21T09:58:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
      provider_dependency_events: {
        error: null,
        data: [
          {
            service_name: 'razorpay-webhook-processing',
            outcome: 'http_error',
            duration_ms: 0,
            timeout_ms: 0,
            status: 500,
            created_at: '2026-06-21T09:55:00.000Z',
          },
          {
            service_name: 'revenuecat-webhook-processing',
            outcome: 'http_error',
            duration_ms: 0,
            timeout_ms: 0,
            status: 503,
            created_at: '2026-06-21T09:56:00.000Z',
          },
        ],
      },
    });

    const health = await collectBackendHealth(db.client as never, now);

    // A single event is a paid transaction whose settlement did not complete,
    // so this degrades even below the generic failure-spike threshold.
    expect(health.status).toBe('degraded');
    expect(health.providerDependencies).toMatchObject({
      status: 'degraded',
      failedEventCount: 2,
      paymentWebhookProcessingFailureCount: 2,
      countsByService: {
        'razorpay-webhook-processing': 1,
        'revenuecat-webhook-processing': 1,
      },
    });
    expect(health.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'PAYMENT_WEBHOOK_PROCESSING_FAILURE',
        severity: 'degraded',
        message: expect.stringContaining('2 payment webhook processing failure(s)'),
      }),
    ]));
  });

  it('does not raise the payment webhook issue for non-payment provider failures', async () => {
    const now = new Date('2026-06-21T10:00:00.000Z');
    const db = createClient({
      backend_job_runs: { error: null, data: [] },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
      provider_dependency_events: {
        error: null,
        data: [
          {
            service_name: 'KIE task status',
            outcome: 'http_error',
            duration_ms: 2400,
            timeout_ms: 10_000,
            status: 502,
            created_at: '2026-06-21T09:55:00.000Z',
          },
        ],
      },
    });

    const health = await collectBackendHealth(db.client as never, now);

    expect(health.providerDependencies.paymentWebhookProcessingFailureCount).toBe(0);
    expect(health.issues).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'PAYMENT_WEBHOOK_PROCESSING_FAILURE' }),
    ]));
  });

  /**
   * The prompt enhancer asks Kie twice when the first ask is slow (after 12 s) and takes whichever
   * answers first; the ask it lets go is recorded as a `timeout` named `AbandonedSlowRequest`. Its
   * ordinary answers take 10 to 20 s of a budget of up to 45 s. Counted like any other provider
   * call, one creator's Enhance on a slow minute turned health to "warning" for an hour, and this
   * health gates the production release: on 2026-12-14 a release failed with the first three rows
   * below in its hour, and the other four were recorded minutes after it.
   */
  describe('the prompt enhancer, which hedges and answers slowly by nature', () => {
    const now = new Date('2026-06-21T10:00:00.000Z');
    const enhancerRow = (row: Record<string, unknown>) => ({
      service_name: 'KIE prompt enhancer',
      timeout_ms: 45_000,
      status: null,
      created_at: '2026-06-21T09:50:00.000Z',
      ...row,
    });
    const letGo = (durationMs: number) => enhancerRow({ outcome: 'timeout', duration_ms: durationMs, error_name: 'AbandonedSlowRequest' });
    const answered = (durationMs: number) => enhancerRow({ outcome: 'success', duration_ms: durationMs, status: 200 });

    async function providerHealth(rows: Array<Record<string, unknown>>) {
      const db = createClient({
        backend_job_runs: { error: null, data: [] },
        generations: [
          { error: null, data: [] },
          { error: null, data: [] },
          { error: null, data: [] },
        ],
        provider_dependency_events: { error: null, data: rows },
      });
      const health = await collectBackendHealth(db.client as never, now);
      const codes = health.issues.map((issue) => issue.code).filter((code) => code.startsWith('PROVIDER_DEPENDENCY'));
      return { dependencies: health.providerDependencies, codes, db };
    }

    it('is healthy on the rows recorded around the release that failed on 2026-12-14', async () => {
      const { dependencies, codes } = await providerHealth([
        letGo(19_100), letGo(24_500), answered(16_300), letGo(18_400), letGo(17_000), letGo(17_700), answered(15_500),
      ]);

      expect(codes).toEqual([]);
      expect(dependencies).toMatchObject({
        status: 'ok',
        recentEventCount: 7,
        failedEventCount: 0,
        timeoutCount: 0,
        slowCount: 0,
        countsByOutcome: { let_go_by_caller: 5, success: 2 },
      });
    });

    it('still counts an Enhance that ran out its whole budget as a failure and a timeout', async () => {
      const { dependencies, codes } = await providerHealth([
        enhancerRow({ outcome: 'timeout', duration_ms: 45_000, error_name: 'TimeoutError' }),
      ]);

      expect(dependencies).toMatchObject({ status: 'warning', failedEventCount: 1, timeoutCount: 1 });
      expect(codes).toContain('PROVIDER_DEPENDENCY_FAILURES');
    });

    it('counts an answer as slow from 30 s, not from 15', async () => {
      expect((await providerHealth([answered(29_900)])).dependencies).toMatchObject({ status: 'ok', slowCount: 0 });

      const slow = await providerHealth([answered(30_000)]);
      expect(slow.dependencies).toMatchObject({ status: 'warning', slowCount: 1, slowByService: { 'KIE prompt enhancer': 1 } });
      expect(slow.codes).toEqual(['PROVIDER_DEPENDENCY_SLOW_CALLS']);
    });

    it('counts an ask let go only after 30 s as the hang it was', async () => {
      const { dependencies } = await providerHealth([letGo(31_000)]);

      expect(dependencies).toMatchObject({ status: 'warning', failedEventCount: 1, timeoutCount: 1, slowCount: 1 });
    });

    it('leaves every other provider on the 15 s line, for answers and for asks let go', async () => {
      const others = await providerHealth([
        { service_name: 'KIE media download', outcome: 'success', duration_ms: 16_000, timeout_ms: 60_000, status: 200, created_at: '2026-06-21T09:40:00.000Z' },
        { service_name: 'KIE task status', outcome: 'timeout', duration_ms: 16_000, timeout_ms: 30_000, status: null, error_name: 'AbandonedSlowRequest', created_at: '2026-06-21T09:41:00.000Z' },
      ]);

      expect(others.dependencies).toMatchObject({ status: 'warning', failedEventCount: 1, timeoutCount: 1, slowCount: 2 });
      expect(others.dependencies.slowAfterMs).toBe(15_000);
    });

    it('leaves an Advanced Enhance\'s model out of the failures and slow calls, under names of its own', async () => {
      const advanced = (row: Record<string, unknown>) => enhancerRow({ service_name: 'KIE prompt enhancer advanced', timeout_ms: 115_000, ...row });
      const { dependencies, codes } = await providerHealth([
        advanced({ outcome: 'success', duration_ms: 92_000, status: 200 }),
        advanced({ outcome: 'timeout', duration_ms: 115_000, error_name: 'TimeoutError' }),
        advanced({ outcome: 'http_error', duration_ms: 4_000, status: 500 }),
        answered(14_000),
      ]);

      expect(codes).toEqual([]);
      expect(dependencies).toMatchObject({
        status: 'ok',
        recentEventCount: 4,
        failedEventCount: 0,
        timeoutCount: 0,
        slowCount: 0,
        countsByOutcome: { advanced_enhance_answered: 1, advanced_enhance_fell_back: 2, success: 1 },
      });
    });

    it('reads the name each row was recorded under', async () => {
      const { db } = await providerHealth([]);

      expect(db.builders.provider_dependency_events[0].select).toHaveBeenCalledWith(
        'service_name,outcome,duration_ms,timeout_ms,status,created_at,model_id,error_name',
        { count: 'exact' },
      );
    });

    it('is the service name the enhancer records its calls under', async () => {
      const { readFileSync } = await import('node:fs');
      const { PROMPT_ENHANCER_PROVIDER_SERVICE } = await import('@/lib/provider-dependency-rules');
      const enhancer = readFileSync('src/lib/prompt-enhancer.ts', 'utf8');

      // The enhancer's fetch is handed the constant itself, so a rename moves both, and the
      // name is written out nowhere else in the file to drift from it.
      expect(enhancer).toMatch(/fetch,\s+PROMPT_ENHANCER_PROVIDER_SERVICE,\s+\{ cancelSignal \}/);
      expect(enhancer).not.toContain(`'${PROMPT_ENHANCER_PROVIDER_SERVICE}'`);
      expect(readFileSync('src/lib/provider-fetch.ts', 'utf8')).toContain('name: ABANDONED_SLOW_REQUEST');
    });

    it('records a call as slow from the age health counts it as slow', async () => {
      const { readFileSync } = await import('node:fs');
      const { PROVIDER_SLOW_FETCH_WARNING_MS } = await import('@/lib/provider-fetch');
      const { PROMPT_ENHANCER_PROVIDER_SERVICE, PROVIDER_SLOW_CALL_AFTER_MS, providerSlowAfterMs } = await import(
        '@/lib/provider-dependency-rules'
      );

      // The let-go rule matches a row only under its service's slow line. Were another service
      // recorded from an earlier age than it is counted from, its let-go rows would slip through.
      expect(PROVIDER_SLOW_FETCH_WARNING_MS).toBe(PROVIDER_SLOW_CALL_AFTER_MS);
      expect(providerSlowAfterMs('KIE task status')).toBe(PROVIDER_SLOW_CALL_AFTER_MS);
      expect(providerSlowAfterMs(PROMPT_ENHANCER_PROVIDER_SERVICE)).toBe(30_000);
      expect(readFileSync('src/lib/backend-health.ts', 'utf8')).toContain(
        'const PROVIDER_DEPENDENCY_SLOW_AFTER_MS = PROVIDER_SLOW_CALL_AFTER_MS;',
      );
    });
  });

  it('warns when a scheduled job has no recent run records', async () => {
    const db = createClient({
      backend_job_runs: { error: null, data: [] },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(
      db.client as never,
      new Date('2026-06-21T10:00:00.000Z'),
      COMPLETE_BACKEND_ENVIRONMENT,
    );

    expect(health.status).toBe('warning');
    expect(health.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'JOB_NO_RECENT_RUN',
        severity: 'warning',
        message: 'media-upload-reclaim has no recorded run in the last 48 hours.',
      }),
    ]));
  });

  it('waits out the first run of a job this database has never run', async () => {
    // The release that introduces a job stages its build against the database
    // the job has yet to run in: its cron fires only once that build is live.
    // Reported as a missing run, it would hold the release gate, which
    // promotes only on a strictly ok status, and nothing could ever clear it.
    const db = createClient(
      {
        backend_job_runs: [
          { error: null, data: [] },
          ...BACKEND_JOB_REGISTRY.map(() => ({ error: null, data: [] })),
        ],
        generations: [
          { error: null, data: [] },
          { error: null, data: [] },
          { error: null, data: [] },
        ],
      },
      { withHealthyRequiredRuns: false },
    );

    const health = await collectBackendHealth(
      db.client as never,
      new Date('2026-06-21T10:00:00.000Z'),
      COMPLETE_BACKEND_ENVIRONMENT,
    );

    expect(health.issues.filter((issue) => issue.code === 'JOB_NO_RECENT_RUN')).toEqual([]);
    expect(health.status).toBe('ok');
    expect(health.jobs.find((job) => job.name === 'media-upload-reclaim')?.awaitingFirstRun).toBe(true);
  });

  it('paginates registered job runs so daily successes are not crowded out', async () => {
    const now = new Date('2026-06-21T10:00:00.000Z');
    const highFrequencyRuns = Array.from({ length: 1_000 }, (_, index) => ({
      id: `frequent-${String(1_000 - index).padStart(4, '0')}`,
      job_name: 'generation-completions',
      status: 'succeeded',
      started_at: '2026-06-21T09:59:00.000Z',
      finished_at: '2026-06-21T09:59:01.000Z',
      duration_ms: 1000,
      skip_reason: null,
      error_message: null,
    }));
    const dailyAndRemainingRuns = BACKEND_JOB_REGISTRY.map((job, index) => ({
      id: `registered-${String(index).padStart(2, '0')}`,
      job_name: job.name,
      status: 'succeeded',
      started_at: '2026-06-21T09:58:00.000Z',
      finished_at: '2026-06-21T09:58:01.000Z',
      duration_ms: 1000,
      skip_reason: null,
      error_message: null,
    }));
    const db = createClient({
      backend_job_runs: [
        { error: null, data: highFrequencyRuns },
        { error: null, data: dailyAndRemainingRuns },
      ],
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    }, { withHealthyRequiredRuns: false });

    const health = await collectBackendHealth(
      db.client as never,
      now,
      COMPLETE_BACKEND_ENVIRONMENT,
    );

    expect(health.issues.filter((issue) => issue.code === 'JOB_NO_RECENT_RUN')).toEqual([]);
    expect(health.jobs.find((job) => job.name === 'media-upload-reclaim')).toMatchObject({
      status: 'ok',
      latestRun: { startedAt: '2026-06-21T09:58:00.000Z' },
    });
    expect(health.jobs.find((job) => job.name === 'generation-model-verification')).toMatchObject({
      status: 'ok',
      latestRun: { startedAt: '2026-06-21T09:58:00.000Z' },
    });

    expect(db.builders.backend_job_runs).toHaveLength(2);
    expect(db.builders.backend_job_runs[0].select).toHaveBeenCalledWith(
      'id,job_name,status,started_at,finished_at,duration_ms,skip_reason,error_message,metadata',
    );
    expect(db.builders.backend_job_runs[0].in).toHaveBeenCalledWith(
      'job_name',
      BACKEND_JOB_REGISTRY.map((job) => job.name),
    );
    expect(db.builders.backend_job_runs[0].gte).toHaveBeenCalledWith(
      'started_at',
      '2026-06-19T10:00:00.000Z',
    );
    expect(db.builders.backend_job_runs[0].order.mock.calls).toEqual([
      ['started_at', { ascending: false }],
      ['id', { ascending: false }],
    ]);
    expect(db.builders.backend_job_runs[0].range).toHaveBeenCalledWith(0, 999);
    expect(db.builders.backend_job_runs[1].order.mock.calls).toEqual([
      ['started_at', { ascending: false }],
      ['id', { ascending: false }],
    ]);
    expect(db.builders.backend_job_runs[1].range).toHaveBeenCalledWith(1_000, 1_999);
  });

  it('propagates a failure from a later job-run page', async () => {
    const firstPage = Array.from({ length: 1_000 }, (_, index) => ({
      id: `run-${index}`,
      job_name: 'generation-completions',
      status: 'succeeded',
      started_at: '2026-06-21T09:59:00.000Z',
      finished_at: '2026-06-21T09:59:01.000Z',
      duration_ms: 1000,
      skip_reason: null,
      error_message: null,
    }));
    const db = createClient({
      backend_job_runs: [
        { error: null, data: firstPage },
        { error: new Error('job-run page two unavailable'), data: null },
      ],
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    }, { withHealthyRequiredRuns: false });

    await expect(collectBackendHealth(db.client as never)).rejects.toThrow(
      'job-run page two unavailable',
    );

    expect(db.builders.backend_job_runs).toHaveLength(2);
    expect(db.builders.backend_job_runs[1].range).toHaveBeenCalledWith(1_000, 1_999);
  });

  it('treats recent no-work skipped cron runs as healthy liveness', async () => {
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          {
            job_name: 'backend-alert-delivery',
            status: 'skipped',
            started_at: '2026-06-21T09:59:00.000Z',
            finished_at: '2026-06-21T09:59:01.000Z',
            duration_ms: 1000,
            skip_reason: 'alert_delivery_not_configured',
            error_message: null,
          },
          {
            job_name: 'feed-embeddings',
            status: 'skipped',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: 'no_posts_pending_embedding',
            error_message: null,
          },
          {
            job_name: 'feed-maintenance',
            status: 'succeeded',
            started_at: '2026-06-21T09:20:00.000Z',
            finished_at: '2026-06-21T09:20:03.000Z',
            duration_ms: 3000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'kie-account-balance',
            status: 'skipped',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: 'kie_api_key_not_configured',
            error_message: null,
          },
          {
            job_name: 'media-preview-repair',
            status: 'skipped',
            started_at: '2026-06-21T09:55:00.000Z',
            finished_at: '2026-06-21T09:55:01.000Z',
            duration_ms: 1000,
            skip_reason: 'no_repairable_media',
            error_message: null,
          },
          {
            job_name: 'media-upload-reclaim',
            status: 'skipped',
            started_at: '2026-06-21T09:56:00.000Z',
            finished_at: '2026-06-21T09:56:01.000Z',
            duration_ms: 1000,
            skip_reason: 'no_reclaimable_media_uploads',
            error_message: null,
          },
          {
            job_name: 'showcase-media-revocations',
            status: 'skipped',
            started_at: '2026-06-21T09:30:00.000Z',
            finished_at: '2026-06-21T09:30:01.000Z',
            duration_ms: 1000,
            skip_reason: 'no_pending_showcase_media_revocations',
            error_message: null,
          },
          {
            job_name: 'mobile-push-receipts',
            status: 'skipped',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: 'no_pending_receipts',
            error_message: null,
          },
          {
            job_name: 'operational-data-retention',
            status: 'skipped',
            started_at: '2026-06-21T00:50:00.000Z',
            finished_at: '2026-06-21T00:50:01.000Z',
            duration_ms: 1000,
            skip_reason: 'no_prunable_operational_data',
            error_message: null,
          },
          {
            job_name: 'recipe-copy-sweep',
            status: 'skipped',
            started_at: '2026-06-21T06:50:00.000Z',
            finished_at: '2026-06-21T06:50:01.000Z',
            duration_ms: 1000,
            skip_reason: 'no_recipe_file_sweep_work',
            error_message: null,
          },
          {
            job_name: 'search-dictionary',
            status: 'succeeded',
            started_at: '2026-06-21T09:00:00.000Z',
            finished_at: '2026-06-21T09:00:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'search-embeddings',
            status: 'skipped',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: 'no_posts_pending_search_embedding',
            error_message: null,
          },
          {
            job_name: 'post-view-counts',
            status: 'succeeded',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'generation-completions',
            status: 'skipped',
            started_at: '2026-06-21T09:58:00.000Z',
            finished_at: '2026-06-21T09:58:01.000Z',
            duration_ms: 1000,
            skip_reason: 'no_due_jobs',
            error_message: null,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(
      db.client as never,
      new Date('2026-06-21T10:00:00.000Z'),
      COMPLETE_BACKEND_ENVIRONMENT,
    );

    expect(health.issues).toEqual([]);
    expect(health.status).toBe('ok');
    expect(health.jobs).toEqual(expect.arrayContaining([
      expect.objectContaining({
        name: 'backend-alert-delivery',
        status: 'ok',
        route: '/api/cron/backend-alert-delivery',
        schedule: '*/30 * * * *',
        cadenceMinutes: 30,
        dailyInvocations: 48,
        maxMissedRunsBeforeDegraded: 4,
        lastHealthyAt: '2026-06-21T09:59:00.000Z',
        lastSuccessAt: null,
        recentSkips: 1,
      }),
      expect.objectContaining({
        name: 'media-preview-repair',
        status: 'ok',
        route: '/api/cron/media-preview-repair',
        schedule: '*/10 * * * *',
        cadenceMinutes: 10,
        dailyInvocations: 144,
        maxMissedRunsBeforeDegraded: 2,
        lastHealthyAt: '2026-06-21T09:55:00.000Z',
        lastSuccessAt: null,
        recentSkips: 1,
      }),
      expect.objectContaining({
        name: 'mobile-push-receipts',
        status: 'ok',
        route: '/api/cron/mobile-push-receipts',
        schedule: '*/10 * * * *',
        cadenceMinutes: 10,
        dailyInvocations: 144,
        maxMissedRunsBeforeDegraded: 4,
        lastHealthyAt: '2026-06-21T09:50:00.000Z',
        lastSuccessAt: null,
        recentSkips: 1,
      }),
      expect.objectContaining({
        name: 'generation-completions',
        status: 'ok',
        route: '/api/cron/generation-completions',
        schedule: '*/10 * * * *',
        cadenceMinutes: 10,
        dailyInvocations: 144,
        maxMissedRunsBeforeDegraded: 3,
        lastHealthyAt: '2026-06-21T09:58:00.000Z',
        lastSuccessAt: null,
        recentSkips: 1,
      }),
    ]));
    expect(health.issues).not.toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'JOB_NO_RECENT_SUCCESS' }),
      expect.objectContaining({ code: 'JOB_STALE_SUCCESS' }),
    ]));
  });

  it('degrades when the mobile receipt job has no healthy liveness within its expected window', async () => {
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          {
            job_name: 'media-preview-repair',
            status: 'succeeded',
            started_at: '2026-06-21T09:45:00.000Z',
            finished_at: '2026-06-21T09:45:02.000Z',
            duration_ms: 2000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'mobile-push-receipts',
            status: 'skipped',
            started_at: '2026-06-21T08:45:00.000Z',
            finished_at: '2026-06-21T08:45:01.000Z',
            duration_ms: 1000,
            skip_reason: 'no_pending_receipts',
            error_message: null,
          },
          {
            job_name: 'generation-completions',
            status: 'succeeded',
            started_at: '2026-06-21T09:58:00.000Z',
            finished_at: '2026-06-21T09:58:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    expect(health.status).toBe('degraded');
    expect(health.jobs.find((job) => job.name === 'mobile-push-receipts')).toMatchObject({
      status: 'degraded',
      expectedMaxAgeMinutes: 40,
      latestRun: expect.objectContaining({
        skipReason: 'no_pending_receipts',
      }),
    });
    expect(health.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'JOB_STALE_SUCCESS',
        severity: 'degraded',
        message: expect.stringContaining('mobile-push-receipts'),
      }),
    ]));
  });

  // A publish wakes the media repair sweep early (review of #1106). Such a run
  // does the work, but it says nothing about whether the schedule still fires:
  // with the cron stopped, steady publishes must not keep the job looking fresh.
  it('leaves a publish-woken run out when it asks whether the media repair schedule still fires', async () => {
    const run = (overrides: Record<string, unknown>) => ({
      job_name: 'media-preview-repair',
      status: 'succeeded',
      finished_at: null,
      duration_ms: 2000,
      skip_reason: null,
      error_message: null,
      ...overrides,
    });
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          run({ started_at: '2026-06-21T09:55:00.000Z', metadata: { triggerRoute: 'creation-publish' } }),
          run({ started_at: '2026-06-21T09:20:00.000Z', metadata: {} }),
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    expect(health.jobs.find((job) => job.name === 'media-preview-repair')).toMatchObject({
      status: 'degraded',
      lastHealthyAt: '2026-06-21T09:20:00.000Z',
    });
    expect(health.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'JOB_STALE_SUCCESS', message: expect.stringContaining('media-preview-repair') }),
    ]));
  });

  // The cron's own tick that finds a woken run holding the lock is recorded as
  // skipped, already running: it proves the schedule fired, so it counts, or a
  // run of busy publishes would degrade health and hold releases (re-review of
  // #1106). It counts only inside the lock's lifetime after a wake began: a
  // lock held longer than that is no wake's.
  it.each([
    ['counts', '2026-06-21T09:48:00.000Z', 'ok', '2026-06-21T09:50:00.000Z'],
    ['does not count', '2026-06-21T09:30:00.000Z', 'degraded', '2026-06-21T09:25:00.000Z'],
  ])('%s a scheduled tick the lock turned away while a wake (begun %s) ran', async (_label, wokenAt, status, lastHealthyAt) => {
    const run = (overrides: Record<string, unknown>) => ({
      job_name: 'media-preview-repair',
      status: 'succeeded',
      finished_at: null,
      duration_ms: 2000,
      skip_reason: null,
      error_message: null,
      metadata: {},
      ...overrides,
    });
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          run({ started_at: '2026-06-21T09:50:00.000Z', status: 'skipped', skip_reason: 'already_running' }),
          run({ started_at: wokenAt, metadata: { triggerRoute: 'creation-publish' } }),
          run({ started_at: '2026-06-21T09:25:00.000Z' }),
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    expect(health.jobs.find((job) => job.name === 'media-preview-repair')).toMatchObject({ status, lastHealthyAt });
  });

  it('keeps a recovered job at ok while still reporting its failure count', async () => {
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          {
            job_name: 'media-preview-repair',
            status: 'succeeded',
            started_at: '2026-06-21T09:45:00.000Z',
            finished_at: '2026-06-21T09:45:02.000Z',
            duration_ms: 2000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'mobile-push-receipts',
            status: 'succeeded',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'operational-data-retention',
            status: 'succeeded',
            started_at: '2026-06-21T00:50:00.000Z',
            finished_at: '2026-06-21T00:50:03.000Z',
            duration_ms: 3000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'generation-completions',
            status: 'succeeded',
            started_at: '2026-06-21T09:58:00.000Z',
            finished_at: '2026-06-21T09:58:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'generation-completions',
            status: 'failed',
            started_at: '2026-06-21T09:40:00.000Z',
            finished_at: '2026-06-21T09:40:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: 'provider timeout',
          },
          {
            job_name: 'generation-completions',
            status: 'failed',
            started_at: '2026-06-21T09:30:00.000Z',
            finished_at: '2026-06-21T09:30:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: 'provider timeout',
          },
          {
            job_name: 'generation-completions',
            status: 'failed',
            started_at: '2026-06-21T09:20:00.000Z',
            finished_at: '2026-06-21T09:20:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: 'provider timeout',
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    // A success newer than every failure means the flap is over. Warning here
    // would hold the strictly-ok release gate for the whole 48h lookback —
    // exactly what stranded releases after the 2026-09-01 deletion retries.
    // (Overall status still reflects registry jobs this fixture leaves
    // unseeded, so the job-level status carries the assertion.)
    expect(health.jobs.find((job) => job.name === 'generation-completions')).toMatchObject({
      status: 'ok',
      recentFailures: 3,
      latestRun: expect.objectContaining({
        status: 'succeeded',
      }),
    });
    expect(health.issues.some((issue) => issue.code === 'JOB_RECENT_FAILURES')).toBe(false);
  });

  it('still warns when repeated failures have no healthy run after them', async () => {
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          {
            job_name: 'media-preview-repair',
            status: 'succeeded',
            started_at: '2026-06-21T09:45:00.000Z',
            finished_at: '2026-06-21T09:45:02.000Z',
            duration_ms: 2000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'mobile-push-receipts',
            status: 'succeeded',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'operational-data-retention',
            status: 'succeeded',
            started_at: '2026-06-21T00:50:00.000Z',
            finished_at: '2026-06-21T00:50:03.000Z',
            duration_ms: 3000,
            skip_reason: null,
            error_message: null,
          },
          // Newest run is an unexpected skip, so the job avoids the
          // latest-run-failed branch while its failure streak is still the
          // most recent real outcome: not recovered, so the warning stands.
          {
            job_name: 'generation-completions',
            status: 'skipped',
            started_at: '2026-06-21T09:58:00.000Z',
            finished_at: '2026-06-21T09:58:01.000Z',
            duration_ms: 1000,
            skip_reason: 'lock_contention',
            error_message: null,
          },
          {
            job_name: 'generation-completions',
            status: 'failed',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: 'provider timeout',
          },
          {
            job_name: 'generation-completions',
            status: 'failed',
            started_at: '2026-06-21T09:45:00.000Z',
            finished_at: '2026-06-21T09:45:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: 'provider timeout',
          },
          {
            job_name: 'generation-completions',
            status: 'failed',
            started_at: '2026-06-21T09:40:00.000Z',
            finished_at: '2026-06-21T09:40:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: 'provider timeout',
          },
          {
            job_name: 'generation-completions',
            status: 'succeeded',
            started_at: '2026-06-21T09:35:00.000Z',
            finished_at: '2026-06-21T09:35:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    expect(health.status).toBe('warning');
    expect(health.jobs.find((job) => job.name === 'generation-completions')).toMatchObject({
      status: 'warning',
      recentFailures: 3,
    });
    expect(health.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'JOB_RECENT_FAILURES',
        severity: 'warning',
        message: expect.stringContaining('generation-completions'),
      }),
    ]));
  });

  it('degrades when the latest run failed or active generations are stalled', async () => {
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          {
            job_name: 'media-preview-repair',
            status: 'failed',
            started_at: '2026-06-21T09:55:00.000Z',
            finished_at: '2026-06-21T09:55:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: 'repair failed',
          },
          {
            job_name: 'mobile-push-receipts',
            status: 'succeeded',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [{ created_at: '2026-06-21T08:30:00.000Z', cost: 16 }] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    expect(health.status).toBe('degraded');
    expect(health.jobs.find((job) => job.name === 'media-preview-repair')?.latestRun).toMatchObject({
      hasError: true,
    });
    expect(health.jobs.find((job) => job.name === 'media-preview-repair')?.latestRun).not.toHaveProperty(
      'errorMessage',
    );
    expect(health.generations.stalledActiveCreditCost).toBe(16);
    expect(health.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'JOB_LATEST_RUN_FAILED', severity: 'degraded' }),
      expect.objectContaining({ code: 'GENERATION_STALLED_ACTIVE', severity: 'degraded' }),
    ]));
  });

  describe('a generation whose provider finished and whose file is still being retried', () => {
    function stalledHealth(stalledRows: unknown[]) {
      return collectBackendHealth(createClient({
        backend_job_runs: recentSuccessfulRunOfEveryJob(),
        generations: [
          { error: null, data: [] },
          { error: null, data: stalledRows },
          { error: null, data: [] },
        ],
      }).client as never, new Date('2026-06-21T10:00:00.000Z'));
    }
    const insideWindow = { status: 'failed', provider_completed_at: '2026-06-21T02:00:00.000Z', created_at: '2026-06-21T02:00:05.000Z' };

    it('does not hold a release while the import is retried inside its window', async () => {
      const health = await stalledHealth([
        { created_at: '2026-06-21T01:58:00.000Z', cost: 30, generation_output_import_jobs: insideWindow },
        { created_at: '2026-06-21T07:00:00.000Z', cost: 20, generation_output_import_jobs: [{ ...insideWindow, status: 'pending' }] },
      ]);

      expect(health.generations).toMatchObject({ stalledActiveCount: 0, stalledActiveCreditCost: 0 });
      expect(health.issues.map((issue) => issue.code)).not.toContain('GENERATION_STALLED_ACTIVE');
    });

    it('still degrades for every other stalled generation, and for an import past its window', async () => {
      const health = await stalledHealth([
        // Past the 24-hour window: the give-up should have ended it.
        { created_at: '2026-06-20T08:00:00.000Z', cost: 11, generation_output_import_jobs: { ...insideWindow, provider_completed_at: '2026-06-20T09:00:00.000Z', created_at: '2026-06-20T09:00:00.000Z' } },
        // No import at all: the provider never finished.
        { created_at: '2026-06-21T08:00:00.000Z', cost: 7, generation_output_import_jobs: null },
        // An import that succeeded while the generation stayed active is not a retry.
        { created_at: '2026-06-21T08:10:00.000Z', cost: 5, generation_output_import_jobs: { ...insideWindow, status: 'succeeded' } },
        { created_at: '2026-06-21T08:20:00.000Z', cost: 2, generation_output_import_jobs: insideWindow },
      ]);

      expect(health.generations).toMatchObject({
        stalledActiveCount: 3,
        stalledActiveCreditCost: 23,
        oldestStalledCreatedAt: '2026-06-20T08:00:00.000Z',
      });
      expect(health.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'GENERATION_STALLED_ACTIVE', severity: 'degraded', message: expect.stringContaining('3 active generation(s)') }),
      ]));
    });

    it('excludes nothing when the sample is full, since a stalled row may sit past the cap', async () => {
      const rows = Array.from({ length: 200 }, (_, index) => ({
        created_at: `2026-06-21T0${index % 8}:00:00.000Z`,
        cost: 1,
        generation_output_import_jobs: insideWindow,
      }));
      const health = await stalledHealth(rows);
      expect(health.generations.stalledActiveCount).toBe(200);
    });
  });

  it('never reads or reports the operator alerts, so a failing import or an unmatched payment cannot hold a release', async () => {
    // The release gate needs health to be strictly ok. The import and payment
    // alerts are reported on /api/ops/backend-alerts only; health reading their
    // sources would surface here as a table this fixture does not answer, or
    // as an issue code.
    const healthSource = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/backend-health.ts'), 'utf8');
    expect(healthSource).not.toMatch(/generation-output-import-alert|payment-capture-anomalies/);

    const db = createClient({
      backend_job_runs: recentSuccessfulRunOfEveryJob(),
      generations: [{ error: null, data: [] }, { error: null, data: [] }, { error: null, data: [] }],
      payment_capture_anomalies: { error: null, data: [{ payment_id: 'pay_1', reason: 'amount_mismatch' }] },
    });
    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    expect(db.from).not.toHaveBeenCalledWith('payment_capture_anomalies');
    // Its one read of the import queue is the queue-age probe.
    expect(db.builders.generation_output_import_jobs).toHaveLength(1);
    expect(db.builders.generation_output_import_jobs[0].select).toHaveBeenCalledWith('next_attempt_at');
    expect(health.issues.map((issue) => issue.code)).not.toEqual(expect.arrayContaining([
      expect.stringMatching(/^(GENERATION_OUTPUT_IMPORT_FAILING|PAYMENT_CAPTURE_UNMATCHED)$/),
    ]));
  });

  it('degrades when the generation completion queue has failed or stale due jobs', async () => {
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          {
            job_name: 'media-preview-repair',
            status: 'succeeded',
            started_at: '2026-06-21T09:45:00.000Z',
            finished_at: '2026-06-21T09:45:02.000Z',
            duration_ms: 2000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'mobile-push-receipts',
            status: 'succeeded',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'operational-data-retention',
            status: 'succeeded',
            started_at: '2026-06-21T00:50:00.000Z',
            finished_at: '2026-06-21T00:50:03.000Z',
            duration_ms: 3000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'generation-completions',
            status: 'succeeded',
            started_at: '2026-06-21T09:58:00.000Z',
            finished_at: '2026-06-21T09:58:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
        ],
      },
      generation_completion_jobs: {
        error: null,
        data: [
          {
            status: 'pending',
            created_at: '2026-06-21T09:20:00.000Z',
            next_attempt_at: '2026-06-21T09:30:00.000Z',
            locked_at: null,
          },
          {
            status: 'failed',
            created_at: '2026-06-21T09:40:00.000Z',
            next_attempt_at: '2026-06-21T09:40:00.000Z',
            locked_at: null,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    expect(health.status).toBe('degraded');
    expect(health.completionQueue).toMatchObject({
      status: 'degraded',
      pendingCount: 1,
      failedCount: 1,
      oldestDuePendingNextAttemptAt: '2026-06-21T09:30:00.000Z',
      oldestFailedCreatedAt: '2026-06-21T09:40:00.000Z',
    });
    expect(health.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'GENERATION_COMPLETION_QUEUE_FAILED', severity: 'degraded' }),
      expect.objectContaining({ code: 'GENERATION_COMPLETION_QUEUE_STALE_PENDING', severity: 'degraded' }),
    ]));
  });

  it('degrades for an open completion job reclaimed past the attempt cap while its lock stays fresh', async () => {
    // A job whose processing throws before anything closes it stays
    // `processing`. Each sweep, ten minutes apart, reclaims it once its lock is
    // 300 seconds old, stamps `locked_at = now()` and adds an attempt. This one
    // was last closed after its fourth attempt (07:48, hence the old
    // `next_attempt_at`), claimed for its fifth at 07:58 and reclaimed at each
    // of the twelve sweeps since.
    //
    // Its lock is two minutes old, well inside the ten-minute stale-lock
    // threshold, and inside the 300-second lease the queue-age probe filters
    // on. That probe would find no row, which is the empty answer the fixture
    // gives it by default.
    const db = createClient({
      backend_job_runs: recentSuccessfulRunOfEveryJob(),
      generation_completion_jobs: {
        error: null,
        data: [
          {
            status: 'processing',
            created_at: '2026-06-21T07:27:00.000Z',
            next_attempt_at: '2026-06-21T07:56:00.000Z',
            locked_at: '2026-06-21T09:58:00.000Z',
            attempt_count: 17,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    expect(health.issues).toEqual([
      {
        severity: 'degraded',
        code: 'GENERATION_COMPLETION_QUEUE_OVER_ATTEMPT_CAP',
        message: expect.stringContaining('highest attempt count 17'),
      },
    ]);
    expect(health.status).toBe('degraded');
    expect(health.completionQueue).toMatchObject({
      status: 'degraded',
      processingCount: 1,
      staleProcessingCount: 0,
      overAttemptCapCount: 1,
      highestOpenAttemptCount: 17,
      oldestProcessingLockedAt: '2026-06-21T09:58:00.000Z',
    });
  });

  it('leaves a completion job on its last allowed attempt alone', async () => {
    // The claim that starts the final attempt is what brings the count to the
    // cap, so a job at the cap is being worked on, not stuck.
    const db = createClient({
      backend_job_runs: recentSuccessfulRunOfEveryJob(),
      generation_completion_jobs: {
        error: null,
        data: [
          {
            status: 'processing',
            created_at: '2026-06-21T09:10:00.000Z',
            next_attempt_at: '2026-06-21T09:56:00.000Z',
            locked_at: '2026-06-21T09:58:00.000Z',
            attempt_count: MAX_COMPLETION_ATTEMPTS,
          },
          {
            status: 'pending',
            created_at: '2026-06-21T09:20:00.000Z',
            next_attempt_at: '2026-06-21T10:06:00.000Z',
            locked_at: null,
            attempt_count: MAX_COMPLETION_ATTEMPTS - 1,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    expect(health.issues).toEqual([]);
    expect(health.status).toBe('ok');
    expect(health.completionQueue).toMatchObject({
      status: 'ok',
      attemptCap: MAX_COMPLETION_ATTEMPTS,
      pendingCount: 1,
      processingCount: 1,
      overAttemptCapCount: 0,
      highestOpenAttemptCount: MAX_COMPLETION_ATTEMPTS,
    });
  });

  it('counts every open completion job past the attempt cap, pending or processing', async () => {
    const db = createClient({
      backend_job_runs: recentSuccessfulRunOfEveryJob(),
      generation_completion_jobs: {
        error: null,
        data: [
          {
            status: 'processing',
            created_at: '2026-06-21T09:00:00.000Z',
            next_attempt_at: '2026-06-21T09:46:00.000Z',
            locked_at: '2026-06-21T09:58:00.000Z',
            attempt_count: MAX_COMPLETION_ATTEMPTS + 1,
          },
          // Not something a claim or a finish leaves behind: a row put back to
          // pending by hand with its attempts still on it. Its next unsuccessful
          // finish closes it at once, so it is past the cap all the same.
          {
            status: 'pending',
            created_at: '2026-06-21T08:00:00.000Z',
            next_attempt_at: '2026-06-21T10:06:00.000Z',
            locked_at: null,
            attempt_count: MAX_COMPLETION_ATTEMPTS + 4,
          },
          {
            status: 'pending',
            created_at: '2026-06-21T09:50:00.000Z',
            next_attempt_at: '2026-06-21T10:02:00.000Z',
            locked_at: null,
            attempt_count: 2,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    expect(health.issues).toEqual([
      {
        severity: 'degraded',
        code: 'GENERATION_COMPLETION_QUEUE_OVER_ATTEMPT_CAP',
        message: `2 open generation completion job(s) are past the ${MAX_COMPLETION_ATTEMPTS}-attempt cap (highest attempt count ${MAX_COMPLETION_ATTEMPTS + 4}): a job is closed once it has used ${MAX_COMPLETION_ATTEMPTS} attempts, so these are being reclaimed without ever being closed.`,
      },
    ]);
    expect(health.completionQueue).toMatchObject({
      status: 'degraded',
      pendingCount: 2,
      processingCount: 1,
      overAttemptCapCount: 2,
      highestOpenAttemptCount: MAX_COMPLETION_ATTEMPTS + 4,
    });
  });

  it('does not count a closed completion job as past the attempt cap', async () => {
    // A job that looped and was then closed kept the attempts it had used. It is
    // a failed job now, and reported as one.
    const db = createClient({
      backend_job_runs: recentSuccessfulRunOfEveryJob(),
      generation_completion_jobs: {
        error: null,
        data: [
          {
            status: 'failed',
            created_at: '2026-06-21T07:27:00.000Z',
            next_attempt_at: '2026-06-21T09:58:00.000Z',
            locked_at: null,
            attempt_count: 17,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    expect(health.issues.map((issue) => issue.code)).toEqual(['GENERATION_COMPLETION_QUEUE_FAILED']);
    expect(health.completionQueue).toMatchObject({
      failedCount: 1,
      overAttemptCapCount: 0,
      highestOpenAttemptCount: null,
    });
  });

  it('reads completion job attempts inside the existing queue sample', async () => {
    // The sample is the 200 oldest unresolved rows, and failed rows stay in it
    // until they are pruned. Here 200 of them, from the day before, fill it. The
    // 201st row only proves the cap was hit and is dropped before anything is
    // counted, though it is a looping job. Health says the sample was cut short
    // instead of presenting it as the queue.
    const failedYesterday = Array.from({ length: 200 }, (_, index) => {
      const closedAt = new Date(Date.parse('2026-06-20T09:00:00.000Z') + index * 1000).toISOString();
      return {
        status: 'failed',
        created_at: closedAt,
        next_attempt_at: closedAt,
        locked_at: null,
        attempt_count: MAX_COMPLETION_ATTEMPTS,
      };
    });
    const db = createClient({
      backend_job_runs: recentSuccessfulRunOfEveryJob(),
      generation_completion_jobs: {
        error: null,
        data: [
          ...failedYesterday,
          {
            status: 'processing',
            created_at: '2026-06-21T07:27:00.000Z',
            next_attempt_at: '2026-06-21T07:56:00.000Z',
            locked_at: '2026-06-21T09:58:00.000Z',
            attempt_count: 17,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    const sampledRead = db.builders.generation_completion_jobs[0];
    expect(sampledRead.select).toHaveBeenCalledWith('status,created_at,next_attempt_at,locked_at,attempt_count');
    expect(sampledRead.in).toHaveBeenCalledWith('status', ['pending', 'processing', 'failed']);
    expect(sampledRead.order).toHaveBeenCalledWith('created_at', { ascending: true });
    expect(sampledRead.limit).toHaveBeenCalledWith(201);
    expect(health.completionQueue).toMatchObject({
      failedCount: 200,
      processingCount: 0,
      overAttemptCapCount: 0,
      highestOpenAttemptCount: null,
    });
    expect(health.issues).toEqual([
      {
        severity: 'warning',
        code: 'HEALTH_SAMPLE_TRUNCATED',
        message: expect.stringContaining('generation_completion_jobs'),
      },
      expect.objectContaining({ code: 'GENERATION_COMPLETION_QUEUE_FAILED', severity: 'degraded' }),
    ]);
  });

  it('degrades when pending generations have no provider task id after the attach window', async () => {
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          {
            job_name: 'media-preview-repair',
            status: 'succeeded',
            started_at: '2026-06-21T09:45:00.000Z',
            finished_at: '2026-06-21T09:45:02.000Z',
            duration_ms: 2000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'mobile-push-receipts',
            status: 'succeeded',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'operational-data-retention',
            status: 'succeeded',
            started_at: '2026-06-21T00:50:00.000Z',
            finished_at: '2026-06-21T00:50:03.000Z',
            duration_ms: 3000,
            skip_reason: null,
            error_message: null,
          },
          {
            job_name: 'generation-completions',
            status: 'succeeded',
            started_at: '2026-06-21T09:58:00.000Z',
            finished_at: '2026-06-21T09:58:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: null,
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        {
          error: null,
          data: [
            { created_at: '2026-06-21T09:50:00.000Z', cost: 8 },
            // Waiting their turn in the queue of starts: no task yet is the
            // point, in either shape PostgREST gives a one-to-one embed.
            { created_at: '2026-06-21T09:51:00.000Z', cost: 30, generation_queued_submissions: { queued_at: '2026-06-21T09:51:01.000Z' } },
            { created_at: '2026-06-21T09:51:30.000Z', cost: 40, generation_queued_submissions: [{ queued_at: '2026-06-21T09:51:31.000Z' }] },
            { created_at: '2026-06-21T09:52:00.000Z', cost: 12, generation_queued_submissions: null },
          ],
        },
      ],
    });

    const health = await collectBackendHealth(db.client as never, new Date('2026-06-21T10:00:00.000Z'));

    expect(health.status).toBe('degraded');
    expect(health.generations).toMatchObject({
      pendingWithoutProviderTaskAfterMinutes: 5,
      pendingWithoutProviderTaskCount: 2,
      pendingWithoutProviderTaskCreditCost: 20,
      oldestPendingWithoutProviderTaskCreatedAt: '2026-06-21T09:50:00.000Z',
    });
    expect(health.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'GENERATION_PENDING_WITHOUT_PROVIDER_TASK',
        severity: 'degraded',
      }),
    ]));
    expect(db.builders.generations[2].lt).toHaveBeenCalledWith(
      'created_at',
      '2026-06-21T09:55:00.000Z',
    );
  });

  it('throws when an operational query fails', async () => {
    const db = createClient({
      backend_job_runs: { data: null, error: new Error('database unavailable') },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    await expect(collectBackendHealth(db.client as never)).rejects.toThrow('database unavailable');
  });

  it('reports a configured abandoned-reclaim flag as effective at the safe app floor', async () => {
    const db = createClient({
      backend_job_runs: { error: null, data: [] },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(
      db.client as never,
      new Date('2026-06-21T10:00:00.000Z'),
      {
        ...COMPLETE_BACKEND_ENVIRONMENT,
        MEDIA_UPLOAD_RECLAIM_ABANDONED: 'true',
      },
    );

    expect(health.reclaimPolicy).toEqual({
      abandonedReclaimConfigured: true,
      minimumAppVersion: '0.1.7',
      abandonedReclaimEffective: true,
    });
  });

  it('keeps a failed account deletion cleanup visible until a successful retry', async () => {
    const db = createClient({
      backend_job_runs: {
        error: null,
        data: [
          {
            job_name: 'account-deletion-resweeps',
            status: 'skipped',
            started_at: '2026-06-21T09:50:00.000Z',
            finished_at: '2026-06-21T09:50:01.000Z',
            duration_ms: 1000,
            skip_reason: 'no_due_account_deletion_cleanup',
            error_message: null,
          },
          {
            job_name: 'account-deletion-resweeps',
            status: 'failed',
            started_at: '2026-06-21T09:40:00.000Z',
            finished_at: '2026-06-21T09:40:01.000Z',
            duration_ms: 1000,
            skip_reason: null,
            error_message: 'Storage timeout',
          },
        ],
      },
      generations: [
        { error: null, data: [] },
        { error: null, data: [] },
        { error: null, data: [] },
      ],
    });

    const health = await collectBackendHealth(
      db.client as never,
      new Date('2026-06-21T10:00:00.000Z'),
    );

    expect(health.jobs.find((job) => job.name === 'account-deletion-resweeps')).toMatchObject({
      status: 'warning',
      latestRun: { status: 'skipped' },
      recentFailures: 1,
    });
    expect(health.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'ACCOUNT_DELETION_CLEANUP_RETRY_PENDING',
        severity: 'warning',
      }),
    ]));
  });

  describe('media pipeline', () => {
    const NOW = new Date('2026-07-29T10:00:00.000Z');

    function createMediaClient(postMedia: [unknown[], unknown[]]) {
      return createClient({
        backend_job_runs: { error: null, data: [] },
        generations: [
          { error: null, data: [] },
          { error: null, data: [] },
          { error: null, data: [] },
        ],
        post_media: [
          { error: null, data: postMedia[0] },
          { error: null, data: postMedia[1] },
        ],
      });
    }

    it('degrades when rows exhausted their attempts', async () => {
      // The silent-green state: the repair sweep filters these out, so it
      // reports "no work" every hour while no rendition will ever exist.
      const db = createMediaClient([
        [
          { rendition_status: 'failed', rendition_attempt_count: 3, created_at: '2026-07-29T09:50:00.000Z' },
        ],
        [],
      ]);

      const health = await collectBackendHealth(db.client as never, NOW);

      expect(health.status).toBe('degraded');
      expect(health.mediaPipeline).toMatchObject({
        status: 'degraded',
        renditionFailedCount: 1,
        renditionExhaustedCount: 1,
      });
      expect(health.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({
          severity: 'degraded',
          code: 'MEDIA_RENDITION_ATTEMPTS_EXHAUSTED',
        }),
      ]));
    });

    it('only warns while retries remain', async () => {
      const db = createMediaClient([
        [
          { rendition_status: 'failed', rendition_attempt_count: 1, created_at: '2026-07-29T09:50:00.000Z' },
        ],
        [],
      ]);

      const health = await collectBackendHealth(db.client as never, NOW);

      expect(health.mediaPipeline).toMatchObject({
        status: 'warning',
        renditionFailedCount: 1,
        renditionExhaustedCount: 0,
      });
      expect(health.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ severity: 'warning', code: 'MEDIA_RENDITION_FAILURES' }),
      ]));
    });

    it('flags an exhausted preview backlog separately', async () => {
      const db = createMediaClient([
        [],
        [
          { preview_status: 'failed', preview_attempt_count: 3, created_at: '2026-07-29T09:50:00.000Z' },
        ],
      ]);

      const health = await collectBackendHealth(db.client as never, NOW);

      expect(health.mediaPipeline).toMatchObject({
        status: 'degraded',
        previewExhaustedCount: 1,
      });
      expect(health.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'MEDIA_PREVIEW_ATTEMPTS_EXHAUSTED' }),
      ]));
    });

    it('warns when the backlog has outlived several repair windows', async () => {
      const db = createMediaClient([
        [
          { rendition_status: 'pending', rendition_attempt_count: 0, created_at: '2026-07-28T10:00:00.000Z' },
        ],
        [],
      ]);

      const health = await collectBackendHealth(db.client as never, NOW);

      expect(health.mediaPipeline).toMatchObject({
        status: 'warning',
        renditionPendingCount: 1,
        oldestUnresolvedRenditionAt: '2026-07-28T10:00:00.000Z',
      });
      expect(health.issues).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'MEDIA_RENDITION_BACKLOG_STALE' }),
      ]));
    });

    it('stays ok on a freshly requeued backlog', async () => {
      // The state the reset migration leaves behind. It must not block the
      // release gate, which rejects anything worse than warning.
      const db = createMediaClient([
        [
          { rendition_status: 'pending', rendition_attempt_count: 0, created_at: '2026-07-29T09:55:00.000Z' },
        ],
        [],
      ]);

      const health = await collectBackendHealth(db.client as never, NOW);

      expect(health.mediaPipeline).toMatchObject({ status: 'ok', renditionPendingCount: 1 });
      expect(health.issues.filter((issue) => issue.code.startsWith('MEDIA_'))).toEqual([]);
    });

    it('reads only unresolved rows so failures cannot be crowded out', async () => {
      const db = createMediaClient([[], []]);

      await collectBackendHealth(db.client as never, NOW);

      expect(db.builders.post_media[0].eq).toHaveBeenCalledWith('media_kind', 'video');
      expect(db.builders.post_media[0].in).toHaveBeenCalledWith(
        'rendition_status',
        ['pending', 'processing', 'failed'],
      );
      expect(db.builders.post_media[1].in).toHaveBeenCalledWith(
        'preview_status',
        ['pending', 'processing', 'failed'],
      );
    });

    // A release is refused on anything but `ok`: three full projects made close together, whose
    // shots wait behind every other clip on purpose, held them for as long as they took.
    it('leaves a project\u2019s shots behind its cover out of the clips it judges', async () => {
      const db = createMediaClient([[], []]);
      await collectBackendHealth(db.client as never, NOW);
      expect(db.builders.post_media[0].or).toHaveBeenCalledWith('project_role.is.null,project_role.neq.shot,sort_order.eq.0');
      expect(db.builders.post_media[1].or).not.toHaveBeenCalled();
    });
  });

  describe('data access contract', () => {
    const now = new Date('2026-06-21T10:00:00.000Z');
    // Three generations reads happen before the remix-source probe: recent,
    // stalled, and pending-without-provider-task.
    const GENERATION_READS_BEFORE_PROBE = [
      { error: null, data: [] },
      { error: null, data: [] },
      { error: null, data: [] },
    ];
    const remixablePost = {
      id: 'post-1',
      user_id: 'creator-1',
      generation_id: 'gen-1',
    };
    const readableSource = {
      id: 'gen-1',
      user_id: 'creator-1',
      is_public: true,
    };

    function dataAccessIssues(health: Awaited<ReturnType<typeof collectBackendHealth>>) {
      return health.issues.filter((issue) => issue.code.startsWith('DATA_ACCESS_'));
    }

    it('degrades when the privileged remix projection cannot be read', async () => {
      // The exact production regression: the 2026-07-26 hardening revoked the
      // columns this projection names, so the read fails with 42501.
      const db = createClient({
        backend_job_runs: { error: null, data: [] },
        posts: { error: null, data: [remixablePost] },
        generations: [
          ...GENERATION_READS_BEFORE_PROBE,
          { error: new Error('permission denied for table generations'), data: null },
        ],
      });

      const health = await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

      expect(health.dataAccess).toEqual({
        status: 'degraded',
        remixSourcesSampled: 1,
        remixSourcesResolved: 0,
        remixSourcesGateBlocked: 0,
        projectionReadError: 'permission denied for table generations',
      });
      expect(dataAccessIssues(health)).toEqual([{
        severity: 'degraded',
        code: 'DATA_ACCESS_REMIX_PROJECTION_UNREADABLE',
        message:
          'The privileged generations projection behind remix could not be read: '
          + 'permission denied for table generations. Check grants and policies on public.generations.',
      }]);
      // Degraded is what production-release refuses to promote on.
      expect(health.status).toBe('degraded');
    });

    it('degrades when public posts exist but no source resolves', async () => {
      // The five-day silent break: rows are public and present, the read simply
      // returns nothing, and every Remix button 404s.
      const db = createClient({
        backend_job_runs: { error: null, data: [] },
        posts: { error: null, data: [remixablePost, { ...remixablePost, id: 'post-2', generation_id: 'gen-2' }] },
        generations: [...GENERATION_READS_BEFORE_PROBE, { error: null, data: [] }],
      });

      const health = await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

      expect(health.dataAccess).toMatchObject({
        status: 'degraded',
        remixSourcesSampled: 2,
        remixSourcesResolved: 0,
      });
      expect(dataAccessIssues(health)[0]).toMatchObject({
        severity: 'degraded',
        code: 'DATA_ACCESS_REMIX_SOURCE_UNRESOLVABLE',
      });
      expect(health.status).toBe('degraded');
    });

    it('names the full remix projection so a future revoke is caught', async () => {
      const db = createClient({
        backend_job_runs: { error: null, data: [] },
        posts: { error: null, data: [remixablePost] },
        generations: [...GENERATION_READS_BEFORE_PROBE, { error: null, data: [readableSource] }],
      });

      await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

      expect(db.builders.generations[3].select).toHaveBeenCalledWith(
        'id, user_id, is_public, share_input_media_for_remix, category, prompt, workflow_settings',
      );
      expect(db.builders.generations[3].in).toHaveBeenCalledWith('id', ['gen-1']);
      // Only the posts a viewer could actually press Remix on.
      expect(db.builders.posts[0].eq).toHaveBeenCalledWith('visibility', 'public');
      expect(db.builders.posts[0].eq).toHaveBeenCalledWith('review_status', 'visible');
      expect(db.builders.posts[0].is).toHaveBeenCalledWith('archived_at', null);
    });

    it('stays ok when sources resolve through the remix gate', async () => {
      const db = createClient({
        backend_job_runs: { error: null, data: [] },
        posts: { error: null, data: [remixablePost] },
        generations: [...GENERATION_READS_BEFORE_PROBE, { error: null, data: [readableSource] }],
      });

      const health = await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

      expect(health.dataAccess).toEqual({
        status: 'ok',
        remixSourcesSampled: 1,
        remixSourcesResolved: 1,
        remixSourcesGateBlocked: 0,
        projectionReadError: null,
      });
      expect(dataAccessIssues(health)).toEqual([]);
      // A source its post owner made needs no link read.
      expect(db.builders.profiles).toBeUndefined();
    });

    it('warns rather than degrades when only some sources are missing', async () => {
      const db = createClient({
        backend_job_runs: { error: null, data: [] },
        posts: {
          error: null,
          data: [remixablePost, { id: 'post-2', user_id: 'creator-1', generation_id: 'gen-2' }],
        },
        generations: [...GENERATION_READS_BEFORE_PROBE, { error: null, data: [readableSource] }],
      });

      const health = await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

      expect(health.dataAccess).toMatchObject({
        status: 'warning',
        remixSourcesSampled: 2,
        remixSourcesResolved: 1,
      });
      expect(dataAccessIssues(health)[0]).toMatchObject({
        severity: 'warning',
        code: 'DATA_ACCESS_REMIX_SOURCE_MISSING',
      });
      // A warning must not block a release the way degraded does.
      expect(health.status).not.toBe('degraded');
    });

    it('counts a source that fails the gate separately from one that cannot be read', async () => {
      const db = createClient({
        backend_job_runs: { error: null, data: [] },
        posts: { error: null, data: [remixablePost] },
        generations: [
          ...GENERATION_READS_BEFORE_PROBE,
          { error: null, data: [{ ...readableSource, is_public: false }] },
        ],
      });

      const health = await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

      expect(health.dataAccess).toMatchObject({
        remixSourcesSampled: 1,
        remixSourcesResolved: 0,
        remixSourcesGateBlocked: 1,
      });
    });

    // Publish files a creation made as a guest under the account the guest was
    // linked to, and the generation keeps the guest's id. The gate opens Remix
    // on it (remix-access), so the probe counts it as the gate does.
    describe('a source its post owner made as a guest', () => {
      function probe(profiles: QueryResult) {
        return createClient({
          backend_job_runs: { error: null, data: [] },
          posts: { error: null, data: [remixablePost] },
          generations: [
            ...GENERATION_READS_BEFORE_PROBE,
            { error: null, data: [{ ...readableSource, user_id: 'guest-1' }] },
          ],
          profiles,
        });
      }

      it('resolves', async () => {
        const db = probe({ error: null, data: [{ id: 'guest-1', merged_into_user_id: 'creator-1' }] });

        const health = await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

        expect(health.dataAccess).toEqual({
          status: 'ok',
          remixSourcesSampled: 1,
          remixSourcesResolved: 1,
          remixSourcesGateBlocked: 0,
          projectionReadError: null,
        });
        expect(db.builders.profiles[0].select).toHaveBeenCalledWith('id, merged_into_user_id');
        expect(db.builders.profiles[0].in).toHaveBeenCalledWith('id', ['guest-1']);
      });

      it('is gate-blocked when the guest was linked to another account', async () => {
        const db = probe({ error: null, data: [{ id: 'guest-1', merged_into_user_id: 'creator-9' }] });

        const health = await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

        expect(health.dataAccess).toMatchObject({ remixSourcesResolved: 0, remixSourcesGateBlocked: 1 });
      });

      it('is gate-blocked when the link cannot be read, as the gate then refuses it', async () => {
        const db = probe({ error: new Error('profiles unavailable'), data: null });

        const health = await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

        expect(health.dataAccess).toMatchObject({ remixSourcesResolved: 0, remixSourcesGateBlocked: 1 });
      });
    });

    it('reports ok with an empty sample rather than failing a fresh environment', async () => {
      const db = createClient({
        backend_job_runs: { error: null, data: [] },
        posts: { error: null, data: [] },
        generations: GENERATION_READS_BEFORE_PROBE,
      });

      const health = await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

      expect(health.dataAccess).toEqual({
        status: 'ok',
        remixSourcesSampled: 0,
        remixSourcesResolved: 0,
        remixSourcesGateBlocked: 0,
        projectionReadError: null,
      });
      // No remixable posts means no follow-up read at all.
      expect(db.builders.generations).toHaveLength(3);
      expect(dataAccessIssues(health)).toEqual([]);
    });
  });

  describe('orphaned shell posts', () => {
    const now = new Date('2026-06-21T10:00:00.000Z');
    // Recent, stalled, and pending-without-provider-task -- the three
    // generations reads in the main batch. No remixable posts, so the
    // data-access probe never issues its fourth.
    const SHELL_PROBE_GENERATION_READS = [
      { error: null, data: [] },
      { error: null, data: [] },
      { error: null, data: [] },
    ];
    const shellPost = {
      id: 'post-shell-1',
      visibility: 'private',
      created_at: '2026-06-21T06:00:00.000Z',
    };

    function shellPostIssues(health: Awaited<ReturnType<typeof collectBackendHealth>>) {
      return health.issues.filter((issue) => (
        issue.code === 'ORPHANED_MEDIA_SHELL_POSTS' || issue.code === 'SHELL_POST_PROBE_FAILED'
      ));
    }

    it('warns when media posts survive without their media rows', async () => {
      const db = createClient({
        backend_job_runs: { error: null, data: [] },
        generations: SHELL_PROBE_GENERATION_READS,
        posts: [
          { error: null, data: [] },
          { error: null, data: [shellPost, { ...shellPost, id: 'post-shell-2', created_at: '2026-06-21T08:00:00.000Z' }] },
        ],
      });

      const health = await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

      expect(health.postIntegrity).toEqual({
        status: 'warning',
        staleAfterMinutes: 60,
        shellPostCount: 2,
        oldestShellPostCreatedAt: '2026-06-21T06:00:00.000Z',
        sampleTruncated: false,
        probeReadError: null,
      });
      expect(shellPostIssues(health)).toEqual([{
        severity: 'warning',
        code: 'ORPHANED_MEDIA_SHELL_POSTS',
        message:
          '2 media post(s) older than 60 minutes have no media rows; '
          + 'a compensating delete failed after the media write did.',
      }]);
      // Cruft an operator clears, not a release blocker.
      expect(health.status).toBe('warning');
    });

    it('degrades when the probe itself cannot be read', async () => {
      const db = createClient({
        backend_job_runs: { error: null, data: [] },
        generations: SHELL_PROBE_GENERATION_READS,
        posts: [
          { error: null, data: [] },
          { error: new Error('permission denied for table post_media'), data: null },
        ],
      });

      const health = await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

      expect(health.postIntegrity).toMatchObject({
        status: 'degraded',
        shellPostCount: 0,
        probeReadError: 'permission denied for table post_media',
      });
      expect(shellPostIssues(health)[0]).toMatchObject({
        severity: 'degraded',
        code: 'SHELL_POST_PROBE_FAILED',
      });
    });

    it('excludes generation-backed and pre-gallery posts from the probe', async () => {
      const db = createClient({
        backend_job_runs: { error: null, data: [] },
        generations: SHELL_PROBE_GENERATION_READS,
        posts: [
          { error: null, data: [] },
          { error: null, data: [] },
        ],
      });

      const health = await collectBackendHealth(db.client as never, now, COMPLETE_BACKEND_ENVIRONMENT);

      const probe = db.builders.posts[1];
      expect(probe.in).toHaveBeenCalledWith('post_format', ['media', 'mixed']);
      // Generation-backed posts keep media on posts.showcase_asset_path, and
      // pre-gallery posts predate post_media entirely -- both legitimately have
      // zero rows and would otherwise be reported as permanent cruft.
      expect(probe.is).toHaveBeenCalledWith('generation_id', null);
      expect(probe.is).toHaveBeenCalledWith('post_media', null);
      // The gallery migration's own timestamp, not midnight of that day --
      // widening to midnight would flag legacy same-day posts as shells.
      expect(probe.gte).toHaveBeenCalledWith('created_at', '2026-06-09T09:40:06.000Z');
      // One hour before `now`: anything younger may still be mid-publish.
      expect(probe.lt).toHaveBeenCalledWith('created_at', '2026-06-21T09:00:00.000Z');

      expect(health.postIntegrity).toMatchObject({ status: 'ok', shellPostCount: 0 });
      expect(shellPostIssues(health)).toEqual([]);
    });
  });
});

describe('a pending generation waiting in the queue of starts', () => {
  const now = new Date('2026-06-21T10:00:00.000Z');
  const queuedAgo = (minutes: number) => ({
    created_at: null,
    cost: 8,
    generation_queued_submissions: { queued_at: new Date(now.getTime() - minutes * 60_000).toISOString() },
  });

  it('is not a start that died, for as long as a pass could still be coming for it', () => {
    // Ten minutes in the queue, and the ten between two cron passes that would end an overdue run.
    expect(isPendingGenerationWaitingInQueue(queuedAgo(1), now)).toBe(true);
    expect(isPendingGenerationWaitingInQueue(queuedAgo(19), now)).toBe(true);
  });

  it('counts once it is overdue: a queue nothing is serving is worth an alert', () => {
    expect(isPendingGenerationWaitingInQueue(queuedAgo(20), now)).toBe(false);
    expect(isPendingGenerationWaitingInQueue(queuedAgo(44), now)).toBe(false);
  });

  it('counts with no queue row, or one that cannot be read', () => {
    for (const embed of [undefined, null, [], { queued_at: null }, { queued_at: 'not a date' }]) {
      expect(isPendingGenerationWaitingInQueue({ created_at: null, cost: 8, generation_queued_submissions: embed }, now)).toBe(false);
    }
  });
});
