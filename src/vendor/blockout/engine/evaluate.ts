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
import { FractalNoise1D } from './random'
import { RigNoise, type RigOffset } from './rigs'
import type {
  ActorMark,
  CameraMark,
  CameraState,
  CameraTravel,
  CameraTravelEnd,
  Entity,
  EntityState,
  GaitId,
  MarkBase,
  Scene,
  Shot,
  ShotCamera,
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
  /** Magic Booklet: set where the camera flows through its keys (`path: 'flow'`). */
  private cameraFlow: CameraFlow | null
  /** Magic Booklet: the travel each leg of the camera is a part of, by the leg (`partOf`). */
  private cameraTravels: (CameraTravel | null)[]
  private entityLegs = new Map<string, { entity: Entity; marks: ActorMark[]; legs: Leg<ActorMark>[] }>()
  private rigNoise: RigNoise
  /** Magic Booklet: what shakes this shot's camera, each with noise of its own. */
  private shakes: ShakeNoise[]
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
    this.cameraTravels = cameraTravels(shot.camera.marks, shot.camera.path)
    this.cameraFlow =
      shot.camera.path === 'flow' && this.cameraLegs.length > 0
        ? new CameraFlow(this.cameraLegs, this.cameraTravels)
        : null
    this.rigNoise = new RigNoise(shot.camera.rig, shot.camera.seed)
    if (built?.scene === scene && built.shot.blockingTakeId === shot.blockingTakeId) this.trackedBodies = built.trackedBodies
    this.shakes = layoutShakesAt(scene, shot).map((source) => new ShakeNoise(source, shot.camera.seed))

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

  /** The travel the camera's leg at a time is a part of. */
  private travelAt(time: number): CameraTravel | null {
    const index = this.cameraLegs.findIndex((leg) => time > leg.from.time && time < leg.to.time)
    return this.cameraTravels[index] ?? null
  }

  /**
   * Magic Booklet: the whole travel the camera is on at a time, its end among it, for a mark put
   * there to be a part of. Null where it stands at a mark.
   */
  cameraTravelAt(time: number): CameraTravel | null {
    const index = this.cameraLegs.findIndex((leg) => time <= leg.arriveTime)
    const leg = this.cameraLegs[index]
    if (!leg) return null
    const known = this.cameraTravels[index]
    if (known) return time > known.from.time ? known : null
    if (time <= leg.departTime) return null
    const rates = this.cameraFlow?.ratesOf(index)
    const turns = this.cameraFlow?.turnsOf(index)
    const end = (mark: CameraMark, at: number, ease: number, rate?: number[]): CameraTravelEnd => ({
      time: at,
      ease,
      position: { ...mark.position },
      pan: mark.pan,
      tilt: mark.tilt,
      roll: mark.roll,
      focalLength: mark.focalLength,
      ...(rate ? { rate } : {})
    })
    return {
      from: end(leg.from, leg.departTime, leg.from.easeOut, rates?.[0]),
      to: { ...end(leg.to, leg.arriveTime, leg.to.easeIn, rates?.[1]), ...turns }
    }
  }

  /** Magic Booklet: whether anything shakes the camera at a time, of the shot's own or of the scene. */
  isShaken(time: number): boolean {
    return this.shakes.some((shake) => shake.isOn(time))
  }

  /** Magic Booklet: not `shaken`, the camera is where its keys and its rig have it, whatever shakes it. */
  evaluate(t: number, shaken = true): ShotState {
    const time = Math.min(Math.max(0, t), this.shot.duration)
    const entities = this.entitiesAt(time)
    return { time, camera: this.evaluateCamera(time, entities, shaken), entities }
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
  cameraOver(entities: EntityState[], t: number, shaken = true): CameraState {
    return this.evaluateCamera(Math.min(Math.max(0, t), this.shot.duration), entities, shaken)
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

  private evaluateCamera(time: number, entities: EntityState[], shaken: boolean): CameraState {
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
    } else if (this.cameraFlow) {
      ;({ position, pan, tilt, roll, focalLength, focusDistance } = this.cameraFlow.at(time))
    } else {
      const travel = this.cameraTravels.some(Boolean) ? this.travelAt(time) : null
      const parted = travel ? travelMarks(travel) : null
      ;({ position, pan, tilt, roll, focalLength, focusDistance } = parted
        ? stoppingCamera(parted, buildLegs(parted), time)
        : stoppingCamera(marks, this.cameraLegs, time))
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
    if (shaken && this.isShaken(time)) {
      // However many there are at once, they throw it no further than the one of them that is at
      // its fullest would, at full strength and right at it.
      const felt = this.shakes.filter((shake) => shake.isOn(time)).map((shake) => ({ shake, amount: shake.amountAt(time, position, entities) }))
      const all = felt.reduce((sum, { shake, amount }) => sum + amount * shake.throws, 0)
      const most = Math.max(...felt.map(({ shake }) => shake.swellAt(time) * shake.throws))
      for (const { shake, amount } of felt) {
        const by = shake.offsetAt(time, all > most ? (amount * most) / all : amount)
        noise.dx += by.dx
        noise.dy += by.dy
        noise.dz += by.dz
        noise.dpan += by.dpan
        noise.dtilt += by.dtilt
        noise.droll += by.droll
      }
      // A blow does not put a camera near the floor through it.
      noise.dy = Math.max(noise.dy, Math.min(0, SHAKE_FLOOR_M - position.y))
    }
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
    if (this.cameraFlow) {
      out.push({ entityId: 'camera', points: this.cameraFlow.polyline() })
    } else {
      for (const leg of this.cameraLegs) {
        out.push({ entityId: 'camera', points: leg.path.polyline() })
      }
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

// ---------------------------------------------------------------------------
// Magic Booklet: a camera that flows through its keys.
// ---------------------------------------------------------------------------

/** One end of a leg as a curve needs it: the values there, and how fast each is changing. */
interface FlowEnd {
  value: Float64Array
  rate: Float64Array
}

interface FlowLeg {
  leg: Leg<CameraMark>
  from: FlowEnd
  to: FlowEnd
  /** Both ends are at rest: the one move is eased as its keys say. */
  alone: boolean
  /** Where the camera is at its next key: before the leg's own end, where the leg is a part of a longer travel. */
  until: number
}

// The numbers of a key, in this order. x and z are one direction on the ground and are bent
// together, so a move looks the same whichever way it faces; the rest are bent each on its own.
const FLOW_X = 0
const FLOW_Z = 1
const FLOW_ALONE = [2, 3, 4, 5, 6] // y, pan, tilt, roll, focal length
/** Two keys this near have no frame between them: a frame at the slowest rate, and a little. */
const FLOW_JUMP_S = 0.05

/** How fast a value goes through a key between two slopes: never past either neighbour's value. */
function flowRate(before: number, after: number, spanBefore: number, spanAfter: number): number {
  if (before * after <= 0) return 0
  const a = 2 * spanAfter + spanBefore
  const b = spanAfter + 2 * spanBefore
  return (a + b) / (a / before + b / after)
}

/** Where a camera that stops at its marks is: upstream's lines, in one place for a shot's marks and a travel's. */
function stoppingCamera(marks: CameraMark[], legs: Leg<CameraMark>[], time: number): Omit<CameraState, 'vfov'> {
  const r = evaluateTrack(marks, legs, time)
  if (!r.leg) {
    const { pan, tilt, roll, focalLength, focusDistance } = r.atMark!
    return { position: r.position, pan, tilt, roll, focalLength, focusDistance }
  }
  const u = smoothstep(easedProgress(r.legProgress, r.leg.from.easeOut, r.leg.to.easeIn))
  const f0 = r.leg.from.focusDistance
  const f1 = r.leg.to.focusDistance
  return {
    position: r.position,
    pan: lerpAngle(r.leg.from.pan, r.leg.to.pan, u),
    tilt: lerpAngle(r.leg.from.tilt, r.leg.to.tilt, u),
    roll: lerpAngle(r.leg.from.roll, r.leg.to.roll, u),
    focalLength: lerp(r.leg.from.focalLength, r.leg.to.focalLength, u),
    focusDistance: f0 !== undefined && f1 !== undefined ? lerp(f0, f1, u) : (f1 ?? f0)
  }
}

/** A key's numbers, its angles the short way on from those of the key before. */
function flowValue(mark: CameraMark, before?: Float64Array): Float64Array {
  const turned = (angle: number, channel: number): number => (before ? lerpAngle(before[channel]!, angle, 1) : angle)
  return Float64Array.of(
    mark.position.x,
    mark.position.z,
    mark.position.y,
    turned(mark.pan, 3),
    turned(mark.tilt, 4),
    turned(mark.roll, 5),
    mark.focalLength
  )
}

/** The numbers of a leg at a time past its departure. */
function flowAt({ leg, from, to, alone }: FlowLeg, time: number): Float64Array {
  const span = leg.arriveTime - leg.departTime
  const u = (time - leg.departTime) / span
  const u2 = u * u
  const u3 = u2 * u
  const eased = alone ? easedProgress(u, leg.from.easeOut, leg.to.easeIn) : 0
  return from.value.map((start, channel) => {
    const end = to.value[channel]!
    if (alone) return lerp(start, end, eased)
    return (
      (2 * u3 - 3 * u2 + 1) * start +
      (u3 - 2 * u2 + u) * span * from.rate[channel]! +
      (3 * u2 - 2 * u3) * end +
      (u3 - u2) * span * to.rate[channel]!
    )
  })
}

/** How fast each number of a leg changes at a time, a second. */
function flowRateAt({ leg, from, to, alone }: FlowLeg, time: number): Float64Array {
  const span = leg.arriveTime - leg.departTime
  const u = (time - leg.departTime) / span
  const step = 1e-4
  const early = Math.min(1 - step, Math.max(0, u - step / 2))
  const eased = alone
    ? (easedProgress(early + step, leg.from.easeOut, leg.to.easeIn) - easedProgress(early, leg.from.easeOut, leg.to.easeIn)) / step
    : 0
  return from.value.map((start, channel) => {
    const by = (to.value[channel]! - start) / span
    if (alone) return by * eased
    return (
      6 * (u - u * u) * by +
      (3 * u * u - 4 * u + 1) * from.rate[channel]! +
      (3 * u * u - 2 * u) * to.rate[channel]!
    )
  })
}

/** A speed as a leg can be entered or left with: at most what keeps it between its own two ends, as `flowRate` has it. */
function flowWithin(rate: Float64Array, slope: Float64Array): Float64Array {
  const within = rate.map((value, channel) =>
    value * slope[channel]! > 0 ? Math.sign(value) * Math.min(Math.abs(value), 3 * Math.abs(slope[channel]!)) : 0
  )
  const speed = Math.hypot(rate[FLOW_X]!, rate[FLOW_Z]!)
  const most = 3 * Math.hypot(slope[FLOW_X]!, slope[FLOW_Z]!)
  const keeps = speed > most ? most / speed : 1
  within[FLOW_X] = rate[FLOW_X]! * keeps
  within[FLOW_Z] = rate[FLOW_Z]! * keeps
  return within
}

/** A travel as the two marks it goes between. */
function travelMarks({ from, to }: CameraTravel): CameraMark[] {
  return [from, to].map(({ time, ease, position, pan, tilt, roll, focalLength }) => ({
    id: '',
    time,
    hold: 0,
    easeIn: ease,
    easeOut: ease,
    position,
    pan,
    tilt,
    roll,
    focalLength
  }))
}

/** A travel as a leg of a flowing camera, up to the key that was put into it. */
function flowTravel(travel: CameraTravel, until: number): FlowLeg {
  const [leg] = buildLegs(travelMarks(travel))
  const { from, to } = travel
  // Its angles are written as it turned, so that half a turn goes the way it went.
  return {
    leg: leg!,
    from: { value: flowValue(leg!.from), rate: Float64Array.from(from.rate ?? []) },
    to: { value: flowValue(leg!.to), rate: Float64Array.from(to.rate ?? []) },
    alone: from.rate === undefined,
    until
  }
}

/**
 * Magic Booklet: for each leg of a camera's marks, the travel it is a part of (`partOf`), or null.
 * A travel is what the camera did before a mark was put into it. Where either mark has been moved,
 * retimed or eased since, or the camera plays its marks another way, it is no longer that.
 */
export function cameraTravels(all: readonly CameraMark[], path: ShotCamera['path']): (CameraTravel | null)[] {
  const marks = [...all].sort((a, b) => a.time - b.time)
  const same = (a: number, b: number): boolean => Math.abs(a - b) < 1e-5
  const goes = (rate?: readonly number[]): boolean => rate?.some((value) => Math.abs(value) > 1e-6) ?? false
  /** A hold always leaves a tenth of a second to travel in, or none of it is kept (`buildLegs`). */
  const leaves = (key: CameraMark, next: number): number => Math.min(key.time + key.hold, Math.max(key.time, next - 0.1))
  return marks.slice(1).map((mark, index) => {
    const travel = mark.partOf
    if (!travel) return null
    const { from, to } = travel
    const before = marks[index]!
    if ((from.rate !== undefined) !== (to.rate !== undefined) || (from.rate && path !== 'flow')) return null
    const departs = leaves(before, to.time)
    if (!same(departs, from.time) || !same(before.easeOut, from.ease) || mark.time > to.time + 1e-6) return null
    // A speed at an end of it is that of a camera going through its key. One that rests there now has none:
    // it is held there, or the keys on the other side are gone. A cut away leaves it as fast as it was.
    // (An end with no easing is met at speed wherever it is: `CameraFlow`.)
    if (index === 0 && from.ease > 0 && goes(from.rate)) return null
    if (same(mark.time, to.time) && to.ease > 0 && goes(to.rate) && (!marks[index + 2] || leaves(mark, marks[index + 2]!.time) > mark.time + 1e-6)) return null
    if (!same(mark.easeIn, same(mark.time, to.time) ? to.ease : 0)) return null
    const ends = travelMarks(travel)
    const meets = (at: Pick<CameraMark, 'position' | 'pan' | 'tilt' | 'roll' | 'focalLength'>, key: CameraMark): boolean =>
      same(at.position.x, key.position.x) &&
      same(at.position.y, key.position.y) &&
      same(at.position.z, key.position.z) &&
      same(at.focalLength, key.focalLength) &&
      same(lerpAngle(at.pan, key.pan, 1), at.pan) &&
      same(lerpAngle(at.tilt, key.tilt, 1), at.tilt) &&
      same(lerpAngle(at.roll, key.roll, 1), at.roll)
    if (!meets(ends[0]!, before)) return null
    if (path === 'flow') {
      const value = flowAt(flowTravel(travel, mark.time), mark.time)
      const [x, z, y, pan, tilt, roll, focalLength] = value as unknown as [number, number, number, number, number, number, number]
      return meets({ position: { x, y, z }, pan, tilt, roll, focalLength }, mark) ? travel : null
    }
    return meets(stoppingCamera(ends, buildLegs(ends), mark.time), mark) ? travel : null
  })
}

/**
 * The camera's whole move as one curve. Upstream eases every leg by itself, so a camera with three
 * keys comes to a stop at the second. Here a key in the middle is passed through at speed, exactly
 * at its time and place; the camera rests only at the first and the last key, at a key with a
 * hold and on both sides of a jump. No value goes beyond the keys on either side of it: a lens does not overshoot a snap zoom,
 * and a camera coming down to the ground does not dip under it.
 */
class CameraFlow {
  private readonly legs: FlowLeg[]
  /** Where the camera stays after its last key. */
  private readonly last: { value: Float64Array; focusDistance: number | undefined }

  constructor(legs: Leg<CameraMark>[], travels: readonly (CameraTravel | null)[] = []) {
    // Angles are unwound along the shot, each the short way from the one before, as upstream turns.
    const values: Float64Array[] = []
    const marks = [legs[0]!.from, ...legs.map((leg) => leg.to)]
    marks.forEach((mark, index) => values.push(flowValue(mark, values[index - 1])))
    this.last = { value: values[values.length - 1]!, focusDistance: marks[marks.length - 1]!.focusDistance }
    const spans = legs.map((leg) => leg.arriveTime - leg.departTime)
    const slopes = legs.map((_, index) =>
      values[index]!.map((value, channel) => (values[index + 1]![channel]! - value) / spans[index]!)
    )
    const parts = legs.map((leg, index) => (travels[index] ? flowTravel(travels[index]!, leg.to.time) : null))
    /** A leg too short for a frame is a jump. One that is a part of a travel is what the travel is. */
    const jumps = legs.map((_, index) => {
      const travel = travels[index]
      return (travel ? travel.to.time - travel.from.time : spans[index]!) < FLOW_JUMP_S
    })
    /**
     * Whether the camera starts or ends a movement at a key: the ends of the move, a key it is held
     * at, and both sides of a jump, whose speed is no speed of the camera's.
     */
    const rests = marks.map((_, index) => {
      const next = legs[index]
      const departs = parts[index]?.leg.departTime ?? next?.departTime
      if (index === 0 || !next || departs! - next.from.time > 1e-6) return true
      return jumps[index]! || jumps[index - 1]!
    })
    const through = (index: number): Float64Array => {
      const before = slopes[index - 1]!
      const after = slopes[index]!
      const spanBefore = spans[index - 1]!
      const spanAfter = spans[index]!
      const rate = new Float64Array(before.length)
      for (const channel of FLOW_ALONE) {
        rate[channel] = flowRate(before[channel]!, after[channel]!, spanBefore, spanAfter)
      }
      const speedBefore = Math.hypot(before[FLOW_X]!, before[FLOW_Z]!)
      const speedAfter = Math.hypot(after[FLOW_X]!, after[FLOW_Z]!)
      const speed = flowRate(speedBefore, speedAfter, spanBefore, spanAfter)
      if (speed > 0) {
        const x = before[FLOW_X]! * spanAfter + after[FLOW_X]! * spanBefore
        const z = before[FLOW_Z]! * spanAfter + after[FLOW_Z]! * spanBefore
        const length = Math.hypot(x, z)
        const cosine =
          (before[FLOW_X]! * after[FLOW_X]! + before[FLOW_Z]! * after[FLOW_Z]!) / (speedBefore * speedAfter)
        // Turning back on itself the camera slows, down to a stop where it goes straight back.
        const keeps = Math.min(1, Math.max(0, 1 + cosine))
        if (length > 1e-9) {
          rate[FLOW_X] = (x / length) * speed * keeps
          rate[FLOW_Z] = (z / length) * speed * keeps
        }
      }
      return rate
    }
    // Beside a part of a travel the camera goes through the key as fast as the travel does.
    const at = (index: number, slope: Float64Array): Float64Array => {
      const starts = parts[index]
      const ends = parts[index - 1]
      if (starts) return flowWithin(flowRateAt(starts, starts.leg.departTime), slope)
      return ends ? flowWithin(flowRateAt(ends, ends.until), slope) : through(index)
    }
    const still = new Float64Array(7)
    this.legs = legs.map(
      (leg, index) =>
        parts[index] ?? {
          leg,
          // An end with no easing is met at full speed: the move was already going, or goes on.
          from: {
            value: values[index]!,
            rate: rests[index] ? (leg.from.easeOut > 0 ? still : slopes[index]!) : at(index, slopes[index]!)
          },
          to: {
            value: values[index + 1]!,
            rate: rests[index + 1] ? (leg.to.easeIn > 0 ? still : slopes[index]!) : at(index + 1, slopes[index]!)
          },
          alone: rests[index]! && rests[index + 1]!,
          until: leg.arriveTime
        }
    )
  }

  /** How fast a leg goes at its two ends. Null where it is one eased move, at rest at both. */
  ratesOf(index: number): [number[], number[]] | null {
    const { from, to, alone } = this.legs[index]!
    return alone ? null : [[...from.rate], [...to.rate]]
  }

  /** The angles a leg ends at, counted on from those of its first key the way it turns. */
  turnsOf(index: number): Pick<CameraMark, 'pan' | 'tilt' | 'roll'> {
    const { leg, from, to } = this.legs[index]!
    const turned = (channel: number): number => to.value[channel]! - from.value[channel]!
    return { pan: leg.from.pan + turned(3), tilt: leg.from.tilt + turned(4), roll: leg.from.roll + turned(5) }
  }

  at(time: number): Omit<CameraState, 'vfov'> {
    const next = this.legs.find((candidate) => time < candidate.until)
    if (!next) return this.stateOf(this.last.value, this.last.focusDistance)
    const { leg } = next
    if (time <= leg.departTime) return this.stateOf(next.from.value, leg.from.focusDistance)
    const near = leg.from.focusDistance
    const far = leg.to.focusDistance
    const u = smoothstep((time - leg.departTime) / (leg.arriveTime - leg.departTime))
    return this.stateOf(flowAt(next, time), near !== undefined && far !== undefined ? lerp(near, far, u) : (far ?? near))
  }

  private stateOf(value: Float64Array, focusDistance: number | undefined): Omit<CameraState, 'vfov'> {
    return {
      position: { x: value[FLOW_X]!, y: value[2]!, z: value[FLOW_Z]! },
      pan: value[3]!,
      tilt: value[4]!,
      roll: value[5]!,
      focalLength: value[6]!,
      focusDistance
    }
  }

  /** The line the camera flies, for the view. */
  polyline(): V3[] {
    const points = [this.at(this.legs[0]!.leg.departTime).position]
    for (const { leg, until } of this.legs) {
      for (let step = 1; step <= 32; step++) {
        points.push(this.at(leg.departTime + ((until - leg.departTime) * step) / 32).position)
      }
    }
    return points
  }
}

/* ------------------------- a camera shaken at a moment ------------------------- */

/** The lowest a shake takes the camera. */
const SHAKE_FLOOR_M = 0.05

/**
 * Magic Booklet: something that shakes a shot's camera. With a place it is felt less the farther
 * the camera is from it, and half as much at `reach`.
 */
export interface ShakeSource {
  time: number
  duration: number
  strength: number
  feel: 'hit' | 'rumble'
  /** A place, or somebody it is at wherever they are. */
  at?: V3 | { entityId: string }
  /** Metres. */
  reach?: number
  /** The effect of the scene it comes from. Absent, it is one of the camera's own. */
  by?: { id: string; kind: string }
}

/**
 * Magic Booklet: everything that shakes this shot's camera, in the shot's own seconds: its own
 * shakes, and whatever in the scene is heavy enough to be felt. The one place a source is added.
 * An empty list of its own is a camera that nothing shakes, the scene neither.
 */
export function layoutShakesAt(scene: Scene, shot: Shot): ShakeSource[] {
  const { shakes = [] } = shot.camera
  const { effects = [] } = scene as Scene & { effects?: FeltEffect[] }
  return shot.camera.shakes?.length === 0 ? [] : [...shakes, ...effects.flatMap(joltOf)]
}

/** Magic Booklet: how much of a shake reaches a camera, 0 to 1, at its fullest. */
export function shakeReaching({ at: place, reach = 8, strength }: ShakeSource, camera: V3, entities: readonly EntityState[]): number {
  const from = place && 'entityId' in place ? entities.find((one) => one.entityId === place.entityId)?.position : place
  const far = from ? Math.hypot(camera.x - from.x, camera.y - from.y, camera.z - from.z) / reach : 0
  return strength / (1 + far * far)
}

/**
 * Magic Booklet: what a camera feels of an effect of the scene. The effects are the layout's own
 * (`scene.effects`), and the engine knows no more of them than this.
 */
interface FeltEffect {
  id: string
  kind: string
  start: number
  /** 0 to 1. */
  strength: number
  /** Metres. */
  size?: number
  at?: V3 | { entityId: string }
}

/** An explosion, a shockwave and lightning that strikes: the bigger, the harder, the longer and from farther off. */
function joltOf({ id, kind, start, strength, size = 6, at }: FeltEffect): ShakeSource[] {
  if (!at || !['explosion', 'shockwave', 'lightning'].includes(kind)) return []
  // The size of lightning is how thick it is.
  const heavy = 0.35 + (kind === 'lightning' ? 6 : size) * 0.06
  const reach = 8 + (kind === 'lightning' ? 6 : size) * 5
  return [{ time: start, duration: Math.min(1.2, heavy), strength: Math.min(1, heavy * (0.6 + 0.6 * strength)), feel: 'hit', at, reach, by: { id, kind } }]
}

/** What each feel does at strength 1: how far in metres and radians, how fast in Hz. */
const SHAKE_FEELS = {
  hit: { posAmp: 0.22, rotAmp: 0.075, frequency: 9, octaves: 2 },
  rumble: { posAmp: 0.07, rotAmp: 0.022, frequency: 12, octaves: 2 }
} as const

/** One shake's movement: a pure function of the shot's time, seeded as the rig's noise is, and by its own time, so that one put in before it leaves it as it was. */
class ShakeNoise {
  private channels: FractalNoise1D[]
  /** How far it throws the camera beside a hit as strong. */
  readonly throws: number

  constructor(private source: ShakeSource, seed: number) {
    const { octaves, posAmp } = SHAKE_FEELS[source.feel]
    this.throws = posAmp / SHAKE_FEELS.hit.posAmp
    this.channels = Array.from({ length: 6 }, (_, c) => new FractalNoise1D(seed + 7919 * (Math.round(source.time * 1000) + 1), c + 1, octaves))
  }

  isOn(time: number): boolean {
    return time >= this.source.time && time < this.source.time + this.source.duration
  }

  /** A hit is at its fullest in its first moment and has settled by its end; a rumble comes and goes. */
  swellAt(time: number): number {
    if (!this.isOn(time)) return 0
    const u = (time - this.source.time) / this.source.duration
    return this.source.feel === 'hit' ? (1 - u) ** 2 : Math.sin(Math.PI * u)
  }

  /** How much of it a camera feels at a time, 0 to 1. */
  amountAt(time: number, camera: V3, entities: EntityState[]): number {
    return shakeReaching(this.source, camera, entities) * this.swellAt(time)
  }

  offsetAt(time: number, amount: number): RigOffset {
    const feel = SHAKE_FEELS[this.source.feel]
    if (amount === 0) return { dx: 0, dy: 0, dz: 0, dpan: 0, dtilt: 0, droll: 0 }
    const at = (channel: number): number => this.channels[channel]!.sample(time, feel.frequency)
    return {
      dx: at(0) * feel.posAmp * amount,
      dy: at(1) * feel.posAmp * amount,
      dz: at(2) * feel.posAmp * amount * 0.5,
      dpan: at(3) * feel.rotAmp * amount,
      dtilt: at(4) * feel.rotAmp * amount,
      droll: at(5) * feel.rotAmp * amount * 0.6
    }
  }
}
