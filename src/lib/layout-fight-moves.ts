/**
 * The moves a fight is made of: what each strike looks like wound up and at the moment it arrives,
 * how a struck, blocking, dodging or falling fighter looks, and the words for them.
 *
 * A shape is written for the 1.78 m reference person in the body's own frame (metres; the body faces
 * -z, its right is +x) and scaled to whoever performs it. The limb that strikes is not in its shape:
 * layout-fight.ts works it out so that it ends on the other fighter. Every strike is written for the
 * right side; one that uses the left is the mirror image.
 */

import type { Joints, Side } from './layout-mannequin';

export type Place = readonly [x: number, y: number, z: number];

export interface FightShape {
  /** How far the body is turned off the line to the other fighter, radians, positive to its left. */
  turn?: number;
  /** Knees bent, metres; negative is off the ground. */
  drop?: number;
  lean?: number;
  /** Torso turned to its left, which brings the right shoulder forward. */
  twist?: number;
  /** Torso leaned to its right. */
  side?: number;
  /** Chin down. */
  nod?: number;
  /** Head turned to its left, instead of toward the other fighter. */
  look?: number;
  hands?: Readonly<Record<Side, Place>>;
  /** Feet held off the ground. The other foot, or both, stand. */
  feet?: Partial<Readonly<Record<Side, Place>>>;
  /** Standing on one leg, under the body. */
  standOn?: Side;
  /** Joints given outright, over the rest. */
  joints?: Joints;
}

/** Hands up, left foot and shoulder forward. */
export const GUARD: FightShape = {
  drop: 0.07,
  lean: 0.12,
  twist: -0.28,
  nod: 0.1,
  hands: { L: [-0.09, 1.44, -0.42], R: [0.12, 1.4, -0.26] },
};

export const STANCE: Readonly<Record<Side, Place>> = { L: [-0.12, 0, -0.24], R: [0.15, 0, 0.24] };
/** Where the one foot is that a kicker stands on. */
export const STANDING_FOOT: Readonly<Record<Side, Place>> = { L: [-0.06, 0, 0.03], R: [0.06, 0, 0.03] };

export const FIGHT_REGIONS = ['head', 'body', 'legs'] as const;
export type FightRegion = (typeof FIGHT_REGIONS)[number];

export const FIGHT_OUTCOMES = ['lands', 'staggers', 'knocks_down', 'blocked', 'dodged', 'ducked'] as const;
export type FightOutcome = (typeof FIGHT_OUTCOMES)[number];

export interface FightMove {
  name: string;
  /** The end of the limb that arrives: a fist, an elbow, a knee, a foot. */
  part: 'hand' | 'elbow' | 'knee' | 'foot';
  side: Side;
  /** Where it can be aimed, the usual place first. */
  at: readonly FightRegion[];
  /** Seconds from the wind-up to the blow. */
  load: number;
  /** Seconds after its blow before whoever threw it can do anything else, where it is more than RECOVERS_S. */
  recovers?: number;
  /** Seconds more than its wind-up it needs after anything else, to get down to it or up into it. */
  gathers?: number;
  /** The wind-up, in order; the last is `load` before the blow and the others lead up to it. */
  coil: readonly FightShape[];
  hit: FightShape;
  /** What changes in it for a blow to the body: down to it. */
  low?: FightShape;
  /** Done from a clinch, nearer than fighters stand. */
  close?: true;
  /** How straight the limb is when it arrives, 1 being all it has. */
  reach: number;
  /** Which face of the target it comes to. */
  from: 'front' | 'side' | 'under';
  /** How far it drives whoever it lands on, metres. */
  drive: number;
  /** On the way back, after the blow. */
  after?: FightShape;
}

const chambered: FightShape = { drop: 0.02, lean: -0.05, twist: -0.1, feet: { R: [0.1, 0.62, -0.16] }, standOn: 'L' };
const guardHands = GUARD.hands!;

