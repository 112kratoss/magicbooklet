// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { searchLayoutCatalogue } from '@/lib/layout-agent-catalogue';
import { EFFECT_KINDS } from '@/lib/layout-effects';
import { shotEffectPromptWords } from '@/lib/layout-effects-moments';
import { effectPromptWords } from '@/lib/layout-effects-report';
import { buildLayoutHandoff } from '@/lib/layout-handoff';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { applyLayoutOps } from '@/lib/layout-ops';
import { LAYOUT_REPORT_RENDER_LIMIT, buildLayoutReport, buildLayoutShotReport, renderLayoutReport, renderLayoutShot } from '@/lib/layout-shot-report';

// The report is an agent's eyes: what comes and goes, and what burns, has to be in it, with the
// mistakes nobody would see until the clip was made.

const MUSE = layoutHandoffModel(buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models.find((model) => model.id === 'muse-video-2.0')!)!;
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

  it('says that somebody speaks out of the frame who is not there as they speak', () => {
    const says = { op: 'set_cues', shotId: 'sh1', cues: [{ cueId: 'hello', kind: 'line', by: 'ana', text: 'Hello there.', atS: 1 }] };
    const unseen = (fromS: number) => problem(report(person('ana', 0, 0), says, { op: 'set_presence', entityId: 'ana', spans: [{ fromS }] }), 'speaker_unseen');
    expect(unseen(4)?.message).toMatch(/ana speaks at 1s out of frame/u);
    expect(unseen(0)).toBeUndefined();
  });

  it('warns of a face or a blow at a moment its actor, or the one it is for, is not there', () => {
    const away = (entityId: string, spans: object[] = [{ fromS: 4 }]) => ({ op: 'set_presence', entityId, spans });
    const actor = { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.actor', x: 0, z: 0, headingDeg: 180, label: 'ana' };
    const close = { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 1.6, lookAt: { x: 0, y: 1.55, z: 0 }, focalLengthMm: 50 } };
    const smiles = { op: 'perform_face', shotId: 'sh1', entityId: 'ana', beats: [{ atS: 2, expression: 'smile' }] };
    const told = (...ops: unknown[]) => buildLayoutShotReport(build([close, actor, person('ben', 0.9, 0), ...ops]), 'sh1').problems;
    const lost = (...ops: unknown[]) => told(...ops).find((found) => found.kind === 'acts_while_absent');
    expect(told(smiles).filter(({ kind }) => kind === 'acts_while_absent' || kind === 'face_unseen')).toEqual([]);
    expect(lost(smiles, away('ana'))).toMatchObject({ severity: 'warning', t: 2, entityIds: ['ana'] });
    // A face worn only while its owner is away is seen by nobody, however near the camera is.
    expect(told(smiles, away('ana', [{ fromS: 0, toS: 1.5 }])).map(({ kind }) => kind)).toContain('face_unseen');
    const fight = { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 2, by: 'ana', on: 'ben', move: 'jab' }] };
    expect(lost(fight, away('ben'))?.message).toMatch(/strikes at .*ben.* who is not there then/);
  });
});

