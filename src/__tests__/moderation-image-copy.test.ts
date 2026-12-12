import { describe, expect, it, vi } from 'vitest';

import decodeImage from '@/lib/image-decoder';
import { MODERATION_IMAGE_COPY_MAX_EDGE, moderationImageCopy } from '@/lib/moderation-image-copy';

const HOST = 'storage.example.test';
const lookup = async () => [{ address: '8.8.8.8', family: 4 }];

function serving(bytes: Buffer | string, contentType = 'image/png') {
  return vi.fn<typeof fetch>(async () => new Response(
    typeof bytes === 'string' ? bytes : new Uint8Array(bytes),
    { status: 200, headers: { 'content-type': contentType } },
  ));
}

function copyOf(fetcher: ReturnType<typeof serving>, url = `https://${HOST}/object/sign/generated_images/u/picture.png?token=t`, timeoutMs?: number) {
  return moderationImageCopy(url, { fetcher, lookup, allowedHosts: [HOST], timeoutMs });
}

function decodedCopy(dataUrl: string | null) {
  expect(dataUrl).toMatch(/^data:image\/jpeg;base64,/);
  return Buffer.from(dataUrl!.slice('data:image/jpeg;base64,'.length), 'base64');
}

async function uncompressedPng(width: number, height: number, channels: 3 | 4 = 3): Promise<Buffer> {
  const pixels = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * channels;
      pixels[offset] = Math.floor((x * 255) / width);
      pixels[offset + 1] = Math.floor((y * 255) / height);
      pixels[offset + 2] = (x * y) % 251;
      if (channels === 4) pixels[offset + 3] = x < width / 2 ? 255 : 0;
    }
  }
  return decodeImage(pixels, { raw: { width, height, channels } }).png({ compressionLevel: 0 }).toBuffer();
}

describe('a small copy of a picture for the moderation check', () => {
  // The 2026-12-12 refusals were 2K PNGs of 7.5 to 9.7 MB, which OpenAI could not download by URL.
  it('makes a 1024-pixel JPEG of a big PNG on our storage, a sliver of its size', async () => {
    const png = await uncompressedPng(2500, 2000);
    expect(png.length).toBeGreaterThan(9 * 1024 * 1024);
    const fetcher = serving(png);

    const copy = decodedCopy(await copyOf(fetcher));

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(copy.length).toBeLessThan(1024 * 1024);
    await expect(decodeImage(copy).metadata()).resolves.toMatchObject({
      format: 'jpeg',
      width: MODERATION_IMAGE_COPY_MAX_EDGE,
      height: 819,
    });
  });

  it('never enlarges a small picture', async () => {
    const copy = decodedCopy(await copyOf(serving(await uncompressedPng(300, 200))));
    await expect(decodeImage(copy).metadata()).resolves.toMatchObject({ width: 300, height: 200 });
  });

  it('turns a picture upright by its EXIF orientation', async () => {
    const turned = await decodeImage(await uncompressedPng(640, 480)).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const copy = decodedCopy(await copyOf(serving(turned, 'image/jpeg')));
    await expect(decodeImage(copy).metadata()).resolves.toMatchObject({ width: 480, height: 640 });
  });

  it('puts transparency on white', async () => {
    const copy = decodedCopy(await copyOf(serving(await uncompressedPng(200, 100, 4))));
    const { data, info } = await decodeImage(copy).raw().toBuffer({ resolveWithObject: true });
    const offset = (50 * info.width + 190) * info.channels;
    expect([...data.subarray(offset, offset + 3)].every((value) => value > 245)).toBe(true);
  });

  it('makes none for a host off the allowlist, and fetches nothing', async () => {
    const fetcher = serving(await uncompressedPng(100, 100));
    await expect(copyOf(fetcher, 'https://elsewhere.example/picture.png')).resolves.toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('makes none for an animation, whose later frames a still would not show', async () => {
    const frames = 3;
    // Frames that differ: the encoder folds identical ones into one.
    const pixels = Buffer.alloc(60 * 40 * frames * 4, 200);
    for (let index = 0; index < pixels.length; index += 4) pixels[index] = Math.floor(index / (60 * 40 * 4)) * 80;
    const gif = await decodeImage(pixels, { raw: { width: 60, height: 40 * frames, channels: 4, pageHeight: 40 } })
      .gif({ delay: [100, 100, 100], loop: 0 })
      .toBuffer();
    await expect(copyOf(serving(gif, 'image/gif'))).resolves.toBeNull();
  });

  it('makes none when the file is missing, is not a picture, or is too slow', async () => {
    const missing = vi.fn(async () => new Response('gone', { status: 404 }));
    await expect(copyOf(missing)).resolves.toBeNull();

    const svg = '\u0089PNG\r\n\u001a\n<svg xmlns="http://www.w3.org/2000/svg"><rect width="9" height="9"/></svg>';
    await expect(copyOf(serving(svg))).resolves.toBeNull();

    const hanging = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    await expect(copyOf(hanging, undefined, 20)).resolves.toBeNull();
  });
});
