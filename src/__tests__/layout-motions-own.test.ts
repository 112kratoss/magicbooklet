// @vitest-environment node
import * as THREE from 'three';
import { describe, expect, it } from 'vitest';

import { viewLayout } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { buildAsset } from '@/vendor/blockout/viewport/builders';

// Three motions of the library that are written again in layout-motions-own.ts, looked at as the
// studio draws them: every part of the body, thirty times a second, the poses between the marks too.

const HEADING_DEG = -90;
const FRAME_S = 1 / 30;

function played(presetId: string, durationS: number, assetId = 'person.man', more: object = {}): LayoutDoc {
  const result = applyLayoutOps(createLayoutDoc(), [
    { op: 'update_shot', shotId: 'sh1', durationS },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId, x: 0, z: 0, headingDeg: HEADING_DEG, ...more },
    { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId },
  ]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}

/** What is drawn at each moment: the lowest and the highest of it, and where the body is. */
function seen(doc: LayoutDoc, untilS: number) {
  const scene = doc.scenes[0]!;
  const evaluator = new ShotEvaluator(scene, scene.shots[0]!);
  const body = buildAsset(scene.entities[0]!.assetId);
  return Array.from({ length: Math.floor(untilS / FRAME_S) + 1 }, (_, frame) => {
    const state = evaluator.evaluate(frame * FRAME_S).entities[0]!;
    body.group.position.set(state.position.x, state.position.y, state.position.z);
    body.group.rotation.y = state.heading;
    body.animate!({ gait: state.gait, phase: (state.distanceTravelled / 1.5) % 1, speed: state.speed, distance: state.distanceTravelled, time: frame * FRAME_S, overrides: state.joints });
    const { min, max } = new THREE.Box3().setFromObject(body.group, true);
    return { t: frame * FRAME_S, low: min.y, high: max.y, x: state.position.x, heading: state.heading };
  });
}

const LASTS = { 'crawl-fast-military': 1.4, 'slide-under': 1.3, 'low-sweep': 1.1 } as const;
const IDS = Object.keys(LASTS) as (keyof typeof LASTS)[];

describe('a motion written again', () => {
  it.each(IDS.flatMap((id) => ['man', 'woman', 'child', 'elderly'].map((who) => [id, who] as const)))('%s, %s: on the floor all the way through, and never in it', (id, who) => {
    for (const { t, low } of seen(played(id, 4, `person.${who}`), LASTS[id])) {
      expect(low, `at ${t}`).toBeGreaterThan(-0.04);
      expect(low, `at ${t}`).toBeLessThan(0.04);
    }
  });

  it('crawls low, the way they face, and goes on instead of starting over', () => {
    const doc = played('crawl-fast-military', 9);
    const frames = seen(doc, 8.4);
    for (const { t, high } of frames) expect(high, `at ${t}`).toBeLessThan(0.8);
    // Ahead at every moment, and a crawl's length for each time it is played.
    for (const [index, { t, x, heading }] of frames.entries()) {
      expect(heading, `at ${t}`).toBeCloseTo((HEADING_DEG * Math.PI) / 180);
      if (index > 0) expect(x, `at ${t}`).toBeGreaterThan(frames[index - 1]!.x);
    }
    expect(frames.at(-1)!.x).toBeCloseTo(1.2 * 6, 1);
    // A child's is shorter, as their legs are.
    expect(seen(played('crawl-fast-military', 4, 'person.child'), 1.4).at(-1)!.x).toBeLessThan(1);
  });

  it('slides feet first, low enough to go under a table', () => {
    const under = seen(played('slide-under', 4), 1.3).filter(({ t }) => t > 0.45 && t < 0.8);
    for (const { t, high } of under) expect(high, `at ${t}`).toBeLessThan(0.8);
    expect(under.at(-1)!.x - under[0]!.x).toBeGreaterThan(0.4);
  });

  it('takes the leg that sweeps round in front, low, with the other foot under them', () => {
    const doc = played('low-sweep', 4);
    const scene = doc.scenes[0]!;
    const evaluator = new ShotEvaluator(scene, scene.shots[0]!);
    const sideways = [0.35, 0.48, 0.6, 0.7].map((t) => evaluator.evaluate(t).entities[0]!.joints!.hipRZ ?? 0);
    expect(sideways).toEqual([...sideways].sort((a, b) => a - b));
    expect(sideways[0]).toBeLessThan(-1);
    expect(sideways.at(-1)).toBeGreaterThan(0.3);
  });

  it('makes a layout that is whole, that nothing is wrong with, and that an agent is not told is a fight', () => {
    for (const id of IDS) {
      const doc = played(id, 6);
      expect(validateLayoutDoc(doc), id).toEqual([]);
      expect(buildLayoutShotReport(doc, 'sh1').problems, id).toEqual([]);
      const told = JSON.stringify(viewLayout(doc));
      expect(told).toContain('"posed":true');
      expect(told).not.toContain('"fight":true');
    }
  });

  it('plays from where it is told to, and stops with its track full', () => {
    const late = applyLayoutOps(played('low-sweep', 4), [{ op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId: 'crawl-fast-military', startS: 2 }]);
    if (!late.ok) throw new Error(JSON.stringify(late.errors));
    const frames = seen(late.doc, 3.4);
    expect(frames.find(({ x }) => x > 0.05)!.t).toBeGreaterThan(2);
    for (const id of IDS) expect(played(id, 60).scenes[0]!.blocking[0]!.tracks[0]!.marks.length).toBeLessThan(200);
  });
});
