// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc, LayoutFilmCut } from '@/lib/layout-doc-limits';
import { buildLayoutHandoff, type LayoutHandoffModel } from '@/lib/layout-handoff';
import { buildLayoutFilmHandoff } from '@/lib/layout-handoff-film';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { LAYOUT_MOMENT_WEIGHT, type LayoutMomentProvider } from '@/lib/layout-handoff-moments';
import { LAYOUT_MOMENT_PROVIDERS } from '@/lib/layout-handoff-providers';
import { countWords } from '@/lib/layout-handoff-shorten';
import { applyLayoutOps } from '@/lib/layout-ops';

// What goes from a prompt with no room for all of it: figures before anything anybody does.
const MODELS = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models;
const on = (id: string): LayoutHandoffModel => layoutHandoffModel(MODELS.find((model) => model.id === id)!)!;
const MUSE = on('muse-video-2.0');
const best = (most: number, mostCharacters = 50_000): LayoutHandoffModel => ({ ...MUSE, wordsFor: () => ({ fewest: 1, most }), mostCharacters });

type Op = Record<string, unknown>;
const person = (id: string, x: number, z: number): Op => ({ op: 'add_entity', sceneId: 'sc1', entityId: id, assetId: 'person.man', x, z, label: id.toUpperCase() });
const walks = (id: string, x: number, z: number, toX: number, from: number, to: number): Op => ({ op: 'set_marks', shotId: 'sh1', entityId: id, marks: [{ time: 0, x, z, gait: 'stand' }, { time: from, x, z, gait: 'stand' }, { time: to, x: toX, z, gait: 'walk' }] });
const OPS: Op[] = [
  { op: 'update_shot', shotId: 'sh1', durationS: 8, notes: 'Four friends part at a crossing' },
  person('ana', -2, 0),
  person('bo', -0.8, -1),
  person('cy', 0.8, -2),
  person('di', 2, -5),
  walks('ana', -2, 0, -0.5, 1, 3),
  walks('bo', -0.8, -1, 0.8, 2, 4),
  walks('cy', 0.8, -2, 2.4, 3, 6),
  walks('di', 2, -5, -1, 4, 8),
  { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 0, y: 1.6, z: 8, panDeg: 0, tiltDeg: -3, focalLengthMm: 28 }, { time: 4, x: 0, y: 1.6, z: 8, panDeg: 0, tiltDeg: -3, focalLengthMm: 28 }, { time: 8, x: 0, y: 1.6, z: 6, panDeg: 8, tiltDeg: -3, focalLengthMm: 28 }] },
];
const doc = ((): LayoutDoc => {
  const result = applyLayoutOps(createLayoutDoc(), OPS);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
})();
const FILM: LayoutFilmCut[] = [{ shotId: 'sh1', from: 0, to: 3 }, { shotId: 'sh1', from: 3, to: 8 }];
const filmed: LayoutDoc = { ...doc, films: [{ id: 'fm1', name: 'Film', cuts: FILM }] };

const NAMES = ['ANA', 'BO', 'CY', 'DI'];
/** Which of the figures a prompt still has, in the order they go. */
const figures = (prompt: string) => ({
  lastFrame: /Last frame:/u.test(prompt),
  ends: /(?:and stops|still moving at the end,) (?:at|on|in|left|right)[^.]*% across/u.test(prompt),
  camera: /\d m\b|\d°|\d mm/u.test(prompt),
  frame: (prompt.match(/First frame:[^.]*\./gu) ?? []).reduce((all, frame) => all + (frame.match(/% across/gu)?.length ?? 0), 0),
});
const moves = (prompt: string) => NAMES.filter((name) => new RegExp(`${name} walks`, 'u').test(prompt)).length;

