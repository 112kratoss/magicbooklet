// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { logBackendError } from '@/lib/backend-logger';
import { loadLayoutHidden, reportShots } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { HIDDEN_FAILED, LAYOUT_HIDDEN_LIMITS, findLayoutHidden, hiddenNotWorkedOut, type LayoutHiddenFinder } from '@/lib/layout-hidden';
import { applyLayoutOps } from '@/lib/layout-ops';
import { PictureStage } from '@/lib/layout-picture-stage';
import type { LayoutProblem } from '@/lib/layout-shot-report';

vi.mock('@/lib/backend-logger', async (original) => ({ ...(await original<object>()), logBackendError: vi.fn() }));

// Somebody behind a wall is in the frame to a report that reads the layout alone. These are the
// shots that must say so, and the ones that must not.

function made(...ops: unknown[]): LayoutDoc {
  let doc = createLayoutDoc({ docId: 'x', name: 'x' });
  for (let first = 0; first < ops.length; first += 40) {
    const result = applyLayoutOps(doc, ops.slice(first, first + 40));
    if (!result.ok) throw new Error(JSON.stringify(result.errors).slice(0, 500));
    doc = result.doc;
  }
  return doc;
}
const add = (entityId: string, assetId: string, x: number, z: number, more: Record<string, unknown> = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId, x, z, ...more });
const camera = (mark: Record<string, unknown>, shotId = 'sh1') => ({ op: 'set_camera', shotId, mark });
const front = (z: number, focalLengthMm = 35, shotId = 'sh1') => camera({ x: 0, y: 1.4, z, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm }, shotId);
const WIDE = { x: 0, y: 1.5, z: 8, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm: 24 };
const walks = (entityId: string, marks: [time: number, x: number, z: number][], shotId = 'sh1') => ({ op: 'set_marks', shotId, entityId, marks: marks.map(([time, x, z]) => ({ time, x, z, gait: 'walk' })) });
const lasts = (durationS: number) => ({ op: 'update_shot', shotId: 'sh1', durationS });
const wall = (x: number, z: number) => add('wall', 'prim.wall', x, z, { scale: 1.5 });
const ana = add('ana', 'person.woman', 0, 0, { label: 'Ana' });
const attach = (entityId: string, parentId: string) => ({ op: 'attach_entity', entityId, parentId });
const people = (count: number, at: (index: number) => [x: number, z: number], label?: string) => Array.from({ length: count }, (_, index) => add(`p${index}`, 'person.man', ...at(index), label ? { label: `${label}${index}` } : {}));

const shotIdsOf = (doc: LayoutDoc) => doc.scenes.flatMap((scene) => scene.shots.map(({ id }) => id));
const words = ({ severity, message }: LayoutProblem) => `${severity}: ${message}`;
const found = (doc: LayoutDoc, asked?: string[]) => findLayoutHidden(doc, ['sh1'], asked).get('sh1')!;
const said = (doc: LayoutDoc, asked?: string[]) => found(doc, asked).map(words);
/** The note of a shot the work did not reach, and what could be told all the same. */
const IS_NOTE = /^warning: who is hidden was not (fully )?worked out/u;
const label = (text: string) => ({ label: text });

/** The rooftop fight whose report said that all was well: both are behind the building on the roof. */
const rooftopFight = (mark: Record<string, unknown>, [red, blue] = [-0.85, 0.25], more: unknown[] = []) => made(
  { op: 'set_environment', sceneId: 'sc1', kit: 'env.rooftop' },
  add('red', 'person.man', red!, 0, { headingDeg: -90, label: 'RED' }), add('blue', 'person.man', blue!, 0, { headingDeg: 90, label: 'BLUE' }),
  { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 0.8, by: 'red', on: 'blue', move: 'jab', at: 'head', outcome: 'blocked' }, { atS: 1.6, by: 'blue', on: 'red', move: 'cross', at: 'body', outcome: 'lands' }] },
  camera(mark), ...more,
);
const BEHIND_THE_ROOF_HOUSE = { x: 4.549, y: 0.2, z: 4.549, panDeg: 45, tiltDeg: 6.1, focalLengthMm: 35 };
const IN_THE_OPEN = { x: -0.3, y: 0.8, z: 5.6, lookAt: { x: -0.3, y: 0.95, z: 0 }, focalLengthMm: 28 };

/** Ana behind a wall that is away from her only from one second to another. */
const seenOnly = (durationS: number, from: number, to: number, shotIds = ['sh1'], ...more: unknown[]) => made(
  lasts(durationS), wall(0, 2), ana, ...more,
  ...shotIds.slice(1).map((shotId) => ({ op: 'create_shot', sceneId: 'sc1', shotId, durationS })),
  ...shotIds.flatMap((shotId) => [walks('wall', [[0, 0, 2], [from - 0.15, 0, 2], [from + 0.1, 6, 2], [to - 0.1, 6, 2], [to + 0.15, 0, 2]], shotId), camera(WIDE, shotId)]),
);
/** And one that is in front of her only from one second to another. */
const hiddenOnly = (durationS: number, from: number, to: number) => made(
  lasts(durationS), wall(0, 2), ana, camera(WIDE),
  walks('wall', [[0, 6, 2], ...(from > 0.3 ? [[from - 0.1, 6, 2] as [number, number, number]] : []), [from + 0.1, 0, 2], [to - 0.1, 0, 2], [to + 0.1, 6, 2]]),
);

