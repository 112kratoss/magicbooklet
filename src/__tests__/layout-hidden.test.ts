// @vitest-environment node
import { readFileSync } from 'node:fs';

import { describe, expect, it, vi } from 'vitest';

import { logBackendError } from '@/lib/backend-logger';
import { loadLayoutHidden, reportShots } from '@/lib/layout-agent-view';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { HIDDEN_NOT_WORKED_OUT, LAYOUT_HIDDEN_LIMITS, createLayoutHiddenFinder } from '@/lib/layout-hidden';
import { applyLayoutOps } from '@/lib/layout-ops';
import { PictureStage } from '@/lib/layout-picture-stage';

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
const camera = (mark: Record<string, unknown>) => ({ op: 'set_camera', shotId: 'sh1', mark });
const front = (z: number, focalLengthMm = 35) => camera({ x: 0, y: 1.4, z, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm });
const walks = (entityId: string, marks: [time: number, x: number, z: number][]) => ({ op: 'set_marks', shotId: 'sh1', entityId, marks: marks.map(([time, x, z]) => ({ time, x, z, gait: 'walk' })) });
const lasts = (durationS: number) => ({ op: 'update_shot', shotId: 'sh1', durationS });
const wall = (x: number, z: number) => add('wall', 'prim.wall', x, z, { scale: 1.5 });

const found = (doc: LayoutDoc, asked?: string[]) => createLayoutHiddenFinder()(doc, 'sh1', asked);
const said = (doc: LayoutDoc, asked?: string[]) => found(doc, asked).map(({ severity, message }) => `${severity}: ${message}`);

/** The rooftop fight whose report said that all was well. */
const rooftopFight = (mark: Record<string, unknown>) => made(
  { op: 'set_environment', sceneId: 'sc1', kit: 'env.rooftop' },
  add('red', 'person.man', -0.6, 0, { headingDeg: -90, label: 'RED' }), add('blue', 'person.man', 0.6, 0, { headingDeg: 90, label: 'BLUE' }),
  { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 0.8, by: 'red', on: 'blue', move: 'jab', at: 'head', outcome: 'blocked' }, { atS: 1.6, by: 'blue', on: 'red', move: 'cross', at: 'body', outcome: 'lands' }] },
  camera(mark),
);
const BEHIND_THE_ROOF_HOUSE = { x: 4.549, y: 0.2, z: 4.549, panDeg: 45, tiltDeg: 6.1, focalLengthMm: 35 };
const IN_THE_OPEN = { x: -0.3, y: 0.8, z: 5.6, lookAt: { x: -0.3, y: 0.95, z: 0 }, focalLengthMm: 28 };

