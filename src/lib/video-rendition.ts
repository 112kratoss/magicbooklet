import { spawn } from 'child_process';
import { createWriteStream } from 'node:fs';
import { readFile, stat } from 'fs/promises';
import { createMediaScratchWorkspace } from '@/lib/staging-workspace';
import path from 'path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

import { LOCAL_VIDEO_INPUT_OPTIONS, REFERENCE_MEDIA_DEMUXERS } from '@/lib/media-demuxers';
import { getFfmpegPath } from '@/lib/video-poster';
import { mediaEncoderCommand, MediaOutputLimitError } from '@/lib/media-encoder-limit';
import { POST_VIDEO_MAX_DURATION_SECONDS } from '@/lib/post-video-limits';

// Generous headroom above the eight-second teaser bitrate, while bounding disk.
export const VIDEO_TEASER_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

/**
 * Showcase feed renditions.
 *
 * Provider output arrives wildly over-encoded for its resolution — a 656x1376
 * clip routinely lands at ~23 Mbps — and the feed autoplays it on scroll. That
 * makes Storage egress, not disk, the first ceiling we hit. A rendition is a
 * small, faststart copy the feed streams instead; the source object stays
 * untouched and is still what the full viewer and downloads serve.
 */

/** Long edge cap. Portrait clips end up 720x1280 at most, landscape 1280x720. */
export const RENDITION_MAX_WIDTH = 720;
export const RENDITION_MAX_HEIGHT = 1280;
export const RENDITION_CRF = 30;
export const RENDITION_MAX_BITRATE = '1400k';
export const RENDITION_BUFSIZE = '2800k';
export const RENDITION_AUDIO_BITRATE = '64k';
export const RENDITION_FRAMERATE = 30;
/** Keyframe every 2s at 30fps, so looping and seeking stay responsive. */
export const RENDITION_GOP = 60;
export const RENDITION_CONTENT_TYPE = 'video/mp4';

/**
 * Sources longer than this also get a teaser: a short head of the clip, cut
 * without its audio. Until 2026-12-15 the feed streamed it in place of the full
 * rendition; since then a feed plays a long clip whole once a full-length copy
 * is ready, and the teaser is what it streams until then and what the Home
 * shelf loops (`resolvePostVideoFeedStreamUrl`).
 */
export const TEASER_MIN_SOURCE_SECONDS = 30;
/**
 * Teaser length. Also why the teaser is encoded before the full rendition: an
 * 8s input never approaches RENDITION_TIMEOUT_MS, so the teaser survives
 * exactly when the full transcode of a long source dies.
 */
export const TEASER_SECONDS = 8;

/**
 * Inputs above this never reach ffmpeg. A serverless invocation has neither the
 * disk nor the CPU budget, and a rendition that times out is worse than none.
 */
export const RENDITION_MAX_INPUT_BYTES = 512 * 1024 * 1024;
export const RENDITION_TIMEOUT_MS = 120_000;
/**
 * Only keep a rendition that is meaningfully smaller. An already-lean upload
 * would otherwise get a near-identical twin stored and served for no gain.
 */
export const RENDITION_MIN_SAVING_RATIO = 0.85;

export type VideoRenditionResult = {
  buffer: Buffer;
  bytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
};

export type VideoProbeResult = {
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  /** The video stream's codec as ffmpeg names it: `h264`, `hevc`, `vp9`, `av1`. */
  videoCodec: string | null;
  /** Its pixel format: `yuv420p` is 8-bit 4:2:0, `yuv420p10le` 10-bit. */
  pixelFormat: string | null;
  /** The first audio stream's codec (`aac`, `ac3`, `opus`); null for a silent clip. */
  audioCodec: string | null;
  /** The video stream's frame rate, as its `fps` figure reads. */
  frameRate: number | null;
};

