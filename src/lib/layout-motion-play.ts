/**
 * A ready-made motion as marks on the timeline: every one of the library's (motions.ts, in the
 * vendored engine) and those written again in layout-motions-own.ts, played for one person until
 * the shot ends, or for about fifteen seconds of the busiest; and once where it is a single act
 * (layout-motion-once.ts).
 *
 * The engine lays a motion down by itself (`choreographMotion`), and three things came out wrong:
 *
 * - its marks do not say which way to face, so somebody who only rises or steps back turned to
 *   where that leads, which for a hop on the spot is one and the same way for everybody;
 * - they are no footwork, so a walk was drawn under a push-up;
 * - each repeat went back to where the first began, over the ground, however far that was.
 *
 * Here each mark is footwork that keeps the way the person was placed, and a motion that goes
 * somewhere goes on from there. The pose of each is on the floor by what is drawn of them, and so is
 * the way between two poses: where a limb would pass through the floor or the body hang over it on
 * the way, there is one more pose. No more than that, since a layout is stored whole. Told to start
 * later, they stand until just before it and go into it the same way; and a mark after it that has
 * them on their feet gets them up first (`getsUpFromPose`).
 */

import { lerpAngle } from '@/vendor/blockout/engine/easing';
import { MOTION_PRESETS } from '@/vendor/blockout/engine/motions';
import type { ActorMark, V3 } from '@/vendor/blockout/engine/types';

import type { LayoutActorMark } from './layout-doc-limits';
import { lowestDrawn, mannequinRig, type Joints, type MannequinRig } from './layout-mannequin';
import { FACE_DOWN, groundedPose, LEAP_M, libraryPose } from './layout-motion-pose';
import { afterMotion } from './layout-motion-once';
import { OWN_MOTIONS } from './layout-motions-own';

/** One pose of a motion: `ahead` and `air` in metres for a person of the man's height. */
interface PlayPose {
  t: number;
  ahead: number;
  /** How high the motion itself has them: a leap, or a ledge they hang from. 0 on the floor. */
  air: number;
  joints: Joints;
}

interface Play {
  poses: readonly PlayPose[];
  /** From the last pose to the first again, for one that has to get back to it. */
  back: readonly PlayPose[];
  lasts: number;
  /** Played in part where the shot ends in the middle of it. */
  loops: boolean;
}

/** Seconds between two plays of a motion that does not end as it began, as the engine has it. */
const REST_S = 0.4;
/** The most a drawn body may be in the floor or over it on the way between two poses, metres in the scene. */
const ASTRAY_M = 0.04;
/** Seconds from standing to the first pose of a motion, and from the last to standing. */
const WAY_S = 0.5;
/** With less time than this before the first pose they begin in it, seconds: nobody gets down on the floor in a moment. */
const LEAST_WAY_S = 0.3;
/** No two poses are nearer in time than this, seconds: a frame of a clip. */
const LEAST_S = 0.035;
/** The most marks of one motion: forty people may each have one in a layout, which has to be stored. */
const MOST_MARKS = 120;

const round3 = (n: number): number => Math.round(n * 1000) / 1000 + 0;

/** The pose the engine draws at `u` of the way from one to the other. */
const blend = (from: Joints, to: Joints, u: number): Joints =>
  Object.fromEntries([...new Set([...Object.keys(from), ...Object.keys(to)])].map((joint) => [joint, (from[joint] ?? 0) * (1 - u) + (to[joint] ?? 0) * u]));

