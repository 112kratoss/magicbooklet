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
 * What it cannot tell: whether one thing hides another (a car in front of a person still counts
 * the person as in frame), what a face is doing, light and focus, the limbs of a motion preset
 * (it follows the root), and the walls of an environment kit, which is one entity to it.
 */

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import { ASPECT_RATIOS, SHOT_SIZES } from '@/vendor/blockout/engine/camera';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { GAITS } from '@/vendor/blockout/engine/gaits';
import type { CameraState, Entity, Scene, Shot, ShotSizeId, V3 } from '@/vendor/blockout/engine/types';

import { LAYOUT_LIMITS, type LayoutDoc } from './layout-doc-limits';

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

/** Project a world point through a camera state for a frame of the given aspect (width / height). */
export function projectPoint(
  camera: Pick<CameraState, 'position' | 'pan' | 'tilt' | 'roll' | 'vfov'>,
  aspect: number,
  p: V3,
): Projection {
  const basis = cameraBasis(camera.pan, camera.tilt, camera.roll);
  const d = { x: p.x - camera.position.x, y: p.y - camera.position.y, z: p.z - camera.position.z };
  const xc = dot(d, basis.right);
  const yc = dot(d, basis.up);
  const zc = dot(d, basis.forward);
  const tanV = Math.tan(camera.vfov / 2);
  const tanH = tanV * aspect;
  const ndcX = zc !== 0 ? xc / (zc * tanH) : Infinity;
  const ndcY = zc !== 0 ? yc / (zc * tanV) : Infinity;
  return { x: (ndcX + 1) / 2, y: (1 - ndcY) / 2, depth: zc, ndcX, ndcY };
}

const NEAR = 0.05;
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
}

