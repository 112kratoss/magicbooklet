/**
 * How Magic Booklet's animals and creatures are put together and how they move: where every joint
 * is at a moment. No three.js: the drawing is layout-creature-models.ts.
 *
 * A pose is a pure function of what the engine says at that moment (gait, distance gone, speed,
 * time, height off the ground), so the same frame drawn twice is the same picture. A foot on the
 * ground is where it was put down until it is lifted: what it does follows the distance the body has
 * gone and nothing else, so no speed or easing makes it slide.
 *
 * Metres at scale 1. A creature faces -z, y is up, and its origin is on the ground under its middle.
 */

import type { GaitId, V3 } from '@/vendor/blockout/engine/types';

/** Drawn as ever where a layout has one, and offered no more: what is offered in its place. */
export const LAYOUT_RETIRED_ASSETS: Readonly<Record<string, string>> = { 'animal.horse': 'animal.ridingHorse', 'prop.helicopter': 'vehicle.helicopter', 'env.houseInterior': 'env.home', 'env.houseFull': 'env.home' };

export interface CreatureMoment {
  gait: GaitId;
  /** Metres gone and metres a second, in the scene; `scale` brings them to the creature's own. */
  distance: number;
  speed: number;
  time: number;
  /** How high its feet are off the ground, in the scene. */
  above?: number;
  scale?: number;
}

/** A frame a part of the body is fixed in: where it is, and how it is turned about x (nose up is above 0), then y. */
export interface CreatureFrame {
  at: V3;
  pitch: number;
  yaw: number;
}

export type CreatureFrameName = 'chest' | 'belly' | 'pelvis' | 'head';

export interface CreaturePose {
  frames: Record<CreatureFrameName, CreatureFrame>;
  /** Joints from the body outward. */
  chains: Record<string, V3[]>;
  /** The whole of it lying on its side: turned about z, lifted by half its width and moved over to its mark. */
  roll: number;
  lift: number;
  aside: number;
}

interface GaitShape {
  /** Metres the body goes in one round of the legs. */
  stride: number;
  /** The share of a round a foot is on the ground. */
  duty: number;
  /** When in a round each foot comes down: left fore, right fore, left hind, right hind. */
  falls: readonly [number, number, number, number];
  /** How high a foot is lifted, how far the body rises and falls and how often in a round, how far it rocks, and how far its back bends. */
  lift: number;
  bob: number;
  beats: number;
  rock: number;
  bend: number;
}

type Triple = readonly [number, number, number];

/** A part fixed in a frame. `turn` in radians. */
export interface CreaturePart {
  shape: 'ball' | 'box' | 'cone' | 'muzzle';
  frame: CreatureFrameName;
  at: Triple;
  size: Triple;
  turn?: Triple;
  shade?: number;
}

export interface CreatureLeg {
  /** The joint in the body, x to its right side. */
  top: Triple;
  /** Lengths from the body down. A hind leg has three, and its last joint points back. */
  bones: readonly number[];
  /** Thickness at each joint, the foot last. */
  radii: readonly number[];
  foot: Triple;
  /** How far the last bone of a hind leg leans back at rest. */
  lean?: number;
}

export interface CreatureChain {
  from: Triple;
  frame: 'chest' | 'pelvis' | 'head';
  length: number;
  joints: number;
  radii: readonly [number, number];
  /** The way it leaves the body, radians above the level (neck: forward; tail and trunk: see `pose`), and how much it turns by its end. */
  rise: number;
  curl: number;
}

export interface QuadrupedSpec {
  fore: CreatureLeg;
  hind: CreatureLeg;
  neck: CreatureChain;
  /** Which way the head looks at rest, radians: below 0 is nose down. */
  headPitch: number;
  tail: CreatureChain & { sway: number };
  trunk?: CreatureChain;
  wings?: { from: Triple; bones: readonly [number, number, number]; chord: number };
  parts: readonly CreaturePart[];
  gaits: Record<'walk' | 'jog' | 'run', GaitShape>;
}

/* ---------------------------------------- the species ---------------------------------------- */

const LATERAL: GaitShape['falls'] = [0.25, 0.75, 0, 0.5];
const DIAGONAL: GaitShape['falls'] = [0.5, 0, 0, 0.5];
const GALLOP: GaitShape['falls'] = [0.42, 0.56, 0, 0.12];
const BOUND: GaitShape['falls'] = [0.5, 0.58, 0.02, 0.1];

const both = (part: CreaturePart): CreaturePart[] => [part, { ...part, at: [-part.at[0], part.at[1], part.at[2]], ...(part.turn ? { turn: [part.turn[0], -part.turn[1], -part.turn[2]] as Triple } : {}) }];

