import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  applyModelDefaults,
  buildGenerationPayload,
  buildPromptEnhancementRequest,
  buildShotPromptEnhancementRequest,
  createDefaultCreationDraft,
  createMediaDraftFromUpload,
  dismissRemixSlotsNotice,
  extractPromptHandles,
  fillRemixInputSlot,
  getCreationReadiness,
  getCreationSectionOrder,
  getCreationSectionSummary,
  getMotionDuration,
  getVideoElementSupport,
  getVisibleGenerationCheckMessages,
  hydrateCreationDraftFromRemixSource,
  motionClipLengthReading,
  nameUnnamedReferences,
  placedRemixInputSlots,
  promptMentionErrors,
  promptNamesKeptReference,
  remixDraftSlotsNotice,
  renameMediaDraft,
  replaceMediaDraftMedia,
  replaceShotPrompt,
  unfilledRemixInputSlots,
  validateCreationDraft,
  videoDraftHandles,
  videoDraftReferenceMode,
  videoSubjects,
  VIDEO_MODELS,
  withClipHandles,
  withCreatorMediaHandle,
  withRemixSidesNamed,
  withTrackHandles,
  type MediaDraft,
  type VideoCreationDraft,
} from '../lib/media-creation-view-model';
import type { RemixInputSlot, RemixInputSlotRole } from '../lib/remix-input-slots/remix-input-slots';
import type { RemixSourceBundle } from '../lib/types';

const repoRoot = process.cwd();

function imageReference(overrides: Partial<MediaDraft> = {}): MediaDraft {
  return createMediaDraftFromUpload(
    {
      signedUrl: overrides.url ?? 'https://cdn.example.com/ref.png',
      storagePath: overrides.storagePath ?? 'uploads/user/ref.png',
      mimeType: 'image/png',
      fileName: overrides.fileName ?? 'ref.png',
      kind: 'image',
    },
    {
      displayName: overrides.displayName ?? 'Hero Product',
      sourceGenerationId: overrides.sourceGenerationId,
    }
  );
}

function videoReference(overrides: Partial<MediaDraft> = {}): MediaDraft {
  return createMediaDraftFromUpload(
    {
      signedUrl: overrides.url ?? 'https://cdn.example.com/reference.mp4',
      storagePath: overrides.storagePath ?? 'uploads/user/reference.mp4',
      mimeType: 'video/mp4',
      fileName: overrides.fileName ?? 'reference.mp4',
      kind: 'video',
      durationSeconds: overrides.durationSeconds ?? 7.4,
    },
    {
      displayName: overrides.displayName ?? 'Reference Motion',
    }
  );
}

function audioReference(overrides: Partial<MediaDraft> = {}): MediaDraft {
  return createMediaDraftFromUpload(
    {
      signedUrl: overrides.url ?? 'https://cdn.example.com/voice.mp3',
      storagePath: overrides.storagePath ?? 'uploads/user/voice.mp3',
      mimeType: 'audio/mpeg',
      fileName: overrides.fileName ?? 'voice.mp3',
      kind: 'audio',
    },
    {
      displayName: overrides.displayName ?? 'Voice Reference',
    }
  );
}

type RemixSourceBundleOverrides = Omit<Partial<RemixSourceBundle>, 'generation' | 'inputs' | 'workflowSettings'> & {
  generation?: Partial<RemixSourceBundle['generation']>;
  inputs?: Partial<RemixSourceBundle['inputs']>;
  workflowSettings?: Record<string, unknown>;
};

function remixSourceBundle(overrides: RemixSourceBundleOverrides = {}): RemixSourceBundle {
  const base: RemixSourceBundle = {
    generation: {
      id: 'gen-source',
      title: 'Original source',
      prompt: 'Create a premium tabletop product scene.',
      category: 'image',
      model: 'nano-banana-2',
    },
    result: null,
    inputs: {},
    workflowSettings: {},
    restoreIssues: [],
  };

  return {
    ...base,
    ...overrides,
    generation: {
      ...base.generation,
      ...overrides.generation,
    },
    inputs: {
      ...base.inputs,
      ...overrides.inputs,
    },
    workflowSettings: {
      ...base.workflowSettings,
      ...overrides.workflowSettings,
    },
    restoreIssues: overrides.restoreIssues ?? base.restoreIssues,
  };
}

