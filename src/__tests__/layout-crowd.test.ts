// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { viewLayout } from '@/lib/layout-agent-view';
import { CROWD_ARRANGEMENTS, CROWD_DOINGS, crowdFault, crowdFigure, crowdPeople, crowdRoom, crowdSize, type LayoutCrowd } from '@/lib/layout-crowd';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { layoutEntityBox, layoutEntitySolids } from '@/lib/layout-entity-size';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport, renderLayoutReport } from '@/lib/layout-shot-report';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

const fans = (more: Record<string, unknown> = {}) => ({ op: 'add_crowd', sceneId: 'sc1', entityId: 'fans', x: 0, z: -20, count: 200, label: 'Fans', ...more });
const add = (entityId: string, assetId: string, x: number, z: number, more: Record<string, unknown> = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, ...more });
function ok(ops: Record<string, unknown>[], doc: LayoutDoc = createLayoutDoc()): LayoutDoc {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  expect(validateLayoutDoc(result.doc)).toEqual([]);
  return result.doc;
}
function refusal(ops: Record<string, unknown>[], doc: LayoutDoc = createLayoutDoc()) {
  const result = applyLayoutOps(doc, ops);
  if (result.ok) throw new Error('it was taken');
  return result.errors[0]!;
}
const thing = (doc: LayoutDoc, id = 'fans') => doc.scenes[0]!.entities.find((entity) => entity.id === id)!;
const crowd = (count: number, arrangement: LayoutCrowd['arrangement'], more: Partial<LayoutCrowd> = {}): LayoutCrowd => ({ count, arrangement, ...crowdSize(count, arrangement), doing: 'stand', ...more });
const problems = (doc: LayoutDoc) => buildLayoutShotReport(doc, 'sh1').problems.map((problem) => problem.kind);

describe('who stands where', () => {
  it.each(CROWD_ARRANGEMENTS)('gives every size of %s room of its own, nobody in anybody', (arrangement) => {
    for (const count of [2, 3, 7, 12, 31, 40, 91, 200, 600]) {
      const settings = crowd(count, arrangement);
      expect(crowdFault({ ...settings }), `${count}`).toBeNull();
      const people = crowdPeople(settings);
      expect(people).toHaveLength(count);
      let closest = Infinity;
      for (const [i, one] of people.entries()) {
        expect(Math.abs(one.x), `${count}`).toBeLessThanOrEqual(settings.widthM / 2 + 0.01);
        expect(Math.abs(one.z)).toBeLessThanOrEqual(settings.depthM / 2 + 0.01);
        for (const other of people.slice(i + 1)) closest = Math.min(closest, Math.hypot(one.x - other.x, one.z - other.z));
      }
      expect(closest, `${count}`).toBeGreaterThan(0.42);
    }
  });

  it('fits as many as it says there is room for, and no more', () => {
    for (const arrangement of CROWD_ARRANGEMENTS) {
      const room = crowdRoom({ arrangement, widthM: 9, depthM: 7 });
      expect(room).toBeGreaterThan(20);
      expect(crowdPeople({ count: room, arrangement, widthM: 9, depthM: 7, doing: 'stand' })).toHaveLength(room);
      expect(crowdFault({ count: room + 1, arrangement, widthM: 9, depthM: 7, doing: 'stand' })).toMatchObject({ field: 'widthM', message: expect.stringContaining(`room for ${room} people`) });
    }
  });

  it('faces a ring into its empty middle', () => {
    for (const { x, z, turn } of crowdPeople(crowd(40, 'ring'))) {
      expect(Math.hypot(x, z)).toBeGreaterThan(2);
      // Towards the middle: against where they stand.
      expect(-Math.sin(turn) * x - Math.cos(turn) * z).toBeLessThan(0);
    }
  });
});

