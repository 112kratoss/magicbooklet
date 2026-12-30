import type { SupabaseClient } from '@supabase/supabase-js';

import {
  collectBackendCostReport,
  type BackendCostReport,
  type BackendCostReportIssue,
  type BackendCostReportStatus,
} from '@/lib/backend-cost-report';
import {
  collectBackendHealth,
  type BackendHealth,
  type BackendHealthIssue,
  type BackendHealthStatus,
} from '@/lib/backend-health';
import {
  collectBackendModerationHealth,
  type BackendModerationHealth,
  type BackendModerationHealthIssue,
  type BackendModerationHealthStatus,
} from '@/lib/backend-moderation-health';
import {
  collectGenerationOutputImportFailures,
  generationOutputImportAlertFromStatus,
  type GenerationOutputImportFailureStatus,
} from '@/lib/generation-output-import-alert';
import {
  collectPaymentCaptureAnomalies,
  paymentCaptureAlertFromStatus,
  type PaymentCaptureAnomalyStatus,
} from '@/lib/payment-capture-anomalies';
import {
  collectKieBalanceStatus,
  kieBalanceAlertFromStatus,
  type KieBalanceStatus,
} from '@/lib/kie-account-balance-alert';

export type BackendAlertSeverity = 'warning' | 'degraded';
export type BackendAlertSource = 'health' | 'costs' | 'moderation' | 'kie-balance' | 'generation-imports' | 'payments';
export type BackendAlertStatus = 'ok' | BackendAlertSeverity;

export type BackendAlert = {
  source: BackendAlertSource;
  severity: BackendAlertSeverity;
  code: string;
  message: string;
};

export type BackendAlertDeliveryPayload = {
  severity: BackendAlertStatus;
  title: string;
  summary: string;
  dedupeKey: string;
  runbookPath: string;
  monitorEndpoints: string[];
};

export type BackendAlertSummary = {
  status: BackendAlertStatus;
  checkedAt: string;
  buildId: string;
  signals: {
    healthStatus: BackendHealthStatus;
    costStatus: BackendCostReportStatus;
    costWindowHours: number;
    moderationStatus: BackendModerationHealthStatus;
    moderationOpenCount: number;
    moderationOldestAgeMinutes: number | null;
  };
  counts: {
    total: number;
    degraded: number;
    warning: number;
  };
  delivery: BackendAlertDeliveryPayload;
  monitorEndpoints: string[];
  alerts: BackendAlert[];
};

type BuildBackendAlertSummaryInput = {
  health: BackendHealth;
  costs: BackendCostReport;
  moderation: BackendModerationHealth;
  /** The Kie credit balance episode (kie-account-balance-alert.ts); no alert without one. */
  kieBalance?: KieBalanceStatus | null;
  /** Finished renders whose file could not be stored (generation-output-import-alert.ts). */
  outputImportFailures?: GenerationOutputImportFailureStatus | null;
  /** Captured payments that credited nothing (payment-capture-anomalies.ts). */
  paymentCaptureAnomalies?: PaymentCaptureAnomalyStatus | null;
  checkedAt?: string;
};

type CollectBackendAlertsOptions = {
  now?: Date;
  collectHealth?: (client: SupabaseClient, now: Date) => Promise<BackendHealth>;
  collectCosts?: (client: SupabaseClient, now: Date) => Promise<BackendCostReport>;
  collectModeration?: (
    client: SupabaseClient,
    now: Date,
  ) => Promise<BackendModerationHealth>;
  collectKieBalance?: (client: SupabaseClient) => Promise<KieBalanceStatus>;
  collectOutputImportFailures?: (client: SupabaseClient, now: Date) => Promise<GenerationOutputImportFailureStatus>;
  collectPaymentCaptureAnomalies?: (client: SupabaseClient, now: Date) => Promise<PaymentCaptureAnomalyStatus>;
  /**
   * False for the half-hourly alert push: the balance job pushes its own alert
   * once per episode, so the summary push must not re-send it every run. A
   * check that keeps failing stays in, as that job tells nobody of it.
   */
  includeKieEpisode?: boolean;
};

const MONITOR_ENDPOINTS = [
  '/api/ops/backend-health',
  '/api/ops/backend-costs',
  '/api/ops/backend-alerts',
];

function maxStatus(statuses: BackendAlertStatus[]): BackendAlertStatus {
  if (statuses.includes('degraded')) return 'degraded';
  if (statuses.includes('warning')) return 'warning';
  return 'ok';
}

function toAlerts(
  source: BackendAlertSource,
  issues: Array<BackendHealthIssue | BackendCostReportIssue | BackendModerationHealthIssue>,
): BackendAlert[] {
  return issues.map((issue) => ({
    source,
    severity: issue.severity,
    code: issue.code,
    message: issue.message,
  }));
}

/**
 * An open Kie credit balance episode is always degraded here: it is what makes
 * this endpoint answer 503, so the hourly watchdog fails and mails the owner
 * until the account is topped up. It is never a health issue, so it cannot
 * hold a release.
 */
function toKieBalanceAlerts(kieBalance: KieBalanceStatus | null | undefined): BackendAlert[] {
  const alert = kieBalance ? kieBalanceAlertFromStatus(kieBalance) : null;
  return alert ? [{ source: 'kie-balance', severity: 'degraded', ...alert }] : [];
}

