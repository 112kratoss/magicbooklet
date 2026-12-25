/**
 * The motions of the library that could not be drawn as it wrote them, written again here.
 *
 * `crawl-fast-military` stooped along on its feet, `slide-under` ran leaning back, and both had a
 * walk drawn under their poses, as everybody has who is on the way somewhere without `keepFacing`.
 * `low-sweep` stood on the leg that sweeps, with the other in the air. All three put a foot through
 * the floor between two poses, so theirs are close together, each on the floor.
 *
 * The poses are in the drawing code's signs (layout-mannequin.ts): an arm or a leg above 0 goes
 * ahead, a back or a head below 0 leans ahead, a knee above 0 folds the shin back, an elbow below 0
 * brings the forearm up in front, and a limb below 0 sideways goes out to its own side.
 *
 * Like the rest of the library (layout-motion-pose.ts) they are written into the marks they make,
 * so a layout made before this plays as it did until its motion is applied again.
 */

import type { ActorMark, V3 } from '@/vendor/blockout/engine/types';

import { add, bodyPoints, mannequinRig, sub, times, type Joints } from './layout-mannequin';

/** One pose of a motion, `ahead` metres from where it began, for a person of the man's height. */
interface MotionKey {
  t: number;
  ahead: number;
  joints: Joints;
}

interface OwnMotion {
  keys: readonly MotionKey[];
  /** Seconds from the end of one play to the start of the next. */
  restS: number;
}

/** The legs change over and the arms with them. */
const otherSide = (joints: Joints): Joints =>
  Object.fromEntries(Object.entries(joints).map(([joint, angle]) => [joint.replace(/L(X|Z|)$|R(X|Z|)$/, (end) => (end[0] === 'L' ? 'R' : 'L') + end.slice(1)), angle]));

/** Low on the forearms and the knees: the left arm and the right knee ahead. */
const CRAWL_REACH: Joints = {
  torsoX: -1.66, headX: 0.75,
  shoulderLX: 2.3, elbowL: -0.95, shoulderRX: 1.2, elbowR: -2,
  hipRX: 0.75, kneeR: 2.55, hipLX: -0.7, kneeL: 1.12,
};
/** One knee and one arm pass the other: out to the side, so that the body stays low. */
const CRAWL_PASS: Joints = {
  torsoX: -1.66, headX: 0.75,
  shoulderLX: 1.8, elbowL: -1.4, shoulderRX: 1.75, elbowR: -1.5,
  hipRX: 0.05, kneeR: 1.85, hipRZ: -0.45, hipLX: 0, kneeL: 1.9, hipLZ: -0.45,
};

const SLIDING: Joints = { torsoX: 1.3, headX: -0.95, shoulderLX: 0, shoulderRX: -2.4, elbowL: -0.3, elbowR: 0, hipLX: 1.56, kneeL: 0, hipRX: 2.2, kneeR: 1.95 };

/** Down on the left leg with a hand on the floor: `aheadX` and `outZ` take the straight right leg round it, low. */
const sweeping = (torsoY: number, aheadX: number, outZ: number): Joints => ({
  torsoX: -0.85, torsoY, headX: 0.5, shoulderLX: 1.05, elbowL: -0.15, shoulderRX: 0.9, elbowR: -1.8,
  hipLX: 1, kneeL: 2.1, hipLZ: -0.1, hipRX: aheadX, hipRZ: outZ, kneeR: 0,
});
const ON_GUARD: Joints = { torsoX: -0.15, shoulderLX: 0.9, shoulderRX: 0.9, elbowL: -1.8, elbowR: -1.8, hipLX: 0.2, kneeL: 0.3, hipRX: -0.15, kneeR: 0.2 };

const OWN: Readonly<Record<string, OwnMotion>> = {
  'crawl-fast-military': {
    restS: 0,
    keys: [
      { t: 0, ahead: 0, joints: CRAWL_REACH },
      { t: 0.35, ahead: 0.3, joints: CRAWL_PASS },
      { t: 0.7, ahead: 0.6, joints: otherSide(CRAWL_REACH) },
      { t: 1.05, ahead: 0.9, joints: otherSide(CRAWL_PASS) },
      { t: 1.4, ahead: 1.2, joints: CRAWL_REACH },
    ],
  },
  'low-sweep': {
    restS: 0.4,
    keys: [
      { t: 0, ahead: 0, joints: ON_GUARD },
      // Out to the side, round to the front and across.
      { t: 0.35, ahead: 0, joints: sweeping(-0.3, 0, -1.1) },
      { t: 0.48, ahead: 0, joints: sweeping(0, 0.95, -0.68) },
      { t: 0.6, ahead: 0, joints: sweeping(0.3, 1.1, 0) },
      { t: 0.7, ahead: 0, joints: sweeping(0.45, 1.04, 0.42) },
      { t: 1.1, ahead: 0, joints: ON_GUARD },
    ],
  },
  'slide-under': {
    restS: 0.4,
    keys: [
      // The last stride of a run.
      { t: 0, ahead: 0, joints: { torsoX: -0.3, shoulderLX: -0.5, shoulderRX: 0.6, elbowL: -0.9, elbowR: -0.9, hipLX: 0.6, kneeL: 0.5, hipRX: -0.35, kneeR: 0.7 } },
      // Sits back, the left leg out in front.
      { t: 0.25, ahead: 0.5, joints: { torsoX: 0.4, headX: -0.35, shoulderLX: 0.9, shoulderRX: -0.7, elbowL: -0.5, elbowR: -0.3, hipLX: 1.25, kneeL: 0.3, hipRX: 1.35, kneeR: 1.9 } },
      // On the seat, leaning back, the left leg along the floor and the right knee up.
      { t: 0.45, ahead: 0.95, joints: SLIDING },
      { t: 0.8, ahead: 1.5, joints: SLIDING },
      // Up over the front foot.
      { t: 1, ahead: 1.7, joints: { torsoX: -0.65, headX: 0.3, shoulderLX: 0.5, shoulderRX: 0.3, elbowL: -0.8, elbowR: -0.8, hipLX: 1.2, kneeL: 1.7, hipRX: 0.4, kneeR: 1.6 } },
      { t: 1.3, ahead: 1.8, joints: { torsoX: -0.08, shoulderLX: 0.15, shoulderRX: 0.15, elbowL: -0.3, elbowR: -0.3 } },
    ],
  },
};

