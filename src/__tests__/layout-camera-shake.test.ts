// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc, serializeLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { reportShots, viewLayout } from '@/lib/layout-agent-view';
import { cameraWords } from '@/lib/layout-handoff-camera';
import { viewLayoutShot } from '@/lib/layout-handoff-view';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport, renderLayoutReport } from '@/lib/layout-shot-report';
import { buildSampleLayout } from '@/lib/layout-studio-sample-scene';
import { layoutShakesAt, ShotEvaluator } from '@/vendor/blockout/engine/evaluate';

const apply = (doc: LayoutDoc, ...ops: unknown[]): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const refusal = (doc: LayoutDoc, ...ops: unknown[]) => {
  const result = applyLayoutOps(doc, ops);
  if (result.ok) throw new Error('it was applied');
  return result.errors[0]!;
};
const shaken = (shakes: Record<string, unknown>[], doc = buildSampleLayout()) => apply(doc, { op: 'set_camera_shakes', shotId: 'shot-1', shakes });
const cameraOf = (doc: LayoutDoc) => {
  const evaluator = new ShotEvaluator(doc.scenes[0]!, doc.scenes[0]!.shots[0]!);
  return (t: number) => evaluator.evaluate(t).camera;
};
/** How far the shaken camera is from the steady one at a time: metres, and degrees of pan. */
const off = (doc: LayoutDoc, t: number) => {
  const [a, b] = [cameraOf(doc)(t), cameraOf(buildSampleLayout())(t)];
  return { m: Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y, a.position.z - b.position.z), deg: (Math.abs(a.pan - b.pan) * 180) / Math.PI };
};
const most = (doc: LayoutDoc, from: number, to: number) => {
  let m = 0;
  for (let t = from; t < to; t += 1 / 60) m = Math.max(m, off(doc, t).m);
  return m;
};

describe('a camera shaken at a moment', () => {
  it('jumps with a hit at its frame, settles by its end, and is the steady camera before and after', () => {
    const doc = shaken([{ atS: 3, durationS: 0.5, strength: 1 }]);
    for (const t of [0, 1, 2.99, 3.5, 5, 7]) expect(off(doc, t)).toEqual({ m: 0, deg: 0 });
    expect(most(doc, 3, 3.13)).toBeGreaterThan(0.04);
    // Felt, and not thrown out of the scene.
    expect(most(doc, 3, 3.5)).toBeLessThan(0.35);
    expect(most(doc, 3.38, 3.5)).toBeLessThan(most(doc, 3, 3.13) / 3);
    // Half as strong is half as far.
    expect(off(shaken([{ atS: 3, durationS: 0.5, strength: 0.5 }]), 3.05).m).toBeCloseTo(off(doc, 3.05).m / 2, 9);
  });

  it('is read without its shakes wherever it is measured, planned or keyed from', () => {
    const doc = shaken([{ atS: 3, durationS: 0.5, strength: 1 }]);
    const evaluator = new ShotEvaluator(doc.scenes[0]!, doc.scenes[0]!.shots[0]!);
    expect([2.99, 3, 3.4, 3.5].map((t) => evaluator.isShaken(t))).toEqual([false, true, true, false]);
    for (const t of [0, 3, 3.1, 3.4, 6]) expect(evaluator.evaluate(t, false).camera).toEqual(cameraOf(buildSampleLayout())(t));
    expect(evaluator.evaluate(3.05).entities).toEqual(evaluator.evaluate(3.05, false).entities);
  });

  it('swells into a rumble and out of it, less far than a blow', () => {
    const doc = shaken([{ atS: 2, durationS: 2, strength: 1, feel: 'rumble' }]);
    expect(most(doc, 2, 2.1)).toBeLessThan(most(doc, 2.9, 3.1));
    expect(most(doc, 3.9, 4)).toBeLessThan(most(doc, 2.9, 3.1));
    expect(most(doc, 2, 4)).toBeLessThan(0.12);
  });

  it('is the same however it is played, and two shakes are not the same movement', () => {
    const doc = shaken([{ atS: 1, strength: 1 }, { atS: 4, strength: 1 }]);
    const once = cameraOf(doc);
    const forward = [1.02, 1.1, 4.02, 4.1].map((t) => once(t));
    expect([4.1, 4.02, 1.1, 1.02].map((t) => cameraOf(doc)(t)).reverse()).toEqual(forward);
    expect(off(doc, 1.05).m).not.toBeCloseTo(off(doc, 4.05).m, 4);
  });

  it('never puts a low camera through the floor', () => {
    const low = apply(createLayoutDoc(), { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 0.1, z: 4, lookAt: { x: 0, y: 1, z: 0 } } }, { op: 'set_camera_shakes', shotId: 'sh1', shakes: [{ atS: 1, durationS: 3, strength: 1 }] });
    const at = cameraOf(low);
    for (let t = 1; t < 4; t += 0.01) expect(at(t).position.y).toBeGreaterThanOrEqual(0.05 - 1e-9);
  });

  it('is on one list of what shakes a shot, for what else in the scene can be felt', () => {
    const { scenes } = shaken([{ atS: 3 }, { atS: 1, feel: 'rumble', strength: 0.2 }]);
    expect(layoutShakesAt(scenes[0]!, scenes[0]!.shots[0]!)).toEqual([
      { time: 1, duration: 1.5, strength: 0.2, feel: 'rumble' },
      { time: 3, duration: 0.4, strength: 0.5, feel: 'hit' },
    ]);
  });
});

