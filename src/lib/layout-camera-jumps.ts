/**
 * Where a shot's camera jumps: it is somewhere else, looks elsewhere or has another lens within a
 * frame or three. In the clip that is a cut inside one shot, whoever wrote the keys for it.
 */

import { cameraTravels } from '@/vendor/blockout/engine/evaluate';
import type { CameraMark, Shot } from '@/vendor/blockout/engine/types';

import { cameraTurn } from './layout-camera-window';

/** Longer than this, in frames, it is a fast move: a whip pan, a crash in. */
const JUMP_FRAMES = 3.05;
/** The least anyone would see as a jump, and how fast it has to be: in metres, degrees and a lens's ratio (as a logarithm). */
const LEAST = { metres: 0.3, degrees: 10, lens: Math.log(1.15) };
const PER_SECOND = { metres: 7, degrees: 240, lens: Math.log(1.15) * 24 };
/** From one frame to the next it is a jump. Over two or three, among moves as fast, it is that much faster than they are. */
const ONE_FRAME = 1.05;
const STANDS_OUT = 3;
/** But not where a frame beside it goes on the same way (the cosine between the two, 45 degrees of a circle and no more) about as fast: a crash in, or once round, keyed frame by frame. */
const SAME_WAY = 0.7;

export interface LayoutCameraJump {
  /** The last second it is where it was, and the one at which it has landed. */
  from: number;
  t: number;
  metres: number;
  /** How far its picture turns. 0 where an aim lock turns the camera. */
  degrees: number;
  /** The lens before and after, millimetres. */
  lens: readonly [number, number];
}

interface Travel extends LayoutCameraJump {
  /** How many times faster than the slowest jump it is, in whichever of the three it is fastest. */
  fast: number;
  /** The way it goes and how fast, in all it does at once: the place, the turn and the lens, each in jumps. */
  way: readonly number[];
}

/** What to do about one, for whoever is told of it. */
export const LAYOUT_CAMERA_JUMP_WAY_OUT = 'a shot of its own for what follows avoids that';

const seconds = (t: number): string => `${Number(t.toFixed(2))}s`;

