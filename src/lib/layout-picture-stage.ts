/**
 * A layout's shot built to be drawn with no browser: the studio's own stand-ins, posed by the same
 * functions the studio poses them with (layout-scene-pose.ts), in the look its clip has
 * (`applyFlatLook`). Standing each one in the scene, in the constructor, is a copy of what the 3D
 * view does (`SceneManager`): a change to one is a change to both. What the 3D view holds that a clip never shows is not here: the grid, marks,
 * paths, the camera's body and the labels.
 */
import * as THREE from 'three';

import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { Entity, ShotState } from '@/vendor/blockout/engine/types';
import { buildAsset, type BuiltAsset } from '@/vendor/blockout/viewport/builders';

import { peopleInCrowds } from './layout-crowd';
import type { LayoutScene, LayoutShot } from './layout-doc-limits';
import { PictureEffects, type PictureDetail } from './layout-effects-picture';
import { layoutEntityBox } from './layout-entity-size';
import { hasFace } from './layout-face';
import { withSpokenMouths } from './layout-face-speech';
import { drawPicture, type PictureFrame, type PictureRequest, type PictureSubject } from './layout-picture-raster';
import { aimShotCamera, followParents, poseStandIns, trackedEntityIds, type PosedStandIn } from './layout-scene-pose';
import { applyFlatLook } from './layout-view-looks';
import { viewRange } from './layout-view-range';

/** What a frame is drawn at, and what it may cost. */
export type FrameSize = Pick<PictureRequest, 'width' | 'height' | 'samples' | 'floor' | 'budget' | 'mayBeCoarse' | 'measureOnly' | 'coverage' | 'colours'>;

/**
 * What stands in for an entity whose builder failed: a box of its real size, so a thing that cannot
 * be drawn is still seen to be there, and where, and how large. Its scale is its root's.
 */
function boxFor(entity: Entity): BuiltAsset {
  const { min, max } = layoutEntityBox({ ...entity, transform: { ...entity.transform, scale: 1 } });
  const side = (axis: 'x' | 'y' | 'z'): number => Math.max(0.1, max[axis] - min[axis]);
  const box = new THREE.Mesh(new THREE.BoxGeometry(side('x'), side('y'), side('z')), new THREE.MeshLambertMaterial({ color: 0x8a8a92 }));
  box.position.set((min.x + max.x) / 2, min.y + side('y') / 2, (min.z + max.z) / 2);
  return { group: new THREE.Group().add(box), height: max.y, setTint: () => {} };
}

/** The near plane of the view's own camera, for a scene with nothing far or large in it. */
const NEAREST_M = 0.05;

export class PictureStage {
  readonly scene = new THREE.Scene();
  /** The shot's camera, where the last `poseAt` left it. */
  readonly camera = new THREE.PerspectiveCamera(35, 16 / 9, NEAREST_M, 500);
  readonly subjects: PictureSubject[] = [];
  /** Whom the frames are of, where not of everybody (`showWhatMayHide`). */
  private kept: ReadonlySet<string> | null = null;
  /** And who of a crowd they are not of, by the mesh each is a copy in. */
  private leftOut: ReadonlyMap<THREE.Object3D, Uint8Array> = new Map();
  /** Entities drawn as a box because their own model could not be built. */
  readonly boxed: string[] = [];
  private readonly standIns = new Map<string, PosedStandIn>();
  private readonly evaluator: ShotEvaluator;
  private readonly tracked: ReadonlySet<string>;
  private readonly effects: PictureEffects;