describe('the report of who comes and goes with somebody else, or is moved while away', () => {
  const ride = [
    { op: 'add_entity', sceneId: 'sc1', entityId: 'car', assetId: 'vehicle.suv', x: 0, z: 0, label: 'Car' },
    person('ana', 0, 0),
    { op: 'attach_entity', entityId: 'ana', parentId: 'car' },
    { op: 'set_presence', entityId: 'car', spans: [{ fromS: 4 }] },
  ];

  it('has a rider there as long as what they ride in is', () => {
    const ana = report(...ride).subjects.find(({ id }) => id === 'ana')!;
    expect(ana.there).toBe('there 4-8s');
    expect(ana.samples.map(({ absent }) => absent === true)).toEqual(ana.samples.map(({ t }) => t < 4));
  });

  it('keeps somebody who is there until the shot ends in its last frame', () => {
    const last = (spans: object[]) => report(person('ana', 0, 0), { op: 'set_presence', entityId: 'ana', spans }).subjects[0]!.samples.at(-1)!;
    expect(last([{ fromS: 4, toS: 8 }])).toMatchObject({ t: 8 });
    expect(last([{ fromS: 4, toS: 8 }]).absent).toBeUndefined();
    // One who fades out as it ends is gone when it has.
    expect(last([{ fromS: 4, toS: 8, fadeOutS: 1 }]).absent).toBe(true);
    expect(last([{ fromS: 4, toS: 7.9 }]).absent).toBe(true);
  });

  it('says somebody comes after the shot has ended, and not from ten to eight', () => {
    const late = report(person('ana', 0, 0), { op: 'set_presence', entityId: 'ana', spans: [{ fromS: 10 }] });
    expect(problem(late, 'never_in_frame')?.message).toContain('it comes at 10s, after the shot has ended');
    expect(JSON.stringify(late)).not.toContain('10-8s');
  });

  it('does not judge how fast somebody went while they were away', () => {
    const jump = (spans: object[]) => {
      const marks = [{ time: 0, x: -2, z: 0, gait: 'walk' }, { time: 3, x: -2, z: 0, gait: 'walk' }, { time: 4, x: 10, z: -4, gait: 'walk' }];
      return report(person('ana', -2, 0), { op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks }, { op: 'set_presence', entityId: 'ana', spans }).problems.map(({ kind }) => kind);
    };
    expect(jump([])).toEqual(expect.arrayContaining(['impossible_speed', 'gait_speed']));
    const away = jump([{ fromS: 0, toS: 3 }, { fromS: 4 }]);
    expect(away).not.toContain('impossible_speed');
    expect(away).not.toContain('gait_speed');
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
    expect(problem(report(person('ana', 0, 0), effect('burn', 'fire', { at: { entityId: 'ana' }, sizeM: 1.5 })), 'effect_hides_subject')).toBeUndefined();
  });

  it('counts what is on somebody too, once it is more than they wear', () => {
    const smoke = report(person('ana', 0, 0), effect('sm', 'smoke', { at: { entityId: 'ana' }, sizeM: 4, strength: 1 }));
    expect(problem(smoke, 'effect_hides_subject')?.message).toMatch(/^ana .*is hidden by sm \(smoke\) for most of the time/);
    expect(problem(report(person('ana', 0, 0), effect('glow', 'aura', { at: { entityId: 'ana' }, sizeM: 4 })), 'effect_hides_subject')).toBeUndefined();
  });

  it('says nothing of a fire far to the side, level with the camera or behind it', () => {
    for (const z of [6, 5.9, 12]) {
      const found = report(person('ana', 0, 0), effect('burn', 'fire', { at: { x: -50, z } }));
      expect(problem(found, 'effect_hides_subject')).toBeUndefined();
      expect(found.effects![0]).toMatchObject({ inFrameShare: 0, frameShare: 0 });
    }
    // One right before the lens still fills the picture.
    expect(report(person('ana', 0, 0), effect('burn', 'fire', { at: { x: 0, z: 5.5 }, sizeM: 3 })).effects![0]!.frameShare).toBeGreaterThan(0.6);
  });

  it('adds effects up, and tells of a face that is covered by itself', () => {
    const ana = person('ana', 0, 0);
    const beside = (id: string, x: number) => effect(id, 'fire', { at: { x, z: 1 }, sizeM: 2, strength: 1 });
    const [left, right] = [beside('left', -0.4), beside('right', 0.4)];
    expect(problem(report(ana, left), 'effect_hides_subject')).toBeUndefined();
    expect(problem(report(ana, right), 'effect_hides_subject')).toBeUndefined();
    const both = problem(report(ana, left, right), 'effect_hides_subject');
    expect(both?.entityIds).toEqual(['ana']);
    expect(both?.message).toMatch(/left \(fire\)/);
    expect(both?.message).toMatch(/right \(fire\)/);
    const face = report(person('ana', 0, 0), effect('puff', 'fire', { at: { x: 0, y: 1.45, z: 0.6 }, sizeM: 0.8, strength: 1 }));
    expect(problem(face, 'effect_hides_subject')?.message).toMatch(/^the face of ana .*is hidden by puff \(fire\)/);
  });

  it('takes one line for all who are behind the same, however many they are', () => {
    const crowd = Array.from({ length: 10 }, (_, i) => person(`p${i}`, (i - 4.5) * 0.5, -3));
    const smokes = [-1.4, -0.5, 0.5, 1.4].map((x, i) => effect(`s${i}`, 'smoke', { at: { x, z: 2 }, sizeM: 5, strength: 1 }));
    const found = report(...crowd, ...smokes).problems.filter(({ kind }) => kind === 'effect_hides_subject');
    expect(found.length).toBeGreaterThan(0);
    expect(found.length).toBeLessThanOrEqual(3);
    // Nobody is in two of them.
    const named = found.flatMap(({ entityIds }) => entityIds ?? []);
    expect(new Set(named).size).toBe(named.length);
    expect(named.length).toBeGreaterThan(3);
  });

  it('cuts the time of an effect to the time whom it is on is there, and says who is away of those it goes to', () => {
    const late = [person('ana', -1, 0), person('ben', 1, 0), { op: 'set_presence', entityId: 'ana', spans: [{ fromS: 5 }] }];
    expect(report(...late, effect('glow', 'aura', { at: { entityId: 'ana' } })).effects![0]).toMatchObject({ fromS: 5, toS: 8 });
    const leaves = [person('ana', -1, 0), { op: 'set_presence', entityId: 'ana', spans: [{ fromS: 0, toS: 3 }] }];
    expect(report(...leaves, effect('boom', 'explosion', { at: { entityId: 'ana' }, startS: 2 })).effects![0]).toMatchObject({ fromS: 2, toS: 3 });
    const ray = report(...late, effect('ray', 'beam', { at: { entityId: 'ben' }, to: { entityId: 'ana' }, startS: 1 }));
    expect(problem(ray, 'effect_unseen')?.message).toMatch(/^ray \(beam\) goes to ana.*, who is not there while it plays/);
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
    const crowd = Array.from({ length: 30 }, (_, i) => person(`person-${i}`, (i % 8) - 4, -3 - Math.floor(i / 8)));
    const said = text(...crowd, ...many);
    expect(said.length).toBeLessThanOrEqual(LAYOUT_REPORT_RENDER_LIMIT);
    // Its lines go whole before the people do, and are given whole to who asks for them.
    expect(said).toContain('(left out: EFFECTS, EFFECT_COLOURS)');
    const asked = renderLayoutShot(report(...crowd, ...many), { only: ['EFFECTS'] }).text;
    expect(asked.match(/a-long-name-for-a-fire-\d+ fire/gu)).toHaveLength(many.length);
  });
});

