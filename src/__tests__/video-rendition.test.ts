import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { getFfmpegPath } from '@/lib/video-poster';
import { POST_VIDEO_MAX_DURATION_SECONDS } from '@/lib/post-video-limits';
import {
  buildRenditionArgs,
  buildRenditionScaleFilter,
  createVideoRenditionFromFile,
  parseEncodedFrameSize,
  parseVideoProbeOutput,
  probeVideoFile,
  RENDITION_MAX_HEIGHT,
  RENDITION_MAX_WIDTH,
  RENDITION_MIN_SAVING_RATIO,
  renditionOutputBudgetBytes,
  TEASER_MIN_SOURCE_SECONDS,
  TEASER_SECONDS,
  VideoRenditionOverBudget,
  VideoRenditionSkipped,
} from '@/lib/video-rendition';
import {
  buildPostMediaRenditionPath,
  buildPostMediaTeaserPath,
  isRenditionEligibleVideo,
} from '@/lib/post-media-rendition';

describe('rendition cancellation', () => {
  it('rejects an expired encode budget before starting filesystem or process work', async () => {
    const reason = new Error('Playback budget expired');
    await expect(createVideoRenditionFromFile('/missing/input.mp4', 1024, {
      signal: AbortSignal.abort(reason),
    })).rejects.toBe(reason);
  });

  it('does not convert an aborted probe into successful unknown metadata', async () => {
    const reason = new Error('Playback budget expired');
    await expect(probeVideoFile('/missing/input.mp4', AbortSignal.abort(reason))).rejects.toBe(reason);
  });
});

describe('rendition ffmpeg arguments', () => {
  const args = buildRenditionArgs('/tmp/in.mp4', '/tmp/out.mp4');
  const argString = args.join(' ');

  it('streams progressively by moving the moov atom to the front', () => {
    // Without faststart the player must download the whole file before the
    // first frame, which defeats the point of a feed rendition.
    expect(argString).toContain('-movflags +faststart');
  });

  it('maps the video stream explicitly and tolerates a missing audio track', () => {
    // Provider output does not reliably place video on stream 0.
    expect(args).toContain('0:v:0');
    expect(args).toContain('0:a:0?');
  });

  it('caps bitrate as well as quality', () => {
    // CRF alone leaves a pathologically over-encoded source huge; the ceiling
    // is what actually bounds the worst case.
    expect(argString).toContain('-crf 30');
    expect(argString).toContain('-maxrate 1400k');
    expect(argString).toContain('-bufsize 2800k');
  });

  it('encodes broadly playable H.264 and keeps loops seekable', () => {
    expect(argString).toContain('-c:v libx264');
    expect(argString).toContain('-profile:v main');
    expect(argString).toContain('-pix_fmt yuv420p');
    expect(argString).toContain('-g 60');
  });

  it('puts the output path last and overwrites without prompting', () => {
    expect(args[0]).toBe('-y');
    expect(args[args.length - 1]).toBe('/tmp/out.mp4');
  });
});

describe('teaser ffmpeg arguments', () => {
  const teaserArgs = buildRenditionArgs('/tmp/in.mp4', '/tmp/teaser.mp4', {
    maxDurationSeconds: TEASER_SECONDS,
    stripAudio: true,
  });
  const teaserArgString = teaserArgs.join(' ');

  it('trims to the teaser length', () => {
    expect(teaserArgString).toContain(`-t ${TEASER_SECONDS}`);
  });

  it('drops the audio stream entirely — the feed always plays muted', () => {
    expect(teaserArgs).toContain('-an');
    expect(teaserArgs).not.toContain('0:a:0?');
    expect(teaserArgString).not.toContain('-c:a');
  });

  it('keeps the encode ladder and faststart of the full rendition', () => {
    expect(teaserArgString).toContain('-c:v libx264');
    expect(teaserArgString).toContain('-maxrate 1400k');
    expect(teaserArgString).toContain('-movflags +faststart');
  });

  it('pins the thresholds the sweep gates teaser work on', () => {
    expect(TEASER_MIN_SOURCE_SECONDS).toBe(30);
    expect(TEASER_SECONDS).toBe(8);
  });
});

