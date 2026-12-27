/** Arithmetic on sound, for an edit's export and for the copies its player hears. Pure: numbers in, numbers out. */

/** How a piece of sound is played: how many samples come out, and the sample of it that is heard at each of them. */
export interface SoundPlay {
  length: number;
  place(at: number): number;
  /** Half tones higher, or lower where it is less than 0. */
  pitch?: number;
}

const PIECE_S = 0.06;

/**
 * Sound laid out at another pace without being made higher or lower, as a browser's own player does.
 * Short overlapping pieces are laid closer together or further apart, each moved a little to where it
 * best continues the one before (WSOLA). It rests now and then, so a page that lays a long one can
 * breathe.
 */
function* laid(channels: readonly Float32Array[], target: number, place: (at: number) => number, sampleRate: number): Generator<void, Float32Array[]> {
  const length = channels[0]?.length ?? 0;
  const piece = Math.round(sampleRate * PIECE_S);
  const step = Math.floor(piece / 2);
  const reach = Math.round(sampleRate * 0.012);
  if (length <= piece * 2) return channels.map((channel) => Float32Array.from({ length: target }, (_, index) => channel[Math.max(0, Math.min(length - 1, Math.round(place(index))))]));

  // One mono line to listen to: every channel is moved together, or the picture of the sound comes apart.
  const mono = new Float32Array(length);
  for (const channel of channels) for (let index = 0; index < length; index++) mono[index] += channel[index] / channels.length;
  const shape = Float32Array.from({ length: piece }, (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / piece));
  const out = channels.map(() => new Float32Array(target + piece));
  const weight = new Float32Array(target + piece);

  let previous = 0;
  let laidPieces = 0;
  for (let at = 0; at < target; at += step) {
    if (++laidPieces % 40 === 0) yield;
    const ideal = Math.round(place(at));
    let from = ideal;
    if (at > 0) {
      // What would have come next had nothing been moved: the piece most like it is the one to lay down.
      const natural = previous + step;
      let best = Number.NEGATIVE_INFINITY;
      for (let shift = -reach; shift <= reach; shift += 2) {
        const start = ideal + shift;
        if (start < 0 || start + step >= length || natural + step >= length) continue;
        let like = 0;
        for (let index = 0; index < step; index += 4) like += mono[start + index] * mono[natural + index];
        if (like > best) {
          best = like;
          from = start;
        }
      }
    }
    from = Math.max(0, Math.min(from, length - 1));
    for (let index = 0; index < piece && from + index < length; index++) {
      weight[at + index] += shape[index];
      for (let channel = 0; channel < out.length; channel++) out[channel][at + index] += channels[channel][from + index] * shape[index];
    }
    previous = from;
  }
  return out.map((channel) => {
    const whole = channel.subarray(0, target);
    for (let index = 0; index < target; index++) if (weight[index] > 1e-3) whole[index] /= weight[index];
    return whole.slice();
  });
}

const TAPS = 12;

/** Reads a sound at another rate, which makes it higher or lower. What would be too high to be heard right is taken out first. */
function readFaster(channel: Float32Array, rate: number, length: number): Float32Array {
  const cut = Math.min(1, 1 / rate);
  const out = new Float32Array(length);
  for (let index = 0; index < length; index++) {
    const place = index * rate;
    const middle = Math.floor(place);
    let sum = 0;
    let weight = 0;
    for (let tap = 1 - TAPS; tap <= TAPS; tap++) {
      const away = place - (middle + tap);
      const angle = Math.PI * away * cut;
      const share = (angle === 0 ? 1 : Math.sin(angle) / angle) * (0.5 + 0.5 * Math.cos((Math.PI * away) / (TAPS + 1)));
      weight += share;
      const at = middle + tap;
      if (at >= 0 && at < channel.length) sum += channel[at] * share;
    }
    out[index] = sum / weight;
  }
  return out;
}

function* playing(channels: readonly Float32Array[], { length, place, pitch = 0 }: SoundPlay, sampleRate: number): Generator<void, Float32Array[]> {
  const target = Math.max(1, Math.round(length));
  const higher = 2 ** (pitch / 12);
  // Laid out longer by as much as it is then read faster, so it is as long as it was and only its pitch is not.
  const long = yield* laid(channels, Math.max(1, Math.round(target * higher)), (at) => place(at / higher), sampleRate);
  if (pitch === 0) return long;
  const out: Float32Array[] = [];
  for (const channel of long) {
    out.push(readFaster(channel, higher, target));
    yield;
  }
  return out;
}

