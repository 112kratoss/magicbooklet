/** The webhook did not take the alerts. The failed run still stores what the phones were told (backend-alert-delivery.ts). */
export class BackendAlertDeliveryError extends Error {
  constructor(cause: unknown, readonly summary: Record<string, unknown>) {
    super(cause instanceof Error ? cause.message : 'Backend alert delivery failed.', { cause });
    this.name = 'BackendAlertDeliveryError';
  }
}
