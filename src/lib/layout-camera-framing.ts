/**
 * Where to put the camera to frame subjects at a shot size, an angle and a height.
 *
 * The two-shot, over-the-shoulder and top-down rules follow Blockout's editor
 * (`applyFraming` in its `src/renderer/viewport/SceneManager.ts`, by Sam Wasserman, Apache-2.0; see
 * docs/third-party-notices.md), rewritten as plain maths with no three.js and no selection: the
 * subjects are named by id. The distance for a named shot size is the engine's own `frameSubject`.
 * Named angles (front, three-quarter, side, back) and heights (eye, low, high) are ours.
 */

import { assetSpec } from '@/vendor/blockout/engine/assets';
import { ASPECT_RATIOS, frameSubject, verticalFov } from '@/vendor/blockout/engine/camera';
import { ShotEvaluator, drawnEnds } from '@/vendor/blockout/engine/evaluate';
import { headingOf } from '@/vendor/blockout/engine/path';
import type { Entity, EntityState, Scene, Shot, ShotSizeId, ShotState, V3 } from '@/vendor/blockout/engine/types';

import { LAYOUT_LIMITS as LIMITS } from './layout-doc-limits';
import { hasFace } from './layout-face';
import { isSizedThing, layoutEntityReach, timesAsTall, timesOrdinary } from './layout-entity-size';
import { drawnHeight, drawnPerson, type DrawnPerson } from './layout-drawn-head';
import { add, hasMannequinRig, sub, times } from './layout-mannequin';

const DEG = Math.PI / 180;

export interface LayoutFramingRequest {
  subjectIds: string[];
  size?: ShotSizeId;
  angle?:
    'front' | 'three_quarter_left' | 'three_quarter_right' | 'left' | 'right' | 'back' | 'over_shoulder' | 'top_down';
  height?: 'eye' | 'low' | 'high';
  atS?: number;
  focalLengthMm?: number;
}

export interface LayoutCameraPose {
  position: V3;
  pan: number;
  tilt: number;
  focal: number;
}

/** A framing that cannot be made, with the field of the request that is at fault. */
export class LayoutFramingError extends Error {
  constructor(
    message: string,
    readonly path: string,
  ) {
    super(message);
  }
}

/** Pan and tilt, in radians, that point a camera at `target` from `from`, by the engine's rule. */
export function aimAngles(from: V3, target: V3): { pan: number; tilt: number } {
  const dx = target.x - from.x;
  const dy = target.y - from.y;
  const dz = target.z - from.z;
  const flat = Math.hypot(dx, dz);
  return { pan: headingOf({ x: dx, y: 0, z: dz }), tilt: Math.atan2(dy, Math.max(flat, 1e-4)) };
}

/** The lens the camera has at time t: the last key at or before it, else the first key, else 35 mm. */
export function focalLengthAt(shot: Shot, t: number): number {
  const marks = [...shot.camera.marks].sort((a, b) => a.time - b.time);
  let focal = 35;
  for (const mark of marks) if (mark.time <= t + 1e-9) focal = mark.focalLength;
  if (marks.length > 0 && marks[0]!.time > t) focal = marks[0]!.focalLength;
  return focal;
}

/** Turn from the group's facing to the camera's side, degrees; positive is toward the subject's left. */
const ANGLE_TURN_DEG: Record<string, number> = {
  front: 0,
  three_quarter_left: 45,
  left: 90,
  back: 180,
  right: -90,
  three_quarter_right: -45,
};

/**
 * How far outside a long subject's reach the camera is kept, and the sizes that show the whole of
 * it. A person's reach is a rough standing room, wider than the body, and a close-up of a face is
 * rightly inside it: only a subject that reaches further than a metre is stood clear of.
 */
const LONG_SUBJECT_REACH_M = 1;
const CLEAR_OF_SUBJECT_M = 0.3;
/** Longer than a person stands wide, for its own height where it is a toy. */
const isLong = ({ reach, timesAsTall: times }: { reach: number; timesAsTall: number }): boolean => reach > LONG_SUBJECT_REACH_M * Math.min(1, times);
const WHOLE_SUBJECT_SIZES: ReadonlySet<ShotSizeId> = new Set(['EWS', 'WS', 'FS']);

