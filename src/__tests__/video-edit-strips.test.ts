import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { VideoEditSource } from '@/lib/video-edit-doc';
import type { EditSources } from '@/lib/video-edit-sources';
import { createEditStrips } from '@/lib/video-edit-strips';

import { creationId } from './video-edit-test-support';

const clip: VideoEditSource = { kind: 'creation', id: creationId(1) };

/** The strips of one clip this long, with a note of every part of its sound that is read. */
function stripsOf(seconds: number, loud = 0.5) {
  const read: Array<[number, number]> = [];
  const sources = { get: () => ({ state: 'ready', file: new Blob(['x']), url: 'blob:x', width: 320, height: 180, seconds, poster: null, name: null }) } as unknown as EditSources;
  const media = async () => ({
    fileSoundPeaks: async (_file: Blob, from: number, to: number, count: number) => {
      read.push([from, to]);
      return new Array<number>(count).fill(loud);
    },
  }) as unknown as typeof import('@/lib/video-edit-media');
  return { strips: createEditStrips(sources, media), read };
}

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
