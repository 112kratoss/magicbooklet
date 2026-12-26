/**
 * The ready-made foot chase: one runs, the rest are after them, along a course that bends one way
 * and the other, for the whole shot.
 *
 * It takes the place of the engine's own (`chaseRoutine` in choreography.ts), which stood everyone
 * on the same spot to begin with, laid its leaps and stumbles down at one place while the runner
 * was metres on (97 m/s from one mark to the next), and ran away from the heading it was given.
 *
 * Everyone here is a distance along one course at every moment: the runner's from how fast they
 * run, a pursuer's from the runner's and the gap between them. So nobody can be anywhere they
 * could not have run to, and nobody starts or ends inside someone else.
 *
 * Pure and seeded: the same people, time and seed give the same marks.
 */

import type { GaitId, V3 } from '@/vendor/blockout/engine/types';
import { mulberry32 } from '@/vendor/blockout/engine/random';
import { giantPace } from '@/vendor/blockout/engine/assets';

import { layoutRunSpeed } from './layout-doc-validator';
import type { Joints } from './layout-mannequin';
import { groundedPose } from './layout-motion-pose';

export interface ChaseMark {
  time: number;
  hold: number;
  easeIn: number;
  easeOut: number;
  position: V3;
  gait: GaitId;
  arriveHeading: number;
  keepFacing: true;
  joints?: Joints;
}

export interface ChasePerformer {
  position: V3;
  rotationY: number;
  marks: ChaseMark[];
}

export interface FootChase {
  /** The one who runs first, then whoever is after them, nearest first. */
  assetIds: readonly string[];
  /** How many times their natural size each of them is, in the same order. 1 each when left out. */
  scales?: readonly number[];
  /** Where the runner is as the shot begins, and which way they run. */
  origin: { x: number; z: number; heading: number };
  durationS: number;
  seed: number;
  ending?: string;
}

/** What everybody runs at, m/s, unless one of them cannot. */
const PACE = 5.2;
/** The most of their fastest run anybody is asked for, so that there is some left to close a gap with. */
const WITHIN_REACH = 0.6;
/** Metres between the runner and the first pursuer as the shot begins, and between one pursuer and the next. */
const GAP = { first: 3.2, next: 1.5 } as const;
/** Nobody runs closer behind anyone than this. */
const CLOSEST = 1.1;
/** The first pursuer is right behind the runner; the others run to either side. */
const LANE = 0.9;
/** How far the course swings to a side, metres. */
const SWING = 2.2;

/** Seconds a catch takes from the pursuer's hands to both of them still. */
const CATCH_S = 1.5;
/** Seconds the pursuers of an escape take to stop, and the whole of their giving up, bent over for the rest of it. */
const STOP_S = 1.4;
const GIVE_UP_S = 2.4;
/** A chase shorter than this is only run: there is no time in it to go down, or to stop. */
const SHORTEST_ENDING_S = 3.5;
/** Marks no farther apart than this, seconds; a pose has its own between them. */
const STEP_S = 0.4;
const MOST_STEPS = 130;
/** From the last stride into a pose that is not one, seconds. */
const INTO_POSE_S = 0.12;

const smooth = (u: number): number => {
  const v = Math.min(1, Math.max(0, u));
  return v * v * (3 - 2 * v);
};
/** 1 at `at`, falling to 0 `reach` either side of it. */
const bump = (t: number, at: number, reach: number): number => 1 - smooth(Math.abs(t - at) / reach);

/* ---------------------------------------- the course ---------------------------------------- */

interface Course {
  /** The place and the way at a distance along it, and a step to the right of it. Distances behind 0 are the straight run in. */
  at: (distance: number, right: number) => { x: number; z: number; heading: number };
}

