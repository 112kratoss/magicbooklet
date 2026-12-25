// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { searchLayoutCatalogue } from '@/lib/layout-agent-catalogue';
import { LAYOUT_VIEW_PARTS_CHARACTERS, viewLayout } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { layoutEntityBox } from '@/lib/layout-entity-size';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShape } from '@/lib/layout-shape-models';
import { buildLayoutShotReport, renderLayoutShot } from '@/lib/layout-shot-report';
import { entityVisualKey } from '@/lib/layout-view-diff';
import { applyFlatLook } from '@/lib/layout-view-looks';

// `build_object`: a thing no catalogue asset is like, made of simple solids.

const ROCKET = [
  { shape: 'cylinder', size: { x: 4, y: 20, z: 4 }, y: 3 },
  { shape: 'cone', size: { x: 4, y: 6, z: 4 }, y: 23, color: '#ff0000' },
  { shape: 'box', size: { x: 0.4, y: 5, z: 4 }, x: 3, turnDeg: { z: 20 } },
  { shape: 'wedge', size: { x: 0.4, y: 5, z: 4 }, x: -3 },
];
const build = (more: Record<string, unknown> = {}) => ({ op: 'build_object', sceneId: 'sc1', entityId: 'rocket', x: 0, z: -40, parts: ROCKET, ...more });
function ok(ops: Record<string, unknown>[], doc: LayoutDoc = createLayoutDoc()): LayoutDoc {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  expect(validateLayoutDoc(result.doc)).toEqual([]);
  return result.doc;
}
function refusal(ops: Record<string, unknown>[], doc: LayoutDoc = createLayoutDoc()) {
  const result = applyLayoutOps(doc, ops);
  if (result.ok) throw new Error('it was taken');
  return result.errors[0]!;
}
const rocket = (doc: LayoutDoc) => doc.scenes[0]!.entities.find((entity) => entity.id === 'rocket')!;
type Given = { parts?: Record<string, unknown>[]; part_count?: number; height_m?: number };
const seen = (doc: LayoutDoc, id = 'rocket') => (viewLayout(doc).scenes[0]!.entities as (Given & { entity_id: string })[]).find((entity) => entity.entity_id === id)!;

