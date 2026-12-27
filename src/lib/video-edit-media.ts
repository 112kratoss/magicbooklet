/**
 * Everything an edit does with the inside of a file: the pictures along a shot in the row, the shape
 * of a sound, and the film itself, made with the browser's own decoders and encoder. Fetched on
 * demand (`import()`): Mediabunny is in this chunk and the 3D studio's alone, and
 * layout-studio-lazy-boundary.test.ts holds that.
 *
 * Nothing is played to make the film: frame `i` is the edit at `i / fps`, so it is the same film on a
 * slow computer as on a fast one, only later.
 */
import {
  ALL_FORMATS, AudioBufferSink, AudioBufferSource, BlobSource, BufferTarget, CanvasSink, CanvasSource, EncodedPacketSink, Input, Mp4OutputFormat, Output, canEncodeAudio, canEncodeVideo,
} from 'mediabunny';

import { findBeats } from './video-edit-beats';
import { findCuts, type SmallPicture } from './video-edit-cuts';
import { VIDEO_EDIT_LIMITS, VIDEO_EDIT_PLAIN_LOOK, VIDEO_EDIT_RATES, type VideoEditDoc, type VideoEditRate, type VideoEditSoundEffect, type VideoEditSource } from './video-edit-doc';
import { planEditExport, type EditExportSettings } from './video-edit-export-plan';
import { filmPictureDoc } from './video-edit-filming';
import { createEditLookMaker } from './video-edit-look';
import { lookBetween, toneOf, type PictureTone } from './video-edit-match';
import { makeShot, type NewVisual } from './video-edit-ops';
import { createEditPainter, type EditPicture } from './video-edit-paint';
import { createPeakReader, createSoundReader, gainToWeb, LAID_AROUND_S, limitSound, loudnessOf, playSoundGently, softenEnds, twoChannels, wavOf, type SoundReader } from './video-edit-sound';
import { STILL_LOOK_S, STILL_RATE, stillFor, type StillEnds } from './video-edit-still';
import { itemsAt, planOnPictures, planVideoEdit, screenAt, shotVolumeAt, soundSourceTime, soundTime, soundVolumeAt, type PlacedShot, type VideoEditPlan } from './video-edit-time';
import { effectNodes } from './video-edit-voice';

const SOUND_RATE = 48_000;
const SOUND_BITS = 192_000;
/** How finely a fade is followed. */
const VOLUME_STEP_S = 0.01;
/** Read before and after what is wanted of a sound, so that its ends are heard with what is around them. */
const SOUND_AROUND_S = 0.05;
/** A moment in a file can be rounded, to a thousandth in some: a part this near the end of the one before goes on from it. */
const ROUNDED_S = 0.005;
/** A browser that has not opened a clip or found a place in it by now is not going to. */
const OPENED_MOST_MS = 30_000;
const FOUND_MOST_MS = 10_000;

const open = (file: Blob): Input => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

/** Whether there are pictures in a file at all, whether this browser can read them or not. */
export async function hasPictures(file: Blob): Promise<boolean> {
  const input = open(file);
  try {
    return (await input.getPrimaryVideoTrack()) !== null;
  } catch {
    return false;
  } finally {
    input.dispose();
  }
}

/** Pictures from along a clip, side by side in one: what a shot is drawn with in the row. */
export async function clipStrip(file: Blob, from: number, to: number, count: number, height: number): Promise<HTMLCanvasElement | null> {
  const input = open(file);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return null;
    const width = Math.max(2, Math.round((height * track.displayWidth) / Math.max(1, track.displayHeight)));
    const strip = document.createElement('canvas');
    strip.width = width * count;
    strip.height = height;
    const context = strip.getContext('2d');
    if (!context) return null;
    const first = await track.getFirstTimestamp();
    const times = Array.from({ length: count }, (_, index) => Math.max(first, from + ((index + 0.5) * (to - from)) / count));
    let index = 0;
    for await (const shown of new CanvasSink(track, { width, height, fit: 'cover', poolSize: 2 }).canvasesAtTimestamps(times)) {
      if (shown) context.drawImage(shown.canvas, index * width, 0);
      index += 1;
    }
    return strip;
  } finally {
    input.dispose();
  }
}

/** What hears a sound as it is decoded: two channels, from the sample `at` of the file on, at the file's own rate. */
interface Ear<Heard> {
  take(at: number, sides: readonly Float32Array[], rate: number): void;
  done(): Heard;
}

const channelsOf = (buffer: AudioBuffer): Float32Array[] => Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));

/** Reads the sound of a file from one of its moments to another, and a little around. Null where it has none that can be read. */
async function hearSound<Heard>(file: Blob, from: number, to: number, ear: () => Ear<Heard>): Promise<Heard | null> {
  const input = open(file);
  try {
    const track = await input.getPrimaryAudioTrack().catch(() => null);
    if (!track) return null;
    if (await track.canDecode()) {
      const one = ear();
      let end: number | null = null;
      for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers(Math.max(0, from - SOUND_AROUND_S), to + SOUND_AROUND_S)) {
        const rate = buffer.sampleRate;
        const said: number = Math.round(timestamp * rate);
        const at: number = end !== null && Math.abs(said - end) < rate * ROUNDED_S ? end : said;
        one.take(at, twoChannels(channelsOf(buffer)), rate);
        end = at + buffer.length;
      }
      return one.done();
    }
  } catch {
    // What broke off is read once more, below, from the start.
  } finally {
    input.dispose();
  }
  // The browser's own reader knows files its decoder does not. It takes them whole.
  const whole = await new OfflineAudioContext(1, 1, SOUND_RATE).decodeAudioData(await file.arrayBuffer()).catch(() => null);
  if (!whole) return null;
  const one = ear();
  one.take(0, twoChannels(channelsOf(whole)), whole.sampleRate);
  return one.done();
}