/** Farther apart than this, two poses bend past the floor on the way from one to the other, seconds. */
const BETWEEN_S = 0.09;

const round3 = (n: number): number => Math.round(n * 1000) / 1000 + 0;
const blend = (from: Joints, to: Joints, u: number): Joints =>
  Object.fromEntries([...new Set([...Object.keys(from), ...Object.keys(to)])].map((joint) => [joint, round3((from[joint] ?? 0) * (1 - u) + (to[joint] ?? 0) * u)]));

/** Half as thick as a shin and a forearm are, and how far the toes and the heel are from the ankle, metres for the man. */
const THICK = { knee: 0.065, arm: 0.05 } as const;
const FOOT = { toes: 0.16, heel: -0.06 } as const;

/**
 * The pose with the lowest of what is drawn on the floor. `groundedPose` does it by the joints, which
 * is right for somebody on their feet; on knees and toes the thickness of a shin and the length of a
 * foot are what touches.
 */
function lowered(assetId: string, joints: Joints): Joints {
  return { ...joints, bodyLift: round3((joints.bodyLift ?? 0) - lowestOf(assetId, joints)) };
}

/** How low the lowest of what is drawn of them is in this pose, metres over the floor they stand on, for somebody of size 1. */
function lowestOf(assetId: string, joints: Joints): number {
  const rig = mannequinRig(assetId);
  const at = bodyPoints(rig, joints);
  // Where the feet point: where a shin a quarter turn further ahead would go.
  const ahead = bodyPoints(rig, { ...joints, kneeL: (joints.kneeL ?? 0) - Math.PI / 2, kneeR: (joints.kneeR ?? 0) - Math.PI / 2 });
  return Math.min(
    ...(['L', 'R'] as const).flatMap((side) => {
      const way = times(sub(ahead.foot[side], ahead.knee[side]), rig.s / rig.lowerLeg);
      const sole = [FOOT.toes, FOOT.heel].map((far) => add(at.foot[side], times(way, far)).y);
      return [...sole, at.knee[side].y - THICK.knee * rig.s, at.elbow[side].y - THICK.arm * rig.s, at.hand[side].y - THICK.arm * rig.s];
    }),
    at.pelvis.y - 0.1 * rig.s,
  );
}

/** Seconds from standing to the first pose of a motion, and from its last to standing. */
const WAY_S = 0.5;

/** The poses on the way from standing to this one, each on the floor: the blend of the two alone puts a foot through it. `u`: how far down. */
function wayDown(assetId: string, low: Joints, seconds: number): { u: number; joints: Joints }[] {
  const { bodyLift: _lift, ...bent } = low;
  const steps = Math.ceil(seconds / BETWEEN_S - 1e-6);
  return Array.from({ length: steps - 1 }, (_, nth) => ({ u: (nth + 1) / steps, joints: lowered(assetId, blend({}, bent, (nth + 1) / steps)) }));
}

/** In the floor or over it by more than this on the way up, a pose needs others after it, metres. */
const ASTRAY_M = 0.05;
/** A mark this near is where they already are: they stand up into it. */
const THERE_M = 0.15;
const WALK_MS = 1.4;

/**
 * The marks that get somebody up from the pose a motion left them in, before a mark that has them on
 * their feet: as late as leaves them time to go there. None where they are on their feet already,
 * or where there is no time for it.
 */
