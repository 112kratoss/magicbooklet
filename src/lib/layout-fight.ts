/**
 * A fight, from its beats.
 *
 * A beat says that at a moment one fighter does a move at another and what comes of it. This module
 * works out the rest and answers with marks: where each of them stands so that the blow reaches, the
 * limb that ends on the other's body at that moment, the block or the dodge that is there in time,
 * the stagger or the fall that follows, the guard and the footwork between, and nobody turning their
 * back. It draws nothing and leaves nothing to chance: the same beats give the same marks.
 *
 * How a blow is made to arrive: the other fighter's pose at that moment is known first, so the place
 * the blow ends is a point on it (layout-mannequin.ts). The attacker's distance is then solved for,
 * the one at which the striking limb is as straight as the move has it, and the limb is bent to that
 * point. Marks are poses at moments, and the engine blends between them.
 */

import type { ActorMark, V3 } from '@/vendor/blockout/engine/types';

import {
  BLOCK,
  DEFAULT_HANDS,
  DODGE,
  FALL,
  FALL_SECONDS,
  GUARD,
  OPEN,
  REELING,
  RISE,
  RISE_SECONDS,
  STANCE,
  STANDING_FOOT,
  STRUCK,
  canDuck,
  fightMove,
  mirrorShape,
  type FightMove,
  type FightMoveId,
  type FightOutcome,
  type FightRegion,
  type FightShape,
} from './layout-fight-moves';
import {
  add,
  bodyPoints,
  lengthOf,
  mannequinRig,
  mix,
  sub,
  times,
  toBody,
  toScene,
  v3,
  withFootAt,
  withHandAt,
  withJointToward,
  type BodyPoints,
  type Joints,
  type MannequinRig,
  type Side,
  type Stand,
} from './layout-mannequin';

export interface FightBeat {
  /** The moment the blow arrives, or would have, seconds from the start of the shot. */
  atS: number;
  by: string;
  on: string;
  move: FightMoveId;
  at?: FightRegion;
  outcome?: FightOutcome;
  /** How far round the other fighter the attacker steps on the way in, radians. A routine's; no caller gives it. */
  circle?: number;
}

/** What a mark at the moment of a blow keeps of its beat: what the shot report tells the fight from. */
export interface FightHit {
  on: string;
  move: FightMoveId;
  at: FightRegion;
  outcome: FightOutcome;
}

export type FightMark = Omit<ActorMark, 'id'> & { hit?: FightHit };

export interface FighterInput {
  id: string;
  assetId: string;
  scale: number;
  /** Where the fighter stands at 0 s, and is turned. */
  position: V3;
  heading: number;
  /** Where to come to before the fight, for one who stands elsewhere. */
  spot?: { x: number; z: number };
}

export type FightPlan =
  | { ok: true; marks: Map<string, FightMark[]> }
  | { ok: false; beat: number; field: 'atS' | 'by' | 'on' | 'move' | 'at' | 'outcome'; message: string; tooFar?: boolean };

/** Seconds a fighter needs after its last beat before a move of theirs can arrive, on top of the wind-up. */
const SETTLE_S = 0.15;
/** Seconds between a fighter's last beat and one that finds it blocking or dodging, or only struck again. */
const TURN_S = 0.25;
/** What reeling adds to both. */
const REEL_S = 0.2;
/** The nearest two fighters stand, metres at scale 1: closer and their chests meet. */
const NEAREST_M = 0.52;
const CLINCH_M = 0.42;
const FARTHEST_M = 2.6;
/** How far a fight strays from where it began before its steps lead back, and how long such a step is. */
const STRAY_M = 0.75;
const STRAY_STEP_M = 0.16;
/** How far off those wait who are not in it at the moment. */
const CROWD_M = 1.8;
/** The pace of a lunge, and of getting to a fight on foot, metres a second. */
const LUNGE_MS = 4.6;
const RUN_MS = 6.75;
/** The quiet between moves that footwork fills. */
const IDLE_S = 0.42;
/** How long a fighter takes from its guard into the wind-up of a move. */
const WIND_UP_S = 0.16;
/** How long before a blow the one it is meant for starts to meet it. */
const REACT_S = 0.17;
/** Farther than this from where the blow starts, a fighter walks or runs there first. */
const STEP_IN_M = 1.5;

const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const seconds = (value: number): string => `${Math.ceil(value * 100 - 1e-6) / 100}`;

type Flat = { x: number; z: number };
const flat = (a: Flat, b: Flat): number => Math.hypot(a.x - b.x, a.z - b.z);
const facing = (from: Flat, to: Flat): number => Math.atan2(-(to.x - from.x), -(to.z - from.z));
const toward = (from: Flat, to: Flat): Flat => {
  const far = flat(from, to) || 1;
  return { x: (to.x - from.x) / far, z: (to.z - from.z) / far };
};
const along = (p: Flat, way: Flat, far: number): Flat => ({ x: p.x + way.x * far, z: p.z + way.z * far });
const turned = (way: Flat, angle: number): Flat => ({
  x: way.x * Math.cos(angle) - way.z * Math.sin(angle),
  z: way.x * Math.sin(angle) + way.z * Math.cos(angle),
});

