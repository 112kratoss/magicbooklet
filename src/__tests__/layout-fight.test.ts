// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { viewLayout } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_LIMITS, type LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import { describeLayoutOperations } from '@/lib/layout-agent-catalogue';
import { directFight, liesAt } from '@/lib/layout-fight';
import { FIGHT_MOVES, FIGHT_MOVE_IDS, FIGHT_REGIONS, fightMove, type FightMoveId } from '@/lib/layout-fight-moves';
import { applyLayoutOps, type LayoutOpError } from '@/lib/layout-ops';
import { hasMannequinRig, lengthOf, mannequinRig, sub } from '@/lib/layout-mannequin';
import { buildLayoutShotReport, renderLayoutShot } from '@/lib/layout-shot-report';
import { ASSET_CATALOG } from '@/vendor/blockout/engine/assets';
import { ShotEvaluator } from '@/vendor/blockout/engine/evaluate';
import { mulberry32 } from '@/vendor/blockout/engine/random';

import { LIMB_ENDS, measureFight, moments } from './fixtures/layout-fight-measure';

// `perform_fight`: a fight told beat by beat. What a grey sheet of the old fight showed wrong is
// measured here on the finished document: blows that do not reach, a fighter with their back turned,
// a reaction that comes before its blow, and a pace of less than one move a second.

type Beat = { atS: number; by: string; on: string; move: FightMoveId; at?: string; outcome?: string };

const person = (entityId: string, x: number, z = 0, more: object = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.man', x, z, label: entityId, ...more });
const pair = (gap = 1.2) => [person('red', -gap / 2), person('blue', gap / 2, 0, { assetId: 'person.woman' })];
const fight = (beats: Beat[], shotId = 'sh1') => ({ op: 'perform_fight', shotId, beats });

function staged(ops: unknown[], doc: LayoutDoc = createLayoutDoc()): LayoutDoc {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}
function refusals(ops: unknown[]): LayoutOpError[] {
  const result = applyLayoutOps(createLayoutDoc(), ops);
  if (result.ok) throw new Error('it was applied');
  return result.errors;
}
const refusal = (ops: unknown[]): LayoutOpError => refusals(ops)[0]!;

/** The beats as a refusal says to send them: at the times it gives, without those it says to leave out. */
function corrected(beats: Beat[], errors: readonly LayoutOpError[]): Beat[] {
  const told = new Map(errors.map((error) => [Number(/^beats\.(\d+)\.atS$/u.exec(error.path ?? '')?.[1] ?? NaN), error.message]));
  return beats.flatMap((beat, index) => {
    const message = told.get(index);
    if (message === undefined) return [beat];
    if (message.includes('leave it out')) return [];
    return [{ ...beat, atS: Number(/can arrive at ([\d.]+) s at the earliest/u.exec(message)![1]) }];
  });
}
/** The least time after `first` that `then` is taken at. */
function leastGap(first: Beat, then: Beat): number {
  const beats = [first, { ...then, atS: first.atS + 0.01 }];
  return corrected(beats, refusals([lasting(8), ...near(), fight(beats)]))[1]!.atS - first.atS;
}
const lasting = (durationS: number) => ({ op: 'update_shot', shotId: 'sh1', durationS });
const near = () => [person('red', -0.6), person('blue', 0.6)];

/** Sixteen blows in eight seconds, turn and turn about: two a second. */
const FAST: Beat[] = (
  [
    ['red', 'jab', 'blocked'],
    ['red', 'cross', 'lands'],
    ['blue', 'front_kick', 'dodged'],
    ['blue', 'hook', 'dodged'],
    ['red', 'uppercut', 'lands'],
    ['red', 'side_kick', 'lands'],
    ['blue', 'jab', 'dodged'],
    ['blue', 'roundhouse_kick', 'blocked'],
    ['red', 'low_sweep', 'dodged'],
    ['red', 'cross', 'lands'],
    ['blue', 'cross', 'blocked'],
    ['blue', 'elbow', 'lands'],
    ['red', 'high_kick', 'ducked'],
    ['red', 'hook', 'lands'],
    ['red', 'push_kick', 'lands'],
  ] as const
).map(([by, move, outcome], index) => ({ atS: 0.4 + index * 0.45, by, on: by === 'red' ? 'blue' : 'red', move, outcome }));
const FINISH: Beat = { atS: 7.2, by: 'red', on: 'blue', move: 'spinning_back_kick', outcome: 'knocks_down' };

describe('perform_fight', () => {
  const everyBlow = FIGHT_MOVE_IDS.flatMap((move) => fightMove(move).at.map((at) => [move, at] as const));

  it.each(everyBlow)('a %s to the %s ends on the other fighter at its moment', (move, at) => {
    for (const outcome of ['lands', 'staggers', 'knocks_down'] as const) {
      const seen = measureFight(staged([...pair(), fight([{ atS: 1.2, by: 'red', on: 'blue', move, at, outcome }])]));
      expect(seen.hits).toEqual([{ t: 1.2, by: 'red', on: 'blue', move, at, outcome }]);
      expect(seen.missedBy(seen.hits[0]!), outcome).toBeLessThan(0.03);
    }
  });

  it('reaches between people of different heights and scales, or says that it cannot', () => {
    let reached = 0;
    for (const [mine, theirs] of [['person.man', 'person.child'], ['person.child', 'person.man'], ['person.woman', 'person.elderly'], ['person.elderly', 'person.man']]) {
      for (const [move, at] of everyBlow) {
        const result = applyLayoutOps(createLayoutDoc(), [person('a', 0, 0, { assetId: mine }), person('b', 1.2, 0, { assetId: theirs, scale: 1.1 }), fight([{ atS: 1.2, by: 'a', on: 'b', move, at }])]);
        if (!result.ok) {
          expect(result.errors[0]!.message, `${mine} ${move} ${at}`).toMatch(/cannot reach the (head|body)/u);
          continue;
        }
        reached++;
        const seen = measureFight(result.doc);
        expect(seen.missedBy(seen.hits[0]!), `${mine} ${theirs} ${move} ${at}`).toBeLessThan(0.03);
      }
    }
    expect(reached).toBeGreaterThan(everyBlow.length * 2.5);
  });

  it('puts a forearm or a shin in the way of a blocked blow, and takes the head or the body out of the way of a dodged one', () => {
    for (const [move, at] of everyBlow) {
      const blocked = measureFight(staged([...pair(), fight([{ atS: 1.2, by: 'red', on: 'blue', move, at, outcome: 'blocked' }])]));
      const met = blocked.at(1.2);
      const points = met.get('blue')!.points;
      const end = met.get('red')!.points[fightMove(move).part][fightMove(move).side];
      const guards = at === 'legs' ? [points.knee.L, points.foot.L] : [points.elbow.L, points.hand.L, points.elbow.R, points.hand.R];
      expect(Math.min(...guards.map((place) => lengthOf(sub(place, end)))), `${move} ${at} blocked`).toBeLessThan(0.3);

      for (const outcome of at === 'head' ? ['dodged', 'ducked'] : ['dodged']) {
        const missed = measureFight(staged([...pair(), fight([{ atS: 1.2, by: 'red', on: 'blue', move, at, outcome }])])).at(1.2);
        const them = missed.get('blue')!.points;
        const fist = missed.get('red')!.points[fightMove(move).part][fightMove(move).side];
        const rig = mannequinRig('person.woman');
        const clear = at === 'head' ? lengthOf(sub(fist, them.head)) - rig.headR : at === 'body' ? lengthOf(sub(fist, them.chest)) - rig.bodyW / 2 : Math.min(them.foot.L.y, them.foot.R.y) - fist.y;
        expect(clear, `${move} ${at} ${outcome}`).toBeGreaterThan(0.06);
      }
    }
  });

  it('keeps the head of a fighter who ducked clear of the fist or the foot until it is back', () => {
    for (const move of FIGHT_MOVE_IDS.filter((id) => fightMove(id).at.includes('head'))) {
      const seen = measureFight(staged([person('red', -0.6), person('blue', 0.6), fight([{ atS: 1.2, by: 'red', on: 'blue', move, at: 'head', outcome: 'ducked' }])]));
      for (const t of moments(0.5, 0.02).map((after) => 1.1 + after)) {
        const now = seen.at(t);
        const end = now.get('red')!.points[fightMove(move).part][fightMove(move).side];
        expect(lengthOf(sub(end, now.get('blue')!.points.head)), `${move} at ${t}`).toBeGreaterThan(mannequinRig('person.man').headR);
      }
    }
  });

  it('holds two blows a second: every one arrives, nobody turns away, and the figures stay whole', () => {
    const doc = staged([...pair(), fight([...FAST, FINISH])]);
    expect(validateLayoutDoc(doc)).toEqual([]);
    const seen = measureFight(doc);
    expect(seen.hits).toHaveLength(16);
    expect(seen.hits.length / 8).toBeGreaterThanOrEqual(2);
    for (const hit of seen.hits.filter((one) => ['lands', 'staggers', 'knocks_down'].includes(one.outcome))) {
      expect(seen.missedBy(hit), `${hit.t} ${hit.move}`).toBeLessThan(0.03);
    }
    let before = seen.at(0);
    for (const t of moments(8, 0.02).slice(1)) {
      const now = seen.at(t);
      for (const id of ['red', 'blue']) {
        const mine = now.get(id)!;
        // Feet on the ground or above it, and no limb that jumps from one place to another.
        expect(Math.min(mine.points.foot.L.y, mine.points.foot.R.y), `${id} foot at ${t}`).toBeGreaterThan(-0.11);
        LIMB_ENDS(mine.points).forEach((end, index) => {
          expect(lengthOf(sub(end, LIMB_ENDS(before.get(id)!.points)[index]!)) / 0.02, `${id} limb ${index} at ${t}`).toBeLessThan(26);
        });
        // The spinning kick turns its back, and one on the ground faces nobody.
        if (t < FINISH.atS - 0.5) expect(seen.turnedFrom(now, id, id === 'red' ? 'blue' : 'red'), `${id} at ${t}`).toBeLessThan(85);
      }
      const apart = lengthOf(sub(now.get('red')!.state.position, now.get('blue')!.state.position));
      expect(apart, `apart at ${t}`).toBeGreaterThan(0.4);
      expect(apart, `apart at ${t}`).toBeLessThan(2);
      before = now;
    }
  });

  it('keeps a fighter who steps back facing the other, which the engine alone does not', () => {
    const seen = measureFight(staged([...pair(), fight([{ atS: 0.8, by: 'red', on: 'blue', move: 'push_kick', outcome: 'staggers' }])]));
    const start = seen.at(0.8).get('blue')!.state.position;
    expect(lengthOf(sub(seen.at(1.45).get('blue')!.state.position, start))).toBeGreaterThan(0.4);
    for (const t of moments(8, 0.05)) expect(seen.turnedFrom(seen.at(t), 'blue', 'red')).toBeLessThan(30);
  });

  it('times the reaction to the contact: nothing before it, the most of it within a tenth of a second', () => {
    const seen = measureFight(staged([...pair(), fight([{ atS: 1.5, by: 'red', on: 'blue', move: 'cross' }])]));
    const head = (t: number) => seen.at(t).get('blue')!.points.head;
    const back = (t: number) => head(t).x - head(1.5).x;
    expect(Math.abs(back(1.42))).toBeLessThan(0.06);
    expect(back(1.6)).toBeGreaterThan(0.25);
  });

  it('knocks a fighter off their feet, leaves them there, and gets them up only for a later beat', () => {
    const down = { atS: 1.2, by: 'red', on: 'blue', move: 'uppercut', outcome: 'knocks_down' } as const;
    const stays = measureFight(staged([...pair(), fight([down])]));
    for (const t of [2.2, 5, 8]) {
      const { points } = stays.at(t).get('blue')!;
      expect(points.head.y).toBeLessThan(0.45);
      expect(points.chest.y).toBeLessThan(0.45);
      expect(points.chest.y).toBeGreaterThan(0.08);
    }
    const rises = measureFight(staged([...pair(), fight([down, { atS: 4, by: 'blue', on: 'red', move: 'cross' }])]));
    expect(rises.at(2.6).get('blue')!.points.head.y).toBeLessThan(0.45);
    expect(rises.at(3.6).get('blue')!.points.head.y).toBeGreaterThan(1.2);
    expect(rises.missedBy(rises.hits[1]!)).toBeLessThan(0.03);
  });

  it('runs in a fighter who stands too far off, on their feet and in time', () => {
    const seen = measureFight(staged([person('red', -7), person('blue', 0), fight([{ atS: 3, by: 'red', on: 'blue', move: 'high_kick' }])]));
    expect(seen.at(0).get('red')!.state.position.x).toBeCloseTo(-7);
    expect(seen.missedBy(seen.hits[0]!)).toBeLessThan(0.03);
    expect(seen.evaluator.warnings()).toEqual([]);
  });

  it('draws no gait warning and no problem, however close they fight', () => {
    const report = buildLayoutShotReport(staged([...pair(), fight([...FAST, FINISH]), { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.4, z: 6, lookAt: { x: 0, y: 1, z: 0 } } }]), 'sh1');
    expect(report.problems.map((problem) => problem.message)).toEqual([]);
  });

  it('gives three people a fight, everyone facing whoever they fight', () => {
    const doc = staged([person('hero', 0), person('a', -2), person('b', 2), fight([
      { atS: 0.8, by: 'a', on: 'hero', move: 'cross', outcome: 'ducked' },
      { atS: 1.4, by: 'hero', on: 'a', move: 'side_kick', outcome: 'staggers' },
      { atS: 2, by: 'b', on: 'hero', move: 'hook', outcome: 'blocked' },
      { atS: 2.5, by: 'hero', on: 'b', move: 'uppercut', outcome: 'knocks_down' },
    ])]);
    const seen = measureFight(doc);
    expect(seen.missedBy(seen.hits[1]!)).toBeLessThan(0.03);
    expect(seen.missedBy(seen.hits[3]!)).toBeLessThan(0.03);
    expect(seen.turnedFrom(seen.at(2), 'b', 'hero')).toBeLessThan(45);
    expect(seen.turnedFrom(seen.at(2), 'hero', 'b')).toBeLessThan(45);
  });

  it('holds a long fight in the marks a track has, every beat kept', () => {
    const beats = Array.from({ length: LAYOUT_LIMITS.fightBeats }, (_, index): Beat => ({ atS: 0.5 + index * 0.98, by: index % 4 < 2 ? 'red' : 'blue', on: index % 4 < 2 ? 'blue' : 'red', move: index % 2 ? 'cross' : 'jab' }));
    const doc = staged([{ op: 'update_shot', shotId: 'sh1', durationS: 60 }, ...pair(), fight(beats)]);
    const seen = measureFight(doc);
    expect(seen.hits).toHaveLength(beats.length);
    for (const hit of seen.hits) expect(seen.missedBy(hit)).toBeLessThan(0.03);
    for (const track of seen.scene.blocking[0]!.tracks) expect(track.marks.length).toBeLessThanOrEqual(LAYOUT_LIMITS.marksPerTrack);
  });

  it('gives the same marks for the same beats, and nothing of the blow to a mark that outlives its target', () => {
    const ops = [...pair(), fight(FAST)];
    expect(JSON.stringify(staged(ops))).toBe(JSON.stringify(staged(ops)));
    const alone = staged([{ op: 'remove_entity', entityId: 'blue' }], staged(ops));
    expect(validateLayoutDoc(alone)).toEqual([]);
    expect(measureFight(alone).hits).toEqual([]);
  });

  it('parts two who start on one spot before the first blow, however soon it comes', () => {
    for (const atS of [0.5, 0.7, 2]) {
      const seen = measureFight(staged([person('red', 0), person('blue', 0), fight([{ atS, by: 'red', on: 'blue', move: 'jab' }, { atS: atS + 1, by: 'blue', on: 'red', move: 'hook' }])]));
      for (const hit of seen.hits) expect(seen.missedBy(hit), `at ${hit.t}`).toBeLessThan(0.03);
      const now = seen.at(atS);
      expect(lengthOf(sub(now.get('red')!.state.position, now.get('blue')!.state.position)), `first blow at ${atS}`).toBeGreaterThan(0.5);
      expect(seen.turnedFrom(now, 'red', 'blue')).toBeLessThan(60);
    }
  });

  it('refuses in plain words, naming the beat and the field', () => {
    const beat: Beat = { atS: 1, by: 'red', on: 'blue', move: 'jab' };
    const cases: [unknown[], string, RegExp][] = [
      [[...pair(), fight([{ ...beat, move: 'suplex' as FightMoveId }])], 'beats.0.move', /jab/u],
      [[...pair(), person('car', 5, 0, { assetId: 'vehicle.sedan' }), fight([{ ...beat, on: 'car' }])], 'beats.0.on', /fighters are people; "car" is vehicle\.sedan/u],
      [[...pair(), fight([{ ...beat, on: 'nobody' }])], 'beats.0.on', /nobody/u],
      [[...pair(), fight([{ ...beat, on: 'red' }])], 'beats.0.on', /cannot strike themselves/u],
      [[...pair(), fight([beat, { ...beat, atS: 1.1, move: 'cross' }])], 'beats.1.atS', /"red" is still busy with the beat at 1 s: it can arrive at 1\.29 s at the earliest$/u],
      [[...pair(), fight([{ ...beat, atS: 0.05 }])], 'beats.0.atS', /"red" needs time to wind up a jab: it can arrive at 0\.22 s at the earliest/u],
      [[...pair(), fight([{ ...beat, atS: 8.5 }])], 'beats.0.atS', /the shot ends at 8 s/u],
      [[...pair(), fight([{ ...beat, atS: 7.8, outcome: 'knocks_down' }])], 'beats.0.atS', /a fall takes 0\.74 s and the shot ends at 8 s/u],
      [[...pair(), fight([{ ...beat, outcome: 'knocks_down' }, { ...beat, atS: 2 }])], 'beats.1.atS', /"blue" is on the ground from 1\.74 s and takes 1 s to get up/u],
      [[...pair(), fight([{ ...beat, atS: 0.05, move: 'uppercut' }])], 'beats.0.atS', /needs time to wind up an uppercut/u],
      [[...pair(), fight([{ ...beat, at: 'legs' }])], 'beats.0.at', /a jab is aimed at the head or the body/u],
      [[...pair(), fight([{ ...beat, at: 'body', outcome: 'ducked' }])], 'beats.0.outcome', /only a blow to the head is ducked/u],
      [[person('red', -20), person('blue', 0), fight([beat])], 'beats.0.atS', /"red" is 20\.\d m from "blue": it can arrive at \d\.\d+ s at the earliest/u],
    ];
    for (const [ops, path, message] of cases) {
      const error = refusal(ops);
      expect(error.message).toMatch(message);
      expect(error.path).toBe(path);
    }
  });

  it('keeps every move within the wind-up it is given', () => {
    for (const [id, move] of Object.entries(FIGHT_MOVES)) expect(move.load, id).toBeLessThanOrEqual(0.32);
  });
});

