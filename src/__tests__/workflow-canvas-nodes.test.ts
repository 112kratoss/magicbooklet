import { describe, expect, it } from 'vitest';

import {
  getImageGenerateNodeSummary,
  getImageGenerateNodeSummaryWithCapabilities,
  getMotionGenerateNodeSummary,
  getVideoGenerateNodeSummary,
  getVideoGenerateNodeSummaryWithCapabilities,
  getVideoGenerateTargetHandles,
} from '@/app/create-workflow/WorkflowCanvasNodes';
import { VIDEO_MODELS } from '@/lib/client-generation-models';
import { getVideoInputLimits } from '@/lib/generation-model-catalog';
import type {
  ImageGenerateNodeData,
  MotionGenerateNodeData,
  VideoGenerateNodeData,
} from '@/lib/workflow-canvas';
import {
  createStarterGraph,
  createWorkflowNode,
  normalizeNodeData,
  validateWorkflowConnectionForGraph,
} from '@/lib/workflow-canvas';

describe('workflow canvas node summaries', () => {
  it('shows only active image-generator settings for the selected model', () => {
    const image = normalizeNodeData('image-generate', {
      model: 'nano-banana-2',
      aspectRatio: '16:9',
      resolution: '2K',
      outputFormat: 'png',
      googleSearch: true,
    } as never) as ImageGenerateNodeData;
    const proImage = normalizeNodeData('image-generate', {
      model: 'nano-banana-pro',
      googleSearch: true,
    } as never) as ImageGenerateNodeData;
    const gptImage = normalizeNodeData('image-generate', {
      model: 'gpt-image-2',
      aspectRatio: '4:5',
      resolution: '4K',
      outputFormat: 'png',
      googleSearch: true,
    } as never) as ImageGenerateNodeData;

    // A saved node may still carry googleSearch: true; no model takes it since the
    // 2026-10-20 re-check, so the summary no longer names it.
    expect(getImageGenerateNodeSummary(image)).toEqual([
      'Aspect 16:9',
      '2K • PNG',
    ]);
    expect(getImageGenerateNodeSummary(proImage)[1]).toBe('1K • JPG');
    // Kie renders 5:4 and 4:5 at 1K only, so normalization clamps the requested 4K.
    expect(getImageGenerateNodeSummary(gptImage)).toEqual([
      'Aspect 4:5',
      '1K',
    ]);
  });

  it('shows only model-relevant video-generator settings', () => {
    const kling = normalizeNodeData('video-generate', {
      model: 'kling-3.0-video',
      aspectRatio: '16:9',
      duration: 10,
      mode: 'pro',
      sound: false,
      resolution: '1080p',
      fixedLens: true,
    } as never) as VideoGenerateNodeData;
    const seedance = normalizeNodeData('video-generate', {
      model: 'seedance-1.5-pro',
      aspectRatio: '9:16',
      duration: 8,
      sound: true,
      resolution: '1080p',
      fixedLens: true,
    } as never) as VideoGenerateNodeData;
    const veo = normalizeNodeData('video-generate', {
      model: 'veo-3.1',
      aspectRatio: '16:9',
      mode: 'veo3_lite',
      duration: 8,
    } as never) as VideoGenerateNodeData;
    // A node saved on a tier Kie has since retired (2026-12-09).
    const veoSavedOnQuality = normalizeNodeData('video-generate', {
      model: 'veo-3.1',
      aspectRatio: '16:9',
      mode: 'veo3',
      duration: 8,
    } as never) as VideoGenerateNodeData;

    expect(getVideoGenerateNodeSummary(kling)).toEqual([
      '16:9 • 10s',
      'Pro (1080p, High Quality) • Silent',
      'Frames mode',
    ]);
    expect(getVideoGenerateNodeSummary(seedance)).toEqual([
      '9:16 • 8s',
      '1080p • Native audio on • Fixed lens',
      'Frames mode',
    ]);
    expect(getVideoGenerateNodeSummary(veo)).toEqual([
      '16:9 • 8s fixed',
      'Lite • 720p',
      'Frames mode',
    ]);
    // It opens on Lite, the tier left, so the workflow quotes and runs what Kie still makes.
    expect(veoSavedOnQuality.mode).toBe('veo3_lite');
    expect(getVideoGenerateNodeSummary(veoSavedOnQuality)).toEqual(getVideoGenerateNodeSummary(veo));
  });

  it('adds capability counts to image and video summaries when runtime validation is available', () => {
    const image = normalizeNodeData('image-generate', {
      model: 'nano-banana-2',
      aspectRatio: '16:9',
      resolution: '2K',
      outputFormat: 'png',
    } as never) as ImageGenerateNodeData;
    const video = normalizeNodeData('video-generate', {
      model: 'seedance-1.5-pro',
      aspectRatio: '9:16',
      duration: 8,
      sound: true,
      resolution: '1080p',
      fixedLens: true,
    } as never) as VideoGenerateNodeData;

    expect(getImageGenerateNodeSummaryWithCapabilities(image, {
      isValid: true,
      issues: [],
      referenceImageCount: 3,
      referenceImageLimit: 14,
      totalReferenceImageCount: 3,
      referenceVideoCount: 0,
      referenceAudioCount: 0,
      referenceVideoLimit: null,
      referenceVideoDurationLimitSeconds: null,
      connectedElementCount: 0,
      legacyElementCount: 0,
      namedElementCount: 0,
      namedElementLimit: 14,
      startFrameCount: 0,
      endFrameCount: 0,
      activeReferenceMode: null,
      isMultiShot: false,
      multiPromptCount: 0,
      unsupportedFeatureNotes: [],
    })).toEqual([
      'Aspect 16:9',
      '2K • PNG',
      'Refs 3/14',
    ]);

    expect(getVideoGenerateNodeSummaryWithCapabilities(video, {
      isValid: true,
      issues: [],
      referenceImageCount: 1,
      referenceImageLimit: 1,
      totalReferenceImageCount: 0,
      referenceVideoCount: 0,
      referenceAudioCount: 0,
      referenceVideoLimit: null,
      referenceVideoDurationLimitSeconds: null,
      connectedElementCount: 0,
      legacyElementCount: 0,
      namedElementCount: 0,
      namedElementLimit: 0,
      startFrameCount: 0,
      endFrameCount: 0,
      activeReferenceMode: 'frames',
      isMultiShot: false,
      multiPromptCount: 0,
      unsupportedFeatureNotes: [],
    })).toEqual([
      '9:16 • 8s',
      '1080p • Native audio on • Fixed lens',
      'Frames mode',
      'Frames: none',
    ]);
  });

  it('shows motion summary limits for current workflow-supported references', () => {
    const motion = normalizeNodeData('motion-generate', {
      model: 'kling-3.0',
      mode: '1080p',
      characterOrientation: 'image',
    } as never) as MotionGenerateNodeData;

    expect(getMotionGenerateNodeSummary(motion, {
      isValid: true,
      issues: [],
      referenceImageCount: 1,
      referenceImageLimit: 1,
      totalReferenceImageCount: 1,
      referenceVideoCount: 1,
      referenceAudioCount: 0,
      referenceVideoLimit: 1,
      referenceVideoDurationLimitSeconds: 30,
      connectedElementCount: 0,
      legacyElementCount: 0,
      namedElementCount: 0,
      namedElementLimit: null,
      startFrameCount: 0,
      endFrameCount: 0,
      activeReferenceMode: null,
      isMultiShot: false,
      multiPromptCount: 0,
      unsupportedFeatureNotes: [],
    })).toEqual([
      '1080p • image',
      'Image refs 1/1 • Video refs 1/1',
      '30s ref max',
    ]);
  });
});

