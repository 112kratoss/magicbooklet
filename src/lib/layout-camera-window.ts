/**
 * A named camera move in a window of its shot (`apply_camera_move` with `fromS` or `toS`).
 *
 * Outside its window a move changes nothing. Up to it the camera plays as it did, and after it, it
 * travels on to its next key. The move starts from where the camera is as the window opens. One
 * whose kind starts somewhere else, as a flyover does high up, is jumped to on its first frame.
 *
 * A key put into the camera's way parts it, and each part would be eased, or bent, by itself. So the
 * key carries the whole way it was put into (`partOf`), and up to it the camera goes as it went.
 *
 * All of it is about the keys as they are stored: a camera on a vehicle has them on the vehicle.
 */

import { cameraTravels, ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { CameraMark, CameraState, Scene, Shot } from '@/vendor/blockout/engine/types';

type Pose = Pick<CameraMark, 'position' | 'pan' | 'tilt' | 'roll' | 'focalLength'>;

const SAME_TIME = 1e-6;
/** A move that starts within this of the camera starts from the camera: a step aside, or down to the knee. */
const STARTS_NEAR_M = 1.5;
/** The shortest time the engine lets a camera travel in (engine/evaluate.ts). */
const TRAVEL_MIN_S = 0.001;

/** The short way from one angle to another, with its sign. */
export const cameraTurn = (a: number, b: number): number => Math.atan2(Math.sin(b - a), Math.cos(b - a));

const apart = (a: Pose, b: Pose): number => Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z);

/** The camera its keys alone make: no sway of its rig, no shake, no aim lock, and no vehicle under it. */
export function keyedCamera(shot: Shot, marks: CameraMark[] = shot.camera.marks): (t: number) => CameraState {
  const evaluator = keyedEvaluator(shot, marks);
  return (t) => evaluator.evaluate(t, false).camera;
}

function keyedEvaluator(shot: Shot, marks: CameraMark[]): ShotEvaluator {
  const nothing = { id: '', name: '', entities: [], blocking: [] } as unknown as Scene;
  const camera: Shot['camera'] = { ...shot.camera, marks, rig: 'sticks', rigIntensity: 0, mountEntityId: undefined, trackEntityId: undefined };
  return new ShotEvaluator(nothing, { ...shot, camera });
}

const turnsHalfRound = (a: Pose, b: Pose): boolean =>
  Math.max(Math.abs(cameraTurn(a.pan, b.pan)), Math.abs(cameraTurn(a.tilt, b.tilt)), Math.abs(cameraTurn(a.roll, b.roll))) > Math.PI - 1e-6;

function keyOf(pose: Pose, time: number): CameraMark {
  const { position, pan, tilt, roll, focalLength } = pose;
  return { id: '', time, hold: 0, easeIn: 0, easeOut: 0, position: { ...position }, pan, tilt, roll, focalLength };
}

/** The last frame of a shot before a moment: no frame falls between a key on it and one at the moment. */
const frameBefore = (t: number, fps: number): number => Math.max(0, (Math.ceil((t - 2 * SAME_TIME) * fps) - 1) / fps);

/** The move from where the camera is: what its first key is off by fades out over the first half of it. */
function startedFrom(is: Pose, moved: CameraMark[], from: number, to: number, focal: { min: number; max: number }): CameraMark[] {
  const first = moved[0]!;
  const by = {
    x: is.position.x - first.position.x,
    y: is.position.y - first.position.y,
    z: is.position.z - first.position.z,
    pan: cameraTurn(first.pan, is.pan),
    tilt: cameraTurn(first.tilt, is.tilt),
    roll: cameraTurn(first.roll, is.roll),
    focalLength: is.focalLength - first.focalLength,
  };
  return moved.map((key, index) => {
    const left = Math.max(0, 1 - (key.time - from) / ((to - from) / 2));
    if (left === 0) return key;
    const { x, y, z } = key.position;
    return {
      ...key,
      // The camera is already going as the move begins, or is at rest: neither is for this key to ease.
      easeIn: index === 0 ? 0 : key.easeIn,
      // Never lower than both the move and the camera were: neither was under the ground.
      position: { x: x + by.x * left, y: Math.max(y + by.y * left, Math.min(y, first.position.y, is.position.y)), z: z + by.z * left },
      pan: key.pan + by.pan * left,
      tilt: Math.min(Math.PI / 2, Math.max(-Math.PI / 2, key.tilt + by.tilt * left)),
      roll: key.roll + by.roll * left,
      focalLength: Math.min(focal.max, Math.max(focal.min, key.focalLength + by.focalLength * left)),
    };
  });
}

