/**
 * What a creator's native slider shows and when it writes the draft
 * (`components/parameter-slider.tsx`), as a pure reducer so it is tested
 * without the native view.
 *
 * Three numbers move apart during a drag:
 * - `shown`: the number in the value box, which follows the finger.
 * - `track`: the value handed back to the native slider.
 * - `committed`: the last value written to the draft or read from it.
 *
 * The draft is written once per settled value, when the native slider says
 * the finger lifted (`end`), not on every step of a drag: each write re-renders
 * the creator and asks the price again. A change with no drag around it, as
 * VoiceOver's swipe on iOS, is written at once.
 *
 * `track` differs by platform. SwiftUI's slider (Expo UI) reports a change
 * only when it differs from the value it was last given, so iOS hands every
 * step straight back (`echoWhileDragging`): a slider held at its starting
 * value would not report a return to it. Material's slider applies a value
 * given to it once the drag ends, so on Android the steps a finger passed
 * reach it after it lifts and drag the thumb back over them; there `track`
 * holds still until `end`.
 */

export type ParameterSliderState = {
  shown: number;
  track: number;
  committed: number;
  dragging: boolean;
  /**
   * Set when the draft's value changed from outside during a drag (a model
   * switch while a cancelled drag waits out its timeout): that value wins, and
   * the drag's end writes nothing over it.
   */
  outsideChanged: boolean;
  /**
   * Set when a drag was ended by `timeout` rather than by the native slider:
   * the next change is taken as that drag going on, not as a change to write
   * at once.
   */
  awaitingEnd: boolean;
};

export type ParameterSliderRange = {
  min: number;
  max: number;
  step: number;
  echoWhileDragging: boolean;
};

export type ParameterSliderEvent =
  | { type: 'external'; value: number }
  | { type: 'begin' }
  | { type: 'change'; raw: number }
  | { type: 'end' }
  | { type: 'timeout' };

export type ParameterSliderResult = {
  state: ParameterSliderState;
  /** A value to write to the draft, when this event settles one. */
  commit?: number;
};

/**
 * How long a drag may go without a change before it is taken as ended. iOS's
 * slider may never say a drag ended when a scroll cancels its touch; without
 * this the value box would keep its number while the draft and the price keep
 * the old one, and an outside change (a model switch) would no longer move the
 * thumb.
 */
export const PARAMETER_SLIDER_DRAG_TIMEOUT_MS = 1500;

/**
 * How long after iOS's slider says a drag ended its end is taken: SwiftUI can
 * report the end before the drag's last change, and a change that arrives
 * after the end would be written on its own, asking the price twice.
 */
export const PARAMETER_SLIDER_END_SETTLE_MS = 80;

/**
 * Material draws a stop for every step, and Expo's view builds the slider's
 * state from that count: a catalog range of thousands of steps would cost the
 * sheet that much as it opens. Past this many steps the Android slider runs
 * continuously and the value snaps here.
 */
export const MAX_ANDROID_SLIDER_STOPS = 100;

/** Snaps a raw slider value onto the control's steps, inside its range. */
export function snapParameterValue(raw: number, min: number, max: number, step: number): number {
  const size = step > 0 ? step : 1;
  const snapped = min + Math.round((raw - min) / size) * size;
  return Math.min(max, Math.max(min, snapped));
}

/** The `steps` Material's slider takes: the stops between the ends, or 0 (continuous) for a range too fine to draw. */
export function androidSliderSteps(min: number, max: number, step: number): number {
  const size = step > 0 ? step : 1;
  const stops = Math.round((max - min) / size) - 1;
  if (stops <= 0 || stops > MAX_ANDROID_SLIDER_STOPS) return 0;
  return stops;
}

/** What a screen reader says for a value: "8 seconds", "1 second", or the bare number. */
export function spokenParameterValue(value: number, unit: string | undefined): string {
  if (unit === 'seconds') return `${value} ${value === 1 ? 'second' : 'seconds'}`;
  return String(value);
}

/** The short form drawn in the value box: "8s", or the bare number. */
export function shortParameterValue(value: number, unit: string | undefined): string {
  return unit === 'seconds' ? `${value}s` : String(value);
}

export function initialParameterSliderState(value: number): ParameterSliderState {
  return { shown: value, track: value, committed: value, dragging: false, outsideChanged: false, awaitingEnd: false };
}

export function reduceParameterSlider(
  state: ParameterSliderState,
  event: ParameterSliderEvent,
  range: ParameterSliderRange,
): ParameterSliderResult {
  switch (event.type) {
    case 'external': {
      // The draft's value (a remix, a model switch, a draft restored, or the
      // screen turning a written value back) moves the thumb, unless a finger
      // is on it; then it is shown once the drag ends.
      const next = { ...state, committed: event.value };
      if (state.dragging) {
        return { state: { ...next, outsideChanged: state.outsideChanged || event.value !== state.committed } };
      }
      return { state: { ...next, shown: event.value, track: event.value } };
    }
    case 'begin':
      return { state: { ...state, dragging: true, outsideChanged: state.dragging && state.outsideChanged, awaitingEnd: false } };
    case 'change': {
      const value = snapParameterValue(event.raw, range.min, range.max, range.step);
      const dragging = state.dragging || state.awaitingEnd;
      if (value === state.shown) return { state: { ...state, dragging, awaitingEnd: false } };
      const track = range.echoWhileDragging || !dragging ? value : state.track;
      const next = { ...state, shown: value, track, dragging, awaitingEnd: false };
      if (dragging || value === state.committed) return { state: next };
      return { state: { ...next, committed: value }, commit: value };
    }
    case 'end':
    case 'timeout': {
      if (!state.dragging) return { state: { ...state, awaitingEnd: false } };
      const awaitingEnd = event.type === 'timeout';
      if (state.outsideChanged) {
        const value = state.committed;
        return { state: { ...state, shown: value, track: value, dragging: false, outsideChanged: false, awaitingEnd } };
      }
      // The range may have changed under the drag.
      const value = snapParameterValue(state.shown, range.min, range.max, range.step);
      const next = { ...state, shown: value, track: value, dragging: false, awaitingEnd };
      if (value === state.committed) return { state: next };
      return { state: { ...next, committed: value }, commit: value };
    }
  }
}