/** One pose at one moment, before its feet are placed: where a foot goes depends on where it was. */
interface Key {
  t: number;
  at: Flat;
  heading: number;
  joints: Joints;
  standOn?: Side;
  /** Feet the joints already place. */
  placed?: Side[];
  easeIn: number;
  easeOut: number;
  hit?: FightHit;
}

interface Fighter extends FighterInput {
  rig: MannequinRig;
  marks: FightMark[];
  last: { t: number; at: Flat; heading: number; feet: Record<Side, V3> };
  /** What this fighter does after its last beat, for as long as nothing else comes. */
  tail: Key[];
  foe: Fighter | null;
  down: boolean;
  /** When the fall is over, for one who fell. */
  downAt: number;
  /** When this fighter's last beat was, and whether it left them reeling. */
  busyAt: number;
  reeling: boolean;
  idles: number;
  /** More than two are fighting. */
  crowd: boolean;
  /** Seconds between two steps of footwork. */
  idleS: number;
}

/* --------------------------------------------- shapes --------------------------------------------- */

const clamp = (value: number, most: number): number => Math.min(most, Math.max(-most, value));

/** A shape as joints of this fighter, all but the feet that stand. */
function pose(rig: MannequinRig, shape: FightShape): Joints {
  const twist = shape.twist ?? 0;
  const turn = shape.turn ?? 0;
  let joints: Joints = {
    bodyLift: -(shape.drop ?? 0) * rig.s,
    torsoX: -(shape.lean ?? 0),
    torsoY: twist,
    torsoZ: shape.side ?? 0,
    headX: -(shape.nod ?? 0),
    // The head looks at the other fighter, whichever way the body is turned, as far as a neck goes.
    headY: shape.look ?? clamp(-turn - twist, 1.2),
  };
  const hands = shape.hands ?? DEFAULT_HANDS;
  for (const side of ['L', 'R'] as const) joints = withHandAt(rig, joints, side, times(v3(...hands[side]), rig.s));
  for (const side of ['L', 'R'] as const) {
    const held = shape.feet?.[side];
    if (held) joints = withFootAt(rig, joints, side, times(v3(...held), rig.s));
  }
  return { ...joints, ...shape.joints };
}

const heldFeet = (shape: FightShape): Side[] => (['L', 'R'] as const).filter((side) => shape.feet?.[side]);

function keyOf(fighter: Fighter, t: number, at: Flat, toFoe: number, shape: FightShape, ease: { easeIn: number; easeOut: number }): Key {
  return {
    t,
    at,
    heading: toFoe + (shape.turn ?? 0),
    joints: pose(fighter.rig, shape),
    standOn: shape.standOn,
    placed: heldFeet(shape),
    ...ease,
  };
}

const WINDING = { easeIn: 0.4, easeOut: 0.3 };
const STRIKING = { easeIn: 0, easeOut: 0.15 };
const RECOILING = { easeIn: 0.6, easeOut: 0.2 };
const SETTLING = { easeIn: 0.5, easeOut: 0.3 };

/* ------------------------------------------ writing marks ------------------------------------------ */

const standOf = (fighter: Fighter, at: Flat, heading: number): Stand => ({
  x: at.x,
  y: fighter.position.y,
  z: at.z,
  heading,
  scale: fighter.scale,
});

/** Farther than this from where it should stand, a foot steps; nearer, it stays planted. */
const PLANTED_M = 0.24;

/** A key's joints with its feet on the ground, and where in the scene they are: planted where they stood, or stepped. */
function withFeet(fighter: Fighter, key: Pick<Key, 'at' | 'heading' | 'joints' | 'standOn' | 'placed'>): { joints: Joints; feet: Record<Side, V3> } {
  const { rig } = fighter;
  const stand = standOf(fighter, key.at, key.heading);
  let { joints } = key;
  const feet = { ...fighter.last.feet };
  for (const side of ['L', 'R'] as const) {
    if (key.placed?.includes(side)) {
      feet[side] = toScene(stand, bodyPoints(rig, joints).foot[side]);
      continue;
    }
    const spot = key.standOn === side ? STANDING_FOOT[side] : STANCE[side];
    const ideal = toScene(stand, times(v3(...spot), rig.s));
    const before = fighter.last.feet[side];
    const planted = before.y - stand.y < 0.02 && lengthOf(sub(before, ideal)) < PLANTED_M * rig.s * fighter.scale;
    const place = planted ? { ...before, y: stand.y } : ideal;
    joints = withFootAt(rig, joints, side, toBody(stand, place));
    // A leg that does not reach the old spot takes the new one.
    if (planted && lengthOf(sub(toScene(stand, bodyPoints(rig, joints).foot[side]), place)) > 0.02) {
      joints = withFootAt(rig, joints, side, toBody(stand, ideal));
    }
    feet[side] = toScene(stand, bodyPoints(rig, joints).foot[side]);
  }
  return { joints, feet };
}

