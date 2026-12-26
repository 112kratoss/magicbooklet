import { describe, expect, it } from 'vitest';

import { buildGenerationProviderRequest } from '@/lib/generation-model-adapters';
import { buildCodeGenerationModelOperations } from '@/lib/generation-model-runtime';

/**
 * Golden payload tests for the image models migrated to the declarative
 * kie-task-v1 adapter. Each expected body below is the exact request the
 * hand-coded ladder in startImageGeneration produced before migration —
 * quoted from that code, not from the adapter — so these tests are the proof
 * that the legacy branches can be deleted once the catalog release flips
 * production to kie-task-v1. If one of these fails, the adapter config has
 * changed the provider contract.
 */

const operations = new Map(
  buildCodeGenerationModelOperations()
    .filter((operation) => operation.kind === 'image')
    .map((operation) => [operation.modelId, operation]),
);

const PROMPT = 'A ceramic mug on a marble counter';
const REF_URL = 'https://cdn.example.com/signed/reference-1.png';
const REF_URL_2 = 'https://cdn.example.com/signed/reference-2.png';

function build(modelId: string, settings: Record<string, string | number | boolean>, referenceUrls: string[] = []) {
  const operation = operations.get(modelId);
  if (!operation) throw new Error(`no operation for ${modelId}`);
  expect(operation.adapterKey).toBe('kie-task-v1');
  return buildGenerationProviderRequest({
    operation,
    prompt: PROMPT,
    settings,
    inputs: referenceUrls.map((url) => ({ slot: 'imageReferences', kind: 'image' as const, url })),
  });
}

const BASE_SETTINGS = { aspectRatio: '1:1', resolution: '1K', outputFormat: 'jpg', googleSearch: false };

