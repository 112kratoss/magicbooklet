import { crc32 } from 'node:zlib';

import { describe, expect, it, vi } from 'vitest';

import decodeImage from '@/lib/image-decoder';
import {
  MODERATION_IMAGE_COPY_MAX_EDGE,
  MODERATION_IMAGE_COPY_MAX_PIXELS,
  isImageSequence,
  moderationCopySize,
  moderationImageCopy,
} from '@/lib/moderation-image-copy';

const HOST = 'storage.example.test';
const URL_ON_STORAGE = `https://${HOST}/object/sign/generated_images/u/picture.png?token=t`;
const lookup = async () => [{ address: '8.8.8.8', family: 4 }];

function serving(bytes: Buffer | string, contentType = 'image/png') {
  return vi.fn<typeof fetch>(async () => new Response(
    typeof bytes === 'string' ? bytes : new Uint8Array(bytes),
    { status: 200, headers: { 'content-type': contentType } },
  ));
}

function copiesOf(
  fetcher: typeof fetch,
  { url = URL_ON_STORAGE, deadline = AbortSignal.timeout(10_000), lookupImpl = lookup } = {},
) {
  return moderationImageCopy(url, deadline, { fetcher, lookup: lookupImpl, allowedHosts: [HOST] });
}

function decoded(dataUrl: string): Buffer {
  expect(dataUrl).toMatch(/^data:image\/jpeg;base64,/);
  return Buffer.from(dataUrl.slice('data:image/jpeg;base64,'.length), 'base64');
}

/** Gradients; with `channels` 4, the right half is fully transparent over a bright red square. */
async function png(width: number, height: number, { channels = 3, compressed = false }: { channels?: 3 | 4; compressed?: boolean } = {}): Promise<Buffer> {
  const pixels = Buffer.alloc(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * channels;
      const hidden = channels === 4 && x >= width / 2;
      pixels[offset] = hidden ? 255 : Math.floor((x * 255) / width);
      pixels[offset + 1] = hidden ? 0 : Math.floor((y * 255) / height);
      pixels[offset + 2] = hidden ? 0 : (x * y) % 251;
      if (channels === 4) pixels[offset + 3] = hidden ? 0 : 255;
    }
  }
  return decodeImage(pixels, { raw: { width, height, channels } }).png({ compressionLevel: compressed ? 9 : 0 }).toBuffer();
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

