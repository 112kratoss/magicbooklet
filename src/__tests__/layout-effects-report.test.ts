// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { searchLayoutCatalogue } from '@/lib/layout-agent-catalogue';
import { EFFECT_KINDS } from '@/lib/layout-effects';
import { effectPromptWords, shotEffectPromptWords } from '@/lib/layout-effects-report';
import { applyLayoutOps } from '@/lib/layout-ops';
import { LAYOUT_REPORT_RENDER_LIMIT, buildLayoutReport, buildLayoutShotReport, renderLayoutReport, renderLayoutShot } from '@/lib/layout-shot-report';

// The report is an agent's eyes: what comes and goes, and what burns, has to be in it, with the
// mistakes nobody would see until the clip was made.

const build = (ops: unknown[], doc: LayoutDoc = createLayoutDoc()): LayoutDoc => {
  const result = applyLayoutOps(doc, ops);
  if (!result.ok) throw new Error(JSON.stringify(result.errors));
  return result.doc;
};
const person = (entityId: string, x: number, z: number, label: string | undefined = entityId) => ({ op: 'add_entity', sceneId: 'sc1', entityId, assetId: 'person.man', x, z, ...(label ? { label } : {}) });
/** The camera 6 m in front of the origin, at chest height, looking at it. */
const camera = { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.2, z: 6, lookAt: { x: 0, y: 1, z: 0 } } };
const effect = (effectId: string, kind: string, more: Record<string, unknown> = {}) => ({ op: 'set_effect', sceneId: 'sc1', effectId, kind, ...more });
const report = (...ops: unknown[]) => buildLayoutShotReport(build([camera, ...ops]), 'sh1');
const problem = (found: ReturnType<typeof report>, kind: string) => found.problems.find((candidate) => candidate.kind === kind);
const text = (...ops: unknown[]) => renderLayoutReport(buildLayoutReport(build([camera, ...ops])));

describe('the report of somebody who is not always there', () => {
  it('says when they are there, and is of those moments alone', () => {
    const found = report(person('ana', 0, 0), { op: 'set_presence', entityId: 'ana', spans: [{ fromS: 4, fadeInS: 1 }] });
    expect(found.subjects[0]).toMatchObject({ there: 'there 4-8s (fades in 1s)', inFrameShare: 1 });
    expect(found.subjects[0]!.samples.filter((sample) => sample.t < 4).every((sample) => sample.absent)).toBe(true);
    expect(found.problems).toEqual([]);
    expect(text(person('ana', 0, 0), { op: 'set_presence', entityId: 'ana', spans: [{ fromS: 4 }] })).toContain('not there');
  });

  it('says nothing new of a layout with neither times nor effects', () => {
    const found = report(person('ana', 0, 0));
    expect(found).not.toHaveProperty('effects');
    expect(found.subjects[0]).not.toHaveProperty('there');
    expect(text(person('ana', 0, 0))).not.toMatch(/EFFECT|there/);
  });

  it('does not call two people in one place a collision when they are never there together', () => {
    const both = [person('ana', 0, 0), person('ben', 0.05, 0)];
    expect(problem(report(...both), 'overlap')).toBeTruthy();
    const apart = [
      { op: 'set_presence', entityId: 'ana', spans: [{ fromS: 0, toS: 3 }] },
      { op: 'set_presence', entityId: 'ben', spans: [{ fromS: 5 }] },
    ];
    expect(problem(report(...both, ...apart), 'overlap')).toBeUndefined();
  });

  it('warns of somebody who is never there in the shot', () => {
    const found = report({ op: 'update_shot', shotId: 'sh1', durationS: 4 }, person('ana', 0, 0), { op: 'set_presence', entityId: 'ana', spans: [{ fromS: 6 }] });
    expect(problem(found, 'never_in_frame')?.message).toMatch(/never there in this shot/);
  });

  it('warns of a face or a blow at a moment its actor, or the one it is for, is not there', () => {
    const mark = (entityId: string, more: Record<string, unknown>) => ({ op: 'add_mark', shotId: 'sh1', entityId, mark: { time: 2, x: 0, z: 0, gait: 'walk', ...more } });
    const away = (entityId: string) => ({ op: 'set_presence', entityId, spans: [{ fromS: 4 }] });
    const pair = [person('ana', 0, 0), person('ben', 0.9, 0)];
    const face = build([camera, ...pair, mark('ana', {})]);
    // The face is another operation's work: what this reads is what it leaves.
    const having = (change: (track: { marks: object[]; layers?: object }) => void) => (doc: LayoutDoc): LayoutDoc => {
      const copy = structuredClone(doc);
      change(copy.scenes[0]!.blocking[0]!.tracks[0]!);
      return copy;
    };
    const lost = (leave: (doc: LayoutDoc) => LayoutDoc, ...ops: unknown[]) =>
      buildLayoutShotReport(leave(build(ops, face)), 'sh1').problems.find((found) => found.kind === 'acts_while_absent');
    const smiling = having((track) => (track.layers = { face: [{ time: 2 }] }));
    expect(lost(smiling)).toBeUndefined();
    expect(lost(smiling, away('ana'))).toMatchObject({ severity: 'warning', t: 2, entityIds: ['ana'] });
    const fight = { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 2, by: 'ana', on: 'ben', move: 'jab' }] };
    expect(lost((doc) => doc, fight, away('ben'))?.message).toMatch(/strikes at .*ben.* who is not there then/);
  });
});

