// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { reportShots, viewLayout } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import { LAYOUT_LIMITS, type LayoutDoc } from '@/lib/layout-doc-limits';
import { validateLayoutDoc } from '@/lib/layout-doc-validator';
import * as fights from '@/lib/layout-fight';
import { FIGHT_PACE, planFightRoutine } from '@/lib/layout-fight-routine';
import { applyLayoutOps } from '@/lib/layout-ops';
import { LAYOUT_REPORT_RENDER_LIMIT, buildLayoutShotReport, renderLayoutShot } from '@/lib/layout-shot-report';

import { measureFight, moments } from './fixtures/layout-fight-measure';

// The ready-made fight (`stage_routine` and `choreograph_entities`, kind `fight`). The one before it
// landed nothing, stood still for seconds at a time, let a fighter walk off and drew nine warnings
// in eight seconds: each of those is a measure here. And what the shot report tells of any fight.

const STYLES = ['brawl', 'martial-arts', 'sparring'] as const;
const routine = (more: object = {}) => ({ op: 'stage_routine', shotId: 'sh1', kind: 'fight', performers: 2, idPrefix: 'f', x: 0, z: 0, ...more });
const lasting = (durationS: number) => ({ op: 'update_shot', shotId: 'sh1', durationS });
const person = (entityId: string, x: number, z = 0, more: object = {}) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.man', x, z, label: entityId, ...more });

function staged(ops: unknown[], doc: LayoutDoc = createLayoutDoc()): LayoutDoc {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
}
const refusal = (ops: unknown[]) => {
  const result = applyLayoutOps(createLayoutDoc(), ops);
  if (result.ok) throw new Error('it was applied');
  return result.errors[0]!;
};
const LANDED = ['lands', 'staggers', 'knocks_down'];
const gaps = (times: readonly number[]): number => Math.max(0, ...times.slice(1).map((t, index) => t - times[index]!));

describe('a ready-made fight for people who do not stand ready for it', () => {
  const both = (seed: number) => ({ op: 'choreograph_entities', shotId: 'sh1', entityIds: ['a', 'b'], kind: 'fight', seed });
  const apart = (doc: LayoutDoc, t: number) => {
    const at = measureFight(doc).at(t);
    const [a, b] = [at.get('a')!.state.position, at.get('b')!.state.position];
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  };

  it.each([1, 2, 3, 4])('parts two who stand on one spot, seed %i', (seed) => {
    const doc = staged([lasting(4), person('a', 0), person('b', 0), both(seed)]);
    for (const t of [1, 2, 3]) expect(apart(doc, t), `at ${t} s`).toBeGreaterThan(0.4);
    expect(buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => problem.kind === 'blow_misses')).toEqual([]);
  });

  it.each([4, 20])('brings down one who stands 3 m up, in a shot of %i s', (durationS) => {
    const doc = staged([lasting(durationS), person('a', 0, 0, { y: 3 }), person('b', 1.2), both(1)]);
    const seen = measureFight(doc);
    expect(seen.hits.length).toBeGreaterThan(durationS);
    expect(seen.at(0).get('a')!.state.position.y).toBe(3);
    for (const hit of seen.hits) expect(seen.at(hit.t).get('a')!.state.position.y).toBe(0);
    expect(buildLayoutShotReport(doc, 'sh1').problems.map((problem) => problem.message)).toEqual([]);
  });

  it('is taken by a crowd of large and slow people, told beat by beat too', () => {
    for (const [count, scale] of [[3, 4], [5, 3], [8, 3]] as const) {
      const people = Array.from({ length: count }, (_, i) => person(`e${i}`, i, 0, { assetId: 'person.elderly', scale }));
      const beats = people.slice(1).map((one, i) => ({ atS: 2 + i * 1.5, by: one.entityId, on: 'e0', move: 'cross' }));
      staged([lasting(12), ...people, { op: 'perform_fight', shotId: 'sh1', beats }]);
      staged([lasting(12), ...people, { ...both(1), entityIds: people.map((one) => one.entityId) }]);
    }
  });
});

