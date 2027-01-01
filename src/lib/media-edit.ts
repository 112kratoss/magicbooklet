import 'server-only';

import { spawn } from 'node:child_process';
import { closeSync, openAsBlob, openSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';

import { LOCAL_VIDEO_INPUT_OPTIONS, TRACK_DEMUXERS } from '@/lib/media-demuxers';
import { mediaEncoderCommand, MediaOutputLimitError } from '@/lib/media-encoder-limit';
import { MAX_REMOTE_MEDIA_BYTES, RemoteMediaSecurityError } from '@/lib/remote-media-security';
import { stageAllowlistedRemoteMedia } from '@/lib/staged-remote-media';
import { createMediaScratchWorkspace } from '@/lib/staging-workspace';
import { getUserOwnedStoredMediaLocation } from '@/lib/storage-ownership';
import { getFfmpegPath } from '@/lib/video-poster';

/**
 * Cutting and assembling clips on the server: the workflow canvas's utility steps
 * (docs/plans/workflow-canvas-all-tools-plan-2026-11-30.md §3.5), which the presets engine
 * can call for its two-clip recipes instead of writing its own. Pure argument builders, one
 * runner that holds every ffmpeg to a time limit and its output to a size limit, and a probe.
 *
 * The owner's decision (2026-12-01): utility steps are free, with caps. A clip in is at most
 * `MEDIA_EDIT_MAX_INPUT_SECONDS` long, which with the long-edge cap below keeps a cut inside
 * the run worker's 300 s.
 */

export const MEDIA_EDIT_MAX_INPUT_SECONDS = 60;
/** A canvas clip upload's own cap (workflow-asset-upload-sign.ts), and a staged clip's. */
export const MEDIA_EDIT_MAX_INPUT_BYTES = MAX_REMOTE_MEDIA_BYTES.video;
/** A picture's cap, as a picture upload's (workflow-asset-upload-sign.ts). */
export const MEDIA_EDIT_FRAME_MAX_OUTPUT_BYTES = 25 * 1024 * 1024;
/**
 * A cut clip's ceiling, under `generated_videos`' own file limit (250 MiB) so that whatever ffmpeg
 * lets through the bucket keeps. A cut reserves less (`clipOutputBudgetBytes`): its scratch space
 * is shared with every request the instance serves.
 */
export const MEDIA_EDIT_CLIP_MAX_OUTPUT_BYTES = 200 * 1024 * 1024;
/** The least a cut reserves for its output: a short, low-bitrate clip re-encoded can outgrow its source. */
const MEDIA_EDIT_CLIP_MIN_OUTPUT_BYTES = 32 * 1024 * 1024;
export const MEDIA_EDIT_PROBE_TIMEOUT_MS = 20_000;
export const MEDIA_EDIT_FRAME_TIMEOUT_MS = 30_000;
/** A cut of at most 60 s at the long-edge cap takes well under this; the run worker's invocation has 300 s. */
export const MEDIA_EDIT_CLIP_TIMEOUT_MS = 120_000;
/**
 * A cut clip's long edge at most. A 4K render is cut at 1080p's long edge, which bounds the
 * encode; nothing smaller is ever scaled up.
 */
export const MEDIA_EDIT_MAX_EDGE = 1920;
/** How long the link a clip is staged through lives. */
const STAGING_LINK_SECONDS = 600;
const STDERR_TAIL_CHARACTERS = 2000;
/** A shell or exec failure (`mediaEncoderCommand`'s wrapper), not the clip's. */
const ENCODER_START_EXIT_CODES = new Set([125, 126, 127]);
const HOST_FAULT = /No space left on device|Too many open files|Permission denied|Cannot allocate memory/;

export type MediaEditFramePosition =
  | { at: 'first' }
  | { at: 'last' }
  | { at: 'seconds'; seconds: number };

export type MediaEditTrimRange = {
  startSeconds: number;
  /** Null keeps the clip to its end. */
  endSeconds: number | null;
};

export type MediaEditInputProblem = 'unreadable' | 'not-owned' | 'too-large' | 'too-long' | 'out-of-range' | 'too-slow';

/**
 * The clip itself cannot be used, said in words the creator is shown. Anything else a step
 * meets (storage down, a full disk, an encoder that would not start) is thrown as it is, and
 * the run worker tries the step again.
 */
export class MediaEditInputError extends Error {
  constructor(readonly problem: MediaEditInputProblem, message: string) {
    super(message);
    this.name = 'MediaEditInputError';
  }
}

/** A staged clip: its path, and the lease its workspace holds while ffmpeg reads it. */
export type MediaEditInput = {
  path: string;
  leaseFd: number;
  /** The staged file's size, which a cut's output reservation is sized from; unknown when absent. */
  bytes?: number;
};

export type MediaEditProbe = {
  durationSeconds: number | null;
  width: number | null;
  height: number | null;
  hasVideo: boolean;
  hasAudio: boolean;
  /** The video stream's frame rate, as ffmpeg reads it; null when it says none. */
  frameRate: number | null;
};

/** What an operation made: a file in its own workspace, alive while the callback runs. */
export type MediaEditOutput = {
  path: string;
  bytes: number;
  contentType: 'image/jpeg' | 'video/mp4';
  extension: 'jpg' | 'mp4';
};

export function formatMediaEditSeconds(seconds: number): string {
  return (Math.round(seconds * 1000) / 1000).toFixed(3);
}

/** A local file, read as a clip's container, or as a track's when `kind` is `audio`. */
export function buildMediaEditProbeArgs(inputPath: string, kind: 'video' | 'audio' = 'video'): string[] {
  const input = kind === 'audio'
    ? ['-protocol_whitelist', 'file', '-format_whitelist', TRACK_DEMUXERS]
    : LOCAL_VIDEO_INPUT_OPTIONS;
  return ['-hide_banner', '-nostdin', ...input, '-i', inputPath];
}

/**
 * The rotation a video stream is shown at, from its own block of ffmpeg's description (indented
 * under it, before the next stream or section). Its display matrix in the side data comes first,
 * since that is what ffmpeg turns the picture by; the `rotate` tag older builds give its metadata
 * is read only when there is no matrix. ffmpeg-static ships different builds by platform (6.0 for
 * Apple silicon, 6.1.1 for Linux, as of b6.1.1), so either is read, at any indent inside the block.
 * Never from a metadata value: a value's own continuation lines start with ": ".
 */
function readVideoStreamRotation(afterStreamLine: string): number | null {
  let tagged: number | null = null;
  for (const line of afterStreamLine.split(/\r?\n/).slice(1)) {
    if (!/^ {4}/.test(line)) break;
    const matrix = /^ {4,}displaymatrix: rotation of (-?\d+(?:\.\d+)?) degrees\s*$/.exec(line);
    if (matrix) return Number(matrix[1]);
    const tag = /^ {4,}rotate\s*: (-?\d+(?:\.\d+)?)\s*$/.exec(line);
    if (tag && tagged === null) tagged = Number(tag[1]);
  }
  return tagged;
}

function isQuarterTurned(rotation: number | null): boolean {
  if (rotation === null || !Number.isFinite(rotation)) return false;
  const quarter = Math.round(rotation / 90);
  return Math.abs(rotation - quarter * 90) < 1 && Math.abs(quarter) % 2 === 1;
}

/** ffmpeg-static ships no ffprobe, so a clip is read from what ffmpeg says of its input. */
export function parseMediaEditProbe(stderr: string): MediaEditProbe {
  // Only ffmpeg's own lines, at their own indent: the file's metadata is printed before them, so an
  // unanchored match would read a length (or a stream) any text field of the file claims.
  const duration = /^ {2}Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/m.exec(stderr);
  const seconds = duration ? Number(duration[1]) * 3600 + Number(duration[2]) * 60 + Number(duration[3]) : NaN;
  const videoMatch = /^ {2}Stream #\d+:\d+[^\n]*?: Video: [^\n]*/m.exec(stderr);
  const videoLine = videoMatch?.[0] ?? null;
  const size = videoLine ? /, (\d{2,5})x(\d{2,5})[\s,[]/.exec(videoLine) : null;
  const rate = videoLine ? /, (\d+(?:\.\d+)?) fps[,\s]/.exec(videoLine) : null;
  // A phone's portrait clip is stored on its side with a rotation, which ffmpeg applies before
  // any filter sees the picture: the size it is shown at swaps the stored one's sides.
  const turned = videoMatch ? isQuarterTurned(readVideoStreamRotation(stderr.slice(videoMatch.index + videoMatch[0].length))) : false;
  return {
    durationSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : null,
    width: size ? Number(size[turned ? 2 : 1]) : null,
    height: size ? Number(size[turned ? 1 : 2]) : null,
    hasVideo: videoLine !== null,
    hasAudio: /^ {2}Stream #\d+:\d+[^\n]*?: Audio: /m.test(stderr),
    frameRate: rate && Number(rate[1]) > 0 ? Number(rate[1]) : null,
  };
}

/**
 * One frame of the clip as a JPEG at the clip's own size: its first, its last (the last three
 * seconds are decoded and each frame written over the one before, so the file ends on the
 * clip's final frame however its keyframes fall), or the one shown at a time into it.
 */
export function buildFrameArgs(inputPath: string, outputPath: string, position: MediaEditFramePosition): string[] {
  const seek = position.at === 'seconds'
    ? ['-ss', formatMediaEditSeconds(position.seconds)]
    : position.at === 'last'
      ? ['-sseof', '-3']
      : [];
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error',
    ...seek,
    ...LOCAL_VIDEO_INPUT_OPTIONS,
    '-i', inputPath,
    '-map', '0:v:0',
    ...(position.at === 'last' ? ['-update', '1'] : ['-frames:v', '1']),
    '-q:v', '2',
    '-f', 'image2',
    '-y', outputPath,
  ];
}

/** Fit inside a `MEDIA_EDIT_MAX_EDGE` square, never scaling up, even sides for yuv420p. */
export function buildEdgeCapScaleFilter(): string {
  return `scale='min(${MEDIA_EDIT_MAX_EDGE},iw)':'min(${MEDIA_EDIT_MAX_EDGE},ih)'`
    + ':force_original_aspect_ratio=decrease:force_divisible_by=2';
}

/**
 * The part of the clip from `startSeconds` to `endSeconds`, re-encoded so the cut falls on the
 * exact frame rather than the keyframe before it. Its sound comes along when it has any.
 */
export function buildTrimArgs(inputPath: string, outputPath: string, range: MediaEditTrimRange): string[] {
  // The encode itself stops at the cap: a clip's own header can claim any length, so a cut "to
  // the end" of a file longer than it says still makes no more than `MEDIA_EDIT_MAX_INPUT_SECONDS`.
  const end = Math.min(range.endSeconds ?? MEDIA_EDIT_MAX_INPUT_SECONDS, MEDIA_EDIT_MAX_INPUT_SECONDS);
  const length = Math.max(0, end - range.startSeconds);
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error',
    ...(range.startSeconds > 0 ? ['-ss', formatMediaEditSeconds(range.startSeconds)] : []),
    ...LOCAL_VIDEO_INPUT_OPTIONS,
    '-i', inputPath,
    '-t', formatMediaEditSeconds(length),
    '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', buildEdgeCapScaleFilter(),
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k',
    '-map_metadata', '-1',
    '-movflags', '+faststart',
    '-f', 'mp4',
    '-y', outputPath,
  ];
}

