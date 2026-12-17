/**
 * A whole-number creator setting (a clip's duration, motion intensity) set by
 * dragging the system's own slider: SwiftUI's `Slider` on iOS and Material 3's
 * `Slider` on Android, both through Expo UI, which the store binaries carry
 * (`lib/native-menu-available.ts`). Each platform's track is its own file
 * (`parameter-slider-track.ios.tsx`, `.android.tsx`), so a bundle carries one
 * half of Expo UI. The value reads beside the track and the range under it.
 *
 * Why native: the track, thumb, snapping to each step, VoiceOver and TalkBack
 * adjustment and the drag inside the creator's scroll view are the platform's,
 * with nothing per frame on the JS thread (`.claude/rules/mobile-ui.md`). A
 * binary without Expo UI (an old dev client), the web and the tests keep the
 * − / + stepper this replaced.
 *
 * When the draft is written, and what the native slider is handed back, is
 * `lib/parameter-slider-model.ts`: once per settled value, when the finger
 * lifts, so the creator re-renders and asks the price once per drag.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';

import { ParameterSliderTrack, PARAMETER_SLIDER_TRACK_HEIGHT } from '@/components/parameter-slider-track';
import { AppText } from '@/components/ui';
import { isNativeMenuAvailable } from '@/lib/native-menu-available';
import {
  initialParameterSliderState,
  PARAMETER_SLIDER_DRAG_TIMEOUT_MS,
  PARAMETER_SLIDER_END_SETTLE_MS,
  reduceParameterSlider,
  shortParameterValue,
  spokenParameterValue,
  type ParameterSliderEvent,
} from '@/lib/parameter-slider-model';
import { accentColor, appTheme, type ToolAccent } from '@/lib/theme';
import { useAppTheme } from '@/lib/theme-context';

export { snapParameterValue } from '@/lib/parameter-slider-model';

export type ParameterSliderProps = {
  controlKey: string;
  controlLabel: string;
  value: number;
  min: number;
  max: number;
  step: number;
  /** The catalog control's unit: `seconds` reads "8s" and is spoken "8 seconds". */
  unit?: string;
  accent: ToolAccent;
  onChange: (value: number) => void;
};

export function ParameterSlider(props: ParameterSliderProps) {
  if (props.max <= props.min || !isNativeMenuAvailable()) return <ParameterStepper {...props} />;
  return <NativeParameterSlider {...props} />;
}