describe('media creation view model', () => {
  it('offers the current Seedance 2 resolution tiers in the mobile fallback catalog', () => {
    expect(VIDEO_MODELS['seedance-2'].resolutions).toEqual(['480p', '720p', '1080p', '4k']);
  });

  it('keeps authoritative generation pricing out of the mobile view model', () => {
    const source = readFileSync(join(repoRoot, 'lib/media-creation-view-model.ts'), 'utf8');

    expect(source).not.toMatch(/\bpricing\s*:/);
    expect(source).not.toMatch(/\bprovider\s*:/);
    expect(source).not.toContain('qualityPricing');
    expect(source).not.toContain('getCreditEstimate');
  });

  it('does not locally calculate credit costs without a server quote', () => {
    const draft = {
      ...createDefaultCreationDraft('image'),
      prompt: 'Create a cinematic product photo on a marble counter.',
    };

    const validation = validateCreationDraft(draft, { credits: 0 });

    expect(validation.cost).toBe(0);
    expect(validation.canGenerate).toBe(false);
    expect(validation.errors.some((error) => error.startsWith('Insufficient credits.'))).toBe(false);
  });

  it('renames media references and refreshes image handles', () => {
    expect(renameMediaDraft(imageReference(), 'Logo Sheet')).toMatchObject({
      displayName: 'Logo Sheet',
      handle: '@logo_sheet',
    });
    expect(renameMediaDraft(videoReference(), 'Dance Loop')).toMatchObject({
      displayName: 'Dance Loop',
      handle: undefined,
    });
  });

  // Rename runs at every keystroke, and a name is most often emptied on the way to a new one: a handle that
  // went with it took the words' mentions along, and the new name brought neither back (2026-12-28 review).
  it('keeps a reference’s handle while its name is empty, until a new name makes another', () => {
    const waiting: MediaDraft = { ...videoReference(), handle: '@reference_motion', handleStandIn: true };
    for (const media of [imageReference(), waiting, { ...audioReference(), handle: '@voice' }]) {
      const emptied = renameMediaDraft(media, '  ', true);
      expect(emptied).toEqual({ ...media, displayName: '' });
      expect(renameMediaDraft(emptied, 'Dance Loop')).toMatchObject({ displayName: 'Dance Loop', handle: '@dance_loop' });
    }
    expect(renameMediaDraft(waiting, 'Dance Loop')).not.toHaveProperty('handleStandIn');
    // One that never had a handle takes one where its slot names its kind.
    const unnamed = renameMediaDraft(videoReference(), '');
    expect(unnamed.handle).toBeUndefined();
    expect(renameMediaDraft(unnamed, 'Dance Loop').handle).toBeUndefined();
    expect(renameMediaDraft(unnamed, 'Dance Loop', true).handle).toBe('@dance_loop');
  });

  it('replaces a reference media in place while keeping its identity', () => {
    const original = imageReference({ sourceGenerationId: 'gen-1' });

    const replaced = replaceMediaDraftMedia(original, {
      signedUrl: 'https://cdn.example.com/swapped.jpg',
      storagePath: 'uploads/user/swapped.jpg',
      mimeType: 'image/jpeg',
      fileName: 'swapped.jpg',
      kind: 'image',
      sizeBytes: 2048,
    });

    // Identity survives: id, name, and the @handle prompt mentions point at.
    expect(replaced.id).toBe(original.id);
    expect(replaced.displayName).toBe(original.displayName);
    expect(replaced.handle).toBe(original.handle);
    // The media itself is swapped, and the generation provenance is cleared —
    // the new file is a fresh upload, not a copy of a generation.
    expect(replaced).toMatchObject({
      url: 'https://cdn.example.com/swapped.jpg',
      storagePath: 'uploads/user/swapped.jpg',
      mimeType: 'image/jpeg',
      fileName: 'swapped.jpg',
      sizeBytes: 2048,
      sourceGenerationId: null,
    });
  });

  it('orders required creation work by tool shape', () => {
    expect(getCreationSectionOrder(createDefaultCreationDraft('image'))).toEqual([
      'prompt',
      'references',
      'essentials',
      'advanced',
      'generate',
    ]);
    expect(getCreationSectionOrder(createDefaultCreationDraft('video'))).toEqual([
      'prompt',
      'references',
      'essentials',
      'advanced',
      'generate',
    ]);
    expect(getCreationSectionOrder(createDefaultCreationDraft('motion'))).toEqual([
      'essentials',
      'references',
      'prompt',
      'advanced',
      'generate',
    ]);
  });

  it('keeps generation checks for details not already covered by readiness rows', () => {
    const motionDraft = createDefaultCreationDraft('motion');
    const validation = validateCreationDraft(motionDraft, { credits: 6 });

    expect(getVisibleGenerationCheckMessages(validation, null)).toEqual({
      message: null,
      errors: [],
      warnings: [],
    });

    const invalidVideoDraft = {
      ...createDefaultCreationDraft('video'),
      prompt: 'Animate the attached references.',
      references: [imageReference(), imageReference({ displayName: 'Second Product' })],
      startFrame: imageReference({ displayName: 'Start Frame' }),
      referenceMode: 'elements' as const,
    };
    expect(getVisibleGenerationCheckMessages(validateCreationDraft(invalidVideoDraft), null).errors).not.toContain(
      'Image references cannot be combined with start or end frames in the same run.'
    );
    expect(buildGenerationPayload(invalidVideoDraft)).toMatchObject({ startImageUrl: null, endImageUrl: null });
  });

  it('summarizes image creation readiness and progressive sections', () => {
    const draft = {
      ...createDefaultCreationDraft('image'),
      prompt: 'Create a cinematic product photo on a marble counter.',
      references: [imageReference()],
    };
    const validation = validateCreationDraft(draft, { credits: 999 });

    expect(getCreationSectionSummary(draft)).toEqual({
      essentials: 'Nano Banana 2.0 · 4:5 · 1K',
      references: '1 reference image',
      advanced: 'JPG · Search off',
    });
    expect(getCreationReadiness(draft, validation)).toEqual([
      expect.objectContaining({
        id: 'prompt',
        label: 'Prompt ready',
        state: 'ready',
      }),
      expect.objectContaining({
        id: 'media',
        label: 'References optional',
        body: '1 reference image attached.',
        state: 'ready',
      }),
      expect.objectContaining({
        id: 'settings',
        label: 'Settings ready',
        body: 'Nano Banana 2.0 · 4:5 · 1K',
        state: 'ready',
      }),
      expect.objectContaining({
        id: 'cost',
        label: 'Model settings unavailable',
        state: 'warning',
      }),
    ]);
  });

  it('summarizes video frames/elements and motion required media readiness', () => {
    const videoDraft = {
      ...createDefaultCreationDraft('video'),
      prompt: 'Slow push-in on @hero_product with warm creator lighting.',
      model: 'seedance-2-fast' as const,
      references: [imageReference()],
      referenceMode: 'elements' as const,
      duration: 12,
      resolution: '720p',
    };
    expect(getCreationSectionSummary(videoDraft)).toEqual({
      essentials: 'Seedance 2 Fast · 9:16 · 12s',
      references: 'Reusable refs · 1 image reference',
      advanced: '720p · sound off',
    });

    const motionDraft = createDefaultCreationDraft('motion');
    const validation = validateCreationDraft(motionDraft, { credits: 999 });
    expect(getCreationSectionSummary(motionDraft)).toEqual({
      essentials: 'Kling 3.0 · 720p · 10s',
      references: 'Character missing · motion missing',
      advanced: 'Video orientation',
    });
    expect(getCreationReadiness(motionDraft, validation)).toEqual([
      expect.objectContaining({
        id: 'prompt',
        label: 'Prompt optional',
        state: 'neutral',
      }),
      expect.objectContaining({
        id: 'media',
        label: 'Motion media needed',
        body: 'Add a character image and reference motion video.',
        state: 'warning',
      }),
      expect.objectContaining({
        id: 'settings',
        label: 'Settings ready',
        body: 'Kling 3.0 · 720p · 10s',
        state: 'ready',
      }),
      expect.objectContaining({
        id: 'cost',
        label: 'Model settings unavailable',
        state: 'warning',
      }),
    ]);
  });

  it('hydrates image remix source prompt, compatible settings, and element references', () => {
    const source = remixSourceBundle({
      workflowSettings: {
        model: 'nano-banana-2',
        aspectRatio: '9:16',
        resolution: '4K',
        qualityMode: 'quality',
        outputFormat: 'png',
        googleSearch: true,
      },
      inputs: {
        image: {
          elements: [
            {
              id: 'element-1',
              displayName: 'Hero Product',
              handle: '@hero_product',
              url: 'https://cdn.example.com/hero.png',
              storagePath: 'inputs/hero.png',
              sourceGenerationId: 'gen-source',
            },
            {
              id: 'element-2',
              displayName: 'Logo Sheet',
              handle: '@logo_sheet',
              url: 'https://cdn.example.com/logo.png',
              storagePath: 'inputs/logo.png',
              sourceGenerationId: 'gen-source',
            },
          ],
        },
      },
    });

    const { draft, warning } = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('image'), source);

    expect(warning).toBeNull();
    expect(draft).toMatchObject({
      prompt: 'Create a premium tabletop product scene.',
      sourceGenerationId: 'gen-source',
      model: 'nano-banana-2',
      aspectRatio: '9:16',
      resolution: '4K',
      qualityMode: 'quality',
      outputFormat: 'png',
      googleSearch: true,
    });
    expect(draft.references).toHaveLength(2);
    expect(draft.references[0]).toMatchObject({
      id: 'element-1',
      displayName: 'Hero Product',
      handle: '@hero_product',
      url: 'https://cdn.example.com/hero.png',
      storagePath: 'inputs/hero.png',
      sourceGenerationId: 'gen-source',
    });
  });

  it('hydrates video remix source start and end frames in frame mode', () => {
    const source = remixSourceBundle({
      generation: {
        category: 'video',
        model: 'seedance-2-fast',
      },
      workflowSettings: {
        model: 'seedance-2-fast',
        aspectRatio: '16:9',
        duration: 12,
        resolution: '720p',
        sound: true,
      },
      inputs: {
        video: {
          referenceMode: 'frames',
          startFrame: {
            kind: 'image',
            label: 'Start Frame',
            url: 'https://cdn.example.com/start.jpg',
            storagePath: 'inputs/start.jpg',
            sourceGenerationId: 'gen-source',
          },
          endFrame: {
            kind: 'image',
            label: 'End Frame',
            url: 'https://cdn.example.com/end.jpg',
            storagePath: 'inputs/end.jpg',
            sourceGenerationId: 'gen-source',
          },
          elements: [],
          referenceVideos: [],
          referenceAudios: [],
        },
      },
    });

    const { draft, warning } = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('video'), source);

    expect(warning).toBeNull();
    expect(draft).toMatchObject({
      model: 'seedance-2-fast',
      prompt: 'Create a premium tabletop product scene.',
      referenceMode: 'frames',
      aspectRatio: '16:9',
      duration: 12,
      resolution: '720p',
      sound: true,
      sourceGenerationId: 'gen-source',
    });
    expect(draft.startFrame).toMatchObject({ displayName: 'Start Frame', url: 'https://cdn.example.com/start.jpg' });
    expect(draft.endFrame).toMatchObject({ displayName: 'End Frame', url: 'https://cdn.example.com/end.jpg' });
    expect(draft.references).toEqual([]);
  });

  it('hydrates supported video image, video, and audio references', () => {
    const source = remixSourceBundle({
      generation: {
        category: 'video',
        model: 'seedance-2',
      },
      workflowSettings: {
        model: 'seedance-2',
        referenceMode: 'elements',
        duration: 10,
        resolution: '720p',
      },
      inputs: {
        video: {
          referenceMode: 'elements',
          startFrame: null,
          endFrame: null,
          elements: [
            {
              id: 'element-1',
              displayName: 'Hero Product',
              handle: '@hero_product',
              url: 'https://cdn.example.com/hero.png',
              storagePath: 'inputs/hero.png',
              sourceGenerationId: 'gen-source',
            },
          ],
          referenceVideos: [
            {
              kind: 'video',
              label: 'Motion Reference',
              url: 'https://cdn.example.com/motion.mp4',
              storagePath: 'inputs/motion.mp4',
              sourceGenerationId: 'gen-source',
            },
          ],
          referenceAudios: [
            {
              kind: 'audio',
              label: 'Voice Reference',
              url: 'https://cdn.example.com/voice.mp3',
              storagePath: 'inputs/voice.mp3',
              sourceGenerationId: 'gen-source',
            },
          ],
        },
      },
    });

    const { draft, warning } = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('video'), source);

    expect(warning).toBeNull();
    expect(draft.referenceMode).toBe('elements');
    expect(draft.references).toHaveLength(1);
    expect(draft.referenceVideos).toHaveLength(1);
    expect(draft.referenceAudios).toHaveLength(1);
    expect(draft.referenceVideos[0]).toMatchObject({ displayName: 'Motion Reference', kind: 'video' });
    expect(draft.referenceAudios[0]).toMatchObject({ displayName: 'Voice Reference', kind: 'audio' });
  });

  it('restores the Seedance assets a run prepared beside their references, paired by index past a skipped one', () => {
    const element = (name: string, url: string | null) => ({
      id: name, displayName: name, handle: `@${name}`, url, storagePath: `inputs/${name}.png`, sourceGenerationId: 'gen-source',
    });
    const activeAsset = (assetId: string, assetType: 'Image' | 'Video' | 'Audio') => ({
      assetId, assetType, status: 'active', sourceUrl: `https://signed.example.com/${assetId}`, error: null, lastCheckedAt: '2026-10-08T00:00:00.000Z',
    });
    const source = remixSourceBundle({
      generation: { category: 'video', model: 'seedance-2' },
      workflowSettings: {
        model: 'seedance-2',
        referenceMode: 'elements',
        // One entry per reference the run sent, in the run's order; the second
        // picture has lost its link, so its asset must not land on the third.
        seedanceAssets: {
          images: [activeAsset('asset-first', 'Image'), activeAsset('asset-lost', 'Image'), activeAsset('asset-third', 'Image')],
          videos: [{ status: 'processing', assetId: 'asset-clip', assetType: 'Video' }],
          audios: ['not an asset'],
        },
      },
      inputs: {
        video: {
          referenceMode: 'elements',
          startFrame: null,
          endFrame: null,
          elements: [element('first', 'https://cdn.example.com/first.png'), element('lost', null), element('third', 'https://cdn.example.com/third.png')],
          referenceVideos: [{ kind: 'video', label: 'Clip', url: 'https://cdn.example.com/clip.mp4', storagePath: 'inputs/clip.mp4', sourceGenerationId: 'gen-source' }],
          referenceAudios: [{ kind: 'audio', label: 'Voice', url: 'https://cdn.example.com/voice.mp3', storagePath: 'inputs/voice.mp3', sourceGenerationId: 'gen-source' }],
        },
      },
    });

    const { draft } = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('video'), source);

    expect(draft.references.map((media) => [media.displayName, media.seedanceAsset?.assetId])).toEqual([
      ['first', 'asset-first'],
      ['third', 'asset-third'],
    ]);
    expect(draft.referenceVideos[0].seedanceAsset).toMatchObject({ assetId: 'asset-clip', status: 'processing', assetType: 'Video' });
    // An entry that is not asset metadata restores the reference as never prepared.
    expect(draft.referenceAudios[0].seedanceAsset).toBeUndefined();
  });

  it('restores a run that recorded no Seedance assets as before', () => {
    const source = remixSourceBundle({
      generation: { category: 'video', model: 'seedance-2' },
      workflowSettings: { model: 'seedance-2', referenceMode: 'elements' },
      inputs: {
        video: {
          referenceMode: 'elements', startFrame: null, endFrame: null,
          elements: [{ id: 'hero', displayName: 'Hero', handle: '@hero', url: 'https://cdn.example.com/hero.png', storagePath: 'inputs/hero.png', sourceGenerationId: 'gen-source' }],
          referenceVideos: [], referenceAudios: [],
        },
      },
    });

    const { draft } = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('video'), source);
    expect(draft.references[0]).not.toHaveProperty('seedanceAsset');
  });

  it('hydrates motion remix source character image and reference video', () => {
    const source = remixSourceBundle({
      generation: {
        category: 'video',
        model: 'kling-2.6',
      },
      workflowSettings: {
        model: 'kling-2.6',
        mode: '1080p',
        characterOrientation: 'image',
        duration: 18,
      },
      inputs: {
        motion: {
          characterImage: {
            kind: 'image',
            label: 'Character Image',
            url: 'https://cdn.example.com/character.png',
            storagePath: 'inputs/character.png',
            sourceGenerationId: 'gen-source',
          },
          referenceVideo: {
            kind: 'video',
            label: 'Reference Motion',
            url: 'https://cdn.example.com/reference.mp4',
            storagePath: 'inputs/reference.mp4',
            sourceGenerationId: 'gen-source',
          },
        },
      },
    });

    const { draft, warning } = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('motion'), source);

    expect(warning).toBeNull();
    expect(draft).toMatchObject({
      model: 'kling-2.6',
      prompt: 'Create a premium tabletop product scene.',
      mode: '1080p',
      characterOrientation: 'image',
      duration: 18,
      sourceGenerationId: 'gen-source',
    });
    expect(draft.characterImage).toMatchObject({ displayName: 'Character Image', kind: 'image' });
    expect(draft.referenceVideo).toMatchObject({ displayName: 'Reference Motion', kind: 'video' });
  });

  // The catalog path restores into a placeholder model, then holds the result to the
  // published descriptor. The bundled ladder for the placeholder knows nothing of a
  // catalog-only motion model, and must not decide what such a remix keeps.
  it('restores a motion remix for the catalog without the bundled model ladder', () => {
    const source = remixSourceBundle({
      generation: { category: 'video', model: 'kling-3.0-motion-pro' },
      workflowSettings: { model: 'kling-3.0-motion-pro', duration: 45 },
      inputs: { motion: { characterImage: null, referenceVideo: null } },
    });
    // A resolution the catalog model publishes and the bundled ladder does not.
    const base = { ...createDefaultCreationDraft('motion'), model: 'kling-3.0-motion-pro', mode: '480p' as never };

    // Held to the bundled Kling 3.0, the source's 45 s was dropped and 480p became 720p.
    expect(hydrateCreationDraftFromRemixSource(base, source).draft).toMatchObject({ mode: '720p', duration: 10 });
    expect(hydrateCreationDraftFromRemixSource(base, source, { capToBundledModel: false }).draft)
      .toMatchObject({ model: 'kling-3.0-motion-pro', mode: '480p', duration: 45 });
  });

  it('skips missing remix media URLs and surfaces a restore warning', () => {
    const source = remixSourceBundle({
      inputs: {
        image: {
          elements: [
            {
              id: 'element-1',
              displayName: 'Missing Product',
              handle: '@missing_product',
              url: null,
              storagePath: 'inputs/missing.png',
              sourceGenerationId: 'gen-source',
            },
          ],
        },
      },
      restoreIssues: ['Image input media is no longer available.'],
    });

    const { draft, warning } = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('image'), source);

    expect(draft.references).toEqual([]);
    expect(warning).toBe('Some source media could not be restored automatically, so you may need to re-add a few references.');
  });

  it('validates image prompts, unknown handles, max references, costs, and payload fields', () => {
    const draft = createDefaultCreationDraft('image');
    expect(validateCreationDraft(draft, { credits: 999 }).errors).toContain('Prompt is required.');

    const references = Array.from({ length: 2 }, (_value, index) =>
      imageReference({ url: `https://cdn.example.com/ref-${index}.png`, displayName: `Product ${index + 1}` })
    );
    const ready = {
      ...draft,
      prompt: 'Place @product_1 on a marble counter with soft retail lighting.',
      model: 'gpt-image-2' as const,
      aspectRatio: '9:16',
      resolution: '4K' as const,
      outputFormat: 'png' as const,
      googleSearch: true,
      references,
    };

    const validation = validateCreationDraft(ready, { credits: 999 });
    expect(validation.errors).toEqual([]);
    expect(validation.cost).toBe(0);
    expect(validation.canGenerate).toBe(false);

    const unknownValidation = validateCreationDraft({ ...ready, prompt: 'Use @missing beside @product_1.' });
    expect(unknownValidation.errors).toContain('Unknown element mention: @missing');

    const tooMany = {
      ...ready,
      model: 'grok-imagine-image' as const,
      references: [imageReference(), imageReference({ displayName: 'Second Product' })],
    };
    expect(validateCreationDraft(tooMany).errors).toContain('Grok Imagine supports up to 1 total reference image.');

    const payload = buildGenerationPayload(ready);
    expect(payload).toMatchObject({
      model: 'gpt-image-2',
      prompt: ready.prompt,
      aspectRatio: '9:16',
      resolution: '4K',
      outputFormat: 'jpg',
      googleSearch: false,
      imageUrls: ['https://cdn.example.com/ref-0.png', 'https://cdn.example.com/ref-1.png'],
      elements: [
        {
          displayName: 'Product 1',
          handle: '@product_1',
          storagePath: 'uploads/user/ref.png',
        },
        {
          displayName: 'Product 2',
          handle: '@product_2',
          storagePath: 'uploads/user/ref.png',
        },
      ],
    });
  });

  it('applies the added image model capabilities to mobile drafts', () => {
    const base = createDefaultCreationDraft('image');
    const zImageDraft = applyModelDefaults({
      ...base,
      model: 'z-image',
      prompt: 'A candid creator portrait in morning light.',
      aspectRatio: '4:5',
      resolution: '4K',
      references: [imageReference()],
    });

    expect(zImageDraft).toMatchObject({
      tool: 'image',
      model: 'z-image',
      aspectRatio: '1:1',
      resolution: '1K',
      references: [],
    });
    const zImageValidation = validateCreationDraft(zImageDraft, { credits: 999 });
    expect(
      getCreationReadiness(zImageDraft, zImageValidation).find((item) => item.id === 'media'),
    ).toMatchObject({
      label: 'Prompt-only model',
    });

    const seedreamPayload = buildGenerationPayload({
      ...base,
      model: 'seedream-5-pro',
      prompt: 'Use @hero in a premium product campaign.',
      aspectRatio: '9:16',
      resolution: '2K',
      outputFormat: 'png',
      references: [imageReference()],
    });

    expect(seedreamPayload).toMatchObject({
      model: 'seedream-5-pro',
      aspectRatio: '9:16',
      resolution: '2K',
      outputFormat: 'png',
      imageUrls: ['https://cdn.example.com/ref.png'],
    });
  });

  it('builds video payloads with multi-shot, element, frame, Seedance, and Grok validation rules', () => {
    const draft = createDefaultCreationDraft('video');
    expect(validateCreationDraft(draft).errors).toContain('Prompt is required.');

    const multiShot = {
      ...draft,
      prompt: '',
      isMultiShot: true,
      multiPrompts: [
        { id: 'shot-1', prompt: 'Close-up of the product opening on a table.', duration: 4 },
        { id: 'shot-2', prompt: '', duration: 5 },
      ],
    };
    expect(validateCreationDraft(multiShot).errors).toContain('All multi-shot entries need a text prompt.');

    const klingElements = {
      ...draft,
      prompt: 'Keep @hero_product centered while the camera pushes in.',
      model: 'kling-3.0-video' as const,
      references: [imageReference()],
      referenceMode: 'elements' as const,
    };
    expect(validateCreationDraft(klingElements).errors).toContain('Reusable image references are not available for Kling yet.');

    const frameConflict = {
      ...draft,
      prompt: 'Match @hero_product and move from the start frame to the end frame.',
      model: 'seedance-2' as const,
      references: [imageReference()],
      startFrame: imageReference({ displayName: 'Start Frame' }),
      referenceMode: 'elements' as const,
    };
    expect(validateCreationDraft(frameConflict).errors).not.toContain('Image references cannot be combined with start or end frames in the same run.');
    expect(buildGenerationPayload(frameConflict)).toMatchObject({ startImageUrl: null, endImageUrl: null });

    const seedanceVideoOverflow = {
      ...draft,
      prompt: 'Follow the attached motion reference exactly.',
      model: 'seedance-2' as const,
      referenceVideos: [
        videoReference({ durationSeconds: 7 }),
        videoReference({ durationSeconds: 6 }),
        videoReference({ durationSeconds: 4 }),
      ],
      referenceMode: 'elements' as const,
    };
    expect(validateCreationDraft(seedanceVideoOverflow).errors).toContain('Seedance 2 reference videos must be 15 seconds or less combined.');

    const grokTooManyImages = {
      ...draft,
      prompt: 'Animate the attached images.',
      model: 'grok-imagine-video' as const,
      references: [imageReference(), imageReference({ displayName: 'Second Product' })],
      referenceMode: 'elements' as const,
    };
    expect(validateCreationDraft(grokTooManyImages).errors).toContain('Grok Imagine Video supports up to 1 image reference per run.');

    const ready = {
      ...draft,
      prompt: 'Use @hero_product as the product reference, slow push-in camera, energetic creator movement.',
      model: 'seedance-2-fast' as const,
      aspectRatio: '9:16',
      duration: 12,
      resolution: '720p',
      sound: true,
      references: [imageReference()],
      referenceVideos: [videoReference({ durationSeconds: 4 })],
      referenceAudios: [audioReference()],
      referenceMode: 'elements' as const,
    };

    expect(validateCreationDraft(ready, { credits: 999 }).errors).toEqual([]);
    expect(validateCreationDraft(ready, { credits: 999 })).toMatchObject({ cost: 0, canGenerate: false });
    expect(buildGenerationPayload(ready)).toMatchObject({
      model: 'seedance-2-fast',
      prompt: ready.prompt,
      isMultiShot: false,
      aspectRatio: '9:16',
      duration: 12,
      resolution: '720p',
      sound: true,
      referenceMode: 'elements',
      imageUrls: ['https://cdn.example.com/ref.png'],
      elementImageUrls: ['https://cdn.example.com/ref.png'],
      referenceVideoUrls: ['https://cdn.example.com/reference.mp4'],
      referenceAudioUrls: ['https://cdn.example.com/voice.mp3'],
    });
  });

  it('validates motion required media, derives duration from the reference video, and builds the backend payload', () => {
    const draft = createDefaultCreationDraft('motion');
    expect(validateCreationDraft(draft).errors).toEqual([
      'Character image is required.',
      'Reference video is required.',
    ]);

    const tooLong = {
      ...draft,
      characterImage: imageReference(),
      referenceVideo: videoReference({ durationSeconds: 31 }),
    };
    expect(validateCreationDraft(tooLong).errors).toContain('Reference video must be between 1 and 30 seconds.');

    const ready = {
      ...draft,
      prompt: '',
      model: 'kling-3.0' as const,
      characterImage: imageReference(),
      referenceVideo: videoReference({ durationSeconds: 9.2 }),
      mode: '1080p' as const,
      characterOrientation: 'image' as const,
    };

    expect(validateCreationDraft(ready, { credits: 999 }).errors).toEqual([]);
    expect(validateCreationDraft(ready, { credits: 999 })).toMatchObject({ cost: 0, canGenerate: false });
    expect(buildGenerationPayload(ready)).toMatchObject({
      model: 'kling-3.0',
      prompt: '',
      characterImageUrl: 'https://cdn.example.com/ref.png',
      referenceVideoUrl: 'https://cdn.example.com/reference.mp4',
      characterOrientation: 'image',
      duration: 10,
      mode: '1080p',
      characterImage: { url: 'https://cdn.example.com/ref.png', storagePath: 'uploads/user/ref.png' },
      referenceVideo: { url: 'https://cdn.example.com/reference.mp4', storagePath: 'uploads/user/reference.mp4' },
    });
  });

  it('builds prompt enhancement requests with media context and credit validation', () => {
    const draft = {
      ...createDefaultCreationDraft('video'),
      prompt: 'A creator demonstrates @hero_product in a medium shot with upbeat voiceover.',
      model: 'seedance-2' as const,
      sound: true,
      references: [imageReference()],
      referenceVideos: [videoReference({ durationSeconds: 5 })],
      referenceMode: 'elements' as const,
      duration: 10,
    };

    expect(validateCreationDraft(draft, { credits: 10 }).errors.some((error) => error.startsWith('Insufficient credits.'))).toBe(false);
    expect(validateCreationDraft(draft, { credits: 10 })).toMatchObject({ cost: 0, canGenerate: false });
    expect(buildPromptEnhancementRequest(draft)).toMatchObject({
      medium: 'video',
      selectedModel: 'seedance-2',
      prompt: draft.prompt,
      context: {
        duration: 10,
        sound: true,
        hasReferenceVideo: true,
        referenceImageCount: 1,
        elementReferences: [{ handle: '@hero_product', displayName: 'Hero Product' }],
      },
    });
  });

  it('sends uploaded frame urls and the light-touch level to the enhancer', () => {
    const draft = {
      ...createDefaultCreationDraft('video'),
      prompt: 'She lifts the serum toward the camera.',
      model: 'veo-3.1' as const,
      referenceMode: 'frames' as const,
      startFrame: imageReference({ url: 'https://cdn.example.com/start.png', storagePath: 'uploads/user/start.png', displayName: 'Start', fileName: 'start.png' }),
      endFrame: imageReference({ url: 'https://cdn.example.com/end.png', storagePath: 'uploads/user/end.png', displayName: 'End', fileName: 'end.png' }),
    };

    const request = buildPromptEnhancementRequest(draft, { level: 'faithful' });
    expect(request.context).toMatchObject({
      hasStartImage: true,
      hasEndImage: true,
      frameImageUrls: ['https://cdn.example.com/start.png', 'https://cdn.example.com/end.png'],
      enhancementLevel: 'faithful',
    });

    // Default level stays implicit, and element mode never leaks frame urls. The mode is
    // derived from what is attached now, so a reference makes the draft elements-shaped —
    // setting the field alone no longer does.
    const defaultRequest = buildPromptEnhancementRequest(draft);
    expect(defaultRequest.context?.enhancementLevel).toBeUndefined();
    const elementsDraft = {
      ...draft,
      references: [imageReference({ url: 'https://cdn.example.com/ref.png', storagePath: 'uploads/user/ref.png', displayName: 'Hero', fileName: 'ref.png' })],
    };
    expect(buildPromptEnhancementRequest(elementsDraft).context?.frameImageUrls).toBeUndefined();
  });

  it('sends a reference picture’s address only for a model whose Enhance looks at it', () => {
    const draft = {
      ...createDefaultCreationDraft('video'),
      prompt: '@hero runs across the roof',
      references: [
        imageReference({ url: 'https://cdn.example.com/hero.png', handle: '@hero', displayName: 'Hero' }),
        // Not uploaded yet: named, and the server tells the writer it cannot see it.
        imageReference({ url: 'file:///roof.png', handle: '@roof', displayName: 'Roof' }),
      ],
    };
    expect(buildPromptEnhancementRequest({ ...draft, model: 'kling-4.5-preview' as const }).context?.elementReferences).toEqual([
      { handle: '@hero', displayName: 'Hero', imageUrl: 'https://cdn.example.com/hero.png' },
      { handle: '@roof', displayName: 'Roof' },
    ]);
    expect(buildPromptEnhancementRequest({ ...draft, model: 'seedance-2' as const }).context?.elementReferences).toEqual([
      { handle: '@hero', displayName: 'Hero' },
      { handle: '@roof', displayName: 'Roof' },
    ]);
  });

  // Product decision 19: a multi-shot run's Enhance works on one shot, as each shot's on the web.
  describe('a shot’s enhancement', () => {
    const story = () => ({
      ...createDefaultCreationDraft('video'),
      model: 'kling-3.0-video' as const,
      prompt: 'The single-shot prompt the run still carries.',
      sound: true,
      isMultiShot: true,
      duration: 11,
      referenceMode: 'frames' as const,
      startFrame: imageReference({ url: 'https://cdn.example.com/start.png', storagePath: 'uploads/user/start.png', displayName: 'Start', fileName: 'start.png' }),
      multiPrompts: [
        { id: 's1', prompt: 'A door opens.', duration: 5 },
        { id: 's2', prompt: 'She walks in.', duration: 6 },
      ],
    });

    it('asks for that shot’s text, told which shot of how many it is and how long it runs', () => {
      const request = buildShotPromptEnhancementRequest(story(), 's2', { level: 'faithful' });

      expect(request).toMatchObject({
        medium: 'video',
        selectedModel: 'kling-3.0-video',
        prompt: 'She walks in.',
        context: {
          duration: 6,
          sound: true,
          hasStartImage: true,
          isMultiShot: true,
          shotIndex: 1,
          shotCount: 2,
          enhancementLevel: 'faithful',
        },
      });
      // The frames belong to the story's opening, so a shot is not shown them, as on the web.
      expect(request?.context).not.toHaveProperty('frameImageUrls');
      expect(buildShotPromptEnhancementRequest(story(), 'gone')).toBeNull();
    });

    it('writes an enhanced prompt back to that shot alone', () => {
      const draft = story();
      const next = replaceShotPrompt(draft, 's2', 'She walks in slowly, lit from the hall.');

      expect(next.multiPrompts).toEqual([
        { id: 's1', prompt: 'A door opens.', duration: 5 },
        { id: 's2', prompt: 'She walks in slowly, lit from the hall.', duration: 6 },
      ]);
      expect(next.prompt).toBe(draft.prompt);
      expect(replaceShotPrompt(draft, 'gone', 'Nothing')).toBe(draft);
    });
  });

  it('derives the reference mode from what is attached, and validates the models that had no branch', () => {
    // seedance-2-5, kling-o3 and minimax-h3 published reference capacity that
    // getVideoElementSupport had no branch for, so validateVideoDraft rejected every
    // reference they advertised with "not available for this model yet".
    for (const model of ['seedance-2-5', 'kling-o3', 'minimax-h3'] as const) {
      expect(getVideoElementSupport(model).enabled, `${model} element support`).toBe(true);
      expect(getVideoElementSupport(model).maxElements).toBeGreaterThan(0);
    }

    const base = { ...createDefaultCreationDraft('video'), prompt: 'A hero turns to camera.', model: 'seedance-2' as const };
    expect(videoDraftReferenceMode(base)).toBe('frames');

    const withReference = {
      ...base,
      references: [imageReference({ url: 'https://cdn.example.com/ref.png', storagePath: 'uploads/user/ref.png', displayName: 'Hero', fileName: 'ref.png' })],
    };
    expect(videoDraftReferenceMode(withReference)).toBe('elements');
    expect(validateCreationDraft(withReference).errors).toEqual([]);

    // A frame alone keeps the run frame-shaped, so the payload still carries it.
    const withFrame = {
      ...base,
      startFrame: imageReference({ url: 'https://cdn.example.com/start.png', storagePath: 'uploads/user/start.png', displayName: 'Start', fileName: 'start.png' }),
    };
    expect(videoDraftReferenceMode(withFrame)).toBe('frames');

    // Gemini Omni declares no frame slots, so it is always reference-shaped.
    expect(videoDraftReferenceMode({ ...base, model: 'gemini-omni-video' as const })).toBe('elements');

    // A multi-shot run sends its shots and no reference picture: pictures kept from a
    // single shot used to ride along, hidden, and turn off the story's start frame.
    expect(videoDraftReferenceMode({ ...withReference, isMultiShot: true })).toBe('frames');
  });
});