describe('a fight sent with beats that come too early', () => {
  const mulberry = (seed: number) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  it('gives the time both fighters are ready, not only the first one looked at', () => {
    const beats: Beat[] = [
      { atS: 1, by: 'red', on: 'blue', move: 'jab', outcome: 'staggers' },
      { atS: 1.1, by: 'red', on: 'blue', move: 'jab' },
    ];
    const errors = refusals([...pair(), fight(beats)]);
    expect(errors.map((error) => error.message)).toEqual(['"blue" is still busy with the beat at 1 s: it can arrive at 1.45 s at the earliest']);
    expect(staged([...pair(), fight(corrected(beats, errors))])).toBeTruthy();
  });

  it.each([2, 3])('tells every one of them at once, with times that are taken: %i people, whatever they do', (people) => {
    const ids = ['red', 'blue', 'green'].slice(0, people);
    let refused = 0;
    let most = 0;
    for (let seed = 1; seed <= 60; seed++) {
      const rng = mulberry(seed);
      const one = <T,>(from: readonly T[]): T => from[Math.floor(rng() * from.length)]!;
      const beats = Array.from({ length: 16 }, (_, index): Beat => {
        const by = one(ids);
        return { atS: Math.round((0.4 + index * 0.45) * 100) / 100, by, on: one(ids.filter((id) => id !== by)), move: one(FIGHT_MOVE_IDS), outcome: one(['lands', 'staggers', 'blocked', 'dodged', ...(seed % 4 ? [] : ['knocks_down'])]) };
      });
      // In a shot with room for all of it, and in one that ends too soon.
      const ops = (sent: Beat[]) => [lasting(seed % 5 ? 20 : 8), ...ids.map((id, index) => person(id, index * (seed % 3 ? 1.2 : 5))), fight(sent)];
      const first = applyLayoutOps(createLayoutDoc(), ops(beats));
      if (first.ok) continue;
      refused++;
      most = Math.max(most, first.errors.length);
      const second = applyLayoutOps(createLayoutDoc(), ops(corrected(beats, first.errors)));
      expect(second.ok ? [] : second.errors, `seed ${seed}`).toEqual([]);
    }
    expect(refused).toBeGreaterThan(40);
    expect(most).toBeGreaterThan(5);
  });

  it('names no more of them than a refusal holds', () => {
    const beats = Array.from({ length: LAYOUT_LIMITS.fightBeats }, (_, index): Beat => ({ atS: 0.5 + index * 0.1, by: 'red', on: 'blue', move: 'jab' }));
    const errors = refusals([lasting(60), ...pair(), fight(beats)]);
    expect(errors).toHaveLength(LAYOUT_LIMITS.issues);
    expect(errors[0]!.message).toMatch(/\(59 beats to change: the times given go together\)$/u);
  });

  it('gets a fighter up off the ground, and then across to someone out of reach', () => {
    const three = [person('hero', 0), person('a', 1.2), person('b', -5)];
    for (const atS of [4, 6, 7.5]) {
      const seen = measureFight(staged([...three, fight([{ atS: 1, by: 'a', on: 'hero', move: 'cross', outcome: 'knocks_down' }, { atS, by: 'hero', on: 'b', move: 'cross' }])]));
      expect(seen.missedBy(seen.hits[1]!), `at ${atS}`).toBeLessThan(0.03);
      expect(seen.evaluator.warnings()).toEqual([]);
    }
    const beats: Beat[] = [{ atS: 1, by: 'a', on: 'hero', move: 'cross', outcome: 'knocks_down' }, { atS: 2.5, by: 'hero', on: 'b', move: 'cross' }];
    expect(staged([...three, fight(corrected(beats, refusals([...three, fight(beats)])))])).toBeTruthy();
  });
});

