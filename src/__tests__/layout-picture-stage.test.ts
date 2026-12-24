// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { applyLayoutOps } from '@/lib/layout-ops';
import { PictureStage } from '@/lib/layout-picture-stage';
import { ASSET_CATALOG } from '@/vendor/blockout/engine/assets';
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

  it('sees that a man stands in the bush of the open field, which no report of the document can', () => {
    const doc = layout({ op: 'set_environment', sceneId: 'sc1', kit: 'env.field' }, add('soldier', 'person.man', 2, 2, { label: 'Soldier' }), camera(2, 1, 9, { x: 2, y: 0.9, z: 2 }));
    const { hidden, hiddenBy } = stageOf(doc).frameAt(0, SIZE).subjects.get('soldier')!;
    expect(hidden).toBeGreaterThan(0.25);
    expect(hiddenBy[0]!.id).toBe('sc1-kit');
  });
});
