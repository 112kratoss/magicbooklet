import { describe, expect, it, vi } from 'vitest';

import { buildBackendAlertSummary } from '@/lib/backend-alerts';
import type { BackendCostReport } from '@/lib/backend-cost-report';
import type { BackendHealth } from '@/lib/backend-health';
import type { BackendModerationHealth } from '@/lib/backend-moderation-health';
import { BackendAlertDeliveryError } from '@/lib/backend-alert-delivery-error';
import {
  deliverBackendAlerts,
  hasConfiguredBackendAlertDelivery,
} from '@/lib/backend-alert-delivery';

const healthyBackend = {
  status: 'ok',
  checkedAt: '2026-06-23T10:00:00.000Z',
  buildId: 'build-123',
  issues: [],
} as unknown as BackendHealth;

const quietCosts = {
  status: 'ok',
  checkedAt: '2026-06-23T10:00:00.000Z',
  window: { recentHours: 24, since: '2026-06-22T10:00:00.000Z' },
  issues: [],
} as unknown as BackendCostReport;

const quietModeration = {
  status: 'ok',
  queue: {
    totalOpenCount: 0,
    oldestAgeMinutes: null,
  },
  issues: [],
} as unknown as BackendModerationHealth;

/**
 * `NodeJS.ProcessEnv` types NODE_ENV as required, so a bare `{}` or a
 * single-key object is not a valid env. These fixtures only care about the
 * alert-delivery URL, so this fills in the rest rather than asserting a
 * partial env the type does not allow.
 */
function env(overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { NODE_ENV: 'test', ...overrides };
}

describe('backend alert delivery', () => {
  it('treats alert delivery as unconfigured without a destination URL', () => {
    expect(hasConfiguredBackendAlertDelivery(env())).toBe(false);
    expect(hasConfiguredBackendAlertDelivery(env({
      BACKEND_ALERT_DELIVERY_URL: ' https://alerts.example.com/hooks/backend ',
    }))).toBe(true);
  });

  it('does not post ok summaries by default', async () => {
    const fetcher = vi.fn<typeof fetch>();
    const summary = buildBackendAlertSummary({
      health: healthyBackend,
      costs: quietCosts,
      moderation: quietModeration,
      checkedAt: '2026-06-23T10:01:00.000Z',
    });

    const result = await deliverBackendAlerts({ service: 'supabase' } as never, {
      collectAlerts: vi.fn(async () => summary),
      environment: env({
        BACKEND_ALERT_DELIVERY_URL: 'https://alerts.example.com/hooks/backend',
      }),
      fetcher,
    });

    expect(result).toMatchObject({
      configured: true,
      delivered: false,
      reason: 'no_alerts',
      alertStatus: 'ok',
      alertCount: 0,
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('posts degraded summaries to the configured alert destination', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => new Response('{}', { status: 202 }));
    const summary = buildBackendAlertSummary({
      health: {
        ...healthyBackend,
        status: 'degraded',
        issues: [{
          severity: 'degraded',
          code: 'JOB_STALE',
          message: 'backend-alert-delivery has not run recently.',
        }],
      },
      costs: quietCosts,
      moderation: quietModeration,
      checkedAt: '2026-06-23T10:02:00.000Z',
    });

    const result = await deliverBackendAlerts({ service: 'supabase' } as never, {
      collectAlerts: vi.fn(async () => summary),
      environment: env({
        BACKEND_ALERT_DELIVERY_URL: 'https://alerts.example.com/hooks/backend',
        BACKEND_ALERT_DELIVERY_AUTH_HEADER: 'Bearer alert-secret',
      }),
      fetcher: fetcher as unknown as typeof fetch,
    });

    expect(result).toMatchObject({
      configured: true,
      delivered: true,
      alertStatus: 'degraded',
      alertCount: 1,
      destinationHost: 'alerts.example.com',
      responseStatus: 202,
      dedupeKey: 'backend-alerts:degraded:JOB_STALE',
    });
    expect(fetcher).toHaveBeenCalledWith(
      'https://alerts.example.com/hooks/backend',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('"backend_alerts"'),
      }),
    );
    const request = fetcher.mock.calls[0][1] as RequestInit;
    const headers = new Headers(request.headers);
    expect(headers.get('authorization')).toBe('Bearer alert-secret');
    expect(headers.get('content-type')).toBe('application/json');
    expect(headers.get('x-magicbooklet-alert-status')).toBe('degraded');
    expect(headers.get('x-magicbooklet-alert-dedupe-key')).toBe('backend-alerts:degraded:JOB_STALE');
  });

  it('fails delivery when the destination returns an error status', async () => {
    const fetcher = vi.fn(async () => new Response('nope', { status: 500 }));
    const summary = buildBackendAlertSummary({
      health: {
        ...healthyBackend,
        status: 'warning',
        issues: [{
          severity: 'warning',
          code: 'PROVIDER_DEPENDENCY_FAILURES',
          message: 'Provider failures exceeded the warning threshold.',
        }],
      },
      costs: quietCosts,
      moderation: quietModeration,
      checkedAt: '2026-06-23T10:03:00.000Z',
    });

    await expect(deliverBackendAlerts({ service: 'supabase' } as never, {
      collectAlerts: vi.fn(async () => summary),
      environment: env({
        BACKEND_ALERT_DELIVERY_URL: 'https://alerts.example.com/hooks/backend',
      }),
      fetcher: fetcher as unknown as typeof fetch,
    })).rejects.toThrow('Backend alert delivery failed with status 500.');
  });
});