type RunOptions = { leaseFds: number[]; maxOutputBytes: number; timeoutMs: number; tooSlowMessage?: string };

const TOO_SLOW_MESSAGE = 'This clip took too long to process. Try a shorter or smaller clip.';

/**
 * Runs ffmpeg with its output held to `maxOutputBytes` and its time to `timeoutMs`, settled
 * once the encoder has let go of the leased workspaces. What the clip caused is a
 * `MediaEditInputError`; what the machine caused is thrown as it is.
 */
async function runMediaEditFfmpeg(args: string[], options: RunOptions): Promise<void> {
  const command = await mediaEncoderCommand(getFfmpegPath(), args, options.maxOutputBytes);
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command.executable, command.args, {
      stdio: ['ignore', 'ignore', 'pipe', ...options.leaseFds],
      timeout: options.timeoutMs,
      killSignal: 'SIGKILL',
    });
    // Only the end is kept: a damaged file can make ffmpeg write a line per packet.
    let stderr = '';
    child.stderr!.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_TAIL_CHARACTERS);
    });
    let processError: Error | undefined;
    child.on('error', (error) => { processError = error; });
    child.on('close', (code, signal) => {
      if (processError) { reject(processError); return; }
      if (signal === 'SIGXFSZ') {
        reject(new MediaEditInputError('too-large', 'The result would be larger than a step can keep. Use a shorter part of the clip.'));
        return;
      }
      if (code === 0) { resolve(); return; }
      if (signal) {
        reject(new MediaEditInputError('too-slow', options.tooSlowMessage ?? TOO_SLOW_MESSAGE));
        return;
      }
      reject(ENCODER_START_EXIT_CODES.has(code ?? -1) || HOST_FAULT.test(stderr)
        ? new Error(`ffmpeg could not run (exit ${code ?? 'unknown'}): ${stderr}`)
        : new MediaEditInputError('unreadable', 'This clip could not be read. Upload it again or make it again.'));
    });
  });
}