describe('the report of effects', () => {
  it('gives each its time, size, place in the picture and colour', () => {
    const said = text(person('ana', -2, 0), effect('burn', 'fire', { at: { x: 1.5, z: 0 }, startS: 1, lengthS: 3 }), effect('flakes', 'snow'));
    expect(said).toMatch(/EFFECTS: flakes snow 0-8s; burn fire 1-4s 1\.5m @\.\d\d,\.\d\d up to \d+% of frame/);
    expect(said).toContain('EFFECT_COLOURS: white = snow, bright orange = fire in the clip. Say so in the prompt.');
  });

  it('warns of one nobody sees: out of the picture, after the end, or on somebody who is away', () => {
    expect(problem(report(person('ana', 0, 0), effect('burn', 'fire', { at: { x: 60, z: 0 } })), 'effect_unseen')?.message).toMatch(/never in frame/);
    const away = report(person('ana', 0, 0), { op: 'set_presence', entityId: 'ana', spans: [{ fromS: 5 }] }, effect('burn', 'fire', { at: { entityId: 'ana' }, startS: 0, lengthS: 2 }));
    expect(problem(away, 'effect_unseen')?.message).toMatch(/not there while it plays/);
  });

  it('warns of one that stands before somebody, and not of the one that is on them', () => {
    const wall = report(person('ana', 0, -2), effect('wall', 'smoke', { at: { x: 0, z: 2 }, sizeM: 6 }));
    expect(problem(wall, 'effect_hides_subject')?.entityIds).toEqual(['ana']);
    expect(problem(report(person('ana', 0, 0), effect('burn', 'fire', { at: { entityId: 'ana' }, sizeM: 3 })), 'effect_hides_subject')).toBeUndefined();
  });

  it('warns of fog that leaves nothing of somebody, and not of a thin one', () => {
    const far = [person('ana', 0, -20)];
    expect(problem(report(...far, effect('white', 'fog', { strength: 1 })), 'fog_hides_subject')?.message).toMatch(/26 m away/);
    expect(problem(report(...far, effect('white', 'fog', { strength: 0.1 })), 'fog_hides_subject')).toBeUndefined();
  });

  it('warns of a person whose label has the colour of fire, which the prompt could not tell apart', () => {
    const orange = { op: 'set_label', entityId: 'ana', label: 'Ana', color: '#ff7a1a' };
    expect(problem(report(person('ana', 0, 0), orange, effect('burn', 'fire', { at: { x: 2, z: 0 } })), 'effect_colour')?.entityIds).toEqual(['ana']);
  });

  it('sees a flash that is over between two of its samples, and says whom a beam goes to', () => {
    const said = text(
      person('ana', -1, 0),
      person('ben', 1, 0),
      effect('bang', 'muzzle_flash', { at: { entityId: 'ana' }, startS: 2.01, lengthS: 0.1 }),
      effect('ray', 'beam', { at: { entityId: 'ana' }, to: { entityId: 'ben' }, startS: 3 }),
    );
    expect(said).toMatch(/bang muzzle_flash 2\.01-2\.11s 0\.6m on ana @\.\d\d,\.\d\d up to \d+% of frame/);
    expect(said).toMatch(/ray beam 3-4s 0\.3m on ana to ben/);
    expect(said).not.toMatch(/never in frame/);
    expect(said).toContain('bright cyan = a beam of energy');
  });

  it('never says a beam or a flat ring hides somebody', () => {
    const shot = report(person('ana', 0, -1), effect('ray', 'beam', { at: { x: -4, y: 1, z: 1 }, to: { x: 4, y: 1, z: 1 }, sizeM: 1 }));
    expect(problem(shot, 'effect_hides_subject')).toBeUndefined();
    expect(shot.effects?.[0]).toMatchObject({ inFrameShare: 1 });
    // Nor a ring that lies flat in front of them.
    expect(problem(report(person('ana', 0, -1), effect('ring', 'shockwave', { at: { x: 0, z: 2 }, lengthS: 8 })), 'effect_hides_subject')).toBeUndefined();
  });

  it('warns of one that was put on a blow which is no longer there', () => {
    const doc = build([camera, person('ana', 0, 0), effect('hit', 'impact_flash', { at: { x: 0, y: 1, z: 0 }, startS: 2 })]);
    doc.scenes[0]!.effects![0]!.blow = { by: 'ana' };
    expect(problem(buildLayoutShotReport(doc, 'sh1'), 'effect_off_blow')?.message).toMatch(/none of theirs lands then now/);
  });

  it('stays inside the length a report may have, however many there are', () => {
    const many = Array.from({ length: 24 }, (_, i) => effect(`a-long-name-for-a-fire-${i}`, 'fire', { at: { x: i % 5, z: -i } }));
    const crowd = Array.from({ length: 8 }, (_, i) => person(`person-${i}`, i - 4, -3));
    const said = text(...crowd, ...many);
    expect(said.length).toBeLessThanOrEqual(LAYOUT_REPORT_RENDER_LIMIT);
    // Its lines go whole before the people do, and are given whole to who asks for them.
    expect(said).toContain('(left out: EFFECTS, EFFECT_COLOURS)');
    const asked = renderLayoutShot(report(...crowd, ...many), { only: ['EFFECTS'] }).text;
    expect(asked.match(/a-long-name-for-a-fire-\d+ fire/gu)).toHaveLength(many.length);
  });
});