/** A part of a file's sound as plain samples, a left and a right channel. Null where it has none that can be read. */
function readSound(file: Blob, from: number, to: number, rate: number = SOUND_RATE, half?: number): Promise<Float32Array[] | null> {
  return hearSound(file, from, to, () => {
    const length = Math.max(1, Math.round((to - from) * rate));
    let reader: SoundReader | null = null;
    return {
      take(at, sides, own) {
        // At the same rate every sample is one of the file's: a piece that goes on from another then does so to the sample.
        reader ??= createSoundReader({ channels: 2, from: own === rate ? Math.round(from * own) : from * own, pace: own / rate, length, half });
        reader.take(at, sides);
      },
      done: () => reader?.finish() ?? [new Float32Array(length), new Float32Array(length)],
    };
  });
}

/** Pictures are compared at this size: movement is left in them, and the grain of the file is not. */
const SMALL = { width: 96, height: 54 };

/** Whether a clip holds one picture at its start or its end, and for how long (video-edit-still.ts). */
export async function clipHolds(file: Blob, seconds: number): Promise<StillEnds> {
  const input = open(file);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return { start: null, end: null };
    const small = document.createElement('canvas');
    Object.assign(small, SMALL);
    const context = small.getContext('2d', { willReadFrequently: true });
    if (!context) return { start: null, end: null };
    context.imageSmoothingQuality = 'high';
    const pictures = Math.floor(Math.min(STILL_LOOK_S, seconds) * STILL_RATE);
    /** How much each picture differs from the one before it, from a moment on. */
    const movesFrom = async (from: number): Promise<number[]> => {
      const moves: number[] = [];
      let before: Uint8ClampedArray | null = null;
      const times = Array.from({ length: pictures }, (_, index) => from + index / STILL_RATE);
      for await (const shown of new CanvasSink(track, { width: SMALL.width * 2, height: SMALL.height * 2, fit: 'fill', poolSize: 2 }).canvasesAtTimestamps(times)) {
        if (!shown) continue;
        context.drawImage(shown.canvas, 0, 0, SMALL.width, SMALL.height);
        const { data } = context.getImageData(0, 0, SMALL.width, SMALL.height);
        if (before) {
          let away = 0;
          for (let at = 0; at < data.length; at += 4) away += Math.abs(data[at] - before[at]) + Math.abs(data[at + 1] - before[at + 1]) + Math.abs(data[at + 2] - before[at + 2]);
          moves.push(away / (SMALL.width * SMALL.height * 3));
        }
        before = data;
      }
      return moves;
    };
    const first = Math.max(0, await track.getFirstTimestamp());
    const half = 0.5 / STILL_RATE;
    const start = stillFor(await movesFrom(first + half));
    const end = stillFor((await movesFrom(Math.max(first, seconds - pictures / STILL_RATE + half))).reverse());
    return { start: start && { ...start, seconds: first + start.seconds }, end };
  } finally {
    input.dispose();
  }
}

/** The shape of a part of a sound, for its strip. Empty where it has none. */
export async function fileSoundPeaks(file: Blob, from: number, to: number, count: number): Promise<number[]> {
  return (await hearSound(file, from, to, () => {
    let reader: ReturnType<typeof createPeakReader> | null = null;
    return {
      take(at, sides, rate) {
        reader ??= createPeakReader(from * rate, to * rate, count);
        reader.take(at, sides);
      },
      done: () => reader?.finish() ?? new Array<number>(count).fill(0),
    };
  })) ?? [];
}

/** Lets the page breathe between the parts of something long, and stops it when it is not wanted any more. */
const restFor = (signal: AbortSignal | undefined) => async (): Promise<void> => {
  await breathe();
  if (signal?.aborted) throw new DOMException('Not wanted any more.', 'AbortError');
};

/** How many pictures a second a clip was filmed at, of those a film can have. Null where it cannot be told. */
export async function clipRate(file: Blob): Promise<VideoEditRate | null> {
  const input = open(file);
  try {
    const track = await input.getPrimaryVideoTrack();
    const { averagePacketRate: rate } = (await track?.computePacketStats(100, { metadataOnly: true })) ?? { averagePacketRate: 0 };
    return rate > 1 ? VIDEO_EDIT_RATES.reduce((best, known) => (Math.abs(known - rate) < Math.abs(best - rate) ? known : best)) : null;
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

/** The moments at which another shot begins inside a part of a clip. */
export async function clipCuts(file: Blob, from: number, to: number, signal?: AbortSignal): Promise<number[]> {
  const input = open(file);
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) return [];
    const [width, height] = [48, 27];
    const small = document.createElement('canvas');
    Object.assign(small, { width, height });
    const context = small.getContext('2d', { willReadFrequently: true });
    if (!context) return [];
    context.imageSmoothingQuality = 'high';
    const pictures: SmallPicture[] = [];
    for await (const { canvas, timestamp } of new CanvasSink(track, { width: width * 4, height: height * 4, fit: 'fill', poolSize: 1 }).canvases(Math.max(0, from), to)) {
      if (signal?.aborted) return [];
      context.drawImage(canvas, 0, 0, width, height);
      const { data } = context.getImageData(0, 0, width, height);
      pictures.push({ at: timestamp, data: Uint8Array.from({ length: width * height * 3 }, (_, index) => data[Math.floor(index / 3) * 4 + (index % 3)]) });
    }
    return findCuts(pictures).filter((at) => at > from && at < to);
  } finally {
    input.dispose();
  }
}

