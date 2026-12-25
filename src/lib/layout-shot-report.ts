/**
 * The shot report (plan decision 4): what the camera sees, computed from the document alone.
 *
 * No renderer and no GPU, so the server can read a layout it cannot draw: the assistant checks its
 * own staging with it, an agent gets it as text, and the editor can warn about a shot before it is
 * exported. It is built on the engine's evaluator, optics and asset catalogue. The projection is
 * ours, because the engine has none, and follows the viewport's camera: three.js
 * `rotation.set(tilt, pan, roll, 'YXZ')`, looking down its local -Z, with the engine's vertical
 * field of view and the shot's aspect.
 *
 * Of a fight it lists every move, from what `perform_fight` and a ready-made fight leave on the
 * marks (`hits`), and says when one no longer reaches because somebody was changed since.
 *
 * What it cannot tell: whether one thing hides another (a car in front of a person still counts
 * the person, and their face, as in frame; a picture of the shot can tell, layout-pictures.ts),
 * light and focus, the limbs of a motion preset (it follows the root), and the walls of an
 * environment kit, which is one entity to it: of a set it knows only how far the floor goes
 * (layout-set-floors.ts).
 */

import { assetSpec, entityHeight, giantPace } from '@/vendor/blockout/engine/assets';
import { ASPECT_RATIOS, SHOT_SIZES } from '@/vendor/blockout/engine/camera';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { GAITS } from '@/vendor/blockout/engine/gaits';
import type { CameraState, Entity, EntityState, Scene, Shot, ShotSizeId, V3 } from '@/vendor/blockout/engine/types';

import { LAYOUT_CAMERA_JUMP_WAY_OUT, layoutCameraJumps, layoutCameraJumpWords } from './layout-camera-jumps';
import { layoutCameraStops } from './layout-camera-stops';
import { LAYOUT_LIMITS, layoutMovesByGait, type LayoutCameraPath, type LayoutDoc, type LayoutEntity, type LayoutScene, type LayoutShot } from './layout-doc-limits';
import { layoutEntityBox, isSizedThing, layoutEntityReach, type LayoutBox } from './layout-entity-size';
import { crowdChests, crowdOf, crowdRoom, CROWD_COUNT, CROWD_SIDE_M, isLayoutCrowd } from './layout-crowd';
import { setFloorOf, stageOf } from './layout-stages';
import { BuiltOverlaps, type OverlapLook } from './layout-built-overlap';
import { NEAR_M, nearestSeen } from './layout-view-range';
import { crowdPastFloor, hasKnownSize, hasLength, insideSolids, isAlive, isHuge, isOpenShape, meetsCrowd, metresWords, roughHalves, setShowsScale, sizeWords, sizedView, type StandingBox } from './layout-size-report';
import { LYING_TRAVEL_M, broughtDown, broughtDownInWords, idleRiseEnds, liesAt, type BroughtDown, type FightHit } from './layout-fight';
import { RISE_SECONDS, UP_AND_A_STEP_S, fightMove } from './layout-fight-moves';
import { drawnPerson, isInsidePerson, type DrawnPerson } from './layout-drawn-head';
import { blowFallsShort } from './layout-fight-reach';
import { hasMannequinRig, headOf, mix, stagedBody } from './layout-mannequin';
import { LAYOUT_REPORT_LINES, type LayoutReportLine, type LayoutReportLines } from './layout-report-lines';
import { isSatOn, isSeat } from './layout-seats';
import { cueAdvice } from './layout-cues';
import { faceIsInShadow, lightDirectionIsSet } from './layout-light';
import { bestFace, faceIsRead, facesOfReport, type ViewMeasures } from './layout-face-report';
import { effectsOffTheirBlow } from './layout-effects-blows';
import { sceneHosts } from './layout-effects-hosts';
import { EffectWatch, SHOT_WALK, shotWalk, type HiddenByEffects, type LayoutShotEffect } from './layout-effects-report';
import { entitiesInShot, isPresentAt, presenceWords } from './layout-presence';
import { layoutFloorWords } from './layout-set-floors';

/* ------------------------------- projection -------------------------------- */

export interface CameraBasis {
  forward: V3;
  right: V3;
  up: V3;
}

/** World axes of a camera with rotation (tilt, pan, roll) in 'YXZ' order (R = Ry·Rx·Rz). */
export function cameraBasis(pan: number, tilt: number, roll: number): CameraBasis {
  const sp = Math.sin(pan),
    cp = Math.cos(pan);
  const st = Math.sin(tilt),
    ct = Math.cos(tilt);
  const sr = Math.sin(roll),
    cr = Math.cos(roll);
  return {
    // R·(0,0,-1)
    forward: { x: -sp * ct, y: st, z: -cp * ct },
    // R·(1,0,0)
    right: { x: cp * cr + sp * st * sr, y: ct * sr, z: -sp * cr + cp * st * sr },
    // R·(0,1,0)
    up: { x: -cp * sr + sp * st * cr, y: ct * cr, z: sp * sr + cp * st * cr },
  };
}

export interface Projection {
  /** 0 = left edge, 1 = right edge. */
  x: number;
  /** 0 = top edge, 1 = bottom edge. */
  y: number;
  /** Distance along the view axis, metres (negative = behind the camera). */
  depth: number;
  ndcX: number;
  ndcY: number;
}

const dot = (a: V3, b: V3) => a.x * b.x + a.y * b.y + a.z * b.z;

type Lens = Pick<CameraState, 'position' | 'pan' | 'tilt' | 'roll' | 'vfov'>;

/**
 * A camera's projection for a frame of the given aspect (width / height), with its axes worked
 * out once: a report projects hundreds of points through each sample's camera.
 */
export function projectorOf(camera: Lens, aspect: number, near: number = NEAR_M) {
  const basis = cameraBasis(camera.pan, camera.tilt, camera.roll);
  const tanV = Math.tan(camera.vfov / 2);
  const tanH = tanV * aspect;
  /** A world point as the camera has it: x to its right, y up, z ahead, metres. */
  const toCamera = (p: V3): V3 => {
    const d = { x: p.x - camera.position.x, y: p.y - camera.position.y, z: p.z - camera.position.z };
    return { x: dot(d, basis.right), y: dot(d, basis.up), z: dot(d, basis.forward) };
  };
  const toWorld = (c: V3): V3 => ({
    x: camera.position.x + basis.right.x * c.x + basis.up.x * c.y + basis.forward.x * c.z,
    y: camera.position.y + basis.right.y * c.x + basis.up.y * c.y + basis.forward.y * c.z,
    z: camera.position.z + basis.right.z * c.x + basis.up.z * c.y + basis.forward.z * c.z,
  });
  const onScreen = ({ x: xc, y: yc, z: zc }: V3): Projection => {
    const ndcX = zc !== 0 ? xc / (zc * tanH) : Infinity;
    const ndcY = zc !== 0 ? yc / (zc * tanV) : Infinity;
    return { x: (ndcX + 1) / 2, y: (1 - ndcY) / 2, depth: zc, ndcX, ndcY };
  };
  return { near, basis, tanH, tanV, toCamera, toWorld, onScreen, project: (p: V3): Projection => onScreen(toCamera(p)) };
}
export type Projector = ReturnType<typeof projectorOf>;

/** Project a world point through a camera state for a frame of the given aspect (width / height). */
export function projectPoint(camera: Lens, aspect: number, p: V3): Projection {
  return projectorOf(camera, aspect).project(p);
}

const inside = (q: { x: number; y: number }) => q.x >= 0 && q.x <= 1 && q.y >= 0 && q.y <= 1;

/* ------------------------------- shot sizes -------------------------------- */

/**
 * A subject's whole height as a fraction of the frame height, for each engine shot size
 * (fillFraction / visibleFraction): EWS 0.25, WS 0.65, FS 0.92, MS 2.04, MCU 3.07, CU 5.0, ECU 11.9.
 * A measured fill is classed by the nearest of these on a log scale.
 */
const SIZE_ORDER: ShotSizeId[] = ['EWS', 'WS', 'FS', 'MS', 'MCU', 'CU', 'ECU'];
export const SIZE_FILL: Record<ShotSizeId, number> = Object.fromEntries(
  SIZE_ORDER.map((id) => [id, SHOT_SIZES[id].fillFraction / SHOT_SIZES[id].visibleFraction]),
) as Record<ShotSizeId, number>;

export function sizeFromFill(fill: number): ShotSizeId {
  for (let i = 0; i < SIZE_ORDER.length - 1; i++) {
    const a = SIZE_FILL[SIZE_ORDER[i]!];
    const b = SIZE_FILL[SIZE_ORDER[i + 1]!];
    if (fill < Math.sqrt(a * b)) return SIZE_ORDER[i]!;
  }
  return 'ECU';
}

/* --------------------------------- types ----------------------------------- */

export type Facing = 'front' | 'profile' | 'back';

export interface SubjectSample {
  t: number;
  position: V3;
  inFrame: boolean;
  /** Normalised screen position of the visible part (0..1, top-left origin); absent when out of frame. */
  screen?: { x: number; y: number };
  /** Subject's whole height as a fraction of the frame height (may exceed 1). */
  fill: number;
  size?: ShotSizeId;
  facing: Facing;
  /** Signed angle from the subject's facing to the camera, degrees; + = camera on the subject's left. */
  facingDeg: number;
  speed: number;
  distance: number;
  /** It is not there at this moment (`set_presence`), and nothing else here means anything. */
  absent?: true;
  /** For a thing with a size of its own: the share of the picture it covers, 0..1. */
  covers?: number;
  /** For a crowd: how many of its people are in the picture. */
  people?: number;
}

export interface SubjectReport {
  id: string;
  label: string;
  assetId: string;
  heightM: number;
  /** Its size in words, for a thing with a size of its own. */
  size?: string;
  /** For a crowd: how many people it is. */
  people?: number;
  samples: SubjectSample[];
  /** When it is there, in words; left out where that is the whole shot. */
  there?: string;
  /** Share of the fine samples with the subject in frame, 0..1, of those it is there at. */
  inFrameShare: number;
  firstInFrameS: number | null;
  lastInFrameS: number | null;
  maxSpeed: number;
  travelledM: number;
}

export interface CameraSample {
  t: number;
  position: V3;
  panDeg: number;
  tiltDeg: number;
  rollDeg: number;
  focalMm: number;
}

export type LayoutProblemKind =
  | 'overlap'
  | 'below_floor'
  | 'camera_inside_object'
  | 'impossible_speed'
  | 'never_in_frame'
  /** Nobody who has a name is in this shot's picture, whatever the scene's other shots show. */
  | 'nobody_in_frame'
  | 'static_camera'
  | 'gait_speed'
  | 'vehicle_speed'
  | 'off_floor'
  | 'through_ceiling'
  | 'line_crossing'
  | 'camera_stops'
  | 'camera_jumps'
  | 'focus_unseen'
  | 'rider_with_marks'
  | 'no_scale_reference'
  | 'blow_misses'
  | 'slides_lying'
  /** Somebody who lies is on their feet at the next mark, with no time to get up. */
  | 'springs_up'
  /** Somebody on their feet goes to the ground of a fight's getting-up, with no blow. */
  | 'tips_over'
  | 'face_in_shadow'
  | 'line_timing'
  | 'speaker_unseen'
  | 'face_unseen'
  /** Behind something for the whole shot, or most of it (layout-hidden.ts). */
  | 'hidden'
  /** It could not be told whether anybody is: never read as nobody. */
  | 'hidden_unknown'
  | 'acts_while_absent'
  | 'effect_unseen'
  | 'effect_hides_subject'
  | 'fog_hides_subject'
  | 'effect_colour'
  | 'effect_off_blow'
  // Of a film (layout-film-report.ts).
  | 'film_shape'
  | 'film_long'
  | 'never_in_film'
  | 'empty_cut'
  | 'jump_cut'
  | 'sides_swap'
  | 'direction_flips'
  | 'action_repeats';

/** An error is a problem, to be fixed. A warning is advice: it may be what the shot is meant to be. */
export interface LayoutProblem {
  kind: LayoutProblemKind;
  severity: 'error' | 'warning';
  message: string;
  entityIds?: string[];
  t?: number;
}

/** One move of a fight, at the moment it arrives. */
export interface LayoutShotHit extends FightHit {
  t: number;
  by: string;
}

