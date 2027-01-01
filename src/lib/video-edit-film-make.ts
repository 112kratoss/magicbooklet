import 'server-only';

import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { Writable } from 'node:stream';

import { createCanvas } from '@napi-rs/canvas';

import { mediaEncoderCommand } from '@/lib/media-encoder-limit';
import { createMediaScratchWorkspace } from '@/lib/staging-workspace';
import { cardInk, sourceKey, type VideoEditDoc, type VideoEditSource } from '@/lib/video-edit-doc';
import { filmReads, filmToWrite, planEditExport, type EditExportPlan, type EditExportSettings } from '@/lib/video-edit-export-plan';
import { clearWorkspace, FilmRefusedByFiles, packedPictures, plainColour, readClip, readSound, readStill, type ClipPictures, type FilmFile } from '@/lib/video-edit-film-files';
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
 *
 * A film is made in pieces, since whoever makes it has only so long: `makeFilmPiece` writes the pictures
 * it has time for, with no sound, and `joinFilm` lays the pieces end to end as they are and adds the
 * sound of the whole. A piece begins with a picture that needs no other and none waits on a later one,
 * so where one ends and the next begins cannot be seen.
 */

/** The film was not finished by its deadline, or whoever makes it no longer holds the request. Nothing of it is kept. */
export class FilmStopped extends Error {
  constructor(readonly why: 'out_of_time' | 'lost') {
    super(`The film was stopped: ${why}.`);
    this.name = 'FilmStopped';
  }
}

/** A piece's most pictures, however much time there is: its file shares a server's small disk with the clips. The film goes on in another run. */
const MOST_PICTURES_A_PIECE = 3_000;

/** ffmpeg takes a few hundredths of a second over a picture: a write that is stuck would hold the film until the platform ends the whole function. */
const WRITER_WAIT_MS = 30_000;

/**
 * What may be on the screen at once, by the memory it takes here. The function has 2 GB, of which the film's
 * own encoder, the canvases and Node take the rest. A clip is an ffmpeg of its own and two pictures of its
 * size: some 145 MB at 1080p and 415 MB at 4K, measured with the two threads each is given (2027-01-01).
 */
const MOST_MEMORY_AT_ONCE = 1_100_000_000;
const memoryOfClip = (points: number): number => 60_000_000 + points * 43;
const memoryOfStill = (points: number): number => points * 4;

/** Where a film's files come from. Each is on this computer for as long as it is held, and no longer: a film's files together may be more than there is room for. */
export interface FilmFiles {
  hold(source: VideoEditSource): Promise<FilmFile & { letGo(): void }>;
  /** How long one is, as a browser says it. */
  secondsOf(source: VideoEditSource): Promise<number>;
  /** One will be asked for soon: it may be brought while something else is at work. Nobody waits for it. */
  coming?(source: VideoEditSource): void;
  /** How large each is, as far as it has been measured, and how much of what nobody holds is kept here for a shot that comes back to it. */
  weight?: { bytesOf(source: VideoEditSource): number; keeps: number };
  /** What one was seen to be when it was measured, or null where it was not from afar. */
  looksOf?(source: VideoEditSource): { points: number; notShownHere: string | null } | null;
  /** Nothing more is asked for: what still lies here may go, and make room for the film. */
  clear(): Promise<void>;
}

export interface FilmAsked {
  doc: VideoEditDoc;
  settings: EditExportSettings;
  files: FilmFiles;
  /** Asked again and again: whether to go on. */
  mayGoOn: () => 'yes' | FilmStopped['why'];
  writerWaitMs?: number;
}

const goOn = (mayGoOn: FilmAsked['mayGoOn']): void => {
  const answer = mayGoOn();
  if (answer !== 'yes') throw new FilmStopped(answer);
};

/**
 * The edit as its files have it: a clip asked for at five seconds comes back at 5.04, and the page has learned
 * so by the time it makes a film. First what makes the film as long as it is, and then the sounds that are
 * heard in it: one that lies past its end has no part in it, and may have no file any more.
 */
async function settledByFiles(doc: VideoEditDoc, files: FilmFiles): Promise<VideoEditDoc> {
  const settledBy = async (now: VideoEditDoc, played: ReadonlyArray<{ source: VideoEditSource }>) => {
    const sources = new Map(played.map(({ source }) => [sourceKey(source), source]));
    const seconds = new Map(await Promise.all([...sources].map(async ([key, source]) => [key, await files.secondsOf(source)] as const)));
    return settleSources(now, (key) => seconds.get(key) || null);
  };
  const seen = await settledBy(doc, [...doc.shots, ...doc.layers].filter(({ media }) => media === 'clip'));
  return settledBy(seen, planVideoEdit(seen).sounds.map(({ item }) => item));
}

