// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { LAYOUT_KIT_IDS } from '@/lib/layout-doc-limits';
import { LAYOUT_SET_FLOORS, type LayoutSetFloor } from '@/lib/layout-set-floors';
import { isLayoutStage } from '@/lib/layout-stages';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

// How large a set is and where its road runs is known only to the code that draws it. The server
// draws nothing and must not load three.js, so it reads a table, and this holds the table to the
// drawn sets: a set that changes shape, or a new one, fails here.

/** The one colour the builders give a road, and nothing else (checked below). */
const ASPHALT = 0x53545c;
const rounded = (value: number): number => Math.round(value * 1000) / 1000 || 0;

interface Flat {
  x: [number, number];
  z: [number, number];
  top: number;
  area: number;
  color: unknown;
}

/** The flat pieces of a built set, as they lie in the layout's own axes. */
function flatPieces(assetId: string): Flat[] {
  const { group } = buildAsset(assetId);
  group.updateMatrixWorld(true);
  const found: Flat[] = [];
  group.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    const { min, max } = new THREE.Box3().setFromObject(node, true);
    if (max.y - min.y > 0.06) return;
    found.push({
      x: [rounded(min.x), rounded(max.x)],
      z: [rounded(min.z), rounded(max.z)],
      top: max.y,
      area: (max.x - min.x) * (max.z - min.z),
      color: node.userData.origColor,
    });
  });
  return found;
}

/** The floor is the largest flat piece at the ground, and the road the asphalt laid on it. */
function measured(assetId: string): LayoutSetFloor | null {
  const pieces = flatPieces(assetId);
  const [floor] = pieces.filter((piece) => Math.abs(piece.top) <= 0.1).sort((a, b) => b.area - a.area);
  if (!floor) return null;
  const roads = pieces.filter((piece) => piece.color === ASPHALT);
  expect(roads.length, `${assetId}: one road at most`).toBeLessThanOrEqual(1);
  const [road] = roads;
  if (!road) return { x: floor.x, z: floor.z };
  const alongZ = road.z[1] - road.z[0] > road.x[1] - road.x[0];
  const [across, along, floorAlong] = alongZ ? [road.x, road.z, floor.z] : [road.z, road.x, floor.x];
  // A road that stopped short of the floor's edge would need its ends told too.
  expect(along, `${assetId}: the road runs the whole floor`).toEqual(floorAlong);
  return { x: floor.x, z: floor.z, road: { along: alongZ ? 'z' : 'x', centre: rounded((across[0] + across[1]) / 2), width: rounded(across[1] - across[0]) } };
}

describe('the floor of every set', () => {
  it('is the one the studio draws, and so is its road', () => {
    // A stage is as large as its layout says (layout-stages.test.ts).
    const fixed = [...LAYOUT_KIT_IDS].filter((id) => !isLayoutStage(id));
    expect(new Set(Object.keys(LAYOUT_SET_FLOORS))).toEqual(new Set(fixed));
    for (const id of fixed) expect(LAYOUT_SET_FLOORS[id], id).toEqual(measured(id));
  });

  it('is none for the sky alone, whose ground is far below', () => {
    expect(Object.keys(LAYOUT_SET_FLOORS).filter((id) => LAYOUT_SET_FLOORS[id] === null)).toEqual(['env.sky']);
  });

  it('has a road in the three streets, down the middle', () => {
    expect(LAYOUT_SET_FLOORS['env.cityStreet']).toEqual({ x: [-15, 15], z: [-15, 15], road: { along: 'z', centre: 0, width: 8 } });
    expect(LAYOUT_SET_FLOORS['env.downtown']).toEqual({ x: [-18, 18], z: [-18, 18], road: { along: 'z', centre: 0, width: 9 } });
    expect(Object.keys(LAYOUT_SET_FLOORS).filter((id) => LAYOUT_SET_FLOORS[id]?.road)).toEqual(['env.cityStreet', 'env.residentialStreet', 'env.downtown']);
  });
});