/** Where the beats of a piece of music are, in its own seconds. */
export async function fileBeats(file: Blob, from: number, to: number): Promise<number[]> {
  const RATE = 8_000;
  // Where a beat falls is not heard any truer with more.
  const sound = await readSound(file, from, to, RATE, 4);
  if (!sound) return [];
  const mono = sound[0].map((sample, index) => (sample + sound[1][index]) / 2);
  return findBeats(mono, RATE).map((beat) => from + beat);
}

/** How loud a part of a file's sound is, in LUFS. */
export async function fileLoudness(file: Blob, from: number, to: number): Promise<number> {
  const sound = await readSound(file, from, to);
  return sound ? loudnessOf(sound, SOUND_RATE) : Number.NEGATIVE_INFINITY;
}

/** A file's whole sound at another pitch, as a file of its own. Null where it has none, and where it is too long for a page to hold. */
export async function pitchedFile(file: Blob, seconds: number, pitch: number, signal?: AbortSignal): Promise<Blob | null> {
  if (seconds > VIDEO_EDIT_LIMITS.copiedS) return null;
  const sound = await readSound(file, 0, seconds);
  if (!sound || signal?.aborted) return null;
  const higher = await playSoundGently(sound, { length: sound[0].length, place: (at) => at, pitch }, SOUND_RATE, restFor(signal));
  return new Blob([wavOf(higher, SOUND_RATE)], { type: 'audio/wav' });
}

/** How much a page may hold of a clip's pictures at once while it turns it round. */
const TURNED_AT_ONCE_BYTES = 170_000_000;

/** A clip, or a sound, played from its end to its start, as a file of its own. */
export async function turnedFile(file: Blob, seconds: number, kind: 'clip' | 'sound', onPart: (part: number) => void, signal?: AbortSignal): Promise<Blob> {
  if (seconds > VIDEO_EDIT_LIMITS.copiedS) throw new Error('This is too long to turn round.');
  const rest = restFor(signal);
  const sound = await readSound(file, 0, seconds);
  for (const side of sound ?? []) side.reverse();
  if (kind === 'sound') {
    if (!sound) throw new Error('There is no sound in it.');
    return new Blob([wavOf(sound, SOUND_RATE)], { type: 'audio/wav' });
  }
  const input = open(file);
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  let started = false;
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !(await track.canDecode())) throw new Error('This clip cannot be read.');
    const times: number[] = [];
    for await (const packet of new EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) times.push(packet.timestamp);
    times.sort((a, b) => a - b);
    const [width, height] = [track.displayWidth, track.displayHeight].map((side) => Math.max(2, Math.round(side / 2) * 2));
    const canvas = document.createElement('canvas');
    Object.assign(canvas, { width, height });
    const context = canvas.getContext('2d', { alpha: false });
    if (!context || times.length === 0) throw new Error('This clip cannot be read.');
    const video = new CanvasSource(canvas, { codec: 'avc', bitrate: Math.min(24_000_000, Math.max(6_000_000, width * height * 9)), keyFrameInterval: 0.5 });
    output.addVideoTrack(video);
    const soundCodec = sound ? ((await canEncodeAudio('aac').catch(() => false)) ? 'aac' : (await canEncodeAudio('opus').catch(() => false)) ? 'opus' : null) : null;
    const audio = sound && soundCodec ? new AudioBufferSource({ codec: soundCodec, bitrate: SOUND_BITS }) : null;
    if (audio) output.addAudioTrack(audio);
    await output.start();
    started = true;
    if (audio && sound) {
      const buffer = new AudioBuffer({ numberOfChannels: 2, length: sound[0].length, sampleRate: SOUND_RATE });
      sound.forEach((side, index) => buffer.copyToChannel(side as Float32Array<ArrayBuffer>, index));
      await audio.add(buffer);
    }
    const end = Math.max(seconds, times[times.length - 1] + 1 / 60);
    const lastsUntil = (index: number) => times[index + 1] ?? end;
    // A few pictures at a time, from the last to the first: a clip is only ever read forwards.
    const atOnce = Math.max(6, Math.min(60, Math.floor(TURNED_AT_ONCE_BYTES / (width * height * 4))));
    for (let after = times.length; after > 0; after -= atOnce) {
      const first = Math.max(0, after - atOnce);
      const held: CanvasImageSource[] = [];
      for await (const shown of new CanvasSink(track, { poolSize: atOnce + 1 }).canvasesAtTimestamps(times.slice(first, after).map((time) => time + 0.0005))) {
        if (shown) held.push(shown.canvas);
        await rest();
      }
      for (let index = held.length - 1; index >= 0; index--) {
        const place = first + index;
        context.drawImage(held[index], 0, 0, width, height);
        await video.add(Math.max(0, end - lastsUntil(place)), Math.max(0.001, lastsUntil(place) - times[place]));
      }
      onPart(1 - first / times.length);
      await rest();
    }
    await output.finalize();
    if (!target.buffer) throw new Error('The encoder returned no file.');
    return new Blob([target.buffer], { type: 'video/mp4' });
  } catch (error) {
    if (started) await output.cancel().catch(() => {});
    throw error;
  } finally {
    input.dispose();
  }
}

