import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { adminAlertWords } from '@/lib/admin-alert-words';
import { ADMIN_WINDOWS } from '@/lib/admin-filter-params';
import { ADMIN_GENERATION_STATUSES } from '@/lib/admin-generations-service';
import { adminJobTitle } from '@/lib/admin-job-words';
import { ADMIN_REVENUE_ORDER_VIEWS } from '@/lib/admin-revenue-service';
import { ADMIN_JOB_RUN_VIEWS } from '@/lib/admin-system-service';
import { BACKEND_JOB_REGISTRY } from '@/lib/backend-jobs';

/** Every file that raises an alert. */
const SOURCES = [
  'backend-health',
  'backend-cost-report',
  'backend-moderation-health',
  'upload-capacity-health',
  'operational-table-growth',
  'feed-retention-lag',
  'backend-queue-age',
  'kie-account-balance-alert',
  'payment-capture-anomalies',
  'generation-output-import-alert',
];

/** Settings these files read, which are written as a code is. */
const SETTINGS = /^(BACKEND_BUDGET_|KIE_BALANCE_ALERT_CREDITS$)/;

const readSource = (source: string) => readFileSync(path.join(process.cwd(), 'src/lib', `${source}.ts`), 'utf8');

const codesIn = (source: string) => [...new Set(
  [...readSource(source).matchAll(/'([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)'/g)].map((match) => match[1]),
)].filter((code) => !SETTINGS.test(code));

const CODES = [...new Set(SOURCES.flatMap(codesIn))];
const SEVERITIES = ['warning', 'degraded'] as const;
const OWN_MESSAGE = 'The message the alert came with.';

describe('adminAlertWords', () => {
  it.each(SOURCES)('finds the alerts %s raises', (source) => {
    expect(codesIn(source).length).toBeGreaterThan(0);
  });

  it.each(CODES)('says %s in words, not in code', (code) => {
    for (const severity of SEVERITIES) {
      const words = adminAlertWords({ code, severity, message: OWN_MESSAGE });
      expect(words.next, `${code} has no words in admin-alert-words.ts`).not.toBe(OWN_MESSAGE);
      expect(`${words.title} ${words.next}`).not.toMatch(/_|[A-Z]{4,}/);
      expect(words.next).toMatch(/\.$/);
    }
  });

  it.each(CODES)('sends %s only to a page and a filter that exist', (code) => {
    for (const severity of SEVERITIES) {
      const { href } = adminAlertWords({ code, severity, message: 'generation-completions latest run failed.' });
      if (!href) continue;
      const { pathname, searchParams } = new URL(href, 'https://console.invalid');
      const page = pathname.replace('/admin', 'src/app/admin/(console)');
      expect(existsSync(path.join(process.cwd(), page, 'page.tsx')), href).toBe(true);
      const offered: Record<string, readonly string[]> = {
        status: ADMIN_GENERATION_STATUSES, when: ADMIN_WINDOWS, show: ADMIN_REVENUE_ORDER_VIEWS, runs: ADMIN_JOB_RUN_VIEWS,
        job: BACKEND_JOB_REGISTRY.map((job) => job.name),
      };
      for (const [name, value] of searchParams) expect(offered[name], href).toContain(value);
    }
  });

  it('asks nothing of anyone only where nothing is needed', () => {
    const forNobody = CODES.filter((code) => SEVERITIES.some((severity) => (
      adminAlertWords({ code, severity, message: OWN_MESSAGE }).who === 'nobody'
    )));
    expect(forNobody.sort()).toEqual([
      'MEDIA_RENDITION_FAILURES',
      'PROVIDER_DEPENDENCY_FAILURES',
      'PROVIDER_DEPENDENCY_SLOW_CALLS',
      'UPLOAD_RECLAIM_BACKLOG',
      'UPLOAD_RECLAIM_WITHHELD',
    ]);
  });

  it('says the same of alerts it titles alike, since the Overview draws those as one', () => {
    const said = new Map<string, unknown>();
    for (const code of CODES) {
      for (const severity of SEVERITIES) {
        const { title, ...rest } = adminAlertWords({ code, severity, message: OWN_MESSAGE });
        expect(said.get(title) ?? rest, code).toEqual(rest);
        said.set(title, rest);
      }
    }
  });

  it('names a job by what it does', () => {
    expect(adminAlertWords({
      code: 'JOB_LATEST_RUN_FAILED',
      severity: 'degraded',
      message: 'generation-completions latest run failed.',
    })).toMatchObject({
      title: '“Collect finished generations” failed the last time it ran',
      who: 'developer',
      href: '/admin/system?runs=failed&job=generation-completions#runs',
    });
  });

  it('names every queue by what waits in it', () => {
    const queues = [...readSource('backend-queue-age').matchAll(/^\s+queue: '([a-z_]+)'/gm)].map((match) => match[1]);
    expect(queues.length).toBeGreaterThan(0);
    for (const queue of queues) {
      const { title } = adminAlertWords({
        code: 'QUEUE_AGE_NOT_DRAINING',
        severity: 'degraded',
        message: `${queue} has work waiting 61 minute(s), past its 20-minute SLO.`,
      });
      expect(title, `${queue} has no words in admin-alert-words.ts`).toMatch(/^[A-Z][a-z ]+ is stuck or far behind$/);
    }
  });

  it('leaves a clear-up that is behind to the next one, and a clear-up that cannot keep up to a developer', () => {
    const backlog = (severity: 'warning' | 'degraded') => (
      adminAlertWords({ code: 'UPLOAD_RECLAIM_BACKLOG', severity, message: OWN_MESSAGE })
    );
    expect(backlog('warning').who).toBe('nobody');
    expect(backlog('degraded').who).toBe('developer');
    // The job that calls `reclaimExpiredUploadReservations`, not the one named after uploads.
    expect(readSource('operational-data-retention')).toContain('reclaimExpiredUploadReservations(');
    expect(backlog('degraded').next).toContain(adminJobTitle('operational-data-retention'));
  });

  it('does not call the feed’s records behind when they could not be measured', () => {
    const lag = (message: string) => adminAlertWords({ code: 'FEED_RETENTION_LAG', severity: 'warning', message }).title;
    expect(lag('Feed retention lag could not be measured because get_feed_retention_lag is unavailable.')).toMatch(/could not be checked/);
    expect(lag('feed_events retains rows 34 day(s) old against a 30-day window (4 day(s) past).')).toMatch(/not cleared fast enough/);
  });

  it('shows an alert nobody has worded yet rather than hiding it', () => {
    expect(adminAlertWords({ code: 'MOON_PHASE_WRONG', severity: 'degraded', message: 'The moon is late.' })).toEqual({
      title: 'Moon phase wrong',
      next: 'The moon is late.',
      who: 'developer',
    });
  });
});
