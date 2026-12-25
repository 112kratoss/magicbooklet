// Modified by Magic Booklet in 2026; see MODIFICATIONS.md.
/**
 * The heart of Blockout: state(t).
 *
 * ShotEvaluator compiles a (scene, shot) pair into precomputed travel legs
 * and answers "where is everything at time t?" as a PURE function — no wall
 * clock, no incremental state. Playback, video export, stills, and glTF
 * baking all call the same evaluator, which is what makes exports
 * deterministic across machines.
 */

import { assetSpec, entityHeight, giantPace } from './assets'
import { ASPECT_RATIOS, verticalFov } from './camera'
import { easedProgress, lerp, lerpAngle, smoothstep } from './easing'
import { GAITS, checkSpeed, type SpeedVerdict } from './gaits'
import { Path, headingOf } from './path'
import { RigNoise } from './rigs'
import type {
  ActorMark,
  CameraMark,
  CameraState,
  Entity,
  EntityState,
  GaitId,
  MarkBase,
  Scene,
  Shot,
  ShotState,
  V3,
  PoseBeat,
} from './types'

/**
 * Interpolate two joint-offset maps (missing keys read as 0). Returns
 * undefined when both sides are empty so unposed actors stay allocation-free.
 */
function lerpJoints(
  from: Record<string, number> | undefined,
  to: Record<string, number> | undefined,
  u: number
): Record<string, number> | undefined {
  if (!from && !to) return undefined
  const out: Record<string, number> = {}
  const keys = new Set([...Object.keys(from ?? {}), ...Object.keys(to ?? {})])
  for (const key of keys) {
    out[key] = (from?.[key] ?? 0) + ((to?.[key] ?? 0) - (from?.[key] ?? 0)) * u
  }
  return out
}

interface Leg<M extends MarkBase> {
  from: M
  to: M
  departTime: number
  arriveTime: number
  path: Path
  /** Cumulative travel distance at the start of this leg. */
  distanceBefore: number
}

function buildLegs<M extends MarkBase>(marks: M[]): Leg<M>[] {
  const sorted = [...marks].sort((a, b) => a.time - b.time)
  const legs: Leg<M>[] = []
  let distanceBefore = 0
  for (let i = 0; i < sorted.length - 1; i++) {
    const from = sorted[i]!
    const to = sorted[i + 1]!
    // A hold reaching past the next mark's arrival would leave a 1ms
    // teleport; truncate the hold so there is always a real travel window.
    const departTime = Math.min(from.time + from.hold, Math.max(from.time, to.time - 0.1))
    const arriveTime = Math.max(to.time, departTime + 0.001)
    const points: V3[] = [from.position, ...(to.via ?? []), to.position]
    const path = new Path(points)
    legs.push({ from, to, departTime, arriveTime, path, distanceBefore })
    distanceBefore += path.length
  }
  return legs
}

/** Evaluate a mark track at time t: position, heading, progress info. */
function evaluateTrack<M extends MarkBase>(
  marks: M[],
  legs: Leg<M>[],
  t: number
): {
  position: V3
  travelHeading: number | null
  distanceTravelled: number
  speed: number
  leg: Leg<M> | null
  /** Mark we are at / most recently arrived at (null while travelling). */
  atMark: M | null
  legProgress: number
} {
  // Magic Booklet: the legs are in order of time already, and there are none of a single mark.
  const first = legs[0]?.from ?? marks[0]!
  // Only handle "before the first mark" here — holding AT a mark is the
  // legs loop's job, which respects the truncated departure time (a hold
  // reaching past the next mark's arrival is shortened, not honored).
  if (legs.length === 0 || t <= first.time) {
    return {
      position: first.position,
      travelHeading: null,
      distanceTravelled: 0,
      speed: 0,
      leg: null,
      atMark: first,
      legProgress: 0
    }
  }
  for (const leg of legs) {
    if (t < leg.departTime) {
      // Holding at leg.from
      return {
        position: leg.from.position,
        travelHeading: null,
        distanceTravelled: leg.distanceBefore,
        speed: 0,
        leg: null,
        atMark: leg.from,
        legProgress: 0
      }
    }
    if (t <= leg.arriveTime) {
      const u = (t - leg.departTime) / (leg.arriveTime - leg.departTime)
      const progress = easedProgress(u, leg.from.easeOut, leg.to.easeIn)
      const d = progress * leg.path.length
      // Finite-difference instantaneous speed (pure in t).
      const du = 0.001
      const p2 = easedProgress(Math.min(1, u + du), leg.from.easeOut, leg.to.easeIn)
      const speed =
        ((p2 - progress) * leg.path.length) / (du * (leg.arriveTime - leg.departTime))
      return {
        position: leg.path.pointAt(d),
        travelHeading: leg.path.length > 0.001 ? leg.path.headingAt(d) : null,
        distanceTravelled: leg.distanceBefore + d,
        speed,
        leg,
        atMark: null,
        legProgress: u
      }
    }
  }
  const last = legs[legs.length - 1]!
  return {
    position: last.to.position,
    travelHeading: null,
    distanceTravelled: last.distanceBefore + last.path.length,
    speed: 0,
    leg: null,
    atMark: last.to,
    legProgress: 1
  }
}

