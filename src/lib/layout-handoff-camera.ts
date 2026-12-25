/** What the camera does through a shot, in words, for a model that is not shown the clip. */

import type { CameraState } from '@/vendor/blockout/engine/types';

import { secondsWords, type LayoutShotView } from './layout-handoff-view';
import { cameraBasis } from './layout-shot-report';

const DEGREES = 180 / Math.PI;
/** Less than this between two keys is a camera that holds still. */
const STILL = { metres: 0.15, degrees: 3, lensMm: 1.5 };
/** Stretches told one by one; a camera with more keys is told by its first and last. */
const MOST_LEGS = 4;

const turn = (from: number, to: number): number => {
  const degrees = ((((to - from) * DEGREES) % 360) + 540) % 360 - 180;
  return Math.round(degrees);
};
const round = (metres: number): string => String(metres < 10 ? Math.round(metres * 10) / 10 : Math.round(metres));

interface Leg {
  from: number;
  to: number;
}

function moveWords(view: LayoutShotView, { from, to }: Leg): string | null {
  const [a, b]: [CameraState, CameraState] = [view.at(from).camera, view.at(to).camera];
  const { forward, right } = cameraBasis(a.pan, 0, 0);
  const moved = { x: b.position.x - a.position.x, y: b.position.y - a.position.y, z: b.position.z - a.position.z };
  const ahead = moved.x * forward.x + moved.z * forward.z;
  const side = moved.x * right.x + moved.z * right.z;
  const straight = Math.hypot(ahead, side, moved.y);
  // The way it went, which is longer than the straight line where the camera goes round something.
  const metres = Array.from({ length: 20 }, (_, step) => {
    const [p, q] = [view.at(from + ((to - from) * step) / 20).camera.position, view.at(from + ((to - from) * (step + 1)) / 20).camera.position];
    return Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
  }).reduce((sum, step) => sum + step, 0);
  const pan = turn(a.pan, b.pan);
  const tilt = turn(a.tilt, b.tilt);
  const zoom = b.focalLength - a.focalLength;
  const pace = metres / Math.max(0.1, to - from);
  const adverb = pace < 0.7 ? 'slowly ' : pace > 3 ? 'fast ' : '';
  const parts: string[] = [];
  const locked = view.shot.camera.trackEntityId;
  // Turning against its own travel is going round what it looks at.
  const arcs = Math.abs(side) >= 0.8 && Math.abs(pan) >= 20 && Math.sign(pan) === Math.sign(side);
  if (straight >= STILL.metres && arcs) {
    parts.push(`${adverb}circles to the ${side > 0 ? 'right' : 'left'}, ${round(metres)} m round`);
  } else if (straight >= STILL.metres) {
    const ways = [
      Math.abs(ahead) >= straight * 0.3 ? (ahead > 0 ? 'pushes forward' : 'pulls back') : '',
      Math.abs(side) >= straight * 0.3 ? `slides to the ${side > 0 ? 'right' : 'left'}` : '',
      Math.abs(moved.y) >= straight * 0.3 ? (moved.y > 0 ? 'rises' : 'sinks') : '',
    ].filter(Boolean);
    parts.push(`${adverb}${ways.join(' and ')}, ${round(metres)} m`);
  }
  if (!locked && !arcs) {
    if (Math.abs(pan) >= STILL.degrees) parts.push(`turns ${Math.abs(pan)}° to the ${pan > 0 ? 'left' : 'right'}`);
    if (Math.abs(tilt) >= STILL.degrees) parts.push(`tilts ${tilt > 0 ? 'up' : 'down'} ${Math.abs(tilt)}°`);
  }
  if (Math.abs(zoom) >= STILL.lensMm) parts.push(`zooms ${zoom > 0 ? 'in' : 'out'} from ${Math.round(a.focalLength)} to ${Math.round(b.focalLength)} mm`);
  return parts.length > 0 ? parts.join(', ') : null;
}

/** One paragraph with no heading: "The camera slowly pushes forward, 3 m, from 0 to 10 s." */
export function cameraWords(view: LayoutShotView): string {
  const { camera, duration } = view.shot;
  const times = [...camera.marks].sort((a, b) => a.time - b.time);
  const moving = camera.rig === 'carMount' && camera.mountEntityId !== undefined;
  let legs: Leg[] = times.slice(1).map((mark, index) => ({ from: times[index]!.time + times[index]!.hold, to: Math.min(mark.time, duration) }));
  if (legs.length > MOST_LEGS) legs = [{ from: 0, to: duration }];
  const told = legs.filter((leg) => leg.to > leg.from).flatMap((leg) => {
    const words = moving ? null : moveWords(view, leg);
    return words ? [{ ...leg, words }] : [];
  });
  const sentences: string[] = [];
  if (moving) sentences.push(`The camera is fixed to ${view.nameOf(camera.mountEntityId!)} and rides with it`);
  else if (told.length === 0) sentences.push(camera.trackEntityId ? 'The camera stays in its place' : 'The camera is still');
  for (const [index, leg] of told.entries()) {
    const whole = leg.from <= 0.1 && leg.to >= duration - 0.1;
    sentences.push(`${index === 0 ? 'The camera' : 'Then it'} ${leg.words}, ${whole ? 'over the whole shot' : `from ${secondsWords(leg.from)} to ${secondsWords(leg.to)} s`}`);
  }
  if (camera.trackEntityId) sentences.push(`It keeps ${view.nameOf(camera.trackEntityId)} in its aim`);
  if (camera.rig === 'handheld') sentences.push('Handheld, with a natural shake');
  return `${sentences.join('. ')}.`;
}