describe('who a report says is hidden', () => {
  it('is a problem for the whole of a fight behind a roof building, and nothing for the same fight seen', async () => {
    const hidden = rooftopFight(BEHIND_THE_ROOF_HOUSE);
    const [without] = reportShots(hidden, ['sh1']);
    // What the report said before: both are in the frame, and nothing is wrong.
    expect(without!.report).toMatch(/RED \[red person\.man\] in-frame 100%/u);
    expect(without!.report).toContain('PROBLEMS: none');
    const [report] = reportShots(hidden, ['sh1'], { hidden: await loadLayoutHidden() });
    expect(report!.report).toMatch(/PROBLEMS: RED .*hidden by the set for the whole shot: move the camera or what stands in the way/u);
    expect(report!.problems[0]).toMatchObject({ kind: 'hidden', severity: 'error' });
    expect(said(rooftopFight(IN_THE_OPEN))).toEqual([]);
  });

  it('names the person in front', () => {
    const doc = made(add('ana', 'person.woman', 0, 0, { label: 'Ana' }), add('ben', 'person.man', 0, 1, { label: 'Ben' }), front(4));
    expect(said(doc)).toEqual(['error: Ana is hidden by Ben for the whole shot: move the camera or what stands in the way']);
    expect(found(doc)[0]!.entityIds).toEqual(['ana']);
  });

  it('leaves somebody seen through a car’s windows alone, and calls one shut in a van advice', () => {
    const ride = (assetId: string) => made(add('ride', assetId, 0, 0, { headingDeg: 90 }), add('ana', 'person.woman', 0, 0, { label: 'Ana' }), { op: 'attach_entity', entityId: 'ana', parentId: 'ride' }, front(7));
    expect(said(ride('vehicle.sedan'))).toEqual([]);
    for (const line of said(ride('vehicle.van'))) expect(line).toMatch(/^warning: Ana is hidden by .*unless that is meant$/u);
  });

  it('says nothing of a wall crossed half way, nor of stepping out from behind one', () => {
    const view = camera({ x: 0, y: 1.5, z: 8, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm: 24 });
    const crossed = made(lasts(8), wall(0, 2), add('ana', 'person.woman', -3.5, 0, { label: 'Ana' }), walks('ana', [[0, -3.5, 0], [8, 3.5, 0]]), view);
    expect(said(crossed)).toEqual([]);
    const out = made(lasts(8), wall(0, 2), add('ana', 'person.woman', 0, 0, { label: 'Ana' }), walks('ana', [[0, 0, 0], [6, 4, 0]]), view);
    expect(said(out)).toEqual([]);
    // Both do go behind it: the picture's own measure says so, and the finder is not blind to it.
    const stage = new PictureStage(crossed.scenes[0]!, crossed.scenes[0]!.shots[0]!);
    expect(stage.frameAt(4, { width: 160, height: 90, samples: 1 }).subjects.get('ana')!.hidden).toBeGreaterThan(0.9);
  });

  it('is advice, with the seconds, for one hidden most of the shot', () => {
    const doc = made(lasts(8), wall(0, 2), add('ana', 'person.woman', 0, 0, { label: 'Ana' }), walks('ana', [[0, 0, 0], [6.5, 0, 0], [8, 3, 0]]), camera({ x: 0, y: 1.5, z: 8, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm: 24 }));
    const [line, ...more] = said(doc);
    expect(more).toEqual([]);
    expect(line).toMatch(/^warning: Ana is hidden by Wall segment \(wall\) for about \d(\.\d)? of the shot's 8 s: .*unless that is meant$/u);
    const seconds = Number(/about ([\d.]+)/u.exec(line!)![1]);
    expect(seconds).toBeGreaterThan(5.5);
    expect(seconds).toBeLessThan(8);
  });

  it('leaves whoever is out of the frame to the line that says so', async () => {
    const doc = made(wall(0, 2), add('ana', 'person.woman', 0, 20, { label: 'Ana' }), add('ben', 'person.man', 3, 0, { label: 'Ben' }), front(8, 24));
    const [report] = reportShots(doc, ['sh1'], { hidden: await loadLayoutHidden() });
    expect(report!.report).toMatch(/Ana.*in-frame 0%/u);
    expect(report!.problems.concat(report!.warnings).filter(({ kind }) => kind === 'hidden')).toEqual([]);
  });

  it('is of the labelled and of whoever is asked about, or of the people where nobody is', () => {
    const stood = (label?: string) => made(wall(0, 2), add('ana', 'person.woman', -0.4, 0), add('ben', 'person.man', 3, 0, label ? { label } : {}), add('box', 'prop.crate', 0.5, 0), front(8, 24));
    // Ana has no label where Ben has one: only a report on her tells.
    expect(said(stood('Ben'))).toEqual([]);
    expect(said(stood('Ben'), ['ana', 'FIGHT'])).toEqual([expect.stringMatching(/^error: Woman \(ana\) is hidden by Wall segment/u)]);
    // The crate behind the same wall is nobody.
    expect(found(stood()).flatMap(({ entityIds }) => entityIds)).toEqual(['ana']);
  });
});

const crowd = (...more: unknown[]) => made(...Array.from({ length: 39 }, (_, index) => add(`p${index}`, 'person.man', (index % 8) * 0.7 - 2.4, -Math.floor(index / 8) * 0.8)), ...more, camera({ x: 0, y: 1.5, z: 6, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm: 35 }));

describe('a crowd', () => {
  it('is worked out: who is at the back of it is advice, in a few lines, and a named one lost in it a problem', () => {
    const back = found(crowd());
    expect(back.length).toBeGreaterThan(0);
    expect(back.length).toBeLessThanOrEqual(LAYOUT_HIDDEN_LIMITS.messages);
    expect(back.every(({ kind, severity }) => kind === 'hidden' && severity === 'warning')).toBe(true);
    expect(said(crowd(add('ana', 'person.child', 0.4, -4.2, { label: 'Ana' })))).toEqual([expect.stringMatching(/^error: Ana is hidden by/u)]);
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

describe('what it may cost', () => {
  const behind = () => made(add('ana', 'person.woman', 0, 0, { label: 'Ana' }), add('ben', 'person.man', 0, 1, { label: 'Ben' }), front(4));

  it('is one amount for all of an answer’s reports, counted and not timed, and past it nothing is claimed', async () => {
    expect(createLayoutHiddenFinder(50_000)(behind(), 'sh1')).toEqual([HIDDEN_NOT_WORKED_OUT]);
    const one = createLayoutHiddenFinder(5_000_000);
    const answers = Array.from({ length: 6 }, () => one(behind(), 'sh1')[0]!.kind);
    expect(answers[0]).toBe('hidden');
    expect(answers.at(-1)).toBe('hidden_unknown');
    expect(readFileSync('src/lib/layout-hidden.ts', 'utf8')).not.toMatch(/performance\.now|Date\.now|new Date/u);
  });

  it('is not spent on building a scene again that is known to be too heavy for what is left', () => {
    const looks = vi.spyOn(PictureStage.prototype, 'frameAt');
    const poses = vi.spyOn(PictureStage.prototype, 'showWhatMayHide');
    try {
      const doc = made(...Array.from({ length: 40 }, (_, index) => add(`p${index}`, 'person.man', (index % 8) * 0.7 - 2.4, -Math.floor(index / 8) * 0.8)), front(6), ...[1, 2, 3].map((index) => ({ op: 'create_shot', sceneId: 'sc1', shotId: `more${index}`, durationS: 3 })));
      const find = createLayoutHiddenFinder();
      const kinds = doc.scenes[0]!.shots.map((shot) => find(doc, shot.id)[0]?.kind);
      expect(kinds).toEqual(['hidden', 'hidden_unknown', 'hidden_unknown', 'hidden_unknown']);
      expect(looks).toHaveBeenCalledTimes(5);
      expect(poses).toHaveBeenCalledTimes(5);
    } finally {
      looks.mockRestore();
      poses.mockRestore();
    }
  });

  it('is not begun where the first look tells that the others cannot be paid', () => {
    const looks = vi.spyOn(PictureStage.prototype, 'frameAt');
    try {
      expect(createLayoutHiddenFinder(4_000_000)(crowd(), 'sh1')).toEqual([HIDDEN_NOT_WORKED_OUT]);
      expect(looks).toHaveBeenCalledTimes(1);
    } finally {
      looks.mockRestore();
    }
  });

  it('never leaves a report that reads as if nobody were hidden', () => {
    const [report] = reportShots(behind(), ['sh1'], { hidden: createLayoutHiddenFinder(1) });
    expect(report!.report).not.toContain('PROBLEMS: none\n');
    expect(report!.report).toContain('PROBLEMS: none found, but who is hidden is not known (see WARNINGS)');
    expect(report!.report).toMatch(/WARNINGS \(advice\): it was not worked out whether anybody is hidden/u);
    expect(report!.warnings[0]).toMatchObject({ kind: 'hidden_unknown' });
  });

  it('nor one where the drawing fails, or cannot be loaded, and the report stands', async () => {
    for (const load of [async () => ({ createLayoutHiddenFinder: () => () => { throw new Error('no such model'); } }), async () => { throw new Error('no such file'); }]) {
      const [report] = reportShots(behind(), ['sh1'], { hidden: await loadLayoutHidden(load) });
      expect(report!.report).toContain('PROBLEMS: none found, but who is hidden is not known');
      expect(report!.report).toMatch(/Ana \[ana person\.woman\] in-frame 100%/u);
      expect(logBackendError).toHaveBeenCalledWith('layout_hidden_failed', expect.anything());
    }
  });
});