describe('a video step summary with references', () => {
  const step = (model: string, extra: Record<string, unknown> = {}) => normalizeNodeData('video-generate', {
    model,
    aspectRatio: '9:16',
    duration: 5,
    sound: false,
    resolution: '480p',
    ...extra,
  } as never) as VideoGenerateNodeData;
  const capabilities = (counts: {
    images: number;
    videos: number;
    audios: number;
    imageLimit?: number;
    videoLimit?: number | null;
    legacy?: number;
  }) => ({
    isValid: true,
    issues: [],
    referenceImageCount: counts.images,
    referenceImageLimit: counts.imageLimit ?? 5,
    totalReferenceImageCount: counts.images + (counts.legacy ?? 0),
    referenceVideoCount: counts.videos,
    referenceAudioCount: counts.audios,
    referenceVideoLimit: counts.videoLimit === undefined ? 3 : counts.videoLimit,
    referenceVideoDurationLimitSeconds: 15,
    connectedElementCount: 0,
    legacyElementCount: counts.legacy ?? 0,
    namedElementCount: 0,
    namedElementLimit: 5,
    startFrameCount: 0,
    endFrameCount: 0,
    activeReferenceMode: counts.images + counts.videos + counts.audios > 0 ? 'references' as const : null,
    isMultiShot: false,
    multiPromptCount: 0,
    unsupportedFeatureNotes: [],
  });

  it('reads a step on a model with no frames as references, and any other as frames until it is given a reference', () => {
    // Gemini Omni Video takes no frame, so its step is a references step from the start.
    expect(getVideoGenerateNodeSummary(step('gemini-omni-video', { resolution: '720p' })).at(-1)).toBe('References mode');
    expect(getVideoGenerateNodeSummaryWithCapabilities(
      step('gemini-omni-video', { resolution: '720p' }),
      capabilities({ images: 0, videos: 0, audios: 0, imageLimit: 7, videoLimit: 1 }),
    )).toEqual(['9:16 • 4s', '720p', 'References mode', 'Image refs 0/7 • Video refs 0/1']);
    // The Seedance 2 family takes a frame pair or references, as the video creator offers it.
    expect(getVideoGenerateNodeSummary(step('seedance-2')).at(-1)).toBe('Frames mode');
    expect(getVideoGenerateNodeSummaryWithCapabilities(step('seedance-2'), capabilities({ images: 0, videos: 0, audios: 0 })))
      .toEqual(['9:16 • 5s', '480p • Silent', 'Frames mode', 'Frames: none']);
  });

  it('counts the picture, the video and the audio a step was given', () => {
    expect(getVideoGenerateNodeSummaryWithCapabilities(step('seedance-2'), capabilities({ images: 1, videos: 1, audios: 0 })).at(-1))
      .toBe('Image refs 1/5 • Video refs 1/3');
    expect(getVideoGenerateNodeSummaryWithCapabilities(step('seedance-2'), capabilities({ images: 1, videos: 1, audios: 2 })).at(-1))
      .toBe('Image refs 1/5 • Video refs 1/3 • Audio refs 2');
  });

  it('reads any step given only a clip as references, with its own clip limit', () => {
    expect(getVideoGenerateNodeSummaryWithCapabilities(step('wan-2.7'), capabilities({ images: 0, videos: 1, audios: 0, videoLimit: 5 })))
      .toEqual(['9:16 • 5s', '720p', 'References mode', 'Image refs 0/5 • Video refs 1/5']);
    // Kling 3.0 takes no image references, so the card does not offer it a count of them.
    expect(getVideoGenerateNodeSummaryWithCapabilities(step('kling-3.0-video'), capabilities({ images: 0, videos: 1, audios: 0, imageLimit: 0 })).at(-1))
      .toBe('Video refs 1/3');
  });

  it('shows a Kling 3.0 frames run its named clips beside its frames', () => {
    // Its clips are named video elements, which ride beside its frames on a frames run.
    const lines = getVideoGenerateNodeSummaryWithCapabilities(step('kling-3.0-video'), {
      ...capabilities({ images: 0, videos: 1, audios: 0, imageLimit: 0 }),
      activeReferenceMode: 'frames',
      startFrameCount: 1,
      endFrameCount: 1,
    });
    expect(lines.slice(-2)).toEqual(['Frames mode', 'Frames: start/end • Video refs 1/3']);
  });

  it('reads a subjects run on the card as subjects and their pictures', () => {
    const lines = getVideoGenerateNodeSummaryWithCapabilities(step('kling-o3', { resolution: '720p' }), {
      ...capabilities({ images: 0, videos: 0, audios: 0, imageLimit: 7, videoLimit: null }),
      activeReferenceMode: 'subjects',
      subjectCount: 2,
      subjectPictureCount: 5,
    });
    expect(lines).toContain('Subjects mode');
    expect(lines.at(-1)).toBe('Subjects 2 • 5 pictures');
  });

  it('counts a clip left from another model against 0 on a model that takes none, as the inspector does', () => {
    // Hailuo 2.3 takes no clip, so its check has no clip limit; the card read "1/1" for a clip it would refuse.
    expect(getVideoGenerateNodeSummaryWithCapabilities(
      step('hailuo-2.3', { resolution: '768P' }),
      capabilities({ images: 1, videos: 1, audios: 0, imageLimit: 0, videoLimit: null }),
    ).at(-1)).toBe('Image refs 1/0 • Video refs 1/0');
  });

  it('names a legacy count once, where the step and its check both know it', () => {
    const legacy = { ...step('seedance-2'), elements: [{ id: 'element-1' }, { id: 'element-2' }] } as unknown as VideoGenerateNodeData;
    const lines = getVideoGenerateNodeSummaryWithCapabilities(legacy, capabilities({ images: 0, videos: 0, audios: 0, legacy: 2 }));
    expect(lines.filter((line) => line === 'Legacy 2')).toHaveLength(1);
    expect(new Set(lines).size).toBe(lines.length);
  });
});

