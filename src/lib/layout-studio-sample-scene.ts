// The layout a new visit to the studio opens on: a street, two people, a passing car and a camera
// that orbits the walker. Pure and the same every time it is built: every id is written here, the
// camera's noise seed is fixed, and nothing reads the clock or a random number (the engine's own
// `createProject` does both, for its ids and its seed).
//
// The cast is from different parts of the world on purpose, and the set is no particular country's.
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';
import { entityHeight } from '@/vendor/blockout/engine/assets';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { headingOf } from '@/vendor/blockout/engine/path';
import type { ActorMark, CameraMark, Entity, GaitId, ProjectDoc, V3 } from '@/vendor/blockout/engine/types';

import { LAYOUT_SUBJECT_COLOURS } from './layout-subject-colours';

export const SAMPLE_LAYOUT_SCENE_ID = 'scene-1';
export const SAMPLE_LAYOUT_SHOT_ID = 'shot-1';
export const SAMPLE_LAYOUT_TITLE = 'Street crossing';

const TAKE_ID = 'scene-1-take';
const DURATION_S = 7;
const CAMERA_MOVE_ID = 'orbit-90-right';
// The pavement of the street set stands 0.2 m above the road.
const PAVEMENT_Y = 0.2;

function entity(id: string, assetId: string, name: string, position: V3, rotationY: number, label?: Entity['label']): Entity {
  return { id, assetId, name, transform: { position, rotationY, scale: 1 }, ...(label ? { label } : {}) };
}

function actorMark(id: string, time: number, position: V3, gait: GaitId, hold = 0): ActorMark {
  return { id, time, hold, easeIn: 0.25, easeOut: 0.25, position, gait };
}

export function buildSampleLayout(): ProjectDoc {
  const walkerStart: V3 = { x: 4.8, y: PAVEMENT_Y, z: 8 };
  const walkerEnd: V3 = { x: 4.8, y: PAVEMENT_Y, z: 1.5 };
  const walker = entity('amara', 'person.woman', 'Amara', walkerStart, 0, {
    text: 'AMARA',
    color: LAYOUT_SUBJECT_COLOURS[0].hex,
  });
  const waiting = entity('kenji', 'person.man', 'Kenji', { x: 5.6, y: PAVEMENT_Y, z: -1 }, Math.PI, {
    text: 'KENJI',
    color: LAYOUT_SUBJECT_COLOURS[1].hex,
  });
  // On the far lane, facing +Z, the way it drives.
  const car = entity('car', 'vehicle.sedan', 'Car', { x: -2, y: 0, z: -16 }, Math.PI);

  const cameraStart: V3 = { x: 7.6, y: 1.6, z: 3.2 };
  const aimAt: V3 = { x: walkerStart.x, y: 1.5, z: walkerStart.z };
  const firstKey: CameraMark = {
    id: `${SAMPLE_LAYOUT_SHOT_ID}.c1`,
    time: 0,
    hold: 0,
    easeIn: 0.3,
    easeOut: 0.3,
    position: cameraStart,
    pan: headingOf({ x: aimAt.x - cameraStart.x, y: 0, z: aimAt.z - cameraStart.z }),
    tilt: Math.atan2(aimAt.y - cameraStart.y, Math.hypot(aimAt.x - cameraStart.x, aimAt.z - cameraStart.z)),
    roll: 0,
    focalLength: 24,
  };

  const doc: ProjectDoc = {
    version: 1,
    id: 'sample-layout',
    name: SAMPLE_LAYOUT_TITLE,
    settings: { defaultProfileId: 'seedance-2' },
    scenes: [
      {
        id: SAMPLE_LAYOUT_SCENE_ID,
        name: 'Scene 1',
        number: 1,
        environment: { lighting: 'day', sunAzimuth: 0.8, sunElevation: 0.9, fog: 0 },
        entities: [entity('street', 'env.cityStreet', 'City street', { x: 0, y: 0, z: 0 }, 0), walker, waiting, car],
        blocking: [
          {
            id: TAKE_ID,
            name: 'Master',
            tracks: [
              {
                entityId: walker.id,
                marks: [
                  actorMark('amara.m1', 0, walkerStart, 'walk'),
                  actorMark('amara.m2', 5, walkerEnd, 'walk'),
                  // A leg takes its gait from the mark it arrives at, so the walk ends on a walk
                  // mark and a second mark at the same spot settles her into standing.
                  actorMark('amara.m3', 5.3, walkerEnd, 'stand'),
                ],
              },
              {
                entityId: car.id,
                marks: [
                  actorMark('car.m1', 0, { x: -2, y: 0, z: -16 }, 'walk', 1.2),
                  actorMark('car.m2', 5.2, { x: -2, y: 0, z: 16 }, 'walk'),
                ],
              },
            ],
          },
        ],
        shots: [
          {
            id: SAMPLE_LAYOUT_SHOT_ID,
            name: '1A',
            duration: DURATION_S,
            fps: 24,
            aspect: '16:9',
            blockingTakeId: TAKE_ID,
            camera: { sensorId: 'super35', rig: 'sticks', rigIntensity: 0.5, seed: 12345, marks: [firstKey] },
          },
        ],
      },
    ],
  };

  // The camera move, as the engine's own preset writes it around the walker.
  const scene = doc.scenes[0];
  const shot = scene.shots[0];
  const preset = CAMERA_MOVE_PRESETS.find((candidate) => candidate.id === CAMERA_MOVE_ID);
  if (!preset) throw new Error(`The layout engine has no camera move "${CAMERA_MOVE_ID}".`);
  const evaluator = new ShotEvaluator(scene, shot);
  const camera = evaluator.evaluate(0).camera;
  const keys = preset.generate({
    subjectAt: (time) => {
      const state = evaluator.evaluate(Math.min(Math.max(time, 0), DURATION_S));
      const subject = state.entities.find((candidate) => candidate.entityId === walker.id);
      if (!subject) throw new Error('The sample layout lost its walker.');
      return { x: subject.position.x, y: subject.position.y, z: subject.position.z, heading: subject.heading };
    },
    subjectHeight: entityHeight(walker.assetId, walker.transform.scale, walker.params),
    camera: {
      x: camera.position.x,
      y: camera.position.y,
      z: camera.position.z,
      pan: camera.pan,
      tilt: camera.tilt,
      focalLength: camera.focalLength,
    },
    duration: DURATION_S,
  });
  shot.camera.marks = keys.map((key, index) => ({
    id: `${SAMPLE_LAYOUT_SHOT_ID}.c${index + 1}`,
    time: key.time,
    hold: key.hold,
    easeIn: key.easeIn,
    easeOut: key.easeOut,
    position: { ...key.position },
    pan: key.pan,
    tilt: key.tilt,
    roll: key.roll,
    focalLength: key.focalLength,
  }));
  if (preset.track) shot.camera.trackEntityId = walker.id;
  return doc;
}