/** The film as it is written: how it sounds, how large it is, and how it looks. */
async function planFilm({ doc: asked, settings, files }: FilmAsked): Promise<{ heard: VideoEditPlan; size: EditExportPlan; plan: VideoEditPlan }> {
  const doc = await settledByFiles(asked, files);
  // Music makes way for a caption whether it is seen or not.
  const heard = planVideoEdit(doc);
  const size = planEditExport(doc.aspect, heard.length, settings);
  // What is seen comes and goes with a picture, never between two of them.
  const plan = planOnPictures(planVideoEdit(filmToWrite(doc, settings.captions !== false)), size.fps);
  if (size.frames < 1 || plan.shots.length === 0) throw new Error('There is no film in this edit.');
  return { heard, size, plan };
}

/**
 * What a film may bring here of its files, in all. Each byte is paid for, and a film that goes to and fro between
 * two clips of 250 MB brings one of them at every cut: some 60 GB for 250 cuts. Two hundred and fifty cuts among ten
 * clips of 40 MB, in any order, are under this.
 */
const MOST_BROUGHT = 8_000_000_000;

/** What a film brings here: for its pictures whenever it comes to a file that no longer lies here, and for its sound each file once. */
export function bytesBrought({ plan, heard, weight: { bytesOf, keeps } }: { plan: VideoEditPlan; heard: VideoEditPlan; weight: NonNullable<FilmFiles['weight']> }): number {
  let brought = 0;
  const here = new Map<string, { bytes: number; until: number; used: number }>();
  const seen = [...plan.shots.map(({ shot, start, end }) => ({ item: shot, start, end })), ...plan.layers].sort((one, other) => one.start - other.start);
  seen.forEach(({ item: { source, media }, start, end }, turn) => {
    const key = sourceKey(source);
    // A picture is read once and let go of; a clip is held for as long as it is seen.
    const until = media === 'clip' ? end : start;
    const known = here.get(key);
    if (!known) {
      const idle = [...here].filter(([, one]) => one.until <= start).sort(([, one], [, other]) => one.used - other.used);
      let lying = idle.reduce((sum, [, { bytes }]) => sum + bytes, 0);
      for (const [name, { bytes }] of idle) {
        if (lying <= keeps) break;
        lying -= bytes;
        here.delete(name);
      }
      brought += bytesOf(source);
    }
    here.set(key, { bytes: bytesOf(source), until: Math.max(until, known?.until ?? 0), used: turn });
  });
  for (const source of new Map(soundsOf(heard).map((sound) => [sourceKey(sound.source), sound.source])).values()) brought += bytesOf(source);
  return brought;
}

/**
 * Every clip there is to be seen is asked about before the first picture, and not when the film comes to it, which
 * may be in its fifth run: one that cannot be shown here, and more at once than there is memory for.
 */
export function refuseWhatCannotBeShown(plan: VideoEditPlan, looksOf: NonNullable<FilmFiles['looksOf']>): void {
  // What lies over the film's very end may have no picture of it left.
  const pictures = [...plan.shots.map(({ shot, start, end }) => ({ ...shot, start, end })), ...plan.layers.map(({ item, start, end }) => ({ ...item, start, end }))].filter(({ media, start, end }) => media === 'clip' && end > start);
  for (const { source } of pictures) {
    const why = looksOf(source)?.notShownHere;
    if (why) throw new FilmRefusedByFiles('not_made_here', why);
  }
  for (const time of new Set([...plan.shots, ...plan.layers].map(({ start }) => start))) {
    const on = [...screenAt(plan, time).shots.map(({ placed }) => placed.shot), ...itemsAt(plan.layers, time).map(({ item }) => item)].filter(({ media }) => media === 'clip');
    if (on.reduce((sum, { source }) => sum + memoryOfClip(looksOf(source)?.points ?? 0), 0) > MOST_MEMORY_AT_ONCE) throw new FilmRefusedByFiles('too_heavy', TOO_MUCH_AT_ONCE);
  }
}
const TOO_MUCH_AT_ONCE = 'Too much is on the screen at once.';