function write(fighter: Fighter, key: Key): void {
  const { joints, feet } = withFeet(fighter, key);
  fighter.last = { t: key.t, at: key.at, heading: key.heading, feet };
  fighter.marks.push({
    time: round3(key.t),
    hold: 0,
    easeIn: key.easeIn,
    easeOut: key.easeOut,
    position: { x: round3(key.at.x), y: fighter.position.y, z: round3(key.at.z) },
    gait: 'stand',
    arriveHeading: round3(key.heading),
    keepFacing: true,
    joints: Object.fromEntries(Object.entries(joints).map(([name, bend]) => [name, round3(bend)] as const).filter(([, bend]) => bend !== 0)),
    ...(key.hit ? { hit: key.hit } : {}),
  });
}

const toFoe = (fighter: Fighter, at: Flat = fighter.last.at): number =>
  fighter.foe ? facing(at, fighter.foe.last.at) : fighter.last.heading;

/** Light on the feet: a small step and a change of weight, never the same twice running. */
function idle(fighter: Fighter, t: number, home: Flat): void {
  const n = fighter.idles++;
  const way = n % 2 === 0 ? 1 : -1;
  const line = { x: -Math.sin(toFoe(fighter, home)), z: -Math.cos(toFoe(fighter, home)) };
  const at = along(along(home, line, way * 0.05), turned(line, Math.PI / 2), (n % 4 < 2 ? 1 : -1) * 0.06);
  const lift = way * 0.03;
  const shape: FightShape = {
    ...GUARD,
    drop: GUARD.drop! + lift,
    lean: GUARD.lean! + way * 0.05,
    twist: GUARD.twist! + way * 0.08,
    hands: { L: [-0.1, 1.43 - lift, -0.4 - way * 0.05], R: [0.12, 1.4 - lift, -0.27 + way * 0.04] },
  };
  write(fighter, keyOf(fighter, t, at, toFoe(fighter, at), shape, { easeIn: 0.4, easeOut: 0.4 }));
}

/** Play out what follows the last beat, and stay moving, up to the moment the next thing starts. */
function settle(fighter: Fighter, until: number, room = 0.05, every = fighter.idleS): void {
  while (fighter.tail.length > 0 && fighter.tail[0]!.t <= until - room) write(fighter, fighter.tail.shift()!);
  fighter.tail = [];
  if (fighter.down) return;
  let home = fighter.last.at;
  while (until - fighter.last.t > every * 1.45) {
    // In a crowd, one who is waiting for a turn gives the others room.
    const { foe } = fighter;
    if (fighter.crowd && foe && foe.foe !== fighter) {
      const short = CROWD_M * fighter.rig.s - flat(home, foe.last.at);
      if (short > 0.05) home = along(home, toward(foe.last.at, home), Math.min(short, 0.5));
    }
    idle(fighter, fighter.last.t + every, home);
  }
}

/** Up off the ground, on guard at `t`. */
function rise(fighter: Fighter, t: number): void {
  const starts = t - RISE_SECONDS;
  settle(fighter, Math.max(starts, fighter.downAt) + 0.05);
  if (starts > fighter.last.t + 0.05) {
    const lying = fighter.marks[fighter.marks.length - 1]!;
    fighter.marks.push({ ...lying, time: round3(starts), hit: undefined });
    delete fighter.marks[fighter.marks.length - 1]!.hit;
    fighter.last.t = starts;
  }
  const at = fighter.last.at;
  for (const step of RISE) {
    if (step.shape) write(fighter, keyOf(fighter, starts + step.after, at, toFoe(fighter), step.shape, SETTLING));
    else {
      const joints = { ...step.joints, bodyPitch: step.pitch, bodyLift: step.lift * fighter.rig.s };
      write(fighter, { t: starts + step.after, at, heading: fighter.last.heading, joints, placed: ['L', 'R'], easeIn: 0.3, easeOut: 0.3 });
    }
  }
  write(fighter, keyOf(fighter, t, at, toFoe(fighter), GUARD, SETTLING));
  fighter.down = false;
}

/* --------------------------------------------- the blow --------------------------------------------- */

/** The point on a body a blow of this move ends at. `from` is the way to the attacker, `hand` which side of the attacker strikes. */
export function pointStruck(rig: MannequinRig, scale: number, points: BodyPoints, at: FightRegion, move: FightMove, from: Flat): V3 {
  const front = v3(from.x, 0, from.z);
  // The attacker's right is the other's left, as each faces the other.
  const beside = turned(from, move.side === 'R' ? -Math.PI / 2 : Math.PI / 2);
  const side = v3(beside.x, 0, beside.z);
  const head = rig.headR * scale;
  const half = rig.bodyW * 0.5 * scale;
  switch (at) {
    case 'head':
      if (move.from === 'side') return add(points.head, add(times(side, head * 0.85), times(front, head * 0.45)));
      if (move.from === 'under') return add(points.head, add(v3(0, -head * 0.8, 0), times(front, head * 0.55)));
      return add(points.head, add(times(front, head * 0.92), v3(0, move.part === 'hand' ? -head * 0.2 : -head * 0.6, 0)));
    case 'body': {
      if (move.from === 'side') return add(points.chest, add(times(side, half * 0.85), times(front, half * 0.4)));
      const low = move.from === 'under' || move.part === 'knee' ? -0.12 * rig.s * scale : 0;
      return add(points.chest, add(times(front, half * 0.95), v3(0, low, 0)));
    }
    case 'legs': {
      const leg = lengthOf(sub(points.knee.L, add(points.hip.L, times(front, 9)))) < lengthOf(sub(points.knee.R, add(points.hip.R, times(front, 9)))) ? 'L' : 'R';
      return add(mix(points.knee[leg], points.foot[leg], 0.62), add(times(front, 0.05 * scale), times(side, 0.03 * scale)));
    }
  }
}

