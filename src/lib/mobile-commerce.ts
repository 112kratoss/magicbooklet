import type { SupabaseClient } from '@supabase/supabase-js';

import { logBackendError, logBackendWarning } from '@/lib/backend-logger';
import {
  notifyReferralRewardSettlement,
  settleCreditPurchaseReferralRewards,
} from '@/lib/credit-referral-integration';
import {
  notifyMarketplaceUnlockCompleted,
  notifyMobileCreditPurchase,
  notifyMobilePurchasesRestored,
  notifyPostResourceUnlockCompleted,
} from '@/lib/mobile-notifications';
import { invalidateMarketplaceResourceListCache as defaultInvalidateMarketplaceResourceListCache } from '@/lib/marketplace-resource-list-cache';
import { recordPostResourceBundlePurchaseFeedEvent } from '@/lib/post-resource-bundle-order-service';
import { formatPostResourceCreditAmount } from '@/lib/post-resource-bundles';
import {
  EXTERNAL_API_REQUEST_TIMEOUT_MS,
  fetchWithProviderTimeout,
  isExternalServiceTimeoutError,
} from '@/lib/provider-fetch';
import { isProductionDeployment } from '@/lib/backend-environment';
import { PRICING_PLAN_MAP, PRICING_PLANS, type PricingPlan, type PricingPlanId } from '@/lib/pricing';
import { getMarketplaceSpendableCredits } from '@/lib/profile';
import type {
  ReferralRewardNotification,
  ReferralRewardSettlement,
} from '@/lib/referral-reward-service';

export type MobilePurchaseProvider = 'app_store' | 'play_store' | 'revenuecat' | 'sandbox';

export type MobilePurchaseEntitlementType =
  | 'credits'
  | 'marketplace_unlock'
  | 'post_resource_unlock';

type MobilePurchaseEntitlement =
  | { type: 'credits'; productId: string; credits: number }
  | { type: 'marketplace_unlock'; productId: string; assetId: string }
  | { type: 'post_resource_unlock'; productId: string; postId: string };

export interface NormalizedMobileCommercePayload {
  provider: MobilePurchaseProvider;
  productId: string;
  transactionId: string | null;
  receiptToken: string | null;
  purchaseIntentId: string | null;
}

export interface MobilePurchaseAuthority {
  entitlementType: MobilePurchaseEntitlementType;
  productId: string;
  purchaseIntentId: string | null;
  resourceId: string | null;
  amountSubunits: number;
  currency: string;
  credits: number | null;
}

export interface MobileCommerceSyncResult {
  success: true;
  entitlement: MobilePurchaseEntitlement['type'];
  credits?: number | null;
  /** The part of `credits` a recipe can still be bought with (a post resource unlock answers it). */
  marketplaceSpendableCredits?: number | null;
  alreadyProcessed?: boolean;
  assetId?: string;
  postId?: string;
  message?: string;
  referralBonusCredits?: number;
}

/**
 * Runs a task once the caller has answered its request. A route with someone
 * waiting on its answer passes one, so the notifications stop holding that
 * answer back.
 */
export type RunAfterResponse = (task: () => Promise<unknown>) => void;

export class MobileCommerceError extends Error {
  constructor(
    message: string,
    public status = 400,
    /**
     * The settlement RPC status behind the refusal, for callers that must tell
     * apart refusals sharing one message.
     */
    public settlementStatus: string | null = null,
    /**
     * Fields the route answers beside `error`, for a refusal a client acts on:
     * the credit unlock's 402 carries the price and the balance it refused, so
     * the buyer can be shown what is missing and offered credits.
     */
    public details: Record<string, unknown> | null = null,
  ) {
    super(message);
    this.name = 'MobileCommerceError';
  }
}

/**
 * A purchase the restore left alone, reported rather than failing the restore.
 * `transaction_conflict`: the store transaction is already on file for another
 * account, product or store label, so it cannot settle here.
 */
export interface SkippedMobileCreditPurchase {
  transactionId: string;
  productId: string;
  reason: 'transaction_conflict';
}

// Store product → pack, from contracts/credit-packs-v1.json: the same list the
// app's store products are pinned to, so a pack the app sells is one this grants.
// A Map, so no prototype key ('constructor', '__proto__', …) can resolve.
const MOBILE_CREDIT_PRODUCTS: ReadonlyMap<string, PricingPlanId> = new Map(
  PRICING_PLANS.map((plan) => [plan.mobileProductId, plan.id]),
);

interface RevenueCatPurchase {
  id?: string | number | null;
  store?: string | null;
  store_transaction_id?: string | number | null;
  purchase_date?: string | null;
  refunded_at?: string | null;
  is_sandbox?: boolean | null;
}

interface RevenueCatSubscriber {
  non_subscriptions?: Record<string, RevenueCatPurchase[] | undefined> | null;
}

interface RevenueCatResponse {
  subscriber?: RevenueCatSubscriber | null;
  value?: {
    subscriber?: RevenueCatSubscriber | null;
  } | null;
}