/** An ffmpeg that writes one file out of what is written to it, and is never waited for without end. */
async function writerOf(args: string[], output: string, maxBytes: number, leaseFd: number, waitMs: number) {
  const command = await mediaEncoderCommand(getFfmpegPath(), ['-hide_banner', '-nostdin', '-loglevel', 'error', '-y', ...args, '-movflags', '+faststart', '-f', 'mp4', output], maxBytes);
  const writer: ChildProcess = spawn(command.executable, command.args, { stdio: ['pipe', 'ignore', 'pipe', 'pipe', leaseFd] });
  let said = '';
  writer.stderr!.on('data', (chunk: Buffer) => { said = (said + chunk.toString('utf8')).slice(-2000); });
  let broken: Error | null = null;
  let over = false;
  writer.on('error', (error) => { broken = error; });
  const closed = new Promise<number | null>((resolve) => writer.on('close', (code) => { over = true; resolve(code); }));
  const [pictures, sound] = [writer.stdin!, writer.stdio[3] as Writable];
  // One that ends early closes its inputs under whoever writes: its own words say why.
  for (const input of [pictures, sound]) input.on('error', () => {});
  /** How many things the writer itself is waiting for now: it is not stuck then, whatever else waits for it. */
  let owed = 0;
  const waitedFor = async <T>(what: Promise<T>): Promise<T> => {
    let timer: ReturnType<typeof setTimeout>;
    const watch = () => {
      timer = setTimeout(() => {
        if (owed > 0) return watch();
        broken ??= new Error(`ffmpeg did nothing for ${waitMs} ms.`);
        writer.kill('SIGKILL');
      }, waitMs);
    };
    watch();
    try {
      return await what;
    } finally {
      clearTimeout(timer!);
    }
  };
  const to = (input: Writable) => async (bytes: Uint8Array): Promise<void> => {
    if (over || broken) return;
    if (!input.write(bytes)) await waitedFor(Promise.race([once(input, 'drain').catch(() => {}), closed]));
  };
  return {
    isOver: () => over || broken !== null,
    /** Brings something the writer waits for, for as long as that takes. */
    async owes<T>(what: () => Promise<T>): Promise<T> {
      owed += 1;
      try {
        return await what();
      } finally {
        owed -= 1;
      }
    },
    writePictures: to(pictures),
    writeSound: to(sound),
    endPictures: () => { pictures.end(); },
    endSound: () => { sound.end(); },
    /** The file, whole. */
    async finish(): Promise<Buffer> {
      pictures.end();
      sound.end();
      const code = await waitedFor(closed);
      if (broken) throw broken;
      if (code !== 0) throw new Error(`ffmpeg exited with code ${code ?? 'unknown'}: ${said}`);
      if ((await stat(output)).size >= maxBytes) throw new Error('The film reached its size limit.');
      return readFile(output);
    },
    /** It holds the workspace's lease until it is gone. */
    async stop(): Promise<void> {
      writer.kill('SIGKILL');
      await closed;
    },
  };
}

/** In whole KiB, a quarter over what may be written at the ceiling, and the second's worth that each piece may begin with above it. */
const roomFor = (bits: number, seconds: number, pieces: number): number => Math.ceil(((bits / 8) * (seconds * 1.25 + pieces)) / 1024) * 1024 + 1024 * 1024;

/** Raw pictures on its input to H.264: every picture on its own time, and none that waits on a later one, so pieces join as they are. */
export const filmPieceArgs = ({ width, height, fps, videoBits }: EditExportPlan): string[] => [
  '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${width}x${height}`, '-r', String(fps), '-i', 'pipe:0',
  // Said and done as one: the colours of HD video, in video range.
  '-vf', 'scale=in_range=full:out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuv420p',
  '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv',
  '-c:v', 'libx264', '-preset', 'superfast', '-profile:v', 'high', '-crf', '16', '-maxrate', String(videoBits), '-bufsize', String(videoBits), '-bf', '0', '-g', String(fps * 2), '-an',
];

/** Colour looks are the graphics card's work, and there is none here: an edit with one is refused before it comes to this. */
const NO_LOOKS: EditLookMaker = { apply: () => { throw new Error('A colour look cannot be made here.'); }, dispose() {} };

/**
 * The film's pictures from one on, for as long as `isTimeUp` says no: an MP4 with no sound, and which
 * picture comes next. A piece is whole or it is not there at all.
 */
