import { describe, expect, it, vi } from 'vitest';

import {
  buildBackendCostBudgetPolicy,
  collectBackendCostReport,
} from '@/lib/backend-cost-report';
import { GENERATION_PROMPT_BLOCKED_MESSAGE } from '@/lib/generation-public-failure';
import { describeProviderFailure } from '@/lib/provider-failure-messages';

type QueryResult = {
  data: unknown[] | null;
  error: unknown | null;
};

class FakeQueryBuilder {
  select = vi.fn(() => this);
  eq = vi.fn(() => this);
  gt = vi.fn(() => this);
  gte = vi.fn(() => this);
  in = vi.fn(() => this);
  order = vi.fn(() => this);
  limit = vi.fn(() => this);

  constructor(private readonly result: QueryResult) {}

  then<TResult1 = QueryResult, TResult2 = never>(
    onfulfilled?: ((value: QueryResult) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.result).then(onfulfilled, onrejected);
  }
}

function createClient(results: Record<string, QueryResult>) {
  const builders: Record<string, FakeQueryBuilder[]> = {};
  const fromTable = vi.fn((table: string) => {
    const result = results[table];
    if (!result) throw new Error(`Unexpected table query: ${table}`);
    const builder = new FakeQueryBuilder(result);
    builders[table] = [...(builders[table] ?? []), builder];
    return builder;
  });
  const fromStorageTable = vi.fn((table: string) => {
    const result = results[`storage.${table}`];
    if (!result) throw new Error(`Unexpected storage table query: ${table}`);
    const builder = new FakeQueryBuilder(result);
    builders[`storage.${table}`] = [...(builders[`storage.${table}`] ?? []), builder];
    return builder;
  });

  return {
    client: {
      from: fromTable,
      schema: vi.fn((schema: string) => {
        if (schema !== 'storage') throw new Error(`Unexpected schema: ${schema}`);
        return { from: fromStorageTable };
      }),
    },
    fromTable,
    fromStorageTable,
    builders,
  };
}