describe('what is seen through', () => {
  it.each([
    ['a net', [add('goal', 'prop.soccerGoal', 0, 0), add('ana', 'person.woman', 0, 0.6, label('ANA'))], { x: 0, y: 1.2, z: 6 }],
    ['a railing', [add('gazebo', 'prop.gazebo', 0, 0), add('ana', 'person.woman', 0, 0, label('ANA'))], { x: 0.4, y: 1.4, z: 5 }],
    ['a fence', [add('fence', 'prop.fence', 0, 1), add('ana', 'person.woman', 0, 0, label('ANA'))], { x: 0, y: 1.2, z: 5 }],
    ['the panes of a shelter', [add('shelter', 'prop.busShelter', 0, 0), add('ana', 'person.woman', 0, 0.1, label('ANA'))], { x: 0, y: 1.4, z: 5 }],
    ['the fence of the cemetery', [{ op: 'set_environment', sceneId: 'sc1', kit: 'env.cemetery' }, add('ana', 'person.woman', 13.7, 0, label('ANA'))], { x: 8, y: 1.6, z: 0 }],
  ] as const)('hides nobody: %s', (_, ops, from) => {
    const to = ops.at(-1) as { x: number; z: number };
    expect(said(made(...ops, camera({ ...from, lookAt: { x: to.x, y: 1, z: to.z }, focalLengthMm: 30 })))).toEqual([]);
  });
});

describe('smoke, fog and whoever is away', () => {
  const smoke = { op: 'set_effect', sceneId: 'sc1', effectId: 'sm', kind: 'smoke', at: { x: 0, z: 2 }, sizeM: 6, strength: 1 };
  const reported = async (doc: LayoutDoc) => {
    const { problems, warnings } = reportShots(doc, ['sh1'], { hidden: await loadLayoutHidden() })[0]!;
    return [...problems, ...warnings].map(({ message }) => message).filter((message) => /hidden|nothing to see/u.test(message));
  };

  it('leaves whoever is behind smoke or lost in fog to the report, which tells of each once', async () => {
    const behind = made(ana, smoke, front(6));
    expect(said(behind)).toEqual([]);
    expect(await reported(behind)).toEqual([expect.stringMatching(/^Ana .*is hidden by sm \(smoke\) for most of the time both are there, from 0s: move the camera or .*, unless that is meant$/u)]);
    const fog = { op: 'set_effect', sceneId: 'sc1', effectId: 'white', kind: 'fog', strength: 1 };
    const lost = made(add('ana', 'person.woman', 0, -50, { label: 'Ana' }), fog, front(6, 85));
    expect(said(lost)).toEqual([]);
    expect(await reported(lost)).toEqual([expect.stringMatching(/^the fog leaves nothing to see of Ana.*, unless that is meant$/u)]);
    // Behind the smoke and in the fog: once.
    expect(await reported(made(add('ana', 'person.woman', 0, -50, { label: 'Ana' }), fog, smoke, front(6, 85)))).toHaveLength(1);
  });

  it('tells of somebody behind a wall and smoke once, by the wall, and still of the one who is behind the smoke alone', async () => {
    const doc = made(add('ana', 'person.woman', 0, -1, { label: 'Ana' }), wall(0, 0), add('ben', 'person.man', 1.1, 1, { label: 'Ben' }), smoke, front(6));
    const alone = reportShots(doc, ['sh1'])[0]!.warnings.map(({ message }) => message).filter((message) => /hidden/u.test(message));
    expect(alone.join()).toMatch(/Ana/u);
    const lines = await reported(doc);
    expect(lines.filter((line) => line.includes('Ana'))).toHaveLength(1);
    expect(lines.filter((line) => line.includes('Ana'))[0]).toContain('Wall segment');
    expect(lines.filter((line) => line.includes('Ben'))).toEqual([expect.stringMatching(/Ben .*is hidden by sm \(smoke\)/u)]);
  });

  it('is hidden by nobody who is away, and looks for nobody who is', () => {
    const away = (spans: object[]) => ({ op: 'set_presence', entityId: 'wall', spans });
    expect(said(made(ana, wall(0, 2), front(6)))).toHaveLength(1);
    expect(said(made(ana, wall(0, 2), away([{ fromS: 0, toS: 0.4 }]), front(6)))).toEqual([]);
    // Ana comes when the wall has gone.
    expect(said(made(lasts(8), ana, wall(0, 2), away([{ fromS: 0, toS: 4 }]), { op: 'set_presence', entityId: 'ana', spans: [{ fromS: 4 }] }, front(6)))).toEqual([]);
  });
});