interface RestorableMobileCreditPurchase {
  productId: string;
  provider: MobilePurchaseProvider;
  transactionId: string;
  isTestPurchase?: boolean | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function normalizeProvider(value: unknown): MobilePurchaseProvider | null {
  if (value === 'app_store' || value === 'play_store' || value === 'revenuecat' || value === 'sandbox') {
    return value;
  }

  return null;
}

function normalizeOptionalString(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function normalizeMobileCommercePayload(body: unknown): NormalizedMobileCommercePayload {
  if (!isRecord(body)) {
    throw new MobileCommerceError('Invalid mobile purchase payload.');
  }

  const provider = normalizeProvider(body.provider);
  const productId = normalizeOptionalString(body.productId);
  if (!provider || !productId) {
    throw new MobileCommerceError('Missing mobile purchase provider or product ID.');
  }

  const purchaseIntentId = normalizeOptionalString(body.purchaseIntentId)
    ?? normalizeOptionalString(body.purchase_intent_id);
  if (!resolveMobileCreditProduct(productId) && !purchaseIntentId) {
    throw new MobileCommerceError('A server-issued purchase intent is required for this product.');
  }

  return {
    provider,
    productId,
    transactionId: normalizeOptionalString(body.transactionId),
    receiptToken:
      normalizeOptionalString(body.receiptToken)
      ?? normalizeOptionalString(body.receipt)
      ?? normalizeOptionalString(body.fetchToken),
    purchaseIntentId,
  };
}

export function resolveMobileCreditProduct(productId: string): PricingPlan | null {
  const planId = MOBILE_CREDIT_PRODUCTS.get(productId);
  return planId ? PRICING_PLAN_MAP[planId] : null;
}

function providerStoreMatches(provider: MobilePurchaseProvider, store: string | null | undefined) {
  if (provider === 'revenuecat' || provider === 'sandbox') {
    return true;
  }

  return store === provider;
}

/**
 * A client-declared `provider: 'sandbox'` payload is a claim that no store ever
 * validated, so it stays a staging/QA affordance behind
 * MOBILE_COMMERCE_ALLOW_SANDBOX=1 and can never mint credits in production.
 */
function sandboxMobilePurchasesAllowed(environment: NodeJS.ProcessEnv = process.env) {
  return !isProductionDeployment(environment)
    && environment.MOBILE_COMMERCE_ALLOW_SANDBOX === '1';
}

/**
 * A receipt RevenueCat reports with `is_sandbox: true` is a different thing:
 * Apple or Google really did validate it, only in their sandbox environment.
 * Production must settle those, because App Review completes every In-App
 * Purchase in the sandbox — dropping them is what returned "receipt is invalid
 * or not owned by this user" *after* StoreKit had already charged the reviewer,
 * and got the IAPs rejected under guideline 2.1(b).
 *
 * They settle against the reporting store (`app_store`/`play_store`), the same
 * way sandbox receipts were recorded before the drop-filter existed.
 *
 * They are deliberately NOT relabelled to the `sandbox` provider. Settlement is
 * deduped on `(provider, store_transaction_id)` OR `external_order_id`, while
 * the table's uniqueness is on `store_transaction_id` alone. Changing the
 * provider for an id already on file therefore conflicts on insert, misses the
 * idempotency lookup, and returns `transaction_conflict` — which surfaced as
 * "Mobile purchase does not match the server-issued intent." on every restore
 * for an account holding a pre-filter sandbox purchase, the demo account
 * included. Relabelling needs the dedupe key widened in the RPC first.
 */
function settledPurchaseProvider(
  purchase: RevenueCatPurchase,
  fallback: MobilePurchaseProvider,
): MobilePurchaseProvider {
  if (purchase.store === 'app_store' || purchase.store === 'play_store') {
    return purchase.store;
  }

  return fallback;
}

function isProviderTimeoutError(error: unknown) {
  if (isExternalServiceTimeoutError(error)) {
    return true;
  }

  if (!isRecord(error)) {
    return false;
  }

  return error.name === 'TimeoutError' || error.name === 'AbortError';
}

function latestPurchase(purchases: RevenueCatPurchase[]) {
  return [...purchases].sort((first, second) => {
    // A real purchase outranks a sandbox one even when the sandbox receipt is
    // newer. Both are now settleable, so without this a tester who later bought
    // for real would settle against the `sandbox` provider and drop that real
    // money out of revenue reporting.
    const firstSandbox = first.is_sandbox === true;
    const secondSandbox = second.is_sandbox === true;
    if (firstSandbox !== secondSandbox) {
      return firstSandbox ? 1 : -1;
    }

    const firstTime = Date.parse(first.purchase_date ?? '') || 0;
    const secondTime = Date.parse(second.purchase_date ?? '') || 0;
    return secondTime - firstTime;
  })[0] ?? null;
}

function findRevenueCatPurchase(
  response: RevenueCatResponse,
  productId: string,
  provider: MobilePurchaseProvider,
  transactionId?: string | null
): RevenueCatPurchase | null {
  const subscriber = response.subscriber ?? response.value?.subscriber ?? null;
  const productPurchases = subscriber?.non_subscriptions?.[productId] ?? [];
  const validPurchases = productPurchases.filter((purchase) => {
    if (purchase.refunded_at) {
      return false;
    }

    if (!providerStoreMatches(provider, purchase.store)) {
      return false;
    }

    if (!transactionId) {
      return true;
    }

    return String(purchase.id ?? '') === transactionId || String(purchase.store_transaction_id ?? '') === transactionId;
  });

  return latestPurchase(validPurchases);
}

async function fetchRevenueCatSubscriber({
  userId,
  fetcher = fetch,
  revenueCatApiKey = process.env.REVENUECAT_SECRET_API_KEY ?? process.env.REVENUECAT_REST_API_KEY,
}: {
  userId: string;
  fetcher?: typeof fetch;
  revenueCatApiKey?: string;
}): Promise<RevenueCatResponse> {
  if (!revenueCatApiKey) {
    throw new MobileCommerceError('Mobile receipt verification is not configured.', 500);
  }

  let response: Response;
  try {
    response = await fetchWithProviderTimeout(
      `https://api.revenuecat.com/v1/subscribers/${encodeURIComponent(userId)}`,
      {
        headers: {
          Authorization: `Bearer ${revenueCatApiKey}`,
          'Content-Type': 'application/json',
        },
      },
      EXTERNAL_API_REQUEST_TIMEOUT_MS,
      fetcher,
      'RevenueCat'
    );
  } catch (error) {
    if (isProviderTimeoutError(error)) {
      throw new MobileCommerceError('Mobile purchase verification timed out.', 504);
    }

    throw error;
  }

  if (!response.ok) {
    throw new MobileCommerceError('Unable to verify mobile purchase.', 502);
  }

  return response.json() as Promise<RevenueCatResponse>;
}

function revenueCatStoreProvider(purchase: RevenueCatPurchase): RestorableMobileCreditPurchase['provider'] {
  return settledPurchaseProvider(purchase, 'revenuecat');
}

/**
 * Settlement and refund webhooks must use the same store transaction id.
 * RevenueCat's purchase `id` is a separate identity: falling back to it can
 * grant twice if a later response includes the store id, and leaves store-id
 * refunds unable to locate the earlier grant. Incomplete receipts are rejected
 * (verify) or skipped (restore) until the store id is available.
 */
function revenueCatPurchaseTransactionId(purchase: RevenueCatPurchase) {
  const explicitId = String(purchase.store_transaction_id ?? '').trim();
  return explicitId || null;
}

function listRestorableMobileCreditPurchases(response: RevenueCatResponse): RestorableMobileCreditPurchase[] {
  const subscriber = response.subscriber ?? response.value?.subscriber ?? null;
  const nonSubscriptions = subscriber?.non_subscriptions ?? {};
  const purchases: RestorableMobileCreditPurchase[] = [];

  for (const [productId, productPurchases] of Object.entries(nonSubscriptions)) {
    if (!resolveMobileCreditProduct(productId)) {
      continue;
    }

    for (const purchase of productPurchases ?? []) {
      if (purchase.refunded_at) {
        continue;
      }

      const transactionId = revenueCatPurchaseTransactionId(purchase);
      if (!transactionId) {
        continue;
      }

      purchases.push({
        productId,
        provider: revenueCatStoreProvider(purchase),
        transactionId,
        isTestPurchase: purchase.is_sandbox,
      });
    }
  }

  return purchases;
}

export function buildMobileExternalOrderId(provider: MobilePurchaseProvider, transactionId: string) {
  const safeTransactionId = transactionId.replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 160);
  return `mobile_${provider}_${safeTransactionId}`;
}

export async function verifyMobilePurchase({
  userId,
  productId,
  provider,
  transactionId,
  fetcher = fetch,
  revenueCatApiKey = process.env.REVENUECAT_SECRET_API_KEY ?? process.env.REVENUECAT_REST_API_KEY,
  nodeEnv = process.env.NODE_ENV,
}: {
  userId: string;
  productId: string;
  provider: MobilePurchaseProvider;
  transactionId?: string | null;
  receiptToken?: string | null;
  fetcher?: typeof fetch;
  revenueCatApiKey?: string;
  nodeEnv?: string;
}) {
  if (provider === 'sandbox') {
    if (nodeEnv === 'production') {
      throw new MobileCommerceError('Sandbox mobile purchases are disabled in production.', 400);
    }

    if (!sandboxMobilePurchasesAllowed()) {
      throw new MobileCommerceError('Sandbox mobile purchases require an explicit server opt-in.', 400);
    }

    return {
      provider,
      transactionId: transactionId ?? `sandbox_${productId}`,
      raw: null,
    };
  }

  const body = await fetchRevenueCatSubscriber({ userId, fetcher, revenueCatApiKey });
  const purchase = findRevenueCatPurchase(body, productId, provider, transactionId);
  if (!purchase) {
    throw new MobileCommerceError('Mobile purchase receipt is invalid or not owned by this user.', 400);
  }

  // Deliberately no fallback to the client-supplied transaction id: an id
  // RevenueCat did not report cannot be trusted to key a credit settlement.
  const verifiedTransactionId = revenueCatPurchaseTransactionId(purchase);
  if (!verifiedTransactionId) {
    throw new MobileCommerceError('Mobile purchase receipt did not include a store transaction id.', 400);
  }

  return {
    provider: settledPurchaseProvider(purchase, provider),
    transactionId: verifiedTransactionId,
    raw: purchase,
  };
}

/**
 * The spendable part of the buyer's balance, for a credit unlock's answer. The
 * RPC reports it; one read of the profile stands in when it does not. The
 * unlock is settled either way, so a read that fails answers null (unknown)
 * rather than failing a purchase that went through.
 */
async function resolveMarketplaceSpendableCredits(
  adminSupabase: SupabaseClient,
  userId: string,
  reported: unknown,
  remainingCredits: number | null,
): Promise<number | null> {
  if (typeof reported === 'number') return reported;

  const { data, error } = await adminSupabase
    .from('profiles')
    .select('credits, promotional_credits')
    .eq('id', userId)
    .maybeSingle();
  if (error || !isRecord(data)) {
    logBackendWarning('post_resource_unlock_spendable_credits_unavailable', { error });
    return null;
  }

  return getMarketplaceSpendableCredits(
    remainingCredits ?? (typeof data.credits === 'number' ? data.credits : null),
    typeof data.promotional_credits === 'number' ? data.promotional_credits : null,
  );
}

async function getProfileCredits(adminSupabase: SupabaseClient, userId: string) {
  const { data, error } = await adminSupabase
    .from('profiles')
    .select('credits')
    .eq('id', userId)
    .maybeSingle();

  if (error) {
    throw new MobileCommerceError('Failed to load credit balance.', 500);
  }

  return typeof data?.credits === 'number' ? data.credits : null;
}

function requiredSafeInteger(value: unknown) {
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : null;
}

function parseEntitlementType(value: unknown): MobilePurchaseEntitlementType | null {
  if (value === 'credits' || value === 'marketplace_unlock' || value === 'post_resource_unlock') {
    return value;
  }
  return null;
}

export async function resolveMobilePurchaseAuthority({
  adminSupabase,
  userId,
  productId,
  purchaseIntentId,
}: {
  adminSupabase: SupabaseClient;
  userId: string;
  productId: string;
  purchaseIntentId?: string | null;
}): Promise<MobilePurchaseAuthority> {
  const creditPlan = resolveMobileCreditProduct(productId);
  if (creditPlan) {
    return {
      entitlementType: 'credits',
      productId,
      purchaseIntentId: null,
      resourceId: null,
      amountSubunits: creditPlan.priceInr * 100,
      currency: 'INR',
      credits: creditPlan.credits,
    };
  }

  if (!purchaseIntentId) {
    throw new MobileCommerceError('A server-issued purchase intent is required for this product.');
  }

  const { data, error } = await adminSupabase
    .from('mobile_purchase_intents')
    .select('id, user_id, product_id, entitlement_type, resource_id, amount_subunits, currency, credits, status, expires_at')
    .eq('id', purchaseIntentId)
    .eq('user_id', userId)
    .maybeSingle();

  if (error) {
    throw new MobileCommerceError('Failed to load the mobile purchase intent.', 500);
  }
  if (!isRecord(data)) {
    throw new MobileCommerceError('Mobile purchase intent not found.', 404);
  }

  const entitlementType = parseEntitlementType(data.entitlement_type);
  const intentProductId = normalizeOptionalString(data.product_id);
  const resourceId = normalizeOptionalString(data.resource_id);
  const amountSubunits = requiredSafeInteger(data.amount_subunits);
  const currency = normalizeOptionalString(data.currency);
  const status = normalizeOptionalString(data.status);
  const expiresAt = normalizeOptionalString(data.expires_at);

  if (
    !entitlementType
    || entitlementType === 'credits'
    || !intentProductId
    || !resourceId
    || !amountSubunits
    || amountSubunits <= 0
    || !currency
  ) {
    throw new MobileCommerceError('Mobile purchase intent is invalid.', 409);
  }
  if (intentProductId !== productId) {
    throw new MobileCommerceError('Purchase product does not match the server-issued intent.', 409);
  }
  if (status === 'expired' || (status === 'pending' && expiresAt && Date.parse(expiresAt) <= Date.now())) {
    throw new MobileCommerceError('Mobile purchase intent has expired.', 409);
  }
  if (status !== 'pending' && status !== 'consumed' && status !== 'revoked') {
    throw new MobileCommerceError('Mobile purchase intent is not active.', 409);
  }

  return {
    entitlementType,
    productId: intentProductId,
    purchaseIntentId,
    resourceId,
    amountSubunits,
    currency,
    credits: requiredSafeInteger(data.credits),
  };
}

export async function createMobilePurchaseIntent({
  adminSupabase,
  userId,
  entitlementType,
  resourceId,
}: {
  adminSupabase: SupabaseClient;
  userId: string;
  entitlementType: Exclude<MobilePurchaseEntitlementType, 'credits'>;
  resourceId: string;
}) {
  if (entitlementType === 'post_resource_unlock') {
    throw new MobileCommerceError(
      'Post resources are credit-only on mobile. Use the credit unlock option.',
      400,
    );
  }

  const { data, error } = await adminSupabase.rpc('create_mobile_purchase_intent', {
    p_user_id: userId,
    p_entitlement_type: entitlementType,
    p_resource_id: resourceId,
  });

  if (error || !isRecord(data) || data.status !== 'created') {
    const status = isRecord(data) ? normalizeOptionalString(data.status) : null;
    if (status === 'not_found') {
      throw new MobileCommerceError('Purchase resource not found.', 404);
    }
    if (status === 'owned_by_user' || status === 'already_owned') {
      throw new MobileCommerceError('You already own this resource.', 400);
    }
    if (status === 'not_paid') {
      throw new MobileCommerceError('This resource does not require a mobile purchase.', 400);
    }
    if (status === 'product_not_configured') {
      throw new MobileCommerceError('No mobile store product is configured for this resource.', 409);
    }
    throw new MobileCommerceError('Failed to create the mobile purchase intent.', 500);
  }

  const purchaseIntentId = normalizeOptionalString(data.purchase_intent_id);
  const productId = normalizeOptionalString(data.product_id);
  const amountSubunits = requiredSafeInteger(data.amount_subunits);
  const currency = normalizeOptionalString(data.currency);
  const expiresAt = normalizeOptionalString(data.expires_at);
  if (!purchaseIntentId || !productId || !amountSubunits || !currency || !expiresAt) {
    throw new MobileCommerceError('Failed to create the mobile purchase intent.', 500);
  }

  return {
    purchaseIntentId,
    productId,
    amountSubunits,
    currency,
    expiresAt,
  };
}

function throwMobileSettlementError(status: string | null, entitlementType: MobilePurchaseEntitlementType): never {
  if (status === 'intent_not_found' || status === 'resource_not_found' || status === 'not_found') {
    throw new MobileCommerceError('Mobile purchase resource not found.', 404);
  }
  if (status === 'owned_by_user') {
    throw new MobileCommerceError('You cannot purchase your own resource.', 400);
  }
  if (status === 'not_paid') {
    throw new MobileCommerceError('This resource does not require a mobile purchase.', 400);
  }
  if (status === 'already_owned') {
    throw new MobileCommerceError('You already own this resource; the store transaction was not consumed.', 409);
  }
  if (status === 'intent_expired') {
    throw new MobileCommerceError('Mobile purchase intent has expired.', 409);
  }
  if (
    status === 'intent_mismatch'
    || status === 'intent_consumed'
    || status === 'intent_revoked'
    || status === 'transaction_conflict'
    || status === 'product_mismatch'
    || status === 'price_mismatch'
  ) {
    throw new MobileCommerceError('Mobile purchase does not match the server-issued intent.', 409, status);
  }
  if (status === 'revoked') {
    throw new MobileCommerceError('This mobile store transaction has been revoked.', 409);
  }
  if (status === 'product_not_found') {
    throw new MobileCommerceError('Unknown mobile store product.', 400);
  }

  const label = entitlementType === 'credits'
    ? 'credit purchase'
    : entitlementType === 'marketplace_unlock'
      ? 'marketplace purchase'
      : 'post resource purchase';
  throw new MobileCommerceError(`Failed to complete mobile ${label}.`, 500);
}

/**
 * Once a purchase is settled, what is left is telling the people involved: a
 * notification row, then a push to their devices through Expo, which can be
 * slow, retried, or refused. So a caller with someone waiting on its answer
 * passes a scheduler and the notification goes out behind the answer. Without
 * one it is sent before this returns.
 *
 * Neither path can fail a purchase that is already settled. Every notifier
 * handed in logs its own failures and never rejects, so sending it later hides
 * no error; and a scheduler that will not take the task only means the
 * notification is sent the slow way, in front of the answer.
 */
async function sendPurchaseNotification(
  runAfterResponse: RunAfterResponse | undefined,
  notify: () => Promise<unknown>,
) {
  if (runAfterResponse) {
    try {
      runAfterResponse(notify);
      return;
    } catch (error) {
      logBackendError('mobile_commerce_notification_deferral_failed', { error });
    }
  }

  await notify();
}

/**
 * A restore can settle several purchases in one request, each with its own
 * notification, and a referred buyer's purchase announces its rewards and
 * then its balance. Next's after() starts everything it was handed at once,
 * which would send them side by side and could land "balance is now 600"
 * after "balance is now 1,100". Queued through this they still go out one at
 * a time, in the order they were queued, as they do when nothing is deferred.
 */
function oneAtATime(runAfterResponse: RunAfterResponse): RunAfterResponse {
  let previous: Promise<unknown> = Promise.resolve();

  return (task) => runAfterResponse(() => {
    // The next one goes either way: a notification that failed holds nothing back.
    previous = previous.then(task, task);
    return previous;
  });
}

export async function completeMobilePurchase({
  adminSupabase,
  userId,
  authority,
  provider,
  transactionId,
  storeReportedPrice = null,
  storeReportedCurrency = null,
  isTestPurchase,
  invalidateMarketplaceResourceListCache = defaultInvalidateMarketplaceResourceListCache,
  recordPurchaseFeedEvent = recordPostResourceBundlePurchaseFeedEvent,
  runAfterResponse,
}: {
  adminSupabase: SupabaseClient;
  userId: string;
  authority: MobilePurchaseAuthority;
  provider: MobilePurchaseProvider;
  transactionId: string;
  /** Store-charged price evidence from a RevenueCat webhook event, if any. */
  storeReportedPrice?: number | null;
  storeReportedCurrency?: string | null;
  /** RevenueCat's `is_sandbox`: made in the store's test environment, so it is no sale. */
  isTestPurchase?: boolean | null;
  invalidateMarketplaceResourceListCache?: () => void;
  recordPurchaseFeedEvent?: typeof recordPostResourceBundlePurchaseFeedEvent;
  /**
   * The purchase sync and the restore pass one: the app is waiting on their
   * answer with the store's charge already taken. The RevenueCat webhook
   * passes none, so there the notifications are sent before this returns.
   */
  runAfterResponse?: RunAfterResponse;
}): Promise<MobileCommerceSyncResult> {
  const externalOrderId = buildMobileExternalOrderId(provider, transactionId);
  const { data, error } = await adminSupabase.rpc('complete_mobile_purchase', {
    p_user_id: userId,
    p_purchase_intent_id: authority.purchaseIntentId,
    p_product_id: authority.productId,
    p_provider: provider,
    p_store_transaction_id: transactionId,
    p_external_order_id: externalOrderId,
    p_payment_id: `mobile_${provider}_${transactionId}`,
    p_store_reported_price: storeReportedPrice,
    p_store_reported_currency: storeReportedCurrency,
  });

  if (error || !isRecord(data)) {
    throw new MobileCommerceError('Failed to atomically record the mobile purchase.', 500);
  }

  const status = normalizeOptionalString(data.status);
  if (status !== 'completed' && status !== 'already_processed') {
    throwMobileSettlementError(status, authority.entitlementType);
  }

  const settledType = parseEntitlementType(data.entitlement_type);
  const settledProductId = normalizeOptionalString(data.product_id);
  const settledResourceId = normalizeOptionalString(data.resource_id);
  const settledAmount = requiredSafeInteger(data.amount_subunits);
  const settledCurrency = normalizeOptionalString(data.currency);

  if (
    settledType !== authority.entitlementType
    || settledProductId !== authority.productId
    || settledResourceId !== authority.resourceId
    || settledAmount !== authority.amountSubunits
    || settledCurrency !== authority.currency
  ) {
    throw new MobileCommerceError('Mobile purchase settlement identity mismatch.', 409);
  }

  if (isTestPurchase) {
    // App Review waits on this answer like any buyer, so it goes out behind it.
    await sendPurchaseNotification(runAfterResponse, () => markStoreTestPurchase(adminSupabase, {
      userId, productId: authority.productId, provider, transactionId,
    }));
  }

  const alreadyProcessed = status === 'already_processed';
  if (authority.entitlementType === 'credits') {
    const creditTransactionId = normalizeOptionalString(data.source_record_id);
    if (!creditTransactionId) {
      throw new MobileCommerceError('Failed to record mobile credit purchase.', 500);
    }
    // A referred buyer's purchase has two things to announce: the rewards it
    // earned, then the new balance. They are handed over chained, so that
    // order holds when they go out behind the answer too.
    const runInOrder = runAfterResponse && oneAtATime(runAfterResponse);
    const referral = await settleCreditPurchaseReferralRewards({
      adminSupabase,
      purchaserUserId: userId,
      transactionId: creditTransactionId,
      source: 'mobile_purchase',
      runAfterResponse: runInOrder,
    });
    const credits = requiredSafeInteger(data.remaining_credits) ?? await getProfileCredits(adminSupabase, userId);
    if (!alreadyProcessed) {
      await sendPurchaseNotification(runInOrder, () => notifyMobileCreditPurchase(adminSupabase, {
        userId,
        credits,
        transactionId: creditTransactionId,
      }));
    }
    return {
      success: true,
      entitlement: 'credits',
      credits,
      alreadyProcessed,
      ...(referral?.purchaserBonusCredits
        ? { referralBonusCredits: referral.purchaserBonusCredits }
        : {}),
    };
  }

  if (!settledResourceId) {
    throw new MobileCommerceError('Mobile purchase settlement resource is missing.', 500);
  }

  if (authority.entitlementType === 'marketplace_unlock') {
    const sellerUserId = normalizeOptionalString(data.seller_user_id);
    if (!alreadyProcessed) {
      if (!sellerUserId) throw new MobileCommerceError('Failed to unlock marketplace purchase.', 500);
      await sendPurchaseNotification(runAfterResponse, () => notifyMarketplaceUnlockCompleted(adminSupabase, {
        buyerUserId: userId,
        sellerUserId,
        assetId: settledResourceId,
        alreadyProcessed: false,
      }));
    }
    return {
      success: true,
      entitlement: 'marketplace_unlock',
      assetId: settledResourceId,
      alreadyProcessed,
    };
  }

  const ownerUserId = normalizeOptionalString(data.owner_user_id);
  const bundleId = normalizeOptionalString(data.bundle_id);
  if (!alreadyProcessed) {
    if (!ownerUserId || !bundleId) throw new MobileCommerceError('Failed to unlock post resources.', 500);
    invalidateMarketplaceResourceListCache();
    // The purchase's feed event rides with its notifications: neither can
    // reject, and neither holds the answer when it can go out after it.
    await sendPurchaseNotification(runAfterResponse, () => Promise.all([
      notifyPostResourceUnlockCompleted(adminSupabase, {
        buyerUserId: userId,
        ownerUserId,
        postId: settledResourceId,
        bundleId,
        alreadyProcessed: false,
      }),
      recordPurchaseFeedEvent(adminSupabase, { buyerUserId: userId, postId: settledResourceId }),
    ]));
  }
  return {
    success: true,
    entitlement: 'post_resource_unlock',
    postId: settledResourceId,
    alreadyProcessed,
  };
}

/** Never rejects: whether a settled purchase is a test is for the admin console alone. */
async function markStoreTestPurchase(
  adminSupabase: SupabaseClient,
  purchase: { userId: string; productId: string; provider: MobilePurchaseProvider; transactionId: string },
): Promise<void> {
  try {
    await recordMobileStoreCharge(adminSupabase, {
      ...purchase, price: null, currency: null, countryCode: null, isTest: true,
    });
  } catch (error) {
    logBackendError('mobile_store_test_purchase_not_marked', { error });
  }
}

/**
 * Keeps what the store charged for a settled purchase, and the buyer's country,
 * beside the catalog's price. Called after the settlement whoever settled it:
 * when the app's own sync got there first, the webhook's event is the only
 * thing that knows either. Fills what is missing and never changes what is
 * there, so a redelivered event is harmless.
 */
export async function recordMobileStoreCharge(
  adminSupabase: SupabaseClient,
  input: {
    userId: string;
    productId: string;
    provider: MobilePurchaseProvider;
    transactionId: string;
    price: number | null;
    currency: string | null;
    countryCode: string | null;
    isTest?: boolean;
  },
): Promise<void> {
  if (input.price === null && input.countryCode === null && !input.isTest) return;

  const { error } = await adminSupabase.rpc('record_mobile_store_charge', {
    p_external_order_id: buildMobileExternalOrderId(input.provider, input.transactionId),
    p_user_id: input.userId,
    p_product_id: input.productId,
    p_price: input.price,
    p_currency: input.currency,
    p_country_code: input.countryCode,
    p_is_test: input.isTest ?? false,
  });
  if (error) throw new Error(error.message || 'Recording the store charge failed');
}

function parseMobileAdjustmentRewards(
  value: unknown,
  action: 'refund' | 'restore',
): ReferralRewardNotification[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (
      !isRecord(item)
      || typeof item.id !== 'string'
      || typeof item.user_id !== 'string'
      || typeof item.event_key !== 'string'
      || (item.kind !== 'inviter_purchase' && item.kind !== 'invitee_first_purchase')
      || (item.status !== 'granted' && item.status !== 'partially_reversed' && item.status !== 'reversed')
    ) {
      return [];
    }
    const credits = requiredSafeInteger(item.credits);
    const activeCredits = requiredSafeInteger(item.active_credits);
    if (credits === null || credits < 0 || activeCredits === null || activeCredits < 0) return [];
    return [{
      eventKey: item.event_key,
      rewardId: item.id,
      userId: item.user_id,
      credits,
      activeCredits,
      kind: item.kind,
      status: item.status,
      notificationType: action === 'refund' ? 'referral_reward_reversed' : 'referral_reward_earned',
    } satisfies ReferralRewardNotification];
  });
}

