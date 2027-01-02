// @vitest-environment node
import { randomBytes } from 'node:crypto';

import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/backend-logger', () => ({ logBackendWarning: vi.fn() }));

import { measurePicture, pictureSizeProblem } from '@/lib/picture-size';

const LIMITS = { leastSide: 240, mostSide: 8000, mostRatio: 8 };
const problem = (width: number, height: number) => pictureSizeProblem('Page 2', { width, height }, LIMITS);

describe('a picture the film model would turn down for its size', () => {
  it('is named, with what to do about it', () => {
    expect(problem(800, 12_000)).toBe('Page 2 is too long to film. Cut it into pictures that are at most 8 times as tall as they are wide.');
    expect(problem(6_000, 600)).toBe('Page 2 is too long to film. Cut it into pictures that are at most 8 times as wide as they are tall.');
    expect(problem(200, 900)).toContain('at least 240 pixels, and it is 200 by 900');
    expect(problem(4_000, 9_000)).toContain('more than 8000 pixels, and it is 4000 by 9000');
  });

  it('is none of a page as people send them, up to the very edge', () => {
    for (const [width, height] of [[1_200, 1_800], [240, 1_920], [1_000, 8_000], [8_000, 8_000]]) expect(problem(width, height)).toBeNull();
  });
});

describe('measuring a stored picture', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks for its head, and for the whole of it only where that does not say', async () => {
    const noise = randomBytes(1_600 * 1_200 * 3);
    for (const format of ['jpeg', 'png', 'webp'] as const) {
      const whole = await sharp(noise, { raw: { width: 1_200, height: 1_600, channels: 3 } }).toFormat(format, { quality: 100 }).toBuffer();
      const fetched = vi.fn(async (_url: string, init: { headers: { Range?: string } }) => {
        const last = /bytes=0-(\d+)/.exec(init.headers.Range ?? '')?.[1];
        return new Response(new Uint8Array(last ? whole.subarray(0, Number(last) + 1) : whole), { status: last ? 206 : 200 });
      });
      vi.stubGlobal('fetch', fetched);
      expect(whole.length, format).toBeGreaterThan(512 * 1024);
      expect(await measurePicture('https://x.test/page'), format).toEqual({ width: 1_200, height: 1_600 });
      expect(fetched, format).toHaveBeenCalledTimes(format === 'webp' ? 2 : 1);
    }
  });

  it('holds nothing against one that cannot be read', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('gone', { status: 404 })));
    expect(await measurePicture('https://x.test/page')).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('not a picture')));
    expect(await measurePicture('https://x.test/page')).toBeNull();
  });
});
