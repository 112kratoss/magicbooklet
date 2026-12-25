// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { describeLayoutOperations } from '@/lib/layout-agent-catalogue';
import { viewLayout } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { layoutEntityBox, partSolid, solidsBox, storedPart } from '@/lib/layout-entity-size';
import { layoutFeaturesOf } from '@/lib/layout-features';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { viewRange } from '@/lib/layout-view-range';
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

// What a reading of real sizes, built things, stages and crowds found wrong, each held to its fix.
type Op = Record<string, unknown>;
const run = (ops: Op[], doc: LayoutDoc = createLayoutDoc()) => applyLayoutOps(doc, ops);
function ok(ops: Op[], doc?: LayoutDoc): LayoutDoc {
  const result = run(ops, doc);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  expect(validateLayoutDoc(result.doc)).toEqual([]);
  return result.doc;
}
function refusal(ops: Op[], doc?: LayoutDoc) {
  const result = run(ops, doc);
  if (result.ok) throw new Error('it was taken');
  return result.errors[0]!;
}
const add = (entityId: string, assetId: string, x: number, z: number, more: Op = {}): Op => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, label: entityId.toUpperCase(), ...more });
const build = (entityId: string, parts: Op[], more: Op = {}): Op => ({ op: 'build_object', sceneId: 'sc1', entityId, x: 0, z: 0, label: entityId.toUpperCase(), parts, ...more });
const crowd = (count: number, more: Op = {}): Op => ({ op: 'add_crowd', sceneId: 'sc1', entityId: 'fans', x: 0, z: 0, count, label: 'Fans', ...more });
const walk = (entityId: string, ...marks: [time: number, x: number, z: number, more?: Op][]): Op => ({ op: 'set_marks', shotId: 'sh1', entityId, marks: marks.map(([time, x, z, more]) => ({ time, x, z, gait: 'walk', ...more })) });
const thing = (doc: LayoutDoc, id: string) => doc.scenes[0]!.entities.find((entity) => entity.id === id)!;
const problems = (doc: LayoutDoc, kind: string): string[] => buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind === kind).map((problem) => problem.message);
const box = (x: number, y: number, z: number, more: Op = {}): Op => ({ shape: 'box', size: { x, y, z }, ...more });

const GATE = [box(0.5, 4, 0.5, { x: -2 }), box(0.5, 4, 0.5, { x: 2 }), box(4.5, 0.5, 0.5, { y: 4 })];
const THRONE = [box(1, 0.45, 0.9), box(1, 1.8, 0.15, { z: 0.45 }), box(0.15, 0.8, 0.9, { x: -0.5 }), box(0.15, 0.8, 0.9, { x: 0.5 })];

describe('people and what was built', () => {
  it('lets someone through a gate and onto a throne, and nobody through a post or a wall', () => {
    const through = (x: number, parts: Op[] = GATE, y = 0) => problems(ok([build('gate', parts), add('ana', 'person.woman', x, 3), walk('ana', [0, x, 3, { y }], [5, x, -3, { y }])]), 'overlap');
    expect(through(0)).toEqual([]);
    expect(through(2)).toEqual([expect.stringMatching(/^(?:ANA and GATE|GATE and ANA) overlap/u)]);
    // A ring stood on its edge is mostly its hole: through it a step up from the ground, and through none of its sides.
    const ring = [{ shape: 'ring', size: { x: 5, y: 5, z: 0.6 } }];
    expect(through(0, ring, 0.7)).toEqual([]);
    expect(through(0, ring)).toHaveLength(1);
    expect(through(2.3, ring, 0.7)).toHaveLength(1);

    const king = (gait: string) => problems(ok([build('throne', THRONE), add('king', 'person.man', 0, 0), walk('king', [0, 0, 0, { gait }])]), 'overlap');
    expect(king('sit')).toEqual([]);
    expect(king('stand')).toHaveLength(1);
  });

  it('lets a cart through a gate as well, turned with it and at any size', () => {
    const cart = [box(1.4, 0.8, 2.4)];
    const pass = (x: number) => problems(ok([build('gate', GATE, { headingDeg: 90, scale: 1.5, x: 4, z: -2 }), build('cart', cart, { x: 9, z: x }), walk('cart', [0, 9, x], [5, -1, x])]), 'overlap');
    expect(pass(-2)).toEqual([]);
    expect(pass(1)).toHaveLength(1);
  });
});

