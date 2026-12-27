/**
 * Finds the beats of a piece of music, so cuts can stand on them. Where the sound suddenly grows in
 * any of its parts is a stroke; the pace is how far the strokes stand from their own likeness later
 * on; and the beats are the row of moments, that pace apart, which meets the most strokes (Ellis,
 * "Beat tracking by dynamic programming"). Pure: samples in, seconds out.
 */

const HOP_S = 0.01;
/** Paces looked for, in beats a minute. */
const SLOWEST = 60;
const QUICKEST = 190;
/** How much a row of beats is held to its pace against the strokes that lie beside it. */
const TIGHT = 90;

/** How suddenly the sound grows at each hundredth of a second, over its low, middle and high parts. */
function strokes(samples: Float32Array, rate: number): Float32Array {
  const hop = Math.max(1, Math.round(rate * HOP_S));
  const count = Math.floor(samples.length / hop);
  const out = new Float32Array(count);
  const share = (hertz: number) => 1 - Math.exp((-2 * Math.PI * hertz) / rate);
  const [lowShare, middleShare] = [share(180), share(1_800)];
  let [low, middle] = [0, 0];
  const before = [0, 0, 0];
  for (let index = 0; index < count; index++) {
    const power = [0, 0, 0];
    for (let at = index * hop; at < (index + 1) * hop; at++) {
      low += (samples[at] - low) * lowShare;
      middle += (samples[at] - middle) * middleShare;
      power[0] += low * low;
      power[1] += (middle - low) ** 2;
      power[2] += (samples[at] - middle) ** 2;
    }
    let grown = 0;
    power.forEach((value, part) => {
      const level = Math.log1p((value / hop) * 2_000);
      grown += Math.max(0, level - before[part]);
      // Falls away slowly, so one long note is one stroke.
      before[part] = Math.max(level, before[part] * 0.9);
    });
    out[index] = grown;
  }
  // Against what is usual around it, and in one measure for loud music and quiet.
  const wide = 50;
  let sum = 0;
  const even = new Float32Array(count);
  for (let index = 0; index < count + wide; index++) {
    if (index < count) sum += out[index];
    if (index >= 2 * wide + 1) sum -= out[index - 2 * wide - 1];
    const middleOf = index - wide;
    if (middleOf >= 0 && middleOf < count) even[middleOf] = Math.max(0, out[middleOf] - sum / (2 * wide + 1));
  }
  const spread = Math.sqrt(even.reduce((total, value) => total + value * value, 0) / Math.max(1, count));
  if (spread < 1e-4) return new Float32Array(count);
  return even.map((value) => value / spread);
}

/** How many hundredths of a second lie between two beats. */
function paceOf(stroke: Float32Array): number {
  const [least, most] = [Math.round(60 / QUICKEST / HOP_S), Math.round(60 / SLOWEST / HOP_S)];
  const like = new Float32Array(most * 2 + 2);
  for (let lag = least - 1; lag <= most * 2 + 1; lag++) {
    let sum = 0;
    for (let index = lag; index < stroke.length; index++) sum += stroke[index] * stroke[index - lag];
    like[lag] = sum / Math.max(1, stroke.length - lag);
  }
  let best = least;
  let height = Number.NEGATIVE_INFINITY;
  for (let lag = least; lag <= most; lag++) {
    // A beat comes again two beats later as well; about two a second is what feet tap to.
    const usual = Math.exp(-0.5 * (Math.log2((lag * HOP_S) / 0.5) / 0.9) ** 2);
    const score = (like[lag] + 0.5 * Math.max(like[lag * 2 - 1], like[lag * 2], like[lag * 2 + 1])) * usual;
    if (score > height) [best, height] = [lag, score];
  }
  // Between two hundredths, where the likeness is highest.
  const [left, middle, right] = [like[best - 1], like[best], like[best + 1]];
  const bend = left - 2 * middle + right;
  return best + (bend < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (left - right)) / bend)) : 0);
}

/** The beats of a sound in seconds from its start. None where nothing in it comes round. */
export function findBeats(samples: Float32Array, rate: number): number[] {
  const stroke = strokes(samples, rate);
  if (stroke.length < 200 || stroke.every((value) => value === 0)) return [];
  const pace = paceOf(stroke);
  const score = new Float32Array(stroke.length);
  const from = new Int32Array(stroke.length).fill(-1);
  const [near, far] = [Math.max(1, Math.round(pace * 0.5)), Math.round(pace * 2)];
  for (let index = 0; index < stroke.length; index++) {
    let best = 0;
    for (let back = near; back <= far && back <= index; back++) {
      const reached = score[index - back] - TIGHT * Math.log(back / pace) ** 2;
      if (reached > best) {
        best = reached;
        from[index] = index - back;
      }
    }
    score[index] = stroke[index] + best;
  }
  let last = stroke.length - 1;
  for (let index = Math.max(0, stroke.length - Math.round(pace * 1.2)); index < stroke.length; index++) if (score[index] > score[last]) last = index;
  const beats: number[] = [];
  for (let index = last; index >= 0; index = from[index]) beats.push(index);
  beats.reverse();
  // Before the music begins, and after it has gone, there is nothing to beat to.
  const loud = beats.map((index) => Math.max(...stroke.slice(Math.max(0, index - 4), index + 5)));
  const usual = [...loud].sort((a, b) => a - b)[Math.floor(loud.length / 2)] * 0.25;
  const [first, end] = [loud.findIndex((value) => value > usual), loud.length - 1 - [...loud].reverse().findIndex((value) => value > usual)];
  return first < 0 ? [] : beats.slice(first, end + 1).map((index) => Math.round((index + 0.5) * HOP_S * 1000) / 1000);
}