/** Magic Booklet: a leg that goes nowhere, out of footwork: they stand there as they are. */
function standsAfterFootwork(leg: Leg<ActorMark>): boolean {
  return !!leg.from.keepFacing && !leg.to.keepFacing && leg.path.length <= 0.001
}

/**
 * Magic Booklet: the heading of footwork, a leg whose arrival mark keeps its
 * facing: turned the short way from one mark's heading to the next, with the
 * same easing as the travel. Null on any other leg but the one they stand
 * still on after it, which keeps the last of those headings.
 */
function footworkHeading(leg: Leg<ActorMark> | null, legProgress: number): number | null {
  if (leg && standsAfterFootwork(leg)) return leg.from.arriveHeading ?? null
  if (!leg?.to.keepFacing || leg.to.arriveHeading === undefined) return null
  const from = leg.from.arriveHeading ?? leg.to.arriveHeading
  return lerpAngle(from, leg.to.arriveHeading, easedProgress(legProgress, leg.from.easeOut, leg.to.easeIn))
}

export interface SpeedWarning {
  entityId: string | 'camera'
  entityName: string
  fromMarkId: string
  toMarkId: string
  legIndex: number
  verdict: Exclude<SpeedVerdict, { ok: true }>
  gait: GaitId
}

export class ShotEvaluator {
  readonly scene: Scene
  readonly shot: Shot
  private cameraLegs: Leg<CameraMark>[]
  private entityLegs = new Map<string, { entity: Entity; marks: ActorMark[]; legs: Leg<ActorMark>[] }>()
  private rigNoise: RigNoise
  private staticEntities: Entity[] = []

  /**
   * Magic Booklet: `built` is another evaluator of the same document, whose paths are taken over where
   * it has the very same list of marks. They are most of what one costs, in time and in memory. The
   * bodies its cameras have been aimed at are shared where it is of the very same scene.
   */
  constructor(scene: Scene, shot: Shot, built?: ShotEvaluator) {
    this.scene = scene
    this.shot = shot
    this.cameraLegs = shot.camera.marks.length >= 2 ? buildLegs(shot.camera.marks) : []
    this.rigNoise = new RigNoise(shot.camera.rig, shot.camera.seed)
    if (built?.scene === scene && built.shot.blockingTakeId === shot.blockingTakeId) this.trackedBodies = built.trackedBodies

    const take = scene.blocking.find((b) => b.id === shot.blockingTakeId) ?? scene.blocking[0]
    const tracked = new Set<string>()
    if (take) {
      for (const track of take.tracks) {
        const entity = scene.entities.find((e) => e.id === track.entityId)
        // Magic Booklet: a layer plays over marks, and over someone who has none.
        if (entity && track.layers) this.poseLayers.set(entity.id, track.layers)
        if (!entity || track.marks.length === 0) continue
        tracked.add(entity.id)
        const same = built?.entityLegs.get(entity.id)
        this.entityLegs.set(entity.id, {
          entity,
          marks: track.marks,
          legs: same?.marks === track.marks ? same.legs : track.marks.length >= 2 ? buildLegs(track.marks) : []
        })
        const sorted = [...track.marks].sort((a, b) => a.time - b.time)
        this.trackFirstTime.set(entity.id, sorted[0]!.time)
        // Boarding marks: on arrival, the entity rides the target entity.
        for (const mark of sorted) {
          if (mark.attachTo) {
            this.boardMarks.set(entity.id, [...(this.boardMarks.get(entity.id) ?? []), mark])
          }
        }
      }
    }
    this.staticEntities = scene.entities.filter((e) => !tracked.has(e.id))
  }

  /** Magic Booklet: the poses that lie over an entity's marks. */
  private poseLayers = new Map<string, NonNullable<import('./types').EntityTrack['layers']>>()
  /** First mark time per tracked entity (marriage applies before this). */
  private trackFirstTime = new Map<string, number>()
  /** Boarding marks per entity, in time order. */
  private boardMarks = new Map<string, import('./types').ActorMark[]>()
  /** Cached boarding offsets, keyed by mark id (pure per document). */
  private boardOffsets = new Map<string, { x: number; y: number; z: number; rotY: number }>()

  /** Position + heading of one entity at time t (for boarding offsets). */
  private poseOf(entityId: string, t: number): { position: V3; heading: number } {
    const trackInfo = this.entityLegs.get(entityId)
    if (trackInfo) {
      const r = evaluateTrack(trackInfo.marks, trackInfo.legs, t)
      const heading =
        footworkHeading(r.leg, r.legProgress) ??
        r.travelHeading ??
        r.atMark?.arriveHeading ??
        this.lastTravelHeading(trackInfo.legs, t) ??
        trackInfo.entity.transform.rotationY
      return { position: r.position, heading }
    }
    const entity = this.scene.entities.find((e) => e.id === entityId)
    return entity
      ? { position: entity.transform.position, heading: entity.transform.rotationY }
      : { position: { x: 0, y: 0, z: 0 }, heading: 0 }
  }