export type EditFileOf = (source: VideoEditSource) => { file: Blob; url: string; width: number; height: number } | null;

export type EditExportOutcome =
  /** `sound`: whole; `opus` where this browser wrote it in a way that not every player reads; `none` where it can write none, and there was some to write. */
  | { ok: true; film: Blob; width: number; height: number; seconds: number; sound: 'whole' | 'opus' | 'none' }
  /** `unseen`: something in the film could not be shown, and would have been black. */
  | { ok: false; reason: 'unsupported' | 'cancelled' | 'unseen' | 'failed'; message: string };

/** The film as it is to be written: without its captions where they go beside it as a file of their own. */
const filmToWrite = (doc: VideoEditDoc, captions: boolean): VideoEditDoc => (captions ? doc : { ...doc, texts: doc.texts.filter((text) => !text.caption) });

export interface EditExportOptions {
  siteFamily?: string;
  signal?: AbortSignal;
  /** 0 to 1. */
  onProgress?: (part: number) => void;
}

/** Whether this browser can make a film of this size at all. */
export async function canExportEdit(doc: VideoEditDoc, settings: EditExportSettings): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined') return false;
  const plan = planEditExport(doc.aspect, Math.max(1, planVideoEdit(doc).length), settings);
  return canEncodeVideo('avc', { width: plan.width, height: plan.height, bitrate: plan.videoBits }).catch(() => false);
}

/** One sound as it goes into the film. */
interface Laid {
  /** What it is: a shot's own, a thing's on top, a voice by its id, or any other. */
  of: string;
  source: VideoEditSource;
  start: number;
  end: number;
  /** The moment of its source that is heard at each moment of the film. */
  momentAt(time: number): number;
  volumeAt(time: number): number;
  pitch?: number;
  effect?: VideoEditSoundEffect;
  /** Where another piece of the same sound goes on without a break. */
  joined?: { start: boolean; end: boolean };
}

/** Whether one shot's sound is the other's, going on as it was: a clip that was cut in two and left so. One that is louder than the other, or changed another way, is a sound of its own and comes in out of nothing. */
const goesOn = (plan: VideoEditPlan, one: PlacedShot | undefined, next: PlacedShot | undefined): boolean => {
  if (!one || !next || one.shot.source.id !== next.shot.source.id || one.shot.source.back !== next.shot.source.back) return false;
  const [now, then] = [one.shot, next.shot];
  return Math.abs(one.to - next.from) < 0.002 && Math.abs(soundTime(one, one.to) - soundTime(next, next.from)) < 0.004
    && !now.ramp && !then.ramp && now.speed === then.speed && now.pitch === then.pitch && now.effect === then.effect
    && Math.abs(shotVolumeAt(plan, one, one.to - 1e-6) - shotVolumeAt(plan, next, next.from)) < 0.02;
};

function soundsOf(plan: VideoEditPlan): Laid[] {
  // A picture held in a clip has no sound of its own: the clip may go on under it without a break.
  const clips = plan.shots.filter(({ shot }) => shot.media !== 'picture');
  return [
    ...clips.map((placed, index): Laid => ({
      of: 'shot', source: placed.shot.source, start: placed.from, end: placed.to,
      momentAt: (time) => soundTime(placed, time), volumeAt: (time) => shotVolumeAt(plan, placed, time), pitch: placed.shot.pitch, effect: placed.shot.effect,
      joined: { start: goesOn(plan, clips[index - 1], placed), end: goesOn(plan, placed, clips[index + 1]) },
    })),
    ...plan.layers.flatMap(({ item, start, end }): Laid[] => (item.media === 'picture' || item.muted ? [] : [{
      of: 'layer', source: item.source, start, end, momentAt: (time) => item.in + time - start, volumeAt: () => item.volume,
    }])),
    ...plan.sounds.map((placed): Laid => ({
      of: placed.item.role === 'voice' ? placed.item.id : 'sound', source: placed.item.source, start: placed.start, end: placed.end,
      momentAt: (time) => soundSourceTime(placed, time), volumeAt: (time) => soundVolumeAt(plan, placed, time), pitch: placed.item.pitch, effect: placed.item.effect,
    })),
  ];
}

