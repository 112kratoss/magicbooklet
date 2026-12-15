import { afterEach, describe, expect, it, vi } from 'vitest';

const encode = vi.hoisted(() => vi.fn());
const encodeTeaser = vi.hoisted(() => vi.fn());
const PROBE_DEFAULTS = {
  durationSeconds: 2,
  videoCodec: 'h264' as string | null,
  pixelFormat: 'yuv420p' as string | null,
  audioCodec: 'aac' as string | null,
  width: 640 as number | null,
  height: 360 as number | null,
  frameRate: 30 as number | null,
};
const probe = vi.hoisted(() => ({
  durationSeconds: 2,
  videoCodec: 'h264' as string | null,
  pixelFormat: 'yuv420p' as string | null,
  audioCodec: 'aac' as string | null,
  width: 640 as number | null,
  height: 360 as number | null,
  frameRate: 30 as number | null,
}));
vi.mock('@/lib/video-rendition', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/video-rendition')>(),
  withVideoInputFile: async (_body: Blob, work: (path: string, bytes: number, lease: number) => unknown) => work('/tmp/fixture.mp4', 1024, 99),
  probeVideoFile: async () => ({
    width: probe.width,
    height: probe.height,
    durationSeconds: probe.durationSeconds,
    videoCodec: probe.videoCodec,
    pixelFormat: probe.pixelFormat,
    audioCodec: probe.audioCodec,
    frameRate: probe.frameRate,
  }),
  createVideoRenditionFromFile: encode,
  createVideoTeaserFromFile: encodeTeaser,
}));

import { createPostMediaRendition, sourcePlaysEverywhere } from '@/lib/post-media-rendition';
import { VideoRenditionSkipped } from '@/lib/video-rendition';

const renditionOf = () => createPostMediaRendition({
  body: new Blob(['clip'], { type: 'video/mp4' }),
  contentType: 'video/mp4',
  storagePath: 'posts/post-1/0/clip.mp4',
  supabase: {} as never,
});

describe('createPostMediaRendition skips', () => {
  it('hands a not-smaller skip on with the size the encoder wrote', async () => {
    // The source plays in the rendition's place, and the rendition sweep
    // records this size so the card is laid out upright.
    encode.mockRejectedValueOnce(new VideoRenditionSkipped(
      'not-smaller',
      'Rendition exceeded its useful output size.',
      { width: 360, height: 640 },
    ));

    await expect(renditionOf()).resolves.toEqual({ status: 'skipped', reason: 'not-smaller', width: 360, height: 640 });
  });

  it('hands on no size when nothing was encoded', async () => {
    encode.mockRejectedValueOnce(new VideoRenditionSkipped('too-large', 'Source bytes are outside the rendition budget.'));

    await expect(renditionOf()).resolves.toEqual({ status: 'skipped', reason: 'too-large', width: null, height: null });
  });
});