  /**
   * Boarding: after arriving at a mark with attachTo, the entity follows the
   * target vehicle at the offset captured at boarding time — walk to the bus
   * door at mark 3, then ride the bus wherever it goes.
   */
  private resolveBoardings(entities: EntityState[], time: number): void {
    if (this.boardMarks.size === 0) return
    const byId = new Map(entities.map((e) => [e.entityId, e]))
    for (const [entityId, marks] of this.boardMarks) {
      // Latest boarding already reached at this time wins.
      let active: import('./types').ActorMark | null = null
      for (const m of marks) if (time >= m.time) active = m
      if (!active?.attachTo) continue
      const rider = byId.get(entityId)
      const vehicle = byId.get(active.attachTo)
      if (!rider || !vehicle) continue

      let offset = this.boardOffsets.get(active.id)
      if (!offset) {
        const vAtBoard = this.poseOf(active.attachTo, active.time)
        const dx = active.position.x - vAtBoard.position.x
        const dz = active.position.z - vAtBoard.position.z
        const cos = Math.cos(vAtBoard.heading)
        const sin = Math.sin(vAtBoard.heading)
        offset = {
          x: dx * cos - dz * sin,
          y: active.position.y - vAtBoard.position.y,
          z: dx * sin + dz * cos,
          rotY: active.arriveHeading !== undefined ? active.arriveHeading - vAtBoard.heading : 0
        }
        this.boardOffsets.set(active.id, offset)
      }

      const cos = Math.cos(vehicle.heading)
      const sin = Math.sin(vehicle.heading)
      rider.position = {
        x: vehicle.position.x + offset.x * cos + offset.z * sin,
        y: vehicle.position.y + offset.y,
        z: vehicle.position.z - offset.x * sin + offset.z * cos
      }
      rider.heading = vehicle.heading + offset.rotY
      rider.gait = 'stand'
      rider.speed = vehicle.speed
      rider.distanceTravelled = vehicle.distanceTravelled
      if (active.joints) rider.joints = { ...active.joints }
    }
  }

  evaluate(t: number): ShotState {
    const time = Math.min(Math.max(0, t), this.shot.duration)
    const entities = this.entitiesAt(time)
    return { time, camera: this.evaluateCamera(time, entities), entities }
  }

  /** Magic Booklet: everyone at time t, or only those named, without the camera. */
  entitiesAt(t: number, only?: ReadonlySet<string>): EntityState[] {
    const time = Math.min(Math.max(0, t), this.shot.duration)
    const entities: EntityState[] = []

    for (const { entity, marks, legs } of this.entityLegs.values()) {
      if (only && !only.has(entity.id)) continue
      const r = evaluateTrack(marks, legs, time)
      const arriveHeading = r.atMark?.arriveHeading
      const heading =
        footworkHeading(r.leg, r.legProgress) ??
        r.travelHeading ??
        arriveHeading ??
        this.lastTravelHeading(legs, time) ??
        entity.transform.rotationY
      // Gait: while travelling, the gait of the mark we travel toward;
      // while holding, the gait of the mark we're at.
      const gait: GaitId = r.leg ? r.leg.to.gait : (r.atMark?.gait ?? 'stand')
      const spec = GAITS[gait]
      // Joints: hold the mark's pose at a mark; interpolate between the
      // departure and arrival marks' poses while travelling (eased with the
      // same curve as the travel itself so limbs land with the body).
      const joints = r.leg
        ? lerpJoints(
            r.leg.from.joints,
            r.leg.to.joints,
            easedProgress(r.legProgress, r.leg.from.easeOut, r.leg.to.easeIn)
          )
        : r.atMark?.joints
          ? { ...r.atMark.joints }
          : undefined
      entities.push({
        entityId: entity.id,
        position: r.position,
        heading,
        gait: r.leg && spec.travels ? gait : r.leg && standsAfterFootwork(r.leg) ? 'stand' : r.leg && !r.leg.to.keepFacing ? 'walk' : gait,
        distanceTravelled: r.distanceTravelled,
        speed: r.speed,
        joints
      })
    }

    for (const entity of this.staticEntities) {
      if (only && !only.has(entity.id)) continue
      entities.push({
        entityId: entity.id,
        position: entity.transform.position,
        heading: entity.transform.rotationY,
        gait: 'stand',
        distanceTravelled: 0,
        speed: 0
      })
    }

    this.resolveBoardings(entities, time)
    this.resolveMarriages(entities, time)
    // Magic Booklet: last, so a layer lies over a walk, a boarding and a ride alike.
    if (this.poseLayers.size > 0) {
      for (const state of entities) {
        const layers = this.poseLayers.get(state.entityId)
        if (!layers) continue
        const joints = layeredJoints(state.joints, layers, time)
        if (joints) state.joints = joints
      }
    }

    return entities
  }

  /**
   * Magic Booklet: the camera at time t, over entities worked out already. Where they are does not
   * depend on the camera, so the shots that film one take can share them.
   */
  cameraOver(entities: EntityState[], t: number): CameraState {
    return this.evaluateCamera(Math.min(Math.max(0, t), this.shot.duration), entities)
  }