/** Plays a sound at another pace, at another pitch, or both. */
export function playSound(channels: readonly Float32Array[], play: SoundPlay, sampleRate: number): Float32Array[] {
  const turns = playing(channels, play, sampleRate);
  for (;;) {
    const turn = turns.next();
    if (turn.done) return turn.value;
  }
}

/** The same with a rest between its parts: `rest` is waited for, and may stop it by throwing. */
export async function playSoundGently(channels: readonly Float32Array[], play: SoundPlay, sampleRate: number, rest: () => Promise<void>): Promise<Float32Array[]> {
  const turns = playing(channels, play, sampleRate);
  for (;;) {
    const turn = turns.next();
    if (turn.done) return turn.value;
    await rest();
  }
}

/** Plays sound faster or slower without making it higher or lower. `speed` 2 answers half as many samples. */
export function stretchSound(channels: readonly Float32Array[], speed: number, sampleRate: number): Float32Array[] {
  const length = channels[0]?.length ?? 0;
  if (speed === 1 || length === 0) return channels.map((channel) => channel.slice());
  return playSound(channels, { length: Math.max(1, Math.round(length / speed)), place: (at) => at * speed }, sampleRate);
}

/** Takes the click off the ends of a piece that was cut out of a sound: far too short to be heard as a fade. */
export function softenEnds(channels: readonly Float32Array[], sampleRate: number, ends: { start: boolean; end: boolean } = { start: true, end: true }): void {
  const over = Math.round(sampleRate * 0.002);
  for (const channel of channels) {
    const most = Math.min(over, Math.floor(channel.length / 2));
    for (let index = 0; index < most; index++) {
      if (ends.start) channel[index] *= index / most;
      if (ends.end) channel[channel.length - 1 - index] *= index / most;
    }
  }
}

/** One filter over a sound: a second-order section, as every loudness meter is built of. */
function filtered(samples: Float32Array, [b0, b1, b2, a1, a2]: readonly number[]): Float32Array {
  const out = new Float32Array(samples.length);
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  for (let index = 0; index < samples.length; index++) {
    const x = samples[index];
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    [x2, x1, y2, y1] = [x1, x, y1, y];
    out[index] = y;
  }
  return out;
}

/** What the ear makes of a sound at 48,000 samples a second (ITU-R BS.1770): a head's own shape, then less of the lowest. */
const HEAD = [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585];
const LOW = [1, -2, 1, -1.99004745483398, 0.99007225036621];

/**
 * How loud a sound is, in LUFS, as the sites that play it measure it: the quiet parts of it are left
 * out of the count. Minus infinity for silence. Only at 48,000 samples a second.
 */
export function loudnessOf(channels: readonly Float32Array[], sampleRate = 48_000): number {
  const block = Math.round(sampleRate * 0.4);
  const hop = Math.round(sampleRate * 0.1);
  const length = channels[0]?.length ?? 0;
  if (length === 0) return Number.NEGATIVE_INFINITY;
  const heard = channels.map((channel) => filtered(filtered(channel, HEAD), LOW));
  // Sums over a tenth of a second, four of which make a block.
  const tenths = Array.from({ length: Math.max(1, Math.ceil(length / hop)) }, (_, index) => {
    let sum = 0;
    for (const channel of heard) for (let at = index * hop; at < Math.min(length, (index + 1) * hop); at++) sum += channel[at] * channel[at];
    return sum;
  });
  const blocks = length < block
    ? [tenths.reduce((sum, tenth) => sum + tenth, 0) / length]
    : Array.from({ length: Math.floor((length - block) / hop) + 1 }, (_, index) => (tenths[index] + tenths[index + 1] + tenths[index + 2] + tenths[index + 3]) / block);
  const level = (power: number) => -0.691 + 10 * Math.log10(Math.max(1e-12, power));
  const mean = (powers: number[]) => powers.reduce((sum, power) => sum + power, 0) / powers.length;
  const there = blocks.filter((power) => level(power) > -70);
  if (there.length === 0) return Number.NEGATIVE_INFINITY;
  const gate = level(mean(there)) - 10;
  return level(mean(there.filter((power) => level(power) > gate)));
}

/** What sites bring every film to, so one that is there already is left as it was made. */
export const WEB_LOUDNESS = -14;

/** What a film's sound is multiplied by to be as loud as that. Nothing is pulled up out of near silence. */
export function gainToWeb(loudness: number): number {
  if (!Number.isFinite(loudness) || loudness < -50) return 1;
  return 10 ** (Math.min(14, WEB_LOUDNESS - loudness) / 20);
}

