/**
 * A whole-number creator setting (a clip's duration, motion intensity) set by
 * dragging the system's own slider: SwiftUI's `Slider` on iOS and Material 3's
 * `Slider` on Android, both through Expo UI, which the store binaries carry
 * (`lib/native-menu-available.ts`). The value reads beside the track and the
 * range under it.
 *
 * Why native: the track, thumb, snapping to each step, VoiceOver and TalkBack
 * adjustment and the drag inside the creator's scroll view are the platform's,
 * with nothing per frame on the JS thread (`.claude/rules/mobile-ui.md`). A
 * binary without Expo UI (an old dev client), the web and the tests keep the
 * − / + stepper this replaced.
 *
 * The draft is written once per settled value, not on every frame of a drag:
 * the shown number follows the finger, and the screen re-renders (and asks the
 * price again) when the finger lifts. A change that comes with no drag around
 * it, VoiceOver's swipe up or down, is written at once.
 */
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

import { isNativeMenuAvailable } from '@/lib/native-menu-available';
import { accentColor, appTheme, type ToolAccent } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

export type ParameterSliderProps = {
  controlKey: string;
  controlLabel: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** Appended to the number, as "s" for seconds. */
  suffix: string;
  accent: ToolAccent;
  onChange: (value: number) => void;
};

/** Snaps a raw slider value onto the control's steps, inside its range. */
export function snapParameterValue(raw: number, min: number, max: number, step: number): number {
  const size = step > 0 ? step : 1;
  const snapped = min + Math.round((raw - min) / size) * size;
  return Math.min(max, Math.max(min, snapped));
}

export function ParameterSlider(props: ParameterSliderProps) {
  if (props.max <= props.min || !isNativeMenuAvailable()) return <ParameterStepper {...props} />;
  return <NativeParameterSlider {...props} />;
}

type SwiftUISlider = Pick<typeof import('@expo/ui/swift-ui'), 'Host' | 'Slider' | 'Text'> & {
  tint: typeof import('@expo/ui/swift-ui/modifiers').tint;
};
type ComposeSlider = Pick<typeof import('@expo/ui/jetpack-compose'), 'Host' | 'Slider'>;

let swiftUI: SwiftUISlider | undefined;
let compose: ComposeSlider | undefined;

/** Required on first use: the package requires its native views as it loads (`native-menu.ios.tsx`). */
function loadSwiftUI(): SwiftUISlider {
  if (!swiftUI) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ui = require('@expo/ui/swift-ui') as typeof import('@expo/ui/swift-ui');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const modifiers = require('@expo/ui/swift-ui/modifiers') as typeof import('@expo/ui/swift-ui/modifiers');
    swiftUI = { Host: ui.Host, Slider: ui.Slider, Text: ui.Text, tint: modifiers.tint };
  }
  return swiftUI;
}

function loadCompose(): ComposeSlider {
  if (!compose) {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const ui = require('@expo/ui/jetpack-compose') as typeof import('@expo/ui/jetpack-compose');
    compose = { Host: ui.Host, Slider: ui.Slider };
  }
  return compose;
}