/** The poses between two of a motion and the second of them, as many as keep the body on the floor on the way. */
function onTheWay(assetId: string, rig: MannequinRig, from: PlayPose, to: PlayPose, astray: number): PlayPose[] {
  if (to.t - from.t < 2 * LEAST_S) return [to];
  const flies = from.air > 0 || to.air > 0;
  const at = (u: number): PlayPose => ({
    t: round3(from.t * (1 - u) + to.t * u),
    ahead: from.ahead * (1 - u) + to.ahead * u,
    air: from.air * (1 - u) + to.air * u,
    joints: blend(from.joints, to.joints, u),
  });
  let worst = { by: astray, u: 0 };
  for (let u = 0.125; u < 1; u += 0.125) {
    const pose = at(u);
    const low = lowestDrawn(rig, pose.joints) + pose.air * rig.s;
    const by = flies ? -low : Math.abs(low);
    if (by > worst.by && u * (to.t - from.t) >= LEAST_S && (1 - u) * (to.t - from.t) >= LEAST_S) worst = { by, u };
  }
  if (worst.u === 0) return [to];
  const { joints, ...where } = at(worst.u);
  const { bodyLift: _lift, ...bent } = joints;
  const rounded = Object.fromEntries(Object.entries(flies ? joints : bent).map(([joint, angle]) => [joint, round3(angle)]));
  const between = { ...where, joints: groundedPose(assetId, rounded, where.air * rig.s) };
  return [...onTheWay(assetId, rig, from, between, astray), ...onTheWay(assetId, rig, between, to, astray)];
}

/** The poses of a motion as they are for this person, each on the floor or as high as the motion has them. */
function keysOf(motionId: string, assetId: string, rig: MannequinRig): Pick<Play, 'loops'> & { restS: number; keys: PlayPose[] } | null {
  const own = Object.hasOwn(OWN_MOTIONS, motionId) ? OWN_MOTIONS[motionId]! : null;
  if (own) {
    // The poses are of the whole body: an older person's stoop is not on top of them.
    const upright = (joints: Joints): Joints => ({ ...joints, torsoX: round3((joints.torsoX ?? 0) - rig.baseLean) });
    return { loops: false, restS: own.goesOn ? 0 : REST_S, keys: own.keys.map(({ t, ahead, joints }) => ({ t, ahead, air: 0, joints: groundedPose(assetId, upright(joints), 0) })) };
  }
  const preset = MOTION_PRESETS.find((candidate) => candidate.id === motionId);
  if (!preset) return null;
  return {
    loops: preset.loop,
    restS: preset.loop ? 0 : REST_S,
    keys: preset.keyframes.map(({ t, joints, move }) => {
      // Held up on their hands is not off the ground, and neither is up on their toes.
      const air = !FACE_DOWN.has(motionId) && (move?.up ?? 0) > LEAP_M ? move!.up! : 0;
      return { t, ahead: move?.forward ?? 0, air, joints: libraryPose(assetId, joints, motionId, air * rig.s) };
    }),
  };
}

/** How far astray a person of this size may be, in their own metres: of one twice the size, as much of the floor is half as much of them. */
const astrayAt = (scale: number): number => ASTRAY_M / Math.max(1, Math.ceil(scale * 2) / 2);

/** Worked out once for each person and motion: a batch may ask for one three thousand times. */
const plays = new Map<string, Play | null>();

function playOf(motionId: string, assetId: string, scale: number): Play | null {
  const astray = astrayAt(scale);
  const key = `${motionId} ${assetId} ${astray}`;
  const known = plays.get(key);
  if (known !== undefined) return known;
  const rig = mannequinRig(assetId);
  const motion = keysOf(motionId, assetId, rig);
  if (!motion) return null;
  const { keys, loops, restS } = motion;
  const [first, last] = [keys[0]!, keys.at(-1)!];
  const play: Play = {
    poses: keys.flatMap((key, nth) => (nth === 0 ? [key] : onTheWay(assetId, rig, keys[nth - 1]!, key, astray))),
    back: restS > 0 ? onTheWay(assetId, rig, last, { ...first, t: last.t + restS, ahead: last.ahead + first.ahead }, astray) : [],
    lasts: last.t,
    loops,
  };
  plays.set(key, play);
  return play;
}

export interface MotionMover {
  assetId: string;
  scale: number;
  position: V3;
  heading: number;
}

