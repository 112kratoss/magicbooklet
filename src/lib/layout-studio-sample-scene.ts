// The layout a new visit to the studio opens on: a street, two people, a passing car and a camera
// that orbits the walker. It is one batch of the studio's own operations, applied to an empty
// layout, so it is a document the validator accepts by construction and the same every time: every
// id is written here and nothing reads the clock or a random number.
//
// The cast is from different parts of the world on purpose, and the set is no particular country's.
import { createLayoutDoc } from './layout-doc';
import type { LayoutDoc } from './layout-doc-limits';
import type { LayoutOp } from './layout-op-schemas';
import { applyLayoutOps } from './layout-ops';
import { LAYOUT_SUBJECT_COLOURS } from './layout-subject-colours';

export const SAMPLE_LAYOUT_SCENE_ID = 'scene-1';
export const SAMPLE_LAYOUT_SHOT_ID = 'shot-1';
export const SAMPLE_LAYOUT_TITLE = 'Street crossing';

// The pavement of the street set stands 0.2 m above the road.
const PAVEMENT_Y = 0.2;

/** The operations that make the sample, in order. */
export const SAMPLE_LAYOUT_OPS: readonly LayoutOp[] = [
  { op: 'update_shot', shotId: SAMPLE_LAYOUT_SHOT_ID, durationS: 7 },
  { op: 'set_environment', sceneId: SAMPLE_LAYOUT_SCENE_ID, kit: 'env.cityStreet' },
  {
    op: 'add_entity',
    sceneId: SAMPLE_LAYOUT_SCENE_ID,
    entityId: 'amara',
    assetId: 'person.woman',
    x: 4.8,
    y: PAVEMENT_Y,
    z: 8,
    label: 'AMARA',
    color: LAYOUT_SUBJECT_COLOURS[0].hex,
  },
  {
    op: 'add_entity',
    sceneId: SAMPLE_LAYOUT_SCENE_ID,
    entityId: 'kenji',
    assetId: 'person.man',
    x: 5.6,
    y: PAVEMENT_Y,
    z: -1,
    headingDeg: 180,
    label: 'KENJI',
    color: LAYOUT_SUBJECT_COLOURS[1].hex,
  },
  // On the far lane, facing +Z, the way it drives.
  { op: 'add_entity', sceneId: SAMPLE_LAYOUT_SCENE_ID, entityId: 'car', assetId: 'vehicle.sedan', x: -2, z: -16, headingDeg: 180 },
  {
    op: 'set_marks',
    shotId: SAMPLE_LAYOUT_SHOT_ID,
    entityId: 'amara',
    marks: [
      { time: 0, x: 4.8, y: PAVEMENT_Y, z: 8, gait: 'walk' },
      { time: 5, x: 4.8, y: PAVEMENT_Y, z: 1.5, gait: 'walk' },
      // A leg takes its gait from the mark it arrives at, so the walk ends on a walk mark and a
      // second mark at the same spot settles her into standing.
      { time: 5.3, x: 4.8, y: PAVEMENT_Y, z: 1.5, gait: 'stand' },
    ],
  },
  {
    op: 'set_marks',
    shotId: SAMPLE_LAYOUT_SHOT_ID,
    entityId: 'car',
    marks: [
      { time: 0, x: -2, z: -16, gait: 'walk', holdS: 1.2 },
      { time: 5.2, x: -2, z: 16, gait: 'walk' },
    ],
  },
  {
    op: 'set_camera',
    shotId: SAMPLE_LAYOUT_SHOT_ID,
    mark: { x: 7.6, y: 1.6, z: 3.2, lookAt: { x: 4.8, y: 1.5, z: 8 }, focalLengthMm: 24 },
  },
  { op: 'apply_camera_move', shotId: SAMPLE_LAYOUT_SHOT_ID, presetId: 'orbit-90-right', subjectId: 'amara' },
];

export function buildSampleLayout(): LayoutDoc {
  const empty = createLayoutDoc({
    docId: 'sample-layout',
    name: SAMPLE_LAYOUT_TITLE,
    sceneId: SAMPLE_LAYOUT_SCENE_ID,
    shotId: SAMPLE_LAYOUT_SHOT_ID,
  });
  const result = applyLayoutOps(empty, SAMPLE_LAYOUT_OPS);
  if (!result.ok) {
    const first = result.errors[0];
    throw new Error(`The sample layout's operations were refused: ${first?.op ?? 'the batch'}: ${first?.message ?? ''}`);
  }
  return result.doc;
}
