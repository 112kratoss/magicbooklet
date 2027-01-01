/**
 * The editor's own sounds, each made from numbers when it is first wanted: nobody has to look for a
 * whoosh, nothing is downloaded and no licence comes with them. The same name is the same sound in
 * every browser, every time. Pure: a name in, samples out.
 */
import type { VideoEditStock } from './video-edit-doc';

export const STOCK_RATE = 48_000;
const TURN = 2 * Math.PI;

/** How long each is, known without making it. */
export const STOCK_SECONDS: Record<VideoEditStock, number> = {
  whoosh: 0.7, swish: 0.34, hit: 0.7, boom: 2.6, drop: 1.9, riser: 2.5, pop: 0.16, click: 0.06, tick: 0.08, ding: 1.8, shutter: 0.26, glitch: 0.5, sword: 1.1, heart: 1, wind: 5, rain: 5,
};

/** Noise that is the same every time. */
function noise(seed: number): () => number {
  let state = seed | 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 2_147_483_648 - 1;
  };
}

/** A filter whose place can move while it is heard: what lies under it, about it and over it. */
function filter(sharp: number): (x: number, hertz: number) => { low: number; band: number; high: number } {
  let [one, two] = [0, 0];
  const k = 1 / sharp;
  return (x, hertz) => {
    const g = Math.tan((Math.PI * Math.min(hertz, STOCK_RATE * 0.45)) / STOCK_RATE);
    const a = 1 / (1 + g * (g + k));
    const rest = x - two;
    const band = a * one + g * a * rest;
    const low = two + g * a * one + g * g * a * rest;
    one = 2 * band - one;
    two = 2 * low - two;
    return { low, band, high: x - k * band - low };
  };
}

/** A tone whose height moves: it is added up, so it never jumps. */
function tone(): (hertz: number) => number {
  let turn = 0;
  return (hertz) => {
    turn += (TURN * hertz) / STOCK_RATE;
    return Math.sin(turn);
  };
}

const fall = (time: number, over: number): number => (time < 0 ? 0 : Math.exp(-time / over));
const glide = (from: number, to: number, part: number): number => from * (to / from) ** Math.min(1, Math.max(0, part));
/** Up to its height at `top` of the way through, and down again. */
const swell = (part: number, top: number, steep: number): number => Math.sin((Math.PI / 2) * (part < top ? part / top : (1 - part) / (1 - top))) ** steep;

type Voice = (time: number, part: number) => [number, number];
const both = (value: number): [number, number] => [value, value];

/** Air going past: from one side to the other. */
function air(seed: number, sharp: number, [low, top, end]: [number, number, number], peak: number, steep: number): Voice {
  const [hiss, body] = [noise(seed), noise(seed * 3)];
  const [about, under] = [filter(sharp), filter(0.8)];
  return (_, part) => {
    const hertz = part < peak ? glide(low, top, part / peak) : glide(top, end, (part - peak) / (1 - peak));
    const level = swell(part, peak, steep);
    const wind = (about(hiss(), hertz).band * 1.6 + under(body(), 160).low * 0.9) * level;
    return [wind * Math.cos((Math.PI / 2) * part * 0.8), wind * Math.sin((Math.PI / 2) * (0.2 + part * 0.8))];
  };
}