describe('the ready-made fight for two', () => {
  const cases = STYLES.flatMap((style) => (['finish', 'sparring'] as const).flatMap((ending) => [1, 2, 3].map((seed) => [style, ending, seed] as const)));

  it.each(cases)('%s, %s, seed %i: two moves a second that reach, and nobody turns away or leaves', (style, ending, seed) => {
    const doc = staged([routine({ style, ending, seed })]);
    expect(validateLayoutDoc(doc)).toEqual([]);
    const seen = measureFight(doc);
    const { hits } = seen;
    expect(hits.length / 8).toBeGreaterThanOrEqual(1.5);
    expect(hits[0]!.t).toBeLessThanOrEqual(0.5);
    expect(gaps(hits.map((hit) => hit.t))).toBeLessThanOrEqual(0.5 + 1e-9);
    const landed = hits.filter((hit) => LANDED.includes(hit.outcome));
    expect(landed.length).toBeGreaterThanOrEqual(hits.length * 0.4);
    for (const hit of landed) expect(seen.missedBy(hit), `${hit.move} at ${hit.t}`).toBeLessThan(0.03);
    // Both give and take, with more than a couple of moves.
    expect(new Set(hits.map((hit) => hit.by)).size).toBe(2);
    expect(new Set(hits.map((hit) => hit.move)).size).toBeGreaterThanOrEqual(5);

    const over = hits.at(-1)!.outcome === 'knocks_down' ? hits.at(-1)!.t : 8;
    for (const t of moments(8, 0.1)) {
      const at = seen.at(t);
      const [a, b] = [at.get('f-1')!.state.position, at.get('f-2')!.state.position];
      expect(Math.hypot(a.x - b.x, a.z - b.z), `apart at ${t}`).toBeLessThan(1.75);
      expect(Math.max(Math.hypot(a.x, a.z), Math.hypot(b.x, b.z)), `from the start at ${t}`).toBeLessThan(2.2);
      if (t > over) continue;
      for (const [id, other] of [['f-1', 'f-2'], ['f-2', 'f-1']] as const) {
        // A kick turns the hips of the one who throws it, and a spinning one all of them.
        const own = hits.filter((hit) => hit.by === id && Math.abs(hit.t - t) < 0.4).map((hit) => hit.move);
        if (own.includes('spinning_back_kick')) continue;
        expect(seen.turnedFrom(at, id, other), `${id} turned at ${t}`).toBeLessThan(own.length ? 85 : 30);
      }
    }

    // An end that reads: one of them on the floor, or both up and facing.
    const end = seen.at(8);
    const heads = ['f-1', 'f-2'].map((id) => end.get(id)!.points.head.y);
    if (ending === 'finish' && style !== 'sparring') {
      expect(hits.at(-1)).toMatchObject({ outcome: 'knocks_down' });
      expect(Math.min(...heads)).toBeLessThan(0.4);
      expect(Math.max(...heads)).toBeGreaterThan(1.3);
    } else {
      expect(hits.some((hit) => hit.outcome === 'knocks_down')).toBe(false);
      expect(Math.min(...heads)).toBeGreaterThan(1.3);
    }
    expect(buildLayoutShotReport(doc, 'sh1').problems).toEqual([]);
  });

  it.each([0.5, 1, 1.5, 2, 2.5])('gives the pace it is asked for: %d moves a second', (hitsPerSecond) => {
    for (const durationS of [8, 15]) {
      const { hits } = measureFight(staged([lasting(durationS), routine({ hitsPerSecond, seed: 4 })]));
      expect(Math.abs(hits.length / durationS - hitsPerSecond)).toBeLessThanOrEqual(0.15);
    }
  });

  it('keeps going for as long a shot as there is, inside the marks a track holds', () => {
    const { hits } = measureFight(staged([lasting(30), routine({ seed: 3 })]));
    expect(hits.length / 30).toBeGreaterThanOrEqual(1.9);
    expect(gaps(hits.map((hit) => hit.t))).toBeLessThanOrEqual(0.5 + 1e-9);
    const long = staged([lasting(LAYOUT_LIMITS.shotDurationMaxS), routine({ seed: 3 })]);
    const seen = measureFight(long);
    expect(Math.max(...seen.scene.blocking[0]!.tracks.map((track) => track.marks.length))).toBeLessThanOrEqual(LAYOUT_LIMITS.marksPerTrack);
    expect(seen.hits.at(-1)!.t).toBeGreaterThan(LAYOUT_LIMITS.shotDurationMaxS - 2);
  });

  it('is another fight for another seed, and the same for the same', () => {
    const told = (seed: number) => measureFight(staged([routine({ seed })])).hits;
    expect(told(5)).toEqual(told(5));
    expect(told(5)).not.toEqual(told(6));
  });

  it('refuses a pace where there is none to set, and one the shot has no room for', () => {
    expect(refusal([routine({ kind: 'dance', hitsPerSecond: 2 })])).toMatchObject({ path: 'hitsPerSecond', message: 'hitsPerSecond is for a fight' });
    expect(refusal([routine({ kind: 'car_chase', hitsPerSecond: 2 })])).toMatchObject({ path: 'hitsPerSecond', message: 'hitsPerSecond is for a fight' });
    expect(refusal([routine({ hitsPerSecond: FIGHT_PACE.most + 1 })])).toMatchObject({ path: 'hitsPerSecond' });
    const long = refusal([lasting(60), routine({ hitsPerSecond: 2.5 })]);
    expect(long).toMatchObject({ path: 'hitsPerSecond', message: expect.stringMatching(/^a fight of 60 s holds at most [\d.]+ moves a second$/u) });
    // What it says it holds, it holds.
    const most = Number(/([\d.]+) moves a second/u.exec(long.message)![1]);
    expect(measureFight(staged([lasting(60), routine({ hitsPerSecond: most })])).hits.length / 60).toBeCloseTo(most, 1);
  });
});

