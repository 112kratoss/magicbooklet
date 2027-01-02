import { deliverReferralRewardNotifications } from '@/lib/referral-reward-notifications';
import { MobilePushMaintenanceError } from '@/lib/mobile-push-maintenance-error';
import type { SupabaseClient } from '@supabase/supabase-js';
import { logBackendError } from '@/lib/backend-logger';
import {
  BackendRateLimitError,
  POST_SAVE_PUSH_RATE_LIMIT,
  enforceBackendRateLimit,
} from '@/lib/backend-rate-limit';
import { isEditSoundModel } from '@/lib/audio-model-ids';
import { getAudioGenerationKind, isAudioModel } from '@/lib/models';
import { loadProfileHandle } from '@/lib/profile-server';
import { siteConfig } from '@/lib/seo';

import {
  EXTERNAL_API_REQUEST_TIMEOUT_MS,
  fetchWithProviderTimeout,
} from '@/lib/provider-fetch';

import {
  SUPPORT_CONVERSATION_PATH,
  supportReplyAlertWords,
} from '../../ugc-mobile/lib/support-conversation-policy/support-conversation-policy';

type MobilePushPlatform = 'ios' | 'android';
export type MobileNotificationCategory = 'generation' | 'commerce' | 'social' | 'system';
export type MobileNotificationType =
  | 'generation_succeeded'
  | 'generation_failed'
  | 'credits_purchased'
  | 'referral_reward_earned'
  | 'referral_reward_reversed'
  | 'purchases_restored'
  | 'marketplace_unlocked'
  | 'post_resource_unlocked'
  | 'creator_payout_paid'
  | 'creator_payout_rejected'
  | 'creator_followed'
  | 'post_saved'
  | 'post_remixed'
  | 'post_shared'
  | 'support_reply'
  | 'support_update'
  | 'support_roadmap_shipped';

export interface NormalizedMobilePushTokenPayload {
  expoPushToken: string;
  platform: MobilePushPlatform;
  deviceId: string | null;
  appVersion: string | null;
}

export interface MobileNotificationPreferences {
  pushEnabled: boolean;
  generationEnabled: boolean;
  commerceEnabled: boolean;
  socialEnabled: boolean;
}

export interface MobileNotificationRecord {
  id: string;
  type: MobileNotificationType;
  category: MobileNotificationCategory;
  title: string;
  body: string;
  deepLink: string | null;
  objectType: string | null;
  objectId: string | null;
  eventCount: number;
  isRead: boolean;
  createdAt: string;
  /**
   * The alert's last event: its arrival, or the latest event grouped into it.
   * Clients print it as the alert's age, and the inbox is ordered by it. It is
   * the row's `last_event_at`, never its `updated_at`, which moves on every
   * write to the row, marking the alert read included.
   */
  updatedAt: string;
}

type NotificationRow = Record<string, unknown>;
type DeliveryRow = NotificationRow;
type ExpoReceipt = {
  status?: unknown;
  message?: unknown;
  details?: unknown;
};

type ExpoPushSendResult =
  | {
    status: 'ok';
    id: string | null;
  }
  | {
    status: 'error';
    message: string;
    details: Record<string, unknown> | null;
  };
type ExpoPushPriority = 'default' | 'normal' | 'high';
type ExpoPushSendPayload = {
  expoPushToken: string;
  title: string;
  body: string;
  data: Record<string, string | number | boolean | null>;
  channelId?: string;
  priority?: ExpoPushPriority;
  fetcher?: typeof fetch;
};
type ExpoPushMessageContent = Omit<ExpoPushSendPayload, 'expoPushToken' | 'fetcher'>;
type PushDevice = {
  tokenId: string | null;
  expoPushToken: string;
  platform: MobilePushPlatform;
};
type PushSendOutcome =
  | { result: ExpoPushSendResult; attemptCount: number }
  | { failure: unknown };

const DEFAULT_PREFERENCES: MobileNotificationPreferences = {
  pushEnabled: true,
  generationEnabled: true,
  commerceEnabled: true,
  socialEnabled: true,
};
const DEFAULT_RECEIPT_BATCH_SIZE = 1000;
const MAX_RECEIPT_BATCH_SIZE = 1000;
const RECEIPT_MIN_AGE_MINUTES = 15;
const RECEIPT_STALE_AFTER_HOURS = 24;
const DEFAULT_EXPO_PUSH_MAX_ATTEMPTS = 3;
const DEFAULT_EXPO_PUSH_RETRY_BASE_DELAY_MS = 500;
// Expo's limit: "an array of up to 100 message objects" per request.
const EXPO_PUSH_SEND_BATCH_SIZE = 100;
const RETRYABLE_DELIVERY_BATCH_SIZE = 100;
const DELIVERY_RETENTION_DAYS = 90;
const READ_NOTIFICATION_RETENTION_DAYS = 180;

export class MobileNotificationError extends Error {
  constructor(
    message: string,
    public status = 400
  ) {
    super(message);
    this.name = 'MobileNotificationError';
  }
}

type PushMaintenancePhase = 'recorded' | 'receipts' | 'retries' | 'retention';

class PushMaintenanceFailures {
  count = 0;
  firstError: unknown;
  phases = new Set<PushMaintenancePhase>();
  samples: Array<{ phase: PushMaintenancePhase; deliveryId?: string; message: string }> = [];

  capture(phase: PushMaintenancePhase, error: unknown, deliveryId?: string) {
    if (this.count === 0) this.firstError = error;
    this.count += 1;
    this.phases.add(phase);
    if (this.samples.length < 10) this.samples.push({ phase, deliveryId, message: getErrorMessage(error, 'Push maintenance failed.') });
  }

  summary() {
    return { maintenanceFailureCount: this.count, failedPhases: [...this.phases], maintenanceFailures: this.samples };
  }
}

async function scanPushMaintenance(
  client: SupabaseClient, phase: Exclude<PushMaintenancePhase, 'retention'>, limit: number, now: Date,
): Promise<DeliveryRow[]> {
  const { data, error } = await client.rpc('scan_mobile_push_maintenance', {
    p_phase: phase, p_limit: limit, p_now: now.toISOString(),
  });
  if (error) throw new MobileNotificationError(`Failed to scan push maintenance: ${phase}.`, 500);
  return Array.isArray(data) ? data : [];
}

