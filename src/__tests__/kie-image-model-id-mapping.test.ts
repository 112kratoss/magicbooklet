import { describe, expect, it } from 'vitest';

import { getKieImageModelId } from '@/lib/generation-services';
import {
  buildCodeGenerationModelOperations,
  resolveProviderModelId,
} from '@/lib/generation-model-runtime';
import { IMAGE_MODELS, type ImageModelId } from '@/lib/models';

/**
 * Provider model ids verified 2026-07-25 against Kie's published OpenAPI specs
 * under https://docs.kie.ai/market/. Each value below is quoted from the `model`
 * parameter's enum in the corresponding spec, so this table is evidence rather
 * than restatement of the implementation.
 */
const VERIFIED_PROVIDER_IDS: Partial<Record<ImageModelId, { text: string; reference: string }>> = {
  'flux-2-pro': { text: 'flux-2/pro-text-to-image', reference: 'flux-2/pro-image-to-image' },
  'gpt-image-2': { text: 'gpt-image-2-text-to-image', reference: 'gpt-image-2-image-to-image' },
  'grok-imagine-image': { text: 'grok-imagine/text-to-image', reference: 'grok-imagine/image-to-image' },
  'ideogram-v3': { text: 'ideogram/v3-text-to-image', reference: 'ideogram/v3-remix' },
  'imagen-4': { text: 'google/imagen4', reference: 'google/imagen4' },
  'imagen-4-fast': { text: 'google/imagen4-fast', reference: 'google/imagen4-fast' },
  'imagen-4-ultra': { text: 'google/imagen4-ultra', reference: 'google/imagen4-ultra' },
  'nano-banana-2': { text: 'nano-banana-2', reference: 'nano-banana-2' },
  'nano-banana-2-lite': { text: 'nano-banana-2-lite', reference: 'nano-banana-2-lite' },
  'nano-banana-pro': { text: 'nano-banana-pro', reference: 'nano-banana-pro' },
  'seedream-5-pro': { text: 'seedream/5-pro-text-to-image', reference: 'seedream/5-pro-image-to-image' },
  'seedream-5-lite': { text: 'seedream/5-lite-text-to-image', reference: 'seedream/5-lite-image-to-image' },
  'wan-2.7-image': { text: 'wan/2-7-image', reference: 'wan/2-7-image' },
  'wan-2.7-image-pro': { text: 'wan/2-7-image-pro', reference: 'wan/2-7-image-pro' },
  // Verified 2026-08-15. Grok Imagine 2.0 publishes an `image-edit` endpoint, but its
  // required input is a prior Kie `task_id` rather than an image URL, so no reference
  // variant is reachable from our flow and both columns resolve to text-to-image.
  'grok-imagine-image-2': {
    text: 'grok-imagine-image-2-0/text-to-image',
    reference: 'grok-imagine-image-2-0/text-to-image',
  },
  'qwen3': { text: 'qwen3/text-to-image', reference: 'qwen3/image-to-image' },
  // Documented under market/qwen3-pro/*, but the model enum nests Pro inside the
  // qwen3 vendor namespace — the docs path is not the id.
  'qwen3-pro': { text: 'qwen3/pro-text-to-image', reference: 'qwen3/pro-image-to-image' },
  // `reference_image_urls` is required by the spec, so there is no text-only mode;
  // both columns are the same endpoint and validation enforces the reference.
  'ideogram-character': { text: 'ideogram/character', reference: 'ideogram/character' },
  // Verified 2026-09-11 against docs.kie.ai/market/gpt/gpt-image-2-5-{flare,sunburst}-*.md.
  // The tier is part of the id and the version is dashed, unlike the dotted app ids.
  'gpt-image-2.5-flare': {
    text: 'gpt-image-2-5-flare-text-to-image',
    reference: 'gpt-image-2-5-flare-image-to-image',
  },
  'gpt-image-2.5-sunburst': {
    text: 'gpt-image-2-5-sunburst-text-to-image',
    reference: 'gpt-image-2-5-sunburst-image-to-image',
  },
  // Verified 2026-10-08 against docs.kie.ai/market/seedream/5-flash-{text,image}-to-image.md
  // (docs/model-api-references/seedream-5-flash.md).
  'seedream-5-flash': {
    text: 'seedream/5-flash-text-to-image',
    reference: 'seedream/5-flash-image-to-image',
  },
  // Verified 2026-10-08 against docs.kie.ai/market/qwen2-1/{text,image}-to-image.md: the
  // vendor segment is dashed `qwen2-1` (docs/model-api-references/qwen-image-2-1.md).
  'qwen-image-2.1': {
    text: 'qwen2-1/text-to-image',
    reference: 'qwen2-1/image-to-image',
  },
  // Verified 2026-11-05 against docs.kie.ai/market/google/nanobanana-2-1.md (one id for text and
  // references, dashed) and a zero-cost probe (docs/model-api-references/nano-banana-2-1.md).
  'nano-banana-2.1': { text: 'nano-banana-2-1', reference: 'nano-banana-2-1' },
  // Verified 2026-11-05 against docs.kie.ai/market/flux3/klein-{text-to-image,edit-image}.md:
  // `flux-3/` though the docs path says `flux3/` (docs/model-api-references/flux-3-klein.md).
  'flux-3-klein': {
    text: 'flux-3/klein-text-to-image',
    reference: 'flux-3/klein-edit-image',
  },
  // Verified 2026-11-14 against docs.kie.ai/market/seedream/5-5-{text,image}-to-image.md and a
  // zero-cost probe (docs/model-api-references/seedream-5-5.md).
  'seedream-5.5': {
    text: 'seedream/5-5-text-to-image',
    reference: 'seedream/5-5-image-to-image',
  },
  // Verified 2026-11-14 against docs.kie.ai/market/gpt/gpt-image-2-6-economy-*.md and a zero-cost
  // probe: the Economy tier after a slash, the only 2.6 tier priced per picture
  // (docs/model-api-references/gpt-image-2-6.md).
  'gpt-image-2.6': {
    text: 'gpt-image-2-6/economy-text-to-image',
    reference: 'gpt-image-2-6/economy-image-to-image',
  },
  // Verified 2026-11-14 against docs.kie.ai/market/minimax-h3/{text-to-image,image-edit}.md and a
  // zero-cost probe (docs/model-api-references/minimax-h3-image.md).
  'minimax-h3-image': {
    text: 'minimax-h3/text-to-image',
    reference: 'minimax-h3/image-edit',
  },
  // Verified 2026-12-12 against docs.kie.ai/market/google/nano-banana-3.md and
  // .../kling-4-0/image.md, with zero-cost probes (docs/model-api-references/nano-banana-3.md,
  // kling-4-0-image.md): one id each for text and references.
  'nano-banana-3': {
    text: 'nano-banana-3',
    reference: 'nano-banana-3',
  },
  'kling-4.0-image': {
    text: 'kling-4-0/image',
    reference: 'kling-4-0/image',
  },
  // Verified 2026-12-19 against docs.kie.ai/market/ideogram/v4-6-dev-*.md, each `model` enum, with
  // zero-cost probes (docs/model-api-references/ideogram-4-6-dev.md): any picture makes an edit.
  'ideogram-4.6-dev': {
    text: 'ideogram/v4-6-dev-text-to-image',
    reference: 'ideogram/v4-6-dev-edit',
  },
  // Verified 2026-12-26 against docs.kie.ai/market/muse/image-2-0.md's `model` enum, with a zero-cost
  // probe (docs/model-api-references/muse-image-2-0.md): one id for text and pictures.
  'muse-image-2.0': {
    text: 'muse/image-2-0',
    reference: 'muse/image-2-0',
  },
  // UNVERIFIED. No published spec was found for z-image under any probed path
  // on docs.kie.ai, so this records current behaviour rather than a confirmed
  // provider id. It is listed so the completeness check below still forces a
  // decision when a new image model is registered; confirm it against the
  // provider before treating it as evidence.
  'z-image': { text: 'z-image', reference: 'z-image' },
};

