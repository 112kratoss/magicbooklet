import { describe, expect, it } from 'vitest';

import { VIDEO_EDIT_ASPECTS, type VideoEditAspect } from '@/lib/video-edit-doc';
import { EDIT_EXPORT_RATES, EDIT_EXPORT_SIDES, editFileNameOf, planEditExport } from '@/lib/video-edit-export-plan';
import { createPeakReader, createSoundReader, evenVolumes, gainToWeb, limitSound, loudnessOf, playSound, playSoundGently, softenEnds, stretchSound, twoChannels, wavOf } from '@/lib/video-edit-sound';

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
/** The peaks of a whole sound, given in parts as a file gives them. */
const soundPeaks = (channels: Float32Array[], count: number, each = 1_024) => {
  const length = channels[0]?.length ?? 0;
  const reader = createPeakReader(0, length, count);
  for (let at = 0; at < length; at += each) reader.take(at, channels.map((channel) => channel.subarray(at, at + each)));
  return reader.finish();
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

  it.each([0.15, 0.25, 0.5, 0.75])('is heard where it is seen at %s times: a blow does not come before its picture', (speed) => {
    // Blows a hundredth of a second long in a quiet hiss, half a second apart.
    let seed = 7;
    const hiss = () => (((seed = (seed * 16_807) % 2_147_483_647) / 2_147_483_647) - 0.5) * 0.02;
    const sound = Float32Array.from({ length: RATE * 4 }, hiss);
    const blows = [0.5, 1, 1.5, 2, 2.5, 3, 3.5];
    for (const at of blows) for (let index = 0; index < 480; index++) sound[at * RATE + index] += 0.8 * Math.exp(-index / 90) * Math.sin(index * 0.35);
    const [slow] = stretchSound([sound], speed, RATE);
    const off = blows.map((at) => {
      const place = Math.round((at / speed) * RATE);
      const around = Math.round((0.24 / speed) * RATE);
      let [sum, all] = [0, 0];
      for (let index = place - around; index < place + around; index++) {
        const power = slow[index] ** 2 > 0.001 ? slow[index] ** 2 : 0;
        sum += power * (index - place);
        all += power;
      }
      return sum / all / RATE;
    });
    expect(Math.abs(off.reduce((sum, one) => sum + one, 0) / off.length)).toBeLessThan(0.03);
  });

  it('is left alone at its own speed, and holds up on almost nothing', () => {
    const sound = tone(300, 0.5);
    expect(stretchSound([sound], 1, RATE)[0]).toEqual(sound);
    expect(stretchSound([new Float32Array(10)], 2, RATE)[0]).toHaveLength(5);
    expect(stretchSound([new Float32Array(0)], 2, RATE)[0]).toHaveLength(0);
  });
});

describe('a piece at another speed', () => {
  it('begins as the sound does, and does not come up out of nothing: another piece may end in it', () => {
    const steady = new Float32Array(RATE).fill(0.5);
    const [slow] = stretchSound([steady], 0.5, RATE);
    expect(slow[0]).toBeCloseTo(0.5);
    expect(Math.min(...slow.subarray(0, 4_800))).toBeGreaterThan(0.49);
    expect(slow[Math.round(slow.length * 0.9)]).toBeCloseTo(0.5);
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
    expect(rests).toBeGreaterThan(1);
  });
});

/** How far a tone stands over everything in a sound that is not that tone, in decibels: what is left once the tone that fits best is taken out. */
const overNoise = (sound: Float32Array, hertz: number, rate = RATE) => {
  const [from, to] = [Math.round(sound.length * 0.05), Math.round(sound.length * 0.95)];
  const turn = (2 * Math.PI * hertz) / rate;
  let [ss, cc, sc, xs, xc] = [0, 0, 0, 0, 0];
  for (let index = from; index < to; index++) {
    const [sine, cosine] = [Math.sin(turn * index), Math.cos(turn * index)];
    ss += sine * sine;
    cc += cosine * cosine;
    sc += sine * cosine;
    xs += sound[index] * sine;
    xc += sound[index] * cosine;
  }
  const across = ss * cc - sc * sc;
  const [a, b] = [(xs * cc - xc * sc) / across, (xc * ss - xs * sc) / across];
  let [there, rest] = [0, 0];
  for (let index = from; index < to; index++) {
    const fits = a * Math.sin(turn * index) + b * Math.cos(turn * index);
    there += fits * fits;
    rest += (sound[index] - fits) ** 2;
  }
  return 10 * Math.log10(there / rest);
};
/** A sound read at another rate, given in the parts a file is decoded in. */
const readAt = (channels: Float32Array[], play: { from: number; pace: number; length: number }, each = 1_152) => {
  const reader = createSoundReader({ channels: channels.length, ...play });
  for (let at = 0; at < channels[0].length; at += each) reader.take(at, channels.map((side) => side.subarray(at, at + each)));
  return reader.finish();
};