  /**
   * Married entities ride their parent: world pose = parent pose ∘ the local
   * offset captured at marry time. Own blocking marks override the marriage.
   * Multiple passes resolve chains (rider on cart on truck); marry-time
   * cycle guards keep this finite.
   */
  private resolveMarriages(entities: EntityState[], time: number): void {
    const byId = new Map(entities.map((e) => [e.entityId, e]))
    for (let pass = 0; pass < 4; pass++) {
      let changed = false
      for (const entity of this.scene.entities) {
        if (!entity.attachedTo || !entity.attachedLocal) continue
        // Own marks win — but only once they begin: a married rider with a
        // track starting at t=8 rides the vehicle until 8s, then walks its
        // own marks (stepping OFF the plane after it lands).
        const firstMark = this.trackFirstTime.get(entity.id)
        if (firstMark !== undefined && time >= firstMark) continue
        const child = byId.get(entity.id)
        const parent = byId.get(entity.attachedTo)
        if (!child || !parent) continue
        const local = entity.attachedLocal
        const cosH = Math.cos(parent.heading)
        const sinH = Math.sin(parent.heading)
        const nx = parent.position.x + local.x * cosH + local.z * sinH
        const ny = parent.position.y + local.y
        const nz = parent.position.z - local.x * sinH + local.z * cosH
        const nh = parent.heading + local.rotY
        if (
          Math.abs(child.position.x - nx) > 1e-9 ||
          Math.abs(child.position.y - ny) > 1e-9 ||
          Math.abs(child.position.z - nz) > 1e-9 ||
          Math.abs(child.heading - nh) > 1e-9
        ) {
          changed = true
        }
        child.position = { x: nx, y: ny, z: nz }
        child.heading = nh
        // Ride the parent's motion for animation purposes (a married cart's
        // wheels spin with the truck); the pose itself comes from params.pose.
        child.speed = parent.speed
        child.distanceTravelled = parent.distanceTravelled
      }
      if (!changed) break
    }
  }

  private lastTravelHeading(legs: Leg<ActorMark>[], t: number): number | null {
    // Heading held after finishing a leg = tangent at that leg's end.
    // Magic Booklet: footwork ends facing as its mark says, wherever it went.
    const footwork = ({ to }: Leg<ActorMark>) => !!to.keepFacing && to.arriveHeading !== undefined
    let latest: Leg<ActorMark> | null = null
    for (const leg of legs) {
      if (t >= leg.arriveTime && (leg.path.length > 0.001 || footwork(leg))) latest = leg
    }
    if (!latest) return null
    if (footwork(latest)) return latest.to.arriveHeading!
    return latest.path.headingAt(latest.path.length)
  }

  private evaluateCamera(time: number, entities: EntityState[]): CameraState {
    const cam = this.shot.camera
    const marks = cam.marks

    let position: V3
    let pan: number
    let tilt: number
    let roll: number
    let focalLength: number
    let focusDistance: number | undefined

    if (marks.length === 0) {
      // Sane default: eye-height, pulled back, aimed at origin.
      position = { x: 5, y: 1.6, z: 5 }
      pan = headingOf({ x: -5, y: 0, z: -5 })
      tilt = 0
      roll = 0
      focalLength = 35
      focusDistance = undefined
    } else if (marks.length === 1) {
      const m = marks[0]!
      position = m.position
      pan = m.pan
      tilt = m.tilt
      roll = m.roll
      focalLength = m.focalLength
      focusDistance = m.focusDistance
    } else {
      const r = evaluateTrack(marks, this.cameraLegs, time)
      position = r.position
      if (r.leg) {
        const u = smoothstep(easedProgress(r.legProgress, r.leg.from.easeOut, r.leg.to.easeIn))
        pan = lerpAngle(r.leg.from.pan, r.leg.to.pan, u)
        tilt = lerpAngle(r.leg.from.tilt, r.leg.to.tilt, u)
        roll = lerpAngle(r.leg.from.roll, r.leg.to.roll, u)
        focalLength = lerp(r.leg.from.focalLength, r.leg.to.focalLength, u)
        const f0 = r.leg.from.focusDistance
        const f1 = r.leg.to.focusDistance
        focusDistance = f0 !== undefined && f1 !== undefined ? lerp(f0, f1, u) : (f1 ?? f0)
      } else {
        const m = r.atMark!
        pan = m.pan
        tilt = m.tilt
        roll = m.roll
        focalLength = m.focalLength
        focusDistance = m.focusDistance
      }
    }

    // Car mount: marks are in the mount entity's local frame.
    if (cam.rig === 'carMount' && cam.mountEntityId) {
      const mount = entities.find((e) => e.entityId === cam.mountEntityId)
      if (mount) {
        // Rotate the camera's local offset by the mount's heading
        // (Y-rotation: x' = x cosθ + z sinθ, z' = -x sinθ + z cosθ).
        const cosH = Math.cos(mount.heading)
        const sinH = Math.sin(mount.heading)
        const lx = position.x
        const lz = position.z
        position = {
          x: mount.position.x + lx * cosH + lz * sinH,
          y: mount.position.y + position.y,
          z: mount.position.z - lx * sinH + lz * cosH
        }
        pan = pan + mount.heading
      }
    }

    // Aim lock: point at the tracked subject regardless of how the position
    // moves (marks, recorded flights, mounts, presets) — the drone-following-
    // the-plane shot. Runs after mounts (aim from the FINAL position) and
    // before rig noise so handheld/steadicam texture still layers on top.
    // If marks set a focusDistance, focus is pulled to the subject's live
    // distance; deep focus (undefined) stays deep.
    if (cam.trackEntityId && !cam.trackComposes) {
      const subject = entities.find((e) => e.entityId === cam.trackEntityId)
      const docEntity = this.scene.entities.find((e) => e.id === cam.trackEntityId)
      if (subject && docEntity) {
        const aimUp = entityHeight(docEntity.assetId, docEntity.transform.scale, docEntity.params) * 0.8
        const dx = subject.position.x - position.x
        const dy = subject.position.y + aimUp - position.y
        const dz = subject.position.z - position.z
        const flat = Math.hypot(dx, dz)
        if (flat > 1e-4 || Math.abs(dy) > 1e-4) {
          pan = headingOf({ x: dx, y: 0, z: dz })
          tilt = Math.atan2(dy, Math.max(flat, 1e-4))
          if (focusDistance !== undefined) {
            focusDistance = Math.max(0.3, Math.hypot(dx, dy, dz))
          }
        }
      }
    }

    // Magic Booklet: the lock that composes its picture, at the same point.
    const vfov = verticalFov(cam.sensorId, focalLength, this.shot.aspect)
    if (cam.trackEntityId && cam.trackComposes) {
      const subject = entities.find((e) => e.entityId === cam.trackEntityId)
      const docEntity = this.scene.entities.find((e) => e.id === cam.trackEntityId)
      if (subject && docEntity) {
        const aim = this.composedLook(docEntity, subject.position, time, { position, pan, vfov }, this.shot)
        pan = aim.pan
        tilt = aim.tilt
        if (focusDistance !== undefined) focusDistance = Math.max(0.3, aim.distance)
      }
    }

    const noise = this.rigNoise.offsetAt(time, cam.rigIntensity)
    return {
      position: {
        x: position.x + noise.dx,
        y: position.y + noise.dy,
        z: position.z + noise.dz
      },
      pan: pan + noise.dpan,
      tilt: tilt + noise.dtilt,
      roll: roll + noise.droll,
      focalLength,
      focusDistance,
      vfov
    }
  }

