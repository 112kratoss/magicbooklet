// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { searchLayoutCatalogue } from '@/lib/layout-agent-catalogue';
import { viewLayout } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { LAYOUT_BACKDROPS, LAYOUT_STAGES, LAYOUT_SURFACES, setFloorOf, stageOf } from '@/lib/layout-stages';
import { gridDrop, viewRange } from '@/lib/layout-view-range';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

const set = (more: Record<string, unknown>) => ({ op: 'set_environment', sceneId: 'sc1', ...more });
const man = (more: Record<string, unknown> = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId: 'man', assetId: 'person.man', x: 0, z: 0, label: 'MAN', ...more });
function ok(ops: Record<string, unknown>[], doc: LayoutDoc = createLayoutDoc()): LayoutDoc {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  expect(validateLayoutDoc(result.doc)).toEqual([]);
  return result.doc;
}
function refusal(ops: Record<string, unknown>[]) {
  const result = applyLayoutOps(createLayoutDoc(), ops);
  if (result.ok) throw new Error('it was taken');
  return result.errors[0]!;
}
const kit = (doc: LayoutDoc) => doc.scenes[0]!.entities[0]!;
const warnings = (doc: LayoutDoc) => buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind === 'off_floor' || problem.kind === 'through_ceiling');

describe('a stage of any size', () => {
  it('is stored whole, and keeps what a later change does not name', () => {
    const doc = ok([set({ kit: 'env.openGround', widthM: 2000, surface: 'snow', backdrop: 'mountains' })]);
    expect(kit(doc).params).toEqual({ widthM: 2000, depthM: 400, surface: 'snow', backdrop: 'mountains' });
    const changed = ok([set({ surface: 'ice', fog: 0.3 })], doc);
    expect(stageOf(kit(changed))).toEqual({ widthM: 2000, depthM: 400, surface: 'ice', backdrop: 'mountains' });
    expect(kit(ok([set({ kit: 'env.openGround', depthM: 90 })], changed)).params).toMatchObject({ widthM: 2000, depthM: 90, surface: 'ice' });
    // Another kind of stage starts from its own.
    expect(kit(ok([set({ kit: 'env.room' })], changed)).params).toEqual({ widthM: 8, depthM: 8, heightM: 3, surface: 'wood' });
    expect(kit(ok([set({ kit: 'env.parkingLot' })], changed)).params).toBeUndefined();
    expect(kit(ok([set({ kit: 'env.cityStreet' })], changed)).params).toEqual({ goesOnM: 150 });
  });

  it('refuses what does not fit its kind, and says what does', () => {
    expect(refusal([set({ kit: 'env.room', widthM: 900 })])).toMatchObject({ path: 'widthM', message: 'the width must be 2 to 200 metres' });
    expect(refusal([set({ kit: 'env.room', backdrop: 'city' })])).toMatchObject({ path: 'backdrop', message: expect.stringContaining('a room has walls') });
    expect(refusal([set({ kit: 'env.openGround', heightM: 5 })])).toMatchObject({ path: 'heightM' });
    expect(refusal([set({ kit: 'env.cityStreet', widthM: 50 })])).toMatchObject({ path: 'widthM', message: expect.stringContaining('env.openGround') });
    expect(refusal([set({ surface: 'snow' })])).toMatchObject({ path: 'surface' });
    expect(refusal([set({ kit: 'env.openGround', surface: 'lava' })]).path).toBe('surface');
  });

  it('is held to its shape in a stored layout', () => {
    const spoiled = (change: (params: Record<string, unknown>) => void) => {
      const doc = structuredClone(ok([set({ kit: 'env.room' })]));
      change(kit(doc).params as Record<string, unknown>);
      return validateLayoutDoc(doc).map((issue) => issue.path);
    };
    expect(spoiled((params) => (params.widthM = 1e9))).toEqual(['scenes[0].entities[0].params.widthM']);
    expect(spoiled((params) => delete params.surface)).toHaveLength(1);
    expect(spoiled((params) => (params.backdrop = 'city'))).toHaveLength(1);
  });

  it('is told to an agent in the fields it is set by', () => {
    const doc = ok([set({ kit: 'env.corridor', depthM: 60 })]);
    expect(viewLayout(doc).scenes[0]).toMatchObject({ set: 'env.corridor', stage: { widthM: 2.6, depthM: 60, heightM: 2.8, surface: 'concrete' } });
    const [ground] = searchLayoutCatalogue({ search: 'open ground', kind: 'sets', limit: 3, offset: 0 }).items;
    expect(ground).toMatchObject({ id: 'env.openGround', takes: { widthM: [10, 4000], surface: LAYOUT_SURFACES, backdrop: LAYOUT_BACKDROPS } });
  });

  it('is the floor the report judges by, and its ceiling too', () => {
    expect(warnings(ok([set({ kit: 'env.openGround', widthM: 3000, depthM: 3000 }), man({ x: 1400 })]))).toEqual([]);
    expect(warnings(ok([set({ kit: 'env.openGround', widthM: 100 }), man({ x: 70 })]))).toMatchObject([{ kind: 'off_floor', message: expect.stringContaining('x -50 to 50') }]);
    expect(warnings(ok([set({ kit: 'env.room' }), man()]))).toEqual([]);
    expect(warnings(ok([set({ kit: 'env.room' }), man({ heightM: 5 })]))).toMatchObject([{ kind: 'through_ceiling', message: expect.stringMatching(/3 m up: MAN from 0s, up to 5(\.\d)? m\. Raise it/u) }]);
    expect(warnings(ok([set({ kit: 'env.room', heightM: 9, widthM: 20, depthM: 20 }), man({ heightM: 5 })]))).toEqual([]);
  });
});