describe('what a beat takes out of a fighter', () => {
  /** How a fighter can come to a moment: their own move, or something done to them. */
  const own = FIGHT_MOVE_IDS.map((move): Beat => ({ atS: 1.2, by: 'red', on: 'blue', move }));
  const met: Beat[] = [
    ...(['lands', 'staggers', 'blocked', 'dodged', 'ducked'] as const).map((outcome): Beat => ({ atS: 1.2, by: 'blue', on: 'red', move: 'cross', at: 'head', outcome })),
    ...(['lands', 'staggers', 'blocked', 'dodged'] as const).map((outcome): Beat => ({ atS: 1.2, by: 'blue', on: 'red', move: 'low_sweep', outcome })),
  ];

  it.each([
    ['one of their own moves after another', own, own],
    ['a move of their own after one that met them', met, own],
    ['one that meets them after a move of their own', own, met],
    ['one that meets them after another', met, met],
  ])('nobody springs up, drops or whips round, as close together as is allowed: %s', (_what, firsts, thens) => {
    for (const first of firsts) {
      for (const then of thens) {
        const gap = leastGap(first, then);
        const next = first.atS + gap;
        const seen = measureFight(staged([lasting(8), ...near(), fight([first, { ...then, atS: next }])]));
        const told = `${first.by} ${first.move} ${first.outcome ?? ''}, ${then.by} ${then.move} ${then.outcome ?? ''} ${gap.toFixed(2)} s on`;
        let before = seen.at(first.atS - 0.06).get('red')!;
        for (let t = first.atS - 0.05; t < next + 0.05; t += 0.01) {
          const now = seen.at(t).get('red')!;
          expect(Math.abs(now.points.pelvis.y - before.points.pelvis.y) / 0.01, `hips, ${told}, at ${t.toFixed(2)}`).toBeLessThan(2.8);
          const turn = now.state.heading - before.state.heading;
          expect((Math.abs(Math.atan2(Math.sin(turn), Math.cos(turn))) * 180) / Math.PI / 0.01, `turn, ${told}, at ${t.toFixed(2)}`).toBeLessThan(1200);
          LIMB_ENDS(now.points).forEach((end, index) => {
            expect(lengthOf(sub(end, LIMB_ENDS(before.points)[index]!)) / 0.01, `limb ${index}, ${told}, at ${t.toFixed(2)}`).toBeLessThan(24);
          });
          before = now;
        }
      }
    }
  });

  it('says in its notes where each move goes and how far apart beats have to be, and both are so', () => {
    const notes = describeLayoutOperations(['perform_fight'])[0]!.notes!.join(' ');
    const usual = Object.fromEntries(FIGHT_REGIONS.map((region) => [region, new RegExp(`the ${region}: ([a-z_, ]+)`, 'u').exec(notes)![1]!.split(', ')]));
    for (const move of FIGHT_MOVE_IDS) {
      const [hit] = measureFight(staged([...pair(), fight([{ atS: 1.2, by: 'red', on: 'blue', move }])])).hits;
      expect(usual[hit!.at], move).toContain(move);
      for (const region of FIGHT_REGIONS) if (region !== hit!.at) expect(usual[region], move).not.toContain(move);
    }

    const [, enough, more, down, first] = /: ([\d.]+) s apart is enough, ([\d.]+) s after .*; ([\d.]+) s after they are knocked_down.*The first beat: from ([\d.]+) s/u.exec(notes)!.map(Number);
    const slow: FightMoveId[] = ['high_kick', 'side_kick', 'roundhouse_kick', 'spinning_back_kick', 'low_sweep'];
    for (const before of [...own, ...met]) {
      for (const then of [...own, ...met]) {
        const hard = then.by === before.by ? slow.includes(before.move) : ['staggers', 'dodged', 'ducked'].includes(before.outcome ?? 'lands');
        expect(leastGap(before, then), `${before.move} ${before.outcome} then ${then.by} ${then.move}`).toBeLessThanOrEqual((hard ? more! : enough!) + 1e-9);
      }
    }
    for (const then of own) {
      expect(leastGap({ atS: 1.2, by: 'blue', on: 'red', move: 'cross', outcome: 'knocks_down' }, then)).toBeLessThanOrEqual(down! + 1e-9);
      expect(staged([...near(), fight([{ ...then, atS: first! }])])).toBeTruthy();
    }
  });
});

describe('a blow that does not reach', () => {
  const PEOPLE = ['man', 'woman', 'child', 'elderly'] as const;
  const named = new Map(FIGHT_MOVE_IDS.map((id) => [fightMove(id).name as string, id]));
  const two = (mine: string, theirs: string, scale = 1) => [person('a', 0, 0, { assetId: `person.${mine}`, scale }), person('b', 1.2, 0, { assetId: `person.${theirs}` })];

  /** Every way out of it that a refusal names. */
  function advised(message: string): Pick<Beat, 'move' | 'at'>[] {
    const own = /with an? ([a-z ]+):/u.exec(message)![1]!;
    const elsewhere = [...message.matchAll(/aim it at the (\w+)/gu)].map(([, at]) => ({ move: named.get(own)!, at }));
    const others = [...message.matchAll(/use ((?:an? [a-z ]+?)(?: or an? [a-z ]+?)*) to the (\w+)/gu)].flatMap(([, moves, at]) =>
      moves!.split(' or ').map((move) => ({ move: named.get(move.replace(/^an? /u, ''))!, at })),
    );
    return [...elsewhere, ...others];
  }
  /** The beats as the refusal says to send them, the first thing it names of each. */
  function obeyed(beats: Beat[], errors: readonly LayoutOpError[]): Beat[] {
    const next = beats.map((beat) => ({ ...beat }));
    for (const { path, message } of errors) {
      const [, nth, field] = /^beats\.(\d+)\.(\w+)$/u.exec(path!)!;
      const beat = next[Number(nth)]!;
      if (field === 'atS') beat.atS = Number(/can arrive at ([\d.]+) s at the earliest/u.exec(message)![1]);
      else if (field === 'outcome') beat.outcome = 'dodged';
      else if (message.includes('is aimed at')) delete beat.at;
      else Object.assign(beat, advised(message)[0]);
    }
    return next;
  }

  it('is refused with ones that do, whoever strikes whom', () => {
    let refused = 0;
    for (const mine of PEOPLE) {
      for (const theirs of PEOPLE) {
        for (const scale of [0.8, 1, 1.6]) {
          for (const move of FIGHT_MOVE_IDS) {
            for (const at of fightMove(move).at) {
              const beat: Beat = { atS: 2, by: 'a', on: 'b', move, at };
              const result = applyLayoutOps(createLayoutDoc(), [...two(mine, theirs, scale), fight([beat])]);
              if (result.ok) continue;
              refused++;
              const [{ message, path }] = result.errors as [LayoutOpError];
              expect(path).toBe('beats.0.at');
              const ways = advised(message);
              expect(ways.length, message).toBeGreaterThan(0);
              for (const way of ways) staged([...two(mine, theirs, scale), fight([{ ...beat, ...way }])]);
            }
          }
        }
      }
    }
    expect(refused).toBeGreaterThan(20);
  });

  it('tells a field once: where a blow does reach, and not where it was wrongly aimed too', () => {
    const errors = refusals([person('kid', 0, 0, { assetId: 'person.child' }), person('man', 1.2), fight([{ atS: 2, by: 'kid', on: 'man', move: 'front_kick', at: 'head' }])]);
    expect(errors.map((error) => error.path)).toEqual(['beats.0.at']);
    expect(errors[0]!.message).toMatch(/cannot reach/u);
  });

  it('tells every beat that cannot be played in one answer: out of reach, a wrong word and too early', () => {
    const kid = two('child', 'man');
    const kicks: Beat[] = [
      { atS: 2, by: 'a', on: 'b', move: 'high_kick' },
      { atS: 2.8, by: 'a', on: 'b', move: 'roundhouse_kick' },
      { atS: 3.6, by: 'a', on: 'b', move: 'elbow' },
    ];
    expect(refusals([...kid, fight(kicks)]).map((error) => error.path)).toEqual(['beats.0.at', 'beats.1.at', 'beats.2.at']);
    const words: Beat[] = [
      { atS: 1, by: 'a', on: 'b', move: 'jab', at: 'body', outcome: 'ducked' },
      { atS: 1.3, by: 'a', on: 'b', move: 'cross' },
      { atS: 1.6, by: 'a', on: 'b', move: 'side_kick' },
    ];
    expect(refusals([...near().map((one) => ({ ...one, entityId: one.entityId === 'red' ? 'a' : 'b' })), fight(words)]).map((error) => error.path)).toEqual(['beats.0.outcome', 'beats.2.atS']);

    let refused = 0;
    for (let seed = 1; seed <= 80; seed++) {
      const one = <T,>(from: readonly T[], nth: number): T => from[(seed * 7 + nth * 13 + ((seed * nth) >> 1)) % from.length]!;
      const beats = Array.from({ length: 8 }, (_, nth): Beat => ({
        atS: 1 + nth * 0.55,
        ...(one([true, false], nth) ? { by: 'a', on: 'b' } : { by: 'b', on: 'a' }),
        move: one(FIGHT_MOVE_IDS, nth),
        at: one([undefined, 'head', 'body', 'legs'], nth),
        outcome: one(['lands', 'blocked', 'dodged', 'ducked', 'staggers'], nth),
      }));
      const people = [lasting(20), ...two(PEOPLE[seed % 4]!, PEOPLE[(seed >> 2) % 4]!)];
      const first = applyLayoutOps(createLayoutDoc(), [...people, fight(beats)]);
      if (first.ok) continue;
      refused++;
      const second = applyLayoutOps(createLayoutDoc(), [...people, fight(obeyed(beats, first.errors))]);
      expect(second.ok ? [] : second.errors, `seed ${seed}`).toEqual([]);
    }
    expect(refused).toBeGreaterThan(40);
  });

  it('says in its notes what a child reaches a grown person with', () => {
    const note = describeLayoutOperations(['perform_fight'])[0]!.notes!.find((one) => one.startsWith('A child reaches'))!;
    const [, head, body, legs] = /the head with ([^:]+), the body with those or ([a-z_]+), the legs with (.+)\.$/u.exec(note)!;
    const moves = (words: string) => words.split(/, | or /u);
    const told = { head: moves(head!), body: [...moves(head!), body!], legs: moves(legs!) };
    for (const move of FIGHT_MOVE_IDS) {
      for (const at of fightMove(move).at) {
        const result = applyLayoutOps(createLayoutDoc(), [...two('child', 'man'), fight([{ atS: 2, by: 'a', on: 'b', move, at }])]);
        expect(result.ok, `${move} ${at}`).toBe(told[at].includes(move));
      }
    }
  });
});

