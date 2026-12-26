/** Arithmetic on sound for an edit's export. Pure: numbers in, numbers out. */

/**
 * Plays sound faster or slower without making it higher or lower, as the preview's own clips do. Short
 * overlapping pieces are laid closer together or further apart, each moved a little to where it best
 * continues the one before (WSOLA). `speed` 2 answers half as many samples.
 */
export function stretchSound(channels: readonly Float32Array[], speed: number, sampleRate: number): Float32Array[] {
  const length = channels[0]?.length ?? 0;
  if (speed === 1 || length === 0) return channels.map((channel) => channel.slice());
  const target = Math.max(1, Math.round(length / speed));
  const piece = Math.round(sampleRate * 0.06);
  const step = Math.floor(piece / 2);
  const reach = Math.round(sampleRate * 0.012);
  if (length <= piece * 2) return channels.map((channel) => Float32Array.from({ length: target }, (_, index) => channel[Math.min(length - 1, Math.round(index * speed))]));

  // One mono line to listen to: every channel is moved together, or the picture of the sound comes apart.
  const mono = new Float32Array(length);
  for (const channel of channels) for (let index = 0; index < length; index++) mono[index] += channel[index] / channels.length;
  const shape = Float32Array.from({ length: piece }, (_, index) => 0.5 - 0.5 * Math.cos((2 * Math.PI * index) / piece));
  const out = channels.map(() => new Float32Array(target + piece));
  const weight = new Float32Array(target + piece);

  let previous = 0;
  for (let at = 0; at < target; at += step) {
    const ideal = Math.round(at * speed);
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

/**
 * Keeps a mix from tearing where loud sounds meet: the level comes down just before a peak and back
 * after it, and is not touched anywhere else.
 */
export function limitSound(channels: Float32Array[], sampleRate: number, most = 0.97): void {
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
    for (const channel of channels) for (let at = from; at < Math.min(length, to); at += 8) peak = Math.max(peak, Math.abs(channel[at]));
    return Math.min(1, peak);
  });
}