// A not-smaller skip leaves the source to play in the rendition's place, and
// a skip is decided on bytes alone. Only a source every player decodes may be
// left so; any other keeps its H.264 MP4 copy whatever its size.
describe('createPostMediaRendition keeps a copy for a source not every player decodes', () => {
  afterEach(() => { Object.assign(probe, PROBE_DEFAULTS); });

  const renditionFor = (
    contentType: string,
    codec: string | null,
    pixelFormat: string | null,
    extra: Partial<typeof PROBE_DEFAULTS> = {},
  ) => {
    Object.assign(probe, { durationSeconds: 95, videoCodec: codec, pixelFormat, ...extra });
    encode.mockRejectedValueOnce(new VideoRenditionSkipped('not-smaller', 'Not smaller.'));
    return createPostMediaRendition({
      body: new Blob(['clip'], { type: contentType }),
      contentType,
      storagePath: 'posts/post-1/0/clip',
      supabase: {} as never,
      existingTeaserPath: 'posts/post-1/0/clip.teaser.abc.mp4',
    });
  };

  it.each([
    ['an iPhone HEVC .mov', 'video/quicktime', 'hevc', 'yuv420p10le'],
    ['an H.264 .mov', 'video/quicktime', 'h264', 'yuv420p'],
    ['a VP9 .webm', 'video/webm', 'vp9', 'yuv420p'],
    ['an HEVC .mp4', 'video/mp4', 'hevc', 'yuv420p'],
    ['a 10-bit H.264 .mp4', 'video/mp4', 'h264', 'yuv420p10le'],
    ['an .mp4 whose stream could not be read', 'video/mp4', null, null, {}],
    // Review of #1095: the sound and the size matter too.
    ['an H.264 .mp4 with AC-3 sound', 'video/mp4', 'h264', 'yuv420p', { audioCodec: 'ac3' }],
    // H.264 level 5.2: phones that take 4K at 30 fps refuse it at 60.
    ['a 4K60 H.264 .mp4', 'video/mp4', 'h264', 'yuv420p', { width: 3840, height: 2160, frameRate: 60 }],
    ['a 4K H.264 .mp4 of unknown frame rate', 'video/mp4', 'h264', 'yuv420p', { width: 3840, height: 2160, frameRate: null }],
    ['an 8K H.264 .mp4', 'video/mp4', 'h264', 'yuv420p', { width: 7680, height: 4320, frameRate: 30 }],
    ['an H.264 .mp4 of unknown size', 'video/mp4', 'h264', 'yuv420p', { width: null, height: null }],
    ['an H.264 .mp4 with MP3 sound', 'video/mp4', 'h264', 'yuv420p', { audioCodec: 'mp3' }],
  ] as Array<[string, string, string | null, string | null, Partial<typeof PROBE_DEFAULTS>?]>)('asks the encoder to keep its copy of %s', async (_name, contentType, codec, pixelFormat, extra) => {
    encode.mockClear();
    await renditionFor(contentType, codec, pixelFormat, extra);
    expect(encode).toHaveBeenCalledWith('/tmp/fixture.mp4', 1024, expect.objectContaining({
      keepWhenNotSmaller: true,
      durationSeconds: 95,
    }));
  });

  it.each([
    ['an H.264 .mp4', 'video/mp4', 'h264', 'yuv420p'],
    ['a full-range H.264 .mp4', 'video/mp4', 'h264', 'yuvj420p', {}],
    ['a silent portrait 1080p H.264 .mp4', 'video/mp4', 'h264', 'yuv420p', { audioCodec: null, width: 1080, height: 1920 }],
    ['a 1080p60 H.264 .mp4', 'video/mp4', 'h264', 'yuv420p', { width: 1920, height: 1080, frameRate: 60 }],
    // Re-check of #1095: a lean 4K screen recording played whole before keep mode.
    ['a 4K30 H.264 .mp4', 'video/mp4', 'h264', 'yuv420p', { width: 3840, height: 2160, frameRate: 29.97 }],
  ] as Array<[string, string, string | null, string | null, Partial<typeof PROBE_DEFAULTS>?]>)('lets %s be skipped, its source playing in the copy’s place', async (_name, contentType, codec, pixelFormat, extra) => {
    encode.mockClear();
    await expect(renditionFor(contentType, codec, pixelFormat, extra)).resolves.toMatchObject({
      status: 'skipped',
      reason: 'not-smaller',
    });
    expect(encode).toHaveBeenCalledWith('/tmp/fixture.mp4', 1024, expect.objectContaining({
      keepWhenNotSmaller: false,
    }));
  });

  it('reads every player-safe source as one', () => {
    const safe = { videoCodec: 'h264', pixelFormat: 'yuv420p', audioCodec: 'aac', width: 1920, height: 1080, frameRate: 30 };
    expect(sourcePlaysEverywhere(safe, 'Video/MP4; codecs="avc1"')).toBe(true);
    expect(sourcePlaysEverywhere(safe, null)).toBe(false);
    expect(sourcePlaysEverywhere({ ...safe, pixelFormat: 'yuv422p' }, 'video/mp4')).toBe(false);
    expect(sourcePlaysEverywhere({ ...safe, audioCodec: 'opus' }, 'video/mp4')).toBe(false);
    // H.264 level 5.1's macroblock rate: 4K at 30 and 1440p at 60 fit it; DCI
    // 4K at 30 and 4K at 60 need level 5.2, and 1080p at 240 is past it too.
    expect(sourcePlaysEverywhere({ ...safe, width: 3840, height: 2160 }, 'video/mp4')).toBe(true);
    expect(sourcePlaysEverywhere({ ...safe, width: 2560, height: 1440, frameRate: 60 }, 'video/mp4')).toBe(true);
    expect(sourcePlaysEverywhere({ ...safe, width: 4096, height: 2160 }, 'video/mp4')).toBe(false);
    expect(sourcePlaysEverywhere({ ...safe, width: 3840, height: 2160, frameRate: 60 }, 'video/mp4')).toBe(false);
    expect(sourcePlaysEverywhere({ ...safe, width: 1920, height: 1080, frameRate: 240 }, 'video/mp4')).toBe(false);
  });
});

describe('createPostMediaRendition uploads', () => {
  const longClip = (upload: (path: string) => Promise<{ error: unknown }>, reported: string[]) => createPostMediaRendition({
    body: new Blob(['clip'], { type: 'video/mp4' }),
    contentType: 'video/mp4',
    storagePath: 'showcase/gen-1/clip.mp4',
    supabase: { storage: { from: () => ({ upload }) } } as never,
    existingTeaserPath: null,
    onTeaserOutcome: () => undefined,
    onUploaded: (path) => { reported.push(path); },
  });

  it('tells the caller the teaser and the rendition it writes, the teaser first', async () => {
    probe.durationSeconds = 95;
    encodeTeaser.mockResolvedValueOnce({ buffer: Buffer.from('teaser bytes'), bytes: 12 });
    encode.mockResolvedValueOnce({ buffer: Buffer.from('rendition bytes'), bytes: 15, width: 360, height: 640, durationSeconds: 95 });
    const upload = vi.fn(async (path: string) => ({ error: null, path }));
    const reported: string[] = [];
    try {
      await expect(longClip(upload, reported)).resolves.toMatchObject({ status: 'ready' });
    } finally {
      probe.durationSeconds = 2;
    }

    expect(reported).toEqual([upload.mock.calls[0]?.[0], upload.mock.calls[1]?.[0]]);
    expect(reported[0]).toMatch(/^showcase\/gen-1\/clip\.teaser\.[a-f0-9]+\.mp4$/);
    expect(reported[1]).toMatch(/^showcase\/gen-1\/clip\.feed\.[a-f0-9]+\.mp4$/);
  });

  it('tells the caller of a write whose answer was an error, which may still have landed', async () => {
    encode.mockResolvedValueOnce({ buffer: Buffer.from('rendition bytes'), bytes: 15, width: 360, height: 640, durationSeconds: 2 });
    const reported: string[] = [];

    await expect(longClip(async () => ({ error: new Error('upstream connect error') }), reported)).rejects.toThrow('upstream connect error');

    expect(reported).toEqual([expect.stringMatching(/^showcase\/gen-1\/clip\.feed\.[a-f0-9]+\.mp4$/)]);
  });
});