/** Where a blow meets a block: the forearm or the shin put in its way. */
function pointBlocked(rig: MannequinRig, scale: number, points: BodyPoints, at: FightRegion, move: FightMove, from: Flat): V3 {
  if (at === 'legs') return add(mix(points.knee.L, points.foot.L, 0.5), times(v3(from.x, 0, from.z), 0.06 * scale));
  const aimed = pointStruck(rig, scale, points, at, move, from);
  const arms = (['L', 'R'] as const).map((side) => mix(points.elbow[side], points.hand[side], 0.55));
  const arm = lengthOf(sub(arms[0]!, aimed)) <= lengthOf(sub(arms[1]!, aimed)) ? arms[0]! : arms[1]!;
  return add(arm, times(v3(from.x, 0, from.z), 0.05 * scale));
}

/** The end of a limb, and the joint it hangs from. */
export function strikingEnd(points: BodyPoints, move: Pick<FightMove, 'part' | 'side'>): V3 {
  return points[move.part][move.side];
}
const limbRoot = (points: BodyPoints, move: FightMove): V3 => (move.part === 'hand' || move.part === 'elbow' ? points.shoulder : points.hip)[move.side];

/** Every place on a body, where it stands in the scene. */
export function standingPoints(rig: MannequinRig, stand: Stand, joints: Joints): BodyPoints {
  const own = bodyPoints(rig, joints);
  const place = (p: V3): V3 => toScene(stand, p);
  const pair = (two: Record<Side, V3>) => ({ L: place(two.L), R: place(two.R) });
  return { pelvis: place(own.pelvis), chest: place(own.chest), head: place(own.head), shoulder: pair(own.shoulder), elbow: pair(own.elbow), hand: pair(own.hand), hip: pair(own.hip), knee: pair(own.knee), foot: pair(own.foot) };
}

export interface PosedFighter {
  rig: MannequinRig;
  stand: Stand;
  joints: Joints;
}

/** How far from where it was aimed a blow ends, metres, with both as they stand at its moment. */
export function blowMissesBy(by: PosedFighter, on: PosedFighter, hit: Pick<FightHit, 'move' | 'at' | 'outcome'>): number {
  const move = fightMove(hit.move);
  const target = (hit.outcome === 'blocked' ? pointBlocked : pointStruck)(on.rig, on.stand.scale, standingPoints(on.rig, on.stand, on.joints), hit.at, move, toward(on.stand, by.stand));
  return lengthOf(sub(strikingEnd(standingPoints(by.rig, by.stand, by.joints), move), target));
}

function limbLength(rig: MannequinRig, move: FightMove): number {
  switch (move.part) {
    case 'hand':
      return (rig.upperArm + rig.lowerArm) * move.reach;
    case 'elbow':
      return rig.upperArm;
    case 'knee':
      return rig.upperLeg;
    case 'foot':
      return (rig.upperLeg + rig.lowerLeg) * move.reach;
  }
}

/** Where the attacker stands and how, so that the blow ends at `target`: null where no distance does it. */
function reachFor(attacker: Fighter, move: FightMove, shape: FightShape, other: Flat, from: Flat, target: V3) {
  const { rig, scale } = attacker;
  const joints = pose(rig, shape);
  const length = limbLength(rig, move) * scale;
  const at = (far: number) => {
    const spot = along(other, from, far);
    const stand = standOf(attacker, spot, facing(spot, other) + (shape.turn ?? 0));
    return { spot, stand, gap: lengthOf(sub(target, toScene(stand, limbRoot(bodyPoints(rig, joints), move)))) };
  };
  const nearest = (move.close ? CLINCH_M : NEAREST_M) * Math.max(0.8, rig.s * scale);
  let near = nearest;
  let far = FARTHEST_M * Math.max(1, scale);
  // A straight limb falls short even from the nearest: no distance reaches.
  const straight = move.part === 'hand' || move.part === 'foot' ? length / move.reach : length;
  if (at(near).gap > straight * (move.part === 'elbow' || move.part === 'knee' ? 1.04 : 0.998)) return null;
  if (at(near).gap < length) {
    for (let step = 0; step < 40; step++) {
      const middle = (near + far) / 2;
      if (at(middle).gap < length) near = middle;
      else far = middle;
    }
  }
  const { spot, stand } = at(near);
  const place = toBody(stand, target);
  const { side } = move;
  const struck =
    move.part === 'hand'
      ? withHandAt(rig, joints, side, place)
      : move.part === 'foot'
        ? withFootAt(rig, joints, side, place)
        : withJointToward(rig, joints, move.part, side, place, move.part === 'elbow' ? 2.35 : 1.9);
  return { spot, heading: stand.heading, joints: struck };
}

/* ---------------------------------------------- the plan ---------------------------------------------- */

