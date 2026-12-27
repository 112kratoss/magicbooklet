import { describe, expect, it } from 'vitest';

import { VIDEO_EDIT_ASPECTS, type VideoEditAspect } from '@/lib/video-edit-doc';
import { EDIT_EXPORT_RATES, EDIT_EXPORT_SIDES, editFileNameOf, planEditExport } from '@/lib/video-edit-export-plan';
import { evenVolumes, gainToWeb, limitSound, loudnessOf, playSound, playSoundGently, softenEnds, soundPeaks, stretchSound, wavOf } from '@/lib/video-edit-sound';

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

describe('sound at another pitch', () => {
  it.each([-12, -5, -2, 3, 7, 12])('is as long as it was and %i half tones away', (pitch) => {
    const sound = tone(330, 2);
    const [out] = playSound([sound], { length: sound.length, place: (at) => at, pitch }, RATE);
    expect(out).toHaveLength(sound.length);
    expect(pitchOf(out) / (330 * 2 ** (pitch / 12))).toBeGreaterThan(0.97);
    expect(pitchOf(out) / (330 * 2 ** (pitch / 12))).toBeLessThan(1.03);
    expect(loudness(out)).toBeGreaterThan(loudness(sound) * 0.85);
  });

  it('takes both a pitch and a pace, and a pace that changes on the way', async () => {
    const sound = tone(330, 2);
    const both = { length: RATE * 4, place: (at: number) => at / 2, pitch: -4 };
    const [slow] = playSound([sound], both, RATE);
    expect(slow).toHaveLength(RATE * 4);
    expect(pitchOf(slow) / (330 * 2 ** (-4 / 12))).toBeCloseTo(1, 1);
    // A burst at one second of the sound is heard where the pace brings it.
    const burst = new Float32Array(RATE * 2);
    burst.set(tone(800, 0.05), RATE);
    const [bent] = playSound([burst], { length: RATE * 2, place: (at) => (at < RATE ? at / 2 : at * 1.5 - RATE) }, RATE);
    const loudest = soundPeaks([bent], 40).reduce((best, peak, index, peaks) => (peak > peaks[best] ? index : best), 0);
    expect(loudest / 20).toBeCloseTo(4 / 3, 1);
    let rests = 0;
    expect(await playSoundGently([sound], both, RATE, async () => { rests += 1; })).toEqual([slow]);
    expect(rests).toBeGreaterThan(2);
  });
});

describe('how loud a sound is', () => {
  it('is measured as the sites that play it measure it', () => {
    const level = 10 ** (-20 / 20);
    const sine = tone(997, 3, level);
    expect(loudnessOf([sine, sine])).toBeCloseTo(-20, 0);
    expect(loudnessOf([tone(997, 3, level / 2), tone(997, 3, level / 2)])).toBeCloseTo(-26, 0);
    // The quiet half is not counted; silence is no loudness at all.
    expect(loudnessOf([Float32Array.from([...sine, ...tone(997, 3, 0.0005)]), Float32Array.from([...sine, ...tone(997, 3, 0.0005)])])).toBeCloseTo(-20.2, 0);
    expect(loudnessOf([new Float32Array(RATE)])).toBe(Number.NEGATIVE_INFINITY);
    expect(Number.isFinite(loudnessOf([tone(997, 0.1)]))).toBe(true);
  });

  it('is brought to what sites bring it to, and near silence is let be', () => {
    expect(gainToWeb(-20)).toBeCloseTo(10 ** (6 / 20));
    expect(gainToWeb(-8)).toBeLessThan(1);
    expect(gainToWeb(-60)).toBe(1);
    expect(gainToWeb(Number.NEGATIVE_INFINITY)).toBe(1);
  });

  it('is made the same for many, without lifting what is silent', () => {
    const volumes = evenVolumes(new Map([['a', -20], ['b', -26], ['c', -14], ['d', Number.NEGATIVE_INFINITY]]), 4);
    expect([...volumes.keys()]).toEqual(['a', 'b', 'c']);
    expect(volumes.get('a')).toBeCloseTo(1);
    expect(volumes.get('b')).toBeCloseTo(2, 1);
    expect(volumes.get('c')).toBeCloseTo(0.5, 1);
    expect(evenVolumes(new Map(), 4).size).toBe(0);
  });
});

describe('a piece cut out of a sound', () => {
  it('begins and ends in nothing, but where another piece goes on with it', () => {
    const piece = new Float32Array(RATE).fill(0.5);
    const joined = piece.slice();
    softenEnds([piece], RATE);
    expect([piece[0], piece[RATE - 1], piece[200]]).toEqual([0, 0, 0.5]);
    softenEnds([joined], RATE, { start: false, end: true });
    expect([joined[0], joined[RATE - 1]]).toEqual([0.5, 0]);
  });

  it('is a file a browser plays', () => {
    const file = new DataView(wavOf([Float32Array.of(0, 1), Float32Array.of(-1, 0.5)], RATE));
    const words = (at: number, count: number) => String.fromCharCode(...Array.from({ length: count }, (_, index) => file.getUint8(at + index)));
    expect([words(0, 4), words(8, 8), words(36, 4)]).toEqual(['RIFF', 'WAVEfmt ', 'data']);
    expect([file.getUint16(22, true), file.getUint32(24, true), file.getUint32(40, true), file.byteLength]).toEqual([2, RATE, 8, 52]);
    expect([0, 2, 4, 6].map((at) => file.getInt16(44 + at, true))).toEqual([0, -32_767, 32_767, 16_383]);
  });
});

describe('a mix that is too loud', () => {
  it('comes down where it is loud and nowhere else', () => {
    const quiet = tone(200, 1, 0.4);
    const sound = Float32Array.from([...quiet, ...tone(200, 0.2, 1.8), ...quiet]);
    const before = sound.slice();
    limitSound([sound], RATE);
    // Packing the file lifts a peak by about a decibel, so the mix leaves it that room.
    expect(Math.max(...sound.map(Math.abs))).toBeLessThanOrEqual(10 ** (-1 / 20));
    expect(sound.slice(0, Math.round(RATE * 0.9))).toEqual(before.slice(0, Math.round(RATE * 0.9)));
    expect(loudness(sound.slice(RATE, Math.round(RATE * 1.2)))).toBeGreaterThan(0.55);
  });

  it('is not touched when it fits', () => {
    const sound = tone(200, 0.5, 0.8);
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
    expect(planEditExport('21:9', 1, { side: 480, fps: 24 })).toMatchObject({ width: 1120, height: 480 });
    for (const aspect of Object.keys(VIDEO_EDIT_ASPECTS) as VideoEditAspect[]) for (const side of EDIT_EXPORT_SIDES) for (const fps of EDIT_EXPORT_RATES) {
      const plan = planEditExport(aspect, 180, { side, fps });
      expect([plan.width % 2, plan.height % 2]).toEqual([0, 0]);
      expect(plan.bytes, `${aspect} ${side} ${fps}`).toBeLessThan(250_000_000);
    }
  });

  it('is named after the edit, in letters any computer takes', () => {
    expect(editFileNameOf('King of Anime: Part 3?')).toBe('King of Anime Part 3.mp4');
    expect(editFileNameOf('../../..')).toBe('edit.mp4');
    expect(editFileNameOf('King of Anime: Part 3?', 'srt')).toBe('King of Anime Part 3.srt');
    expect(editFileNameOf('王の目覚め')).toBe('王の目覚め.mp4');
  });
});
