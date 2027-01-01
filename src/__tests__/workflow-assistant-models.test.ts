import { describe, expect, it } from 'vitest';

import { buildGenerationModelCatalog, type GenerationModelKind } from '@/lib/generation-model-catalog';
import { offeredWorkflowModels, readNamedWorkflowModel } from '@/lib/workflow-assistant-models';

const { models } = buildGenerationModelCatalog({ platform: 'web', schemaVersion: 3 });

describe('the model a workflow request names', () => {
  it.each(models.map(({ kind, id, displayName }) => [displayName, kind, id] as const))('reads %s as itself', (displayName, kind, id) => {
    for (const words of [
      id, displayName, displayName.toUpperCase(), `Use ${displayName} for this, please.`, `"${id}"`,
      `Make it with ${displayName}.`, `Which one? ${displayName}!`, id.replace(/[.-]/g, '_'),
    ]) {
      expect(readNamedWorkflowModel(words, kind), words).toBe(id);
    }
  });

  it.each([
    ['Seedance 2 Mini', 'video', 'seedance-2-mini'],
    ['Seedance 2.0 Mini', 'video', 'seedance-2-mini'],
    ['seedance_2_mini', 'video', 'seedance-2-mini'],
    ['Seedance 2.0', 'video', 'seedance-2'],
    ['seedance2', 'video', 'seedance-2'],
    ['Seedance version 2.5', 'video', 'seedance-2-5'],
    ['Seedance 2, 5 second shots', 'video', 'seedance-2'],
    ['Seedance 2, fast cuts', 'video', 'seedance-2'],
    ['Seedance 2 (Mini)', 'video', 'seedance-2-mini'],
    ['Seedance 2 [Mini]', 'video', 'seedance-2-mini'],
    ['seedance-2-0-mini', 'video', 'seedance-2-mini'],
    ['kling_3_0_turbo', 'video', 'kling-3.0-turbo'],
    ['Kling 4.5', 'video', 'kling-4.5-preview'],
    ['Gemini Omni 1.2', 'video', 'gemini-omni-1.2-flash'],
    ['LTX 2.5', 'video', 'ltx-2.5-fast'],
    ['Kling 3.0', 'video', 'kling-3.0-video'],
    ['Kling 3.0 Turbo', 'video', 'kling-3.0-turbo'],
    ['kling 4.0 flash', 'video', 'kling-4.0-flash'],
    ['Grok video', 'video', 'grok-imagine-video'],
    ['Nano Banana 2.1', 'image', 'nano-banana-2.1'],
    ['nanobanana pro', 'image', 'nano-banana-pro'],
    ['GPT Image 2.6', 'image', 'gpt-image-2.6'],
    ['ChatGPT Image', 'image', 'gpt-image-2'],
    ['Chat GPT image 2.6', 'image', 'gpt-image-2.6'],
    ['gpt-image-2.5', 'image', 'gpt-image-2.5-sunburst'],
    ['Ideogram 4.6', 'image', 'ideogram-4.6-dev'],
    ['Seedream 5', 'image', 'seedream-5-pro'],
    ['Grok', 'image', 'grok-imagine-image'],
    ['Flux 2', 'image', 'flux-2-pro'],
    ['Flux 3 Klein', 'image', 'flux-3-klein'],
    ['Kling 3.0', 'motion', 'kling-3.0'],
  ] as const)('reads "%s" (%s) as %s', (words, kind, id) => {
    expect(readNamedWorkflowModel(words, kind)).toBe(id);
  });

  it.each([
    ['a version we do not run', 'Seedance 2.7', 'video'],
    ['a version we do not run, by the start of a longer number', 'Kling 3.05', 'video'],
    ['a retired model', 'Seedance 1.5 Pro', 'video'],
    ['a retired model\'s id', 'imagen-4-ultra', 'image'],
    ['a picture model asked for as a video one', 'Wan 2.7 Image for the stills', 'video'],
    ['a video model asked for as a picture one', 'Grok Imagine Video 1.5', 'image'],
    ['a word that holds a name', 'grokking the brief', 'image'],
    ['a make with no version', 'Something in the style of Ideogram', 'image'],
    ['no model', 'Build a city timelapse.', 'video'],
    ['nothing', '  ', 'video'],
    ['no text', 5, 'video'],
  ] as const)('reads nothing from %s', (_what, words, kind) => {
    expect(readNamedWorkflowModel(words, kind)).toBeNull();
  });

  it('takes the longest of several names', () => {
    expect(readNamedWorkflowModel('Not Seedance 2 this time: Seedance 2.6 Flash', 'video')).toBe('seedance-2-6-flash');
  });

  it('tells the assistant every model on offer by its id and name, and no retired one', () => {
    for (const kind of ['image', 'video', 'motion'] as const satisfies readonly GenerationModelKind[]) {
      expect(offeredWorkflowModels(kind).split(', ').sort()).toEqual(
        models.filter((model) => model.kind === kind).map(({ id, displayName }) => `${id} (${displayName})`).sort(),
      );
    }
  });
});