/** Ways to make a blow reach, tried in turn: how far the attacker's knees bend beyond the move's own, metres, and how far the other leans into it. */
interface Fit {
  bend: number;
  leansIn: number;
}
const FITS: readonly Fit[] = [
  { bend: 0, leansIn: 0 },
  { bend: -0.05, leansIn: 0 },
  { bend: 0.14, leansIn: 0 },
  { bend: -0.05, leansIn: 0.5 },
  { bend: 0.28, leansIn: 0 },
  { bend: -0.08, leansIn: 1 },
];

const shapeFor = (move: FightMove, shape: FightShape): FightShape => (move.side === 'L' ? mirrorShape(shape) : shape);

function dodgeOf(outcome: FightOutcome, move: FightMove, at: FightRegion): keyof typeof DODGE {
  if (outcome === 'ducked') return 'duck';
  if (at === 'legs') return 'hop';
  if (at === 'body') return 'hollow';
  return move.part === 'foot' || move.from !== 'front' ? 'sway' : 'slip';
}

/** What the other fighter does once the blow has come, for as long as nothing else happens to them. */
function aftermath(other: Fighter, t: number, move: FightMove, at: FightRegion, outcome: FightOutcome, from: Flat, stood: Flat): Key[] {
  const face = facing(stood, along(stood, from, 1));
  const back = (far: number): Flat => along(stood, from, -far);
  const size = other.rig.s * other.scale;
  const drive = move.drive * size;
  const guard = (after: number, far: number): Key => keyOf(other, t + after, back(far), face, GUARD, SETTLING);
  if (outcome === 'blocked') {
    const jolted: FightShape = { ...BLOCK[at], drop: BLOCK[at].drop! + 0.04, lean: (BLOCK[at].lean ?? 0) - 0.12 };
    return [keyOf(other, t + 0.09, back(drive * 0.5), face, jolted, RECOILING), guard(0.3, drive * 0.5)];
  }
  if (outcome === 'dodged' || outcome === 'ducked') {
    // Out of the way until the limb is on its way back.
    const chosen = DODGE[dodgeOf(outcome, move, at)];
    const stays = keyOf(other, t + 0.1, stood, face, move.side === 'L' ? mirrorShape(chosen) : chosen, SETTLING);
    return [...(dodgeOf(outcome, move, at) === 'hop' ? [] : [stays]), guard(0.34, 0)];
  }

  const kind = at === 'head' ? move.from : at;
  const struck = move.side === 'L' ? mirrorShape(STRUCK[kind]) : STRUCK[kind];
  // Doubled over by a blow from close in, the head would come down on the attacker's chest.
  const room = at === 'body' && move.close ? 0.2 * size : 0;
  const recoil = keyOf(other, t + 0.1, back(drive * 0.7 + room), face, struck, RECOILING);
  if (outcome === 'lands') return [recoil, guard(0.38, drive + room)];
  if (outcome === 'staggers') {
    const reeling = move.side === 'L' ? mirrorShape(REELING) : REELING;
    return [recoil, keyOf(other, t + 0.32, back(drive + 0.32 * size), face, reeling, SETTLING), guard(0.62, drive + 0.44 * size)];
  }
  return [
    recoil,
    ...FALL.map(
      (step): Key => ({
        t: t + step.after,
        at: back(drive + step.back * size),
        heading: face,
        joints: { ...step.joints, bodyPitch: step.pitch, bodyLift: step.lift * other.rig.s },
        placed: ['L', 'R'],
        easeIn: 0.1,
        easeOut: 0,
      }),
    ),
  ];
}

const partOf = (beats: readonly FightBeat[], id: string): number => beats.filter((beat) => beat.by === id || beat.on === id).length;

/** The side to come at someone from, so as not to stand on those already lying there. */
function pastTheFallen(fallen: readonly Fighter[], stood: Flat, from: Flat): Flat {
  const clear = (way: Flat): boolean => {
    const spot = along(stood, way, 0.95);
    return fallen.every((one) => {
      const back = { x: Math.sin(one.last.heading), z: Math.cos(one.last.heading) };
      return [0, 0.6, 1.2, 1.7].every((far) => flat(along(one.last.at, back, far * one.rig.s * one.scale), spot) > 0.5);
    });
  };
  if (fallen.length === 0) return from;
  return [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2].map((angle) => turned(from, angle)).find(clear) ?? from;
}

const needs = (move: FightMove): number => move.load + SETTLE_S;

/** The least time between a fighter's last beat and one of this kind. */
function readyAfter(fighter: Fighter, move: FightMove | null): number {
  if (fighter.busyAt < 0) return move ? move.load + 0.1 : 0;
  if (fighter.down) return fighter.downAt + RISE_SECONDS + (move ? move.load + 0.05 : 0.05);
  return fighter.busyAt + (move ? needs(move) : TURN_S) + (fighter.reeling ? REEL_S : 0);
}