describe('rendition scale filter', () => {
  const filter = buildRenditionScaleFilter();

  it('clamps the target to the source so small videos are never upscaled', () => {
    expect(filter).toContain(`min(${RENDITION_MAX_WIDTH},iw)`);
    expect(filter).toContain(`min(${RENDITION_MAX_HEIGHT},ih)`);
  });

  it('preserves aspect ratio and keeps dimensions even for yuv420p', () => {
    expect(filter).toContain('force_original_aspect_ratio=decrease');
    expect(filter).toContain('force_divisible_by=2');
  });
});

describe('probing ffmpeg stderr', () => {
  // Verbatim ffmpeg output for a real showcase clip, audio listed before video.
  const portraitOutput = `
  Duration: 00:00:11.40, start: 0.000000, bitrate: 23741 kb/s
  Stream #0:0[0x1](und): Audio: aac (LC) (mp4a / 0x6134706D), 44100 Hz, stereo, fltp, 128 kb/s (default)
  Stream #0:1[0x2](und): Video: h264 (Main) (avc1 / 0x31637661), yuv420p(progressive), 656x1376, 23604 kb/s, 30 fps, 30 tbr, 15360 tbn (default)
`;

  it('reads duration including fractional seconds', () => {
    expect(parseVideoProbeOutput(portraitOutput).durationSeconds).toBe(11.4);
  });

  it('finds the video stream even when audio is listed first', () => {
    const probe = parseVideoProbeOutput(portraitOutput);
    expect(probe.width).toBe(656);
    expect(probe.height).toBe(1376);
  });

  it('does not mistake a display-aspect hint for the frame size', () => {
    const landscape = `
  Duration: 00:00:37.97, start: 0.000000, bitrate: 2452 kb/s
  Stream #0:0[0x1](und): Video: h264 (Main) (avc1 / 0x31637661), yuv420p(progressive), 1280x720 [SAR 1:1 DAR 16:9], 2315 kb/s, 30 fps
`;
    const probe = parseVideoProbeOutput(landscape);
    // 16x9 inside the bracket must not win over 1280x720.
    expect(probe.width).toBe(1280);
    expect(probe.height).toBe(720);
  });

  it('returns nulls rather than throwing on unparseable output', () => {
    expect(parseVideoProbeOutput('ffmpeg: command failed')).toEqual({
      width: null,
      height: null,
      durationSeconds: null,
      videoCodec: null,
      pixelFormat: null,
      audioCodec: null,
      frameRate: null,
    });
  });

  // Whether a lean MP4 may play in its rendition's place hangs on its sound too.
  it("reads the first audio stream's codec, and none for a silent clip", () => {
    expect(parseVideoProbeOutput(`
  Duration: 00:00:12.00, start: 0.000000, bitrate: 900 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 1920x1080, 800 kb/s, 30 fps
  Stream #0:1[0x2](und): Audio: ac3 (ac-3 / 0x332D6361), 48000 Hz, 5.1(side), fltp, 384 kb/s (default)
  Stream #0:2[0x3](und): Audio: aac (LC) (mp4a / 0x6134706D), 48000 Hz, stereo, fltp, 128 kb/s
`)).toMatchObject({ videoCodec: 'h264', audioCodec: 'ac3' });
    expect(parseVideoProbeOutput(`
  Duration: 00:00:05.00, start: 0.000000, bitrate: 600 kb/s
  Stream #0:0: Video: h264 (Main), yuv420p(progressive), 640x360, 600 kb/s, 30 fps
`)).toMatchObject({ audioCodec: null });
  });

  // Whether a lean source may play in its rendition's place (`sourcePlaysEverywhere`).
  it("reads the video stream's codec and pixel format", () => {
    expect(parseVideoProbeOutput(portraitOutput)).toMatchObject({ videoCodec: 'h264', pixelFormat: 'yuv420p' });
    // An iPhone recording at a low bitrate: 10-bit HEVC.
    expect(parseVideoProbeOutput(`
  Duration: 00:01:35.00, start: 0.000000, bitrate: 980 kb/s
  Stream #0:0[0x1](und): Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, bt2020nc/bt2020/arib-std-b67), 1080x1920, 900 kb/s, 30 fps, 30 tbr, 600 tbn (default)
`)).toMatchObject({ videoCodec: 'hevc', pixelFormat: 'yuv420p10le', frameRate: 30 });
    expect(parseVideoProbeOutput(`
  Duration: 00:00:45.12, start: 0.000000, bitrate: 600 kb/s
  Stream #0:0: Video: vp9 (Profile 0), yuv420p(tv, progressive), 1280x720, SAR 1:1 DAR 16:9, 30 fps, 30 tbr, 1k tbn (default)
`)).toMatchObject({ videoCodec: 'vp9', pixelFormat: 'yuv420p', frameRate: 30 });
    expect(parseVideoProbeOutput(`
  Duration: 00:02:00.00, start: 0.000000, bitrate: 2000 kb/s
  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(tv, bt709, progressive), 3840x2160, 1900 kb/s, 59.94 fps, 59.94 tbr, 60k tbn (default)
`)).toMatchObject({ width: 3840, height: 2160, frameRate: 59.94 });
  });

  it('handles durations past an hour', () => {
    expect(parseVideoProbeOutput('  Duration: 01:02:03.50,').durationSeconds).toBe(3723.5);
  });
});

