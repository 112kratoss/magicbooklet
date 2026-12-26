// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { isBeside, isInside, isOn, nearestInFrame, partInFrame } from '@/lib/layout-handoff-frame';
import { LAYOUT_BUILT_ASSET_ID, layoutEntityBox } from '@/lib/layout-entity-size';
import { projectorOf } from '@/lib/layout-shot-report';
import { ASSET_CATALOG } from '@/vendor/blockout/engine/assets';
import type { Entity } from '@/vendor/blockout/engine/types';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

const entity = (assetId: string, scale = 1): Entity => ({ id: 'it', assetId, name: 'it', transform: { position: { x: 0, y: 0, z: 0 }, rotationY: 0, scale } }) as Entity;
const AT_REST = { position: { x: 0, y: 0, z: 0 }, heading: 0 };
/** On +Z, looking along -Z, with a picture as wide as it is far off. */
const lens = (z: number, y = 1, tilt = 0) => projectorOf({ position: { x: 0, y, z }, pan: 0, tilt, roll: 0, vfov: 2 * Math.atan(0.5) }, 1);

describe('the sizes a picture is told by', () => {
  it('are those the models are drawn at', () => {
    const drawn = ASSET_CATALOG.filter(({ id, category }) => category !== 'environment' && category !== 'people' && id !== LAYOUT_BUILT_ASSET_ID);
    const off = drawn.flatMap(({ id }) => {
      const { group } = buildAsset(id);
      group.updateMatrixWorld(true);
      const size = new THREE.Box3().setFromObject(group, true).getSize(new THREE.Vector3());
      const { min, max } = layoutEntityBox(entity(id));
      const [across, along] = [(max.x - min.x) / 2, (max.z - min.z) / 2];
      return Math.abs(size.x / 2 - across) > 0.02 || Math.abs(size.z / 2 - along) > 0.02 ? [`${id}: ${(size.x / 2).toFixed(2)}, ${(size.z / 2).toFixed(2)}`] : [];
    });
    expect(off).toEqual([]);
  });

  it('are of the part that is in the picture, by the larger of its height and its width', () => {
    // A metre each way, its near side 9.5 m off.
    const cube = partInFrame(lens(10), entity('prim.cube'), AT_REST)!;
    expect(cube.share).toBeCloseTo(1 / 9.5, 5);
    expect(cube.ahead).toBeCloseTo(9.5, 5);
    // Cut by both edges it is as large as the picture, and no larger; beside it or behind it, nothing.
    expect(partInFrame(lens(4), entity('vehicle.bus'), { ...AT_REST, heading: Math.PI / 2 })!.share).toBeCloseTo(1, 5);
    expect(partInFrame(lens(10), entity('prim.cube'), { ...AT_REST, position: { x: 20, y: 0, z: 0 } })).toBeNull();
    expect(partInFrame(lens(-3), entity('prim.cube'), AT_REST)).toBeNull();
    // Whether it covers the picture's middle.
    expect(partInFrame(lens(10, 0.5), entity('prim.cube'), AT_REST)!.middle).toBe(true);
    expect(partInFrame(lens(10, 3), entity('prim.cube'), AT_REST)!.middle).toBe(false);
  });

  it('find the nearest thing in the picture, the floor at its foot among them', () => {
    const near = (z: number, ...ids: string[]) => nearestInFrame(lens(z), { x: 0, y: 1, z }, ids.map((id) => ({ entity: entity(id), state: AT_REST })), 0);
    // A metre up, with half a metre up and down for each metre ahead, the floor comes in 2 m off.
    expect(near(10)).toBeCloseTo(2, 5);
    expect(near(2, 'prim.cube')).toBeCloseTo(1.5, 5);
    // Straight up there is no floor.
    expect(nearestInFrame(lens(10, 1, Math.PI / 2), { x: 0, y: 1, z: 10 }, [], 0)).toBe(Infinity);
  });

  it('know the inside of a car from its bonnet, its roof and its side', () => {
    const [car, place] = [entity('vehicle.sedan'), (x: number, y: number, z: number) => ({ x, y, z })];
    expect(isInside(car, AT_REST, place(0.3, 1.2, 0.5))).toBe(true);
    for (const outside of [place(0, 1.2, -1.8), place(0, 1.7, 0), place(1.2, 1.2, 0), place(0, 0.1, 0)]) expect(isInside(car, AT_REST, outside)).toBe(false);
    for (const on of [place(0, 1.2, -1.8), place(0, 1.7, 0), place(1.2, 1.2, 0)]) expect(isOn(car, AT_REST, on)).toBe(true);
    expect(isOn(car, AT_REST, place(0, 1.2, -5))).toBe(false);
    // Turned a quarter it lies along x, and nobody is inside a motorcycle.
    expect(isInside(car, { ...AT_REST, heading: Math.PI / 2 }, place(-1.2, 1.2, 0))).toBe(true);
    expect(isInside(entity('vehicle.motorcycle'), AT_REST, place(0, 0.8, 0))).toBe(false);
    expect([isBeside(car, AT_REST, place(3, 1, 2)), isBeside(car, AT_REST, place(3, 1, 3))]).toEqual([true, false]);
  });
});