// Kie ended Veo 3.1 Fast and Quality on 2026-12-09; the web's code catalog and the published
// catalog (veo-lite-only-20261214) offer Lite alone, and the start refuses the other two. The
// bundled table answers before the catalog's descriptor arrives, so it must not offer them either.
describe('Veo 3.1 before the catalog arrives', () => {
  it('offers Lite alone', () => {
    expect(VIDEO_MODELS['veo-3.1'].modeOptions).toEqual([{ value: 'veo3_lite', label: 'Lite' }]);
  });

  it.each(['veo3_fast', 'veo3'])('opens a draft saved on %s on Lite, its pictures kept', (retired) => {
    const pictures = ['a', 'b', 'c'].map((name) => imageReference({
      url: `https://cdn.example.com/${name}.png`,
      storagePath: `uploads/user/${name}.png`,
      displayName: `Picture ${name}`,
      fileName: `${name}.png`,
    }));
    const draft = applyModelDefaults({ ...createDefaultCreationDraft('video'), model: 'veo-3.1', mode: retired, references: pictures }) as VideoCreationDraft;

    expect(draft.mode).toBe('veo3_lite');
    expect(draft.references.map((reference) => reference.fileName)).toEqual(['a.png', 'b.png', 'c.png']);
  });

  it('takes up to three pictures on Lite, and none on a retired tier, as the server says', () => {
    expect(getVideoElementSupport('veo-3.1', { mode: 'veo3_lite' })).toEqual({ enabled: true, maxElements: 3, reason: null });
    for (const mode of ['veo3_fast', 'veo3']) {
      expect(getVideoElementSupport('veo-3.1', { mode })).toEqual({ enabled: false, maxElements: 0, reason: 'Reusable references require Veo Lite.' });
    }
  });
});