/** Sounds laid into one mix, each as loud, as fast and as changed as the film has it, and what comes of it. Null where nothing is heard. */
async function mixOf(sounds: readonly Laid[], seconds: number, fileOf: EditFileOf, signal: AbortSignal | undefined): Promise<AudioBuffer | null> {
  const context = new OfflineAudioContext(2, Math.max(1, Math.ceil(seconds * SOUND_RATE)), SOUND_RATE);
  const rest = restFor(signal);
  let heard = false;
  for (const { source, start, end, momentAt, volumeAt, pitch, effect, joined } of sounds) {
    if (signal?.aborted) return null;
    // On the mix's own samples from end to end, so a clip that was cut in two goes on to the sample.
    const first = Math.round(start * SOUND_RATE);
    const length = Math.round(end * SOUND_RATE) - first;
    if (length < 1) continue;
    const [begins, long] = [first / SOUND_RATE, length / SOUND_RATE];
    const steps = Math.max(2, Math.ceil(long / VOLUME_STEP_S) + 1);
    const volumes = Float32Array.from({ length: steps }, (_, index) => volumeAt(Math.min(end - 1e-6, Math.max(start, begins + (long * index) / (steps - 1)))));
    if (volumes.every((volume) => volume <= 0)) continue;
    const file = fileOf(source);
    if (!file) continue;
    const from = Math.max(0, momentAt(begins));
    const place = (at: number) => (momentAt(begins + at / SOUND_RATE) - from) * SOUND_RATE;
    // Looked at all along: a shot that slows in the middle is back in step by its half and its end.
    const asItIs = !pitch && Array.from({ length: 17 }, (_, part) => (length * part) / 16).every((at) => Math.abs(place(at) - at) < 48);
    const sound = await readSound(file.file, from, from + place(length) / SOUND_RATE + (asItIs ? 0 : LAID_AROUND_S));
    if (!sound || sound.every((side) => side.every((sample) => sample === 0))) continue;
    const played = asItIs ? sound : await playSoundGently(sound, { length, place, pitch }, SOUND_RATE, rest);
    // Laid out of pieces, it does not end where another laid out of its own begins.
    softenEnds(played, SOUND_RATE, { start: !(asItIs && joined?.start), end: !(asItIs && joined?.end) });
    const buffer = context.createBuffer(2, played[0].length, SOUND_RATE);
    played.forEach((side, index) => buffer.copyToChannel(side as Float32Array<ArrayBuffer>, index));
    const node = context.createBufferSource();
    const gain = context.createGain();
    node.buffer = buffer;
    gain.gain.setValueCurveAtTime(volumes, begins, Math.max(0.001, long));
    node.connect(gain);
    if (effect) {
      const { in: into, out } = effectNodes(context, effect);
      gain.connect(into);
      out.connect(context.destination);
    } else gain.connect(context.destination);
    node.start(begins, 0, long);
    heard = true;
  }
  return heard && !signal?.aborted ? context.startRendering() : null;
}

const sidesOf = (mixed: AudioBuffer): Float32Array[] => [mixed.getChannelData(0), mixed.getChannelData(1)];

/** The film's whole sound, mixed as the player mixes it. Null for a film with none. */
async function mixSound(plan: VideoEditPlan, fileOf: EditFileOf, signal: AbortSignal | undefined, forTheWeb: boolean): Promise<AudioBuffer | null> {
  const mixed = await mixOf(soundsOf(plan), plan.length, fileOf, signal);
  if (!mixed || signal?.aborted) return null;
  const sides = sidesOf(mixed);
  if (forTheWeb) {
    const louder = gainToWeb(loudnessOf(sides, SOUND_RATE));
    if (Math.abs(louder - 1) > 0.02) for (const side of sides) for (let index = 0; index < side.length; index++) side[index] *= louder;
  }
  limitSound(sides, SOUND_RATE);
  return mixed;
}

/** What some sounds are between two moments of the film, as a film of its own. */
const partOfSounds = (sounds: readonly Laid[], from: number, to: number): Laid[] => sounds.flatMap((sound) => {
  const [start, end] = [Math.max(sound.start, from), Math.min(sound.end, to)];
  if (end - start < 0.02) return [];
  return [{
    ...sound, start: start - from, end: end - from, joined: undefined,
    momentAt: (time: number) => sound.momentAt(time + from), volumeAt: (time: number) => sound.volumeAt(time + from),
  }];
});

/** A line somebody says that the rest of the film covers. */
export interface CoveredLine {
  /** The voice, or the caption that writes it down. */
  id: string;
  /** Moments of the film. */
  start: number;
  end: number;
  words: string;
  /** How much louder it has to be, in decibels. */
  short: number;
}

/** A line is understood when it is this many decibels louder than all else, and one that is not is brought to the second. */
const CLEAR_DB = 4;
const RAISED_DB = 7;

/**
 * Listens to every line of a film against the music and the noise there is while it is said: a voice
 * by itself, and what a caption writes down by the shots under it. `lines` is how many were listened to,
 * `unheard` how many could not be: what says them, or something over them, is not here.
 */
