// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { PictureEffects, pictureEffectWords, planEffectWords } from '@/lib/layout-effects-picture';
import { applyLayoutOps } from '@/lib/layout-ops';
import { PictureStage } from '@/lib/layout-picture-stage';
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
    expect(show(1)).toEqual([0, 0, 0, 0, 0]);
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
    const [puffs, rods, flakes, boltPuffs, boltRods] = staged(build(...bolts, effect('s', 'snow', { strength: 1 }), effect('r', 'rain', { strength: 1 }))).show(0.6);
    expect(puffs).toBeGreaterThan(300);
    expect(puffs).toBeLessThanOrEqual(600);
    expect(Math.max(rods!, boltPuffs!, boltRods!)).toBeLessThanOrEqual(600);
    expect(boltRods).toBeGreaterThan(80);
    expect(flakes).toBeGreaterThan(700);
    expect(flakes).toBeLessThanOrEqual(1500);
  });

  it('counts what everybody is made of before it is drawn, and draws fewer and larger bits in a crowd', () => {
    const doc = build(...Array.from({ length: 12 }, (_, i) => effect(`e${i}`, 'fire', { at: { x: i, z: 0 }, strength: 1 })));
    const crowded = (people: number) => {
      const three = new THREE.Scene();
      // As many triangles as a stand-in has.
      for (let i = 0; i < people; i++) three.add(new THREE.Mesh(new THREE.SphereGeometry(1, 40, 21)));
      const effects = new PictureEffects(three, doc.scenes[0]!, doc.scenes[0]!.shots[0]!);
      const before = three.children.length;
      expect(before).toBe(people + 1);
      effects.show(1, EYE, () => null);
      const puffs = three.getObjectByName(SCENE_EFFECTS_NAME)!.children[0] as THREE.InstancedMesh;
      const at = new THREE.Matrix4();
      puffs.getMatrixAt(0, at);
      return { triangles: (puffs.count * puffs.geometry.getIndex()!.count) / 3, wide: at.getMaxScaleOnAxis() };
    };
    const [few, many] = [crowded(2), crowded(38)];
    expect(few.triangles).toBeGreaterThan(30_000);
    expect(many.triangles).toBeLessThanOrEqual(16_000);
    expect(many.wide / few.wide).toBeCloseTo(1.4, 2);
  });

  it('shows a bolt of lightning through a fog that hides everything else', () => {
    const at = { x: 0, z: -40 };
    const frame = (...ops: unknown[]) => {
      const { scenes } = build(...ops, { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 8, lookAt: { x: 0, y: 3, z: -40 }, focalLengthMm: 35 } });
      return new PictureStage(scenes[0]!, scenes[0]!.shots[0]!).frameAt(1.02, { width: 200, height: 112, floor: true }).rgb;
    };
    const differs = (a: ArrayLike<number>, b: ArrayLike<number>): number => Array.from(a).reduce((most, value, index) => Math.max(most, Math.abs(value - b[index]!)), 0);
    const fog = effect('white', 'fog', { strength: 0.9 });
    const bare = frame(fog);
    expect(differs(frame(fog, effect('burn', 'fire', { at, strength: 1 })), bare)).toBeLessThan(4);
    expect(differs(frame(fog, effect('bolt', 'lightning', { at, startS: 1, sizeM: 0.6 })), bare)).toBeGreaterThan(60);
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
