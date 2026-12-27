import { describe, expect, it } from 'vitest';

import { EDIT_EXPORT_RATES, EDIT_EXPORT_SIDES, editFileNameOf, planEditExport } from '@/lib/video-edit-export-plan';
import { limitSound, soundPeaks, stretchSound } from '@/lib/video-edit-sound';

const RATE = 48_000;
const tone = (hertz: number, seconds: number, level = 0.5) => Float32Array.from({ length: Math.round(RATE * seconds) }, (_, index) => level * Math.sin((2 * Math.PI * hertz * index) / RATE));
/** How often a tone comes up through nothing, a second: its pitch. */
const pitchOf = (sound: Float32Array) => {
  let ups = 0;
  const from = Math.round(sound.length * 0.1);
  const to = Math.round(sound.length * 0.9);
  for (let index = from + 1; index < to; index++) if (sound[index - 1] < 0 && sound[index] >= 0) ups += 1;
  return (ups * RATE) / (to - from);
};
const loudness = (sound: Float32Array) => Math.sqrt(sound.reduce((sum, sample) => sum + sample * sample, 0) / sound.length);

describe('sound at another speed', () => {
  it.each([0.25, 0.5, 0.8, 1.5, 2, 4])('is as long as it should be and no higher or lower at %s times', (speed) => {
    const [left, right] = stretchSound([tone(440, 2), tone(440, 2, 0.25)], speed, RATE);
    expect(left.length).toBe(Math.round((2 * RATE) / speed));
    expect(right.length).toBe(left.length);
    expect(Math.abs(pitchOf(left) - 440)).toBeLessThan(440 * 0.03);
    expect(loudness(left)).toBeGreaterThan(loudness(tone(440, 2)) * 0.85);
    expect(loudness(left)).toBeLessThan(loudness(tone(440, 2)) * 1.1);
    expect(loudness(right) / loudness(left)).toBeCloseTo(0.5, 1);
  });

  it('is left alone at its own speed, and holds up on almost nothing', () => {
    const sound = tone(300, 0.5);
    expect(stretchSound([sound], 1, RATE)[0]).toEqual(sound);
    expect(stretchSound([new Float32Array(10)], 2, RATE)[0]).toHaveLength(5);
    expect(stretchSound([new Float32Array(0)], 2, RATE)[0]).toHaveLength(0);
  });
});

describe('a mix that is too loud', () => {
  it('comes down where it is loud and nowhere else', () => {
    const quiet = tone(200, 1, 0.4);
    const sound = Float32Array.from([...quiet, ...tone(200, 0.2, 1.8), ...quiet]);
    const before = sound.slice();
    limitSound([sound], RATE);
    expect(Math.max(...sound.map(Math.abs))).toBeLessThanOrEqual(1);
    expect(sound.slice(0, Math.round(RATE * 0.9))).toEqual(before.slice(0, Math.round(RATE * 0.9)));
    expect(loudness(sound.slice(RATE, Math.round(RATE * 1.2)))).toBeGreaterThan(0.55);
  });

  it('is not touched when it fits', () => {
    const sound = tone(200, 0.5, 0.9);
    const before = sound.slice();
    limitSound([sound], RATE);
    expect(sound).toEqual(before);
  });
});

describe('the strip of a sound', () => {
  it('is loud where the sound is', () => {
    const peaks = soundPeaks([Float32Array.from([...new Float32Array(RATE), ...tone(200, 1, 0.8)])], 10);
    expect(peaks.slice(0, 5)).toEqual([0, 0, 0, 0, 0]);
    for (const peak of peaks.slice(5)) expect(peak).toBeCloseTo(0.8, 1);
    expect(soundPeaks([], 3)).toEqual([0, 0, 0]);
  });

  it('hears a tone whose waves fall between the samples a quicker look would take', () => {
    // Eight samples a wave: every eighth one of them is nothing.
    for (const peak of soundPeaks([tone(RATE / 8, 1, 0.8)], 10)) expect(peak).toBeCloseTo(0.8, 1);
  });
});

describe('the file a film becomes', () => {
  it('has the shape asked for, in even numbers', () => {
    expect(planEditExport('16:9', 10, { side: 1080, fps: 30 })).toMatchObject({ width: 1920, height: 1080, frames: 300 });
    expect(planEditExport('9:16', 10, { side: 720, fps: 24 })).toMatchObject({ width: 720, height: 1280, frames: 240 });
    expect(planEditExport('4:5', 1, { side: 1080, fps: 30 })).toMatchObject({ width: 1080, height: 1350 });
    for (const aspect of ['16:9', '9:16', '1:1', '4:5'] as const) for (const side of EDIT_EXPORT_SIDES) for (const fps of EDIT_EXPORT_RATES) {
      const plan = planEditExport(aspect, 180, { side, fps });
      expect([plan.width % 2, plan.height % 2]).toEqual([0, 0]);
      expect(plan.bytes, `${aspect} ${side} ${fps}`).toBeLessThan(250_000_000);
    }
  });

  it('is named after the edit, in letters any computer takes', () => {
    expect(editFileNameOf('King of Anime: Part 3?')).toBe('King of Anime Part 3.mp4');
    expect(editFileNameOf('../../..')).toBe('edit.mp4');
    expect(editFileNameOf('王の目覚め')).toBe('王の目覚め.mp4');
  });
});
