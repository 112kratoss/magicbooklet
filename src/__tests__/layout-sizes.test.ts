// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { searchLayoutCatalogue } from '@/lib/layout-agent-catalogue';
import { viewLayout } from '@/lib/layout-agent-view';
import { createLayoutDoc, serializeLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { layoutEntityBox } from '@/lib/layout-entity-size';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport, renderLayoutShot } from '@/lib/layout-shot-report';

const apply = (ops: Record<string, unknown>[], doc = createLayoutDoc()) => applyLayoutOps(doc, ops);
function ok(ops: Record<string, unknown>[], doc?: LayoutDoc): LayoutDoc {
  const result = apply(ops, doc);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  expect(validateLayoutDoc(result.doc)).toEqual([]);
  return result.doc;
}
function refusal(ops: Record<string, unknown>[], doc?: LayoutDoc) {
  const result = apply(ops, doc);
  if (result.ok) throw new Error('it was taken');
  return result.errors[0]!;
}
const add = (entityId: string, assetId: string, more: Record<string, unknown> = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x: 0, z: 0, ...more });
const entity = (doc: LayoutDoc, id: string) => doc.scenes[0]!.entities.find((candidate) => candidate.id === id)!;
const spans = (doc: LayoutDoc, id: string) => {
  const { min, max } = layoutEntityBox(entity(doc, id));
  return [max.x - min.x, max.y - min.y, max.z - min.z].map((value) => Math.round(value * 1000) / 1000);
};
const report = (doc: LayoutDoc) => buildLayoutShotReport(doc, 'sh1');
const text = (doc: LayoutDoc) => renderLayoutShot(report(doc)).text;

describe('a shape has a size by axis', () => {
  it('when it is placed, each side left out being its natural one', () => {
    const doc = ok([add('wall', 'prim.wall', { size: { x: 40, y: 12, z: 1 } }), add('ball', 'prim.sphere', { size: { x: 30, y: 30, z: 30 } }), add('post', 'prim.cylinder', { size: { y: 9 } })]);
    expect(spans(doc, 'wall')).toEqual([40, 12, 1]);
    expect(spans(doc, 'ball')).toEqual([30, 30, 30]);
    expect(spans(doc, 'post')).toEqual([1, 9, 1]);
  });

  it('and later, in metres whatever its scale was, the other sides as they stand', () => {
    const doc = ok([add('box', 'prim.cube', { scale: 3 }), { op: 'move_entity', entityId: 'box', size: { y: 10 } }]);
    expect(spans(doc, 'box')).toEqual([3, 10, 3]);
    expect(entity(doc, 'box').transform.scale).toBe(1);
    const twice = ok([{ op: 'move_entity', entityId: 'box', scale: 2 }], doc);
    expect(spans(twice, 'box')).toEqual([6, 20, 6]);
    expect(spans(ok([{ op: 'move_entity', entityId: 'box', size: { x: 1 } }], twice), 'box')).toEqual([1, 20, 6]);
  });

  it('that is refused on anything else, too large, or beside another size, saying what to send', () => {
    expect(refusal([add('ana', 'person.woman', { size: { y: 3 } })])).toMatchObject({ index: 0, path: 'size', message: 'only a shape has a size by axis: send heightM for Woman' });
    expect(refusal([add('box', 'prim.cube', { size: {} })])).toMatchObject({ path: 'size', message: 'give at least one of x, y and z' });
    expect(refusal([add('box', 'prim.cube', { size: { y: 1500 } })]).path).toBe('size.y');
    expect(refusal([add('box', 'prim.cube', { size: { y: 5 }, heightM: 5 })]).message).toContain('give one of scale, heightM or size');
    expect(refusal([add('box', 'prim.cube', { size: { x: 1900 } }), { op: 'move_entity', entityId: 'box', scale: 2 }])).toMatchObject({ index: 1, path: 'scale' });
  });

  it('that the validator holds to a shape, whole and in range', () => {
    const with_ = (change: (doc: LayoutDoc) => void) => {
      const doc = structuredClone(ok([add('box', 'prim.cube', { size: { x: 2 } }), add('ana', 'person.woman')]));
      change(doc);
      return validateLayoutDoc(doc).map((issue) => issue.path);
    };
    expect(with_((doc) => (entity(doc, 'ana').params = { sizeX: 1, sizeY: 1, sizeZ: 1 }))).toEqual(['scenes[0].entities[1].params']);
    expect(with_((doc) => delete entity(doc, 'box').params!.sizeY)).not.toEqual([]);
    expect(with_((doc) => (entity(doc, 'box').params!.sizeX = '2'))).not.toEqual([]);
    expect(with_((doc) => (entity(doc, 'box').params!.build = 1))).not.toEqual([]);
    expect(with_((doc) => (entity(doc, 'box').params!.sizeY = 1001))).not.toEqual([]);
  });
});