export interface SubjectReport {
  id: string;
  label: string;
  assetId: string;
  heightM: number;
  samples: SubjectSample[];
  /** Share of the fine samples with the subject in frame, 0..1. */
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
  | 'static_camera'
  | 'gait_speed'
  | 'line_crossing';

export interface LayoutProblem {
  kind: LayoutProblemKind;
  severity: 'error' | 'warning';
  message: string;
  entityIds?: string[];
  t?: number;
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
  entityCount: number;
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
}

/* -------------------------------- geometry --------------------------------- */

const DEG = 180 / Math.PI;
const wrap = (a: number) => {
  let d = a % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return d;
};

interface Box {
  cx: number;
  cz: number;
  heading: number;
  halfLength: number;
  halfWidth: number;
  y0: number;
  y1: number;
}

function boxOf(entity: Entity, position: V3, heading: number): Box {
  const spec = assetSpec(entity.assetId);
  const fp = spec.footprint * entity.transform.scale;
  const elongated =
    spec.motion === 'wheeled' || spec.motion === 'rail' || spec.motion === 'flying' || spec.motion === 'quadruped';
  const h = entityHeight(entity.assetId, entity.transform.scale, entity.params);
  return {
    cx: position.x,
    cz: position.z,
    heading,
    halfLength: fp,
    halfWidth: elongated ? Math.max(0.25, fp * 0.4) : fp,
    y0: position.y,
    y1: position.y + h,
  };
}

/** 2D oriented-box overlap (separating axes), both boxes shrunk by `shrink`. */
function boxesOverlap(a: Box, b: Box, shrink: number): boolean {
  if (Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) < 0.1) return false;
  const axes = (box: Box) => {
    const f = { x: -Math.sin(box.heading), z: -Math.cos(box.heading) };
    return [f, { x: -f.z, z: f.x }];
  };
  const corners = (box: Box) => {
    const [f, r] = axes(box) as [{ x: number; z: number }, { x: number; z: number }];
    const l = box.halfLength * shrink;
    const w = box.halfWidth * shrink;
    return [
      { x: box.cx + f.x * l + r.x * w, z: box.cz + f.z * l + r.z * w },
      { x: box.cx + f.x * l - r.x * w, z: box.cz + f.z * l - r.z * w },
      { x: box.cx - f.x * l + r.x * w, z: box.cz - f.z * l + r.z * w },
      { x: box.cx - f.x * l - r.x * w, z: box.cz - f.z * l - r.z * w },
    ];
  };
  const ca = corners(a);
  const cb = corners(b);
  for (const axis of [...axes(a), ...axes(b)]) {
    const pa = ca.map((c) => c.x * axis.x + c.z * axis.z);
    const pb = cb.map((c) => c.x * axis.x + c.z * axis.z);
    if (Math.max(...pa) < Math.min(...pb) || Math.max(...pb) < Math.min(...pa)) return false;
  }
  return true;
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

function subjectView(camera: CameraState, aspect: number, entity: Entity, position: V3, heading: number) {
  const h = entityHeight(entity.assetId, entity.transform.scale, entity.params);
  let base = { ...position };
  let top = { x: position.x, y: position.y + h, z: position.z };
  const pb = projectPoint(camera, aspect, base);
  const pt = projectPoint(camera, aspect, top);
  let inFrame = false;
  let screen: { x: number; y: number } | undefined;
  let fill = 0;
  if (pb.depth >= NEAR || pt.depth >= NEAR) {
    // Clip the subject's vertical axis at the near plane.
    if (pb.depth < NEAR || pt.depth < NEAR) {
      const s = (NEAR - pb.depth) / (pt.depth - pb.depth);
      const cut = {
        x: base.x + (top.x - base.x) * s,
        y: base.y + (top.y - base.y) * s,
        z: base.z + (top.z - base.z) * s,
      };
      if (pb.depth < NEAR) base = cut;
      else top = cut;
    }
    const steps = 12;
    let sx = 0;
    let sy = 0;
    let n = 0;
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const q = projectPoint(camera, aspect, {
        x: base.x + (top.x - base.x) * u,
        y: base.y + (top.y - base.y) * u,
        z: base.z + (top.z - base.z) * u,
      });
      if (q.depth >= NEAR && inside(q)) {
        sx += q.x;
        sy += q.y;
        n++;
      }
    }
    if (n > 0) {
      inFrame = true;
      screen = { x: sx / n, y: sy / n };
    }
    const qb = projectPoint(camera, aspect, base);
    const qt = projectPoint(camera, aspect, top);
    fill = Math.abs(qb.y - qt.y);
    // Seen from above, height says little: use the footprint across the frame's vertical too.
    const basis = cameraBasis(camera.pan, camera.tilt, camera.roll);
    const uh = Math.hypot(basis.up.x, basis.up.z);
    if (uh > 0.3) {
      const fp = assetSpec(entity.assetId).footprint * entity.transform.scale;
      const mid = { x: position.x, y: position.y + h / 2, z: position.z };
      const ux = (basis.up.x / uh) * fp;
      const uz = (basis.up.z / uh) * fp;
      const q1 = projectPoint(camera, aspect, { x: mid.x + ux, y: mid.y, z: mid.z + uz });
      const q2 = projectPoint(camera, aspect, { x: mid.x - ux, y: mid.y, z: mid.z - uz });
      if (q1.depth >= NEAR && q2.depth >= NEAR) fill = Math.max(fill, Math.abs(q1.y - q2.y));
    }
  }
  // Facing: angle from the subject's forward to the camera, seen from above.
  const fx = -Math.sin(heading);
  const fz = -Math.cos(heading);
  const tx = camera.position.x - position.x;
  const tz = camera.position.z - position.z;
  const signed = Math.atan2(fx * tz - fz * tx, fx * tx + fz * tz) * DEG;
  // atan2(cross, dot) with cross = f × toCam (y component, sign flipped so + = subject's left).
  const facingDeg = -signed;
  const a = Math.abs(facingDeg);
  const facing: Facing = a < 50 ? 'front' : a > 130 ? 'back' : 'profile';
  const distance = Math.hypot(
    position.x - camera.position.x,
    position.y + h / 2 - camera.position.y,
    position.z - camera.position.z,
  );
  return { inFrame, screen, fill, facing, facingDeg, distance, height: h };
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

export function buildLayoutShotReport(
  doc: LayoutDoc,
  shotId: string,
  opts: LayoutReportOptions = {},
): LayoutShotReport {
  const scene = doc.scenes.find((s) => s.shots.some((x) => x.id === shotId));
  if (!scene) throw new Error(`no shot "${shotId}"`);
  const shot = scene.shots.find((x) => x.id === shotId)!;
  const evaluator = new ShotEvaluator(scene, shot);
  const aspect = ASPECT_RATIOS[shot.aspect];
  const n = Math.max(2, opts.samples ?? 9);
  const fineN = Math.max(n, opts.fineSamples ?? 241);
  const times = Array.from({ length: n }, (_, i) => round3((shot.duration * i) / (n - 1)));
  const fineTimes = Array.from({ length: fineN }, (_, i) => (shot.duration * i) / (fineN - 1));
  const byId = new Map(scene.entities.map((e) => [e.id, e]));
  const isKit = (e: Entity) => assetSpec(e.assetId).category === 'environment';
  const named = scene.entities.filter((e) => e.label && !isKit(e));
  const labelled = opts.includeUnlabelled ? scene.entities.filter((e) => !isKit(e)) : named;
  const solid = scene.entities.filter((e) => !isKit(e));
  const riding = riders(scene, shot);
  const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

  const problems: LayoutProblem[] = [];
  const overlapSeen = new Map<string, number>();
  const speedSeen = new Map<string, { t: number; v: number }>();
  const belowSeen = new Map<string, number>();
  const insideSeen = new Map<string, number>();
  const inFrameCount = new Map<string, number>();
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

  for (const t of fineTimes) {
    const state = evaluator.evaluate(t);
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
    if (cam.position.y < 0.05 && !belowSeen.has('camera')) belowSeen.set('camera', t);

    const states = new Map(state.entities.map((s) => [s.entityId, s]));
    const boxes = new Map<string, Box>();
    for (const e of solid) {
      const s = states.get(e.id);
      if (!s) continue;
      boxes.set(e.id, boxOf(e, s.position, s.heading));
      if (s.position.y < -0.02 && !belowSeen.has(e.id)) belowSeen.set(e.id, t);
      const spec = assetSpec(e.assetId);
      maxSpeed.set(e.id, Math.max(maxSpeed.get(e.id) ?? 0, s.speed));
      const prev = lastPos.get(e.id);
      if (prev)
        travelled.set(
          e.id,
          (travelled.get(e.id) ?? 0) + Math.hypot(s.position.x - prev.x, s.position.y - prev.y, s.position.z - prev.z),
        );
      lastPos.set(e.id, { ...s.position });
      if (spec.motion === 'biped' || spec.motion === 'quadruped') {
        const ceiling = GAITS.run.maxSpeed * spec.speedScale * LAYOUT_LIMITS.flagSpeedFactor;
        if (s.speed > ceiling && !speedSeen.has(e.id)) speedSeen.set(e.id, { t, v: s.speed });
      }
      if (e.id !== shot.camera.mountEntityId && pointInBox(cam.position, boxes.get(e.id)!) && !insideSeen.has(e.id))
        insideSeen.set(e.id, t);
    }
    for (let i = 0; i < solid.length; i++) {
      for (let j = i + 1; j < solid.length; j++) {
        const a = solid[i]!,
          b = solid[j]!;
        const k = pairKey(a.id, b.id);
        if (overlapSeen.has(k) || riding.has(k)) continue;
        const ba = boxes.get(a.id),
          bb = boxes.get(b.id);
        if (!ba || !bb) continue;
        const seated = (p: Entity, q: Entity) => {
          const g = states.get(p.id)?.gait;
          return (
            p.assetId.startsWith('person.') &&
            (g === 'sit' || g === 'lie') &&
            assetSpec(q.assetId).category === 'furniture'
          );
        };
        if (seated(a, b) || seated(b, a)) continue;
        if (boxesOverlap(ba, bb, 0.85)) overlapSeen.set(k, t);
      }
    }
    for (const e of labelled) {
      const s = states.get(e.id);
      if (!s) continue;
      const v = subjectView(cam, aspect, e, s.position, s.heading);
      if (v.inFrame) {
        inFrameCount.set(e.id, (inFrameCount.get(e.id) ?? 0) + 1);
        if (!firstIn.has(e.id)) firstIn.set(e.id, t);
        lastIn.set(e.id, t);
      }
    }
  }

  const name = (eid: string) => layoutProblemSubject(byId.get(eid), eid);
  for (const [k, t] of overlapSeen) {
    const [a, b] = k.split('|') as [string, string];
    problems.push({
      kind: 'overlap',
      severity: 'error',
      message: `${name(a)} and ${name(b)} overlap at ${round1(t)}s`,
      entityIds: [a, b],
      t: round3(t),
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
  for (const e of named) {
    if (!inFrameCount.get(e.id))
      problems.push({
        kind: 'never_in_frame',
        severity: 'error',
        message: `${name(e.id)} is never in frame`,
        entityIds: [e.id],
      });
  }
  const moved = camTravel >= 0.25 || camTurn >= 3 || fMax / Math.max(fMin, 1e-6) >= 1.05;
  if (opts.cameraMoveRequested && !moved) {
    problems.push({
      kind: 'static_camera',
      severity: 'error',
      message: 'a camera move was asked for, but the camera does not move',
    });
  }
  for (const w of evaluator.warnings()) {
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

  const camSamples: CameraSample[] = [];
  const subjectSamples = new Map<string, SubjectSample[]>(labelled.map((e) => [e.id, []]));
  for (const t of times) {
    const state = evaluator.evaluate(t);
    const cam = state.camera;
    camSamples.push({
      t,
      position: r3(cam.position),
      panDeg: round1(wrap(cam.pan) * DEG),
      tiltDeg: round1(cam.tilt * DEG),
      rollDeg: round1(cam.roll * DEG),
      focalMm: round1(cam.focalLength),
    });
    for (const e of labelled) {
      const s = state.entities.find((x) => x.entityId === e.id);
      if (!s) continue;
      const v = subjectView(cam, aspect, e, s.position, s.heading);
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
      });
    }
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
      samples: subjectSamples.get(e.id) ?? [],
      inFrameShare: round3((inFrameCount.get(e.id) ?? 0) / fineN),
      firstInFrameS: firstIn.has(e.id) ? round3(firstIn.get(e.id)!) : null,
      lastInFrameS: lastIn.has(e.id) ? round3(lastIn.get(e.id)!) : null,
      maxSpeed: round3(maxSpeed.get(e.id) ?? 0),
      travelledM: round3(travelled.get(e.id) ?? 0),
    })),
    entityCount: solid.length,
    problems,
  };
}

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

