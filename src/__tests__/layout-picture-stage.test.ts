// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { fromHead, headOf, stagedBody } from '@/lib/layout-mannequin';
import { applyLayoutOps } from '@/lib/layout-ops';
import { PictureStage } from '@/lib/layout-picture-stage';
import { ASSET_CATALOG } from '@/vendor/blockout/engine/assets';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

const SIZE = { width: 128, height: 72 };

function layout(...ops: Record<string, unknown>[]): LayoutDoc {
  const result = applyLayoutOps(createLayoutDoc({ docId: 'stage', name: 'Stage' }), ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}
const stageOf = (doc: LayoutDoc, build?: typeof buildAsset) => new PictureStage(doc.scenes[0]!, doc.scenes[0]!.shots[0]!, build);
const add = (entityId: string, assetId: string, x: number, z: number, more: Record<string, unknown> = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, ...more });
const camera = (x: number, y: number, z: number, lookAt: { x: number; y: number; z: number }) => ({ op: 'set_camera', shotId: 'sh1', mark: { x, y, z, lookAt, focalLengthMm: 35 } });

describe('a layout’s shot, drawn on the server', () => {
  it('draws every stand-in and set the catalogue has, none of them as a box', () => {
    for (const { id } of ASSET_CATALOG) {
      // Looked at from above and in front, by the size its model has: a balloon floats over its catalogue height.
      const { min, max } = new THREE.Box3().setFromObject(buildAsset(id).group);
      const middle = { x: (min.x + max.x) / 2, y: Math.max(0, (min.y + max.y) / 2), z: (min.z + max.z) / 2 };
      const away = 1.5 * min.distanceTo(max) + 0.2;
      const doc = layout(camera(middle.x, Math.min(500, Math.max(0.1, middle.y + away / 3)), middle.z + away, middle));
      doc.scenes[0]!.entities.push({ id: 'one', name: 'One', assetId: id, transform: { position: { x: 0, y: 0, z: 0 }, rotationY: 0, scale: 1 } } as LayoutDoc['scenes'][number]['entities'][number]);
      const stage = stageOf(doc);
      expect(stage.boxed, id).toEqual([]);
      expect(stage.frameAt(0, { width: 64, height: 36, samples: 1 }).subjects.has('one') || id === 'env.sky', id).toBe(true);
    }
  });

  it('keeps a face on its neck and the right way up through a fall, lying there and getting up', () => {
    const stage = stageOf(layout(
      { op: 'update_shot', shotId: 'sh1', durationS: 8 }, add('ana', 'person.actor', 0, 0), add('bo', 'person.man', 0, -1.2, { headingDeg: 180 }),
      { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1.5, by: 'bo', on: 'ana', move: 'uppercut', at: 'head', outcome: 'knocks_down' }, { atS: 6.5, by: 'ana', on: 'bo', move: 'jab', outcome: 'lands' }] },
    ));
    const { root } = stage.subjects.find(({ id }) => id === 'ana')!;
    const head = root.getObjectByName('face-head')!;
    const yoke = root.getObjectByName('face-yoke')!;
    const [crown, chin, neck, chest, up, along] = Array.from({ length: 6 }, () => new THREE.Vector3());
    let lowest = Infinity;
    for (let time = 1; time <= 7; time += 0.05) {
      stage.poseAt(time);
      root.updateMatrixWorld(true);
      const { min, max } = (head.children[0] as THREE.Mesh).geometry.boundingBox ?? new THREE.Box3().setFromBufferAttribute((head.children[0] as THREE.Mesh).geometry.getAttribute('position') as THREE.BufferAttribute);
      head.localToWorld(crown!.set(0, max.y, 0));
      head.localToWorld(chin!.set(0, min.y, 0));
      yoke.localToWorld(neck!.set(0, 0, 0));
      yoke.localToWorld(chest!.set(0, -0.1, 0));
      const at = `at ${time.toFixed(2)} s`;
      expect(chin!.distanceTo(neck!), at).toBeLessThan(0.06);
      expect(up!.subVectors(crown!, chin!).normalize().dot(along!.subVectors(neck!, chest!).normalize()), at).toBeGreaterThan(0.5);
      lowest = Math.min(lowest, crown!.y, chin!.y);
      expect(lowest, at).toBeGreaterThan(0);
    }
    // They did go down.
    expect(lowest).toBeLessThan(0.3);
  });

  it('draws a head where the report has it, looking the way it says, in every way there is of being down', () => {
    const places: [string, Record<string, unknown>[], number][] = [
      ...['stand', 'crouch', 'sit', 'lie', 'fall'].map((gait): [string, Record<string, unknown>[], number] => [gait, [{ op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: 1, z: 2, gait }] }], 1]),
      ['turned', [{ op: 'perform_face', shotId: 'sh1', entityId: 'ana', beats: [{ atS: 0, expression: 'smile', headTurnDeg: 50, headNodDeg: 15, headTiltDeg: 10 }] }], 1],
      ['struck', [add('bo', 'person.man', 1, 0.8, { headingDeg: 180 }), { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1.5, by: 'bo', on: 'ana', move: 'uppercut', at: 'head', outcome: 'knocks_down' }] }], 1.75],
      ['knocked down', [add('bo', 'person.man', 1, 0.8, { headingDeg: 180 }), { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1.5, by: 'bo', on: 'ana', move: 'uppercut', at: 'head', outcome: 'knocks_down' }] }], 4],
    ];
    for (const [name, ops, time] of places) {
      const doc = layout(add('ana', 'person.actor', 1, 2, { scale: 1.1, headingDeg: name === 'struck' || name === 'knocked down' ? 0 : 40 }), ...ops);
      const [scene] = doc.scenes;
      const stage = stageOf(doc);
      stage.poseAt(time);
      const { root } = stage.subjects.find(({ id }) => id === 'ana')!;
      root.updateMatrixWorld(true);
      const head = root.getObjectByName('face-head')!;
      const box = new THREE.Box3().setFromBufferAttribute((head.children[0] as THREE.Mesh).geometry.getAttribute('position') as THREE.BufferAttribute);
      const middle = head.localToWorld(new THREE.Vector3(0, (box.min.y + box.max.y) / 2, 0));
      const ahead = head.localToWorld(new THREE.Vector3(0, (box.min.y + box.max.y) / 2, -1));
      const body = stagedBody(scene!.entities.find(({ id }) => id === 'ana')!, new ShotEvaluator(scene!, scene!.shots[0]!).evaluate(time).entities.find(({ entityId }) => entityId === 'ana')!);
      expect(middle.distanceTo(headOf(body) as THREE.Vector3), name).toBeLessThan(0.06);
      const seen = fromHead(body, ahead);
      expect(Math.hypot(seen.x, seen.y), name).toBeLessThan(0.06);
      expect(seen.z, name).toBeLessThan(-0.9);
    }
  });

  it('moves the mouth of whoever says a line, as the studio does', () => {
    const line = { op: 'set_cues', shotId: 'sh1', cues: [{ cueId: 'l1', kind: 'line', atS: 1, lengthS: 4, by: 'ana', text: 'We should have left here an hour ago' }] };
    const stage = stageOf(layout(add('ana', 'person.actor', 0, 0), add('cam', 'person.actor', 1, 0), line));
    const surface = (id: string) => (stage.subjects.find((one) => one.id === id)!.root.getObjectByName('face-head')!.children[0] as THREE.Mesh).geometry.getAttribute('position');
    const mouths = (time: number) => {
      stage.poseAt(time);
      return ['ana', 'cam'].map((id) => Array.from(surface(id).array).join());
    };
    const still = mouths(0.5);
    const said = Array.from({ length: 30 }, (_, index) => mouths(1.2 + index * 0.1));
    expect(new Set(said.map(([ana]) => ana)).size).toBeGreaterThan(15);
    expect(said.every(([, cam]) => cam === still[1])).toBe(true);
    expect(mouths(5.5)).toEqual(still);
  });

  it('leaves out the head a camera is inside, and draws who stands opposite', () => {
    const from = (y: number, assetId = 'person.actor') => {
      const stage = stageOf(layout(add('ana', assetId, 0, 0), add('bo', 'person.man', 0, -3, { headingDeg: 180 }), camera(0, y, 0, { x: 0, y, z: -3 })));
      const { subjects } = stage.frameAt(0, SIZE);
      return [subjects.has('bo'), subjects.get('ana')?.covers ?? 0] as const;
    };
    for (const y of [1.6, 1.55, 1.5]) {
      const [opposite, own] = from(y);
      expect(opposite, `${y}`).toBe(true);
      // No more of themselves than a camera in anybody else's head sees.
      expect(own, `${y}`).toBeLessThanOrEqual(from(y, 'person.woman')[1] + 0.002);
    }
  });

  it('follows the timeline: a walker crosses the frame, and a rider goes with the car', () => {
    const stage = stageOf(layout(
      add('ana', 'person.woman', -3, 0, { label: 'Ana' }), add('car', 'vehicle.pickup', 0, -6), add('crate', 'prim.cube', 0, -6, { y: 1.2 }),
      { op: 'attach_entity', entityId: 'crate', parentId: 'car' },
      { op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: -3, z: 0, gait: 'walk' }, { time: 5, x: 3, z: 0, gait: 'walk' }] },
      { op: 'set_marks', shotId: 'sh1', entityId: 'car', marks: [{ time: 0, x: 3, z: -6, gait: 'walk' }, { time: 5, x: -3, z: -6, gait: 'walk' }] },
      camera(0, 1.6, 9, { x: 0, y: 1, z: 0 }),
    ));
    const across = (time: number, id: string) => {
      const { box } = stage.frameAt(time, SIZE).subjects.get(id)!;
      return (box.left + box.right) / 2;
    };
    expect(across(0, 'ana')).toBeLessThan(0.4);
    expect(across(5, 'ana')).toBeGreaterThan(0.6);
    expect(across(0, 'crate')).toBeGreaterThan(0.55);
    expect(across(5, 'crate')).toBeLessThan(0.45);
    // Asked again for the first moment, it is as it was: a frame keeps nothing of the one before.
    expect(across(0, 'ana')).toBeLessThan(0.4);
  });

  it('has the clip’s colours: a labelled subject its own, an unlabelled one grey, and the set in greys', () => {
    const doc = layout({ op: 'set_environment', sceneId: 'sc1', kit: 'env.field' }, add('ball', 'prim.cube', 0, 0, { label: 'Ball', color: '#cc2222' }), add('box', 'prim.cube', 3, 0), camera(1.5, 1, 6, { x: 1.5, y: 0.5, z: 0 }));
    const frame = stageOf(doc).frameAt(0, SIZE);
    const at = (id: string) => {
      const { left, right, top, bottom } = frame.subjects.get(id)!.box;
      const index = (Math.floor(((top + bottom) / 2) * SIZE.height) * SIZE.width + Math.floor(((left + right) / 2) * SIZE.width)) * 3;
      return [...frame.rgb.subarray(index, index + 3)] as [number, number, number];
    };
    expect(at('ball')[0]).toBeGreaterThan(at('ball')[1] * 2);
    expect(Math.max(...at('box')) - Math.min(...at('box'))).toBeLessThan(20);
    const bottom = [...frame.rgb.subarray(frame.rgb.length - 3)];
    expect(Math.max(...bottom) - Math.min(...bottom)).toBeLessThan(4);
  });

  it('draws a thing it cannot build as a box of the catalogue’s size, and leaves out what exports leave out', () => {
    const doc = layout(add('ana', 'person.woman', 0, 0), add('car', 'vehicle.sedan', 3, -2), camera(0, 1.6, 8, { x: 0, y: 1, z: 0 }));
    const failing: typeof buildAsset = (id, params) => {
      if (id === 'person.woman') throw new Error('no such model');
      return buildAsset(id, params);
    };
    const stage = stageOf(doc, failing);
    expect(stage.boxed).toEqual(['ana']);
    const { box } = stage.frameAt(0, SIZE).subjects.get('ana')!;
    const real = stageOf(doc).frameAt(0, SIZE).subjects.get('ana')!.box;
    expect(box.top).toBeCloseTo(real.top, 1);
    expect(box.bottom).toBeCloseTo(real.bottom, 1);
    doc.scenes[0]!.entities.find((entity) => entity.id === 'car')!.excludeFromExport = true;
    expect(stageOf(doc).frameAt(0, SIZE).subjects.has('car')).toBe(false);
  });

  it('draws what is made in a layout as itself: a built thing by its parts, a crowd, a shape with sides of its own', () => {
    const post = { shape: 'box', size: { x: 0.4, y: 4, z: 0.4 } };
    const doc = layout(
      { op: 'build_object', sceneId: 'sc1', entityId: 'gate', x: 0, z: 0, parts: [{ ...post, x: -2 }, { ...post, x: 2 }, { shape: 'box', size: { x: 4.4, y: 0.4, z: 0.4 }, y: 4 }] },
      add('ana', 'person.woman', 0, -3), { op: 'add_crowd', sceneId: 'sc1', entityId: 'fans', count: 60, x: 0, z: -30 }, add('wall', 'prim.wall', 0, -60, { size: { x: 90, y: 20, z: 1 } }),
      camera(0, 1.6, 9, { x: 0, y: 2, z: 0 }),
    );
    const stage = stageOf(doc);
    expect(stage.boxed).toEqual([]);
    const { subjects } = stage.frameAt(0, SIZE);
    // Through the gate, and not a box in front of her.
    expect(subjects.get('ana')!.hidden).toBe(0);
    expect(subjects.get('fans')!.covers).toBeGreaterThan(0.01);
    expect(subjects.get('wall')!.box).toMatchObject({ left: 0, right: 1 });
  });

  it('boxes a thing it cannot build at the size it was given, not its natural one', () => {
    const doc = layout(add('tower', 'person.man', 0, 0, { heightM: 40 }), add('slab', 'prim.cube', 60, 0, { size: { x: 30, y: 2, z: 5 } }), camera(20, 20, 90, { x: 20, y: 15, z: 0 }));
    const seen = (build?: typeof buildAsset) => stageOf(doc, build).frameAt(0, SIZE).subjects;
    const failing: typeof buildAsset = () => {
      throw new Error('no such model');
    };
    for (const id of ['tower', 'slab']) {
      const [boxed, real] = [seen(failing).get(id)!.box, seen().get(id)!.box];
      expect(boxed.top, id).toBeCloseTo(real.top, 1);
      expect(boxed.bottom, id).toBeCloseTo(real.bottom, 1);
    }
    const [boxed, real] = [seen(failing).get('slab')!.box, seen().get('slab')!.box];
    expect([boxed.left, boxed.right]).toEqual([expect.closeTo(real.left, 1), expect.closeTo(real.right, 1)]);
  });

  it('sees to the edge of a stage kilometres across, as the studio does, and no farther where nothing is large', () => {
    const far = add('tower', 'prim.cube', 0, -1800, { size: { x: 60, y: 300, z: 60 } });
    const stage = stageOf(layout({ op: 'set_environment', sceneId: 'sc1', kit: 'env.openGround', widthM: 4000, depthM: 4000 }, far, camera(0, 1.7, 6, { x: 0, y: 60, z: -1800 })));
    expect(stage.frameAt(0, SIZE).subjects.get('tower')!.covers).toBeGreaterThan(0.001);
    expect(stage.camera.far).toBeGreaterThan(2000);
    const small = stageOf(layout(add('ana', 'person.woman', 0, 0), camera(0, 1.6, 6, { x: 0, y: 1, z: 0 })));
    small.poseAt(0);
    expect([small.camera.near, small.camera.far]).toEqual([0.05, 500]);
  });

  it('sees that a man stands in the bush of the open field, which no report of the document can', () => {
    const doc = layout({ op: 'set_environment', sceneId: 'sc1', kit: 'env.field' }, add('soldier', 'person.man', 2, 2, { label: 'Soldier' }), camera(2, 1, 9, { x: 2, y: 0.9, z: 2 }));
    const { hidden, hiddenBy } = stageOf(doc).frameAt(0, SIZE).subjects.get('soldier')!;
    expect(hidden).toBeGreaterThan(0.25);
    expect(hiddenBy[0]!.id).toBe('sc1-kit');
  });
});
