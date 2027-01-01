/**
 * A pose of the engine's motion library as the mannequin has to be given it.
 *
 * The library (src/vendor/blockout/engine/motions.ts) was written to its own notes: a negative
 * shoulder or hip swings the limb forward, a positive elbow bends the forearm up in front, a
 * positive torso leans forward, and a positive sideways shoulder or hip takes the limb out to its own
 * side. The drawing code turns all of those, and the nod, the other way (layout-mannequin.ts has its
 * signs), so a punch, a clap or a bow of the library was drawn behind the person, and a wave or a
 * side kick across the body. Its twists, its sideways bends of the back and head, and its knees are
 * drawn as written.
 *
 * The hips need a second look. Where one leg works (a kick, a stride, a leg drawn back) they follow
 * the notes. Where both are bent at once (a squat, a seat, a landing) the library wrote them
 * positive, which is the drawing code's own forward: those are right as they are.
 *
 * A pose is turned as it is put on the timeline, and a mark keeps the pose it was given. So a
 * layout stored before this plays as it did, until its motion is applied again.
 *
 * Six motions are not the library's any more (layout-motions-own.ts), and all of them are played by
 * layout-motion-play.ts.
 */

import { drawnLows, lowestDrawn, mannequinRig, type Joints } from './layout-mannequin';

/** What the library and the drawing code turn opposite ways, but for the hips. */
const TURNED: ReadonlySet<string> = new Set(['shoulderLX', 'shoulderRX', 'elbowL', 'elbowR', 'torsoX', 'headX', 'shoulderLZ', 'shoulderRZ', 'hipLZ', 'hipRZ']);

/** Both legs bent at once and yet stretched out behind: pushing with the whole body. */
const LEGS_BEHIND: ReadonlySet<string> = new Set(['push-heavy-object']);

/** Face down with the body straight. The library folds them flat at the waist over legs that stand. */
export const FACE_DOWN: ReadonlySet<string> = new Set(['trip-and-fall-flat', 'push-ups', 'swim-freestyle']);
/** Folded this far, they are down. */
const FLAT = 1.2;

/** Two legs bent this alike are bent together; farther apart, one of them is drawn back. */
const ALIKE = 0.3 + 1e-9;

function faceDown(joints: Joints, motionId: string | undefined): boolean {
  return motionId !== undefined && FACE_DOWN.has(motionId) && (joints.torsoX ?? 0) >= FLAT;
}

function bothLegsBent(joints: Joints): boolean {
  const { hipLX: left = 0, hipRX: right = 0, kneeL = 0, kneeR = 0 } = joints;
  if (left <= 0 || right <= 0 || Math.abs(left - right) > ALIKE) return false;
  // Straighter knees than hips: the legs are not under the person, but out behind.
  return kneeL + kneeR >= left + right;
}

/** The library's joints, in the drawing code's signs. `motionId`: the motion they are of, where it is known. */
export function drawnJoints(joints: Joints, motionId?: string): Joints {
  if (faceDown(joints, motionId)) {
    // The whole of them tips instead of the back, so the arms are where they were and the legs in
    // line with it; what one leg does against the other (a swimmer's kick) stays.
    const { torsoX = 0, hipLX = 0, hipRX = 0, ...rest } = joints;
    const kick = (hipLX - hipRX) / 2;
    return { ...drawnJoints(rest), ...(kick === 0 ? {} : { hipLX: -kick, hipRX: kick }), bodyPitch: -torsoX };
  }
  const hipsAsWritten = bothLegsBent(joints) && !(motionId !== undefined && LEGS_BEHIND.has(motionId));
  return Object.fromEntries(
    Object.entries(joints).map(([joint, angle]) => {
      const turns = TURNED.has(joint) || ((joint === 'hipLX' || joint === 'hipRX') && !hipsAsWritten);
      // Never -0, which a stored layout would give back as 0.
      return [joint, turns && angle !== 0 ? -angle : angle];
    }),
  );
}

/** A pose of the library as a mark of this person keeps it: `airM` as in `groundedPose`. */
export function libraryPose(assetId: string, joints: Joints, motionId: string | undefined, airM: number): Joints {
  const drawn = drawnJoints(joints, motionId);
  if (faceDown(joints, motionId)) return groundedPose(assetId, onHandsAndToes(assetId, drawn), 0);
  return groundedPose(assetId, airM <= CLOSE && (drawn.torsoX ?? 0) >= BACK_DOWN ? onTheBack(assetId, drawn) : drawn, airM);
}

/** Face down, the body slopes from the shoulders to the toes: tipped until both ends of it are down. */
function onHandsAndToes(assetId: string, joints: Joints): Joints {
  const rig = mannequinRig(assetId);
  const tipped = { ...joints };
  for (let step = 0; step < 80; step++) {
    const { trunk, arms, legs } = drawnLows(rig, tipped);
    const over = Math.min(trunk, arms) - Math.min(legs.L, legs.R);
    if (Math.abs(over) <= CLOSE) break;
    tipped.bodyPitch = Math.round((tipped.bodyPitch! - Math.sign(over) * 0.01) * 100) / 100;
  }
  return tipped;
}

/** Leaning back this far, somebody is not on their feet any more: they sit, and lie down flat from the second on. */
const BACK_DOWN = 0.85;
const BACK_FLAT = 1.2;
/** The back of somebody who lies on it. */
const LYING = 1.45;

/**
 * On their seat or their back. The library leans them back over legs that still stand under them,
 * which held the back up in the air: each leg is laid out in front, until it holds nothing up.
 */
function onTheBack(assetId: string, joints: Joints): Joints {
  const rig = mannequinRig(assetId);
  const laid: Joints = { ...joints, torsoX: joints.torsoX! >= BACK_FLAT ? Math.max(joints.torsoX!, LYING) : joints.torsoX! };
  for (const side of ['L', 'R'] as const) {
    const hip = `hip${side}X` as const;
    for (let step = 0; step < 120; step++) {
      const { trunk, legs } = drawnLows(rig, laid);
      if (legs[side] >= trunk - CLOSE) break;
      laid[hip] = Math.round(((laid[hip] ?? 0) + 0.02) * 100) / 100;
    }
  }
  return laid;
}

/** Nearer the floor than this, something is on it, metres. */
const CLOSE = 0.01;
/** Lifted by less than this somebody is on their toes, which no foot here can be, and not in the air. */
export const LEAP_M = 0.1;

/**
 * The pose with the person on the ground. The library bends legs without lowering the hips, or
 * says to lower them in a way the engine cannot (a place under the floor), so a squat hung in the
 * air and someone knocked down lay at hip height. The lowest of what is drawn of them is put on the
 * floor. `airM`: how high the motion itself carries them (a jump, a ledge); then nothing pulls them
 * down, and they are only kept out of the floor.
 */
export function groundedPose(assetId: string, joints: Joints, airM: number): Joints {
  const low = lowestDrawn(mannequinRig(assetId), joints) + Math.max(0, airM);
  const lift = low < -CLOSE || (airM <= CLOSE && low > CLOSE) ? -low : 0;
  if (lift === 0) return joints;
  // To a millimetre: a routine of thirty dancers stores this thousands of times.
  return { ...joints, bodyLift: Math.round(((joints.bodyLift ?? 0) + lift) * 1000) / 1000 };
}