describe('what comes after a fight', () => {
  const before = [person('a', 0), person('b', 1.2), fight([{ atS: 1, by: 'a', on: 'b', move: 'jab' }, { atS: 2, by: 'a', on: 'b', move: 'cross' }])];
  const goes = (time: number, x: number, more: object = {}) => ({ op: 'add_mark', shotId: 'sh1', entityId: 'a', mark: { time, x, z: 0, gait: 'walk', ...more } });
  const told = (doc: LayoutDoc) => buildLayoutShotReport(doc, 'sh1').problems.map((problem) => problem.message);

  it('leaves room for it: the guard is held from a second after the last beat', () => {
    const doc = staged(before);
    for (const track of doc.scenes[0]!.blocking[0]!.tracks) expect(track.marks.at(-1)!.time).toBeLessThanOrEqual(3);
    const seen = measureFight(doc);
    for (const id of ['a', 'b']) expect(seen.at(8).get(id)!.points.hand.R.y).toBeGreaterThan(1.1);
    expect(told(staged([goes(8, -5)], doc))).toEqual([]);
    expect(told(staged([goes(5, -2)], doc))).toEqual([]);
    expect(staged([lasting(5)], doc).scenes[0]!.shots[0]!.duration).toBe(5);
    expect(staged([lasting(5), before[2]], doc).scenes[0]!.shots[0]!.duration).toBe(5);
  });

  it('names the time a shorter second shot has to have, and that is enough', () => {
    const second = (durationS: number) => ({ op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', durationS });
    const jab = fight([{ atS: 2.5, by: 'a', on: 'b', move: 'jab' }]);
    expect(refusal([...before.slice(0, 2), second(2), jab])).toMatchObject({ path: 'shotId', message: expect.stringMatching(/"sh2" .* ends at 2 s, before this fight does: lengthen it to 2\.5 s/u) });
    expect(staged([...before.slice(0, 2), second(2.5), jab])).toBeTruthy();
  });

  it('gets somebody who was knocked down to their feet before they go anywhere', () => {
    const down = staged([before[0], before[1], fight([{ atS: 2, by: 'b', on: 'a', move: 'cross', outcome: 'knocks_down' }])]);
    const doc = staged([goes(7, -4)], down);
    expect(told(doc)).toEqual([]);
    const seen = measureFight(doc);
    const lay = seen.at(3).get('a')!.state.position;
    for (const t of moments(4, 0.05).map((after) => 3 + after)) {
      const { state } = seen.at(t).get('a')!;
      if (lengthOf(sub(state.position, lay)) > 0.1) expect(Math.abs(state.joints?.bodyPitch ?? 0), `at ${t}`).toBeLessThan(0.1);
    }
    expect(seen.at(7).get('a')!.state.position.x).toBeCloseTo(-4);
    expect(validateLayoutDoc(doc)).toEqual([]);
    // Moved again, they are not made to get up twice.
    const marks = (one: LayoutDoc) => one.scenes[0]!.blocking[0]!.tracks.find((track) => track.entityId === 'a')!.marks.length;
    expect(marks(staged([goes(7, -4.5)], doc))).toBe(marks(doc));

    const hurried = buildLayoutShotReport(staged([goes(3.4, -4)], down), 'sh1').problems.filter((problem) => problem.kind === 'slides_lying');
    expect(hurried).toEqual([expect.objectContaining({ severity: 'error', entityIds: ['a'], message: expect.stringMatching(/^a slides along the ground from 2\.7s to 3\.4s: .* need 1 s to get up/u) })]);
  });

  it('has somebody who gets up where they fell face as they did, and one who goes on the way they go', () => {
    // As it was found on the live site: facing the other, brought down by a kick, told to stand there.
    const facing = [lasting(15), person('a', -0.8, 0, { headingDeg: -90 }), person('b', 0.8, 0, { headingDeg: 90 })];
    const down = staged([...facing, fight([{ atS: 9.6, by: 'b', on: 'a', move: 'spinning_back_kick', outcome: 'knocks_down' }])]);
    const { x, z } = trackOf(down).at(-1)!.position;
    const at = (doc: LayoutDoc, t: number) => new ShotEvaluator(doc.scenes[0]!, doc.scenes[0]!.shots[0]!).evaluate(t).entities.find((one) => one.entityId === 'a')!;
    // How far they are turned from the other, who is at +x.
    const away = (doc: LayoutDoc, t: number) => Math.acos(-Math.sin(at(doc, t).heading));
    expect(away(down, 9.4)).toBeLessThan(0.3);
    for (const [offX, offZ] of [[0, 0], [0.004, 0], [-0.1, 0], [0.05, -0.08]] as const) {
      const doc = staged([goes(11.7, x + offX, { z: z + offZ, gait: 'stand' })], down);
      for (const t of moments(5, 0.05).map((after) => 10 + after)) {
        expect(away(doc, t), `${offX}, ${offZ} at ${t}`).toBeLessThan(0.3);
        // Nobody strides on the spot while they come to a stand.
        if (t > 11.45) expect(at(doc, t).gait, `at ${t}`).toBe('stand');
      }
      expect(at(doc, 14).position).toMatchObject({ x: x + offX, z: z + offZ });
      expect(told(doc)).toEqual([]);
      // Standing on there later, they still do.
      expect(away(staged([goes(14, x + offX, { z: z + offZ, gait: 'stand' })], doc), 14.5)).toBeLessThan(0.3);
    }
    expect(away(staged([goes(14, x - 2, { z })], down), 14.5)).toBeGreaterThan(3);
    expect(away(staged([goes(14, x - 2, { z, faceHeadingDeg: -90 })], down), 14.5)).toBeCloseTo(0);
    const turned = staged([goes(11.7, x, { z, gait: 'stand', faceHeadingDeg: 180 })], down);
    expect(at(turned, 14).heading).toBeCloseTo(Math.PI);
  });

  it('leaves somebody standing after a fight until the time they are told to sit, lie, fall or talk', () => {
    const over = staged([lasting(8), person('a', -0.6), person('b', 0.6), fight([{ atS: 1, by: 'b', on: 'a', move: 'jab', outcome: 'lands' }])]);
    const last = trackOf(over).at(-1)!;
    const gaitAt = (doc: LayoutDoc, t: number) => new ShotEvaluator(doc.scenes[0]!, doc.scenes[0]!.shots[0]!).evaluate(t).entities.find((one) => one.entityId === 'a')!.gait;
    expect(last.time).toBeLessThan(5);
    for (const gait of ['sit', 'lie', 'fall', 'gesture', 'stand']) {
      const doc = staged([goes(6, last.position.x, { z: last.position.z, gait })], over);
      for (let t = last.time + 0.05; t < 6; t += 0.25) expect(gaitAt(doc, t), `${gait} at ${t}`).toBe('stand');
      expect(gaitAt(doc, 6.5)).toBe(gait);
    }
  });

  it('gets somebody up from their face too, and lets them swim', () => {
    const lasts = lasting(20);
    const moves = (presetId: string) => [lasts, person('a', 0), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId }];
    const slides = (doc: LayoutDoc) => buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind === 'slides_lying');
    // They do push-ups for as long as the shot lasted when they were told to.
    const pushedUp = staged([lasting(13), ...moves('push-ups').slice(1)]);
    const seen = measureFight(staged([lasts, goes(17, 3)], pushedUp));
    expect(seen.at(13.5).get('a')!.points.head.y).toBeLessThan(1);
    const up = seen.at(15.3).get('a')!;
    expect(up.points.head.y).toBeGreaterThan(1.5);
    expect(Math.min(up.points.foot.L.y, up.points.foot.R.y)).toBeLessThan(0.1);
    for (const id of ['push-ups', 'swim-freestyle', 'trip-and-fall-flat', 'knocked-down']) expect(slides(staged(moves(id))), id).toEqual([]);
  });

  const springsUp = (doc: LayoutDoc) => buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind === 'springs_up').map((problem) => problem.message);
  const slid = (doc: LayoutDoc) => told(doc).filter((message) => message.includes('slides'));
  /** `a` on their back at x 0 or so, from 2.7 s. */
  const floored = (more: object = {}) => staged([lasting(12), person('a', 0, 0, more), before[1], fight([{ atS: 2, by: 'b', on: 'a', move: 'cross', outcome: 'knocks_down' }])]);
  const trackOf = (doc: LayoutDoc) => doc.scenes[0]!.blocking[0]!.tracks.find((track) => track.entityId === 'a')!.marks;
  const pitch = (doc: LayoutDoc, t: number) => measureFight(doc).at(t).get('a')!.state.joints?.bodyPitch ?? 0;
  const lies = (doc: LayoutDoc) => trackOf(doc).findLast((mark) => liesAt(mark))!;
  /** Every tenth of a second they are down, as spans: once is one fall. */
  const spells = (doc: LayoutDoc, until: number): [number, number][] => {
    const seen = measureFight(doc);
    const found: [number, number][] = [];
    for (let t = 0; t <= until * 10; t++) {
      if (Math.abs(seen.at(t / 10).get('a')!.state.joints?.bodyPitch ?? 0) <= 0.5) continue;
      const last = found.at(-1);
      if (last && t / 10 - last[1] < 0.15) last[1] = t / 10;
      else found.push([t / 10, t / 10]);
    }
    return found;
  };

  it.each(['walk', 'stand', 'sit', 'crouch', 'jog', 'run', 'lie', 'fall'])('takes a mark where they lie, told %s', (gait) => {
    const down = floored();
    const { x, z } = lies(down).position;
    for (const time of [3.7, 3.75, 4, 7]) {
      const doc = staged([goes(time, x, { z, gait })], down);
      expect(told(doc), `${gait} at ${time}`).toEqual([]);
      expect(Math.abs(pitch(doc, time)) > 0.5, `${gait} at ${time}`).toBe(gait === 'lie' || gait === 'fall');
    }
  });

  it('lets one who is told to lie there lie as they fell, and gets them up for what comes after', () => {
    const down = floored();
    const { x, z } = lies(down).position;
    const stays = staged([goes(7, x + 0.03, { z, gait: 'lie' })], down);
    for (const t of [3, 5, 6.9, 7, 9, 12]) expect(pitch(stays, t), `at ${t}`).toBeCloseTo(lies(down).joints!.bodyPitch!, 5);
    const later = staged([goes(11, -3)], stays);
    expect(spells(later, 12)).toHaveLength(1);
    expect(told(later)).toEqual([]);
    const lying = trackOf(stays).at(-1)!;
    expect(viewLayout(stays, { marksOf: ['a'] }).scenes[0]!.entities).toEqual(expect.arrayContaining([expect.objectContaining({ marks: expect.arrayContaining([expect.objectContaining({ mark_id: lying.id, gait: 'lie', face_heading_deg: expect.any(Number) })]) })]));
    const walked = staged([{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: lying.id, gait: 'walk', x: -2 }], stays);
    expect(pitch(walked, 7)).toBe(0);
    expect(told(walked)).toEqual([]);
    // Too far off to lie down in the place they fell: they go there on their feet.
    const elsewhere = staged([{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: lying.id, x: -3 }], stays);
    expect(slid(elsewhere)).toEqual([]);
    expect(pitch(elsewhere, 6.5)).toBe(0);
  });

  it('gets them up however quick or short the way is', () => {
    const down = floored();
    const { x, z } = lies(down).position;
    for (const gait of ['run', 'jog', 'walk']) {
      for (const far of [0.02, 0.1, 0.3, 0.6, 0.8, 1.5, 2.5]) {
        const doc = staged([goes(10, x - far, { z, gait })], down);
        const [[, up] = [0, 0], ...again] = spells(doc, 12);
        expect(again, `${gait} ${far} m`).toEqual([]);
        // On their back until it is time, and not tipped upright over the seconds between.
        expect(pitch(doc, 6.5), `${gait} ${far} m`).toBeGreaterThan(1);
        expect(up).toBeLessThan(9.6);
        expect(pitch(doc, 9.75)).toBeCloseTo(0, 5);
        expect(slid(doc), `${gait} ${far} m`).toEqual([]);
      }
    }
  });

  it('goes by the whole of a way that bends, and never refuses one for want of a moment to get up', () => {
    const down = floored();
    for (const time of [4.4, 5.5, 6, 7, 9]) {
      const doc = staged([goes(time, -4, { gait: 'run', via: [{ x: -1, z: 6 }] })], down);
      expect(validateLayoutDoc(doc)).toEqual([]);
      if (time >= 6) expect(told(doc), `at ${time}`).toEqual([]);
    }
  });

  it('works out again how somebody gets up when what they get up for is moved, joined by another or taken away', () => {
    const down = floored();
    const fallen = spells(down, 12);
    const doc = staged([goes(10, -2)], down);
    const walk = trackOf(doc).at(-1)!;
    const there = (one: LayoutDoc, t: number) => measureFight(one).at(t).get('a')!.state.position.x;
    expect(told(doc)).toEqual([]);

    const sooner = staged([{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: walk.id, time: 5 }], doc);
    expect(trackOf(sooner).map(({ id: _id, ...mark }) => mark)).toEqual(trackOf(staged([goes(5, -2)], down)).map(({ id: _id, ...mark }) => mark));
    const joined = staged([goes(6, -1.5)], doc);
    for (const [one, at] of [[sooner, 5], [joined, 10]] as const) {
      expect(spells(one, 12)).toHaveLength(1);
      expect(there(one, at)).toBeCloseTo(-2);
      expect(there(one, 12)).toBeCloseTo(-2);
      expect(slid(one)).toEqual([]);
    }
    expect(there(joined, 6)).toBeCloseTo(-1.5);

    const gone = staged([{ op: 'remove_mark', shotId: 'sh1', entityId: 'a', markId: walk.id }], doc);
    expect(spells(gone, 12)).toEqual(fallen);
    expect(trackOf(gone)).toEqual(trackOf(down));

    const shifted = staged([{ op: 'shift_marks', shotId: 'sh1', entityId: 'a', fromS: 9.5, byS: -4 }], doc);
    expect(spells(shifted, 12)).toHaveLength(1);
    expect(there(shifted, 6)).toBeCloseTo(-2);
    // Another size is another pace, and a move takes all of it along.
    const child = staged([{ op: 'move_entity', entityId: 'a', scale: 0.6, x: 3 }], doc);
    expect(spells(child, 12)).toHaveLength(1);
    expect(there(child, 10)).toBeCloseTo(1);
    expect(slid(child)).toEqual([]);
  });

  it('does not let a second fight in one batch take the first away unsaid', () => {
    const jab = (atS: number, by: string, on: string): Beat => ({ atS, by, on, move: 'jab' });
    const people = [person('a', 0), person('b', 1.2), person('c', 20), person('d', 21.2)];
    const error = refusal([...people, fight([jab(1.5, 'a', 'b'), jab(2.5, 'b', 'a')]), fight([jab(4, 'c', 'b')])]);
    expect(error).toMatchObject({ index: 5, op: 'perform_fight', path: 'beats', message: '"b" fights in operation 5 already, and this would replace all of it: send every beat of the people who meet in one perform_fight' });
    expect(describeLayoutOperations(['perform_fight'])[0]!.notes!.join(' ')).toContain("all of a person's beats go in one perform_fight");
    // Two others in the same batch, and the same two in the next one, are no concern of it.
    const doc = staged([...people, fight([jab(1.5, 'a', 'b')]), fight([jab(2, 'c', 'd')])]);
    expect(buildLayoutShotReport(staged([fight([jab(4, 'a', 'b')])], doc), 'sh1').hits).toHaveLength(2);
  });

  it('lets nobody lie down in the air, or by way of somewhere else', () => {
    const down = floored();
    const { x, z } = lies(down).position;
    const risen = staged([goes(7, x, { z, y: 2, gait: 'lie' })], down);
    const round = staged([goes(7, x, { z, gait: 'lie', via: [{ x, z: z + 2 }] })], down);
    for (const [doc, off] of [[risen, (at: { x: number; y: number; z: number }) => at.y], [round, (at: { x: number; y: number; z: number }) => Math.abs(at.z - z)]] as const) {
      const seen = measureFight(doc);
      expect(Math.max(...moments(7, 0.1).map((t) => off(seen.at(t).get('a')!.state.position)))).toBeGreaterThan(1);
      for (const t of moments(7, 0.1).filter((at) => at > 3)) {
        const { position, joints } = seen.at(t).get('a')!.state;
        if (off(position) > 0.1) expect(Math.abs(joints?.bodyPitch ?? 0), `at ${t}`).toBeLessThan(0.1);
      }
      expect(slid(doc)).toEqual([]);
    }
    // Where there is no time to get up it is told, with the bend counted in: both ends are in one place.
    expect(slid(staged([goes(3.6, x, { z, gait: 'walk', via: [{ x, z: z + 1.2 }] })], down))).toHaveLength(1);
  });

  it('refuses to stand somebody up in the middle of their fall, and takes the time it gives', () => {
    const down = floored();
    const fall = trackOf(down).filter(liesAt);
    const { x, z } = fall.at(-1)!.position;
    const change = (doc: LayoutDoc, markId: string, gait: string) => applyLayoutOps(doc, [{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId, gait }]);
    for (const { id } of fall) {
      const result = change(down, id, 'stand');
      if (result.ok) throw new Error('it was applied');
      const [error] = result.errors;
      expect(error!.path).toBe('gait');
      const [, at] = /^"a" is lying at [\d.]+ s: to have them on their feet, add a mark at ([\d.]+) s or later with that gait$/u.exec(error!.message)!;
      expect(Number(at) - fall.at(-1)!.time).toBeGreaterThanOrEqual(1.3);
      const doc = staged([goes(Number(at), x, { z, gait: 'stand' })], down);
      expect(told(doc)).toEqual([]);
      expect(pitch(doc, Number(at))).toBe(0);
      // Told to lie, it does already.
      const same = change(down, id, 'lie');
      expect(same.ok && trackOf(same.doc)).toEqual(trackOf(down));
    }
    // Only where they are to be is another moment for it, sent in one with the gait, and there is time.
    const mark = fall.at(-1)!;
    const moved = (doc: LayoutDoc, more: object) => applyLayoutOps(doc, [{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: mark.id, ...more }]);
    const walks = moved(down, { gait: 'walk', time: 6 });
    if (!walks.ok) throw new Error(JSON.stringify(walks.errors));
    expect(told(walks.doc)).toEqual([]);
    expect([pitch(walks.doc, 4) > 0.5, pitch(walks.doc, 6)]).toEqual([true, 0]);
    expect(moved(down, { gait: 'walk', time: 3.2 })).toMatchObject({ ok: false, errors: [{ message: expect.stringContaining('add a mark at 4.1 s or later') }] });
    const far = moved(down, { gait: 'lie', time: 9, x: x - 3 });
    if (!far.ok) throw new Error(JSON.stringify(far.errors));
    expect(slid(far.doc)).toEqual([]);
    expect(measureFight(far.doc).at(9).get('a')!.state.position.x).toBeCloseTo(x - 3);

    // After they are told to lie on, the time is after that; and a mark that comes too soon is the one to move.
    for (const [time, holdS] of [[3.4, 0], [3.9, 0], [3.4, 2]] as const) {
      const on = staged([goes(time, x, { z, gait: 'lie', holdS })], down);
      const [error] = (change(on, mark.id, 'stand') as { errors: { message: string }[] }).errors;
      const at = Number(/add a mark at ([\d.]+) s/u.exec(error!.message)![1]);
      expect(at - time - holdS).toBeGreaterThanOrEqual(1.3 - 1e-9);
      expect(told(staged([goes(at, x, { z, gait: 'stand' })], on))).toEqual([]);
    }
    expect(change(staged([goes(3.3, x, { z, gait: 'stand' })], down), mark.id, 'walk')).toMatchObject({ ok: false, errors: [{ message: expect.stringContaining('move their mark at 3.3 s to 4.1 s or later') }] });
    const crowded = staged([goes(3.3, x, { z }), goes(3.5, x, { z, gait: 'lie' })], down);
    expect(change(crowded, mark.id, 'stand')).toMatchObject({ ok: false, errors: [{ message: expect.stringContaining('move their mark at 3.3 s to 4.8 s or later') }] });
    expect(springsUp(staged([{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: trackOf(crowded).find((one) => one.time === 3.3)!.id, time: 4.8 }], crowded))).toEqual([]);
    expect(change(staged([goes(3.3, x, { z }), goes(3.6, x - 0.2, { z })], down), mark.id, 'stand')).toMatchObject({ ok: false, errors: [{ message: expect.stringContaining('remove their marks at 3.3, 3.6 s, which come too soon, and add one at 4.1 s or later') }] });
    // With many, the time is still said; and what the fight wrote itself is never among them.
    const [many] = (change(staged(Array.from({ length: 40 }, (_, nth) => goes(Math.round((3.05 + nth * 0.025) * 1000) / 1000, x, { z })), down), mark.id, 'stand') as { errors: { message: string }[] }).errors;
    expect(many!.message).toMatch(/remove their marks at ([\d.]+, ){5}[\d.]+ and \d+ more up to [\d.]+ s, which come too soon, and add one at 4\.1 s or later with that gait$/u);
    // A mark that has them lie on where they fell is no moment to stand at either, so soon after.
    const soon = staged([goes(3.4, x, { z, gait: 'lie' })], down);
    expect(change(soon, trackOf(soon).at(-1)!.id, 'stand')).toMatchObject({ ok: false, errors: [{ path: 'gait', message: expect.stringMatching(/add a mark at 4\.7 s or later/u) }] });
    const late = staged([goes(6, x, { z, gait: 'lie' })], down);
    const upAt = change(late, trackOf(late).at(-1)!.id, 'stand');
    if (!upAt.ok) throw new Error(JSON.stringify(upAt.errors));
    expect([told(upAt.doc), pitch(upAt.doc, 6)]).toEqual([[], 0]);
    // Knocked down twice, the fight has them up in between.
    const twice = staged([lasting(12), ...before.slice(0, 2), fight([1.61, 6.34].map((atS) => ({ atS, by: 'b', on: 'a', move: 'cross', outcome: 'knocks_down' as const })))]);
    const first = trackOf(twice).find(liesAt)!;
    const [error] = (change(twice, first.id, 'stand') as { errors: { message: string }[] }).errors;
    const by = Number(/^"a" is lying at [\d.]+ s: they are on their feet by ([\d.]+) s already, so change what comes after that$/u.exec(error!.message)![1]);
    expect(by).toBeLessThan(6.34);
    expect(pitch(twice, by)).toBeCloseTo(0);

    const short = applyLayoutOps(staged([lasting(3)], down), [{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: fall.at(-1)!.id, gait: 'walk' }]);
    expect(short).toMatchObject({ ok: false, errors: [{ message: expect.stringMatching(/\(the shot ends at 3 s: lengthen it first\)$/u) }] });
  });

  it('leaves somebody on their feet between two falls where they are told to be', () => {
    const twice = staged([lasting(14), ...before.slice(0, 2), fight([2, 8].map((atS) => ({ atS, by: 'b', on: 'a', move: 'cross', outcome: 'knocks_down' as const })))]);
    const end = trackOf(twice).filter((mark) => liesAt(mark) && mark.time < 3).at(-1)!;
    const { x, z } = end.position;
    const upright = (doc: LayoutDoc, from: number) => {
      for (let t = from; t <= 8; t += 0.1) expect(Math.abs(pitch(doc, t)), `at ${t.toFixed(1)}`).toBeLessThan(0.05);
      expect(pitch(doc, 9)).toBeGreaterThan(1.4);
      expect(spells(doc, 9)).toHaveLength(2);
      expect(told(doc)).toEqual([]);
    };
    for (const time of [4, 5]) upright(staged([{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: end.id, gait: 'walk', time }], twice), time);
    for (const gait of ['stand', 'walk']) upright(staged([goes(4.5, x, { z, gait })], twice), 4.5);
    // Taken away again, they lie there and get up for the second blow.
    const stood = staged([goes(4.5, x, { z, gait: 'stand' })], twice);
    const back = staged([{ op: 'remove_mark', shotId: 'sh1', entityId: 'a', markId: trackOf(stood).find((mark) => mark.time === 4.5)!.id }], stood);
    expect([pitch(back, 4.5) > 1.4, pitch(back, 8)]).toEqual([true, 0]);
    expect(told(back)).toEqual([]);

    // One saved with both is told, and put right by the next edit of that person.
    const saved = structuredClone(twice);
    const marks = trackOf(saved);
    marks.splice(marks.findIndex((mark) => mark.time > 4.5), 0, { id: 'a.m900', time: 4.5, hold: 0, easeIn: 0.25, easeOut: 0.25, position: { ...end.position }, gait: 'stand' });
    expect(buildLayoutShotReport(saved, 'sh1').problems.filter((problem) => problem.kind === 'tips_over').map((problem) => problem.message)).toEqual([expect.stringMatching(/^a tips over from 4\.5s to [\d.]+s with no blow: .*move or remove their mark at 4\.5s$/u)]);
    // Somebody who gets down for their push-ups does not.
    expect(told(staged([lasting(12), person('a', 0), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId: 'push-ups', startS: 3 }])).filter((message) => message.includes('tips'))).toEqual([]);
  });

  it('says that somebody springs up where the next mark comes too soon to get up for', () => {
    const down = floored();
    const { x, z } = lies(down).position;
    const springs = springsUp;
    for (const time of [3, 3.3, 3.6]) expect(springs(staged([goes(time, x, { z, gait: 'stand' })], down)), `at ${time}`).toEqual([expect.stringMatching(/^a springs up off the ground from 2\.7s to 3(\.\d)?s: getting up takes 1 s and a step, .* at least 1\.3 s after they lie still$/u)]);
    // In one place a second is enough; with a step to take it is not.
    for (const time of [3.8, 4]) {
      expect(springs(staged([goes(time, x, { z, gait: 'stand' })], down)), `at ${time}`).toEqual([]);
      expect(springs(staged([goes(time, x - 0.5, { z, gait: 'stand' })], down)), `a step at ${time}`).toHaveLength(1);
    }
    for (const step of [0, 0.5]) expect(springs(staged([goes(4.1, x - step, { z, gait: 'stand' })], down))).toEqual([]);
    expect(springs(down)).toEqual([]);
  });

  it('takes the way they lie from the fall each time, and works it all out again for another size', () => {
    const down = floored();
    const { x, z } = lies(down).position;
    const lie = staged([goes(7, x, { z, gait: 'lie' })], down);
    const turned = staged([{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: lies(down).id, faceHeadingDeg: 30 }], lie);
    expect(trackOf(turned).at(-1)!.arriveHeading).toBeCloseTo(Math.PI / 6);
    const walks = staged([{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: trackOf(lie).at(-1)!.id, gait: 'walk', x: -2 }], lie);
    expect(trackOf(walks).at(-1)!.arriveHeading).toBeUndefined();

    const near = staged([goes(3.9, x - 0.9, { z, gait: 'lie' })], down);
    const size = (scale: number) => ({ op: 'move_entity', entityId: 'a', scale });
    const back = staged([size(1)], staged([size(0.5)], near));
    expect(trackOf(back).map(({ id: _id, ...mark }) => mark)).toEqual(trackOf(near).map(({ id: _id, ...mark }) => mark));
  });

  it('does all of that for one who lies on their face as well', () => {
    const tripped = staged([lasting(12), person('a', 0), { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['a'], presetId: 'trip-and-fall-flat' }]);
    const marks = trackOf(tripped);
    const from = marks.findIndex(liesAt);
    const until = from + marks.slice(from).findIndex((mark) => !liesAt(mark));
    const down = staged(marks.slice(until).map((mark) => ({ op: 'remove_mark', shotId: 'sh1', entityId: 'a', markId: mark.id })), tripped);
    const last = lies(down);
    expect(last.joints!.bodyPitch).toBeLessThan(-0.5);
    const { x, z } = last.position;
    const spelled = (doc: LayoutDoc) => expect(spells(doc, 12)).toHaveLength(1);
    const later = Math.round((last.time + 4) * 10) / 10;

    // A mark where they lie, whatever it says, and a short way at any pace.
    for (const gait of ['walk', 'stand', 'sit', 'crouch', 'jog', 'run', 'lie', 'fall']) {
      const doc = staged([goes(later, x, { z, gait })], down);
      expect(told(doc).filter((message) => /slides|springs/u.test(message)), gait).toEqual([]);
      expect(Math.abs(pitch(doc, later)) > 0.5, gait).toBe(gait === 'lie' || gait === 'fall');
      spelled(doc);
    }
    for (const [gait, far] of [['run', 0.3], ['jog', 1.2], ['walk', 2.5]] as const) expect(pitch(staged([goes(later, x - far, { z, gait })], down), later), gait).toBe(0);

    // The walk moved, joined by an earlier one and taken away: one fall, and none of it left behind.
    const walks = staged([goes(later, x - 2, { z })], down);
    const walk = trackOf(walks).at(-1)!;
    for (const ops of [[{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: walk.id, time: later + 3 }], [goes(later - 1.5, x, { z, gait: 'stand' })]]) spelled(staged(ops, walks));
    expect(trackOf(staged([{ op: 'remove_mark', shotId: 'sh1', entityId: 'a', markId: walk.id }], walks))).toEqual(trackOf(down));

    // Nobody lies down in the air, or slides out and back.
    for (const more of [{ y: 2 }, { via: [{ x, z: z + 2 }] }]) {
      const doc = staged([goes(later + 2, x, { z, gait: 'lie', ...more })], down);
      const seen = measureFight(doc);
      for (const t of moments(later + 2, 0.1).filter((at) => at > last.time)) {
        const { position, joints } = seen.at(t).get('a')!.state;
        if (lengthOf(sub(position, last.position)) > 0.35) expect(Math.abs(joints?.bodyPitch ?? 0), `at ${t}`).toBeLessThan(0.1);
      }
    }
  });

  it('says of the marks that get somebody up that they follow from another', () => {
    const doc = staged([goes(10, -2)], floored());
    const marks = trackOf(doc);
    const [walk, up] = [marks.at(-1)!, marks.at(-2)!];
    expect(walk.time).toBe(10);
    for (const op of [{ op: 'remove_mark' }, { op: 'update_mark', time: 9.5 }]) {
      const result = applyLayoutOps(doc, [{ ...op, shotId: 'sh1', entityId: 'a', markId: up.id }]);
      expect(result).toMatchObject({ ok: false, errors: [{ path: 'markId', message: '"a" is getting up off the ground there, in time for their mark at 10 s: change or remove that one instead' }] });
    }
    // One put at the very moment of such a mark is taken, and the rest goes round it.
    const at = staged([goes(up.time, -1)], doc);
    expect(measureFight(at).at(up.time).get('a')!.state.position.x).toBeCloseTo(-1);
    expect(spells(at, 12)).toHaveLength(1);
    // And edits do not use the ids up.
    const again = staged([{ op: 'update_mark', shotId: 'sh1', entityId: 'a', markId: walk.id, easeIn: 0.3 }], doc);
    expect(trackOf(again).map((mark) => mark.id)).toEqual(marks.map((mark) => mark.id));
  });

  it('is not told of a fall as sliding, whatever knocked them down', () => {
    for (const move of FIGHT_MOVE_IDS) {
      for (const scale of [1, 3]) {
        const doc = staged([person('a', 0, 0, { scale }), person('b', 1.2 * scale, 0, { scale }), fight([{ atS: 2, by: 'a', on: 'b', move, outcome: 'knocks_down' }, { atS: 6, by: 'b', on: 'a', move: 'jab' }])]);
        expect(buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind === 'slides_lying'), `${move} at ${scale}`).toEqual([]);
      }
    }
  });

  it('is fought where a vehicle has taken its riders', () => {
    const doc = staged([
      { op: 'add_entity', sceneId: 'sc1', entityId: 'truck', assetId: 'vehicle.pickup', x: 0, z: 0 },
      person('a', -0.6),
      person('b', 0.6),
      ...['a', 'b'].map((entityId) => ({ op: 'attach_entity', entityId, parentId: 'truck' })),
      { op: 'move_entity', entityId: 'truck', x: 20 },
      fight([{ atS: 2, by: 'a', on: 'b', move: 'jab' }]),
    ]);
    for (const track of doc.scenes[0]!.blocking[0]!.tracks) for (const mark of track.marks) expect(Math.abs(mark.position.x - 20)).toBeLessThan(2);
    const report = buildLayoutShotReport(doc, 'sh1');
    expect(report.hits).toHaveLength(1);
    expect(report.problems.filter((problem) => problem.kind === 'blow_misses')).toEqual([]);
  });

  it('is fought on one level, by one who comes down to it on time', () => {
    const roof = [person('a', 0, 0, { y: 3 }), person('b', 6)];
    const doc = staged([...roof, fight([{ atS: 4, by: 'a', on: 'b', move: 'jab' }])]);
    const seen = measureFight(doc);
    expect(seen.at(0).get('a')!.state.position.y).toBe(3);
    expect(seen.at(4).get('a')!.state.position.y).toBe(0);
    expect(seen.missedBy(seen.hits[0]!)).toBeLessThan(0.03);
    expect(refusal([...roof, fight([{ atS: 0.6, by: 'a', on: 'b', move: 'jab' }])]).message).toMatch(/"a" is [\d.]+ m from .*: it can arrive at [\d.]+ s at the earliest/u);
  });
});