  /**
   * Magic Booklet: the pan and the tilt with which a camera composes its picture on an entity that is at
   * this place then (`composedAim` below): what a lock says at every moment, and a key that is aimed once.
   * `shot` is the one it is for, which can be another of the same take than this evaluator was made for.
   */
  composedLook(
    entity: Entity,
    place: V3,
    time: number,
    from: Pick<CameraState, 'position' | 'pan' | 'vfov'>,
    shot: Pick<Shot, 'aspect' | 'duration'>
  ): { pan: number; tilt: number; distance: number } {
    const quick = this.bodyAbout(entity, time, 1, shot.duration)
    const calm = this.bodyAbout(entity, time, CALM_STEPS, shot.duration)
    // Only somebody on their own feet has steps to be calm over: a car, or whoever rides it, is followed exactly.
    if (!entity.assetId.startsWith('person.') || entity.attachedTo) quick.place = calm.place = place
    return composedAim(entity, quick, calm, from.position, from.pan, Math.tan(from.vfov / 2), ASPECT_RATIOS[shot.aspect])
  }

  /** Magic Booklet: the bodies cameras are aimed at, each by the times it was read at (pure per document), by who they are and what they are drawn as. */
  private trackedBodies = new Map<string, Map<number, TrackedBody>>()

  /**
   * Magic Booklet: a body about a time: on a smooth curve (a quadratic B-spline) along every
   * `steps`-th step, the same one whatever time was asked for before. Before the shot and after its
   * `end` they go on as they went: held at a cut, the curve would fall behind whoever is on the move there.
   */
  private bodyAbout(entity: Entity, time: number, steps: number, end: number): TrackedBody {
    // Somebody can be given a face, and with it another body, by an operation that leaves them where they are.
    const who = `${entity.id} ${entity.assetId} ${entity.transform.scale}`
    const read = this.trackedBodies.get(who) ?? new Map<number, TrackedBody>()
    this.trackedBodies.set(who, read)
    const bodyAt = (at: number): TrackedBody => {
      const known = read.get(at)
      if (known) return known
      // Where it is depends on what it rides or boards, and on nobody else.
      const needed = new Set([entity.id])
      for (const id of needed) {
        const carrier = this.scene.entities.find((e) => e.id === id)?.attachedTo
        if (carrier) needed.add(carrier)
        for (const mark of this.boardMarks.get(id) ?? []) needed.add(mark.attachTo!)
      }
      const state = this.entitiesAt(at, needed).find((e) => e.entityId === entity.id)!
      const body = { place: state.position, ...drawnEnds(entity, state) }
      read.set(at, body)
      return body
    }
    const nearest = Math.round(time / (steps * BODY_STEP_S))
    const u = time / (steps * BODY_STEP_S) - nearest
    const weights = [(0.5 - u) ** 2 / 2, 0.75 - u * u, (0.5 + u) ** 2 / 2]
    const bodies = [-1, 0, 1].map((side) => {
      const at = (nearest + side) * steps * BODY_STEP_S
      const cut = Math.min(Math.max(0, at), end)
      const body = bodyAt(cut)
      if (at === cut) return body
      // As far past the cut as they were from it so long on its other side.
      const across = bodyAt(Math.min(Math.max(0, 2 * cut - at), end))
      return { ...body, place: blended([body.place, across.place], [2, -1]) }
    })
    const curve = (part: keyof TrackedBody): V3 => blended(bodies.map((body) => body[part]), weights)
    return { place: curve('place'), crown: curve('crown'), feet: curve('feet'), face: curve('face') }
  }