/** The volumes that make sounds of these loudnesses equal: each brought to the one in the middle of them. */
export function evenVolumes(loudness: ReadonlyMap<string, number>, most: number): Map<string, number> {
  const heard = [...loudness.values()].filter((level) => level > -50).sort((a, b) => a - b);
  if (heard.length === 0) return new Map();
  const middle = heard[Math.floor(heard.length / 2)];
  return new Map([...loudness].flatMap(([id, level]) => (level > -50 ? [[id, Math.min(most, Math.max(0.05, 10 ** ((middle - level) / 20)))] as const] : [])));
}

/** A sound as a file any browser plays: plain samples behind a short head. */
export function wavOf(channels: readonly Float32Array[], sampleRate: number): ArrayBuffer {
  const length = channels[0]?.length ?? 0;
  const across = channels.length;
  const bytes = length * across * 2;
  const file = new DataView(new ArrayBuffer(44 + bytes));
  const word = (at: number, value: string) => [...value].forEach((letter, index) => file.setUint8(at + index, letter.charCodeAt(0)));
  word(0, 'RIFF');
  file.setUint32(4, 36 + bytes, true);
  word(8, 'WAVEfmt ');
  file.setUint32(16, 16, true);
  file.setUint16(20, 1, true);
  file.setUint16(22, across, true);
  file.setUint32(24, sampleRate, true);
  file.setUint32(28, sampleRate * across * 2, true);
  file.setUint16(32, across * 2, true);
  file.setUint16(34, 16, true);
  word(36, 'data');
  file.setUint32(40, bytes, true);
  let at = 44;
  for (let index = 0; index < length; index++) {
    for (const channel of channels) {
      file.setInt16(at, Math.max(-1, Math.min(1, channel[index])) * 32_767, true);
      at += 2;
    }
  }
  return file.buffer as ArrayBuffer;
}

/** The loudest a film's sound may be before it is packed into a file. Packing lifts a peak by about a decibel, and one above full scale crackles on a phone. */
export const LOUDEST_PEAK = 0.84;

/**
 * Keeps a mix from tearing where loud sounds meet: the level comes down just before a peak and back
 * after it, and is not touched anywhere else.
 */
export function limitSound(channels: Float32Array[], sampleRate: number, most = LOUDEST_PEAK): void {
  const length = channels[0]?.length ?? 0;
  const block = Math.max(1, Math.round(sampleRate * 0.005));
  const count = Math.ceil(length / block);
  const wanted = new Float32Array(count).fill(1);
  let loud = false;
  for (let index = 0; index < count; index++) {
    let peak = 0;
    for (const channel of channels) for (let at = index * block; at < Math.min(length, (index + 1) * block); at++) peak = Math.max(peak, Math.abs(channel[at]));
    if (peak > most) {
      wanted[index] = most / peak;
      loud = true;
    }
  }
  if (!loud) return;
  // The lowest level of the blocks around each, then an even slope between them.
  const REACH = 6;
  const held = wanted.map((_, index) => {
    let least = 1;
    for (let near = Math.max(0, index - REACH); near <= Math.min(count - 1, index + REACH); near++) least = Math.min(least, wanted[near]);
    return least;
  });
  const even = held.map((_, index) => {
    let sum = 0;
    let of = 0;
    for (let near = Math.max(0, index - REACH + 1); near <= Math.min(count - 1, index + REACH - 1); near++) {
      sum += held[near];
      of += 1;
    }
    return sum / of;
  });
  for (const channel of channels) {
    for (let at = 0; at < length; at++) {
      const place = at / block - 0.5;
      const left = Math.max(0, Math.min(count - 1, Math.floor(place)));
      const right = Math.min(count - 1, left + 1);
      const part = Math.max(0, Math.min(1, place - left));
      const level = even[left] * (1 - part) + even[right] * part;
      channel[at] = Math.max(-1, Math.min(1, channel[at] * level));
    }
  }
}

/** The loudest of each of `count` even parts of a sound, 0 to 1: what a sound's strip is drawn from. */
export function soundPeaks(channels: readonly Float32Array[], count: number): number[] {
  const length = channels[0]?.length ?? 0;
  return Array.from({ length: count }, (_, index) => {
    const from = Math.floor((index * length) / count);
    const to = Math.max(from + 1, Math.floor(((index + 1) * length) / count));
    let peak = 0;
    for (const channel of channels) for (let at = from; at < Math.min(length, to); at++) peak = Math.max(peak, Math.abs(channel[at]));
    return Math.min(1, peak);
  });
}
