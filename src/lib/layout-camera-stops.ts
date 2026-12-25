/**
 * Where a camera that does not flow comes to a stop.
 *
 * A shot's camera either flows through its keys (`path: 'flow'`, which every shot made since
 * 2026-12-24 has) or stops at each one, as the engine always had it and as every older shot still
 * plays. The stop is easy to miss in the keys themselves, so the shot report says where it is.
 */

import type { CameraMark, Shot } from '@/vendor/blockout/engine/types';

/** Less than this between two keys is not a move, or not a turn or a zoom anyone would see stop. */
const MOVES_M = 0.05;
const TURNS_RAD = Math.PI / 180;
const ZOOMS_RATIO = 1.02;
/** Two keys nearer than this are a jump from one picture to another, and no movement that could stop: a frame at the slowest rate, and a little. */
const JUMP_S = 0.05;

/** The cosine of a way out that is as good as the way back in: a flowing camera keeps a twentieth of its speed there. */
const STRAIGHT_BACK = -0.95;

export interface LayoutCameraStops {
  /** Times of the middle keys where the camera itself halts, seconds. */
  halts: number[];
  /** Times of those where it travels on, and only its turn or its zoom halts. */
  turnHalts: number[];
}

/** The short way from one angle to another, with its sign. */
const turnBetween = (a: number, b: number): number => Math.atan2(Math.sin(b - a), Math.cos(b - a));

/** A key with a hold is a stop somebody asked for, and is not among them. */
export function layoutCameraStops(shot: Pick<Shot, 'camera'>): LayoutCameraStops {
  const stops: LayoutCameraStops = { halts: [], turnHalts: [] };
  const { camera } = shot;
  if (camera.path === 'flow') return stops;
  // A locked aim turns the camera whatever its keys say, and does not halt with them.
  const keysAim = camera.trackEntityId === undefined;
  const travels = (a: CameraMark, b: CameraMark): boolean =>
    Math.hypot(b.position.x - a.position.x, b.position.y - a.position.y, b.position.z - a.position.z) > MOVES_M;
  // Only a movement that goes on the same way is one a flowing camera would go through with. One that
  // turns back stops there on any path, and one that ends there while another begins has no speed to keep.
  const goesOn = (before: number, after: number, least: number): boolean => Math.abs(before) > least && Math.abs(after) > least && before * after > 0;
  const travelsOn = (a: CameraMark, b: CameraMark, c: CameraMark): boolean => {
    const [inX, inZ, outX, outZ] = [b.position.x - a.position.x, b.position.z - a.position.z, c.position.x - b.position.x, c.position.z - b.position.z];
    const [cameIn, goesOut] = [Math.hypot(inX, inZ), Math.hypot(outX, outZ)];
    return (
      (cameIn > MOVES_M && goesOut > MOVES_M && (inX * outX + inZ * outZ) / (cameIn * goesOut) > STRAIGHT_BACK) ||
      goesOn(b.position.y - a.position.y, c.position.y - b.position.y, MOVES_M)
    );
  };
  const turnsOn = (a: CameraMark, b: CameraMark, c: CameraMark): boolean =>
    (keysAim && (goesOn(turnBetween(a.pan, b.pan), turnBetween(b.pan, c.pan), TURNS_RAD) || goesOn(turnBetween(a.tilt, b.tilt), turnBetween(b.tilt, c.tilt), TURNS_RAD))) ||
    goesOn(turnBetween(a.roll, b.roll), turnBetween(b.roll, c.roll), TURNS_RAD) ||
    goesOn(Math.log(b.focalLength / a.focalLength), Math.log(c.focalLength / b.focalLength), Math.log(ZOOMS_RATIO));
  for (let i = 1; i < camera.marks.length - 1; i++) {
    const [before, key, after] = [camera.marks[i - 1]!, camera.marks[i]!, camera.marks[i + 1]!];
    if (key.hold > 0 || key.time - before.time < JUMP_S || after.time - key.time < JUMP_S) continue;
    if (travels(before, key) && travels(key, after) && (key.easeIn > 0 || key.easeOut > 0)) {
      if (travelsOn(before, key, after)) stops.halts.push(key.time);
    } else if (turnsOn(before, key, after)) stops.turnHalts.push(key.time);
  }
  return stops;
}
