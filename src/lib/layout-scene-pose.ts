/**
 * Puts the built stand-ins of a scene where the engine says they are at a moment: the one place that
 * turns an evaluated shot into the pose, place and turn of what is drawn, and into the shot's camera.
 *
 * This is Blockout's code (`applyTime` in its `src/renderer/viewport/SceneManager.ts`, by Sam
 * Wasserman, Apache-2.0, modified; see docs/third-party-notices.md). The studio's 3D view, our
 * changed copy of that class (src/vendor/blockout/viewport/SceneManager.ts), calls it for every
 * frame it shows or exports. The lines were moved out of it, into functions that are handed what
 * they need, so that whatever else draws a layout calls the same ones and not a copy that drifts.
 *
 * It runs in the browser and on the server (layout-modules-portable.test.ts): it moves objects it is
 * handed and makes none, so three.js is here in types alone.
 */
import type * as THREE from 'three';

import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';
import { GAITS } from '@/vendor/blockout/engine/gaits';
import type { CameraState, Entity, GaitId, Scene, Shot, ShotState } from '@/vendor/blockout/engine/types';

const RAD2DEG = 180 / Math.PI;

/** What a stand-in is told to do with itself at a moment: `AnimInput` of the view's builders, by its shape. */
export interface StandInPose {
  gait: GaitId;
  /** How far through a step, 0 to 1. */
  phase: number;
  speed: number;
  distance: number;
  time: number;
  /** How high the stand-in is, and how many times its own size: a dragon flies when it is up, a giant's feet are planted by its size. */
  above?: number;
  scale?: number;
  /** Radians a joint is turned on top of the gait's pose. */
  overrides?: Record<string, number>;
  /** Whose body it is, for what differs from one person to the next. */
  who?: string;
}

/** A stand-in as it is drawn: its entity, what was built for it, and the object that is moved. */
export interface PosedStandIn {
  entity: Entity;
  built: { animate?: (pose: StandInPose) => void };
  root: THREE.Object3D;
}

/**
 * The entities the shot's take gives marks to, which the engine moves. The rest stand where they
 * were put, or ride what they are attached to.
 */
export function trackedEntityIds(scene: Scene | null, shot: Shot | null): ReadonlySet<string> {
  const take = scene?.blocking.find((candidate) => candidate.id === shot?.blockingTakeId);
  return new Set((take?.tracks ?? []).filter((track) => track.marks.length > 0).map((track) => track.entityId));
}

const nothingHeld = (): boolean => false;

/** Moves and poses every stand-in the state speaks of. One that is `held` (by a drag) is left alone. */
export function poseStandIns(
  standIns: ReadonlyMap<string, PosedStandIn>,
  state: Pick<ShotState, 'entities'>,
  time: number,
  tracked: ReadonlySet<string>,
  held: (standIn: PosedStandIn) => boolean = nothingHeld,
): void {
  for (const es of state.entities) {
    const standIn = standIns.get(es.entityId);
    if (!standIn || held(standIn)) continue;
    const { entity, built, root } = standIn;
    const hasTrack = tracked.has(es.entityId);
    root.position.set(es.position.x, es.position.y, es.position.z);
    // Static entities keep their authored Y (a lamp stays on its table); tracked and MARRIED
    // entities take the evaluator's Y (a rider keeps its height offset on a moving vehicle).
    if (!hasTrack && !entity.attachedTo) root.position.y = entity.transform.position.y;
    root.rotation.y = es.heading;
    // Stage-level pose (params.pose: a person sits on the bus without any marks) and manual joint
    // offsets (params.joint_*: fight/dance poses).
    const params = entity.params;
    let gait = es.gait;
    if (!hasTrack && typeof params?.pose === 'string') gait = params.pose as GaitId;
    let overrides: Record<string, number> | undefined;
    if (params) {
      for (const key of Object.keys(params)) {
        const value = params[key];
        if (key.startsWith('joint_') && typeof value === 'number' && value !== 0) {
          (overrides ??= {})[key.slice(6)] = value;
        }
      }
    }
    // Mark-keyframed joints (pose-per-mark choreography, interpolated by the evaluator) layer
    // additively on the entity's static pose offsets.
    if (es.joints) {
      for (const [key, value] of Object.entries(es.joints)) {
        if (value === 0) continue;
        (overrides ??= {})[key] = (overrides?.[key] ?? 0) + value;
      }
    }
    const stride = GAITS[gait].strideLength * Math.max(entity.transform.scale, 0.02);
    const phase = stride > 0 ? (es.distanceTravelled / stride) % 1 : 0;
    built.animate?.({ gait, phase, speed: es.speed, distance: es.distanceTravelled, time, overrides, who: entity.id, above: root.position.y, scale: entity.transform.scale });
  }
}

/**
 * Marriage live-follow: attached entities ride their parent as it is drawn NOW (which covers a drag
 * before it is committed, and matches the evaluator at rest). Three passes settle
 * rider-on-cart-on-truck chains.
 */
export function followParents(
  standIns: ReadonlyMap<string, PosedStandIn>,
  tracked: ReadonlySet<string>,
  held: (standIn: PosedStandIn) => boolean = nothingHeld,
): void {
  for (let pass = 0; pass < 3; pass++) {
    for (const standIn of standIns.values()) {
      const { entity, root } = standIn;
      if (!entity.attachedTo || !entity.attachedLocal) continue;
      if (tracked.has(entity.id)) continue;
      if (held(standIn)) continue;
      const parent = standIns.get(entity.attachedTo);
      if (!parent) continue;
      const heading = parent.root.rotation.y;
      const cos = Math.cos(heading);
      const sin = Math.sin(heading);
      const local = entity.attachedLocal;
      root.position.set(
        parent.root.position.x + local.x * cos + local.z * sin,
        parent.root.position.y + local.y,
        parent.root.position.z - local.x * sin + local.z * cos,
      );
      root.rotation.y = heading + local.rotY;
    }
  }
}

/** Puts the shot's camera where the state has it, with its lens and the shot's shape. */
export function aimShotCamera(camera: THREE.PerspectiveCamera, state: CameraState, shot: Pick<Shot, 'aspect'>): void {
  camera.position.set(state.position.x, state.position.y, state.position.z);
  camera.rotation.set(state.tilt, state.pan, state.roll, 'YXZ');
  camera.fov = state.vfov * RAD2DEG;
  camera.aspect = ASPECT_RATIOS[shot.aspect];
  camera.updateProjectionMatrix();
}