/** The marks of a ready-made motion from `startS` until the shot ends or there are enough of them, or null where there is none of that id. */
export function motionMarks(motionId: string, { assetId, scale, position, heading }: MotionMover, startS: number, endS: number): Omit<ActorMark, 'id'>[] | null {
  const play = playOf(motionId, assetId, scale);
  if (!play) return null;
  if (startS > endS + 1e-6) return [];
  const { poses, back, lasts, loops } = play;
  const size = mannequinRig(assetId).s * scale;
  const [facing, goes] = [round3(heading), poses.at(-1)!.ahead - poses[0]!.ahead];
  const every = back.at(-1)?.t ?? lasts;
  const marks: Omit<ActorMark, 'id'>[] = [];
  const add = (pose: PlayPose, starts: number, from: number): void => {
    if (starts + pose.t > endS + 1e-6) return;
    const ahead = (from + pose.ahead) * size;
    marks.push({
      time: round3(starts + pose.t),
      hold: 0,
      easeIn: 0,
      easeOut: 0,
      position: { x: round3(position.x - Math.sin(heading) * ahead), y: round3(position.y + pose.air * size), z: round3(position.z - Math.cos(heading) * ahead) },
      gait: 'stand',
      arriveHeading: facing,
      keepFacing: true,
      ...(Object.keys(pose.joints).length > 0 ? { joints: { ...pose.joints } } : {}),
    });
  };
  // Not slowly, all the time until then.
  const into = Math.min(WAY_S, startS);
  if (into > 0 && into < LEAST_WAY_S) add({ ...poses[0]!, t: -into }, startS, 0);
  else if (into > 0) {
    const standing: PlayPose = { t: round3(-into), ahead: 0, air: 0, joints: {} };
    for (const pose of [standing, ...onTheWay(assetId, mannequinRig(assetId), standing, poses[0]!, astrayAt(scale)).slice(0, -1)]) add(pose, startS, 0);
  }
  // Not twice in one moment.
  for (const pose of into > 0 && into < LEAST_S ? poses.slice(1) : poses) add(pose, startS, 0);
  const after = afterMotion(motionId);
  if (after === 'stays') return marks;
  if (after === 'stands') {
    const done = poses.at(-1)!;
    const stands: PlayPose = { ...done, t: round3(done.t + WAY_S), joints: {} };
    if (Object.values(done.joints).some((angle) => angle !== 0)) for (const pose of onTheWay(assetId, mannequinRig(assetId), done, stands, astrayAt(scale))) add(pose, startS, 0);
    return marks;
  }
  for (let nth = 1; marks.length + back.length + poses.length <= MOST_MARKS; nth++) {
    const starts = startS + nth * every;
    if (starts + (loops ? 0 : lasts) > endS + 1e-6) break;
    for (const pose of back) add(pose, starts - every, (nth - 1) * goes);
    // It is in its first pose already.
    for (const pose of poses.slice(1)) add(pose, starts, nth * goes);
  }
  return marks;
}

/** To a micrometre, and to the millimetre a motion is laid down in where it is one: turned and turned back, a mark is what it was. */
function tidied(n: number): number {
  const near = round3(n);
  return Math.abs(near - n) < 1e-5 ? near : Math.round(n * 1e6) / 1e6 + 0;
}

/** Whether these are the marks of somebody a ready-made motion was given, and not of one who is chased, whose footwork is a run. */
const holdsMotion = (marks: readonly LayoutActorMark[]): boolean => marks.some((mark) => mark.keepFacing) && marks.every((mark) => !mark.keepFacing || (mark.gait === 'stand' && !mark.hit));

/** No two marks of a motion are further apart than this, metres: one with its pose that is, was given another place. */
const STRIDE_M = 1.5;

/** How far a place is from the straight way between two others, over the ground, metres. */
function offTheWay(from: V3, to: V3, at: V3): number {
  const [x, z] = [to.x - from.x, to.z - from.z];
  const u = Math.min(1, Math.max(0, ((at.x - from.x) * x + (at.z - from.z) * z) / (x * x + z * z || 1)));
  return Math.hypot(at.x - from.x - u * x, at.z - from.z - u * z);
}

/**
 * Whether a mark that is not a motion's own is where the motion has them: where its mark before left
 * them, or on the way from there to its next. Sat down at a mark of the motion itself, it still has
 * the motion's pose, and that is as far off as one mark is from another.
 */