/**
 * How far below the crown the middle of a face is, as a share of the person's height. An extreme
 * close-up is of the top twelfth of a body, which of a head with a face is its forehead: there it is
 * of the eyes and the mouth.
 */
const FACE_BELOW_CROWN = 0.083;
/** How wide that is, from eye to eye and a little more: a tall picture that has less of it cuts both eyes. */
const FACE_ACROSS = 0.068;
/** The same of a whole head, in its own width. */
const AROUND_A_HEAD = 1.05;

/** Sizes that are of a head, or of a head and what is under it. */
const HEAD_SIZES: ReadonlySet<ShotSizeId> = new Set(['MS', 'MCU', 'CU', 'ECU']);
/** The face of somebody laid down that looks up is seen from at least this far above, degrees: level with it there is only its chin. */
const OVER_A_FACE_THAT_LOOKS_UP_DEG = 50;
/** It looks up from here: the share of the way it looks that is upward. */
const LOOKS_UP = 0.5;

/** What of `way` is across a view along `view`, a unit vector: nothing of it is toward the camera or away. */
const asideFrom = (view: V3, way: V3): V3 => add(way, times(view, -(way.x * view.x + way.y * view.y + way.z * view.z)));

/**
 * How high somebody reaches who is framed with others: one alone is followed to where their head is,
 * and a picture of two who sit has to be of two who sit. Whoever lies counts as when they stand, or
 * the picture would be of the ground around them.
 */
function heightAmongOthers(entity: Entity, state: EntityState): number {
  const drawn = drawnPerson(entity, state);
  return drawn && !drawn.stands && !drawn.laidDown ? drawn.crown.y - state.position.y : drawnHeight(entity);
}

/**
 * The middle of a person as they are drawn, and the way from their feet to their crown. Null for
 * anything else. It is what a lock goes by (`drawnEnds`), which keeps to the foot they stand on:
 * between both feet, as `drawnPerson` has it, the middle goes up with every kick.
 */
function bodyAsDrawn(entity: Entity, state: EntityState): { middle: V3; length: V3 } | null {
  if (!hasMannequinRig(entity.assetId)) return null;
  const { crown, feet } = drawnEnds(entity, state);
  return { middle: add(state.position, times(add(crown, feet), 0.5)), length: sub(crown, feet) };
}

/**
 * Where the scene's entities and the shot's camera are at a moment. A caller that has already
 * worked the scene's movement out passes its own, so a framing does not work it out again.
 */
export type LayoutSceneReader = (t: number) => Pick<ShotState, 'entities' | 'camera'>;

/** The lowest a camera is put, beside things of an ordinary size. */
const LOWEST_M = 0.1;
/** The lowest a camera is put in a scene: down with the smallest thing that stands in it. */
export const lowestCameraY = (scene: Pick<Scene, 'entities'>): number =>
  Math.max(LIMITS.cameraYMinM, LOWEST_M * Math.min(1, ...scene.entities.map(timesOrdinary)));

/** A camera's height kept to what one may have in its scene. */
export function clampCameraHeight(scene: Pick<Scene, 'entities'>, y: number): number {
  return Math.min(LIMITS.cameraYMaxM, Math.max(lowestCameraY(scene), y));
}

/**
 * The pose that frames the subjects, in the world. A camera that rides a vehicle stores its keys
 * as offsets from it: turning this pose into such a key is the caller's (layout-ops.ts).
 */