describe('a fight one of them has to come down to', () => {
  const every = (from: number, to: number, step: number) => Array.from({ length: Math.floor((to - from) / step + 1e-6) + 1 }, (_, nth) => Math.round((from + nth * step) * 100) / 100);
  const childsPlay = (atS: number) => [
    lasting(20),
    person('a', 1.89, 0.3, { assetId: 'person.child', scale: 1.27 }),
    person('b', 2.36, 2.15, { assetId: 'person.child', scale: 0.87, y: 0.8 }),
    fight([{ atS, by: 'b', on: 'a', move: 'jab' }]),
  ];
  const joins = (x: number, atS: number) => [
    lasting(20),
    person('b', 1.2),
    person('c', x),
    person('a', 0, 0, { y: 1 }),
    fight([{ atS: 4, by: 'b', on: 'c', move: 'jab' }, { atS: 5, by: 'c', on: 'b', move: 'jab' }, { atS, by: 'a', on: 'b', move: 'jab' }]),
  ];

  it.each([
    ['two children', every(2, 19, 0.25), childsPlay],
    ['one who joins two others', every(7, 18, 0.5), (atS: number) => joins(10, atS)],
    ['one who joins two nearer ones', every(7, 18, 0.5), (atS: number) => joins(7, atS)],
  ])('takes a blow at any time: %s', (_who, times, ops) => {
    for (const atS of times) {
      const doc = staged(ops(atS));
      const report = buildLayoutShotReport(doc, 'sh1');
      expect(report.problems.filter((problem) => problem.kind !== 'never_in_frame').map((problem) => problem.message), `at ${atS} s`).toEqual([]);
      const y = measureFight(doc).at(atS).get(report.broughtDown[0]!.id)!.state.position.y;
      expect(y).toBe(0);
    }
  });

  it('puts them down there from the start where there is no time to come down, and says so', () => {
    const ops = [person('a', 0, 0, { y: 6 }), person('b', 1.2), fight([{ atS: 0.6, by: 'a', on: 'b', move: 'jab' }])];
    const result = applyLayoutOps(createLayoutDoc(), ops);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(measureFight(result.doc).at(0).get('a')!.state.position.y).toBe(0);
    const words = '"a" comes down from y 6 to y 0, and is there from 0 s for want of time';
    expect(result.progress.at(-1)).toContain(words);
    expect(renderLayoutShot(buildLayoutShotReport(result.doc, 'sh1')).text).toContain(words);
  });

  it('puts down only the one who has no time, and lets the other come down', () => {
    const doc = staged([person('a', 0, 0, { y: 8 }), person('b', 1.2), person('c', 2.4, 0, { y: 3 }), fight([{ atS: 0.8, by: 'a', on: 'b', move: 'jab' }, { atS: 6, by: 'c', on: 'b', move: 'jab' }])]);
    const seen = measureFight(doc);
    expect([seen.at(0).get('a')!.state.position.y, seen.at(0).get('c')!.state.position.y, seen.at(6).get('c')!.state.position.y]).toEqual([0, 3, 0]);
    expect(buildLayoutShotReport(doc, 'sh1').broughtDown).toEqual([{ id: 'a', fromY: 8, toY: 0, fromStart: true }, { id: 'c', fromY: 3, toY: 0, fromStart: false }]);
  });

  it('says whom one on the ground brings off their roof', () => {
    const ops = [lasting(20), person('a', 0, 0, { y: 10 }), person('b', 1.2, 0, { y: 10 }), person('c', 5), fight([{ atS: 3, by: 'a', on: 'b', move: 'jab' }, { atS: 14, by: 'c', on: 'a', move: 'jab' }])];
    const result = applyLayoutOps(createLayoutDoc(), ops);
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    for (const text of [result.progress.at(-1), renderLayoutShot(buildLayoutShotReport(result.doc, 'sh1')).text]) {
      expect(text).toMatch(/a fight is on the level of the lowest in it: "a" comes down from y 10 to y 0(, [^;]+)?; "b" comes down from y 10 to y 0/u);
    }
    // Two who fight up there, and nobody else, stay and nothing is said.
    const alone = applyLayoutOps(createLayoutDoc(), [...ops.slice(0, 4), fight([{ atS: 3, by: 'a', on: 'b', move: 'jab' }])]);
    expect(alone.ok && alone.progress.at(-1)).not.toContain('comes down');
  });

  it('takes the times a refusal gives, whoever stands where', () => {
    const draw = mulberry32(11);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(draw() * list.length)]!;
    let refused = 0;
    for (let nth = 0; nth < 60; nth++) {
      const count = 2 + Math.floor(draw() * 3);
      const ids = 'abcd'.slice(0, count).split('');
      const people = ids.map((id) => person(id, Math.round(draw() * 80) / 10, Math.round(draw() * 40) / 10, { assetId: `person.${pick(['man', 'woman', 'child', 'elderly'])}`, scale: pick([0.8, 1, 1.3]), y: pick([0, 0, 0.8, 1, 3]) }));
      const beats = Array.from({ length: 4 }, (_, at): Beat => {
        const by = pick(ids);
        return { atS: 0.5 + at * 0.6 + Math.round(draw() * 10) / 10, by, on: pick(ids.filter((id) => id !== by)), move: pick(FIGHT_MOVE_IDS) };
      });
      let sent = beats;
      for (let answer = 0; ; answer++) {
        const result = applyLayoutOps(createLayoutDoc(), [lasting(20), ...people, fight(sent)]);
        if (result.ok) break;
        expect(result.errors.every((error) => /^beats\.\d+\.(atS|at|outcome)$/u.test(error.path ?? '')), JSON.stringify(result.errors)).toBe(true);
        expect(new Set(result.errors.map((error) => error.path)).size).toBe(result.errors.length);
        const reaches = result.errors.every((error) => error.path!.endsWith('.atS'));
        // A blow out of reach is told with others that are not: left out here, and the rest sent again.
        if (!reaches) {
          const without = new Set(result.errors.filter((error) => !error.path!.endsWith('.atS')).map((error) => Number(error.path!.split('.')[1])));
          sent = sent.filter((_, index) => !without.has(index));
          if (sent.length === 0) break;
          answer = -1;
          continue;
        }
        refused++;
        expect(answer, JSON.stringify({ people, sent, errors: result.errors })).toBeLessThan(1);
        sent = corrected(sent, result.errors);
        if (sent.length === 0) break;
      }
    }
    expect(refused).toBeGreaterThan(5);
  });
});

