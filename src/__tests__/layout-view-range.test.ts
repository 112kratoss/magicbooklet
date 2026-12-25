// @vitest-environment node
import { describe, expect, it } from 'vitest';

import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { gridDrop, hasStage, isLargeScene, shadowReach, viewRange, type PlacedAt } from '@/lib/layout-view-range';
import type { Entity } from '@/vendor/blockout/engine/types';

import saved from './fixtures/layout-before-sizes.json';

const thing = (assetId: string, x: number, z: number, more: Partial<Entity['transform']> & { params?: Entity['params'] } = {}): Entity => {
  const { params, ...transform } = more;
  return { id: `${assetId}${x}${z}`, assetId, name: assetId, transform: { position: { x, y: 0, z }, rotationY: 0, scale: 1, ...transform }, ...(params ? { params } : {}) };
};
const placed: PlacedAt = (entity) => ({ position: entity.transform.position, heading: entity.transform.rotationY });
const range = (entities: Entity[], camera = { x: 0, y: 1.6, z: 0 }) => viewRange({ entities }, camera, 0.05, placed);
const TITAN = thing('person.man', 0, -600, { scale: 56 });

describe('how far the view draws', () => {
  it('is what it always was for a layout from before things had sizes', () => {
    for (const scene of (saved as unknown as LayoutDoc).scenes) {
      expect(isLargeScene(scene)).toBe(false);
      expect(viewRange(scene, { x: 0, y: 1.6, z: 4 }, 0.05, placed)).toEqual({ near: 0.05, far: 500 });
      expect(shadowReach(scene)).toEqual({ half: 25, sun: 30, far: 100 });
    }
  });

  it('draws the working grid where it was, and in a larger scene deep enough not to show through a thin slab', () => {
    for (const scene of (saved as unknown as LayoutDoc).scenes) expect([gridDrop(scene, 45), hasStage(scene)]).toEqual([0, false]);
    // Half a pixel off a line, 45 m up: about 20 cm of depth, on a slab 10 cm thick.
    expect(gridDrop({ entities: [TITAN] }, 45)).toBeGreaterThan(0.2);
    expect(gridDrop({ entities: [TITAN] }, 1.6)).toBeLessThan(0.02);
  });

  it('reaches past the farthest thing', () => {
    expect(range([TITAN]).far).toBeGreaterThan(610);
    expect(range([thing('person.man', 0, -1800)]).far).toBeGreaterThan(1800);
  });

  it('begins as far out as the closest thing lets it, and never inside it', () => {
    // A metre and a half over bare ground, with nothing near: the ground is what is closest.
    expect(range([TITAN]).near).toBeCloseTo(1.6 * 0.45, 5);
    // A face a metre from the lens, and an arm that may be thrown out towards it.
    const near = range([TITAN, thing('person.woman', 0, -1.2)]).near;
    expect(near).toBeGreaterThan(0.2);
    expect(near).toBeLessThan(1);
    // Up against something: the ordinary near plane.
    expect(range([TITAN, thing('person.woman', 0, -0.17)]).near).toBe(0.05);
    // High up over everything, no farther out than a metre.
    expect(range([TITAN], { x: 0, y: 400, z: 0 }).near).toBe(1);
  });

  it('follows a thing to where it is, not where it was placed', () => {
    const away: PlacedAt = (entity) => ({ position: { ...entity.transform.position, z: -2500 }, heading: 0 });
    expect(viewRange({ entities: [TITAN] }, { x: 0, y: 1.6, z: 0 }, 0.05, away).far).toBeGreaterThan(2500);
  });
});

describe('how wide the shadows reach', () => {
  it('takes in a giant near the middle, is not stretched by a ground, and has an end', () => {
    expect(shadowReach({ entities: [thing('person.man', 0, 0, { scale: 56 })] }).half).toBeGreaterThan(100);
    expect(shadowReach({ entities: [thing('prim.cube', 0, 0, { params: { sizeX: 2000, sizeY: 0.1, sizeZ: 2000 } })] }).half).toBe(25);
    expect(shadowReach({ entities: [TITAN, thing('prim.cube', 1500, 0, { params: { sizeX: 50, sizeY: 50, sizeZ: 50 } })] }).half).toBe(400);
  });
});
