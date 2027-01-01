import 'server-only';

/**
 * Starting a route behind the cron's bearer now, from a request that must not wait for it or do its
 * work: the route then runs in a function of its own, with its own time and memory, never in the
 * leftover time of whoever asked. Vercel cancels a function whose caller hangs up only where
 * `supportsCancellation` is set, and nothing here sets it, so a wake hangs up once the route has
 * had time to start.
 */

/** How long a wake waits on the route before it hangs up and leaves it running. */
export const CRON_ROUTE_WAKE_HANDOFF_MS = 10_000;

export type CronRouteWakeOutcome = 'answered' | 'handed_off' | 'not_configured';

export type CronRouteWakeOptions = {
  fetchImpl?: typeof fetch;
  siteUrl?: string;
  cronSecret?: string;
  handoffMs?: number;
};

function wakeSettings(options: CronRouteWakeOptions): { siteUrl: string; cronSecret: string } | null {
  const siteUrl = ('siteUrl' in options ? options.siteUrl : process.env.NEXT_PUBLIC_SITE_URL)?.trim();
  const cronSecret = ('cronSecret' in options ? options.cronSecret : process.env.CRON_SECRET)?.trim();
  return siteUrl && URL.canParse(siteUrl) && cronSecret ? { siteUrl, cronSecret } : null;
}

/** Whether a wake could be sent at all: there is no site address or cron secret in local development, and one that is no address is as none. */
export const canWakeCronRoutes = (options: CronRouteWakeOptions = {}): boolean => wakeSettings(options) !== null;

/**
 * Calls `route` with the cron's bearer and these parameters. `answered` when it finished inside the
 * hand-off window, `handed_off` when it was still running, and `not_configured` with no site
 * address or cron secret. Rejects on a refused call or a failed connection; `name` is what the
 * route is called in that error.
 */
export async function wakeCronRoute(
  { route, params, name }: { route: string; params: Record<string, string>; name: string },
  options: CronRouteWakeOptions = {},
): Promise<CronRouteWakeOutcome> {
  const settings = wakeSettings(options);
  if (!settings) return 'not_configured';

  const url = new URL(route, settings.siteUrl);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  const handoff = AbortSignal.timeout(options.handoffMs ?? CRON_ROUTE_WAKE_HANDOFF_MS);

  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(url, {
      headers: { authorization: `Bearer ${settings.cronSecret}` },
      cache: 'no-store',
      signal: handoff,
    });
  } catch (error) {
    if (handoff.aborted) return 'handed_off';
    throw error;
  }

  await response.body?.cancel().catch(() => undefined);
  if (!response.ok) throw new Error(`The ${name} answered the wake with ${response.status}.`);
  return 'answered';
}