function goesWith(left: ActorMark, mark: ActorMark, next: ActorMark | undefined, scale: number): boolean {
  if (mark.via?.length) return false;
  const on = next?.keepFacing && Math.hypot(next.position.x - left.position.x, next.position.z - left.position.z) <= STRIDE_M * scale ? next : left;
  return offTheWay(left.position, on.position, mark.position) <= (mark.joints ? STRIDE_M : THERE_M) * scale + HAIR_M;
}

/**
 * The marks of somebody who is turned by so much where they stand: the motion they were given turns
 * with them, about that place, and with it what they do where it has them, such as sitting down
 * there. What they were told of the room stays: a place to walk to, a way to look, a seat
 * (`isSeated`, the caller's to know, as it is that nobody is fighting); and so does a chase. The same
 * list where there is nothing to turn.
 */
export function turnedWith<Mark extends LayoutActorMark>(marks: readonly Mark[], about: V3, by: number, scale: number, isSeated: (mark: Mark) => boolean): readonly Mark[] {
  if (by === 0 || !holdsMotion(marks)) return marks;
  const [c, s] = [Math.cos(by), Math.sin(by)];
  let left: Mark | null = null;
  return marks.map((mark, nth) => {
    const isOwn = !!mark.keepFacing && mark.arriveHeading !== undefined;
    if (isOwn) left = mark;
    else if (left && !goesWith(left, mark, marks.slice(nth + 1).find((one) => one.keepFacing), scale)) left = null;
    if (!left) return mark;
    const [x, z] = [mark.position.x - about.x, mark.position.z - about.z];
    const facing = mark.arriveHeading !== undefined && mark.arriveHeading === left.arriveHeading ? mark.arriveHeading + by : undefined;
    // A seat stays where it is. The way they sit on it turns with them, unless they were told one.
    const stays = !isOwn && isSeated(mark);
    if (stays) left = null;
    return {
      ...mark,
      ...(facing === undefined ? {} : { arriveHeading: tidied(Math.abs(facing) > Math.PI * 2 ? facing - Math.sign(facing) * Math.PI * 2 : facing) }),
      ...(stays ? {} : { position: { ...mark.position, x: tidied(about.x + x * c + z * s), z: tidied(about.z - x * s + z * c) } }),
    };
  });
}

const isSpot = (a: V3, b: V3): boolean => a.x === b.x && a.y === b.y && a.z === b.z;

/** Whether all that is drawn from one mark to the next is the way between their two poses: no walk, no stop and no curve. */
const isAllPose = (from: ActorMark, to: ActorMark): boolean =>
  !!to.joints && (!!to.keepFacing || isSpot(from.position, to.position)) && to.gait === 'stand' && !to.via && from.hold === 0 && from.easeOut === 0 && to.easeIn === 0;

/**
 * The marks of a routine, with one more wherever the body would be in the floor or over it on the way
 * between two poses. `floorY` is the height they stand at. No more than `most` of them: a little more
 * astray where there would be, and as they were where that is no help.
 */
export function keptOnTheFloor(marks: ActorMark[], { assetId, scale, floorY }: { assetId: string; scale: number; floorY: number }, most: number): ActorMark[] {
  // What a car or a bird is made to do has no poses, and neither of them a skeleton.
  if (!marks.some((mark) => mark.joints)) return marks;
  const rig = mannequinRig(assetId);
  const poseOf = (mark: ActorMark): PlayPose => ({ t: mark.time, ahead: 0, air: (mark.position.y - floorY) / (scale * rig.s), joints: mark.joints ?? {} });
  const within = (astray: number): ActorMark[] => marks.flatMap((to, nth) => {
    const from = marks[nth - 1];
    if (!from || !isAllPose(from, to)) return [to];
    return onTheWay(assetId, rig, poseOf(from), poseOf(to), astray).map(({ t, joints }) => {
      if (t === to.time) return to;
      const u = (t - from.time) / (to.time - from.time);
      const between = (axis: 'x' | 'y' | 'z'): number => round3(from.position[axis] * (1 - u) + to.position[axis] * u);
      return { ...to, time: t, position: { x: between('x'), y: between('y'), z: between('z') }, arriveHeading: round3(lerpAngle(from.arriveHeading ?? 0, to.arriveHeading ?? 0, u)), joints };
    });
  });
  for (const more of [1, 1.5, 2, 3, 4]) {
    const kept = within(astrayAt(scale) * more);
    if (kept.length <= most) return kept;
  }
  return marks;
}