describe('a camera and the size of what it is pointed at', () => {
  const SUBJECTS: [string, Op][] = [
    ['a ship', add('s', 'vehicle.ship', 0, 0)], ['a dragon', add('s', 'animal.dragon', 0, 0)], ['an elephant', add('s', 'animal.elephant', 0, 0)],
    ['a crowd', { ...crowd(300), entityId: 's' }], ['a giant', add('s', 'person.man', 0, 0, { heightM: 100 })], ['a toy', add('s', 'person.man', 0, 0, { heightM: 0.04 })],
  ];
  it.each(SUBJECTS)('moves round %s and never into it', (_, subject) => {
    const inside: string[] = [];
    for (const { id: presetId } of CAMERA_MOVE_PRESETS) {
      const doc = ok([subject, { op: 'apply_camera_move', shotId: 'sh1', presetId, subjectId: 's' }]);
      const scene = doc.scenes[0]!;
      const evaluator = new ShotEvaluator(scene, scene.shots[0]!);
      const { min, max } = layoutEntityBox(thing(doc, 's'));
      for (let step = 0; step <= 40; step++) {
        const { x, y, z } = evaluator.evaluate((step / 40) * scene.shots[0]!.duration).camera.position;
        if (x > min.x && x < max.x && y > min.y && y < max.y && z > min.z && z < max.z) inside.push(presetId);
      }
    }
    expect([...new Set(inside)]).toEqual([]);
  });

  it('rises over a ship in a crane up, as over a car', () => {
    const heights = (assetId: string) => {
      const { marks } = ok([add('s', assetId, 0, 0), { op: 'apply_camera_move', shotId: 'sh1', presetId: 'crane-up-reveal', subjectId: 's' }]).scenes[0]!.shots[0]!.camera;
      return [marks[0]!.position.y, marks.at(-1)!.position.y];
    };
    for (const assetId of ['vehicle.sedan', 'vehicle.ship']) {
      const [from, to] = heights(assetId);
      expect(to, assetId).toBeGreaterThan(from!);
    }
  });

  const framed = (ops: Op[], request: Op) => {
    const doc = ok([...ops, { op: 'frame_subject', shotId: 'sh1', ...request }]);
    return { doc, key: doc.scenes[0]!.shots[0]!.camera.marks[0]! };
  };

  it('stands behind a giant’s shoulder, a dragon and a toy, and not in them', () => {
    for (const [assetId, heightM, apart] of [['person.man', 30, 60], ['person.man', 100, 200], ['animal.dragon', 5, 40], ['person.man', 0.04, 0.1]] as const) {
      const { doc, key } = framed([add('near', assetId, 0, 0, { heightM }), add('far', 'person.woman', 0, -apart, heightM < 1 ? { heightM: 0.04 } : {})], { subjectIds: ['near', 'far'], angle: 'over_shoulder' });
      expect(problems(doc, 'camera_inside_object'), `${assetId} ${heightM}`).toEqual([]);
      const { max } = layoutEntityBox(thing(doc, 'near'));
      expect(key.position.z).toBeGreaterThan(max.z);
      expect(key.position.z).toBeLessThan(max.z * 6);
    }
  });

  it('frames a man of 4 cm, one of 100 m and two of either as it frames people, and draws what is that near', () => {
    for (const heightM of [0.04, 0.1, 100]) {
      const times = heightM / 1.78;
      for (const request of [{ subjectIds: ['a'], size: 'CU' }, { subjectIds: ['a'], size: 'MS' }, { subjectIds: ['a'], size: 'FS', height: 'low' }, { subjectIds: ['a'], angle: 'top_down' }, { subjectIds: ['a', 'b'], size: 'MS' }, { subjectIds: ['a', 'b'], angle: 'over_shoulder' }]) {
        const two = (size: Op, gap: number) => [add('a', 'person.man', 0, 0, size), add('b', 'person.man', gap, 0, size)];
        const { key, doc } = framed(two({ heightM }, 2 * times), request);
        const { key: usual } = framed(two({}, 2), request);
        // From low the ground stops it: as near it for a giant as for a person.
        for (const axis of ['x', 'y', 'z'] as const) if (axis !== 'y' || heightM < 1 || request.height !== 'low') expect(key.position[axis] / times, `${heightM} ${JSON.stringify(request)} ${axis}`).toBeCloseTo(usual.position[axis], 1);
        if (heightM < 1 || request.height !== 'low') expect(key.tilt).toBeCloseTo(usual.tilt, 2);
        const { near } = viewRange(doc.scenes[0]!, key.position, 0.05, (entity) => ({ position: entity.transform.position, heading: 0 }));
        const { x, y, z } = key.position;
        // Nearer than the closest of them, whose box is this far from the lens.
        const { min, max } = layoutEntityBox(thing(doc, 'a'));
        const away = Math.hypot(Math.max(min.x - x, 0, x - max.x), Math.max(min.y - y, 0, y - max.y), Math.max(min.z - z, 0, z - max.z));
        expect(near).toBeLessThan(away);
        expect(problems(doc, 'below_floor')).toEqual([]);
      }
    }
  });

  it('keeps a camera 0.1 m up beside people, and names one that is lower to a page that may not know it', () => {
    const keyed = (y: number) => ok([add('ana', 'person.woman', 0, 0), { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y, z: 3, panDeg: 0, tiltDeg: 0 } }]);
    expect(layoutFeaturesOf(keyed(0.1))).toEqual([]);
    expect(layoutFeaturesOf(keyed(0.03))).toEqual(['realSizes']);
    const mounted = structuredClone(keyed(0.1));
    Object.assign(mounted.scenes[0]!.shots[0]!.camera, { mountEntityId: 'ana' });
    mounted.scenes[0]!.shots[0]!.camera.marks[0]!.position.y = -0.4;
    expect(layoutFeaturesOf(mounted)).toEqual([]);
  });

  it('names a place more than 500 m up, which an older page refuses', () => {
    expect(layoutFeaturesOf(ok([add('bird', 'animal.bird', 0, 0, { y: 501 })]))).toEqual(['realSizes']);
    expect(layoutFeaturesOf(ok([add('bird', 'animal.bird', 0, 0, { y: 499 })]))).toEqual([]);
  });

  it('draws the near wall of a room it stands in, whose far one is metres off', () => {
    const doc = ok([{ op: 'set_environment', sceneId: 'sc1', kit: 'env.room', widthM: 6, depthM: 6, heightM: 3 }, add('ana', 'person.woman', 0, 0)]);
    const near = (x: number) => viewRange(doc.scenes[0]!, { x, y: 1.5, z: 0 }, 0.05, (entity) => ({ position: entity.transform.position, heading: 0 })).near;
    // A wide lens sees what is d away as little as 0.45 of d deep.
    for (const x of [2.9, 2.5, 2]) expect(near(x), `${x}`).toBeLessThanOrEqual(Math.max(0.05, (3 - x) * 0.45 + 1e-9));
    expect(near(2.9)).toBe(0.05);
  });
});