describe('a fight between people who are not equally quick', () => {
  const PEOPLE = ['man', 'woman', 'child', 'elderly'] as const;

  it.each(PEOPLE)('a %s comes from any distance at a pace of their own, with no gait warning and no problem', (who) => {
    for (const far of [1, 2, 3, 5, 7, 12]) {
      for (const atS of [1.2, 2, 4]) {
        const people = [person('a', 0, 0, { assetId: `person.${who}` }), person('b', far)];
        const beats: Beat[] = [{ atS, by: 'a', on: 'b', move: 'jab', at: 'body' }];
        const asked = applyLayoutOps(createLayoutDoc(), [...people, fight(beats)]);
        // One who has no time to get there is told when they could be.
        const doc = asked.ok ? asked.doc : staged([...people, fight(corrected(beats, asked.errors))]);
        const told = buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind !== 'never_in_frame');
        expect(told.map((problem) => problem.message), `${far} m at ${atS} s`).toEqual([]);
      }
    }
  });

  it('refuses an elderly person a pace they do not have', () => {
    const error = refusal([person('a', 0, 0, { assetId: 'person.elderly' }), person('b', 7), fight([{ atS: 1.2, by: 'a', on: 'b', move: 'jab' }])]);
    expect(error).toMatchObject({ path: 'beats.0.atS', message: expect.stringMatching(/^"a" is 7\.\d m from "b": it can arrive at (1\.[5-9]|2)\d* s at the earliest$/u) });
  });
});