const HORSE: QuadrupedSpec = {
  fore: { top: [0.17, 1.34, -0.52], bones: [0.8, 0.51], radii: [0.15, 0.075, 0.05], foot: [0.13, 0.1, 0.16] },
  hind: { top: [0.18, 1.36, 0.55], bones: [0.46, 0.5, 0.52], radii: [0.22, 0.13, 0.07, 0.05], foot: [0.13, 0.1, 0.16], lean: 0.16 },
  neck: { from: [0, 1.38, -0.74], frame: 'chest', length: 0.86, joints: 3, radii: [0.25, 0.13], rise: 0.82, curl: 0.35 },
  headPitch: -0.85,
  tail: { from: [0, 1.46, 0.92], frame: 'pelvis', length: 0.95, joints: 4, radii: [0.06, 0.1], rise: -0.7, curl: -0.75, sway: 0.12 },
  parts: [
    { shape: 'ball', frame: 'chest', at: [0, 1.22, -0.46], size: [0.58, 0.84, 0.92] },
    { shape: 'ball', frame: 'belly', at: [0, 1.2, 0.04], size: [0.62, 0.72, 1.35] },
    { shape: 'ball', frame: 'pelvis', at: [0, 1.27, 0.55], size: [0.6, 0.8, 0.9] },
    { shape: 'ball', frame: 'head', at: [0, 0.02, -0.08], size: [0.25, 0.34, 0.42] },
    { shape: 'muzzle', frame: 'head', at: [0, -0.03, -0.32], size: [0.21, 0.25, 0.46] },
    ...both({ shape: 'cone', frame: 'head', at: [0.07, 0.2, 0.04], size: [0.07, 0.18, 0.05] }),
  ],
  gaits: {
    walk: { stride: 1.7, duty: 0.6, falls: LATERAL, lift: 0.14, bob: 0.02, beats: 2, rock: 0.015, bend: 0 },
    jog: { stride: 2.7, duty: 0.4, falls: DIAGONAL, lift: 0.22, bob: 0.05, beats: 2, rock: 0, bend: 0 },
    run: { stride: 5.6, duty: 0.2, falls: GALLOP, lift: 0.4, bob: 0.09, beats: 1, rock: 0.09, bend: 0.06 },
  },
};

const WOLF: QuadrupedSpec = {
  fore: { top: [0.09, 0.66, -0.3], bones: [0.36, 0.285], radii: [0.075, 0.042, 0.03], foot: [0.09, 0.06, 0.13] },
  hind: { top: [0.09, 0.66, 0.32], bones: [0.27, 0.28, 0.23], radii: [0.1, 0.06, 0.032, 0.028], foot: [0.085, 0.06, 0.13], lean: 0.32 },
  neck: { from: [0, 0.72, -0.4], frame: 'chest', length: 0.3, joints: 2, radii: [0.13, 0.1], rise: 0.6, curl: 0.1 },
  headPitch: -0.12,
  tail: { from: [0, 0.7, 0.48], frame: 'pelvis', length: 0.46, joints: 3, radii: [0.045, 0.06], rise: -0.75, curl: -0.25, sway: 0.18 },
  parts: [
    { shape: 'ball', frame: 'chest', at: [0, 0.62, -0.28], size: [0.3, 0.42, 0.52] },
    { shape: 'ball', frame: 'belly', at: [0, 0.63, 0.04], size: [0.25, 0.3, 0.8] },
    { shape: 'ball', frame: 'pelvis', at: [0, 0.64, 0.32], size: [0.26, 0.34, 0.42] },
    { shape: 'ball', frame: 'head', at: [0, 0.03, -0.05], size: [0.2, 0.19, 0.24] },
    { shape: 'muzzle', frame: 'head', at: [0, -0.01, -0.2], size: [0.12, 0.12, 0.22] },
    ...both({ shape: 'cone', frame: 'head', at: [0.06, 0.16, 0], size: [0.07, 0.14, 0.04] }),
  ],
  gaits: {
    walk: { stride: 1.0, duty: 0.58, falls: LATERAL, lift: 0.08, bob: 0.012, beats: 2, rock: 0.01, bend: 0 },
    jog: { stride: 1.6, duty: 0.38, falls: DIAGONAL, lift: 0.12, bob: 0.025, beats: 2, rock: 0, bend: 0 },
    run: { stride: 3.4, duty: 0.18, falls: BOUND, lift: 0.18, bob: 0.06, beats: 1, rock: 0.08, bend: 0.22 },
  },
};

