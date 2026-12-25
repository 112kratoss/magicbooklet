// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { createLayoutStudioPictures } from '@/lib/layout-studio-pictures';

const id = (last: number) => `aaaaaaaa-0000-4000-8000-0000000000${String(last).padStart(2, '0')}`;
const creation = (last: number, more: Record<string, unknown> = {}) => ({
  id: id(last), status: 'succeeded', category: 'image', title: null, prompt: `prompt ${last}`, output_url: `https://media.example/${last}.png`, preview_url: `https://media.example/${last}.webp`, ...more,
});
const answer = (generations: unknown[], nextCursor: string | null = null) => new Response(JSON.stringify({ generations, pagination: { nextCursor } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
const clips = (count: number) => Array.from({ length: count }, (_, index) => creation(index, { category: 'video' }));

describe('the creator\'s pictures, for the studio', () => {
  it('are their finished pictures, by the small copy where there is one', async () => {
    const send = vi.fn(async () => answer([
      creation(1, { title: ' June \n in the rain ' }), creation(2, { preview_url: null }), creation(3, { category: 'video' }),
      creation(4, { status: 'processing', output_url: null }), creation(5, { output_url: null }), creation(6, { moderation_removed_at: '2026-12-20' }),
    ]));
    const page = await createLayoutStudioPictures(send).page(null);
    expect(send).toHaveBeenCalledWith('/api/generations?detail=summary&limit=48');
    expect(page).toEqual({
      pictures: [{ id: id(1), name: 'June in the rain', src: 'https://media.example/1.webp' }, { id: id(2), name: 'prompt 2', src: 'https://media.example/2.png' }],
      next: null,
    });
  });

  it('read on through pages of clips, and stop after a few', async () => {
    const send = vi.fn(async (input: string) => answer(clips(48), String(Number(new URL(input, 'https://x.test').searchParams.get('cursor') ?? 0) + 48)));
    expect(await createLayoutStudioPictures(send).page(null)).toEqual({ pictures: [], next: '192' });
    expect(send.mock.calls.map(([input]) => new URL(input, 'https://x.test').searchParams.get('cursor'))).toEqual([null, '48', '96', '144']);
  });

  it('are found by id, asked for once, with null for one the library does not answer or that is no picture', async () => {
    const send = vi.fn(async () => answer([creation(1), creation(3, { category: 'video' })]));
    const pictures = createLayoutStudioPictures(send);
    const found = await pictures.find([id(1), id(3), id(9)]);
    expect(send).toHaveBeenCalledWith(`/api/generations?ids=${[1, 3, 9].map(id).map(encodeURIComponent).join('%2C')}&detail=summary&includeArchived=true`);
    expect([...found]).toEqual([[id(1), { id: id(1), name: 'prompt 1', src: 'https://media.example/1.webp' }], [id(3), null], [id(9), null]]);
    await pictures.find([id(1)]);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('are read again before the hour an address is signed for is over, and then one that was removed is gone', async () => {
    const minute = 60_000;
    let time = 0;
    let library: unknown[] = [creation(1), creation(2)];
    const send = vi.fn(async () => answer(library));
    const pictures = createLayoutStudioPictures(send, () => time);
    await pictures.page(null);
    time = 49 * minute;
    expect((await pictures.find([id(1), id(2)])).get(id(1))!.src).toBe('https://media.example/1.webp');
    expect(send).toHaveBeenCalledTimes(1);
    time = 51 * minute;
    library = [creation(1, { preview_url: 'https://media.example/1.webp?token=new' })];
    const found = await pictures.find([id(1), id(2)]);
    expect(send).toHaveBeenCalledTimes(2);
    expect(found.get(id(1))!.src).toBe('https://media.example/1.webp?token=new');
    expect(found.get(id(2))).toBeNull();
  });

  it('are read again at once where one did not load, but not over and over', async () => {
    let time = 0;
    const send = vi.fn(async () => answer([creation(1)]));
    const pictures = createLayoutStudioPictures(send, () => time);
    await pictures.find([id(1)]);
    // Just read, and it does not load: another read would give the same.
    await pictures.find([id(1)], true);
    expect(send).toHaveBeenCalledTimes(1);
    time = 5 * 60_000;
    await pictures.find([id(1)], true);
    await pictures.find([id(1)], true);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('are not known where the library could not be read: a failure is no answer that they are not there', async () => {
    for (const failed of [() => new Response('<html>', { status: 502 }), () => new Response('{}', { status: 200 })]) {
      const pictures = createLayoutStudioPictures(async () => failed());
      await expect(pictures.find([id(1)])).rejects.toThrow();
      await expect(pictures.page(null)).rejects.toThrow();
    }
  });
});
