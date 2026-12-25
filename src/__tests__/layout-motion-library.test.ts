// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { drawnLows, mannequinRig } from '@/lib/layout-mannequin';
import { searchLayoutCatalogue } from '@/lib/layout-agent-catalogue';
import { LAYOUT_LIMITS } from '@/lib/layout-doc-limits';
import { afterMotion } from '@/lib/layout-motion-once';
import { applyLayoutOps } from '@/lib/layout-ops';
import { LAYOUT_STORAGE_LIMITS, layoutDocBytes } from '@/lib/layout-projects';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { MOTION_PRESETS } from '@/vendor/blockout/engine/motions';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

// Every motion of the library as the studio draws it, for all four people and at three sizes: they
// face the way they were placed, nothing of them is in the floor, and they do not hang over it
// unless the motion itself has them in the air. A motion added later is held to it as well.

const PEOPLE = ['man', 'woman', 'child', 'elderly'] as const;
const SIZES = [0.5, 1, 2] as const;
const HEADING = -Math.PI / 2;
/** In the floor or over it by no more than this, metres in the scene. */
const ASTRAY_M = 0.05;
/** One play and the best part of the next, with the way back between them, or what comes of one that is done once. */
const watched = (duration: number): number => duration * 1.8 + 0.4;

const bodies = new Map(PEOPLE.map((who) => [who, buildAsset(`person.${who}`)]));

interface Played {
  doc: LayoutDoc;
  then: (more: object[]) => Played;
}
const playedOn = (ops: object[], from: LayoutDoc = createLayoutDoc()): Played => {
  const result = applyLayoutOps(from, ops as never);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  const { doc } = result;
  return { doc, then: (more: object[]) => playedOn(more, doc) };
};
const played = (ops: object[]): LayoutDoc => playedOn(ops).doc;
const person = (who: string, scale: number, more: object = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId: who, assetId: `person.${who}`, x: 0, z: 0, headingDeg: -90, scale, ...more });
const lasting = (durationS: number) => ({ op: 'update_shot', shotId: 'sh1', durationS });

interface Seen {
  who: (typeof PEOPLE)[number];
  t: number;
  /** The lowest of what is drawn of them. */
  low: number;
  y: number;
  heading: number;
}

/** What is drawn of each person while they are in a pose; a walk or a run has legs of its own. */
function seen(doc: LayoutDoc, scale: number, untilS: number, everyS: number): Seen[] {
  const scene = doc.scenes[0]!;
  const evaluator = new ShotEvaluator(scene, scene.shots[0]!);
  const found: Seen[] = [];
  for (let frame = 0; frame * everyS <= untilS; frame++) {
    const t = frame * everyS;
    for (const state of evaluator.evaluate(t).entities) {
      if (state.gait !== 'stand') continue;
      const who = state.entityId as Seen['who'];
      const body = bodies.get(who)!;
      body.group.scale.setScalar(scale);
      body.group.position.set(0, state.position.y, 0);
      body.animate!({ gait: state.gait, phase: 0, speed: state.speed, distance: state.distanceTravelled, time: t, overrides: state.joints });
      const low = new THREE.Box3().setFromObject(body.group, true).min.y;
      found.push({ who, t, low, y: state.position.y, heading: state.heading });
    }
  }
  return found;
}

