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
  ALL_FORMATS, AudioBufferSink, AudioBufferSource, BlobSource, BufferTarget, CanvasSink, CanvasSource, Input, Mp4OutputFormat, Output, canEncodeAudio, canEncodeVideo,
} from 'mediabunny';

import type { VideoEditDoc, VideoEditSource } from './video-edit-doc';
import { planEditExport, type EditExportSettings } from './video-edit-export-plan';
import { createEditLookMaker } from './video-edit-look';
import { createEditPainter, type EditPicture } from './video-edit-paint';
import { limitSound, soundPeaks, stretchSound } from './video-edit-sound';
import { STILL_LOOK_S, STILL_RATE, stillFor, type StillEnds } from './video-edit-still';
import { itemsAt, planVideoEdit, screenAt, shotVolumeAt, soundVolumeAt, type VideoEditPlan } from './video-edit-time';

const open = (file: Blob): Input => new Input({ source: new BlobSource(file), formats: ALL_FORMATS });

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

/** A part of a file's sound as plain samples at the film's rate, or null where it has none that can be read. */
async function readSound(file: Blob, from: number, to: number, context: BaseAudioContext): Promise<Float32Array[] | null> {
  const frames = Math.max(1, Math.round((to - from) * context.sampleRate));
  const whole = async (): Promise<Float32Array[] | null> => {
    const all = await context.decodeAudioData(await file.arrayBuffer()).catch(() => null);
    if (!all) return null;
    const at = Math.round(from * all.sampleRate);
    return [0, 1].map((side) => {
      const out = new Float32Array(frames);
      out.set(all.getChannelData(Math.min(side, all.numberOfChannels - 1)).subarray(at, at + frames));
      return out;
    });
  };
  const input = open(file);
  try {
    const track = await input.getPrimaryAudioTrack().catch(() => null);
    if (!track) return null;
    if (!(await track.canDecode())) return await whole();
    const out = [new Float32Array(frames), new Float32Array(frames)];
    for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers(Math.max(0, from - 0.05), to)) {
      const rate = buffer.sampleRate / context.sampleRate;
      const start = Math.round((timestamp - from) * context.sampleRate);
      const length = Math.round(buffer.length / rate);
      for (let side = 0; side < 2; side++) {
        const heard = buffer.getChannelData(Math.min(side, buffer.numberOfChannels - 1));
        for (let index = Math.max(0, -start); index < length && start + index < frames; index++) {
          const place = index * rate;
          const left = Math.floor(place);
          const near = heard[Math.min(heard.length - 1, left)];
          out[side][start + index] = rate === 1 ? near : near + (heard[Math.min(heard.length - 1, left + 1)] - near) * (place - left);
        }
      }
    }
    return out;
  } catch {
    return await whole().catch(() => null);
  } finally {
    input.dispose();
  }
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
  const sound = await readSound(file, from, to, new OfflineAudioContext(1, 1, 8_000));
  return sound ? soundPeaks(sound, count) : [];
}

export type EditFileOf = (source: VideoEditSource) => { file: Blob; url: string; width: number; height: number } | null;

export type EditExportOutcome =
  /** `silent`: this browser can write no sound into a film, and there was some to write. */
  | { ok: true; film: Blob; width: number; height: number; seconds: number; silent: boolean }
  | { ok: false; reason: 'unsupported' | 'cancelled' | 'failed'; message: string };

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

const SOUND_RATE = 48_000;
/** How finely a fade is followed. */
const VOLUME_STEP_S = 0.01;

/** The film's whole sound, mixed as the player mixes it. Null for a film with none. */
async function mixSound(plan: VideoEditPlan, fileOf: EditFileOf, signal: AbortSignal | undefined): Promise<AudioBuffer | null> {
  const context = new OfflineAudioContext(2, Math.max(1, Math.ceil(plan.length * SOUND_RATE)), SOUND_RATE);
  let heard = false;
  const lay = async (source: VideoEditSource, start: number, end: number, from: number, to: number, speed: number, volumeAt: (time: number) => number) => {
    if (signal?.aborted) return;
    const steps = Math.max(2, Math.ceil((end - start) / VOLUME_STEP_S) + 1);
    const volumes = Float32Array.from({ length: steps }, (_, index) => volumeAt(Math.min(end - 1e-6, start + ((end - start) * index) / (steps - 1))));
    if (volumes.every((volume) => volume <= 0)) return;
    const file = fileOf(source);
    const sound = file ? await readSound(file.file, from, to, context) : null;
    if (!sound || sound.every((side) => side.every((sample) => sample === 0))) return;
    const played = stretchSound(sound, speed, SOUND_RATE);
    const buffer = context.createBuffer(2, played[0].length, SOUND_RATE);
    played.forEach((side, index) => buffer.copyToChannel(side as Float32Array<ArrayBuffer>, index));
    const node = context.createBufferSource();
    const gain = context.createGain();
    node.buffer = buffer;
    gain.gain.setValueCurveAtTime(volumes, start, Math.max(0.001, end - start));
    node.connect(gain).connect(context.destination);
    node.start(start, 0, end - start);
    heard = true;
  };
  for (const placed of plan.shots) {
    const { shot } = placed;
    if (shot.media === 'clip') await lay(shot.source, placed.start, placed.end, shot.in, shot.out, shot.speed, (time) => shotVolumeAt(plan, placed, time));
  }
  for (const placed of plan.layers) {
    const { item } = placed;
    if (item.media === 'clip' && !item.muted) await lay(item.source, placed.start, placed.end, item.in, item.in + placed.end - placed.start, 1, () => item.volume);
  }
  for (const placed of plan.sounds) await lay(placed.item.source, placed.start, placed.end, placed.item.in, placed.item.in + placed.end - placed.start, 1, (time) => soundVolumeAt(plan, placed, time));
  if (!heard || signal?.aborted) return null;
  const mixed = await context.startRendering();
  limitSound([mixed.getChannelData(0), mixed.getChannelData(1)], SOUND_RATE);
  return mixed;
}