// The same prompts, with the same answers, as the tests of the server's reader
// (src/__tests__/image-elements.test.ts).
describe('extractPromptHandles', () => {
  it('reads each handle a prompt mentions once, in the order they come', () => {
    expect(extractPromptHandles('@lead walks past @prop_2, then (@lead) turns.\n@rival waits'))
      .toEqual(['@lead', '@prop_2', '@rival']);
  });

  it('reads no handle in an address or in a word that only contains "@"', () => {
    expect(extractPromptHandles('write to studio@example.com, or a@b')).toEqual([]);
  });

  it('reads no handle in a word with a capital, which is how a prompt names an account or a brand', () => {
    expect(extractPromptHandles('A runner in the style of @Nike, shot for @MrBeast')).toEqual([]);
  });

  // The two workspaces cannot import from each other, so the app keeps a copy of
  // the pattern the server reads a prompt with. A copy that drifts refuses on the
  // phone a prompt the server accepts, or sends one the server refuses.
  it('reads with the pattern the server reads with', () => {
    const patternIn = (file: string) => readFileSync(file, 'utf8').match(/^const HANDLE_PATTERN = (.+);$/m)?.[1];
    const server = patternIn(join(repoRoot, '..', 'src/lib/image-elements.ts'));

    expect(server).toBeDefined();
    expect(patternIn(join(repoRoot, 'lib/media-creation-view-model.ts'))).toBe(server);
  });

  // The remix slots' module (shared by the server, the web and the app, so it imports nothing) keeps
  // copies of the same grammar: one to read a prompt's handles, one to keep a slot's handle. A copy
  // that drifts drops a handle the prompt mentions, and its box reads as an unknown mention, with
  // nothing turning red (2026-11-03 review).
  it('reads remix slots’ handles with the grammar the server reads a prompt with', () => {
    const constantIn = (file: string, name: string) => readFileSync(file, 'utf8').match(new RegExp(`^const ${name} = (.+);$`, 'm'))?.[1];
    const slotsModule = join(repoRoot, 'lib/remix-input-slots/remix-input-slots.ts');
    const server = join(repoRoot, '..', 'src/lib/image-elements.ts');
    const serverRule = readFileSync(server, 'utf8').match(/function isValidElementHandle\([^)]*\)[^{]*\{[^}]*?(\/\^@[^/\n]+\/)/)?.[1];

    expect(constantIn(server, 'HANDLE_PATTERN')).toBeDefined();
    expect(constantIn(slotsModule, 'PROMPT_HANDLE_PATTERN')).toBe(constantIn(server, 'HANDLE_PATTERN'));
    expect(serverRule).toBe('/^@[a-z0-9_]+$/');
    expect(constantIn(slotsModule, 'HANDLE_PATTERN')).toBe(serverRule);
  });

  // A remix hands a clip the handle its run kept only when the server's rule takes it
  // (isValidElementHandle), and the app keeps it by its own copy of that rule. A copy that
  // drifts drops a handle the prompt mentions, and the run is held again.
  it('keeps a handed handle by the rule the server hands one by', () => {
    const ruleIn = (file: string, name: string) => readFileSync(file, 'utf8')
      .match(new RegExp(`function ${name}\\([^)]*\\)[^{]*\\{[^}]*?(\\/\\^@[^/\\n]+\\/)`))?.[1];
    const server = ruleIn(join(repoRoot, '..', 'src/lib/image-elements.ts'), 'isValidElementHandle');

    expect(server).toBe('/^@[a-z0-9_]+$/');
    expect(ruleIn(join(repoRoot, 'lib/media-creation-view-model.ts'), 'mentionableHandle')).toBe(server);
  });
});

