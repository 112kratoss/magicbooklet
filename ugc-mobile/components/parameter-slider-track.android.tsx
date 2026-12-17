/**
 * Android: Material 3's `Slider` through Expo UI. `ParameterSlider` explains
 * the control; the iOS track is `parameter-slider-track.ios.tsx`.
 */
import { View } from 'react-native';

import type { ParameterSliderTrackProps } from '@/components/parameter-slider-track-types';
import { leaveTouchToNativeView } from '@/lib/native-touch-owner';
import { androidSliderSteps } from '@/lib/parameter-slider-model';

export const PARAMETER_SLIDER_TRACK_HEIGHT = 48;

type ComposeModules = {
  ui: typeof import('@expo/ui/jetpack-compose');
  modifiers: typeof import('@expo/ui/jetpack-compose/modifiers');
};

let compose: ComposeModules | undefined;

/** Required on first use, as the iOS track is: the package requires its native views as it loads. */
function loadCompose(): ComposeModules {
  compose ??= {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    ui: require('@expo/ui/jetpack-compose') as typeof import('@expo/ui/jetpack-compose'),
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    modifiers: require('@expo/ui/jetpack-compose/modifiers') as typeof import('@expo/ui/jetpack-compose/modifiers'),
  };
  return compose;
}

export function ParameterSliderTrack({ label, spokenValue, value, min, max, step, color, inactiveColor, height, onBegin, onChange, onEnd }: ParameterSliderTrackProps) {
  const { ui: { Host, Slider }, modifiers: { semantics } } = loadCompose();
  return (
    // Nothing in JS holds a touch that begins on the slider
    // (`lib/native-touch-owner.ts`).
    <View style={{ flex: 1, height }} onStartShouldSetResponder={leaveTouchToNativeView}>
      <Host style={{ flex: 1 }}>
        <Slider
          value={value}
          min={min}
          max={max}
          steps={androidSliderSteps(min, max, step)}
          // Material's own value is the bare number ("8.0"): the name and the
          // unit are what TalkBack would otherwise never say.
          modifiers={[semantics({ contentDescription: `${label}, ${spokenValue}` })]}
          colors={{
            thumbColor: color,
            activeTrackColor: color,
            inactiveTrackColor: inactiveColor,
            // Ticks drawn in the track's own colours: a stop per second reads as noise.
            activeTickColor: color,
            inactiveTickColor: inactiveColor,
          }}
          onValueChange={(raw) => {
            // A drag, a tap on the track and TalkBack's adjustment all end in
            // onValueChangeFinished.
            onBegin();
            onChange(raw);
          }}
          onValueChangeFinished={onEnd}
        />
      </Host>
    </View>
  );
}