describe('a crowd as an operation', () => {
  it('is one thing, however many it is', () => {
    const doc = ok([fans({ doing: 'cheer' })]);
    expect(doc.scenes[0]!.entities).toHaveLength(1);
    expect(thing(doc)).toMatchObject({ assetId: 'crowd.people', params: { count: 200, arrangement: 'block', doing: 'cheer' }, label: { text: 'Fans' } });
    expect(JSON.stringify(ok([fans({ count: 600 })])).length - JSON.stringify(createLayoutDoc()).length).toBeLessThan(420);
  });

  it('changes in place, with its marks, and keeps what is not sent', () => {
    const doc = ok([fans({ widthM: 40, depthM: 20 }), { op: 'set_marks', shotId: 'sh1', entityId: 'fans', marks: [{ time: 0, x: 0, z: -20, gait: 'walk' }, { time: 5, x: 0, z: -14, gait: 'walk' }] }]);
    const same = ok([{ op: 'add_crowd', sceneId: 'sc1', entityId: 'fans', x: 0, z: -20, doing: 'clap' }], doc);
    expect(thing(same)).toMatchObject({ params: { count: 200, arrangement: 'block', widthM: 40, depthM: 20, doing: 'clap' }, label: { text: 'Fans' } });
    expect(same.scenes[0]!.blocking[0]!.tracks[0]!.marks).toHaveLength(2);
    // The room goes with how many there are and how they stand.
    const more = thing(ok([{ op: 'add_crowd', sceneId: 'sc1', entityId: 'fans', x: 0, z: -20, count: 600, arrangement: 'ring' }], same)).params!;
    expect(more).toMatchObject({ count: 600, arrangement: 'ring', ...crowdSize(600, 'ring') });
  });

  it('says what is wrong, and what to send', () => {
    expect(refusal([fans({ count: undefined })])).toMatchObject({ path: 'count', message: expect.stringContaining('how many people') });
    expect(refusal([fans({ widthM: 4, depthM: 4 })])).toMatchObject({ path: 'widthM', message: expect.stringMatching(/room for 48 people.*not 200: leave out widthM and depthM, or send about/u) });
    expect(refusal([fans({ count: 900 })]).path).toBe('count');
    expect(refusal([add('fans', 'crowd.people', 0, 0)])).toMatchObject({ path: 'assetId', message: 'a crowd is made with add_crowd' });
    expect(refusal([add('fans', 'prop.crate', 0, 0), fans()])).toMatchObject({ path: 'entityId' });
    expect(refusal([fans(), { op: 'move_entity', entityId: 'fans', heightM: 5 }])).toMatchObject({ path: 'heightM', message: expect.stringContaining('add_crowd') });
    expect(refusal([fans(), { op: 'move_entity', entityId: 'fans', scale: 2 }]).path).toBe('scale');
    expect(thing(ok([fans(), { op: 'move_entity', entityId: 'fans', scale: 1, x: 4 }])).transform).toMatchObject({ scale: 1, position: { x: 4 } });
    expect(refusal([fans(), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['fans'], presetId: 'dance-basic' }])).toBeDefined();
  });

  it('is one of a few: the crowds of a scene have at most two thousand people between them', () => {
    const four = ['a', 'b', 'c', 'd'].map((entityId, i) => fans({ entityId, count: 500, z: -20 - i * 30 }));
    const full = ok(four);
    const over = refusal([...four, fans({ entityId: 'e', count: 2 })]);
    expect(over).toMatchObject({ path: 'count', message: 'the crowds of a scene are at most 2,000 people between them, and this would be 2,002' });
    // One that is there already is counted as it will be, not twice.
    expect(applyLayoutOps(full, [fans({ entityId: 'a', count: 400 })]).ok).toBe(true);
    expect(applyLayoutOps(full, [fans({ entityId: 'a', count: 501 })]).ok).toBe(false);
    const stored = structuredClone(full);
    (stored.scenes[0]!.entities[0]!.params as Record<string, unknown>).count = 600;
    expect(validateLayoutDoc(stored).map((issue) => issue.message).join()).toContain('at most 2,000 people');
  });

  it('is held to its shape in a stored layout', () => {
    const spoiled = (change: (entity: { params: Record<string, unknown>; transform: { scale: number } }) => void) => {
      const doc = structuredClone(ok([fans()]));
      change(thing(doc) as unknown as Parameters<typeof change>[0]);
      return validateLayoutDoc(doc).map((issue) => issue.path);
    };
    expect(spoiled((entity) => (entity.params.count = 1e6))).toEqual(['scenes[0].entities[0].params.count']);
    expect(spoiled((entity) => (entity.params.widthM = 1))).toEqual(['scenes[0].entities[0].params.widthM']);
    expect(spoiled((entity) => (entity.params.extra = 1))).toHaveLength(1);
    expect(spoiled((entity) => delete (entity as { params?: unknown }).params)).toHaveLength(1);
    expect(spoiled((entity) => (entity.transform.scale = 3))).toEqual(['scenes[0].entities[0].transform.scale']);
  });

  it('is told back as it is sent', () => {
    const [seen] = viewLayout(ok([fans({ arrangement: 'rows', doing: 'sit' })])).scenes[0]!.entities as Record<string, unknown>[];
    expect(seen).toMatchObject({ asset_id: 'crowd.people', crowd: { count: 200, arrangement: 'rows', doing: 'sit' } });
    expect(ok([{ op: 'add_crowd', sceneId: 'sc1', entityId: 'again', x: 0, z: 0, ...(seen!.crowd as object) }]).scenes[0]!.entities[0]!.params).toEqual(seen!.crowd);
  });
});