/**
 * The most a rendition can weigh for a clip of this length: its video and
 * audio bitrate caps, with a quarter more for the encoder's buffer and the
 * container, and a megabyte so a very short clip has room for its headers.
 * The bound on a copy kept whatever the source's size (`keepWhenNotSmaller`),
 * which the source's own size cannot bound. In whole KiB, as the encoder's
 * output limit takes it.
 *
 * The length is the header's word, so it is held to the 10-minute ceiling,
 * and an unknown one budgets the ceiling (about 138 MB): a header claiming
 * hours would otherwise reserve gigabytes of scratch, be refused, refund its
 * attempt and come back every run (review of #1095).
 */
export function renditionOutputBudgetBytes(durationSeconds: number | null): number {
  const seconds = durationSeconds !== null && Number.isFinite(durationSeconds) && durationSeconds > 0
    ? Math.min(durationSeconds, POST_VIDEO_MAX_DURATION_SECONDS)
    : POST_VIDEO_MAX_DURATION_SECONDS;
  const bitsPerSecond = (Number.parseInt(RENDITION_MAX_BITRATE, 10) + Number.parseInt(RENDITION_AUDIO_BITRATE, 10)) * 1000;
  return Math.ceil(seconds * bitsPerSecond / 8 * 1.25 / 1024) * 1024 + 1024 * 1024;
}

/**
 * `too-large`: the source is outside the rendition's byte budget.
 * `not-smaller`: the copy would not be meaningfully smaller than the source,
 * which then plays in its place.
 */
export type VideoRenditionSkipReason = 'too-large' | 'not-smaller';

/**
 * A copy kept whatever the source's size (`keepWhenNotSmaller`) outgrew every
 * budget: the header understated a lean source's length. A failure, never a
 * skip, which would let a feed stream a source not every player decodes and
 * read as lean to the requeue backfill; final at once in the repair sweep,
 * since the same file fails the same way (review and re-checks of #1095).
 */
export class VideoRenditionOverBudget extends Error {
  constructor(maxOutputBytes: number) {
    super(`Rendition outgrew its ${maxOutputBytes}-byte budget; the source's header understates its length.`);
    this.name = 'VideoRenditionOverBudget';
  }
}

export class VideoRenditionSkipped extends Error {
  readonly reason: VideoRenditionSkipReason;
  /**
   * The encoded output's frame size, when the encoder got as far as writing
   * one (a `not-smaller` skip). The source then plays in the rendition's
   * place, and its card still needs a ratio to be laid out by. Null when
   * nothing was encoded.
   */
  readonly width: number | null;
  readonly height: number | null;

  constructor(
    reason: VideoRenditionSkipReason,
    message: string,
    size: { width: number | null; height: number | null } | null = null,
  ) {
    super(message);
    this.name = 'VideoRenditionSkipped';
    this.reason = reason;
    this.width = size?.width ?? null;
    this.height = size?.height ?? null;
  }
}

/**
 * Fit inside the cap box without ever upscaling. The `min(cap, input)` pair
 * clamps the target to the source, `decrease` preserves aspect, and
 * `force_divisible_by=2` keeps dimensions even for yuv420p.
 */
export function buildRenditionScaleFilter(): string {
  return `scale='min(${RENDITION_MAX_WIDTH},iw)':'min(${RENDITION_MAX_HEIGHT},ih)'`
    + ':force_original_aspect_ratio=decrease:force_divisible_by=2';
}

export function buildRenditionArgs(
  inputPath: string,
  outputPath: string,
  options: { maxDurationSeconds?: number; stripAudio?: boolean } = {},
): string[] {
  return [
    '-y',
    ...LOCAL_VIDEO_INPUT_OPTIONS,
    '-i',
    inputPath,
    // Explicit mapping: provider output does not reliably put video on stream 0,
    // and the trailing `?` keeps silent sources from failing the encode.
    '-map',
    '0:v:0',
    ...(options.stripAudio ? ['-an'] : ['-map', '0:a:0?']),
    ...(options.maxDurationSeconds !== undefined ? ['-t', String(options.maxDurationSeconds)] : []),
    '-vf',
    buildRenditionScaleFilter(),
    '-r',
    String(RENDITION_FRAMERATE),
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-profile:v',
    'main',
    '-pix_fmt',
    'yuv420p',
    '-crf',
    String(RENDITION_CRF),
    '-maxrate',
    RENDITION_MAX_BITRATE,
    '-bufsize',
    RENDITION_BUFSIZE,
    '-g',
    String(RENDITION_GOP),
    ...(options.stripAudio
      ? []
      : ['-c:a', 'aac', '-b:a', RENDITION_AUDIO_BITRATE, '-ac', '1']),
    // moov atom up front so playback starts before the whole file arrives.
    '-movflags',
    '+faststart',
    outputPath,
  ];
}

