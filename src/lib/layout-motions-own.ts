/**
 * The motions of the library that could not be drawn as it wrote them, written again here.
 *
 * `crawl-fast-military` stooped along on its feet, `slide-under` ran leaning back, and both had a
 * walk drawn under their poses, as everybody has who is on the way somewhere without `keepFacing`.
 * `low-sweep` stood on the leg that sweeps, with the other in the air. All three put a foot through
 * the floor between two poses. `crawl` stooped as well, `sit-ups` were done with the seat in the air
 * and `slide-feet-first` on one leg. How they are played is layout-motion-play.ts's, as the library's are.
 *
 * The poses are in the drawing code's signs (layout-mannequin.ts): an arm or a leg above 0 goes
 * ahead, a back or a head below 0 leans ahead, a knee above 0 folds the shin back, an elbow below 0
 * brings the forearm up in front, and a limb below 0 sideways goes out to its own side.
 *
 * Like the rest of the library (layout-motion-pose.ts) they are written into the marks they make,
 * so a layout made before this plays as it did until its motion is applied again.
 */

import type { Joints } from './layout-mannequin';

/** One pose of a motion, `ahead` metres from where it began, for a person of the man's height. */
interface MotionKey {
  t: number;
  ahead: number;
  joints: Joints;
}

interface OwnMotion {
  keys: readonly MotionKey[];
  /** Ends as it began, and plays on without a stop. */
  goesOn: boolean;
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

/** On the hands and the knees: the left hand and the right knee ahead, and then the others brought past them. */
const HANDS_AND_KNEES: Joints = {
  torsoX: -1.3, headX: 0.5,
  shoulderLX: 1.65, elbowL: -0.1, shoulderRX: 1, elbowR: 0,
  hipRX: 0.6, kneeR: 2.45, hipLX: -0.6, kneeL: 1.25,
};
const HANDS_AND_KNEES_PASS: Joints = {
  torsoX: -1.3, headX: 0.5,
  shoulderLX: 1.3, elbowL: 0, shoulderRX: 1.5, elbowR: -0.5,
  hipRX: 0, kneeR: 1.85, hipLX: 0.15, kneeL: 2.15, hipLZ: -0.15,
};

/** On the seat with the knees up and the hands behind the head: `torsoX` takes the back from the floor to upright. */
const sittingUp = (torsoX: number): Joints => ({
  torsoX, headX: -0.25, shoulderLX: 2.5, shoulderRX: 2.5, shoulderLZ: -0.3, shoulderRZ: -0.3, elbowL: -2.2, elbowR: -2.2,
  hipLX: 2.35, hipRX: 2.35, kneeL: 1.95, kneeR: 1.95,
});

const SLIDING: Joints = { torsoX: 1.3, headX: -0.95, shoulderLX: 0, shoulderRX: -2.4, elbowL: -0.3, elbowR: 0, hipLX: 1.56, kneeL: 0, hipRX: 2.35, kneeR: 1.95 };

const RUNS_AND_SITS_BACK: readonly MotionKey[] = [
  // The last stride of a run.
  { t: 0, ahead: 0, joints: { torsoX: -0.3, shoulderLX: -0.5, shoulderRX: 0.6, elbowL: -0.9, elbowR: -0.9, hipLX: 0.6, kneeL: 0.5, hipRX: -0.35, kneeR: 0.7 } },
  // Sits back, the left leg out in front.
  { t: 0.25, ahead: 0.5, joints: { torsoX: 0.4, headX: -0.35, shoulderLX: 0.9, shoulderRX: -0.7, elbowL: -0.5, elbowR: -0.3, hipLX: 1.25, kneeL: 0.3, hipRX: 1.35, kneeR: 1.9 } },
];

/** Down on the left leg with a hand on the floor: `aheadX` and `outZ` take the straight right leg round it, low. */
const sweeping = (torsoY: number, aheadX: number, outZ: number): Joints => ({
  torsoX: -0.85, torsoY, headX: 0.5, shoulderLX: 1.05, elbowL: -0.15, shoulderRX: 0.9, elbowR: -1.8,
  hipLX: 1, kneeL: 2.1, hipLZ: -0.1, hipRX: aheadX, hipRZ: outZ, kneeR: 0,
});
const ON_GUARD: Joints = { torsoX: -0.15, shoulderLX: 0.9, shoulderRX: 0.9, elbowL: -1.8, elbowR: -1.8, hipLX: 0.2, kneeL: 0.3, hipRX: -0.15, kneeR: 0.2 };

export const OWN_MOTIONS: Readonly<Record<string, OwnMotion>> = {
  'crawl-fast-military': {
    goesOn: true,
    keys: [
      { t: 0, ahead: 0, joints: CRAWL_REACH },
      { t: 0.35, ahead: 0.3, joints: CRAWL_PASS },
      { t: 0.7, ahead: 0.6, joints: otherSide(CRAWL_REACH) },
      { t: 1.05, ahead: 0.9, joints: otherSide(CRAWL_PASS) },
      { t: 1.4, ahead: 1.2, joints: CRAWL_REACH },
    ],
  },
  crawl: {
    goesOn: true,
    keys: [0, 1, 2, 3, 4].flatMap((half) => {
      const side = half % 2 === 0 ? (joints: Joints) => joints : otherSide;
      const reach = { t: half, ahead: half / 2, joints: side(HANDS_AND_KNEES) };
      return half === 4 ? [reach] : [reach, { t: half + 0.5, ahead: half / 2 + 0.25, joints: side(HANDS_AND_KNEES_PASS) }];
    }),
  },
  'sit-ups': {
    goesOn: true,
    keys: [
      { t: 0, ahead: 0, joints: sittingUp(1.45) },
      { t: 0.7, ahead: 0, joints: sittingUp(-0.35) },
      { t: 1.5, ahead: 0, joints: sittingUp(1.45) },
      { t: 2, ahead: 0, joints: sittingUp(1.45) },
    ],
  },
  'slide-feet-first': {
    goesOn: false,
    keys: [...RUNS_AND_SITS_BACK, { t: 0.45, ahead: 0.95, joints: SLIDING }, { t: 1, ahead: 1.5, joints: SLIDING }, { t: 1.4, ahead: 1.6, joints: SLIDING }],
  },
  'low-sweep': {
    goesOn: false,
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
    goesOn: false,
    keys: [
      ...RUNS_AND_SITS_BACK,
      // On the seat, leaning back, the left leg along the floor and the right knee up.
      { t: 0.45, ahead: 0.95, joints: SLIDING },
      { t: 0.8, ahead: 1.5, joints: SLIDING },
      // Up over the front foot.
      { t: 1, ahead: 1.7, joints: { torsoX: -0.65, headX: 0.3, shoulderLX: 0.5, shoulderRX: 0.3, elbowL: -0.8, elbowR: -0.8, hipLX: 1.2, kneeL: 1.7, hipRX: 0.4, kneeR: 1.6 } },
      { t: 1.3, ahead: 1.8, joints: { torsoX: -0.08, shoulderLX: 0.15, shoulderRX: 0.15, elbowL: -0.3, elbowR: -0.3 } },
    ],
  },
};