export interface LayoutShotReport {
  sceneId: string;
  shotId: string;
  shotName: string;
  durationS: number;
  fps: number;
  aspect: string;
  sensor: string;
  rig: string;
  cameraPath: LayoutCameraPath;
  aimLock: string | null;
  times: number[];
  camera: {
    samples: CameraSample[];
    travelM: number;
    turnDeg: number;
    heightRangeM: [number, number];
    focalRangeMm: [number, number];
    moved: boolean;
  };
  subjects: SubjectReport[];
  /** The effects of the scene that play in this shot, in the order they start; left out where the scene has none. */
  effects?: LayoutShotEffect[];
  /** Whom they hide, as `problems` says it (`hiddenByEffectsLines`), for whoever adds who is behind something solid. */
  hiddenByEffects?: HiddenByEffects;
  entityCount: number;
  /** The moves of the fights in this shot, in time order. */
  hits: LayoutShotHit[];
  /** How many of them there are for each second of the shot, to a tenth. */
  hitsPerSecond: number;
  /** What the features in this shot say of themselves, a line each, by the group of operations that sets them. */
  /** `error` is what kept a group's lines from being worked out: for the log of whoever made the report. */
  lines: (LayoutReportLine & { group: string; error?: unknown })[];
  /** Who was placed higher than their fight is fought, and comes down to it. */
  broughtDown: BroughtDown[];
  problems: LayoutProblem[];
}

export interface LayoutReportOptions {
  /** Report samples per shot (evenly spaced, both ends included). Default 9. */
  samples?: number;
  /** Fine samples used for the problem checks and the in-frame share. Default 241. */
  fineSamples?: number;
  /** The request asked for a camera move: a still camera is then a problem. */
  cameraMoveRequested?: boolean;
  /** Also report unlabelled entities (not the kit) as subjects, named by id. The never-in-frame check stays on labelled ones. */
  includeUnlabelled?: boolean;
  /** Counts what the overlap check does (layout-built-overlap.ts), for whoever asks what a report cost. */
  spent?: { tries: number };
  /** The features' own lines (`LAYOUT_REPORT_LINES`). */
  linesOf?: Readonly<Record<string, LayoutReportLines>>;
}

/* -------------------------------- geometry --------------------------------- */

const DEG = 180 / Math.PI;
const wrap = (a: number) => {
  let d = a % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return d;
};

type Box = StandingBox;

/**
 * How far to either side of a long thing's middle line is still inside it, as a share of its
 * footprint (half its length): a bus is drawn 1.25 m either side and this is 0.54, a train car
 * 1.5 and 1.08, an aircraft's body 1.4 and 1.35, a sedan 0.9 and 0.22.
 */
const LONG_INSIDE_SHARE = 0.09;
/**
 * A long thing's width as a share of its footprint, for the part of it that shows where its
 * length runs across the picture. A bus is drawn 0.21 of its footprint either side, a truck 0.16
 * and a train car 0.13; a car, a van or an animal about 0.4; and what flies is as wide as it is
 * long, wings and rotor.
 */
function widthShare(assetId: string): number {
  const { motion, footprint } = assetSpec(assetId);
  if (motion === 'flying') return 1;
  return footprint >= 6 ? 0.2 : 0.4;
}

/** Its box as it is drawn; a person's or an animal's as rough as the catalogue has it. */
function boxOf(entity: Entity, position: V3, heading: number, drawn?: LayoutBox): Box {
  if (isSizedThing(entity) || !isAlive(entity)) {
    const { min, max } = drawn ?? layoutEntityBox(entity);
    const [x, z] = [(min.x + max.x) / 2, (min.z + max.z) / 2];
    return {
      cx: position.x + x * Math.cos(heading) + z * Math.sin(heading),
      cz: position.z - x * Math.sin(heading) + z * Math.cos(heading),
      heading,
      halfLength: (max.z - min.z) / 2,
      halfWidth: (max.x - min.x) / 2,
      y0: position.y + min.y,
      y1: position.y + max.y,
    };
  }
  return roughBoxOf(entity, position, heading);
}

/** The room the catalogue has for a stand-in, which is wider than what is drawn of most. */
function roughBoxOf(entity: Entity, position: V3, heading: number): Box {
  const { x, z } = roughHalves(entity);
  return { cx: position.x, cz: position.z, heading, halfLength: z, halfWidth: x, y0: position.y, y1: position.y + entityHeight(entity.assetId, entity.transform.scale, entity.params) };
}

/** The room it is held to take up by an effect on it, and by whoever sits on it: rough, as both were made by. */
const roomOf = (entity: Entity, position: V3, heading: number): Box => (isSizedThing(entity) ? boxOf(entity, position, heading) : roughBoxOf(entity, position, heading));

/** A place of the scene on a thing's own axes, from its origin. */
function fromOwnOrigin(p: V3, position: V3, heading: number): V3 {
  const [dx, dz] = [p.x - position.x, p.z - position.z];
  return { x: dx * Math.cos(heading) - dz * Math.sin(heading), y: p.y - position.y, z: dx * Math.sin(heading) + dz * Math.cos(heading) };
}

function pointInBox(p: V3, box: Box): boolean {
  if (p.y < box.y0 || p.y > box.y1) return false;
  const f = { x: -Math.sin(box.heading), z: -Math.cos(box.heading) };
  const dx = p.x - box.cx;
  const dz = p.z - box.cz;
  const along = dx * f.x + dz * f.z;
  const across = dx * -f.z + dz * f.x;
  return Math.abs(along) <= box.halfLength && Math.abs(across) <= box.halfWidth;
}

/** Less than this over a whole shot is standing still. */
const MOVES_AT_ALL_M = 0.05;

/** Is a related to b by riding (marriage chain or boarding marks)? */
function riders(scene: Scene, shot: Shot): Set<string> {
  const pairs = new Set<string>();
  const key = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  for (const e of scene.entities) {
    let cursor = e.attachedTo;
    for (let i = 0; cursor && i < 8; i++) {
      pairs.add(key(e.id, cursor));
      cursor = scene.entities.find((x) => x.id === cursor)?.attachedTo;
    }
  }
  const take = scene.blocking.find((b) => b.id === shot.blockingTakeId);
  for (const track of take?.tracks ?? []) {
    for (const m of track.marks) if (m.attachTo) pairs.add(key(track.entityId, m.attachTo));
  }
  return pairs;
}

/* --------------------------------- report ---------------------------------- */

/**
 * An upright line from `base` to `top` as the camera has it: how many of `steps` + 1 points along
 * it are in the picture, their sum on the screen, and how much of the frame's height the line
 * spans. The part behind the lens is cut off at the near plane first.
 */
function uprightView(
  lens: Projector,
  from: V3,
  to: V3,
  steps: number,
): { /** Some of it is in front of the lens. */ ahead: boolean; n: number; sx: number; sy: number; fill: number } {
  let base = from;
  let top = to;
  const pb = lens.project(base);
  const pt = lens.project(top);
  if (pb.depth < lens.near && pt.depth < lens.near) return { ahead: false, n: 0, sx: 0, sy: 0, fill: 0 };
  if (pb.depth < lens.near || pt.depth < lens.near) {
    const s = (lens.near - pb.depth) / (pt.depth - pb.depth);
    const cut = {
      x: base.x + (top.x - base.x) * s,
      y: base.y + (top.y - base.y) * s,
      z: base.z + (top.z - base.z) * s,
    };
    if (pb.depth < lens.near) base = cut;
    else top = cut;
  }
  let sx = 0;
  let sy = 0;
  let n = 0;
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const q = lens.project({
      x: base.x + (top.x - base.x) * u,
      y: base.y + (top.y - base.y) * u,
      z: base.z + (top.z - base.z) * u,
    });
    if (q.depth >= lens.near && inside(q)) {
      sx += q.x;
      sy += q.y;
      n++;
    }
  }
  const qb = lens.project(base);
  const qt = lens.project(top);
  return { ahead: true, n, sx, sy, fill: Math.abs(qb.y - qt.y) };
}

/**
 * The part of a flat four-cornered face that is in the picture, as the camera has it: the face
 * cut by the near plane and the frame's four sides. Empty when none of it shows. A face larger
 * than the picture, with the picture inside it, comes back as the picture's own four corners.
 */
export function faceInFrame(lens: Projector, corners: readonly V3[]): V3[] {
  // Each side of the picture as a test a point passes when it is on the picture's side of it.
  const sides: ((c: V3) => number)[] = [
    (c) => c.z - lens.near,
    (c) => c.z * lens.tanH - c.x,
    (c) => c.z * lens.tanH + c.x,
    (c) => c.z * lens.tanV - c.y,
    (c) => c.z * lens.tanV + c.y,
  ];
  let shape = corners.map(lens.toCamera);
  for (const side of sides) {
    const kept: V3[] = [];
    for (let i = 0; i < shape.length; i++) {
      const here = shape[i]!;
      const next = shape[(i + 1) % shape.length]!;
      const a = side(here);
      const b = side(next);
      if (a >= 0) kept.push(here);
      if (a >= 0 !== b >= 0) {
        const s = a / (a - b);
        kept.push({ x: here.x + (next.x - here.x) * s, y: here.y + (next.y - here.y) * s, z: here.z + (next.z - here.z) * s });
      }
    }
    shape = kept;
    if (shape.length === 0) break;
  }
  return shape;
}

/**
 * What a picture has of a person as they are drawn, from their feet to their head. `fill` is as large
 * as somebody of their height who stands with their head there, so a close-up of a face on the ground
 * is one. `head` is where the head is on the screen, where the picture has it, and of somebody with a
 * face where that is. A picture that a face fills is of the face, wherever the rest of them goes.
 */
export function drawnView(camera: Lens, aspect: number, { feet, crown, head, face }: DrawnPerson, heightM: number, near: number = NEAR_M) {
  const lens = projectorOf(camera, aspect, near);
  const middle = lens.project(head);
  const spot = lens.project(face ?? head);
  const points = [middle, spot, ...Array.from({ length: 13 }, (_, step) => lens.project(mix(feet, crown, step / 12)))];
  const ahead = points.filter((point) => point.depth >= near);
  const within = ahead.filter(inside);
  const shown = within.length > 0 ? within : ahead;
  const mean = (of: 'x' | 'y' | 'depth') => shown.reduce((sum, point) => sum + point[of], 0) / shown.length;
  const seen = [spot, middle].find((point) => within.includes(point));
  const fill = shown.length > 0 ? heightM / (2 * (seen ? middle.depth : mean('depth')) * lens.tanV) : 0;
  const at = seen && { x: seen.x, y: seen.y };
  return {
    inFrame: within.length > 0,
    screen: at && sizeFromFill(fill) === 'ECU' ? at : within.length > 0 ? { x: mean('x'), y: mean('y') } : undefined,
    fill,
    head: at,
  };
}

/** Sizes at which a leaning head can be in the picture and the upright line over its mark beside it. */
const HEAD_FILLS: ReadonlySet<ShotSizeId> = new Set<ShotSizeId>(['MCU', 'CU', 'ECU']);

/**
 * How a person is seen who has to be looked for where they are drawn, or null where the upright line
 * over their mark says it. That line is right for anybody on their feet, and is what they have always
 * been told by; only where a close picture misses it and has their head does the head speak for them,
 * and in a picture that is all face, the face.
 */
export function seenAsDrawn(camera: Lens, aspect: number, drawn: DrawnPerson, heightM: number, uprightSeen: boolean, near: number = NEAR_M): ReturnType<typeof drawnView> | null {
  if (!drawn.low && uprightSeen && !drawn.face) return null;
  const view = drawnView(camera, aspect, drawn, heightM, near);
  if (drawn.low) return view;
  if (uprightSeen && sizeFromFill(view.fill) !== 'ECU') return null;
  return view.head && HEAD_FILLS.has(sizeFromFill(view.fill)) ? { ...view, screen: view.head } : null;
}

