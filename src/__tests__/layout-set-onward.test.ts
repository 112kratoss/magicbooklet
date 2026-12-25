// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { applyLayoutOps } from '@/lib/layout-ops';
import { LAYOUT_ONWARD_SETS } from '@/lib/layout-set-onward';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

// A street that goes on is one that was chosen since it does. One that was saved before is drawn as it was.

/** Everything that is drawn of a set, by what it is made of and where it stands. */
function drawn(assetId: string, params?: Record<string, number>): string[] {
  const { group } = buildAsset(assetId, params);
  group.updateMatrixWorld(true);
  const all: string[] = [];
  group.traverse((one) => {
    if (!(one instanceof THREE.Mesh)) return;
    const { color, opacity } = one.material as THREE.MeshLambertMaterial;
    const box = new THREE.Box3().setFromObject(one, true);
    all.push(JSON.stringify([one.geometry.type, one.geometry.getAttribute('position').count, color.getHex(), opacity, one.castShadow, ...box.min.toArray(), ...box.max.toArray()]));
  });
  return all;
}
const reach = (assetId: string, params?: Record<string, number>): THREE.Box3 => new THREE.Box3().setFromObject(buildAsset(assetId, params).group, true);

const chosen = (kit: string): LayoutDoc => {
  const result = applyLayoutOps(createLayoutDoc(), [{ op: 'set_environment', sceneId: 'sc1', kit }]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const setOf = (doc: LayoutDoc) => doc.scenes[0]!.entities[0]!;

describe.each(Object.entries(LAYOUT_ONWARD_SETS))('%s', (id, { goesOnM }) => {
  it('goes on to where it is closed, and is the same as ever up to there', () => {
    const [before, now] = [drawn(id), drawn(id, { goesOnM })];
    expect(now.slice(0, before.length)).toEqual(before);
    // Everything of one colour is one mesh, and none of it throws a shadow.
    expect(now.length - before.length).toBeGreaterThan(0);
    expect(now.length - before.length).toBeLessThan(16);
    expect(now.slice(before.length).every((mesh) => (JSON.parse(mesh) as unknown[])[4] === false)).toBe(true);
    const { min, max } = reach(id, { goesOnM });
    expect(min.z).toBeLessThanOrEqual(-goesOnM + 0.5);
    expect(max.z).toBeGreaterThanOrEqual(goesOnM - 0.5);
  });

  it('ends where it did in a layout that was saved before', () => {
    const { min, max } = reach(id);
    expect(Math.max(-min.z, max.z)).toBeLessThan(25);
  });

  it('is closed at both ends for whoever looks down it', () => {
    const { group } = buildAsset(id, { goesOnM });
    group.updateMatrixWorld(true);
    for (const way of [-1, 1]) {
      const [hit] = new THREE.Raycaster(new THREE.Vector3(0, 1.6, 0), new THREE.Vector3(0, 0, way), 0, 400).intersectObject(group, true);
      expect(hit?.distance, `${way}`).toBeGreaterThan(goesOnM * 0.8);
    }
  });
});

describe('how far a set goes on', () => {
  it('is stored when the set is chosen, for those that do', () => {
    for (const [id, { goesOnM }] of Object.entries(LAYOUT_ONWARD_SETS)) expect(setOf(chosen(id)).params, id).toEqual({ goesOnM });
    expect(setOf(chosen('env.park')).params).toBeUndefined();
  });

  it('is a length and nothing else', () => {
    const problems = (kit: string, params: Record<string, unknown>) => {
      const doc = chosen(kit);
      setOf(doc).params = params as Record<string, number>;
      return validateLayoutDoc(doc).map(({ path }) => path);
    };
    expect(problems('env.alley', { goesOnM: 150 })).toEqual([]);
    for (const params of [{ goesOnM: 5 }, { goesOnM: 4000 }, { goesOnM: '150' }, {}, { goesOnM: 150, wide: 3 }]) expect(problems('env.alley', params), JSON.stringify(params)).not.toEqual([]);
    expect(problems('env.park', { goesOnM: 150 })).not.toEqual([]);
  });
});