describe('an explosion near the camera', () => {
  const placed = apply(createLayoutDoc(), { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.man', x: 0, z: 0 }, { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.5, z: 5, lookAt: { x: 0, y: 1, z: 0 } } });
  const burst = (at: Record<string, unknown>) => apply(placed, { op: 'set_effect', sceneId: 'sc1', effectId: 'boom', kind: 'explosion', startS: 2, at });
  const jolt = (doc: LayoutDoc, t: number) => Math.hypot(...(['x', 'y', 'z'] as const).map((axis) => cameraOf(doc)(t).position[axis] - cameraOf(placed)(t).position[axis]));
  const hardest = (doc: LayoutDoc) => Math.max(...Array.from({ length: 24 }, (_, frame) => jolt(doc, 2 + frame / 24)));

  it('jolts it from that moment, less from farther off, and also where it is at somebody', () => {
    const near = burst({ x: 0, y: 0, z: 0 });
    expect(jolt(near, 2 - 1 / 24)).toBe(0);
    expect(hardest(near)).toBeGreaterThan(0.02);
    expect(jolt(near, 4)).toBe(0);
    expect(hardest(burst({ x: 0, y: 0, z: -60 }))).toBeLessThan(hardest(near) / 3);
    expect(hardest(burst({ entityId: 'a' }))).toBeGreaterThan(0.02);
  });

  it('and is no move of the camera’s: the report and the prompt say it stands, and a move from there starts where its keys have it', () => {
    const near = burst({ x: 0, y: 0, z: 0 });
    const still = { travelM: 0, turnDeg: 0, moved: false };
    expect([near, placed].map((doc) => buildLayoutShotReport(doc, 'sh1').camera)).toEqual([expect.objectContaining(still), expect.objectContaining(still)]);
    // Told as what shakes it, by both kinds of prompt, and of a camera that is shaken nobody says that it holds still.
    const words = (doc: LayoutDoc) => [true, false].map((withNumbers) => cameraWords(viewLayoutShot(doc, 'sh1'), withNumbers));
    for (const said of words(placed)) expect(said).toContain('The camera holds still throughout.');
    for (const said of words(near)) {
      expect(said).toContain('The camera stays in its place throughout. The blast shakes the camera at 2 s.');
      expect(said).not.toContain('holds still');
    }
    // One that is too far off to be seen in the picture is not told.
    expect(words(burst({ x: 0, y: 0, z: -300 }))).toEqual(words(placed));
    const moved = (doc: LayoutDoc) => apply(doc, { op: 'apply_camera_move', shotId: 'sh1', subjectId: 'a', presetId: 'slow-push-in', fromS: 2, toS: 4 }).scenes[0]!.shots[0]!.camera.marks.map((mark) => ({ ...mark, id: '' }));
    expect(moved(near)).toEqual(moved(placed));
  });

  it('is felt of a shockwave and of lightning as of an explosion, the stronger the harder', () => {
    const felt = (kind: string, strength: number) => hardest(apply(placed, { op: 'set_effect', sceneId: 'sc1', effectId: 'e', kind, startS: 2, strength, at: { x: 0, y: 0, z: 0 } }));
    for (const kind of ['explosion', 'shockwave', 'lightning']) {
      expect(felt(kind, 0.2)).toBeGreaterThan(0.01);
      expect(felt(kind, 1)).toBeGreaterThan(felt(kind, 0.2) * 1.2);
    }
    expect(cameraWords(viewLayoutShot(apply(placed, { op: 'set_effect', sceneId: 'sc1', effectId: 'e', kind: 'lightning', startS: 2, at: { x: 0, y: 0, z: 0 } }), 'sh1'))).toContain('The lightning shakes the camera at 2 s.');
  });

  // Review of the prompt and the shaking camera, 16.
  it('is stopped by an empty list, which is stored and goes with the camera; null leaves it to the scene', () => {
    const near = burst({ x: 0, y: 0, z: 0 });
    const stilled = applyLayoutOps(near, [{ op: 'set_camera_shakes', shotId: 'sh1', shakes: [] }, { op: 'create_shot', sceneId: 'sc1', shotId: 'b', copyCameraFrom: 'sh1' }]);
    if (!stilled.ok) throw new Error(JSON.stringify(stilled.errors));
    expect(stilled.progress[0]).toBe('Stopped the camera shaking, by effects too');
    expect(stilled.doc.scenes[0]!.shots.map(({ camera }) => camera.shakes)).toEqual([[], []]);
    expect(validateLayoutDoc(JSON.parse(JSON.stringify(stilled.doc)))).toEqual([]);
    expect(hardest(stilled.doc)).toBe(0);
    expect(cameraWords(viewLayoutShot(stilled.doc, 'sh1'))).toBe(cameraWords(viewLayoutShot(placed, 'sh1')));
    const lines = (doc: LayoutDoc) => renderLayoutReport(buildLayoutShotReport(doc, 'sh1')).split('\n').filter((line) => line.startsWith('SHAKES'));
    expect([near, stilled.doc, placed].map(lines)).toEqual([['SHAKES: hit at 2s (boom)'], ['SHAKES: none: nothing shakes this camera, effects neither'], []]);
    expect(serializeLayoutDoc(apply(stilled.doc, { op: 'delete_shot', shotId: 'b' }, { op: 'set_camera_shakes', shotId: 'sh1', shakes: null }))).toBe(serializeLayoutDoc(near));
  });

  it('is said by the edit that puts it there, where a camera of the scene lets it, and of nothing light', () => {
    const said = (doc: LayoutDoc, kind: string) => {
      const done = applyLayoutOps(doc, [{ op: 'set_effect', sceneId: 'sc1', effectId: 'e', kind, startS: 1, at: { x: 0, y: 0, z: 0 } }]);
      return done.ok ? done.progress[0] : JSON.stringify(done.errors);
    };
    expect(said(placed, 'explosion')).toBe('Added e (explosion) at 1s; it shakes a camera near it by itself, until set_camera_shakes with shakes [] stops that');
    expect(said(placed, 'fire')).toBe('Added e (fire) at 1s');
    expect(said(apply(placed, { op: 'set_camera_shakes', shotId: 'sh1', shakes: [] }), 'explosion')).toBe('Added e (explosion) at 1s');
  });

  // Review of the prompt and the shaking camera, 17.
  it('with others at that moment throws the camera no further than one of full strength right at it', () => {
    const camera = { x: 0, y: 1.5, z: 5 };
    const effect = (kind: string, index: number, at: Record<string, number>, strength = 1) => ({ op: 'set_effect', sceneId: 'sc1', effectId: `${kind}-${index}`, kind, startS: 2, at, strength, sizeM: 12 });
    const worst = (...ops: Array<Record<string, unknown>>) => {
      const [with_, without] = [cameraOf(apply(placed, ...ops)), cameraOf(placed)];
      const over = Array.from({ length: 60 }, (_, step) => 2 + step / 48).map((t) => [with_(t), without(t)] as const);
      const most = (of: (a: ReturnType<typeof with_>, b: ReturnType<typeof with_>) => number) => Math.max(...over.map(([a, b]) => Math.abs(of(a, b))));
      return { x: most((a, b) => a.position.x - b.position.x), y: most((a, b) => a.position.y - b.position.y), pan: most((a, b) => a.pan - b.pan), roll: most((a, b) => a.roll - b.roll) };
    };
    const one = worst(effect('explosion', 0, camera));
    const all = worst(...Array.from({ length: 24 }, (_, index) => effect(index % 2 ? 'shockwave' : 'explosion', index, camera)), { op: 'set_camera_shakes', shotId: 'sh1', shakes: [{ atS: 2, strength: 1 }, { atS: 2, strength: 1, feel: 'rumble' }] });
    for (const axis of ['x', 'y', 'pan', 'roll'] as const) expect(all[axis]).toBeLessThanOrEqual(one[axis] * 1.02);
    expect(all.x).toBeGreaterThan(0.02);
  });

  // Review of the prompt and the shaking camera, 18.
  it('changes nothing of what the report reads of the picture', () => {
    const near = burst({ x: 0, y: 0, z: 0 });
    const read = (doc: LayoutDoc) => {
      const { problems, camera: way, ...rest } = buildLayoutShotReport(doc, 'sh1');
      return JSON.stringify({ problems, way, samples: (rest as Record<string, unknown>).samples, subjects: (rest as Record<string, unknown>).subjects });
    };
    expect(read(near)).toBe(read(apply(near, { op: 'set_camera_shakes', shotId: 'sh1', shakes: [] })));
  });

  it('is told as one jolt with the shockwave of the same moment, and as still under way in a window that begins in it', () => {
    const both = apply(burst({ x: 0, y: 0, z: 0 }), { op: 'set_effect', sceneId: 'sc1', effectId: 'ring', kind: 'shockwave', startS: 2, at: { x: 0, y: 0, z: 0 } }, { op: 'set_camera_shakes', shotId: 'sh1', shakes: [{ atS: 4, durationS: 2, feel: 'rumble', strength: 1 }, { atS: 1 }] });
    const words = (window?: { from: number; to: number }) => cameraWords(viewLayoutShot(both, 'sh1', window)).replace(/^.*?(?=The camera)/u, '');
    expect(words()).toBe('The camera stays in its place throughout. The camera jolts at 1 s. The blast shakes the camera at 2 s. The camera trembles from 4 to 6 s.');
    expect(words({ from: 2.1, to: 3.9 })).toBe('The camera stays in its place throughout. The blast still shakes the camera at the start.');
    expect(words({ from: 4.5, to: 5.5 })).toBe('The camera stays in its place throughout. The camera trembles throughout.');
    expect(words({ from: 2.9, to: 3.9 })).toBe('The camera holds still throughout.');
  });

  it('leaves the shakes after it as they were', () => {
    const felt = (shakes: Record<string, unknown>[]) => apply(placed, { op: 'set_camera_shakes', shotId: 'sh1', shakes });
    expect(cameraOf(felt([{ atS: 1 }, { atS: 4 }]))(4.05)).toEqual(cameraOf(felt([{ atS: 4 }]))(4.05));
  });
});

describe('set_camera_shakes', () => {
  it('replaces the shot’s shakes, and with null leaves a layout stored as one that never had any', () => {
    const doc = shaken([{ atS: 3 }]);
    expect(validateLayoutDoc(JSON.parse(JSON.stringify(doc)))).toEqual([]);
    expect(serializeLayoutDoc(apply(doc, { op: 'set_camera_shakes', shotId: 'shot-1', shakes: null }))).toBe(serializeLayoutDoc(buildSampleLayout()));
  });

  it('refuses a shake past the shot, and a shot made shorter than its shakes', () => {
    expect(refusal(buildSampleLayout(), { op: 'set_camera_shakes', shotId: 'shot-1', shakes: [{ atS: 1 }, { atS: 8 }] })).toMatchObject({ path: 'shakes.1.atS', message: expect.stringContaining('lies past the end') });
    const doc = shaken([{ atS: 6.5 }]);
    expect(refusal(doc, { op: 'update_shot', shotId: 'shot-1', durationS: 6 }).message).toContain('its camera is shaken at 6.5 s');
    const stored = JSON.parse(JSON.stringify(doc));
    stored.scenes[0].shots[0].camera.shakes[0].feel = 'wobble';
    expect(validateLayoutDoc(stored).map((issue) => issue.path)).toEqual(['scenes[0].shots[0].camera.shakes[0].feel']);
  });

  it('goes with the camera to a new shot of the same action, and is told in the view and the report', () => {
    const doc = apply(shaken([{ atS: 3, strength: 0.7 }]), { op: 'create_shot', sceneId: 'scene-1', shotId: 'b', copyCameraFrom: 'shot-1' });
    expect(doc.scenes[0]!.shots[1]!.camera.shakes).toEqual([{ time: 3, duration: 0.4, strength: 0.7, feel: 'hit' }]);
    expect(viewLayout(doc).scenes[0]).toMatchObject({ shots: [{ camera: { shakes: [{ atS: 3, durationS: 0.4, strength: 0.7, feel: 'hit' }] } }, {}] });
    expect(renderLayoutReport(buildLayoutShotReport(doc, 'shot-1'))).toContain('\nSHAKES: hit at 3s\n');
    expect(renderLayoutReport(buildLayoutShotReport(buildSampleLayout(), 'shot-1'))).not.toContain('SHAKES');
    const many = shaken(Array.from({ length: 8 }, (_, index) => ({ atS: index * 0.9 })));
    expect(renderLayoutReport(buildLayoutShotReport(many, 'shot-1'))).toContain('hit at 4.5s and 2 more');
    expect(reportShots(doc, ['shot-1'], { reportOn: ['SHAKES'] })[0]!.report).toContain('SHAKES: hit at 3s for 0.4s, strength 0.7');
  });

  it('can follow a blow: given the seconds of a fight’s blows, the camera jumps on each and not before', () => {
    const fight = apply(
      createLayoutDoc(),
      { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.man', x: -0.7, z: 0 },
      { op: 'add_entity', sceneId: 'sc1', entityId: 'b', assetId: 'person.woman', x: 0.7, z: 0 },
      { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.5, z: 5, lookAt: { x: 0, y: 1, z: 0 } } },
      { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1, by: 'a', on: 'b', move: 'cross' }, { atS: 2.2, by: 'b', on: 'a', move: 'front_kick', outcome: 'knocks_down' }] },
    );
    const { hits } = reportShots(fight, ['sh1'])[0]!;
    expect(hits!.map((hit) => hit.t)).toEqual([1, 2.2]);
    const felt = apply(fight, { op: 'set_camera_shakes', shotId: 'sh1', shakes: hits!.map((hit) => ({ atS: hit.t, strength: 0.8 })) });
    const [still, jumps] = [cameraOf(fight), cameraOf(felt)];
    const moved = (t: number) => Math.hypot(...(['x', 'y', 'z'] as const).map((axis) => jumps(t).position[axis] - still(t).position[axis]));
    for (const { t } of hits!) {
      expect(moved(t - 1 / 24)).toBe(0);
      expect(Math.max(moved(t), moved(t + 1 / 24), moved(t + 2 / 24))).toBeGreaterThan(0.01);
    }
    // The fight is what it was: a shake is the camera's alone.
    expect(reportShots(felt, ['sh1'])[0]!.hits).toEqual(hits);
  });

  // Review of the film (nit 6): the report says so, and so does the edit that did it.
  it('is said to be on no blow once the fight is set again elsewhere, by the report and by the edit', () => {
    const beats = (...atS: number[]) => atS.map((time, index) => ({ atS: time, by: index % 2 ? 'b' : 'a', on: index % 2 ? 'a' : 'b', move: 'cross' }));
    const fight = apply(
      createLayoutDoc(),
      { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.man', x: -0.7, z: 0, label: 'A' },
      { op: 'add_entity', sceneId: 'sc1', entityId: 'b', assetId: 'person.woman', x: 0.7, z: 0, label: 'B' },
      { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.5, z: 5, lookAt: { x: 0, y: 1, z: 0 } } },
      { op: 'perform_fight', shotId: 'sh1', beats: beats(1, 2.2) },
      { op: 'set_camera_shakes', shotId: 'sh1', shakes: [{ atS: 1 }, { atS: 2.2 }, { atS: 4, feel: 'rumble' }] },
    );
    const told = (doc: LayoutDoc) => renderLayoutReport(buildLayoutShotReport(doc, 'sh1'));
    expect(told(fight)).toContain('\nSHAKES: hit at 1s, hit at 2.2s, rumble at 4s\n');
    const again = applyLayoutOps(fight, [{ op: 'perform_fight', shotId: 'sh1', beats: beats(1, 3) }]);
    if (!again.ok) throw new Error(JSON.stringify(again.errors));
    expect(told(again.doc)).toContain('\nSHAKES: hit at 1s, hit at 2.2s (on no blow: the nearest is at 3s), rumble at 4s\n');
    expect(again.progress[0]).toContain('the camera still shakes at 2.2s of sh1, for a blow that is gone: set_camera_shakes moves it');
    // Nothing of it where every blow is where it was, or in a shot with no fight.
    const same = applyLayoutOps(fight, [{ op: 'perform_fight', shotId: 'sh1', beats: beats(1, 2.2) }]);
    expect(same.ok && same.progress[0]).not.toContain('still shakes');
    expect(renderLayoutReport(buildLayoutShotReport(shaken([{ atS: 3 }]), 'shot-1'))).toContain('\nSHAKES: hit at 3s\n');
  });
});