describe('backend alerts on the owner\'s phone', () => {
  const OWNER = '11111111-1111-4111-8111-111111111111';
  const EXPO = 'https://exp.host/--/api/v2/push/send';
  const T0 = Date.parse('2026-12-30T10:00:00.000Z');
  const hours = (count: number) => new Date(T0 + count * 3_600_000);

  type Told = { summary: unknown } | 'unreadable' | null;
  /** The account's devices, and the job's newest stored summary: all that the push reads. */
  function database(last: Told, tokens: string[] = ['ExponentPushToken[phone]']) {
    const reads: Array<{ table: string; filters: Array<[string, unknown]> }> = [];
    const from = (table: string) => {
      const read = { table, filters: [] as Array<[string, unknown]> };
      reads.push(read);
      const answer = table === 'mobile_push_tokens'
        ? { data: tokens.map((expo_push_token) => ({ id: expo_push_token, expo_push_token, platform: 'ios' })), error: null }
        : last === 'unreadable' ? { data: null, error: { message: 'canceling statement due to statement timeout' } } : { data: last ? [last] : [], error: null };
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => { read.filters.push([column, value]); return query; },
        not: () => query,
        order: () => query,
        limit: () => query,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer).then(resolve),
      };
      return query;
    };
    return { client: { from } as never, reads };
  }

  const issue = (code: string, severity: 'warning' | 'degraded' = 'degraded', message = `${code} message.`) => ({ severity, code, message });
  const summaryOf = (issues: ReturnType<typeof issue>[], now: Date) => buildBackendAlertSummary({
    health: {
      ...healthyBackend,
      status: issues.some((entry) => entry.severity === 'degraded') ? 'degraded' : issues.length ? 'warning' : 'ok',
      issues,
    } as never,
    costs: quietCosts,
    moderation: quietModeration,
    checkedAt: now.toISOString(),
  });
  const expo = (answer: () => unknown = () => ({ status: 'ok', id: 'ticket' })) => vi.fn<typeof fetch>(async (_url, init) => (
    new Response(JSON.stringify({ data: (JSON.parse(String(init?.body)) as unknown[]).map(answer) }), { status: 200 })
  ));
  /** When each problem was told, under its code alone: it is kept under the code and a digest of what it names. */
  const toldAt = (result: { phone?: { toldAt: Record<string, string> } }) => Object.fromEntries(
    Object.entries(result.phone?.toldAt ?? {}).map(([key, at]) => [key.replace(/:[0-9a-f]{12}$/, ''), at]),
  );
  const messages = (fetcher: ReturnType<typeof expo>) => fetcher.mock.calls
    .flatMap(([, init]) => JSON.parse(String(init?.body)) as Array<{ to: string; title: string; body: string }>);

  async function run(issues: ReturnType<typeof issue>[], {
    last = null, now = hours(0), fetcher = expo(), tokens, url,
  }: { last?: Told; now?: Date; fetcher?: ReturnType<typeof expo>; tokens?: string[]; url?: string } = {}) {
    const db = database(last, tokens);
    const result = await deliverBackendAlerts(db.client, {
      collectAlerts: vi.fn(async () => summaryOf(issues, now)),
      environment: env({ BACKEND_ALERT_PUSH_USER_ID: ` ${OWNER} `, ...(url ? { BACKEND_ALERT_DELIVERY_URL: url } : {}) }),
      fetcher: fetcher as unknown as typeof fetch,
      now,
    });
    return { result, fetcher, reads: db.reads };
  }

  it('is a destination of its own', () => {
    expect(hasConfiguredBackendAlertDelivery(env({ BACKEND_ALERT_PUSH_USER_ID: OWNER }))).toBe(true);
    expect(hasConfiguredBackendAlertDelivery(env({ BACKEND_ALERT_PUSH_USER_ID: '  ' }))).toBe(false);
  });

  it('tells every device of the account about a degraded alert, in the console\'s words', async () => {
    const { result, fetcher, reads } = await run([issue('JOB_LATEST_RUN_FAILED'), issue('PAYMENT_CAPTURE_UNMATCHED'), issue('MEDIA_RENDITION_FAILURES', 'warning')], {
      tokens: ['ExponentPushToken[one]', 'ExponentPushToken[two]'],
    });

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toBe(EXPO);
    expect(messages(fetcher).map((message) => message.to)).toEqual(['ExponentPushToken[one]', 'ExponentPushToken[two]']);
    expect(messages(fetcher)[0].title).toBe('Magic Booklet: 2 problems need a look');
    expect(messages(fetcher)[0].body).toContain('A payment was taken and gave nothing');
    expect(messages(fetcher)[0].body).not.toMatch(/PAYMENT_CAPTURE_UNMATCHED|lighter copy/);
    expect(reads.find((read) => read.table === 'mobile_push_tokens')?.filters).toEqual([['user_id', OWNER], ['is_active', true]]);
    expect(result).toMatchObject({
      configured: true,
      delivered: true,
      alertStatus: 'degraded',
      phone: { devices: 2 },
    });
    expect(toldAt(result)).toEqual({ JOB_LATEST_RUN_FAILED: hours(0).toISOString(), PAYMENT_CAPTURE_UNMATCHED: hours(0).toISOString() });
  });

  it('says one problem and its next step, with the alert\'s own words only where the step needs the name in them', async () => {
    const payment = await run([issue('PAYMENT_CAPTURE_UNMATCHED', 'degraded', '1 captured payment gave nothing: pay_$&1.')]);
    expect(messages(payment.fetcher)[0]).toMatchObject({
      title: 'A payment was taken and gave nothing',
      body: '1 captured payment gave nothing: pay_$&1. Find it in Razorpay, then credit or refund the person.',
    });

    const probe = await run([issue('SHELL_POST_PROBE_FAILED', 'degraded', 'Orphaned shell posts could not be counted (permission denied for table posts).')]);
    expect(messages(probe.fetcher)[0].title).toBe('The check for empty posts could not run');
    expect(messages(probe.fetcher)[0].body).not.toMatch(/permission denied/);
  });

  it('stays quiet about warnings, some of which are always there', async () => {
    const { result, fetcher } = await run([issue('MEDIA_RENDITION_FAILURES', 'warning')]);

    expect(fetcher).not.toHaveBeenCalled();
    expect(result).toMatchObject({ delivered: false, alertStatus: 'warning', phone: { toldAt: {} } });
  });

  // The job runs every half hour, and an alert can stay up for days.
  it('tells each problem once in twelve hours, and a new one beside it at once', async () => {
    const first = (await run([issue('JOB_STALE_SUCCESS')])).result;

    const again = await run([issue('JOB_STALE_SUCCESS')], { last: { summary: first }, now: hours(0.5) });
    expect(again.fetcher).not.toHaveBeenCalled();
    expect(again.result.delivered).toBe(false);
    expect(toldAt(again.result)).toEqual({ JOB_STALE_SUCCESS: hours(0).toISOString() });

    // Gone and back within the hours: still told, so one that comes and goes cannot ring all day.
    const quiet = await run([], { last: { summary: again.result }, now: hours(1) });
    expect(quiet.result.reason).toBe('no_alerts');
    expect(toldAt(quiet.result)).toEqual({ JOB_STALE_SUCCESS: hours(0).toISOString() });

    const joined = await run([issue('JOB_STALE_SUCCESS'), issue('PAYMENT_CAPTURE_UNMATCHED')], { last: { summary: quiet.result }, now: hours(1.5) });
    expect(messages(joined.fetcher).map((message) => message.title)).toEqual(['A payment was taken and gave nothing']);

    const reminded = await run([issue('JOB_STALE_SUCCESS'), issue('PAYMENT_CAPTURE_UNMATCHED')], { last: { summary: joined.result }, now: hours(12) });
    expect(messages(reminded.fetcher)).toHaveLength(1);
    expect(messages(reminded.fetcher)[0].title).not.toBe('A payment was taken and gave nothing');
    expect(toldAt(reminded.result)).toEqual({
      JOB_STALE_SUCCESS: hours(12).toISOString(),
      PAYMENT_CAPTURE_UNMATCHED: hours(1.5).toISOString(),
    });
  });

  // Many codes are shared: a second job failing, or another model, is news.
  it.each([
    ['another job', 'JOB_LATEST_RUN_FAILED', 'feed-maintenance latest run failed.', 'feed-maintenance latest run failed.', 'generation-completions latest run failed.'],
    [
      'another model', 'PROVIDER_MODEL_ERROR_RATE_DEGRADED',
      'Model kling-4.5-preview failed 12 of 30 call(s) (40%) in the report window.',
      'Model kling-4.5-preview failed 1,013 of 2,031 call(s) (50%) in the report window.',
      'Model kling-4.0 failed 12 of 30 call(s) (40%) in the report window.',
    ],
    [
      'another payment', 'PAYMENT_CAPTURE_UNMATCHED',
      '2 captured payment(s) credited nothing: pay_A1 (credits, no_order), pay_B2 (bundle, no_order).',
      '2 captured payment(s) credited nothing: pay_B2 (bundle, no_order), pay_A1 (credits, no_order).',
      '3 captured payment(s) credited nothing: pay_C3 (credits, no_order), pay_B2 (bundle, no_order), pay_A1 (credits, no_order).',
    ],
  ])('tells of %s under a code it has told of, and not of the same one with other figures', async (_label, code, first, sameAgain, other) => {
    const told = await run([issue(code, 'degraded', first)]);

    const same = await run([issue(code, 'degraded', sameAgain)], { last: { summary: told.result }, now: hours(1) });
    expect(same.fetcher).not.toHaveBeenCalled();

    const both = await run([issue(code, 'degraded', sameAgain), issue(code, 'degraded', other)], { last: { summary: same.result }, now: hours(1.5) });
    expect(messages(both.fetcher)).toHaveLength(1);
    expect(messages(both.fetcher)[0].title).not.toMatch(/problems need a look/);
    expect(Object.values(both.result.phone!.toldAt).sort()).toEqual([hours(0).toISOString(), hours(1.5).toISOString()]);
  });

  it.each([
    ['its error reads another way', 'SHELL_POST_PROBE_FAILED',
      'Orphaned shell posts could not be counted (canceling statement due to statement timeout).',
      'Orphaned shell posts could not be counted (<html>Bad gateway, ray 8f2a1c9d).'],
    ['health and the cost report both raise it', 'PROVIDER_DEPENDENCY_FAILURE_SPIKE',
      '6 provider dependency failure(s) were recorded in the last 60 minutes.',
      '6 provider dependency failure(s) were recorded in the report window.'],
  ])('tells a problem once when %s', async (_label, code, first, second) => {
    const both = await run([issue(code, 'degraded', first), issue(code, 'degraded', second)]);
    expect(messages(both.fetcher)[0].title).not.toMatch(/problems need a look/);

    const later = await run([issue(code, 'degraded', second)], { last: { summary: both.result }, now: hours(0.5) });
    expect(later.fetcher).not.toHaveBeenCalled();
  });

  it('counts two problems that the console words the same', async () => {
    const failing = (model: string) => issue('PROVIDER_MODEL_ERROR_RATE_DEGRADED', 'degraded', `Model ${model} failed 12 of 30 call(s) (40%) in the report window.`);
    const { fetcher } = await run([failing('kling-4.5-preview'), failing('kling-4.0'), issue('PAYMENT_CAPTURE_UNMATCHED')]);

    expect(messages(fetcher)[0]).toMatchObject({
      title: 'Magic Booklet: 3 problems need a look',
      body: '• A model is failing a lot (2)\n• A payment was taken and gave nothing',
    });
  });

  it('names six problems in a push, and the rest in the next one', async () => {
    const outage = [
      ...['feed-maintenance', 'generation-completions', 'media-preview-repair', 'mobile-push-receipts', 'referral-rewards']
        .map((job) => issue('JOB_LATEST_RUN_FAILED', 'degraded', `${job} latest run failed.`)),
      issue('GENERATION_STALLED_ACTIVE'), issue('PAYMENT_CAPTURE_UNMATCHED'), issue('MODERATION_QUEUE_AGE_SLO_BREACH'),
    ];
    const first = await run(outage);
    expect(messages(first.fetcher)[0].title).toBe('Magic Booklet: 8 problems need a look');
    expect(messages(first.fetcher)[0].body.split('\n')).toHaveLength(7);
    expect(messages(first.fetcher)[0].body).toMatch(/…and 2 more$/);

    const second = await run(outage, { last: { summary: first.result }, now: hours(0.5) });
    expect(messages(second.fetcher)[0].body).toBe('• A payment was taken and gave nothing\n• A report has waited for more than a day');
    const third = await run(outage, { last: { summary: second.result }, now: hours(1) });
    expect(third.fetcher).not.toHaveBeenCalled();
  });

  it('says it when it cannot read what it has said, and keeps the run good', async () => {
    const { result, fetcher } = await run([issue('JOB_STALE_SUCCESS')], { last: 'unreadable' });

    expect(messages(fetcher)).toHaveLength(1);
    expect(result).toMatchObject({ configured: true, delivered: true });
    expect(toldAt(result)).toEqual({ JOB_STALE_SUCCESS: hours(0).toISOString() });
  });

  // A failed run is a backend health issue, and the release gate refuses every
  // release on one: a signed-out phone must not do that. GitHub still hears.
  it.each([
    [
      'Expo turns it down',
      expo(() => ({ status: 'error', message: '"ExponentPushToken[phone]" is not a registered push notification recipient', details: { error: 'DeviceNotRegistered' } })),
      undefined, /^a device is not a registered push notification recipient$/,
    ],
    ['the account has no device', expo(), [], /no phone/i],
    ['Expo refuses the request', vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ errors: [{ message: 'bad request' }] }), { status: 400 })), undefined, /bad request/],
  ])('keeps the run good and tries again next time when %s', async (_label, fetcher, tokens, error) => {
    const { result } = await run([issue('JOB_STALE_SUCCESS')], { fetcher: fetcher as ReturnType<typeof expo>, tokens });

    expect(result).toMatchObject({ configured: true, delivered: false, phone: { toldAt: {} } });
    expect(result.phone?.error).toMatch(error);
    const next = await run([issue('JOB_STALE_SUCCESS')], { last: { summary: result }, now: hours(0.5) });
    expect(next.fetcher).toHaveBeenCalledTimes(1);
  });

  it('leaves the webhook as it was: every summary, whatever the phone was told', async () => {
    const url = 'https://alerts.example.com/hooks/backend';
    const fetcher = vi.fn<typeof fetch>(async (target, init) => (String(target) === url
      ? new Response('{}', { status: 202 })
      : new Response(JSON.stringify({ data: (JSON.parse(String(init?.body)) as unknown[]).map(() => ({ status: 'ok' })) }), { status: 200 })));
    const first = await run([issue('JOB_STALE_SUCCESS')], { url, fetcher: fetcher as ReturnType<typeof expo> });
    expect(fetcher.mock.calls.map(([target]) => String(target)).sort()).toEqual([url, EXPO]);

    fetcher.mockClear();
    const second = await run([issue('JOB_STALE_SUCCESS')], { url, fetcher: fetcher as ReturnType<typeof expo>, last: { summary: first.result }, now: hours(0.5) });
    expect(fetcher.mock.calls.map(([target]) => String(target))).toEqual([url]);
    expect(second.result).toMatchObject({ delivered: true, destinationHost: 'alerts.example.com', responseStatus: 202 });
  });

  // The run fails, as it always did, and keeps its summary (backend-job-executions.ts).
  it('remembers what the phone was told when the webhook does not answer', async () => {
    const url = 'https://alerts.example.com/hooks/backend';
    const fetcher = vi.fn<typeof fetch>(async (target, init) => (String(target) === url
      ? new Response('down', { status: 503 })
      : new Response(JSON.stringify({ data: (JSON.parse(String(init?.body)) as unknown[]).map(() => ({ status: 'ok' })) }), { status: 200 })));
    const error = await run([issue('JOB_STALE_SUCCESS')], { url, fetcher: fetcher as ReturnType<typeof expo> })
      .then(() => null, (reason: unknown) => reason);

    expect(error).toBeInstanceOf(BackendAlertDeliveryError);
    const { summary, message } = error as BackendAlertDeliveryError;
    expect(message).toBe('Backend alert delivery failed with status 503.');
    expect(summary).toMatchObject({ delivered: false, phone: { devices: 1 } });

    const next = await run([issue('JOB_STALE_SUCCESS')], { last: { summary }, now: hours(0.5) });
    expect(next.fetcher).not.toHaveBeenCalled();
  });
});