describe('every motion of the library', () => {
  it.each(MOTION_PRESETS.map((preset) => [preset.id, preset] as const))('%s: on the floor, out of it, and facing the way they were placed', (presetId, { duration }) => {
    for (const who of PEOPLE) {
      for (const scale of SIZES) {
        const until = watched(duration);
        const doc = played([lasting(Math.ceil(until + 0.1)), person(who, scale), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: [who], presetId }]);
        const rig = mannequinRig(`person.${who}`);
        for (const { position, joints, time } of doc.scenes[0]!.blocking[0]!.tracks[0]!.marks) {
          // Flat on their back, it is the back that is down, and not the feet under it.
          if (position.y === 0 && (joints?.torsoX ?? 0) > 1.4) expect(Math.abs(drawnLows(rig, joints!).trunk) * scale, `${who}, size ${scale}, lying at ${time} s`).toBeLessThan(ASTRAY_M);
        }
        for (const { t, low, y, heading } of seen(doc, scale, until, 1 / 24)) {
          const when = `${who}, size ${scale}, at ${t.toFixed(2)} s`;
          expect(low, when).toBeGreaterThan(-ASTRAY_M);
          expect(heading, when).toBeCloseTo(HEADING, 2);
          if (y === 0) expect(low, when).toBeLessThan(ASTRAY_M);
        }
        if (who === 'man' && scale === 1) expect(buildLayoutShotReport(doc, 'sh1').problems).toEqual([]);
      }
    }
  });

  it.each(MOTION_PRESETS.map((preset) => [preset.id, preset] as const))('%s: from the mark before it to the mark after it', (presetId, { duration }) => {
    for (const who of PEOPLE) {
      for (const scale of SIZES) {
        // Cut short in the middle of it, and played to its end; then walked away from, and stood up out of.
        for (const [part, toX] of [[0.55, 2], [1, 0]] as const) {
          const ends = 2 + duration * part;
          const begun = playedOn([lasting(Math.max(3, ends)), person(who, scale), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: [who], presetId, startS: Math.max(2, 3 - duration * part) }]);
          const last = begun.doc.scenes[0]!.blocking[0]!.tracks[0]!.marks.at(-1)!;
          const next = last.time + 2 + (toX * scale) / 1.2;
          const { doc } = begun.then([lasting(Math.ceil(next)), { op: 'add_mark', shotId: 'sh1', entityId: who, mark: { time: next, x: last.position.x + toX * scale, z: last.position.z, gait: toX === 0 ? 'stand' : 'walk' } }]);
          for (const { t, low, y } of seen(doc, scale, next, 1 / 20)) {
            const when = `${who}, size ${scale}, ${part} of it, at ${t.toFixed(2)} s`;
            expect(low, when).toBeGreaterThan(-ASTRAY_M);
            if (y === 0) expect(low, when).toBeLessThan(ASTRAY_M);
          }
        }
      }
    }
  });

  it.each(MOTION_PRESETS.map(({ id }) => id))('%s: told to sit or lie down some time after it, they do it then', (presetId) => {
    const doc = played([lasting(12), person('man', 1), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['man'], presetId }]);
    const scene = doc.scenes[0]!;
    const { position } = scene.blocking[0]!.tracks[0]!.marks.at(-1)!;
    for (const gait of ['sit', 'lie', 'fall']) {
      const then = applyLayoutOps(doc, [lasting(20), { op: 'add_mark', shotId: 'sh1', entityId: 'man', mark: { time: 16, x: position.x, y: position.y, z: position.z, gait } }]);
      if (!then.ok) throw new Error(JSON.stringify(then.errors));
      const evaluator = new ShotEvaluator(then.doc.scenes[0]!, then.doc.scenes[0]!.shots[0]!);
      const at = (t: number) => evaluator.evaluate(t).entities.find((state) => state.entityId === 'man')!;
      expect([12.5, 14, 15.5, 15.9].map((t) => at(t).gait), gait).toEqual(['stand', 'stand', 'stand', 'stand']);
      // Whoever lies on their face already, and is told to lie or to fall, stays as they are.
      const { gait: does, joints } = at(16.5);
      expect(does === gait || (gait !== 'sit' && Math.abs(joints?.bodyPitch ?? 0) > 1), `${gait}, ${does}`).toBe(true);
    }
  });

  const moving = MOTION_PRESETS.filter((preset) => afterMotion(preset.id) === null && Math.abs(preset.keyframes.at(-1)!.move?.forward ?? 0) > 0.05);
  it('has motions that go somewhere', () => expect(moving.length).toBeGreaterThan(6));
  it.each(moving.map((preset) => preset.id))('%s: goes on from where it got to at each repeat', (presetId) => {
    const doc = played([lasting(12), person('man', 1), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['man'], presetId }]);
    const marks = doc.scenes[0]!.blocking[0]!.tracks[0]!.marks;
    // Where they are in its first pose, once for a play that ends in that pose as well.
    const begins = marks.filter((mark) => JSON.stringify(mark.joints) === JSON.stringify(marks[0]!.joints)).map((mark) => mark.position.x).filter((x, nth, all) => nth === 0 || Math.abs(x - all[nth - 1]!) > 0.01);
    expect(begins.length).toBeGreaterThan(2);
    const each = begins[1]! - begins[0]!;
    expect(Math.abs(each)).toBeGreaterThan(0.05);
    begins.forEach((x, nth) => expect(x).toBeCloseTo(each * nth, 2));
  });

  const once = MOTION_PRESETS.filter(({ id }) => afterMotion(id) !== null).map(({ id }) => id);
  it.each(once)('%s: is done once, and then they are where it left them until the shot ends', (presetId) => {
    const doc = played([lasting(12), person('man', 1), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['man'], presetId }]);
    const scene = doc.scenes[0]!;
    const evaluator = new ShotEvaluator(scene, scene.shots[0]!);
    const at = (t: number) => evaluator.evaluate(t).entities.find((state) => state.entityId === 'man')!;
    const done = scene.blocking[0]!.tracks[0]!.marks.at(-1)!.time;
    expect(done).toBeLessThan(4);
    const [then, end] = [at(done), at(12)];
    const pose = (state: typeof end) => Object.entries(state.joints ?? {}).filter(([, angle]) => Math.abs(angle) > 1e-9);
    expect([end.position, end.heading, pose(end)]).toEqual([then.position, then.heading, pose(then)]);
    expect(pose(end).length > 0).toBe(afterMotion(presetId) === 'stays');
    // No farther than the one step or leap of it, and up on the ledge they climbed.
    expect(Math.abs(end.position.x)).toBeLessThan(2.5);
    expect(end.position.y > 1).toBe(presetId === 'climb-up-ledge');
  });

  it('says so to an agent, for the ones that are', () => {
    const items = searchLayoutCatalogue({ kind: 'motions', limit: 1000, offset: 0 }).items;
    expect(items.filter((item) => item.plays === 'once').map((item) => item.id).sort()).toEqual([...once].sort());
    for (const goesOn of ['crawl', 'dive-roll', 'combat-roll', 'push-ups', 'swim-freestyle', 'jab-cross', 'groove-loop']) expect(once).not.toContain(goesOn);
  });

  it('begins in its first pose where there is no time to go into it', () => {
    for (const presetId of ['dragged-by-feet', 'crawl', 'push-ups', 'sit-ups', 'bow']) {
      for (const startS of [0.02, 0.05, 0.1, 0.2, 0.29]) {
        const doc = played([lasting(4), person('man', 2), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['man'], presetId, startS }]);
        for (const { t, low } of seen(doc, 2, 1, 1 / 48)) expect(low, `${presetId} from ${startS} s, at ${t.toFixed(2)} s`).toBeGreaterThan(-ASTRAY_M);
        const [first] = doc.scenes[0]!.blocking[0]!.tracks[0]!.marks;
        expect([first!.time, first!.keepFacing]).toEqual([0, true]);
      }
    }
  });

  it('lets forty people have the longest of them in a layout that can be stored', () => {
    const doc = (presetId: string, people: number) =>
      played([
        lasting(60),
        ...Array.from({ length: people }, (_, nth) => ({ ...person('man', 2), entityId: `p${nth}`, x: nth * 3 })),
        { op: 'apply_motion_preset', shotId: 'sh1', entityIds: Array.from({ length: people }, (_, nth) => `p${nth}`), presetId },
      ]);
    const heaviest = MOTION_PRESETS.map((preset) => ({ id: preset.id, bytes: layoutDocBytes(doc(preset.id, 1)) })).sort((a, b) => b.bytes - a.bytes)[0]!;
    expect(layoutDocBytes(doc(heaviest.id, 40))).toBeLessThan(LAYOUT_STORAGE_LIMITS.docBytes);
  });
});

