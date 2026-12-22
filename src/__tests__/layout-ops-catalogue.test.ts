// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_ASSET_IDS, LAYOUT_KIT_IDS, LAYOUT_LIMITS, type LayoutDoc } from '@/lib/layout-doc-limits';
import { layoutLegSpeed, validateLayoutDoc } from '@/lib/layout-doc-validator';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';
import { ACTION_PRESETS } from '@/vendor/blockout/engine/action-presets';
import { ASSET_CATALOG } from '@/vendor/blockout/engine/assets';
import { CAMERA_MOVE_PRESETS } from '@/vendor/blockout/engine/camera-moves';
import { buildRoutine, choreoEndings, choreoStyles } from '@/vendor/blockout/engine/choreography';
import { MOTION_PRESETS } from '@/vendor/blockout/engine/motions';

// Everything the engine can generate goes through an operation, and the document it leaves has to
// pass the same check as a hand-made one. The Phase 0 prototype tried one preset of each family.
// Trying all of them found two things about the engine's routine generators: they write marks past
// the end of the shot (a dance is a whole number of eight-count phrases), and a foot chase lays
// pose keyframes over its running path so that neighbouring marks sit metres apart, which the
// stricter speed rule refused outright. The operations now fit a routine to its shot
// (`fitRoutine` in layout-ops.ts); this sweep holds every asset, preset, move and routine to a
// valid document on a short, an ordinary and a long shot.

const DURATIONS = [2, 8, 30, 60];