// Android's system photo picker names a picture by its media id ("1000333161.jpg"), so a reference
// picked through it was named "1000333161" and answered to "@1000333161" (the owner's S24, 2026-10-21).
describe('nameUnnamedReferences', () => {
  const picked = (fileName: string) => createMediaDraftFromUpload({
    signedUrl: `https://cdn.example.com/${fileName}`,
    storagePath: `uploads/user/${fileName}`,
    mimeType: 'image/jpeg',
    fileName,
    kind: 'image',
  });

  const named = (media: MediaDraft[]) => media.map((item) => [item.displayName, item.handle]);

  // The names uploads arrive under: a media id, a random UUID where the picker could not read a name, a
  // Samsung camera file, and "фото.jpg" as the upload's ASCII-only name has it (lib/media.ts). The place is
  // the one the server's legend gives the picture ("attached reference image 3").
  it('names a picture whose file name says nothing by its place among the references, and keeps a name with words', () => {
    expect(named(nameUnnamedReferences(
      [picked('1000333161.jpg'), picked('Bottle_shot.jpg'), picked('3f2504e0-4f89-11d3-9a0c-0305e82c3301.jpg'), picked('20261021_103000.jpg'), picked('-.jpg'), picked('Facade.jpg'), picked('IMG_1234.jpg')],
      [imageReference()],
    ))).toEqual([
      ['Reference 2', '@reference_2'],
      ['Bottle shot', '@bottle_shot'],
      ['Reference 4', '@reference_4'],
      ['Reference 5', '@reference_5'],
      ['Reference 6', '@reference_6'],
      ['Facade', '@facade'],
      ['IMG 1234', '@img_1234'],
    ]);
  });

  it('passes over a place another picture answers to by mention, and one it gave a picture picked before it', () => {
    // A remix whose stored picture had no handle brings it back as "@reference_2", under another name.
    const restored = { ...imageReference({ displayName: 'Reference image 2' }), handle: '@reference_2' };
    expect(named(nameUnnamedReferences([picked('1000333161.jpg'), picked('1000333162.jpg')], [restored]))).toEqual([
      ['Reference 3', '@reference_3'],
      ['Reference 4', '@reference_4'],
    ]);
  });

  it('passes over a place a clip or subject answers to', () => {
    // A video's clips and subjects take mentions too: a clip renamed "Reference 2" answers to @reference_2.
    const clip = { displayName: 'Reference 2', handle: '@reference_2' };
    expect(named(nameUnnamedReferences([picked('1000333161.jpg')], [imageReference()], [clip]))).toEqual([['Reference 3', '@reference_3']]);
  });

  it('passes over a place a picture picked with it is named for', () => {
    expect(named(nameUnnamedReferences([picked('1000333161.jpg'), picked('Reference_1.jpg')], []))).toEqual([
      ['Reference 2', '@reference_2'],
      ['Reference 1', '@reference_1'],
    ]);
  });

  it('changes nothing about a picture it names but its name and mention', () => {
    const original = picked('1000333161.jpg');
    expect(nameUnnamedReferences([original], [])).toEqual([{ ...original, displayName: 'Reference 1', handle: '@reference_1' }]);
  });
});

// Kling 3.0 takes a clip only under a handle, and every model whose catalog names its clips or tracks takes
// them by one. A clip that reaches the draft without one of its own is named past every handle the words
// mention (withClipHandles, and withTrackHandles for a track); one the creator adds or renames may take a
// mentioned handle nothing answers to, unless a clip still waits for its own back (withCreatorMediaHandle).
describe('clip handles', () => {
  const clip = (id: string, extra: Partial<MediaDraft> = {}): MediaDraft => ({
    id, kind: 'video', url: `https://cdn.example.com/${id}.mp4`, fileName: `${id}.mp4`, displayName: 'Reference Video', ...extra,
  });
  const kling = (overrides: Partial<VideoCreationDraft>): VideoCreationDraft => ({
    ...createDefaultCreationDraft('video'), model: 'kling-3.0-video', ...overrides,
  });

  it('names a clip without a valid handle of its own, a null one included, and marks the handle made up', () => {
    const draft = kling({ referenceVideos: [clip('kept', { handle: '@spin' }), clip('lost', { handle: null as unknown as string })] });

    expect(withClipHandles(draft).map((item) => [item.handle, item.handleStandIn])).toEqual([['@spin', undefined], ['@reference_video', true]]);
  });

  it('gives a clip the creator adds a mentioned handle nothing answers to', () => {
    const draft = kling({ prompt: '@reference_video spins', referenceVideos: [clip('kept', { handle: '@spin' })] });

    expect(withCreatorMediaHandle(draft, clip('new'))).toMatchObject({ handle: '@reference_video' });
  });

  it('keeps the mentions free for a clip waiting for its handle back, and never marks the creator’s own', () => {
    // A remix's clip under a stand-in may still get @reference_video_2 back from its source.
    const waiting = kling({
      prompt: 'Open on @reference_video_2',
      referenceVideos: [clip('restored', { handle: '@reference_video', handleStandIn: true })],
    });

    const added = withCreatorMediaHandle(waiting, clip('new', { handleStandIn: true }));

    expect(added.handle).toBe('@reference_video_3');
    expect(added.handleStandIn).toBeUndefined();
  });

  it('keeps a renamed clip on its own mentioned handle', () => {
    const draft = kling({
      prompt: 'Then @jump and @reference_video_2',
      referenceVideos: [clip('jump', { displayName: 'Jump', handle: '@jump' }), clip('restored', { handle: '@reference_video', handleStandIn: true })],
    });

    expect(withCreatorMediaHandle(draft, { ...draft.referenceVideos[0], displayName: 'Jump' }).handle).toBe('@jump');
  });

  describe('a track’s', () => {
    const track = (id: string, extra: Partial<MediaDraft> = {}): MediaDraft => ({
      id, kind: 'audio', url: `https://cdn.example.com/${id}.mp3`, fileName: `${id}.mp3`, displayName: 'Beat', ...extra,
    });

    it('is made as a clip’s is, past the handles the clips and pictures hold', () => {
      const draft = kling({
        prompt: 'Cut on @beat_2',
        referenceVideos: [clip('beat', { handle: '@beat' })],
        referenceAudios: [track('one'), track('two', { displayName: 'Voice', handle: '@voice' })],
      });

      expect(videoDraftHandles(draft)).toEqual(['@beat', '@voice']);
      expect(withTrackHandles(draft).map((item) => [item.handle, item.handleStandIn])).toEqual([['@beat_3', true], ['@voice', undefined]]);
      // A clip is named past the tracks' handles too.
      expect(withClipHandles({ ...draft, referenceVideos: [clip('late', { displayName: 'Voice' })] })[0].handle).toBe('@voice_2');
    });

    it('is the creator’s own once they add it, past the mentions a restored clip or track may still take back', () => {
      const draft = kling({ prompt: 'Cut on @beat', referenceVideos: [clip('spin', { handle: '@spin' })] });
      expect(withCreatorMediaHandle(draft, track('new', { handleStandIn: true }))).toMatchObject({ handle: '@beat' });
      expect(withCreatorMediaHandle(draft, track('new', { handleStandIn: true })).handleStandIn).toBeUndefined();

      // A track that waits for its handle back keeps the mentions free from a clip, and a clip from a track.
      const waiting = kling({ prompt: 'Cut on @drop', referenceAudios: [track('restored', { handle: '@beat', handleStandIn: true })] });
      expect(withCreatorMediaHandle(waiting, clip('drop', { displayName: 'Drop' })).handle).toBe('@drop_2');
      expect(withCreatorMediaHandle({ ...waiting, referenceAudios: [] }, clip('drop', { displayName: 'Drop' })).handle).toBe('@drop');
    });

    it('follows its name, given only where the model takes tracks by one or it holds one already', () => {
      expect(renameMediaDraft(track('one'), 'Drop').handle).toBeUndefined();
      expect(renameMediaDraft(track('one'), 'Drop', true).handle).toBe('@drop');
      expect(renameMediaDraft(track('one', { handle: '@beat' }), 'Drop').handle).toBe('@drop');
    });
  });
});