describe('the poses of a routine', () => {
  const four = (scale: number, more: object = {}) => PEOPLE.map((who, nth) => person(who, scale, { x: nth * 1.5 * Math.max(1, scale), headingDeg: 0, ...more }));

  it.each(['hiphop', 'party', 'latin', 'mixed'])('a %s dance is on the floor and out of it', (style) => {
    for (const scale of SIZES) {
      for (const { who, t, low } of seen(played([lasting(16), ...four(scale), { op: 'choreograph_entities', shotId: 'sh1', kind: 'dance', entityIds: PEOPLE, style, seed: 2 }]), scale, 16, 1 / 12)) {
        expect(Math.abs(low), `${who}, size ${scale}, at ${t.toFixed(2)} s`).toBeLessThan(ASTRAY_M);
      }
    }
  });

  it('a chase puts nobody in the floor', () => {
    for (const scale of SIZES) {
      for (const { who, t, low } of seen(played([lasting(16), ...four(scale), { op: 'choreograph_entities', shotId: 'sh1', kind: 'chase', entityIds: PEOPLE, seed: 1 }]), scale, 16, 1 / 12)) {
        expect(low, `${who}, size ${scale}, at ${t.toFixed(2)} s`).toBeGreaterThan(-ASTRAY_M);
      }
    }
  });

  it('a long dance leaves marks free for what comes next', () => {
    for (const scale of [2, 4]) {
      for (let seed = 1; seed <= 6; seed++) {
        const doc = played([lasting(60), person('man', scale), person('elderly', scale, { x: 6 }), { op: 'choreograph_entities', shotId: 'sh1', kind: 'dance', entityIds: ['man', 'elderly'], seed }]);
        for (const { marks } of doc.scenes[0]!.blocking[0]!.tracks) expect(marks.length, `size ${scale}, seed ${seed}`).toBeLessThanOrEqual(LAYOUT_LIMITS.marksPerTrack - 20);
      }
    }
  });

  it('somebody on a stage dances up there', () => {
    const doc = played([person('man', 1, { y: 1.2 }), { op: 'choreograph_entities', shotId: 'sh1', kind: 'dance', entityIds: ['man'], seed: 1 }]);
    for (const { low } of seen(doc, 1, 6, 0.25)) expect(Math.abs(low - 1.2)).toBeLessThan(ASTRAY_M);
  });
});
