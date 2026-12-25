// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { reportShots, viewLayout } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport, renderLayoutReport } from '@/lib/layout-shot-report';

const apply = (doc: LayoutDoc, ...ops: Record<string, unknown>[]): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const refusal = (doc: LayoutDoc, op: Record<string, unknown>) => {
  const result = applyLayoutOps(doc, [op]);
  return result.ok ? null : result.errors[0]!;
};
const camera = (doc: LayoutDoc, shot = 0) => doc.scenes[0]!.shots[shot]!.camera;
const two = apply(
  createLayoutDoc(),
  { op: 'add_entity', sceneId: 'sc1', entityId: 'mara', assetId: 'person.woman', x: 0, z: 0, headingDeg: 180, label: 'MARA' },
  { op: 'add_entity', sceneId: 'sc1', entityId: 'leo', assetId: 'person.man', x: 1, z: -3, headingDeg: 180, label: 'LEO' },
  { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 4, lookAt: { entityId: 'mara' } } },
);
const focus = (...pulls: Record<string, unknown>[]) => ({ op: 'set_focus', shotId: 'sh1', pulls });
const racked = apply(two, focus({ atS: 2, on: 'leo' }, { atS: 0, on: 'mara' }));

describe('who is in focus', () => {
  it('is kept in time order: the first sharp at once, the next a rack of 0.4 s unless it says', () => {
    expect(camera(racked).focus).toEqual([{ time: 0, entityId: 'mara', duration: 0 }, { time: 2, entityId: 'leo', duration: 0.4 }]);
    expect(validateLayoutDoc(racked)).toEqual([]);
    expect(camera(apply(racked, focus({ atS: 0, on: 'mara' }, { atS: 3, on: 'leo', overS: 1.5 }))).focus![1]!.duration).toBe(1.5);
    expect(camera(apply(racked, focus()))).not.toHaveProperty('focus');
  });

  it('is told, with how far off each is, and moves nothing of the camera', () => {
    const report = buildLayoutShotReport(racked, 'sh1');
    expect(renderLayoutReport(report)).toContain('\nFOCUS: mara from 0s, leo from 2s\n');
    const [, mara, leo] = /FOCUS: mara from 0s, ([\d.]+) m off, leo from 2s, there in 0.4s, ([\d.]+) m off/u.exec(reportShots(racked, ['sh1'], { reportOn: ['FOCUS'] })[0]!.report)!;
    expect(Number(mara)).toBeGreaterThan(3.5);
    expect(Number(leo)).toBeGreaterThan(Number(mara) + 2);
    expect({ ...report, lines: [] }).toEqual({ ...buildLayoutShotReport(two, 'sh1') });
    expect(JSON.stringify(viewLayout(racked, {} as never))).toContain('"focus":[{"atS":0,"on":"mara","overS":0},{"atS":2,"on":"leo","overS":0.4}]');
  });

  it('is questioned where the one in focus is out of the picture', () => {
    const away = apply(racked, { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: -1.5, lookAt: { entityId: 'mara' } } });
    expect(buildLayoutShotReport(away, 'sh1').problems).toContainEqual(expect.objectContaining({ kind: 'focus_unseen', severity: 'warning', entityIds: ['leo'], t: 2.4 }));
    expect(buildLayoutShotReport(racked, 'sh1').problems.map((problem) => problem.kind)).not.toContain('focus_unseen');
  });

  // Review of the film (S12): only the moment the focus arrived was looked at.
  it('is questioned where the one in focus leaves the picture later, and not for a pull that never arrives', () => {
    const unseen = (doc: LayoutDoc) => buildLayoutShotReport(doc, 'sh1').problems.flatMap(({ kind, message, entityIds, t }) => (kind === 'focus_unseen' ? [[...entityIds!, t, message]] : []));
    const leaves = apply(two, { op: 'set_marks', shotId: 'sh1', entityId: 'mara', marks: [{ time: 2, x: 0, z: 0, gait: 'run' }, { time: 5, x: 14, z: 0, gait: 'run' }] }, { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 4, panDeg: 0, tiltDeg: 0 } });
    const gone = unseen(apply(leaves, focus({ atS: 0, on: 'mara' })));
    expect(gone).toHaveLength(1);
    expect(gone[0]![1]).toBeGreaterThan(2);
    expect(gone[0]![2]).toMatch(/^the focus stays on .*, who is out of the picture at [\d.]+s$/u);
    // Gone from the scene is gone from the picture.
    expect(unseen(apply(two, focus({ atS: 0, on: 'mara' }), { op: 'set_presence', entityId: 'mara', spans: [{ fromS: 0, toS: 3 }] })).map(([id, t]) => [id, Math.floor(t as number)])).toEqual([['mara', 3]]);
    // On somebody else by the time they are gone.
    expect(unseen(apply(leaves, focus({ atS: 0, on: 'mara' }, { atS: 1.5, on: 'leo' }))).filter(([id]) => id === 'mara')).toEqual([]);
    // Taken back before it gets there: she has left the picture by the sixth second, and the focus her long ago.
    expect(unseen(apply(leaves, focus({ atS: 0, on: 'leo' }, { atS: 1, on: 'mara', overS: 5 }, { atS: 2, on: 'leo' }))).filter(([id]) => id === 'mara')).toEqual([]);
  });

  it('goes with what it is about: removed with its subject, copied with its camera, cleared with the scene', () => {
    expect(camera(apply(racked, { op: 'remove_entity', entityId: 'leo' })).focus).toHaveLength(1);
    // Whoever is left first is in focus as the shot opens, and not racked to from nobody.
    expect(camera(apply(racked, { op: 'remove_entity', entityId: 'mara' })).focus).toEqual([{ time: 2, entityId: 'leo', duration: 0 }]);
    expect(camera(apply(apply(two, focus({ atS: 0, on: 'leo' })), { op: 'remove_entity', entityId: 'leo' }))).not.toHaveProperty('focus');
    expect(camera(apply(racked, { op: 'create_shot', sceneId: 'sc1', shotId: 'b', copyCameraFrom: 'sh1', durationS: 1 }), 1).focus).toHaveLength(1);
    expect(camera(apply(racked, { op: 'reset_scene', sceneId: 'sc1' }))).not.toHaveProperty('focus');
  });

  it('is refused on nobody, past the end, and a shot is not cut short under it', () => {
    expect(refusal(two, focus({ atS: 0, on: 'nobody' }))!.path).toBe('pulls.0.on');
    expect(refusal(two, focus({ atS: 0, on: 'mara' }, { atS: 9, on: 'leo' }))!.path).toBe('pulls.1.atS');
    expect(refusal(racked, { op: 'update_shot', shotId: 'sh1', durationS: 1.5 })!.message).toMatch(/set_focus/);
    const broken = structuredClone(racked);
    camera(broken).focus![1]!.entityId = 'gone';
    expect(validateLayoutDoc(broken)).toEqual([expect.objectContaining({ path: 'scenes[0].shots[0].camera.focus[1].entityId' })]);
  });
});
