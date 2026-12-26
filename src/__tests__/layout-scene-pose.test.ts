// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import { applyLayoutOps } from '@/lib/layout-ops';
import { aimShotCamera, followParents, poseStandIns, trackedEntityIds, type PosedStandIn, type StandInPose } from '@/lib/layout-scene-pose';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { Entity, Scene } from '@/vendor/blockout/engine/types';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

/** A scene of these operations, with a stand-in for each entity that records what it was asked to do. */
function staged(ops: Record<string, unknown>[], edit: (entities: Entity[]) => void = () => {}) {
  const result = applyLayoutOps(createLayoutDoc({ docId: 'pose', name: 'Pose' }), ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const scene = result.doc.scenes[0]! as Scene;
  edit(scene.entities);
  const shot = scene.shots[0]!;
  const asked = new Map<string, StandInPose>();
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

  it('tells a stand-in how high it is and how large, which a dragon and a giant pose by', () => {
    const { at, asked } = staged([add('dragon', 'animal.dragon', { y: 30 }), add('titan', 'animal.giant', { x: 20, scale: 5 })]);
    at(1);
    expect(asked.get('dragon')).toMatchObject({ above: 30, scale: 1 });
    expect(asked.get('titan')).toMatchObject({ above: 0, scale: 5 });
  });

  it('keeps the height a still thing was given, whatever height the state has it at, and takes the state’s for one that is moved or rides', () => {
    const { at, place, standIns, tracked } = staged([
      add('ball', 'prop.ball', { y: 1.4 }), add('ana', 'person.woman'), WALK, add('car', 'vehicle.sedan', { x: 6 }), add('crate', 'prim.cube', { x: 6, y: 1.5 }),
      { op: 'attach_entity', entityId: 'crate', parentId: 'car' },
    ]);
    const state = at(1);
    poseStandIns(standIns, { entities: state.entities.map((entity) => ({ ...entity, position: { ...entity.position, y: 0.7 } })) }, 1, tracked);
    expect(place('ball').position.y).toBe(1.4);
    expect(place('ana').position.y).toBe(0.7);
    expect(place('crate').position.y).toBe(0.7);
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

  it('lets an attached one ride its parent as it stands now, through a chain listed rider first, and leaves what is held alone', () => {
    // The engine has put every rider in its place before this is asked, so only a parent moved by
    // hand shows that it does anything; and a chain whose parents come first settles in one pass.
    const chain = [add('ball', 'prop.ball', { y: 3, z: 0.5 }), add('cat', 'animal.cat', { y: 2.5, z: 0.5 }), add('crate', 'prim.cube', { y: 1.5 }), add('car', 'vehicle.sedan'),
      { op: 'attach_entity', entityId: 'crate', parentId: 'car' }, { op: 'attach_entity', entityId: 'cat', parentId: 'crate' }, { op: 'attach_entity', entityId: 'ball', parentId: 'cat' }];
    const { at, place, standIns, tracked } = staged(chain);
    expect([...standIns.keys()].slice(-4)).toEqual(['ball', 'cat', 'crate', 'car']);
    at(0);
    const stands = (id: string) => place(id).position.toArray().map((value) => Math.round(value * 1000) / 1000);
    expect(stands('ball')).toEqual([0, 3, 0.5]);
    place('car').position.set(10, 0, 0);
    place('car').rotation.y = Math.PI / 2;
    followParents(standIns, tracked);
    expect(stands('crate')).toEqual([10, 1.5, 0]);
    // Half a metre behind the crate is half a metre along x once the car has turned a quarter.
    expect(stands('cat')).toEqual([10.5, 2.5, 0]);
    expect(place('cat').rotation.y).toBeCloseTo(Math.PI / 2, 6);
    expect(stands('ball')).toEqual([10.5, 3, 0]);

    place('crate').position.set(-3, 0, 0);
    at(0, ({ entity }) => entity.id === 'crate');
    expect(place('crate').position.x).toBe(-3);
  });

  it('leaves an attached one with marks of its own on them, wherever its parent goes', () => {
    const { at, place, standIns, tracked } = staged([add('car', 'vehicle.sedan'), add('ana', 'person.woman'), { op: 'attach_entity', entityId: 'ana', parentId: 'car' }, WALK]);
    expect([...tracked]).toEqual(['ana']);
    const { position } = at(2).entities.find((entity) => entity.entityId === 'ana')!;
    place('car').position.set(10, 0, 0);
    followParents(standIns, tracked);
    expect(place('ana').position.toArray()).toEqual([position.x, position.y, position.z]);
  });

  it('asks of a stand-in what the view’s own builders take', () => {
    // The module names the shape itself, since the builders are for a page that draws.
    const built: PosedStandIn['built'] = buildAsset('person.woman');
    expect(built.animate).toBeTypeOf('function');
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