describe('rendition skip signalling', () => {
  it('carries a machine-readable reason so callers can record it terminally', () => {
    const skipped = new VideoRenditionSkipped('too-large', 'Source video is too large.');
    expect(skipped).toBeInstanceOf(Error);
    expect(skipped.reason).toBe('too-large');
  });

  it('only keeps a rendition that is meaningfully smaller', () => {
    expect(RENDITION_MIN_SAVING_RATIO).toBeLessThan(1);
    // A 32 MB source transcoded to 2 MB is worth storing; 31.9 MB is not.
    expect(2_031_616 < 33_831_055 * RENDITION_MIN_SAVING_RATIO).toBe(true);
    expect(33_400_000 < 33_831_055 * RENDITION_MIN_SAVING_RATIO).toBe(false);
  });

  it('carries no size when nothing was encoded', () => {
    const skipped = new VideoRenditionSkipped('too-large', 'Source video is too large.');
    expect(skipped.width).toBeNull();
    expect(skipped.height).toBeNull();
  });
});

describe('a not-smaller skip still reports the size the encoder wrote', () => {
  // Shaped like the bundled ffmpeg's log of a rendition encode: a phone clip
  // coded 640x360, stood upright by a display matrix.
  const encoderLog = [
    "Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'input-video':",
    '  Duration: 00:00:02.00, start: 0.000000, bitrate: 40 kb/s',
    '  Stream #0:0[0x1](und): Video: h264 (High) (avc1 / 0x31637661), yuv420p(progressive), 640x360 [SAR 1:1 DAR 16:9], 35 kb/s, 30 fps, 30 tbr, 15360 tbn (default)',
    '    Side data:',
    '      displaymatrix: rotation of 90.00 degrees',
    'Stream mapping:',
    '  Stream #0:0 -> #0:0 (h264 (native) -> h264 (libx264))',
    "Output #0, mp4, to 'rendition.mp4':",
    '  Stream #0:0(und): Video: h264 (avc1 / 0x31637661), yuv420p(tv, progressive), 360x640 [SAR 1:1 DAR 9:16], q=2-31, 30 fps, 15360 tbn (default)',
    'frame=    0 fps=0.0 q=0.0 size=       0kB time=00:00:00.00 bitrate=N/A speed=N/A',
  ].join('\n');

  it('reads the output block, which is upright, and never the coded input', () => {
    // Control: the first stream in the log is the input's coded size.
    expect(parseVideoProbeOutput(encoderLog)).toMatchObject({ width: 640, height: 360 });

    expect(parseEncodedFrameSize(encoderLog)).toEqual({ width: 360, height: 640 });
  });

  it('reports no size when the encoder never wrote an output header', () => {
    expect(parseEncodedFrameSize(encoderLog.slice(0, encoderLog.indexOf('Output #0')))).toEqual({
      width: null,
      height: null,
    });
    expect(parseEncodedFrameSize('')).toEqual({ width: null, height: null });
  });

  describe('from a real encode', () => {
    let directory = '';
    let phoneClip = '';
    let manyTracksClip = '';
    let noisyClip = '';
    let hissClip = '';

    beforeAll(async () => {
      directory = await mkdtemp(path.join(os.tmpdir(), 'magicbooklet-rendition-skip-'));
      const codedClip = path.join(directory, 'coded.mp4');
      phoneClip = path.join(directory, 'phone.mp4');
      manyTracksClip = path.join(directory, 'tracks.mov');
      noisyClip = path.join(directory, 'noisy.mp4');
      hissClip = path.join(directory, 'hiss.mp4');
      // A phone clip carries several tracks after its video, each with its own
      // lines: fourteen of them push the Duration and Video lines past the
      // 2000 characters of output an ffmpeg failure keeps.
      const trackMaps = ['-map', '0:v:0', ...Array.from({ length: 14 }, () => ['-map', '1:a:0']).flat()];
      // Lean on purpose (CRF 51), so a rendition at CRF 30 cannot come out
      // smaller; then stored the way a phone stores a portrait clip: coded
      // landscape, with a display matrix that stands it upright.
      for (const args of [
        ['-f', 'lavfi', '-i', 'testsrc=s=640x360:r=30', '-t', '2', '-c:v', 'libx264', '-crf', '51', '-pix_fmt', 'yuv420p', codedClip],
        ['-display_rotation:v:0', '90', '-i', codedClip, '-c', 'copy', phoneClip],
        ['-f', 'lavfi', '-i', 'testsrc=s=320x240:r=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '1',
          ...trackMaps, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '32k', manyTracksClip],
        // Noise no encoder can squeeze, so a copy runs at the bitrate cap.
        ['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30,noise=alls=80:allf=t+u', '-t', '12', '-c:v', 'libx264', '-crf', '12',
          '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', noisyClip],
        // Lean and long: five still minutes whose hiss the copy's 64 kbps sound
        // cannot squeeze, so the copy outweighs the source more than twice.
        ['-f', 'lavfi', '-i', 'color=c=gray:s=320x240:r=30', '-f', 'lavfi', '-i', 'anoisesrc=color=white:sample_rate=48000:amplitude=0.5',
          '-t', '300', '-c:v', 'libx264', '-crf', '51', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '16k',
          '-ac', '1', hissClip],
      ]) {
        const encoded = spawnSync(getFfmpegPath(), ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
          encoding: 'utf8',
        });
        if (encoded.status !== 0) {
          throw new Error(`Could not build the rendition fixture: ${encoded.stderr}`);
        }
      }
      // About 2 s on the dev Mac, the five-minute clip most of it, but past
      // vitest's 10 s hook limit on a CI runner under the whole suite (run
      // 49561756498); media-edit.test.ts gives its fixtures 60 s as well.
    }, 60_000);

    // The encode's scratch workspace lands under this test's own directory.
    beforeEach(() => {
      vi.stubEnv('TMPDIR', directory);
    });

    afterEach(() => {
      vi.unstubAllEnvs();
    });

    afterAll(async () => {
      if (directory) await rm(directory, { recursive: true, force: true });
    });

    it('carries the upright size of the clip it gave up on', async () => {
      // Control: the input probe reads the coded size, which is landscape.
      await expect(probeVideoFile(phoneClip)).resolves.toMatchObject({ width: 640, height: 360 });
      const { size } = await stat(phoneClip);

      const outcome = await createVideoRenditionFromFile(phoneClip, size).then(
        () => 'a rendition was kept',
        (error: unknown) => error,
      );

      expect(outcome).toBeInstanceOf(VideoRenditionSkipped);
      expect(outcome).toMatchObject({ reason: 'not-smaller', width: 360, height: 640 });
    }, 60_000);

    // A source not every player decodes keeps the copy that every one does.
    it('keeps its copy whatever its size when asked to, within the budget its length gives', async () => {
      const { size } = await stat(phoneClip);

      const rendition = await createVideoRenditionFromFile(phoneClip, size, {
        keepWhenNotSmaller: true,
        durationSeconds: 2,
      });

      // Control: the copy is no smaller, so without the ask it would be skipped.
      expect(rendition.bytes).toBeGreaterThanOrEqual(size * RENDITION_MIN_SAVING_RATIO);
      expect(rendition.bytes).toBeLessThanOrEqual(renditionOutputBudgetBytes(2));
      expect(rendition).toMatchObject({ width: 360, height: 640 });
    }, 60_000);

    // Review of #1095: with the length lost, the copy fell back to a skip and
    // the raw HEVC played, the very case the copy is for.
    it('reads a clip whose header runs past the output an ffmpeg failure keeps', async () => {
      await expect(probeVideoFile(manyTracksClip)).resolves.toMatchObject({
        durationSeconds: 1,
        videoCodec: 'h264',
        width: 320,
        height: 240,
      });
    }, 60_000);

    it('keeps its copy when the length is unknown, bounded by the ceiling', async () => {
      const { size } = await stat(phoneClip);

      const rendition = await createVideoRenditionFromFile(phoneClip, size, {
        keepWhenNotSmaller: true,
        durationSeconds: null,
      });

      expect(rendition.bytes).toBeGreaterThanOrEqual(size * RENDITION_MIN_SAVING_RATIO);
      expect(rendition).toMatchObject({ width: 360, height: 640 });
    }, 60_000);

    // Re-check of #1095: a header that understates the length must not cost a
    // large source the copy it had before keep mode: its budget is never less
    // than the not-smaller limit.
    it('keeps the copy of a large source whose header understates its length, as before', async () => {
      const { size } = await stat(noisyClip);

      await expect(createVideoRenditionFromFile(noisyClip, size, { keepWhenNotSmaller: true, durationSeconds: 0.1 }))
        .resolves.toMatchObject({ width: 640, height: 360 });
    }, 60_000);

    // A lean source whose copy outgrows every budget fails, as any failed
    // encode: a skip would stream the source a feed cannot trust, and read
    // as lean to the requeue backfill (review and re-check of #1095).
    it('fails, never skips, a kept copy that outgrows every budget', async () => {
      const { size } = await stat(hissClip);
      // Control: with the length it has, the copy fits.
      await expect(createVideoRenditionFromFile(hissClip, size, { keepWhenNotSmaller: true, durationSeconds: 300 }))
        .resolves.toMatchObject({ width: 320, height: 240 });

      const outcome = await createVideoRenditionFromFile(hissClip, size, {
        keepWhenNotSmaller: true,
        durationSeconds: 0.1,
      }).then(() => 'a rendition was kept', (error: unknown) => error);

      expect(outcome).toBeInstanceOf(VideoRenditionOverBudget);
      expect(outcome).not.toBeInstanceOf(VideoRenditionSkipped);
    }, 90_000);
  });
});