/** ffmpeg-static ships no ffprobe, so dimensions and duration come from stderr. */
export function parseVideoProbeOutput(output: string): VideoProbeResult {
  const durationMatch = /Duration:\s*(\d+):(\d{2}):(\d{2})(?:\.(\d+))?/.exec(output);
  let durationSeconds: number | null = null;
  if (durationMatch) {
    const [, hours, minutes, seconds, fraction] = durationMatch;
    durationSeconds = Number(hours) * 3600
      + Number(minutes) * 60
      + Number(seconds)
      + (fraction ? Number(`0.${fraction}`) : 0);
    durationSeconds = Math.round(durationSeconds * 1000) / 1000;
  }

  const videoStreamMatch = /Stream #\d+:\d+(?:\[[^\]]*\])?(?:\([^)]*\))?:\s*Video:.*/.exec(output);
  let width: number | null = null;
  let height: number | null = null;
  let videoCodec: string | null = null;
  let pixelFormat: string | null = null;
  if (videoStreamMatch) {
    // Skip any `WxH` inside a bracketed hint such as [SAR 1:1 DAR 16:9].
    const dimensionMatch = /,\s*(\d{2,5})x(\d{2,5})(?:[,\s[]|$)/.exec(videoStreamMatch[0]);
    if (dimensionMatch) {
      width = Number(dimensionMatch[1]);
      height = Number(dimensionMatch[2]);
    }
    // `Video: hevc (Main 10) (hvc1 / 0x31637668), yuv420p10le(tv, …), …`: the
    // codec, then, after the codec's own notes, the pixel format.
    const formatMatch = /Video:\s*([A-Za-z0-9_]+)[^,]*,\s*([A-Za-z0-9_]+)/.exec(videoStreamMatch[0]);
    if (formatMatch) {
      videoCodec = formatMatch[1].toLowerCase();
      pixelFormat = formatMatch[2].toLowerCase();
    }
  }
  const frameRateMatch = videoStreamMatch ? /,\s*(\d+(?:\.\d+)?)\s*fps\b/.exec(videoStreamMatch[0]) : null;
  const frameRate = frameRateMatch ? Number(frameRateMatch[1]) : null;
  const audioStreamMatch = /Stream #\d+:\d+(?:\[[^\]]*\])?(?:\([^)]*\))?:\s*Audio:\s*([A-Za-z0-9_]+)/.exec(output);
  const audioCodec = audioStreamMatch ? audioStreamMatch[1].toLowerCase() : null;

  return { width, height, durationSeconds, videoCodec, pixelFormat, audioCodec, frameRate };
}

/**
 * The frame size of the stream an encode wrote, from the encoder's own log.
 * Only the `Output #0` block is read: it is printed once the output header is
 * written, before the first packet, and gives the size after autorotation and
 * the scale filter, so display-oriented, the way a card is laid out. The
 * `Input #0` block above it holds the coded size, which ignores a phone clip's
 * rotation.
 */
export function parseEncodedFrameSize(encoderLog: string): { width: number | null; height: number | null } {
  const outputBlock = /^Output #0\b/m.exec(encoderLog);
  if (!outputBlock) return { width: null, height: null };
  const { width, height } = parseVideoProbeOutput(encoderLog.slice(outputBlock.index));
  return { width, height };
}

async function runFfmpeg(
  args: string[],
  signal?: AbortSignal,
  leaseFds: number[] = [],
  maxOutputBytes?: number,
  // Receives the whole stderr however the process ends, including the size
  // limit's kill, which rejects without it.
  log?: { stderr: string },
): Promise<string> {
  signal?.throwIfAborted();
  const ffmpegPath = getFfmpegPath();
  const command = maxOutputBytes === undefined ? { executable: ffmpegPath, args }
    : await mediaEncoderCommand(ffmpegPath, args, maxOutputBytes);
  signal?.throwIfAborted();

  return new Promise<string>((resolve, reject) => {
    const child = spawn(command.executable, command.args, {
      stdio: ['ignore', 'ignore', 'pipe', ...leaseFds],
      timeout: RENDITION_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      ...(signal ? { signal } : {}),
    });
    const stderr: Buffer[] = [];

    child.stderr!.on('data', (chunk: Buffer) => {
      stderr.push(chunk);
    });
    // Abort emits `error` before the process has released inherited leases.
    // Settle only on close so owner cleanup cannot race the encoder's exit.
    let processError: Error | undefined;
    child.on('error', (error) => { processError = error; });
    child.on('close', (code, signal) => {
      if (processError) { reject(processError); return; }
      const output = Buffer.concat(stderr).toString('utf8');
      if (log) log.stderr = output;
      if (signal === 'SIGXFSZ' && maxOutputBytes !== undefined) {
        reject(new MediaOutputLimitError(maxOutputBytes)); return;
      }
      if (code === 0) {
        resolve(output);
        return;
      }

      if (signal) {
        reject(new Error(`ffmpeg terminated by ${signal} after ${RENDITION_TIMEOUT_MS}ms.`));
        return;
      }

      reject(new Error(`ffmpeg exited with code ${code ?? 'unknown'}: ${output.slice(-2000)}`));
    });
  });
}

export async function probeVideoFile(inputPath: string, signal?: AbortSignal, sourceLeaseFd?: number): Promise<VideoProbeResult> {
  // `-i` with no output makes ffmpeg exit non-zero after printing stream info.
  // Parse the whole stderr, never the error's message: that keeps the last
  // 2000 characters, and a phone clip's tracks can push its Duration and
  // Video lines out of them (review of #1095).
  const log = { stderr: '' };
  try {
    const output = await runFfmpeg(['-hide_banner', ...LOCAL_VIDEO_INPUT_OPTIONS, '-i', inputPath], signal, sourceLeaseFd === undefined ? [] : [sourceLeaseFd], undefined, log);
    return parseVideoProbeOutput(output);
  } catch (error) {
    signal?.throwIfAborted();
    return parseVideoProbeOutput(log.stderr || (error instanceof Error ? error.message : ''));
  }
}

export const MEDIA_DURATION_PROBE_TIMEOUT_MS = 20_000;

/**
 * A remote reference's length, read from its container header: nothing is
 * decoded or written. The whole stderr is kept, because a phone clip's metadata
 * can push the Duration line past the tail runFfmpeg reports on failure.
 *
 * Only HTTPS is readable. The input is a URL the server resolved, but ffmpeg
 * speaks many protocols, and none of the others should ever be reachable from
 * a generation request.
 */
export function buildDurationProbeArgs(input: string): string[] {
  return [
    '-hide_banner',
    '-nostdin',
    '-protocol_whitelist',
    'https,tls,tcp',
    // The protocol list says where the reference is read from; this says what
    // it may be. Without it a playlist stored as a clip sends the probe to
    // every address the playlist names (media-demuxers.ts).
    '-format_whitelist',
    REFERENCE_MEDIA_DEMUXERS,
    '-i',
    input,
  ];
}

export async function probeMediaDurationSeconds(input: string, signal?: AbortSignal): Promise<number | null> {
  const { durationSeconds } = parseVideoProbeOutput(await readMediaHeader(input, signal));
  return durationSeconds !== null && durationSeconds > 0 ? durationSeconds : null;
}

/** How long a file is and, of a picture or a clip, how large it is shown, from its header alone. Null for what the header does not say. */
export async function probeMediaFacts(input: string, signal?: AbortSignal): Promise<{ seconds: number | null; width: number | null; height: number | null }> {
  const output = await readMediaHeader(input, signal);
  const { durationSeconds, width, height } = parseVideoProbeOutput(output);
  const seconds = durationSeconds !== null && durationSeconds > 0 ? durationSeconds : null;
  // A phone's clip is stored lying down and says by how much it is to be turned.
  const isTurned = /rotation of -?(?:90|270)(?:\.0+)? degrees/u.test(output);
  return isTurned ? { seconds, width: height, height: width } : { seconds, width, height };
}

async function readMediaHeader(input: string, signal?: AbortSignal): Promise<string> {
  signal?.throwIfAborted();
  return new Promise<string>((resolve, reject) => {
    const child = spawn(getFfmpegPath(), buildDurationProbeArgs(input), {
      stdio: ['ignore', 'ignore', 'pipe'],
      timeout: MEDIA_DURATION_PROBE_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      ...(signal ? { signal } : {}),
    });
    const stderr: Buffer[] = [];
    child.stderr.on('data', (chunk: Buffer) => {
      stderr.push(chunk);
    });
    child.on('error', reject);
    // With no output named, ffmpeg always exits non-zero once the header is printed.
    child.on('close', () => resolve(Buffer.concat(stderr).toString('utf8')));
  });
}

export async function createVideoRenditionFromFile(
  inputPath: string,
  sourceBytes: number,
  options: {
    signal?: AbortSignal;
    sourceLeaseFd?: number;
    /**
     * Keep the copy even when it is no smaller than the source: for a source
     * not every player decodes, which must not play in the copy's place. Its
     * output is bounded by the budget the clip's length gives instead
     * (`renditionOutputBudgetBytes`: the 10-minute ceiling's when the length
     * is unknown), or the not-smaller limit when that is larger, so a header
     * that understates the length never costs a large source the copy it had
     * before. A copy that outgrows both fails (`VideoRenditionOverBudget`).
     */
    keepWhenNotSmaller?: boolean;
    durationSeconds?: number | null;
  } = {},
): Promise<VideoRenditionResult> {
  options.signal?.throwIfAborted();
  if (!Number.isSafeInteger(sourceBytes) || sourceBytes <= 0 || sourceBytes > RENDITION_MAX_INPUT_BYTES) {
    throw new VideoRenditionSkipped('too-large', 'Source bytes are outside the rendition budget.');
  }
  const keepWhatever = options.keepWhenNotSmaller === true;
  // Anything at/above the savings threshold would already be discarded, unless
  // the copy is kept whatever its size, when its length bounds it instead.
  const notSmallerLimitBytes = Math.max(1024, Math.ceil(sourceBytes * RENDITION_MIN_SAVING_RATIO / 1024) * 1024);
  const maxOutputBytes = keepWhatever
    ? Math.max(renditionOutputBudgetBytes(options.durationSeconds ?? null), notSmallerLimitBytes)
    : notSmallerLimitBytes;
  const workspace = await createMediaScratchWorkspace(maxOutputBytes);
  const outputPath = path.join(workspace.mediaDirectory, 'rendition.mp4');
  // A not-smaller skip takes its size from here, not from probing the file:
  // the usual way an encode ends up not smaller is the size limit killing it,
  // and that leaves a file with no moov atom, which no probe can read. The
  // input probe is no substitute either, as it reads the coded size.
  const encoderLog = { stderr: '' };

  try {
    await runFfmpeg(buildRenditionArgs(inputPath, outputPath), options.signal,
      [options.sourceLeaseFd, workspace.readerLeaseFd].filter((fd): fd is number => fd !== undefined), maxOutputBytes,
      encoderLog);

    const { size } = await stat(outputPath);
    if (!keepWhatever && size >= sourceBytes * RENDITION_MIN_SAVING_RATIO) {
      throw new VideoRenditionSkipped(
        'not-smaller',
        `Rendition (${size} bytes) is not meaningfully smaller than the source (${sourceBytes} bytes).`,
        parseEncodedFrameSize(encoderLog.stderr),
      );
    }

    const probe = await probeVideoFile(outputPath, options.signal, workspace.readerLeaseFd);
    return {
      buffer: await readFile(outputPath),
      bytes: size,
      width: probe.width,
      height: probe.height,
      durationSeconds: probe.durationSeconds,
    };
  } catch (error) {
    if (error instanceof MediaOutputLimitError) {
      if (keepWhatever) throw new VideoRenditionOverBudget(maxOutputBytes);
      throw new VideoRenditionSkipped(
        'not-smaller',
        'Rendition exceeded its useful output size.',
        parseEncodedFrameSize(encoderLog.stderr),
      );
    }
    throw error;
  } finally {
    await workspace.cleanup();
  }
}

/**
 * Encodes the short silent head of a long clip: what a feed streams until the
 * clip's full-length copy is ready, and in place of a source skipped before
 * 2026-12-15 that is not an MP4, and what the Home shelf loops
 * (`resolvePostVideoFeedStreamUrl`). Same encode ladder as the full
 * rendition, but capped at TEASER_SECONDS and without an audio stream.
 * Deliberately no `not-smaller` check: a trim is always worth keeping — its
 * point is a short head every player can decode, not saving bytes over the
 * source.
 */
export async function createVideoTeaserFromFile(inputPath: string, sourceLeaseFd?: number): Promise<VideoRenditionResult> {
  const workspace = await createMediaScratchWorkspace(VIDEO_TEASER_MAX_OUTPUT_BYTES);
  const outputPath = path.join(workspace.mediaDirectory, 'teaser.mp4');

  try {
    await runFfmpeg(buildRenditionArgs(inputPath, outputPath, {
      maxDurationSeconds: TEASER_SECONDS,
      stripAudio: true,
    }), undefined, [sourceLeaseFd, workspace.readerLeaseFd].filter((fd): fd is number => fd !== undefined), VIDEO_TEASER_MAX_OUTPUT_BYTES);

    const { size } = await stat(outputPath);
    if (size >= VIDEO_TEASER_MAX_OUTPUT_BYTES) throw new MediaOutputLimitError(VIDEO_TEASER_MAX_OUTPUT_BYTES);
    const probe = await probeVideoFile(outputPath, undefined, workspace.readerLeaseFd);
    return {
      buffer: await readFile(outputPath),
      bytes: size,
      width: probe.width,
      height: probe.height,
      durationSeconds: probe.durationSeconds,
    };
  } finally {
    await workspace.cleanup();
  }
}

/**
 * Stages a source blob as a temp file and hands it to `work`, so one download
 * can feed the input probe, the teaser, and the full rendition without being
 * written three times. Applies the byte gate before anything touches disk.
 */
export async function withVideoInputFile<T>(
  body: Blob,
  work: (inputPath: string, sourceBytes: number, sourceLeaseFd: number) => Promise<T>,
): Promise<T> {
  const sourceBytes = body.size;
  if (sourceBytes > RENDITION_MAX_INPUT_BYTES) {
    throw new VideoRenditionSkipped(
      'too-large',
      `Source video is ${sourceBytes} bytes, above the ${RENDITION_MAX_INPUT_BYTES} byte rendition limit.`,
    );
  }

  const workspace = await createMediaScratchWorkspace(sourceBytes);
  const inputPath = path.join(workspace.mediaDirectory, 'input-video');

  try {
    await pipeline(
      Readable.fromWeb(body.stream() as NodeReadableStream<Uint8Array>),
      createWriteStream(inputPath, { flags: 'wx' }),
    );
    await workspace.seal();
    return await work(inputPath, sourceBytes, workspace.readerLeaseFd);
  } finally {
    await workspace.cleanup();
  }
}

export async function createVideoRenditionBuffer(body: Blob): Promise<VideoRenditionResult> {
  return withVideoInputFile(body, (inputPath, sourceBytes, sourceLeaseFd) =>
    createVideoRenditionFromFile(inputPath, sourceBytes, { sourceLeaseFd }));
}
