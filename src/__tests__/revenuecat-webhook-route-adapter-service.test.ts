import type { SupabaseClient } from '@supabase/supabase-js';
import { describe, expect, it, vi } from 'vitest';

import {
  createMobileNotificationHistory,
  hasAnswered,
} from '@/__tests__/fixtures/mobile-notification-history';
import type { completeMobilePurchase as CompleteMobilePurchase } from '@/lib/mobile-commerce';
import { postRevenueCatWebhookRouteResponse } from '@/lib/revenuecat-webhook-route-adapter-service';

function webhookRequest(
  body: unknown,
  authorization = 'Bearer revenuecat-webhook-secret',
  headers: Record<string, string> = {},
) {
  return new Request('http://localhost/api/mobile/commerce/revenuecat-webhook', {
    method: 'POST',
    headers: {
      Authorization: authorization,
      'Content-Type': 'application/json',
      ...headers,
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

const refundPayload = {
  api_version: '1.0',
  event: {
    id: 'event-refund-1',
    type: 'CANCELLATION',
    product_id: 'magicbooklet.credits.creator',
    transaction_id: 'GPA.1234-5678-9012-34567',
    original_transaction_id: 'GPA.1234-5678-9012-34567',
    app_user_id: '6a0bf06c-2829-45c7-93c1-06f5fe4bc15d',
    store: 'PLAY_STORE',
    cancel_reason: 'CUSTOMER_SUPPORT',
    event_timestamp_ms: 1_766_000_000_000,
    price: -19.99,
  },
};

const purchasePayload = {
  api_version: '1.0',
  event: {
    id: 'event-purchase-1',
    type: 'NON_RENEWING_PURCHASE',
    product_id: 'magicbooklet.credits.creator',
    transaction_id: 'GPA.9876-5432-1098-76543',
    original_transaction_id: 'GPA.9876-5432-1098-76543',
    app_user_id: '6a0bf06c-2829-45c7-93c1-06f5fe4bc15d',
    store: 'PLAY_STORE',
    event_timestamp_ms: 1_766_000_000_100,
    price: 22.99,
    price_in_purchased_currency: 1999,
    currency: 'INR',
  },
};

describe('RevenueCat webhook route adapter service', () => {
  it('fails closed before privileged work when the webhook secret is not configured', async () => {
    const rpc = vi.fn();
    const createServiceClient = vi.fn(
      () => ({ rpc }) as unknown as SupabaseClient,
    );
    const recordPaymentWebhookProcessingFailure = vi.fn(async () => {});

    const response = await postRevenueCatWebhookRouteResponse({
      request: webhookRequest(refundPayload, 'Bearer revenuecat-webhook-secret', {
        'x-request-id': 'revenuecat-webhook-config-1',
      }),
      dependencies: {
        createServiceClient,
        getExpectedAuthorization: () => '',
        logError: vi.fn(),
        recordPaymentWebhookProcessingFailure,
      },
    });

    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('x-request-id')).toBe('revenuecat-webhook-config-1');
    await expect(response.json()).resolves.toEqual({ error: 'Webhook is not configured.' });
    expect(createServiceClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    // Durable, not just a log line: every refund RevenueCat delivers while the
    // token is unset bounces here, and backend health must be able to see it.
    expect(recordPaymentWebhookProcessingFailure).toHaveBeenCalledWith({
      serviceName: 'revenuecat-webhook-processing',
      failureCode: 'webhook_auth_unconfigured',
      status: 503,
    });
  });

  it('rejects oversized payloads before JSON parsing or privileged work', async () => {
    const rpc = vi.fn();
    const createServiceClient = vi.fn(
      () => ({ rpc }) as unknown as SupabaseClient,
    );

    const response = await postRevenueCatWebhookRouteResponse({
      request: webhookRequest(refundPayload, 'Bearer revenuecat-webhook-secret', {
        'content-length': '262145',
        'x-request-id': 'revenuecat-webhook-size-1',
      }),
      dependencies: {
        createServiceClient,
        getExpectedAuthorization: () => 'Bearer revenuecat-webhook-secret',
      },
    });

    expect(response.status).toBe(413);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('x-request-id')).toBe('revenuecat-webhook-size-1');
    await expect(response.json()).resolves.toEqual({ error: 'Webhook payload is too large.' });
    expect(createServiceClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('uses the bounded body reader even when Content-Length is absent', async () => {
    const rpc = vi.fn();
    const createServiceClient = vi.fn(
      () => ({ rpc }) as unknown as SupabaseClient,
    );
    const readBoundedWebhookBody = vi.fn(async () => ({
      ok: false as const,
      reason: 'too_large' as const,
    }));

    const response = await postRevenueCatWebhookRouteResponse({
      request: webhookRequest(refundPayload),
      dependencies: {
        createServiceClient,
        getExpectedAuthorization: () => 'Bearer revenuecat-webhook-secret',
        readBoundedWebhookBody,
      },
    });

    expect(response.status).toBe(413);
    expect(readBoundedWebhookBody).toHaveBeenCalledTimes(1);
    expect(createServiceClient).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it('reconciles valid credit refund events through the Supabase RPC', async () => {
    const rpc = vi.fn(async () => ({
      data: { status: 'refunded', rewards: [] },
      error: null,
    }));
    const createServiceClient = vi.fn(
      () => ({ rpc }) as unknown as SupabaseClient,
    );

    const response = await postRevenueCatWebhookRouteResponse({
      request: webhookRequest(refundPayload, 'Bearer revenuecat-webhook-secret', {
        'x-request-id': 'revenuecat-webhook-success-1',
      }),
      dependencies: {
        createServiceClient,
        getExpectedAuthorization: () => 'Bearer revenuecat-webhook-secret',
      },
    });

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(response.headers.get('x-request-id')).toBe('revenuecat-webhook-success-1');
    await expect(response.json()).resolves.toEqual({ received: true, result: 'refunded' });
    expect(createServiceClient).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('reconcile_mobile_purchase_adjustment', {
      p_action: 'refund',
      p_event_id: 'event-refund-1',
      p_event_timestamp_ms: 1_766_000_000_000,
      p_external_order_id: 'mobile_play_store_GPA.1234-5678-9012-34567',
      p_product_id: 'magicbooklet.credits.creator',
      p_user_id: '6a0bf06c-2829-45c7-93c1-06f5fe4bc15d',
    });
  });

  it('verifies and idempotently settles credit purchase events without client sync', async () => {
    const adminSupabase = { rpc: vi.fn() } as never;
    const verifyMobilePurchase = vi.fn(async () => ({
      provider: 'play_store' as const,
      transactionId: 'GPA.9876-5432-1098-76543',
      raw: {},
    }));
    const resolveMobilePurchaseAuthority = vi.fn(async () => ({
      entitlementType: 'credits' as const,
      productId: 'magicbooklet.credits.creator',
      purchaseIntentId: null,
      resourceId: null,
      amountSubunits: 1_999_00,
      currency: 'INR',
      credits: 250,
    }));
    const completeMobilePurchase = vi.fn(async () => ({
      success: true as const,
      entitlement: 'credits' as const,
      credits: 250,
      alreadyProcessed: false,
    }));

    const response = await postRevenueCatWebhookRouteResponse({
      request: webhookRequest(purchasePayload),
      dependencies: {
        createServiceClient: () => adminSupabase,
        getExpectedAuthorization: () => 'Bearer revenuecat-webhook-secret',
        verifyMobilePurchase,
        resolveMobilePurchaseAuthority,
        completeMobilePurchase,
      },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      received: true,
      result: 'completed',
    });
    expect(verifyMobilePurchase).toHaveBeenCalledWith({
      userId: '6a0bf06c-2829-45c7-93c1-06f5fe4bc15d',
      productId: 'magicbooklet.credits.creator',
      provider: 'play_store',
      transactionId: 'GPA.9876-5432-1098-76543',
    });
    expect(completeMobilePurchase).toHaveBeenCalledWith(expect.objectContaining({
      adminSupabase,
      provider: 'play_store',
      transactionId: 'GPA.9876-5432-1098-76543',
      // Store-charged price travels with the settlement as evidence; the
      // amount authority stays the server catalog.
      storeReportedPrice: 1999,
      storeReportedCurrency: 'INR',
    }));
  });

  describe('what the store charged', () => {
    const completeMobilePurchase = vi.fn();
    const settling = (alreadyProcessed: boolean, rpc: ReturnType<typeof vi.fn>, logError = vi.fn(), raw = {}) => (
      postRevenueCatWebhookRouteResponse({
        request: webhookRequest({ ...purchasePayload, event: { ...purchasePayload.event, country_code: 'IN' } }),
        dependencies: {
          createServiceClient: () => ({ rpc }) as never,
          getExpectedAuthorization: () => 'Bearer revenuecat-webhook-secret',
          logError,
          verifyMobilePurchase: vi.fn(async () => ({
            provider: 'play_store' as const,
            transactionId: 'GPA.9876-5432-1098-76543',
            raw,
          })),
          resolveMobilePurchaseAuthority: vi.fn(async () => ({
            entitlementType: 'credits' as const,
            productId: 'magicbooklet.credits.creator',
            purchaseIntentId: null,
            resourceId: null,
            amountSubunits: 1_999_00,
            currency: 'INR',
            credits: 250,
          })),
          completeMobilePurchase: completeMobilePurchase.mockResolvedValue({
            success: true as const,
            entitlement: 'credits' as const,
            credits: 250,
            alreadyProcessed,
          }),
        },
      })
    );

    it('tells the settlement when the purchase was made in the store\'s test environment', async () => {
      await settling(false, vi.fn(async () => ({ data: true, error: null })), vi.fn(), { is_sandbox: true });

      expect(completeMobilePurchase).toHaveBeenLastCalledWith(expect.objectContaining({ isTestPurchase: true }));
    });

    // When the app's own sync settled a purchase first, the price only the
    // webhook knew used to be dropped.
    it.each([
      ['the webhook settles the purchase', false, 'completed'],
      ['the app\'s own sync settled it first', true, 'already_processed'],
    ])('is recorded when %s', async (_when, alreadyProcessed, result) => {
      const rpc = vi.fn(async () => ({ data: true, error: null }));

      const response = await settling(alreadyProcessed, rpc);

      await expect(response.json()).resolves.toEqual({ received: true, result });
      expect(rpc).toHaveBeenCalledExactlyOnceWith('record_mobile_store_charge', {
        p_external_order_id: 'mobile_play_store_GPA.9876-5432-1098-76543',
        p_user_id: '6a0bf06c-2829-45c7-93c1-06f5fe4bc15d',
        p_product_id: 'magicbooklet.credits.creator',
        p_price: 1999,
        p_currency: 'INR',
        p_country_code: 'IN',
        p_is_test: false,
      });
    });

    it('never fails a purchase that is already settled', async () => {
      const logError = vi.fn();
      const rpc = vi.fn(async () => ({ data: null, error: { message: 'connection reset' } }));

      const response = await settling(false, rpc, logError);

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ received: true, result: 'completed' });
      expect(logError).toHaveBeenCalledExactlyOnceWith(
        'RevenueCat store charge was not recorded:',
        expect.objectContaining({ message: 'connection reset' }),
      );
    });
  });

  // The purchase sync answers the app before its notifications go out. The
  // webhook deliberately does not: nobody is waiting on it, and its answer is
  // what RevenueCat's redelivery hangs on (anything but a 200, or 60 s of
  // silence, is retried), so it keeps doing all of its work in front of it.
  it('gives the settlement nowhere to run work after the response', async () => {
    const completeMobilePurchase = vi.fn<typeof CompleteMobilePurchase>(async () => ({
      success: true,
      entitlement: 'credits',
      credits: 250,
      alreadyProcessed: false,
    }));

    const response = await postRevenueCatWebhookRouteResponse({
      request: webhookRequest(purchasePayload),
      dependencies: {
        createServiceClient: () => ({ rpc: vi.fn() }) as never,
        getExpectedAuthorization: () => 'Bearer revenuecat-webhook-secret',
        verifyMobilePurchase: vi.fn(async () => ({
          provider: 'play_store' as const,
          transactionId: 'GPA.9876-5432-1098-76543',
          raw: {},
        })),
        resolveMobilePurchaseAuthority: vi.fn(async () => ({
          entitlementType: 'credits' as const,
          productId: 'magicbooklet.credits.creator',
          purchaseIntentId: null,
          resourceId: null,
          amountSubunits: 1_999_00,
          currency: 'INR',
          credits: 250,
        })),
        completeMobilePurchase,
      },
    });

    expect(response.status).toBe(200);
    expect(completeMobilePurchase).toHaveBeenCalledTimes(1);
    expect(completeMobilePurchase.mock.calls[0][0].runAfterResponse).toBeUndefined();
  });

  it('acknowledges a credit purchase only once its notification has gone out', async () => {
    // The real settlement runs here against notification history that is held
    // open, standing in for a push fan-out that has not finished.
    const history = createMobileNotificationHistory();
    history.hold();
    const rpc = vi.fn(async (name: string) => (
      name === 'settle_referral_purchase_rewards'
        ? { data: { status: 'not_referred', rewards: [] }, error: null }
        : {
          data: {
            status: 'completed',
            entitlement_type: 'credits',
            product_id: 'magicbooklet.credits.creator',
            resource_id: null,
            amount_subunits: 1_999_00,
            currency: 'INR',
            remaining_credits: 2250,
            source_record_id: 'txn-webhook-1',
          },
          error: null,
        }
    ));

    const response = postRevenueCatWebhookRouteResponse({
      request: webhookRequest(purchasePayload),
      dependencies: {
        createServiceClient: () => ({ rpc, from: (table: string) => history.from(table) }) as never,
        getExpectedAuthorization: () => 'Bearer revenuecat-webhook-secret',
        verifyMobilePurchase: vi.fn(async () => ({
          provider: 'play_store' as const,
          transactionId: 'GPA.9876-5432-1098-76543',
          raw: {},
        })),
        resolveMobilePurchaseAuthority: vi.fn(async () => ({
          entitlementType: 'credits' as const,
          productId: 'magicbooklet.credits.creator',
          purchaseIntentId: null,
          resourceId: null,
          amountSubunits: 1_999_00,
          currency: 'INR',
          credits: 2000,
        })),
      },
    });

    expect(await hasAnswered(response)).toBe(false);
    expect(history.started).toEqual(['credits:txn-webhook-1']);

    history.release();
    const acknowledged = await response;
    expect(acknowledged.status).toBe(200);
    await expect(acknowledged.json()).resolves.toEqual({ received: true, result: 'completed' });
    expect(history.sent).toEqual([
      expect.objectContaining({ type: 'credits_purchased', dedupe_key: 'credits:txn-webhook-1' }),
    ]);
  });

  it('acknowledges unrelated purchase products without granting an entitlement', async () => {
    const verifyMobilePurchase = vi.fn();
    const completeMobilePurchase = vi.fn();
    const response = await postRevenueCatWebhookRouteResponse({
      request: webhookRequest({
        ...purchasePayload,
        event: {
          ...purchasePayload.event,
          product_id: 'unrelated.subscription.product',
        },
      }),
      dependencies: {
        createServiceClient: () => ({ rpc: vi.fn() }) as never,
        getExpectedAuthorization: () => 'Bearer revenuecat-webhook-secret',
        verifyMobilePurchase,
        completeMobilePurchase,
      },
    });

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ received: true, ignored: true });
    expect(verifyMobilePurchase).not.toHaveBeenCalled();
    expect(completeMobilePurchase).not.toHaveBeenCalled();
  });

  it('returns a retryable error until a backfilled order is bound to its real product', async () => {
    const rpc = vi.fn(async () => ({
      data: {
        status: 'legacy_product_unbound',
        entitlement_type: 'marketplace_unlock',
        amount_subunits: 900,
        currency: 'USD',
        rewards: [],
      },
      error: null,
    }));
    const logError = vi.fn();
    const recordPaymentWebhookProcessingFailure = vi.fn(async () => {});

    const response = await postRevenueCatWebhookRouteResponse({
      request: webhookRequest({
        ...refundPayload,
        event: {
          ...refundPayload.event,
          product_id: 'magicbooklet.marketplace.usd900',
        },
      }),
      dependencies: {
        createServiceClient: () => ({ rpc }) as never,
        getExpectedAuthorization: () => 'Bearer revenuecat-webhook-secret',
        logError,
        recordPaymentWebhookProcessingFailure,
      },
    });

    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: 'Refund reconciliation failed.' });
    expect(logError).toHaveBeenCalledWith(
      'RevenueCat purchase adjustment reconciliation failed:',
      expect.objectContaining({
        message: 'Backfilled mobile transaction mobile_play_store_GPA.1234-5678-9012-34567 requires catalog binding to magicbooklet.marketplace.usd900',
      }),
    );
    expect(recordPaymentWebhookProcessingFailure).toHaveBeenCalledWith(
      {
        serviceName: 'revenuecat-webhook-processing',
        failureCode: 'refund_reconciliation_failed',
        status: 503,
      },
      expect.objectContaining({ rpc }),
    );
  });

  it('asks RevenueCat to retry refunds that arrive before the purchase has synced', async () => {
    const rpc = vi.fn(async () => ({
      data: { status: 'not_found', rewards: [] },
      error: null,
    }));
    const logError = vi.fn();
    const recordPaymentWebhookProcessingFailure = vi.fn(async () => {});

    const response = await postRevenueCatWebhookRouteResponse({
      request: webhookRequest(refundPayload),
      dependencies: {
        createServiceClient: () => ({ rpc }) as never,
        getExpectedAuthorization: () => 'Bearer revenuecat-webhook-secret',
        logError,
        recordPaymentWebhookProcessingFailure,
      },
    });

    // A 200 here would stop RevenueCat's redelivery and permanently drop the
    // refund for a purchase whose sync has not landed yet.
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({ error: 'Purchase is not synced yet.' });
    expect(recordPaymentWebhookProcessingFailure).toHaveBeenCalledWith(
      {
        serviceName: 'revenuecat-webhook-processing',
        failureCode: 'refund_purchase_not_synced',
        status: 503,
      },
      expect.objectContaining({ rpc }),
    );
  });

  it.each(['event_conflict', 'invalid_request', 'transaction_not_found', 'provider_mismatch', 'invalid_amount', 'unexpected_status'])(
    'keeps unresolved %s adjustments retryable and records telemetry', async status => {
      const rpc = vi.fn(async () => ({ data: { status, rewards: [] }, error: null }));
      const recordPaymentWebhookProcessingFailure = vi.fn(async () => {});
      const response = await postRevenueCatWebhookRouteResponse({
        request: webhookRequest(refundPayload),
        dependencies: {
          createServiceClient: () => ({ rpc }) as never,
          getExpectedAuthorization: () => 'Bearer revenuecat-webhook-secret',
          logError: vi.fn(), recordPaymentWebhookProcessingFailure,
        },
      });
      expect(response.status).toBe(503);
      expect(recordPaymentWebhookProcessingFailure).toHaveBeenCalledWith({
        serviceName: 'revenuecat-webhook-processing', failureCode: 'refund_reconciliation_unresolved', status: 503,
      }, expect.objectContaining({ rpc }));
    },
  );

  it('acknowledges permanent reconciliation outcomes without asking for a retry', async () => {
    const recordPaymentWebhookProcessingFailure = vi.fn(async () => {});

    for (const status of ['duplicate_event', 'stale_event', 'identity_mismatch', 'refunded']) {
      const rpc = vi.fn(async () => ({
        data: { status, rewards: [] },
        error: null,
      }));

      const response = await postRevenueCatWebhookRouteResponse({
        request: webhookRequest(refundPayload),
        dependencies: {
          createServiceClient: () => ({ rpc }) as never,
          getExpectedAuthorization: () => 'Bearer revenuecat-webhook-secret',
          recordPaymentWebhookProcessingFailure,
        },
      });

      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({ received: true, result: status });
    }

    expect(recordPaymentWebhookProcessingFailure).not.toHaveBeenCalled();
  });
});
