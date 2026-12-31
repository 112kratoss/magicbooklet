import { describe, expect, it, vi } from 'vitest';

import type { RemixSourceBundle } from '@/lib/remix-source';
import { createFilmKeptReads, FILM_KEPT_GOOD_MS, FILM_KEPT_ROW_READS } from '@/lib/video-edit-film-kept';

const bundle = (id: string): RemixSourceBundle => ({
  generation: { id, title: '', prompt: '', category: 'video', model: 'happywan' }, result: null, workflowSettings: {}, restoreIssues: [],
  inputs: { video: { referenceMode: 'elements', startFrame: null, endFrame: null, elements: [{ id: 'el', displayName: 'Hero', handle: '@hero', url: `https://media.example.supabase.co/${id}.png` }] } },
});
const settle = () => new Promise((resolve) => { setTimeout(resolve, 0); });

describe('how the clips of an edit were filmed', () => {
  it('is read once, whoever wants it, and told as it comes', async () => {
    const read = vi.fn(async (id: string) => bundle(id));
    const kept = createFilmKeptReads(read);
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
    const kept = createFilmKeptReads(read, () => now);
    for (let n = 0; n < FILM_KEPT_ROW_READS + 5; n += 1) kept.want(`row-${n}`, 'row');
    expect(read).toHaveBeenCalledTimes(FILM_KEPT_ROW_READS);
    kept.want('form', 'form');
    expect(read).toHaveBeenCalledTimes(FILM_KEPT_ROW_READS + 1);
    now += 10 * 60_000;
    kept.want('later', 'row');
    expect(read).toHaveBeenCalledTimes(FILM_KEPT_ROW_READS + 2);
  });

  it('reads anew before a run whose links are old, and goes on with what it had where that fails', async () => {
    let now = 0;
    const read = vi.fn(async (id: string) => bundle(id));
    const kept = createFilmKeptReads(read, () => now);
    expect((await kept.fresh('a'))?.references).toHaveLength(1);
    await kept.fresh('a');
    expect(read).toHaveBeenCalledTimes(1);
    now += FILM_KEPT_GOOD_MS;
    read.mockRejectedValueOnce(new Error('offline'));
    expect((await kept.fresh('a'))?.references).toHaveLength(1);
    expect(kept.get('a')).toMatchObject({ state: 'known' });
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('says that it could not be read, and asks again for a form alone', async () => {
    const read = vi.fn(async (id: string) => bundle(id)).mockRejectedValueOnce(new Error('offline'));
    const kept = createFilmKeptReads(read);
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
