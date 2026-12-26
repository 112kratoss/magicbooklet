import { usePathname } from 'expo-router';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { UpdateReadySheet } from '@/components/update-ready-sheet';
import { isAboveHostedSheets, isUpdatePromptPlace } from '@/lib/app-update-policy';
import { useAuth } from '@/lib/auth';
import { isFirstOpenIntroShowing, subscribeFirstOpenIntro } from '@/lib/first-open-intro';
import { isLaunchSplashCovering, subscribeLaunchSplash } from '@/lib/launch-splash';
import { isUpdatePromptHeld, subscribeUpdatePromptHolds } from '@/lib/update-prompt-holds';
import { useOtaUpdateGate } from '@/lib/use-ota-update-gate';

/**
 * Applies a downloaded OTA update when the policy allows, and asks someone
 * using the app whether to restart into it now — see lib/app-update-policy for
 * who is asked and where, and lib/app-activity for what stops a reload landing
 * in the middle of someone's work. The API client asks the server whether a
 * downloaded update is critical.
 *
 * Mounted once, in the root layout, inside `OverlayHost`, where the sheet is
 * drawn. What is drawn above that host hides the sheet, so nothing is asked
 * under it: the launch splash, an install's first-open intro, and the screens
 * an iPhone presents over the app's own window.
 */
export function OtaUpdateCoordinator() {
  const { api } = useAuth();
  const pathname = usePathname();
  const splashCovering = useSyncExternalStore(subscribeLaunchSplash, isLaunchSplashCovering, isLaunchSplashCovering);
  const introShowing = useSyncExternalStore(subscribeFirstOpenIntro, isFirstOpenIntroShowing, isFirstOpenIntroShowing);
  const held = useSyncExternalStore(subscribeUpdatePromptHolds, isUpdatePromptHeld, isUpdatePromptHeld);
  const { dismissPrompt, promptCritical, promptVisible, updateNow } = useOtaUpdateGate(api, {
    atCalmPlace: isUpdatePromptPlace(pathname) && !held,
    covered: splashCovering || introShowing || isAboveHostedSheets(pathname, Platform.OS),
  });

  return (
    <UpdateReadySheet
      critical={promptCritical}
      onDismiss={dismissPrompt}
      onUpdate={updateNow}
      visible={promptVisible}
    />
  );
}