export async function makeFilmPiece({ from = 0, isTimeUp = () => false, ...asked }: FilmAsked & { from?: number; isTimeUp?: () => boolean }): Promise<{ size: EditExportPlan; piece: Buffer; next: number }> {
  const { files, mayGoOn, writerWaitMs = WRITER_WAIT_MS } = asked;
  const { size, plan, heard } = await planFilm(asked);
  if (from >= size.frames) throw new Error('There is no picture left to make.');
  // Once, before there is anything to lose.
  if (from === 0 && files.weight && bytesBrought({ plan, heard, weight: files.weight }) > MOST_BROUGHT) throw new FilmRefusedByFiles('too_heavy', 'The film would bring too much here.');
  if (from === 0 && files.looksOf) refuseWhatCannotBeShown(plan, files.looksOf);
  const end = Math.min(size.frames, from + MOST_PICTURES_A_PIECE);
  const maxBytes = roomFor(size.videoBits, (end - from) / size.fps, 1);
  const workspace = await createMediaScratchWorkspace(maxBytes);
  const playing = new Map<string, ClipPictures & { letGo(): void }>();
  const painter = createEditPainter(NO_LOOKS, undefined, () => createCanvas(1, 1) as unknown as HTMLCanvasElement);
  try {
    const reads = filmReads(plan, size, from);
    const stills = new Map<string, EditPicture>();
    const makeSureThereIsRoom = () => {
      const taken = [...playing.values()].reduce((sum, { points }) => sum + memoryOfClip(points), 0) + [...stills.values()].reduce((sum, { width, height }) => sum + memoryOfStill(width * height), 0);
      if (taken > MOST_MEMORY_AT_ONCE) throw new FilmRefusedByFiles('too_heavy', TOO_MUCH_AT_ONCE);
    };
    const stillOf = async (id: string, source: VideoEditSource): Promise<EditPicture> => {
      const known = stills.get(id);
      if (known) return known;
      let still: EditPicture;
      if (source.kind === 'card') still = plainColour(cardInk(source));
      else {
        const file = await files.hold(source);
        still = await readStill(file).finally(file.letGo);
      }
      stills.set(id, still);
      makeSureThereIsRoom();
      return still;
    };
    const clipOf = async (id: string, source: VideoEditSource, times: readonly number[]): Promise<ClipPictures> => {
      const known = playing.get(id);
      if (known) return known;
      const file = await files.hold(source);
      let clip: ClipPictures & { letGo(): void };
      try {
        clip = { ...(await readClip(file, times)), letGo: file.letGo };
      } catch (error) {
        file.letGo();
        throw error;
      }
      playing.set(id, clip);
      makeSureThereIsRoom();
      return clip;
    };
    const putAway = async (id: string, clip: ClipPictures & { letGo(): void }) => {
      playing.delete(id);
      await clip.close();
      clip.letGo();
    };

    const writer = await writerOf(filmPieceArgs(size), path.join(workspace.mediaDirectory, 'piece.mp4'), maxBytes, workspace.readerLeaseFd, writerWaitMs);
    try {
      const canvas = createCanvas(size.width, size.height);
      const context = canvas.getContext('2d') as unknown as CanvasRenderingContext2D;
      let frame = from;
      // One at least, or it would never come to an end.
      for (; frame < end && !(frame > from && isTimeUp()); frame++) {
        goOn(mayGoOn);
        if (writer.isOver()) break;
        const time = frame / size.fps;
        const wanted = new Set([...screenAt(plan, time).shots.map(({ placed }) => placed.shot.id), ...itemsAt(plan.layers, time).map(({ item }) => item.id)]);
        for (const [id, clip] of playing) if (!wanted.has(id)) await putAway(id, clip);
        const shown = new Map<string, EditPicture>();
        for (const id of wanted) {
          const { source, picture, times } = reads.get(id)!;
          shown.set(id, picture ? await stillOf(id, source) : await (await clipOf(id, source, times)).next());
        }
        for (const id of stills.keys()) if (!wanted.has(id)) stills.delete(id);
        const { missing } = painter.paint(context, plan, time, size, { shot: ({ placed }) => shown.get(placed.shot.id) ?? null, layer: ({ item }) => shown.get(item.id) ?? null });
        if (missing > 0) throw new Error('Something in the film could not be shown.');
        // A copy: the next picture is drawn on the same canvas while this one is still being written.
        await writer.writePictures(Buffer.from(canvas.data()));
      }
      return { size, piece: await writer.finish(), next: frame };
    } catch (error) {
      await writer.stop();
      throw error;
    }
  } finally {
    for (const clip of playing.values()) {
      await clip.close();
      clip.letGo();
    }
    painter.dispose();
    await clearWorkspace(workspace);
  }
}

