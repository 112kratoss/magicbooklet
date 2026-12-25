import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import {
  FILM_SPEEDS,
  filmOfEveryShot,
  filmOfLength,
  filmSpeed,
  filmSpeedOf,
  nextLayoutId,
  nextShotName,
  selectedCutIn,
  trimmedCut,
  withCutAdded,
  withCutChanged,
  withCutMoved,
  withCutRemoved,
} from '@/lib/layout-film-edit';
import { filmCutSeconds, planLayoutFilm } from '@/lib/layout-film-frames';
import { applyLayoutOps } from '@/lib/layout-ops';

const apply = (doc: LayoutDoc, ...ops: object[]): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const three = () => apply(createLayoutDoc(), { op: 'create_shot', sceneId: 'sc1', shotId: 'b' }, { op: 'create_scene', sceneId: 'sc2', shotId: 'c' });
const windows = (doc: LayoutDoc) => doc.films![0]!.cuts.map((cut) => [cut.shotId, cut.from, cut.to]);

describe('what the film strip does to a film', () => {
  it('cuts every shot together with the action running on through the shots of a scene', () => {
    const doc = apply(three(), filmOfEveryShot(three(), 'Film').op);
    expect(windows(doc)).toEqual([['sh1', 0, 4], ['b', 4, 8], ['c', 0, 8]]);
    expect(doc.films![0]).toMatchObject({ id: 'film-1', name: 'Film' });
  });

  it('adds, moves, changes and removes a cut with the rest of the film as it was', () => {
    let doc = apply(three(), filmOfEveryShot(three(), 'Film').op);
    doc = apply(doc, withCutChanged(doc.films![0]!, 1, { in: { kind: 'dissolve', s: 0.5 }, speed: 0.5 }));
    doc = apply(doc, withCutAdded(doc, doc.films![0]!, { id: 'c', duration: 8, fps: 24 }, 0)!.op);
    expect(windows(doc)).toEqual([['sh1', 0, 4], ['c', 0, 8], ['b', 4, 8], ['c', 0, 8]]);
    expect(doc.films![0]!.cuts[2]).toMatchObject({ in: { kind: 'dissolve', s: 0.5 }, speed: [{ at: 4, rate: 0.5 }] });
    // Put first, it has nothing to dissolve from.
    doc = apply(doc, withCutMoved(doc.films![0]!, 2, 0));
    expect(doc.films![0]!.cuts[0]).toEqual({ shotId: 'b', from: 4, to: 8, speed: [{ at: 4, rate: 0.5 }] });
    doc = apply(doc, withCutChanged(doc.films![0]!, 0, { speed: null, fromS: 5 }));
    expect(doc.films![0]!.cuts[0]).toEqual({ shotId: 'b', from: 5, to: 8 });
    for (let left = 4; left > 0; left--) doc = apply(doc, withCutRemoved(doc.films![0]!, 0));
    // With no cut left there is no film.
    expect(doc.films).toBeUndefined();
  });

  // Review of the film (S3). Shots that add up to more than a film holds had "Make a film" refused,
  // with nothing in the studio to make another.
  it('is always made: as much of the shots, in order, as a film holds, and it says what it left out', () => {
    const long = (...durations: number[]) =>
      apply(
        createLayoutDoc(),
        ...durations.slice(1).map((_, i) => ({ op: 'create_scene', sceneId: `s${i + 2}`, shotId: `x${i + 2}` })),
        ...durations.map((durationS, i) => ({ op: 'update_shot', shotId: i === 0 ? 'sh1' : `x${i + 1}`, durationS })),
      );
    const doc = long(7, 30, 30, 10);
    const made = filmOfEveryShot(doc, 'Film');
    expect(windows(apply(doc, made.op))).toEqual([['sh1', 0, 7], ['x2', 0, 30], ['x3', 0, 23]]);
    const names = doc.scenes.map((scene) => scene.shots[0]!.name);
    expect(made).toMatchObject({ cutShort: names[2], leftOut: [names[3]] });
    expect(filmOfEveryShot(long(30, 30), 'Film')).toMatchObject({ cutShort: null, leftOut: [] });
    // The most shots a scene has over the least it lasts: a frame of each.
    let many = apply(createLayoutDoc(), { op: 'update_shot', shotId: 'sh1', durationS: 0.5 });
    for (let i = 0; i < 11; i++) many = apply(many, { op: 'create_shot', sceneId: 'sc1', shotId: `m${i}`, durationS: 0.5 });
    expect(apply(many, filmOfEveryShot(many, 'Film').op).films![0]!.cuts).toHaveLength(12);
  });

  it('adds as much of a shot as there is room for, and nothing to a film that is full', () => {
    const film = (cuts: object[], more = {}) => apply(three(), { op: 'update_shot', shotId: 'c', durationS: 30 }, { op: 'set_film', filmId: 'f', name: 'F', cuts, ...more });
    const add = (doc: LayoutDoc) => withCutAdded(doc, doc.films![0]!, { id: 'sh1', duration: 8, fps: 24 });
    const doc = film([{ shotId: 'c' }, { shotId: 'c', toS: 24 }]);
    expect(add(doc)!.cutShort).toBe(true);
    const full = apply(doc, add(doc)!.op);
    expect(windows(full).at(-1)).toEqual(['sh1', 0, 6]);
    expect(planLayoutFilm(full, full.films![0]!)!.durationS).toBe(60);
    expect(add(full)).toBeNull();
    // Nor a cut too short for the fade that would be laid over its end.
    expect(add(film([{ shotId: 'c' }, { shotId: 'c', toS: 29.5 }], { fadeOutS: 1 }))).toBeNull();
    expect(add(film([{ shotId: 'c' }, { shotId: 'c', toS: 29.5 }]))!.op.cuts.at(-1)!.toS).toBe(0.5);
  });

  it('knows where the selected cut went: with it, or nowhere, and never on to another', () => {
    const doc = apply(three(), filmOfEveryShot(three(), 'Film').op);
    const film = doc.films![0]!;
    const at = (index: number) => ({ filmId: film.id, index });
    expect(selectedCutIn(doc, apply(doc, withCutMoved(film, 0, 2)), at(0))).toEqual(at(2));
    expect(selectedCutIn(doc, apply(doc, withCutChanged(film, 1, { fromS: 5 })), at(1))).toEqual(at(1));
    expect(selectedCutIn(doc, apply(doc, withCutRemoved(film, 1)), at(1))).toBeNull();
    expect(selectedCutIn(doc, apply(doc, withCutRemoved(film, 0)), at(1))).toEqual(at(0));
    expect(selectedCutIn(doc, three(), at(1))).toBeNull();
    expect(selectedCutIn(doc, doc, null)).toBeNull();
  });

  it('trims by the film, not the shot: a slowed cut gives up less of its shot, on a frame and never all of it', () => {
    const doc = three();
    const cut = { shotId: 'b', from: 2, to: 6 };
    expect(trimmedCut(doc, cut, 'to', -1)).toEqual({ toS: 5 });
    expect(trimmedCut(doc, { ...cut, speed: [{ at: 2, rate: 0.5 }] }, 'to', -1)).toEqual({ toS: 5.5 });
    expect(trimmedCut(doc, cut, 'from', 0.51)).toEqual({ fromS: 2.5 });
    expect(trimmedCut(doc, cut, 'to', 99)).toEqual({ toS: 8 });
    expect(trimmedCut(doc, cut, 'from', -99)).toEqual({ fromS: 0 });
    expect(trimmedCut(doc, cut, 'from', 99)).toEqual({ fromS: 5.958 });
    expect(trimmedCut(doc, cut, 'to', -99)).toEqual({ toS: 2.042 });
  });

  it('makes a film a whole number of seconds by where its last cut stops, slowed or not, and not where that cut has too little', () => {
    const film = (...cuts: object[]) => apply(three(), { op: 'set_film', filmId: 'f', name: 'Film', cuts });
    const made = (doc: LayoutDoc, seconds: number) => {
      const op = filmOfLength(doc, doc.films![0]!, seconds);
      return op && planLayoutFilm(apply(doc, op), apply(doc, op).films![0]!)!;
    };
    const odd = film({ shotId: 'sh1', toS: 2.3 }, { shotId: 'b', fromS: 2.3, toS: 6.11, in: { kind: 'dissolve', s: 0.5 }, speed: [{ atS: 3, rate: 1 }, { atS: 4, rate: 0.3 }] });
    for (const seconds of [4, 6, 7, 10]) {
      const plan = made(odd, seconds)!;
      expect([plan.durationS, plan.frameCount], `${seconds} s`).toEqual([seconds, seconds * 24]);
      expect(plan.cuts[0]).toMatchObject({ from: 0, to: 2.3 });
    }
    // The shot ends at 8 s, and a cut is never shorter than what it comes in with.
    expect(made(odd, 20)).toBeNull();
    expect(made(odd, 2)).toBeNull();
    expect(made(film({ shotId: 'sh1', toS: 5.4 }), 5)!.cuts[0]!.to).toBe(5);
  });

  it('knows a named speed again once it is stored, and leaves one set point by point alone', () => {
    let doc = apply(three(), filmOfEveryShot(three(), 'Film').op);
    for (const name of FILM_SPEEDS) {
      doc = apply(doc, withCutChanged(doc.films![0]!, 1, { speed: filmSpeed(name, doc.films![0]!.cuts[1]!) }));
      expect(filmSpeedOf(doc.films![0]!.cuts[1]!)).toBe(name);
    }
    // The slow stretch makes the four seconds of the shot last longer on screen.
    expect(filmCutSeconds(doc.films![0]!.cuts[1]!)).toBeGreaterThan(6);
    expect(filmSpeedOf({ shotId: 'b', from: 0, to: 2, speed: [{ at: 0, rate: 0.7 }] })).toBe('own');
    expect(filmSpeedOf({ shotId: 'b', from: 0, to: 2, speed: [{ at: 0, rate: 1 }, { at: 1, rate: 0.5 }] })).toBe('own');
  });

  it('names what is new by the first number or letter that is free', () => {
    const doc = three();
    expect(nextLayoutId(doc, 'shot')).toBe('shot-1');
    expect(nextLayoutId(apply(doc, { op: 'create_shot', sceneId: 'sc1', shotId: 'shot-1' }), 'shot')).toBe('shot-2');
    expect(nextShotName(doc.scenes[0]!)).toBe('1C');
    expect(nextShotName(apply(doc, { op: 'delete_shot', shotId: 'sh1' }).scenes[0]!)).toBe('1A');
  });
});
