/**
 * The bits an effect is drawn with at a moment: the tongues of a fire, the puffs of smoke, the
 * flakes of snow.
 *
 * Every bit's place is a formula of the effect's seed, the bit's number and the time, and of
 * nothing drawn before. So a frame is the same whether the shot was played to it, scrubbed to it or
 * exported alone, and the same on every machine.
 *
 * It hands each bit to a sink and keeps nothing, so a frame of thousands makes no garbage.
 */

import type { V3 } from '@/vendor/blockout/engine/types';

import {
  AURA_HALF_WIDTH,
  DUST_HEIGHT,
  SCENE_PARTICLES,
  SMOKE_CLIMB_S,
  SMOKE_LEAN,
  TRAIL_STEP_S,
  beamReach,
  effectBoundsAt,
  effectFamily,
  effectKind,
  effectMoment,
  effectStand,
  explosionMiddle,
  explosionReach,
  flightOf,
  fogsTogether,
  spreadReach,
  trailSeconds,
  type EffectFamily,
  type EffectHosts,
  type EffectMoment,
  type EffectStand,
  type LayoutEffect,
} from './layout-effects';

/** What a bit is drawn as: a `puff` is a ball, a `rod` a round bar, a `flake` a sliver. All hide what is behind them. */
export type BitKind = 'puff' | 'rod' | 'flake';
/**
 * One bit: the middle of it, half its width and half its length in metres, and its colour as
 * 0xrrggbb. Its length lies along `along` (of any size), or up where that is left out.
 */
export type BitSink = (kind: BitKind, x: number, y: number, z: number, wide: number, tall: number, colour: number, along?: V3, /** Of a bolt of lightning, which is seen through fog. */ bolt?: boolean) => void;

/** The tones of the hot family, from the heart of a flame out, and of smoke. */
export const HOT_TONES = { core: 0xffe169, bright: 0xffa21f, main: 0xff7414, deep: 0xf04a08 } as const;
export const AIR_TONES = { bright: 0xffffff, shade: 0xe4e8ee } as const;
/** Four tones of each family, the heart of a thing first. */
export const FAMILY_TONES: Record<EffectFamily, { core: number; bright: number; main: number; deep: number }> = {
  hot: HOT_TONES,
  energy: { core: 0xd9fbff, bright: 0x74ebff, main: 0x17d8ff, deep: 0x08a9e2 },
  air: { core: AIR_TONES.bright, bright: AIR_TONES.bright, main: AIR_TONES.bright, deep: AIR_TONES.shade },
  earth: { core: 0xc29a68, bright: 0xa97b4a, main: 0x8b5e34, deep: 0x6f4a29 },
};