describe('kie image model id mapping', () => {
  it.each(Object.entries(VERIFIED_PROVIDER_IDS))(
    'maps %s to its provider id for text and reference generations',
    (modelId, expected) => {
      expect(getKieImageModelId(modelId as ImageModelId, 0)).toBe(expected.text);
      expect(getKieImageModelId(modelId as ImageModelId, 2)).toBe(expected.reference);
    },
  );

  it('sends the slashed Wan ids, which is what the provider actually accepts', () => {
    // Regression guard. These two fell through to `return model` and were sent
    // as the dotted app id, which Kie's spec does not list as an allowed enum
    // value for the model parameter.
    expect(getKieImageModelId('wan-2.7-image', 0)).not.toBe('wan-2.7-image');
    expect(getKieImageModelId('wan-2.7-image-pro', 0)).not.toBe('wan-2.7-image-pro');
  });

  it('never emits a dotted major.minor version in a provider id', () => {
    // Every Kie id verified so far spells versions with dashes inside the path
    // segment (`wan/2-7-image`, `kling/v3-turbo-...`). A dot survives only when
    // the provider id genuinely contains one, which no image model does.
    for (const modelId of Object.keys(IMAGE_MODELS) as ImageModelId[]) {
      expect(getKieImageModelId(modelId, 0)).not.toMatch(/\d\.\d/);
    }
  });

  it('covers every registered image model, so a new one cannot be added unmapped', () => {
    const registered = Object.keys(IMAGE_MODELS).sort();
    const covered = Object.keys(VERIFIED_PROVIDER_IDS).sort();
    expect(covered).toEqual(registered);
  });
});

