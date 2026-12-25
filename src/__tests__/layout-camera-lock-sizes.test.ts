// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutScene, LayoutShot } from '@/lib/layout-doc-limits';
import { layoutEntityBox } from '@/lib/layout-entity-size';
import { applyLayoutOps } from '@/lib/layout-ops';
import { projectorOf } from '@/lib/layout-shot-report';
import { ASPECT_RATIOS } from '@/vendor/blockout/engine/camera';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import type { CameraState } from '@/vendor/blockout/engine/types';

const add = (assetId: string, more: object = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId, x: 0, z: 0, ...more });
const pillar = (x: number) => ({ shape: 'box', size: { x: 1, y: 6, z: 1 }, x });
const SIZED: ReadonlyArray<readonly [string, object]> = [
  ['a long wall', add('prim.cube', { size: { x: 12, y: 3, z: 0.3 } })],
  ['a tower', add('prim.cube', { size: { x: 4, y: 40, z: 4 } })],
  ['a box a hand is as large as', add('prim.cube', { size: { x: 0.1, y: 0.1, z: 0.1 } })],
  ['a gate that was built', { op: 'build_object', sceneId: 'sc1', entityId: 'a', x: 0, z: 0, parts: [pillar(-4), pillar(4), { shape: 'box', size: { x: 10, y: 1, z: 1.4 }, y: 6 }] }],
  ['a crowd', { op: 'add_crowd', sceneId: 'sc1', entityId: 'a', x: 0, z: 0, count: 40 }],
  ['a man ten times his size', add('person.man', { scale: 10 })],
  ['a big cat', add('animal.bigCat')],
  ['an elephant', add('animal.elephant')],
  ['a giant', add('animal.giant')],
  ['a dragon', add('animal.dragon')],
];

function made(ops: object[]): { scene: LayoutScene; shot: LayoutShot } {
  const result = applyLayoutOps(createLayoutDoc(), ops as never);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const scene = result.doc.scenes[0]!;
  return { scene, shot: scene.shots[0]! };
}

/** How far the box of "a" gets from the middle of the picture, whose edges are at 1. */
function reaches(scene: LayoutScene, shot: LayoutShot, t: number, aimed: Partial<CameraState> = {}): number {
  const { camera, entities } = new ShotEvaluator(scene, shot).evaluate(t);
  const { position: at, heading } = entities.find(({ entityId }) => entityId === 'a')!;
  const { min, max } = layoutEntityBox(scene.entities.find(({ id }) => id === 'a')!);
  const lens = projectorOf({ ...camera, ...aimed }, ASPECT_RATIOS[shot.aspect]);
  const [cos, sin] = [Math.cos(heading), Math.sin(heading)];
  const corners = [min.x, max.x].flatMap((x) => [min.y, max.y].flatMap((y) => [min.z, max.z].map((z) => lens.project({ x: at.x + x * cos + z * sin, y: at.y + y, z: at.z - x * sin + z * cos }))));
  return Math.max(...corners.map(({ depth, ndcX, ndcY }) => (depth > 0 ? Math.max(Math.abs(ndcX), Math.abs(ndcY)) : Infinity)));
}

describe('a locked camera on things of any size', () => {
  it.each(SIZED)('keeps the whole of %s that its framing showed', (_, thing) => {
    for (const aspect of ['16:9', '9:16']) {
      for (const [angle, height] of [['front', 'low'], ['left', 'eye'], ['three_quarter_left', 'low'], ['back', 'high']]) {
        const framed = [thing, { op: 'update_shot', shotId: 'sh1', aspect }, { op: 'frame_subject', shotId: 'sh1', subjectIds: ['a'], size: 'FS', angle, height }];
        const [plain, locked] = [made(framed), made([...framed, { op: 'aim_lock', shotId: 'sh1', subjectId: 'a' }])];
        expect(locked.shot.camera.trackComposes).toBe(true);
        expect(reaches(locked.scene, locked.shot, 1), `${aspect} ${angle} ${height}`).toBeLessThan(Math.max(1, reaches(plain.scene, plain.shot, 1)) + 0.03);
      }
    }
  });

  it('keeps all of a big cat that runs past it, which the lock from before cut', () => {
    const { scene, shot } = made([
      add('animal.bigCat', { x: -4, headingDeg: -90 }),
      { op: 'update_shot', shotId: 'sh1', durationS: 4 },
      { op: 'add_mark', shotId: 'sh1', entityId: 'a', mark: { time: 4, x: 4, z: 0, gait: 'run' } },
      { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 5, z: 3.4, panDeg: 0, tiltDeg: 0, focalLengthMm: 28 } },
      { op: 'aim_lock', shotId: 'sh1', subjectId: 'a' },
    ]);
    const furthest = (of: LayoutShot) => Math.max(...Array.from({ length: 17 }, (_, i) => reaches(scene, of, i / 4)));
    expect(furthest(shot)).toBeLessThan(1);
    expect(furthest({ ...shot, camera: { ...shot.camera, trackComposes: undefined } })).toBeGreaterThan(1);
  });
});