describe('a built thing sent again', () => {
  const BLOCK = [box(1, 1, 1)];
  const riding = (...more: Op[]) => ok([build('block', BLOCK), add('rider', 'person.man', 0, 0, { y: 1 }), { op: 'attach_entity', entityId: 'rider', parentId: 'block' }, { op: 'move_entity', entityId: 'block', heightM: 4 }, ...more]);
  const riderY = (doc: LayoutDoc) => thing(doc, 'rider').transform.position.y;

  it('takes whoever rides it back down with it, up with it, and nowhere for a pole put on it', () => {
    expect(riderY(riding())).toBeCloseTo(4, 6);
    expect(riderY(riding(build('block', BLOCK)))).toBeCloseTo(1, 6);
    expect(riderY(riding(build('block', BLOCK, { scale: 2 })))).toBeCloseTo(2, 6);
    expect(riderY(riding(build('block', [box(4, 4, 4)])))).toBeCloseTo(4, 6);
    expect(riderY(riding(build('block', [box(4, 4, 4), box(0.2, 9, 0.2, { x: 1.5, y: 4 })])))).toBeCloseTo(4, 6);
    // Of quite other parts, they are on top of it.
    expect(riderY(riding(build('block', [{ shape: 'cylinder', size: { x: 3, y: 2, z: 3 } }])))).toBeCloseTo(2, 6);
  });

  it('is copied by its parts as they are kept and its scale, however thin that makes them', () => {
    const doc = ok([build('wall', [box(3, 3, 0.1), box(0.2, 3, 0.2, { x: 1.4 })]), { op: 'move_entity', entityId: 'wall', heightM: 0.1 }]);
    const seen = (viewLayout(doc).scenes[0]!.entities as Op[]).find((entity) => entity.entity_id === 'wall')!;
    expect(seen).toMatchObject({ height_m: 0.1, part_count: 2, scale: thing(doc, 'wall').transform.scale });
    const copied = thing(ok([build('copy', seen.parts as Op[], { scale: seen.scale })], doc), 'copy');
    expect(copied.parts).toEqual(thing(doc, 'wall').parts);
    expect(layoutEntityBox(copied)).toEqual(layoutEntityBox(thing(doc, 'wall')));
  });

  it('is refused where it is too large, the second time as the first', () => {
    const huge = [box(1900, 10, 10), box(10, 10, 10, { x: 990 })];
    for (const before of [[], [build('block', BLOCK)]]) expect(refusal([...before, build('block', huge, { scale: 1.2 })])).toMatchObject({ path: 'parts', message: expect.stringContaining('too large') });
  });

  it('turns a part the way its words say', () => {
    const spans = (turnDeg: Partial<Record<'x' | 'y' | 'z', number>>) => {
      const { min, max } = solidsBox([partSolid(storedPart({ shape: 'box', size: { x: 1, y: 4, z: 2 }, turnDeg }))]);
      return [max.x - min.x, max.y - min.y, max.z - min.z].map((side) => Math.round(side * 100) / 100);
    };
    expect([spans({}), spans({ x: 90 }), spans({ y: 90 }), spans({ z: 90 })]).toEqual([[1, 4, 2], [1, 2, 4], [2, 4, 1], [4, 1, 2]]);
  });

  it('is told how a part is turned, with an axle that is one', () => {
    const words = JSON.stringify(describeLayoutOperations(['build_object']));
    expect(words).toContain('size is as before the turn, y as after');
    const { min, max } = layoutEntityBox(thing(ok([build('axle', [{ shape: 'cylinder', size: { x: 0.2, y: 2, z: 0.2 }, y: 0.4, turnDeg: { z: 90 } }])]), 'axle'));
    expect([max.x - min.x, min.y, max.y, max.z - min.z].map((side) => Math.round(side * 1000) / 1000)).toEqual([2, 0.4, 0.6, 0.2]);
    // A positive z leans the top to -x, a positive x to +z.
    const top = (turnDeg: Op) => {
      const { group } = buildAsset('prim.object', undefined, [storedPart({ shape: 'cone', size: { x: 1, y: 10, z: 1 }, turnDeg })]);
      group.updateMatrixWorld(true);
      const mesh = group.getObjectByProperty('isMesh', true)!;
      return new THREE.Vector3(0, 1, 0).transformDirection(mesh.matrixWorld);
    };
    expect(top({ z: 30 }).x).toBeLessThan(-0.4);
    expect(top({ x: 30 }).z).toBeGreaterThan(0.4);
  });

  it('says that a colour needs a label, and a crowd too', () => {
    const bare = { label: undefined, color: '#ff0000' };
    expect(refusal([build('block', BLOCK, bare)])).toMatchObject({ path: 'color', message: expect.stringContaining('send a label') });
    expect(refusal([crowd(20, bare)])).toMatchObject({ path: 'color' });
    // One that has a label takes the colour for it.
    expect(thing(ok([crowd(20), crowd(20, bare)]), 'fans').label).toEqual({ text: 'Fans', color: '#ff0000' });
  });

  it('is a shape that takes a new side though a scale made another of its sides too thin to send', () => {
    const wall = thing(ok([add('w', 'prim.wall', 0, 0), { op: 'move_entity', entityId: 'w', heightM: 0.1 }, { op: 'move_entity', entityId: 'w', size: { x: 1 } }]), 'w');
    expect(wall.params).toMatchObject({ sizeX: 1, sizeY: expect.closeTo(0.1, 6), sizeZ: 0.01 });
  });
});