describe('what a prompt says of effects', () => {
  it('names each colour once, whatever wears it', () => {
    expect(effectPromptWords([])).toBe('');
    expect(effectPromptWords([{ kind: 'fire', family: 'hot' }, { kind: 'explosion', family: 'hot' }, { kind: 'snow', family: 'air' }])).toContain(
      'the bright orange shapes are fire or an explosion, and the white shapes are snow',
    );
  });

  it('leaves out one that starts after the shot is over', () => {
    const doc = build([effect('burn', 'fire', { at: { x: 0, z: 0 }, startS: 6 })]);
    expect(shotEffectPromptWords(doc, 'sh1')).toContain('fire');
    expect(shotEffectPromptWords(build([{ op: 'update_shot', shotId: 'sh1', durationS: 4 }], doc), 'sh1')).toBe('');
  });
});

it('is found by an agent that looks for fire, or for effects', () => {
  expect(searchLayoutCatalogue({ search: 'fire', limit: 40, offset: 0 }).items).toContainEqual(expect.objectContaining({ kind: 'effects', id: 'fire' }));
  expect(searchLayoutCatalogue({ kind: 'effects', limit: 40, offset: 0 }).items.map((item) => item.id)).toEqual(EFFECT_KINDS.map((kind) => kind.id));
});
