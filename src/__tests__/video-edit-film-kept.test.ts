import { describe, expect, it, vi } from 'vitest';

import type { RemixSourceBundle } from '@/lib/remix-source';
import { createFilmKeptReads, FILM_KEPT_GOOD_MS, FILM_KEPT_ROW_READS, FILM_KEPT_WAIT_MS } from '@/lib/video-edit-film-kept';

const bundle = (id: string): RemixSourceBundle => ({
  generation: { id, title: '', prompt: '', category: 'video', model: 'happywan' }, result: null, workflowSettings: {}, restoreIssues: [],
  inputs: { video: { referenceMode: 'elements', startFrame: null, endFrame: null, elements: [{ id: 'el', displayName: 'Hero', handle: '@hero', url: `https://media.example.supabase.co/${id}.png` }] } },
});
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('how the clips of an edit were filmed', () => {
  it('is read once, whoever wants it, and told as it comes', async () => {
    const read = vi.fn(async (id: string) => bundle(id));
    const kept = createFilmKeptReads(read, Date.now, []);
    const told = vi.fn();
    kept.subscribe(told);
    expect(kept.get('a')).toBeUndefined();
    kept.want('a', 'row');
    kept.want('a', 'form');
    expect(kept.get('a')).toEqual({ state: 'reading' });
    await settle();
    expect(kept.get('a')).toMatchObject({ state: 'known', kept: { model: 'happywan' } });
    kept.want('a', 'form');
    expect(read).toHaveBeenCalledTimes(1);
    expect(told).toHaveBeenCalledTimes(2);
  });

  it('leaves the site’s reads to the forms: the rows stop at their share of ten minutes', async () => {
    let now = 0;
    const read = vi.fn(async (id: string) => bundle(id));
    const kept = createFilmKeptReads(read, () => now, []);
    for (let n = 0; n < FILM_KEPT_ROW_READS + 5; n += 1) kept.want(`row-${n}`, 'row');
    expect(read).toHaveBeenCalledTimes(FILM_KEPT_ROW_READS);
    kept.want('form', 'form');
    expect(read).toHaveBeenCalledTimes(FILM_KEPT_ROW_READS + 1);
    now += 10 * 60_000;
    kept.want('later', 'row');
    expect(read).toHaveBeenCalledTimes(FILM_KEPT_ROW_READS + 2);
  });

  it('reads anew for a form whose links are old, and goes on with what it had meanwhile and where that fails', async () => {
    let now = 0;
    const read = vi.fn(async (id: string) => bundle(id));
    const kept = createFilmKeptReads(read, () => now, []);
    kept.want('a', 'form');
    await settle();
    kept.want('a', 'form');
    expect(read).toHaveBeenCalledTimes(1);
    now += FILM_KEPT_GOOD_MS;
    read.mockRejectedValueOnce(new Error('offline'));
    kept.want('a', 'form');
    expect(kept.get('a')).toMatchObject({ state: 'known' });
    await settle();
    expect(read).toHaveBeenCalledTimes(2);
    expect(kept.get('a')).toMatchObject({ state: 'known', at: 0 });
  });

  it('looks again for a picture that had no link, and not for ever at one that never answers', async () => {
    vi.useFakeTimers();
    try {
      const gone = bundle('a');
      gone.inputs.video!.elements[0].url = null;
      const read = vi.fn(async (id: string) => bundle(id)).mockResolvedValueOnce(gone);
      const kept = createFilmKeptReads(read, () => 0, []);
      kept.want('a', 'form');
      await vi.advanceTimersByTimeAsync(0);
      expect(kept.get('a')).toMatchObject({ kept: { lost: 1, references: [] } });
      kept.want('a', 'form');
      await vi.advanceTimersByTimeAsync(0);
      expect(kept.get('a')).toMatchObject({ kept: { lost: 0 } });
      read.mockReturnValueOnce(new Promise(() => {}));
      kept.want('b', 'form');
      await vi.advanceTimersByTimeAsync(FILM_KEPT_WAIT_MS - 1);
      expect(kept.get('b')).toEqual({ state: 'reading' });
      await vi.advanceTimersByTimeAsync(1);
      expect(kept.get('b')).toEqual({ state: 'unknown' });
      // A form that opens after that asks again.
      kept.want('b', 'form');
      await vi.advanceTimersByTimeAsync(0);
      expect(kept.get('b')).toMatchObject({ state: 'known' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('says that it could not be read, and asks again for a form alone', async () => {
    const read = vi.fn(async (id: string) => bundle(id)).mockRejectedValueOnce(new Error('offline'));
    const kept = createFilmKeptReads(read, Date.now, []);
    kept.want('a', 'row');
    await settle();
    expect(kept.get('a')).toEqual({ state: 'unknown' });
    kept.want('a', 'row');
    expect(read).toHaveBeenCalledTimes(1);
    kept.want('a', 'form');
    await settle();
    expect(kept.get('a')).toMatchObject({ state: 'known' });
  });
});