const f1 = (v: number) => (Math.abs(v) < 0.05 ? '0' : v.toFixed(1));
const f2 = (v: number) => v.toFixed(2).replace(/^0\./, '.').replace(/^-0\./, '-.');

/**
 * Compact plain text for a language model: at most LAYOUT_REPORT_RENDER_LIMIT characters per shot. Detail is
 * dropped in steps (fewer samples, then fewer subjects) until the shot fits.
 */
export function renderLayoutReport(report: LayoutShotReport | LayoutShotReport[]): string {
  const reports = Array.isArray(report) ? report : [report];
  return reports.map(renderShot).join('\n\n');
}

function renderShot(r: LayoutShotReport): string {
  for (const plan of [
    { picks: 5, pos: true, subjects: Infinity },
    { picks: 5, pos: false, subjects: Infinity },
    { picks: 3, pos: false, subjects: Infinity },
    { picks: 3, pos: false, subjects: 6 },
    { picks: 2, pos: false, subjects: 4 },
  ]) {
    const text = renderShotWith(r, plan.picks, plan.pos, plan.subjects);
    if (text.length <= LAYOUT_REPORT_RENDER_LIMIT) return text;
  }
  return renderShotWith(r, 2, false, 2).slice(0, LAYOUT_REPORT_RENDER_LIMIT - 1) + '…';
}