export async function reconcileMobilePurchaseAdjustment(
  adminSupabase: SupabaseClient,
  input: {
    externalOrderId: string;
    userId: string;
    productId: string;
    providerEventId: string;
    providerEventTimestampMs: number;
    action: 'refund' | 'restore';
  },
): Promise<ReferralRewardSettlement> {
  const { data, error } = await adminSupabase.rpc('reconcile_mobile_purchase_adjustment', {
    p_external_order_id: input.externalOrderId,
    p_user_id: input.userId,
    p_product_id: input.productId,
    p_event_id: input.providerEventId,
    p_event_timestamp_ms: input.providerEventTimestampMs,
    p_action: input.action,
  });
  if (error) {
    throw new Error(error.message || 'Mobile purchase adjustment failed');
  }
  if (!isRecord(data) || typeof data.status !== 'string') {
    throw new Error('Mobile purchase adjustment returned an invalid response');
  }
  if (data.status === 'legacy_product_unbound') {
    throw new Error(
      `Backfilled mobile transaction ${input.externalOrderId} requires catalog binding to ${input.productId}`,
    );
  }
  if (data.event_user_is_owner === false) {
    // The event named another app user than the one the purchase was credited to (RevenueCat moved
    // the receipt); it settled on the purchase's owner (20261126210256). Kept as a trace so a
    // buy, restore elsewhere, refund pattern can be found; the users themselves are not logged.
    logBackendWarning('mobile_purchase_adjustment_other_app_user', {
      externalOrderId: input.externalOrderId,
      providerEventId: input.providerEventId,
      action: input.action,
      status: data.status,
    });
  }

  const settlement: ReferralRewardSettlement = {
    status: data.status,
    rewards: parseMobileAdjustmentRewards(data.rewards, input.action),
  };
  await notifyReferralRewardSettlement(adminSupabase, settlement);
  return settlement;
}

