/**
 * A layout's shot built to be drawn with no browser: the studio's own stand-ins, posed by the same
 * functions the studio poses them with (layout-scene-pose.ts), in the look its clip has
 * (`applyFlatLook`). Standing each one in the scene, in the constructor, is a copy of what the 3D
 * view does (`SceneManager`): a change to one is a change to both. What the 3D view holds that a clip never shows is not here: the grid, marks,
 * paths, the camera's body and the labels.
 */
import * as THREE from 'three';

import { assetSpec, entityHeight } from '@/vendor/blockout/engine/assets';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { Entity, ShotState } from '@/vendor/blockout/engine/types';
import { buildAsset, type BuiltAsset } from '@/vendor/blockout/viewport/builders';

import type { LayoutScene, LayoutShot } from './layout-doc-limits';
import { hasFace } from './layout-face';
import { withSpokenMouths, withStillFaces } from './layout-face-speech';
import { drawPicture, type PictureFrame, type PictureRequest, type PictureSubject } from './layout-picture-raster';
import { aimShotCamera, followParents, poseStandIns, trackedEntityIds, type PosedStandIn } from './layout-scene-pose';
import { applyFlatLook } from './layout-view-looks';

/** What a frame is drawn at, and what it may cost. */
export type FrameSize = Pick<PictureRequest, 'width' | 'height' | 'samples' | 'floor' | 'budget' | 'mayBeCoarse' | 'coverage'>;

/**
 * What stands in for an entity whose builder failed: a box of the size the catalogue gives it, so a
 * thing that cannot be drawn is still seen to be there, and where, and how large.
 */
function boxFor(entity: Entity): BuiltAsset {
  const height = Math.max(0.1, entityHeight(entity.assetId, 1, entity.params));
  const wide = Math.max(0.1, assetSpec(entity.assetId).footprint * 2);
  const box = new THREE.Mesh(new THREE.BoxGeometry(wide, height, wide), new THREE.MeshLambertMaterial({ color: 0x8a8a92 }));
  box.position.y = height / 2;
  return { group: new THREE.Group().add(box), height, setTint: () => {} };
}

export class PictureStage {
  readonly scene = new THREE.Scene();
  /** The shot's camera, where the last `poseAt` left it. */
  readonly camera = new THREE.PerspectiveCamera(35, 16 / 9, 0.05, 500);
  readonly subjects: PictureSubject[] = [];
  /** Entities drawn as a box because their own model could not be built. */
  readonly boxed: string[] = [];
  private readonly standIns = new Map<string, PosedStandIn>();
  private readonly evaluator: ShotEvaluator;
  private readonly tracked: ReadonlySet<string>;

  constructor(private readonly layoutScene: LayoutScene, readonly shot: LayoutShot, build: typeof buildAsset = buildAsset) {
    for (const entity of layoutScene.entities) {
      // As the studio's clip: what is kept out of exports is not in the picture.
      if (entity.excludeFromExport) continue;
      let built: BuiltAsset;
      try {
        built = build(entity.assetId, entity.params);
      } catch {
        built = boxFor(entity);
        this.boxed.push(entity.id);
      }
      const root = new THREE.Group().add(built.group);
      const { position, rotationY, scale } = entity.transform;
      root.position.set(position.x, position.y, position.z);
      root.rotation.y = rotationY;
      root.scale.setScalar(scale);
      built.setTint(entity.label?.color ?? null);
      root.userData.entityId = entity.id;
      this.scene.add(root);
      this.subjects.push({ id: entity.id, root });
      this.standIns.set(entity.id, { entity, built, root });
    }
    const standIns = this.standIns;
    applyFlatLook({
      scene: this.scene,
      subjects: () => [...standIns.values()].map(({ entity, root }) => ({ root, assetId: entity.assetId, labelColor: entity.label?.color ?? null })),
    });
    this.camera.rotation.order = 'YXZ';
    this.evaluator = new ShotEvaluator(layoutScene, shot);
    this.tracked = trackedEntityIds(layoutScene, shot);
  }

  /** How many of the stand-ins have a sculpted head, which costs far more to pose than a body does. */
  get heads(): number {
    return [...this.standIns.values()].filter(({ entity }) => hasFace(entity.assetId)).length;
  }

  /** Puts everything where the shot has it, `time` seconds in. */
  poseAt(time: number): void {
    this.poseTo(withSpokenMouths(this.evaluator.evaluate(time), this.layoutScene, this.shot, time), time);
  }

  /** The same with every face still: for where everything stands, and not for a frame. */
  placeAt(time: number): void {
    this.poseTo(withStillFaces(this.evaluator.evaluate(time)), time);
  }

  private poseTo(state: ShotState, time: number): void {
    poseStandIns(this.standIns, state, time, this.tracked);
    followParents(this.standIns, this.tracked);
    aimShotCamera(this.camera, state.camera, this.shot);
  }

  /** The frame the shot's own camera sees at `time`. Its shape is the size's, as the clip's is. */
  frameAt(time: number, size: FrameSize): PictureFrame {
    this.poseAt(time);
    this.camera.aspect = size.width / size.height;
    this.camera.updateProjectionMatrix();
    return drawPicture({ scene: this.scene, subjects: this.subjects, camera: this.camera, ...size });
  }
}