describe('kie-task-v1 image adapter parity with the legacy payload ladder', () => {
  it('imagen family sends prompt and aspect ratio only', () => {
    for (const modelId of ['imagen-4-fast', 'imagen-4', 'imagen-4-ultra']) {
      const request = build(modelId, BASE_SETTINGS);
      expect(request.body).toEqual({
        model: operations.get(modelId)!.providerModelMap.default,
        input: { prompt: PROMPT, aspect_ratio: '1:1' },
      });
    }
  });

  it('z-image adds the nsfw checker constant', () => {
    const request = build('z-image', BASE_SETTINGS);
    expect(request.body).toEqual({
      model: 'z-image',
      input: { prompt: PROMPT, aspect_ratio: '1:1', nsfw_checker: true },
    });
  });

  it('grok imagine 2.0 sends prompt and aspect ratio', () => {
    const request = build('grok-imagine-image-2', { ...BASE_SETTINGS, aspectRatio: '16:9' });
    expect(request.body).toEqual({
      model: 'grok-imagine-image-2-0/text-to-image',
      input: { prompt: PROMPT, aspect_ratio: '16:9' },
    });
  });

  it('nano banana 2 lite omits resolution and output format', () => {
    expect(build('nano-banana-2-lite', BASE_SETTINGS).body).toEqual({
      model: 'nano-banana-2-lite',
      input: { prompt: PROMPT, aspect_ratio: '1:1' },
    });
    expect(build('nano-banana-2-lite', BASE_SETTINGS, [REF_URL]).body.input).toMatchObject({
      image_urls: [REF_URL],
    });
  });

  it('nano banana 2 and pro keep the generic-branch field set, without google_search', () => {
    // Neither spec lists google_search since the 2026-10-20 re-check, and the ladder's
    // generic branch stopped sending it too, so a googleSearch setting reaches neither path.
    for (const modelId of ['nano-banana-2', 'nano-banana-pro']) {
      for (const googleSearch of [false, true]) {
        const text = build(modelId, { ...BASE_SETTINGS, resolution: '2K', googleSearch });
        expect(text.body).toEqual({
          model: modelId,
          input: {
            prompt: PROMPT,
            aspect_ratio: '1:1',
            resolution: '2K',
            output_format: 'jpg',
          },
        });
      }
      const withRefs = build(modelId, { ...BASE_SETTINGS, resolution: '2K' }, [REF_URL, REF_URL_2]);
      expect(withRefs.body.input).toMatchObject({ image_input: [REF_URL, REF_URL_2] });
    }
  });

  it('qwen models translate aspect to image_size, jpg to jpeg, and switch endpoints on references', () => {
    const text = build('qwen3', { ...BASE_SETTINGS, aspectRatio: '3:2' });
    expect(text.body).toEqual({
      model: 'qwen3/text-to-image',
      input: {
        prompt: PROMPT,
        resolution: '1K',
        image_size: '3:2',
        output_format: 'jpeg',
        prompt_extend: true,
        nsfw_checker: true,
      },
    });

    const reference = build('qwen3-pro', { ...BASE_SETTINGS, resolution: '2K' }, [REF_URL]);
    expect(reference.body).toEqual({
      model: 'qwen3/pro-image-to-image',
      input: {
        prompt: PROMPT,
        resolution: '2K',
        image_size: '1:1',
        output_format: 'jpeg',
        prompt_extend: true,
        nsfw_checker: true,
        image_urls: [REF_URL],
      },
    });
  });

  it('seedream 5 flash sends its resolution as size, jpg as jpeg, and switches endpoints on references', () => {
    // docs/model-api-references/seedream-5-flash.md, read 2026-10-08.
    expect(build('seedream-5-flash', { ...BASE_SETTINGS, aspectRatio: '16:9', resolution: '2K' }).body).toEqual({
      model: 'seedream/5-flash-text-to-image',
      input: { prompt: PROMPT, aspect_ratio: '16:9', size: '2K', output_format: 'jpeg', nsfw_checker: true },
    });
    expect(build('seedream-5-flash', { ...BASE_SETTINGS, outputFormat: 'png' }, [REF_URL, REF_URL_2]).body).toEqual({
      model: 'seedream/5-flash-image-to-image',
      input: { prompt: PROMPT, aspect_ratio: '1:1', size: '1K', output_format: 'png', nsfw_checker: true, image_urls: [REF_URL, REF_URL_2] },
    });
  });

  it('qwen image 2.1 names the ratio aspect_ratio, asks for the prompt rewrite, and switches endpoints on references', () => {
    // docs/model-api-references/qwen-image-2-1.md, read 2026-10-08.
    expect(build('qwen-image-2.1', { ...BASE_SETTINGS, aspectRatio: '9:21' }).body).toEqual({
      model: 'qwen2-1/text-to-image',
      input: { prompt: PROMPT, aspect_ratio: '9:21', resolution: '1K', output_format: 'jpeg', enhance_prompt: true, nsfw_checker: true },
    });
    expect(build('qwen-image-2.1', { ...BASE_SETTINGS, resolution: '2K' }, [REF_URL]).body).toEqual({
      model: 'qwen2-1/image-to-image',
      input: { prompt: PROMPT, aspect_ratio: '1:1', resolution: '2K', output_format: 'jpeg', enhance_prompt: true, nsfw_checker: true, image_urls: [REF_URL] },
    });
  });

  it('nano banana 2.1 sends nano banana 2\'s body under its own dashed id', () => {
    // docs/model-api-references/nano-banana-2-1.md, read 2026-11-05.
    expect(build('nano-banana-2.1', { ...BASE_SETTINGS, aspectRatio: '4:5', resolution: '4K', outputFormat: 'png' }).body).toEqual({
      model: 'nano-banana-2-1',
      input: { prompt: PROMPT, aspect_ratio: '4:5', resolution: '4K', output_format: 'png' },
    });
    expect(build('nano-banana-2.1', BASE_SETTINGS, [REF_URL, REF_URL_2]).body).toEqual({
      model: 'nano-banana-2-1',
      input: { prompt: PROMPT, aspect_ratio: '1:1', resolution: '1K', output_format: 'jpg', image_input: [REF_URL, REF_URL_2] },
    });
  });

  it("seedream 5.5 sends seedream 5 flash's body under the 5.5 ids, background unsent", () => {
    // docs/model-api-references/seedream-5-5.md, read 2026-11-14.
    expect(build('seedream-5.5', { ...BASE_SETTINGS, aspectRatio: '21:9', resolution: '2K' }).body).toEqual({
      model: 'seedream/5-5-text-to-image',
      input: { prompt: PROMPT, aspect_ratio: '21:9', size: '2K', output_format: 'jpeg', nsfw_checker: true },
    });
    expect(build('seedream-5.5', { ...BASE_SETTINGS, outputFormat: 'png' }, [REF_URL, REF_URL_2]).body).toEqual({
      model: 'seedream/5-5-image-to-image',
      input: { prompt: PROMPT, aspect_ratio: '1:1', size: '1K', output_format: 'png', nsfw_checker: true, image_urls: [REF_URL, REF_URL_2] },
    });
  });

  it('gpt image 2.6 sends the economy body with no resolution field, which its schema refuses', () => {
    // docs/model-api-references/gpt-image-2-6.md, read 2026-11-14: additionalProperties false.
    expect(build('gpt-image-2.6', { ...BASE_SETTINGS, aspectRatio: '4:3' }).body).toEqual({
      model: 'gpt-image-2-6/economy-text-to-image',
      input: { prompt: PROMPT, aspect_ratio: '4:3' },
    });
    expect(build('gpt-image-2.6', { ...BASE_SETTINGS, aspectRatio: 'auto' }, [REF_URL, REF_URL_2]).body).toEqual({
      model: 'gpt-image-2-6/economy-image-to-image',
      input: { prompt: PROMPT, aspect_ratio: 'auto', input_urls: [REF_URL, REF_URL_2] },
    });
  });

  it("muse image 2.0 sends Kie's name for a JPEG, a resolution, and its pictures only when it has some", () => {
    // docs/model-api-references/muse-image-2-0.md, read 2026-12-26.
    expect(build('muse-image-2.0', { ...BASE_SETTINGS, aspectRatio: 'auto' }).body).toEqual({
      model: 'muse/image-2-0',
      input: { prompt: PROMPT, aspect_ratio: 'auto', resolution: '1K', output_format: 'jpeg' },
    });
    expect(build('muse-image-2.0', { ...BASE_SETTINGS, resolution: '2K', outputFormat: 'png' }, [REF_URL, REF_URL_2]).body).toEqual({
      model: 'muse/image-2-0',
      input: { prompt: PROMPT, aspect_ratio: '1:1', resolution: '2K', output_format: 'png', images: [REF_URL, REF_URL_2] },
    });
  });

  it('minimax h3 image asks for jpeg, says the prompt rewrite, and edits with references', () => {
    // docs/model-api-references/minimax-h3-image.md, read 2026-11-14.
    expect(build('minimax-h3-image', { ...BASE_SETTINGS, aspectRatio: 'auto', resolution: '4K' }).body).toEqual({
      model: 'minimax-h3/text-to-image',
      input: { prompt: PROMPT, aspect_ratio: 'auto', resolution: '4K', output_format: 'jpeg', expand_prompt: true },
    });
    expect(build('minimax-h3-image', { ...BASE_SETTINGS, outputFormat: 'png' }, [REF_URL, REF_URL_2]).body).toEqual({
      model: 'minimax-h3/image-edit',
      input: { prompt: PROMPT, aspect_ratio: '1:1', resolution: '1K', output_format: 'png', expand_prompt: true, image_urls: [REF_URL, REF_URL_2] },
    });
  });

  it('flux 3 klein asks for jpeg, says the prompt rewrite and checker, and edits with references', () => {
    // docs/model-api-references/flux-3-klein.md, read 2026-11-05.
    expect(build('flux-3-klein', { ...BASE_SETTINGS, aspectRatio: '9:21', resolution: '4K' }).body).toEqual({
      model: 'flux-3/klein-text-to-image',
      input: { prompt: PROMPT, aspect_ratio: '9:21', resolution: '4K', output_format: 'jpeg', enhance_prompt: true, nsfw_checker: true },
    });
    expect(build('flux-3-klein', { ...BASE_SETTINGS, resolution: '2K' }, [REF_URL, REF_URL_2]).body).toEqual({
      model: 'flux-3/klein-edit-image',
      input: {
        prompt: PROMPT,
        aspect_ratio: '1:1',
        resolution: '2K',
        output_format: 'jpeg',
        enhance_prompt: true,
        nsfw_checker: true,
        image_urls: [REF_URL, REF_URL_2],
      },
    });
  });

  it('flux 2 pro keeps nsfw checker and switches provider id on references', () => {
    expect(build('flux-2-pro', BASE_SETTINGS).body).toEqual({
      model: 'flux-2/pro-text-to-image',
      input: { prompt: PROMPT, aspect_ratio: '1:1', resolution: '1K', nsfw_checker: true },
    });
    expect(build('flux-2-pro', BASE_SETTINGS, [REF_URL]).body).toEqual({
      model: 'flux-2/pro-image-to-image',
      input: {
        prompt: PROMPT,
        aspect_ratio: '1:1',
        resolution: '1K',
        nsfw_checker: true,
        input_urls: [REF_URL],
      },
    });
  });

  it('gpt image 2 switches provider id on references', () => {
    expect(build('gpt-image-2', BASE_SETTINGS).body).toEqual({
      model: 'gpt-image-2-text-to-image',
      input: { prompt: PROMPT, aspect_ratio: '1:1', resolution: '1K' },
    });
    expect(build('gpt-image-2', BASE_SETTINGS, [REF_URL]).body).toEqual({
      model: 'gpt-image-2-image-to-image',
      input: { prompt: PROMPT, aspect_ratio: '1:1', resolution: '1K', input_urls: [REF_URL] },
    });
  });

  it("gpt image 2.5 sends GPT Image 2's payload under each tier's provider id", () => {
    // Both tiers share the ladder branch with gpt-image-2, so the golden body is the same
    // shape; only the model id carries the tier. `background` is deliberately not sent.
    for (const tier of ['flare', 'sunburst']) {
      expect(build(`gpt-image-2.5-${tier}`, { ...BASE_SETTINGS, aspectRatio: '16:9', resolution: '4K' }).body).toEqual({
        model: `gpt-image-2-5-${tier}-text-to-image`,
        input: { prompt: PROMPT, aspect_ratio: '16:9', resolution: '4K' },
      });
      expect(build(`gpt-image-2.5-${tier}`, BASE_SETTINGS, [REF_URL, REF_URL_2]).body).toEqual({
        model: `gpt-image-2-5-${tier}-image-to-image`,
        input: { prompt: PROMPT, aspect_ratio: '1:1', resolution: '1K', input_urls: [REF_URL, REF_URL_2] },
      });
    }
  });

  it('models with conditional payload logic stay on the legacy adapter', () => {
    // These cannot be expressed with the current transform set; the ladder in
    // generation-services remains their payload builder. Revisit if the adapter
    // grows value-map transforms.
    for (const modelId of [
      'grok-imagine-image',
      'seedream-5-pro',
      'seedream-5-lite',
      'wan-2.7-image',
      'wan-2.7-image-pro',
      'ideogram-v3',
      'ideogram-character',
    ]) {
      expect(operations.get(modelId)?.adapterKey, modelId).toBe('image-v1');
    }
  });
});