// A remix's draft is the original's fields and those the creator changed while it was read, and one prompt
// names its pictures, clips, tracks and subjects from one set. The app named clips past pictures whoever's
// they were, so an original's picture took "@dance" from the clip the creator's words meant (2026-12-28 review).
describe('a remix merged with what the creator added while its source was read', () => {
  const picture = (id: string): MediaDraft => ({ ...imageReference(), id, displayName: 'Dance', handle: '@dance' });
  const clip = (id: string, fields: Partial<MediaDraft> = {}): MediaDraft => ({ ...videoReference(), id, displayName: 'Dance', handle: '@dance', ...fields });
  const draft = (fields: Partial<VideoCreationDraft>): VideoCreationDraft => ({ ...createDefaultCreationDraft('video'), prompt: 'Follow @dance along the harbour', ...fields });
  const merge = (source: VideoCreationDraft, edits: Partial<VideoCreationDraft>) => {
    const merged = withRemixSidesNamed({ ...source, ...edits }, source, new Set(Object.keys(edits)));
    return {
      pictures: merged.references.map((item) => [item.id, item.handle]),
      clips: merged.referenceVideos.map((item) => [item.id, item.handle]),
      tracks: merged.referenceAudios.map((item) => [item.id, item.handle]),
      subjects: videoSubjects(merged).map((subject) => [subject.id, subject.handle, subject.images.map((image) => image.handle)]),
    };
  };

  it('keeps the handle on the creator’s clip while their words stay, and names the original’s picture past it', () => {
    expect(merge(draft({ references: [picture('theirs')] }), { referenceVideos: [clip('mine')], prompt: 'She moves like @dance' }))
      .toEqual({ pictures: [['theirs', '@dance_2']], clips: [['mine', '@dance']], tracks: [], subjects: [] });
  });

  it('keeps it on the original’s clip where its words come back, and names the creator’s picture past it', () => {
    expect(merge(draft({ referenceVideos: [clip('theirs')] }), { references: [picture('mine')] }))
      .toEqual({ pictures: [['mine', '@dance_2']], clips: [['theirs', '@dance']], tracks: [], subjects: [] });
  });

  it('goes by the shots on a multi-shot run, and names a subject’s pictures with it', () => {
    const shots = (prompt: string) => ({ isMultiShot: true, prompt: '', multiPrompts: [{ id: 's1', prompt, duration: 5 }] });
    const theirs = { id: 'theirs', displayName: 'Dance', handle: '@dance', images: [picture('front'), picture('side')] };
    expect(merge(draft({ ...shots('Follow @dance'), subjects: [theirs] }), { ...shots('She moves like @dance'), referenceVideos: [clip('mine')] }))
      .toEqual({ pictures: [], clips: [['mine', '@dance']], tracks: [], subjects: [['theirs', '@dance_2', ['@dance_2', '@dance_2']]] });
    // The words the run does not read say nothing about whose they are.
    expect(merge(draft({ ...shots('Follow @dance'), references: [picture('theirs')] }), { prompt: 'She moves like @dance', referenceVideos: [clip('mine')] }).clips)
      .toEqual([['mine', '@dance_2']]);
  });

  it('takes no handle the words mention, and is the same draft where nothing is shared', () => {
    const source = draft({ references: [picture('theirs')] });
    expect(merge(source, { referenceVideos: [clip('mine')], prompt: 'She moves like @dance, then @dance_2' }).pictures).toEqual([['theirs', '@dance_3']]);
    const apart = { ...source, referenceVideos: [clip('mine', { displayName: 'Walk', handle: '@walk' })] };
    expect(withRemixSidesNamed(apart, source, new Set(['referenceVideos']))).toBe(apart);
  });
});

// The motion composer showed its clip's length rounded up to whole seconds, the length a run is
// priced on. With Kling 2.6's 3 s minimum published (release slot-min-durations-20261031), a
// 2.16 s clip read "Detected motion length · 3s" beside the held line "… runs 2.1 seconds". It
// reads the clip's own length now, as the web's motion page does (`lengthReading`), and says when
// the run is held for it; the chip and the quote keep the whole seconds.
describe('a motion clip’s length as the composer shows it', () => {
  const kling26Clip = { minDurationSeconds: 3, maxDurationSeconds: 30 };
  const withClip = (durationSeconds: number | null, duration = 5) => ({
    ...createDefaultCreationDraft('motion'),
    duration,
    referenceVideo: createMediaDraftFromUpload(
      {
        signedUrl: 'https://cdn.example.com/moves.mp4',
        storagePath: 'uploads/user/moves.mp4',
        mimeType: 'video/mp4',
        fileName: 'moves.mp4',
        kind: 'video',
        durationSeconds,
      },
      { displayName: 'Reference Motion' },
    ),
  });

  it('reads a clip under the slot’s shortest down to the tenth, as the held line does, and says so', () => {
    expect(motionClipLengthReading(withClip(2.16, 3), kling26Clip, 30)).toEqual({ reading: '2.1s', heldNote: '2.1s, under the 3s minimum' });
  });

  it('reads a clip just under the minimum, which the start may still take, down and unheld', () => {
    expect(motionClipLengthReading(withClip(2.95, 3), kling26Clip, 30)).toEqual({ reading: '2.9s', heldNote: null });
  });

  it('reads a longer clip to the nearest tenth, while the run keeps its whole seconds', () => {
    const draft = withClip(4.34, 5);

    expect(motionClipLengthReading(draft, kling26Clip, 30)).toEqual({ reading: '4.3s', heldNote: null });
    expect(getMotionDuration(draft)).toBe(5);
  });

  it('reads a clip past the cap up, the slot’s or else the default one', () => {
    expect(motionClipLengthReading(withClip(30.04, 31), kling26Clip, 30)).toEqual({ reading: '30.1s', heldNote: null });
    expect(motionClipLengthReading(withClip(10.04, 11), {}, 10)).toEqual({ reading: '10.1s', heldNote: null });
  });

  it('holds nothing on a slot that publishes no minimum', () => {
    expect(motionClipLengthReading(withClip(2.16, 3), { maxDurationSeconds: 30 }, 30)).toEqual({ reading: '2.2s', heldNote: null });
  });

  it('shows the run’s seconds for a clip whose length the phone could not read, and nothing without a clip', () => {
    expect(motionClipLengthReading(withClip(null, 7), kling26Clip, 30)).toEqual({ reading: '7s', heldNote: null });
    expect(motionClipLengthReading(createDefaultCreationDraft('motion'), kling26Clip, 30)).toBeNull();
  });
});