describe('a problem: a shot that shows nobody it is about', () => {
  it('is said of a fight behind a roof building, and nothing of the same fight seen', async () => {
    const hidden = rooftopFight(BEHIND_THE_ROOF_HOUSE);
    const [without] = reportShots(hidden, ['sh1']);
    // What the report said before: both are in the frame, and nothing is wrong.
    expect(without!.report).toMatch(/RED \[red person\.man\] in-frame 100%/u);
    expect(without!.report).toContain('PROBLEMS: none');
    const [report] = reportShots(hidden, ['sh1'], { hidden: await loadLayoutHidden() });
    expect(report!.report).toContain('PROBLEMS: RED and BLUE are hidden by the set for the whole shot: move the camera or what stands in the way, unless the shot is not about them, or they are meant to be hidden');
    expect(report!.problems[0]).toMatchObject({ kind: 'hidden', severity: 'error' });
    expect(found(hidden)[0]!.entityIds).toEqual(['red', 'blue']);
    expect(said(rooftopFight(IN_THE_OPEN))).toEqual([]);
  });

  it('but not of the fight behind a shot cut into it, of a product or of who looks on', () => {
    const before = (asset: string, name: string, more: object = {}) => rooftopFight(BEHIND_THE_ROOF_HOUSE, undefined, [add('one', asset, 3.807, 3.029, { ...label(name), ...more })]);
    for (const doc of [before('prim.cube', 'Product', { scale: 0.4 }), before('person.woman', 'Ana', { headingDeg: -135 })]) {
      expect(said(doc)).toEqual([expect.stringMatching(/^warning: RED and BLUE are hidden by the set .*, unless that is meant$/u)]);
    }
  });

  it('and of the one fighter the set hides for all of it, whoever else is seen', () => {
    // The two as they stood in the first of these reports: BLUE is seen past the roof house.
    const stood = (...more: unknown[]) => rooftopFight(BEHIND_THE_ROOF_HOUSE, [-0.6, 0.6], more);
    const RED = [expect.stringMatching(/^error: RED is hidden by the set for the whole shot: .*, unless the shot is not about them, or they are meant to be hidden$/u)];
    expect(said(stood())).toEqual(RED);
    expect(said(stood(lasts(40)))).toEqual(RED);
    // Without the fight it is one of two people in a set, and advice.
    const still = made({ op: 'set_environment', sceneId: 'sc1', kit: 'env.rooftop' }, add('red', 'person.man', -0.6, 0, label('RED')), add('blue', 'person.man', 0.6, 0, label('BLUE')), camera(BEHIND_THE_ROOF_HOUSE));
    expect(said(still)).toEqual([expect.stringMatching(/^warning: RED is hidden by the set/u)]);
    // And behind a thing it is as anybody is.
    const hits = { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1, by: 'red', on: 'blue', move: 'jab', at: 'head', outcome: 'lands' }] };
    const behindAWall = made(add('wall', 'prim.wall', -0.9, 2, { scale: 0.7 }), add('red', 'person.man', -0.6, 0, { ...label('RED'), headingDeg: -90 }), add('blue', 'person.man', 0.6, 0, { ...label('BLUE'), headingDeg: 90 }), hits, camera({ x: 0.4, y: 1.2, z: 6, lookAt: { x: -0.1, y: 1, z: 0 }, focalLengthMm: 28 }));
    expect(said(behindAWall)).toEqual([expect.stringMatching(/^warning: RED is hidden by Wall segment/u)]);
  });

  it('but not of people in a house that is the shot, nor of anybody that small', () => {
    const inside = (z: number) => made({ op: 'set_environment', sceneId: 'sc1', kit: 'env.houseFull' }, add('ana', 'person.woman', -0.6, 0, label('Ana')), add('ben', 'person.man', 0.6, 0, label('Ben')), camera({ x: 0, y: 2, z, lookAt: { x: 0, y: 1.5, z: 0 }, focalLengthMm: 35 }));
    expect(said(inside(14))).toEqual([expect.stringMatching(/^warning: Ana and Ben are hidden by the set .*, unless that is meant$/u)]);
    // Near enough for them to be what it is about, it is.
    expect(said(inside(9))).toEqual([expect.stringMatching(/^error: Ana and Ben are hidden by the set/u)]);
  });

  it('nor of somebody behind a named thing in plain sight, or beside one', () => {
    const product = (more: Record<string, unknown>) => made(add('ana', 'person.woman', 0, -1.2, label('Ana')), add('product', 'prop.crate', 0, 0.6, { scale: 1.6, ...more }), camera({ x: 0, y: 0.6, z: 2.6, lookAt: { x: 0, y: 0.6, z: 0 }, focalLengthMm: 35 }));
    expect(said(product(label('Product')))).toEqual([expect.stringMatching(/^warning: Ana is hidden by Product .*, unless that is meant$/u)]);
    expect(said(product({}))).toEqual([expect.stringMatching(/^error: Ana is hidden by/u)]);
    const beside = (more: Record<string, unknown>, z = 0) => made(wall(0, 2), ana, add('machine', 'prop.vendingMachine', 2.6, z, more), camera(WIDE));
    expect(said(beside(label('Machine')))).toEqual([expect.stringMatching(/^warning: Ana is hidden by Wall segment/u)]);
    expect(said(beside({}))).toEqual([expect.stringMatching(/^error: Ana is hidden by Wall segment/u)]);
  });

  it('and is said with a way out of the only one named, who may be hiding', () => {
    expect(said(made(add('drape', 'furniture.curtain', 0, 0), add('killer', 'person.man', 0, -0.5, label('Killer')), front(5)))).toEqual(['error: Killer is hidden by Curtain (drape) for the whole shot: move the camera or what stands in the way, unless the shot is not about them, or they are meant to be hidden']);
  });

  it('is proved for a shot of any length, as far as the work goes', () => {
    for (const durationS of [3, 20, 60]) expect(said(made(lasts(durationS), wall(0, 2), ana, camera(WIDE)))).toEqual([expect.stringMatching(/^error: Ana is hidden by Wall segment \(wall\) for the whole shot/u)]);
  });

  it.each([[60, 21.5, 23.5], [60, 1.5, 3.5], [30, 7.6, 9.9], [8, 2.7, 3.3]])('is not made of a reveal: %s s, seen from %s to %s', (durationS, from, to) => {
    expect(said(seenOnly(durationS, from, to))).toEqual([expect.stringMatching(/^warning: Ana is hidden by Wall segment \(wall\) for (most of the shot or all of it|about [\d.]+ of the shot's \d+ s): .*, unless that is meant$/u)]);
  });

  it('nor of one shot out of four that are the same', () => {
    const shotIds = ['sh1', 'sh2', 'sh3', 'sh4'];
    const doc = seenOnly(8, 2.1, 3.9, shotIds, ...people(10, (index) => [3 + (index % 5) * 0.6, -Math.floor(index / 5) - 1], 'O'));
    const answers = [...findLayoutHidden(doc, shotIds).values()].map((lines) => lines.map(words));
    expect(answers[0]).toEqual([expect.stringMatching(/^warning: Ana is hidden by Wall segment \(wall\) for about/u)]);
    expect(answers).toEqual(shotIds.map(() => answers[0]));
  });

  it('is of people, animals and vehicles where only things have a label', () => {
    const doc = (x: number, z: number) => made(wall(0, 2), ...people(3, (index) => [(index - 1) / 2, 0]), add('case', 'prop.briefcase', x, z, { label: 'Case' }), camera(WIDE));
    expect(said(doc(3, 1))).toEqual([expect.stringMatching(/^warning: Man \(p0\), Man \(p1\) and Man \(p2\) are hidden by Wall segment \(wall\) for most of the shot or all of it: .*unless that is meant$/u)]);
    expect(said(doc(0.2, 0.4))).toEqual([expect.stringMatching(/^error: Man \(p0\), Man \(p1\) and Man \(p2\) are hidden/u), expect.stringMatching(/^warning: Case is hidden/u)]);
  });

  it('is the same whoever is asked about, who is told of all the same', () => {
    const three = (ben?: string) => made(add('wall', 'prim.wall', -1, 2), add('ana', 'person.woman', -1, 0), add('ben', 'person.man', 1.5, 0, ben ? label(ben) : {}), add('cam', 'person.man', 2.6, 0), camera(WIDE));
    const HERS = [expect.stringMatching(/^warning: Woman \(ana\) is hidden by Wall segment \(wall\) .*, unless that is meant$/u)];
    expect(said(three())).toEqual(HERS);
    expect(said(three(), ['ana'])).toEqual(HERS);
    expect(said(three('Ben'))).toEqual([]);
    expect(said(three('Ben'), ['ana'])).toEqual(HERS);
    const alone = made(wall(0, 2), ana, add('ben', 'person.man', 3, 0), camera(WIDE));
    expect(said(alone)).toEqual([expect.stringMatching(/^error: Ana is hidden/u)]);
    // Ben, asked about and in plain sight, is still not what the shot is about.
    expect(said(alone, ['ben'])).toEqual(said(alone));
  });

  it('is of the labelled, or of the people where nobody is, and advice of whoever else is asked about', () => {
    const stood = (label?: string) => made(wall(0, 2), add('ana', 'person.woman', -0.4, 0), add('ben', 'person.man', 3, 0, label ? { label } : {}), add('box', 'prop.crate', 0.5, 0), front(8, 24));
    // Ana has no label where Ben has one: only a report on her tells.
    expect(said(stood('Ben'))).toEqual([]);
    expect(said(stood('Ben'), ['ana', 'FIGHT'])).toEqual([expect.stringMatching(/^warning: Woman \(ana\) is hidden by Wall segment/u)]);
    // The crate behind the same wall is nobody.
    expect(found(stood()).flatMap(({ entityIds }) => entityIds)).toEqual(['ana']);
  });
});

describe('advice: what may well be meant', () => {
  const meant = (who: string, by: string) => [expect.stringMatching(new RegExp(`^warning: ${who} is hidden by ${by}.*, unless that is meant$`, 'u'))];

  it('a killer behind a curtain', () => {
    expect(said(made(add('ana', 'person.woman', 0.9, 1.5, { label: 'Ana' }), add('drape', 'furniture.curtain', -0.6, 0), add('killer', 'person.man', -0.6, -0.5, { label: 'Killer' }), front(5)))).toEqual(meant('Killer', 'Curtain'));
  });

  it('the back of an embrace, and the far one of two in the studio’s own framing', () => {
    expect(said(made(ana, add('ben', 'person.man', 0, 0.35, { label: 'Ben' }), front(3)))).toEqual(meant('Ana', 'Ben'));
    const facing = [add('ana', 'person.woman', 0, 0, { label: 'Ana', headingDeg: 180 }), add('ben', 'person.man', 0, 1.2, { label: 'Ben' })];
    for (const angle of ['back', 'front']) {
      for (const subject of ['ana', 'ben']) expect(found(made(...facing, { op: 'frame_subject', shotId: 'sh1', subjectIds: [subject], size: 'MS', angle })).filter(({ severity }) => severity === 'error')).toEqual([]);
    }
  });

  it.each([['furniture.bed', 0.6], ['furniture.bathtub', 0.2], ['prop.poolLounger', 0.4]])('somebody lying in %s, the camera low at either end', (assetId, y) => {
    for (const z of [3, -3]) {
      const doc = made(add('bed', assetId, 0, 0), ana, { op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: 0, y, z: 0, gait: 'lie' }] }, camera({ x: 0, y: 0.3, z, lookAt: { x: 0, y: 0.4, z: 0 }, focalLengthMm: 35 }));
      expect(found(doc).filter(({ severity }) => severity === 'error')).toEqual([]);
    }
  });

  it('but somebody under the far side of a thing they are not in is hidden by it', () => {
    expect(said(made(add('bed', 'furniture.bed', 0, 0, { scale: 2 }), add('kid', 'person.child', 0, -3, { label: 'Kid' }), camera({ x: 0, y: 0.2, z: 3, lookAt: { x: 0, y: 0.4, z: 0 }, focalLengthMm: 24 })))).toEqual([expect.stringMatching(/^error: Kid is hidden by Bed/u)]);
  });

  it('one hidden for most of the shot, with the seconds, as soon as two looks in a row lose them', () => {
    for (const [durationS, from, to, least, most] of [[8, 2.1, 7.9, 4.8, 6.4], [8, 0.2, 5.8, 4.8, 6.2], [8, 0.2, 6.2, 5, 6.8], [60, 1, 44, 38, 48]] as const) {
      const [line, ...more] = said(hiddenOnly(durationS, from, to));
      expect(more).toEqual([]);
      expect(line).toMatch(new RegExp(`^warning: Ana is hidden by Wall segment \\(wall\\) for about [\\d.]+ of the shot's ${durationS} s: .*, unless that is meant$`, 'u'));
      const seconds = Number(/about ([\d.]+)/u.exec(line!)![1]);
      expect(seconds).toBeGreaterThanOrEqual(least);
      expect(seconds).toBeLessThanOrEqual(most);
    }
  });
});

