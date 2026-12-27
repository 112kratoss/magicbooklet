/** Arithmetic on sound, for an edit's export and for the copies its player hears. Pure: numbers in, numbers out. */

/** How a piece of sound is played: how many samples come out, and the sample of it that is heard at each of them. */
export interface SoundPlay {
  length: number;
  place(at: number): number;
  /** Half tones higher, or lower where it is less than 0. */
  pitch?: number;
}

/** Half of how many samples a sound is read from at a time: more is truer, and slower. */
const HALF = 16;
/** Places between one sample and the next that the curve is worked out for; between two of those it is a straight line. */
const PHASES = 128;
/** How steeply the curve dies away (Kaiser's window): what it lets through that was not there is 70 decibels down. */
const STEEP = 7;

const bessel = (value: number): number => {
  let [sum, term] = [1, 1];
  for (let turn = 1; term > sum * 1e-9; turn++) {
    term *= (value / (2 * turn)) ** 2;
    sum += term;
  }
  return sum;
};

/** What each sample near a place weighs in what is heard there, for every one of PHASES places from one sample to the next. `cut` is how much of the highest pitch stays. */
function curveOf(cut: number, half: number): { reach: number; weights: Float32Array } {
  const reach = Math.ceil(half / cut);
  const across = reach * 2;
  const weights = new Float32Array((PHASES + 1) * across);
  for (let phase = 0; phase <= PHASES; phase++) {
    const row = weights.subarray(phase * across, (phase + 1) * across);
    let sum = 0;
    for (let tap = 0; tap < across; tap++) {
      const away = tap - (reach - 1) - phase / PHASES;
      const inside = 1 - (away / reach) ** 2;
      const angle = Math.PI * away * cut;
      row[tap] = inside <= 0 ? 0 : (angle === 0 ? 1 : Math.sin(angle) / angle) * bessel(STEEP * Math.sqrt(inside));
      sum += row[tap];
    }
    for (let tap = 0; tap < across; tap++) row[tap] /= sum;
  }
  return { reach, weights };
}

export interface SoundReader {
  /** What comes next of the sound, from its own sample `at` on. Where nothing comes there is silence. */
  take(at: number, part: readonly Float32Array[]): void;
  /** All that was read, once everything has come. */
  finish(): Float32Array[];
  /** How many samples past a place are needed to read there. */
  reach: number;
}

/**
 * Reads a sound at another rate than its own, from parts as they come: `length` samples, the first at the
 * place `from` of it and each `pace` of its samples after the one before. Its samples are joined first and
 * read between afterwards: rounding each part to the nearest sample, or a straight line between two of them,
 * is heard as a roughness over everything. What would be too high to be heard right is taken out.
 */
export function createSoundReader({ channels, from, pace, length, half = HALF }: { channels: number; from: number; pace: number; length: number; half?: number }): SoundReader {
  const out = Array.from({ length: channels }, () => new Float32Array(length));
  if (pace === 1 && Number.isInteger(from)) {
    // Every sample is there as it is.
    return {
      reach: 0,
      take(at, part) {
        const skip = Math.max(0, from - at);
        const index = at + skip - from;
        if (index < length) out.forEach((side, channel) => side.set((part[channel] ?? part[0]).subarray(skip, skip + length - index), index));
      },
      finish: () => out,
    };
  }
  const { reach, weights } = curveOf(Math.min(1, 1 / pace), half);
  const across = reach * 2;
  const room = Math.max(32_768, across * 4);
  const held = out.map(() => new Float32Array(room));
  const curve = new Float32Array(across);
  const firstFor = (index: number): number => Math.floor(from + index * pace) - reach + 1;
  let next = 0;
  /** The place in the sound of the first sample that is held. */
  let start = firstFor(0);

  /** Reads as far as what is held goes, and lets go of what is not needed any more. */
  const read = () => {
    for (; next < length; next++) {
      const place = from + next * pace;
      const middle = Math.floor(place);
      const at = middle - reach + 1 - start;
      if (at + across > room) break;
      const phase = (place - middle) * PHASES;
      const row = Math.floor(phase) * across;
      const part = phase - Math.floor(phase);
      for (let tap = 0; tap < across; tap++) curve[tap] = weights[row + tap] * (1 - part) + weights[row + across + tap] * part;
      for (let channel = 0; channel < channels; channel++) {
        const side = held[channel];
        let sum = 0;
        for (let tap = 0; tap < across; tap++) sum += side[at + tap] * curve[tap];
        out[channel][next] = sum;
      }
    }
    if (next >= length) return;
    const gone = firstFor(next) - start;
    for (const side of held) {
      side.copyWithin(0, gone);
      side.fill(0, Math.max(0, room - gone));
    }
    start += gone;
  };

  return {
    reach,
    take(at, part) {
      const count = part[0]?.length ?? 0;
      let done = Math.max(0, start - at);
      while (done < count && next < length) {
        const index = at + done - start;
        if (index >= room) {
          read();
          continue;
        }
        const now = Math.min(count - done, room - index);
        for (let channel = 0; channel < channels; channel++) held[channel].set((part[channel] ?? part[0]).subarray(done, done + now), index);
        done += now;
      }
    },
    finish() {
      while (next < length) read();
      return out;
    },
  };
}