const BIG_CAT: QuadrupedSpec = {
  fore: { top: [0.14, 0.86, -0.48], bones: [0.45, 0.39], radii: [0.12, 0.075, 0.055], foot: [0.15, 0.08, 0.2] },
  hind: { top: [0.14, 0.86, 0.52], bones: [0.38, 0.38, 0.26], radii: [0.16, 0.1, 0.055, 0.05], foot: [0.14, 0.08, 0.2], lean: 0.35 },
  neck: { from: [0, 0.9, -0.66], frame: 'chest', length: 0.32, joints: 2, radii: [0.18, 0.15], rise: 0.35, curl: 0.05 },
  headPitch: -0.1,
  tail: { from: [0, 0.88, 0.8], frame: 'pelvis', length: 1.0, joints: 6, radii: [0.05, 0.035], rise: -0.85, curl: 1.3, sway: 0.25 },
  parts: [
    { shape: 'ball', frame: 'chest', at: [0, 0.8, -0.46], size: [0.42, 0.56, 0.78] },
    { shape: 'ball', frame: 'belly', at: [0, 0.8, 0.04], size: [0.38, 0.44, 1.25] },
    { shape: 'ball', frame: 'pelvis', at: [0, 0.83, 0.52], size: [0.4, 0.5, 0.66] },
    { shape: 'ball', frame: 'head', at: [0, 0.03, -0.06], size: [0.32, 0.3, 0.34] },
    { shape: 'muzzle', frame: 'head', at: [0, -0.03, -0.24], size: [0.2, 0.18, 0.2] },
    ...both({ shape: 'ball', frame: 'head', at: [0.11, 0.17, 0], size: [0.09, 0.11, 0.05] }),
  ],
  gaits: {
    walk: { stride: 1.35, duty: 0.62, falls: LATERAL, lift: 0.09, bob: 0.015, beats: 2, rock: 0.02, bend: 0.03 },
    jog: { stride: 2.1, duty: 0.42, falls: DIAGONAL, lift: 0.14, bob: 0.03, beats: 2, rock: 0, bend: 0.03 },
    run: { stride: 5.2, duty: 0.17, falls: BOUND, lift: 0.24, bob: 0.1, beats: 1, rock: 0.1, bend: 0.32 },
  },
};

const ELEPHANT: QuadrupedSpec = {
  fore: { top: [0.42, 2.25, -0.95], bones: [1.2, 0.99], radii: [0.4, 0.26, 0.23], foot: [0.5, 0.18, 0.52] },
  hind: { top: [0.42, 2.2, 1.0], bones: [0.95, 0.75, 0.55], radii: [0.48, 0.28, 0.24, 0.22], foot: [0.48, 0.18, 0.5], lean: 0.02 },
  neck: { from: [0, 2.5, -1.35], frame: 'chest', length: 0.6, joints: 2, radii: [0.6, 0.5], rise: 0.35, curl: 0 },
  headPitch: -0.1,
  tail: { from: [0, 2.45, 1.6], frame: 'pelvis', length: 1.2, joints: 3, radii: [0.08, 0.04], rise: -1.25, curl: -0.25, sway: 0.1 },
  trunk: { from: [0, -0.15, -0.6], frame: 'head', length: 1.85, joints: 7, radii: [0.24, 0.08], rise: -0.95, curl: -1.0 },
  parts: [
    { shape: 'ball', frame: 'chest', at: [0, 2.15, -0.75], size: [1.6, 1.9, 1.8] },
    { shape: 'ball', frame: 'belly', at: [0, 2.05, 0.1], size: [1.8, 1.9, 2.7] },
    { shape: 'ball', frame: 'pelvis', at: [0, 2.1, 0.95], size: [1.55, 1.75, 1.6] },
    { shape: 'ball', frame: 'head', at: [0, 0.2, -0.2], size: [0.95, 1.2, 1.05] },
    ...both({ shape: 'ball', frame: 'head', at: [0.72, 0.1, 0.12], size: [1.0, 1.45, 0.12], turn: [0, -0.55, 0], shade: -0.06 }),
    ...both({ shape: 'cone', frame: 'head', at: [0.27, -0.55, -0.85], size: [0.2, 1.05, 0.2], turn: [-1.2, 0, 0], shade: 0.3 }),
  ],
  gaits: {
    walk: { stride: 2.3, duty: 0.66, falls: LATERAL, lift: 0.16, bob: 0.025, beats: 2, rock: 0.012, bend: 0 },
    jog: { stride: 3.0, duty: 0.56, falls: LATERAL, lift: 0.2, bob: 0.03, beats: 2, rock: 0.015, bend: 0 },
    run: { stride: 4.0, duty: 0.46, falls: LATERAL, lift: 0.26, bob: 0.05, beats: 2, rock: 0.02, bend: 0 },
  },
};