describe('what the report says of a crowd', () => {
  it('counts who is in the picture', () => {
    const doc = ok([fans({ widthM: 60, depthM: 12 }), { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.7, z: 0, lookAt: { x: 0, y: 1.4, z: -20 }, focalLengthMm: 35 } }]);
    const report = buildLayoutShotReport(doc, 'sh1');
    const [sample] = report.subjects[0]!.samples;
    expect(sample!.people).toBeGreaterThan(40);
    expect(sample!.people).toBeLessThan(160);
    expect(renderLayoutReport(report)).toMatch(new RegExp(`Fans \\[fans crowd\\.people\\] 200 people, 60 by 12 m .* ${sample!.people} of 200`, 'u'));
  });

  it('lets a hero stand in the middle of a ring, and says when someone stands in the crowd', () => {
    const ring = fans({ count: 40, arrangement: 'ring', z: 0 });
    const [first] = crowdPeople(thing(ok([ring])).params as unknown as LayoutCrowd);
    expect(problems(ok([ring, add('hero', 'person.man', 0, 0)]))).not.toContain('overlap');
    expect(problems(ok([ring, add('hero', 'person.man', first!.x, first!.z)]))).toContain('overlap');
    expect(problems(ok([ring, add('hero', 'person.man', first!.x, first!.z, { headingDeg: 90 }), { op: 'move_entity', entityId: 'fans', x: 30 }]))).not.toContain('overlap');
  });

  it('takes a moment for six hundred people', () => {
    const doc = ok([fans({ count: 600 }), add('hero', 'person.man', 0, -20, { label: 'HERO' })]);
    const from = performance.now();
    buildLayoutShotReport(doc, 'sh1');
    expect(performance.now() - from).toBeLessThan(1500);
  });
});

