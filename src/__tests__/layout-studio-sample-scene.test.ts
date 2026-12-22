// @vitest-environment node
import { describe, expect, it } from 'vitest';

import {
  buildSampleLayout,
  SAMPLE_LAYOUT_SCENE_ID,
  SAMPLE_LAYOUT_SHOT_ID,
  SAMPLE_LAYOUT_TITLE,
} from '@/lib/layout-studio-sample-scene';
import { LAYOUT_SUBJECT_COLOURS } from '@/lib/layout-subject-colours';
import { ASSET_CATALOG } from '@/vendor/blockout/engine/assets';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { validateProject } from '@/vendor/blockout/engine/schema';

describe('the layout the studio opens on', () => {
  it('is the same document every time it is built', () => {
    // No clock and no random number: the engine's own createProject uses both for ids and a seed.
    expect(JSON.stringify(buildSampleLayout())).toBe(JSON.stringify(buildSampleLayout()));
  });

  it('is a document the engine accepts', () => {
    expect(validateProject(buildSampleLayout())).toEqual([]);
  });

  it('holds a set, two labelled people and a car, every one an asset the engine has', () => {
    const doc = buildSampleLayout();
    expect(doc.name).toBe(SAMPLE_LAYOUT_TITLE);
    const scene = doc.scenes[0];
    expect(scene.id).toBe(SAMPLE_LAYOUT_SCENE_ID);
    expect(scene.shots[0].id).toBe(SAMPLE_LAYOUT_SHOT_ID);
    const known = new Set(ASSET_CATALOG.map((asset) => asset.id));
    expect(scene.entities.map((entity) => entity.assetId).filter((id) => !known.has(id))).toEqual([]);
    expect(scene.entities.map((entity) => entity.id)).toEqual(['scene-1-kit', 'amara', 'kenji', 'car']);
    expect(scene.entities.filter((entity) => entity.label).map((entity) => entity.label!.text)).toEqual(['AMARA', 'KENJI']);
  });

  it('labels its people in two of the fixed subject colours', () => {
    const colours = buildSampleLayout()
      .scenes[0].entities.filter((entity) => entity.label)
      .map((entity) => entity.label!.color);
    expect(new Set(colours).size).toBe(2);
    const allowed = LAYOUT_SUBJECT_COLOURS.map((colour) => colour.hex);
    expect(colours.every((colour) => allowed.includes(colour))).toBe(true);
  });

  it('keeps the eight subject colours distinct', () => {
    expect(LAYOUT_SUBJECT_COLOURS).toHaveLength(8);
    expect(new Set(LAYOUT_SUBJECT_COLOURS.map((colour) => colour.id)).size).toBe(8);
    expect(new Set(LAYOUT_SUBJECT_COLOURS.map((colour) => colour.hex)).size).toBe(8);
    expect(LAYOUT_SUBJECT_COLOURS.every((colour) => /^#[0-9a-f]{6}$/.test(colour.hex))).toBe(true);
  });

  it('moves: the walker walks, the car passes and the camera travels', () => {
    const doc = buildSampleLayout();
    const scene = doc.scenes[0];
    const shot = scene.shots[0];
    const evaluator = new ShotEvaluator(scene, shot);
    const at = (time: number, id: string) => evaluator.evaluate(time).entities.find((entity) => entity.entityId === id)!.position;
    expect(Math.abs(at(5, 'amara').z - at(0, 'amara').z)).toBeGreaterThan(5);
    expect(Math.abs(at(5.2, 'car').z - at(0, 'car').z)).toBeGreaterThan(20);
    expect(at(shot.duration, 'kenji')).toEqual(at(0, 'kenji'));
    const start = evaluator.evaluate(0).camera.position;
    const end = evaluator.evaluate(shot.duration).camera.position;
    expect(Math.hypot(end.x - start.x, end.z - start.z)).toBeGreaterThan(1);
    expect(shot.camera.marks.length).toBeGreaterThan(1);
    // Every key and mark is inside the shot.
    const times = [...shot.camera.marks, ...scene.blocking[0].tracks.flatMap((track) => track.marks)].map((mark) => mark.time);
    expect(times.every((time) => time >= 0 && time <= shot.duration)).toBe(true);
  });

  it('gives every id by hand, so nothing in it came from the clock', () => {
    const doc = buildSampleLayout();
    const scene = doc.scenes[0];
    const ids = [
      doc.id,
      scene.id,
      ...scene.entities.map((entity) => entity.id),
      ...scene.blocking.flatMap((take) => [take.id, ...take.tracks.flatMap((track) => track.marks.map((mark) => mark.id))]),
      ...scene.shots.flatMap((shot) => [shot.id, ...shot.camera.marks.map((mark) => mark.id)]),
    ];
    expect(new Set(ids).size).toBe(ids.length);
    // The engine's own ids end in a time stamp and random letters.
    expect(ids.every((id) => /^[a-z][a-z0-9.-]*$/.test(id))).toBe(true);
    // The camera's seed comes from the shot's id: the same number every time the sample is built.
    expect(buildSampleLayout().scenes[0].shots[0].camera.seed).toBe(scene.shots[0].camera.seed);
  });
});
