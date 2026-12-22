// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  LAYOUT_REPORTS_PER_ANSWER,
  LAYOUT_VIEW_CHARACTERS,
  LAYOUT_VIEW_MARKS_CHARACTERS,
  reportShots,
  shotsTouchedBy,
  viewLayout,
} from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import type { LayoutOp } from '@/lib/layout-op-schemas';
import { applyLayoutOps } from '@/lib/layout-ops';

const ok = (ops: unknown[], doc: LayoutDoc = createLayoutDoc()): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};

const small = (): LayoutDoc =>
  ok([
    { op: 'set_environment', sceneId: 'sc1', kit: 'env.park', lighting: 'goldenHour' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.woman', x: -3, z: 0, headingDeg: -90, label: 'Ana' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.sedan', x: 6, z: -4 },
    { op: 'add_mark', shotId: 'sh1', entityId: 'ana', mark: { time: 4, x: 2, z: 0, gait: 'walk', faceHeadingDeg: 90, via: [{ x: 0, z: 1 }] } },
    { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 0, y: 1.6, z: 8, panDeg: 30, tiltDeg: -5, focalLengthMm: 35 }] },
  ]);

/** Every scene and every entity the caps allow, with long words. */
const huge = (): LayoutDoc => {
  let doc = createLayoutDoc();
  for (let s = 1; s <= 8; s++) {
    if (s > 1) doc = ok([{ op: 'create_scene', sceneId: `sc${s}`, shotId: `s${s}a`, name: 'n'.repeat(60) }], doc);
    doc = ok(
      Array.from({ length: 40 }, (_, i) => ({
        op: 'add_entity', sceneId: `sc${s}`, entityId: `person-with-long-id-${s}-${i}`, assetId: 'person.woman', x: i * 1.234, z: s, label: 'l'.repeat(40),
      })),
      doc,
    );
    doc = ok(
      Array.from({ length: 11 }, (_, i) => [
        { op: 'create_shot', sceneId: `sc${s}`, shotId: `s${s}x${i}`, name: 'n'.repeat(60) },
        { op: 'update_shot', shotId: `s${s}x${i}`, notes: 'o'.repeat(300) },
      ]).flat(),
      doc,
    );
  }
  return doc;
};