describe('video step connection points', () => {
  const REFERENCE_KINDS = [
    { handle: 'image-reference', source: 'image-input', sourceHandle: 'image' },
    { handle: 'reference-video', source: 'video-input', sourceHandle: 'video' },
    { handle: 'reference-audio', source: 'audio-input', sourceHandle: 'audio' },
    { handle: 'start-frame', source: 'image-input', sourceHandle: 'image' },
    { handle: 'end-frame', source: 'image-input', sourceHandle: 'image' },
  ] as const;
  // Each handle id that means the same kind as a drawn point and may share its spot.
  const SAME_KIND: Record<string, string[]> = {
    'reference-image': ['start-frame', 'image-reference'],
    'element-image': ['image-reference'],
  };

  function videoStep(model: string, settings: { isMultiShot?: boolean; mode?: string } = {}) {
    const node = createWorkflowNode('video-generate', { x: 480, y: 0 });
    node.data = normalizeNodeData('video-generate', { ...node.data, model, ...settings } as never);
    return node;
  }

  function handlesOf(model: string, settings: { isMultiShot?: boolean; mode?: string } = {}) {
    return getVideoGenerateTargetHandles(videoStep(model, settings).data as VideoGenerateNodeData);
  }

  function drawnRows(model: string) {
    return handlesOf(model)
      .filter((handle) => !handle.hidden)
      .map(({ id, label, top }) => ({ id, label, top }));
  }

  // Every model at its defaults, in multi-shot, and in each of its modes (Veo 3.1's decide
  // whether it takes image references).
  const VARIANTS = Object.keys(VIDEO_MODELS).flatMap((model) => {
    const modes = ((VIDEO_MODELS as Record<string, { modeOptions?: readonly { value: string }[] }>)[model]?.modeOptions ?? [])
      .map((option) => option.value);
    return [
      { name: `${model}`, model, settings: {} },
      { name: `${model} multi-shot`, model, settings: { isMultiShot: true } },
      ...modes.map((mode) => ({ name: `${model} mode ${mode}`, model, settings: { mode } })),
    ];
  });

  // The point the canvas draws and the rule it checks a drop with read the same limits, so
  // no drawn point refuses its own kind and no kind is accepted where nothing is drawn.
  it.each(VARIANTS)('draws $name a point exactly where a drop of that kind is accepted', ({ model, settings }) => {
    const target = videoStep(model, settings);
    const handles = getVideoGenerateTargetHandles(target.data as VideoGenerateNodeData);

    for (const kind of REFERENCE_KINDS) {
      const source = createWorkflowNode(kind.source, { x: 0, y: 0 });
      const graph = { ...createStarterGraph(), nodes: [source, target], edges: [] };
      const accepted = validateWorkflowConnectionForGraph({
        graph,
        sourceNodeId: source.id,
        sourceHandle: kind.sourceHandle,
        targetNodeId: target.id,
        targetHandle: kind.handle,
      }).valid;
      const drawn = handles.some((handle) => handle.id === kind.handle && !handle.hidden);
      expect({ model, settings, handle: kind.handle, drawn }).toEqual({ model, settings, handle: kind.handle, drawn: accepted });
    }
  });

  it.each(VARIANTS)('gives $name one point per handle id, and keeps leftovers off the points in use', ({ model, settings }) => {
    const handles = handlesOf(model, settings);
    const ids = handles.map((handle) => handle.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ['prompt', 'start-frame', 'end-frame', 'reference-image', 'image-reference', 'element-image', 'reference-video', 'reference-audio']) {
      expect(ids).toContain(id);
    }

    const drawn = handles.filter((handle) => !handle.hidden);
    for (const point of handles.filter((handle) => handle.hidden)) {
      const sharing = drawn.find((other) => other.top === point.top);
      if (sharing) expect({ point: point.id, sharing: SAME_KIND[point.id]?.includes(sharing.id) }).toEqual({ point: point.id, sharing: true });
    }

    // Hidden points come after the drawn ones, so a drop between two joins the drawn one.
    const hiddenFlags = handles.map((handle) => handle.hidden);
    expect(hiddenFlags.indexOf(true)).toBeGreaterThan(hiddenFlags.lastIndexOf(false));
  });

  it('draws Seedance 2 its frame pair beside its image, video and audio references, as the video creator offers them', () => {
    expect(drawnRows('seedance-2')).toEqual([
      { id: 'prompt', label: 'PROMPT', top: 34 },
      { id: 'start-frame', label: 'START', top: 68 },
      { id: 'end-frame', label: 'END', top: 102 },
      { id: 'image-reference', label: 'IMAGES', top: 136 },
      { id: 'reference-video', label: 'VIDEOS', top: 170 },
      { id: 'reference-audio', label: 'AUDIO', top: 204 },
    ]);
    // Seedance reads `reference-image` as an image reference, so its edge draws on IMAGES.
    const hidden = handlesOf('seedance-2').filter((handle) => handle.hidden);
    expect(hidden.find((handle) => handle.id === 'reference-image')).toMatchObject({ top: 136 });
    expect(hidden.map((handle) => handle.id)).not.toContain('start-frame');
    expect(hidden.map((handle) => handle.id)).not.toContain('end-frame');
  });

  it('draws each video model the frames its start takes, as the server publishes them', () => {
    // Every model in the registry: Start where the model has a start-frame slot, End where it
    // has an end-frame slot and the step is single-shot (VIDEO_INPUT_LIMITS, the slots both
    // creators draw). Until the canvas read this rule, End was drawn on seven start-only
    // models whose start refused the step, and the Seedance 2 family had no frames at all.
    for (const model of Object.keys(VIDEO_MODELS) as Array<keyof typeof VIDEO_MODELS>) {
      const limits = getVideoInputLimits(model);
      for (const isMultiShot of VIDEO_MODELS[model].supportsMultiShot ? [false, true] : [false]) {
        const labels = handlesOf(model, { isMultiShot }).filter((handle) => !handle.hidden).map((handle) => handle.label);
        expect({ model, isMultiShot, start: labels.includes('START') })
          .toEqual({ model, isMultiShot, start: limits.startFrame });
        expect({ model, isMultiShot, end: labels.includes('END') })
          .toEqual({ model, isMultiShot, end: limits.endFrame && !isMultiShot });
      }
    }
  });

  it('draws Kling O3 its SUBJECTS point, in single-shot and across shots, and no other model one', () => {
    expect(drawnRows('kling-o3').map((row) => row.label)).toEqual(['PROMPT', 'START', 'IMAGES', 'SUBJECTS']);
    expect(handlesOf('kling-o3', { isMultiShot: true }).filter((handle) => !handle.hidden).map((handle) => handle.label))
      .toEqual(['PROMPT', 'START', 'SUBJECTS']);
    for (const model of Object.keys(VIDEO_MODELS).filter((id) => id !== 'kling-o3')) {
      // A subject edge left from Kling O3 still draws, on a hidden point below the drawn ones.
      expect(handlesOf(model).find((handle) => handle.id === 'subject-image'), model).toMatchObject({ hidden: true });
    }
  });

  it('draws Kling 3.0 its video references only, Hailuo 2.3 no references or end frame, and Grok Imagine Video no end frame', () => {
    expect(drawnRows('kling-3.0-video')).toEqual([
      { id: 'prompt', label: 'PROMPT', top: 34 },
      { id: 'start-frame', label: 'START', top: 68 },
      { id: 'end-frame', label: 'END', top: 102 },
      { id: 'reference-video', label: 'VIDEOS', top: 136 },
    ]);
    // An image or audio edge left on a Kling 3.0 step draws below VIDEOS, not into it.
    expect(handlesOf('kling-3.0-video').find((handle) => handle.id === 'image-reference')).toMatchObject({ hidden: true, top: 170 });
    // Hailuo 2.3 animates one start image: no end frame, no references.
    expect(drawnRows('hailuo-2.3').map((row) => row.label)).toEqual(['PROMPT', 'START']);
    // Gemini Omni Video takes references only.
    expect(drawnRows('gemini-omni-video').map((row) => row.label)).toEqual(['PROMPT', 'IMAGES', 'VIDEOS']);
    // Every model but Seedance 2 reads `reference-image` as its start frame.
    expect(handlesOf('hailuo-2.3').find((handle) => handle.id === 'reference-image')).toMatchObject({ hidden: true, top: 68 });
    expect(drawnRows('grok-imagine-video').map((row) => row.label)).not.toContain('END');
  });
});