const DOWN = Math.SQRT1_2;
/** What the channels of a sound with more than two of them give to the left and to the right, in the order browsers hand them over: the middle to both, the sides and the back each to its own. The one for the lowest is left out, as browsers leave it out. */
const TWO_OF: Record<number, readonly [number[], number[]]> = {
  3: [[1, 0, DOWN], [0, 1, DOWN]],
  4: [[0.5, 0, 0.5, 0], [0, 0.5, 0, 0.5]],
  5: [[1, 0, DOWN, DOWN, 0], [0, 1, DOWN, 0, DOWN]],
  6: [[1, 0, DOWN, 0, DOWN, 0], [0, 1, DOWN, 0, 0, DOWN]],
  8: [[1, 0, DOWN, 0, DOWN, 0, DOWN, 0], [0, 1, DOWN, 0, 0, DOWN, 0, DOWN]],
};

/** A sound's channels as a left and a right one. In a film's sound the speech is in the middle, and would be gone with it. */
export function twoChannels(channels: readonly Float32Array[]): Float32Array[] {
  const parts = TWO_OF[channels.length];
  if (!parts) return [channels[0], channels[1] ?? channels[0]];
  return parts.map((shares) => {
    const side = new Float32Array(channels[0].length);
    shares.forEach((share, index) => {
      if (share === 0) return;
      const channel = channels[index];
      for (let at = 0; at < side.length; at++) side[at] += channel[at] * share;
    });
    return side;
  });
}

/** Where sound goes as it is made: the place of the first sample, and a part of each channel that is good until the next. */
type Give = (at: number, part: readonly Float32Array[]) => void;

const STEP_S = 0.03;
/** How much of a sound is read past the part that is heard, so that the last of it is laid out of what is there. */
export const LAID_AROUND_S = 0.1;

/**
 * Sound laid out at another pace without being made higher or lower, as a browser's own player does.
 * Short overlapping pieces are laid closer together or further apart, each moved a little to where it
 * best continues the one before (WSOLA). Half of each lies under the next, one going as the other comes.
 * It rests now and then, so a page that lays a long one can breathe.
 */
