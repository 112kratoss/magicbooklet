import 'server-only';

import { createHash } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';

import { ALERT_NAMES_IT, adminAlertWords } from '@/lib/admin-alert-words';
import { BackendAlertDeliveryError } from '@/lib/backend-alert-delivery-error';
import {
  collectBackendAlerts,
  type BackendAlert,
  type BackendAlertStatus,
  type BackendAlertSummary,
} from '@/lib/backend-alerts';
import {
  getBackendAlertDeliveryUrl,
  getBackendAlertDestinationHost,
  getBackendAlertPushUserId,
  hasConfiguredBackendAlertDelivery,
  postBackendAlertEvent,
  pushBackendAlert,
  shouldNotifyBackendAlertOk,
} from '@/lib/backend-alert-transport';
import type { BackendJobName } from '@/lib/backend-jobs';
import { logBackendEvent } from '@/lib/backend-logger';

export { hasConfiguredBackendAlertDelivery };

const JOB_NAME = 'backend-alert-delivery' satisfies BackendJobName;
/** How long a phone goes without hearing of the same problem again. */
export const BACKEND_ALERT_PHONE_REPEAT_MS = 12 * 60 * 60 * 1000;
/** The problems one push names. The next run names the rest. */
const MAX_PROBLEMS_PER_PUSH = 6;
const MAX_PHONE_ERROR_LENGTH = 200;

/** What the operator's phones were told. Part of the job's stored summary, where its next run reads it. */
export type BackendAlertPhoneTelling = {
  /** The problems told in the last twelve hours, by `problemKey`, and when. */
  toldAt: Record<string, string>;
  /** The devices this run's push reached, when it sent one. */
  devices?: number;
  error?: string;
};

export type BackendAlertDeliveryResult = {
  configured: boolean;
  delivered: boolean;
  reason?: 'not_configured' | 'no_alerts';
  alertStatus?: BackendAlertStatus;
  alertCount?: number;
  destinationHost?: string;
  responseStatus?: number;
  dedupeKey?: string;
  checkedAt?: string;
  phone?: BackendAlertPhoneTelling;
};

type BackendAlertDeliveryOptions = {
  collectAlerts?: typeof collectBackendAlerts;
  environment?: NodeJS.ProcessEnv;
  fetcher?: typeof fetch;
  now?: Date;
};

/** The `backend_alerts` envelope, typed by the summary it carries. */
type BackendAlertDeliveryPayload = {
  event: 'backend_alerts';
  source: 'magicbooklet-backend';
  status: BackendAlertSummary['status'];
  checkedAt: string;
  delivery: BackendAlertSummary['delivery'];
  signals: BackendAlertSummary['signals'];
  counts: BackendAlertSummary['counts'];
  monitorEndpoints: BackendAlertSummary['monitorEndpoints'];
  alerts: BackendAlertSummary['alerts'];
};

function buildDeliveryPayload(summary: BackendAlertSummary): BackendAlertDeliveryPayload {
  return {
    event: 'backend_alerts',
    source: 'magicbooklet-backend',
    status: summary.status,
    checkedAt: summary.checkedAt,
    delivery: summary.delivery,
    signals: summary.signals,
    counts: summary.counts,
    monitorEndpoints: summary.monitorEndpoints,
    alerts: summary.alerts,
  };
}