export async function coveredLines(doc: VideoEditDoc, fileOf: EditFileOf, signal?: AbortSignal): Promise<{ lines: number; unheard: number; covered: CoveredLine[] }> {
  const plan = planVideoEdit(doc);
  const sounds = soundsOf(plan);
  const voices = plan.sounds.filter(({ item }) => item.role === 'voice').map(({ item, start, end }) => ({ id: item.id, start, end, words: item.name, by: item.id }));
  const said = plan.texts
    .filter(({ item, start, end }) => item.caption && !voices.some((voice) => Math.min(voice.end, end) - Math.max(voice.start, start) > 0.1))
    .map(({ item, start, end }) => ({ id: item.id, start, end, words: item.words, by: 'shot' }));
  const covered: CoveredLine[] = [];
  let [lines, unheard] = [0, 0];
  for (const { by, ...line } of [...voices, ...said].sort((one, other) => one.start - other.start)) {
    const heard = partOfSounds(sounds, line.start, line.end);
    const loudness = async (part: Laid[]) => {
      const mixed = part.length > 0 ? await mixOf(part, line.end - line.start, fileOf, signal) : null;
      return mixed ? loudnessOf(sidesOf(mixed), SOUND_RATE) : Number.NEGATIVE_INFINITY;
    };
    if (heard.some((sound) => !fileOf(sound.source))) {
      unheard += 1;
      continue;
    }
    const voice = await loudness(heard.filter(({ of }) => of === by));
    // A caption over a shot that is silent writes down nothing that is said.
    if (!Number.isFinite(voice)) continue;
    lines += 1;
    const over = voice - (await loudness(heard.filter(({ of }) => of !== by)));
    if (over < CLEAR_DB) covered.push({ ...line, short: RAISED_DB - over });
    if (signal?.aborted) break;
  }
  return { lines, unheard, covered };
}

interface Frames {
  /** The next frame, in the order the times were given. */
  next(): Promise<EditPicture | null>;
  close(): void;
}

/** Waits for something a browser says of a clip, and not for ever: one that never says it would hold up the film without a word. */
const told = (most: number, wait: (yes: () => void, no: (error: Error) => void) => void): Promise<void> => new Promise((resolve, reject) => {
  const late = setTimeout(() => reject(new Error('A clip did not answer.')), most);
  const settle = <Value extends unknown[]>(then: (...value: Value) => void) => (...value: Value) => {
    clearTimeout(late);
    then(...value);
  };
  wait(settle(resolve), settle(reject));
});

/** A clip's frames at these moments, by the browser's decoder, or by its player where it has no decoder for the file. */
async function framesOf(file: { file: Blob; url: string }, times: number[]): Promise<Frames> {
  const input = open(file.file);
  const track = await input.getPrimaryVideoTrack().catch(() => null);
  if (track && (await track.canDecode().catch(() => false))) {
    const first = await track.getFirstTimestamp();
    // A moment that falls on the edge of a frame is that frame, not the one before it.
    const frames = new CanvasSink(track, { poolSize: 2, alpha: true }).canvasesAtTimestamps(times.map((time) => Math.max(first, time + 0.002)));
    let last: EditPicture | null = null;
    return {
      async next() {
        const { value } = await frames.next();
        if (value) last = { image: value.canvas as HTMLCanvasElement, width: value.canvas.width, height: value.canvas.height };
        return last;
      },
      close() {
        void frames.return?.();
        input.dispose();
      },
    };
  }
  input.dispose();
  const player = document.createElement('video');
  player.muted = true;
  player.preload = 'auto';
  await told(OPENED_MOST_MS, (yes, no) => {
    player.onloadeddata = () => yes();
    player.onerror = () => no(new Error('A clip did not open.'));
    player.src = file.url;
  });
  let index = 0;
  return {
    async next() {
      const time = times[index++];
      if (time === undefined) return null;
      if (Math.abs(player.currentTime - time) > 0.001) {
        await told(FOUND_MOST_MS, (yes) => {
          player.onseeked = () => yes();
          player.currentTime = time;
        });
      }
      return { image: player, width: player.videoWidth, height: player.videoHeight };
    },
    close() {
      player.removeAttribute('src');
      player.load();
    },
  };
}

const still = (url: string): Promise<EditPicture | null> => new Promise((resolve) => {
  const image = new Image();
  image.onload = () => resolve({ image, width: image.naturalWidth, height: image.naturalHeight });
  image.onerror = () => resolve(null);
  image.src = url;
});

/** Lets the page breathe between frames: a press on Cancel is heard and the progress is painted. */
const breathe = (): Promise<void> => new Promise((resolve) => {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    resolve();
  };
  channel.port2.postMessage(null);
});