/** Straight ahead at 0, then from side to side. */
function layCourse(origin: FootChase['origin'], length: number, side: 1 | -1, wave: number): Course {
  const k = (2 * Math.PI) / wave;
  const across = (ahead: number): number => (ahead <= 0 ? 0 : side * SWING * (1 - Math.cos(k * ahead)));
  const slope = (ahead: number): number => (ahead <= 0 ? 0 : side * SWING * k * Math.sin(k * ahead));
  // How far ahead a distance run along the curve has got, every quarter metre.
  const FINE = 0.25;
  const run = [0];
  while (run[run.length - 1]! < length) {
    const ahead = run.length * FINE;
    run.push(run[run.length - 1]! + Math.hypot(FINE, across(ahead) - across(ahead - FINE)));
  }
  const aheadAt = (distance: number): number => {
    if (distance <= 0) return distance;
    let low = 0;
    let high = run.length - 1;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (run[middle]! <= distance) low = middle;
      else high = middle;
    }
    return (low + (distance - run[low]!) / (run[high]! - run[low]!)) * FINE;
  };
  const cos = Math.cos(origin.heading);
  const sin = Math.sin(origin.heading);
  return {
    at(distance, right) {
      const ahead = aheadAt(distance);
      // The way the course goes here: to the right of straight ahead by `turned`.
      const turned = Math.atan(slope(ahead));
      const x = across(ahead) + right * Math.cos(turned);
      const z = ahead - right * Math.sin(turned);
      return { x: origin.x + x * cos - z * sin, z: origin.z - x * sin - z * cos, heading: origin.heading - turned };
    },
  };
}

/* ----------------------------------------- the poses ----------------------------------------- */

/** A pose at a time, in the mannequin's own signs (layout-mannequin.ts). `air`: how high the leap has carried them. */
interface Moment {
  at: number;
  joints: Joints;
  air?: number;
  /** On their running legs with only the arms and the back thrown: the gait goes on under it. */
  running?: true;
}