/** A move in a window of 0.4 s can have two of its keys at one moment, but for the last binary figure of it: they are one key. */
function withoutTwins(moved: CameraMark[]): CameraMark[] {
  const keys: CameraMark[] = [];
  moved.forEach((key, index) => {
    const before = keys.at(-1);
    if (!before || key.time - before.time >= TRAVEL_MIN_S) keys.push(key);
    // Come to as the first of them is, and left as the second is.
    else keys[keys.length - 1] = { ...before, time: index === moved.length - 1 ? key.time : before.time, hold: key.hold, easeOut: key.easeOut };
  });
  return keys;
}

/**
 * The keys of a shot's camera with a move put in a window of it. `moved` is the move, as this shot
 * stores its keys, from the window's first second to its last.
 */
export function cameraMoveInWindow(shot: Shot, from: number, to: number, moved: CameraMark[], focal: { min: number; max: number }): CameraMark[] {
  moved = withoutTwins(moved);
  const marks = [...shot.camera.marks].sort((a, b) => a.time - b.time);
  const evaluator = keyedEvaluator(shot, marks);
  const was = (t: number): CameraState => evaluator.evaluate(t, false).camera;
  // How the camera came to a key, kept with it: the leg to it plays as it did, whatever is at its ends now.
  const cameAsItDid = (mark: CameraMark, at = mark.time): CameraMark => {
    const travel = evaluator.cameraTravelAt(at);
    return travel ? { ...mark, partOf: travel } : mark;
  };
  const flows = shot.camera.path === 'flow';
  const after = marks.filter((mark) => mark.time > to + SAME_TIME);
  if (flows) {
    // A flowing camera goes through its next key as fast as what is on both sides of it says: so the
    // leg after it is kept. So is half a turn, which goes round the way its angle was counted from the first key on.
    for (let i = after.length - 1; i > 0; i--) if (i === 1 || turnsHalfRound(after[i - 1]!, after[i]!)) after[i] = cameAsItDid(after[i]!);
  }
  // The engine gives any travel a millisecond: a move that ends nearer to its next key would have it come late.
  const ends = Math.min(to, (after[0]?.time ?? Infinity) - TRAVEL_MIN_S);
  if (ends < to) moved = moved.map((key) => ({ ...key, time: from + ((key.time - from) * (ends - from)) / (to - from) }));
  // A move from the shot's first second has nothing before it to go on from.
  if (from <= SAME_TIME) return [...moved, ...after];
  const at = cameraMoveStart(shot, from);
  const before = marks.filter((mark) => mark.time < from - SAME_TIME);
  if (before.length === 0) before.push(keyOf(was(0), 0));
  const latest = before[before.length - 1]!;
  const is = was(at);
  const near = apart(is, moved[0]!) <= STARTS_NEAR_M;
  let into = near ? startedFrom(is, moved, from, to, focal) : moved;
  let parted = false;
  if (near && at === from) {
    // The move opens on the way to a key, or on one, which was come to with an ease of its own.
    const stood = marks.find((mark) => Math.abs(mark.time - from) <= SAME_TIME);
    const opens = cameAsItDid({ ...into[0]!, easeIn: stood?.easeIn ?? 0 }, stood?.time);
    parted = opens.partOf !== undefined;
    into = [opens, ...into.slice(1)];
  } else if (!near) {
    // Elsewhere, it is where it was to its last frame there, and on the next one the move has begun.
    const last = Math.min(at, frameBefore(from, shot.fps));
    if (last > latest.time + SAME_TIME) {
      const leaves = cameAsItDid(keyOf(was(last), last));
      parted = leaves.partOf !== undefined;
      into = [leaves, ...into];
    }
  }
  // The camera stood at the key before, or is cut away from on it: the leg to that one is what has a new neighbour.
  if (flows && !parted && before.length > 1) before[before.length - 1] = cameAsItDid(latest);
  return [...before, ...into, ...after];
}