/** What ffmpeg reads of the clip. A clip it cannot open at all has no video stream. */
export async function probeMediaEditInput(input: MediaEditInput, kind: 'video' | 'audio' = 'video'): Promise<MediaEditProbe> {
  const stderr = await new Promise<string>((resolve, reject) => {
    const child = spawn(getFfmpegPath(), buildMediaEditProbeArgs(input.path, kind), {
      stdio: ['ignore', 'ignore', 'pipe', input.leaseFd],
      timeout: MEDIA_EDIT_PROBE_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });
    // The whole description is kept: a phone clip's metadata can push its streams far down.
    const chunks: Buffer[] = [];
    child.stderr!.on('data', (chunk: Buffer) => { chunks.push(chunk); });
    child.on('error', reject);
    // With no output file ffmpeg exits 1 after describing the input, which is all this reads.
    child.on('close', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
  return parseMediaEditProbe(stderr);
}

/**
 * The clip's length within the caps, or the reason it is not: one ffmpeg cannot read, one
 * longer than `MEDIA_EDIT_MAX_INPUT_SECONDS`, or one whose length it cannot tell.
 */
export function assertMediaEditInput(probe: MediaEditProbe): number {
  if (!probe.hasVideo) {
    throw new MediaEditInputError('unreadable', 'This clip could not be read. Upload it again or make it again.');
  }
  if (probe.durationSeconds === null) {
    throw new MediaEditInputError('unreadable', 'This clip’s length could not be read. Upload it again or make it again.');
  }
  if (probe.durationSeconds > MEDIA_EDIT_MAX_INPUT_SECONDS + 0.05) {
    throw new MediaEditInputError(
      'too-long',
      `Clips of up to ${MEDIA_EDIT_MAX_INPUT_SECONDS} s can be edited; this one is ${Math.round(probe.durationSeconds)} s.`,
    );
  }
  return probe.durationSeconds;
}

async function withOutputFile<T>(
  output: Pick<MediaEditOutput, 'contentType' | 'extension'> & { maxBytes: number; timeoutMs: number; tooSlowMessage?: string },
  args: (outputPath: string) => string[],
  inputs: readonly MediaEditInput[],
  consume: (made: MediaEditOutput) => Promise<T>,
): Promise<T> {
  const workspace = await createMediaScratchWorkspace(output.maxBytes);
  try {
    const outputPath = path.join(workspace.mediaDirectory, `output.${output.extension}`);
    try {
      await runMediaEditFfmpeg(args(outputPath), {
        leaseFds: [...inputs.map((input) => input.leaseFd), workspace.readerLeaseFd],
        maxOutputBytes: output.maxBytes,
        timeoutMs: output.timeoutMs,
        ...(output.tooSlowMessage ? { tooSlowMessage: output.tooSlowMessage } : {}),
      });
    } catch (error) {
      if (error instanceof MediaOutputLimitError) {
        throw new MediaEditInputError('too-large', 'The result would be larger than a step can keep. Use a shorter part of the clip.');
      }
      throw error;
    }
    // A seek past the clip's end writes nothing and still exits 0.
    const bytes = await stat(outputPath).then((info) => info.size, () => 0);
    if (bytes === 0) {
      throw new MediaEditInputError('out-of-range', 'Nothing was found at that point of the clip. Pick a time inside it.');
    }
    // Awaited, not returned: the workspace has to outlive the callback's use of the file.
    return await consume({ path: outputPath, bytes, contentType: output.contentType, extension: output.extension });
  } finally {
    await workspace.cleanup();
  }
}

/** One frame of a staged clip, as a JPEG the callback may read or upload. */
export async function takeVideoFrame<T>(
  input: MediaEditInput,
  position: MediaEditFramePosition,
  consume: (frame: MediaEditOutput) => Promise<T>,
): Promise<T> {
  return withOutputFile(
    { contentType: 'image/jpeg', extension: 'jpg', maxBytes: MEDIA_EDIT_FRAME_MAX_OUTPUT_BYTES, timeoutMs: MEDIA_EDIT_FRAME_TIMEOUT_MS },
    (outputPath) => buildFrameArgs(input.path, outputPath, position),
    [input],
    consume,
  );
}

/**
 * What a cut of a clip of `inputBytes` reserves for its output: three times its source, between
 * `MEDIA_EDIT_CLIP_MIN_OUTPUT_BYTES` and `MEDIA_EDIT_CLIP_MAX_OUTPUT_BYTES`, in whole KiB (the
 * encoder's limit is set in KiB). A source of unknown size reserves the ceiling.
 */
export function clipOutputBudgetBytes(inputBytes: number | undefined): number {
  const wanted = typeof inputBytes === 'number' && Number.isFinite(inputBytes) && inputBytes > 0
    ? inputBytes * 3
    : MEDIA_EDIT_CLIP_MAX_OUTPUT_BYTES;
  const bounded = Math.min(MEDIA_EDIT_CLIP_MAX_OUTPUT_BYTES, Math.max(MEDIA_EDIT_CLIP_MIN_OUTPUT_BYTES, wanted));
  return Math.ceil(bounded / 1024) * 1024;
}

/** A part of a staged clip, as an MP4 the callback may read or upload. */
export async function trimVideo<T>(
  input: MediaEditInput,
  range: MediaEditTrimRange,
  consume: (clip: MediaEditOutput) => Promise<T>,
  timeoutMs: number = MEDIA_EDIT_CLIP_TIMEOUT_MS,
): Promise<T> {
  return withOutputFile(
    { contentType: 'video/mp4', extension: 'mp4', maxBytes: clipOutputBudgetBytes(input.bytes), timeoutMs },
    (outputPath) => buildTrimArgs(input.path, outputPath, range),
    [input],
    consume,
  );
}

/** How long a split may take to find its cut: the picture is scored at a small size. */
export const MEDIA_EDIT_SCENE_TIMEOUT_MS = 30_000;
/** A change of picture at least this strong (ffmpeg's scene score, 0 to 1) counts as a cut. */
export const MEDIA_EDIT_SCENE_CUT_THRESHOLD = 0.3;
/** Neither part of a split is shorter than this: a cut nearer an end leaves next to nothing on one side. */
export const MEDIA_EDIT_SPLIT_MIN_PART_SECONDS = 0.5;
/** What a scan keeps of ffmpeg's log: a line pair per frame of at most 60 s at 60 fps, with room. */
const SCENE_SCAN_MAX_LOG_CHARACTERS = 4 * 1024 * 1024;

/**
 * The clip's picture scored frame by frame for how much it changes from the frame before, at a
 * small size (the score does not need detail), up to the 60 s cap.
 */
export function buildSceneScanArgs(inputPath: string): string[] {
  return [
    '-hide_banner', '-nostdin', '-nostats', '-loglevel', 'info',
    ...LOCAL_VIDEO_INPUT_OPTIONS,
    '-i', inputPath,
    '-t', formatMediaEditSeconds(MEDIA_EDIT_MAX_INPUT_SECONDS),
    '-map', '0:v:0', '-an',
    '-vf', "scale=160:-2,select='gte(scene,0)',metadata=print:key=lavfi.scene_score",
    '-f', 'null', '-',
  ];
}

export type MediaEditSceneScore = { seconds: number; score: number };

/**
 * Each scored frame's time and score, read from the metadata filter's own lines only. They start
 * the line: the file's own metadata is printed earlier, indented, so a title cannot pass for one.
 */
export function parseSceneScan(log: string): MediaEditSceneScore[] {
  const scores: MediaEditSceneScore[] = [];
  let seconds: number | null = null;
  for (const line of log.split(/\r?\n/)) {
    const frame = /^\[Parsed_metadata_\d+ @ 0x[0-9a-f]+\] frame:\s*\d+\s+pts:\s*-?\d+\s+pts_time:(-?\d+(?:\.\d+)?)\s*$/.exec(line);
    if (frame) {
      seconds = Number(frame[1]);
      continue;
    }
    const score = /^\[Parsed_metadata_\d+ @ 0x[0-9a-f]+\] lavfi\.scene_score=(\d+(?:\.\d+)?)\s*$/.exec(line);
    if (score && seconds !== null) {
      scores.push({ seconds, score: Number(score[1]) });
      seconds = null;
    }
  }
  return scores;
}

/**
 * Where to cut: at the strongest change of picture at least `MEDIA_EDIT_SCENE_CUT_THRESHOLD`, half
 * a frame before the new shot's first frame (rounded down to the millisecond), so the part before
 * ends on the old shot's last frame and the part after starts on the new one's first; at least
 * `MEDIA_EDIT_SPLIT_MIN_PART_SECONDS` from either end; null when the clip has none. Rounded to the
 * nearest millisecond, a frame at 2.041667 s cut at 2.042 s went to the wrong part (review,
 * 2026-12-02).
 */
export function pickSceneCut(scores: readonly MediaEditSceneScore[], clipSeconds: number, frameRate?: number | null): number | null {
  const halfFrame = frameRate && frameRate > 0 ? 0.5 / frameRate : 0;
  let best: { cut: number; score: number } | null = null;
  for (const candidate of scores) {
    if (candidate.score < MEDIA_EDIT_SCENE_CUT_THRESHOLD) continue;
    const cutAt = Math.floor((candidate.seconds - halfFrame) * 1000) / 1000;
    if (cutAt < MEDIA_EDIT_SPLIT_MIN_PART_SECONDS) continue;
    if (cutAt > clipSeconds - MEDIA_EDIT_SPLIT_MIN_PART_SECONDS) continue;
    if (!best || candidate.score > best.score) best = { cut: cutAt, score: candidate.score };
  }
  return best ? best.cut : null;
}

/** Where the clip's strongest cut falls (`pickSceneCut`), or null when it has none. */
export async function findSceneCut(input: MediaEditInput, clipSeconds: number, frameRate?: number | null): Promise<number | null> {
  const log = await new Promise<string>((resolve, reject) => {
    const child = spawn(getFfmpegPath(), buildSceneScanArgs(input.path), {
      stdio: ['ignore', 'ignore', 'pipe', input.leaseFd],
      timeout: MEDIA_EDIT_SCENE_TIMEOUT_MS,
      killSignal: 'SIGKILL',
    });
    let text = '';
    child.stderr!.on('data', (chunk: Buffer) => {
      // Bounded: a clip within the cap writes far less, and nothing past the bound is kept.
      if (text.length < SCENE_SCAN_MAX_LOG_CHARACTERS) text += chunk.toString('utf8');
    });
    let processError: Error | undefined;
    child.on('error', (error) => { processError = error; });
    child.on('close', (code, signal) => {
      if (processError) { reject(processError); return; }
      if (signal) {
        reject(new MediaEditInputError('too-slow', 'This clip took too long to look through for its cut. Set a time to split it at.'));
        return;
      }
      if (code !== 0) {
        reject(ENCODER_START_EXIT_CODES.has(code ?? -1) || HOST_FAULT.test(text.slice(-STDERR_TAIL_CHARACTERS))
          ? new Error(`ffmpeg could not run (exit ${code ?? 'unknown'}): ${text.slice(-STDERR_TAIL_CHARACTERS)}`)
          : new MediaEditInputError('unreadable', 'This clip could not be read. Upload it again or make it again.'));
        return;
      }
      resolve(text);
    });
  });
  return pickSceneCut(parseSceneScan(log), clipSeconds, frameRate);
}

/** What a split does with its two parts, each while its own file lives. */
export type MediaEditSplitConsumers<T> = {
  /** The part from the cut to the clip's end (at most the 60 s cap), made first. */
  after: (after: MediaEditOutput) => Promise<void>;
  /** The part before the cut, made second; what it returns is the split's. */
  before: (before: MediaEditOutput) => Promise<T>;
};

/**
 * A staged clip in two at `cutSeconds`, each part re-encoded so it starts and ends on the exact
 * frame, as a trim is, with its sound when the clip has any. The parts are made one after the
 * other, each in a workspace of its own that goes before the next is made, so a split needs the
 * room of one trim, never two (review, 2026-12-02: two outputs of up to 200 MiB each could never
 * fit beside a large clip); they share one trim's time limit. Each part must have a picture: a
 * file ffmpeg finished with no frame in it is not kept as a part.
 */
export async function splitVideo<T>(
  input: MediaEditInput,
  cutSeconds: number,
  clipSeconds: number,
  consume: MediaEditSplitConsumers<T>,
): Promise<T> {
  if (cutSeconds < MEDIA_EDIT_SPLIT_MIN_PART_SECONDS || cutSeconds > clipSeconds - MEDIA_EDIT_SPLIT_MIN_PART_SECONDS) {
    throw new MediaEditInputError(
      'out-of-range',
      `The clip is ${Math.round(clipSeconds * 10) / 10} s long. Split it at least ${MEDIA_EDIT_SPLIT_MIN_PART_SECONDS} s from either end.`,
    );
  }
  const deadline = Date.now() + MEDIA_EDIT_CLIP_TIMEOUT_MS;
  const timeLeft = () => {
    const left = deadline - Date.now();
    if (left <= 0) throw new MediaEditInputError('too-slow', TOO_SLOW_MESSAGE);
    return left;
  };
  await trimVideo(input, { startSeconds: cutSeconds, endSeconds: null }, async (after) => {
    await assertMediaEditPart(after, 'after');
    await consume.after(after);
  }, timeLeft());
  return trimVideo(input, { startSeconds: 0, endSeconds: cutSeconds }, async (before) => {
    await assertMediaEditPart(before, 'before');
    return consume.before(before);
  }, timeLeft());
}

/**
 * A part of a split must have a picture: its first frame is taken to see. A part cut where the
 * clip's sound outlasts its picture comes out with no video stream, or one ffmpeg finished with
 * no frame in it (review, 2026-12-02); either is no part.
 */
async function assertMediaEditPart(part: MediaEditOutput, side: 'before' | 'after'): Promise<void> {
  const leaseFd = openSync(part.path, 'r');
  try {
    await takeVideoFrame({ path: part.path, leaseFd }, { at: 'first' }, async () => undefined);
  } catch (error) {
    if (error instanceof MediaEditInputError) {
      throw new MediaEditInputError('out-of-range', `The part ${side} the cut has no picture. Split the clip at another point.`);
    }
    throw error;
  } finally {
    closeSync(leaseFd);
  }
}

/** A join takes at most this many clips (owner, 2026-12-01). */
export const MEDIA_EDIT_JOIN_MAX_CLIPS = 4;
/**
 * A join's time limit: up to four clips of 60 s (`joinEncodingFor` keeps that inside it). The run
 * worker starts a join only early enough in its invocation for this to end inside it
 * (`latestWorkflowUtilityStepStartMs`, workflow-utility-steps.ts).
 */
export const MEDIA_EDIT_JOIN_TIMEOUT_MS = 180_000;
/** The clips of a join together, staged at once: the scratch space holds one upload's worth. */
export const MEDIA_EDIT_JOIN_MAX_INPUT_BYTES = MEDIA_EDIT_MAX_INPUT_BYTES;
/** A join longer than one clip's cap is made with this long edge at most (`joinEncodingFor`). */
export const MEDIA_EDIT_JOIN_LONG_MAX_EDGE = 1280;
const AUDIO_SAMPLE_RATE = 48_000;
const STEREO = `aresample=${AUDIO_SAMPLE_RATE},aformat=sample_fmts=fltp:channel_layouts=stereo`;

export type MediaEditJoinEncoding = { maxEdge: number; preset: 'veryfast' | 'ultrafast'; crf: number };

/**
 * How a join is encoded, by the length it makes. Up to one clip's cap (60 s) it is made as a
 * trim is, at the long-edge cap with `veryfast`; longer, at 1280 with `ultrafast` (a little
 * more compression asked, as it makes larger files), so four clips of 60 s end inside
 * `MEDIA_EDIT_JOIN_TIMEOUT_MS`. Measured on one thread (2026-12-02): 60 s of 1080×1920 took
 * 21 s at 1920 with `veryfast` and 10 s at 1280 with `ultrafast`. A function's vCPU, shared
 * with the worker's other lane, and real footage can each be about twice as slow: 4 × 10 s × 4 =
 * 160 s for the longest join (review, 2026-12-02: `superfast`'s 12 s came to 192 s).
 */
export function joinEncodingFor(totalSeconds: number): MediaEditJoinEncoding {
  return totalSeconds <= MEDIA_EDIT_MAX_INPUT_SECONDS
    ? { maxEdge: MEDIA_EDIT_MAX_EDGE, preset: 'veryfast', crf: 20 }
    : { maxEdge: MEDIA_EDIT_JOIN_LONG_MAX_EDGE, preset: 'ultrafast', crf: 23 };
}

/** The frame a join's clips are fitted to: the first clip's size, never above the long-edge cap. */
export type MediaEditFrame = { width: number; height: number; frameRate: number };

/**
 * The first clip's size inside `maxEdge` with even sides, and its frame rate held to 12-60 fps
 * (30 when ffmpeg reads none). Clips made by different models differ in both.
 */
export function joinFrameFor(
  first: Pick<MediaEditProbe, 'width' | 'height' | 'frameRate'>,
  maxEdge: number = MEDIA_EDIT_MAX_EDGE,
): MediaEditFrame {
  const width = first.width && first.width > 0 ? first.width : 1080;
  const height = first.height && first.height > 0 ? first.height : 1920;
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  const even = (value: number) => Math.max(2, Math.floor((value * scale) / 2) * 2);
  const rate = first.frameRate && first.frameRate > 0 ? Math.min(60, Math.max(12, first.frameRate)) : 30;
  return { width: even(width), height: even(height), frameRate: Math.round(rate * 1000) / 1000 };
}

export type MediaEditJoinClip = { path: string; durationSeconds: number; hasAudio: boolean };

/** How a clip of another shape takes the frame: whole, with black bars (`fit`), or cropped to fill it (`fill`). */
export type MediaEditJoinFit = 'fit' | 'fill';

/**
 * The clips one after another, in the order given: each fitted inside the frame without
 * stretching (black bars where its shape differs), at the frame's rate, its sound at 48 kHz
 * stereo or silence where it has none, each held to its own measured length so sound and
 * picture stay together across the cuts.
 */
export function buildJoinArgs(
  clips: readonly MediaEditJoinClip[],
  outputPath: string,
  frame: MediaEditFrame,
  fit: MediaEditJoinFit = 'fit',
  encoding: Pick<MediaEditJoinEncoding, 'preset' | 'crf'> = { preset: 'veryfast', crf: 20 },
): string[] {
  const inputs = clips.flatMap((clip) => [...LOCAL_VIDEO_INPUT_OPTIONS, '-i', clip.path]);
  const shape = fit === 'fill'
    ? `scale=${frame.width}:${frame.height}:force_original_aspect_ratio=increase,crop=${frame.width}:${frame.height}`
    : `scale=${frame.width}:${frame.height}:force_original_aspect_ratio=decrease,pad=${frame.width}:${frame.height}:(ow-iw)/2:(oh-ih)/2:color=black`;
  const parts = clips.map((clip, index) => {
    const seconds = formatMediaEditSeconds(Math.min(clip.durationSeconds, MEDIA_EDIT_MAX_INPUT_SECONDS));
    // A picture that ends before its sound needs no padding: `concat` starts the next clip after
    // the longer of the two, and the last frame shows until then.
    const video = `[${index}:v:0]${shape},setsar=1,fps=${frame.frameRate},format=yuv420p,`
      + `trim=duration=${seconds},setpts=PTS-STARTPTS[v${index}]`;
    const audio = clip.hasAudio
      ? `[${index}:a:0]${STEREO},atrim=duration=${seconds},apad=whole_dur=${seconds},asetpts=PTS-STARTPTS[a${index}]`
      : `anullsrc=r=${AUDIO_SAMPLE_RATE}:cl=stereo,atrim=duration=${seconds}[a${index}]`;
    return `${video};${audio}`;
  });
  const concat = `${clips.map((_, index) => `[v${index}][a${index}]`).join('')}concat=n=${clips.length}:v=1:a=1[v][a]`;
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error',
    ...inputs,
    '-filter_complex', `${parts.join(';')};${concat}`,
    '-map', '[v]', '-map', '[a]',
    '-c:v', 'libx264', '-preset', encoding.preset, '-crf', String(encoding.crf), '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k',
    '-map_metadata', '-1',
    '-movflags', '+faststart',
    '-f', 'mp4',
    '-y', outputPath,
  ];
}

/** A staged clip of a join, with what its probe read of it. */
export type MediaEditJoinInput = MediaEditInput & { probe: MediaEditProbe };

/** Two to four staged clips as one MP4, in the order given, fitted to the first. */
export async function joinVideos<T>(
  clips: readonly MediaEditJoinInput[],
  consume: (joined: MediaEditOutput) => Promise<T>,
  fit: MediaEditJoinFit = 'fit',
): Promise<T> {
  if (clips.length < 2 || clips.length > MEDIA_EDIT_JOIN_MAX_CLIPS) {
    throw new MediaEditInputError('out-of-range', `A join takes 2 to ${MEDIA_EDIT_JOIN_MAX_CLIPS} clips.`);
  }
  const parts = clips.map((clip) => ({
    path: clip.path,
    durationSeconds: Math.min(clip.probe.durationSeconds ?? MEDIA_EDIT_MAX_INPUT_SECONDS, MEDIA_EDIT_MAX_INPUT_SECONDS),
    hasAudio: clip.probe.hasAudio,
  }));
  const encoding = joinEncodingFor(parts.reduce((total, part) => total + part.durationSeconds, 0));
  const frame = joinFrameFor(clips[0]!.probe, encoding.maxEdge);
  const bytes = clips.every((clip) => typeof clip.bytes === 'number')
    ? clips.reduce((total, clip) => total + (clip.bytes ?? 0), 0)
    : undefined;
  return withOutputFile(
    {
      contentType: 'video/mp4',
      extension: 'mp4',
      maxBytes: clipOutputBudgetBytes(bytes),
      timeoutMs: MEDIA_EDIT_JOIN_TIMEOUT_MS,
      tooSlowMessage: 'These clips took too long to join. Join fewer or shorter clips.',
    },
    (outputPath) => buildJoinArgs(parts, outputPath, frame, fit, encoding),
    clips,
    consume,
  );
}

/** Whether a track takes the clip's sound's place or plays over it. */
export type MediaEditAudioMode = 'replace' | 'mix';

export type MediaEditAudioTrackOptions = {
  /** The clip's measured length, which the result keeps. */
  clipSeconds: number;
  clipHasAudio: boolean;
  mode: MediaEditAudioMode;
  /** Repeat a track shorter than the clip until the clip ends; otherwise silence follows it. */
  loop: boolean;
  /** The track's volume, 0 to 2 (1 as it is). */
  trackVolume: number;
};

/**
 * The clip with a track as its sound, or over its own sound, cut to the clip's length. The
 * picture is re-encoded at the long-edge cap, as a trim's is; the track is read as a track
 * container only (TRACK_DEMUXERS).
 */
export function buildAudioTrackArgs(
  clipPath: string,
  trackPath: string,
  outputPath: string,
  options: MediaEditAudioTrackOptions,
): string[] {
  const seconds = formatMediaEditSeconds(Math.min(options.clipSeconds, MEDIA_EDIT_MAX_INPUT_SECONDS));
  const volume = (Number.isFinite(options.trackVolume) ? Math.min(2, Math.max(0, options.trackVolume)) : 1).toFixed(2);
  // A track is repeated inside the graph (`aloop`, at most the cap's worth of samples held), never
  // with `-stream_loop`: ffmpeg 6 does not exit when a looped input's end falls on the cut, as it
  // does whenever the clip is a whole number of plays of the track. Cut to the clip's length,
  // then padded with silence where the track (played once) is shorter.
  const repeat = options.loop ? `,aloop=loop=-1:size=${MEDIA_EDIT_MAX_INPUT_SECONDS * AUDIO_SAMPLE_RATE}` : '';
  const track = `[1:a:0]${STEREO}${repeat},volume=${volume},atrim=duration=${seconds},apad=whole_dur=${seconds}[t]`;
  const sound = options.mode === 'mix' && options.clipHasAudio
    ? `[0:a:0]${STEREO},atrim=duration=${seconds},apad=whole_dur=${seconds}[c];[c][t]amix=inputs=2:duration=first:normalize=0[a]`
    : '[t]anull[a]';
  return [
    '-hide_banner', '-nostdin', '-loglevel', 'error',
    ...LOCAL_VIDEO_INPUT_OPTIONS, '-i', clipPath,
    '-protocol_whitelist', 'file', '-format_whitelist', TRACK_DEMUXERS, '-i', trackPath,
    '-filter_complex', `[0:v:0]${buildEdgeCapScaleFilter()}[v];${track};${sound}`,
    '-map', '[v]', '-map', '[a]',
    '-t', seconds,
    '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '192k',
    '-map_metadata', '-1',
    '-movflags', '+faststart',
    '-f', 'mp4',
    '-y', outputPath,
  ];
}

/** A staged clip with a staged track as its sound, or over it, as an MP4. */
export async function addAudioTrack<T>(
  clip: MediaEditInput,
  track: MediaEditInput,
  options: MediaEditAudioTrackOptions,
  consume: (made: MediaEditOutput) => Promise<T>,
): Promise<T> {
  const bytes = typeof clip.bytes === 'number' && typeof track.bytes === 'number' ? clip.bytes + track.bytes : undefined;
  return withOutputFile(
    { contentType: 'video/mp4', extension: 'mp4', maxBytes: clipOutputBudgetBytes(bytes), timeoutMs: MEDIA_EDIT_CLIP_TIMEOUT_MS },
    (outputPath) => buildAudioTrackArgs(clip.path, track.path, outputPath, options),
    [clip, track],
    consume,
  );
}

/** What ffmpeg reads of a track: a sound stream and its length. */
export function assertMediaEditTrack(probe: MediaEditProbe): void {
  if (!probe.hasAudio) {
    throw new MediaEditInputError('unreadable', 'This track has no sound ffmpeg can read. Upload it again or make it again.');
  }
}

/**
 * An output as a Blob read from its file as it is sent, rather than copied into memory first.
 * A Blob, never a Buffer: supabase-js stringifies a Buffer (AGENTS.md).
 */
export function mediaEditOutputBlob(output: MediaEditOutput): Promise<Blob> {
  return openAsBlob(output.path, { type: output.contentType });
}

/** What a staged file is, in the words a creator is told about it. */
type StagedMediaKind = 'video' | 'audio' | 'image';
const MEDIA_NOUN: Record<StagedMediaKind, string> = { video: 'clip', audio: 'track', image: 'picture' };
/** A track's cap: an audio upload's (workflow-asset-upload-sign.ts), and a staged track's. */
export const MEDIA_EDIT_MAX_TRACK_BYTES = MAX_REMOTE_MEDIA_BYTES.audio;

/**
 * A clip, a track or a picture of the account's own, staged to the server's scratch space for the callback:
 * one in a bucket under the account's folder, never anything else a graph or a request names,
 * and no larger than an upload of its kind may be, or than `maxBytes` when the caller holds
 * several files to a budget of their own. It is streamed to disk through a short-lived link from
 * the project's own storage host, in room for the file's real size.
 */
export async function withOwnedStoredMedia<T>(
  params: {
    supabase: SupabaseClient;
    userId: string;
    link: string;
    allowedBuckets: readonly string[];
    kind: StagedMediaKind;
    /** A budget tighter than the kind's own cap, for one file of several. */
    maxBytes?: number;
    /** What to say when the file is over `maxBytes`. */
    overBudgetMessage?: string;
  },
  work: (input: MediaEditInput) => Promise<T>,
): Promise<T> {
  const noun = MEDIA_NOUN[params.kind];
  const kindCap = MAX_REMOTE_MEDIA_BYTES[params.kind];
  const capMessage = params.kind === 'video'
    ? `Clips of up to ${Math.floor(kindCap / 1024 / 1024)} MB can be edited.`
    : `${params.kind === 'audio' ? 'Tracks' : 'Pictures'} of up to ${Math.floor(kindCap / 1024 / 1024)} MB can be used.`;
  const location = getUserOwnedStoredMediaLocation(params.link, params.userId, { allowedBuckets: params.allowedBuckets });
  if (!location) {
    throw new MediaEditInputError('not-owned', `This ${noun} is not one of your files. Connect a ${noun} you uploaded or made.`);
  }
  const bucket = params.supabase.storage.from(location.bucket);
  const { data: info, error: infoError } = await bucket.info(location.filePath);
  if (infoError || !info) {
    // Gone from storage is the file's; anything else is storage's, and is tried again.
    if (infoError && /not.?found|404/i.test(`${infoError.message ?? ''} ${(infoError as { status?: unknown }).status ?? ''}`)) {
      throw new MediaEditInputError('unreadable', `This ${noun} is no longer in your files. Upload it again or make it again.`);
    }
    throw new Error(`The ${noun} could not be found in storage: ${infoError?.message ?? 'no details'}`);
  }
  if (typeof info.size === 'number' && info.size > kindCap) {
    throw new MediaEditInputError('too-large', capMessage);
  }
  if (typeof info.size === 'number' && typeof params.maxBytes === 'number' && info.size > params.maxBytes) {
    throw new MediaEditInputError('too-large', params.overBudgetMessage ?? capMessage);
  }
  const { data: signed, error: signError } = await bucket.createSignedUrl(location.filePath, STAGING_LINK_SECONDS);
  if (signError || !signed?.signedUrl) {
    throw new Error(`The ${noun} could not be linked for staging: ${signError?.message ?? 'no link'}`);
  }
  let staged: Awaited<ReturnType<typeof stageAllowlistedRemoteMedia>>;
  try {
    // Staged in room for the file storage says it is, not for the largest file there could be:
    // the scratch space is shared with everything else the instance serves.
    staged = await stageAllowlistedRemoteMedia({
      url: signed.signedUrl,
      kind: params.kind,
      ...(typeof info.size === 'number' && info.size > 0
        ? { maxBytes: info.size }
        // No size from storage: no more than the budget left (the kind's own cap otherwise).
        : typeof params.maxBytes === 'number' ? { maxBytes: Math.max(1, Math.min(params.maxBytes, kindCap)) } : {}),
    });
  } catch (error) {
    // The host is the project's own, so a refusal is the file's, unless storage answered busy.
    const status = error instanceof RemoteMediaSecurityError ? error.status : null;
    if (error instanceof RemoteMediaSecurityError && !(status !== null && (status >= 500 || status === 429 || status === 408))) {
      throw new MediaEditInputError(
        /exceeds the allowed size/.test(error.message) ? 'too-large' : 'unreadable',
        /exceeds the allowed size/.test(error.message)
          // Over the budget left when storage gave no size, so that was the limit it was held to.
          ? (typeof info.size !== 'number' && typeof params.maxBytes === 'number' ? params.overBudgetMessage ?? capMessage : capMessage)
          : `This ${noun} could not be read. Upload it again or make it again.`,
      );
    }
    throw error;
  }
  try {
    // Its real size where storage gave none, so a join counts it against the budget left.
    const bytes = typeof info.size === 'number' && info.size > 0
      ? info.size
      : await stat(staged.filePath).then((file) => file.size, () => undefined);
    return await work({
      path: staged.filePath,
      leaseFd: staged.readerLeaseFd,
      ...(typeof bytes === 'number' && bytes > 0 ? { bytes } : {}),
    });
  } finally {
    await staged.cleanup();
  }
}

/** A clip of the account's own, staged for the callback (`withOwnedStoredMedia`). */
export async function withOwnedStoredClip<T>(
  params: { supabase: SupabaseClient; userId: string; link: string; allowedBuckets: readonly string[]; maxBytes?: number; overBudgetMessage?: string },
  work: (input: MediaEditInput) => Promise<T>,
): Promise<T> {
  return withOwnedStoredMedia({ ...params, kind: 'video' }, work);
}