describe('anything has a height in metres', () => {
  it('kept in proportion', () => {
    const doc = ok([add('titan', 'person.man', { heightM: 100 }), add('toy', 'vehicle.sedan', { heightM: 0.05 })]);
    expect(entity(doc, 'titan').transform.scale).toBeCloseTo(100 / 1.78, 9);
    expect(entity(doc, 'toy').transform.scale).toBeCloseTo(0.05 / 1.45, 9);
  });

  it('within what its kind can be, said in metres', () => {
    expect(refusal([add('titan', 'person.man', { heightM: 400 })])).toMatchObject({ path: 'heightM', message: 'Man can be 0.0356 to 178 m tall' });
  });

  it('and a giant may stride as its size allows, a man no faster than before', () => {
    const stride = (id: string, metres: number) => ({ op: 'set_marks', shotId: 'sh1', entityId: id, marks: [{ time: 0, x: 0, z: 0, gait: 'walk' }, { time: 8, x: metres, z: 0, gait: 'walk' }] });
    const doc = ok([add('titan', 'person.man', { heightM: 100 }), stride('titan', 200)]);
    expect(report(doc).problems.filter((problem) => /speed/.test(problem.kind))).toEqual([]);
    expect(refusal([add('ana', 'person.woman', { scale: 4 }), stride('ana', 200)]).message).toContain('m/s');
  });
});

describe('the report knows big things', () => {
  const titan = [add('titan', 'person.man', { heightM: 100, z: -150, label: 'Titan' })];
  const close = { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 0, panDeg: 0, tiltDeg: 0, focalLengthMm: 85 } };

  it('says how large one is and how much of the picture it covers', () => {
    expect(text(ok([...titan, close]))).toMatch(/Titan \[titan person\.man\] 100 m tall, 27 m wide, 19\.1 m long in-frame 100%: .*covers \d+%/);
  });

  it('counts a wall that fills the frame, whose middle is nowhere in it', () => {
    const doc = ok([add('wall', 'prim.wall', { x: 90, z: -20, size: { x: 200, y: 60, z: 1 }, label: 'Wall' }), close]);
    const [wall] = report(doc).subjects;
    expect(wall!.inFrameShare).toBe(1);
    expect(wall!.samples[0]!.covers).toBeGreaterThan(0.5);
    expect(report(doc).problems.map((problem) => problem.kind)).not.toContain('never_in_frame');
  });

  it('warns that nothing shows how large it is, until something does', () => {
    const warned = (ops: Record<string, unknown>[]) => report(ok(ops)).problems.filter((problem) => problem.kind === 'no_scale_reference');
    const alone = warned([...titan, close]);
    expect(alone).toHaveLength(1);
    expect(alone[0]).toMatchObject({ severity: 'warning', entityIds: ['titan'] });
    expect(alone[0]!.message).toBe('nothing of known size is in frame with Titan (100 m tall) at any time, so it may not read as huge: put a person or a vehicle near it');
    expect(warned([...titan, close, add('kofi', 'person.man', { z: -10 })])).toEqual([]);
    // Behind the camera it shows nothing; nor does another giant; nor does a box, which could be any size.
    expect(warned([...titan, close, add('kofi', 'person.man', { z: 10 }), add('two', 'person.man', { x: 20, z: -150, heightM: 100 }), add('box', 'prim.cube', { z: -10 })])).toHaveLength(2);
    // A street has doors and windows.
    expect(warned([...titan, close, { op: 'set_environment', sceneId: 'sc1', kit: 'env.cityStreet' }])).toEqual([]);
  });

  it('lets one stand on stairs and in a ring, and not in a ball', () => {
    const overlaps = (assetId: string, z = 0) => report(ok([add('it', assetId, { size: { x: 10, y: 10, z: 10 } }), add('ana', 'person.woman', { z })])).problems.filter((problem) => problem.kind === 'overlap').length;
    expect([overlaps('prim.stairs'), overlaps('prim.ring'), overlaps('prim.sphere')]).toEqual([0, 0, 1]);
  });

  it('says the camera is inside a ball only when it is, not in the corner of its box', () => {
    const inside = (x: number, y: number) =>
      report(ok([add('ball', 'prim.sphere', { size: { x: 30, y: 30, z: 30 } }), { op: 'set_camera', shotId: 'sh1', mark: { x, y, z: 0, panDeg: 0, tiltDeg: 0 } }])).problems.some((problem) => problem.kind === 'camera_inside_object');
    expect([inside(0, 15), inside(14, 1.6)]).toEqual([true, false]);
  });
});