/** How a subject looks through a camera: where it is in the picture, how much of its height it fills, and its side. */
export function subjectView(camera: CameraState, aspect: number, entity: Entity, state: Pick<EntityState, 'position' | 'heading' | 'gait' | 'joints'>) {
  const { position, heading } = state;
  const h = entityHeight(entity.assetId, entity.transform.scale, entity.params);
  // The camera's axes once for the subject, not once for each point of it.
  const lens = projectorOf(camera, aspect, nearestSeen(entity));
  const upright = (at: V3, steps: number) => uprightView(lens, at, { x: at.x, y: at.y + h, z: at.z }, steps);
  // Seen from above, height says little: how far its footprint reaches across the frame's
  // vertical, around `at`. Nothing where the camera looks along the ground, or where an end of
  // that reach is behind the lens. `share` is how much of the footprint to lay there: all of it
  // for a middle that is in the picture, as it always was.
  const uh = Math.hypot(lens.basis.up.x, lens.basis.up.z);
  const footprint = assetSpec(entity.assetId).footprint * entity.transform.scale;
  const long = hasLength(entity.assetId);
  const forward = { x: -Math.sin(heading), z: -Math.cos(heading) };
  // For the part of a long thing that shows with its middle out of the picture. Its footprint is
  // half its length, along the way it faces: across the picture's vertical it reaches that far
  // only where it lies along it, and seen from its side it reaches its width. Laid there whole,
  // an end of that false reach came almost to the lens of a camera beside the vehicle.
  const alongPicture = long && uh > 0 ? Math.max(widthShare(entity.assetId), Math.abs((lens.basis.up.x * forward.x + lens.basis.up.z * forward.z) / uh)) : 1;
  const lengthways = (at: V3, share = 1): number => {
    if (uh <= 0.3) return 0;
    const reach = footprint * share;
    const ux = (lens.basis.up.x / uh) * reach;
    const uz = (lens.basis.up.z / uh) * reach;
    const y = at.y + h / 2;
    const q1 = lens.project({ x: at.x + ux, y, z: at.z + uz });
    const q2 = lens.project({ x: at.x - ux, y, z: at.z - uz });
    return q1.depth >= lens.near && q2.depth >= lens.near ? Math.abs(q1.y - q2.y) : 0;
  };
  const middle = upright(position, 12);
  let inFrame = middle.n > 0;
  let screen: { x: number; y: number } | undefined = inFrame ? { x: middle.sx / middle.n, y: middle.sy / middle.n } : undefined;
  let fill = middle.fill;
  if (middle.ahead) fill = Math.max(fill, lengthways(position));
  // A bus or a train car is many metres either side of its middle. With the middle out of the
  // picture it is looked for as three upright faces along its length, each cut to the picture:
  // the one down its middle and one a little to either side of that. Points along it would miss
  // a picture that falls between them, as a tight shot on a bus's side does. All three are
  // inside the vehicle as it is drawn, whatever it is: the room a vehicle is given among other
  // things (`boxOf`) is far wider than it is drawn, and a face out there stood in empty air in
  // front of a camera that had the vehicle behind it. The two to the sides find a steep shot
  // that ends on the near side before it reaches the middle. Along its length the faces reach as
  // far as its footprint, which for some is longer than it is drawn (a train car by two metres,
  // an aircraft by five): past a drawn end and inside the footprint, an empty picture is still
  // told as in frame. It is where the part that shows is, and as large as that part: its whole
  // height, and from above its length, where the showing part is, never those of a middle that
  // is beside the lens.
  if (!inFrame && long) {
    let seen = 0;
    let sx = 0;
    let sy = 0;
    let shown = 0;
    for (const aside of [0, LONG_INSIDE_SHARE * footprint, -LONG_INSIDE_SHARE * footprint]) {
      // Aside is across the way it faces: its right, seen from above.
      const ox = position.x - forward.z * aside;
      const oz = position.z + forward.x * aside;
      const front = { x: ox + forward.x * footprint, z: oz + forward.z * footprint };
      const back = { x: ox - forward.x * footprint, z: oz - forward.z * footprint };
      const showing = faceInFrame(lens, [
        { x: front.x, y: position.y, z: front.z },
        { x: back.x, y: position.y, z: back.z },
        { x: back.x, y: position.y + h, z: back.z },
        { x: front.x, y: position.y + h, z: front.z },
      ]);
      for (const corner of showing) {
        const q = lens.onScreen(corner);
        seen++;
        sx += q.x;
        sy += q.y;
        const at = lens.toWorld(corner);
        const foot = { x: at.x, y: position.y, z: at.z };
        const whole = upright(foot, 1);
        shown = Math.max(shown, whole.ahead ? whole.fill : 0, lengthways(foot, alongPicture));
      }
    }
    if (seen > 0) {
      inFrame = true;
      screen = { x: Math.min(1, Math.max(0, sx / seen)), y: Math.min(1, Math.max(0, sy / seen)) };
      fill = shown;
    }
  }
  let covers: number | undefined;
  let people: number | undefined;
  if (crowdOf(entity)) {
    // Counted one by one: the box of a ring is full of nobody.
    const seen = crowdChests(entity, position, heading).map((chest) => projectPoint(camera, aspect, chest)).filter((q) => q.depth >= lens.near && inside(q));
    people = seen.length;
    inFrame = people > 0;
    screen = inFrame ? { x: seen.reduce((sum, q) => sum + q.x, 0) / people, y: seen.reduce((sum, q) => sum + q.y, 0) / people } : undefined;
  } else if (isSizedThing(entity)) {
    // Its whole box counts, not its middle line. Too small for the grid to meet, the line still tells.
    const seen = sizedView(camera, cameraBasis(camera.pan, camera.tilt, camera.roll), aspect, entity, position, heading);
    covers = seen?.covers ?? 0;
    if (seen) {
      inFrame = true;
      screen = seen.screen;
    }
  }
  const drawn = drawnPerson(entity, state);
  const asDrawn = drawn && seenAsDrawn(camera, aspect, drawn, h, inFrame, lens.near);
  if (asDrawn) ({ inFrame, screen, fill } = asDrawn);
  // The middle of them, and what they are turned to the camera with: their head, where they are low.
  const [centre, turns] = drawn?.low ? [mix(drawn.feet, drawn.crown, 0.5), drawn.head] : [{ ...position, y: position.y + h / 2 }, position];
  // Facing: angle from the subject's forward to the camera, seen from above.
  const fx = -Math.sin(heading);
  const fz = -Math.cos(heading);
  const tx = camera.position.x - turns.x;
  const tz = camera.position.z - turns.z;
  const signed = Math.atan2(fx * tz - fz * tx, fx * tx + fz * tz) * DEG;
  // atan2(cross, dot) with cross = f × toCam (y component, sign flipped so + = subject's left).
  const facingDeg = -signed;
  const a = Math.abs(facingDeg);
  const facing: Facing = a < 50 ? 'front' : a > 130 ? 'back' : 'profile';
  const distance = Math.hypot(
    centre.x - camera.position.x,
    centre.y - camera.position.y,
    centre.z - camera.position.z,
  );
  return { inFrame, screen, fill, facing, facingDeg, distance, height: h, covers, people };
}

/**
 * How a problem's line says which entity it means. The line is the only place an agent, or the
 * assistant's own model, learns that: the report they are sent keeps a problem's kind, severity
 * and this line, and the view gives ids, assets and labels, never an entity's `name`. So: the
 * label drawn over it, as a creator reads it; with no label, what it is (its asset's name in the
 * catalog) and its id, which tells two chairs apart and is what an edit names it by; and the id
 * alone where there is no such entity. Not its `name`: that is the label it was placed under,
 * which stays when the label is cleared. The studio still draws it for the creator (the outline
 * and its notices say `label || name`), but an agent and the model are never shown it. Every
 * line that names an entity goes through this, the engine's gait warning included.
 */
export function layoutProblemSubject(entity: Pick<Entity, 'assetId' | 'label'> | undefined, id: string): string {
  if (!entity) return id;
  return entity.label?.text ?? `${assetSpec(entity.assetId).name} (${id})`;
}

/**
 * The fastest a thing with no gait goes in a layout, m/s, or null where nothing says (a chair).
 * The engine's walk is the pace it calls a car's driving ("a car walk just means drive"), so its
 * top is a vehicle's: a sedan 33, a bus 24, a bicycle 11, a plane 132. Its run, times the same
 * scale, would let a sedan do 135.
 */
function topDrivingSpeed(assetId: string): number | null {
  const { speedScale } = assetSpec(assetId);
  return speedScale > 0 ? GAITS.walk.maxSpeed * speedScale : null;
}

/** Higher than this, a thing is held up or flying, and the floor under it is not where it stands. */
const STANDS_BELOW_M = 0.5;
/** Subjects one line names before it counts the rest. */
const NAMED_PER_LINE = 6;

/** The moves of a shot's fight, in order. */
export function layoutShotHits(scene: Pick<LayoutScene, 'blocking'>, shot: Pick<LayoutShot, 'blockingTakeId' | 'duration'>): LayoutShotHit[] {
  const tracks = scene.blocking.find((take) => take.id === shot.blockingTakeId)?.tracks ?? [];
  return tracks
    .flatMap((track) => track.marks.flatMap((mark): LayoutShotHit[] => (mark.hit && mark.time <= shot.duration ? [{ t: round3(mark.time), by: track.entityId, ...mark.hit }] : [])))
    .sort((a, b) => a.t - b.t);
}

/** Two in a fight are in each other when they stand nearer than this, metres; two made smaller, nearer by as much. */
const FIGHTERS_MEET_M = 0.35;
/** How far from where they sit on a built thing somebody is still sitting down or getting up, metres for a grown person. */
const BY_THE_SEAT_M = 1;
/** The longest one leg of a dive or a fall takes, seconds. */
const GOES_DOWN_S = 0.6;

/** How often a picture is looked at for the one in focus, seconds. */
const FOCUS_LOOK_S = 0.25;
/** Moments of each other shot looked at for a subject this one never shows. */
const ELSEWHERE_SAMPLES = 49;

/** Which of these subjects some other shot of the scene has in frame. One with no camera key was never framed on anybody, and shows nobody. */
function shownInOtherShots(scene: LayoutScene, shot: Shot, missing: readonly Entity[]): Set<string> {
  const shown = new Set<string>();
  for (const other of scene.shots) {
    if (other.id === shot.id || other.camera.marks.length === 0 || shown.size === missing.length) continue;
    const evaluator = new ShotEvaluator(scene, other);
    const aspect = ASPECT_RATIOS[other.aspect];
    for (let i = 0; i < ELSEWHERE_SAMPLES && shown.size < missing.length; i++) {
      const { camera, entities } = evaluator.evaluate((other.duration * i) / (ELSEWHERE_SAMPLES - 1), false);
      for (const entity of missing) {
        if (shown.has(entity.id)) continue;
        const state = entities.find((candidate) => candidate.entityId === entity.id);
        if (state && subjectView(camera, aspect, entity, state).inFrame) shown.add(entity.id);
      }
    }
  }
  return shown;
}