describe('a fight longer than its tracks', () => {
  const kicks = (durationS: number, move: FightMoveId, one: (index: number) => Pick<Beat, 'by' | 'on'>): Beat[] =>
    Array.from({ length: LAYOUT_LIMITS.fightBeats }, (_, index) => ({ atS: Math.round((0.7 + (index * (durationS - 1.5)) / (LAYOUT_LIMITS.fightBeats - 1)) * 100) / 100, ...one(index), move, outcome: index % 3 ? 'dodged' : 'lands' }));
  const turnAbout = (index: number) => (index % 2 ? { by: 'red', on: 'blue' } : { by: 'blue', on: 'red' });

  it.each([[45, 'front_kick'], [45, 'spinning_back_kick'], [60, 'front_kick'], [60, 'spinning_back_kick']] as const)('gives up footwork, never a beat: 60 kicks on %i s, %s', (durationS, move) => {
    const seen = measureFight(staged([lasting(durationS), ...near(), fight(kicks(durationS, move, turnAbout))]));
    expect(seen.hits).toHaveLength(LAYOUT_LIMITS.fightBeats);
    for (const hit of seen.hits) if (hit.outcome === 'lands') expect(seen.missedBy(hit)).toBeLessThan(0.03);
  });

  it('is refused by its beats, with how many of them fit, where one fighter has too much to do', () => {
    const beats = Array.from({ length: LAYOUT_LIMITS.fightBeats }, (_, index): Beat => ({ atS: Math.round((0.8 + index * 0.95) * 100) / 100, by: 'red', on: index % 2 ? 'blue' : 'green', move: 'spinning_back_kick' }));
    const ops = (sent: Beat[]) => [lasting(60), person('red', 0), person('blue', 1.2), person('green', -1.2), fight(sent)];
    const error = refusal(ops(beats));
    expect(error).toMatchObject({ path: 'beats', message: expect.stringMatching(/^too many moves for "red": the first \d+ of these 60 beats fit in one shot; send at most \d+, or split the fight over two scenes$/u) });
    const fits = Number(/the first (\d+)/u.exec(error.message)![1]);
    expect(staged(ops(beats.slice(0, fits)))).toBeTruthy();
    expect(refusal(ops(beats.slice(0, fits + 1))).path).toBe('beats');
  });

  it('ends its footwork with the shorter of two shots that film it, where its beats are over by then', () => {
    const shorter = staged([...near(), { op: 'create_shot', sceneId: 'sc1', shotId: 'sh2', durationS: 4 }]);
    const ends = (doc: LayoutDoc) => Math.max(...doc.scenes[0]!.blocking[0]!.tracks.flatMap((track) => track.marks.map((mark) => mark.time)));
    expect(ends(staged([fight([{ atS: 1, by: 'red', on: 'blue', move: 'jab' }])], shorter))).toBeLessThanOrEqual(4);
    const late = applyLayoutOps(shorter, [fight([{ atS: 5, by: 'red', on: 'blue', move: 'jab' }])]);
    expect(late.ok ? '' : late.errors[0]!.message).toMatch(/shot "sh2" films the same scene and ends at 4 s, before this fight does: lengthen it to 5 s/u);
  });
});