describe('a prompt with no room for all of it', () => {
  it('gives up the last frame, the ends of moves, the camera’s figures and the frame’s, in that order, and no move for as long as one of them stays', () => {
    const seen: string[] = [];
    for (let most = 340; most >= 20; most -= 4) {
      const { prompt, left_out: left } = buildLayoutHandoff(doc, 'sh1', best(most));
      const { lastFrame, ends, camera, frame } = figures(prompt);
      const state = [lastFrame, ends, camera, frame === 4, frame > 0].map(Number).join('');
      if (seen.at(-1) !== state) seen.push(state);
      if (moves(prompt) < 4) expect(state, prompt).toBe('00000');
      // What went is said, whatever it was.
      expect(left.some((line) => /how the last frame looks/iu.test(line))).toBe(!lastFrame);
      expect(left.filter((line) => / walks /u.test(line))).toHaveLength(4 - moves(prompt));
      expect(left.some((line) => /metres, degrees and lens/u.test(line))).toBe(!camera);
      // These never go.
      expect(prompt).toContain('Four friends part at a crossing');
      expect(prompt).toContain('The camera holds still until 4 s');
    }
    // Each of the states has the figures of the one before it but those that went next.
    expect(seen).toEqual(['11111', '01111', '00111', '00011', '00001', '00000']);
  });

  it('gives up a detail before any of its figures', () => {
    const detail: LayoutMomentProvider = { id: 'leaf', momentsOf: () => ({ moments: [{ atS: 5, lengthS: 0, who: null, weight: LAYOUT_MOMENT_WEIGHT.extra - 1, words: 'a leaf falls behind them all' }], missing: [] }) };
    const told = (most: number) => buildLayoutHandoff(doc, 'sh1', best(most), { providers: [...LAYOUT_MOMENT_PROVIDERS, detail] }).prompt;
    expect(told(5000)).toContain('a leaf falls');
    const whole = countWords(told(5000));
    const states: string[] = [];
    for (let most = whole; most >= 60; most -= 2) {
      const prompt = told(most);
      const state = [prompt.includes('a leaf falls'), Object.values(figures(prompt)).every(Boolean) && figures(prompt).frame === 4].map(Number).join('');
      if (states.at(-1) !== state) states.push(state);
    }
    // With all of them; without it alone; and only then without one of them.
    expect(states).toEqual(['11', '01', '00']);
  });

  it('says the same moves without where they end, and the camera’s without how far', () => {
    const { prompt } = buildLayoutHandoff(doc, 'sh1', best(95));
    expect(prompt).toMatch(/ s, ANA walks to the right, and stops\./u);
    expect(prompt).toMatch(/DI walks to the left\./u);
    expect(prompt).toMatch(/Then it slowly pushes forward, turns to the left, from 4 to 8 s\./u);
    expect(prompt).toMatch(/First frame: ANA on the left, from behind, head to toe; BO [^;%]*; CY/u);
  });

  it('keeps the figures of the two largest for longer', () => {
    const frames = Array.from({ length: 60 }, (_, index) => buildLayoutHandoff(doc, 'sh1', best(260 - index * 4)).prompt.match(/First frame:[^.]*\./u)![0]);
    const two = frames.find((frame) => frame.match(/% across/gu)?.length === 2)!;
    expect(two).toMatch(/ANA on the left \(\d+% across\)[^;]*height; BO [^;]*% across\)[^;]*height; CY [^;%]*; DI [^;%]*\./u);
  });

  it('does so for a film’s cuts together, and says of which shot', () => {
    const states = new Set<string>();
    for (let most = 420; most >= 40; most -= 10) {
      const { prompt, left_out: left, cuts } = buildLayoutFilmHandoff(filmed, 'fm1', best(most));
      const { lastFrame, ends, camera, frame } = figures(prompt);
      if (left.some((line) => / walks /u.test(line))) expect([lastFrame, ends, camera, frame > 0], prompt).toEqual([false, false, false, false]);
      if (!camera) expect(left.join(' ')).toMatch(/Shots 1 and 2: the metres, degrees and lens of the camera\./u);
      states.add([lastFrame, ends, camera, frame > 0].map(Number).join(''));
      expect(cuts.map(({ words }) => words).every((words) => prompt.includes(words))).toBe(true);
      for (const stays of ['Shot 1 (0-3 s)', 'Shot 2 (3-8 s)', 'Four friends part at a crossing', 'The camera holds still throughout this shot.']) expect(prompt).toContain(stays);
    }
    expect([...states]).toEqual(expect.arrayContaining(['1111', '0111', '0011', '0001', '0000']));
  });

  it('keeps the walk of somebody with no name while a figure stays, and lets it go before the walk of one who has', () => {
    const crowd = applyLayoutOps(createLayoutDoc(), OPS.map((op) => (op.op === 'add_entity' && op.entityId === 'cy' ? { ...op, label: undefined } : op)));
    if (!crowd.ok) throw new Error(JSON.stringify(crowd.errors));
    let went = 0;
    for (let most = 260; most >= 20; most -= 4) {
      const { prompt } = buildLayoutHandoff(crowd.doc, 'sh1', best(most));
      const { lastFrame, ends, camera, frame } = figures(prompt);
      if (/man walks/u.test(prompt)) continue;
      went++;
      expect([lastFrame, ends, camera, frame], prompt).toEqual([false, false, false, 0]);
    }
    expect(went).toBeGreaterThan(0);
    const first = Array.from({ length: 60 }, (_, index) => buildLayoutHandoff(crowd.doc, 'sh1', best(260 - index * 4)).left_out).find((left) => left.some((line) => / walks /u.test(line)))!;
    expect(first.filter((line) => / walks /u.test(line))).toEqual([expect.stringMatching(/man walks/u)]);
  });

  it('is held to the characters the provider takes, the figures first there too', () => {
    const whole = buildLayoutHandoff(doc, 'sh1', best(5000)).prompt;
    for (const share of [0.9, 0.7, 0.5]) {
      const most = Math.round(whole.length * share);
      const { prompt, does_not_fit: wrong } = buildLayoutHandoff(doc, 'sh1', best(5000, most));
      expect(prompt.length).toBeLessThanOrEqual(most);
      expect(wrong.join(' ')).not.toContain('characters');
      if (moves(prompt) < 4) expect(figures(prompt)).toMatchObject({ lastFrame: false, ends: false, camera: false, frame: 0 });
    }
  });

  it('changes nothing of one that fits', () => {
    const { prompt, left_out: left } = buildLayoutHandoff(doc, 'sh1', best(5000));
    expect(left).toEqual([]);
    expect(countWords(prompt)).toBeGreaterThan(150);
    expect(figures(prompt)).toEqual({ lastFrame: true, ends: true, camera: true, frame: 4 });
  });
});