/** A key that is no part of any travel. */
export function withoutTravel(mark: CameraMark): CameraMark {
  const alone = { ...mark };
  delete alone.partOf;
  return alone;
}

/** The keys as they are stored: one that is no longer a part of the travel it was put into says so no more. */
export function withoutSpentTravels(marks: readonly CameraMark[], path: Shot['camera']['path']): CameraMark[] {
  const sorted = [...marks].sort((a, b) => a.time - b.time);
  if (!sorted.some((mark) => mark.partOf)) return sorted;
  const travels = cameraTravels(sorted, path);
  return sorted.map((mark, index) => (!mark.partOf || travels[index - 1] ? mark : withoutTravel(mark)));
}

/**
 * The moment a move from `from` finds the camera at: that one, or the last before a jump the camera
 * makes there now, between one frame and the next. The jump belonged to the move that this one takes
 * the place of.
 */
export function cameraMoveStart(shot: Shot, from: number): number {
  const latest = [...shot.camera.marks].sort((a, b) => a.time - b.time).filter((mark) => mark.time < from - SAME_TIME).at(-1);
  return latest && latest.time > frameBefore(from, shot.fps) - SAME_TIME && apart(latest, keyedCamera(shot)(from)) > STARTS_NEAR_M ? latest.time : from;
}

/** How far a key's listed values are from the stored ones at the most (layout-agent-view.ts): a millimetre or millisecond, and a tenth of a degree or of a millimetre of lens. */
const LISTED = { fine: 0.0006, tenth: 0.0501 };

/**
 * A shot's new keys, where some of them are its old ones as they were listed to an agent, which
 * sends the whole list back to change one. Rounded, a key put into a travel would lie beside it: so
 * where the key that travel comes from is among them too, both are taken as they are stored.
 */
export function withListedTravels(stored: readonly CameraMark[], marks: CameraMark[]): CameraMark[] {
  const near = (a: number, b: number, most: number): boolean => Math.abs(a - b) <= most;
  const degrees = (a: number, b: number): number => (cameraTurn(a, b) * 180) / Math.PI;
  const isListed = (key: CameraMark, was: CameraMark): boolean =>
    [[key.time, was.time], [key.hold, was.hold], [key.easeIn, was.easeIn], [key.easeOut, was.easeOut], [key.position.x, was.position.x], [key.position.y, was.position.y], [key.position.z, was.position.z]].every(([a, b]) => near(a!, b!, LISTED.fine)) &&
    near(key.focalLength, was.focalLength, LISTED.tenth) &&
    [degrees(key.pan, was.pan), degrees(key.tilt, was.tilt), degrees(key.roll, was.roll)].every((by) => near(by, 0, LISTED.tenth));
  const old = [...stored].sort((a, b) => a.time - b.time);
  const kept = [...marks];
  old.forEach((was, index) => {
    const from = old[index - 1];
    const at = kept.findIndex((key) => isListed(key, was));
    if (!was.partOf || !from || at < 1 || !isListed(kept[at - 1]!, from)) return;
    kept[at - 1] = { ...from };
    kept[at] = { ...was };
  });
  return kept;
}