  constructor(private readonly layoutScene: LayoutScene, readonly shot: LayoutShot, build: typeof buildAsset = buildAsset, detail: PictureDetail = 'picture') {
    const scenePeople = peopleInCrowds(layoutScene.entities);
    for (const entity of layoutScene.entities) {
      // As the studio's clip: what is kept out of exports is not in the picture.
      if (entity.excludeFromExport) continue;
      let built: BuiltAsset;
      try {
        built = build(entity.assetId, entity.params, entity.parts, scenePeople);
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
    this.effects = new PictureEffects(this.scene, layoutScene, shot, detail);
  }

  /** How many of the stand-ins have a sculpted head, which costs far more to pose than a body does. */
  get heads(): number {
    return [...this.standIns.values()].filter(({ entity }) => hasFace(entity.assetId)).length;
  }

  /** Puts everything where the shot has it, `time` seconds in. */
  poseAt(time: number, shaken = true): void {
    this.poseTo(this.standIns, withSpokenMouths(this.evaluator.evaluate(time, shaken), this.layoutScene, this.shot, time), time);
  }

  /** The same with nobody's limbs or face moved, which for a full crowd is most of the work, and the camera unshaken: for where everything stands, and not for a frame. */
  placeAt(time: number): void {
    this.poseTo(new Map([...this.standIns].map(([id, { entity, root }]) => [id, { entity, root, built: {} }])), this.evaluator.evaluate(time, false), time);
  }

  private poseTo(standIns: ReadonlyMap<string, PosedStandIn>, state: ShotState, time: number): void {
    poseStandIns(standIns, state, time, this.tracked);
    followParents(this.standIns, this.tracked);
    aimShotCamera(this.camera, state.camera, this.shot);
    // As far as the scene goes, as the view does: a stage is up to kilometres across.
    const { near, far } = viewRange(this.layoutScene, this.camera.position, NEAREST_M, (entity) => {
      const root = this.standIns.get(entity.id)?.root;
      return { position: root?.position ?? entity.transform.position, heading: root?.rotation.y ?? entity.transform.rotationY };
    });
    Object.assign(this.camera, { near, far });
    this.camera.updateProjectionMatrix();
  }

  /**
   * Hides, for the frames after it, whatever cannot stand between the camera and one of these at
   * `time`, going by the ball around each: what is left draws them as hidden as the whole scene
   * does. Of a crowd it hides everyone who cannot, each limb by itself. Answers whom it left.
   */
  showWhatMayHide(time: number, whom: ReadonlySet<string>): string[] {
    this.poseAt(time);
    this.scene.updateMatrixWorld();
    const eye = this.camera.position;
    // Whoever is not there then hides nobody.
    const seenFromHere = ({ center, radius }: THREE.Sphere) => {
      const away = center.sub(eye);
      const distance = away.length();
      return { away: away.normalize(), nearest: distance - radius, farthest: distance + radius, wide: distance > radius ? Math.asin(radius / distance) : Math.PI };
    };
    const balls = this.subjects.filter(({ id }) => this.effects.thereAt(id, time) > 0)
      .map(({ id, root }) => ({ id, root, ...seenFromHere(new THREE.Box3().setFromObject(root).getBoundingSphere(new THREE.Sphere())) }));
    const theirs = balls.filter(({ id }) => whom.has(id));
    const mayHide = (ball: ReturnType<typeof seenFromHere>): boolean => theirs.some((one) => ball.nearest < one.farthest && ball.away.angleTo(one.away) <= ball.wide + one.wide);
    const left = balls.filter((ball) => whom.has(ball.id) || mayHide(ball));
    this.kept = new Set(left.map(({ id }) => id));
    const leftOut = new Map<THREE.Object3D, Uint8Array>();
    const [ball, place] = [new THREE.Sphere(), new THREE.Matrix4()];
    for (const { id, root } of left) {
      if (whom.has(id)) continue;
      root.traverse((object) => {
        const copies = object as THREE.InstancedMesh;
        if (!copies.isInstancedMesh) return;
        if (!copies.geometry.boundingSphere) copies.geometry.computeBoundingSphere();
        leftOut.set(copies, Uint8Array.from({ length: copies.count }, (_, index) => {
          copies.getMatrixAt(index, place);
          return mayHide(seenFromHere(ball.copy(copies.geometry.boundingSphere!).applyMatrix4(place.premultiply(copies.matrixWorld)))) ? 0 : 1;
        }));
      });
    }
    this.leftOut = leftOut;
    return left.map(({ id }) => id);
  }

  /** Whether one is over the floor of the other, by their middle or by where they were put, as somebody is who lies in a bed or sits in a car. Where the last pose has them. */
  isOver(id: string, by: string): boolean {
    const [one, other] = [id, by].map((wanted) => this.standIns.get(wanted)?.root);
    if (!one || !other) return false;
    const floor = new THREE.Box3();
    const toOther = other.matrixWorld.clone().invert();
    other.traverse((object) => {
      const { geometry } = object as THREE.Mesh;
      if (!geometry) return;
      if (!geometry.boundingBox) geometry.computeBoundingBox();
      floor.union(geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(toOther, object.matrixWorld)));
    });
    return [new THREE.Box3().setFromObject(one).getCenter(new THREE.Vector3()), one.getWorldPosition(new THREE.Vector3())].some((at) => {
      const { x, z } = other.worldToLocal(at);
      return x >= floor.min.x && x <= floor.max.x && z >= floor.min.z && z <= floor.max.z;
    });
  }

  /**
   * The frame the shot's own camera sees at `time`. Its shape is the size's, as the clip's is.
   * Without `effects` it is of people and things alone: no fire, no weather, no fog.
   */
  frameAt(time: number, { effects = true, ...size }: FrameSize & { effects?: boolean }): PictureFrame {
    this.poseAt(time);
    const fades = new Map<string, number>();
    for (const { id, root } of this.subjects) {
      const amount = this.effects.thereAt(id, time);
      root.visible = amount > 0 && (this.kept?.has(id) ?? true);
      if (amount > 0 && amount < 1) fades.set(id, amount);
    }
    if (!effects) this.effects.hide();
    const shown = effects ? this.effects.show(time, this.camera.position, (id) => this.standIns.get(id)?.root ?? null) : {};
    this.camera.aspect = size.width / size.height;
    this.camera.updateProjectionMatrix();
    return drawPicture({ scene: this.scene, subjects: this.subjects, camera: this.camera, fades, leftOut: this.leftOut, ...shown, ...size });
  }
}