export function buildLayoutShotReport(
  doc: LayoutDoc,
  shotId: string,
  opts: LayoutReportOptions = {},
): LayoutShotReport {
  const stored = doc.scenes.find((s) => s.shots.some((x) => x.id === shotId));
  if (!stored) throw new Error(`no shot "${shotId}"`);
  const shot = stored.shots.find((x) => x.id === shotId)!;
  const present = entitiesInShot(stored, shot);
  const scene: LayoutScene = present === stored.entities ? stored : { ...stored, entities: present };
  const evaluator = new ShotEvaluator(scene, shot);
  const aspect = ASPECT_RATIOS[shot.aspect];
  const n = Math.max(2, opts.samples ?? 9);
  const fineN = Math.max(n, opts.fineSamples ?? SHOT_WALK);
  const fineTimes = shotWalk(shot.duration, fineN);
  const times = Array.from({ length: n }, (_, i) => round3((shot.duration * i) / (n - 1)));
  const byId = new Map<string, LayoutEntity>(scene.entities.map((e) => [e.id, e]));
  /** Whether it is there to be seen, walked into or timed. */
  const isThere = (e: LayoutEntity, t: number) => isPresentAt(e.presence, t);
  const past = scene.effects ? sceneHosts(scene, shot) : null;
  const watch = scene.effects ? new EffectWatch(scene.effects, shot.duration, { astray: effectsOffTheirBlow(scene), presenceOf: (id) => byId.get(id)?.presence }) : null;
  const isKit = (e: Entity) => assetSpec(e.assetId).category === 'environment';
  const named = scene.entities.filter((e) => e.label && !isKit(e));
  const labelled = opts.includeUnlabelled ? scene.entities.filter((e) => !isKit(e)) : named;
  const solid = scene.entities.filter((e) => !isKit(e));
  const riding = riders(scene, shot);
  const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  // A rider with no marks of its own is carried for the whole shot: its speed is its vehicle's
  // (the evaluator copies it), which says nothing of how fast its own kind can move.
  const tracks = scene.blocking.find((take) => take.id === shot.blockingTakeId)?.tracks ?? [];
  const marked = new Set(tracks.filter((track) => track.marks.length > 0).map((track) => track.entityId));
  const carried = (e: Entity) => e.attachedTo !== undefined && !marked.has(e.id);
  const hits = layoutShotHits(scene, shot);
  const fighting = new Set(hits.flatMap((hit) => [hit.by, hit.on]));
  /** A giant in a fight is driven back as far, for its size, as anyone is, and as quickly. */
  const reels = (entity: Entity): number => (fighting.has(entity.id) ? Math.max(1, entity.transform.scale) : 1);
  // A person and the seat they come to sit or lie on. Their boxes meet on the way to it, before
  // the gait says so, and that is what sitting down is.
  const seatedPairs = new Set<string>();

  const problems: LayoutProblem[] = [];
  const overlapSeen = new Map<string, number>();
  const speedSeen = new Map<string, { t: number; v: number }>();
  const drivenSeen = new Map<string, { t: number; v: number; top: number }>();
  const belowSeen = new Map<string, number>();
  const insideSeen = new Map<string, number>();
  const kit = scene.entities.find(isKit);
  // Every operation leaves the set at the origin, which is where its measures are true.
  const kitAtRest = kit && kit.transform.scale === 1 && !kit.transform.rotationY && !kit.transform.position.x && !kit.transform.position.z;
  const floor = kitAtRest ? setFloorOf(kit) : null;
  const ceiling = kitAtRest ? stageOf(kit)?.heightM : undefined;
  const tooTall = new Map<string, { t: number; top: number }>();
  const pastFloor = new Map<string, { t: number; people: number }>();
  const built = new BuiltOverlaps(solid, opts.spent);
  /** The box each is drawn in, which no moment changes. */
  const drawn = new Map(solid.map((e) => [e.id, layoutEntityBox(e)]));
  /** Pairs only their boxes are known of, the report having spent its tries. */
  const roughSeen = new Map<string, number>();
  // A built thing against another thing waits until everybody has been looked at in the whole shot, so
  // that the tries are spent first on who walks into something. Then those of the fewest parts first.
  const lives = (e: Entity): boolean => ['people', 'animals', 'vehicles'].includes(assetSpec(e.assetId).category);
  const waiting = solid.flatMap((a, i) => (lives(a) || isOpenShape(a) ? [] : solid.slice(i + 1).flatMap((b) => (lives(b) || isOpenShape(b) || !(built.has(a.id) || built.has(b.id)) || riding.has(pairKey(a.id, b.id)) ? [] : [{ k: pairKey(a.id, b.id), a, b }]))));
  const waits = new Set(waiting.map(({ k }) => k));
  const moments: (OverlapLook & { states: ReadonlyMap<string, EntityState> })[] = [];
  // A camera beside a toy is rightly this low; one that dips under its own keys is not.
  const sunk = shot.camera.mountEntityId ? 0.05 : Math.min(0.05, ...shot.camera.marks.map((mark) => mark.position.y / 2));
  const offFloor = new Map<string, { t: number; by: number; x: number; z: number }>();
  const inFrameCount = new Map<string, number>();
  const thereCount = new Map<string, number>();
  const firstIn = new Map<string, number>();
  const lastIn = new Map<string, number>();
  const maxSpeed = new Map<string, number>();
  const travelled = new Map<string, number>();
  const lastPos = new Map<string, V3>();
  let camTravel = 0;
  let camTurn = 0;
  let prevCam: CameraState | null = null;
  let yMin = Infinity,
    yMax = -Infinity,
    fMin = Infinity,
    fMax = -Infinity;

  const watchEffects = (on: EffectWatch, t: number, cam: CameraState, states: ReadonlyMap<string, EntityState>, boxes: ReadonlyMap<string, Box>, only?: string): void =>
    on.look(
      t,
      {
        hostOf: (id, when) => {
          if (when !== undefined && when !== t) return past!(id, when);
          const entity = byId.get(id);
          const at = states.get(id);
          return entity && at ? { entity, position: at.position, heading: at.heading, posed: () => at } : null;
        },
        camera: cam.position,
        project: (point) => projectPoint(cam, aspect, point),
        subjects: named.flatMap((e) => {
          const at = states.get(e.id);
          const box = at && boxes.has(e.id) ? roomOf(e, at.position, at.heading) : undefined;
          const head = at && hasMannequinRig(e.assetId) ? headOf(stagedBody(e, at)) : undefined;
          return box ? [{ id: e.id, x: box.cx, y: (box.y0 + box.y1) / 2, z: box.cz, halfWidth: box.halfWidth, halfHeight: (box.y1 - box.y0) / 2, ...(head ? { head } : {}) }] : [];
        }),
      },
      only,
    );

  /** Where each of them sits or lies, by their marks. */
  const sitsAt = new Map(tracks.map((track) => [track.entityId, track.marks.filter((mark) => mark.gait === 'sit' || mark.gait === 'lie').map((mark) => mark.position)]));
  /** Whether a person is at the place they sit on a built thing: they meet it as they sit down, and as they get up. */
  const takesSeat = (p: Entity, q: Entity, states: ReadonlyMap<string, EntityState>): boolean => {
    if (!built.has(q.id) || !p.assetId.startsWith('person.')) return false;
    const { x, z } = states.get(p.id)!.position;
    const { scale } = p.transform;
    return (sitsAt.get(p.id) ?? []).some((seat) => Math.hypot(seat.x - x, seat.z - z) <= BY_THE_SEAT_M * scale && isSatOn(q, states.get(q.id)!, seat, scale));
  };

  // All of it is read off the camera's own way, as a plan draws it: a jolt takes it nowhere, and nobody out of the picture is in it for one.
  for (const t of fineTimes) {
    const state = evaluator.evaluate(t, false);
    const cam = state.camera;
    if (prevCam) {
      camTravel += Math.hypot(
        cam.position.x - prevCam.position.x,
        cam.position.y - prevCam.position.y,
        cam.position.z - prevCam.position.z,
      );
      camTurn += (Math.abs(wrap(cam.pan - prevCam.pan)) + Math.abs(wrap(cam.tilt - prevCam.tilt))) * DEG;
    }
    prevCam = cam;
    yMin = Math.min(yMin, cam.position.y);
    yMax = Math.max(yMax, cam.position.y);
    fMin = Math.min(fMin, cam.focalLength);
    fMax = Math.max(fMax, cam.focalLength);
    if (cam.position.y < sunk - 1e-6 && !belowSeen.has('camera')) belowSeen.set('camera', t);

    const states = new Map(state.entities.map((s) => [s.entityId, s]));
    const boxes = new Map<string, Box>();
    for (const e of solid) {
      const s = states.get(e.id);
      if (!s) continue;
      if (!isThere(e, t)) {
        lastPos.delete(e.id);
        continue;
      }
      boxes.set(e.id, boxOf(e, s.position, s.heading, drawn.get(e.id)));
      if (s.position.y < -0.02 && !belowSeen.has(e.id)) belowSeen.set(e.id, t);
      const spec = assetSpec(e.assetId);
      if (floor && isLayoutCrowd(e)) {
        const people = crowdPastFloor(e, floor, s);
        if (people > (pastFloor.get(e.id)?.people ?? 0)) pastFloor.set(e.id, { t: pastFloor.get(e.id)?.t ?? t, people });
      } else if (floor && !e.attachedTo && spec.motion !== 'flying' && s.position.y < STANDS_BELOW_M) {
        const { x, z } = s.position;
        const by = Math.hypot(Math.max(floor.x[0] - x, x - floor.x[1], 0), Math.max(floor.z[0] - z, z - floor.z[1], 0));
        // Up to its own half length past the edge it still reaches the floor: a car that drives in.
        const reach = isSizedThing(e) ? layoutEntityReach(e) : spec.footprint * e.transform.scale;
        const before = offFloor.get(e.id);
        if (by > reach && (!before || by > before.by + 0.01)) offFloor.set(e.id, { t: before?.t ?? t, by, x, z });
      }
      if (ceiling !== undefined) {
        const top = s.position.y + layoutEntityBox(e).max.y;
        if (top > ceiling + 0.02 && top > (tooTall.get(e.id)?.top ?? 0) + 0.01) tooTall.set(e.id, { t: tooTall.get(e.id)?.t ?? t, top });
      }
      const prev = lastPos.get(e.id);
      // The moment it comes: how it got there was seen by nobody.
      const comes = !prev && e.presence !== undefined && t > 0;
      if (!comes) maxSpeed.set(e.id, Math.max(maxSpeed.get(e.id) ?? 0, s.speed));
      if (prev)
        travelled.set(
          e.id,
          (travelled.get(e.id) ?? 0) + Math.hypot(s.position.x - prev.x, s.position.y - prev.y, s.position.z - prev.z),
        );
      lastPos.set(e.id, { ...s.position });
      if (carried(e)) {
        // Judged as its vehicle is, by the vehicle's own entry.
      } else if (comes) {
        // Nor is it judged by it.
      } else if (spec.motion === 'biped' || spec.motion === 'quadruped') {
        const ceiling = GAITS.run.maxSpeed * spec.speedScale * Math.max(giantPace(e.transform.scale), reels(e)) * LAYOUT_LIMITS.flagSpeedFactor;
        if (s.speed > ceiling && !speedSeen.has(e.id)) speedSeen.set(e.id, { t, v: s.speed });
      } else if (!layoutMovesByGait(e.assetId)) {
        const top = topDrivingSpeed(e.assetId);
        if (top !== null && s.speed > top * LAYOUT_LIMITS.flagSpeedFactor && !drivenSeen.has(e.id)) drivenSeen.set(e.id, { t, v: s.speed, top });
      }
      if (e.id === shot.camera.mountEntityId || insideSeen.has(e.id)) continue;
      // A person's room is wider than they are, and an extreme close-up of a face is rightly in it.
      if (hasMannequinRig(e.assetId)) {
        if (isInsidePerson(e, s, cam.position)) insideSeen.set(e.id, t);
      } else if (pointInBox(cam.position, boxes.get(e.id)!)) {
        const own = fromOwnOrigin(cam.position, s.position, s.heading);
        if (built.knows(e.id, e.id) ? built.holds(e.id, own) : !isSizedThing(e) || insideSolids(e, own)) insideSeen.set(e.id, t);
      }
    }
    for (let i = 0; i < solid.length; i++) {
      for (let j = i + 1; j < solid.length; j++) {
        const a = solid[i]!,
          b = solid[j]!;
        const k = pairKey(a.id, b.id);
        // A pair already told is not looked at again, but for the seat: the boxes of a person and
        // their seat meet on the way to it, before the gait says they sit.
        if (waits.has(k) || riding.has(k) || seatedPairs.has(k) || isOpenShape(a) || isOpenShape(b)) continue;
        const ba = boxes.get(a.id),
          bb = boxes.get(b.id);
        if (!ba || !bb) continue;
        const seated = (p: Entity, q: Entity) => {
          const { gait, position } = states.get(p.id)!;
          // Of what was built, only where it is like a seat: whoever sits down in a wall or a stage is in it.
          return p.assetId.startsWith('person.') && (gait === 'sit' || gait === 'lie') && (built.has(q.id) ? isSatOn(q, states.get(q.id)!, position, p.transform.scale) : isSeat(q));
        };
        if (seated(a, b) || seated(b, a)) {
          // A built thing can be a bench and a wall in one: whoever sits on it is told of the wall.
          if (!built.has(a.id) && !built.has(b.id) && built.deep(a, b, ba, bb) !== null) seatedPairs.add(k);
          continue;
        }
        if (overlapSeen.has(k) || roughSeen.has(k)) continue;
        // Two in a fight are closer than the boxes of two who pass: an elbow is thrown at half a metre.
        const meet: boolean | null = fighting.has(a.id) && fighting.has(b.id) ? Math.hypot(ba.cx - bb.cx, ba.cz - bb.cz) < FIGHTERS_MEET_M * Math.max(Math.min(1, (a.transform.scale + b.transform.scale) / 2), Math.min(a.transform.scale, b.transform.scale)) : built.deep(a, b, ba, bb) !== null
          && (built.knows(a.id, b.id) ? built.meet(k, a, b, [ba, bb], [states.get(a.id)!, states.get(b.id)!]) : meetsCrowd(a, b, (e) => states.get(e.id)) !== false);
        if (meet === false || takesSeat(a, b, states) || takesSeat(b, a, states)) continue;
        if (meet) overlapSeen.set(k, t);
        else roughSeen.set(k, t);
      }
    }
    for (const e of labelled) {
      const s = states.get(e.id);
      if (!s || !isThere(e, t)) continue;
      thereCount.set(e.id, (thereCount.get(e.id) ?? 0) + 1);
      const v = subjectView(cam, aspect, e, s);
      if (v.inFrame) {
        inFrameCount.set(e.id, (inFrameCount.get(e.id) ?? 0) + 1);
        if (!firstIn.has(e.id)) firstIn.set(e.id, t);
        lastIn.set(e.id, t);
      }
    }
    if (watch) watchEffects(watch, t, cam, states, boxes);
    moments.push({ t, boxes, states });
  }
  const partsOf = ({ a, b }: { a: Entity; b: Entity }): number => (a.parts?.length ?? 1) + (b.parts?.length ?? 1);
  for (const { k, a, b } of [...waiting].sort((one, other) => partsOf(one) - partsOf(other))) {
    for (const { t, boxes, states } of moments) {
      const [ba, bb] = [boxes.get(a.id), boxes.get(b.id)];
      if (!ba || !bb || built.deep(a, b, ba, bb) === null) continue;
      const meet = built.meet(k, a, b, [ba, bb], [states.get(a.id)!, states.get(b.id)!]);
      if (meet === false) continue;
      (meet ? overlapSeen : roughSeen).set(k, t);
      break;
    }
  }
  // Who is quick, or in a long shot, may go through a wall between two looks: past what they could not
  // have gone through unseen, the way from the one look to the next is held against it too.
  const between = new Map<number, OverlapLook>();
  const lookAt = (t: number): OverlapLook => {
    const known = between.get(t);
    if (known) return known;
    const states = new Map(evaluator.evaluate(t).entities.map((s) => [s.entityId, s]));
    const look = { t, states, boxes: new Map(solid.flatMap((e) => (states.has(e.id) && isThere(e, t) ? [[e.id, boxOf(e, states.get(e.id)!.position, states.get(e.id)!.heading, drawn.get(e.id))] as const] : []))) };
    between.set(t, look);
    return look;
  };
  /** The farthest each goes from one look to the next. */
  const strides = solid.map(({ id }) => moments.reduce((most, { states }, index) => {
    const [is, was] = [states.get(id)?.position, moments[index - 1]?.states.get(id)?.position];
    return is && was ? Math.max(most, Math.hypot(is.x - was.x, is.y - was.y, is.z - was.z)) : most;
  }, 0));
  let anyPassed = false;
  for (const [i, a] of solid.entries()) {
    for (let j = i + 1; j < solid.length; j++) {
      const b = solid[j]!;
      const k = pairKey(a.id, b.id);
      if (!built.knows(a.id, b.id) || strides[i]! + strides[j]! <= built.thin(a, b)) continue;
      if (overlapSeen.has(k) || roughSeen.has(k) || seatedPairs.has(k) || riding.has(k) || isOpenShape(a) || isOpenShape(b) || (fighting.has(a.id) && fighting.has(b.id))) continue;
      for (let index = 1; index < moments.length; index++) {
        const [from, to] = [moments[index - 1]!, moments[index]!];
        const passed = built.passed(k, a, b, from, to, lookAt);
        if (!passed || [from, to].some(({ states }) => takesSeat(a, b, states) || takesSeat(b, a, states))) continue;
        anyPassed = true;
        if (passed.known) overlapSeen.set(k, passed.t);
        else roughSeen.set(k, to.t);
        break;
      }
    }
  }
  if (waits.size > 0 || anyPassed) {
    // Written out as they were met: by the moment, and at one moment in the scene's own order.
    const nth = new Map(solid.map((e, index) => [e.id, index]));
    const place = (k: string): number => {
      const [one, other] = k.split('|').map((id) => nth.get(id)!) as [number, number];
      return Math.min(one, other) * solid.length + Math.max(one, other);
    };
    const inOrder = [...overlapSeen].sort(([a, from], [b, until]) => from - until || place(a) - place(b));
    overlapSeen.clear();
    for (const [k, t] of inOrder) overlapSeen.set(k, t);
  }
  // A flash is over between two samples: each that was missed is looked at in its own middle.
  for (const { t, effectId } of watch?.missed() ?? []) {
    const state = evaluator.evaluate(t, false);
    const states = new Map(state.entities.map((s) => [s.entityId, s]));
    const boxes = new Map(named.flatMap((e) => (states.has(e.id) && isThere(e, t) ? [[e.id, boxOf(e, states.get(e.id)!.position, states.get(e.id)!.heading)] as const] : [])));
    watchEffects(watch!, t, state.camera, states, boxes, effectId);
  }

  // A sit or a lie the samples never read as one: where its mark is the shot's last moment the
  // evaluator is still arriving there. It is told from the mark, which rests on the seat.
  for (const k of overlapSeen.keys()) {
    if (seatedPairs.has(k)) continue;
    const [a, b] = k.split('|') as [string, string];
    for (const [personId, seatId] of [
      [a, b],
      [b, a],
    ] as const) {
      const person = byId.get(personId);
      const seat = byId.get(seatId);
      if (!person || !seat || !person.assetId.startsWith('person.') || !isSeat(seat) || built.has(seatId)) continue;
      for (const mark of tracks.find((track) => track.entityId === personId)?.marks ?? []) {
        if (mark.gait !== 'sit' && mark.gait !== 'lie') continue;
        const there = evaluator.evaluate(Math.min(mark.time, shot.duration)).entities.find((state) => state.entityId === seatId);
        if (there && pointInBox({ ...mark.position, y: there.position.y }, roomOf(seat, there.position, there.heading))) seatedPairs.add(k);
      }
    }
  }

  const name = (eid: string) => layoutProblemSubject(byId.get(eid), eid);
  // A rider's own marks win over its ride from the first one on, and a subject with marks has
  // one at 0 s: it follows them for the whole shot and is never carried, whatever the edit said.
  // Told only where what it rides goes somewhere: on a truck that stands still a dancer with
  // marks is where the shot means them to be, and nothing is to be fixed.
  const goesSomewhere = (id: string | undefined): boolean => {
    for (let cursor = id, hops = 0; cursor !== undefined && hops < 8; cursor = byId.get(cursor)?.attachedTo, hops++) {
      if ((travelled.get(cursor) ?? 0) > MOVES_AT_ALL_M) return true;
    }
    return false;
  };
  for (const e of solid) {
    if (e.attachedTo === undefined || !marked.has(e.id) || !byId.has(e.attachedTo) || !goesSomewhere(e.attachedTo)) continue;
    problems.push({
      kind: 'rider_with_marks',
      severity: 'error',
      message: `${name(e.id)} is set to ride ${name(e.attachedTo)} but has marks of its own, so it follows them and is not carried: clear its marks for it to ride, or detach it`,
      entityIds: [e.id, e.attachedTo],
    });
  }
  for (const [k, t] of overlapSeen) {
    if (seatedPairs.has(k)) continue;
    const [a, b] = k.split('|') as [string, string];
    problems.push({
      kind: 'overlap',
      severity: 'error',
      message: `${name(a)} and ${name(b)} overlap at ${round1(t)}s`,
      entityIds: [a, b],
      t: round3(t),
    });
  }
  const rough = [...roughSeen].filter(([k]) => !overlapSeen.has(k)).map(([k, from]) => {
    const [a, b] = k.split('|') as [string, string];
    // How deep they get by their boxes: where their tries ended, and at every eighth moment after it.
    const met = moments.filter(({ t }, index) => t === from || (t > from && index % 8 === 0)).map(({ t, boxes }) => ({ t, deep: boxes.has(a) && boxes.has(b) ? (built.deep(byId.get(a)!, byId.get(b)!, boxes.get(a)!, boxes.get(b)!) ?? 0) : 0 }));
    return { a, b, parts: partsOf({ a: byId.get(a)!, b: byId.get(b)! }), ...met.reduce((deepest, one) => (one.deep > deepest.deep ? one : deepest)) };
  });
  if (rough.length > 0) {
    // Somebody comes first. Then the likeliest to be in each other: the deepest, and of those the one with the fewest parts, since what has many has air between them.
    const bodies = ({ a, b }: { a: string; b: string }): number => ([a, b].some((id) => isAlive(byId.get(id)!) || isLayoutCrowd(byId.get(id)!)) ? 1 : 0);
    const { a, b, t } = rough.reduce((best, one) => ((bodies(one) - bodies(best) || one.deep - best.deep || best.parts - one.parts) > 0 ? one : best));
    problems.push({
      kind: 'overlap',
      severity: 'warning',
      message: `${name(a)} and ${name(b)} may be in each other at ${round1(t)}s${rough.length > 1 ? `, and so may ${rough.length - 1} more ${rough.length > 2 ? 'pairs' : 'pair'}` : ''}: judged roughly, by the room each takes up and not by its parts, since there is too much in and around the built things here to look at every part`,
      entityIds: [a, b],
      t: round3(t),
    });
  }
  for (const { entityId, marks } of tracks) {
    const mover = byId.get(entityId);
    const inTime = [...marks].sort((a, b) => a.time - b.time);
    const slides = inTime.findIndex((mark, index) => {
      const next = inTime[index + 1];
      if (!mover || !next || mark.time >= shot.duration) return false;
      // A leg that ends on the ground is a dive or a fall, which goes somewhere: only a slow one is a slide.
      if (!liesAt(mark) && !(liesAt(next) && next.time - mark.time > GOES_DOWN_S)) return false;
      // Face down the whole way is how somebody swims.
      if (liesAt(mark) && liesAt(next) && Math.max(mark.joints!.bodyPitch!, next.joints!.bodyPitch!) < 0) return false;
      // The whole of the way there, bends and height too.
      const way = [mark.position, ...(next.via ?? []), next.position];
      const far = way.slice(1).reduce((sum, at, nth) => sum + Math.hypot(at.x - way[nth]!.x, at.y - way[nth]!.y, at.z - way[nth]!.z), 0);
      return far > LYING_TRAVEL_M * mover.transform.scale;
    });
    // On their feet at the next mark with none that gets them up, and quicker than anybody gets up
    // and, where it is somewhere else, takes a step.
    const springs = inTime.findIndex((mark, index) => {
      const next = inTime[index + 1];
      if (!next || next.time > shot.duration || !liesAt(mark) || liesAt(next) || next.joints) return false;
      const steps = next.via !== undefined || Math.hypot(next.position.x - mark.position.x, next.position.y - mark.position.y, next.position.z - mark.position.z) > 0.05;
      return next.time - mark.time - mark.hold < (steps ? UP_AND_A_STEP_S - 1e-6 : RISE_SECONDS - 0.1);
    });
    if (springs >= 0 && (slides < 0 || springs < slides)) {
      const [from, to] = [inTime[springs]!, inTime[springs + 1]!];
      problems.push({
        kind: 'springs_up',
        severity: 'error',
        message: `${name(entityId)} springs up off the ground from ${round1(from.time)}s to ${round1(to.time)}s: getting up takes ${RISE_SECONDS} s and a step, so put the mark at ${round1(to.time)}s at least ${UP_AND_A_STEP_S} s after they lie still`,
        entityIds: [entityId],
        t: round3(from.time),
      });
      continue;
    }
    const tips = inTime.findIndex((mark, index) => mark.time < shot.duration && index + 1 < inTime.length && idleRiseEnds(mark, inTime, index + 1) > index + 1);
    if (tips >= 0 && slides < 0) {
      const [from, to] = [inTime[tips]!, inTime[tips + 1]!];
      problems.push({
        kind: 'tips_over',
        severity: 'error',
        message: `${name(entityId)} tips over from ${round1(from.time)}s to ${round1(to.time)}s with no blow: a fight has them on the ground there, so move or remove their mark at ${round1(from.time)}s`,
        entityIds: [entityId],
        t: round3(from.time),
      });
    }
    if (slides < 0) continue;
    const [from, to] = [inTime[slides]!, inTime[slides + 1]!];
    problems.push({
      kind: 'slides_lying',
      severity: 'error',
      message: `${name(entityId)} slides along the ground from ${round1(from.time)}s to ${round1(to.time)}s: they lie there, and need ${RISE_SECONDS} s to get up before they go anywhere, so give them more time`,
      entityIds: [entityId],
      t: round3(from.time),
    });
  }
  for (const [eid, t] of belowSeen) {
    problems.push({
      kind: 'below_floor',
      severity: 'error',
      message: `${eid === 'camera' ? 'the camera' : name(eid)} is below the floor at ${round1(t)}s`,
      ...(eid === 'camera' ? {} : { entityIds: [eid] }),
      t: round3(t),
    });
  }
  for (const [eid, t] of insideSeen) {
    problems.push({
      kind: 'camera_inside_object',
      severity: 'error',
      message: `the camera is inside ${name(eid)} at ${round1(t)}s`,
      entityIds: [eid],
      t: round3(t),
    });
  }
  for (const [eid, s] of speedSeen) {
    problems.push({
      kind: 'impossible_speed',
      severity: 'error',
      message: `${name(eid)} moves at ${round1(s.v)} m/s at ${round1(s.t)}s, faster than its kind can`,
      entityIds: [eid],
      t: round3(s.t),
    });
  }
  // Every shot of a scene films the same people, so a close-up of one leaves the others out by
  // design: a subject is missing only where no shot of the scene ever shows it.
  const missing = named.filter((e) => !inFrameCount.get(e.id));
  const elsewhere = missing.length > 0 ? shownInOtherShots(scene, shot, missing) : new Set<string>();
  for (const e of missing) {
    if (!elsewhere.has(e.id))
      problems.push({
        kind: 'never_in_frame',
        severity: 'error',
        message: !thereCount.get(e.id)
          ? `${name(e.id)} is never there in this shot: it is ${presenceWords(e.presence, shot.duration) ?? 'there all along'}, and the shot is ${shot.duration}s`
          : e.presence
            ? `${name(e.id)} is never in frame while it is there`
            : `${name(e.id)} is never in frame`,
        entityIds: [e.id],
      });
  }
  if (named.length > 0 && missing.length === named.length) {
    problems.push({
      kind: 'nobody_in_frame',
      severity: 'warning',
      message: 'nobody who has a name is in the picture of this shot at any time: turn or move its camera, unless it is meant to be empty',
      t: 0,
    });
  }
  const missed = new Map<string, { hit: LayoutShotHit; by: number; more: number }>();
  for (const hit of hits) {
    const there = evaluator.evaluate(hit.t).entities;
    const by = blowFallsShort(hit, (id) => byId.get(id), (id) => there.find((one) => one.entityId === id));
    if (by === null) continue;
    const before = missed.get(`${hit.by}|${hit.on}`);
    if (before) before.more += 1;
    else missed.set(`${hit.by}|${hit.on}`, { hit, by, more: 0 });
  }
  for (const { hit, by, more } of missed.values()) {
    problems.push({
      kind: 'blow_misses',
      severity: 'error',
      message: `the ${fightMove(hit.move).name} of ${name(hit.by)} at ${round2(hit.t)}s ends ${round1(by)} m from ${name(hit.on)}${more > 0 ? `, and ${more} more of theirs miss` : ''}: one of them was changed after the fight was set, so set it again, with all of their beats in one perform_fight`,
      entityIds: [hit.by, hit.on],
      t: hit.t,
    });
  }
  const sceneFaces = facesOfReport({ scene, evaluator, measures: LAYOUT_VIEW_MEASURES });
  const faces = sceneFaces.in(shot);
  for (const who of new Set(faces.map((face) => face.who))) {
    const own = faces.filter((face) => face.who === who);
    const best = bestFace(own)!;
    // Nothing is said against a face that was not looked at.
    if (own.some((face) => face.seen === 'not-looked-at')) continue;
    // The shots of a scene film one performance, so a wide one need not show what a close one does.
    if (faceIsRead(best) || sceneFaces.mayBeReadElsewhere(who, shot)) continue;
    const t = best.bestFrom ?? best.t;
    problems.push({
      kind: 'face_unseen',
      severity: 'warning',
      message: best.faceDown
        ? `${name(who)} lies face down at ${round1(t)}s, so no camera can show the face: the gait fall lies on the back`
        : `no shot shows ${name(who)}'s face well enough to read it: here it is ${best.seen === 'out' ? 'out of frame' : best.seen === 'behind' ? 'turned away' : `too small (${best.size})`} at ${round1(t)}s; frame ${name(who)} alone with frame_subject at MS or closer, from the front`,
      entityIds: [who],
      t,
    });
  }
  const pulls = shot.camera.focus ?? [];
  pulls.forEach((pull, index) => {
    const entity = byId.get(pull.entityId);
    if (!entity) return;
    // From when the focus is on them to when the next pull takes it, or the shot ends: a pull that
    // the next one begins under never arrives, and is over there.
    const ends = Math.min(pulls[index + 1]?.time ?? shot.duration, shot.duration);
    const there = Math.min(pull.time + pull.duration, ends);
    const outAt = (t: number): boolean => {
      const state = evaluator.evaluate(t, false);
      const subject = state.entities.find((candidate) => candidate.entityId === pull.entityId);
      return subject !== undefined && (!isThere(entity, t) || !subjectView(state.camera, aspect, entity, subject).inFrame);
    };
    let out: number | null = outAt(there) ? there : null;
    for (let t = there + FOCUS_LOOK_S; out === null && t < ends; t += FOCUS_LOOK_S) if (outAt(t)) out = t;
    if (out === null) return;
    problems.push({
      kind: 'focus_unseen',
      severity: 'warning',
      message:
        out === there
          ? `the focus is on ${name(pull.entityId)} at ${round1(there)}s, who is out of the picture then`
          : `the focus stays on ${name(pull.entityId)}, who is out of the picture at ${round1(out)}s`,
      entityIds: [pull.entityId],
      t: round3(out),
    });
  });
  const moved = camTravel >= 0.25 || camTurn >= 3 || fMax / Math.max(fMin, 1e-6) >= 1.05;
  if (opts.cameraMoveRequested && !moved) {
    problems.push({
      kind: 'static_camera',
      severity: 'error',
      message: 'a camera move was asked for, but the camera does not move',
    });
  }
  if (floor && offFloor.size > 0) {
    const all = [...offFloor];
    const places = all
      .slice(0, NAMED_PER_LINE)
      .map(([eid, off]) => `${name(eid)} from ${round1(off.t)}s, as far as (${round1(off.x)}, ${round1(off.z)})`);
    const more = all.length - places.length;
    problems.push({
      kind: 'off_floor',
      severity: 'warning',
      message: `off the floor of ${assetSpec(kit!.assetId).name}, which is ${layoutFloorWords(floor)}: ${places.join(', ')}${more > 0 ? ` and ${more} more` : ''}`,
      entityIds: all.map(([eid]) => eid),
      t: round3(all[0]![1].t),
    });
  }
  for (const [eid, { t, people }] of pastFloor) {
    const crowd = crowdOf(byId.get(eid)!)!;
    const [widthM, depthM] = [floor!.x[1] - floor!.x[0], floor!.z[1] - floor!.z[0]];
    const most = Math.min(CROWD_COUNT.most, crowdRoom({ arrangement: crowd.arrangement, widthM: Math.min(widthM, CROWD_SIDE_M.most), depthM: Math.min(depthM, CROWD_SIDE_M.most) }));
    const indoors = ceiling !== undefined;
    problems.push({
      kind: 'off_floor',
      severity: 'warning',
      message: `${people} of the ${crowd.count} people of ${name(eid)} stand ${indoors ? 'through the walls' : 'past the edge'} from ${round1(t)}s: ${assetSpec(kit!.assetId).name} is ${metresWords(widthM)} by ${metresWords(depthM)} m and holds at most ${most} of them in this arrangement. Send add_crowd again with fewer or another widthM and depthM${stageOf(kit!) ? ', or make it larger with set_environment' : ''}`,
      entityIds: [eid],
      t: round3(t),
    });
  }
  if (tooTall.size > 0) {
    const all = [...tooTall];
    const more = all.length - Math.min(all.length, NAMED_PER_LINE);
    problems.push({
      kind: 'through_ceiling',
      severity: 'warning',
      message: `through the ceiling, which is ${round1(ceiling!)} m up: ${all.slice(0, NAMED_PER_LINE).map(([eid, { t, top }]) => `${name(eid)} from ${round1(t)}s, up to ${round1(top)} m`).join(', ')}${more > 0 ? ` and ${more} more` : ''}. Raise it with set_environment heightM`,
      entityIds: all.map(([eid]) => eid),
      t: round3(all[0]![1].t),
    });
  }
  for (const [eid, s] of drivenSeen) {
    problems.push({
      kind: 'vehicle_speed',
      severity: 'warning',
      message: `${name(eid)} moves at ${round1(s.v)} m/s at ${round1(s.t)}s, faster than its kind goes (about ${Math.round(s.top)} m/s at most): give it more time or less distance`,
      entityIds: [eid],
      t: round3(s.t),
    });
  }
  for (const w of evaluator.warnings()) {
    // The engine checks every mark's gait, and its advice is another gait: nothing to tell a car.
    const mover = byId.get(w.entityId);
    if (mover && !layoutMovesByGait(mover.assetId)) continue;
    if (mover && reels(mover) > 1 && w.verdict.impliedSpeed <= GAITS.run.maxSpeed * assetSpec(mover.assetId).speedScale * reels(mover)) continue;
    const way = tracks.find((track) => track.entityId === w.entityId)?.marks ?? [];
    const arrival = way.findIndex((mark) => mark.id === w.toMarkId);
    if (mover?.presence && arrival >= 0) {
      const [from, to] = [arrival > 0 ? way[arrival - 1]!.time + way[arrival - 1]!.hold : 0, way[arrival]!.time];
      // A way gone while away is a jump, and nobody sees how fast it was.
      const seen = [0.1, 0.3, 0.5, 0.7, 0.9].filter((share) => isThere(mover, from + (to - from) * share));
      if (seen.length < 3) continue;
    }
    problems.push({
      kind: 'gait_speed',
      severity: 'warning',
      message: `${name(w.entityId)}: leg ${w.legIndex + 1} at ${round1(w.verdict.impliedSpeed)} m/s is ${w.verdict.kind === 'tooFast' ? 'too fast' : 'too slow'} for "${w.gait}" (try ${w.verdict.suggestion})`,
      entityIds: [w.entityId],
    });
  }
  for (const c of evaluator.lineCrossings()) {
    problems.push({
      kind: 'line_crossing',
      severity: 'warning',
      message: `camera keys ${c.fromMark} to ${c.toMark} cross the line between the first two people`,
    });
  }

  // A blow or an expression at a moment its actor is not there is lost. Both are read as they are
  // stored, whether or not this build knows them: a blow on its mark, the face's beats beside the marks.
  const lost: { t: number; what: string; ids: string[] }[] = [];
  for (const track of tracks) {
    const actor = byId.get(track.entityId);
    if (!actor) continue;
    for (const mark of track.marks as { time: number; hit?: { on: string } }[]) {
      if (!mark.hit) continue;
      const other = byId.get(mark.hit.on);
      const at = `at ${round1(mark.time)}s`;
      if (!isThere(actor, mark.time)) lost.push({ t: mark.time, what: `${name(actor.id)} strikes ${at} and is not there then`, ids: [actor.id] });
      else if (other && !isThere(other, mark.time)) lost.push({ t: mark.time, what: `${name(actor.id)} strikes at ${name(other.id)} ${at}, who is not there then`, ids: [actor.id, other.id] });
    }
    for (const beat of (track as { layers?: { face?: { time: number }[] } }).layers?.face ?? []) {
      if (!isThere(actor, beat.time)) lost.push({ t: beat.time, what: `${name(actor.id)} acts with the face at ${round1(beat.time)}s and is not there then`, ids: [actor.id] });
    }
  }
  if (lost.length > 0) {
    lost.sort((a, b) => a.t - b.t);
    problems.push({
      kind: 'acts_while_absent',
      severity: 'warning',
      message: `${lost[0]!.what}${lost.length > 1 ? `, and ${lost.length - 1} more like it` : ''}: change the times with set_presence, or the action`,
      entityIds: lost[0]!.ids,
      t: round3(lost[0]!.t),
    });
  }
  const effects = watch?.report();
  const hiddenByEffects = watch?.hidden();
  if (watch) problems.push(...watch.warnings(named, name));
  // A huge thing alone in frame reads as any size at all.
  const huge = setShowsScale(kit) ? [] : solid.filter(isHuge);
  const alone = new Map<string, number[]>();
  const known = huge.length > 0 ? solid.filter(hasKnownSize) : [];

  const jumps = layoutCameraJumps(shot);
  if (jumps.length > 0) {
    problems.push({
      kind: 'camera_jumps',
      severity: 'warning',
      message: `${layoutCameraJumpWords(jumps, NAMED_PER_LINE)} inside one shot: ${LAYOUT_CAMERA_JUMP_WAY_OUT}`,
      t: round3(jumps[0]!.t),
    });
  }
  const { halts, turnHalts } = layoutCameraStops(shot);
  if (halts.length + turnHalts.length > 0) {
    const at = (times: number[]): string =>
      `${times.length > 1 ? 'keys' : 'key'} at ${times.slice(0, NAMED_PER_LINE).map((t) => `${round1(t)}s`).join(', ')}${times.length > NAMED_PER_LINE ? ` and ${times.length - NAMED_PER_LINE} more` : ''}`;
    // The keys of a camera on a vehicle are places on it: it stops there and the vehicle goes on.
    const rides = shot.camera.rig === 'carMount' ? shot.camera.mountEntityId : undefined;
    const said = [
      ...(halts.length > 0 ? [`the camera comes to a stop${rides ? ` on ${name(rides)}, which carries it on,` : ''} at its ${at(halts)}`] : []),
      ...(turnHalts.length > 0 ? [`the camera's turn or zoom comes to a stop at its ${at(turnHalts)}`] : []),
    ];
    problems.push({
      kind: 'camera_stops',
      severity: 'warning',
      message: `${said.join(', and ')}: set_camera_options with path "flow" takes it through without stopping`,
      t: round3(Math.min(...halts, ...turnHalts)),
    });
  }

  const camSamples: CameraSample[] = [];
  const subjectSamples = new Map<string, SubjectSample[]>(labelled.map((e) => [e.id, []]));
  for (const t of times) {
    const state = evaluator.evaluate(t, false);
    const cam = state.camera;
    camSamples.push({
      t,
      position: r3(cam.position),
      panDeg: round1(wrap(cam.pan) * DEG),
      tiltDeg: round1(cam.tilt * DEG),
      rollDeg: round1(cam.roll * DEG),
      focalMm: round1(cam.focalLength),
    });
    const sees = (e: Entity): boolean => {
      const s = state.entities.find((x) => x.entityId === e.id);
      return s !== undefined && isThere(e, t) && subjectView(cam, aspect, e, s).inFrame;
    };
    const lonely = huge.filter(sees);
    if (lonely.length > 0 && !known.some(sees)) for (const e of lonely) alone.set(e.id, [...(alone.get(e.id) ?? []), t]);
    for (const e of labelled) {
      const s = state.entities.find((x) => x.entityId === e.id);
      if (!s) continue;
      const v = subjectView(cam, aspect, e, s);
      subjectSamples.get(e.id)!.push({
        t,
        position: r3(s.position),
        inFrame: v.inFrame,
        ...(v.screen ? { screen: { x: round3(v.screen.x), y: round3(v.screen.y) } } : {}),
        fill: round3(v.fill),
        ...(v.inFrame ? { size: sizeFromFill(v.fill) } : {}),
        facing: v.facing,
        facingDeg: round1(v.facingDeg),
        speed: round3(s.speed),
        distance: round3(v.distance),
        ...(isThere(e, t) ? {} : { absent: true as const, inFrame: false }),
        ...(v.covers !== undefined ? { covers: round3(v.covers) } : {}),
        ...(v.people !== undefined ? { people: v.people } : {}),
      });
    }
  }

  if (lightDirectionIsSet(scene.environment)) {
    for (const e of labelled) {
      if (assetSpec(e.assetId).category !== 'people' || isLayoutCrowd(e)) continue;
      const dark = subjectSamples.get(e.id)!.find((sample) => {
        if (sample.absent || sample.facing !== 'front' || !sample.size || !['MCU', 'CU', 'ECU'].includes(sample.size)) return false;
        const { entities } = evaluator.evaluate(sample.t);
        const stateOf = (id: string) => entities.find((state) => state.entityId === id);
        return faceIsInShadow(scene.environment, stateOf(e.id)!, stateOf);
      });
      if (!dark) continue;
      problems.push({
        kind: 'face_in_shadow',
        severity: 'warning',
        message: `${name(e.id)}'s face is in shadow in a close view at ${round1(dark.t)}s, with the light behind them: move the light with set_light, or put a lamp in front of them`,
        entityIds: [e.id],
        t: dark.t,
      });
    }
  }

  const cues = shot.cues ?? [];
  const calls = (id: string) => (byId.has(id) ? name(id) : id);
  const advice = cueAdvice(cues, shot.duration, calls, (id, t) => {
    const state = evaluator.evaluate(t, false);
    const speaker = state.entities.find((one) => one.entityId === id);
    if (!speaker || !isThere(byId.get(id)!, t)) return 'out_of_frame';
    const looks = subjectView(state.camera, aspect, byId.get(id)!, speaker);
    if (!looks.inFrame) return 'out_of_frame';
    return looks.facing === 'back' && ['MCU', 'CU', 'ECU'].includes(sizeFromFill(looks.fill)) ? 'back_turned' : 'seen';
  });
  for (const { kind, message, t, by } of advice) problems.push({ kind, severity: 'warning', message, ...(by ? { entityIds: [by] } : {}), t: round3(t) });
  for (const [eid, when] of alone) {
    const e = byId.get(eid)!;
    problems.push({
      kind: 'no_scale_reference',
      severity: 'warning',
      message: `nothing of known size is in frame with ${name(eid)} (${metresWords(entityHeight(e.assetId, e.transform.scale, e.params))} m tall) ${when.length === times.length ? 'at any time' : `from ${round1(when[0]!)} to ${round1(when.at(-1)!)}s`}, so it may not read as huge: put a person or a vehicle near it`,
      entityIds: [eid],
      t: when[0]!,
    });
  }

  return {
    sceneId: scene.id,
    shotId: shot.id,
    shotName: shot.name,
    durationS: shot.duration,
    fps: shot.fps,
    aspect: shot.aspect,
    sensor: shot.camera.sensorId,
    rig: shot.camera.rig,
    cameraPath: shot.camera.path ?? 'stops',
    aimLock: shot.camera.trackEntityId ?? null,
    times,
    camera: {
      samples: camSamples,
      travelM: round3(camTravel),
      turnDeg: round1(camTurn),
      heightRangeM: [round3(yMin), round3(yMax)],
      focalRangeMm: [round1(fMin), round1(fMax)],
      moved,
    },
    subjects: labelled.map((e) => ({
      id: e.id,
      label: e.label?.text ?? e.id,
      assetId: e.assetId,
      heightM: round3(entityHeight(e.assetId, e.transform.scale, e.params)),
      ...(isSizedThing(e) ? { size: sizeWords(e) } : {}),
      ...(crowdOf(e) ? { people: crowdOf(e)!.count } : {}),
      samples: subjectSamples.get(e.id) ?? [],
      ...(e.presence ? { there: presenceWords(e.presence, shot.duration)! } : {}),
      inFrameShare: round3((inFrameCount.get(e.id) ?? 0) / (e.presence ? Math.max(1, thereCount.get(e.id) ?? 0) : fineN)),
      firstInFrameS: firstIn.has(e.id) ? round3(firstIn.get(e.id)!) : null,
      lastInFrameS: lastIn.has(e.id) ? round3(lastIn.get(e.id)!) : null,
      maxSpeed: round3(maxSpeed.get(e.id) ?? 0),
      travelledM: round3(travelled.get(e.id) ?? 0),
    })),
    ...(effects ? { effects } : {}),
    ...(hiddenByEffects && (hiddenByEffects.behind.length > 0 || hiddenByEffects.inFog.length > 0) ? { hiddenByEffects } : {}),
    entityCount: solid.length,
    hits,
    hitsPerSecond: round1(hits.length / shot.duration),
    lines: Object.entries(opts.linesOf ?? LAYOUT_REPORT_LINES).flatMap(([group, linesOf]) => linesFrom(group, linesOf, { scene, shot, evaluator, measures: LAYOUT_VIEW_MEASURES, ...(effects ? { effects } : {}) })),
    broughtDown: broughtDown(
      scene.entities.filter((e) => fighting.has(e.id)).map((e) => ({ id: e.id, y: e.transform.position.y })),
      new Map(tracks.map((track) => [track.entityId, track.marks])),
    ),
    problems,
  };
}