function pickIndexes(n: number, picks: number): number[] {
  if (picks >= n) return Array.from({ length: n }, (_, i) => i);
  return Array.from({ length: picks }, (_, i) => Math.round((i * (n - 1)) / (picks - 1)));
}

function renderShotWith(r: LayoutShotReport, picks: number, withPos: boolean, maxSubjects: number): string {
  const idx = pickIndexes(r.times.length, picks);
  const c = r.camera;
  const lines: string[] = [];
  lines.push(
    `SHOT ${r.shotId} "${r.shotName}" ${r.durationS}s ${r.fps}fps ${r.aspect} ${r.sensor} rig:${r.rig}${r.aimLock ? ` aim-lock:${r.aimLock}` : ''} entities:${r.entityCount}`,
  );
  const cs = (s: CameraSample) =>
    `t${f1(s.t)} (${f1(s.position.x)},${f1(s.position.y)},${f1(s.position.z)}) pan${Math.round(s.panDeg)} tilt${Math.round(s.tiltDeg)}${s.rollDeg ? ` roll${Math.round(s.rollDeg)}` : ''} ${Math.round(s.focalMm)}mm`;
  lines.push(`CAM ${idx.map((i) => cs(c.samples[i]!)).join(' | ')}`);
  lines.push(
    `CAM moved:${c.moved ? 'yes' : 'no'} travel ${f1(c.travelM)}m turn ${Math.round(c.turnDeg)}° height ${f1(c.heightRangeM[0])}-${f1(c.heightRangeM[1])}m lens ${Math.round(c.focalRangeMm[0])}-${Math.round(c.focalRangeMm[1])}mm`,
  );
  const shown = r.subjects.slice(0, maxSubjects);
  for (const s of shown) {
    const parts = idx.map((i) => {
      const x = s.samples[i];
      if (!x) return '-';
      const pos = withPos
        ? ` (${f1(x.position.x)},${f1(x.position.z)}${x.position.y > 0.05 ? `,y${f1(x.position.y)}` : ''})`
        : '';
      const view = x.inFrame ? `${x.size} @${f2(x.screen!.x)},${f2(x.screen!.y)} ${x.facing}` : `off-frame ${x.facing}`;
      return `t${f1(x.t)}${pos} ${view}${x.speed > 0.05 ? ` ${f1(x.speed)}m/s` : ''}`;
    });
    lines.push(`${s.label} [${s.id} ${s.assetId}] in-frame ${Math.round(s.inFrameShare * 100)}%: ${parts.join(' | ')}`);
  }
  if (r.subjects.length > shown.length) lines.push(`(+${r.subjects.length - shown.length} more labelled subjects)`);
  const errors = r.problems.filter((p) => p.severity === 'error');
  const warnings = r.problems.filter((p) => p.severity === 'warning');
  lines.push(errors.length ? `PROBLEMS: ${errors.map((p) => p.message).join('; ')}` : 'PROBLEMS: none');
  if (warnings.length) lines.push(`WARNINGS: ${warnings.map((p) => p.message).join('; ')}`);
  return lines.join('\n');
}

/* --------------------------------- utils ----------------------------------- */

function round1(v: number): number {
  return Math.round(v * 10) / 10;
}
function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}
function r3(p: V3): V3 {
  return { x: round3(p.x), y: round3(p.y), z: round3(p.z) };
}
