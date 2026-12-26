// @vitest-environment node
import { expect, it } from 'vitest';

import { buildGenerationModelCatalog } from '@/lib/generation-model-catalog';
import { layoutHandoffModel } from '@/lib/layout-handoff-model';
import { createLayoutDoc } from '@/lib/layout-doc';
import { buildLayoutHandoff } from '@/lib/layout-handoff';
import { applyLayoutOps } from '@/lib/layout-ops';

const MODELS = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 }).models;
const on = (id: string) => layoutHandoffModel(MODELS.find((model) => model.id === id)!)!;

it('tells a shot’s effects among its other moments, and who appears', () => {
  const applied = applyLayoutOps(createLayoutDoc(), [
    { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: -0.6, z: 0, label: 'June', color: '#8b4fd1' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'ray', assetId: 'person.man', x: 0.6, z: 0, label: 'Ray', color: '#2f6fd6' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'max', assetId: 'person.man', x: 2.5, z: -2, label: 'Max', color: '#3fa34d' },
    { op: 'set_presence', entityId: 'max', spans: [{ fromS: 5, fadeInS: 1 }] },
    { op: 'perform_fight', shotId: 'sh1', beats: [{ atS: 1.5, by: 'june', on: 'ray', move: 'cross', outcome: 'staggers' }, { atS: 3, by: 'ray', on: 'june', move: 'hook', outcome: 'blocked' }] },
    { op: 'set_effect', effectId: 'hit', kind: 'impact_flash', onBlow: { by: 'june' } },
    { op: 'set_effect', effectId: 'ring', kind: 'shockwave', onBlow: { by: 'june' } },
    { op: 'set_effect', sceneId: 'sc1', effectId: 'boom', kind: 'explosion', at: { x: 0, z: -9 }, startS: 4 },
    { op: 'set_effect', sceneId: 'sc1', effectId: 'wet', kind: 'rain' },
    { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 6, lookAt: { x: 0, y: 1.2, z: 0 }, focalLengthMm: 32 } },
  ]);
  if (!applied.ok) throw new Error(JSON.stringify(applied));
  // A model that is shown the clip is told what each colour in it stands for, once.
  const shown = buildLayoutHandoff(applied.doc, 'sh1', on('happywan')).parts;
  expect(shown.action).toBe(
    "0 to 8 s, Steady rain falls (white in the clip). 1.5 s, June lands a right cross on Ray's head; Ray staggers back. " +
      '1.5 to 2.3 s, A shockwave rings out over the ground where the blow of June lands (bright cyan in the clip). ' +
      '1.5 to 1.8 s, Orange light and sparks burst where the blow of June lands (bright orange in the clip). ' +
      "3 s, Ray throws a left hook at June's head; June blocks it. " +
      '4 to 6 s, An explosion bursts, throws burning pieces out and leaves smoke. 5 to 6 s, Max slowly fades into view.',
  );
  expect(shown.shot).toMatch(/Max is the green figure that comes in later/u);
  // One that is not is given the sizes, where there is room for them, and nobody in the first frame who is not there yet.
  const told = buildLayoutHandoff(applied.doc, 'sh1', { ...on('muse-video-2.0'), wordsFor: () => ({ fewest: 1, most: 400 }) }).parts;
  expect(told.action).toMatch(/An explosion bursts, 5 m wide,/u);
  expect(told.action).not.toMatch(/in the clip/u);
  expect(told.shot).toMatch(/^First frame: June [^.]*; Ray [^;.]*\. Last frame: .*Max/u);
});

it('has whatever is not there yet play no part in what the camera shows: not before the lens, and not round it', () => {
  const never = (entityId: string) => ({ op: 'set_presence', entityId, spans: [{ fromS: 50 }] });
  // Nobody has a label, so that whatever is largest is what the picture is of.
  const partsOf = (ops: unknown[], model: string) => {
    const applied = applyLayoutOps(createLayoutDoc(), [
      { op: 'add_entity', sceneId: 'sc1', entityId: 'june', assetId: 'person.woman', x: 0, z: 0, headingDeg: 180 },
      { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.2, z: 6, lookAt: { x: 0, y: 1.2, z: 0 }, focalLengthMm: 32 } },
      { op: 'add_camera_mark', shotId: 'sh1', mark: { time: 8, x: 0.4, y: 1.2, z: 6, lookAt: { x: 0.4, y: 1.2, z: 0 }, focalLengthMm: 32 } },
      ...ops,
    ]);
    if (!applied.ok) throw new Error(JSON.stringify(applied.errors));
    const { camera, shot } = buildLayoutHandoff(applied.doc, 'sh1', on(model)).parts;
    return { camera, shot };
  };
  const inTheWay: Record<string, object> = {
    'a bus whose side fills the picture and whose middle is out of it': { op: 'add_entity', sceneId: 'sc1', entityId: 'it', assetId: 'vehicle.bus', x: 5, z: 2, headingDeg: 90 },
    'a car round the camera': { op: 'add_entity', sceneId: 'sc1', entityId: 'it', assetId: 'vehicle.sedan', x: 0, z: 6, headingDeg: 0 },
  };
  for (const model of ['happywan', 'muse-video-2.0']) {
    const without = partsOf([], model);
    for (const [what, op] of Object.entries(inTheWay)) {
      expect(partsOf([op, never('it')], model), `${what}, ${model}`).toEqual(without);
      expect(partsOf([op], model), `${what}, ${model}`).not.toEqual(without);
    }
  }
});