  /** Speed sanity warnings for every travel leg in the shot's blocking. */
  warnings(): SpeedWarning[] {
    const out: SpeedWarning[] = []
    for (const { entity, legs } of this.entityLegs.values()) {
      const spec = assetSpec(entity.assetId)
      legs.forEach((leg, i) => {
        const duration = leg.arriveTime - leg.departTime
        if (duration <= 0 || leg.path.length < 0.05) return
        const impliedSpeed = leg.path.length / duration
        // Magic Booklet: a giant's steps are longer, and one that lumbers is not too slow for its gait.
        const pace = giantPace(entity.transform.scale)
        // Footwork has no gait to be too fast for; past a running pace it is still told.
        const gait = leg.to.keepFacing ? 'run' : leg.to.gait
        const verdict = checkSpeed(gait, impliedSpeed, spec.speedScale * pace)
        if ((pace > 1 || leg.to.keepFacing) && !verdict.ok && verdict.kind === 'tooSlow') return
        if (!verdict.ok) {
          out.push({
            entityId: entity.id,
            entityName: entity.label?.text || entity.name,
            fromMarkId: leg.from.id,
            toMarkId: leg.to.id,
            legIndex: i,
            verdict,
            gait
          })
        }
      })
    }
    return out
  }

  /**
   * 180°-rule check: if consecutive camera marks sit on opposite sides of
   * the axis of action (the line between the two principal people, sampled
   * at each mark's time), the cut/move crosses the line and screen direction
   * flips. Returns the mark indices (1-based) of each crossing.
   */
  lineCrossings(): { fromMark: number; toMark: number }[] {
    const people = this.scene.entities.filter((e) => e.assetId.startsWith('person.'))
    if (people.length < 2) return []
    const a = people[0]!.id
    const b = people[1]!.id
    const marks = [...this.shot.camera.marks].sort((x, y) => x.time - y.time)
    if (marks.length < 2) return []

    const sideAt = (camPos: V3, t: number): number => {
      const pa = this.poseOf(a, t).position
      const pb = this.poseOf(b, t).position
      const axisX = pb.x - pa.x
      const axisZ = pb.z - pa.z
      if (axisX * axisX + axisZ * axisZ < 0.01) return 0 // subjects overlap
      const relX = camPos.x - pa.x
      const relZ = camPos.z - pa.z
      const cross = axisX * relZ - axisZ * relX
      return Math.abs(cross) < 0.2 ? 0 : Math.sign(cross)
    }

    const crossings: { fromMark: number; toMark: number }[] = []
    let prevSide = 0
    let prevIndex = 0
    marks.forEach((mark, i) => {
      const side = sideAt(mark.position, mark.time)
      if (side !== 0) {
        if (prevSide !== 0 && side !== prevSide) {
          crossings.push({ fromMark: prevIndex + 1, toMark: i + 1 })
        }
        prevSide = side
        prevIndex = i
      }
    })
    return crossings
  }

  /** Path polylines for viewport/diagram rendering. */
  paths(): { entityId: string | 'camera'; color?: string; points: V3[] }[] {
    const out: { entityId: string | 'camera'; color?: string; points: V3[] }[] = []
    for (const { entity, legs } of this.entityLegs.values()) {
      for (const leg of legs) {
        out.push({ entityId: entity.id, color: entity.label?.color, points: leg.path.polyline() })
      }
    }
    for (const leg of this.cameraLegs) {
      out.push({ entityId: 'camera', points: leg.path.polyline() })
    }
    return out
  }

  /** Subject height helper for auto-framing UIs. */
  subjectHeight(entityId: string): number {
    const e = this.scene.entities.find((x) => x.id === entityId)
    if (!e) return 1.7
    return entityHeight(e.assetId, e.transform.scale, e.params)
  }
}

// Magic Booklet: poses that lie over what a person's marks do.
// Everything that moves a person (a walk, a motion preset, a routine, a fight) writes the whole list
// of marks. What a person does at the same time, such as a face, is a layer beside the marks: a list
// of beats of its own on the same track, so whoever replaces the marks leaves the layers. They are
// added last, so the view, an export and the report see one result. Pure, with no memory.
/** How far a head nods, turns and tilts, radians: what a face may ask for by itself (`FACE_HEAD_LIMITS`). */
const NECK: Readonly<Record<string, number>> = { headX: 0.8, headY: 1.4, headZ: 0.65 };
const easeLayer = (share: number): number => share * share * (3 - 2 * share);

/** One layer at a time: the beat reached last is held until the next one starts to arrive. */
function layerAt(beats: readonly PoseBeat[], time: number, into: Record<string, number>): void {
  let index = -1;
  for (let i = 0; i < beats.length && beats[i]!.time - beats[i]!.over <= time; i++) index = i;
  if (index < 0) return;
  const to = beats[index]!;
  const share = time >= to.time || to.over <= 0 ? 1 : easeLayer((time - (to.time - to.over)) / to.over);
  // Before the first beat the layer does nothing, so the first one arrives from rest.
  const from = beats[index - 1]?.joints;
  if (share < 1 && from) for (const key of Object.keys(from)) into[key] = (into[key] ?? 0) + from[key]! * (1 - share);
  for (const key of Object.keys(to.joints)) into[key] = (into[key] ?? 0) + to.joints[key]! * share;
}

