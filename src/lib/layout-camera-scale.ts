/**
 * The engine's camera moves are written for a subject the size of a person or a car: an orbit is a
 * few metres out, a crane rises to eight. Round a giant that is inside its shin. So for a thing with
 * a size of its own (`isSizedThing`) a move is made in a world shrunk, or grown, until the thing is
 * an ordinary size, and what it gives is put back at the real one.
 */

import type { CameraMarkSpec, CameraMoveContext } from '@/vendor/blockout/engine/camera-moves';
import type { Entity } from '@/vendor/blockout/engine/types';

import { aimAngles } from './layout-camera-framing';
import { isSizedThing, layoutEntityReach, timesOrdinary } from './layout-entity-size';

/** A camera nearer than this, in a person's size, is too near to begin a move from; and where it is then put. */
const NEAREST_START_M = 1.6;
const START_M = 4;

/** Runs a move round a subject at the subject's own scale. */
export function moveAtSubjectScale(entity: Entity, context: CameraMoveContext, generate: (context: CameraMoveContext) => CameraMarkSpec[]): CameraMarkSpec[] {
  if (!isSizedThing(entity)) return generate(context);
  const by = timesOrdinary(entity);
  const origin = context.subjectAt(0);
  const shrunk = <P extends { x: number; y: number; z: number }>(place: P): P => ({ ...place, x: (place.x - origin.x) / by, y: place.y / by, z: (place.z - origin.z) / by });
  const grown = ({ x, y, z }: { x: number; y: number; z: number }) => ({ x: x * by + origin.x, y: y * by, z: z * by + origin.z });
  const subjectHeight = context.subjectHeight / by;
  let camera = shrunk(context.camera);
  const away = Math.hypot(camera.x, camera.z);
  if (away < NEAREST_START_M + layoutEntityReach(entity) / by) {
    const [x, z] = away < 1e-3 ? [-Math.sin(origin.heading), -Math.cos(origin.heading)] : [camera.x / away, camera.z / away];
    const out = START_M + layoutEntityReach(entity) / by;
    const at = { x: x * out, y: origin.y / by + subjectHeight * 0.5, z: z * out };
    const { pan, tilt } = aimAngles(at, { x: 0, y: origin.y / by + subjectHeight * 0.5, z: 0 });
    camera = { ...camera, ...at, pan, tilt };
  }
  // Where a key looks is worked out where it will stand: in the real world, at the thing's real size.
  const composedAt = context.composedAt && ((from: Parameters<typeof grown>[0], t: number, focalLength: number) => context.composedAt!(grown(from), t, focalLength));
  const marks = generate({ ...context, subjectAt: (t) => shrunk(context.subjectAt(t)), subjectHeight, camera, composedAt });
  return marks.map((mark) => ({ ...mark, position: grown(mark.position) }));
}