describe('a built thing', () => {
  it('stands each part on its lowest point, and is as large as its parts together', () => {
    const doc = ok([build()]);
    const [body, , fin] = rocket(doc).parts!;
    expect(body!.position).toEqual({ x: 0, y: 13, z: 0 });
    // A fin leaning 20 degrees rests on its lower corner.
    expect(fin!.position.y).toBeCloseTo((5 * Math.cos(Math.PI / 9) + 0.4 * Math.sin(Math.PI / 9)) / 2, 6);
    const { min, max } = layoutEntityBox(rocket(doc));
    expect([min.y, max.y]).toEqual([0, 29].map((value) => expect.closeTo(value, 6)));
    expect(rocket(doc).params!.sizeY).toBeCloseTo(29, 6);
  });

  it('is drawn as large as the numbers say it is', () => {
    const { params, parts } = rocket(ok([build()]));
    const { group, height } = buildLayoutShape('prim.object', params, parts)!;
    const drawn = new THREE.Box3().setFromObject(group, true);
    const { min, max } = layoutEntityBox(rocket(ok([build()])));
    expect(height).toBeCloseTo(29, 6);
    for (const axis of ['x', 'y', 'z'] as const) {
      expect(drawn.min[axis]).toBeCloseTo(min[axis], 1);
      expect(drawn.max[axis]).toBeCloseTo(max[axis], 1);
    }
  });

  it('is read back as it is sent, and sent back changes nothing', () => {
    const doc = ok([build()]);
    const { parts, height_m } = seen(doc);
    expect(height_m).toBe(29);
    expect(parts![2]).toEqual({ shape: 'box', size: { x: 0.4, y: 5, z: 4 }, x: 3, y: 0, z: 0, turnDeg: { z: 20 } });
    const again = ok([build({ parts })], doc);
    rocket(again).parts!.forEach((part, index) => {
      expect(part.position.y).toBeCloseTo(rocket(doc).parts![index]!.position.y, 3);
    });
    expect(seen(again).parts).toEqual(parts);
  });

  it('is rebuilt where it is, with its marks and label, and at the size its new parts say', () => {
    const doc = ok([
      build({ label: 'ROCKET', color: '#22c55e', headingDeg: 90 }),
      { op: 'add_mark', shotId: 'sh1', entityId: 'rocket', mark: { time: 0, x: 0, z: -40 } },
      { op: 'add_mark', shotId: 'sh1', entityId: 'rocket', mark: { time: 4, x: 0, z: -40, y: 60 } },
      { op: 'move_entity', entityId: 'rocket', heightM: 58 },
    ]);
    expect(rocket(doc).transform.scale).toBeCloseTo(2, 6);
    // Its parts as they are kept, with the scale beside them: together what `build_object` takes back.
    expect(seen(doc).parts![0]).toMatchObject({ size: { x: 4, y: 20, z: 4 }, y: 3 });
    expect(seen(doc)).toMatchObject({ height_m: 58, scale: 2 });
    const rebuilt = ok([build({ x: 5, parts: ROCKET.slice(0, 1) })], doc);
    expect(rocket(rebuilt)).toMatchObject({ label: { text: 'ROCKET', color: '#22c55e' }, transform: { scale: 1, rotationY: Math.PI / 2 } });
    expect(rocket(rebuilt).parts).toHaveLength(1);
    expect(rebuilt.scenes[0]!.blocking[0]!.tracks[0]!.marks.map((mark) => [mark.position.x, mark.position.y])).toEqual([[5, 0], [5, 60]]);
  });

  it('can be ridden, framed and reported on by its real size', () => {
    const doc = ok([
      build({ label: 'ROCKET' }),
      { op: 'add_entity', sceneId: 'sc1', entityId: 'pilot', assetId: 'person.woman', x: 0, z: -30 },
      { op: 'frame_subject', shotId: 'sh1', subjectIds: ['rocket'], size: 'WS' },
    ]);
    const report = buildLayoutShotReport(doc, 'sh1');
    expect(renderLayoutShot(report).text).toMatch(/29 m tall/u);
    expect(report.problems).toEqual([]);
  });

  it('refuses what cannot be built, and says what to send', () => {
    expect(refusal([build({ parts: [] })]).path).toBe('parts');
    expect(refusal([build({ parts: Array(25).fill(ROCKET[0]) })]).path).toBe('parts');
    expect(refusal([build({ parts: [{ shape: 'pyramid', size: { x: 1, y: 1, z: 1 } }] })]).path).toBe('parts.0.shape');
    expect(refusal([build({ parts: [{ shape: 'box', size: { x: 1, y: 1, z: 1 }, y: -1 }] })]).path).toBe('parts.0.y');
    expect(refusal([build({ parts: [{ shape: 'box', size: { x: 1, y: 900, z: 1 }, y: 900 }] })])).toMatchObject({ path: 'parts', message: expect.stringContaining('at most 2000 m across and 1000 m tall') });
    const man = { op: 'add_entity', sceneId: 'sc1', entityId: 'rocket', assetId: 'person.man', x: 0, z: 0 };
    expect(refusal([man, build()]).message).toBe('id "rocket" is already used');
    expect(refusal([{ ...man, assetId: 'prim.object' }]).message).toContain('build_object');
    expect(refusal([build(), { op: 'move_entity', entityId: 'rocket', size: { x: 2 } }]).message).toContain('build_object again');
  });

  it('is not placed from a list', () => {
    expect(searchLayoutCatalogue({ search: 'prim.object', limit: 5, offset: 0 }).items).toEqual([]);
    expect(searchLayoutCatalogue({ search: 'spaceship throne', limit: 5, offset: 0 }).items.map((item) => item.id)).toEqual(['build_object']);
  });

  it('tells how many parts it has where there is no room for them', () => {
    const parts = Array.from({ length: 24 }, (_, index) => ({ shape: 'box', size: { x: 1.234, y: 2.345, z: 3.456 }, x: index, y: 1.111, z: 2.222, color: '#123456', turnDeg: { x: 1, y: 2, z: 3 } }));
    const doc = ok(Array.from({ length: 6 }, (_, index) => build({ entityId: `t${index}`, parts })));
    const all = Array.from({ length: 6 }, (_, index) => seen(doc, `t${index}`));
    expect(all.every((one) => one.part_count === 24)).toBe(true);
    const given = all.filter((one) => one.parts);
    expect(given.length).toBeGreaterThan(0);
    expect(given.length).toBeLessThan(6);
    expect(JSON.stringify(given.map((one) => one.parts)).length).toBeLessThanOrEqual(LAYOUT_VIEW_PARTS_CHARACTERS + 10);
  });
});

