// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import { applyLayoutOps } from '@/lib/layout-ops';
import { aimShotCamera, followParents, poseStandIns, trackedEntityIds, type PosedStandIn } from '@/lib/layout-scene-pose';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { Entity, Scene } from '@/vendor/blockout/engine/types';
import type { AnimInput } from '@/vendor/blockout/viewport/builders';

/** A scene of these operations, with a stand-in for each entity that records what it was asked to do. */
function staged(ops: Record<string, unknown>[], edit: (entities: Entity[]) => void = () => {}) {
  const result = applyLayoutOps(createLayoutDoc({ docId: 'pose', name: 'Pose' }), ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const scene = result.doc.scenes[0]! as Scene;
  edit(scene.entities);
  const shot = scene.shots[0]!;
  const asked = new Map<string, AnimInput>();
  const standIns = new Map<string, PosedStandIn>(
    scene.entities.map((entity) => [entity.id, { entity, root: new THREE.Group(), built: { animate: (input) => void asked.set(entity.id, input) } }]),
  );
  const tracked = trackedEntityIds(scene, shot);
  const at = (time: number, held?: (standIn: PosedStandIn) => boolean) => {
    const state = new ShotEvaluator(scene, shot).evaluate(time);
    poseStandIns(standIns, state, time, tracked, held);
    followParents(standIns, tracked, held);
    return state;
  };
  return { scene, shot, standIns, tracked, asked, at, place: (id: string) => standIns.get(id)!.root };
}

const WALK = { op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: 0, z: 0, gait: 'walk' }, { time: 4, x: 0, z: -6, gait: 'walk' }] };
const add = (entityId: string, assetId: string, more: Record<string, unknown> = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x: 0, z: 0, ...more });

describe('posing the stand-ins of a scene', () => {
  it('names the entities with marks in the shot’s own take, and none without one', () => {
    const { scene, shot, tracked } = staged([add('ana', 'person.woman'), add('lamp', 'prop.ball', { x: 2 }), WALK]);
    expect([...tracked]).toEqual(['ana']);
    expect(trackedEntityIds(scene, { ...shot, blockingTakeId: 'gone' }).size).toBe(0);
    expect(trackedEntityIds(null, null).size).toBe(0);
  });

  it('places a walker where the engine has them, faces them and gives the walk its phase', () => {
    const { at, place, asked } = staged([add('ana', 'person.woman'), WALK]);
    const { position, heading, distanceTravelled, speed } = at(2).entities.find((entity) => entity.entityId === 'ana')!;
    expect(place('ana').position.toArray()).toEqual([position.x, position.y, position.z]);
    expect(place('ana').rotation.y).toBe(heading);
    expect(position.z).toBeLessThan(-1);
    expect(asked.get('ana')).toMatchObject({ gait: 'walk', time: 2, distance: distanceTravelled, speed, overrides: undefined });
    expect(asked.get('ana')!.phase).toBeGreaterThan(0);
    expect(asked.get('ana')!.phase).toBeLessThan(1);
  });

  it('keeps the height a still thing was given', () => {
    const { at, place } = staged([add('ball', 'prop.ball', { y: 1.4 })]);
    at(1);
    expect(place('ball').position.y).toBe(1.4);
  });

  it('takes a pose from the entity where it has no marks, and adds a mark’s joints to the entity’s own', () => {
    const { at, asked } = staged([add('ana', 'person.woman'), add('ben', 'person.man', { x: 2 }), WALK], (entities) => {
      for (const entity of entities) entity.params = { pose: 'sit', joint_headX: 0.25, joint_torsoX: 0 };
    });
    const state = at(1);
    expect(asked.get('ben')).toMatchObject({ gait: 'sit', overrides: { headX: 0.25 } });
    // One with marks takes its marks' gait, and keeps its joints.
    expect(asked.get('ana')).toMatchObject({ gait: 'walk', overrides: { headX: 0.25 } });

    const posed = staged([add('ana', 'person.woman')], (entities) => { entities[0]!.params = { joint_headX: 0.25 }; });
    const joined = { entities: state.entities.map((entity) => ({ ...entity, joints: { headX: 0.5, kneeL: 1, kneeR: 0 } })) };
    poseStandIns(posed.standIns, joined, 1, posed.tracked);
    expect(posed.asked.get('ana')!.overrides).toEqual({ headX: 0.75, kneeL: 1 });
  });

  it('lets an attached one ride its parent as it stands now, through a chain, and leaves what is held alone', () => {
    const chain = [add('car', 'vehicle.sedan'), add('crate', 'prim.cube', { y: 1.5 }), add('cat', 'animal.cat', { y: 2.5, z: 0.5 }),
      { op: 'attach_entity', entityId: 'crate', parentId: 'car' }, { op: 'attach_entity', entityId: 'cat', parentId: 'crate' }];
    const { at, place, standIns, tracked } = staged(chain);
    at(0);
    place('car').position.set(10, 0, 0);
    place('car').rotation.y = Math.PI / 2;
    followParents(standIns, tracked);
    expect(place('crate').position.x).toBeCloseTo(10, 6);
    // Half a metre behind the crate is half a metre along x once the car has turned a quarter.
    expect(place('cat').position.toArray().map((value) => Math.round(value * 1000) / 1000)).toEqual([10.5, 2.5, 0]);
    expect(place('cat').rotation.y).toBeCloseTo(Math.PI / 2, 6);

    place('crate').position.set(-3, 0, 0);
    at(0, ({ entity }) => entity.id === 'crate');
    expect(place('crate').position.x).toBe(-3);
  });

  it('aims the camera in the order three.js turns it for a camera: about y, then x, then z', () => {
    const { at, shot } = staged([add('ana', 'person.woman'), { op: 'set_camera', shotId: 'sh1', mark: { x: 3, y: 1.5, z: 4, panDeg: 30, tiltDeg: -10, focalLengthMm: 50 } }]);
    const camera = new THREE.PerspectiveCamera();
    const update = vi.spyOn(camera, 'updateProjectionMatrix');
    const state = at(0).camera;
    aimShotCamera(camera, state, shot);
    expect(camera.position.toArray()).toEqual([3, 1.5, 4]);
    expect(camera.rotation.order).toBe('YXZ');
    expect([camera.rotation.x, camera.rotation.y]).toEqual([state.tilt, state.pan]);
    expect(camera.fov).toBeCloseTo((state.vfov * 180) / Math.PI, 9);
    expect(camera.aspect).toBeCloseTo(16 / 9, 9);
    expect(update).toHaveBeenCalledOnce();
  });
});