/** A mark this near is where they already are, metres: they stand up into it. */
const THERE_M = 0.15;
/** What is laid down at just that distance is within it, whichever way it is turned. */
const HAIR_M = 1e-5;
/** No way is shorter than a moment, however quick they are, seconds. */
const STEP_S = 0.3;
const WALK_MS = 1.4;
const staysAt = (from: V3, next: ActorMark, scale: number): boolean => Math.hypot(next.position.x - from.x, next.position.z - from.z) <= THERE_M * scale + HAIR_M && !next.via?.length;

/**
 * The marks that get somebody up from the pose a motion left them in, before a mark that has them on
 * their feet: as late as leaves them time to go there, or in half the time where there is little.
 * None where they would not pass through the floor or hang over it without, nor for a pose that is
 * itself in the floor or over it.
 */
export function getsUpFromPose({ assetId, scale }: Pick<MotionMover, 'assetId' | 'scale'>, low: ActorMark, next: ActorMark): Omit<ActorMark, 'id'>[] {
  if (!low.joints || !low.keepFacing || low.gait !== 'stand' || next.joints || next.keepFacing) return [];
  if (Math.abs(low.position.y - next.position.y) > ASTRAY_M) return [];
  const rig = mannequinRig(assetId);
  const strays = (joints: Joints): boolean => Math.abs(lowestDrawn(rig, joints)) * scale > ASTRAY_M;
  if (strays(low.joints) || ![0.25, 0.5, 0.75].some((u) => strays(blend(low.joints!, {}, u)))) return [];
  const from = low.time + low.hold;
  const far = Math.hypot(next.position.x - low.position.x, next.position.z - low.position.z);
  const there = staysAt(low.position, next, scale);
  const walks = there ? 0 : Math.max(STEP_S, far / (WALK_MS * scale));
  const lasts = Math.min(WAY_S, next.time - from - walks);
  const seconds = lasts >= WAY_S / 2 ? lasts : Math.min(WAY_S / 2, (next.time - from) / 2);
  if (seconds < 2 * LEAST_S) return [];
  const starts = Math.max(from, next.time - walks - seconds);
  const { id: _id, hit: _hit, ...lying } = { hit: undefined, ...low, hold: 0, easeIn: 0, easeOut: 0 };
  const { joints: _joints, ...standing } = { ...lying, time: round3(starts + seconds), position: there ? { ...next.position } : { ...low.position } };
  const goesUp = keptOnTheFloor([{ ...lying, id: '', time: round3(starts) }, { ...standing, id: '', joints: {} }], { assetId, scale, floorY: low.position.y }, Infinity);
  return [
    ...(starts > from + 0.05 ? [{ ...lying, time: round3(starts) }] : []),
    ...goesUp.slice(1, -1).map(({ id: _made, ...mark }) => mark),
    ...(there ? [] : [standing]),
  ];
}

/** The marks that get somebody up off their face (`getsUp`), each pose and the way between them on the floor by what is drawn of them. */
export function risesOffTheFloor({ assetId, scale }: Pick<MotionMover, 'assetId' | 'scale'>, lying: ActorMark, rises: readonly Omit<ActorMark, 'id'>[]): Omit<ActorMark, 'id'>[] {
  const down = { ...lying, hold: 0, easeOut: 0 };
  const steps = rises.map((mark): ActorMark => ({ ...mark, id: '', hold: 0, easeIn: 0, easeOut: 0, keepFacing: true, joints: groundedPose(assetId, mark.joints ?? {}, 0) }));
  return keptOnTheFloor([down, ...steps], { assetId, scale, floorY: lying.position.y }, Infinity)
    .slice(1)
    .map(({ id: _id, joints, ...mark }) => ({ ...mark, ...(joints && Object.keys(joints).length > 0 ? { joints } : {}) }));
}
