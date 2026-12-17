import { describe, expect, it } from 'vitest';

import {
  androidSliderSteps,
  initialParameterSliderState,
  MAX_ANDROID_SLIDER_STOPS,
  reduceParameterSlider,
  snapParameterValue,
  spokenParameterValue,
  type ParameterSliderEvent,
  type ParameterSliderRange,
  type ParameterSliderState,
} from '../lib/parameter-slider-model';

const ios: ParameterSliderRange = { min: 3, max: 15, step: 1, echoWhileDragging: true };
const android: ParameterSliderRange = { ...ios, echoWhileDragging: false };

/** Runs events in order and collects every value written to the draft. */
function run(events: ParameterSliderEvent[], range: ParameterSliderRange, start = 8) {
  let state: ParameterSliderState = initialParameterSliderState(start);
  const commits: number[] = [];
  for (const event of events) {
    const result = reduceParameterSlider(state, event, range);
    state = result.state;
    if (result.commit !== undefined) commits.push(result.commit);
  }
  return { state, commits };
}

describe('parameter slider model', () => {
  it('writes the draft once per drag, when the finger lifts', () => {
    const { state, commits } = run([
      { type: 'begin' },
      { type: 'change', raw: 9.2 },
      { type: 'change', raw: 10 },
      { type: 'change', raw: 11.4 },
      { type: 'end' },
    ], ios);
    expect(commits).toEqual([11]);
    expect(state).toMatchObject({ shown: 11, track: 11, committed: 11, dragging: false });
  });

  it('writes a change with no drag around it at once, and only once (VoiceOver, a fast release)', () => {
    const { commits } = run([{ type: 'change', raw: 9 }, { type: 'end' }, { type: 'change', raw: 9 }], ios);
    expect(commits).toEqual([9]);
  });

  it('writes nothing for a drag that ends where it began', () => {
    const { commits } = run([{ type: 'begin' }, { type: 'change', raw: 9 }, { type: 'change', raw: 8 }, { type: 'end' }], ios);
    expect(commits).toEqual([]);
  });

  it('keeps a second quick change that lands back on the drawn value before the screen re-rendered', () => {
    // 5 → 6 is written; the screen has not yet handed back 6 when 6 → 5 settles.
    const { commits, state } = run([
      { type: 'begin' }, { type: 'change', raw: 6 }, { type: 'end' },
      { type: 'begin' }, { type: 'change', raw: 5 }, { type: 'end' },
    ], ios, 5);
    expect(commits).toEqual([6, 5]);
    expect(state.committed).toBe(5);
  });

  it('on iOS hands every step straight back to the slider; on Android holds the track until the finger lifts', () => {
    const drag: ParameterSliderEvent[] = [{ type: 'begin' }, { type: 'change', raw: 9 }, { type: 'change', raw: 10 }];
    expect(run(drag, ios).state).toMatchObject({ shown: 10, track: 10 });
    expect(run(drag, android).state).toMatchObject({ shown: 10, track: 8 });
    expect(run([...drag, { type: 'end' }], android).state).toMatchObject({ shown: 10, track: 10 });
  });

  it('shows an outside value at once, or once the drag a finger is in ends', () => {
    expect(run([{ type: 'external', value: 12 }], ios).state).toMatchObject({ shown: 12, track: 12, committed: 12 });
    const during = run([{ type: 'begin' }, { type: 'change', raw: 9 }, { type: 'external', value: 12 }], ios);
    expect(during.state).toMatchObject({ shown: 9, committed: 12 });
    // Once the drag ends the outside value stands, and the drag writes nothing over it.
    const after = run([{ type: 'begin' }, { type: 'change', raw: 9 }, { type: 'external', value: 12 }, { type: 'end' }], ios);
    expect(after.commits).toEqual([]);
    expect(after.state).toMatchObject({ shown: 12, track: 12 });
  });

  it('puts back a value the screen turned back after it was written', () => {
    const { state } = run([{ type: 'change', raw: 15 }, { type: 'external', value: 8 }], ios);
    expect(state).toMatchObject({ shown: 8, track: 8, committed: 8 });
  });

  it('ends a drag the slider never said ended, and takes the next change as that drag going on', () => {
    const stuck = run([{ type: 'begin' }, { type: 'change', raw: 5 }, { type: 'timeout' }], ios);
    expect(stuck.commits).toEqual([5]);
    expect(stuck.state).toMatchObject({ dragging: false, awaitingEnd: true });
    // The same finger moves on: one more write, when it lifts, not one per step.
    const resumed = run([
      { type: 'begin' }, { type: 'change', raw: 5 }, { type: 'timeout' },
      { type: 'change', raw: 6 }, { type: 'change', raw: 7 }, { type: 'end' },
    ], ios);
    expect(resumed.commits).toEqual([5, 7]);
    // An outside value moves the thumb again once the drag was ended.
    expect(run([{ type: 'begin' }, { type: 'change', raw: 5 }, { type: 'timeout' }, { type: 'external', value: 12 }], ios).state.shown).toBe(12);
  });

  it('lets a value set from outside during a waiting drag win over it', () => {
    const { state, commits } = run([
      { type: 'begin' }, { type: 'change', raw: 5 }, { type: 'external', value: 10 }, { type: 'timeout' },
    ], ios);
    expect(commits).toEqual([]);
    expect(state).toMatchObject({ shown: 10, track: 10, committed: 10, dragging: false });
  });

  it('writes a drag that ends inside a range that changed under it', () => {
    let state = run([{ type: 'begin' }, { type: 'change', raw: 15 }], ios).state;
    const result = reduceParameterSlider(state, { type: 'end' }, { ...ios, max: 12 });
    state = result.state;
    expect(result.commit).toBe(12);
    expect(state.shown).toBe(12);
  });

  it('snaps onto the steps, inside the range', () => {
    expect(snapParameterValue(7.4, 3, 15, 1)).toBe(7);
    expect(snapParameterValue(7.6, 4, 16, 4)).toBe(8);
    expect(snapParameterValue(99, 3, 15, 1)).toBe(15);
    expect(snapParameterValue(-4, 3, 15, 0)).toBe(3);
  });

  it("counts Material's stops between the ends, and runs a range too fine to draw continuously", () => {
    expect(androidSliderSteps(3, 15, 1)).toBe(11);
    expect(androidSliderSteps(4, 16, 4)).toBe(2);
    expect(androidSliderSteps(0, 1, 1)).toBe(0);
    expect(androidSliderSteps(0, MAX_ANDROID_SLIDER_STOPS + 1, 1)).toBe(MAX_ANDROID_SLIDER_STOPS);
    expect(androidSliderSteps(0, 100_000, 1)).toBe(0);
  });

  it('speaks seconds in words', () => {
    expect(spokenParameterValue(8, 'seconds')).toBe('8 seconds');
    expect(spokenParameterValue(1, 'seconds')).toBe('1 second');
    expect(spokenParameterValue(3, undefined)).toBe('3');
  });
});
