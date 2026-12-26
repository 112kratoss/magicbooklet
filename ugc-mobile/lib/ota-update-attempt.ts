import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * The update the app last restarted into, kept across the restart.
 *
 * An update that crashes as it starts is rolled back by expo-updates, which
 * then never runs it again but still reports it at each launch as downloaded
 * and waiting: its launch-time loader compares publish times alone, where only
 * `checkForUpdateAsync` asks whether the update failed before (expo-updates 58,
 * `AppLoaderTask` and `CheckForUpdateProcedure`). An update waiting at launch
 * under the id of the last restart is such a one: had it started, it would be
 * the one running.
 */
export const OTA_UPDATE_ATTEMPT_STORAGE_KEY = 'magicbooklet.ota-update.attempt.v1';

/** The id of the last restart's update. A failed read counts as none: asking once too often is the smaller fault. */
export async function readOtaUpdateAttempt(): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(OTA_UPDATE_ATTEMPT_STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Written before the restart. Never rejects: a restart does not wait on a full disk. */
export async function writeOtaUpdateAttempt(updateId: string): Promise<void> {
  try {
    await AsyncStorage.setItem(OTA_UPDATE_ATTEMPT_STORAGE_KEY, updateId);
  } catch {
    // The update may then be offered once more after a failed start.
  }
}