export async function completeMobileCreditPurchase({
  adminSupabase,
  userId,
  productId,
  provider,
  transactionId,
  isTestPurchase,
  runAfterResponse,
}: {
  adminSupabase: SupabaseClient;
  userId: string;
  productId: string;
  provider: MobilePurchaseProvider;
  transactionId: string;
  isTestPurchase?: boolean | null;
  runAfterResponse?: RunAfterResponse;
}): Promise<MobileCommerceSyncResult> {
  const plan = resolveMobileCreditProduct(productId);
  if (!plan) {
    throw new MobileCommerceError('Unknown mobile credit product.');
  }
  return completeMobilePurchase({
    adminSupabase,
    userId,
    provider,
    transactionId,
    authority: {
      entitlementType: 'credits',
      productId,
      purchaseIntentId: null,
      resourceId: null,
      amountSubunits: plan.priceInr * 100,
      currency: 'INR',
      credits: plan.credits,
    },
    isTestPurchase,
    runAfterResponse,
  });
}

export async function completeMobileMarketplaceUnlock({
  adminSupabase,
  userId,
  purchaseIntentId,
  productId,
  provider,
  transactionId,
}: {
  adminSupabase: SupabaseClient;
  userId: string;
  purchaseIntentId: string;
  productId: string;
  provider: MobilePurchaseProvider;
  transactionId: string;
}): Promise<MobileCommerceSyncResult> {
  const authority = await resolveMobilePurchaseAuthority({
    adminSupabase,
    userId,
    productId,
    purchaseIntentId,
  });
  if (authority.entitlementType !== 'marketplace_unlock') {
    throw new MobileCommerceError('Purchase intent is not a marketplace unlock.', 409);
  }
  return completeMobilePurchase({ adminSupabase, userId, authority, provider, transactionId });
}

