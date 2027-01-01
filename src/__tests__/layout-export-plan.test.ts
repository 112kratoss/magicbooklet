// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  layoutClipProblems,
  layoutClipSize,
  layoutFrameTime,
  modelOffersAspect,
  planLayoutExport,
  type LayoutClipLimits,
} from '@/lib/layout-export-plan';

const limits = (more: Partial<LayoutClipLimits> = {}): LayoutClipLimits => ({
  runLengths: [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  aspects: ['16:9', '9:16', '1:1', '4:3', '21:9'],
  maxClipSeconds: 15,
  minClipSeconds: null,
  ...more,
});

describe('the size of a layout clip', () => {
  it('fits each shape inside 1280 by 720 either way up, on even sides', () => {
    expect(layoutClipSize('16:9')).toEqual({ width: 1280, height: 720 });
    expect(layoutClipSize('9:16')).toEqual({ width: 720, height: 1280 });
    expect(layoutClipSize('4:3')).toEqual({ width: 960, height: 720 });
    expect(layoutClipSize('1:1')).toEqual({ width: 720, height: 720 });
    expect(layoutClipSize('2.39:1')).toEqual({ width: 1280, height: 536 });
    for (const aspect of ['16:9', '9:16', '4:3', '1:1', '2.39:1'] as const) {
      const { width, height } = layoutClipSize(aspect);
      expect(width % 2).toBe(0);
      expect(height % 2).toBe(0);
      expect(Math.max(width, height)).toBeLessThanOrEqual(1280);
    }
  });
});

describe('the plan of an export', () => {
  it('counts the shot in whole frames at its own rate', () => {
    expect(planLayoutExport({ duration: 7, fps: 24, aspect: '16:9' })).toEqual({
      width: 1280,
      height: 720,
      fps: 24,
      frameCount: 168,
      durationS: 7,
      endTime: 7,
      aspect: '16:9',
      bitrate: 8_000_000,
    });
    expect(planLayoutExport({ duration: 8, fps: 30, aspect: '9:16' })).toMatchObject({ frameCount: 240, width: 720, height: 1280 });
    // A length that is not a whole number of frames goes to the nearest frame, and the clip says its own length.
    const odd = planLayoutExport({ duration: 2.53, fps: 24, aspect: '16:9' });
    expect(odd.frameCount).toBe(61);
    expect(odd.durationS).toBeCloseTo(61 / 24, 9);
    // The shot's own last moment, which the last still shows.
    expect(odd.endTime).toBe(2.53);
    // The shortest shot is still a frame.
    expect(planLayoutExport({ duration: 0.01, fps: 24, aspect: '16:9' }).frameCount).toBe(1);
  });

  it('times each frame from the start: the encoder is handed seconds', () => {
    const plan = planLayoutExport({ duration: 7, fps: 24, aspect: '16:9' });
    expect(layoutFrameTime(plan, 0)).toBe(0);
    expect(layoutFrameTime(plan, 24)).toBe(1);
    expect(layoutFrameTime(plan, plan.frameCount - 1)).toBeCloseTo(7 - 1 / 24, 9);
    // No two frames share a time, and they only rise.
    const times = Array.from({ length: plan.frameCount }, (_, index) => layoutFrameTime(plan, index));
    expect(times.every((time, index) => index === 0 || time > times[index - 1])).toBe(true);
  });
});

describe('what does not fit the model', () => {
  it('finds nothing wrong with a shot the model can run as it is', () => {
    expect(layoutClipProblems({ duration: 7, fps: 24, aspect: '16:9' }, limits())).toEqual([]);
    expect(layoutClipProblems({ duration: 7.02, fps: 24, aspect: '9:16' }, limits())).toEqual([]);
  });

  it('offers the nearest run length for a shot between two, or past either end', () => {
    expect(layoutClipProblems({ duration: 7.5, fps: 24, aspect: '16:9' }, limits())).toEqual([
      { kind: 'length', why: 'notARunLength', shotSeconds: 7.5, setTo: 7 },
    ]);
    expect(layoutClipProblems({ duration: 2, fps: 24, aspect: '16:9' }, limits())).toEqual([
      { kind: 'length', why: 'notARunLength', shotSeconds: 2, setTo: 4 },
    ]);
    expect(layoutClipProblems({ duration: 6, fps: 24, aspect: '16:9' }, limits({ runLengths: [5, 10] }))).toEqual([
      { kind: 'length', why: 'notARunLength', shotSeconds: 6, setTo: 5 },
    ]);
  });

  it('keeps the offer inside the longest and shortest clip the model takes', () => {
    // Runs go to 15 s, but a reference clip may be 10 s at most: the offer is 10, and says why.
    expect(layoutClipProblems({ duration: 14, fps: 24, aspect: '16:9' }, limits({ maxClipSeconds: 10 }))).toEqual([
      { kind: 'length', why: 'clipTooLong', shotSeconds: 14, setTo: 10 },
    ]);
    expect(layoutClipProblems({ duration: 4, fps: 24, aspect: '16:9' }, limits({ minClipSeconds: 6 }))).toEqual([
      { kind: 'length', why: 'clipTooShort', shotSeconds: 4, setTo: 6 },
    ]);
    // With no run length we can read, the clip's own bounds still hold.
    expect(layoutClipProblems({ duration: 40, fps: 24, aspect: '16:9' }, limits({ runLengths: [], maxClipSeconds: 30 }))).toEqual([
      { kind: 'length', why: 'clipTooLong', shotSeconds: 40, setTo: 30 },
    ]);
  });

  it('allows no frame past the longest or the shortest clip the model takes: the run measures it, and refuses', () => {
    expect(layoutClipProblems({ duration: 15.04, fps: 24, aspect: '16:9' }, limits())).toEqual([
      { kind: 'length', why: 'clipTooLong', shotSeconds: 15.04, setTo: 15 },
    ]);
    expect(layoutClipProblems({ duration: 1.96, fps: 24, aspect: '16:9' }, limits({ runLengths: [2, 3, 4], minClipSeconds: 2 }))).toEqual([
      { kind: 'length', why: 'clipTooShort', shotSeconds: 1.96, setTo: 2 },
    ]);
    // 15.02 s is 360 frames, a clip of 15 s. And inside the two, a frame over a run's length still reads as that length.
    expect(layoutClipProblems({ duration: 15.02, fps: 24, aspect: '16:9' }, limits())).toEqual([]);
    expect(layoutClipProblems({ duration: 14.04, fps: 24, aspect: '16:9' }, limits())).toEqual([]);
  });

  it('offers a shape the model has, of the same way up where it can', () => {
    expect(layoutClipProblems({ duration: 7, fps: 24, aspect: '2.39:1' }, limits())).toEqual([{ kind: 'shape', shotAspect: '2.39:1', setTo: '16:9' }]);
    expect(layoutClipProblems({ duration: 7, fps: 24, aspect: '9:16' }, limits({ aspects: ['16:9', '1:1'] }))).toEqual([
      { kind: 'shape', shotAspect: '9:16', setTo: '1:1' },
    ]);
    expect(layoutClipProblems({ duration: 7, fps: 24, aspect: '16:9' }, limits({ aspects: ['3:2'] }))).toEqual([
      { kind: 'shape', shotAspect: '16:9', setTo: null },
    ]);
    // "auto" follows what the model is given.
    expect(modelOffersAspect({ aspects: ['auto'] }, '2.39:1')).toBe(true);
    expect(layoutClipProblems({ duration: 7, fps: 24, aspect: '2.39:1' }, limits({ aspects: ['auto'] }))).toEqual([]);
  });

  it("judges the clip's own length, which is the shot's to the nearest frame", () => {
    const fiveOrTen = limits({ runLengths: [5, 10] });
    // 5.06 s is 121 frames, a clip of 5.04 s: the model is handed a five-second clip.
    expect(planLayoutExport({ duration: 5.06, fps: 24, aspect: '16:9' }).durationS).toBeCloseTo(121 / 24, 9);
    expect(layoutClipProblems({ duration: 5.06, fps: 24, aspect: '16:9' }, fiveOrTen)).toEqual([]);
    expect(layoutClipProblems({ duration: 4.94, fps: 24, aspect: '16:9' }, fiveOrTen)).toEqual([]);
    // 5.07 s is 122 frames, 5.08 s: past what reads as five seconds. What is said is the shot's length.
    expect(layoutClipProblems({ duration: 5.07, fps: 24, aspect: '16:9' }, fiveOrTen)).toEqual([
      { kind: 'length', why: 'notARunLength', shotSeconds: 5.07, setTo: 5 },
    ]);
    // The same for the longest clip a model takes.
    expect(layoutClipProblems({ duration: 10.07, fps: 24, aspect: '16:9' }, limits({ runLengths: [], maxClipSeconds: 10 }))).toEqual([
      { kind: 'length', why: 'clipTooLong', shotSeconds: 10.07, setTo: 10 },
    ]);
  });

  it('lists a wrong length and a wrong shape together', () => {
    expect(layoutClipProblems({ duration: 20, fps: 24, aspect: '2.39:1' }, limits()).map((problem) => problem.kind)).toEqual(['length', 'shape']);
  });
});
