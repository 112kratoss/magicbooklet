/**
 * What the console's filter bars put in the address, read back safely: a value
 * the page does not offer reads as no filter rather than an error, so an old
 * bookmark still opens. Shared by the pages and the forms, so no server import.
 */

export const ADMIN_WINDOWS = ['24h', '7d', '30d', '90d'] as const;
export type AdminWindow = (typeof ADMIN_WINDOWS)[number];

export const ADMIN_WINDOW_LABELS: Record<AdminWindow, string> = {
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
  '30d': 'Last 30 days',
  '90d': 'Last 90 days',
};

const WINDOW_HOURS: Record<AdminWindow, number> = { '24h': 24, '7d': 24 * 7, '30d': 24 * 30, '90d': 24 * 90 };

export function adminWindowSince(window: AdminWindow | undefined, now = new Date()): string | undefined {
  return window ? new Date(now.getTime() - WINDOW_HOURS[window] * 60 * 60 * 1000).toISOString() : undefined;
}

/** A parameter written twice reads as its first. */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** One value of a list, or undefined. */
export function pickParam<T extends string>(
  value: string | string[] | undefined,
  allowed: readonly T[],
): T | undefined {
  const single = firstParam(value);
  return allowed.includes(single as T) ? (single as T) : undefined;
}

export function textParam(value: string | string[] | undefined, maxLength = 200): string {
  return (firstParam(value) ?? '').trim().slice(0, maxLength);
}

export const UUID_PATTERN = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** The parameters that are set, for a link that keeps them. */
export function presentParams(values: Record<string, string | undefined>): Record<string, string> {
  return Object.fromEntries(Object.entries(values).filter((entry): entry is [string, string] => Boolean(entry[1])));
}