export function getsUpFromPose({ assetId, scale }: Pick<OwnMotionMover, 'assetId' | 'scale'>, low: ActorMark, next: ActorMark): Omit<ActorMark, 'id'>[] {
  if (!low.joints || !low.keepFacing || low.gait !== 'stand' || next.joints || next.keepFacing || Math.abs(low.position.y - next.position.y) > ASTRAY_M) return [];
  const strays = (joints: Joints): boolean => Math.abs(lowestOf(assetId, joints)) * scale > ASTRAY_M;
  if (strays(low.joints) || ![0.25, 0.5, 0.75].some((u) => strays(blend(low.joints!, {}, u)))) return [];
  const from = low.time + low.hold;
  const far = Math.hypot(next.position.x - low.position.x, next.position.z - low.position.z);
  const there = far <= THERE_M * scale && !next.via?.length;
  const lasts = Math.min(WAY_S, next.time - from - (there ? 0 : Math.max(0.3, far / (WALK_MS * scale))));
  // Hurried, they are up in half the time, and go the rest of the way as fast as the mark has them.
  const seconds = lasts >= WAY_S / 2 ? lasts : Math.min(WAY_S / 2, (next.time - from) / 2);
  if (seconds < 2 * BETWEEN_S) return [];
  const starts = Math.max(from, next.time - (there ? 0 : Math.max(0.3, far / (WALK_MS * scale))) - seconds);
  const { hit: _hit, id: _id, ...pose } = { hit: undefined, ...low, hold: 0, easeIn: 0, easeOut: 0 };
  const at = (u: number): V3 => (there ? add(times(low.position, 1 - u), times(next.position, u)) : { ...low.position });
  const { joints: _joints, ...standing } = pose;
  return [
    ...(starts > from + 0.05 ? [{ ...pose, time: round3(starts) }] : []),
    ...wayDown(assetId, low.joints, seconds)
      .reverse()
      .map(({ u, joints }) => ({ ...pose, time: round3(starts + (1 - u) * seconds), position: at(1 - u), joints })),
    ...(there ? [] : [{ ...standing, time: round3(starts + seconds) }]),
  ];
}

/** The poses of a motion and those between them, each on the floor. */
function onTheFloor(assetId: string, keys: readonly MotionKey[]): MotionKey[] {
  const lean = mannequinRig(assetId).baseLean;
  // The poses are of the whole body: an older person's stoop is not on top of them.
  const placed = ({ t, ahead, joints }: MotionKey): MotionKey => ({ t, ahead, joints: lowered(assetId, { ...joints, torsoX: round3((joints.torsoX ?? 0) - lean) }) });
  return keys.flatMap((to, index) => {
    const from = keys[index - 1];
    if (!from) return [placed(to)];
    const steps = Math.ceil((to.t - from.t) / BETWEEN_S - 1e-6);
    return Array.from({ length: steps }, (_, nth) => {
      const u = (nth + 1) / steps;
      return placed({ t: from.t * (1 - u) + to.t * u, ahead: from.ahead * (1 - u) + to.ahead * u, joints: blend(from.joints, to.joints, u) });
    });
  });
}

export interface OwnMotionMover {
  assetId: string;
  scale: number;
  position: V3;
  heading: number;
}

/**
 * The marks of a motion that is written here, played until the shot ends, or null for one that is
 * the library's. Each play goes on from where the last one ended.
 */
export function ownMotionMarks(motionId: string, { assetId, scale, position, heading }: OwnMotionMover, startS: number, endS: number, most: number): Omit<ActorMark, 'id'>[] | null {
  const motion = Object.hasOwn(OWN, motionId) ? OWN[motionId]! : null;
  if (!motion) return null;
  if (startS > endS + 1e-6) return [];
  const size = mannequinRig(assetId).s * scale;
  const last = motion.keys.at(-1)!;
  const play = onTheFloor(assetId, motion.keys);
  // From where one play ends to where the next begins, on the spot.
  const back = motion.restS === 0 ? [] : onTheFloor(assetId, [{ ...last, t: -motion.restS, ahead: 0 }, { ...motion.keys[0]!, t: 0, ahead: 0 }]).slice(1, -1);
  const marks: Omit<ActorMark, 'id'>[] = [];
  const stands = { hold: 0, easeIn: 0, easeOut: 0, position: { ...position }, gait: 'stand' as const, arriveHeading: heading, keepFacing: true as const };
  // Told to start later, they stand until just before it and then go down: not slowly, all the time until then.
  const down = Math.min(WAY_S, startS);
  if (down >= 2 * BETWEEN_S) {
    marks.push({ ...stands, time: round3(startS - down) });
    for (const { u, joints } of wayDown(assetId, play[0]!.joints, down)) marks.push({ ...stands, time: round3(startS - down * (1 - u)), joints });
  }
  for (let nth = 0; ; nth++) {
    const starts = startS + nth * (last.t + motion.restS);
    // A play begun is one that ends, but for the first; one that goes straight on has its first pose already.
    if (nth > 0 && starts + last.t > endS + 1e-6) break;
    const poses = nth === 0 ? play : motion.restS === 0 ? play.slice(1) : [...back, ...play];
    if (marks.length + poses.length > most) break;
    for (const pose of poses) {
      if (starts + pose.t > endS + 1e-6) break;
      const ahead = (nth * last.ahead + pose.ahead) * size;
      marks.push({
        ...stands,
        time: round3(starts + pose.t),
        position: { x: position.x - Math.sin(heading) * ahead, y: position.y, z: position.z - Math.cos(heading) * ahead },
        joints: { ...pose.joints },
      });
    }
  }
  return marks;
}
