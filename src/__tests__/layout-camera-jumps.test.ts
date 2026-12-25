// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { layoutCameraJumps } from '@/lib/layout-camera-jumps';
import { createLayoutDoc } from '@/lib/layout-doc';
import { cameraWords } from '@/lib/layout-handoff-camera';
import { viewLayoutShot } from '@/lib/layout-handoff-view';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';

type Key = { time: number; x: number; y?: number; z?: number; panDeg?: number; tiltDeg?: number; rollDeg?: number; focalLengthMm?: number; holdS?: number };

const apply = (doc = createLayoutDoc(), ...ops: Record<string, unknown>[]) => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const withKeys = (marks: Key[], ...more: Record<string, unknown>[]) =>
  apply(undefined, { op: 'set_camera_marks', shotId: 'sh1', marks: marks.map((mark) => ({ y: 1.6, z: 5, panDeg: 0, tiltDeg: 0, focalLengthMm: 35, ...mark })) }, ...more);
const jumps = (doc: ReturnType<typeof apply>) => layoutCameraJumps(doc.scenes[0]!.shots[0]!).map(({ t, metres, degrees }) => [Number(t.toFixed(2)), Math.round(metres), Math.round(degrees)]);
const said = (doc: ReturnType<typeof apply>) => buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind === 'camera_jumps').map((problem) => problem.message);

describe('where a camera jumps inside a shot', () => {
  it('names the second and how far, whoever wrote the keys', () => {
    expect(said(withKeys([{ time: 0, x: 0 }, { time: 3.96, x: 1 }, { time: 4, x: 11 }, { time: 8, x: 12 }]))).toEqual([
      'the camera jumps 10 m at 4s, as a cut does inside one shot: a shot of its own for what follows avoids that',
    ]);
    expect(said(withKeys([{ time: 0, x: 0 }, { time: 2, x: 0 }, { time: 2.04, x: 0, panDeg: 90 }, { time: 5, x: 0, panDeg: 90 }, { time: 5.04, x: 0, panDeg: 90, focalLengthMm: 85 }]))).toEqual([
      'the camera jumps round by 90 degrees at 2.04s, jumps from a 35 mm lens to 85 mm at 5.04s, as a cut does inside one shot: a shot of its own for what follows avoids that',
    ]);
  });

  it('finds one that a hold makes, one a few keys make, and one before a fast move', () => {
    // A hold up to the next key leaves a tenth of a second to get there in.
    expect(jumps(withKeys([{ time: 0, x: 0, holdS: 4 }, { time: 4, x: 8 }]))).toEqual([[4, 8, 0]]);
    expect(jumps(withKeys([{ time: 0, x: 0 }, { time: 2, x: 0 }, { time: 2.04, x: 4 }, { time: 2.08, x: 8 }, { time: 6, x: 8 }]))).toEqual([[2.08, 8, 0]]);
    const placed = withKeys([{ time: 0, x: 0 }], { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0 });
    expect(jumps(apply(placed, { op: 'apply_camera_move', shotId: 'sh1', presetId: 'flyover', subjectId: 'june', fromS: 3, toS: 3.5 })).map(([t]) => t)).toEqual([3]);
  });

  it('takes a named move in a quarter of a second for the one fast move it is, and names what is a jump beside it', () => {
    const placed = withKeys([{ time: 0, x: 0 }], { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0 });
    for (const { id: presetId } of CAMERA_MOVE_PRESETS) {
      for (const toS of [3.25, 3.3]) {
        const doc = apply(placed, { op: 'apply_camera_move', shotId: 'sh1', presetId, subjectId: 'june', fromS: 3, toS });
        // To where it starts, if that is elsewhere; and half round in a frame or two, as one flies over her.
        const found = jumps(doc);
        expect(found.filter(([t, , degrees]) => t !== 3 && degrees! < 170), `${presetId} to ${toS} s`).toEqual([]);
        expect(found.length, `${presetId} to ${toS} s`).toBeLessThanOrEqual(2);
      }
    }
    const crash = apply(placed, { op: 'apply_camera_move', shotId: 'sh1', presetId: 'crash-in', subjectId: 'june', fromS: 3, toS: 3.25 });
    expect(said(crash)).toEqual([]);
    expect(cameraWords(viewLayoutShot(crash, 'sh1'))).toMatch(/holds still until 3 s\. Then it quickly pushes forward, 3\.8 m, .*, from 3 to 3\.3 s\. Then it holds still\.$/u);
    const over = apply(placed, { op: 'apply_camera_move', shotId: 'sh1', presetId: 'flyover', subjectId: 'june', fromS: 3, toS: 5 });
    expect(cameraWords(viewLayoutShot(over, 'sh1'))).toMatch(/holds still until 3 s\. Then it jumps to another place at 3 s, as a cut does\. Then it quickly pushes forward, .* to 5 s\. Then it holds still\.$/u);
    // One frame among them that goes ten times as far, or the other way, is a jump all the same.
    const row = (...xs: number[]) => withKeys([{ time: 0, x: 0 }, ...xs.map((x, index) => ({ time: 2 + index / 24, x }))]);
    expect(jumps(row(0, 0.5, 1, 1.5, 2, 2.5))).toEqual([]);
    expect(jumps(row(0, 0.5, 1, 11, 11.5, 12))).toEqual([[2.13, 10, 0]]);
    expect(jumps(row(0, 0.5, 1, 0.5, 1, 1.5)).length).toBeGreaterThan(0);
  });

  it('takes no fast move for one, nor what an aim lock turns', () => {
    const placed = withKeys([{ time: 0, x: 0 }], { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0 });
    for (const { id: presetId } of CAMERA_MOVE_PRESETS) {
      for (const toS of [8, 2, 1]) expect(jumps(apply(placed, { op: 'apply_camera_move', shotId: 'sh1', presetId, subjectId: 'june', toS })), `${presetId} in ${toS} s`).toEqual([]);
    }
    const turned = [{ time: 0, x: 0 }, { time: 2, x: 0 }, { time: 2.04, x: 0, panDeg: 90 }];
    expect(jumps(withKeys(turned))).toHaveLength(1);
    expect(jumps(apply(withKeys(turned), { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0 }, { op: 'aim_lock', shotId: 'sh1', subjectId: 'june' }))).toEqual([]);
  });
});
