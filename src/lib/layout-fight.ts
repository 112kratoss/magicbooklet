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

import { assetSpec } from '@/vendor/blockout/engine/assets';
import { GAITS } from '@/vendor/blockout/engine/gaits';
import type { ActorMark, V3 } from '@/vendor/blockout/engine/types';

import {
  BLOCK,
  DEFAULT_HANDS,
  DODGE,
  FALL,
  FALL_SECONDS,
  FIGHT_MOVES,
  GUARD,
  MEETS_S,
  OPEN,
  REELING,
  RISE,
  RISE_SECONDS,
  STANCE,
  STANDING_FOOT,
  STRUCK,
  canDuck,
  comesOut,
  fightMove,
  mirrorShape,
  recovers,
  takes,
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

/** A move and where it is aimed. */
export interface Blow {
  move: FightMoveId;
  at: FightRegion;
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
  | {
      ok: true;
      marks: Map<string, FightMark[]>;
      /** How many beats were played. */
      played: number;
      /** How much of the footwork was given up for the marks to fit: a place in `FOOTWORK`. */
      spared: number;
    }
  | {
      ok: false;
      beat: number;
      field: 'atS' | 'by' | 'on' | 'move' | 'at' | 'outcome';
      message: string;
      /** For a beat that comes too early: a time to try, which nothing sooner than can do. */
      earliest?: number;
      /** For a blow that does not reach: what does, the likest first. Not worked out for a lenient plan. */
      instead?: Blow[];
    };

/*
 * Distances and speeds below are for people at scale 1. A pair's are multiplied by the larger scale
 * of the two (`span`), and speeds by `fightPace`.
 */

/** The nearest two fighters stand, metres: closer and their chests meet. */
const NEAREST_M = 0.52;
const CLINCH_M = 0.42;
const FARTHEST_M = 2.6;
/** How far a fight strays from where it began before its steps lead back, and how long such a step is. */
const STRAY_M = 0.75;
const STRAY_STEP_M = 0.16;
const STRAY_MS = 0.4;
/** How long one who waits takes to get out of the way. */
const MAKES_ROOM_S = 0.6;
/** The quickest anybody steps while they wait. */
const STRAY_PACE_MS = 1.8;
/** Two on guard come no nearer than this on their way back to it. */
const APART_M = 1.1;
/** How far off those wait who are not in it at the moment. */
const CROWD_M = 1.8;
/** And how far from each other. */
const WAITING_M = 0.9;
/** For a man, metres a second; for anyone else, times how quick they are (`swiftness`). The most of a lunge, a step in that is not hurried, and getting to a fight on foot. */
const LUNGE_MS = 4.6;
const STEP_MS = 2.6;
const RUN_MS = 6.75;
const WALK_MS = 1.5;
const TROT_MS = 2.8;
/** How long a fighter stays on the move after their last beat: then they hold their guard, for whatever comes next. */
const GUARDS_ON_S = 1;
/** Two who stand on levels farther apart than this do not reach each other: the higher comes down to fight. */
export const STEP_DOWN_M = 0.3;
/** The quiet between moves that footwork fills. */
const IDLE_S = 0.42;
/** How long a fighter takes from its guard into the wind-up of a move. */
const WIND_UP_S = 0.16;
/** Two poses nearer than this in time are one too many. */
const PAUSE_S = 0.12;
/** How long before a blow the one it is meant for starts to meet it. */
const REACT_S = 0.17;
/** Farther than this from where the blow starts, a fighter walks or runs there first, to this far from the other. */
const STEP_IN_M = 1.5;
const MEET_M = 1.35;

const round3 = (value: number): number => Math.round(value * 1000) / 1000;
const seconds = (value: number): string => `${Math.ceil(value * 100 - 1e-6) / 100}`;

/**
 * How much quicker than at scale 1 somebody of this scale gets about in a fight. A giant's step
 * covers more ground, and takes longer over it; the smaller than life keep the pace of a person.
 */
export const fightPace = (scale: number): number => Math.max(1, Math.min(scale, 2 * Math.max(1, scale / 4)));

/** Taller than the other by more than this, and there is no fighting them. */
const UNEQUAL = 3;

type Flat = { x: number; z: number };
const flat = (a: Flat, b: Flat): number => Math.hypot(a.x - b.x, a.z - b.z);
const facing = (from: Flat, to: Flat): number => Math.atan2(-(to.x - from.x), -(to.z - from.z));
/** The way from one place to another. Between two on one spot there is none, so they are given one. */
const toward = (from: Flat, to: Flat): Flat => {
  const far = flat(from, to);
  if (far < 1e-6) return { x: 1, z: 0 };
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
  /** How high they stand now, and how high they fight. */
  y: number;
  level: number;
  /** When their footwork ends. */
  ends: number;
  /** What this fighter does after its last beat, for as long as nothing else comes. */
  tail: Key[];
  foe: Fighter | null;
  down: boolean;
  /** When the fall is over, for one who fell. */
  downAt: number;
  /** When this fighter's last beat was, and how long they take to come out of it. */
  busyAt: number;
  recovers: number;
  idles: number;
  /** More than two are fighting. */
  crowd: boolean;
  others: Fighter[];
  /** Where the fight this one is in began, and how far from there this one waits at most. */
  ground: Flat;
  strays: number;
  /** Seconds between two steps of footwork. */
  idleS: number;
}

/** Somebody as they are before anything has happened to them. */
function asFighter(one: FighterInput): Fighter {
  const at = { x: one.position.x, z: one.position.z };
  return {
    ...one,
    rig: mannequinRig(one.assetId),
    marks: [],
    last: { t: 0, at, heading: one.heading, feet: { L: v3(0, 99, 0), R: v3(0, 99, 0) } },
    y: one.position.y,
    level: one.position.y,
    ends: 0,
    tail: [],
    foe: null,
    ...freshClock(),
    idles: 0,
    crowd: false,
    others: [],
    ground: at,
    strays: STRAY_M * one.scale,
    idleS: IDLE_S,
  };
}

const span = (a: FighterInput, b: FighterInput): number => Math.max(a.scale, b.scale);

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
  y: fighter.y,
  z: at.z,
  heading,
  scale: fighter.scale,
});