/** A group's lines; where working them out fails, a line that says so: the rest of the report is true without them. */
function linesFrom(group: string, linesOf: LayoutReportLines, shot: Parameters<LayoutReportLines>[0]): LayoutShotReport['lines'] {
  try {
    return linesOf(shot).map((line) => ({ ...line, group }));
  } catch (error) {
    return [{ group, name: group.toUpperCase(), says: 'could not be worked out', error }];
  }
}

/** How a feature measures something in a frame: as this report measures everything else. */
export const LAYOUT_VIEW_MEASURES: ViewMeasures = {
  project: projectPoint,
  sizeOf: (camera, state, heightM) => {
    const away = Math.hypot(camera.position.x - state.position.x, camera.position.y - state.position.y - heightM, camera.position.z - state.position.z);
    return sizeFromFill(heightM / (2 * Math.max(away, Math.min(NEAR_M, heightM / 20)) * Math.tan(camera.vfov / 2)));
  },
};

/** Every shot of the document (or of one scene). */
export function buildLayoutReport(
  doc: LayoutDoc,
  opts: LayoutReportOptions & { sceneId?: string } = {},
): LayoutShotReport[] {
  return doc.scenes
    .filter((s) => !opts.sceneId || s.id === opts.sceneId)
    .flatMap((s) => s.shots.map((shot) => buildLayoutShotReport(doc, shot.id, opts)));
}