const BEAST: QuadrupedSpec = {
  fore: { top: [0.55, 2.0, -0.85], bones: [1.02, 0.92], radii: [0.4, 0.28, 0.24], foot: [0.6, 0.22, 0.75] },
  hind: { top: [0.42, 1.6, 0.95], bones: [0.72, 0.68, 0.48], radii: [0.42, 0.26, 0.17, 0.16], foot: [0.48, 0.2, 0.62], lean: 0.3 },
  neck: { from: [0, 2.15, -1.25], frame: 'chest', length: 0.6, joints: 2, radii: [0.5, 0.42], rise: 0.1, curl: 0 },
  headPitch: -0.15,
  tail: { from: [0, 1.6, 1.5], frame: 'pelvis', length: 1.9, joints: 6, radii: [0.2, 0.05], rise: -0.45, curl: 0.55, sway: 0.2 },
  parts: [
    { shape: 'ball', frame: 'chest', at: [0, 2.0, -0.75], size: [1.75, 1.75, 1.9] },
    { shape: 'ball', frame: 'belly', at: [0, 1.75, 0.15], size: [1.35, 1.3, 2.2] },
    { shape: 'ball', frame: 'pelvis', at: [0, 1.55, 0.95], size: [1.2, 1.2, 1.3] },
    ...[0, 1, 2, 3].map((i): CreaturePart => ({ shape: 'cone', frame: i < 2 ? 'chest' : 'belly', at: [0, 2.95 - i * 0.18, -0.9 + i * 0.45], size: [0.2, 0.55, 0.32], turn: [0.45, 0, 0], shade: 0.18 })),
    { shape: 'ball', frame: 'head', at: [0, 0.05, -0.2], size: [0.85, 0.75, 0.9] },
    { shape: 'muzzle', frame: 'head', at: [0, 0.0, -0.72], size: [0.62, 0.32, 0.7] },
    { shape: 'box', frame: 'head', at: [0, -0.3, -0.62], size: [0.46, 0.16, 0.62], turn: [-0.28, 0, 0], shade: -0.1 },
    ...both({ shape: 'cone', frame: 'head', at: [0.4, 0.48, -0.15], size: [0.2, 0.85, 0.2], turn: [-0.75, 0, -0.75], shade: 0.3 }),
    ...both({ shape: 'cone', frame: 'head', at: [0.2, -0.16, -0.95], size: [0.09, 0.26, 0.09], turn: [Math.PI, 0, 0], shade: 0.35 }),
  ],
  gaits: {
    walk: { stride: 2.5, duty: 0.62, falls: LATERAL, lift: 0.22, bob: 0.04, beats: 2, rock: 0.02, bend: 0.02 },
    jog: { stride: 3.6, duty: 0.44, falls: DIAGONAL, lift: 0.3, bob: 0.07, beats: 2, rock: 0, bend: 0.03 },
    run: { stride: 7, duty: 0.2, falls: BOUND, lift: 0.5, bob: 0.18, beats: 1, rock: 0.12, bend: 0.2 },
  },
};

const DRAGON: QuadrupedSpec = {
  fore: { top: [0.75, 2.35, -1.5], bones: [1.22, 1.09], radii: [0.42, 0.24, 0.2], foot: [0.6, 0.2, 0.85] },
  hind: { top: [0.8, 2.35, 1.4], bones: [1.1, 1.05, 0.75], radii: [0.62, 0.36, 0.2, 0.18], foot: [0.62, 0.2, 0.95], lean: 0.35 },
  neck: { from: [0, 2.75, -2.1], frame: 'chest', length: 3.6, joints: 7, radii: [0.62, 0.3], rise: 1.0, curl: -0.75 },
  headPitch: -0.12,
  tail: { from: [0, 2.35, 2.1], frame: 'pelvis', length: 5.6, joints: 10, radii: [0.6, 0.07], rise: -0.42, curl: 0.6, sway: 0.16 },
  wings: { from: [0.55, 3.25, -1.3], bones: [2.2, 3.0, 4.2], chord: 3.4 },
  parts: [
    { shape: 'ball', frame: 'chest', at: [0, 2.45, -1.35], size: [1.9, 2.0, 2.5] },
    { shape: 'ball', frame: 'belly', at: [0, 2.3, 0.1], size: [1.75, 1.7, 3.8] },
    { shape: 'ball', frame: 'pelvis', at: [0, 2.35, 1.4], size: [1.6, 1.6, 2.1] },
    ...[0, 1, 2, 3, 4].map((i): CreaturePart => ({ shape: 'cone', frame: i < 2 ? 'chest' : i < 4 ? 'belly' : 'pelvis', at: [0, 3.5 - Math.abs(i - 1) * 0.1, -1.5 + i * 0.75], size: [0.14, 0.55, 0.42], turn: [0.5, 0, 0], shade: 0.12 })),
    { shape: 'ball', frame: 'head', at: [0, 0.05, -0.2], size: [0.72, 0.62, 0.95] },
    { shape: 'muzzle', frame: 'head', at: [0, 0.02, -0.85], size: [0.5, 0.32, 0.95] },
    { shape: 'box', frame: 'head', at: [0, -0.24, -0.75], size: [0.36, 0.14, 0.85], turn: [-0.16, 0, 0], shade: -0.1 },
    ...both({ shape: 'cone', frame: 'head', at: [0.24, 0.42, 0.45], size: [0.17, 1.0, 0.17], turn: [1.15, 0, -0.2], shade: 0.3 }),
  ],
  gaits: {
    walk: { stride: 3.4, duty: 0.62, falls: LATERAL, lift: 0.32, bob: 0.05, beats: 2, rock: 0.02, bend: 0.03 },
    jog: { stride: 4.8, duty: 0.46, falls: DIAGONAL, lift: 0.4, bob: 0.08, beats: 2, rock: 0, bend: 0.03 },
    run: { stride: 9, duty: 0.24, falls: BOUND, lift: 0.6, bob: 0.2, beats: 1, rock: 0.1, bend: 0.14 },
  },
};

