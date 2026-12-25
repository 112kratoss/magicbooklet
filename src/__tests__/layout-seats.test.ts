// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { layoutEntityBox } from '@/lib/layout-entity-size';
import { isSatOn, isSeat, LAYOUT_SEATED_ASSETS, layoutSeats } from '@/lib/layout-seats';
import type { Entity } from '@/vendor/blockout/engine/types';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

const at = (scale = 1) => ({ position: { x: 0, y: 0, z: 0 }, rotationY: 0, scale });

describe('where someone sits', () => {
  it.each(LAYOUT_SEATED_ASSETS)('is on what is drawn of %s, or inside it', (assetId) => {
    const { group } = buildAsset(assetId);
    group.updateMatrixWorld(true);
    const { min, max } = layoutEntityBox({ assetId, transform: at() });
    const seats = layoutSeats({ assetId, transform: at() });
    expect(new Set(seats.map((seat) => seat.name)).size).toBe(seats.length);
    for (const { name, x, y, z, inside } of seats) {
      if (inside) {
        // Room for a head under the roof, and for a body between the sides.
        expect(y - min.y, name).toBeGreaterThan(0.4);
        expect(max.y - y, name).toBeGreaterThan(0.95);
        expect(Math.abs(x) + 0.25, name).toBeLessThan(max.x);
        expect(z - 0.3, name).toBeGreaterThan(min.z);
        expect(z + 0.3, name).toBeLessThan(max.z);
        continue;
      }
      // Straight down from over it, the first thing met is the seat.
      const [hit] = new THREE.Raycaster(new THREE.Vector3(x, 50, z), new THREE.Vector3(0, -1, 0)).intersectObject(group, true);
      expect(hit, name).toBeDefined();
      expect(Math.abs(hit!.point.y - y), `${name}: drawn at ${hit!.point.y.toFixed(3)}`).toBeLessThan(0.05);
    }
  });

  it('grows with the thing, and is nowhere on what nobody sits on', () => {
    const [small] = layoutSeats({ assetId: 'animal.ridingHorse', transform: at() });
    const [large] = layoutSeats({ assetId: 'animal.ridingHorse', transform: at(3) });
    expect(large!.y).toBeCloseTo(small!.y * 3);
    expect(layoutSeats({ assetId: 'prop.cup', transform: at() })).toEqual([]);
  });
});

describe('what counts as a seat', () => {
  /** Of these sides, with its middle over `place` and its foot at that height. */
  const box = (x: number, y: number, z: number, place = { x: 0, y: 0, z: 0 }) => ({ shape: 'box' as const, size: { x, y, z }, position: { ...place, y: place.y + y / 2 } });
  const thing = (assetId: string, scale = 1, more: Partial<Entity> = {}) => ({ id: 'it', assetId, transform: at(scale), ...more }) as Entity;
  const built = (...parts: ReturnType<typeof box>[]) => thing('prim.object', 1, { parts });
  const stands = { position: { x: 0, y: 0, z: 0 }, heading: 0 };
  const on = (it: Entity, x = 0, z = 0, y = 0, size = 1) => isSatOn(it, stands, { x, y, z }, size);

  it('is the furniture and what has a seat, never a crate or what was built', () => {
    expect(['furniture.chair', 'furniture.bed', 'prop.bench'].map((assetId) => isSeat({ assetId }))).toEqual([true, true, true]);
    expect(['prop.crate', 'prim.object', 'prim.cube', 'crowd.people', 'vehicle.sedan'].map((assetId) => isSeat({ assetId }))).toEqual([false, false, false, false, false]);
  });

  it('is what was built only as high as a seat, and near an edge of it', () => {
    expect(on(built(box(2, 0.45, 0.5)))).toBe(true);
    const throne = built(box(1, 0.5, 1), box(1, 1.6, 0.15, { x: 0, y: 0, z: 0.45 }));
    expect(on(throne)).toBe(true);
    // The lower of two bunks, whose upper is over their head.
    expect(on(built(box(1, 0.5, 2), box(1, 0.1, 2, { x: 0, y: 1.5, z: 0 })))).toBe(true);
    // A stage, whatever its height; a step; a wall; and beside a bench.
    expect(on(built(box(10, 0.5, 8)))).toBe(false);
    expect(on(built(box(10, 1.2, 8)))).toBe(false);
    expect(on(built(box(2, 0.18, 0.3)))).toBe(false);
    expect(on(built(box(4, 3, 0.3)))).toBe(false);
    expect(on(built(box(2, 0.45, 0.5)), 0, 0.6)).toBe(false);
    // On the edge of that stage they are, with their legs over it.
    expect(on(built(box(10, 0.5, 8)), 0, -3.8)).toBe(true);
  });

  it('goes by the size of whoever sits', () => {
    const bench = built(box(20, 4.5, 5));
    expect(on(bench)).toBe(false);
    expect(on(bench, 0, 0, 0, 10)).toBe(true);
  });

  it('is of the Library what is sat on, near where it is', () => {
    expect(on(thing('furniture.chair'))).toBe(true);
    expect(on(thing('furniture.couch'), 0.65)).toBe(true);
    expect(on(thing('furniture.bathtub'))).toBe(true);
    expect(on(thing('furniture.chair'), 1)).toBe(false);
    expect(on(thing('furniture.desk'))).toBe(false);
    expect(on(thing('prop.crate'))).toBe(false);
  });
});