// Owner, 2026-11-03: a remix not given its creator's inputs gets an empty box in place of each, named
// as the prompt names it, to fill with the remixer's own; the prompt then works unchanged.
describe('a remix’s empty input slots', () => {
  const productSlot: RemixInputSlot = { id: 'slot-1', kind: 'image', role: 'reference_image', handle: '@product', name: 'Reference image 1' };
  const backdropSlot: RemixInputSlot = { id: 'slot-2', kind: 'image', role: 'reference_image', handle: null, name: 'Reference image 2' };
  const upload = (fileName: string, kind: 'image' | 'video' | 'audio' = 'image', durationSeconds: number | null = null) => createMediaDraftFromUpload({
    signedUrl: `https://cdn.example.com/${fileName}`,
    storagePath: `uploads/remixer/${fileName}`,
    mimeType: kind === 'image' ? 'image/png' : kind === 'video' ? 'video/mp4' : 'audio/mpeg',
    fileName,
    kind,
    durationSeconds,
  });
  const imageRemix = (inputSlots: unknown, prompt = 'Place @product on a marble counter, soft light') => remixSourceBundle({
    generation: { prompt },
    workflowSettings: { model: 'nano-banana-2' },
    inputs: { image: { elements: [] } },
    inputSlots: inputSlots as RemixInputSlot[],
  });

  it('restores each tool’s slots beside its inputs, as no restore issue, and only the roles its creator has a place for', () => {
    const image = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('image'), imageRemix([
      productSlot,
      backdropSlot,
      // A frame has no place in the image creator, and a malformed entry is read as nothing.
      { id: 'slot-3', kind: 'image', role: 'start_frame', handle: null, name: 'Start frame' },
      { id: '', role: 'reference_image' },
    ]));
    expect(image.warning).toBeNull();
    expect(image.draft.references).toEqual([]);
    expect(image.draft.inputSlots).toEqual([productSlot, backdropSlot]);

    const video = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('video'), remixSourceBundle({
      generation: { category: 'video', model: 'seedance-2', prompt: '@maya dances like @dance' },
      workflowSettings: { model: 'seedance-2', referenceMode: 'elements' },
      inputs: { video: { referenceMode: 'elements', startFrame: null, endFrame: null, elements: [], referenceVideos: [], referenceAudios: [] } },
      inputSlots: [
        { id: 'slot-1', kind: 'image', role: 'start_frame', handle: null, name: 'Start frame' },
        { id: 'slot-2', kind: 'video', role: 'reference_video', handle: '@dance', name: 'Reference video 1' },
        { id: 'slot-3', kind: 'audio', role: 'reference_audio', handle: null, name: 'Reference audio 1' },
        { id: 'slot-4', kind: 'image', role: 'subject', handle: '@maya', name: 'Subject 1' },
        { id: 'slot-5', kind: 'image', role: 'character_image', handle: null, name: 'Character image' },
      ],
    }));
    expect(video.warning).toBeNull();
    expect(video.draft.inputSlots?.map((slot) => slot.role)).toEqual(['start_frame', 'reference_video', 'reference_audio', 'subject']);
    expect(video.draft.inputSlots?.[1]).toEqual({ id: 'slot-2', kind: 'video', role: 'reference_video', handle: '@dance', name: 'Reference video 1' });

    const motion = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('motion'), remixSourceBundle({
      generation: { category: 'video', model: 'kling-3.0', prompt: '' },
      workflowSettings: { model: 'kling-3.0' },
      inputSlots: [
        { id: 'slot-1', kind: 'image', role: 'character_image', handle: null, name: 'Character image' },
        { id: 'slot-2', kind: 'video', role: 'motion_reference_video', handle: null, name: 'Motion video' },
        { id: 'slot-3', kind: 'image', role: 'reference_image', handle: null, name: 'Reference image 1' },
      ],
    }));
    expect(motion.warning).toBeNull();
    expect(motion.draft.inputSlots?.map((slot) => slot.id)).toEqual(['slot-1', 'slot-2']);

    // A source that kept nothing back gives a draft without the field, as every other draft is.
    const owner = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('image'), imageRemix(undefined));
    expect('inputSlots' in owner.draft).toBe(false);
  });

  it('fills a slot with the remixer’s own picture under the handle the prompt mentions, and the slot leaves', () => {
    const { draft } = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('image'), imageRemix([productSlot, backdropSlot]));
    const bottle = upload('IMG_2201.png');
    const filled = fillRemixInputSlot(draft, 'slot-1', [bottle]);

    expect(filled.references).toEqual([expect.objectContaining({ id: bottle.id, url: bottle.url, storagePath: bottle.storagePath, displayName: 'product', handle: '@product' })]);
    expect(filled.inputSlots).toEqual([backdropSlot]);
    expect(unfilledRemixInputSlots(filled)).toEqual([backdropSlot]);

    // A slot the prompt does not mention names its fill by its own name; the last one leaves the field empty, not gone.
    const both = fillRemixInputSlot(filled, 'slot-2', [upload('backdrop.png')]);
    expect(both.references.map((media) => [media.displayName, media.handle])).toEqual([['product', '@product'], ['Reference image 2', '@reference_image_2']]);
    expect(both.inputSlots).toEqual([]);
    expect(unfilledRemixInputSlots(both)).toEqual([]);

    // A slot already filled, or an upload that brought nothing, changes nothing.
    expect(fillRemixInputSlot(both, 'slot-1', [upload('again.png')])).toBe(both);
    expect(fillRemixInputSlot(draft, 'slot-1', [])).toBe(draft);
  });

  it('puts a video run’s fills where each slot stands: its frame, its clip under the handle, its track and its subject', () => {
    const base: VideoCreationDraft = {
      ...createDefaultCreationDraft('video'),
      model: 'kling-3.0-video',
      prompt: '@maya dances like @dance',
      inputSlots: [
        { id: 'slot-1', kind: 'image', role: 'start_frame', handle: null, name: 'Start frame' },
        { id: 'slot-2', kind: 'video', role: 'reference_video', handle: '@dance', name: 'Reference video 1' },
        { id: 'slot-3', kind: 'video', role: 'reference_video', handle: null, name: 'Reference video 2' },
        { id: 'slot-4', kind: 'audio', role: 'reference_audio', handle: null, name: 'Reference audio 1' },
        { id: 'slot-5', kind: 'image', role: 'subject', handle: '@maya', name: 'Subject 1' },
      ],
    };
    const framed = fillRemixInputSlot(base, 'slot-1', [upload('door.png')]);
    expect(framed.startFrame).toMatchObject({ url: 'https://cdn.example.com/door.png', displayName: 'Start frame' });
    expect(framed.referenceMode).toBe('frames');

    const danced = fillRemixInputSlot(framed, 'slot-2', [upload('move.mp4', 'video', 4)], { namesClips: true });
    expect(danced.referenceVideos).toEqual([expect.objectContaining({ handle: '@dance', displayName: 'dance', durationSeconds: 4 })]);
    // A clip whose slot has no handle is named as a clip the creator adds, where the model names clips.
    const second = fillRemixInputSlot(danced, 'slot-3', [upload('spin.mp4', 'video', 5)], { namesClips: true });
    expect(second.referenceVideos.map((clip) => clip.handle)).toEqual(['@dance', '@reference_video_2']);
    expect(second.referenceVideos[1].handleStandIn).toBeUndefined();

    const tracked = fillRemixInputSlot(second, 'slot-4', [upload('voice.mp3', 'audio', 6)]);
    expect(tracked.referenceAudios).toEqual([expect.objectContaining({ displayName: 'Reference audio 1', url: 'https://cdn.example.com/voice.mp3' })]);
    expect(tracked.referenceAudios[0].handle).toBeUndefined();
    // Named as a track the creator adds, where the model names tracks; and for its box where the prompt mentions it.
    expect(fillRemixInputSlot(second, 'slot-4', [upload('voice.mp3', 'audio', 6)], { namesTracks: true }).referenceAudios[0])
      .toMatchObject({ displayName: 'Reference audio 1', handle: '@reference_audio_1' });
    const mentioned = { ...second, inputSlots: [{ id: 'slot-6', kind: 'audio' as const, role: 'reference_audio' as const, handle: '@beat', name: 'Reference audio 1' }] };
    expect(fillRemixInputSlot(mentioned, 'slot-6', [upload('voice.mp3', 'audio', 6)], { namesTracks: true }).referenceAudios[0])
      .toMatchObject({ displayName: 'beat', handle: '@beat' });
    // A box whose handle a clip answers to by now gives the track one of its own.
    const taken = { ...mentioned, inputSlots: mentioned.inputSlots.map((slot) => ({ ...slot, handle: '@dance' })) };
    expect(fillRemixInputSlot(taken, 'slot-6', [upload('voice.mp3', 'audio', 6)], { namesTracks: true }).referenceAudios[0].handle).toBe('@dance_2');

    const subject = fillRemixInputSlot(tracked, 'slot-5', [upload('maya-1.png'), upload('maya-2.png')]);
    expect(videoSubjects(subject)).toEqual([expect.objectContaining({ displayName: 'maya', handle: '@maya' })]);
    expect(videoSubjects(subject)[0].images.map((image) => image.handle)).toEqual(['@maya', '@maya']);
    expect(subject.inputSlots).toEqual([]);
  });

  it('fills a motion run’s character and clip, the run taking its length from the clip', () => {
    const base = {
      ...createDefaultCreationDraft('motion'),
      inputSlots: [
        { id: 'slot-1', kind: 'image', role: 'character_image', handle: null, name: 'Character image' },
        { id: 'slot-2', kind: 'video', role: 'motion_reference_video', handle: null, name: 'Motion video' },
      ] satisfies RemixInputSlot[],
    };
    const character = fillRemixInputSlot(base, 'slot-1', [upload('me.png')]);
    expect(character.characterImage).toMatchObject({ url: 'https://cdn.example.com/me.png', displayName: 'Character image' });
    const clip = fillRemixInputSlot(character, 'slot-2', [upload('moves.mp4', 'video', 6.2)]);
    expect(clip.referenceVideo).toMatchObject({ url: 'https://cdn.example.com/moves.mp4', displayName: 'Motion video' });
    expect(clip.duration).toBe(7);
    expect(clip.inputSlots).toEqual([]);
  });

  it('waits on no slot whose handle the draft answers to by now, or whose one place holds something', () => {
    const image = { ...createDefaultCreationDraft('image'), inputSlots: [productSlot, backdropSlot] };
    // A picture added from the rail and named so answers to the slot's mention.
    const named = { ...image, references: [{ ...upload('bottle.png'), displayName: 'product', handle: '@product' }] };
    expect(unfilledRemixInputSlots(named)).toEqual([backdropSlot]);

    const frameSlot: RemixInputSlot = { id: 'slot-1', kind: 'image', role: 'start_frame', handle: null, name: 'Start frame' };
    const video = { ...createDefaultCreationDraft('video'), inputSlots: [frameSlot] };
    expect(unfilledRemixInputSlots(video)).toEqual([frameSlot]);
    expect(unfilledRemixInputSlots({ ...video, startFrame: upload('door.png') })).toEqual([]);
    expect(unfilledRemixInputSlots(createDefaultCreationDraft('video'))).toEqual([]);
  });

  it('asks for the remixer’s own in place of the unknown mention of an empty slot, and keeps the line for any other', () => {
    const { draft } = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('image'), imageRemix([productSlot]));
    expect(validateCreationDraft(draft).errors).toEqual(['Add your own for @product in its box, or take @product out of the prompt.']);

    const withOther = { ...draft, prompt: 'Place @product beside @missing' };
    expect(validateCreationDraft(withOther).errors).toEqual([
      'Unknown element mention: @missing',
      'Add your own for @product in its box, or take @product out of the prompt.',
    ]);
    expect(promptMentionErrors(['@product', '@backdrop'], { ...draft, inputSlots: [productSlot, { ...backdropSlot, handle: '@backdrop' }] })).toEqual([
      'Add your own for @product and @backdrop in their boxes, or take them out of the prompt.',
    ]);

    // Filled, the mention finds the remixer's picture.
    expect(validateCreationDraft(fillRemixInputSlot(draft, 'slot-1', [upload('bottle.png')])).errors).toEqual([]);
  });

  it('never sends or describes a slot in a run', () => {
    const { draft } = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('image'), imageRemix([productSlot, backdropSlot]));
    const filled = fillRemixInputSlot(draft, 'slot-1', [upload('bottle.png')]);
    const payload = buildGenerationPayload(filled);

    expect(payload.imageUrls).toEqual(['https://cdn.example.com/bottle.png']);
    expect(payload.elements?.map((element) => element.handle)).toEqual(['@product']);
    expect(JSON.stringify(payload)).not.toMatch(/slot-\d|Reference image 2|inputSlots/);
    expect(JSON.stringify(buildPromptEnhancementRequest(filled))).not.toMatch(/slot-\d|Reference image 2|inputSlots/);
  });

  // An Enhance rewrote "@product" out of a remix's prompt and left its box with nothing to answer
  // (2026-11-03): the enhancer keeps a handle only where its request names it, as it names a reference's.
  it('has Enhance keep an empty box’s handle as it keeps a reference’s, and polish around a prompt that names one', () => {
    const { draft } = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('image'), imageRemix([productSlot, backdropSlot]));
    const request = buildPromptEnhancementRequest(draft);
    // Under the box's own name; the box without a handle gives none to keep, and nothing is counted as sent.
    // A box is named for Enhance as its fill will be (`remixSlotFillNaming`), so a box and its fill read alike.
    expect(request.context).toMatchObject({ referenceImageCount: 0, elementReferences: [{ handle: '@product', displayName: 'product' }] });
    expect(JSON.stringify(request)).not.toMatch(/slot-\d|inputSlots/);
    expect(promptNamesKeptReference(request)).toBe(true);
    expect(promptNamesKeptReference(buildPromptEnhancementRequest({ ...draft, prompt: 'A bottle on a marble counter' }))).toBe(false);

    // Filled, the handle is the remixer's picture's, which the run sends.
    const filled = fillRemixInputSlot(draft, 'slot-1', [upload('bottle.png')]);
    expect(buildPromptEnhancementRequest(filled).context)
      .toMatchObject({ referenceImageCount: 1, elementReferences: [{ handle: '@product', displayName: 'product' }] });
    expect(promptNamesKeptReference(buildPromptEnhancementRequest(filled))).toBe(true);

    // A video run keeps a box's handle beside the references it sends, and so does each shot's Enhance.
    const danceSlot: RemixInputSlot = { id: 'slot-3', kind: 'video', role: 'reference_video', handle: '@dance', name: 'Reference video 1' };
    const video: VideoCreationDraft = {
      ...createDefaultCreationDraft('video'),
      model: 'kling-3.0-video',
      prompt: 'Open on the door, then @dance spins',
      inputSlots: [danceSlot],
    };
    expect(buildPromptEnhancementRequest(video).context?.elementReferences).toEqual([{ handle: '@dance', displayName: 'dance' }]);
    const videoRun = { startFrame: null, endFrame: null, referenceImageCount: 0, hasReferenceVideo: false, elementReferences: [{ handle: '@hero', displayName: 'Hero' }] };
    expect(buildPromptEnhancementRequest(video, { videoRun }).context?.elementReferences).toEqual([
      { handle: '@hero', displayName: 'Hero' },
      { handle: '@dance', displayName: 'dance' },
    ]);
    const story: VideoCreationDraft = { ...video, isMultiShot: true, multiPrompts: [{ id: 'shot-1', prompt: '@dance at dusk', duration: 5 }] };
    expect(buildShotPromptEnhancementRequest(story, 'shot-1')?.context.elementReferences).toEqual([{ handle: '@dance', displayName: 'dance' }]);
  });

  // A switch to a model with no place for a box's kind hid the box, and its mention read as an unknown
  // one, as if the remix had never had it (2026-11-03).
  it('says a box the chosen model has no place for waits for a switch back, where it is drawn again', () => {
    const { draft } = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('image'), imageRemix([productSlot, backdropSlot]));
    const promptOnly = { roles: new Set<RemixInputSlotRole>(), modelName: 'Z-Image' };
    const noPlace = 'Z-Image has no place for @product. Switch back, or take @product out of the prompt.';
    expect(promptMentionErrors(['@product'], draft, promptOnly)).toEqual([noPlace]);
    expect(promptMentionErrors(['@product', '@missing'], draft, promptOnly)).toEqual(['Unknown element mention: @missing', noPlace]);
    expect(placedRemixInputSlots(draft, promptOnly.roles)).toEqual([]);
    // The boxes stay the remix's meanwhile.
    expect(unfilledRemixInputSlots(draft)).toEqual([productSlot, backdropSlot]);

    const takesPictures = { roles: new Set<RemixInputSlotRole>(['reference_image']), modelName: 'Nano Banana 2' };
    expect(promptMentionErrors(['@product'], draft, takesPictures)).toEqual(['Add your own for @product in its box, or take @product out of the prompt.']);
    expect(placedRemixInputSlots(draft, takesPictures.roles)).toEqual([productSlot, backdropSlot]);
    // Before the model is known, every box is drawn, as before.
    expect(placedRemixInputSlots(draft, null)).toEqual([productSlot, backdropSlot]);
    // A clip the prompt names has a place only where clips answer to a handle (Kling 3.0's video
    // elements), as on the web (`remixInputSlotPlaced`): on a plain-clip model its mention says so.
    const danceSlot: RemixInputSlot = { id: 'slot-7', kind: 'video', role: 'reference_video', handle: '@dance', name: 'Reference video 1' };
    const clips = { ...createDefaultCreationDraft('video'), prompt: '@dance spins', inputSlots: [danceSlot] };
    const roles = new Set<RemixInputSlot['role']>(['reference_video']);
    expect(placedRemixInputSlots(clips, roles, { clipsTakeHandles: false })).toEqual([]);
    expect(placedRemixInputSlots(clips, roles, { clipsTakeHandles: true })).toEqual([danceSlot]);
    expect(promptMentionErrors(['@dance'], clips, { roles, modelName: 'Seedance 2', clipsTakeHandles: false }))
      .toEqual(['Seedance 2 has no place for @dance. Switch back, or take @dance out of the prompt.']);
    expect(remixDraftSlotsNotice(clips, roles, { clipsTakeHandles: false })).toBeNull();

    // Which held media answer a box is the shared rule (`remixSlotAnsweringHandles`), as on the web: a clip
    // the draft holds under @dance answers the box only where clips take handles. A plain clip keeps
    // its handle from Kling 3.0 but answers no mention on Seedance 2, so its box stays the remix's.
    const heldClip = {
      ...clips,
      referenceVideos: [{ id: 'clip-1', kind: 'video' as const, url: 'https://cdn.example.com/move.mp4', fileName: 'move.mp4', displayName: 'dance', handle: '@dance' }],
    };
    expect(unfilledRemixInputSlots(heldClip, { clipsTakeHandles: false })).toEqual([danceSlot]);
    expect(unfilledRemixInputSlots(heldClip, { clipsTakeHandles: true })).toEqual([]);
    expect(unfilledRemixInputSlots(heldClip)).toEqual([]);
    expect(promptMentionErrors(['@dance'], heldClip, { roles, modelName: 'Seedance 2', clipsTakeHandles: false }))
      .toEqual(['Seedance 2 has no place for @dance. Switch back, or take @dance out of the prompt.']);
    const heldTrack = {
      ...createDefaultCreationDraft('video'),
      inputSlots: [{ id: 'slot-8', kind: 'audio' as const, role: 'reference_audio' as const, handle: '@beat', name: 'Reference audio 1' }],
      referenceAudios: [{ id: 'track-1', kind: 'audio' as const, url: 'https://cdn.example.com/beat.mp3', fileName: 'beat.mp3', displayName: 'beat', handle: '@beat' }],
    };
    expect(unfilledRemixInputSlots(heldTrack, { tracksTakeHandles: false }).map((slot) => slot.id)).toEqual(['slot-8']);
    expect(unfilledRemixInputSlots(heldTrack, { tracksTakeHandles: true })).toEqual([]);
    expect(promptMentionErrors(['@product'], draft)).toEqual(['Add your own for @product in its box, or take @product out of the prompt.']);
  });

  // 2026-11-04 re-review: the app's Enhance read a remix's open boxes as if every held clip took its
  // handle, so on Seedance 2 a plain clip held under @dance closed its box and Enhance was free to
  // rewrite @dance out of the prompt, which the web's Enhance keeps (CreateVideoClient's `openRemixSlots`).
  // It reads the boxes as the chosen model answers them, by the same shared rule.
  it('has Enhance keep a box’s handle that the chosen model leaves open, in each shot too', () => {
    const danceSlot: RemixInputSlot = { id: 'slot-7', kind: 'video', role: 'reference_video', handle: '@dance', name: 'Reference video 1' };
    const held: VideoCreationDraft = {
      ...createDefaultCreationDraft('video'),
      model: 'seedance-2',
      prompt: 'Open on the door, then @dance spins',
      inputSlots: [danceSlot],
      referenceVideos: [{ id: 'clip-1', kind: 'video' as const, url: 'https://cdn.example.com/move.mp4', fileName: 'move.mp4', displayName: 'dance', handle: '@dance' }],
    };
    const kept = (remixSlots?: { clipsTakeHandles: boolean }) => buildPromptEnhancementRequest(held, { remixSlots }).context?.elementReferences;

    // Seedance 2's clips take no handle: the held clip answers no mention, so its box stays open.
    expect(kept({ clipsTakeHandles: false })).toEqual([{ handle: '@dance', displayName: 'dance' }]);
    const story: VideoCreationDraft = { ...held, isMultiShot: true, multiPrompts: [{ id: 'shot-1', prompt: '@dance at dusk', duration: 5 }] };
    expect(buildShotPromptEnhancementRequest(story, 'shot-1', { remixSlots: { clipsTakeHandles: false } })?.context.elementReferences)
      .toEqual([{ handle: '@dance', displayName: 'dance' }]);
    // Kling 3.0's do: the clip answers the box, as it does before the model is known.
    expect(kept({ clipsTakeHandles: true })).toEqual([]);
    expect(kept()).toEqual([]);

    // Where the model reads a clip by its number, an empty box says it is one, as a clip the run sends does.
    // Told only the handle, Enhance gave a dropped "@dance" back as an order to preserve the whole clip.
    const empty = { ...held, referenceVideos: [] };
    const box = (draft: VideoCreationDraft, remixSlots?: { clipsTakeHandles: boolean }) => (
      buildPromptEnhancementRequest(draft, { remixSlots }).context?.elementReferences
    );
    expect(box(empty, { clipsTakeHandles: true })).toEqual([{ handle: '@dance', displayName: 'dance', kind: 'video' }]);
    expect(box(empty, { clipsTakeHandles: false })).toEqual([{ handle: '@dance', displayName: 'dance' }]);
    // Kling 3.0 reads its clips by their names, as it does pictures.
    expect(box({ ...empty, model: 'kling-3.0-video' }, { clipsTakeHandles: true })).toEqual([{ handle: '@dance', displayName: 'dance' }]);
  });

  // The notice stayed for as long as any box was empty, a box nobody mentions included (2026-11-03).
  it('puts the boxes’ notice away for the rest of the remix, and keeps the boxes and what they hold the run on', () => {
    const { draft } = hydrateCreationDraftFromRemixSource(createDefaultCreationDraft('image'), imageRemix([productSlot, backdropSlot]));
    expect(remixDraftSlotsNotice(draft, null)).toBe('The creator kept 2 inputs to themselves. Add your own in the empty boxes.');
    // It counts the boxes drawn: a model with no place for them shows none, and says so of a mention instead.
    expect(remixDraftSlotsNotice(draft, new Set())).toBeNull();

    const dismissed = dismissRemixSlotsNotice(draft);
    expect(dismissed.inputSlotsNoticeDismissed).toBe(true);
    expect(remixDraftSlotsNotice(dismissed, null)).toBeNull();
    expect(unfilledRemixInputSlots(dismissed)).toEqual([productSlot, backdropSlot]);
    expect(validateCreationDraft(dismissed).errors).toEqual(['Add your own for @product in its box, or take @product out of the prompt.']);
    // A box filled since keeps it away, and none of it reaches a run.
    const filled = fillRemixInputSlot(dismissed, 'slot-1', [upload('bottle.png')]);
    expect(remixDraftSlotsNotice(filled, null)).toBeNull();
    expect(JSON.stringify([buildGenerationPayload(filled), buildPromptEnhancementRequest(filled)])).not.toMatch(/inputSlotsNoticeDismissed/);
    // A draft with no boxes has no notice to put away.
    expect(remixDraftSlotsNotice(createDefaultCreationDraft('image'), null)).toBeNull();
  });
});

describe('an Enhance request\'s writer', () => {
  it('names an Advanced model, and leaves Fast to the server\'s default', async () => {
    const { buildPromptEnhancementRequest, buildShotPromptEnhancementRequest, createDefaultCreationDraft } = await import('../lib/media-creation-view-model');
    const image = { ...createDefaultCreationDraft('image'), prompt: 'A red fox at dawn' };

    expect(buildPromptEnhancementRequest(image, { writer: 'claude-opus-5.5' })).toMatchObject({ writer: 'claude-opus-5.5' });
    expect(buildPromptEnhancementRequest(image, { writer: 'fast' })).not.toHaveProperty('writer');
    expect(buildPromptEnhancementRequest(image)).not.toHaveProperty('writer');

    const video = {
      ...createDefaultCreationDraft('video'),
      multiPrompts: [{ id: 'shot-1', prompt: 'A rooftop duel', duration: 5 }],
    };
    expect(buildShotPromptEnhancementRequest(video as never, 'shot-1', { writer: 'gpt-6.3-astra' })).toMatchObject({ writer: 'gpt-6.3-astra' });
  });
});