describe('how a stage is drawn', () => {
  const box = (assetId: string, params?: Record<string, number | string>) => {
    const { group } = buildAsset(assetId, params);
    group.updateMatrixWorld(true);
    return new THREE.Box3().setFromObject(group, true);
  };

  it.each(LAYOUT_SURFACES)('lays %s over all of the ground, level at the middle', (surface) => {
    const { min, max } = box('env.openGround', { widthM: 900, depthM: 300, surface, backdrop: 'none' });
    expect(max.x - min.x).toBeGreaterThan(899);
    expect(max.x - min.x).toBeLessThan(1000);
    expect(max.z - min.z).toBeGreaterThan(299);
    expect(min.y).toBeGreaterThan(-0.4 - (surface === 'rock' || surface === 'dirt' ? 6 : 0));
  });

  it.each(LAYOUT_BACKDROPS.filter((one) => one !== 'none'))('puts %s beyond the edge, and the camera sees as far', (backdrop) => {
    for (const size of [60, 400, 4000]) {
      const params = { widthM: size, depthM: size, surface: 'grass', backdrop };
      const { group } = buildAsset('env.openGround', params);
      // What is tall enough to be the backdrop's stands outside the ground it is seen from.
      const at = new THREE.Matrix4();
      const spot = new THREE.Vector3();
      const grow = new THREE.Vector3();
      let farthest = 0;
      let tallest = 0;
      group.traverse((object) => {
        if (!(object instanceof THREE.InstancedMesh)) return;
        for (let i = 0; i < object.count; i++) {
          object.getMatrixAt(i, at);
          at.decompose(spot, new THREE.Quaternion(), grow);
          if (grow.y < Math.max(4, size * 0.01)) continue;
          tallest = Math.max(tallest, grow.y);
          farthest = Math.max(farthest, Math.hypot(spot.x, spot.z) + grow.x / 2);
          expect(Math.max(Math.abs(spot.x), Math.abs(spot.z))).toBeGreaterThan(size / 2);
        }
      });
      expect(tallest).toBeGreaterThan(5);
      const kit = { id: 'k', assetId: 'env.openGround', name: '', params, transform: { position: { x: 0, y: 0, z: 0 }, rotationY: 0, scale: 1 } };
      const { far, near } = viewRange({ entities: [kit] }, { x: 0, y: 1.6, z: size / 2 }, 0.05, () => ({ position: kit.transform.position, heading: 0 }));
      expect(far).toBeGreaterThan(Math.min(12_000 - 1, farthest));
      expect(near).toBeCloseTo(0.72, 2);
    }
  });

  it.each(LAYOUT_BACKDROPS.filter((one) => one !== 'none'))('keeps all of %s off the ground, whatever its proportions', (backdrop) => {
    for (const [widthM, depthM] of [[60, 60], [400, 400], [1500, 400], [30, 900], [4000, 10]] as const) {
      const { group } = buildAsset('env.openGround', { widthM, depthM, surface: 'white', backdrop });
      const at = new THREE.Matrix4();
      const foot = new THREE.Box3();
      const corner = new THREE.Vector3();
      const over: string[] = [];
      let [seen, reach] = [0, 0];
      group.traverse((object) => {
        if (!(object instanceof THREE.InstancedMesh)) return;
        const points = object.geometry.getAttribute('position');
        for (let i = 0; i < object.count; i++) {
          object.getMatrixAt(i, at);
          foot.makeEmpty();
          for (let v = 0; v < points.count; v++) foot.expandByPoint(corner.fromBufferAttribute(points, v).applyMatrix4(at));
          seen += 1;
          reach = Math.max(reach, foot.max.x - widthM / 2, foot.max.z - depthM / 2);
          const [x, z] = [Math.max(foot.min.x, -foot.max.x), Math.max(foot.min.z, -foot.max.z)];
          if (x < widthM / 2 && z < depthM / 2) over.push(`${Math.round(x)}, ${Math.round(z)}`);
        }
      });
      expect(over, `${widthM} x ${depthM}`).toEqual([]);
      expect(seen).toBeGreaterThan(30);
      // And the land under it runs on as far as it does, or it stands on nothing.
      expect(new THREE.Box3().setFromObject(group.children.find((one) => one.position.y < 0)!).max.z - depthM / 2).toBeGreaterThan(reach);
    }
  });

  it('scatters as much on a narrow strip as on that much of a field', () => {
    const large = (widthM: number, depthM: number) => {
      const { group } = buildAsset('env.openGround', { widthM, depthM, surface: 'grass', backdrop: 'none' });
      const at = new THREE.Matrix4();
      let count = 0;
      group.traverse((object) => {
        if (!(object instanceof THREE.InstancedMesh)) return;
        for (let i = 0; i < object.count; i++) {
          object.getMatrixAt(i, at);
          if (at.getMaxScaleOnAxis() > 1.6) count += 1;
        }
      });
      return count / (widthM * depthM);
    };
    expect(large(900, 900)).toBeGreaterThan(0);
    expect(large(30, 900)).toBeLessThan(large(900, 900) * 2);
  });

  it('draws the working grid under the land past the edge', () => {
    for (const depthM of [60, 900, 4000]) {
      const params = { widthM: 30, depthM, surface: 'grass', backdrop: 'hills' };
      const lowest = Math.min(...buildAsset('env.openGround', params).group.children.map((one) => one.position.y));
      expect(lowest).toBeLessThan(0);
      expect(-gridDrop({ entities: [{ id: 'k', assetId: 'env.openGround', name: '', params, transform: { position: { x: 0, y: 0, z: 0 }, rotationY: 0, scale: 1 } }] }, 15)).toBeLessThan(lowest);
    }
  });

  it('shows a room from inside and lets it be looked into from outside', () => {
    const { group } = buildAsset('env.room', { widthM: 10, depthM: 6, heightM: 3, surface: 'wood' });
    group.updateMatrixWorld(true);
    const hits = (from: [number, number, number], to: [number, number, number]) => {
      const way = new THREE.Vector3(...to).sub(new THREE.Vector3(...from));
      return new THREE.Raycaster(new THREE.Vector3(...from), way.clone().normalize()).intersectObject(group, true).filter((hit) => hit.distance < way.length());
    };
    expect(hits([0, 1.5, 0], [0, 1.5, 9]).length).toBeGreaterThan(0);
    expect(hits([0, 1.5, 0], [0, 9, 0]).length).toBeGreaterThan(0);
    expect(hits([0, 1.5, 9], [0, 1.5, 1])).toEqual([]);
    expect(hits([0, 9, 0], [0, 1.5, 0])).toEqual([]);
  });

  it('is the same every time, and moves only as water does', () => {
    const state = (assetId: string, params: Record<string, number | string>, time: number) => {
      const { group, animate } = buildAsset(assetId, params);
      animate?.({ gait: 'stand', phase: 0, speed: 0, distance: 0, time });
      const all: number[] = [];
      group.traverse((object) => {
        const mesh = object as THREE.InstancedMesh;
        if (mesh.isInstancedMesh) all.push(...mesh.instanceMatrix.array.slice(0, 400));
        else if (mesh.isMesh) all.push(...mesh.geometry.getAttribute('position').array.slice(0, 4000));
      });
      return all;
    };
    const sea = { widthM: 300, depthM: 300, surface: 'water', backdrop: 'city' };
    expect(state('env.openGround', sea, 3)).toEqual(state('env.openGround', sea, 3));
    expect(state('env.openGround', sea, 3)).not.toEqual(state('env.openGround', sea, 4));
    const snow = { ...sea, surface: 'snow' };
    expect(state('env.openGround', snow, 3)).toEqual(state('env.openGround', snow, 9));
  });

  it('is drawn as large as its floor says', () => {
    for (const [assetId, { natural }] of Object.entries(LAYOUT_STAGES)) {
      const params = { ...natural } as Record<string, number | string>;
      const floor = setFloorOf({ assetId, params })!;
      const { min, max } = box(assetId, params);
      expect(max.x - min.x).toBeGreaterThanOrEqual(floor.x[1] - floor.x[0] - 0.01);
      expect(max.z - min.z).toBeGreaterThanOrEqual(floor.z[1] - floor.z[0] - 0.01);
      if (natural.heightM) expect([max.x - min.x, max.y, max.z - min.z].map((value) => +value.toFixed(2))).toEqual([natural.widthM, natural.heightM, natural.depthM]);
    }
  });
});
