import React from 'react';
import renderer from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ OS: 'ios' as 'ios' | 'android' }));

vi.mock('react-native', () => ({
  Platform: platform,
  Text: (props: Record<string, unknown>) => React.createElement('text', props),
  View: (props: Record<string, unknown>) => React.createElement('view', props),
  Pressable: (props: Record<string, unknown>) => React.createElement('pressable', props),
}));
vi.mock('@/components/ui', () => ({
  AppText: (props: Record<string, unknown>) => React.createElement('text', props),
}));
vi.mock('@/lib/native-menu-available', () => ({ isNativeMenuAvailable: () => true }));
vi.mock('@/components/parameter-slider-track', () => ({
  PARAMETER_SLIDER_TRACK_HEIGHT: 44,
  ParameterSliderTrack: (props: Record<string, unknown>) => React.createElement('native-track', props),
}));

import { ParameterSlider, type ParameterSliderProps } from '../components/parameter-slider';
import { PARAMETER_SLIDER_DRAG_TIMEOUT_MS, PARAMETER_SLIDER_END_SETTLE_MS } from '../lib/parameter-slider-model';

/** The creator's side: keeps the written value, as the draft does, unless `keeps` says it holds its own. */
function Screen({ keeps, aspect = '16:9', ...props }: ParameterSliderProps & { keeps?: boolean; aspect?: string }) {
  const [value, setValue] = React.useState(props.value);
  React.useEffect(() => { setValue(props.value); }, [props.value]);
  return (
    <ParameterSlider
      {...props}
      value={value}
      // As the creator does, the write carries the rest of the draft as this render has it.
      onChange={(next) => { (props.onChange as (value: number, aspect: string) => void)(next, aspect); if (!keeps) setValue(next); }}
    />
  );
}

function mount(props: Partial<ParameterSliderProps> & { keeps?: boolean; aspect?: string } = {}) {
  const onChange = vi.fn();
  const base = {
    controlKey: 'duration', controlLabel: 'Duration', value: 8, min: 3, max: 15, step: 1, unit: 'seconds', accent: 'video' as const, onChange, ...props,
  };
  let tree!: renderer.ReactTestRenderer;
  renderer.act(() => { tree = renderer.create(<Screen {...base} />); });
  const track = () => tree.root.find((node) => String(node.type) === 'native-track').props;
  const shown = () => tree.root.findAll((node) => String(node.type) === 'text').map((node) => node.props.children).at(-1);
  const rerender = (next: Partial<ParameterSliderProps> & { aspect?: string }) => renderer.act(() => { tree.update(<Screen {...base} {...next} />); });
  return { tree, track, shown, rerender, onChange };
}

describe('ParameterSlider on a binary with Expo UI', () => {
  beforeEach(() => { platform.OS = 'ios'; vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('draws the native track, not the stepper, and says the value with its unit', () => {
    const { tree, track } = mount();
    expect(tree.root.findAllByProps({ testID: 'parameter-stepper-duration' })).toHaveLength(0);
    expect(track()).toMatchObject({ label: 'Duration', spokenValue: '8 seconds', spokenRange: '3 to 15 seconds', value: 8 });
  });

  it('follows the finger in the value box and writes the draft once, as it lifts', () => {
    const { track, shown, onChange } = mount();
    renderer.act(() => { track().onBegin(); });
    renderer.act(() => { track().onChange(9); });
    renderer.act(() => { track().onChange(10.3); });
    expect(shown()).toBe('10s');
    expect(track().spokenValue).toBe('10 seconds');
    expect(onChange).not.toHaveBeenCalled();
    renderer.act(() => { track().onEnd(); });
    renderer.act(() => { vi.advanceTimersByTime(PARAMETER_SLIDER_END_SETTLE_MS); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(10, '16:9');
  });

  it("on iOS takes a change that comes just after the slider said the drag ended as the drag's", () => {
    const { track, onChange } = mount();
    renderer.act(() => { track().onBegin(); track().onChange(9); });
    renderer.act(() => { track().onEnd(); track().onChange(10); });
    renderer.act(() => { vi.advanceTimersByTime(PARAMETER_SLIDER_END_SETTLE_MS); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(10, '16:9');
  });

  it('on Android hands the slider no step until the finger lifts', () => {
    platform.OS = 'android';
    const { track, onChange } = mount();
    renderer.act(() => { track().onBegin(); track().onChange(11); });
    expect(track().value).toBe(8);
    renderer.act(() => { track().onEnd(); });
    expect(track().value).toBe(11);
    expect(onChange).toHaveBeenCalledExactlyOnceWith(11, '16:9');
  });

  it('puts the box back when the screen keeps its value', () => {
    const { track, shown, onChange } = mount({ keeps: true });
    renderer.act(() => { track().onChange(15); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(15, '16:9');
    // The parent never moved `value` off 8.
    expect(shown()).toBe('8s');
    expect(track().value).toBe(8);
  });

  it('moves the thumb for a value set from outside', () => {
    const { track, shown, rerender } = mount();
    rerender({ value: 12 });
    expect(track().value).toBe(12);
    expect(shown()).toBe('12s');
  });

  it('on iOS ends a drag the slider never said ended, writing onto the draft as it is by then', () => {
    const { track, onChange, rerender } = mount();
    renderer.act(() => { track().onBegin(); track().onChange(5); });
    // Another setting in the sheet changes while the drag hangs.
    rerender({ aspect: '9:16' });
    expect(onChange).not.toHaveBeenCalled();
    renderer.act(() => { vi.advanceTimersByTime(PARAMETER_SLIDER_DRAG_TIMEOUT_MS); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(5, '9:16');
  });

  it('on iOS ends a press that never moved and never reported its end', () => {
    const { track, onChange, rerender } = mount();
    renderer.act(() => { track().onBegin(); });
    renderer.act(() => { vi.advanceTimersByTime(PARAMETER_SLIDER_DRAG_TIMEOUT_MS); });
    rerender({ value: 12 });
    expect(track().value).toBe(12);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('on iOS still writes a waiting drag when the sheet closes', () => {
    const { tree, track, onChange } = mount();
    renderer.act(() => { track().onBegin(); track().onChange(6); });
    renderer.act(() => { tree.unmount(); });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(6, '16:9');
  });

  it('keeps the stepper where the range is empty', () => {
    const { tree } = mount({ min: 5, max: 5, value: 5 });
    expect(tree.root.findAllByProps({ testID: 'parameter-stepper-duration' }).length).toBeGreaterThan(0);
  });
});
