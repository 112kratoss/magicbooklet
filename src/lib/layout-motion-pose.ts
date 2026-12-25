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
 */

import { bodyPoints, mannequinRig, type Joints } from './layout-mannequin';

/** What the library and the drawing code turn opposite ways, but for the hips. */
const TURNED: ReadonlySet<string> = new Set(['shoulderLX', 'shoulderRX', 'elbowL', 'elbowR', 'torsoX', 'headX', 'shoulderLZ', 'shoulderRZ', 'hipLZ', 'hipRZ']);

/** Both legs bent at once and yet stretched out behind: pushing with the whole body. */
const LEGS_BEHIND: ReadonlySet<string> = new Set(['push-heavy-object']);

/** Crawling: each knee is drawn up under the body in turn, which the library wrote positive as for two bent legs. */
const KNEES_DRAWN_UP: ReadonlySet<string> = new Set(['crawl-fast-military']);

/** Face down with the body straight. The library folds them flat at the waist over legs that stand. */
const FACE_DOWN: ReadonlySet<string> = new Set(['trip-and-fall-flat', 'push-ups', 'swim-freestyle']);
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
  const hipsAsWritten = motionId !== undefined && KNEES_DRAWN_UP.has(motionId) ? true : bothLegsBent(joints) && !(motionId !== undefined && LEGS_BEHIND.has(motionId));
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
  if (!faceDown(joints, motionId)) return groundedPose(assetId, drawn, airM);
  // Held up on the hands, the body slopes from the shoulders to the toes: tipped less, until both are down.
  const rig = mannequinRig(assetId);
  for (let step = 0; step < 30; step++) {
    const { hand, foot } = bodyPoints(rig, drawn);
    if (Math.min(hand.L.y, hand.R.y) >= Math.min(foot.L.y, foot.R.y) - CLOSE) break;
    drawn.bodyPitch = drawn.bodyPitch! + 0.02;
  }
  // The library held them up by their height off the ground, which they are not off.
  const down = groundedPose(assetId, drawn, 0);
  return { ...down, bodyLift: Math.round(((down.bodyLift ?? 0) - airM) * 1000) / 1000 };
}

/** Nearer the floor than this a pose is left as it is, metres. */
const CLOSE = 0.01;

/**
 * The pose with the person on the ground. The library bends legs without lowering the hips, or
 * says to lower them in a way the engine cannot (a place under the floor), so a squat hung in the
 * air and someone knocked down lay at hip height. The lowest of the feet, knees, hands, seat, back
 * and head is put on the floor. `airM`: how high the motion itself carries them (a jump, a ledge);
 * then nothing pulls them down, and they are only kept out of the floor.
 */
export function groundedPose(assetId: string, joints: Joints, airM: number): Joints {
  const rig = mannequinRig(assetId);
  const at = bodyPoints(rig, joints);
  const lowest = Math.min(
    ...[at.foot, at.knee, at.hand, at.elbow].flatMap((pair) => [pair.L.y, pair.R.y]),
    at.pelvis.y - 0.1 * rig.s,
    at.chest.y - 0.1 * rig.s,
    at.head.y - rig.headR,
  );
  const lift = airM > CLOSE ? Math.max(0, -(lowest + airM)) : -lowest;
  if (Math.abs(lift) <= CLOSE) return joints;
  // To a millimetre: a routine of thirty dancers stores this thousands of times.
  return { ...joints, bodyLift: Math.round(((joints.bodyLift ?? 0) + lift) * 1000) / 1000 };
}
