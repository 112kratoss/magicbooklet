/**
 * What a sound can be made to sound like: over a telephone, in a hall, through a wall. The same few
 * nodes stand behind a sound while it is played and when the film is written, so both are one sound.
 */
import type { VideoEditSoundEffect } from './video-edit-doc';

/** How long an effect goes on after the sound itself has stopped. */
export const EFFECT_TAIL_S: Record<VideoEditSoundEffect, number> = { echo: 1.6, hall: 1.8, stadium: 2.6, phone: 0, muffled: 0 };

/** What a room answers to a clap: noise that dies away, darker as it does. The same every time. */
function roomOf(context: BaseAudioContext, seconds: number, late: number, bright: number): AudioBuffer {
  const length = Math.round(context.sampleRate * seconds);
  const room = context.createBuffer(2, length, context.sampleRate);
  const wait = Math.round(context.sampleRate * late);
  for (let side = 0; side < 2; side++) {
    const samples = room.getChannelData(side);
    let state = side === 0 ? 40_503 : 65_029;
    let dull = 0;
    for (let index = wait; index < length; index++) {
      state ^= state << 13;
      state ^= state >>> 17;
      state ^= state << 5;
      const part = (index - wait) / (length - wait);
      dull += ((state >>> 0) / 2_147_483_648 - 1 - dull) * bright * (1 - part * 0.7);
      samples[index] = dull * Math.exp(-5.5 * part);
    }
  }
  return room;
}

/** The nodes of an effect: a sound goes in at one end and comes out at the other. */
export function effectNodes(context: BaseAudioContext, effect: VideoEditSoundEffect): { in: AudioNode; out: AudioNode } {
  const level = (value: number): GainNode => {
    const node = context.createGain();
    node.gain.value = value;
    return node;
  };
  const filter = (type: BiquadFilterType, hertz: number, sharp = 0.7): BiquadFilterNode => {
    const node = context.createBiquadFilter();
    node.type = type;
    node.frequency.value = hertz;
    node.Q.value = sharp;
    return node;
  };
  const start = level(1);
  const out = level(1);
  if (effect === 'phone' || effect === 'muffled') {
    const row = effect === 'phone'
      ? [filter('highpass', 420), filter('highpass', 420), filter('peaking', 1_700, 1.1), filter('lowpass', 3_100), filter('lowpass', 3_100), level(1.5)]
      : [filter('lowpass', 520), filter('lowpass', 700), level(1.25)];
    if (row[2] instanceof BiquadFilterNode && effect === 'phone') row[2].gain.value = 6;
    row.reduce<AudioNode>((from, node) => from.connect(node), start).connect(out);
    return { in: start, out };
  }
  if (effect === 'echo') {
    const later = context.createDelay(1);
    later.delayTime.value = 0.29;
    const dull = filter('lowpass', 2_900);
    const again = level(0.42);
    start.connect(out);
    start.connect(later).connect(dull).connect(level(0.55)).connect(out);
    dull.connect(again).connect(later);
    return { in: start, out };
  }
  const room = context.createConvolver();
  room.buffer = effect === 'hall' ? roomOf(context, 1.9, 0.012, 0.55) : roomOf(context, 2.8, 0.09, 0.38);
  start.connect(level(effect === 'hall' ? 0.85 : 0.72)).connect(out);
  start.connect(filter('highpass', effect === 'hall' ? 140 : 260)).connect(room).connect(level(effect === 'hall' ? 0.7 : 1.05)).connect(out);
  return { in: start, out };
}
