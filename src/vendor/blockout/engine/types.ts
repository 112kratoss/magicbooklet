// Modified by Magic Booklet in 2026; see MODIFICATIONS.md.
/**
 * Blockout document model.
 *
 * A Project owns Scenes. A Scene owns the stage (entities), master blocking
 * takes, and Shots. A Shot owns a camera (marks + rig) and references a
 * blocking take — this is the coverage model: the action stays put, the
 * camera moves between shots.
 *
 * Everything here is plain serializable data. Time is in seconds, distance
 * in meters, angles in radians unless suffixed Deg.
 */

export interface V3 {
  x: number
  y: number
  z: number
}

export type EntityCategory =
  | 'people'
  | 'animals'
  | 'vehicles'
  | 'furniture'
  | 'props'
  | 'environment'
  | 'primitives'
  | 'custom'

export type GaitId =
  | 'stand'
  | 'walk'
  | 'jog'
  | 'run'
  | 'sit'
  | 'lie'
  | 'crouch'
  | 'gesture'
  | 'fall'

export type LightingPresetId =
  | 'day'
  | 'goldenHour'
  | 'night'
  | 'interiorWarm'
  | 'interiorCool'
  | 'club'
  // Physical-sky presets: a real atmospheric-scattering sky dome lit from the
  // scene's sunAzimuth/sunElevation. Fully deterministic (fixed turbidity /
  // rayleigh per preset) so they render byte-identically in clean exports.
  | 'middaySky'
  | 'goldenHourSky'
  | 'blueHourSky'

export type RigId =
  | 'sticks'
  | 'dolly'
  | 'steadicam'
  | 'handheld'
  | 'crane'
  | 'drone'
  | 'carMount'

export type SensorId = 'super16' | 'super35' | 'fullFrame' | 'imax65'

export type ShotSizeId = 'EWS' | 'WS' | 'FS' | 'MS' | 'MCU' | 'CU' | 'ECU'

export type AspectId = '16:9' | '9:16' | '2.39:1' | '4:3' | '1:1'

export interface Label {
  text: string
  /** Hex color like '#e5484d'; tints the model and colors marks/labels. */
  color: string
}

export interface Transform {
  position: V3
  /** Yaw around +Y. Entities are upright; full rotation lives on marks/camera. */
  rotationY: number
  scale: number
}

/** A simple solid a built thing is made of (`Entity.parts`). Magic Booklet's, not upstream's. */
export type SolidShape = 'box' | 'sphere' | 'cylinder' | 'cone' | 'wedge' | 'ring' | 'capsule'
export interface EntityPart {
  shape: SolidShape
  /** Its middle, from the thing's own origin. */
  position: V3
  /** Its size by axis before it is turned. */
  size: V3
  /** Radians, about y last. */
  turn?: V3
  color?: string
}

export interface Entity {
  id: string
  /** Catalog asset id, e.g. 'person.man', 'vehicle.suv', or 'custom.<uuid>'. */
  assetId: string
  name: string
  label?: Label
  transform: Transform
  /** Per-asset parameters (height/build sliders, color variants). */
  params?: Record<string, number | string>
  /** What a built thing is made of. Its bounds are in `params`. */
  parts?: EntityPart[]
  /** For custom imports: path relative to project assets/ dir. */
  sourceFile?: string
  /**
   * Marriage: when set, this entity rides the named entity — it follows the
   * parent's motion (blocking marks, gizmo drags) at a fixed local offset.
   * A married entity with its own marks ignores the marriage while tracked.
   */
  attachedTo?: string
  /** Local offset in the parent's frame (position + yaw), captured at marry time. */
  attachedLocal?: { x: number; y: number; z: number; rotY: number }
  /** Hide this entity in every export pass (still visible in the editor). */
  excludeFromExport?: boolean
}

/** Shared mark fields. A mark = a position an entity/camera hits at a time. */
export interface MarkBase {
  id: string
  /** Arrival time in seconds from shot start. */
  time: number
  /** Seconds to remain at the mark after arrival. */
  hold: number
  /** 0..1 fraction of travel eased at departure / arrival. */
  easeIn: number
  easeOut: number
  position: V3
  /**
   * Optional waypoints shaping the path from the PREVIOUS mark to this one
   * (catmull-rom through prev → via… → this).
   */
  via?: V3[]
}