describe('how a crowd is drawn', () => {
  const settings = { ...crowd(60, 'block') } as unknown as Record<string, number | string>;
  const [person] = crowdPeople(crowd(60, 'block'));

  it('is a handful of draw calls and no more for six hundred', () => {
    const { group } = buildAsset('crowd.people', { ...crowd(600, 'block') } as unknown as Record<string, number | string>);
    let calls = 0;
    group.traverse((object) => void ((object as THREE.Mesh).isMesh && calls++));
    expect(calls).toBeLessThanOrEqual(5);
  });

  it.each(CROWD_DOINGS)('has everybody on the ground and in one piece while they %s', (doing) => {
    for (const gait of ['stand', 'walk', 'run', 'lie', 'sit'] as const) {
      for (let step = 0; step < 24; step++) {
        const speed = gait === 'walk' ? 1.4 : gait === 'run' ? 5 : 0;
        const time = step * 0.11;
        const body = crowdFigure(person!, doing, { gait, speed, distance: speed * time, time });
        const joints = [body.hips, body.neck, body.head, ...body.legs.flat(), ...body.arms.flat()];
        for (const joint of joints) {
          expect(joint.y, `${gait} ${time}`).toBeGreaterThan(0.02);
          expect(joint.y).toBeLessThan(2.3);
        }
        for (const [hip, knee, ankle] of body.legs) {
          expect(Math.hypot(hip.x - knee.x, hip.y - knee.y, hip.z - knee.z)).toBeCloseTo(0.455, 3);
          expect(Math.hypot(ankle.x - knee.x, ankle.y - knee.y, ankle.z - knee.z)).toBeCloseTo(0.455, 3);
        }
      }
    }
  });

  it.each([['walk', 1.4], ['jog', 2.6], ['run', 5]] as const)('plants the feet of someone who goes at a %s', (gait, speed) => {
    // A foot on the ground stays where it is while the body goes on over it.
    let held = 0;
    for (let i = 0; i < 2; i++) {
      let before: { y: number; z: number } | null = null;
      for (let time = 0; time < 3; time += 0.01) {
        const distance = speed * time;
        const ankle = crowdFigure(person!, 'stand', { gait, speed, distance, time }).legs[i]![2];
        const now = { y: ankle.y, z: ankle.z * person!.tall - distance };
        if (before && before.y < 0.0701 && now.y < 0.0701) {
          held++;
          expect(Math.abs(now.z - before.z), `${gait} at ${time.toFixed(2)}`).toBeLessThan(0.002);
        }
        before = now;
      }
    }
    expect(held).toBeGreaterThan(80);
  });

  it('goes in step in rows, whoever is taller, and out of step otherwise', () => {
    const down = (arrangement: LayoutCrowd['arrangement']) => {
      const moment = { gait: 'walk', speed: 1.4, distance: 31.3, time: 9 } as const;
      return new Set(crowdPeople(crowd(40, arrangement)).map((one) => crowdFigure(one, 'stand', moment).legs[0]![2].y.toFixed(3))).size;
    };
    expect(down('rows')).toBe(1);
    expect(down('block')).toBeGreaterThan(10);
    // In step, a foot on the ground is still planted.
    const [shortest] = [...crowdPeople(crowd(40, 'rows'))].sort((a, b) => a.tall - b.tall);
    let held = 0;
    let before: { y: number; z: number } | null = null;
    for (let distance = 0; distance < 4; distance += 0.014) {
      const ankle = crowdFigure(shortest!, 'stand', { gait: 'walk', speed: 1.4, distance, time: distance / 1.4 }).legs[0]![2];
      const now = { y: ankle.y, z: ankle.z * shortest!.tall - distance };
      if (before && before.y < 0.0701 && now.y < 0.0701) {
        held++;
        expect(Math.abs(now.z - before.z)).toBeLessThan(0.002);
      }
      before = now;
    }
    expect(held).toBeGreaterThan(80);
  });

  it('is the same at the same moment, and is where its solids say', () => {
    const at = (time: number) => {
      const { group, animate } = buildAsset('crowd.people', { ...settings, doing: 'dance' });
      animate?.({ gait: 'stand', phase: 0, speed: 0, distance: 0, time });
      return group.children.flatMap((mesh) => [...(mesh as THREE.InstancedMesh).instanceMatrix.array]);
    };
    expect(at(2)).toEqual(at(2));
    expect(at(2)).not.toEqual(at(2.2));
    const entity = { assetId: 'crowd.people', params: settings, transform: { position: { x: 0, y: 0, z: 0 }, rotationY: 0, scale: 1 } };
    const { group } = buildAsset('crowd.people', settings);
    const drawn = new THREE.Box3();
    const matrix = new THREE.Matrix4();
    for (const mesh of group.children as THREE.InstancedMesh[]) {
      if (!mesh.visible) continue;
      mesh.geometry.computeBoundingBox();
      for (let i = 0; i < mesh.count; i++) {
        mesh.getMatrixAt(i, matrix);
        drawn.union(mesh.geometry.boundingBox!.clone().applyMatrix4(matrix));
      }
    }
    const { min, max } = layoutEntityBox(entity);
    for (const axis of ['x', 'y', 'z'] as const) {
      expect(Math.abs(drawn.min[axis] - min[axis]), `least ${axis}`).toBeLessThan(0.2);
      expect(Math.abs(drawn.max[axis] - max[axis]), `most ${axis}`).toBeLessThan(0.2);
    }
    expect(layoutEntitySolids(entity)).toHaveLength(120);
  });
});
