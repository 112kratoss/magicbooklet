import { describe, expect, it } from 'vitest';

import { VIDEO_EDIT_PLAIN_LOOK, type VideoEditLook } from '@/lib/video-edit-doc';
import { lookNumbers } from '@/lib/video-edit-frame';
import { lookBetween, toneOf } from '@/lib/video-edit-match';

/** A small picture with light and dark and some colour in it. */
const scene = (): number[] => Array.from({ length: 400 }, (_, index) => {
  const light = 0.15 + 0.6 * ((index % 20) / 19);
  const lean = 0.12 * Math.sin(index);
  return [light + lean, light, light - lean, 1].map((value) => value * 255);
}).flat();

/** What the colour of a shot comes to, by the numbers it is drawn with. */
const drawn = (data: number[], look: Partial<VideoEditLook>): number[] => {
  const { gain, contrast, colour, red, blue } = lookNumbers({ ...VIDEO_EDIT_PLAIN_LOOK, ...look });
  const out: number[] = [];
  for (let at = 0; at < data.length; at += 4) {
    const rgb = [data[at] * red, data[at + 1], data[at + 2] * blue].map((value) => ((value / 255) * gain - 0.5) * contrast + 0.5);
    const grey = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
    out.push(...rgb.map((value) => Math.min(255, Math.max(0, (grey + (value - grey) * colour) * 255))), 255);
  }
  return out;
};

describe('bringing one shot’s colour to another’s', () => {
  it.each([
    ['darker', { light: -30 }],
    ['colder', { warmth: -35 }],
    ['warmer and lighter', { warmth: 30, light: 15 }],
    ['paler', { colour: -40 }],
  ] as Array<[string, Partial<VideoEditLook>]>)('takes a shot most of the way to one that is %s', (_, look) => {
    const [shot, other] = [toneOf(scene()), toneOf(drawn(scene(), look))];
    const after = toneOf(drawn(scene(), lookBetween(shot, other)!));
    for (const key of ['light', 'warm', 'colour'] as const) {
      const [before, now] = [Math.abs(shot[key] - other[key]), Math.abs(after[key] - other[key])];
      if (before > 0.02) expect(now, key).toBeLessThan(before * 0.45);
      else expect(now, key).toBeLessThan(0.06);
    }
  });

  it('changes nothing between two that are alike, and says nothing of one that is black', () => {
    const tone = toneOf(scene());
    expect(lookBetween(tone, tone)).toEqual({ light: 0, contrast: 0, colour: 0, warmth: 0 });
    expect(lookBetween(tone, toneOf([0, 0, 0, 255]))).toBeNull();
  });

  it('is a nudge, never all the way to an end', () => {
    const look = lookBetween({ light: 0.05, spread: 0.01, colour: 0.01, warm: 0.4 }, { light: 0.9, spread: 0.4, colour: 0.9, warm: 3 })!;
    for (const value of Object.values(look)) expect(Math.abs(value)).toBeLessThanOrEqual(80);
  });
});