/** Files of sounds that are brought ahead of their turn. */
const SOUNDS_AHEAD = 4;

/**
 * The film's whole sound, a left and a right channel: each sound where the browser's mixer puts it. Null for a
 * film with none. File by file and not in the film's order, which makes no difference to a sum: a clip that was cut
 * into forty shots is brought here once.
 */
export async function mixFilm(plan: VideoEditPlan, files: FilmFiles, forTheWeb: boolean, onSound: () => void = () => {}): Promise<Float32Array[] | null> {
  const mix = [0, 1].map(() => new Float32Array(Math.max(1, Math.ceil(plan.length * SOUND_RATE))));
  let heard = false;
  const laid = soundsOf(plan).flatMap(({ source, start, end, momentAt, volumeAt, pitch, joined }) => {
    const lie = lieOf({ start, end, momentAt, volumeAt, pitch });
    return lie ? [{ source, pitch, joined, ...lie }] : [];
  });
  const byFile = [...Map.groupBy(laid, ({ source }) => sourceKey(source)).values()];
  const mixIn = async (file: FilmFile, { pitch, joined, first, length, from, to, place, asItIs, volumes }: (typeof laid)[number]) => {
    const sound = await readSound(file, from, to, SOUND_RATE);
    if (!sound || sound.every((side) => side.every((sample) => sample === 0))) return;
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
  };
  for (const [index, sounds] of byFile.entries()) {
    onSound();
    // Most of a sound's time is its file's way here: the next ones come while this one is read.
    for (const [{ source: next }] of byFile.slice(index + 1, index + 1 + SOUNDS_AHEAD)) files.coming?.(next);
    const file = await files.hold(sounds[0].source);
    try {
      for (const sound of sounds) {
        onSound();
        await mixIn(file, sound);
      }
    } finally {
      file.letGo();
    }
  }
  if (!heard) return null;
  finishMix(mix, forTheWeb);
  return mix;
}

/** The whole film: its pieces in order, each here only while it is laid, and its sound. A piece is what `makeFilmPiece` gave, and never on the disk: the film fills that. */
export async function joinFilm({ pieces, ...asked }: FilmAsked & { pieces: ReadonlyArray<() => Promise<Uint8Array>> }): Promise<{ size: EditExportPlan; film: Buffer }> {
  const { settings, files, mayGoOn, writerWaitMs = WRITER_WAIT_MS } = asked;
  const { heard, size } = await planFilm(asked);
  const mix = await mixFilm(heard, files, settings.loud !== false, () => goOn(mayGoOn));
  await files.clear();
  goOn(mayGoOn);
  const maxBytes = roomFor(size.videoBits + size.soundBits, size.seconds, pieces.length);
  const workspace = await createMediaScratchWorkspace(maxBytes);
  try {
    const writer = await writerOf([
      '-framerate', String(size.fps), '-f', 'h264', '-i', 'pipe:0',
      ...(mix ? ['-f', 'f32le', '-ar', String(SOUND_RATE), '-ac', '2', '-i', 'pipe:3'] : []),
      '-map', '0:v', '-c:v', 'copy', ...(mix ? ['-map', '1:a', '-c:a', 'aac', '-b:a', String(size.soundBits)] : []),
    ], path.join(workspace.mediaDirectory, 'film.mp4'), maxBytes, workspace.readerLeaseFd, writerWaitMs);
    const layPictures = async () => {
      for (const bring of pieces) {
        for await (const part of packedPictures(await writer.owes(bring))) {
          goOn(mayGoOn);
          await writer.writePictures(part);
        }
      }
      writer.endPictures();
    };
    /** Both sides by turns, a second at a time. */
    const laySound = async () => {
      for (let from = 0; mix && from < mix[0].length; from += SOUND_RATE) {
        const count = Math.min(SOUND_RATE, mix[0].length - from);
        const turns = new Float32Array(count * 2);
        for (let index = 0; index < count; index++) for (let side = 0; side < 2; side++) turns[index * 2 + side] = mix[side][from + index];
        await writer.writeSound(new Uint8Array(turns.buffer));
      }
      writer.endSound();
    };
    try {
      // At once: which of the two it reads next is the writer's to say.
      await Promise.all([layPictures(), laySound()]);
      const film = await writer.finish();
      goOn(mayGoOn);
      return { size, film };
    } catch (error) {
      await writer.stop();
      throw error;
    }
  } finally {
    await clearWorkspace(workspace);
  }
}
