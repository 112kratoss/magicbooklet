// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { createLayoutDoc } from '@/lib/layout-doc';
import type { LayoutDoc } from '@/lib/layout-doc-limits';
import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { buildLayoutHandoff } from '@/lib/layout-handoff';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { applyLayoutOps } from '@/lib/layout-ops';
import { buildLayoutShotReport } from '@/lib/layout-shot-report';

const { models } = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });
const handed = (doc: LayoutDoc, modelId: string) => buildLayoutHandoff(doc, 'sh1', layoutHandoffModel(models.find((model) => model.id === modelId)!)!);

const beat = (atS: number, by: string, on: string, move: string, at: string, outcome: string) => ({ atS, by, on, move, at, outcome });
function fight(beats: unknown[], after: unknown[] = [], apart = 2): LayoutDoc {
  const staged = applyLayoutOps(createLayoutDoc(), [
    { op: 'update_shot', shotId: 'sh1', durationS: 8, notes: 'They settle it in the alley.' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'marco', assetId: 'person.man', x: 1 - apart, z: 0, headingDeg: -90, label: 'MARCO' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'lin', assetId: 'person.woman', x: 1, z: 0, headingDeg: 90, label: 'LIN' },
    { op: 'perform_fight', shotId: 'sh1', beats },
    { op: 'frame_subject', shotId: 'sh1', subjectIds: ['marco', 'lin'], size: 'WS', angle: 'left' },
    ...after,
  ]);
  if (!staged.ok) throw new Error(JSON.stringify(staged.errors));
  return staged.doc;
}

