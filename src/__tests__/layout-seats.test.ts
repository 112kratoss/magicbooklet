// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { layoutEntityBox } from '@/lib/layout-entity-size';
import { LAYOUT_SEATED_ASSETS, layoutSeats } from '@/lib/layout-seats';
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