describe('framing and moves reach round a giant', () => {
  it.each(['EWS', 'WS', 'FS', 'MS', 'CU'])('%s keeps the camera out of it and it in frame', (size) => {
    const doc = ok([add('titan', 'person.man', { heightM: 100, label: 'Titan' }), add('ana', 'person.woman', { x: 20, z: -20 }), { op: 'frame_subject', shotId: 'sh1', subjectIds: ['titan'], size, height: 'low' }]);
    const found = report(doc);
    expect(found.subjects[0]!.inFrameShare).toBe(1);
    expect(found.problems.filter((problem) => problem.severity === 'error')).toEqual([]);
  });

  // Every move the library has, round a giant, a long wall and a toy: none goes through what it films.
  const MOVES = searchLayoutCatalogue({ kind: 'camera_moves', limit: 1_000, offset: 0 }).items.map((item) => item.id);
  it.each([
    ['a giant', 'person.man', { heightM: 100 }],
    ['a wall', 'prim.wall', { size: { x: 60, y: 12, z: 1 } }],
    ['a toy', 'vehicle.sedan', { heightM: 0.2 }],
  ])('every camera move goes round %s', (_, assetId, size) => {
    const ordinary = assetId === 'prim.wall' ? 'person.man' : assetId;
    const lost: string[] = [];
    const share = (presetId: string, asset: string, more: Record<string, unknown>) => {
      const found = report(ok([add('it', asset, { ...more, label: 'It' }), { op: 'apply_camera_move', shotId: 'sh1', presetId, subjectId: 'it' }]));
      if (more !== NATURAL && found.problems.some((problem) => problem.kind === 'camera_inside_object')) lost.push(`${presetId} goes inside`);
      return found.subjects[0]!.inFrameShare;
    };
    const NATURAL = {};
    for (const move of MOVES) {
      // As long in frame as an ordinary one of its kind is, give or take where the move starts.
      const usual = share(move, ordinary, NATURAL);
      const now = share(move, assetId, size);
      if (now < usual - 0.35) lost.push(`${move} ${usual} -> ${now}`);
    }
    expect(lost).toEqual([]);
  });
});

describe('an agent reads sizes as it sends them', () => {
  it('in the catalogue and in the layout', () => {
    expect(searchLayoutCatalogue({ kind: 'shapes', search: 'sphere', limit: 5, offset: 0 }).items).toEqual([
      { kind: 'shapes', id: 'prim.sphere', name: 'Sphere', height_m: 1, size_m: { x: 1, y: 1, z: 1 }, takes_size: true },
    ]);
    const doc = ok([add('wall', 'prim.wall', { size: { x: 40, y: 12, z: 1 } }), add('titan', 'person.man', { heightM: 100 }), add('big', 'person.man', { scale: 1.5 })]);
    const [wall, giant, big] = viewLayout(doc).scenes[0]!.entities as Record<string, unknown>[];
    expect(wall).toMatchObject({ size: { x: 40, y: 12, z: 1 } });
    expect(wall).not.toHaveProperty('scale');
    expect(giant).toMatchObject({ height_m: 100 });
    expect(big).toMatchObject({ scale: 1.5 });
  });

  it('and the same operations give the same bytes', () => {
    const ops = [add('wall', 'prim.wall', { size: { x: 40 } }), add('titan', 'person.man', { heightM: 33.3 })];
    expect(serializeLayoutDoc(ok(ops))).toBe(serializeLayoutDoc(ok(ops)));
  });
});

describe('an id is one thing in a scene', () => {
  it('an effect of the scene has its id to itself', () => {
    const doc = ok([{ op: 'set_effect', sceneId: 'sc1', effectId: 'smoke', kind: 'smoke', at: { x: 0, z: 0 } }]);
    expect(refusal([add('smoke', 'prim.cube')], doc)).toMatchObject({ path: 'entityId', message: expect.stringContaining('id "smoke" is already used') });
  });
});