/** Get to a place on foot, there by `by`: null where there is no time to. */
function travel(fighter: Fighter, to: Flat, by: number): string | null {
  const far = flat(fighter.last.at, to);
  const soonest = fighter.last.t + far / RUN_MS;
  if (soonest > by + 1e-6) return `it is ${far.toFixed(1)} m away and needs until ${seconds(soonest)} s to get there`;
  const pace = Math.min(RUN_MS, Math.max(1.5, Math.min(2.8, far / Math.max(0.1, by - fighter.last.t - 0.2)), far / (by - fighter.last.t)));
  const leaves = by - far / pace;
  if (leaves > fighter.last.t + 0.1) settle(fighter, leaves);
  if (leaves > fighter.last.t + 0.1) write(fighter, keyOf(fighter, leaves, fighter.last.at, toFoe(fighter), GUARD, SETTLING));
  const heading = fighter.foe ? facing(to, fighter.foe.last.at) : facing(fighter.last.at, to);
  fighter.marks.push({
    time: round3(by),
    hold: 0,
    easeIn: 0.15,
    easeOut: 0.15,
    position: { x: round3(to.x), y: fighter.position.y, z: round3(to.z) },
    gait: pace <= 2.2 ? 'walk' : pace <= 4 ? 'jog' : 'run',
    arriveHeading: round3(heading),
  });
  const stand = standOf(fighter, to, heading);
  fighter.last = { t: by, at: to, heading, feet: { L: toScene(stand, times(v3(...STANCE.L), fighter.rig.s)), R: toScene(stand, times(v3(...STANCE.R), fighter.rig.s)) } };
  fighter.tail = [];
  return null;
}

interface FightInput {
  fighters: readonly FighterInput[];
  beats: readonly FightBeat[];
  durationS: number;
}

/**
 * The fighters' marks for these beats, or the first beat that cannot be played and why.
 *
 * A track holds only so many marks. A long fight that would have more is given less of the
 * footwork between its moves, which is what a mark can be spared on: its beats are all kept.
 */
export function planFight(input: FightInput, mostMarks = Infinity): FightPlan {
  let plan = planWith(input, IDLE_S, false);
  for (const [idleS, lean] of [
    [IDLE_S * 1.6, true],
    [IDLE_S * 4, true],
  ] as const) {
    if (!plan.ok || Math.max(...[...plan.marks.values()].map((marks) => marks.length)) <= mostMarks) break;
    plan = planWith(input, idleS, lean);
  }
  return plan;
}