const LEAP: readonly Moment[] = [
  { at: -0.3, joints: { shoulderLX: -0.5, shoulderRX: -0.5, elbowL: -0.6, elbowR: -0.6, torsoX: -0.35, hipLX: 0.5, hipRX: 0.35, kneeL: 0.9, kneeR: 0.8 } },
  { at: 0, joints: { shoulderLX: 1.3, shoulderRX: -0.7, elbowL: -0.5, elbowR: -0.7, torsoX: -0.25, hipLX: 1.2, hipRX: -0.7, kneeL: 0.7, kneeR: 0.9 }, air: 0.5 },
  { at: 0.3, joints: { shoulderLX: 0.6, shoulderRX: 0.4, elbowL: -0.6, elbowR: -0.6, torsoX: -0.45, hipLX: 0.7, hipRX: 0.1, kneeL: 1, kneeR: 1.1 } },
];
const STUMBLE: readonly Moment[] = [
  { at: 0, joints: { shoulderLX: 1.7, shoulderRX: 1.4, shoulderLZ: 0.5, shoulderRZ: 0.5, torsoX: -0.75, headX: 0.3 }, running: true },
  { at: 0.35, joints: { shoulderLX: 0.8, shoulderRX: 1.7, shoulderLZ: 0.6, shoulderRZ: 0.3, torsoX: -0.4, headX: 0.1 }, running: true },
];
/** Over their shoulder at who is behind, and then on. */
const LOOK_BACK: readonly Moment[] = [
  { at: 0, joints: { torsoY: 0.5, headY: 1, torsoX: -0.1 }, running: true },
  { at: 0.3, joints: { torsoY: 0.5, headY: 1, torsoX: -0.1 }, running: true },
];
/** Brought down from behind: thrown forward, then flat on their front. */
const BROUGHT_DOWN: readonly Moment[] = [
  { at: 0.15, joints: { shoulderLX: 1.6, shoulderRX: 1.9, elbowL: -0.4, elbowR: -0.4, torsoX: -0.5, headX: 0.3, hipLX: -0.3, hipRX: -0.6, kneeL: 0.5, kneeR: 0.8, bodyPitch: -0.45 } },
  { at: 0.5, joints: { shoulderLX: 2.3, shoulderRX: 2.1, elbowL: -0.7, elbowR: -0.7, torsoX: -0.1, headX: 0.35, hipLX: -0.1, hipRX: 0, kneeL: 0.3, kneeR: 0.7, bodyPitch: -1.3 } },
  { at: 0.8, joints: { shoulderLX: 2.3, shoulderRX: 2.1, elbowL: -0.9, elbowR: -0.9, headX: 0.25, kneeL: 0.05, kneeR: 0.25, bodyPitch: -1.55 } },
  { at: CATCH_S, joints: { shoulderLX: 2.3, shoulderRX: 2.1, elbowL: -0.9, elbowR: -0.9, headX: 0.2, kneeL: 0.05, kneeR: 0.15, bodyPitch: -1.55 } },
];
/** The one who brings them down: arms out and full length, holding on to the legs. */
const DIVE: readonly Moment[] = [
  { at: -0.2, joints: { shoulderLX: 0.9, shoulderRX: 0.9, elbowL: -0.5, elbowR: -0.5, torsoX: -0.6, headX: 0.3, hipLX: 0.7, hipRX: -0.3, kneeL: 0.9, kneeR: 0.6 } },
  { at: 0.15, joints: { shoulderLX: 2.1, shoulderRX: 2.1, elbowL: -0.2, elbowR: -0.2, torsoX: -0.4, headX: 0.5, hipLX: -0.2, hipRX: -0.4, kneeL: 0.2, kneeR: 0.4, bodyPitch: -0.7 } },
  { at: 0.5, joints: { shoulderLX: 2.8, shoulderRX: 2.8, elbowL: -0.2, elbowR: -0.2, headX: 0.5, kneeL: 0.3, kneeR: 0.5, bodyPitch: -1.45 } },
  { at: CATCH_S, joints: { shoulderLX: 2.8, shoulderRX: 2.8, elbowL: -0.35, elbowR: -0.35, headX: 0.45, kneeL: 0.1, kneeR: 0.3, bodyPitch: -1.5 } },
];
/** Bent over, hands on their knees, watching them go. */
const OUT_OF_BREATH: readonly Moment[] = [
  { at: 1.1, joints: { torsoX: -0.2, headX: 0.15 }, running: true },
  { at: 1.7, joints: { shoulderLX: 1.25, shoulderRX: 1.25, elbowL: -0.25, elbowR: -0.25, torsoX: -0.75, headX: 0.5, hipLX: 0.45, hipRX: 0.45, kneeL: 0.85, kneeR: 0.85 } },
  { at: GIVE_UP_S, joints: { shoulderLX: 1.2, shoulderRX: 1.2, elbowL: -0.25, elbowR: -0.25, torsoX: -0.65, headX: 0.1, hipLX: 0.45, hipRX: 0.45, kneeL: 0.85, kneeR: 0.85 } },
];

const moved = (moments: readonly Moment[], by: number): Moment[] => moments.map((moment) => ({ ...moment, at: moment.at + by }));

/* ----------------------------------------- the chase ----------------------------------------- */

/** What a speed is to somebody of a size: a giant's steps are longer, a small one's shorter. */
const forTheirSize = (speed: number, scale: number): number => speed / (scale < 1 ? scale : giantPace(scale));
/** Metres a second that leave time for everything a chase has in it; every grown person and child has them. */
const UNHURRIED = 3;
/** Slower than this, for their size, and somebody who runs for their life is standing about. */
const SLOWEST = 0.8;

/** What everybody can keep up, m/s: an ordinary pace at the largest one's size, unless one of them cannot. */
const paceOf = (assetIds: readonly string[], scales: readonly number[]): number =>
  Math.min(PACE * Math.max(...scales), ...assetIds.map((assetId, i) => layoutRunSpeed(assetId, scales[i]) * WITHIN_REACH));

/** Whether people of these sizes can be in one chase: at what the small ones run the largest must still be on the move. */
export function canChase(assetIds: readonly string[], scales: readonly number[]): boolean {
  return forTheirSize(paceOf(assetIds, scales), Math.max(...scales)) >= SLOWEST;
}

/**
 * Planned in a world shrunk, or grown, until the largest of them is a person's size, and put back at
 * the real one: the gaps, the bends and the pace are a person's, and two giants a metre apart are
 * inside each other.
 */