describe('what tells how large a tower is', () => {
  const tower = build('tower', [box(6, 40, 6)], { z: -40 });
  const view = { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 2, z: 20, lookAt: { x: 0, y: 12, z: -40 }, focalLengthMm: 18 } };
  const lonely = (...ops: Op[]) => problems(ok([tower, view, ...ops]), 'no_scale_reference').length;

  it('is a horse, an elephant or a helicopter at its own size, a city or trees; and no giant, shape or hill', () => {
    for (const assetId of ['person.man', 'animal.ridingHorse', 'animal.elephant', 'vehicle.helicopter']) expect(lonely(add('by', assetId, 4, 0)), assetId).toBe(0);
    for (const backdrop of ['city', 'trees']) expect(lonely({ op: 'set_environment', sceneId: 'sc1', kit: 'env.openGround', backdrop }), backdrop).toBe(0);
    for (const op of [add('by', 'animal.giant', 8, -10), add('by', 'prim.cube', 4, 0), add('by', 'animal.elephant', 4, 0, { heightM: 30 }), { op: 'set_environment', sceneId: 'sc1', kit: 'env.openGround', backdrop: 'hills' }]) expect(lonely(op), JSON.stringify(op)).toBeGreaterThan(0);
    // And a helicopter is not asked for something beside it.
    expect(problems(ok([add('heli', 'vehicle.helicopter', 0, 0), view]), 'no_scale_reference')).toEqual([]);
  });
});