export const FIGHT_MOVES = {
  jab: {
    name: 'jab',
    part: 'hand',
    side: 'L',
    at: ['head', 'body'],
    load: 0.12,
    coil: [{ drop: 0.08, lean: 0.08, twist: -0.12, hands: { L: [-0.12, 1.42, -0.24], R: [0.16, 1.36, -0.16] } }],
    hit: { drop: 0.09, lean: 0.2, twist: 0.5, hands: { L: [-0.08, 1.46, -0.24], R: [0.1, 1.4, -0.3] } },
    low: { drop: 0.26, lean: 0.36 },
    reach: 0.95,
    from: 'front',
    drive: 0.06,
  },
  cross: {
    name: 'cross',
    part: 'hand',
    side: 'R',
    at: ['head', 'body'],
    load: 0.14,
    coil: [{ drop: 0.1, lean: 0.1, twist: -0.55, hands: { L: [-0.1, 1.46, -0.38], R: [0.24, 1.34, -0.04] } }],
    hit: { drop: 0.1, lean: 0.28, twist: 0.65, hands: { L: [-0.08, 1.46, -0.22], R: [0.1, 1.4, -0.3] } },
    low: { drop: 0.28, lean: 0.42 },
    reach: 0.96,
    from: 'front',
    drive: 0.12,
  },
  hook: {
    name: 'hook',
    part: 'hand',
    side: 'L',
    at: ['head', 'body'],
    load: 0.17,
    coil: [{ drop: 0.12, lean: 0.12, twist: -0.6, hands: { L: [-0.08, 1.46, -0.24], R: [0.48, 1.32, -0.02] } }],
    hit: { drop: 0.09, lean: 0.18, twist: 0.7, side: -0.1, hands: { L: [-0.08, 1.46, -0.22], R: [0.1, 1.4, -0.3] } },
    low: { drop: 0.26, lean: 0.3 },
    reach: 0.76,
    from: 'side',
    drive: 0.1,
  },
  uppercut: {
    name: 'uppercut',
    part: 'hand',
    side: 'R',
    at: ['head', 'body'],
    load: 0.18,
    coil: [{ drop: 0.24, lean: 0.36, twist: -0.5, hands: { L: [-0.1, 1.3, -0.4], R: [0.24, 0.86, -0.06] } }],
    hit: { drop: 0.02, lean: -0.02, twist: 0.5, hands: { L: [-0.1, 1.42, -0.24], R: [0.1, 1.4, -0.3] } },
    low: { drop: 0.2, lean: 0.24 },
    reach: 0.72,
    from: 'under',
    drive: 0.12,
  },
  elbow: {
    name: 'elbow strike',
    part: 'elbow',
    side: 'R',
    at: ['head', 'body'],
    load: 0.15,
    coil: [{ drop: 0.1, lean: 0.1, twist: -0.6, hands: { L: [-0.1, 1.46, -0.36], R: [0.34, 1.46, 0.02] } }],
    hit: { drop: -0.04, lean: 0.34, twist: 0.95, hands: { L: [-0.1, 1.42, -0.26], R: [0.1, 1.4, -0.3] } },
    low: { drop: 0.14, lean: 0.5 },
    close: true,
    reach: 1,
    from: 'front',
    drive: 0.1,
  },
  knee: {
    name: 'knee',
    part: 'knee',
    side: 'R',
    at: ['body'],
    load: 0.2,
    coil: [{ drop: 0.12, lean: 0.16, twist: -0.3, hands: { L: [-0.14, 1.4, -0.52], R: [0.16, 1.4, -0.5] }, feet: { R: [0.14, 0.14, 0.42] }, standOn: 'L' }],
    hit: { drop: -0.03, lean: -0.16, twist: 0.2, hands: { L: [-0.16, 1.24, -0.3], R: [0.18, 1.24, -0.28] }, standOn: 'L' },
    close: true,
    reach: 1,
    from: 'front',
    drive: 0.14,
  },
  front_kick: {
    name: 'front kick',
    part: 'foot',
    side: 'R',
    at: ['body'],
    load: 0.2,
    coil: [chambered],
    hit: { drop: -0.02, lean: -0.24, twist: 0.1, standOn: 'L' },
    reach: 0.97,
    from: 'front',
    drive: 0.22,
    after: chambered,
  },
  push_kick: {
    name: 'push kick',
    part: 'foot',
    side: 'L',
    at: ['body'],
    load: 0.2,
    coil: [{ ...chambered, lean: -0.12, feet: { R: [0.08, 0.72, -0.18] } }],
    hit: { drop: 0, lean: -0.4, twist: 0.15, standOn: 'L' },
    reach: 0.98,
    from: 'front',
    drive: 0.34,
    after: { ...chambered, lean: -0.1 },
  },
  high_kick: {
    name: 'high kick',
    part: 'foot',
    side: 'R',
    at: ['head'],
    load: 0.24,
    recovers: 0.2,
    coil: [{ ...chambered, feet: { R: [0.1, 0.78, -0.2] } }],
    hit: { drop: -0.05, lean: -0.5, twist: 0.15, standOn: 'L' },
    reach: 0.99,
    from: 'front',
    drive: 0.2,
    after: chambered,
  },
  side_kick: {
    name: 'side kick',
    part: 'foot',
    side: 'R',
    at: ['body', 'head'],
    load: 0.24,
    recovers: 0.25,
    coil: [{ turn: 0.95, drop: 0.02, side: -0.15, feet: { R: [0.2, 0.7, -0.12] }, standOn: 'L' }],
    hit: { turn: 1.15, drop: -0.03, side: -0.5, lean: 0.05, standOn: 'L' },
    reach: 0.98,
    from: 'front',
    drive: 0.28,
    after: { turn: 0.7, drop: 0.02, side: -0.15, feet: { R: [0.2, 0.6, -0.1] }, standOn: 'L' },
  },
  roundhouse_kick: {
    name: 'roundhouse kick',
    part: 'foot',
    side: 'R',
    at: ['head', 'body', 'legs'],
    load: 0.25,
    recovers: 0.25,
    coil: [{ turn: 0.35, drop: 0.03, lean: -0.05, side: -0.2, twist: -0.3, feet: { R: [0.5, 0.62, 0.22] }, standOn: 'L' }],
    hit: { turn: 0.95, drop: -0.04, lean: -0.2, side: -0.42, twist: 0.3, standOn: 'L' },
    reach: 0.98,
    from: 'side',
    drive: 0.2,
    after: { turn: 0.8, drop: 0.02, side: -0.15, feet: { R: [0.24, 0.55, -0.1] }, standOn: 'L' },
  },
  spinning_back_kick: {
    name: 'spinning back kick',
    part: 'foot',
    side: 'R',
    at: ['body', 'head'],
    load: 0.32,
    recovers: 0.36,
    coil: [
      { turn: -1.5, drop: 0.1, lean: 0.15, twist: -0.4, look: -1.1 },
      { turn: -2.7, drop: 0.04, lean: 0.3, twist: -0.3, look: -1.3, feet: { R: [0.1, 0.62, -0.14] }, standOn: 'L' },
    ],
    hit: { turn: -3.05, drop: -0.02, lean: 0.6, look: -1.3, standOn: 'L' },
    reach: 0.98,
    from: 'front',
    drive: 0.36,
    after: { turn: -4.6, drop: 0.05, lean: 0.15, feet: { R: [0.16, 0.3, -0.1] }, standOn: 'L' },
  },
  low_sweep: {
    name: 'low sweep',
    part: 'foot',
    side: 'R',
    at: ['legs'],
    load: 0.24,
    gathers: 0.06,
    recovers: 0.3,
    coil: [{ turn: -0.3, drop: 0.3, lean: 0.35, twist: -0.5, hands: { L: [-0.2, 1.0, -0.42], R: [0.4, 0.95, 0] }, feet: { R: [0.52, 0.04, 0.3] }, standOn: 'L' }],
    hit: { turn: 0.8, drop: 0.36, lean: 0.3, side: -0.2, twist: 0.3, hands: { L: [-0.45, 0.8, -0.1], R: [0.2, 1.0, -0.35] }, standOn: 'L' },
    reach: 0.97,
    from: 'side',
    drive: 0.05,
  },
} as const satisfies Record<string, FightMove>;