describe('two fights in one perform_fight', () => {
  const pairs = (gap: number) => [person('red', -0.6), person('blue', 0.6), person('x', gap - 0.6), person('y', gap + 0.6)];
  const turns = (count: number): Beat[] =>
    Array.from({ length: count }, (_, i): Beat[] => [
      { atS: 1 + i * 0.6, by: i % 2 ? 'blue' : 'red', on: i % 2 ? 'red' : 'blue', move: 'jab' },
      { atS: 1.2 + i * 0.6, by: i % 2 ? 'y' : 'x', on: i % 2 ? 'x' : 'y', move: 'cross' },
    ]).flat();

  it.each([[4, 1], [4, 28], [15, 1], [15, 28]])('%i m apart, %i beats each: each pair stays where it began', (gap, count) => {
    const doc = staged([lasting(20), ...pairs(gap), fight(turns(count))]);
    for (const { entityId, marks } of doc.scenes[0]!.blocking[0]!.tracks) {
      const middle = entityId === 'x' || entityId === 'y' ? gap : 0;
      for (const { position, time } of marks) expect(Math.hypot(position.x - middle, position.z), `${entityId} at ${time} s`).toBeLessThan(1.5);
    }
    expect(buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind === 'overlap')).toEqual([]);
  });

  it('is one fight again where one of a pair turns on the other pair', () => {
    const doc = staged([lasting(12), ...pairs(4), fight([...turns(2), { atS: 5, by: 'red', on: 'x', move: 'cross' }])]);
    const { hits, missedBy } = measureFight(doc);
    expect(hits).toHaveLength(5);
    expect(Math.max(...hits.map(missedBy))).toBeLessThan(0.02);
  });
});

describe('the time a refusal gives', () => {
  const PEOPLE = ['man', 'woman', 'child', 'elderly'];

  it.each(PEOPLE)('is taken when it is used: a %s who runs in at anyone, with every move, in a fight of three', (who) => {
    const again: string[] = [];
    for (const other of PEOPLE) {
      for (const move of FIGHT_MOVE_IDS) {
        for (const at of fightMove(move).at) {
          for (const far of [2.6, 9]) {
            const people = [person('a', far, 0, { assetId: `person.${who}` }), person('b', 0, 0, { assetId: `person.${other}` }), person('c', 0, 1.3)];
            const beats: Beat[] = [{ atS: 0.3, by: 'a', on: 'b', move, at }, { atS: 14, by: 'c', on: 'b', move: 'jab', at: 'body' }];
            const send = (these: Beat[]) => applyLayoutOps(createLayoutDoc(), [lasting(16), ...people, fight(these)]);
            const first = send(beats);
            if (first.ok || !first.errors.every((error) => error.path?.endsWith('.atS'))) continue;
            const second = send(corrected(beats, first.errors));
            if (!second.ok) again.push(`${move} at the ${at} of a ${other} from ${far} m: ${second.errors[0]!.message}`);
          }
        }
      }
    }
    expect(again).toEqual([]);
  });

  it('is a plain number of hundredths', () => {
    const beats = Array.from({ length: 16 }, (_, i): Beat => ({ atS: 0.3 + i * 0.1, by: i % 2 ? 'blue' : 'red', on: i % 2 ? 'red' : 'blue', move: 'hook' }));
    for (const { message } of refusals([lasting(30), ...pair(), fight(beats)])) expect(message).toMatch(/can arrive at \d+(\.\d{1,2})? s at/u);
  });
});

describe('a person the figures have no lengths for', () => {
  it('is nobody of the catalogue', () => {
    const people = ASSET_CATALOG.filter((asset) => asset.id.startsWith('person.')).map((asset) => asset.id);
    expect(people.length).toBeGreaterThan(3);
    expect(people.filter((id) => !hasMannequinRig(id))).toEqual([]);
  });

  it('leaves the report without a word on their blows, and not without a report', () => {
    const doc = structuredClone(staged([...pair(), fight([{ atS: 2, by: 'red', on: 'blue', move: 'jab' }])]));
    doc.scenes[0]!.entities.find((entity) => entity.id === 'blue')!.assetId = 'person.giant';
    const report = buildLayoutShotReport(doc, 'sh1');
    expect(report.hits).toHaveLength(1);
    expect(report.problems.filter((problem) => problem.kind === 'blow_misses')).toEqual([]);
  });
});

describe('fighters of other sizes', () => {
  const sized = (scale: number, other = scale) => [person('a', -0.6 * Math.max(scale, other), 0, { scale }), person('b', 0.6 * Math.max(scale, other), 0, { scale: other })];

  it.each([0.25, 0.5, 2, 4])('at a scale of %d every move reaches, and the fight is told clean', (scale) => {
    const doc = staged([
      lasting(40),
      ...sized(scale),
      fight(FIGHT_MOVE_IDS.flatMap((move, i): Beat[] => [{ atS: 1.5 + i * 2.6, by: 'a', on: 'b', move }])),
    ]);
    const { hits, missedBy } = measureFight(doc);
    expect(hits).toHaveLength(FIGHT_MOVE_IDS.length);
    expect(Math.max(...hits.map(missedBy))).toBeLessThan(0.02 * scale);
    const { problems } = buildLayoutShotReport(doc, 'sh1');
    expect(problems.filter((problem) => problem.kind !== 'never_in_frame')).toEqual([]);
  });

  it('fight at any size the engine itself is given, as they do at their own', () => {
    for (const scale of [0.17, 11, 56]) {
      const fighters = [-0.6, 0.6].map((x, i) => ({ id: 'ab'[i]!, assetId: 'person.man', scale, position: { x: x * scale, y: 0, z: 0 }, heading: 0 }));
      for (const move of FIGHT_MOVE_IDS) {
        for (const at of fightMove(move).at) expect(directFight({ fighters, beats: [{ atS: 1, by: 'a', on: 'b', move, at }], durationS: 6 }, 200).ok, `${move} at the ${at}, scale ${scale}`).toBe(true);
      }
    }
  });

  it('refuses two who are too unequal once, plainly, however the fight is asked for', () => {
    const giant = sized(4, 1);
    const beats: Beat[] = [{ atS: 1, by: 'b', on: 'a', move: 'jab' }];
    const words = '"a" (7.1 m tall) and "b" (1.8 m) are too unequal to fight: one is at most 3 times the other\'s height';
    expect(refusals([...giant, fight(beats)])).toEqual([expect.objectContaining({ path: 'beats.0.on', message: words })]);
    expect(refusal([...giant, { op: 'choreograph_entities', shotId: 'sh1', entityIds: ['a', 'b'], kind: 'fight' }])).toMatchObject({ path: 'entityIds', message: expect.stringContaining(words) });
    expect(applyLayoutOps(createLayoutDoc(), [...sized(2, 1), fight([{ atS: 1, by: 'a', on: 'b', move: 'front_kick' }])]).ok).toBe(true);
  });
});