export async function exportEdit(doc: VideoEditDoc, settings: EditExportSettings, fileOf: EditFileOf, options: EditExportOptions = {}): Promise<EditExportOutcome> {
  const { signal } = options;
  // Music makes way for a caption whether it is seen or not.
  const heard = planVideoEdit(doc);
  const size = planEditExport(doc.aspect, heard.length, settings);
  // What is seen comes and goes with a picture, never between two of them.
  const plan = planOnPictures(planVideoEdit(filmToWrite(doc, settings.captions !== false)), size.fps);
  if (plan.length <= 0 || !(await canExportEdit(doc, settings))) return { ok: false, reason: 'unsupported', message: '' };
  const CANCELLED = { ok: false, reason: 'cancelled', message: '' } as const;

  const painter = createEditPainter(createEditLookMaker(), options.siteFamily);
  const playing = new Map<string, Frames>();
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  let started = false;
  try {
    options.onProgress?.(0.01);
    const sound = await mixSound(heard, fileOf, signal, settings.loud !== false);
    if (signal?.aborted) return CANCELLED;
    const soundCodec = sound ? ((await canEncodeAudio('aac').catch(() => false)) ? 'aac' : (await canEncodeAudio('opus').catch(() => false)) ? 'opus' : null) : null;

    // Which moments of which clip the film shows, before any is opened: each is then read once, in order.
    const moments = new Map<string, { source: VideoEditSource; times: number[]; picture: boolean }>();
    const timeOf = (frame: number) => frame / size.fps;
    const note = (id: string, source: VideoEditSource, picture: boolean, at: number) => {
      const seen = moments.get(id) ?? { source, times: [], picture };
      seen.times.push(at);
      moments.set(id, seen);
    };
    for (let frame = 0; frame < size.frames; frame++) {
      const time = timeOf(frame);
      for (const { placed, at } of screenAt(plan, time).shots) note(placed.shot.id, placed.shot.source, placed.shot.media === 'picture' && placed.shot.of === undefined, at);
      for (const { item, start } of itemsAt(plan.layers, time)) note(item.id, item.source, item.media === 'picture', item.in + (time - start));
    }
    const pictures = new Map<string, EditPicture | null>();
    for (const [id, { source, picture }] of moments) {
      if (!picture) continue;
      const file = fileOf(source);
      pictures.set(id, file ? await still(file.url) : null);
    }

    const canvas = document.createElement('canvas');
    canvas.width = size.width;
    canvas.height = size.height;
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) return { ok: false, reason: 'failed', message: 'There was nothing to draw on.' };
    const video = new CanvasSource(canvas, { codec: 'avc', bitrate: size.videoBits, keyFrameInterval: 2 });
    output.addVideoTrack(video, { frameRate: size.fps });
    const audio = sound && soundCodec ? new AudioBufferSource({ codec: soundCodec, bitrate: size.soundBits }) : null;
    if (audio) output.addAudioTrack(audio);
    await output.start();
    started = true;
    const stop = async () => {
      await output.cancel().catch(() => {});
      return CANCELLED;
    };

    // The sound goes in a second ahead of the pictures, so the file is laid out evenly.
    let soundAt = 0;
    const layMoreSound = async (until: number) => {
      while (audio && sound && soundAt < Math.min(sound.length, until * SOUND_RATE)) {
        const length = Math.min(SOUND_RATE, sound.length - soundAt);
        const part = new AudioBuffer({ numberOfChannels: 2, length, sampleRate: SOUND_RATE });
        for (let side = 0; side < 2; side++) part.copyToChannel(sound.getChannelData(side).subarray(soundAt, soundAt + length) as Float32Array<ArrayBuffer>, side);
        await audio.add(part);
        soundAt += length;
      }
    };

    for (let frame = 0; frame < size.frames; frame++) {
      if (signal?.aborted) return await stop();
      const time = timeOf(frame);
      await layMoreSound(time + 1);
      const shown = new Map<string, EditPicture | null>();
      const wanted = [
        ...screenAt(plan, time).shots.map(({ placed }) => placed.shot.id),
        ...itemsAt(plan.layers, time).map(({ item }) => item.id),
      ];
      for (const id of wanted) {
        const moment = moments.get(id);
        if (!moment) continue;
        if (moment.picture) {
          shown.set(id, pictures.get(id) ?? null);
          continue;
        }
        let frames = playing.get(id);
        if (!frames) {
          const file = fileOf(moment.source);
          if (!file) continue;
          frames = await framesOf(file, moment.times);
          playing.set(id, frames);
        }
        shown.set(id, await frames.next());
      }
      for (const [id, frames] of playing) {
        if (wanted.includes(id)) continue;
        frames.close();
        playing.delete(id);
      }
      const { missing } = painter.paint(context, plan, time, size, { shot: ({ placed }) => shown.get(placed.shot.id) ?? null, layer: ({ item }) => shown.get(item.id) ?? null });
      if (missing > 0) {
        await output.cancel().catch(() => {});
        return { ok: false, reason: 'unseen', message: '' };
      }
      await video.add(time, 1 / size.fps);
      if (frame % 3 === 0) {
        options.onProgress?.(0.05 + (0.93 * (frame + 1)) / size.frames);
        await breathe();
      }
    }
    await layMoreSound(heard.length + 1);
    if (signal?.aborted) return await stop();
    await output.finalize();
    if (signal?.aborted) return CANCELLED;
    if (!target.buffer) return { ok: false, reason: 'failed', message: 'The encoder returned no file.' };
    options.onProgress?.(1);
    return { ok: true, film: new Blob([target.buffer], { type: 'video/mp4' }), width: size.width, height: size.height, seconds: heard.length, sound: sound === null || soundCodec === 'aac' ? 'whole' : soundCodec ?? 'none' };
  } catch (error) {
    if (started) await output.cancel().catch(() => {});
    return signal?.aborted ? CANCELLED : { ok: false, reason: 'failed', message: error instanceof Error ? error.message : String(error) };
  } finally {
    for (const frames of playing.values()) frames.close();
    painter.dispose();
  }
}

