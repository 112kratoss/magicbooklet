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
    "0 to 8 s, Steady rain falls (white in the clip). 1.5 s, June lands a right cross on Ray's head, and Ray staggers back. " +
      '1.5 to 2.3 s, A shockwave rings out over the ground where the blow of June lands (bright cyan in the clip). ' +
      '1.5 to 1.8 s, Orange light and sparks burst where the blow of June lands (bright orange in the clip). ' +
      "3 s, Ray throws a left hook at June's head, and June blocks it. " +
      '4 to 6 s, An explosion bursts, throws burning pieces out and leaves smoke. 5 to 6 s, Max slowly fades into view.',
  );
  expect(shown.shot).toMatch(/Max is the green figure that comes in later/u);
  // One that is not is given the sizes, and nobody in the first frame who is not there yet.
  const told = buildLayoutHandoff(applied.doc, 'sh1', on('muse-video-2.0')).parts;
  expect(told.action).toMatch(/An explosion bursts, 5 m wide,/u);
  expect(told.action).not.toMatch(/in the clip/u);
  expect(told.shot).not.toMatch(/Max/u);
});