export function frameSubjectsPose(
  scene: Scene,
  shot: Shot,
  request: LayoutFramingRequest,
  read: LayoutSceneReader = (time) => new ShotEvaluator(scene, shot).evaluate(time),
): LayoutCameraPose {
  const t = Math.min(request.atS ?? 0, shot.duration);
  const state = read(t);
  const subjects = request.subjectIds.map((subjectId) => {
    const entity = scene.entities.find((candidate) => candidate.id === subjectId);
    if (!entity) throw new LayoutFramingError(`no entity "${subjectId}" in scene "${scene.id}"`, 'subjectIds');
    const evaluated = state.entities.find((candidate) => candidate.entityId === subjectId);
    const pos = evaluated?.position ?? entity.transform.position;
    return {
      pos,
      heading: evaluated?.heading ?? entity.transform.rotationY,
      face: hasFace(entity.assetId),
      drawn: (): DrawnPerson | null => (evaluated ? drawnPerson(entity, evaluated) : null),
      body: () => (evaluated ? bodyAsDrawn(entity, evaluated) : null),
      height: request.subjectIds.length > 1 && evaluated ? heightAmongOthers(entity, evaluated) : drawnHeight(entity),
      // How far the subject reaches from its centre on the ground (a car's half length).
      reach: isSizedThing(entity) ? layoutEntityReach(entity) : assetSpec(entity.assetId).footprint * entity.transform.scale,
      sized: isSizedThing(entity),
      times: timesOrdinary(entity),
      timesAsTall: timesAsTall(entity),
    };
  });
  const focal = request.focalLengthMm ?? focalLengthAt(shot, t);
  const sensor = shot.camera.sensorId;
  const aspect = shot.aspect;
  const size: ShotSizeId = request.size ?? 'MS';
  const angle = request.angle ?? 'front';
  const tallest = Math.max(...subjects.map((subject) => subject.height));
  // The room left round them is written for people. Round a giant or a toy it is theirs.
  const tall = subjects.find((subject) => subject.height === tallest)!.timesAsTall;
  const room = subjects.some((subject) => subject.sized) ? Math.max(tall, Math.min(1, ...subjects.map((subject) => subject.reach))) : 1;
  const mid = {
    x: subjects.reduce((sum, subject) => sum + subject.pos.x, 0) / subjects.length,
    y: Math.min(...subjects.map((subject) => subject.pos.y)),
    z: subjects.reduce((sum, subject) => sum + subject.pos.z, 0) / subjects.length,
  };

  if (angle === 'over_shoulder') {
    if (subjects.length !== 2) {
      throw new LayoutFramingError('over_shoulder needs exactly two subjects: [near, far]', 'subjectIds');
    }
    const near = subjects[0]!;
    const far = subjects[1]!;
    let bx = near.pos.x - far.pos.x;
    let bz = near.pos.z - far.pos.z;
    const length = Math.hypot(bx, bz);
    if (length < 1e-6) {
      bx = 0;
      bz = 1;
    } else {
      bx /= length;
      bz /= length;
    }
    // Upstream's numbers: 0.75 m behind the near subject, 0.45 m aside, at 0.92 of its height. For
    // one of another size as much of theirs, and behind the whole of something long.
    const side = { x: bz, z: -bx };
    const behind = Math.max(0.75 * near.times, near.sized ? near.reach * 1.15 : 0);
    const aside = 0.45 * near.times;
    // High enough that the near one's shoulder is under the line to the face of somebody lower, a child for one.
    const share = behind / (behind + Math.max(length, 1e-6));
    const over = (near.pos.y + near.height * 0.88 - (far.pos.y + far.height * 0.88) * share) / (1 - share);
    const position = {
      x: near.pos.x + bx * behind + side.x * aside,
      y: clampCameraHeight(scene, Math.max(near.pos.y + near.height * 0.92, Math.min(over, near.pos.y + near.height * 1.4))),
      z: near.pos.z + bz * behind + side.z * aside,
    };
    const look = { x: far.pos.x, y: far.pos.y + far.height * 0.88, z: far.pos.z };
    return { position, ...aimAngles(position, look), focal };
  }

  if (angle === 'top_down') {
    let span = 3 * room;
    for (const subject of subjects) {
      // A long subject is seen from end to end: its reach is added to where its middle stands.
      const long = isLong(subject) ? subject.reach : 0;
      span = Math.max(span, (Math.hypot(subject.pos.x - mid.x, subject.pos.z - mid.z) + long) * 2 + 2 * room);
    }
    // The narrower way of the frame is the one a group has to fit: across it in 9:16, down it in 16:9.
    const halfFov = Math.tan(verticalFov(sensor, focal, aspect) / 2) * Math.min(1, ASPECT_RATIOS[aspect]);
    // And over the tallest of them, not inside it.
    let height = Math.max(4 * room, span / 2 / halfFov + room, tallest + 2 * room);
    let lens = focal;
    // A camera has a ceiling. Where the group is too wide to see from under it with this lens, a
    // wider lens is used from the ceiling (the tangent of half the view is in inverse proportion
    // to the focal length); where no lens is wide enough, the framing cannot be made.
    const ceiling = LIMITS.cameraYMaxM - mid.y;
    if (height > ceiling) {
      lens = (focal * (ceiling - 1)) / (height - 1);
      height = ceiling;
      if (lens < LIMITS.focalMinMm || ceiling < 4) {
        throw new LayoutFramingError(
          `these subjects are ${Math.round(span - 2)} m apart, too far to see together from above; frame fewer of them`,
          'subjectIds',
        );
      }
    }
    return {
      position: { x: mid.x, y: mid.y + height, z: mid.z + 0.01 * Math.min(1, room) },
      pan: subjects[0]!.heading,
      tilt: -Math.PI / 2 + 0.001,
      focal: lens,
    };
  }

  // One person whose head is not where a standing one is, is framed by where it is.
  const drawn = subjects.length === 1 && HEAD_SIZES.has(size) ? subjects[0]!.drawn() : null;
  const head = drawn?.stands ? null : drawn;
  const asked = request.height === 'low' ? -20 : request.height === 'high' ? 30 : 0;
  const elevation = (head?.laidDown && head.ahead.y > LOOKS_UP ? Math.max(asked, OVER_A_FACE_THAT_LOOKS_UP_DEG) : asked) * DEG;
  // Distance for the size (the engine's frameSubject), widened to fit a group's span (upstream's two-shot).
  const framing = frameSubject(size, tallest, sensor, focal, aspect);
  let distance = framing.distance;
  // Facing direction: the subject's own heading for one; across the line between them for more.
  let fx = 0;
  let fz = 0;
  for (const subject of subjects) {
    fx += -Math.sin(subject.heading);
    fz += -Math.cos(subject.heading);
  }
  if (subjects.length >= 2) {
    const first = subjects[0]!;
    const last = subjects[subjects.length - 1]!;
    let ax = last.pos.x - first.pos.x;
    let az = last.pos.z - first.pos.z;
    const axisLength = Math.hypot(ax, az);
    if (axisLength < 1e-6) {
      ax = 1;
      az = 0;
    } else {
      ax /= axisLength;
      az /= axisLength;
    }
    let px = az;
    let pz = -ax;
    const facingDot = px * fx + pz * fz;
    // When the group faces along the line (or at each other), stay on the camera's current side
    // of it, as upstream's two-shot does: the 180-degree rule.
    const camera = state.camera.position;
    const sideDot = (camera.x - mid.x) * px + (camera.z - mid.z) * pz;
    if (Math.abs(facingDot) < 0.2 ? sideDot < 0 : facingDot < 0) {
      px = -px;
      pz = -pz;
    }
    fx = px;
    fz = pz;
    let span = 0;
    for (const subject of subjects) {
      span = Math.max(span, Math.abs((subject.pos.x - mid.x) * ax + (subject.pos.z - mid.z) * az) * 2);
    }
    span += 1.6 * room;
    const halfHorizontal = Math.tan(verticalFov(sensor, focal, aspect) / 2) * ASPECT_RATIOS[aspect];
    distance = Math.max(distance, span / 2 / halfHorizontal, 1.5 * room);
    // And clear of a long subject among them, as for one alone: from the group's middle that is
    // as far as its own middle, and then its corners.
    for (const subject of subjects) {
      if (!isLong(subject)) continue;
      const off = Math.hypot(subject.pos.x - mid.x, subject.pos.z - mid.z);
      distance = Math.max(distance, (off + subject.reach * Math.SQRT2 + CLEAR_OF_SUBJECT_M * Math.min(1, subject.timesAsTall)) / Math.cos(elevation));
    }
  } else {
    // The size is worked out from the subject's height alone, which for a long subject (a car, a
    // bus) can be a place inside it. The camera stands clear of it; and a wide size, which is
    // asked for to see the whole of it, also fits its length across the frame.
    // Clear of its corners (a square thing's are 1.41 of its reach away) along the ground, which
    // is less than the distance itself when the camera looks from below or above.
    const { reach, timesAsTall: times } = subjects[0]!;
    if (isLong(subjects[0]!)) distance = Math.max(distance, (reach * Math.SQRT2 + CLEAR_OF_SUBJECT_M * Math.min(1, times)) / Math.cos(elevation));
    if (WHOLE_SUBJECT_SIZES.has(size)) {
      const halfHorizontal = Math.tan(verticalFov(sensor, focal, aspect) / 2) * ASPECT_RATIOS[aspect];
      distance = Math.max(distance, reach / halfHorizontal + reach);
    }
  }
  const facingLength = Math.hypot(fx, fz);
  if (facingLength < 1e-6) {
    fx = 0;
    fz = -1;
  } else {
    fx /= facingLength;
    fz /= facingLength;
  }
  // Turning a horizontal direction counter-clockwise seen from above by r takes heading h to h + r.
  const turned = headingOf({ x: fx, y: 0, z: fz }) + (ANGLE_TURN_DEG[angle] ?? 0) * DEG;
  const direction = { x: -Math.sin(turned), z: -Math.cos(turned) };
  const ofFace = size === 'ECU' && subjects.length === 1 && subjects[0]!.face;
  const closest = subjects.length === 1 && subjects[0]!.face ? tallest * (1 - FACE_BELOW_CROWN) : frameSubject('ECU', tallest, sensor, focal, aspect).targetHeight;
  let aim = size === 'ECU' ? closest : framing.targetHeight;
  const wide = ASPECT_RATIOS[aspect];
  // What a tall picture must not cut at its sides: the eyes of a face that fills it, and else the head.
  const sides = ofFace ? tallest * FACE_ACROSS : drawn && size !== 'ECU' ? 2 * drawn.headRadius * AROUND_A_HEAD : 0;
  const forSides = sides / (2 * Math.tan(verticalFov(sensor, focal, aspect) / 2) * wide);
  if (forSides > distance) {
    // What a frame that steps back for them holds more of goes under the head: over it there is as little as in the other sizes, and a lock keeps it so.
    if (size !== 'ECU') aim = tallest - ((tallest - aim) * forSides) / distance;
    distance = forSides;
  }
  let target: V3 = { x: mid.x, y: mid.y + aim, z: mid.z };
  let level = target.y;
  // How much of a way goes across the picture, which a tall frame is narrow for, and how much of it toward the camera, where all is seen larger.
  const across = (way: V3): number => Math.abs(way.x * direction.z - way.z * direction.x);
  const nearer = (way: V3): number => way.x * direction.x + way.z * direction.z;
  const body = subjects.length === 1 && WHOLE_SUBJECT_SIZES.has(size) ? subjects[0]!.body() : null;
  if (body) {
    // The whole of one person is what is drawn of them, seen from as high as a standing one is.
    target = body.middle;
    distance = Math.max(distance, frameSubject(size, across(body.length) / wide, sensor, focal, aspect).distance + Math.abs(nearer(body.length)) / 2);
  } else if (head) {
    // Where the side of the frame is nearer along their body than its foot, less is shown under the head, but no less than in the closest size.
    const under = tallest - aim;
    const shown = Math.min(1, wide / (across(head.down) + (Math.max(0, -nearer(head.down)) * wide * under) / distance));
    target = add(head.head, times(head.down, head.standsAt - Math.min(closest, tallest - under * shown)));
    level = target.y;
  }
  if (ofFace && drawn?.face) {
    // From a side, the face is beside the middle of the head.
    target = add(target, asideFrom({ x: direction.x * Math.cos(elevation), y: Math.sin(elevation), z: direction.z * Math.cos(elevation) }, sub(drawn.face, drawn.head)));
    level = target.y;
  }
  const position = {
    x: target.x + direction.x * distance * Math.cos(elevation),
    y: Math.min(LIMITS.cameraYMaxM, Math.max(2 * LOWEST_M * Math.min(1, room), level + distance * Math.sin(elevation))),
    z: target.z + direction.z * distance * Math.cos(elevation),
  };
  return { position, ...aimAngles(position, target), focal };
}