describe('the ready-made fight for more', () => {
  it.each([3, 5, 8])('%i people: one against the rest, who come in turn, and all go down', (performers) => {
    const doc = staged([routine({ performers, seed: 2, ending: 'finish' })]);
    const seen = measureFight(doc);
    expect(seen.hits.length / 8).toBeGreaterThanOrEqual(1.5);
    expect(gaps(seen.hits.map((hit) => hit.t))).toBeLessThanOrEqual(0.5 + 1e-9);
    for (const hit of seen.hits) {
      expect([hit.by, hit.on]).toContain('f-1');
      if (LANDED.includes(hit.outcome)) expect(seen.missedBy(hit)).toBeLessThan(0.03);
    }
    const fought = new Set(seen.hits.flatMap((hit) => [hit.by, hit.on]));
    const downed = seen.hits.filter((hit) => hit.outcome === 'knocks_down').map((hit) => hit.on);
    expect(new Set(downed)).toEqual(new Set([...fought].filter((id) => id !== 'f-1')));
    expect(seen.at(8).get('f-1')!.points.head.y).toBeGreaterThan(1.3);
    expect(buildLayoutShotReport(doc, 'sh1').problems).toEqual([]);
  });

  // One in eighteen of these for three had somebody standing in somebody, over the same seeds.
  it.each([
    ['martial-arts', 'finish', 3, 15],
    ['martial-arts', 'sparring', 3, 15],
    ['martial-arts', 'sparring', 3, 4],
    ['brawl', 'finish', 8, 15],
    ['sparring', 'sparring', 6, 8],
    ['martial-arts', 'finish', 8, 60],
  ] as const)('%s, %s, %i people, %i s: those waiting for a turn keep out of the way, whatever the seed', (style, ending, performers, durationS) => {
    const met: string[] = [];
    for (let seed = 1; seed <= (durationS > 30 ? 8 : 40); seed++) {
      const { problems } = buildLayoutShotReport(staged([lasting(durationS), routine({ style, performers, seed, ending })]), 'sh1');
      met.push(...problems.map((problem) => `seed ${seed}: ${problem.message}`));
    }
    expect(met).toEqual([]);
  });

  it('is as quick as a fight of two for as long as the usual pace holds', () => {
    for (const performers of [2, 3, 5, 8]) {
      for (const durationS of [15, 30]) {
        for (const [seed, ending] of [[1, 'finish'], [2, 'sparring'], [3, 'finish']] as const) {
          const { hits } = measureFight(staged([lasting(durationS), routine({ performers, seed, ending })]));
          expect(gaps(hits.map((hit) => hit.t)), `${performers} people, ${durationS} s, seed ${seed}`).toBeLessThanOrEqual(0.5 + 1e-9);
          expect(hits.length / durationS).toBeGreaterThanOrEqual(1.9);
        }
      }
    }
  });
});