describe('nothing', () => {
  it('is said of whoever rides, sits in, holds or wears what hides them, however many steps up', () => {
    const inAVan = [add('van', 'vehicle.van', 0, 0, { headingDeg: 90 }), ana];
    expect(said(made(...inAVan, attach('ana', 'van'), front(7)))).toEqual([]);
    expect(said(made(...inAVan, add('chair', 'furniture.chair', 0, 0), add('case', 'prop.briefcase', 0, 0.2, { label: 'Case' }), attach('chair', 'van'), attach('ana', 'chair'), attach('case', 'ana'), front(7)))).toEqual([]);
    expect(said(made(ana, add('shield', 'prim.wall', 0, 0.5, { label: 'Shield', scale: 0.8 }), attach('shield', 'ana'), front(4)))).toEqual([]);
    // Not because she is in sight there.
    const held = made(ana, add('shield', 'prim.wall', 0, 0.5, { label: 'Shield', scale: 0.8 }), front(4));
    expect(said(held)).toEqual([expect.stringMatching(/^warning: Ana is hidden by Shield/u)]);
  });

  it('says nothing of a wall crossed half way, nor of stepping out from behind one', () => {
    const view = camera(WIDE);
    const crossed = made(lasts(8), wall(0, 2), add('ana', 'person.woman', -3.5, 0, { label: 'Ana' }), walks('ana', [[0, -3.5, 0], [8, 3.5, 0]]), view);
    expect(said(crossed)).toEqual([]);
    const out = made(lasts(8), wall(0, 2), ana, walks('ana', [[0, 0, 0], [6, 4, 0]]), view);
    expect(said(out)).toEqual([]);
    // Both do go behind it: the picture's own measure says so, and the finder is not blind to it.
    const stage = new PictureStage(crossed.scenes[0]!, crossed.scenes[0]!.shots[0]!);
    expect(stage.frameAt(4, { width: 160, height: 90, samples: 1 }).subjects.get('ana')!.hidden).toBeGreaterThan(0.9);
  });

  it('leaves whoever is out of the frame to the line that says so', async () => {
    const doc = made(wall(0, 2), add('ana', 'person.woman', 0, 20, { label: 'Ana' }), add('ben', 'person.man', 3, 0, { label: 'Ben' }), front(8, 24));
    const [report] = reportShots(doc, ['sh1'], { hidden: await loadLayoutHidden() });
    expect(report!.report).toMatch(/Ana.*in-frame 0%/u);
    expect(report!.problems.concat(report!.warnings).filter(({ kind }) => kind === 'hidden')).toEqual([]);
  });
});