export function getBackendAlertDeliveryNotConfiguredSummary(): BackendAlertDeliveryResult {
  return {
    configured: false,
    delivered: false,
    reason: 'not_configured',
  };
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * One problem: the alert's code and what it is about, because many share a code. The console's title
 * names a job or a queue. A model, a service, a payment or a setting is named in the message alone,
 * where the next step points to it; its figures and the order of a list are left out, as they change
 * from run to run while the problem is the same.
 */
function problemKey(alert: BackendAlert): string {
  const { title, next } = adminAlertWords(alert);
  const words = next.includes(ALERT_NAMES_IT)
    ? (alert.message.match(/\w(?:[\w./-]*\w)?/g) ?? []).filter((word) => /[^\d./-]/.test(word))
    : [];
  const about = [title, ...[...new Set(words)].sort()].join(' ');
  return `${alert.code}:${createHash('sha256').update(about).digest('hex').slice(0, 12)}`;
}

/** What the last run said the phones were told, less what is older than twelve hours. */
async function loadPhoneToldAt(client: SupabaseClient, nowMs: number): Promise<Record<string, string>> {
  const { data, error } = await client
    .from('backend_job_runs')
    .select('summary')
    .eq('job_name', JOB_NAME)
    .not('summary', 'is', null)
    .order('started_at', { ascending: false })
    .limit(1);
  if (error) throw new Error(error.message);

  const summary = (data?.[0] as { summary?: BackendAlertDeliveryResult } | undefined)?.summary;
  return Object.fromEntries(Object.entries(summary?.phone?.toldAt ?? {}).filter(([, toldAt]) => (
    nowMs - Date.parse(toldAt) < BACKEND_ALERT_PHONE_REPEAT_MS
  )));
}

/**
 * One problem and its next step, or a list of them, in the console's words. The alert's own message
 * is said only where the step points to it for the name: some quote a database error, and a phone
 * shows a push on its lock screen.
 */
function phoneContent(untold: BackendAlert[]): { title: string; body: string } {
  if (untold.length === 1) {
    const { title, next } = adminAlertWords(untold[0]);
    return { title, body: next.replace(ALERT_NAMES_IT, () => untold[0].message) };
  }
  const titles = new Map<string, number>();
  for (const alert of untold.slice(0, MAX_PROBLEMS_PER_PUSH)) {
    const { title } = adminAlertWords(alert);
    titles.set(title, (titles.get(title) ?? 0) + 1);
  }
  const unnamed = untold.length - MAX_PROBLEMS_PER_PUSH;
  return {
    title: `Magic Booklet: ${untold.length} problems need a look`,
    body: [
      ...[...titles].map(([title, count]) => `• ${title}${count > 1 ? ` (${count})` : ''}`),
      ...(unnamed > 0 ? [`…and ${unnamed} more`] : []),
    ].join('\n'),
  };
}

/**
 * Tells the operator's phones of each degraded alert they have not heard of in
 * twelve hours, in the console's words. Only degraded ones: some warning is
 * always there. By problem, whether or not it went away in between, so one that
 * comes and goes cannot ring all day.
 *
 * Nothing here is thrown: a failed run turns backend health, and with it the
 * release gate, and a phone that was signed out must not hold a release. A push
 * that fails is recorded, and what it was to tell stays untold, so the next run
 * tries again. Where what was told cannot be read, everything is told: twice is
 * better than not at all.
 */
async function tellPhones(
  client: SupabaseClient,
  summary: BackendAlertSummary,
  { now, ...options }: { now: Date; environment: NodeJS.ProcessEnv; fetcher?: typeof fetch },
): Promise<BackendAlertPhoneTelling> {
  let toldAt: Record<string, string> = {};
  try {
    toldAt = await loadPhoneToldAt(client, now.getTime());
  } catch (error) {
    logBackendEvent('warn', 'backend_alert_phone_state_unreadable', { error: errorMessage(error) });
  }
  // Once each: backend health and the cost report both raise some codes.
  const problems = new Map(summary.alerts
    .filter((alert) => alert.severity === 'degraded')
    .map((alert) => [problemKey(alert), alert]));
  const untold = [...problems].filter(([key]) => !toldAt[key]).map(([, alert]) => alert);
  if (untold.length === 0) return { toldAt };

  try {
    const { devices } = await pushBackendAlert(client, phoneContent(untold), options);
    const named = untold.slice(0, MAX_PROBLEMS_PER_PUSH).map((alert) => [problemKey(alert), now.toISOString()]);
    return { toldAt: { ...toldAt, ...Object.fromEntries(named) }, devices };
  } catch (error) {
    logBackendEvent('warn', 'backend_alert_phone_push_failed', {
      codes: untold.map((alert) => alert.code),
      error: errorMessage(error),
    });
    return { toldAt, error: errorMessage(error).slice(0, MAX_PHONE_ERROR_LENGTH) };
  }
}

export async function deliverBackendAlerts(
  client: SupabaseClient,
  options: BackendAlertDeliveryOptions = {},
): Promise<BackendAlertDeliveryResult> {
  const environment = options.environment ?? process.env;
  if (!hasConfiguredBackendAlertDelivery(environment)) {
    return getBackendAlertDeliveryNotConfiguredSummary();
  }
  const destinationUrl = getBackendAlertDeliveryUrl(environment);

  const collectAlerts = options.collectAlerts ?? collectBackendAlerts;
  // The Kie balance job posts its own alert once per episode; leaving that out
  // here keeps this half-hourly push from re-sending it on every run.
  const summary = await collectAlerts(client, {
    ...(options.now ? { now: options.now } : {}),
    includeKieEpisode: false,
  });
  const phone = getBackendAlertPushUserId(environment)
    ? await tellPhones(client, summary, { now: options.now ?? new Date(), environment, fetcher: options.fetcher })
    : undefined;
  const baseResult = {
    configured: true,
    alertStatus: summary.status,
    alertCount: summary.counts.total,
    ...(destinationUrl ? { destinationHost: getBackendAlertDestinationHost(destinationUrl) } : {}),
    dedupeKey: summary.delivery.dedupeKey,
    checkedAt: summary.checkedAt,
    ...(phone ? { phone } : {}),
  };

  if (summary.status === 'ok' && !shouldNotifyBackendAlertOk(environment)) {
    return {
      ...baseResult,
      delivered: false,
      reason: 'no_alerts',
    };
  }
  if (!destinationUrl) {
    return { ...baseResult, delivered: Boolean(phone?.devices) };
  }

  try {
    const receipt = await postBackendAlertEvent(buildDeliveryPayload(summary), {
      environment,
      fetcher: options.fetcher,
    });
    return {
      ...baseResult,
      delivered: true,
      responseStatus: receipt.responseStatus,
    };
  } catch (error) {
    // The phones were told before this: a failed run that forgot it would tell them again every half hour.
    throw new BackendAlertDeliveryError(error, { ...baseResult, delivered: false });
  }
}