export const LAYOUT_QUADRUPEDS: Readonly<Record<string, QuadrupedSpec>> = {
  'animal.ridingHorse': HORSE,
  'animal.wolf': WOLF,
  'animal.bigCat': BIG_CAT,
  'animal.elephant': ELEPHANT,
  'animal.beast': BEAST,
  'animal.dragon': DRAGON,
};

/** The upright one: arms to its knees, no neck to speak of. */
export const LAYOUT_GIANT_ID = 'animal.giant';
export const GIANT = {
  leg: { top: [0.62, 2.7, 0] as Triple, bones: [1.4, 1.36], radii: [0.52, 0.36, 0.3], foot: [0.72, 0.28, 1.15] as Triple },
  arm: { top: [1.35, 4.85, 0] as Triple, bones: [1.55, 1.6], radii: [0.42, 0.32, 0.3], hand: [0.62, 0.72, 0.55] as Triple },
  gaits: {
    walk: { stride: 4.2, duty: 0.6, lift: 0.3, bob: 0.08, lean: 0.06, swing: 0.45 },
    jog: { stride: 5.4, duty: 0.5, lift: 0.45, bob: 0.12, lean: 0.12, swing: 0.65 },
    run: { stride: 7.6, duty: 0.36, lift: 0.7, bob: 0.2, lean: 0.2, swing: 0.9 },
  },
} as const;

/* ---------------------------------------- the movement ---------------------------------------- */

const TAU = Math.PI * 2;
const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const smooth = (t: number): number => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const part = (value: number): number => value - Math.floor(value);

/** Where a foot is in a round, from where it stands at rest: on the ground it goes back exactly as fast as the body goes on. */
export function footAt(round: number, { stride, duty, lift }: Pick<GaitShape, 'stride' | 'duty' | 'lift'>): { z: number; y: number; swing: number } {
  const step = stride * duty;
  const p = part(round);
  if (p < duty) return { z: step * (p / duty - 0.5), y: 0, swing: 0 };
  const t = (p - duty) / (1 - duty);
  return { z: step * (0.5 - smooth(t)), y: lift * Math.sin(Math.PI * t) ** 1.2, swing: Math.sin(Math.PI * t) };
}

/** The joint between two bones in the plane x = const, on the side of `bend` (-1 forward, 1 back). The end is brought in where the bones do not reach. */
function twoBones(top: V3, end: V3, a: number, b: number, bend: -1 | 1): [V3, V3] {
  const [dy, dz] = [end.y - top.y, end.z - top.z];
  const far = Math.hypot(dy, dz) || 1e-6;
  const reach = Math.min(Math.max(far, Math.abs(a - b) + 1e-3), a + b - 1e-4);
  const [uy, uz] = [dy / far, dz / far];
  const along = (a * a - b * b + reach * reach) / (2 * reach);
  const out = Math.sqrt(Math.max(0, a * a - along * along));
  // Across the line from top to end, to the side asked for.
  const side = uy < 0 ? bend : -bend;
  const joint = { x: mix(top.x, end.x, along / reach), y: top.y + uy * along + uz * out * side, z: top.z + uz * along - uy * out * side };
  return [joint, { x: end.x, y: top.y + uy * reach, z: top.z + uz * reach }];
}

const turnAbout = (point: Triple, pivot: { y: number; z: number }, pitch: number, dy: number): V3 => {
  const [y, z] = [point[1] - pivot.y, point[2] - pivot.z];
  // Nose up is above 0: what is forward (-z) goes up.
  return { x: point[0], y: pivot.y + y * Math.cos(pitch) - z * Math.sin(pitch) + dy, z: pivot.z + y * Math.sin(pitch) + z * Math.cos(pitch) };
};