const crowd = (...more: unknown[]) => made(...people(39, (index) => [(index % 8) * 0.7 - 2.4, -Math.floor(index / 8) * 0.8]), ...more, camera({ x: 0, y: 1.5, z: 6, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm: 35 }));

describe('a crowd', () => {
  const inAQueue = (count: number, label?: string) => made(...people(count, (index) => [0, -index * 0.7], label), front(4));

  it('has one line of advice for all of the named who stand behind each other, and none for the unnamed', () => {
    expect(said(inAQueue(6, 'P'))).toEqual([expect.stringMatching(/^warning: P1, P2, P3, P4 and 1 more are hidden by .* for most of the shot or all of it: .*, unless that is meant$/u)]);
    expect(said(inAQueue(5))).toEqual([]);
    expect(said(inAQueue(8))).toEqual([]);
    expect(said(made(add('a', 'person.man', -1.6, 1), add('b', 'person.woman', -0.9, 1), ...[0, 1, 2, 3].map((index) => add(`car${index}`, 'vehicle.sedan', 1.6, -index * 5)), camera({ x: 1.2, y: 1.4, z: 7, lookAt: { x: 0.6, y: 1, z: 0 }, focalLengthMm: 28 })))).toEqual([]);
  });

  it.each([['vehicle.van', 8, 1.2], ['vehicle.bus', 9, 1.2], ['vehicle.sedan', 7, 0.6]])('is told of somebody unnamed behind an unnamed %s, which is not of their kind', (assetId, z, y) => {
    const behind = (...who: unknown[]) => made(add('ride', assetId, 0, 1.5, { headingDeg: 90 }), ...who, camera({ x: 0, y, z, lookAt: { x: 0, y: y - 0.1, z: 0 }, focalLengthMm: 35 }));
    expect(said(behind(add('kid', 'person.child', 0, -0.4)))).toEqual([expect.stringMatching(/^warning: Child \(kid\) is hidden by .*\(ride\) .*, unless that is meant$/u)]);
    expect(said(behind(add('kid', 'person.child', 0, -0.4), add('two', 'person.child', 0.1, -0.9)))).toEqual([expect.stringMatching(/^warning: Child \(kid\) and Child \(two\) are hidden by/u)]);
    // A car behind it is of its kind.
    expect(said(behind(add('kid', 'person.child', 0, 3.2), add('low', 'vehicle.motorcycle', 0, -0.6, { headingDeg: 90 })))).toEqual([]);
  });

  it('is no problem beside a wall, and those of it who are behind one are advice', () => {
    const extras = found(made(wall(-3, 1), ...people(35, (index) => [(index % 7) * 0.7 - 2.4, -Math.floor(index / 7) * 0.8], 'X'), front(6)));
    expect(extras.length).toBeLessThanOrEqual(LAYOUT_HIDDEN_LIMITS.messages + 1);
    expect(extras.filter(({ severity }) => severity === 'error')).toEqual([]);
    const some = said(made(wall(0, 2), ...people(8, (index) => index < 3 ? [(index - 1) / 2, 0] : [index < 5 ? index - 9 : index - 1, 0]), camera({ ...WIDE, focalLengthMm: 18 })));
    expect(some).toEqual([expect.stringMatching(/^warning: Man \(p0\), Man \(p1\) and Man \(p2\) are hidden by Wall segment/u)]);
  });

  it('that a named one is lost in is advice too, and one in front of it is seen', () => {
    expect(said(crowd(add('ana', 'person.child', 0.4, -4.2, { label: 'Ana' })))).toEqual([expect.stringMatching(/^warning: Ana is hidden by .*, unless that is meant$/u)]);
    expect(said(crowd(add('ana', 'person.woman', 0, 1.5, { label: 'Ana' })))).toEqual([]);
  });

  it('is drawn without those who stand in front of nobody asked about, and finds the same', () => {
    const doc = crowd(add('ana', 'person.woman', 0.35, -2, { label: 'Ana' }));
    const [scene] = doc.scenes;
    const size = { width: 160, height: 90, samples: 1 };
    const whole = new PictureStage(scene!, scene!.shots[0]!).frameAt(1, size);
    const stage = new PictureStage(scene!, scene!.shots[0]!);
    expect(stage.showWhatMayHide(1, new Set(['ana'])).length).toBeLessThan(30);
    const fewer = stage.frameAt(1, size);
    expect(fewer.subjects.get('ana')).toEqual(whole.subjects.get('ana'));
    expect(whole.subjects.get('ana')!.hidden).toBeGreaterThan(0.3);
    expect(fewer.work).toBeLessThan(whole.work * 0.8);
    // Nor does leaving out the colours change who is seen.
    expect([...new PictureStage(scene!, scene!.shots[0]!).frameAt(1, { ...size, colours: false }).subjects]).toEqual([...whole.subjects]);
  });
});