function* laid(channels: readonly Float32Array[], target: number, place: (at: number) => number, sampleRate: number, give: Give): Generator<void, void> {
  const length = channels[0]?.length ?? 0;
  const step = Math.round(sampleRate * STEP_S);
  const reach = Math.round(sampleRate * 0.012);
  if (length <= step * 4) {
    give(0, channels.map((channel) => Float32Array.from({ length: target }, (_, index) => channel[Math.max(0, Math.min(length - 1, Math.round(place(index))))])));
    return;
  }
  const comes = Float32Array.from({ length: step }, (_, index) => 0.5 - 0.5 * Math.cos((Math.PI * index) / step));
  const out = channels.map(() => new Float32Array(step));
  // One line to listen to: every channel is moved together, or the picture of the sound comes apart.
  const heard = (at: number): number => {
    let sum = 0;
    if (at >= 0 && at < length) for (const channel of channels) sum += channel[at];
    return sum;
  };
  const near = new Float32Array(2 * reach + step);
  const goesOn = new Float32Array(Math.ceil(step / 4));

  let before = 0;
  for (let at = 0, turn = 1; at < target; at += step, turn++) {
    if (turn % 40 === 0) yield;
    let from = Math.round(place(at));
    if (at > 0) {
      // A piece is at its fullest a step after it begins. In slow motion that is further on in the sound than it is in
      // the picture, so it begins that much sooner: a blow would be heard before it is seen.
      from = Math.max(0, Math.round(place(at) - Math.max(0, step - (place(at) - place(at - step)))));
      // What would have come next had nothing been moved: the piece most like it is the one to lay down.
      const low = from - reach;
      for (let index = 0; index < near.length; index++) near[index] = heard(low + index);
      for (let index = 0; index < goesOn.length; index++) goesOn[index] = heard(before + step + index * 4);
      const likeAt = (shift: number): number => {
        let like = 0;
        for (let index = 0; index < goesOn.length; index++) like += near[shift + index * 4] * goesOn[index];
        return like;
      };
      let best = likeAt(reach);
      for (let shift = 0; shift <= 2 * reach; shift += 2) {
        const like = likeAt(shift);
        if (like > best) {
          best = like;
          from = low + shift;
        }
      }
    }
    const count = Math.min(step, target - at);
    channels.forEach((channel, index) => {
      const side = out[index];
      const there = (sample: number): number => (sample >= 0 && sample < length ? channel[sample] : 0);
      for (let sample = 0; sample < count; sample++) {
        // The first has nothing before it to come out of.
        side[sample] = at === 0 ? there(from + sample) : there(from + sample) * comes[sample] + there(before + step + sample) * (1 - comes[sample]);
      }
    });
    give(at, count === step ? out : out.map((side) => side.subarray(0, count)));
    before = from;
  }
}

function* playing(channels: readonly Float32Array[], { length, place, pitch = 0 }: SoundPlay, sampleRate: number): Generator<void, Float32Array[]> {
  const target = Math.max(1, Math.round(length));
  if (pitch === 0) {
    const out = channels.map(() => new Float32Array(target));
    yield* laid(channels, target, place, sampleRate, (at, part) => out.forEach((side, index) => side.set(part[index], at)));
    return out;
  }
  // Laid out longer by as much as it is then read faster, so it is as long as it was and only its pitch is not.
  const higher = 2 ** (pitch / 12);
  const reader = createSoundReader({ channels: channels.length, from: 0, pace: higher, length: target });
  yield* laid(channels, Math.ceil(target * higher) + reader.reach, (at) => place(at / higher), sampleRate, reader.take);
  return reader.finish();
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

/** One filter over a sound, a sample at a time: a second-order section, as every loudness meter is built of. */
function filterOf([b0, b1, b2, a1, a2]: readonly number[]): (sample: number) => number {
  let [x1, x2, y1, y2] = [0, 0, 0, 0];
  return (x) => {
    const y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x;
    y2 = y1;
    y1 = y;
    return y;
  };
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
  // What the ear makes of it, added up over every tenth of a second, four of which make a block. A film of ten minutes is not held once more for it.
  const tenths = new Float64Array(Math.ceil(length / hop));
  for (const channel of channels) {
    const [head, low] = [filterOf(HEAD), filterOf(LOW)];
    for (let index = 0; index < length; index++) {
      const heard = low(head(channel[index]));
      tenths[Math.floor(index / hop)] += heard * heard;
    }
  }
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

/** The loudest of each of `count` even parts of a sound between two of its samples, 0 to 1, from parts as they come: what a sound's strip is drawn from. Every sample is looked at, or a tone could fall between those that are. */
export function createPeakReader(from: number, to: number, count: number): { take(at: number, part: readonly Float32Array[]): void; finish(): number[] } {
  const peaks = new Float32Array(count);
  const each = Math.max(1e-6, (to - from) / count);
  return {
    take(at, part) {
      for (const side of part) {
        for (let index = Math.max(0, Math.ceil(from - at)); index < side.length; index++) {
          const bar = Math.floor((at + index - from) / each);
          if (bar >= count) break;
          const loud = Math.abs(side[index]);
          if (loud > peaks[bar]) peaks[bar] = loud;
        }
      }
    },
    finish: () => Array.from(peaks, (peak) => Math.min(1, peak)),
  };
}