function planWith(input: FightInput, idleS: number, lean: boolean): FightPlan {
  const { durationS } = input;
  const fighters = new Map<string, Fighter>();
  for (const one of input.fighters) {
    const rig = mannequinRig(one.assetId);
    const at = { x: one.position.x, z: one.position.z };
    fighters.set(one.id, {
      ...one,
      rig,
      marks: [],
      last: { t: 0, at, heading: one.heading, feet: { L: v3(0, 99, 0), R: v3(0, 99, 0) } },
      tail: [],
      foe: null,
      down: false,
      downAt: 0,
      busyAt: -1,
      reeling: false,
      idles: 0,
      crowd: input.fighters.length > 2,
      idleS,
    });
  }
  // The middle of two, or where the one most of a crowd is after stands.
  const first = [...fighters.values()];
  const among = first.length > 2 ? [first.reduce((most, one) => (partOf(input.beats, one.id) > partOf(input.beats, most.id) ? one : most))] : first;
  const starts = among.map((one) => one.spot ?? one.last.at);
  const ground = {
    x: starts.reduce((sum, p) => sum + p.x, 0) / Math.max(1, starts.length),
    z: starts.reduce((sum, p) => sum + p.z, 0) / Math.max(1, starts.length),
  };
  const beats = input.beats.map((beat, index) => ({ beat, index })).sort((a, b) => a.beat.atS - b.beat.atS || a.index - b.index);
  const refuse = (beat: number, field: Extract<FightPlan, { ok: false }>['field'], message: string, tooFar = false): FightPlan => ({
    ok: false,
    beat,
    field,
    message,
    ...(tooFar ? { tooFar } : {}),
  });

  // Whom each fighter meets first: who they face from the start.
  for (const { beat } of beats) {
    const a = fighters.get(beat.by)!;
    const b = fighters.get(beat.on)!;
    a.foe ??= b;
    b.foe ??= a;
  }

  // Everyone starts where they stand, on guard where the fight is near and at ease where it is not.
  for (const fighter of fighters.values()) {
    const first = beats.find(({ beat }) => beat.by === fighter.id || beat.on === fighter.id);
    const spot = fighter.spot && flat(fighter.spot, fighter.last.at) > 0.05 ? fighter.spot : null;
    const nearFoe = fighter.foe && flat(fighter.last.at, fighter.foe.last.at) <= 3;
    if (nearFoe && !(spot && flat(spot, fighter.last.at) > STEP_IN_M)) {
      write(fighter, { ...keyOf(fighter, 0, fighter.last.at, toFoe(fighter), GUARD, SETTLING), t: 0 });
      if (spot && first) fighter.tail = [keyOf(fighter, 0.15 + flat(spot, fighter.last.at) / 3, spot, fighter.last.heading, GUARD, SETTLING)];
      continue;
    }
    fighter.marks.push({ time: 0, hold: 0, easeIn: 0.25, easeOut: 0.25, position: { ...fighter.position }, gait: 'stand', arriveHeading: round3(fighter.heading) });
  }
  // Those with a spot to come to are on their way at once, so that the first beat finds them there.
  for (const fighter of fighters.values()) {
    if (!fighter.spot || flat(fighter.spot, fighter.last.at) <= STEP_IN_M) continue;
    const first = beats.find(({ beat }) => beat.by === fighter.id || beat.on === fighter.id);
    if (!first) continue;
    const by = first.beat.atS - (first.beat.by === fighter.id ? fightMove(first.beat.move).load : 0) - 0.12;
    const late = travel(fighter, fighter.spot, by);
    if (late) return refuse(first.index, 'atS', `"${fighter.id}" cannot be at the fight by then: ${late}`, true);
  }

  for (const { beat, index } of beats) {
    const attacker = fighters.get(beat.by)!;
    const other = fighters.get(beat.on)!;
    const move = fightMove(beat.move);
    const at = beat.at ?? move.at[0]!;
    const outcome = beat.outcome ?? 'lands';
    const t = beat.atS;
    if (!move.at.includes(at)) return refuse(index, 'at', `a ${move.name} is aimed at the ${move.at.join(' or the ')}`);
    if (outcome === 'ducked' && !canDuck(at)) return refuse(index, 'outcome', `only a blow to the head is ducked; say "dodged" for one to the ${at}`);
    if (t > durationS - (outcome === 'knocks_down' ? FALL_SECONDS : 0) + 1e-9) {
      return refuse(index, 'atS', outcome === 'knocks_down' ? `a fall takes ${FALL_SECONDS} s, and the shot ends at ${durationS} s` : `the shot ends at ${durationS} s`);
    }
    for (const [who, field, ready] of [
      [attacker, 'by', readyAfter(attacker, move)],
      [other, 'on', readyAfter(other, null)],
    ] as const) {
      if (t < ready - 1e-6) {
        const why = who.down
          ? `is on the ground from ${seconds(who.downAt)} s and takes ${RISE_SECONDS} s to get up`
          : who.busyAt < 0
            ? `needs ${seconds(ready)} s to wind up a ${move.name}`
            : `is still busy with the beat at ${who.busyAt} s`;
        return refuse(index, 'atS', `"${who.id}" ${why}: ${field === 'by' ? 'their' : 'the'} ${move.name} ${field === 'by' ? 'can arrive' : 'can come'} at ${seconds(ready)} s at the earliest`);
      }
    }
    attacker.foe = other;
    other.foe = attacker;

    // In a crowd the rest keep out of the way as it moves, and not only when their own turn comes.
    for (const one of fighters.values()) {
      if (!one.crowd || one === attacker || one === other || (one.tail.at(-1)?.t ?? 0) > t - 0.35) continue;
      settle(one, t - 0.3);
    }

    // Both on their feet and near enough for a step to close the rest.
    if (other.down) rise(other, t - 0.05);
    if (attacker.down) rise(attacker, t - move.load - 0.05);
    const winds = t - move.load;
    const away = flat(attacker.last.at, other.last.at);
    if (away > STEP_IN_M + 1) {
      settle(attacker, attacker.last.t);
      const meet = along(other.last.at, toward(other.last.at, attacker.last.at), 1.35);
      const late = travel(attacker, meet, winds - 0.06);
      if (late) return refuse(index, 'atS', `"${attacker.id}" cannot reach "${other.id}" by then: ${late}, before a ${move.name}`, true);
    }

    // The other fighter first: where they are, and how, at the moment the blow arrives. On guard
    // until the blow is on its way: a dodge that starts before the punch gives it away.
    const evades = outcome === 'dodged' || outcome === 'ducked';
    settle(other, t - REACT_S, 0);
    if (!lean && t - REACT_S > other.last.t + 0.12) {
      write(other, keyOf(other, t - REACT_S, other.last.at, toFoe(other), GUARD, SETTLING));
    }
    let from = toward(other.last.at, attacker.last.at);
    if (beat.circle) from = turned(from, beat.circle);
    // Drawn back to where the fight began, a step at a time: a camera was set for there.
    const lost = flat(other.last.at, ground);
    const homes = lost > STRAY_M && t - other.last.t > 0.12 ? Math.min(STRAY_STEP_M, lost - STRAY_M) : 0;
    let stood = homes > 0 ? along(other.last.at, toward(other.last.at, ground), homes) : other.last.at;
    from = pastTheFallen([...fighters.values()].filter((one) => one.down && one !== other && one !== attacker), stood, from);
    const { rig, scale } = other;
    const openStand = (spot: Flat): Stand => standOf(other, spot, facing(spot, along(spot, from, 1)));
    const met: FightShape = outcome === 'blocked' ? (move.side === 'L' && at !== 'legs' ? mirrorShape(BLOCK[at]) : BLOCK[at]) : OPEN[at];
    const pointsAt = (spot: Flat, shape: FightShape): BodyPoints => {
      const stand = openStand(spot);
      return standingPoints(rig, stand, withFeet(other, keyOf(other, t, spot, stand.heading, shape, SETTLING)).joints);
    };
    const targetAt = (spot: Flat, shape: FightShape): V3 => {
      const points = pointsAt(spot, shape);
      return outcome === 'blocked' ? pointBlocked(rig, scale, points, at, move, from) : pointStruck(rig, scale, points, at, move, from);
    };
    const hitShape = shapeFor(move, { ...move.hit, ...(at === 'body' ? move.low : {}) });
    // As the move is written, where that reaches. Between people of different heights the attacker
    // bends or rises to it, and one struck in the head is caught leaning in.
    const metIn = ({ leansIn }: Fit): FightShape =>
      at === 'head' && leansIn > 0 ? { ...met, drop: (met.drop ?? 0) + 0.2 * leansIn, lean: (met.lean ?? 0) + 0.24 * leansIn } : met;
    const reachFrom = (spot: Flat, fit: Fit) =>
      reachFor(attacker, move, { ...hitShape, drop: (hitShape.drop ?? 0) + fit.bend }, spot, from, targetAt(spot, metIn(fit)));
    const fit = FITS.find((one) => reachFrom(stood, one) !== null) ?? FITS[0]!;
    const shapeAtBlow = metIn(fit);
    let reach = reachFrom(stood, fit);
    if (!reach) return refuse(index, 'at', `"${attacker.id}" cannot reach the ${at} of "${other.id}" with a ${move.name}${at === 'head' ? ': aim it at the body, or use another move' : ''}`);
    // Too close for the blow: both give ground, the one being hit most of it.
    const now = flat(attacker.last.at, stood);
    const want = flat(reach.spot, stood);
    if (want > now + 0.05) {
      stood = along(stood, from, -(want - now) * 0.6);
      reach = reachFrom(stood, fit) ?? reach;
    }
    const step = flat(attacker.last.at, reach.spot);
    const time = t - attacker.last.t;
    if (step > LUNGE_MS * time) {
      return refuse(index, 'atS', `"${attacker.id}" is ${step.toFixed(1)} m from where a ${move.name} at "${other.id}" starts: it can arrive at ${seconds(attacker.last.t + step / LUNGE_MS)} s at the earliest`, true);
    }

    // The wind-up, on the way in.
    const coils = move.coil.map((shape) => shapeFor(move, shape));
    const lead = coils.length > 1 ? 0.15 : 0;
    // On guard until just before it: a wind-up that starts seconds early is a slow one.
    settle(attacker, winds - WIND_UP_S, 0);
    if (!lean && winds - WIND_UP_S > attacker.last.t + 0.12) {
      write(attacker, keyOf(attacker, winds - WIND_UP_S, attacker.last.at, toFoe(attacker), GUARD, SETTLING));
    }
    const begun = attacker.last.at;
    coils.forEach((shape, nth) => {
      const share = (nth + 1) / (coils.length + 1);
      const spot = { x: begun.x + (reach!.spot.x - begun.x) * share, z: begun.z + (reach!.spot.z - begun.z) * share };
      const when = coils.length > 1 ? winds + nth * lead : winds;
      write(attacker, keyOf(attacker, when, spot, facing(spot, stood), shape, WINDING));
    });

    // The moment itself.
    const hit: FightHit = { on: other.id, move: beat.move, at, outcome };
    write(attacker, {
      t,
      at: reach.spot,
      heading: reach.heading,
      joints: reach.joints,
      standOn: hitShape.standOn,
      placed: move.part === 'foot' || move.part === 'knee' ? [move.side] : [],
      ...STRIKING,
      hit,
    });
    const face = facing(stood, along(stood, from, 1));
    if (evades) {
      const chosen = DODGE[dodgeOf(outcome, move, at)];
      const shape = move.side === 'L' ? mirrorShape(chosen) : chosen;
      const sideways = turned(from, (move.side === 'L' ? -1 : 1) * (Math.PI / 2));
      // A kick comes up through where a head ducks to: farther back from one.
      const back = chosen.back + (outcome === 'ducked' && move.part === 'foot' ? 0.24 : 0);
      const spot = along(along(stood, from, -back * rig.s * scale), sideways, -chosen.aside * rig.s * scale);
      write(other, keyOf(other, t, spot, face, shape, { easeIn: 0.4, easeOut: 0.2 }));
      other.tail = aftermath(other, t, move, at, outcome, from, spot);
    } else {
      write(other, keyOf(other, t, stood, face, shapeAtBlow, { easeIn: 0.3, easeOut: 0 }));
      other.tail = aftermath(other, t, move, at, outcome, from, stood);
    }

    // And back: a kick through its wind-up, everything into a guard at a fighting distance.
    const homeward = along(reach.spot, from, Math.max(0, 0.95 * Math.max(0.8, attacker.rig.s * attacker.scale) - flat(reach.spot, stood)));
    const back = move.after ? [keyOf(attacker, t + 0.15, reach.spot, facing(reach.spot, stood), shapeFor(move, move.after), { easeIn: 0.3, easeOut: 0.1 })] : [];
    attacker.tail = [...back, keyOf(attacker, t + (move.after ? 0.36 : 0.24), homeward, facing(reach.spot, stood), GUARD, SETTLING)];

    attacker.busyAt = t;
    attacker.reeling = false;
    other.busyAt = t;
    other.reeling = outcome === 'staggers';
    if (outcome === 'knocks_down') {
      other.down = true;
      other.downAt = t + FALL_SECONDS;
    }
  }

  // To the end of the shot.
  const marks = new Map<string, FightMark[]>();
  for (const fighter of fighters.values()) {
    settle(fighter, durationS + 0.05);
    marks.set(fighter.id, fighter.marks.filter((mark) => mark.time <= durationS + 1e-6));
  }
  return { ok: true, marks };
}