/** A body's pose with its layers over it. The very same object where no layer says anything at this time. */
export function layeredJoints(
  body: Record<string, number> | undefined,
  layers: Readonly<Record<string, readonly PoseBeat[] | undefined>>,
  time: number,
): Record<string, number> | undefined {
  const over: Record<string, number> = {};
  for (const beats of Object.values(layers)) if (beats) layerAt(beats, time, over);
  if (Object.keys(over).length === 0) return body;
  const joints = { ...body };
  for (const key of Object.keys(over)) {
    const own = joints[key] ?? 0;
    const sum = own + over[key]!;
    // A head the body has turned already goes no further than a neck does, unless its marks say so.
    const most = Math.max(NECK[key] ?? Infinity, Math.abs(own));
    joints[key] = Math.min(most, Math.max(-most, sum));
  }
  return joints;
}

// Magic Booklet: a lock that composes its picture (`trackComposes`).
// Upstream's lock aims at one height whatever the frame holds: close to somebody that is their
// chest, and from afar it leaves them low in the frame. This one aims as the named shot sizes do
// (`frameSubject` in camera.ts): at the middle of a body that fits, else as far under its crown as
// leaves a little headroom, and never over its face. It goes by the body as it is drawn, so it
// follows whoever leans, sits or falls; and along a smooth curve, smoother the more room the frame
// has around the body, so that no step and no blow shakes the picture. Pure, with no memory.
/** Seconds from one reading of the body to the next, and how many of them the calmer curve takes at a time. */
const BODY_STEP_S = 0.15;
const CALM_STEPS = 4;
/** The most of the frame a body fills, as in the named sizes. */
const FILL = 0.92;
/** Shares of a height: how far under the crown a face is, the least the aim is under any other, and half a head. */
const FACE = 0.083;
const TOP = 0.04;
const HALF_HEAD = 0.06;
/** The least it is under the top of a long thing, which need not be over its middle (a plane's is its fin): as high as upstream's lock aims. */
const LONG_TOP = 0.2;
/** The narrower side of a frame that a whole head just fits, and of one that is of the eyes and the mouth: shares of a height too. */
const HEAD_FITS = 0.136;
const FACE_FITS = 0.085;
/** The person with a face: as tall as the catalogue says, where the others are drawn 0.14 of their scale taller. */
const FACED = 'person.actor';

/**
 * Where a body stands and, from there, where its crown and its feet are, in the scene's directions;
 * and how far in front of the middle of its head the eyes and the mouth are, if it has them.
 */
interface TrackedBody {
  place: V3;
  crown: V3;
  feet: V3;
  face: V3;
}

const blended = (points: readonly V3[], weights: readonly number[]): V3 => {
  const sum: V3 = { x: 0, y: 0, z: 0 };
  for (let i = 0; i < points.length; i++) {
    sum.x += points[i]!.x * weights[i]!;
    sum.y += points[i]!.y * weights[i]!;
    sum.z += points[i]!.z * weights[i]!;
  }
  return sum;
};

/** A vector turned as the renderer turns one: about z, then y, then x. */
function turned({ x, y, z }: V3, aboutX: number, aboutY: number, aboutZ: number): V3 {
  const x1 = x * Math.cos(aboutZ) - y * Math.sin(aboutZ);
  const y1 = x * Math.sin(aboutZ) + y * Math.cos(aboutZ);
  const z1 = z * Math.cos(aboutY) - x1 * Math.sin(aboutY);
  return { x: x1 * Math.cos(aboutY) + z * Math.sin(aboutY), y: y1 * Math.cos(aboutX) - z1 * Math.sin(aboutX), z: y1 * Math.sin(aboutX) + z1 * Math.cos(aboutX) };
}

/** How tall an entity stands as it is drawn. */
function drawnHeight({ assetId, transform, params }: Entity): number {
  return entityHeight(assetId, transform.scale, params) * (assetId.startsWith('person.') && assetId !== FACED ? 1 + 0.14 / 1.78 : 1);
}

/**
 * The crown and the feet of a person as `buildPerson` and `animatePerson` draw them
 * (viewport/builders.ts), from where they stand, and the way from the middle of the head to the face
 * of one who has a face; the top and the foot of anything else.
 */