/** ACTION of 8 s with Ana and Ben, who stand 1.5 m apart before the camera. */
function actionOf(ops: unknown[]): string {
  const applied = applyLayoutOps(createLayoutDoc(), [
    { op: 'update_shot', shotId: 'sh1', durationS: 8 },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'ana', assetId: 'person.woman', x: -0.75, z: 0, headingDeg: 180, label: 'ANA' },
    { op: 'add_entity', sceneId: 'sc1', entityId: 'ben', assetId: 'person.man', x: 0.75, z: 0, headingDeg: 180, label: 'BEN' },
    { op: 'set_camera', shotId: 'sh1', mark: { x: 0, y: 1.6, z: 7, lookAt: { x: 0, y: 1, z: 0 }, focalLengthMm: 28 } },
    ...ops,
  ]);
  if (!applied.ok) throw new Error(JSON.stringify(applied.errors));
  return buildLayoutHandoff(applied.doc, 'sh1', on('happywan')).parts.action!;
}
const there = (entityId: string, span: object) => ({ op: 'set_presence', entityId, spans: [span] });

it.each([
  ['with the end of the shot', { fromS: 0, toS: 8, fadeOutS: 4 }, '4 to 8 s, ANA fades away.'],
  ['past it', { fromS: 0, toS: 10, fadeOutS: 4 }, '6 to 8 s, ANA begins to fade away.'],
  ['from its start', { fromS: 0, fadeInS: 3 }, '0 to 3 s, ANA slowly fades into view.'],
  ['into it for longer than it lasts', { fromS: 0, fadeInS: 12 }, '0 to 8 s, ANA slowly fades into view.'],
  ['just before the end', { fromS: 0, toS: 7.9, fadeOutS: 4 }, '3.9 to 7.9 s, ANA fades away.'],
  ['never: a cut at the end', { fromS: 0, toS: 8 }, 'Nobody moves from their place.'],
])('tells who fades %s', (_, span, words) => {
  expect(actionOf([there('ana', span)])).toBe(words);
});

it('has nobody move on the spot before they are there or after they are gone, or walk up to somebody who is gone', () => {
  const dance = { op: 'apply_motion_preset', shotId: 'sh1', entityIds: ['ben'], presetId: 'jumping-jacks', startS: 0 };
  expect(actionOf([dance])).toMatch(/^0 to [\d.]+ s, BEN moves on the spot\./u);
  const [late, early] = [actionOf([dance, there('ben', { fromS: 5 })]), actionOf([dance, there('ben', { fromS: 0, toS: 2 })])];
  expect(late).toMatch(/^5 s, BEN appears\./u);
  expect(early).toMatch(/^0 to (?:1\.9|2) s, BEN moves on the spot\. 2 s, BEN is gone\.$/u);
  const walks = { op: 'set_marks', shotId: 'sh1', entityId: 'ben', marks: [{ time: 0, x: 3, z: 0, gait: 'walk' }, { time: 4, x: -0.2, z: 0, gait: 'walk' }] };
  expect(actionOf([walks])).toContain('up to ANA');
  expect(actionOf([walks, there('ana', { fromS: 0, toS: 2 })])).not.toContain('up to ANA');
  // Who appears where they set out from is nobody they go to.
  const leaves = { op: 'set_marks', shotId: 'sh1', entityId: 'ben', marks: [{ time: 0, x: -0.2, z: 0.3, gait: 'walk' }, { time: 6, x: -0.2, z: 1.7, gait: 'walk' }] };
  expect(actionOf([leaves, there('ana', { fromS: 4 })])).not.toContain('up to ANA');
});
