// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import { FILM_FRAMES_PER_SECOND, readFilmFrames, splitJpegs } from '@/lib/film-frames';
import { getFfmpegPath } from '@/lib/video-poster';

const jpeg = (...inside: number[]) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...inside, 0xff, 0xd9]);

afterEach(() => vi.unstubAllGlobals());

describe('the stills of a finished film', () => {
  it('come apart one by one, and one that was cut off is none', () => {
    const [one, two] = [jpeg(1, 0xff, 0x00, 0xd9, 2), jpeg(3)];
    expect(splitJpegs(Buffer.concat([one, two, Buffer.from([0xff, 0xd8, 0xff, 9])]))).toEqual([one, two]);
    expect(splitJpegs(Buffer.alloc(0))).toEqual([]);
  });

  it('are read out of a real clip at a steady beat, each with its second', async () => {
    const folder = mkdtempSync(path.join(tmpdir(), 'film-frames-'));
    try {
      const clip = path.join(folder, 'clip.mp4');
      execFileSync(getFfmpegPath(), ['-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=2', '-pix_fmt', 'yuv420p', clip]);
      const bytes = readFileSync(clip);
      vi.stubGlobal('fetch', async () => new Response(new Uint8Array(bytes)));
      const stills = await readFilmFrames('https://x.test/clip.mp4', 20_000);
      expect(stills.length).toBeGreaterThanOrEqual(2 * FILM_FRAMES_PER_SECOND);
      expect(stills.length).toBeLessThanOrEqual(2 * FILM_FRAMES_PER_SECOND + 1);
      expect(stills.slice(0, 4).map(({ at }) => at)).toEqual([0, 1, 2, 3].map((index) => index / FILM_FRAMES_PER_SECOND));
      for (const { url } of stills) expect(url).toMatch(/^data:image\/jpeg;base64,\/9j\//);
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it('are not read of a film that cannot be fetched, or that is no film', async () => {
    vi.stubGlobal('fetch', async () => new Response('gone', { status: 404 }));
    await expect(readFilmFrames('https://x.test/clip.mp4', 5_000)).rejects.toThrow('The film could not be read (404).');
    vi.stubGlobal('fetch', async () => new Response('no clip at all'));
    await expect(readFilmFrames('https://x.test/clip.mp4', 5_000)).rejects.toThrow(/stills could not be read/);
  });
});