/* ------------------------------- rendering --------------------------------- */

export const LAYOUT_REPORT_RENDER_LIMIT = 1500;
/** The same for a report on the subjects someone named, all of whom it gives. */
export const LAYOUT_REPORT_ASKED_LIMIT = 6000;
/** Problems, and warnings, one report gives: in its text and in the lists beside it alike. */
export const LAYOUT_PROBLEMS_PER_REPORT = 12;
/** Moves of a fight one report lists. Its text says how many there are. */
export const LAYOUT_HITS_PER_REPORT = 120;
/** Characters of the ids of the subjects a report left out. */
const LEFT_OUT_IDS_CHARACTERS = 240;

const f1 = (v: number) => (Math.abs(v) < 0.05 ? '0' : v.toFixed(1));
const f2 = (v: number) => v.toFixed(2).replace(/^0\./, '.').replace(/^-0\./, '-.');

/**
 * Compact plain text for a language model: at most LAYOUT_REPORT_RENDER_LIMIT characters per shot. Detail is
 * dropped in steps (`renderPlans`) until the shot fits.
 */
export function renderLayoutReport(report: LayoutShotReport | LayoutShotReport[]): string {
  const reports = Array.isArray(report) ? report : [report];
  return reports.map((shot) => renderLayoutShot(shot).text).join('\n\n');
}

