// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { LAYOUT_ASSET_EXTENTS } from '@/lib/layout-asset-extents';
import { LAYOUT_ASSET_SOLIDS, LAYOUT_ROUND_ASSETS } from '@/lib/layout-asset-solids';
import { partSolid, solidsBox } from '@/lib/layout-entity-size';
import { solidTest } from '@/lib/layout-size-report';
import { NET_NAME } from '@/lib/layout-strip-models';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

/** How far a drawn corner may be outside, metres: a round thing is drawn with corners. */
const SLACK_M = 0.04;

/** Every corner a model is drawn with, on the model's own axes. */
function drawnCorners(assetId: string): THREE.Vector3[][] {
  const { group } = buildAsset(assetId);
  group.updateMatrixWorld(true);
  const meshes: THREE.Vector3[][] = [];
  group.traverse((node) => {
    // Whoever and whatever is in a net has it give way.
    if (!(node instanceof THREE.Mesh) || node.name === NET_NAME) return;
    const at = node.geometry.getAttribute('position') as THREE.BufferAttribute;
    meshes.push(Array.from({ length: at.count }, (_, index) => new THREE.Vector3().fromBufferAttribute(at, index).applyMatrix4(node.matrixWorld)));
  });
  return meshes;
}

describe('the stand-ins that are mostly air', () => {
  it.each(Object.keys(LAYOUT_ASSET_SOLIDS))('%s is drawn in its solids, and each of them is drawn', (assetId) => {
    const solids = LAYOUT_ASSET_SOLIDS[assetId]!.map((part) => partSolid(part));
    const wider = solids.map((solid) => solidTest({ ...solid, size: { x: solid.size.x + 2 * SLACK_M, y: solid.size.y + 2 * SLACK_M, z: solid.size.z + 2 * SLACK_M } }));
    const corners = drawnCorners(assetId).flat();
    expect(corners.filter((corner) => !wider.some((holds) => holds(corner))).map(({ x, y, z }) => [x, y, z].map((value) => value.toFixed(2)).join(' '))).toEqual([]);

    // None of them reaches to where nothing is drawn.
    const [x0, x1, y0, y1, z0, z1] = LAYOUT_ASSET_EXTENTS[assetId]!;
    const { min, max } = solidsBox(solids);
    for (const [low, high, least, most] of [[min.x, max.x, x0, x1], [min.y, max.y, y0, y1], [min.z, max.z, z0, z1]] as const) {
      expect(low).toBeGreaterThan(least - 0.45);
      expect(high).toBeLessThan(most + 0.45);
    }
    for (const holds of wider) expect(corners.some((corner) => holds(corner))).toBe(true);
  });

  it.each([...LAYOUT_ROUND_ASSETS])('%s is round', (assetId) => {
    expect(LAYOUT_ASSET_SOLIDS[assetId]).toBeUndefined();
    const [x0, x1, , , z0, z1] = LAYOUT_ASSET_EXTENTS[assetId]!;
    const out = drawnCorners(assetId).flat().map(({ x, z }) => Math.hypot((2 * x - x0 - x1) / (x1 - x0), (2 * z - z0 - z1) / (z1 - z0)));
    expect(Math.max(...out)).toBeLessThan(1.1);
  });
});