function docOf(durationS: number): LayoutDoc {
  const result = applyLayoutOps(createLayoutDoc(), [{ op: 'update_shot', shotId: 'sh1', durationS }]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}

/** The operations applied to a fresh shot of that length, or the reasons they were refused. */
function attempt(durationS: number, ops: unknown[]): { doc: LayoutDoc | null; refused: string[] } {
  const result = applyLayoutOps(docOf(durationS), ops);
  if (!result.ok) return { doc: null, refused: result.errors.map((error) => `${error.path ?? ''}: ${error.message}`) };
  return { doc: result.doc, refused: [] };
}

const person = { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId: 'person.man', x: 0, z: 0, label: 'A' };
const latestMark = (doc: LayoutDoc): number =>
  Math.max(0, ...doc.scenes[0]!.blocking[0]!.tracks.flatMap((track) => track.marks.map((mark) => mark.time)));

describe('every asset of the catalogue', () => {
  it('can be placed, or set as the environment, and leaves a valid document', () => {
    expect(LAYOUT_ASSET_IDS.size).toBe(ASSET_CATALOG.length);
    const failed: string[] = [];
    for (const asset of ASSET_CATALOG) {
      const op = LAYOUT_KIT_IDS.has(asset.id)
        ? { op: 'set_environment', sceneId: 'sc1', kit: asset.id }
        : { op: 'add_entity', sceneId: 'sc1', entityId: 'thing', assetId: asset.id, x: 1, z: -2 };
      const { doc, refused } = attempt(8, [op]);
      if (!doc) {
        failed.push(`${asset.id}: ${refused.join('; ')}`);
        continue;
      }
      // The report reads every asset's size from the catalogue: it must come out as plain numbers.
      const text = JSON.stringify(buildLayoutShotReport(doc, 'sh1', { includeUnlabelled: true }));
      if (/null|NaN|Infinity/.test(text.replace(/"(aimLock|firstInFrameS|lastInFrameS)":null/g, ''))) {
        failed.push(`${asset.id}: the report holds a number that is not finite`);
      }
    }
    expect(failed).toEqual([]);
  });
});

describe('every motion preset', () => {
  it.each(DURATIONS)('applies to a person on a %i s shot, inside the shot', (durationS) => {
    const failed: string[] = [];
    for (const preset of MOTION_PRESETS) {
      const { doc, refused } = attempt(durationS, [
        person,
        { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId: preset.id },
      ]);
      if (!doc) failed.push(`${preset.id}: ${refused[0]}`);
      else if (latestMark(doc) > durationS + 1e-6) failed.push(`${preset.id}: a mark at ${latestMark(doc)} s`);
    }
    expect(failed).toEqual([]);
  });
});

describe('every action path', () => {
  // A path is written for a kind of thing: a plane's take-off roll is not something a person can
  // run. Each is tried on the first asset its own description suggests that the catalogue has.
  const suited = (suggested: string[]): string => suggested.find((id) => LAYOUT_ASSET_IDS.has(id)) ?? 'vehicle.sedan';

  it.each([8, 30, 60])('applies to the asset it is written for on a %i s shot', (durationS) => {
    const failed: string[] = [];
    for (const preset of ACTION_PRESETS) {
      const assetId = suited(preset.suggestedAssets);
      const { doc, refused } = attempt(durationS, [
        { op: 'add_entity', sceneId: 'sc1', entityId: 'a', assetId, x: 0, z: 0 },
        { op: 'apply_action_preset', shotId: 'sh1', entityId: 'a', presetId: preset.id },
      ]);
      if (!doc) failed.push(`${preset.id} on ${assetId}: ${refused[0]}`);
      else if (latestMark(doc) > durationS + 1e-6) failed.push(`${preset.id}: a mark at ${latestMark(doc)} s`);
    }
    expect(failed).toEqual([]);
  });

  it("is refused for an asset that cannot move that fast: a person on a plane's banked circle", () => {
    const { refused } = attempt(8, [
      person,
      { op: 'apply_action_preset', shotId: 'sh1', entityId: 'a', presetId: 'plane-banked-circle' },
    ]);
    expect(refused.some((line) => /over the 13\.5 m\/s this asset can do/.test(line))).toBe(true);
  });
});

describe('every camera move', () => {
  it.each(DURATIONS)('applies around a still subject and a walking one on a %i s shot', (durationS) => {
    const failed: string[] = [];
    const walk = {
      op: 'add_mark',
      shotId: 'sh1',
      entityId: 'a',
      mark: { time: durationS, x: durationS / 2, z: -2, gait: 'walk' },
    };
    for (const preset of CAMERA_MOVE_PRESETS) {
      const move = { op: 'apply_camera_move', shotId: 'sh1', presetId: preset.id, subjectId: 'a' };
      const cases: [string, unknown[]][] = [
        ['still', [person, move]],
        ['walking', [person, walk, move]],
      ];
      for (const [name, ops] of cases) {
        const { doc, refused } = attempt(durationS, ops);
        if (!doc) {
          failed.push(`${preset.id} (${name}): ${refused[0]}`);
          continue;
        }
        const camera = doc.scenes[0]!.shots[0]!.camera;
        if (camera.marks.length < 2) failed.push(`${preset.id} (${name}): ${camera.marks.length} keys`);
        if ((camera.trackEntityId === 'a') !== preset.track) failed.push(`${preset.id} (${name}): aim lock`);
        // A move that follows its subject has nowhere to go while the subject stands still.
        if (name === 'walking' && !buildLayoutShotReport(doc, 'sh1').camera.moved) {
          failed.push(`${preset.id} (${name}): the camera does not move`);
        }
      }
    }
    expect(failed).toEqual([]);
  });
});

describe('every routine', () => {
  const sizes = { dance: [1, 8, 40], fight: [2, 3, 8], chase: [2, 3, 6] } as const;
  const kinds = ['dance', 'fight', 'chase'] as const;

  it.each(DURATIONS)('of every kind, style, ending and size stages on a %i s shot, inside the shot', (durationS) => {
    const failed: string[] = [];
    let staged = 0;
    for (const kind of kinds) {
      for (const style of [undefined, ...choreoStyles(kind).map((choice) => choice.id)]) {
        for (const ending of [undefined, ...choreoEndings(kind).map((choice) => choice.id)]) {
          for (const performers of sizes[kind]) {
            const op = {
              op: 'stage_routine',
              shotId: 'sh1',
              kind,
              performers,
              idPrefix: 'r',
              x: 0,
              z: 0,
              seed: performers,
              ...(style ? { style } : {}),
              ...(ending ? { ending } : {}),
              ...(kind === 'dance'
                ? { formationChange: true, canon: performers === 8, mirror: performers === 40 }
                : {}),
            };
            const name = `${kind} ${style ?? '-'} ${ending ?? '-'} x${performers}`;
            const { doc, refused } = attempt(durationS, [op]);
            staged++;
            if (!doc) failed.push(`${name}: ${refused[0]}`);
            else if (doc.scenes[0]!.entities.length !== performers)
              failed.push(`${name}: ${doc.scenes[0]!.entities.length} performers`);
            else if (latestMark(doc) > durationS + 1e-6) failed.push(`${name}: a mark at ${latestMark(doc)} s`);
            else {
              // On a shot shorter than a phrase a performer whose part starts later stands still.
              const tracks = doc.scenes[0]!.blocking[0]!.tracks.length;
              if (durationS >= 8 ? tracks !== performers : tracks < 1)
                failed.push(`${name}: ${tracks} of ${performers} have marks`);
            }
          }
        }
      }
    }
    expect(failed).toEqual([]);
    expect(staged).toBe(5 * 2 * 3 + 4 * 3 * 3 + 2 * 3 * 3);
  });

  it.each(DURATIONS)('a car chase of either style and size stages on a %i s shot', (durationS) => {
    for (const style of ['straight', 'weaving']) {
      for (const performers of [2, 12]) {
        const { doc, refused } = attempt(durationS, [
          { op: 'stage_routine', shotId: 'sh1', kind: 'car_chase', performers, idPrefix: 'c', x: 0, z: 0, style },
        ]);
        expect(refused).toEqual([]);
        expect(doc!.scenes[0]!.entities).toHaveLength(performers);
      }
    }
  });

  it('gives existing people the routine too, fitted the same way', () => {
    const people = ['a', 'b', 'c'].map((entityId, i) => ({ ...person, entityId, x: i * 1.5, label: entityId }));
    for (const kind of kinds) {
      const { doc, refused } = attempt(4, [
        ...people,
        { op: 'choreograph_entities', shotId: 'sh1', entityIds: ['a', 'b', 'c'], kind, seed: 3 },
      ]);
      expect(refused).toEqual([]);
      expect(latestMark(doc!)).toBeLessThanOrEqual(4);
      expect(doc!.scenes[0]!.blocking[0]!.tracks).toHaveLength(3);
    }
  });

  it('leaves out the marks a generator writes past the end of the shot', () => {
    // An eight-count phrase at the default 116 bpm is 4.1 s: on a 2 s shot most of it is past the end.
    const generated = buildRoutine(
      { kind: 'dance', performers: 1, durationS: 2, seed: 1 },
      { origin: { x: 0, z: 0, heading: 0 } },
    );
    expect(Math.max(...generated[0]!.marks.map((mark) => mark.time))).toBeGreaterThan(2);
    const { doc } = attempt(2, [
      { op: 'stage_routine', shotId: 'sh1', kind: 'dance', performers: 1, idPrefix: 'r', x: 0, z: 0, seed: 1 },
    ]);
    const kept = doc!.scenes[0]!.blocking[0]!.tracks[0]!.marks;
    expect(Math.max(...kept.map((mark) => mark.time))).toBeLessThanOrEqual(2);
    expect(kept.length).toBeGreaterThan(1);
    expect(kept.length).toBeLessThan(generated[0]!.marks.length);
  });

  it('leaves out the marks of a foot chase its runner could not reach, and keeps the chase', () => {
    const origin = { origin: { x: 0, z: 0, heading: 0 } };
    const generated = buildRoutine({ kind: 'chase', performers: 2, durationS: 8, seed: 1 }, origin);
    const jumps = (marks: { time: number; hold: number; position: { x: number; y: number; z: number } }[]): number =>
      marks.filter((mark, i) => i > 0 && layoutLegSpeed('person.man', marks[i - 1]!, mark).tooFast).length;
    // The engine's own output: marks metres apart a few hundredths of a second from each other.
    expect(jumps([...generated[0]!.marks].sort((a, b) => a.time - b.time))).toBeGreaterThan(0);

    const { doc } = attempt(8, [
      { op: 'stage_routine', shotId: 'sh1', kind: 'chase', performers: 2, idPrefix: 'r', x: 0, z: 0, seed: 1 },
    ]);
    const tracks = doc!.scenes[0]!.blocking[0]!.tracks;
    for (const track of tracks) expect(jumps(track.marks)).toBe(0);
    // Most of each runner's marks are still there, and the chase still covers ground to the end.
    expect(tracks[0]!.marks.length).toBeGreaterThanOrEqual(generated[0]!.marks.length * 0.7);
    const runner = tracks[0]!.marks;
    const covered = Math.hypot(
      runner.at(-1)!.position.x - runner[0]!.position.x,
      runner.at(-1)!.position.z - runner[0]!.position.z,
    );
    expect(covered).toBeGreaterThan(20);
    expect(runner.at(-1)!.time).toBeGreaterThan(7);
    expect(validateLayoutDoc(doc)).toEqual([]);
  });

  it('measures speed over a quarter second, so a shift of weight between two close pose marks is not a sprint', () => {
    const still = { time: 1, hold: 0, position: { x: 0, y: 0, z: 0 } };
    const shifted = { time: 1.008, hold: 0, position: { x: 0.14, y: 0, z: 0 } };
    const leg = layoutLegSpeed('person.man', still, shifted);
    expect(leg.impliedMs).toBeGreaterThan(13.5);
    expect(leg.tooFast).toBe(false);
    // The most a person can jump between two marks, however close in time: 13.5 m/s x 0.25 s.
    const reach = 1.5 * 9 * LAYOUT_LIMITS.speedWindowS;
    expect(layoutLegSpeed('person.man', still, { ...shifted, position: { x: reach - 0.01, y: 0, z: 0 } }).tooFast).toBe(
      false,
    );
    expect(layoutLegSpeed('person.man', still, { ...shifted, position: { x: reach + 0.01, y: 0, z: 0 } }).tooFast).toBe(
      true,
    );
  });
});
