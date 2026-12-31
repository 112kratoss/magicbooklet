import 'server-only';

import { spawn, type ChildProcess } from 'node:child_process';

import { createCanvas } from '@napi-rs/canvas';
import { ALL_FORMATS, EncodedPacketSink, FilePathSource, Input } from 'mediabunny';

import sharp from '@/lib/image-decoder';
import { LOCAL_VIDEO_INPUT_OPTIONS, REFERENCE_MEDIA_DEMUXERS } from '@/lib/media-demuxers';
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

const open = (path: string): Input => new Input({ source: new FilePathSource(path), formats: ALL_FORMATS });

/** How long a file is, as a browser says it. */
export async function fileSeconds({ path }: FilmFile): Promise<number> {
  const input = open(path);
  try {
    return await input.computeDuration();
  } finally {
    input.dispose();
  }
}

/** How many pictures a second a clip has, on the average. 0 where it cannot be told. */
export async function filePicturesASecond({ path }: FilmFile): Promise<number> {
  const input = open(path);
  try {
    const track = await input.getPrimaryVideoTrack();
    return (await track?.computePacketStats(100, { metadataOnly: true }))?.averagePacketRate ?? 0;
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

/** Reads what a program says on its way out, by parts as they come, and never waits on one that is stuck. */
function readerOf(args: string[], { leaseFd }: FilmFile): { parts(): Promise<Buffer | null>; close(): Promise<void>; ended(): Promise<string | null> } {
  const reader: ChildProcess = spawn(getFfmpegPath(), ['-hide_banner', '-nostdin', '-loglevel', 'error', ...args, 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe', leaseFd] });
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
    /** What went wrong, once everything was read. Null where nothing did. */
    async ended() {
      const code = await closed;
      return broken?.message ?? (code === 0 ? null : said || `ffmpeg exited with code ${code}`);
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
  close(): Promise<void>;
}

/** A clip's pictures at these moments, which never go back. */
export async function readClip(file: FilmFile, moments: readonly number[]): Promise<ClipPictures> {
  const { width, height, times, matrix, fullRange } = await clipFacts(file);
  const wanted = moments.map((moment) => pictureOnAt(times, moment));
  const first = wanted[0];
  const reader = readerOf([
    // Half way between two pictures, so that a moment written a little off is never the other one.
    ...(first === 0 ? [] : ['-ss', ((times[first - 1] + times[first]) / 2).toFixed(6)]),
    ...LOCAL_VIDEO_INPUT_OPTIONS, '-i', file.path, '-map', '0:v:0', '-an', '-fps_mode', 'passthrough',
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
    async next() {
      const index = wanted[Math.min(turn++, wanted.length - 1)];
      const before = at;
      while (at < index && (await read()));
      // A clip that ends sooner than it says stands on its last picture, as it does on the page.
      if (at < first) throw new Error(`A clip could not be read: ${(await reader.ended()) ?? 'it has no picture there'}`);
      if (at !== before) context.putImageData(picture, 0, 0);
      return asPicture(canvas, width, height);
    },
    close: reader.close,
  };
}

/** A part of a file's sound as plain samples at `rate`, a left and a right channel. Null where it has none. */
export async function readSound(file: FilmFile, from: number, to: number, rate: number): Promise<Float32Array[] | null> {
  const input = open(file.path);
  let own: { channels: number; rate: number } | null;
  try {
    const track = await input.getPrimaryAudioTrack();
    own = track && { channels: track.numberOfChannels, rate: track.sampleRate };
  } finally {
    input.dispose();
  }
  if (!own) return null;
  const { channels } = own;
  // At the same rate every sample is one of the file's: a piece that goes on from another then does so to the sample.
  const samples = createSoundReader({ channels: 2, from: own.rate === rate ? Math.round(from * rate) : from * own.rate, pace: own.rate / rate, length: Math.max(1, Math.round((to - from) * rate)) });
  // From the file's own beginning, so that its first sample is the one at 0: a sound that begins later has its silence.
  const reader = readerOf([
    '-protocol_whitelist', 'file', '-format_whitelist', REFERENCE_MEDIA_DEMUXERS, '-i', file.path, '-map', '0:a:0', '-vn', '-t', (to + 0.1).toFixed(3),
    '-af', 'aresample=async=1:first_pts=0', '-ac', String(channels), '-ar', String(own.rate), '-f', 'f32le',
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
    const wrong = await reader.ended();
    if (wrong) throw new Error(`A sound could not be read: ${wrong}`);
    return samples.finish();
  } catch (error) {
    await reader.close();
    throw error;
  }
}