export async function unlockMarketplaceAssetWithCredits({
  adminSupabase,
  userId,
  assetId,
  runAfterResponse,
}: {
  adminSupabase: SupabaseClient;
  userId: string;
  assetId: string;
  /**
   * The route passes one so the notifications stop holding the answer back;
   * without it they are sent before this returns.
   */
  runAfterResponse?: RunAfterResponse;
}): Promise<MobileCommerceSyncResult> {
  const { data, error } = await adminSupabase.rpc('unlock_marketplace_asset_with_credits', {
    p_user_id: userId,
    p_asset_id: assetId,
  });

  if (error || !isRecord(data)) {
    throw new MobileCommerceError('Failed to unlock marketplace purchase.', 500);
  }

  const status = normalizeOptionalString(data.status);
  const remainingCredits = typeof data.remaining_credits === 'number' ? data.remaining_credits : null;
  const creditCost = typeof data.credit_cost === 'number' ? data.credit_cost : 0;
  const sellerUserId = normalizeOptionalString(data.seller_user_id);

  if (status === 'not_found') {
    throw new MobileCommerceError('Marketplace unlock not found.', 404);
  }

  if (status === 'owned_by_user') {
    throw new MobileCommerceError('You already own this listing.', 400);
  }

  if (status === 'not_paid') {
    throw new MobileCommerceError('This listing does not require paid access.', 400);
  }

  if (status === 'insufficient_credits') {
    throw new MobileCommerceError(`Insufficient credits. This unlock costs ${creditCost} credits.`, 402);
  }

  const alreadyProcessed = status === 'already_owned';
  if (status !== 'completed' && !alreadyProcessed) {
    throw new MobileCommerceError('Failed to unlock marketplace purchase.', 500);
  }

  if (!alreadyProcessed) {
    if (!sellerUserId) {
      throw new MobileCommerceError('Failed to unlock marketplace purchase.', 500);
    }
    await sendPurchaseNotification(runAfterResponse, () => notifyMarketplaceUnlockCompleted(adminSupabase, {
      buyerUserId: userId,
      sellerUserId,
      assetId,
      alreadyProcessed: false,
    }));
  }

  return {
    success: true,
    entitlement: 'marketplace_unlock',
    assetId,
    credits: remainingCredits,
    alreadyProcessed,
  };
}

