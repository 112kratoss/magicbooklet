// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { LAYOUT_ASSET_EXTENTS } from '@/lib/layout-asset-extents';
import { LAYOUT_SHAPES, isSizedThing, layoutEntityBox, layoutEntityReach, layoutEntitySolids, sizeParams, solidsBox, type LayoutPart, type LayoutSolidShape } from '@/lib/layout-entity-size';
import { ASSET_CATALOG } from '@/vendor/blockout/engine/assets';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

// The server draws nothing and must not load three.js, so it reads a table of how large each
// stand-in is, and this holds the table to what is drawn.
const at = (scale = 1) => ({ position: { x: 5, y: 0, z: 5 }, rotationY: 1, scale });
const DRAWN = ASSET_CATALOG.filter((asset) => asset.category !== 'environment' && asset.id !== 'prim.object' && asset.id !== 'crowd.people').map((asset) => asset.id);

describe('how large a thing in a layout is', () => {
  it.each(DRAWN)('has %s as it is drawn', (assetId) => {
    const { group } = buildAsset(assetId);
    group.updateMatrixWorld(true);
    const { min, max } = new THREE.Box3().setFromObject(group, true);
    const drawn = [min.x, max.x, min.y, max.y, min.z, max.z];
    const told = LAYOUT_ASSET_EXTENTS[assetId]!;
    drawn.forEach((value, index) => expect(told[index], `${assetId} ${index}`).toBeCloseTo(value, 1.9));
    const box = layoutEntityBox({ assetId, transform: at() });
    expect(box.max.y).toBeCloseTo(max.y, 1.5);
    expect(box.min.z).toBeCloseTo(min.z, 1.5);
  });

  it.each(Object.keys(LAYOUT_SHAPES))('draws %s at the size it was given', (assetId) => {
    const size = { x: 7, y: 11, z: 3 };
    const entity = { assetId, params: sizeParams(size), transform: at() };
    const { group, height } = buildAsset(assetId, entity.params);
    group.updateMatrixWorld(true);
    const drawn = new THREE.Box3().setFromObject(group, true);
    const told = layoutEntityBox(entity);
    for (const axis of ['x', 'y', 'z'] as const) {
      expect(drawn.max[axis] - drawn.min[axis], axis).toBeCloseTo(size[axis], 1);
      expect(drawn.min[axis], axis).toBeCloseTo(told.min[axis], 1);
      expect(drawn.max[axis], axis).toBeCloseTo(told.max[axis], 1);
    }
    expect(height).toBe(11);
    // Its outside faces out: a face turned in is not drawn at all.
    const point = new THREE.Vector3();
    const normal = new THREE.Vector3();
    group.traverse((object) => {
      const { geometry } = object as THREE.Mesh;
      if (!geometry || assetId === 'prim.ring') return;
      const [position, normals] = [geometry.getAttribute('position'), geometry.getAttribute('normal')];
      for (let i = 0; i < position.count; i++) {
        point.fromBufferAttribute(position, i);
        normal.fromBufferAttribute(normals, i);
        expect(point.dot(normal)).toBeGreaterThan(-1e-6);
      }
    });
  });

  it('knows every stand-in and nothing else', () => {
    expect(Object.keys(LAYOUT_ASSET_EXTENTS).sort()).toEqual([...DRAWN].sort());
  });

  it('gives a shape the size it was given, times its scale', () => {
    const wall = { assetId: 'prim.wall', params: { sizeX: 40, sizeY: 12, sizeZ: 1 }, transform: at(2) };
    expect(layoutEntityBox(wall)).toEqual({ min: { x: -40, y: 0, z: -1 }, max: { x: 40, y: 24, z: 1 } });
    expect(layoutEntityReach(wall)).toBe(40);
    expect(layoutEntitySolids(wall)).toMatchObject([{ shape: 'box', size: { x: 80, y: 24, z: 2 } }]);
  });

  it('gives a built thing its parts, and the box round them all', () => {
    const parts: LayoutPart[] = [
      { shape: 'sphere', position: { x: 0, y: 15, z: 0 }, size: { x: 30, y: 30, z: 30 }, color: '#ffffff' },
      { shape: 'cylinder', position: { x: 0, y: 15, z: -15 }, size: { x: 12, y: 2, z: 12 }, turn: { x: Math.PI / 2, y: 0, z: 0 } },
    ];
    const eye = { assetId: 'prim.object', parts, transform: at() };
    expect(layoutEntitySolids(eye)[0]).toMatchObject({ shape: 'sphere', color: '#ffffff' });
    const { min, max } = layoutEntityBox(eye);
    expect(min.z).toBeCloseTo(-16, 6);
    expect(max).toEqual({ x: 15, y: 30, z: 15 });
  });

  it.each(['box', 'sphere', 'cylinder', 'cone', 'wedge', 'ring', 'capsule'] as LayoutSolidShape[])('holds a turned %s inside its box', (shape) => {
    const size = { x: 3, y: 5, z: 1 };
    const turn = { x: 0.7, y: -1.1, z: 0.4 };
    const { min, max } = solidsBox([{ shape, centre: { x: 0, y: 0, z: 0 }, size, turn }]);
    // Three.js turns the corners the same way, so the order of the turns is the one it is drawn by.
    const corners = new THREE.Box3().setFromPoints(
      [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => new THREE.Vector3((x * size.x) / 2, (y * size.y) / 2, (z * size.z) / 2).applyEuler(new THREE.Euler(turn.x, turn.y, turn.z, 'YXZ'))))),
    );
    if (shape === 'box') for (const axis of ['x', 'y', 'z'] as const) expect(max[axis]).toBeCloseTo(corners.max[axis], 9);
    for (const axis of ['x', 'y', 'z'] as const) {
      expect(max[axis]).toBeLessThanOrEqual(corners.max[axis] + 1e-9);
      expect(min[axis]).toBeCloseTo(-max[axis], 9);
    }
  });

  it('calls a thing sized only where no layout could hold one before', () => {
    expect(isSizedThing({ assetId: 'person.man', transform: at(4) })).toBe(false);
    expect(isSizedThing({ assetId: 'person.man', transform: at(0.25) })).toBe(false);
    expect(isSizedThing({ assetId: 'person.man', transform: at(56) })).toBe(true);
    expect(isSizedThing({ assetId: 'prim.cube', transform: at() })).toBe(false);
    for (const [assetId, { natural }] of Object.entries(LAYOUT_SHAPES)) {
      expect(isSizedThing({ assetId, params: { sizeX: natural.x, sizeY: natural.y, sizeZ: natural.z }, transform: at() })).toBe(true);
    }
  });
});
