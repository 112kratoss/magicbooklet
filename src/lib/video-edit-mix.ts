/**
 * What is heard in a film, and how each sound lies in its mix: the rules alone, with no file read and
 * nothing played. The page mixes by them with the browser's own mixer (video-edit-media.ts) and the
 * server sample by sample (`mixFilm` in video-edit-film-make.ts), so a film sounds the same whoever makes it.
 */
import type { VideoEditSoundEffect, VideoEditSource } from './video-edit-doc';
import { gainToWeb, LAID_AROUND_S, limitSound, loudnessOf } from './video-edit-sound';
import { shotVolumeAt, soundSourceTime, soundTime, soundVolumeAt, type PlacedShot, type VideoEditPlan } from './video-edit-time';

export const SOUND_RATE = 48_000;
/** How finely a fade is followed. */
const VOLUME_STEP_S = 0.01;

/** One sound as it goes into the film. */
export interface Laid {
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

/** Everything that is heard in a film. */
export function soundsOf(plan: VideoEditPlan): Laid[] {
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

/** How one sound lies in the mix. */
export interface SoundLie {
  /** Its first sample of the mix, and how many it has. */
  first: number;
  length: number;
  /** The same in seconds. */
  begins: number;
  long: number;
  /** The part of its file that is read. */
  from: number;
  to: number;
  /** The place in what was read, in samples, that is heard at each of its own. */
  place(at: number): number;
  /** Heard as the file has it, sample for sample. */
  asItIs: boolean;
  /** How loud it is at even steps from its beginning to its end, with a straight line from each to the next. */
  volumes: Float32Array<ArrayBuffer>;
}

/** Null where nothing of it is heard. */
export function lieOf({ start, end, momentAt, volumeAt, pitch }: Pick<Laid, 'start' | 'end' | 'momentAt' | 'volumeAt' | 'pitch'>): SoundLie | null {
  // On the mix's own samples from end to end, so a clip that was cut in two goes on to the sample.
  const first = Math.round(start * SOUND_RATE);
  const length = Math.round(end * SOUND_RATE) - first;
  if (length < 1) return null;
  const [begins, long] = [first / SOUND_RATE, length / SOUND_RATE];
  const steps = Math.max(2, Math.ceil(long / VOLUME_STEP_S) + 1);
  const volumes = Float32Array.from({ length: steps }, (_, index) => volumeAt(Math.min(end - 1e-6, Math.max(start, begins + (long * index) / (steps - 1)))));
  if (volumes.every((volume) => volume <= 0)) return null;
  const from = Math.max(0, momentAt(begins));
  const place = (at: number) => (momentAt(begins + at / SOUND_RATE) - from) * SOUND_RATE;
  // Looked at all along: a shot that slows in the middle is back in step by its half and its end.
  const asItIs = !pitch && Array.from({ length: 17 }, (_, part) => (length * part) / 16).every((at) => Math.abs(place(at) - at) < 48);
  return { first, length, begins, long, from, to: from + place(length) / SOUND_RATE + (asItIs ? 0 : LAID_AROUND_S), place, asItIs, volumes };
}

/** The last thing done to a mix, in place: as loud as the web plays films where that was asked for, and never past what a player can take. */
export function finishMix(sides: Float32Array[], forTheWeb: boolean): void {
  if (forTheWeb) {
    const louder = gainToWeb(loudnessOf(sides, SOUND_RATE));
    if (Math.abs(louder - 1) > 0.02) for (const side of sides) for (let index = 0; index < side.length; index++) side[index] *= louder;
  }
  limitSound(sides, SOUND_RATE);
}