export async function completeMobilePostResourceUnlock({
  adminSupabase,
  userId,
  purchaseIntentId,
  productId,
  provider,
  transactionId,
  invalidateMarketplaceResourceListCache,
}: {
  adminSupabase: SupabaseClient;
  userId: string;
  purchaseIntentId: string;
  productId: string;
  provider: MobilePurchaseProvider;
  transactionId: string;
  invalidateMarketplaceResourceListCache?: () => void;
}): Promise<MobileCommerceSyncResult> {
  const authority = await resolveMobilePurchaseAuthority({
    adminSupabase,
    userId,
    productId,
    purchaseIntentId,
  });
  if (authority.entitlementType !== 'post_resource_unlock') {
    throw new MobileCommerceError('Purchase intent is not a post resource unlock.', 409);
  }
  return completeMobilePurchase({
    adminSupabase,
    userId,
    authority,
    provider,
    transactionId,
    invalidateMarketplaceResourceListCache,
  });
}

export const RESOURCE_PRICE_CHANGED_CODE = 'RESOURCE_PRICE_CHANGED';

export async function unlockPostResourceBundleWithCredits({
  adminSupabase,
  userId,
  postId,
  expectedPriceCredits,
  invalidateMarketplaceResourceListCache = defaultInvalidateMarketplaceResourceListCache,
  notifyPostResourceUnlockCompleted: notifyUnlockCompleted = notifyPostResourceUnlockCompleted,
  recordPurchaseFeedEvent = recordPostResourceBundlePurchaseFeedEvent,
  runAfterResponse,
}: {
  adminSupabase: SupabaseClient;
  userId: string;
  postId: string;
  /**
   * The price the buyer confirmed. The RPC compares it with the live price
   * under the bundle's row lock and spends nothing when they differ. Clients
   * from before 2026-10-27 send none and are charged the live price.
   */
  expectedPriceCredits?: number;
  invalidateMarketplaceResourceListCache?: () => void;
  notifyPostResourceUnlockCompleted?: typeof notifyPostResourceUnlockCompleted;
  recordPurchaseFeedEvent?: typeof recordPostResourceBundlePurchaseFeedEvent;
  /**
   * The route passes one so the notifications stop holding the answer back;
   * without it they are sent before this returns.
   */
  runAfterResponse?: RunAfterResponse;
}): Promise<MobileCommerceSyncResult> {
  const { data, error } = await adminSupabase.rpc('unlock_post_resource_bundle_with_credits', {
    p_user_id: userId,
    p_post_id: postId,
    // Sent only when the client confirmed one, so a call without it is the
    // call every earlier build makes.
    ...(expectedPriceCredits === undefined ? {} : { p_expected_credit_cost: expectedPriceCredits }),
  });

  if (error || !isRecord(data)) {
    throw new MobileCommerceError('Failed to unlock post resources.', 500);
  }

  const status = normalizeOptionalString(data.status);
  const remainingCredits = typeof data.remaining_credits === 'number' ? data.remaining_credits : null;
  const creditCost = typeof data.credit_cost === 'number' ? data.credit_cost : 0;
  const bundleId = normalizeOptionalString(data.bundle_id);
  const ownerUserId = normalizeOptionalString(data.owner_user_id);

  if (status === 'not_found') {
    throw new MobileCommerceError('Post unlock not found.', 404);
  }

  if (status === 'owned_by_user') {
    throw new MobileCommerceError('You already own this unlock.', 400);
  }

  if (status === 'not_paid') {
    throw new MobileCommerceError('This post unlock does not require paid access.', 400);
  }

  // The creator repriced the recipe after the buyer saw it (recipe audit H4):
  // nothing was spent, and the client shows the new price to confirm again.
  if (status === 'price_changed') {
    throw new MobileCommerceError(
      `The price changed to ${formatPostResourceCreditAmount(creditCost)}.`,
      409,
      status,
      {
        success: false,
        code: RESOURCE_PRICE_CHANGED_CODE,
        priceCredits: creditCost,
      },
    );
  }

  if (status === 'insufficient_credits') {
    // Welcome and referral credits count in the total but cannot buy a recipe,
    // so a total that covers the price can still be refused here; the body
    // says what was spendable.
    throw new MobileCommerceError(
      `Insufficient credits. This unlock costs ${creditCost} credits.`,
      402,
      status,
      {
        code: 'INSUFFICIENT_CREDITS',
        creditCost,
        remainingCredits,
        marketplaceSpendableCredits: await resolveMarketplaceSpendableCredits(
          adminSupabase,
          userId,
          data.marketplace_spendable_credits,
          remainingCredits,
        ),
      },
    );
  }

  const alreadyProcessed = status === 'already_owned';
  if (status !== 'completed' && !alreadyProcessed) {
    throw new MobileCommerceError('Failed to unlock post resources.', 500);
  }

  if (!alreadyProcessed) {
    if (!ownerUserId || !bundleId) {
      throw new MobileCommerceError('Failed to unlock post resources.', 500);
    }
    invalidateMarketplaceResourceListCache();
    // The credits are spent and the unlock is recorded; what is left is telling
    // both people, and the buyer is waiting on this answer. The purchase's feed
    // event rides with the notifications and, like them, never rejects.
    await sendPurchaseNotification(runAfterResponse, () => Promise.all([
      notifyUnlockCompleted(adminSupabase, {
        buyerUserId: userId,
        ownerUserId,
        postId,
        bundleId,
        alreadyProcessed: false,
      }),
      recordPurchaseFeedEvent(adminSupabase, { buyerUserId: userId, postId }),
    ]));
  }

  return {
    success: true,
    entitlement: 'post_resource_unlock',
    postId,
    credits: remainingCredits,
    marketplaceSpendableCredits: await resolveMarketplaceSpendableCredits(
      adminSupabase,
      userId,
      data.marketplace_spendable_credits,
      remainingCredits,
    ),
    alreadyProcessed,
  };
}