/** A number from 0 to 1 for a seed and two counts. The same three always give the same one. */
export function bitNoise(seed: number, bit: number, salt: number): number {
  let h = (seed ^ Math.imul(bit + 1, 0x9e3779b1) ^ Math.imul(salt + 1, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

const TAU = Math.PI * 2;
const smooth = (from: number, to: number, value: number): number => {
  const share = Math.max(0, Math.min(1, (value - from) / (to - from)));
  return share * share * (3 - 2 * share);
};

/** How many bits an effect asks for, before a full scene makes it take fewer. */
export function bitsWanted(effect: Pick<LayoutEffect, 'kind' | 'strength'>): number {
  const most = effectKind(effect.kind).particles;
  return Math.round(most * (0.35 + 0.65 * effect.strength));
}

function fire(effect: LayoutEffect, moment: EffectMoment, place: V3, level: number, bits: number, put: BitSink): void {
  const size = effect.size!;
  const height = size * (0.35 + 0.65 * level);
  for (let i = 0; i < bits; i++) {
    const life = 0.75 + 0.55 * bitNoise(effect.seed, i, 0);
    // Under way at 0 s: each tongue is somewhere in its climb when the shot opens.
    const turns = moment.age / life + bitNoise(effect.seed, i, 1);
    const lap = Math.floor(turns);
    const climb = turns - lap;
    const angle = TAU * bitNoise(effect.seed, i, 2 + lap * 4);
    const out = Math.sqrt(bitNoise(effect.seed, i, 3 + lap * 4));
    const reach = 0.55 + 0.45 * bitNoise(effect.seed, i, 4 + lap * 4) * (1.15 - out * 0.5);
    // Wide at the foot and drawn in as it climbs, with a lick to one side and back.
    const spread = size * 0.27 * out * (1 - 0.72 * climb);
    const lick = size * 0.055 * climb * Math.sin(moment.age * 7 + i);
    const wide = size * (0.2 - 0.15 * climb) * (0.7 + 0.3 * bitNoise(effect.seed, i, 5 + lap * 4)) * smooth(0, 0.12, climb) * level;
    if (wide <= 0.002) continue;
    const heat = climb + out * 0.55;
    const colour = heat < 0.42 ? HOT_TONES.core : heat < 0.72 ? HOT_TONES.bright : heat < 1.15 ? HOT_TONES.main : HOT_TONES.deep;
    const tall = wide * (1.5 + climb);
    put('puff', place.x + Math.cos(angle) * spread + lick, place.y + wide * 0.5 + climb * reach * (height - tall * 0.5), place.z + Math.sin(angle) * spread, wide, tall, colour);
  }
}

function smoke(effect: LayoutEffect, moment: EffectMoment, place: V3, level: number, bits: number, put: BitSink): void {
  const size = effect.size!;
  const openedWithIt = effect.start <= 0;
  for (let i = 0; i < bits; i++) {
    const turns = moment.age / SMOKE_CLIMB_S + bitNoise(effect.seed, i, 0);
    const lap = Math.floor(turns);
    const climb = turns - lap;
    // Nothing is in the air that would have had to leave before the smoke began.
    if (!openedWithIt && climb * SMOKE_CLIMB_S > moment.age) continue;
    const angle = TAU * bitNoise(effect.seed, i, 1 + lap * 3) + climb * 1.2;
    const out = bitNoise(effect.seed, i, 2 + lap * 3);
    const spread = size * (0.03 + 0.13 * climb) * out;
    const wide = size * (0.05 + 0.115 * climb) * (0.75 + 0.5 * bitNoise(effect.seed, i, 3 + lap * 3)) * smooth(0, 0.08, climb) * (1 - smooth(0.82, 1, climb)) * level;
    if (wide <= 0.002) continue;
    put(
      'puff',
      place.x + Math.cos(angle) * spread + size * SMOKE_LEAN * climb ** 1.5,
      place.y + wide * 0.6 + climb * size * 0.88,
      place.z + Math.sin(angle) * spread,
      wide,
      wide,
      i % 3 === 0 ? AIR_TONES.shade : AIR_TONES.bright,
    );
  }
}

function explosion(effect: LayoutEffect, moment: EffectMoment, place: V3, level: number, bits: number, put: BitSink): void {
  const radius = effect.size! / 2;
  const { through, age } = moment;
  const reach = explosionReach(through);
  const middle = explosionMiddle(place.y, radius * reach);
  const balls = Math.round(bits * 0.5);
  const smokes = Math.round(bits * 0.28);
  const cooling = smooth(0.3, 0.72, through);
  for (let i = 0; i < balls; i++) {
    // Even over a ball: a height, an angle, and most of them near the skin.
    const up = 1 - 2 * ((i + 0.5) / balls);
    const angle = TAU * bitNoise(effect.seed, i, 0);
    const out = 0.35 + 0.65 * Math.sqrt(bitNoise(effect.seed, i, 1));
    const flat = Math.sqrt(1 - up * up);
    const at = radius * reach * out * 0.74;
    const wide = radius * (0.24 + 0.16 * bitNoise(effect.seed, i, 2)) * (0.45 + 0.55 * reach) * (1 - Math.min(1, cooling * (1.05 + 0.5 * bitNoise(effect.seed, i, 3)))) * level;
    if (wide <= 0.002) continue;
    const heat = out * 0.4 + through * 1.4 + 0.55 * bitNoise(effect.seed, i, 4);
    const colour = heat < 0.5 ? HOT_TONES.core : heat < 0.75 ? HOT_TONES.bright : heat < 1.15 ? HOT_TONES.main : HOT_TONES.deep;
    put('puff', place.x + Math.cos(angle) * flat * at, Math.max(wide * 0.3, middle + up * at + radius * 0.25 * cooling), place.z + Math.sin(angle) * flat * at, wide, wide, colour);
  }
  // What it leaves: smoke that swells out of the ball as it cools, and thins away by the end.
  const smoking = smooth(0.22, 0.55, through) * (1 - smooth(0.78, 1, through));
  for (let i = 0; i < smokes && smoking > 0; i++) {
    const bit = i + 1000;
    const angle = TAU * bitNoise(effect.seed, bit, 0);
    const up = bitNoise(effect.seed, bit, 1);
    const at = radius * (0.25 + 0.6 * bitNoise(effect.seed, bit, 2)) * (0.8 + 0.3 * through);
    const wide = radius * (0.26 + 0.18 * bitNoise(effect.seed, bit, 3)) * smoking * level;
    if (wide <= 0.002) continue;
    put('puff', place.x + Math.cos(angle) * at, middle + (up * 1.25 - 0.35) * radius + radius * 0.45 * through, place.z + Math.sin(angle) * at, wide, wide, i % 3 === 0 ? AIR_TONES.shade : AIR_TONES.bright);
  }
  // Pieces thrown out, each on its own arc, gone when it comes down.
  for (let i = 0; i < bits - balls - smokes; i++) {
    const bit = i + 2000;
    const angle = TAU * bitNoise(effect.seed, bit, 0);
    const speed = radius * (1.5 + 1.6 * bitNoise(effect.seed, bit, 1));
    const lift = radius * (1.6 + 2.6 * bitNoise(effect.seed, bit, 2));
    const y = middle * 0.6 + lift * age - 4.9 * age * age;
    const wide = Math.max(0.03, radius * 0.045) * (1 - smooth(0.55, 0.95, through)) * level;
    if (y < 0 || wide <= 0.002) continue;
    put('puff', place.x + Math.cos(angle) * speed * age, y, place.z + Math.sin(angle) * speed * age, wide, wide, i % 2 === 0 ? HOT_TONES.main : HOT_TONES.bright);
  }
}

/** Snow falls through three boxes round the camera, a near, a middle and a far one, metres across. */
const SNOW_BOXES = [7, 16, 38] as const;
/** Rain is thin, so it is kept closer, where there is enough of it to be seen. */
const RAIN_BOXES = [6, 11, 24] as const;
/** Every other drop, so that rain is seen before fog and before white. */
const RAIN_SHADE = 0xbcc6d2;
/** The way the wind blows it: along +X and a little toward the camera's side of the scene. */
const WIND = { x: 0.94, z: 0.34 } as const;

/** Metres a second a flake goes, by how hard it snows: a drift, or a gale that drives it flat. */
export function snowVelocity(strength: number): V3 {
  const wind = 0.4 + 11 * strength ** 2;
  return { x: WIND.x * wind, y: -(1 + 1.4 * strength), z: WIND.z * wind };
}

const wrapped = (value: number, box: number): number => value - box * Math.floor(value / box);

/** Metres a second a drop goes: far faster down than snow, and leaning with the wind. */
export function rainVelocity(strength: number): V3 {
  const wind = 0.6 + 6 * strength ** 2;
  return { x: WIND.x * wind, y: -(8 + 2 * strength), z: WIND.z * wind };
}

/** What falls all round the camera: flakes that sway, or drops that streak. */
function falling(effect: LayoutEffect, moment: EffectMoment, camera: V3, level: number, bits: number, put: BitSink): void {
  const wet = effect.kind === 'rain';
  const going = wet ? rainVelocity(effect.strength) : snowVelocity(effect.strength);
  const pace = Math.hypot(going.x, going.y, going.z);
  // As far as it goes while a film camera's shutter is open.
  const streak = pace / 60;
  const count = Math.round(bits * level);
  const boxes = wet ? RAIN_BOXES : SNOW_BOXES;
  for (let i = 0; i < count; i++) {
    const box = boxes[i % boxes.length]!;
    // Each has one place in a lattice of boxes that fills the world, so the camera moves through
    // the weather and does not carry it along.
    const sway = wet ? 0 : 0.12 * Math.sin(moment.age * 1.7 + i);
    const x = camera.x - box / 2 + wrapped(bitNoise(effect.seed, i, 0) * box + going.x * moment.age + sway - camera.x + box / 2, box);
    const y = camera.y - box / 2 + wrapped(bitNoise(effect.seed, i, 1) * box + going.y * moment.age - camera.y + box / 2, box);
    const z = camera.z - box / 2 + wrapped(bitNoise(effect.seed, i, 2) * box + going.z * moment.age - camera.z + box / 2, box);
    if (y < 0) continue;
    const far = Math.hypot(x - camera.x, y - camera.y, z - camera.z);
    // One on the lens would be a white blot over the picture, and a long one near it a slash.
    if (far < 1.5) continue;
    if (wet) {
      const wide = Math.min(far * 0.0019, Math.max(0.005, far * 0.0012));
      put('flake', x, y, z, wide, Math.min(streak * (1 + effect.strength), far * 0.045), i % 2 === 0 ? AIR_TONES.bright : RAIN_SHADE, going);
    } else {
      const wide = Math.min(far * 0.0034, Math.max(0.011 + 0.013 * bitNoise(effect.seed, i, 3), far * 0.0016));
      put('flake', x, y, z, wide, Math.max(wide, Math.min(streak, far * 0.013)), AIR_TONES.bright, going);
    }
  }
}

/* ---------------------------------------- what somebody does ---------------------------------------- */

const lengthOf = (v: V3): number => Math.hypot(v.x, v.y, v.z);
const minus = (a: V3, b: V3): V3 => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const cross = (a: V3, b: V3): V3 => ({ x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x });
const scaled = (v: V3, by: number): V3 => ({ x: v.x * by, y: v.y * by, z: v.z * by });
const toward = (v: V3): V3 => {
  const far = lengthOf(v);
  return far > 1e-6 ? scaled(v, 1 / far) : { x: 0, y: 1, z: 0 };
};
/** Two directions square to a way and to each other. */
function sides(way: V3): [V3, V3] {
  const one = toward(cross(way, Math.abs(way.y) < 0.9 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 }));
  return [one, cross(way, one)];
}
/** A direction for a bit, even over a ball. */
function anyWay(seed: number, bit: number, of: number): V3 {
  const up = 1 - (2 * (bit + 0.5)) / of;
  const angle = TAU * bitNoise(seed, bit, 40);
  const flat = Math.sqrt(1 - up * up);
  return { x: Math.cos(angle) * flat, y: up, z: Math.sin(angle) * flat };
}

function beam(effect: LayoutEffect, moment: EffectMoment, { place, end }: EffectStand, level: number, bits: number, put: BitSink): void {
  const tones = FAMILY_TONES[effectFamily(effect)];
  const whole = minus(end ?? place, place);
  const far = lengthOf(whole) * beamReach(effect, moment.age);
  if (far < 0.01) return;
  const way = toward(whole);
  const wide = (effect.size! / 2) * level * (0.9 + 0.1 * Math.sin(moment.age * 38));
  put('rod', place.x + way.x * (far / 2), place.y + way.y * (far / 2), place.z + way.z * (far / 2), wide, far / 2, tones.main, way);
  // Lumps of light that run along it, so that which way it goes can be seen in one frame after another.
  const lumps = Math.round(bits * 0.6);
  const pace = 14;
  const apart = Math.max(1.2, far / lumps);
  for (let i = 0; i * apart < far; i++) {
    const at = wrapped(i * apart + pace * moment.age, Math.max(apart, Math.ceil(far / apart) * apart));
    if (at > far) continue;
    put('puff', place.x + way.x * at, place.y + way.y * at, place.z + way.z * at, wide * 1.28, wide * 2.6, tones.bright, way);
  }
  const flare = Math.round(bits * 0.4);
  for (let i = 0; i < flare; i++) {
    const out = anyWay(effect.seed + Math.floor(moment.age * 24), i, flare);
    const by = wide * (0.8 + 1.6 * bitNoise(effect.seed, i, Math.floor(moment.age * 24)));
    put('puff', place.x + way.x * far + out.x * by, place.y + way.y * far + out.y * by, place.z + way.z * far + out.z * by, wide * 0.9, wide * 0.9, i % 2 === 0 ? tones.core : tones.bright);
  }
}

function projectile(effect: LayoutEffect, moment: EffectMoment, stand: EffectStand, level: number, bits: number, put: BitSink): void {
  const tones = FAMILY_TONES[effectFamily(effect)];
  const { head, tail } = flightOf(effect, moment.through, stand);
  const back = minus(tail, head);
  const wide = (effect.size! / 2) * level;
  for (let i = bits - 1; i > 0; i--) {
    const share = i / (bits - 1);
    const thin = wide * (1 - share) ** 0.7 * 0.86;
    if (thin <= 0.004) continue;
    put('puff', head.x + back.x * share, head.y + back.y * share, head.z + back.z * share, thin, thin, share < 0.3 ? tones.bright : share < 0.65 ? tones.main : tones.deep);
  }
  put('puff', head.x, head.y, head.z, wide, wide, tones.core);
}

function muzzleFlash(effect: LayoutEffect, moment: EffectMoment, { place, way }: EffectStand, level: number, bits: number, put: BitSink): void {
  if (!way) return impactFlash(effect, moment, { place, end: null, way, path: [] }, level, bits, put);
  const tones = FAMILY_TONES[effectFamily(effect)];
  const size = effect.size! * level * (1 - 0.55 * smooth(0.45, 1, moment.through));
  const [across, over] = sides(way);
  const spikes = bits - 1;
  for (let i = 0; i < spikes; i++) {
    const angle = (TAU * i) / spikes + bitNoise(effect.seed, i, 0);
    const open = 0.35 + 0.75 * bitNoise(effect.seed, i, 1);
    const out = toward({
      x: way.x + (across.x * Math.cos(angle) + over.x * Math.sin(angle)) * open,
      y: way.y + (across.y * Math.cos(angle) + over.y * Math.sin(angle)) * open,
      z: way.z + (across.z * Math.cos(angle) + over.z * Math.sin(angle)) * open,
    });
    const long = size * (0.32 + 0.18 * bitNoise(effect.seed, i, 2));
    put('puff', place.x + out.x * long, place.y + out.y * long, place.z + out.z * long, size * 0.055, long, i % 2 === 0 ? tones.main : tones.bright, out);
  }
  put('puff', place.x + way.x * size * 0.3, place.y + way.y * size * 0.3, place.z + way.z * size * 0.3, size * 0.15, size * 0.38, tones.core, way);
}

function impactFlash(effect: LayoutEffect, moment: EffectMoment, { place }: EffectStand, level: number, bits: number, put: BitSink): void {
  const tones = FAMILY_TONES[effectFamily(effect)];
  const { through } = moment;
  const half = (effect.size! / 2) * level;
  const open = 0.55 + 0.45 * smooth(0, 0.25, through);
  const left = 1 - smooth(0.4, 1, through);
  const spikes = Math.round(bits * 0.55);
  for (let i = 0; i < spikes; i++) {
    const out = anyWay(effect.seed, i, spikes);
    // Long and short in turn, which is what makes it a star and not a ball.
    const long = half * open * (i % 2 === 0 ? 1 : 0.62) * (0.8 + 0.2 * bitNoise(effect.seed, i, 1));
    const from = half * 0.75 * smooth(0.25, 1, through);
    const reach = (long - from) / 2;
    if (reach <= 0.01) continue;
    const at = from + reach;
    put('puff', place.x + out.x * at, place.y + out.y * at, place.z + out.z * at, half * 0.085 * (0.4 + 0.6 * left), reach, i % 3 === 0 ? tones.bright : tones.main, out);
  }
  const heart = half * 0.27 * left;
  if (heart > 0.005) put('puff', place.x, place.y, place.z, heart, heart, tones.core);
  for (let i = 0; i < bits - spikes - 1; i++) {
    const out = anyWay(effect.seed + 7, i, bits - spikes - 1);
    const at = half * (0.5 + 1.1 * bitNoise(effect.seed, i, 3)) * easedOut(through);
    const wide = half * 0.05 * left;
    if (wide > 0.003) put('puff', place.x + out.x * at, place.y + out.y * at, place.z + out.z * at, wide, wide * 2.2, tones.main, out);
  }
}
const easedOut = (share: number): number => 1 - (1 - share) ** 2;

function shockwave(effect: LayoutEffect, moment: EffectMoment, { place }: EffectStand, level: number, bits: number, put: BitSink): void {
  const tones = FAMILY_TONES[effectFamily(effect)];
  const radius = (effect.size! / 2) * spreadReach(moment.through);
  const wide = effect.size! * 0.022 * (1 - 0.8 * moment.through) * level;
  if (radius < Math.min(0.02, effect.size! * 0.1) || wide <= Math.min(0.003, effect.size! * 0.004)) return;
  // Two rings, the second behind the first, each of bars laid end to end.
  for (const [share, tone] of [[1, tones.main], [0.72, tones.bright]] as const) {
    const at = radius * share;
    const bars = Math.round(bits * (share === 1 ? 0.58 : 0.42));
    for (let i = 0; i < bars; i++) {
      const angle = (TAU * (i + 0.5)) / bars;
      put('rod', place.x + Math.cos(angle) * at, place.y + wide, place.z + Math.sin(angle) * at, wide * share, (Math.PI * at * 1.06) / bars, tone, { x: -Math.sin(angle), y: 0, z: Math.cos(angle) });
    }
  }
}

function dust(effect: LayoutEffect, moment: EffectMoment, { place }: EffectStand, level: number, bits: number, put: BitSink): void {
  const tones = FAMILY_TONES[effectFamily(effect)];
  const { through } = moment;
  const size = effect.size!;
  const spread = 0.3 + 0.7 * spreadReach(through);
  for (let i = 0; i < bits; i++) {
    const angle = TAU * bitNoise(effect.seed, i, 0);
    const out = Math.sqrt(bitNoise(effect.seed, i, 1));
    // It thins from the rim in, each puff in its own time.
    const gone = smooth(0.45, 1, through * (0.85 + 0.35 * out));
    const wide = size * (0.05 + 0.05 * bitNoise(effect.seed, i, 2)) * smooth(-0.05, 0.12, through) * (1 - gone) * level;
    if (wide <= 0.004) continue;
    const at = Math.max(0, (size / 2) * spread * out - wide * 0.6);
    const lift = size * DUST_HEIGHT * 0.75 * bitNoise(effect.seed, i, 3) * (1 - 0.6 * out) * (0.35 + 0.65 * smooth(0, 0.5, through));
    put('puff', place.x + Math.cos(angle) * at, place.y + wide * 0.55 + lift, place.z + Math.sin(angle) * at, wide, wide * 0.85, i % 3 === 0 ? tones.main : i % 3 === 1 ? tones.bright : tones.core);
  }
}

function aura(effect: LayoutEffect, moment: EffectMoment, { place }: EffectStand, camera: V3, level: number, bits: number, put: BitSink): void {
  const tones = FAMILY_TONES[effectFamily(effect)];
  const size = effect.size!;
  // Behind them as the shot's camera sees them, so that they stand before it and are outlined by it.
  const away = toward({ x: place.x - camera.x, y: 0, z: place.z - camera.z });
  const back = Math.abs(away.y) > 0.5 ? { x: 0, y: 0, z: -1 } : away;
  const across = { x: -back.z, z: back.x };
  for (let i = 0; i < bits; i++) {
    const life = 0.55 + 0.35 * bitNoise(effect.seed, i, 0);
    const turns = moment.age / life + bitNoise(effect.seed, i, 1);
    const lap = Math.floor(turns);
    const climb = turns - lap;
    const side = 2 * bitNoise(effect.seed, i, 2 + lap * 3) - 1;
    // The outline of an egg stood on its small end: narrow at the feet, widest at the chest, and up to a point.
    const from = bitNoise(effect.seed, i, 3 + lap * 3) * 0.72;
    const up = Math.min(1, from + climb * 0.34);
    const half = size * AURA_HALF_WIDTH * (0.55 + 0.45 * Math.sin(Math.PI * Math.min(1, up * 0.95 + 0.12))) * (1 - smooth(0.72, 1, up) * 0.85);
    const wide = size * 0.062 * Math.sin(Math.PI * Math.min(1, climb * 0.9 + 0.1)) * level;
    if (wide <= 0.004) continue;
    const far = size * (0.1 + 0.05 * bitNoise(effect.seed, i, 4 + lap * 3));
    const tone = Math.abs(side) > 0.72 ? tones.deep : Math.abs(side) > 0.4 ? tones.main : tones.bright;
    put('puff', place.x + across.x * side * half + back.x * far, place.y + up * size * 0.94 * level, place.z + across.z * side * half + back.z * far, wide, wide * 2.4, tone);
  }
}

/** How many bits a trail has between two readings of the way: by the longest it gets, as the readings it holds now are one more or one fewer from frame to frame. */
const trailBetween = (effect: LayoutEffect, bits: number): number => Math.max(1, Math.floor(bits / (Math.ceil(trailSeconds(effect) / TRAIL_STEP_S) + 1)));

/** Dust, snow or spray left behind: loose puffs that swell and rise where they were let go, then thin. */
function kickedUp(effect: LayoutEffect, t: number, { path, place }: EffectStand, level: number, bits: number, tones: { core: number; bright: number; main: number }, put: BitSink): void {
  // After the first, the path is read at set times, so a puff let go at one of them stays where it
  // was let go as they go on.
  const newest = Math.floor(t / TRAIL_STEP_S + 1e-6);
  const each = trailBetween(effect, bits);
  const span = trailSeconds(effect);
  for (let i = 1; i + 1 < path.length; i++) {
    const [newer, older] = [path[i]!, path[i + 1]!];
    const step = minus(older, newer);
    const far = lengthOf(step);
    if (far < 1e-3) continue;
    for (let part = 0; part < each; part++) {
      const puff = (newest - i + 1) * each + part;
      const at = part / each;
      const share = Math.min(1, (t - (newest - i + 1 - at) * TRAIL_STEP_S) / span);
      const [x, z] = [newer.x + step.x * at, newer.z + step.z * at];
      if (Math.hypot(x - place.x, z - place.z) < TRAIL_CLEAR_M) continue;
      const swell = 0.45 + 0.75 * Math.sqrt(share);
      const wide = effect.size! * 0.21 * swell * (1 - smooth(0.55, 1, share)) * (0.7 + 0.6 * bitNoise(effect.seed, puff, 0)) * level;
      if (wide <= 0.008) continue;
      const aside = (bitNoise(effect.seed, puff, 1) * 2 - 1) * effect.size! * 0.3 * swell;
      const lift = effect.size! * 0.55 * share * bitNoise(effect.seed, puff, 2);
      const tone = bitNoise(effect.seed, puff, 3);
      put('puff', x - (step.z / far) * aside, newer.y + step.y * at + wide * 0.7 + lift, z + (step.x / far) * aside, wide, wide * 0.9, tone < 0.4 ? tones.main : tone < 0.75 ? tones.bright : tones.core);
    }
  }
}

/** Nearer than this to whoever leaves it, a trail is inside them. */
const TRAIL_CLEAR_M = 0.22;

function trail(effect: LayoutEffect, moment: EffectMoment, { path, place }: EffectStand, level: number, bits: number, put: BitSink): void {
  if (path.length < 2) return;
  const family = effectFamily(effect);
  const tones = FAMILY_TONES[family];
  if (family === 'earth' || family === 'air') return kickedUp(effect, effect.start + moment.age, { path, place, end: null, way: null }, level, bits, tones, put);
  const between = trailBetween(effect, bits);
  for (let i = path.length - 1; i > 0; i--) {
    const [older, newer] = [path[i]!, path[i - 1]!];
    const step = minus(newer, older);
    const gap = lengthOf(step) / between;
    if (gap < 1e-4) continue;
    for (let part = 0; part < between; part++) {
      const at = part / between;
      const share = (i - at) / (path.length - 1);
      const x = older.x + step.x * at;
      const y = older.y + step.y * at;
      const z = older.z + step.z * at;
      const wide = (effect.size! / 2) * (1 - share) ** 0.8 * level;
      if (wide <= 0.006 || Math.hypot(x - place.x, y - place.y, z - place.z) < TRAIL_CLEAR_M) continue;
      put('puff', x, y, z, wide, Math.max(wide, gap * 1.1), share < 0.35 ? tones.bright : share < 0.7 ? tones.main : tones.deep, step);
    }
  }
}

/** How often a bolt takes another way, times a second. */
const BOLT_CHANGES = 15;

function lightning(effect: LayoutEffect, moment: EffectMoment, { place, end }: EffectStand, level: number, bits: number, put: BitSink): void {
  const turn = Math.floor(moment.age * BOLT_CHANGES);
  // Struck at once, then dark for a moment here and there, as a bolt flickers.
  if (turn > 1 && bitNoise(effect.seed, turn, 9) < 0.3) return;
  const tones = FAMILY_TONES[effectFamily(effect)];
  const whole = minus(place, end ?? place);
  const far = lengthOf(whole);
  if (far < 0.01) return;
  const wide = (effect.size! / 2) * level * (0.7 + 0.3 * bitNoise(effect.seed, turn, 10));
  const main = Math.max(4, Math.round(bits * 0.45));
  const bolt = (from: V3, by: V3, parts: number, thick: number, salt: number): V3[] => {
    const way = toward(by);
    const [across, over] = sides(way);
    const sway = lengthOf(by) * 0.06;
    const points = Array.from({ length: parts + 1 }, (_, i) => {
      const share = i / parts;
      const off = i === 0 || i === parts ? 0 : sway;
      const a = (bitNoise(effect.seed + turn, i, salt) * 2 - 1) * off;
      const b = (bitNoise(effect.seed + turn, i, salt + 1) * 2 - 1) * off;
      return { x: from.x + by.x * share + across.x * a + over.x * b, y: from.y + by.y * share + across.y * a + over.y * b, z: from.z + by.z * share + across.z * a + over.z * b };
    });
    for (let i = 0; i < parts; i++) {
      const step = minus(points[i + 1]!, points[i]!);
      const thin = thick * (salt === 20 ? 1 : 1 - i / parts);
      put('rod', points[i]!.x + step.x / 2, points[i]!.y + step.y / 2, points[i]!.z + step.z / 2, thin, lengthOf(step) / 2, tones.main, step);
      put('puff', points[i]!.x, points[i]!.y, points[i]!.z, thin * 1.02, thin * 1.02, tones.main);
    }
    return points;
  };
  const points = bolt(end ?? place, whole, main, wide, 20);
  // Forks that leave the bolt on its way and come to nothing.
  const forks = Math.floor((bits - main) / 5);
  for (let i = 0; i < forks; i++) {
    const from = points[1 + Math.floor(bitNoise(effect.seed + turn, i, 30) * (points.length - 2))]!;
    const [across, over] = sides(toward(whole));
    const angle = TAU * bitNoise(effect.seed + turn, i, 31);
    const reach = far * (0.1 + 0.14 * bitNoise(effect.seed + turn, i, 32));
    const out = toward({
      x: whole.x / far + across.x * Math.cos(angle) + over.x * Math.sin(angle),
      y: whole.y / far + across.y * Math.cos(angle) + over.y * Math.sin(angle),
      z: whole.z / far + across.z * Math.cos(angle) + over.z * Math.sin(angle),
    });
    bolt(from, scaled(out, reach), 4, wide * 0.55, 50 + i * 2);
  }
  const strike = wide * 3;
  put('puff', place.x, place.y, place.z, strike, strike * 0.6, tones.core);
}

/**
 * An effect's bits at a moment. `stand` is where it is and goes (weather has none and asks for the
 * camera's place), `level` how much of it there is, and `bits` how many it may have.
 */
export function putEffectBits(
  effect: LayoutEffect,
  moment: EffectMoment,
  { stand, camera, level, bits }: { stand: EffectStand | null; camera: V3; level: number; bits: number },
  put: BitSink,
): void {
  if (!moment.playing || level <= 0 || bits <= 0) return;
  if (effect.kind === 'snow' || effect.kind === 'rain') return falling(effect, moment, camera, level, bits, put);
  if (!stand) return;
  switch (effect.kind) {
    case 'fire':
      return fire(effect, moment, stand.place, level, bits, put);
    case 'smoke':
      return smoke(effect, moment, stand.place, level, bits, put);
    case 'explosion':
      return explosion(effect, moment, stand.place, level, bits, put);
    case 'beam':
      return beam(effect, moment, stand, level, bits, put);
    case 'projectile':
      return projectile(effect, moment, stand, level, bits, put);
    case 'muzzle_flash':
      return muzzleFlash(effect, moment, stand, level, bits, put);
    case 'impact_flash':
      return impactFlash(effect, moment, stand, level, bits, put);
    case 'shockwave':
      return shockwave(effect, moment, stand, level, bits, put);
    case 'dust':
      return dust(effect, moment, stand, level, bits, put);
    case 'aura':
      return aura(effect, moment, stand, camera, level, bits, put);
    case 'trail':
      return trail(effect, moment, stand, level, bits, put);
    case 'lightning':
      return lightning(effect, moment, stand, level, bits, put);
  }
}

/**
 * What each effect gets of the bits it wants for all of its level, up to the whole: as much as lets
 * them all stay inside `most`.
 */
function perLevel(effects: readonly { wanted: number; bounds: { level: number } }[], most: number): number {
  if (effects.reduce((sum, one) => sum + one.wanted, 0) <= most) return Infinity;
  let each = 0;
  // Those that have all they want at one turn leave the more to the rest at the next.
  for (let turn = 0; turn <= effects.length; turn++) {
    const whole = effects.filter(({ bounds }) => bounds.level * each >= 1);
    const rest = effects.filter((one) => !whole.includes(one));
    const next = (most - whole.reduce((sum, one) => sum + one.wanted, 0)) / rest.reduce((sum, one) => sum + one.wanted * one.bounds.level, 1e-9);
    if (next <= each) break;
    each = next;
  }
  return each;
}

/**
 * Every effect of a scene at t, as bits, and how thick its fog is: all that a renderer of any kind
 * needs. It asks for no view, no renderer and no browser. `camera` is where the shot is filmed from.
 * Over the scene's budget (`SCENE_PARTICLES`) every effect gives up a share of its bits, by how much
 * of it there is: one that is only beginning takes nothing from the others in a single frame.
 * `done` is told as each effect's bits have all been put.
 */
export function putSceneEffects(
  effects: readonly LayoutEffect[],
  t: number,
  { camera, hostOf }: { camera: V3; hostOf: EffectHosts },
  put: BitSink,
  done?: (effectId: string) => void,
  /** The most bits there is room for: fewer in a small picture. */
  room: { puffs: number; flakes: number } = SCENE_PARTICLES,
): { fogDensity: number } {
  const playing = effects.flatMap((effect) => {
    const bounds = effectBoundsAt(effect, t, hostOf);
    return bounds.playing ? [{ effect, bounds, wanted: bitsWanted(effect), weather: effectKind(effect.kind).weather }] : [];
  });
  const bolt: BitSink = (kind, x, y, z, wide, tall, colour, along) => put(kind, x, y, z, wide, tall, colour, along, true);
  const given = { flakes: perLevel(playing.filter((one) => one.weather), room.flakes), puffs: perLevel(playing.filter((one) => !one.weather), room.puffs) };
  for (const { effect, bounds, wanted, weather } of playing) {
    const bits = bounds.level > 0 ? Math.floor(wanted * Math.min(1, bounds.level * (weather ? given.flakes : given.puffs))) : 0;
    putEffectBits(effect, effectMoment(effect, t), { stand: weather ? null : effectStand(effect, t, hostOf), camera, level: bounds.level, bits }, effect.kind === 'lightning' ? bolt : put);
    done?.(effect.id);
  }
  return { fogDensity: fogsTogether(playing.map(({ bounds }) => bounds.fogDensity)) };
}