export function drawnEnds(entity: Entity, { gait, heading, joints }: Pick<EntityState, 'gait' | 'heading' | 'joints'>): Omit<TrackedBody, 'place'> {
  const { assetId, transform } = entity;
  const nowhere: V3 = { x: 0, y: 0, z: 0 };
  if (!assetId.startsWith('person.')) return { crown: { x: 0, y: drawnHeight(entity), z: 0 }, feet: nowhere, face: nowhere };
  const tall = assetSpec(assetId).height;
  const s = tall / 1.78;
  const legs = tall * 0.47;
  const headR = tall * 0.065;
  const back = tall - legs - headR * 2 - (assetId === FACED ? 0.14 * s : 0);
  // What a gait does with the trunk: its lean, its tip onto the ground, and how far it is raised and set back.
  const gaits: Partial<Record<GaitId, readonly [number, number, number, number]>> = {
    run: [-0.15, 0, 0, 0],
    crouch: [-0.3, 0, -0.3 * legs, 0],
    sit: [0, 0, 0.45 * s - legs, 0],
    lie: [0, -Math.PI / 2, 0.18 * s, 0.5 * legs],
    fall: [0, 1.4, 0.25 * s, -0.3 * legs],
  };
  const [lean, tip, lift, behind] = gaits[gait] ?? [0, 0, 0, 0];
  // Every step raises the head by this much and lets it down again: it is taken at its highest.
  const steps: Partial<Record<GaitId, number>> = { walk: 0.02, jog: 0.04, run: 0.06 };
  const of = (joint: string): number => joints?.[joint] ?? 0;
  // An older person stoops ahead, the less the further their body tips over.
  const stoop = assetId === 'person.elderly' ? -0.18 * Math.max(0, Math.cos(tip + of('bodyPitch'))) : 0;
  const byHead = (p: V3): V3 => turned(p, of('headX'), of('headY'), -of('headZ'));
  const byTrunk = (p: V3): V3 => turned(p, stoop + lean + of('torsoX'), of('torsoY'), -of('torsoZ'));
  const byBody = (p: V3): V3 => turned(p, tip + of('bodyPitch'), 0, 0);
  const neck = byHead({ x: 0, y: headR + 0.06 * s, z: 0 });
  const trunk = byTrunk({ ...neck, y: neck.y + back });
  const head = byBody({ ...trunk, y: trunk.y + legs + 0.08 * s });
  const face = assetId === FACED ? byBody(byTrunk(byHead({ x: 0, y: 0, z: -0.75 * headR }))) : nowhere;
  const raised = lift + of('bodyLift');
  // Their feet are on the ground, or off it by as much as the body is raised.
  const feet = { x: 0, y: Math.max(0, raised), z: behind };
  const up = { x: head.x, y: head.y + raised + (steps[gait] ?? 0) - feet.y, z: head.z };
  const crown = blended([feet, up], [1, 1 + headR / Math.max(1e-6, Math.hypot(up.x, up.y, up.z))]);
  const inScene = (p: V3): V3 => turned(blended([p], [transform.scale]), 0, heading, 0);
  return { crown: inScene(crown), feet: inScene(feet), face: inScene(face) };
}

/**
 * Where on a body to aim, in a frame that holds so many metres from its top to its bottom there; and
 * how much of the body's length that is.
 */
function aimOn({ place, crown, feet }: TrackedBody, holds: number, aspect: number, least: number): { at: V3; room: number } {
  const down = blended([feet, crown], [1, -1]);
  const length = Math.max(1e-6, Math.hypot(down.x, down.y, down.z));
  // Of a body that lies across it, a frame taller than it is wide holds less.
  const upright = Math.abs(down.y) / length;
  const shows = holds * (upright + (1 - upright) * Math.min(1, aspect));
  const under = Math.min(length / 2, Math.max(least, (shows * FILL) / 2));
  return { at: blended([place, crown, down], [1, 1, under / length]), room: shows / length };
}

/** The pan and the tilt of a lock that composes, for a camera whose keys have this pan, and how far off its aim is. */
function composedAim(entity: Entity, quick: TrackedBody, calm: TrackedBody, from: V3, keyPan: number, halfView: number, aspect: number): { pan: number; tilt: number; distance: number } {
  const height = drawnHeight(entity);
  const reach = entity.assetId.startsWith('person.') ? 0 : assetSpec(entity.assetId).footprint * entity.transform.scale;
  // Longer than it is tall. What stands, a giant or a tree, is aimed at as a person is, or its feet would be cut.
  const long = reach > Math.max(1, height / 2);
  const least = height * (entity.assetId === FACED ? FACE : long ? LONG_TOP : TOP);
  // The near side of a car is a good deal nearer than its middle, and it would lose its roof.
  const nearer = long ? reach / 2 : 0;
  // What the frame holds goes by how far off the aim is, and the aim by what the frame holds.
  let to = blended([quick.place, quick.crown, from], [1, 1, -1]);
  for (let pass = 0; pass < 3; pass++) {
    const holds = 2 * halfView * Math.max(0, Math.hypot(to.x, to.y, to.z) - nearer);
    const close = aimOn(quick, holds, aspect, least);
    const calmly = Math.min(1, Math.max(0, close.room - 0.5));
    // From a side, a face is well in front of the middle of its head: there where the head does not fit.
    const facing = 1 - smoothstep(((holds * Math.min(1, aspect)) / height - FACE_FITS) / (HEAD_FITS - FACE_FITS));
    to = blended([close.at, aimOn(calm, holds, aspect, least).at, quick.face, from], [1 - calmly, calmly, facing, -1]);
  }
  const distance = Math.hypot(to.x, to.y, to.z);
  // Straight over its aim or under it, and inside a head, no way to turn is the right one: there the
  // keys' own pan holds, and gives way as the aim gets to one side. It gives way with a turn, so
  // that whoever walks straight under a camera turns the picture round and does not flip it. In a
  // tall frame they get to 0.9 of the way to its side for a few frames; begun nearer to the middle,
  // the turn would be of up to 110 degrees in one frame, which looks like a cut.
  const aside = Math.max(Math.min(0.5, halfView) * distance, height * HALF_HEAD);
  const off = Math.min(1, Math.hypot(to.x, to.z) / aside);
  const keep = aside * (1 - smoothstep(off));
  const pan = headingOf({ x: to.x - Math.sin(keyPan + off) * keep, y: 0, z: to.z - Math.cos(keyPan + off) * keep });
  const ahead = -to.x * Math.sin(pan) - to.z * Math.cos(pan);
  return { pan, tilt: Math.atan2(to.y, Math.max(0, ahead, height * HALF_HEAD - Math.abs(to.y))), distance };
}