describe('collectBackendCostReport', () => {
  it('loads budget thresholds from environment variables and keeps degraded limits at or above warning limits', () => {
    const policy = buildBackendCostBudgetPolicy({}, {
      NODE_ENV: 'test',
      BACKEND_BUDGET_GENERATION_CREDITS_WARNING: '42',
      BACKEND_BUDGET_GENERATION_CREDITS_DEGRADED: '41',
      BACKEND_BUDGET_QUOTE_REQUESTS_WARNING: '20',
      BACKEND_BUDGET_QUOTE_REQUESTS_DEGRADED: '10',
      BACKEND_BUDGET_STORAGE_BYTES_WARNING: 'not-a-number',
      BACKEND_BUDGET_STORAGE_BYTES_DEGRADED: '4096',
    });

    expect(policy).toMatchObject({
      generationCreditCostWarning: 42,
      generationCreditCostDegraded: 42,
      quoteRequestsWarning: 20,
      quoteRequestsDegraded: 20,
      storageGrowthWarningBytes: 1.5 * 1024 * 1024 * 1024,
      storageGrowthDegradedBytes: 1.5 * 1024 * 1024 * 1024,
    });
  });

  // Growth counts every bucket now, not the four generated ones: the defaults
  // rise by the ratio of all stored bytes to those buckets' (709 MB to 466 MB
  // on 2026-11-04), so a warning still means what it did.
  it('defaults the storage growth thresholds to 1.5 and 7.5 GiB', () => {
    expect(buildBackendCostBudgetPolicy({}, { NODE_ENV: 'test' })).toMatchObject({
      storageGrowthWarningBytes: 1.5 * 1024 * 1024 * 1024,
      storageGrowthDegradedBytes: 7.5 * 1024 * 1024 * 1024,
    });
  });

  it('summarizes spend, provider pressure, storage growth, and quote/read pressure without querying raw subject keys', async () => {
    const now = new Date('2026-06-22T10:00:00.000Z');
    const db = createClient({
      generations: {
        error: null,
        data: [
          {
            status: 'succeeded',
            model: 'nano-banana-2',
            cost: 8,
            created_at: '2026-06-22T09:55:00.000Z',
            output_url: 'generated_images/user/image-1.png',
          },
          {
            status: 'failed',
            model: 'veo-3.1',
            cost: '12',
            created_at: '2026-06-22T09:40:00.000Z',
            output_url: null,
          },
          {
            status: 'processing',
            model: null,
            cost: 3,
            created_at: '2026-06-22T09:20:00.000Z',
            output_url: null,
          },
        ],
      },
      ai_usage_events: {
        error: null,
        data: [
          {
            feature: 'prompt_enhancement',
            status: 'succeeded',
            cost: 2,
            created_at: '2026-06-22T09:45:00.000Z',
          },
          {
            feature: 'workflow_blueprint',
            status: 'failed',
            cost: 5,
            created_at: '2026-06-22T09:35:00.000Z',
          },
        ],
      },
      provider_dependency_events: {
        error: null,
        data: [
          {
            service_name: 'KIE task status',
            outcome: 'timeout',
            duration_ms: 10_000,
            created_at: '2026-06-22T09:40:00.000Z',
          },
          {
            service_name: 'KIE media download',
            outcome: 'success',
            duration_ms: 18_000,
            created_at: '2026-06-22T09:20:00.000Z',
          },
        ],
      },
      backend_rate_limits: {
        error: null,
        data: [
          {
            scope: 'generation-model:quote',
            request_count: 120,
            window_start: '2026-06-22T09:50:00.000Z',
            updated_at: '2026-06-22T09:55:00.000Z',
          },
          {
            scope: 'generation-model:quote',
            request_count: 70,
            window_start: '2026-06-22T09:40:00.000Z',
            updated_at: '2026-06-22T09:45:00.000Z',
          },
          {
            // A creator's price list, counted with the quotes.
            scope: 'generation-model:quote-batch',
            request_count: 10,
            window_start: '2026-06-22T09:40:00.000Z',
            updated_at: '2026-06-22T09:45:00.000Z',
          },
          {
            // The workflow canvas's audio step prices, counted with the quotes too.
            scope: 'workflow:audio-quote',
            request_count: 5,
            window_start: '2026-06-22T09:40:00.000Z',
            updated_at: '2026-06-22T09:45:00.000Z',
          },
          {
            scope: 'media-read:sign',
            request_count: 450,
            window_start: '2026-06-22T09:30:00.000Z',
            updated_at: '2026-06-22T09:35:00.000Z',
          },
          {
            scope: 'workflow-asset-upload:read-url',
            request_count: 25,
            window_start: '2026-06-22T09:20:00.000Z',
            updated_at: '2026-06-22T09:25:00.000Z',
          },
        ],
      },
      'storage.objects': {
        error: null,
        data: [
          {
            bucket_id: 'generated_images',
            name: 'user/image-1.png',
            metadata: { size: 2_000_000 },
            created_at: '2026-06-22T09:59:00.000Z',
          },
          {
            bucket_id: 'generated_videos',
            name: 'user/video-1.mp4',
            metadata: { size: 15_000_000 },
            created_at: '2026-06-22T09:10:00.000Z',
          },
          {
            bucket_id: 'generation_inputs',
            name: 'user/input.png',
            metadata: { size: '1000000' },
            created_at: '2026-06-22T08:30:00.000Z',
          },
        ],
      },
    });

    const report = await collectBackendCostReport(db.client as never, now);

    expect(report.status).toBe('warning');
    expect(report.window).toEqual({
      recentHours: 24,
      since: '2026-06-21T10:00:00.000Z',
    });
    expect(report.generationSpend).toMatchObject({
      recentRuns: 3,
      recentCreditCost: 23,
      failedPaidCount: 1,
      failedPaidCreditCost: 12,
      byStatus: { succeeded: 8, failed: 12, processing: 3 },
      byModel: { 'nano-banana-2': 8, 'veo-3.1': 12, unknown: 3 },
      completedOutputCount: 1,
    });
    expect(report.aiUsageSpend).toMatchObject({
      recentEvents: 2,
      recentCreditCost: 7,
      failedCount: 1,
      byFeature: { prompt_enhancement: 2, workflow_blueprint: 5 },
    });
    expect(report.providerDependencies).toMatchObject({
      recentEvents: 2,
      failedCount: 1,
      slowCount: 1,
      maxDurationMs: 18_000,
      byService: { 'KIE task status': 1, 'KIE media download': 1 },
    });
    expect(report.rateLimitPressure).toMatchObject({
      totalRequests: 680,
      quoteRequests: 205,
      mediaReadRequests: 475,
      maxWindowRequestCount: 450,
      byScope: {
        'generation-model:quote': 190,
        'generation-model:quote-batch': 10,
        'workflow:audio-quote': 5,
        'media-read:sign': 450,
        'workflow-asset-upload:read-url': 25,
      },
    });
    expect(report.storageGrowth).toMatchObject({
      recentObjectCount: 3,
      recentBytes: 18_000_000,
      largestObjectBytes: 15_000_000,
      bytesByBucket: {
        generated_images: 2_000_000,
        generated_videos: 15_000_000,
        generation_inputs: 1_000_000,
      },
      objectsByBucket: {
        generated_images: 1,
        generated_videos: 1,
        generation_inputs: 1,
      },
    });
    expect(report.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'FAILED_PAID_GENERATIONS', severity: 'warning' }),
    ]));
    expect(db.builders.generations[0].select).toHaveBeenCalledWith('status,model,cost,created_at,output_url');
    expect(db.builders.ai_usage_events[0].select).toHaveBeenCalledWith('feature,status,cost,held_credits,created_at');
    expect(db.builders.provider_dependency_events[0].select).toHaveBeenCalledWith('service_name,outcome,duration_ms,created_at,model_id');
    expect(db.builders.backend_rate_limits[0].select).toHaveBeenCalledWith('scope,request_count,window_start,updated_at');
    expect(db.builders.backend_rate_limits[0].select).not.toHaveBeenCalledWith(expect.stringContaining('subject_key'));
    expect(db.builders['storage.objects'][0].select).toHaveBeenCalledWith('bucket_id,name,metadata,created_at');
    // Every bucket: public copies, uploaded posts, staging, profiles, recipe
    // files and templates grow too.
    expect(db.builders['storage.objects'][0].in).toHaveBeenCalledWith('bucket_id', [
      'generated_images',
      'generated_videos',
      'generated_audio',
      'generation_inputs',
      'uploads',
      'showcase_media',
      'post_media',
      'post_resource_files',
      'profiles',
      'template_inputs',
      'template_assets',
      'support_attachments',
      'preset_media',
    ]);
  });

  it('keeps cost reporting available when the Supabase storage schema is not exposed through the Data API', async () => {
    const now = new Date('2026-06-22T10:00:00.000Z');
    const db = createClient({
      generations: {
        error: null,
        data: [],
      },
      ai_usage_events: {
        error: null,
        data: [],
      },
      provider_dependency_events: {
        error: null,
        data: [],
      },
      backend_rate_limits: {
        error: null,
        data: [],
      },
      'storage.objects': {
        data: null,
        error: {
          code: 'PGRST106',
          details: null,
          hint: 'Only the following schemas are exposed: public, graphql_public',
          message: 'Invalid schema: storage',
        },
      },
    });

    const report = await collectBackendCostReport(db.client as never, now);

    expect(report.status).toBe('warning');
    expect(report.storageGrowth).toEqual({
      recentObjectCount: 0,
      recentBytes: 0,
      largestObjectBytes: 0,
      bytesByBucket: {},
      objectsByBucket: {},
    });
    // This fixture client exposes neither the storage schema nor the
    // operational-growth/upload-health RPCs, so all three measurements degrade
    // to a warning while the rest of the report still succeeds.
    expect(report.issues).toEqual([
      expect.objectContaining({
        severity: 'warning',
        code: 'STORAGE_GROWTH_UNAVAILABLE',
      }),
      expect.objectContaining({
        severity: 'warning',
        code: 'OPERATIONAL_TABLE_GROWTH_UNAVAILABLE',
      }),
      expect.objectContaining({
        severity: 'warning',
        code: 'UPLOAD_CAPACITY_HEALTH_UNAVAILABLE',
      }),
    ]);
    expect(report.operationalTableGrowth).toBeNull();
    expect(report.uploadCapacityHealth).toBeNull();
  });

  it('applies configurable budget thresholds for spend, quote pressure, media reads, failed paid generations, and storage growth', async () => {
    const now = new Date('2026-06-22T10:00:00.000Z');
    const db = createClient({
      generations: {
        error: null,
        data: [
          {
            status: 'succeeded',
            model: 'nano-banana-2',
            cost: 51,
            created_at: '2026-06-22T09:55:00.000Z',
            output_url: 'generated_images/user/image-1.png',
          },
          {
            status: 'failed',
            model: 'veo-3.1',
            cost: 7,
            created_at: '2026-06-22T09:40:00.000Z',
            output_url: null,
          },
        ],
      },
      ai_usage_events: {
        error: null,
        data: [
          {
            feature: 'workflow_blueprint',
            status: 'succeeded',
            cost: 11,
            created_at: '2026-06-22T09:35:00.000Z',
          },
        ],
      },
      provider_dependency_events: {
        error: null,
        data: [],
      },
      backend_rate_limits: {
        error: null,
        data: [
          {
            scope: 'generation-model:quote',
            request_count: 8,
            window_start: '2026-06-22T09:50:00.000Z',
            updated_at: '2026-06-22T09:55:00.000Z',
          },
          {
            scope: 'media-read:sign',
            request_count: 9,
            window_start: '2026-06-22T09:30:00.000Z',
            updated_at: '2026-06-22T09:35:00.000Z',
          },
        ],
      },
      'storage.objects': {
        error: null,
        data: [
          {
            bucket_id: 'generated_images',
            name: 'user/image-1.png',
            metadata: { size: 6_000 },
            created_at: '2026-06-22T09:59:00.000Z',
          },
        ],
      },
    });

    const report = await collectBackendCostReport(db.client as never, now, {
      budgetPolicy: {
        generationCreditCostWarning: 50,
        generationCreditCostDegraded: 100,
        aiUsageCreditCostWarning: 10,
        aiUsageCreditCostDegraded: 20,
        failedPaidGenerationDegradedCredits: 5,
        failedPaidGenerationDegradedCount: 1,
        quoteRequestsWarning: 5,
        quoteRequestsDegraded: 20,
        mediaReadRequestsWarning: 8,
        mediaReadRequestsDegraded: 30,
        storageGrowthWarningBytes: 5_000,
        storageGrowthDegradedBytes: 10_000,
      },
    });

    expect(report.budgetPolicy).toMatchObject({
      generationCreditCostWarning: 50,
      generationCreditCostDegraded: 100,
      aiUsageCreditCostWarning: 10,
      aiUsageCreditCostDegraded: 20,
      failedPaidGenerationDegradedCredits: 5,
      failedPaidGenerationDegradedCount: 1,
      quoteRequestsWarning: 5,
      quoteRequestsDegraded: 20,
      mediaReadRequestsWarning: 8,
      mediaReadRequestsDegraded: 30,
      storageGrowthWarningBytes: 5_000,
      storageGrowthDegradedBytes: 10_000,
    });
    expect(report.status).toBe('degraded');
    expect(report.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'GENERATION_SPEND_ELEVATED', severity: 'warning' }),
      expect.objectContaining({ code: 'AI_USAGE_SPEND_ELEVATED', severity: 'warning' }),
      expect.objectContaining({ code: 'FAILED_PAID_GENERATION_SPIKE', severity: 'degraded' }),
      expect.objectContaining({ code: 'QUOTE_PRESSURE_ELEVATED', severity: 'warning' }),
      expect.objectContaining({ code: 'MEDIA_READ_PRESSURE_ELEVATED', severity: 'warning' }),
      expect.objectContaining({ code: 'STORAGE_GROWTH_ELEVATED', severity: 'warning' }),
    ]));
  });

  describe('a model that refuses is not a failing one', () => {
    const now = new Date('2026-12-30T10:00:00.000Z');
    const COPYRIGHT = describeProviderFailure('The request failed because the output video may be related to copyright restrictions.');
    const failed = (cost: number, error_message: string | null) => ({
      status: 'failed', model: 'seedance-2-mini', cost, created_at: '2026-12-30T09:00:00.000Z', output_url: null, error_message,
    });
    const times = <T,>(count: number, value: T) => Array.from({ length: count }, () => value);
    const report = (generations: ReturnType<typeof failed>[], options = {}) => {
      const empty = { data: [], error: null };
      const db = createClient({
        generations: { data: generations, error: null },
        ai_usage_events: empty,
        provider_dependency_events: empty,
        backend_rate_limits: empty,
        'storage.objects': empty,
      });
      return collectBackendCostReport(db.client as never, now, { environment: { NODE_ENV: 'test' }, ...options });
    };
    const codes = (result: Awaited<ReturnType<typeof report>>) => Object.fromEntries(
      result.issues.filter((issue) => /GENERATION/.test(issue.code)).map((issue) => [issue.code, issue.severity]),
    );

    // A refused run was refunded, and its model works. Counted as failures, one
    // model's refusals can hold the alarm red over real ones.
    it('counts refusals of every kind apart, ours included, and only warns of them', async () => {
      const result = await report([
        ...times(30, failed(19, COPYRIGHT)),
        ...times(5, failed(59, 'Generation failed because the content includes sensitive information.')),
        failed(177, describeProviderFailure("The request failed because the input image 'content[0]' may contain real person.")),
        failed(8, GENERATION_PROMPT_BLOCKED_MESSAGE),
        failed(24, 'Internal Error'),
      ]);

      expect(result.generationSpend).toMatchObject({
        failedPaidCount: 38, failedPaidCreditCost: 1074, refusedPaidCount: 37, refusedPaidCreditCost: 1050,
      });
      expect(codes(result)).toEqual({ FAILED_PAID_GENERATIONS: 'warning', PROVIDER_REFUSED_GENERATIONS: 'warning' });
      expect(result.issues.find((issue) => issue.code === 'FAILED_PAID_GENERATIONS')?.message).toMatch(/^1 paid generation/);
      expect(result.issues.find((issue) => issue.code === 'PROVIDER_REFUSED_GENERATIONS')?.message)
        .toBe('37 paid generation(s) were refused by a content check in the report window; their 1050 credits were refunded.');
    });

    // One 4K Kling run holds 531 credits: by credits alone, a single file Kie
    // could not fetch held the alarm red for a day.
    it('does not call one dear failure a spike', async () => {
      expect(codes(await report([failed(531, 'File fetch failed. Check access settings or use our File Upload API instead.')])))
        .toEqual({ FAILED_PAID_GENERATIONS: 'warning' });
      expect(codes(await report(times(4, failed(177, 'Internal Error'))))).toEqual({ FAILED_PAID_GENERATIONS: 'warning' });
    });

    it('still degrades on five failures that hold the credits, whatever was refused beside them', async () => {
      const result = await report([...times(5, failed(24, 'Internal Error')), ...times(9, failed(19, COPYRIGHT))]);

      expect(codes(result)).toEqual({ FAILED_PAID_GENERATION_SPIKE: 'degraded', PROVIDER_REFUSED_GENERATIONS: 'warning' });
      expect(result.issues.find((issue) => issue.code === 'FAILED_PAID_GENERATION_SPIKE')?.message)
        .toBe('5 paid generations failed in the report window, holding 120 credits; refusals are counted apart.');
      // Five cheap ones stay a warning, as they were.
      expect(codes(await report(times(5, failed(6, 'Internal Error'))))).toEqual({ FAILED_PAID_GENERATIONS: 'warning' });
    });

    it('counts a failure with no reason, or one it cannot read, as a failure', async () => {
      expect(codes(await report(times(5, failed(40, null))))).toEqual({ FAILED_PAID_GENERATION_SPIKE: 'degraded' });
    });

    it('takes both limits from the environment', async () => {
      expect(codes(await report(times(2, failed(10, 'Internal Error')), {
        environment: {
          NODE_ENV: 'test',
          BACKEND_BUDGET_FAILED_PAID_GENERATIONS_DEGRADED: '2',
          BACKEND_BUDGET_FAILED_PAID_GENERATION_CREDITS_DEGRADED: '20',
        },
      }))).toEqual({ FAILED_PAID_GENERATION_SPIKE: 'degraded' });
    });
  });

  it('says so when a source was capped, instead of reporting a sample as the population', async () => {
    // The failure this prevents is the report getting *more* optimistic as
    // traffic grows: past the cap every figure silently became a lower bound
    // with nothing anywhere indicating it.
    const now = new Date('2026-08-08T10:00:00.000Z');
    const overflowing = Array.from({ length: 5_001 }, (_, index) => ({
      status: 'succeeded',
      model: 'nano-banana-2',
      cost: 1,
      created_at: '2026-08-08T09:00:00.000Z',
      output_url: `generated_images/user/image-${index}.png`,
    }));
    const db = createClient({
      generations: { error: null, data: overflowing },
      ai_usage_events: { error: null, data: [] },
      provider_dependency_events: { error: null, data: [] },
      backend_rate_limits: { error: null, data: [] },
      'storage.objects': { error: null, data: [] },
    });

    const report = await collectBackendCostReport(db.client as never, now);

    expect(report.sampling.truncated).toBe(true);
    expect(report.sampling.sources).toEqual(expect.arrayContaining([
      { source: 'generations', rows: 5_000, truncated: true },
      { source: 'ai_usage_events', rows: 0, truncated: false },
    ]));
    // The extra probe row is dropped rather than counted, so totals stay
    // consistent with the cap the report reports.
    expect(report.generationSpend.recentRuns).toBe(5_000);
    expect(report.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'COST_REPORT_TRUNCATED', severity: 'warning' }),
    ]));
  });

  it('labels the provider event population so nothing computes a failure rate from it', async () => {
    // provider-fetch persists an event only for failures and slow calls, so
    // failedCount / recentEvents approaches 1 however healthy the provider is.
    const now = new Date('2026-08-08T10:00:00.000Z');
    const db = createClient({
      generations: { error: null, data: [] },
      ai_usage_events: { error: null, data: [] },
      provider_dependency_events: {
        error: null,
        data: [{
          service_name: 'kie',
          outcome: 'error',
          duration_ms: 900,
          created_at: '2026-08-08T09:30:00.000Z',
          model_id: 'veo-3.1',
        }],
      },
      backend_rate_limits: { error: null, data: [] },
      'storage.objects': { error: null, data: [] },
    });

    const report = await collectBackendCostReport(db.client as never, now);

    expect(report.providerDependencies.population).toBe('failures-and-slow-calls');
    expect(report.providerDependencies.recentEvents).toBe(1);
    expect(report.providerDependencies.failedCount).toBe(1);
    // No counter table in this fixture: the report must say null, not zero — a
    // zero denominator would read as "no attempts" rather than "unknown".
    expect(report.providerDependencies.recentAttempts).toBeNull();
    expect(report.providerDependencies.attemptsByService).toBeNull();
  });

  it('sums the attempt counters into the failure-rate denominator', async () => {
    const now = new Date('2026-08-08T10:00:00.000Z');
    const db = createClient({
      generations: { error: null, data: [] },
      ai_usage_events: { error: null, data: [] },
      provider_dependency_events: {
        error: null,
        data: [{
          service_name: 'kie',
          outcome: 'error',
          duration_ms: 900,
          created_at: '2026-08-08T09:30:00.000Z',
          model_id: 'veo-3.1',
        }],
      },
      backend_rate_limits: { error: null, data: [] },
      'storage.objects': { error: null, data: [] },
      provider_fetch_attempt_counters: {
        error: null,
        data: [
          { service_name: 'kie', attempt_count: 40 },
          { service_name: 'kie', attempt_count: 8 },
          { service_name: 'razorpay', attempt_count: 5 },
        ],
      },
    });

    const report = await collectBackendCostReport(db.client as never, now);

    // failedCount / recentAttempts is now a real rate: 1 failure over 48 kie
    // attempts, not 1 over 1.
    expect(report.providerDependencies.recentAttempts).toBe(53);
    expect(report.providerDependencies.attemptsByService).toEqual({ kie: 48, razorpay: 5 });
    expect(report.providerDependencies.failedCount).toBe(1);
  });
});