/** A chain of equal bones: `rise` above the level at its root, `curl` more by its end, swung sideways by `sway`. */
function chainFrom(from: V3, { length, joints }: Pick<CreatureChain, 'length' | 'joints'>, way: -1 | 1, rise: number, curl: number, sway: (along: number) => number): V3[] {
  const points = [from];
  const bone = length / joints;
  for (let i = 0; i < joints; i++) {
    const along = (i + 0.5) / joints;
    const up = rise + curl * along;
    const aside = sway(along);
    const last = points[i]!;
    points.push({ x: last.x + bone * Math.cos(up) * Math.sin(aside), y: last.y + bone * Math.sin(up), z: last.z + way * bone * Math.cos(up) * Math.cos(aside) });
  }
  return points;
}

/** How far a body is off the ground between its legs, in front and behind, and half how wide it is. */
function bodyOf(spec: QuadrupedSpec): { belly: number; rump: number; half: number } {
  const lowest = (names: readonly CreatureFrameName[]) => Math.min(...spec.parts.filter((one) => names.includes(one.frame) && one.shape === 'ball').map((one) => one.at[1] - one.size[1] / 2));
  return { belly: lowest(['chest', 'belly', 'pelvis']), rump: lowest(['pelvis']), half: Math.max(...spec.parts.filter((one) => one.frame !== 'head').map((one) => one.size[0] / 2)) };
}
const bodies = new Map<QuadrupedSpec, ReturnType<typeof bodyOf>>();

const RESTING = new Set<GaitId>(['sit', 'lie', 'crouch', 'fall']);