export type FightMoveId = keyof typeof FIGHT_MOVES;
export const FIGHT_MOVE_IDS = Object.keys(FIGHT_MOVES) as FightMoveId[];
export const fightMove = (id: FightMoveId): FightMove => FIGHT_MOVES[id];

/* ------------------------------------------- the timing ------------------------------------------- */

/** Seconds after a beat before a fighter's next move can wind up. */
export const RECOVERS_S = 0.15;
/** Seconds on top of that before a fighter can meet another blow. */
export const MEETS_S = 0.1;
/** The same after a beat that was done to them, by how they came out of it. */
const COMES_OUT_S: Record<FightOutcome, number> = { lands: 0.15, staggers: 0.35, knocks_down: 0, blocked: 0.15, dodged: 0.15, ducked: 0.3 };
const HOPS_S = 0.3;

/** Seconds from the start of a move to its blow, coming from anything else. */
export const takes = (move: FightMove): number => move.load + (move.gathers ?? 0);
export const recovers = (move: FightMove): number => move.recovers ?? RECOVERS_S;
export const comesOut = (outcome: FightOutcome, at: FightRegion): number => (outcome === 'dodged' && at === 'legs' ? HOPS_S : COMES_OUT_S[outcome]);

/** What an outcome can be asked of. A low blow is hopped over, never ducked. */
export const canDuck = (at: FightRegion): boolean => at === 'head';

