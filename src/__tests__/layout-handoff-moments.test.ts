// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { movementMoments } from '@/lib/layout-handoff-movement';
import { LAYOUT_MOMENT_PROVIDERS } from '@/lib/layout-handoff-providers';
import { acrossWords, placeWords, tallWords, viewLayoutShot } from '@/lib/layout-handoff-view';
import { applyLayoutOps } from '@/lib/layout-ops';

// What marks put into a prompt's ACTION. The camera stands at z 10 and looks along -Z, so +X is the
// right of the picture and a larger z is nearer to us.
const build = (ops: unknown[]): LayoutDoc => {
  const result = applyLayoutOps(createLayoutDoc(), [
    { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.5, z: 10, panDeg: 0, tiltDeg: 0, focalLengthMm: 24 } },
    ...ops,
  ]);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const put = (entityId: string, assetId: string, x: number, z: number, extra = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, ...extra });
const marks = (entityId: string, list: unknown[]) => ({ op: 'set_marks', shotId: 'sh1', entityId, marks: list });
const moments = (ops: unknown[], withNumbers = true) => movementMoments.momentsOf({ view: viewLayoutShot(build(ops), 'sh1'), withNumbers, footwork: [] }).moments;

describe('the moments of marks', () => {
  it('say who goes where, seen from the camera, with the time beside the words and never in them', () => {
    const [walk, ...rest] = moments([
      put('ana', 'person.woman', -3, 0, { label: 'ANA' }),
      marks('ana', [{ time: 1, x: -3, z: 0, gait: 'stand' }, { time: 5, x: 2, z: 0, gait: 'walk' }]),
    ]);
    expect(rest).toEqual([]);
    expect(walk!.who).toBe('ana');
    expect(walk!.atS).toBeCloseTo(1, 0);
    expect(walk!.atS + walk!.lengthS).toBeCloseTo(5, 0);
    expect(walk!.words).toMatch(/^ANA walks to the right, and stops on the right \(\d\d% across\), head to toe, about /u);
  });

  it('say how large a mover is when it stops, and whether it is whole or what cuts it', () => {
    const drive = (x: number, z: number) =>
      moments([put('cab', 'vehicle.sedan', x, -40, { headingDeg: 180, label: 'CAB' }), marks('cab', [{ time: 0, x, z: -40 }, { time: 6, x, z }])])[0]!.words;
    expect(drive(0, -10)).toMatch(/and stops in the centre \(50% across\), about a (tenth|fifth) of the frame's height, whole in frame$/u);
    expect(drive(-2.8, 2)).toMatch(/and stops on the left \(\d\d% across\), about a \w+ of the frame's height, cut by the left edge$/u);
    // Someone who walks up to the lens is cut at the legs, and "whole" is never said of them.
    const [near] = moments([put('ana', 'person.woman', 0, 0, { label: 'ANA' }), marks('ana', [{ time: 0, x: 0, z: 0, gait: 'walk' }, { time: 5, x: 0, z: 7.6, gait: 'walk' }])]);
    expect(near!.words).toMatch(/^ANA walks toward us, and stops in the centre \(50% across\), (cut at the legs|from the waist up)/u);
    expect(near!.words).not.toMatch(/whole in frame/u);
  });

  it('say the same of someone still moving at the end, and nothing of who has left', () => {
    const [on] = moments([put('ana', 'person.woman', -3, 0, { label: 'ANA' }), marks('ana', [{ time: 0, x: -3, z: 0, gait: 'walk', easeOut: 0 }, { time: 8, x: 3, z: 0, gait: 'walk', easeIn: 0, easeOut: 0 }])]);
    expect(on!.words).toMatch(/^ANA walks to the right, still moving at the end, on the right \(\d\d% across\), head to toe, about /u);
  });

  it('leave places out for a model that is shown the clip', () => {
    const [walk] = moments([put('ana', 'person.woman', -3, 0, { label: 'ANA' }), marks('ana', [{ time: 0, x: -3, z: 0, gait: 'walk' }, { time: 4, x: 2, z: 0, gait: 'walk' }])], false);
    expect(walk!.words).toBe('ANA walks to the right, and stops');
  });

  it('name the one it comes to, and use the word its kind moves by', () => {
    const [drive] = moments([
      put('ana', 'person.woman', 2, 0, { label: 'ANA' }),
      put('cab', 'vehicle.sedan', 0, -40, { headingDeg: 180, label: 'CAB' }),
      marks('cab', [{ time: 0, x: 0, z: -40 }, { time: 6, x: 0, z: 0 }]),
    ]);
    expect(drive!.words).toMatch(/^CAB drives toward us, up to ANA, and stops in the centre/u);
  });

  it('say when someone enters and when they leave', () => {
    const words = moments([
      put('ana', 'person.woman', -20, 0, { label: 'ANA' }),
      marks('ana', [{ time: 0, x: -20, z: 0, gait: 'run' }, { time: 3, x: 0, z: 0, gait: 'run' }, { time: 4, x: 0, z: 0, gait: 'stand' }, { time: 7, x: 20, z: 0, gait: 'run' }]),
    ]).map((moment) => moment.words);
    expect(words).toHaveLength(2);
    expect(words[0]).toMatch(/^ANA runs into the frame, to the right, and stops in the centre/u);
    expect(words[1]).toBe('ANA runs to the right, and leaves the frame');
  });

  it('tell a sit, who a car carries, and nothing of who stands still or is out of sight', () => {
    const words = moments([
      put('ana', 'person.woman', 0, 0, { label: 'ANA' }),
      marks('ana', [{ time: 0, x: 0, z: 0, gait: 'stand' }, { time: 3, x: 0, z: 0, gait: 'sit' }]),
      put('ben', 'person.man', 2, 0, { label: 'BEN' }),
      put('van', 'vehicle.sedan', 0, 60, {}),
      marks('van', [{ time: 0, x: 0, z: 60 }, { time: 6, x: 0, z: 90 }]),
      put('cab', 'vehicle.sedan', 0, -40, { headingDeg: 180, label: 'CAB' }),
      put('dan', 'person.man', 0, -40, { label: 'DAN' }),
      { op: 'attach_entity', entityId: 'dan', parentId: 'cab' },
      marks('cab', [{ time: 0, x: 0, z: -40 }, { time: 6, x: 0, z: -20 }]),
    ]).map((moment) => moment.words);
    expect(words.filter((line) => line.startsWith('ANA'))).toEqual(['ANA sits down']);
    expect(words.filter((line) => /BEN|sedan/u.test(line))).toEqual([]);
    // Whoever is carried goes with what carries them, and has no move of their own.
    expect(words.filter((line) => line.startsWith('CAB'))).toEqual([expect.stringMatching(/^CAB drives toward us, carrying DAN, and stops /u)]);
    expect(words.filter((line) => line.startsWith('DAN'))).toEqual([]);
  });

  it('hold a pose no longer than the shot', () => {
    const [sit] = moments([put('ana', 'person.woman', 0, 0, { label: 'ANA' }), marks('ana', [{ time: 0, x: 0, z: 0, gait: 'stand' }, { time: 6, x: 0, z: 0, gait: 'sit', holdS: 5 }])]);
    expect([sit!.words, sit!.atS, sit!.lengthS]).toEqual(['ANA sits down', 6, 2]);
  });

  it('tell what crosses the picture between two ends outside it, for the time it is seen', () => {
    const [drive, ...rest] = moments([put('cab', 'vehicle.sedan', -20, 0, { label: 'CAB' }), marks('cab', [{ time: 0, x: -20, z: 0 }, { time: 8, x: 30, z: 0 }])]);
    expect(rest).toEqual([]);
    expect(drive!.words).toBe('CAB drives into the frame, to the right, and out of it again');
    expect(drive!.atS).toBeGreaterThan(1);
    expect(drive!.atS + drive!.lengthS).toBeLessThan(6);
  });

  it('tell a thing nobody named that goes somewhere, and who it carries', () => {
    const words = moments([
      put('cart', 'prop.shoppingCart', -4, 0),
      put('kid', 'person.child', -4, 0, { label: 'KID' }),
      { op: 'attach_entity', entityId: 'kid', parentId: 'cart' },
      marks('cart', [{ time: 0, x: -4, z: 0 }, { time: 6, x: 3, z: 0 }]),
    ]).map((moment) => moment.words);
    expect(words).toEqual([expect.stringMatching(/^the shopping cart moves to the right, carrying KID, and stops on the right/u)]);
  });

  it('tell who gets up, though no mark says so', () => {
    const words = (from: string) => moments([put('ana', 'person.woman', 0, 0, { label: 'ANA' }), marks('ana', [{ time: 0, x: 0, z: 0, gait: from, holdS: 3 }, { time: 7, x: 0, z: 0, gait: 'stand' }])]).map((moment) => moment.words);
    expect(words('lie')).toEqual(['ANA gets up']);
    expect(words('sit')).toEqual(['ANA stands up']);
    // Behind the camera it is not told, and the prompt is not to say that nobody moves.
    const behind = build([put('ana', 'person.woman', 0, 30, { label: 'ANA' }), marks('ana', [{ time: 0, x: 0, z: 30, gait: 'sit', holdS: 3 }, { time: 7, x: 0, z: 30, gait: 'stand' }])]);
    expect(movementMoments.momentsOf({ view: viewLayoutShot(behind, 'sh1'), withNumbers: true, footwork: [] })).toEqual({ moments: [], unseen: true });
  });

  it('say which way someone goes as the camera sees it, while it comes round them', () => {
    const round = (to: number, walks: { time: number; x: number }[]) =>
      moments([
        put('ana', 'person.woman', walks[0]!.x, 0, { label: 'ANA' }),
        marks('ana', walks.map(({ time, x }) => ({ time, x, z: 0, gait: 'walk', easeIn: 0, easeOut: 0 }))),
        { op: 'set_camera_marks', shotId: 'sh1', marks: [{ time: 0, x: 0, y: 1.5, z: 10, panDeg: 0, tiltDeg: 0, focalLengthMm: 20 }, { time: to / 2, x: 10, y: 1.5, z: 0, panDeg: 90, tiltDeg: 0, focalLengthMm: 20 }, { time: to, x: 0, y: 1.5, z: -10, panDeg: 180, tiltDeg: 0, focalLengthMm: 20 }] },
      ]).map((moment) => moment.words);
    // Behind her within a second: for the rest of her way she goes to the left of the picture, and ends there.
    expect(round(1, [{ time: 0, x: 0 }, { time: 8, x: 4 }])).toEqual([expect.stringMatching(/^ANA walks to the left, .* on the left /u)]);
    // Half way round in the middle of it: first to the right, then to the left.
    expect(round(8, [{ time: 0, x: -4 }, { time: 8, x: 4 }])).toEqual([expect.stringMatching(/^ANA walks to the right[^,]*, then to the left[^,]* as the camera comes round, /u)]);
  });

  describe('of someone who turns back', () => {
    /** Ana walks from place to place, each at its time, as told to a model that is shown the clip. */
    const walk = (places: [time: number, x: number, z: number][], ...camera: unknown[]) =>
      moments([put('ana', 'person.woman', places[0]![1], places[0]![2], { label: 'ANA' }), marks('ana', places.map(([time, x, z]) => ({ time, x, z, gait: 'walk' }))), ...camera], false).map((moment) => moment.words);

    it('say both ways, across the picture and in depth', () => {
      expect(walk([[0, -3, 0], [4, 3, 0], [8, -2, 0]])).toEqual(['ANA walks to the right, then back to the left']);
      expect(walk([[0, -2, 0], [4, 2, 0], [8, -2, 0]])).toEqual(['ANA walks to the right, then back to the left']);
      // Not "back away from us", which is walking backwards.
      expect(walk([[0, 0, -6], [4, 0, 4], [8, 0, -4]])).toEqual(['ANA walks toward us, then away from us']);
      expect(walk([[0, 0, -4], [3, 0, 3], [5, -4, 3], [7, 2, 3]])).toEqual([expect.stringMatching(/^ANA walks .*, then .*to the right, and stops$/u)]);
    });

    it('say "back and forth" of one who paces, wherever it ends', () => {
      expect(walk([[0, -2, 0], [2, 2, 0], [4, -2, 0], [6, 2, 0], [8, 0, 0]])).toEqual(['ANA walks back and forth']);
      expect(walk([[0, -2, 0], [2.5, 2, 0], [5, -2, 0], [8, 2, 0]])).toEqual(['ANA walks back and forth']);
      expect(walk([[0, 0, -4], [2, 0, 2], [4, 0, -4], [6, 0, 2], [8, 0, -4]])).toEqual(['ANA walks back and forth, toward us and away']);
      // Once round a table is not pacing.
      expect(walk([[0, 0, 3], [2, 3, 0], [4, 0, -3], [6, -3, 0], [8, 0, 3]]).join(' ')).not.toMatch(/back and forth/u);
    });

    it('say it is the person who turned, where the camera only follows them', () => {
      const follows = { op: 'set_camera_marks', shotId: 'sh1', marks: [[0, 17], [4, -17], [8, 12]].map(([time, panDeg]) => ({ time, x: 0, y: 1.5, z: 10, panDeg, tiltDeg: 0, focalLengthMm: 24 })) };
      expect(walk([[0, -3, 0], [4, 3, 0], [8, -2, 0]], follows)).toEqual(['ANA walks to the right, then back to the left']);
    });

    it('say one way of a step back, a bend, and a weave on the way', () => {
      expect(walk([[0, -4, 0], [5, 3, 0], [6, 2.6, 0], [8, 4, 0]])).toEqual(['ANA walks to the right']);
      expect(walk([[0, -4, 0], [4, 0, -3], [8, 4, 0]])).toEqual(['ANA walks to the right']);
      expect(walk([[0, -1.5, -8], [2, 1.5, -5], [4, -1.5, -2], [6, 1.5, 1], [8, -1.5, 4]])).toEqual(['ANA walks toward us']);
    });
  });

  it('tell a pose where it plays, and getting up only where someone does', () => {
    const told = (...list: [time: number, gait: string, holdS?: number][]) =>
      moments([put('ana', 'person.woman', 0, 0, { label: 'ANA' }), marks('ana', list.map(([time, gait, holdS]) => ({ time, x: 0, z: 0, gait, ...(holdS === undefined ? {} : { holdS }) })))]).map(({ atS, words }) => `${Number(atS.toFixed(1))} s, ${words}`);
    // The next mark ends these at once: she is on her feet before and after.
    for (const gait of ['sit', 'lie', 'gesture', 'fall']) expect(told([0, 'stand'], [2, gait], [6, 'stand'])).toEqual([]);
    expect(told([0, 'stand'], [2, 'sit', 2], [6, 'stand'])).toEqual(['2 s, ANA sits down', '4 s, ANA stands up']);
    expect(told([0, 'stand'], [2, 'sit'], [6, 'sit'])).toEqual(['6 s, ANA sits down']);
    // Held up to the next mark, she goes on sitting, or lies down from there: the engine's last tenth of a second is no getting up.
    expect(told([0, 'stand'], [2, 'sit', 4], [6, 'sit'])).toEqual(['2 s, ANA sits down']);
    expect(told([0, 'stand'], [2, 'sit', 4], [6, 'lie'])).toEqual(['2 s, ANA sits down', '6 s, ANA lies down']);
    // At the shot's last moment she is only just there, and it is where the shot ends.
    expect(told([0, 'stand'], [8, 'sit'])).toEqual(['8 s, ANA sits down']);
  });

  it('are the same every time they are asked for', () => {
    const ops = [put('ana', 'person.woman', -3, 0), marks('ana', [{ time: 0, x: -3, z: 0, gait: 'walk' }, { time: 4, x: 2, z: 0, gait: 'walk' }])];
    expect(moments(ops)).toEqual(moments(ops));
  });
});

describe('the words of a place', () => {
  it('tell two of one kind apart, and call a thing with no label what it is', () => {
    const view = viewLayoutShot(build([put('a', 'person.man', 0, 0), put('b', 'person.man', 2, 0), put('c', 'person.woman', 4, 0, { label: 'CARA' }), put('d', 'vehicle.sedan', 8, 0)]), 'sh1');
    expect(['a', 'b', 'c', 'd'].map(view.nameOf)).toEqual(['the first man', 'the second man', 'CARA', 'the sedan car']);
  });

  it('go from edge to edge, and from tiny to taller than the frame', () => {
    expect([0.05, 0.3, 0.42, 0.5, 0.6, 0.77, 0.95].map(acrossWords)).toEqual(['at the left edge', 'on the left', 'left of centre', 'in the centre', 'right of centre', 'on the right', 'at the right edge']);
    expect(placeWords(0.29, true)).toBe('on the left (29% across)');
    expect([0.02, 0.48, 2].map(tallWords)).toEqual(['tiny in the frame', "about half the frame's height", 'taller than the frame']);
  });
});

it('every provider has a name of its own', () => {
  const ids = LAYOUT_MOMENT_PROVIDERS.map((provider) => provider.id);
  expect(new Set(ids).size).toBe(ids.length);
});
