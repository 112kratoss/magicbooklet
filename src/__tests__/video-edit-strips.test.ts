import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { VideoEditSource } from '@/lib/video-edit-doc';
import type { EditSources } from '@/lib/video-edit-sources';
import { createEditStrips } from '@/lib/video-edit-strips';

import { creationId } from './video-edit-test-support';

const clip: VideoEditSource = { kind: 'creation', id: creationId(1) };

/** The strips of one clip this long, with a note of every part of its sound that is read. */
function stripsOf(seconds: number, loud = 0.5) {
  const read: Array<[number, number]> = [];
  const seen: Array<[number, number, number]> = [];
  const sources = { get: () => ({ state: 'ready', file: new Blob(['x']), url: 'blob:x', width: 320, height: 180, seconds, poster: null, name: null }) } as unknown as EditSources;
  const media = async () => ({
    fileSoundPeaks: async (_file: Blob, from: number, to: number, count: number) => {
      read.push([from, to]);
      return new Array<number>(count).fill(loud);
    },
    clipStrip: async (_file: Blob, from: number, to: number, count: number) => {
      seen.push([from, to, count]);
      return { width: count * 156, height: 88 };
    },
  }) as unknown as typeof import('@/lib/video-edit-media');
  return { strips: createEditStrips(sources, media), read, seen };
}

describe('the pictures of a clip, taken for its strip', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('are of the whole of one as long as a model makes, taken once however it is trimmed', async () => {
    const { strips, seen } = stripsOf(10);
    expect(strips.pictures(clip, 2, 3)).toBeNull();
    await vi.runAllTimersAsync();
    const strip = strips.pictures(clip, 2, 3);
    expect(strip).toMatchObject({ from: 0, seconds: 10, count: 16, pictureWidth: 156 });
    expect(strips.pictures(clip, 0, 10)).toBe(strip);
    await vi.runAllTimersAsync();
    expect(seen).toEqual([[0, 10, 16]]);
  });

  it('are of the part of a long one that is used, and the last ones stand until those of another part are there', async () => {
    const { strips, seen } = stripsOf(3_600);
    strips.pictures(clip, 1_000, 1_008);
    await vi.runAllTimersAsync();
    const strip = strips.pictures(clip, 1_000, 1_008);
    // Thirty seconds of an hour, not forty-eight pictures of all of it.
    expect(strip).toMatchObject({ from: 990, seconds: 30, count: 48 });
    expect(strips.pictures(clip, 2_000, 2_050)).toBe(strip);
    await vi.runAllTimersAsync();
    expect(strips.pictures(clip, 2_000, 2_050)).toMatchObject({ from: 1_980, seconds: 90 });
    // The very end of it, and a part that reaches past where a thirty begins.
    strips.pictures(clip, 3_599, 3_600);
    await vi.runAllTimersAsync();
    expect(seen.map(([from, to]) => [from, to])).toEqual([[990, 1_020], [1_980, 2_070], [3_570, 3_600]]);
  });
});

describe('the sound of a clip, read for its strip', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it('is read once, whole, for a clip as long as a model makes', async () => {
    const { strips, read } = stripsOf(5.04);
    const heard = vi.fn();
    strips.subscribe(heard);
    expect(strips.peaks(clip, 1, 3)).toBeNull();
    await vi.runAllTimersAsync();
    expect(heard).toHaveBeenCalled();
    const peaks = strips.peaks(clip, 1, 3);
    expect(peaks).toMatchObject({ from: 0, seconds: 5.04 });
    expect(peaks?.values).toHaveLength(403);
    // Trimmed another way it is the same sound: nothing is read, and nothing drawn from it is drawn anew.
    expect(strips.peaks(clip, 0, 5.04)).toBe(peaks);
    await vi.runAllTimersAsync();
    expect(read).toEqual([[0, 5.04]]);
  });

  it('is read only where it is used in a file of two hours', async () => {
    const { strips, read } = stripsOf(7_200);
    strips.peaks(clip, 3_610, 3_615);
    await vi.runAllTimersAsync();
    expect(read).toEqual([[3_600, 3_660]]);
    expect(strips.peaks(clip, 3_610, 3_615)).toMatchObject({ from: 3_600, seconds: 60 });
    strips.peaks(clip, 7_199, 7_200);
    await vi.runAllTimersAsync();
    expect(read[1]).toEqual([7_140, 7_200]);
  });

  it('shows what is read of it while the rest is on its way', async () => {
    const { strips, read } = stripsOf(130);
    strips.peaks(clip, 0, 50);
    await vi.runAllTimersAsync();
    // Drawn out past its first minute: that minute stays.
    const part = strips.peaks(clip, 0, 90);
    expect(part?.values.length).toBe(9_600);
    expect([part?.values[0], part?.values[9_599]]).toEqual([0.5, 0]);
    await vi.runAllTimersAsync();
    expect(strips.peaks(clip, 0, 90)?.values[9_599]).toBe(0.5);
    expect(read).toEqual([[0, 60], [60, 120]]);
    strips.peaks(clip, 100, 130);
    await vi.runAllTimersAsync();
    expect(read[2]).toEqual([120, 130]);
  });

  it('has nothing to say of a clip that is not there', () => {
    const sources = { get: () => ({ state: 'filming', file: null, seconds: 0 }) } as unknown as EditSources;
    expect(createEditStrips(sources, vi.fn()).peaks(clip, 0, 5)).toBeNull();
  });
});