export interface RenderedLayoutShot {
  text: string;
  /** The ids of the labelled subjects the text leaves out, for want of room. */
  notShown: string[];
  /** The names of the features' lines it leaves out. */
  linesNotShown: string[];
}

/** Moves of a fight a text gives at least, and all it gives in a report on something else. */
const LEAST_HITS = 8;
/** The name the moves of a fight are asked for by, like a feature's line. */
const FIGHT_LINE = 'FIGHT';
/** Every name a report on this shot can be asked for, beside its subjects' ids. */
export const layoutReportLineNames = (r: Pick<LayoutShotReport, 'lines' | 'hits'>): string[] => [...new Set([...(r.hits.length ? [FIGHT_LINE] : []), ...r.lines.map((line) => line.name)])];

/** How much of a report one try at its text gives. */
interface RenderPlan {
  /** Moments of the shot. */
  picks: number;
  /** Whether each moment has the subject's place on the ground. */
  pos: boolean;
  subjects: number;
  /** Whether the subjects left out are named, or only counted. */
  leftOutIds: boolean;
  /** Moves of a fight. */
  hits: number;
  /** Lines of the features, from the first. */
  lines: number;
  /** Whether the lines left out are named, or only counted. */
  leftOutLines: boolean;
  problems: number;
  warnings: number;
}