export interface ActorMark extends MarkBase {
  /** Gait adopted when travelling TOWARD this mark. */
  gait: GaitId
  /** If set, face this heading (yaw) on arrival; otherwise keep travel heading. */
  arriveHeading?: number
  /**
   * Magic Booklet: footwork. On the way to this mark the body turns from the
   * heading of the mark before it to `arriveHeading`, the short way round,
   * whichever way it travels, and its legs do what `joints` say instead of
   * walking. Without it a step back turns the body round.
   */
  keepFacing?: true
  /**
   * Per-joint pose offsets (radians) held AT this mark and interpolated
   * while travelling between marks — keyframed limb choreography for
   * fight/dance blocking. Keys match the renderer's joint override names
   * (shoulderLX, elbowR, torsoX, headY, …). Missing keys read as 0.
   * Magic Booklet adds two for the whole body: bodyPitch, and bodyLift in metres.
   */
  joints?: Record<string, number>
  /**
   * Boarding: on arriving at this mark, attach to the named entity for the
   * rest of the shot — walk to the bus door, then ride the bus. The offset
   * is captured from this mark's position relative to the vehicle at that
   * moment. Marks after a boarding mark are ignored while attached.
   */
  attachTo?: string
}

export interface CameraMark extends MarkBase {
  /** Orientation at this mark. */
  pan: number
  tilt: number
  roll: number
  focalLength: number
  /** Focus distance in meters; undefined = deep focus. */
  focusDistance?: number
  /**
   * Magic Booklet: the travel that the way to this mark is a part of, where the
   * mark was put into it and the camera is to go as it went up to there. Read
   * only while both ends of the way are still where the travel has them.
   */
  partOf?: CameraTravel
}

/** Magic Booklet: the camera's way from one mark to the next, as it was played. */
export interface CameraTravel {
  from: CameraTravelEnd
  to: CameraTravelEnd
}

export interface CameraTravelEnd {
  /** Where the camera sets off, a hold later than it came, or where it arrives. */
  time: number
  /** The share of the travel eased out of this end, or into it. */
  ease: number
  position: V3
  pan: number
  tilt: number
  roll: number
  focalLength: number
  /** How much its x, z, y, pan, tilt, roll and lens change a second here, where it flows through. At both ends or at neither. */
  rate?: number[]
}

/**
 * Magic Booklet: one beat of a pose that lies over what the marks do. It takes
 * `over` seconds to arrive, is reached at `time` and is held until the next one
 * starts to arrive. `joints` are added to the body's.
 */
export interface PoseBeat {
  time: number
  over: number
  joints: Record<string, number>
}

export interface EntityTrack {
  entityId: string
  marks: ActorMark[]
  /** Magic Booklet: poses over the marks, by what they are of (layeredJoints in evaluate.ts). */
  layers?: { [layer: string]: PoseBeat[] | undefined }
}

/**
 * A blocking take: the choreography of every moving entity. Scene owns takes;
 * shots reference one, so coverage shares blocking. A shot that needs a
 * variant forks the take.
 */
export interface BlockingTake {
  id: string
  name: string
  tracks: EntityTrack[]
}

export interface ShotCamera {
  sensorId: SensorId
  rig: RigId
  /** 0..1, scales rig noise (handheld shake amount, steadicam drift). */
  rigIntensity: number
  /** Seed for rig noise — stored so exports are reproducible. */
  seed: number
  /** Entity to parent the camera to (carMount rig). */
  mountEntityId?: string
  /**
   * Aim lock: keep the camera pointed at this entity no matter how the
   * position moves (marks, recorded flights, presets). Pan/tilt from marks
   * are ignored while set; roll and lens still apply. Focus follows the
   * subject when no mark sets a focusDistance.
   */
  trackEntityId?: string
  /**
   * Magic Booklet: the lock composes its picture (`composedAim` in evaluate.ts):
   * it aims by how much of the subject the frame holds, and follows their head.
   * Without it the aim is upstream's, 0.8 of the way up whatever the frame holds.
   */
  trackComposes?: true
  /**
   * Magic Booklet: 'flow' takes the camera through its middle keys without
   * stopping. Absent, it comes to a stop at every key, as upstream's does.
   */
  path?: 'flow'
  /**
   * Magic Booklet: moments the camera is shaken, over whatever its rig does. Absent, only what is
   * heavy in the scene shakes it; with an empty list, nothing does.
   */
  shakes?: CameraShake[]
  marks: CameraMark[]
}