describe('a layout as an agent reads it', () => {
  it('gives a small one whole, in the units and the ids the operations take', () => {
    const view = viewLayout(small());
    expect(view).toMatchObject({ marksOmitted: 0, marksOnRequest: false, scenesShortened: [] });
    expect(view.scenes).toEqual([
      {
        scene_id: 'sc1',
        name: expect.any(String),
        set: 'env.park',
        lighting: 'goldenHour',
        entities: [
          {
            entity_id: 'ana', asset_id: 'person.woman', label: 'Ana', x: -3, z: 0, heading_deg: -90, mark_count: 2,
            marks: [
              expect.objectContaining({ mark_id: 'ana.m1', time: 0, x: -3, z: 0 }),
              { mark_id: 'ana.m2', time: 4, x: 2, z: 0, gait: 'walk', face_heading_deg: 90, via: [{ x: 0, y: 0, z: 1 }] },
            ],
          },
          { entity_id: 'car', asset_id: 'vehicle.sedan', x: 6, z: -4, heading_deg: 0, mark_count: 0 },
        ],
        shots: [
          {
            shot_id: 'sh1', name: '1A', duration_s: 8, fps: 24, aspect: '16:9',
            camera: {
              rig: 'sticks', sensor: 'super35', key_count: 1,
              keys: [{ mark_id: 'sh1.c1', time: 0, x: 0, y: 1.6, z: 8, pan_deg: 30, tilt_deg: -5, focal_length_mm: 35 }],
            },
          },
        ],
      },
    ]);
  });

  it('what it says can be sent back: a mark read and written again leaves the document as it was', () => {
    const doc = small();
    const mark = (viewLayout(doc).scenes[0] as { entities: { marks: Record<string, unknown>[] }[] }).entities[0]!.marks[1]!;
    const again = ok(
      [{ op: 'update_mark', shotId: 'sh1', entityId: 'ana', markId: mark.mark_id, x: mark.x, z: mark.z, faceHeadingDeg: mark.face_heading_deg, via: mark.via }],
      doc,
    );
    expect(again).toEqual(doc);
  });

  it('gives a heavy one without its marks, and the marks of what is asked for', () => {
    const doc = ok([{ op: 'stage_routine', shotId: 'sh1', kind: 'dance', performers: 30, idPrefix: 'd', x: 0, z: 0 }]);
    const plain = viewLayout(doc);
    expect(plain.marksOnRequest).toBe(true);
    expect(JSON.stringify(plain)).not.toContain('"marks"');
    const asked = viewLayout(doc, { marksOf: ['d-7'] });
    const entities = (asked.scenes[0] as { entities: { entity_id: string; mark_count: number; marks?: unknown[] }[] }).entities;
    expect(entities.filter((entity) => entity.marks).map((entity) => entity.entity_id)).toEqual(['d-7']);
    expect(entities.find((entity) => entity.entity_id === 'd-7')!.marks).toHaveLength(entities.find((entity) => entity.entity_id === 'd-7')!.mark_count);
    // Everyone's at once is more than an answer holds: the beginning is given and the rest counted.
    const everyone = viewLayout(doc, { marksOf: entities.map((entity) => entity.entity_id) });
    expect(everyone.marksOmitted).toBeGreaterThan(0);
    const given = (everyone.scenes[0] as { entities: { marks?: unknown[] }[] }).entities.reduce((n, entity) => n + (entity.marks?.length ?? 0), 0);
    expect(given + everyone.marksOmitted).toBe(entities.reduce((n, entity) => n + entity.mark_count, 0));
  });

  it('stays small for a layout at every cap, saying which scenes it only counted, and gives any one scene whole', () => {
    const doc = huge();
    const view = viewLayout(doc);
    expect(view.scenesShortened).toEqual(['sc2', 'sc3', 'sc4', 'sc5', 'sc6', 'sc7', 'sc8']);
    expect(view.scenes[3]).toEqual({ scene_id: 'sc4', name: 'n'.repeat(60), entity_count: 40, shot_count: 12 });
    expect(JSON.stringify(view).length).toBeLessThan(LAYOUT_VIEW_CHARACTERS);
    const one = viewLayout(doc, { sceneId: 'sc4' });
    expect(one.scenes).toHaveLength(1);
    expect((one.scenes[0] as { entities: unknown[] }).entities).toHaveLength(40);
    expect(JSON.stringify(one).length).toBeLessThan(LAYOUT_VIEW_CHARACTERS - LAYOUT_VIEW_MARKS_CHARACTERS);
    // The scene whose marks were asked for is the one kept.
    expect(viewLayout(doc, { marksOf: ['s5x2'] }).scenesShortened).not.toContain('sc5');
  });
});

describe('the reports of an edit', () => {
  const two = () => ok([{ op: 'create_shot', sceneId: 'sc1', shotId: 'sh2' }, { op: 'create_scene', sceneId: 'sc2', shotId: 'sh3' }], small());
  const touched = (ops: unknown[]) => shotsTouchedBy(ops as LayoutOp[], two());

  it('are of the shots it names, then the others that film the same scene', () => {
    expect(touched([{ op: 'update_shot', shotId: 'sh2', durationS: 9 }])).toEqual(['sh2']);
    expect(touched([{ op: 'move_entity', entityId: 'ana', x: 1 }])).toEqual(['sh1', 'sh2']);
    expect(touched([{ op: 'add_mark', shotId: 'sh2', entityId: 'ana', mark: {} }])).toEqual(['sh2', 'sh1']);
    expect(touched([{ op: 'reset_scene', sceneId: 'sc2' }])).toEqual(['sh3']);
    // A shot that is gone is not reported on; nothing left to name gives the first.
    expect(touched([{ op: 'delete_shot', shotId: 'sh9' }])).toEqual(['sh1']);
  });

  it('are at most four, in text, with the problems beside them', () => {
    const doc = ok(Array.from({ length: 6 }, (_, i) => ({ op: 'create_shot', sceneId: 'sc1', shotId: `x${i}` })), small());
    const reports = reportShots(doc, ['sh1', 'x0', 'x1', 'x2', 'x3', 'x4']);
    expect(reports.map((report) => report.shot_id)).toEqual(['sh1', 'x0', 'x1', 'x2']);
    expect(reports).toHaveLength(LAYOUT_REPORTS_PER_ANSWER);
    expect(reports[0]!.report).toMatch(/^SHOT sh1 "1A" 8s/);
    for (const { problems } of reports) for (const problem of problems) expect(Object.keys(problem)).toEqual(['kind', 'severity', 'message']);
  });
});