function NativeParameterSlider({ controlKey, controlLabel, value, min, max, step, suffix, accent, onChange }: ParameterSliderProps) {
  const theme = useAppTheme();
  const color = accentColor(accent, theme.colors);
  const [shown, setShown] = useState(value);
  const dragging = useRef(false);
  const shownRef = useRef(value);

  // A value set from outside (a remix, a model switch, a draft restored) moves the thumb.
  useEffect(() => {
    if (dragging.current) return;
    shownRef.current = value;
    setShown(value);
  }, [value]);

  const follow = (raw: number) => {
    const next = snapParameterValue(raw, min, max, step);
    if (next === shownRef.current) return;
    shownRef.current = next;
    setShown(next);
    if (!dragging.current) onChange(next);
  };
  const settle = () => {
    dragging.current = false;
    if (shownRef.current !== value) onChange(shownRef.current);
  };

  const size = step > 0 ? step : 1;
  const track = Platform.OS === 'ios'
    ? (() => {
      const { Host, Slider, Text: SwiftText, tint } = loadSwiftUI();
      return (
        <Host style={{ flex: 1, height: 44 }}>
          <Slider
            value={shown}
            min={min}
            max={max}
            step={size}
            // Not drawn by the default style; it is what VoiceOver names the slider.
            label={<SwiftText>{controlLabel}</SwiftText>}
            modifiers={[tint(color)]}
            onValueChange={follow}
            onEditingChanged={(editing) => {
              if (editing) dragging.current = true;
              else settle();
            }}
          />
        </Host>
      );
    })()
    : (() => {
      const { Host, Slider } = loadCompose();
      return (
        <Host style={{ flex: 1, height: 48 }}>
          <Slider
            value={shown}
            min={min}
            max={max}
            // Material counts the stops between the ends, not the ends themselves.
            steps={Math.max(0, Math.round((max - min) / size) - 1)}
            colors={{
              thumbColor: color,
              activeTrackColor: color,
              inactiveTrackColor: theme.colors.surfaceStrong,
              // Ticks drawn in the track's own colours: a stop per second reads as noise.
              activeTickColor: color,
              inactiveTickColor: theme.colors.surfaceStrong,
            }}
            onValueChange={(raw) => {
              dragging.current = true;
              follow(raw);
            }}
            onValueChangeFinished={settle}
          />
        </Host>
      );
    })();

  return (
    <View testID={`parameter-slider-${controlKey}`} style={{ width: '100%', gap: 2 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        {track}
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{
            minWidth: 56,
            minHeight: 36,
            paddingHorizontal: 10,
            borderRadius: appTheme.radii.sm,
            borderCurve: 'continuous',
            borderWidth: 1,
            borderColor: `${color}8a`,
            backgroundColor: `${color}20`,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text style={{ color: theme.colors.text, fontSize: 13, fontWeight: '800', fontVariant: ['tabular-nums'] }}>
            {`${shown}${suffix}`}
          </Text>
        </View>
      </View>
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ flexDirection: 'row', justifyContent: 'space-between', paddingRight: 68 }}
      >
        <Text style={{ color: theme.colors.muted, fontSize: 11, fontWeight: '700' }}>{`${min}${suffix}`}</Text>
        <Text style={{ color: theme.colors.muted, fontSize: 11, fontWeight: '700' }}>{`${max}${suffix}`}</Text>
      </View>
    </View>
  );
}

/** The − / + stepper, for a binary without Expo UI, the web and the tests. */
function ParameterStepper({ controlKey, controlLabel, value, min, max, step, suffix, accent, onChange }: ParameterSliderProps) {
  const theme = useAppTheme();
  const color = accentColor(accent, theme.colors);
  const size = step > 0 ? step : 1;
  const decrementDisabled = value <= min;
  const incrementDisabled = value >= max;
  const label = `${value}${suffix}`;
  const buttonStyle = (disabled: boolean, pressed: boolean) => ({
    width: '31%' as const,
    minWidth: 68,
    minHeight: 48,
    borderRadius: appTheme.radii.sm,
    borderCurve: 'continuous' as const,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: pressed ? theme.colors.pressed : theme.colors.surfaceStrong,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    opacity: disabled ? appTheme.opacity.disabled : pressed ? appTheme.opacity.pressed : 1,
  });
  return (
    <View testID={`parameter-stepper-${controlKey}`} style={{ width: '100%', flexDirection: 'row', gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Decrease ${controlLabel.toLowerCase()}`}
        disabled={decrementDisabled}
        onPress={() => onChange(Math.max(min, value - size))}
        style={({ pressed }) => buttonStyle(decrementDisabled, pressed)}
      >
        <Text style={{ color: theme.colors.muted, fontSize: 18, fontWeight: '700' }}>−</Text>
      </Pressable>
      <View
        accessibilityRole="text"
        accessibilityLabel={`${controlLabel}, ${label}`}
        style={{ width: '31%', minWidth: 68, minHeight: 48, borderRadius: appTheme.radii.sm, borderCurve: 'continuous', borderWidth: 1, borderColor: `${color}8a`, backgroundColor: `${color}20`, alignItems: 'center', justifyContent: 'center' }}
      >
        <Text style={{ color: theme.colors.text, fontSize: 12, fontWeight: '800' }}>{label}</Text>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Increase ${controlLabel.toLowerCase()}`}
        disabled={incrementDisabled}
        onPress={() => onChange(Math.min(max, value + size))}
        style={({ pressed }) => buttonStyle(incrementDisabled, pressed)}
      >
        <Text style={{ color: theme.colors.muted, fontSize: 18, fontWeight: '700' }}>+</Text>
      </Pressable>
    </View>
  );
}