/** Magic Booklet: a camera jolted by a blow, or rumbling while something heavy goes by. */
export interface CameraShake {
  /** Shot seconds. */
  time: number
  duration: number
  /** 0..1. */
  strength: number
  /** 'hit' jumps at once and settles; 'rumble' swells and dies away. */
  feel: 'hit' | 'rumble'
}

export interface ReferenceVideo {
  /** Path relative to project folder. */
  path: string
  opacity: number
  mode: 'ghost' | 'pip'
  /** Seconds added to shot time when sampling the video. */
  timeOffset: number
}

export interface Shot {
  id: string
  /** Film-style name, e.g. '1A'. */
  name: string
  duration: number
  fps: number
  aspect: AspectId
  blockingTakeId: string
  /** The ACTIVE camera (playback + export always use this one). */
  camera: ShotCamera
  /** Name of the active camera: 'A', 'B', 'C'… (default 'A'). */
  cameraName?: string
  /** Inactive cameras — switch via the camera inspector (Cam A/B/C chips). */
  cameraBank?: { name: string; camera: ShotCamera }[]
  notes?: string
  referenceVideo?: ReferenceVideo
  /** Set on shots living in scene.drafts: the main shot this is a version of. */
  draftOf?: string
}

export interface SceneEnvironment {
  lighting: LightingPresetId
  /** Sun/key direction. */
  sunAzimuth: number
  sunElevation: number
  /** 0..1 atmosphere density. */
  fog: number
}

/**
 * A Gaussian-splat / photogrammetry scan of a real location, imported as a
 * blocking environment. Scan a place with a phone (Polycam/Luma/Scaniverse)
 * or any video-to-3D tool and block the action inside it. Editor-only: scans
 * are a staging aid and are hidden in every export pass so the deterministic
 * motion-reference package stays grey-box and byte-reproducible (they are
 * listed in metadata.json for the downstream generator's context).
 */
export interface ScanRef {
  id: string
  name: string
  /** Project-relative path, always 'scans/<file>' (.ply/.splat/.spz/.ksplat). */
  file: string
  /** World position of the scan's origin. */
  position: V3
  /** Yaw around +Y (radians). */
  rotationY: number
  /** Uniform scale. */
  scale: number
  /** Hidden in the editor viewport when false (still never exported). */
  visible: boolean
  /**
   * Pitch the scan 180° — many .splat exports (antimatter15-format tools)
   * are Y-down and load upside-down; this rights them without re-processing.
   */
  flipped?: boolean
  /**
   * Reserved for a future holdout/matte pass — when true the scan would be
   * treated as an occluder rather than visible geometry. Parsed and preserved
   * but not yet acted on.
   */
  holdout?: boolean
}

export interface Scene {
  id: string
  name: string
  number: number
  environment: SceneEnvironment
  entities: Entity[]
  /** Imported Gaussian-splat / photogrammetry environments (editor-only). */
  scans?: ScanRef[]
  blocking: BlockingTake[]
  shots: Shot[]
  /**
   * Draft versions of shots (experiments — "1A v1", "1A v2"). Full Shot
   * objects with draftOf pointing at the main shot; playable and exportable
   * like any shot, listed separately in the rail, promotable back.
   */
  drafts?: Shot[]
}

export interface ProjectDoc {
  /** Schema version for forward migration. */
  version: 1
  id: string
  name: string
  settings: {
    defaultProfileId: string
  }
  scenes: Scene[]
}

/** Result of evaluating one entity at time t. */
export interface EntityState {
  entityId: string
  position: V3
  /** Travel heading (yaw). */
  heading: number
  gait: GaitId
  /** Meters travelled since shot start — drives gait cycle phase. */
  distanceTravelled: number
  /** Current speed m/s (0 when holding). */
  speed: number
  /** Interpolated per-joint pose offsets from the marks (radians). */
  joints?: Record<string, number>
}

/** Result of evaluating the camera at time t (rig noise already applied). */
export interface CameraState {
  position: V3
  pan: number
  tilt: number
  roll: number
  focalLength: number
  focusDistance?: number
  /** Vertical FOV in radians for the shot's sensor + aspect. */
  vfov: number
}

export interface ShotState {
  time: number
  camera: CameraState
  entities: EntityState[]
}