describe('the ready-made fight for people of the scene', () => {
  const choreograph = (entityIds: string[], more: object = {}) => ({ op: 'choreograph_entities', shotId: 'sh1', entityIds, kind: 'fight', seed: 2, ...more });

  it('has them fight where they stand, whoever they are, at the same pace', () => {
    const doc = staged([person('ana', 3, -2, { assetId: 'person.woman' }), person('kid', 4.2, -2, { assetId: 'person.child' }), choreograph(['ana', 'kid'])]);
    const seen = measureFight(doc);
    expect(seen.hits.length / 8).toBeGreaterThanOrEqual(1.5);
    for (const hit of seen.hits) if (LANDED.includes(hit.outcome)) expect(seen.missedBy(hit)).toBeLessThan(0.03);
    for (const t of moments(8, 0.25)) for (const { state } of seen.at(t).values()) expect(Math.hypot(state.position.x - 3.6, state.position.z + 2)).toBeLessThan(2.4);
    expect(buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => !['never_in_frame', 'nobody_in_frame'].includes(problem.kind))).toEqual([]);
  });

  it('runs them to each other first, and begins when they are there', () => {
    const doc = staged([person('a', -6), person('b', 6), choreograph(['a', 'b'])]);
    const seen = measureFight(doc);
    expect(seen.hits[0]!.t).toBeGreaterThan(1);
    expect(seen.hits.length / (8 - seen.hits[0]!.t)).toBeGreaterThanOrEqual(1.5);
    for (const hit of seen.hits) if (LANDED.includes(hit.outcome)) expect(seen.missedBy(hit)).toBeLessThan(0.03);
    expect(buildLayoutShotReport(doc, 'sh1').problems.filter((problem) => !['never_in_frame', 'nobody_in_frame'].includes(problem.kind))).toEqual([]);
  });

  it('asks nobody for a pace they do not have, or a place they would stand in each other, at any size', () => {
    const told: string[] = [];
    for (const who of ['man', 'child', 'elderly']) {
      for (const other of ['man', 'elderly', 'child']) {
        for (const scale of [0.5, 1, 1.5]) {
          for (const seed of [1, 2, 3]) {
            const doc = staged([person('a', 0, 0, { assetId: `person.${who}` }), person('b', 1.2, 0, { assetId: `person.${other}`, scale }), choreograph(['a', 'b'], { hitsPerSecond: 2.5, seed })]);
            const { problems } = buildLayoutShotReport(doc, 'sh1');
            told.push(...problems.filter((problem) => problem.kind !== 'never_in_frame').map((problem) => `${who}, ${other} x${scale}, seed ${seed}: ${problem.message}`));
          }
        }
      }
    }
    expect(told).toEqual([]);
  });

  it('says when it is slower than it was asked to be, and why', () => {
    const told = (scale: number, hitsPerSecond: number) => {
      const result = applyLayoutOps(createLayoutDoc(), [person('a', 0), person('b', 1.2, 0, { assetId: 'person.child', scale }), choreograph(['a', 'b'], { hitsPerSecond })]);
      if (!result.ok) throw new Error(JSON.stringify(result.errors));
      return { line: result.progress.at(-1), pace: buildLayoutShotReport(result.doc, 'sh1').hitsPerSecond };
    };
    const slow = told(0.5, 2.5);
    expect(slow.pace).toBeLessThan(2.1);
    expect(slow.line).toBe(`Choreographed a fight for a, b: ${slow.pace} moves a second, since moves that did not fit or could not reach were left out`);
    expect(told(1, 1.5).line).toBe('Choreographed a fight for a, b');
  });
});