describe('the budget of a copy kept whatever its size', () => {
  it("holds the rendition's video and audio caps for the clip's length, with room to spare", () => {
    // 1.4 Mbps of video and 64 kbps of audio for ten minutes is about 110 MB.
    const tenMinutes = renditionOutputBudgetBytes(600);
    expect(tenMinutes).toBeGreaterThan(600 * (1_400_000 + 64_000) / 8);
    expect(tenMinutes).toBeLessThan(160 * 1024 * 1024);
    // A very short clip still has room for its headers.
    expect(renditionOutputBudgetBytes(0.5)).toBeGreaterThanOrEqual(1024 * 1024);
    // Review of #1095: a header claiming hours would reserve gigabytes of
    // scratch, be refused, refund its attempt and come back every run.
    const ceiling = renditionOutputBudgetBytes(POST_VIDEO_MAX_DURATION_SECONDS);
    expect(renditionOutputBudgetBytes(4 * 3600)).toBe(ceiling);
    expect(renditionOutputBudgetBytes(null)).toBe(ceiling);
    expect(renditionOutputBudgetBytes(Number.NaN)).toBe(ceiling);
    // In whole KiB, as the encoder's output limit takes it.
    for (const seconds of [0.5, 2, 37.97, 95.5, 600]) {
      expect(renditionOutputBudgetBytes(seconds) % 1024).toBe(0);
    }
  });
});