describe('what is built, a crowd as one, and creatures', () => {
  const box = (w: number, h: number, d: number, at: Record<string, number> = {}) => ({ shape: 'box', size: { x: w, y: h, z: d }, ...at });
  const built = (entityId: string, parts: object[], x = 0, z = 0) => ({ op: 'build_object', sceneId: 'sc1', entityId, label: entityId.toUpperCase(), x, z, parts });
  const fans = (count: number, z: number, more: Record<string, unknown> = {}) => ({ op: 'add_crowd', sceneId: 'sc1', entityId: 'fans', count, x: 0, z, ...more });

  it('hide somebody as anything does, and only a wall is a problem', () => {
    expect(said(made(ana, { ...built('gate', [box(4, 3, 0.3)], 0, 2), label: undefined }, front(6)), ['ana'])).toEqual([expect.stringMatching(/^error: Ana is hidden by .*\(gate\) for the whole shot/u)]);
    // With a name the shot may be of the gate, which is in plain sight.
    expect(said(made(ana, built('gate', [box(4, 3, 0.3)], 0, 2), front(6)), ['ana'])).toEqual([expect.stringMatching(/^warning: Ana is hidden by GATE .*, unless that is meant$/u)]);
    expect(said(made(ana, add('wall', 'prim.wall', 0, 2, { size: { x: 4, y: 3, z: 0.2 } }), front(6)))).toEqual([expect.stringMatching(/^error: Ana is hidden by Wall segment/u)]);
    expect(said(made(ana, add('horse', 'animal.ridingHorse', 0, 5), front(14)))).toEqual([expect.stringMatching(/^warning: Ana is hidden by Horse \(horse\) .*, unless that is meant$/u)]);
    // She is seen between the legs of a larger one.
    expect(said(made(ana, add('titan', 'animal.elephant', 0, 5), front(14)))).toEqual([]);
    expect(said(made(add('ana', 'person.woman', 0, -6, { label: 'Ana' }), fans(60, 0), front(9)))).toEqual([expect.stringMatching(/^warning: Ana is hidden by Crowd \(fans\) .*, unless that is meant$/u)]);
    expect(said(made(ana, fans(60, -6), front(6)))).toEqual([]);
  });

  it('tells a hut somebody stands in from a tub they lie in, by how tall each was built', () => {
    const walls = (tall: number) => [box(3, tall, 0.1, { z: 1.5 }), box(3, tall, 0.1, { z: -1.5 }), box(0.1, tall, 3, { x: 1.5 }), box(0.1, tall, 3, { x: -1.5 })];
    const lying = { op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: 0, z: 0, gait: 'lie' }] };
    expect(said(made(ana, { ...built('hut', walls(2.6)), label: undefined }, front(7)))).toEqual([expect.stringMatching(/^error: Ana is hidden by/u)]);
    expect(said(made(ana, lying, { ...built('tub', walls(0.8)), label: undefined }, front(7)))).toEqual([expect.stringMatching(/^warning: Ana is hidden by .*, unless that is meant$/u)]);
  });

  it('leaves out of a crowd whoever stands in front of nobody asked about, and finds the same', () => {
    const doc = made(add('ana', 'person.woman', 0.3, -4, { label: 'Ana' }), fans(200, 0, { doing: 'cheer' }), front(12));
    const [scene] = doc.scenes;
    const size = { width: 160, height: 90, samples: 1 };
    const stage = new PictureStage(scene!, scene!.shots[0]!);
    const whole = [0, 1, 2.5].map((time) => new PictureStage(scene!, scene!.shots[0]!).frameAt(time, size));
    for (const [index, time] of [0, 1, 2.5].entries()) {
      expect(stage.showWhatMayHide(time, new Set(['ana']))).toEqual(['ana', 'fans']);
      const fewer = stage.frameAt(time, size);
      expect(fewer.subjects.get('ana')).toEqual(whole[index]!.subjects.get('ana'));
      expect(fewer.work).toBeLessThan(whole[index]!.work / 2);
    }
    expect(whole[0]!.subjects.get('ana')!.hidden).toBeGreaterThan(0.3);
    // Asked about the crowd itself, all of it is drawn.
    stage.showWhatMayHide(2.5, new Set(['ana', 'fans']));
    expect(stage.frameAt(2.5, size).subjects.get('fans')).toEqual(whole[2]!.subjects.get('fans'));
  });

  it('is worked out for as many people as a crowd and a scene may hold', () => {
    expect(said(made(ana, fans(600, -14), front(9)))).toEqual([]);
    const full = Array.from({ length: 3 }, (_, index) => ({ ...fans(600, -16), entityId: `fans${index}`, x: (index - 1) * 26 }));
    expect(said(made(ana, ...full, front(9)))).toEqual([]);
  });
});

