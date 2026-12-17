/**
 * iOS: SwiftUI's `Slider` through Expo UI. `ParameterSlider` explains the
 * control; Android's track is `parameter-slider-track.android.tsx`.
 */
import { View } from 'react-native';

import type { ParameterSliderTrackProps } from '@/components/parameter-slider-track-types';
import { useResolvedColorScheme } from '@/lib/appearance';
import { leaveTouchToNativeView } from '@/lib/native-touch-owner';

export const PARAMETER_SLIDER_TRACK_HEIGHT = 44;

type SwiftUIModules = {
  ui: typeof import('@expo/ui/swift-ui');
  modifiers: typeof import('@expo/ui/swift-ui/modifiers');
};

let swiftUI: SwiftUIModules | undefined;

/**
 * Required on first use rather than imported: the package requires its native
 * views as it loads, and a binary without them must never evaluate it
 * (`components/native-menu.ios.tsx`).
 */
function loadSwiftUI(): SwiftUIModules {
  swiftUI ??= {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    ui: require('@expo/ui/swift-ui') as typeof import('@expo/ui/swift-ui'),
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    modifiers: require('@expo/ui/swift-ui/modifiers') as typeof import('@expo/ui/swift-ui/modifiers'),
  };
  return swiftUI;
}

export function ParameterSliderTrack({ label, spokenValue, spokenRange, value, min, max, step, color, height, onBegin, onChange, onEnd }: ParameterSliderTrackProps) {
  const scheme = useResolvedColorScheme();
  const { ui: { Host, Slider, Text }, modifiers: { tint, accessibilityValue, accessibilityHint } } = loadSwiftUI();
  return (
    // A drag on the thumb is the slider's: the sheet the settings sit in takes
    // a touch-down nothing below it wanted, and pulled down from the thumb it
    // would slide or close with the duration changing under it. Declining the
    // touch here stops the question above it, and the sheet asks
    // `touchBelongsToNativeView` before taking a moving touch.
    <View style={{ flex: 1, height }} onStartShouldSetResponder={leaveTouchToNativeView}>
      <Host
        colorScheme={scheme}
        // The track lies where React Native puts it, and the screen's safe area
        // is already in that. Left to the hosting controller, a row first laid
        // out below the fold keeps the home indicator's inset
        // (`components/native-menu.ios.tsx`).
        ignoreSafeArea="all"
        // Centred in its box, level with the value beside it; the host's own
        // default is the top.
        alignment="center"
        style={{ flex: 1 }}
      >
        <Slider
          value={value}
          min={min}
          max={max}
          step={step > 0 ? step : 1}
          // Not drawn by the default style; it is what VoiceOver names the slider.
          label={<Text>{label}</Text>}
          // VoiceOver reads a slider's value as a percentage unless told it.
          modifiers={[tint(color), accessibilityValue(spokenValue), accessibilityHint(spokenRange)]}
          onValueChange={onChange}
          onEditingChanged={(editing) => (editing ? onBegin() : onEnd())}
        />
      </Host>
    </View>
  );
}
