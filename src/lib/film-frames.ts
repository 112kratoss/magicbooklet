import 'server-only';

import { spawn } from 'node:child_process';

import { getFfmpegPath } from '@/lib/video-poster';
import { withVideoInputFile } from '@/lib/video-rendition';

/**
 * Stills of a finished film at a steady beat, for a model that reads pictures and no film. They are kept in memory and
 * sent inside the ask, as data: nothing is stored.
 */

/** A still of a film: when it is, and the picture as a JPEG data link. */
export type FilmFrame = Readonly<{ at: number; url: string }>;

/** A fight cuts about twice a second: fewer stills would miss a shot whole. */
export const FILM_FRAMES_PER_SECOND = 3;
/** What a face a third of the picture high can still be told apart at. */
const FRAME_WIDTH = 640;
/** More than any clip a template makes: a link that answers with more is not one of them. */
const MOST_FILM_BYTES = 300 * 1024 * 1024;
/** Of all the stills together: 45 seconds are about 8 MB. */
const MOST_FRAME_BYTES = 60 * 1024 * 1024;

export function filmFrameArgs(inputPath: string): string[] {
  return [
    '-hide_banner', '-loglevel', 'error', '-nostdin', '-i', inputPath, '-map', '0:v:0', '-an', '-sn',
    '-vf', `fps=${FILM_FRAMES_PER_SECOND}:round=up,scale=${FRAME_WIDTH}:-2`, '-c:v', 'mjpeg', '-q:v', '4', '-f', 'image2pipe', 'pipe:1',
  ];
}

const JPEG_START = Buffer.from([0xff, 0xd8, 0xff]);
const JPEG_END = Buffer.from([0xff, 0xd9]);

/** One JPEG after another as they come out of ffmpeg. Inside one, the byte before D9 is never FF: it is written as FF00. */
export function splitJpegs(stream: Buffer): Buffer[] {
  const pictures: Buffer[] = [];
  for (let from = stream.indexOf(JPEG_START); from >= 0;) {
    const end = stream.indexOf(JPEG_END, from + JPEG_START.length);
    if (end < 0) break;
    pictures.push(stream.subarray(from, end + JPEG_END.length));
    from = stream.indexOf(JPEG_START, end + JPEG_END.length);
  }
  return pictures;
}

async function readStills(inputPath: string, signal: AbortSignal, leaseFd: number): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const child = spawn(getFfmpegPath(), filmFrameArgs(inputPath), { stdio: ['ignore', 'pipe', 'pipe', leaseFd], signal, killSignal: 'SIGKILL' });
    const pieces: Buffer[] = [];
    let bytes = 0;
    let said = '';
    child.stdout!.on('data', (piece: Buffer) => {
      bytes += piece.length;
      if (bytes > MOST_FRAME_BYTES) child.kill('SIGKILL');
      else pieces.push(piece);
    });
    child.stderr!.on('data', (piece: Buffer) => { said = `${said}${piece.toString('utf8')}`.slice(-500); });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(Buffer.concat(pieces)) : reject(new Error(`The film's stills could not be read (exit ${code ?? 'killed'}): ${said}`))));
  });
}

/** Every still of the film at this address, in order. */
export async function readFilmFrames(filmUrl: string, deadlineMs: number): Promise<FilmFrame[]> {
  const signal = AbortSignal.timeout(Math.max(1, deadlineMs));
  const response = await fetch(filmUrl, { signal });
  if (!response.ok) throw new Error(`The film could not be read (${response.status}).`);
  if (Number(response.headers.get('content-length') ?? 0) > MOST_FILM_BYTES) throw new Error('The film is too large to look at.');
  const stills = await withVideoInputFile(await response.blob(), (inputPath, _bytes, leaseFd) => readStills(inputPath, signal, leaseFd));
  return splitJpegs(stills).map((picture, index) => ({ at: index / FILM_FRAMES_PER_SECOND, url: `data:image/jpeg;base64,${picture.toString('base64')}` }));
}
