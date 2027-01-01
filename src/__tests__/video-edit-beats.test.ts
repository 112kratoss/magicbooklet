import { describe, expect, it } from 'vitest';

import { findBeats } from '@/lib/video-edit-beats';
import { findCuts, type SmallPicture } from '@/lib/video-edit-cuts';

const RATE = 8_000;

/** The same numbers every run. */
function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/** Drums at a pace: a low stroke on each beat, a high one between, a held chord under them, and some noise. */
function drums(beatsAMinute: number, seconds: number, { late = 0, noise = 0.02 } = {}): Float32Array {
  const roll = dice(beatsAMinute);
  const out = new Float32Array(RATE * seconds);
  const gap = 60 / beatsAMinute;
  const strike = (at: number, hertz: number, level: number, over: number) => {
    for (let index = 0; index < RATE * over * 5; index++) {
      const place = Math.round(at * RATE) + index;
      if (place >= 0 && place < out.length) out[place] += Math.sin((2 * Math.PI * hertz * index) / RATE) * level * Math.exp(-index / RATE / over);
    }
  };
  for (let beat = 0; late + beat * gap < seconds; beat++) {
    strike(late + beat * gap, 70, 0.7, 0.07);
    if (beat % 2 === 1) strike(late + beat * gap, 900, 0.35, 0.04);
    strike(late + (beat + 0.5) * gap, 3_000, 0.12, 0.02);
  }
  for (let index = 0; index < out.length; index++) {
    if (index / RATE >= late) out[index] += 0.08 * Math.sin((2 * Math.PI * 220 * index) / RATE) + 0.06 * Math.sin((2 * Math.PI * 277 * index) / RATE);
    out[index] += (roll() * 2 - 1) * noise;
  }
  return out;
}

describe('the beats of a piece of music', () => {
  // The quickest is heard at half its pace, on every second stroke, as people tap to it.
  it.each([[78, 78], [92, 92], [100, 100], [120, 120], [128, 128], [140, 140], [174, 87]])('are found at %i a minute', (pace, heard) => {
    const beats = findBeats(drums(pace, 24), RATE);
    const gap = 60 / heard;
    const stroke = 60 / pace;
    const off = beats.map((beat) => Math.abs(beat - Math.round(beat / stroke) * stroke));
    expect(beats.length).toBeGreaterThan((24 / gap) * 0.9);
    expect(beats.length).toBeLessThan((24 / gap) * 1.1);
    expect(off.filter((far) => far > 0.03).length / off.length).toBeLessThan(0.05);
  });

  it('are where the music is, not before it begins', () => {
    const beats = findBeats(drums(120, 20, { late: 3.2 }), RATE);
    expect(beats[0]).toBeGreaterThan(2.9);
    expect(Math.abs(((beats[4] - 3.2) / 0.5) % 1 - Math.round(((beats[4] - 3.2) / 0.5) % 1))).toBeLessThan(0.08);
  });

  it('are none in silence, and none in what is too short', () => {
    expect(findBeats(new Float32Array(RATE * 10), RATE)).toEqual([]);
    expect(findBeats(drums(120, 1), RATE)).toEqual([]);
  });
});

describe('the cuts a clip was made with', () => {
  const [WIDE, HIGH] = [16, 9];
  /** A picture of bars that move a little each time, in one of a few colours. */
  const picture = (index: number, scene: number, quick = 1): SmallPicture => {
    const data = new Uint8Array(WIDE * HIGH * 3);
    for (let y = 0; y < HIGH; y++) for (let x = 0; x < WIDE; x++) {
      const light = 90 + 60 * Math.sin((x + index * 0.15 * quick) / (2 + scene)) + 20 * Math.cos(y + scene);
      const at = (y * WIDE + x) * 3;
      data[at] = light * (scene % 2 ? 1 : 0.4);
      data[at + 1] = light * 0.7;
      data[at + 2] = light * (scene % 3 ? 0.3 : 1.2);
    }
    return { at: index / 24, data };
  };
  const white = (index: number): SmallPicture => ({ at: index / 24, data: new Uint8Array(WIDE * HIGH * 3).fill(255) });

  it('are found to the picture', () => {
    const pictures = Array.from({ length: 96 }, (_, index) => picture(index, index < 10 ? 0 : index < 50 ? 1 : 2));
    expect(findCuts(pictures)).toEqual([10 / 24, 50 / 24]);
  });

  it('are none in a shot that only moves, however quickly, nor in one flash', () => {
    expect(findCuts(Array.from({ length: 60 }, (_, index) => picture(index, 1, 6)))).toEqual([]);
    expect(findCuts(Array.from({ length: 60 }, (_, index) => (index === 30 || index === 31 ? white(index) : picture(index, 1))))).toEqual([]);
    expect(findCuts([])).toEqual([]);
  });

  it('are found where a flash covers one', () => {
    const pictures = Array.from({ length: 60 }, (_, index) => (index === 30 ? white(index) : picture(index, index < 30 ? 1 : 2)));
    expect(findCuts(pictures).length).toBeGreaterThan(0);
  });

  it('are not found inside the black and white frames an anime draws for a hit', () => {
    // Four frames, each drawn anew, and the same shot after them.
    const ink = (index: number): SmallPicture => {
      const { data } = picture(index, 3 + index, 0);
      return { at: index / 24, data: Uint8Array.from(data, (_, at) => (data[at - (at % 3)] > 110 ? 255 : 0)) };
    };
    const hit = Array.from({ length: 60 }, (_, index) => (index >= 30 && index < 34 ? ink(index) : picture(index, 1)));
    expect(findCuts(hit)).toEqual([]);
    // A board of them that stands for longer is a shot of its own, and nothing in it is a cut.
    const board = Array.from({ length: 80 }, (_, index) => (index >= 30 && index < 42 ? ink(index) : picture(index, index < 30 ? 1 : 2)));
    expect(findCuts(board)).toEqual([30 / 24, 42 / 24]);
  });

  it('leave no shot that is over before it is seen', () => {
    const pictures = Array.from({ length: 60 }, (_, index) => picture(index, index < 30 ? 1 : index < 36 ? index : 2));
    const cuts = findCuts(pictures);
    expect(cuts.length).toBeGreaterThan(0);
    cuts.slice(1).forEach((at, index) => expect(at - cuts[index]).toBeGreaterThanOrEqual(0.25 - 1e-9));
  });
});