class ExpoPushRetryError extends Error {
  constructor(
    message: string,
    public readonly attemptCount: number,
    public readonly cause: unknown
  ) {
    super(message);
    this.name = 'ExpoPushRetryError';
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function normalizeOptionalString(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function normalizeBoolean(value: unknown, fallback: boolean) {
  return typeof value === 'boolean' ? value : fallback;
}

function normalizeNonNegativeInteger(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.max(0, Math.trunc(parsed)) : 0;
}

function isExpoPushToken(value: string) {
  return /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/.test(value);
}

function asNotificationType(value: unknown): MobileNotificationType {
  const type = String(value);
  if (
    type === 'generation_succeeded' ||
    type === 'generation_failed' ||
    type === 'credits_purchased' ||
    type === 'referral_reward_earned' ||
    type === 'referral_reward_reversed' ||
    type === 'purchases_restored' ||
    type === 'marketplace_unlocked' ||
    type === 'post_resource_unlocked' ||
    type === 'creator_payout_paid' ||
    type === 'creator_payout_rejected' ||
    type === 'creator_followed' ||
    type === 'post_saved' ||
    type === 'post_remixed' ||
    type === 'post_shared' ||
    type === 'support_reply' ||
    type === 'support_update' ||
    type === 'support_roadmap_shipped'
  ) {
    return type;
  }
  return 'generation_succeeded';
}

function asNotificationCategory(value: unknown): MobileNotificationCategory {
  const category = String(value);
  if (category === 'generation' || category === 'commerce' || category === 'social' || category === 'system') {
    return category;
  }
  return 'system';
}

function rowString(row: NotificationRow, key: string) {
  const value = row[key];
  return typeof value === 'string' ? value : null;
}

function rowNumber(row: NotificationRow, key: string, fallback = 0) {
  const value = row[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function rowBoolean(row: NotificationRow, key: string, fallback = false) {
  const value = row[key];
  return typeof value === 'boolean' ? value : fallback;
}

/**
 * What Expo says about a message that sending it again cannot change: the
 * device is gone, the project's push credentials are wrong, or the message
 * itself is. Its documentation gives `MessageRateExceeded` the opposite advice
 * ("slowly retry sending messages"), so that one, `ExpoError`, `ProviderError`
 * and any refusal that names no reason are left for the retry job.
 */
const PERMANENT_EXPO_PUSH_ERRORS = new Set([
  'DeviceNotRegistered',
  'InvalidCredentials',
  'MismatchSenderId',
  'MessageTooBig',
  'DeveloperError',
]);

function isPermanentExpoPushRefusal(details: unknown) {
  return isRecord(details) && typeof details.error === 'string' && PERMANENT_EXPO_PUSH_ERRORS.has(details.error);
}

/**
 * How a failed send is filed, by whether a later attempt could go through.
 *
 * The retry job, and the partial index it reads, take failed sends whose
 * `receipt_status` is `error` while they have attempts left. A send that
 * cannot succeed is filed `stale` instead, the status a delivery already takes
 * once nothing more will be heard about it. That keeps it out of the queue
 * under any version of the job's query, and leaves `attempt_count` saying how
 * many requests were really made.
 */
function failedSendReceiptStatus(worthRetrying: boolean) {
  return worthRetrying ? 'error' : 'stale';
}

function getErrorMessage(error: unknown, fallback: string) {
  if (error instanceof ExpoPushRetryError) {
    return getErrorMessage(error.cause, error.message || fallback);
  }

  if (error instanceof Error && error.message.trim()) {
    return error.message.trim();
  }

  return fallback;
}

function toProviderErrorDetails(error: unknown): Record<string, unknown> | null {
  if (error instanceof ExpoPushRetryError) {
    return {
      attempts: error.attemptCount,
      cause: toProviderErrorDetails(error.cause),
    };
  }

  if (error instanceof MobileNotificationError) {
    return {
      name: error.name,
      status: error.status,
      message: error.message,
    };
  }

  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
    };
  }

  return null;
}

function getExpoPushAttemptCount(error: unknown, fallback = 1) {
  return error instanceof ExpoPushRetryError ? error.attemptCount : fallback;
}

function isTransientExpoPushError(error: unknown) {
  if (!(error instanceof MobileNotificationError)) {
    return error instanceof Error;
  }

  return error.status === 429 || error.status >= 500;
}

function expoPushRetryDelayMs(attempt: number) {
  return DEFAULT_EXPO_PUSH_RETRY_BASE_DELAY_MS * (2 ** Math.max(0, attempt - 1));
}

function wait(ms: number) {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function chunkValues<T>(values: T[], size: number) {
  const chunks: T[][] = [];
  for (let index = 0; index < values.length; index += size) {
    chunks.push(values.slice(index, index + size));
  }
  return chunks;
}

export function normalizeMobilePushTokenPayload(body: unknown): NormalizedMobilePushTokenPayload {
  if (!isRecord(body)) {
    throw new MobileNotificationError('Invalid mobile push token payload.');
  }

  const expoPushToken = normalizeOptionalString(body.expoPushToken ?? body.token);
  const platform = body.platform;
  if (!expoPushToken || !isExpoPushToken(expoPushToken)) {
    throw new MobileNotificationError('Invalid Expo push token.');
  }

  if (platform !== 'ios' && platform !== 'android') {
    throw new MobileNotificationError('Invalid mobile push token platform.');
  }

  return {
    expoPushToken,
    platform,
    deviceId: normalizeOptionalString(body.deviceId),
    appVersion: normalizeOptionalString(body.appVersion),
  };
}

export function normalizeMobileNotificationPreferencesPatch(body: unknown): Partial<MobileNotificationPreferences> {
  if (!isRecord(body)) {
    throw new MobileNotificationError('Invalid notification preferences payload.');
  }

  const patch: Partial<MobileNotificationPreferences> = {};
  if (typeof body.pushEnabled === 'boolean') patch.pushEnabled = body.pushEnabled;
  if (typeof body.generationEnabled === 'boolean') patch.generationEnabled = body.generationEnabled;
  if (typeof body.commerceEnabled === 'boolean') patch.commerceEnabled = body.commerceEnabled;
  if (typeof body.socialEnabled === 'boolean') patch.socialEnabled = body.socialEnabled;
  return patch;
}

export function toMobileNotificationPreferences(row: NotificationRow | null | undefined): MobileNotificationPreferences {
  return {
    pushEnabled: normalizeBoolean(row?.push_enabled, DEFAULT_PREFERENCES.pushEnabled),
    generationEnabled: normalizeBoolean(row?.generation_enabled, DEFAULT_PREFERENCES.generationEnabled),
    commerceEnabled: normalizeBoolean(row?.commerce_enabled, DEFAULT_PREFERENCES.commerceEnabled),
    socialEnabled: normalizeBoolean(row?.social_enabled, DEFAULT_PREFERENCES.socialEnabled),
  };
}

export function toMobileNotificationRecord(row: NotificationRow): MobileNotificationRecord {
  return {
    id: rowString(row, 'id') ?? '',
    type: asNotificationType(row.type),
    category: asNotificationCategory(row.category),
    title: rowString(row, 'title') ?? '',
    body: rowString(row, 'body') ?? '',
    deepLink: rowString(row, 'deep_link'),
    objectType: rowString(row, 'object_type'),
    objectId: rowString(row, 'object_id'),
    eventCount: rowNumber(row, 'event_count', 1),
    isRead: rowBoolean(row, 'is_read'),
    createdAt: rowString(row, 'created_at') ?? new Date(0).toISOString(),
    updatedAt: rowString(row, 'last_event_at') ?? rowString(row, 'created_at') ?? new Date(0).toISOString(),
  };
}

/**
 * The app opens a link only when its route is on the list in
 * `ugc-mobile/lib/notifications.ts`, and does nothing with any other. Each
 * kind here has a line in `contracts/mobile-api-v1.json` that both test suites
 * read: a new kind goes there, and onto the app's list, before it is sent.
 */
export function buildMobileNotificationDeepLink(target:
  | { kind: 'generation'; generationId: string }
  | { kind: 'templateRun'; runId: string }
  | { kind: 'workflowCanvas'; canvasId: string }
  | { kind: 'showcasePost'; postId: string }
  | { kind: 'showcasePostRecipe'; postId: string }
  | { kind: 'marketplaceResource'; resourceId: string }
  | { kind: 'creatorProfile'; username: string }
  | { kind: 'sellerDashboard' }
  | { kind: 'support' }
  | { kind: 'notifications' }
) {
  if (target.kind === 'generation') {
    return `/viewer?source=studio-creations&initialId=${encodeURIComponent(target.generationId)}`;
  }

  if (target.kind === 'templateRun') {
    return `/template-runs/${encodeURIComponent(target.runId)}`;
  }

  if (target.kind === 'workflowCanvas') {
    // The canvas is on the web only, and the app opens a link only when its
    // route is on the app's own list. So this is the app's Alerts route, which
    // every installed build opens, with the canvas on it for the web to read
    // (`resolveWebNotificationPath`).
    return `/studio?workflowCanvas=${encodeURIComponent(target.canvasId)}`;
  }

  if (target.kind === 'showcasePost') {
    // The post page, as a shared link opens it: the app's /showcase/<id> sends
    // a media post on to the reel and keeps a text or covered post on its own
    // page, which the For You reel has nothing to draw for.
    return `/showcase/${encodeURIComponent(target.postId)}`;
  }

  if (target.kind === 'showcasePostRecipe') {
    // The post's Details page at its recipe: where a buyer's "Recipe unlocked"
    // alert leads (B-F9, 2026-10-27). The app's /showcase/<id> hands the query
    // on to the post page, which reads `page` and `section` (B-F6); the web
    // turns it into the post page's recipe anchor.
    return `/showcase/${encodeURIComponent(target.postId)}?page=details&section=resources`;
  }

  if (target.kind === 'marketplaceResource') {
    return `/marketplace/${encodeURIComponent(target.resourceId)}`;
  }

  if (target.kind === 'creatorProfile') {
    return `/creators/${encodeURIComponent(target.username)}`;
  }

  if (target.kind === 'sellerDashboard') {
    // The app's Your Sales, where the listings and the payout balance are. The
    // web's seller page is /marketplace/sell (`resolveWebNotificationPath`).
    return '/seller-dashboard';
  }

  if (target.kind === 'support') {
    // The account's conversation with support, on both clients. An app from
    // before the screen falls back to Alerts, where the reply's row is read.
    return SUPPORT_CONVERSATION_PATH;
  }

  return '/studio';
}

function buildExpoPushMessage(
  expoPushToken: string,
  { title, body, data, channelId = 'default', priority = 'high' }: ExpoPushMessageContent,
) {
  return {
    to: expoPushToken,
    sound: 'default',
    title,
    body,
    channelId,
    priority,
    data,
  };
}

/** Posts one message, or an array of them, and hands back Expo's `data` as it came. */
async function postExpoPushSend(messages: unknown, fetcher: typeof fetch): Promise<unknown> {
  const response = await fetchWithProviderTimeout(
    'https://exp.host/--/api/v2/push/send',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-Encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(messages),
    },
    EXTERNAL_API_REQUEST_TIMEOUT_MS,
    fetcher,
    'Expo push send'
  );

  const payload = await response.json().catch(() => null) as {
    data?: unknown;
    errors?: unknown;
  } | null;

  if (!response.ok) {
    const message = Array.isArray(payload?.errors) && isRecord(payload.errors[0])
      ? normalizeOptionalString(payload.errors[0].message) ?? 'Expo push service rejected the notification.'
      : 'Expo push service rejected the notification.';
    throw new MobileNotificationError(message, response.status === 429 ? 429 : Math.max(response.status, 400));
  }

  return payload?.data;
}

function toExpoPushSendResult(ticket: unknown): ExpoPushSendResult | null {
  if (!isRecord(ticket)) {
    return null;
  }

  if (ticket.status === 'ok') {
    return {
      status: 'ok' as const,
      id: normalizeOptionalString(ticket.id),
    };
  }

  return {
    status: 'error' as const,
    message: normalizeOptionalString(ticket.message) ?? 'Expo push delivery failed.',
    details: isRecord(ticket.details) ? ticket.details : null,
  };
}

export async function sendExpoPushNotification({
  expoPushToken,
  fetcher = fetch,
  ...content
}: ExpoPushSendPayload): Promise<ExpoPushSendResult> {
  const data = await postExpoPushSend(buildExpoPushMessage(expoPushToken, content), fetcher);
  const result = toExpoPushSendResult(Array.isArray(data) ? data[0] : data);
  if (!result) {
    throw new MobileNotificationError('Expo push service returned an invalid response.', 502);
  }

  return result;
}

/**
 * One request for up to 100 devices, with a result per token in the order given.
 *
 * Expo answers a batch with "an array of push tickets in the same order in which
 * the messages were sent", and the ticket for an accepted message carries only
 * its own id. Position is the one link between the two lists, so a list of any
 * other length is refused outright: matching it up by guesswork could retire a
 * device that is fine.
 */
export async function sendExpoPushNotificationBatch({
  expoPushTokens,
  fetcher = fetch,
  ...content
}: ExpoPushMessageContent & {
  expoPushTokens: string[];
  fetcher?: typeof fetch;
}): Promise<ExpoPushSendResult[]> {
  if (expoPushTokens.length === 0) {
    return [];
  }

  const data = await postExpoPushSend(
    expoPushTokens.map((expoPushToken) => buildExpoPushMessage(expoPushToken, content)),
    fetcher,
  );
  if (!Array.isArray(data) || data.length !== expoPushTokens.length) {
    throw new MobileNotificationError('Expo push service returned an invalid response.', 502);
  }

  return data.map((ticket) => toExpoPushSendResult(ticket) ?? {
    status: 'error' as const,
    message: 'Expo push service returned an invalid response.',
    details: null,
  });
}

async function withExpoPushRetry<T>(
  send: () => Promise<T>,
  {
    maxAttempts = DEFAULT_EXPO_PUSH_MAX_ATTEMPTS,
    retryDelayMs = expoPushRetryDelayMs,
  }: {
    maxAttempts?: number;
    retryDelayMs?: (attempt: number) => number;
  } = {},
): Promise<{ result: T; attemptCount: number }> {
  const boundedMaxAttempts = Number.isFinite(maxAttempts)
    ? Math.max(1, Math.min(Math.trunc(maxAttempts), DEFAULT_EXPO_PUSH_MAX_ATTEMPTS))
    : DEFAULT_EXPO_PUSH_MAX_ATTEMPTS;
  let attemptCount = 0;

  for (;;) {
    attemptCount += 1;

    try {
      const result = await send();
      return { result, attemptCount };
    } catch (error) {
      if (attemptCount >= boundedMaxAttempts || !isTransientExpoPushError(error)) {
        throw new ExpoPushRetryError(
          getErrorMessage(error, 'Expo push send failed after retry attempts.'),
          attemptCount,
          error,
        );
      }

      await wait(retryDelayMs(attemptCount));
    }
  }
}

export async function sendExpoPushNotificationWithRetry({
  maxAttempts,
  retryDelayMs,
  ...payload
}: ExpoPushSendPayload & {
  maxAttempts?: number;
  retryDelayMs?: (attempt: number) => number;
}): Promise<{ result: ExpoPushSendResult; attemptCount: number }> {
  return withExpoPushRetry(() => sendExpoPushNotification(payload), { maxAttempts, retryDelayMs });
}

/** True when Expo turned the request down, as opposed to failing to answer it. */
function isRefusedExpoPushRequest(error: unknown) {
  const cause = error instanceof ExpoPushRetryError ? error.cause : error;
  return cause instanceof MobileNotificationError && !isTransientExpoPushError(cause);
}

/**
 * A push held back at its last moment because its alert is gone: a named save
 * taken back, or a block. Final, so it is never retried, and recorded as
 * refused.
 */
class PushWithdrawnError extends MobileNotificationError {
  constructor() {
    super('The alert was taken back before its push went out.', 410);
  }
}

function isPushWithdrawn(error: unknown) {
  return (error instanceof ExpoPushRetryError ? error.cause : error) instanceof PushWithdrawnError;
}

/** Runs one provider request, unless `stillWanted` says its alert has gone since. */
async function unlessWithdrawn<T>(stillWanted: (() => Promise<boolean>) | undefined, request: () => Promise<T>) {
  if (stillWanted && !(await stillWanted())) throw new PushWithdrawnError();
  return request();
}

/**
 * Sends one notification to a batch of devices and reports on each, in order.
 *
 * Expo judges some things per request rather than per message — a single token
 * from another Expo project is enough for it to refuse all hundred. When the
 * pushes went out one at a time that token failed alone, so a refused batch is
 * sent again that way: slower, and only on that rare path, but no device loses
 * its notification to a neighbour's bad token.
 */
async function sendExpoPushBatchToDevices(
  devices: PushDevice[],
  content: ExpoPushMessageContent & { fetcher?: typeof fetch },
  /** Asked before every provider request, retries included; false sends nothing more. */
  stillWanted?: () => Promise<boolean>,
): Promise<PushSendOutcome[]> {
  try {
    const { result, attemptCount } = await withExpoPushRetry(() => unlessWithdrawn(stillWanted, () => sendExpoPushNotificationBatch({
      expoPushTokens: devices.map((device) => device.expoPushToken),
      ...content,
    })));
    return result.map((ticket) => ({ result: ticket, attemptCount }));
  } catch (error) {
    if (devices.length === 1 || isPushWithdrawn(error) || !isRefusedExpoPushRequest(error)) {
      return devices.map(() => ({ failure: error }));
    }
  }

  const outcomes: PushSendOutcome[] = [];
  for (const device of devices) {
    try {
      outcomes.push(await withExpoPushRetry(() => unlessWithdrawn(stillWanted, () => sendExpoPushNotification({
        expoPushToken: device.expoPushToken,
        ...content,
      }))));
    } catch (error) {
      outcomes.push({ failure: error });
    }
  }
  return outcomes;
}

export async function ensureMobileNotificationPreferences(supabase: SupabaseClient, userId: string) {
  const { data, error } = await supabase
    .from('mobile_notification_preferences')
    .select('push_enabled, generation_enabled, commerce_enabled, social_enabled')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new MobileNotificationError('Failed to load mobile notification preferences.', 500);
  }

  if (data) {
    return toMobileNotificationPreferences(data as NotificationRow);
  }

  const { data: inserted, error: insertError } = await supabase
    .from('mobile_notification_preferences')
    .upsert({ user_id: userId }, { onConflict: 'user_id' })
    .select('push_enabled, generation_enabled, commerce_enabled, social_enabled')
    .single();

  if (insertError) {
    throw new MobileNotificationError('Failed to create mobile notification preferences.', 500);
  }

  return toMobileNotificationPreferences(inserted as NotificationRow);
}

function shouldPushForPreferences(preferences: MobileNotificationPreferences, category: MobileNotificationCategory) {
  if (!preferences.pushEnabled) {
    return false;
  }

  if (category === 'generation') return preferences.generationEnabled;
  if (category === 'commerce') return preferences.commerceEnabled;
  if (category === 'social') return preferences.socialEnabled;
  return true;
}

function priorityForNotificationCategory(category: MobileNotificationCategory): ExpoPushPriority {
  return category === 'social' ? 'default' : 'high';
}

async function createAggregatedMobileNotification({
  adminSupabase,
  userId,
  actorUserId,
  type,
  category,
  title,
  body,
  deepLink,
  objectType,
  objectId,
  dedupeKey,
  aggregationKey,
}: {
  adminSupabase: SupabaseClient;
  userId: string;
  actorUserId: string | null;
  type: MobileNotificationType;
  category: MobileNotificationCategory;
  title: string;
  body: string;
  deepLink: string | null;
  objectType: string | null;
  objectId: string | null;
  dedupeKey: string | null;
  aggregationKey: string;
}): Promise<{ notification: MobileNotificationRecord; wasCreated: boolean }> {
  const { data, error } = await adminSupabase.rpc('upsert_mobile_notification', {
    p_user_id: userId,
    p_actor_user_id: actorUserId,
    p_type: type,
    p_category: category,
    p_title: title,
    p_body: body,
    p_deep_link: deepLink,
    p_object_type: objectType,
    p_object_id: objectId,
    p_dedupe_key: dedupeKey,
    p_aggregation_key: aggregationKey,
  });

  if (error) {
    throw new MobileNotificationError('Failed to upsert aggregated mobile notification.', 500);
  }

  const { notification, wasCreated } = readWrittenNotification(data, 'Aggregated mobile notification');
  // A grouped write always answers with its row, the group's or a new one's.
  if (!notification) {
    throw new MobileNotificationError('Aggregated mobile notification response was invalid.', 500);
  }
  return { notification, wasCreated };
}

/**
 * What both writers answer, `upsert_mobile_notification` (grouped alerts) and
 * `create_post_save_alert` (a named save's own): whether the alert was written
 * anew, and its row when it was. A malformed answer throws on either path.
 */
function readWrittenNotification(
  data: unknown,
  writer: string,
): { notification: MobileNotificationRecord | null; wasCreated: boolean } {
  if (!isRecord(data) || typeof data.wasCreated !== 'boolean') {
    throw new MobileNotificationError(`${writer} response was invalid.`, 500);
  }
  if (data.notification === null || data.notification === undefined) {
    if (data.wasCreated) throw new MobileNotificationError(`${writer} response was invalid.`, 500);
    return { notification: null, wasCreated: false };
  }
  if (!isRecord(data.notification)) {
    throw new MobileNotificationError(`${writer} response was invalid.`, 500);
  }
  return { notification: toMobileNotificationRecord(data.notification), wasCreated: data.wasCreated };
}

/**
 * Retires the push tokens Expo reported as `DeviceNotRegistered` and returns
 * how many rows that changed.
 *
 * Live rows only. No code reads `disabled_at`: its use is working out
 * afterwards when a token stopped receiving pushes. A dead token goes on
 * collecting `DeviceNotRegistered` for every push still on its way to it, each
 * receipt arriving on its own, so an unfiltered update moved that time, and
 * `updated_at` with it, forward to each of those runs.
 */
async function retireUnregisteredPushTokens(
  adminSupabase: SupabaseClient,
  tokenIds: string[],
  disabledAt: string,
): Promise<number> {
  if (tokenIds.length === 0) {
    return 0;
  }

  const { data, error } = await adminSupabase
    .from('mobile_push_tokens')
    .update({
      is_active: false,
      disabled_at: disabledAt,
    })
    .in('id', tokenIds)
    .eq('is_active', true)
    .select('id');

  if (error) throw new MobileNotificationError('Failed to retire unregistered push tokens.', 500);
  return data?.length ?? 0;
}

/** The account's live devices, as the first send reserves them. */
async function loadPushDevices(adminSupabase: SupabaseClient, userId: string): Promise<PushDevice[]> {
  const { data, error } = await adminSupabase
    .from('mobile_push_tokens')
    .select('id, expo_push_token, platform')
    .eq('user_id', userId)
    .eq('is_active', true);

  if (error) {
    throw new MobileNotificationError('Failed to load mobile push tokens.', 500);
  }

  return ((data ?? []) as Array<{
    id?: string | null;
    expo_push_token?: string | null;
    platform?: string | null;
  }>).flatMap((token): PushDevice[] => (token.expo_push_token
    ? [{
      tokenId: token.id ?? null,
      expoPushToken: token.expo_push_token,
      platform: token.platform === 'android' ? 'android' : 'ios',
    }]
    : []));
}

/** Expo names a device by its push token, which anyone who reads it can send to: it stays out of logs and run records. */
const withoutPushTokens = (message: string) => message.replace(/"?Expo(?:nent)?PushToken\[[^\]]*\]"?/g, 'a device');

/**
 * Pushes to every live device of an account, and says how many Expo took it for and why the
 * first of the others were not. For the operator's alerts (backend-alert-transport.ts): no
 * alert is written and the account's notification settings are not asked, since it is not
 * one of the account's own.
 */
export async function pushToAccountDevices(
  adminSupabase: SupabaseClient,
  userId: string,
  content: Pick<ExpoPushMessageContent, 'title' | 'body'> & { fetcher?: typeof fetch },
): Promise<{ devices: number; error: string | null }> {
  const outcomes: PushSendOutcome[] = [];
  const devices = await loadPushDevices(adminSupabase, userId);
  for (let start = 0; start < devices.length; start += EXPO_PUSH_SEND_BATCH_SIZE) {
    outcomes.push(...await sendExpoPushBatchToDevices(
      devices.slice(start, start + EXPO_PUSH_SEND_BATCH_SIZE),
      { ...content, data: {} },
    ));
  }

  const errors = outcomes.flatMap((outcome) => {
    if ('failure' in outcome) return [getErrorMessage(outcome.failure, 'Expo push send failed.')];
    return outcome.result.status === 'ok' ? [] : [outcome.result.message];
  });
  return { devices: outcomes.length - errors.length, error: errors.length > 0 ? withoutPushTokens(errors[0]) : null };
}

async function sendMobilePushForNotification(
  adminSupabase: SupabaseClient,
  notification: MobileNotificationRecord & { userId: string },
  {
    beforeSend,
    stillWanted,
  }: {
    /**
     * Asked once the push is reserved, before anything is sent; false sends
     * nothing and takes the reservation back. Asked that late so a push that
     * cannot be reserved (its alert gone) never spends what it would grant.
     */
    beforeSend?: () => Promise<boolean>;
    /** Asked before every provider request: false withdraws what is not yet sent. */
    stillWanted?: () => Promise<boolean>;
  } = {},
) {
  const devices = await loadPushDevices(adminSupabase, notification.userId);
  if (devices.length === 0) {
    return;
  }

  let firstTicketId: string | null = null;
  let firstError: string | null = null;
  const pushedAt = new Date().toISOString();
  const content: ExpoPushMessageContent = {
    title: notification.title,
    body: notification.body,
    priority: priorityForNotificationCategory(notification.category),
    data: {
      notificationId: notification.id,
      type: notification.type,
      category: notification.category,
      deepLink: notification.deepLink,
    },
  };

  // Reserve the complete first-send budget before any provider call. A crash or
  // lost result consumes this reservation conservatively; a saved result refunds
  // only the known unused slots when it is finalized under the same claim.
  const batches = chunkValues(devices, EXPO_PUSH_SEND_BATCH_SIZE).map(batch => ({
    devices: batch,
    reservations: batch.map(device => ({
      id: crypto.randomUUID(), retry_claim_id: crypto.randomUUID(),
      notification_id: notification.id, user_id: notification.userId,
      token_id: device.tokenId, expo_push_token: device.expoPushToken, platform: device.platform,
      send_status: 'error', receipt_status: 'error',
      attempt_count: DEFAULT_EXPO_PUSH_MAX_ATTEMPTS, initial_attempt_reservation: true,
      last_attempt_at: pushedAt, retry_claim_until: null,
      receipt_error_code: 'PushRetryOutcomeUnknown',
      receipt_message: 'Initial push budget reserved; provider outcome has not been recorded.',
    })),
  }));
  // One statement, so the reservation is whole or not made at all.
  const reservationIds = batches.flatMap((batch) => batch.reservations.map((reservation) => reservation.id));
  const { error: reserveError } = await adminSupabase
    .from('mobile_push_deliveries')
    .insert(batches.flatMap((batch) => batch.reservations));
  if (reserveError) {
    // The alert is gone (its key no longer matches a row): nothing to push.
    if ((reserveError as { code?: unknown }).code === '23503') return;
    throw new MobileNotificationError('Failed to reserve mobile push deliveries.', 500);
  }

  if (beforeSend && !(await beforeSend())) {
    // Never sent: the reservation goes rather than reading as a lost push.
    const { error: releaseError } = await adminSupabase
      .from('mobile_push_deliveries')
      .delete()
      .in('id', reservationIds);
    if (releaseError) {
      logBackendError('failed_to_release_mobile_push_reservation', { error: releaseError });
    }
    return;
  }

  for (const batch of batches) {
    const outcomes = await sendExpoPushBatchToDevices(batch.devices, content, stillWanted);
    const items = outcomes.map((outcome, index) => {
      const reservation = batch.reservations[index];
      let recorded: Record<string, unknown>;
      if ('failure' in outcome) {
        const message = getErrorMessage(outcome.failure, 'Expo push send failed before the provider accepted the notification.');
        firstError ??= message;
        recorded = {
          status: isRefusedExpoPushRequest(outcome.failure) ? 'refused' : 'retryable',
          message, details: toProviderErrorDetails(outcome.failure),
          attempt_count: getExpoPushAttemptCount(outcome.failure, 1),
        };
      } else if (outcome.result.status === 'ok') {
        firstTicketId ??= outcome.result.id ?? null;
        recorded = { status: 'sent', ticket_id: outcome.result.id, attempt_count: outcome.attemptCount };
      } else {
        const result = outcome.result;
        firstError ??= result.message;
        recorded = {
          status: isPermanentExpoPushRefusal(result.details) ? 'refused' : 'retryable',
          error_code: isRecord(result.details) ? normalizeOptionalString(result.details.error) : null,
          message: result.message, details: result.details, attempt_count: outcome.attemptCount,
        };
      }
      return { delivery_id: reservation.id, claim_id: reservation.retry_claim_id, outcome: recorded };
    });
    const { error: recordError } = await adminSupabase.rpc('record_initial_mobile_push_outcomes', { p_items: items });
    if (recordError) throw new MobileNotificationError('Failed to record initial mobile push outcomes.', 500);
    const { error: finishError } = await adminSupabase.rpc('finish_initial_mobile_push_outcomes', { p_items: items });
    if (finishError) throw new MobileNotificationError('Failed to finalize initial mobile push outcomes.', 500);
  }

  const { error: summaryError } = await adminSupabase
    .from('mobile_notifications')
    .update({
      pushed_at: pushedAt,
      push_ticket_id: firstTicketId,
      push_error: firstError,
    })
    .eq('id', notification.id);

  // Delivery records already hold the durable outcomes. This legacy summary is
  // diagnostic only; report its failure without retrying an accepted push.
  if (summaryError) {
    logBackendError('mobile_push_summary_update_failed', {
      notificationId: notification.id,
      error: summaryError,
    });
  }
}

async function fetchExpoPushReceipts(
  ticketIds: string[],
  fetcher: typeof fetch
): Promise<Record<string, ExpoReceipt>> {
  const response = await fetchWithProviderTimeout(
    'https://exp.host/--/api/v2/push/getReceipts',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Accept-Encoding': 'gzip, deflate',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ids: ticketIds }),
    },
    EXTERNAL_API_REQUEST_TIMEOUT_MS,
    fetcher,
    'Expo push receipts'
  );

  const payload = await response.json().catch(() => null) as {
    data?: unknown;
  } | null;

  if (!response.ok) {
    throw new MobileNotificationError('Expo push receipts request failed.', 502);
  }

  if (!isRecord(payload?.data)) {
    throw new MobileNotificationError('Expo push receipts response was invalid.', 502);
  }

  return payload.data as Record<string, ExpoReceipt>;
}

export async function hasPendingMobilePushReceipts(
  adminSupabase: SupabaseClient,
  { now = new Date() }: { now?: Date } = {}
): Promise<boolean> {
  const dueBefore = new Date(now.getTime() - RECEIPT_MIN_AGE_MINUTES * 60 * 1000).toISOString();
  const { data, error } = await adminSupabase
    .from('mobile_push_deliveries')
    .select('id')
    .eq('receipt_status', 'pending')
    .lte('sent_at', dueBefore)
    .limit(1);

  if (error) {
    throw new MobileNotificationError('Failed to check pending mobile push receipts.', 500);
  }

  return Array.isArray(data) && data.length > 0;
}

async function hasRetryableMobilePushDeliveries(adminSupabase: SupabaseClient): Promise<boolean> {
  const { data, error } = await adminSupabase
    .from('mobile_push_deliveries')
    .select('id')
    .eq('send_status', 'error')
    .eq('receipt_status', 'error')
    .is('push_ticket_id', null)
    .lt('attempt_count', DEFAULT_EXPO_PUSH_MAX_ATTEMPTS)
    .limit(1);

  if (error) {
    throw new MobileNotificationError('Failed to check retryable mobile push deliveries.', 500);
  }

  return Array.isArray(data) && data.length > 0;
}

async function hasMobileNotificationRetentionWork(
  adminSupabase: SupabaseClient,
  now: Date
): Promise<boolean> {
  const deliveryCutoff = new Date(now.getTime() - DELIVERY_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const notificationCutoff = new Date(now.getTime() - READ_NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const { data: deliveryData, error: deliveryError } = await adminSupabase
    .from('mobile_push_deliveries')
    .select('id')
    .lt('created_at', deliveryCutoff)
    .limit(1);

  if (deliveryError) {
    throw new MobileNotificationError('Failed to check mobile push delivery retention.', 500);
  }

  if (Array.isArray(deliveryData) && deliveryData.length > 0) {
    return true;
  }

  const { data: notificationData, error: notificationError } = await adminSupabase
    .from('mobile_notifications')
    .select('id')
    .eq('is_read', true)
    .lt('updated_at', notificationCutoff)
    .limit(1);

  if (notificationError) {
    throw new MobileNotificationError('Failed to check mobile notification retention.', 500);
  }

  return Array.isArray(notificationData) && notificationData.length > 0;
}

export async function hasMobilePushMaintenanceWork(
  adminSupabase: SupabaseClient,
  { now = new Date() }: { now?: Date } = {}
): Promise<boolean> {
  const { data: recorded, error: recordedError } = await adminSupabase.from('mobile_push_deliveries')
    .select('id').not('retry_outcome', 'is', null).limit(1);
  if (recordedError) throw new MobileNotificationError('Failed to check recorded push retries.', 500);
  if (recorded?.length) return true;
  if (await hasPendingMobilePushReceipts(adminSupabase, { now })) {
    return true;
  }

  if (await hasRetryableMobilePushDeliveries(adminSupabase)) {
    return true;
  }

  return hasMobileNotificationRetentionWork(adminSupabase, now);
}

export async function processPendingMobilePushReceipts(
  adminSupabase: SupabaseClient,
  {
    fetcher = fetch,
    now = new Date(),
    batchSize = DEFAULT_RECEIPT_BATCH_SIZE,
    failures: sharedFailures,
  }: {
    fetcher?: typeof fetch;
    now?: Date;
    batchSize?: number;
    failures?: PushMaintenanceFailures;
  } = {}
) {
  const nowIso = now.toISOString();
  const staleThreshold = now.getTime() - (RECEIPT_STALE_AFTER_HOURS * 60 * 60 * 1000);
  const boundedBatchSize = Number.isFinite(batchSize)
    ? Math.max(1, Math.min(Math.trunc(batchSize), MAX_RECEIPT_BATCH_SIZE))
    : DEFAULT_RECEIPT_BATCH_SIZE;
  const failures = sharedFailures ?? new PushMaintenanceFailures();
  const deliveries = await scanPushMaintenance(adminSupabase, 'receipts', boundedBatchSize, now);
  const staleDeliveries = deliveries.filter((delivery) => {
    const sentAt = rowString(delivery, 'sent_at');
    const timestamp = sentAt ? Date.parse(sentAt) : Number.NaN;
    return !rowString(delivery, 'push_ticket_id') || !Number.isFinite(timestamp) || timestamp <= staleThreshold;
  });
  const activeDeliveries = deliveries.filter((delivery) => !staleDeliveries.includes(delivery));

  let staleCount = 0;
  for (const delivery of staleDeliveries) {
    try {
      const deliveryId = rowString(delivery, 'id');
      if (!deliveryId) {
        continue;
      }

      const { error: staleError } = await adminSupabase
        .from('mobile_push_deliveries')
        .update({
          receipt_status: 'stale',
          receipt_checked_at: nowIso,
          receipt_message: 'Receipt unavailable after 24 hours.',
        })
        .eq('id', deliveryId);
      if (staleError) throw new MobileNotificationError('Failed to mark push receipt stale.', 500);
      staleCount += 1;
    } catch (error) { failures.capture('receipts', error, rowString(delivery, 'id') ?? undefined); }
  }

  let updatedCount = 0;
  let disabledTokenCount = 0;
  const receiptLookups = chunkValues(
    activeDeliveries
      .map((delivery) => rowString(delivery, 'push_ticket_id'))
      .filter((ticketId): ticketId is string => Boolean(ticketId)),
    MAX_RECEIPT_BATCH_SIZE
  );
  const receiptsByTicketId: Record<string, ExpoReceipt> = {};

  for (const ticketBatch of receiptLookups) {
    try {
      const nextReceipts = await fetchExpoPushReceipts(ticketBatch, fetcher);
      Object.assign(receiptsByTicketId, nextReceipts);
    } catch (error) { failures.capture('receipts', error); }
  }

  for (const delivery of activeDeliveries) {
    try {
      const deliveryId = rowString(delivery, 'id');
      const tokenId = rowString(delivery, 'token_id');
      const ticketId = rowString(delivery, 'push_ticket_id');

      if (!deliveryId || !ticketId) {
        continue;
      }

      const receipt = receiptsByTicketId[ticketId];
      if (!isRecord(receipt)) {
        continue;
      }

      const receiptDetails = isRecord(receipt.details) ? receipt.details : null;
      const receiptStatus = receipt.status === 'ok' ? 'ok' : 'error';
      const receiptMessage = normalizeOptionalString(receipt.message)
        ?? (receiptStatus === 'ok' ? 'Delivered to push provider.' : 'Expo receipt reported a delivery error.');
      const receiptErrorCode = receiptDetails ? normalizeOptionalString(receiptDetails.error) : null;

      // Keep the receipt pending if retirement fails, so the next run retries it.
      // If the later receipt write fails, retiring an already inactive token is
      // idempotent and preserves the original disabled_at timestamp.
      if (receiptErrorCode === 'DeviceNotRegistered' && tokenId) {
        disabledTokenCount += await retireUnregisteredPushTokens(adminSupabase, [tokenId], nowIso);
      }

      const { error: receiptError } = await adminSupabase
        .from('mobile_push_deliveries')
        .update({
          receipt_status: receiptStatus,
          receipt_checked_at: nowIso,
          receipt_error_code: receiptErrorCode,
          receipt_message: receiptMessage,
          provider_details: receiptDetails,
        })
        .eq('id', deliveryId);
      if (receiptError) throw new MobileNotificationError('Failed to record push receipt.', 500);
      updatedCount += 1;
    } catch (error) { failures.capture('receipts', error, rowString(delivery, 'id') ?? undefined); }
  }

  const summary = {
    checkedCount: deliveries.length,
    updatedCount,
    staleCount,
    disabledTokenCount,
  };
  if (!sharedFailures && failures.count) throw new MobilePushMaintenanceError(failures.firstError, { ...summary, ...failures.summary() });
  return summary;
}

/**
 * The id of the live token row on which `userId` holds `expoPushToken`, or
 * null when there is none.
 *
 * A retry goes to the token string kept on the delivery, ten or twenty minutes
 * after the first attempt. By then a sign-out or a newer token on that phone
 * may have retired the row, or another account may have registered the same
 * token, which leaves it live for that account only: one token is live on at
 * most one row. Asking by account and token, not by the delivery's `token_id`,
 * is asking exactly that, and it covers a delivery whose token row was deleted
 * (`token_id` null) with the same rule.
 */
async function findLivePushTokenId(
  adminSupabase: SupabaseClient,
  userId: string,
  expoPushToken: string,
): Promise<string | null> {
  const { data, error } = await adminSupabase
    .from('mobile_push_tokens')
    .select('id')
    .eq('user_id', userId)
    .eq('expo_push_token', expoPushToken)
    .eq('is_active', true)
    .maybeSingle();

  if (error) {
    throw new MobileNotificationError('Failed to load push token for push retry.', 500);
  }

  return isRecord(data) ? rowString(data, 'id') : null;
}

/**
 * The push preferences `userId` holds now, for a retry.
 *
 * Read, never made. `ensureMobileNotificationPreferences` inserts a row where
 * there is none, which suits a request the account itself makes. The first send
 * has already made this account's row and only deleting the account removes
 * it, so an insert here could only race that deletion, and its failure would
 * fail the run where a read gives an answer. A missing row is read as the
 * defaults a new row would hold.
 */
async function readPushPreferencesForRetry(
  adminSupabase: SupabaseClient,
  userId: string,
): Promise<MobileNotificationPreferences> {
  const { data, error } = await adminSupabase
    .from('mobile_notification_preferences')
    .select('push_enabled, generation_enabled, commerce_enabled, social_enabled')
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new MobileNotificationError('Failed to load notification preferences for push retry.', 500);
  }

  return toMobileNotificationPreferences(isRecord(data) ? data : null);
}

/**
 * Closes a delivery the retry job has decided not to send, with the reason.
 *
 * Closed, not passed over. Left open it keeps its attempts, so it would go out
 * late the day its token row came back to life or the account switched its
 * alerts back on, and until then every run would be told there is work.
 */
async function closeUnsentPushDelivery(
  adminSupabase: SupabaseClient,
  deliveryId: string,
  checkedAt: string,
  reason: string,
) {
  const { error } = await adminSupabase
    .from('mobile_push_deliveries')
    .update({
      receipt_status: failedSendReceiptStatus(false),
      receipt_checked_at: checkedAt,
      receipt_message: reason,
    })
    .eq('id', deliveryId)
    .eq('send_status', 'error')
    .eq('receipt_status', 'error')
    .is('retry_outcome', null);
  if (error) throw new MobileNotificationError('Failed to close unsent push delivery.', 500);
}

async function finishRecordedPushRetry(adminSupabase: SupabaseClient, deliveryId: string, claimId: string) {
  const { data, error } = await adminSupabase.rpc('finish_mobile_push_retry', {
    p_delivery_id: deliveryId, p_claim_id: claimId,
  });
  if (error) throw new MobileNotificationError('Failed to finalize push retry.', 500);
  return isRecord(data) && data.applied === true ? data : null;
}

async function recoverRecordedPushRetries(adminSupabase: SupabaseClient, now: Date, failures: PushMaintenanceFailures) {
  const data = await scanPushMaintenance(adminSupabase, 'recorded', RETRYABLE_DELIVERY_BATCH_SIZE, now);
  let recoveredCount = 0;
  let disabledTokenCount = 0;
  for (const row of data) {
    try {
      const completion = await finishRecordedPushRetry(adminSupabase, String(row.id), String(row.retry_claim_id));
      if (!completion) continue;
      recoveredCount += 1;
      disabledTokenCount += normalizeNonNegativeInteger(completion.disabledTokenCount);
    } catch (error) { failures.capture('recorded', error, rowString(row, 'id') ?? undefined); }
  }
  return { recoveredCount, disabledTokenCount };
}

async function processRetryableMobilePushDeliveries(
  adminSupabase: SupabaseClient,
  {
    fetcher = fetch,
    now = new Date(),
    batchSize = RETRYABLE_DELIVERY_BATCH_SIZE,
    failures,
  }: {
    fetcher?: typeof fetch;
    now?: Date;
    batchSize?: number;
    failures: PushMaintenanceFailures;
  }
) {
  const nowIso = now.toISOString();
  const boundedBatchSize = Number.isFinite(batchSize)
    ? Math.max(1, Math.min(Math.trunc(batchSize), RETRYABLE_DELIVERY_BATCH_SIZE))
    : RETRYABLE_DELIVERY_BATCH_SIZE;

  const deliveries = await scanPushMaintenance(adminSupabase, 'retries', boundedBatchSize, now);
  let retriedCount = 0;
  let skippedCount = 0;
  let resentCount = 0;
  let retryFailedCount = 0;
  let disabledTokenCount = 0;

  for (const delivery of deliveries) {
    try {
      const deliveryId = rowString(delivery, 'id');
      const notificationId = rowString(delivery, 'notification_id');
      const userId = rowString(delivery, 'user_id');
      const expoPushToken = rowString(delivery, 'expo_push_token');
      const priorAttemptCount = rowNumber(delivery, 'attempt_count', 0);

      if (!deliveryId || !userId || !expoPushToken) {
        continue;
      }

      // The alert is gone (a named save taken back, a block, an account or post
      // deleted): its delivery stays for the receipt, and is never sent again.
      if (!notificationId) {
        await closeUnsentPushDelivery(adminSupabase, deliveryId, nowIso, 'Notification no longer exists.');
        continue;
      }

      const { data: notificationData, error: notificationError } = await adminSupabase
        .from('mobile_notifications')
        .select('id, type, category, title, body, deep_link')
        .eq('id', notificationId)
        .maybeSingle();

      if (notificationError) {
        throw new MobileNotificationError('Failed to load notification for push retry.', 500);
      }

      if (!notificationData) {
        await closeUnsentPushDelivery(adminSupabase, deliveryId, nowIso, 'Notification no longer exists.');
        continue;
      }

      const notification = toMobileNotificationRecord(notificationData as NotificationRow);

      // The first send asked the account's preferences. Pausing push in the app
      // changes those and leaves the token live, so the token check below does
      // not cover it: the retry asks them again.
      const preferences = await readPushPreferencesForRetry(adminSupabase, userId);
      if (!shouldPushForPreferences(preferences, notification.category)) {
        skippedCount += 1;
        await closeUnsentPushDelivery(adminSupabase, deliveryId, nowIso, preferences.pushEnabled
          ? `Not retried: ${notification.category} alerts are switched off for this account.`
          : 'Not retried: push alerts are paused for this account.');
        continue;
      }

      // Asked last, so that nothing but the request stands between the answer
      // and the send.
      const liveTokenId = await findLivePushTokenId(adminSupabase, userId, expoPushToken);
      if (!liveTokenId) {
        skippedCount += 1;
        await closeUnsentPushDelivery(
          adminSupabase,
          deliveryId,
          nowIso,
          'Not retried: the push token is no longer active for this account.',
        );
        continue;
      }

      const { data: claimId, error: claimError } = await adminSupabase.rpc('claim_mobile_push_retry', {
        p_delivery_id: deliveryId,
        p_expected_attempt_count: priorAttemptCount,
      });
      if (claimError) throw new MobileNotificationError('Failed to claim push retry.', 500);
      if (typeof claimId !== 'string') continue;
      retriedCount += 1;

      // The claim durably spends one attempt before the request. One provider
      // request per claim keeps failed writes and worker death within the cap.
      let outcome: Record<string, unknown>;
      try {
        const result = await sendExpoPushNotification({
          expoPushToken,
          title: notification.title,
          body: notification.body,
          priority: priorityForNotificationCategory(notification.category),
          data: {
            notificationId: notification.id,
            type: notification.type,
            category: notification.category,
            deepLink: notification.deepLink,
          },
          fetcher,
        });
        outcome = result.status === 'ok'
          ? { status: 'sent', ticket_id: result.id }
          : {
            status: isPermanentExpoPushRefusal(result.details) ? 'refused' : 'retryable',
            error_code: isRecord(result.details) ? normalizeOptionalString(result.details.error) : null,
            message: result.message,
            details: isRecord(result.details) ? result.details : null,
          };
      } catch (error) {
        outcome = {
          status: isRefusedExpoPushRequest(error) ? 'refused' : 'retryable',
          message: getErrorMessage(error, 'Expo push retry failed.'),
          details: toProviderErrorDetails(error),
        };
      }

      // Finalization is fenced by the claim and atomically retires invalid tokens.
      // A failed write leaves the spent attempt durable; never resend here.
      const { data: recorded, error: recordError } = await adminSupabase.rpc('record_mobile_push_retry_outcome', {
        p_delivery_id: deliveryId, p_claim_id: claimId, p_outcome: outcome,
      });
      if (recordError) throw new MobileNotificationError('Failed to record push retry.', 500);
      if (recorded !== true) continue;
      const completion = await finishRecordedPushRetry(adminSupabase, deliveryId, claimId);
      if (!completion) continue;
      disabledTokenCount += normalizeNonNegativeInteger(completion.disabledTokenCount);
      if (outcome.status === 'sent') resentCount += 1;
      else retryFailedCount += 1;
    } catch (error) { failures.capture('retries', error, rowString(delivery, 'id') ?? undefined); }
  }

  return {
    retryableCount: deliveries.length,
    retriedCount,
    retrySkippedCount: skippedCount,
    resentCount,
    retryFailedCount,
    retryDisabledTokenCount: disabledTokenCount,
  };
}

async function pruneMobileNotificationRetention(
  adminSupabase: SupabaseClient,
  { now = new Date() }: { now?: Date } = {}
) {
  const deliveryCutoff = new Date(now.getTime() - DELIVERY_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const notificationCutoff = new Date(now.getTime() - READ_NOTIFICATION_RETENTION_DAYS * 24 * 60 * 60 * 1000).toISOString();

  const { data, error } = await adminSupabase.rpc('prune_mobile_notification_retention', {
    p_delivery_cutoff: deliveryCutoff,
    p_notification_cutoff: notificationCutoff,
    p_limit: 5000,
  });

  if (error) {
    throw new MobileNotificationError('Failed to prune mobile notification history.', 500);
  }

  const retention = isRecord(data) ? data : {};

  return {
    deliveryRetentionDays: DELIVERY_RETENTION_DAYS,
    readNotificationRetentionDays: READ_NOTIFICATION_RETENTION_DAYS,
    deliveriesDeleted: normalizeNonNegativeInteger(retention.deliveriesDeleted),
    notificationsDeleted: normalizeNonNegativeInteger(retention.notificationsDeleted),
    retentionBatchLimitReached: retention.batchLimitReached === true,
  };
}

export async function processMobilePushMaintenance(
  adminSupabase: SupabaseClient,
  {
    fetcher = fetch,
    now = new Date(),
    batchSize = DEFAULT_RECEIPT_BATCH_SIZE,
  }: {
    fetcher?: typeof fetch;
    now?: Date;
    batchSize?: number;
  } = {}
) {
  const failures = new PushMaintenanceFailures();
  async function phase<T>(name: PushMaintenancePhase, run: () => Promise<T>, fallback: T): Promise<T> {
    try { return await run(); } catch (error) { failures.capture(name, error); return fallback; }
  }
  const recoverySummary = await phase('recorded', () => recoverRecordedPushRetries(adminSupabase, now, failures), { recoveredCount: 0, disabledTokenCount: 0 });
  const receiptSummary = await phase('receipts', () => processPendingMobilePushReceipts(adminSupabase, {
    fetcher, now, batchSize, failures,
  }), { checkedCount: 0, updatedCount: 0, staleCount: 0, disabledTokenCount: 0 });
  const retrySummary = await phase('retries', () => processRetryableMobilePushDeliveries(adminSupabase, {
    fetcher, now, failures,
  }), { retryableCount: 0, retriedCount: 0, retrySkippedCount: 0, resentCount: 0, retryFailedCount: 0, retryDisabledTokenCount: 0 });
  const retentionSummary = await phase('retention', () => pruneMobileNotificationRetention(adminSupabase, { now }), {
    deliveryRetentionDays: DELIVERY_RETENTION_DAYS, readNotificationRetentionDays: READ_NOTIFICATION_RETENTION_DAYS,
    deliveriesDeleted: 0, notificationsDeleted: 0, retentionBatchLimitReached: false,
  });

  const summary = {
    ...receiptSummary,
    ...retrySummary,
    ...retentionSummary,
    ...failures.summary(),
    recoveredRetryCount: recoverySummary.recoveredCount,
    disabledTokenCount: receiptSummary.disabledTokenCount + retrySummary.retryDisabledTokenCount + recoverySummary.disabledTokenCount,
  };
  if (failures.count) throw new MobilePushMaintenanceError(failures.firstError, summary);
  return summary;
}

export async function createMobileNotification({
  adminSupabase,
  userId,
  actorUserId = null,
  type,
  category,
  title,
  body,
  deepLink = null,
  objectType = null,
  objectId = null,
  dedupeKey = null,
  aggregationKey = null,
  shouldPush,
}: {
  adminSupabase: SupabaseClient;
  userId: string;
  actorUserId?: string | null;
  type: MobileNotificationType;
  category: MobileNotificationCategory;
  title: string;
  body: string;
  deepLink?: string | null;
  objectType?: string | null;
  objectId?: string | null;
  dedupeKey?: string | null;
  aggregationKey?: string | null;
  /**
   * Asked only once a push would really go out: the alert written anew (a
   * grouped alert's first event, or a new row), push allowed for its category
   * and a live device to take it. False keeps it in Alerts without a push. A
   * post's save alerts pass one so the creator's phone hears about that post's
   * saves at most once a quarter-hour.
   */
  shouldPush?: () => Promise<boolean>;
}): Promise<MobileNotificationRecord | null> {
  if (actorUserId && actorUserId === userId) {
    return null;
  }

  if (dedupeKey) {
    const { data: duplicate, error: duplicateError } = await adminSupabase
      .from('mobile_notifications')
      .select('*')
      .eq('user_id', userId)
      .eq('dedupe_key', dedupeKey)
      .maybeSingle();

    if (duplicateError) {
      throw new MobileNotificationError('Failed to check mobile notification history.', 500);
    }

    if (duplicate) {
      return toMobileNotificationRecord(duplicate as NotificationRow);
    }
  }

  if (aggregationKey) {
    const { notification, wasCreated } = await createAggregatedMobileNotification({
      adminSupabase,
      userId,
      actorUserId,
      type,
      category,
      title,
      body,
      deepLink,
      objectType,
      objectId,
      dedupeKey,
      aggregationKey,
    });

    if (wasCreated) {
      await pushWrittenNotification(adminSupabase, notification, userId, category, { shouldPush });
    }

    return notification;
  }

  const { data: inserted, error: insertError } = await adminSupabase
    .from('mobile_notifications')
    .insert({
      user_id: userId,
      actor_user_id: actorUserId,
      type,
      category,
      title,
      body,
      deep_link: deepLink,
      object_type: objectType,
      object_id: objectId,
      dedupe_key: dedupeKey,
      aggregation_key: aggregationKey,
    })
    .select('*')
    .single();

  if (insertError) {
    throw new MobileNotificationError('Failed to create mobile notification history.', 500);
  }

  const notification = toMobileNotificationRecord(inserted as NotificationRow);
  await pushWrittenNotification(adminSupabase, notification, userId, category, { shouldPush });

  return notification;
}

/**
 * Pushes an alert just written anew, if its owner's preferences allow it and a
 * device can take it. The devices are read only once a push is allowed: an
 * owner with push off has nothing else of theirs read. `shouldPush` is asked
 * last, once the push is reserved, so an owner with push off or no device never
 * spends a post's push slot. A failed push is logged.
 */
async function pushWrittenNotification(
  adminSupabase: SupabaseClient,
  notification: MobileNotificationRecord,
  userId: string,
  category: MobileNotificationCategory,
  {
    shouldPush,
    stillWanted,
  }: {
    shouldPush?: () => Promise<boolean>;
    stillWanted?: () => Promise<boolean>;
  } = {},
) {
  const preferences = await ensureMobileNotificationPreferences(adminSupabase, userId);

  if (shouldPushForPreferences(preferences, category)) {
    try {
      await sendMobilePushForNotification(adminSupabase, { ...notification, userId }, {
        beforeSend: shouldPush,
        stillWanted,
      });
    } catch (error) {
      logBackendError('failed_to_send_mobile_push_notification', { error: error });
    }
  }
}

/**
 * How long a named save alert's push waits before it goes, and then only if
 * the save still stands: an accidental save taken back at once never reaches
 * the creator's lock screen, where a push already shown cannot be taken back.
 * The alert is in Alerts from the start. The owner's choice, 2026-10-20.
 */
export const NAMED_SAVE_PUSH_HOLD_MS = 30_000;

/** Whether an alert still stands, asked before its push goes; a failed read counts as gone. */
async function alertStillStands(adminSupabase: SupabaseClient, notificationId: string) {
  try {
    const { data, error } = await adminSupabase
      .from('mobile_notifications')
      .select('id')
      .eq('id', notificationId)
      .maybeSingle();
    return !error && Boolean(data);
  } catch {
    return false;
  }
}

/**
 * The alert naming whoever saved ("@maya saved your post"), written by
 * `create_post_save_alert`, which decides whether the saver may be named (told
 * on record, a handle they chose, no block between the two) and ties the alert
 * to the save, so it goes when the save does. Null when the saver may not be
 * named: the caller then writes the grouped "Someone" alert instead.
 *
 * Its push waits `pushHoldMs`, then goes only while the alert stands, checked
 * again before every request to the provider.
 */
async function createNamedSaveAlert({
  adminSupabase,
  postId,
  saverUserId,
  body,
  deepLink,
  pushHoldMs,
}: {
  adminSupabase: SupabaseClient;
  postId: string;
  saverUserId: string;
  body: string;
  deepLink: string;
  pushHoldMs: number;
}): Promise<{ notification: MobileNotificationRecord | null } | null> {
  const { data, error } = await adminSupabase.rpc('create_post_save_alert', {
    p_post_id: postId,
    p_saver_user_id: saverUserId,
    p_body: body,
    p_deep_link: deepLink,
  });

  if (error) {
    throw new MobileNotificationError('Failed to create mobile notification history.', 500);
  }
  if (!isRecord(data) || typeof data.nameable !== 'boolean') {
    throw new MobileNotificationError('Named save alert response was invalid.', 500);
  }
  if (!data.nameable) {
    return null;
  }

  const { notification, wasCreated } = readWrittenNotification(data, 'Named save alert');
  const recipientUserId = isRecord(data.notification) ? rowString(data.notification, 'user_id') : null;
  if (wasCreated && notification && recipientUserId) {
    await wait(pushHoldMs);
    await pushWrittenNotification(adminSupabase, notification, recipientUserId, 'social', {
      shouldPush: () => claimPostSavePush(adminSupabase, recipientUserId, postId),
      stillWanted: () => alertStillStands(adminSupabase, notification.id),
    });
  }
  return { notification };
}

async function createMobileNotificationSafely(params: Parameters<typeof createMobileNotification>[0]) {
  try {
    return await createMobileNotification(params);
  } catch (error) {
    logBackendError('failed_to_create_mobile_notification', { error: error });
    return null;
  }
}

function generationLabel(category?: string | null, model?: string | null) {
  if (category === 'video' || category === 'ugc-ad') return 'video';
  if (category === 'motion') return 'motion render';
  if (category === 'text') return 'post';
  if (category === 'audio' || (model && isAudioModel(model))) {
    // Voiceovers and sound effects are both stored as `audio`, so the model is
    // what tells them apart. The names follow the workflow builder's Voiceover
    // and Sound FX nodes. Audio from a model in neither table stays "audio".
    // The owner library names the creation with the same call (`audioKind`),
    // so the push and the screen it opens cannot disagree about what it is.
    const kind = getAudioGenerationKind(model);
    return kind === 'sound-effect' ? 'sound effect' : kind;
  }
  return 'image';
}

/** What the notifier is told about the generation it announces. */
export type GenerationNotificationSubject = {
  id: string;
  user_id: string;
  category?: string | null;
  model?: string | null;
  /**
   * The template run this generation is a step of, as the caller read it:
   * `null` for every other creation. Left `undefined`, the column was not
   * read and the notifier reads it, so a caller passes on what it has and
   * never turns a missing value into `null`.
   */
  template_run_id?: string | null;
};

/**
 * Why a finished template step is announced: its result waits for the person's
 * review, or it is the result of the run. `template-step-announcement.ts`
 * tells the two apart, and tells them from a step that is neither.
 */
export type FinishedTemplateStep = 'review' | 'result';

/**
 * The run a generation is a step of, for a caller that did not say. A row that
 * cannot be read is taken for an ordinary creation, which nearly every one is,
 * so the notification still goes out; `readable` says which it was.
 */
async function readTemplateRunId(
  adminSupabase: SupabaseClient,
  generationId: string,
): Promise<{ templateRunId: string | null; readable: boolean }> {
  try {
    const { data, error } = await adminSupabase
      .from('generations')
      .select('template_run_id')
      .eq('id', generationId)
      .maybeSingle();
    if (error) throw error;

    const templateRunId = (data as { template_run_id?: unknown } | null)?.template_run_id;
    return { templateRunId: typeof templateRunId === 'string' ? templateRunId : null, readable: true };
  } catch (error) {
    logBackendError('generation_notification_run_unread', { generationId, error });
    return { templateRunId: null, readable: false };
  }
}

/**
 * The credits a failed creation's settlement gave back, or null when none did.
 * Read here, after the settlement, and never taken from the caller: a row read
 * before it still says `refunded: false`. The settlement returns a held cost
 * once and marks the row `refunded`, so a refunded row with a cost is credits
 * the person has back. An unreadable row costs the sentence, not the notification.
 */
async function readReturnedCredits(adminSupabase: SupabaseClient, generationId: string): Promise<number | null> {
  try {
    const { data, error } = await adminSupabase
      .from('generations')
      .select('cost, refunded')
      .eq('id', generationId)
      .single();
    if (error) throw error;

    const row = data as { cost?: unknown; refunded?: unknown } | null;
    return row?.refunded === true && typeof row.cost === 'number' && Number.isInteger(row.cost) && row.cost > 0
      ? row.cost
      : null;
  } catch (error) {
    logBackendError('generation_notification_refund_unread', { generationId, error });
    return null;
  }
}

/**
 * Whether a picture is one of those a studio run draws for its film (`StudioRecipe.drawings`). A run makes up to eight
 * and goes on by itself when one fails: its person asked for the film, which is announced. Found by the run, as the
 * creation's own row does not say it; a run that cannot be read costs an alert too many.
 */
async function isDrawnForAFilm(adminSupabase: SupabaseClient, generation: GenerationNotificationSubject): Promise<boolean> {
  if (generation.category !== 'image') return false;
  try {
    const { data, error } = await adminSupabase
      .from('anime_studio_runs')
      .select('quote, frame_generation_id, started_generation_id, drawings')
      .eq('user_id', generation.user_id)
      .order('updated_at', { ascending: false })
      .limit(5);
    if (error) throw error;
    return ((data ?? []) as Array<{
      quote?: { drawings?: unknown } | null;
      frame_generation_id?: string | null;
      started_generation_id?: string | null;
      drawings?: ReadonlyArray<Readonly<{ generationId?: string | null; lost?: readonly string[] }>> | null;
    }>).some(({ quote, frame_generation_id: frame, started_generation_id: started, drawings }) => Boolean(quote?.drawings)
      && [frame, started, ...(drawings ?? []).flatMap(({ generationId, lost = [] }) => [generationId, ...lost])].includes(generation.id));
  } catch (error) {
    logBackendError('generation_notification_studio_run_unread', { generationId: generation.id, error });
    return false;
  }
}

/** The creators' own refund line, word for word, so the push and the screen agree. */
function withReturnedCredits(body: string, credits: number | null): string {
  return credits ? `${body} Your ${credits} credit${credits === 1 ? ' was' : 's were'} returned.` : body;
}

function templateStepCopy(label: string, status: 'succeeded' | 'failed', finishedStep?: FinishedTemplateStep) {
  if (status === 'failed') {
    // The recipe is the template's, so the person running it has no prompt to
    // adjust. What they can do is retry the step, and the run is where.
    return { title: `Your ${label} failed`, body: 'Open your template run to retry this step.' };
  }
  if (finishedStep === 'review') {
    return { title: `Your ${label} is ready to review`, body: 'Approve it to keep your template run going.' };
  }
  if (finishedStep === 'result') {
    return { title: `Your ${label} is ready`, body: 'Your template run is finished. Open it to see the result.' };
  }
  return { title: `Your ${label} is ready`, body: 'Open your template run to see it.' };
}

/**
 * Tells the creator a render finished or failed.
 *
 * An ordinary creation opens in the library viewer. A template step cannot:
 * its creation is kept out of the library (only the run's result joins it,
 * once the run has succeeded), so a link to it opens "This isn't available
 * anymore". Its notification leads to the run, where a failed step is retried
 * and a finished one is reviewed, and it is worded for the run.
 *
 * `finishedStep` says why a finished template step is being announced. It is
 * left out for a failure, and means nothing for an ordinary creation.
 */
export async function notifyGenerationStatus(
  adminSupabase: SupabaseClient,
  generation: GenerationNotificationSubject,
  status: 'succeeded' | 'failed',
  finishedStep?: FinishedTemplateStep,
) {
  // A line or a sound made for an edit says how it stands on the edit's own row, a failed one with its
  // credits back. A film has dozens of them: none is an alert, or a push to the creator's phone.
  if (isEditSoundModel(generation.model)) return null;
  const label = generationLabel(generation.category, generation.model);
  const runLookup = generation.template_run_id === undefined
    ? await readTemplateRunId(adminSupabase, generation.id)
    : { templateRunId: generation.template_run_id, readable: true };
  const templateRunId = runLookup.templateRunId || null;
  if (!templateRunId && runLookup.readable && await isDrawnForAFilm(adminSupabase, generation)) return null;
  // A failed creation's push says its credits came back, as its Studio card
  // does. A row that just failed to read is not asked again.
  const returnedCredits = status === 'failed' && !templateRunId && runLookup.readable
    ? await readReturnedCredits(adminSupabase, generation.id)
    : null;
  const copy = templateRunId
    ? templateStepCopy(label, status, finishedStep)
    : {
      title: status === 'succeeded' ? `Your ${label} is ready` : `Your ${label} failed`,
      // The web's Alerts prints this body too, so it names no one client.
      body: status === 'succeeded'
        ? 'Open it in your history.'
        : withReturnedCredits(`Open ${siteConfig.name} to try again or adjust the prompt.`, returnedCredits),
    };

  return createMobileNotificationSafely({
    adminSupabase,
    userId: generation.user_id,
    type: status === 'succeeded' ? 'generation_succeeded' : 'generation_failed',
    category: 'generation',
    title: copy.title,
    body: copy.body,
    deepLink: templateRunId
      ? buildMobileNotificationDeepLink({ kind: 'templateRun', runId: templateRunId })
      : buildMobileNotificationDeepLink({ kind: 'generation', generationId: generation.id }),
    objectType: 'generation',
    objectId: generation.id,
    dedupeKey: `generation:${generation.id}:${status}`,
  });
}

/**
 * Tells the person that a studio run ended before its film was begun, and why. Its pictures are announced neither made
 * nor failed, so this is the only word that it is over for somebody who has left its page. One that waits for credits
 * says so in the same way, each time it does (`waitingSince`). It never throws.
 */
export async function notifyStudioRunStopped(
  adminSupabase: SupabaseClient,
  params: { runId: string; userId: string; name: string; why: string; waitingSince?: string },
) {
  return createMobileNotificationSafely({
    adminSupabase,
    userId: params.userId,
    type: 'generation_failed',
    category: 'generation',
    title: `${params.name} ${params.waitingSince ? 'is waiting' : 'stopped'}`,
    body: params.why,
    deepLink: buildMobileNotificationDeepLink({ kind: 'notifications' }),
    objectType: 'studio_run',
    objectId: params.runId,
    dedupeKey: `studio-run:${params.runId}:${params.waitingSince ? `waiting:${params.waitingSince}` : 'stopped'}`,
  });
}

/**
 * Tells the person their template run was ended on our side.
 *
 * A run announces nothing itself while it works: its steps do, as each one
 * finishes or fails. A run that is given up on has no step that failed, so
 * this is the only word that it is over. It leads to the run, which says the
 * same and offers a new one, and it never throws: the run has ended whatever
 * becomes of the notification.
 */
export async function notifyTemplateRunStopped(
  adminSupabase: SupabaseClient,
  params: { runId: string; userId: string },
) {
  return createMobileNotificationSafely({
    adminSupabase,
    userId: params.userId,
    type: 'generation_failed',
    category: 'generation',
    title: 'Your template run stopped',
    body: 'A problem on our side ended it. Open it to start again.',
    deepLink: buildMobileNotificationDeepLink({ kind: 'templateRun', runId: params.runId }),
    objectType: 'template_run',
    objectId: params.runId,
    dedupeKey: `template-run:${params.runId}:stopped`,
  });
}

/**
 * Tells the creator their workflow run was ended on our side.
 *
 * A canvas run announces nothing itself: each render does, as it finishes or
 * fails. The steps a given-up run never reached have no render to speak for
 * them, so this is the only word that the run is over for someone who has
 * left the canvas. On the web it leads to the canvas, where each step that
 * did not run says so. It never throws: the run has ended whatever becomes of
 * the notification.
 */
export async function notifyWorkflowRunStopped(
  adminSupabase: SupabaseClient,
  params: { runId: string; canvasId: string; userId: string },
) {
  return createMobileNotificationSafely({
    adminSupabase,
    userId: params.userId,
    type: 'generation_failed',
    category: 'generation',
    title: 'Your workflow run stopped',
    body: 'A problem on our side ended it. Open the workflow to run it again.',
    deepLink: buildMobileNotificationDeepLink({ kind: 'workflowCanvas', canvasId: params.canvasId }),
    objectType: 'workflow_run',
    objectId: params.runId,
    dedupeKey: `workflow-run:${params.runId}:stopped`,
  });
}

/**
 * Tells the person a step of their template run could not be started.
 *
 * A step whose generation fails is announced with that generation. This step
 * has none: the database refused to start it before any credits were held,
 * so nothing else will say that the run is waiting on the person here. It
 * leads to the run, where the step is retried, or where a new run is started
 * when a retry would be refused as well. One per step row, and it never
 * throws: the step has failed whatever becomes of the notification.
 */
export async function notifyTemplateRunStepRefused(
  adminSupabase: SupabaseClient,
  params: { runId: string; stepId: string; userId: string; canRetry: boolean },
) {
  return createMobileNotificationSafely({
    adminSupabase,
    userId: params.userId,
    type: 'generation_failed',
    category: 'generation',
    title: 'A step in your template run could not start',
    body: params.canRetry
      ? 'A problem on our side stopped it. Open the run to retry the step.'
      : 'A problem on our side stopped it. Open the run to start a new one.',
    deepLink: buildMobileNotificationDeepLink({ kind: 'templateRun', runId: params.runId }),
    objectType: 'template_run',
    objectId: params.runId,
    dedupeKey: `template-run:${params.runId}:step:${params.stepId}:refused`,
  });
}

export async function notifyMobileCreditPurchase(
  adminSupabase: SupabaseClient,
  params: { userId: string; credits: number | null; transactionId?: string | null }
) {
  return createMobileNotificationSafely({
    adminSupabase,
    userId: params.userId,
    type: 'credits_purchased',
    category: 'commerce',
    title: 'Credits added',
    body: typeof params.credits === 'number'
      // Grouped: balances run to five figures, and an ungrouped run of digits
      // in a push notification reads as noise rather than a number.
      ? `Your balance is now ${params.credits.toLocaleString('en-IN')} credits.`
      : 'Your credit purchase is complete.',
    deepLink: '/profile',
    objectType: 'credits',
    objectId: params.transactionId ?? null,
    dedupeKey: params.transactionId ? `credits:${params.transactionId}` : null,
  });
}

export async function notifyReferralReward(
  adminSupabase: SupabaseClient,
  params: {
    userId: string;
    credits: number;
    rewardId: string;
    reversed?: boolean;
    eventKey?: string;
  }
) {
  // Financial ledger data supplies notification content. The same transaction
  // persists history and push work, so a process death cannot split them.
  try {
    const eventKey = params.eventKey?.trim();
    if (!eventKey) throw new Error('Referral notification event identity is required');
    const result = await deliverReferralRewardNotifications(adminSupabase, eventKey);
    if (result.failed > 0) throw new Error('Referral notification delivery deferred');
    return result;
  } catch (error) {
    logBackendError('failed_to_create_mobile_notification', { error });
    return null;
  }
}

export async function notifyMobilePurchasesRestored(adminSupabase: SupabaseClient, userId: string) {
  return createMobileNotificationSafely({
    adminSupabase,
    userId,
    type: 'purchases_restored',
    category: 'commerce',
    title: 'Purchase history refreshed',
    body: `Your ${siteConfig.name} credit balance was checked against verified purchase history.`,
    deepLink: '/profile',
    objectType: 'purchase_history_refresh',
    objectId: userId,
    dedupeKey: `purchase-history-refresh:${userId}:${new Date().toISOString().slice(0, 10)}`,
  });
}

export async function notifyMarketplaceUnlockCompleted(
  adminSupabase: SupabaseClient,
  params: {
    buyerUserId: string;
    sellerUserId: string;
    assetId: string;
    alreadyProcessed?: boolean;
  }
) {
  if (params.alreadyProcessed) return null;

  await createMobileNotificationSafely({
    adminSupabase,
    userId: params.buyerUserId,
    type: 'marketplace_unlocked',
    category: 'commerce',
    title: 'Resource unlocked',
    body: 'Your marketplace resource is ready to open.',
    deepLink: buildMobileNotificationDeepLink({ kind: 'marketplaceResource', resourceId: params.assetId }),
    objectType: 'marketplace_asset',
    objectId: params.assetId,
    dedupeKey: `marketplace-unlock:${params.assetId}:${params.buyerUserId}`,
  });

  return createMobileNotificationSafely({
    adminSupabase,
    userId: params.sellerUserId,
    actorUserId: params.buyerUserId,
    type: 'marketplace_unlocked',
    category: 'commerce',
    title: 'You made a resource sale',
    body: 'Someone unlocked your marketplace resource.',
    deepLink: buildMobileNotificationDeepLink({ kind: 'marketplaceResource', resourceId: params.assetId }),
    objectType: 'marketplace_asset',
    objectId: params.assetId,
    dedupeKey: `marketplace-sale:${params.assetId}:${params.buyerUserId}`,
  });
}

/**
 * Tells the buyer their resources are open, and the seller about the sale.
 *
 * The seller's alert is commerce, as a sale is: filed as social it went out at
 * default priority and the social switch silenced it. It opens Your Sales,
 * where the listing and the payout balance are. `free` says the buyer paid
 * nothing, so the seller hears of an open rather than a sale; every other
 * unlock (credits, a store purchase, a Razorpay checkout) is a sale.
 *
 * The seller's alert names the buyer by their handle: a paid buyer as Recent
 * sales lists them, and a free open too (the owner's decision, 2026-10-20). A
 * buyer with no handle, or one that cannot be read, stays unnamed: that costs
 * the name, never the alert. The database takes the name back out of an alert
 * written across a block, when a block comes later, and when the buyer's
 * account is deleted (20261020053858); the push is sent from the stored row,
 * so it carries the words the alert was stored with.
 */
export async function notifyPostResourceUnlockCompleted(
  adminSupabase: SupabaseClient,
  params: {
    buyerUserId: string;
    ownerUserId: string;
    postId: string;
    bundleId?: string | null;
    free?: boolean;
    alreadyProcessed?: boolean;
  }
) {
  if (params.alreadyProcessed) return null;

  await createMobileNotificationSafely({
    adminSupabase,
    userId: params.buyerUserId,
    type: 'post_resource_unlocked',
    category: 'commerce',
    // The glossary's words (2026-10-27): what was bought is a recipe.
    title: 'Recipe unlocked',
    body: 'The prompt and files are ready.',
    deepLink: buildMobileNotificationDeepLink({ kind: 'showcasePostRecipe', postId: params.postId }),
    objectType: 'post',
    objectId: params.postId,
    dedupeKey: `post-resource-unlock:${params.postId}:${params.buyerUserId}`,
  });

  const buyerHandle = await loadProfileHandle(adminSupabase, params.buyerUserId);

  return createMobileNotificationSafely({
    adminSupabase,
    userId: params.ownerUserId,
    actorUserId: params.buyerUserId,
    type: 'post_resource_unlocked',
    category: 'commerce',
    ...sellerUnlockWords(Boolean(params.free), buyerHandle),
    deepLink: buildMobileNotificationDeepLink({ kind: 'sellerDashboard' }),
    objectType: 'post',
    objectId: params.postId,
    dedupeKey: `post-resource-sale:${params.postId}:${params.buyerUserId}`,
  });
}

/**
 * The seller's words for an unlock. The name takes the place "A creator" or
 * "Someone" held; a named free open's title already says who, so its body says
 * what they have now. `unnamed_sale_alert_words` (20261027180743, which still
 * matches the words written before it) turns the named words back into the
 * unnamed ones, so the two change together.
 */
export function sellerUnlockWords(free: boolean, buyerHandle: string | null) {
  if (free) {
    return buyerHandle
      ? { title: `@${buyerHandle} got your free recipe`, body: 'They have the prompt and files now.' }
      : { title: 'Someone got your free recipe', body: 'A creator got the free recipe on your post.' };
  }
  return {
    title: 'You made a sale',
    body: `${buyerHandle ? `@${buyerHandle}` : 'A creator'} bought your recipe.`,
  };
}

/** An operator's note closed as a sentence, so the line written after it reads as its own. */
function asSentence(text: string) {
  return /[.!?…]['"’”)\]]*$/u.test(text) ? text : `${text}.`;
}

/**
 * Tells a seller what became of their payout request once an operator settled
 * it. A paid request's money has left the platform. A rejected one's is back
 * in the payout balance, so the seller can ask again once they know why: a
 * rejection must carry a reason the seller can read, and until now only the
 * web's payout history showed it. Both open Your Sales, where the balance is.
 * Never throws: the payout is settled whatever becomes of the notification.
 */
export async function notifyCreatorPayoutResolved(
  adminSupabase: SupabaseClient,
  params: {
    userId: string;
    requestId: string;
    status: 'paid' | 'rejected';
    /** The request's amount as the payout panel prints it ("$150.00"). */
    amountUsd: string;
    /** The operator's note, as stored; a rejection always has one. */
    reason: string | null;
  },
) {
  const paid = params.status === 'paid';
  const reason = params.reason?.trim();
  const balanceLine = `${params.amountUsd} is back in your payout balance.`;

  return createMobileNotificationSafely({
    adminSupabase,
    userId: params.userId,
    type: paid ? 'creator_payout_paid' : 'creator_payout_rejected',
    category: 'commerce',
    title: paid ? 'Payout sent' : 'Payout not sent',
    body: paid
      ? `We sent ${params.amountUsd} to your payout account.`
      : (reason ? `${asSentence(reason)} ${balanceLine}` : balanceLine),
    deepLink: buildMobileNotificationDeepLink({ kind: 'sellerDashboard' }),
    objectType: 'creator_payout_request',
    objectId: params.requestId,
    dedupeKey: `creator-payout:${params.requestId}:${params.status}`,
  });
}

/**
 * The operator answered the account's support conversation. One alert per
 * reply, pushed under `system`, which no category switch turns off: an answer
 * the account asked for is never muted with the social alerts.
 */
export async function notifySupportReplied(
  adminSupabase: SupabaseClient,
  params: {
    userId: string;
    conversationId: string;
    messageId: string;
    /** The reply as stored (a photo's caption, or empty); the alert carries its start. */
    replyBody: string;
    /** The reply is a photo: the alert says "📷 Photo", or "📷" and the caption. */
    hasPhoto?: boolean;
  },
) {
  return createMobileNotificationSafely({
    adminSupabase,
    userId: params.userId,
    type: 'support_reply',
    category: 'system',
    ...supportReplyAlertWords(params.replyBody, params.hasPhoto === true),
    deepLink: buildMobileNotificationDeepLink({ kind: 'support' }),
    objectType: 'support_conversation',
    objectId: params.conversationId,
    dedupeKey: supportReplyNotificationKey(params.messageId),
  });
}

/** The key a support reply's alert is written under: one alert per reply. */
export function supportReplyNotificationKey(messageId: string) {
  return `support-reply:${messageId}`;
}

/**
 * Support deleted its reply for everyone: its alert goes from the account's
 * Alerts too, which would otherwise keep the reply's first words. A push
 * already shown on a phone stays there; nothing can call it back.
 */
export async function withdrawSupportReplyNotification(
  adminSupabase: SupabaseClient,
  params: { userId: string; messageId: string },
) {
  const { error } = await adminSupabase
    .from('mobile_notifications')
    .delete()
    .eq('user_id', params.userId)
    .eq('dedupe_key', supportReplyNotificationKey(params.messageId));
  if (error) throw new MobileNotificationError('Failed to withdraw the support reply alert.', 500);
}

/** Support edited its reply: the alert says what the reply says now. */
export async function rewordSupportReplyNotification(
  adminSupabase: SupabaseClient,
  params: { userId: string; messageId: string; replyBody: string; hasPhoto?: boolean },
) {
  const { title, body } = supportReplyAlertWords(params.replyBody, params.hasPhoto === true);
  const { error } = await adminSupabase
    .from('mobile_notifications')
    .update({ title, body })
    .eq('user_id', params.userId)
    .eq('dedupe_key', supportReplyNotificationKey(params.messageId));
  if (error) throw new MobileNotificationError('Failed to update the support reply alert.', 500);
}

export async function notifyCreatorFollowed(
  adminSupabase: SupabaseClient,
  params: { followerUserId: string; followingUserId: string; followerUsername?: string | null }
) {
  return createMobileNotificationSafely({
    adminSupabase,
    userId: params.followingUserId,
    actorUserId: params.followerUserId,
    type: 'creator_followed',
    category: 'social',
    ...creatorFollowedWords(params.followerUsername ?? null),
    objectType: 'profile',
    objectId: params.followerUserId,
    dedupeKey: `creator-follow:${params.followerUserId}:${params.followingUserId}`,
  });
}

/**
 * A follow alert's words, by the follower's handle. The database takes the
 * name and the link to the follower's page back out of an alert written across
 * a block, when a block comes later, and when the follower's account is
 * deleted, which frees the handle for anyone to claim (20261020072851).
 * `unnamed_follow_alert_words` there turns the named words into the ones
 * written for a follower with no handle, so the two change together.
 */
export function creatorFollowedWords(followerUsername: string | null) {
  return {
    title: 'New follower',
    body: followerUsername ? `@${followerUsername} followed you.` : 'Someone followed your creator profile.',
    // The alert names a person, so it opens their page. With no handle to
    // name, it stays on Alerts, where the row is read.
    deepLink: followerUsername
      ? buildMobileNotificationDeepLink({ kind: 'creatorProfile', username: followerUsername })
      : buildMobileNotificationDeepLink({ kind: 'notifications' }),
  };
}

function socialAggregationWindow(date = new Date()) {
  const minutes = Math.floor(date.getTime() / (15 * 60 * 1000));
  return String(minutes);
}

/**
 * Whether a post's save alert may push, asked only once a push is reserved
 * (the alert written anew and still there, push on, a live device): the first
 * for the post in a quarter-hour does, named or not, and later ones wait in
 * Alerts, as when every save alert was grouped. A check that fails lets the
 * push through, since an alert that never reaches the phone is the worse miss.
 */
async function claimPostSavePush(adminSupabase: SupabaseClient, recipientUserId: string, postId: string) {
  try {
    await enforceBackendRateLimit(adminSupabase, {
      ...POST_SAVE_PUSH_RATE_LIMIT,
      key: `${recipientUserId}:${postId}`,
    });
    return true;
  } catch (error) {
    if (error instanceof BackendRateLimitError) {
      return false;
    }
    logBackendError('failed_to_claim_post_save_push', { error });
    return true;
  }
}

export async function notifyPostSocialActivity(
  adminSupabase: SupabaseClient,
  params: {
    // A remix is announced once it is finished, one per output, by
    // `completed-remix-notification.ts`, never through this grouped alert.
    type: 'post_saved' | 'post_shared';
    recipientUserId: string | null | undefined;
    actorUserId: string | null | undefined;
    postId: string;
    /**
     * A save made after the app told its saver that creators can see who
     * saved (`creatorSeesSaver` on the save request). The alert names them only
     * if `create_post_save_alert` agrees: the telling on record and a handle
     * they chose. Saves were private until then, so any other stays "Someone".
     * Shares are never named.
     */
    nameSaver?: boolean;
    /** How long a named alert's push waits (`NAMED_SAVE_PUSH_HOLD_MS`; tests pass 0). */
    pushHoldMs?: number;
  }
) {
  if (!params.recipientUserId || !params.actorUserId) {
    return null;
  }
  // Nobody is told about their own post. Checked here because the anonymous
  // alert below does not keep the actor that would let the writer check it.
  if (params.recipientUserId === params.actorUserId) {
    return null;
  }

  const deepLink = buildMobileNotificationDeepLink({ kind: 'showcasePost', postId: params.postId });

  // The title already states what happened, so the body says what it means for
  // the creator. It used to be one boilerplate line about notifications being
  // grouped — the same sentence under every social alert, which made a busy
  // list read as if nothing in it was worth reading. Grouping is already shown
  // by the update-count chip on the row.
  const body =
    params.type === 'post_saved'
      ? 'It is in their saved media now.'
      : 'They passed it on outside the app.';

  const recipientUserId = params.recipientUserId;

  if (params.type === 'post_saved' && params.nameSaver) {
    // A named save is that person's own alert, once per post, as a follow is
    // (grouped under one name, the others in the quarter-hour would read as
    // theirs), and it belongs to the save: it goes when the save does.
    try {
      const named = await createNamedSaveAlert({
        adminSupabase,
        postId: params.postId,
        saverUserId: params.actorUserId,
        body,
        deepLink,
        pushHoldMs: params.pushHoldMs ?? NAMED_SAVE_PUSH_HOLD_MS,
      });
      if (named) return named.notification;
    } catch (error) {
      logBackendError('failed_to_create_mobile_notification', { error: error });
      return null;
    }
    // Not nameable: "Someone", as below.
  }

  const verb = params.type === 'post_saved' ? 'saved' : 'shared';

  return createMobileNotificationSafely({
    adminSupabase,
    userId: recipientUserId,
    // "Someone" keeps no one: the alert stores no actor, so nothing read from
    // it can name the person behind it.
    actorUserId: null,
    type: params.type,
    category: 'social',
    title: `Someone ${verb} your post`,
    body,
    deepLink,
    objectType: 'post',
    objectId: params.postId,
    aggregationKey: `post-social:${params.type}:${recipientUserId}:${params.postId}:${socialAggregationWindow()}`,
    ...(params.type === 'post_saved'
      ? { shouldPush: () => claimPostSavePush(adminSupabase, recipientUserId, params.postId) }
      : {}),
  });
}