describe('a sound read at another rate than its own', () => {
  const toneAt = (hertz: number, rate: number, seconds: number, level = 0.5) => Float32Array.from({ length: Math.round(rate * seconds) }, (_, index) => level * Math.sin((2 * Math.PI * hertz * index) / rate));

  it.each([100, 1_000, 3_000, 8_000, 15_000])('has no roughness over a tone of %i that most music and voices, at 44,100 samples a second, would show', (hertz) => {
    const [out] = readAt([toneAt(hertz, 44_100, 1.5)], { from: 0, pace: 44_100 / RATE, length: RATE * 1.4 });
    expect(overNoise(out, hertz)).toBeGreaterThan(60);
    expect(loudness(out.subarray(4_800, RATE))).toBeCloseTo(0.5 / Math.SQRT2, 2);
  });

  it('does not slip over a long one: a click a minute in is where it was', () => {
    const rate = 44_100;
    const sound = new Float32Array(rate * 61);
    sound[rate * 60] = 1;
    const [out] = readAt([sound], { from: 0, pace: rate / RATE, length: RATE * 60.5 });
    const loudest = out.reduce((best, sample, index) => (Math.abs(sample) > Math.abs(out[best]) ? index : best), 0);
    expect(loudest).toBe(RATE * 60);
  });

  it('is every sample as it is where the rate is the same, from wherever it begins', () => {
    const sound = tone(777, 1);
    const [out] = readAt([sound], { from: 1_000, pace: 1, length: 5_000 }, 333);
    expect(out).toEqual(sound.slice(1_000, 6_000));
    // Past its end, and where a part of it never came, it is silent.
    expect(readAt([sound], { from: RATE - 10, pace: 1, length: 20 })[0].slice(10)).toEqual(new Float32Array(10));
  });

  it('takes out what would be too high to be heard right, and would come back lower', () => {
    const [out] = readAt([toneAt(20_000, 48_000, 0.5)], { from: 0, pace: 48_000 / 8_000, length: 3_900 });
    expect(loudness(out.subarray(200, 3_700))).toBeLessThan(0.001);
  });

  it('is the same however it comes in parts, also of more than one channel', () => {
    const sides = [toneAt(440, 44_100, 0.5), toneAt(660, 44_100, 0.5, 0.2)];
    const play = { from: 0, pace: 44_100 / RATE, length: 22_000 };
    const whole = readAt(sides, play, 100_000);
    expect(readAt(sides, play, 97)).toEqual(whole);
    expect(overNoise(whole[1], 660)).toBeGreaterThan(60);
  });
});

describe('a sound of more than two channels', () => {
  const of = (count: number, at: number) => Array.from({ length: count }, (_, channel) => Float32Array.of(channel === at ? 1 : 0));
  it('keeps what is said, which is in the middle, and puts each side where it belongs', () => {
    const said = (count: number, at: number) => twoChannels(of(count, at)).map(([sample]) => Math.round(sample * 100) / 100);
    expect(said(6, 2)).toEqual([0.71, 0.71]);
    expect([said(6, 0), said(6, 1), said(6, 4), said(6, 5)]).toEqual([[1, 0], [0, 1], [0.71, 0], [0, 0.71]]);
    // The channel of the lowest sounds is left out, as a browser leaves it out.
    expect(said(6, 3)).toEqual([0, 0]);
    expect([said(3, 2), said(8, 7), said(4, 2)]).toEqual([[0.71, 0.71], [0, 0.71], [0.5, 0]]);
  });

  it('is two of the same for one, and as it is for two', () => {
    const [one, two] = [Float32Array.of(0.3), Float32Array.of(0.6)];
    expect(twoChannels([one])).toEqual([one, one]);
    expect(twoChannels([one, two])).toEqual([one, two]);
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
    // The marks that make a letter another one stay with it.
    for (const name of ['हिन्दी फिल्म', 'ガンダム対ザク', 'മലയാളം', 'Éphémère', 'ภาพยนตร์']) expect(editFileNameOf(name)).toBe(`${name.normalize('NFC')}.mp4`);
    const long = editFileNameOf('𝒜'.repeat(90));
    expect(long.isWellFormed()).toBe(true);
    expect([...long]).toHaveLength(64);
  });
});
