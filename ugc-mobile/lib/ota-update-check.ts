/**
 * When the app asks the update server again after launch, kept free of expo-updates and
 * react-native so it can be tested directly (audit 2026-11-27, finding 2).
 *
 * expo-updates checks only at a cold start, so an update published while the app was open reached
 * that phone only at its next cold start. `use-ota-update-gate` asks again when the app comes back
 * and, since 2026-12-26, while it stays open, and downloads what the server has. It never reloads
 * for it: the gate decides on the download as on any other (`app-update-policy.ts`).
 *
 * An update that already waits does not end the asking: a critical fix can follow a routine update
 * someone said Not now to, and takes its place.
 */

/** At most one check in this long, the one expo-updates makes at launch included. */
export const OTA_CHECK_MIN_INTERVAL_MS = 15 * 60 * 1000;

/** How often an open app looks at whether a check is due. Looking costs nothing; only a check asks the server. */
export const OTA_CHECK_TICK_MS = 5 * 60 * 1000;

export type UpdateCheckContext = {
  /** `Updates.isEnabled`: false in Expo Go and the dev client, where expo-updates is inert. */
  enabled: boolean;
  /** The update sheet is up: a restart would wait for the download, so none is begun under it. */
  asking: boolean;
  checking: boolean;
  /** A generation, upload or purchase in flight (`app-activity.ts`). */
  hasActiveWork: boolean;
  lastCheckAtMs: number | null;
  nowMs: number;
};

export function shouldCheckForUpdate(context: UpdateCheckContext): boolean {
  if (!context.enabled || context.asking || context.checking || context.hasActiveWork) return false;
  return context.lastCheckAtMs === null || context.nowMs - context.lastCheckAtMs >= OTA_CHECK_MIN_INTERVAL_MS;
}

type UpdateOffer = { isAvailable: boolean; manifest?: { id?: unknown } };

type UpdatesModule = {
  checkForUpdateAsync: () => Promise<UpdateOffer> | UpdateOffer;
  fetchUpdateAsync: () => Promise<unknown> | unknown;
};

/**
 * Asks the server and downloads a new update. expo-updates compares the offer with the update
 * running, not with one already downloaded, so that one's id is told apart here. Never rejects: a
 * failure leaves the cold start's.
 */
export async function checkAndFetchUpdate(
  updates: UpdatesModule,
  waitingUpdateId: string | null = null,
): Promise<'fetched' | 'none' | 'failed'> {
  try {
    const check = await updates.checkForUpdateAsync();
    if (!check?.isAvailable) return 'none';
    if (waitingUpdateId !== null && check.manifest?.id === waitingUpdateId) return 'none';
    await updates.fetchUpdateAsync();
    return 'fetched';
  } catch {
    return 'failed';
  }
}