/**
 * The plans to try in turn, each giving less than the one before, until the text fits. Detail of the
 * subjects goes first, then the features' lines, whole and from the last one (the first `linesToKeep`
 * after two more subjects), and a long fight is told by its first moves. Then the PROBLEMS line gives fewer messages, so that the WARNINGS line, which
 * comes last, is whole. Only a shot with the longest words and every kind of fault gets past that:
 * it stops naming whom and what it left out, then gives fewer warnings, then no subjects. A line that gives
 * fewer messages than its list says so, and no line is cut in two.
 *
 * A report on what somebody named (`asked`) starts with few moves of a fight, where that was not
 * among it, and what was named goes last.
 */
function* renderPlans(r: LayoutShotReport, asked: readonly string[] | undefined, linesToKeep: number): Generator<RenderPlan> {
  const everyone = asked !== undefined;
  const { problems, warnings } = layoutProblemsAndWarnings(r);
  let plan: RenderPlan = {
    picks: 5,
    pos: true,
    subjects: Infinity,
    leftOutIds: true,
    hits: asked && !asked.includes(FIGHT_LINE) ? Math.min(r.hits.length, LEAST_HITS) : r.hits.length,
    lines: r.lines.length,
    leftOutLines: true,
    problems: Math.min(problems.length, LAYOUT_PROBLEMS_PER_REPORT),
    warnings: Math.min(warnings.length, LAYOUT_PROBLEMS_PER_REPORT),
  };
  const less = (change: Partial<RenderPlan>): RenderPlan => (plan = { ...plan, ...change });
  yield plan;
  yield less({ pos: false });
  yield less({ picks: 3 });
  if (!everyone) {
    // One at a time, or a few words more in a line below would cost a full shot half its people.
    for (let subjects = r.subjects.length - 1; subjects > 6; subjects--) yield less({ subjects });
    yield less({ subjects: 6 });
  }
  yield less({ picks: 2, ...(everyone ? {} : { subjects: 4 }) });
  if (!everyone) {
    while (plan.lines > linesToKeep) yield less({ lines: plan.lines - 1 });
    yield less({ subjects: 2 });
    while (plan.lines > 0) yield less({ lines: plan.lines - 1 });
  }
  while (plan.hits > LEAST_HITS) yield less({ hits: Math.max(LEAST_HITS, plan.hits - 4) });
  while (plan.problems > 1) yield less({ problems: plan.problems - 1 });
  yield less({ leftOutIds: false, leftOutLines: false });
  while (plan.warnings > 1) yield less({ warnings: plan.warnings - 1 });
  while (plan.lines > 0) yield less({ lines: plan.lines - 1 });
  while (!everyone && plan.subjects > 0) yield less({ subjects: plan.subjects - 1 });
}

/**
 * One shot's text, and whom it left out. With `only`, it is of those subjects and leaves none out
 * (the report must have been built with them: `includeUnlabelled` for one with no label).
 * `only` may name features' lines too (`layoutReportLineNames`), which are then given whole, and none else.
 * `askWords` ends the line that names whom it left out: how this reader asks for them, if it can.
 * `first`: the groups whose lines are the last to go, such as those an edit has just changed.
 */
export function renderLayoutShot(r: LayoutShotReport, { only, askWords, first = [] }: { only?: readonly string[]; askWords?: string; first?: readonly string[] } = {}): RenderedLayoutShot {
  const report = {
    ...r,
    ...(only
      ? {
          subjects: r.subjects.filter((subject) => only.includes(subject.id)),
          lines: r.lines.filter((line) => only.includes(line.name)).map((line) => ({ ...line, says: line.whole ?? line.says })),
        }
      : { lines: [...r.lines.filter((line) => first.includes(line.group)), ...r.lines.filter((line) => !first.includes(line.group))] }),
  };
  const limit = only ? LAYOUT_REPORT_ASKED_LIMIT : LAYOUT_REPORT_RENDER_LIMIT;
  const linesToKeep = report.lines.filter((line) => first.includes(line.group)).length;
  let text = '';
  let shown = 0;
  let lines = 0;
  for (const plan of renderPlans(report, only, linesToKeep)) {
    shown = plan.subjects;
    lines = plan.lines;
    text = renderShotWith(report, plan, askWords, only !== undefined);
    if (text.length <= limit) break;
  }
  return {
    // No layout the validator takes is known to need the cut: it is what makes the limit a limit.
    text: text.length <= limit ? text : `${text.slice(0, limit - 1)}…`,
    notShown: report.subjects.slice(shown).map((subject) => subject.id),
    linesNotShown: report.lines.slice(lines).map((line) => line.name),
  };
}

/** As many of these ids as there is room for, and how many more there are. */
function someIds(ids: readonly string[]): string {
  const named: string[] = [];
  let characters = 0;
  for (const id of ids) {
    characters += id.length + 2;
    if (characters > LEFT_OUT_IDS_CHARACTERS) break;
    named.push(id);
  }
  return `${named.join(', ')}${named.length < ids.length ? ` and ${ids.length - named.length} more` : ''}`;
}

function pickIndexes(n: number, picks: number): number[] {
  if (picks >= n) return Array.from({ length: n }, (_, i) => i);
  return Array.from({ length: picks }, (_, i) => Math.round((i * (n - 1)) / (picks - 1)));
}

function renderShotWith(r: LayoutShotReport, plan: RenderPlan, askWords?: string, asked = false): string {
  const idx = pickIndexes(r.times.length, plan.picks);
  const c = r.camera;
  const lines: string[] = [];
  lines.push(
    `SHOT ${r.shotId} "${r.shotName}" ${r.durationS}s ${r.fps}fps ${r.aspect} ${r.sensor} rig:${r.rig}${r.cameraPath === 'flow' ? ' path:flow' : ''}${r.aimLock ? ` aim-lock:${r.aimLock}` : ''} entities:${r.entityCount}`,
  );
  const cs = (s: CameraSample) =>
    `t${f1(s.t)} (${f1(s.position.x)},${f1(s.position.y)},${f1(s.position.z)}) pan${Math.round(s.panDeg)} tilt${Math.round(s.tiltDeg)}${s.rollDeg ? ` roll${Math.round(s.rollDeg)}` : ''} ${Math.round(s.focalMm)}mm`;
  lines.push(`CAM ${idx.map((i) => cs(c.samples[i]!)).join(' | ')}`);
  lines.push(
    `CAM moved:${c.moved ? 'yes' : 'no'} travel ${f1(c.travelM)}m turn ${Math.round(c.turnDeg)}° height ${f1(c.heightRangeM[0])}-${f1(c.heightRangeM[1])}m lens ${Math.round(c.focalRangeMm[0])}-${Math.round(c.focalRangeMm[1])}mm`,
  );
  const shown = r.subjects.slice(0, plan.subjects);
  for (const s of shown) {
    const parts = idx.map((i) => {
      const x = s.samples[i];
      if (!x) return '-';
      if (x.absent) return `t${f1(x.t)} not there`;
      const pos = plan.pos
        ? ` (${f1(x.position.x)},${f1(x.position.z)}${x.position.y > 0.05 ? `,y${f1(x.position.y)}` : ''})`
        : '';
      const view = x.inFrame ? `${x.size} @${f2(x.screen!.x)},${f2(x.screen!.y)}${x.covers ? ` covers ${Math.max(1, Math.round(x.covers * 100))}%` : ''}${x.people !== undefined ? ` ${x.people} of ${s.people}` : ''} ${x.facing}` : `off-frame ${x.facing}`;
      return `t${f1(x.t)}${pos} ${view}${x.speed > 0.05 ? ` ${f1(x.speed)}m/s` : ''}`;
    });
    lines.push(`${s.label} [${s.id} ${s.assetId}]${s.size ? ` ${s.size}` : ''}${s.there ? ` ${s.there}` : ''} in-frame ${Math.round(s.inFrameShare * 100)}%: ${parts.join(' | ')}`);
  }
  const left = r.subjects.slice(shown.length).map((s) => s.id);
  if (left.length) lines.push(`(+${left.length} more labelled subjects${plan.leftOutIds ? `: ${someIds(left)}` : ''}${askWords ? `. ${askWords}` : ''})`);
  if (r.hits.length) lines.push(hitsLine(r, plan.hits));
  for (const line of r.lines.slice(0, plan.lines)) lines.push(`${line.name}: ${line.says}`);
  const without = r.lines.slice(plan.lines).map((line) => line.name);
  if (without.length) lines.push(`(left out: ${plan.leftOutLines ? without.join(', ') : `${without.length} lines`}${asked ? '. Too long for one report' : askWords ? `. ${askWords}` : ''})`);
  const { problems, warnings } = layoutProblemsAndWarnings(r);
  // "None" would read as if nobody were hidden, so it is said there, and there alone.
  const unknown = problems.length ? undefined : warnings.find(({ kind }) => kind === 'hidden_unknown');
  const advice = warnings.filter((warning) => warning !== unknown);
  lines.push(`PROBLEMS: ${problems.length ? messagesOf(problems, plan.problems, 'problems') : unknown ? `none found, but ${unknown.message}` : 'none'}`);
  if (advice.length) lines.push(`WARNINGS (advice): ${messagesOf(advice, plan.warnings, 'warnings')}`);
  return lines.join('\n');
}

/**
 * A fight in words, by the ids: `f-1>f-2 0.4 jab head blocked, 0.86 cross head lands; f-2>f-1 …`.
 * Who strikes whom is said once for as long as it stays the same.
 */
export function hitsInWords(hits: LayoutShotReport['hits']): string {
  let pair = '';
  const said = hits.map((hit, index) => {
    const now = `${hit.by}>${hit.on}`;
    const start = now === pair ? (index ? ', ' : '') : `${index ? '; ' : ''}${now} `;
    pair = now;
    return `${start}${round2(hit.t)} ${hit.move} ${hit.at} ${hit.outcome}`;
  });
  return said.join('');
}

function hitsLine(r: LayoutShotReport, most: number): string {
  const left = r.hits.length - most;
  const listed = r.hits.length > LAYOUT_HITS_PER_REPORT ? `the hits list has the first ${LAYOUT_HITS_PER_REPORT}` : 'in the hits list';
  return `FIGHT ${r.hits.length} moves, ${r.hitsPerSecond} a second (who>whom, second, move, where, what came of it): ${hitsInWords(r.hits.slice(0, most))}${left > 0 ? `; and ${left} more (${listed})` : ''}${r.broughtDown.length > 0 ? `. ${broughtDownInWords(r.broughtDown)}` : ''}`;
}

/** What a report found, in the two words its text and its readers use for it. */
export function layoutProblemsAndWarnings(r: Pick<LayoutShotReport, 'problems'>): { problems: LayoutProblem[]; warnings: LayoutProblem[] } {
  return {
    problems: r.problems.filter((p) => p.severity === 'error'),
    warnings: r.problems.filter((p) => p.severity === 'warning'),
  };
}

/** The first so many of these messages, how many more there are, and where, when the list beside the text has more. */
function messagesOf(found: readonly LayoutProblem[], most: number, list: 'problems' | 'warnings'): string {
  const said = found.slice(0, most).map((p) => p.message).join('; ');
  if (found.length <= most) return said;
  const listed = found.length > LAYOUT_PROBLEMS_PER_REPORT ? `the first ${LAYOUT_PROBLEMS_PER_REPORT}` : 'them all';
  return `${said}; and ${found.length - most} more${most < LAYOUT_PROBLEMS_PER_REPORT ? ` (the ${list} list has ${listed})` : ''}`;
}

/* --------------------------------- utils ----------------------------------- */

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}
function round2(v: number): number {
  return Math.round(v * 100) / 100;
}
function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
function r3(p: V3): V3 {
  return { x: round3(p.x), y: round3(p.y), z: round3(p.z) };
}