/** A shape seen in a mirror: left for right. */
export function mirrorShape(shape: FightShape): FightShape {
  const flip = ([x, y, z]: Place): Place => [-x, y, z];
  const swap = (places: Partial<Record<Side, Place>>): Partial<Record<Side, Place>> => ({
    ...(places.R ? { L: flip(places.R) } : {}),
    ...(places.L ? { R: flip(places.L) } : {}),
  });
  const turned = (value: number | undefined): number | undefined => (value === undefined ? undefined : -value);
  return {
    ...shape,
    turn: turned(shape.turn),
    twist: turned(shape.twist),
    side: turned(shape.side),
    look: turned(shape.look),
    hands: shape.hands ? (swap(shape.hands) as Record<Side, Place>) : undefined,
    feet: shape.feet ? swap(shape.feet) : undefined,
    standOn: shape.standOn ? (shape.standOn === 'L' ? 'R' : 'L') : undefined,
  };
}

/* ---------------------------------------- the other side ---------------------------------------- */

/** Open to the blow that is about to land. */
export const OPEN: Record<FightRegion, FightShape> = {
  head: { ...GUARD, hands: { L: [-0.16, 1.22, -0.36], R: [0.2, 1.18, -0.26] } },
  body: { ...GUARD, hands: { L: [-0.2, 1.5, -0.34], R: [0.22, 1.48, -0.24] } },
  legs: GUARD,
};

export const BLOCK: Record<FightRegion, FightShape> = {
  head: { drop: 0.1, lean: 0.06, twist: -0.1, nod: 0.28, hands: { L: [-0.08, 1.66, -0.26], R: [0.09, 1.64, -0.24] } },
  body: { drop: 0.17, lean: 0.3, twist: -0.1, nod: 0.2, hands: { L: [-0.05, 1.16, -0.38], R: [0.08, 1.12, -0.36] } },
  legs: { ...GUARD, drop: 0.03, feet: { L: [-0.12, 0.34, -0.26] }, standOn: 'R' },
};

/** Out of the way: to the side of a straight blow, back from a kick, over a sweep. `back` and `aside` move the feet, metres. */
export const DODGE: Record<'slip' | 'sway' | 'hollow' | 'hop' | 'duck', FightShape & { back: number; aside: number }> = {
  slip: { drop: 0.16, lean: 0.22, side: 0.6, twist: 0.1, nod: 0.1, hands: { L: [-0.02, 1.36, -0.4], R: [0.24, 1.26, -0.28] }, back: 0.02, aside: 0.16 },
  sway: { drop: 0.1, lean: -0.42, twist: -0.3, nod: 0.25, hands: { L: [-0.12, 1.36, -0.24], R: [0.12, 1.32, -0.12] }, back: 0.34, aside: 0 },
  hollow: { drop: 0.12, lean: 0.42, twist: -0.1, nod: -0.1, hands: { L: [-0.16, 1.1, -0.56], R: [0.18, 1.08, -0.5] }, back: 0.44, aside: 0 },
  hop: { drop: -0.22, lean: 0.24, twist: -0.1, hands: { L: [-0.34, 1.62, -0.34], R: [0.36, 1.58, -0.26] }, feet: { L: [-0.13, 0.36, 0.04], R: [0.14, 0.4, 0.14] }, back: 0.05, aside: 0 },
  // Down and back: the fist comes home over where the head was.
  duck: { drop: 0.36, lean: 0.62, twist: -0.2, nod: -0.25, hands: { L: [-0.1, 0.98, -0.52], R: [0.12, 0.94, -0.4] }, back: 0.3, aside: 0 },
};

