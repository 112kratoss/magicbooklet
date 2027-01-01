import 'server-only';

import { spawn, type ChildProcess } from 'node:child_process';

import { createCanvas } from '@napi-rs/canvas';
import { EncodedPacketSink, FilePathSource, Input, MP3 } from 'mediabunny';

import { logBackendWarning } from '@/lib/backend-logger';
import sharp from '@/lib/image-decoder';
import { LOCAL_VIDEO_INPUT_OPTIONS, REFERENCE_MEDIA_DEMUXERS, VIDEO_DEMUXERS } from '@/lib/media-demuxers';
import { FILM_FILE_FORMATS, whyNotShownHere } from '@/lib/video-edit-film-sources';
import type { EditPicture } from '@/lib/video-edit-paint';
import { createSoundReader, twoChannels } from '@/lib/video-edit-sound';
import { getFfmpegPath } from '@/lib/video-poster';

/**
 * What a film is made of, read on the server as the page reads it: the picture of a clip that is on at
 * each moment, a still, a part of a sound. The browser's decoders are ffmpeg here, and every rule about
 * which picture and which sample is the page's own (`framesOf` and `readSound` in video-edit-media.ts).
 */

/** A file in the server's scratch space, and the lease its workspace holds while ffmpeg reads it. */
export interface FilmFile {
  path: string;
  leaseFd: number;
}

/** ffmpeg takes a few hundredths of a second over a picture. One that is stuck would hold the film until the platform ends the whole function. */
const READER_WAIT_MS = 30_000;

/** The pauses before a workspace that was busy is cleared again. */
const CLEAR_AGAIN_MS = [20, 100, 400, 1_000] as const;

/**
 * Gives a workspace's room back. One is busy for a moment where another that is being made looks at it just as it
 * is let go of (`outstandingCapacity`, staging-workspace.ts), or where a program still has its lease. What it held
 * is done with by then, so that is no reason to lose a film. Where it stays busy, the next sweep clears it.
 */
export async function clearWorkspace({ cleanup }: { cleanup(): Promise<void> }): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      return await cleanup();
    } catch (error) {
      if ((error as { code?: unknown }).code !== 'EBUSY') throw error;
      const wait = CLEAR_AGAIN_MS[tries];
      if (wait === undefined) return logBackendWarning('film_workspace_left_to_the_sweep', { error });
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/** Something in the film that only its creator's own computer can make, or that is more than there is room for here: known once its files were opened. */
export class FilmRefusedByFiles extends Error {
  constructor(readonly why: 'not_made_here' | 'too_heavy', message: string) {
    super(message);
    this.name = 'FilmRefusedByFiles';
  }
}

/**
 * ffmpeg keeps some pictures for every thread it decodes with, and takes as many threads as the machine has:
 * with two, a clip of 1080p takes some 140 MB for 240, and no more time: its pictures are drawn one by one.
 */
const DECODER_THREADS = ['-filter_threads', '1', '-threads', '2'] as const;

const open = (path: string): Input => new Input({ source: new FilePathSource(path), formats: FILM_FILE_FORMATS });

/** How long a file is, as a browser says it. */
export async function fileSeconds({ path }: FilmFile): Promise<number> {
  const input = open(path);
  try {
    return await input.computeDuration();
  } finally {
    input.dispose();
  }
}

const asPicture = (canvas: unknown, width: number, height: number): EditPicture => ({ image: canvas as EditPicture['image'], width, height });

/** A still as it is looked at: turned as its camera was held, in the colours of a screen. */
export async function readStill({ path }: FilmFile): Promise<EditPicture> {
  const { data, info: { width, height } } = await sharp(path).rotate().toColourspace('srgb').ensureAlpha().raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
  return pictureOf(data, width, height);
}

/** A plain colour, which has no file. */
export function plainColour(ink: string): EditPicture {
  const canvas = createCanvas(64, 36);
  const context = canvas.getContext('2d');
  context.fillStyle = ink;
  context.fillRect(0, 0, 64, 36);
  return asPicture(canvas, 64, 36);
}

function pictureOf(pixels: Uint8Array, width: number, height: number): EditPicture {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  const picture = context.createImageData(width, height);
  picture.data.set(pixels);
  context.putImageData(picture, 0, 0);
  return asPicture(canvas, width, height);
}

/**
 * Reads what an ffmpeg gives, by parts as they come, and never waits on one that is stuck. `input` is what it
 * reads on its own input; a file it reads from the scratch space comes with the lease its workspace holds.
 */
function readerOf(args: string[], { leaseFd, input }: { leaseFd?: number; input?: Uint8Array }): { parts(): Promise<Buffer | null>; close(): Promise<void>; ended(): Promise<{ failed: string | null; said: string }> } {
  const reader: ChildProcess = spawn(getFfmpegPath(), ['-hide_banner', ...(input ? [] : ['-nostdin']), '-loglevel', 'error', ...args, 'pipe:1'], { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe', ...(leaseFd === undefined ? [] : [leaseFd])] });
  if (input) {
    // One that ends early closes it under whoever writes: its own words say why.
    reader.stdin!.on('error', () => {});
    reader.stdin!.end(input);
  }
  let said = '';
  reader.stderr!.on('data', (chunk: Buffer) => { said = (said + chunk.toString('utf8')).slice(-2000); });
  let broken: Error | null = null;
  reader.on('error', (error) => { broken = error; });
  const closed = new Promise<number | null>((resolve) => reader.on('close', resolve));
  const parts = reader.stdout![Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  return {
    async parts() {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`ffmpeg read nothing for ${READER_WAIT_MS} ms.`)), READER_WAIT_MS); });
      try {
        return (await Promise.race([parts.next(), late])).value ?? null;
      } finally {
        clearTimeout(timer);
      }
    },
    /** What went wrong, once everything was read, null where nothing did; and what it said, which may be of a picture it left out. */
    async ended() {
      const code = await closed;
      return { failed: broken?.message ?? (code === 0 ? null : said || `ffmpeg exited with code ${code}`), said };
    },
    async close() {
      // What is left of it is read by nobody: until its pipe is let go, it is never told to have ended.
      reader.stdout!.destroy();
      reader.kill('SIGKILL');
      await closed;
    },
  };
}