function NativeParameterSlider({ controlKey, controlLabel, value, min, max, step, unit, accent, onChange }: ParameterSliderProps) {
  const theme = useAppTheme();
  const color = accentColor(accent, theme.colors);
  const stateRef = useRef(initialParameterSliderState(value));
  const [view, setView] = useState(() => ({ shown: value, track: value }));
  // Counts the writes to the draft, so the draft's value is read again after
  // each: the screen may turn a written value back to the one it already held,
  // and then `value` alone would not change.
  const [commits, setCommits] = useState(0);
  const dragTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const dispatch = (event: ParameterSliderEvent) => {
    const result = reduceParameterSlider(stateRef.current, event, {
      min,
      max,
      step,
      echoWhileDragging: Platform.OS === 'ios',
    });
    stateRef.current = result.state;
    setView((current) => (
      current.shown === result.state.shown && current.track === result.state.track
        ? current
        : { shown: result.state.shown, track: result.state.track }
    ));
    if (result.commit !== undefined) {
      onChange(result.commit);
      setCommits((count) => count + 1);
    }
  };

  // The timers below run after the render that set them: they call the latest
  // `dispatch`, whose `onChange` writes onto the draft as it is now. One kept
  // from an earlier render would write back that render's whole draft, and
  // lose a chip pressed in the sheet since.
  const latestDispatch = useRef(dispatch);
  useLayoutEffect(() => {
    latestDispatch.current = dispatch;
  });

  const clearDragTimer = () => {
    if (dragTimer.current) clearTimeout(dragTimer.current);
    dragTimer.current = null;
  };

  // iOS's slider may report a drag's end before its last change, and may never
  // report the end at all when a scroll cancels its touch. So on iOS the end is
  // settled by a timer: shortly after the slider says the finger lifted, so a
  // last change still counts as the drag's, or once the drag has gone
  // `PARAMETER_SLIDER_DRAG_TIMEOUT_MS` with no word from it.
  const endReported = useRef(false);
  const settleLater = () => {
    clearDragTimer();
    dragTimer.current = setTimeout(() => {
      dragTimer.current = null;
      const reported = endReported.current;
      endReported.current = false;
      latestDispatch.current({ type: reported ? 'end' : 'timeout' });
    }, endReported.current ? PARAMETER_SLIDER_END_SETTLE_MS : PARAMETER_SLIDER_DRAG_TIMEOUT_MS);
  };

  // The draft's value, from outside or turned back by the screen, moves the thumb.
  useEffect(() => {
    dispatch({ type: 'external', value });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, commits]);

  // A sheet closed while an end waits still keeps what the box showed.
  useEffect(() => () => {
    if (!dragTimer.current) return;
    clearDragTimer();
    const reported = endReported.current;
    endReported.current = false;
    latestDispatch.current({ type: reported ? 'end' : 'timeout' });
  }, []);

  const onBegin = () => {
    endReported.current = false;
    dispatch({ type: 'begin' });
    if (Platform.OS === 'ios') settleLater();
    else clearDragTimer();
  };
  const onTrackChange = (raw: number) => {
    dispatch({ type: 'change', raw });
    if (Platform.OS === 'ios' && stateRef.current.dragging) settleLater();
  };
  const onEnd = () => {
    if (Platform.OS === 'ios') {
      endReported.current = true;
      settleLater();
      return;
    }
    clearDragTimer();
    dispatch({ type: 'end' });
  };

  const height = PARAMETER_SLIDER_TRACK_HEIGHT;
  const rangeStyle = { color: theme.colors.muted, fontVariant: ['tabular-nums' as const] };
  return (
    <View testID={`parameter-slider-${controlKey}`} style={{ width: '100%', flexDirection: 'row', alignItems: 'flex-start', gap: appTheme.spacing.gap }}>
      <View style={{ flex: 1, gap: 2 }}>
        <ParameterSliderTrack
          label={controlLabel}
          spokenValue={spokenParameterValue(view.shown, unit)}
          spokenRange={`${min} to ${spokenParameterValue(max, unit)}`}
          value={view.track}
          min={min}
          max={max}
          step={step}
          color={color}
          // Past the thumb, a 3:1 mark on the panel: the surface tokens are near it.
          inactiveColor={theme.colors.faint}
          height={height}
          onBegin={onBegin}
          onChange={onTrackChange}
          onEnd={onEnd}
        />
        <View
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={{ flexDirection: 'row', justifyContent: 'space-between' }}
        >
          <AppText variant="caption" style={rangeStyle}>{shortParameterValue(min, unit)}</AppText>
          <AppText variant="caption" style={rangeStyle}>{shortParameterValue(max, unit)}</AppText>
        </View>
      </View>
      {/* Level with the track, whatever the type size makes of the box. */}
      <View style={{ minHeight: height, justifyContent: 'center' }}>
        <View
          // The slider says its own value.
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
          <AppText variant="label" style={{ fontVariant: ['tabular-nums'] }}>
            {shortParameterValue(view.shown, unit)}
          </AppText>
        </View>
      </View>
    </View>
  );
}

/** The − / + stepper, for a binary without Expo UI, the web and the tests. */
function ParameterStepper({ controlKey, controlLabel, value, min, max, step, unit, accent, onChange }: ParameterSliderProps) {
  const theme = useAppTheme();
  const color = accentColor(accent, theme.colors);
  const size = step > 0 ? step : 1;
  const decrementDisabled = value <= min;
  const incrementDisabled = value >= max;
  const label = shortParameterValue(value, unit);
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
        accessibilityLabel={`${controlLabel}, ${spokenParameterValue(value, unit)}`}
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