interface Frames {
  /** The next frame, in the order the times were given. */
  next(): Promise<EditPicture | null>;
  close(): void;
}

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
  player.src = file.url;
  await new Promise<void>((resolve, reject) => {
    player.onloadeddata = () => resolve();
    player.onerror = () => reject(new Error('A clip did not open.'));
  });
  let index = 0;
  return {
    async next() {
      const time = times[index++];
      if (time === undefined) return null;
      if (Math.abs(player.currentTime - time) > 0.001) {
        await new Promise<void>((resolve) => {
          player.onseeked = () => resolve();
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
  const plan = planVideoEdit(doc);
  const size = planEditExport(doc.aspect, plan.length, settings);
  if (plan.length <= 0 || !(await canExportEdit(doc, settings))) return { ok: false, reason: 'unsupported', message: '' };
  const CANCELLED = { ok: false, reason: 'cancelled', message: '' } as const;

  const painter = createEditPainter(createEditLookMaker(), options.siteFamily);
  const playing = new Map<string, Frames>();
  const target = new BufferTarget();
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target });
  let started = false;
  try {
    options.onProgress?.(0.01);
    const sound = await mixSound(plan, fileOf, signal);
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
      for (const { placed, at } of screenAt(plan, time).shots) note(placed.shot.id, placed.shot.source, placed.shot.media === 'picture', at);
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
      painter.paint(context, plan, time, size, { shot: ({ placed }) => shown.get(placed.shot.id) ?? null, layer: ({ item }) => shown.get(item.id) ?? null });
      await video.add(time, 1 / size.fps);
      if (frame % 3 === 0) {
        options.onProgress?.(0.05 + (0.93 * (frame + 1)) / size.frames);
        await breathe();
      }
    }
    await layMoreSound(plan.length + 1);
    if (signal?.aborted) return await stop();
    await output.finalize();
    if (signal?.aborted) return CANCELLED;
    if (!target.buffer) return { ok: false, reason: 'failed', message: 'The encoder returned no file.' };
    options.onProgress?.(1);
    return { ok: true, film: new Blob([target.buffer], { type: 'video/mp4' }), width: size.width, height: size.height, seconds: plan.length, silent: sound !== null && soundCodec === null };
  } catch (error) {
    if (started) await output.cancel().catch(() => {});
    return signal?.aborted ? CANCELLED : { ok: false, reason: 'failed', message: error instanceof Error ? error.message : String(error) };
  } finally {
    for (const frames of playing.values()) frames.close();
    painter.dispose();
  }
}

/** The first or the last picture of an edit of one shot (filmPictureDoc): what a new shot is filmed from. */
export async function edgePicture(doc: VideoEditDoc, edge: 'first' | 'last', fileOf: EditFileOf): Promise<Blob | null> {
  const [shot] = doc.shots;
  const file = shot && fileOf(shot.source);
  if (!file) return null;
  const plan = planVideoEdit(doc);
  const { width, height } = planEditExport(doc.aspect, 1, { side: 1080, fps: 30 });
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false });
  if (!context) return null;
  const painter = createEditPainter(createEditLookMaker());
  // The last picture is the last one that is there, a hair before the end.
  const time = edge === 'first' ? 0 : Math.max(0, plan.length - 0.02);
  const [on] = screenAt(plan, time).shots;
  const frames = shot.media === 'picture' ? null : await framesOf(file, [on.at]);
  try {
    const shown = frames ? await frames.next() : await still(file.url);
    if (!shown) return null;
    painter.paint(context, plan, time, { width, height }, { shot: () => shown, layer: () => null });
    return await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  } finally {
    frames?.close();
    painter.dispose();
  }
}
