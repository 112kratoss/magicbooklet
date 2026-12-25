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

  it('tell a sit, and nothing of who stands still, is out of sight, or is carried', () => {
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
    expect(words.filter((line) => /BEN|DAN|sedan/u.test(line))).toEqual([]);
    expect(words.filter((line) => line.startsWith('CAB'))).toHaveLength(1);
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