const VOICES: Record<VideoEditStock, () => Voice> = {
  whoosh: () => air(7, 1.3, [260, 2_300, 420], 0.56, 2.4),
  swish: () => air(11, 1.9, [900, 5_600, 2_200], 0.45, 1.8),
  hit: () => {
    const [body, crack, dull] = [tone(), noise(13), filter(0.8)];
    return (time) => both(Math.tanh(body(glide(165, 46, time / 0.09)) * fall(time, 0.16) * 2.2 + dull(crack(), 3_400).low * fall(time, 0.022) * 1.5));
  },
  boom: () => {
    const [body, under, rumble, dull] = [tone(), tone(), noise(17), filter(0.7)];
    return (time) => both(Math.tanh((body(glide(92, 34, time / 0.35)) * 1.5 + under(glide(46, 24, time / 0.8)) * 0.8) * fall(time, 0.62) + dull(rumble(), glide(420, 90, time / 1.2)).low * fall(time, 0.7) * 2.4));
  },
  drop: () => {
    const [body, over] = [tone(), tone()];
    return (time, part) => {
      const hertz = glide(170, 30, part ** 0.8);
      return both(Math.tanh((body(hertz) * 1.4 + over(hertz * 2) * 0.22) * Math.min(1, time / 0.01) * (1 - part ** 4)));
    };
  },
  riser: () => {
    const [hiss, about] = [noise(19), filter(2.4)];
    const tones = [tone(), tone(), tone()];
    return (_, part) => {
      const up = part ** 2.1;
      const hertz = glide(110, 440, part);
      const sung = tones[0](hertz) + tones[1](hertz * 1.504) * 0.7 + tones[2](hertz * 2.008) * 0.5;
      const wind = about(hiss(), glide(240, 7_800, part)).band * 2.2;
      const tremble = 1 - 0.35 * part * (0.5 + 0.5 * Math.sin(TURN * glide(4, 18, part) * part * 2.5));
      const level = up * tremble;
      return [(wind + sung * 0.16) * level, (wind * 0.86 + sung * 0.2) * level];
    };
  },
  pop: () => {
    const body = tone();
    return (time) => both(body(glide(300, 980, time / 0.035)) * fall(time, 0.026) * Math.min(1, time / 0.0015));
  },
  click: () => {
    const [crack, about, body] = [noise(23), filter(3), tone()];
    return (time) => both(about(crack(), 2_600).band * fall(time, 0.0045) * 2.4 + body(1_750) * fall(time, 0.006) * 0.5);
  },
  tick: () => {
    const [crack, high, low] = [noise(29), filter(9), filter(6)];
    return (time) => {
      const struck = time < 0.0009 ? crack() * 6 : 0;
      return both(high(struck, 4_300).band * 1.5 + low(struck, 1_250).band * 1.2);
    };
  },
  ding: () => {
    const parts = [[1, 1, 0.62], [2.002, 0.42, 0.4], [2.99, 0.26, 0.26], [4.16, 0.16, 0.16], [5.43, 0.1, 0.1]].map(([times, level, over]) => ({ sing: tone(), times, level, over }));
    return (time) => {
      const rung = parts.reduce((sum, { sing, times, level, over }) => sum + sing(1_318.5 * times) * level * fall(time, over), 0);
      return both(rung * Math.min(1, time / 0.002));
    };
  },
  shutter: () => {
    const [crack, about, slide, body] = [noise(31), filter(2.2), filter(1.4), tone()];
    return (time) => {
      const hiss = crack();
      const clap = (at: number, over: number) => fall(time - at, over);
      return both(about(hiss, 2_900).band * (clap(0.004, 0.007) * 2.2 + clap(0.115, 0.011) * 2.6) + slide(hiss, 5_200).band * (time > 0.02 && time < 0.115 ? 0.22 : 0) + body(420) * clap(0.115, 0.014) * 0.5);
    };
  },
  glitch: () => {
    const roll = noise(37);
    const cuts = Array.from({ length: 16 }, () => ({ hertz: glide(110, 3_800, (roll() + 1) / 2), kind: Math.floor((roll() + 1) * 2), side: roll(), on: roll() > -0.55 }));
    const [hiss, body] = [noise(41), tone()];
    let kept = 0;
    let index = 0;
    return (time, part) => {
      const cut = cuts[Math.min(cuts.length - 1, Math.floor(part * cuts.length))];
      // A step in place of a slope: what makes it sound broken.
      if (index++ % 9 === 0) kept = cut.kind === 0 ? hiss() : Math.sign(body(cut.hertz * 9)) * (cut.kind === 1 ? 0.7 : 0.45);
      const value = cut.on ? kept * 0.8 * (1 - part * 0.4) : 0;
      return [value * (cut.side > 0.3 ? 0.35 : 1), value * (cut.side < -0.3 ? 0.35 : 1)];
    };
  },
  sword: () => {
    const parts = [2_140, 3_377, 4_712, 6_133, 7_941, 9_660].map((hertz, index) => ({ hertz, sing: tone(), level: [0.7, 1, 0.8, 0.6, 0.42, 0.28][index], over: 0.42 / (1 + index * 0.22) }));
    const [scrape, about] = [noise(43), filter(2.8)];
    return (time) => {
      const rung = parts.reduce((sum, { hertz, sing, level, over }, index) => sum + sing(hertz * (1 + 0.004 * Math.sin(TURN * (5 + index) * time))) * level * fall(time - 0.05, over), 0);
      const slid = about(scrape(), glide(1_900, 9_500, time / 0.16)).band * (time < 0.16 ? Math.sin((Math.PI * time) / 0.16) : 0) * 2.6;
      const ringing = rung * 0.34 * Math.min(1, time / 0.05);
      return [ringing + slid, ringing * 0.9 + slid * 0.8];
    };
  },
  heart: () => {
    const [one, two] = [tone(), tone()];
    return (time) => both(Math.tanh(one(glide(78, 42, time / 0.08)) * fall(time, 0.075) * Math.min(1, time / 0.006) * 2 + (time > 0.3 ? two(glide(66, 38, (time - 0.3) / 0.08)) * fall(time - 0.3, 0.09) * Math.min(1, (time - 0.3) / 0.006) * 1.5 : 0)));
  },
  wind: () => {
    const [hiss, other] = [noise(47), noise(53)];
    const [left, right] = [filter(2.1), filter(2.1)];
    return (time, part) => {
      const gust = 0.55 + 0.3 * Math.sin(TURN * 0.23 * time + 1) + 0.15 * Math.sin(TURN * 0.61 * time);
      const hertz = 260 + 620 * gust;
      const level = gust * Math.min(1, part / 0.08, (1 - part) / 0.08);
      return [left(hiss(), hertz).band * level, right(other(), hertz * 1.13).band * level];
    };
  },
  rain: () => {
    const [hiss, other, roll] = [noise(59), noise(61), noise(67)];
    const [left, right] = [filter(0.7), filter(0.7)];
    let drops: Array<{ at: number; hertz: number; level: number; side: number }> = [];
    return (time, part) => {
      if (roll() > 0.9985) drops = [...drops.slice(-14), { at: time, hertz: 2_000 + 1_900 * (1 + roll()), level: 0.1 + 0.16 * (1 + roll()), side: (1 + roll()) / 2 }];
      let [a, b] = [left(hiss(), 1_500).high * 0.3, right(other(), 1_500).high * 0.3];
      for (const drop of drops) {
        const since = time - drop.at;
        if (since > 0.03) continue;
        const pip = Math.sin(TURN * drop.hertz * since) * fall(since, 0.005) * drop.level;
        a += pip * (1 - drop.side);
        b += pip * drop.side;
      }
      const level = Math.min(1, part / 0.06, (1 - part) / 0.06);
      return [a * level, b * level];
    };
  },
};

