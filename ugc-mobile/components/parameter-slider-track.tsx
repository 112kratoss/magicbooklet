/**
 * Off the phones (the test runner, the web) there is no native track:
 * `ParameterSlider` draws the − / + stepper there and never renders this. The
 * iOS track is `parameter-slider-track.ios.tsx` and Android's is
 * `parameter-slider-track.android.tsx`; each platform's bundle carries only its
 * own half of Expo UI.
 */
import type { ParameterSliderTrackProps } from '@/components/parameter-slider-track-types';

export const PARAMETER_SLIDER_TRACK_HEIGHT = 44;

export function ParameterSliderTrack(_props: ParameterSliderTrackProps) {
  return null;
}
