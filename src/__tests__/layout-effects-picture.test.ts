// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { PictureEffects, pictureEffectWords, planEffectWords } from '@/lib/layout-effects-picture';
import { applyLayoutOps } from '@/lib/layout-ops';
import { SCENE_EFFECTS_NAME } from '@/lib/layout-view-looks';

const EYE = new THREE.Vector3(0, 1.6, 8);

function build(...ops: unknown[]): LayoutDoc {
  const applied = applyLayoutOps(createLayoutDoc(), [{ op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.woman', x: 0, z: 0 }, ...ops]);
  if (!applied.ok) throw new Error(JSON.stringify(applied));
  return applied.doc;
}
const effect = (effectId: string, kind: string, more: Record<string, unknown> = {}) => ({ op: 'set_effect', sceneId: 'sc1', effectId, kind, ...more });

/** The scene somebody else draws, with Ana's root in it, and how many of each shape stand in it at t. */
function staged(doc: LayoutDoc) {
  const [scene] = doc.scenes;
  const three = new THREE.Scene();
  const root = new THREE.Group();
  three.add(root);
  const effects = new PictureEffects(three, scene!, scene!.shots[0]!);
  const shapes = (): number[] => (three.getObjectByName(SCENE_EFFECTS_NAME)?.children ?? []).flatMap((child) => ((child as THREE.InstancedMesh).isInstancedMesh ? [(child as THREE.InstancedMesh).count] : []));
  const show = (t: number) => {
    effects.show(t, EYE, (id) => (id === 'ana' ? root : null));
    return shapes();
  };
  return { three, root, show };
}

describe('what comes and goes in a picture drawn with no browser', () => {
  it('adds nothing to a scene that has none of it', () => {
    const { three, root, show } = staged(build());
    expect(show(1)).toEqual([]);
    expect(three.children).toEqual([root]);
    expect(root.visible).toBe(true);
  });

  it('draws an effect while it plays, on whom it follows, and the same twice', () => {
    const { three, root, show } = staged(build(effect('boom', 'explosion', { at: { entityId: 'ana' }, startS: 2 })));
    root.position.set(5, 0, 0);
    expect(show(1)).toEqual([0, 0, 0]);
    const first = show(2.5);
    expect(first[0]).toBeGreaterThan(20);
    const middle = new THREE.Box3();
    const puffs = three.getObjectByName(SCENE_EFFECTS_NAME)!.children[0] as THREE.InstancedMesh;
    const at = new THREE.Matrix4();
    for (let index = 0; index < puffs.count; index++) {
      puffs.getMatrixAt(index, at);
      middle.expandByPoint(new THREE.Vector3().setFromMatrixPosition(at));
    }
    // Pieces fly and the smoke leans, so its middle is only near her.
    expect(Math.abs(middle.getCenter(new THREE.Vector3()).x - 5)).toBeLessThan(1.5);
    const before = puffs.instanceMatrix.array.slice();
    expect(show(2.5)).toEqual(first);
    expect(puffs.instanceMatrix.array).toEqual(before);
  });

  it('leaves out whoever is not there yet, and brings them back', () => {
    const { root, show } = staged(build({ op: 'set_presence', entityId: 'ana', spans: [{ fromS: 2, fadeInS: 1 }] }));
    expect([1, 2.2, 2.8, 5].map((t) => (show(t), root.visible))).toEqual([false, false, true, true]);
  });

  it('holds to its own room with every effect a scene may have', () => {
    const bolts = Array.from({ length: 21 }, (_, i) => effect(`e${i}`, i % 2 ? 'lightning' : 'explosion', { at: { x: i, z: 0 }, startS: 0.5, strength: 1 }));
    const [puffs, rods, flakes] = staged(build(...bolts, effect('s', 'snow', { strength: 1 }), effect('r', 'rain', { strength: 1 }))).show(0.6);
    expect(puffs).toBeGreaterThan(300);
    expect(puffs).toBeLessThanOrEqual(600);
    expect(rods).toBeLessThanOrEqual(600);
    expect(flakes).toBeGreaterThan(700);
    expect(flakes).toBeLessThanOrEqual(1500);
  });

  it('says where it falls short of the clip, and nothing where there is nothing to say', () => {
    const plain = build().scenes;
    expect([pictureEffectWords(plain), planEffectWords(plain[0]!)]).toEqual(['', '']);
    const { scenes } = build(effect('white', 'fog'), effect('s', 'snow'), effect('burn', 'fire', { at: { x: 1, z: 0 } }), { op: 'set_presence', entityId: 'ana', spans: [{ fromS: 2, fadeInS: 1 }] });
    expect(pictureEffectWords(scenes)).toBe(
      'A fog effect is drawn, as it is in the clip. Snow and rain are thinner here than in the clip. Somebody who fades is drawn whole or not at all.',
    );
    expect(planEffectWords(scenes[0]!)).toMatch(/not on a plan/u);
    expect(staged(build(effect('white', 'fog'))).show(1)).toEqual([]);
  });
});
