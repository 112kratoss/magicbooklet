// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { formatTimecode, frameStep, snapToFrame, stepFrames, timeFraction } from '@/lib/layout-studio-timeline-math';
import { scrubberValueText, timecodeReadout } from '@/lib/layout-studio-words';

describe("the layout timeline's arithmetic", () => {
  it('snaps a time to its nearest frame, inside the shot', () => {
    expect(snapToFrame(0.05, 24, 7)).toBeCloseTo(1 / 24, 9);
    expect(snapToFrame(0.02, 24, 7)).toBe(0);
    expect(snapToFrame(3.5, 24, 7)).toBe(3.5);
    expect(snapToFrame(99, 24, 7)).toBe(7);
    expect(snapToFrame(-1, 24, 7)).toBe(0);
    expect(snapToFrame(Number.NaN, 24, 7)).toBe(0);
    expect(snapToFrame(1, 0, 7)).toBe(0);
  });

  it('steps by whole frames and stops at the ends', () => {
    expect(stepFrames(0, 1, 24, 7)).toBeCloseTo(1 / 24, 9);
    expect(stepFrames(1 / 24, 1, 24, 7)).toBeCloseTo(2 / 24, 9);
    expect(stepFrames(0, -1, 24, 7)).toBe(0);
    expect(stepFrames(7, 1, 24, 7)).toBe(7);
    // A time between frames steps from the frame it is nearest.
    expect(stepFrames(0.05, 1, 24, 7)).toBeCloseTo(2 / 24, 9);
    // 168 steps of one frame cross a 7 second shot exactly, with no drift.
    let time = 0;
    for (let frame = 0; frame < 168; frame++) time = stepFrames(time, 1, 24, 7);
    expect(time).toBe(7);
  });

  it('says how far along the shot a time is', () => {
    expect(timeFraction(3.5, 7)).toBe(0.5);
    expect(timeFraction(9, 7)).toBe(1);
    expect(timeFraction(-1, 7)).toBe(0);
    expect(timeFraction(1, 0)).toBe(0);
  });

  it('writes a time as minutes, seconds and tenths', () => {
    expect(formatTimecode(0)).toBe('00:00.0');
    expect(formatTimecode(2.4)).toBe('00:02.4');
    // 0.3 is stored a hair under itself; it must not read as 0.2.
    expect(formatTimecode(0.1 + 0.2)).toBe('00:00.3');
    expect(formatTimecode(2.49)).toBe('00:02.4');
    expect(formatTimecode(59.96)).toBe('00:59.9');
    expect(formatTimecode(61.5)).toBe('01:01.5');
    expect(formatTimecode(-3)).toBe('00:00.0');
    expect(timecodeReadout(2.4, 7)).toBe('00:02.4 / 00:07.0');
  });

  it('steps the scrubber one frame', () => {
    expect(frameStep(24)).toBeCloseTo(1 / 24, 9);
    expect(frameStep(0)).toBeCloseTo(1 / 24, 9);
  });

  it('reads the scrubber aloud in seconds', () => {
    expect(scrubberValueText(2.4, 7)).toBe('2.4 seconds of 7');
    expect(scrubberValueText(3 / 24, 7)).toBe('0.1 seconds of 7');
    expect(scrubberValueText(0, 7)).toBe('0 seconds of 7');
  });
});