interface ClipFacts {
  width: number;
  height: number;
  /** When each of its pictures is shown, in the order they are. */
  times: number[];
  /** How its colours are written. A clip that does not say is read as HD whatever its size, as Chrome's decoder reads it. */
  matrix: 'bt709' | 'smpte170m';
  fullRange: boolean;
}

async function clipFacts({ path }: FilmFile): Promise<ClipFacts> {
  const input = open(path);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error('A clip has no pictures.');
    const notShownHere = await whyNotShownHere(track);
    if (notShownHere) throw new FilmRefusedByFiles('not_made_here', notShownHere);
    const times: number[] = [];
    for await (const packet of new EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) times.push(packet.timestamp);
    if (times.length === 0) throw new Error('A clip has no pictures.');
    const { matrix, fullRange } = await track.getColorSpace();
    return {
      width: track.displayWidth, height: track.displayHeight, times: times.sort((one, other) => one - other),
      matrix: matrix === 'smpte170m' || matrix === 'bt470bg' ? 'smpte170m' : 'bt709', fullRange: fullRange === true,
    };
  } finally {
    input.dispose();
  }
}

/** Which of a clip's pictures is on at a moment. One that falls on the edge of a picture is that picture's, not the one before it. */
export function pictureOnAt(times: readonly number[], moment: number): number {
  const time = Math.max(times[0], moment + 0.002);
  let [low, high] = [0, times.length - 1];
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (times[middle] <= time) low = middle;
    else high = middle - 1;
  }
  return low;
}

export interface ClipPictures {
  /** The picture at the next of the moments. It is drawn over by the one after it. */
  next(): Promise<EditPicture>;
  /** How large its pictures are, in points. */
  points: number;
  close(): Promise<void>;
}

/** A clip's pictures at these moments, which never go back. */
export async function readClip(file: FilmFile, moments: readonly number[]): Promise<ClipPictures> {
  const { width, height, times, matrix, fullRange } = await clipFacts(file);
  const wanted = moments.map((moment) => pictureOnAt(times, moment));
  const first = wanted[0];
  const reader = readerOf([
    // Half way between two pictures, so that a moment written a little off is never the other one. By the
    // file's own times: without being told so, ffmpeg counts from where a file that begins later than 0 begins.
    ...(first === 0 ? [] : ['-seek_timestamp', '1', '-ss', ((times[first - 1] + times[first]) / 2).toFixed(6)]),
    ...DECODER_THREADS, ...LOCAL_VIDEO_INPUT_OPTIONS, '-i', file.path, '-map', '0:v:0', '-an', '-fps_mode', 'passthrough',
    '-vf', `scale=${width}:${height}:in_color_matrix=${matrix}:in_range=${fullRange ? 'full' : 'tv'}:out_range=full:flags=bilinear+accurate_rnd+full_chroma_int,format=rgba`,
    '-f', 'rawvideo',
  ], file);
  const bytes = width * height * 4;
  const canvas = createCanvas(width, height);
  const context = canvas.getContext('2d');
  const picture = context.createImageData(width, height);
  let [at, turn] = [first - 1, 0];
  let left: Buffer | null = null;
  /** The next picture of the clip into `picture`, or false where there is none. */
  const read = async (): Promise<boolean> => {
    for (let filled = 0; filled < bytes;) {
      const part: Buffer | null = left ?? (await reader.parts());
      if (!part) return false;
      const taken = Math.min(part.length, bytes - filled);
      picture.data.set(part.subarray(0, taken), filled);
      filled += taken;
      left = taken < part.length ? part.subarray(taken) : null;
    }
    at += 1;
    return true;
  };
  return {
    points: width * height,
    async next() {
      const index = wanted[Math.min(turn++, wanted.length - 1)];
      const before = at;
      while (at < index && (await read()));
      if (at < index) {
        // A clip that ends sooner than it says stands on its last picture, as it does on the page. One whose
        // decoder broke off, or that lost pictures on the way, is not that clip: a film of it would stand still.
        const { failed, said } = await reader.ended();
        if (failed || said || at < first) throw new Error(`A clip could not be read: ${failed || said || 'it has no picture there'}`);
      }
      if (at !== before) context.putImageData(picture, 0, 0);
      return asPicture(canvas, width, height);
    },
    close: reader.close,
  };
}