export function planFootChase({ assetIds, scales = assetIds.map(() => 1), origin: from, durationS, seed, ending }: FootChase): ChasePerformer[] {
  const rng = mulberry32(seed);
  const unit = Math.max(...scales);
  const origin = { x: from.x / unit, z: from.z / unit, heading: from.heading };
  const pace = paceOf(assetIds, scales) / unit;
  // What a pursuer has to make up in the time there is goes with how fast any of them can go: giants,
  // who cover fewer of their own lengths a second, begin nearer each other.
  const slack = Math.min(1, pace / UNHURRIED);
  /** What room the nth pursuer leaves the runner, against two of the largest one's size. */
  const room = (nth: number): number => (scales[0]! + scales[nth]!) / 2 / unit;
  const ends = durationS >= SHORTEST_ENDING_S;
  const caught = ending !== 'escape';
  /** The moment the pursuer has them; past the shot's end where nobody is caught. */
  const caughtAt = caught && ends ? durationS - CATCH_S : Infinity;
  const givesUpAt = !caught && ends ? durationS - GIVE_UP_S : Infinity;

  // What happens on the way, where there is time for it: a leap, which the one behind stumbles
  // over, and then a look back that lets them close in.
  const stretch = Math.min(caughtAt, givesUpAt, durationS);
  const leapAt = stretch >= 3 ? stretch * (0.3 + rng() * 0.08) : null;
  const lookAt = stretch >= 5 ? stretch * (0.64 + rng() * 0.08) : null;
  // Where the leap was, by when they are there; a giant takes a while, and may have them first.
  const reachedAt = leapAt === null ? Infinity : leapAt + GAP.first / pace;
  const stumbleAt = reachedAt < stretch - 1 ? reachedAt : null;

  /** How fast the runner goes, as a part of the pace. */
  const effort = (t: number): number => {
    if (t >= caughtAt) return 0.85 * (1 - smooth((t - caughtAt) / 0.7));
    let part = 1;
    if (leapAt !== null) part -= 0.15 * bump(t, leapAt + 0.3, 0.6);
    if (lookAt !== null) part -= 0.25 * bump(t, lookAt + 0.2, 0.8);
    return part * (1 - 0.15 * smooth((t - (caughtAt - 0.6)) / 0.6));
  };
  // Their distance along the course, added up in small steps once.
  const TICK = 1 / 60;
  const run = [0];
  for (let t = 0; t < durationS + TICK; t += TICK) run.push(run[run.length - 1]! + effort(t + TICK / 2) * pace * TICK);
  const runnerAt = (t: number): number => {
    const step = Math.min(run.length - 2, Math.max(0, Math.floor(t / TICK)));
    return run[step]! + (run[step + 1]! - run[step]!) * (t / TICK - step);
  };

  /** How far behind the runner the nth pursuer is. */
  const gapAt = (nth: number, t: number): number => {
    const closest = CLOSEST * room(nth);
    const from = slack === 1 && closest === CLOSEST ? GAP.first + GAP.next * (nth - 1) : closest + (GAP.first - CLOSEST) * slack + GAP.next * (nth - 1);
    if (caught) {
      if (nth === 1) {
        // Hands on them at arm's length; then the runner goes down ahead, and they lie behind.
        const reached = from + (closest - from) * smooth(t / Math.min(caughtAt, durationS));
        if (t >= caughtAt) return closest + 0.45 * smooth((t - caughtAt) / 0.5);
        const stumbles = stumbleAt === null ? 0 : 0.9 * slack * bump(t, stumbleAt + 0.6, 1);
        return Math.max(closest, reached + stumbles - (lookAt === null ? 0 : 0.5 * slack * bump(t, lookAt + 0.5, 1)));
      }
      // The others pull up behind the two on the ground, one behind another.
      return from - 0.9 * slack * smooth(t / durationS);
    }
    const away = from * (1 + 0.5 * smooth(t / durationS)) + (nth === 1 && stumbleAt !== null ? 0.9 * slack * bump(t, stumbleAt + 0.6, 1) : 0);
    if (t <= givesUpAt) return away;
    // Out of breath: what they had run by then and the few steps it takes to stop.
    const stopping = t - givesUpAt;
    const slowing = Math.min(stopping, STOP_S);
    const steps = pace * 0.8 * (slowing - (slowing * slowing) / (2 * STOP_S));
    return away + runnerAt(t) - runnerAt(givesUpAt) - steps;
  };

  const length = runnerAt(durationS) + 1;
  const course = layCourse(origin, length, rng() < 0.5 ? 1 : -1, 22 + rng() * 8);

  const step = Math.max(STEP_S, durationS / MOST_STEPS);
  const perform = (nth: number, distanceAt: (t: number) => number, right: number, acts: readonly Moment[][]): ChasePerformer => {
    const [assetId, scale] = [assetIds[nth]!, scales[nth]!];
    const inShot = acts.map((act) => act.filter((moment) => moment.at >= 0 && moment.at <= durationS + 1e-6)).filter((act) => act.length > 0);
    /** The gait's own marks: not so near a pose's that one crowds the other out. */
    const strides: number[] = [];
    for (let i = 0; i * step < durationS - step / 2; i++) strides.push(i * step);
    strides.push(durationS);
    /** An act runs from its first pose to its last: none of the gait's marks stands them up in the middle of one. */
    const acting = (t: number): boolean => inShot.some((act) => t > act[0]!.at - 0.15 && t < act[act.length - 1]!.at + 0.15);
    /** Off their running legs and into a pose of its own: the stride is kept until just before it. */
    const leavesStride = inShot.filter(([first]) => !first!.running && first!.at > INTO_POSE_S).map(([first]) => first!.at - INTO_POSE_S);
    /** What they go at as they come to a moment: a stride for the speed, and on their feet once they have stopped. */
    const gaitAt = (t: number): GaitId => {
      const from = Math.max(0, t - 0.15);
      const speed = forTheirSize(((distanceAt(from + 0.15) - distanceAt(from)) / 0.15) * unit, scale);
      return speed > 3.4 ? 'run' : speed > 1.9 ? 'jog' : speed > 0.4 ? 'walk' : 'stand';
    };
    const markAt = (t: number, moment?: Moment): ChaseMark => {
      const { x, z, heading } = course.at(distanceAt(t), right);
      const air = moment?.air ?? 0;
      const joints = moment && (moment.running ? moment.joints : groundedPose(assetId, moment.joints, air));
      return {
        time: t,
        hold: 0,
        easeIn: 0,
        easeOut: 0,
        position: { x: x * unit, y: air * scale, z: z * unit },
        gait: moment && !moment.running ? 'stand' : gaitAt(t),
        arriveHeading: heading,
        keepFacing: true,
        ...(joints ? { joints } : {}),
      };
    };
    const marks = [
      ...[...strides.filter((t) => !acting(t) && !leavesStride.some((at) => Math.abs(at - t) < 0.15)), ...leavesStride].map((t) => markAt(t)),
      ...inShot.flat().map((moment) => markAt(Math.min(moment.at, durationS), moment)),
    ].sort((a, b) => a.time - b.time);
    const start = course.at(distanceAt(0), right);
    return { position: { x: start.x * unit, y: 0, z: start.z * unit }, rotationY: start.heading, marks };
  };

  return assetIds.map((_, i) => {
    if (i === 0) {
      return perform(i, runnerAt, 0, [
        ...(leapAt === null ? [] : [moved(LEAP, leapAt)]),
        ...(lookAt === null ? [] : [moved(LOOK_BACK, lookAt)]),
        ...(caughtAt < durationS ? [moved(BROUGHT_DOWN, caughtAt)] : []),
      ]);
    }
    const right = i === 1 ? 0 : i % 2 === 0 ? LANE : -LANE;
    return perform(i, (t) => runnerAt(t) - gapAt(i, t), right, [
      ...(i === 1 && stumbleAt !== null ? [moved(STUMBLE, stumbleAt)] : []),
      ...(i === 1 && caughtAt < durationS ? [moved(DIVE, caughtAt)] : []),
      ...(givesUpAt < durationS ? [moved(OUT_OF_BREATH, givesUpAt)] : []),
    ]);
  });
}