describe('rendition storage paths', () => {
  it('sits beside the source and is content-addressed', () => {
    expect(buildPostMediaRenditionPath('posts/abc/0/clip.mp4', 'deadbeef'))
      .toBe('posts/abc/0/clip.feed.deadbeef.mp4');
  });

  it('always lands on .mp4 regardless of the source container', () => {
    expect(buildPostMediaRenditionPath('showcase/abc/clip.mov', 'cafe1234'))
      .toBe('showcase/abc/clip.feed.cafe1234.mp4');
    expect(buildPostMediaRenditionPath('showcase/abc/clip.webm', 'cafe1234'))
      .toBe('showcase/abc/clip.feed.cafe1234.mp4');
  });

  it('does not mistake a dot in a directory name for an extension', () => {
    expect(buildPostMediaRenditionPath('posts/v1.2/clip', 'abc123'))
      .toBe('posts/v1.2/clip.feed.abc123.mp4');
  });

  it('never collides with the preview object for the same source', () => {
    const source = 'posts/abc/0/clip.mp4';
    expect(buildPostMediaRenditionPath(source, 'abc123'))
      .not.toBe(`${source.slice(0, -4)}.preview.abc123.webp`);
  });

  it('gives the teaser its own content-addressed object beside the rendition', () => {
    expect(buildPostMediaTeaserPath('posts/abc/0/clip.mp4', 'deadbeef'))
      .toBe('posts/abc/0/clip.teaser.deadbeef.mp4');
    // Distinct infix: the same source must be able to hold both objects.
    expect(buildPostMediaTeaserPath('posts/abc/0/clip.mp4', 'deadbeef'))
      .not.toBe(buildPostMediaRenditionPath('posts/abc/0/clip.mp4', 'deadbeef'));
  });
});

describe('rendition eligibility', () => {
  it('accepts video by content type', () => {
    expect(isRenditionEligibleVideo('video/mp4', 'posts/a/clip')).toBe(true);
    expect(isRenditionEligibleVideo('video/quicktime', 'posts/a/clip')).toBe(true);
  });

  it('falls back to the extension when the content type is missing', () => {
    expect(isRenditionEligibleVideo(null, 'posts/a/clip.mp4')).toBe(true);
    expect(isRenditionEligibleVideo(undefined, 'posts/a/clip.MOV')).toBe(true);
    expect(isRenditionEligibleVideo(null, 'posts/a/clip.webm')).toBe(true);
  });

  it('rejects images so they never reach ffmpeg', () => {
    expect(isRenditionEligibleVideo('image/png', 'posts/a/shot.png')).toBe(false);
    expect(isRenditionEligibleVideo(null, 'posts/a/shot.webp')).toBe(false);
  });
});