describe('a chase at the size of those who run', () => {
  const chase = (sizes: number[], ending: string, durationS = 8) =>
    run([{ op: 'update_shot', shotId: 'sh1', durationS }, ...sizes.map((heightM, i) => add(`p${i}`, 'person.man', 0, i * 2.5 * Math.max(...sizes) / 1.78, { heightM })), { op: 'choreograph_entities', shotId: 'sh1', kind: 'chase', entityIds: sizes.map((_, i) => `p${i}`), ending, seed: 1 }]);

  it.each([[[0.04, 0.04]], [[0.9, 1.78]], [[7, 7]], [[17.8, 17.8, 17.8]], [[100, 100]], [[17.8, 1.78]], [[1.78, 17.8]]])('of %j m has nobody inside anybody, too fast or standing about', (sizes) => {
    for (const ending of ['caught', 'escape']) {
      const result = chase(sizes, ending);
      if (!result.ok) throw new Error(JSON.stringify(result.errors));
      expect(validateLayoutDoc(result.doc)).toEqual([]);
      const { problems: found } = buildLayoutShotReport(result.doc, 'sh1');
      expect(found.filter(({ kind }) => ['overlap', 'impossible_speed', 'gait_speed', 'below_floor'].includes(kind)).map(({ message }) => message), ending).toEqual([]);
      const scene = result.doc.scenes[0]!;
      const evaluator = new ShotEvaluator(scene, scene.shots[0]!);
      const at = (time: number) => evaluator.evaluate(time).entities.map(({ position }) => position);
      const largest = Math.max(...sizes) / 1.78;
      // It is run at their size: somebody gets several of their own lengths along, and they end near each other.
      expect(Math.hypot(at(8)[0]!.x - at(0)[0]!.x, at(8)[0]!.z - at(0)[0]!.z)).toBeGreaterThan(largest * 3);
      if (ending === 'caught') expect(Math.hypot(at(8)[0]!.x - at(8)[1]!.x, at(8)[0]!.z - at(8)[1]!.z)).toBeLessThan(largest * 2);
      expect(scene.blocking[0]!.tracks[0]!.marks.some((mark) => mark.gait !== 'stand' && !mark.joints)).toBe(true);
    }
  });

  it('is refused where the large one could only stand and wait, in words that say so', () => {
    const result = chase([100, 1.78], 'caught');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors[0]).toMatchObject({ path: 'entityIds', message: expect.stringMatching(/"p0" is 56 times the size of "p1".*nearer in size/u) });
  });
});

