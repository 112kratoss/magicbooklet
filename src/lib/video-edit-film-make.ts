import 'server-only';

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { open, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

import { createCanvas } from '@napi-rs/canvas';

import { mediaEncoderCommand } from '@/lib/media-encoder-limit';
import { createMediaScratchWorkspace } from '@/lib/staging-workspace';
import { cardInk, sourceKey, type VideoEditDoc, type VideoEditSource } from '@/lib/video-edit-doc';
import { filmReads, filmToWrite, planEditExport, type EditExportPlan, type EditExportSettings } from '@/lib/video-edit-export-plan';
import { fileSeconds, plainColour, readClip, readSound, readStill, type ClipPictures, type FilmFile } from '@/lib/video-edit-film-files';
import type { EditLookMaker } from '@/lib/video-edit-look';
import { finishMix, lieOf, SOUND_RATE, soundsOf } from '@/lib/video-edit-mix';
import { settleSources } from '@/lib/video-edit-ops';
import { createEditPainter, type EditPicture } from '@/lib/video-edit-paint';
import { playSound, softenEnds } from '@/lib/video-edit-sound';
import { itemsAt, planOnPictures, planVideoEdit, screenAt, type VideoEditPlan } from '@/lib/video-edit-time';
import { getFfmpegPath } from '@/lib/video-poster';

/**
 * Makes an edit's film without a browser. Its clips are read and its file is written by ffmpeg, and
 * every picture between the two is drawn by the painter the page draws with (video-edit-paint.ts), on a
 * canvas of the same engine as Chrome's; its sound is mixed by the page's own rules (video-edit-mix.ts).
 * So the film that is watched is the film that is saved, whoever saves it. What cannot be made the same
 * here is refused before this is asked: `filmRefusals` (video-edit-film-refusals.ts).
 */

/** The film was not finished by its deadline, or whoever asked for it no longer holds the request. Nothing of it is kept. */
export class FilmStopped extends Error {
  constructor(readonly why: 'out_of_time' | 'lost') {
    super(`The film was stopped: ${why}.`);
    this.name = 'FilmStopped';
  }
}

/** The encoder takes a few hundredths of a second over a picture: one that is stuck would hold the wait until the platform ends the whole function. */
const ENCODER_WAIT_MS = 30_000;

export type FilmFileOf = (source: VideoEditSource) => FilmFile | null;

export interface MadeFilm {
  size: EditExportPlan;
  film: Buffer;
}

/** `sound`: raw samples in a file of their own, both sides by turns. */
export const filmEncoderArgs = ({ width, height, fps, videoBits, soundBits }: EditExportPlan, sound: string | null, output: string): string[] => [
  '-hide_banner', '-nostdin', '-loglevel', 'error', '-y',
  '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', 'pipe:0',
  ...(sound ? ['-f', 'f32le', '-ar', String(SOUND_RATE), '-ac', '2', '-i', sound] : []),
  // Said and done as one: the colours of HD video, in video range.
  '-map', '0:v', '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuv420p',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
  '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-crf', '16', '-maxrate', String(videoBits), '-bufsize', String(videoBits * 2), '-g', String(fps * 2),
  ...(sound ? ['-map', '1:a', '-c:a', 'aac', '-b:a', String(soundBits)] : ['-an']),
  '-movflags', '+faststart', '-f', 'mp4', output,
];

const fileFor = (fileOf: FilmFileOf, source: VideoEditSource): FilmFile => {
  const file = fileOf(source);
  if (!file) throw new Error('A file of the film is not here.');
  return file;
};

/** The edit as its files have it: a clip asked for at five seconds comes back at 5.04, and the page has learned so by the time it makes a film. */
async function settledByFiles(doc: VideoEditDoc, fileOf: FilmFileOf): Promise<VideoEditDoc> {
  const sources = new Map([...doc.shots.filter(({ media }) => media === 'clip'), ...doc.layers.filter(({ media }) => media === 'clip'), ...doc.sounds].map(({ source }) => [sourceKey(source), source]));
  const seconds = new Map<string, number>();
  for (const [key, source] of sources) seconds.set(key, await fileSeconds(fileFor(fileOf, source)));
  return settleSources(doc, (key) => seconds.get(key) || null);
}

/** The film's whole sound, a left and a right channel: each sound where the browser's mixer puts it. Null for a film with none. */
export async function mixFilm(plan: VideoEditPlan, fileOf: FilmFileOf, forTheWeb: boolean): Promise<Float32Array[] | null> {
  const mix = [0, 1].map(() => new Float32Array(Math.max(1, Math.ceil(plan.length * SOUND_RATE))));
  let heard = false;
  for (const { source, start, end, momentAt, volumeAt, pitch, joined } of soundsOf(plan)) {
    const lie = lieOf({ start, end, momentAt, volumeAt, pitch });
    if (!lie) continue;
    const { first, length, from, to, place, asItIs, volumes } = lie;
    const sound = await readSound(fileFor(fileOf, source), from, to, SOUND_RATE);
    if (!sound || sound.every((side) => side.every((sample) => sample === 0))) continue;
    const played = asItIs ? sound : playSound(sound, { length, place, pitch }, SOUND_RATE);
    softenEnds(played, SOUND_RATE, { start: !(asItIs && joined?.start), end: !(asItIs && joined?.end) });
    // How loud it is goes in a straight line from each step to the next, as the browser's mixer has it.
    const step = (volumes.length - 1) / length;
    mix.forEach((side, channel) => {
      const own = played[channel];
      const most = Math.min(length, own.length, side.length - first);
      for (let index = 0; index < most; index++) {
        const along = index * step;
        const before = Math.floor(along);
        side[first + index] += own[index] * (volumes[before] + ((volumes[before + 1] ?? volumes[before]) - volumes[before]) * (along - before));
      }
    });
    heard = true;
  }
  if (!heard) return null;
  finishMix(mix, forTheWeb);
  return mix;
}

/** Both sides by turns, a second at a time. */
async function writeSound(sides: readonly Float32Array[], to: string): Promise<void> {
  const file = await open(to, 'w');
  try {
    for (let from = 0; from < sides[0].length; from += SOUND_RATE) {
      const count = Math.min(SOUND_RATE, sides[0].length - from);
      const turns = new Float32Array(count * 2);
      for (let index = 0; index < count; index++) for (let side = 0; side < 2; side++) turns[index * 2 + side] = sides[side][from + index];
      await file.write(new Uint8Array(turns.buffer));
    }
  } finally {
    await file.close();
  }
}

/** Colour looks are the graphics card's work, and there is none here: an edit with one is refused before it comes to this. */
const NO_LOOKS: EditLookMaker = { apply: () => { throw new Error('A colour look cannot be made here.'); }, dispose() {} };

/**
 * `mayGoOn` is asked before every picture, and after the last, whether to stop: the film is whole or it
 * is not there at all.
 */
export async function makeFilm({ doc: asked, settings, fileOf, mayGoOn, encoderWaitMs = ENCODER_WAIT_MS }: {
  doc: VideoEditDoc;
  settings: EditExportSettings;
  fileOf: FilmFileOf;
  mayGoOn: () => Promise<'yes' | FilmStopped['why']>;
  encoderWaitMs?: number;
}): Promise<MadeFilm> {
  const goOn = async () => {
    const answer = await mayGoOn();
    if (answer !== 'yes') throw new FilmStopped(answer);
  };
  const doc = await settledByFiles(asked, fileOf);
  // Music makes way for a caption whether it is seen or not.
  const heard = planVideoEdit(doc);
  const size = planEditExport(doc.aspect, heard.length, settings);
  // What is seen comes and goes with a picture, never between two of them.
  const plan = planOnPictures(planVideoEdit(filmToWrite(doc, settings.captions !== false)), size.fps);
  if (size.frames < 1 || plan.shots.length === 0) throw new Error('There is no film in this edit.');

  // A quarter over what the encoder may write at its ceiling, in whole KiB, and the sound before it is encoded.
  const maxBytes = Math.ceil((((size.videoBits + size.soundBits) / 8) * size.seconds * 1.25) / 1024) * 1024 + 1024 * 1024;
  const soundBytes = Math.ceil(heard.length * SOUND_RATE) * 8;
  const workspace = await createMediaScratchWorkspace(maxBytes + soundBytes);
  const playing = new Map<string, ClipPictures>();
  const painter = createEditPainter(NO_LOOKS, undefined, () => createCanvas(1, 1) as unknown as HTMLCanvasElement);
  try {
    const mix = await mixFilm(heard, fileOf, settings.loud !== false);
    await goOn();
    const sound = mix && path.join(workspace.mediaDirectory, 'sound.f32');
    if (mix && sound) await writeSound(mix, sound);
    const reads = filmReads(plan, size);
    const stills = new Map<string, EditPicture>();
    for (const [id, { source, picture }] of reads) if (picture) stills.set(id, source.kind === 'card' ? plainColour(cardInk(source)) : await readStill(fileFor(fileOf, source)));

    const output = path.join(workspace.mediaDirectory, 'film.mp4');
    const command = await mediaEncoderCommand(getFfmpegPath(), filmEncoderArgs(size, sound, output), maxBytes);
    const encoder = spawn(command.executable, command.args, { stdio: ['pipe', 'ignore', 'pipe', workspace.readerLeaseFd] });
    let said = '';
    encoder.stderr!.on('data', (chunk: Buffer) => { said = (said + chunk.toString('utf8')).slice(-2000); });
    let broken: Error | null = null;
    encoder.on('error', (error) => { broken = error; });
    // An encoder that ends early closes its input under the writer: its own words say why.
    encoder.stdin!.on('error', () => {});
    let over = false;
    const closed = new Promise<number | null>((resolve) => encoder.on('close', (code) => { over = true; resolve(code); }));
    const waitedFor = async <T>(what: Promise<T>): Promise<T> => {
      const timer = setTimeout(() => {
        broken ??= new Error(`ffmpeg did nothing for ${encoderWaitMs} ms.`);
        encoder.kill('SIGKILL');
      }, encoderWaitMs);
      try {
        return await what;
      } finally {
        clearTimeout(timer);
      }
    };
    try {
      const canvas = createCanvas(size.width, size.height);
      const context = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
      for (let frame = 0; frame < size.frames; frame++) {
        await goOn();
        if (over || broken) break;
        const time = frame / size.fps;
        const wanted = new Set([...screenAt(plan, time).shots.map(({ placed }) => placed.shot.id), ...itemsAt(plan.layers, time).map(({ item }) => item.id)]);
        const shown = new Map<string, EditPicture>();
        for (const id of wanted) {
          const read = reads.get(id)!;
          const still = stills.get(id);
          if (still) {
            shown.set(id, still);
            continue;
          }
          let pictures = playing.get(id);
          if (!pictures) playing.set(id, pictures = await readClip(fileFor(fileOf, read.source), read.times));
          shown.set(id, await pictures.next());
        }
        for (const [id, pictures] of playing) {
          if (wanted.has(id)) continue;
          await pictures.close();
          playing.delete(id);
        }
        const { missing } = painter.paint(context, plan, time, size, { shot: ({ placed }) => shown.get(placed.shot.id) ?? null, layer: ({ item }) => shown.get(item.id) ?? null });
        if (missing > 0) throw new Error('Something in the film could not be shown.');
        // A copy: the next picture is drawn on the same canvas while this one is still being written.
        if (!encoder.stdin!.write(Buffer.from(canvas.data()))) await waitedFor(Promise.race([once(encoder.stdin!, 'drain').catch(() => {}), closed]));
      }
      encoder.stdin!.end();
      const code = await waitedFor(closed);
      if (broken) throw broken;
      if (code !== 0) throw new Error(`ffmpeg exited with code ${code ?? 'unknown'}: ${said}`);
    } catch (error) {
      encoder.kill('SIGKILL');
      // The encoder holds the workspace's lease until it is gone.
      await closed;
      throw error;
    }
    await goOn();
    if ((await stat(output)).size >= maxBytes) throw new Error('The film reached its size limit.');
    return { size, film: await readFile(output) };
  } finally {
    for (const pictures of playing.values()) await pictures.close();
    painter.dispose();
    await workspace.cleanup();
  }
}