/** Pictures of an edit at these moments, drawn as its film is, one after another. Each is good until the next is asked for. */
async function* picturesOf(doc: VideoEditDoc, times: readonly number[], side: number, fileOf: EditFileOf, siteFamily?: string): AsyncGenerator<HTMLCanvasElement | null> {
  const plan = planVideoEdit(doc);
  const { width, height } = planEditExport(doc.aspect, 1, { side, fps: 30 });
  const canvas = document.createElement('canvas');
  Object.assign(canvas, { width, height });
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) return;
  const painter = createEditPainter(createEditLookMaker(), siteFamily);
  try {
    for (const time of times) {
      const seen = [
        ...screenAt(plan, time).shots.map(({ placed: { shot }, at }) => ({ id: shot.id, source: shot.source, at: shot.media === 'picture' && shot.of === undefined ? null : at })),
        ...itemsAt(plan.layers, time).map(({ item, start }) => ({ id: item.id, source: item.source, at: item.media === 'picture' ? null : item.in + (time - start) })),
      ];
      const shown = new Map<string, EditPicture | null>();
      const reading: Frames[] = [];
      for (const { id, source, at } of seen) {
        const file = fileOf(source);
        if (!file) continue;
        const frames = at === null ? null : await framesOf(file, [at]);
        if (frames) reading.push(frames);
        shown.set(id, frames ? await frames.next() : await still(file.url));
      }
      const { missing } = painter.paint(context, plan, time, { width, height }, { shot: ({ placed }) => shown.get(placed.shot.id) ?? null, layer: ({ item }) => shown.get(item.id) ?? null });
      for (const frames of reading) frames.close();
      yield missing > 0 && seen.length > 0 && [...shown.values()].every((picture) => !picture) ? null : canvas;
    }
  } finally {
    painter.dispose();
  }
}

const pngOf = (canvas: HTMLCanvasElement): Promise<Blob | null> => new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));

/** The film at one moment, as a picture to keep. */
export async function pictureAt(doc: VideoEditDoc, time: number, fileOf: EditFileOf, siteFamily?: string): Promise<Blob | null> {
  for await (const canvas of picturesOf(doc, [time], 1080, fileOf, siteFamily)) return canvas && pngOf(canvas);
  return null;
}

/** Small pictures from all along the film, each told as it is drawn: the whole of it at one look. */
export async function filmPictures(doc: VideoEditDoc, times: readonly number[], fileOf: EditFileOf, onPicture: (index: number, picture: HTMLCanvasElement) => void, { siteFamily, signal }: Pick<EditExportOptions, 'siteFamily' | 'signal'> = {}): Promise<void> {
  let index = 0;
  for await (const canvas of picturesOf(doc, times, 180, fileOf, siteFamily)) {
    if (signal?.aborted) return;
    if (canvas) {
      const copy = document.createElement('canvas');
      Object.assign(copy, { width: canvas.width, height: canvas.height });
      copy.getContext('2d')?.drawImage(canvas, 0, 0);
      onPicture(index, copy);
    }
    index += 1;
    await breathe();
  }
}

/** What the light and the colour of a film come to at some of its moments, taken together. */
async function filmTone(doc: VideoEditDoc, times: readonly number[], fileOf: EditFileOf): Promise<PictureTone> {
  const all: Uint8ClampedArray[] = [];
  for await (const canvas of picturesOf(doc, times, 90, fileOf)) {
    const data = canvas?.getContext('2d')?.getImageData(0, 0, canvas.width, canvas.height).data;
    if (data) all.push(data);
  }
  const pixels = new Uint8ClampedArray(all.reduce((sum, data) => sum + data.length, 0));
  let at = 0;
  for (const data of all) {
    pixels.set(data, at);
    at += data.length;
  }
  return toneOf(pixels);
}

/**
 * The colour that makes a shot read as something else does: another shot as it is seen, that one's end
 * against this one's start, or a moment of a picture or a clip that is not in the film. Null where one
 * of them cannot be drawn.
 */
export async function lookLike(doc: VideoEditDoc, shotId: string, like: string | { visual: NewVisual; at: number }, fileOf: EditFileOf): Promise<ReturnType<typeof lookBetween>> {
  const size = { width: 16, height: 9 };
  const here = filmPictureDoc(doc, shotId, 'next', size);
  const other = typeof like === 'string' ? filmPictureDoc(doc, like, 'next', size) : { ...here, shots: [makeShot(like.visual)] };
  if (!here.shots[0] || !other.shots[0]) return null;
  // As it was filmed: what is worked out is all the colour it is given.
  here.shots[0] = { ...here.shots[0], look: { ...VIDEO_EDIT_PLAIN_LOOK } };
  const [long, wide] = [planVideoEdit(here).length, planVideoEdit(other).length];
  const from = await filmTone(here, [0.02, Math.min(0.5, long / 3), long / 2], fileOf);
  const to = await filmTone(other, typeof like === 'string' ? [wide / 2, Math.max(0, wide - 0.5), Math.max(0, wide - 0.02)] : [Math.min(like.at, Math.max(0, wide - 0.02))], fileOf);
  return lookBetween(from, to);
}

/** The first or the last picture of an edit of one shot (filmPictureDoc): what a new shot is filmed from. */
export async function edgePicture(doc: VideoEditDoc, edge: 'first' | 'last', fileOf: EditFileOf): Promise<Blob | null> {
  if (!doc.shots[0] || !fileOf(doc.shots[0].source)) return null;
  // The last picture is the last one that is there, a hair before the end.
  return pictureAt(doc, edge === 'first' ? 0 : Math.max(0, planVideoEdit(doc).length - 0.02), fileOf);
}
