import { useEffect } from 'react';
import { Keyboard, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Overlay } from '@/components/overlay-host';
import {
  SheetBackdrop,
  SheetGrabber,
  SheetPanel,
  sheetMotion,
  sheetPanelStyle,
  useSheetDismissDrag,
  useSheetPresentation,
} from '@/components/sheet-chrome';
import { AppText, PrimaryButton, SecondaryButton } from '@/components/ui';
import { useReducedMotion } from '@/lib/motion';
import { resolvedBottomInset } from '@/lib/safe-area';
import { appTheme } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';
import { useHardwareBack } from '@/lib/use-hardware-back';

/**
 * A downloaded update, and the choice of when to restart into it (owner,
 * 2026-12-26). When it may appear is `lib/app-update-policy.ts`'s to say: never
 * mid-work, and a routine one only on a browsing screen, so by the time someone
 * sees it "Not now" is a real answer. It stops asking for the session, and the
 * update lands at the next cold start or long absence.
 *
 * Through the overlay host rather than a `Modal`: the welcome credits, a `Modal`,
 * can be offered over Home at any moment, and on iOS a second `Modal` can fail
 * to present over a first. Drawn in the app's own window, this one is simply
 * under it.
 *
 * Shares the app's sheet chrome deliberately. An interruption is the worst
 * possible place to introduce an unfamiliar shape or motion.
 */
export function UpdateReadySheet({
  critical,
  onDismiss,
  onUpdate,
  visible,
}: {
  critical: boolean;
  onDismiss: () => void;
  onUpdate: () => void;
  visible: boolean;
}) {
  const theme = useAppTheme();
  const reducedMotion = useReducedMotion();
  const insets = useSafeAreaInsets();
  const drag = useSheetDismissDrag({ onDismiss, visible });
  const presentation = useSheetPresentation({ visible, reducedMotion });
  const motion = sheetMotion(drag, presentation);
  useHardwareBack(visible, onDismiss);
  // An overlay takes no window focus, so the keyboard of the page under it would
  // stay up over the buttons: a critical update can ask while someone types.
  useEffect(() => {
    if (visible) Keyboard.dismiss();
  }, [visible]);

  return (
    <Overlay visible={presentation.rendered} holdsUpdatePrompt={false}>
      {/* Answered once: the buttons are still on screen while the exit plays. */}
      <View pointerEvents={visible ? 'auto' : 'none'} style={{ flex: 1, justifyContent: 'flex-end' }}>
        <SheetBackdrop drag={drag} label="Dismiss the update prompt" onPress={onDismiss} style={motion.backdrop} />
        <SheetPanel
          {...drag.contentPanHandlers}
          accessibilityViewIsModal
          onLayout={presentation.onPanelLayout}
          style={[
            sheetPanelStyle(theme.colors),
            { paddingBottom: Math.max(resolvedBottomInset(insets.bottom), appTheme.spacing.panel) },
            motion.panel,
          ]}
        >
          <SheetGrabber drag={drag} />
          <View
            style={{
              gap: 5,
              paddingHorizontal: appTheme.spacing.panel,
              paddingBottom: appTheme.spacing.gap,
            }}
          >
            <AppText accessibilityRole="header" variant="cardTitle" selectable={false}>
              {critical ? 'An important fix is ready' : 'An update is ready'}
            </AppText>
            {/* Says what updating costs, because that is the only thing the
                person needs to decide. No version number, no changelog: neither
                helps them answer the question being asked. A reload starts the
                app over and nothing restores the screen they were on, so it
                says Home (audit 04-9). */}
            <AppText variant="bodySm" color="muted" selectable={false}>
              The app restarts and opens on Home.
            </AppText>
          </View>
          <View
            style={{
              gap: appTheme.spacing.gap,
              paddingHorizontal: appTheme.spacing.panel,
              paddingTop: appTheme.spacing.gap,
            }}
          >
            <PrimaryButton
              accessibilityHint="Restarts Magic Booklet to finish updating"
              label="Update now"
              onPress={onUpdate}
            />
            <SecondaryButton
              accessibilityHint="Keeps working; the update finishes later on its own"
              label="Not now"
              onPress={onDismiss}
            />
          </View>
        </SheetPanel>
      </View>
    </Overlay>
  );
}