/** A part of a file's sound as plain samples at `rate`, a left and a right channel. Null where it has none. */
export async function readSound(file: FilmFile, from: number, to: number, rate: number): Promise<Float32Array[] | null> {
  const input = open(file.path);
  let own: { channels: number; rate: number; byItsOwnTimes: boolean } | null;
  try {
    const track = await input.getPrimaryAudioTrack();
    own = track && { channels: track.numberOfChannels, rate: track.sampleRate, byItsOwnTimes: (await input.getFormat()) !== MP3 };
  } finally {
    input.dispose();
  }
  if (!own) return null;
  const { channels } = own;
  // At the same rate every sample is one of the file's: a piece that goes on from another then does so to the sample.
  const samples = createSoundReader({ channels: 2, from: own.rate === rate ? Math.round(from * rate) : from * own.rate, pace: own.rate / rate, length: Math.max(1, Math.round((to - from) * rate)) });
  // By the file's own times and from 0 on, so that its first sample is the one at 0: a sound that begins later has its
  // silence. Not for an MP3, which never does: what its encoder put before the sound is left out either way, and its
  // times count that as silence, a fortieth of a second of it.
  const reader = readerOf([
    ...(own.byItsOwnTimes ? ['-copyts'] : []), '-protocol_whitelist', 'file', '-format_whitelist', REFERENCE_MEDIA_DEMUXERS, '-i', file.path, '-map', '0:a:0', '-vn',
    '-af', `aresample=async=1:first_pts=0,atrim=end=${(to + 0.1).toFixed(3)}`, '-ac', String(channels), '-ar', String(own.rate), '-f', 'f32le',
  ], file);
  try {
    const whole = channels * 4;
    let at = 0;
    let left: Buffer = Buffer.alloc(0);
    for (let part = await reader.parts(); part; part = await reader.parts()) {
      const bytes = left.length > 0 ? Buffer.concat([left, part]) : part;
      const count = Math.floor(bytes.length / whole);
      const sides = Array.from({ length: channels }, () => new Float32Array(count));
      for (let index = 0, offset = 0; index < count; index++) for (let channel = 0; channel < channels; channel++, offset += 4) sides[channel][index] = bytes.readFloatLE(offset);
      if (count > 0) samples.take(at, twoChannels(sides));
      at += count;
      left = bytes.subarray(count * whole);
    }
    const { failed } = await reader.ended();
    if (failed) throw new Error(`A sound could not be read: ${failed}`);
    return samples.finish();
  } catch (error) {
    await reader.close();
    throw error;
  }
}

/** A piece's pictures as they go one after another, still packed, by parts. It is read as it is given: nothing of it lies on the disk. */
export async function* packedPictures(piece: Uint8Array): AsyncGenerator<Buffer> {
  const reader = readerOf(['-protocol_whitelist', 'pipe', '-format_whitelist', VIDEO_DEMUXERS, '-i', 'pipe:0', '-map', '0:v:0', '-c', 'copy', '-bsf:v', 'h264_mp4toannexb', '-f', 'h264'], { input: piece });
  try {
    let isEmpty = true;
    for (let part = await reader.parts(); part; part = await reader.parts()) {
      isEmpty = false;
      yield part;
    }
    // It is this server's own: one that is not read to its end without a word is broken, and would leave a hole in the film.
    const { failed, said } = await reader.ended();
    if (failed || said || isEmpty) throw new Error(`A piece of the film could not be read: ${failed || said || 'there is no picture in it'}`);
  } finally {
    await reader.close();
  }
}