/** Where every joint of a four-legged creature is at a moment. */
export function quadrupedPose(spec: QuadrupedSpec, moment: CreatureMoment): CreaturePose {
  const scale = moment.scale ?? 1;
  const gait = spec.gaits[moment.gait === 'jog' || moment.gait === 'run' ? moment.gait : 'walk'];
  const { time } = moment;
  const speed = moment.speed / scale;
  const round = moment.distance / scale / gait.stride;
  // Setting off and coming to a stand, the legs come out of the pose they stand in and go back to it.
  const flying = spec.wings ? smooth(clamp01((moment.above ?? 0) / scale / 1.6)) : 0;
  const going = smooth(clamp01(speed / 0.5)) * (RESTING.has(moment.gait) && moment.gait !== 'crouch' ? 0 : 1) * (1 - flying);
  const breath = Math.sin(time * 1.7) * 0.004 * spec.fore.top[1];

  // How low it is: lying it is down on its belly, sitting its hind end is.
  const low = moment.gait === 'lie' ? 1 : moment.gait === 'crouch' ? 0.35 : 0;
  const sat = moment.gait === 'sit' ? 1 : 0;
  const height = spec.fore.top[1];
  if (!bodies.has(spec)) bodies.set(spec, bodyOf(spec));
  const body = bodies.get(spec)!;
  const drop = low * body.belly * 0.97 + going * 0.03 * height;
  const seat = sat * body.rump * 0.85;
  const beat = Math.cos(TAU * gait.beats * (round - 0.06)) * gait.bob * going;
  const flap = Math.sin(time * 4.2);
  const lift = beat + breath - drop + flying * -flap * 0.18;
  const middle = { y: spec.hind.top[1], z: 0 };
  const rock = Math.sin(TAU * round) * gait.rock * going + flying * 0.12 + Math.atan2(seat, spec.hind.top[2] * 2);
  const bend = Math.cos(TAU * (round - 0.05)) * gait.bend * going;
  const pitches = { chest: rock - bend, belly: rock, pelvis: rock + bend };
  const frame = (name: 'chest' | 'belly' | 'pelvis'): CreatureFrame => ({ at: turnAbout([0, 0, 0], middle, pitches[name], lift - seat * 0.5), pitch: pitches[name], yaw: 0 });
  const fixed = (name: 'chest' | 'pelvis', point: Triple): V3 => turnAbout(point, middle, pitches[name], lift - seat * 0.5);

  const chains: Record<string, V3[]> = {};
  const legs = [
    ['foreL', spec.fore, 'chest', -1, 0],
    ['foreR', spec.fore, 'chest', 1, 1],
    ['hindL', spec.hind, 'pelvis', -1, 2],
    ['hindR', spec.hind, 'pelvis', 1, 3],
  ] as const;
  for (const [name, leg, holder, side, index] of legs) {
    const top = fixed(holder, [leg.top[0] * side, leg.top[1], leg.top[2]]);
    const step = footAt(round - gait.falls[index], gait);
    const sole = leg.foot[1] * 0.5;
    const [ground, folded] = [low + (holder === 'pelvis' ? sat : 0), flying];
    const end: V3 = {
      x: leg.top[0] * side,
      y: sole + step.y * going,
      // Lying, the forelegs are stretched out in front and the hind legs drawn up under it.
      z: leg.top[2] + step.z * going - (holder === 'chest' ? low * Math.sqrt(Math.max(0, (leg.bones[0]! + leg.bones[1]!) ** 2 - top.y ** 2)) * 0.97 : clamp01(ground) * height * 0.12),
    };
    if (folded > 0) {
      // In the air they trail, tucked up under the body.
      end.y = mix(end.y, top.y - height * (holder === 'chest' ? 0.3 : 0.22), folded);
      end.z = mix(end.z, top.z + height * (holder === 'chest' ? 0.22 : 0.68), folded);
    }
    if (leg.bones.length === 2) {
      chains[name] = [top, ...twoBones(top, end, leg.bones[0]!, leg.bones[1]!, folded > 0.5 || low > 0.5 ? 1 : -1)];
      continue;
    }
    const cannon = leg.bones[2]!;
    const swung = Math.atan2(end.z - top.z, top.y);
    const lean = (leg.lean ?? 0) - swung * 0.55 + step.swing * going * 0.75 + clamp01(ground) * 1.05 + folded * 0.9;
    const hock = { x: end.x, y: end.y + cannon * Math.cos(lean), z: end.z + cannon * Math.sin(lean) };
    const [stifle, reached] = twoBones(top, hock, leg.bones[0]!, leg.bones[1]!, -1);
    const back = { y: end.y - hock.y, z: end.z - hock.z };
    chains[name] = [top, stifle, reached, { x: end.x, y: reached.y + back.y, z: reached.z + back.z }];
  }

  // The neck reaches on and up with the stride, and the head keeps level against it.
  const nod = Math.sin(TAU * gait.beats * round + 0.6) * 0.05 * going + Math.sin(time * 0.9) * 0.03 * (1 - going) * (1 - flying);
  const reachOn = going * (moment.gait === 'run' ? 0.3 : moment.gait === 'jog' ? 0.1 : 0.05) + flying * 0.75 + low * 0.25;
  const look = Math.sin(time * 0.37) * 0.12 * (1 - going) * (1 - flying);
  const neckRoot = fixed('chest', spec.neck.from);
  chains.neck = chainFrom(neckRoot, spec.neck, -1, spec.neck.rise - reachOn + nod + rock * 0.4, spec.neck.curl * (1 - flying * 0.6), (along) => look * along);
  const headAt = chains.neck.at(-1)!;
  const headPitch = spec.headPitch + reachOn * 0.45 - nod * 0.5;
  const headYaw = look;
  chains.tail = chainFrom(
    fixed('pelvis', spec.tail.from),
    spec.tail,
    1,
    mix(spec.tail.rise, spec.tail.rise * 0.25, Math.max(going * (moment.gait === 'run' ? 1 : 0.25), flying)) + low * 0.35,
    mix(spec.tail.curl, spec.tail.curl * 0.3, Math.max(going * (moment.gait === 'run' ? 1 : 0.25), flying)),
    (along) => (Math.sin(time * 1.6 - along * 2.6) + going * 0.5 * Math.sin(TAU * round - along * 2.6)) * spec.tail.sway * (0.4 + along),
  ).map((point) => ({ ...point, y: Math.max(point.y, spec.tail.radii[1]) }));
  if (spec.trunk) {
    const [, fy, fz] = spec.trunk.from;
    const [sin, cos] = [Math.sin(headPitch), Math.cos(headPitch)];
    const root = { x: headAt.x, y: headAt.y + fy * cos - fz * sin, z: headAt.z + fy * sin + fz * cos };
    chains.trunk = chainFrom(root, spec.trunk, -1, spec.trunk.rise + Math.sin(time * 0.8) * 0.06, spec.trunk.curl + Math.sin(time * 1.1) * 0.12, (along) => Math.sin(time * 0.7 - along * 1.5) * 0.12).map((point) => ({ ...point, y: Math.max(point.y, 0.1) }));
  }
  if (spec.wings) Object.assign(chains, wingChains(spec.wings, (point) => fixed('chest', point), flying, flap, time));

  const down = moment.gait === 'fall' ? 1 : 0;
  // The wing it lies on is under it, not in the ground.
  if (down && chains.wingL) chains.wingL = chains.wingL.map((point) => ({ ...point, x: Math.max(point.x, -body.half) }));
  return {
    frames: { chest: frame('chest'), belly: frame('belly'), pelvis: frame('pelvis'), head: { at: headAt, pitch: headPitch, yaw: headYaw } },
    chains,
    roll: down * 1.5,
    lift: down * body.half,
    aside: down * spec.fore.top[1] * 0.85,
  };
}