/** As near to the other as a fight starts from, and no farther from where they stand than that takes. */
const besideFoe = (fighter: Fighter, foe: Fighter): Flat =>
  along(foe.last.at, toward(foe.last.at, fighter.last.at), Math.min(flat(foe.last.at, fighter.last.at), MEET_M * span(fighter, foe)));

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
    const planted = before.y - stand.y < 0.02 * fighter.scale && lengthOf(sub(before, ideal)) < PLANTED_M * rig.s * fighter.scale;
    const place = planted ? { ...before, y: stand.y } : ideal;
    joints = withFootAt(rig, joints, side, toBody(stand, place));
    // A leg that does not reach the old spot takes the new one.
    if (planted && lengthOf(sub(toScene(stand, bodyPoints(rig, joints).foot[side]), place)) > 0.02 * fighter.scale) {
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
    position: { x: round3(key.at.x), y: fighter.y, z: round3(key.at.z) },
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
  const at = along(along(home, line, way * 0.05 * fighter.scale), turned(line, Math.PI / 2), (n % 4 < 2 ? 1 : -1) * 0.06 * fighter.scale);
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

/** Where to stand next, from `home`: nearer where the fight began for one driven off from it, and out of the others' way for one of a crowd. */
function waitsAt(fighter: Fighter, home: Flat): Flat {
  const { foe, crowd } = fighter;
  let spot = home;
  // Nobody is driven off for good: a camera was set for where the fight began.
  const lost = flat(home, fighter.ground) - fighter.strays;
  if (lost > 0 && fighter.busyAt >= 0 && foe) {
    const back = along(home, toward(home, fighter.ground), Math.min(lost, (crowd ? 2 : 1) * STRAY_STEP_M * fighter.scale));
    if (flat(back, foe.last.at) > APART_M * span(fighter, foe) || flat(back, foe.last.at) > flat(home, foe.last.at)) spot = back;
  }
  if (!crowd || foe?.foe === fighter) return spot;
  // One who is waiting for a turn gives room to whoever they wait for, and to the others who wait.
  for (const other of fighter.others) {
    const short = (other === foe || other.foe?.foe === other ? CROWD_M : WAITING_M) * fighter.rig.s * span(fighter, other) - flat(spot, other.last.at);
    if (short > 0.05 * fighter.scale) spot = along(spot, toward(other.last.at, spot), Math.min(short, 0.5 * fighter.scale));
  }
  return spot;
}

/** As far of the way as they are quick enough for. */
const stepsTo = (fighter: Fighter, from: Flat, to: Flat, inS: number): Flat => {
  const far = flat(from, to);
  const most = STRAY_PACE_MS * swiftness(fighter) * inS;
  return far <= most ? to : along(from, toward(from, to), most);
};

/** Play out what follows the last beat, and stay moving, up to the moment the next thing starts. */
function settle(fighter: Fighter, until: number, room = 0.05, every = fighter.idleS): void {
  while (fighter.tail.length > 0 && fighter.tail[0]!.t <= until - room) write(fighter, fighter.tail.shift()!);
  fighter.tail = [];
  if (fighter.down) return;
  let home = fighter.last.at;
  while (Math.min(until, fighter.ends) - fighter.last.t > every * 1.45) {
    home = stepsTo(fighter, home, waitsAt(fighter, home), every);
    idle(fighter, fighter.last.t + every, home);
  }
}

function riseStep(fighter: Fighter, step: (typeof RISE)[number], starts: number, at: Flat): void {
  const t = starts + step.after;
  if (step.shape) return write(fighter, keyOf(fighter, t, at, toFoe(fighter), step.shape, SETTLING));
  const joints = { ...step.joints, bodyPitch: step.pitch, bodyLift: step.lift * fighter.rig.s };
  write(fighter, { t, at, heading: fighter.last.heading, joints, placed: ['L', 'R'], easeIn: 0.3, easeOut: 0.3 });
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
  for (const step of RISE) riseStep(fighter, step, starts, at);
  write(fighter, keyOf(fighter, t, at, toFoe(fighter), GUARD, SETTLING));
  fighter.down = false;
}

/** Somebody tipped farther than this is on the ground, or as good as. */
export const LYING_PITCH = 0.5;
/** How far they go in one leg of a fall, metres at scale 1, and no farther: more is a body that slides. */
export const LYING_TRAVEL_M = 1;
/** Told to be on their feet this near to where they lie, they get up where they fell: the place was rounded, not another. Metres at scale 1. */
const WHERE_THEY_FELL_M = 0.15;
/** The most a pose of the motion library holds a body above the floor, metres. */
const LIES_ABOVE_M = 0.6;
export const liesAt = (mark: Pick<ActorMark, 'joints'>): boolean => Math.abs(mark.joints?.bodyPitch ?? 0) > LYING_PITCH;

/**
 * Where a fight's getting-up that begins at `at` has them on their feet, when a mark of somebody's
 * has them so before it: they would tip slowly over to it with no blow. `at` where it is no such
 * thing. A fall tips farther from mark to mark, and what gets them up only less. In order of time.
 */
export function idleRiseEnds(before: ActorMark | undefined, marks: readonly ActorMark[], at: number): number {
  const tilt = (mark: ActorMark) => Math.abs(mark.joints?.bodyPitch ?? 0);
  const first = marks[at]!;
  if (!before || before.keepFacing || before.joints || before.gait === 'lie' || before.gait === 'fall' || !first.keepFacing || !liesAt(first)) return at;
  let up = at;
  while (marks[up]?.keepFacing && tilt(marks[up]!) > 0.05 && (up === at || tilt(marks[up]!) <= tilt(marks[up - 1]!) + 1e-6)) up++;
  return marks[up]?.keepFacing && tilt(marks[up]!) <= 0.05 ? up : at;
}

/**
 * The marks that get somebody from the ground to their feet before a mark that has them standing:
 * as late as leaves them time to go there, however they go, or at once where there is little. None
 * where there is no time to get up at all.
 */
export function getsUp(who: Pick<FighterInput, 'id' | 'assetId' | 'scale'>, lying: ActorMark, next: ActorMark): Omit<ActorMark, 'id'>[] {
  const down = lying.time + lying.hold;
  const spec = GAITS[next.gait];
  const way = [lying.position, ...(next.via ?? []), next.position];
  const far = way.slice(1).reduce((sum, to, nth) => sum + lengthOf(sub(to, way[nth]!)), 0);
  const pace = (spec.travels ? spec.maxSpeed * 0.75 : WALK_MS) * assetSpec(who.assetId).speedScale * fightPace(who.scale);
  // A way too short to take that long is a step, and there is a moment for one however quick they are.
  const starts = Math.max(down, next.time - Math.max(far / pace, 0.3) - RISE_SECONDS);
  const left = next.time - starts - RISE_SECONDS;
  if (left < (far > 0.05 ? 0.3 : 0) - 1e-6) return [];
  const heading = lying.arriveHeading ?? 0;
  const at = { x: lying.position.x, z: lying.position.z };
  // A motion holds somebody a little above the floor they lie on: they stand up on the floor itself.
  const floor = Math.abs(next.position.y - lying.position.y) < LIES_ABOVE_M * who.scale ? next.position.y : lying.position.y;
  const fighter = asFighter({ ...who, position: { ...lying.position, y: floor }, heading });
  const stays = starts > down + 0.05 ? [{ ...lying, time: round3(starts), hold: 0, hit: undefined }] : [];
  // One who lies on their face pushes up into the crouch: sitting up is for one on their back.
  const face = (lying.joints?.bodyPitch ?? 0) < 0;
  for (const step of face ? RISE.filter((one) => one.shape) : RISE) riseStep(fighter, step, starts, at);
  // They come up at the very place they are to stand at, facing as they did: a way of a centimetre has a direction too, and would turn them to it.
  if (!next.via?.length && Math.hypot(next.position.x - at.x, next.position.z - at.z) <= WHERE_THEY_FELL_M * who.scale) fighter.marks.at(-1)!.position = { ...next.position, y: floor };
  const { joints: _guard, ...up } = fighter.marks.at(-1)!;
  // On their feet with their hands down: whatever comes next is not part of the fight.
  const stands = left > 0.05 ? [{ ...up, time: round3(starts + RISE_SECONDS) }] : [];
  return [...stays, ...fighter.marks, ...stands].map(({ hit: _hit, id: _id, ...mark }: FightMark & { id?: string }) => mark);
}

/* --------------------------------------------- the blow --------------------------------------------- */

/** The point on a body a blow of this move is aimed at, and ends at where it lands: a blocked one ends at the block, up to a quarter of a metre short of it, and `strikingEnd` is where the limb is in any case. `from` is the way to the attacker, `hand` which side of the attacker strikes. */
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

/** A blow that ends nearer than this to where it was aimed has reached, metres on somebody of scale 1. */
export const BLOW_REACHES_M = 0.15;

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

/** The nearest this fighter stands to the other to do this move, metres: a small one no nearer to a large one than the large one's own width. */
const nearestFor = (attacker: Fighter, other: Fighter, move: FightMove): number =>
  (move.close ? CLINCH_M : NEAREST_M) * Math.max(0.8 * Math.min(1, span(attacker, other) / 0.9), attacker.rig.s * attacker.scale);

/** Where the attacker stands and how, so that the blow ends at `target`: null where no distance does it. */
function reachFor(attacker: Fighter, move: FightMove, shape: FightShape, nearest: number, other: Flat, from: Flat, target: V3) {
  const { rig, scale } = attacker;
  const joints = pose(rig, shape);
  const length = limbLength(rig, move) * scale;
  const root = limbRoot(bodyPoints(rig, joints), move);
  const at = (far: number) => {
    const spot = along(other, from, far);
    const stand = standOf(attacker, spot, facing(spot, other) + (shape.turn ?? 0));
    return { spot, stand, gap: lengthOf(sub(target, toScene(stand, root))) };
  };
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

interface Aim {
  attacker: Fighter;
  other: Fighter;
  move: FightMove;
  at: FightRegion;
  outcome: FightOutcome;
  t: number;
  /** Where the other stands as it comes, and the way from there to the attacker. */
  stood: Flat;
  from: Flat;
}

/**
 * How a blow reaches: as the move is written, where that does. Between people of different heights
 * the attacker bends or rises to it, and one struck in the head is caught leaning in. Null where
 * nothing does it.
 */
function aimAt({ attacker, other, move, at, outcome, t, stood, from }: Aim) {
  const { rig, scale } = other;
  const met: FightShape = outcome === 'blocked' ? (move.side === 'L' && at !== 'legs' ? mirrorShape(BLOCK[at]) : BLOCK[at]) : OPEN[at];
  const struck = shapeFor(move, { ...move.hit, ...(at === 'body' ? move.low : {}) });
  const nearest = nearestFor(attacker, other, move);
  for (const { bend, leansIn } of FITS) {
    const shape: FightShape = at === 'head' && leansIn > 0 ? { ...met, drop: (met.drop ?? 0) + 0.2 * leansIn, lean: (met.lean ?? 0) + 0.24 * leansIn } : met;
    const reachFrom = (spot: Flat) => {
      const stand = standOf(other, spot, facing(spot, along(spot, from, 1)));
      const points = standingPoints(rig, stand, withFeet(other, keyOf(other, t, spot, stand.heading, shape, SETTLING)).joints);
      const target = (outcome === 'blocked' ? pointBlocked : pointStruck)(rig, scale, points, at, move, from);
      return reachFor(attacker, move, { ...struck, drop: (struck.drop ?? 0) + bend }, nearest, spot, from, target);
    };
    const reach = reachFrom(stood);
    if (reach) return { reach, reachFrom, shape, standOn: struck.standOn };
  }
  return null;
}

/** Whether a blow reaches between two on guard in front of each other. */
export function blowReaches(by: Omit<FighterInput, 'id'>, on: Omit<FighterInput, 'id'>, blow: Blow, outcome: FightOutcome): boolean {
  if (tooUnequal({ ...by, id: '' }, { ...on, id: '' })) return false;
  const stood = { x: 0, z: 0 };
  const from = { x: 0, z: -1 };
  const attacker = asFighter({ ...by, id: '', position: v3(0, by.position.y, -1.2 * Math.max(by.scale, on.scale)), heading: Math.PI });
  const other = asFighter({ ...on, id: '', position: v3(0, on.position.y, 0), heading: 0 });
  write(other, keyOf(other, 0, stood, 0, GUARD, SETTLING));
  return aimAt({ attacker, other, move: fightMove(blow.move), at: blow.at, outcome, t: 1, stood, from }) !== null;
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
    const stays = keyOf(other, t + 0.07, stood, face, move.side === 'L' ? mirrorShape(chosen) : chosen, SETTLING);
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
function pastTheFallen(fallen: readonly Fighter[], stood: Flat, from: Flat, scale: number): Flat {
  const clear = (way: Flat): boolean => {
    const spot = along(stood, way, 0.95 * scale);
    return fallen.every((one) => {
      const back = { x: Math.sin(one.last.heading), z: Math.cos(one.last.heading) };
      return [0, 0.6, 1.2, 1.7].every((far) => flat(along(one.last.at, back, far * one.rig.s * one.scale), spot) > 0.5 * scale);
    });
  };
  if (fallen.length === 0) return from;
  return [0, 0.4, -0.4, 0.8, -0.8, 1.2, -1.2].map((angle) => turned(from, angle)).find(clear) ?? from;
}

/** What of a fighter says when their next beat can be. */
export type FightClock = Pick<Fighter, 'busyAt' | 'recovers' | 'down' | 'downAt'>;
export const freshClock = (): FightClock => ({ busyAt: -1, recovers: 0, down: false, downAt: 0 });

/** The first moment a move of this fighter's can arrive, or with none another's can come at them. */
export function readyAfter(fighter: FightClock, move: FightMove | null): number {
  if (fighter.busyAt < 0) return move ? takes(move) + 0.1 : 0;
  if (fighter.down) return fighter.downAt + RISE_SECONDS + (move ? takes(move) + 0.05 : 0.05);
  return fighter.busyAt + fighter.recovers + (move ? takes(move) : MEETS_S);
}

/** Marks a beat on the clocks of the two it is between. */
export function spend(by: FightClock, on: FightClock, move: FightMove, at: FightRegion, outcome: FightOutcome, t: number): void {
  Object.assign(by, { busyAt: t, recovers: recovers(move), down: false });
  Object.assign(on, { busyAt: t, recovers: comesOut(outcome, at), down: outcome === 'knocks_down', downAt: t + FALL_SECONDS });
}

/** How quick a person is beside a man: what the shot report judges their pace by, and their size. */
const swiftness = (fighter: Fighter): number => assetSpec(fighter.assetId).speedScale * fightPace(fighter.scale);

/** Get to a place on foot, there by `by`: null, or where there is no time to, how far it is and when they could be there. */
function travel(fighter: Fighter, to: Flat, by: number): { far: number; soonest: number } | null {
  const far = Math.hypot(flat(fighter.last.at, to), fighter.y - fighter.level);
  const swift = swiftness(fighter);
  const soonest = fighter.last.t + far / (RUN_MS * swift);
  if (soonest > by + 1e-6) return { far, soonest };
  const pace = Math.min(RUN_MS * swift, Math.max(WALK_MS * swift, Math.min(TROT_MS * swift, far / Math.max(0.1, by - fighter.last.t - 0.2)), far / (by - fighter.last.t)));
  const leaves = by - far / pace;
  if (leaves > fighter.last.t + 0.1) settle(fighter, leaves);
  if (leaves > fighter.last.t + 0.1) write(fighter, keyOf(fighter, leaves, fighter.last.at, toFoe(fighter), GUARD, SETTLING));
  const heading = fighter.foe ? facing(to, fighter.foe.last.at) : facing(fighter.last.at, to);
  fighter.marks.push({
    time: round3(by),
    hold: 0,
    easeIn: 0.15,
    easeOut: 0.15,
    position: { x: round3(to.x), y: fighter.level, z: round3(to.z) },
    gait: (['walk', 'jog'] as const).find((gait) => pace <= GAITS[gait].maxSpeed * swift) ?? 'run',
    arriveHeading: round3(heading),
  });
  fighter.y = fighter.level;
  const stand = standOf(fighter, to, heading);
  fighter.last = { t: by, at: to, heading, feet: { L: toScene(stand, times(v3(...STANCE.L), fighter.rig.s)), R: toScene(stand, times(v3(...STANCE.R), fighter.rig.s)) } };
  fighter.tail = [];
  return null;
}

interface FightInput {
  fighters: readonly FighterInput[];
  beats: readonly FightBeat[];
  durationS: number;
  /** The length of the shortest shot that films these marks: a fight that is over by then ends its footwork there too. */
  filmedS?: number;
  /** Leaves out a beat that cannot be played, in place of refusing the fight: for one nobody wrote by hand. */
  lenient?: boolean;
}

/**
 * The fighters' marks for these beats, or the first beat that cannot be played and why.
 *
 * A track holds only so many marks. A long fight that would have more is given less of the
 * footwork between its moves, which is what a mark can be spared on: its beats are all kept.
 * `spared`: what a fight like this one had to give up, so that nothing fuller is worked out again.
 */
export function planFight(input: FightInput, mostMarks = Infinity, spared = 0): FightPlan {
  for (let nth = spared; ; nth++) {
    const plan = planWith(input, ...FOOTWORK[nth]!);
    if (!plan.ok) return plan;
    if (nth === FOOTWORK.length - 1 || most(plan.marks) <= mostMarks) return { ...plan, spared: nth };
  }
}

/** How much of what goes on between the blows is written: `bare` keeps the moves themselves and each return to the guard. */
type Detail = 'full' | 'lean' | 'bare';
const BARE = [Infinity, 'bare'] as const;
/** Seconds between two steps of footwork and how much else is written, from the most to the least. */
const FOOTWORK: readonly (readonly [idleS: number, detail: Detail])[] = [[IDLE_S, 'full'], [IDLE_S * 1.6, 'lean'], [IDLE_S * 4, 'lean'], BARE];
const most = (marks: ReadonlyMap<string, readonly FightMark[]>): number => Math.max(...[...marks.values()].map((track) => track.length));

export type DirectedFight = { ok: true; marks: Map<string, FightMark[]> } | { ok: false; faults: { path: string; message: string }[] };

/** Times tried for beats that come too early, before the rest is left for another answer. */
const MOST_TRIES = 60;
const upToHundredth = (value: number): number => Math.ceil(value * 100 - 1e-6) / 100;

/**
 * A fight somebody else wrote: its marks, or everything that keeps it from being played.
 *
 * Whoever stands higher than the rest comes down to them first. Coming down never costs a fight its
 * beats: one who has no time for it before theirs is down there from the start, and where the fight
 * still cannot be played as sent, all of them are. What is refused then is refused on level ground.
 */
export function directFight(input: FightInput, mostMarks: number): DirectedFight {
  const walked = directOn(input, mostMarks);
  if (walked.ok) return walked;
  const level = new Map(groupsOf(input.fighters, input.beats).flatMap((group) => fightLevels(group.map((one) => one.position.y)).map((y, nth) => [group[nth]!.id, y] as const)));
  if (input.fighters.every((one) => level.get(one.id) === one.position.y)) return walked;
  return directOn({ ...input, fighters: input.fighters.map((one) => ({ ...one, position: { ...one.position, y: level.get(one.id)! } })) }, mostMarks);
}

/**
 * That fight with everyone where they stand. Of beats that come too early each one is told, with a
 * time; sent again with all of those times, the fight plays, because that is what was tried here.
 */
function directOn(input: FightInput, mostMarks: number): DirectedFight {
  const { beats, durationS } = input;
  const people = new Map(input.fighters.map((one) => [one.id, one]));
  // As they are tried: a beat with something wrong with it as it would be put right, so that what
  // is told of the others goes with that.
  const tries = beats.map((beat) => ({ ...beat }));
  const out = new Set<number>();
  const wrong = beats.map((beat, index): { path: string; message: string }[] => {
    const unequal = tooUnequal(people.get(beat.by)!, people.get(beat.on)!);
    if (unequal) out.add(index);
    const faults: { path: string; message: string }[] = unequal ? [{ path: `beats.${index}.on`, message: unequal.message }] : [];
    for (let fault = faultOf(tries[index]!); fault; fault = faultOf(tries[index]!)) {
      faults.push({ path: `beats.${index}.${fault.field}`, message: fault.message });
      if (fault.field === 'at') delete tries[index]!.at;
      else tries[index]!.outcome = 'dodged';
    }
    return faults;
  });
  const order = beats.map((beat, index) => ({ beat, index })).sort((a, b) => a.beat.atS - b.beat.atS || a.index - b.index);
  const bodyOf = (id: string): string => `${people.get(id)!.assetId} ${people.get(id)!.scale} ${people.get(id)!.position.y}`;
  const alike = ({ by, on, move, at, outcome }: FightBeat): string => [bodyOf(by), bodyOf(on), move, at ?? fightMove(move).at[0], outcome === 'blocked', outcome === 'ducked'].join('|');

  const times = beats.map((beat) => beat.atS);
  const why = new Map<number, string>();
  const late = new Set<number>();
  let tried = true;
  for (let nth = 0; ; nth++) {
    // The clocks alone say most of it: each fighter's time to come out of one beat and into the next.
    const clocks = new Map(input.fighters.map((one) => [one.id, freshClock()]));
    for (const { index } of order) {
      if (out.has(index)) continue;
      const beat = tries[index]!;
      const [by, on, move] = [clocks.get(beat.by)!, clocks.get(beat.on)!, fightMove(beat.move)];
      const soon = tooSoon(beat, by, on, times[index]!);
      if (soon) {
        times[index] = upToHundredth(soon.earliest);
        why.set(index, soon.message);
      }
      if (times[index]! > lastMoment(beat, durationS) + 1e-9) {
        out.add(index);
        late.add(index);
        continue;
      }
      spend(by, on, move, beat.at ?? move.at[0]!, beat.outcome ?? 'lands', times[index]!);
    }
    const kept = tries.flatMap((beat, index) => (out.has(index) ? [] : [{ index, beat: { ...beat, atS: times[index]! } }]));
    const plan = planFight({ ...input, beats: kept.map(({ beat }) => beat) }, mostMarks);
    if (plan.ok) {
      if (why.size > 0 || out.size > 0 || wrong.some((faults) => faults.length > 0)) break;
      return most(plan.marks) <= mostMarks ? plan : { ok: false, faults: [tooLong(input, plan.marks, mostMarks)] };
    }
    const { index } = kept[plan.beat]!;
    if (nth >= MOST_TRIES) {
      tried = false;
      break;
    }
    if (plan.earliest !== undefined) {
      // How far they have to come says the rest.
      times[index] = Math.max(upToHundredth(times[index]! + 0.01), upToHundredth(plan.earliest));
      why.set(index, plan.message);
      continue;
    }
    // Out of reach: this one and those like it are tried as they are told to be, or left out.
    const [first] = plan.instead ?? [];
    const like = alike(tries[index]!);
    tries.forEach((beat, other) => {
      if (out.has(other) || alike(beat) !== like) return;
      // One word for a field, and the last: what is told here is where to aim it instead.
      const path = `beats.${other}.${plan.field}`;
      wrong[other] = [...wrong[other]!.filter((fault) => fault.path !== path), { path, message: outOfReach(beat, plan.instead ?? []) }];
      if (first) Object.assign(beat, first);
      else out.add(other);
    });
  }
  const faults = order.flatMap(({ index }) => {
    const early = why.get(index);
    const ends = endsAt(tries[index]!, durationS);
    if (!early) return late.has(index) ? [...wrong[index]!, { path: `beats.${index}.atS`, message: ends }] : wrong[index]!;
    return [...wrong[index]!, { path: `beats.${index}.atS`, message: `${early}: it can arrive at ${times[index]!} s at the earliest${late.has(index) ? `, and ${ends}; leave it out or lengthen the shot` : ''}` }];
  });
  const changes = new Set(faults.map((fault) => fault.path.split('.')[1])).size;
  if (!tried) faults[0]!.message += ' (there is more to change than could be worked out at once: another of these beats may be refused again)';
  else if (changes > 1 && why.size > 0) faults[0]!.message += ` (${changes} beats to change: the times given go together)`;
  return { ok: false, faults };
}

/** A fight with more in it than its tracks hold, and how much of it they do hold. */
function tooLong(input: FightInput, marks: ReadonlyMap<string, readonly FightMark[]>, mostMarks: number): { path: string; message: string } {
  const beats = [...input.beats].sort((a, b) => a.atS - b.atS);
  let [fits, over] = [1, beats.length];
  while (over - fits > 1) {
    const middle = Math.floor((fits + over) / 2);
    const plan = planWith({ ...input, beats: beats.slice(0, middle) }, ...BARE);
    if (plan.ok && most(plan.marks) <= mostMarks) fits = middle;
    else over = middle;
  }
  const [busiest] = [...marks].sort((a, b) => b[1].length - a[1].length)[0]!;
  return { path: 'beats', message: `too many moves for "${busiest}": the first ${fits} of these ${beats.length} beats fit in one shot; send at most ${fits}, or split the fight over two scenes` };
}

/** How many blows that would reach are named for one that does not. */
const NAMED = 3;

/** Blows that reach where this one does not, the likest first: aimed elsewhere, or another move, and none that takes longer where there are others. */
function likeIt(id: FightMoveId, at: FightRegion, outcome: FightOutcome, reaches: (blow: Blow) => boolean): Blow[] {
  const own = fightMove(id);
  const others = (Object.keys(FIGHT_MOVES) as FightMoveId[]).filter((other) => other !== id);
  const rank = (blow: Blow): number => (blow.move === id ? 0 : 1) + (blow.at === at ? 0 : 0.5) + (fightMove(blow.move).part === own.part ? 0 : 2);
  const all = [id, ...others]
    .flatMap((move) => fightMove(move).at.map((place): Blow => ({ move, at: place })))
    .filter((blow) => !(blow.move === id && blow.at === at) && (outcome !== 'ducked' || canDuck(blow.at)))
    .sort((a, b) => rank(a) - rank(b));
  const quick = ({ move }: Blow): boolean => takes(fightMove(move)) <= takes(own) && recovers(fightMove(move)) <= recovers(own);
  const found: Blow[] = [];
  for (const blow of [...all.filter(quick), ...all.filter((one) => !quick(one))]) {
    if (found.length === NAMED || (found.length > 0 && !quick(blow))) break;
    if (!found.some((one) => one.move === blow.move) && reaches(blow)) found.push(blow);
  }
  return found;
}

const an = (name: string): string => `${/^[aeiou]/u.test(name) ? 'an' : 'a'} ${name}`;

/** What to tell of a blow that does not reach: something that does. */
function outOfReach(beat: FightBeat, instead: readonly Blow[]): string {
  const move = fightMove(beat.move);
  const elsewhere = instead.filter((blow) => blow.move === beat.move).map((blow) => `aim it at the ${blow.at}`);
  const others = instead.filter((blow) => blow.move !== beat.move);
  const moves = [...new Set(others.map((blow) => blow.at))].map((at) => `use ${others.filter((blow) => blow.at === at).map((blow) => an(fightMove(blow.move).name)).join(' or ')} to the ${at}`);
  const says = [...elsewhere, ...moves];
  const advice = says.length > 0 ? `: ${says.join(', or ')}` : ', nor with any other move: leave it out';
  return `"${beat.by}" cannot reach the ${beat.at ?? move.at[0]!} of "${beat.on}" with ${an(move.name)}${advice}`;
}

/** What is wrong with a beat whatever comes before it. */
function faultOf(beat: FightBeat): { field: 'at' | 'outcome'; message: string } | null {
  const move = fightMove(beat.move);
  const at = beat.at ?? move.at[0]!;
  if (!move.at.includes(at)) return { field: 'at', message: `${an(move.name)} is aimed at the ${move.at.join(' or the ')}` };
  if (beat.outcome === 'ducked' && !canDuck(at)) return { field: 'outcome', message: `only a blow to the head is ducked; say "dodged" for one to the ${at}` };
  return null;
}

const heightOf = (one: FighterInput): number => assetSpec(one.assetId).height * one.scale;

/** Two of so different a size that nothing one of them does is a fight with the other. */
export function tooUnequal(by: FighterInput, on: FighterInput): { field: 'on'; message: string } | null {
  const [small, tall] = [by, on].sort((a, b) => heightOf(a) - heightOf(b)) as [FighterInput, FighterInput];
  if (heightOf(tall) <= UNEQUAL * heightOf(small)) return null;
  return { field: 'on', message: `"${tall.id}" (${metres(heightOf(tall))} m tall) and "${small.id}" (${metres(heightOf(small))} m) are too unequal to fight: one is at most ${UNEQUAL} times the other's height` };
}
const metres = (value: number): string => `${Math.round(value * 10) / 10}`;

/** How high each of a fight stands in it: all on the lowest one's level, but for a step up or down. */
export function fightLevels(heights: readonly number[]): number[] {
  const lowest = Math.min(...heights);
  return heights.map((y) => (y - lowest > STEP_DOWN_M ? lowest : y));
}

/** Somebody a fight has lower than they were placed, and whether they are down there from the start of the shot. */
export interface BroughtDown {
  id: string;
  fromY: number;
  toY: number;
  fromStart: boolean;
}

/** Whom a fight brings down to the others' level, read from its marks: a fight nobody asked to leave the roof says that it did. */
export function broughtDown(people: readonly { id: string; y: number }[], tracks: ReadonlyMap<string, readonly FightMark[]>): BroughtDown[] {
  const first = new Map<string, number>();
  for (const [by, marks] of tracks) {
    for (const { hit, time } of marks) if (hit) for (const id of [by, hit.on]) first.set(id, Math.min(first.get(id) ?? Infinity, time));
  }
  return people.flatMap(({ id, y }): BroughtDown[] => {
    const marks = tracks.get(id) ?? [];
    const there = marks.findLast((mark) => mark.time <= (first.get(id) ?? -1) + 1e-6);
    if (!there || y - there.position.y <= STEP_DOWN_M) return [];
    return [{ id, fromY: y, toY: there.position.y, fromStart: y - marks[0]!.position.y > STEP_DOWN_M }];
  });
}

/** That, in words: empty where everyone fights where they stand. */
export function broughtDownInWords(down: readonly BroughtDown[]): string {
  if (down.length === 0) return '';
  const each = down.map((one) => `"${one.id}" comes down from y ${metres(one.fromY)} to y ${metres(one.toY)}${one.fromStart ? ', and is there from 0 s for want of time' : ''}`);
  return `a fight is on the level of the lowest in it: ${each.join('; ')}`;
}

/** Fighters by the fight they are in: two pairs in one shot are two fights, each with a place of its own. */
function groupsOf<One extends { id: string }>(everyone: readonly One[], beats: readonly FightBeat[]): One[][] {
  const groups = new Map(everyone.map((one) => [one.id, new Set([one])]));
  for (const { by, on } of beats) {
    const [a, b] = [groups.get(by)!, groups.get(on)!];
    if (a === b) continue;
    for (const one of b) groups.set(one.id, a.add(one));
  }
  return [...new Set(groups.values())].map((group) => [...group]);
}

/** A beat before its fighters are ready for it: who is not, and when both are. */
function tooSoon(beat: FightBeat, by: FightClock, on: FightClock, t: number): { message: string; earliest: number } | null {
  const move = fightMove(beat.move);
  const readies = [readyAfter(by, move), readyAfter(on, null)] as const;
  const earliest = Math.max(...readies);
  if (t >= earliest - 1e-6) return null;
  const [who, id] = readies[0] >= readies[1] ? [by, beat.by] : [on, beat.on];
  const message = who.down
    ? `"${id}" is on the ground from ${seconds(who.downAt)} s and takes ${RISE_SECONDS} s to get up`
    : who.busyAt < 0
      ? `"${id}" needs time to wind up ${an(move.name)}`
      : `"${id}" is still busy with the beat at ${who.busyAt} s`;
  return { message, earliest };
}

const lastMoment = (beat: FightBeat, durationS: number): number => durationS - (beat.outcome === 'knocks_down' ? FALL_SECONDS : 0);
const endsAt = (beat: FightBeat, durationS: number): string =>
  beat.outcome === 'knocks_down' ? `a fall takes ${FALL_SECONDS} s and the shot ends at ${durationS} s` : `the shot ends at ${durationS} s`;

function planWith(input: FightInput, idleS: number, detail: Detail): FightPlan {
  const lean = detail !== 'full';
  const { durationS } = input;
  const fighters = new Map<string, Fighter>();
  for (const one of input.fighters) {
    const last = Math.max(0, ...input.beats.filter((beat) => beat.by === one.id || beat.on === one.id).map((beat) => beat.atS));
    fighters.set(one.id, { ...asFighter(one), ends: last + GUARDS_ON_S, idleS });
  }
  const everyone = [...fighters.values()];
  for (const group of groupsOf(everyone, input.beats)) {
    // The middle of two, or where the one most of a crowd is after stands.
    const crowd = group.length > 2;
    const among = crowd ? [group.reduce((most, one) => (partOf(input.beats, one.id) > partOf(input.beats, most.id) ? one : most))] : group;
    const starts = among.map((one) => one.spot ?? one.last.at);
    const ground = {
      x: starts.reduce((sum, p) => sum + p.x, 0) / starts.length,
      z: starts.reduce((sum, p) => sum + p.z, 0) / starts.length,
    };
    const levels = fightLevels(group.map((one) => one.position.y));
    group.forEach((fighter, nth) => (fighter.level = levels[nth]!));
    for (const fighter of group) {
      fighter.ground = ground;
      fighter.crowd = crowd;
      if (crowd) fighter.strays = 1.2 * fighter.rig.s * fighter.scale;
      fighter.others = everyone.filter((one) => one !== fighter);
    }
  }
  const beats = input.beats.map((beat, index) => ({ beat, index })).sort((a, b) => a.beat.atS - b.beat.atS || a.index - b.index);
  const refuse = (beat: number, field: Extract<FightPlan, { ok: false }>['field'], message: string, earliest?: number): FightPlan => ({
    ok: false,
    beat,
    field,
    message,
    ...(earliest === undefined ? {} : { earliest }),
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
    const nearFoe = fighter.y === fighter.level && fighter.foe && flat(fighter.last.at, fighter.foe.last.at) <= 3 * span(fighter, fighter.foe);
    if (nearFoe && !(spot && flat(spot, fighter.last.at) > STEP_IN_M * fighter.scale)) {
      write(fighter, { ...keyOf(fighter, 0, fighter.last.at, toFoe(fighter), GUARD, SETTLING), t: 0 });
      if (spot && first) fighter.tail = [keyOf(fighter, 0.15 + flat(spot, fighter.last.at) / (3 * fightPace(fighter.scale)), spot, fighter.last.heading, GUARD, SETTLING)];
      continue;
    }
    fighter.marks.push({ time: 0, hold: 0, easeIn: 0.25, easeOut: 0.25, position: { ...fighter.position }, gait: 'stand', arriveHeading: round3(fighter.heading) });
  }
  // Those with a spot to come to, or to come down, are on their way at once, so that the first beat finds them there.
  for (const fighter of fighters.values()) {
    const spot = fighter.spot ?? (fighter.foe ? besideFoe(fighter, fighter.foe) : fighter.last.at);
    if (fighter.y === fighter.level && (!fighter.spot || flat(spot, fighter.last.at) <= STEP_IN_M * fighter.scale)) continue;
    const first = beats.find(({ beat }) => beat.by === fighter.id || beat.on === fighter.id);
    if (!first) continue;
    const spare = (first.beat.by === fighter.id ? takes(fightMove(first.beat.move)) : 0) + 0.12;
    const by = first.beat.atS - spare;
    // One who only has to come down is down as soon as they are quick: by the first beat the other
    // may be somewhere else, and the way there is an approach like any before a beat.
    const far = Math.hypot(flat(fighter.last.at, spot), fighter.y - fighter.level);
    const down = fighter.spot ? by : Math.min(by, fighter.last.t + far / (TROT_MS * swiftness(fighter)) + 0.3);
    const late = travel(fighter, spot, down);
    if (late && !fighter.spot) {
      // No time to come down: there from the start, and from then on like anyone on that level.
      fighter.y = fighter.level;
      for (const mark of fighter.marks) mark.position.y = fighter.level;
      continue;
    }
    if (late) return refuse(first.index, 'atS', `"${fighter.id}" is ${late.far.toFixed(1)} m from the fight`, late.soonest + spare);
  }

  /** Writes one beat, or says why it cannot be. */
  const play = ({ beat, index }: (typeof beats)[number]): FightPlan | null => {
    const attacker = fighters.get(beat.by)!;
    const other = fighters.get(beat.on)!;
    const move = fightMove(beat.move);
    const at = beat.at ?? move.at[0]!;
    const outcome = beat.outcome ?? 'lands';
    const t = beat.atS;
    const fault = faultOf(beat) ?? tooUnequal(attacker, other);
    if (fault) return refuse(index, fault.field, fault.message);
    if (t > lastMoment(beat, durationS) + 1e-9) return refuse(index, 'atS', endsAt(beat, durationS));
    const soon = tooSoon(beat, attacker, other, t);
    if (soon) return refuse(index, 'atS', soon.message, soon.earliest);
    attacker.foe = other;
    other.foe = attacker;

    // In a crowd the rest keep out of the way as it moves, and not only when their own turn comes.
    for (const one of fighters.values()) {
      if (!one.crowd || one === attacker || one === other || (one.tail.at(-1)?.t ?? 0) > t - 0.35) continue;
      settle(one, t - 0.3);
      // Between two steps of footwork too, where those are far apart and somebody has come near.
      const since = t - 0.3 - one.last.t;
      const spot = waitsAt(one, one.last.at);
      if (one.down || since <= 0.3 || flat(spot, one.last.at) <= 0.3 * one.scale) continue;
      // From where they stood, and not adrift since they last moved.
      if (since > 2 * MAKES_ROOM_S) write(one, keyOf(one, t - 0.3 - MAKES_ROOM_S, one.last.at, toFoe(one), GUARD, SETTLING));
      idle(one, t - 0.3, stepsTo(one, one.last.at, spot, Math.min(since, MAKES_ROOM_S)));
    }

    // Both on their feet and near enough for a step to close the rest.
    if (other.down) rise(other, t - 0.05);
    const winds = t - move.load;
    // The other fighter first: where they are at the moment the blow arrives.
    settle(other, t - REACT_S, 0);
    const away = flat(attacker.tail.at(-1)?.at ?? attacker.last.at, other.last.at);
    const wide = span(attacker, other);
    const nearest = nearestFor(attacker, other, move);
    const goes = away > (STEP_IN_M + 1) * wide;
    // Drawn back to where the fight began, a step at a time: a camera was set for there.
    const guardsFirst = !lean && t - REACT_S > other.last.t + PAUSE_S && t - REACT_S >= other.busyAt + other.recovers;
    const since = guardsFirst ? REACT_S : t - other.last.t;
    const lost = flat(other.last.at, other.ground) - STRAY_M * other.scale;
    const homes = lost > 0 && since > 0.12 ? Math.min(Math.max(STRAY_STEP_M, since * STRAY_MS) * other.scale, lost) : 0;
    let stood = homes > 0 ? along(other.last.at, toward(other.last.at, other.ground), homes) : other.last.at;
    if (attacker.down) {
      // Up in time to get there, where the other is out of reach: as late as that allows.
      const walks = goes ? 0.3 + takes(move) + (away - MEET_M * wide) / (TROT_MS * swiftness(attacker)) : (away - nearest) / (STEP_MS * swiftness(attacker));
      rise(attacker, Math.max(attacker.downAt + RISE_SECONDS, t - 0.05 - Math.max(takes(move), walks)));
    }
    const fallen = [...fighters.values()].filter((one) => one.down && one !== other && one !== attacker);
    if (goes) {
      settle(attacker, attacker.last.t);
      const meet = along(stood, pastTheFallen(fallen, stood, toward(stood, attacker.last.at), other.scale), MEET_M * wide);
      // There in time for the last step in, too, which takes some people longer than the move: as near as this one ever starts.
      const spare = Math.max(move.load + 0.06, (MEET_M * wide - nearest) / (LUNGE_MS * swiftness(attacker) * 0.9));
      const late = travel(attacker, meet, t - spare);
      if (late) return refuse(index, 'atS', `"${attacker.id}" is ${away.toFixed(1)} m from "${other.id}"`, late.soonest + spare);
    }

    // On guard until the blow is on its way: a dodge that starts before the punch gives it away.
    const evades = outcome === 'dodged' || outcome === 'ducked';
    if (guardsFirst) {
      write(other, keyOf(other, t - REACT_S, other.last.at, toFoe(other), GUARD, SETTLING));
    }
    let from = toward(other.last.at, attacker.last.at);
    if (beat.circle) from = turned(from, beat.circle);
    from = pastTheFallen(fallen, stood, from, other.scale);
    const { rig, scale } = other;
    const aims = (blow: FightMove, place: FightRegion) => aimAt({ attacker, other, move: blow, at: place, outcome, t, stood, from });
    const aimed = aims(move, at);
    if (!aimed) {
      const instead = input.lenient ? [] : likeIt(beat.move, at, outcome, (blow) => aims(fightMove(blow.move), blow.at) !== null);
      return { ...refuse(index, 'at', outOfReach(beat, instead)), instead } as FightPlan;
    }
    const { reachFrom, shape: shapeAtBlow } = aimed;
    let { reach } = aimed;
    // Too close for the blow: both give ground, the one being hit most of it, as far as they are quick enough to.
    const now = flat(attacker.last.at, stood);
    const want = flat(reach.spot, stood);
    if (want > now + 0.05 * wide) {
      stood = along(stood, from, -Math.min((want - now) * 0.6, STEP_MS * swiftness(other) * (t - other.last.t)));
      reach = reachFrom(stood) ?? reach;
    }
    // The wind-up, on the way in.
    const coils = move.coil.map((shape) => shapeFor(move, shape));
    const lead = coils.length > 1 ? 0.15 : 0;
    // On guard until just before it: a wind-up that starts seconds early is a slow one. A step in
    // that is longer than the wind-up starts sooner, on guard.
    const guards = winds - WIND_UP_S;
    const standsAt = (when: number): Flat => attacker.tail.findLast((key) => key.t <= when)?.at ?? attacker.last.at;
    let leaves = guards;
    for (let look = 0; look < 4; look++) leaves = Math.min(leaves, t - flat(standsAt(leaves), reach.spot) / (STEP_MS * swiftness(attacker)));
    settle(attacker, leaves, 0);
    // Straight from what they were last at into the wind-up, unless they are out of that by then.
    const guarded = (when: number): boolean => when > attacker.last.t + PAUSE_S && when >= attacker.busyAt + attacker.recovers;
    if (!lean && guarded(leaves)) {
      write(attacker, keyOf(attacker, leaves, attacker.last.at, toFoe(attacker), GUARD, SETTLING));
    }
    const begun = { t: attacker.last.t, at: attacker.last.at };
    const step = flat(begun.at, reach.spot);
    if (step > LUNGE_MS * swiftness(attacker) * (t - begun.t)) {
      return refuse(index, 'atS', `"${attacker.id}" is ${step.toFixed(1)} m from where ${an(move.name)} at "${other.id}" starts`, begun.t + step / (LUNGE_MS * swiftness(attacker)));
    }
    const onTheWay = (when: number): Flat => {
      const share = (when - begun.t) / (t - begun.t);
      return { x: begun.at.x + (reach.spot.x - begun.at.x) * share, z: begun.at.z + (reach.spot.z - begun.at.z) * share };
    };
    if (!lean && guarded(guards)) write(attacker, keyOf(attacker, guards, onTheWay(guards), facing(onTheWay(guards), stood), GUARD, SETTLING));
    coils.forEach((shape, nth) => {
      const when = coils.length > 1 ? winds + nth * lead : winds;
      const spot = onTheWay(when);
      write(attacker, keyOf(attacker, when, spot, facing(spot, stood), shape, WINDING));
    });

    // The moment itself.
    const hit: FightHit = { on: other.id, move: beat.move, at, outcome };
    write(attacker, {
      t,
      at: reach.spot,
      heading: reach.heading,
      joints: reach.joints,
      standOn: aimed.standOn,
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
      const back = chosen.back + (outcome === 'ducked' && move.part === 'foot' ? 0.4 : 0);
      const clear = along(along(stood, from, -back * rig.s * scale), sideways, -chosen.aside * rig.s * scale);
      // As far out of the way as they get in the time.
      const most = 0.9 * LUNGE_MS * swiftness(other) * (t - other.last.t);
      const spot = along(other.last.at, toward(other.last.at, clear), Math.min(flat(other.last.at, clear), most));
      write(other, keyOf(other, t, spot, face, shape, { easeIn: 0.4, easeOut: 0.2 }));
      other.tail = aftermath(other, t, move, at, outcome, from, spot);
    } else {
      write(other, keyOf(other, t, stood, face, shapeAtBlow, { easeIn: 0.3, easeOut: 0 }));
      other.tail = aftermath(other, t, move, at, outcome, from, stood);
    }
    if (detail === 'bare' && outcome !== 'knocks_down') other.tail = other.tail.slice(-1);

    // And back: a kick through its wind-up, everything into a guard at a fighting distance.
    const homeward = along(reach.spot, from, Math.max(0, 0.95 * Math.max(0.8 * Math.min(1, attacker.scale), attacker.rig.s * attacker.scale) - flat(reach.spot, stood)));
    const back = move.after && detail !== 'bare' ? [keyOf(attacker, t + 0.15, reach.spot, facing(reach.spot, stood), shapeFor(move, move.after), { easeIn: 0.3, easeOut: 0.1 })] : [];
    attacker.tail = [...back, keyOf(attacker, t + (move.after ? 0.36 : 0.24), homeward, facing(reach.spot, stood), GUARD, SETTLING)];

    spend(attacker, other, move, at, outcome, t);
    return null;
  };
  let played = 0;
  for (const one of beats) {
    const refused = play(one);
    if (!refused) played++;
    else if (!input.lenient) return refused;
  }

  // To the end of the shot.
  const { filmedS } = input;
  const over = Math.max(0, ...beats.map(({ beat }) => beat.atS + (beat.outcome === 'knocks_down' ? FALL_SECONDS : 0)));
  const endS = filmedS !== undefined && over <= filmedS ? filmedS : durationS;
  const marks = new Map<string, FightMark[]>();
  for (const fighter of fighters.values()) {
    settle(fighter, Math.min(endS + 0.05, fighter.ends));
    marks.set(fighter.id, fighter.marks.filter((mark) => mark.time <= endS + 1e-6));
  }
  return { ok: true, marks, played, spared: 0 };
}
