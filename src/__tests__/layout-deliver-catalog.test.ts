// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { VIDEO_MODELS } from '@/lib/client-generation-models';
import { buildGenerationModelCatalog, type GenerationModelDescriptor } from '@/lib/generation-model-catalog';
import { layoutClipModelFacts, layoutClipModelsFromCatalog } from '@/lib/layout-deliver-catalog';
import { LAYOUT_CLIP_MODEL_IDS } from '@/lib/layout-deliver-models';

import { layoutModelLine } from '../../ugc-mobile/lib/layout-reference/layout-reference';

// The catalog as the code builds it for the web: what `/api/model-catalog/v1` serves where the
// catalog's source is the code, and the shape production's published descriptors have.
const catalog: GenerationModelDescriptor[] = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 2 }).models;
const video = catalog.filter((model) => model.kind === 'video');
const one = (id: string): GenerationModelDescriptor => {
  const found = video.find((model) => model.id === id);
  if (!found) throw new Error(`${id} is not in the catalog`);
  return structuredClone(found);
};

describe('the models Deliver offers, read from the catalog', () => {
  it('offers each model the catalog gives a clip slot and the layout lines have words for', () => {
    const models = layoutClipModelsFromCatalog(catalog);
    const ids = models.map((model) => model.id);
    // The one documented to follow a layout comes first.
    expect(ids[0]).toBe('seedance-2-5');
    expect(models[0].documented).toBe(true);
    expect(ids).toContain('wan-2.7');
    // Nothing the layout lines have no words for, and no model twice.
    expect(ids.every((id) => LAYOUT_CLIP_MODEL_IDS.includes(id))).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
    // Kling's clips are named video elements, a slot of their own: not a plain reference clip.
    expect(ids).not.toContain('kling-3.0-video');
    // Image and motion models are not video models, whatever they take.
    expect(layoutClipModelsFromCatalog(catalog.filter((model) => model.kind !== 'video'))).toEqual([]);
  });

  it('offers Seedance 2.6 because the catalog gives it a clip slot, with the softer line', () => {
    const models = layoutClipModelsFromCatalog(catalog);
    const model = models.find((candidate) => candidate.id === 'seedance-2-6');
    expect(model).toBeDefined();
    expect(model!.documented).toBe(false);
    expect(layoutModelLine(model!, models[0].name)).toBe(
      `${model!.name} may follow a layout only loosely. Seedance 2.5 is the model documented to follow one.`,
    );

    // The catalog decides, not a list here: without its clip slot it is not offered.
    const slotless = one('seedance-2-6');
    slotless.inputs = { ...slotless.inputs, videoReferences: null };
    slotless.inputModes = (slotless.inputModes ?? []).map((mode) => ({ ...mode, slots: mode.slots.filter((slot) => slot.key !== 'videoReferences') }));
    expect(layoutClipModelsFromCatalog([one('seedance-2-5'), slotless]).map((candidate) => candidate.id)).toEqual(['seedance-2-5']);
    // And a model the catalog no longer lists is not offered, though the app's built-in table knows it.
    expect(VIDEO_MODELS['wan-2.7']).toBeDefined();
    expect(layoutClipModelsFromCatalog(video.filter((candidate) => candidate.id !== 'wan-2.7')).map((candidate) => candidate.id)).not.toContain('wan-2.7');
  });

  it("reads a model's run lengths, shapes and clip limits off its descriptor", () => {
    const published = one('wan-2.7');
    const facts = layoutClipModelFacts(published);
    expect(facts).toMatchObject({ id: 'wan-2.7', name: published.displayName });
    expect(facts.maxClips).toBeGreaterThan(0);
    expect(facts.runLengths.length).toBeGreaterThan(0);

    // A release that changes the lengths and the shapes changes what Deliver says, with no change here.
    const changed = one('wan-2.7');
    changed.displayName = 'Wan 2.7 (renamed)';
    changed.controls = changed.controls.map((control) => {
      if (control.key === 'duration') return { key: 'duration', label: control.label, type: 'integer', min: 3, max: 6, step: 1, defaultValue: 4 } as typeof control;
      if (control.key === 'aspectRatio' && control.type === 'choice') return { ...control, options: control.options.filter((option) => option.value === '9:16') };
      return control;
    });
    expect(layoutClipModelFacts(changed)).toMatchObject({ name: 'Wan 2.7 (renamed)', runLengths: [3, 4, 5, 6], aspects: ['9:16'] });
  });

  it('offers the lengths a run with a clip can have, which are fewer than the model has on some', () => {
    const lengthsOf = (id: string) => layoutClipModelsFromCatalog([one(id)])[0].runLengths;
    const upTo = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, index) => first + index);
    // Wan 2.7 makes 15 s from words, and 10 s at most once it is sent a clip.
    expect(one('wan-2.7').controls.find((control) => control.key === 'duration')).toMatchObject({ min: 2, max: 15 });
    expect(lengthsOf('wan-2.7')).toEqual(upTo(2, 10));
    // Wan 3.0 and its Prime tier make 30 s, and 15 with a clip.
    expect(lengthsOf('wan-3.0')).toEqual(upTo(2, 15));
    expect(lengthsOf('wan-3.0-prime')).toEqual(upTo(2, 15));
    // And a model whose runs with a clip are as long as its others keeps them all.
    expect(lengthsOf('seedance-2-5')).toEqual(upTo(4, 30));
  });

  it('leaves out a clip model the layout lines have no words for', () => {
    const unknown = one('seedance-2-5');
    unknown.id = 'a-clip-model-of-tomorrow';
    expect(layoutClipModelsFromCatalog([unknown])).toEqual([]);
  });
});