/** How loud each comes out at its loudest: weather lies under a scene, a hit stands on it. */
const LOUDEST: Partial<Record<VideoEditStock, number>> = { wind: 0.5, rain: 0.42, ding: 0.62, tick: 0.6, click: 0.6, sword: 0.7, glitch: 0.55, pop: 0.7 };

/** The samples of one of the editor's own sounds, left and right, at 48,000 a second. */
export function makeStock(name: VideoEditStock): [Float32Array, Float32Array] {
  const seconds = STOCK_SECONDS[name];
  const length = Math.round(seconds * STOCK_RATE);
  const out: [Float32Array, Float32Array] = [new Float32Array(length), new Float32Array(length)];
  const voice = VOICES[name]();
  let peak = 0;
  for (let index = 0; index < length; index++) {
    const [left, right] = voice(index / STOCK_RATE, index / length);
    // Every one ends in silence, so it can be cut off anywhere near its end.
    const end = Math.min(1, (length - index) / (STOCK_RATE * 0.012));
    out[0][index] = left * end;
    out[1][index] = right * end;
    peak = Math.max(peak, Math.abs(out[0][index]), Math.abs(out[1][index]));
  }
  const level = (LOUDEST[name] ?? 0.86) / Math.max(1e-6, peak);
  for (const side of out) for (let index = 0; index < length; index++) side[index] *= level;
  return out;
}