describe("a fight in a prompt's ACTION", () => {
  const doc = fight([
    beat(1.5, 'marco', 'lin', 'jab', 'head', 'blocked'),
    beat(2.2, 'marco', 'lin', 'cross', 'head', 'ducked'),
    beat(3.2, 'lin', 'marco', 'hook', 'body', 'lands'),
    beat(4.4, 'lin', 'marco', 'roundhouse_kick', 'head', 'staggers'),
    beat(6, 'lin', 'marco', 'side_kick', 'body', 'knocks_down'),
  ]);

  it.each(['muse-video-2.0', 'happywan'])('is told blow by blow, each with what comes of it, for %s', (modelId) => {
    const { prompt, missing } = handed(doc, modelId);
    for (const words of [
      "1.5 s, MARCO throws a left jab at LIN's head; LIN blocks it.",
      "2.2 s, MARCO throws a right cross at LIN's head; LIN ducks under it.",
      "3.2 s, LIN lands a left hook on MARCO's body.",
      "4.4 s, LIN lands a right roundhouse kick on MARCO's head; MARCO staggers back.",
      "6 s, LIN lands a right side kick on MARCO's body; MARCO goes down.",
    ]) expect(prompt).toContain(words);
    // Their guards and falls are told by the blows: no pose is left for the creator to describe.
    expect(missing.join(' ')).not.toMatch(/\b(motion|pose)/iu);
  });

  it('leaves nobody to be asked which hand does what where their blows say it', () => {
    const hands = (beats: unknown[], modelId = 'happywan') => handed(fight(beats), modelId).loose.filter((line) => /hand/iu.test(line));
    const jab = beat(1.5, 'marco', 'lin', 'jab', 'head', 'lands');
    expect(hands([jab, beat(3, 'lin', 'marco', 'hook', 'body', 'lands')])).toEqual([]);
    expect(hands([jab, beat(3, 'lin', 'marco', 'elbow', 'head', 'lands')], 'muse-video-2.0')).toEqual([]);
    // A foot is no hand: LIN's are still for the creator to say.
    const kick = beat(3, 'lin', 'marco', 'side_kick', 'body', 'staggers');
    expect(hands([jab, kick])).toEqual(['Hands: the layout does not say which hand LIN uses. Say it if it matters.']);
    expect(hands([kick])).toEqual(['Hands: the layout does not say which hand does what. Say it if it matters.']);
  });

  it('asks again for the hands of a blow that was left out', () => {
    const model = layoutHandoffModel(models.find(({ id }) => id === 'muse-video-2.0')!)!;
    const { loose, left_out } = buildLayoutHandoff(doc, 'sh1', { ...model, wordsFor: () => ({ fewest: 1, most: 10 }) });
    expect(left_out.join(' ')).toMatch(/left jab/u);
    expect(loose.join(' ')).toMatch(/which hand does what/u);
  });

  it('leaves the steps between the blows to the fight, and still says who came to it', () => {
    expect(handed(doc, 'muse-video-2.0').parts.action).not.toMatch(/ moves /u);
    const from = fight([beat(3, 'marco', 'lin', 'jab', 'head', 'lands'), beat(4, 'lin', 'marco', 'cross', 'head', 'staggers')], [], 6);
    const { parts, left_out } = handed(from, 'muse-video-2.0');
    expect(parts.action).toMatch(/^[\d.]+ to [\d.]+ s, MARCO walks [^,]*, up to LIN, and stops [^;]*? 3 s, MARCO lands /u);
    expect(parts.action).not.toMatch(/LIN (?:moves|walks)/u);
    expect(left_out).toEqual([]);
  });

  it('says who lies at the end, and who gets back up', () => {
    const down = [beat(3, 'lin', 'marco', 'side_kick', 'body', 'knocks_down')];
    const roomy = { ...layoutHandoffModel(models.find((model) => model.id === 'muse-video-2.0')!)!, wordsFor: () => ({ fewest: 1, most: 400 }) };
    const last = (doc: LayoutDoc) => buildLayoutHandoff(doc, 'sh1', roomy).parts.shot!.match(/Last frame: .*/u)?.[0] ?? '';
    expect(last(fight(down))).toMatch(/MARCO [^;]*, lying down; LIN [^;]*, from behind, head to toe/u);
    const up = handed(fight(down, [{ op: 'add_mark', shotId: 'sh1', entityId: 'marco', mark: { time: 7.5, x: -3, z: 0, gait: 'walk' } }]), 'muse-video-2.0');
    expect(up.parts.action).toMatch(/MARCO goes down\. [\d.]+ to [\d.]+ s, MARCO gets back up\. [\d.]+ to 7\.5 s, MARCO walks /u);
    expect(up.prompt).not.toContain('lying down');
  });

  it('says who gets back up between two blows, which no mark says', () => {
    const doc = fight([beat(2, 'marco', 'lin', 'cross', 'head', 'knocks_down'), beat(7, 'marco', 'lin', 'hook', 'head', 'lands')]);
    const { parts } = handed(doc, 'muse-video-2.0');
    expect(parts.action).toMatch(/^2 s, MARCO lands a right cross on LIN's head; LIN goes down\. 5[\d.]* to 6[\d.]* s, LIN gets back up\. 7 s, MARCO lands a left hook on LIN's head\.$/u);
  });

  it('tells a blow that no longer reaches as the miss the report calls it, and asks about it', () => {
    const doc = fight([beat(2, 'marco', 'lin', 'jab', 'head', 'lands'), beat(3, 'marco', 'lin', 'cross', 'head', 'knocks_down')], [{ op: 'move_entity', entityId: 'marco', x: -6 }]);
    expect(buildLayoutShotReport(doc, 'sh1').problems.map(({ kind }) => kind)).toContain('blow_misses');
    const { parts, missing } = handed(doc, 'muse-video-2.0');
    // What the layout plays: he strikes the air, and she falls all the same.
    expect(parts.action).toContain("2 s, MARCO throws a left jab at LIN's head and misses. 3 s, MARCO throws a right cross at LIN's head and misses; LIN goes down.");
    expect(parts.action).not.toMatch(/ lands /u);
    expect(missing.join(' ')).toMatch(/The left jab MARCO throws at LIN at 2 s ends [\d.]+ m away from them, and 1 more of theirs misses: one of them was changed after the fight was set\./u);
    // One whose fall was taken out of the layout does not go down.
    const stands = fight([beat(3, 'marco', 'lin', 'cross', 'head', 'knocks_down')], [{ op: 'set_marks', shotId: 'sh1', entityId: 'lin', marks: [{ time: 0, x: 1, z: 0, gait: 'stand' }] }]);
    expect(handed(stands, 'muse-video-2.0').parts.action).not.toMatch(/goes down/u);
  });

  it('gives up a blow that is kept out before one that lands', () => {
    const long = fight(Array.from({ length: 14 }, (_, index) => beat(1 + index * 0.45, index % 2 ? 'lin' : 'marco', index % 2 ? 'marco' : 'lin', index % 2 ? 'jab' : 'hook', 'head', index % 2 ? 'blocked' : 'lands')));
    const { prompt, left_out } = handed(long, 'muse-video-2.0');
    expect(prompt.match(/ lands a /gu)).toHaveLength(7);
    for (const cut of left_out.filter((words) => / throws | lands /u.test(words))) expect(cut).toMatch(/blocks it/u);
  });
});