describe('small copies of a picture for the moderation check', () => {
  // The 2026-12-12 refusals were 2K PNGs of 7.5 to 9.7 MB, which OpenAI could not download by URL.
  it('makes one JPEG of about a megapixel of a big PNG on our storage, a sliver of its size', async () => {
    const source = await png(2500, 2000);
    expect(source.length).toBeGreaterThan(9 * 1024 * 1024);
    const fetcher = serving(source);

    const copies = await copiesOf(fetcher);

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(copies).toHaveLength(1);
    const copy = decoded(copies![0]);
    expect(copy.length).toBeLessThan(1024 * 1024);
    await expect(decodeImage(copy).metadata()).resolves.toMatchObject({ format: 'jpeg', width: 1145, height: 916 });
  });

  it('keeps a tall strip as tall as OpenAI would read it, not a sliver', async () => {
    expect(moderationCopySize(1080, 9600)).toEqual({ width: 230, height: MODERATION_IMAGE_COPY_MAX_EDGE });
    expect(moderationCopySize(2048, 2048)).toEqual({ width: 1024, height: 1024 });
    expect(moderationCopySize(300, 200)).toEqual({ width: 300, height: 200 });

    const copies = await copiesOf(serving(await png(540, 4800, { compressed: true })));
    const metadata = await decodeImage(decoded(copies![0])).metadata();
    expect(metadata).toMatchObject({ width: 230, height: 2048 });
    expect(metadata.width! * metadata.height!).toBeLessThanOrEqual(MODERATION_IMAGE_COPY_MAX_PIXELS);
  });

  it('never enlarges a small picture', async () => {
    const copies = await copiesOf(serving(await png(300, 200)));
    await expect(decodeImage(decoded(copies![0])).metadata()).resolves.toMatchObject({ width: 300, height: 200 });
  });

  it('turns a picture upright by its EXIF orientation', async () => {
    const turned = await decodeImage(await png(640, 480)).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const copies = await copiesOf(serving(turned, 'image/jpeg'));
    await expect(decodeImage(decoded(copies![0])).metadata()).resolves.toMatchObject({ width: 480, height: 640 });
  });

  it('copies a transparent picture twice: on white, and with what the transparency hid', async () => {
    const copies = await copiesOf(serving(await png(200, 100, { channels: 4 })));
    expect(copies).toHaveLength(2);
    const pixelAt = async (dataUrl: string) => {
      const { data, info } = await decodeImage(decoded(dataUrl)).raw().toBuffer({ resolveWithObject: true });
      const offset = (50 * info.width + 150) * info.channels;
      return [...data.subarray(offset, offset + 3)];
    };
    expect((await pixelAt(copies![0])).every((value) => value > 245)).toBe(true);
    const [red, green, blue] = await pixelAt(copies![1]);
    expect(red).toBeGreaterThan(230);
    expect(green).toBeLessThan(25);
    expect(blue).toBeLessThan(25);
  });

  it('copies a picture with an alpha channel but no transparent pixel once', async () => {
    const pixels = Buffer.alloc(80 * 60 * 4, 255);
    const opaque = await decodeImage(pixels, { raw: { width: 80, height: 60, channels: 4 } }).png().toBuffer();
    await expect(copiesOf(serving(opaque))).resolves.toHaveLength(1);
  });

  it('makes none for a host off the allowlist, and fetches nothing', async () => {
    const fetcher = serving(await png(100, 100));
    await expect(copiesOf(fetcher, { url: 'https://elsewhere.example/picture.png' })).resolves.toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('makes none for an animated GIF, whose later frames a still would not show', async () => {
    const frames = 3;
    // Frames that differ: the encoder folds identical ones into one.
    const pixels = Buffer.alloc(60 * 40 * frames * 4, 200);
    for (let index = 0; index < pixels.length; index += 4) pixels[index] = Math.floor(index / (60 * 40 * 4)) * 80;
    const gif = await decodeImage(pixels, { raw: { width: 60, height: 40 * frames, channels: 4, pageHeight: 40 } })
      .gif({ delay: [100, 100, 100], loop: 0 })
      .toBuffer();
    await expect(copiesOf(serving(gif, 'image/gif'))).resolves.toBeNull();
  });

  it('makes none for an animated PNG, which sharp reads as its still', async () => {
    const still = await png(60, 40);
    const ihdrEnd = 8 + 12 + still.readUInt32BE(8);
    const actl = chunk('acTL', Buffer.from([0, 0, 0, 2, 0, 0, 0, 0]));
    const apng = Buffer.concat([still.subarray(0, ihdrEnd), actl, still.subarray(ihdrEnd)]);
    await expect(decodeImage(apng).metadata()).resolves.toMatchObject({ format: 'png' });
    await expect(copiesOf(serving(apng))).resolves.toBeNull();
  });

  it('knows a HEIF or AVIF sequence by its brands', () => {
    const ftyp = (brands: string[]) => {
      const box = Buffer.alloc(16 + 4 * brands.length);
      box.writeUInt32BE(box.length);
      box.write('ftyp', 4, 'latin1');
      box.write(brands[0], 8, 'latin1');
      brands.forEach((brand, index) => box.write(brand, 16 + 4 * index, 'latin1'));
      return box;
    };
    expect(isImageSequence(ftyp(['avis', 'avif', 'msf1']))).toBe(true);
    expect(isImageSequence(ftyp(['avif', 'mif1', 'avis']))).toBe(true);
    expect(isImageSequence(ftyp(['heic', 'mif1']))).toBe(false);
  });

  it('makes none when the file is missing, is not a picture, or the deadline passes', async () => {
    await expect(copiesOf(vi.fn<typeof fetch>(async () => new Response('gone', { status: 404 })))).resolves.toBeNull();

    const svg = '\u0089PNG\r\n\u001a\n<svg xmlns="http://www.w3.org/2000/svg"><rect width="9" height="9"/></svg>';
    await expect(copiesOf(serving(svg))).resolves.toBeNull();

    const hangingFetch = vi.fn<typeof fetch>((_input, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
    }));
    await expect(copiesOf(hangingFetch, { deadline: AbortSignal.timeout(20) })).resolves.toBeNull();

    // A name lookup that never answers is cut off too, though no signal reaches it.
    const hangingLookup = () => new Promise<never>(() => undefined);
    await expect(copiesOf(serving(await png(10, 10)), { deadline: AbortSignal.timeout(20), lookupImpl: hangingLookup })).resolves.toBeNull();

    const fetcher = serving(await png(10, 10));
    await expect(copiesOf(fetcher, { deadline: AbortSignal.abort() })).resolves.toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