/**
 * Two more alerts that are deliberately not health issues, for the same
 * reason as the Kie balance: they are degraded here, so the watchdog mails the
 * owner, and they never hold a release. A failing output import is bounded (it
 * ends delivered or refunded within its window), and an unmatched payment is
 * settled by hand in Razorpay.
 */
function toOperatorAlerts(
  outputImportFailures: GenerationOutputImportFailureStatus | null | undefined,
  paymentCaptureAnomalies: PaymentCaptureAnomalyStatus | null | undefined,
): BackendAlert[] {
  const alerts: BackendAlert[] = [];
  const importAlert = outputImportFailures ? generationOutputImportAlertFromStatus(outputImportFailures) : null;
  if (importAlert) alerts.push({ source: 'generation-imports', severity: 'degraded', ...importAlert });
  const paymentAlert = paymentCaptureAnomalies ? paymentCaptureAlertFromStatus(paymentCaptureAnomalies) : null;
  if (paymentAlert) alerts.push({ source: 'payments', severity: 'degraded', ...paymentAlert });
  return alerts;
}

function buildDeliveryPayload(
  status: BackendAlertStatus,
  counts: BackendAlertSummary['counts'],
  alerts: BackendAlert[],
): BackendAlertDeliveryPayload {
  if (status === 'ok') {
    return {
      severity: 'ok',
      title: 'Backend alerts ok',
      summary: 'No backend health, cost, or moderation alerts.',
      dedupeKey: 'backend-alerts:ok',
      runbookPath: 'docs/production-deployment-runbook.md#alert-response-guide',
      monitorEndpoints: MONITOR_ENDPOINTS,
    };
  }

  const alertCodes = alerts.map((alert) => alert.code).join(',');
  const alertSummary = alerts
    .map((alert) => `${alert.code}: ${alert.message}`)
    .join(' | ');

  return {
    severity: status,
    title: `Backend alerts ${status}: ${counts.degraded} degraded, ${counts.warning} warning`,
    summary: alertSummary,
    dedupeKey: `backend-alerts:${status}:${alertCodes}`,
    runbookPath: 'docs/production-deployment-runbook.md#alert-response-guide',
    monitorEndpoints: MONITOR_ENDPOINTS,
  };
}

export function buildBackendAlertSummary({
  health,
  costs,
  moderation,
  kieBalance,
  outputImportFailures,
  paymentCaptureAnomalies,
  checkedAt = new Date().toISOString(),
}: BuildBackendAlertSummaryInput): BackendAlertSummary {
  const alerts = [
    ...toAlerts('health', health.issues),
    ...toAlerts('costs', costs.issues),
    ...toAlerts('moderation', moderation.issues),
    ...toKieBalanceAlerts(kieBalance),
    ...toOperatorAlerts(outputImportFailures, paymentCaptureAnomalies),
  ];
  const degraded = alerts.filter((alert) => alert.severity === 'degraded').length;
  const warning = alerts.filter((alert) => alert.severity === 'warning').length;
  const status = maxStatus([
    health.status,
    costs.status,
    moderation.status,
    ...alerts.map((alert) => alert.severity),
  ]);
  const counts = {
    total: alerts.length,
    degraded,
    warning,
  };

  return {
    status,
    checkedAt,
    buildId: health.buildId,
    signals: {
      healthStatus: health.status,
      costStatus: costs.status,
      costWindowHours: costs.window.recentHours,
      moderationStatus: moderation.status,
      moderationOpenCount: moderation.queue.totalOpenCount,
      moderationOldestAgeMinutes: moderation.queue.oldestAgeMinutes,
    },
    counts,
    delivery: buildDeliveryPayload(status, counts, alerts),
    monitorEndpoints: MONITOR_ENDPOINTS,
    alerts,
  };
}

export async function collectBackendAlerts(
  client: SupabaseClient,
  options: CollectBackendAlertsOptions = {},
): Promise<BackendAlertSummary> {
  const now = options.now ?? new Date();
  const collectHealth = options.collectHealth ?? collectBackendHealth;
  const collectCosts = options.collectCosts ?? collectBackendCostReport;
  const collectModeration = options.collectModeration ?? collectBackendModerationHealth;
  const collectKieBalance = options.collectKieBalance ?? collectKieBalanceStatus;
  const collectOutputImportFailures = options.collectOutputImportFailures ?? collectGenerationOutputImportFailures;
  const collectPaymentAnomalies = options.collectPaymentCaptureAnomalies ?? collectPaymentCaptureAnomalies;
  const [health, costs, moderation, kieBalance, outputImportFailures, paymentCaptureAnomalies] = await Promise.all([
    collectHealth(client, now),
    collectCosts(client, now),
    collectModeration(client, now),
    collectKieBalance(client),
    collectOutputImportFailures(client, now),
    collectPaymentAnomalies(client, now),
  ]);

  return buildBackendAlertSummary({
    health,
    costs,
    moderation,
    kieBalance: kieBalance && options.includeKieEpisode === false ? { ...kieBalance, episodeLevel: 'ok' } : kieBalance,
    outputImportFailures,
    paymentCaptureAnomalies,
    checkedAt: now.toISOString(),
  });
}