/** The moment after a blow lands, by where and from which side. Written for a blow to its left side. */
export const STRUCK: Record<'front' | 'side' | 'under' | 'body' | 'legs', FightShape> = {
  front: { drop: 0.1, lean: -0.36, twist: 0.2, nod: -0.6, look: 0, hands: { L: [-0.34, 1.16, -0.3], R: [0.36, 1.08, -0.18] } },
  side: { drop: 0.12, lean: -0.05, side: 0.42, twist: -0.6, nod: -0.1, look: -0.8, hands: { L: [-0.24, 1.2, -0.4], R: [0.42, 1.02, -0.06] } },
  under: { drop: 0, lean: -0.46, twist: 0.1, nod: -0.75, look: 0, hands: { L: [-0.42, 1.3, -0.26], R: [0.44, 1.24, -0.16] } },
  body: { drop: 0.16, lean: 0.72, twist: 0.1, nod: 0.4, look: 0, hands: { L: [-0.12, 0.98, -0.4], R: [0.14, 0.94, -0.36] } },
  legs: { drop: 0.24, lean: 0.3, side: -0.3, twist: 0.2, nod: 0.3, look: 0, hands: { L: [-0.42, 1.1, -0.34], R: [0.36, 0.9, -0.3] } },
};

/** Two steps back, arms out for balance. */
export const REELING: FightShape = {
  drop: 0.17,
  lean: -0.2,
  side: -0.22,
  twist: 0.35,
  nod: -0.2,
  hands: { L: [-0.62, 1.26, -0.16], R: [0.56, 1.02, 0.12] },
};

/** Knocked off its feet: seconds after the blow, how far the whole body has tipped, and the limbs. */
export const FALL: readonly { after: number; pitch: number; lift: number; back: number; joints: Joints }[] = [
  {
    after: 0.28,
    pitch: 0.62,
    lift: 0.02,
    back: 0.14,
    joints: { torsoX: 0.12, headX: 0.35, shoulderLX: 1.7, shoulderRX: 1.4, shoulderLZ: 0.5, shoulderRZ: 0.7, elbowL: -0.5, elbowR: -0.3, hipLX: 0.75, hipRX: 0.25, kneeL: 0.7, kneeR: 0.35 },
  },
  {
    after: 0.52,
    pitch: 1.47,
    lift: 0.19,
    back: 0.2,
    joints: { torsoX: 0.05, headX: 0.12, shoulderLX: 2.3, shoulderRX: 2, shoulderLZ: 0.6, shoulderRZ: 0.8, elbowL: -0.5, elbowR: -0.7, hipLX: 0.9, hipRX: 0.45, kneeL: 1.1, kneeR: 0.5 },
  },
  {
    after: 0.74,
    pitch: 1.54,
    lift: 0.17,
    back: 0.22,
    joints: { torsoX: 0, headX: 0, headY: 0.5, shoulderLX: 0.1, shoulderRX: 0.25, shoulderLZ: 1.25, shoulderRZ: 0.9, elbowL: -0.35, elbowR: -0.2, hipLX: 0.62, hipRX: 0.05, hipRZ: 0.16, kneeL: 1.2, kneeR: 0.08 },
  },
];
export const FALL_SECONDS = FALL[FALL.length - 1]!.after;

/** Back up: sitting, then a knee, then the guard. Seconds after it starts. */
export const RISE: readonly { after: number; pitch: number; lift: number; joints?: Joints; shape?: FightShape }[] = [
  {
    after: 0.34,
    pitch: 1.15,
    lift: 0.12,
    joints: { torsoX: -0.95, headX: -0.2, shoulderLX: -0.5, shoulderRX: 1.1, shoulderLZ: 0.4, shoulderRZ: 0.2, elbowL: -0.2, elbowR: -0.4, hipLX: 1.2, hipRX: 0.7, kneeL: 1.7, kneeR: 1.2 },
  },
  { after: 0.7, pitch: 0, lift: 0, shape: { drop: 0.42, lean: 0.75, nod: -0.2, twist: -0.2, hands: { L: [-0.2, 0.62, -0.5], R: [0.26, 0.8, -0.3] } } },
];
export const RISE_SECONDS = 1;
/** Seconds from lying still to a mark that has them on their feet: up, and a step to where it is. */
export const UP_AND_A_STEP_S = 1.3;

/** Hands where a guard has them, for a shape that says nothing of them. */
export const DEFAULT_HANDS = guardHands;