/** A wing is an arm and three fingers with skin between: folded along the back on the ground, beating in the air. */
function wingChains({ from, bones: [upper, fore, finger], chord }: NonNullable<QuadrupedSpec['wings']>, fixed: (point: Triple) => V3, open: number, flap: number, time: number): Record<string, V3[]> {
  const chains: Record<string, V3[]> = {};
  for (const side of [-1, 1] as const) {
    const root = fixed([from[0] * side, from[1], from[2]]);
    const late = Math.sin(time * 4.2 - 0.7);
    // Each bone by how far out it points, how far up, and how far back.
    const bone = (at: V3, length: number, out: number, up: number): V3 => ({
      x: at.x + side * length * Math.cos(up) * Math.cos(out),
      y: at.y + length * Math.sin(up),
      z: at.z + length * Math.cos(up) * Math.sin(out),
    });
    const elbow = bone(root, upper, mix(1.25, 0.15, open), mix(0.75, 0.12 + flap * 0.5, open));
    const wrist = bone(elbow, fore, mix(-0.75, -0.3, open), mix(0.35, 0.05 + flap * 0.35, open));
    const tips = [0, 1, 2].map((i) => bone(wrist, finger * (1 - i * 0.08), mix(1.42 - i * 0.05, 0.25 + i * 0.42, open), mix(-0.42 - i * 0.1, late * 0.3 - 0.05, open)));
    const hip = fixed([from[0] * side * 0.9, from[1] - 0.35, from[2] + chord]);
    chains[side < 0 ? 'wingL' : 'wingR'] = [root, elbow, wrist, ...tips, hip];
  }
  return chains;
}

/** Where every joint of the upright giant is. Its arms hang to its knees and swing against its legs. */
export function giantPose(moment: CreatureMoment): CreaturePose {
  const scale = moment.scale ?? 1;
  const gait = GIANT.gaits[moment.gait === 'jog' || moment.gait === 'run' ? moment.gait : 'walk'];
  const round = moment.distance / scale / gait.stride;
  const going = smooth(clamp01(moment.speed / scale / 0.6)) * (RESTING.has(moment.gait) && moment.gait !== 'crouch' ? 0 : 1);
  const low = moment.gait === 'sit' || moment.gait === 'lie' ? 1 : moment.gait === 'crouch' ? 0.45 : 0;
  const breath = Math.sin(moment.time * 1.3) * 0.02;
  const lift = Math.cos(TAU * 2 * (round - 0.05)) * gait.bob * going - going * 0.12 - low * 1.55 + breath;
  const lean = -(gait.lean * going + low * 0.3);
  const hipY = GIANT.leg.top[1];
  const pivot = { y: hipY, z: 0 };
  const chains: Record<string, V3[]> = {};
  for (const [side, name, fall] of [[-1, 'L', 0], [1, 'R', 0.5]] as const) {
    const step = footAt(round - fall, { stride: gait.stride, duty: gait.duty, lift: gait.lift });
    const top = { x: GIANT.leg.top[0] * side, y: hipY + lift, z: 0 };
    const foot = { x: GIANT.leg.top[0] * side * (1 + low * 0.35), y: GIANT.leg.foot[1] / 2 + step.y * going, z: step.z * going - low * 0.5 };
    chains[`leg${name}`] = [top, ...twoBones(top, foot, GIANT.leg.bones[0], GIANT.leg.bones[1], -1)];
    const shoulder = turnAbout([GIANT.arm.top[0] * side, GIANT.arm.top[1], 0], pivot, lean, lift);
    // Against the leg on its side: that leg is out in front when its foot comes down.
    const swing = Math.cos(TAU * (round - fall)) * gait.swing * going + Math.sin(moment.time * 1.1 + side) * 0.03;
    const [out, elbowBend] = [0.14 + low * 0.2, 0.3 + going * 0.25 + low * 1.1];
    const reach = (at: V3, length: number, angle: number): V3 => ({ x: at.x + side * length * Math.sin(out), y: at.y - length * Math.cos(out) * Math.cos(angle), z: at.z - length * Math.cos(out) * Math.sin(angle) });
    const elbow = reach(shoulder, GIANT.arm.bones[0], -swing);
    chains[`arm${name}`] = [shoulder, elbow, reach(elbow, GIANT.arm.bones[1], -swing + elbowBend)];
  }
  const frame: CreatureFrame = { at: turnAbout([0, 0, 0], pivot, lean, lift), pitch: lean, yaw: 0 };
  const down = moment.gait === 'fall' ? 1 : 0;
  return {
    frames: {
      chest: frame,
      belly: frame,
      pelvis: { at: { x: 0, y: lift, z: 0 }, pitch: 0, yaw: 0 },
      head: { at: turnAbout([0, 5.45, -0.35], pivot, lean, lift), pitch: -lean * 0.4 + Math.sin(moment.time * 0.7) * 0.03, yaw: Math.sin(moment.time * 0.41) * 0.14 * (1 - going) },
    },
    chains,
    roll: down * 1.5,
    lift: down * 1.5,
    aside: down * 3,
  };
}