describe('a stored built thing', () => {
  const spoiled = (change: (entity: Record<string, unknown>) => void) => {
    const doc = structuredClone(ok([build()]));
    change(rocket(doc) as unknown as Record<string, unknown>);
    return validateLayoutDoc(doc).map((issue) => issue.path.replace(/^.*entities\[\d+\]/u, ''));
  };
  it('is held to its shape', () => {
    expect(spoiled((entity) => delete entity.parts)).toEqual(['.parts']);
    expect(spoiled((entity) => (entity.assetId = 'person.man'))).toContain('.parts');
    expect(spoiled((entity) => (entity.params = { sizeX: 1, sizeY: 1, sizeZ: 1 }))).toEqual(['.params']);
    expect(spoiled((entity) => delete entity.params)).toEqual(['.params']);
    expect(spoiled((entity) => ((entity.parts as { size: { x: number } }[])[0]!.size.x = Infinity))).toEqual(['.parts[0].size.x']);
    expect(spoiled((entity) => ((entity.parts as Record<string, unknown>[])[0]!.url = 'x'))).toEqual(['.parts[0].url']);
  });
});

describe('how a built thing is drawn', () => {
  it('is a few thousand triangles however many round parts it has, and the size it says', () => {
    const made = (count: number, shape: string) => rocket(ok([build({ parts: Array.from({ length: count }, (_, index) => ({ shape, size: { x: 1, y: 2, z: 1 }, x: index })) })]));
    const trianglesOf = (count: number, shape: string) => {
      const entity = made(count, shape);
      const { group } = buildLayoutShape('prim.object', entity.params, entity.parts)!;
      const box = new THREE.Box3().setFromObject(group, true);
      const said = layoutEntityBox(entity);
      for (const axis of ['x', 'y', 'z'] as const) {
        expect(Math.abs(box.min[axis] - said.min[axis]), `${count} ${shape}`).toBeLessThan(0.02);
        expect(Math.abs(box.max[axis] - said.max[axis]), `${count} ${shape}`).toBeLessThan(0.02);
      }
      return group.children.reduce((sum, mesh) => sum + ((mesh as THREE.Mesh).geometry.getIndex()?.count ?? 0) / 3, 0);
    };
    for (const shape of ['sphere', 'ring', 'capsule', 'cylinder', 'cone']) expect(trianglesOf(24, shape), shape).toBeLessThan(20_000);
    // One or a few of them are what a lens stands close to.
    expect(trianglesOf(1, 'sphere')).toBeGreaterThan(2_000);
  });

  it('is drawn again when a part changes', () => {
    const [one, two] = [ok([build()]), ok([build({ parts: ROCKET.map((part, index) => (index === 0 ? { ...part, color: '#00ff00' } : part)) })])];
    expect(entityVisualKey(rocket(one))).not.toBe(entityVisualKey(rocket(two)));
  });

  it("keeps a part's own colour under the thing's label and in the clip, and takes the rest from the label", () => {
    const { params, parts } = rocket(ok([build()]));
    const { group, setTint } = buildLayoutShape('prim.object', params, parts)!;
    const colours = () => group.children.map((mesh) => ((mesh as THREE.Mesh).material as THREE.MeshLambertMaterial).color.getHexString());
    setTint('#0000ff');
    expect(colours()[1]).toBe('ff0000');
    expect(colours()[0]).not.toBe('8a8a92');
    const before = colours();
    const scene = new THREE.Scene();
    scene.add(group);
    const undo = applyFlatLook({ scene, renderer: { shadowMap: { enabled: true }, toneMapping: 0, toneMappingExposure: 1 }, subjects: () => [{ root: group, assetId: 'prim.object', labelColor: '#0000ff' }] } as unknown as Parameters<typeof applyFlatLook>[0]);
    expect(colours()).toEqual(['0000ff', 'ff0000', '0000ff', '0000ff']);
    undo();
    expect(colours()).toEqual(before);
  });
});
