// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { CLICK_SLOP_PX, isClick, makeUnpickable } from '@/lib/layout-view-picking';

// Upstream issue 8: the vendored viewport casts a ray with no camera straight down through entity
// roots to find what a dropped object rests on, and three.js throws when such a ray meets a sprite,
// so nothing could be placed once any entity had a label. Three's own Raycaster and Sprite are used
// here, with no WebGL: the throw is in three's maths, not in drawing.
describe('rays and label sprites in the layout view', () => {
  const labelledRoot = () => {
    const root = new THREE.Group();
    const floor = new THREE.Mesh(new THREE.BoxGeometry(4, 0.2, 4), new THREE.MeshBasicMaterial());
    const label = new THREE.Sprite(new THREE.SpriteMaterial());
    label.position.y = 2;
    root.add(floor, label);
    root.updateMatrixWorld(true);
    return { root, floor, label };
  };
  const rayDown = () => new THREE.Raycaster(new THREE.Vector3(0, 50, 0), new THREE.Vector3(0, -1, 0));

  it('reproduces the fault: a ray with no camera throws on a label sprite', () => {
    const { root } = labelledRoot();
    expect(() => rayDown().intersectObjects([root], true)).toThrow();
  });

  it('takes a label out of ray tests, so the same ray finds the surface under it', () => {
    const { root, floor } = labelledRoot();
    expect(makeUnpickable(root)).toBe(root);
    const hits = rayDown().intersectObjects([root], true);
    // The ray enters the floor's top and leaves by its bottom: both hits are the floor, top first.
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((hit) => hit.object === floor)).toBe(true);
    expect(hits[0].point.y).toBeCloseTo(0.1, 6);
  });

  it('leaves everything that is not a sprite pickable', () => {
    const { root, floor } = labelledRoot();
    makeUnpickable(root);
    expect(floor.raycast).toBe(THREE.Mesh.prototype.raycast);
  });

  it('reaches a sprite nested inside what it is given, as a floor mark holds its number', () => {
    const mark = new THREE.Group();
    const inner = new THREE.Group();
    const number = new THREE.Sprite(new THREE.SpriteMaterial());
    inner.add(number);
    mark.add(inner);
    mark.updateMatrixWorld(true);
    makeUnpickable(mark);
    expect(() => rayDown().intersectObjects([mark], true)).not.toThrow();
  });
});

describe('a click and a drag of the layout view', () => {
  it('is a click while the press stays within the slop, in any direction', () => {
    const down = { x: 100, y: 100 };
    expect(isClick(down, down)).toBe(true);
    expect(isClick(down, { x: 100 + CLICK_SLOP_PX, y: 100 })).toBe(true);
    expect(isClick(down, { x: 100, y: 100 - CLICK_SLOP_PX })).toBe(true);
    expect(isClick(down, { x: 103, y: 102 })).toBe(true);
  });

  it('is a drag once the press has travelled further: an orbit selects nothing', () => {
    const down = { x: 100, y: 100 };
    expect(isClick(down, { x: 100 + CLICK_SLOP_PX + 1, y: 100 })).toBe(false);
    expect(isClick(down, { x: 103, y: 103 })).toBe(false);
    expect(isClick(down, { x: 220, y: 130 })).toBe(false);
  });
});