describe('what it may cost', () => {
  const behind = () => made(wall(0, 4), ana, camera(WIDE));
  const sameShots = (count: number, durationS = 6) => Array.from({ length: count - 1 }, (_, index) => [{ op: 'create_shot', sceneId: 'sc1', shotId: `sh${index + 2}`, durationS }, front(5, 28, `sh${index + 2}`)]).flat();
  const rows = (count: number, kit: string, shots: number) => made({ op: 'set_environment', sceneId: 'sc1', kit }, ...people(count, (index) => [((index % 6) - 2.5) * 0.8, -Math.floor(index / 6) * 0.9], 'P'), front(5, 28), ...sameShots(shots));

  it('is one amount for all of an answer’s shots, counted and not timed, and past it nothing is claimed', () => {
    for (const work of [1, 50_000, 100_000]) expect(findLayoutHidden(behind(), ['sh1'], [], work).get('sh1')).toEqual([expect.objectContaining({ kind: 'hidden_unknown', message: 'who is hidden was not worked out, as this shot is too full or too long: look at it' })]);
    expect(readFileSync('src/lib/layout-hidden.ts', 'utf8')).not.toMatch(/performance\.now|Date\.now|new Date/u);
  });

  it('is never spent on the first shots alone: a light one after three that are too heavy is worked out', () => {
    const heavy = made(...people(40, (index) => [(index % 8) * 0.7 - 2.4, -Math.floor(index / 8) * 0.8], 'X'), front(6), ...sameShots(3), { op: 'create_scene', sceneId: 'sc2', name: 'Two', shotId: 'light' },
      add('wall', 'prim.wall', 0, 2, { sceneId: 'sc2', scale: 1.5 }), add('ana', 'person.woman', 0, 0, { sceneId: 'sc2', label: 'Ana' }), camera(WIDE, 'light'));
    const answer = findLayoutHidden(heavy, ['sh1', 'sh2', 'sh3', 'light']);
    expect(answer.get('light')!.map(words)).toEqual([expect.stringMatching(/^error: Ana is hidden by Wall segment/u)]);
    // What to do is said, and it is true: nothing about there being too much in the shot.
    for (const shotId of ['sh1', 'sh2', 'sh3']) expect(answer.get(shotId)![0]!.kind).toBe('hidden_unknown');
  });

  it('keeps the looks that were made: who was hidden at each of them is told of in those words, as advice', () => {
    const AT_EACH = /^warning: Ana is hidden by Wall segment \(wall\) at every moment looked at: .*, unless that is meant$/u;
    const cut = (doc: LayoutDoc, work: number) => findLayoutHidden(doc, ['sh1'], [], work).get('sh1')!.map(words);
    // Cut short in the proof, and in the closer looks before it.
    for (const work of [2_600_000, 1_100_000]) expect(cut(made(lasts(30), wall(0, 2), ana, camera(WIDE)), work)).toEqual([expect.stringMatching(/^warning: who is hidden was not fully worked out, as this shot is too full or too long: look at it$/u), expect.stringMatching(AT_EACH)]);
    // Seen at the last of the five: for how long she is hidden is not known, and not told.
    expect(cut(made(lasts(8), wall(0, 2), ana, walks('ana', [[0, 0, 0], [5.8, 0, 0], [7.5, 4, 0]]), camera(WIDE)), 1_100_000)).toEqual(['warning: who is hidden was not worked out, as this shot is too full or too long: look at it']);
  });

  it('says to read a shot alone only where that would do', () => {
    for (const doc of [rows(12, 'env.houseExterior', 4), rows(38, 'env.houseExterior', 4), rows(38, 'env.forest', 4), rows(38, 'env.cityStreet', 2)]) {
      for (const [shotId, lines] of findLayoutHidden(doc, shotIdsOf(doc))) {
        const note = lines.map(words).find((line) => IS_NOTE.test(line));
        if (!note) continue;
        const alone = findLayoutHidden(doc, [shotId]).get(shotId)!.map(words);
        expect([shotId, /read this shot alone/u.test(note)]).toEqual([shotId, !alone.some((line) => IS_NOTE.test(line))]);
      }
    }
  });

  it('is enough for a few people in a set, four shots at once, and for a dozen read alone', () => {
    const four = rows(4, 'env.houseFull', 4);
    for (const lines of findLayoutHidden(four, shotIdsOf(four)).values()) expect(lines.map(words).filter((line) => IS_NOTE.test(line))).toEqual([]);
    for (const kit of ['env.houseExterior', 'env.cityStreet']) expect(said(rows(12, kit, 1)).filter((line) => IS_NOTE.test(line))).toEqual([]);
  });

  it('is not spent on building a scene again that is known to be too heavy for what is left', () => {
    const poses = vi.spyOn(PictureStage.prototype, 'showWhatMayHide');
    try {
      const doc = made(...people(40, (index) => [(index % 8) * 0.7 - 2.4, -Math.floor(index / 8) * 0.8]), front(6), ...sameShots(4));
      const answer = findLayoutHidden(doc, shotIdsOf(doc), [], 8_000_000);
      expect([...answer.values()]).toEqual(Array.from({ length: 4 }, () => [expect.objectContaining({ kind: 'hidden_unknown' })]));
      // One look told what the others would cost, and no other shot of the scene was begun.
      expect(poses).toHaveBeenCalledTimes(1);
    } finally {
      poses.mockRestore();
    }
  });

  it('counts marks and the points between them, before anything is built', () => {
    const poses = vi.spyOn(PictureStage.prototype, 'showWhatMayHide');
    const walked = (marks: number, points: number) => made(lasts(60), ...people(40, (index) => [index / 8, 0]), ...Array.from({ length: 40 }, (_, who) => ({
      op: 'set_marks', shotId: 'sh1', entityId: `p${who}`, marks: Array.from({ length: marks }, (_unused, at) => ({ time: at, x: at / 10, z: who / 8, gait: 'walk', ...(at ? { via: Array.from({ length: points }, (_none, point) => ({ x: (at - 1) / 10 + (point + 1) / 100, z: who / 8 })) } : {}) })),
    })));
    try {
      const heavy = walked(60, 8);
      expect(findLayoutHidden(heavy, ['sh1'], [], 14_000_000).get('sh1')).toEqual([hiddenNotWorkedOut({ alone: false })]);
      expect(poses).not.toHaveBeenCalled();
      findLayoutHidden(walked(2, 0), ['sh1'], [], 14_000_000);
      expect(poses).toHaveBeenCalled();
    } finally {
      poses.mockRestore();
    }
  });

  it('never leaves a report that reads as if nobody were hidden, and says so once', () => {
    const tooMuch: LayoutHiddenFinder = (doc, shotIds, asked) => findLayoutHidden(doc, shotIds, asked, 1);
    const [report] = reportShots(behind(), ['sh1'], { hidden: tooMuch });
    expect(report!.report).toContain('PROBLEMS: none found, but who is hidden was not worked out, as this shot is too full or too long: look at it');
    expect(report!.report.split('who is hidden')).toHaveLength(2);
    expect(report!.warnings[0]).toMatchObject({ kind: 'hidden_unknown' });
    // Nor does saying it cost a full report half its people.
    const full = rows(12, 'env.cityStreet', 1);
    const told = (text: string) => text.match(/\[p\d+ person/gu)!.length;
    expect(told(reportShots(full, ['sh1'], { hidden: tooMuch })[0]!.report)).toBeGreaterThanOrEqual(told(reportShots(full, ['sh1'])[0]!.report) - 2);
  });

  it('nor one where the drawing fails, or cannot be loaded, and the report stands', async () => {
    for (const load of [async () => ({ findLayoutHidden: () => { throw new Error('no such model'); } }), async () => { throw new Error('no such file'); }]) {
      const [report] = reportShots(behind(), ['sh1'], { hidden: await loadLayoutHidden(load) });
      expect(report!.report).toContain('PROBLEMS: none found, but who is hidden could not be worked out: look at the shot');
      expect(report!.report).toMatch(/Ana \[ana person\.woman\] in-frame 100%/u);
      expect(logBackendError).toHaveBeenCalledWith('layout_hidden_failed', expect.anything());
    }
  });

  it('nor lets one shot that cannot be drawn take the others of the answer with it', () => {
    const doc = made(wall(0, 2), ana, camera(WIDE), { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', durationS: 4 }, camera(WIDE, 'sh2'));
    const real = PictureStage.prototype.frameAt;
    const draws = vi.spyOn(PictureStage.prototype, 'frameAt').mockImplementation(function (this: PictureStage, ...asked) {
      if (this.shot.id === 'sh1') throw new Error('no such model');
      return real.apply(this, asked);
    });
    try {
      const answer = findLayoutHidden(doc, ['sh1', 'sh2']);
      expect(answer.get('sh1')).toEqual([HIDDEN_FAILED]);
      expect(answer.get('sh2')!.map(words)).toEqual([expect.stringMatching(/^error: Ana is hidden/u)]);
    } finally {
      draws.mockRestore();
    }
  });
});
