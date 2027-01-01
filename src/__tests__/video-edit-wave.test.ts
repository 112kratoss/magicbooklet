import { describe, expect, it } from 'vitest';

import { setShot } from '@/lib/video-edit-ops';
import { layOutRow, planVideoEdit, shotVolumeAt, SEAM_WIDTH } from '@/lib/video-edit-time';
import { isHeard, waveBars, waveHeight } from '@/lib/video-edit-wave';

import { editOf } from './video-edit-test-support';

const whole = () => 1;
/** `count` bars over the source from one moment to another. */
const between = (from: number, to: number, count: number) => (edge: number) => from + (edge / count) * (to - from);

describe('a sound drawn along its strip', () => {
  // Ten seconds, ten parts a second: silent but for one blow at 7.3 s.
  const blow = { values: Array.from({ length: 100 }, (_, index) => (index === 73 ? 0.9 : 0)), from: 0, seconds: 10 };

  it('keeps a single blow however far away it is drawn', () => {
    const far = waveBars(blow, 5, between(0, 10, 5), whole);
    expect(far.map((tall) => tall > 0)).toEqual([false, false, false, true, false]);
    expect(far[3]).toBe(waveHeight(0.9));
    expect(waveBars(blow, 100, between(0, 10, 100), whole).filter((tall) => tall > 0)).toHaveLength(1);
  });

  it('draws the part of the clip that is used, from its own start', () => {
    expect(waveBars(blow, 4, between(7, 9, 4), whole).map((tall) => tall > 0)).toEqual([true, false, false, false]);
    expect(waveBars(blow, 50, between(0, 7, 50), whole).some((tall) => tall > 0)).toBe(false);
    // Only a stretch of a long file was read: its moments are still the file's.
    expect(waveBars({ ...blow, from: 3_600 }, 4, between(3_607, 3_609, 4), whole).map((tall) => tall > 0)).toEqual([true, false, false, false]);
  });

  it('has every bar at the closest, though the sound was measured in larger parts', () => {
    expect(waveBars({ values: [0.5, 0.5], from: 0, seconds: 1 }, 12, between(0, 1, 12), whole)).toEqual(new Array(12).fill(waveHeight(0.5)));
  });

  it('stands on nothing past the end of a file that is shorter than was said', () => {
    expect(waveBars({ values: [1, 1], from: 0, seconds: 1 }, 4, between(0, 2, 4), whole)).toEqual([1, 1, 0, 0]);
    expect(waveBars({ values: [], from: 0, seconds: 1 }, 2, between(0, 1, 2), whole)).toEqual([0, 0]);
    expect(waveBars(blow, 0, between(0, 10, 0), whole)).toEqual([]);
  });

  it('draws what is heard: the volume and the fades of the shot', () => {
    const doc = editOf(10);
    const quieter = setShot(doc, doc.shots[0].id, { volume: 0.5, fadeIn: 4 });
    if (!quieter.ok) throw new Error(quieter.why);
    const plan = planVideoEdit(quieter.doc);
    const [placed] = plan.shots;
    const bars = waveBars({ values: new Array(100).fill(0.8), from: 0, seconds: 10 }, 10, between(0, 10, 10), (edge) => shotVolumeAt(plan, placed, edge));
    expect(bars[0]).toBeLessThan(bars[1]);
    expect(bars[1]).toBeLessThan(bars[3]);
    for (const bar of bars.slice(4)) expect(bar).toBeCloseTo(waveHeight(0.4), 5);
  });

  it('stands each blow of the music where the playhead is when it is heard, past the room between two shots', () => {
    // Music from the film's start over two shots of five seconds: its blow comes in the second.
    const plan = planVideoEdit(editOf(5, 5));
    const row = layOutRow(plan, 30);
    const step = 3;
    const bars = waveBars(blow, Math.floor(row.width / step), (edge) => row.timeAt(edge * step), whole);
    const places = bars.flatMap((tall, index) => (tall > 0 ? [index * step] : []));
    expect(places).toHaveLength(1);
    expect(Math.abs(places[0] - row.xAt(7.35))).toBeLessThanOrEqual(step);
    // No time goes by between the two, so nothing of the music is there.
    const loud = waveBars({ values: new Array(100).fill(0.8), from: 0, seconds: 10 }, Math.floor(row.width / step), (edge) => row.timeAt(edge * step), whole);
    const inRoom = loud.filter((_, index) => index * step > row.tiles[0].width && (index + 1) * step < row.tiles[1].x);
    expect(inRoom.length).toBeGreaterThan(SEAM_WIDTH / step - 3);
    expect(inRoom.every((tall) => tall === 0)).toBe(true);
  });

  it('shows a quiet voice beside a loud blow, and never past the strip', () => {
    expect(waveHeight(0.1)).toBeGreaterThan(0.2);
    expect(waveHeight(0.1)).toBeLessThan(waveHeight(0.5));
    expect(waveHeight(2)).toBe(1);
    expect(waveHeight(-1)).toBe(0);
  });

  it('knows a clip without sound, and one whose track is empty', () => {
    expect(isHeard({ values: [], from: 0, seconds: 5 })).toBe(false);
    expect(isHeard({ values: new Array(50).fill(0.0001), from: 0, seconds: 5 })).toBe(false);
    expect(isHeard({ values: [0, 0, 0.02], from: 0, seconds: 5 })).toBe(true);
  });
});