export function layoutCameraJumps(shot: Pick<Shot, 'camera' | 'fps'>): LayoutCameraJump[] {
  const { camera } = shot;
  const marks = [...camera.marks].sort((a, b) => a.time - b.time);
  // A locked aim turns the camera whatever its keys say.
  const aims = camera.trackEntityId === undefined;
  const travel = (a: CameraMark, b: CameraMark, from: number): Travel => {
    const metres = Math.hypot(b.position.x - a.position.x, b.position.y - a.position.y, b.position.z - a.position.z);
    const turned = aims ? Math.hypot(cameraTurn(a.pan, b.pan), cameraTurn(a.tilt, b.tilt)) : 0;
    const degrees = (Math.max(turned, Math.abs(cameraTurn(a.roll, b.roll))) * 180) / Math.PI;
    const zoom = Math.abs(Math.log(b.focalLength / a.focalLength));
    const span = Math.max(b.time - from, 0.001);
    const speed = (by: number, of: keyof typeof LEAST): number => (by > LEAST[of] ? by / span / PER_SECOND[of] : 0);
    const [pan, tilt, roll] = [aims ? cameraTurn(a.pan, b.pan) : 0, aims ? cameraTurn(a.tilt, b.tilt) : 0, cameraTurn(a.roll, b.roll)].map((by) => (by * 180) / Math.PI / PER_SECOND.degrees);
    const place = [b.position.x - a.position.x, b.position.y - a.position.y, b.position.z - a.position.z].map((by) => by / PER_SECOND.metres);
    const way = [...place, pan!, tilt!, roll!, Math.log(b.focalLength / a.focalLength) / PER_SECOND.lens].map((by) => by / span);
    return { from, t: b.time, metres, degrees, lens: [a.focalLength, b.focalLength], fast: Math.max(speed(metres, 'metres'), speed(degrees, 'degrees'), speed(zoom, 'lens')), way };
  };
  const longest = JUMP_FRAMES / shot.fps;
  const jumps: LayoutCameraJump[] = [];
  const add = ({ from, t, metres, degrees, lens }: Travel): void => void jumps.push({ from, t, metres, degrees, lens });
  const travels = cameraTravels(marks, camera.path);
  // A hold leaves the camera a tenth of a second to travel in, however long it is (engine/evaluate.ts).
  const legs = marks.slice(1).map((to, index) => {
    const from = marks[index]!;
    const leg = travel(from, to, Math.min(from.time + from.hold, Math.max(from.time, to.time - 0.1)));
    // The first frame or two of a longer travel are a part of it, however fast it goes.
    const whole = travels[index];
    return whole && whole.to.time - whole.from.time > longest ? { ...leg, fast: 0 } : leg;
  });
  const goesOn = (one: Travel, other: Travel | undefined): boolean => {
    if (!other) return false;
    const [a, b] = [Math.hypot(...one.way), Math.hypot(...other.way)];
    return Math.max(a, b) < STANDS_OUT * Math.min(a, b) && one.way.reduce((sum, by, index) => sum + by * other.way[index]!, 0) >= SAME_WAY * a * b;
  };
  for (let start = 0; start < legs.length; start++) {
    if (legs[start]!.fast < 1) continue;
    let end = start;
    while (end + 1 < legs.length && legs[end + 1]!.fast >= 1) end++;
    if (legs[end]!.t - legs[start]!.from <= longest) {
      // Several keys inside one jump are still one jump.
      const whole = travel(marks[start]!, marks[end + 1]!, legs[start]!.from);
      if (whole.fast >= 1) {
        // Hardly over the least, and the end of a move as fast that is hardly under it.
        if (!goesOn(whole, legs[start - 1]) && !goesOn(whole, legs[end + 1])) add(whole);
      }
      // There and back again, from one frame to the next, is a flash of another picture.
      else for (const leg of legs.slice(start, end + 1)) if ((leg.t - leg.from) * shot.fps <= ONE_FRAME) add(leg);
    } else {
      for (let i = start; i <= end; i++) {
        const beside = Math.max(legs[i - 1]?.fast ?? 0, legs[i + 1]?.fast ?? 0);
        const frames = (legs[i]!.t - legs[i]!.from) * shot.fps;
        const inARow = goesOn(legs[i]!, legs[i - 1]) || goesOn(legs[i]!, legs[i + 1]);
        if ((frames <= ONE_FRAME && !inARow) || (frames <= JUMP_FRAMES && legs[i]!.fast >= STANDS_OUT * beside)) add(legs[i]!);
      }
    }
    start = end;
  }
  return jumps;
}

/** How far one goes: "25 m", or what else changes where the camera stays in its place. */
function far({ metres, degrees, lens }: LayoutCameraJump): string {
  if (metres > LEAST.metres) return `jumps ${metres < 10 ? Number(metres.toFixed(1)) : Math.round(metres)} m`;
  if (degrees > LEAST.degrees) return `jumps round by ${Math.round(degrees)} degrees`;
  return `jumps from a ${Math.round(lens[0])} mm lens to ${Math.round(lens[1])} mm`;
}

/** "the camera jumps 25 m at 3s and 3.4 m at 6s": null where it does not jump. */
export function layoutCameraJumpWords(jumps: readonly LayoutCameraJump[], named: number): string | null {
  if (jumps.length === 0) return null;
  const said = jumps.slice(0, named).map((jump) => `${far(jump)} at ${seconds(jump.t)}`);
  const left = jumps.length - said.length;
  return `the camera ${said.join(', ')}${left > 0 ? ` and ${left} more ${left === 1 ? 'time' : 'times'}` : ''}, as a cut does`;
}