describe('a crowd and the room it is in', () => {
  const room = (more: Op = {}) => ({ op: 'set_environment', sceneId: 'sc1', kit: 'env.room', ...more });
  it('is told of by how many stand through the walls, with the size of the room and what it holds', () => {
    const [message, ...more] = problems(ok([room(), crowd(300)]), 'off_floor');
    expect(more).toEqual([]);
    expect(message).toMatch(/^\d+ of the 300 people of Fans stand through the walls from 0s: .* is 8 by 8 m and holds at most 208 of them/u);
    expect(problems(ok([room(), crowd(208, { widthM: 8, depthM: 8 })]), 'off_floor')).toEqual([]);
    expect(problems(ok([room({ widthM: 40, depthM: 40 }), crowd(300)]), 'off_floor')).toEqual([]);
    // Off to one side of a floor that would hold them, and past the edge of open ground.
    expect(problems(ok([room({ widthM: 40, depthM: 40 }), crowd(300, { x: 18 })]), 'off_floor')).toHaveLength(1);
    expect(problems(ok([{ op: 'set_environment', sceneId: 'sc1', kit: 'env.openGround', widthM: 20, depthM: 20 }, crowd(300)]), 'off_floor')[0]).toContain('past the edge');
  });

  it('stands in the room its new arrangement takes, unless one is sent', () => {
    const block = ok([crowd(200)]);
    const wide = thing(block, 'fans').params!;
    const ring = thing(ok([{ op: 'add_crowd', sceneId: 'sc1', entityId: 'fans', x: 0, z: 0, arrangement: 'ring' }], block), 'fans').params!;
    expect([ring.widthM, ring.depthM]).not.toEqual([wide.widthM, wide.depthM]);
    expect(ring.widthM).toBe(ring.depthM);
  });
});

describe('a door', () => {
  it('hides nobody from a camera outside, and is there from inside', () => {
    for (const [kit, outside, inside, x] of [['env.corridor', -6, 1, 1], ['env.room', -20, 1, 0]] as const) {
      const { group } = buildAsset(kit, thing(ok([{ op: 'set_environment', sceneId: 'sc1', kit }]), 'sc1-kit').params);
      group.updateMatrixWorld(true);
      const doors = group.children.filter((child): child is THREE.InstancedMesh => (child as THREE.InstancedMesh).isInstancedMesh && (child as THREE.Mesh).geometry instanceof THREE.PlaneGeometry);
      expect(doors, kit).toHaveLength(1);
      const at = new THREE.Vector3().setFromMatrixPosition((() => { const matrix = new THREE.Matrix4(); doors[0]!.getMatrixAt(0, matrix); return matrix; })());
      const along = x ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
      const hits = (from: number) => {
        const origin = at.clone().addScaledVector(along, from);
        return new THREE.Raycaster(origin, along.clone().multiplyScalar(-Math.sign(from))).intersectObject(doors[0]!).length;
      };
      expect([hits(outside), hits(inside)], kit).toEqual([0, 1]);
    }
  });
});