describe('a fight in the shot report', () => {
  const pair = [person('red', -0.6), person('blue', 0.6, 0, { assetId: 'person.woman' })];
  const BEATS = [
    { atS: 0.8, by: 'red', on: 'blue', move: 'jab', at: 'head', outcome: 'blocked' },
    { atS: 1.3, by: 'red', on: 'blue', move: 'cross', at: 'body', outcome: 'lands' },
    { atS: 1.9, by: 'blue', on: 'red', move: 'high_kick', at: 'head', outcome: 'ducked' },
    { atS: 2.45, by: 'red', on: 'blue', move: 'uppercut', at: 'head', outcome: 'knocks_down' },
  ];
  const fought = () => staged([...pair, { op: 'perform_fight', shotId: 'sh1', beats: BEATS }]);

  it('lists every move as it was directed, and how many a second', () => {
    const report = buildLayoutShotReport(fought(), 'sh1');
    expect(report.hits).toEqual(BEATS.map(({ atS, ...beat }) => ({ t: atS, ...beat })));
    expect(report.hitsPerSecond).toBe(0.5);
    expect(renderLayoutShot(report).text.split('\n').find((line) => line.startsWith('FIGHT'))).toBe(
      'FIGHT 4 moves, 0.5 a second (who>whom, second, move, where, what came of it): red>blue 0.8 jab head blocked, 1.3 cross body lands; blue>red 1.9 high_kick head ducked; red>blue 2.45 uppercut head knocks_down',
    );
    const [given] = reportShots(fought(), ['sh1']);
    expect(given).toMatchObject({ hits: report.hits, hits_per_second: 0.5, problems: [], warnings: [] });
  });

  it('says nothing of a fight where there is none', () => {
    const [given] = reportShots(staged(pair), ['sh1']);
    expect(given!.report).not.toContain('FIGHT');
    expect(given).not.toHaveProperty('hits');
    expect(given).not.toHaveProperty('hits_per_second');
  });

  it('tells a shot of the scene only the moves it is long enough to show', () => {
    const doc = fought();
    const shorter = { ...doc.scenes[0]!.shots[0]!, id: 'sh2', duration: 1.5 };
    doc.scenes[0]!.shots.push(shorter);
    expect(buildLayoutShotReport(doc, 'sh2').hits.map((hit) => hit.t)).toEqual([0.8, 1.3]);
  });

  it('tells a long fight by its first moves, says how many are left, and has them all in the list', () => {
    const [given] = reportShots(staged([lasting(30), routine({ performers: 4, seed: 1 })]), ['sh1']);
    expect(given!.report.length).toBeLessThanOrEqual(LAYOUT_REPORT_RENDER_LIMIT);
    expect(given!.report).toMatch(/FIGHT 60 moves, 2 a second .*; and \d+ more \(in the hits list\)\nPROBLEMS: /u);
    expect(given!.hits).toHaveLength(60);
  });

  it('says how many the list has, where it does not have them all', () => {
    const beats = (by: string, on: string) => Array.from({ length: LAYOUT_LIMITS.fightBeats }, (_, index) => ({ atS: Math.round((0.5 + index * 0.98) * 100) / 100, by: index % 2 ? on : by, on: index % 2 ? by : on, move: 'jab' }));
    const pairs = [['a', 'b'], ['c', 'd'], ['e', 'f']] as const;
    const doc = staged([
      lasting(60),
      ...pairs.flatMap(([one, two], index) => [person(one, 0, index * 4), person(two, 1.2, index * 4)]),
      ...pairs.map(([one, two]) => ({ op: 'perform_fight', shotId: 'sh1', beats: beats(one, two) })),
    ]);
    const [given] = reportShots(doc, ['sh1']);
    expect(given!.report).toMatch(/FIGHT 180 moves, .*; and \d+ more \(the hits list has the first 120\)\n/u);
    expect(given!.hits).toHaveLength(120);
  });

  it('gives an agent a fight\'s marks by where and when, and nothing it could not send back', () => {
    const [view] = viewLayout(fought()).scenes as unknown as { entities: { marks: Record<string, unknown>[] }[] }[];
    const { marks } = view!.entities[0]!;
    expect(marks.length).toBeGreaterThan(5);
    for (const mark of marks.slice(1)) expect(Object.keys(mark)).toEqual(['mark_id', 'time', 'x', 'z', 'fight']);
    expect(viewLayout(fought()).marksHoldMore).toBe(true);
  });

  it('finds a blow that no longer reaches once somebody was moved', () => {
    const doc = fought();
    const marks = doc.scenes[0]!.blocking[0]!.tracks.find((track) => track.entityId === 'blue')!.marks;
    const moved = staged(
      marks.map((mark) => ({ op: 'update_mark', shotId: 'sh1', entityId: 'blue', markId: mark.id, z: mark.position.z + 1 })),
      doc,
    );
    const problems = buildLayoutShotReport(moved, 'sh1').problems.filter((problem) => problem.kind === 'blow_misses');
    // The jab is blocked and the ducked kick was never to land: two more of red's are told with it.
    expect(problems).toEqual([
      expect.objectContaining({
        severity: 'error',
        entityIds: ['red', 'blue'],
        t: 0.8,
        message: expect.stringMatching(/^the jab of red at 0\.8s ends [\d.]+ m from blue, and 2 more of theirs miss: their marks were changed after the fight was set, so set it again, with all of their beats in one perform_fight$/u),
      }),
    ]);
  });
});

describe('what a ready-made fight costs to make up', () => {
  it('is bounded by its moves, for eight people who run in from all over: the run-in is nobody standing in anybody', () => {
    const people = Array.from({ length: 8 }, (_, i) => ({
      id: `p${i}`,
      assetId: i % 2 ? 'person.woman' : 'person.man',
      scale: 1,
      position: { x: (i % 4) * 5, y: 0, z: Math.floor(i / 4) * 5 },
      heading: 0,
      spot: { x: 7 + (i ? Math.cos(i) * 1.9 : 0), z: 3 + (i ? Math.sin(i) * 1.9 : 0) },
    }));
    for (const seed of [1, 2, 3]) {
      const whole = vi.spyOn(fights, 'planFight');
      expect(planFightRoutine({ fighters: people, durationS: 60, seed, startS: 3, mostMarks: 200 }).ok).toBe(true);
      const worked = whole.mock.calls.reduce((sum, [input]) => sum + (input.beats.length > 1 ? input.beats.length : 0), 0);
      whole.mockRestore();
      expect(worked).toBeGreaterThan(0);
      expect(worked).toBeLessThanOrEqual(180);
    }
  });
});