describe('what a shake is not', () => {
  const at = (y: number, shakes: Record<string, unknown>[]) =>
    buildLayoutShotReport(apply(createLayoutDoc(), { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y, z: 4, lookAt: { x: 0, y: 1, z: 0 } } }, { op: 'set_camera_shakes', shotId: 'sh1', shakes }), 'sh1');

  it('is no move of the camera: one that stands still is said to', () => {
    const report = at(1.6, [{ atS: 1, durationS: 2, strength: 1 }, { atS: 4, durationS: 2, strength: 1, feel: 'rumble' }]);
    expect(report.camera).toMatchObject({ moved: false, travelM: 0, turnDeg: 0 });
    expect(renderLayoutReport(report)).toContain('CAM moved:no travel 0m turn 0°');
  });

  it('puts no camera below the floor by a rounding', () => {
    // Heights whose way down to 0.05 m and back comes out a rounding short of it.
    const heights = Array.from({ length: 1000 }, (_, index) => 0.1 + index / 10_000).filter((y) => y + (0.05 - y) < 0.05);
    expect(heights.length).toBeGreaterThan(5);
    // Shaken hard enough to be held at it.
    const hard = Array.from({ length: 12 }, (_, index) => ({ atS: 0.5 + index / 100, durationS: 3, strength: 1 }));
    const below = heights.slice(0, 40).filter((y) => at(y, hard).problems.some((problem) => problem.kind === 'below_floor'));
    expect(below).toEqual([]);
  });
});