describe('what a prompt says of effects', () => {
  it('names only what the camera sees', () => {
    const doc = build([camera, person('ana', 0, 0), effect('burn', 'fire', { at: { x: 0, z: 30 } }), effect('flakes', 'snow')]);
    expect(shotEffectPromptWords(doc, 'sh1')).toContain('the white shapes are snow');
    expect(shotEffectPromptWords(doc, 'sh1')).not.toContain('fire');
    expect(renderLayoutReport(buildLayoutReport(doc))).toContain('EFFECT_COLOURS: white = snow in the clip');
    const none = build([{ op: 'remove_entity', entityId: 'flakes' }], doc);
    expect(shotEffectPromptWords(none, 'sh1')).toBe('');
    expect(renderLayoutReport(buildLayoutReport(none))).not.toContain('EFFECT_COLOURS');
  });

  it('names one the camera only pans past, as the report does, and none that it never sees', () => {
    const pans = (durationS: number, from: number, to: number, x: number) => {
      const key = (time: number, panDeg: number) => ({ time, x: 0, y: 1.5, z: 6, panDeg, tiltDeg: 0, focalLengthMm: 50 });
      return build([
        { op: 'update_shot', shotId: 'sh1', durationS },
        effect('burn', 'fire', { at: { x, z: 0 } }),
        { op: 'set_camera_marks', shotId: 'sh1', marks: [key(0, 80), key(from, 45), key(to, -45), key(durationS, -80)] },
      ]);
    };
    for (const [durationS, from, to] of [[8, 2.2, 3.6], [15, 5, 7], [30, 9, 12]] as const) {
      const doc = pans(durationS, from, to, 0);
      const { effects } = buildLayoutShotReport(doc, 'sh1');
      expect(effects![0]!.inFrameShare).toBeGreaterThan(0);
      expect(effects![0]!.inFrameShare).toBeLessThan(0.25);
      expect(shotEffectPromptWords(doc, 'sh1')).toContain('the bright orange shapes are fire');
      expect(buildLayoutHandoff(doc, 'sh1', MUSE).parts.action).toMatch(/A fire burns/u);
    }
    // Behind the camera all the while.
    const never = build([{ op: 'set_effect', sceneId: 'sc1', effectId: 'burn', at: { x: 0, z: 30 } }], pans(8, 2.2, 3.6, 0));
    expect(buildLayoutShotReport(never, 'sh1').effects![0]!.inFrameShare).toBe(0);
    expect(shotEffectPromptWords(never, 'sh1')).toBe('');
    expect(buildLayoutHandoff(never, 'sh1', MUSE).parts.action ?? '').not.toMatch(/fire/u);
  });

  it('agrees with the report on every effect, wherever it is and whenever the camera comes by', () => {
    // Placed and timed by a formula: some are seen all the while, some for a glimpse, some never.
    const kinds = ['fire', 'smoke', 'explosion', 'impact_flash', 'shockwave', 'dust', 'lightning', 'aura', 'trail'] as const;
    let [shown, hidden] = [0, 0];
    for (let round = 0; round < 12; round++) {
      const key = (time: number, panDeg: number) => ({ time, x: 0, y: 1.5, z: 4, panDeg, tiltDeg: 0, focalLengthMm: 100 });
      const effects = kinds.map((kind, i) => {
        const turn = (round * 5 + i * 7) % 24;
        const on = kind === 'aura' || kind === 'trail';
        return effect(`e${i}`, kind, { at: on ? { entityId: 'ana' } : { x: Math.sin(turn) * 9, z: 4 + Math.cos(turn) * 9 }, ...(i % 2 || kind === 'impact_flash' ? { startS: (round + i) % 7, lengthS: 0.4 + (i % 3) } : {}) });
      });
      const walk = { op: 'set_marks', shotId: 'sh1', entityId: 'ana', marks: [{ time: 0, x: -12, z: -4, gait: 'run' }, { time: 8, x: 12, z: -4, gait: 'run' }] };
      const doc = build([person('ana', -12, -4), walk, ...effects, { op: 'set_camera_marks', shotId: 'sh1', marks: [key(0, round * 30), key(4, round * 30 - 150), key(8, round * 30 - 170)] }]);
      const seen = buildLayoutShotReport(doc, 'sh1').effects!.filter(({ inFrameShare }) => inFrameShare > 0);
      shown += seen.length;
      hidden += kinds.length - seen.length;
      expect(shotEffectPromptWords(doc, 'sh1')).toBe(effectPromptWords(doc.scenes[0]!.effects!.flatMap(({ id }) => seen.filter((one) => one.id === id))));
    }
    expect(Math.min(shown, hidden)).toBeGreaterThan(10);
  });

  it('names each colour once, whatever wears it', () => {
    expect(effectPromptWords([])).toBe('');
    expect(effectPromptWords([{ kind: 'fire', family: 'hot' }, { kind: 'explosion', family: 'hot' }, { kind: 'snow', family: 'air' }])).toContain(
      'the bright orange shapes are fire or an explosion, and the white shapes are snow',
    );
  });

  it('leaves out one that starts after the shot is over', () => {
    const doc = build([camera, effect('burn', 'fire', { at: { x: 0, z: 0 }, startS: 6 })]);
    expect(shotEffectPromptWords(doc, 'sh1')).toContain('fire');
    expect(shotEffectPromptWords(build([{ op: 'update_shot', shotId: 'sh1', durationS: 4 }], doc), 'sh1')).toBe('');
  });
});

it('is found by an agent that looks for fire, or for effects', () => {
  expect(searchLayoutCatalogue({ search: 'fire', limit: 40, offset: 0 }).items).toContainEqual(expect.objectContaining({ kind: 'effects', id: 'fire' }));
  expect(searchLayoutCatalogue({ kind: 'effects', limit: 40, offset: 0 }).items.map((item) => item.id)).toEqual(EFFECT_KINDS.map((kind) => kind.id));
});