/**
 * The suite above pins `getKieImageModelId`, which is only ever consulted as the
 * *fallback* in `resolveProviderModelId(config, variant, fallback)` — i.e. when no
 * catalog entry exists. With `GENERATION_MODEL_CATALOG_SOURCE=code` (the default
 * off production) an entry always exists, so the request is built from
 * IMAGE_PROVIDER_MODELS and the fallback is dead code.
 *
 * That gap is exactly how the Wan ids stayed broken after the 2026-07-25 fix:
 * the fallback and the database catalog were both corrected and asserted, while
 * the table the code path actually reads kept sending the dotted app id and Kie
 * answered 422 "The model name you specified is not supported".
 */
describe('code-catalog provider model map', () => {
  const imageOperations = new Map(
    buildCodeGenerationModelOperations()
      .filter((operation) => operation.kind === 'image')
      .map((operation) => [operation.modelId, operation]),
  );

  // A deliberately invalid fallback: if resolution ever silently drops through to
  // it, the assertion fails loudly instead of passing on the fallback's correct
  // value — which is the precise failure mode this suite exists to catch.
  const POISONED_FALLBACK = 'fallback-must-not-be-used';

  it.each(Object.entries(VERIFIED_PROVIDER_IDS))(
    'resolves %s from the catalog entry the request is actually built from',
    (modelId, expected) => {
      const config = imageOperations.get(modelId);
      expect(config).toBeDefined();
      expect(resolveProviderModelId(config, 'text', POISONED_FALLBACK)).toBe(expected.text);
      expect(resolveProviderModelId(config, 'reference', POISONED_FALLBACK)).toBe(expected.reference);
    },
  );

  it('never emits a dotted major.minor version on the code-catalog path either', () => {
    for (const modelId of Object.keys(IMAGE_MODELS) as ImageModelId[]) {
      const config = imageOperations.get(modelId);
      expect(resolveProviderModelId(config, 'text', POISONED_FALLBACK)).not.toMatch(/\d\.\d/);
    }
  });
});
