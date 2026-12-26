// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { LayoutClipPainter, scriptOfShot } from '@/lib/layout-clip-render';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { PictureStage } from '@/lib/layout-picture-stage';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

// The clip the server draws has the camera the studio plays: both ask the evaluator, and nothing
// that moves a camera may be a part of the one and not of the other.
type Op = Record<string, unknown>;
const apply = (doc: LayoutDoc, ...ops: Op[]): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const PLACED = apply(
  createLayoutDoc(),
  { op: 'update_shot', shotId: 'sh1', durationS: 8 },
  { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0, label: 'JUNE' },
  { op: 'add_entity', sceneId: 'sc1', entityId: 'ren', assetId: 'person.man', x: 1.5, z: -2, label: 'REN' },
  { op: 'set_camera_marks', shotId: 'sh1', marks: [0, 3, 8].map((time) => ({ time, x: time - 4, y: 1.6, z: 7 - time / 4, panDeg: time * -4, tiltDeg: 0, focalLengthMm: 35 })) },
);
const SHAKES = { op: 'set_camera_shakes', shotId: 'sh1', shakes: [{ atS: 1.5, strength: 1 }, { atS: 4, durationS: 2, feel: 'rumble', strength: 1 }] };
const FLOW = { op: 'set_camera_options', shotId: 'sh1', path: 'flow' };
const MOVE = { op: 'apply_camera_move', shotId: 'sh1', subjectId: 'june', presetId: 'flyover', fromS: 4, toS: 6 };
const FOCUS = { op: 'set_focus', shotId: 'sh1', pulls: [{ atS: 0, on: 'june', overS: 0 }, { atS: 3, on: 'ren', overS: 1 }] };
const BLAST = { op: 'set_effect', sceneId: 'sc1', effectId: 'boom', kind: 'explosion', at: { x: 0, z: -3 }, startS: 5 };

describe('the camera of a clip the server draws', () => {
  it.each([
    ['shaken', [SHAKES]],
    ['flowing', [FLOW]],
    ['parted by a move in a window', [MOVE]],
    ['flowing and parted by one', [FLOW, MOVE]],
    ['beside an explosion', [BLAST]],
    ['with all of it, and a focus', [FLOW, MOVE, SHAKES, FOCUS, BLAST]],
  ])('is the evaluator’s own: %s', (_, ops) => {
    const doc = apply(PLACED, ...ops);
    const scene = doc.scenes[0]!;
    const shot = scene.shots[0]!;
    const evaluator = new ShotEvaluator(scene, shot);
    const stage = new PictureStage(scene, shot, undefined, 'clip');
    const { frames, end } = scriptOfShot(doc, 'sh1');
    // Every fourth frame, and those of the jolts.
    for (const { time } of [...frames.filter((frame, index) => index % 4 === 0 || (frame.time >= 1.5 && frame.time < 1.8) || (frame.time >= 5 && frame.time < 5.3)), end]) {
      stage.frameAt(time, { width: 32, height: 18, budget: 80_000_000, mayBeCoarse: false, coverage: false });
      const { camera } = evaluator.evaluate(time);
      const { position, rotation, fov } = stage.camera;
      const drawn = [position.x, position.y, position.z, rotation.y, rotation.x, rotation.z, fov];
      const played = [camera.position.x, camera.position.y, camera.position.z, camera.pan, camera.tilt, camera.roll, (camera.vfov * 180) / Math.PI];
      drawn.forEach((value, index) => expect(value, `${index} at ${time}`).toBeCloseTo(played[index]!, 9));
    }
  });

  it('shows in the pixels: a jolt from its own frame on, and nothing of a focus', () => {
    const size = { width: 64, height: 36 };
    const [plain, shaken, focused] = [PLACED, apply(PLACED, SHAKES), apply(PLACED, FOCUS)].map((doc) => new LayoutClipPainter(doc, size));
    const same = (a: LayoutClipPainter, b: LayoutClipPainter, time: number) => Buffer.from(a.draw({ shotId: 'sh1', time })).equals(Buffer.from(b.draw({ shotId: 'sh1', time })));
    expect([1.5 - 1 / 24, 1.5 + 1 / 24].map((time) => same(plain!, shaken!, time))).toEqual([true, false]);
    expect([0, 3.5, 7].every((time) => same(plain!, focused!, time))).toBe(true);
  });
});