export async function restoreMobileEntitlements(
  adminSupabase: SupabaseClient,
  userId: string,
  options: {
    fetcher?: typeof fetch;
    revenueCatApiKey?: string;
    /**
     * The route passes one so the notifications stop holding the answer back;
     * without it they are sent before this returns.
     */
    runAfterResponse?: RunAfterResponse;
  } = {}
) {
  const revenueCatResponse = await fetchRevenueCatSubscriber({
    userId,
    fetcher: options.fetcher,
    revenueCatApiKey: options.revenueCatApiKey,
  });
  const creditResults: MobileCommerceSyncResult[] = [];
  const skipped: SkippedMobileCreditPurchase[] = [];
  let restoredCreditPurchases = 0;
  let alreadyProcessedCreditPurchases = 0;
  const runAfterResponse = options.runAfterResponse && oneAtATime(options.runAfterResponse);

  for (const purchase of listRestorableMobileCreditPurchases(revenueCatResponse)) {
    let result: MobileCommerceSyncResult;
    try {
      result = await completeMobileCreditPurchase({
        adminSupabase,
        userId,
        productId: purchase.productId,
        provider: purchase.provider,
        transactionId: purchase.transactionId,
        isTestPurchase: purchase.isTestPurchase,
        runAfterResponse,
      });
    } catch (error) {
      // A transaction already on file elsewhere (a guest's receipt RevenueCat
      // moved to this account, say) can never settle here, and failing on it
      // would stop every other purchase from settling too. It is reported instead.
      if (error instanceof MobileCommerceError && error.settlementStatus === 'transaction_conflict') {
        logBackendWarning('mobile_restore_purchase_skipped', {
          reason: 'transaction_conflict',
          productId: purchase.productId,
          provider: purchase.provider,
        });
        skipped.push({
          transactionId: purchase.transactionId,
          productId: purchase.productId,
          reason: 'transaction_conflict',
        });
        continue;
      }
      throw error;
    }
    creditResults.push(result);
    if (result.alreadyProcessed) {
      alreadyProcessedCreditPurchases += 1;
    } else {
      restoredCreditPurchases += 1;
    }
  }

  const [credits, marketplacePurchases, bundlePurchases] = await Promise.all([
    getProfileCredits(adminSupabase, userId),
    adminSupabase
      .from('marketplace_purchases')
      .select('asset_id')
      .eq('buyer_user_id', userId),
    adminSupabase
      .from('post_resource_bundle_purchases')
      .select('bundle_id, post_resource_bundles(post_id)')
      .eq('buyer_user_id', userId),
  ]);

  if (marketplacePurchases.error || bundlePurchases.error) {
    // The app shows this under "Could not check for missing credits", word for word.
    throw new MobileCommerceError('Something went wrong on our side. Try again in a moment.', 500);
  }

  const marketplaceEntitlements = (marketplacePurchases.data ?? []).map((purchase) => ({
    success: true as const,
    entitlement: 'marketplace_unlock' as const,
    assetId: purchase.asset_id as string,
    alreadyProcessed: true,
  }));

  const postEntitlements = (bundlePurchases.data ?? []).flatMap((purchase) => {
    const joinedBundle = purchase.post_resource_bundles as { post_id?: string | null } | null;
    return joinedBundle?.post_id
      ? [{
        success: true as const,
        entitlement: 'post_resource_unlock' as const,
        postId: joinedBundle.post_id,
        alreadyProcessed: true,
      }]
      : [];
  });

  // Each purchase settled above has announced itself already. A refresh that
  // settled nothing new has nothing to tell, so only one that did says so.
  if (restoredCreditPurchases > 0) {
    await sendPurchaseNotification(runAfterResponse, () => notifyMobilePurchasesRestored(adminSupabase, userId));
  }

  return {
    success: true,
    credits,
    restoredCreditPurchases,
    alreadyProcessedCreditPurchases,
    skipped,
    entitlements: [...creditResults, ...marketplaceEntitlements, ...postEntitlements],
  };
}
